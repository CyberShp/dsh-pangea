import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createExecutionAgent } from '../src/live-execution-agent.js'
import { executionClock, executionWait } from '../src/live-execution-metrics.js'
import { caseExecutionRequest } from '../src/live-case-request.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { createLiveSkillLearner, createLiveVerificationRunner } from '../src/live-execution-acp.js'

const sample = {
  title: '对象实际状态', target_key: 'object-1', domain: 'fixture',
  steps: [{ action: '读取状态', expected: '状态为就绪' }], constraints: ['只读'],
}
const source = { kind: 'paste', id: 'batch-A' }
const probe = [
  'PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---', 'SSH_CONN:192.0.2.1 51234 192.0.2.20 22',
  'ADDR:2: mgmt0 inet 192.0.2.20/24', '---PANGEA_SNAP_END---',
].join('\n')

async function project(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-case-snapshot-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents/pangea/dsh.md'), '# workspace')
  return root
}

test('standalone agent takes a session factory, handles early rejection and disposes without reading a Run', async () => {
  let disposed = 0
  const run = createExecutionAgent({ launchSession: async ({ record }) => {
    assert.deepEqual(Object.keys(record).sort(), ['agent_model', 'execution_effort', 'id', 'provider_id'])
    return { sessionId: 'session', worker: {
      id: 'child', result: Promise.reject(new Error('transport failure')), dispose: () => { disposed++ },
    } }
  } })
  await assert.rejects(run({ record: { id: 'task', run_id: 'ignored', targets: [sample] },
    signal: new AbortController().signal, onStarted: () => delay(20) }), /transport failure/)
  assert.equal(disposed, 1)
})

test('first timing separates request and tool events, omits replay, cleanup, arbitrary text and raw ACP fields', () => {
  let now = 0
  const clock = executionClock(new Date(0).toISOString(), () => ++now)
  const update = fields => clock.event({ type: 'session_update', update: { sessionUpdate: 'tool_call', ...fields } })
  clock.mark('worker_start')
  clock.event({ type: 'session_bound' })
  clock.event({ type: 'prompt', prompt: 'private' })
  clock.event({ type: 'session_update', replay: true, update: { sessionUpdate: 'tool_call' } })
  assert.equal(clock.metrics.offsets_ms.first_event, undefined)
  assert.match(executionWait(clock.metrics).message, /等待执行器响应/)
  update({ kind: 'execute', toolCallId: 'e', title: 'echo input.json' })
  assert.equal(clock.metrics.offsets_ms.input_read_start, undefined)
  update({ kind: 'read', toolCallId: 'r', title: 'read' })
  const start = now
  update({ sessionUpdate: 'tool_call_update', toolCallId: 'r', rawInput: { filepath: 'C:\\private\\case-1.json' } })
  update({ sessionUpdate: 'tool_call_update', toolCallId: 'e', status: 'completed' })
  assert.equal(clock.metrics.offsets_ms.input_read_end, undefined)
  assert.match(executionWait(clock.metrics).message, /正在读取/)
  update({ sessionUpdate: 'tool_call_update', toolCallId: 'r', status: 'completed' })
  assert.equal(clock.metrics.offsets_ms.input_read_start, start)
  assert.equal(clock.metrics.input_read_status, 'completed')
  assert.match(executionWait(clock.metrics).message, /读取已结束/)
  clock.mark('first_request')
  assert.equal(executionWait(clock.metrics), undefined)
  clock.receipt({ phase: 'preflight', kind: 'exec' })
  clock.receipt({ phase: 'cleanup', kind: 'exec' })
  assert.equal(clock.metrics.offsets_ms.first_receipt, undefined)
  clock.receipt({ phase: 'worker', kind: 'exec', blocked: true })
  clock.receipt({ phase: 'worker', kind: 'exec', blocked: false })
  assert.ok(clock.metrics.first_receipt_blocked)
  assert.doesNotMatch(JSON.stringify(clock.metrics), /private|\.json|rawInput/)
  const shell = executionClock(new Date(0).toISOString(), () => ++now)
  shell.event({ type: 'prompt' })
  shell.event({ type: 'session_update', update: { sessionUpdate: 'tool_call', kind: 'execute',
    toolCallId: 'shell', rawInput: { command: 'cat ./input.json' }, status: 'failed' } })
  assert.equal(shell.metrics.input_read_status, 'failed')
})

