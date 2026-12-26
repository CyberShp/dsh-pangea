import test from 'node:test'
import assert from 'node:assert/strict'
import { assessWires, endpointIndex, networkHandoff } from '../src/topology-evidence.js'
import { wireHandoff } from '../src/verification-networks-view.js'
import { createManualTopology } from '../src/manual-topology-view.js'

function sample() {
  const collectedAt = '2026-12-25T00:00:00.000Z'
  const a = { deviceId: 'h', portId: 'eth0' }
  const b = { deviceId: 'd', portId: 'p0' }
  const actual = { ...b, portId: 'p1' }
  const host = { id: 'h', kind: 'host', name: 'H', ports: [{ id: 'eth0', name: 'eth0', link: 'up',
    hostObserved: { name: 'eth0', link: 'up', kind: 'physical', collectedAt, ips: [] } }],
    hostDiscovery: { collectedAt, profile: { id: 'h', ip: '192.0.2.1' }, logical: [] } }
  const array = { id: 'd', kind: 'array', name: 'D', ports: [0, 1, 2].map(i => ({ id: 'p' + i, name: 'A.IOM0.P' + i, link: 'up',
    observed: { nic: 'eth' + i, slotPort: 'A0-' + i, collectedAt, linkStatus: 'LINK_UP' } })),
    slots: [{ name: 'A.IOM0', type: '25GE', portIds: ['p0', 'p1', 'p2'] }],
    discovery: { collectedAt, controllers: ['A'], profiles: [{ id: 'd', ip: '192.0.2.2' }] } }
  const network = { id: 'n', name: '已保存组网', deviceIds: ['h', 'd'], links: [{ a, b, note: '保留', label: '存储' }] }
  return { host, array, network, a, b, actual, devices: [host, array] }
}

test('登记、亮灯与对端识别分开，反向接线同样标出错线，失败不会复活旧灯', () => {
  const { a, b, actual, host, network, devices } = sample()
  const state = rows => assessWires(network.links, endpointIndex(devices), rows)[0]
  const matched = { a, b, status: 'matched' }
  assert.equal(state([]).state, 'wait')
  for (const status of ['candidate', 'existing', 'unresolved', 'conflict']) {
    assert.equal(state([{ a, b, status }]).state, 'wait')
  }
  assert.equal(state([matched]).state, 'ok')
  assert.equal(state([{ ...matched, b: actual }]).state, 'diff')
  assert.equal(state([{ a: b, b: actual, status: 'matched' }]).state, 'diff')
  const reverse = state([{ ...matched, a: actual }])
  assert.equal(reverse.state, 'diff')
  assert.deepEqual(reverse.left.end, b)
  assert.deepEqual(reverse.actual.end, actual)
  host.ports[0].hostObserved.link = 'down'
  assert.equal(state([matched]).state, 'down')
  host.hostDiscovery.failedAt = '2026-12-26T01:00:00.000Z'
  assert.equal(state([matched]).state, 'wait')
  assert.equal(state([matched]).actual, null)
})

test('核验按版本及稳定的端口标识带入，多控制器不会擅自挑选登录配置', () => {
  const { network } = sample()
  const patch = networkHandoff(network, 12, 0)
  const networkInfo = { id: patch.environmentId, revision: 12, link_keys: ['unrelated', 'd/p0|h/eth0'],
    targets: { host: [{ key: 'host:profile', device_id: 'h' }], array: [{ device_id: 'd', key: 'A' }, { device_id: 'd', key: 'B' }] } }
  const handoff = { ...patch.wiring, id: patch.environmentId }
  const start = wireHandoff(networkInfo, handoff)
  assert.deepEqual(start.choice, { host: 'host:profile' })
  assert.equal(start.at, 1)
  assert.equal(start.devices.array, 'd')
  assert.equal(wireHandoff({ ...networkInfo, revision: 13 }, handoff).stale, true)
  assert.equal(wireHandoff({ ...networkInfo, link_keys: [] }, handoff).stale, true)
  assert.equal(wireHandoff({ ...networkInfo, id: 'network:different' }, handoff), null)
})

