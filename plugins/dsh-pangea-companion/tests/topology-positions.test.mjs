import assert from 'node:assert/strict'
import test from 'node:test'
import { createManualBoard } from '../src/manual-board.js'
import { assessWires, endpointIndex } from '../src/topology-evidence.js'
import { createTopologyMap, topologyRows } from '../src/topology-map.js'
import { createTopologyStudio } from '../src/topology-studio.js'

function fixture(reverse = false) {
  const collectedAt = '2026-12-28T01:00:00.000Z'
  const host = { id: 'h', kind: 'host', name: '主机', ports: [{ id: 'nic', name: 'enp4s0', link: 'up' }] }
  const array = { id: 'd', kind: 'array', name: '阵列', discovery: { collectedAt },
    slots: [{ name: 'A.IOM1', portIds: ['p'], observed: { model: '4×25G', controller: 'A', collectedAt } }],
    ports: [{ id: 'p', name: 'A.IOM1.P0', link: 'up',
      observed: { collectedAt, slotPort: 'A1-0', portId: '0x100', nic: 'eth-s4', vrf: 'vrf-srv', linkStatus: 'LINK_UP' } }] }
  const devices = [host, array]
  const a = { deviceId: 'h', portId: 'nic' }, b = { deviceId: 'd', portId: 'p' }
  const links = [reverse ? { a: b, b: a } : { a, b }]
  const endpoints = endpointIndex(devices)
  return { devices, links, endpoints, statuses: assessWires(links, endpoints, []), changes: [], onRewire: () => assert.fail('占位不可改接'), renderLocate: () => null }
}

// Exercise visible labels and action callbacks without a browser or real SSH.
function renderer(factory, props) {
  const state = [], nodes = []
  let cursor
  const view = factory({
    createElement(tag, props, ...children) {
      const node = { tag, props: props || {}, children: children.flat(Infinity) }
      nodes.push(node)
      return node
    },
    Fragment: 'fragment', useEffect() {}, useLayoutEffect() {},
    useMemo: f => f(), useCallback: f => f, useRef: current => ({ current }),
    useState(initial) {
      const i = cursor++
      if (i >= state.length) state.push(typeof initial === 'function' ? initial() : initial)
      return [state[i], value => { state[i] = value }]
    },
  })
  return () => {
    cursor = nodes.length = 0
    view(props)
    return nodes
  }
}
const text = node => node?.children ? node.children.map(text).join('') : typeof node === 'string' ? node : ''
const button = (nodes, label) => nodes.find(n => n.tag === 'button' && text(n) === label)
const panel = nodes => nodes.find(n => n.props.className === 'ts-ports').children

