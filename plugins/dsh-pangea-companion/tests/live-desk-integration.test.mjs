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
    const button = [...container.querySelectorAll(selector)].find(el => el.textContent.trim() === name || el.getAttribute('aria-label') === name)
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
  const source = { build_id: 'pkg', request_id: 'original', job_id: 'ci', package_id: 'debug', package_sha256: 'a'.repeat(64) }
  const row = { ...source, id: 'saved', path: '/stable/debug.bin', state: 'ready' }
  const other = { ...row, id: 'other', request_id: 'rebuilt', path: '/new/debug.bin' }
  const requests = []
  let rows = [fixture.environment]
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const body = options.body && JSON.parse(options.body)
    const key = body?.action || searchParams.get('verify_id') || searchParams.get('view') || pathname.split('/').pop()
    requests.push({ key, signal: options.signal, body })
    switch (key) {
      case 'summary': return Response.json({ tasks: [fixture] })
      case 'providers': return Response.json({ status: 'ok', providers: [{ id: 'demo', registered: true }] })
      case 'environments': return Response.json({ environments: rows })
      case 'expert': return Response.json({})
      case 'all': return Response.json({ tasks: [], builds: [{ id: 'pkg', status: 'pushed', items: [{}] }] })
      case 'build-package': return Response.json({ build_package: source })
      case 'check-burn':
      case 'register-deployment': {
        assert.deepEqual(body.build_package, source)
        assert.equal(body.environment_id, 'lab')
        assert.equal(body.fault_injection_build_id, 'pkg')
        assert.ok(!JSON.stringify(body).includes(row.path))
        const receipt = { ...source, environment_id: 'lab', environment_name: '测试环境', target_key: 'lab-A' }
        if (key === 'check-burn') return Response.json({ checked: receipt })
        assert.equal(body.target_key, receipt.target_key)
        assert.equal(body.confirmed, true)
        return Response.json({ deployment: receipt })
      }
      case 'pipeline-package-fetch':
        assert.equal(body.id, row.id)
        row.state = 'downloading'
        return Response.json({ ok: true })
      case 'pipeline-packages':
        assert.equal(searchParams.get('build_id'), 'pkg')
        return Response.json({ settings: { root: '/data' }, packages: [other, row] })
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
  const linked = () => find('[aria-label=关联构建包]')
  assert.equal(linked().querySelector('.bp-path').textContent, row.path)
  assert.doesNotMatch(linked().textContent, /new\/debug|删除本地包/)
  row.state = 'missing'
  row.path = ''
  row.can_fetch = true
  await click('刷新包状态')
  assert.equal(linked().querySelector('.bp-path'), null)
  assert.match(linked().textContent, /重新取包/)
  assert.doesNotMatch(linked().textContent, /烧包前复核/)
  await click('重新取包')
  assert.match(linked().textContent, /下载中/)
  row.state = 'ready'
  row.path = '/recovered/debug.bin'
  // Active downloads refresh in place. No reopen, refresh click or build start.
  await ui.act(async () => { await new Promise(resolve => setTimeout(resolve, 1700)) })
  assert.equal(linked().querySelector('.bp-path').textContent, row.path)
  assert.equal(requests.some(r => r.key === 'pipeline-start'), false)
  await select('目标真机环境', 'lab')
  assert.doesNotMatch(linked().textContent, /确认已部署/)
  await click('烧包前复核')
  assert.match(linked().textContent, /复核通过/)
  assert.equal(requests.some(r => r.key === 'register-deployment'), false)
  await click('确认已部署至 测试环境')
  assert.match(linked().textContent, /已登记人工部署/)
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

test('关联包汇总多仓，长路径和检出记录折叠，切换目标或换包后不能沿用复核', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { render, find, click, select } = ui
  const source = { build_id: 'blend', request_id: 'first', job_id: 'job', package_id: 'pkg', package_sha256: 'a'.repeat(64) }
  const env = { id: 'lab', name: '原环境' }
  const deployment = { environment_id: 'lab', environment_name: env.name, target_key: 'lab-1', source: 'manual' }
  const commits = ['nvmf_tcp', 'nvme_io'].map((repo_id, i) => ({ repo_id, branch: 'qa/' + repo_id, commit: String(i + 1).repeat(40) }))
  const row = { ...source, id: 'file', state: 'ready', primary: true, variant: 'hitest', variant_source: 'parameter',
    parameters: { manifest_branch: 'release/D2' }, path: 'D:/data/' + 'long/'.repeat(32) + 'fw.zip', file_name: 'fw.zip',
    source: 'manual', bytes_written: 123, commits, checkout_status: 'unverified',
    checkout_repositories: [{ repo_id: 'MANIFEST', commit: '3'.repeat(40) }],
    deployment, environments: [{ ...deployment, deployment }],
  }
  let readFailure = false, wrongReceipt = false
  const actions = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const body = options.body && JSON.parse(options.body)
    if (body) actions.push(body.action)
    switch (body?.action || searchParams.get('view') || pathname.split('/').pop()) {
      case 'providers': return Response.json({ status: 'ok', providers: [] })
      case 'environments': return Response.json({ environments: [env, { id: 'other', name: '另一环境' }] })
      case 'expert': return Response.json({})
      case 'all': return Response.json({ tasks: [], builds: ['blend', 'manual', 'mixed'].map(id => ({ id, status: 'pushed', items: [{}] })) })
      case 'build-package': {
        const id = searchParams.get('fault_injection_build_id')
        return Response.json({ build_package: id === 'manual' ? { manual: true, package_id: 'legacy' }
          : id === 'mixed' ? { state: 'conflict' } : source })
      }
      case 'pipeline-packages': return readFailure
        ? Response.json({ error: '构建服务不可用' }, { status: 503 })
        : Response.json({ settings: { root: 'D:/data' }, packages: [row] })
      case 'check-burn': return Response.json({ checked: { ...source, ...deployment, package_id: wrongReceipt ? 'other' : source.package_id } })
      default: throw new Error('Unexpected request ' + url)
    }
  })
  await render()
  await click('新建真机核验')
  await select('选择已打桩任务', 'build:blend')
  const linked = () => find('[aria-label=关联构建包]')
  const stages = () => linked().querySelector('.bp-stages')
  const info = linked().querySelector('.bp-info')
  assert.match(info.textContent, /fw.zip.*构建参数 · hitest.*人工放包 · 123 B/)
  assert.doesNotMatch(info.textContent, /D:|SHA-256|复核|确认已部署/)
  const fields = linked().querySelectorAll('.bp-field')
  assert.deepEqual([...fields].map(el => el.textContent), ['仓库nvmf_tcp', '构建分支qa/nvmf_tcp', '提交1111111111'])
  const details = linked().querySelector('details')
  assert.equal(details.open, false)
  assert.equal(details.querySelector('.bp-path').textContent, row.path)
  assert.match(linked().querySelector('.bp-source').textContent, /等 2 个仓库.*未核对业务仓/)
  assert.match(details.textContent, /构建基线 · release\/D2.*qa\/nvme_io.*实际检出 · MANIFEST.*SHA-256/)
  assert.equal(stages().children.length, 5)
  assert.match(stages().textContent, /已部署（人工登记）/)
  await select('目标真机环境', 'lab')
  await click('烧包前复核')
  assert.match(linked().querySelector('.bp-burn').textContent, /复核通过.*重新复核.*确认已部署至 原环境/)
  await select('目标真机环境', 'other')
  assert.doesNotMatch(linked().textContent, /确认已部署|原环境|复核通过/)
  assert.match(stages().textContent, /未登记部署/)
  await select('目标真机环境', 'lab')
  wrongReceipt = true
  await click('烧包前复核')
  assert.match(linked().textContent, /复核回执不匹配/)
  assert.doesNotMatch(linked().textContent, /确认已部署/)
  wrongReceipt = false
  await click('烧包前复核')
  assert.match(linked().textContent, /确认已部署/)
  row.package_sha256 = 'd'.repeat(64)
  await click('刷新包状态')
  assert.match(linked().textContent, /未找到匹配/)
  assert.doesNotMatch(linked().textContent, /确认已部署|复制路径/)
  readFailure = true
  await click('刷新包状态')
  assert.match(linked().querySelector('[role=alert]').textContent, /构建服务不可用/)
  readFailure = false
  Object.assign(row, { package_sha256: source.package_sha256, state: 'failed', path: '', error_code: 'ARTIFACT_EXPIRED', message: '产物已过期' })
  await click('刷新包状态')
  assert.match(linked().textContent, /产物已过期/)
  assert.doesNotMatch(linked().textContent, /重新取包|烧包前复核/)
  await select('选择已打桩任务', 'build:manual')
  assert.equal(linked(), null)
  assert.match(document.body.textContent, /手工登记包 · legacy/)
  await select('选择已打桩任务', 'build:mixed')
  assert.equal(linked(), null)
  assert.match(document.body.textContent, /融合任务的登记信息不一致/)
  assert.deepEqual(actions, ['check-burn', 'check-burn', 'check-burn'])
})