test('structured cases cannot override host options, supply Run paths, lose expectations or merge duplicate keys', () => {
  for (const patch of [
    { source_run_id: 'forged' }, { provider_id: 'bad' }, { target_key: 'bad\nname' },
    { tool_reference_files: ['/other'] }, { steps: ['read'] }, { steps: [] }, { constraints: [{ password: 'no' }] },
    { steps: [{ ...sample.steps[0], scratchDirectory: '/other' }] }, { variants: [{}] },
    { execution_readiness: 'needs_instrumentation' },
  ]) assert.throws(() => caseExecutionRequest({ source, cases: [{ ...sample, ...patch }] }))
  assert.throws(() => caseExecutionRequest({ source, cases: [sample, sample] }), /重复/)
  assert.throws(() => caseExecutionRequest({ source: { ...source, kind: 'analysis' }, cases: [sample] }), /来源/)
  const req = caseExecutionRequest({ source, cases: [sample], environment_id: 'fake' },
    { environment_id: 'lab', run_id: 'ignored', analysis_context: { risks: ['not-authorized'] } })
  assert.equal(req.environment_id, 'lab')
  assert.equal(req.run_id, undefined)
  assert.equal(req.analysis_context, undefined)
  assert.notEqual(caseExecutionRequest({ source, cases: [{ ...sample, title: 'changed' }] }).case_source.revision,
    req.case_source.revision)
})

for (const kind of ['import', 'paste', 'api']) {
  test(kind + ' runs without an analysis Run, reuses the gateway and validates actual receipts', async t => {
    const root = await project(t)
    const env = { id: 'lab', host: { ip: '192.0.2.20' } }
    const ssh = { exec: async (_, command) => ({ success: true, exit_code: 0,
      stdout: command.includes('PANGEA_PREFLIGHT_OK') ? probe : 'ready' }) }
    const waiting = Promise.withResolvers()
    const proceed = Promise.withResolvers()
    const service = new LiveVerificationService({
      environments: { get: async () => env }, ssh,
      learnSkills: () => assert.fail('no frozen Run'),
      validateModel: async ({ model }) => { assert.equal(model, 'exec'); return model },
      runWorker: async ({ record, gatewayUrl, gatewayToken, inputPath, onSessionEvent }) => {
        waiting.resolve()
        await proceed.promise
        const input = JSON.parse(await readFile(inputPath))
        assert.equal(input.source_snapshot_root, undefined)
        assert.equal(input.targets[0].title, sample.title)
        assert.equal(record.run_id, null)
        assert.equal(record.learning_model, undefined)
        onSessionEvent({ type: 'prompt' })
        const result = await fetch(gatewayUrl + '/exec', { method: 'POST',
          headers: { Authorization: 'Bearer ' + gatewayToken },
          body: JSON.stringify({ target: 'host', command: 'read status' }) })
        const receipt = await result.json()
        assert.equal(receipt.stdout, 'ready')
        return { card_feedback: [{ card_id: 'external' }], items: [{
          target_key: sample.target_key, business_outcome: 'met', observed_behavior: 'ready',
          steps: [{ step_index: 1, observation: 'ready', evidence_command_ids: [receipt.command_id] }],
          cleanup_verified: true, notes: '经验建议：未经确认的外部反馈',
        }] }
      },
    })
    t.after(() => service.dispose())
    const options = { dataRoot: root, cwd: root, environment_id: 'lab', agent_model: 'exec',
      execution_effort: 'low', learning_model: 'unused' }
    const batch = { source: { ...source, kind }, cases: [structuredClone(sample)] }
    const pending = service.startCases(batch, options)
    batch.cases[0].title = 'changed after dispatch'
    const task = await pending
    const active = [...service.active.values()][0]
    try {
      await Promise.race([waiting.promise, active.done])
      assert.equal((await service.startCases({ ...batch, cases: [sample] }, options)).id, task.id)
      await assert.rejects(service.startCases({ ...batch, cases: [sample] },
        { ...options, execution_effort: 'high' }), /占用|使用|正在/)
      await assert.rejects(service.startCases({ source: { kind, id: 'other' }, cases: [sample] }, options), /占用|使用|正在/)
      const live = await service.get(root, task.id)
      assert.ok(live.task.execution_metrics.offsets_ms.worker_start >= 0)
    } finally { proceed.resolve() }
    await active.done
    const { task: done, transcript } = await service.get(root, task.id)
    assert.equal(done.status, 'completed', done.error)
    assert.equal(done.case_source.kind, kind)
    assert.equal(done.recorded_card_feedback, undefined)
    assert.equal(done.skill_learning, undefined)
    assert.equal(done.case_results[0].business_outcome, 'met')
    const o = done.execution_metrics.offsets_ms
    assert.ok(o.first_receipt >= o.first_request && o.first_request >= o.prompt_sent)
    assert.equal(o.first_receipt, Date.parse(transcript.find(r => r.phase === 'worker').at) - Date.parse(done.created_at))
    assert.ok(o.finished >= o.worker_end)
    assert.equal(o.learning_start, undefined)
    assert.equal((await service.listSummaries(root))[0].case_source.id, source.id)
  })
}

