import { isDeepStrictEqual } from 'node:util'
import { prepareDeviceConnections } from './device-connections.js'
import { topologySnapshot } from './manual-topology.js'
import { SwitchProfileStore } from './switch-profiles.js'
import { guardNetworkEdit } from './verification-networks.js'

function reject(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

const observations = d => d.discovery?.profiles ?? [d.hostDiscovery?.profile || d.switchDiscovery?.profile].filter(Boolean)
const refs = d => d.connectionIds ?? observations(d).map(p => p.id)
const key = (kind, id) => kind + ':' + id

// Test and inventory routes can look up drafts only for the requested role.
// They never receive a mutable handle to the saved topology.
export async function devicePreview(input, environments, profiles, ssh, liveVerification) {
  const { action, connectionDrafts = [] } = input
  const testing = action === 'test_device_connection'
  const kind = testing ? input.kind : { collect_host: 'host', collect_dorado: 'array', collect_switch: 'switch', lookup_switch_mac: 'switch' }[action]
  const targets = testing ? [input] : kind === 'array' ? input.profiles : [input.profile]
  if (!['host', 'array', 'switch'].includes(kind) || !Array.isArray(targets) ||
      !Array.isArray(connectionDrafts) || connectionDrafts.some(item =>
        item?.kind !== kind || !targets.some(p => p?.id === item.id))) reject('连接草稿与本次操作不匹配')
  return prepareDeviceConnections({ connectionDrafts, environments, profiles, ssh, liveVerification, topology: liveVerification?.topology })
}

export async function saveDeviceTopology(store, input, live, profiles) {
  const { connectionDrafts = [], ...topology } = input || {}
  if (!Array.isArray(connectionDrafts)) reject('设备连接草稿格式有误')
  await guardNetworkEdit(store, topology, live?.getLocks?.() || {})
  if (!connectionDrafts.length && !topology.devices?.some?.(d => d?.connectionIds !== undefined) && !live?.environments) {
    return store.save(topology)
  }
  const next = topologySnapshot(topology)
  const previous = await store.read()
  if (previous.revision !== next.revision) reject('接线数据已变更，请刷新后重试', 409)
  const before = new Map(previous.devices.map(d => [d.id, d]))
  const edited = new Set(connectionDrafts.map(d => key(d?.kind, d?.id)))
  const used = new Set()
  const changed = []
  for (const d of next.devices) {
    const old = before.get(d.id)
    before.delete(d.id)
    const touched = refs(d).some(id => edited.has(key(d.kind, id)))
    if (touched) for (const id of d.connectionIds || []) used.add(key(d.kind, id))
    if (touched || d.connectionIds?.length && (old?.kind !== d.kind || old.address !== d.address ||
        !isDeepStrictEqual(old.connectionIds, d.connectionIds) || !isDeepStrictEqual(observations(old), observations(d)))) changed.push(d)
    if (old && !isDeepStrictEqual(d, old) && refs(old).some(id => live?.getEnvironmentLock?.(id))) reject('设备连接正在使用，请稍后修改', 409)
  }
  for (const d of before.values()) {
    if (refs(d).some(id => live?.getEnvironmentLock?.(id))) reject('设备连接正在使用，请稍后删除', 409)
  }
  if (connectionDrafts.some(item => !used.has(key(item?.kind, item?.id)))) reject('请将连接绑定到对应设备后再保存')
  if (!changed.length) return store.save(topology)
  const environments = live?.environments
  if (!environments) reject('设备连接服务不可用', 409)
  profiles ??= new SwitchProfileStore(environments)
  const view = connectionDrafts.length ? await prepareDeviceConnections({
    connectionDrafts, environments, profiles, ssh: live.ssh, liveVerification: live, topology: store,
  }) : { environments, profiles }
  const records = new Map()
  if (changed.some(d => d.kind === 'switch')) {
    for (const p of await view.profiles.list()) records.set(key('switch', p.id), p.switch)
  }
  if (changed.some(d => d.kind !== 'switch')) {
    for (const p of await view.environments.list()) {
      for (const kind of ['host', 'array']) if (p[kind]) records.set(key(kind, p.id), p[kind])
    }
  }
  for (const d of changed) {
    const addresses = refs(d).map(id => records.get(key(d.kind, id))?.ip)
    if (!addresses.every(Boolean) || !addresses.includes(d.address) ||
        observations(d).some(p => records.get(key(d.kind, p.id))?.ip !== p.ip)) {
      reject('设备管理地址或采集来源与所选连接不一致，请核对绑定并重新采集', 409)
    }
  }
  // No credentials in topology, history, responses, or the saved wiring draft.
  return connectionDrafts.length ? view.commit(() => store.save(topology)) : store.save(topology)
}
