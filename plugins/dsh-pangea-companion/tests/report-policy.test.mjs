import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { apply, inspectSourceFirstChildren, interruptSourceFirstChildren, isPangeaWorkspace } from '../src/report-policy.js'

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-source-first-policy-'))
  const rules = path.join(root, '.agents', 'pangea')
  await mkdir(rules, { recursive: true })
  await writeFile(path.join(rules, 'dsh.md'), 'source-first DSH rules')
  for (const role of ['planning', 'analysis', 'review', 'closure']) {
    await writeFile(path.join(rules, `${role}-worker.md`), `# ${role} source-first worker`)
  }
  return root
}

function agent(cwd, id) {
  return {
    id,
    options: { provider: 'test-provider', model: 'test-model', reasoningEffort: 'high' },
    session: { header: { cwd } },
  }
}

function execFor(owner, name, args) {
  let concluded = false
  return {
    agent: owner,
    name,
    arguments: args,
    signal: undefined,
    concludeTurn() { concluded = true },
    get concluded() { return concluded },
  }
}

function harness(execution = async () => ({})) {
  const listeners = new Map()
  const tools = new Map()
  const interrupts = []
  const starts = []
  const followups = []
  const binds = []
  const drains = []
  const continuableSetups = []
  let guard
  const ctx = {
    subagents: {
      interrupt(id) { interrupts.push(id) },
      resolveMaxDepth() { return 2 },
      async startActivation(spec) {
        assert.equal(spec.delivery, 'parent')
        assert.equal(spec.provider, 'spawn')
        assert.equal(spec.maxDepth, 2)
        assert.equal(binds.at(-1).input.task_id, spec.childId)
        starts.push(spec)
        const activation = { childId: spec.childId, async dispose() {} }
        drains.push(activation)
        return activation
      },
      async sendMessage(parent, childId, content, options) {
        followups.push({ parent, childId, content, options })
        return `followup-${followups.length}`
      },
      registerContinuableSetup(setup) {
        continuableSetups.push(setup)
        return () => {}
      },
    },
    tools: {
      register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) },
      guard(value) { guard = value; return () => {} },
    },
    systemPrompt: { section() { return () => {} } },
    on(name, listener) { listeners.set(name, listener); return () => {} },
  }
  const adapter = async (_cwd, operation, input) => {
    binds.push({ operation, input })
    return { action_id: input.action_id, status: 'dispatched' }
  }
  apply(ctx, adapter, execution)
  return {
    tools,
    ctx,
    interrupts,
    drains,
    starts,
    followups,
    binds,
    continuableSetups,
    emit(name, payload) { return listeners.get(name)?.(payload) },
    guard(value) { return guard(value) },
    pre(exec) { return listeners.get('tools/pre-execute')(exec, async () => ({ kind:'allow' })) },
    async post(exec, value) {
      return listeners.get('tools/post-execute')(
        exec,
        { isError: false, value },
        async () => ({ kind: 'accept', value }),
      )
    },
    settle(owner, childId, messageId = `settled-${childId}`) {
      const listener = listeners.get('agent/inbox/inserted')
      return listener({ agent: owner, message: { id: messageId, source: { kind: 'subagent-settled', senderSessionId: childId } } })
    },
  }
}

test('reuses the host report setup instead of registering a duplicate child prompt section', async () => {
  const root = await fixture()
  const h = harness()
  assert.equal(isPangeaWorkspace(root), true)
  assert.deepEqual(h.continuableSetups, [])
})

function action(root, name, actionType = 'dispatch_agent', taskId = null) {
  const taskPath = path.join(root, 'pangea-data', 'runs', 'run-01', 'agent-tasks', `${name}.json`)
  const resultPath = path.join(root, 'pangea-data', 'runs', 'run-01', 'agent-results', `${name}.json`)
  return {
    action_id: `run-01:${name}`,
    action: actionType,
    role: name === 'review' ? 'review' : 'analysis',
    stage: name === 'review' ? 'independent_review' : 'unit_analysis',
    task_path: taskPath,
    task_id: taskId,
    resultPath,
  }
}

