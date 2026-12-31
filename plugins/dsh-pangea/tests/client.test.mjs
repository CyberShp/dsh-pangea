import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.resolve(here, '..', 'lib', 'client.js')

async function loadClient(react = { name: 'react' }, extraSandbox = {}) {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const modules = new Map([['react', react], ['react-dom', { createPortal: (child, host) => ({ child, host }) }]])
  const requireModule = specifier => modules.get(specifier) ?? { name: specifier }
  const { document, ...extras } = extraSandbox
  const sandbox = { console, ...extras, window: { ...extras.window, __ModuleLoader__: { load(spec) { exported = spec.factory(requireModule) } } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })
  if (document) sandbox.document = document
  return { exported, source, sandbox, requireModule }
}

async function assistantHeaderHarness(context) {
  const hooks = []
  let cursor = 0
  const react = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children: children.flat(Infinity).filter(value => value !== null) } },
    useState(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = initial
      return [hooks[index], value => { hooks[index] = value }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = { current: initial }
      return hooks[index]
    },
  }
  const { exported } = await loadClient(react)
  const walk = node => typeof node === 'object' && node !== null ? [node, ...node.children.flatMap(walk)] : []
  const text = node => typeof node === 'object' && node !== null ? node.children.map(text).join('') : String(node ?? '')
  return {
    render(next = context) {
      context = next
      cursor = 0
      const tree = exported.AssistantHeader({ context })
      const nodes = walk(tree)
      return {
        tree, text: text(tree),
        select: nodes.find(node => node.type === 'select'),
        create: nodes.find(node => node.type === 'button' && 'data-pangea-assistant-new' in node.props),
        contextToggle: nodes.find(node => 'data-pangea-assistant-context-toggle' in node.props),
        contextPanel: nodes.find(node => 'data-pangea-assistant-right' in node.props),
        analysisRecord: nodes.find(node => 'data-pangea-assistant-analysis-record' in node.props),
        feedback: nodes.find(node => 'data-pangea-assistant-feedback' in node.props),
        options: nodes.filter(node => node.type === 'option').map(text),
      }
    },
  }
}

test('discussion context can be expanded on compact screens without changing the conversation', async () => {
  const harness = await assistantHeaderHarness({
    taskId: 'extended-title', activeConversationKind: 'assistant', activeConversationId: 'notes',
    conversations: [{ conversation_id: 'notes', kind: 'assistant', title: '接入条件' }],
  })
  for (const expanded of [false, true, false]) {
    const view = harness.render()
    assert.equal(view.contextToggle.props['aria-expanded'], expanded)
    assert.equal(view.contextPanel.props['data-expanded'], expanded)
    assert.equal(view.select.props.value, 'notes')
    view.contextToggle.props.onClick()
  }
})

test('assistant survives returning from a Run to an empty task context', async () => {
  const harness = await assistantHeaderHarness({ taskId: 'run-task', taskTitle: '当前分析' })
  assert.match(harness.render().text, /当前分析/)
  for (const context of [null, undefined, {}]) {
    const view = harness.render(context)
    assert.match(view.text, /选择一个分析任务/)
    assert.equal(view.create.props.disabled, true)
    assert.equal(view.select.props.disabled, true)
  }
})

test('assistant identifies the task and conversation purpose with distinct diagram names', async () => {
  const context = {
    taskId: 'cpu', taskTitle: 'CPU 使用率统计', title: '架构视图 · cpuload', phase: '图表可查看', percent: 100,
    activeConversationId: 'functions', activeConversationKind: 'architecture',
    conversations: [
      { conversation_id: 'analysis', kind: 'analysis', display_title: '主分析过程', title: '旧名称' },
      { conversation_id: 'module', kind: 'architecture', display_title: '模块架构图 · v1', title: '相同旧名称' },
      { conversation_id: 'functions', kind: 'architecture', display_title: '函数与变量图 · v1', title: '相同旧名称' },
      { conversation_id: 'discussion', kind: 'assistant', kind_label: '讨论', display_title: '讨论 1' },
    ],
  }
  const harness = await assistantHeaderHarness(context)
  const view = harness.render()
  assert.match(view.text, /当前任务CPU 使用率统计/)
  assert.match(view.text, /当前会话/)
  assert.equal(view.select.props.value, 'functions')
  assert.deepEqual(view.options, ['分析记录 · 主分析过程', '图表 · 模块架构图 · v1', '图表 · 函数与变量图 · v1', '讨论 · 讨论 1'])
  assert.doesNotMatch(view.text, /100%|相同旧名称/)
  assert.match(view.text, /新建讨论/)
  const discussion = harness.render({ ...context, activeConversationId: 'discussion', activeConversationKind: 'assistant' })
  assert.doesNotMatch(discussion.text, /图表可查看|100%/)
  assert.match(discussion.text, /讨论会话，可以继续提问/)
})

test('assistant prevents duplicate creation and shows an inline error before retry', async () => {
  let reject, resolve, calls = 0
  const context = {
    taskId: 'cpu', activeConversationId: 'analysis', activeConversationKind: 'analysis',
    conversations: [{ conversation_id: 'analysis', kind: 'analysis', title: '主分析过程' }],
    onCreateConversation() { calls++; return new Promise((accept, fail) => { resolve = accept; reject = fail }) },
  }
  const harness = await assistantHeaderHarness(context)
  const initial = harness.render()
  const request = initial.create.props.onClick()
  await initial.create.props.onClick()
  let view = harness.render()
  assert.equal(calls, 1)
  assert.equal(view.create.props.disabled, true)
  assert.equal(view.select.props.disabled, true)
  assert.match(view.text, /正在创建讨论会话/)
  reject(new Error('网络连接失败'))
  await request
  view = harness.render()
  assert.equal(view.create.props.disabled, false)
  assert.equal(view.feedback.props.role, 'alert')
  assert.match(view.text, /新建讨论失败：网络连接失败/)
  const retry = view.create.props.onClick()
  assert.equal(calls, 2)
  assert.doesNotMatch(harness.render().text, /网络连接失败/)
  resolve()
  await retry
  assert.equal(harness.render().create.props.disabled, false)
})

test('assistant keeps selection authoritative while switching and scopes feedback to its task', async () => {
  let reject, calls = 0
  const context = {
    taskId: 'cpu', activeConversationId: 'analysis', activeConversationKind: 'analysis',
    conversations: [{ conversation_id: 'analysis', kind: 'analysis', title: '主分析过程' }, { conversation_id: 'discussion', kind: 'assistant', title: '讨论 1' }],
    onSelectConversation(id) { calls++; assert.equal(id, 'discussion'); return new Promise((_resolve, fail) => { reject = fail }) },
  }
  const harness = await assistantHeaderHarness(context)
  const initial = harness.render()
  await initial.select.props.onChange({ target: { value: 'analysis' } })
  assert.equal(calls, 0)
  const request = initial.select.props.onChange({ target: { value: 'discussion' } })
  await initial.select.props.onChange({ target: { value: 'discussion' } })
  let view = harness.render()
  assert.equal(calls, 1)
  assert.equal(view.select.props.value, 'analysis')
  assert.equal(view.create.props.disabled, true)
  assert.match(view.text, /正在切换会话/)
  reject(new Error('会话不存在'))
  await request
  view = harness.render()
  assert.equal(view.select.props.value, 'analysis')
  assert.match(view.text, /切换会话失败：会话不存在/)
  const otherTask = harness.render({ ...context, taskId: 'memory' })
  assert.doesNotMatch(otherTask.text, /会话不存在/)
  assert.equal(otherTask.select.props.disabled, false)
})

test('assistant reflects conversation operations started from the diagram panel', async () => {
  let calls = 0
  const context = {
    taskId: 'cpu', activeConversationId: 'diagram', activeConversationKind: 'architecture',
    conversations: [{ conversation_id: 'diagram', kind: 'architecture', title: '函数与变量图' }],
    onCreateConversation() { calls++ },
    onSelectConversation() { calls++ },
  }
  const harness = await assistantHeaderHarness(context)
  for (const type of ['select', 'create']) {
    const view = harness.render({ ...context, conversationPending: type })
    assert.equal(view.create.props.disabled, true)
    assert.equal(view.select.props.disabled, true)
    assert.match(view.text, type === 'create' ? /正在创建讨论会话/ : /正在切换会话/)
    await view.create.props.onClick()
    await view.select.props.onChange({ target: { value: 'another' } })
  }
  assert.equal(calls, 0)
  const ready = harness.render({ ...context, conversationPending: '' })
  assert.equal(ready.create.props.disabled, false)
  assert.equal(ready.select.props.disabled, false)
  await ready.create.props.onClick()
  assert.equal(calls, 1)
})

test('assistant links discussion context to real risks, source evidence and its bound analysis record', async () => {
  const calls = []
  const context = {
    taskId: 'cpu', ownerSessionId: 'analysis-session', activeConversationId: 'discussion', activeConversationKind: 'assistant',
    conversations: [
      { conversation_id: 'analysis', session_id: 'analysis-session', kind: 'analysis', display_title: '主分析过程' },
      { conversation_id: 'discussion', session_id: 'discussion-session', kind: 'assistant', display_title: '讨论 1' },
    ],
    discussionContext: {
      runId: 'run-42', focus: { kind: 'risk', id: 'RISK-7', title: '未授权访问' },
      relatedItems: [{ kind: 'case', id: 'CASE-3', label: 'TC-03 · 权限校验' }],
      sources: [{ location: 'src/auth.js:27', label: 'auth.js:27' }],
    },
    onNavigateTo: (...args) => calls.push(['navigate', ...args]),
    onOpenSource: location => calls.push(['source', location]),
    onSelectConversation: id => calls.push(['select', id]),
  }
  const harness = await assistantHeaderHarness(context)
  const view = harness.render()
  assert.match(view.text, /RUN 42/)
  assert.match(view.text, /RISK-7 · 未授权访问/)
  const walk = node => typeof node === 'object' && node !== null ? [node, ...node.children.flatMap(walk)] : []
  const nodes = walk(view.tree)
  const caseLink = nodes.find(node => node.type === 'button' && node.children.includes('TC-03 · 权限校验'))
  const sourceLink = nodes.find(node => node.type === 'button' && node.children.includes('auth.js:27'))
  assert.ok(view.analysisRecord)
  await caseLink.props.onClick()
  sourceLink.props.onClick()
  await view.analysisRecord.props.onClick()
  assert.deepEqual(calls, [
    ['navigate', 'case', 'CASE-3'],
    ['source', 'src/auth.js:27'],
    ['select', 'analysis'],
  ])
  const unbound = harness.render({ ...context, ownerSessionId: 'different-session' })
  assert.equal(unbound.analysisRecord, undefined)
})

