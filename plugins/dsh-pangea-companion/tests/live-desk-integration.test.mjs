import assert from 'node:assert/strict'
import test from 'node:test'
import { createLiveVerificationWorkspace } from '../src/live-verification-view.js'

async function setup(t) {
  let Window
  try {
    ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    t.skip('React DOM test dependencies not installed')
    return
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const Workspace = createLiveVerificationWorkspace(React)
  const fixture = { id: 'lv-one', run_id: 'run-one', name: '主机核验', mode: 'direct_risk', status: 'completed',
    environment: { id: 'lab', name: '测试环境' } }
  const environments = []
  const verifications = []
  const consumed = []
  const Desk = ({ initialKind, initialTask, visible, cwd, dataRoot, onManage }) =>
    h('div', { className: 'ed-main', 'data-kind': initialKind, 'data-scope': [cwd, dataRoot].join('|'),
      'data-task': initialTask?.id, 'data-run': initialTask?.run_id, 'data-visible': visible },
    h('button', { onClick: () => onManage(fixture) }, '管理当前任务'))
  const render = overrides => act(async () => root.render(h(Workspace, {
    ExecutionDesk: Desk, cwd: '/demo', dataRoot: 'data',
    onOpenEnvironment: patch => environments.push(patch), onOpenVerification: patch => verifications.push(patch),
    onConsumeDraft: id => consumed.push(id), ...overrides,
  })))
  const find = selector => container.querySelector(selector)
  const desk = () => find('.ed-shell > .ed-main')
  const click = (name, selector = 'button') => act(async () => {
    const button = [...container.querySelectorAll(selector)].find(el => el.textContent.trim() === name)
    assert.equal(button?.disabled, false, 'missing or disabled: ' + name)
    button.click()
  })
  const select = (name, value) => act(async () => {
    const el = find('select[aria-label="' + name + '"]')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  return { act, fixture, render, find, desk, click, select, consumed, environments, verifications }
}

test('核验工作台独占列表读取，设备和新增环境跳至独立页面，管理与新建保留任务定位', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { fixture, render, find, desk, click, select, consumed, environments } = ui
  const started = { ...fixture, id: 'lv-new', status: 'preflight' }
  const requests = []
  let rows = [fixture.environment]
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const body = options.body && JSON.parse(options.body)
    const key = body?.action || searchParams.get('verify_id') || searchParams.get('view') || pathname.split('/').pop()
    requests.push({ key, signal: options.signal, body })
    switch (key) {
      case 'summary': return Response.json({ tasks: [fixture], providers: [{ id: 'demo', registered: true }] })
      case 'environments': return Response.json({ environments: rows })
      case 'expert': return Response.json({})
      case 'all': return Response.json({ tasks: [], builds: [{ id: 'pkg', status: 'pushed', items: [{}] }] })
      case 'models': return Response.json({ status: 'ok', provider_id: 'demo', catalog_id: 'model-list',
        current_model: 'fixture', models: [{ id: 'fixture' }] })
      case 'start': return Response.json({ task: started })
      case fixture.id: return Response.json({ task: fixture, transcript: [] })
      default: throw new Error('Unexpected request ' + key)
    }
  })
  await render()
  assert.equal(find('.vd-bar [role=tablist]'), null)
  assert.doesNotMatch(find('.vd-bar').textContent, /环境管理/)
  assert.equal(desk().dataset.kind, 'live')
  assert.equal(desk().dataset.scope, '/demo|data')
  assert.equal(requests.some(r => r.key === 'summary'), false)
  await click('管理当前任务')
  assert.ok(find('[data-testid=lv-detail-view]'))
  await click('返回执行工作台')
  assert.equal(desk().dataset.task, fixture.id)
  assert.ok(requests.find(r => r.key === 'summary').signal.aborted)
  assert.ok(requests.find(r => r.key === fixture.id).signal.aborted)
  await click('新建真机核验')
  assert.ok(find('[data-testid=lv-create-form]'))
  await click('返回执行工作台')
  assert.equal(desk().dataset.task, fixture.id)
  await click('核验任务')
  assert.ok(find('[data-testid=lv-task-list]'))
  assert.doesNotMatch(find('.vd-bar').textContent, /环境管理/)
  await click('测试环境')
  assert.deepEqual(environments, [{ mode: 'view_environment', environmentId: fixture.environment.id }])
  assert.equal(find('[data-testid=lv-environments-tab]'), null)
  await click('执行工作台')
  await click('新建真机核验')
  await select('选择已打桩任务', 'build:pkg')
  await select('目标真机环境', 'lab')
  await click('启动真机核验')
  assert.equal(requests.find(r => r.key === 'start').body.fault_injection_build_id, 'pkg')
  assert.equal(desk().dataset.task, started.id)
  assert.equal(desk().dataset.run, started.run_id)
  assert.equal(requests.some(r => r.key === started.id), false)
  await render({ visible: false })
  assert.equal(desk().dataset.visible, 'false')
  await render({ draft: { requestId: 8, mode: 'view_verification', verifyId: fixture.id } })
  assert.deepEqual(consumed, [8])
  assert.ok(find('[data-testid=lv-detail-view]'))
  await click('返回列表')
  assert.ok(find('[data-testid=lv-task-list]'))
  await render({ cwd: '/other' })
  assert.equal(desk().dataset.task, undefined)
  rows = []
  await click('新建真机核验')
  await click('去新增环境')
  assert.deepEqual(environments.at(-1), { mode: 'configure_environment' })
  assert.ok(find('[data-testid=lv-create-form]'))
  assert.equal(find('[role=dialog]'), null)
})

