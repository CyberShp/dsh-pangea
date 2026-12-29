import assert from 'node:assert/strict'
import test from 'node:test'
import { createTopologyMap, inspectionBanks, topologyPath, topologyRows } from '../src/topology-map.js'
import { createTopologyStudio } from '../src/topology-studio.js'
import { endpointIndex } from '../src/topology-evidence.js'
import { doradoDevice } from '../src/dorado-catalog.js'

const port = (name, link = 'up') => ({ id: name, name, link })
const host = (id, ...names) => ({ kind: 'host', id, name: id, ports: names.map(name => port(name)) })
const end = (deviceId, portId) => ({ deviceId, portId })
const wire = (from, a, to, b) => ({ a: end(from, a), b: end(to, b) })
const slot = (name, ...portIds) => ({ name, portIds, type: '' })
const ranks = model => model.rows.map(row => row.map(unit => unit.device.id))

test('H/L 卡件按控制器采集证据定位，混合或缺失证据保留在同一个未分控面板', () => {
  const device = { id: 'array', name: 'Dorado', kind: 'array',
    slots: [{ ...slot('IOM.H1', 'p0'), observed: { controller: 'B' } },
      slot('IOM.L2', 'p1'), slot('IOM.H3', 'p2', 'p3'), slot('IOM.L4'), slot('A.IOM1')],
    ports: [port('p0'), { ...port('p1'), observed: { slotPort: 'D2-3' } },
      { ...port('p2'), observed: { slotPort: 'B3-0' } }, { ...port('p3'), observed: { slotPort: 'C3-1' } },
      port('backup')] }
  const before = structuredClone(device)
  const banks = inspectionBanks(device)
  assert.deepEqual(banks.map(b => b.name), ['A', 'B', 'D', ''])
  assert.deepEqual(banks.map(b => b.cards.map(c => c.label)), [['IOM1'], ['IOM.H1'], ['IOM.L2'], ['IOM.H3', 'IOM.L4', '未分槽']])
  assert.equal(banks[2].cards[0].ports[0], device.ports[1])
  const model = topologyRows([device, host('h', 'eth0')], [wire('array', 'p1', 'h', 'eth0')])
  const target = model.bundles[0].lines[0].right
  assert.equal(target.bank.controller, 'D')
  assert.equal(target.port, device.ports[1])
  assert.deepEqual(device, before)
})

test('双控机型的板载 GE 与 10GE 归属原控制器，不能计作插卡或空槽', () => {
  let id = 0
  const device = { id: 'a', name: 'Dorado', kind: 'array', ...doradoDevice('3000-v6-sas', () => 'p' + id++) }
  const banks = inspectionBanks(device)
  assert.deepEqual(banks.map(b => b.name), ['A', 'B'])
  for (const bank of banks) {
    const onboard = bank.cards.filter(c => !c.name)
    assert.deepEqual(onboard.map(c => c.label), ['板载 GE', '板载 10GE'])
    for (const p of onboard.flatMap(card => card.ports)) assert.ok(p.name.startsWith(bank.name + '.'))
  }
  const model = topologyRows([device], [])
  const array = model.rows[0][0]
  assert.equal(array.banks.reduce((n, bank) => n + bank.slots, 0), device.slots.length)
  assert.equal(array.banks.reduce((n, bank) => n + bank.ports, 0), device.ports.length)
  assert.equal(array.banks[0].cards, 0)
})

function many() {
  const hosts = Array.from({ length: 4 }, (_, n) => host('h' + n, 'p0', 'p1', 'p2', 'p3'))
  const switches = ['s1', 's2'].map(id => ({ ...host(id, ...Array.from({ length: 16 }, (_, n) => 'p' + n)), kind: 'switch' }))
  const array = { id: 'a', name: '阵列', kind: 'array', ports: [], slots: [] }
  const links = []
  for (const [n, controller] of [...'ABCD'].entries()) for (const [k, sw] of switches.entries()) {
    const card = slot(controller + '.IOM' + k)
    array.slots.push(card)
    for (let m = 0; m < 2; m++) {
      const name = card.name + '.P' + m
      card.portIds.push(name)
      array.ports.push(port(name))
      const swPort = n * 2 + m
      const hostPort = 'p' + (k * 2 + m)
      links.push(m ? wire(sw.id, 'p' + swPort, hosts[n].id, hostPort) : wire(hosts[n].id, hostPort, sw.id, 'p' + swPort))
      links.push(wire(sw.id, 'p' + (swPort + 8), 'a', name))
    }
  }
  return { devices: [array, ...switches, ...hosts], links }
}

