import test from 'node:test'
import assert from 'node:assert/strict'
import { renderTopologyPorts } from '../src/topology-ports.js'
import { assessWires, endpointIndex } from '../src/topology-evidence.js'

const collectedAt = '2026-12-29T02:42:16.000Z'
const endpoint = (deviceId, portId) => ({ deviceId, portId })
const host = { id: 'h', name: 'Host', kind: 'host', ports: [{ id: 'eth0', name: 'eth0', link: 'up' }] }
const a = endpoint('h', 'eth0')
const b = endpoint('d', 'p0')
const actual = endpoint('d', 'p1')
const text = n => n?.children ? n.children.map(text).join('') : typeof n === 'string' ? n : ''

function panel(device, opts = {}) {
  const events = []
  const endpoints = endpointIndex([host, device])
  const statuses = assessWires(opts.links || [], endpoints, opts.facts || [])
  const props = { device, statuses, active: statuses[0], endpoints, inspector: { id: device.id, ...opts.inspector },
    replacement: opts.replacement, busy: opts.busy, setReplacement: x => { props.replacement = x },
    setInspector: x => { props.inspector = x }, onSelect: i => events.push(['jump', i]),
    onEditWire: i => events.push(['preview', i]), onRewire: (...args) => events.push(['apply', ...args]) }
  function view() {
    const nodes = []
    renderTopologyPorts((tag, attrs, ...children) => {
      const el = { tag, attrs: attrs || {}, children: children.flat(Infinity) }
      nodes.push(el)
      return el
    }, props)
    return {
      ports: nodes.filter(n => n.attrs['data-tp-port']),
      port: id => nodes.find(n => n.attrs['data-tp-port'] === device.id + '/' + id),
      button: name => nodes.find(n => n.tag === 'button' && text(n) === name),
      filter: query => nodes.find(n => n.tag === 'input').attrs.onChange({ target: { value: query } }),
      detail: text(nodes.find(n => n.tag === 'aside')),
      table: text(nodes.find(n => n.tag === 'table')),
      body: text(nodes.at(-1)),
    }
  }
  return { view, events }
}

function array() {
  return { id: 'd', name: 'Dorado', kind: 'array', discovery: { collectedAt, controllers: ['A', 'B'] },
    slots: [{ name: 'A.IOM1', portIds: ['p0', 'p1', 'p2', 'p3'], observed: { model: '4×25G', controller: 'A', collectedAt } },
      { name: 'B.IOM1', portIds: [], observed: { model: '2×100G', controller: 'B', collectedAt } }],
    ports: ['LINK_UP', 'LINK_UP', 'EMPTY', 'LINK_DOWN'].map((linkStatus, i) => ({
      id: 'p' + i, name: 'A.IOM1.P' + i, observed: { linkStatus, slotPort: 'A1-' + i, portId: '0x1' + i,
        nic: 'eth-s' + (i + 4), vrf: 'vrf-srv', collectedAt } })) }
}

