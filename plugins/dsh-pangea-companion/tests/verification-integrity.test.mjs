import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
    build_id: id, build: { package_id: `pkg-${id}` }, verification: { case_key: key, result, hits: 'A=1', notes: 'readback matched', ...extra },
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
    { command_id: 'good', session_id: verifyId, blocked: false, phase: 'worker', success: true, stdout: 'A=1\nreadback matched' },
    { command_id: 'other', session_id: 'lv-2' },
    { command_id: 'denied', session_id: verifyId, blocked: true },
    { command_id: 'legacy', exit_code: 0, stdout: 'A=1\nreadback matched' },
  ].map(entry => JSON.stringify(entry)).join('\n'))
  const confirm = (service, changes = {}) => service.confirm({
    dataRoot: root, verifyId, sync_to_fault_injection: true, faultInjectionService: fi,
    verdicts: [{ target_key: key, verdict: 'excluded', evidence_command_ids: ['good'], hits: 'A=1',
      observed_behavior: 'readback matched', business_command_id: 'good', business_outcome: 'met', cleanup_verified: true, ...changes }],
  })
  const rows = async () => (await fi.read(root, run, task)).verification
  return { lv, root, push, confirm, rows, report }
}

test('direct exclusion needs an actual business observation, without injection counters', async t => {
  const { root } = await fixture(t)
  const lv = new LiveVerificationService()
  const record = { id: verifyId, mode: 'direct_risk', run_id: run, status: 'completed',
    preflight: { ok: true, command_ids: ['probe'] }, targets: [{ kind: 'risk', target_key: key }] }
  await lv.saveRecord(root, { ...record, cleanup: { status: 'ok' } })
  const receipts = [
    { command_id: 'probe' }, { command_id: 'pre', phase: 'preflight' }, { command_id: 'cleanup', phase: 'cleanup' },
    { command_id: 'missing', stdout: '', exit_code: 127, stderr: 'command not found' },
    { command_id: 'dead', timed_out: true }, { command_id: 'unreachable', error: 'transport closed' },
    { command_id: 'other', target_key: 'other' }, { command_id: 'start', kind: 'bg-start' },
    { command_id: 'actual', stdout: '', stderr: 'invalid input', success: false, exit_code: 2 },
  ]
  await writeFile(lv.getTranscriptPath(root, verifyId), receipts.map(entry => JSON.stringify({
    session_id: verifyId, phase: 'worker', stdout: 'ok', success: true, exit_code: 0, ...entry,
  })).join('\n'))
  const confirm = (id, observed_behavior = '已拒绝非法输入') => lv.confirm({ dataRoot: root, verifyId,
    verdicts: [{ target_key: key, verdict: 'excluded', evidence_command_ids: [id], observed_behavior }] })
  for (const { command_id } of receipts.slice(0, -1)) await assert.rejects(confirm(command_id), /业务回执/)
  await assert.rejects(confirm('actual', ''), /观察现象/)
  await lv.saveRecord(root, { ...record, cleanup: { status: 'failed' } })
  await assert.rejects(confirm('actual'), /恢复/)
  assert.equal((await directRiskSummary(root, run)).direct_by_risk[key], undefined)
  await lv.saveRecord(root, { ...record, cleanup: { status: 'ok' } })
  const saved = await confirm('actual')
  assert.equal(saved.confirmed_verdicts[0].business_command_id, 'actual')
  assert.equal((await directRiskSummary(root, run)).direct_by_risk[key].verdict, 'excluded')
})

