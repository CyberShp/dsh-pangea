import assert from 'node:assert/strict'
import test from 'node:test'
import { hasHostPanel, hostModelOptions, hostPanel, hostPortGroups, hostProfile } from '../src/host-panel.js'

const host = (model, ports = [], hostDiscovery) => ({ kind: 'host', model, ports, hostDiscovery })
const nic = (name, details, hostPlacement) => ({ id: 'id-' + name, name, hostObserved: { name, ...details }, hostPlacement })

function draw(device) {
  const nodes = [], calls = []
  const h = (tag, props, ...children) => {
    const node = { tag, ...props, children: children.flat() }
    nodes.push(node)
    return node
  }
  const panel = hostPanel(h, device, (port, label, bay) => {
    calls.push({ port, label, bay })
    return h('button', { id: port.id }, label)
  })
  const bays = nodes.filter(n => n['data-bay'])
  const faces = nodes.filter(n => n.className?.split(' ').includes('mt-face'))
  assert.equal(new Set(bays.map(n => n['data-bay'])).size, bays.length)
  assert.deepEqual(faces.flatMap(n => n.children.map(b => b.id)).sort(), device.ports.map(p => p.id).sort())
  assert.equal(calls.length, device.ports.length)
  for (const p of device.ports) assert.equal(calls.filter(c => c.port === p).length, 1)
  return { panel, calls, bays, faces }
}

test('自动识别具体 DMI 型号，兼容旧系列名，未知机型不套用机箱', () => {
  assert.deepEqual(Object.keys(hostModelOptions), ['auto', '2288H-V6', '2288H-V5', '1288H-V6', 'TS200-2280', 'generic', 'virtual'])
  for (const [product, version, expected] of [
    ['FusionServer Pro 2288H V6', '', '2288H-V6'],
    ['2288H', 'V5', '2288H-V5'],
    ['1288H-V6', '', '1288H-V6'],
    ['TaiShan 200 Server (Model 2280)', '', 'TS200-2280'],
    ['TaiShan 200 (Model 2280 V2)', '', 'TS200-2280'],
    ['TaiShan 2280 V2', '', 'TS200-2280'],
    ['TS200-2280', '', 'TS200-2280'],
    ['Virtual Machine', '', 'virtual'],
    ['2288H', '', 'generic'],
    ['2288H V7', '', 'generic'],
    ['TaiShan', '', 'generic'],
    ['TaiShan 100 (Model 2280)', '', 'generic'],
    ['TaiShan 200 (Model 2280E)', '', 'generic'],
    ['TaiShan 200 (Model 2280 V3)', '', 'generic'],
  ]) {
    for (const model of ['auto', '2288H', 'TaiShan', 'DP']) {
      const device = host(model, [], { system: { product, version } })
      assert.equal(hostProfile(device).id, expected, product + ' ' + version)
      assert.equal(hasHostPanel(device), true)
    }
  }
  assert.equal(hostProfile(host('2288H-V5', [], { system: { product: '1288H V6' } })).id, '2288H-V5')
  assert.equal(hasHostPanel(host('auto')), false)
  assert.equal(hasHostPanel(host('2288H')), false)
  assert.equal(hasHostPanel(host('1288H-V6')), true)
  assert.equal(hasHostPanel({ ...host('generic'), kind: 'array' }), false)
})

test('华为标准后视图逐槽覆盖独立 PCIe、板载和灵活网卡，不把模板当成已装卡', () => {
  for (const [id, count, network] of [
    ['2288H-V6', 8, ['OCP 1', 'OCP 2']],
    ['2288H-V5', 8, ['LOM', 'FlexIO 1']],
    ['1288H-V6', 3, ['OCP 1', 'OCP 2']],
    ['TS200-2280', 8, ['FlexIO 1', 'FlexIO 2']],
  ]) {
    const slots = Array.from({ length: count }, (_, i) => 'SLOT ' + (i + 1)).concat(network)
    const device = host(id)
    assert.deepEqual(hostProfile(device).slots, slots)
    const blank = draw(device)
    assert.equal(blank.faces.length, 0)
    assert.equal(blank.bays.length, slots.length)
    assert.ok(blank.bays.every(b => b['data-known'] === false && b.title.includes('未确认')))
    device.ports = slots.flatMap((slot, i) => [0, 1, 2, 3].map(devPort =>
      nic('eth' + (i * 4 + devPort), { slot, devPort, model: 'X710' })))
    const full = draw(device)
    assert.deepEqual(full.bays.map(b => b['data-bay']), slots)
    assert.deepEqual(full.bays.map(b => b.style.gridArea),
      Array.from({ length: count }, (_, i) => 's' + (i + 1)).concat('nic1', 'nic2'))
    assert.equal(full.faces.length, slots.length)
    assert.ok(full.calls.every(c => c.port.hostObserved.slot === c.bay && c.label === 'P' + c.port.hostObserved.devPort))
  }
})

