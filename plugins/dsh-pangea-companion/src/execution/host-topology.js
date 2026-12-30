import { physicalMac } from '../switch-discovery.js'
import { isIP } from 'node:net'
import { normalizeLacp } from './lacp.js'

function invalid() {
  throw Object.assign(new Error('主机网口采集记录无效，请重新采集。'), { statusCode: 400 })
}

function stamp(value) {
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) invalid()
  return value
}

function label(value = '') {
  if (typeof value !== 'string' || value.length > 256 || /[\x00-\x1f\x7f]/.test(value)) invalid()
  return value.trim()
}

function card(row) {
  const result = {}
  if (row.bdf !== undefined) {
    if (typeof row.bdf !== 'string' || !/^[a-f\d]{4}:[a-f\d]{2}:[a-f\d]{2}\.[0-7]$/i.test(row.bdf)) invalid()
    result.bdf = row.bdf.toLowerCase()
  }
  for (const key of ['slot', 'model', 'driver']) {
    if (row[key] !== undefined) result[key] = label(row[key])
  }
  return result
}

function observation(row) {
  const { name, ips, speedMbps, link, kind, bond = '', vlan = '', parent = '', collectedAt } = row || {}
  if (!['physical', 'bond', 'vlan', 'virtual'].includes(kind) || !['unknown', 'up', 'down'].includes(link) ||
    !name || ![name, bond, parent].every(s => typeof s === 'string' && /^[^\s\x00-\x1f/:]{0,96}$/.test(s)) ||
    typeof vlan !== 'string' || !/^\d{0,4}$/.test(vlan) || !Array.isArray(ips) ||
    !ips.every(ip => typeof ip === 'string' && isIP(ip)) ||
    (speedMbps !== null && !(Number.isSafeInteger(speedMbps) && speedMbps > 0))) invalid()
  const info = card(row)
  if (row.portName !== undefined) info.portName = label(row.portName)
  if (row.devPort !== undefined) {
    if (!Number.isSafeInteger(row.devPort) || row.devPort < 0) invalid()
    info.devPort = row.devPort
  }
  if (physicalMac(row.currentMac)) info.currentMac = physicalMac(row.currentMac)
  if (row.permanentMac !== undefined) {
    if (typeof row.permanentMac !== 'string' || !/^(?:[a-f\d]{2}:){5}[a-f\d]{2}$/i.test(row.permanentMac)) invalid()
    info.permanentMac = row.permanentMac.toLowerCase()
  }
  if (row.lldpIssue !== undefined) {
    if (!['multiple', 'incomplete'].includes(row.lldpIssue) || kind !== 'physical' || row.wwpn || vlan) invalid()
    info.lldpIssue = row.lldpIssue
    if (row.lldpIssue === 'incomplete' && row.lldpChassis && !row.lldpNeighbor) {
      const chassisId = label(row.lldpChassis.chassisId)
      if (chassisId) info.lldpChassis = { chassisId, systemName: label(row.lldpChassis.systemName) }
    }
  } else if (row.lldpNeighbor && kind === 'physical' && !row.wwpn && !vlan) {
    const neighbor = Object.fromEntries(['chassisId', 'systemName', 'portId', 'portDescription'].map(k => [k, label(row.lldpNeighbor[k])]))
    if (neighbor.portId && (neighbor.systemName || neighbor.chassisId)) info.lldpNeighbor = neighbor
  }
  if (row.wwpn !== undefined) {
    if (typeof row.wwpn !== 'string' || !/^(?:0x)?[a-f\d]{16}$/i.test(row.wwpn)) invalid()
    info.wwpn = '0x' + row.wwpn.toLowerCase().replace(/^0x/, '')
  }
  return { name, ips, speedMbps, link, kind, bond, vlan, parent, ...info, collectedAt: stamp(collectedAt) }
}

// Do not save raw SSH output or endpoint objects in the shared device library.
export function normalizeHostFields({ kind, hostDiscovery, ports }) {
  const result = {}
  if (hostDiscovery !== undefined) {
    const { profile, collectedAt, logical = [], system, cards } = hostDiscovery || {}
    if (kind !== 'host' || typeof profile?.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(profile.id) ||
        typeof profile.ip !== 'string' || !profile.ip || /[\s/@?#\\]/.test(profile.ip) || !Array.isArray(logical)) invalid()
    const discovery = { collectedAt: stamp(collectedAt), profile: { id: profile.id, ip: profile.ip }, logical: logical.map(observation) }
    if (hostDiscovery.failedAt) discovery.failedAt = stamp(hostDiscovery.failedAt)
    if (system !== undefined) {
      if (typeof system?.virtual !== 'boolean') invalid()
      discovery.system = { vendor: label(system.vendor), product: label(system.product), version: label(system.version), virtual: system.virtual }
      if (system.hostname) discovery.system.hostname = label(system.hostname)
    }
    if (cards !== undefined) {
      if (!Array.isArray(cards) || cards.some(item => !item?.bdf)) invalid()
      discovery.cards = cards.map(card)
    }
    result.hostDiscovery = discovery
  }
  result.ports = ports.map(port => {
    if (port?.hostPlacement === undefined && port?.hostObserved === undefined) return port
    const { hostPlacement, hostObserved, ...clean } = port
    if (hostPlacement && kind === 'host') {
      const slot = label(hostPlacement.slot), portName = label(hostPlacement.portName)
      if (slot || portName) clean.hostPlacement = { slot, portName }
    }
    if (hostObserved !== undefined) {
      const row = observation(hostObserved)
      // The UI label remains stable across Linux interface renames. The
      // observed name drives verification and only the current link is live.
      if (row.kind !== 'physical' || !result.hostDiscovery) invalid()
      clean.hostObserved = row
      clean.link = !result.hostDiscovery.failedAt && row.collectedAt === result.hostDiscovery.collectedAt ? row.link : 'unknown'
      if (clean.link === 'up' && !result.hostDiscovery.system?.virtual && !row.vlan && !row.parent && !row.wwpn) {
        const lacp = normalizeLacp(hostObserved.lacp)
        if (lacp && lacp.bond === row.bond) row.lacp = lacp
        const peer = physicalMac(hostObserved.neighborMac)
        if (peer && !hostObserved.master && !row.bond && (!row.lldpIssue || row.lldpChassis) && !hostObserved.lldpNeighbor) row.neighborMac = peer
      }
    }
    return clean
  })
  return result
}
