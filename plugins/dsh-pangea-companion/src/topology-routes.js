// Device rectangles are in scene coordinates. A row shares a baseline.
// Reserve a gutter on each side and a gap below a single-row diagram.
const point = (x, y) => ({ x, y })
const compare = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0
const xy = p => p.x + ' ' + p.y

// Direct cables bypass the switch tier. Sort the tracks in the same order
// as their endpoints to avoid extra crossings on the way into the gutter.
function bypass(routes, rows, width) {
  const skips = routes.filter(r => r.last.rank - r.first.rank > 1)
  if (!skips.length) return
  const middle = rows.slice(1, -1)
  const left = Math.min(...middle.map(row => row.left))
  const right = Math.max(...middle.map(row => row.right))
  const mean = r => (r.first.cx + r.last.cx) / 2
  skips.sort((a, b) => mean(a) - mean(b) || compare(a, b))
  const half = Math.floor(skips.length / 2)
  const split = half + (skips.length % 2 && mean(skips[half]) <= width / 2 ? 1 : 0)
  function spread(group, start, space) {
    const step = Math.min(14, Math.max(0, space - 12) / Math.max(1, group.length - 1))
    group.forEach((r, i) => { r.track = start + space / 2 + (i - (group.length - 1) / 2) * step })
  }
  spread(skips.slice(0, split), 0, left)
  spread(skips.slice(split), right, width - right)
}

function anchors(routes, rows) {
  for (const r of routes) {
    const { first, last } = r
    const same = first.rank === last.rank
    const above = same && first.rank > 0
    first[above ? 'topPins' : 'bottomPins'].push({ route: r, side: 'a', toward: r.track ?? last.cx })
    last[above || !same ? 'topPins' : 'bottomPins'].push({ route: r, side: 'b', toward: r.track ?? first.cx })
  }
  for (const row of rows) for (const box of row.boxes) {
    for (const pins of [box.topPins, box.bottomPins]) {
      // Reverse one endpoint of parallel U-turns so the arcs nest.
      const nested = p => p.side === 'b' && p.route.first.rank === p.route.last.rank
      pins.sort((a, b) => a.toward - b.toward || Number(nested(a)) - Number(nested(b)) ||
        (nested(a) ? compare(b.route, a.route) : compare(a.route, b.route)))
      const inset = Math.min(8, box.width / 8)
      pins.forEach(({ route, side }, i) => {
        const x = box.left + inset + (i + .5) * (box.width - 2 * inset) / pins.length
        route[side] = point(x, pins === box.topPins ? box.top : box.bottom)
      })
    }
  }
}

function shape(r, rows, width) {
  const { a, b, first, last, track } = r
  // Straight stubs leave a clear strip at both ends for 28px badges.
  const same = first.rank === last.rank
  const dy = same && first.rank ? -1 : 1
  const start = point(a.x, a.y + dy * 34)
  const end = point(b.x, b.y + (same ? dy : -1) * 34)
  const tags = [point(a.x, a.y + dy * 20), point(b.x, b.y + (same ? dy : -1) * 20)]
  const segments = []
  function span(p, q) {
    const mid = (p.y + q.y) / 2
    segments.push([p, point(p.x, mid), point(q.x, mid), q])
    tags.push(point((p.x + q.x) / 2, mid))
  }
  if (same) {
    const lift = dy * (30 + 42 * Math.abs(b.x - a.x) / width)
    segments.push([start, point(a.x, start.y + lift), point(b.x, end.y + lift), end])
    tags.unshift(point((a.x + b.x) / 2, start.y + .75 * lift))
  } else if (track != null) {
    span(start, point(track, rows[first.rank + 1].top - 34))
    span(point(track, rows[last.rank - 1].bottom + 34), end)
  } else {
    span(start, end)
  }
  if (r.reverse) for (const part of segments.reverse()) part.reverse()
  const path = segments.map(([p, u, v, q]) => ' L' + xy(p) + ' C' + xy(u) + ' ' + xy(v) + ' ' + xy(q)).join('')
  const from = r.reverse ? b : a, to = r.reverse ? a : b
  r.tags = tags
  Object.assign(r.out, { path: 'M' + xy(from) + path + ' L' + xy(to), a: from, b: to })
}

// Prioritize exceptions. Dense scenes can omit a badge, never a path.
// The caller keeps all groups available in the list even without a badge.
function placeLabels(routes, width) {
  const placed = []
  routes.sort((a, b) => b.priority - a.priority || b.half - a.half || compare(a, b))
  for (const { half, tags, out } of routes) {
    for (const { x, y } of tags) {
      if (x < half + 3 || x + half > width - 3) continue
      if (placed.some(p => Math.abs(p.y - y) < 34 && Math.abs(p.x - x) < half + p.half + 7)) continue
      out.label = point(x, y)
      placed.push({ x, y, half })
      break
    }
  }
}

export function bundleRoutes(boxes, groups, width) {
  const rows = []
  const devices = new Map()
  for (const box of [...boxes].sort((a, b) => a.top - b.top)) {
    if (!(box.width > 0 && box.height > 0)) continue
    const { left, top } = box
    const right = left + box.width, bottom = top + box.height
    if (!rows.length || top >= rows.at(-1).bottom) rows.push({ left, top, right, bottom, boxes: [] })
    const row = rows.at(-1)
    row.left = Math.min(row.left, left)
    row.right = Math.max(row.right, right)
    row.bottom = Math.max(row.bottom, bottom)
    const entry = { ...box, bottom, cx: left + box.width / 2, rank: rows.length - 1, topPins: [], bottomPins: [] }
    row.boxes.push(entry)
    devices.set(box.id, entry)
  }
  const routes = []
  const results = groups.map(({ key, from, to, priority = 0, labelWidth = 66 }) => {
    const out = { key, a: null, b: null, path: '', label: null }
    const u = devices.get(from?.id ?? from), v = devices.get(to?.id ?? to)
    if (u && v && u !== v) {
      const reverse = u.rank > v.rank || u.rank === v.rank && u.cx > v.cx
      routes.push({ out, key, first: reverse ? v : u, last: reverse ? u : v, reverse, priority, half: labelWidth / 2 })
    }
    return out
  })
  bypass(routes, rows, width)
  anchors(routes, rows)
  for (const route of routes) shape(route, rows, width)
  placeLabels(routes, width)
  return results
}
