import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { FaultInjectionService } from '../src/fault-injection.js'
import { faultInjectionRouteHandler, liveVerificationRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { mapRecords } from '../src/workspace-summaries.js'

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-list-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const write = async (relative, value) => {
    const file = path.join(root, '.pangea', relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value))
    return file
  }
  return { root, write, lv: new LiveVerificationService(), fi: new FaultInjectionService() }
}

test('bounded workers preserve the directory order for tied timestamps', async () => {
  const entries = Array.from({ length: 40 }, (_, i) => i)
  let active = 0, peak = 0
  const rows = await mapRecords(entries, async i => {
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    return i
  })
  assert.deepEqual(rows, entries)
  assert.ok(peak > 1 && peak <= 12)
})

test('live summaries omit detail, isolate damage and notice external replacements, additions and removal', async t => {
  const { root, write, lv } = await fixture(t)
  assert.deepEqual(await lv.listSummaries(root), [])
  const task = {
    id: 'lv-1', name: 'test', created_at: '2026-10-01', mode: 'case', status: 'completed', run_id: 'run',
    case_results: [{ business_outcome: 'met' }, { business_outcome: 'met' }, { business_outcome: 'not_met' }],
    environment: { id: 'env', name: 'lab', array_ip: '192.0.2.31', notes: 'detail-only' },
    targets: [{ steps: ['detail-only'] }], summary: 'a'.repeat(2048),
  }
  const file = await write('live-verification/lv-1/record.json', task)
  const reads = t.mock.method(lv, 'readRecord')
  const transcripts = t.mock.method(lv, 'readTranscript')
  const [one] = await lv.listSummaries(root)
  assert.equal(one.outcome_summary, '满足预期 2，不满足预期 1')
  assert.equal(one.not_met_count, 1)
  assert.equal(one.failure_stage, undefined)
  assert.equal(one.execution_stage, undefined, 'old records do not imply a particular execution stage')
  assert.equal(one.cleanup, undefined)
  assert.equal(one.summary.length, 240)
  assert.deepEqual(one.environment, { id: 'env', name: 'lab', array_ip: '192.0.2.31' })
  assert.doesNotMatch(JSON.stringify(one), /detail-only/)
  one.environment.name = 'mutated'
  assert.equal((await lv.listSummaries(root))[0].environment.name, 'lab')
  assert.equal(reads.mock.callCount(), 1)
  await writeFile(file + '.next', JSON.stringify({ ...task, name: 'name' }))
  await rename(file + '.next', file)
  await write('live-verification/lv-2/record.json', {
    id: 'lv-2', status: 'confirmed', created_at: '2026-10-02', mode: 'fault_injection',
    environment_id: 'env', environment_name: 'previous name',
    case_results: [{ business_outcome: 'not_met' }],
    cleanup: { status: 'ok', steps: [{ command: 'detail-only' }],
      post_check: { pid_changed: true, process_alive: true, after_pid: 'detail-only' } },
    draft_verdicts: [{ verdict: 'blocked' }], confirmed_verdicts: [{ verdict: 'confirmed' }, { verdict: 'excluded' }],
    pending_sync_targets: ['a'], fault_injection_task_id: 'fi', fault_injection_build_id: 'b',
  })
  await write('live-verification/lv-3/record.json', 'bad-detail-only')
  const rows = await lv.listSummaries(root)
  assert.deepEqual(rows.map(row => row.id), ['lv-2', 'lv-1', 'lv-3'])
  assert.equal(rows[0].pending_sync_count, 1)
  assert.deepEqual(rows[0].environment, { id: 'env', name: 'previous name' })
  assert.equal(rows[0].outcome_summary, '风险实锤 1，实测排除 1')
  assert.equal(rows[0].not_met_count, undefined)
  assert.deepEqual(rows[0].cleanup, { status: 'ok', post_check: { pid_changed: true, process_alive: true } })
  assert.equal(rows[0].fault_injection_build_id, 'b')
  assert.equal(rows[1].name, 'name')
  assert.equal(rows[2].status, 'unreadable')
  assert.doesNotMatch(JSON.stringify(rows), /detail-only/)
  assert.equal(transcripts.mock.callCount(), 0)
  assert.deepEqual((await lv.get(root, task.id)).task.targets, task.targets)
  await rm(file)
  assert.deepEqual((await lv.listSummaries(root)).map(row => row.id), ['lv-2', 'lv-3'])
})

