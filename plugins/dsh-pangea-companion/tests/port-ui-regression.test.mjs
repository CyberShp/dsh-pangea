import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeHost } from '../src/host-discovery.js'
import { createManualBoard } from '../src/manual-board.js'
import { createManualDevices } from '../src/manual-devices.js'
import { inventoryChanges } from '../src/network-review.js'
import { assessWires, endpointIndex } from '../src/topology-evidence.js'
import { createTopologyStudio } from '../src/topology-studio.js'

const first = '2026-12-28T01:00:00Z'
const later = '2026-12-28T01:05:00Z'

async function mount(t) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS || process.env.CI) throw error
    t.skip('React DOM test dependencies not installed')
    return
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.close() })
  const find = selector => document.querySelector(selector)
  const click = selector => React.act(async () => find(selector).click())
  const render = (factory, props) => React.act(async () => root.render(React.createElement(factory(React), props)))
  return { render, find, click }
}

test('网卡互换名称后，线端、主机面板、接线提示和设备清单沿用当前接口名，线缆 ID 不变', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find, click } = ui
  const host = { kind: 'host', id: 'h', name: '主机', model: 'generic', ports: [] }
  const profile = { id: 'host', ip: '192.0.2.2' }
  const interfaces = [0, 1].map(i => ({ kind: 'physical', name: 'eth' + i, link: 'up', ips: [],
    slot: 'SLOT 1', portName: 'P' + i, permanentMac: '02:11:22:33:44:5' + i }))
  const old = mergeHost(host, { collectedAt: first, interfaces }, profile).device
  const { device } = mergeHost(old, { collectedAt: later,
    interfaces: interfaces.map((row, i) => ({ ...row, name: 'eth' + (1 - i) })).reverse() }, profile)
  const devices = [device, { id: 'a', name: '阵列', kind: 'array', ports: [{ id: 'p', name: 'p', link: 'up' }] }]
  const portId = old.ports[0].id
  const links = [{ a: { deviceId: 'h', portId }, b: { deviceId: 'a', portId: 'p' } }]
  const endpoints = endpointIndex(devices)
  const statuses = assessWires(links, endpoints, [])
  await render(createTopologyStudio, { devices, links, endpoints, statuses, changes: [], renderLocate: () => null })
  assert.equal(find('[data-tm-port="h/' + portId + '"] b').textContent, 'eth1')
  await click('[data-tm-device="h"] .tm-face')
  assert.deepEqual([...document.querySelectorAll('.ts-ports b')].map(n => n.textContent), ['eth1', 'eth0'])
  assert.match(find('.ts-ports button').textContent, /eth1.*#01/)
  await render(createManualBoard, { devices, links, visible: true })
  const jack = find('[data-port-id="' + portId + '"]')
  assert.match(jack.title, /SLOT 1.*eth1/)
  assert.doesNotMatch(jack.title, /eth0/)
  await render(createManualDevices, { devices })
  await click('[data-device-id="h"] [data-testid=mt-device-edit]')
  assert.equal(find('[aria-label="端口 1 名称"]').value, 'eth1')
  assert.equal(device.ports[0].name, 'eth0')
  assert.equal(device.ports[0].id, portId)
})

test('链路和 PortId 不变时单独报告阵列 VRF、网卡名和映射变化，漏采不判为配置被删', () => {
  const snapshot = (collectedAt, changes = {}) => ({
    id: 'a', kind: 'array', discovery: { collectedAt, controllers: ['A'] },
    ports: [{ id: 'p', name: 'A.IOM1.P0', link: 'up', observed: {
      slotPort: 'A1-0', collectedAt, portId: '0x100', linkStatus: 'LINK_UP',
      nic: 'eth0', nicMapping: 'explicit', vrf: 'vrf0', ...changes } }],
  })
  const diff = patch => inventoryChanges(snapshot(first), snapshot(later, patch))
  assert.deepEqual(diff({}), [])
  assert.deepEqual(diff({ vrf: 'vrf9' }), [{ deviceId: 'a', portId: 'p', name: 'A.IOM1.P0',
    field: 'VRF', before: 'vrf0', after: 'vrf9' }])
  assert.deepEqual(diff({ nic: 'eth5' }).map(r => [r.field, r.before, r.after]), [['网卡名', 'eth0', 'eth5']])
  assert.deepEqual(diff({ nicMapping: 'mac' }).map(r => r.field), ['网卡映射'])
  const lost = diff({ vrf: undefined, nic: undefined, nicMapping: 'missing' })
  assert.deepEqual(lost.map(r => r.field).sort(), ['VRF', '网卡名', '网卡映射'].sort())
  assert.match(lost.find(r => r.field === '网卡映射').after, /没有对应接口/)
  assert.deepEqual(diff({ collectedAt: first }).map(r => r.field), ['链路'])
})

test('设备库区分空口、未采集、本次未采到和未知，待定位空口只计一次，采集失败不沿用旧灯', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find } = ui
  const ports = ['LINK_UP', 'LINK_DOWN', 'EMPTY', 'LINK_UP', 'UNKNOWN'].map((linkStatus, i) => ({
    id: 'p' + i, name: 'A.IOM1.P' + i, link: ['up', 'down', 'unknown', 'unknown', 'unknown'][i],
    observed: { slotPort: 'A1-' + i, collectedAt: i === 3 ? first : later, linkStatus },
  }))
  const device = { id: 'd', kind: 'array', name: '阵列', ports,
    slots: [{ name: 'A.IOM1', observed: { portCount: 6, collectedAt: later }, portIds: ports.map(p => p.id) }],
    discovery: { collectedAt: later, controllers: ['A'],
      unplaced: [{ source: 'A9', ports: [{ slotPort: 'A9-0', linkStatus: 'PORT_EMPTY' }] }] } }
  const summary = () => find('.md-readout .md-status').textContent
  await render(createManualDevices, { devices: [device] })
  assert.equal(summary(), '7 个端口 · UP 1 · DOWN 1 · 空口 2 · 未采集 1 · 本次未采到 1 · 未知 1')
  await render(createManualDevices, { devices: [{ ...device, discovery: {
    ...device.discovery, failedAt: '2026-12-28T01:10:00Z' } }] })
  assert.equal(summary(), '7 个端口 · UP 0 · DOWN 未确认 · 未采集 1 · 未知 6')
})