test('环境管理仅有两个入口，跨页定位等待设备库，已删除设备不会误选同名目标', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { render, find, act, click, consumed } = ui
  const first = Promise.withResolvers()
  const devices = ['first', 'second'].map(id => ({ id, kind: 'host', name: id, model: 'DP', address: '',
    ports: [{ id: 'p', name: 'eth0', link: 'unknown' }] }))
  const reads = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    reads.push(url)
    assert.equal(options.body, undefined)
    assert.ok(url.endsWith('/manual-topology'))
    await first.promise
    return Response.json({ revision: 3, devices, networks: [] })
  })
  const locate = (environmentId, requestId) => render({ standaloneEnvironments: true,
    draft: { mode: 'view_environment', environmentId, requestId } })
  await locate('device:second', 1)
  assert.equal(find('.vd-bar h2').textContent, '环境管理')
  const tabs = find('[aria-label=环境管理视图]')
  assert.deepEqual([...tabs.querySelectorAll('button')].map(el => el.textContent), ['设备管理', '环境组网'])
  assert.doesNotMatch(find('.vd-bar').textContent, /直连配置|直连环境/)
  assert.equal(find('[aria-label=设备名称]'), null)
  await act(async () => first.resolve())
  assert.equal(find('[aria-label=设备名称]')?.value, 'second')
  await click('取消', '.md-form-bottom button')
  await locate('device:deleted', 2)
  assert.equal(find('[aria-label=设备名称]'), null)
  assert.deepEqual(consumed, [1, 2])
  assert.equal(reads.length, 1)
})

