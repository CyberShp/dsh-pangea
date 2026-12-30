import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'
import { acpBootIdentity, inspectAcpBindings, processPresence, readAcpBindings } from '../src/acp-recovery.js'
import { createSourceFirstAcpRun } from '../src/source-first-acp.js'
import { assessTaskResumeEligibility, applyTaskExecutionState } from '../src/index.js'
import { createTaskStore } from '../src/task-store.js'
import { runtimeObservation } from '../src/runtime-observation.js'
import { launchAnalysisSession } from '../src/workbench-api.js'
import { resumeRun } from '../src/pangea-api.js'

test('recovery proves absence conservatively without treating reused PIDs or permissions as death', () => {
  const saved = { owner: { pid: 10, instance_id: 'old-host', active: true }, workers: {
    worker: { process_id: 11, blocked: true, inflight: true, remoteSessionId: 'remote' },
  } }
  assert.equal(inspectAcpBindings(saved, { presence: () => 'absent' }).can_resume, true)
  assert.equal(inspectAcpBindings(saved, { presence: () => 'present' }).can_resume, false)
  assert.equal(inspectAcpBindings(saved, { presence: () => 'unknown' }).can_resume, false)
  assert.equal(inspectAcpBindings(saved, { presence: pid => pid === 10 ? 'absent' : 'present' }).can_resume, false)
  assert.equal(processPresence(process.pid), 'present')
  assert.equal(processPresence(null), 'unknown')
  assert.equal(inspectAcpBindings({ ...saved, owner: { active: false, pending_starts: ['unfinished'] } }, { presence: () => 'absent' }).can_resume, false)
  assert.equal(inspectAcpBindings({ workers: { old: { remoteSessionId: 'unverified' } } }).can_resume, false)
})

test('a deferred startup is recoverable only for the exact stopped owner after a verified reboot', () => {
  const task = { task_id: 'task', attempt_id: 'a', run_id: 'run', runtime_instance_id: 'runtime', owner_session_id: 'session', host_process_id: 10 }
  const saved = { runId: 'run', owner: { ...task, pid: 10, instance_id: 'old', active: true, pending_starts: ['p'],
    start_mode: 'open-before-prompt-v1', boot: { machine: 'host', epoch: 'boot1' } }, workers: {} }
  const options = { task, currentInstanceId: 'new', currentBoot: { machine: 'host', epoch: 'boot2' }, presence: () => 'absent' }
  const allowed = (override = {}) => inspectAcpBindings(saved, { ...options, ...override }).can_resume
  assert.equal(allowed(), true)
  for (const key of Object.keys(task)) assert.equal(allowed({ task: { ...task, [key]: 'different' } }), false, key)
  for (const currentBoot of [null, saved.owner.boot, { machine: 'other', epoch: 'boot2' }]) assert.equal(allowed({ currentBoot }), false)
  for (const state of ['unknown', 'present']) assert.equal(allowed({ presence: () => state }), false)
  assert.equal(allowed({ currentInstanceId: 'old' }), false)
  for (const other of [{ inflight: true }, { blocked: true }, { quiescent: false }, { requires_process_tree_confirmation: true }]) {
    saved.workers.sibling = { quiescent: true, ...other }
    assert.equal(allowed(), false)
  }
  saved.workers.sibling = { process_id: 11, quiescent: true }
  assert.equal(allowed({ presence: pid => pid === 11 ? 'present' : 'absent' }), false)
  assert.equal(allowed(), true)
  delete saved.owner.start_mode
  assert.equal(allowed(), false)
})