test('环境管理独立加载，跨页定位等待首个响应，刷新或删除后不误选其他设备，核验链接返回原任务', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { act, fixture, render, find, desk, click, consumed, environments, verifications } = ui
  const target = { ...fixture.environment, host: { ip: '192.0.2.35', port: 22 } }
  const others = Array.from({ length: 24 }, (_, i) => ({ id: 'other-' + i, name: '实验室 ' + (i + 1) }))
  const first = Promise.withResolvers()
  let rows = [...others, target]
  const locks = { 'env:other-0': { verify_id: 'lv-active' } }
  const requests = []
  const probes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const body = options.body && JSON.parse(options.body)
    const key = body?.action || searchParams.get('view') || pathname.split('/').pop()
    requests.push(key)
    if (key === 'summary') return Response.json({ tasks: [fixture], locks })
    if (key === 'environments') {
      await first.promise
      return Response.json({ environments: rows, locks })
    }
    if (key === 'test') {
      probes.push(body.endpoint)
      return Response.json({ result: target.host })
    }
    throw new Error('Unexpected request ' + key)
  })
  const show = draft => render({ standaloneEnvironments: true, draft })
  const destination = { mode: 'view_environment', environmentId: target.id, requestId: 1 }
  const inspector = () => find('[aria-label=环境概览]')
  const refresh = () => click('', '[aria-label=刷新环境]')
  await render({ standaloneEnvironments: true, draft: destination, visible: false })
  assert.deepEqual(consumed, [])
  await show(destination)
  assert.ok(find('[data-testid=environment-management-workspace]'))
  assert.equal(find('.vd-bar h2').textContent, '环境管理')
  assert.equal(find('[role=tablist], [data-testid=lv-knowledge-strip], [data-testid=lv-open-trainer-btn]'), null)
  assert.equal(desk(), null)
  assert.deepEqual(requests.sort(), ['environments', 'summary'])
  await show()
  await act(async () => first.resolve())
  assert.match(inspector().textContent, /测试环境/)
  assert.match(find('.pangea-lv-page').textContent, /第 2 \/ 2 页/)
  await click('测主机')
  assert.deepEqual(probes, [{ kind: 'host', environment_id: target.id }])
  assert.match(find('[role=status]').textContent, /直连测试成功/)
  await click('编辑')
  assert.equal(find('[aria-label=编辑直连环境] input').value, target.name)
  await click('关闭')
  rows = [target, ...others]
  await refresh()
  assert.match(find('.pangea-lv-page').textContent, /第 1 \/ 2 页/)
  assert.equal(find('tr[aria-selected=true] .lv-preview').textContent, target.name)
  await click(fixture.name, '.lv-inspector button')
  await click('占用中', '.lv-lock button')
  await click('lv-active', '.lv-inspector button')
  assert.deepEqual(verifications, [fixture.id, 'lv-active', 'lv-active'].map(verifyId => ({ mode: 'view_verification', verifyId })))
  assert.equal(find('[data-testid=lv-detail-view]'), null)
  await show({ ...destination, requestId: 2 })
  rows = others
  await refresh()
  assert.equal(inspector(), null)
  assert.equal(find('tr[aria-selected=true]'), null)
  assert.match(find('[data-testid=lv-environments-tab]').textContent, /未找到指定环境/)
  await click('实验室 2')
  rows = [target, ...others]
  await refresh()
  assert.match(inspector().textContent, /实验室 2/)
  const configure = { mode: 'configure_environment', requestId: 3 }
  await show(configure)
  assert.ok(find('[aria-label=新增直连环境]'))
  await click('关闭')
  await show(configure)
  assert.equal(find('[aria-label=新增直连环境]'), null)
  await click('新增直连环境')
  assert.ok(find('[aria-label=新增直连环境]'))
  assert.deepEqual(consumed, [1, 2, 3])
  assert.deepEqual(environments, [])
  assert.ok(requests.every(key => ['environments', 'summary', 'test'].includes(key)))
})