async function prepareAction(root, current) {
  await mkdir(path.dirname(current.task_path), { recursive: true })
  await mkdir(path.dirname(current.resultPath), { recursive: true })
  await writeFile(current.task_path, JSON.stringify({
    workflow_version: 'source-first-v1',
    action_id: current.action_id,
    run_id: 'run-01',
    result_path: current.resultPath,
  }))
}

test('dispatch creates one real child and binds the exact Graph action', async () => {
  const root = await fixture()
  const owner = agent(root, 'root-agent')
  const current = action(root, 'analysis-u0')
  await prepareAction(root, current)
  const h = harness()
  const create = execFor(owner, 'pangea_run_create', {})
  await h.post(create, {
    workflow_version: 'source-first-v1',
    run_id: 'run-01',
    data_root: path.join(root, 'pangea-data'),
    actions: [current],
  })
  assert.equal(h.guard(execFor(owner, 'pangea_action_next', { run_id: 'run-01', data_root: path.join(root, 'pangea-data') })), undefined)
  assert.equal(h.guard(execFor(owner, 'pangea_status', {})), undefined)
  assert.equal(h.guard(execFor(owner, 'ask_user_question', {})), undefined)
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  const value = await h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch)
  const childId = h.starts[0].childId
  assert.match(childId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(value, { kind: 'continuable', subagent_id: childId, action_id: current.action_id, bound: true })
  assert.equal(h.starts.length, 1)
  assert.match(h.starts[0].prompt[0].text, /analysis source-first worker/)
  let mask, registry
  h.emit('agent/created', { agent: { id: childId, ctx: { tools: {
    restrict: filter => { mask = filter },
    setRoot: root => { registry = root },
  } } } })
  const local = [{name:'pangea_task_open'}, {name:'cua_run_code'}]
  registry.include({ get: name => local.find(item => item.name === name), getAll: () => local })
  assert.deepEqual(registry.getAll().map(tool => tool.name), ['pangea_task_open'])
  assert.equal(registry.get('cua_run_code'), undefined)
  for (const name of ['pangea_task_open','pangea_result_repair','pangea_result_supersede']) assert.ok(mask.allow.includes(name))
  for (const name of ['bash','read','report']) assert.ok(!mask.allow.includes(name))
  assert.deepEqual(h.binds[0].input, {
    data_root: path.join(root, 'pangea-data'),
    run_id: 'run-01',
    action_id: current.action_id,
    task_id: h.starts[0].childId,
  })
  assert.equal(h.followups.length, 0)
  assert.ok(h.starts[0].prompt[1].text.includes('task_id="' + childId + '"'))
  assert.ok(h.starts[0].prompt[1].text.includes(current.task_path))
  await h.post(dispatch, value)
  assert.equal(dispatch.concluded, true)
})

