import { isDeepStrictEqual } from 'node:util'
import { hasHostPanel, hostProfile } from '../host-panel.js'
import { endpointLabel, slotNames } from '../manual-slots.js'
import { wireHistoryKey } from '../manual-wiring.js'
import { wireEvidence } from './wire-history.js'
import { resolveWiringPaths } from '../verification-paths.js'
import { reviewWiring, wireDifference } from '../network-review.js'
import { endpointAlias } from './environment.js'

// Direct environment IDs cannot contain ':'. A topology never owns credentials.
export const isNetworkId = id => typeof id === 'string' && id.startsWith('network:')
const temporary = 'combination:temporary'
export const isVerificationSelection = id => isNetworkId(id) || id === temporary ||
  (typeof id === 'string' && id.startsWith('device:'))
const roles = ['host', 'array']

function conflict(message) {
  throw Object.assign(new Error(message), { statusCode: 409 })
}

// Only an inventory predating connectionIds and without collection evidence
// uses the legacy address lookup. An explicit [] means manual only.
function deviceTargets(device, environments, snapshot) {
  const { kind, address, connectionIds } = device
  const observations = kind === 'host' ? [device.hostDiscovery?.profile].filter(Boolean) : device.discovery?.profiles || []
  if (connectionIds && observations.some(p => !connectionIds.includes(p.id))) return []
  const bound = connectionIds ?? (observations.length ? observations.map(p => p.id) : null)
  const other = kind === 'host' ? 'array' : 'host'
  const matches = environments.filter(env => {
    const endpoint = env[kind]
    if (!endpoint?.ip || endpoint.legacy_alias) return false
    if (bound && !bound.includes(env.id)) return false
    const source = observations.find(p => p.id === env.id)
    if (source && source.ip !== endpoint.ip) return false
    return endpoint.ip === address || (kind === 'array' && (source?.controller || connectionIds?.length > 1))
  })
  // Secondary controller addresses must belong to this same saved device.
  if (connectionIds && !matches.some(env => env[kind].ip === address)) return []
  return matches.map(env => {
    const endpoint = env[kind]
    const controller = kind === 'array' && !device.discovery?.failedAt &&
      observations.find(p => p.id === env.id && p.ip === endpoint.ip)?.controller
    const mgmt = new Set(endpoint.protected?.mgmt_ips || [])
    if (kind === 'array' && bound && matches.length > 1) {
      for (const match of matches) mgmt.add(match.array.ip)
    }
    return {
      key: device.id + ':' + env.id, device_id: device.id, name: device.name,
      address: endpoint.ip, profile_id: env.id, paired: Boolean(env[other]),
      profile_version: env.updated_at || '', binding_revision: snapshot.bindingRevisions?.[kind + ':' + env.id] || 0,
      ...(bound && { bound: true }),
      ...(mgmt.size && { mgmt_ips: [...mgmt] }),
      ...(kind === 'host' && endpoint.protected?.mgmt_nics?.length && { mgmt_nics: endpoint.protected.mgmt_nics }),
      ...(controller && { login_controller: controller }),
    }
  })
}

function choices(network, devices, environments, snapshot) {
  const members = network.deviceIds.map(id => devices.get(id)).filter(d => roles.includes(d.kind))
  const targets = { host: [], array: [] }
  const matches = members.map(device => deviceTargets(device, environments, snapshot))
  members.forEach((device, index) => {
    // Address-only legacy matches may never borrow one side of an unrelated pair.
    const items = matches[index].filter(item => item.bound || !item.paired ||
      matches.some((peers, i) => members[i].kind !== device.kind && peers.some(p => p.profile_id === item.profile_id)))
    if (items.length) targets[device.kind].push(...items)
    else targets[device.kind].push({
      key: device.id + ':', device_id: device.id, name: device.name, address: device.address, profile_id: '',
      needs_repair: Boolean(device.connectionIds?.length || device.hostDiscovery?.profile || device.discovery?.profiles?.length),
    })
  })
  return { id: 'network:' + network.id, name: network.name, targets }
}

