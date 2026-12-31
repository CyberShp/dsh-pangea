import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { panelSlot } from './panel-slots.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
const sameDeps = (left, right) => left && right && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
const deferred = () => {
  let resolve
  return { promise: new Promise(done => { resolve = done }), resolve: value => resolve(value) }
}
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes)
  return node?.children ? [node, ...node.children.flatMap(nodes)] : []
}
function content(node) {
  if (Array.isArray(node)) return node.map(content).join(' ')
  return node?.children ? content(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''
}
const activeTask = { task_id: 'task-1', run_id: 'run-1', title: 'TLS 握手分析', repository: 'repo', target: 'TLS', status: 'running', execution_status: 'running' }
const homeResponse = (tasks = [activeTask]) => ({ status: 'ok', view: 'home', compatibility: { compatible: null, checked: false },
  tasks: { items: tasks }, runs: { items: [] }, capabilities: { repositories: ['repo'] } })

// Exercise the real page's request/effect dependencies, including deferred HTTP
// responses and polling clocks. Callback memoization follows React semantics.
async function harness({ page = 'workbench', visible = true, onWorkbench, onRepositories, onState, runDraft } = {}) {
  const pageSlots = new Map()
  const getSlots = id => {
    let slot = pageSlots.get(id)
    if (!slot) {
      slot = { states: [], refs: [], effects: [], callbacks: [] }
      pageSlots.set(id, slot)
    }
    return slot
  }
  const initialSlots = getSlots(page)
  let { states, refs, effects, callbacks } = initialSlots
  const requests = [], navigation = [], events = [], timers = new Map(), pages = []
  const draftListeners = new Set(), visibilityListeners = new Set()
  const publishDraft = value => { runDraft = value; for (const listener of draftListeners) listener() }
  let stateIndex, refIndex, effectIndex, callbackIndex, pending, tree, exported, dirty = true, now = 0, timerId = 0
  let scope = { cwd: '/workspace', sessionId: 'session-1' }, shown = visible, currentPage = page
  const bodyAttributes = new Map()
  const schedule = (fn, delay = 0) => { const id = ++timerId; timers.set(id, { fn, at: now + delay }); return id }
  const react = {
    Fragment: Symbol('Fragment'), createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState(initial) {
      const key = stateIndex++, slotStates = states
      if (!(key in slotStates)) slotStates[key] = typeof initial === 'function' ? initial() : initial
      return [slotStates[key], update => { const value = typeof update === 'function' ? update(slotStates[key]) : update; if (!Object.is(value, slotStates[key])) { slotStates[key] = value; dirty = true } }]
    },
    useRef(initial) { const key = refIndex++; return refs[key] ??= { current: initial } },
    useCallback(fn, deps) { const key = callbackIndex++; if (!sameDeps(callbacks[key]?.deps, deps)) callbacks[key] = { fn, deps }; return callbacks[key].fn },
    useEffect(fn, deps) {
      const key = effectIndex++, slotEffects = effects, previous = slotEffects[key]
      if (!sameDeps(previous?.deps, deps)) pending.push(() => { previous?.cleanup?.(); slotEffects[key] = { deps, cleanup: fn() } })
    },
  }
  const sandbox = { URLSearchParams, AbortController, console,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail } },
    document: { visibilityState: 'visible', body: { setAttribute(key, value) { bodyAttributes.set(key, value) }, getAttribute(key) { return bodyAttributes.get(key) }, removeAttribute(key) { bodyAttributes.delete(key) } },
      addEventListener(name, listener) { if (name === 'visibilitychange') visibilityListeners.add(listener) },
      removeEventListener(name, listener) { if (name === 'visibilitychange') visibilityListeners.delete(listener) } },
    fetch: async (input, init = {}) => {
      const url = new URL(input, 'https://fixture'), call = { path: url.pathname, query: Object.fromEntries(url.searchParams), signal: init.signal }
      requests.push(call)
      let result
      if (url.pathname.endsWith('/workbench')) result = await (onWorkbench?.(call) ?? homeResponse())
      else if (url.pathname.endsWith('/repositories')) result = await (onRepositories?.(call) ?? { status: 'ok', repositories: [{ name: 'repo' }], onboarding_required: false })
      else if (url.pathname.endsWith('/state')) result = await (onState?.(call) ?? { status: 'ok', current: { run_id: 'run-1', details: {} }, runs: [] })
      else throw new Error(`Unexpected request ${input}`)
      return { ok: result.status === 'ok', status: result.status === 'ok' ? 200 : 500, json: async () => result }
    },
  }
  sandbox.window = { dispatchEvent(event) { events.push(event) }, setTimeout: schedule, clearTimeout: id => timers.delete(id), addEventListener() {}, removeEventListener() {}, localStorage: { getItem() { return null } },
    __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? react : {}) } } }
  vm.runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), sandbox)
  const ctx = { pangea: {
    registerPage(value) { pages.push(value) },
    openBindings(value) { navigation.push({ type: 'bindings', scope: value }); return true },
    getRunDraft() { return runDraft },
    subscribeRunDraft(listener) { draftListeners.add(listener); return () => draftListeners.delete(listener) },
    requestRunCreation(value) { navigation.push({ type: 'create', scope: value }); return true },
    selectTask(taskId) { navigation.push({ type: 'select-task', taskId }) },
    updateRunDraft(value) { navigation.push({ type: 'draft', value }); publishDraft(value) },
    openPage(value, pageId) { navigation.push({ type: 'page', pageId, scope: value }); return true },
  }, effect(fn) { return fn() } }
  exported.apply(ctx)
  function render() {
    let iterations = 0
    do {
      assert.ok(++iterations < 25, 'effects must settle without repeated request/render loops')
      dirty = false; stateIndex = refIndex = effectIndex = callbackIndex = 0; pending = []
      const slot = getSlots(currentPage)
      states = slot.states; refs = slot.refs; effects = slot.effects; callbacks = slot.callbacks
      const panel = pages.find(value => value.id === currentPage).component({ scope, visible: shown })
      tree = panel.type(panel.props)
      for (const run of pending) run()
    } while (dirty)
  }
  async function settle() {
    for (let turn = 0; turn < 8; turn++) {
      if (dirty) render()
      const due = [...timers].filter(([, value]) => value.at <= now)
      for (const [id, timer] of due) { timers.delete(id); timer.fn() }
      await tick()
    }
    if (dirty) render()
  }
  render(); await settle()
  return { requests, navigation, events, settle, text: () => content(tree), nodes: () => nodes(tree),
    route: () => ({ runId: states[4], taskId: states[5], screen: states[16], history: states[17] }),
    async receiveDraft(value) { publishDraft(value); await settle() },
    async click(label) {
      const button = nodes(tree).find(node => node.type === 'button' && content(node).trim() === label)
      assert.ok(button, `missing button ${label}`)
      assert.equal(Boolean(button.props.disabled), false, `${label} must be usable`)
      await button.props.onClick(); await settle()
    },
    async advance(milliseconds) { now += milliseconds; await settle() },
    async change(next = {}) { scope = { ...scope, ...next }; dirty = true; await settle() },
    async show(value) { shown = value; dirty = true; await settle() },
    async switchPage(nextPage) {
      currentPage = nextPage
      dirty = true
      await settle()
    },
    async coverageForm(draft) {
      states[16] = { type: 'create', createStep: 2, createView: 'coverage' }
      states[panelSlot.createForm] = { ...states[panelSlot.createForm], ...draft }
      dirty = true
      await settle()
    },
    async reconnect() {
      // A hidden React Activity tears down effects, retaining state and refs.
      for (const effect of effects) effect?.cleanup?.()
      effects.length = 0
      dirty = true
      await settle()
    },
    async documentVisibility(value) {
      sandbox.document.visibilityState = value
      for (const listener of visibilityListeners) listener()
      await settle()
    },
    cleanup() {
      for (const slot of pageSlots.values()) {
        for (const effect of slot.effects) effect?.cleanup?.()
      }
      timers.clear()
    },
  }
}

