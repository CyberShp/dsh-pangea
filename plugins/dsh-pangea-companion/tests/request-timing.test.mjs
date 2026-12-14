import test from 'node:test'
import assert from 'node:assert/strict'
import { validateExclusion } from '../src/live-verification-evidence.js'
import { checkResults, readEvent } from '../src/request-evidence.js'
import { sourceFirstProjection } from '../src/source-first-projection.js'
import { buildTestCaseCsv } from '../src/export.js'

const steps = [
  { action: '提交原单后查单', expected: '原单在等待', request_states: [{ request_id: '07', status: 'pending' }] },
  { action: '重开后先查新旧单', expected: '原单已取消，新单未完成',
    request_states: [{ request_id: '07', status: 'cancelled' }, { request_id: '7', status: 'pending' }] },
  { action: '取新单结果', expected: '收到零', request_returns: [{ request_id: '7', expected: '0', wrong_examples: ['1'] }] },
  { action: '复用并查原单', expected: '原单仍然取消，随后一笔正常',
    request_states: [{ request_id: '07', status: 'cancelled' }], request_returns: [{ request_id: '8', expected: '6' }] },
]
const target = { steps, target_key: 'T' }
const hit = 'point=Finish event=entered request_id=7'
const waiting = (seq, step, request_id, status = 'pending') => ({ seq, step, request_id, status, has_value: false })
const done = (seq, step, request_id, actual) => ({ seq, step, request_id, status: 'completed', actual })
const rows = [waiting(1, 1, '07'), waiting(2, 2, '07', 'cancelled'), waiting(3, 2, '7'), waiting(4, 3, '7'),
  done(5, 3, '7', 0), waiting(6, 4, '07', 'cancelled'), done(7, 4, '8', 6)]
const asText = list => list.map(row => JSON.stringify(row)).join('\n')
const answer = asText([rows[4], rows[6]])

function review(list, patch = {}, quote = answer, plan = target) {
  const receipts = new Map([
    ['hit', { command_id: 'hit', stdout: hit }],
    ['biz', { command_id: 'biz', success: true, stdout: answer, body: asText(list), ...patch }],
  ])
  const item = { target_key: 'T', evidence_command_ids: ['hit', 'biz'], cleanup_verified: true, observed_behavior: quote }
  const proof = { business_command_id: 'biz', business_outcome: 'met', business_quote: quote,
    hit_trace: { command_id: 'hit', point_id: 'Finish', quote: hit } }
  return validateExclusion({ targets: [plan] }, item, proof, receipts, ['Finish'], plan)
}

test('original readable steps and ordered checks reach the report and both verification paths', () => {
  const details = sourceFirstProjection([{ action_id: 'run:analysis:u', stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' },
    records: [{ record_id: 'r', kind: 'test_case', body: { case_id: 'c', steps } }] }])
  assert.deepEqual(details.test_cases[0].step_pairs, steps)
  const csv = buildTestCaseCsv({ details })
  for (const label of ['请求 07 · 已取消，无返回值', '请求 7 · 等待，无返回值', '正确返回 0', '复用并查原单']) assert.ok(csv.includes(label))
  const first = review(rows).value.request_binding
  assert.deepEqual(first.checks.map(r => r.request_id), ['7', '8'])
  const shorter = rows.filter(r => r.seq !== 4)
  assert.notEqual(review(shorter).value.request_binding.digest, first.digest)
  assert.ok(review(rows, { stdout: asText(rows), body: '' }, asText(rows)).value)
  const manual = list => checkResults(readEvent(hit, 'Finish', true), list, list, { step_pairs: steps }, { manual: true })
  assert.ok(manual(asText(rows).split('\n')).checks)
  assert.ok(manual(rows.map(r => Object.entries(r).map(pair => pair.join('=')).join(' '))).checks)
  assert.ok(manual(answer.split('\n')).error)
})