test('assistant groups multiple related cases into the reachable case list', async () => {
  const calls = []
  const harness = await assistantHeaderHarness({
    taskId: 'cpu', activeConversationKind: 'assistant',
    discussionContext: { focus: { kind: 'risk', id: 'R-01', title: '零时长边界' }, relatedItems: [
      { kind: 'case', id: 'case-2', label: 'TC-02 · 边界验证' },
      { kind: 'case', id: 'case-3', label: 'TC-03 · 异常验证' },
    ] },
    onNavigateTo: (...args) => calls.push(args),
  })
  const view = harness.render()
  assert.match(view.text, /测试用例（2）/)
  assert.doesNotMatch(view.text, /TC-02 · 边界验证/)
  const walk = node => typeof node === 'object' && node !== null ? [node, ...node.children.flatMap(walk)] : []
  const grouped = walk(view.tree).find(node => node.type === 'button' && node.children.includes('测试用例（2） ↗'))
  grouped.props.onClick()
  assert.deepEqual(calls, [['cases', '']])
})


function nativeHost() {
  const opened = [], resources = [], panels = [], registrations = new Map()
  const listeners = new Set()
  let currentKey = 'session-1'
  const current = {
    getSnapshot: () => ({ key: currentKey }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
  return {
    opened, resources, panels, registrations,
    uiSession: { adapter: { current } },
    sessions: { list: { getSnapshot: () => ({ byId:{ 'session-1':{cwd:'/a'}, 'session-2':{cwd:'/b'} } }), subscribe: () => () => {} } },
    workspaces: { list: { getSnapshot: () => ({items:[]}), subscribe: () => () => {} } },
    uiWorkspace: { openSession(id) { currentKey = id; opened.push(id); for (const fn of listeners) fn() } },
    layout: { panelInfo: { getSnapshot: () => ({ activePanelId: panels.at(-1) ?? null }) }, selectPanel(id) { panels.push(id) } },
    sidebarRightTabs: { get: kind => ['files','terminal','browser'].includes(kind) && { kind }, subscribe: () => () => {} },
    sidebarRight: {
      mounted: { getSnapshot: () => currentKey },
      openTab: kind => resources.push(kind), openResource: uri => resources.push(uri),
    },
    slots: {
      register(options, component) { registrations.set(options.name, { options, component }); return () => registrations.delete(options.name) },
      inject(name, mount) { const result = mount(); if (result?.next) Array.from(result) },
    },
    provide(name, value) { this[name] = value },
    effect(fn) { return fn() },
  }
}

async function updateSettingsPageHarness(updateStatus, options = {}) {
  const state = [updateStatus, options.busyAction ?? null, options.helperHandoff ?? false, options.actionError ?? '', options.blockedDismissed ?? false, options.section ?? 'update', { status: 'ready', connections: [], modelAvailable: false, customAvailable: true }, false]
  let hookIndex = 0
  const effects = []
  const react = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) { return { type, props: props ?? {}, children: children.flat(Infinity).filter(value => value !== null && value !== undefined && value !== false) } },
    cloneElement(element, props) { return { ...element, props: { ...element.props, ...props } } },
    useState(initial) { const index = hookIndex++; return [index in state ? state[index] : initial, value => { state[index] = value }] },
    useEffect(effect) { effects.push(effect) },
  }
  const calls = []
  const statusReads = []
  const bridge = {
    getUpdateStatus: async () => {
      statusReads.push('status')
      if (options.statusError) throw new Error('status unavailable')
      return updateStatus
    },
    importUpdatePackage: async () => { calls.push('import'); return updateStatus },
    installUpdate: async () => { calls.push('install'); return options.installResult ?? { helperLaunched: false } },
    subscribeUpdateStatus: () => 1,
    unsubscribeUpdateStatus() {},
  }
  if (options.notes) bridge.showUpdateNotes = async () => { calls.push('notes') }
  if (options.online) bridge.checkForUpdates = async () => { calls.push('check'); return updateStatus }
  if (options.networkSettings) bridge.openUpdateNetworkSettings = async () => {
    calls.push('network-settings')
    return options.onOpenNetworkSettings?.()
  }
  if (options.updateBridgeMissing) delete bridge.getUpdateStatus
  const { exported } = await loadClient(react, {
    dshDesktop: options.bridgeMissing ? undefined : bridge,
    window: { addEventListener() {}, removeEventListener() {}, dispatchEvent(event) { calls.push(event.type) } },
    Event, queueMicrotask,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail } },
  })
  const ctx = nativeHost()
  exported.apply(ctx)
  const service = ctx.pangea
  const page = service.getPages().find(item => item.id === 'settings')
  for (const id of ['mcp','skills']) service.registerPage({id,title:id,component:()=>null})
  const text = value => typeof value === 'object' && value !== null
    ? (value.children ?? []).map(text).join('')
    : String(value ?? '')
  const render = () => {
    hookIndex = 0
    effects.length = 0
    const tree = page.component({ scope: { sessionId: 'test-session' }, service, renderFactorySlot: (name, {id}) => react.createElement('native', {name,id}) })
    const nodes = []
    const visit = value => {
      if (!value || typeof value !== 'object') return
      nodes.push(value)
      for (const child of value.children ?? []) visit(child)
    }
    visit(tree)
    return { tree, nodes, text: text(tree) }
  }
  const mountEffects = async () => {
    const cleanup = effects.map(effect => effect()).filter(value => typeof value === 'function')
    await new Promise(resolve => setImmediate(resolve))
    return () => cleanup.forEach(dispose => dispose())
  }
  return { ...render(), calls, statusReads, state, render, mountEffects, service }
}

test('routes models to the native settings factory and links both integrated management pages', async () => {
  const view = await updateSettingsPageHarness({ phase: 'idle' }, { section: 'general' })
  const groups = view.nodes.filter(node => node.type === 'section' && node.props['aria-label'])
  assert.deepEqual(groups.map(group => [group.props['aria-label'], group.children.map(row => row.props['data-icon'])]), [
    ['执行器和模型', ['Activity', 'Cpu']],
    ['工具与技能', ['Plug']],
    ['版本', ['PackageCheck']],
  ])
  for (const id of ['mcp','skills']) {
    view.nodes.find(node => node.props['data-pangea-native-extensions'] === id).props.onClick()
    assert.equal(view.service.activePage({sessionId:'test-session'}).id, id)
  }
  assert.deepEqual(view.calls, [])
  view.nodes.find(node => node.children.includes('打开模型设置')).props.onClick()
  const model = view.render().nodes.find(node => node.type === 'native')
  assert.equal(model.props.name, 'settings.section.view')
  assert.equal(model.props.id, 'models')
})

test('settings orders the two workflow panels and direct navigation overrides a mounted tab', async () => {
  const view = await updateSettingsPageHarness({ phase: 'idle' }, { section: 'general' })
  const { service, render } = view
  const scope = { sessionId: 'test-session' }
  const build = () => null, extensions = () => null
  const remove = service.registerBindingPanel('build', build)
  service.registerBindingPanel('extensions', extensions)
  assert.throws(() => service.registerBindingPanel('build', build), /already registered/)
  assert.throws(() => service.registerBindingPanel('anything', build), /Invalid/)
  const panels = () => render().nodes.filter(node => node.type === build || node.type === extensions)
  assert.equal(panels().length, 0)
  view.nodes.find(n => n.children.includes('打开流程绑定')).props.onClick()
  assert.deepEqual(panels().map(n => n.type), [extensions, build])
  for (const panel of panels()) {
    assert.equal(panel.props.visible, true)
    assert.equal(panel.props.service, service)
    assert.equal(panel.props.scope.sessionId, scope.sessionId)
    assert.equal(typeof panel.props.renderFactorySlot, 'function')
  }
  render().nodes.find(n => n.type === 'button' && n.children.includes('讨论助手模型')).props.onClick()
  assert.equal(panels().length, 0)
  service.registerPage({ id: 'injection', title: '代码打桩', component: () => null })
  service.openPage(scope, 'injection')
  assert.equal(service.openBindings(scope, 'build'), true)
  assert.equal(service.activePage(scope).id, 'settings')
  assert.equal(service.getBindingTarget({ sessionId: 'other' }), undefined)
  assert.equal(service.getBindingTarget(scope).panel, 'build')
  assert.deepEqual(panels().map(n => n.type), [extensions, build])
  render().nodes.find(n => n.props.backLabel === '返回原页面').props.onBack()
  assert.equal(service.activePage(scope).id, 'injection')
  assert.equal(service.getBindingTarget(scope), undefined)
  assert.equal(service.openBindings(scope), true)
  assert.equal(service.getBindingTarget(scope).panel, 'extensions')
  remove()
  assert.deepEqual(panels().map(n => n.type), [extensions])
  render().nodes.find(n => n.type === 'button' && n.children.includes('概览')).props.onClick()
  assert.equal(panels().length, 0)
})

