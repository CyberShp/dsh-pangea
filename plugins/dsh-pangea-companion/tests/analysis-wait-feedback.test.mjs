import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'
import { runtimeObservation } from '../src/runtime-observation.js'

let client
const React = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: initial => [initial, () => {}], useRef: current => ({ current }), useEffect() {}, useMemo: read => read() }
vm.runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), {
  window: { __ModuleLoader__: { load(spec) { client = spec.factory(() => React) } } },
  AbortController, URLSearchParams, setTimeout, clearTimeout,
})
const walk = tree => Array.isArray(tree) ? tree.flatMap(walk) : tree?.children ? [tree, ...walk(tree.children)] : []
const marks = (tree, kind) => walk(tree).filter(n => n.type === 'pangea-wait' && n.props.kind === kind).map(n => n.props.mode)

test('analysis model probe uses only the selected workspace, executor and usable catalog', () => {
  const provider = { id:'p', registered:true }, scope = { cwd:'/one', provider_id:'p' }
  const catalog = { provider_id:'p', catalog_id:'ticket', models:[{ id:'m' }] }
  const view = (state, value = '') => client.AgentModelSelect({ provider, cwd:'/one', state:{...scope,...state}, value })
  const pending = view({ status:'loading', started_at:123 })
  assert.deepEqual(marks(pending, 'model'), ['thinking'])
  assert.equal(walk(pending).find(n => n.type === 'select').props.disabled, true)
  assert.equal(walk(pending).find(n => n.type === 'button').props.disabled, true)
  assert.deepEqual(marks(view({ status:'error', error:'offline' }), 'model'), ['error'])
  assert.deepEqual(marks(view({ status:'ready', catalog }), 'model'), ['waiting'])
  assert.deepEqual(marks(view({ status:'ready', catalog }, 'm'), 'model'), ['success'])
  assert.deepEqual(marks(view({ status:'ready', catalog }, 'removed'), 'model'), ['waiting'])
  assert.deepEqual(marks(view({ status:'ready', catalog:{...catalog, models:[]} }), 'model'), ['error'])
  for (const previous of [{ cwd:'/two' }, { provider_id:'q' }]) {
    assert.deepEqual(marks(view({ status:'ready', catalog, ...previous }, 'm'), 'model'), ['idle'])
  }
})

test('run hero and wave follow observed ACP boundaries and reject stale or terminal pulses', () => {
  const task = { attempt_id:'a', run_id:'r', execution_status:'running', status:'running' }
  const seen = []
  const event = (stage, patch = {}) => seen.push({ at:new Date().toISOString(), attempt_id:'a', action_id:'unit', stage, ...patch })
  const check = (mode, values = {}, error = '') => {
    const current = { run_id:'r', lifecycle_status:'running', workflow_version:'source-first-v1', execution_view:{},
      runtime_observation:runtimeObservation(task, seen), ...values }
    const ui = client.RunWorkspace({ task, current, error })
    assert.deepEqual(marks(ui, 'hero'), [mode])
    assert.deepEqual(marks(ui, 'wave'), [mode])
  }
  event('source_first_worker_started', { attempt_id:'prior' })
  check('queued')
  event('source_first_worker_started')
  check('thinking')
  event('source_first_tool_event', { tool_kind:'read', last_tool_status:'in_progress' })
  check('working')
  check('idle', {}, 'read failed')
  check('stopping', { lifecycle_status:'stopping' })
  check('waiting', { lifecycle_status:'attention_required' })
  check('error', { lifecycle_status:'failed' })
  check('idle', { lifecycle_status:'stopped' })
  check('success', { lifecycle_status:'complete', terminal:true })
  event('source_first_tool_event', { last_tool_status:'completed' })
  check('thinking')
  event('source_first_worker_finished')
  check('queued', { execution_view:{actions:[{ status:'turn_finished' }]} })
  check('error', { runtime_observation:{ connection_status:'disconnected' } })
})

test('live Agent session uses protocol chunks, never text, filtered history or replay', () => {
  const session = { session_id:'one', status:'running' }
  const feedback = (event, props = {}, live = true, filter = '') =>
    client.sessionFeedback({ session, tailLoaded:true, events:[event], ...props }, live, filter)
  const message = { type:'session_update', update:{ sessionUpdate:'agent_message_chunk', content:'tool_call in_progress' } }
  assert.equal(feedback({ type:'prompt' }).mode, 'thinking')
  assert.equal(feedback(message).title, '已收到回复片段')
  assert.equal(feedback({type:'session_update',update:{ type:'agent_thought_chunk' }}).title, '已收到推理片段')
  assert.equal(feedback({type:'session_update',update:{ type:'tool_call',status:'in_progress' }}).title, '工具执行中')
  assert.equal(feedback({...message, replay:true}), null)
  assert.equal(feedback({...message, session_id:'other'}), null)
  assert.equal(feedback(message, {detailError:'lost'}), null)
  assert.equal(feedback(message, {}, false), null)
  assert.equal(feedback(message, {}, true, 'past'), null)
  assert.equal(feedback({type:'turn_end'}), null)
})

