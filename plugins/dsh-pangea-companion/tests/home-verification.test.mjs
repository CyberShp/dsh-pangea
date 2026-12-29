import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { FaultInjectionService } from '../src/fault-injection.js'
import { summarizeRunVerifications } from '../src/fault-injection-summary.js'
import { homeSnapshot } from '../src/workbench-api.js'

const key = 'unit/case-1'
async function fixture(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'verification-home-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(path.join(cwd, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents', 'pangea', 'dsh.md'), '# fixture')
  const dataRoot = path.join(cwd, 'pangea-data')
  const tasks = []
  const fi = new FaultInjectionService()
  const read = () => homeSnapshot({ cwd, dataRoot, tasks, limit: 1 })
  const queue = async () => (await read()).verification_queue
  async function analysis(run_id) {
    const dir = path.join(dataRoot, 'runs', run_id)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'progress.json'), JSON.stringify({
      run_id, workflow_version: 'source-first-v1', lifecycle_status: 'complete', quality_status: 'PASS',
    }))
    for (const name of ['report.md', 'report.html', 'report-complete.json']) await writeFile(path.join(dir, name), 'fixture')
    tasks.push({ workspace: cwd, data_root: dataRoot, task_id: 'owner-' + run_id, run_id, execution_status: 'completed' })
  }
  async function injection(run_id, id = 'fi') {
    const dir = await fi.directory(dataRoot, run_id, id)
    await fi.save(dir, { run_id, id, status: 'ready', case_keys: [key], repositories: [],
      cases: [{ case_key: key, title: '检查返回值', expected_result: 'private result' }],
      instructions: 'private instructions', verification: [] })
    return path.join(dir, 'task.json')
  }
  async function push(id, day, runs, task_id = 'fi') {
    const dir = await fi.buildDirectory(dataRoot, id)
    await fi.saveBuild(dir, { id, status: 'pushed', created_at: '2026-12-0' + day + 'T00:00:00Z',
      items: runs.map(run_id => ({ run_id, task_id })),
      repositories: [{ repo_id: 'repo', personal_branch: id, commit: String(day).repeat(40) }] })
    return path.join(dir, 'build.json')
  }
  const verify = (run, id, result, patch = {}) => fi.recordVerification(dataRoot, run, 'fi', {
    build_id: id, build: { package_id: 'pkg-' + id },
    verification: { case_key: key, result, notes: 'private notes', ...(result === 'passed' ? { hits: 'A=1' } : {}), ...patch },
  })
  return { dataRoot, tasks, analysis, injection, push, read, queue, verify }
}

test('home follows one current build per Run and case, independently of report pagination and analysis status', async t => {
  const { dataRoot, tasks, analysis, injection, push, read, queue, verify } = await fixture(t)
  for (const run of ['one', 'two']) {
    await analysis(run)
    await injection(run)
  }
  assert.equal((await queue()).total, 0, 'drafts are not pushed packages')
  await push('a', 1, ['one', 'two'])
  const home = await read()
  assert.equal(home.runs.items.length, 1)
  assert.ok(home.tasks.items.every(task => task.status === 'completed'))
  assert.equal(home.verification_queue.total, 2)
  await verify('one', 'a', 'passed')
  await verify('two', 'a', 'failed')
  assert.equal((await queue()).total, 0, 'confirmed and excluded both settle an outstanding check')
  await push('b', 2, ['one'])
  await verify('one', 'a', 'passed')
  await injection('one', 'new-draft')
  const state = await queue()
  const [row] = state.items
  assert.equal(state.total, 1)
  assert.equal(row.task_id, 'owner-one')
  assert.equal(row.injection_task_id, 'fi')
  assert.equal(row.case_title, '检查返回值')
  assert.equal(row.case_key, key)
  assert.equal(row.previous_build_id, 'a')
  assert.equal(row.build_id, 'b')
  assert.equal(row.reason, 'not_run')
  assert.doesNotMatch(JSON.stringify(state), /private/)
  const overlay = await summarizeRunVerifications(dataRoot, 'one')
  assert.equal(overlay.injection_by_case[key].build_id, row.build_id)
  await verify('one', 'b', 'not_triggered')
  assert.equal((await queue()).items[0].reason, 'not_triggered')
  await verify('one', 'b', 'failed', { execution_status: 'infra_error', risk_verdict: 'unknown' })
  assert.equal((await queue()).items[0].reason, 'infra_error')
  await verify('one', 'b', 'passed')
  assert.equal((await queue()).total, 0)
  await verify('one', 'b', 'not_run')
  assert.equal((await queue()).total, 1)
  tasks.shift()
  assert.equal((await queue()).total, 0, 'a deleted analysis must not be revived by a build')
})

