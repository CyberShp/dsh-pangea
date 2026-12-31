import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import {
  CASE_RESULT_INSTRUCTIONS, CASE_RESULT_SCHEMA, CASE_RESULT_SCHEMA_EXAMPLE, LIVE_VERDICT_VALUES,
  salvageResultFromTurnText, validateVerificationResult,
} from '../src/live-verification-result.js'

const run = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../src/live-verification-cli.mjs')
const target = { target_key: 'U1/C1', steps: [{ action: '查询本次任务' }], coverage_refs: ['B1'] }
const receipt = { session_id: 'v1', command_id: 'c1', phase: 'worker', exit_code: 0, stdout: 'report A ready' }
const item = {
  target_key: target.target_key, business_outcome: 'met', observed_behavior: '报表 A 已就绪',
  steps: [{ step_index: 1, observation: 'report A ready', evidence_command_ids: ['c1'] }],
}
const options = { mode: 'case', targets: [target], verifyId: 'v1', transcript: [receipt] }
const check = (patch, opts) => validateVerificationResult({ items: [{ ...item, ...patch }] }, { ...options, ...opts })

test('case results preserve step receipts across draft, turn recovery and transcript review without a risk verdict', () => {
  const draft = { mode: 'case', targets: [target], validCommandIds: new Set(['c1']) }
  const result = { summary: '业务已完成', items: [item] }
  const restored = salvageResultFromTurnText('提交 ' + JSON.stringify(result), obj => validateVerificationResult(obj, draft))
  assert.equal(restored.ok, true)
  assert.deepEqual(validateVerificationResult(restored.value, options), restored)
  assert.equal(restored.value.schema_version, CASE_RESULT_SCHEMA)
  assert.equal(JSON.parse(CASE_RESULT_SCHEMA_EXAMPLE).schema_version, CASE_RESULT_SCHEMA)
  const saved = restored.value.items[0]
  assert.deepEqual(saved.steps, item.steps)
  assert.deepEqual(saved.evidence_command_ids, ['c1'])
  assert.equal(saved.coverage.outcome, 'unverified')
  assert.equal(saved.cleanup_verified, false)
  assert.equal(Object.hasOwn(saved, 'verdict'), false)
  assert.equal(validateVerificationResult(result, { ...draft, mode: 'direct_risk' }).ok, false)
  assert.equal(validateVerificationResult({ ...result, schema_version: 'future' }, options).ok, false)
  assert.equal(check({ business_outcome: 'not_met' }).ok, true)
  for (const verdict of LIVE_VERDICT_VALUES) {
    const legacy = { items: [{ target_key: target.target_key, verdict, evidence_command_ids: ['c1'] }] }
    assert.equal(validateVerificationResult(legacy, draft).ok, false)
    const risk = validateVerificationResult(legacy, { ...draft, mode: 'fault_injection' })
    assert.equal(risk.value.items[0].verdict, verdict)
    assert.equal(Object.hasOwn(risk.value, 'schema_version'), false)
  }
})

test('unknown and unexecuted cases keep per-target reasons even with no evidence or independent coverage', () => {
  const second = { target_key: 'U2/C1' }
  const inputs = { ...options, targets: [target, second], transcript: [] }
  const a = { target_key: target.target_key, business_outcome: 'inconclusive', notes: '缺少对象级记录' }
  const b = { target_key: second.target_key, business_outcome: 'not_run', observed_behavior: '缺少前置对象' }
  assert.equal(validateVerificationResult({ items: [a] }, { mode: 'case' }).ok, false)
  const saved = validateVerificationResult({ items: [a, b] }, inputs)
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.value.items.map(i => i.coverage.outcome), ['unverified', 'not_required'])
  for (const items of [[a], [a, a], [a, { ...b, target_key: 'C1' }], [a, { ...b, observed_behavior: '' }]]) {
    assert.equal(validateVerificationResult({ items }, inputs).ok, false)
  }
})

