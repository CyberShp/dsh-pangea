import test from 'node:test'
import assert from 'node:assert/strict'
import { doradoDevice, doradoSetCard } from '../src/dorado-catalog.js'
import { mergeDorado, placeDoradoGroup, scanDorado } from '../src/dorado-discovery.js'
import { parseController, parseBoards, parsePorts } from '../src/execution/dorado-output.js'
import { verificationNetworks } from '../src/execution/verification-networks.js'

const profiles = [{ id: 'x', ip: '192.0.2.21' }, { id: 'y', ip: '192.0.2.22' }]
const base = (model = '5000-v6-nvme') => ({ ...doradoDevice(model), name: 'Dorado', id: 'd', kind: 'array', address: '' })
const stamp = '2026-12-26T07:30:00.000Z'
const newer = '2026-12-26T07:35:00.000Z'
const report = (n, model, lines) => ({
  controller: parseController('Slot ID is ' + n),
  boards: model ? parseBoards('No052 BoardID: 0\nNo052 Model: ' + model + '\nNo052 RunningState: RUNNING') : null,
  ports: lines ? parsePorts('portid slot-port link_status\n' + lines) : null,
})
const result = (...reports) => ({ collectedAt: stamp, reports, warnings: [] })
const port = (device, name) => device.ports.find(item => item.name === name)
const slot = (device, name) => device.slots.find(item => item.name === name)

test('双控同号 BoardID 0 分开落位，按端口实际序号映射，本控 Link 优先且只保留连接引用', () => {
  const fixture = result(report(0, '25G TOE', '1 A0-0 LINK_UP\n2 B0-3 LINK_DOWN\n3 B0-1 LINK_UP'),
    report(1, '25G RoCE', '2 B0-3 LINK_UP\n3 B0-1 LINK_UP'))
  const d = doradoSetCard(base(), 'A.IOM0', '25g-eth')
  const before = structuredClone(d)
  const { device, warnings } = mergeDorado(d, fixture, profiles.map(p => ({ ...p, password: 'unused' })))
  assert.deepEqual(d, before)
  assert.equal(device.address, profiles[0].ip)
  assert.deepEqual(device.discovery.profiles, profiles)
  assert.equal(slot(device, 'A.IOM0').type, '25G TOE')
  assert.equal(slot(device, 'B.IOM0').type, '25G RoCE')
  assert.equal(port(device, 'A.IOM0.P0').id, d.ports[0].id)
  assert.equal(port(device, 'B.IOM0.P0'), undefined)
  assert.equal(port(device, 'B.IOM0.P3').link, 'up')
  assert.deepEqual(slot(device, 'B.IOM0').portIds, ['B.IOM0.P1', 'B.IOM0.P3'].map(name => port(device, name).id))
  assert.match(warnings.join(''), /B0-3.*本控/)
})

test('多个非本控返回同位置冲突时保留未确认，未知槽位不冒充板载口，H/L 确认一次后可重采', () => {
  const fixture = result(report(0, 'ETH', '1 C2-1 LINK_UP\n2 B9-0 LINK_UP'), report(1, '', '1 C2-1 LINK_DOWN'))
  const { device, warnings } = mergeDorado(base(), fixture, profiles)
  assert.equal(device.ports.length, 0)
  assert.match(warnings.join(''), /C2-1/)
  assert.deepEqual(device.discovery.unplaced.map(g => g.source), ['B9'])
  assert.throws(() => placeDoradoGroup(device, 'B9', 'A.IOM1'), /H\/L/)
  const matrix = mergeDorado(base('18000-v6'), result(report(3, 'UnknownModel', '0x000a D0-7 LINK_UP')), profiles).device
  assert.equal(matrix.ports.length, 0)
  assert.equal(matrix.discovery.unplaced[0].source, 'D0')
  const placed = placeDoradoGroup(matrix, 'D0', 'IOM.H2')
  const rescanned = mergeDorado(placed, { collectedAt: newer, reports: [report(3, 'ETH', '0x0044 D0-7 LINK_DOWN')] }, profiles).device
  assert.equal(rescanned.discovery.unplaced.length, 0)
  assert.equal(port(rescanned, 'IOM.H2.P7').id, placed.ports[0].id)
  assert.equal(rescanned.ports[0].link, 'down')
  assert.equal(rescanned.ports[0].observed.portId, '0x0044')
})

test('已接线的设备重采后核验接线携带当前 PortId 与 Link，未响应的端口不再上报历史实测值', () => {
  const d = mergeDorado(base(), result(report(1, '25G RoCE', '0x3344 B0-0 LINK_UP')), profiles).device
  const host = { id: 'h', kind: 'host', name: '测试机', ports: [{ id: 'eth0', name: 'eth0', link: 'unknown' }] }
  const networks = [{ name: '交换网络', id: 'wired', deviceIds: ['h', 'd'], links: [
    { a: { deviceId: 'h', portId: 'eth0' }, b: { deviceId: 'd', portId: d.ports[0].id } },
  ] }]
  const end = device => verificationNetworks({ revision: 1, devices: [host, device], networks }, [])[0].links[0].b
  assert.deepEqual(end(d), { role: 'array', device: 'Dorado', device_model: d.model, card_model: '25G RoCE',
    port: 'B.IOM0.P0', slot_port: 'B0-0', port_id: '0x3344', link_status: 'LINK_UP', collected_at: stamp })
  const partial = mergeDorado(d, { reports: [report(0, 'ETH', null)], collectedAt: newer }, profiles).device
  assert.equal(end(partial).port, 'B.IOM0.P0')
  assert.equal(end(partial).port_id, undefined)
  assert.equal(end(partial).card_model, undefined)
  assert.equal(partial.ports[0].link, 'unknown')
})

test('未选配置、管理地址不匹配均不发 SSH 请求', () => {
  const request = () => assert.fail('不应发起采集')
  assert.throws(() => scanDorado(request, base(), []), /请选择/)
  assert.throws(() => scanDorado(request, { ...base(), address: '192.0.2.90' }, profiles), /管理地址/)
})
