import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FaultInjectionService } from '../src/fault-injection.js'
import { summarizeRunVerifications } from '../src/fault-injection-summary.js'
import { LiveVerificationService, directRiskSummary } from '../src/live-verification.js'

const run = 'run', task = 'task', key = 'unit/case', verifyId = 'lv-1'

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-verification-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const fi = new FaultInjectionService()
  await fi.save(await fi.directory(root, run, task), {
    id: task, run_id: run, status: 'ready', case_keys: [key], verification: [], repositories: [],
  })
  const push = async (id, day, branch = id) => fi.saveBuild(await fi.buildDirectory(root, id), {
    id, created_at: `2026-10-0${day}T00:00:00Z`, status: 'pushed', items: [{ run_id: run, task_id: task }],
    repositories: [{ repo_id: 'repo', personal_branch: branch, commit: String(day).repeat(40) }],
  })
  const save = (id, result, extra = {}) => fi.recordVerification(root, run, task, {
    build_id: id, build: { package_id: `pkg-${id}` }, verification: { case_key: key, result, ...extra },
  })
  const report = async () => {
    const { injection_by_case, injection_counts } = await summarizeRunVerifications(root, run)
    const [summary] = await fi.listAll(root)
    assert.equal(summary.passed_count, injection_counts.passed)
    assert.equal(summary.verified_count, injection_counts.verified)
    assert.equal(summary.infra_error_count, injection_counts.infra_error)
    return { row: injection_by_case[key], counts: injection_counts }
  }
  return { root, fi, push, save, report }
}

test('an earlier package can be tested late without changing the current build or its totals', async t => {
  const { push, save, report } = await fixture(t)
  await push('a', 1)
  await push('b', 2)
  await save('a', 'passed')
  const pending = await report()
  assert.equal(pending.row.branch, 'b')
  assert.equal(pending.row.build_id, 'b')
  assert.equal(pending.row.result, 'not_run')
  assert.equal(pending.row.build_package_id, '')
  assert.equal(pending.counts.verified, 0)
  assert.equal(pending.row.previous_verification.branch, 'a')
  assert.equal(pending.row.previous_verification.build_package_id, 'pkg-a')
  assert.equal(pending.row.previous_verification.result, 'passed')
  await save('b', 'failed', { execution_status: 'infra_error', risk_verdict: 'unknown' })
  const failedExecution = await report()
  assert.equal(failedExecution.row.verified, false)
  assert.equal(failedExecution.row.risk_verdict, 'unknown')
  assert.equal(failedExecution.row.execution_status, 'infra_error')
  assert.deepEqual(failedExecution.counts, { instrumented: 1, verified: 0, passed: 0, failed: 0, not_triggered: 0, infra_error: 1 })
  await save('b', 'failed')
  await save('a', 'passed', { notes: 'late correction' })
  const confirmed = await report()
  assert.equal(confirmed.counts.failed, 1)
  assert.equal(confirmed.counts.infra_error, 0)
  assert.equal(confirmed.row.risk_verdict, 'confirmed')
  assert.equal(confirmed.row.previous_verification.notes, 'late correction')
  await save('b', 'not_triggered')
  assert.equal((await report()).counts.not_triggered, 1)
  await save('b', 'passed')
  assert.equal((await report()).counts.passed, 1)
  await push('c', 3, 'b')
  const rebuilt = await report()
  assert.equal(rebuilt.row.build_id, 'c')
  assert.equal(rebuilt.row.verified, false, 'same branch is not the same build')
  assert.equal(rebuilt.row.previous_verification.build_id, 'b')
})

test('an unbound verification stays in history when a pushed build appears', async t => {
  const { push, save, report } = await fixture(t)
  await save(null, 'passed')
  assert.equal((await report()).counts.passed, 1)
  await push('b', 1)
  const { row, counts } = await report()
  assert.equal(counts.verified, 0)
  assert.equal(row.previous_verification.build_id, '')
  assert.equal(row.previous_verification.build_package_id, 'pkg-null')
  assert.equal(row.build_package_id, '')
})