test('definite case conclusions need genuine worker results from the current target, session and step', () => {
  for (const patch of [
    { session_id: 'v2' }, { target_key: 'U2/C1' }, { phase: 'preflight' }, { phase: 'cleanup' },
    { blocked: true }, { timed_out: true }, { error: 'timeout' }, { exit_code: null, success: false },
  ]) {
    for (const business_outcome of ['met', 'not_met']) {
      assert.equal(check({ business_outcome }, { transcript: [{ ...receipt, ...patch }] }).ok, false, JSON.stringify(patch))
    }
  }
  assert.equal(check({}, { transcript: [receipt, receipt] }).ok, false)
  assert.equal(check({}, { validCommandIds: new Set() }).ok, false)
  assert.equal(check({}, { transcript: [] }).ok, false)
  assert.equal(check({ steps: [] }).ok, false)
  assert.equal(check({ evidence_command_ids: ['c2'] }, {
    transcript: [{ ...receipt, blocked: true }, { ...receipt, command_id: 'c2' }],
  }).ok, false)
  assert.equal(check({ evidence_command_ids: ['c2'] }).ok, false)
  assert.equal(check({ steps: [...item.steps, ...item.steps] }).ok, false)
  for (const index of [0, 2, 1.5]) {
    assert.equal(check({ steps: [{ ...item.steps[0], step_index: index }] }).ok, false)
  }
  const other = { ...item, target_key: 'U2/C1' }
  const batch = { ...options, targets: [target, { target_key: other.target_key }] }
  assert.match(validateVerificationResult({ items: [item, other] }, batch).error, /共用/)
  other.steps = [{ ...item.steps[0], evidence_command_ids: ['c2'] }]
  assert.equal(validateVerificationResult({ items: [item, other] }, {
    ...batch, transcript: [receipt, { ...receipt, command_id: 'c2' }],
  }).ok, true)
})

test('case and variant ownership follows the gateway case_key, not just distinct command IDs', () => {
  for (const keys of [['A', 'B'], ['A#1', 'A#2']]) {
    const targets = keys.map(target_key => ({ ...target, target_key }))
    const transcript = keys.map((case_key, index) => ({ ...receipt, case_key, step: 1, command_id: 'c' + index }))
    const validate = swap => validateVerificationResult({ items: keys.map((target_key, index) => ({
      ...item, target_key, steps: [{ ...item.steps[0], evidence_command_ids: ['c' + (swap ? 1 - index : index)] }],
    })) }, { ...options, targets, transcript })
    assert.deepEqual(validate(false).value.items.map(row => row.business_outcome), ['met', 'met'])
    assert.match(validate(true).error, /属于其他目标/)
  }
})

test('one command needs distinct device observations to support more than one step', () => {
  const steps = [...item.steps, { ...item.steps[0], step_index: 2, observation: 'report B ready' }]
  const first = { ...receipt, case_key: item.target_key, step: 1 }
  const validate = transcript => check({ steps }, { targets: [{ ...target, steps: ['A', 'B'] }], transcript })
  assert.match(validate([first]).error, /步骤不符/)
  assert.match(validate([receipt]).error, /步骤不符/)
  const observations = steps.map(({ step_index, observation }) => ({ step_index, observation }))
  const composite = () => ({ ...first, stdout: JSON.stringify({ steps: observations }) })
  assert.equal(validate([composite()]).value.items[0].business_outcome, 'met')
  observations[1].observation = 'report C ready'
  assert.match(validate([composite()]).error, /步骤不符/)
  steps[1].evidence_command_ids = ['c2']
  assert.match(validate([first, { ...first, command_id: 'c2' }]).error, /步骤不符/)
  assert.equal(validate([first, { ...first, command_id: 'c2', step: 2 }]).value.items[0].business_outcome, 'met')
  const legacy = validate([receipt, { ...receipt, command_id: 'c2' }]).value.items[0]
  assert.match(legacy.notes, /归属待核实/)
  assert.deepEqual(legacy.steps, steps)
})

