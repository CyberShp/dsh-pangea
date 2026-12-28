import test from 'node:test'
import assert from 'node:assert/strict'
import { findSwitchPeers } from '../src/switch-peers.js'
import { mergeSwitch } from '../src/switch-discovery.js'
import { attachSwitchEvidence, attachSwitchLocal, switchInterfaces } from '../src/execution/switch-output.js'

const now = '2026-12-26T08:05:00.000Z'
const first = '02:aa:bb:cc:00:11', second = '02:aa:bb:cc:00:22', storage = '02:aa:bb:cc:00:33'
const hostPort = (id, name, permanentMac) => ({
  id, name, link: 'up', hostObserved: { name, kind: 'physical', permanentMac, link: 'up', collectedAt: now },
})
const host = {
  kind: 'host', id: 'h', name: '主机 1', address: '192.0.2.10',
  hostDiscovery: { collectedAt: now, system: { hostname: 'lab-host' } },
  ports: [hostPort('x', 'ens2f0', first), hostPort('y', 'ens2f1', second)],
}
const array = {
  kind: 'array', id: 'a', name: '阵列 1', address: '192.0.2.20', discovery: { collectedAt: now },
  ports: [{ id: 'z', name: 'A.IOM0.P3', link: 'up',
    observed: { mac: storage, slotPort: 'A0-3', portId: '0x0', linkStatus: 'LINK_UP', collectedAt: now } }],
}
const via = (portId, systemName = '', extra = {}) => ({ neighbors: [{ portId, systemName, ...extra }] })
const learned = (...macs) => ({ macs })
const switchOf = (...readings) => ({
  id: 's', kind: 'switch', name: '接入交换机', switchDiscovery: { collectedAt: now },
  ports: readings.map((reading, i) => ({
    id: 'j' + i, name: 'GE1/0/' + i, link: 'up', switchObserved: { collectedAt: now, link: 'up', ...reading },
  })),
})
const run = (reading, devices = [host, array]) => findSwitchPeers([switchOf(reading), ...devices])[0]
const id = (deviceId, portId) => ({ deviceId, portId })

test('LLDP 用主机名和网口名、阵列槽位、唯一端口 MAC 定位实际插口，原数据不变', () => {
  const devices = [host, switchOf(via('ens2f0', 'LAB-HOST'), via('02aa-bbcc-0022'), via('A0-3', '阵列 1')), array]
  const before = structuredClone(devices)
  const rows = findSwitchPeers(devices)
  assert.deepEqual(rows.map(row => [row.a, row.b, row.status]), [
    [id('s', 'j0'), id('h', 'x'), 'matched'], [id('s', 'j1'), id('h', 'y'), 'matched'],
    [id('s', 'j2'), id('a', 'z'), 'matched'],
  ])
  assert.ok(rows.every(r => r.reason && r.evidence.includes('LLDP')))
  assert.deepEqual(devices, before)
  assert.equal(run(via('A.IOM0.P3', '192.0.2.20')).status, 'matched')
  assert.equal(run(via('02AA.BBCC.0033')).status, 'matched')
  assert.equal(run(via('0x0', '阵列 1')).status, 'unresolved')
})

test('阵列本次状态缺失或无法识别时，即使缓存灯为 up，交换机 LLDP 也只能列为候选', () => {
  for (const status of [undefined, '', 'NEGOTIATING', 'UP']) {
    const d = structuredClone(array)
    d.ports[0].observed.linkStatus = status
    assert.equal(run(via(storage), [d]).status, 'candidate')
  }
})

test('机箱 MAC 只能判设备，不以系统名、单个接口名、序号或相似名称推断物理口', () => {
  const probe = portId => via(portId, '', { chassisId: first })
  assert.deepEqual(run(probe('ens2f1')).b, id('h', 'y'))
  for (const reading of [probe(''), via('', 'lab-host'), via('ens2f0'), via('ens2f', 'lab-host'),
    via('ens2f0', 'lab-host.other'), via('P3', '阵列 1'), via('3', '阵列 1')]) {
    assert.equal(run(reading).status, 'unresolved')
    assert.equal(run(reading).b, undefined)
  }
  assert.equal(run(via('ens2f0', '阵列 1', { chassisId: first })).status, 'conflict')
  assert.equal(run(via(storage, 'lab-host')).status, 'conflict')
  assert.equal(run(via('ens2f0', 'lab-host', { portDescription: 'ens2f1' })).status, 'conflict')
})