test('a settings detour keeps coverage inputs and immediately reloads the selected Skill on return', async () => {
  let skill = { name: '旧服务', available: false, reason: '已停用' }
  const h = await harness({ page: 'analysis', runDraft: { requestId: 1, intent: 'create', assetIds: [] },
    onWorkbench: () => ({ ...homeResponse([]), compatibility: { compatible: true },
      capabilities: { repositories: ['repo'], workflow_versions: ['source-first-v1'], coverage_query_skill: skill } }) })
  try {
    await h.coverageForm({ repository: 'repo', coverage_product: '储存系统', coverage_version: 'C00', coverage_module: 'tls/handshake' })
    assert.match(h.text(), /旧服务 · 已停用/)
    await h.click('前往流程绑定')
    assert.equal(h.navigation.at(-1).type, 'bindings')
    skill = { name: '质量部测试', available: true }
    await h.reconnect()
    assert.equal(h.route().screen.createView, 'coverage')
    assert.match(h.text(), /质量部测试 · 已就绪/)
    for (const value of ['储存系统', 'C00', 'tls/handshake']) assert.ok(h.nodes().some(n => n.props.value === value))
    assert.equal(h.nodes().find(n => n.type === 'button' && content(n).trim() === '查询并添加').props.disabled, false)
  } finally { h.cleanup() }
})

