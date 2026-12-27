import assert from 'node:assert/strict'
import test from 'node:test'
import { boardRows, cableRoutes, cableStatus, deviceRows, jackRows, missingConnections, pendingPortLabels } from '../src/manual-wiring.js'

const end = (deviceId, portId) => ({ deviceId, portId })
const wire = (a, b) => ({ a, b })

test('线色仅由两端 Link 决定，Down 优先，未确认不算 Up', () => {
  const states = ['up', 'unknown', 'down']
  const expected = [['up', 'unknown', 'down'], ['unknown', 'unknown', 'down'], ['down', 'down', 'down']]
  const colors = new Set()
  for (const [i, left] of states.entries()) {
    for (const [j, right] of states.entries()) {
      const status = cableStatus(left, right)
      assert.equal(status.state, expected[i][j])
      colors.add(status.color)
      assert.equal(Boolean(status.dash), status.state !== 'up')
    }
  }
  assert.equal(colors.size, 3)
  assert.equal(cableStatus('up', undefined).state, 'unknown')
})

test('密集接线将短横线的线号放到空闲竖段，相邻线太近时不遮挡', () => {
  const links = [wire(end('s', '1'), end('d', '1')), wire(end('s', '2'), end('d', '2'))]
  const positions = new Map([
    ['s/1', { x: 100, y: 70, top: true }], ['d/1', { x: 100, y: 350, top: false }],
    ['s/2', { x: 136, y: 70, top: true }], ['d/2', { x: 136, y: 350, top: false }],
  ])
  const route = () => cableRoutes(links, positions, { top: 100, bottom: 320 })
  assert.deepEqual(route().map(r => r.badge), [{ x: 100, y: 125 }, { x: 136, y: 125 }])
  positions.get('s/2').x = positions.get('d/2').x = 120
  assert.deepEqual(route().map(r => r.badge), [undefined, undefined])
})

test('交换机按槽位分行，48 个 DOWN 与未知的物理口都可见且不补造空口', () => {
  const ports = Array.from({ length: 48 }, (_, i) => ({ id: String(i), link: i % 2 ? 'down' : 'unknown',
    name: '10GE1/' + (i < 17 ? '0/' : '1/') + i }))
  const rows = jackRows({ id: 's', kind: 'switch', ports })
  assert.deepEqual(rows.map(r => r.ports.length), [12, 5, 12, 12, 7])
  assert.deepEqual(rows.map(r => r.slot), ['10GE1/0/', '10GE1/0/', '10GE1/1/', '10GE1/1/', '10GE1/1/'])
  assert.deepEqual(rows.flatMap(r => r.ports), ports)
  assert.deepEqual(jackRows({ kind: 'host', ports: ports.slice(0, 13) }).map(r => r.ports.length), [12, 1])
  assert.deepEqual(jackRows({ kind: 'switch', ports: [] }), [])
})

test('待定位口按原始口号去重，不重复已映射位置，采集失败后不复用旧状态', () => {
  const port = { slotPort: 'B0-0', linkStatus: 'LINK_DOWN' }
  const device = { kind: 'array', ports: [{ observed: { slotPort: 'A0-1' } }], discovery: { unplaced: [
    { ports: [{ slotPort: 'A0-1' }] }, { ports: [port, { slotPort: 'B0-1', linkStatus: 'LINK_UP' }] }, { ports: [port] },
  ] } }
  assert.deepEqual(pendingPortLabels(device), ['B0-0 DOWN', 'B0-1 UP'])
  device.discovery.failedAt = 'failed'
  assert.deepEqual(pendingPortLabels(device), ['B0-0 未知', 'B0-1 未知'])
})

test('multiple connected islands still require a bridge, independent of link order', () => {
  const devices = ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'host' }))
  const links = [wire(end('c', '0'), end('d', '0')), wire(end('a', '0'), end('b', '0'))]
  assert.match(missingConnections(devices, links), /同一网络/)
  assert.equal(missingConnections(devices, [...links, wire(end('b', '1'), end('c', '1'))]), '')
  assert.deepEqual(deviceRows(devices.slice(0, 2)).map(row => row.length), [0, 2])
})

test('双线交叉直连，阵列相邻两口分两边走线，随接线顺序变化仍可分辨', () => {
  const links = [wire(end('h', '0'), end('d', '1')), wire(end('h', '1'), end('d', '0'))]
  const card = { left: 100, right: 300 }
  const positions = new Map([
    ['h/0', { x: 40, y: 70, top: true }], ['h/1', { x: 240, y: 70, top: true }],
    ['d/0', { x: 125, y: 320, top: false, card }], ['d/1', { x: 175, y: 320, top: false, card }],
  ])
  const route = order => cableRoutes(order, positions, { top: 100, bottom: 260 })
  const [right, left] = route(links)
  assert.match(right.hit, /Q 303 .* V 260$/)
  assert.match(left.hit, /Q 97 .* V 260$/)
  assert.deepEqual(route(links.slice().reverse()), [left, right])
})