test('missing commands and job startup alone are inconclusive, actual background observations remain usable', () => {
  for (const patch of [
    { exit_code: 127, stdout: '', stderr: 'shell: command not found' },
    { exit_code: 126, stdout: '', stderr: 'permission denied' },
    { kind: 'bg-start', success: true, stdout: 'job started' },
  ]) {
    const transcript = [{ ...receipt, ...patch }]
    const result = check({}, { transcript }).value
    assert.equal(result.items[0].business_outcome, 'inconclusive')
    assert.match(result.items[0].notes, /命令不存在|后台启动/)
    assert.deepEqual(validateVerificationResult(result, { ...options, transcript }).value, result)
  }
  const transcript = [{ ...receipt, kind: 'bg-start' }, { ...receipt, command_id: 'c2', kind: 'bg-read' }]
  const steps = [{ ...item.steps[0], evidence_command_ids: ['c1', 'c2'] }]
  assert.equal(check({ steps }, { transcript }).value.items[0].business_outcome, 'met')
})

test('external references cannot establish linked coverage even with coincidentally matching counters', () => {
  for (const [outcome, observation] of [['hit', 'B1=1'], ['not_hit', 'B1=0']]) {
    const coverage = { outcome, observation, evidence_command_ids: ['counter'] }
    const transcript = [receipt, { ...receipt, command_id: 'counter', stdout: observation }]
    assert.equal(check({ coverage }, { transcript }).value.items[0].coverage.outcome, outcome)
    const targets = [{ ...target, coverage_unlinked: true }]
    const saved = check({ coverage }, { transcript, targets }).value.items[0]
    assert.equal(saved.coverage.outcome, 'unverified')
    assert.equal(saved.business_outcome, 'met')
  }
})

test('a real expected product rejection can satisfy a case even with a nonzero exit status', () => {
  const result = check({
    observed_behavior: '输入已按预期被拒绝', steps: [{ ...item.steps[0], observation: 'invalid input' }],
  }, { transcript: [{ command_id: 'c1', phase: 'worker', exit_code: 2, stderr: 'invalid input' }] })
  assert.equal(result.value.items[0].business_outcome, 'met')
})

test('only completed steps can support met, while failure or missing evidence can stop early', () => {
  const opts = { targets: [{ ...target, steps: ['submit', 'observe'] }] }
  assert.match(check({}, opts).error, /全部步骤/)
  assert.match(check({ steps: [], evidence_command_ids: ['c1'] }, opts).error, /全部步骤/)
  assert.equal(check({ business_outcome: 'not_met' }, opts).ok, true)
  assert.equal(check({ business_outcome: 'inconclusive' }, opts).ok, true)
})

test('a mismatched receipt can fail a case with dependent steps skipped and cleanup at its original index', () => {
  const opts = {
    targets: [{ ...target, steps: ['提交持续写', '推进', '注障', '恢复', '清理'] }],
    transcript: [{ ...receipt, stdout: 'accepted, limit=12' }, { ...receipt, command_id: 'c2', stdout: 'baseline restored' }],
  }
  const report = {
    business_outcome: 'not_met', observed_behavior: '持续写受理为有限写', notes: '受理不符，跳过第 2 至 4 步',
    steps: [
      { step_index: 1, observation: 'limit=12', evidence_command_ids: ['c1'] },
      { step_index: 5, observation: 'baseline restored', evidence_command_ids: ['c2'] },
    ],
  }
  assert.deepEqual(check(report, opts).value.items[0].steps, report.steps)
  assert.match(check({ ...report, business_outcome: 'met' }, opts).error, /全部步骤/)
})

test('independent coverage counters survive worker draft and transcript validation', () => {
  assert.equal(check({ coverage: 'hit' }).ok, false)
  assert.equal(check({ coverage: { outcome: 'not_required' } }).ok, false)
  for (const outcome of ['hit', 'not_hit']) {
    const observation = outcome === 'hit' ? 'B1=12' : 'B1=0'
    const coverage = { outcome, observation, evidence_command_ids: ['c2'] }
    const transcript = [receipt, { ...receipt, command_id: 'c2', stdout: 'B10=5\n' + observation + '\n' }]
    assert.equal(check({ coverage }).ok, false)
    const draft = check({ coverage }, { transcript: undefined, validCommandIds: new Set(['c1', 'c2']) })
    const checked = validateVerificationResult(draft.value, {
      ...options, targets: [{ ...target, coverage_refs: [{ coverage_id: 'B1' }] }], transcript,
    })
    assert.deepEqual(checked.value.items[0].coverage, coverage)
    assert.deepEqual(checked.value.items[0].evidence_command_ids, ['c1'])
  }
})

