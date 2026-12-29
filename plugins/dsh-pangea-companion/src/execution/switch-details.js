import { physicalMac, switchPortKey } from '../switch-discovery.js'
import { normalizeLacp } from './lacp.js'
import { physical, trunkName } from './switch-output.js'

const lines = text => (text || '').split(/[\r\n]+/).map(line => line.trim())
const portName = value => physical.test(value) ? switchPortKey(value) : trunkName(value)
const memberState = /^(?:Selected|Unselect(?:ed)?|Standby|Indep(?:endent)?|Up|Down)$/i
const vlanType = /^(?:access|trunk|hybrid|dot1q-tunnel|qinq)$/i
const vlanList = /^(?:--?|all|none|\d[\d ,\-]*(?:to [\d ,\-]+)*)$/i
const countKeys = ['speedMbps', 'rxBytes', 'txBytes', 'rxPackets', 'txPackets', 'crc', 'rxErrors', 'txErrors']

// Keep the full decimal value of 64-bit byte counters, even past 2^53.
const count = value => Number.isSafeInteger(Number(value)) ? Number(value) : value
const flow = /^(?:enable[d]?|disable[d]?|on|off|auto|-)$/i

// Rebuild only data fields which can be emitted by this read-only collector.
// Do not save arbitrary CLI output or untrusted nested objects from the UI.
export function switchDetails(row) {
  const details = {}
  const trunk = typeof row.trunk === 'string' && trunkName(row.trunk)
  if (trunk) {
    details.trunk = trunk
    if (typeof row.trunkState === 'string' && memberState.test(row.trunkState)) details.trunkState = row.trunkState
    if (Array.isArray(row.trunkMacs)) {
      const macs = [...new Set(row.trunkMacs.map(physicalMac).filter(Boolean))].slice(0, 64)
      if (macs.length) details.trunkMacs = macs
    }
    const lacp = normalizeLacp(row.lacp)
    if (lacp?.bond === trunk && /^selected$/i.test(details.trunkState) && row.link === 'up') details.lacp = lacp
  }
  const v = row.vlan
  if (typeof v?.type === 'string' && vlanType.test(v.type) && Number.isInteger(v.pvid) && v.pvid > 0 && v.pvid < 4095 &&
      typeof v.allowed === 'string' && v.allowed.length <= 4096 && vlanList.test(v.allowed)) {
    details.vlan = { type: v.type.toLowerCase(), pvid: v.pvid, allowed: v.allowed }
  }
  if (row.stats) {
    const stats = {}
    for (const key of countKeys) {
      const n = row.stats[key]
      if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ||
          typeof n === 'string' && /^\d{16,20}$/.test(n)) stats[key] = n
    }
    const { duplex, flowControl } = row.stats
    if (typeof duplex === 'string' && /^(?:full|half|auto)$/i.test(duplex)) stats.duplex = duplex
    if (typeof flowControl === 'string' && (flow.test(flowControl) || /^RX (\S+) \/ TX (\S+)$/.exec(flowControl)?.slice(1).every(x => flow.test(x)))) {
      stats.flowControl = flowControl
    }
    if (Object.keys(stats).length) details.stats = stats
  }
  return details
}

// Huawei's PortState is ordered Activity..Expired, unlike the Linux decimal
// bit mask. Aggregation/Synchronization must be set, Defaulted/Expired clear.
const synced = value => /^[01]{2}11[01]{2}00$/.test(value)
function members(text) {
  const groups = new Map(), result = new Map()
  let group, partner, columns
  for (const line of lines(text)) {
    const head = /^(Eth-Trunk\d+)'s state information is\s*:/i.exec(line)
    if (head) {
      const name = trunkName(head[1])
      group = { name, actors: new Map(), partners: new Map(), invalid: !name || groups.has(name) }
      groups.set(name, group)
      partner = false
      columns = undefined
      continue
    }
    if (!group) continue
    if (/^Partner\s*:/i.test(line)) { partner = true; columns = undefined; continue }
    if (!partner) {
      const system = /\bSystem\s*ID\s*:\s*(\S+)/i.exec(line)
      if (system) {
        if (group.system) group.invalid = true
        group.system = physicalMac(system[1])
      }
      if (/\bOperat(?:e|ing)\s+status\s*:\s*down/i.test(line)) group.down = true
    }
    const fields = line.split(/\s+/)
    if (/^(?:Actor)?PortName$/i.test(fields[0])) {
      columns = fields.map(v => v.toLowerCase())
      continue
    }
    if (!columns || !physical.test(fields[0])) continue
    const k = switchPortKey(fields[0])
    const table = partner ? group.partners : group.actors
    const row = Object.fromEntries(columns.map((key, i) => [key, fields[i]]))
    // Keep the member relationship even for a down or unselected link.
    table.set(k, table.has(k) ? null : row)
  }
  for (const group of groups.values()) {
    if (group.invalid) continue
    for (const [name, actor] of group.actors) {
      if (!actor || result.has(name)) { result.set(name, null); continue }
      const row = { trunk: group.name, trunkState: actor.status }
      const peer = group.partners.get(name)
      if (!group.down && /^selected$/i.test(actor.status) && synced(actor.portstate) && synced(peer?.portstate) &&
          /^\d+$/.test(actor.portno) && /^\d+$/.test(peer.portno)) {
        row.lacp = normalizeLacp({ bond: group.name, actorSystem: group.system, actorPort: Number(actor.portno),
          partnerSystem: peer.systemid, partnerPort: Number(peer.portno) })
      }
      result.set(name, row)
    }
  }
  return result
}