test('learner and verifier have separate model and tool scopes', async t => {
  const cwd = await project(t)
  const starts = []
  const bindings = []
  const runtime = { agents: { get: () => ({ id: 'parent' }) }, pangeaAcp: { start: async (_, spec) => {
    await spec.beforeFirstPrompt({ id: 'child', remoteSessionId: 'remote' })
    assert.equal(bindings.length, starts.length + 1)
    starts.push(spec)
    return { id: 'child', result: Promise.resolve('{}'), readDiagnostics: () => ({
      verificationEffortRequested: 'low', verificationEffortActual: 'medium', verificationEffortStatus: 'unsupported',
    }) }
  } } }
  const adapters = { resolveModel: async (_, { model }) => model, createSession: async () => 'session' }
  const options = { record: { id: 'task', mode: 'case', agent_model: 'quick', execution_effort: 'low', learning_model: 'study' },
    scratchDirectory: cwd, cwd, signal: new AbortController().signal, onStarted: info => bindings.push(info), prompt: 'test' }
  await createLiveSkillLearner(runtime, adapters)(options)
  let diagnostics
  await createLiveVerificationRunner(runtime, adapters)({ ...options,
    outputPath: path.join(cwd, 'result.json'), gatewayConfigPath: path.join(cwd, '.gateway.json'),
    validateOutput: value => ({ ok: true, value }), onDiagnostics: diag => { diagnostics = diag },
  })
  assert.equal(bindings.length, 2)
  assert.deepEqual(bindings.map(b => b.remote_session_id), ['remote', 'remote'])
  assert.deepEqual(starts.map(s => s.agentOptions), [{ model: 'study' }, { model: 'quick', verificationEffort: 'low' }])
  assert.equal(starts[0].pangeaVerificationMcp, undefined)
  assert.equal(starts[1].pangeaVerificationMcp.name, 'liveverify')
  assert.equal(diagnostics.verification_effort_status, 'unsupported')
  assert.equal(diagnostics.verification_effort_actual, 'medium')
})

test('exit starts at the most recent observed turn and does not infer a process exit', () => {
  let now = 0
  const clock = executionClock(new Date(0).toISOString(), () => ++now)
  const { offsets_ms: o } = clock.metrics
  clock.event({ type: 'prompt' })
  clock.event({ type: 'turn_end', replay: true })
  assert.equal(o.last_turn_end, undefined)
  clock.event({ type: 'turn_end' })
  assert.equal(o.last_turn_end, 2)
  clock.event({ type: 'prompt' })
  assert.equal(o.last_turn_end, undefined)
  assert.equal(o.prompt_sent, 1)
  clock.event({ type: 'turn_end' })
  clock.event({ type: 'process_exit', error: { message: 'no evidence' } })
  assert.equal(o.process_exit, undefined)
  clock.event({ type: 'process_exit' })
  clock.mark('worker_end')
  clock.event({ type: 'prompt' })
  assert.equal(o.process_exit - o.last_turn_end, 1)
  assert.doesNotMatch(JSON.stringify(o), /evidence/)
})