test('old passes without target evidence stay on disk but need rechecking in the report and home queue', async t => {
  const { dataRoot, analysis, injection, push, queue } = await fixture(t)
  await analysis('one')
  const file = await injection('one')
  await push('a', 1, ['one'])
  const task = JSON.parse(await readFile(file, 'utf8'))
  task.result = { points: [{ id: 'A', case_keys: [key] }], profiles: [{ case_key: key, point_ids: ['A'] }] }
  const saved = { case_key: key, result: 'passed', execution_status: 'completed', risk_verdict: 'excluded',
    build: { build_id: 'a' }, notes: 'private notes' }
  task.verification.push({ ...saved, hits: 'A=1', at: '2026-12-01' })
  await writeFile(file, JSON.stringify(task))
  const report = () => summarizeRunVerifications(dataRoot, 'one')
  assert.equal((await queue()).total, 0)
  assert.equal((await report()).injection_counts.passed, 1)

  // A more recent claim must not revive the earlier pass for this build.
  task.verification.push({ ...saved, hits: 'A=0; retries=1', source_verify_id: 'lv-old', at: '2026-12-02' })
  const original = JSON.stringify(task)
  await writeFile(file, original)
  const state = await queue()
  assert.equal(state.total, 1)
  assert.equal(state.items[0].evidence_pending, true)
  assert.equal(state.items[0].reason, 'unknown')
  assert.doesNotMatch(JSON.stringify(state), /private|retries|lv-old/)
  const result = await report()
  const row = result.injection_by_case[key]
  assert.equal(row.evidence_pending, true)
  assert.equal(row.result, 'not_run')
  assert.equal(row.risk_verdict, 'unknown')
  assert.equal(row.verified, false)
  assert.equal(result.injection_counts.passed, 0)
  assert.equal(result.injection_counts.verified, 0)

  await push('b', 2, ['one'])
  assert.equal((await queue()).items[0].previous_build_id, null)
  assert.equal((await report()).injection_by_case[key].previous_verification, undefined)
  assert.equal(await readFile(file, 'utf8'), original)
})

test('home evaluates archived alternative hit traces before discarding evidence from its cache', async t => {
  const { dataRoot, analysis, injection, push, queue } = await fixture(t)
  await analysis('one')
  const file = await injection('one')
  await push('a', 1, ['one'])
  const task = JSON.parse(await readFile(file, 'utf8'))
  task.result = { profiles: [{ case_key: key, point_ids: ['A'] }] }
  const hit_trace = { point_id: 'A', command_id: 'cmd-01', quote: 'private trace A' }
  task.verification.push({ case_key: key, build: { build_id: 'a' }, result: 'passed',
    source_verify_id: 'lv-1', hits: 'A=0', notes: 'readback matched', hit_trace })
  for (const point of ['A', 'other-point', 'A']) {
    hit_trace.point_id = point
    await writeFile(file, JSON.stringify(task))
    const state = await queue()
    const report = await summarizeRunVerifications(dataRoot, 'one')
    const valid = point === 'A'
    assert.equal(state.total, valid ? 0 : 1)
    assert.equal(report.injection_counts.passed, valid ? 1 : 0)
    assert.equal(report.injection_by_case[key].verified, valid)
    assert.doesNotMatch(JSON.stringify(state), /private trace|cmd-01|lv-1/)
  }
})