test('interrupted open retains original bindings and sends no prompt before the durable worker record', async t => {
  const boot = await acpBootIdentity()
  if (!boot) return t.skip('system boot identity unavailable')
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'acp-interrupted-open-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const runId = 'run'
  const directory = path.join(dataRoot, 'runs', runId)
  await mkdir(directory, { recursive: true })
  // Exit in the actual gap after persisting the pending start and before the
  // provider can return its new session. Never launch an external provider.
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { createSourceFirstAcpRun } from '${new URL('../src/source-first-acp.js', import.meta.url)}'
    const run = createSourceFirstAcpRun({ dataRoot: process.argv[1], cwd: process.argv[1], runId: 'run',
      parent: { id: 'session' }, sourceInput: { task_id: 'task' }, runtimeInstanceId: 'runtime', attemptId: 'a',
      providerId: 'pangea-nga', agentModel: 'fixture', signal: new AbortController().signal,
      pangeaAcp: { start() { process.exit(3) }, open(_, req) { process.exit(req.deferPrompt && !req.prompt.length ? 21 : 4) } },
      runner: async () => ({ run_id: 'run', actions: [{ action: 'dispatch_agent', action_id: 'p', stage: 'unit_planning', role: 'planner' }] }) })
    await run.result
  `, dataRoot], { stdio: 'inherit' })
  assert.equal((await once(child, 'exit'))[0], 21)
  const old = await readAcpBindings(dataRoot, runId)
  const task = { data_root: dataRoot, task_id: 'task', attempt_id: 'a', run_id: runId, runtime_instance_id: 'runtime',
    owner_session_id: 'session', host_process_id: child.pid, workflow_version: 'source-first-v1',
    provider: 'pangea-nga', execution_status: 'interrupted', status: 'needs_attention' }
  assert.equal(old.owner.pending_starts.length, 1)
  assert.deepEqual(old.owner.boot, boot)
  assert.equal((await assessTaskResumeEligibility({}, task)).can_resume, false)
  // Substitute a different boot for this isolated fixture only.
  old.owner.boot.epoch = 'previous-boot'
  old.workers.previous = { remoteSessionId: 'prior', quiescent: true }
  await writeFile(path.join(directory, 'acp-workers.json'), JSON.stringify(old))
  assert.equal((await assessTaskResumeEligibility({}, task)).can_resume, true)
  let count = 0
  const run = createSourceFirstAcpRun({ dataRoot, cwd: dataRoot, runId, sourceInput: task, runtimeInstanceId: 'runtime2',
    attemptId: 'b', parent: { id: 'session2' }, providerId: task.provider, agentModel: 'fixture', signal: new AbortController().signal,
    pangeaAcp: { start() { assert.fail() }, async open(_, request) {
      assert.equal(request.deferPrompt, true)
      assert.equal((await readAcpBindings(dataRoot, runId)).owner.pending_starts.length, 1)
      return { id: 'w', remoteSessionId: 'remote', readDiagnostics: () => ({ activeToolCount: 0 }),
        async continuePrompt() {
          count++
          const current = await readAcpBindings(dataRoot, runId)
          assert.equal(current.owner.pending_starts.length, 0)
          assert.equal(current.workers.w.remoteSessionId, 'remote')
          assert.equal(current.workers.previous.remoteSessionId, 'prior')
          return { stopReason: 'error' } // Stop after the readiness check.
        } }
    } },
    runner: async ({ args }) => args[1] === 'next'
      ? { run_id: runId, actions: [{ action: 'dispatch_agent', action_id: 'p', stage: 'unit_planning', role: 'planner' }] }
      : { task: {} } })
  await assert.rejects(run.result, /Worker 初始化未完成/)
  await run.dispose()
  assert.equal(count, 1)
})

test('an interrupted durable task resumes only after its bound host and worker have exited', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-task-recovery-'))
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  await once(child, 'exit')
  assert.equal(processPresence(child.pid), 'absent')
  const storePath = path.join(root, 'tasks.json')
  let tasks = createTaskStore({ storePath })
  try {
    const created = await tasks.create({ workspace: root, dataRoot: root, input: { repository: 'sample', target: '恢复', provider_id: 'pangea-nga' } })
    const prepared = await tasks.prepareProviderLaunch(created.task_id, 'pangea-nga')
    await tasks.bindRun(created.task_id, 'run', 'source-first-v1')
    await tasks.bindJob(created.task_id, { jobId: 'job', provider: 'pangea-nga', attemptId: prepared.attempt_id, ownerSessionId: 'owner', jobStartedAt: 100 })
    await tasks.markInterrupted(created.task_id, 'fixture host restart')
    tasks = createTaskStore({ storePath })
    const task = await tasks.get(created.task_id)
    const directory = path.join(root, 'runs', 'run')
    await mkdir(directory, { recursive: true })
    const saved = { runId: 'run', owner: { pid: child.pid, instance_id: 'previous-host', active: true, pending_starts: [] },
      workers: { original: { remoteSessionId: 'remote', process_id: process.pid, blocked: true, inflight: true } } }
    await writeFile(path.join(directory, 'acp-workers.json'), JSON.stringify(saved))
    const runtime = { jobs: { get: () => undefined } }
    assert.equal((await assessTaskResumeEligibility(runtime, task)).can_resume, false)
    saved.workers.original.process_id = child.pid
    await writeFile(path.join(directory, 'acp-workers.json'), JSON.stringify(saved))
    assert.equal((await assessTaskResumeEligibility(runtime, task)).can_resume, true)
    assert.equal((await assessTaskResumeEligibility({ jobs: { get: () => ({ startedAt: 100, status: 'running' }) } }, task)).can_resume, false)
    assert.equal((await tasks.get(created.task_id)).attempt_id, prepared.attempt_id, 'read-only assessment does not create or rebind a worker')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('runtime observation separates received communication from saved progress and ignores prose claims', () => {
  const task = { attempt_id: 'current', execution_status: 'running' }
  const event = (stage, at, fields = {}) => ({ stage, at: new Date(at).toISOString(), attempt_id: 'current', ...fields })
  const events = [
    event('source_first_worker_started', 1000, { action_id: 'a', unit_id: 'unit' }),
    event('source_first_tool_event', 2000, { action_id: 'a', unit_id: 'unit', tool_kind: 'read', last_tool_status: 'in_progress' }),
    event('source_first_tool_event', 3000, { action_id: 'b', tool_kind: 'edit', last_tool_status: 'in_progress' }),
    event('source_first_tool_event', 4000, { action_id: 'b', last_tool_status: 'completed' }),
    event('source_first_waiting', 8000, { message: '正在读取源码并写结果', action_id: 'a' }),
    { ...event('source_first_tool_event', 9000, { action_id: 'a', tool_kind: 'edit', last_tool_status: 'in_progress' }), attempt_id: 'old' },
  ]
  const observed = runtimeObservation(task, events, { can_resume: false })
  assert.equal(observed.activity.kind, 'reading')
  assert.equal(observed.activity.unit_id, 'unit')
  assert.equal(observed.last_communication_at_ms, 4000)
  assert.equal(observed.last_effective_progress, undefined)
  assert.equal(runtimeObservation({ ...task, execution_status: 'interrupted' }, events).activity.kind, 'disconnected')
  assert.equal(runtimeObservation(task, [event('acp_output', 2000, { output: 'reading source' })]).activity.kind, 'unknown')
  assert.equal(runtimeObservation({ ...task, execution_status: 'starting' }, []).connection_status, 'connecting')
  assert.equal(runtimeObservation(task, []).connection_status, 'unknown')
  assert.equal(observed.connection_status, 'connected')
  const sibling = runtimeObservation(task, [event('source_first_tool_event', 1000, {
    action_id: 'parallel-tools', tool_kind: 'read', last_tool_status: 'completed', active_tool_count: 1,
  })])
  assert.equal(sibling.activity.kind, 'tool_running')
  assert.equal(sibling.activity.label, '仍有工具未确认结束')
  const pending = runtimeObservation(task, [event('source_first_tool_event', 1000, {
    action_id: 'pending', tool_kind: 'execute', last_tool_status: 'pending', active_tool_count: 1,
  })])
  assert.equal(pending.activity.label, '等待工具执行状态更新')
})

test('a lost host does not downgrade an already verified source-first report', () => {
  const result = applyTaskExecutionState({ current: { run_id: 'run', workflow_version: 'source-first-v1', lifecycle_status: 'complete', report_available: true } },
    { task_id: 'task', run_id: 'run', attempt_id: 'attempt', status: 'failed', execution_status: 'interrupted' })
  assert.equal(result.current.lifecycle_status, 'complete')
  assert.equal(result.current.report_available, true)
  assert.equal(result.current.external_execution.status, 'interrupted')
})

test('historical internal API analysis cannot resume or create an execution', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-native-retired-'))
  try {
    await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
    await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# fixture')
    const task = Object.freeze({ task_id: 'native', data_root: root, run_id: 'run', workflow_version: 'source-first-v1',
      provider: null, status: 'failed', execution_status: 'failed', owner_session_id: 'original-owner' })
    const unexpected = new Proxy({}, { get() { assert.fail('retired internal analysis must not touch runtime or model API') } })
    const eligibility = await assessTaskResumeEligibility(unexpected, task)
    assert.equal(eligibility.can_resume, false)
    assert.match(eligibility.resume_blocked_reason, /内部 API 分析支持已移除/)
    const calls = []
    const runner = async ({ args }) => {
      calls.push(args)
      assert.equal(args[0], 'system', 'must not create or resume a Run')
      return { workflow_versions: ['source-first-v1'], repositories: ['sample'],
        source_first: { version: 'source-first-v1', execution_recovery: { host_quiescent_resume: true, execution_ids: true } } }
    }
    await assert.rejects(launchAnalysisSession(unexpected, { cwd: root, dataRoot: root,
      input: { repository: 'sample', target: '历史分析' }, model: { provider: 'model-provider', model: 'model' },
      resumeRunId: 'run', hostQuiescent: true, resumeOwnerSessionId: 'original-owner' }, runner), /内部 API 分析支持已移除/)
    assert.ok(calls.every(args => args[0] === 'system'))
    assert.equal(task.owner_session_id, 'original-owner')
    await assert.rejects(resumeRun(root, { dataRoot: root, runId: 'run' }, async () => ({ run_id: 'run', requires_host_quiescence: true })), /原执行尚未确认/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
