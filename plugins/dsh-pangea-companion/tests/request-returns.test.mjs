import test from 'node:test'
import assert from 'node:assert/strict'
import { checkResults, readEvent } from '../src/request-evidence.js'
import { sourceFirstProjection } from '../src/source-first-projection.js'
import { buildTestCaseCsv } from '../src/export.js'

const first = { request_id: '007', expected: '0', wrong_examples: ['19'] }
const second = { request_id: '7', expected: '19', wrong_examples: ['0'] }
const step = { action: '按编号查询两单', expected: '007 应为 0，收到 19 就是错单。7 应为 19。', request_returns: [first, second] }
const event = 'request_id=007 point=A event=entered'
const row = 'request_id=007 actual=0'
const other = 'request_id=7 actual=19'

function prove(selected, steps = [step], { hit = event, instructions, more = [] } = {}) {
  return checkResults(readEvent(hit, 'A', true), selected, [hit, ...selected, ...more], { steps }, { instructions })
}

test('the case, spreadsheet and verification target keep the same request pairs and readable steps', () => {
  const body = { case_id: 'C', title: '查单', steps: [step, { action: '撤销测试配置', expected: '恢复初态' }] }
  const details = sourceFirstProjection([{ action_id: 'run:analysis:u', stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' },
    records: [{ record_id: '1', kind: 'test_case', body }] }])
  const [item] = details.test_cases
  assert.deepEqual(item.step_pairs, body.steps)
  const csv = buildTestCaseCsv({ details })
  for (const part of [step.action, step.expected, '请求 007', '正确返回 0', '错误示例 19', '恢复初态']) assert.ok(csv.includes(part), part)
  assert.equal(prove([row, other], item.step_pairs).error, undefined)
})

test('the original request survives a refused retry, zero, another request and reverse completion order', () => {
  const steps = [step, { expected: '同号重提被拒。错误示例\nrequest_id=007 expected=19', request_returns: [first] }]
  const result = prove([other, row], steps)
  assert.deepEqual(result.checks, [{ request_id: '7', source: 'target' }, { request_id: '007', source: 'target' }])
  assert.ok(prove([other, 'request_id=007 expected=19 actual=19'], steps).error)
  assert.ok(prove([other, row], steps, { instructions: 'request_id=007 expected=19' }).error)
  assert.ok(prove([other, row], steps, { hit: event + ' expected=19' }).error)
  assert.ok(prove([row, other], steps, { more: ['request_id=7 actual=0'] }).error)
  assert.ok(prove([other], steps).error)
})

test('a correct subset remains reviewable but is never enough to pass the whole case', () => {
  const result = prove([row], [step], { more: [other] })
  assert.ok(result.error)
  assert.deepEqual(result.missing, ['7'])
  assert.deepEqual(result.checks, [{ request_id: '007', source: 'target' }])
  assert.ok(prove([row], [step], { instructions: 'request_id=007 expected=0' }).error)
})

test('invalid or contradictory annotations cannot fall back to a matching self-report', () => {
  for (const pairs of [null, {}, [], [null], [{}], [{ ...first, expected: '' }], [{ ...first, request_id: ' ' }],
    [{ ...first, wrong_examples: '19' }], [{ ...first, wrong_examples: ['0'] }], [{ ...first, expected: '19', wrong_examples: [] }]]) {
    assert.ok(prove([row], [{ request_returns: [first] }, { request_returns: pairs }], { hit: event + ' expected=0' }).error)
  }
  assert.ok(prove(['request_id=007 expected=0 actual=0'], [{ request_returns: [] }]).error)
})

test('a reference does not turn a prediction, example or pending result into an actual return', () => {
  for (const steps of [[{ request_returns: [first] }], [{ expected: '请求 007 应返回 0' }]]) {
    for (const text of ['请求 007 实际返回 0。', '请求 007 expected=0 actual=0', '请求编号：007，预期 0，实际返回 0。', '请求 007 已完成，返回 0，核对结果与预期一致。',
      row + ' status=completed', '{"request_id":"007","actual":0}']) assert.equal(prove([text], steps).error, undefined, text)
    for (const text of ['错误示例：请求 007 实际返回 0。', '请求 007 尚未完成，返回 0。', '请求 007 实际返回 0。以上内容为预期，未执行。',
      row + ' status=pending', '{"request_id":"007","status":"cancelled","actual":0}']) assert.ok(prove([text], steps).error, text)
  }
})

