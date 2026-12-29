import { cableStatus, wireNumber, wireStates } from './manual-wiring.js'
import { findTopologyPeers } from './switch-peers.js'
import { assessWires, endpointIndex, withSavedProbes } from './topology-evidence.js'
import { arrayMappingText, observedState, portStateText } from './dorado-discovery.js'
import { displayPortLink, portStatusText } from './dorado-editor.js'
import { endpointLabel, slotNames } from './manual-slots.js'

const stamp = d => d.discovery?.failedAt || d.hostDiscovery?.failedAt || d.switchDiscovery?.failedAt ||
  d.discovery?.collectedAt || d.hostDiscovery?.collectedAt || d.switchDiscovery?.collectedAt

// One comparison per device. A port retained to preserve an existing cable
// is not a fresh observation, and an absent observation is not LINK_DOWN.
export function inventoryChanges(before, after) {
  const at = stamp(after)
  if (!before || !at || at === stamp(before)) return null
  if (!stamp(before)) return []
  const rows = []
  const oldPorts = new Map(before.ports.map(p => [p.id, p]))
  const slots = slotNames(after)
  const oldSlots = new Map(before.slots?.map(s => [s.name, s]))
  function delta(item, field, oldValue, newValue) {
    if (oldValue === newValue) return
    rows.push({ deviceId: after.id, ...item, field, before: oldValue || '未知', after: newValue || '未知' })
  }
  for (const s of after.slots || []) {
    const old = oldSlots.get(s.name)
    const seen = s.observed?.collectedAt === at
    const known = old?.observed?.collectedAt === stamp(before)
    if (!seen && !known) continue
    const item = { slot: s.name, name: s.name }
    delta(item, '卡件', known ? old.type : '未采到', seen ? s.type : '未采到')
    if (seen && known) {
      delta(item, '运行状态', old.observed.runningState, s.observed.runningState)
      delta(item, '健康状态', old.observed.healthState, s.observed.healthState)
    }
  }
  function comparePort(item, old, cur) {
    const prev = old?.collectedAt === stamp(before) ? old : null
    const next = cur?.collectedAt === at ? cur : null
    if (!prev && !next) return
    const state = row => row ? portStateText(after.kind === 'array' ? observedState(row.linkStatus) : row.link) : '未采到'
    delta(item, '链路', state(prev), state(next))
    if (!prev || !next) return
    delta(item, 'PortId', prev.portId, next.portId)
    if (after.kind === 'switch') {
      const vlan = row => row.vlan && [row.vlan.type, 'PVID ' + row.vlan.pvid, row.vlan.allowed].join(' · ')
      const trunk = row => [row.trunk, row.trunkState].filter(Boolean).join(' ')
      const speed = row => row.stats?.speedMbps && row.stats.speedMbps + ' Mbps'
      delta(item, '聚合成员', trunk(prev), trunk(next))
      delta(item, 'VLAN', vlan(prev), vlan(next))
      delta(item, '速率', speed(prev), speed(next))
      return
    }
    if (after.kind === 'array') {
      delta(item, 'VRF', prev.vrf || '未记录', next.vrf || '未记录')
      delta(item, '网卡名', prev.nic || '未匹配', next.nic || '未匹配')
      if (prev.nicMapping !== next.nicMapping) {
        delta(item, '网卡映射', prev.nicMapping ? arrayMappingText(before, prev) : '未记录',
          next.nicMapping ? arrayMappingText(after, next) : '未记录')
      }
    }
    if (prev.kind === 'physical' && next.kind === 'physical') {
      delta(item, '接口名', prev.name, next.name)
      delta(item, '卡件', prev.model, next.model)
      delta(item, '槽位', prev.slot, next.slot)
      delta(item, '插口', prev.portName, next.portName)
    }
    delta(item, 'IP', prev.ips?.slice().sort().join('、') || '无', next.ips?.slice().sort().join('、') || '无')
    delta(item, '速率', prev.speedMbps && prev.speedMbps + ' Mbps', next.speedMbps && next.speedMbps + ' Mbps')
    for (const k of ['bond', 'vlan', 'parent']) delta(item, k === 'parent' ? '下层接口' : k, prev[k] || '无', next[k] || '无')
  }
  for (const port of after.ports) {
    const old = oldPorts.get(port.id)
    comparePort({ portId: port.id, name: endpointLabel(port, slots.get(port.id)) },
      old?.observed || old?.hostObserved || old?.switchObserved, port.observed || port.hostObserved || port.switchObserved)
    oldPorts.delete(port.id)
  }
  for (const old of oldPorts.values()) comparePort({ name: old.name }, old.observed || old.hostObserved || old.switchObserved, null)
  const logical = d => new Map(d.hostDiscovery?.logical?.map(row => [row.name, row]))
  const prev = logical(before), next = logical(after)
  for (const name of new Set([...prev.keys(), ...next.keys()])) comparePort({ name }, prev.get(name), next.get(name))
  return rows
}

export function copyNetwork(draft, networks) {
  const used = new Set(networks.map(n => n.name.toLowerCase()))
  let name
  for (let i = 1; ; i++) {
    const suffix = ' · 副本' + (i === 1 ? '' : ' ' + i)
    name = (draft.name.trim() || '未命名组网').slice(0, 96 - suffix.length) + suffix
    if (!used.has(name.toLowerCase())) break
  }
  return { ...structuredClone(draft), id: '', name }
}