test('intranet update page has no network configuration entry even on older bridges', async () => {
  for (const phase of ['idle', 'checking', 'error', 'downloaded']) {
    const view = await updateSettingsPageHarness({ phase, source: 'intranet', message: 'HTTP 404' }, { online: true, networkSettings: true })
    assert.equal(view.nodes.some(node => node.props?.['data-pangea-update-network-settings']), false)
    assert.doesNotMatch(view.text, /更新网络设置|GitHub/)
    assert.deepEqual(view.calls, [])
  }
})

test('renders the update page from real update bridge states without invented progress or versions', async () => {
  const idle = await updateSettingsPageHarness({ phase: 'idle', currentVersion: '4.2.1', manual: false })
  assert.equal(idle.nodes.find(node => node.props?.['data-pangea-update-state'])?.props['data-pangea-update-state'], 'idle')
  assert.match(idle.text, /4\.2\.1/)
  assert.ok(idle.nodes.some(node => node.props?.['data-pangea-update-action'] === 'import' && node.props.disabled === false))
  assert.equal(idle.nodes.some(node => node.props?.['data-pangea-update-action'] === 'install'), false)

  const checking = await updateSettingsPageHarness({ phase: 'checking', currentVersion: '4.2.1', manual: true })
  assert.equal(checking.nodes.find(node => node.props?.role === 'progressbar')?.props['aria-busy'], 'true')
  assert.match(checking.text, /正在识别包类型并准备校验/)
  assert.ok(checking.nodes.some(node => node.props?.['data-pangea-update-action'] === 'import' && node.props.disabled === true))

  const verifying = await updateSettingsPageHarness({ phase: 'downloading', currentVersion: '4.2.1', percent: 62, manual: true })
  assert.equal(verifying.nodes.find(node => node.props?.role === 'progressbar')?.props['aria-valuenow'], 62)
  assert.match(verifying.text, /校验中62%/)
  assert.doesNotMatch(verifying.text, /网络下载/)

  const patchReady = await updateSettingsPageHarness({ phase: 'downloaded', currentVersion: '4.2.1', availableVersion: '4.3.0', packageType: 'patch', baseVersion: '4.2.1', manual: true })
  assert.match(patchReady.text, /4\.2\.1/)
  assert.match(patchReady.text, /4\.3\.0/)
  assert.match(patchReady.text, /补丁基线 4\.2\.1 与当前版本一致/)
  const install = patchReady.nodes.find(node => node.props?.['data-pangea-update-action'] === 'install')
  assert.equal(install.props.disabled, false)
  await install.props.onClick()
  assert.deepEqual(patchReady.calls, ['install'])

  const restarting = await updateSettingsPageHarness({ phase: 'downloaded', currentVersion: '4.2.1', availableVersion: '4.3.0', packageType: 'full', manual: true }, { busyAction: 'install' })
  assert.match(restarting.text, /正在检查安装条件/)
  assert.doesNotMatch(restarting.text, /安装助手已经接管|即将退出/)
  assert.match(restarting.text, /正在检查安装条件/)
  assert.equal(restarting.nodes.some(node => node.props?.['data-pangea-update-action'] === 'import'), false)
  assert.ok(restarting.nodes.some(node => node.props?.['data-pangea-update-action'] === 'install' && node.props.disabled === true))

  const handoff = await updateSettingsPageHarness({ phase: 'downloaded', currentVersion: '4.2.1', availableVersion: '4.3.0', packageType: 'full', manual: true }, { helperHandoff: true })
  assert.match(handoff.text, /安装助手已经接管接下来的版本替换/)
  assert.match(handoff.text, /Desktop 将退出并重新启动/)
  assert.ok(handoff.nodes.some(node => node.props?.['data-pangea-update-action'] === 'install' && node.props.disabled === true))

  const blocked = await updateSettingsPageHarness({ phase: 'downloaded', currentVersion: '4.2.1', availableVersion: '4.3.0', packageType: 'full', manual: true, message: '当前仍有分析会话运行。' })
  assert.match(blocked.text, /先完成正在运行的分析/)
  assert.match(blocked.text, /升级包已保留。任务结束后，返回版本设置重试安装。/)
  assert.match(blocked.text, /查看分析任务/)
  assert.equal(blocked.nodes.some(node => node.props?.['data-pangea-update-action'] === 'install'), false)

  const blockedDismissed = await updateSettingsPageHarness({ phase: 'downloaded', currentVersion: '4.2.1', availableVersion: '4.3.0', packageType: 'full', manual: true, message: '当前仍有分析会话运行。' }, { blockedDismissed: true })
  const retryInstall = blockedDismissed.nodes.find(node => node.props?.['data-pangea-update-action'] === 'install')
  assert.equal(retryInstall.props.disabled, false)
  await retryInstall.props.onClick()
  assert.equal(blockedDismissed.state[4], false)
  assert.deepEqual(blockedDismissed.calls, ['install'])

  const failed = await updateSettingsPageHarness({ phase: 'error', currentVersion: '4.2.1', manual: true, message: '签名校验失败。' })
  assert.match(failed.text, /签名校验失败/)
  assert.equal(failed.nodes.some(node => node.props?.['data-pangea-update-action'] === 'install'), false)
  assert.ok(failed.nodes.some(node => node.props?.['data-pangea-update-action'] === 'import' && node.props.disabled === false))

  const installFailed = await updateSettingsPageHarness({ phase: 'install-error', currentVersion: '4.2.1', availableVersion: '4.3.0', manual: true, message: '主机校验失败：启动探针退出码 7。' })
  assert.match(installFailed.text, /主机校验失败：启动探针退出码 7。/)
  assert.equal(installFailed.nodes.some(node => node.props?.['data-pangea-update-action'] === 'install'), false)

  const missingBridge = await updateSettingsPageHarness(null, { bridgeMissing: true })
  assert.match(missingBridge.text, /当前环境不支持应用内升级/)
  assert.ok(missingBridge.nodes.some(node => node.props?.['data-pangea-update-action'] === 'import' && node.props.disabled === true))

  const statusError = await updateSettingsPageHarness(null, { actionError: '版本状态读取失败，请重试。' })
  assert.match(statusError.text, /暂时无法读取版本状态/)
  assert.match(statusError.text, /状态读取失败/)
  assert.ok(statusError.nodes.some(node => node.props?.['data-pangea-update-action'] === 'refresh' && node.props.disabled === false))
})


test('registers matching native slots and waits for the first restored session commit', async () => {
  const ctx = nativeHost()
  const { exported, source } = await loadClient({}, { queueMicrotask })
  assert.doesNotMatch(source, /betterSidebar|ReactDOM.createPortal|__DSH_MODULES__|createExtensionSettings/)
  ctx.uiWorkspace.openSession(undefined)
  exported.apply(ctx)
  assert.equal(ctx.registrations.get('main').options.key, 'pangea')
  assert.equal(ctx.registrations.has('sidebar.panellist'),false)
  for (const slot of ['sidebar','shell.leading','conversation.hero.brand.mark','settings.onboarding']) {
    assert.ok(ctx.registrations.get(slot).options.priority < 0)
  }
  assert.equal(ctx.registrations.get('settings.onboarding').options.id, 'welcome-notice')
  assert.ok(ctx.pangea.getPages().some(p=>p.id === 'settings'))
  ctx.uiWorkspace.openSession('session-1')
  assert.deepEqual(ctx.panels, [])
  await Promise.resolve()
  assert.deepEqual(ctx.panels, ['pangea'])
  ctx.layout.selectPanel(null)
  ctx.uiWorkspace.openSession('session-2')
  await Promise.resolve()
  assert.deepEqual(ctx.panels, ['pangea',null])
})

test('respects a selected native panel and ignores transient retained sessions', async () => {
  const ctx = nativeHost()
  const { exported } = await loadClient({}, { queueMicrotask })
  exported.apply(ctx)
  ctx.uiWorkspace.openSession(undefined)
  await Promise.resolve()
  assert.deepEqual(ctx.panels, [])
  ctx.layout.selectPanel('plugins')
  ctx.uiWorkspace.openSession('restored')
  await Promise.resolve()
  assert.deepEqual(ctx.panels, ['plugins'])
})

async function recoveryHost({ startEmpty = false, scheduler } = {}) {
  const ctx = nativeHost()
  const reply = Promise.withResolvers()
  let deadline, requests = 0
  const events = new EventTarget()
  const { exported } = await loadClient({}, {
    __PANGEA_INITIAL_CHAT__: { take() { requests++; return reply.promise } },
    queueMicrotask,
    setTimeout(fn, ms) {
      if (scheduler) return scheduler.set(fn,ms)
      assert.ok(ms > 0 && ms <= (requests === 0 ? 3000 : 12000))
      deadline = fn
    },
    clearTimeout(id) { if (scheduler) scheduler.clear(id); else deadline = undefined },
    addEventListener: (name, fn) => events.addEventListener(name, fn),
    removeEventListener: (name, fn) => events.removeEventListener(name, fn),
  })
  function source(value) {
    const listeners = new Set()
    return {
      value, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
      getSnapshot: () => value,
      notify() { for (const fn of [...listeners]) fn() },
    }
  }
  const sessions = ctx.sessions.list = source({
    phase: 'ready', ids: ['session-1', 'original'],
    byId: { 'session-1': { id: 'session-1', cwd: '/a' }, original: { id: 'original', cwd: '/a' } },
  })
  const spaces = ctx.workspaces.list = source({
    phase: 'ready', archivedSessionIds: [],
    items: [{ workspaceId: 'a', path: '/a', sessionIds: ['session-1', 'original'] }],
  })
  const panel = source({ activePanelId: null })
  ctx.layout.panelInfo = panel
  ctx.layout.selectPanel = id => { ctx.panels.push(id); panel.value.activePanelId = id; panel.notify() }
  if (startEmpty) ctx.uiWorkspace.openSession(undefined)
  exported.apply(ctx)
  if (startEmpty) {
    await Promise.resolve()
    assert.equal(requests, 0)
    ctx.uiWorkspace.openSession('session-1')
    assert.equal(requests, 0)
    ctx.opened.length = 0
  }
  await Promise.resolve()
  assert.equal(requests, 1)
  return {
    ctx, sessions, spaces, events, requests: () => requests, expired: () => !deadline, timeout: () => deadline(),
    async reply(data = { workspaceId:'a', sessionId:'original', taskId:'task-1' }) {
      if (data instanceof Error) reply.reject(data)
      else reply.resolve(data)
      await new Promise(resolve => setImmediate(resolve))
    },
  }
}