test('running case progress is fresh and orphan recovery retains the existing semantics', async t => {
  const { root, write, lv } = await fixture(t)
  const file = await write('live-verification/lv/record.json', {
    id: 'lv', status: 'running', mode: 'case', progress: { stage: 'running' },
    targets: [{ target_key: 'case', steps: ['a', 'b'] }],
  })
  const key = `${path.resolve(root)}\0lv`
  lv.active.set(key, {})
  for (const step_index of [1, 2]) {
    await write('live-verification/lv/scratch/case-progress.json', { step_index, target_key: 'case' })
    assert.deepEqual((await lv.listSummaries(root))[0].progress, {
      stage: 'running', message: `正在核验第 ${step_index} 步`, step_index, step_count: 2,
    })
  }
  await write('live-verification/lv/scratch/case-progress.json', { step_index: 3, target_key: 'case' })
  assert.equal((await lv.listSummaries(root))[0].progress.step_index, undefined)
  await write('live-verification/lv/record.json', {
    id: 'lv', status: 'running', mode: 'case', progress: { stage: 'running' },
    targets: [{ target_key: 'first' }, { target_key: 'private-id', steps: ['detail-only'] }],
  })
  await write('live-verification/lv/scratch/case-progress.json', { step_index: 1, target_key: 'private-id' })
  assert.deepEqual((await lv.listSummaries(root))[0].progress, {
    stage: 'running', message: '正在核验第 1 步', step_index: 1, step_count: 1, target_index: 2, target_count: 2,
  })
  lv.active.delete(key)
  const [interrupted] = await lv.listSummaries(root)
  assert.equal(interrupted.status, 'interrupted')
  assert.equal(interrupted.failure_stage, undefined, 'legacy progress cannot determine the cause of interruption')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).status, 'interrupted')
})

test('interrupting cleanup keeps the original failure, or the last known phase when no failure was recorded', async t => {
  const { root, write, lv } = await fixture(t)
  for (const failure_stage of [undefined, 'running']) {
    const id = failure_stage || 'lost'
    await write(`live-verification/${id}/record.json`, {
      id, mode: 'direct_risk', status: 'running', execution_stage: 'cleanup', failure_stage,
    })
    const row = (await lv.listSummaries(root)).find(item => item.id === id)
    assert.equal(row.status, 'interrupted')
    assert.equal(row.failure_stage, failure_stage || 'cleanup')
    assert.equal(row.cleanup, undefined)
  }
})

test('one build scan per workspace, including build context, with fresh push totals and separate latest attempt', async t => {
  const { root, write, fi } = await fixture(t)
  const item = { run_id: 'run', task_id: 'task' }
  const task = {
    id: 'task', run_id: 'run', status: 'ready', result_saved: true, case_keys: ['unit/A'],
    result: { points: [{ id: 'A', observe: 'detail-only' }] },
    verification: [{ case_key: 'unit/A', result: 'passed', notes: 'matched', hits: 'A=1', build: { build_id: 'first' } }],
  }
  await write('fault-injection/run/task/task.json', task)
  // Publish exactly as the service does. In-place rewrites of "failed" to
  // "pushed" can keep the same file ID, size and timestamps on Windows.
  const build = async (id, status, created_at) => fi.saveBuild(await fi.buildDirectory(root, id), {
    id, status, created_at, items: [item], notices: ['detail-only'],
  })
  await build('first', 'pushed', '2026-10-01')
  await build('second', 'failed', '2026-10-02')
  const scans = t.mock.method(fi, 'listBuilds')
  const readBuild = t.mock.method(fi, 'readBuild')
  const overview = async () => (await fi.listWorkspace(root, { overview: true })).tasks[0]
  const row = await overview()
  assert.equal(scans.mock.callCount(), 1)
  assert.equal(row.latest_attempt.build_id, 'second')
  assert.equal(row.latest_pushed_build.build_id, 'first')
  assert.equal(row.verified_count, 1)
  assert.doesNotMatch(JSON.stringify(row), /detail-only/)
  assert.deepEqual(await overview(), row)
  assert.equal(readBuild.mock.callCount(), 2)
  await build('second', 'pushed', '2026-10-02')
  const updated = await overview()
  assert.equal(updated.latest_pushed_build.build_id, 'second')
  assert.equal(updated.verified_count, 0)
  assert.equal(readBuild.mock.callCount(), 3)
  const workspace = await fi.listWorkspace(root)
  assert.equal(scans.mock.callCount(), 4)
  assert.deepEqual(workspace.tasks[0].marker_strings, ['detail-only'])
  assert.deepEqual(workspace.builds[0].notices, ['detail-only'])
  const context = await fi.buildContext(root)
  assert.equal(scans.mock.callCount(), 5)
  assert.deepEqual(context.tasks, workspace.tasks)
  assert.deepEqual(context.default_items, [item])
})

