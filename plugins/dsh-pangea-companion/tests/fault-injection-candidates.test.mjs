import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import {
  buildVerificationShellScript,
  classifyInjectionCandidate,
  duplicateCaseKeySet,
  parseVerificationLog,
} from '../src/fault-injection-candidates.js'
import { summarizeRunVerifications } from '../src/fault-injection-summary.js'
import { sourceFirstProjection } from '../src/source-first-projection.js'
import { caseReviewRouteHandler } from '../src/index.js'

test('classifyInjectionCandidate unlocks unique untagged cases and ranks explicit/recommended/on_demand tiers', () => {
  const cases = [
    { projection_id: 'unit/explicit', title: '预设打桩', execution_readiness: 'needs_instrumentation' },
    { projection_id: 'unit/rule', title: '握手重连', missing_execution_conditions: '需要准备链路故障注入环境' },
    { projection_id: 'unit/errno', title: '缓冲分配', preconditions: ['构造 ENOMEM 分配失败分支'] },
    { projection_id: 'unit/plain', title: '常规配置查询校验', case_type: 'functional' },
    { projection_id: 'unit/dup', title: '重复一' },
    { projection_id: 'unit/dup', title: '重复二' },
    { title: '无编号用例' },
  ]
  const duplicates = duplicateCaseKeySet(cases)
  assert.deepEqual([...duplicates], ['unit/dup'])

  const cExplicit = classifyInjectionCandidate(cases[0], duplicates)
  assert.equal(cExplicit.selectable, true)
  assert.equal(cExplicit.tier, 'explicit')

  const cRule = classifyInjectionCandidate(cases[1], duplicates)
  assert.equal(cRule.selectable, true)
  assert.equal(cRule.tier, 'recommended')
  assert.match(cRule.reason, /故障注入/)

  const cErrno = classifyInjectionCandidate(cases[2], duplicates)
  assert.equal(cErrno.selectable, true)
  assert.equal(cErrno.tier, 'recommended')

  const cPlain = classifyInjectionCandidate(cases[3], duplicates)
  assert.equal(cPlain.selectable, true)
  assert.equal(cPlain.tier, 'on_demand')

  assert.equal(classifyInjectionCandidate(cases[4], duplicates).selectable, false)
  assert.equal(classifyInjectionCandidate(cases[6], duplicates).selectable, false)
})

test('ready external cases stay selectable without keyword recommendations after projection', () => {
  const records = [
    { readiness_reason: '无需打桩' },
    { title: '模拟台返回认证失败后重试', readiness_reason: '不依赖故障注入' },
    { test_level: 'interface_contract', steps: [{ action: '请求数据', expected: '设备返回 EIO' }] },
  ].map((fields, i) => ({ record_id: 'r' + i, kind: 'test_case', body: {
    format_version: 'behavior-test-case-v1', test_level: 'business_blackbox', execution_readiness: 'ready', ...fields,
  } }))
  const { test_cases } = sourceFirstProjection([{ stage: 'unit_analysis', action_id: 'a', records }])
  assert.equal(test_cases.length, records.length)
  for (const item of test_cases) {
    const candidate = classifyInjectionCandidate(item)
    assert.equal(candidate.tier, 'on_demand')
    assert.equal(candidate.selectable, true)
    assert.equal(item.execution_readiness, 'ready')
  }
})

test('empty instrumentation placeholders leave ready external cases selectable and out of recommended picks', () => {
  const records = ['business_blackbox', 'interface_contract'].flatMap(test_level =>
    [{}, { points: [] }].map((instrumentation, i) => ({
      record_id: test_level + i, kind: 'test_case', body: {
        format_version: 'behavior-test-case-v1', test_level, execution_readiness: 'ready', instrumentation,
        steps: [{ action: '提交超额订单', expected: '返回 ENOSPC，原交易记录不变' }],
      },
    })))
  const { test_cases } = sourceFirstProjection([{ stage: 'unit_analysis', action_id: 'a', records }])
  assert.equal(test_cases.length, 4)
  for (const item of test_cases) {
    const candidate = classifyInjectionCandidate(item)
    assert.equal(candidate.tier, 'on_demand')
    assert.equal(candidate.selectable, true)
  }
})

