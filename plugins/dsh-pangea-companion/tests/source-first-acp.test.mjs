import assert from 'node:assert/strict'
import test from 'node:test'
import { createSourceFirstAcpRun, stopSourceFirstAcpRun, workerContinuationPrompt, workerPrompt } from '../src/source-first-acp.js'
import { stopAnalysisRun } from '../src/workbench-api.js'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createRun, runPangea } from '../src/pangea-api.js'
import { companionSnapshot } from '../src/reader.js'
import { AgentSessionStore } from '../src/agent-sessions.js'

const testDataRoot = await mkdtemp(path.join(tmpdir(), 'pangea-acp-unit-'))
test.after(() => rm(testDataRoot, { recursive: true, force: true }))

// Keep fixture failure bounds independent of any test-controlled budget timer.
const fixtureSetTimeout = globalThis.setTimeout, fixtureClearTimeout = globalThis.clearTimeout
function fixtureWatchdog(controller, label, release = () => {}) {
  let timer
  const promise = new Promise((_, reject) => {
    timer = fixtureSetTimeout(() => {
      const error = new Error(`fixture deadline: ${label}`)
      try { release() } finally { controller.abort(error); reject(error) }
    }, 10000)
  })
  void promise.catch(() => {}) // Setup failure must not leave a detached rejection.
  return { promise, clear: () => fixtureClearTimeout(timer) }
}

test('cross-repository investigation survives continuation and only appears for selected source repositories', () => {
  const options = { action: { action_id: 'run:plan', role: 'planning', stage: 'unit_planning' },
    cwd: '/work', dataRoot: '/data', runId: 'run', taskId: 'worker', sameAction: true }
  const policy = { source_investigation_policy: 'repository-local-v1' }
  const selection = { primary_repository: 'A', related_repositories: ['B', 'C'] }
  for (const render of [workerPrompt, workerContinuationPrompt]) {
    const prompt = task => render({ ...options, opened: { task } })
    const message = prompt({ ...policy, ...selection })
    assert.match(message, /主分析仓 "A"，只读关联源码仓 \["B","C"\]/)
    assert.match(message, /省略 --repo-id 和 --path/)
    assert.match(message, /repo_id:path 写入主仓单元的 context_files/)
    const deferred = prompt({ ...policy, deferred_fields: { related_repositories: { input_id: 'task:related_repositories' } } })
    assert.match(deferred, /input-read .*task:related_repositories/)
    for (const old of [{}, selection, policy, { ...policy, test_tool_reference_paths: [{ repo_id: 'tools', path: 'ref' }] }]) {
      assert.doesNotMatch(prompt(old), /跨已选源码仓/)
    }
  }
})

test('worker prompt provides a quoted direct PowerShell CLI call and scratch JSON-file contract', () => {
  const prompt = workerPrompt({ action: { action_id: "run:a'1", role: 'planning', stage: 'unit_planning' }, opened: { task: {} },
    cwd: "D:\\Agent's workspace", dataRoot: "D:\\Data's root", runId: 'run', taskId: 'worker',
    python: "D:\\Python's home\\python.exe", scratchDirectory: 'D:\\data\\runs\\run\\worker-scratch\\worker' })
  assert.ok(prompt.includes("& 'D:\\Python''s home\\python.exe' '-m' 'pangea_agent.cli.main' '--output' 'readable' 'task-open' '--data-root' 'D:\\Data''s root' '--run-id' 'run' '--action-id' 'run:a''1' '--task-id' 'worker'"))
  assert.match(prompt, /当前 worker 临时目录：D:\\data\\runs\\run\\worker-scratch\\worker/)
  assert.match(prompt, /plan-write --unit-file/)
  assert.match(prompt, /result-write\/result-repair --records-file/)
  assert.match(prompt, /供直接阅读；程序解析使用 --output json/)
  assert.match(prompt, /沿用上述直接 CLI 命令及全部绑定参数/)
  assert.match(prompt, /source-read --repo-id ID --path PATH --view text/)
  assert.match(prompt, /插件报未绑定时停止重试，改用上述 Python CLI/)
  assert.match(prompt, /CLI 自身的绑定错误原样报告，由宿主恢复/)
  assert.doesNotMatch(prompt, /json\.loads 解析/)
})

test('16 and 2000 file scopes do not inflate ACP prompts, including repairs and old task views', () => {
  const make = count => {
    const paths = Array.from({ length: count }, (_, i) => ({ repo_id: 'sample', path: `src/file-${i}.c` }))
    return workerPrompt({ action: { action_id: 'r:a', role: 'analysis', stage: 'unit_analysis', task_path: '/task.json',
      pending_repair: { error: { code: 'IncompleteSourceFirstResult', message: 'empty', details: paths }, history: paths } },
    opened: { task: { allowed_paths: paths, all_scope_paths: paths, owned_regions: paths }, prepared_source: { pages: paths } },
    cwd: '/work', dataRoot: testDataRoot, runId: 'r', taskId: 't' })
  }
  assert.equal(make(16), make(2000))
  assert.ok(make(2000).length < 5500)
  assert.doesNotMatch(make(2000), /file-1999|allowed_paths|prepared_source/)
  assert.match(make(2000), /task-open.*精简视图/)
})

test('analysis and closure preserve submission guidance after compaction without importing a new schema', () => {
  for (const stage of ['unit_analysis', 'targeted_closure']) {
    const args = { action: { action_id: 'r:a', role: 'analysis', stage }, opened: { task: {} }, cwd: '/work', dataRoot: '/data', runId: 'r', taskId: 'original' }
    for (const prompt of [workerPrompt(args), workerContinuationPrompt({ ...args, sameAction: true }), workerContinuationPrompt({ ...args, sameAction: false })]) {
      assert.match(prompt, /旧任务未返回 write_contract 或未声明 record_contracts，不表示合同丢失/)
      assert.match(prompt, /仍须完整执行冻结 rubric/)
      assert.match(prompt, /不允许用 note 替代必须交付的结构化记录/)
      assert.match(prompt, /result-write --expected-revision N --records-file/)
      assert.match(prompt, /result-supersede.*--target-record-ids-file.*--replacement-file/)
      assert.match(prompt, /已执行必须保留实际 argv、cwd、退出码、stdout\/stderr/)
      assert.match(prompt, /图表诊断按当前冻结要求逐项核实/)
      assert.match(prompt, /有未确认项如实记录 unresolved，交由 Reviewer 裁决/)
      assert.ok(prompt.length < 5500)
    }
  }
  assert.doesNotMatch(workerPrompt({ action: { stage: 'unit_planning' }, opened: { task: {} }, cwd: '/work' }), /Analysis\/closure 交付说明/)
  const args = { action: { stage: 'unit_analysis' }, cwd: '/work', dataRoot: '/data', runId: 'r', taskId: 't' }
  const legacy = workerPrompt({ ...args, opened: { task: { analysis_profile: 'behavior-test-v1' } } })
  assert.match(legacy, /实际执行过用 executed（不等于 passed）/)
  assert.match(legacy, /path_id,title,node_ids,case_ids/)
  assert.ok(legacy.length < 6500)
  assert.doesNotMatch(workerPrompt({ ...args, opened: { task: { analysis_profile: 'behavior-test-v2', record_contracts: { risk: 'behavior-risk-v2' } } } }), /同一冻结 profile 的 flow.body/)
})

test('first-case frozen guidance survives initial, continuation, compaction and repair without overriding old runs', () => {
  const args = { action: { action_id: 'r:a', stage: 'unit_analysis' }, opened: { task: {} }, cwd: '/work', dataRoot: '/data', runId: 'r', taskId: 'same-worker' }
  for (const repair of [false, true]) {
    const current = { ...args, action: { ...args.action, ...(repair ? { pending_repair: { error: 'exact field diagnostic' } } : {}) } }
    for (const prompt of [workerPrompt(current), workerContinuationPrompt({ ...current, sameAction: true }), workerContinuationPrompt({ ...current, sameAction: false })]) {
      assert.match(prompt, /若当前冻结生成 rubric 含 FIRST-CASE-DELIVERY/)
      assert.match(prompt, /每条 test_case 首次 result-write 前由本 worker 在当前 action/)
      assert.match(prompt, /写好一条即保存，不等 Reviewer/)
      assert.match(prompt, /旧 Run 沿用原合同，不追补历史记录/)
      assert.match(prompt, /analysis_settings、target\/focus、单元 purpose\/归属及工具参考/)
      assert.match(prompt, /deferred_fields 的 input_id 用 input-read 分页读取/)
    }
  }
})

test('Planning carries its public write contract across initial and compacted turns', () => {
  const args = { action: { action_id: 'r:p', stage: 'unit_planning' }, opened: { task: {} }, cwd: '/work', dataRoot: '/data', runId: 'r', taskId: 'original' }
  for (const prompt of [workerPrompt(args), workerContinuationPrompt({ ...args, sameAction: true }), workerContinuationPrompt({ ...args, sameAction: false })]) {
    assert.match(prompt, /plan-write --expected-revision N --unit-file/)
    assert.match(prompt, /真实 region ID 字符串组成 owned_regions\/context_regions/)
    assert.match(prompt, /不包 units\/plan\/kind\/body，不自造 unit_id/)
    assert.match(prompt, /按 target 核对必要主责、依赖和未决边界/)
    assert.match(prompt, /target-first-v1 的未分配候选不是待办/)
    assert.match(prompt, /未知引用、归属冲突等真实诊断仍由本 worker 修正/)
    assert.match(prompt, /compact 后先 result-read 复用真实 unit_id/)
    assert.ok(prompt.length < 6500)
  }
  assert.doesNotMatch(workerPrompt({ ...args, action: { stage: 'unit_analysis' } }), /Planning 写入说明/)
})

test('closure resumes finding-by-finding corrections without discarding global obligations', () => {
  const args = { action: { action_id: 'r:c', stage: 'targeted_closure' }, opened: { task: {} }, cwd: '/work', dataRoot: '/data', runId: 'r', taskId: 'original' }
  for (const prompt of [workerPrompt(args), workerContinuationPrompt({ ...args, sameAction: true }), workerContinuationPrompt({ ...args, sameAction: false })]) {
    assert.match(prompt, /先核实该反例、保存对应替换记录与实际证据，再处理下一项/)
    assert.match(prompt, /新增具体反证必须处理/)
    assert.match(prompt, /仍需完成引用、汇总及冻结规则要求的全局自检/)
    assert.match(prompt, /path 从 body 内部起算/)
    assert.match(prompt, /不与 replacement 同传/)
  }
  assert.doesNotMatch(workerPrompt({ ...args, action: { stage: 'unit_planning' } }), /Closure 按 correction_records/)
})

test('multi-unit comparison checkpoints real review evidence without weakening global review', () => {
  const args = { action: { action_id: 'r:review', role: 'review', stage: 'comparison_review' }, opened: { task: { version_set_id: 'frozen-v1' } }, cwd: '/work', dataRoot: '/data', runId: 'r', taskId: 'original-reviewer' }
  for (const prompt of [workerPrompt(args), workerContinuationPrompt({ ...args, sameAction: true }), workerContinuationPrompt({ ...args, sameAction: false })]) {
    assert.match(prompt, /comparison-read --version-set-id <当前版本> --unit-id <当前单元> --view compact/)
    assert.match(prompt, /读全该单元全部记录及诊断/)
    assert.match(prompt, /立即通过 result-write 保存真实审查依据/)
    assert.match(prompt, /最后仍须完成全局一致性、覆盖与比例复核/)
    assert.match(prompt, /compact 后先 result-read/)
    assert.match(prompt, /不新增机器合同/)
    assert.match(prompt, /全部冻结审查义务完成后才提交真实 decision 和 work-finish/)
    assert.match(prompt, /有反证必须 finding.*不能为了结束而 pass/)
  }
  assert.doesNotMatch(workerPrompt({ ...args, action: { stage: 'unit_planning' } }), /多单元审查按/)
})