test('retrying an older build keeps the latest attempt visible and the pushed receipts on their original build', async t => {
  const { root, fi, write } = await fixture(t)
  const items = [{ run_id: 'run', task_id: 'task' }]
  await write('fault-injection/run/task/task.json', {
    id: 'task', run_id: 'run', status: 'ready', case_keys: ['unit/A'], result_saved: true,
    result: { points: [{ id: 'A' }] },
    verification: [{ case_key: 'unit/A', result: 'passed', notes: 'matched', hits: 'A=1', build: { build_id: 'b' } }],
  })
  const a = { id: 'a', status: 'failed', created_at: '2026-10-01', items }
  await write('fault-injection-builds/a/build.json', a)
  await write('fault-injection-builds/b/build.json', { id: 'b', status: 'pushed', created_at: '2026-10-02', items })
  const check = async (id, status) => {
    const { tasks: [row] } = await fi.listWorkspace(root, { overview: true })
    assert.equal(row.latest_attempt.build_id, id)
    assert.equal(row.latest_attempt.status, status)
    assert.equal(row.latest_build.build_id, 'b')
    assert.equal(row.latest_pushed_build.build_id, 'b')
    assert.equal(row.passed_count, 1)
  }
  await check('b', 'pushed')
  const key = fi.buildKey(root, 'a')
  for (const status of ['composing', 'pushing']) {
    fi.active.set(key, { status })
    await check('a', status)
  }
  fi.active.delete(key)
  await write('fault-injection-builds/a/build.json', { ...a, updated_at: '2026-10-03' })
  await check('a', 'failed')
  assert.equal((await fi.listAll(root))[0].latest_build.build_id, 'b')
  assert.equal((await fi.read(root, 'run', 'task')).latest_build.build_id, 'b')
})

test('overview rechecks legacy output files, operation state and damaged records independently', async t => {
  const { root, fi, write } = await fixture(t)
  await write('fault-injection/run/old/task.json', { id: 'old', run_id: 'run', status: 'ready' })
  await write('fault-injection/run/orphan/task.json', { id: 'orphan', run_id: 'run', status: 'generating' })
  await write('fault-injection/run/broken/task.json', 'bad-detail-only')
  const entries = async () => (await fi.listWorkspace(root, { overview: true })).tasks
  const old = async () => (await entries()).find(item => item.id === 'old')
  assert.equal((await old()).includable, false)
  const file = await write('fault-injection/run/old/generation/result.json', {})
  assert.equal((await old()).includable, true)
  await rm(file)
  assert.equal((await old()).includable, false)
  const key = fi.key(root, 'run', 'old')
  fi.active.set(key, { status: 'preparing' })
  assert.equal((await old()).status, 'preparing')
  fi.active.delete(key)
  assert.equal((await old()).status, 'ready')
  const rows = await entries()
  assert.equal(rows.find(item => item.id === 'orphan').status, 'interrupted')
  assert.equal(rows.find(item => item.id === 'broken').status, 'unreadable')
  assert.doesNotMatch(JSON.stringify(rows), /detail-only/)
})