test('transient native retain followed by an empty selection leaves the real startup pending', async () => {
  const ctx = nativeHost()
  const { exported } = await loadClient({}, { queueMicrotask })
  exported.apply(ctx)
  ctx.uiWorkspace.openSession(undefined)
  await Promise.resolve()
  assert.deepEqual(ctx.panels, [])
  ctx.uiWorkspace.openSession('session-1')
  await Promise.resolve()
  assert.deepEqual(ctx.panels, ['pangea'])
})

test('manual input before the first native commit cancels the initial discussion request', async () => {
  for (const mode of ['keydown', 'pointerdown', 'session']) {
    const ctx = nativeHost()
    let requests = 0
    const events = new EventTarget()
    const { exported } = await loadClient({}, {
      queueMicrotask, setTimeout, clearTimeout,
      __PANGEA_INITIAL_CHAT__: { async take() { requests++; return null } },
      addEventListener: (name, fn) => events.addEventListener(name, fn),
      removeEventListener: (name, fn) => events.removeEventListener(name, fn),
    })
    exported.apply(ctx)
    if (mode === 'session') ctx.uiWorkspace.openSession('manual')
    else events.dispatchEvent(new Event(mode))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests, 0)
    assert.deepEqual(ctx.panels, [])
  }
})

test('a slow native catalog outlives the IPC timer without stealing manual focus', async () => {
  for (const userInput of [false, true]) {
    let now=0, next=0
    const tasks = new Map()
    const scheduler = {
      set(fn,delay) { tasks.set(++next,{fn,at:now+delay}); return next },
      clear(id) { tasks.delete(id) },
      advance(ms) { now+=ms; for (const [id,t] of tasks) if (t.at<=now) { tasks.delete(id); t.fn() } },
    }
    const h = await recoveryHost({scheduler})
    h.sessions.value.phase = 'pending'
    scheduler.advance(1400)
    await h.reply()
    scheduler.advance(3400)
    if (userInput) h.events.dispatchEvent(new Event('pointerdown'))
    h.sessions.value.phase = 'ready'
    h.sessions.notify()
    assert.deepEqual(h.ctx.opened,userInput ? [] : ['original'])
    assert.deepEqual(h.ctx.panels,[])
    assert.equal(tasks.size,0)
  }
})

test('opens only the recovered native discussion after both catalogs arrive', async () => {
  const h = await recoveryHost({ startEmpty: true })
  const { ctx, sessions, spaces } = h
  spaces.value.phase = 'pending'
  sessions.value.ids.pop()
  await h.reply()
  spaces.value.phase = 'ready'
  spaces.notify()
  assert.deepEqual(ctx.opened, []) // A retained byId row is not a Host list entry.
  sessions.value.ids.push('original')
  sessions.notify()
  assert.deepEqual(ctx.opened, ['original'])
  assert.deepEqual(ctx.panels, [])
  assert.equal(ctx.pangea.getSelectedTaskId(), 'task-1')
  assert.equal(h.expired(), true)
  ctx.uiWorkspace.openSession('session-1')
  sessions.notify()
  assert.deepEqual(ctx.opened, ['original', 'session-1'])
  assert.equal(h.requests(), 1)
})

test('invalid or unavailable recovery falls back to the workbench without opening another session', async () => {
  for (const mode of ['wrong-space','archive','subagent','cwd','missing','timeout','absent','error','open-failed']) {
    const { ctx, sessions, spaces, reply, timeout } = await recoveryHost()
    if (mode === 'wrong-space') spaces.value.items[0].workspaceId = 'b'
    if (mode === 'archive') spaces.value.archivedSessionIds.push('original')
    if (mode === 'subagent') sessions.value.byId.original.origin = 'subagent'
    if (mode === 'cwd') sessions.value.byId.original.cwd = '/elsewhere'
    if (mode === 'missing') sessions.value.ids.pop()
    if (mode === 'timeout') timeout()
    if (mode === 'open-failed') ctx.uiWorkspace.openSession = () => { throw Error('missing') }
    await reply(mode === 'absent' ? null : mode === 'error' ? Error('unavailable') : undefined)
    if (mode === 'missing') timeout()
    assert.deepEqual(ctx.panels, ['pangea'], mode)
    assert.deepEqual(ctx.opened, [], mode)
    assert.equal(ctx.pangea.getSelectedTaskId(), undefined, mode)
  }
})

test('late recovery never takes focus from a user action, even after returning to the same panel', async () => {
  for (const mode of ['session','panel','keydown','pointerdown']) {
    const { ctx, events, reply, expired } = await recoveryHost()
    if (mode === 'session') ctx.uiWorkspace.openSession('manual')
    else if (mode === 'panel') { ctx.layout.selectPanel('plugins'); ctx.layout.selectPanel(null) }
    else events.dispatchEvent(new Event(mode))
    await reply()
    assert.equal(expired(), true)
    assert.deepEqual(ctx.opened, mode === 'session' ? ['manual'] : [])
    assert.deepEqual(ctx.panels, mode === 'panel' ? ['plugins', null] : [])
    assert.equal(ctx.pangea.getSelectedTaskId(), undefined)
  }
})

test('uses the workspace matching a child or parent session without guessing an unrelated project', async () => {
  const { exported } = await loadClient()
  const sessions = { byId: { child: { parentId: 'root' }, loop: { parentId: 'loop' }, root: {} } }
  const workspaces = { items: [{ sessionIds: ['root'], workspaceId:'w', path:'/work' }] }
  const scope = exported.productScope('child',sessions,workspaces)
  assert.equal(scope.cwd,'/work')
  assert.equal(scope.sessionId,'child')
  assert.equal(scope.workspaceId,'w')
  assert.equal(exported.productScope('loop',sessions,workspaces),null)
  assert.equal(exported.productScope('other',sessions,workspaces),null)
})

test('maintains one page registry with per-session navigation and removes stale selections', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  const service = exported.createPangeaService(ctx)
  const page = { id:'workbench', title:'工作台', component:()=>null, default:true }
  service.registerPage(page)
  const dispose = service.registerPage({...page,default:false,id:'assets'})
  service.registerPage({...page,default:false,id:'disabled',available:()=>false})
  assert.throws(() => service.registerPage(page), /already registered/)
  assert.throws(() => service.registerPage({...page,id:'duplicate'}), /default page/)
  const scope = {sessionId:'other'}
  assert.equal(service.openPage(scope,'disabled'),false)
  assert.equal(service.openPage(scope,'assets'),true)
  assert.deepEqual(ctx.opened,['other'])
  assert.equal(service.activePage(scope).id,'assets')
  assert.equal(service.activePage({sessionId:'session-1'}).id,'workbench')
  dispose()
  assert.equal(service.activePage(scope).id,'workbench')
})

test('report reader preserves UTF-8 over byte windows and rejects changed documents and sessions', async () => {
  const ctx = nativeHost()
  const { exported } = await loadClient({}, { TextDecoder })
  const scope = { sessionId: 'session-1' }
  const content = Buffer.from('测试报告')
  let changed = false, requests = 0
  ctx.remote = { workspaceFiles: { async readBytes(id, path, { range: { offset } }) {
    requests++
    assert.equal(id, scope.sessionId)
    assert.equal(path, '/a/report.html')
    return { ok: true, value: { offset, data: content.subarray(offset, offset ? undefined : 2), eof: offset > 0, version: offset && changed ? 'v2' : 'v1' } }
  } } }
  const service = exported.createPangeaService(ctx)
  const signal = new AbortController().signal
  assert.equal(await service.readReport(scope, '/a/report.html', signal), '测试报告')
  changed = true
  await assert.rejects(service.readReport(scope, '/a/report.html', signal), /报告已变化/)
  await assert.rejects(service.readReport(scope, '/a/index.html', signal), /当前会话/)
  await assert.rejects(service.readReport({ sessionId: 'other' }, '/a/report.html', signal), /当前会话/)
  await assert.rejects(service.readReport(scope, '/a/report.html', AbortSignal.abort()), /aborted/i)
  assert.equal(requests, 4)
})

test('opens only the mounted session’s native tabs and percent-encodes file resources', async () => {
  const ctx = nativeHost(), frames = []
  ctx.sidebarRight.showForPangea = () => assert.fail('already in native chat')
  const { exported } = await loadClient({}, { requestAnimationFrame: fn => frames.push(fn) })
  const service = exported.createPangeaService(ctx)
  const scope = {sessionId:'session-1'}
  for (const tool of ['editor','terminal','browser']) assert.equal(service.openTool(scope,tool),true)
  assert.equal(service.openTool(scope,'unknown'),false)
  assert.equal(service.openFile(scope,'./a b/#test?.md'),true)
  frames.splice(0).forEach(fn => fn())
  assert.deepEqual(ctx.resources,['files','terminal','browser','dsh-resource://file/session/session-1/a%20b/%23test%3F.md'])
  assert.deepEqual(ctx.panels, [])
  assert.deepEqual(ctx.opened, [])
  service.openFile(scope,'/old/workspace.md')
  ctx.uiWorkspace.openSession('new')
  frames.splice(0).forEach(fn => fn())
  assert.equal(ctx.resources.length,4)
})

