import { panelSlot } from './panel-slots.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const tick = () => new Promise(resolve => setImmediate(resolve))
const clone = value => JSON.parse(JSON.stringify(value))
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes)
  return node?.children ? [node, ...node.children.flatMap(nodes)] : []
}
function deferred() {
  let resolve
  return { promise: new Promise(done => { resolve = done }), resolve: value => resolve(value) }
}

// Keep each mounted product page's real component state, refs and navigation
// subscriptions separate. Network polling is driven explicitly by the fixture.
async function harness({ onboarding = false, tasks = [], selectedId, onImport, onBranches, createAvailable = true } = {}) {
  const banks = new Map(), pages = [], opened = [], requests = []
  let active, exported, cwd = '/workspace', draft = { requestId: 0, assetIds: [] }, selected = selectedId
  const taskListeners = new Set(), draftListeners = new Set()
  let repositories = onboarding ? [] : ['repo']
  const workbench = () => ({ status: 'ok', compatibility: { compatible: true }, tasks: { items: clone(tasks) }, runs: { items: [] },
    capabilities: { repositories: [...repositories] }, acp_providers: [] })
  const repositoryStatus = () => ({ status: 'ok', data_root: `${cwd}/pangea-data`, onboarding_required: repositories.length === 0,
    repositories: repositories.map(name => ({ name })) })
  function bank(id) {
    if (!banks.has(id)) banks.set(id, { states: { 1: workbench(), 10: repositoryStatus() }, refs: [], effects: [], dirty: false })
    return banks.get(id)
  }
  const react = {
    Fragment: Symbol('Fragment'), createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState(initial) {
      const owner = active, key = owner.stateIndex++
      if (!(key in owner.states)) owner.states[key] = typeof initial === 'function' ? initial() : initial
      return [owner.states[key], update => {
        const value = typeof update === 'function' ? update(owner.states[key]) : update
        if (!Object.is(value, owner.states[key])) { owner.states[key] = value; owner.dirty = true }
      }]
    },
    useRef(initial) { const key = active.refIndex++; return active.refs[key] ??= { current: initial } },
    useCallback(callback) { return callback },
    useEffect(effect, deps) {
      const owner = active, key = owner.effectIndex++
      if (!/getSelectedTaskId|workbench\?\.selected_task_id|const taskRun|subscribeRunDraft|handledRunDraftRequest/.test(String(effect))) return
      const previous = owner.effects[key]
      if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
        owner.pending.push(() => {
          previous?.cleanup?.()
          owner.effects[key] = { deps: [...deps], cleanup: effect() }
        })
      }
    },
  }
  const fetcher = async (url, options = {}) => {
    const path = new URL(url, 'https://fixture').pathname
    const body = options.body ? JSON.parse(options.body) : undefined
    requests.push({ path, cwd: new URL(url, 'https://fixture').searchParams.get('cwd'), body })
    let result
    if (path.endsWith('/repositories') && body?.action === 'inspect-source') result = { status: 'ok', source: { kind: 'folder' } }
    else if (path.endsWith('/repositories') && body?.action === 'remote-branches') {
      result = await (onBranches?.(body) ?? { status: 'ok', branches: [{ name: 'release-test' }], default_branch: 'release-test' })
    }
    else if (path.endsWith('/repositories') && options.method === 'POST') {
      result = await (onImport?.(body) ?? { status: 'ok', repository: { name: body.repository_name } })
      if (result.status === 'ok') repositories.push(result.repository.name)
    } else if (path.endsWith('/repositories')) result = repositoryStatus()
    else if (path.endsWith('/workbench')) result = workbench()
    else throw new Error(`Unexpected request: ${url}`)
    return { ok: result.status === 'ok', status: result.status === 'ok' ? 200 : 400, json: async () => result }
  }
  const sandbox = { URLSearchParams, AbortController, console, fetch: fetcher, setInterval, clearInterval,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail } } }
  sandbox.window = { dispatchEvent() {}, setInterval, clearInterval, setTimeout: (...args) => setTimeout(...args).unref(), clearTimeout,
    __DSH_DIRECTORY_PICKER__: { async pick() { return '/source/imported' } },
    __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? react : {}) } } }
  vm.runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), sandbox)
  const pangea = {
    registerPage(page) { pages.push(page) },
    openPage(scope, id) { opened.push({ id, scope }); return true },
    getSelectedTaskId() { return selected },
    selectTask(id) { if (selected === id) return; selected = id; for (const notify of taskListeners) notify() },
    subscribeTaskSelection(listener) { taskListeners.add(listener); return () => taskListeners.delete(listener) },
    getRunDraft() { return draft },
    updateRunDraft(patch) { draft = { ...draft, ...patch }; for (const notify of draftListeners) notify() },
    subscribeRunDraft(listener) { draftListeners.add(listener); return () => draftListeners.delete(listener) },
    requestRunCreation(scope) {
      if (!createAvailable) return false
      pangea.updateRunDraft({ intent: 'create', runId: null, requestId: draft.requestId + 1 })
      return pangea.openPage(scope, 'analysis')
    },
  }
  const ctx = { pangea, effect(fn) { return fn() } }
  exported.apply(ctx)
  function render(id) {
    const owner = bank(id)
    let tree, attempts = 0
    do {
      assert.ok(++attempts < 15, 'navigation effects must settle')
      active = owner; owner.dirty = false; owner.stateIndex = 0; owner.refIndex = 0; owner.effectIndex = 0; owner.pending = []
      const element = pages.find(page => page.id === (id === 'home' ? 'workbench' : id)).component({ ctx, scope: { cwd }, visible: true })
      tree = element.type(element.props)
      for (const effect of owner.pending) effect()
    } while (owner.dirty)
    return nodes(tree)
  }
  function click(id, label) {
    const button = render(id).find(node => node.type === 'button' && (node.children.includes(label) || node.props['aria-label'] === label))
    assert.ok(button, `missing ${id} button: ${label}`)
    assert.equal(Boolean(button.props.disabled), false, `${label} disabled`)
    return button.props.onClick()
  }
  async function importRepository(id, firstUse = false) {
    await click(id, '选择文件夹'); await tick()
    const returned = click(id, firstUse ? '完成初始化' : '添加仓库')
    await returned; await tick()
  }
  return { bank, render, click, importRepository, requests, opened, pangea,
    refresh(id, values) { bank(id).states[1] = { ...workbench(), ...values }; return render(id) },
    setWorkspace(value) { cwd = value },
  }
}
const task = { task_id: 'task-1', run_id: 'run-1', title: 'TLS 握手分析', target: 'TLS', repository: 'repo', status: 'running', execution_status: 'running' }