test('手动补录的 MAC 可识别，LLDP 端口别名仍需绑定设备，端口描述仅提示', () => {
  const manual = [{ kind: 'array', name: '手工阵列', id: 'a', ports: [
    { id: 'z', name: 'A.IOM0.P0', peerMac: storage, peerPortId: 'controllerA-p0' },
  ] }]
  assert.equal(run(via(storage), manual).status, 'matched')
  assert.equal(run(via('controllerA-p0', '手工阵列'), manual).status, 'matched')
  assert.equal(run(via('controllerA-p0'), manual).status, 'unresolved')
  const numbered = [{ ...manual[0], ports: [{ id: 'z', name: 'A.IOM0.P0', peerPortId: '02AA-BBCC-0033' }] }]
  assert.equal(run(via(storage, '手工阵列'), numbered).status, 'matched')
  assert.equal(run(via(storage), numbered).status, 'unresolved')
  const hint = run(via('0', '手工阵列', { portDescription: 'controllerA-p0' }), manual)
  assert.equal(hint.status, 'candidate')
  assert.deepEqual(hint.b, id('a', 'z'))
  assert.equal(run(via(storage), [host]).status, 'unresolved')
})

test('手工别名未覆盖新的 Linux 网卡名，未采到、采集失败和 Down 不能自动认线', () => {
  const changed = structuredClone(host)
  changed.ports[0].hostObserved.name = 'renamed'
  assert.equal(run(via('ens2f0', 'lab-host'), [changed]).status, 'unresolved')
  assert.equal(run(via('renamed', 'lab-host'), [changed]).status, 'matched')
  changed.ports[0].peerMac = first
  changed.ports[0].hostObserved.collectedAt = 'old'
  assert.equal(run(via(first), [changed]).status, 'unresolved')
  const previous = structuredClone(array)
  previous.ports[0].observed.collectedAt = 'old'
  assert.equal(run(via(storage), [previous]).status, 'unresolved')
  const sw = switchOf(via(first), via(second), via(storage))
  sw.ports[0].switchObserved.collectedAt = 'old'
  sw.ports[1].switchObserved.link = 'down'
  sw.ports[2].switchObserved.link = 'unknown'
  assert.deepEqual(findSwitchPeers([host, array, sw]).map(r => r.status), ['candidate'])
  sw.switchDiscovery.failedAt = now
  assert.deepEqual(findSwitchPeers([host, array, sw]), [])
  changed.ports[1].hostObserved.link = 'down'
  assert.equal(run(via(second), [changed]).status, 'conflict')
})

test('唯一动态 MAC 或主机当前 MAC 只能给候选，共用、无效和多 MAC 不会擅自选口', () => {
  const result = run(learned(first, '02aa-bbcc-0011'))
  assert.equal(result.status, 'candidate')
  assert.deepEqual(result.b, id('h', 'x'))
  assert.doesNotMatch(result.evidence, /02:aa:/)
  assert.equal(run(learned(first, '02:aa:bb:cc:00:44')).status, 'unresolved')
  assert.equal(run(learned('ff:ff:ff:ff:ff:ff', '00:00:00:00:00:00')), undefined)
  const current = structuredClone(host)
  delete current.ports[0].hostObserved.permanentMac
  current.ports[0].hostObserved.currentMac = first
  assert.equal(run(via(first), [current]).status, 'candidate')
  assert.equal(run(learned(first), [current]).status, 'candidate')
  assert.equal(run(via('ens2f1', '', { chassisId: first }), [current]).status, 'candidate')
  current.ports[0].hostObserved.bond = 'bond0'
  assert.equal(run(via(first), [current]).status, 'unresolved')
  current.ports[0].hostObserved.currentMac = second
  assert.equal(run(via(second), [current]).status, 'unresolved')
  assert.equal(run(learned(second), [current]).status, 'unresolved')
})

test('bond、虚拟机、VLAN、FC、多邻居、交换机下游均不能从学习表猜出落口', () => {
  const bonded = structuredClone(host)
  bonded.ports[0].hostObserved.bond = 'bond0'
  bonded.ports[1].hostObserved.wwpn = '0x00000000000000ab'
  bonded.hostDiscovery.logical = [{ kind: 'vlan', name: 'bond0.10' }, { kind: 'bond', name: 'bond0' }]
  assert.equal(run(learned(first), [bonded]).status, 'unresolved')
  assert.equal(run(via('ens2f0', 'lab-host'), [bonded]).status, 'matched')
  for (const name of ['bond0', 'bond0.10', 'ens2f1']) {
    assert.equal(run(via(name, 'lab-host'), [bonded]).status, 'unresolved')
  }
  bonded.hostDiscovery.system.virtual = true
  assert.equal(run(via(first), [bonded]).status, 'unresolved')
  assert.equal(run({ neighbors: [...via(first).neighbors, ...via(second).neighbors], macs: [first] }).status, 'unresolved')
  assert.equal(run({ ...via('GE1/0/2', '接入交换机'), macs: [first] }).status, 'unresolved')
})