test('home loads one lightweight summary without a full Run snapshot or immediate running-task repoll', async () => {
  const h = await harness()
  try {
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
    assert.equal(h.requests.filter(call => call.path.endsWith('/state')).length, 0)
    const query = h.requests.find(call => call.path.endsWith('/workbench')).query
    assert.equal(query.view, 'home')
    for (const key of ['run_id', 'task_id', 'session_id']) assert.equal(key in query, false)
    assert.match(h.text(), /TLS 握手分析/)
    await h.advance(1)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
    await h.advance(10_000)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 2)
  } finally { h.cleanup() }
})

test('slow repository detection does not hide loaded task data or block the workbench shell', async () => {
  const repository = deferred(), h = await harness({ onRepositories: () => repository.promise })
  try {
    assert.match(h.text(), /测试工作台/)
    assert.match(h.text(), /TLS 握手分析/)
    assert.doesNotMatch(h.text(), /正在初始化 PANGEA/)
    repository.resolve({ status: 'ok', repositories: [{ name: 'repo' }], onboarding_required: false })
    await h.settle()
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
  } finally { h.cleanup() }
})

test('unknown task metrics stay unavailable until their real summary arrives', async () => {
  const response = deferred(), h = await harness({ onWorkbench: () => response.promise })
  try {
    const metrics = h.nodes().filter(node => node.props.className === 'b06-metric')
    assert.equal(metrics.length, 5)
    assert.ok(metrics.some(node => content(node).includes('待验证')))
    assert.ok(metrics.every(node => content(node).includes('—')))
    assert.doesNotMatch(h.text(), /当前没有待处理事项|当前没有进行中的分析/)
    response.resolve(homeResponse())
    await h.settle()
    assert.match(h.text(), /TLS 握手分析/)
  } finally { h.cleanup() }
})

test('repository errors are isolated to their card and first-use onboarding remains reachable', async () => {
  const h = await harness({ onRepositories: () => ({ status: 'error', error: 'marker unavailable' }) })
  try {
    assert.match(h.text(), /源码仓库状态读取失败/)
    assert.match(h.text(), /TLS 握手分析/)
  } finally { h.cleanup() }
  const initial = await harness({ onRepositories: () => ({ status: 'ok', repositories: [], onboarding_required: true }) })
  try { assert.match(initial.text(), /欢迎使用 PANGEA/); assert.match(initial.text(), /完成初始化/) }
  finally { initial.cleanup() }
})

test('hidden pages do not request data; changing the chat session does not reload home', async () => {
  const h = await harness({ visible: false })
  try {
    assert.equal(h.requests.length, 0)
    await h.show(true)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
    await h.change({ sessionId: 'session-2' })
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
    await h.show(false)
    await h.advance(60_000)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
  } finally { h.cleanup() }
})

test('late home summary cannot replace a different workspace or a hidden page', async () => {
  const old = deferred(), h = await harness({ onWorkbench: call => call.query.cwd === '/workspace' ? old.promise : homeResponse([{ ...activeTask, title: 'new workspace' }]) })
  try {
    await h.change({ cwd: '/new-workspace' })
    old.resolve(homeResponse([{ ...activeTask, title: 'stale workspace' }]))
    await h.settle()
    assert.match(h.text(), /new workspace/)
    assert.doesNotMatch(h.text(), /stale workspace/)
  } finally { h.cleanup() }
  const response = deferred(), hidden = await harness({ onWorkbench: () => response.promise })
  try {
    await hidden.show(false)
    response.resolve(homeResponse())
    await hidden.settle()
    assert.doesNotMatch(hidden.text(), /TLS 握手分析/)
  } finally { hidden.cleanup() }
})