test('shares a deduplicated asset selection with the analysis page', async () => {
  const { exported } = await loadClient()
  const sidebar = nativeHost()
  const service = exported.createPangeaService(sidebar)
  service.registerPage({ id: 'analysis', title: '分析', component: () => null })
  const changes = []
  const dispose = service.subscribeRunDraft(() => changes.push(service.getRunDraft()))
  const scope = { sessionId: 'session-1', cwd: '/tmp/project' }

  assert.equal(service.requestRunCreation(scope, { assetIds: ['asset-2', 'asset-1', 'asset-2', ''] }), true)
  assert.deepEqual(Array.from(service.getRunDraft().assetIds), ['asset-2', 'asset-1'])
  assert.equal(service.getRunDraft().requestId, 1)
  assert.equal(changes.length, 1)
  assert.equal(service.activePage(scope).nativeId, 'dsh-pangea:analysis')

  dispose()
})

test('shares a selected Task between the workbench and analysis page', async () => {
  const { exported } = await loadClient()
  const service = exported.createPangeaService(nativeHost())
  const changes = []
  const dispose = service.subscribeTaskSelection(() => changes.push(service.getSelectedTaskId()))

  assert.equal(service.selectTask(' task-17 '), 'task-17')
  assert.equal(service.getSelectedTaskId(), 'task-17')
  assert.deepEqual(changes, ['task-17'])
  assert.equal(service.selectTask('task-17'), 'task-17')
  assert.deepEqual(changes, ['task-17'])

  dispose()
})

test('deep-links a report to the selected Run without a task index entry', async () => {
  const { exported } = await loadClient()
  const sidebar = nativeHost()
  const service = exported.createPangeaService(sidebar)
  service.registerPage({ id: 'analysis', title: '分析', component: () => null })
  const scope = { sessionId: 'session-1', cwd: '/tmp/project' }

  assert.equal(service.requestRunSelection(scope, 'analysis-260905-01'), true)
  const draft = service.getRunDraft()
  assert.equal(draft.revision, 1)
  assert.equal(draft.requestId, 1)
  assert.equal(draft.intent, 'select-run')
  assert.equal(draft.runId, 'analysis-260905-01')
  assert.deepEqual(Array.from(draft.assetIds), [])
  assert.equal(service.activePage(scope).nativeId, 'dsh-pangea:analysis')
})

test('assistant process retains full output and timestamped Run events', async () => {
  const react = {
    Fragment: Symbol('Fragment'),
    useRef:current=>({current}), useState:initial=>[initial,()=>{}], useCallback:fn=>fn, useEffect(){}, useLayoutEffect(){},
    createElement(type, props, ...children) {
      if (type?.name === 'ProcessOutput') return type({...props,children:children[0]})
      return { type, props: props ?? {}, children: children.flat(Infinity).filter(value => value !== null) }
    },
  }
  const { exported } = await loadClient(react)
  const output = 'first line\n' + 'x'.repeat(13000) + '\nlast line'
  const navigation = []
  const tree = exported.AssistantProcess({ context: {
    taskId: 'cpu', runId: 'run-42', activeConversationKind: 'analysis', onNavigateTo: (...args) => navigation.push(args), process: {
      status: 'running', output,
      events: [
        { at:'invalid', stage:'acp_job_settled', title:'任务收尾', label:'Diagnostic with IDs', tone:'ok', duration:'120 ms', note:'完成' },
        { at:'2026-09-26T10:00:00.000Z', stage:'ANALYZING', label:'正在检查访问控制', flowId:'flow-1' },
      ],
    },
  } })
  const walk = node => typeof node === 'object' && node !== null ? [node, ...node.children.flatMap(walk)] : []
  const nodes = walk(tree)
  const outputNode = nodes.find(node => node.props?.['data-pangea-assistant-process-output'])
  const runNode = nodes.find(node => node.props?.['data-pangea-assistant-process-run'])
  const eventTime = nodes.find(node => node.type === 'time')
  assert.equal(outputNode.children[0], output)
  assert.equal(outputNode.props['data-pangea-live-prose'], true)
  assert.equal(outputNode.props.tabIndex, 0)
  assert.equal(runNode.children[0], 'RUN 42')
  assert.equal(eventTime.props.dateTime, '2026-09-26T10:00:00.000Z')
  assert.ok(nodes.some(node => node.children.includes('正在检查访问控制')))
  const detail = nodes.find(node => node.props?.['data-pangea-event-data'])
  assert.ok(!detail.props.open)
  assert.ok(walk(detail.children[0]).some(node => node.children.includes('任务收尾')))
  assert.ok(walk(detail.children[1]).some(node => node.children.includes('Diagnostic with IDs')))
  assert.equal(nodes.filter(node => node.type === 'time').length, 1)
  nodes.find(node => node.props?.['data-pangea-assistant-process-flow']).props.onClick()
  assert.deepEqual(navigation, [['flow', 'flow-1']])
})

test('uses only the selected conversation and current attempt as the assistant session', async () => {
  const { exported } = await loadClient()
  const context = {
    taskId: 'task-06', attemptId: 'attempt-06', ownerSessionId: 'session-06',
    activeConversationId: 'analysis-06', activeConversationSessionId: 'session-06',
    conversations: [{ conversation_id: 'analysis-06', session_id: 'session-06', kind: 'analysis' }],
  }
  assert.equal(exported.assistantSessionId(context), 'session-06')
  assert.equal(exported.assistantSessionId({ ...context, activeConversationId: 'analysis-05' }), null)
  assert.equal(exported.assistantSessionId({ ...context, activeConversationSessionId: 'session-05' }), null)
  assert.equal(exported.assistantSessionId({ ...context, ownerSessionId: null }), null)
  assert.equal(exported.assistantSessionId({ ...context, ownerSessionId: 'session-retry' }), null)
  assert.equal(exported.assistantSessionId({ ...context, ownerSessionId: null, conversations: [
    { conversation_id: 'analysis-06', session_id: 'session-06', kind: 'assistant' },
  ] }), 'session-06')
  assert.equal(exported.shouldShowAssistantProcess({ taskId: 'failed-before-session', process: { error: 'snapshot denied' } }), true)
})

test('available intranet update keeps a notes entry without automatically downloading', async () => {
  const view = await updateSettingsPageHarness({ phase: 'available', source: 'intranet', currentVersion: '2.1.19', availableVersion: '2.1.20' }, { online: true, notes: true })
  assert.match(view.text, /发现 v2.1.20/)
  const entry = view.nodes.find(node => node.type === 'button' && node.children.includes('查看更新日志'))
  assert.ok(entry)
  assert.deepEqual(view.calls, [])
  await entry.props.onClick()
  assert.deepEqual(view.calls, ['notes'])
})


test('shares deduplicated fault-injection handoff context and opens the injection page', async () => {
  const { exported } = await loadClient()
  const sidebar = nativeHost()
  const service = exported.createPangeaService(sidebar)
  service.registerPage({ id: 'injection', title: '代码打桩', order: 15, component: () => null })
  let notifications = 0
  const unsubscribe = service.subscribeInjectionDraft(() => { notifications++ })
  assert.equal(service.requestFaultInjection({ sessionId: 'session-1' }, { runId: 'run-7', taskId: 'task-7', caseKeys: [' TC-01 ', 'TC-02', 'TC-01', ''] }), true)
  assert.equal(notifications, 1)
  assert.deepEqual([...service.getInjectionDraft().caseKeys], ['TC-01', 'TC-02'])
  assert.equal(service.getInjectionDraft().runId, 'run-7')
  assert.equal(service.getInjectionDraft().taskId, 'task-7')
  assert.equal(service.activePage({sessionId:'session-1'}).nativeId, 'dsh-pangea:injection')
  unsubscribe()
})

test('assistant page header retains back action and respects riskApplicable', async () => {
  const react = { createElement(type, props, ...children) { return { type, props: props ?? {}, children: children.flat(Infinity).filter(Boolean) } } }
  const { exported } = await loadClient(react)
  const walk = node => typeof node === 'object' && node !== null ? [node, ...node.children.flatMap(walk)] : []
  let closed = 0
  const noRisk = exported.AssistantPageHeader({ context: { taskTitle: '覆盖率补测', activeConversationKind: 'analysis', riskApplicable: false }, onClose() { closed++ } })
  const buttons = walk(noRisk).filter(node => node.type === 'button')
  const labels = buttons.map(node => node.children.filter(value => typeof value === 'string').join(''))
  const back = buttons.find(node => node.props['data-pangea-assistant-back'])
  assert.ok(labels.includes('返回任务'))
  assert.equal(back.children[0].type, 'svg')
  assert.equal(back.children[0].props['aria-hidden'], true)
  back.props.onClick()
  assert.equal(closed, 1)
  assert.equal(labels.some(label => label.includes('风险')), false)
})

