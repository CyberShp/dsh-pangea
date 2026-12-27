import { createHash } from 'node:crypto'
import { probePolicy } from './direct-probe-policy.js'
import { saveDeviceTopology } from './device-bindings.js'
import { redactEnvironment, withConnectionWrite } from './environment.js'

const key = row => row.kind + ':' + row.id
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const roles = ['host', 'array']
const sources = d => d.discovery?.profiles || (d.hostDiscovery?.profile ? [d.hostDiscovery.profile] : [])
const refs = d => d.connectionIds ?? sources(d).map(p => p.id)

function reject(message, statusCode = 409) {
  throw Object.assign(new Error(message), { statusCode })
}

// A read-only preview must not even upgrade a legacy credential file.
async function readProfiles(store) {
  return store.readRaw ? (await store.readRaw({ preview: true })).map(redactEnvironment) : store.list()
}

function availableName(row, used) {
  const name = (row.name || row.id).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80)
  const base = name + (row.paired ? row.kind === 'host' ? ' · 主机' : ' · 阵列' : '')
  let candidate = base
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = base + ' ' + i
  used.add(candidate.toLowerCase())
  return candidate
}

function plan(snapshot, environments, live) {
  const locks = live.getLocks?.() || {}
  const active = new Set(Object.values(locks).map(v => v.environment_id))
  const lockedDevices = new Set(snapshot.networks.filter(n => active.has('network:' + n.id)).flatMap(n => n.deviceIds))
  const records = environments.flatMap(env => roles.flatMap(kind => {
    const endpoint = env[kind]
    if (!endpoint && !env[kind + '_alias']) return []
    return [{ id: env.id, name: env.name, kind, paired: Boolean((env.host || env.host_alias) && (env.array || env.array_alias)),
      ip: endpoint?.ip || '', port: endpoint?.port || 22, account: endpoint?.username || '',
      updated: env.updated_at || '', legacy: !endpoint?.ip || !!endpoint.legacy_alias }]
  }))
  const names = new Set(snapshot.devices.map(d => d.name.toLowerCase()))
  const identities = new Map()
  const addresses = new Set()
  const shared = new Set()
  for (const row of records) {
    const identity = key(row)
    identities.set(identity, identities.has(identity) ? null : row)
    const address = row.kind + ':' + row.ip
    if (addresses.has(address)) shared.add(address)
    addresses.add(address)
  }
  const entries = records.map(row => {
    const { id, kind, ip, legacy, updated, ...labels } = row
    const entry = { ...labels, id, kind, ip }
    const blocked = reason => ({ ...entry, status: 'blocked', reason })
    if (legacy || !/^[a-z0-9][a-z0-9._-]{0,254}$/i.test(id)) return blocked('旧连接只有别名或标识不可用，请在设备页补录连接。')
    if (!identities.get(key(row))) return blocked('旧连接标识重复，请先核对原记录。')
    const devices = snapshot.devices.filter(d => d.kind === kind)
    const owners = devices.filter(d => refs(d).includes(id))
    if (owners.length > 1) return blocked('多台设备引用同一连接，请逐台核对。')
    const owner = owners[0]
    if (owner?.connectionIds) {
      const saved = sources(owner).find(p => p.id === id)
      if ((saved && saved.ip !== ip) || (owner.connectionIds.length === 1 && owner.address !== ip)) {
        return blocked('管理地址与原绑定不一致，请在设备页重新核对。')
      }
      return { ...entry, status: 'bound', deviceId: owner.id, deviceName: owner.name }
    }
    if (live.getEnvironmentLock?.(id) || Object.hasOwn(locks, ip) || lockedDevices.has(owner?.id)) {
      return blocked('设备或任务正在使用该连接，结束后重新读取。')
    }
    if (owner) {
      // Reuse the complete, ordered controller set, including unconfirmed
      // profiles. Never split a previously collected array during migration.
      const previous = sources(owner)
      if (!previous.some(p => p.ip === owner.address) || previous.some(p =>
        identities.get(kind + ':' + p.id)?.ip !== p.ip || devices.some(d => d !== owner && refs(d).includes(p.id)) ||
        Object.hasOwn(locks, p.ip) || live.getEnvironmentLock?.(p.id))) {
        return blocked('原采集连接已变更、缺失或占用，请先在设备页核对。')
      }
      return { ...entry, status: 'reuse', deviceId: owner.id, deviceName: owner.name }
    }
    const deviceId = 'legacy-' + kind + '-' + digest(key(row)).slice(0, 24)
    if (snapshot.devices.some(d => d.id === deviceId)) return blocked('原设备已改绑，请在设备页核对。')
    const same = devices.filter(d => d.address === ip || sources(d).some(p => p.ip === ip))
    const candidates = same.filter(d => !refs(d).length && !lockedDevices.has(d.id)).map(d => ({ id: d.id, name: d.name }))
    const retired = snapshot.bindingRevisions?.[key(row)]
    const conflict = same.length || shared.has(kind + ':' + ip)
    const reason = retired ? '曾解除绑定，仅在明确选择后恢复。' : conflict ? '管理地址重复，需核对账号及物理设备。' : ''
    return { ...entry, status: reason ? 'review' : 'create', reason, candidates, deviceId, deviceName: availableName(row, names) }
  })
  return { token: digest([snapshot.revision, records, entries]), entries }
}