test('an unsupported coverage claim becomes unverified without losing valid business evidence', () => {
  const business = '{"rc":"OK","data":{"done":24,"good":9,"bad":15}}'
  for (const [observation, patch, ids = ['c2'], outcome = 'hit'] of [
    [business, {}, ['c1']], // A verbatim task reply is not branch telemetry.
    [business, {}], ['B1=1', {}, ['c1']], ['B1=1', {}, []],
    ['B1=1', { stdout: 'B1=10' }], ['B1=1', { stdout: 'XB1=1' }],
    ['B1=1', { stdout: 'B1=0\nB1=1' }], ['B1=0', { stdout: 'B1=0\nB1=1' }, ['c2'], 'not_hit'],
    ['B1=1', { phase: 'cleanup' }], ['B1=1', { exit_code: 1 }], ['B1=1', { success: false }],
    ['B2=1', {}], ['B1=0', {}], ['B1=1', {}, ['c2'], 'not_hit'],
  ]) {
    const coverage = { outcome, observation, evidence_command_ids: ids }
    const transcript = [
      { ...receipt, stdout: ids[0] === 'c1' ? observation : business },
      { ...receipt, command_id: 'c2', stdout: observation, ...patch },
    ]
    const saved = check({ coverage }, { transcript })
    assert.equal(saved.ok, true)
    const [row] = saved.value.items
    assert.equal(row.business_outcome, 'met')
    assert.deepEqual(row.steps, item.steps)
    assert.equal(row.coverage.outcome, 'unverified', JSON.stringify(coverage))
    assert.equal(row.coverage.evidence_command_ids.length, 0)
    assert.match(row.coverage.observation, /独立/)
    assert.deepEqual(validateVerificationResult(saved.value, { ...options, transcript }), saved)
  }
})

test('an independent coverage receipt cannot already be used by another business step', () => {
  const steps = [...item.steps, { step_index: 2, observation: '完成', evidence_command_ids: ['c2'] }]
  const coverage = { outcome: 'hit', observation: 'B1=1', evidence_command_ids: ['c2'] }
  const saved = check({ steps, coverage }, {
    targets: [{ ...target, steps: ['submit', 'observe'] }],
    transcript: [receipt, { ...receipt, command_id: 'c2', stdout: 'B1=1' }],
  })
  assert.equal(saved.value.items[0].coverage.outcome, 'unverified')
})

test('a single coverage conclusion must hold for every planned branch', () => {
  const targets = [{ ...target, coverage_refs: ['B1', { coverage_id: 'B2' }] }]
  const result = (observation, refs = targets) => check({
    coverage: { outcome: 'hit', observation, evidence_command_ids: ['c2'] },
  }, {
    targets: refs, transcript: [receipt, { ...receipt, command_id: 'c2', stdout: observation }],
  }).value.items[0].coverage.outcome
  assert.equal(result('B1=1'), 'unverified')
  assert.equal(result('B1=1\nB2=0'), 'unverified')
  assert.equal(result('B1=1\nB2=2'), 'hit')
  assert.equal(result('B1=1', [{ ...target, coverage_refs: [] }]), 'unverified')
})