test('environment handoffs route by mode and consumption clears both mounted pages', async () => {
  const { exported } = await loadClient()
  const sidebar = nativeHost()
  const service = exported.createPangeaService(sidebar)
  const scope = { sessionId: 'session-1', cwd: '/lab' }
  for (const id of ['execution', 'environments']) service.registerPage({ id, title: id, component: () => null })
  const snapshots = new Map()
  const subscriptions = ['execution', 'environments'].map(id =>
    service.subscribeLiveVerificationDraft(() => snapshots.set(id, service.getLiveVerificationDraft())))
  const request = (patch, target) => {
    assert.equal(service.requestLiveVerification(scope, patch), true)
    assert.equal(service.activePage(scope).nativeId, 'dsh-pangea:' + target)
    const draft = service.getLiveVerificationDraft()
    assert.equal(snapshots.get('execution'), draft)
    assert.equal(snapshots.get('environments'), draft)
    assert.equal(draft.workspace, scope.cwd)
    assert.equal(draft.mode, patch.mode)
    return draft
  }
  const verify = request({ mode: 'view_verification', verifyId: 'v1' }, 'execution')
  const view = request({ mode: 'view_environment', environmentId: 'lab-A' }, 'environments')
  assert.equal(view.environmentId, 'lab-A')
  assert.equal(view.verifyId, null)
  service.consumeLiveVerificationDraft(verify.requestId)
  assert.equal(service.getLiveVerificationDraft(), view)
  service.consumeLiveVerificationDraft(view.requestId)
  for (const draft of snapshots.values()) {
    assert.equal(draft.requestId, 0)
    assert.equal(draft.environmentId, undefined)
  }
  request({ mode: 'view_environment', environmentId: 'lab-B' }, 'environments')
  const create = request({ mode: 'configure_environment', runId: 'r1' }, 'environments')
  assert.equal(create.environmentId, null)
  assert.equal(create.runId, 'r1')
  request({ mode: 'direct_risk', environmentId: 'lab-C' }, 'execution')
  assert.equal(request({ mode: 'fault_injection' }, 'execution').environmentId, null)
  for (const dispose of subscriptions) dispose()
})

test('legacy configuration still works and unsupported environment links never create verification tasks', async () => {
  const { exported } = await loadClient()
  const sidebar = nativeHost()
  const service = exported.createPangeaService(sidebar)
  const scope = { sessionId: 'session-1', cwd: '/lab' }
  const configure = { mode: 'configure_environment' }
  const view = { mode: 'view_environment', environmentId: 'lab-A' }
  assert.equal(service.requestLiveVerification(scope, configure), false)
  assert.equal(service.getLiveVerificationDraft().requestId, 0)
  const removeExecution = service.registerPage({ id: 'execution', title: '核验', component: () => null })
  assert.equal(service.requestLiveVerification(scope, configure), true)
  assert.equal(service.activePage(scope).nativeId, 'dsh-pangea:execution')
  const draft = service.getLiveVerificationDraft()
  assert.equal(service.requestLiveVerification(scope, view), false)
  service.registerPage({ id: 'environments', title: '环境', component: () => null })
  for (const environmentId of [null, undefined, '  ', 42]) {
    assert.equal(service.requestLiveVerification(scope, { ...view, environmentId }), false)
  }
  assert.equal(service.getLiveVerificationDraft(), draft)
  assert.equal(sidebar.panels.length, 1)
  removeExecution()
  assert.equal(service.requestLiveVerification(scope, view), true)
  assert.equal(service.activePage(scope).nativeId, 'dsh-pangea:environments')
  assert.equal(service.requestLiveVerification(scope, { mode: 'direct_risk' }), false)
})

test('verification and injection links are consumed once without leaking a prior task or build', async () => {
  const { exported } = await loadClient()
  const service = exported.createPangeaService(nativeHost())
  for (const id of ['injection', 'execution']) service.registerPage({ id, title: id, component: () => null })
  const scope = { sessionId: 's', cwd: '/one' }
  service.requestLiveVerification(scope, { mode: 'view_verification', verifyId: 'v1', runId: 'r1', faultInjectionBuildId: 'b1', caseKeys: ['C'] })
  const old = service.getLiveVerificationDraft()
  service.requestLiveVerification(scope, { mode: 'direct_risk', runId: 'r2' })
  const current = service.getLiveVerificationDraft()
  service.consumeLiveVerificationDraft(old.requestId)
  assert.equal(service.getLiveVerificationDraft().requestId, current.requestId)
  assert.equal(current.workspace, scope.cwd)
  assert.equal(current.verifyId, null)
  assert.equal(current.faultInjectionBuildId, null)
  assert.deepEqual([...current.caseKeys], [])
  service.consumeLiveVerificationDraft(current.requestId)
  assert.equal(service.getLiveVerificationDraft().requestId, 0)
  service.requestFaultInjection(scope, { openTaskId: 'fi1', runId: 'r1', buildId: 'b1', caseKeys: ['B'] })
  const first = service.getInjectionDraft()
  service.requestFaultInjection(scope, { runId: 'r2' })
  service.consumeInjectionDraft(first.requestId)
  const second = service.getInjectionDraft()
  assert.equal(second.runId, 'r2')
  assert.equal(second.openTaskId, null)
  assert.equal(second.buildId, null)
  assert.deepEqual([...second.caseKeys], [])
  service.consumeInjectionDraft(second.requestId)
  assert.equal(service.getInjectionDraft().requestId, 0)
  service.requestFaultInjection(scope, { runId: 'r3' })
  assert.ok(service.getInjectionDraft().requestId > second.requestId)
})

test('registers a single product sidebar with native workspace and session destinations', async () => {
  const ctx = nativeHost(), { exported } = await loadClient({}, { queueMicrotask })
  exported.apply(ctx)
  assert.equal(typeof ctx.registrations.get('sidebar').component,'function')
  assert.deepEqual([...ctx.pangea.getPages()].map(page => page.id), ['sessions','workspaces','settings'])
  assert.equal(typeof ctx.pangea.openSession, 'function')
})

test('a new navigation never brings task selection or pending cross-page transfers from another workspace', async () => {
  const ctx = nativeHost(), { exported } = await loadClient({}, { queueMicrotask })
  exported.apply(ctx)
  const service = ctx.pangea
  service.selectTask('first')
  service.updateRunDraft({assetIds:['doc-A']})
  service.updateInjectionDraft({taskId:'i1'})
  service.updateLiveVerificationDraft({runId:'r1'})
  ctx.uiWorkspace.openSession('session-2')
  assert.equal(service.getSelectedTaskId(), undefined)
  assert.deepEqual([...service.getRunDraft().assetIds], [])
  assert.equal(service.getInjectionDraft().taskId, null)
  assert.equal(service.getLiveVerificationDraft().runId, null)
  service.selectTask('second')
  ctx.uiWorkspace.openSession('session-1')
  assert.equal(service.getSelectedTaskId(), 'first')
  assert.deepEqual([...service.getRunDraft().assetIds], ['doc-A'])
  assert.equal(service.getInjectionDraft().taskId, 'i1')
  assert.equal(service.getLiveVerificationDraft().runId, 'r1')
})

test('registration rejects incomplete descriptors before publishing a new snapshot', async () => {
  const { exported } = await loadClient(), service = exported.createPangeaService(nativeHost())
  const previous = service.getSnapshot()
  for (const page of [{}, {id:' '}, {id:'x',title:42,component(){}}, {id:'x',title:'x'}]) {
    assert.throws(() => service.registerPage(page),/PANGEA page/)
  }
  assert.equal(previous,service.getSnapshot())
})

test('preserves page order, groups equal priorities by registration and keeps disposal idempotent', async () => {
  const { exported } = await loadClient(), service = exported.createPangeaService(nativeHost())
  let changes = 0
  const stop = service.subscribe(() => { changes++ })
  const pages = ['third','first','second'].map((id,index) => service.registerPage({
    id, title:id, order:index===0 ? 3 : 1, component(){},
  }))
  assert.deepEqual([...service.getPages()].map(page => page.id), ['first','second','third'])
  assert.ok(Object.isFrozen(service.getSnapshot().pages))
  pages[0](); pages[0]()
  stop()
  pages[1]()
  assert.equal(changes,4)
})

test('late business registration provides the default page without moving an open DSH panel', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  const service = exported.createPangeaService(ctx)
  const scope = { sessionId:'session-1' }
  assert.equal(service.activePage(scope),undefined)
  service.registerPage({id:'home',title:'home',default:true,component(){}})
  assert.equal(service.activePage(scope).id,'home')
  assert.deepEqual(ctx.panels,[])
})

test('opening an already active page preserves DSH session and current selection', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  const service = exported.createPangeaService(ctx)
  service.registerPage({id:'analysis',title:'analysis',component(){}})
  for (let i=0;i<2;i++) assert.equal(service.openPage({sessionId:'session-1'},'analysis'),true)
  assert.deepEqual(ctx.opened,[])
  assert.deepEqual(ctx.panels,['pangea'])
})

test('unavailable business pages cannot override a valid page in a different workspace', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  const service = exported.createPangeaService(ctx)
  service.registerPage({id:'assets',title:'assets',available:(_,scope)=>scope.cwd==='/a',component(){}})
  const scope = {sessionId:'session-1',cwd:'/a'}
  assert.equal(service.openPage(scope,'assets'),true)
  assert.equal(service.openPage({sessionId:'session-2',cwd:'/b'},'assets'),false)
  assert.equal(service.activePage(scope).id,'assets')
  assert.deepEqual(ctx.opened,[])
})

test('restoring a requested destination does not switch sessions until the UI selects it', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  const service = exported.createPangeaService(ctx)
  service.registerPage({id:'analysis',title:'analysis',component(){}})
  assert.equal(service.registerProductSession('  ','analysis'),false)
  assert.equal(service.registerProductSession('session-2','analysis'),true)
  assert.equal(service.activePage({sessionId:'session-2'}).id,'analysis')
  assert.deepEqual(ctx.panels,[])
  assert.deepEqual(ctx.opened,[])
})

test('missing native tools fail before touching the users active DSH view', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  ctx.sidebarRightTabs.get = () => undefined
  const service = exported.createPangeaService(ctx)
  assert.equal(service.openTool({sessionId:'session-1'},'browser'),false)
  assert.equal(service.openFile({sessionId:'session-1'},'/tmp/example'),false)
  assert.deepEqual(ctx.panels,[])
})