// One temporary picker, not a Cartesian product of credentials. No network,
// controller path, or cable is synthesized for these choices.
export function verificationDevices(snapshot, environments) {
  const options = []
  const targets = { host: [], array: [] }
  for (const device of snapshot.devices) {
    if (!roles.includes(device.kind)) continue
    const items = deviceTargets(device, environments, snapshot).filter(item => item.bound)
    if (!items.length) continue
    targets[device.kind].push(...items)
    options.push({ id: 'device:' + device.id, name: device.name, revision: snapshot.revision,
      targets: { host: [], array: [], [device.kind]: items }, links: [] })
  }
  if (targets.host.length && targets.array.length) {
    options.push({ id: temporary, name: '主机 + 阵列', targets, revision: snapshot.revision, links: [] })
  }
  return options
}

export function verificationNetworks(snapshot, environments) {
  const devices = new Map(snapshot.devices.map(d => [d.id, d]))
  const ref = end => end.deviceId + '/' + end.portId
  return snapshot.networks.map(n => ({
    ...choices(n, devices, environments, snapshot), revision: snapshot.revision, links: wiring(n, devices, snapshot, true),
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
        ...(observed && { port_id: observed.portId, slot_port: observed.slotPort, link_status: observed.linkStatus, collected_at: time,
          ...(observed.nic && { check_ip: true }) }),
      }]
    })))
  }
  const end = ({ deviceId, portId }) => endpoints.get(deviceId).get(portId)
  const reviews = reviewWiring(network.deviceIds.map(id => devices.get(id)), network, snapshot)
  return network.links.map(({ a, b, label, note }, index) => {
    const difference = wireDifference(reviews[index])
    return { a: end(a), b: end(b), ...(label && { label }), ...(note && { note }),
      ...(difference && { peer_conflict: difference }),
      evidence: wireEvidence(snapshot.wire_history?.[wireHistoryKey(network.id, { a, b })], snapshot.revision) }
  })
}