test('大面板主机与阵列分排，交换机能与主机同排接线，简图保留原分组', () => {
  const host = { kind: 'host' }, storage = { kind: 'array' }, sw = { kind: 'switch' }
  assert.deepEqual(boardRows([storage, host], [storage, host]), [[host], [storage]])
  assert.deepEqual(boardRows([host, storage, sw], [storage, host]), [[host, sw], [storage]])
  assert.deepEqual(deviceRows([host, storage, sw]), [[sw], [host, storage]])
})

test('同列上下插口从卡槽边缘分线，实际路径以插口中心为端点，只有中间空白区域可点线', () => {
  const host = end('h', 'eth0'), a = end('a', 'A'), b = end('a', 'B'), sw = end('s', '1')
  const card = { left: 80, right: 160 }
  const positions = new Map([
    ['h/eth0', { x: 140, y: 45, top: true, card }],
    ['s/1', { x: 300, y: 78, top: true }],
    ['a/A', { x: 100, y: 240, top: false, card }],
    ['a/B', { x: 100, y: 340, top: false, card }],
  ])
  const gap = { top: 100, bottom: 200 }
  const near = wire(sw, a), far = wire(b, host)
  const [first, second] = cableRoutes([near, far], positions, gap)
  assert.match(first.path, /V 223 H 100 V 240$/)
  assert.match(second.path, /^M 100 340 V 328 H 75 V .* V 59.5 H 140 V 45$/)
  assert.match(first.hit, /^M 300 100 .* H .* Q 79 .* V 200$/)
  assert.match(second.hit, /^M 75 200 .* V 100$/)
  assert.deepEqual(cableRoutes([far, near], positions, gap), [second, first])
  const [sameRow] = cableRoutes([wire(host, sw)], positions, gap)
  assert.match(sameRow.path, /^M 140 45 V 59.5 H 163 .* V 78$/)
  assert.match(sameRow.hit, /^M 163 100 .* V 100$/)
})

test('cables use the measured port centres and stay in order when a narrow layout makes the inner path longer', () => {
  const outer = wire(end('s', '1'), end('h', '0'))
  const inner = wire(end('h', '1'), end('s', '2'))
  const positions = new Map([
    ['s/1', { x: 559, y: 319, top: true }], ['s/2', { x: 615, y: 319, top: true }],
    ['h/0', { x: 470, y: 474, top: false }], ['h/1', { x: 525, y: 474, top: false }],
  ])
  const [a, b] = cableRoutes([outer, inner], positions, { top: 340, bottom: 452 })
  assert.match(a.path, /^M 559 319 .* 559 368 .* V 474$/)
  assert.match(b.path, /^M 525 474 .* 525 424 .* V 319$/)
  assert.match(a.hit, /^M 559 340 .* V 452$/)
  assert.deepEqual(cableRoutes([inner, outer], positions, { top: 340, bottom: 452 }), [b, a])
})

test('线号优先居中，遇到另一张卡的竖向走线时沿水平段避让，接线顺序不影响位置', () => {
  const main = wire(end('h', '1'), end('a', '1'))
  const branch = wire(end('h', '2'), end('a', '2'))
  const gap = { top: 100, bottom: 200 }
  const positions = new Map([
    ['h/1', { x: 60, y: 75, top: true }], ['a/1', { x: 340, y: 225, top: false }],
    // 插口在 x=260，卡槽左侧的实际走线在 x=200。
    ['h/2', { x: 260, y: 40, top: true, card: { left: 203, right: 403 } }],
    ['a/2', { x: 280, y: 225, top: false }],
  ])
  assert.deepEqual(cableRoutes([main], positions, gap)[0].badge, { x: 200, y: 150 })
  const [{ badge }] = cableRoutes([main, branch], positions, gap)
  assert.ok(badge.x > 100 && badge.x < 300 && Math.abs(badge.x - 200) >= 20)
  assert.ok(badge.y > gap.top && badge.y < gap.bottom)
  assert.deepEqual(cableRoutes([branch, main], positions, gap)[1].badge, badge)
})

test('水平段过短、纵向空间不足或无处避让时只隐藏线号，仍可点选原接线', () => {
  const links = [wire(end('h', '1'), end('a', '1'))]
  const positions = new Map([
    ['h/1', { x: 100, y: 80, top: true }], ['a/1', { x: 180, y: 240, top: false }],
  ])
  const route = (bottom = 200) => cableRoutes(links, positions, { top: 100, bottom })[0]
  assert.equal(route().badge, undefined)
  positions.set('a/1', { x: 220, y: 240, top: false })
  assert.equal(route(120).badge, undefined)
  const clear = route()
  assert.ok(clear.badge)
  positions.set('s/2', { x: 160, y: 75, top: true })
  const blocked = route()
  assert.equal(blocked.badge, undefined)
  assert.equal(blocked.path, clear.path)
  assert.equal(blocked.hit, clear.hit)
})
