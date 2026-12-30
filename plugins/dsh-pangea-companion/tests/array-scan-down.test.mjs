import test from 'node:test'
import assert from 'node:assert/strict'
import { doradoDevice } from '../src/dorado-catalog.js'
import { arrayInventory } from '../src/dorado-discovery-view.js'
import { parseBoards, parsePorts } from '../src/execution/dorado-output.js'
import { topologySnapshot } from '../src/execution/manual-topology.js'
import { createManualDevices } from '../src/manual-devices.js'

const collectedAt = '2026-12-28T02:00:00.000Z'
const down = slotPort => ({ slotPort, linkStatus: 'LINK_DOWN', positionOnly: true })

test('逐控按本次回显列出全部 DOWN，排除历史、手工、空口、未采集、重复和未知状态', () => {
  const pending = Array.from({ length: 96 }, (_, i) => down('B' + Math.floor(i / 8) + '-' + i % 8))
  const device = {
    kind: 'array', discovery: { collectedAt, controllers: ['A'],
      unplaced: [{ source: 'A1', ports: [down('A1-0')] }, { source: 'B0', ports: [...pending, pending[0]] }] },
    slots: [{ name: 'H1', portIds: ['p0'] }],
    ports: [
      { id: 'p0', name: 'P0', observed: { ...down('A1-0'), collectedAt } },
      { id: 'p1', name: 'P1', observed: { ...down('A1-1'), collectedAt: '2026-12-27T12:00:00Z' } },
      { id: 'p2', name: 'P2', link: 'down' },
      { id: 'p3', name: 'P3', observed: { slotPort: 'A1-3', collectedAt, linkStatus: 'EMPTY' } },
      { id: 'p4', name: 'P4', observed: { slotPort: 'A1-4', collectedAt, linkStatus: 'UNKNOWN' } },
    ],
  }
  const { byController } = arrayInventory(device)
  assert.deepEqual(byController.get('A').down.map(p => p.name), ['H1 · P0'])
  assert.deepEqual(byController.get('B').down.map(p => p.slotPort), pending.map(p => p.slotPort))
  assert.equal(arrayInventory({ ...device, discovery: undefined }).byController.size, 0)
})

test('设备管理采集、保存、重开均可见未接线和待定位 LINK_DOWN，失败后不再显示旧端口为当前结果', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const ip = '192.0.2.2'
  let device = { id: 'd', name: 'Dorado', kind: 'array', ...doradoDevice('5000-v6-nvme'), address: ip, connectionIds: ['a'] }
  let fail = false
  const request = async (path, options) => {
    if (!options.body) return { environments: [{ id: 'a', name: 'A', array: { ip, username: 'reader', port: 22, has_password: true } }] }
    assert.deepEqual(JSON.parse(options.body), { action: 'collect_dorado', profiles: [{ id: 'a', ip }] })
    if (fail) throw new Error('连接失败')
    const ports = parsePorts([
      'PortId CARD Slot-Port Name Link_Status', '0x100 NIC A1-0 eth-s4 LINK_UP',
      '- NIC A1-1 - LINK_DOWN', '- NIC A1-2 - EMPTY', '- NIC B9-2 - LINK_DOWN',
    ].join('\n'))
    return { collectedAt, reports: [{ controller: 'A', profileId: 'a', boards: parseBoards('BoardID: 1\nModel: 4x25G'), ports }] }
  }
  const Panel = createManualDevices(React, request)
  const render = () => root.render(React.createElement(Panel, {
    devices: [device], active: true, onSave(devices) {
      device = topologySnapshot({ revision: 1, devices, networks: [] }).devices[0]
      render()
    },
  }))
  const find = selector => document.querySelector(selector)
  const click = id => act(async () => {
    const button = find('[data-testid="' + id + '"]')
    assert.equal(button?.disabled, false, id)
    button.click()
  })
  const check = selector => {
    const panel = find(selector)
    assert.ok(panel, selector)
    assert.match(panel.textContent, /A 控 · LINK_DOWN 1 口.*B 控 · LINK_DOWN 1 口/)
    const rows = panel.querySelectorAll('.md-down-list li')
    assert.equal(rows.length, 2)
    assert.match(rows[0].textContent, /A\.IOM1\.P1.*A1-1/)
    assert.match(rows[1].textContent, /B9-2.*待定位/)
  }
  await act(async () => render())
  await click('mt-device-edit')
  await click('device-collect')
  check('.md-scan-result')
  assert.match(find('.md-scan-result').textContent, /1 处待定位（1 口）.*1 亮 .*2 灭.*1 空口.*1 口未采集/)
  await click('mt-device-save')
  check('.md-readout')
  assert.match(find('.md-readout').textContent, /UP 1 · DOWN 2 · 空口 1 · 未采集 1/)
  const filter = find('[aria-label="筛选设备状态"]')
  for (const [value, visible] of [['down', false], ['linkDown', true]]) {
    await act(async () => {
      filter.value = value
      filter.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    assert.equal(!!find('.md-item'), visible)
  }
  await click('mt-device-edit')
  check('.md-scan-result')
  fail = true
  await click('device-collect')
  assert.match(find('.md-scan-warn').textContent, /采集失败.*状态未知/)
  assert.equal(find('.md-down-list'), null)
  await click('mt-device-save')
  assert.match(find('.md-readout').textContent, /DOWN 未确认.*采集失败/)
  assert.doesNotMatch(find('.md-readout').textContent, /DOWN 0|0 灭/)
  assert.equal(find('.md-down-list'), null)
})