test('same-action review repair retains delivery contract with bounded diagnostics', () => {
  const make = count => {
    const paths = Array.from({ length: count }, (_, i) => ({ path: `src/file-${i}.c` }))
    return workerContinuationPrompt({ action: { action_id: 'r:review', action: 'continue_agent', role: 'review', stage: 'comparison_review',
      pending_repair: { error: { code: 'IncompleteSourceFirstResult', message: `missing completion ${'x'.repeat(20000)} REPAIR_TAIL`, details: paths } } },
    opened: { task: { version_set_id: 'already-known-version', allowed_paths: paths } }, cwd: '/work', dataRoot: '/data',
    runId: 'r', taskId: 'original', python: 'python', scratchDirectory: '/scratch/original', sameAction: true })
  }
  const prompt = make(2000)
  assert.equal(make(16), prompt)
  assert.ok(prompt.length < 4600)
  assert.match(prompt, /result-read/)
  assert.match(prompt, /IncompleteSourceFirstResult.*missing completion/)
  assert.match(prompt, /work-finish/)
  assert.match(prompt, /review-decide --expected-revision N --decision-file/)
  assert.match(prompt, /version_set_id.*already-known-version/)
  assert.match(prompt, /result-write --expected-revision N --records-file/)
  assert.match(prompt, /未声明 behavior-review-check-v1/)
  assert.match(prompt, /有反证必须 finding.*不能为了结束而 pass/)
  assert.match(prompt, /当前 worker 临时目录：\/scratch\/original/)
  assert.match(prompt, /source-first-cli-worker\.md/)
  assert.match(prompt, /"--action-id","r:review","--task-id","original"/)
  assert.doesNotMatch(prompt, /身份绑定已完成|REPAIR_TAIL|file-1999|allowed_paths|prepared_source|按 task\.rubric_paths/)
  assert.doesNotMatch(prompt, /先调用 task-open|PowerShell 直接执行 task-open|先读取客户端无关 CLI 合同/)
})

for (const stage of ['independent_review', 'comparison_review', 'targeted_closure']) {
  for (const action of ['dispatch_agent', 'continue_agent']) test(`${stage} ${action} never starts or resumes a worker`, async () => {
    const runId = `${stage}-${action}`, controller = new AbortController(), calls = []
    const run = createSourceFirstAcpRun({ providerId: 'pangea-nga', cwd: '/work', dataRoot: testDataRoot, runId, signal: controller.signal,
      runner: async ({ args }) => { calls.push(args); return { run_id: runId, actions: [{ action_id: 'blocked', action, stage, task_id: action === 'continue_agent' ? 'original' : null }] } },
      pangeaAcp: { start: async () => assert.fail('removed review must not consume tokens') } })
    try { await assert.rejects(run.result, { code: 'MODEL_REVIEW_DISABLED' }); assert.ok(calls.every(args => args[1] === 'next')) }
    finally { controller.abort(); await run.dispose() }
  })
}

for (const failureMode of ['throw', 'diagnostic', 'completed-with-error', 'event-only', 'structured-event-only', 'update-event-only']) {
  test(`input-too-long ${failureMode} pauses original action without empty settlement or retries`, async () => {
    let turns = 0, created = 0
    const calls = [], events = []
    const controller = new AbortController()
    const message = 'Payload Too Large: input too long, exceed max input length, max input length is 169984, current input length is 520281'
    const runId = `context-limit-${failureMode}`
    const run = createSourceFirstAcpRun({ providerId: 'pangea-nga', cwd: '/work', dataRoot: testDataRoot, runId,
      signal: controller.signal, onEvent: async value => events.push(value),
      runner: async ({ args }) => {
        calls.push(args)
        assert.ok(!args.includes('--prepare-source'))
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'next') return { run_id: runId, actions: [{ action_id: `${runId}:a`, action: 'dispatch_agent', role: 'analysis', stage: 'unit_analysis' }] }
        if (args[1] === 'settle') assert.fail('transport failure must not settle an empty result')
        return {}
      },
      pangeaAcp: { start: async (_provider, request) => {
        created++
        return { id: `${runId}-original`, remoteSessionId: `${runId}-remote`, result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => {},
          // The real driver reports zero calls and clears errorSummary at the next prompt.
          // Detection must happen before a zero-tool followup can erase this error.
          readDiagnostics: () => ({ toolCalls: 0, activeToolCount: 0,
            errorSummary: failureMode === 'completed-with-error' && turns === 1 ? message : null }),
          continuePrompt: async () => {
            turns++
            const identity = { agent_session_id: `${runId}-original`, remote_session_id: `${runId}-remote`, request_id: 'driver-1' }
            request.onSessionEvent({ ...identity, type: 'prompt' })
            if (failureMode.endsWith('event-only')) {
              const error = failureMode === 'structured-event-only'
                ? { name: 'ContextOverflowError', data: { message: 'input capacity exhausted' } } : { message }
              request.onSessionEvent(failureMode === 'update-event-only'
                ? { ...identity, type: 'session_update', update: { sessionUpdate: 'session.error', error } }
                : { ...identity, type: 'session.error', error })
              request.onSessionEvent({ ...identity, type: 'turn_end', stop_reason: 'completed' })
            }
            if (failureMode === 'throw') throw new Error(message)
            return { stopReason: failureMode === 'diagnostic' ? 'error' : 'completed', diagnostic: failureMode === 'diagnostic' ? message : '' }
          } }
      } },
    })
    try {
      const result = await run.result
      assert.equal(result.attentionRequired, true)
      assert.match(result.output[0].text, /INPUT_TOO_LONG/)
      assert.equal(turns, 1)
      assert.equal(created, 1)
      assert.ok(calls.some(args => args.includes('paused')))
      assert.ok(!calls.some(args => args.includes('finished')))
      const timeline = await new AgentSessionStore({ dataRoot: testDataRoot, runId }).timeline()
      const segments = timeline.lanes.flatMap(lane => lane.segments)
      assert.equal(segments.length, 1)
      assert.equal(segments[0].status, 'paused')
      assert.ok(segments[0].start_at_ms > 0)
      assert.ok(segments[0].end_at_ms >= segments[0].start_at_ms)
      assert.ok(events.some(event => event.stage === 'source_first_prompt_ready' && event.prompt_bytes > event.prompt_chars))
      assert.ok(events.some(event => event.error_code === 'INPUT_TOO_LONG'))
      assert.ok(!events.some(event => ['source_first_zero_tool_turn', 'source_first_recovering'].includes(event.stage)))
    } finally { controller.abort(); await run.dispose() }
  })
}

for (const scenario of ['throw', 'diagnostic', 'event-only', 'unclosed-tools', 'stale-completion', 'changed-after-fence', 'no-proof', 'rejected-proof', 'invalid-delivery']) {
  test(`context error after saved completion reconciles only a fenced validated delivery: ${scenario}`, async () => {
    const runId = `saved-context-${scenario}`, actionId = `${runId}:a`, controller = new AbortController()
    let prompts = 0, settled = 0, fenced = false, done = false
    const calls = [], events = []
    const run = createSourceFirstAcpRun({ providerId: 'pangea-opencode', cwd: '/work', dataRoot: testDataRoot, runId,
      signal: controller.signal, onEvent: e => events.push(e),
      runner: async ({ args }) => {
        calls.push(args)
        if (args[0] === 'task-open') return { task: {} }
        if (args[0] === 'result-read') return { revision: 4, completion_complete: true,
          completion_declared_revision: scenario === 'stale-completion' || (scenario === 'changed-after-fence' && fenced) ? 3 : 4 }
        if (args[1] === 'next') return { run_id: runId, lifecycle_status: done ? 'complete' : 'running', actions: done ? [] : [{ action_id: actionId, action: 'dispatch_agent', role: 'analysis', stage: 'unit_analysis' }] }
        if (args[1] === 'settle') {
          assert.equal(fenced, true); settled++; done = true
          return scenario === 'invalid-delivery' ? { attention_required: true, validation: { status: 'invalid', recoverable: false, error: { code: 'SEMANTIC_CONTRACT', message: 'required result is missing' } } } : { accepted_revisions: { [actionId]: 4 } }
        }
        return {}
      },
      pangeaAcp: { start: async (_provider, request) => ({ id: `${runId}-original`, remoteSessionId: `${runId}-remote`,
        result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => {},
        ...(scenario === 'no-proof' ? {} : { stopExecution: async () => { fenced = true; return { confirmed: scenario !== 'rejected-proof', processTreeStopped: scenario !== 'rejected-proof' } } }),
        readDiagnostics: () => ({ toolCalls: prompts ? 1 : 0, activeToolCount: scenario === 'unclosed-tools' && prompts ? 1 : 0, processExited: fenced }),
        continuePrompt: async () => {
          prompts++
          if (scenario === 'event-only') {
            request.onSessionEvent({ type: 'prompt', agent_session_id: `${runId}-original`, remote_session_id: `${runId}-remote`, request_id: 'current' })
            request.onSessionEvent({ type: 'session.error', agent_session_id: `${runId}-original`, remote_session_id: `${runId}-remote`, request_id: 'current', error: { message: 'context window exceeds limit (2013)' } })
            return { stopReason: 'completed', protocolStopReason: 'end_turn' }
          }
          if (scenario === 'diagnostic') return { stopReason: 'error', diagnostic: 'context window exceeds limit (2013)' }
          throw new Error('context window exceeds limit (2013)')
        },
      }) },
    })
    try {
      if (scenario === 'rejected-proof') { await assert.rejects(run.result, /停止检查失败/); assert.equal(settled, 0) }
      else {
        const outcome = await run.result
        const reconciled = ['throw', 'diagnostic', 'event-only', 'unclosed-tools', 'invalid-delivery'].includes(scenario)
        assert.equal(settled, reconciled ? 1 : 0)
        assert.equal(Boolean(outcome.attentionRequired), !reconciled || scenario === 'invalid-delivery')
        assert.equal(events.some(e => e.stage === 'source_first_saved_delivery_reconciled'), reconciled)
        assert.equal(calls.some(a => a.includes('paused')), !reconciled)
        if (scenario === 'invalid-delivery') assert.ok(events.some(e => e.stage === 'source_first_action_attention'))
      }
      assert.equal(prompts, 1)
    } finally { controller.abort(); await run.dispose().catch(() => {}) }
  })
}