test('empty placeholder handling preserves explicit, assisted, unresolved and legacy signals', () => {
  const item = {
    projection_id: 'u/c', format_version: 'behavior-test-case-v1', test_level: 'business_blackbox',
    execution_readiness: 'ready', instrumentation: { points: [] },
  }
  for (const fields of [
    { verification_status: 'needs_runtime_verification' },
    { execution_readiness: 'needs_instrumentation' },
    { execution_readiness: 'unknown' },
    { test_level: 'developer_assisted' },
    { format_version: undefined },
    { instrumentation: { points: [{ id: 'P' }] } },
    { instrumentation: { points: [], notes: '既有方案另附' } },
    { source_record: { body: { instrumentation: { points: [{ id: 'P' }] } } } },
  ]) {
    assert.equal(classifyInjectionCandidate({ ...item, ...fields }).tier, 'explicit', JSON.stringify(fields))
  }
})

test('explicit signals outrank readiness and wording, including original record fields', () => {
  const item = { projection_id: 'a', readiness: 'ready', readiness_reason: '无需打桩' }
  for (const body of [
    { execution_readiness: 'needs_instrumentation' },
    { execution_readiness: 'ready', instrumentation: { points: [{ id: 'p' }] } },
    { verification_status: 'needs_runtime_verification' },
  ]) {
    assert.equal(classifyInjectionCandidate({ ...item, source_record: { body } }).tier, 'explicit')
  }
  assert.equal(classifyInjectionCandidate({ ...item, title: '模拟网络异常' }).tier, 'on_demand')
  assert.equal(classifyInjectionCandidate({ projection_id: 'b', execution_readiness: 'ready', test_level: 'developer_assisted' }).tier, 'recommended')
})

test('legacy hints ignore local negations and simulator names without hiding a separate fault request', () => {
  const classify = title => classifyInjectionCandidate({ projection_id: 'a', title })
  for (const title of ['无需打桩', '不需要额外代码打桩', '不依赖故障注入', '模拟台返回认证失败', '模拟器报告超时']) {
    assert.equal(classify(title).tier, 'on_demand', title)
  }
  for (const title of ['模拟内存分配失败', '需要故障注入', '无需打桩，但需注入超时', '不依赖故障注入，另需代码打桩']) {
    assert.equal(classify(title).tier, 'recommended', title)
  }
  assert.match(classify('无需打桩，但需注入超时').reason, /注入超时/)
})