test('环境按系列加载四张离线设备图，切换环境后迟到的连接结果不会覆盖当前设备', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { act, click, select, find, render } = ui
  const rows = ['2288H', 'TaiShan', 'DP', ''].map((series, i) => ({
    id: 'lab-' + i, name: '实验室 ' + i,
    host: { ip: '192.0.2.' + (i + 1), device_series: series },
    array: { ip: '192.0.2.20', device_series: 'OceanStor' },
  }))
  const probe = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.body) {
      assert.deepEqual(JSON.parse(options.body), { action: 'test', endpoint: { kind: 'host', environment_id: 'lab-0' } })
      await probe.promise
      return Response.json({ result: rows[0].host })
    }
    return Response.json(url.includes('environments') ? { environments: rows } : { tasks: [] })
  })
  await render({ standaloneEnvironments: true })
  await click('直连配置')
  const host = () => find('.lv-device[data-kind=host] img')
  const array = find('.lv-device[data-kind=array] img')
  const images = new Set([host().src, array.src])
  assert.match(host().alt, /华为 FusionServer Pro 2288H V6（32 DIMM）/)
  assert.equal(find('.lv-device[data-kind=host] .lv-series').textContent, 'FusionServer Pro')
  const search = find('input[aria-label=搜索环境]')
  for (const query of ['fusionserver pro', '2288H', '华为 FusionServer Pro 2288H', '2288H V6', '']) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(search), 'value').set.call(search, query)
      search.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    assert.equal(find('.lv-entries tbody').children.length, query ? 1 : rows.length)
    assert.equal(find('.lv-device[data-kind=host]').dataset.series, '2288H')
  }
  assert.match(array.alt, /OceanStor/)
  await click('测主机')
  assert.equal(find('.lv-device button').disabled, true)
  await click('实验室 1')
  await act(async () => probe.resolve())
  assert.equal(find('.lv-device [role=status]'), null)
  assert.equal(find('.lv-device button').disabled, false)
  assert.match(host().alt, /TaiShan/)
  images.add(host().src)
  await click('实验室 2')
  assert.match(host().alt, /DP2220/)
  images.add(host().src)
  assert.equal(images.size, 4)
  for (const src of images) assert.equal(src.startsWith('data:image/webp;base64,'), true)
  await click('编辑')
  assert.equal(find('select[aria-label=主机系列]').value, 'DP')
  await select('主机系列', 'TaiShan')
  assert.ok(find('.lv-product-editor [title*="TaiShan"]'))
  await click('取消')
  assert.match(host().alt, /DP2220/)
  await click('实验室 3')
  assert.match(host().alt, /未指定系列/)
  assert.ok(find('.lv-device[data-kind=host] .lv-example'))
})


test('空环境页点设备只预填对应系列，取消不写入配置', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { click, find, render } = ui
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.body) writes.push(url)
    return Response.json(url.includes('environments') ? { environments: [] } : { tasks: [] })
  })
  await render({ standaloneEnvironments: true })
  await click('直连配置')
  const value = label => find('select[aria-label="' + label + '"]').value
  for (const series of ['2288H', 'TaiShan', 'DP', 'OceanStor']) {
    const array = series === 'OceanStor'
    const label = series === '2288H' ? 'FusionServer Pro' : series
    await click(label + (array ? '存储阵列' : '测试主机'), '.lv-products button')
    assert.equal(find('select[aria-label=主机系列] option[value="2288H"]').textContent, 'FusionServer Pro')
    assert.equal(value('主机系列'), array ? '' : series)
    assert.equal(value('阵列系列'), array ? series : '')
    await click('取消')
  }
  await click('新增直连环境')
  assert.equal(value('主机系列') + value('阵列系列'), '')
  assert.deepEqual(writes, [])
})