test('ACP output polling emits only new worker text, with no idle session labels', { timeout: 15000 }, async () => {
  let pendingOutput = '', finished = false
  let releaseTurn, enteredTurn
  const turn = new Promise(resolve => { releaseTurn = resolve })
  const started = new Promise(resolve => { enteredTurn = resolve })
  const controller = new AbortController()
  const watchdog = fixtureWatchdog(controller, 'output polling', () => releaseTurn())
  let run
  try {
    run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', parent: {}, cwd: '/work', dataRoot: testDataRoot,
      runId: 'output-polling', signal: controller.signal,
      runner: async ({ args }) => {
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'next') return { run_id: 'output-polling', lifecycle_status: finished ? 'complete' : 'running',
          actions: finished ? [] : [{ action_id: 'output-polling:planning', role: 'planning', stage: 'unit_planning', action: 'dispatch_agent' }] }
        if (args[1] === 'settle') finished = true
        return {}
      },
      pangeaAcp: { start: async () => ({ id: '236a6dd4-37db-4aff-8a0f-273b45a7e00e', result: Promise.resolve({ stopReason: 'completed' }),
        continuePrompt: async () => { enteredTurn(); await turn; return { stopReason: 'completed' } },
        readOutput: () => { const output = pendingOutput; pendingOutput = ''; return output }, dispose: async () => {},
      }) },
    })
    await Promise.race([started, run.result.then(() => { throw new Error('Run ended before the output-polling prompt') }), watchdog.promise])
    for (let i = 0; i < 20; i++) assert.equal(run.readOutput(), '')
    pendingOutput = '就绪'
    assert.equal(run.readOutput(), '[236a6dd4-37db-4aff-8a0f-273b45a7e00e]\n就绪\n')
    for (let i = 0; i < 20; i++) assert.equal(run.readOutput(), '')
    // Identical text emitted in a later turn is real output, not a duplicate.
    pendingOutput = '就绪'
    assert.match(run.readOutput(), /就绪/)
    pendingOutput = '正在读取源码'
    assert.match(run.readOutput(), /正在读取源码/)
    assert.equal(run.readOutput(), '')
    releaseTurn()
    assert.equal((await Promise.race([run.result, watchdog.promise])).stopReason, 'completed')
    assert.equal(run.readOutput(), '')
    const timeline = await new AgentSessionStore({ dataRoot: testDataRoot, runId: 'output-polling' }).timeline()
    const segments = timeline.lanes.flatMap(lane => lane.segments)
    assert.equal(segments.length, 1)
    assert.equal(segments[0].status, 'finished')
    assert.ok(segments[0].end_at_ms >= segments[0].start_at_ms)
  } finally {
    releaseTurn()
    controller.abort()
    try {
      await Promise.race([Promise.all([run?.result.catch(() => {}), run?.dispose()]), watchdog.promise])
    } finally { watchdog.clear() }
  }
})

test('planning soft budget warns without cancelling, replacing, or repeating the saved plan', async () => {
  const events = [], calls = []
  let finished = false, creations = 0, turns = 0, cancellations = 0, savedPlans = 0
  const controller = new AbortController()
  const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', agentModel: 'requested/model',
    cwd: '/work', dataRoot: testDataRoot, runId: 'planning-soft-budget', attemptId: 'attempt',
    signal: controller.signal, planningSoftBudgetMs: 5, onEvent: async event => events.push(event),
    runner: async ({ args }) => {
      calls.push(args)
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: 'planning-soft-budget', lifecycle_status: finished ? 'complete' : 'running',
        actions: finished ? [] : [{ action_id: 'planning', role: 'planning', stage: 'unit_planning', action: 'dispatch_agent' }] }
      if (args[1] === 'settle') finished = true
      return {}
    }, pangeaAcp: { start: async (_provider, request) => {
      creations++
      return { id: 'planner', remoteSessionId: 'remote-planner', result: Promise.resolve({ stopReason: 'completed' }),
        readDiagnostics: () => ({ model: null, firstEventMs: 3, toolCalls: savedPlans, messageChunks: 0,
          toolOutput: 'private-source', stderrSummary: 'private-stderr' }),
        cancelTurn: async () => { cancellations++; return { confirmed: true } }, dispose: async () => {},
        continuePrompt: async () => {
          turns++; savedPlans++
          request.onDiagnostic({ stage: 'tool_event', lastToolId: 'save-plan', lastToolStatus: 'completed',
            lastToolName: 'private command content', lastToolDurationMs: 2 })
          await new Promise(resolve => setTimeout(resolve, 30))
          return { stopReason: 'completed', protocolStopReason: 'end_turn' }
        } }
    } } })
  try {
    assert.equal((await run.result).attentionRequired, false)
    assert.equal(creations, 1); assert.equal(turns, 1); assert.equal(cancellations, 0); assert.equal(savedPlans, 1)
    assert.equal(calls.filter(args => args[1] === 'settle').length, 1)
    assert.ok(!calls.some(args => args.includes('paused')))
    assert.equal(events.filter(event => event.stage === 'source_first_soft_budget').length, 1)
    const [start, end] = events.filter(event => event.stage === 'source_first_acp_request')
    assert.equal(start.request_id, end.request_id)
    assert.equal(end.request_kind, 'session_prompt'); assert.equal(end.model_request_timing, 'unavailable')
    assert.equal(end.first_token_ms, null); assert.equal(end.first_event_ms, 3)
    assert.equal(end.model, null); assert.equal(end.requested_model, 'requested/model')
    assert.equal(end.agent_session_id, 'planner'); assert.equal(end.remote_session_id, 'remote-planner')
    assert.equal(end.run_id, 'planning-soft-budget'); assert.equal(end.attempt_id, 'attempt')
    assert.ok(end.duration_ms >= 20); assert.equal(end.tool_calls, 1)
    const tool = events.find(event => event.stage === 'source_first_tool_event')
    assert.equal(tool.request_id, end.request_id); assert.equal(tool.execution_id, end.execution_id)
    assert.doesNotMatch(JSON.stringify(events), /private-source|private-stderr|private command content/)
  } finally { controller.abort(); await run.dispose() }
})

test('cancellation while recording request start does not dispatch a prompt', async () => {
  const controller = new AbortController()
  const events = []
  let prompts = 0
  const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', cwd: '/work', dataRoot: testDataRoot,
    runId: 'timing-cancel', signal: controller.signal,
    onEvent: async event => { events.push(event); if (event.stage === 'source_first_acp_request' && event.status === 'start') controller.abort(new Error('stop while logging')) },
    runner: async ({ args }) => args[1] === 'next' ? { run_id: 'timing-cancel', actions: [
      { action_id: 'planning', action: 'dispatch_agent', role: 'planning', stage: 'unit_planning' }] } : { task: {} },
    pangeaAcp: { start: async () => ({ id: 'cancel-planner', result: Promise.resolve({ stopReason: 'completed' }),
      readDiagnostics: () => ({ firstEventMs: 999 }),
      continuePrompt: async () => { prompts++; return { stopReason: 'completed' } }, dispose: async () => {} }) } })
  try {
    await assert.rejects(run.result, /stop while logging/); assert.equal(prompts, 0)
    const end = events.find(event => event.stage === 'source_first_acp_request' && event.status === 'error')
    assert.equal(end.request_dispatched, false); assert.equal(end.first_event_ms, null)
  }
  finally { await run.dispose() }
})

for (const providerId of ['pangea-codeagent', 'pangea-nga', 'pangea-opencode']) {
  test(`${providerId} executes planning and analysis without review sessions`, async () => {
    const steps = [
      ['planning', 'unit_planning'], ['analysis', 'unit_analysis'],
    ]
    let index = 0, created = 0
    const bindings = [], prompts = [], disposed = [], events = [], scratches = []
    const action = () => ({ action_id: `run:${index}`, unit_id: `unit-${index}`, role: steps[index][0], stage: steps[index][1],
      action: steps[index][2] ? 'continue_agent' : 'dispatch_agent', task_id: steps[index][2], task_path: `/run/task-${index}.json` })
    const runner = async ({ args }) => {
      if (args[0] === 'task-open') return { task: { action_id: `run:${index}`, inputs: [], version_set_id: 'comparison-version-fixture' } }
      if (args[1] === 'next') return { run_id: providerId, lifecycle_status: index === steps.length ? 'complete' : 'running', actions: index === steps.length ? [] : [action()] }
      if (args[1] === 'bind') { bindings.push([args[args.indexOf('--action-id') + 1], args.at(-1)]); return {} }
      if (args[0] === 'runs' && args[1] === 'execution') return {}
      assert.equal(args[1], 'settle'); index++; return {}
    }
    const run = createSourceFirstAcpRun({ providerId, agentModel: 'selected/model', parent: {}, cwd: '/work', dataRoot: testDataRoot, runId: providerId,
      signal: new AbortController().signal, runner, onEvent: async event => events.push(event),
      pangeaAcp: { start: async (provider, request) => {
        assert.equal(provider, providerId); assert.equal(request.agentOptions.model, 'selected/model')
        assert.equal('pangeaCliWorker' in request, false)
        assert.ok(path.isAbsolute(request.scratchDirectory))
        scratches.push(request.scratchDirectory)
        const id = `worker-${++created}`
        return { id, result: Promise.resolve({ stopReason: 'completed' }),
          readDiagnostics: () => ({ stage: 'models_received', model: 'selected/model' }),
          continuePrompt: async value => {
            prompts.push([id, value[0].text])
            request.onDiagnostic({ stage: 'file_permission', lastPermissionKind: 'edit', lastPermissionPaths: [path.join(request.scratchDirectory, 'unit.json')], lastPermissionDecision: 'allow_once' })
            request.onDiagnostic({ stage: 'tool_event', lastToolId: `${id}-tool`, lastToolStatus: 'completed' })
            return { stopReason: 'completed' }
          }, dispose: async () => disposed.push(id) }
      } } })
    assert.equal((await run.result).stopReason, 'completed')
    assert.equal(created, 2)
    assert.equal(new Set(scratches).size, 2)
    const finished = events.filter(event => event.stage === 'source_first_worker_finished')
    assert.equal(finished.length, steps.length)
    assert.ok(finished.every(event => event.model === 'selected/model' && event.stop_reason === 'completed'))
    assert.deepEqual(prompts.map(p => p[0]), ['worker-1', 'worker-2'])
    assert.deepEqual(events.filter(event => event.stage === 'source_first_prompt_ready').map(event => event.prompt_kind),
      ['initial', 'initial'])
    assert.deepEqual(events.filter(event => event.stage === 'source_first_acp_request' && event.status === 'start').map(event => event.phase),
      ['task', 'task'])
    for (const stage of ['source_first_file_permission', 'source_first_tool_event']) {
      assert.deepEqual(events.filter(event => event.stage === stage).map(event => event.action_id), ['run:0', 'run:1'])
      assert.deepEqual(events.filter(event => event.stage === stage).map(event => event.action_stage), steps.map(step => step[1]))
      assert.deepEqual(events.filter(event => event.stage === stage).map(event => event.unit_id), steps.map((_, index) => `unit-${index}`))
      for (const event of events.filter(event => event.stage === stage)) {
        const request = events.find(item => item.stage === 'source_first_acp_request' && item.action_id === event.action_id)
        assert.equal(event.execution_id, request.execution_id)
        assert.equal(event.request_id, request.request_id)
      }
    }
    assert.deepEqual(prompts.map(([, prompt]) => prompt.split('\n').find(line => line.startsWith('当前 worker 临时目录：')).split('。')[0]),
      [scratches[0], scratches[1]].map(directory => `当前 worker 临时目录：${directory}`))
    for (const [step, [, prompt]] of prompts.entries()) {
      assert.doesNotMatch(prompt, /\.opencode|\.agents\/pangea|pangea_action_dispatch/)
      assert.match(prompt, /source-first-cli-worker\.md/)
      if (steps[step][2]) {
        assert.doesNotMatch(prompt, /身份绑定已完成|按 task\.rubric_paths|常规 CLI 调用直接使用预置入口/)
        assert.match(prompt, /task-open/)
        assert.match(prompt, new RegExp(`当前角色：${steps[step][0]}；阶段：${steps[step][1]}`))
      }
      assert.doesNotMatch(prompt, /review-decide|review_decision/)
    }
    assert.ok(bindings.some(([actionId, taskId]) => actionId === 'run:1' && taskId === 'worker-2'))
    await run.dispose(); assert.equal(disposed.length, 2)
  })
}

