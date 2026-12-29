import assert from 'node:assert/strict'
import test from 'node:test'
import { verificationNetworks, resolveVerificationNetwork } from '../src/execution/verification-networks.js'
import { resolveWiringPaths } from '../src/verification-paths.js'

const profiles = [
  { id: 'host1', name: 'host', host: { ip: '192.0.2.1' } },
  { id: 'ctl1', name: 'login1', array: { ip: '192.0.2.2' } },
  { id: 'ctl2', name: 'login2', array: { ip: '192.0.2.3' } },
]
const time = '2026-12-26T00:00:00Z'
const port = name => ({ id: name, name, link: 'unknown' })
const wire = (a, b, label) => {
  const end = ([deviceId, portId]) => ({ deviceId, portId })
  return { a: end(a), b: end(b), ...(label && { label, note: '随路径保存' }) }
}
const topology = () => ({
  revision: 1,
  devices: [
    { id: 'h', name: '负载机', kind: 'host', address: profiles[0].host.ip, hostDiscovery: { collectedAt: time },
      ports: [{ ...port('P0'), hostObserved: { collectedAt: time, link: 'up', name: 'ens2f0', ips: ['192.0.2.99'] } }, port('ens2f1')] },
    { id: 'a', name: '阵列', kind: 'array', address: profiles[1].array.ip,
      discovery: { collectedAt: time, profiles: profiles.slice(1).map(({ id, array }, i) => ({ id, ip: array.ip, controller: 'AB'[i] })) },
      ports: [{ ...port('IOM.H0.P0'), observed: { collectedAt: time, portId: '0xEE', slotPort: 'B3-0', linkStatus: 'LINK_UP' } }, port('A.IOM0.P0')] },
    { id: 's', kind: 'switch', name: '交换机', ports: ['in', 'out'].map(port) },
  ],
  networks: [{ id: 'lab', name: '双路径', deviceIds: ['h', 'a', 's'], links: [
    wire(['a', 'IOM.H0.P0'], ['s', 'out'], 'NVMe'),
    wire(['h', 'P0'], ['s', 'in']),
    wire(['a', 'A.IOM0.P0'], ['h', 'ens2f1']),
  ] }],
})
const selection = { host: 'h:host1', array: 'a:ctl1', revision: 1 }
const launch = (s, choice, envs = profiles) =>
  resolveVerificationNetwork({ read: async () => s }, { list: async () => envs }, 'network:lab', choice)

test('核验登录控独立于端口所属控，经交换机的路径由人工逐段选择，标签、备注和控制器保留在快照', async () => {
  const s = topology()
  const [network] = verificationNetworks(s, profiles)
  assert.deepEqual(network.targets.array.map(a => [a.login_controller, a.address]), [['A', '192.0.2.2'], ['B', '192.0.2.3']])
  const env = await launch(s, { ...selection, paths: { target: [0, 1], control: [2] } })
  assert.equal(env.network.array.login_controller, 'A')
  assert.deepEqual(env.network.links, network.links)
  assert.equal(env.network.links[0].label, 'NVMe')
  assert.equal(env.network.links[0].note, '随路径保存')
  assert.deepEqual(env.network.paths.target, {
    link_indices: [1, 0], host_nic: 'ens2f0', host_ip: '192.0.2.99', array_port: 'B.IOM3.P0', controller: 'B', port_id: '0xEE',
  })
  assert.deepEqual(env.network.paths.control, { link_indices: [2], array_port: 'A.IOM0.P0', controller: 'A', host_nic: 'ens2f1' })
  assert.equal(env.array.test_resources, undefined)
  const other = await launch(s, { ...selection, array: 'a:ctl2' })
  assert.equal(other.array.ip, '192.0.2.3')
  assert.equal(other.network.array.login_controller, 'B')
  assert.equal(other.network.paths, undefined)
  const paired = [{ id: 'ctl2', host: profiles[0].host, array: profiles[2].array }]
  const both = await launch(s, { revision: 1, host: 'h:ctl2', array: 'a:ctl2' }, paired)
  assert.equal(both.array.ip, '192.0.2.3')
  s.devices[1].discovery.profiles[1].ip = '192.0.2.11'
  await assert.rejects(launch(s, { ...selection, array: 'a:ctl2' }), /重新选择/)
})