test('手动接线、改接、撤销、保存和跨页设备草稿保护不依赖核验或 SSH 接口', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { act, click, find, render } = ui
  const devices = ['host', 'array', 'switch'].map((kind, i) => ({
    id: kind, name: kind, kind, address: '', model: i ? '' : '2288H',
    ports: ['up', 'unknown', 'down'].map((link, p) => ({ id: 'p' + p, name: 'port' + p, link })),
  }))
  let state = { revision: 0, devices, networks: [] }
  let conflict = false
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    requests.push(url)
    if (body) {
      if (conflict) return Response.json({ error: '版本冲突' }, { status: 409 })
      const next = JSON.parse(body)
      assert.equal(next.revision, state.revision)
      state = { ...next, revision: state.revision + 1 }
    }
    return Response.json(state)
  })
  const tap = selector => act(async () => find(selector).click())
  const jack = (device, i) => tap('[data-device="' + device + '"] [data-name=port' + i + ']')
  const type = (name, value) => act(async () => {
    const input = find('input[aria-label="' + name + '"]')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await render({ standaloneEnvironments: true })
  await click('设备管理')
  await tap('[data-device-id=host] [data-testid=mt-device-edit]')
  await type('端口 1 名称', '重命名之前的草稿')
  await click('环境组网')
  for (const d of devices) await tap('input[type=checkbox][aria-label=' + d.id + ']')
  await jack('host', 0)
  await jack('host', 1)
  assert.match(find('.mt-warn').textContent, /另一台/)
  await jack('switch', 0)
  await jack('array', 2)
  await jack('host', 0)
  assert.match(find('.mt-warn').textContent, /已接至/)
  await jack('switch', 1)
  assert.match(find('.mt-dock').textContent, /Down.*未知/)
  await type('组网名称', '端口测试')
  await click('撤销', '.mt-dock button')
  assert.equal(find('[aria-label=组网名称]').value, '端口测试')
  await click('保存组网')
  assert.match(find('.mt-message').textContent, /还没有接线/)
  await jack('array', 2)
  await jack('switch', 1)
  await jack('switch', 1)
  await tap('[aria-label="改接 array · port2"]')
  await jack('array', 1)
  assert.equal(find('[data-device=array] [data-name=port2]').dataset.used, 'false')
  assert.equal(find('[data-device=array] [data-name=port1]').dataset.used, 'true')
  await click('保存组网')
  assert.equal(state.networks[0].links.length, 2)
  assert.deepEqual(state.devices, devices)
  await click('设备管理')
  await tap('[data-testid=mt-device-save]')
  assert.match(find('.md-alert').textContent, /取消编辑/)
  assert.equal(state.revision, 1)
  await tap('[data-testid=mt-device-cancel]')
  await click('环境组网')
  assert.ok(find('[aria-label=组网总览]'))
  await click('编辑接线')
  await jack('host', 0)
  await click('移除接线')
  await click('撤销')
  await type('组网名称', '另一份草稿')
  conflict = true
  await click('保存组网')
  assert.equal(state.revision, 1)
  assert.match(find('.mt-message').textContent, /版本冲突/)
  assert.equal(find('[aria-label=组网名称]').value, '另一份草稿')
  await click('重新读取')
  await click('放弃并刷新')
  await click('编辑接线')
  assert.equal(find('[aria-label=组网名称]').value, '端口测试')
  await click('删除', '.mt-heading button')
  await click('确认删除', '.mt-message button')
  assert.equal(state.networks.length, 1)
  conflict = false
  await click('删除', '.mt-heading button')
  await click('确认删除', '.mt-message button')
  assert.equal(state.networks.length, 0)
  assert.equal(state.devices.length, 3)
  assert.deepEqual([...new Set(requests)], ['/api/pangea-companion/manual-topology'])
})

