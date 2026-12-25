// Ports are stable identities, independent of both their labels and Link readings.
export const socketKey = endpoint => endpoint.deviceId + '/' + endpoint.portId
export const sameSocket = (a, b) => Boolean(a && b && socketKey(a) === socketKey(b))
export const otherSocket = (line, end) => sameSocket(line.a, end) ? line.b : line.a
export const touches = (line, id) => line.a.deviceId === id || line.b.deviceId === id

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

// Keep all cabled ports visible. A long bank can expose an additional port by
// name, without pushing two ends of a new cable several screens apart.
export function visibleBank(device, index, source) {
  const used = [], free = []
  for (const port of device.ports) {
    const end = { deviceId: device.id, portId: port.id }
    if (index.has(socketKey(end)) || sameSocket(source, end)) used.push(port)
    else free.push(port)
  }
  const size = device.kind === 'switch' ? 8 : 4
  const overflow = free.slice(Math.max(1, size - used.length))
  const hidden = new Set(overflow)
  return { slots: device.ports.filter(p => !hidden.has(p)), overflow }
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

function elbow(a, b, y) {
  const sign = Math.sign(b.x - a.x) || 1
  const r = Math.min(19, Math.abs(b.x - a.x) / 2, Math.abs(y - a.y) * .69, Math.abs(b.y - y) * .69)
  const start = y - Math.sign(y - a.y) * r
  const end = y + Math.sign(b.y - y) * r
  return ['M', a.x, a.y, 'V', start, 'Q', a.x, y, a.x + sign * r, y,
    'H', b.x - sign * r, 'Q', b.x, y, b.x, end, 'V', b.y].join(' ')
}

// Use the measured gap. Parallel cables may share a track only when their
// horizontal extents are disjoint. Same-row links turn back on their own side.
export function cableRoutes(links, positions, gap) {
  const upper = [], middle = [], lower = []
  const result = []
  links.forEach(({ a, b }, index) => {
    const start = positions.get(socketKey(a))
    const end = positions.get(socketKey(b))
    if (!start || !end) return
    const row = start.top === end.top ? (start.top ? upper : lower) : middle
    const left = Math.min(start.x, end.x)
    const right = Math.max(start.x, end.x)
    row.push({ index, start, end, left, right })
  })
  const width = seg => seg.right - seg.left
  const stack = []
  for (const group of [upper, middle, lower]) {
    // Surround a short U-shaped connection by the longer one.
    // For a bank shifted to the right, the rightmost wire must turn first.
    // Sorting by length alone flips two adjacent cables on a narrow window.
    const turn = seg => {
      const tip = seg.start.top ? seg.end : seg.start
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
  const shorten = point => ({ ...point, y: point.top ? gap.top : gap.bottom })
  const step = (gap.bottom - gap.top) / Math.max(1, stack.length)
  stack.forEach((row, i) => {
    const y = gap.top + (i + .5) * step
    for (const { index, start, end } of row) {
      result[index] = { start, end, path: elbow(start, end, y), hit: elbow(shorten(start), shorten(end), y) }
    }
  })
  return result
}