test('cases wait for the selected Run snapshot before mounting fault injection', async () => {
  const h = await harness({ tasks: [task], selectedId: task.task_id })
  h.render('analysis')
  h.bank('analysis').states[16] = { type: 'cases' }
  h.bank('analysis').states[0] = { current: null }
  const tree = h.render('analysis')
  assert.ok(tree.some(node => node.props?.role === 'status' && node.children.includes('正在读取当前 Run 的测试用例…')))
})

test('initial repository import stays on workbench; new analysis opens the analysis page without replacing home', async () => {
  const h = await harness({ onboarding: true })
  await h.importRepository('home', true)
  assert.equal(h.bank('home').states[16].type, 'home')
  assert.ok(h.render('home').some(node => node.type === 'h1' && node.children.includes('测试工作台')))
  h.click('home', '新建分析')
  assert.equal(h.opened.at(-1).id, 'analysis')
  h.render('analysis')
  assert.equal(h.bank('analysis').states[16].type, 'create')
  assert.equal(h.bank('home').states[16].type, 'home')
  assert.equal(h.render('analysis')[0].props['aria-label'], 'PANGEA 分析')
  assert.equal(h.render('home')[0].props['aria-label'], 'PANGEA 测试工作台')
})

test('missing analysis page leaves workbench in place and reports navigation failure', async () => {
  const h = await harness({ createAvailable: false })
  h.click('home', '新建分析')
  assert.equal(h.bank('home').states[16].type, 'home')
  assert.ok(h.render('home').some(node => node.children.includes('分析任务当前不可用，请检查对应插件是否已加载。')))
})