// Transport paths are repeated in both prompts (binding JSON, runnable command,
// scratch directory). They are not repeated task instructions; a longer Windows
// temp path must not change the instruction-compression assertion.
function normalizedPromptLength(prompt, dataRoot) {
  return prompt.replaceAll(JSON.stringify(dataRoot).slice(1, -1), '<data-root>')
    .replaceAll(dataRoot, '<data-root>').length
}

for (const dataRoot of ['/tmp/pangea-acp-unit-XXXXXX', String.raw`C:\Users\runneradmin\AppData\Local\Temp\pangea-acp-unit-XXXXXX`,
  String.raw`C:\Users\runneradmin\AppData\Local\Temp\nested-` + 'long-workspace-'.repeat(30)]) {
  test(`repair instruction compression is independent of data-root length (${dataRoot.length})`, () => {
    const options = { action: { action_id: 'repair:planning', role: 'planning', stage: 'planning', task_path: '/task.json' },
      opened: { task: {} }, cwd: '/work', dataRoot, runId: 'repair-test', taskId: 'original',
      scratchDirectory: (dataRoot.startsWith('C:') ? path.win32 : path.posix).join(dataRoot, 'runs', 'repair-test', 'worker-scratch', '00000000-0000-0000-0000-000000000000') }
    const initial = workerPrompt(options)
    const continuation = workerContinuationPrompt({ ...options, sameAction: true,
      action: { ...options.action, pending_repair: { error: 'bad JSON' } } })
    assert.ok(normalizedPromptLength(continuation, dataRoot) < normalizedPromptLength(initial, dataRoot) / 2)
    // Normalizing the assertion must never shorten/corrupt paths actually sent.
    assert.ok(continuation.includes(JSON.stringify(dataRoot)))
    assert.ok(continuation.includes(options.scratchDirectory))
    assert.match(continuation, /bad JSON/)
    assert.match(continuation, /旧任务仍沿用原冻结范围/)
    assert.match(continuation, /result-read/)
    assert.match(continuation, /work-finish/)
    assert.doesNotMatch(continuation, /身份绑定已完成|先调用 task-open|按 task\.rubric_paths/)
  })
}

test('malformed output returns to the same worker and attention does not fabricate completion', async () => {
  let attempts = 0, creations = 0
  const prompts = [], events = []
  const controller = new AbortController()
  const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', parent: {}, cwd: '/work', dataRoot: testDataRoot, runId: 'repair-test', signal: controller.signal,
    onEvent: async event => events.push(event),
    runner: async ({ args }) => {
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: 'repair-test', lifecycle_status: 'running', actions: [{ action_id: 'repair:planning', role: 'planning', stage: 'planning', task_path: '/task.json',
        action: attempts ? 'continue_agent' : 'dispatch_agent', ...(attempts ? { task_id: 'original', pending_repair: { error: 'bad JSON' } } : {}) }] }
      if (args[1] === 'settle') return { attention_required: ++attempts === 2, validation: { status: 'invalid', recoverable: true } }
      return {}
    },
    pangeaAcp: { start: async () => { creations++; return { id: 'original', result: Promise.resolve({ stopReason: 'completed' }),
      continuePrompt: async value => { prompts.push(value[0].text); return { stopReason: 'completed' } }, dispose: async () => {} } } } })
  const result = await run.result
  assert.equal(creations, 1); assert.equal(prompts.length, 2)
  assert.match(prompts[0], /身份绑定已完成/)
  assert.match(prompts[1], /bad JSON/)
  assert.match(prompts[1], /result-read/)
  assert.match(prompts[1], /work-finish/)
  assert.doesNotMatch(prompts[1], /身份绑定已完成|先调用 task-open|PowerShell 直接执行 task-open|按 task\.rubric_paths/)
  assert.ok(normalizedPromptLength(prompts[1], testDataRoot) < normalizedPromptLength(prompts[0], testDataRoot) / 2)
  assert.deepEqual(events.filter(event => event.stage === 'source_first_prompt_ready').map(event => event.prompt_kind), ['initial', 'continuation'])
  assert.deepEqual(events.filter(event => event.stage === 'source_first_acp_request' && event.status === 'start').map(event => event.phase), ['task', 'continuation'])
  const saved = JSON.parse(await readFile(path.join(testDataRoot, 'runs', 'repair-test', 'acp-workers.json'), 'utf8'))
  assert.equal(saved.workers.original.last_prompt_action_id, 'repair:planning')
  assert.match(result.output[0].text, /attention_required/)
  controller.abort(); await run.dispose()
})

for (const toolsOnFormalTurn of [0, 1]) {
  test(`handshake and task never name a ready reply; a ${toolsOnFormalTurn ? 'working' : 'zero-tool'} turn ${toolsOnFormalTurn ? 'is not re-prompted' : 'gets one short same-session read directive'}`, async () => {
    let settled = 0, toolCalls = 0, handshake
    const prompts = []
    const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', parent: {}, cwd: '/work', dataRoot: testDataRoot, runId: 'ready-only', signal: new AbortController().signal,
      runner: async ({ args }) => {
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'next') return { run_id: 'ready-only', lifecycle_status: settled ? 'complete' : 'running',
          actions: settled ? [] : [{ action_id: 'ready:analysis', role: 'analysis', stage: 'unit_analysis', action: 'dispatch_agent', task_path: '/task.json' }] }
        if (args[1] === 'settle') settled++
        return {}
      },
      pangeaAcp: { start: async (provider, request) => {
        handshake = request.prompt[0].text
        return { id: 'reviewer', result: Promise.resolve({ stopReason: 'completed' }), readDiagnostics: () => ({ toolCalls }),
          continuePrompt: async value => { prompts.push(value[0].text); if (prompts.length === 1) toolCalls += toolsOnFormalTurn; return { stopReason: 'completed' } },
          dispose: async () => {} }
      } } })
    assert.equal((await run.result).stopReason, 'completed')
    assert.doesNotMatch(handshake, /就绪/)
    assert.doesNotMatch(prompts[0], /就绪/)
    // A second zero-tool turn falls through to the existing settlement instead of looping.
    assert.deepEqual(prompts.slice(1), toolsOnFormalTurn ? [] : [`用 read 工具读取 ${path.join('/work', 'docs', 'source-first-cli-worker.md')}。`])
    assert.equal(settled, 1)
    await run.dispose()
  })
}

for (const interruption of ['cancel', 'budget']) {
  for (const phase of ['before-directive', 'during-directive']) {
    test(`zero-tool recovery ${interruption} ${phase} keeps the original session and never settles`, { timeout: 15000 }, async t => {
      const root = await mkdtemp(path.join(tmpdir(), 'pangea-zero-tool-'))
      const runId = 'zero-tool-interruption', controller = new AbortController()
      const bindingPath = path.join(root, 'runs', runId, 'acp-workers.json')
      await mkdir(path.dirname(bindingPath), { recursive: true })
      await writeFile(bindingPath, JSON.stringify({ runId, workers: { original: { providerId: 'pangea-codeagent', remoteSessionId: 'remote-original', quiescent: true } } }))
      let reached, release, finishDirective, paused = false, starts = 0, disposals = 0, settlements = 0
      const interruptedPhase = new Promise(resolve => { reached = resolve })
      const releaseEvent = new Promise(resolve => { release = resolve })
      const prompts = [], events = [], aborts = []
      const nativeSetTimeout = globalThis.setTimeout, nativeClearTimeout = globalThis.clearTimeout
      const budgetMs = 24 * 60 * 60 * 1000, budgetTimers = new Map()
      // These top-level tests run serially (Node's default), and the global
      // mocks are restored in finally. Only this fixture's uniquely long
      // closure timer is controlled. Native
      // filesystem-retry, ACP and watchdog timers must keep making progress.
      // The budget is fired explicitly after reaching the target phase, not
      // enlarged to give platform-dependent startup I/O more time to win.
      if (interruption === 'budget') {
        const nativeAbort = AbortController.prototype.abort
        t.mock.method(AbortController.prototype, 'abort', function (reason) {
          aborts.push({ controller: this, reason })
          return nativeAbort.call(this, reason)
        })
        t.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => {
          if (delay > budgetMs / 2 && delay <= budgetMs) {
            const handle = { unref() { return this }, ref() { return this } }
            budgetTimers.set(handle, () => callback(...args))
            return handle
          }
          return nativeSetTimeout(callback, delay, ...args)
        })
        t.mock.method(globalThis, 'clearTimeout', handle => {
          if (!budgetTimers.delete(handle)) nativeClearTimeout(handle)
        })
      }
      const watchdog = fixtureWatchdog(controller, `${interruption} ${phase}`, () => {
        release(); finishDirective?.({ stopReason: 'aborted' })
      })
      const deadline = watchdog.promise
      let run
      try {
        run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', cwd: root, dataRoot: root, runId,
          parent: {}, signal: controller.signal, ...(interruption === 'budget' ? { closureBudgetMs: budgetMs } : {}),
          onEvent: async event => {
            events.push(event)
            if (event.stage === 'source_first_zero_tool_turn' && phase === 'before-directive') { reached(); await releaseEvent }
          },
          runner: async ({ args }) => {
            if (args[0] === 'task-open') return { task: {} }
            if (args[1] === 'next') return { run_id: runId, workflow_version: 'source-first-v1', review_policy: 'enabled', lifecycle_status: 'running', actions: paused ? [] : [{
              action_id: 'original-action', role: interruption === 'budget' ? 'closure' : 'analysis',
              stage: interruption === 'budget' ? 'targeted_closure' : 'unit_analysis', action: 'continue_agent', task_id: 'original' }] }
            if (args[1] === 'execution' && args.includes('paused')) paused = true
            if (args[1] === 'settle') settlements++
            return {}
          },
          pangeaAcp: { start: async (_provider, request) => {
            starts++
            assert.deepEqual(request.resume, { taskId: 'original', remoteSessionId: 'remote-original' })
            return { id: 'original', remoteSessionId: 'remote-original', readDiagnostics: () => ({ toolCalls: 0 }),
              continuePrompt: async value => {
                prompts.push(value[0].text)
                if (prompts.length === 1) return { stopReason: 'completed' }
                if (phase === 'during-directive') { reached(); return new Promise(resolve => { finishDirective = resolve }) }
                return { stopReason: 'completed' }
              },
              dispose: async () => { disposals++; finishDirective?.({ stopReason: 'aborted' }) } }
          } } })
        // An early completion is a test failure, not a phase we can wait for
        // forever. Observe rejection immediately to avoid detached failures.
        const outcome = run.result.then(value => ({ kind: 'completed', value }), error => ({ kind: 'failed', error }))
        const arrival = await Promise.race([interruptedPhase.then(() => ({ kind: 'phase' })), outcome, deadline])
        assert.equal(arrival.kind, 'phase', `Run ended before ${phase}: ${arrival.error?.message ?? arrival.kind}`)
        if (interruption === 'cancel') controller.abort(new Error('fixture cancellation'))
        else {
          assert.equal(budgetTimers.size, 1, 'exactly one closure deadline is armed at the requested phase')
          const expire = [...budgetTimers.values()][0]
          budgetTimers.clear()
          expire()
        }
        const result = await Promise.race([outcome, deadline])
        if (interruption === 'cancel') {
          assert.equal(result.kind, 'failed')
          assert.match(result.error.message, /fixture cancellation/)
        } else {
          assert.equal(result.kind, 'completed', result.error?.message)
          assert.equal(result.value.attentionRequired, true)
          // Prove the owned turn was cancelled by its budget before test
          // cleanup can mask a missing abort with the outer controller.
          assert.equal(controller.signal.aborted, false)
          const budgetAborts = aborts.filter(event => event.controller !== controller
            && event.reason?.message === '本单元定向修正达到执行预算，保留已保存结果')
          assert.equal(budgetAborts.length, 1, 'the budget aborts exactly one owned turn before fixture cleanup')
        }
        release()
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(prompts.length, phase === 'before-directive' ? 1 : 2)
        assert.equal(starts, 1)
        assert.equal(settlements, 0)
        assert.ok(disposals >= 1)
        assert.equal(events.filter(event => event.stage === 'source_first_zero_tool_turn').length, 1)
        assert.equal(events.filter(event => event.stage === 'source_first_worker_started').length, phase === 'before-directive' ? 1 : 2)
      } finally {
        release(); finishDirective?.({ stopReason: 'aborted' }); controller.abort()
        try {
          await Promise.race([Promise.all([run?.result.catch(() => {}), run?.dispose()]), deadline])
        } finally {
          watchdog.clear()
          budgetTimers.clear()
          t.mock.restoreAll()
          await rm(root, { recursive: true, force: true })
        }
      }
    })
  }
}