// Re-resolve the server-owned snapshot, role and address at launch. The browser
// supplies only the selected references, never endpoint objects or wiring.
export async function resolveVerificationNetwork(topology, store, id, selection) {
  const [snapshot, environments] = await Promise.all([topology.read(), store.list()])
  if (!selection || selection.revision !== snapshot.revision) conflict('设备或环境组网已变更，请重新读取并选择。')
  const devices = new Map(snapshot.devices.map(d => [d.id, d]))
  const network = isNetworkId(id) && snapshot.networks.find(n => 'network:' + n.id === id)
  const option = network ? choices(network, devices, environments, snapshot)
    : verificationDevices(snapshot, environments).find(item => item.id === id)
  if (!option) conflict('核验设备或组网已变更，请重新读取并选择。')
  const profiles = new Set()
  const selected = {}
  const saved = { revision: snapshot.revision }
  const result = { id, name: option.name, host: null, array: null }
  for (const role of roles) {
    const targets = option.targets[role]
    if (!targets.length && selection[role] == null) continue
    const chosen = targets.find(item => item.key === selection[role])
    if (!chosen) conflict('设备或 SSH 连接已变更，请重新选择核验目标。')
    if (!chosen.address || !chosen.profile_id) conflict('请先补充「' + chosen.name + '」的管理地址和 SSH 连接。')
    const version = selection.profile_versions?.[role]
    // Allow old address-only network callers that predate connection versions.
    const binding = selection.binding_revisions?.[role]
    if (((chosen.bound || version != null) && (version ?? '') !== chosen.profile_version) ||
        (binding != null && binding !== chosen.binding_revision)) {
      conflict('设备 SSH 连接已变更，请重新读取并选择核验目标。')
    }
    const profile = environments.find(env => env.id === chosen.profile_id)
    profiles.add(profile)
    selected[role] = chosen
    const endpoint = { ...profile[role] }
    if (chosen.mgmt_ips) endpoint.protected = { ...endpoint.protected, mgmt_ips: chosen.mgmt_ips }
    result[role] = endpoint
    if (role === 'array') {
      const model = devices.get(chosen.device_id).model
      if (model) result.array_model = model
      if (profile.firmware_version) result.firmware_version = profile.firmware_version
    }
    result[role + '_alias'] = endpointAlias(profile.id, role)
    saved[role] = { device_id: chosen.device_id, name: chosen.name, profile_id: profile.id,
      profile_version: chosen.profile_version, binding_revision: chosen.binding_revision,
      ...(chosen.login_controller && { login_controller: chosen.login_controller }) }
  }
  if (!profiles.size) conflict('组网中没有可核验的主机或阵列。')
  const originalPair = selected.host && selected.host.profile_id === selected.array?.profile_id
  for (const [role, item] of Object.entries(selected)) {
    if (!item.paired || originalPair) continue
    if (!item.bound) conflict('旧记录请选同一套主机和阵列，或先在设备管理中确认各自的 SSH 连接。')
    // Removing a whitelist on its own could enable the default open mode.
    delete result[role].test_resources
    result[role].protected = { ...result[role].protected, strict_isolation: true }
  }
  if (network) {
    result.network = { id: network.id, name: network.name, ...saved, links: wiring(network, devices, snapshot) }
    const { paths, issue } = resolveWiringPaths(result.network.links, selection.paths, selected, selection.host_interfaces)
    if (issue) conflict(issue)
    if (paths) result.network.paths = paths
  } else {
    if (selection.paths != null || selection.host_interfaces != null) conflict('目标和对照路径需要已保存组网的接线。')
    result.name = Object.values(selected).map(item => item.name).join(' + ')
    result.device_selection = saved
  }
  const [first] = profiles
  const original = profiles.size === 1 && (originalPair || !first.host || !first.array) ? first : null
  for (const key of ['service_topology', 'stimulus_playbook']) {
    // A legacy playbook only describes its original endpoints. A saved
    // network may supply an explicit replacement for this combination.
    const value = network?.[key] ?? original?.[key]
    if (value) result[key] = value
  }
  result.profile_ids = [...profiles].map(profile => profile.id)
  result.device_ids = Object.values(selected).map(item => item.device_id)
  // A different controller is still the same physical array. Include it for
  // contention with inventory, SSH and old clients, never for execution.
  if (selected.array?.bound) {
    const siblings = option.targets.array.filter(item => item.device_id === selected.array.device_id && item !== selected.array)
    if (siblings.length) {
      result.lock_ips = siblings.map(item => item.address)
      result.lock_profiles = siblings.map(item => item.profile_id)
    }
  }
  return result
}

// Edits to other, unrelated networks remain possible during a verification.
export async function guardNetworkEdit(store, next, locks) {
  const active = new Set(Object.values(locks).map(lock => lock.environment_id).filter(isNetworkId))
  const devices = new Set(Object.values(locks).flatMap(lock => lock.device_ids || []))
  if (!active.size && !devices.size) return
  const current = await store.read()
  for (const device of current.devices) {
    if (devices.has(device.id) && !isDeepStrictEqual(device, next.devices?.find?.(d => d.id === device.id))) {
      conflict('设备「' + device.name + '」正在真机核验，请结束后再修改设备。')
    }
  }
  for (const group of current.networks) {
    if (!active.has('network:' + group.id)) continue
    const row = next.networks?.find?.(n => n.id === group.id)
    const members = devices => group.deviceIds.map(id => devices?.find?.(d => d.id === id))
    if (!isDeepStrictEqual(row, group) || !isDeepStrictEqual(members(next.devices), members(current.devices))) {
      conflict('组网「' + group.name + '」正在真机核验，请结束后再修改组网或成员设备。')
    }
  }
}
