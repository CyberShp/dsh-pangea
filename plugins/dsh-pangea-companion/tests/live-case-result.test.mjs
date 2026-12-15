import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import {
  CASE_RESULT_SCHEMA, CASE_RESULT_SCHEMA_EXAMPLE, LIVE_VERDICT_VALUES,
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

test('coverage requires its own cited transcript excerpt and cannot be inferred from a business response', () => {
  assert.equal(check({ coverage: 'hit' }).ok, false)
  assert.equal(check({ coverage: { outcome: 'not_required' } }).ok, false)
  for (const outcome of ['hit', 'not_hit']) {
    const observation = outcome === 'hit' ? 'B1=1' : 'B1=0'
    const coverage = { outcome, observation, evidence_command_ids: ['c2'] }
    const transcript = [receipt, { ...receipt, command_id: 'c2', stdout: observation }]
    assert.equal(check({ coverage }).ok, false)
    assert.equal(check({ coverage: { ...coverage, evidence_command_ids: [] } }, { transcript }).ok, false)
    assert.equal(check({ coverage: { ...coverage, observation: 'B2=1' } }, { transcript }).ok, false)
    const checked = check({ coverage }, { transcript })
    assert.deepEqual(checked.value.items[0].coverage, coverage)
    assert.deepEqual(checked.value.items[0].evidence_command_ids, ['c1'])
  }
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
  const submit = () => run(process.execPath, [cli, 'submit-result', '--config', config, '--json', JSON.stringify({ items: [item] })])
  await writeFile(transcript, JSON.stringify(receipt))
  await submit()
  const first = await readFile(output, 'utf8')
  assert.deepEqual(JSON.parse(first), check({}).value)
  await writeFile(transcript, JSON.stringify({ ...receipt, session_id: 'older' }))
  await assert.rejects(submit, err => err.code === 1 && err.stderr.includes('c1'))
  assert.equal(await readFile(output, 'utf8'), first)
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
})