test('manual home refresh reloads summary and repositories without requesting Run details', async () => {
  const h = await harness()
  try {
    await h.click('刷新')
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 2)
    assert.equal(h.requests.filter(call => call.path.endsWith('/repositories')).length, 2)
    assert.equal(h.requests.filter(call => call.path.endsWith('/state')).length, 0)
    assert.ok(h.requests.filter(call => call.path.endsWith('/workbench')).every(call => call.query.view === 'home'))
    assert.match(h.text(), /工作台已同步/)
  } finally { h.cleanup() }
})

test('unprobed home compatibility permits page navigation without claiming runtime health', async () => {
  const h = await harness()
  try {
    assert.match(h.text(), /TLS 握手分析/)
    assert.doesNotMatch(h.text(), /当前工作区需要更新/)
    const system = h.events.filter(event => event.type === 'pangea:system-state')
    assert.equal(system[0].detail.state, 'checking')
    assert.deepEqual({ ...system.at(-1).detail }, { state: 'ok', label: '数据空间已就绪' })
    await h.click('新建分析')
    assert.equal(h.navigation.at(-1).type, 'create')
    await h.click('查看进度')
    assert.ok(h.navigation.some(item => item.type === 'select-task' && item.taskId === activeTask.task_id))
    assert.equal(h.navigation.at(-1).pageId, 'analysis')
    const assetShortcut = h.nodes().find(node => node.type === 'button' && content(node).includes('测试资产') && content(node).includes('管理资料'))
    assert.ok(assetShortcut)
    assetShortcut.props.onClick(); await h.settle()
    assert.equal(h.navigation.at(-1).pageId, 'assets')
    assert.equal(h.requests.filter(call => call.path.endsWith('/state')).length, 0)
  } finally { h.cleanup() }
})

test('home task catalog entries publish a new browse intent before opening the analysis page', async () => {
  const h = await harness({ runDraft: { requestId: 8, intent: 'select-task', taskId: 'task-1', runId: 'run-1' } })
  try {
    await h.click('全部任务 ↗')
    assert.equal(h.navigation.at(-3).type, 'select-task')
    assert.equal(h.navigation.at(-3).taskId, undefined)
    const first = h.navigation.slice(-2)
    assert.equal(first[0].type, 'draft')
    assert.equal(first[0].value.intent, 'browse-tasks')
    assert.equal(first[0].value.requestId, 9)
    assert.equal(first[1].type, 'page')
    assert.equal(first[1].pageId, 'analysis')
    const shortcut = h.nodes().find(node => node.type === 'button' && content(node).includes('分析任务') && content(node).includes('查看所有任务'))
    assert.ok(shortcut)
    shortcut.props.onClick(); await h.settle()
    const second = h.navigation.slice(-2)
    assert.equal(second[0].value.intent, 'browse-tasks')
    assert.equal(second[0].value.requestId, 10, 'reopening the catalog must create a fresh intent')
    assert.equal(second[1].pageId, 'analysis')
    assert.equal(h.navigation.filter(item => item.type === 'select-task' && item.taskId === undefined).length, 2)
    assert.equal(h.navigation.some(item => item.type === 'create' || item.type === 'select-task' && item.taskId), false)
    assert.equal(h.requests.some(call => call.path.endsWith('/state')), false)
  } finally { h.cleanup() }
})

test('browse-tasks stays in the catalog despite a saved task selection and clears detail history', async () => {
  const task = { ...activeTask, status: 'completed', execution_status: 'completed' }
  const run = { run_id: 'run-1', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
    details: { test_cases: [{ test_case_id: 'TC-1', title: '请求拒绝', steps: [] }] }, workflow: { units: [], steps: [], actions: [] } }
  const before = JSON.stringify({ task, run })
  for (const fromDetail of [true, false]) {
  const h = await harness({ page: 'analysis', runDraft: fromDetail ? { requestId: 1, intent: 'select-task', taskId: task.task_id, runId: task.run_id } : { requestId: 2, intent: 'browse-tasks' },
    onWorkbench: () => ({ ...homeResponse([task]), selected_task_id: task.task_id }), onState: () => ({ status: 'ok', current: run, runs: [] }) })
  try {
    if (fromDetail) {
      await h.click('查看测试用例')
      await h.click('请求拒绝')
      assert.equal(h.route().screen.type, 'case')
      assert.equal(h.route().history.length, 1)
    }
    const selections = h.navigation.filter(item => item.type === 'select-task').length
    await h.receiveDraft({ requestId: 2, intent: 'browse-tasks' })
    assert.ok(h.nodes().some(node => node.props['aria-label'] === '分析任务列表'))
    assert.equal(h.route().screen.type, 'tasks')
    assert.equal(h.route().history.length, 0)
    assert.equal(h.route().taskId, undefined)
    assert.equal(h.route().runId, null)
    assert.equal(h.navigation.filter(item => item.type === 'select-task').length, selections)
    await h.click('TLS 握手分析')
    assert.equal(h.route().screen.type, 'overview')
    await h.receiveDraft({ requestId: 2, intent: 'browse-tasks' })
    assert.equal(h.route().screen.type, 'overview', 'a consumed intent must not override later user navigation')
    await h.receiveDraft({ requestId: 3, intent: 'browse-tasks' })
    assert.equal(h.route().screen.type, 'tasks')
    assert.equal(h.navigation.some(item => item.type === 'create'), false)
    assert.equal(JSON.stringify({ task, run }), before, 'browsing the catalog changes UI selection only')
  } finally { h.cleanup() }
  }
})