test('双控槽位图展示已录入的每个物理口，跨卡同号端口独立接线和改接', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { act, render, find, click } = ui
  const ports = []
  const slots = ['A', 'B'].flatMap(owner => Array.from({ length: 6 }, (_, i) => {
    const name = owner + '.IOM' + i
    const portIds = i >= 3 ? [] : Array.from({ length: 4 }, (_, n) => {
      const id = owner + i + n
      ports.push({ id, name: name + '.P' + n, link: n === 0 ? 'up' : 'unknown' })
      return id
    })
    return { name, type: portIds.length ? '25GE' : '', portIds }
  }))
  const host = { id: 'h', name: '主机', kind: 'host', model: '2288H',
    ports: [0, 1].map(i => ({ id: 'p' + i, name: 'eth' + i, link: 'unknown' })) }
  const array = { id: 'a', name: '阵列', kind: 'array', model: 'OceanStor', ports, slots }
  let state = { revision: 1, devices: [host, array], networks: [{ id: 'n', name: '连线', deviceIds: ['h', 'a'],
    links: [{ a: { deviceId: 'h', portId: 'p0' }, b: { deviceId: 'a', portId: 'A00' } }] }] }
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    if (body) state = { ...JSON.parse(body), revision: state.revision + 1 }
    return Response.json(state)
  })
  await render({ standaloneEnvironments: true })
  await click('编辑接线')
  const node = find('.mt-enclosure[data-kind=array]')
  assert.equal(node.querySelectorAll('[data-controller]').length, 2)
  assert.equal(node.querySelectorAll('.mt-bay').length, 12)
  assert.equal(node.querySelectorAll('.mt-blank').length, 6)
  assert.equal(node.querySelectorAll('.mt-port').length, 24)
  assert.equal(node.querySelectorAll('[data-link=up]').length, 6)
  assert.equal(node.querySelectorAll('[data-empty=true] button').length, 0)
  const tap = name => act(async () => find('[data-name="' + name + '"]').click())
  await tap('eth1')
  await tap('B.IOM0.P0')
  assert.equal(find('[data-name="B.IOM0.P0"]').dataset.used, 'true')
  assert.equal(find('[data-name="A.IOM0.P0"]').dataset.used, 'true')
  assert.equal(find('[data-bay="B.IOM0"] [data-used=true] .mt-socket').dataset.socket, 'a/B00')
  assert.equal(find('[data-bay="A.IOM0"] [data-used=true] .mt-socket').dataset.socket, 'a/A00')
  await tap('B.IOM0.P0')
  await click('改接 B.IOM0.P0')
  await tap('B.IOM2.P0')
  await click('保存组网')
  assert.deepEqual(state.networks[0].links.map(l => l.b.portId), ['A00', 'B20'])
  assert.deepEqual(state.devices[1], array)
})