async function liveFixture(t) {
  const { root, fi, push, report } = await fixture(t)
  await push('a', 1)
  const lv = new LiveVerificationService()
  await lv.saveRecord(root, {
    id: verifyId, run_id: run, status: 'completed', preflight: { ok: true }, fault_injection_task_id: task,
    fault_injection_build_id: 'a', targets: [{ target_key: key, case_key: key }],
  })
  await writeFile(lv.getTranscriptPath(root, verifyId), [
    { command_id: 'good', session_id: verifyId, blocked: false },
    { command_id: 'other', session_id: 'lv-2' },
    { command_id: 'denied', session_id: verifyId, blocked: true },
    { command_id: 'legacy' },
  ].map(entry => JSON.stringify(entry)).join('\n'))
  const confirm = (service, changes = {}) => service.confirm({
    dataRoot: root, verifyId, sync_to_fault_injection: true, faultInjectionService: fi,
    verdicts: [{ target_key: key, verdict: 'excluded', evidence_command_ids: ['good'], ...changes }],
  })
  const rows = async () => (await fi.read(root, run, task)).verification
  return { lv, root, push, confirm, rows, report }
}

test('confirm validates the complete batch against the saved targets and local transcript before writing', async t => {
  const { lv, root, confirm, rows } = await liveFixture(t)
  for (const ids of [[], [' '], ['missing'], ['good', 'missing'], ['other'], ['denied']]) {
    await assert.rejects(confirm(lv, { evidence_command_ids: ids }), error => error.statusCode === 400)
  }
  await assert.rejects(confirm(lv, { target_key: 'another' }), /目标列表/)
  await assert.rejects(confirm(lv, { verdict: 'not_triggered', evidence_command_ids: [] }), /evidence_command_ids/)
  assert.deepEqual(await rows(), [])
  assert.equal((await lv.readRecord(root, verifyId)).status, 'completed')
  const record = await confirm(lv, { evidence_command_ids: [' legacy ', 'legacy'] })
  assert.deepEqual(record.confirmed_verdicts[0].evidence_command_ids, ['legacy'])
  await confirm(lv, { verdict: 'blocked', evidence_command_ids: [] })
  assert.equal((await rows()).at(-1).result, 'not_run')
})

test('retry after a split write, concurrent confirmations and explicit corrections preserve distinct revisions', async t => {
  const { lv, confirm, rows, push, report } = await liveFixture(t)
  const save = lv.saveRecord.bind(lv)
  lv.saveRecord = async (root, record) => {
    if (record.pending_sync_targets?.length) return save(root, record)
    throw new Error('interrupted final save')
  }
  await assert.rejects(confirm(lv), /interrupted final save/)
  assert.equal((await rows()).length, 1)
  await push('b', 2)
  const restarted = new LiveVerificationService()
  const results = await Promise.all([confirm(restarted), confirm(restarted)])
  for (const result of results) assert.deepEqual(result.sync_warnings, [])
  assert.equal((await rows()).length, 1)
  assert.equal((await report()).counts.verified, 0)
  await confirm(restarted, { verdict: 'confirmed' })
  await confirm(restarted)
  await confirm(restarted)
  assert.deepEqual((await rows()).map(entry => [entry.build.build_id, entry.risk_verdict]), [
    ['a', 'excluded'], ['a', 'confirmed'], ['a', 'excluded'],
  ])
})

test('reverting a correction after its final save failed reconciles against the actual destination', async t => {
  const { lv, confirm, rows } = await liveFixture(t)
  await confirm(lv)
  const save = lv.saveRecord.bind(lv)
  lv.saveRecord = async (root, record) => {
    if (record.pending_sync_targets?.length) return save(root, record)
    throw new Error('interrupted correction')
  }
  await assert.rejects(confirm(lv, { verdict: 'confirmed' }), /interrupted correction/)
  const restarted = new LiveVerificationService()
  await confirm(restarted)
  await confirm(restarted)
  assert.deepEqual((await rows()).map(item => item.risk_verdict), ['excluded', 'confirmed', 'excluded'])
})