const failedPersistence = {
  status: 'degraded', pending: true, last_success_at_ms: 10, last_failure_at_ms: 20,
  consecutive_failures: 1, recovered_at_ms: null, error: { code: 'EPERM', message: 'rename monitor-v1.json.tmp -> monitor-v1.json' },
}
const recoveredPersistence = {
  status: 'healthy', pending: false, last_success_at_ms: 30, last_failure_at_ms: 20,
  consecutive_failures: 0, recovered_at_ms: 30, error: null,
}
const oldHealthyPersistence = { ...recoveredPersistence, last_success_at_ms: 10, last_failure_at_ms: null, recovered_at_ms: null }

test('home persistence warning keeps real tasks visible and recovers through the existing lightweight poll', async () => {
  let persistence = failedPersistence
  const h = await harness({ onWorkbench: () => ({ ...homeResponse(), monitor_persistence: persistence }) })
  try {
    assert.match(h.text(), /运行观察记录暂未保存/)
    assert.match(h.text(), /部分运行观察历史可能在重启后丢失/)
    assert.match(h.text(), /分析结果和测试用例的状态仍以各自产物为准/)
    assert.match(h.text(), /TLS 握手分析/)
    assert.match(h.text(), /EPERM/)
    assert.ok(h.nodes().some(node => node.props.role === 'alert' && node.props['aria-label'] === '监控记录保存异常'))
    assert.equal(h.events.filter(event => event.type === 'pangea:system-state').at(-1).detail.label, '监控保存异常')
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
    assert.equal(h.requests.filter(call => call.path.endsWith('/state')).length, 0)
    persistence = recoveredPersistence
    await h.advance(2_000)
    assert.doesNotMatch(h.text(), /运行观察记录暂未保存/)
    assert.match(h.text(), /TLS 握手分析/)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 2)
    assert.equal(h.requests.filter(call => call.path.endsWith('/state')).length, 0)
    const recovered = h.events.filter(event => event.type === 'pangea:system-state').at(-1)
    assert.deepEqual({ ...recovered.detail }, { state: 'ok', label: '数据空间已就绪' })
  } finally { h.cleanup() }
})

test('idle home checks persistence recovery without continuous polling after recovery', async () => {
  let persistence = failedPersistence
  const h = await harness({ onWorkbench: () => ({ ...homeResponse([]), monitor_persistence: persistence }) })
  try {
    assert.match(h.text(), /运行观察记录暂未保存/)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 1)
    persistence = recoveredPersistence
    await h.advance(2_000)
    assert.doesNotMatch(h.text(), /运行观察记录暂未保存/)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 2)
    await h.advance(10_000)
    assert.equal(h.requests.filter(call => call.path.endsWith('/workbench')).length, 2)
    assert.equal(h.requests.filter(call => call.path.endsWith('/state')).length, 0)
  } finally { h.cleanup() }
})