test('home task navigation never binds local task/run state and same-task reentry restores analysis overview', async () => {
  const h = await harness({ tasks: [task], selectedId: task.task_id })
  h.render('analysis')
  h.pangea.requestRunCreation({ cwd: '/workspace' }); h.render('analysis')
  assert.equal(h.bank('analysis').states[16].type, 'create')
  h.click('home', '查看进度'); h.render('analysis')
  assert.equal(h.bank('analysis').states[16].type, 'overview')
  assert.equal(h.bank('analysis').states[4], task.run_id)
  assert.equal(h.bank('home').states[5], undefined)
  assert.equal(h.bank('home').states[4], undefined)
  h.refresh('home', { tasks: { items: [{ ...task, run_id: 'run-2' }] }, selected_task_id: task.task_id })
  assert.equal(h.bank('home').states[16].type, 'home')
  assert.ok(h.render('home').some(node => node.type === 'h1' && node.children.includes('测试工作台')))
})

test('returning from another page preserves the active view until a new navigation request', async () => {
  const other={...task,task_id:'task-2',run_id:'run-2'}
  const h=await harness({tasks:[task,other],selectedId:task.task_id})
  h.render('analysis')
  const panel=h.bank('analysis')
  const reconnect=fn=>{
    panel.effects.forEach(e=>e?.cleanup?.())
    panel.effects=[]
    fn?.()
    h.render('analysis')
  }
  const request=(requestId,destination)=>h.pangea.updateRunDraft({
    requestId,intent:'select-task',taskId:task.task_id,runId:task.run_id,destination,
  })
  request(1,'workflow')
  h.render('analysis')
  assert.equal(panel.states[panelSlot.screen].type,'workflow')
  reconnect()
  assert.equal(panel.states[panelSlot.screen].type,'workflow')
  reconnect(()=>request(2,'flows'))
  assert.equal(panel.states[panelSlot.screen].type,'flows')
  reconnect(()=>h.pangea.selectTask(other.task_id))
  assert.equal(panel.states[panelSlot.screen].type,'overview')
  assert.equal(panel.states[panelSlot.selectedTaskId],other.task_id)
  assert.equal(panel.states[panelSlot.selectedRun],other.run_id)
})

test('repository import back and cancel return to the owning page', async () => {
  for (const mode of ['home', 'analysis']) {
    const h = await harness({ tasks: [task] })
    h.click(mode, '添加仓库')
    const back = mode === 'home' ? '返回工作台' : '返回分析任务'
    h.click(mode, back)
    assert.equal(h.bank(mode).states[16].type, mode === 'home' ? 'home' : 'tasks')
    h.click(mode, '添加仓库'); h.click(mode, '取消')
    assert.equal(h.bank(mode).states[16].type, mode === 'home' ? 'home' : 'tasks')
  }
})

test('analysis import success returns to tasks or the exact originating draft and selects the imported repository', async () => {
  const h = await harness({ tasks: [task] })
  h.click('analysis', '添加仓库'); await h.importRepository('analysis')
  assert.equal(h.bank('analysis').states[16].type, 'tasks')
  h.click('analysis', '新建分析')
  h.bank('analysis').states[16] = { type: 'create', createStep: 1, createView: 'inputs' }
  h.bank('analysis').states[panelSlot.createForm].target = '保留分析目标'
  Object.assign(h.bank('analysis').states[panelSlot.createForm], { repository: 'repo', source_scope_text: 'old-src', scope_preview_id: 'old', expected_scope_revision: 'old' })
  h.bank('analysis').states[panelSlot.scopePreview] = { preview_id: 'old' }
  h.click('analysis', '添加源码仓库')
  await h.importRepository('analysis')
  assert.deepEqual(clone(h.bank('analysis').states[16]), { type: 'create', createStep: 1, createView: 'inputs' })
  assert.equal(h.bank('analysis').states[panelSlot.createForm].repository, 'imported')
  assert.equal(h.bank('analysis').states[panelSlot.createForm].target, '保留分析目标')
  assert.equal(h.bank('analysis').states[panelSlot.createForm].source_scope_text, '')
  assert.equal(h.bank('analysis').states[panelSlot.createForm].scope_preview_id, undefined)
  assert.equal(h.bank('analysis').states[panelSlot.createForm].expected_scope_revision, undefined)
  assert.equal(h.bank('analysis').states[panelSlot.scopePreview], null)
})