test('missing original reviewer never spawns a replacement', async () => {
  const controller = new AbortController()
  const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', cwd: '/work', dataRoot: testDataRoot, runId: 'missing-reviewer', signal: controller.signal,
    runner: async () => ({ run_id: 'missing-reviewer', actions: [{ action: 'continue_agent', action_id: 'comparison', task_id: 'original-reviewer' }] }),
    pangeaAcp: { start: async () => assert.fail('must not replace reviewer') } })
  await assert.rejects(run.result, /原 worker 会话不可续接/)
  controller.abort(); await run.dispose()
})

for (const [mode, closure, fileCount = 1] of [['depth', false], ['speed', false], ['speed', false, 2000]]) test(`host ACP controller completes a real Python Graph in ${mode} mode using bound CLI writes${closure ? ' with closure' : ''} (${fileCount} files)`, {
  skip: !process.env.PANGEA_INTEGRATION_RUNTIME && 'Requires the staged Python runtime',
}, async () => {
  const runtime = process.env.PANGEA_INTEGRATION_RUNTIME
  const cwd = await mkdtemp(path.join(tmpdir(), 'pangea-acp-graph-'))
  const previous = process.env.PYTHONPATH
  process.env.PYTHONPATH = [path.join(runtime, 'src'), previous].filter(Boolean).join(path.delimiter)
  let run
  const controller = new AbortController()
  try {
    await cp(path.join(runtime, '.agents'), path.join(cwd, '.agents'), { recursive: true })
    const repository = path.join(cwd, 'pangea-data', 'repositories', 'sample', 'src')
    await mkdir(repository, { recursive: true })
    await writeFile(path.join(repository, 'tls.c'), 'int tls_connect(int enabled) { return enabled ? 0 : -1; }\n')
    for (let i = 1; i < fileCount; i++) await writeFile(path.join(repository, `dependency-${i}.c`), `int dependency_${i}(void) { return ${i}; }\n`)
    const created = await createRun(cwd, { repository: 'sample', target: 'TLS connect', source_scope: ['src'], mode, effective_context_budget: 204800 })
    let count = 0
    const stages = [], hostEvents = []
    let unitId
    run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', parent: {}, cwd, dataRoot: created.data_root, runId: created.run_id,
      signal: controller.signal, runner: runPangea, onEvent: e => hostEvents.push(e),
      pangeaAcp: { start: async (_provider, request) => {
        await mkdir(request.scratchDirectory, { recursive: true })
        const id = `real-cli-worker-${++count}`
        return { id, result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => {},
          continuePrompt: async prompt => {
            const binding = JSON.parse(prompt[0].text.split('\n').find(line => line.startsWith('每次 CLI')).split('：').slice(1).join('：'))
            const call = (command, args = []) => runPangea({ cwd, args: [command, ...binding, ...args] })
            const snapshotLine = prompt[0].text.split('\n').find(line => line.startsWith('当前 task-open 回包：'))
            const opened = snapshotLine ? JSON.parse(snapshotLine.slice('当前 task-open 回包：'.length)) : await call('task-open')
            const { task } = opened
            if (snapshotLine) {
              assert.ok(['source_first_plan', 'source_first_analysis'].includes(task.task_type), `unexpected snapshot task_type: ${task.task_type}`)
              if (task.task_type === 'source_first_plan') {
                assert.equal(task.planning_io_policy, 'planning-io-v1')
                assert.ok(JSON.stringify(opened).length <= 32000)
                assert.ok(opened.planning_startup.pages.length > 0)
              } else {
                assert.ok(JSON.stringify(opened).length <= 36000)
                assert.ok(opened.analysis_startup.pages.length > 0)
              }
              assert.doesNotMatch(prompt[0].text, /PowerShell 直接执行 task-open/)
            }
            assert.ok(prompt[0].text.length - (snapshotLine?.length ?? 0) < 7000)
            assert.ok(JSON.stringify(task).length < 14000)
            assert.equal(task.allowed_paths, undefined)
            assert.equal(task.all_scope_paths, undefined)
            stages.push([task.task_type, task.review_stage, id])
            const snapshot = await companionSnapshot({ dataRoot: created.data_root, runId: created.run_id })
            assert.equal(snapshot.current.reader_health.trusted, true, JSON.stringify(snapshot.current.reader_warnings))
            if (task.task_type === 'source_first_analysis') {
              unitId = task.unit_id
              if (fileCount > 1) {
                const page = await call('input-read', ['--input-id', 'task:allowed_paths', '--max-chars', '777'])
                assert.ok(page.next_cursor)
                assert.ok(page.text.length <= 777)
                // Compact delivery must not remove legitimate dependency access.
                const source = await call('source-read', ['--repo-id', 'sample', '--path', 'src/dependency-1999.c', '--view', 'text'])
                assert.match(JSON.stringify(source), /dependency_1999/)
                await assert.rejects(call('source-read', ['--repo-id', 'sample', '--path', '../outside.c', '--view', 'text']))
              }
            }
            const current = snapshotLine ? opened.write_contract : await call('result-read')
            let saved
            if (task.task_type === 'source_first_plan') {
              const file = path.join(request.scratchDirectory, 'planning-units.json')
              await writeFile(file, JSON.stringify([{ title: 'TLS 连接', purpose: '验证连接结果', owned_files: [{ repo_id: 'sample', path: 'src/tls.c' }] }]))
              saved = await call('plan-write-batch', ['--expected-revision', String(current.revision), '--units-file', file, '--request-id', `${id}-plan-v1`])
              assert.equal(saved.units.length, 1)
            } else if (task.task_type === 'source_first_analysis') {
              const file = path.join(request.scratchDirectory, 'analysis-records.json')
              await writeFile(file, JSON.stringify([{ kind: 'note', body: '协议 fixture 范围依据；不是模型质量验收。', evidence: ['sample:src/tls.c:1'] }]))
              const first = await call('result-write', ['--expected-revision', String(current.revision), '--records-file', file])
              assert.equal((await call('result-read')).completion, null, 'incremental save must not declare completion')
              await writeFile(file, JSON.stringify([{ kind: 'test_case', body: { format_version: 'behavior-test-case-v1', case_id: 'fixture-case', steps: [{ action: '调用冻结 fixture 的连接入口', expected: '开启 TLS 时返回成功' }], external_observations: [], execution_status: 'not_run' } }]))
              saved = await call('result-write', ['--expected-revision', String(first.revision), '--records-file', file])
              const persisted = await call('result-read')
              assert.equal(persisted.records.length, 2)
              assert.equal(persisted.records[1].body.execution_status, 'not_run')
            } else {
              saved = await call('result-write', ['--expected-revision', String(current.revision), '--records', JSON.stringify([{ kind: 'note', body: '固定回归 fixture：已启用 TLS 时连接成功，未启用时返回失败。', evidence: ['sample:src/tls.c:1'] }])])
            }
            await call('work-finish', ['--revision', String(saved.revision)])
            return { stopReason: 'completed' }
          } }
      } } })
    const completed = await run.result
    assert.equal(completed.stopReason, 'completed')
    assert.equal(count, 2)
    const acceptedEvents = hostEvents.filter(e => e.stage === 'source_first_action_settled')
    assert.equal(acceptedEvents.length, stages.length)
    assert.ok(acceptedEvents.every(e => e.validation === 'valid' && Number.isInteger(e.accepted_revision)))
    assert.equal(stages.length, 2)
    assert.ok(stages.every(stage => ['source_first_plan', 'source_first_analysis'].includes(stage[0])))
    const state = await runPangea({ cwd, args: ['runs', 'get', '--data-root', created.data_root, '--run-id', created.run_id] })
    assert.equal(state.lifecycle_status, 'complete')
  } finally {
    controller.abort(); await run?.dispose()
    if (previous === undefined) delete process.env.PYTHONPATH; else process.env.PYTHONPATH = previous
    await rm(cwd, { recursive: true, force: true })
  }
})

for (const contextError of [false, true]) test(`a ${contextError ? 'context-limited' : 'crashed'} transport is disposed and explicit continuation restores persisted identities`, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-acp-resume-'))
  let taskId, complete = false, starts = 0, disposals = 0
  const scratchDirectories = [], prompts = [], events = []
  const controller = new AbortController()
  let run
  const options = { providerId: 'pangea-codeagent', agentModel: 'model', parent: {}, cwd: root, dataRoot: root, runId: 'resume', signal: controller.signal,
    onEvent: async event => events.push(event),
    runner: async ({ args }) => {
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: 'resume', lifecycle_status: complete ? 'complete' : 'running', actions: complete ? [] : [
        { action_id: 'resume:planning', role: 'planning', stage: 'unit_planning', action: taskId ? 'continue_agent' : 'dispatch_agent', task_id: taskId }] }
      if (args[1] === 'bind') { taskId = args.at(-1); return {} }
      if (args[1] === 'settle') complete = true
      return {}
    }, pangeaAcp: { start: async (_provider, request) => {
      starts++
      assert.equal('pangeaCliWorker' in request, false)
      scratchDirectories.push(request.scratchDirectory)
      if (starts === 2) assert.deepEqual(request.resume, { taskId: 'original', remoteSessionId: 'remote-original' })
      else assert.equal(request.resume, undefined)
      return { id: 'original', remoteSessionId: 'remote-original', result: Promise.resolve({ stopReason: 'completed' }),
        readDiagnostics: () => ({ errorSummary: null, stderrSummary: contextError ? 'old turn: input too long' : '' }),
        continuePrompt: async prompt => { prompts.push(prompt[0].text); if (starts === 1) throw new Error(contextError ? 'input too long' : 'ACP connection closed'); return { stopReason: 'completed' } },
        dispose: async () => { disposals++ } }
    } } }
  try {
    run = createSourceFirstAcpRun(options)
    if (contextError) assert.equal((await run.result).attentionRequired, true)
    else await assert.rejects(run.result, /ACP connection closed/)
    assert.equal(disposals, 1)
    const pausedBinding = JSON.parse(await readFile(path.join(root, 'runs', 'resume', 'acp-workers.json'), 'utf8'))
    assert.equal(pausedBinding.workers.original.last_prompt_action_id, 'resume:planning')
    run = createSourceFirstAcpRun(options)
    assert.equal((await run.result).stopReason, 'completed')
    assert.equal(taskId, 'original')
    assert.equal(starts, 2)
    assert.equal(scratchDirectories[0], scratchDirectories[1])
    const saved = JSON.parse(await readFile(path.join(root, 'runs', 'resume', 'acp-workers.json'), 'utf8'))
    assert.equal(saved.workers.original.scratchDirectory, scratchDirectories[0])
    assert.equal(saved.workers.original.last_prompt_action_id, 'resume:planning')
    assert.equal(prompts.length, 2)
    assert.match(prompts[1], /result-read/)
    assert.doesNotMatch(prompts[1], /身份绑定已完成|先调用 task-open|按 task\.rubric_paths/)
    assert.deepEqual(events.filter(event => event.stage === 'source_first_prompt_ready').map(event => event.prompt_kind), ['initial', 'continuation'])
    // The host allocates a path; only a real provider creates its temporary directory.
    await assert.rejects(stat(scratchDirectories[0]), { code: 'ENOENT' })
  } finally { controller.abort(); await run?.dispose(); await rm(root, { recursive: true, force: true }) }
})