test('empty file and session arguments never cause an implicit active workspace fallback', async () => {
  const ctx = nativeHost(), { exported } = await loadClient()
  const service = exported.createPangeaService(ctx)
  assert.equal(service.openFile({},'/tmp/file'),false)
  assert.equal(service.openFile({sessionId:'session-1'},'   '),false)
  assert.equal(service.openTool({},'terminal'),false)
  assert.deepEqual(ctx.resources,[])
  assert.deepEqual(ctx.panels,[])
})

test('DSH file addresses preserve drive letters, absolute paths, segments and Chinese names', async () => {
  const { exported } = await loadClient()
  assert.equal(exported.sessionFileAddress('s','C:\\dir\\file.js'),'dsh-resource://file/session/s/C:/dir/file.js')
  assert.equal(exported.sessionFileAddress('a/b','/报告/1.txt'),'dsh-resource://file/session/a%2Fb//%E6%8A%A5%E5%91%8A/1.txt')
})

test('文件, 终端, 浏览器 and file links keep the business page in place, only 新建会话 starts chat', async () => {
  const ctx = nativeHost(), frames = [], shown = [], started = []
  const react = {
    createElement(type, props, ...children) { return { type, props, children: children.flat(Infinity) } },
    useCallback: fn => fn, useSyncExternalStore: (_subscribe, read) => read(),
  }
  const { exported } = await loadClient(react, { queueMicrotask, requestAnimationFrame: fn => frames.push(fn) })
  const scope = { sessionId: 'session-1' }
  ctx.workspaces.list.getSnapshot = () => ({ items: [{ workspaceId: 'work', sessionIds: [scope.sessionId] }] })
  ctx.uiWorkspace.startSession = id => started.push(id)
  ctx.sidebarRight.mounted.getSnapshot = () => shown.at(-1)
  ctx.sidebarRight.showForPangea = id => { shown.push(id); return true }
  exported.apply(ctx)
  ctx.pangea.registerPage({ id: 'assets', title: 'assets', component() {} })
  ctx.pangea.openPage(scope, 'assets')
  const nav = ctx.registrations.get('sidebar').component({ useRemoteAccess: () => true })
  const walk = node => node?.children ? [node, ...node.children.flatMap(walk)] : []
  const nodes = walk(nav.type(nav.props))
  const click = label => nodes.find(n => n.type === 'button' && n.props['aria-label'] === label).props.onClick()
  assert.deepEqual(shown, [])
  for (const label of ['文件', '终端', '浏览器']) click(label)
  assert.equal(ctx.pangea.openFile(scope, './a b/报告.md'), true)
  assert.deepEqual(shown, Array(4).fill(scope.sessionId))
  assert.deepEqual(ctx.resources, [])
  frames.forEach(fn => fn())
  assert.deepEqual(ctx.resources, ['files', 'terminal', 'browser', 'dsh-resource://file/session/session-1/a%20b/%E6%8A%A5%E5%91%8A.md'])
  assert.deepEqual(ctx.panels, ['pangea'])
  assert.deepEqual(ctx.opened, [])
  assert.deepEqual(started, [])
  assert.equal(ctx.pangea.activePage(scope).id, 'assets')
  click('新建会话')
  assert.deepEqual(started, ['work'])
})

test('stale requests never switch sessions and queued tools respect subsequent navigation', async () => {
  const frames = []
  const { exported } = await loadClient({}, { requestAnimationFrame: fn => frames.push(fn) })
  const scope = { sessionId: 'session-1' }
  for (const change of ['session', 'panel', 'page', 'mount', 'tool']) {
    const ctx = nativeHost(), service = exported.createPangeaService(ctx)
    for (const id of ['assets', 'execution']) service.registerPage({ id, title: id, component() {} })
    service.openPage(scope, 'assets')
    ctx.sidebarRight.mounted.getSnapshot = () => scope.sessionId
    let shown = 0
    ctx.sidebarRight.showForPangea = () => { shown++; return true }
    assert.equal(service.openFile({ sessionId: 'session-2' }, '/stale.md'), false)
    assert.equal(service.openTool({ sessionId: 'session-2' }, 'terminal'), false)
    assert.equal(shown, 0)
    assert.deepEqual(ctx.opened, [])
    assert.equal(service.openTool(scope, 'browser'), true)
    assert.equal(service.openFile(scope, 'file.js'), true)
    assert.equal(shown, 2)
    if (change === 'session') ctx.uiWorkspace.openSession('session-2')
    if (change === 'panel') ctx.layout.selectPanel(null)
    if (change === 'page') service.openPage(scope, 'execution')
    if (change === 'mount') ctx.sidebarRight.mounted.getSnapshot = () => 'session-2'
    if (change === 'tool') ctx.sidebarRightTabs.get = () => undefined
    frames.splice(0).forEach(fn => fn())
    assert.deepEqual(ctx.resources, [], change)
  }
})

test('adapter refusal, missing Desktop integration or a native error never fall back to chat', async () => {
  const ctx = nativeHost(), frames = [], warnings = []
  const { exported } = await loadClient({}, {
    __PANGEA_WORKBENCH__: { root: '/a' }, requestAnimationFrame: fn => frames.push(fn),
    console: { warn: (...args) => warnings.push(args) },
  })
  const scope = { sessionId: 'session-1' }, service = exported.createPangeaService(ctx)
  ctx.layout.selectPanel('pangea')
  ctx.sidebarRight.mounted.getSnapshot = () => undefined
  assert.equal(service.openTool(scope, 'browser'), false)
  ctx.sidebarRight.showForPangea = () => false
  assert.equal(service.openTool(scope, 'terminal'), false)
  ctx.sidebarRight.showForPangea = () => { throw Error('unavailable') }
  assert.equal(service.openFile(scope, 'file.js'), false)
  assert.equal(frames.length, 0)
  ctx.sidebarRight.showForPangea = () => true
  ctx.sidebarRight.mounted.getSnapshot = () => scope.sessionId
  ctx.sidebarRight.openTab = () => { throw Error('removed') }
  assert.equal(service.openTool(scope, 'editor'), true)
  frames.shift()()
  assert.equal(warnings.length, 2)
  assert.deepEqual(ctx.panels, ['pangea'])
  assert.deepEqual(ctx.opened, [])
  assert.deepEqual(ctx.resources, [])
})

test('standalone Web keeps a mounted sidebar and uses the legacy conversation only when required', async () => {
  const ctx = nativeHost(), { exported } = await loadClient({}, { requestAnimationFrame: fn => fn() })
  const service = exported.createPangeaService(ctx), scope = { sessionId: 'session-1' }
  ctx.layout.selectPanel('pangea')
  assert.equal(service.openTool(scope, 'editor'), true)
  assert.deepEqual(ctx.panels, ['pangea'])
  ctx.sidebarRight.mounted.getSnapshot = () => ctx.panels.at(-1) === null ? scope.sessionId : undefined
  assert.equal(service.openTool(scope, 'terminal'), true)
  assert.deepEqual(ctx.panels, ['pangea', null])
  ctx.layout.selectPanel('plugins')
  assert.equal(service.openTool(scope, 'browser'), false)
  assert.deepEqual(ctx.panels, ['pangea', null, 'plugins'])
  assert.deepEqual(ctx.resources, ['files', 'terminal'])
  assert.deepEqual(ctx.opened, [])
})

test('when no DSH session is selected, the product opens workspace management without creating a session', async () => {
  const react = {
    createElement(type, props, ...children) { return {type,props,children} },
    useCallback: fn=>fn, useSyncExternalStore: (_subscribe, read)=>read(), useMemo:fn=>fn(),
  }
  const ctx=nativeHost(), {exported}=await loadClient(react,{queueMicrotask})
  ctx.uiWorkspace.openSession(undefined)
  exported.apply(ctx)
  const panel=ctx.registrations.get('main').component({})
  const view=panel.type(panel.props)
  assert.equal(view.props.page.id,'workspaces')
  assert.equal(ctx.pangea.openPage(null,'sessions'),true)
  assert.equal(ctx.pangea.activePage(null).id,'sessions')
  assert.equal(ctx.pangea.openPage(null,'settings'),false)
  assert.deepEqual(ctx.opened,[undefined])
})

test('registered main panel forwards the native cwd and session to a feature page', async () => {
  const react = {
    createElement(type, props, ...children) { return {type,props,children} },
    useCallback:fn=>fn, useSyncExternalStore:(_subscribe,read)=>read(), useMemo:fn=>fn(),
    useState:value=>[value,()=>{}], useLayoutEffect() {}, Activity:Symbol('activity'),
  }
  const ctx=nativeHost(), {exported}=await loadClient(react,{queueMicrotask})
  exported.apply(ctx)
  ctx.pangea.registerPage({id:'workbench',title:'工作台',default:true,component(){}})
  const panel=ctx.registrations.get('main').component({})
  const stack=panel.type(panel.props).children[0]
  const entry=stack.type(stack.props)[0]
  assert.equal(entry.props.mode,'visible')
  assert.equal(entry.children[0].props.scope.cwd,'/a')
  assert.equal(entry.children[0].props.scope.sessionId,'session-1')
})

test('business records are read-only and a mismatched discussion cannot target the native composer', async () => {
  const react={ createElement(type, props, ...children) { return {type,props,children} } }
  const {exported}=await loadClient(react)
  const opened = []
  const panel=(kind,active='id')=>exported.TaskAssistant({
    context:{ taskId:'t',activeConversationKind:kind,activeConversationId:'c',activeConversationSessionId:active,
      conversations:[{conversation_id:'c',session_id:'id',kind}] },
    service:{openSession:id=>opened.push(id)},
  })
  assert.equal(panel('analysis').children.at(-1).type,exported.AssistantProcess)
  assert.equal(panel('architecture').children.at(-1).type,exported.AssistantProcess)
  assert.equal(panel('assistant','other').children.at(-1),null)
  panel('assistant').children.at(-1).props.onClick()
  assert.deepEqual(opened,['id'])
})

