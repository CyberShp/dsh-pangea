import test from 'node:test'
import assert from 'node:assert/strict'
import { createManualTopology } from '../src/manual-topology-view.js'

const end = (deviceId, i) => ({ deviceId, portId: 'p' + i })
const wire = (from, i, to, j) => ({ a: end(from, i), b: end(to, j) })

function lab(extraHosts) {
  // All devices reuse the same port IDs. Lines #02 and #05 share a group,
  // run in opposite directions and have nonconsecutive network indices.
  const ports = (prefix, count, down) => Array.from({ length: count }, (_, i) =>
    ({ id: 'p' + i, name: prefix + i, link: i === down ? 'down' : 'up' }))
  const host = i => ({ id: 'h' + i, kind: 'host', name: 'Host-' + i, ports: ports('eth', 4) })
  const devices = [host(1), host(2),
    { id: 's', name: 'Leaf', kind: 'switch', ports: ports('25GE1/0/', 6 + extraHosts, 3) },
    { id: 'd', name: 'Dorado', kind: 'array', ports: ports('A.IOM0.P', 4, 2),
      slots: [{ name: 'A.IOM0', type: '25GE', portIds: ['p0', 'p1', 'p2', 'p3'] }] }]
  const links = [wire('h2', 0, 's', 1), wire('h1', 0, 's', 2), wire('s', 4, 'd', 0),
    wire('h2', 1, 'd', 1), { ...wire('s', 3, 'h1', 1), label: '业务', note: '反向登记' }]
  for (let i = 0; i < extraHosts; i++) {
    const device = host(i + 3)
    devices.push(device)
    links.push(wire(device.id, 0, 's', 6 + i))
  }
  return { revision: 5, devices, networks: [{ id: 'n', name: '多设备', deviceIds: devices.map(d => d.id), links }] }
}