// Never use the planned cables as observations. Verify only the devices in
// this network, and project labels rather than shipping inventory or SSH data.
export function reviewWiring(devices, network, snapshot) {
  const endpoints = endpointIndex(devices)
  const rows = withSavedProbes(findTopologyPeers(devices), endpoints, network, snapshot)
  return assessWires(network.links, endpoints, rows)
}

export function wireDifference(review) {
  if (review?.missing) return review.reason
  if (!review?.physicalConflict && review?.state !== 'diff') return ''
  return review.actual ? '登记 ' + review.right.label + '，实测 ' + review.actual.label
    : '物理端口证据冲突，请重新核对两端'
}

// Self-contained SVG. Repeat end labels for each cable, including lines which
// would be outside the viewport. Never export an SSH profile or management IP.
export function wiringImage(name, devices, links, assessments = reviewWiring(devices, { links })) {
  const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const ends = new Map()
  for (const d of devices) {
    const slots = slotNames(d)
    for (const p of d.ports) {
      const state = displayPortLink(d, p)
      const observed = p.observed || p.hostObserved || p.switchObserved
      const source = d.simulated ? '模拟' : observed || d.switchDiscovery ? observed?.collectedAt === stamp(d) && !d.switchDiscovery?.failedAt ? '采集' : '未采到' : '手动'
      ends.set(d.id + '/' + p.id, { title: d.name, port: endpointLabel(p, slots.get(p.id)), state, source, label: portStatusText(d, p) })
    }
  }
  const parts = []
  function lines(s, x, y, max, size, color, weight = 400, center = false) {
    let row = '', width = 0
    function put() {
      parts.push('<text x="' + x + '" y="' + y + '" font-size="' + size + '" font-weight="' + weight +
        '" fill="' + color + '" text-anchor="' + (center ? 'middle' : 'start') + '">' + esc(row) + '</text>')
      y += size + 6
      row = ''
      width = 0
    }
    for (const c of String(s || '')) {
      const advance = size * (/[a-z0-9 .:]/.test(c) ? .65 : 1.05)
      if (width + advance > max) put()
      row += c
      width += advance
    }
    if (row) put()
    return y
  }
  let y = lines(name || '未命名组网', 32, 48, 1010, 26, '#183832', 650)
  y = lines(devices.length + ' 台设备  /  ' + links.length + ' 条计划接线   ·   ' + (devices.some(d => d.simulated) ? '离线模拟端口状态' : '端口状态取自最近采集或手动标记'), 32, y + 2, 1000, 15, '#456560') + 10
  for (const [i, wire] of links.entries()) {
    const pair = [wire.a, wire.b].map(end => ends.get(end.deviceId + '/' + end.portId) ||
      { title: end.deviceId, port: end.portId, state: 'unknown', source: '端口缺失', label: '未知' })
    const difference = wireDifference(assessments[i])
    const status = assessments[i]?.missing ? { ...wireStates.conflict, label: '端口缺失' }
      : difference ? wireStates.diff : cableStatus(pair[0].state, pair[1].state)
    const top = y
    let bottom = top
    const offset = parts.length
    for (const [index, data] of pair.entries()) {
      const x = index ? 724 : 50
      let ty = lines(data.title, x, top + 32, 312, 18, '#193b36', 600)
      ty = lines(data.port, x, ty, 312, 16, '#243b40')
      ty = lines(data.source + ' · ' + data.label, x, ty, 312, 14,
        ({ up: '#157651', down: '#b52e2b', unknown: '#586d6b' })[data.state])
      bottom = Math.max(bottom, ty)
    }
    const titleEnd = lines(wireNumber(i) + ' 号线 · ' + status.label, 540, top + 32, 288, 16, '#253440', 600, true)
    const ly = lines(wire.label, 540, titleEnd, 288, 15, '#43525b', 500, true)
    const bar = Math.max(ly - 8, top + 50)
    const dash = status.dash ? ' stroke-dasharray="' + status.dash + '"' : ''
    parts.push('<path d="M382 ' + bar + 'h316" stroke="' + status.color + '" stroke-width="3"' + dash + '/>' +
      [382, 698].map(x => '<circle cx="' + x + '" cy="' + bar + '" r="6" fill="' + status.color + '"/>').join(''))
    const noteTop = lines(difference, 540, bar + 23, 296, 14, '#ad292b', 600, true)
    bottom = Math.max(bottom, lines(wire.note, 540, noteTop, 296, 14, '#566967', 400, true))
    parts.splice(offset, 0, '<rect x="28" y="' + top + '" width="1024" height="' + (bottom - top + 5) + '" rx="12" fill="#fff" stroke="#d8e4e1"/>')
    y = bottom + 19
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="' + (y + 12) +
    '" font-family="Microsoft YaHei, sans-serif"><rect width="100%" height="100%" fill="#f3f7f6"/>' + parts.join('') + '</svg>'
}

export function exportNetwork(draft, devices, assessments) {
  const image = wiringImage(draft.name, devices, draft.links, assessments)
  const url = URL.createObjectURL(new Blob([image], { type: 'image/svg+xml;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = (draft.name.trim() || '环境组网').replace(/[\\/:*?"<>|]/g, '_') + '.svg'
  document.body.appendChild(a)
  try { a.click() } finally {
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}