test('buildVerificationShellScript and parseVerificationLog support structured markers and raw observe hits', () => {
  const task = {
    id: 'fi-task-12345678',
    name: 'TLS 打桩验证',
    branch: 'dev/tls-fi',
    case_keys: ['unit/A', 'unit/B'],
    cases: [
      { case_key: 'unit/A', title: '握手超时恢复' },
      { case_key: 'unit/B', title: '证书校验回退' },
    ],
    repositories: [{ repo_id: 'storage', commit: '8a4e91c0b23d4f1190bc3a12' }],
    result: {
      points: [
        { id: 'FI_TIMEOUT', repo_id: 'storage', path: 'tls/hs.c', enable: 'export FI_TIMEOUT=1', disable: 'unset FI_TIMEOUT', observe: '[FI_HIT:TIMEOUT]' },
        { id: 'FI_CERT', repo_id: 'storage', path: 'tls/cert.c', observe: 'hit:FI_CERT' },
      ],
      profiles: [
        { case_key: 'unit/A', point_ids: ['FI_TIMEOUT'], steps: ['export FI_TIMEOUT=1', './run_tls_test --case A'] },
        { case_key: 'unit/B', point_ids: ['FI_CERT'], steps: ['./run_tls_test --case B'] },
      ],
    },
  }

  const script = buildVerificationShellScript(task)
  assert.match(script, /^#!\/usr\/bin\/env bash/)
  assert.match(script, /BASH_VERSINFO\[0\]:-0[\s\S]*export -n LC_ALL LC_CTYPE[\s\S]*LC_CTYPE=C[\s\S]*set -euo pipefail/)
  assert.match(script, /\[PANGEA_CASE_BEGIN\] case=unit\/A points=FI_TIMEOUT/)
  assert.match(script, /\[PANGEA_CASE_END\] case=unit\/A status=0/)
  assert.doesNotMatch(script, /\[PANGEA_VERIFY\].*result=passed/, 'generated script must never self-certify hits=1')

  const quotedScript = buildVerificationShellScript({
    ...task,
    result: {
      ...task.result,
      profiles: [{ case_key: 'unit/$(id)', point_ids: ['FI_TIMEOUT'], steps: ['true'] }],
    },
  })
  assert.match(quotedScript, /echo '\[PANGEA_CASE_BEGIN\] case=unit\/\$\(id\) points=FI_TIMEOUT'/)
  assert.match(quotedScript, /echo '\[PANGEA_CASE_END\] case=unit\/\$\(id\) status=0'/)

  const fromStructured = parseVerificationLog([
    '[PANGEA_CASE_BEGIN] case=unit/A points=FI_TIMEOUT',
    '[PANGEA_VERIFY] case=unit/A result=passed hits=FI_TIMEOUT=3',
    '[PANGEA_CASE_BEGIN] case=unit/B points=FI_CERT',
  ].join('\n'), task)
  assert.equal(fromStructured.matchedCount, 2)
  assert.deepEqual(
    fromStructured.entries.map(({ case_key, result, hits }) => ({ case_key, result, hits })),
    [
      { case_key: 'unit/A', result: 'passed', hits: 'FI_TIMEOUT=3' },
      { case_key: 'unit/B', result: 'not_triggered', hits: 'FI_CERT=0' },
    ],
  )

  const fromCaseSections = parseVerificationLog([
    '[PANGEA_CASE_BEGIN] case=unit/A points=FI_TIMEOUT',
    '[FI_HIT:TIMEOUT] init hang injected once',
    '[  PASSED  ] 1 test.',
    '[PANGEA_CASE_END] case=unit/A status=0',
    '[PANGEA_CASE_BEGIN] case=unit/B points=FI_CERT',
    'all assertions finished cleanly without hitting stub',
    '[PANGEA_CASE_END] case=unit/B status=0',
  ].join('\n'), task)
  assert.deepEqual(
    fromCaseSections.entries.map(({ case_key, result, hits }) => ({ case_key, result, hits })),
    [
      { case_key: 'unit/A', result: 'passed', hits: 'FI_TIMEOUT=1' },
      { case_key: 'unit/B', result: 'not_triggered', hits: 'FI_CERT=0' },
    ],
  )

  const zeroGtest = parseVerificationLog([
    '[PANGEA_CASE_BEGIN] case=unit/A points=FI_TIMEOUT',
    'Note: Google Test filter = DrvInit.NonExistent*',
    '[==========] Running 0 tests from 0 test suites.',
    '[  PASSED  ] 0 tests.',
    '[PANGEA_VERIFY] case=unit/A result=passed hits=FI_TIMEOUT=1',
    '[PANGEA_CASE_END] case=unit/A status=0',
  ].join('\n'), task)
  assert.equal(zeroGtest.entries[0].result, 'not_triggered')

  const fromRawSyslog = parseVerificationLog([
    '2026-11-17T00:10:01Z kernel: [FI_HIT:TIMEOUT] injected ETIMEDOUT',
    '2026-11-17T00:10:02Z kernel: [FI_HIT:TIMEOUT] retry path entered',
    '2026-11-17T00:10:03Z test-runner: AssertionError: socket leaked',
  ].join('\n'), task)
  assert.equal(fromRawSyslog.matchedCount, 1)
  assert.equal(fromRawSyslog.entries[0].case_key, 'unit/A')
  assert.equal(fromRawSyslog.entries[0].result, 'failed')
  assert.equal(fromRawSyslog.entries[0].execution_status, 'completed')
  assert.equal(fromRawSyslog.entries[0].risk_verdict, 'confirmed')
  assert.equal(fromRawSyslog.entries[0].hits, 'FI_TIMEOUT=2')

  const infraFailure = parseVerificationLog([
    '[PANGEA_CASE_BEGIN] case=unit/A points=FI_TIMEOUT',
    '[PANGEA_CLEANUP] case=unit/A cleanup=1 verify=0',
    '[PANGEA_CASE_END] case=unit/A status=125',
  ].join('\n'), task)
  assert.equal(infraFailure.entries[0].result, 'failed')
  assert.equal(infraFailure.entries[0].execution_status, 'infra_error')
  assert.equal(infraFailure.entries[0].risk_verdict, 'unknown')
})

test('summarizeRunVerifications projects read-only overlay onto case-reviews without altering Run hash or bytes', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'fi-summary-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))

  const run = {
    run_id: 'run-fi-1',
    details: {
      test_cases: [
        { test_case_id: 'unit/case-a', title: 'Case A' },
        { test_case_id: 'unit/case-b', title: 'Case B' },
      ],
    },
  }
  const originalFile = path.join(dataRoot, 'original-run.json')
  const originalText = JSON.stringify(run)
  await writeFile(originalFile, originalText)

  const deps = {
    resolveRoot: async () => dataRoot,
    readRun: async () => JSON.parse(await readFile(originalFile, 'utf8')),
  }
  async function callReviews(body) {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : [])
    req.method = body ? 'POST' : 'GET'
    req.url = '/api/pangea-companion/case-reviews?run_id=run-fi-1'
    req.headers = { 'sec-fetch-site': 'same-origin' }
    const res = {}
    await caseReviewRouteHandler(req, {
      writeHead(code) { res.code = code },
      end(payload) { res.body = JSON.parse(Buffer.from(payload).toString('utf8')) },
    }, deps)
    return res
  }

  const before = await callReviews()
  assert.equal(before.code, 200)
  assert.equal(before.body.injection_counts.instrumented, 0)

  const taskDir = path.join(dataRoot, '.pangea', 'fault-injection', 'run-fi-1', 'task-01')
  await mkdir(taskDir, { recursive: true })
  await writeFile(path.join(taskDir, 'task.json'), JSON.stringify({
    id: 'task-01',
    run_id: 'run-fi-1',
    name: '首批打桩',
    status: 'pushed',
    branch: 'dev/fi',
    created_at: '2026-11-17T00:00:00Z',
    updated_at: '2026-11-17T00:05:00Z',
    case_keys: ['unit/case-a', 'unit/case-b'],
    verification: [
      { case_key: 'unit/case-a', result: 'passed', hits: 'P1=1', notes: 'readback matched', at: '2026-11-17T00:06:00Z' },
    ],
  }))

  const summary = await summarizeRunVerifications(dataRoot, 'run-fi-1')
  assert.deepEqual(summary.injection_counts, {
    instrumented: 2,
    verified: 1,
    passed: 1,
    failed: 0,
    not_triggered: 0,
    infra_error: 0,
  })
  assert.equal(summary.injection_by_case['unit/case-a'].result, 'passed')
  assert.equal(summary.injection_by_case['unit/case-b'].task_status, 'pushed')
  assert.equal(summary.injection_by_case['unit/case-b'].verified, false)

  const after = await callReviews()
  assert.equal(after.code, 200)
  assert.equal(after.body.case_set_revision, before.body.case_set_revision)
  assert.equal(after.body.cases[0].content_hash, before.body.cases[0].content_hash)
  assert.equal(after.body.injection_by_case['unit/case-a'].result, 'passed')

  const posted = await callReviews({
    run_id: 'run-fi-1',
    expected_revision: 0,
    case_key: 'unit/case-a',
    expected_content_hash: before.body.cases[0].content_hash,
    decision: 'adopted',
  })
  assert.equal(posted.code, 200)
  assert.equal(posted.body.injection_counts.passed, 1)
  assert.equal(await readFile(originalFile, 'utf8'), originalText)

  const v3TaskDir = path.join(dataRoot, '.pangea', 'fault-injection', 'run-fi-2', 'task-v3')
  await mkdir(v3TaskDir, { recursive: true })
  await writeFile(path.join(v3TaskDir, 'task.json'), JSON.stringify({
    schema_version: 3,
    id: 'task-v3',
    run_id: 'run-fi-2',
    name: '合成补丁任务',
    status: 'ready',
    created_at: '2026-11-18T00:00:00Z',
    updated_at: '2026-11-18T00:05:00Z',
    case_keys: ['unit/case-c'],
    verification: [],
  }))
  const buildDir = path.join(dataRoot, '.pangea', 'fault-injection-builds', 'build-01')
  await mkdir(buildDir, { recursive: true })
  await writeFile(path.join(buildDir, 'build.json'), JSON.stringify({
    id: 'build-01',
    status: 'pushed',
    created_at: '2026-11-18T00:10:00Z',
    updated_at: '2026-11-18T00:11:00Z',
    items: [{ run_id: 'run-fi-2', task_id: 'task-v3' }],
    repositories: [{ repo_id: 'target', personal_branch: 'personal/fi', commit: '1234567890abcdef', pushed: true }],
  }))
  const v3Summary = await summarizeRunVerifications(dataRoot, 'run-fi-2')
  assert.equal(v3Summary.injection_by_case['unit/case-c'].task_status, 'pushed')
  assert.equal(v3Summary.injection_by_case['unit/case-c'].branch, 'personal/fi')
})