test('只读本次采集的网口信息，路径不完整时不推断交换机转发关系', async () => {
  const s = topology()
  for (const paths of [{ target: [0] }, { target: [0, 1], control: [1] }, { target: [2, 0] }, { target: [3] }, { control: [1] }]) {
    await assert.rejects(launch(s, { ...selection, paths }), { statusCode: 409 })
  }
  s.devices[0].hostDiscovery.collectedAt = 'newer'
  const env = await launch(s, { ...selection, paths: { target: [0, 1] } })
  assert.equal(env.network.paths.target.host_nic, undefined)
  assert.equal(env.network.paths.target.host_ip, undefined)
  const selected = { host: { name: '负载机' }, array: { name: '阵列' } }
  const links = structuredClone(env.network.links)
  links[0].b.device = '第二台交换机'
  assert.match(resolveWiringPaths(links, { target: [0, 1] }, selected).issue, /没有连成/)
  links[2].a.device = '其他阵列'
  assert.match(resolveWiringPaths(links, { target: [2] }, selected).issue, /其他设备/)
})

test('手工 Link 只在选线时显示，过期采集不得变为手工状态，任务快照不携带手工值', async () => {
  const s = topology()
  const [host, array, sw] = s.devices
  sw.ports[0].link = 'up'
  sw.ports[1].link = 'down'
  host.ports[1].link = 'up'
  array.ports[1].link = 'up'
  const [network] = verificationNetworks(s, profiles)
  assert.deepEqual(network.links[0].b, { device: '交换机', role: 'switch', port: 'out', manual_link: 'down' })
  assert.equal(network.links[1].b.manual_link, 'up')
  assert.equal(network.links[2].b.manual_link, 'up')
  assert.equal(network.links[2].a.manual_link, undefined, '已采集阵列上缺少记录的端口仍为未知')
  const env = await launch(s, { ...selection, paths: { target: [0, 1] } })
  assert.doesNotMatch(JSON.stringify(env.network), /manual_link/)
  assert.deepEqual(env.network.links[0].b, { device: '交换机', role: 'switch', port: 'out' })
  for (const d of [host, array]) d.ports[0].link = 'up'
  host.hostDiscovery.collectedAt = array.discovery.collectedAt = 'newer'
  const [latest] = verificationNetworks(s, profiles)
  for (const end of [latest.links[0].a, latest.links[1].a]) {
    assert.equal(end.manual_link, undefined)
    assert.equal(end.link_status, undefined)
  }
})

test('同一物理口只带入唯一的业务地址，略过管理和链路本地地址', async () => {
  const s = topology()
  const addresses = s.devices[0].ports[0].hostObserved.ips
  const target = async () => (await launch(s, { ...selection, paths: { target: [1, 0] } })).network.paths.target
  addresses.push('fe80::1', '169.254.0.1', profiles[0].host.ip)
  assert.equal((await target()).host_ip, '192.0.2.99')
  addresses.push('2001:db8::1')
  assert.equal((await target()).host_ip, undefined)
  addresses.shift()
  assert.equal((await target()).host_ip, '2001:db8::1')
  addresses.pop()
  assert.equal((await target()).host_ip, undefined)
})