test('settle merges the returned continuation and reuses the original task', async () => {
  const root = await fixture()
  const owner = agent(root, 'root-agent')
  const current = action(root, 'analysis')
  await prepareAction(root, current)
  const h = harness()
  await h.post(execFor(owner, 'pangea_run_create', {}), {
    workflow_version: 'source-first-v1', run_id: 'run-01',
    data_root: path.join(root, 'pangea-data'), actions: [current],
  })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  const first = await h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch)
  await h.post(dispatch, first)
  await h.settle(owner, h.starts[0].childId)
  const continuation = action(root, 'comparison', 'continue_agent', h.starts[0].childId)
  continuation.stage = 'unit_analysis'
  await prepareAction(root, continuation)
  const settle = execFor(owner, 'pangea_action_settle', {
    data_root: path.join(root, 'pangea-data'), run_id: 'run-01', action_id: current.action_id,
  })
  await h.post(settle, {
    workflow_version: 'source-first-v1', run_id: 'run-01',
    data_root: path.join(root, 'pangea-data'), actions: [continuation],
  })
  const resume = execFor(owner, 'pangea_action_dispatch', { action_id: continuation.action_id })
  const resumed = await h.tools.get('pangea_action_dispatch').execute(resume.arguments, resume)
  assert.equal(resumed.subagent_id, h.starts[0].childId)
  assert.equal(h.starts.length, 1)
  assert.equal(h.followups.length, 1)
  assert.equal(h.followups[0].childId, h.starts[0].childId)
  assert.match(h.followups[0].content[0].text, /pangea_task_open/)
  assert.match(h.followups[0].content[0].text, /本轮阶段要求/)
  assert.match(h.followups[0].content[0].text, new RegExp(continuation.task_path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(h.binds.at(-1).input.task_id, h.starts[0].childId)
  await h.post(resume, resumed)
})

test('child can use only its bound result/source scope and cannot advance lifecycle', async () => {
  const root = await fixture()
  const owner = agent(root, 'root-agent')
  const current = action(root, 'analysis-u1')
  await prepareAction(root, current)
  const h = harness()
  await h.post(execFor(owner, 'pangea_run_create', {}), {
    workflow_version: 'source-first-v1', run_id: 'run-01',
    data_root: path.join(root, 'pangea-data'), actions: [current],
  })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  const value = await h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch)
  await h.post(dispatch, value)
  const child = agent(root, h.starts[0].childId)
  const boundArgs = {
    data_root: path.join(root, 'pangea-data'),
    run_id: 'run-01',
    action_id: current.action_id,
    task_id: h.starts[0].childId,
  }
  assert.equal(h.guard(execFor(child, 'pangea_result_read', boundArgs)), undefined)
  assert.match(h.guard(execFor(child, 'pangea_result_read', { ...boundArgs, run_id: 'run-02' })), /只能使用当前 task/)
  assert.match(h.guard(execFor(child, 'pangea_action_settle', boundArgs)), /只能由根 Agent/)
  assert.match(h.guard(execFor(child, 'write', { file_path: path.join(root, 'pangea-data', 'runs', 'run-01', 'other.json') })), /只能写当前 task/)
  assert.match(h.guard(execFor(child, 'write', { file_path: current.resultPath })), /必须通过已绑定的 result\/plan\/review 工具/)
})

test.skip('internal closure timeout pauses and interrupts the exact original worker', async () => {
  const root = await fixture()
  const owner = agent(root, 'budget-root')
  const current = { ...action(root, 'closure', 'continue_agent', 'original-worker'), stage: 'targeted_closure' }
  await prepareAction(root, current)
  await writeFile(current.task_path, JSON.stringify({ workflow_version: 'source-first-v1', action_id: current.action_id, run_id: 'run-01', result_path: current.resultPath, execution_budget_ms: 20 }))
  const events = []
  const h = harness(async (_cwd, binding, event) => { events.push({ binding, event }) })
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: 'run-01', data_root: path.join(root, 'pangea-data'), actions: [current] })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  const result = await h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch)
  await h.post(dispatch, result)
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.deepEqual(h.interrupts, ['original-worker'])
  assert.deepEqual(events.map(item => item.event), ['started', 'paused'])
  assert.equal(events[1].binding.childId, 'original-worker')
  assert.match(h.guard(execFor(agent(root, 'original-worker'), 'pangea_result_write', {})), /暂停/)
})

test('internal dispatch limits running unit workers to three', async () => {
  const root = await fixture()
  const owner = agent(root, 'cap-root')
  const actions = Array.from({ length: 4 }, (_, i) => action(root, `analysis-${i}`))
  for (const current of actions) await prepareAction(root, current)
  const h = harness()
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: 'run-01', data_root: path.join(root, 'pangea-data'), actions })
  for (const current of actions.slice(0, 3)) {
    const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
    await h.post(dispatch, await h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch))
  }
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: actions[3].action_id })
  await assert.rejects(h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch), /三个单元/)
  assert.equal(h.starts.length, 3)
})