test('workspace routes keep history, expert metadata and injection detail off the initial lists', async t => {
  const { root, lv, fi, write } = await fixture(t)
  // Isolate the metadata check from any optional sibling installation.
  const previous = process.env.PANGEA_VERIFY_ROOT
  await write('verify-module/package.json', { type: 'module' })
  await write('verify-module/src/index.js', 'export {}')
  process.env.PANGEA_VERIFY_ROOT = path.join(root, '.pangea', 'verify-module')
  t.after(() => {
    if (previous === undefined) delete process.env.PANGEA_VERIFY_ROOT
    else process.env.PANGEA_VERIFY_ROOT = previous
  })
  await write('live-verification/v/record.json', { id: 'v', mode: 'case', status: 'completed', targets: ['detail-only'] })
  await write('verify-settings.json', {
    knowledge_pack_dir: path.join(root, 'local-pack'), official_knowledge_pack_dir: path.join(root, 'official-pack'),
  })
  await write('verify-trainer-sessions.json', { sessions: [{ session_id: 'trainer' }] })
  await write('fault-injection/r/f/task.json', { id: 'f', run_id: 'r', status: 'ready', result_saved: true })
  const items = [{ run_id: 'r', task_id: 'f' }]
  await write('fault-injection-builds/b/build.json', {
    id: 'b', status: 'pushed', items, notices: ['detail-only'], created_at: '2026-10-02',
    activity: [{ phase: 'composing', state: 'done', at: '2026-10-02T00:00:01.000Z',
      message: '合并文件修改', path: 'src/queue.c', repo_id: 'storage' }],
  })
  await write('fault-injection-builds/a/build.json', { id: 'a', status: 'failed', items, created_at: '2026-10-01' })
  await write('fault-injection-builds/bad/build.json', 'malformed')
  for (const broken of [
    { id: 'bad-status', status: { code: 'pushed' } },
    { id: 'bad-items', items: [null] },
    { id: 'bad-repositories', repositories: [null] },
  ]) {
    await write(`fault-injection-builds/${broken.id}/build.json`, {
      status: 'pushed', items, created_at: '2026-10-03', ...broken,
    })
  }
  const get = async (area, view) => {
    const req = { method: 'GET', url: `/api/pangea-companion/${area}?view=${view}`, headers: { 'sec-fetch-site': 'same-origin' } }
    const res = { writeHead(code) { this.status = code }, end(payload) { this.body = JSON.parse(payload) } }
    const options = { resolveRoot: async () => root }
    if (area === 'live-verification') await liveVerificationRouteHandler(req, res, lv, fi, {}, options)
    else await faultInjectionRouteHandler(req, res, fi, {}, options)
    assert.equal(res.status, 200, res.body?.error)
    return res.body
  }
  const list = t.mock.method(lv, 'list')
  const summaries = t.mock.method(lv, 'listSummaries')
  const summary = await get('live-verification', 'summary')
  assert.equal(summary.tasks[0].id, 'v')
  assert.equal(summary.tasks[0].targets, undefined)
  assert.equal(summary.verify_engine, undefined)
  assert.equal(summary.trainer_sessions, undefined)
  const expert = await get('live-verification', 'expert')
  assert.equal(expert.tasks, undefined)
  assert.equal(expert.trainer_sessions[0].session_id, 'trainer')
  assert.equal(summaries.mock.callCount(), 1)
  assert.equal(list.mock.callCount(), 0)
  const overview = await get('fault-injection', 'overview')
  assert.equal(overview.tasks[0].latest_pushed_build.build_id, 'b')
  assert.equal(overview.tasks[0].latest_attempt.build_id, 'b')
  assert.equal(overview.builds, undefined)
  assert.equal(overview.unreadable_build_count, 4)
  assert.doesNotMatch(JSON.stringify(overview), /queue\.c|detail-only/)
  const old = JSON.stringify({ phase: 'preflight', command: 'ps', stdout: 'x'.repeat(530000) })
  const latest = JSON.stringify({ phase: 'worker', command_id: 'cmd-001', command: 'lsblk',
    exit_code: 2, stderr: 'device offline', stdout: 'detail-only' })
  await write('live-verification/v/ssh-transcript.jsonl', old + '\n' + latest + '\n')
  const live = await get('live-verification', 'activity&verify_id=v')
  assert.equal(live.activity.groups[2][0].error, 'device offline')
  assert.equal(live.activity.groups[0].length, 0)
  assert.equal((await lv.get(root, 'v')).transcript.length, 2)
  const index = t.mock.method(fi, 'taskBuildIndex')
  const patch = await get('fault-injection', 'activity&run_id=r&task_id=f&build_id=b')
  assert.equal(patch.activity.groups[2][0].subject, 'src/queue.c')
  assert.equal(patch.activity.build_id, 'b')
  assert.equal(index.mock.callCount(), 0)
  assert.equal(summaries.mock.callCount(), 1)
  assert.equal(list.mock.callCount(), 0)
  assert.doesNotMatch(JSON.stringify([live, patch]), /detail-only/)
  const key = fi.buildKey(root, 'a')
  fi.active.set(key, { status: 'composing' })
  const [retry] = (await get('fault-injection', 'overview')).tasks
  assert.equal(retry.latest_attempt.build_id, 'a')
  assert.equal(retry.latest_attempt.status, 'composing')
  assert.equal(retry.latest_build.build_id, 'b')
  fi.active.delete(key)
  const all = await get('fault-injection', 'all')
  assert.deepEqual(all.builds.find(item => item.id === 'b').notices, ['detail-only'])
  const context = await get('fault-injection', 'build-context')
  assert.deepEqual(context.default_items, items)
  for (const result of [all, context, await fi.listWorkspace(root)]) {
    assert.equal(result.tasks[0].latest_build.build_id, 'b')
    assert.equal(result.builds.filter(build => build.status === 'unreadable').length, 4)
  }
  assert.equal((await fi.read(root, 'r', 'f')).latest_pushed_build.build_id, 'b')
})
