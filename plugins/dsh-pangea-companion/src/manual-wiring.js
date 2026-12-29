import { observedState, pendingArrayPorts, portStateText } from './dorado-discovery.js'

// Ports are stable identities, independent of both their labels and Link readings.
export const socketKey = endpoint => endpoint.deviceId + '/' + endpoint.portId
export const wireHistoryKey = (networkId, { a, b }) => networkId + ':' + [socketKey(a), socketKey(b)].sort().join('|')
const evidenceSources = { lldp: 'LLDP', lacp: 'LACP', mac: 'MAC', arp: 'ARP / ND',
  dual_marker: '双标记', tcpdump: 'tcpdump 标记帧', counter: '收发计数' }

// Each record describes one historical segment, independent of current Link.
export function wireRecord(evidence) {
  const source = evidenceSources[evidence?.source]
  if (!source || !evidence.checked_at) return { label: '手动登记', detail: '暂无采集依据', review: true }
  const candidate = evidence.strength !== 'observed'
  const label = source + (/[A-Z]$/.test(source) ? ' ' : '') +
    (candidate ? '候选' : evidence.directInferred ? ' · 推定直连' : '记录') + (evidence.stale ? ' · 旧版' : '')
  const detail = new Date(evidence.checked_at).toLocaleString('zh-CN', { hour12: false }) + ' · 组网 v' + evidence.revision
  return { label, detail, review: candidate || evidence.stale }
}
export const sameSocket = (a, b) => Boolean(a && b && socketKey(a) === socketKey(b))
export const otherSocket = (line, end) => sameSocket(line.a, end) ? line.b : line.a
export const touches = (line, id) => line.a.deviceId === id || line.b.deviceId === id

// Link refers to the physical segment only. A saved wire is not evidence
// of either port's state, and a switch does not imply a forwarding path.
export const cableStates = {
  up: { state: 'up', color: '#128153', ink: '#ffffff', label: '双端 Up' },
  unknown: { state: 'unknown', color: '#e1a600', ink: '#322600', label: '待确认', dash: '5 5' },
  down: { state: 'down', color: '#cf3832', ink: '#ffffff', label: '存在 Down', dash: '14 5' },
}

// Port LEDs retain their own Link status. The wiring editor colors cables
// by peer evidence, including manual cables whose two LEDs happen to be up.
export const wireStates = {
  ok: { ...cableStates.up, state: 'ok', label: '已核对' },
  wait: { ...cableStates.unknown, state: 'wait', label: '待核对' },
  manual: { state: 'manual', color: '#8291a3', ink: '#ffffff', label: '手动登记', dash: '3 4' },
  diff: { ...cableStates.down, state: 'diff', label: '接线不符' },
  conflict: { ...cableStates.down, state: 'conflict', label: '有冲突' },
  down: { ...cableStates.down, label: '端口 Down' },
}

export function cableStatus(left, right) {
  if (left === 'down' || right === 'down') return cableStates.down
  return left === 'up' && right === 'up' ? cableStates.up : cableStates.unknown
}

export const wireNumber = i => String(i + 1).padStart(2, '0')

export function wireIndex(links) {
  const index = new Map()
  links.forEach((line, i) => {
    index.set(socketKey(line.a), i)
    index.set(socketKey(line.b), i)
  })
  return index
}

export function connectionError(from, to, index) {
  if (sameSocket(from, to)) return '请选择另一个端口。'
  if (index.has(socketKey(to))) return '该端口已接线，请另选端口。'
  if (from.deviceId === to.deviceId) return '请在另一台设备上选择端口。'
  return ''
}

export function missingConnections(devices, links) {
  if (devices.length < 2) return '至少选两台设备才能组网。'
  const reachable = new Set([devices[0].id])
  for (let n = 0; n < devices.length; n++) {
    const size = reachable.size
    for (const { a, b } of links) {
      if (reachable.has(a.deviceId)) reachable.add(b.deviceId)
      if (reachable.has(b.deviceId)) reachable.add(a.deviceId)
    }
    if (size === reachable.size) break
  }
  const missing = devices.filter(d => !reachable.has(d.id))
  if (!missing.length) return ''
  const isolated = devices.find(d => !links.some(l => touches(l, d.id)))
  return isolated ? '「' + isolated.name + '」还没有接线。' : '请将「' + missing[0].name + '」所在的组接入同一网络。'
}

export function withoutNetworkSettings({ service_topology, stimulus_playbook, ...network }) {
  return network
}