test('正反两种登记顺序都在线端常显 enp4s0、#01 和 A.IOM1.P0，缺口不进入接线索引', () => {
  for (const reverse of [false, true]) {
    const props = fixture(reverse)
    const [host, array] = props.devices
    const before = structuredClone(props.devices)
    const hits = []
    const nodes = renderer(createTopologyMap, { ...props, focus: 0,
      onSelect: i => hits.push(i), onDevice: (...args) => hits.push(args) })()
    const plugs = nodes.filter(n => n.props.className === 'tm-plug')
    assert.equal(plugs.length, 2)
    assert.match(text(plugs[0]), /enp4s0.*#01.*UP/)
    assert.match(text(plugs[1]), /A\.IOM1\.P0.*#01.*UP/)
    for (const plug of plugs) {
      assert.equal(plug.props['aria-pressed'], true)
      plug.props.onClick()
    }
    const loose = nodes.filter(n => n.props['data-tm-port'] && n.props.className !== 'tm-plug')
    assert.equal(loose.length, 3)
    loose.forEach((node, i) => {
      assert.ok(text(node).includes('A.IOM1.P' + (i + 1)))
      assert.match(text(node), /未采集.*未登记/)
    })
    loose[0].props.onClick()
    const id = hits[2][2]
    assert.deepEqual(hits, [0, 0, [array, 'A', id]])
    assert.equal(props.endpoints.size, 2)
    const model = topologyRows(props.devices, [{ a: { deviceId: host.id, portId: 'nic' }, b: { deviceId: array.id, portId: id } }])
    assert.deepEqual(model.missing, [0])
    assert.equal(model.bundles.length, 0)
    assert.deepEqual(props.devices, before)
  }
})

test('定位到登记物理口，底栏可查看其余三个位置的未采集原因，改接草稿不可选占位', () => {
  for (const reverse of [false, true]) {
    const render = renderer(createTopologyStudio, fixture(reverse))
    render().find(n => typeof n.tag === 'function').props.onSelect(0)
    button(render(), '定位槽位').props.onClick()
    const slots = panel(render())
    assert.equal(slots.length, 4)
    assert.match(text(slots[0]), /P0.*UP.*#01/)
    assert.equal(slots[0].props['data-mark'], 'located')
    for (const port of slots.slice(1)) assert.match(text(port), /未采集.*未登记/)
    slots[2].props.onClick()
    const detail = render()
    assert.equal(panel(detail)[2].props['data-mark'], 'located')
    assert.ok(detail.some(n => n.props.className === 'ts-row' && /A\.IOM1\.P2.*按卡件规格显示/.test(text(n))))
    if (!reverse) {
      button(detail, '返回接线').props.onClick()
      button(render(), '编辑对端').props.onClick()
      assert.ok(panel(render()).every(n => n.props.disabled))
      assert.equal(button(render(), '应用到草稿').props.disabled, true)
    }
  }
})

test('编辑接线的卡面保留四个位置，只有采集到的 P0 能连接线缆', () => {
  const nodes = renderer(createManualBoard, fixture())()
  const ports = nodes.filter(n => n.props['data-name']?.startsWith('A.IOM1.'))
  assert.deepEqual(ports.map(text), ['P0', 'P1', 'P2', 'P3'])
  for (const port of ports.slice(1)) {
    assert.equal(port.props.disabled, true)
    assert.equal(port.props.onClick, undefined)
    assert.match(port.props.title, /未采集.*未登记/)
  }
  assert.deepEqual(nodes.map(n => n.props['data-socket']).filter(Boolean).sort(), ['d/p', 'h/nic'])
})

test('四根并排的线保留四个独立线号，已核对的线也显示物理口名', () => {
  const { devices: [h, d] } = fixture()
  const links = []
  for (let i = 1; i < 4; i++) {
    h.ports.push({ id: 'h' + i, name: 'enp4s' + i, link: 'up' })
    d.ports.push({ id: 'p' + i, name: 'A.IOM1.P' + i, link: 'up',
      observed: { ...d.ports[0].observed, slotPort: 'A1-' + i } })
    d.slots[0].portIds.push('p' + i)
  }
  for (const i of [3, 2, 1, 0]) links.push({
    a: { deviceId: h.id, portId: h.ports[i].id }, b: { deviceId: d.id, portId: d.ports[i].id },
  })
  const devices = [h, d]
  const statuses = assessWires(links, endpointIndex(devices), links.map(x => ({ ...x, status: 'matched' })))
  const nodes = renderer(createTopologyMap, { devices, links, statuses, focus: 3 })()
  const plugs = nodes.filter(n => n.props.className === 'tm-plug')
  assert.equal(plugs.length, 8)
  assert.equal(nodes.filter(n => n.props['data-dense']).length, 2)
  for (let i = 0; i < 4; i++) {
    assert.equal(statuses[i].state, 'ok')
    const pair = plugs.filter(n => text(n).includes('#0' + (i + 1)))
    assert.equal(pair.length, 2)
    assert.ok(text(pair[0]).includes('enp4s' + (3 - i)))
    assert.ok(text(pair[1]).includes('A.IOM1.P' + (3 - i)))
    assert.ok(pair.every(n => n.props['aria-pressed'] === (i === 3)))
  }
})