test('四机双交换机四控 32 线按实际对端归入 16 束，反向接线保持原编号及全部 64 个端点', () => {
  const { devices, links } = many()
  const model = topologyRows(devices, links)
  assert.deepEqual(ranks(model), [['h0', 'h1', 'h2', 'h3'], ['s1', 's2'], ['a']])
  assert.deepEqual(model.missing, [])
  assert.equal(model.bundles.length, 16)
  assert.ok(model.bundles.every(bundle => bundle.lines.length === 2 && bundle.across === 1))
  const lines = model.bundles.flatMap(b => b.lines)
  assert.equal(new Set(lines.flatMap(l => [l.left.key, l.right.key])).size, 64)
  assert.equal(new Set(lines.map(l => l.index)).size, 32)
  for (const { left, right, index } of lines) {
    assert.deepEqual(new Set([left.end, right.end]), new Set([links[index].a, links[index].b]))
  }
})

test('混合直连绕过交换机，同排接线在行间折返，未匹配端口不生成伪接线', () => {
  const s = { ...host('sw', '0'), kind: 'switch' }
  const a = { ...host('arr', '0'), kind: 'array' }
  const model = topologyRows([host('h', '1', '2'), host('k', '1'), s, a],
    [wire('h', '1', 'arr', '0'), wire('k', '1', 'h', '2'), wire('sw', '0', 'arr', 'no-port')])
  assert.deepEqual(model.bundles.map(b => b.across), [2, 0])
  assert.deepEqual(model.missing, [2])
  const p = topologyPath({ x: 510, y: 10 }, { x: 620, y: 250 }, 2, 700)
  assert.match(p.path, /^M510 10 .* L693 198 .* 620 250$/)
  const turn = topologyPath({ x: 500, y: 175, top: true }, { x: 615, y: 175, top: true }, 0, 700)
  assert.ok(turn.tags[0].y < 175)
  const bundle = topologyPath({ x: 500, y: 175 }, { x: 30, y: 252 }, 1, 700, 0, -.5)
  assert.match(bundle.path, /^M500 175 .* 30 252$/)
  assert.ok(bundle.tags.every(({ x, y }) => x >= 30 && x <= 510 && y > 175 && y < 252))
  assert.deepEqual(ranks(topologyRows([], [])), [])
  assert.deepEqual(ranks(topologyRows([s, { ...s, id: 's2' }], [])), [['sw'], ['s2']])
})

