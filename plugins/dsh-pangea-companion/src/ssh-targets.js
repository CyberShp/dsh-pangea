import { createHash } from 'node:crypto'
import { redactEnvironment, resolveEndpointSecret } from './execution/environment.js'

const roles = ['host', 'array']
const prefix = 'ssh-v2.'
const roleKey = (kind, id) => kind + ':' + id

function bindings(snapshot) {
  const byRole = new Map()
  for (const device of snapshot?.devices || []) {
    const { kind, id, name, address } = device
    if (!roles.includes(kind)) continue
    const seen = kind === 'array' ? device.discovery?.profiles || [] : [device.hostDiscovery?.profile].filter(Boolean)
    const ids = device.connectionIds ?? seen.map(p => p.id)
    for (const connection of ids) {
      const observation = seen.find(p => p.id === connection)
      const key = roleKey(kind, connection)
      if (!byRole.has(key)) byRole.set(key, [])
      byRole.get(key).push({ id, name, ids, address: ids.length === 1 ? address : '', ip: observation?.ip, controller: observation?.controller })
    }
  }
  return byRole
}

// Desktop stores one opaque selector and the connection's update timestamp.
// Preserve the old whole-record selector only while its roles have never
// been rebound. A removed binding retains its revision, even after a restart.
function choices(environments, snapshot) {
  const devices = bindings(snapshot)
  const arrays = new Map(environments.filter(env => env?.array?.ip).map(env => [env.id, env.array.ip]))
  const records = []
  for (const env of environments) {
    if (!env?.updated_at || !env.id) continue
    const available = roles.filter(kind => env[kind]?.ip && !env[kind].legacy_alias)
    const parts = available.map(kind => {
      const key = roleKey(kind, env.id)
      const refs = devices.get(key) || []
      const revision = snapshot?.bindingRevisions?.[key] || 0
      const valid = refs.length <= 1 && refs.every(d => (!d.ip || d.ip === env[kind].ip) && (!d.address || d.address === env[kind].ip))
      return { kind, refs, revision, valid }
    })
    function add(selected) {
      if (!selected.length || selected.some(p => !p.valid)) return
      const targets = selected.map(p => p.kind)
      const original = selected.length === parts.length && !env.id.startsWith(prefix) && !parts.some(p => p.revision || p.refs.length)
      const stamp = selected.map(({ kind, revision, refs }) => [kind, revision,
        refs.map(r => [r.id, r.address, r.ip, r.controller])])
      const controllers = selected.find(p => p.kind === 'array')?.refs[0]?.ids || []
      const siblings = controllers.filter(id => id !== env.id && arrays.has(id)).sort().map(id => ({ id, ip: arrays.get(id) }))
      const id = original ? env.id : prefix + targets.join('-') + '.' +
        createHash('sha256').update(JSON.stringify([env.id, stamp, siblings])).digest('hex')
      const labels = selected.flatMap(p => p.refs.map(d => d.name + (d.controller ? ' · ' + d.controller + ' 控' : '')))
      const name = [...new Set([...labels, env.name])].join(' · ')
      const environment = { id: env.id, name: env.name }
      for (const kind of targets) environment[kind] = { ip: env[kind].ip }
      if (siblings.length) environment.profile_ids = [env.id, ...siblings.map(s => s.id)]
      records.push({ id, name, updatedAt: env.updated_at, targets, environment, siblings })
    }
    for (const part of parts) add([part])
    if (parts.length > 1) add(parts)
  }
  return records
}

async function load(store, topology, legacyId) {
  const environments = store.readRaw ? (await store.readRaw({ preview: true })).map(redactEnvironment)
    : store.list ? await store.list() : [await store.get(legacyId)]
  const snapshot = await topology?.read()
  return choices(environments, snapshot)
}

export async function listSshTargets(store, topology) {
  return (await load(store, topology)).filter(item => Number.isFinite(Date.parse(item.updatedAt)))
    .map(({ id, name, updatedAt, targets }) => ({ id, name, updatedAt, targets }))
}

export async function findSshTarget(store, topology, { environmentId, environmentUpdatedAt }) {
  const matches = (await load(store, topology, environmentId)).filter(item =>
    item.id === environmentId && item.updatedAt === environmentUpdatedAt)
  if (matches.length === 1) return matches[0]
}

// Other controllers of the same array participate only in exclusion. They
// never become command targets and their credentials are not resolved.
export function lockSshTarget(verification, { environment, siblings }, owner, activity) {
  for (const id of environment.profile_ids || [environment.id]) {
    if (verification.getEnvironmentLock?.(id)) throw Object.assign(new Error('设备正在使用'), { statusCode: 409 })
  }
  const locks = verification.acquireLocks(environment, owner, activity)
  try {
    for (const { ip } of siblings) {
      locks.push(...verification.acquireLocks({ id: environment.id, name: environment.name,
        profile_ids: environment.profile_ids, array: { ip } }, owner, activity))
    }
    return locks
  } catch (error) {
    verification.releaseLocks(locks, owner)
    throw error
  }
}

// Read after locking the real owner and resolve only the requested role.
// Retain both management addresses for the runtime network protection check.
export async function currentSshTarget(store, topology, grant, kind) {
  const { id } = grant.environment
  const rows = store.readRaw ? await store.readRaw({ preview: true }) : [await store.getResolved(id)]
  const record = rows.find(item => item?.id === id)
  if (!record?.[kind]?.ip || record.updated_at !== grant.updatedAt) return
  const snapshot = await topology?.read()
  const selected = choices(rows, snapshot).find(item => item.id === grant.id)
  if (!selected || !selected.targets.includes(kind) || selected.targets.length !== grant.targets.length ||
      selected.targets.some(role => selected.environment[role].ip !== grant.environment[role]?.ip)) return
  const endpoint = store.readRaw ? await resolveEndpointSecret(record[kind], store) : record[kind]
  return { ...record, [kind]: endpoint }
}

export async function testSshTarget(store, ssh, verification, input, signal) {
  const { kind } = input
  if (!roles.includes(kind) || Object.keys(input).some(k => !['action', 'kind', 'environmentId', 'environmentUpdatedAt'].includes(k))) {
    throw Object.assign(new Error('请选择有效的 SSH 目标'), { statusCode: 400 })
  }
  const stale = () => Object.assign(new Error('设备连接已变化，请重新选择'), { statusCode: 409 })
  const selected = await findSshTarget(store, verification?.topology, input)
  if (!selected?.targets.includes(kind)) throw stale()
  const owner = Symbol('ssh-test')
  const locks = lockSshTarget(verification, selected, owner, 'SSH MCP · 测试连接')
  try {
    signal?.throwIfAborted()
    const current = await currentSshTarget(store, verification.topology, selected, kind)
    if (!current) throw stale()
    signal?.throwIfAborted()
    const result = await ssh.test(current[kind], signal)
    signal?.throwIfAborted()
    if (!result?.connected) throw new Error('SSH 连接失败')
  } finally {
    verification.releaseLocks(locks, owner)
  }
}