test('部分定位、手工修正和未绑定接口的卡件共存，保留超出标准布局的端口', () => {
  const device = host('2288H-V6', [
    nic('old', { name: 'enp8s0', slot: 'SLOT 1', portName: 'p1' }, { slot: 'PCIE_SLOT_2', portName: 'P8' }),
    nic('enp2s0', { slot: 'Flex IO 1', portName: 'p0' }),
    nic('host7', { slot: 'SLOT 11', wwpn: '0x1000000000000007' }),
    nic('eth0', { name: 'enp3s0' }),
  ], { cards: [{ bdf: '0000:77:00.0', slot: 'SLOT 4', model: 'X520' }] })
  const before = structuredClone(device)
  const { bays, calls } = draw(device)
  assert.deepEqual(calls.map(c => [c.label, c.bay]), [['P8', 'SLOT 2'], ['p0', 'OCP 1'], ['host7', 'SLOT 11'], ['enp3s0', '待定位']])
  assert.equal(bays.find(b => b['data-bay'] === 'SLOT 1')['data-known'], false)
  assert.match(bays.find(b => b['data-bay'] === 'SLOT 4').title, /X520.*0000:77:00\.0/)
  assert.deepEqual(device, before)
})

test('通用 Linux 按 PCI 设备归组，多功能同卡 dev_port 重号回退真实接口名', () => {
  const device = host('generic', [
    nic('pf0', { bdf: '0000:AF:00.0', devPort: 0, name: 'ens3f0' }),
    nic('pf1', { bdf: '0000:af:00.1', devPort: 0, name: 'ens3f1' }),
    nic('pf2', { bdf: '0001:af:00.0', portName: 'p2' }),
  ])
  const groups = hostPortGroups(device)
  assert.deepEqual(groups.map(g => [g.bay, g.ports.length, g.located]),
    [['PCI 0000:af:00', 2, false], ['PCI 0001:af:00', 1, false]])
  assert.deepEqual(draw(device).calls.map(c => c.label), ['ens3f0', 'ens3f1', 'p2'])
})

test('虚拟机只显示系统接口名，不把虚拟 PCI 信息画成真实插槽', () => {
  const device = host('auto', [nic('eth0', { slot: 'SLOT 1', devPort: 0, name: 'ens18' })],
    { system: { product: '2288H V6', virtual: true } })
  assert.equal(hostProfile(device).id, 'virtual')
  assert.deepEqual(hostProfile(device).slots, [])
  const { bays, calls } = draw(device)
  assert.equal(bays.length, 1)
  assert.equal(calls[0].label, 'ens18')
  assert.equal(calls[0].bay, '虚拟网口')
})

test('老设备按端口 ID 继承手工分卡，位置优先手工修正再采集，空槽仍保留', () => {
  const ports = [
    nic('first', { name: 'renamed0', bdf: '0000:0a:00.0', driver: 'ixgbe' }),
    { id: 'id-second', name: 'eth10' },
    nic('seen', { slot: 'SLOT 3', model: 'X710' }),
    nic('adjusted', { slot: 'SLOT 4' }, { slot: 'SLOT 5' }),
    nic('new', { slot: 'SLOT 8' }),
  ]
  for (const model of ['generic', '2288H-V5']) {
    const device = { ...host(model, ports, { cards: [] }), slots: [
      { name: 'Slot 02', type: '手工 X520', portIds: ports.slice(0, 2).map(p => p.id) },
      { name: 'SLOT 1', type: '手工 X540', portIds: ports.slice(2, 4).map(p => p.id) },
      { name: 'SLOT 8', type: '', portIds: [] },
      { name: '自定义插槽', type: '', portIds: [] },
    ] }
    const before = structuredClone(device)
    const saved = hostPortGroups(device).find(g => g.bay === 'SLOT 2')
    assert.deepEqual(saved.ports, ports.slice(0, 2))
    assert.equal(saved.manualType, '手工 X520')
    const { bays, calls } = draw(device)
    const title = name => bays.find(b => b['data-bay'] === name).title
    assert.match(title('SLOT 2'), /手工 X520/)
    assert.match(title('SLOT 3'), /X710/)
    assert.match(title('SLOT 5'), /手工 X540/)
    assert.match(title('自定义插槽'), /手工空槽/)
    assert.doesNotMatch(title('SLOT 8'), /手工空槽/)
    assert.equal(calls.find(c => c.port === ports[2]).bay, 'SLOT 3')
    assert.equal(calls.find(c => c.port === ports[3]).bay, 'SLOT 5')
    assert.deepEqual(device, before)
  }
})
