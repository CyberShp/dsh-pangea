import test from 'node:test'
import assert from 'node:assert/strict'
import { assessWires, endpointIndex, networkHandoff } from '../src/topology-evidence.js'
import { wireHandoff } from '../src/verification-networks-view.js'
import { doradoDevice } from '../src/dorado-catalog.js'
import { createManualTopology } from '../src/manual-topology-view.js'
import { wireHistoryKey } from '../src/manual-wiring.js'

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
    discovery: { collectedAt, controllers: ['A'], profiles: [{ id: 'd', ip: '192.0.2.2', controller: 'A' }] } }
  const network = { id: 'n', name: '已保存组网', deviceIds: ['h', 'd'], links: [{ a, b, note: '保留', label: '存储' }] }
  return { host, array, network, a, b, actual, devices: [host, array] }
}

test('登记、亮灯与对端识别分开，反向接线同样标出错线，失败不会复活旧灯', () => {
  const { a, b, actual, host, network, devices } = sample()
  const state = rows => assessWires(network.links, endpointIndex(devices), rows)[0]
  const matched = { a, b, status: 'matched' }
  assert.equal(state([]).state, 'wait')
  for (const status of ['candidate', 'existing', 'unresolved']) {
    assert.equal(state([{ a, b, status }]).state, 'wait')
  }
  assert.equal(state([{ a, status: 'conflict' }]).state, 'conflict')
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

async function mount(t, reply, fixture = sample()) {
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
  const { devices, network } = fixture
  const state = { revision: 5, devices, ...fixture.history, networks: [network], probePolicy: Object.fromEntries(
    devices.flatMap(d => d.ports.map(p => [d.id + '/' + p.id, { allowed: true, preselected: false, revision: 'v1' }]))) }
  const handoffs = []
  const Component = createManualTopology(React, async (url, options) => {
    const data = options.body && JSON.parse(options.body)
    if (url.endsWith('/manual-topology')) {
      if (data) {
        Object.assign(state, data, { revision: state.revision + 1 })
        fixture.afterRefresh?.(state)
      }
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
  const inspect = async socket => {
    const line = find('.sp-graph button[data-socket="' + socket + '"]')
    assert.equal(line?.disabled, false, '无法查看接线 ' + socket)
    await act(async () => line.click())
    const active = document.querySelectorAll('.sp-graph button[data-socket][aria-pressed=true]')
    assert.deepEqual([...active].map(el => el.dataset.socket), [socket])
    const panel = find('.sp-inspect')
    assert.ok(panel, '缺少接线详情 ' + socket)
    return panel
  }
  await act(async () => root.render(React.createElement(Component, { pane: 'networks', visible: true, onVerify: x => handoffs.push(x) })))
  return { state, click, find, button, handoffs, inspect }
}

test('已登记接线只复测也可保存，重读组网、编辑和发现明细都保留识别结果，复测无覆盖回执时撤绿', async t => {
  const fixture = sample()
  const { network, a, b } = fixture
  const key = wireHistoryKey(network.id, network.links[0])
  fixture.afterRefresh = state => {
    state.wire_history = { [key]: { source: 'tcpdump', strength: 'observed', checked_at: '2026-12-25T00:01:00.000Z',
      revision: state.revision, stale: false } }
  }
  let calls = 0
  const ui = await mount(t, () => ({
    cleanup: 'verified', measurements: [{ a, b, method: 'tcpdump', hits: 3 }],
    ...(++calls === 1 && { coverage: { expected: 3, listening: 3, complete: true } }),
  }), fixture)
  if (!ui) return
  const { click, find, button, state } = ui
  assert.ok(button('手动登记 1'))
  await click('定位接线')
  await click('重新复核')
  await click('逐口探测')
  await click('开始探测')
  await click('关闭')
  await click('保存探测结果')
  assert.equal(state.revision, 6)
  assert.deepEqual(state.networks[0].links, network.links)
  assert.equal(button('保存探测结果'), undefined)
  await click('编辑接线')
  await click('重新读取组网')
  assert.ok(button('已核对 1'))
  await click('已核对 1')
  assert.match(find('.ts-dock').textContent, /tcpdump.*组网 v6/)
  await click('编辑接线')
  assert.equal(find('.mt-key [data-link=ok] b').textContent, '1')
  await click('查看拓扑')
  await click('已核对 1')
  await click('重新复核')
  assert.equal(find('.sp-row[data-state=matched] em').textContent, '已核对')
  assert.equal(find('.sp-row[data-state=matched] input'), null)
  await click('逐口探测')
  await click('开始探测')
  assert.equal(find('.sp-row[data-state=candidate] em').textContent, '待确认')
  await click('关闭')
  assert.equal(button('已核对 1'), undefined)
  assert.ok(button('待核对 1'))
})

test('已接线的直连口允许复核，清理后显示识别差异，改接只写草稿，保存后转入核验不自动执行', async t => {
  const { a, actual } = sample()
  const calls = []
  const ui = await mount(t, async data => {
    calls.push(data)
    return { cleanup: 'verified', measurements: [{ a, b: actual, method: 'tcpdump', hits: 3 }],
      coverage: { expected: 3, listening: 3, complete: true },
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
  await click('开始探测')
  assert.equal(calls[0].method, 'tcpdump')
  assert.deepEqual(calls[0].portIds, ['eth0'])
  assert.deepEqual(calls[0].policyRevisions, { 'h/eth0': 'v1' })
  assert.equal(calls[0].automatic, undefined)
  assert.match(find('.ep-stages').textContent, /上传工具 1\/1.*清理回执 1\/1/)
  await click('关闭')
  assert.match(find('.ts-dock').textContent, /接线不符.*IOM0.P1/)
  await click('重新复核')
  await click('逐口探测')
  assert.equal(ui.button('开始探测').disabled, false)
  await click('返回')
  await click('关闭')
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

async function overviewWiring(t) {
  const fixture = sample()
  const { host, array } = fixture
  const { collectedAt } = array.discovery
  host.ports.push({ id: 'eth1', name: 'eth1', link: 'up' })
  array.slots[0].observed = { controller: 'A', boardId: 0, model: '4x25G', collectedAt }
  // P1 is a real, unassigned socket. P3 exists only in the card specification.
  array.ports[1].link = 'down'
  array.ports[1].observed = { slotPort: 'A0-1', positionOnly: true, linkStatus: 'LINK_DOWN', collectedAt }
  const ui = await mount(t, () => assert.fail('登记接线无需探测'), fixture)
  if (!ui) return
  const { act } = await import('react')
  const socket = key => ui.find('button[data-tm-port="' + key + '"]')
  const tap = key => act(async () => {
    const port = socket(key)
    assert.ok(port, '总览缺少端口 ' + key)
    assert.ok(!port.closest('[hidden]'), '端口被隐藏 ' + key)
    port.click()
  })
  return { ...ui, act, socket, tap }
}

test('总览新增接线可取消，同设备端口、已占用端口和规格占位均不能成为对端', async t => {
  const ui = await overviewWiring(t)
  if (!ui) return
  const { act, tap, socket, find, button, click, state } = ui
  await tap('d/p1')
  assert.match(find('.ts-dock').textContent, /新增接线.*A\.IOM0\.P1.*DOWN/)
  assert.equal(socket('d/p1').getAttribute('aria-pressed'), 'true')
  assert.equal(socket('h/eth1').disabled, false)
  assert.equal(socket('d/p2').disabled, true)
  assert.equal(socket('h/eth0').disabled, true)
  await tap('d/p2')
  assert.match(find('.ts-dock').textContent, /新增接线.*A\.IOM0\.P1/)
  await click('取消接线')
  assert.equal(button('取消接线'), undefined)
  await tap('h/eth1')
  assert.equal(socket('d/:position:A.IOM0.P3').disabled, true)
  await tap('d/:position:A.IOM0.P3')
  assert.match(find('.ts-dock').textContent, /新增接线.*eth1/)
  await act(async () => { window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })) })
  assert.equal(button('取消接线'), undefined)
  await tap('d/p1')
  await tap('d/p1')
  assert.equal(button('取消接线'), undefined)
  await tap('d/p1')
  await tap('h/eth0')
  assert.equal(button('撤销'), undefined)
  assert.equal(button('保存组网'), undefined)
  assert.equal(state.revision, 5)
  assert.equal(state.networks[0].links.length, 1)
})

test('总览直接点选异设备端口登记 LINK_DOWN，先写草稿，可撤销和反向重连，保存保留灯态和原接线', async t => {
  const ui = await overviewWiring(t)
  if (!ui) return
  const { tap, find, socket, button, click, state } = ui
  const original = structuredClone(state.networks[0])
  const devices = structuredClone(state.devices)
  assert.match(find('[data-tm-device="d"]').textContent, /LINK_DOWN 1/)
  assert.equal(socket('d/p1').querySelector('[data-link]').dataset.link, 'down')
  await tap('d/p1')
  await tap('h/eth1')
  assert.match(find('.ts-head').textContent, /2 条接线.*草稿未保存/)
  assert.match(find('.ts-dock').textContent, /接线详情.*#02.*端口 Down/)
  assert.ok(button('端口 Down 1'))
  assert.equal(button('取消接线'), undefined)
  assert.equal(state.revision, 5)
  assert.deepEqual(state.networks, [original])
  await click('撤销')
  assert.equal(button('保存组网'), undefined)
  assert.equal(button('端口 Down 1'), undefined)
  await tap('h/eth1')
  await tap('d/p1')
  await click('保存组网')
  const added = { a: { deviceId: 'h', portId: 'eth1' }, b: { deviceId: 'd', portId: 'p1' } }
  assert.deepEqual(state.networks, [{ ...original, links: [...original.links, added] }])
  assert.deepEqual(state.devices, devices)
  assert.equal(state.revision, 6)
  assert.equal(button('保存组网'), undefined)
  await tap('d/p1')
  assert.match(find('.ts-dock').textContent, /接线详情.*#02.*端口 Down/)
  assert.equal(socket('d/p1').querySelector('[data-link]').dataset.link, 'down')
})

test('线表筛选后按原接线删除、撤销；拓扑选中反向接线删除后保存，不影响其他线和设备', async t => {
  const fixture = sample()
  fixture.host.ports.push({ id: 'eth1', name: 'eth1', link: 'up' })
  fixture.network.links.push({ a: fixture.actual, b: { deviceId: 'h', portId: 'eth1' } })
  const original = structuredClone(fixture.network)
  const ui = await mount(t, () => assert.fail('接线草稿无需探测'), fixture)
  if (!ui) return
  const { act } = await import('react')
  const { state, click, find } = ui
  await click('线表')
  assert.equal(document.querySelectorAll('.ts-list .mt-delete-wire').length, 2)
  const search = find('[aria-label="搜索接线"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(search, 'eth1')
    search.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(document.querySelectorAll('.ts-list .mt-delete-wire').length, 1)
  assert.match(find('.ts-list .mt-delete-wire').getAttribute('aria-label'), /#02.*eth1/)
  await click('删除接线')
  assert.match(find('.ts-head [role=status]').textContent, /已从草稿删除接线.*eth1/)
  assert.equal(find('.ts-list .mt-delete-wire'), null)
  assert.deepEqual(state.networks, [original])
  await click('撤销')
  assert.equal(find('[aria-label="搜索接线"]').value, 'eth1')
  await click(find('.ts-list [data-wire="02"]').textContent)
  assert.match(find('.ts-dock .mt-delete-wire').getAttribute('aria-label'), /#02.*eth1/)
  await click('删除接线')
  assert.equal(find('.ts-dock .mt-delete-wire'), null)
  assert.equal(state.revision, 5)
  await click('保存组网')
  assert.deepEqual(state.networks, [{ ...original, links: [original.links[0]] }])
  assert.deepEqual(state.devices, fixture.devices)
  await click('线表')
  assert.match(find('.ts-list').textContent, /eth0/)
  assert.doesNotMatch(find('.ts-list').textContent, /eth1/)
})

test('删除唯一接线保留设备与草稿，撤销后可从接线清单删除，再选两端重接并保存', async t => {
  const fixture = sample()
  const original = structuredClone(fixture.network)
  const ui = await mount(t, () => assert.fail('接线草稿无需探测'), fixture)
  if (!ui) return
  const { act } = await import('react')
  const { state, click, find } = ui
  const tap = selector => act(async () => find(selector).click())
  await tap('[data-tm-port="h/eth0"]')
  await click('删除接线')
  assert.match(find('.mt-dock').textContent, /已从草稿删除接线.*重新接线或撤销/)
  assert.equal(find('[data-name=eth0]').dataset.used, 'false')
  await click('保存组网')
  assert.match(find('.mt-message').textContent, /还没有接线/)
  assert.deepEqual(state.networks, [original])
  assert.equal(state.revision, 5)
  await click('撤销')
  assert.equal(find('[data-name=eth0]').dataset.used, 'true')
  await click('接线清单')
  assert.match(find('.mt-lines .mt-delete-wire').getAttribute('aria-label'), /#01.*eth0.*P0/)
  await tap('.mt-lines .mt-delete-wire')
  assert.equal(find('[data-name=eth0]').dataset.used, 'false')
  assert.equal(find('[data-name="A.IOM0.P0"]').dataset.used, 'false')
  assert.equal(state.revision, 5)
  await tap('[data-name=eth0]')
  await tap('[data-name="A.IOM0.P1"]')
  await click('保存组网')
  assert.deepEqual(state.networks, [{ ...original, links: [{ a: fixture.a, b: fixture.actual }] }])
  assert.deepEqual(state.devices, fixture.devices)
  assert.equal(state.revision, 6)
})

test('中断设备采集释放忙状态，可立即重试，失败仍记录在设备库', async t => {
  let tries = 0
  const ui = await mount(t, (data, signal) => {
    if (++tries > 1) throw new Error('SSH unavailable')
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
  })
  if (!ui) return
  await ui.click('刷新设备')
  await ui.click('停止采集')
  assert.equal(ui.button('刷新设备').disabled, false)
  assert.equal(ui.state.revision, 5)
  await ui.click('刷新设备')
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
  await ui.click('开始探测')
  await ui.click('停止探测')
  assert.match(ui.find('.sp-msg').textContent, /待确认/)
  await ui.click('关闭执行记录')
  await act(async () => { t.mock.timers.tick(250) })
  assert.match(ui.find('.sp-msg').textContent, /临时工具已清理.*未采用/)
  assert.equal(ui.find('.ep-log'), null)
  await ui.click('关闭')
  assert.match(ui.find('.ts-dock').textContent, /待核对/)
})

async function mixedStudio(t, fault, stream) {
  const fixture = sample()
  const { devices, host, array, network, b, actual } = fixture
  const collectedAt = '2026-12-26T08:00:00.000Z'
  const frame = doradoDevice('5000-v6-nvme')
  array.model = frame.model
  array.slots = frame.slots.map(s => s.name === 'A.IOM0' ? array.slots[0] : s)
  host.ports = [0, 1, 2, 3].map(i => {
    const name = 'eth' + i
    return { id: name, name, link: 'up', hostObserved: { name, kind: 'physical', link: 'up', ips: [],
      currentMac: '02:00:00:00:00:0' + i, collectedAt: host.hostDiscovery.collectedAt } }
  })
  const sw = { id: 's', kind: 'switch', name: 'S', address: '192.0.2.3', ports: [1, 2, 3].map(i => ({
    id: 's' + i, name: '25GE1/0/' + i, link: 'up',
  })), switchDiscovery: { collectedAt, profile: { id: 's', ip: '192.0.2.3' } } }
  devices.push(sw)
  network.deviceIds.push('s')
  const calls = []
  const ui = await mount(t, async data => {
    calls.push(data)
    if (data.action === 'collect_host') return { collectedAt, interfaces: host.ports.map(p => p.hostObserved) }
    if (data.action === 'collect_dorado') return { collectedAt, reports: [{ controller: 'A', profileId: 'd',
      ports: array.ports.map((p, i) => ({ ...p.observed, controller: 'A', boardId: 0, index: i, portId: '0x0' + i })) }] }
    if (data.action === 'collect_switch') {
      if (fault === 'offline') throw new Error('switch offline')
      const neighbors = [[{ systemName: 'H', portId: 'eth2' }], [{ systemName: 'D', portId: 'A0-2' }], []]
      return { collectedAt, ports: sw.ports.map((p, i) => ({ ...p, neighbors: neighbors[i], macs: [] })) }
    }
    if (stream && data.action === 'progress') return { state: 'running', events: stream.events }
    if (data.action !== 'probe_direct') throw new Error('unexpected action')
    if (stream) await stream.promise
    const tx = portId => ({ a: { deviceId: 'h', portId }, method: 'tcpdump' })
    return { cleanup: 'verified', measurements: [
      { ...tx('eth0'), b: fault === 'conflict' ? actual : b, hits: 3, nearHits: 3, switchChecked: true, directCandidate: fault !== 'old' },
      { ...tx('eth1'), observedSwitch: { deviceId: 's', portId: 's3' }, reason: '交换机新学到主机 MAC' },
      { ...tx('eth3'), reason: '仅收到广播' },
    ] }
  }, fixture)
  if (!ui) return
  await ui.click('自动发现拓扑')
  const { act } = await import('react')
  await act(async () => ui.find('[data-testid=discover-all]').click())
  if (stream) t.mock.timers.enable({ apis: ['setTimeout'] })
  await ui.click('开始自动发现')
  return { ...ui, calls, original: network.links }
}

test('混合组网自动发现只探测剩余物理口，双标记、交换机学习和仅广播均不进入预选', async t => {
  const ui = await mixedStudio(t)
  if (!ui) return
  const { calls, state, click, find, original } = ui
  assert.deepEqual(calls.map(c => c.action), ['collect_host', 'collect_dorado', 'collect_switch', 'probe_direct'])
  assert.deepEqual(calls.at(-1).portIds, ['eth0', 'eth1', 'eth3'])
  assert.equal(calls.at(-1).mixed, true)
  assert.equal(calls.at(-1).automatic, true)
  assert.deepEqual(calls.at(-1).policyRevisions, { 'h/eth0': 'v1', 'h/eth1': 'v1', 'h/eth3': 'v1' })
  assert.equal(calls.at(-1).method, 'tcpdump')
  assert.equal(calls.at(-1).revision, 6)
  assert.deepEqual(calls.at(-1).deviceIds, ['h', 'd', 's'])
  assert.deepEqual(state.networks[0].links, original)
  assert.ok(find('.sp-graph'))
  await click('明细表')
  const checked = () => [...document.querySelectorAll('.sp-row input:checked')].map(el => el.getAttribute('aria-label'))
  assert.deepEqual(checked(), ['S · 25GE1/0/1 接至 H · eth2', 'S · 25GE1/0/2 接至 D · A.IOM0.P2'])
  await click('待核对 3')
  assert.deepEqual(checked(), [])
  assert.match(find('.sp-items').textContent, /交换机候选/)
  assert.match(find('.sp-items').textContent, /仅收到广播/)
  await click('直连方向 1')
  assert.match(find('.sp-items').textContent, /eth0.*透明转发.*直连候选/)
  assert.equal(find('.sp-row input'), null, '已登记的接线不能重复添加')
  assert.match(find('.sp-footer').textContent, /全部分组共选 2 条/)
  await click('已选 2')
  assert.equal(document.querySelectorAll('.sp-row').length, 2)
  assert.equal(checked().length, 2)
  assert.doesNotMatch(find('.sp-items').textContent, /候选|仅收到广播/)
  await click('交换机口 3')
  assert.equal(checked().length, 2)
  await click('加入组网草稿')
  assert.deepEqual(state.networks[0].links, original)
  await click('保存组网')
  assert.deepEqual(state.networks[0].links.map(l => [l.a.portId, l.b.portId]), [['eth0', 'p0'], ['s1', 'eth2'], ['s2', 'p2']])
})

test('接线图逐口查看证据，切换分组及明细表时共享勾选，已登记和证据不足的接线不可重复加入', async t => {
  const ui = await mixedStudio(t)
  if (!ui) return
  const { act } = await import('react')
  const { click, inspect, find, state, original } = ui
  assert.equal(ui.button('接线图').getAttribute('aria-pressed'), 'true')
  const sockets = () => [...document.querySelectorAll('.sp-graph button[data-socket]')].map(el => el.dataset.socket).sort()
  assert.deepEqual(sockets(), ['h/eth0', 'h/eth3', 's/s1', 's/s2', 's/s3'])
  const strong = await inspect('s/s1')
  assert.match(strong.textContent, /25GE1\/0\/1/)
  assert.match(strong.textContent, /eth2/)
  assert.match(strong.textContent, /LLDP/)
  assert.equal(strong.querySelector('input').checked, true)
  await click('待核对 3')
  assert.deepEqual(sockets(), ['h/eth0', 'h/eth3', 's/s3'])
  assert.doesNotMatch(find('.sp-inspect')?.textContent || '', /25GE1\/0\/1/)
  const saved = await inspect('h/eth0')
  assert.match(saved.textContent, /eth0/)
  assert.match(saved.textContent, /A\.IOM0\.P0/)
  assert.match(saved.textContent, /透明转发/)
  assert.equal(saved.querySelector('input:enabled'), null)
  const broadcast = await inspect('h/eth3')
  assert.match(broadcast.textContent, /仅收到广播/)
  assert.doesNotMatch(broadcast.textContent, /A\.IOM0\.P0/)
  assert.equal(broadcast.querySelector('input:enabled'), null)
  const candidate = await inspect('s/s3')
  assert.match(candidate.textContent, /eth1/)
  assert.match(candidate.textContent, /25GE1\/0\/3/)
  assert.match(candidate.textContent, /交换机新学到主机 MAC/)
  const pick = candidate.querySelector('input')
  assert.equal(pick.checked, false)
  await act(async () => pick.click())
  await click('已选 3')
  assert.deepEqual(sockets(), ['s/s1', 's/s2', 's/s3'])
  await click('明细表')
  assert.equal(ui.button('明细表').getAttribute('aria-pressed'), 'true')
  const choice = find('.sp-items input[aria-label="S · 25GE1/0/3 接至 H · eth1"]')
  assert.equal(choice.checked, true)
  await act(async () => choice.click())
  await click('接线图')
  assert.deepEqual(sockets(), ['s/s1', 's/s2'])
  await click('待核对 3')
  assert.equal((await inspect('s/s3')).querySelector('input').checked, false)
  assert.deepEqual(state.networks[0].links, original)
})

test('图上冲突的直连方向可查看实测对端和冲突原因，不可勾选或覆盖原接线', async t => {
  const ui = await mixedStudio(t, 'conflict')
  if (!ui) return
  const panel = await ui.inspect('h/eth0')
  assert.equal(ui.find('.sp-graph button[data-socket="h/eth0"]').dataset.state, 'conflict')
  assert.match(panel.textContent, /A\.IOM0\.P1/)
  assert.match(panel.textContent, /已登记.*不符/)
  assert.equal(panel.querySelector('input:enabled'), null)
  assert.deepEqual(ui.state.networks[0].links, ui.original)
})

test('进度事件按发起探测时的端口顺序逐条点亮，跳过发包后不串口，终态取消高亮', async t => {
  const stream = { ...Promise.withResolvers(), events: [] }
  const ui = await mixedStudio(t, undefined, stream)
  if (!ui) return
  const { act } = await import('react')
  const active = () => [...document.querySelectorAll('.sp-graph button[data-active=true]')].map(line => line.dataset.socket)
  const advance = async (stage, sourceIndex, message) => {
    stream.events.push({ stage, sourceIndex, message, seq: stream.events.length + 1, at: new Date().toISOString() })
    await act(async () => { t.mock.timers.tick(stream.events.length === 1 ? 350 : 450) })
  }
  try {
    // eth2 was resolved by LLDP. The third requested port is eth3.
    assert.deepEqual(ui.calls.at(-1).portIds, ['eth0', 'eth1', 'eth3'])
    await advance('prepare', 2, '跳过发包')
    assert.deepEqual(active(), ['h/eth1'])
    assert.match(ui.find('.ep-bar').textContent, /eth1.*跳过发包/)
    await advance('match', 3, '收到广播标记')
    assert.deepEqual(active(), ['h/eth3'])
    assert.match(ui.find('.ep-bar').textContent, /eth3.*收到广播标记/)
    assert.match(ui.find('.sp-inspect').textContent, /eth3/)
    assert.equal(ui.find('.sp-inspect input:enabled'), null)
    assert.deepEqual(ui.state.networks[0].links, ui.original)
  } finally {
    await act(async () => stream.resolve())
  }
  assert.deepEqual(active(), [])
  assert.match((await ui.inspect('h/eth3')).textContent, /仅收到广播/)
})

test('交换机采集失败后保留原线、标记失败、禁止自动发包', async t => {
  const ui = await mixedStudio(t, 'offline')
  if (!ui) return
  assert.equal(ui.calls.length, 3)
  assert.ok(ui.state.devices.find(d => d.kind === 'switch').switchDiscovery.failedAt)
  assert.deepEqual(ui.state.networks[0].links, ui.original)
  assert.match(ui.find('.ep-log').textContent, /交换机采集不完整.*未发包/)
  await ui.click('逐口探测')
  assert.equal(ui.button('开始探测').disabled, true)
  assert.match(ui.find('.sp-tip').textContent, /没有可发包/)
})

test('混合探测收到不完整的旧回执时整批不采用，保留独立邻居证据', async t => {
  const ui = await mixedStudio(t, 'old')
  if (!ui) return
  assert.equal(ui.calls.length, 4)
  assert.match(ui.find('.ep-log').textContent, /回执不完整/)
  assert.ok(ui.find('.sp-graph'))
  assert.equal(ui.find('.sp-graph button[data-state=candidate]'), null)
  await ui.click('明细表')
  assert.doesNotMatch(ui.find('.sp-items').textContent, /直连候选|交换机候选/)
  assert.equal(document.querySelectorAll('.sp-row input:checked').length, 2)
  assert.deepEqual(ui.state.networks[0].links, ui.original)
})

for (const mapped of [false, true]) test('直连邻居未命中仍列出全部端口，' + (mapped ? '可进入逐口复核' : '明确解释缺失的网卡名'), async t => {
  const fixture = sample()
  fixture.host.ports[0].hostObserved.neighborMac = '02:aa:bb:cc:dd:ee'
  const ports = fixture.array.ports
  if (!mapped) delete ports[0].observed.nic
  ports[1].observed.linkStatus = 'LINK_DOWN'
  ports[1].link = 'down'
  ports[2].link = 'unknown'
  ports[2].observed.linkStatus = ''
  const ui = await mount(t, async () => assert.fail('查看条件不能发起探测'), fixture)
  if (!ui) return
  await ui.click('自动发现拓扑')
  assert.equal(document.querySelectorAll('.sp-inventory .sp-port').length, 4)
  assert.match(ui.find('.sp-inventory').textContent, /DOWN.*未知/)
  assert.match(ui.find('.sp-probe').textContent, new RegExp(Number(mapped) + ' 个可监听口'))
  assert.equal(ui.button('逐口探测').disabled, false)
  assert.equal(ui.button('复制脱敏诊断').disabled, false)
  await ui.click('逐口探测')
  assert.equal(ui.button('开始探测').disabled, true)
  if (!mapped) assert.match(ui.find('.sp-inventory').textContent, /未匹配网卡名/)
})

async function directStudio(t, mode) {
  const fixture = sample()
  const { host, array, network, a, b } = fixture
  network.links = []
  const first = host.ports[0].hostObserved
  Object.assign(first, { neighborMac: '02:aa:bb:cc:dd:ee', permanentMac: '02:00:00:00:00:01' })
  const frame = doradoDevice('5000-v6-nvme')
  array.model = frame.model
  array.slots = frame.slots.map(s => s.name === 'A.IOM0' ? array.slots[0] : s)
  if (mode === 'policy') fixture.afterRefresh = state => { state.probePolicy['h/eth0'].revision = 'v2' }
  const calls = []
  const collectedAt = '2026-12-26T08:00:00.000Z'
  const ui = await mount(t, async data => {
    calls.push(data)
    if (data.action === 'collect_host') return { collectedAt, interfaces: [
      { ...first, name: mode === 'rename' ? 'renamed' : 'eth0' },
      { name: 'eth9', link: 'up', kind: 'physical', ips: [], permanentMac: '02:00:00:00:00:09' },
    ] }
    if (data.action === 'collect_dorado') return { collectedAt, reports: [{ controller: 'A', profileId: 'd',
      ports: array.ports.map((p, i) => ({ ...p.observed, controller: 'A', boardId: 0, index: i, portId: '0x0' + i,
        ...(mode === 'unmapped' && { nic: undefined }) })) }] }
    if (data.action !== 'probe_direct') throw new Error('unexpected action')
    return { cleanup: 'verified', measurements: [{ a, b, method: 'tcpdump', hits: 3 }],
      progress: { events: [{ seq: 1, stage: 'listen', code: 'listening', arrayIndex: 1, controller: 'A',
        portIndex: 1, done: 1, total: 3, at: collectedAt, message: '物理口监听就绪' }] },
      ...(mode !== 'missing' && { coverage: { expected: 3, listening: mode === 'partial' ? 2 : 3, complete: mode !== 'partial' } }) }
  }, fixture)
  if (!ui) return
  if (mode === 'refresh') await ui.click('刷新设备')
  else {
    await ui.click('自动发现拓扑')
    const { act } = await import('react')
    const permit = ui.find('[data-testid=discover-port][data-device-id=h][data-port-id=eth0]')
    assert.equal(permit?.checked, false)
    if (mode !== 'none') await act(async () => permit.click())
    if (mode === 'passive') await act(async () => ui.find('[data-testid=discover-passive]').click())
    await ui.click('开始自动发现')
  }
  assert.deepEqual(ui.state.networks[0].links, [])
  assert.equal(ui.state.revision, 6)
  return { ...ui, calls }
}

for (const [mode, label] of [['refresh', '仅刷新设备'], ['passive', '指定仅查邻居'], ['none', '未授权测试口'],
  ['rename', '同一物理口更名'], ['policy', '保护设置已改变'], ['unmapped', '无可监听网卡']]) {
  test('纯直连 · ' + label + '，只采集，不上传工具、不发包', async t => {
    const ui = await directStudio(t, mode)
    if (!ui) return
    assert.deepEqual(ui.calls.map(c => c.action), ['collect_host', 'collect_dorado'])
    if (mode !== 'refresh') assert.match(ui.find('.ep-log').textContent, /未上传工具/)
    if (mode === 'rename' || mode === 'policy') {
      await ui.click('执行明细')
      assert.match(ui.find('.ep-log').textContent, /许可已变化/)
    }
    if (mode === 'unmapped') assert.match(ui.find('.ep-log').textContent, /没有可监听口/)
  })
}

for (const mode of ['complete', 'partial', 'missing']) test('纯直连无业务 IP、邻居 MAC 未匹配，只测已勾选口 · ' + mode, async t => {
  const ui = await directStudio(t, mode)
  if (!ui) return
  assert.deepEqual(ui.calls.map(c => c.action), ['collect_host', 'collect_dorado', 'probe_direct'])
  const probe = ui.calls.at(-1)
  assert.deepEqual(probe.portIds, ['eth0'])
  assert.deepEqual(probe.policyRevisions, { 'h/eth0': 'v1' })
  assert.equal(probe.revision, 6)
  assert.equal(probe.method, 'tcpdump')
  assert.equal(probe.automatic, true)
  assert.equal(probe.mixed, undefined)
  assert.equal(ui.find('.sp-row input')?.checked, mode === 'complete')
  if (mode !== 'complete') assert.match(ui.find('.sp-items').textContent, /监听范围不完整/)
  await ui.click('执行明细')
  assert.match(ui.find('.ep-list').textContent, /D · A 控 · A0-0.*监听就绪/)
})

test('重读错线在总览和自动发现里均保留差异，只预览不修改，取消后仍指向登记口', async t => {
  const fixture = sample()
  fixture.history = { wire_peers: { 'n:h/eth0': { target: fixture.actual, strength: 'observed',
    source: 'tcpdump', checked_at: '2026-12-25T01:00:00Z', revision: 5, stale: false } } }
  const ui = await mount(t, () => assert.fail('无需重新探测'), fixture)
  if (!ui) return
  const { click, state, find, button } = ui
  assert.match(find('.ts-dock').textContent, /接线不符.*登记对端.*IOM0.P0.*实测对端.*IOM0.P1/)
  assert.equal(button('带入真机核验'), undefined)
  assert.equal(find('.tm-plug[data-tm-port="d/p1"]').dataset.state, 'seen')
  assert.equal(find('.tm-plug[data-tm-port="d/p0"]').dataset.state, 'diff')
  await click('自动发现拓扑')
  assert.match(find('.sp-row[data-state=conflict]').textContent, /与登记不符/)
  assert.equal(find('.sp-row[data-state=matched]'), null)
  await click('逐口探测')
  assert.ok(find('.sp-row input'), '冲突的历史登记不得剥夺重新采集能力')
  await click('返回')
  await click('关闭')
  await click('预览改接')
  assert.match(find('.ts-dock').textContent, /拟改接到.*IOM0.P1/)
  await click('取消')
  assert.equal(state.revision, 5)
  assert.equal(state.networks[0].links[0].b.portId, 'p0')
  assert.equal(button('保存组网'), undefined)
})

test('只撤销接线，不抹掉后填的组网核验设置；成员变更则清空并可按成员恢复', async t => {
  const ui = await mount(t, () => assert.fail('不采集'))
  if (!ui) return
  const { act } = await import('react')
  const { click, find, state } = ui
  await click('定位接线')
  await click('删除接线')
  const fields = [['服务拓扑', 'A.IOM0.P0'], ['激励手册', '读写和校验']]
  for (const [name, value] of fields) {
    const input = find('textarea[aria-label="' + name + '"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  await click('撤销')
  assert.equal(find('[data-name=eth0]').dataset.used, 'true')
  for (const [name, value] of fields) assert.equal(find('textarea[aria-label="' + name + '"]').value, value)
  await act(async () => find('.mt-members input[aria-label="D"]').click())
  await click('移出设备')
  assert.equal(find('.mt-verify-options'), null)
  await click('撤销')
  for (const [name, value] of fields) assert.equal(find('textarea[aria-label="' + name + '"]').value, value)
  await click('保存组网')
  assert.equal(state.networks[0].service_topology, fields[0][1])
  assert.equal(state.networks[0].stimulus_playbook, fields[1][1])
})

test('三条 Down 全部保留，前后导航不跳出筛选，带 # 线号可在拓扑和线表间往返', async t => {
  const fixture = sample()
  for (let i = 1; i <= 3; i++) {
    const id = 'eth' + i
    fixture.host.ports.push({ id, name: id, link: 'down' })
    if (i === 3) fixture.array.ports.push({ id: 'p3', name: 'A.IOM0.P3', link: 'up' })
    fixture.network.links.push({ a: { deviceId: 'h', portId: id }, b: { deviceId: 'd', portId: 'p' + i } })
  }
  const ui = await mount(t, () => assert.fail('只筛选'), fixture)
  if (!ui) return
  const { act } = await import('react')
  const { click, find } = ui
  await click('端口 Down 3')
  for (const number of ['02', '03', '04', '02']) {
    assert.equal(find('.ts-dock .ts-line b').textContent, '#' + number)
    assert.equal(document.querySelectorAll('.tm-plug[data-muted=false]').length, 6)
    assert.equal(find('.ts-counts [aria-pressed=true]').dataset.tone, 'down')
    await click('下一条接线')
  }
  await click('全部')
  const type = async term => act(async () => {
    const input = find('[aria-label="搜索接线"]')
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, term)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  for (const query of ['#03', '03', '3']) {
    await type(query)
    await click('线表')
    assert.equal(document.querySelectorAll('.ts-list [data-wire]').length, 1)
    await click(find('[data-wire="03"]').textContent)
    assert.equal(find('[aria-label="搜索接线"]').value, query)
    assert.equal(find('.ts-dock .ts-line b').textContent, '#03')
  }
})

test('eth0 复测失败后单独复测 eth1 成功，eth0 仍待核对，不复用旧探测结果', async t => {
  const fixture = sample()
  const { host, network, a, actual } = fixture
  host.ports.push({ id: 'eth1', name: 'eth1', link: 'up',
    hostObserved: { ...host.ports[0].hostObserved, name: 'eth1' } })
  const second = { a: { ...a, portId: 'eth1' }, b: actual }
  network.links.push(second)
  fixture.history = { wire_history: Object.fromEntries(network.links.map(w => [wireHistoryKey(network.id, w), {
    strength: 'observed', source: 'tcpdump', checked_at: '2026-12-25T01:00:00Z', revision: 5, stale: false,
  }])) }
  const calls = []
  const ui = await mount(t, data => {
    calls.push(data.portIds)
    if (data.portIds[0] === 'eth0') throw Object.assign(new Error('远端清理待确认'), { progress: { events: [] } })
    return { cleanup: 'verified', coverage: { expected: 3, listening: 3, complete: true },
      measurements: [{ ...second, method: 'tcpdump', hits: 3 }] }
  }, fixture)
  if (!ui) return
  const { click, find, button } = ui
  const row = number => find('.ts-list [data-wire="' + number + '"]').textContent
  assert.ok(button('已核对 2'))
  await click('线表')
  for (const number of ['01', '02']) {
    await click(row(number))
    await click('重新复核')
    await click('逐口探测')
    await click('开始探测')
    if (number === '01') await click('返回')
    await click('关闭')
    await click('线表')
    assert.match(row('01'), /eth0.*待核对/)
    assert.match(row('02'), /eth1.*已核对/)
  }
  assert.deepEqual(calls, [['eth0'], ['eth1']])
})

for (const captured of [true, false]) test('ARP 指向别口仍可逐口复核，' + (captured ? '保留更强的抓包证据' : '不自动接受邻居'), async t => {
  const fixture = sample()
  const { host, array, network } = fixture
  host.ports[0].hostObserved.neighborMac = array.ports[1].observed.mac = '02:10:00:00:00:08'
  if (captured) fixture.history = { wire_history: { [wireHistoryKey(network.id, network.links[0])]: {
    strength: 'observed', source: 'tcpdump', checked_at: '2026-12-25T01:00:00Z', revision: 5, stale: false,
  } } }
  const ui = await mount(t, () => assert.fail('只查看'), fixture)
  if (!ui) return
  await ui.click('自动发现拓扑')
  assert.equal(ui.find('.sp-row').dataset.state, captured ? 'matched' : 'conflict')
  assert.equal(ui.button('加入组网草稿').disabled, true)
  await ui.click('逐口探测')
  assert.ok(ui.find('.sp-row input'), '可再次复核')
})

test('快照中登记口丢失，线表保留原线并允许删除，不显示无效复核、核验或改接操作', async t => {
  const fixture = sample()
  fixture.network.links[0].b = { deviceId: 'd', portId: 'removed-port' }
  const ui = await mount(t, () => assert.fail('缺口不得发起探测'), fixture)
  if (!ui) return
  const { find, button, click, state } = ui
  assert.match(find('.tm-map [role=alert]').textContent, /1 条接线缺少端口/)
  await click('线表')
  const entry = find('[data-wire="01"]')
  assert.match(entry.textContent, /端口缺失/)
  await click(entry.textContent)
  assert.match(find('.ts-dock').textContent, /#01.*端口缺失/)
  for (const name of ['重新复核', '带入真机核验', '编辑对端', '预览改接']) assert.equal(button(name), undefined)
  assert.ok(find('.ts-dock .mt-delete-wire'))
  await click('删除接线')
  assert.equal(state.networks[0].links.length, 1, '只改变草稿')
  await click('撤销')
  assert.equal(state.revision, 5)
})