test('retry after restart only repairs pending destinations and serializes duplicate requests', async t => {
  const { root, fi, push } = await fixture(t)
  const keys = ['u/a', 'u/b', 'u/c']
  await fi.save(await fi.directory(root, run, task), {
    id: task, run_id: run, status: 'ready', case_keys: keys, verification: [], repositories: [],
  })
  await push('a', 1)
  const lv = new LiveVerificationService()
  await lv.saveRecord(root, { id: verifyId, status: 'completed', run_id: run, fault_injection_task_id: task,
    fault_injection_build_id: 'a', targets: keys.map(target_key => ({ target_key })) })
  await writeFile(lv.getTranscriptPath(root, verifyId), JSON.stringify({ command_id: 'ok', session_id: verifyId }))
  const calls = []
  const write = fi.recordVerification.bind(fi)
  fi.recordVerification = async (...args) => {
    calls.push(args[3].verification.case_key)
    if (calls.length === 2) throw new Error('temporary failure')
    return write(...args)
  }
  const input = { dataRoot: root, verifyId, faultInjectionService: fi }
  const verdicts = keys.map(target_key => ({ target_key, verdict: 'confirmed', evidence_command_ids: ['ok'] }))
  const record = await lv.confirm({ ...input, verdicts, sync_to_fault_injection: true })
  assert.deepEqual(record.pending_sync_targets, ['u/b'])
  const restarted = new LiveVerificationService()
  const retry = () => restarted.retrySync({ ...input, syncRevision: record.sync_revision, verdicts: [] })
  const results = await Promise.all([retry(), retry()])
  for (const result of results) {
    assert.equal(result.confirmed_at, record.confirmed_at)
    assert.deepEqual(result.pending_sync_targets, [])
    assert.deepEqual(result.sync_warnings, [])
  }
  assert.deepEqual(calls, [...keys, 'u/b'])
  assert.equal((await fi.read(root, run, task)).verification.length, 3)
  const revised = await restarted.confirm({ ...input, verdicts, sync_to_fault_injection: true })
  await assert.rejects(retry(), /已更新/)
  const skipped = await restarted.confirm({ ...input, verdicts })
  assert.notEqual(revised.sync_revision, skipped.sync_revision)
  await assert.rejects(restarted.retrySync({ ...input, syncRevision: skipped.sync_revision }), /没有可补写/)
})

test('missing intent or a failed local intent save never creates a destination write', async t => {
  const { lv, root, confirm, rows } = await liveFixture(t)
  await assert.rejects(lv.retrySync({ dataRoot: root, verifyId }), /没有可补写/)
  lv.saveRecord = async () => { throw new Error('disk full') }
  await assert.rejects(confirm(lv), /disk full/)
  assert.deepEqual(await rows(), [])
})

test('direct risk observations remain independent of build history and ignore drafts and other runs', async t => {
  const { root, report, push } = await fixture(t)
  await push('a', 1)
  const lv = new LiveVerificationService()
  const observed = { id: verifyId, mode: 'direct_risk', run_id: run, status: 'confirmed',
    confirmed_at: '2026-10-01T00:00:00Z', targets: [{ kind: 'risk', target_key: key }],
    confirmed_verdicts: [{ target_key: key, verdict: 'confirmed', observed_behavior: 'observed' }] }
  await lv.saveRecord(root, observed)
  for (const [i, patch] of [{ run_id: 'other' }, { mode: 'fault_injection' }, { status: 'completed' },
    { targets: [{ target_key: key, kind: 'case' }] }].entries()) {
    await lv.saveRecord(root, { ...observed, id: 'extra-' + i, confirmed_at: '2026-10-02T00:00:00Z', ...patch })
  }
  const { direct_by_risk } = await directRiskSummary(root, run)
  assert.equal(direct_by_risk[key].id, verifyId)
  assert.equal(direct_by_risk[key].notes, 'observed')
  assert.equal((await report()).counts.verified, 0)
})

test('the current case offers other sources without inflating totals', async t => {
  const { root, fi, push } = await fixture(t)
  await push('a', 1)
  await fi.save(await fi.directory(root, run, 'other'), {
    id: 'other', run_id: run, status: 'ready', case_keys: [key], verification: [], repositories: [],
  })
  await fi.saveBuild(await fi.buildDirectory(root, 'b'), {
    id: 'b', created_at: '2026-10-02T00:00:00Z', status: 'pushed', items: [{ run_id: run, task_id: 'other' }], repositories: [],
  })
  const summary = await summarizeRunVerifications(root, run)
  assert.equal(summary.injection_counts.instrumented, 1)
  assert.equal(summary.injection_by_case[key].task_id, 'other')
  assert.equal(summary.injection_by_case[key].other_sources[0].build_id, 'a')
})