test('按稳定 ID 比对原接线的两端，已有连线不重复、冲突不覆盖', () => {
  const original = [{ a: id('h', 'x'), b: id('s', 'j0'), label: '路径 A' }]
  const before = structuredClone(original)
  const check = (...readings) => findSwitchPeers([switchOf(...readings), host, array], original).map(r => r.status)
  assert.deepEqual(check(via(first)), ['existing'])
  assert.deepEqual(check(via(second), via(first)), ['conflict', 'conflict'])
  assert.deepEqual(original, before)
})

test('跨交换机发现同一端口的 LLDP 或多个学习记录时不抢占，直接邻居优先于上联学习记录', () => {
  const other = { ...switchOf(via(first)), id: 't', name: '另一台' }
  const check = (...devices) => findSwitchPeers([host, ...devices]).map(r => r.status)
  assert.deepEqual(check(switchOf(via(first)), other), ['conflict', 'conflict'])
  assert.deepEqual(check(switchOf(learned(first)), other), ['conflict', 'matched'])
  assert.deepEqual(check(other, switchOf(learned(first))), ['matched', 'conflict'])
  assert.deepEqual(check(switchOf(learned(first), learned(first))), ['conflict', 'conflict'])
})

test('从 VRP 回显识别主机口和阵列候选，再采集只接受仍在本轮的邻居', () => {
  const ports = switchInterfaces('GE1/0/1 up up\nGE1/0/2 up up\nGE1/0/3 *down down')
  const lldp = [
    'GigabitEthernet1/0/1 has 1 neighbor(s):',
    'Neighbor index : 1', 'Chassis ID : 02aa-bbcc-0022',
    'Port ID : ens2f0', 'System name : lab-host',
  ].join('\n')
  const macs = '02aa-bbcc-0033 101/-/- GE1/0/2 dynamic'
  assert.deepEqual(attachSwitchEvidence(ports, lldp, macs), [])
  let n = 0
  const profile = { id: 's1', ip: '192.0.2.1' }
  const { device } = mergeSwitch(switchOf(), { ports, collectedAt: now }, profile, () => 'p' + ++n)
  const found = findSwitchPeers([device, host, array])
  assert.deepEqual(found.map(row => [row.a, row.b, row.status]), [
    [id('s', 'p1'), id('h', 'x'), 'matched'],
    [id('s', 'p2'), id('a', 'z'), 'candidate'],
  ])
  const refreshed = mergeSwitch(device, { ports: [ports[1]], collectedAt: '2026-12-26T09:00:00.000Z' }, profile)
  assert.deepEqual(findSwitchPeers([refreshed.device, host, array]), found.slice(1))
})

function accessSwitch(...readings) {
  const sw = switchOf(...readings)
  sw.switchDiscovery.local = { systemName: 'CE-01', chassisId: '02AA-BBCC-0055' }
  return sw
}

const receive = (b = id('h', 'x'), portId = 'GigabitEthernet1/0/0', extra = {}) => ({
  b, collectedAt: '2026-12-26T08:21:10.000Z',
  neighbor: { chassisId: '02:aa:bb:cc:00:55', systemName: 'ce-01', portId, ...extra },
})
const reverse = (sw, received = [receive()], links = []) => findSwitchPeers([host, array, sw], links, received)

test('反向邻居记录分别按交换机接口全名和本地 Port ID 定位', () => {
  const sw = accessSwitch({}, { localPortId: '123' })
  const received = [receive(), receive(id('a', 'z'), '123', { systemName: '' })]
  const before = structuredClone(received)
  const result = reverse(sw, received)
  assert.deepEqual(result.map(row => [row.a, row.b, row.status]), [
    [id('s', 'j0'), id('h', 'x'), 'matched'], [id('s', 'j1'), id('a', 'z'), 'matched'],
  ])
  assert.ok(result.every(row => row.evidence.includes('主机 LLDP 缓存')))
  assert.deepEqual(received, before)
  assert.deepEqual(reverse(sw, [receive(undefined, '0')]), [])
  assert.deepEqual(reverse(sw, [receive(undefined, 'GE2/0/0')]), [])
  assert.deepEqual(reverse(sw, [receive(undefined, '', { portDescription: 'GE1/0/0' })]), [])
  assert.equal(reverse(sw, [receive(undefined, 'GE1/0/0', { chassisId: '' })])[0].status, 'matched')
})

