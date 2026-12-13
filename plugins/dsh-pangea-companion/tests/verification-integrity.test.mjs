import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FaultInjectionService } from '../src/fault-injection.js'
import { summarizeRunVerifications } from '../src/fault-injection-summary.js'
import { LiveVerificationService } from '../src/live-verification.js'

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
  lv.saveRecord = async () => { throw new Error('interrupted final save') }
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
  lv.saveRecord = async () => { throw new Error('interrupted correction') }
  await assert.rejects(confirm(lv, { verdict: 'confirmed' }), /interrupted correction/)
  const restarted = new LiveVerificationService()
  await confirm(restarted)
  await confirm(restarted)
  assert.deepEqual((await rows()).map(item => item.risk_verdict), ['excluded', 'confirmed', 'excluded'])
})