async function tempDir(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'live-case-result-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('CLI selects case schema from host input and preserves the previous result on invalid evidence', async t => {
  const root = await tempDir(t)
  const config = path.join(root, '.gateway.json')
  const transcript = path.join(root, 'transcript.jsonl')
  const output = path.join(root, 'result.json')
  await writeFile(config, JSON.stringify({ transcript_path: transcript, session_id: 'v1' }))
  await writeFile(path.join(root, 'input.json'), JSON.stringify({ mode: 'case', targets: [target] }))
  const submit = (candidate = item) => run(process.execPath, [
    cli, 'submit-result', '--config', config, '--json', JSON.stringify({ items: [candidate] }),
  ])
  await writeFile(transcript, JSON.stringify(receipt))
  await submit()
  const first = await readFile(output, 'utf8')
  assert.deepEqual(JSON.parse(first), check({}).value)
  await writeFile(transcript, JSON.stringify({ ...receipt, session_id: 'older' }))
  await assert.rejects(submit, err => err.code === 1 && err.stderr.includes('c1'))
  assert.equal(await readFile(output, 'utf8'), first)
  await writeFile(transcript, JSON.stringify(receipt))
  await submit({ ...item, coverage: { outcome: 'hit', observation: receipt.stdout, evidence_command_ids: ['c1'] } })
  const [saved] = JSON.parse(await readFile(output, 'utf8')).items
  assert.equal(saved.coverage.outcome, 'unverified')
  assert.equal(saved.business_outcome, 'met')
  await writeFile(transcript, JSON.stringify({ ...receipt, case_key: 'U2/C1', step: 1 }))
  await assert.rejects(submit, err => err.code === 1 && err.stderr.includes('其他目标'))
  await writeFile(transcript, JSON.stringify({ ...receipt, exit_code: 127, stdout: '', stderr: 'command not found' }))
  await submit()
  assert.equal(JSON.parse(await readFile(output, 'utf8')).items[0].business_outcome, 'inconclusive')
})

test('CLI exec keeps single receipts, runs repeated --cmd in order and stops on the first failure', async t => {
  const calls = []
  const first = { command_id: 'c1', success: true, exit_code: 0, stdout: 'bad=18' }
  const second = { ...first, command_id: 'c2', stdout: 'ready' }
  let reply = second
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    const { command } = JSON.parse(data)
    calls.push(command)
    if (command === 'first') await new Promise(resolve => setTimeout(resolve, 20))
    const result = command === 'second' ? reply : first
    if (result.blocked) res.statusCode = 403
    res.end(JSON.stringify(result))
    calls.push('sent ' + result.command_id)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const env = { PANGEA_VERIFY_GATEWAY_URL: 'http://127.0.0.1:' + server.address().port, PANGEA_VERIFY_GATEWAY_TOKEN: 'test' }
  const send = (...args) => run(process.execPath, [cli, 'exec', '--target', 'array', '--cmd', 'first', ...args], { env })
  const file = path.join(await tempDir(t), 'command')
  await writeFile(file, 'third')
  await assert.rejects(send('--cmd', 'second', '--cmd-file', file))
  assert.equal(calls.length, 0)
  assert.deepEqual(JSON.parse((await send()).stdout), first)
  calls.length = 0
  assert.deepEqual(JSON.parse((await send('--cmd', 'second')).stdout), [first, second])
  const sequence = ['first', 'sent c1', 'second', 'sent c2']
  assert.deepEqual(calls, sequence)
  for (const failure of [{ success: false }, { exit_code: 2 }, { timed_out: true }, { blocked: true }]) {
    calls.length = 0
    reply = { ...second, ...failure }
    await assert.rejects(send('--cmd', 'second', '--cmd', 'third'), err => {
      assert.equal(err.code, 1)
      assert.deepEqual(JSON.parse(err.stdout), [first, reply])
      return true
    })
    assert.deepEqual(calls, sequence)
  }
})