test('import separates expected failures, contradictory assertions, cleanup failure and missing hits', () => {
  const task = { generation_contract_version: 3, case_keys: ['c'], result: { points: [{ id: 'A' }] } }
  const parse = (line, hit = 2, cleanup = 0, status = 0) => parseVerificationLog([
    '[PANGEA_CASE_BEGIN] case=c points=A', line, '[PANGEA_VERIFY] case=c result=passed hits=A=' + hit,
    '[PANGEA_CLEANUP] case=c cleanup=' + cleanup + ' verify=0', '[PANGEA_CASE_END] case=c status=' + status,
  ].join('\n'), task).entries[0]
  assert.deepEqual(parse('expected connection failed'), parse(''))
  assert.equal(parse('expected ERROR: connect FAIL').risk_verdict, 'excluded')
  assert.equal(parse('expected connection failed', 0).result, 'not_triggered')
  assert.equal(parse('AssertionError', 2, 1).execution_status, 'infra_error')
  for (const conflict of ['AssertionError: socket leaked', '[ FAILED ] Hello.World', '1 tests failed out of 1', '[PANGEA_VERIFY] case=c result=failed hits=A=2']) {
    const draft = parse(conflict)
    assert.equal(draft.result, 'needs_review')
    assert.equal(draft.risk_verdict, 'unknown')
    assert.ok(draft.notes.includes(conflict))
  }
  assert.equal(parse('hit:A\n1 tests failed out of 1', 1, 0, 8).result, 'needs_review')
})