test('从已有设备采集双控卡件，保存后在组网重采保持接线和未保存草稿，失败时保留快照', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { act, click, find, render } = ui
  const { doradoDevice, doradoSetCard } = await import('../src/dorado-catalog.js')
  const profiles = [{ id: 'left', ip: '192.0.2.1' }, { id: 'right', ip: '192.0.2.2' }]
  const array = doradoSetCard({ id: 'd', kind: 'array', name: 'Dorado', address: profiles[0].ip,
    ...doradoDevice('5000-v6-nvme') }, 'B.IOM0', '25g-eth')
  const host = { id: 'h', kind: 'host', name: 'Host', address: '', model: '', ports: [{ id: 'e', name: 'eth0', link: 'unknown' }] }
  const wired = array.ports[0].id
  const links = [{ a: { deviceId: 'h', portId: 'e' }, b: { deviceId: 'd', portId: wired } }]
  const networks = [{ id: 'net', name: '测试组网', deviceIds: ['h', 'd'], links }]
  let state = { revision: 0, devices: [array, host], networks }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.endsWith('/environments')) {
      if (!body) return Response.json({ environments: profiles.map(({ id, ip }) => ({
        name: id, id, array: { ip, port: 22, username: 'unused' },
      })) })
      requests.push(JSON.parse(body))
      if (requests.length > 2) return Response.json({ error: '无法建立 SSH 连接' }, { status: 502 })
      return Response.json({ collectedAt: '2026-12-26T07:00:0' + requests.length + '.000Z', warnings: [],
        reports: ['A', 'B'].map((controller, i) => ({ controller, profileId: profiles[i].id,
          boards: [{ boardId: 0, model: i ? '25G RoCE' : '25G TOE', runningState: 'RUNNING', healthState: '' }],
          ports: [{ slotPort: controller + '0-0', controller, boardId: 0, index: 0, portId: '0x0' + i,
            linkStatus: i && requests.length === 1 ? 'LINK_UP' : 'LINK_DOWN' }],
        })) })
    }
    assert.ok(url.endsWith('/manual-topology'))
    if (body) state = { ...JSON.parse(body), revision: state.revision + 1 }
    return Response.json(state)
  })
  const tap = selector => act(async () => find(selector).click())
  await render({ standaloneEnvironments: true })
  await click('设备管理')
  await tap('[data-device-id=d] [data-testid=mt-device-edit]')
  await tap('[aria-label="SSH 自动采集"]')
  const choose = (index, value) => act(async () => {
    const el = find('[aria-label="选择连接 ' + index + '"]')
    el.value = value
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await choose(1, 'left')
  await tap('[aria-label="添加控制器连接"]')
  await choose(2, 'right')
  await click('采集卡件和端口', '.md-scan button')
  const { progressId } = requests[0]
  assert.match(progressId, /^[a-f0-9-]{32,36}$/)
  assert.deepEqual(requests, [{ action: 'collect_dorado', profiles, progressId }])
  assert.match(find('.md-scan-result').textContent, /2 张卡、2 口.*1 亮.*1 灭/)
  assert.equal(state.revision, 0)
  await tap('[data-testid=mt-device-save]')
  assert.equal(state.revision, 1, find('.md-alert')?.textContent)
  assert.deepEqual(state.devices[0].connectionIds, ['left', 'right'])
  assert.equal(state.devices[0].slots.find(s => s.name === 'B.IOM0').type, '25G RoCE')
  await click('环境组网')
  await click('编辑接线')
  const led = () => find('[data-device=Dorado] [data-name="B.IOM0.P0"] [data-link]').dataset.link
  assert.equal(led(), 'up')
  await act(async () => {
    const input = find('[aria-label=组网名称]')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, '草稿')
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await click('采集卡件和端口', '.mt-heading button')
  assert.notEqual(requests[1].progressId, progressId)
  assert.deepEqual({ ...requests[1], progressId }, requests[0])
  assert.equal(led(), 'down')
  await tap('[aria-label="最近采集变化"]')
  assert.match(find('.mt-changes').textContent, /B\.IOM0\.P0.*Host.*eth0.*UP → DOWN/)
  await tap('.mt-changes button')
  assert.match(find('.mt-dock').textContent, /B\.IOM0\.P0/)
  assert.equal(find('.mt-changes'), null)
  assert.equal(state.revision, 2)
  assert.equal(state.devices[0].ports.find(p => p.id === wired).observed.portId, '0x01')
  assert.equal(find('[aria-label=组网名称]').value, '草稿')
  assert.deepEqual(state.networks, networks)
  await click('设备管理')
  await click('刷新卡件和端口')
  assert.match(find('.ep-log').textContent, /SSH/)
  assert.equal(state.revision, 3)
  assert.ok(state.devices[0].discovery.failedAt)
  assert.equal(state.devices[0].ports.find(p => p.id === wired).link, 'unknown')
  assert.equal(state.devices[0].ports.find(p => p.id === wired).observed.portId, '0x01')
  await act(async () => { await render({ standaloneEnvironments: true, cwd: '/reopen' }) })
  assert.equal(find('.ts-state').textContent, '待核对')
})

test('环境组网总览、编辑池与设备管理均可直接删除已组网设备，自动剥离或解散两机死锁组网并通过真实存储校验', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { act, click, find, render } = ui
  const { mkdtemp, rm } = await import('node:fs/promises')
  const os = await import('node:os')
  const path = await import('node:path')
  const { ManualTopologyStore } = await import('../src/execution/manual-topology.js')
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pangea-topo-del-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new ManualTopologyStore(path.join(dir, 'manual-topology.json'))
  const mkDev = (id, name, kind, portCount = 2) => ({
    id, name, kind, model: kind === 'array' ? 'OceanStor' : kind === 'host' ? 'auto' : '', address: '',
    ports: Array.from({ length: portCount }, (_, i) => ({ id: 'p' + i, name: 'port' + i, link: 'up' })),
  })
  await store.save({
    revision: 0,
    devices: [mkDev('h1', '主机甲', 'host'), mkDev('h2', '主机乙', 'host'), mkDev('sw', '核心交换', 'switch'), mkDev('arr', '存储阵列', 'array')],
    networks: [
      {
        id: 'net3', name: '多机拓扑', deviceIds: ['h1', 'h2', 'sw'],
        links: [
          { a: { deviceId: 'h1', portId: 'p0' }, b: { deviceId: 'sw', portId: 'p0' } },
          { a: { deviceId: 'h2', portId: 'p0' }, b: { deviceId: 'sw', portId: 'p1' } },
        ],
      },
      {
        id: 'net2', name: '双机直连', deviceIds: ['h1', 'arr'],
        links: [{ a: { deviceId: 'h1', portId: 'p1' }, b: { deviceId: 'arr', portId: 'p0' } }],
      },
    ],
  })
  let state = await store.read()
  let pendingSave = Promise.resolve()
  t.mock.method(globalThis, 'fetch', async (url, { body } = {}) => {
    assert.ok(url.endsWith('/manual-topology'))
    if (body) {
      pendingSave = store.save(JSON.parse(body))
      state = await pendingSave
    }
    return Response.json(state)
  })
  const flush = () => act(async () => { await pendingSave })
  const tap = selector => act(async () => {
    const el = find(selector)
    assert.ok(el && !el.disabled, 'missing or disabled: ' + selector)
    el.click()
  })

  await render({ standaloneEnvironments: true })

  // 1. 环境组网总览态：点击边缘设备「主机乙」-> 删除设备 -> 剥离设备但保留剩余连通的「多机拓扑」
  await tap('[aria-label="查看主机乙端口"]')
  await tap('[aria-label="删除设备 主机乙"]')
  assert.match(find('.mt-message').textContent, /确认删除「主机乙」.*从「多机拓扑」移出.*清理 1 条接线/)
  await click('确认删除', '.mt-message button')
  await flush()
  let saved = await store.read()
  assert.deepEqual(saved.devices.map(d => d.id), ['h1', 'sw', 'arr'])
  assert.deepEqual(saved.networks.find(n => n.id === 'net3').deviceIds, ['h1', 'sw'])
  assert.equal(saved.networks.find(n => n.id === 'net3').links.length, 1)

  // 2. 环境组网总览态：点击「核心交换」-> 编辑设备 -> 跳转设备管理编辑页底部删除（自动解散仅剩 2 台的「多机拓扑」）
  await tap('[aria-label="查看核心交换端口"]')
  await click('编辑设备')
  assert.equal(find('[aria-label=设备名称]').value, '核心交换')
  await tap('.md-form-bottom [data-testid=mt-device-delete]')
  assert.match(find('.md-form-bottom').textContent, /确认删除「核心交换」.*一并解散组网「多机拓扑」.*清理 1 条接线/)
  await tap('.md-form-bottom [data-testid=mt-device-confirm]')
  await flush()
  saved = await store.read()
  assert.deepEqual(saved.devices.map(d => d.id), ['h1', 'arr'])
  assert.deepEqual(saved.networks.map(n => n.id), ['net2'])

  // 3. 环境组网编辑态：画布铭牌「移出」确认与左侧设备库直接删除两机直连中的「存储阵列」
  await click('环境组网')
  await click('编辑接线')
  await tap('[aria-label="从当前组网移出 主机甲"]')
  assert.match(find('.mt-message').textContent, /移出「主机甲」会同时移除 1 条接线/)
  await click('取消', '.mt-message button')
  await tap('[aria-label="删除设备 存储阵列"]')
  assert.match(find('.mt-message').textContent, /确认删除「存储阵列」.*一并解散组网「双机直连」.*清理 1 条接线/)
  await click('确认删除', '.mt-message button')
  await flush()
  saved = await store.read()
  assert.deepEqual(saved.devices.map(d => d.id), ['h1'])
  assert.deepEqual(saved.networks, [])

  // 4. 设备管理卡片直接删除剩余未组网设备
  await click('设备管理')
  await tap('[data-device-id=h1] [data-testid=mt-device-delete]')
  await tap('[data-device-id=h1] [data-testid=mt-device-confirm]')
  await flush()
  saved = await store.read()
  assert.deepEqual(saved.devices, [])
})