test('analysis chooses the newest persistence event across state and workbench responses', async () => {
  let workbenchPersistence = oldHealthyPersistence
  let statePersistence = failedPersistence
  const h = await harness({ page: 'analysis',
    onWorkbench: () => ({ ...homeResponse(), compatibility: { compatible: true }, monitor_persistence: workbenchPersistence }),
    onState: () => ({ status: 'ok', current: null, runs: [], monitor: { persistence: statePersistence } }),
  })
  try {
    assert.match(h.text(), /运行观察记录暂未保存/)
    assert.match(h.text(), /TLS 握手分析/)
    assert.equal(h.events.filter(event => event.type === 'pangea:system-state').at(-1).detail.label, '监控保存异常')
    workbenchPersistence = recoveredPersistence
    await h.advance(2_000)
    assert.doesNotMatch(h.text(), /运行观察记录暂未保存/)
    assert.equal(h.events.filter(event => event.type === 'pangea:system-state').at(-1).detail.state, 'ok')
    // A fresh failure from /state must supersede the previous recovery; its
    // later successful save must clear the warning even if /workbench is stale.
    statePersistence = { ...failedPersistence, last_failure_at_ms: 40 }
    await h.advance(45_000)
    assert.match(h.text(), /运行观察记录暂未保存/)
    statePersistence = { ...recoveredPersistence, last_success_at_ms: 50, recovered_at_ms: 50, last_failure_at_ms: 40 }
    await h.advance(45_000)
    assert.doesNotMatch(h.text(), /运行观察记录暂未保存/)
    assert.match(h.text(), /TLS 握手分析/)
  } finally { h.cleanup() }
})

test('workflow early return also exposes monitor persistence failures without changing Run status', async () => {
  const run = { run_id: 'run-1', workflow_version: 'source-first-v1', execution_status: 'running', details: {} }
  const h = await harness({ page: 'analysis', runDraft: { requestId: 1, intent: 'select-run', runId: 'run-1' },
    onWorkbench: () => ({ ...homeResponse([]), monitor_persistence: failedPersistence }),
    onState: () => ({ status: 'ok', current: run, runs: [], monitor: { persistence: failedPersistence } }),
  })
  try {
    assert.match(h.text(), /运行观察记录暂未保存/)
    const workspace = h.nodes().find(node => node.type?.name === 'RunWorkspace')
    assert.ok(workspace, 'the workflow route renders its Run workspace')
    assert.equal(workspace.props.current.execution_status, 'running')
  } finally { h.cleanup() }
})

const timelineSnapshot = (remaining, terminal = true) => ({
  status: 'ok', runs: [], current: { run_id: activeTask.run_id, terminal, workflow_version: 'source-first-v1',
    lifecycle_status: terminal ? 'complete' : 'running', details: {}, workflow: { units: [], steps: [], actions: [] },
    execution_timeline: { projection_read: { pending: remaining > 0, remaining_bytes: remaining } } },
})
const timelineHarness = (onState, task = { ...activeTask, status: 'completed', execution_status: 'completed' }) =>
  harness({ page: 'analysis', runDraft: { requestId: 1, intent: 'select-task', taskId: task.task_id, runId: task.run_id },
    onWorkbench: () => ({ ...homeResponse([task]), selected_task_id: task.task_id }), onState })

test('reopening an Activity preserves the selected run until refresh, but another session shows no stale records', async () => {
  const snapshot = marker => {
    const response = timelineSnapshot(0)
    response.current.marker = marker
    return response
  }
  const old = deferred(), next = deferred()
  let defer = false
  const h = await timelineHarness(call => !defer ? snapshot('initial')
    : call.query.session_id === 'session-1' ? old.promise : next.promise)
  const view = () => h.nodes().find(n => n.type?.name === 'RunWorkspace')?.props
  const shown = () => view()?.current?.marker
  try {
    await h.click('运行过程')
    assert.equal(shown(), 'initial')
    defer = true
    await h.reconnect()
    assert.equal(shown(), 'initial')
    assert.equal(view().loading, false)
    const first = h.requests.filter(r => r.path.endsWith('/state')).at(-1)
    assert.equal(first.query.session_id, 'session-1')
    await h.change({ sessionId:'session-2' })
    assert.equal(first.signal.aborted, true)
    assert.equal(shown(), undefined)
    assert.equal(view().loading, true)
    assert.equal(view().error, undefined)
    old.resolve(snapshot('late'))
    await h.settle()
    assert.equal(shown(), undefined)
    next.resolve(snapshot('fresh'))
    await h.settle()
    assert.equal(shown(), 'fresh')
    assert.equal(view().loading, false)
  } finally { h.cleanup() }
})