async function setupPanel(t, recovery) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const { createCaseVerificationPanel } = await import('../src/live-verification-view.js')
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const s = topology()
  s.networks.push({ ...structuredClone(s.networks[0]), id: 'other', name: '不同组网' })
  const starts = []
  let received = null
  const cases = ['one', 'two'].map(target_key => ({ target_key, hash: target_key }))
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (url.includes('/environments')) return Response.json({ environments: profiles, networks: verificationNetworks(s, profiles) })
    if (options.method === 'POST') {
      const body = JSON.parse(options.body)
      starts.push(body)
      const env = await launch(s, body.network_selection)
      received = { id: 'v1', run_id: 'run', mode: 'case', status: 'completed', environment: env,
        case_results: cases.map(c => ({ target_key: c.target_key, cleanup_verified: true, business_outcome: 'met' })),
        targets: cases.map(c => ({ target_key: c.target_key, case_hash: c.hash })),
        cleanup: { status: 'ok', network_check: { status: 'changed', checked: 1, unknown: 0,
          changes: [{ target: 'host', field: 'link', port: 'ens2f0', before: 'UP', after: 'DOWN' }], command_ids: ['cmd1'] } } }
      if (recovery) received.cleanup.network_check = recovery
      received.task_hints = body.task_hints
      return Response.json({ task: received })
    }
    return Response.json({ providers: [{ id: 'agent', registered: true }], case_hash: 'one', task: received })
  })
  const get = label => container.querySelector('[aria-label="' + label + '"]')
  const choose = async (label, value) => act(async () => {
    const el = get(label)
    el.value = value
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const button = label => get(label) || [...container.querySelectorAll('button')].find(el => el.textContent === label)
  const visible = el => Boolean(el && !el.closest('[hidden],details:not([open])'))
  const click = async label => act(async () => {
    const el = button(label)
    assert.equal(el?.disabled, false, label)
    assert.ok(visible(el), label + ' 必须可见')
    el.click()
  })
  const fold = async (title, expanded) => {
    const trigger = () => [...container.querySelectorAll('button[aria-expanded]')].find(b => b.textContent.startsWith(title))
    assert.ok(visible(trigger()), title)
    if ((trigger().getAttribute('aria-expanded') === 'true') !== expanded) await act(async () => trigger().click())
    const panel = document.getElementById(trigger().getAttribute('aria-controls'))
    assert.ok(panel, title + ' 关联的面板存在')
    assert.equal(visible(panel), expanded, title)
    assert.equal(trigger().getAttribute('aria-expanded'), String(expanded), title)
    return panel
  }
  async function render(n) {
    await act(async () => root.render(h(createCaseVerificationPanel(React), {
      cwd: '/demo', dataRoot: 'data', runId: 'run', cases: cases.slice(0, n), defaultProviderId: 'agent',
    })))
    await choose('本次核验环境', 'network:lab')
    await choose('组网存储阵列', 'a:ctl1')
  }
  const fill = async (field, value) => {
    await fold('核验条件', true)
    const el = get(field)
    assert.ok(visible(el), field)
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
      el.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  }
  return { s, starts, render, get, choose, button, click, fill, container, window, fold, visible,
    clearTask: () => { received = null } }
}

test('单条与批量在用例中直接选路，切换连接详情不丢路径，也不隐藏选路错误', async t => {
  const ui = await setupPanel(t)
  if (!ui) return
  const { render, starts, get, button, click, fold, visible, container } = ui
  for (const count of [1, 2]) {
    await render(count)
    const panel = container.querySelector('.cv-network')
    assert.ok(visible(panel))
    assert.ok(visible(get('组网存储阵列')))
    assert.ok(visible(button('重新读取组网')))
    assert.equal(visible(button('图上选线')), false)
    assert.equal(button('选择路径（3 条接线）').getAttribute('aria-expanded'), 'false')
    assert.equal(button('连接详情').getAttribute('aria-expanded'), 'false')
    assert.match((await fold('连接详情', true)).textContent, /登录 A 控.*192\.0\.2\.2.*login1/)
    await fold('选择路径', true)
    assert.equal(button('连接详情').getAttribute('aria-expanded'), 'false')
    await click('接线 1 目标路径')
    await fold('选择路径', false)
    const notice = panel.querySelector('[role=status]')
    assert.ok(visible(notice))
    assert.match(notice.textContent, /还需选择/)
    assert.equal(button(count === 1 ? '开始核验' : '核验所选 2 条').disabled, true)
    await fold('选择路径', true)
    await click('接线 2 目标路径')
    await click('接线 3 对照路径')
    await fold('连接详情', true)
    assert.equal(button('更改路径（3 条接线）').getAttribute('aria-expanded'), 'false')
    assert.equal(visible(button('图上选线')), false)
    assert.ok(visible(panel.querySelector('[data-testid=path-target]')))
    assert.ok(visible(panel.querySelector('[data-testid=path-control]')))
    assert.equal(get('主机业务网口').value, 'ens2f0')
    await click('互换目标与对照')
    assert.equal(get('主机业务网口').value, 'ens2f1')
    await click('清空选路')
    assert.equal(get('主机业务网口').value, '')
    assert.equal(starts.length, 0)
  }
})

test('核验接线清单与图使用同一双端状态，选择目标或对照路径不改变线色', async t => {
  const ui = await setupPanel(t)
  if (!ui) return
  const { s, render, click, container, fold } = ui
  const [host, array, sw] = s.devices
  sw.ports[1].link = 'up'
  host.ports[0].hostObserved.link = 'down'
  array.ports[1].observed = { collectedAt: time, portId: '0xEF', slotPort: 'A0-0', linkStatus: 'NOT_KNOWN' }
  host.ports[1].link = 'up'
  await render(1)
  await fold('选择路径', true)
  const states = selector => [...container.querySelectorAll(selector)].map(row => row.dataset.cableState)
  const rows = 'div[data-cable-state]'
  assert.deepEqual(states(rows), ['up', 'down', 'unknown'])
  const first = container.querySelector(rows).textContent
  assert.match(first, /采集 Up.*双端 Up.*手动 Up/)
  await click('图上选线')
  const ports = '.vn-map button[data-cable-state]'
  const expected = states(ports)
  assert.deepEqual([...expected].sort(), ['down', 'down', 'unknown', 'unknown', 'up', 'up'])
  await click('阵列 · IOM.H0.P0 · NVMe')
  await click('对照路径')
  assert.deepEqual(states(ports), expected)
  await click('接线清单')
  assert.deepEqual(states(rows), ['up', 'down', 'unknown'])
})

test('批量核验按所选接线填入条件，手工覆盖，单条可按端口身份复用，回看复查证据', async t => {
  const ui = await setupPanel(t)
  if (!ui) return
  const { s, starts, render, get, choose, button, click, fill, container, clearTask, fold } = ui
  await render(2)
  await fold('选择路径', true)
  await click('图上选线')
  await click('阵列 · IOM.H0.P0 · NVMe')
  await click('接线清单')
  assert.equal(button('接线 1 目标路径').getAttribute('aria-pressed'), 'true')
  assert.equal(button('核验所选 2 条').disabled, true)
  await click('接线 2 目标路径')
  await click('接线 3 对照路径')
  assert.equal(get('主机业务网口').value, 'ens2f0')
  assert.equal(get('主机业务 IP').value, '192.0.2.99')
  assert.equal(get('目标控制器').value, 'B')
  assert.equal(get('阵列业务端口').value, 'B.IOM3.P0')
  await fill('目标控制器', '1')
  await fill('阵列业务端口', '1控3槽0口')
  assert.equal(get('目标控制器').value, '1')
  await fill('阵列业务端口', 'A.IOM1.P0')
  assert.equal(get('目标控制器').value, 'A')
  assert.match(container.querySelector('[data-testid=task-hints]').textContent, /手动调整.*A.IOM1.P0/)
  await fill('目标控制器', 'B')
  assert.equal(get('阵列业务端口').value, '')
  await click('恢复目标路径参数')
  assert.equal(get('阵列业务端口').value, 'B.IOM3.P0')
  await fill('主机业务网口', 'bond0')
  await fill('阵列业务 IP', '192.0.2.76')
  await fill('阵列型号', 'Dorado')
  await click('清空选路')
  await click('接线 3 目标路径')
  await click('清空选路')
  await click('接线 1 目标路径')
  await click('接线 2 目标路径')
  assert.equal(get('主机业务网口').value, 'ens2f0')
  assert.equal(get('阵列业务 IP').value, '')
  assert.equal(get('阵列型号').value, 'Dorado')
  await fill('阵列型号', '')
  await fill('主机业务网口', 'bond0')
  assert.equal(get('主机业务 IP').value, '', '不把物理口的地址带到手填的其他接口上')
  await fill('主机业务 IP', '192.0.2.103')
  await click('接线 3 对照路径')
  await choose('组网存储阵列', 'a:ctl2')
  assert.equal(get('主机业务网口').value, 'bond0')
  assert.equal(get('目标控制器').value, 'B')
  await choose('组网存储阵列', 'a:ctl1')
  await click('核验所选 2 条')
  assert.deepEqual(starts[0].network_selection.paths, { target: [0, 1], control: [2] })
  assert.deepEqual(starts[0].task_hints, { host_nic: 'bond0', host_ip: '192.0.2.103', controller: 'B', array_port: 'B.IOM3.P0' })
  assert.match(container.textContent, /网络恢复核对 · 仍有变化/)
  assert.match(container.textContent, /UP → DOWN/)
  assert.doesNotMatch(container.textContent, /环境恢复 · 已核实/)
  clearTask()
  s.revision++
  s.networks[0].links.reverse()
  await render(1)
  await click('沿用上次路径')
  assert.equal(get('主机业务网口').value, 'ens2f0')
  assert.equal(get('接线 1 对照路径').getAttribute('aria-pressed'), 'true')
  await click('清空选路')
  assert.equal(get('主机业务网口').value, '')
  await fold('选择路径', true)
  await click('接线 1 目标路径')
  assert.equal(get('主机业务网口').value, 'ens2f1')
  assert.equal(get('目标控制器').value, 'A')
  await fill('主机业务网口', 'ens20')
  await click('接线 2 对照路径')
  assert.equal(get('主机业务网口').value, 'ens20')
  await click('接线 3 对照路径')
  assert.equal(get('主机业务网口').value, 'ens20')
  await click('恢复目标路径参数')
  // A fresh snapshot can change the cable order without changing its identity.
  s.networks[0].links.reverse()
  s.revision++
  await click('重新读取组网')
  assert.equal(get('接线 3 目标路径').getAttribute('aria-pressed'), 'true')
  assert.equal(get('主机业务网口').value, 'ens2f1')
  // Replacing the actual wire must not leave a stale target selected.
  s.devices[1].ports.push(port('IOM1.P1'))
  s.networks[0].links[2].a.portId = 'IOM1.P1'
  s.revision++
  await click('重新读取组网')
  assert.match(container.textContent, /所选接线已变化/)
  assert.equal(get('主机业务网口').value, '')
  assert.equal(button('开始核验').disabled, true)
  await click('清空选路')
  assert.equal(button('开始核验').disabled, false)
  await click('接线 1 目标路径')
  await click('接线 2 目标路径')
  await choose('本次核验环境', 'network:other')
  assert.equal(get('组网存储阵列').value, '')
  assert.equal(get('主机业务网口').value, '')
  assert.equal(button('沿用上次路径'), undefined)
  await choose('组网存储阵列', 'a:ctl1')
  assert.equal(get('阵列业务端口').value, '')
  await choose('本次核验环境', 'host1')
  assert.equal(get('主机业务网口').value, '')
  assert.equal(get('接线 1 目标路径'), null)
})

test('目标与对照可选各自的 VLAN 和 IP，切换与互换同步更新条件，复用时按当次地址重新解析', async t => {
  const ui = await setupPanel(t, { status: 'changed', checked: 2, unknown: 1, rows: [
    { port: 'bond0', target: 'host', field: 'link', roles: ['target', 'control'], before: 'UP', after: 'UP', status: 'unchanged' },
    { port: 'ens2f0', target: 'host', field: 'link', roles: ['target'], before: 'UP', after: 'DOWN', status: 'changed' },
    { port: 'A.IOM0.P0', target: 'array', field: 'link', roles: ['control'], before: 'UP', after: '未采到', unknown: true, status: 'unknown' },
  ] })
  if (!ui) return
  const { s, starts, render, get, choose, click, fill, container, window, clearTask, fold } = ui
  const host = s.devices[0]
  host.ports.forEach((p, i) => {
    p.hostObserved = { name: 'ens2f' + i, link: 'up', ips: [], bond: 'bond0', collectedAt: time }
  })
  host.hostDiscovery.logical = [
    { name: 'bond0', kind: 'bond', collectedAt: time, ips: [] },
    { name: 'bond0.100', kind: 'vlan', parent: 'bond0', collectedAt: time, ips: ['198.51.100.10', '198.51.100.11'] },
    { name: 'storage', kind: 'vlan', parent: 'bond0', collectedAt: time, ips: ['198.51.100.20'] },
  ]
  const select = async (role, text) => {
    const input = role + '业务接口'
    const option = [...get(input).options].find(opt => opt.textContent.endsWith(text))
    assert.ok(option, text)
    await choose(input, option.value)
  }
  await render(1)
  await fold('选择路径', true)
  await click('接线 1 目标路径')
  await click('接线 2 目标路径')
  assert.equal(get('主机业务 IP').value, '')
  await select('目标', '198.51.100.11')
  assert.equal(get('主机业务网口').value, 'bond0.100')
  await fill('阵列业务 IP', '203.0.113.10')
  await fill('主机业务 IP', '198.51.100.15')
  await select('目标', '198.51.100.20')
  assert.equal(get('主机业务 IP').value, '198.51.100.20')
  assert.equal(get('阵列业务 IP').value, '203.0.113.10')
  await click('接线 3 对照路径')
  await select('对照', '198.51.100.10')
  assert.match(container.textContent, /两条路径共用 bond0/)
  await click('互换目标与对照')
  assert.equal(get('主机业务网口').value, 'bond0.100')
  assert.equal(get('主机业务 IP').value, '198.51.100.10')
  assert.equal(get('阵列业务 IP').value, '')
  assert.equal(get('阵列业务端口').value, 'A.IOM0.P0')
  await click('互换目标与对照')
  await click('开始核验')
  assert.deepEqual(starts[0].network_selection.host_interfaces, {
    target: { nic: 'storage', ip: '198.51.100.20' }, control: { nic: 'bond0.100', ip: '198.51.100.10' },
  })
  assert.equal(starts[0].task_hints.host_nic, 'storage')
  const history = container.querySelector('[data-testid="case-attempt"]')
  assert.match(history.textContent, /ens2f0 → bond0 → storage/)
  const replay = history.querySelector('[data-testid="network-recovery"]').textContent
  assert.match(replay, /目标.*ens2f0.*UP → DOWN.*对照.*未采到.*共用.*bond0.*UP → UP/)
  assert.match(replay, /已核对 2 项 · 变化 1 项 · 未确认 1 项/)
  const store = window.localStorage
  assert.doesNotMatch(store.getItem(store.key(0)), /198\.51\.100\./)
  clearTask()
  host.hostDiscovery.logical[2].ips = ['198.51.100.30']
  s.revision++
  await render(1)
  await click('沿用上次路径')
  assert.equal(get('主机业务网口').value, 'storage')
  assert.equal(get('主机业务 IP').value, '198.51.100.30')
  assert.match(get('对照业务接口').selectedOptions[0].textContent, /bond0\.100.*请选择业务 IP/)
  await choose('目标业务接口', '')
  assert.equal(get('主机业务网口').value, '', '不同 VLAN 不能默认将物理接线口用作业务口')
  assert.equal(get('主机业务 IP').value, '')
})

test('沿用旧路径时只要求重选消失的 VLAN，保留接线与另一侧接口，互换不绕过核对', async t => {
  const ui = await setupPanel(t)
  if (!ui) return
  const { s, starts, render, get, choose, button, click, container, clearTask, fold } = ui
  const host = s.devices[0]
  host.ports.forEach((p, i) => {
    p.hostObserved = { name: 'ens2f' + i, link: 'up', ips: [], bond: 'bond0', collectedAt: time }
  })
  host.hostDiscovery.logical = [
    { name: 'bond0', kind: 'bond', collectedAt: time, ips: [] },
    { name: 'bond0.100', kind: 'vlan', parent: 'bond0', collectedAt: time, ips: ['198.51.100.10'] },
    { name: 'bond0.200', kind: 'vlan', parent: 'bond0', collectedAt: time, ips: ['198.51.100.20'] },
  ]
  const select = (label, nic) => choose(label, [...get(label).options].find(o => o.textContent.startsWith(nic)).value)
  await render(1)
  await fold('选择路径', true)
  await click('接线 1 目标路径')
  await click('接线 2 目标路径')
  await click('接线 3 对照路径')
  await select('目标业务接口', 'bond0.100')
  await select('对照业务接口', 'bond0.200')
  await click('开始核验')
  clearTask()
  host.hostDiscovery.logical.splice(1, 1)
  s.revision++
  await render(1)
  await click('沿用上次路径')
  assert.equal(button('开始核验').disabled, true)
  assert.match(container.textContent, /目标.*bond0\.100.*重新选择/)
  assert.equal(get('主机业务网口').value, '')
  assert.equal(get('主机业务 IP').value, '')
  await click('互换目标与对照')
  assert.equal(button('开始核验').disabled, true)
  assert.match(container.textContent, /对照.*bond0\.100.*重新选择/)
  assert.equal(get('主机业务网口').value, 'bond0.200')
  await select('对照业务接口', 'bond0.200')
  await click('开始核验')
  assert.deepEqual(starts[1].network_selection.paths, { target: [2], control: [0, 1] })
  assert.equal(starts[1].network_selection.host_interfaces.target.nic, 'bond0.200')
  assert.equal(starts[1].network_selection.host_interfaces.control.nic, 'bond0.200')
})