test('a recovery checkbox cannot erase post-check failures, planned restart needs verified new PID', async t => {
  const { lv, root, confirm, rows } = await liveFixture(t)
  const original = await lv.readRecord(root, verifyId)
  const post_check = { pid_changed: true, process_alive: true, baseline_pid: '123', after_pid: '456', command_id: 'pid' }
  for (const cleanup of [
    { post_check: { process_alive: false } }, { network_check: { status: 'changed' } },
    { network_check: { status: 'unknown' } }, { steps: [{ ok: false }] }, { post_check },
  ]) {
    await lv.saveRecord(root, { ...original, cleanup: { status: 'ok', ...cleanup } })
    await assert.rejects(confirm(lv, { cleanup_verified: true, restart_reason: '测试方案约定重启' }), /恢复/)
  }
  await appendFile(lv.getTranscriptPath(root, verifyId), '\n' + JSON.stringify({
    command_id: 'pid', session_id: verifyId, phase: 'post_check', stdout: '456\n', success: true, exit_code: 0,
  }))
  await assert.rejects(confirm(lv), /重启依据/)
  const review = { restart_reason: '测试方案约定重启' }
  await lv.saveRecord(root, { ...original, cleanup: { status: 'ok', post_check: { ...post_check, after_pid: '45' } } })
  await assert.rejects(confirm(lv, review), /有效复查/)
  await lv.saveRecord(root, { ...original, cleanup: { status: 'ok', post_check, network_check: { status: 'unknown' } } })
  await assert.rejects(confirm(lv, review), /网络复查/)
  assert.deepEqual(await rows(), [])
  await lv.saveRecord(root, { ...original, cleanup: { status: 'ok', post_check } })
  const saved = await confirm(lv, review)
  assert.deepEqual(saved.cleanup.post_check, post_check)
  assert.equal(saved.confirmed_verdicts[0].restart_reason, review.restart_reason)
  assert.equal(saved.confirmed_verdicts[0].restart_command_id, 'pid')
  assert.equal((await rows())[0].result, 'passed')
})