async function mount(t, reply) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS) throw err
    t.skip('缺少 DOM 依赖')
    return
  }
  const window = new Window({ url: 'http://localhost' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { act } = React
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const { devices, network } = sample()
  const state = { revision: 5, devices, networks: [network] }
  const handoffs = []
  const Component = createManualTopology(React, async (url, options) => {
    const data = options.body && JSON.parse(options.body)
    if (url.endsWith('/manual-topology')) {
      if (data) Object.assign(state, data, { revision: state.revision + 1 })
      return structuredClone(state)
    }
    return reply(data, options.signal)
  })
  const find = selector => document.querySelector(selector)
  const button = name => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === name || el.getAttribute('aria-label') === name)
  const click = name => act(async () => {
    const el = button(name)
    assert.equal(el?.disabled, false, '按钮不可用 ' + name)
    el.click()
  })
  await act(async () => root.render(React.createElement(Component, { pane: 'networks', visible: true, onVerify: x => handoffs.push(x) })))
  return { state, click, find, button, handoffs }
}

test('已接线的直连口允许复核，清理后显示识别差异，改接只写草稿，保存后转入核验不自动执行', async t => {
  const { a, actual } = sample()
  const calls = []
  const ui = await mount(t, async data => {
    calls.push(data)
    return { cleanup: 'verified', measurements: [{ a, b: actual, method: 'tcpdump', hits: 3 }],
      progress: { events: ['upload', 'listen', 'match', 'cleanup'].map((stage, i) =>
        ({ stage, message: stage, seq: i + 1, at: new Date().toISOString(), done: 1, total: 1 })) } }
  })
  if (!ui) return
  const { click, state, find, handoffs } = ui
  await click('定位接线')
  await click('重新复核')
  await click('逐口探测')
  assert.equal(find('.sp-row input').checked, true)
  assert.equal(calls.length, 0)
  await click('确认直连并探测')
  assert.equal(calls[0].method, 'tcpdump')
  assert.deepEqual(calls[0].portIds, ['eth0'])
  assert.match(find('.ep-stages').textContent, /上传工具 1\/1.*清理回执 1\/1/)
  await click('关闭')
  assert.match(find('.ts-dock').textContent, /接线不符.*IOM0.P1/)
  await click('预览改接')
  assert.match(find('.ts-dock').textContent, /拟改接到.*IOM0.P1/)
  await click('应用到草稿')
  assert.equal(state.networks[0].links[0].b.portId, 'p0')
  await click('撤销')
  await click('查看差异')
  await click('预览改接')
  await click('应用到草稿')
  await click('保存组网')
  assert.deepEqual(state.networks[0].links[0], { a, b: actual, label: '存储', note: '保留' })
  assert.match(find('.ts-dock').textContent, /均已核对/)
  await click('线表')
  await click('已核对 1')
  await click(find('[data-wire]').textContent)
  await click('带入真机核验')
  assert.deepEqual(handoffs[0], networkHandoff(state.networks[0], 6, 0))
  assert.equal(calls.length, 1)
})

test('中断设备采集释放忙状态，可立即重试，失败仍记录在设备库', async t => {
  let tries = 0
  const ui = await mount(t, (data, signal) => {
    if (++tries > 1) throw new Error('SSH unavailable')
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
  })
  if (!ui) return
  await ui.click('采集主机和阵列')
  await ui.click('停止采集')
  assert.equal(ui.button('采集主机和阵列').disabled, false)
  assert.equal(ui.state.revision, 5)
  await ui.click('采集主机和阵列')
  assert.equal(ui.state.revision, 6)
  assert.ok(ui.state.devices.every(d => d.ports.every(p => p.link === 'unknown')))
  assert.match(ui.find('.ep-log').textContent, /SSH unavailable/)
})

test('先关执行记录再收到清理回执，只更新原探测，不复用已取消的测量值', async t => {
  const { a, b } = sample()
  const ui = await mount(t, (data, signal) => {
    if (data.action === 'progress') return { state: 'cancelled', cleanup: 'verified', events: [],
      measurements: [{ a, b, hits: 3, method: 'tcpdump' }] }
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  if (!ui) return
  const { act } = await import('react')
  await ui.click('定位接线')
  await ui.click('重新复核')
  await ui.click('逐口探测')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await ui.click('确认直连并探测')
  await ui.click('停止探测')
  assert.match(ui.find('.sp-msg').textContent, /待确认/)
  await ui.click('关闭执行记录')
  await act(async () => { t.mock.timers.tick(250) })
  assert.match(ui.find('.sp-msg').textContent, /临时工具已清理.*未采用/)
  assert.equal(ui.find('.ep-log'), null)
  await ui.click('关闭')
  assert.match(ui.find('.ts-dock').textContent, /待核对/)
})