test('unreadable verification data is never an empty queue and recovers on the next read', async t => {
  const { analysis, injection, push, queue } = await fixture(t)
  await analysis('one')
  await analysis('two')
  const file = await injection('one')
  await injection('two')
  const build = await push('a', 1, ['one', 'two'])
  assert.equal((await queue()).total, 2)
  for (const broken of [file, build]) {
    const before = await readFile(broken)
    await writeFile(broken, '{')
    const state = await queue()
    assert.equal(state.status, 'partial')
    assert.equal(state.total, null)
    if (broken === file) assert.deepEqual(state.items.map(item => item.run_id), ['two'])
    await writeFile(broken, before)
    assert.equal((await queue()).total, 2)
  }
  const before = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify({ ...before, verification: [
    { case_key: key, build: { build_id: 'a' }, result: 'passed' },
    { case_key: key, build: { build_id: 'a' }, result: 'unrecognized' },
  ] }))
  assert.equal((await queue()).total, null, 'a damaged judgment cannot silently revive an older pass')
  await writeFile(file, JSON.stringify(before))
  await rm(path.dirname(build), { recursive: true })
  assert.equal((await queue()).total, 0)
})

test('a linked injection directory cannot import the verification state of another workspace', async t => {
  const a = await fixture(t), b = await fixture(t)
  await a.analysis('same')
  await b.analysis('same')
  const other = await b.injection('same')
  await a.push('a', 1, ['same'])
  const base = path.join(a.dataRoot, '.pangea', 'fault-injection', 'same')
  await mkdir(base, { recursive: true })
  await symlink(path.dirname(other), path.join(base, 'fi'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal((await a.queue()).total, null)
  assert.deepEqual((await a.queue()).items, [])
  assert.equal((await b.queue()).total, 0)
})

test('损坏最新构建只影响所属任务，历史通过不复活，其他任务仍可待测', async t => {
  const { dataRoot, analysis, injection, push, verify, queue } = await fixture(t)
  for (const id of ['one', 'two']) { await analysis(id); await injection(id) }
  await push('a', 1, ['one'])
  await verify('one', 'a', 'passed')
  const fi = new FaultInjectionService()
  t.after(() => fi.dispose())
  const overview = async () => (await fi.listWorkspace(dataRoot, { overview: true })).tasks.find(row => row.run_id === 'one')
  assert.equal((await overview()).passed_count, 1)
  const file = await push('b', 2, ['one'])
  await push('c', 3, ['two'])
  const saved = await readFile(file)
  await writeFile(file, '{')
  const summary = await summarizeRunVerifications(dataRoot, 'one')
  assert.ok(summary.injection_warning)
  assert.equal(summary.injection_counts.passed, 0)
  assert.equal(summary.injection_by_case[key].build_unavailable, true)
  assert.equal((await overview()).unavailable_build_id, 'b')
  assert.equal((await overview()).passed_count, 0)
  const detail = await fi.read(dataRoot, 'one', 'fi')
  assert.equal(detail.latest_pushed_build, null)
  assert.equal(detail.build_unavailable, true)
  assert.deepEqual(detail.pushed_builds.map(b => b.build_id), ['a'])
  await assert.rejects(fi.recordVerification(dataRoot, 'one', 'fi', { build: {package_id:'old'} }), /明确选择/)
  assert.equal(summary.injection_by_case[key].previous_verification.build_id, 'a')
  assert.equal((await summarizeRunVerifications(dataRoot, 'two')).injection_warning, undefined)
  assert.deepEqual((await queue()).items.map(item => item.run_id), ['two'])
  await rm(path.join(path.dirname(file), 'membership.json'))
  assert.equal((await summarizeRunVerifications(dataRoot, 'one')).injection_counts.passed, 0)
  assert.ok((await queue()).items.some(item => item.run_id === 'two'))
  await writeFile(file, saved)
  assert.equal((await overview()).latest_pushed_build.build_id, 'b')
  assert.equal((await overview()).build_unavailable, undefined)
  assert.equal((await queue()).total, 2)
})
