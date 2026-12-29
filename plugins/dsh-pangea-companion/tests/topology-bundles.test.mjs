import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBundles } from '../src/topology-bundles.js'
import { assessWires, endpointIndex } from '../src/topology-evidence.js'
import { mergeSwitch } from '../src/switch-discovery.js'

const point = (id, link = 'up') => ({ id, name: id, link })
const device = (kind, id, ...ports) => ({ kind, id, name: id, ports })
const wire = (a, p, b, q) => ({ a: { deviceId: a, portId: p }, b: { deviceId: b, portId: q } })
const reverse = ({ a, b }) => ({ a: b, b: a })

test('同设备对按控制器分束，板载口与插卡可同组，H/L 归属有冲突时不猜控，也不推导跨交换机路径', () => {
  const array = {
    ...device('array', 'disk', point('A.IOM1.P0'), point('A.GE.P0'), point('B.GE.P0'),
      { ...point('x'), observed: { slotPort: 'C3-0' } }, point('B.IOM2.P1')),
    slots: [{ name: 'A.IOM1', portIds: ['A.IOM1.P0'] }, { name: 'B.IOM2', portIds: ['B.IOM2.P1'] },
      { name: 'IOM.H2', portIds: ['x'], observed: { controller: 'A' } }],
  }
  const devices = [array, device('switch', 's', ...['0', '1', '2', '3', '4'].map(p => point(p))),
    device('host', 'h', point('nic'), point('direct'))]
  const links = [wire('s', '0', 'h', 'nic'), wire('disk', 'A.IOM1.P0', 's', '1'),
    wire('s', '2', 'disk', 'B.GE.P0'), wire('s', '3', 'disk', 'A.GE.P0'), wire('disk', 'x', 's', '4'),
    wire('disk', 'B.IOM2.P1', 'h', 'direct')]
  const before = structuredClone({ devices, links })
  const { groups, missing } = buildBundles(devices, links)
  assert.deepEqual(missing, [])
  assert.deepEqual(groups.map(g => [g.from.id, g.to.id, g.toController, g.lines.map(l => l.index)]), [
    ['h', 's', '', [0]], ['h', 'disk', 'B', [5]], ['s', 'disk', '', [4]],
    ['s', 'disk', 'A', [1, 3]], ['s', 'disk', 'B', [2]],
  ])
  assert.equal(new Set(groups.map(g => g.key)).size, groups.length)
  assert.deepEqual({ devices, links }, before)
  assert.doesNotThrow(() => JSON.stringify(groups))
})

test('端口灯独立，双端 DOWN 与接线差异并存时按线去重，实测对端只保留证据', () => {
  const devices = [device('host', 'h', point('1', 'down'), point('2'), point('3', 'down'), point('4', 'unknown')),
    device('switch', 's', point('1'), point('2'), point('3', 'down'), point('4'), point('alt')),
    device('switch', 'spare', point('5'))]
  const links = ['1', '2', '3', '4'].map(id => wire('s', id, 'h', id))
  const states = assessWires(links, endpointIndex(devices), [
    { ...wire('h', '1', 's', 'alt'), status: 'matched', evidence: 'LLDP-1' },
    { ...wire('h', '2', 'spare', '5'), status: 'matched', evidence: 'LLDP-2' },
  ])
  const { groups } = buildBundles(devices, links, states.toReversed())
  assert.equal(groups.length, 1)
  const [{ lines, to, down, abnormal }] = groups
  assert.equal(to.id, 's')
  assert.equal(down, 2)
  assert.equal(abnormal, 3)
  assert.deepEqual(lines.map(l => [l.left.link, l.right.link, l.down, l.abnormal]), [
    ['down', 'up', true, true], ['up', 'up', false, true], ['down', 'down', true, true], ['unknown', 'up', false, false],
  ])
  lines.forEach((line, i) => assert.equal(line.status, states[i]))
  assert.equal(lines[0].status.physicalConflict, true)
  assert.equal(lines[0].status.actual.port.id, 'alt')
  assert.equal(lines[1].right.device.id, 's')
  assert.equal(lines[1].status.actual.device.id, 'spare')
  assert.equal(lines[1].status.evidence, 'LLDP-2')
})

test('缺设备、缺口、卡件规格补位独立报告，不能借用同名端口或产生伪线束', () => {
  const collectedAt = '2026-12-28T02:30:00Z'
  const array = { ...device('array', 'disk', { ...point('real'), name: 'A.IOM1.P0',
    observed: { collectedAt, slotPort: 'A1-0', linkStatus: 'LINK_UP' } }),
    discovery: { collectedAt }, slots: [{ name: 'A.IOM1', portIds: ['real'],
      observed: { controller: 'A', boardId: 1, collectedAt, portCount: 4 } }] }
  const links = [wire('h', '0', 'disk', 'A.IOM1.P0'), wire('h', '1', 'disk', ':position:A.IOM1.P1'),
    wire('gone', '1', 'h', '2'), wire('h', '3', 'disk', 'real')]
  const devices = [device('host', 'h', ...['0', '1', '2', '3'].map(p => point(p))), array]
  const states = assessWires(links, endpointIndex(devices), [])
  const { groups, missing } = buildBundles(devices, links, states)
  assert.deepEqual(missing, [0, 1, 2])
  assert.ok(missing.every(i => states[i].missing))
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].lines.map(l => [l.index, l.status.number]), [[3, '04']])
  assert.deepEqual(buildBundles([], []), { groups: [], missing: [] })
})

test('两台交换机的同聚合组物理口逐根保留，堆叠、拆分、重新采集和反向登记不改变身份', () => {
  let id = 0
  const collect = (sw, collectedAt, names) => mergeSwitch(sw, {
    collectedAt, ports: names.map(name => ({ name, link: 'up', trunk: 'Eth-Trunk1', vlan: { pvid: 7 } })),
  }, { id: sw.id, ip: '192.0.2.7' }, () => sw.id + '-' + ++id).device
  const names = ['25GE1/0/1:1', '25GE1/0/1:2', '25GE2/0/1']
  const first = ['s2', 's1'].map(id => collect(device('switch', id), 'T1', [...names]))
  const links = first[0].ports.map((p, i) => wire('s2', p.id, 's1', first[1].ports[i].id))
  const [original] = buildBundles(first, links).groups
  const refreshed = first.toReversed().map(sw => collect(sw, 'T2', names.toReversed()))
  const [updated] = buildBundles(refreshed, links.map(reverse)).groups
  assert.equal(original.from.id, 's1')
  assert.equal(updated.key, original.key)
  assert.equal(new Set(updated.lines.map(l => l.key)).size, 3)
  assert.deepEqual(updated.lines.map(l => l.key), original.lines.map(l => l.key))
  assert.deepEqual(updated.lines.map(l => l.left.port.name), names)
  assert.ok(updated.lines.every(l => l.left.port.switchObserved.trunk === 'Eth-Trunk1'))
})
