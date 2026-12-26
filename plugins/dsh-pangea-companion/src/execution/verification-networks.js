import { isDeepStrictEqual } from 'node:util'
import { fullPortName, slotNames } from '../manual-slots.js'
import { endpointAlias } from './environment.js'

// Direct environment IDs cannot contain ':'. A topology never owns credentials.
export const isNetworkId = id => typeof id === 'string' && id.startsWith('network:')
const roles = ['host', 'array']

function conflict(message) {
  throw Object.assign(new Error(message), { statusCode: 409 })
}

function choices(network, devices, environments) {
  const members = network.deviceIds.map(id => devices.get(id))
  const targets = {}
  for (const role of roles) {
    const other = role === 'host' ? 'array' : 'host'
    targets[role] = members.filter(d => d.kind === role).flatMap(device => {
      const address = device.address
      // Never silently borrow a paired profile whose peer is outside this network.
      const matches = address ? environments.filter(env =>
        env[role]?.ip === address && (!env[other] ||
          members.some(d => d.kind === other && d.address && d.address === env[other].ip))) : []
      return (matches.length ? matches : [null]).map(env => ({
        key: device.id + ':' + (env?.id || ''),
        device_id: device.id, name: device.name, address, profile_id: env?.id || '',
        paired: Boolean(env?.[other]),
      }))
    })
  }
  return { id: 'network:' + network.id, name: network.name, targets }
}

export function verificationNetworks(snapshot, environments) {
  const devices = new Map(snapshot.devices.map(d => [d.id, d]))
  return snapshot.networks.map(n => ({ ...choices(n, devices, environments), revision: snapshot.revision, links: wiring(n, devices) }))
}

function wiring(network, devices) {
  const endpoints = new Map()
  for (const id of network.deviceIds) {
    const device = devices.get(id)
    const slots = slotNames(device)
    const cards = new Map(device.slots?.map(s => [s.name, s]))
    endpoints.set(id, new Map(device.ports.map(p => {
      const slot = slots.get(p.id)
      const card = cards.get(slot)
      const time = device.discovery?.collectedAt
      const observed = time && p.observed?.collectedAt === time ? p.observed : null
      const cardModel = time && card?.observed?.collectedAt !== time ? '' : card?.type
      return [p.id, {
        device: device.name, role: device.kind, port: fullPortName(p.name, slot),
        ...(device.model && { device_model: device.model }),
        ...(cardModel && { card_model: cardModel }),
        ...(observed && { port_id: observed.portId, slot_port: observed.slotPort, link_status: observed.linkStatus, collected_at: time }),
      }]
    })))
  }
  const end = ({ deviceId, portId }) => endpoints.get(deviceId).get(portId)
  return network.links.map(({ a, b }) => ({ a: end(a), b: end(b) }))
}

// Re-resolve the server-owned snapshot, role and address at launch. The browser
// supplies only the selected references, never endpoint objects or wiring.
export async function resolveVerificationNetwork(topology, store, id, selection) {
  const [snapshot, environments] = await Promise.all([topology.read(), store.list()])
  const network = snapshot.networks.find(n => 'network:' + n.id === id)
  if (!network || selection?.revision !== snapshot.revision) conflict('环境组网已变更，请重新读取并选择组网。')
  const devices = new Map(snapshot.devices.map(d => [d.id, d]))
  const { targets } = choices(network, devices, environments)
  const profiles = new Set()
  const result = {
    id, name: network.name, host: null, array: null,
    network: { id: network.id, name: network.name, revision: snapshot.revision, links: wiring(network, devices) },
  }
  for (const role of roles) {
    if (!targets[role].length) continue
    const chosen = targets[role].find(item => item.key === selection[role])
    if (!chosen) conflict('组网设备或直连配置已变更，请重新选择核验目标。')
    if (!chosen.address || !chosen.profile_id) conflict('请先补充「' + chosen.name + '」的管理地址和 SSH 连接。')
    const profile = environments.find(env => env.id === chosen.profile_id)
    profiles.add(profile)
    result[role] = profile[role]
    const model = devices.get(chosen.device_id).model
    if (role === 'array' && model) result.array_model = model
    result[role + '_alias'] = endpointAlias(profile.id, role)
    result.network[role] = { device_id: chosen.device_id, name: chosen.name, profile_id: profile.id }
  }
  if (!profiles.size) conflict('组网中没有可核验的主机或阵列。')
  if (profiles.size > 1 && [...profiles].some(profile => profile.host && profile.array)) {
    conflict('主机与阵列请选择同一套双端直连配置，或分别选择独立的单端配置。')
  }
  for (const key of ['service_topology', 'stimulus_playbook']) {
    const lines = [...new Set([...profiles].map(profile => profile[key]).filter(Boolean))]
    if (lines.length) result[key] = lines.join('\n')
  }
  const firmware = [...profiles].find(profile => profile.array)?.firmware_version
  if (firmware) result.firmware_version = firmware
  result.profile_ids = [...profiles].map(profile => profile.id)
  return result
}

// Edits to other, unrelated networks remain possible during a verification.
export async function guardNetworkEdit(store, next, locks) {
  const active = new Set(Object.values(locks).map(lock => lock.environment_id).filter(isNetworkId))
  if (!active.size) return
  const current = await store.read()
  for (const group of current.networks) {
    if (!active.has('network:' + group.id)) continue
    const row = next.networks?.find?.(n => n.id === group.id)
    const members = devices => group.deviceIds.map(id => devices?.find?.(d => d.id === id))
    if (!isDeepStrictEqual(row, group) || !isDeepStrictEqual(members(next.devices), members(current.devices))) {
      conflict('组网「' + group.name + '」正在真机核验，请结束后再修改组网或成员设备。')
    }
  }
}