test('新增入口直接进入设备页，SSH 与手动切换后取消不写入', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { render, find, click, select, consumed } = ui
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.body) writes.push(url)
    return Response.json({ revision: 0, devices: [], networks: [], environments: [], profiles: [] })
  })
  await render({ standaloneEnvironments: true, draft: { mode: 'configure_environment', requestId: 3 } })
  assert.ok(find('[aria-label=设备名称]'))
  assert.deepEqual(consumed, [3])
  for (const kind of ['host', 'switch', 'array']) {
    await select('设备类型', kind)
    await click('SSH 自动采集')
    assert.ok(find('.dc-editor input[type=password]'))
    await click('手动建档')
    assert.equal(find('.dc-editor input[type=password]'), null)
  }
  await click('取消', '.md-form-bottom button')
  assert.equal(find('[aria-label=设备名称]'), null)
  assert.deepEqual(writes, [])
})

test('历史预览仅使用执行时快照，未记录的地址不能从当前配置补齐', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { render, find, click, fixture, environments } = ui
  const selection = { revision: 2, host: { name: '原主机', device_id: 'h' }, array: { name: '原阵列', device_id: 'a' } }
  const env = { id: 'combination:temporary', name: '原组合', host_ip: '192.0.2.10', host_series: 'TaiShan', device_selection: selection }
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('environments')) return Response.json({ environments: [{ id: env.id, name: '已改变',
      host: { ip: '192.0.2.88' }, array: { ip: '192.0.2.89' } }] })
    return Response.json({ tasks: [{ ...fixture, environment: env }] })
  })
  await render({ ExecutionDesk: null })
  const preview = find('.lv-inspector .lv-setup')
  assert.match(preview.textContent, /原主机.*192.0.2.10.*原阵列.*未记录/)
  assert.doesNotMatch(preview.textContent, /已改变|192.0.2.8[89]/)
  assert.equal(preview.querySelector('[data-kind=host]').dataset.series, 'TaiShan')
  await click('原组合')
  assert.deepEqual(environments[0].device_selection, selection)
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
  await click('删除接线')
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
  await click('删除组网', '.mt-heading button')
  await click('确认删除', '.mt-message button')
  assert.equal(state.networks.length, 1)
  conflict = false
  await click('删除组网', '.mt-heading button')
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
  await click('刷新设备', '.mt-heading button')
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


test('新建核验独立读取 Agent，任务列表未返回时可从空列表或读取失败中恢复', async t => {
  const ui = await setup(t)
  if (!ui) return
  const { render, click, find, act } = ui
  let finishSummary
  const summary = new Promise(resolve => { finishSummary = resolve })
  const requests = []
  let scans = 0
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const body = options.body && JSON.parse(options.body)
    const key = body?.action || searchParams.get('view') || pathname.split('/').pop()
    requests.push(key)
    switch (key) {
      case 'summary': return summary
      case 'providers': return Response.json({ status: 'ok', providers: [] })
      case 'rediscover':
        if (++scans === 1) return Response.json({ status: 'error', error: '检测失败，请重试' }, { status: 503 })
        return Response.json({ status: 'ok', providers: [
          { id: 'unavailable', registered: true, available: false },
          { id: 'unregistered', registered: false, available: true },
          { id: 'demo', registered: true, available: true },
        ] })
      case 'models':
        assert.equal(body.provider_id, 'demo')
        return Response.json({ status: 'ok', provider_id: 'demo', catalog_id: 'receipt',
          current_model: 'native', models: [{ id: 'native' }] })
      case 'environments': return Response.json({ environments: [] })
      case 'expert': return Response.json({})
      case 'all': return Response.json({ tasks: [], builds: [] })
      default: throw new Error('Unexpected request ' + key)
    }
  })
  await render()
  await click('新建真机核验')
  const provider = find('[aria-label="核验执行 Agent"]')
  assert.equal(provider.disabled, true)
  assert.match(provider.textContent, /暂无可用/)
  assert.ok(requests.includes('summary'))
  assert.equal(requests.includes('models'), false)
  await click('重新检测')
  assert.match(find('[data-testid=lv-create-form]').textContent, /检测失败，请重试/)
  await click('重新检测')
  assert.equal(provider.value, 'demo')
  assert.equal(find('[aria-label="执行模型"]').disabled, false)
  await act(async () => finishSummary(Response.json({ tasks: [], providers: [] })))
  assert.equal(provider.value, 'demo')
  assert.equal(requests.filter(key => key === 'models').length, 1)
})