test('late task bootstrap and changing task Run do not take over create or repository import', async () => {
  for (const existingSelection of [false, true]) {
    const h = await harness({ tasks: [task], selectedId: existingSelection ? task.task_id : undefined })
    h.pangea.requestRunCreation({ cwd: '/workspace' }); h.render('analysis')
    h.refresh('analysis', { selected_task_id: task.task_id, tasks: { items: [{ ...task, run_id: 'run-2' }] } })
    assert.equal(h.bank('analysis').states[16].type, 'create')
    h.click('analysis', '添加源码仓库')
    h.refresh('analysis', { selected_task_id: task.task_id, tasks: { items: [{ ...task, run_id: 'run-3' }] } })
    assert.equal(h.bank('analysis').states[16].type, 'repository-import')
  }
})

test('analysis overview still follows the selected task when its Run becomes available', async () => {
  const h = await harness({ tasks: [{ ...task, run_id: null }], selectedId: task.task_id })
  h.render('analysis')
  assert.equal(h.bank('analysis').states[4], null)
  h.refresh('analysis', { tasks: { items: [task] } })
  assert.equal(h.bank('analysis').states[4], task.run_id)
  assert.equal(h.bank('analysis').states[16].type, 'overview')
})

test('delayed repository import cannot redirect a different workspace or a new analysis draft', async () => {
  for (const change of ['workspace', 'screen']) {
    const pending = deferred()
    const h = await harness({ tasks: [task], onImport: () => pending.promise })
    h.click('analysis', '添加仓库'); await h.click('analysis', '选择文件夹')
    const submission = h.click('analysis', '添加仓库')
    if (change === 'workspace') h.setWorkspace('/other-workspace')
    h.pangea.requestRunCreation({ cwd: change === 'workspace' ? '/other-workspace' : '/workspace' })
    h.render('analysis')
    pending.resolve({ status: 'ok', repository: { name: 'late-repo' } })
    await submission; await tick()
    assert.equal(h.bank('analysis').states[16].type, 'create')
    assert.notEqual(h.bank('analysis').states[panelSlot.createForm].repository, 'late-repo')
    if (change === 'screen') assert.equal(h.bank('analysis').states[13], false)
    assert.equal(h.requests.filter(request => request.path.endsWith('/repositories') && !request.body).length, 0)
  }
})


test('Git branch lookup A → B → A ignores late results and submits the selected current commit', async () => {
  const a = 'https://example.test/a.git', b = 'https://example.test/b.git'
  const listed = commit => ({ status: 'ok', default_branch: 'master',
    branches: [{ name: 'master', commit: '0'.repeat(40) }, { name: 'release', commit }] })
  for (const late of ['success', 'failure', 'timeout']) {
    const calls = []
    const h = await harness({ onboarding: true, onBranches({ git_url }) {
      const request = Promise.withResolvers()
      calls.push({ git_url, ...request })
      return request.promise
    } })
    const field = label => h.render('home').find(node => node.props['aria-label'] === label)
    const change = (label, value) => field(label).props.onChange({ target: { value } })
    const button = label => h.render('home').find(node => node.type === 'button' && node.children.includes(label))
    const lookup = url => {
      change('Git 仓库地址', url)
      assert.ok(field('分析分支').props.disabled)
      assert.ok(button('完成初始化').props.disabled)
      return h.click('home', '读取远端分支')
    }
    change('源码来源', 'git')
    const oldA = lookup(a), oldB = lookup(b), current = lookup(a)
    assert.deepEqual(calls.map(c => c.git_url), [a, b, a])
    calls[1].resolve({ status: 'error', error: '过期的 B 错误' })
    await oldB
    assert.ok(button('正在读取分支…').props.disabled)
    const commit = 'c'.repeat(40)
    calls[2].resolve(listed(commit))
    await current
    change('分析分支', 'release')
    if (late === 'timeout') calls[0].reject(new Error('A 读取超时'))
    else calls[0].resolve(late === 'success' ? listed('a'.repeat(40)) : { status: 'error', error: '过期的 A 错误' })
    await oldA
    assert.equal(field('分析分支').props.value, 'release')
    assert.equal(button('读取远端分支').props.disabled, false)
    assert.ok(!h.render('home').some(node => node.props.role === 'alert'))
    await h.click('home', '完成初始化')
    const sent = h.requests.find(item => item.body?.git_url && !item.body.action)
    assert.equal(sent.body.git_url, a)
    assert.equal(sent.body.base_ref, 'release')
    assert.equal(sent.body.expected_commit, commit)
  }
})