test('a failed selected asset can be retried without changing the selection or refetching the successful row', async () => {
  const { panelSlot } = await import('./panel-slots.mjs')
  const cwd = '/workspace'
  const states = {
    1: { compatibility:{compatible:true}, capabilities:{repositories:['repo']}, acp_providers:[] },
    16: { type:'create', createStep:2 },
    [panelSlot.createForm]: { repository:'repo', source_scope_text:'src', target:'TLS', scenario:'module-analysis', mode:'depth', asset_ids:['first','slow'] },
    [panelSlot.scopePreview]: { key:JSON.stringify([cwd,undefined,'repo','src']), preview_state:'complete', matched_file_count:1, preview_id:'scope', scope_revision:'rev' },
  }
  let index = 0, last, cleanup, app
  const requests = []
  const react = { ...React, Fragment:Symbol('fragment'), useCallback:fn => fn,
    useState(initial) {
      const i = index++
      if (!(i in states)) states[i] = initial
      return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value }]
    },
    useEffect(effect, deps) {
      if (!String(effect).includes('missingAssetIds') || last && deps.every((x,i) => x === last[i])) return
      cleanup?.(); last = deps; cleanup = effect()
    },
  }
  vm.runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    window:{__ModuleLoader__:{load(spec) { app = spec.factory(() => react) }}},
    AbortController, URLSearchParams, fetch: (url, {signal}) => new Promise(resolve => {
      const id = new URL(url,'http://localhost').searchParams.get('asset_id')
      requests.push({id,signal,done: ok => resolve({ok,json: async () => ok ? {status:'ok',asset:{asset_id:id,title:id+'-file',status:'available',input_revision:'r1'}} : {status:'error',error:'offline'}})})
    }),
  })
  const pages = [], ctx = { pangea:{registerPage: page => pages.push(page)}, effect:fn => fn() }
  app.apply(ctx)
  const render = () => {
    index = 0
    const panel = pages.find(p => p.id === 'analysis').component({ctx,scope:{cwd},visible:true})
    return walk(panel.type(panel.props))
  }
  const next = () => new Promise(resolve => setImmediate(resolve))
  render()
  assert.deepEqual(requests.map(r=>r.id),['first','slow'])
  requests[0].done(true); await next()
  assert.equal(states[panelSlot.assetDetailStatus].first,'loaded')
  assert.equal(states[panelSlot.assetDetailStatus].slow,'loading')
  requests[1].done(false); await next()
  const retry = render().find(node=>node.type==='button' && node.children.includes('重试读取'))
  assert.ok(retry)
  retry.props.onClick(); render()
  assert.deepEqual(requests.map(r=>r.id),['first','slow','slow'])
  requests[2].done(true); await next()
  assert.equal(states[panelSlot.assetDetailStatus].slow,'loaded')
  assert.equal(states[panelSlot.assetLabels].slow.title,'slow-file')
  cleanup?.()
})

test('newer Skill Run overrides an interrupted observation in the banner and activity copy', async () => {
  const { applyTaskExecutionState } = await import('../src/index.js')
  const task = { task_id:'t', run_id:'r', attempt_id:'a', execution_status:'interrupted', status:'failed',
    attempts:[{attempt_id:'a', ended_at:Date.parse('2026-09-07T03:22:11Z')}] }
  const observation = runtimeObservation(task)
  assert.equal(observation.connection_status,'disconnected')
  for (const [updated_at, mode] of [['2026-09-07T03:38:18Z','queued'],['2026-09-07T03:20:00Z','error']]) {
    const current = applyTaskExecutionState({ current:{run_id:'r', lifecycle_status:'running', terminal:false,
      workflow_version:'source-first-v1', execution_view:{}, state_read:{updated_at}} },task,observation).current
    const tree = client.RunWorkspace({task,current})
    assert.deepEqual(marks(tree,'hero'),[mode])
    assert.deepEqual(marks(tree,'wave'),[mode])
    if (mode === 'queued') {
      const info = client.executionObservation(current,task)
      assert.equal(info.activity,'等待新的执行记录')
      assert.doesNotMatch(info.connection,/断开|中断/)
    }
  }
})

test('no current activity is inferred from an earlier attempt or an incomplete session log', () => {
  const session = {session_id:'s',attempt_id:'old',status:'running'}
  const event = {session_id:'s',type:'session_update',update:{type:'agent_thought_chunk'}}
  const state = {session,events:[event],tailLoaded:true}
  const check = (input,attempt='old') => client.sessionFeedback({...state,...input},true,'',attempt)
  assert.equal(check({}).mode,'thinking')
  assert.equal(check({},'new'),null)
  assert.equal(check({events:[{...event,attempt_id:'older'}]}),null)
  assert.equal(check({listRecordingError:'failed'}),null)
  assert.equal(check({detailRecordingError:'failed'}),null)
  assert.equal(check({session:{...session,recording_error:'failed'}}),null)
  assert.equal(check({items:[{...session,recording_error:'failed'}]}),null)
})

test('normalized host tool event replaces raw waiting status and ends exactly at zero active tools', () => {
  const session = {session_id:'s',attempt_id:'a',status:'running'}
  const raw = {session_id:'s',type:'session_update',update:{type:'tool_call',status:'pending'}}
  const activity = (active_tool_count, last_tool_status, extra={}) => client.sessionFeedback({
    session,tailLoaded:true,events:[raw,{type:'host_event',stage:'source_first_tool_event',active_tool_count,last_tool_status,...extra}],
  },true,'','a')
  assert.equal(activity(1,'pending').mode,'queued')
  assert.equal(activity(1,'in_progress').mode,'working')
  assert.equal(activity(2,'pending').mode,'working')
  assert.equal(activity(1,'completed').mode,'working')
  assert.equal(activity(0,'completed'),null)
  assert.equal(activity(0,'in_progress'),null)
  assert.equal(activity(undefined,'in_progress'),null)
  assert.equal(activity(1,'in_progress',{attempt_id:'previous'}),null)
  assert.equal(activity(1,'in_progress',{replay:true}),null)
})