test('replaying dispatch after a lost tool result does not bind, start, or follow up twice', async () => {
  const root = await fixture(), owner = agent(root, 'idempotent-root')
  const current = action(root, 'analysis-replay')
  await prepareAction(root, current)
  const events = [], h = harness(async (_cwd, binding, event) => events.push({ binding, event }))
  const selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  const first = await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch)
  const repeated = await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch)
  assert.deepEqual(repeated, first)
  assert.equal(h.starts.length, 1)
  assert.equal(h.binds.length, 1)
  assert.equal(h.followups.length, 0)
  assert.equal(events.length, 1)
  assert.match(events[0].binding.executionId, /^[0-9a-f-]{36}$/)
  await interruptSourceFirstChildren(selected)
})

test('retries a followup rejected before admission using the same execution identity', async () => {
  const root = await fixture(), owner = agent(root, 'retry-root')
  const current = { ...action(root, 'analysis-retry'), stage: 'unit_analysis', pending_repair: { error: 'repair' } }
  await prepareAction(root, current)
  const events = [], h = harness(async (_cwd, binding, event, _reason, _budget, automatic) => events.push({ binding, event, automatic }))
  const selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  const followup = h.ctx.subagents.startActivation
  h.ctx.subagents.startActivation = async () => { throw new Error('inbox admission rejected') }
  await assert.rejects(h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch), /admission rejected/)
  h.ctx.subagents.startActivation = followup
  await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch)
  assert.equal(h.starts.length, 1)
  assert.equal(h.followups.length, 0)
  assert.equal(events[0].binding.executionId, events[1].binding.executionId)
  assert.equal(events[0].automatic, events[1].automatic)
  await interruptSourceFirstChildren(selected)
})

test('native cancellation is confirmed only after exact tracked children finish draining', async () => {
  const root = await fixture(), owner = agent(root, 'drain-root')
  const current = action(root, 'analysis-drain')
  await prepareAction(root, current)
  const h = harness(), selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  assert.deepEqual(inspectSourceFirstChildren(selected), { known: false, quiescent: false, blocked_reason: '缺少原宿主的子任务释放证据，不能推定旧执行已经停止' })
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch)
  let release
  h.drains[0].dispose = () => new Promise(resolve => { release = resolve })
  const stopping = interruptSourceFirstChildren(selected)
  assert.equal(inspectSourceFirstChildren(selected).quiescent, false)
  assert.deepEqual(h.interrupts, [h.starts[0].childId])
  await Promise.resolve()
  release()
  assert.equal(await stopping, true)
  assert.deepEqual(inspectSourceFirstChildren(selected), { known: true, quiescent: true, blocked_reason: null })
})

test('a runtime without a drain API cannot turn an interrupt request into stop confirmation', async () => {
  const root = await fixture(), owner = agent(root, 'missing-drain-root')
  const current = action(root, 'analysis-no-drain')
  await prepareAction(root, current)
  const h = harness(), selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch)
  const drain = h.drains[0].dispose
  h.drains[0].dispose = async () => { throw new Error('清理失败') }
  await assert.rejects(interruptSourceFirstChildren(selected), /停止尚未确认/)
  assert.equal(inspectSourceFirstChildren(selected).quiescent, false)
  h.drains[0].dispose = drain
  await interruptSourceFirstChildren(selected)
})

test.skip('ignored core execution events do not advance native child state or interrupt a live turn', async () => {
  const root = await fixture(), owner = agent(root, 'ignored-root')
  const current = { ...action(root, 'closure-ignored', 'continue_agent', 'ignored-worker'), stage: 'targeted_closure' }
  await prepareAction(root, current)
  await writeFile(current.task_path, JSON.stringify({ action_id: current.action_id, run_id: 'run-01', result_path: current.resultPath, execution_budget_ms: 10 }))
  let sawPause
  const paused = new Promise(resolve => { sawPause = resolve })
  const h = harness(async (_cwd, _binding, event) => {
    if (event === 'paused') sawPause()
    return event === 'started' ? {} : { event_ignored: true }
  })
  const selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] })
  await h.emit('subagent/start', { id: 'ignored-worker', runId: 'ignored-epoch' })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  await h.post(dispatch, await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch))
  const hold = setTimeout(() => {}, 1000)
  await paused
  clearTimeout(hold)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(h.interrupts, [])
  await h.settle(owner, 'ignored-worker')
  await h.emit('subagent/end', { id: 'ignored-worker', runId: 'ignored-epoch', stopReason: 'completed' })
  assert.equal(inspectSourceFirstChildren(selected).quiescent, false)
  assert.match(h.guard(execFor(owner, 'pangea_action_next', { data_root: selected.dataRoot, run_id: selected.runId })), /仍在运行/)
  await interruptSourceFirstChildren(selected)
})