test('host times the real disposal promise even on errors and never drops the final cleanup', async t => {
  const root = await project(t)
  const ssh = { exec: async () => ({ success: true, exit_code: 0, stdout: probe }) }
  const hold = Promise.withResolvers()
  const reached = Promise.withResolvers()
  let refusal
  const service = new LiveVerificationService({
    environments: { get: async () => ({ id: 'lab', host: { ip: '192.0.2.20' } }) }, ssh,
    runWorker: createExecutionAgent({ launchSession: async ({ onSessionEvent, gatewayConfigPath }) => {
      const { url, token } = JSON.parse(await readFile(gatewayConfigPath))
      onSessionEvent({ type: 'prompt' })
      onSessionEvent({ type: 'turn_end' })
      return { sessionId: 'local', worker: { id: 'test', result: Promise.reject(new Error('original error')),
        dispose: async () => {
          reached.resolve()
          await hold.promise
          refusal = (await fetch(url + '/exec', {
            method: 'POST', headers: { authorization: 'Bearer ' + token },
            body: JSON.stringify({ target: 'host', command: 'echo late' }),
          })).status
          throw new Error('private cleanup details')
        },
      } }
    } }),
  })
  const task = await service.startCases({ source, cases: [sample] }, {
    dataRoot: root, cwd: root, environment_id: 'lab', provider_id: 'provider', agent_model: 'exec',
  })
  await reached.promise
  try { assert.ok(service.busy()) } finally { hold.resolve() }
  for (let i = 0; service.busy() && i < 200; i++) await delay(10)
  const { task: done } = await service.get(root, task.id)
  assert.equal(done.status, 'failed')
  assert.match(done.error, /original error/)
  assert.equal(done.cleanup.status, 'ok')
  const { offsets_ms: o, dispose_failed } = done.execution_metrics
  assert.equal(dispose_failed, true)
  assert.equal(refusal, 409)
  assert.equal(done.gateway_calls_used, 0)
  assert.equal(o.first_request, undefined)
  assert.equal(o.process_exit, undefined)
  assert.ok(o.last_turn_end <= o.dispose_start && o.dispose_start <= o.dispose_end && o.dispose_end <= o.worker_end)
  assert.ok(o.worker_end <= o.cleanup_start && o.cleanup_start <= o.cleanup_end && o.cleanup_end <= o.finished)
  assert.doesNotMatch(JSON.stringify(done), /private cleanup details/)
})

test('XLSX execution keeps variant pairs and never treats imported coverage as measured or optional', async t => {
  const { buildTestCaseXlsx } = await import('../src/export.js')
  const dataRoot = await project(t)
  const seen = []
  const service = new LiveVerificationService({
    environments: { get: async () => ({ id: 'lab', host: { ip: '192.0.2.20' } }) },
    ssh: { exec: async () => ({ success: true, exit_code: 0, stdout: probe }) },
    runWorker: async ({ inputPath }) => {
      const { targets } = JSON.parse(await readFile(inputPath))
      seen.push(targets)
      return { items: targets.map(({ target_key }) => ({ target_key, business_outcome: 'not_run', notes: '仅核对导入参数' })) }
    },
  })
  t.after(() => service.dispose())
  for (const count of [0, 1, 2, 3]) {
    const variants = Array.from({ length: count }, (_, i) => ({ variant_id: 'V' + i, input: '参数' + i, expected: '预期' + i }))
    const item = { ...sample, test_case_id: sample.target_key, variants, coverage_refs: count ? ['U1/R1'] : [] }
    const workbook = buildTestCaseXlsx({ details: { test_cases: [item] } })
    const started = await service.startCases({ source: { kind: 'import', id: 'W' + count }, workbook },
      { dataRoot, cwd: dataRoot, environment_id: 'lab' })
    await Promise.all([...service.active.values()].map(item => item.done))
    const { task } = await service.get(dataRoot, started.id)
    assert.equal(task.status, 'completed', task.error)
    assert.equal(seen.at(-1).length, count || 1)
    assert.deepEqual(seen.at(-1).flatMap(t => t.variants || []), variants)
    assert.equal(task.case_results.length, count || 1)
    for (const result of task.case_results) assert.equal(result.coverage.outcome, count ? 'unverified' : 'not_required')
  }
})
