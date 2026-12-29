import { isDeepStrictEqual } from 'node:util'
import { mergeDorado } from '../dorado-discovery.js'
import { mergeHost } from '../host-discovery.js'
import { mergeSwitch } from '../switch-discovery.js'
import { findTopologyPeers, incompleteProbe, isInferredDirect, isMixedCandidate } from '../switch-peers.js'
import { socketKey, wireHistoryKey } from '../manual-wiring.js'

const methods = {
  host: ['hostDiscovery', 'hostObserved', mergeHost],
  array: ['discovery', 'observed', mergeDorado],
  switch: ['switchDiscovery', 'switchObserved', mergeSwitch],
}
const sources = new Set(['lldp', 'lacp', 'mac', 'arp', 'counter', 'tcpdump', 'dual_marker'])
const pair = ({ a, b }) => [socketKey(a), socketKey(b)].sort().join('|')
const members = ids => [...ids].sort().join('|')
const scanKey = (kind, profiles) => kind + ':' + profiles.map(p => p.id).join('|')

// Only a previous server snapshot or the in-process collectors can supply
// history. The public topology POST never supplies a strength or a timestamp.
export function wireEvidence(record, revision) {
  const { source, strength, checked_at, revision: saved } = record || {}
  if (!sources.has(source) || !['candidate', 'observed'].includes(strength) ||
      !Number.isSafeInteger(saved) || saved < 1 || saved > revision ||
      typeof checked_at !== 'string' || new Date(checked_at).toJSON() !== checked_at) {
    return { source: 'manual', strength: 'manual', stale: false }
  }
  // Old double-marker receipts did not certify unique endpoint MACs.
  const inferred = source === 'dual_marker' && strength === 'observed' && record.directInferred === true
  return { source, strength: !inferred && ['mac', 'arp', 'dual_marker'].includes(source) ? 'candidate' : strength,
    ...(inferred && { directInferred: true }),
    checked_at, revision: saved, stale: saved !== revision }
}

function remember(map, key, value, limit) {
  map.delete(key)
  map.set(key, value)
  if (map.size > limit) map.delete(map.keys().next().value)
}

// A normal refresh re-stamps both a scan and its fresh rows. Preserve the
// difference between a newly seen port and one left behind by a partial scan.
function comparableScan(device) {
  const [field, observation] = methods[device.kind]
  const scan = device[field]
  if (!scan?.collectedAt || scan.failedAt) return device
  return { ...device, [field]: { ...scan, collectedAt: null }, ports: device.ports.map(p => {
    if (p[observation]?.collectedAt !== scan.collectedAt) return p
    const row = { ...p[observation], collectedAt: null }
    // Traffic counters advance between captures even on an unchanged cable.
    // Retain negotiated link properties, VLAN and aggregate identities.
    if (device.kind === 'switch' && row.stats) {
      const { speedMbps, duplex, flowControl } = row.stats
      row.stats = { speedMbps, duplex, flowControl }
    }
    return { ...p, [observation]: row }
  }) }
}

// Replay a successful collector response through the same identity mapping as
// the editor. Old rows left in place by a partial scan must not qualify.
function authentic(device, captures, normalize) {
  const [field, observation, merge] = methods[device.kind]
  const scan = device[field]
  if (!scan?.collectedAt || scan.failedAt) return
  const profiles = scan.profiles || [scan.profile]
  const record = captures.get(scanKey(device.kind, profiles))
  if (!record || record.result.collectedAt !== scan.collectedAt) return
  try {
    const seed = { ...device, ports: device.ports.map(p => p[observation]
      ? { ...p, [observation]: { ...p[observation], collectedAt: '1970-01-01T00:00:00.000Z' } } : p) }
    const replay = normalize(merge(seed, record.result, record.profiles).device)
    if (replay.address !== device.address || !isDeepStrictEqual(replay[field], scan)) return
    const fresh = list => list.filter(p => p[observation]?.collectedAt === scan.collectedAt)
      .map(p => [p.id, p[observation]]).sort(([a], [b]) => a.localeCompare(b))
    if (isDeepStrictEqual(fresh(replay.ports), fresh(device.ports))) return new Date(scan.collectedAt).toISOString()
  } catch { /* Keep the wire as manual if the edited inventory cannot be replayed. */ }
}