test('only a visible timeline rapidly drains pending history, serially, then reverts to idle polling', async () => {
  const slow = deferred()
  let reads = 0, next = () => timelineSnapshot(100)
  const h = await timelineHarness(() => { reads++; return next() })
  try {
    const initial = reads
    await h.advance(500)
    assert.equal(reads, initial, 'overview must not rapidly refresh the entire snapshot')
    await h.click('运行过程')
    assert.equal(reads, initial + 1)
    next = () => slow.promise
    await h.advance(100)
    assert.equal(reads, initial + 2)
    await h.advance(300)
    assert.equal(reads, initial + 2, 'second read is still in flight')
    slow.resolve(timelineSnapshot(40))
    await h.settle()
    next = () => timelineSnapshot(0)
    await h.advance(100)
    assert.equal(reads, initial + 3)
    await h.advance(44_999)
    assert.equal(reads, initial + 3)
    await h.advance(1)
    assert.equal(reads, initial + 4)
  } finally { h.cleanup() }
})

test('stalled, failed or hidden timeline loads never spin on the last pending snapshot', async () => {
  for (const response of [timelineSnapshot(100), { status: 'error', error: 'failed timeline read' }]) {
    let reads = 0, next = timelineSnapshot(100)
    const h = await timelineHarness(() => { reads++; return next })
    try {
      await h.click('运行过程')
      next = response
      await h.advance(100)
      const after = reads
      await h.advance(1_000)
      assert.equal(reads, after)
      await h.show(false)
      await h.advance(60_000)
      assert.equal(reads, after)
    } finally { h.cleanup() }
  }
})

test('background tab defers pending timeline reads, then resumes and restores active polling after completion', async () => {
  let reads = 0, remaining = 100
  const h = await timelineHarness(() => { reads++; return timelineSnapshot(remaining, false) }, activeTask)
  try {
    await h.click('运行过程')
    const initial = reads
    await h.documentVisibility('hidden')
    await h.advance(5_000)
    assert.equal(reads, initial)
    remaining = 50
    await h.documentVisibility('visible')
    assert.equal(reads, initial + 1)
    remaining = 0
    await h.advance(100)
    assert.equal(reads, initial + 2)
    await h.advance(1_999)
    assert.equal(reads, initial + 2)
    await h.advance(1)
    assert.equal(reads, initial + 3)
  } finally { h.cleanup() }
})

test('a direct report waits for its task data root and exposes download controls only once', async () => {
  const queue=deferred()
  const task={...activeTask,status:'completed',execution_status:'completed',data_root:'/workspace/analysis'}
  const h=await harness({page:'analysis',
    runDraft:{requestId:1,intent:'select-task',taskId:task.task_id,runId:task.run_id,destination:'report'},
    onWorkbench:()=>queue.promise,
    onState:call=>{
      const value=timelineSnapshot(0)
      value.current.report_available=true
      value.current.artifacts={report_html:'reports/report.html'}
      value.current.publication={state:'final'}
      value.current.repository='repo'
      value.data_root=call.query.data_root || '/workspace/default'
      return value
    },
  })
  const reads=()=>h.requests.filter(r=>r.path.endsWith('/state') && r.query.run_id===task.run_id)
  const exports=()=>h.nodes().filter(n=>n.type?.name==='ReportDownload').length
  try {
    assert.equal(h.route().screen.type,'report')
    assert.equal(exports(),0)
    assert.match(h.text(),/正在读取/)
    assert.equal(reads().length,0)
    queue.resolve({...homeResponse([task]),selected_task_id:task.task_id,data_root:task.data_root})
    await h.settle()
    assert.equal(reads().length,1)
    assert.equal(reads()[0].query.data_root,task.data_root)
    assert.equal(exports(),2)
    assert.match(h.text(),/TLS 握手分析/)
  } finally { h.cleanup() }
})

test('opening a single Run while a task link waits does not inherit the old task or wait for its workspace', async () => {
  const queue = deferred()
  const h = await harness({
    page: 'analysis',
    runDraft: { requestId: 1, intent: 'select-task', taskId: 'task-1', runId: 'run-1', destination: 'report' },
    onWorkbench: () => queue.promise,
    onState: call => ({ status: 'ok', current: { run_id: call.query.run_id, details: {} }, runs: [] }),
  })
  const reads = () => h.requests.filter(item => item.path.endsWith('/state') && item.query.run_id)
  try {
    assert.equal(reads().length, 0)
    await h.receiveDraft({ requestId: 2, intent: 'select-run', runId: 'standalone' })
    assert.equal(h.route().taskId, undefined)
    assert.equal(h.route().runId, 'standalone')
    assert.deepEqual(reads().map(call => call.query.run_id), ['standalone'])
    queue.resolve(homeResponse([{ ...activeTask, data_root: '/workspace/analysis' }]))
    await h.settle()
    assert.equal(h.route().runId, 'standalone')
    assert.ok(reads().every(call => !call.query.data_root && call.query.run_id === 'standalone'))
  } finally { h.cleanup() }
})