async function decorate(snapshot, live) {
  if (!live?.environments?.list) return snapshot
  try {
    // Project both decisions from the same read-only, redacted profile snapshot.
    const environments = await readProfiles(live.environments)
    const migration = plan(snapshot, environments, live)
    const policy = probePolicy(snapshot, environments)
    return { ...snapshot, ...(migration.entries.length && { migration }),
      ...(Object.keys(policy).length && { probePolicy: policy }) }
  } catch {
    // Keep offline wiring available even if the original file is unreadable.
    return { ...snapshot, migration: { entries: [], error: '暂时无法读取旧连接，原始记录未改动。' } }
  }
}

async function apply(store, input, live, profiles) {
  const { selections } = input
  if (!Array.isArray(selections) || !selections.length || selections.some(p => !roles.includes(p?.kind) ||
      typeof p.id !== 'string' || typeof p.deviceId !== 'string') || new Set(selections.map(key)).size !== selections.length) {
    reject('请选择有效且不重复的连接。', 400)
  }
  const snapshot = await store.read()
  const environments = await readProfiles(live.environments)
  const preview = plan(snapshot, environments, live)
  const entries = new Map(preview.entries.map(entry => [key(entry), entry]))
  const approved = selections.map(p => entries.get(key(p)))
  // A previous attempt may have committed immediately before disconnection.
  if (approved.every((row, i) => row?.status === 'bound' && row.deviceId === selections[i].deviceId)) return snapshot
  if (input.revision !== snapshot.revision || input.token !== preview.token) reject('连接或设备库已变更，请重新读取后确认。')
  const devices = new Map(snapshot.devices.map(d => [d.id, d]))
  for (const [i, row] of approved.entries()) {
    if (!row || !['reuse', 'create', 'review'].includes(row.status)) reject('该连接暂时无法确认，请核对原设备或任务状态。')
    const { deviceId } = selections[i]
    const d = devices.get(deviceId)
    if (row.status === 'reuse' && deviceId === row.deviceId) {
      devices.set(deviceId, { ...d, connectionIds: refs(d) })
    } else if (d && row.candidates?.some(c => c.id === deviceId) && !refs(d).length) {
      devices.set(deviceId, { ...d, connectionIds: [row.id] })
    } else if (!d && row.deviceId === deviceId) {
      devices.set(deviceId, { id: deviceId, name: row.deviceName, kind: row.kind, address: row.ip,
        model: row.kind === 'host' ? 'auto' : '', ports: [], slots: [], connectionIds: [row.id] })
    } else reject('选择的设备与预览不匹配，请重新读取。')
  }
  // Reuse topology validation under the same connection writer claim. The
  // snapshot is rebuilt here; client-supplied inventory and secrets are ignored.
  const view = { environments: { list: async () => environments },
    getLocks: () => live.getLocks?.() || {}, getEnvironmentLock: id => live.getEnvironmentLock?.(id) }
  return saveDeviceTopology(store, { revision: snapshot.revision, devices: [...devices.values()], networks: snapshot.networks }, view, profiles)
}

export async function deviceTopologyResponse(store, input, live, profiles) {
  if (input?.action === 'migrate_device_connections') {
    if (!live?.environments?.list) reject('设备连接服务暂不可用。')
    const confirm = () => apply(store, input, live, profiles)
    const next = live.environments.keyDir ? await withConnectionWrite(live.environments.keyDir, confirm) : await confirm()
    return decorate(next, live)
  }
  const snapshot = input === undefined ? await store.read() : await saveDeviceTopology(store, input, live, profiles)
  return decorate(snapshot, live)
}