test('拓扑端口与线号可选中原接线，四控入口传递正确控制器，刷新失败旧灯熄灭', async t => {
  let Window
  try {
    ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const node = document.body.appendChild(document.createElement('div'))
  const root = createRoot(node)
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.close() })
  const MapView = createTopologyMap(React)
  const { devices, links } = many()
  const statuses = links.map((_, i) => ({ state: i === 31 ? 'diff' : 'ok' }))
  const hits = []
  const mount = patch => React.act(async () => root.render(React.createElement(MapView, {
    devices, links, statuses, onSelect: i => hits.push(i), onDevice: (device, owner) => hits.push([device.id, owner]), ...patch,
  })))
  const find = selector => node.querySelector(selector)
  const click = selector => React.act(async () => find(selector).click())
  // Happy DOM has no layout. Synthetic rectangles exercise measurement only.
  window.HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.classList.contains('tm-scene')) return { left: 0, top: 0, width: 900 }
    if (this.classList.contains('tm-unit')) return { left: 110, right: 790, width: 680 }
    const last = ['s2/p15', 'a/D.IOM1.P1'].includes(this.dataset.tmPort)
    return { left: last ? 760 : 80, top: 210, bottom: 88, width: 18 }
  }
  await mount({})
  assert.equal(node.querySelectorAll('[data-tm-port]').length, 64)
  assert.equal(node.querySelectorAll('[data-tm-wire]').length, 32)
  assert.equal(find('.tm-number').textContent, '#32')
  await click('.tm-number')
  await click('[data-tm-port="h0/p0"]')
  await click('[data-tm-controller="D"] .tm-face')
  assert.deepEqual(hits, [31, 0, ['a', 'D']])
  const led = '[data-tm-port="h0/p0"] .tm-jack'
  assert.equal(find(led).dataset.link, 'up')
  await mount({ devices: devices.map(d => d.id === 'h0' ? { ...d, hostDiscovery: { failedAt: 'failed' } } : d), focus: 31, busy: true })
  assert.equal(find(led).dataset.link, 'unknown')
  assert.equal(node.querySelectorAll('.tm-picked').length, 2)
  assert.equal(node.querySelectorAll('[data-tm-wire]').length, 0)
  await click('.tm-number')
  assert.equal(hits.length, 3)

  const h = host('x', 'p0', 'p1', 'p2', 'p3')
  const a = { ...host('arr', 'p0', 'p1'), kind: 'array' }
  a.ports[1].link = 'unknown'
  for (const p of h.ports) p.link = 'down'
  await mount({ devices: [h, a], links: [wire('x', 'p0', 'arr', 'p0')], statuses: [{ state: 'down' }] })
  assert.equal(node.querySelectorAll('[data-tm-port]').length, 6)
  assert.equal(node.querySelectorAll('[data-tm-port] [data-link=down]').length, 4)
  assert.equal(node.querySelectorAll('[data-tm-wire]').length, 1)
  assert.equal(find('[data-tm-port="x/p0"]').dataset.state, 'down')
  assert.match(find('[data-tm-port="x/p3"]').textContent, /p3.*DOWN.*未登记/)
  assert.match(find('[data-tm-port="arr/p1"]').textContent, /未知.*未登记/)
  await click('[data-tm-port="x/p0"]')
  await click('[data-tm-port="x/p3"]')
  assert.deepEqual(hits.slice(-2), [0, ['x', '']])
  await mount({ devices: [{ ...a, discovery: { unplaced: [{ ports: [{ slotPort: 'A4-1', linkStatus: 'LINK_DOWN' }] }] } }],
    links: [], statuses: [] })
  assert.equal(node.querySelectorAll('[data-tm-port]').length, 2)
  assert.equal(node.querySelectorAll('[data-tm-wire]').length, 0)
  assert.match(find('.tm-pending').textContent, /待定位.*A4-1 DOWN/)

  const names = Array.from({ length: 8 }, (_, i) => 'p' + i)
  await mount({ devices: [host('h', ...names), { ...host('s', '0'), kind: 'switch' },
    { ...host('a', ...names), kind: 'array' }],
    links: names.map(p => wire('h', p, 'a', p)), statuses: names.map(() => ({ state: 'ok' })) })
  const tracks = [...node.querySelectorAll('.tm-hit')].map(path => Number(path.getAttribute('d').match(/ L([^ ]+) /)?.[1]))
  assert.equal(new Set(tracks).size, 8)
  assert.ok(tracks.every(x => (x > 0 && x < 110) || (x > 790 && x < 900)))

  const sw = { ...host('s', ...Array.from({ length: 16 }, (_, i) => 'GE1/0/' + i)), kind: 'switch' }
  sw.ports[15].link = 'down'
  const studio = createTopologyStudio(React)
  await React.act(async () => root.render(React.createElement(studio, {
    devices: [sw], endpoints: endpointIndex([sw]), links: [], statuses: [], changes: [],
  })))
  await click('[data-tm-port="s/GE1/0/15"]')
  assert.equal(node.querySelectorAll('.ts-ports button').length, 16)
  assert.match(find('.ts-ports [data-mark=located]').textContent, /GE1.*15.*DOWN.*未登记/)
  const search = find('[aria-label="搜索当前面板端口"]')
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(search, 'down')
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(node.querySelectorAll('.ts-ports button').length, 1)
  assert.equal(find('.tm-map'), null, '完整端口面板单独占用工作区')
  await click('[aria-label="拓扑"]')
  assert.equal(node.querySelectorAll('[data-tm-port]').length, 16)
  await click('[aria-label="线表"]')
  assert.equal(node.querySelectorAll('[data-wire]').length, 0)
})
