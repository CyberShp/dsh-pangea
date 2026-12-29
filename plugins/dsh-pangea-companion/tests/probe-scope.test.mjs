import test from 'node:test'
import assert from 'node:assert/strict'
import { createPeerReview } from '../src/switch-peer-view.js'
import { findDirectPeers } from '../src/switch-peers.js'

const a = { deviceId: 'h', portId: 'j' }
const b = { deviceId: 'a', portId: 'k' }
const collectedAt = '2026-12-25T00:00:00.000Z'
const source = { id: 'h', name: 'H', kind: 'host', hostDiscovery: { collectedAt, profile: { id: 'p', ip: '192.0.2.1' } },
  ports: [{ id: 'j', name: 'eno1', link: 'up', hostObserved: { name: 'eno1', kind: 'physical', link: 'up', collectedAt } }] }
const receiver = { id: 'a', name: 'A', kind: 'array', discovery: { collectedAt,
  profiles: [{ id: 'd', ip: '192.0.2.2', controller: 'A' }], controllers: ['A'] },
  ports: [{ id: 'k', name: 'A.IOM0.P0', link: 'up', observed: { slotPort: 'A0-0', nic: 'eth0', linkStatus: 'LINK_UP', collectedAt } }] }
const approved = { allowed: true, preselected: true, revision: '1' }
const policy = { 'h/j': { ...approved, preselected: false }, 'a/k': approved }

async function mount(t) {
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
  const Review = createPeerReview(React)
  const events = []
  const render = props => act(async () => root.render(React.createElement(Review, {
    devices: [source, receiver], revision: 1, links: [], rows: [{ a, status: 'unresolved', canProbe: true }],
    probePolicy: policy, onDiscover: data => events.push(data), onLocate: d => events.push(d.id),
    onProbe: ports => { events.push(ports) }, ...props,
  })))
  const find = selector => document.querySelector(selector)
  const button = text => [...document.querySelectorAll('button')].find(node => node.textContent === text)
  const click = selector => act(async () => (selector.startsWith('[') ? find(selector) : button(selector)).click())
  return { render, find, button, click, events }
}

test('未选测试口时仅查邻居，手选范围仅本轮生效，映射或策略变化清除范围', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find, click, events } = ui
  await render()
  const all = () => find('[data-testid=discover-all]').checked
  assert.equal(all(), false)
  await click('开始自动发现')
  await click('[data-testid=discover-all]')
  assert.equal(find('[data-testid=discover-port]').checked, true)
  await click('开始自动发现')
  const changed = structuredClone(receiver)
  changed.ports[0].observed.nic = 'eth7'
  await render({ devices: [source, changed] })
  assert.equal(all(), false)
  await click('[data-testid=discover-port]')
  assert.equal(all(), true)
  await render({ devices: [source, changed], probePolicy: { ...policy, 'a/k': { ...approved, revision: '2' } } })
  assert.equal(all(), false)
  await render({ probePolicy: { ...policy, 'h/j': approved } })
  assert.equal(all(), true)
  assert.match(find('.sp-scope-list').textContent, /默认勾选/)
  assert.doesNotMatch(find('.sp-scope-list').textContent, /授权/)
  await click('[data-testid=discover-passive]')
  await click('开始自动发现')
  assert.deepEqual(events, [{ ports: [], passiveOnly: true }, { ports: [a], passiveOnly: false }, { ports: [], passiveOnly: true }])
})

test('没有可监听口仍能打开逐口面板查看原因，跳转设备，复测须显式选择端口', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find, button, click, events } = ui
  await render({ probePolicy: { ...policy, 'a/k': { allowed: false, reason: '管理路径受保护' } } })
  await click('逐口探测')
  assert.match(find('.sp-inventory').textContent, /管理路径受保护/)
  assert.equal(button('开始探测').disabled, true)
  await click('[aria-label="查看设备 A"]')
  await render()
  await click('逐口探测')
  assert.equal(button('开始探测').disabled, true)
  await click('[aria-label^="探测 H"]')
  await click('开始探测')
  assert.deepEqual(events, ['a', [a]])
})

test('邻居 MAC 命中 sysshowport 映射口后显示候选，逐口探测可选该主机口', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find, button, click, events } = ui
  const devices = structuredClone([source, receiver])
  const mac = '02:00:00:00:11:04'
  devices[0].ports[0].hostObserved.neighborMac = mac
  Object.assign(devices[1].ports[0].observed, { nic: 'eth-s4', nicMapping: 'sysshowport', mac })
  await render({ devices, rows: findDirectPeers(devices) })
  assert.match(find('.sp-inventory').textContent, /eth-s4 · 可监听/)
  assert.ok(find('.sp-row[data-state=candidate]'))
  await click('逐口探测')
  await click('[aria-label^="探测 H"]')
  assert.equal(button('开始探测').disabled, false)
  await click('开始探测')
  assert.deepEqual(events, [[a]])
})

test('ARP 争用保留冲突提示，不预选接线，只有预检合格的主机口可复测', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find, button, click, events } = ui
  const devices = structuredClone([source, receiver])
  const [host, array] = devices
  const mac = '02:00:00:00:11:04'
  array.ports[0].observed.mac = mac
  host.ports[0].hostObserved.neighborMac = mac
  host.ports.push({ ...host.ports[0], id: 'j2', name: 'eno2', hostObserved: { ...host.ports[0].hostObserved, name: 'eno2' } })
  const rows = findDirectPeers(devices)
  assert.ok(rows.every(r => r.status === 'conflict' && r.canProbe))
  const allow = { ...policy, 'h/j2': policy['h/j'] }
  await render({ devices, rows, probePolicy: allow })
  assert.match(find('.sp-probe').textContent, /2 个可探测主机口/)
  assert.match(find('.sp-inventory').textContent, /ARP .*线索冲突/)
  assert.equal(find('.sp-row[data-state=conflict] input'), null)
  assert.equal(button('加入组网草稿').disabled, true)
  await render({ devices, rows, probePolicy: { ...allow, 'h/j2': { allowed: false, reason: '保护' } } })
  await click('逐口探测')
  assert.equal(find('[aria-label*="探测 H · eno2"]'), null)
  await click('[aria-label^="探测 H"]')
  await click('开始探测')
  assert.deepEqual(events, [[a]])
})

test('纯直连自动发现仅预选确认接线，覆盖不全的候选不继承旧勾选', async t => {
  const ui = await mount(t)
  if (!ui) return
  const { render, find } = ui
  await render()
  await render({ probe: { automatic: true }, rows: [{ a, b, status: 'matched' }] })
  assert.equal(find('.sp-row input').checked, true)
  await render({ revision: 2, probe: { automatic: true }, rows: [{ a, b, status: 'candidate', incomplete: true }] })
  assert.equal(find('.sp-row input').checked, false)
})
