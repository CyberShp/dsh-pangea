import { physicalMac, switchPortKey } from '../switch-discovery.js'

// VRP may abbreviate the same physical jack differently in each table.
// Keep the spelling from display interface brief for inventory and display.
export const physical = /^(?:Ethernet|Eth|GigabitEthernet|GE|XGigabitEthernet|XGE|MultiGE|(?:\d+|\d+\.\d+)(?:GE|GigabitEthernet))\d+(?:\/\d+){1,3}(?::\d+)?$/i
export const trunkName = value => /^eth-trunk\d{1,5}$/i.test(value) ? 'Eth-Trunk' + value.slice(9) : ''
const key = switchPortKey
const rows = text => text.split(/[\r\n]+/).map(s => s.trim())

export function switchInterfaces(text) {
  const ports = new Map()
  for (const row of rows(text)) {
    const [name, phy] = row.split(/\s+/, 2)
    if (!physical.test(name) || !phy) continue
    // Ignore the adjacent Protocol column, including for trunk members.
    const link = /^up(?:\(\w+\))?$/i.test(phy) ? 'up' : /^[*^]?down(?:\(\w+\))?$/i.test(phy) ? 'down' : 'unknown'
    const previous = ports.get(key(name))
    if (previous) {
      if (previous.link !== link) previous.link = 'unknown'
    } else ports.set(key(name), { name, link, neighbors: [], macs: [] })
  }
  return [...ports.values()]
}

const lldpKeys = { systemname: 'systemName', chassisid: 'chassisId', portid: 'portId', portdescription: 'portDescription' }

function neighbors(text) {
  const groups = []
  let group, peer
  for (const row of rows(text)) {
    const head = /^(\S+)\s+has\s+(\d+)\s+neighbor(?:s|\(s\))?\s*:/i.exec(row)
    if (head) {
      group = { name: head[1], count: Number(head[2]), entries: [] }
      groups.push(group)
      peer = null
      continue
    }
    if (!group) continue
    if (/^neighbor\s+index\s*:/i.test(row)) {
      peer = null
      continue
    }
    const field = /^(system\s+name|chassis\s+id|port\s+id|port\s+description)\s*:\s*(.*)$/i.exec(row)
    if (!field) continue
    const prop = lldpKeys[field[1].toLowerCase().replace(/\s/g, '')]
    if (!peer) {
      peer = { systemName: '', chassisId: '', portId: '', portDescription: '' }
      group.entries.push(peer)
    }
    // Truncating an identity can make two different ports look identical.
    if (peer[prop] || field[2].length > 255 || /[\x00-\x1f\x7f]/.test(field[2])) return null
    peer[prop] = field[2]
  }
  if (!groups.length && !/(?:no (?:lldp )?neighbor|total\D{0,30}0\b)/i.test(text)) return null
  if (groups.some(g => g.count !== g.entries.length || g.entries.some(e => !e.portId || !e.chassisId))) return null
  return groups
}

function learned(text, trunks) {
  const result = new Map()
  for (const row of rows(text)) {
    if (!/\bdynamic\b/i.test(row)) continue
    const [value, ...fields] = row.split(/\s+/)
    const mac = physicalMac(value)
    if (!mac) continue
    const name = fields.find(field => physical.test(field) || trunkName(field))
    if (!name) continue
    // An aggregate FDB hit cannot identify any of its individual members.
    const trunk = trunkName(name)
    const id = trunk || key(name)
    const table = trunk ? trunks : result
    if (!table.has(id)) table.set(id, new Set())
    // Retain one overflow marker so the caller can report a truncated list.
    if (table.get(id).size <= 64) table.get(id).add(mac)
  }
  return result.size || trunks.size || /MAC\s+Address\s+.*(?:Type|Learned-From)|Total\s+items\s+displayed\s*=\s*0/i.test(text) ? result : null
}

export function attachSwitchEvidence(ports, lldp, fdb, trunks = new Map()) {
  const warnings = []
  const byName = new Map(ports.map(p => [key(p.name), p]))
  const groups = lldp && neighbors(lldp)
  const macs = fdb && learned(fdb, trunks)
  if (!groups) warnings.push('未获得完整 LLDP 邻居表，请检查交换机权限和 LLDP 启用情况。')
  if (!macs) warnings.push('未获得动态 MAC 地址表，无法通过 MAC 辅助识别。')
  let capped = false
  for (const { name, entries } of groups || []) {
    const port = byName.get(key(name))
    if (!port) continue
    if (entries.length + port.neighbors.length > 16) capped = true
    port.neighbors.push(...entries.slice(0, 16 - port.neighbors.length))
  }
  for (const [name, items] of macs || []) {
    const port = byName.get(name)
    if (!port) continue
    if (items.size > 64) capped = true
    port.macs = Array.from(items).slice(0, 64)
  }
  if ([...trunks.values()].some(group => group.size > 64)) warnings.push('部分聚合组超过 64 个动态 MAC，完整地址可按 MAC 在线查询。')
  if (capped) warnings.push('部分交换机端口记录较多，每口最多展示 16 个邻居和 64 个动态 MAC。')
  return warnings
}

// Local LLDP identifies what the switch advertises to a listening host.
// A port ID belongs only to its explicit "Interface …:" section. Do not
// infer a port from the order of the listing or its free-form description.
export function attachSwitchLocal(ports, text) {
  if (!text || /(?:^|[\r\n])\s*(?:Error:|LLDP Status\s*:\s*disabled|\S+\s+has\s+\d+\s+neighbor)/i.test(text)) return
  const local = { chassisId: '', systemName: '' }
  const seen = new Map()
  let current
  for (const row of rows(text)) {
    const head = /^Interface\s*:?\s+(\S+?)\s*:?\s*$/i.exec(row)
    if (head) {
      current = { name: key(head[1]), id: '' }
      if (seen.has(current.name)) current.invalid = true
      seen.set(current.name, current)
      continue
    }
    if (current && /^LLDP Enable Status\s*:\s*disabled/i.test(row)) current.invalid = true
    const field = /^(chassis id|system name|port id)\s*:\s*(.+)$/i.exec(row)
    if (!field) continue
    const prop = lldpKeys[field[1].toLowerCase().replace(' ', '')]
    const value = field[2]
    if (value.length > 255 || /[\x00-\x1f\x7f]/.test(value) || /^(?:-+|n\/a|unknown|null)$/i.test(value)) continue
    if (prop === 'portId') {
      if (current) {
        if (current.id) current.invalid = true
        current.id = value
      }
    } else if (!current) {
      if (local[prop] && local[prop] !== value) return
      local[prop] = value
    }
  }
  if (!local.chassisId && !local.systemName) return
  const counts = new Map()
  for (const { id } of seen.values()) counts.set(key(id), (counts.get(key(id)) || 0) + 1)
  for (const port of ports) {
    const row = seen.get(key(port.name))
    if (row?.id && !row.invalid && counts.get(key(row.id)) === 1) port.localPortId = row.id
  }
  return local
}