test('operator registration cannot extend a reviewed plan to a cancelled request', () => {
  const steps = [{ request_returns: [first] }]
  const instructions = 'request_id=7 expected=19'
  for (const hit of [event, 'request_id=7 point=A event=entered']) {
    assert.ok(prove([row, other], steps, { hit, instructions }).error)
  }
  assert.ok(prove([row, other], steps, { hit: event }).error)
  assert.ok(prove([row], steps, { instructions: 'request_id=007 expected=0' }).checks)
  assert.ok(prove([row], steps, { instructions: '其他错误示例 request_id=007 expected=19' }).checks)
})

test('excerpting a real-looking line cannot remove its example context or result state', async () => {
  const { locate } = await import('../src/request-evidence.js')
  for (const stdout of ['错误示例：\n' + row, row + '\n以上内容仅为示例，未执行。']) {
    assert.equal(locate({ stdout }, row), null)
  }
  assert.deepEqual(locate({ stdout: 'INFO 收到回执\n' + row + '\nrequest_id=7 state=cancelled' }, row), [row])
  const steps = [{ request_returns: [first] }]
  for (const field of ['example=true', 'state=cancelled', 'note=错误示例']) assert.ok(prove([row + ' ' + field], steps).error)
  for (const field of ['example=false', 'state=completed', 'note=已完成', 'latency_ms=9']) assert.ok(prove([row + ' ' + field], steps).checks)
})

test('unknown basis needs an independent reference, while a frozen return or hit-side preset still works', () => {
  const check = (readiness, hit, preset, steps = [{ expected: '观察返回，记录结果' }]) =>
    checkResults(readEvent(hit, 'A', true), [row], [hit, row], { execution_readiness: readiness, steps }, { instructions: preset })
  const preset = 'request_id=007 expected=0'
  assert.ok(check('unknown', event, preset).error)
  assert.ok(check('unknown', event + ' expected=0', preset).checks)
  assert.ok(check('unknown', event + ' expected=19', preset).error)
  assert.ok(check('unknown', event, preset, [{ request_returns: [first] }]).checks)
  for (const status of ['ready', undefined]) assert.ok(check(status, event, preset).checks)
})

test('identify the actual mismatched request rather than the hit id', () => {
  assert.match(prove([row, 'request_id=7 actual=0']).error, /请求 7 .*预期不同/)
  assert.ok(prove([row, other + ' status=202']).error)
})

test('example paragraphs are not legacy presets or counter snapshots', async () => {
  const { matchCounter, locate } = await import('../src/request-evidence.js')
  const sample = '错误示例：\nrequest_id=007 expected=19'
  const log = 'request_id=007 A=1'
  const count = stdout => matchCounter([{ stdout }], new Map([['A', 1]]), { pointIds: ['A'] })
  assert.ok(count('错误示例：\n' + log).error)
  assert.equal(count('错误示例：\nrequest_id=007 A=0\n\n' + log).row.id, '007')
  assert.equal(locate({ stdout: '错误示例：\n' + other + '\n' + row }, row), null)
  assert.deepEqual(locate({ stdout: '错误示例：\n' + other + '\n\n' + row }, row), [row])
  const wrong = ['request_id=007 actual=19']
  assert.ok(prove(wrong, [{ expected: sample }]).error)
  assert.ok(prove(wrong, [{ expected: '错误示例，请求 007 应返回 19。' }]).error)
  assert.ok(prove(wrong, [{ expected: '先观察' }], { instructions: sample }).error)
  assert.ok(prove([row], [{ expected: sample }], { hit: event + ' expected=0' }).checks)
})