test('CLI step hints stay local for four execution routes and failed progress writes never break the gateway', async t => {
  const root = await tempDir(t)
  const cfg = path.join(root, '.gateway.json')
  const file = path.join(root, 'case-progress.json')
  const calls = []
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    calls.push({ route: req.url, body: JSON.parse(data) })
    res.end('{"ok":true}')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  await writeFile(cfg, JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port, token: 'test' }))
  const exchanges = path.join(root, 'sample.json')
  await writeFile(exchanges, '[]')
  const send = (action, index, extra) => run(process.execPath, [
    cli, action, '--config', cfg, '--case-key', 'U1/C1', '--step', String(index), ...extra,
  ])
  for (const [action, index, extra] of [
    ['exec', 1, ['--cmd', 'sample']], ['bg-start', 2, ['--cmd', 'sample']],
    ['interactive', 3, ['--exchanges-file', exchanges]], ['http', 4, ['--path', '/example']],
  ]) {
    await send(action, index, extra)
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { target_key: 'U1/C1', step_index: index })
    assert.equal(calls.at(-1).route, '/' + action)
    assert.doesNotMatch(JSON.stringify(calls.at(-1).body), /U1\/C1|step/)
  }
  await send('exec', 0, ['--cmd', 'sample'])
  assert.equal(JSON.parse(await readFile(file, 'utf8')).step_index, 4)
  await rename(file, path.join(root, 'previous.json'))
  await mkdir(file)
  await send('exec', 5, ['--cmd', 'sample'])
  assert.equal(calls.length, 6)
  const items = ['A', 'B'].map(id => ({ target: 'array', command: 'release ' + id, description: '回收 ' + id }))
  await run(process.execPath, [cli, 'register-cleanup', '--config', cfg, '--items', JSON.stringify(items)])
  assert.deepEqual(calls.slice(6), [{ route: '/register-cleanup', body: { items } }])
})

test('cleanup receipts belong in top-level evidence_command_ids and extra step_index gives actionable range guidance', () => {
  assert.match(CASE_RESULT_INSTRUCTIONS, /steps 只填实际执行的原用例步骤（step_index 从 1 到原步骤总数）.*不得把清理动作写成额外 step_index/)
  assert.match(CASE_RESULT_INSTRUCTIONS, /主动清理与恢复回读的 command_id 填入该项顶层 evidence_command_ids/)
  const twoSteps = { ...target, steps: [{ action: '步骤一' }, { action: '步骤二' }] }
  const transcript = [
    { ...receipt, command_id: 'c1', case_key: target.target_key, step: 1 },
    { ...receipt, command_id: 'c2', case_key: target.target_key, step: 2 },
    { ...receipt, command_id: 'c3', case_key: target.target_key },
  ]
  const extraCleanupStep = check({
    steps: [
      { step_index: 1, observation: 'ok1', evidence_command_ids: ['c1'] },
      { step_index: 2, observation: 'ok2', evidence_command_ids: ['c2'] },
      { step_index: 3, observation: 'cleaned', evidence_command_ids: ['c3'] },
    ],
  }, { targets: [twoSteps], transcript })
  assert.equal(extraCleanupStep.ok, false)
  assert.match(extraCleanupStep.error, /step_index 必须对应原用例步骤（1\.\.2）且不能重复；清理步骤不能作为独立 step_index，请将清理回执填入顶层 evidence_command_ids/)

  const unknownCount = check({
    steps: [{ step_index: 0, observation: 'bad', evidence_command_ids: ['c1'] }],
  }, { targets: [{ target_key: target.target_key }], transcript })
  assert.equal(unknownCount.ok, false)
  assert.match(unknownCount.error, /从 1 开始且不能重复；清理步骤不能作为独立 step_index，请将清理回执填入顶层 evidence_command_ids/)

  const topLevelCleanup = check({
    evidence_command_ids: ['c3'],
    steps: [
      { step_index: 1, observation: 'ok1', evidence_command_ids: ['c1'] },
      { step_index: 2, observation: 'ok2', evidence_command_ids: ['c2'] },
    ],
    cleanup_verified: true,
    notes: '已通过 c3 回读证实恢复',
  }, { targets: [twoSteps], transcript })
  assert.equal(topLevelCleanup.ok, true, topLevelCleanup.error)
  assert.deepEqual(topLevelCleanup.value.items[0].evidence_command_ids, ['c3', 'c1', 'c2'])
  assert.equal(topLevelCleanup.value.items[0].cleanup_verified, true)
})