test('an unavailable task catalog cannot trap the report reader on a permanent loading screen', async () => {
  const h = await harness({
    page: 'analysis',
    runDraft: { requestId: 1, intent: 'select-task', taskId: 'task-1', runId: 'run-1', destination: 'report' },
    onWorkbench: () => ({ status: 'error', error: 'task index unavailable' }),
    onState: () => ({ status: 'ok', current: null, runs: [] }),
  })
  try {
    assert.doesNotMatch(h.text(), /正在读取/)
    assert.match(h.text(), /没有可读取的正式报告/)
    assert.ok(!h.nodes().some(node => node.type?.name === 'ReportDownload'))
    await h.click('返回任务列表')
    assert.equal(h.route().screen.type, 'tasks')
  } finally { h.cleanup() }
})

test('a slow Run read keeps one task heading and a usable back button until the overview or report is ready', async () => {
  for (const destination of ['overview', 'report']) {
    const queue = deferred()
    const task = { ...activeTask, status: 'completed', execution_status: 'completed', data_root: '/data' }
    const h = await harness({
      page: 'analysis',
      runDraft: { requestId: 1, intent: 'select-task', taskId: task.task_id, runId: task.run_id, destination },
      onWorkbench: () => ({ ...homeResponse([task]), selected_task_id: task.task_id }),
      onState: () => queue.promise,
    })
    try {
      assert.match(h.text(), /正在读取所选任务的运行记录/)
      const headings = h.nodes().filter(node => node.props?.className === 'pangea-task-header')
      assert.equal(headings.length, 1, destination)
      assert.equal(headings[0].props['data-pg-task'], task.task_id)
      assert.match(content(headings[0]), /TLS 握手分析/)
      assert.match(content(headings[0]), destination === 'overview' ? /分析概览/ : /分析报告/)
      assert.ok(!h.nodes().some(node => ['ReportDownload', 'TaskInfoAction'].includes(node.type?.name)))
      const back = h.nodes().find(node => node.props?.className === 'pangea-back-button')
      assert.equal(back.props['aria-label'], destination === 'overview' ? '返回任务列表' : '返回任务概览')
      back.props.onClick()
      await h.settle()
      assert.equal(h.route().screen.type, destination === 'overview' ? 'tasks' : 'overview')
      queue.resolve(timelineSnapshot(0))
      await h.settle()
      assert.equal(h.route().screen.type, destination === 'overview' ? 'tasks' : 'overview')
    } finally { h.cleanup() }
  }
})

test('switching from workbench to analysis immediately shows seeded tasks and sync badge without flashing compatibility error', async () => {
  const pendingAnalysis = deferred()
  const h = await harness({
    page: 'workbench',
    onWorkbench: call => call.query.view === 'home' ? homeResponse([activeTask]) : pendingAnalysis.promise,
  })
  try {
    assert.match(h.text(), /TLS 握手分析/)
    await h.switchPage('analysis')
    assert.match(h.text(), /TLS 握手分析/)
    assert.match(h.text(), /同步中/)
    assert.doesNotMatch(h.text(), /正在读取分析任务/)
    assert.doesNotMatch(h.text(), /当前 PANGEA 后端与工作台不兼容/)
    const createBefore = h.nodes().find(node => node.type === 'button' && content(node).trim() === '新建分析')
    assert.ok(createBefore)
    assert.equal(createBefore.props.disabled, true)

    pendingAnalysis.resolve({
      ...homeResponse([activeTask]),
      view: undefined,
      compatibility: { compatible: true, api_version: '1.0' },
      capabilities: { repositories: ['repo'], workflow_versions: ['source-first-v1'] },
    })
    await h.settle()
    assert.doesNotMatch(h.text(), /同步中/)
    const createAfter = h.nodes().find(node => node.type === 'button' && content(node).trim() === '新建分析')
    assert.ok(createAfter)
    assert.equal(createAfter.props.disabled, false)
  } finally { h.cleanup() }
})