test('Git import form sends URL and analysis reference from both entry screens', async () => {
  for (const firstUse of [true, false]) {
    const h = await harness({ onboarding: firstUse })
    if (!firstUse) h.click('home', '添加仓库')
    const change = (label, value) => {
      const field = h.render('home').find(node => node.props['aria-label'] === label)
      assert.ok(field, label); field.props.onChange({ target: { value } })
    }
    change('源码来源', 'git')
    change('Git 仓库地址', 'https://example.test/project.git')
    await h.click('home', '读取远端分支'); await tick()
    change('分析分支', 'release-test')
    change('项目构建流水线 URL', 'https://ci.example.test/project')
    await h.click('home', firstUse ? '完成初始化' : '添加仓库'); await tick()
    const sent = h.requests.find(item => item.body?.git_url && !item.body.action)
    assert.equal(sent.body.git_url, 'https://example.test/project.git')
    assert.equal(sent.body.base_ref, 'release-test')
    assert.equal(sent.body.pipeline_url, 'https://ci.example.test/project')
  }
})

test('local and Git import retain independent destinations and never submit hidden source fields', async () => {
  for (const mode of ['git', 'local']) {
    const h = await harness({ onboarding: true })
    const field = label => h.render('home').find(node => node.props['aria-label'] === label)
    const change = (label, value) => field(label).props.onChange({ target: { value } })
    await h.click('home', '选择文件夹')
    assert.equal(field('仓库名称').props.value, 'imported')
    change('仓库名称', 'from-folder')
    change('项目构建流水线 URL', 'https://ci.example.test/local')
    change('源码来源', 'git')
    assert.equal(field('仓库名称').props.value, '')
    assert.equal(field('项目构建流水线 URL').props.value, '')
    assert.equal(field('分析分支').props.disabled, true)
    change('Git 仓库地址', 'https://example.test')
    assert.equal(field('仓库名称').props.value, '')
    change('Git 仓库地址', 'https://example.test/test.git?group=team')
    assert.equal(field('仓库名称').props.value, 'test')
    change('Git 仓库地址', 'git@example.test:team/product.git')
    assert.equal(field('仓库名称').props.value, 'product')
    await h.click('home', '读取远端分支')
    await tick()
    assert.equal(field('分析分支').props.disabled, false)
    change('分析分支', 'release-test')
    change('仓库名称', 'from-remote')
    change('项目构建流水线 URL', 'https://ci.example.test/git')
    change('源码来源', 'local')
    assert.equal(field('仓库名称').props.value, 'from-folder')
    assert.equal(field('项目构建流水线 URL').props.value, 'https://ci.example.test/local')
    assert.equal(field('源码仓库目录').props.value, '/source/imported')
    if (mode === 'git') {
      change('源码来源', 'git')
      assert.equal(field('仓库名称').props.value, 'from-remote')
      assert.equal(field('分析分支').props.value, 'release-test')
    }
    await h.click('home', '完成初始化')
    const sent = h.requests.find(item => item.body?.repository_name && !item.body.action).body
    assert.equal(sent.pipeline_url, 'https://ci.example.test/' + mode)
    assert.equal(sent.source_path, mode === 'git' ? undefined : '/source/imported')
    assert.equal(sent.git_url, mode === 'git' ? 'git@example.test:team/product.git' : undefined)
    assert.equal(sent.base_ref, mode === 'git' ? 'release-test' : undefined)
    assert.equal(sent.repository_name, mode === 'git' ? 'from-remote' : 'from-folder')
  }
})
