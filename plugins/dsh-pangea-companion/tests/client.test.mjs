import { panelSlot } from './panel-slots.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

function scopePreviewFixture(states, cwd = '/workspace') {
  const form = states[panelSlot.createForm]
  if (!form?.source_scope_text?.trim()) return null
  return { key: JSON.stringify([cwd, states[1]?.data_root, form.repository, form.source_scope_text]), preview_state: 'complete', matched_file_count: 1, preview_id: 'verified-scope-fixture', scope_revision: 'scope-fixture-v1', files: [{ relative_path: 'request.c' }] }
}
import { fileURLToPath } from 'node:url'
import { applyTaskExecutionState } from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.resolve(here, '..', 'lib', 'client.js')
const componentRenders = new WeakMap()

// These children own hooks independently of the panel's indexed fixture state.
// Re-reading the same element renders its updated state after a click. DOM
// lifecycle effects remain covered by result-drawers.test.mjs.
function withPreviewComponents(react) {
  let frame
  return {
    ...react,
    createElement(type, props, ...children) {
      const element = react.createElement(type, props, ...children)
      if (['TextPreview', 'ResultDrawer', 'TaskInfoAction', 'RelatedRepositoryPicker'].includes(type?.name)) {
        const hooks = { slots: [], index: 0 }
        componentRenders.set(element, () => {
          const previous = frame
          frame = hooks
          hooks.index = 0
          try {
            return type(children.length ? { ...props, children: children.length === 1 ? children[0] : children } : props ?? {})
          } finally { frame = previous }
        })
      }
      return element
    },
    useState(initial) {
      if (!frame) return react.useState(initial)
      const hooks = frame, index = hooks.index++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial
      return [hooks.slots[index], update => { hooks.slots[index] = typeof update === 'function' ? update(hooks.slots[index]) : update }]
    },
    useRef(initial) {
      if (!frame) return react.useRef(initial)
      const hooks = frame, index = hooks.index++
      return hooks.slots[index] ??= { current: initial }
    },
    useEffect(...args) { if (!frame) return react.useEffect(...args) },
  }
}

function fakeReact() {
  return {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    Fragment: Symbol('Fragment'),
    useState(initial) { return [initial, () => {}] },
    useCallback(fn) { return fn },
    useMemo(read) { return read() },
    useEffect() {},
    useRef(initial) { return { current: initial } },
  }
}

test('create form shows and can remove selected assets absent from its repository catalog', async () => {
  const form = { repository: 'repo', target: 'clamp', source_scope_text: 'src/clamp.c', asset_ids: ['tagged', 'untagged'], scenario: 'module-analysis', mode: 'speed', provider_id: 'pangea-opencode', model_route_key: '' }
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'] }, acp_providers: [{ id: 'pangea-opencode', registered: true }] }, 16: { type: 'create', createStep: 2 }, [panelSlot.createForm]: form, [panelSlot.assetCatalog]: { assets: [{ asset_id: 'tagged', title: '仓库需求', asset_type: 'requirement' }] } }
  let index = 0, changed
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    return [Object.hasOwn(states, key) ? states[key] : initial, value => { if (key === panelSlot.createForm) changed = typeof value === 'function' ? value(form) : value }]
  } })
  const pages = []
  const ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = [], strings = []
  const walk = node => { if (typeof node === 'string') strings.push(node); else if (Array.isArray(node)) node.forEach(walk); else if (node?.children) { nodes.push(node); node.children.forEach(walk) } }
  walk(panel.type(panel.props))
  assert.ok(strings.join('\n').includes('untagged'))
  assert.ok(strings.join('\n').includes('仓库需求'))
  const remove = nodes.find(node => node.props['aria-label'] === '移除资产 untagged')
  assert.ok(remove)
  remove.props.onClick()
  assert.deepEqual(Array.from(changed.asset_ids), ['tagged'])
})

test('new analysis objective requires an explicit user choice and request preserves it', async () => {
  const form = { repository: 'repo', target: 'driver library', objective: '', source_scope_text: '.', asset_ids: [], scenario: 'module-analysis', mode: 'depth', provider_id: '', model_route_key: '' }
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'], source_first: { version: 'source-first-v1',
    analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['module-analysis'], modes: ['depth'], objectives: ['product-behavior', 'interface-contract'] } } } } },
    16: { type: 'create', createStep: 1 }, [panelSlot.createForm]: form, [panelSlot.assetCatalog]: { assets: [] } }
  let index = 0, changed
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    return [Object.hasOwn(states, key) ? states[key] : initial, value => { if (key === panelSlot.createForm) changed = typeof value === 'function' ? value(form) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  const group = nodes.find(node => node.props['aria-label'] === '测试对象层级')
  assert.equal(group.props.role, 'radiogroup')
  const choices = descendants(group).filter(node => node.props.type === 'radio')
  assert.deepEqual(choices.map(choice => choice.props.value), ['product-behavior', 'interface-contract'])
  assert.ok(choices.every(choice => !choice.props.checked))
  assert.ok(nodes.find(node => node.type === 'button' && node.children.includes('下一步 · 输入资料')).props.disabled)
  choices[1].props.onChange()
  assert.equal(changed.objective, 'interface-contract')
  assert.equal(client.buildAnalysisRequest(changed).objective, 'interface-contract')
  assert.equal(client.buildAnalysisRequest({ ...form, objective: 'product-behavior' }).objective, 'product-behavior')
})

test('new analysis target and confirmation steps show only the selected source scope', async () => {
  for (const createStep of [1, 4]) {
    const form = { repository: 'repo', target: 'CPU 使用率计算分析', source_scope_text: 'src', context_scope_text: 'tests/old-reference.c', flow_baseline: { run_id: 'old-run', version_id: 'old-version' }, asset_ids: [], scenario: 'module-analysis', mode: 'depth', provider_id: '', model_route_key: '' }
    const states = {
      1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'] }, acp_providers: [], flow_baseline_options: [{ repository: 'repo', run_id: 'old-run', version_id: 'old-version' }] },
      16: { type: 'create', createStep },
      [panelSlot.createForm]: form,
      [panelSlot.assetCatalog]: { assets: [] },
    }
    let index = 0
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
      return [Object.hasOwn(states, key) ? states[key] : initial, () => {}]
    } })
    const pages = []
    const ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    assert.doesNotMatch(JSON.stringify(nodes), /参考源码范围|流程基线|tests\/old-reference\.c|old-run|old-version/, `create step ${createStep}`)
    if (createStep === 1) {
      assert.equal(nodes.some(node => node.type === 'textarea' && node.props['aria-label'] === '起始代码范围'), false)
      const picker = nodes.find(node => node.type?.name === 'SourceScopePicker')
      assert.equal(picker.props.value, 'src')
      assert.equal(picker.props.repository, 'repo')
      assert.equal(picker.props.preview.matched_file_count, 1)
    } else {
      assert.match(JSON.stringify(nodes), /CPU 使用率计算分析/)
      assert.ok(nodes.some(node => node.type === 'button' && node.children.includes('创建并开始分析')))
    }
  }
})

test('source scope dialog opens file and directory rows with the real product icon renderer', async () => {
  const panelStates = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'] } }, 16: { type: 'create', createStep: 1 },
    [panelSlot.createForm]: { repository: 'repo', target: 'TLS', source_scope_text: 'src', asset_ids: [], scenario: 'branch-analysis', mode: 'depth' }, [panelSlot.assetCatalog]: { assets: [] } }
  const pickerStates = {}
  let mode = 'panel', index = 0, requests = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++, states = mode === 'panel' ? panelStates : pickerStates
    if (!Object.hasOwn(states, key)) states[key] = typeof initial === 'function' ? initial() : initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } }, async () => {
    requests++
    return { ok: true, json: async () => ({ status: 'ok', path: '.', cursor: 0, has_more: false, entries: [
      { path: 'src', name: 'src', kind: 'directory', selectable: true }, { path: 'README.md', name: 'README.md', kind: 'file', selectable: true },
    ] }) }
  })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const picker = descendants(panel.type(panel.props)).find(node => node.type?.name === 'SourceScopePicker')
  assert.equal(picker.props.renderIcon('FolderOpen').type, 'svg')
  mode = 'picker'
  const render = () => { index = 0; return descendants(picker.type(picker.props)) }
  render().find(node => node.type === 'button' && node.children.includes('更改目录')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const opened = render()
  assert.equal(requests, 1)
  assert.ok(opened.some(node => node.props.role === 'dialog' && node.props['aria-label'] === '选择源码范围'))
  const rows = opened.filter(node => node.props.className === 'pangea-scope-tree-row')
  assert.equal(rows.length, 2)
  assert.equal(descendants(rows[0]).find(node => node.type === 'input').props.disabled, false)
  assert.equal(descendants(rows[1]).some(node => node.type === 'input' || node.type === 'button'), false)
  assert.equal(opened.some(node => node.type === 'button' && node.children.includes('选择整个仓库')), false)
  assert.ok(rows.every(row => descendants(row).some(node => node.type === 'svg')))
  assert.ok(opened.some(node => node.type === 'button' && node.props['aria-label'] === '上一级'))
  opened.find(node => node.type === 'button' && node.children.includes('确认并预览')).props.onClick()
  assert.equal(render().some(node => node.props.role === 'dialog'), false)
})

test('saved internal API settings do not restore an analysis route or show internal model controls', async () => {
  let index = 0
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'] }, acp_providers: [], model_routing: { status: 'ok', models: [{ provider: 'openai', model: 'internal', credential_configured: true }] } },
    16: { type: 'create', createStep: 3 }, [panelSlot.createForm]: { repository: 'repo', target: 'TLS', source_scope_text: '.', asset_ids: [], provider_id: '', agent_model: '', model_route_key: '' } }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); if (!(key in states)) states[key] = initial; return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }] }, useEffect(effect) { if (String(effect).includes('const saved = JSON.parse(window.localStorage')) effect() } }, undefined, undefined,
    { localStorage: { getItem: () => JSON.stringify({ provider_id: '', model_route: { provider: 'openai', model: 'internal' } }), setItem() {} } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }; client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const tree = descendants(panel.type(panel.props))
  assert.equal(tree.some(node => ['模型', '推理级别'].includes(node.props['aria-label']) || node.props.id === 'create-builtin'), false)
  assert.equal(states[panelSlot.createForm].model_route_key, '')
  assert.equal(tree.find(node => node.type === 'button' && node.children.includes('下一步 · 确认创建')).props.disabled, true)
})

async function loadClientExports(react = fakeReact(), fetcher = async () => { throw new Error('fetch must not run during registration') }, onEvent = () => {}, windowProperties = {}) {
  react = withPreviewComponents(react)
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, AbortController, console, fetch: fetcher, setInterval, clearInterval, navigator: windowProperties.navigator,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail } } }
  sandbox.window = { dispatchEvent: onEvent, setInterval, clearInterval, setTimeout: (...args) => setTimeout(...args).unref(), clearTimeout, ...windowProperties, __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? react : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })
  return exported
}

function descendants(node) {
  if (Array.isArray(node)) return node.flatMap(descendants)
  const render = node && typeof node === 'object' && componentRenders.get(node)
  if (render) return [...(node.type?.name === 'TaskInfoAction' ? [node] : []), ...descendants(render())]
  if (['RunWorkspace', 'RunExecutionSummary'].includes(node?.type?.name)) return descendants(node.type(node.props))
  if (!node?.children) return []
  return [node, ...node.children.flatMap(descendants)]
}

function observableRun(overrides = {}) {
  return { run_id: 'observed-run', data_root: '/isolated/data', workflow_version: 'source-first-v1', lifecycle_status: 'running', stage: 'analyzing',
    workflow: { steps: [], actions: [], units: [] }, execution_view: {
      stage: 'analyzing', unit_counts: { total: 3, completed: 1, active: 1, pending: 1, paused: 0, failed: 0 },
      last_effective_progress: { kind: 'records_saved', at_ms: 1791043200000, action_id: 'analysis-a', unit_id: 'unit-0001', revision: 3, record_count: 2 },
      actions: [{ action_id: 'analysis-a', title: '连接恢复', unit_id: 'unit-0001', status: 'settled', saved_revision: 3, saved_record_count: 2, resume_action: 'settle' },
        { action_id: 'analysis-b', title: '资源释放', unit_id: 'unit-0002', status: 'paused', saved_revision: 2, saved_record_count: 1, resume_action: 'continue_agent' }],
      preserved: [{ action_id: 'analysis-a', unit_id: 'unit-0001', revision: 3, record_count: 2, acceptance: 'accepted' },
        { action_id: 'analysis-b', unit_id: 'unit-0002', revision: 2, record_count: 1, acceptance: 'draft' }],
      unresolved: [{ action_id: 'analysis-b', unit_id: 'unit-0002', status: 'paused', reason: '本次执行预算已用完' }],
      recovery: { can_resume: true, resume_from: [{ action_id: 'analysis-a', operation: 'settle' }, { action_id: 'analysis-b', operation: 'continue_agent' }] }, diagnostics: [],
    }, runtime_observation: { activity: { kind: 'waiting_provider', label: '等待 Provider 响应' }, last_communication_at_ms: 1791043500000, connection_status: 'connected' }, ...overrides }
}

test('run progress keeps real result progress separate from newer provider communication', async () => {
  const client = await loadClientExports()
  const current = observableRun()
  const first = client.executionObservation(current, { run_id: current.run_id, data_root: current.data_root, status: 'running' })
  current.runtime_observation.last_communication_at_ms += 60000
  const second = client.executionObservation(current, { run_id: current.run_id, data_root: current.data_root, status: 'running' })
  assert.equal(first.lastProgressAt, second.lastProgressAt)
  assert.equal(second.lastCommunicationAt - first.lastCommunicationAt, 60000)
  const rendered = client.RunExecutionSummary({ current })
  const serialized = JSON.stringify(rendered)
  assert.match(serialized, /等待 Provider 响应/)
  assert.match(serialized, /通信更新不代表成果增加/)
  assert.match(serialized, /按单元完成提交计数/)
  assert.doesNotMatch(serialized, /正在读取源码|模型思考/)
  const unknown = observableRun({ execution_view: { ...current.execution_view, last_effective_progress: null }, runtime_observation: {} })
  assert.equal(client.executionObservation(unknown).lastProgressAt, null)
  assert.match(JSON.stringify(client.RunExecutionSummary({ current: unknown })), /尚无结果保存时间；不据此推断执行卡住/)
})

test('stopped run exposes preserved drafts and exact settle versus continue position', async () => {
  const client = await loadClientExports()
  const current = observableRun({ lifecycle_status: 'stopped', terminal: true })
  const task = { provider: 'pangea-nga', run_id: current.run_id, data_root: current.data_root, can_resume: true, status: 'stopped', execution_status: 'stopped' }
  const rendered = client.RunExecutionSummary({ current, task })
  const value = JSON.stringify(rendered)
  assert.match(value, /连接恢复：接收已完成提交；资源释放：续接原执行/)
  assert.match(value, /已保存草稿 · 本次执行预算已用完/)
  assert.match(value, /保留 2 份结果记录 · 1 项执行待处理/)
  assert.doesNotMatch(value, /审查 PASS|全部结果已接受/)
  const workspace = descendants(client.RunWorkspace({ current, task, navigate() {} }))
  assert.ok(workspace.some(node => node.props['aria-label'] === '运行进展与恢复'))
  assert.ok(workspace.some(node => node.type === 'button' && node.children.includes('继续分析')))
})

test('stale and delivered execution views do not present old provider activity as live', async () => {
  const client = await loadClientExports()
  const current = observableRun()
  const stale = client.executionObservation(current, null, true)
  assert.equal(stale.activity, '当前状态未知，显示上次记录')
  assert.match(stale.recovery, /重新读取当前状态/)
  const complete = observableRun({ lifecycle_status: 'complete', partial_delivery: true, terminal: true })
  const result = JSON.stringify(client.RunExecutionSummary({ current: complete, task: { run_id: complete.run_id, data_root: complete.data_root, can_resume: true } }))
  assert.match(result, /已交付已有结果/)
  assert.match(result, /本次已结束/)
  assert.doesNotMatch(result, /等待 Provider 响应|连接恢复：接收已完成提交/)
  assert.equal(client.RunExecutionSummary({ current: { ...current, workflow_version: 'legacy' } }), null)
})

test('recovery summary does not use continuation permission from an unrelated task', async () => {
  const client = await loadClientExports()
  const current = observableRun({ lifecycle_status: 'stopped', terminal: true })
  const result = client.executionObservation(current, { run_id: 'other-run', data_root: current.data_root, can_resume: true })
  assert.doesNotMatch(result.recovery, /连接恢复：接收已完成提交/)
  assert.equal(result.recovery, '没有可继续的 Run')
})

test('overview loses live status and disables continuation when its current Run read fails', async () => {
  const current = observableRun({ lifecycle_status: 'stopped', terminal: true, details: {}, counts: {} })
  const task = { provider: 'pangea-nga', task_id: 'observed-task', run_id: current.run_id, data_root: current.data_root, title: 'TLS', target: 'TLS', repository: 'sample', can_resume: true, status: 'stopped', execution_status: 'stopped' }
  const states = { 0: { current, data_root: current.data_root }, 1: { tasks: { items: [task] }, compatibility: { compatible: true } }, 2: 'connection lost', 4: current.run_id, 5: task.task_id, 16: { type: 'overview' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/isolated' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  assert.ok(nodes.some(node => node.type === 'h2' && node.children.includes('当前状态暂时无法确认')))
  const resume = nodes.find(node => node.type === 'button' && node.children.includes('继续分析'))
  assert.ok(resume)
  assert.equal(resume.props.disabled, true)
  assert.ok(nodes.some(node => node.props['aria-label'] === '执行进展摘要'))
})

test('overview distinguishes unpublished, stale and paused findings without duplicate empty states', async () => {
  for(const [status,publication,error,expected] of [
    ['failed','pending','','本次分析未发布结果'],
    ['running','pending','','分析单元确定后'],
    ['running','draft','offline','上次读取'],
    ['stopped','draft','','已保存草稿'],
    ['attention_required','draft','','已保存草稿'],
  ]) {
    const current=observableRun({ lifecycle_status:status, publication:{state:publication}, terminal:status!=='running',
      details:{}, counts:{}, analysis:{total:0,completed:0} })
    const task={task_id:'notice',run_id:current.run_id,data_root:current.data_root,target:'分析',title:'分析',
      status:status==='attention_required'?'needs_attention':status,execution_status:status}
    const states={0:{current,data_root:current.data_root},1:{tasks:{items:[task]},compatibility:{compatible:true}},2:error,
      4:current.run_id,5:task.task_id,16:{type:'overview'}}
    let index=0
    const client=await loadClientExports({...fakeReact(),useState(initial){
      const key=index++
      return [Object.hasOwn(states,key)?states[key]:initial,()=>{}]
    }})
    const pages=[],ctx={pangea:{registerPage(page){pages.push(page)}},effect(fn){return fn()}}
    client.apply(ctx)
    const panel=pages.find(page=>page.id==='analysis').component({ctx,scope:{cwd:'/isolated'},visible:true})
    const nodes=descendants(panel.type(panel.props))
    const cards=nodes.filter(node=>String(node.props.className).includes('b03-overview-card'))
    const finding=metricsText(cards.find(node=>metricsText(node).includes('分析发现与验证缺口')))
    const summary=metricsText(cards.find(node=>metricsText(node).includes('结果摘要')))
    assert.ok(finding && summary)
    assert.ok((finding+summary).includes(expected),status+' '+summary+' '+finding)
    assert.doesNotMatch(finding,/0 项展示|结果尚不可用.*结果尚不可用|0 \/ 0 个源码单元/)
    if (status!=='running'||error) assert.doesNotMatch(finding+summary,/持续更新|生成中/)
  }
})

test('incremental dialog preserves exact record identity and literal changed paths', async () => {
  const client = await loadClientExports()
  let input
  let state = { title: 'TLS', run_id: 'parent-run', repository: 'main', related_repositories: ['io'], pending: '', error: '',
    options: { can_derive: true, units: [], records: [
      { action_id: 'analysis-a', record_id: 'rec-1', title: '连接失败', kind: 'test_case' },
      { action_id: 'analysis-b', record_id: 'rec-1', title: '资源释放', kind: 'test_case' },
    ] },
    draft: { mode: 'changed-files', instruction: '检查删除后的清理路径', changed_paths_text: 'src\\tcp\\tls.c\n源码/删除.c\nsrc\\tcp\\tls.c', selected_unit_ids: [], selected_records: [], query: '' } }
  const render = () => descendants(client.RunDerivationDialog({ state, onChange: draft => { state = { ...state, draft } }, onSubmit: value => { input = value }, onClose() {} }))
  assert.ok(render().some(node => node.type === 'p' && metricsText(node).includes('沿用主仓 main 和关联源码仓 io')))
  assert.ok(render().some(node => node.type === 'label' && metricsText(node).includes('相对主仓根目录')))
  render().find(node => node.props['aria-label'] === '选择记录 资源释放').props.onChange({ target: { checked: true } })
  assert.equal(render().find(node => node.props['aria-label'] === '选择记录 连接失败').props.checked, false)
  render().find(node => node.children.includes('创建并开始分析')).props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(input)), { mode: 'changed-files', instruction: '检查删除后的清理路径',
    changed_paths: ['src\\tcp\\tls.c', '源码/删除.c'], selected_unit_ids: [], selected_records: [{ action_id: 'analysis-b', record_id: 'rec-1' }] })
  render().find(node => node.children.includes('定向补充')).props.onClick()
  render().find(node => node.children.includes('创建并开始分析')).props.onClick()
  assert.deepEqual(Array.from(input.changed_paths), [])
})

test('incremental dialog blocks incomplete input and retains request errors for retry', async () => {
  const client = await loadClientExports()
  const draft = { mode: 'changed-files', instruction: '检查改动', changed_paths_text: '', selected_unit_ids: [], selected_records: [] }
  const render = value => descendants(client.RunDerivationDialog({ state: { title: 'TLS', run_id: 'parent', draft, pending: '', options: { can_derive: true }, ...value }, onChange() {}, onClose() {}, onSubmit() {}, onRetry() {} }))
  assert.equal(render().find(node => node.children.includes('创建并开始分析')).props.disabled, true)
  assert.equal(render({ draft: { ...draft, changed_paths_text: 'src/tls.c' } }).find(node => node.children.includes('创建并开始分析')).props.disabled, false)
  const blocked = render({ options: { can_derive: false, blocked_reason: '原分析源码快照缺失' } })
  assert.match(JSON.stringify(blocked), /原分析源码快照缺失/)
  assert.equal(blocked.find(node => node.children.includes('创建并开始分析')).props.disabled, true)
  const failed = render({ options: null, error: '暂时无法读取来源' })
  assert.ok(failed.find(node => node.children.includes('重新读取')))
  const creating = render({ pending: 'create' })
  assert.equal(creating.find(node => node.props['aria-label'] === '关闭增量分析').props.disabled, true)
  assert.equal(creating.find(node => node.children.includes('正在创建…')).props.disabled, true)
})

test('overview derivation loads only its bound Run and is disabled during execution', async () => {
  for (const running of [false, true]) {
    const task = { provider: 'pangea-nga', task_id: 'parent-task', run_id: 'parent-run', title: 'TLS分析', repository: 'repo', status: running ? 'running' : 'completed', execution_status: running ? 'running' : 'succeeded' }
    const current = { run_id: task.run_id, workflow_version: 'source-first-v1', terminal: !running, lifecycle_status: running ? 'running' : 'complete', details: {}, workflow: { steps: [], units: [], actions: [] } }
    const states = { 0: { status: 'ok', current }, 1: { compatibility: { compatible: true }, tasks: { items: [task] } }, 4: task.run_id, 5: task.task_id, 16: { type: 'overview' } }
    let index = 0
    const requests = []
    const react = { ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); if (!(key in states)) states[key] = initial; return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }] } }
    const client = await loadClientExports(react, async (url, options) => { requests.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ status: 'ok', options: { can_derive: true, records: [], units: [] } }) } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    const button = nodes.find(node => node.children.includes('补充 / 增量分析'))
    assert.equal(button.props.disabled, running)
    if (!running) {
      button.props.onClick()
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(requests, [{ action: 'derivation-options', task_id: 'parent-task', run_id: 'parent-run' }])
    }
  }
})

test('v2 Run navigation follows risk presentation instead of populated historical risk counts', async () => {
  const client = await loadClientExports()
  for (const enabled of [true, false]) {
    const current = { run_id: 'scene-navigation', analysis_profile: 'behavior-test-v2', analysis_scene: { presentation: { risks: enabled } }, counts: { risks: 7 }, workflow: { steps: [] } }
    let destination
    const nodes = descendants(client.RunWorkspace({ current, task: { run_id: current.run_id }, navigate(value) { destination = value } }))
    const risk = nodes.find(node => node.type === 'button' && node.children.includes('风险'))
    assert.equal(Boolean(risk), enabled)
    if (risk) { risk.props.onClick(); assert.equal(destination, 'risks') }
  }
})

test('completed workflow distinguishes missing report, partial delivery and review verdict', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'run-quality', lifecycle_status: 'complete', terminal: true,
    workflow: { steps: [], units: [], actions: [] }, details: {},
    delivery_integrity: { status: 'incomplete' }, semantic_review: { method: 'self_review', verdict: 'UNRESOLVED' } }
  const render = value => client.RunWorkspace({ current: value, task: { run_id: value.run_id }, navigate() {} })
  const missing = render(current)
  assert.match(JSON.stringify(missing), /当前没有已验证可读取的分析报告/)
  assert.ok(!descendants(missing).some(node => node.type === 'button' && node.children.includes('查看报告')))
  assert.match(JSON.stringify(missing), /UNRESOLVED（审查者结论）/)
  assert.match(JSON.stringify(missing), /交付不完整/)
  const partial = render({ ...current, partial_delivery: true, report_available: true, artifacts: { report_html: '/runs/run-quality/report.html' } })
  assert.match(JSON.stringify(partial), /未解决事项随已有结果保留/)
  assert.ok(descendants(partial).some(node => node.type === 'button' && node.children.includes('查看报告')))
})

test('workflow exposes unreadable collections without presenting them as zero results', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'missing-artifacts', lifecycle_status: 'complete', terminal: true,
    workflow: { steps: [] }, counts: { business_flows: 0, test_cases: 0 },
    reader_health: { status: 'warning', issues: ['分析单元任务不可读取'], collection_status: { business_flows: 'unavailable', test_cases: 'unavailable' } } }
  const nodes = descendants(client.RunWorkspace({ current, task: { run_id: current.run_id }, navigate() {}, retry() {} }))
  assert.ok(nodes.some(node => node.props.role === 'alert' && JSON.stringify(node).includes('分析单元任务不可读取')))
  const counts = nodes.filter(node => node.type === 'small' && node.props.title === '产物暂不可读取')
  assert.equal(counts.length, 2)
  assert.ok(counts.every(node => node.children.includes('—')))
})

test('open stop dialog rejects stale, stopping and terminal state', async () => {
  for (const kind of ['stale', 'stopping', 'terminal']) {
    let index = 0, calls = 0
    const client = await loadClientExports({ ...fakeReact(), useState(initial) { return [index++ === 2 ? true : initial, () => {}] } })
    const current = { run_id: 'r', lifecycle_status: kind === 'terminal' ? 'complete' : 'running', terminal: kind === 'terminal', workflow: { steps: [] } }
    const rendered = client.RunWorkspace({ current, task: { run_id: 'r', execution_status: kind === 'stopping' ? 'stopping' : 'running' }, error: kind === 'stale' ? 'offline' : null, stop() { calls++ } })
    const confirm = descendants(rendered).find(node => node.type === 'button' && node.children.includes('确认停止'))
    assert.equal(confirm.props.disabled, true, kind)
    await confirm.props.onClick()
    assert.equal(calls, 0, kind)
  }
})

test('taskless attention disables delivery and corrupt snapshot does not claim frozen', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'r', lifecycle_status: 'running', needs_user: true, source_snapshot: { file_count: 2, status: 'corrupt' }, workflow: { steps: [] } }
  const rendered = client.RunWorkspace({ current })
  const deliver = descendants(rendered).find(node => node.type === 'button' && node.children.includes('交付已有结果'))
  assert.equal(deliver.props.disabled, true)
  assert.match(JSON.stringify(rendered), /无法继续执行或交付/)
  assert.match(JSON.stringify(rendered), /资料损坏，待检查/)
  assert.doesNotMatch(JSON.stringify(rendered), /已冻结|基于冻结/)
  const verified = client.RunWorkspace({ current: { ...current, source_snapshot: { file_count: 2, status: 'manifest_verified' } } })
  assert.match(JSON.stringify(verified), /2 个文件 · 已冻结/)
  assert.match(JSON.stringify(verified), /基于冻结的源码快照/)
  assert.doesNotMatch(JSON.stringify(verified), /尚未验证|资料损坏/)
})

test('legacy terminal phase takes precedence over stale running task state', async () => {
  const client = await loadClientExports()
  for (const [phase, label] of [['COMPLETE', '已完成'], ['FAILED', '分析失败'], ['STOPPED', '已停止']]) {
    const result = client.deriveRunPresentation({ run_id: 'legacy', status: 'running', execution_status: 'running' }, { run_id: 'legacy', terminal: true, phase })
    assert.equal(result.executionLabel, label)
    assert.equal(result.running, false)
  }
})

test('planning detail includes formal source_first_plan action', async () => {
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { return [index++ === 1 ? 'tasks' : initial, () => {}] } })
  const current = { run_id: 'r', stage: 'planning', lifecycle_status: 'running', workflow: { steps: [{ step: '02', stage: 'planning', title: '规划', status: 'running' }], actions: [{ action_id: 'plan-real', stage: 'source_first_plan', status: 'dispatched' }] } }
  assert.match(JSON.stringify(client.RunWorkspace({ current })), /plan-real/)
})

test('stopped workflow explains why continuation is unavailable', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'run-stop', lifecycle_status: 'stopped', terminal: true, workflow: { steps: [] } }
  const rendered = client.RunWorkspace({ current, task: { run_id: current.run_id, can_resume: false, resume_blocked_reason: '旧执行停止尚未确认' }, navigate() {} })
  assert.match(JSON.stringify(rendered), /旧执行停止尚未确认/)
  assert.ok(!descendants(rendered).some(node => node.type === 'button' && node.children.includes('继续分析')))
})

function insightWorkspaceRun(records, stage = 'unit_analysis') {
  const reviewing = stage === 'comparison_review'
  const action = { action_id: 'action-1', stage, unit_id: 'unit-1', status: 'dispatched', saved_revision: 3, last_saved_at_ms: 1791043200000 }
  return { run_id: 'insight-run', workflow_version: 'source-first-v1', lifecycle_status: 'running',
    stage: reviewing ? 'reviewing' : 'analyzing', workflow: {
      steps: [{ step: '03', stage: reviewing ? 'reviewing' : 'analyzing', title: reviewing ? '结果复核' : '单元分析', status: 'running' }],
      units: [{ unit_id: 'unit-1', title: '认证协商', purpose: '覆盖已声明的配置分支' }], actions: [action],
    }, source_first_records: [{ ...action, revision: 3, records }], execution_view: { actions: [action], unresolved: [] },
    details: { business_flows: [{ flow_id: 'unit-1/flow-1', source_record: { action_id: action.action_id, record_id: 'flow-1', revision: 3 } }],
      test_cases: [{ test_case_id: 'unit-1/case-1', source_record: { action_id: action.action_id, record_id: 'case-1', revision: 3 } }] } }
}

test('stage insights replace host-event repetition and open the exact saved flow or case with return context', async () => {
  const client = await loadClientExports(), opened = [], navigated = []
  const current = insightWorkspaceRun([
    { record_id: 'flow-1', kind: 'flow', body: { title: '算法协商流程' } },
    { record_id: 'case-1', kind: 'test_case', body: { title: 'DH 组协商用例' } },
  ])
  const view = client.RunWorkspace({ current, viewState: { tab: 'activity' },
    timeline: [{ title: 'agent_resume', summary: 'unformatted raw host summary' }],
    openFlow: (...args) => opened.push(args), navigate: (...args) => navigated.push(args) })
  const nodes = descendants(view), serialized = JSON.stringify(view)
  assert.match(serialized, /阶段进展/)
  assert.match(serialized, /算法协商流程/)
  assert.match(serialized, /DH 组协商用例/)
  assert.match(serialized, /已保存草稿/)
  assert.match(serialized, /执行中/)
  const outputRows = nodes.filter(node => node.type === 'details' && node.props.className === 'run-output-row')
  assert.equal(outputRows.length, 2)
  assert.ok(outputRows.every(node => node.props.open === false && node.children[0].type === 'summary'))
  assert.ok(outputRows.every(node => descendants(node).some(child => child.type === 'button' && /^查看业务流程|查看测试用例/.test(metricsText(child)))))
  const visible = nodes.flatMap(node => node.children.filter(child => typeof child === 'string')).join('\n')
  assert.doesNotMatch(visible, /agent_resume|unformatted raw host summary|活动记录|dispatched/)
  nodes.find(node => node.type === 'button' && node.children.includes('查看业务流程')).props.onClick()
  nodes.find(node => node.type === 'button' && node.children.includes('查看测试用例')).props.onClick()
  assert.equal(opened[0][0], 'unit-1/flow-1')
  assert.equal(opened[0][1].tab, 'insights')
  assert.equal(navigated[0][0].type, 'case')
  assert.equal(navigated[0][0].id, 'unit-1/case-1')
  assert.equal(navigated[0][1].tab, 'insights')
})

test('actual review stage shows Chinese structured verdict and preserves original explanation', async () => {
  const client = await loadClientExports()
  const current = insightWorkspaceRun([{ record_id: 'decision', kind: 'review_decision', body: {
    disposition: 'unresolved', summary: '历史 English explanation stays verbatim', reason: '需要确认设备支持', version_set_id: 'VS-raw',
  } }], 'comparison_review')
  const view = client.RunWorkspace({ current }), nodes = descendants(view), serialized = JSON.stringify(view)
  assert.ok(nodes.some(node => node.props['data-review-field'] === 'disposition'))
  assert.ok(nodes.some(node => node.props['data-review-field'] === 'summary'))
  assert.match(serialized, /复核裁决/)
  assert.match(serialized, /待确认/)
  assert.match(serialized, /复核摘要/)
  assert.match(serialized, /历史 English explanation stays verbatim/)
  assert.match(serialized, /查看原始复核记录/)
  const decision = nodes.find(node => node.type === 'details' && node.props.className === 'run-output-row')
  assert.equal(decision.props.open, false, 'review explanations stay collapsed by default')
  assert.equal(decision.children[0].type, 'summary')
  assert.match(metricsText(decision.children[0]), /复核结论：待确认/)
  assert.doesNotMatch(metricsText(decision.children[0]), /历史 English explanation stays verbatim|需要确认设备支持/)
  assert.match(metricsText(decision.children.slice(1)), /历史 English explanation stays verbatim/)
  assert.match(metricsText(decision.children.slice(1)), /需要确认设备支持/)
})

