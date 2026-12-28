import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { mergeHost } from '../src/host-discovery.js'
import { inventoryChanges, copyNetwork, wiringImage } from '../src/network-review.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { verificationNetworks } from '../src/execution/verification-networks.js'
import { verificationWiring } from '../src/verification-networks-view.js'

const profiles = [{ id: 'b', ip: '192.0.2.2' }, { id: 'a', ip: '192.0.2.1' }]
const array = { id: 'd', name: '阵列 & 机柜', address: '', kind: 'array', ...doradoDevice('5000-v6-nvme') }
const host = { id: 'h', name: '测试机', address: '', kind: 'host', ports: [{ id: 'e', name: 'ens2f0', link: 'unknown' }] }
const report = (controller, type, status) => ({
  controller, profileId: controller.toLowerCase(), boards: [{ boardId: 0, model: type }],
  ports: [{ portId: '0x10', slotPort: controller + '0-0', controller, boardId: 0, linkStatus: status }],
})
const first = '2026-12-26T00:00:00.000Z'
const later = '2026-12-26T00:10:00.000Z'
const device = mergeDorado(array, { collectedAt: first,
  reports: ['A', 'B'].map(ctrl => report(ctrl, '25G', 'LINK_UP')) }, profiles).device
const wire = { a: { deviceId: 'h', portId: 'e' }, b: { deviceId: 'd', portId: device.ports[0].id },
  label: 'NVMe/TCP', note: '业务路径 <A>' }
test('接线图导出按两端状态绘制线色和线号，采集失效不会保留绿色', () => {
  const sw = { id: 'sw', name: '交换机', kind: 'switch', ports: [{ id: '1', name: 'GE1', link: 'up' }] }
  const links = [{ a: { deviceId: 'sw', portId: '1' }, b: wire.b }]
  const render = () => wiringImage('示例', [sw, device], links)
  assert.match(render(), /01 号线 · 双端 Up/)
  assert.match(render(), /stroke="#128153"/)
  const previous = device.discovery.collectedAt
  const stale = { ...device, discovery: { ...device.discovery, collectedAt: previous + '-new' } }
  const pending = wiringImage('示例', [sw, stale], links)
  assert.match(pending, /01 号线 · 待确认/)
  assert.match(pending, /stroke="#e1a600"/)
  sw.ports[0].link = 'down'
  assert.match(render(), /01 号线 · 存在 Down/)
  assert.match(render(), /stroke="#cf3832"/)
})

const plan = { id: 'plan', name: '测试', links: [wire], deviceIds: ['h', 'd'] }

test('空口别名变化不会制造链路变更，保存重开、接线导出和核验选线保留空口与原线号', async t => {
  const refresh = (d, collectedAt, status) => mergeDorado(d, { collectedAt,
    reports: ['A', 'B'].map(ctrl => report(ctrl, '25G', status)) }, profiles).device
  const old = refresh(device, later, 'EMPTY_PORT')
  assert.equal(inventoryChanges(device, old).find(r => r.field === '链路').after, '空口')
  const current = refresh(old, '2026-12-26T00:20:00.000Z', '空口')
  assert.deepEqual(inventoryChanges(old, current), [])
  const root = await mkdtemp(path.join(tmpdir(), 'wire-empty-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = path.join(root, 'wiring.json')
  await new ManualTopologyStore(file).save({ revision: 0, devices: [host, current], networks: [plan] })
  const saved = await new ManualTopologyStore(file).read()
  assert.deepEqual(saved.networks[0].links, [wire])
  const svg = wiringImage(plan.name, saved.devices, saved.networks[0].links)
  assert.match(svg, /采集 · 空口/)
  assert.match(svg, /01 号线 · 待确认/)
  const [choice] = verificationNetworks(saved, profiles.map(p => ({ id: p.id, array: { ip: p.ip } })))
  const h = (tag, props, ...children) => children.flat(Infinity).join(' ')
  assert.match(verificationWiring(h, choice), /采集 空口/)
})

test('双控返回顺序与选择顺序不同，保存后仍可按实际登录控核验，接线备注随组网传递', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'inventory-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new ManualTopologyStore(path.join(root, 'wiring.json'))
  await store.save({ revision: 0, devices: [host, device], networks: [plan] })
  const saved = await store.read()
  assert.deepEqual(saved.networks[0], plan)
  assert.deepEqual(saved.devices[1].discovery.profiles.map(p => p.controller), ['B', 'A'])
  const choices = verificationNetworks(saved, profiles.map(p => ({ id: p.id, array: { ip: p.ip } })))[0]
  assert.deepEqual(choices.targets.array.map(p => p.login_controller), ['B', 'A'])
  assert.equal(choices.links[0].label, wire.label)
  assert.equal(choices.links[0].note, wire.note)
})

test('只对比相邻采集，遗漏回显、链路关闭、换卡分别展示，网络不变时没有变化项', () => {
  const refreshed = mergeDorado(device, { collectedAt: later, reports: [report('B', '100G', 'LINK_DOWN')] }, profiles).device
  const diff = inventoryChanges(device, refreshed)
  assert.ok(diff.some(row => row.name === 'B.IOM0' && row.before === '25G' && row.after === '100G'))
  assert.ok(diff.some(row => row.name === 'B.IOM0.P0' && row.before === 'UP' && row.after === 'DOWN'))
  assert.ok(diff.some(row => row.name === 'A.IOM0.P0' && row.after === '未采到'))
  assert.deepEqual(inventoryChanges(array, device), [])
  const next = mergeDorado(refreshed, { collectedAt: '2026-12-26T00:20:00.000Z', reports: [report('B', '100G', 'LINK_DOWN')] }, profiles).device
  assert.deepEqual(inventoryChanges(refreshed, next), [])
})

test('主机物理网口、bond 和 VLAN 变更以设备和接口定位，忽略 IP 顺序', () => {
  const apply = (base, at, bond, rate, ips) => mergeHost(base, {
    collectedAt: at, interfaces: [{ name: 'ens2f0', kind: 'physical', speedMbps: rate, link: 'up', bond, ips },
      { name: bond, kind: 'bond', link: 'up', ips: [] }, { name: 'vlan9', kind: 'vlan', link: 'up', vlan: '9', parent: bond, ips: [] }],
  }, profiles[0]).device
  const ips = ['192.0.2.9', '192.0.2.10']
  const old = apply(host, first, 'bond0', 25000, ips)
  const rows = inventoryChanges(old, apply(old, later, 'bond1', 100000, [...ips].reverse()))
  assert.deepEqual(rows.filter(row => row.portId === 'e').map(row => row.field), ['速率', 'bond'])
  assert.ok(rows.some(row => row.name === 'vlan9' && row.after === 'bond1'))
})

test('另存草稿独立于原图，导出保留标签及转义后的两端名称，不包含登录信息', () => {
  const copy = copyNetwork(plan, [plan, { name: '测试 · 副本' }])
  assert.equal(copy.name, '测试 · 副本 2')
  assert.equal(copy.id, '')
  copy.links[0].note = '改接'
  assert.equal(plan.links[0].note, '业务路径 <A>')
  const svg = wiringImage('组网 <一>', [host, device], plan.links)
  assert.match(svg, /NVMe\/TCP/)
  assert.match(svg, /业务路径 &lt;A&gt;/)
  assert.match(svg, /阵列 &amp; 机柜/)
  assert.match(svg, /A\.IOM0\.P0/)
  assert.doesNotMatch(svg, /192\.0\.2|<A>/)
})