test('confirm validates the complete batch against the saved targets and local transcript before writing', async t => {
  const { lv, root, confirm, rows } = await liveFixture(t)
  for (const ids of [[], [' '], ['missing'], ['good', 'missing'], ['other'], ['denied']]) {
    await assert.rejects(confirm(lv, { evidence_command_ids: ids }), error => error.statusCode === 400)
  }
  await assert.rejects(confirm(lv, { target_key: 'another' }), /目标列表/)
  await assert.rejects(confirm(lv, { verdict: 'not_triggered', evidence_command_ids: [] }), /evidence_command_ids/)
  assert.deepEqual(await rows(), [])
  assert.equal((await lv.readRecord(root, verifyId)).status, 'completed')
  const record = await confirm(lv, { evidence_command_ids: [' legacy ', 'legacy'], business_command_id: 'legacy' })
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

test('a draft or manual claim cannot promote an unobserved injection to passed', async t => {
  const { lv, root, confirm, rows } = await liveFixture(t)
  const before = await lv.readRecord(root, verifyId)
  for (const changes of [
    { hits: 'A=0; retries=1' }, { hits: 'A=2' }, { hits: 'A=1.5' }, { hits: 'A=1, A=0' },
    { hits: 'hits=0; duration_ms=99' }, { hits: 'B=1' }, { observed_behavior: '' },
    { business_command_id: 'legacy' }, { business_quote: 'wrong excerpt' },
    { business_quote: 'A=1' }, { business_outcome: 'missing_sample' }, { business_outcome: 'no_completion' },
    { business_outcome: 'no_load' }, { business_outcome: 'mismatch' }, { cleanup_verified: false },
  ]) await assert.rejects(confirm(lv, changes), error => error.statusCode === 400, JSON.stringify(changes))
  assert.deepEqual(await lv.readRecord(root, verifyId), before)
  assert.deepEqual(await rows(), [])
  const { save, report } = await fixture(t)
  await assert.rejects(save(null, 'passed', { hits: 'A=0', hit_trace: { command_id: 'fake', point_id: 'A', quote: 'hit:A' } }), /命中/)
  for (const notes of ['', 'A=1', 'hits=1', '1', '{"A":1}', 'A=1 retries=3', { ok: true }]) {
    await assert.rejects(save(null, 'passed', { notes }), /业务结果/)
  }
  assert.equal((await report()).counts.passed, 0)
})

test('bind positive counters and alternate traces to the actual request even when quoting a substring', async t => {
  const { lv, root, confirm, rows } = await liveFixture(t)
  const record = await lv.readRecord(root, verifyId)
  record.targets[0].point_ids = ['A']
  await lv.saveRecord(root, record)
  const receipt = async (hit, business, meta = {}) => writeFile(lv.getTranscriptPath(root, verifyId), [
    { session_id: verifyId, phase: 'worker', command_id: 'hit', stdout: hit, success: true, ...meta },
    { session_id: verifyId, phase: 'worker', command_id: 'good', stdout: business, success: true },
  ].map(row => JSON.stringify(row)).join('\n'))
  const options = { evidence_command_ids: ['hit', 'good'], business_quote: 'expected=222' }
  const good = 'request_id=21 expected=222 actual=222 recovered=1'
  for (const business of [
    'request_id=22 expected=222 actual=222', 'request_id=21 expected=222 actual=111',
    'expected=222 issued=8 completed=0', 'expected=222 sampled=0', 'expected=222 issued=0',
    'expected=222 recovered=0', 'expected=222 checksum_errors=1',
  ]) {
    await receipt('request_id=21 A=1', business)
    await assert.rejects(confirm(lv, options), error => error.statusCode === 400)
  }
  const trace = { ...options, hits: 'A=0', hit_trace: { command_id: 'hit', point_id: 'A', quote: 'point=A event=entered' } }
  for (const [text, meta] of [
    ['request_id=22 point=A event=entered'], ['point=AA event=entered'],
    ['point=A event=entered', { phase: 'preflight' }], ['point=A event=entered', { target_key: 'other' }],
    ['point=A event=entered', { blocked: true }],
  ]) {
    await receipt(text, good, meta)
    await assert.rejects(confirm(lv, trace), error => error.statusCode === 400)
  }
  assert.deepEqual(await rows(), [])
  await receipt('request_id=21 point=A event=entered', good)
  const result = await confirm(lv, trace)
  assert.deepEqual(result.confirmed_verdicts[0].hit_trace, trace.hit_trace)
  assert.equal((await rows())[0].result, 'passed')
  await receipt('{"request_id":22,"A":1}', '{"request_id":21,"expected":222,"actual":222}')
  await assert.rejects(confirm(lv, { ...options, business_quote: '"actual":222' }), /请求编号/)
})

test('pending synchronization re-reads the transcript and never upgrades evidence on retry', async t => {
  const { lv, root, rows } = await liveFixture(t)
  const record = await lv.confirm({
    dataRoot: root, verifyId, sync_to_fault_injection: true,
    verdicts: [{ target_key: key, verdict: 'excluded', hits: 'A=1', evidence_command_ids: ['good'],
      observed_behavior: 'readback matched', business_command_id: 'good', business_outcome: 'met', cleanup_verified: true }],
  })
  assert.deepEqual(record.pending_sync_targets, [key])
  await writeFile(lv.getTranscriptPath(root, verifyId), JSON.stringify({
    command_id: 'good', session_id: verifyId, success: true, stdout: 'A=0\nreadback matched',
  }))
  await assert.rejects(new LiveVerificationService().retrySync({
    dataRoot: root, verifyId, syncRevision: record.sync_revision, faultInjectionService: new FaultInjectionService(),
  }), /桩点与次数/)
  assert.deepEqual(await rows(), [])
  assert.deepEqual((await lv.readRecord(root, verifyId)).pending_sync_targets, [key])
})

test('bound live sync rechecks just its pushed package and cannot switch to a newer package', async t => {
  const { root, fi, push, report } = await fixture(t)
  await push('a', 1)
  await push('b', 2)
  const builds = []
  const read = fi.readBuild.bind(fi)
  fi.readBuild = async (...args) => { builds.push(args[1]); return read(...args) }
  const sync = build_id => fi.recordVerification(root, run, task, {
    build_id, verification: { case_key: key, result: 'passed', hits: 'A=1', notes: 'readback matched' },
  }, { sourceVerifyId: verifyId, syncOnly: true })
  await sync('a')
  assert.deepEqual(builds, ['a'])
  const { counts, row } = await report()
  assert.equal(counts.passed, 0)
  assert.equal(row.build_id, 'b')
  assert.equal(row.previous_verification.build_id, 'a')
  const a = await read(root, 'a')
  for (const modified of [{ ...a, status: 'failed' }, { ...a, items: [{ run_id: 'other', task_id: task }] }]) {
    await fi.saveBuild(await fi.buildDirectory(root, 'a'), modified)
    await assert.rejects(sync('a'), /未包含/)
  }
  await assert.rejects(sync('absent'), /未包含/)
  assert.equal((await fi.read(root, run, task)).verification.length, 1)
})

test('one hit cannot certify two tasks with the same point, but one receipt may carry two distinct hits', async t => {
  const { root, lv } = await liveFixture(t)
  const targets = ['one', 'two'].map(runId => ({ target_key: runId + '::task::' + key, case_key: key, point_ids: ['A'] }))
  const record = { id: verifyId, status: 'completed', mode: 'fault_injection', targets }
  const submit = () => lv.confirm({ dataRoot: root, verifyId,
    verdicts: targets.map(target => ({ target_key: target.target_key, hits: target.point_ids[0] + '=1',
      verdict: 'excluded', evidence_command_ids: ['shared'], cleanup_verified: true,
      business_command_id: 'shared', business_outcome: 'met', observed_behavior: 'checksums matched' })),
  })
  await writeFile(lv.getTranscriptPath(root, verifyId), JSON.stringify({ command_id: 'shared',
    session_id: verifyId, phase: 'worker', success: true, stdout: 'A=1 B=1\nchecksums matched' }))
  await lv.saveRecord(root, record)
  await assert.rejects(submit(), /共用同一命中/)
  assert.equal((await lv.readRecord(root, verifyId)).status, 'completed')
  targets[1].point_ids = ['B']
  await lv.saveRecord(root, record)
  assert.equal((await submit()).confirmed_verdicts.length, 2)
})

test('JSON counts and identifiers cannot serve as independent execution traces', async t => {
  const { root, lv, confirm, rows } = await liveFixture(t)
  const record = await lv.readRecord(root, verifyId)
  record.targets[0].point_ids = ['A']
  await lv.saveRecord(root, record)
  for (const quote of [
    '{"A":0}', '{"point":"A","hits":0}', 'request_id=21 point=A', '[A]',
    '{"point":"A","event":"entered","hit":false}', 'point=A event=entered hit=0',
    '{"point":"A","event":[]}', 'point=A event=skipped', 'point=A event=0',
  ]) {
    await writeFile(lv.getTranscriptPath(root, verifyId), JSON.stringify({ command_id: 'good', session_id: verifyId,
      success: true, stdout: quote + '\nreadback matched' }))
    await assert.rejects(confirm(lv, { hits: 'A=0', hit_trace: { command_id: 'good', point_id: 'A', quote } }), /轨迹/)
  }
  assert.deepEqual(await rows(), [])
})

test('independent hit events remain usable before the accumulated counter is flushed', async t => {
  for (const quote of ['point=A hit=true', 'point=A event=entered hits=0', '{"point":"A","hit":true}', '请求 21 已进入 A 分支']) {
    const { root, lv, confirm, rows } = await liveFixture(t)
    const record = await lv.readRecord(root, verifyId)
    record.targets[0].point_ids = ['A']
    await lv.saveRecord(root, record)
    await writeFile(lv.getTranscriptPath(root, verifyId), JSON.stringify({ command_id: 'good', session_id: verifyId,
      success: true, stdout: quote + '\nreadback matched' }))
    await confirm(lv, { hits: 'A=0', hit_trace: { command_id: 'good', point_id: 'A', quote } })
    assert.equal((await rows())[0].result, 'passed')
  }
})

async function requestFixture(t, target = {}, instructions = '') {
  const ctx = await liveFixture(t)
  const { lv, root, confirm } = ctx
  const record = await lv.readRecord(root, verifyId)
  record.instructions = instructions
  Object.assign(record.targets[0], { point_ids: ['A'], ...target })
  await lv.saveRecord(root, record)
  const submit = async (event, result, { trace = event, quote = result, stderr = '', extra, hits, note = 'readback matched', businessId = 'biz' } = {}) => {
    const receipts = [{ command_id: 'hit', stdout: event }, { command_id: businessId, stdout: result, stderr }]
    if (extra) receipts.push({ command_id: 'extra', stdout: extra })
    await writeFile(lv.getTranscriptPath(root, verifyId), receipts.map(r => JSON.stringify({
      session_id: verifyId, phase: 'worker', success: true, ...r,
    })).join('\n'))
    return confirm(lv, {
      evidence_command_ids: receipts.map(r => r.command_id), hits: hits ?? 'A=0',
      hit_trace: hits ? undefined : { command_id: 'hit', point_id: 'A', quote: trace },
      business_command_id: businessId, business_quote: quote, observed_behavior: note, request_binding: { request_id: 'do not trust input' },
    })
  }
  return { ...ctx, submit }
}

const event21 = 'request_id=21 point=A event=entered'
const response21 = 'request_id=21 expected=222 actual=222'

test('an excerpt cannot hide a negative event, swapped result or missing observation', async t => {
  const { submit, rows, report } = await requestFixture(t)
  const event = '请求 21 已进入 A 分支'
  const result = '请求 21 预期返回 222，实际返回 222。'
  for (const [hit, business, options] of [
    ['请求 21 未进入 A 分支', result, { trace: '进入 A 分支' }],
    [event, '请求 21 预期返回 222。'],
    [event, '请求 21 预期 222，未返回 222。'],
    [event, '请求 21 是否返回 222？'],
    [event, 'NOT OBSERVED: request_id=21 expected=222 actual=222'],
    [event, '请求 21 预期返回“海盐”，实际返回“春风”。'],
    [event, '请求 21 预期返回 222，实际返回 111。', { quote: '预期返回 222' }],
    [event, '请求 21 预期 222，实际返回 222，实际返回 111。'],
    [event, '请求 21 返回内容未与基线一致。'],
    [event, '请求 21 完成 0 笔，仍有在途请求。'],
    [event, '请求 21 未采集主机侧业务样本'],
    [event, '请求 21 的内容校验不一致，业务已恢复。'],
    [event, '请求 210 的读数据与预置内容一致。'],
    [event, '请求 22 预期返回 222，实际返回 222。', { quote: '实际返回 222' }],
    ['[request_id=22] point=A event=entered', '[request_id=21] expected=222 actual=222'],
  ]) await assert.rejects(submit(hit, business, options), e => e.statusCode === 400, business)
  assert.equal((await report()).counts.passed, 0)
  assert.deepEqual(await rows(), [])
  const archived = await submit('请求 21 未被拒绝，已进入 A 分支，计数尚未落盘', result)
  const binding = archived.confirmed_verdicts[0].request_binding
  assert.equal(binding.request_id, '21')
  assert.deepEqual(binding.checks, [{ request_id: '21', source: 'receipt' }])
  assert.deepEqual((await rows())[0].request_binding, binding)
  await submit(event, result, { businessId: 'another' })
  assert.deepEqual((await rows()).map(r => r.request_binding.business_command_id), ['biz', 'another'])
})

test('compare each return with its own frozen expectation, including zero, and require the whole series', async t => {
  const { submit, rows } = await requestFixture(t, { steps: [{ expected: '请求 21 应返回 222，下一笔请求 22 应返回 0。' }] })
  await assert.rejects(submit(event21, response21), /缺少实际返回/)
  await assert.rejects(submit(event21, response21, { extra: 'request_id=22 expected=0 actual=0' }), /缺少实际返回/)
  await assert.rejects(submit(event21, '请求 21 返回 0，请求 22 返回 222，均与预置结果一致。'), /预期不同/)
  await assert.rejects(submit(event21, 'request_id=21 expected=111 actual=111\nrequest_id=22 actual=0'), /预期不同/)
  assert.deepEqual(await rows(), [])
  const ok = await submit(event21, 'request_id=21 actual=222\nrequest_id=22 actual=0')
  assert.deepEqual(ok.confirmed_verdicts[0].request_binding.checks,
    [{ request_id: '21', source: 'target' }, { request_id: '22', source: 'target' }])
})

test('a free-form plan cannot be replaced by a self-reported expected value', async t => {
  const plan = { steps: [{ expected: '202 只应以 22 完成。若收到 11 则记录错配。' }] }
  const { submit } = await requestFixture(t, plan)
  const hit = 'request_id=202 point=A event=entered'
  const wrong = 'request_id=202 expected=11 actual=11'
  await assert.rejects(submit(hit, wrong), /唯一配对/)
  await assert.rejects(submit(hit + ' expected=11 actual=11', wrong), /唯一配对/)
  await assert.rejects(submit(hit + ' expected=22', wrong), /预期不同/)
  await submit(hit + ' expected=22', 'request_id=202 actual=22')
  const registered = await requestFixture(t, plan, 'request_id=202 expected=22')
  await assert.rejects(registered.submit(hit, wrong), /预期不同/)
  await registered.submit(hit, 'request_id=202 actual=22')
})

test('duplicate excerpts and conflicting observations cannot change meaning with row or stream order', async t => {
  const { submit, rows } = await requestFixture(t)
  const second = 'request_id=22 expected=222 actual=222'
  const otherEvent = 'request_id=22 point=A event=entered'
  const bad = 'request_id=21 expected=222 actual=111'
  for (const [event, result, options] of [
    [event21, response21 + '\n' + second, { quote: 'actual=222' }],
    [event21, second + '\n' + response21, { quote: 'actual=222' }],
    [event21, response21, { quote: 'actual=222', stderr: second }],
    [event21 + '\n' + otherEvent, response21, { trace: 'point=A event=entered' }],
    [event21, response21 + '\n' + bad, { quote: response21 }],
    [event21, response21, { extra: bad }],
    [event21, response21, { note: bad }],
    [event21, response21, { note: second }],
    [event21 + '\n' + bad, response21, { trace: event21 }],
    [event21 + '\nrequest_id=21 point=A hit=false', response21, { trace: event21 }],
    [event21, '{"request_id":22,"request_id":21,"expected":222,"actual":222}'],
    [event21, '{"request_id":21,"expected":{"crc":222},"actual":{"crc":111}}'],
    [event21, '{"request_id":21,"expected":9007199254740992,"actual":9007199254740993}'],
    [event21, '{"request_id":21,"expected":null,"actual":null}'],
    [event21, 'request_id=21'],
    [event21, 'request_id=21 actual=222'],
    [event21, 'request_id=21 expected=222'],
  ]) await assert.rejects(submit(event, result, options), e => e.statusCode === 400)
  assert.deepEqual(await rows(), [])
  await submit(event21 + '\n' + otherEvent, second + '\n' + response21,
    { trace: event21, quote: response21, note: second + '\n' + response21 })
  await submit(event21, '{"request_id":21,"expected":{"crc":222,"n":0},"actual":{"n":0,"crc":222}}')
})

test('the last counter in one stream is scoped by point and request, independently of a direct event', async t => {
  const { submit } = await requestFixture(t)
  const a = 'request_id=21 A=1', reset = 'request_id=21 A=0', other = 'request_id=22 A=1'
  const count = { hits: 'A=1' }
  await assert.rejects(submit(a, response21, { hits: 'request_id=22 A=1' }), /请求编号/)
  await assert.rejects(submit(a + '\n' + reset, response21, count))
  await assert.rejects(submit(a + '\nrequest_id=21 A=2', response21, count))
  await assert.rejects(submit(a + '\n' + other, response21, count))
  await assert.rejects(submit('A=1', response21, count))
  await submit(reset + '\n' + a, response21, count)
  await submit(a + '\nrequest_id=22 A=0', response21, count)
  await submit(reset + '\n' + event21, response21, { trace: event21 })
})

test('manual confirmation uses the stored step pairs and the actual counter row', async t => {
  const { fi, root, save, report } = await fixture(t)
  const record = await fi.read(root, run, task)
  record.cases = [{ case_key: key, steps: ['display text'], step_pairs: [{ expected: 'request_id=21 expected=222' }] }]
  record.result = { profiles: [{ case_key: key, point_ids: ['A'] }] }
  await fi.save(await fi.directory(root, run, task), record)
  const hits = 'request_id=21 A=1'
  for (const value of [
    { hits, notes: 'request_id=22 expected=222 actual=222' },
    { hits, notes: 'request_id=21 expected=111 actual=111' },
    { hits: 'A=1\nrequest_id=21 B=1', notes: response21 },
    { hits, notes: '请求 21 未采集主机侧业务样本' },
  ]) await assert.rejects(save(null, 'passed', value))
  assert.equal((await report()).counts.passed, 0)
  await save(null, 'passed', { hits, notes: 'request_id=21 actual=222' })
  assert.equal((await report()).counts.passed, 1)
})

test('cumulative snapshots of one background job cannot prove two independent hits', async t => {
  const { lv, root } = await liveFixture(t)
  const targets = ['one', 'two'].map(target_key => ({ target_key, point_ids: ['A'] }))
  await lv.saveRecord(root, { id: verifyId, status: 'completed', targets, mode: 'fault_injection' })
  const submit = async (job, id) => {
    const receipts = targets.map(({ target_key }, i) => {
      const request = i ? id : 21
      return { session_id: verifyId, command_id: target_key, job_id: i ? job : 'job1', success: true,
        stdout: 'request_id=' + request + ' A=1\nrequest_id=' + request + ' expected=222 actual=222' }
    })
    await writeFile(lv.getTranscriptPath(root, verifyId), receipts.map(r => JSON.stringify(r)).join('\n'))
    return lv.confirm({ dataRoot: root, verifyId, verdicts: targets.map(({ target_key }) => ({
      target_key, hits: 'A=1', verdict: 'excluded', evidence_command_ids: [target_key], business_command_id: target_key,
      business_outcome: 'met', cleanup_verified: true, business_quote: 'actual=222', observed_behavior: 'matched',
    })) })
  }
  await assert.rejects(submit('job1', 21), /共用同一命中/)
  await submit('job1', 22)
  await submit('job2', 21)
})

test('retry holds an archived exclusion when a different request now matches the same short quote', async t => {
  const { lv, root, rows } = await liveFixture(t)
  const receipt = id => writeFile(lv.getTranscriptPath(root, verifyId), JSON.stringify({
    command_id: 'good', session_id: verifyId, success: true, phase: 'worker',
    stdout: 'request_id=' + id + ' A=1\nrequest_id=' + id + ' expected=222 actual=222',
  }))
  await receipt(21)
  const record = await lv.confirm({
    dataRoot: root, verifyId, sync_to_fault_injection: true,
    verdicts: [{ target_key: key, verdict: 'excluded', hits: 'A=1', evidence_command_ids: ['good'],
      observed_behavior: 'readback matched', business_quote: 'actual=222', business_command_id: 'good',
      business_outcome: 'met', cleanup_verified: true }],
  })
  const retry = () => lv.retrySync({ dataRoot: root, verifyId,
    syncRevision: record.sync_revision, faultInjectionService: new FaultInjectionService() })
  await receipt(22)
  await assert.rejects(retry(), e => e.statusCode === 409)
  assert.deepEqual(await rows(), [])
  await receipt(21)
  await retry()
  assert.equal((await rows())[0].request_binding.request_id, '21')
})