test('stage navigation preserves the task tab and restores exact output navigation context', async () => {
  let index = 0
  const states = []
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    if (!(key in states)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const current = insightWorkspaceRun([{ record_id: 'flow-1', kind: 'flow', body: { title: '算法协商流程' } }])
  const review = { action_id: 'review-action', unit_id: 'unit-1', stage: 'comparison_review', status: 'dispatched', saved_revision: 3, title: '复核动作' }
  current.stage = 'reviewing'
  current.workflow.steps = [{ step: '03', stage: 'analyzing', title: '单元分析', status: 'completed' }, { step: '04', stage: 'reviewing', title: '结果复核', status: 'running' }]
  current.workflow.actions.push(review)
  current.source_first_records.push({ ...review, revision: 3, records: [{ record_id: 'decision', kind: 'review_decision', body: { disposition: 'unresolved', summary: '需要补充设备能力' } }] })
  const opened = [], props = { current, openFlow: (...args) => opened.push(args), navigate() {} }
  const render = () => { index = 0; return descendants(client.RunWorkspace(props)) }
  let nodes = render()
  assert.ok(nodes.some(node => node.type === 'h2' && node.children.includes('结果复核')))
  nodes.find(node => node.type === 'button' && node.children.includes('阶段任务')).props.onClick()
  nodes = render()
  assert.ok(nodes.some(node => node.props['aria-label'] === '结果复核 · 阶段任务'))
  nodes.find(node => node.type === 'button' && /^stage /.test(node.props.className) && metricsText(node).includes('单元分析')).props.onClick()
  nodes = render()
  assert.ok(nodes.some(node => node.props['aria-label'] === '单元分析 · 阶段任务'))
  assert.ok(nodes.some(node => node.type === 'button' && node.props['aria-pressed'] === true && node.children.includes('阶段任务')))
  assert.match(metricsText(nodes.find(node => node.props['aria-label'] === '单元分析 · 阶段任务')), /认证协商/)
  nodes.find(node => node.type === 'button' && node.children.includes('阶段进展')).props.onClick()
  nodes = render()
  const row = nodes.find(node => node.type === 'details' && node.props.className === 'run-output-row')
  assert.equal(row.props.open, false)
  descendants(row).find(node => node.type === 'button' && node.children.includes('查看业务流程')).props.onClick()
  assert.equal(opened[0][0], 'unit-1/flow-1')
  assert.equal(opened[0][1].selection, '03')
  assert.equal(opened[0][1].tab, 'insights')
  nodes.find(node => node.type === 'button' && /^stage /.test(node.props.className) && metricsText(node).includes('结果复核')).props.onClick()
  nodes = render()
  assert.ok(nodes.some(node => node.props['aria-label'] === '结果复核 · 阶段进展'))
  const reviewRow = nodes.find(node => node.type === 'details' && node.props.className === 'run-output-row')
  assert.equal(reviewRow.props.open, false)
  assert.match(metricsText(reviewRow.children[0]), /复核结论：待确认/)
})

test('partial and unreadable stage output never turns the compact pending summary into a completion claim', async () => {
  const client = await loadClientExports()
  const current = insightWorkspaceRun([{ record_id: 'note-1', kind: 'note', body: { summary: '已保存的局部观察' } }])
  current.partial_delivery = true
  current.workflow.actions.push({ action_id: 'unreadable-action', unit_id: 'unit-2', stage: 'unit_analysis', status: 'paused', saved_revision: 1 })
  const nodes = descendants(client.RunWorkspace({ current }))
  const insights = nodes.find(node => node.props['aria-label'] === '阶段进展')
  assert.match(metricsText(insights), /本次为部分交付；已保存内容不代表全部分析或修正完成/)
  assert.match(metricsText(insights), /1 个阶段结果暂不可读取，数量仅代表当前可读取内容/)
  const noPending = descendants(insights).find(node => node.props.className === 'run-no-pending')
  assert.equal(metricsText(noPending), '已读记录未列出待办')
  assert.match(noPending.props.title, /已读取记录中没有明确列出/)
  delete current.source_first_records
  const unavailable = descendants(client.RunWorkspace({ current })).find(node => node.props['aria-label'] === '阶段进展')
  assert.match(metricsText(unavailable), /阶段产物暂不可读取/)
  assert.ok(!descendants(unavailable).some(node => node.props.className === 'run-no-pending'))
})

test('stage insights expose omitted pending rows and stale state in Chinese without losing stored records', async () => {
  let index = 0
  const states = []
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!(key in states)) states[key] = initial
    return [states[key], value => { states[key] = value }]
  } })
  const current = insightWorkspaceRun(Array.from({ length: 9 }, (_, i) => ({ record_id: `pending-${i}`, kind: 'unresolved', body: { title: `待确认设备 ${i}`, reason: '缺少明确能力说明' } })))
  const props = { current, error: 'offline', retry() {} }
  const first = client.RunWorkspace(props), firstNodes = descendants(first), firstText = JSON.stringify(first)
  assert.match(firstText, /上次读取的任务/)
  assert.match(firstText, /还有 6 项待处理/)
  const insightNode = firstNodes.find(node => node.props.className === 'run-insights')
  const visible = descendants(insightNode).flatMap(node => node.children.filter(child => typeof child === 'string')).join('\n')
  assert.doesNotMatch(visible, /last_observed|dispatched|卡住/)
  firstNodes.find(node => node.type === 'button' && node.children.some(value => typeof value === 'string' && value.startsWith('展开全部阶段信息'))).props.onClick()
  index = 0
  const expanded = client.RunWorkspace(props)
  assert.doesNotMatch(JSON.stringify(expanded), /还有 6 项待处理/)
  const pendingSection = descendants(expanded).find(node => node.type === 'section' && node.children[0]?.children?.includes('明确记录的待处理事项'))
  assert.equal(descendants(pendingSection).filter(node => node.type === 'article').length, 9)
})

test('branch analysis queries coverage, selects partial results and removes stale selection on failed requery', async () => {
  let index = 0, resolveQuery
  const form = { repository: 'repo', target: 'TLS', source_scope_text: 'tls', asset_ids: ['design'], scenario: 'branch-analysis', mode: 'depth',
    provider_id: 'pangea-opencode', coverage_product: 'PANGEA', coverage_version: ' V600R013C00 ', coverage_module: 'nvme tcp', coverage_b_version: '' }
  const states = { 1: { data_root: '/workspace/custom-data', compatibility: { compatible: true }, capabilities: {
    repositories: ['repo'], workflow_versions: ['source-first-v1'], source_first: { analysis_options: { scenarios: ['branch-analysis'], modes: ['depth'] } }, coverage_query_skill: { available: true, name: '我的覆盖率', root_path: '/private/coverage', placement: '旧固定目录' } },
    acp_providers: [{ id: 'pangea-opencode', registered: true }] }, 16: { type: 'create', createStep: 2, createView: 'coverage' }, [panelSlot.createForm]: form }
  const calls = []
  const react = { ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!(key in states)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } }
  const client = await loadClientExports(react, async (url, options) => {
    calls.push(JSON.parse(options.body))
    return new Promise(resolve => { resolveQuery = acquisition => resolve({ ok: true, json: async () => ({ status: 'ok', acquisition }) }) })
  })
  const pages = [], jumps = [], ctx = { pangea: { registerPage(page) { pages.push(page) },
    openBindings(scope) { jumps.push(scope.cwd); return true } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => {
    index = 0
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    return descendants(panel.type(panel.props))
  }
  const button = nodes => nodes.find(node => node.type === 'button' && (node.children.includes('查询并添加') || node.children.includes('重新查询')))
  const initial = render()
  assert.match(JSON.stringify(initial), /我的覆盖率 · 已就绪/)
  assert.doesNotMatch(JSON.stringify(initial), /旧固定目录|private\/coverage|技能包位置|重新检测技能包/)
  const first = button(initial).props.onClick()
  assert.equal(calls[0].action, 'coverage-query')
  assert.equal(calls[0].query.c_version, ' V600R013C00 ')
  assert.equal(calls[0].data_root, '/workspace/custom-data')
  assert.equal(render().find(node => node.children.includes('正在查询…')).props.disabled, true)
  resolveQuery({ status: 'partial', record_count: 4, asset: { asset_id: 'query-1', title: '内网覆盖率', asset_type: 'coverage', status: 'available' },
    missing: ['summary/branch'], warnings: ['部分数据'], query_input: calls[0].query })
  await first
  assert.deepEqual(Array.from(states[panelSlot.createForm].asset_ids), ['design', 'query-1'])
  let nodes = render()
  assert.ok(nodes.some(node => node.props['aria-label'] === '移除资产 内网覆盖率'))
  const request = client.buildAnalysisRequest(states[panelSlot.createForm])
  assert.deepEqual(Array.from(request.asset_ids), ['design', 'query-1'])
  assert.equal(request.coverage_input, undefined)
  const retry = button(nodes).props.onClick()
  resolveQuery({ status: 'error', asset: null, message: '版本匹配失败' })
  await retry
  assert.deepEqual(Array.from(states[panelSlot.createForm].asset_ids), ['design'])
  nodes = render()
  assert.ok(nodes.some(node => node.children.includes('版本匹配失败')))
  states[1].capabilities.coverage_query_skill.available = false
  states[1].capabilities.coverage_query_skill.reason = '已停用'
  const missing = render()
  assert.match(JSON.stringify(missing), /我的覆盖率 · 已停用/)
  assert.equal(button(missing).props.disabled, true)
  missing.find(n => n.type === 'button' && n.children.includes('前往流程绑定')).props.onClick()
  assert.deepEqual(jumps, ['/workspace'])
  assert.equal(states[panelSlot.createForm].coverage_module, 'nvme tcp')
})

test('a saved retired executor stays explicit until the user replaces it, regardless of global history or sole available provider', async () => {
  for (const remembered of ['pangea-nga', '']) {
    let index = 0
    const states = {
      1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'] },
        acp_providers: [{ id: 'pangea-nga', label: 'NGA', registered: true }] },
      16: { type: 'create', createStep: 3 },
      [panelSlot.createForm]: { repository: 'repo', target: 'saved analysis', source_scope_text: '.', asset_ids: [],
        scenario: 'module-analysis', mode: 'depth', provider_id: 'pangea-claude-code', agent_model: 'old-model' },
    }
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
      if (!(key in states)) states[key] = initial
      return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
    }, useEffect(effect) {
      if (String(effect).includes('const options = workbench?.acp_providers')) effect()
    } }, undefined, undefined, { localStorage: {
      getItem: key => key === 'pangea.acp-provider.v1' ? remembered : null, setItem() {},
    } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const render = () => {
      index = 0
      const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
      return descendants(panel.type(panel.props))
    }
    let nodes = render()
    assert.equal(states[panelSlot.createForm].provider_id, 'pangea-claude-code')
    assert.equal(states[panelSlot.createForm].agent_model, 'old-model')
    assert.equal(nodes.some(node => node.type?.name === 'AgentModelSelect'), false)
    assert.match(JSON.stringify(nodes), /Claude Code 支持已移除/)
    const select = nodes.find(node => node.props['aria-label'] === '外部 Agent')
    assert.equal(select.props.value, 'pangea-claude-code')
    assert.equal(descendants(select).find(node => node.type === 'option' && node.props.value === 'pangea-claude-code').props.disabled, true)
    assert.ok(nodes.some(node => node.type === 'button' && node.props.disabled && node.children.includes('下一步 · 确认创建')))
    states[16] = { type: 'create', createStep: 4 }
    nodes = render()
    assert.match(JSON.stringify(nodes), /Claude Code（已移除）/)
    assert.ok(nodes.some(node => node.type === 'button' && node.props.disabled && node.children.includes('创建并开始分析')))
    states[16] = { type: 'create', createStep: 3 }
    render().find(node => node.props['aria-label'] === '外部 Agent').props.onChange({ target: { value: 'pangea-nga' } })
    assert.equal(states[panelSlot.createForm].provider_id, 'pangea-nga')
    assert.equal(states[panelSlot.createForm].agent_model, '')
    assert.ok(render().some(node => node.type?.name === 'AgentModelSelect'))
  }
})

for (const providerId of ['pangea-nga', 'pangea-opencode', 'pangea-codeagent']) {
  test(`new analysis selects advertised ${providerId} models and clears selection when changing Agent`, async () => {
    let index = 0, phase = 'form', changed
    const form = { repository: 'repo', target: 'analysis', source_scope_text: '.', asset_ids: [], provider_id: providerId, agent_model: '' }
    const states = { 1: { compatibility: { compatible: true }, acp_providers: [{ id: providerId, registered: true }] },
      16: { type: 'create', createStep: 3 }, [panelSlot.createForm]: form }
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
      if (key === panelSlot.analysisAgentModels) return [{ status: 'ready', cwd: '/workspace', provider_id: providerId, catalog: { catalog_id: 'receipt', provider_id: providerId, models: [{ id: 'wire/selected', label: 'Selected' }] } }, () => {}]
      return [Object.hasOwn(states, key) ? states[key] : initial, value => { if (key === panelSlot.createForm) changed = typeof value === 'function' ? value(form) : value }]
    } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    const model = nodes.find(node => node.type?.name === 'AgentModelSelect')
    assert.ok(model)
    phase = 'model'; index = 0
    const modelNodes = descendants(model.type(model.props))
    const select = modelNodes.find(node => node.props['aria-label'] === 'Agent 模型')
    assert.deepEqual(descendants(select).filter(node => node.type === 'option').map(node => node.props.value), ['', 'wire/selected'])
    select.props.onChange({ target: { value: 'wire/selected' } })
    assert.equal(changed.agent_model, 'wire/selected')
    const request = client.buildAnalysisRequest(changed)
    assert.equal(request.agent_model, 'wire/selected')
    assert.equal(request.provider_id, providerId)
    form.agent_model = 'wire/selected'
    nodes.find(node => node.type === 'select' && node.props.value === providerId).props.onChange({ target: { value: '' } })
    assert.equal(changed.agent_model, '')
  })
}

test('Agent Runtime keeps all editable commands inside a closed advanced section', async () => {
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    return [index++ === 0 ? { providers: [{ id: 'pangea-nga', label: 'NGA', command: 'nga', args: ['acp'], available: true, registered: true }] } : initial, () => {}]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  assert.equal(pages.find(page => page.id === 'agent-runtime').available(), false)
  const panel = pages.find(page => page.id === 'agent-runtime').component({ visible: true })
  const nodes = descendants(panel.type(panel.props))
  const advanced = nodes.find(node => node.type === 'details')
  assert.ok(advanced)
  assert.notEqual(advanced.props.open, true)
  const editable = nodes.filter(node => ['input', 'textarea'].includes(node.type))
  assert.ok(editable.length)
  assert.ok(editable.every(node => descendants(advanced).includes(node)))
})

test('model discovery sends the current provider, workspace and cancellation signal', async () => {
  const client = await loadClientExports()
  const signal = new AbortController().signal
  await client.requestAgentModels({ providerId: 'pangea-nga', cwd: '/workspace', signal, fetcher: async (_url, options) => {
    assert.equal(options.signal, signal)
    assert.deepEqual(JSON.parse(options.body), { action: 'models', provider_id: 'pangea-nga', cwd: '/workspace' })
    return { ok: true, json: async () => ({ status: 'ok', models: [] }) }
  } })
})

test('READY does not imply complete delivery, independent review, or semantic approval', async () => {
  const client = await loadClientExports()
  const labels = client.outcomePresentation({ lifecycle_status: 'complete', quality_status: 'READY', delivery_integrity: { status: 'incomplete' }, semantic_review: { method: 'self_review', verdict: 'UNRESOLVED' } })
  assert.equal(labels.workflow, '流程完成')
  assert.equal(labels.delivery, '交付不完整')
  assert.equal(labels.review, '自审')
  assert.equal(labels.semantic, 'UNRESOLVED（审查者结论）')
  assert.equal(client.outcomePresentation({ quality_status: 'READY' }).semantic, '未给出语义结论')
})

test('overview keeps configured review method separate from live review status', async () => {
  const client = await loadClientExports()
  assert.equal(client.configuredReviewMethod({ analysis_settings: { scenario: 'module-analysis', mode: 'depth' } }), '未记录')
  assert.equal(client.configuredReviewMethod({ analysis_settings: { review_method: '独立盲审＋对照复核' } }), '独立盲审＋对照复核')

  const cases = [
    [{ method: 'graph_review', verdict: 'PASS' }, 'Graph 复核结果 · PASS'],
    [{ method: 'independent_pending', verdict: null }, '待独立核验'],
    [{ method: 'independent_verified', verdict: 'UNRESOLVED' }, '宿主已核验执行 · 结论 UNRESOLVED'],
    [{ method: 'independent_declared', verdict: 'PASS' }, 'Agent 已声明 · 结论 PASS · 宿主待核验'],
    [{ method: 'self_review', verdict: 'UNRESOLVED' }, '自审结果 · UNRESOLVED'],
    [{ method: 'unavailable', verdict: null }, '审查记录不可读取'],
    [{ method: 'not_recorded', verdict: null }, '未记录'],
  ]
  for (const [semantic_review, expected] of cases) assert.equal(client.semanticReviewStatusLabel({ semantic_review }), expected)
})

test('filters canonical risk severities and includes the complete causal chain in discussion context', async () => {
  const client = await loadClientExports()
  const risks = [
    { risk_id: 'R-001', severity: 'High' },
    { risk_id: 'R-002', severity: 'High' },
    { risk_id: 'R-003', severity: 'Medium' },
    { risk_id: 'R-004', severity: 'Low' },
    { risk_id: 'R-005', severity: null },
  ]
  assert.deepEqual({ ...client.riskSeverityCounts(risks) }, { Critical: 0, High: 2, Medium: 1, Low: 1, Ungraded: 1 })
  assert.deepEqual(Array.from(client.filterRisks(risks, 'High', '')).map(item => item.risk_id), ['R-001', 'R-002'])
  assert.deepEqual(Array.from(client.filterRisks(risks, 'Ungraded', '')).map(item => item.risk_id), ['R-005'])

  const draft = client.buildDiscussionDraft({
    kind: 'risk', runId: 'run-1', risks, testCases: [],
    item: {
      risk_id: 'R-001', title: '父资源误判', severity: 'High', narrative: '风险说明',
      trigger: '父键缺失', system_result: '读取路径失效', residual_effect: '状态残留',
      apparent_normality: '当前请求仍可能成功', external_observation: '后续查询返回 404', blackbox_proof: '删除父键后查询',
      evidence: [], linked_test_case_ids: [],
    },
  })
  for (const value of ['风险说明', '父键缺失', '读取路径失效', '状态残留', '当前请求仍可能成功', '后续查询返回 404', '删除父键后查询']) {
    assert.match(draft, new RegExp(value))
  }
})

