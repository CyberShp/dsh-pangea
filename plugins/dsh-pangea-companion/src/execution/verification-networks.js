import { isDeepStrictEqual } from 'node:util'
import { hasHostPanel, hostProfile } from '../host-panel.js'
import { endpointLabel, slotNames } from '../manual-slots.js'
import { wireHistoryKey } from '../manual-wiring.js'
import { wireEvidence } from './wire-history.js'
import { resolveWiringPaths } from '../verification-paths.js'
import { endpointAlias } from './environment.js'

// Direct environment IDs cannot contain ':'. A topology never owns credentials.
export const isNetworkId = id => typeof id === 'string' && id.startsWith('network:')
const roles = ['host', 'array']

function conflict(message) {
  throw Object.assign(new Error(message), { statusCode: 409 })
}

function choices(network, devices, environments) {
  const members = network.deviceIds.map(id => devices.get(id))
  // A different management address belongs to this array only if the
  // collector actually matched that profile and reported the local controller.
  const loginController = (d, env) => d.kind === 'array' && d.discovery?.profiles?.find(p =>
    p.controller && p.id === env.id && p.ip === env.array?.ip)?.controller
  const matchesDevice = (device, env) => Boolean(env[device.kind] &&
    ((device.address && device.address === env[device.kind].ip) || loginController(device, env)))
  const targets = {}
  for (const role of roles) {
    const other = role === 'host' ? 'array' : 'host'
    targets[role] = members.filter(d => d.kind === role).flatMap(device => {
      // Never silently borrow a paired profile whose peer is outside this network.
      const matches = environments.filter(env =>
        matchesDevice(device, env) && (!env[other] ||
          members.some(d => d.kind === other && matchesDevice(d, env))))
      return (matches.length ? matches : [null]).map(env => ({
        key: device.id + ':' + (env?.id || ''),
        device_id: device.id, name: device.name, address: env?.[role]?.ip || device.address, profile_id: env?.id || '',
        paired: Boolean(env?.[other]),
        ...(env?.[role]?.protected?.mgmt_ips?.length && { mgmt_ips: env[role].protected.mgmt_ips }),
        ...(role === 'host' && env?.host?.protected?.mgmt_nics?.length && { mgmt_nics: env.host.protected.mgmt_nics }),
        ...(env && loginController(device, env) && { login_controller: loginController(device, env) }),
      }))
    })
  }
  return { id: 'network:' + network.id, name: network.name, targets }
}

export function verificationNetworks(snapshot, environments) {
  const devices = new Map(snapshot.devices.map(d => [d.id, d]))
  const ref = end => end.deviceId + '/' + end.portId
  return snapshot.networks.map(n => ({
    ...choices(n, devices, environments), revision: snapshot.revision, links: wiring(n, devices, snapshot, true),
    // Keep the last selection usable after a refresh or cable reorder, never
    // apply an old index to a new wire.
    link_keys: n.links.map(({ a, b }) => [ref(a), ref(b)].sort().join('|')),
  }))
}

// Follow only measured member → bond and parent → VLAN relationships on
// this host. A suffix such as ".100" alone says nothing about its parent.
function hostLayers(discovery) {
  const bonds = new Map()
  const vlans = new Map()
  for (const row of discovery?.logical || []) {
    if (row.collectedAt !== discovery.collectedAt) continue
    if (row.kind === 'bond') bonds.set(row.name, row)
    if (row.kind === 'vlan' && row.parent) {
      if (!vlans.has(row.parent)) vlans.set(row.parent, [])
      vlans.get(row.parent).push(row)
    }
  }
  return physical => {
    const logical = []
    const seen = new Set([physical.name])
    function walk(row, via) {
      const bond = bonds.get(row.bond)
      const tags = vlans.get(row.name) || []
      for (const upper of bond ? [bond, ...tags] : tags) {
        if (seen.has(upper.name)) continue
        seen.add(upper.name)
        const route = [...via, upper.name]
        logical.push({ nic: upper.name, ips: upper.ips, via: route })
        walk(upper, route)
      }
    }
    walk(physical, [physical.name])
    return logical.length ? { logical } : {}
  }
}