test('a rejected start for another execution identity never sends a worker followup', async () => {
  const root = await fixture(), owner = agent(root, 'rejected-start-root')
  const current = action(root, 'analysis-rejected-start')
  await prepareAction(root, current)
  const h = harness(async () => ({ event_ignored: true, reason: 'duplicate_execution', execution_id: 'another-execution', status: 'dispatched' }))
  const selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  await assert.rejects(h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch), /未获 Graph 接受/)
  assert.deepEqual(h.followups, [])
  await interruptSourceFirstChildren(selected)
})

test.skip('a late pause from a prior execution cannot interrupt the resumed worker', async () => {
  const root = await fixture(), owner = agent(root, 'late-pause-root')
  const current = { ...action(root, 'closure-race', 'continue_agent', 'original-race-worker'), stage: 'targeted_closure' }
  await prepareAction(root, current)
  const task = { action_id: current.action_id, run_id: 'run-01', result_path: current.resultPath, execution_budget_ms: 10 }
  await writeFile(current.task_path, JSON.stringify(task))
  let pauseStarted, releasePause
  const waiting = new Promise(resolve => { pauseStarted = resolve })
  const events = [], h = harness(async (_cwd, binding, event) => {
    events.push({ binding, event })
    if (event === 'paused') { pauseStarted(); await new Promise(resolve => { releasePause = resolve }) }
  })
  const selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  const response = { workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions: [current] }
  await h.post(execFor(owner, 'pangea_run_create', {}), response)
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  await h.post(dispatch, await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch))
  // Keep the test event loop alive while the production budget timer is unref'd.
  const hold = setTimeout(() => {}, 1000)
  await waiting
  clearTimeout(hold)
  await writeFile(current.task_path, JSON.stringify({ ...task, execution_budget_ms: 10000 }))
  await h.post(execFor(owner, 'pangea_run_resume', {}), response)
  await h.post(dispatch, await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch))
  releasePause()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(h.interrupts, [])
  const starts = events.filter(event => event.event === 'started')
  assert.notEqual(starts[0].binding.executionId, starts[1].binding.executionId)
  assert.equal(events.find(event => event.event === 'paused').binding.executionId, starts[0].binding.executionId)
  assert.equal(h.guard(execFor(agent(root, 'original-race-worker'), 'pangea_result_read', {
    data_root: selected.dataRoot, run_id: selected.runId, action_id: current.action_id, task_id: 'original-race-worker',
  })), undefined)
  await interruptSourceFirstChildren(selected)
})