for (const hasPromptMarker of [false, true]) test(`a persisted worker ${hasPromptMarker ? 'with' : 'without'} its last prompt marker keeps its original session and receives the correct compact prompt`, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-acp-old-scratch-'))
  const bindingPath = path.join(root, 'runs', 'old', 'acp-workers.json')
  await mkdir(path.dirname(bindingPath), { recursive: true })
  await writeFile(bindingPath, JSON.stringify({ runId: 'old', workers: { original: { providerId: 'pangea-nga', remoteSessionId: 'remote', quiescent: true,
    ...(hasPromptMarker ? { last_prompt_action_id: 'old:a' } : {}) } } }))
  const controller = new AbortController(), directories = [], prompts = [], events = []
  let starts = 0, complete = false, run
  const options = { providerId: 'pangea-nga', parent: {}, cwd: root, dataRoot: root, runId: 'old', signal: controller.signal,
    onEvent: async event => events.push(event),
    runner: async ({ args }) => {
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: 'old', lifecycle_status: complete ? 'complete' : 'running', actions: complete ? [] : [
        { action_id: 'old:a', role: 'analysis', stage: 'unit_analysis', action: 'continue_agent', task_id: 'original' }] }
      if (args[1] === 'settle') complete = true
      return {}
    }, pangeaAcp: { start: async (_provider, request) => {
      const saved = JSON.parse(await readFile(bindingPath, 'utf8'))
      assert.equal('pangeaCliWorker' in request, false)
      assert.deepEqual(request.resume, { taskId: 'original', remoteSessionId: 'remote' })
      assert.equal(request.scratchDirectory, saved.workers.original.scratchDirectory)
      directories.push(request.scratchDirectory)
      if (++starts === 1) throw new Error('fixture restoration failed')
      return { id: 'original', remoteSessionId: 'remote', result: Promise.resolve({ stopReason: 'completed' }),
        continuePrompt: async prompt => { prompts.push(prompt[0].text); return { stopReason: 'completed' } }, dispose: async () => {} }
    } } }
  try {
    run = createSourceFirstAcpRun(options)
    await assert.rejects(run.result, /fixture restoration failed/)
    run = createSourceFirstAcpRun(options)
    assert.equal((await run.result).attentionRequired, false)
    assert.equal(starts, 2)
    assert.ok(path.isAbsolute(directories[0]))
    assert.equal(directories[0], directories[1])
    assert.equal(prompts.length, 1)
    assert.doesNotMatch(prompts[0], /身份绑定已完成|按 task\.rubric_paths/)
    assert.match(prompts[0], hasPromptMarker ? /result-read/ : /task-open/)
    assert.deepEqual(events.filter(event => event.stage === 'source_first_prompt_ready').map(event => event.prompt_kind),
      [hasPromptMarker ? 'continuation' : 'action_transition'])
    const saved = JSON.parse(await readFile(bindingPath, 'utf8'))
    assert.equal(saved.workers.original.last_prompt_action_id, 'old:a')
    await assert.rejects(stat(directories[0]), { code: 'ENOENT' })
  } finally { controller.abort(); await run?.dispose(); await rm(root, { recursive: true, force: true }) }
})


test('four analysis workers overlap, refill a free slot, and settle out of order without concurrent state writes', async () => {
  const controller = new AbortController()
  let writes = 0, active = 0, peak = 0, created = 0
  const done = new Set(), started = [], releases = new Map()
  const actions = Array.from({ length: 6 }, (_, i) => ({ action_id: `parallel:${i}`, role: 'analysis', stage: 'unit_analysis', action: 'dispatch_agent' }))
  // Assert ordering and overlap after observable progress, not a 200 ms disk-I/O budget.
  const until = async predicate => {
    const deadline = Date.now() + 10000
    while (Date.now() < deadline) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('worker did not progress')
  }
  const run = createSourceFirstAcpRun({ providerId: 'pangea-nga', parent: {}, cwd: '/work', dataRoot: testDataRoot, runId: 'parallel', signal: controller.signal,
    runner: async ({ args }) => {
      writes++; assert.equal(writes, 1)
      await new Promise(resolve => setTimeout(resolve, 1))
      writes--
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: 'parallel', lifecycle_status: done.size === 6 ? 'complete' : 'running', actions: actions.filter(a => !done.has(a.action_id)) }
      if (args[1] === 'settle') done.add(args[args.indexOf('--action-id') + 1])
      return {}
    }, pangeaAcp: { start: async () => {
      const id = `parallel-worker-${++created}`
      return { id, result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => {}, continuePrompt: async prompt => {
        const binding = JSON.parse(prompt[0].text.split('\n').find(line => line.startsWith('每次 CLI')).split('：').slice(1).join('：'))
        const action = binding[binding.indexOf('--action-id') + 1]
        started.push(action); active++; peak = Math.max(peak, active)
        await new Promise(resolve => releases.set(action, resolve)); active--
        return { stopReason: 'completed' }
      } }
    } } })
  try {
    await until(() => started.length === 4)
    assert.equal(peak, 4)
    releases.get('parallel:1')()
    await until(() => started.length === 5)
    assert.ok(done.has('parallel:1')); assert.ok(!done.has('parallel:0'))
    releases.get('parallel:4')()
    await until(() => started.length === 6)
    for (const release of releases.values()) release()
    assert.equal((await run.result).stopReason, 'completed')
    assert.equal(done.size, 6); assert.equal(peak, 4)
  } finally { controller.abort(); for (const release of releases.values()) release(); await run.result.catch(() => {}); await run.dispose() }
})


test('a failed unit stops new dispatch while other running units keep their completed results', { timeout: 15000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'parallel-failure-'))
  const controller = new AbortController()
  let created = 0
  const settled = [], disposed = []
  const releases = []
  const actions = Array.from({ length: 5 }, (_, i) => ({ action_id: `failure:${i}`, role: 'analysis', stage: 'unit_analysis', action: 'dispatch_agent' }))
  const watchdog = fixtureWatchdog(controller, 'failed-unit barrier', () => { for (const release of releases) release() })
  let run
  try {
    run = createSourceFirstAcpRun({ providerId: 'pangea-nga', parent: {}, cwd: root, dataRoot: root, runId: 'failure', signal: controller.signal,
      runner: async ({ args }) => {
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'next') return { run_id: 'failure', actions }
        if (args[1] === 'settle') settled.push(args[args.indexOf('--action-id') + 1])
        return {}
      }, pangeaAcp: { start: async () => {
        const number = created++, id = `worker-${number}`
        return { id, remoteSessionId: `remote-${number}`, result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => disposed.push(id),
          continuePrompt: async () => {
            await new Promise(resolve => { releases.push(resolve); if (releases.length === 4) for (const release of releases) release() })
            if (number === 0) throw new Error('unit transport failed')
            await new Promise(resolve => setTimeout(resolve, 10))
            return { stopReason: 'completed' }
          } }
      } } })
    await assert.rejects(Promise.race([run.result, watchdog.promise]), /unit transport failed/)
    assert.equal(created, 4)
    assert.deepEqual(settled.sort(), ['failure:1', 'failure:2', 'failure:3'])
    assert.equal(disposed.length, 4)
  } finally {
    for (const release of releases) release()
    controller.abort()
    try {
      await Promise.race([Promise.all([run?.result.catch(() => {}), run?.dispose()]), watchdog.promise])
    } finally { watchdog.clear(); await rm(root, { recursive: true, force: true }) }
  }
})