function wiring(network, devices, snapshot, includeManual = false) {
  const endpoints = new Map()
  for (const id of network.deviceIds) {
    const device = devices.get(id)
    const slots = slotNames(device)
    const cards = new Map(device.slots?.map(s => [s.name, s]))
    const layers = hostLayers(device.hostDiscovery)
    const model = hasHostPanel(device) ? hostProfile(device).label : device.model === 'auto' ? '' : device.model
    endpoints.set(id, new Map(device.ports.map(p => {
      const slot = slots.get(p.id)
      const card = cards.get(slot)
      const time = !device.discovery?.failedAt && device.discovery?.collectedAt
      const observed = time && p.observed?.collectedAt === time ? p.observed : null
      const swTime = device.switchDiscovery?.collectedAt
      const sw = swTime && !device.switchDiscovery?.failedAt && p.switchObserved?.collectedAt === swTime ? p.switchObserved : null
      const hostTime = !device.hostDiscovery?.failedAt && device.hostDiscovery?.collectedAt
      const nic = hostTime && p.hostObserved?.collectedAt === hostTime ? p.hostObserved : null
      const cardModel = nic?.model || (time && card?.observed?.collectedAt !== time ? '' : card?.type)
      // An operator's mark is for the selector only. A missed scan cannot
      // turn a stale observation into a manual reading or a launch fact.
      const manual = includeManual && !device.switchDiscovery && !device.discovery && !p.observed && !p.hostObserved &&
        (p.link === 'up' || p.link === 'down')
      return [p.id, {
        device: device.name, role: device.kind,
        port: endpointLabel(nic || !p.hostObserved ? p : { ...p, hostObserved: undefined }, slot),
        ...(sw && { link_status: sw.link === 'up' ? 'LINK_UP' : sw.link === 'down' ? 'LINK_DOWN' : 'UNKNOWN', collected_at: swTime }),
        ...(manual && { manual_link: p.link }),
        ...(p.hostObserved && !nic && { host_missing: true }),
        ...(model && { device_model: model }),
        ...(cardModel && { card_model: cardModel }),
        ...(nic?.wwpn && { wwpn: nic.wwpn, collected_at: hostTime,
          link_status: nic.link === 'up' ? 'LINK_UP' : nic.link === 'down' ? 'LINK_DOWN' : 'UNKNOWN' }),
        ...(nic && !nic.wwpn && { nic: nic.name, ips: nic.ips, link_status: nic.link === 'up' ? 'LINK_UP' : nic.link === 'down' ? 'LINK_DOWN' : 'UNKNOWN',
          collected_at: hostTime, ...(nic.bond && { bond: nic.bond }), ...layers(nic) }),
        ...(observed && { port_id: observed.portId, slot_port: observed.slotPort, link_status: observed.linkStatus, collected_at: time }),
      }]
    })))
  }
  const end = ({ deviceId, portId }) => endpoints.get(deviceId).get(portId)
  return network.links.map(({ a, b, label, note }) => ({ a: end(a), b: end(b), ...(label && { label }), ...(note && { note }),
    evidence: wireEvidence(snapshot.wire_history?.[wireHistoryKey(network.id, { a, b })], snapshot.revision) }))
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
  const selected = {}
  const result = {
    id, name: network.name, host: null, array: null,
    network: { id: network.id, name: network.name, revision: snapshot.revision, links: wiring(network, devices, snapshot) },
  }
  for (const role of roles) {
    if (!targets[role].length) continue
    const chosen = targets[role].find(item => item.key === selection[role])
    if (!chosen) conflict('组网设备或直连配置已变更，请重新选择核验目标。')
    if (!chosen.address || !chosen.profile_id) conflict('请先补充「' + chosen.name + '」的管理地址和 SSH 连接。')
    const profile = environments.find(env => env.id === chosen.profile_id)
    profiles.add(profile)
    selected[role] = chosen
    result[role] = profile[role]
    const model = devices.get(chosen.device_id).model
    if (role === 'array' && model) result.array_model = model
    result[role + '_alias'] = endpointAlias(profile.id, role)
    result.network[role] = { device_id: chosen.device_id, name: chosen.name, profile_id: profile.id,
      ...(chosen.login_controller && { login_controller: chosen.login_controller }) }
  }
  if (!profiles.size) conflict('组网中没有可核验的主机或阵列。')
  if (profiles.size > 1 && [...profiles].some(profile => profile.host && profile.array)) {
    conflict('主机与阵列请选择同一套双端直连配置，或分别选择独立的单端配置。')
  }
  const { paths, issue } = resolveWiringPaths(result.network.links, selection.paths, selected, selection.host_interfaces)
  if (issue) conflict(issue)
  if (paths) result.network.paths = paths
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