test('PANGEA client registers the workbench and task-oriented product pages', async () => {
  const source = await readFile(clientPath, 'utf8')
  assert.match(source, /测试工作台/)
  assert.match(source, /任务指标/)
  assert.match(source, /需要处理/)
  assert.match(source, /已有报告/)
  assert.match(source, /data-pangea-product-mode/)
  assert.match(source, /ctx\?\.pangea\?\.openPage\?\.\(\{ \.\.\.scope, sessionId \}, pageId\)/)
  assert.match(source, /Codetalks Skill 完整流程/)
  assert.match(source, /运行阶段/)
  assert.doesNotMatch(source, /Step 01–09 生命周期|\/ 9`/)
  assert.match(source, /核心规则 ACK/)
  assert.match(source, /独立 Judge/)
  assert.match(source, /分析任务/)
  assert.match(source, /React\.useState\(\{ type: initialScreen \}\)/)
  assert.match(source, /gridAutoFlow: 'column', gridAutoColumns: 'minmax\(72px, 1fr\)'/)
  assert.match(source, /\['flows', '业务流程'\]/)
  assert.match(source, /\['workflow', '运行过程'\]/)
  assert.doesNotMatch(source, /\['monitor', '监控'\]/)
  assert.doesNotMatch(source, /if \(screen\.type === 'monitor'\) body = renderMonitor/)
  assert.match(source, /风险/)
  assert.match(source, /用例/)
  assert.match(source, /证据/)
  assert.match(source, /复核/)
  assert.match(source, /业务流/)
  assert.match(source, /新建分析/)
  assert.doesNotMatch(source, /Action 生命周期/)
  assert.match(source, /后端与工作台不兼容/)
  assert.match(source, /stop: \(\) => stopCurrentRun\(true\)/, 'the overview delegates Run controls to the workflow workspace')
  assert.match(source, /启动错误/)
  assert.match(source, /Agent 尚未产生可显示的消息输出/)
  assert.match(source, /直接在“新建分析”选择 Agent 和模型/)
  assert.doesNotMatch(source, /const externalModelFields =/)
  assert.doesNotMatch(source, /模型未知.*effort.*不支持/)
  assert.match(source, /field\('PID'/)
  assert.match(source, /setSelectedRun\(task\.run_id \?\? null\)/)
  assert.match(source, /requestRunSelection/)
  assert.match(source, /intent === 'select-run'/)
  assert.match(source, /task-conversation-create/)
  assert.match(source, /task-conversation-activate/)
  assert.match(source, /registerProductSession/)
  assert.match(source, /分析发现与验证缺口/)
  assert.match(source, /本次执行/)
  assert.match(source, /用例尚未编号，不能选择/)
  assert.match(source, /filter\(hasText\)/)
  assert.match(source, /aria-label': backLabel/)
  assert.match(source, /数据状态/)
  assert.match(source, /数据读取异常/)
  assert.match(source, /renderIssueCard\('未解决事项'/)
  assert.doesNotMatch(source, /JSON\.stringify\(workflow\.unresolved/)
  assert.match(source, /空风险列表本身不代表读取失败/)
  assert.match(source, /不能把空列表解释为/)
  assert.match(source, /AbortController/)
  assert.match(source, /const ACTIVE_POLL_INTERVAL_MS = 2_000/)
  assert.match(source, /const IDLE_POLL_INTERVAL_MS = 45_000/)
  assert.match(source, /snapshotPollInterval\(value\)/)
  assert.match(source, /同步失败，继续显示上次结果/)
  assert.match(source, /finally \{[\s\S]*sequence === workbenchRequestRef\.current\.sequence\) setWorkbenchLoading\(false\)/)
  assert.match(source, /\['injection', 'home', 'tasks', 'create', 'environment', 'repository-import', 'report', 'run-record'\]\.includes\(screen\.type\).*header/)
  assert.doesNotMatch(source, /\$\{selectedTask\.title\} · \$\{selectedTask\.task_id\}/)
  // Product forms omit implementation IDs; raw review records may now label them.
  assert.doesNotMatch(source, /field\('任务编号'/)
  assert.doesNotMatch(source, /\}, task\.task_id\),/)
  assert.match(source, /刷新中…/)
  assert.match(source, /与助手讨论/)
  assert.match(source, /在讨论会话中继续/)
  assert.match(source, /打开完整文件/)
  assert.match(source, /源码片段/)
  assert.match(source, /检查这段源码/)
  assert.match(source, /选择风险证据源码/)
  assert.match(source, /选择待核对结论/)
  assert.match(source, /选择核对证据/)
  assert.match(source, /核对选中证据/)
  assert.match(source, /转成定向测试/)
  assert.match(source, /查看分析报告/)
  assert.doesNotMatch(source, /Current Run|Recent Runs|Refreshing/)

  let exported
  const sandbox = { URLSearchParams, console, fetch: async () => { throw new Error('fetch must not run during registration') }, setInterval, clearInterval }
  sandbox.window = {
    setInterval, clearInterval,
    __ModuleLoader__: {
      load(spec) {
        const require = name => {
          if (name === 'react') return fakeReact()
          throw new Error(`unexpected client require: ${name}`)
        }
        exported = spec.factory(require)
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  assert.deepEqual(Array.from(exported.inject), ['pangea', 'sessions', 'uiWorkspace'])
  const pages = []
  exported.apply({
    pangea: { registerPage(page) { pages.push(page); return () => {} } },
    effect(factory) { return factory() },
  })
  assert.equal(pages.length, 7)
  assert.deepEqual(pages.map(page => page.id), ['workbench', 'analysis', 'injection', 'execution', 'environments', 'knowledge', 'agent-runtime'])
  assert.deepEqual(pages.map(page => page.title()), ['工作台', 'PANGEA 分析', '代码打桩', '真机核验', '环境管理', '团队知识库', 'Agent Runtime'])
  assert.deepEqual(pages.map(page => page.order), [0, 10, 15, 20, 25, 26, 30])
  assert.equal(typeof pages[5].knowledgeSettings, 'function')
  assert.equal(pages[2].available(null, { cwd: '/workspace' }), true)
  assert.equal(pages[2].available(null, {}), false)
  assert.equal(pages[6].available(), false)
  assert.equal(pages[4].available(null, { cwd: '/workspace' }), true)
  assert.equal(pages[4].available(null, {}), false)
  assert.equal(pages[5].available(null, { cwd: '/workspace' }), true)
  assert.equal(pages[5].available(null, {}), false)
  assert.equal(pages[3].available(null, { cwd: '/workspace' }), true)
  assert.equal(pages[3].available(null, {}), false)
})

test('shows a health alert only for an actual reader warning', async () => {
  const source = await readFile(clientPath, 'utf8')
  assert.match(source, /const healthAlert = .*health\?\.status === 'warning'/s)
  assert.doesNotMatch(source, /const healthAlert = .*health\?\.trusted === false/s)
  assert.doesNotMatch(source, /health\?\.trusted === false/)
})

test('keeps concrete Run errors in the AI assistant instead of the overview', async () => {
  const source = await readFile(clientPath, 'utf8')
  assert.doesNotMatch(source, /renderIssueCard\('当前错误', current\.errors, 'error'\)/)
  assert.doesNotMatch(source, /renderIssueCard\('当前错误', \[\{ code: selectedTask\.launch_error_code/)
  const healthCard = source.slice(source.indexOf('function renderHealthCard'), source.indexOf('function renderMonitor'))
  assert.doesNotMatch(healthCard, /terminal_error|launch_error/)
})

test('keeps the analysis page active when selecting a Task opens its conversation', async () => {
  const source = await readFile(clientPath, 'utf8')
  const chooseTask = source.slice(source.indexOf('function chooseTask'), source.indexOf('function openTaskFromWorkbench'))
  assert.match(chooseTask, /ctx\.uiWorkspace\.openSession\(activeConversation\.session_id\)[\s\S]*openProductPage\('analysis', '分析任务', activeConversation\?\.session_id\)/)
  const workbenchTask = source.slice(source.indexOf('function openTaskFromWorkbench'), source.indexOf('async function startTask'))
  assert.match(workbenchTask, /openProductPage\('analysis', '分析任务', activeConversation\?\.session_id\)/)
  assert.match(source, /function openProductPage\(pageId, label, sessionId = scope\?\.sessionId\)/)
})

test('does not present a failed task as pending publication', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? fakeReact() : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })
  const failed = exported.deriveRunPresentation(
    { provider: 'pangea-nga', status: 'failed', execution_status: 'failed', run_id: 'run-1', terminal_error: 'ACP Agent 启动失败', can_resume: true },
    { run_id: 'run-1', publication: { state: 'pending' } },
    { status: 'pending' },
  )
  assert.equal(failed.failed, true)
  assert.equal(failed.executionLabel, '分析失败')
  assert.equal(failed.dataStateLabel, '尚待读取验证')
  assert.equal(failed.healthStatus, 'pending')
  assert.equal(failed.dataTone, 'neutral')
  assert.equal(failed.publicationLabel, '未发布（运行失败）')
  assert.equal(failed.countsAvailability, 'unpublished')
  assert.equal(failed.canResume, true)
  const running = exported.deriveRunPresentation(
    { status: 'running', execution_status: 'running', run_id: 'run-2' },
    { run_id: 'run-2', publication: { state: 'pending' } },
    { status: 'pending' },
  )
  assert.equal(running.dataStateLabel, '尚待读取验证')
  assert.equal(running.executionLabel, '分析中')
  assert.equal(running.isAnimating, true)
  assert.equal(running.canResume, false)
  const stopping = exported.deriveRunPresentation(
    { status: 'running', execution_status: 'stopping', run_id: 'run-1' },
    { run_id: 'run-1', publication: { state: 'pending' } },
    { status: 'pending' },
  )
  assert.equal(stopping.stopping, true)
  assert.equal(stopping.executionLabel, '正在停止')
  assert.equal(stopping.publicationLabel, '未发布（停止中）')
  assert.equal(stopping.isAnimating, false)
  assert.equal(stopping.canResume, false)

  const failedDraft = exported.deriveRunPresentation(
    { provider: 'pangea-nga', status: 'failed', execution_status: 'failed', run_id: 'run-draft', can_resume: false, resume_blocked_reason: '旧执行停止尚未确认' },
    { run_id: 'run-draft', publication: { state: 'draft' } },
    { status: 'ok' },
  )
  assert.equal(failedDraft.countsAvailability, 'draft')
  assert.equal(failedDraft.dataStateLabel, '数据可读取')
  assert.equal(failedDraft.executionLabel, '分析失败')
  assert.equal(failedDraft.qualityLabel, '未给出语义结论')
  assert.equal(failedDraft.canResume, false)
  assert.equal(failedDraft.resumeBlockedReason, '旧执行停止尚未确认')

  const unrelatedFailure = exported.deriveRunPresentation(
    { status: 'failed', execution_status: 'failed', run_id: 'run-05' },
    { run_id: 'run-06', publication: { state: 'pending' } },
    { status: 'pending' },
  )
  assert.equal(unrelatedFailure.identityMatched, false)
  assert.equal(unrelatedFailure.failed, false)
  assert.equal(unrelatedFailure.publicationLabel, 'pending')

  const needsAttention = exported.deriveRunPresentation(
    { status: 'needs_attention', execution_status: 'completed', run_id: 'run-attention' },
    { run_id: 'run-attention', lifecycle_status: 'attention_required', publication: { state: 'pending' } },
    { status: 'pending' },
  )
  assert.equal(needsAttention.failed, false)
  assert.equal(needsAttention.needsAttention, true)
  assert.equal(needsAttention.executionLabel, '需要处理')
  assert.equal(needsAttention.publicationLabel, '尚未发布（需要处理）')

  const userPaused = exported.deriveRunPresentation(
    { provider: 'pangea-nga', status: 'needs_attention', execution_status: 'paused', run_id: 'run-paused', can_resume: true },
    { run_id: 'run-paused', lifecycle_status: 'running', terminal: false, needs_user: true, publication: { state: 'draft' } },
    { status: 'pending' },
  )
  assert.equal(userPaused.failed, false)
  assert.equal(userPaused.needsAttention, true)
  assert.equal(userPaused.running, false)
  assert.equal(userPaused.isAnimating, false)
  assert.equal(userPaused.executionLabel, '需要处理')
  assert.equal(userPaused.publicationLabel, 'draft')
  assert.equal(userPaused.canResume, true)
})

test('partial publication keeps readable report collection counts available', async () => {
  const client = await loadClientExports()
  const task = { task_id: 'task-partial', run_id: 'run-partial', status: 'completed', execution_status: 'completed' }
  const current = { run_id: 'run-partial', lifecycle_status: 'complete', terminal: true,
    publication: { state: 'partial' }, partial_delivery: true }
  const presentation = client.deriveRunPresentation(task, current, {
    status: 'ok', collection_status: { business_flows: 'readable', risks: 'readable', test_cases: 'readable' },
  })
  assert.equal(presentation.countsAvailability, 'partial')
  assert.equal(presentation.healthStatus, 'ok')
})

test('report counts only unique cases with evidence from a current pushed build', async () => {
  const client = await loadClientExports()
  const cases = [
    { test_case_id: 'passed' }, { test_case_id: 'reproduced' }, { test_case_id: 'not-triggered' },
    { test_case_id: 'environment' }, { test_case_id: 'unrun' }, { test_case_id: 'historical' },
    { test_case_id: 'duplicate' }, { test_case_id: 'duplicate' }, {},
  ]
  const summaries = {
    passed: { build_id: 'build-1', verified: true, result: 'passed' },
    reproduced: { build_id: 'build-1', verified: true, result: 'failed' },
    'not-triggered': { build_id: 'build-1', verified: true, result: 'not_triggered' },
    environment: { build_id: 'build-1', verified: false, execution_status: 'infra_error' },
    unrun: { build_id: 'build-1', verified: false, result: 'not_run', execution_status: 'not_run', risk_verdict: 'unknown' },
    historical: { build_id: '', verified: false, result: 'passed', previous_verification: { build_id: 'old-build', verified: true } },
    duplicate: { build_id: 'build-1', verified: true, result: 'passed' },
  }
  const counts = client.reportCaseEvidence(cases, summaries)
  assert.deepEqual({ ...counts, categories: { ...counts.categories } }, {
    designCount: 9, evidenceCount: 3, gapCount: 7, uniqueCount: 6,
    categories: { passed: 1, reproduced: 1, notTriggered: 1, environmentError: 1, noResult: 1, needsVerification: 0, historicalOnly: 1 },
  })
  assert.equal(client.reportCaseEvidence([], {}).gapCount, 0, 'a readable zero-case run is exactly zero')
  assert.deepEqual({ ...client.reportCaseEvidence(cases, summaries, { casesReadable: false }) }, {
    designCount: null, evidenceCount: null, gapCount: null, categories: null, uniqueCount: null,
  })
  assert.equal(client.reportCaseEvidence(cases, null, { evidenceReadable: false }).evidenceCount, null)
})

test('presents the run-06 file snapshot as 2 of 9 running with 3 acknowledged rules', async () => {
  const exported = await loadClientExports()
  const workflow = {
    completed_steps: ['01', '02'], current_step: '03',
    core_rules_ack: {
      'path-fidelity': { ack_at: '2026-09-07T03:22:02Z' },
      'evidence-consumption': { ack_at: '2026-09-07T03:22:03Z' },
      'narrative-first': { ack_at: '2026-09-07T03:22:03Z' },
    },
  }
  const current = {
    run_id: 'run-06', data_root: 'C:\\work\\pangea-data', lifecycle_status: 'running', phase: 'STEP_03', terminal: false,
    publication: { state: 'pending', revision: 0 }, workflow, state_read: { status: 'ok', updated_at: '2026-09-07T03:38:18Z' },
  }
  const task = { task_id: 'task-06', run_id: 'run-06', data_root: 'c:/work/pangea-data', status: 'running', execution_status: 'running' }
  assert.equal(exported.snapshotMatchesSelection({ data_root: current.data_root, current }, { runId: 'run-06', dataRoot: task.data_root, task }), true)
  assert.deepEqual({ ...exported.workflowAckPresentation(workflow, 'ok') }, { completed: 3, total: 3, label: '3 / 3' })
  const presentation = exported.deriveRunPresentation(task, current, { status: 'pending' })
  assert.equal(presentation.failed, false)
  assert.equal(presentation.running, true)
  assert.equal(presentation.publicationLabel, '阶段结果待发布')
})

test('renders the backend Run verdict without reapplying an older failed Task', async () => {
  const client = await loadClientExports()
  const task = {
    task_id: 'task-06', run_id: 'run-06', data_root: '/workspace/pangea-data', attempt_id: 'attempt-06',
    status: 'failed', execution_status: 'interrupted', can_resume: true,
    terminal_error: 'old connection failure',
    attempts: [{ attempt_id: 'attempt-06', ended_at: Date.parse('2026-09-07T03:22:11Z') }],
  }
  const snapshot = { current: {
    run_id: 'run-06', data_root: task.data_root, lifecycle_status: 'running', phase: 'STEP_03', terminal: false,
    state_read: { updated_at: '2026-09-07T03:38:18Z' }, publication: { state: 'pending', revision: 0 }, errors: [],
  } }
  const active = client.deriveRunPresentation(task, applyTaskExecutionState(snapshot, task).current, { status: 'pending' })
  assert.equal(active.failed, false)
  assert.equal(active.running, true)
  assert.equal(active.canResume, false)
  assert.equal(active.publicationLabel, '阶段结果待发布')
  assert.equal(task.terminal_error, 'old connection failure')

  const stale = { current: { ...snapshot.current, state_read: { updated_at: '2026-09-07T03:20:00Z' } } }
  const failed = client.deriveRunPresentation(task, applyTaskExecutionState(stale, task).current, { status: 'pending' })
  assert.equal(failed.failed, true)
  assert.equal(failed.publicationLabel, '未发布（运行失败）')
  const complete = client.deriveRunPresentation(task, { ...snapshot.current, lifecycle_status: 'complete', terminal: true }, { status: 'ok' })
  assert.equal(complete.failed, false)
  assert.equal(complete.executionLabel, '已完成')
  assert.equal(complete.canResume, false)
})

test('overview does not show another Task or an old attempt error while its Run is loading', async () => {
  for (const [selectedTaskId, eventAttempt, shouldShow] of [
    ['task-05', 'attempt-05', false],
    ['task-06', 'attempt-05', false],
    ['task-06', 'attempt-06', true],
  ]) {
    const task = { task_id: 'task-06', run_id: 'run-06', attempt_id: 'attempt-06', status: 'running', execution_status: 'running', title: 'ACTIVE RUN 06' }
    const states = {
      0: undefined,
      1: { tasks: { items: [task] }, selected_task_id: selectedTaskId, compatibility: { compatible: true },
        launch_log: { events: [{ task_id: selectedTaskId, attempt_id: eventAttempt, status: 'error', stage: 'acp_job_settled', error: 'fixture spawn EINVAL', error_summary: 'fixture request rejected', tool_calls: 0, exit_code: 0, process_exited: true }] } },
      4: task.run_id, 5: task.task_id, 16: { type: 'overview' },
    }
    let stateIndex = 0
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const index = stateIndex++
      return [Object.hasOwn(states, index) ? states[index] : initial, () => {}]
    } })
    const pages = []
    const ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const strings = []
    const walk = node => {
      if (typeof node === 'string') strings.push(node)
      else if (Array.isArray(node)) node.forEach(walk)
      else if (node?.children) node.children.forEach(walk)
    }
    walk(panel.type(panel.props))
    assert.ok(strings.includes(task.title))
    assert.equal(strings.includes('fixture spawn EINVAL'), shouldShow)
    assert.equal(strings.join('\n').includes('错误摘要: fixture request rejected'), shouldShow)
    assert.equal(strings.join('\n').includes('工具事件: 0'), shouldShow)
    assert.equal(strings.join('\n').includes('退出码: 0'), shouldShow)
  }
})

test('keeps a previous failed attempt visible while a resumed attempt is running', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? fakeReact() : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  const failures = exported.previousAttemptFailures({
    attempt_id: 'attempt-2',
    attempts: [
      { attempt_id: 'attempt-1', execution_status: 'failed', terminal_error: 'STEP_09 未形成正式交付', ended_at: 200 },
      { attempt_id: 'attempt-2', execution_status: 'running', terminal_error: null, started_at: 300 },
    ],
  })
  assert.equal(failures.length, 1)
  assert.equal(failures[0].attempt_id, 'attempt-1')
  assert.equal(failures[0].terminal_error, 'STEP_09 未形成正式交付')
  assert.match(source, /上一次尝试失败/)
})

test('launch diagnostics explain planning, ACP and host timing without treating first events as first tokens', async () => {
  const task = { task_id: 'timing-task', run_id: 'timing-run', attempt_id: 'timing-attempt', status: 'running', execution_status: 'running' }
  const events = [
    { stage: 'source_first_soft_budget', budget_ms: 120000, duration_ms: 120001, message: '规划继续执行' },
    { stage: 'source_first_acp_request', request_id: 'request-1', first_event_ms: 0, first_token_ms: null, idle_duration_ms: 2000 },
    { stage: 'source_first_host_call', queue_duration_ms: 0, duration_ms: 30 },
  ].map(event => ({ ...event, task_id: task.task_id, attempt_id: task.attempt_id, status: 'info' }))
  const states = { 1: { tasks: { items: [task] }, selected_task_id: task.task_id, launch_log: { events } },
    4: task.run_id, 5: task.task_id, 16: { type: 'overview' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    return [Object.hasOwn(states, key) ? states[key] : initial, () => {}]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const page = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const text = descendants(page.type(page.props)).flatMap(node => node.children.filter(child => typeof child === 'string')).join('\n')
  for (const label of ['规划耗时提醒', 'ACP 请求窗口', '宿主 CLI 阶段', '请求编号: request-1',
    '提醒预算(ms): 120000', '无新事件时长(ms): 2000', '排队耗时(ms): 0', '首个事件(ms): 0', '首 token(ms): 未记录（ACP 内部不可见）']) assert.ok(text.includes(label), label)
  assert.doesNotMatch(text, /source_first_(soft_budget|acp_request|host_call)/)
  assert.doesNotMatch(text, /首 token\(ms\): 0/)
})

test('returns from a run detail to its selected Run overview', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? fakeReact() : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })
  assert.equal(exported.analysisBackTarget('workflow', {
    pageMode: 'analysis', selectedTaskId: 'task-1', hasHistory: false, initialScreen: 'tasks',
  }), 'overview')
  assert.equal(exported.analysisBackTarget('workflow', {
    pageMode: 'analysis', selectedTaskId: undefined, hasHistory: false, initialScreen: 'tasks',
  }), 'tasks')
})

test('new analysis offers only branch, risk and coverage even when the engine supports legacy module analysis', async () => {
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'], source_first: {
    version: 'source-first-v1', analysis_options_by_profile: { 'behavior-test-v2': {
      scenarios: ['module-analysis', 'branch-analysis', 'risk-analysis', 'coverage-analysis'], modes: ['depth'],
    } },
  } }, acp_providers: [] }, 16: { type: 'create', createStep: 1 } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    return [Object.hasOwn(states, key) ? states[key] : initial, () => {}]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const scenes = descendants(panel.type(panel.props)).filter(node => node.props['data-scenario'])
  assert.deepEqual(scenes.map(node => node.props['data-scenario']), ['branch-analysis', 'risk-analysis', 'coverage-analysis'])
  assert.equal(scenes.find(node => node.props['aria-pressed']).props['data-scenario'], 'branch-analysis')
  assert.ok(scenes.every(node => !node.props.disabled))
})

test('builds analysis requests with explicit scenario and fixed compatibility mode', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? fakeReact() : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  assert.deepEqual(JSON.parse(JSON.stringify(exported.buildAnalysisRequest({
    repository: 'open-iscsi', target: '认证恢复', source_scope_text: 'src/auth\n src/session', asset_ids: ['asset-1'],
    scenario: 'root-cause', mode: 'speed', provider_id: 'pangea-opencode', model_route_key: 'ignored', agent_model: 'native/selected',
  }))), {
    request_version: '2.0', repository: 'open-iscsi', target: '认证恢复',
    source_scope: ['src/auth', 'src/session'], asset_ids: ['asset-1'], source_investigation_policy: 'repository-local-v1',
    scenario: 'root-cause', mode: 'depth', provider_id: 'pangea-opencode', model_route: null, agent_model: 'native/selected',
  })
  assert.equal(exported.buildAnalysisRequest({ source_scope_text: '.', asset_ids: [] }).scenario, 'branch-analysis')
  assert.equal(exported.buildAnalysisRequest({ source_scope_text: '.', asset_ids: [] }).mode, 'depth')
})

test('continues background reconciliation while the window is unfocused', async () => {
  const source = await readFile(clientPath, 'utf8')
  assert.doesNotMatch(source, /document\.hasFocus\(\)/)
  assert.match(source, /WORKBENCH_BACKGROUND_POLL_INTERVAL_MS/)
  assert.match(source, /const poll = async \(\) => \{[\s\S]*await loadWorkbench\(\{ background: true \}\)[\s\S]*window\.setTimeout\(poll,/)
  assert.doesNotMatch(source, /void loadWorkbench\(\{ background: true \}\)[\s\S]*window\.setTimeout\(poll,/)
})

test('keeps Run lifecycle details in the workflow tab instead of repeating them in overview', async () => {
  const source = await readFile(clientPath, 'utf8')
  const overview = source.slice(source.indexOf('function renderOverview()'), source.indexOf('function renderReport()'))
  const workflow = source.slice(source.indexOf('function renderWorkflow()'), source.indexOf('function renderFlows()'))

  assert.doesNotMatch(overview, /'当前任务'/)
  assert.doesNotMatch(overview, /'分析进度'/)
  assert.doesNotMatch(overview, /field\('质量结论'/)
  assert.doesNotMatch(overview, /field\('独立复核'/)
  assert.doesNotMatch(overview, /'运行记录'/, 'Run history stays in the task list instead of being repeated in the overview')
  assert.match(workflow, /'Codetalks Skill 完整流程'/)
  assert.match(workflow, /field\('当前步骤'/)
  assert.match(workflow, /field\('运行状态'/)
})

test('workbench API lists runs and starts or stops through explicit actions', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? fakeReact() : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })
  const calls = []
  const fetcher = async (url, options = {}) => {
    calls.push({ url, options })
    return { ok: true, status: 200, async json() { return { status: 'ok' } } }
  }

  await exported.requestWorkbench({ cwd: '/tmp/workspace', cursor: 20, limit: 10, fetcher })
  await exported.requestWorkbenchAction({ cwd: '/tmp/workspace', action: 'stop', payload: { run_id: 'run-1' }, fetcher })
  await exported.requestAssetCatalog({ cwd: '/tmp/workspace', repositoryId: 'repo-one', fetcher })
  await exported.testAcpSettings(fetcher)

  const listUrl = new URL(calls[0].url, 'http://localhost')
  assert.equal(listUrl.searchParams.get('cursor'), '20')
  assert.equal(listUrl.searchParams.get('limit'), '10')
  assert.equal(calls[1].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[1].options.body), { action: 'stop', run_id: 'run-1' })
  const assetsUrl = new URL(calls[2].url, 'http://localhost')
  assert.equal(assetsUrl.searchParams.get('repository_id'), 'repo-one')
  assert.equal(calls[3].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[3].options.body), { action: 'test' })
})

test('asset picker defaults to all usable assets and sends explicit search and pagination', async () => {
  const client = await loadClientExports()
  const urls = []
  const controller = new AbortController()
  const fetcher = async (url, options) => {
    urls.push(new URL(url, 'http://localhost'))
    assert.equal(options.signal, controller.signal)
    return { ok: true, async json() { return { status: 'ok', assets: [{ asset_id: 'shared', repository_ids: [] }] } } }
  }
  const shared = await client.requestAssetCatalog({ cwd: '/workspace', signal: controller.signal, fetcher })
  assert.equal(shared.assets[0].asset_id, 'shared')
  assert.equal(urls[0].searchParams.has('repository_id'), false)
  assert.equal(urls[0].searchParams.get('status'), 'available')
  await client.requestAssetCatalog({ cwd: '/workspace', page: 2, query: 'TLS', type: 'design', repositoryId: 'repo-one', signal: controller.signal, fetcher })
  assert.equal(urls[1].searchParams.get('page'), '2')
  assert.equal(urls[1].searchParams.get('page_size'), '20')
  assert.equal(urls[1].searchParams.get('q'), 'TLS')
  assert.equal(urls[1].searchParams.get('type'), 'design')
  assert.equal(urls[1].searchParams.get('repository_id'), 'repo-one')
})

test('selected asset details are resolved by ID from the authoritative catalog endpoint', async () => {
  const client = await loadClientExports()
  const urls = []
  const controller = new AbortController()
  const asset = { asset_id: 'asset-requirement', title: 'CPU 采样需求', asset_type: 'requirement', revision: 3, input_revision: 'r3' }
  const detail = await client.requestAssetDetail({ cwd: '/workspace', assetId: asset.asset_id, signal: controller.signal,
    fetcher: async (url, options) => {
      urls.push(new URL(url, 'http://localhost'))
      assert.equal(options.cache, 'no-store')
      assert.equal(options.signal, controller.signal)
      return { ok: true, async json() { return { status: 'ok', asset } } }
    },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(detail)), asset)
  assert.equal(urls[0].pathname, '/api/pangea-asset-catalog/state')
  assert.equal(urls[0].searchParams.get('cwd'), '/workspace')
  assert.equal(urls[0].searchParams.get('asset_id'), asset.asset_id)
  assert.equal(urls[0].searchParams.has('page'), false)
})

test('client builds focused discussion drafts, appends them to the active DSH composer, and resolves evidence paths', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console, fetch: async () => { throw new Error('default fetch must not run') }, setTimeout, clearTimeout }
  sandbox.window = {
    setTimeout,
    clearTimeout,
    __ModuleLoader__: {
      load(spec) {
        exported = spec.factory(name => {
          if (name === 'react') return fakeReact()
          throw new Error(`unexpected client require: ${name}`)
        })
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  const draft = exported.buildDiscussionDraft({
    kind: 'risk',
    runId: 'run-17',
    intent: 'evidence',
    item: {
      risk_id: 'R-017', title: '认证状态残留', severity: 'High', trigger: '重连', system_result: '旧状态被复用',
      external_observation: '日志出现旧会话', exclusion_condition: '正常退出不触发',
      upstream_semantics: { conclusion: 'risk_remains' },
      evidence: [
        { location: 'src/auth.c:88-91', observation: '失败路径未清理' },
        { location: 'src/session.c:12-30', observation: '另一条证据' },
      ],
      linked_test_case_ids: ['TC-023'],
    },
    testCases: [{ test_case_id: 'TC-023', title: '认证中断后重连' }],
    sourceSnippet: {
      file_path: '/tmp/src/auth.c', location: 'src/auth.c:88-91', visible_start: 87, visible_end: 89,
      lines: [{ number: 87, text: 'before' }, { number: 88, text: 'if (failed) return;' }, { number: 89, text: 'after' }],
    },
  })
  assert.match(draft, /只基于下方“选中源码片段”/)
  assert.match(draft, /不要调用工具/)
  assert.match(draft, /Run：run-17/)
  assert.match(draft, /对象：风险 R-017/)
  assert.match(draft, /待核对结论：旧状态被复用/)
  assert.match(draft, /选中源码片段：\/tmp\/src\/auth\.c:87-89/)
  assert.match(draft, /88 \| if \(failed\) return;/)
  assert.doesNotMatch(draft, /src\/session\.c:12-30|另一条证据/)
  assert.doesNotMatch(draft, /直接证据|关联测试用例|TC-023/)
  assert.doesNotMatch(draft, /重连|日志出现旧会话|正常退出不触发|risk_remains/)
  assert.doesNotMatch(draft, /final-state\.json|progress\.json/)

  assert.deepEqual(Array.from(exported.splitRiskClaims('注销超时；连接保持活动。新连接失败')), ['注销超时；', '连接保持活动。', '新连接失败'])
  assert.deepEqual(Array.from(exported.splitRiskClaims('NOP 因 !full_feature 直接返回；连接保持活动。')), ['NOP 因 !full_feature 直接返回；', '连接保持活动。'])

  const multiEvidenceDraft = exported.buildDiscussionDraft({
    kind: 'risk', runId: 'run-17', intent: 'evidence', selectedClaim: '连接保持活动。',
    item: {
      risk_id: 'R-017', title: '认证状态残留', system_result: '注销超时；连接保持活动。新连接失败',
      trigger: '重连', external_observation: '日志出现旧会话',
      evidence: [{ location: 'a.c:1-2' }, { location: 'b.c:3-4' }, { location: 'c.c:5-6' }],
    },
    sourceSnippets: [
      { file_path: '/tmp/a.c', visible_start: 1, visible_end: 2, lines: [{ number: 1, text: 'a();' }] },
      { file_path: '/tmp/b.c', visible_start: 3, visible_end: 4, lines: [{ number: 3, text: 'b();' }] },
    ],
  })
  assert.match(multiEvidenceDraft, /待核对结论：连接保持活动。/)
  assert.match(multiEvidenceDraft, /选中源码片段 1\/2：\/tmp\/a\.c:1-2/)
  assert.match(multiEvidenceDraft, /选中源码片段 2\/2：\/tmp\/b\.c:3-4/)
  assert.doesNotMatch(multiEvidenceDraft, /重连|日志出现旧会话|c\.c/)

  const targetedTestDraft = exported.buildDiscussionDraft({
    kind: 'risk', runId: 'run-17', intent: 'targeted-executable', selectedClaim: '连接保持活动。',
    item: {
      risk_id: 'R-017', title: '认证状态残留', system_result: '注销超时；连接保持活动。新连接失败',
      trigger: '登录后中断', external_observation: '连接列表持续可见',
      evidence: [{ location: 'a.c:1-2' }, { location: 'b.c:3-4' }],
    },
    sourceSnippets: [{ file_path: '/tmp/b.c', visible_start: 3, visible_end: 4, lines: [{ number: 3, text: 'b();' }] }],
  })
  assert.match(targetedTestDraft, /待测试结论：连接保持活动。/)
  assert.match(targetedTestDraft, /触发条件：登录后中断/)
  assert.match(targetedTestDraft, /外部观察：连接列表持续可见/)
  assert.match(targetedTestDraft, /选中源码片段：\/tmp\/b\.c:3-4/)
  assert.match(targetedTestDraft, /只生成这一个结论对应的单个测试/)
  assert.match(targetedTestDraft, /不得增加可选扩展、其他风险后果或第二个测试/)
  assert.doesNotMatch(targetedTestDraft, /注销超时|新连接失败|a\.c/)

  const reviewDraft = exported.buildDiscussionDraft({
    kind: 'risk', runId: 'run-17', intent: 'review',
    item: {
      risk_id: 'R-017', title: '认证状态残留', system_result: '旧状态被复用',
      evidence: [{ location: 'src/auth.c:88-91', observation: '失败路径未清理' }],
      linked_test_case_ids: ['TC-023'],
    },
    testCases: [{ test_case_id: 'TC-023', title: '认证中断后重连' }],
  })
  assert.match(reviewDraft, /直接证据：/)
  assert.match(reviewDraft, /src\/auth\.c:88-91 — 失败路径未清理/)
  assert.match(reviewDraft, /TC-023 认证中断后重连/)

  let currentDraft = '我原来的问题'
  const input = { state: { getSnapshot: () => ({ draft: currentDraft }) }, setDraft(value) { currentDraft = value } }
  const actx = { id: 'session-context' }
  const ctx = {
    sessions: { scope: id => id === 'session-1' ? actx : undefined },
    get: name => name === 'conversation' ? { input: { for: value => value === actx ? input : undefined } } : undefined,
  }
  assert.equal(exported.appendConversationDraft(ctx, { sessionId: 'session-1' }, draft), true)
  assert.match(currentDraft, /^我原来的问题\n\n/)
  assert.match(currentDraft, /对象：风险 R-017/)
  assert.equal(exported.appendConversationDraft(ctx, { sessionId: 'missing' }, draft), false)

  assert.equal(exported.filePathFromLocation('src/auth.c:88-91'), 'src/auth.c')
  assert.equal(exported.filePathFromLocation('docs/spec.md#L12-L16'), 'docs/spec.md')
  assert.equal(exported.filePathFromLocation('https://example.com/spec#L12'), undefined)
  assert.equal(exported.absoluteWorkspacePath('/Volumes/Media/pangea-agent', 'src/auth.c'), '/Volumes/Media/pangea-agent/src/auth.c')
  assert.equal(exported.absoluteWorkspacePath('/Volumes/Media/pangea-agent', '/tmp/report.html'), '/tmp/report.html')
  assert.equal(exported.evidenceFilePath('spdk-full:lib/iscsi/conn.c:121-240', '/Volumes/Media/pangea-agent', '/Volumes/Media/pangea-agent/pangea-data'), '/Volumes/Media/pangea-agent/pangea-data/repositories/spdk-full/lib/iscsi/conn.c')
  assert.equal(exported.evidenceFilePath('src/auth.c:88-91', '/Volumes/Media/pangea-agent', '/Volumes/Media/pangea-agent/pangea-data'), '/Volumes/Media/pangea-agent/src/auth.c')
  assert.equal(exported.evidenceIdentity({ chunk_id: 'e-1', location: 'src/auth.c:88-91', observation: '状态未清理' }), 'e-1\u0000src/auth.c:88-91\u0000状态未清理')
  assert.equal(exported.evidenceTabLabel({ location: 'spdk-full:lib/iscsi/conn.c:121-240' }, 0), '1 · conn.c:121–240')
  assert.equal(exported.evidenceTabLabel({ location: 'docs/spec.md#L12-L16' }, 1), '2 · spec.md:12–16')
  assert.equal(exported.runLabel({ run_id: 'analysis-20260905-01', target: 'DHCP 模块' }), 'DHCP 模块')
  assert.equal(exported.runLabel({ run_id: 'analysis-20260905-01' }), '分析任务', 'a run identifier is metadata, not an authored task name')
})

test('discussion drafts append through the current DSH binding without flattening file references or quotes', async () => {
  const { appendConversationDraft } = await loadClientExports()
  const scope = { sessionId: 'discussion-1' }
  const binding = { sessionId: scope.sessionId }
  const draft = { text: 'src/auth.c\n> 原始证据', references: ['src/auth.c'], quotes: ['原始证据'] }
  let legacyWrites = 0, calls = 0, result = 'applied'
  const input = {
    requestDraftInitialization(target, options) {
      calls++
      assert.equal(target, binding)
      assert.equal(options.prompt, '核对风险 R-017')
      assert.equal(options.whenDraftExists, 'append')
      if (result === 'applied') draft.text += '\n' + options.prompt
      return result
    },
    for: () => ({
      state: { getSnapshot: () => ({ draft: draft.text }) },
      setDraft(text) {
        legacyWrites++
        Object.assign(draft, { text, references: [], quotes: [] })
      },
    }),
  }
  const ctx = {
    sessions: { binding: id => id === binding.sessionId ? binding : undefined, scope: () => ({}) },
    get: name => name === 'conversation' ? { input } : undefined,
  }
  assert.equal(appendConversationDraft(ctx, scope, '核对风险 R-017'), true)
  for (result of ['blocked', 'preserved']) {
    assert.equal(appendConversationDraft(ctx, scope, '核对风险 R-017'), false)
  }
  assert.equal(appendConversationDraft(ctx, { sessionId: 'released' }, '核对风险 R-017'), false)
  assert.equal(appendConversationDraft(ctx, scope, '   '), false)
  assert.equal(calls, 3)
  assert.equal(legacyWrites, 0)
  assert.deepEqual(draft, {
    text: 'src/auth.c\n> 原始证据\n核对风险 R-017', references: ['src/auth.c'], quotes: ['原始证据'],
  })
})

test('risk and test case pages use result-focused copy and only show recorded metadata', async () => {
  const source = await readFile(clientPath, 'utf8')
  assert.doesNotMatch(source, /行动清单|风险需要判断|这里不自动改写结论|选择只影响本次执行|不修改分析产物/)
  assert.match(source, /需要关注的实现风险/)
  assert.match(source, /结论与影响/)
  assert.match(source, /直接源码依据/)
  assert.doesNotMatch(source, /严重度来自 SFMEA/)
  assert.match(source, /测试用例/)
  assert.doesNotMatch(source, /从分析发现到可验证步骤/)
  assert.match(source, /操作步骤与逐步预期/)
  assert.doesNotMatch(source, /置信度.*\?\? '—'/)
  assert.doesNotMatch(source, /TRANSLATION\[risk\.translation_status\].*未标注/)
  assert.doesNotMatch(source, /RISK_STATUS\[risk\.status\].*未标注/)
  assert.match(source, /text\(leadConclusion, '风险说明未提供，请核对分析原文。'\)/)
  assert.match(source, /hasText\(risk\.blackbox_proof\)/)
})

test('selects a writable discussion conversation instead of the read-only analysis session', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console }
  sandbox.window = { __ModuleLoader__: { load(spec) { exported = spec.factory(name => name === 'react' ? fakeReact() : {}) } } }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  const task = {
    active_conversation_id: 'analysis',
    conversations: [
      { conversation_id: 'analysis', kind: 'analysis', session_id: 'session-analysis' },
      { conversation_id: 'discussion', kind: 'assistant', session_id: 'session-discussion' },
    ],
  }
  assert.equal(exported.writableConversation(task).session_id, 'session-discussion')
  task.active_conversation_id = 'discussion'
  assert.equal(exported.writableConversation(task).session_id, 'session-discussion')
  assert.equal(exported.writableConversation({ conversations: task.conversations.slice(0, 1) }), null)
  assert.match(source, /task-conversation-create/)
  assert.match(source, /task-conversation-activate/)
  assert.match(source, /在讨论会话中继续/)
})

test('client source request encodes the evidence location and returns a line-aware snippet', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console, fetch: async () => { throw new Error('default fetch must not run') }, setTimeout, clearTimeout }
  sandbox.window = {
    setTimeout,
    clearTimeout,
    __ModuleLoader__: {
      load(spec) {
        exported = spec.factory(name => {
          if (name === 'react') return fakeReact()
          throw new Error(`unexpected client require: ${name}`)
        })
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  const calls = []
  const result = await exported.requestSourceSnippet({
    cwd: '/Volumes/Media/pangea-agent',
    dataRoot: '/Volumes/Media/pangea-agent/pangea-data',
    location: 'spdk-full:lib/iscsi/conn.c:121-124',
    async fetcher(url, options) {
      calls.push({ url, options })
      return { ok: true, status: 200, async json() { return { status: 'ok', target_start: 121, target_end: 124, lines: [] } } }
    },
  })
  assert.equal(result.target_start, 121)
  assert.match(calls[0].url, /^\/api\/pangea-companion\/source\?/)
  assert.match(calls[0].url, /location=spdk-full%3Alib%2Fiscsi%2Fconn\.c%3A121-124/)
  assert.equal(calls[0].options.cache, 'no-store')
})

test('source preview rejects successful envelopes that do not contain valid source lines', async () => {
  const client = await loadClientExports()
  for (const body of [{ status: 'ok', assets: [], items: [] }, { status: 'ok', lines: null }, { status: 'ok', lines: [null] }, { status: 'ok', lines: [{ number: 1, text: {} }] }]) {
    await assert.rejects(client.requestSourceSnippet({ cwd: '/workspace', dataRoot: '/isolated', location: 'repo:test.c:1',
      fetcher: async () => ({ ok: true, status: 200, json: async () => body }) }), /源码响应.*逐行内容/)
  }
  const line = { number: 1, text: 'return 0;', target: true }
  const valid = await client.requestSourceSnippet({ cwd: '/workspace', dataRoot: '/isolated', location: 'repo:test.c:1',
    fetcher: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', lines: [line] }) }) })
  assert.equal(valid.lines[0], line)
})

test('risk detail keeps its result and case navigation when source preview returns a malformed success', async () => {
  const { uiWorkbenchFixture } = await import('./fixtures/ui-workbench.mjs')
  const { run, task } = uiWorkbenchFixture('/isolated', 'complete', 2)
  const states = { 0: { current: run, data_root: '/isolated' }, 1: { tasks: { items: [task] } }, 4: run.run_id, 5: task.task_id, 16: { type: 'risk', id: 'risk-cleanup' } }
  const effects = []
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    if (!Object.hasOwn(states, key)) states[key] = typeof initial === 'function' ? initial() : initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  }, useEffect(effect) { if (String(effect).includes('requestSourceSnippet') && String(effect).includes('setSourcePreview')) effects.push(effect) } }, async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok', assets: [], items: [] }) }))
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => {
    index = 0
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    return descendants(panel.type(panel.props))
  }
  render()
  assert.equal(effects.length, 1)
  const cleanup = effects[0]()
  await new Promise(resolve => setImmediate(resolve))
  const nodes = render()
  assert.ok(nodes.some(node => node.type === 'h2' && node.children.includes(run.details.risks[0].title)))
  assert.ok(nodes.some(node => node.props.role === 'alert' && /源码暂不可读.*逐行内容/.test(metricsText(node))))
  nodes.find(node => node.type === 'button' && metricsText(node).startsWith('TC-001')).props.onClick()
  assert.equal(states[16].type, 'case')
  assert.equal(states[16].id, run.details.test_cases[0].test_case_id)
  cleanup()
})

test('case source preview sends the canonical location while retaining the annotated reference', async () => {
  const { sourceFirstProjection } = await import('../src/source-first-projection.js')
  const reference = 'spdk-full:lib/nvme/nvme_auth.c:1084-1225 (nvme_fabric_qpair_authenticate_poll)'
  const details = sourceFirstProjection([{ stage: 'unit_analysis', task: { unit_id: 'u' }, records: [
    { record_id: 'c', kind: 'test_case', body: { title: 'NVMe authentication', source_evidence: [reference] } },
  ] }])
  const states = { 0: { current: { run_id: 'run', details }, data_root: '/isolated' }, 4: 'run', 16: { type: 'case', id: 'u/c' } }
  const effects = [], requests = []
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    if (!Object.hasOwn(states, key)) states[key] = typeof initial === 'function' ? initial() : initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  }, useEffect(effect) { if (String(effect).includes('requestSourceSnippet') && String(effect).includes('setSourcePreview')) effects.push(effect) } }, async url => {
    requests.push(url)
    return { ok: true, status: 200, json: async () => ({ status: 'ok', lines: [{ number: 1084, text: 'auth_poll();', target: true }] }) }
  })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  let nodes = render()
  const cleanup = effects[0]()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(new URL(requests[0], 'http://localhost').searchParams.get('location'), 'spdk-full:lib/nvme/nvme_auth.c:1084-1225')
  nodes.find(node => node.type === 'button' && metricsText(node) === '关联代码 · 1 处 ↗').props.onClick()
  nodes = render()
  const source = nodes.find(node => node.props.role === 'dialog' && node.props['aria-label'] === '源码依据')
  assert.match(metricsText(source), /nvme_fabric_qpair_authenticate_poll/)
  assert.match(metricsText(source), /auth_poll\(\);/)
  cleanup()
})

test('client export request returns a downloadable CSV response and filename', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console, fetch: async () => { throw new Error('default fetch must not run') }, setTimeout, clearTimeout }
  sandbox.window = {
    setTimeout,
    clearTimeout,
    __ModuleLoader__: {
      load(spec) {
        exported = spec.factory(name => {
          if (name === 'react') return fakeReact()
          throw new Error(`unexpected client require: ${name}`)
        })
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  const blob = { marker: 'csv' }
  const result = await exported.requestRunExport({
    cwd: '/tmp/pangea', dataRoot: '/tmp/pangea/pangea-data', runId: 'run-1',
    async fetcher(url, options) {
      assert.match(url, /^\/api\/pangea-companion\/export\?/)
      assert.match(url, /format=csv/)
      assert.equal(options.cache, 'no-store')
      return {
        ok: true, status: 200, async blob() { return blob },
        headers: { get(name) { return name === 'content-disposition' ? 'attachment; filename="pangea-run-1-test-cases.csv"' : null } },
      }
    },
  })
  assert.equal(result.blob, blob)
  assert.equal(result.filename, 'pangea-run-1-test-cases.csv')
})

test('only offline reports request the portable path policy, with a full-fidelity opt-out', async () => {
  const client = await loadClientExports()
  const requests = []
  const fetcher = async url => {
    requests.push(new URL(url, 'http://localhost').searchParams)
    return { ok: true, blob: async () => ({}) }
  }
  const request = { fetcher, cwd: '/project', dataRoot: '/data', runId: 'run', format: 'report-bundle' }
  await client.requestRunExport(request)
  await client.requestRunExport({ ...request, portablePaths: true })
  await client.requestRunExport({ ...request, portablePaths: true, format: 'csv' })
  assert.deepEqual(requests.map(query => query.get('portable_paths')), [null, '1', null])
})

test('client state request encodes workspace and run, passes cancellation, and returns only ok snapshots', async () => {
  const source = await readFile(clientPath, 'utf8')
  let exported
  const sandbox = { URLSearchParams, console, fetch: async () => { throw new Error('default fetch must not run') }, setTimeout, clearTimeout }
  sandbox.window = {
    setTimeout,
    clearTimeout,
    __ModuleLoader__: {
      load(spec) {
        exported = spec.factory(name => {
          if (name === 'react') return fakeReact()
          throw new Error(`unexpected client require: ${name}`)
        })
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: clientPath })

  const calls = []
  const signal = { marker: 'cancel-signal' }
  const result = await exported.requestSnapshot({
    cwd: '/Volumes/Media/pangea agent',
    dataRoot: '/Volumes/Media/pangea agent/pangea-data',
    runId: 'run 01',
    sessionId: 'session 17',
    signal,
    async fetcher(url, options) {
      calls.push({ url, options })
      return { ok: true, status: 200, async json() { return { status: 'ok', current: { run_id: 'run 01' } } } }
    },
  })

  assert.equal(result.current.run_id, 'run 01')
  assert.match(calls[0].url, /^\/api\/pangea-companion\/state\?/)
  assert.match(calls[0].url, /cwd=%2FVolumes%2FMedia%2Fpangea\+agent/)
  assert.match(calls[0].url, /data_root=%2FVolumes%2FMedia%2Fpangea\+agent%2Fpangea-data/)
  assert.match(calls[0].url, /run_id=run\+01/)
  assert.match(calls[0].url, /session_id=session\+17/)
  assert.equal(calls[0].options.cache, 'no-store')
  assert.equal(calls[0].options.signal, signal)

  await exported.requestSnapshot({
    cwd: '/tmp/pangea',
    runId: null,
    async fetcher(url) {
      assert.match(url, /run_id=/)
      return { ok: true, status: 200, async json() { return { status: 'ok', current: null } } }
    },
  })

  await assert.rejects(() => exported.requestSnapshot({
    cwd: '/tmp/pangea',
    async fetcher() { return { ok: false, status: 404, async json() { return { status: 'error', error: 'not-found' } } } },
  }), /not-found/)

  await assert.rejects(() => exported.requestSnapshot({
    cwd: '/tmp/pangea', runId: 'run-06',
    async fetcher() { return { ok: true, status: 200, async json() { return { status: 'ok', current: { run_id: 'run-05' } } } } },
  }), /Run 身份不一致/)
})

for (const screenType of ['flows', 'coverage']) {
  test(`renders ${screenType} with coverage hidden and legacy navigation safe`, async () => {
    const task = { task_id: 'task', run_id: 'run', data_root: '/data', target: 'synthetic', status: 'complete' }
    const current = { run_id: 'run', data_root: '/data', lifecycle_status: 'complete', scenario: 'coverage-analysis', publication: { state: 'final', revision: 1 }, details: {
      business_flows: [{ flow_id: 'FLOW-1', title: '连接请求', mainline_steps: [{ step_id: 'S1', title: '接收请求', external_action: '请求连接' }], branches: [{ branch_id: 'B1', from_step_id: 'S1', kind: 'timeout', condition: '响应超时', linked_test_case_ids: ['TC-1'], evidence_ids: ['E1'] }] }],
      coverage_gaps: [{ gap_id: 'GAP-1', source: 'auto', file_path: 'a.c', kind: 'branch', raw: { line: 1, branch: '0' }, coverage_status: 'uncovered', analysis_status: 'analyzed', linked_test_case_ids: ['TC-1'], evidence_ids: ['E1'] }],
      risks: [], test_cases: [{ test_case_id: 'TC-1', title: '超时恢复' }], evidence: [{ evidence_id: 'E1', location: 'repo:a.c:1' }], review_issues: [],
    } }
    const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: screenType } }
    let index = 0, nextScreen
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
      return [Object.hasOwn(states, key) ? states[key] : initial, value => { if (key === 16) nextScreen = value }]
    } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    const coverage = nodes.find(node => node.type === client.CoverageBrowser)
    if (coverage) nodes.push(...descendants(coverage.type({ ...coverage.props, task: null })))
    const nav = nodes.find(node => node.type === 'nav' && node.props['aria-label'] === 'PANGEA 分析页面')
    const active = descendants(nav).find(node => node.props['aria-current'] === 'page')
    assert.ok(!descendants(nav).some(node => node.type === 'button' && node.children[0] === '覆盖缺口'))
    if (screenType === 'coverage') {
      assert.equal(coverage, undefined)
      assert.ok(JSON.stringify(nodes).includes('超时恢复'))
      return
    }
    assert.match(active.children[0], /^业务流程 1$/)
    const linked = nodes.find(node => node.type === 'button' && node.children[0] === 'TC-1')
    assert.ok(linked)
    linked.props.onClick()
    assert.equal(nextScreen.type, 'case')
    assert.equal(nextScreen.id, 'TC-1')
    assert.ok(nodes.some(node => node.type === 'button' && node.children[0] === 'E1'))
  })
}

test('dense flow reader pages branches, focuses a step and keeps search, destinations and case links usable', async () => {
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', target: 'dense', status: 'complete' }
  const flow = { flow_id: 'F1', title: '请求生命周期', mainline_steps: [{ step_id: 'S1', title: '请求校验' }, { step_id: 'S2', title: '持久化' }], branches: [
    ...Array.from({ length: 30 }, (_, i) => ({ branch_id: `B${i + 1}`, from_step_id: 'S1', to_step_id: 'S2', kind: i % 2 ? 'retry' : 'timeout', condition: `条件 ${i + 1}`, processing: `处理 ${i + 1}`, linked_test_case_ids: ['TC1'] })),
    { branch_id: 'B31', from_step_id: 'S2', kind: 'exception', condition: '写入失败', terminal_result: '返回失败' },
    { branch_id: 'B32', from_step_id: 'missing', condition: '来源待确认' },
  ] }
  const current = { run_id: 'run', data_root: '/data', details: { business_flows: [flow], test_cases: [{ test_case_id: 'TC1', title: '验收' }] } }
  const states = { 0: { current }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  let index = 0
  const requests = []
  const openedSessions = []
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } }, async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return { ok: true, async json() { return { status: 'ok', views: [] } } }
  })
  const pages = [], ctx = { uiWorkspace: { openSession(id) { openedSessions.push(id) } }, pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const render = () => { index = 0; return descendants(panel.type(panel.props)) }
  const find = label => render().find(node => node.props['aria-label'] === label)
  const rows = () => render().filter(node => node.props['aria-label']?.startsWith('查看分支 '))
  assert.equal(rows().length, 20)
  assert.equal(rows()[0].props['aria-label'], '查看分支 B1')
  find('下一页分支').props.onClick()
  assert.equal(rows()[0].props['aria-label'], '查看分支 B21')
  find('搜索分支').props.onChange({ target: { value: '条件 30' } })
  assert.equal(rows().length, 1)
  assert.equal(rows()[0].props['aria-label'], '查看分支 B30')
  assert.ok(render().some(node => node.type === 'button' && node.children[0] === 'TC1'))
  find('搜索分支').props.onChange({ target: { value: '' } })
  find('查看步骤 S2 的分支').props.onClick()
  assert.equal(rows().length, 1)
  assert.equal(rows()[0].props['aria-label'], '查看分支 B31')
  find('查看未挂接分支').props.onClick()
  assert.equal(rows()[0].props['aria-label'], '查看分支 B32')
  find('查看全部分支').props.onClick()
  find('筛选分支').props.onChange({ target: { value: 'timeout' } })
  assert.equal(rows().length, 15)
  assert.equal(find('下一页分支').props.disabled, true)
  assert.ok(rows().every(node => Number(node.props['aria-label'].match(/B(\d+)/)[1]) % 2 === 1))
  await find('绘制本页分支').props.onClick()
  assert.equal(requests.length, 0, 'drawing a branch page must not request an Agent or historical diagrams')
  const graph = render().find(node => node.type?.name === 'FlowGraphView')
  assert.ok(graph)
  assert.equal(graph.props.flow, flow)
  assert.deepEqual(Array.from(graph.props.highlightBranchIds), Array.from({ length: 15 }, (_, index) => `B${index * 2 + 1}`))
  assert.equal(openedSessions.length, 0, 'local drawing must keep the current conversation')
  assert.equal(rows().length, 0)
  assert.equal(find('流程图视图').props['aria-pressed'], true)
  find('流程阅读视图').props.onClick()
  assert.equal(rows().length, 15)
})

test('flow page draws natively and orders main, attached and unparseable flows', async () => {
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', target: 'native', status: 'complete' }
  const sub = { flow_id: 'U/F2', title: '重试子流程', role: 'sub', attach_to: { flow_id: 'F1', node_id: 'S1' }, mainline_steps: [{ step_id: 'R1', title: '重试' }], branches: [] }
  const main = { flow_id: 'U/F1', title: '请求主流程', role: 'main', description: '校验后持久化请求。', source_evidence: ['src/request.c:10'], attach_to: null, structure_errors: ["edges[0].target_step_key='X' 不是节点 id；可用 id：S1, S2"],
    mainline_steps: [{ step_id: 'S1', title: '请求校验' }, { step_id: 'S2', title: '持久化' }],
    paths: [{ path_id: 'P1', title: '成功请求', condition: '请求合法', node_ids: ['S1', 'S2'] }],
    branches: [{ branch_id: 'B1', from_step_id: 'S1', to_step_id: 'S2', condition: '校验通过' }] }
  const broken = { flow_id: 'U/F3', title: '原文流程', role: 'sub', raw_text: 'not json', structure_errors: ['不是有效 JSON'], mainline_steps: [], branches: [] }
  const current = { run_id: 'run', data_root: '/data', details: { business_flows: [sub, broken, main] } }
  const states = { 0: { current }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  let index = 0
  const requests = []
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } }, async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return { ok: true, async json() { return { status: 'ok', views: [] } } }
  })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const render = () => { index = 0; return descendants(panel.type(panel.props)) }
  const find = label => render().find(node => node.props['aria-label'] === label)
  const tabs = () => render().filter(node => node.props.role === 'tab')
  const navText = tabs().map(node => JSON.stringify(node.children))
  assert.equal(navText.length, 3)
  assert.match(navText[0], /请求主流程.*主流程/)
  assert.match(navText[1], /重试子流程.*挂接到 F1 \/ 节点 S1/)
  assert.match(navText[2], /原文流程.*无法解析/)
  assert.equal(find('流程总览'), undefined)
  const cards = () => render().filter(node => node.props.role === 'tabpanel')
  assert.deepEqual(cards().map(node => node.props['data-flow-id']), ['U/F1'])
  assert.deepEqual(tabs().map(node => node.props['aria-selected']), [true, false, false])
  const pageNodes = render()
  assert.ok(pageNodes.findIndex(node => node.props.role === 'tablist') < pageNodes.findIndex(node => node.props.role === 'tabpanel'))
  const reading = descendants(cards()[0])
  assert.deepEqual(reading.filter(node => node.type === 'h3').map(node => node.children[0]), ['节点与流转', '分支与异常', '路径', '图示'])
  assert.equal(reading.filter(node => node.type === 'p' && metricsText(node) === main.description).length, 1, 'flow description stays readable without a duplicate overview heading')
  assert.ok(reading.findIndex(node => node.props['aria-label'] === '流程图示') < reading.findIndex(node => node.props['aria-label'] === '流程源码依据'))
  assert.match(JSON.stringify(reading.find(node => node.props['aria-label'] === '业务路径阅读')), /请求合法 → 请求校验 → 持久化/)
  const graphs = render().filter(node => node.type?.name === 'FlowGraphView')
  assert.equal(graphs.length, 1)
  tabs()[1].props.onClick()
  assert.deepEqual(cards().map(node => node.props['data-flow-id']), ['U/F2'])
  tabs()[0].props.onClick()
  const problems = find('流程结构问题')
  assert.ok(problems)
  assert.ok(descendants(problems).some(node => node.type === 'li' && node.children.includes(main.structure_errors[0])))
  await find('绘制本页分支').props.onClick()
  assert.equal(requests.filter(request => request.action === 'architecture-create').length, 0)
  const graph = render().find(node => node.props?.flow?.flow_id === main.flow_id && Array.isArray(node.props.highlightBranchIds))
  assert.ok(graph, 'diagram mode renders the native flow graph')
  assert.deepEqual(graph.props.highlightBranchIds, ['B1'])
  assert.equal(find('精美导出（实验）'), undefined)
  find('流程阅读视图').props.onClick()
  tabs()[2].props.onClick()
  const original = find('流程原文')
  assert.ok(original && descendants(original).some(node => node.type === 'pre' && node.children.includes('not json')))
})

test('flow tabs sort sub-flows by parent and mainline attachment while preserving ties', async () => {
  const main = (id, unit) => ({ flow_id: `${unit}/${id}`, display_id: id, unit_id: unit, title: id, role: 'main',
    mainline_steps: [{ step_id: 'first', title: 'First' }, { step_id: 'last', title: 'Last' }], branches: [] })
  const sub = (id, parent, node) => ({ flow_id: id, title: id, role: 'sub',
    attach_to: parent ? { flow_id: parent, node_id: node } : null, mainline_steps: [], branches: [] })
  const broken = { ...sub('broken'), raw_text: 'unparsed' }
  const flows = [broken, sub('A-last', 'A', 'last'), sub('unattached'), main('B', 'u2'), sub('B-last', 'B', 'last'),
    main('A', 'u1'), sub('A-first', 'A', 'first'), sub('B-first', 'B', 'first'), sub('A-first-tie', 'A', 'first'),
    sub('missing-parent', 'missing', 'first'), sub('A-unknown-node', 'A', 'unknown')]
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const states = { 0: { current: { run_id: 'run', data_root: '/data', details: { business_flows: flows } } },
    1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    return [Object.hasOwn(states, key) ? states[key] : initial, () => {}]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  index = 0
  const nodes = descendants(panel.type(panel.props))
  const expected = ['B', 'A', 'B-first', 'B-last', 'A-first', 'A-first-tie', 'A-last', 'A-unknown-node', 'unattached', 'missing-parent', 'broken']
  assert.deepEqual(nodes.filter(node => node.props.role === 'tab').map(node => descendants(node).find(child => child.type === 'strong').children[0]), expected)
  const cards = nodes.filter(node => node.props.role === 'tabpanel')
  assert.deepEqual(cards.map(node => node.props['data-flow-id']), ['u2/B'])
})

test('four flow tabs isolate content and restore each flow reader, scroll and viewport within its Run', async () => {
  const flows = ['初始化', '采样', '计算', '复位'].map((title, index) => ({ flow_id: `F${index + 1}`, title, role: 'main',
    description: `${title}说明`, source_evidence: [`src/flow-${index + 1}.c:10`],
    mainline_steps: [{ step_id: `S${index + 1}`, title: `${title}步骤` }], branches: [] }))
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const states = { 0: { current: { run_id: 'run', details: { business_flows: flows } } },
    1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  const refs = []
  let index = 0, refIndex = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  }, useRef(initial) { return refs[refIndex++] ??= { current: initial } } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const page = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const render = () => { index = 0; refIndex = 0; return descendants(page.type(page.props)) }
  const tabs = () => render().filter(node => node.props.role === 'tab')
  const panel = () => render().find(node => node.props.role === 'tabpanel')
  const find = label => render().find(node => node.props['aria-label'] === label)
  const graph = () => render().find(node => node.type?.name === 'FlowGraphView')
  assert.deepEqual(tabs().map(tab => descendants(tab).find(node => node.type === 'strong').children[0]), flows.map(flow => flow.title))
  assert.deepEqual(tabs().map(tab => tab.props.tabIndex), [0, -1, -1, -1])
  const savedViews = []
  for (let i = 0; i < flows.length; i++) {
    tabs()[i].props.onClick()
    assert.equal(render().filter(node => node.props.role === 'tabpanel').length, 1)
    assert.equal(panel().props['data-flow-id'], flows[i].flow_id)
    assert.equal(panel().props['aria-labelledby'], tabs()[i].props.id)
    const content = JSON.stringify(panel())
    for (let j = 0; j < flows.length; j++) {
      assert.equal(content.includes(flows[j].description), i === j)
      assert.equal(content.includes(flows[j].mainline_steps[0].title), i === j)
      assert.equal(content.includes(flows[j].source_evidence[0]), i === j)
    }
    savedViews.push(graph().props.viewport)
    panel().props.onScroll({ currentTarget: { scrollTop: (i + 1) * 100, scrollLeft: i * 10 } })
    find('搜索分支').props.onChange({ target: { value: `查询 ${i + 1}` } })
  }
  assert.equal(new Set(savedViews).size, 4)
  for (let i = 0; i < flows.length; i++) {
    tabs()[i].props.onClick()
    assert.equal(find('搜索分支').props.value, `查询 ${i + 1}`)
    assert.equal(graph().props.viewport, savedViews[i])
    const element = {}
    panel().props.ref(element)
    assert.deepEqual(element, { scrollTop: (i + 1) * 100, scrollLeft: i * 10 })
  }
  let focused = -1, prevented = false
  const keyboard = key => ({ key, preventDefault() { prevented = true }, currentTarget: { parentElement: {
    querySelectorAll() { return flows.map((_, i) => ({ focus() { focused = i } })) },
  } } })
  tabs()[3].props.onKeyDown(keyboard('ArrowDown'))
  assert.equal(focused, 0)
  assert.equal(prevented, true)
  assert.equal(panel().props['data-flow-id'], 'F1')
  tabs()[0].props.onKeyDown(keyboard('End'))
  assert.equal(panel().props['data-flow-id'], 'F4')
  tabs()[3].props.onKeyDown(keyboard('Home'))
  assert.equal(panel().props['data-flow-id'], 'F1')
  tabs()[0].props.onKeyDown(keyboard('ArrowUp'))
  assert.equal(panel().props['data-flow-id'], 'F4')
  assert.equal(render().find(node => node.props.role === 'tablist').props['aria-orientation'], 'vertical')
  assert.equal(render().find(node => node.props.className === 'b04-module-overview').props.open, undefined)
  assert.ok(find('流程目录'))
  find('搜索业务流程').props.onChange({ target: { value: '不存在的流程' } })
  assert.equal(tabs().length, 0)
  assert.equal(panel(), undefined)
  render().find(node => node.type === 'button' && node.children.includes('清空搜索')).props.onClick()
  assert.equal(panel().props['data-flow-id'], 'F4')
  find('搜索业务流程').props.onChange({ target: { value: '采样' } })
  assert.equal(tabs().length, 1)
  assert.equal(panel().props['data-flow-id'], 'F2')
  find('搜索业务流程').props.onChange({ target: { value: '' } })
  assert.equal(panel().props['data-flow-id'], 'F4')
  states[0] = { current: { run_id: 'other-run', details: { business_flows: flows } } }
  states[4] = 'other-run'
  states[1] = { tasks: { items: [{ ...task, run_id: 'other-run' }] } }
  assert.notEqual(graph().props.viewport, savedViews[0])
  const element = {}
  panel().props.ref(element)
  assert.deepEqual(element, { scrollTop: 0, scrollLeft: 0 })
  states[0].current.details.business_flows = Array.from({ length: 80 }, (_, index) => ({
    ...flows[0], flow_id: `many-${index}`, title: `批量流程 ${index}`, description: `流程正文 ${index}`,
  }))
  assert.equal(tabs().length, 80)
  assert.equal(render().filter(node => node.props.role === 'tabpanel').length, 1)
  assert.equal(render().find(node => node.props.className === 'b04-module-overview').props.open, undefined)
  tabs()[79].props.onClick()
  assert.equal(panel().props['data-flow-id'], 'many-79')
  assert.ok(JSON.stringify(panel()).includes('流程正文 79'))
})

test('selected task overview shows loading until its workbench request settles and preserves real errors', async () => {
  for (const [workbench, pending, failure, loadingExpected] of [[undefined, false, undefined, true], [{ tasks: { items: [] } }, true, undefined, true], [undefined, false, 'fixture backend unavailable', false]]) {
    const states = { 1: workbench, 3: failure, 5: 'selected-task', 9: pending, 16: { type: 'overview' } }
    let index = 0
    const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    assert.equal(nodes.some(node => node.props.role === 'status' && node.children.flat().includes('正在读取分析任务…')), loadingExpected)
    assert.equal(nodes.some(node => node.type === 'button' && node.children.includes('返回任务列表')), !loadingExpected)
    if (failure) assert.ok(nodes.some(node => node.props.role === 'alert'))
  }
})

async function taskPresentationView(task, current, screen, extraTasks = [], fetchResponse) {
  const states = { 0: { current, data_root: current.data_root },
    1: { compatibility: { compatible: true }, tasks: { items: [...(task ? [task] : []), ...extraTasks] }, runs: { items: [current] } },
    4: current.run_id, 5: task?.task_id, 16: screen }
  let index = 0
  const requests = []
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    if (!Object.hasOwn(states, key)) states[key] = typeof initial === 'function' ? initial() : initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } }, async (...args) => {
    requests.push(args)
    if (fetchResponse) return fetchResponse
    throw new Error('task presentation must not submit requests')
  })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const page = pages.find(page => page.id === (screen.type === 'home' ? 'workbench' : 'analysis'))
  const panel = page.component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const render = () => { index = 0; const tree = panel.type(panel.props); return { tree, nodes: descendants(tree) } }
  return { client, ...render(), render, states, requests }
}

test('home keeps outstanding verification separate from analysis and avoids false zero on partial reads', async () => {
  const task = { task_id: 'task-1', run_id: 'run-1', status: 'completed', execution_status: 'completed', title: '分析 1' }
  const home = await taskPresentationView(task, { run_id: task.run_id }, { type: 'home' })
  const queue = home.states[1].verification_queue = { status: 'ok', total: 5, items: Array.from({ length: 5 }, (_, i) => ({
    run_id: task.run_id, task_id: task.task_id, case_key: 'case-' + i, build_id: 'B', reason: 'not_run',
  })) }
  const rows = view => view.nodes.filter(node => node.props.className === 'b06-verification')
  const first = home.render()
  assert.equal(rows(first).length, 4)
  assert.ok(!first.nodes.some(node => node.props.className === 'b06-attention'))
  first.nodes.find(node => node.type === 'button' && metricsText(node) === '下一页').props.onClick()
  assert.deepEqual(rows(home.render()).map(node => node.props.title.endsWith('case-4')), [true])
  Object.assign(queue, { status: 'partial', total: null, items: [] })
  const partial = home.render()
  assert.match(metricsText(partial.tree), /总数未知/)
  assert.doesNotMatch(metricsText(partial.tree), /暂无待验证用例/)
  Object.assign(queue, { status: 'ok', total: 0 })
  assert.match(metricsText(home.render().tree), /暂无待验证用例/)
  assert.doesNotMatch(metricsText(home.render().tree), /已推送构建/)
})

function assertTaskInfoRequest(info, expectedName, expectedRequest) {
  assert.ok(info)
  let nodes = descendants(info)
  assert.equal(nodes.some(node => node.props.role === 'dialog'), false, 'task information starts closed')
  nodes.find(node => node.type === 'button' && node.props['aria-label'] === '任务信息').props.onClick()
  nodes = descendants(info)
  const drawer = nodes.find(node => node.props.role === 'dialog' && node.props['aria-label'] === '任务信息')
  assert.ok(drawer)
  const name = descendants(drawer).find(node => node.props.className === 'pangea-task-info-name')
  const request = descendants(drawer).find(node => node.props.className === 'pangea-task-request')
  assert.equal(metricsText(descendants(name).find(node => node.type === 'h3')), '任务名称')
  assert.equal(metricsText(descendants(name).find(node => node.type === 'p')), expectedName)
  assert.equal(metricsText(descendants(request).find(node => node.type === 'h3')), '完整需求')
  assert.equal(metricsText(descendants(request).find(node => node.type === 'p')), expectedRequest, 'line breaks and the end of the request remain intact')
  assert.equal(metricsText(drawer).split(expectedRequest).length - 1, 1, 'the original request appears once in the drawer')
  nodes.find(node => node.props['aria-label'] === '关闭任务信息').props.onClick()
  assert.equal(descendants(info).some(node => node.props.role === 'dialog'), false)
}

test('result and overview headers keep the task name separate from the complete request drawer', async () => {
  const target = '完整任务指令第一段。\n第二段：检查数据边界和资源释放。'
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', repository: 'repo', source_scope: ['src/request.c'], title: '请求分析', target, status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', repository: 'repo', target, status: 'complete', details: {} }
  const before = JSON.stringify({ task, current })
  for (const type of ['overview', 'flows']) {
    const { client, tree, nodes } = await taskPresentationView(task, current, { type })
    assert.ok(!nodes.some(node => node.props.className === 'b03-overview-run-meta'))
    assert.equal(nodes.find(node => node.type === 'h1').children[0], '请求分析')
    assert.equal(metricsText(tree).includes(target), false)
    const info = nodes.find(node => node.type === client.TaskInfoAction)
    assert.ok(info)
    assert.equal(info.props.task.target, target)
    assertTaskInfoRequest(info, '请求分析', target)
  }
  assert.equal(JSON.stringify({ task, current }), before, 'reading task information does not rewrite saved data')
})

test('a legacy long request has one real short task name across workbench and result pages', async () => {
  const request = '为完整 lib/nvme/nvme_auth.c 制定业务行为测试方案。\n' +
    '覆盖认证发起、挑战响应、错误密钥、超时恢复和资源释放；逐条保留可操作步骤、外部观测以及源码依据。\n' +
    '不把源码函数调用直接当成用户操作，也不把设计完成写成测试通过。末段要求必须保留。'
  const name = 'nvme_auth 行为分析'
  const task = { task_id: 'task-nvme', run_id: 'run-01', data_root: '/data', repository: 'spdk',
    title: request, target: request, source_scope: ['lib/nvme/nvme_auth.c'], scenario: 'module-analysis', status: 'completed' }
  const current = { run_id: task.run_id, data_root: task.data_root, repository: task.repository, title: request, target: request,
    analysis_profile: 'behavior-test-v1', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
    source_snapshot: { requested_scope: task.source_scope, file_count: 1 }, report_available: true, publication: { state: 'final' },
    reader_health: { status: 'ok', trusted: true }, artifacts: { report_md: '/data/report.md' },
    details: { business_flows: [], risks: [], test_cases: [{ test_case_id: 'TC-1', title: '错误密钥被拒绝', verification_goal: '拒绝不匹配的认证密钥' }] },
    workflow: { steps: [], units: [], actions: [] } }
  const before = JSON.stringify({ task, current })
  const attention = { ...task, task_id: 'attention', status: 'needs_attention' }
  const running = { ...task, task_id: 'running', status: 'running', execution_status: 'running' }
  const home = await taskPresentationView(task, current, { type: 'home' }, [attention, running])
  for (const [className, heading] of [['b06-attention', 'h3'], ['b06-running', 'strong'], ['b06-report', 'strong']]) {
    const card = home.nodes.find(node => node.props.className === className)
    assert.ok(card, className)
    assert.equal(metricsText(descendants(card).find(node => node.type === heading)), name, className)
  }
  assert.equal(metricsText(home.tree).includes(request), false, 'workbench cards do not render the request as a title')
  const tasks = await taskPresentationView(task, current, { type: 'tasks' })
  const rowTitle = tasks.nodes.find(node => node.props.className === 'b03-task-title')
  assert.equal(metricsText(rowTitle), name)
  assert.equal(rowTitle.props['aria-label'], `打开任务 ${name}`)
  assert.ok(tasks.nodes.some(node => node.props['aria-label'] === `删除任务 ${name}`))
  assert.equal(metricsText(tasks.tree).includes(request), false, 'the task list does not repeat the raw requirement')
  for (const [type, context] of [['overview', '分析概览'], ['flows', '业务流程'], ['cases', '测试用例'], ['case', '用例详情'], ['report', '分析报告'], ['workflow', '运行详情']]) {
    const { client, nodes } = await taskPresentationView(task, current, { type, ...(type === 'case' ? { id: 'TC-1' } : {}) })
    assert.deepEqual(nodes.filter(node => node.type === 'h1').map(metricsText), [name], `${type} has one task heading`)
    assert.ok(nodes.some(node => node.props.className === 'pangea-task-context' && metricsText(node) === `${context} · spdk · RUN 01`), `${type} keeps page and run context separate`)
    assert.equal(metricsText(nodes).includes(request), false, `${type} keeps the complete request out of the default reading surface`)
    assertTaskInfoRequest(nodes.find(node => node.type === client.TaskInfoAction), name, request)
    if (type === 'case') {
      assert.equal(metricsText(nodes.find(node => node.props.className === 'b05-detail-title')), '错误密钥被拒绝')
      const sidebar = nodes.find(node => node.props['aria-label'] === '当前筛选用例')
      assert.ok(descendants(sidebar).some(node => node.type === 'span' && metricsText(node) === '错误密钥被拒绝'))
    }
  }
  assert.equal(JSON.stringify({ task, current }), before, 'display-name projection preserves the legacy request and records')

  const activeTask = { ...task, status: 'running', execution_status: 'running' }
  const activeRun = { ...current, lifecycle_status: 'running', terminal: false, stage: 'analyzing', publication: { state: 'draft' }, report_available: false }
  const activeBefore = JSON.stringify({ activeTask, activeRun })
  for (const type of ['tasks', 'overview']) {
    const view = await taskPresentationView(activeTask, activeRun, { type })
    for (const [action, title] of [['停止', '停止分析任务？'], ['删除', '删除分析任务？']]) {
      const button = view.render().nodes.find(node => node.props['aria-label'] === `${action}任务 ${name}`)
      assert.ok(button, `${type} ${action} uses the current Run profile`)
      button.props.onClick()
      const dialogComponent = view.render().nodes.find(node => node.type === view.client.TaskLifecycleDialog)
      assert.ok(dialogComponent)
      const dialogNodes = descendants(dialogComponent.type(dialogComponent.props))
      const dialog = dialogNodes.find(node => node.props.role === 'dialog')
      assert.ok(dialogNodes.some(node => node.type === 'h2' && metricsText(node) === title))
      assert.ok(dialogNodes.some(node => node.type === 'p' && metricsText(node) === name))
      assert.equal(metricsText(dialog).includes(request), false)
      dialogNodes.find(node => node.type === 'button' && node.children.includes('取消')).props.onClick()
      assert.equal(view.render().nodes.some(node => node.type === view.client.TaskLifecycleDialog), false)
    }
    if (type === 'tasks') {
      view.states[0] = { ...view.states[0], current: { run_id: 'unrelated-run', analysis_profile: 'unrelated-profile' } }
      for (const action of ['停止', '删除']) assert.ok(view.render().nodes.some(node => node.props['aria-label'] === `${action}任务 ${name}`), `${action} uses the linked summary when the current snapshot belongs to another Run`)
    }
    assert.equal(view.requests.length, 0, 'opening and cancelling a lifecycle dialog sends no request')
  }
  const workspace = await taskPresentationView(activeTask, activeRun, { type: 'workflow' })
  workspace.nodes.find(node => node.type === 'button' && node.children.includes('停止')).props.onClick()
  const stopDialog = workspace.render().nodes.find(node => node.props.role === 'dialog' && node.props['aria-labelledby'] === 'pangea-stop-title')
  assert.ok(stopDialog)
  assert.ok(descendants(stopDialog).some(node => node.type === 'strong' && metricsText(node) === name))
  assert.equal(metricsText(stopDialog).includes(request), false)
  descendants(stopDialog).find(node => node.type === 'button' && node.children.includes('继续运行')).props.onClick()
  assert.equal(workspace.render().nodes.some(node => node.props['aria-labelledby'] === 'pangea-stop-title'), false)
  assert.equal(workspace.requests.length, 0, 'cancelling the Run stop confirmation never submits a stop request')
  assert.equal(JSON.stringify({ activeTask, activeRun }), activeBefore)
})

test('an unlinked historical Run uses its frozen scope for a short name and retains the complete request', async () => {
  const request = '只分析 mq.c 和 mq.h 的消息队列接口契约。\n' +
    '覆盖入队、出队、空队列、满队列、非法参数和生命周期；每条用例说明调用入口、输入与可观察结果。\n' +
    '保留所有未明确的约束，不补造环境能力，最终这一段也必须完整保留。'
  const current = { run_id: 'run-07', data_root: '/data', repository: 'semantic-queue', title: request, target: request,
    source_snapshot: { requested_scope: ['mq.c', 'mq.h'] }, analysis_scene: { objective: 'interface-contract' },
    workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
    publication: { state: 'final' }, reader_health: { collection_status: { business_flows: 'readable', test_cases: 'readable' } },
    details: { business_flows: [], risks: [], test_cases: [{ test_case_id: 'TC-MQ-1', title: '空队列出队返回约定状态' }] },
    workflow: { steps: [], units: [], actions: [] } }
  const before = JSON.stringify(current)
  for (const type of ['run-record', 'workflow', 'flows', 'cases', 'case']) {
    const { client, nodes } = await taskPresentationView(null, current, { type, ...(type === 'case' ? { id: 'TC-MQ-1' } : {}) })
    assert.deepEqual(nodes.filter(node => node.type === 'h1').map(metricsText), ['mq 接口契约分析'], `${type} has one short task heading`)
    assert.equal(metricsText(nodes).includes(request), false, `${type} does not use the full request as a default summary`)
    if (type !== 'workflow') {
      assert.equal(nodes.filter(node => node.type === 'nav' && node.props['aria-label'] === 'PANGEA 分析页面').length, 1, `${type} has one result navigation`)
      assert.ok(nodes.some(node => node.props.className === 'pangea-task-header'), `${type} uses the shared task header`)
    }
    if (type === 'cases') assert.equal(nodes.filter(node => node.type === 'h2' && metricsText(node) === '测试用例').length, 1, 'the case workspace keeps its own section heading without a Task')
    assertTaskInfoRequest(nodes.find(node => node.type === client.TaskInfoAction), 'mq 接口契约分析', request)
  }
  const view = await taskPresentationView(null, current, { type: 'cases' })
  const navigate = (label, screen) => {
    const nodes = view.render().nodes
    const nav = nodes.find(node => node.type === 'nav' && (node.props['aria-label'] === 'PANGEA 分析页面' || node.props.className === 'task-tabs'))
    assert.ok(nav, `${view.states[16].type} exposes result navigation`)
    const button = descendants(nav).find(node => node.type === 'button' && metricsText(node).startsWith(label))
    assert.ok(button, label)
    assert.notEqual(button.props.disabled, true, `${label} is available without a Task`)
    button.props.onClick()
    assert.equal(view.states[16].type, screen)
    assert.equal(view.states[4], current.run_id)
    assert.equal(view.states[5], undefined)
    assert.deepEqual(view.states[1].tasks.items, [])
    const next = view.render().nodes
    assert.deepEqual(next.filter(node => node.type === 'h1').map(metricsText), ['mq 接口契约分析'])
    assert.equal(next.filter(node => node.type === view.client.TaskInfoAction).length, 1)
    assert.equal(metricsText(next).includes(request), false)
    assert.ok(!next.some(node => node.props['aria-label']?.startsWith('停止任务 ') || node.props['aria-label']?.startsWith('删除任务 ')), 'history navigation does not invent task controls')
    return next
  }
  const overview = navigate('概览', 'run-record')
  assert.ok(overview.some(node => node.props['aria-label'] === '运行记录 · 只读'))
  assert.ok(overview.some(node => node.type === 'button' && metricsText(node) === '概览' && node.props['aria-current'] === 'page'))
  const cases = navigate('测试用例', 'cases')
  assert.equal(cases.filter(node => node.type === 'h2' && metricsText(node) === '测试用例').length, 1)
  navigate('运行过程', 'workflow')
  navigate('概览', 'run-record')
  navigate('业务流程', 'flows')
  navigate('测试用例', 'cases')
  assert.equal(view.requests.length, 0, 'historical navigation does not submit an execution request')
  assert.equal(JSON.stringify(current), before)
})

test('task information chooses complete request text from task target, run target, then legacy title', async () => {
  const taskTarget = '任务级完整需求。\n保留任务需求的第二段与末尾。'
  const runTarget = '本次运行的目标。\n保留运行目标的第二段与末尾。'
  const legacyTitle = '旧任务将整段需求保存在 title 中，包含源码范围、接口边界、错误恢复和可观察结果。\n最后一段仍是需求正文，不是短任务名。'
  for (const variant of [
    { task: { title: '请求分析', target: taskTarget }, current: { target: runTarget }, expected: taskTarget },
    { task: { title: '请求分析', target: '  ' }, current: { target: runTarget }, expected: runTarget },
    { task: { title: legacyTitle }, current: {}, expected: legacyTitle },
  ]) {
    const task = { task_id: 'task', run_id: 'run', data_root: '/data', repository: 'request', source_scope: ['request.c'], status: 'complete', ...variant.task }
    const current = { run_id: 'run', data_root: '/data', repository: 'request', details: {}, ...variant.current }
    const before = JSON.stringify({ task, current })
    const { client, nodes } = await taskPresentationView(task, current, { type: 'overview' })
    assertTaskInfoRequest(nodes.find(node => node.type === client.TaskInfoAction), variant.task.title === legacyTitle ? 'request' : '请求分析', variant.expected)
    assert.equal(JSON.stringify({ task, current }), before)
  }
})

test('new analysis binds no Run while preparing and registers the analysis destination before opening its session', { timeout: 2000 }, async () => {
  const task = { provider: 'external', task_id: 'new-task', title: 'New analysis', run_id: null, data_root: '/data', status: 'preparing' }
  const workbench = { compatibility: { compatible: true }, tasks: { items: [] }, acp_providers: [{ id: 'external', registered: true }] }
  const states = { 1: workbench, 4: 'previous-run', 16: { type: 'create', createStep: 4 }, [panelSlot.createForm]: { repository: 'repo', target: 'synthetic', source_scope_text: 'request.c', asset_ids: [], scenario: 'module-analysis', mode: 'speed', provider_id: 'external', model_route_key: '', agent_model: 'selected' } }
  states[panelSlot.analysisAgentModels] = { cwd: '/workspace', provider_id: 'external', status: 'ready', catalog: { catalog_id: 'receipt', provider_id: 'external', models: [{ id: 'selected', label: 'Selected' }] } }
  let index = 0, releaseStart, enteredStart, refreshed
  const preparing = new Promise(resolve => { enteredStart = resolve })
  const started = new Promise(resolve => { releaseStart = resolve })
  const complete = new Promise(resolve => { refreshed = resolve })
  const actions = []
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } }, async (_url, options) => {
    const action = options.body ? JSON.parse(options.body).action : 'get'
    if (action === 'task-create') return { ok: true, async json() { return { status: 'ok', task } } }
    if (action === 'task-start') { enteredStart(); await started; return { ok: true, async json() { return { status: 'ok', session_id: 'new-session' } } } }
    refreshed()
    return { ok: true, async json() { return { status: 'ok', ...workbench, tasks: { items: [task] } } } }
  })
  const pages = [], ctx = { uiWorkspace: { openSession(id) { actions.push(['open', id]) } }, pangea: {
    registerPage(page) { pages.push(page) }, registerProductSession(id, page) { actions.push(['register', id, page]) }, selectTask() {},
  }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace', sessionId: 'old-session' }, visible: true })
  descendants(panel.type(panel.props)).find(node => node.type === 'button' && node.children.includes('创建并开始分析')).props.onClick()
  await preparing
  const preparingRun = states[4]
  releaseStart()
  await complete
  assert.equal(preparingRun, null)
  assert.deepEqual(actions.slice(0, 2), [['register', 'new-session', 'analysis'], ['open', 'new-session']])
  assert.equal(states[5], 'new-task')
  assert.equal(states[16].type, 'overview')
})

test('legacy query corrections open a new analysis without refreshing a frozen Run or losing its full scope', async () => {
  for (const [range, expected, key] of [
    [{ module: 'nvme_tcp' }, 'nvme_tcp', 'module'],
    [{ module: 'nvme_tcp', scope: 'nvme_tcp/tls' }, 'nvme_tcp/tls', 'scope'],
  ]) {
    const state = [], calls = []
    let index, copied
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const slot = index++
      if (!(slot in state)) state[slot] = initial
      return [state[slot], value => { state[slot] = typeof value === 'function' ? value(state[slot]) : value }]
    } }, async (_, options) => {
      calls.push(JSON.parse(options.body))
      return { ok: true, json: async () => ({ status: 'ok' }) }
    })
    const task = { task_id: 'task', run_id: 'run', coverage_input: { kind: 'query', query: { product: 'P', ...range } } }
    const acquisition = { query_input: { c_version: ' C01 ', recursive: false } }
    const original = JSON.stringify({ task, acquisition })
    const props = { cwd: '/workspace', task, acquisition, runId: 'run', gaps: [], flows: [], filters: {},
      skill: { available: true }, onNewQuery: input => { copied = input } }
    const render = () => { index = 0; return descendants(client.CoverageBrowser(props)) }
    const button = label => render().find(n => n.type === 'button' && n.children.includes(label))
    const input = render().find(n => n.props['aria-label'] === '目录范围')
    assert.equal(input.props.value, expected)
    input.props.onChange({ target: { value: 'nvme_tcp/challenge' } })
    assert.equal(button('修正并重新获取'), undefined)
    button('基于修正输入新建分析').props.onClick()
    assert.deepEqual(JSON.parse(JSON.stringify(copied)), { product: 'P', c_version: ' C01 ', recursive: false, [key]: 'nvme_tcp/challenge' })
    assert.deepEqual(calls, [])
    props.refreshSupported = true
    await button('修正并重新获取').props.onClick()
    assert.equal(calls[0].action, 'coverage-refresh')
    assert.equal(calls[0].query[key], 'nvme_tcp/challenge')
    assert.equal(JSON.stringify({ task, acquisition }), original)
  }
})

test('coverage browser pages raw gaps, resets filters and ignores stale Run responses', async () => {
  const states = [], effects = [], calls = []
  let index = 0, effectKey, cleanup
  const react = { ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!(key in states)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  }, useEffect(fn, deps) {
    if (deps[0] !== effectKey) { cleanup?.(); effectKey = deps[0]; effects.push(() => { cleanup = fn() }) }
  } }
  const client = await loadClientExports(react, (_url, options) => new Promise(resolve => calls.push({ body: JSON.parse(options.body), resolve })))
  let props = { cwd: '/workspace', task: { task_id: 'task', run_id: 'run' }, runId: 'run', revision: 1,
    target: 'SecureLink', gaps: [], flows: [{ flow_id: 'F1' }], filters: { query: '' }, onFilter() {}, renderLinks: item => item.gap_id }
  const render = () => { index = 0; const nodes = descendants(client.CoverageBrowser(props)); while (effects.length) effects.shift()(); return nodes }
  const reply = async (call, runId, items, total, next_cursor) => {
    call.resolve({ ok: true, json: async () => ({ status: 'ok', run_id: runId, page: { items, total, next_cursor,
      scope_summary: { total: 80, in_scope: 1, out_of_scope: 1, unresolved: 0, unclassified: 78, designed_in_scope: 0 } } }) })
    await new Promise(resolve => setImmediate(resolve))
  }
  let nodes = render()
  assert.equal(calls[0].body.cursor, 0)
  assert.equal(calls[0].body.task_id, 'task')
  await reply(calls[0], 'run', [{ gap_id: 'GAP-1', file_path: 'a.c', kind: 'function', raw: 'open', scope_status: 'unclassified' }], 80, 50)
  nodes = render()
  assert.ok(nodes.some(n => n.type === 'summary' && n.children[0].includes('GAP-1 · 未判定')))
  assert.ok(nodes.some(n => n.props['aria-label'] === '覆盖缺口范围统计'))
  nodes.find(n => n.type === 'button' && n.children[0] === '下一页').props.onClick()
  nodes = render()
  assert.equal(calls[1].body.cursor, 50)
  nodes.find(n => n.props['aria-label'] === '全部范围').props.onChange({ target: { value: 'in_scope' } })
  render()
  assert.equal(calls[2].body.cursor, 0)
  assert.equal(calls[2].body.scope_status, 'in_scope')
  await reply(calls[1], 'run', [{ gap_id: 'STALE' }], 80, null)
  nodes = render()
  assert.ok(!nodes.some(n => n.type === 'summary'))
  await reply(calls[2], 'run', [{ gap_id: 'GAP-2', file_path: 'a.c', kind: 'function', scope_status: 'in_scope' }], 1, null)
  nodes = render()
  assert.ok(nodes.some(n => n.type === 'summary' && n.children[0].includes('GAP-2')))
  props = { ...props, runId: 'new-run', task: { task_id: 'new-task', run_id: 'new-run' } }
  nodes = render()
  assert.equal(calls[3].body.run_id, 'new-run')
  assert.ok(!nodes.some(n => n.type === 'summary'))
  await reply(calls[3], 'run', [{ gap_id: 'WRONG-RUN' }], 1, null)
  assert.ok(!render().some(n => n.type === 'summary'))
  cleanup?.()
})

test('flow names remain drafts until steps exist and straight paths need no branches', async () => {
  const client = await loadClientExports()
  assert.equal(client.flowContentState({ title: 'title only' }), '流程内容待补齐')
  assert.equal(client.flowContentState({ mainline_steps: [] }), '流程内容待补齐')
  assert.equal(client.flowContentState({ mainline_steps: [{ step_id: 'S1' }], branches: [] }), '已有步骤')
})

for (const body of [{ description: '真实风险说明', trigger: '边界输入', impact: '具体影响', expectation: '预期行为内容', unknown_field: '额外原始信息' }, '# Markdown 风险\n\n完整风险说明和触发细节']) {
  test(`risk page exposes ${typeof body} content and keeps case links scoped`, async () => {
    const { sourceFirstProjection } = await import('../src/source-first-projection.js')
    const details = sourceFirstProjection([{ action_id: 'run:analysis:a', task_id: 'job-a', task: { unit_id: 'a' }, stage: 'unit_analysis', status: 'accepted', revision: 2, result_path: '/data/runs/run/result.json', records: [
      { record_id: 'r', kind: 'risk', body }, { record_id: 'c', kind: 'test_case', body: { case_id: 'TC-1', title: '边界验证', risk_refs: ['r'] } },
    ] }])
    const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
    const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true, details }
    const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'risk', id: 'a/r' } }
    let index = 0, nextScreen
    const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, value => { if (key === 16) nextScreen = value }] } })
    const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    const rendered = JSON.stringify(nodes)
    assert.ok(rendered.includes(typeof body === 'string' ? '完整风险说明和触发细节' : '真实风险说明'))
    assert.ok(!rendered.includes('该项尚未记录'))
    assert.ok(nodes.some(n => n.type === 'details' && JSON.stringify(n).includes(typeof body === 'string' ? 'Markdown 风险' : '真实风险说明')), 'original risk record remains available')
    const nav = nodes.find(n => n.type === 'nav' && n.props['aria-label'] === 'PANGEA 分析页面')
    assert.ok(!JSON.stringify(nav).includes('复核'))
    const link = nodes.find(n => n.type === 'button' && n.children.some(value => String(value).includes('TC-1')))
    assert.ok(link)
    link.props.onClick()
    assert.equal(nextScreen.id, 'a/c')
  })
}

test('risk detail card renders behavior-risk-v3 empirical fields without legacy missing-field placeholders', async () => {
  const { sourceFirstProjection } = await import('../src/source-first-projection.js')
  const details = sourceFirstProjection([{
    action_id: 'run:analysis:conc', task_id: 'job-conc', task: { unit_id: 'U-CONC', risk_track: 'concurrency_timing', record_contracts: { risk: 'behavior-risk-v3' } },
    stage: 'unit_analysis', status: 'accepted', revision: 1, result_path: '/data/runs/run/conc.json',
    records: [{
      record_id: 'rec-001', kind: 'risk', created_revision: 1,
      body: {
        format_version: 'behavior-risk-v3', risk_id: 'R-CONC-001', track: 'concurrency_timing',
        verification_status: 'needs_runtime_verification', severity: 'High', entity_ref: 'CTX-001',
        matched_dts_pattern_ids: ['DTS20260001'],
        title: '超时清理与晚到回调并发释放后使用',
        trigger: '会话处于 AUTH_PENDING 时超时并同时回包',
        interleaving_or_path: ['Timer 线程释放 sess->auth_ctx', '接收线程回调解引用 sess->auth_ctx'],
        system_result: '回调解引用已释放内存导致进程崩溃',
        runtime_uncertainty: '底层传输库 disconnect 是否同步排空在途回调在冻结范围外',
        external_observation: '注入 50ms 延迟并发回包后 ASAN 捕获 heap-use-after-free',
        exclusion_condition: '底层 disconnect 同步等待全部回调退出后才返回',
        upstream_falsification: {
          format_version: 'high-risk-caller-falsifier-v1', initial_severity: 'High', depth: 1,
          outcome: 'no_counterevidence', reason: '上层 sess_close 未持回调排空锁即触发清理',
          source_evidence: ['repo:src/sess_mgr.c:44-52'],
        },
        source_evidence: ['repo:src/sess.c:138-149'],
        evidence_quotes: [{ ref: 'repo:src/sess.c:138-149', snippet: 'free(sess->auth_ctx);' }],
        instrumentation: {
          points: [{ id: 'INJ-001', kind: 'race_window_delay', repo_id: 'repo', path: 'src/sess.c', symbol: 'session_TimerCb', action: '释放后注入 50ms 延迟', observe: 'ASAN 捕获 UAF' }],
        },
      },
    }],
  }])
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true, details }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'risk', id: 'U-CONC/rec-001' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  const rendered = JSON.stringify(nodes)
  for (const expected of [
    '回调解引用已释放内存导致进程崩溃',
    '注入 50ms 延迟并发回包后 ASAN 捕获 heap-use-after-free',
    '底层传输库 disconnect 是否同步排空在途回调在冻结范围外',
    '[INJ-001] src/sess.c · session_TimerCb：释放后注入 50ms 延迟（观测：ASAN 捕获 UAF）',
    'Timer 线程释放 sess->auth_ctx',
    '接收线程回调解引用 sess->auth_ctx',
    '待动态实锤', '时序并发', 'CTX-001', 'DTS20260001',
    '上游 Caller 反证', '未发现阻断反证', '1 层调用链', '上层 sess_close 未持回调排空锁即触发清理',
  ]) {
    assert.ok(rendered.includes(expected), `missing expected risk detail text: ${expected}`)
  }
  assert.ok(nodes.some(node => node.type === 'p' && metricsText(node) === 'src/sess.c:138-149'))
  for (const forbidden of ['风险说明未提供', '具体影响未提供', '预期行为尚未记录', '置信度 未提供', '尚无验证结论']) {
    assert.ok(!rendered.includes(forbidden), `unexpected legacy placeholder: ${forbidden}`)
  }
})

test('source-first create form disables unsupported analysis options', async () => {
  const form = { repository: 'repo', target: 'sample', source_scope_text: 'sample.c', asset_ids: [], scenario: 'module-analysis', mode: 'depth', provider_id: 'pangea-opencode' }
  const states = { 1: { compatibility: { compatible: true }, capabilities: { workflow_versions: ['source-first-v1'], repositories: ['repo'] }, acp_providers: [{ id: 'pangea-opencode', registered: true }] }, 16: { type: 'create' }, [panelSlot.createForm]: form }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  for (const value of ['coverage-analysis', 'risk-analysis', 'branch-analysis']) assert.equal(nodes.find(n => n.props['data-scenario'] === value).props.disabled, true)
  assert.ok(!nodes.some(n => n.props['aria-label'] === '分析模式'))
  assert.ok(!nodes.some(n => n.type === 'option' && ['speed', 'depth'].includes(n.props.value)))
})


test('short case detail renders variants without unit notes or context navigation', async () => {
  const { sourceFirstProjection } = await import('../src/source-first-projection.js')
  const details = sourceFirstProjection([{ action_id: 'run:a', task: { unit_id: 'a' }, stage: 'unit_analysis', status: 'accepted', records: [
    { record_id: 'c', kind: 'test_case', body: { case_id: 'TC-1', entry: '共用操作', variants: [{ input: 'sha256', expected: '连接成功' }] } },
    { record_id: 'n', kind: 'note', body: '# 共用操作\nconnect --digest sha256' },
    { record_id: 'f', kind: 'flow', body: { flow_id: 'F-1', title: '连接流程', paths: [{ case_ids: ['TC-1'] }] } },
  ] }])
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true, details }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'case', id: 'a/c' } }
  let index = 0, nextScreen
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, value => { if (key === 16) nextScreen = value }] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  const rendered = JSON.stringify(nodes)
  for (const text of ['参数变体', 'sha256', '连接成功']) assert.ok(rendered.includes(text), text)
  for (const text of ['本分析单元说明', '关联上下文', '未解析的关联引用', '未记录观察点']) assert.ok(!rendered.includes(text), text)

})

test('analysis request excludes retired inputs from an existing draft and preserves active inputs', async () => {
  const client = await loadClientExports()
  const form = { repository: 'repo', target: 'auth', source_scope_text: 'src/auth.c\ninclude/auth.h', context_scope_text: 'test/auth.c\ndocs/usage.md', flow_baseline: { run_id: 'old-run', version_id: 'old-version' }, asset_ids: ['requirement'], provider_id: 'pangea-opencode' }
  const original = structuredClone(form)
  const request = client.buildAnalysisRequest(form)
  assert.equal(request.repository, 'repo')
  assert.equal(request.target, 'auth')
  assert.deepEqual(Array.from(request.source_scope), ['src/auth.c', 'include/auth.h'])
  assert.deepEqual(Array.from(request.asset_ids), ['requirement'])
  assert.equal(request.provider_id, 'pangea-opencode')
  assert.equal(Object.hasOwn(request, 'context_scope'), false)
  assert.equal(Object.hasOwn(request, 'flow_baseline'), false)
  assert.deepEqual(form, original)
})


test('run diagnostics remain attached to their selected Run and zero risks do not inherit other warnings', async () => {
  const c = await loadClientExports()
  assert.equal(c.collectionWarning({ status: 'warning', count_checks: {} }, 'risks'), false)
  assert.equal(c.collectionWarning({ count_checks: { risks: { status: 'mismatch' } } }, 'risks'), true)
  const task = { run_id: 'A' }, run = { run_id: 'A' }
  for (const type of ['tasks', 'home', 'create', 'environment']) assert.equal(c.showRunHealth({ type }, task, run, 'analysis'), false)
  assert.equal(c.showRunHealth({ type: 'risks' }, task, run, 'analysis'), true)
  assert.equal(c.showRunHealth({ type: 'risks' }, task, { run_id: 'B' }, 'analysis'), false)
  assert.equal(c.showRunHealth({ type: 'risks' }, task, run, 'execution'), false)
})

test('record renderer makes tables and JSON fields readable without HTML execution', async () => {
  const c = await loadClientExports()
  const tree = c.renderReadableBody('# 说明\n| 条件 | 结果 |\n| --- | --- |\n| A | B |\n<script>alert(1)</script>')
  const nodes = []
  const visit = n => { if (Array.isArray(n)) n.forEach(visit); else if (n?.children) { nodes.push(n); visit(n.children) } }
  visit(tree)
  assert.ok(nodes.some(n => n.type === 'table'))
  assert.ok(nodes.some(n => n.type === 'h2' && n.children.includes('说明')))
  assert.ok(nodes.some(n => n.props.role === 'region' && n.props.tabIndex === 0 && n.props['aria-label'] === '条件、结果'))
  assert.ok(nodes.filter(n => n.type === 'th').every(n => n.props.scope === 'col'))
  assert.ok(nodes.every(n => !n.props?.dangerouslySetInnerHTML && n.type !== 'script'))
  assert.ok(JSON.stringify(tree).includes('<script>alert(1)</script>'))
  assert.equal(c.renderReadableBody('{"title":"条件","gap":"需要连接"}').type, 'dl')
  assert.equal(c.artifactLabel('C:\\run\\inputs\\source-index.json'), '源码索引')
})

test('record prose keeps paragraphs, nested lists, quotes and code semantically separate', async () => {
  const client = await loadClientExports()
  const tree = client.renderReadableBody('# 阶段说明\n第一行\n第二行\n\n### 操作步骤\n3. 准备输入\n   - 子条件 A\n   - 子条件 B\n7. 验证结果\n\n> 仅使用已保存记录\n>\n> 不推断执行成功\n\n```text\n<script>raw()</script>\n1. not a list\n```')
  const nodes = descendants(tree)
  const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node?.children ?? []).map(text).join('')
  assert.ok(nodes.some(node => node.type === 'p' && text(node) === '第一行\n第二行'))
  const ordered = nodes.find(node => node.type === 'ol')
  assert.equal(ordered.props.start, 3)
  assert.deepEqual(Array.from(ordered.children[0], node => node.props.value), [3, 7])
  assert.ok(descendants(ordered.children[0][0]).some(node => node.type === 'ul' && text(node) === '子条件 A子条件 B'))
  const quote = nodes.find(node => node.type === 'blockquote')
  assert.equal(descendants(quote).filter(node => node.type === 'p').length, 2)
  assert.ok(nodes.some(node => node.type === 'h4' && text(node) === '操作步骤'))
  assert.equal(text(nodes.find(node => node.type === 'pre')), '<script>raw()</script>\n1. not a list')
  assert.ok(nodes.every(node => node.type !== 'script' && !node.props.dangerouslySetInnerHTML))
})

test('record fields retain literal scalar values and distinguish empty values from missing fields', async () => {
  const client = await loadClientExports()
  const value = { count: 0, enabled: false, nullable: null, literal: '["keep as text"]', markdown: '**literal**', nested: { path: 'src/a.c', empty: '' }, list: [false, 0, null], noItems: [], noFields: {} }
  const before = JSON.stringify(value)
  const tree = client.renderReadableBody(value), nodes = descendants(tree)
  const values = nodes.filter(node => node.props.className === 'pangea-reader-value').flatMap(node => node.children)
  for (const expected of ['0', 'false', 'null', '["keep as text"]', '**literal**', 'src/a.c', '', '[]', '{}']) assert.ok(values.includes(expected), expected)
  assert.equal(nodes.filter(node => node.type === 'dl').length, 2)
  assert.equal(JSON.stringify(value), before)
  assert.equal(nodes.filter(node => node.type === 'strong').length, 0)
})

test('record narrative fields use prose blocks while evidence and prototype-named fields stay literal', async () => {
  const client = await loadClientExports()
  const body = JSON.parse('{"summary":"## 范围\\n- 检查状态\\n- 记录输出","constructor":"original","__proto__":"original prototype","snippet":{"status":"pass"},"description":"[1,2]"}')
  const before = JSON.stringify(body), nodes = descendants(client.renderReadableBody(body))
  assert.ok(nodes.some(node => node.type === 'h3' && node.children.includes('范围')))
  assert.ok(nodes.some(node => node.type === 'ul'))
  assert.ok(nodes.some(node => node.type === 'dt' && node.children.includes('constructor')))
  assert.ok(nodes.some(node => node.type === 'dt' && node.children.includes('__proto__')))
  assert.ok(nodes.some(node => node.type === 'code' && node.children.includes('{\n  "status": "pass"\n}')))
  assert.ok(nodes.some(node => node.type === 'p' && node.children.includes('[1,2]')))
  assert.equal(JSON.stringify(body), before)
})

test('record long prose and complex collections span the content width while short values retain paired labels', async () => {
  const client = await loadClientExports()
  const body = { summary: '## 验证范围\n正文内容', count: 0, tags: ['one', 'two'], evidence: [{ path: 'src/test.c', line: 8, note: '原样说明' }], sequence: ['one', 'two', 'three'], detail: { title: '标题', line: 8, note: '备注' } }
  const nodes = descendants(client.renderReadableBody(body))
  const field = label => nodes.find(node => String(node.props.className).split(' ').includes('pangea-reader-field') && node.children[0]?.children.includes(label))
  for (const label of ['总结', '依据', 'sequence', 'detail']) assert.match(field(label).props.className, /pangea-reader-field-block/)
  for (const label of ['count', 'tags', '行号', '备注']) assert.doesNotMatch(field(label).props.className, /pangea-reader-field-block/)
  assert.equal(metricsText(field('行号')), '行号8')
  assert.equal(metricsText(field('备注')), '备注原样说明')
})

test('record table preserves escaped pipes and renders inline emphasis with column alignment', async () => {
  const client = await loadClientExports()
  const nodes = descendants(client.renderReadableBody('| 条件 | 结果 |\n| :--- | ---: |\n| **A** \\| B | `a|b` |'))
  const cells = nodes.filter(node => node.type === 'td')
  assert.equal(cells.length, 2)
  assert.equal(cells[1].props.style.textAlign, 'right')
  assert.ok(descendants(cells[0]).some(node => node.type === 'strong' && node.children.includes('A')))
  assert.ok(descendants(cells[1]).some(node => node.type === 'code' && node.children.includes('a|b')))
})

test('task filters can reset a no-results state without changing the selected task', async () => {
  let index = 0
  const states = {
    1: { compatibility: { compatible: true }, tasks: { items: [
      { task_id: 'T-1', title: '较旧 CPU 分析', repository: 'demo', status: 'completed', updated_at: '2026-09-20T08:00:00Z' },
      { task_id: 'T-2', title: '较新 CPU 分析', repository: 'demo', status: 'needs_attention', updated_at: '2026-09-24T08:00:00Z' },
      { task_id: 'T-3', title: 'TLS 握手检查', repository: 'demo', status: 'completed', updated_at: '2026-09-23T08:00:00Z' },
      { task_id: 'T-4', title: '请求队列分析', repository: 'demo', status: 'running', execution_status: 'running', updated_at: '2026-09-22T08:00:00Z' },
      { task_id: 'T-5', title: '配置回归分析', repository: 'demo', status: 'stopped', updated_at: '2026-09-21T08:00:00Z' },
    ] } },
    5: 'T-1', 6: '', 7: '全部',
  }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    return [Object.hasOwn(states, key) ? states[key] : initial, value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  let nodes = render()
  const rowTitles = () => nodes.filter(n => n.type === 'tr' && n.props.className === 'pangea-task-row')
    .map(row => metricsText(descendants(row).find(n => n.type === 'button' && n.props.className === 'b03-task-title')))
  assert.deepEqual(rowTitles(), ['较新 CPU 分析', 'TLS 握手检查', '请求队列分析', '配置回归分析', '较旧 CPU 分析'], 'default task order follows most recent update')
  const statusFilter = nodes.find(n => n.type === 'button' && n.children.includes('需要处理'))
  assert.ok(statusFilter)
  statusFilter.props.onClick()
  assert.equal(states[7], 'needs_attention')
  nodes = render()
  assert.deepEqual(rowTitles(), ['较新 CPU 分析'], 'status filters keep matching rows')
  nodes.find(n => n.props.id === 'pangea-task-search').props.onChange({ target: { value: 'missing' } })
  assert.equal(states[6], 'missing')
  nodes = render()
  assert.ok(nodes.some(n => n.type === 'h2' && n.children.includes('没有找到匹配的任务')))
  nodes.find(n => n.type === 'button' && n.children.includes('清除筛选')).props.onClick()
  assert.equal(states[6], '')
  assert.equal(states[7], '全部')
  assert.equal(states[5], 'T-1')
  nodes = render()
  assert.deepEqual(rowTitles(), ['较新 CPU 分析', 'TLS 握手检查', '请求队列分析', '配置回归分析', '较旧 CPU 分析'])
  assert.ok(nodes.some(n => n.props['aria-label'] === '搜索分析任务'))
  assert.ok(nodes.some(n => n.type === 'span' && n.props.className === 'b03-task-sort' && n.children.includes('按最近更新排序')))
})

test('successful empty task catalog presents the first-use creation action and exact three-step guide', async () => {
  let index = 0
  const states = { 1: { compatibility: { compatible: true }, tasks: { items: [], total: 0 }, runs: { items: [] } }, 16: { type: 'tasks' } }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  const nodes = render()
  const steps = nodes.find(node => node.props.className === 'b03-task-first-use-steps')
  assert.ok(steps)
  const stepCards = descendants(steps).filter(node => node.type === 'div' && node !== steps)
  assert.equal(stepCards.length, 3)
  assert.deepEqual(stepCards.map(card => descendants(card).find(node => node.type === 'strong')?.children[0]), ['确定目标', '补充资料', '查看结果'])
  assert.deepEqual(stepCards.map(card => descendants(card).find(node => node.type === 'p')?.children[0]), [
    '明确要分析的模块与源码范围。', '按需加入需求、设计和历史缺陷。', '在运行过程中查看阶段与产物。',
  ])
  assert.ok(nodes.some(node => node.type === 'h1' && node.children.includes('分析任务')))
  assert.ok(nodes.some(node => node.type === 'button' && node.children.includes('新建分析')))
  assert.ok(!nodes.some(node => node.type === 'button' && node.children.includes('添加仓库')))
  assert.ok(!nodes.some(node => node.props.className === 'b03-task-metrics' || node.props.className === 'b03-task-breadcrumb'))
  const createActions = nodes.filter(node => node.type === 'button' && node.children.includes('新建分析'))
  assert.equal(createActions.length, 2, 'the header action and first-use card action both remain visible as in the locked prototype')
  for (const action of createActions) {
    action.props.onClick()
    assert.equal(states[16].type, 'create')
    states[16] = { type: 'tasks' }
  }
})

test('task rows open their own Run and keep unlinked Runs in a read-only route', async () => {
  let index = 0
  const states = {
    1: {
      compatibility: { compatible: true },
      tasks: { items: [{ task_id: 'T-1', title: 'CPU分析', repository: 'dperf', target: 'CPU边界', run_id: 'run-23', status: 'completed' }] },
      runs: { items: [
        { run_id: 'run-23', task_id: 'T-1', target: 'CPU边界' },
        { run_id: 'run-18', target: 'CPU计时边界', repository: 'dperf' },
      ] },
    },
    4: null,
    5: undefined,
    16: { type: 'tasks' },
  }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const selectedTasks = []
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) }, selectTask(id) { selectedTasks.push(id) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  let nodes = render()
  const ownRun = nodes.find(node => node.type === 'button' && node.props.className === 'b03-task-run' && node.props['aria-label']?.includes('RUN 23'))
  assert.ok(ownRun)
  ownRun.props.onClick()
  assert.equal(states[4], 'run-23')
  assert.equal(states[5], 'T-1')
  assert.equal(states[16].type, 'workflow', 'the task row Run control opens the promised execution view')

  states[16] = { type: 'tasks' }
  nodes = render()
  nodes.find(node => node.type === 'button' && node.props.className === 'b03-task-title').props.onClick()
  assert.equal(states[4], 'run-23')
  assert.equal(states[5], 'T-1')
  assert.equal(states[16].type, 'overview', 'opening the task title retains its overview route')

  states[5] = undefined
  states[4] = null
  states[16] = { type: 'tasks' }
  nodes = render()
  const unlinked = nodes.find(node => node.type === 'button' && node.children.includes('查看运行'))
  assert.ok(unlinked)
  unlinked.props.onClick()
  assert.equal(states[4], 'run-18')
  assert.equal(states[5], undefined)
  assert.equal(states[16].type, 'run-record')
  assert.equal(selectedTasks.at(-1), undefined)
})

test('unlinked Run opens a read-only record from the selected frozen snapshot', async () => {
  let index = 0
  let selectedScreen
  const current = {
    run_id: 'run-18', data_root: '/workspace/data', repository: 'dperf', target: 'CPU计时边界分析',
    lifecycle_status: 'complete', phase: 'COMPLETE', terminal: true, partial_delivery: true,
    report_available: true, delivery_integrity: { status: 'partial' },
    publication: { state: 'partial' },
    analysis_settings: { scenario: 'module-analysis', mode: 'standard' },
    started_at: '2026-09-20T07:47:00.000Z', ended_at: '2026-09-20T08:08:06.000Z',
    input_materials: [], artifacts: { report_md: 'data/report.md' },
    details: { business_flows: [{ flow_id: 'F-1', title: 'CPU读取' }], test_cases: [{ test_case_id: 'TC-1', title: '读取边界' }], risks: [], evidence: [], review_issues: [],
      notes: [{ kind: 'summary', source_record: { kind: 'summary', record_id: 'summary-18', revision: 2, status: 'accepted', body: { summary: 'CPU 使用率分析摘要。' } } }] },
    workflow: { units: [], unresolved: [{ id: 'CL-03', message: '跨周期状态重置的补充依据尚未完成。' }] }, analysis: { total: 1, completed: 1 },
  }
  const states = {
    0: { data_root: '/workspace/data', current },
    1: { compatibility: { compatible: true }, tasks: { items: [] }, runs: { items: [{ run_id: 'run-18', target: current.target }] } },
    4: 'run-18', 5: undefined, 16: { type: 'run-record' },
  }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace', sessionId: 'test-session' }, visible: true }); return descendants(panel.type(panel.props)) }
  let nodes = render()
  const record = nodes.find(node => node.type === 'div' && node.props['aria-label'] === '运行记录 · 只读')
  assert.ok(record)
  assert.equal(record.props['data-run-id'], 'run-18')
  assert.equal(record.props['data-task-id'], '')
  assert.equal(record.props['aria-readonly'], 'true')
  assert.ok(nodes.some(node => node.type === 'h1' && node.children.includes('CPU计时边界分析')))
  assert.equal(nodes.find(node => node.type?.name === 'TaskInfoAction').props.current.run_id, 'run-18')
  assert.ok(!nodes.some(node => node.props.className === 'b03-run-record-breadcrumb'))
  assert.ok(nodes.some(node => node.type === 'strong' && node.children.includes('此运行未关联分析任务')))
  assert.ok(nodes.some(node => node.type === 'p' && node.children.includes('可阅读保留的运行记录、冻结输入与交付摘要。')))
  assert.ok(nodes.some(node => node.type === 'section' && node.props['aria-label'] === '运行结果'))
  assert.ok(nodes.some(node => node.type === 'section' && node.props['aria-label'] === '冻结输入'))
  assert.ok(nodes.some(node => node.type === 'dd' && node.children.includes('9 月 20 日 15:47')))
  assert.equal(nodes.filter(node => typeof node.type === 'string' && /^h[1-6]$/.test(node.type) && metricsText(node) === 'CPU计时边界分析').length, 1, 'the run title appears once in the page hierarchy')
  assert.ok(nodes.some(node => node.type === 'p' && node.children.includes('CPU 使用率分析摘要。')))
  assert.ok(nodes.some(node => node.type === 'p' && node.props.className === 'b03-run-record-summary-meta' && node.children.includes('RUN 18 · 已完成 · 模块分析')))
  assert.ok(!nodes.some(node => node.type === 'button' && ['停止 Run', '继续分析', '查看分析报告', '打开 HTML 报告'].includes(node.children[0])))
  const backButton = nodes.find(node => node.type === 'button' && node.props['aria-label'] === '返回任务列表')
  assert.ok(backButton)
  backButton.props.onClick()
  assert.equal(states[16].type, 'tasks')
})

test('unlinked Run result links preserve run identity and require readable results', async () => {
  let index = 0
  const current = { run_id: 'historical-run', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
    details: { business_flows: [], test_cases: [], risks: [], evidence: [] }, workflow: { steps: [], actions: [], units: [] },
    reader_health: { collection_status: { test_cases: 'readable' } } }
  const states = { 0: { data_root: '/workspace/data', current },
    1: { compatibility: { compatible: true }, tasks: { items: [] }, runs: { items: [{ run_id: current.run_id }] } },
    4: current.run_id, 5: undefined, 16: { type: 'run-record' } }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) }, selectTask() { assert.fail('history navigation must not create or select a task') } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  for (const [label, target] of [['查看运行过程', 'workflow'], ['查看测试用例', 'cases']]) {
    states[16] = { type: 'run-record' }
    const nodes = render(), button = nodes.find(node => node.type === 'button' && node.children.includes(label))
    assert.ok(button)
    assert.equal(button.props.disabled, false, 'a readable empty collection still has a valid empty-state view')
    button.props.onClick()
    assert.equal(states[16].type, target)
    assert.equal(states[4], current.run_id)
    assert.equal(states[5], undefined)
    assert.ok(!nodes.some(node => node.type === 'button' && ['停止', '继续分析', '重试停止'].some(text => node.children.includes(text))))
    if (target === 'workflow') assert.ok(!render().some(node => node.type === 'button' && ['停止', '继续分析', '重试停止'].some(text => node.children.includes(text))))
  }
  for (const health of [{ collection_status: { test_cases: 'unavailable' } }, { collection_status: { test_cases: 'readable' }, count_checks: { test_cases: { status: 'mismatch' } } }]) {
    states[16] = { type: 'run-record' }
    current.reader_health = health
    const nodes = render()
    assert.equal(nodes.find(node => node.type === 'button' && node.children.includes('查看测试用例')).props.disabled, true)
    assert.equal(nodes.find(node => node.type === 'button' && node.children.includes('查看运行过程')).props.disabled, false)
  }
  states[0] = { data_root: '/workspace/data', current: null }
  const unavailable = render().filter(node => node.type === 'button' && ['查看运行过程', '查看测试用例'].some(text => node.children.includes(text)))
  assert.equal(unavailable.length, 2)
  assert.ok(unavailable.every(node => node.props.disabled))
})

test('overview status variants separate analysis quality from test execution and gate continuation', async () => {
  const variants = [
    { lifecycle_status: 'complete', terminal: true, publication: { state: 'final' }, delivery_integrity: { status: 'complete' }, report_available: true, taskStatus: 'completed', canResume: false, expected: '分析结果已就绪', report: true },
    { lifecycle_status: 'running', terminal: false, publication: { state: 'draft' }, delivery_integrity: { status: 'incomplete' }, taskStatus: 'running', canResume: false, expected: '分析正在运行', report: false },
    { lifecycle_status: 'running', terminal: false, needsUser: true, executionStatus: 'paused', publication: { state: 'draft' }, delivery_integrity: { status: 'incomplete' }, taskStatus: 'needs_attention', canResume: true, expected: '修正结果等待你的决定', report: false,
      correctionActions: [{ stage: 'targeted_closure', correction_id: 'CL-01', status: 'accepted' }, { stage: 'targeted_closure', correction_id: 'CL-02', status: 'accepted' }, { stage: 'targeted_closure', correction_id: 'CL-03', status: 'paused' }] },
    { lifecycle_status: 'attention_required', terminal: true, publication: { state: 'draft' }, delivery_integrity: { status: 'incomplete' }, taskStatus: 'needs_attention', canResume: true, expected: '修正结果等待你的决定', report: false },
    { lifecycle_status: 'stopped', terminal: true, completed: 4, publication: { state: 'draft' }, delivery_integrity: { status: 'incomplete' }, taskStatus: 'stopped', canResume: true, expected: '本次运行已停止', report: false },
  ]
  let index = 0
  const states = {}
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const task = { provider: 'pangea-nga', task_id: 'task-23', title: 'CPU 使用率计算分析', target: 'CPU 使用率计算', repository: 'dperf', data_root: '/workspace/data', run_id: 'run-23' }
  for (const variant of variants) {
    const current = {
      run_id: 'run-23', data_root: '/workspace/data', target: task.target, repository: task.repository,
      scenario: 'module-analysis', lifecycle_status: variant.lifecycle_status, terminal: variant.terminal, needs_user: variant.needsUser ?? false,
      publication: variant.publication, delivery_integrity: variant.delivery_integrity,
      report_available: variant.report, partial_delivery: false,
      analysis_settings: { scenario: 'module-analysis', mode: 'standard' },
      analysis: { total: 6, completed: variant.completed ?? (variant.terminal ? 6 : 4) },
      details: { business_flows: [{ flow_id: 'F-1', title: 'CPU path' }], risks: [{ risk_id: 'R-1', title: 'Boundary' }],
        test_cases: [{ test_case_id: 'TC-1', title: 'Boundary input', summary: 'Check boundary', linked_risk_ids: ['R-1'] }], evidence: [], review_issues: [] },
      workflow: { units: [{ unit_id: 'U-1' }], actions: variant.correctionActions ?? [], unresolved: variant.needsUser || variant.lifecycle_status === 'attention_required' ? [{ code: 'U-1', message: '跨周期状态依据仍待补齐' }] : [] },
      semantic_review: { method: 'independent_verified', verdict: 'PASS' },
      artifacts: variant.report ? { report_html: '/workspace/data/report.html' } : {},
    }
    states[0] = { data_root: '/workspace/data', current, executor_runs: [] }
    states[1] = { compatibility: { compatible: true }, selected_task_id: task.task_id, tasks: { items: [{ ...task, status: variant.taskStatus, execution_status: variant.executionStatus ?? variant.taskStatus, can_resume: variant.canResume }] }, runs: { items: [{ run_id: task.run_id, task_id: task.task_id }] } }
    states[4] = task.run_id
    states[5] = task.task_id
    states[16] = { type: 'overview' }
    index = 0
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    assert.ok(nodes.some(node => node.type === 'h2' && node.children.includes(variant.expected)), variant.expected)
    const statusBlock = nodes.find(node => String(node.props.className).split(' ').includes('b03-overview-hero'))
    const statusHint = metricsText(descendants(statusBlock).find(node => node.type === 'p'))
    assert.ok(statusHint)
    assert.equal(nodes.filter(node => node.type === 'p' && metricsText(node) === statusHint).length, 1, 'missing summary must not repeat the status hint as analysis narrative')
    const texts = nodes.flatMap(node => node.children.filter(child => typeof child === 'string'))
    if (variant.lifecycle_status === 'running' && !variant.needsUser) {
      assert.ok(texts.some(value => value.includes('已接受 4 / 6 个源码单元')))
      assert.ok(!texts.some(value => value.includes('0 条设计用例')))
    } else if (variant.lifecycle_status === 'stopped') {
      assert.ok(texts.some(value => value.includes('已接受 4 / 6 个源码单元') && value.includes('检查点已保存')))
    } else {
      assert.ok(texts.some(value => value.includes('用例已设计') && value.includes(variant.report ? '查看报告核对实测结果' : '正式报告尚不可用')), texts.join(' | '))
      assert.ok(!texts.some(value => value.includes('0 条执行结果已回传')))
    }
    if (variant.needsUser) assert.ok(texts.some(value => value.includes('2 项修正已完成，还有 1 项待处理')), texts.join(' | '))
    const qualityVerdict = nodes.find(node => node.props?.['aria-label']?.startsWith('质量结论：'))
    assert.equal(qualityVerdict?.props['aria-label'] ?? null,
      variant.terminal ? '质量结论：PASS（审查者结论）' : null,
      'quality verdict is shown accessibly only for a terminal run')
    assert.ok(!texts.some(value => /已通过测试/.test(value)), 'quality verdict must not claim the test case passed')
    assert.equal(nodes.some(node => node.type === 'button' && node.children.includes('查看分析报告')), variant.report)
    assert.equal(nodes.some(node => node.type === 'button' && node.children.includes('继续分析')), variant.canResume)
    if (variant.needsUser) assert.ok(!nodes.some(node => node.type === 'button' && node.children.includes('停止 Run')))
    if (variant.lifecycle_status === 'attention_required') assert.ok(JSON.stringify(nodes).includes('跨周期状态依据仍待补齐'))
  }
})

test('task list distinguishes loading and request failure from a successful first-use empty result', async () => {
  for (const scenario of [
    { name: 'loading', workbench: undefined, workbenchError: undefined, expectedRole: 'status', expectedMessage: '正在读取分析任务…' },
    { name: 'request failure', workbench: undefined, workbenchError: 'fixture backend unavailable', expectedRole: 'alert', expectedMessage: '任务列表暂不可用，请重试同步。' },
  ]) {
    let index = 0
    const states = { 0: { runs: [{ run_id: 'waiting-on-catalog' }] }, 1: scenario.workbench, 3: scenario.workbenchError }
    const client = await loadClientExports({ ...fakeReact(), useState(initial) {
      const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
      if (!Object.hasOwn(states, key)) states[key] = initial
      return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
    } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    assert.ok(nodes.some(n => n.props.role === scenario.expectedRole && n.children.includes(scenario.expectedMessage)), scenario.name)
    assert.ok(!nodes.some(n => n.children.includes('创建你的第一个分析任务')), `${scenario.name} must not claim this is a first-use empty result`)
    assert.ok(!nodes.some(n => n.props.className === 'b03-task-first-use-steps'), `${scenario.name} must not show the first-use steps`)
    assert.ok(!nodes.some(n => n.children.includes('全部 0') || String(n.props.className).includes('b03-unlinked-runs')),
      'an unfinished catalog cannot classify runs or claim the workspace is empty')
    if (scenario.name === 'loading') {
      assert.equal(nodes.find(n => n.type === 'button' && n.children.includes('新建分析')).props.disabled, true)
    }
  }
})

test('create form explains the next missing requirement and enables only a ready task', async () => {
  let index = 0
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['demo'] }, acp_providers: [{ id: 'agent', label: 'Agent', registered: true }] }, 16: { type: 'create', createStep: 4 } }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  assert.ok(render().some(n => n.props.id === 'pangea-create-hint' && n.children.includes('请先选择源码仓库。')))
  states[panelSlot.createForm] = { ...states[panelSlot.createForm], repository: 'demo' }
  assert.ok(render().some(n => n.props.id === 'pangea-create-hint' && n.children.includes('请填写本次分析目标。')))
  states[panelSlot.createForm] = { ...states[panelSlot.createForm], target: 'TLS', provider_id: 'agent', source_scope_text: 'tls' }
  states[panelSlot.scopePreview] = scopePreviewFixture(states)
  states[panelSlot.analysisAgentModels] = { cwd: '/workspace', provider_id: 'agent', status: 'ready', catalog: { catalog_id: 'receipt', provider_id: 'agent', current_model: 'native', models: [{ id: 'native', label: 'Native' }] } }
  const nodes = render()
  assert.equal(nodes.find(n => n.type === 'button' && n.children.includes('创建并开始分析')).props.disabled, false)
  assert.ok(!nodes.some(n => n.props.id === 'pangea-create-hint'))
})


for (const body of [
  { preconditions: ['ready'], steps: [{ action: 'connect now', expected: 'connected response' }] },
  { precondition: ['ready'], test_steps: [{ step: 'connect now', expected: 'connected response' }], expected_results: ['global expectation'] },
]) test('case detail renders canonical and existing alias steps as paired table cells', async () => {
  const { sourceFirstProjection } = await import('../src/source-first-projection.js')
  const details = sourceFirstProjection([{ stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' }, records: [{ record_id: 'c', kind: 'test_case', body }] }])
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true, details }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'case', id: 'u/c' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  const table = nodes.find(node => node.type === 'table' && JSON.stringify(node).includes('connect now'))
  assert.ok(table)
  const cells = descendants(table).filter(node => node.type === 'td')
  assert.ok(cells.some(node => node.children.includes('connect now')))
  assert.ok(cells.some(node => node.children.includes('connected response')))
})

test('path-only flow renders complete entry and path content without inventing graph nodes', async () => {
  const body = { flow_id: 'F2', title: 'TLS flow', trigger: 'bad key', entry_points: ['connect --tls'], paths: [{ path_id: 'P2', steps: [{ action: 'connect', expected: 'handshake rejected' }], cleanup: 'disconnect now' }] }
  const { sourceFirstProjection } = await import('../src/source-first-projection.js')
  const details = sourceFirstProjection([{ stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' }, records: [{ record_id: 'f', kind: 'flow', body }] }])
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true, details }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  const pathView = nodes.find(node => node.props['aria-label'] === '业务路径阅读')
  assert.ok(pathView)
  const rendered = JSON.stringify(pathView)
  for (const text of ['connect --tls', 'handshake rejected', 'disconnect now']) assert.ok(rendered.includes(text))
  assert.ok(JSON.stringify(nodes).includes('暂不能据此绘制流程图'))
})

async function caseMetricsView(records, gaps, screen, windowProperties = {}) {
  const { sourceFirstProjection, coverageSummary, caseQualitySummary } = await import('../src/source-first-projection.js')
  const details = sourceFirstProjection([{ stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' }, records }])
  details.coverage_gaps = gaps
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', scenario: 'coverage-analysis', lifecycle_status: 'complete', terminal: true, details,
    coverage_summary: coverageSummary(details.test_cases, gaps), case_quality_summary: caseQualitySummary(details.test_cases) }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: screen }
  const before = JSON.stringify({ current, task })
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); if (!(key in states)) states[key] = typeof initial === 'function' ? initial() : initial; return [states[key], update => { states[key] = typeof update === 'function' ? update(states[key]) : update }] } }, undefined, undefined, windowProperties)
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const expand = node => {
    if (Array.isArray(node)) return node.map(expand)
    if (node?.type === client.ResultDrawer) return expand(node.type({ ...node.props, children: node.children }))
    return node?.children ? { ...node, children: node.children.map(expand) } : node
  }
  const render = () => { index = 0; return descendants(expand(panel.type(panel.props))) }
  let nodes = render()
  const initialNodes = nodes
  const button = screen.type === 'case' && nodes.find(node => node.type === 'button' && node.children.includes('拟覆盖依据 ↗'))
  if (button) { button.props.onClick(); nodes = render() }
  assert.equal(JSON.stringify({ current, task }), before)
  nodes.initial = initialNodes
  nodes.render = render
  return nodes
}

test('built coverage view shows reused branch and risk cases with separate case and gap metrics', async () => {
  const records = [
    { record_id: 'branch', kind: 'test_case', body: { title: 'Branch reuse', purpose: 'branch', coverage_refs: ['C1', 'C2'] } },
    { record_id: 'risk', kind: 'test_case', body: { title: 'Risk reuse', purpose: 'risk', coverage_refs: [{ coverage_id: 'C1' }] } },
    { record_id: 'new', kind: 'test_case', body: { title: 'Added case', purpose: 'coverage', coverage_refs: ['C1'] } },
    { record_id: 'unverified', kind: 'test_case', body: { purpose: 'coverage', coverage_refs: ['outside'] } },
  ]
  const nodes = await caseMetricsView(records, [{ coverage_id: 'C1' }, { coverage_id: 'C2' }], { type: 'coverage-cases' })
  const metrics = nodes.filter(node => node.props.className === 'b05-metric')
  for (const [label, count] of [['关联有效缺口的用例', 3], ['其中新增补测用例', 1], ['已关联有效缺口', 2]]) {
    const metric = metrics.find(node => metricsText(node).startsWith(label))
    assert.equal(descendants(metric).find(node => node.type === 'strong').children[0], count)
  }
  const rows = nodes.filter(node => node.props.className === 'b05-gap-row')
  assert.match(metricsText(rows[0]), /Branch reuse.*复用分支用例/)
  assert.match(metricsText(rows[0]), /Risk reuse.*复用风险用例/)
  assert.match(metricsText(rows[0]), /Added case.*新增补测/)
  assert.match(metricsText(rows[1]), /Branch reuse/)
  assert.match(metricsText(nodes), /全部新增补测用例：2；待核实引用：1/)
  const unknown = await caseMetricsView(records, null, { type: 'coverage-cases' })
  const unknownMetric = unknown.find(node => node.props.className === 'b05-metric' && metricsText(node).startsWith('关联有效缺口的用例'))
  assert.equal(descendants(unknownMetric).find(node => node.type === 'strong').children[0], '未知')
})

test('case review shows concrete preparation without promoting declarations into readiness metrics', async () => {
  const body = { format_version: 'behavior-test-case-v1', test_level: 'business_blackbox', execution_readiness: 'ready', readiness_reason: '已核实 CLI 与观测日志' }
  const records = [
    { record_id: 'ready', kind: 'test_case', body },
    { record_id: 'needs-setup', kind: 'test_case', body: { ...body, execution_readiness: 'needs_setup', readiness_reason: ['申请只读账号', '准备独立测试目录'] } },
    { record_id: 'graybox-unknown', kind: 'test_case', body: { ...body, test_level: 'developer_assisted', execution_readiness: 'unknown' } },
    { record_id: 'aux', kind: 'test_case', body: { ...body, test_level: 'whitebox_support' } },
  ]
  const visibleText = node => {
    if (Array.isArray(node)) return node.map(visibleText).join(' ')
    if (node?.type === 'style') return ''
    if (node?.type === 'details' && !node.props.open) return visibleText(node.children.filter(child => child?.type === 'summary'))
    return node?.children ? visibleText(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''
  }
  const overview = await caseMetricsView(records, [], { type: 'cases' })
  assert.equal(overview.some(node => node.props['aria-label'] === '黑盒与灰盒可实施性'), false)
  assert.equal(overview.some(node => node.props.className === 'b05-metric'), false)
  assert.doesNotMatch(visibleText(overview[0]), /可实施比例|25\.0%|业务行为覆盖看板|查看可实施性/)
  assert.match(visibleText(overview[0]), /申请只读账号/)
  assert.match(visibleText(overview[0]), /准备独立测试目录/)
  assert.equal(overview.some(node => node.props.className === 'pangea-case-preparation' && metricsText(node).trim() === '[]'), false)
  assert.equal(overview.some(node => String(node.props.className).split(' ').includes('good') && metricsText(node).includes('具备执行条件')), false)
  const detail = await caseMetricsView(records, [], { type: 'case', id: 'u/ready' })
  assert.doesNotMatch(visibleText(detail.initial[0]), /已核实 CLI 与观测日志|可实施性详情/)
  assert.equal(detail.initial.some(node => node.props.className === 'pangea-case-preparation-note'), false, 'an empty preparation array does not create a preparation block')
  assert.ok(detail.initial.some(node => node.type === 'details' && !node.props.open && metricsText(node).includes('已核实 CLI 与观测日志')), 'authored readiness reason remains available in a closed source disclosure')
  const setup = await caseMetricsView(records, [], { type: 'case', id: 'u/needs-setup' })
  assert.match(visibleText(setup.initial[0]), /申请只读账号/)
  assert.match(visibleText(setup.initial[0]), /准备独立测试目录/)
  const empty = await caseMetricsView([], [], { type: 'cases' })
  assert.doesNotMatch(visibleText(empty[0]), /黑盒与灰盒可实施性|可实施比例/)
  const legacy = await caseMetricsView([...records, { record_id: 'group', kind: 'test_case_group', body: 'Historical group' }], [], { type: 'cases' })
  assert.doesNotMatch(visibleText(legacy[0]), /可实施比例|20\.0%/)
})

test('closure diagnostics remain available and delivery has one primary control', async () => {
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'running' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', stage: 'closing', lifecycle_status: 'running', needs_user: true, analysis: { total: 1, completed: 1 }, details: {}, execution_progress: [{ action_id: 'closure-u', unit_id: 'u', stage: 'targeted_closure', status: 'paused', elapsed_ms: 900000, worker_turns: 2, auto_continuations: 1, finding_count: 4, modified_records: 3 }] }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'workflow' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  const progress = nodes.find(node => node.props['aria-label'] === '实际执行进度')
  assert.ok(progress)
  assert.ok(descendants(progress).some(node => node.props.className === 'badge warn' && node.children.includes('修正暂停')))
  const metrics = descendants(progress).find(node => node.type === 'dl' && node.props.className === 'pangea-correction-metrics')
  assert.deepEqual(Object.fromEntries(Array.from(metrics.children[0], row => [metricsText(row.children[0]), metricsText(row.children[1])])),
    { '累计时间': '15 分钟', 'worker 回合': '2', '自动续接': '1', '关联复核发现': '4 项', '已新增或替换记录': '3 条' })
  assert.match(JSON.stringify(progress), /不代表已解决数量/)
  assert.equal(nodes.filter(node => node.type === 'button' && node.children.includes('交付已有结果')).length, 1)
})

async function executionMetricsView(metrics, { detailRunId = 'run', screen = 'workflow' } = {}) {
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'running' }
  const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'running', quality_status: 'not_reviewed',
    analysis: { total: 1, completed: 0 }, details: {} }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] }, run: { run_id: detailRunId, execution_metrics: metrics } }, 4: 'run', 5: 'task', 16: { type: screen } }
  const before = JSON.stringify(states)
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const nodes = descendants(panel.type(panel.props))
  assert.equal(JSON.stringify(states), before, 'reading execution metrics must not change Run or quality state')
  return nodes
}

const metricsText = node => typeof node === 'string' || typeof node === 'number' ? String(node)
  : node && typeof node === 'object' && componentRenders.has(node) ? metricsText(componentRenders.get(node)())
  : (Array.isArray(node) ? node : node?.children ?? []).map(metricsText).join('')

test('workflow page mounts the shared body styles alongside its run workspace', async () => {
  const nodes = await executionMetricsView({})
  assert.ok(nodes.some(node => node.type === 'section' && node.props.className === 'pangea-ui pangea-run-workspace'))
  assert.ok(nodes.some(node => node.type === 'style' && metricsText(node).includes('.pangea-reader-field')))
})

test('risk method UI shows external observations, literal quotes, ledger and empty-narrative findings', async () => {
  const risk = { risk_id: 'u/r', display_id: 'R1', title: 'Declared risk', narrative: '', trigger: 'Declared trigger', external_observation: 'Visible external observation', evidence: [{ location: 'r:a.c:2', quote: ' * literal source comment' }] }
  for (const screen of [{ type: 'risk', id: 'u/r' }, { type: 'report' }, { type: 'risks' }]) {
    const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', analysis_profile: 'behavior-test-v2',
      analysis_scene: { presentation: { risks: true, check_ledger: true } }, artifacts: { report_md: '/data/report.md' }, report_available: true,
      details: { risks: [risk], checks: [{ projection_id: 'u/c', check_id: 'C1', lens: 'boundary', object: 'Declared object', conclusion: 'excluded', sites: ['r:a.c:2'] }] } }
    const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'completed' }
    const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: screen }
    let index = 0
    const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
    const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props)), rendered = metricsText(nodes)
    if (screen.type === 'risk') {
      assert.match(rendered, /Visible external observation/)
      assert.ok(nodes.some(node => node.type === 'pre' && metricsText(node).includes(' * literal source comment')))
    } else if (screen.type === 'report') {
      assert.match(rendered, /Declared trigger/)
      assert.doesNotMatch(rendered, /本次分析没有形成风险记录/)
    } else {
      assert.doesNotMatch(rendered, /检查账本/)
    }
  }
})

test('workflow execution metrics preserve recorded zero, missing counters and per-stage coverage', async () => {
  const stages = [
    { stage: 'unit_analysis', action_count: 2, timed_action_count: 1, unfinished_timed_action_count: 1, worker_elapsed_ms: 60000,
      worker_turns: 2, auto_continuations: 0, repair_dispatches: null, counter_action_counts: { worker_turns: 1, auto_continuations: 1, repair_dispatches: 0 } },
    { stage: 'comparison_review', action_count: 1, timed_action_count: 1, unfinished_timed_action_count: 0, worker_elapsed_ms: 1000,
      worker_turns: 1, auto_continuations: null, repair_dispatches: 0, counter_action_counts: { worker_turns: 1, auto_continuations: 0, repair_dispatches: 1 } },
  ]
  const metrics = { action_count: 3, timed_action_count: 2, unfinished_timed_action_count: 1, worker_elapsed_ms: 61000,
    worker_turns: 3, auto_continuations: 0, repair_dispatches: 0, counter_action_counts: { worker_turns: 2, auto_continuations: 1, repair_dispatches: 1 }, stages }
  const nodes = await executionMetricsView(metrics)
  const details = nodes.find(node => node.props['aria-label'] === '耗时与往返')
  assert.equal(details.type, 'details')
  assert.notEqual(details.props.open, true)
  const rows = descendants(details).filter(node => node.type === 'tr')
  assert.equal(rows.length, 4, 'one header, two stages and the recorded subtotal')
  const analysisCells = rows[1].children.flat(Infinity).filter(node => node.type === 'td')
  assert.match(metricsText(analysisCells[0]), /1 分 0 秒.*计时覆盖 1 \/ 2 个任务.*1 个任务计时未结束/)
  assert.equal(metricsText(analysisCells[1]), '2记录覆盖 1 / 2 个任务')
  assert.equal(metricsText(analysisCells[2]), '0记录覆盖 1 / 2 个任务')
  assert.equal(metricsText(analysisCells[3]), '未记录')
  const reviewCells = rows[2].children.flat(Infinity).filter(node => node.type === 'td')
  assert.equal(metricsText(reviewCells[2]), '未记录')
  assert.equal(metricsText(reviewCells[3]), '0')
  assert.match(metricsText(rows[3]), /已记录合计.*1 分 1 秒.*计时覆盖 2 \/ 3 个任务/)
  assert.match(metricsText(details), /并行 worker 的累计时间不等于整次运行耗时或模型推理时间/)
  assert.match(metricsText(details), /当前未结束回合尚未计入累计时间/)
})

test('legacy or different Run execution metrics never appear as measured zero or leak another Run', async () => {
  const metrics = { action_count: 2, timed_action_count: 0, worker_elapsed_ms: null,
    stages: [{ stage: 'unit_analysis', action_count: 2, timed_action_count: 0, worker_elapsed_ms: null, worker_turns: null, auto_continuations: null, repair_dispatches: null }] }
  for (const [value, options] of [[undefined, {}], [metrics, { detailRunId: 'another-run' }]]) {
    const nodes = await executionMetricsView(value, options)
    const details = nodes.find(node => node.props['aria-label'] === '耗时与往返')
    assert.match(metricsText(details), /未记录当前 Run 的阶段执行指标/)
    assert.ok(!descendants(details).some(node => node.type === 'table'))
  }
  const nodes = await executionMetricsView(metrics)
  const table = nodes.find(node => node.props['aria-label'] === '阶段执行指标')
  const stageRow = descendants(table).filter(node => node.type === 'tr')[1]
  const cells = stageRow.children.flat(Infinity).filter(node => node.type === 'td')
  assert.match(metricsText(cells[0]), /^未记录计时覆盖 0 \/ 2 个任务$/)
  for (const cell of cells.slice(1)) assert.equal(metricsText(cell), '未记录')
  assert.doesNotMatch(metricsText(table), /NaN|undefined|0 毫秒/)
})

test('execution diagnostics stay off the analysis overview', async () => {
  const nodes = await executionMetricsView({ stages: [] }, { screen: 'overview' })
  assert.ok(!nodes.some(node => node.props['aria-label'] === '耗时与往返'))
})

test('flow views default to text and keep historical diagrams scoped to the current task, Run and flow', async () => {
  const { find, render, requests } = await diagramWorkspace()
  assert.equal(find('流程阅读视图').props['aria-pressed'], true)
  assert.ok(find('业务流程文字阅读'))
  await find('流程图视图').props.onClick()
  assert.equal(requests.length, 0)
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  const historyVersions = () => descendants(find('历史图表版本')).filter(node => node.type === 'button')
  assert.equal(historyVersions().length, 4, 'exclude versions from another task, Run or flow')
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=functions-v2&/)
  find('流程阅读视图').props.onClick()
  render().find(node => node.props.role === 'tab' && JSON.stringify(node).includes('Initialization')).props.onClick()
  assert.equal(find('流程阅读视图').props['aria-pressed'], true)
  await find('流程图视图').props.onClick()
  assert.equal(historyVersions().length, 1)
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=functions-other-flow&/)
  assert.equal(requests.length, 1, 'already-loaded history is filtered locally when selecting a flow')
})

async function diagramWorkspace(overrides = []) {
  const views = [
    { view_id: 'functions-v2', flow_id: 'F1', profile: 'function_variables', session_id: 'function-session-2' },
    { view_id: 'functions-v1', flow_id: 'F1', profile: 'function_variables', session_id: 'function-session-1' },
    { view_id: 'archify-v2', flow_id: 'F1', type: 'sequence', session_id: 'archify-session-2' },
    { view_id: 'archify-v1', flow_id: 'F1', session_id: 'archify-session-1' },
    { view_id: 'functions-other-flow', flow_id: 'F2', profile: 'function_variables', session_id: 'other-flow-session' },
    { view_id: 'functions-old-run', flow_id: 'F1', profile: 'function_variables', run_id: 'old-run' },
    { view_id: 'functions-other-task', flow_id: 'F1', profile: 'function_variables', task_id: 'other-task' },
  ].map(view => ({ task_id: 'task', run_id: 'run', type: 'workflow', status: 'ready', available: true, ...view,
    ...overrides.find(override => override.view_id === view.view_id) }))
  const task = { task_id: 'task', run_id: 'run', status: 'complete', title: 'CPU usage', active_conversation_id: 'analysis-session',
    conversations: [{ conversation_id: 'analysis-session', session_id: 'analysis-session', kind: 'analysis' },
      ...views.filter(view => view.session_id).map(view => ({ conversation_id: view.session_id, session_id: view.session_id, kind: 'architecture' }))] }
  const nativeFlow = JSON.parse(await readFile(new URL('./fixtures/native-flow.json', import.meta.url), 'utf8'))
  const current = { run_id: 'run', details: { business_flows: [{ ...nativeFlow, flow_id: 'F1', title: 'Calculation' }, { flow_id: 'F2', title: 'Initialization' }] } }
  const states = { 0: { current }, 1: { compatibility: { compatible: true }, tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  const requests = [], opened = [], registered = [], refs = [], events = []
  let index = 0, refIndex = 0, publishContext
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
    if (!Object.hasOwn(states, key)) states[key] = typeof initial === 'function' ? initial() : initial
    return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
  }, useRef(initial) {
    return refs[refIndex++] ??= { current: initial }
  }, useEffect(effect, dependencies) {
    // Exercise the cross-panel context effect; polling is supplied by the HTTP fixture.
    if (dependencies?.includes(current) && dependencies.includes(states[1].tasks.items[0])) publishContext = effect
  } }, async (_url, options = {}) => {
    if (!options.body) return { ok: true, json: async () => ({ status: 'ok', ...states[1] }) }
    const request = JSON.parse(options.body)
    requests.push(request)
    if (request.action === 'task-conversation-create') {
      assert.equal(request.task_id, 'task')
      const conversation = { conversation_id: 'discussion-new', session_id: 'discussion-session-new', kind: 'assistant', title: request.title }
      states[1] = { ...states[1], tasks: { items: [{ ...states[1].tasks.items[0],
        active_conversation_id: conversation.conversation_id,
        conversations: [...states[1].tasks.items[0].conversations, conversation],
      }] } }
      return { ok: true, json: async () => ({ status: 'ok', session_id: conversation.session_id }) }
    }
    if (request.action === 'task-conversation-activate') {
      assert.equal(request.task_id, 'task')
      assert.ok(task.conversations.some(item => item.conversation_id === request.conversation_id))
      states[1] = { ...states[1], tasks: { items: [{ ...states[1].tasks.items[0], active_conversation_id: request.conversation_id }] } }
      return { ok: true, json: async () => ({ status: 'ok' }) }
    }
    assert.equal(request.action, 'architecture-list')
    return { ok: true, json: async () => ({ status: 'ok', views }) }
  }, event => events.push(event))
  const pages = [], ctx = { uiWorkspace: { openSession(session) { opened.push(session) } }, pangea: {
    registerPage(page) { pages.push(page) }, registerProductSession(session, page) { registered.push([session, page]) },
  }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const render = () => { index = 0; refIndex = 0; return descendants(panel.type(panel.props)) }
  const find = label => render().find(node => node.props['aria-label'] === label)
  const context = () => {
    render()
    assert.ok(publishContext, 'the analysis page must publish its right-panel context')
    publishContext()
    return events.findLast(event => event.type === 'pangea:run-context').detail
  }
  return { render, find, context, requests, opened, registered, current }
}

test('analysis record creates a separate discussion session through the companion task route', async () => {
  const workspace = await diagramWorkspace()
  const record = workspace.context()
  assert.equal(record.activeConversationKind, 'analysis')
  await record.onCreateConversation()
  assert.equal(workspace.requests.at(-1).action, 'task-conversation-create')
  assert.equal(workspace.opened.at(-1), 'discussion-session-new')
  assert.deepEqual(workspace.registered.at(-1), ['discussion-session-new', 'analysis'])
  assert.equal(workspace.context().activeConversationKind, 'assistant')
})

test('text and flowchart are the only views even with historical extra diagrams and diagnostics', async () => {
  const { find, render, requests, opened, current } = await diagramWorkspace()
  const flow = current.details.business_flows[0]
  flow.diagram_diagnostics = [
    { diagram: 'flow', message: 'flow marker' },
    { diagram: 'sequence', message: 'retired sequence marker' },
    { diagram: 'call_graph', message: 'retired calls marker' },
  ]
  const source = JSON.stringify(current)
  for (const label of ['流程图视图', '流程阅读视图', '流程图视图']) {
    const modes = descendants(find('流程展示方式')).filter(node => node.type === 'button')
    assert.deepEqual(modes.map(node => node.props['aria-label']), ['流程阅读视图', '流程图视图'])
    await find(label).props.onClick()
    const native = render().find(node => node.type?.name === 'FlowGraphView')
    assert.equal(native.props.flow, flow)
    if (label === '流程图视图') {
      assert.equal(find('历史图表（只读）').props.open, undefined)
    } else {
      assert.ok(find('业务流程文字阅读'))
      assert.ok(find('流程图示'), 'the default reader keeps the embedded flowchart')
    }
    assert.equal(find(label).props['aria-pressed'], true)
    assert.ok(!render().some(node => node.type === 'iframe'))
    const overview = render().find(node => node.props.className === 'b04-module-overview')
    assert.match(metricsText(overview), /flow marker/)
    assert.doesNotMatch(metricsText(overview), /retired|调用入口|显式调用关系/)
  }
  assert.equal(requests.length, 0, 'tab switches must not fetch history or start a diagram job')
  assert.equal(opened.length, 0)
  assert.equal(JSON.stringify(current), source, 'opening a flow preserves the authored records')
})

test('archived graph records use the saved SVG and JSON only', async () => {
  const { find, requests } = await diagramWorkspace([{ view_id: 'functions-v2', renderer: 'call-graph',
    call_graph: { title: '已归档的调用记录' } }])
  await find('流程图视图').props.onClick()
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  const history = descendants(find('历史图表记录'))
  assert.match(history.find(node => node.type === 'img').props.src, /view_id=functions-v2&format=svg&variant=verified$/)
  assert.equal(history.some(node => node.type === 'iframe' || node.type?.name === 'CallGraphView'), false)
  const downloads = history.filter(node => node.type === 'a' && node.props.download)
  assert.deepEqual(downloads.map(node => node.props.download), ['functions-v2.svg', 'functions-v2.json'])
  for (const link of downloads) {
    const params = new URL(link.props.href, 'http://localhost').searchParams
    assert.equal(params.get('format'), link.props.download.split('.').pop())
    assert.equal(params.get('download'), '1')
  }
  assert.deepEqual(requests.map(request => request.action), ['architecture-list'])
})

test('history loads only on explicit expansion and selecting versions never activates a conversation', async () => {
  const { find, render, requests, opened, registered, context } = await diagramWorkspace()
  const selectedView = () => new URL(render().find(node => node.type === 'iframe').props.src, 'http://localhost').searchParams.get('view_id')
  const versions = () => descendants(find('历史图表版本')).filter(node => node.type === 'button')
  await find('流程图视图').props.onClick()
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: false } })
  assert.equal(requests.length, 0)
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  assert.deepEqual(requests.map(request => request.action), ['architecture-list'])
  assert.equal(selectedView(), 'functions-v2')
  await versions()[1].props.onClick()
  assert.equal(selectedView(), 'functions-v1')
  assert.equal(opened.length, 0)
  assert.equal(registered.length, 0)
  assert.equal(context().activeConversationSessionId, 'analysis-session')
  await find('流程阅读视图').props.onClick()
  await find('流程图视图').props.onClick()
  assert.equal(selectedView(), 'functions-v1', 'changing the native tab preserves the chosen historical record')
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  assert.equal(requests.length, 1, 'reopening loaded history does not fetch it again')
  const viewSession = render().find(node => node.type === 'button' && node.children.includes('查看历史图表会话'))
  await viewSession.props.onClick()
  assert.equal(requests.at(-1).action, 'task-conversation-activate')
  assert.equal(requests.at(-1).conversation_id, 'function-session-1')
  assert.deepEqual(opened, ['function-session-1'])
  assert.deepEqual(registered, [['function-session-1', 'analysis']])
  assert.equal(context().activeConversationSessionId, 'function-session-1')
  assert.equal(context().phase, '历史图表记录')
  const downloads = descendants(find('历史图表记录')).filter(node => node.type === 'a' && node.props.download)
  assert.equal(downloads.length, 2)
  assert.ok(downloads.every(node => node.props.href.includes('view_id=functions-v1&')))
})

test('historical flows show the first flow by default and tabs select one flow at a time', async () => {
  const workspace = await diagramWorkspace()
  const { render } = workspace
  const cards = () => render().filter(node => node.props['data-flow-id'])
  assert.deepEqual(cards().map(node => node.props['data-flow-id']), ['F1'])
  render().find(node => node.props.role === 'tab' && JSON.stringify(node).includes('Initialization')).props.onClick()
  assert.deepEqual(cards().map(node => node.props['data-flow-id']), ['F2'])
})

test('explicit right-panel historical conversation selection locates its flow and saved version', async () => {
  const { find, render, context, opened } = await diagramWorkspace()
  await find('流程图视图').props.onClick()
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  await context().onSelectConversation('archify-session-2')
  assert.equal(find('流程图视图').props['aria-pressed'], true)
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=archify-v2&/)
  assert.ok(render().some(node => node.type?.name === 'FlowGraphView'))
  await context().onSelectConversation('archify-session-1')
  assert.equal(find('流程图视图').props['aria-pressed'], true)
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=archify-v1&/)
  assert.equal(opened.at(-1), 'archify-session-1')
  await context().onSelectConversation('other-flow-session')
  assert.ok(render().some(node => node.type === 'h2' && metricsText(node) === 'Initialization'))
  assert.ok(render().some(node => node.props.role === 'tab' && node.props['aria-selected'] === true && metricsText(node).includes('Initialization')))
  assert.equal(find('流程图视图').props['aria-pressed'], true)
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=functions-other-flow&/)
  assert.equal(context().activeConversationSessionId, 'other-flow-session')
  await context().onSelectConversation('function-session-1')
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=functions-v1&/)
  assert.equal(context().activeConversationSessionId, 'function-session-1')
})

test('old generating and failed diagram records remain read-only and never restart jobs', async () => {
  for (const status of ['generating', 'failed']) {
    const { find, render, requests, context } = await diagramWorkspace([{ view_id: 'functions-v2', available: false,
      status, execution_status: status === 'generating' ? 'running' : 'failed', validation_error: 'node_overflow: saved historical diagnostic' }])
    await find('流程图视图').props.onClick()
    await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
    const history = find('历史图表记录')
    assert.match(JSON.stringify(history), /node_overflow: saved historical diagnostic/)
    assert.match(JSON.stringify(history), /此历史记录没有可预览图/)
    assert.ok(!render().some(node => node.type === 'iframe'))
    assert.ok(!render().some(node => node.type === 'button' && node.children.some(child => ['停止生成', '生成修改版', '验证最新候选'].includes(child))))
    assert.equal(context().activeConversationKind, 'analysis')
    assert.deepEqual(requests.map(request => request.action), ['architecture-list'])
  }
})


test('v2 text-only flow is readable and branch discussion does not add risk context', async () => {
  const client = await loadClientExports()
  const run = { analysis_profile: 'behavior-test-v2', analysis_scene: { presentation: { risks: false } } }
  assert.equal(client.flowContentState({ text: '入口→拒绝或成功' }), '已有文字流程')
  assert.equal(client.riskApplicable(run), false)
  const draft = client.buildDiscussionDraft({ kind: 'case', runId: 'r', run, item: { title: '拒绝', linked_risk_ids: ['risk-1'] }, risks: [{ risk_id: 'risk-1', title: '历史风险' }] })
  assert.doesNotMatch(draft, /关联风险/)
  const record = { action_id: 'r:analysis:tls', record_id: 'flow', revision: 1 }
  const view = { workflow_version: 'source-first-v1', source_records: [record] }
  assert.equal(client.diagramIsStale(view, { workflow_version: 'source-first-v1', details: { business_flows: [{ source_record: record }] } }), false)
  assert.equal(client.diagramIsStale(view, { workflow_version: 'source-first-v1', details: { business_flows: [{ source_record: { ...record, revision: 2 } }] } }), true)
})


test('flow reader hides nested source evidence without changing stored records or other readers', async () => {
  const c = await loadClientExports()
  const body = { title: '连接流程', source_evidence: ['private.c:10-20'], nodes: [{ label: '建立连接', source_evidence: [{ path: 'nested.c', lines: [30, 40] }] }] }
  const original = JSON.stringify(body)
  const rendered = JSON.stringify(c.renderReadableBody(body, true))
  assert.ok(rendered.includes('建立连接'))
  assert.ok(!rendered.includes('private.c'))
  assert.ok(!rendered.includes('nested.c'))
  assert.ok(!rendered.includes('源码依据'))
  assert.equal(JSON.stringify(body), original)
  assert.ok(JSON.stringify(c.renderReadableBody(body)).includes('private.c'))
})

test('historical draft previews retain warnings and export the saved draft without generation controls', async () => {
  const { find, render, requests } = await diagramWorkspace([{ view_id: 'functions-v2', available: false, status: 'failed',
    preview_available: true, preview_kind: 'draft', validation_error: 'phase overlap', validation_diagnostics: [{ code: 'workflow/phase-overlap' }] }])
  await find('流程图视图').props.onClick()
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  const nodes = descendants(find('历史图表记录'))
  assert.match(JSON.stringify(nodes), /草稿：存在未解决的布局问题/)
  assert.match(JSON.stringify(nodes), /phase overlap/)
  assert.match(render().find(node => node.type === 'iframe').props.src, /variant=draft/)
  const downloads = nodes.filter(node => node.type === 'a' && node.props.download)
  assert.equal(downloads.length, 2)
  assert.ok(downloads.every(node => node.props.href.includes('variant=draft')))
  assert.deepEqual(requests.map(request => request.action), ['architecture-list'])
})

test('historical records without previews retain candidate relationships and diagnostics', async () => {
  const { find, render } = await diagramWorkspace([{ view_id: 'functions-v2', available: false, status: 'failed',
    preview_available: false, candidate_summary: { nodes: [{ id: 'caller', label: 'caller' }], edges: [{ from: 'caller', to: 'missing' }] },
    validation_error: 'missing reference' }])
  await find('流程图视图').props.onClick()
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  assert.ok(!render().some(node => node.type === 'iframe'))
  const text = JSON.stringify(find('历史图表记录'))
  assert.match(text, /此历史记录没有可预览图/)
  assert.match(text, /caller/)
  assert.match(text, /missing reference/)
})

test('unverified historical candidates preserve the last saved preview without offering verification or repair', async () => {
  const { find, render, requests } = await diagramWorkspace([{ view_id: 'functions-v2', available: false, status: 'failed',
    preview_available: true, preview_kind: 'verified', candidate_unverified: true }])
  await find('流程图视图').props.onClick()
  await find('历史图表（只读）').props.onToggle({ currentTarget: { open: true } })
  assert.match(JSON.stringify(find('历史图表记录')), /最新候选未验证；预览保留上次已保存版本/)
  assert.ok(!render().some(node => node.type === 'button' && node.children.includes('验证最新候选')))
  assert.match(render().find(node => node.type === 'iframe').props.src, /variant=verified/)
  const versions = descendants(find('历史图表版本')).filter(node => node.type === 'button')
  await versions[1].props.onClick()
  assert.match(render().find(node => node.type === 'iframe').props.src, /view_id=functions-v1&/)
  assert.deepEqual(requests.map(request => request.action), ['architecture-list'])
})

test('legacy reader publication exposes collections and its Markdown report', async () => {
  const client = await loadClientExports()
  const opened = []
  const current = { run_id: 'legacy-report', workflow_version: 'codetalks', terminal: true, lifecycle_status: 'complete',
    publication: { state: 'final' }, reader_health: { status: 'ok', trusted: true },
    report_available: true, artifacts: { report_html: null, report_md: '/run/report.md', formal_outputs: ['/run/report.md'] },
    workflow: { steps: [] }, details: { business_flows: [{}], risks: [{}], test_cases: [{}] } }
  const rendered = client.RunWorkspace({ current, navigate() {}, openFile(file) { opened.push(file) } })
  const nodes = descendants(rendered)
  const report = nodes.find(node => node.type === 'button' && node.children.includes('查看报告'))
  assert.ok(report)
  report.props.onClick()
  assert.deepEqual(opened, ['/run/report.md'])
  assert.match(JSON.stringify(rendered), /Markdown · 已保存/)
  assert.doesNotMatch(JSON.stringify(rendered), /没有已验证可读取的分析报告/)
  for (const label of ['业务流程', '风险记录', '测试用例']) {
    assert.ok(nodes.some(node => node.props.className === 'file-row' && JSON.stringify(node).includes(label) && JSON.stringify(node).includes('1 条')))
  }
  const broken = client.RunWorkspace({ current: { ...current, publication: { state: 'broken' } } })
  assert.doesNotMatch(JSON.stringify(broken), /1 条/)
})


test('completed partial delivery cannot offer stage continuation from a stale task', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'delivered', lifecycle_status: 'complete', terminal: true, partial_delivery: true,
    workflow: { steps: [{ step: '05', title: '定向修正', status: 'stopped' }] } }
  const rendered = client.RunWorkspace({ current, task: { run_id: 'delivered', can_resume: true, execution_status: 'stopped' } })
  assert.doesNotMatch(JSON.stringify(rendered), /已停止 · 可继续/)
  assert.ok(!descendants(rendered).some(node => node.type === 'button' && node.children.includes('继续分析')))
})

test('failed stage task remains failed and is excluded from accepted count', async () => {
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { return [index++ === 1 ? 'tasks' : initial, () => {}] } })
  const current = { run_id: 'failed-unit', workflow_version: 'source-first-v1', stage: 'analyzing', lifecycle_status: 'running', analysis: { total: 2, completed: 1 },
    workflow: { steps: [{ step: '03', stage: 'analyzing', title: '源码区域分析', status: 'running' }], units: [{ unit_id: 'accepted', title: '已接受单元', status: 'accepted' }, { unit_id: 'failed', title: '失败单元', status: 'failed' }] } }
  const rendered = client.RunWorkspace({ current })
  const row = descendants(rendered).find(node => node.props.key === 'failed' && node.props.className === 'list-row')
  assert.match(JSON.stringify(row), /失败/)
  assert.doesNotMatch(JSON.stringify(row), /已接受/)
  assert.match(JSON.stringify(rendered), /1 \/ 2 已接受/)
})

test('initial workflow read keeps known task identity without inventing run results', async () => {
  const client = await loadClientExports()
  const rendered = client.RunWorkspace({ loading: true, task: { run_id: 'bound-run', title: 'Known task' } })
  const nodes = descendants(rendered)
  assert.ok(nodes.some(node => node.type === client.TaskInfoAction && node.props.task?.run_id === 'bound-run'))
  assert.match(JSON.stringify(rendered), /正在读取当前运行/)
  assert.ok(!nodes.some(node => ['hero-band', 'run-layout'].includes(node.props.className)))
})

test('pending host review does not become a completed workflow or verified report', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'host-review', phase: 'REVIEW', terminal: false, lifecycle_status: 'running', report_available: false, artifacts: { report_md: '/draft/report.md' }, workflow: { steps: [] } }
  const rendered = client.RunWorkspace({ current })
  assert.doesNotMatch(JSON.stringify(rendered), /本次分析已完成/)
  assert.ok(!descendants(rendered).some(node => node.type === 'button' && node.children.includes('查看报告')))
  const workflow = { core_rules_ack: Object.fromEntries(['path-fidelity', 'evidence-consumption', 'narrative-first'].map(key => [key, { ack_at: '2026-09-24T00:00:00Z' }])) }
  assert.equal(client.workflowAckPresentation(workflow, 'stale').label, '最近快照（刷新失败）')
  assert.equal(client.workflowAckPresentation(workflow, 'unavailable').label, '等待状态初始化')
})

test('failed attempt does not describe its active stage as still executing', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'failed-attempt', data_root: '/isolated', workflow_version: 'source-first-v1', lifecycle_status: 'failed', stage: 'closing', workflow: { steps: [{ step: '03', stage: 'analyzing', title: '源码分析', status: 'completed' }, { step: '05', stage: 'closing', title: '定向修正', status: 'running' }] } }
  const rendered = client.RunWorkspace({ current, task: { run_id: current.run_id, data_root: '/isolated', execution_status: 'failed', status: 'failed' } })
  const text = JSON.stringify(rendered)
  assert.match(text, /本次分析失败/)
  assert.match(text, /本次执行失败/)
  assert.doesNotMatch(text, /当前正在执行/)
  assert.ok(!descendants(rendered).some(node => node.children.includes('分析中')))
  assert.match(text, /已完成/)
})


test('asset picker commits only on confirmation and preserves selected revisions across filters', async () => {
  let state, confirmed, closed = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    if (!state) state = typeof initial === 'function' ? initial() : initial
    return [state, value => { state = typeof value === 'function' ? value(state) : value }]
  } })
  const original = { asset_id: 'one', title: 'Original', revision: 3, input_revision: 'frozen-one', status: 'available' }
  const added = { asset_id: 'two', title: 'Added', revision: 2, input_revision: 'frozen-two', status: 'available' }
  const props = { items: [added], selectedAssets: [original], typeLabels: {}, onClose() { closed++ }, onConfirm(items) { confirmed = items } }
  const render = () => descendants(client.CreateAssetPicker(props))
  render().find(node => node.props['aria-label'] === '选择Added').props.onChange()
  assert.equal(confirmed, undefined)
  props.items = []
  render().find(node => node.children.includes('使用所选资产并返回')).props.onClick()
  assert.deepEqual(Array.from(confirmed, item => [item.asset_id, item.input_revision]), [['one', 'frozen-one'], ['two', 'frozen-two']])
  confirmed = undefined
  render().find(node => node.children.includes('取消')).props.onClick()
  assert.equal(closed, 1)
  assert.equal(confirmed, undefined)
  const dialog = render().find(node => node.type === 'dialog')
  let prevented = false
  dialog.props.onCancel({ preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  assert.equal(closed, 2)
  assert.equal(confirmed, undefined)
  assert.equal(original.input_revision, 'frozen-one')
})

test('creation wizard preserves draft across scenarios and blocks forward navigation until ready', async () => {
  let index = 0
  const form = { repository: 'repo', target: '', source_scope_text: 'src/a.c', asset_ids: ['asset'], scenario: 'module-analysis', mode: 'depth', provider_id: 'agent' }
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'], source_first: { version: 'source-first-v1', analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['module-analysis', 'risk-analysis', 'branch-analysis', 'coverage-analysis'], modes: ['depth', 'speed'] } } } } }, 16: { type: 'create' }, [panelSlot.createForm]: form }
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); if (!(key in states)) states[key] = initial; return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }] } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  let nodes = render()
  const next = nodes.find(node => node.children.includes('下一步 · 输入资料'))
  assert.equal(next.props.disabled, true)
  next.props.onClick()
  assert.equal(states[16].createStep, undefined)
  nodes.find(node => node.props['data-scenario'] === 'branch-analysis').props.onClick()
  assert.equal(states[panelSlot.createForm].scenario, 'branch-analysis')
  assert.equal(states[panelSlot.createForm].source_scope_text, 'src/a.c')
  assert.deepEqual(Array.from(states[panelSlot.createForm].asset_ids), ['asset'])
  render().find(node => node.props['aria-label'] === '分析目标').props.onChange({ target: { value: 'A module' } })
  render().find(node => node.children.includes('下一步 · 输入资料')).props.onClick()
  assert.equal(states[16].createStep, 2)
  render().find(node => node.children.includes('上一步')).props.onClick()
  assert.equal(states[16].createStep, 1)
  assert.equal(states[panelSlot.createForm].target, 'A module')
})

test('creation wizard resolves selected asset IDs without opening the asset picker', async () => {
  let index = 0
  const form = { repository: 'repo', target: 'CPU analysis', source_scope_text: 'src/cpu.c',
    asset_ids: ['asset-requirement', 'asset-design'], scenario: 'module-analysis', mode: 'depth', provider_id: 'agent' }
  const states = {
    1: { compatibility: { compatible: true }, capabilities: { repositories: ['repo'], workflow_versions: ['source-first-v1'],
      source_first: { version: 'source-first-v1', analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['module-analysis'], modes: ['depth'] } } } },
      acp_providers: [{ id: 'agent', registered: true }] },
    16: { type: 'create', createStep: 2 },
    [panelSlot.createForm]: form,
    [panelSlot.assetCatalog]: { assets: [] },
  }
  const requests = []
  const react = {
    ...fakeReact(),
    useState(initial) {
      const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states)
      if (!(key in states)) states[key] = initial
      return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }]
    },
    useEffect(effect) { if (String(effect).includes('missingAssetIds')) effect() },
  }
  const client = await loadClientExports(react, async (url, options) => {
    const parsed = new URL(url, 'http://localhost')
    requests.push({ url: parsed, options })
    const assetId = parsed.searchParams.get('asset_id')
    const asset = assetId === 'asset-requirement'
      ? { asset_id: assetId, title: 'CPU 采样需求', asset_type: 'requirement', revision: 3, input_revision: 'r3', status: 'available' }
      : { asset_id: assetId, title: '负载计算设计', asset_type: 'design', revision: 2, input_revision: 'r2', status: 'available' }
    return { ok: true, async json() { return { status: 'ok', asset } } }
  })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => {
    index = 0
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    return descendants(panel.type(panel.props))
  }
  render()
  await new Promise(resolve => setTimeout(resolve, 0))
  const nodes = render()
  assert.deepEqual(requests.map(item => item.url.searchParams.get('asset_id')).sort(), ['asset-design', 'asset-requirement'])
  assert.ok(requests.every(item => item.url.searchParams.get('cwd') === '/workspace'))
  const text = JSON.stringify(nodes)
  assert.match(text, /CPU 采样需求/)
  assert.match(text, /负载计算设计/)
  assert.match(text, /输入版本 r3/)
  assert.match(text, /输入版本 r2/)
  assert.doesNotMatch(text, /正在读取资产详情|待读取/)
})

test('graph text follows explicit edges despite node ordering, flattened mainline and stale paths', async () => {
  const nodes = [
    { id: 'process', label: '处理协商消息', kind: 'entry' },
    { id: 'failure1', label: '标记失败', kind: 'exception' },
    { id: 'judge', label: '协商结果判定', kind: 'decision' },
    { id: 'auth', label: '后续认证', kind: 'main' },
    { id: 'exit', label: '结束协商', kind: 'exit' },
    { id: 'unknown', label: '待确认节点' },
  ]
  const pairs = [['process', 'judge', ''], ['judge', 'auth', '成功'], ['judge', 'failure1', '失败'],
    ['failure1', 'exit', ''], ['auth', 'judge', '重试'], ['auth', 'exit', ''], ['judge', 'exit', '']]
  const edges = pairs.map(([source_step_key, target_step_key, condition]) => ({ source_step_key, target_step_key, condition }))
  const flow = { flow_id: 'F1', title: '协商', nodes, edges,
    mainline_steps: nodes.map(node => ({ step_id: node.id, title: node.label })),
    branches: pairs.map(([from_step_id, to_step_id, condition], edge_index) => ({ branch_id: `B${edge_index}`, edge_index, from_step_id, to_step_id, condition })),
    paths: [{ path_id: 'stale', node_ids: ['process', 'failure1', 'exit'] }, { path_id: 'retry', node_ids: ['process', 'judge', 'auth', 'judge', 'failure1', 'exit'] }] }
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', details: { business_flows: [flow] } }
  const states = { 0: { current }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'flows' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (key === panelSlot.scopePreview && initial === null) initial = scopePreviewFixture(states); return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(p) { pages.push(p) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(p => p.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const render = () => { index = 0; return descendants(panel.type(panel.props)) }
  const routes = rendered => Object.fromEntries(rendered.filter(n => n.props['aria-label']?.match(/^节点 .* 的去向$/)).map(n => [n.props['aria-label'], JSON.stringify(n)]))
  const initial = render(), result = routes(initial)
  assert.match(result['节点 process 的去向'], /后续 → 协商结果判定/)
  assert.doesNotMatch(result['节点 process 的去向'], /标记失败/)
  assert.match(result['节点 judge 的去向'], /成功 → 后续认证/)
  assert.match(result['节点 judge 的去向'], /失败 → 标记失败/)
  assert.match(result['节点 judge 的去向'], /分支条件未明确 → 结束协商/)
  assert.match(result['节点 auth 的去向'], /重试 → 协商结果判定/)
  assert.match(result['节点 failure1 的去向'], /后续 → 结束协商/)
  assert.equal(result['节点 exit 的去向'], undefined)
  assert.ok(initial.some(n => n.children.includes('结束当前流程。')))
  assert.ok(initial.some(n => n.children.includes('未记录后续连线，不推断下一步。')))
  const nodeRows = initial.filter(n => String(n.props.className).split(' ').includes('b04-flow-step'))
  assert.equal(nodeRows.length, nodes.length)
  assert.deepEqual(new Set(nodeRows.flatMap(row => descendants(row).filter(node => node.type === 'h4').map(metricsText))), new Set(nodes.map(node => node.label)))
  assert.equal(initial.filter(n => n.props.className === 'b04-flow-step-num').length, 0)
  const paths = JSON.stringify(initial.find(n => n.props['aria-label'] === '业务路径阅读'))
  assert.doesNotMatch(paths, /处理协商消息 → 标记失败/)
  assert.match(paths, /路径与节点连线不一致/)
  assert.match(paths, /后续认证 → 协商结果判定/)
  flow.nodes = [...nodes].reverse()
  flow.mainline_steps = []
  assert.deepEqual(routes(render()), result)
})


test('historical text-only flow remains readable without prompts to generate extra diagrams', async () => {
  const { find, render, requests, opened } = await diagramWorkspace()
  render().find(node => node.props.role === 'tab' && JSON.stringify(node).includes('Initialization')).props.onClick()
  assert.ok(find('业务流程文字阅读'))
  assert.equal(find('时序图视图'), undefined)
  assert.equal(find('函数与变量流程图视图'), undefined)
  await find('流程图视图').props.onClick()
  const client = await loadClientExports()
  const native = render().find(node => node.type?.name === 'FlowGraphView')
  assert.match(metricsText(client.FlowGraphView(native.props)), /当前流程没有可绘制节点/)
  assert.ok(!render().some(node => node.type === 'button' && node.children.some(child => /^生成|修图|重试生成/.test(String(child)))))
  assert.equal(requests.length, 0)
  assert.equal(opened.length, 0)
})

test('native report and risk footer use frozen source count, never asset or requested-scope counts', async () => {
  for (const screenType of ['report', 'risks']) for (const [count, materials] of [[52, []], [128, [{}, {}]], [0, [{}]], [null, [{}]]]) {
    const current = { run_id: 'run', data_root: '/data', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
      report_available: true, artifacts: { report_md: '/data/report.md' }, source_snapshot: { file_count: count }, input_materials: materials,
      details: { risks: [{ risk_id: 'r', title: 'Declared risk', evidence: [] }] }, workflow: { units: [], steps: [], unresolved: [] } }
    const task = { task_id: 'task', run_id: 'run', status: 'complete', source_scope: ['src'] }
    const states = { 0: { current }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: screenType } }
    let index = 0
    const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
    const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
    client.apply(ctx)
    const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
    const nodes = descendants(panel.type(panel.props))
    const section = nodes.find(node => screenType === 'report' ? node.props?.id === 'b03-report-scope' : node.props?.className === 'result-footer-note')
    assert.ok(section, screenType)
    const expected = count == null ? '源码文件数未记录' : screenType === 'report' ? `冻结的 ${count} 个源码文件` : `${count} 个冻结源码文件`
    assert.ok(metricsText(section).includes(expected), metricsText(section))
    if (count == null) assert.doesNotMatch(metricsText(section), /[01] 个(?:冻结)?源码文件/)
  }
})

test('workflow timeline converts structured record and launch summaries to text', async () => {
  const client = await loadClientExports()
  const summary = { total: 4, designed: 1, missing: 1, unresolved: 2, not_applicable: 0 }
  const current = { source_first_records: [{ action_id: 'a', records: [{ record_id: 'n', kind: 'note', body: { summary } }] }] }
  const before = JSON.stringify(current)
  for (const events of [[], [{ action_id: 'a', detail: summary, message: { text: 'saved' } }]]) {
    const rows = client.workflowEvents(current, events)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].detail, '总计 4 · 已设计 1 · 待补用例 1 · 待确认 2 · 不适用 0')
    assert.equal(typeof rows[0].title, 'string')
    assert.equal(typeof rows[0].summary, 'string')
  }
  assert.equal(JSON.stringify(current), before)
})

test('overview previews keep full text, provenance and actions inside the details drawer', async () => {
  const firstText = '认证边界的已保存观察。'.repeat(30) + '第一条原文结尾'
  const secondText = '连接复用的已保存观察。'.repeat(30) + '第二条原文结尾'
  const firstRecord = { record_id: 'note-a', kind: 'note', body: { title: '认证边界', summary: firstText, evidence: ['repo:auth.c:12'] } }
  const secondRecord = { record_id: 'note-b', kind: 'note', body: { title: '连接复用', summary: secondText } }
  const current = { run_id: 'run', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
    details: { notes: [firstRecord, secondRecord] }, workflow: { units: [], steps: [], unresolved: [] } }
  const before = JSON.stringify(current)
  const task = { task_id: 'task', run_id: 'run', status: 'complete' }
  const states = { 0: { current }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'overview' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) {
    const key = index++
    if (!Object.hasOwn(states, key)) states[key] = typeof initial === 'function' ? initial() : initial
    return [states[key], update => { states[key] = typeof update === 'function' ? update(states[key]) : update }]
  } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const tree = panel.type(panel.props)
  const rows = descendants(tree).filter(node => node.props.className === 'pangea-finding-row')
  assert.equal(rows.length, 2)
  for (const row of rows) {
    const nodes = descendants(row), preview = nodes.find(node => node.props.className === 'pangea-preview-copy')
    assert.ok(Array.from(metricsText(preview)).length <= 180)
    assert.match(metricsText(preview), /…$/)
    assert.doesNotMatch(metricsText(row), /原文结尾|repo:auth.c:12|来源记录|查看分析报告/)
    assert.equal(nodes.some(node => node.props.role === 'dialog'), false)
  }
  descendants(rows[0]).find(node => node.props['aria-label'] === '查看认证边界详情').props.onClick()
  let opened = descendants(rows[0])
  const drawer = opened.find(node => node.props.role === 'dialog' && node.props['aria-label'] === '认证边界')
  assert.ok(drawer)
  assert.equal(metricsText(descendants(drawer).find(node => node.props.className === 'pangea-full-text')), firstText)
  assert.deepEqual(JSON.parse(metricsText(descendants(drawer).find(node => node.type === 'pre'))), firstRecord)
  assert.equal(descendants(rows[1]).some(node => node.props.role === 'dialog'), false, 'each preview owns its open state')
  opened.find(node => node.props['aria-label'] === '关闭认证边界').props.onClick()
  assert.equal(descendants(rows[0]).some(node => node.props.role === 'dialog'), false)
  assert.doesNotMatch(metricsText(rows[0]), /第一条原文结尾/)
  descendants(rows[1]).find(node => node.props['aria-label'] === '查看连接复用详情').props.onClick()
  opened = descendants(rows[1])
  assert.equal(metricsText(opened.find(node => node.props.className === 'pangea-full-text')), secondText)
  opened.find(node => node.type === 'button' && node.children.includes('查看分析报告')).props.onClick()
  assert.equal(states[16].type, 'report', 'drawer children retain their navigation action')
  assert.equal(JSON.stringify(current), before, 'opening previews never changes the saved analysis')
})

test('overview renders a behavior statistics note without plain object children', async () => {
  const summary = { total: 4, designed: 1, missing: 1, unresolved: 2, not_applicable: 0 }
  const current = { run_id: 'run', workflow_version: 'source-first-v1', lifecycle_status: 'complete', terminal: true,
    details: { notes: [{ record_id: 'n', kind: 'note', body: { summary } }] }, workflow: { units: [], steps: [], unresolved: [] } }
  const task = { task_id: 'task', run_id: 'run', status: 'complete', source_scope: ['src'] }
  const states = { 0: { current }, 1: { tasks: { items: [task] } }, 4: 'run', 5: 'task', 16: { type: 'overview' } }
  let index = 0
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; return [Object.hasOwn(states, key) ? states[key] : initial, () => {}] } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true })
  const tree = panel.type(panel.props)
  const check = node => {
    if (Array.isArray(node)) return node.forEach(check)
    if (node == null || typeof node !== 'object') return
    if (componentRenders.has(node)) return check(componentRenders.get(node)())
    assert.ok('type' in node && Array.isArray(node.children), 'plain object reached React children')
    node.children.forEach(check)
  }
  check(tree)
  assert.match(metricsText(tree), /总计 4 · 已设计 1 · 待补用例 1 · 待确认 2 · 不适用 0/)
})

test('case detail shows authored basis and all frozen input matches without treating positive counts as gaps', async () => {
  const records = [{ record_id: 'c', kind: 'test_case', body: { purpose: 'branch', summary: '普通操作未触发拒绝路径，增加拒绝请求', coverage_refs: ['G', { coverage_id: 'G' }, 'missing', {}] } }]
  const gaps = [{ coverage_id: 'G', path: 'auth.c', count: 8, meaning: 'covered context' }, { coverage_id: 'G', path: 'auth.c', branch_id: 'reject', count: 0, meaning: 'uncovered branch' }]
  const nodes = await caseMetricsView(records, gaps, { type: 'case', id: 'u/c' })
  const section = nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入')
  const rendered = JSON.stringify(section)
  for (const value of ['普通操作未触发拒绝路径', '正计数记录可能只是已覆盖上下文', '重复或冲突', 'covered context', 'uncovered branch', '没有此引用', '无效覆盖引用']) assert.ok(rendered.includes(value), value)
  assert.equal(descendants(section).filter(node => node.type === 'h4' && node.children.includes('G')).length, 1)
})

for (const gaps of [null, []]) test(`case detail marks missing frozen reference unverified (${gaps === null ? 'unreadable' : 'empty'})`, async () => {
  const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { purpose: 'coverage', coverage_refs: 'G' } }], gaps, { type: 'case', id: 'u/c' })
  const rendered = JSON.stringify(nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入'))
  assert.ok(rendered.includes('未提供逐用例 summary'))
  assert.ok(rendered.includes(gaps === null ? '冻结覆盖输入不可读取' : '冻结覆盖输入中没有此引用'))
})

test('coverage case without refs remains visible but unverified; legacy branch case needs no new fields', async () => {
  for (const purpose of ['coverage', 'branch']) {
    const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { purpose, title: '保留原始用例' } }], [], { type: 'case', id: 'u/c' })
    assert.ok(JSON.stringify(nodes).includes('保留原始用例'))
    const section = nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入')
    if (purpose === 'coverage') assert.ok(JSON.stringify(section).includes('未提供有效覆盖引用'))
    else assert.equal(section, undefined)
  }
})

for (const refs of ['G', { coverage_id: 'G' }]) test(`case detail flags original non-array refs despite a matching frozen input (${typeof refs})`, async () => {
  const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { purpose: 'coverage', summary: '依据', coverage_refs: refs } }], [{ coverage_id: 'G', condition: '冻结拒绝分支' }], { type: 'case', id: 'u/c' })
  const rendered = JSON.stringify(nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入'))
  assert.ok(rendered.includes('原始 coverage_refs 不是数组'))
  assert.ok(rendered.includes('不作为有效引用'))
  assert.ok(rendered.includes('冻结拒绝分支'))
})

for (const summary of ['', ' \n\t ']) test('case detail does not treat blank summary as an explanation', async () => {
  const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { purpose: 'coverage', summary, coverage_refs: ['G'] } }], [{ coverage_id: 'G' }], { type: 'case', id: 'u/c' })
  const rendered = JSON.stringify(nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入'))
  assert.ok(rendered.includes('未提供逐用例 summary'))
})

test('Run write fence never overrides an unconfirmed execution stop, including a blocked stop', async () => {
  const client = await loadClientExports()
  for (const status of ['running', 'waiting', 'blocked', 'interrupted']) {
    const task = { task_id: 'task-stop', run_id: 'run-stop', attempt_id: 'attempt-stop', status: 'stopped', execution_status: 'stopping', stop_confirmed_at: null,
      stop_operation: { task_id: 'task-stop', run_id: 'run-stop', attempt_id: 'attempt-stop', status, message: '实际后台状态', steps: [{ id: 'workers', status: 'waiting', message: '等待原工具退出证据' }] } }
    const current = { run_id: task.run_id, lifecycle_status: 'stopped', terminal: true, workflow: { steps: [] } }
    const presentation = client.deriveRunPresentation(task, current, {})
    assert.equal(presentation.stopping, true, status)
    assert.equal(presentation.stopped, false, status)
    assert.equal(presentation.canResume, false, status)
    const panel = client.StopProgress({ task })
    assert.match(JSON.stringify(panel), /等待原工具退出证据/)
    assert.doesNotMatch(JSON.stringify(panel), /\d+%/)
    assert.equal(client.currentStopOperation({ ...task, attempt_id: 'new-attempt' }), null)
  }
})

test('stop progress requires durable confirmation before displaying completion', async () => {
  const client = await loadClientExports()
  const task = { task_id: 'task', run_id: 'run', attempt_id: 'attempt', stop_confirmed_at: null,
    stop_operation: { task_id: 'task', run_id: 'run', attempt_id: 'attempt', status: 'completed', steps: [] } }
  assert.doesNotMatch(JSON.stringify(client.StopProgress({ task })), /已停止，已保存的结果会保留/)
  const blocked = client.StopProgress({ task, compact:true })
  assert.equal(blocked.props['data-result'],'blocked')
  assert.doesNotMatch(JSON.stringify(blocked),/停止记录/)
  const inline = client.StopProgress({task:{...task,stop_confirmed_at:1234},compact:true})
  assert.equal(inline.props['data-result'],'complete')
  assert.match(JSON.stringify(inline),/停止记录/)
  assert.match(JSON.stringify(client.StopProgress({ task: { ...task, stop_confirmed_at: 1234 } })), /已停止，已保存的结果会保留/)
})

test('case basis opens from the steps into a bottom drawer and retains literal evidence; empty observations are omitted', async () => {
  const summary = { gap: 'plain original', trigger: 'run request()', source_evidence: ['repo:src/long/path/request.c:123'] }
  const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { format_version: 'behavior-test-case-v1', purpose: 'coverage', summary, steps: [{ action: '操作', expected: '结果' }], observability: ['stale alias'], external_observations: [] } }], [], { type: 'case', id: 'u/c' })
  const basis = nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入')
  assert.equal(basis.type, 'div')
  assert.ok(!basis.props.open)
  assert.ok(nodes.indexOf(basis) > nodes.findIndex(node => node.type === 'h3' && node.children.includes('操作步骤与逐步预期')))
  assert.ok(JSON.stringify(basis).includes('request()'))
  assert.ok(JSON.stringify(basis).includes('repo:src/long/path/request.c:123'))
  assert.ok(!nodes.some(node => node.type === 'h3' && node.children.includes('补充观测')))
})


test('copy case omits empty observations and keeps authored basis and source evidence', async () => {
  let copied = ''
  const summary = '原样依据\nrequest() 没有触发错误分支'
  const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { format_version: 'behavior-test-case-v1', summary, source_evidence: ['repo:src/file.c:123'], steps: [{ action: '点击', expected: '完成' }], external_observations: [], observability: ['stale'] } }], [], { type: 'case', id: 'u/c' }, { navigator: { clipboard: { async writeText(text) { copied = text } } } })
  nodes.find(node => node.type === 'button' && node.children.includes('复制用例')).props.onClick()
  await Promise.resolve()
  assert.ok(copied.includes(summary))
  assert.ok(copied.includes('repo:src/file.c:123'))
  assert.ok(copied.includes('点击 → 完成'))
  assert.ok(!copied.includes('补充观测'))
  assert.ok(!copied.includes('stale'))
})

for (const content of [{ summary: '普通用例原文' }, { source_evidence: ['request() repo:src/request.c:123'] }, { summary: '普通用例原文', source_evidence: ['request() repo:src/request.c:123'] }]) test('ordinary case basis preserves standalone summary/evidence without coverage warnings', async () => {
  const nodes = await caseMetricsView([{ record_id: 'c', kind: 'test_case', body: { format_version: 'behavior-test-case-v1', purpose: 'branch', ...content } }], [], { type: 'case', id: 'u/c' })
  const basis = nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入')
  assert.equal(basis.type, 'div')
  assert.ok(!basis.props.open)
  const text = metricsText(basis)
  if (content.summary) assert.ok(text.includes(content.summary))
  if (content.source_evidence) assert.ok(text.includes(content.source_evidence[0]))
  for (const absent of ['冻结覆盖输入', '未提供有效覆盖引用', '未提供逐用例 summary']) assert.ok(!text.includes(absent), absent)
})

test('related repositories are optional, searchable and separate from primary scope and tool previews', async () => {
  const { states, render, requests, client } = await taskPresentationView(null, {}, { type: 'create', createStep: 1 })
  states[1].capabilities = { repositories: ['main', 'driver', 'driver', 'io', 'a', 'b', 'c', 'd', 'e'], source_first: {
    version: 'source-first-v1', contract_fields: ['source_investigation_policy', 'related_repositories'],
    analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['branch-analysis'] } },
  } }
  states[1].acp_providers = [{ id: 'agent', label: 'Agent', registered: true }]
  states[panelSlot.analysisAgentModels] = { cwd: '/workspace', provider_id: 'agent', status: 'ready', catalog: { catalog_id: 'receipt', provider_id: 'agent', current_model: 'native', models: [{ id: 'native' }] } }
  Object.assign(states[panelSlot.createForm], { repository: 'main', source_scope_text: 'src', target: 'read IO', provider_id: 'agent',
    test_tool_sources: [{ repo_id: 'driver', paths: ['tools'] }], test_tool_preview: { preview_id: 'tool-preview', scope_revision: 'tool-revision', matched_file_count: 1 } })
  const receipt = states[panelSlot.scopePreview] = scopePreviewFixture(states)
  assert.ok(!Object.hasOwn(client.buildAnalysisRequest(states[panelSlot.createForm]), 'related_repositories'))
  const checkboxes = nodes => nodes.filter(node => node.props.type === 'checkbox')
  const select = id => descendants(render().nodes.find(node => node.type === 'label' && node.children.includes(id))).find(node => node.props.type === 'checkbox')
  const before = render()
  assert.equal(checkboxes(before.nodes).length, 7)
  assert.ok(!checkboxes(before.nodes).some(node => node.props.checked))
  assert.ok(!select('main'))
  before.nodes.find(node => node.props['aria-label'] === '搜索关联源码仓').props.onChange({ target: { value: 'DRIV' } })
  assert.equal(checkboxes(descendants(before.tree)).length, 1)
  select('driver').props.onChange({ target: { checked: true } })
  select('io').props.onChange({ target: { checked: true } })
  select('driver').props.onChange({ target: { checked: false } })
  select('driver').props.onChange({ target: { checked: true } })
  assert.deepEqual(Array.from(states[panelSlot.createForm].related_repositories), ['io', 'driver'])
  assert.equal(states[panelSlot.scopePreview], receipt)
  render().nodes.find(node => node.children.includes('下一步 · 输入资料')).props.onClick()
  assert.equal(states[16].createStep, 2)
  states[16].createStep = 4
  const review = render()
  assert.match(metricsText(review.tree), /主仓 main.*关联源码仓io、driver.*按需读取.*证据.*不增加.*测试工具代码（仅参考）driver/)
  const submit = review.nodes.find(node => node.children.includes('创建并开始分析'))
  assert.equal(submit.props.disabled, false)
  submit.props.onClick()
  const { input } = JSON.parse(requests[0][1].body)
  assert.equal(input.analysis_profile, 'behavior-test-v2')
  assert.equal(input.source_investigation_policy, 'repository-local-v1')
  assert.equal(input.repository, 'main')
  assert.deepEqual(input.related_repositories, ['io', 'driver'])
  assert.deepEqual(input.source_scope, ['src'])
  assert.equal(input.scope_preview_id, receipt.preview_id)
  assert.throws(() => client.buildAnalysisRequest({ ...input, related_repositories: ['main'] }), /主仓不能/)
  assert.throws(() => client.buildAnalysisRequest({ ...input, related_repositories: 'io' }), /仓库名列表/)
  assert.deepEqual(input.test_tool_sources, states[panelSlot.createForm].test_tool_sources)
  assert.equal(input.test_tool_preview_id, 'tool-preview')
})

test('new analysis returns only to the changed selection and preserves the other preview', async () => {
  for (const [code, step] of [['SOURCE_SCOPE_CHANGED', 1], ['TEST_TOOL_SCOPE_CHANGED', 2], ['OTHER', 4]]) {
    const { states, render } = await taskPresentationView(null, {}, { type: 'create', createStep: 4 }, [],
      { ok: false, status: 409, json: async () => ({ status: 'error', code, error: 'changed' }) })
    states[1].capabilities = { repositories: ['main'], source_first: { version: 'source-first-v1', contract_fields: ['source_investigation_policy'],
      analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['branch-analysis'] } } } }
    states[1].acp_providers = [{ id: 'agent', label: 'Agent', registered: true }]
    states[panelSlot.analysisAgentModels] = { cwd: '/workspace', provider_id: 'agent', status: 'ready', catalog: { catalog_id: 'receipt', provider_id: 'agent', current_model: 'native', models: [{ id: 'native' }] } }
    const tool = { preview_id: 'tool', scope_revision: 'tool-v1', matched_file_count: 1 }
    Object.assign(states[panelSlot.createForm], { repository: 'main', source_scope_text: 'src', target: 'IO', provider_id: 'agent',
      test_tool_sources: [{ repo_id: 'main', paths: ['tools'] }], test_tool_preview: tool })
    const source = states[panelSlot.scopePreview] = scopePreviewFixture(states)
    const submit = render().nodes.find(node => node.children.includes('创建并开始分析'))
    assert.equal(submit.props.disabled, false)
    submit.props.onClick()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(states[16].createStep, step)
    assert.equal(states[panelSlot.scopePreview], step === 1 ? null : source)
    assert.equal(states[panelSlot.createForm].test_tool_preview, step === 2 ? null : tool)
  }
})

test('related repositories survive capability loss or removal until the user resolves the conflict', async () => {
  const { states, render, client } = await taskPresentationView(null, {}, { type: 'create', createStep: 1 })
  const source_first = { version: 'source-first-v1', contract_fields: ['source_investigation_policy'],
    analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['branch-analysis'] } } }
  states[1].capabilities = { repositories: ['main', 'io'], source_first }
  Object.assign(states[panelSlot.createForm], { repository: 'main', target: 'read IO', source_scope_text: 'src' })
  states[panelSlot.scopePreview] = scopePreviewFixture(states)
  assert.doesNotMatch(metricsText(render().tree), /关联源码仓/)
  states[panelSlot.createForm].related_repositories = ['io', 'missing']
  const nextDisabled = () => render().nodes.find(node => node.children.includes('下一步 · 输入资料')).props.disabled
  assert.equal(nextDisabled(), true)
  assert.match(metricsText(render().tree), /当前环境不支持关联源码仓.*io、missing/)
  assert.throws(() => client.buildAnalysisRequest(states[panelSlot.createForm]), /不支持关联源码仓/)
  source_first.contract_fields.push('related_repositories')
  assert.equal(nextDisabled(), true)
  assert.match(metricsText(render().tree), /移除不可用的关联源码仓.*missing/)
  render().nodes.find(node => node.children.includes('移除不可用项')).props.onClick()
  assert.deepEqual(Array.from(states[panelSlot.createForm].related_repositories), ['io'])
  assert.equal(nextDisabled(), false)
  states[panelSlot.createForm].source_investigation_policy = null
  assert.equal(nextDisabled(), true)
  assert.throws(() => client.buildAnalysisRequest({ ...states[panelSlot.createForm], analysis_profile: 'behavior-test-v2' }), /不支持关联源码仓/)
  render().nodes.find(node => node.children.includes('移除不可用项')).props.onClick()
  assert.ok(!Object.hasOwn(client.buildAnalysisRequest(states[panelSlot.createForm]), 'related_repositories'))
})

test('task overview and details distinguish related repositories from read-only test tools', async () => {
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', repository: 'main', source_scope: ['src'], target: 'read IO',
    related_repositories: ['driver'], source_investigation_policy: 'repository-local-v1', test_tool_sources: [{ repo_id: 'tools', paths: ['test'] }] }
  const current = { run_id: 'run', data_root: '/data', repository: 'main', details: {}, source_snapshot: { supplemental_files: [{ repo_id: 'driver', path: 'src/io.c' }] } }
  const { client, nodes, tree } = await taskPresentationView(task, current, { type: 'overview' })
  assert.match(metricsText(tree), /主仓main关联源码仓driver.*测试工具（仅参考）tools.*按需读取/)
  const info = nodes.find(node => node.type === client.TaskInfoAction)
  descendants(info).find(node => node.props['aria-label'] === '任务信息').props.onClick()
  assert.match(metricsText(info), /主仓main关联源码仓driver.*调查边界.*证据.*不增加.*补充调查文件driver:src\/io.c/)
})

test('changing analysis repository clears source selection and receipt but same repository preserves them', async () => {
  let index = 0
  const states = { 1: { compatibility: { compatible: true }, capabilities: { repositories: ['old', 'new'] } },
    16: { type: 'create', createStep: 1 }, [panelSlot.createForm]: { repository: 'old', related_repositories: ['new'], target: 'keep target', source_scope_text: 'old-src', asset_ids: [], scenario: 'branch-analysis', mode: 'depth', scope_preview_id: 'old-receipt', expected_scope_revision: 'old-revision' } }
  states[panelSlot.scopePreview] = scopePreviewFixture(states)
  const client = await loadClientExports({ ...fakeReact(), useState(initial) { const key = index++; if (!(key in states)) states[key] = initial; return [states[key], update => { states[key] = typeof update === 'function' ? update(states[key]) : update }] } })
  const pages = [], ctx = { pangea: { registerPage(page) { pages.push(page) } }, effect(fn) { return fn() } }
  client.apply(ctx)
  const render = () => { index = 0; const panel = pages.find(page => page.id === 'analysis').component({ ctx, scope: { cwd: '/workspace' }, visible: true }); return descendants(panel.type(panel.props)) }
  render().find(node => node.props['aria-label'] === '源码仓库').props.onChange({ target: { value: 'old' } })
  assert.equal(states[panelSlot.createForm].source_scope_text, 'old-src'); assert.ok(states[panelSlot.scopePreview])
  assert.deepEqual(states[panelSlot.createForm].related_repositories, ['new'])
  render().find(node => node.props['aria-label'] === '源码仓库').props.onChange({ target: { value: 'new' } })
  assert.equal(states[panelSlot.createForm].source_scope_text, ''); assert.equal(states[panelSlot.scopePreview], null)
  assert.equal(states[panelSlot.createForm].scope_preview_id, undefined); assert.equal(states[panelSlot.createForm].expected_scope_revision, undefined)
  assert.equal(states[panelSlot.createForm].target, 'keep target')
  assert.deepEqual(Array.from(states[panelSlot.createForm].related_repositories), [])
  let nodes = render()
  assert.equal(nodes.find(node => node.children.includes('下一步 · 输入资料')).props.disabled, true)
  let picker = nodes.find(node => node.type?.name === 'SourceScopePicker')
  picker.props.onChange('new-src')
  nodes = render(); picker = nodes.find(node => node.type?.name === 'SourceScopePicker')
  assert.equal(picker.props.value, 'new-src'); assert.equal(picker.props.preview, null)
  picker.props.onPreview({ preview_state: 'complete', matched_file_count: 1, preview_id: 'new-receipt', scope_revision: 'new-revision', files: [] })
  assert.equal(render().find(node => node.children.includes('下一步 · 输入资料')).props.disabled, false)
  render().find(node => node.type?.name === 'SourceScopePicker').props.onChange('')
  assert.equal(states[panelSlot.scopePreview], null)
  assert.equal(render().find(node => node.children.includes('下一步 · 输入资料')).props.disabled, true)
})


test('review-disabled completed runs never claim review PASS or need review repair', async () => {
  const client = await loadClientExports()
  const current = { run_id: 'r', lifecycle_status: 'complete', stage: 'complete', terminal: true,
    review_policy: 'disabled', quality_status: 'UNRESOLVED', needs_user: true,
    semantic_review: { method: 'graph_review', verdict: 'PASS' }, publication: { state: 'final' },
    workflow: { steps: [{ step: '04', stage: 'reporting', title: '报告组装', status: 'completed' }], actions: [{ action_id: 'old-review', stage: 'comparison_review', status: 'paused', review_skipped: true }] } }
  const task = { run_id: 'r', provider: 'pangea-opencode', status: 'needs_attention', execution_status: 'paused', can_resume: true }
  assert.equal(client.outcomePresentation(current).semantic, '未进行模型审核')
  assert.equal(client.semanticReviewStatusLabel(current), '未启用模型审核')
  assert.equal(client.deriveRunPresentation(task, current).statusKey, 'complete')
  const rendered = client.RunWorkspace({ current, task, navigate() {} })
  assert.doesNotMatch(JSON.stringify(rendered), /继续修正|选择接下来的处理方式|审查 PASS/)
})

test('model review requires an explicit depth choice and a compatible engine', async () => {
  const { states, render, client } = await taskPresentationView(null, {}, { type: 'create', createStep: 3 })
  const source = states[1].capabilities = { repositories: ['main'], source_first: { version: 'source-first-v1',
    analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['branch-analysis'], modes: ['depth'] } } } }
  const form = () => ({ ...states[panelSlot.createForm], analysis_profile: 'behavior-test-v2' })
  const control = () => render().nodes.find(n => n.props['aria-label'] === '模型复审')
  assert.equal(control(), undefined)
  source.source_first.review_policies = ['disabled', 'enabled']
  assert.equal(control().props.value, 'disabled')
  assert.equal(client.buildAnalysisRequest(form()).analysis_settings, undefined)
  control().props.onChange({ target: { value: 'enabled' } })
  assert.equal(client.buildAnalysisRequest(form()).analysis_settings.review_policy, 'enabled')
  assert.equal(client.buildAnalysisRequest({ ...form(), mode: 'speed' }).analysis_settings, undefined)
  control().props.onChange({ target: { value: 'disabled' } })
  assert.equal(client.buildAnalysisRequest(form()).analysis_settings, undefined)
})

test('multi-repository risk and case evidence distinguish the same path and line through source selection', async () => {
  const { sourceFirstProjection } = await import('../src/source-first-projection.js')
  const locations = ['main:src/io.c:42', 'driver:src/io.c:42']
  const details = sourceFirstProjection([{ stage: 'unit_analysis', task: { unit_id: 'u' }, records: [
    { record_id: 'risk', kind: 'risk', body: { title: '共享 IO', source_evidence: locations, upstream_falsification: { source_evidence: locations },
      instrumentation: { points: [{ repo_id: 'driver', path: 'src/io.c', line: 42, symbol: 'read_io' }] } } },
    { record_id: 'case', kind: 'test_case', body: { title: '验证 IO', source_evidence: locations } },
  ] }])
  const task = { task_id: 'task', run_id: 'run', data_root: '/data', repository: 'main', status: 'complete' }
  const current = { run_id: 'run', data_root: '/data', repository: 'main', workflow_version: 'source-first-v1', scenario: 'risk-analysis', details }
  const risk = await taskPresentationView(task, { ...current, related_repositories: ['driver'] }, { type: 'risks' })
  const row = risk.nodes.find(node => node.props.className === 'b05-risk-row')
  assert.ok(metricsText(row).includes(locations[0]))
  row.props.onClick()
  const view = risk.render()
  const tabs = descendants(view.nodes.find(node => node.props['aria-label'] === '选择风险证据源码')).filter(node => node.type === 'button')
  assert.deepEqual(tabs.map(metricsText), locations.map((location, i) => `${i + 1} · ${location}`))
  assert.ok(view.nodes.some(node => node.type === 'dd' && metricsText(node) === locations.join('、')))
  assert.ok(view.nodes.some(node => node.type === 'li' && metricsText(node).includes('driver:src/io.c:42 · read_io')))
  tabs[1].props.onClick()
  const selected = risk.render()
  assert.ok(selected.nodes.some(node => node.type === 'p' && metricsText(node) === locations[1]))
  selected.nodes.find(node => node.children.includes('查看源码上下文 ↗')).props.onClick()
  const sourceMeta = nodes => metricsText(nodes.find(node => node.props.className === 'b05-source-meta'))
  assert.ok(sourceMeta(risk.render().nodes).startsWith(locations[1]))

  // The task can carry the repository set before a refreshed Run summary arrives.
  const testCase = await taskPresentationView({ ...task, related_repositories: ['driver'] }, current, { type: 'case', id: 'u/case' })
  testCase.nodes.find(node => node.children.includes('拟覆盖依据 ↗')).props.onClick()
  const basis = testCase.render().nodes.find(node => node.props.className === 'pangea-case-code-links')
  const links = descendants(basis).filter(node => node.type === 'button')
  assert.deepEqual(descendants(basis).filter(node => node.type === 'small').map(metricsText), locations)
  links[1].props.onClick()
  const drawer = testCase.render().nodes
  assert.ok(sourceMeta(drawer).startsWith(locations[1]))
  const choices = descendants(drawer.find(node => node.props['aria-label'] === '选择用例关联代码'))
  assert.deepEqual(choices.filter(node => node.type === 'small').map(metricsText), locations)
  choices.find(node => node.type === 'button' && metricsText(node).includes(locations[0])).props.onClick()
  assert.ok(sourceMeta(testCase.render().nodes).startsWith(locations[0]))
})

test('flow step source links keep their repository in multi-repository runs and stay compact in single-repository runs', async () => {
  const flow = { flow_id: 'flow', title: '读取', role: 'main', mainline_steps: [
    { step_id: 'S1', title: '读取', source_evidence: ['main:src/io.c:42'] },
  ], branches: [] }
  for (const related_repositories of [[], ['driver']]) {
    const current = { run_id: 'run', repository: 'main', related_repositories, details: { business_flows: [flow] } }
    const view = await taskPresentationView({ task_id: 'task', run_id: 'run', status: 'complete' }, current, { type: 'flows' })
    const link = view.nodes.find(node => node.type === 'button' && node.props.title === 'main:src/io.c:42')
    assert.equal(metricsText(link), related_repositories.length ? 'main:src/io.c:42' : 'io.c:42')
  }
})

test('evidence-only case basis preserves all explicit references and unique same-location choices', async () => {
  const nodes = await caseMetricsView([{ record_id: 'evidence-only', kind: 'test_case', evidence: [
    { evidence_id: 'first', location: 'repo:src/a.c:7', observation: '同一行的不同依据', quote: 'FIRST AUTHORED QUOTE' },
    { evidence_id: 'second', location: 'repo:src/a.c:7', observation: '同一行的不同依据', quote: 'SECOND AUTHORED QUOTE' },
    'malformed evidence reference',
  ], body: { title: '仅包含 envelope evidence', purpose: 'branch' } }], [], { type: 'case', id: 'u/evidence-only' })
  const basis = nodes.find(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入')
  assert.ok(basis)
  assert.match(metricsText(basis), /malformed evidence reference/)
  const links = descendants(basis).filter(node => node.type === 'button' && metricsText(node).includes('src/a.c'))
  assert.equal(links.length, 2)
  assert.deepEqual(links.map(link => metricsText(descendants(link).find(node => node.type === 'small'))), ['src/a.c:7', 'src/a.c:7'])
  links[1].props.onClick()
  let current = nodes.render()
  let source = current.find(node => node.props.role === 'dialog' && node.props['aria-label'] === '源码依据')
  assert.match(metricsText(source), /SECOND AUTHORED QUOTE/)
  assert.doesNotMatch(metricsText(source), /FIRST AUTHORED QUOTE/)
  let choices = descendants(source).find(node => node.props['aria-label'] === '选择用例关联代码')
  const buttons = descendants(choices).filter(node => node.type === 'button')
  assert.equal(buttons.filter(node => node.props['aria-pressed']).length, 1)
  assert.equal(buttons[1].props['aria-pressed'], true)
  buttons[0].props.onClick()
  current = nodes.render()
  source = current.find(node => node.props.role === 'dialog' && node.props['aria-label'] === '源码依据')
  assert.match(metricsText(source), /FIRST AUTHORED QUOTE/)
  assert.doesNotMatch(metricsText(source), /SECOND AUTHORED QUOTE/)
  assert.ok(current.some(node => node.props.className === 'pangea-bottom-layer' && node.props['aria-hidden'] === 'true'))
  descendants(source).find(node => node.type === 'button' && metricsText(node) === '返回拟覆盖依据').props.onClick()
  current = nodes.render()
  assert.ok(current.some(node => node.props['aria-label'] === '拟覆盖依据与冻结覆盖输入'))
  assert.ok(!current.some(node => node.props.role === 'dialog' && node.props['aria-label'] === '源码依据'))
})

test('Run exposes original Agent session management and timeline without hiding actionable warnings', async () => {
  const client = await loadClientExports()
  for (const scenario of ['running', 'failed', 'partial', 'unreadable']) {
    let destination
    const current = { run_id: 'run-disclosure', workflow_version: 'source-first-v1',
      lifecycle_status: scenario === 'partial' ? 'complete' : scenario === 'failed' ? 'failed' : 'running',
      terminal: ['failed', 'partial'].includes(scenario), partial_delivery: scenario === 'partial', terminal_error: scenario === 'failed' ? '连接中断，请重试' : null,
      workflow: { steps: [{ step: 1, title: '源码与业务分析', stage: 'analyzing', status: 'running' }], unresolved: [{ message: '恢复路径尚待验证' }] },
      details: { business_flows: [{ flow_id: 'flow-1' }], test_cases: [{ test_case_id: 'case-1' }] },
      reader_health: { status: scenario === 'unreadable' ? 'error' : 'ok', issues: ['用例读取失败'], collection_status: { business_flows: 'readable', test_cases: scenario === 'unreadable' ? 'unavailable' : 'readable' } },
    }
    const before = JSON.stringify(current)
    const nodes = descendants(client.RunWorkspace({ current, navigate(target) { destination = target } }))
    const disclosure = nodes.find(node => node.props.className === 'run-execution-details run-detail-disclosure')
    assert.ok(disclosure)
    assert.notEqual(disclosure.props.open, true)
    assert.ok(descendants(disclosure).some(node => node.props.className === 'run-stages'))
    assert.ok(!descendants(disclosure).some(node => node.type === 'button' && metricsText(node) === 'Agent 会话管理'))
    const outside = nodes.filter(node => !descendants(disclosure).includes(node))
    assert.ok(outside.some(node => node.type === 'button' && metricsText(node) === 'Agent 会话管理'))
    assert.ok(outside.some(node => node.type === client.ExecutionTimelineView))
    const outputs = nodes.find(node => node.props.className === 'run-saved-outputs')
    assert.ok(outputs)
    descendants(outputs).find(node => node.type === 'button' && metricsText(node) === '查看').props.onClick()
    assert.equal(destination, 'flows')
    const alerts = outside.filter(node => node.props.role === 'alert').map(metricsText).join(' ')
    if (scenario === 'failed') assert.match(alerts, /连接中断/)
    if (scenario === 'partial') assert.match(alerts, /恢复路径尚待验证/)
    if (scenario === 'unreadable') assert.match(alerts, /用例读取失败/)
    assert.equal(JSON.stringify(current), before)
  }
})

test('case detail presents chronological 4-beat execution flow and collapses whitebox instrumentation by default', async () => {
  const visibleText = node => {
    if (Array.isArray(node)) return node.map(visibleText).join(' ')
    if (node?.type === 'style') return ''
    if (node?.type === 'details' && !node.props.open) return visibleText(node.children.filter(child => child?.type === 'summary'))
    return node?.children ? visibleText(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''
  }
  const caseBody = {
    format_version: 'behavior-test-case-v1',
    purpose: 'branch',
    test_level: 'developer_assisted',
    execution_readiness: 'needs_instrumentation',
    title: '业务读写负载下触发业务网口闪断 → 会话重连恢复且 I/O 零报错',
    preconditions: ['专用测试业务口已承载稳态读写流量'],
    steps: [
      { action: '【施加故障】执行业务网口链路闪断手段', expected: '【观测恢复】连接在窗口内自动重建，前台业务无 I/O 中断错误' },
    ],
    cleanup: ['确认业务网口链路速率与队列状态恢复稳态'],
    instrumentation: {
      points: [{ id: 'P-1', repo_id: 'repo', path: 'src/conn_fsm.c', symbol: 'conn_internal_retry_cb', action: '模拟瞬断重连计数窗口' }],
    },
  }
  const graybox = await caseMetricsView([{ record_id: 'c1', kind: 'test_case', body: caseBody }], [], { type: 'case', id: 'u/c1' })
  const nodes = graybox.initial
  const setupIdx = nodes.findIndex(n => n.type === 'h3' && n.children.includes('前置条件'))
  const stepsIdx = nodes.findIndex(n => n.type === 'h3' && n.children.includes('操作步骤与逐步预期'))
  const cleanupIdx = nodes.findIndex(n => n.type === 'h3' && n.children.includes('清理动作'))
  assert.ok(setupIdx >= 0 && stepsIdx > setupIdx && cleanupIdx > stepsIdx, '4-beat order: 前置条件 -> 操作步骤与逐步预期 -> 清理动作')
  assert.ok(nodes.some(n => n.props?.className === 'pangea-step-beat-tag' && metricsText(n) === '施加故障'))
  assert.ok(nodes.some(n => n.props?.className === 'pangea-step-beat-tag' && metricsText(n) === '观测恢复'))
  const whiteboxFold = nodes.find(n => n.props?.['aria-label'] === '白盒技术底稿')
  assert.ok(whiteboxFold && !whiteboxFold.props.open, 'whitebox fold is closed by default on non-whitebox cases')
  assert.doesNotMatch(visibleText(nodes[0]), /conn_internal_retry_cb/, 'internal C symbol does not clutter primary visible reading flow')

  const whitebox = await caseMetricsView([{ record_id: 'c2', kind: 'test_case', body: { ...caseBody, test_level: 'whitebox_support' } }], [], { type: 'case', id: 'u/c2' })
  const openFold = whitebox.initial.find(n => n.props?.['aria-label'] === '白盒技术底稿')
  assert.equal(openFold.props.open, true, 'whitebox_support cases auto-expand whitebox fold')
})


test('task header drops Stop as soon as the same Run is complete, before the next task poll', async () => {
  const {taskCanStop} = await loadClientExports()
  const task = {task_id:'one',run_id:'r',data_root:'/one',attempt_id:'a',status:'running',execution_status:'running'}
  const run = {run_id:'r',data_root:'/one',terminal:true,lifecycle_status:'complete'}
  assert.equal(taskCanStop(task,run),false)
  assert.equal(taskCanStop(task,{...run,terminal:false,lifecycle_status:'running'}),true)
  assert.equal(taskCanStop(task,{...run,run_id:'other'}),true)
  assert.equal(taskCanStop(task,{...run,data_root:'/two'}),true)
  assert.equal(taskCanStop(task,{...run,external_execution:{attempt_id:'b'}}),true)
  assert.equal(taskCanStop({...task,status:'stopping',execution_status:'stopping'},run),true)
  assert.equal(taskCanStop(task),true)
})