test('without an updater bridge the settings overview indicates unsupported, never perpetual loading', async () => {
  const view=await updateSettingsPageHarness(null,{bridgeMissing:true,section:'general'})
  assert.match(view.text,/当前环境不支持/)
  assert.doesNotMatch(view.text,/正在读取/)
})

test('设置可直接进入构建包管理，保留流程绑定和应用更新入口', async () => {
  const view = await updateSettingsPageHarness({ phase: 'idle' })
  const packageSettings = () => null
  view.service.registerPage({ id: 'injection', title: '代码打桩', component: () => null, packageSettings })
  const menu = view.render()
  assert.match(menu.text, /流程绑定/)
  assert.match(menu.text, /版本与升级/)
  menu.nodes.find(node => node.children.includes('构建包管理')).props.onClick()
  assert.equal(view.render().nodes.find(node => node.type === packageSettings).props.visible, true)
})

test('设置通过已注册的团队知识库页面提供 CodeHub 配置', async () => {
  const view = await updateSettingsPageHarness({ phase: 'idle' }, { section: 'general' })
  assert.doesNotMatch(view.render().text, /配置知识源/)
  const knowledgeSettings = () => null
  view.service.registerPage({ id: 'knowledge', title: '团队知识库', component: () => null, knowledgeSettings })
  const menu = view.render()
  assert.match(menu.text, /配置知识源/)
  menu.nodes.find(node => node.type === 'button' && node.children.includes('团队知识库')).props.onClick()
  assert.equal(view.render().nodes.find(node => node.type === knowledgeSettings).props.visible, true)
})

test('PageStack 连续切页保持已访问页面挂载且不触发冗余 useLayoutEffect 重渲染', async () => {
  const refs = []
  let refCursor = 0
  let stateCalls = 0
  let layoutEffectCalls = 0
  const react = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useCallback: fn => fn,
    useSyncExternalStore: (_subscribe, read) => read(),
    useMemo: fn => fn(),
    useRef(initial) {
      const index = refCursor++
      if (!(index in refs)) refs[index] = { current: initial }
      return refs[index]
    },
    useState(initial) { stateCalls++; return [initial, () => {}] },
    useLayoutEffect() { layoutEffectCalls++ },
    Activity: Symbol('activity'),
  }
  const ctx = nativeHost()
  const { exported } = await loadClient(react, { queueMicrotask })
  exported.apply(ctx)
  const scope = { sessionId: 'session-1', cwd: '/a' }
  ctx.pangea.registerPage({ id: 'workbench', title: '工作台', order: 1, default: true, component() {} })
  ctx.pangea.registerPage({ id: 'analysis', title: 'PANGEA 分析', order: 2, component() {} })
  ctx.pangea.registerPage({ id: 'execution', title: '真机核验', order: 3, component() {} })
  const renderStack = () => {
    const panel = ctx.registrations.get('main').component({})
    const stack = panel.type(panel.props).children[0]
    refCursor = 0
    return Array.from(stack.type(stack.props), entry => [entry.props.key, entry.props.mode, entry.children[0].props.visible])
  }
  assert.deepEqual(renderStack(), [['workbench', 'visible', true]])
  ctx.pangea.openPage(scope, 'analysis')
  assert.deepEqual(renderStack(), [['workbench', 'hidden', false], ['analysis', 'visible', true]])
  ctx.pangea.openPage(scope, 'execution')
  assert.deepEqual(renderStack(), [['workbench', 'hidden', false], ['analysis', 'hidden', false], ['execution', 'visible', true]])
  ctx.pangea.openPage(scope, 'workbench')
  assert.deepEqual(renderStack(), [['workbench', 'visible', true], ['analysis', 'hidden', false], ['execution', 'hidden', false]])
  assert.equal(stateCalls, 0)
  assert.equal(layoutEffectCalls, 0)
})

test('pangea-wait 使用共享视口懒挂载且不在挂载或 ResizeObserver 回调前触发同步布局读取', async () => {
  const ioInstances = []
  const roInstances = []
  const pendingRafs = new Map()
  let nextRafId = 1
  let layoutReads = 0
  const noop = () => {}
  const makeCtx2d = () => ({
    save: noop, restore: noop, rotate: noop, scale: noop, translate: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop, ellipse: noop,
    stroke: noop, fill: noop, clearRect: noop, setTransform: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  })
  class FakeElement {
    constructor(tag = 'div') {
      this.tagName = tag
      this.attrs = new Map()
      this.dataset = {}
      this.children = []
      this.parentElement = null
      this.isConnected = false
      this.style = {}
    }
    getAttribute(key) { return this.attrs.has(key) ? this.attrs.get(key) : null }
    setAttribute(key, value) {
      const prev = this.getAttribute(key)
      this.attrs.set(key, String(value))
      if (key === 'data-painted') this.dataset.painted = String(value)
      this.attributeChangedCallback?.(key, prev, String(value))
    }
    removeAttribute(key) {
      this.attrs.delete(key)
      if (key === 'data-painted') delete this.dataset.painted
    }
    append(child) { child.parentElement = this; this.children.push(child) }
    querySelector(sel) { return this.children.find(c => c.tagName === sel) ?? null }
    remove() {
      if (!this.parentElement) return
      const idx = this.parentElement.children.indexOf(this)
      if (idx >= 0) this.parentElement.children.splice(idx, 1)
      this.parentElement = null
    }
    addEventListener() {}
    removeEventListener() {}
  }
  class FakeCanvas extends FakeElement {
    constructor() { super('canvas'); this.width = 300; this.height = 150 }
    getContext() { return makeCtx2d() }
    get clientWidth() { layoutReads++; return 32 }
    get clientHeight() { layoutReads++; return 32 }
    getBoundingClientRect() { layoutReads++; return { width: 32, height: 32, left: 0, top: 0 } }
  }
  const defs = new Map()
  class FakeIntersectionObserver {
    constructor(cb) { this.cb = cb; this.observed = new Set(); ioInstances.push(this) }
    observe(target) { this.observed.add(target) }
    unobserve(target) { this.observed.delete(target) }
    disconnect() { this.observed.clear() }
  }
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; this.observed = new Set(); roInstances.push(this) }
    observe(target) { this.observed.add(target) }
    disconnect() { this.observed.clear() }
  }
  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }
  const win = {
    devicePixelRatio: 2,
    HTMLElement: FakeElement,
    CanvasRenderingContext2D: function CanvasRenderingContext2D() {},
    IntersectionObserver: FakeIntersectionObserver,
    ResizeObserver: FakeResizeObserver,
    MutationObserver: FakeMutationObserver,
    customElements: {
      get: name => defs.get(name),
      define(name, cls) { defs.set(name, cls) },
    },
    requestAnimationFrame(fn) { const id = nextRafId++; pendingRafs.set(id, fn); return id },
    cancelAnimationFrame(id) { pendingRafs.delete(id) },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  const doc = {
    defaultView: win,
    hidden: false,
    documentElement: { dataset: {} },
    getElementById: () => ({}),
    createElement: tag => tag === 'canvas' ? new FakeCanvas() : new FakeElement(tag),
    addEventListener() {},
    removeEventListener() {},
  }
  win.document = doc
  const ctx = nativeHost()
  const { exported } = await loadClient({}, {
    queueMicrotask,
    document: doc,
    window: win,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
  })
  exported.apply(ctx)
  const WaitEl = defs.get('pangea-wait')
  assert.ok(WaitEl)

  const mountEl = (kind, mode) => {
    const el = new WaitEl()
    Object.setPrototypeOf(el, WaitEl.prototype)
    el.attrs.set('kind', kind)
    el.attrs.set('mode', mode)
    el.isConnected = true
    el.connectedCallback()
    return el
  }
  const items = Array.from({ length: 5 }, () => mountEl('inline', 'thinking'))
  assert.equal(ioInstances.length, 1)
  assert.equal(ioInstances[0].observed.size, 5)
  assert.equal(layoutReads, 0)
  assert.equal(pendingRafs.size, 0)
  assert.ok(items.every(el => !el.querySelector('canvas') && !el.dataset.painted))

  ioInstances[0].cb(items.map(target => ({ target, isIntersecting: false })))
  assert.ok(items.every(el => !el.querySelector('canvas')))
  assert.equal(layoutReads, 0)

  ioInstances[0].cb([{ target: items[0], isIntersecting: true }])
  const canvas0 = items[0].querySelector('canvas')
  assert.ok(canvas0)
  assert.equal(items[0].dataset.painted, 'true')
  assert.equal(layoutReads, 0)
  assert.equal(pendingRafs.size, 0)

  const ro0 = roInstances.find(ro => ro.observed.has(canvas0))
  ro0.cb([{ target: canvas0, contentRect: { width: 32, height: 32 } }])
  assert.equal(layoutReads, 0)
  assert.equal(pendingRafs.size, 1)

  ioInstances[0].cb([{ target: items[0], isIntersecting: false }])
  assert.equal(pendingRafs.size, 0)

  items[0].isConnected = false
  items[0].disconnectedCallback()
  assert.equal(ioInstances[0].observed.has(items[0]), false)
  assert.equal(items[0].querySelector('canvas'), null)
  assert.equal(items[0].dataset.painted, undefined)

  const revealEl = mountEl('field', 'working')
  ioInstances[0].cb([{ target: revealEl, isIntersecting: false }])
  revealEl.setAttribute('mode', 'success')
  ioInstances[0].cb([{ target: revealEl, isIntersecting: true }])
  assert.equal(revealEl.querySelector('canvas'), null)
  assert.equal(revealEl.dataset.painted, undefined)
})