async function mount(t, extraHosts = 0, extraWires = []) {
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
  const state = lab(extraHosts)
  state.networks[0].links.push(...extraWires)
  const original = structuredClone(state.networks[0])
  const Component = createManualTopology(React, async (url, options) => {
    assert.ok(url.endsWith('/manual-topology'), '手动接线无需探测')
    if (options.body) Object.assign(state, JSON.parse(options.body), { revision: state.revision + 1 })
    return structuredClone(state)
  })
  await act(async () => root.render(React.createElement(Component, { pane: 'networks', visible: true })))
  const all = selector => [...document.querySelectorAll(selector)]
  const find = selector => document.querySelector(selector)
  const button = name => all('button').find(el => el.textContent.trim() === name || el.getAttribute('aria-label') === name)
  const click = target => act(async () => {
    const el = typeof target === 'string' ? button(target) : target
    assert.equal(el?.disabled, false, '按钮不可用 ' + (el?.outerHTML || target))
    el.click()
  })
  const select = (label, value) => act(async () => {
    const el = find('select[aria-label="' + label + '"]')
    assert.equal(el?.disabled, false, label)
    el.value = value
    assert.equal(el.value, value)
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const search = term => act(async () => {
    const input = find('[aria-label="搜索接线"]')
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, term)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  const groups = () => all('.bo-canvas [data-group]')
  const group = number => groups().find(el => el.dataset.wires.split(' ').includes(number))
  const units = () => all('.tm-map .tm-unit').map(el => el.dataset.tmDevice).sort()
  const entries = () => all('.ts-dock .ts-entry')
  const socket = key => find('button[data-tm-port="' + key + '"]')
  return { state, original, click, button, find, select, search, groups, group, entries, units, socket }
}

test('八台设备默认按组展示，异常组按线计数，逐线和自动模式可往返', async t => {
  const ui = await mount(t, 4)
  if (!ui) return
  const { find, click, select, groups, group, units, state } = ui
  assert.ok(find('.bo-overview'))
  assert.equal(find('select[aria-label="拓扑展示"]').value, 'auto')
  assert.equal(groups().length, 8)
  assert.equal(group('#02'), group('#05'))
  assert.match(group('#02').textContent, /2 根.*1 DOWN/)
  await click('只看异常组 · 1')
  assert.equal(groups().length, 1)
  assert.ok(group('#05'))
  await click('全部设备')
  await select('拓扑展示', 'wires')
  assert.equal(find('.bo-overview'), null)
  assert.equal(units().length, 8)
  await select('拓扑展示', 'groups')
  assert.equal(groups().length, 8)
  await select('拓扑展示', 'auto')
  assert.equal(groups().length, 8)
  assert.equal(state.revision, 5)
})

test('局部只展示本组接线，反向接线按全局线号删除、撤销，切到占用口可定位其他组', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { group, click, units, entries, socket, find, state, original } = ui
  await click(group('#02'))
  assert.deepEqual(units(), ['h1', 's'])
  assert.deepEqual(entries().map(el => el.querySelector('b').textContent), ['#02', '#05'])
  assert.ok(socket('s/p4').matches('.tm-other'))
  assert.match(socket('s/p4').title, /#03/)
  await click(entries()[1])
  assert.match(find('.ts-dock').textContent, /#05.*反向登记/)
  await click('删除接线')
  assert.match(find('.ts-head [role=status]').textContent, /25GE1\/0\/3.*eth1/)
  assert.deepEqual(state.networks, [original])
  await click('撤销')
  assert.match(socket('s/p3').title, /#05/)
  await click(socket('s/p4'))
  assert.deepEqual(units(), ['d', 's'])
  assert.match(find('.ts-dock').textContent, /接线详情.*#03.*Dorado/)
  await click('返回线束总览')
  assert.ok(group('#05'))
  assert.equal(state.revision, 5)
})

test('线表搜索保留原线号，取消改接后可重新选择，保存只更新反向接线的登记对端', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { find, click, search, units, button, state, original } = ui
  await click('线表')
  await search('反向登记')
  assert.equal(find('.ts-list [data-wire]').dataset.wire, '05')
  await click(find('.ts-list [data-wire="05"]'))
  assert.deepEqual(units(), ['h1', 's'])
  const target = id => find('[data-tp-port="h1/' + id + '"]')
  await click('编辑对端')
  assert.match(find('.ts-dock').textContent, /预览改接 #05/)
  assert.equal(target('p0').disabled, true)
  await click(target('p2'))
  await click('取消')
  assert.equal(button('保存组网'), undefined)
  await click('编辑对端')
  assert.equal(button('应用到草稿').disabled, true)
  await click(target('p3'))
  await click('应用到草稿')
  assert.deepEqual(state.networks, [original])
  await click('保存组网')
  original.links[4].b = end('h1', 3)
  assert.deepEqual(state.networks, [original])
  assert.equal(state.revision, 6)
})

test('从线束总览选择未接线的两台设备，跨组占用不可重接，取消后可登记空闲 DOWN 口', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { button, select, click, socket, units, find, original, state } = ui
  await click('选择两端接线')
  await select('选择本端设备', 'h1')
  await select('选择对端设备', 'h1')
  assert.equal(button('打开卡槽图').disabled, true)
  await select('选择对端设备', 'd')
  await click('打开卡槽图')
  assert.deepEqual(units(), ['d', 'h1'])
  assert.ok(socket('d/p0').matches('.tm-other'))
  assert.equal(socket('d/p2').dataset.signal, 'down')
  await click(socket('h1/p2'))
  assert.equal(socket('d/p0').disabled, true)
  assert.equal(socket('h1/p3').disabled, true)
  await click('取消接线')
  assert.equal(button('保存组网'), undefined)
  await click(socket('d/p2'))
  await click(socket('h1/p3'))
  assert.match(find('.ts-dock').textContent, /接线详情.*#06.*端口 Down/)
  assert.deepEqual(state.networks, [original])
  await click('保存组网')
  assert.deepEqual(state.networks, [{ ...original, links: [...original.links, wire('d', 2, 'h1', 3)] }])
  assert.equal(state.devices.find(d => d.id === 'd').ports[2].link, 'down')
})

test('总览按原线号搜索，换组清空接线起点并切换到新设备的原始线号', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { search, group, groups, button, click, entries, socket, units, find, state, original } = ui
  await search('#05')
  assert.equal(groups().length, 1)
  await click(group('#05'))
  assert.deepEqual(entries().map(el => el.querySelector('b').textContent), ['#05'])
  await click(entries()[0])
  assert.match(find('.ts-dock .mt-delete-wire').getAttribute('aria-label'), /#05.*25GE1\/0\/3.*eth1/)
  await click(socket('h1/p2'))
  assert.equal(socket('h1/p2').dataset.ready, 'start')
  await click('下一组 ›')
  assert.equal(button('取消接线'), undefined)
  assert.equal(find('[aria-label="搜索接线"]').value, '')
  assert.deepEqual(units(), ['h2', 's'])
  await click(socket('h2/p2'))
  assert.equal(socket('h2/p2').dataset.ready, 'start')
  await click('取消接线')
  await click(socket('s/p1'))
  assert.match(find('.ts-dock').textContent, /接线详情.*#01.*Host-2/)
  assert.deepEqual(state.networks, [original])
  assert.equal(button('保存组网'), undefined)
})

test('旧登记不同组各缺少一个端口，逐条切换详情时同步显示对应设备对', async t => {
  const ui = await mount(t, 0, [wire('h1', 3, 's', 99), wire('h2', 3, 'd', 99)])
  if (!ui) return
  const { click, find, units, button, state, original } = ui
  await click('缺失端口 · 2')
  assert.deepEqual(units(), ['h1', 's'])
  assert.match(find('.ts-dock').textContent, /#06.*端口缺失.*Host-1.*Leaf/)
  await click('下一条接线')
  assert.deepEqual(units(), ['d', 'h2'])
  assert.match(find('.ts-dock').textContent, /#07.*端口缺失.*Host-2.*Dorado/)
  assert.equal(button('编辑对端'), undefined)
  await click('删除接线')
  assert.match(find('.ts-head [role=status]').textContent, /Host-2.*eth3.*p99/)
  await click('撤销')
  assert.deepEqual(state.networks, [original])
})

test('分区内查看设备与线束清单，离开局部保留分区，跨区搜索可直接打开全局线号', async t => {
  const ui = await mount(t, 5)
  if (!ui) return
  const { click, find, groups, search, units, group } = ui
  const current = () => find('[aria-label="切换分区"]').value
  const first = current()
  assert.match(first, /^switch:/)
  assert.ok(groups().length > 0 && groups().length <= 8)
  await click('线束清单')
  await click(find('.bo-list [data-group]'))
  await click('返回线束总览')
  assert.ok(find('.bo-list'))
  assert.equal(current(), first)
  await click('返回图示')
  assert.equal(current(), first)
  await search('#04')
  assert.equal(groups().length, 1)
  await click(group('#04'))
  assert.deepEqual(units(), ['d', 'h2'])
})

test('超过二十台自动展示分区总览，手动切到全图再还原，聚焦设备跨区汇总', async t => {
  const ui = await mount(t, 17)
  if (!ui) return
  const { click, find, select, group, state } = ui
  assert.ok(find('[data-zone]'))
  assert.equal(find('.bo-canvas'), null)
  await select('拓扑展示', 'groups')
  assert.ok(find('.bo-canvas'))
  await select('拓扑展示', 'auto')
  assert.ok(find('[data-zone]'))
  await click(find('[data-zone]'))
  await select('聚焦设备', 'h19')
  assert.ok(group('#22'))
  await click('分区总览')
  await click('只看异常组 · 1')
  assert.match(find('.bo-count').textContent, /^1 组 · 2 根/)
  assert.equal(state.revision, 5)
})

test('从端口面板删除聚焦设备后，原视图失效时仍渲染其余设备的总览', async t => {
  const ui = await mount(t, 1)
  if (!ui) return
  const { click, find, groups } = ui
  await click('聚焦 Host-3')
  await click('查看端口')
  await click('删除设备 Host-3')
  await click('确认删除')
  assert.ok(find('.bo-canvas'))
  assert.equal(groups().length, 4)
})