function passiveRows(devices, trusted) {
  const ports = new Map()
  const inventory = devices.map(d => ({ ...d, ports: d.ports.map(({ peerMac, peerPortId, ...p }) => {
    ports.set(socketKey({ deviceId: d.id, portId: p.id }), p)
    return p
  }) }))
  const records = new Map()
  for (const row of findTopologyPeers(inventory)) {
    if (!row.b || !['matched', 'candidate'].includes(row.status)) continue
    const firstAt = trusted.get(row.a.deviceId), secondAt = trusted.get(row.b.deviceId)
    if (!firstAt || !secondAt) continue
    const first = ports.get(socketKey(row.a)), second = ports.get(socketKey(row.b))
    const lldp = first.switchObserved?.neighbors.length || second.hostObserved?.lldpNeighbor || first.hostObserved?.lldpNeighbor
    const source = row.source || (lldp ? 'lldp' : first.switchObserved ? 'mac' : first.hostObserved?.lacp ? 'lacp' : 'arp')
    const strength = row.status === 'matched' && source !== 'arp' ? 'observed' : 'candidate'
    const reverse = second.hostObserved?.lldpNeighbor && !first.switchObserved?.neighbors.length
    const checked_at = source === 'lacp' ? [firstAt, secondAt].sort()[0] : reverse ? secondAt : firstAt
    records.set(pair(row), { source, strength, checked_at })
  }
  return records
}

export class WireHistory {
  #captures = new Map()
  #probes = new Map()