function vlans(text) {
  const table = new Map()
  let current
  for (const line of lines(text)) {
    const [name, type, pvid, ...values] = line.split(/\s+/)
    const key = portName(name)
    if (key && vlanType.test(type) && /^\d{1,4}$/.test(pvid)) {
      current = { type, pvid: Number(pvid), allowed: values.join(' ') || '--' }
      table.set(key, table.has(key) ? null : current)
    } else if (current && /^\d/.test(line) && vlanList.test(line)) {
      if (current.allowed.length <= 4096) current.allowed += ' ' + line
    } else current = null
  }
  return table
}

function counters(text) {
  const table = new Map()
  let current, side
  for (const line of lines(text)) {
    const header = /^(\S+)\s+current state\s*:/i.exec(line)
    if (header) {
      side = null
      const name = portName(header[1])
      current = name && !trunkName(name) ? {} : null
      if (current) table.set(name, table.has(name) ? null : current)
      continue
    }
    if (!current || /^Description\s*:/i.test(line)) continue
    const speed = /(?:^|,\s*)Speed\s*:\s*(\d{1,8})\b/i.exec(line)
    const duplex = /(?:^|,\s*)Duplex\s*:\s*(FULL|HALF|AUTO)\b/i.exec(line)
    const flowPair = /^Input Flow-control\s*:\s*([^,\s]+),\s*Output Flow-control\s*:\s*([^,\s]+)/i.exec(line)
    const simple = /(?:^|,\s*)Flow-control\s*:\s*([^,\s]+)/i.exec(line)
    if (speed) current.speedMbps = Number(speed[1])
    if (duplex) current.duplex = duplex[1].toUpperCase()
    if (flowPair) current.flowControl = (flowPair[1] === flowPair[2] ? flowPair[1] : 'RX ' + flowPair[1] + ' / TX ' + flowPair[2]).toUpperCase()
    else if (simple) current.flowControl = simple[1].toUpperCase()
    const totals = /^(Input|Output)\s*:\s*(\d{1,20})\s+bytes,\s*(\d{1,20})\s+packets\b/i.exec(line)
    if (totals) {
      const prefix = totals[1].toLowerCase() === 'input' ? 'rx' : 'tx'
      current[prefix + 'Bytes'] = count(totals[2])
      current[prefix + 'Packets'] = count(totals[3])
    }
    if (/^Input\s*:$/i.test(line)) side = 'rx'
    if (/^Output\s*:$/i.test(line)) side = 'tx'
    const errors = /^Total Errors?\s*:\s*(\d{1,20})\b/i.exec(line)
    const crc = /(?:^|,\s*)CRC\s*:\s*(\d{1,20})\b/i.exec(line)
    if (side && errors) current[side + 'Errors'] = count(errors[1])
    if (crc && side !== 'tx') current.crc = count(crc[1])
  }
  return table
}

// Keep FDB entries learned on the aggregate out of the individual member's
// macs array. They can be displayed, but cannot prove a physical cable.
export function attachSwitchDetails(ports, learned, trunkText, vlanText, interfaceText) {
  const trunks = members(trunkText), vlan = vlans(vlanText), stats = counters(interfaceText)
  for (const port of ports) {
    const key = switchPortKey(port.name)
    const group = trunks.get(key)
    const row = switchDetails({ link: port.link, ...group, trunkMacs: [...(learned.get(group?.trunk) || [])],
      vlan: vlan.get(group?.trunk) || vlan.get(key), stats: stats.get(key) })
    Object.assign(port, row)
  }
  const missing = []
  if ((learned.size || /Eth-Trunk\d+/i.test(trunkText || '')) && !ports.some(p => p.trunk)) missing.push('聚合成员')
  if (!ports.some(p => p.vlan)) missing.push('VLAN')
  if (!ports.some(p => p.stats)) missing.push('接口统计')
  return missing.length ? ['未获得' + missing.join('、') + '信息，其他采集结果已保留。'] : []
}

// An empty result is only valid when the switch explicitly reports no hits.
export function switchMacEntries(text, mac) {
  const entries = []
  let total
  for (const line of lines(text)) {
    const count = /^Total\s+items\s+displayed\s*=\s*(\d+)/i.exec(line)
    if (count) { total = Number(count[1]); continue }
    const fields = line.split(/\s+/)
    const current = physicalMac(fields[0])
    if (!current) continue
    if (current !== mac || entries.length >= 4096) return null
    const [, vlan, port, type] = fields
    if (!portName(port) || !/^[\d/-]{1,48}$/.test(vlan) || !/^(?:dynamic|static|sticky|security|secure|auth|blackhole)$/i.test(type)) return null
    entries.push({ port, vlan, type: type.toLowerCase(), aggregate: !!trunkName(port) })
  }
  if (total !== undefined && total !== entries.length) return null
  return entries.length || total === 0 || /(?:no (?:matching )?mac[- ]address (?:entries|entry)|the mac[- ]address (?:entry )?does not exist)/i.test(text) ? entries : null
}
