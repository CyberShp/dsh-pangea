import assert from 'node:assert/strict'
import test from 'node:test'
import { createManualDevices } from '../src/manual-devices.js'

async function mount(t, props) {
  let Window
  try {
    ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw e
    t.skip('React DOM test dependencies not installed')
    return
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const Devices = createManualDevices(React)
  const render = patch => act(async () => { root.render(React.createElement(Devices, Object.assign(props, patch))) })
  const find = selector => document.querySelector(selector)
  const ids = () => [...document.querySelectorAll('.md-item')].map(item => item.dataset.deviceId)
  const click = selector => act(async () => {
    const el = find(selector)
    assert.equal(el?.disabled, false, selector)
    el.click()
  })
  const set = (label, value) => act(async () => {
    const el = find('[aria-label="' + label + '"]')
    assert.equal(el?.disabled, false, label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  await render()
  return { render, find, ids, click, set }
}

const collectedAt = '2026-12-26T07:00:00Z'
const failedAt = '2026-12-26T07:05:00Z'
const host = (id, link) => ({ id, name: id, kind: 'host', address: '', model: 'auto', ports: [{ id: 'p', name: 'eth0', link }] })
const end = deviceId => ({ deviceId, portId: 'p' })

test('阵列列表统计已定位及待定位端口，跨控和历史网卡名不计入在线网卡，异常不遮蔽统计', async t => {
  const ports = Array.from({ length: 4 }, (_, i) => ({ id: 'p' + i, name: 'A.IOM0.P' + i, link: 'down',
    observed: { collectedAt, slotPort: 'A0-' + i, linkStatus: 'LINK_DOWN', nic: 'eth' + i } }))
  ports.push({ id: 'b', name: 'B.IOM0.P0', link: 'up', observed: { collectedAt, slotPort: 'B0-0', linkStatus: 'LINK_UP' } })
  ports.push({ id: 's', name: 'A.IOM3.P0', link: 'up', observed: { collectedAt: '2026-12-21T12:00:00Z', slotPort: 'A3-0', linkStatus: 'LINK_UP', nic: 'eth4' } })
  const device = { id: 'array', kind: 'array', name: 'Dorado', slots: [], ports, discovery: { collectedAt,
    controllers: ['A'], unplaced: [{ source: 'A9', ports: [{ slotPort: 'A9-0', linkStatus: 'LINK_UP', nic: 'eth5' }] }] } }
  const ui = await mount(t, { devices: [device] })
  if (!ui) return
  const readout = () => ui.find('.md-readout').textContent
  assert.match(readout(), /7 个端口 · UP 2 · DOWN 4 · 本次未采到 1 · 未知 0/)
  assert.match(readout(), /登录控 A.*1 处待定位.*在线且有网卡名 1 口.*1 个历史端口未确认/)
  assert.equal(ui.find('time').getAttribute('datetime'), collectedAt)
  await ui.render({ devices: [{ ...device, discovery: { ...device.discovery, failedAt } }] })
  assert.match(readout(), /UP 0 · DOWN 未确认 · 未知 7.*在线且有网卡名 0 口.*采集失败/)
})

test('设备库明确显示采集失败，重试仅触及当前筛选下的失败设备', async t => {
  const calls = []
  const devices = [
    { ...host('h', 'up'), hostDiscovery: { collectedAt, failedAt } },
    { ...host('s', 'up'), kind: 'switch', switchDiscovery: { collectedAt, failedAt } },
    host('manual', 'down'),
    { ...host('d', 'up'), kind: 'array', discovery: { collectedAt, failedAt } },
  ]
  const ui = await mount(t, { devices, onRefresh: group => calls.push(group.map(d => d.id)) })
  if (!ui) return
  const { find, set, click, ids, render } = ui
  assert.equal(find('.md-grid [data-link=up]'), null)
  assert.match(find('[data-device-id=h]').textContent, /采集失败.*状态未知.*上次成功/)
  await set('筛选设备状态', 'attention')
  assert.deepEqual(ids(), ['h', 's', 'd'])
  await click('.md-retry')
  assert.deepEqual(calls, [['h', 's', 'd']])
  await set('筛选设备类型', 'array')
  await click('.md-retry')
  assert.deepEqual(calls.at(-1), ['d'])
  await render({ busy: true })
  assert.ok(find('.md-retry').disabled)
  await render({ busy: false, devices: [host('h', 'unknown')] })
  assert.equal(find('.md-retry'), null)
  assert.match(find('[role=status]').textContent, /没有匹配/)
})

test('识别不符、已接线 Down、未更新历史数据及待定位分别可查，空闲 Down 不误报', async t => {
  const devices = [host('unused', 'down'), host('h', 'down'),
    { ...host('old', 'up'), ports: [{ id: 'p', name: 'eth0', link: 'up', hostObserved: { link: 'up', collectedAt } }],
      hostDiscovery: { collectedAt: failedAt } },
    { ...host('array', 'unknown'), slots: [], kind: 'array', discovery: { collectedAt, controllers: ['A'], unplaced: [{}] } },
    host('s', 'up'), host('a', 'up')]
  const networks = [
    { id: 'n1', name: '第一组', deviceIds: ['h', 's', 'a'], links: [
      { a: end('h'), b: end('s') }, { a: end('a'), b: end('s') },
    ] },
    { id: 'n2', name: '第二组', deviceIds: ['s', 'array'], links: [] },
  ]
  const calls = []
  const wireStatuses = [{ state: 'diff', left: { end: end('s') }, right: { end: end('a') }, actual: { end: end('a') } }]
  const ui = await mount(t, { devices, networks, wireStatuses, onOpenNetwork: (...args) => calls.push(args) })
  if (!ui) return
  const { ids, set, click, find, render } = ui
  const filter = value => set('筛选设备状态', value)
  await filter('down')
  assert.deepEqual(ids(), ['h'])
  await click('.md-open')
  assert.deepEqual(calls, [['n1', 'h']])
  await filter('diff')
  assert.deepEqual(ids(), ['s', 'a'])
  assert.match(find('[data-device-id=a]').textContent, /1 条接线不符/)
  await set('定位 s 所在组网', 'n2')
  assert.deepEqual(calls.at(-1), ['n2', 's'])
  await render({ wireStatuses: [] })
  assert.deepEqual(ids(), [])
  await filter('stale')
  assert.deepEqual(ids(), ['old'])
  assert.match(find('.md-grid').textContent, /历史端口未确认/)
  assert.equal(find('.md-grid [data-link=up]'), null)
  await filter('unplaced')
  assert.deepEqual(ids(), ['array'])
  await filter('unused')
  assert.deepEqual(ids(), ['unused', 'old'])
})

test('从组网添加时可直接保存加入，保存失败保留输入，独立新增不会沿用入口', async t => {
  const joined = []
  const ui = await mount(t, { addRequest: 1, addToNetwork: '组网甲', operationProgress: '采集真实操作进度',
    onSaveAndInclude: async (next, id) => {
      joined.push({ next, id })
      if (joined.length === 1) throw new Error('写入冲突')
    } })
  if (!ui) return
  const { click, find, set } = ui
  const join = '[data-testid=mt-device-join]'
  assert.match(find('.md-page').textContent, /采集真实操作进度.*保存并加入「组网甲」/)
  await click(join)
  assert.equal(joined.length, 0)
  await set('设备名称', '主机 A')
  await click(join)
  assert.match(find('[role=alert]').textContent, /写入冲突/)
  assert.equal(find('[aria-label=设备名称]').value, '主机 A')
  await click(join)
  assert.equal(joined.length, 2)
  assert.equal(joined[1].next[0].id, joined[1].id)
  assert.equal(joined[1].id, joined[0].id)
  assert.doesNotMatch(find('.md-page').textContent, /采集真实操作进度/)
  await click('[data-testid=mt-device-add]')
  assert.equal(find(join), null)
})

test('删除枢纽交换机或草稿中设备时明确提示解散组网或移出草稿，删除失败保留列表并报错', async t => {
  const sw = { id: 's', name: '枢纽交换', kind: 'switch', address: '', model: '',
    ports: [{ id: 'p0', name: '01', link: 'up' }, { id: 'p1', name: '02', link: 'up' }] }
  const devices = [host('h', 'up'), sw, host('a', 'up'), host('draftOnly', 'unknown')]
  const networks = [{
    id: 'n1', name: '中心拓扑', deviceIds: ['h', 's', 'a'],
    links: [{ a: end('h'), b: { deviceId: 's', portId: 'p0' } }, { a: end('a'), b: { deviceId: 's', portId: 'p1' } }],
  }]
  const deleted = []
  let failNext = true
  const ui = await mount(t, {
    devices, networks, wiringDraft: { id: '', name: '', deviceIds: ['draftOnly'], links: [] },
    onDelete: async id => {
      if (failNext) {
        failNext = false
        throw new Error('接线数据已变更')
      }
      deleted.push(id)
    },
  })
  if (!ui) return
  const { click, find } = ui
  await click('[data-device-id=s] [data-testid=mt-device-delete]')
  assert.match(find('[data-device-id=s]').textContent, /确认删除「枢纽交换」.*一并解散组网「中心拓扑」.*清理 2 条接线/)
  await click('[data-device-id=s] [data-testid=mt-device-confirm]')
  assert.match(find('[role=alert]').textContent, /接线数据已变更/)
  assert.deepEqual(deleted, [])
  await click('[data-device-id=s] [data-testid=mt-device-confirm]')
  assert.deepEqual(deleted, ['s'])

  await click('[data-device-id=draftOnly] [data-testid=mt-device-delete]')
  assert.match(find('[data-device-id=draftOnly]').textContent, /同时从当前未保存组网草稿中移出/)
  await click('[data-device-id=draftOnly] [data-testid=mt-device-confirm]')
  assert.deepEqual(deleted, ['s', 'draftOnly'])
})