test('paused run disposal closes its owned process tree, retains remote identity and is idempotent', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-terminal-cleanup-'))
  const controller = new AbortController()
  let quiesced = 0, disposed = 0
  const run = createSourceFirstAcpRun({ providerId: 'pangea-nga', agentModel: 'm', parent: {}, cwd: root, dataRoot: root,
    runId: 'cleanup', signal: controller.signal,
    runner: async ({ args }) => args[1] === 'next' ? { run_id: 'cleanup', lifecycle_status: 'running', actions: [
      { action_id: 'cleanup:planning', action: 'dispatch_agent', role: 'planning', stage: 'unit_planning' }] } : {},
    pangeaAcp: { start: async () => ({ id: 'owned', remoteSessionId: 'remote-owned', result: Promise.resolve({ stopReason: 'completed' }),
      continuePrompt: async () => { throw new Error('input too long') }, dispose: async () => { disposed++ },
      quiesceForRecovery: async () => { quiesced++; return { confirmed: true, processTreeStopped: true } } }) } })
  try {
    assert.equal((await run.result).attentionRequired, true)
    await Promise.all([run.dispose(), run.dispose()])
    assert.equal(quiesced, 1)
    assert.equal(disposed, 0)
    const saved = JSON.parse(await readFile(path.join(root, 'runs', 'cleanup', 'acp-workers.json'), 'utf8'))
    assert.equal(saved.workers.owned.remoteSessionId, 'remote-owned')
    assert.equal(saved.workers.owned.quiescent, true)
    assert.equal(saved.workers.owned.requires_process_tree_confirmation, false)
  } finally { controller.abort(); await run.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('workers can discover direct and budget-deferred tool reference indexes on initial and resumed turns', () => {
  for (const task of [
    { test_tool_reference_paths: [{ repo_id: 'tools', path: 'scripts/tool.py' }] },
    { deferred_fields: { test_tool_reference_paths: { input_id: 'task:test_tool_reference_paths', count: 2000 } } },
  ]) {
    const args = { action: { action_id: 'r:a', stage: 'unit_analysis', role: 'analysis' }, opened: { task }, cwd: '/fixture', dataRoot: '/fixture/data', runId: 'r', taskId: 'w' }
    for (const prompt of [workerPrompt(args), workerContinuationPrompt({ ...args, sameAction: true }), workerContinuationPrompt({ ...args, sameAction: false })]) {
      assert.match(prompt, /task\.test_tool_reference_paths/)
      assert.match(prompt, /input-read --input-id task:test_tool_reference_paths/)
      assert.match(prompt, /next_cursor/)
      assert.match(prompt, /source-read --repo-id ID --path PATH --view text/)
      assert.match(prompt, /仅参考，不扩张被测义务、不执行工具/)
      assert.doesNotMatch(prompt, /scripts\/tool\.py/)
    }
  }
  assert.doesNotMatch(workerPrompt({ action: {}, opened: { task: {} }, cwd: '/fixture' }), /本 Run 具有测试工具参考/)
})

test('zero-tool recovery in blind and comparison review preserves one original reviewer', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-zero-tool-reviewer-'))
  const controller = new AbortController(), runId = 'zero-tool-reviewer'
  let stage = 0, starts = 0, toolCalls = 0
  const prompts = [], bound = []
  const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', cwd: root, dataRoot: root, runId,
    parent: {}, signal: controller.signal,
    runner: async ({ args }) => {
      if (args[0] === 'task-open') return { task: { version_set_id: 'version' } }
      if (args[1] === 'next') return { run_id: runId, workflow_version: 'source-first-v1', review_policy: 'enabled', lifecycle_status: stage === 2 ? 'complete' : 'running', actions: stage === 2 ? [] : [{
        action_id: `review:${stage}`, role: 'review', stage: stage ? 'comparison_review' : 'independent_review',
        action: stage ? 'continue_agent' : 'dispatch_agent', ...(stage ? { task_id: 'original' } : {}) }] }
      if (args[1] === 'bind') bound.push(args.at(-1))
      if (args[1] === 'settle') stage++
      return {}
    },
    pangeaAcp: { start: async () => {
      starts++
      return { id: 'original', remoteSessionId: 'remote-original', result: Promise.resolve({ stopReason: 'completed' }),
        readDiagnostics: () => ({ toolCalls }), dispose: async () => {},
        continuePrompt: async value => { prompts.push(value[0].text); if (prompts.length % 2 === 0) toolCalls++; return { stopReason: 'completed' } } }
    } } })
  try {
    assert.equal((await run.result).attentionRequired, false)
    assert.equal(starts, 1)
    assert.equal(stage, 2)
    assert.equal(prompts.length, 4)
    assert.ok(bound.every(id => id === 'original'))
    assert.match(prompts[0], /独立盲审/)
    assert.match(prompts[0], /independent_review/)
    assert.doesNotMatch(prompts[0], /审核暂不执行|review-decide/)
    assert.doesNotMatch(prompts[2], /审核暂不执行/)
    assert.match(prompts[2], /review-decide/)
    assert.match(prompts[2], /comparison_review/)
    assert.equal(prompts[1], prompts[3])
    const saved = JSON.parse(await readFile(path.join(root, 'runs', runId, 'acp-workers.json'), 'utf8'))
    assert.equal(saved.workers.original.remoteSessionId, 'remote-original')
  } finally { controller.abort(); await run.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('closure budget pauses only its original worker, other units complete, explicit continuation restores it', { timeout: 15000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'closure-budget-'))
  const runId = 'closure-budget', controller = new AbortController()
  const actions = Array.from({ length: 5 }, (_, i) => ({ action_id: `${runId}:${i}`, role: 'closure', stage: 'targeted_closure', action: 'continue_agent', task_id: `original-${i}` }))
  const bindings = Object.fromEntries(actions.map((a, i) => [a.task_id, { providerId: 'pangea-nga', remoteSessionId: `remote-${i}`, quiescent: true }]))
  await mkdir(path.join(root, 'runs', runId), { recursive: true })
  await writeFile(path.join(root, 'runs', runId, 'acp-workers.json'), JSON.stringify({ runId, workers: bindings }))
  const done = new Set(), paused = new Set(), resumed = [], events = []
  let active = 0, peak = 0, allowSlow = false
  const firstWaveIds = new Set(actions.slice(0, 4).map(action => action.task_id))
  const firstWaveEntered = new Set()
  let releaseFirstWave
  const firstWaveReady = new Promise(resolve => { releaseFirstWave = resolve })
  const options = { providerId: 'pangea-nga', parent: {}, cwd: root, dataRoot: root, runId, signal: controller.signal, closureBudgetMs: 1000, // Allow binding persistence before testing the slow-worker deadline.

    runner: async ({ args }) => {
      const id = args[args.indexOf('--action-id') + 1]
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: runId, workflow_version: 'source-first-v1', review_policy: 'enabled', lifecycle_status: done.size === 5 ? 'complete' : 'running', attention_required: paused.size > 0, actions: actions.filter(a => !done.has(a.action_id) && !paused.has(a.action_id)) }
      if (args[1] === 'execution') { events.push([id, args[args.indexOf('--event') + 1]]); if (args.includes('paused')) paused.add(id) }
      if (args[1] === 'settle') done.add(id)
      return {}
    }, pangeaAcp: { start: async (_provider, request) => {
      resumed.push(request.resume)
      const id = request.resume.taskId
      if (id === 'original-4') assert.ok(done.size + paused.size > 0, 'fifth worker waits for a free slot')
      let running = false
      return { id, remoteSessionId: request.resume.remoteSessionId,
        dispose: async () => { if (running) { active--; running = false } },
        continuePrompt: async () => {
          running = true; active++; peak = Math.max(peak, active)
          // Binding and event persistence precede each prompt and can take
          // longer than a fast fake turn, especially on Windows. Hold the
          // initial wave until all four prompts enter instead of assuming
          // their startup I/O fits inside a five-millisecond overlap window.
          if (!allowSlow && firstWaveIds.has(id)) {
            firstWaveEntered.add(id)
            if (firstWaveEntered.size === firstWaveIds.size) releaseFirstWave()
            await firstWaveReady
          }
          if (id === 'original-0' && !allowSlow) return new Promise(() => {})
          if (running) { active--; running = false }
          return { stopReason: 'completed' }
        } }
    } } }
  let run
  try {
    run = createSourceFirstAcpRun(options)
    assert.equal((await run.result).attentionRequired, true)
    assert.deepEqual([...firstWaveEntered].sort(), [...firstWaveIds].sort())
    assert.equal(peak, 4)
    assert.equal(done.size, 4)
    assert.deepEqual([...paused], [`${runId}:0`])
    assert.equal(events.filter(([, event]) => event === 'paused').length, 1)
    allowSlow = true; paused.clear() // Simulates the explicit runs resume command, tested against Python separately.
    run = createSourceFirstAcpRun(options)
    assert.equal((await run.result).attentionRequired, false)
    assert.equal(done.size, 5)
    assert.deepEqual(resumed.at(-1), { taskId: 'original-0', remoteSessionId: 'remote-0' })
  } finally {
    releaseFirstWave() // Also release waiting fake turns when an assertion fails.
    controller.abort()
    await run?.result.catch(() => {})
    await run?.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('ACP recovery preserves the frozen extension selection while only sending current grants', async () => {
  const runId = 'extension-resume', providerId = 'pangea-opencode'
  const file = path.join(testDataRoot, 'runs', runId, 'acp-workers.json')
  const original = ['a'.repeat(64), 'b'.repeat(64)]
  const addedLater = 'c'.repeat(64)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ runId, extensionSelection: original, extensionRoles: {dts:original[1],codehub:addedLater}, workers: {
    original: { providerId, remoteSessionId: 'remote', quiescent: true },
  } }))
  for (const available of [[], [original[1]], original]) {
    const events = [], prompts = [], requests = []
    let settled = false, handle, report
    const run = createSourceFirstAcpRun({
      sourceInput:{scenario:'risk-analysis'}, providerId, runId, dataRoot: testDataRoot, cwd: testDataRoot, parent: {}, signal: new AbortController().signal,
      onEvent: event => events.push(event),
      runtime: { pangeaAcpPolicy: { prepareAnalysisExtensions(saved, { required, roles, scenario, dataRoot, onOmit }) {
        assert.equal(scenario,'risk-analysis')
        assert.equal(dataRoot,testDataRoot)
        assert.deepEqual(roles,{dts:original[1]})
        assert.deepEqual(saved, original)
        assert.deepEqual(required, [])
        report = onOmit
        const selection = [...available, addedLater].filter(id => saved.includes(id))
        handle = Object.freeze({ selection, prompt: selection.length ? 'fixture-authorized-extensions' : '' })
        return handle
      } } },
      runner: async ({ args }) => {
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'next') return { run_id: runId, lifecycle_status: 'running', actions: settled ? [] : [
          { action_id: 'analysis', task_id: 'original', role: 'analysis', stage: 'unit_analysis', action: 'continue_agent' },
        ] }
        if (args[1] === 'settle') settled = true
        return {}
      },
      pangeaAcp: { start: async (_, request) => {
        requests.push(request)
        if (request.pangeaAnalysis) {
          report('跳过可选 MCP fixture')
          report('跳过可选 MCP fixture')
        }
        return { id: 'original', remoteSessionId: 'remote', dispose: async () => {},
          continuePrompt: async value => { prompts.push(value[0].text); return { stopReason: 'completed' } } }
      } },
    })
    try { await run.result } finally { await run.dispose() }
    assert.equal(requests.length, 1)
    assert.equal(requests[0].pangeaAnalysis, available.length ? handle : undefined)
    assert.deepEqual(handle.selection, available)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).extensionSelection, original)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).extensionRoles, {dts:original[1]})
    assert.equal(events.filter(e => e.message?.includes('跳过可选 MCP fixture')).length, available.length ? 1 : 0)
    assert.equal(prompts[0].includes('跳过可选 MCP fixture'), Boolean(available.length))
    const missing = original.length - available.length
    assert.equal(events.filter(e => e.message?.includes('扩展未加载')).length, missing ? 1 : 0)
    assert.doesNotMatch(JSON.stringify([events, prompts]), /分析授权|已授权的扩展/)
    assert.equal(prompts[0].includes('扩展未加载'), Boolean(missing))
    assert.equal(prompts[0].includes('fixture-authorized-extensions'), Boolean(available.length))
    for (const id of [...original, addedLater]) assert.ok(!JSON.stringify([events, prompts]).includes(id))
  }
})