export function planDeviceRemoval(deviceId, devices, networks) {
  const nextDevices = devices.filter(d => d.id !== deviceId)
  const byId = new Map(nextDevices.map(d => [d.id, d]))
  const nextNetworks = [], updated = [], dissolved = []
  let removedWires = 0
  for (const network of networks) {
    if (!network.deviceIds.includes(deviceId)) {
      nextNetworks.push(network)
      continue
    }
    const deviceIds = network.deviceIds.filter(id => id !== deviceId)
    const links = network.links.filter(line => !touches(line, deviceId))
    removedWires += network.links.length - links.length
    const members = deviceIds.map(id => byId.get(id)).filter(Boolean)
    if (missingConnections(members, links)) {
      dissolved.push(network)
    } else {
      const next = { ...withoutNetworkSettings(network), deviceIds, links }
      nextNetworks.push(next)
      updated.push(next)
    }
  }
  return { nextDevices, nextNetworks, updated, dissolved, removedWires }
}

export function deviceRemovalMessage(device, { updated, dissolved, removedWires }, inDraft = false) {
  const quotes = list => list.map(n => '「' + n.name + '」').join('、')
  const effects = []
  if (updated.length) effects.push('从' + quotes(updated) + '移出')
  if (dissolved.length) effects.push('一并解散组网' + quotes(dissolved))
  if (removedWires) effects.push('清理 ' + removedWires + ' 条接线')
  if (inDraft && !updated.length && !dissolved.length) effects.push('同时从当前未保存组网草稿中移出')
  return effects.length
    ? '确认删除「' + device.name + '」？将' + effects.join('，') + '。'
    : '确认删除设备？'
}

// Keep physical order independent of occupancy. Split long panels into rows
// with a cable gutter on either side. A new switch slot starts a new row.
export function jackRows(device) {
  const rows = []
  for (const port of device.ports) {
    const slot = device.kind === 'switch' && port.name?.match(/^(.+\/)\d+(?::\d+)?$/)?.[1] || ''
    const last = rows.at(-1)
    if (!last || last.ports.length >= 12 || slot !== last.slot) rows.push({ slot, ports: [port] })
    else last.ports.push(port)
  }
  return rows
}

// Pending H/L positions have observations but no stable socket to wire yet.
export function pendingPortLabels(device) {
  return pendingArrayPorts(device).map(port => {
    const state = device.discovery.failedAt ? 'unknown' : observedState(port.linkStatus)
    return port.slotPort + ' ' + portStateText(state) + (device.discovery.unresolvedPorts?.includes(port) ? ' · 待核对' : '')
  })
}

export function deviceRows(devices) {
  const switches = devices.filter(d => d.kind === 'switch')
  const terminals = devices.filter(d => d.kind !== 'switch')
  if (!switches.length || !terminals.length) {
    const split = devices.length > 2 ? Math.floor(devices.length / 2) : 0
    return [devices.slice(0, split), devices.slice(split)]
  }
  return [switches, terminals.sort((a, b) => Number(a.kind === 'array') - Number(b.kind === 'array'))]
}

// Let a full-size host and an array face one another. Switches can still
// connect to either bank, including a U-turn towards a host on the same row.
export function boardRows(devices, chassis) {
  if (!chassis.length) return deviceRows(devices)
  const arrays = devices.filter(d => d.kind === 'array')
  if (arrays.length && arrays.length < devices.length) {
    return [devices.filter(d => d.kind !== 'array'), arrays]
  }
  if (chassis.length === 1) return [devices.filter(d => !chassis.includes(d)), chassis]
  if (devices.length === 2) return [[devices[0]], [devices[1]]]
  return deviceRows(devices)
}

// Each occupied jack has a short lead in the free space above (or below)
// its row of LEDs. Use the nearer card edge, and fan out leads sharing a
// gutter, so reaching a deeper card never runs through the card in front.
function cardLeads(links, positions) {
  const guides = new Map()
  const lanes = new Map()
  // During a rewire, the saved line and its preview share one source.
  const placed = new Set(), rows = new Map()
  for (const { a, b } of links) {
    for (const end of [a, b]) {
      const point = positions.get(socketKey(end))
      if (!point?.card || placed.has(point)) continue
      placed.add(point)
      const { left, right } = point.card
      const row = [point.top, left, right, point.y].join('/')
      if (!rows.has(row)) rows.set(row, [])
      rows.get(row).push(point)
    }
  }
  // Keep two cables on adjacent ports distinguishable all the way across
  // the gap, even when both ports are on the same half of the card.
  for (const row of rows.values()) {
    const { left, right } = row[0].card
    const divider = row.length === 2 ? (row[0].x + row[1].x) / 2 : (left + right) / 2
    for (const point of row) {
      const side = point.x < divider ? -1 : 1
      const edge = side < 0 ? left : right
      const key = [point.top, edge, side].join('/')
      if (!lanes.has(key)) lanes.set(key, [])
      lanes.get(key).push({ point, edge, side, distance: Math.abs(point.x - edge) })
    }
  }
  for (const lane of lanes.values()) {
    const dir = lane[0].point.top ? 1 : -1
    lane.sort((a, b) => dir * (a.point.y - b.point.y) || a.distance - b.distance)
    lane.forEach(({ point, edge, side }, i) => {
      const rank = lane.length === 1 ? .5 : i / (lane.length - 1)
      guides.set(point, {
        x: edge + side * (5 - 4 * rank),
        y: point.y + dir * (12 + 5 * rank),
      })
    })
  }
  return guides
}

