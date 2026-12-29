import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleRoutes } from '../src/topology-routes.js'

function scene(width, counts) {
  return counts.flatMap((n, row) => Array.from({ length: n }, (_, i) => ({
    id: 'hsd'[row] + i, top: 20 + 232 * row, height: 116,
    left: 40 + i * (width - 60) / n, width: (width - 60) / n - 20,
  })))
}

function clear(boxes, x1, y1, x2, y2) {
  for (const b of boxes) assert.ok(x2 <= b.left || x1 >= b.left + b.width || y2 <= b.top || y1 >= b.top + b.height)
}

function check(boxes, groups, width) {
  const routes = bundleRoutes(boxes, groups, width)
  assert.deepEqual(routes.map(r => r.key), groups.map(g => g.key))
  const badges = []
  for (const [i, { a, b, path, label }] of routes.entries()) {
    const { from, to, labelWidth = 66 } = groups[i]
    for (const [pin, id] of [[a, from], [b, to]]) {
      const box = boxes.find(d => d.id === (id.id ?? id))
      assert.ok(pin.x > box.left && pin.x < box.left + box.width)
      assert.ok(pin.y === box.top || pin.y === box.top + box.height)
    }
    assert.ok(path.startsWith('M' + a.x + ' ' + a.y + ' L'))
    assert.ok(path.endsWith(' L' + b.x + ' ' + b.y))
    // A cubic stays inside its control polygon. Even the bounding box of
    // each segment must be clear of every device, including same-tier turns.
    let last = [a.x, a.y]
    for (const [, cmd, args] of path.matchAll(/([LC])([^LC]+)/g)) {
      const xy = last.concat(args.trim().split(' ').map(Number))
      assert.equal(xy.length, cmd === 'C' ? 8 : 4)
      const xs = xy.filter((_, j) => j % 2 === 0), ys = xy.filter((_, j) => j % 2)
      assert.ok(Math.min(...xs) > 0 && Math.max(...xs) < width)
      clear(boxes, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
      last = xy.slice(-2)
    }
    if (!label) continue
    const { x, y } = label, half = labelWidth / 2
    assert.ok(x >= half && x + half <= width)
    clear(boxes, x - half, y - 14, x + half, y + 14)
    assert.ok(!badges.some(p => Math.abs(y - p.y) < 32 && Math.abs(x - p.x) < half + p.half + 4))
    badges.push({ x, y, half })
  }
  return routes
}

test('四机双交换机双控的 12 个线束均可点击，反向接线、重排、设备对象输入不移位', () => {
  const groups = Array.from({ length: 12 }, (_, i) => ({
    key: 'g' + i, from: i < 8 ? 'h' + (i >> 1) : 's' + ((i - 8) >> 1), to: i < 8 ? 's' + i % 2 : 'd0',
    labelWidth: i === 3 ? 125 : i === 9 ? 172 : i < 8 ? 65 : 100, priority: Number(i === 3 || i === 9),
  }))
  for (const width of [848, 1042, 1360]) {
    const boxes = scene(width, [4, 2, 1])
    const routes = check(boxes, groups, width)
    assert.ok(routes.every(r => r.label))
    assert.deepEqual(check(boxes.toReversed(), groups.toReversed(), width), routes.toReversed())
    const flipped = check(boxes, groups.map(g => ({ ...g, from: { id: g.to }, to: { id: g.from } })), width)
    for (const [i, route] of flipped.entries()) {
      assert.deepEqual(route.a, routes[i].b)
      assert.deepEqual(route.b, routes[i].a)
      assert.deepEqual(route.label, routes[i].label)
    }
  }
})

test('全直连、同排折返及穿越交换机层走线不穿机框，缺失端点保留线束位置', () => {
  const peers = [{ key: 'a', from: 'h0', to: 'h2' }, { key: 'b', from: 'h2', to: 'h0' }]
  for (const counts of [[3], [3, 2], [3, 2, 2]]) {
    const boxes = scene(880, counts)
    const groups = [...peers]
    if (counts.length > 1) groups.push({ key: 'sw', from: 's0', to: 's1' })
    if (counts.length > 2) groups.push({ key: 'rear', from: 'd1', to: 'd0' },
      ...Array.from({ length: 6 }, (_, i) => ({ key: 'direct' + i, from: 'h' + (i % 3), to: 'd' + (i % 2) })))
    const routes = check(boxes, groups, 880)
    assert.equal(new Set(routes.map(r => r.path)).size, groups.length)
  }
  const missing = bundleRoutes(scene(880, [1]), peers, 880)
  assert.deepEqual(missing, peers.map(({ key }) => ({ key, path: '', label: null, a: null, b: null })))
})

test('50 台设备、500 组密集走线优先显示异常标签，未标注的线束仍有独立路径', () => {
  const boxes = scene(3200, [20, 20, 10])
  const groups = Array.from({ length: 500 }, (_, i) => ({
    key: 'g' + i, from: 'h' + (i % 20), to: i < 400 ? 's' + Math.floor(i / 20) : 'd' + (i % 7),
    priority: Number(i === 499), labelWidth: 108,
  }))
  const routes = check(boxes, groups, 3200)
  assert.ok(routes.at(-1).label)
  assert.ok(routes.some(r => !r.label))
  assert.equal(new Set(routes.map(r => r.path)).size, 500)
})