for (const ordering of ['end-first', 'notice-first']) test(`native lifecycle confirmation ignores old activation and duplicate notices (${ordering})`, async () => {
  const root = await fixture(), owner = agent(root, 'epoch-root')
  const current = action(root, 'analysis-epoch'), next = action(root, 'analysis-next', 'continue_agent')
  await prepareAction(root, current); await prepareAction(root, next)
  const events = [], h = harness(async (_cwd, binding, event) => events.push({ binding, event }))
  const selected = { dataRoot: path.join(root, 'pangea-data'), runId: 'run-01' }
  const response = actions => ({ workflow_version: 'source-first-v1', run_id: selected.runId, data_root: selected.dataRoot, actions })
  await h.post(execFor(owner, 'pangea_run_create', {}), response([current]))
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
  await h.post(dispatch, await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch))
  next.task_id = h.starts[0].childId
  await h.emit('subagent/start', { id: next.task_id, runId: 'epoch-one' })
  if (ordering === 'notice-first') await h.settle(owner, h.starts[0].childId, 'notice-one')
  await h.emit('subagent/end', { id: h.starts[0].childId, runId: 'epoch-one', stopReason: 'completed' })
  if (ordering === 'end-first') await h.settle(owner, h.starts[0].childId, 'notice-one')
  assert.equal(events.filter(event => event.event === 'finished').length, 1)
  assert.equal(inspectSourceFirstChildren(selected).quiescent, true)
  await h.post(execFor(owner, 'pangea_action_settle', { data_root: selected.dataRoot, run_id: selected.runId, action_id: current.action_id }), response([next]))
  await h.emit('subagent/start', { id: h.starts[0].childId, runId: 'epoch-two' })
  const resumed = execFor(owner, 'pangea_action_dispatch', { action_id: next.action_id })
  await h.post(resumed, await h.tools.get(resumed.name).execute(resumed.arguments, resumed))
  await h.emit('subagent/end', { id: h.starts[0].childId, runId: 'epoch-one', stopReason: 'completed' })
  await h.emit('agent/inbox/claimed', { agent: owner, message: { id: 'notice-one', source: { kind: 'subagent-settled', senderSessionId: h.starts[0].childId } } })
  assert.equal(inspectSourceFirstChildren(selected).quiescent, false)
  assert.equal(events.filter(event => event.event === 'finished').length, 1)
  const stopping = interruptSourceFirstChildren(selected)
  await h.emit('subagent/end', { id: next.task_id, runId: 'epoch-two', stopReason: 'aborted' })
  await stopping
})


for (const stage of ['independent_review', 'comparison_review', 'targeted_closure']) {
  for (const actionType of ['dispatch_agent', 'continue_agent']) test(`disabled ${stage} ${actionType} cannot start or resume internal DSH`, async () => {
    const root = await fixture(), owner = agent(root, 'disabled-root'), h = harness()
    const current = { ...action(root, 'disabled', actionType, actionType === 'continue_agent' ? 'original-worker' : null), stage }
    await prepareAction(root, current)
    await h.post(execFor(owner, 'pangea_run_create', {}), { workflow_version: 'source-first-v1', run_id: 'run-01', data_root: path.join(root, 'pangea-data'), actions: [current] })
    const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id: current.action_id })
    await assert.rejects(h.tools.get('pangea_action_dispatch').execute(dispatch.arguments, dispatch), { code: 'MODEL_REVIEW_DISABLED' })
    assert.equal(h.starts.length, 0); assert.equal(h.followups.length, 0); assert.equal(h.binds.length, 0)
  })
}

test('settle waits for the matching child finish acknowledgement, not a file timestamp', async () => {
  const root = await fixture(), owner = agent(root, 'ack-root')
  const current = action(root, 'ack')
  await prepareAction(root, current)
  let acknowledge
  const delayed = new Promise(resolve => { acknowledge = resolve })
  const h = harness(async (_cwd, _binding, event) => event === 'finished' ? delayed : {})
  const data_root = path.join(root, 'pangea-data'), run_id = 'run-01', action_id = current.action_id
  await h.post(execFor(owner,'pangea_run_create',{}), {
    workflow_version:'source-first-v1', run_id, data_root, actions:[current],
  })
  const dispatch = execFor(owner, 'pangea_action_dispatch', { action_id })
  const launched = await h.tools.get(dispatch.name).execute(dispatch.arguments, dispatch)
  await h.post(dispatch, launched)
  const event = { id:launched.subagent_id, runId:'ack-epoch', stopReason:'completed' }
  await h.emit('subagent/start', event)
  const settle = execFor(owner, 'pangea_action_settle', {run_id,data_root,action_id})
  await h.pre(settle)
  assert.match(h.guard(settle), /仍在运行/)
  const ending = h.emit('subagent/end', event)
  let passed = false
  const waiting = h.pre(settle).then(() => { passed = true })
  const other = execFor(owner, 'pangea_action_settle', {run_id,data_root,action_id:'wrong'})
  await h.pre(other)
  assert.match(h.guard(other), /仍在运行/)
  assert.equal(passed, false)
  acknowledge({})
  await Promise.all([waiting, ending])
  assert.equal(h.guard(settle), undefined)
  assert.match(h.guard(other), /exact action_id/)
})