test('a matching last value cannot erase an early return, a cancellation or missing recovery', () => {
  for (const [index, patch] of [
    [2, done(3, 2, '7', 0)], [2, { request_id: '07' }], [2, { status: 'cancelled' }],
    [2, { seq: 2 }], [2, { step: 3 }], [2, { example: true }], [2, { has_value: true }], [2, { has_value: undefined }],
    [1, { actual: 0 }], [1, { state: 'pending' }], [1, { status: 'pending' }], [5, { status: 'pending' }],
    [5, done(6, 4, '07', 0)], [3, { seq: 9 }], [4, { actual: 1 }], [6, { actual: 0 }], [6, { has_value: false }],
  ]) {
    const changed = rows.with(index, { ...rows[index], ...patch })
    assert.ok(review(changed).error, JSON.stringify([index, patch]))
  }
  for (const index of [0, 1, 2, 4, 5, 6]) assert.ok(review(rows.toSpliced(index, 1)).error, String(index))
  assert.ok(review(rows.toSpliced(3, 0, done(3, 2, '7', 0))).error)
  assert.ok(review([...rows, waiting(8, 4, '8')]).error)
  assert.ok(review(rows, { body: answer, stderr: asText(rows.filter(r => !('actual' in r))) }).error)
  assert.ok(review(rows, { body: '', stderr: '' }).error)
  assert.ok(review(rows, { stdout: '请求 7 返回 0。请求 8 返回 6。' }, '请求 7 返回 0。请求 8 返回 6。').error)
})

test('states and returns in the same step need two real observations in that order', () => {
  const plan = { steps: [{ ...steps[2], request_states: [{ request_id: '7', status: 'pending' }] }] }
  const waitingRow = waiting(1, 1, '7')
  const doneRow = done(2, 1, '7', 0)
  const run = (list, use = plan) => review(list, { stdout: asText(list) }, asText(list), use)
  assert.ok(run([waitingRow, doneRow]).value)
  assert.ok(run([doneRow]).error)
  assert.ok(run([done(1, 1, '7', 0), waiting(2, 1, '7')]).error)
  for (const request_states of [[], null, {}, [null], [{ request_id: '7', status: 'done' }]]) {
    assert.ok(run([doneRow], { steps: [{ ...steps[2], request_states }] }).error)
  }
  assert.ok(run([doneRow], { steps: [{ request_states: plan.steps[0].request_states }] }).error)
})

test('a cancelled hit is paired with its own no-value query, including null, never another return', () => {
  const log = rows.map(r => 'actual' in r ? r : { ...r, actual: null })
  const lines = asText(log).split('\n')
  const manual = id => checkResults(readEvent('point=Cancel event=entered request_id=' + id, 'Cancel', true),
    lines, lines, target, { manual: true })
  assert.ok(review(log, { stdout: asText(log), body: '' }, asText(log)).value)
  assert.ok(manual('7').checks)
  assert.deepEqual(manual('07').checks.at(-1), { request_id: '07', source: 'cancelled' })
  assert.ok(manual('009').error)
  assert.ok(review(log.with(1, { ...log[1], actual: 0 })).error)
})

test('a duplicate stream must preserve order and cannot hide an incomplete or ambiguous row', () => {
  assert.ok(review(rows, { stderr: asText(rows) }).value)
  assert.ok(review(rows, { stderr: asText(rows.toReversed()) }).error)
  assert.ok(review(rows, { stderr: asText([waiting(1, 2, 'other')]) }).value)
  for (const line of ['输出过长，中间已省略', '{"seq":2,"request_id":"7","request_id":"7","status":"completed","actual":0}']) {
    const body = asText(rows).split('\n').toSpliced(2, 0, line).join('\n')
    assert.ok(review(rows, { body }).error)
  }
})

test('explicitly step-numbered receipts must cover each declared recheck, even on a return-only case', () => {
  const legacy = { steps: [steps[2], steps[2]] }
  const one = done(1, 1, '7', 0), two = done(2, 2, '7', 0)
  const run = (list, plan = legacy) => review(list, { stdout: asText(list) }, asText(list), plan)
  assert.ok(run([one, two]).value)
  assert.ok(run([one]).error)
  assert.ok(run([two, one]).error)
  const later = { steps: [{ action: '提交' }, steps[2]] }
  assert.ok(run([one, two], later).error)
  const summary = 'request_id=7 actual=0'
  assert.ok(review([one, two], { stdout: summary }, summary, later).error)
  assert.ok(run([waiting(1, 1, '7'), two], later).value)
  assert.ok(run([{ request_id: '7', status: 'completed', actual: 0 }]).value)
})