test('阵列面板正反登记均能区分实测、登记、空口和断链，定位与预览不修改接线', () => {
  for (const wire of [{ a, b }, { a: b, b: a }]) {
    const original = structuredClone(wire)
    const { view, events } = panel(array(), { links: [wire], facts: [{ a, b: actual, status: 'matched', evidence: 'LLDP' }] })
    const ui = view()
    assert.equal(ui.ports.length, 4)
    assert.equal(ui.port('p0').attrs['data-tone'], 'diff')
    assert.equal(ui.port('p1').attrs['data-tone'], 'seen')
    assert.equal(ui.port('p1').attrs['data-registered'], false)
    assert.match(ui.table, /A\.IOM1\.P0.*#01 登记.*A\.IOM1\.P1.*#01 实测.*空口.*DOWN/)
    assert.match(ui.detail, /A.IOM1.P1.*A1-1.*0x11.*eth-s5.*vrf-srv.*登记对端.*P0.*实测对端.*P1.*LLDP/)
    ui.button('定位 #01').attrs.onClick()
    ui.button('预览改接').attrs.onClick()
    assert.deepEqual(events, [['jump', 0], ['preview', 0]])
    assert.deepEqual(wire, original)
    ui.button('B 控制器').attrs.onClick()
    assert.equal(view().ports.length, 2)
    assert.ok(view().ports.every(n => text(n).includes('未采集')))
    assert.match(view().detail, /B.IOM1.P0.*按卡件规格显示/)
  }
})

test('改接使用稳定物理标识，切控清除上次预选，规格占位、占用口和失效选择不能应用', () => {
  const opts = { links: [{ a, b }], facts: [{ a, b: actual, status: 'matched' }], inspector: { editing: true }, replacement: actual }
  const { view, events } = panel(array(), opts)
  assert.ok(view().port('p0').attrs.disabled)
  assert.match(view().detail, /拟改接到 Dorado · A.IOM1.P1/)
  view().button('应用到草稿').attrs.onClick()
  assert.deepEqual(events, [['apply', 0, a, actual]])
  view().button('B 控制器').attrs.onClick()
  assert.ok(view().ports.every(n => n.attrs.disabled))
  assert.ok(view().button('应用到草稿').attrs.disabled)
  view().button('A 控制器').attrs.onClick()
  assert.ok(view().button('应用到草稿').attrs.disabled)
  view().port('p1').attrs.onClick()
  assert.equal(view().button('应用到草稿').attrs.disabled, false)
  for (const replacement of [b, endpoint('d', 'removed'), endpoint('other', 'p1')]) {
    const ui = panel(array(), { ...opts, replacement })
    assert.ok(ui.view().button('应用到草稿').attrs.disabled)
  }
})

test('交换机 48 口保留完整堆叠前缀、拆分口、未登记状态及线号检索', () => {
  const device = { kind: 'switch', id: 's', name: 'CE', ports: Array.from({ length: 48 }, (_, i) => ({
    id: 's' + i, name: i === 47 ? '100GE2/0/1:2' : '25GE1/0/' + (i + 1), link: i === 31 ? 'down' : 'up' })) }
  const { view } = panel(device, { links: [{ a, b: endpoint('s', 's24') }] })
  assert.equal(view().ports.length, 48)
  assert.equal(new Set(view().ports.map(n => n.attrs['data-tp-port'])).size, 48)
  view().port('s47').attrs.onClick()
  assert.match(view().detail, /100GE2\/0\/1:2/)
  for (const [query, expected] of [['#01', 's24'], ['down', 's31'], ['100GE2/0/1:2', 's47']]) {
    view().filter(query)
    const ui = view()
    assert.equal(ui.ports.length, 1)
    assert.equal(ui.port(expected).attrs['data-mark'], 'located')
  }
  view().filter('未登记')
  assert.equal(view().ports.length, 47)
  view().filter('没有匹配')
  assert.match(view().body, /当前面板没有匹配的端口/)
  assert.equal(view().ports.length, 0)
})

test('漏采和失败不沿用旧网卡映射，逻辑接口仅供查看', () => {
  const d = array()
  d.ports[0].observed.collectedAt = '2026-12-28T02:42:16.000Z'
  const old = panel(d).view()
  assert.match(text(old.port('p0')), /本次未采到/)
  assert.doesNotMatch(old.table, /eth-s4/)
  d.discovery.failedAt = '2026-12-29T02:43:16.000Z'
  const failed = panel(d).view()
  assert.match(failed.detail, /采集失败/)
  assert.doesNotMatch(failed.table, /eth-s|vrf-srv|UP/)
  const vm = { id: 'vm', name: 'VM', kind: 'host', model: 'virtual', ports: [{ id: 'p', name: 'ens1', link: 'up' }],
    hostDiscovery: { collectedAt, logical: [{ name: 'ens1.10', kind: 'vlan', parent: 'ens1' }] } }
  const ui = panel(vm).view()
  assert.equal(ui.ports.length, 1)
  assert.match(ui.body, /虚拟网口.*逻辑接口.*ens1.10/)
})