test('closure allows one mechanical repair then pauses instead of looping', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'closure-repairs-'))
  const runId = 'repair-limit', controller = new AbortController()
  let turns = 0, repairs = 0, paused = false
  await mkdir(path.join(root, 'runs', runId), { recursive: true })
  await writeFile(path.join(root, 'runs', runId, 'acp-workers.json'), JSON.stringify({ runId, workers: { original: { providerId: 'pangea-nga', remoteSessionId: 'remote', quiescent: true } } }))
  const run = createSourceFirstAcpRun({ providerId: 'pangea-nga', cwd: root, dataRoot: root, runId, parent: {}, signal: controller.signal,
    runner: async ({ args }) => {
      if (args[0] === 'task-open') return { task: {} }
      if (args[1] === 'next') return { run_id: runId, workflow_version: 'source-first-v1', review_policy: 'enabled', lifecycle_status: 'running', attention_required: paused, actions: paused ? [] : [{ action_id: 'closure', task_id: 'original', role: 'closure', stage: 'targeted_closure', action: 'continue_agent', ...(repairs ? { pending_repair: { reason: 'completion missing' } } : {}) }] }
      if (args[1] === 'settle') { repairs++; return { validation: { status: 'incomplete' } } }
      if (args[1] === 'execution' && args.includes('paused')) paused = true
      return {}
    }, pangeaAcp: { start: async () => ({ id: 'original', remoteSessionId: 'remote', dispose: async () => {}, continuePrompt: async () => { turns++; return { stopReason: 'completed' } } }) } })
  try {
    assert.equal((await run.result).attentionRequired, true)
    assert.equal(turns, 2)
    assert.equal(repairs, 2)
  } finally { controller.abort(); await run.dispose(); await rm(root, { recursive: true, force: true }) }
})
for (const order of ['graph-first', 'tree-first', 'superseded', 'mismatch', 'legacy', 'no-proof']) {
  test(`parallel stop records only paired Graph and process-tree acknowledgements (${order})`, { timeout: 10000 }, async () => {
    const cwd = await mkdtemp(path.join(testDataRoot, 'stop-'))
    await mkdir(path.join(cwd, '.agents/pangea'), { recursive: true })
    await writeFile(path.join(cwd, '.agents/pangea/dsh.md'), 'fixture')
    const dataRoot = path.join(cwd, 'pangea-data'), runId = 'stop-run'
    const controller = new AbortController()
    const store = new AgentSessionStore({ dataRoot, runId })
    const ready = Promise.withResolvers(), turn = Promise.withResolvers(), reply = Promise.withResolvers()
    const expected = [], started = new Set()
    const options = { dataRoot, runId, cwd, providerId: 'pangea-opencode', signal: controller.signal,
      runner: async ({ args }) => {
        if (args[1] === 'next') return { run_id: runId, actions: ['a', 'b'].map(action_id =>
          ({ action_id, action: 'dispatch_agent', role: 'analysis', stage: 'unit_analysis' })) }
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'execution') {
          const field = name => args[args.indexOf(name) + 1]
          assert.equal(field('--event'), 'started')
          expected.push({ action_id: field('--action-id'), task_id: field('--task-id'),
            execution_id: field('--execution-id'), execution_finished_at_ms: Date.now() + 10 })
        }
        return {}
      },
      pangeaAcp: { start: async (_, request) => {
        const id = 'worker-' + request.label.at(-1)
        return { id, remoteSessionId: 'remote-' + id, result: Promise.resolve({ stopReason: 'completed' }),
          continuePrompt() { started.add(id); if (started.size === 2) ready.resolve(); return turn.promise },
          ...(order === 'no-proof' ? { dispose: async () => {} } :
            { stopExecution: async () => ({ confirmed: true, processTreeStopped: true }) }) }
      } } }
    const run = createSourceFirstAcpRun(options)
    const ended = run.result.catch(() => {})
    const pauses = async () => (await store.timeline()).lanes.flatMap(l => l.segments.filter(s => s.status === 'paused'))
    try {
      await Promise.race([ready.promise, run.result])
      assert.equal(expected.length, 2)
      const stop = stopAnalysisRun({ cwd, runId, runner: () => reply.promise })
      const send = () => reply.resolve({ run_id: runId, lifecycle_status: 'stopped', workflow_version: 'source-first-v1',
        ...(order === 'legacy' ? {} : { paused_executions: order === 'mismatch'
          ? [{ ...expected[0], action_id: expected[1].action_id }, { ...expected[1], execution_id: 'stale' }]
          : [...expected, ...expected] }) })
      const delayed = order === 'tree-first' || order === 'superseded'
      if (!delayed) { send(); await stop }
      assert.deepEqual(await pauses(), [])
      assert.equal(await stopSourceFirstAcpRun(options), true)
      if (delayed) {
        assert.deepEqual(await pauses(), [])
        const replacement = order === 'superseded' && createSourceFirstAcpRun({ ...options,
          runner: async () => ({ run_id: runId, lifecycle_status: 'complete', actions: [] }) })
        try {
          if (replacement) await replacement.result
          send(); await stop
        } finally { if (replacement) await replacement.dispose() }
      }
      const ok = ['graph-first', 'tree-first'].includes(order)
      assert.equal((await pauses()).length, ok ? 2 : 0)
      for (const item of (await store.list()).items) {
        const page = await store.read(item.session_id)
        const found = page.events.filter(e => e.execution_event === 'paused')
        assert.equal(found.length, ok ? 1 : 0)
        if (ok) {
          const boundary = expected.find(x => x.task_id === item.agent_session_id)
          assert.equal(found[0].execution_id, boundary.execution_id)
          assert.equal(found[0].at_ms, boundary.execution_finished_at_ms)
          assert.equal(found[0].process_tree_stopped, true)
        }
      }
    } finally {
      controller.abort(); turn.resolve({ stopReason: 'aborted' }); reply.resolve({})
      await ended; await run.dispose()
    }
  })
}

test('real Graph stop reaches the original timeline with a confirmed worker tree', {
  skip: !process.env.PANGEA_INTEGRATION_RUNTIME && 'Requires the staged Python runtime', timeout: 30000,
}, async () => {
  const cwd = await mkdtemp(path.join(testDataRoot, 'graph-stop-'))
  const runtime = process.env.PANGEA_INTEGRATION_RUNTIME
  const controller = new AbortController(), entered = Promise.withResolvers(), turn = Promise.withResolvers()
  const previous = process.env.PYTHONPATH
  process.env.PYTHONPATH = [path.join(runtime, 'src'), previous].filter(Boolean).join(path.delimiter)
  let run
  try {
    await cp(path.join(runtime, '.agents'), path.join(cwd, '.agents'), { recursive: true })
    const repository = path.join(cwd, 'pangea-data/repositories/demo/src')
    await mkdir(repository, { recursive: true })
    await writeFile(path.join(repository, 'demo.c'), 'int demo(void) { return 1; }\n')
    const created = await createRun(cwd, { repository: 'demo', target: 'stop', source_scope: ['src'], mode: 'speed', effective_context_budget: 204800 })
    const identity = { cwd, dataRoot: created.data_root, runId: created.run_id }
    run = createSourceFirstAcpRun({ ...identity, signal: controller.signal, runner: runPangea, providerId: 'pangea-opencode',
      pangeaAcp: { start: async () => ({ id: 'planner', remoteSessionId: 'original', result: Promise.resolve({ stopReason: 'completed' }),
        continuePrompt() { entered.resolve(); return turn.promise },
        stopExecution: async () => ({ confirmed: true, processTreeStopped: true }) }) } })
    await Promise.race([entered.promise, run.result])
    const { run: stopped } = await stopAnalysisRun(identity)
    assert.equal(stopped.paused_executions.length, 1)
    await stopSourceFirstAcpRun(identity)
    const lane = (await new AgentSessionStore(identity).timeline()).lanes[0]
    assert.equal(lane.segments.length, 1)
    const [segment] = lane.segments
    assert.equal(segment.status, 'paused')
    assert.equal(segment.execution_id, stopped.paused_executions[0].execution_id)
    assert.equal(segment.end_at_ms, stopped.paused_executions[0].execution_finished_at_ms)
  } finally {
    controller.abort(); turn.resolve({ stopReason: 'aborted' })
    await run?.result.catch(() => {}); await run?.dispose()
    if (previous === undefined) delete process.env.PYTHONPATH
    else process.env.PYTHONPATH = previous
  }
})

for (const ignored of ['duplicate_execution', 'already_started', 'stale_execution', 'already_settled', 'already_finished']) {
  test(`ignored execution boundary ${ignored} never creates a new timeline boundary`, async () => {
    const runId = `timeline-ignored-${ignored}`
    let settled = false
    const executionCalls = []
    const controller = new AbortController()
    const run = createSourceFirstAcpRun({ providerId: 'pangea-codeagent', cwd: '/work', dataRoot: testDataRoot, runId,
      signal: controller.signal,
      runner: async ({ args }) => {
        if (args[0] === 'task-open') return { task: {} }
        if (args[1] === 'next') return { run_id: runId, lifecycle_status: settled ? 'complete' : 'running',
          actions: settled ? [] : [{ action_id: `${runId}:a`, role: 'planning', stage: 'unit_planning', action: 'dispatch_agent' }] }
        if (args[1] === 'execution') { executionCalls.push(args); return { event_ignored: true, reason: ignored } }
        if (args[1] === 'settle') settled = true
        return {}
      },
      pangeaAcp: { start: async () => ({ id: `${runId}-worker`, remoteSessionId: `${runId}-remote`,
        result: Promise.resolve({ stopReason: 'completed' }), continuePrompt: async () => ({ stopReason: 'completed' }),
        dispose: async () => {}, readOutput: () => '' }) },
    })
    try {
      await run.result
      assert.ok(executionCalls.some(args => args[args.indexOf('--event') + 1] === 'finished'))
      assert.ok(executionCalls.every(args => args.includes('--execution-id')))
      assert.equal(new Set(executionCalls.map(args => args[args.indexOf('--execution-id') + 1])).size, 1)
      const store = new AgentSessionStore({ dataRoot: testDataRoot, runId })
      const timeline = await store.timeline()
      assert.equal(timeline.lanes.flatMap(lane => lane.segments).length, 0)
      assert.equal(timeline.lanes.flatMap(lane => lane.events).filter(event => event.kind.startsWith('execution_')).length, 0)
      for (const session of (await store.list()).items) {
        const page = await store.read(session.session_id, { limit: 200 })
        assert.equal(page.events.filter(event => event.stage === 'source_first_execution').length, 0)
      }
    } finally { controller.abort(); await run.dispose() }
  })
}

test('POSIX task and continuation calls keep apostrophes and do not start with a PowerShell operator', () => {
  const input = {action:{action_id:'r:a', role:'analysis', stage:'unit_analysis'}, opened:{task:{}},
    cwd:'/tmp/work', dataRoot:"/tmp/data's root",runId:'r',taskId:'t',python:'/tmp/env/bin/python'}
  for (const [operation, prompt] of [['task-open',workerPrompt(input)],['result-read',workerContinuationPrompt({...input,sameAction:true})]]) {
    assert.ok(prompt.includes("POSIX shell 直接执行 " + operation + "：'/tmp/env/bin/python' '-m'"))
    assert.ok(prompt.includes("'--data-root' '/tmp/data'\\''s root'"))
    assert.doesNotMatch(prompt, /PowerShell 直接执行/)
  }
})

for (const auth of [true, false]) {
  test('OpenCode ready error uses only protocol diagnostics, no provider body: ' + auth, async () => {
    const controller = new AbortController()
    const runId = 'handshake-protocol-' + auth
    let prompts = 0
    const run = createSourceFirstAcpRun({ providerId: 'pangea-opencode', cwd: '/work',
      dataRoot: testDataRoot, runId, signal: controller.signal,
      runner: async ({args}) => {
        if (args[0] === 'task-open') return {task:{}}
        if (args[1] === 'next') return {run_id:runId,lifecycle_status:'running',actions:[
          {action_id:runId+':planning',role:'planning',stage:'unit_planning',action:'dispatch_agent'}]}
        return {}
      },
      pangeaAcp:{start:async()=>({id:runId,remoteSessionId:'remote-'+runId, result:Promise.resolve({stopReason:'error'}),
        readDiagnostics:()=>({errorCode:'-32603',errorSummary:auth?'Authentication Fails, Your api key: HIDDEN is invalid':'timeout HIDDEN',
          toolOutput:'invalid api key',activeToolCount:0, toolCalls:0}),
        continuePrompt:async()=>{prompts++;return {stopReason:'completed'}}, dispose:async()=>{}})}
    })
    try {
      await assert.rejects(run.result, err => {
        assert.match(err.message,auth ? /模型认证失败/ : /初始化未完成：error/)
        assert.doesNotMatch(err.message,/HIDDEN/)
        return true
      })
      assert.equal(prompts,0)
    } finally { controller.abort(); await run.dispose().catch(()=>{}) }
  })
}