  record(input, result) {
    if (input.action !== 'probe_direct') {
      const kind = { collect_switch: 'switch', collect_host: 'host', collect_dorado: 'array' }[input.action]
      if (!kind || !result.collectedAt) return
      const profiles = input.profiles || input.profile
      remember(this.#captures, scanKey(kind, input.profiles || [input.profile]), { result, profiles }, 128)
      return
    }
    const group = members(input.deviceIds)
    if (result.pending) {
      for (const portId of input.portIds) {
        const sender = socketKey({ deviceId: input.hostId, portId })
        remember(this.#probes, group + ':' + sender, { group, revision: input.revision, sender }, 4096)
      }
      return
    }
    const checked_at = new Date().toISOString()
    const senders = new Set()
    for (const row of result.measurements) {
      const key = group + ':' + socketKey(row.a)
      // A negative retest also supersedes the previous match for this NIC.
      const attempt = { group, revision: input.revision, sender: socketKey(row.a) }
      remember(this.#probes, key, attempt, 4096)
      if (senders.has(key)) continue
      senders.add(key)
      if (row.conflict) continue
      const capture = row.method === 'tcpdump'
      if (capture && row.cleanup !== undefined && row.cleanup !== result.cleanup) continue
      const learned = input.mixed && capture && row.observedSwitch && row.reason && !row.b &&
        ['verified', 'not-started'].includes(result.cleanup)
      const valid = input.mixed ? isMixedCandidate(row) : capture
        ? Number.isInteger(row.hits) && row.hits >= 1 && row.hits <= 3
        : (row.method ?? 'counter') === 'counter' && isDeepStrictEqual(row.rounds, [7, 13])
      if (!learned && (!row.b || row.reason || !valid || (capture && result.cleanup !== 'verified'))) continue
      const source = learned ? 'mac' : input.mixed ? 'dual_marker' : capture ? 'tcpdump' : 'counter'
      const inferred = input.mixed && result.coverage && isInferredDirect(row, result.coverage)
      const partial = incompleteProbe(row, result.coverage) || (capture && !result.coverage)
      const strength = (input.mixed ? !inferred : partial) ? 'candidate' : 'observed'
      attempt.receiver = socketKey(row.b || row.observedSwitch)
      attempt.pair = pair({ a: row.a, b: row.b || row.observedSwitch })
      attempt.evidence = { source, strength, checked_at, ...(inferred && { directInferred: true }) }
    }
  }

  project(snapshot, previous, normalize) {
    const saving = Boolean(normalize)
    const revision = snapshot.revision + Number(saving)
    const prior = new Map(previous.devices.map(d => [d.id, d]))
    const priorNetworks = new Map((previous.networks || []).map(n => [n.id, n]))
    const byId = new Map(snapshot.devices.map(d => [d.id, d]))
    const trusted = new Map()
    if (saving && this.#captures.size) {
      for (const device of snapshot.devices) {
        const at = authentic(device, this.#captures, normalize)
        if (at) trusted.set(device.id, at)
      }
    }
    const history = {}, peers = {}
    for (const network of snapshot.networks) {
      const devices = network.deviceIds.map(id => byId.get(id))
      const records = trusted.size >= 2 ? passiveRows(devices, trusted) : new Map()
      const measured = new Map(), attempted = new Set(), claims = new Map()
      const group = members(network.deviceIds)
      const saved = priorNetworks.get(network.id)
      const sameGroup = saved && members(saved.deviceIds) === group
      const unchanged = !saving || devices.every(d => isDeepStrictEqual(prior.get(d.id), d))
      const sameInventory = unchanged || devices.every(d => prior.has(d.id) &&
        isDeepStrictEqual(comparableScan(prior.get(d.id)), comparableScan(d)))
      if (this.#probes.size && sameInventory) {
        for (const probe of this.#probes.values()) {
          if (probe.group !== group || probe.revision !== snapshot.revision) continue
          attempted.add(probe.sender)
          if (!probe.receiver) continue
          attempted.add(probe.receiver)
          claims.set(probe.receiver, (claims.get(probe.receiver) || 0) + 1)
          measured.set(probe.pair, probe)
        }
      }
      // A unique capture on a *different* socket must not turn the planned
      // wire green. Keep that observation separate, scoped to this host jack,
      // this network and its exact inventory. Only server receipts enter here.
      const hosts = new Map(), targets = new Map()
      const planned = new Map(network.links.flatMap(({ a, b }) =>
        [[socketKey(a), socketKey(b)], [socketKey(b), socketKey(a)]]))
      if (sameInventory && (measured.size || previous.wire_peers || previous.wire_history)) {
        for (const device of devices) {
          if (device.kind !== 'array' && device.kind !== 'host') continue
          const index = device.kind === 'host' ? hosts : targets
          for (const port of device.ports) {
            const ref = { deviceId: device.id, portId: port.id }
            index.set(socketKey(ref), ref)
          }
        }
      }
      if (sameInventory && sameGroup) {
        // An edit changes the planned pair, not the socket that received the
        // last packet. Recover its exact endpoint from the original wire.
        const priorHits = new Map()
        for (const line of saved.links) {
          const [a, b] = hosts.has(socketKey(line.a)) ? [line.a, line.b] : [line.b, line.a]
          const sender = socketKey(a)
          if (planned.get(sender) === socketKey(b)) continue
          const record = previous.wire_history?.[wireHistoryKey(network.id, line)]
          if (record) priorHits.set(sender, { ...record, target: b })
        }
        for (const [sender, a] of hosts) {
          const prior = previous.wire_peers?.[network.id + ':' + sender] || priorHits.get(sender)
          const b = prior?.target && targets.get(socketKey(prior.target))
          if (!b || prior.stale || attempted.has(sender)) continue
          const receiver = socketKey(b)
          if (attempted.has(receiver) || (!planned.has(sender) && !planned.has(receiver))) continue
          const evidence = wireEvidence(prior, snapshot.revision)
          if (evidence.stale || evidence.strength !== 'observed' || !['tcpdump', 'dual_marker'].includes(evidence.source)) continue
          measured.set(pair({ a, b }), { sender, receiver, evidence })
          claims.set(receiver, (claims.get(receiver) || 0) + 1)
        }
      }
      for (const { sender, receiver, evidence } of measured.values()) {
        if (hosts.has(sender) && targets.has(receiver) && claims.get(receiver) === 1 &&
            planned.get(sender) !== receiver && (planned.has(sender) || planned.has(receiver)) &&
            evidence.strength === 'observed' && ['tcpdump', 'dual_marker'].includes(evidence.source)) {
          peers[network.id + ':' + sender] = { ...evidence, revision, stale: false, target: targets.get(receiver) }
        }
      }
      for (const line of network.links) {
        const key = wireHistoryKey(network.id, line)
        const old = wireEvidence(previous.wire_history?.[key], revision)
        const probe = measured.get(pair(line))
        const sample = probe && claims.get(probe.receiver) === 1 ? probe.evidence : null
        const retested = attempted.has(socketKey(line.a)) || attempted.has(socketKey(line.b))
        const previousCapture = old.source === 'tcpdump' || old.source === 'dual_marker'
        const record = sample || records.get(pair(line))
        const reusable = saving && previousCapture && old.strength === 'observed' &&
          old.revision === snapshot.revision && sameInventory && sameGroup
        if (sample || (record && (!reusable || record.strength === 'observed') &&
            (!old.checked_at || record.checked_at > old.checked_at))) {
          history[key] = { ...record, revision, stale: false }
        } else if (previousCapture && retested) {
          // Keep the timestamp for reference, but never revive a contradicted
          // match after reopening the workbench.
          history[key] = { ...old, strength: 'candidate' }
          delete history[key].directInferred
        } else if (reusable) {
          // A label edit or the removal of an unrelated cable is not a new scan.
          history[key] = { ...old, revision, stale: false }
        } else if (old.checked_at) history[key] = old
      }
    }
    if (Object.keys(history).length) snapshot.wire_history = history
    if (Object.keys(peers).length) snapshot.wire_peers = peers
    return snapshot
  }
}