test('import distinguishes an assertion result from a bare marker, a prefix, and an invalid counter', () => {
  const task = { case_keys: ['c'], result: { points: [{ id: 'A', observe: 'hit:A' }], profiles: [{ case_key: 'c', point_ids: ['A'] }] } }
  const parse = text => parseVerificationLog(text, task).entries[0]
  for (const input of ['[PANGEA_VERIFY] case=c result=passed hits=A=0', '[PANGEA_VERIFY] case=c hits=A=1',
    'hit:A', 'hit:A = 0\n[ PASSED ] 1 test.', 'hit:A:0\n[ PASSED ] 1 test.', 'hit:AA\n[ PASSED ] 1 test.', 'A=1.5\n[ PASSED ] 1 test.', 'A=1\nA=0\n[ PASSED ] 1 test.']) {
    assert.notEqual(parse(input)?.result, 'passed', input)
  }
  assert.equal(parse('hit:A\n[ PASSED ] 1 test.').result, 'passed')
  assert.equal(parse('[PANGEA_VERIFY] case=c result=passed hits=A=1').result, 'passed')
  assert.equal(parse('hit:A\nAssertionError').result, 'failed')
})

test('an error value in the return comparison is not an instruction to inject faults', () => {
  const step = { action: '按编号查询', expected: '查到原单结果' }
  const annotated = { ...step, request_returns: [{ request_id: '1', expected: '0', wrong_examples: ['EIO'] }] }
  const classify = value => classifyInjectionCandidate({ projection_id: 'u/c', execution_readiness: 'unknown', step_pairs: [value] })
  assert.deepEqual(classify(annotated), classify(step))
  assert.equal(classify({ ...annotated, action: '通过故障注入复测' }).tier, 'recommended')
})