test('手动名称和未知 Link 仅候选，拒绝与实际 Chassis ID 或系统名矛盾的反向记录', () => {
  const sw = accessSwitch({})
  assert.equal(reverse(sw, [receive(undefined, undefined, { chassisId: first })])[0].status, 'conflict')
  assert.equal(reverse(sw, [receive(undefined, undefined, { systemName: 'ce-02' })])[0].status, 'conflict')
  const manual = { id: 'm', kind: 'switch', name: 'CE-01', ports: [{ id: 'p', name: 'GE1/0/0', link: 'up' }] }
  assert.equal(reverse(manual)[0].status, 'candidate')
  assert.equal(reverse({ ...manual, name: 'CE-02' }).length, 0)
  sw.ports[0].switchObserved.link = 'unknown'
  assert.equal(reverse(sw)[0].status, 'candidate')
  sw.ports[0].switchObserved.link = 'down'
  assert.equal(reverse(sw)[0].status, 'conflict')
})

test('反向识别忽略本次遗漏、失败或已移除的物理口，防止旧观测绑定到新设备', () => {
  const sw = accessSwitch({})
  const stale = structuredClone(host)
  stale.ports[0].hostObserved.collectedAt = 'old'
  assert.deepEqual(findSwitchPeers([stale, sw], [], [receive()]), [])
  assert.deepEqual(findSwitchPeers([sw, array], [], [receive()]), [])
  assert.deepEqual(reverse(sw, [receive(id('h', 'bond0'))]), [])
  assert.deepEqual(reverse(sw, [receive(id('s', 'j0'))]), [])
  sw.ports[0].switchObserved.collectedAt = 'old'
  assert.deepEqual(reverse(sw), [])
  sw.ports[0].switchObserved.collectedAt = now
  sw.switchDiscovery.failedAt = now
  assert.deepEqual(reverse(sw), [])
})

test('唯一反向 LLDP 优先于动态 MAC，双向一致只给一条，冲突不自动接', () => {
  const weak = accessSwitch(learned(second), learned(first))
  const found = reverse(weak)
  assert.deepEqual(found.map(row => [row.a, row.b, row.status]), [
    [id('s', 'j0'), id('h', 'x'), 'matched'], [id('s', 'j1'), id('h', 'x'), 'conflict'],
  ])
  const same = reverse(accessSwitch(via(first)))
  assert.equal(same.length, 1)
  assert.equal(same[0].status, 'matched')
  assert.match(same[0].evidence, /双向/)
  assert.equal(reverse(accessSwitch(via(second)))[0].status, 'conflict')
  assert.equal(reverse(accessSwitch(via(first)), [receive(undefined, 'GE1/0/9')])[0].status, 'conflict')
  assert.equal(reverse(accessSwitch(learned(first)), [receive(undefined, 'GE1/0/9')])[0].status, 'conflict')
  assert.deepEqual(reverse(accessSwitch({}, via(first))).map(row => row.status), ['conflict', 'conflict'])
})

test('同一接收口的重复记录去重，反向一对多、多对一和既有占用均不可自动接线', () => {
  const sw = accessSwitch({}, {})
  assert.deepEqual(reverse(sw, [receive(), receive()]), reverse(sw))
  const onePort = reverse(sw, [receive(), receive(id('a', 'z'))])
  assert.equal(onePort.length, 1)
  assert.equal(onePort[0].status, 'conflict')
  const twoPorts = reverse(sw, [receive(), receive(undefined, 'GE1/0/1')])
  assert.deepEqual(twoPorts.map(r => r.status), ['conflict', 'conflict'])
  assert.equal(reverse(sw, [receive()], [{ a: id('h', 'x'), b: id('s', 'j0') }])[0].status, 'existing')
  assert.equal(reverse(sw, [receive()], [{ a: id('s', 'j1'), b: id('h', 'x') }])[0].status, 'conflict')
  sw.ports[1].switchObserved.localPortId = 'GE1/0/0'
  assert.deepEqual(reverse(sw).map(row => row.status), ['conflict', 'conflict'])
})

test('VRP 本机 LLDP 实际通告的 Port ID 与接口名不同时，仍能按终端报文定位', () => {
  const ports = switchInterfaces('XGE1/0/1 up up\nXGE1/0/2 up up')
  const local = attachSwitchLocal(ports, [
    'Chassis ID : 02aa-bbcc-0055', 'System Name : CE-01',
    'Interface 10GE1/0/1:', 'Port ID : 711',
    'Interface 10GE1/0/2:', 'Port ID : 712',
  ].join('\n'))
  let i = 0
  const { device } = mergeSwitch(switchOf(), { ports, local, collectedAt: now }, { id: 's1', ip: '192.0.2.1' }, () => 'p' + ++i)
  const result = reverse(device, [receive(undefined, '712')])
  assert.equal(result.length, 1)
  assert.equal(result[0].status, 'matched')
  assert.deepEqual(result[0].a, id('s', 'p2'))
})