function elbow(a, b, y, first = a, last = b) {
  const sign = Math.sign(b.x - a.x) || 1
  const r = Math.min(19, Math.abs(b.x - a.x) / 2, Math.abs(y - a.y) * .69, Math.abs(b.y - y) * .69)
  const start = y - Math.sign(y - a.y) * r
  const end = y + Math.sign(b.y - y) * r
  const path = ['M', first.x, first.y]
  if (a !== first) path.push('V', a.y, 'H', a.x)
  path.push('V', start, 'Q', a.x, y, a.x + sign * r, y,
    'H', b.x - sign * r, 'Q', b.x, y, b.x, end, 'V', b.y)
  if (b !== last) path.push('H', last.x, 'V', last.y)
  return path.join(' ')
}

// Use the measured gap. Parallel cables may share a track only when their
// horizontal extents are disjoint. Same-row links turn back on their own side.
export function cableRoutes(links, positions, gap) {
  const upper = [], middle = [], lower = []
  const result = []
  const guides = cardLeads(links, positions)
  links.forEach(({ a, b }, index) => {
    const start = positions.get(socketKey(a))
    const end = positions.get(socketKey(b))
    if (!start || !end) return
    const row = start.top === end.top ? (start.top ? upper : lower) : middle
    const from = guides.get(start) || start
    const to = guides.get(end) || end
    const left = Math.min(from.x, to.x)
    const right = Math.max(from.x, to.x)
    row.push({ index, start, end, from, to, left, right })
  })
  const width = seg => seg.right - seg.left
  const stack = []
  for (const group of [upper, middle, lower]) {
    // Surround a short U-shaped connection by the longer one.
    // For a bank shifted to the right, the rightmost wire must turn first.
    // Sorting by length alone flips two adjacent cables on a narrow window.
    const turn = seg => {
      const tip = seg.start.top ? seg.to : seg.from
      return tip.x === seg.left ? tip.x : -tip.x
    }
    group.sort((a, b) => group === middle ? turn(a) - turn(b)
      : (width(b) - width(a)) * (group === upper ? -1 : 1))
    const tracks = []
    for (const segment of group) {
      let rank = 0
      tracks.forEach((row, i) => {
        if (row.some(other => segment.left < other.right + 16 && other.left < segment.right + 16)) rank = i + 1
      })
      if (!tracks[rank]) tracks[rank] = []
      tracks[rank].push(segment)
    }
    stack.push(...tracks)
  }
  const shorten = point => ({ x: (guides.get(point) || point).x, y: point.top ? gap.top : gap.bottom })
  const step = (gap.bottom - gap.top) / Math.max(1, stack.length)
  const obstructions = [...positions.values()].filter(p => !p.card).map(p => p.x)
  for (const p of guides.values()) obstructions.push(p.x)
  const trackY = i => gap.top + (i + .5) * step
  stack.forEach((row, i) => {
    const y = trackY(i)
    for (const { index, start, end, from, to } of row) {
      result[index] = { start, end, path: elbow(from, to, y, start, end), hit: elbow(shorten(start), shorten(end), y) }
      // Keep the cable number clear of bends and vertical leads.
      const span = to.x - from.x
      if (step >= 21 && Math.abs(span) >= 84) {
        for (const offset of [0, 34, -34, 68, -68, 102, -102]) {
          const x = from.x + span / 2 + offset
          if (Math.abs(offset) + 40 < Math.abs(span) / 2 && !obstructions.some(px => Math.abs(px - x) < 20)) {
            result[index].badge = { x, y }
            break
          }
        }
      }
    }
  })
  // A dense switch bank often sits directly above the array. Short bends
  // have no room for a number, but can have a long, unobstructed drop.
  if (step >= 21) stack.forEach((row, i) => {
    const y = trackY(i)
    for (const wire of row) {
      const route = result[wire.index]
      if (route.badge || (wire.start.top === wire.end.top && width(wire) < 36)) continue
      for (const tip of [wire.start, wire.end]) {
        const x = shorten(tip).x
        const edge = tip.top ? gap.top : gap.bottom
        if (Math.abs(y - edge) < 70) continue
        const cy = edge + (tip.top ? 25 : -25)
        const blocked = stack.some((others, k) => others.some(other => {
          if (other === wire) return false
          const bend = trackY(k)
          if (Math.abs(bend - cy) < 30 && x > other.left - 18 && x < other.right + 18) return true
          return [other.start, other.end].some(p => Math.abs(shorten(p).x - x) < 31 &&
            (p.top ? cy <= bend + 12 : cy >= bend - 12))
        }))
        if (!blocked) { route.badge = { x, y: cy }; break }
      }
    }
  })
  return result
}
