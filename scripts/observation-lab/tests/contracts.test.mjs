import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { declaration } from '../src/lineage.mjs'
import { absenceProof } from '../src/reading.mjs'
import { fitsRecord } from '../src/row-shape.mjs'
import { matchesBaseline } from '../src/warranty.mjs'
import { assessWindow } from '../src/time-window.mjs'
import { intervalReview } from '../src/interval-facts.mjs'
import { authorize } from '../src/request-guard.mjs'
import { beforeSend, completion } from '../src/term-proof.mjs'
import { businessView } from '../src/business-only.mjs'
import { reassemble } from '../transport/buffer.mjs'

test('manual provenance requires a unique matching declaration and complete operands', () => {
  const line = 'atlas get <ref>   查询指定对象的状态。'
  const match = text => declaration([{ text }], { command: 'atlas get D' })
  assert(match(line))
  for (const bad of ['提示 ' + line, line + '\n' + line, 'atlas get <ref> --all   查询指定对象。',
    'atlas get ref:<ref>   查询指定对象。']) assert(!match(bad))
  const marker = (literal, quote) => absenceProof('查询状态。' + quote, [{ literal, quote }])
  assert(!marker('-', '该版本尚未选择时显示 - 。'))
  assert(marker('?', '? 表示无法取得当前值。'))
})

test('a changed plan or target cannot use an earlier approval', () => {
  assert.equal(authorize({}, 'no-approval', [], [], '/status', {}, {}, 's').code, 'binding')
})

test('exact inventory shape and distinct before/after/host checks are required', () => {
  const offer = { object: 'Water', literal: '64', scope: '计次改变时才递增。' }
  const row = 'Water 64\nFINAL'
  const valid = value => fitsRecord(offer, '列示全部元素及计次。', value, 'FINAL')
  assert(valid(row))
  for (const value of ['Water X 64\nFINAL', 'Water 64\nFINAL stale', 'Water 64\nExtra 2\nFINAL',
    'Water 64\n', 'Other 64\nFINAL', 'Water 41 64\nFINAL', 'Water 64\rstale\nFINAL']) assert(!valid(value))
  assert(matchesBaseline(offer, [row, row, row], 'FINAL'))
  assert(!matchesBaseline(offer, [row, row], 'FINAL'))
  assert(!matchesBaseline(offer, [row, 'Water 65\nFINAL', row], 'FINAL'))
})

test('clock offsets, conservative bounds and a missing middle sample', () => {
  const input = { probes: [{ tx: 0, remote: 1000, rx: 2 }, { tx: 500, remote: 1500, rx: 502 }],
    ppm: 100, begin: 1100, finish: 1400 }
  const rows = Array.from({ length: 5 }, (_, n) => ({ left: n * 100, right: n * 100 + 100 }))
  assert(assessWindow({ ...input, rows }).covered)
  const middle = assessWindow({ ...input, rows: rows.filter((_, i) => i !== 2) })
  assert(!middle.covered)
  assert(middle.gaps[0].certain)
  assert.equal(middle.gaps[0].ms, 100)
  assert(!assessWindow({ ...input, rows: rows.slice(1) }).covered)
  assert.throws(() => assessWindow({ ...input, rows: rows.toReversed() }), /overlap-or-backwards/)
  assert.throws(() => assessWindow({ ...input, rows, probes: [] }), /probe-missing/)
})

test('both hosts must satisfy every measured interval, including states in order', () => {
  const rules = [
    { step: 1, field: 'good', operator: 'ge', values: ['1'] },
    { step: 1, field: 'err', operator: 'eq', values: ['0'] },
    { step: 1, field: 'state', operator: 'order', values: ['OLD', 'MIX', 'NEW'] }
  ]
  const section = () => ({ rows: ['OLD', 'MIX', 'NEW'].map(STATE => ({
    states: { STATE }, inside: true, overlaps: true, good: 10, err: 0
  })) })
  const time = { ok: true, step: 1, planned: ['one', 'two'], nodes: { one: section(), two: section() } }
  const passes = data => intervalReview({ matrix: { intervalRules: rules } }, data).ok
  assert(passes(time))
  for (const change of [{ good: 0 }, { err: 1 }, { states: { STATE: 'OLD' } }]) {
    const copy = structuredClone(time)
    Object.assign(copy.nodes.two.rows[1], change)
    assert(!passes(copy))
  }
  assert(!passes({ ...time, ok: false }))
})

test('a prior PTY page cannot stand in for an incomplete or empty final page', () => {
  const frame = (direction, s) => ({ direction, bytes: Buffer.from(s).toString('base64') })
  const receive = s => frame('receive', s)
  const send = s => frame('send', s)
  const prompts = ['Continue?']
  const page = [receive('lab> '), send('status'), receive('prior page\r\nContinue? ')]
  assert.equal(beforeSend(page, prompts).reply, 1)
  assert.throws(() => beforeSend(page.slice(0, 2), prompts), /wait-prompt-missing/)
  const next = [...page, send('yes')]
  assert.throws(() => completion([...next, receive('\r\nlab> ')], prompts), /empty-last-page/)
  assert.throws(() => completion([...next, receive('current\r\n')], prompts), /incomplete-page/)
  assert.equal(completion([...next, receive('current\r\nlab> ')], prompts).prompt, 'lab>')
})

test('reorder only within one session and reject gaps, duplicates or replaced receipts', () => {
  const rows = [4, 5, 6].map(seq => ({ seq, command_id: 'r' + seq, session_id: 'one', stdout: 'ready' }))
  const expected = rows.map(r => ({ seq: r.seq, id: r.command_id, session: r.session_id,
    sha: createHash('sha256').update(JSON.stringify(r)).digest('hex') }))
  const [a, b, c] = rows
  assert.deepEqual(reassemble(expected, [b, a, c]), rows)
  for (const invalid of [[a, c], [a, b, b], [a, { ...b, session_id: 'two' }, c],
    [a, { ...b, stdout: 'old' }, c]]) assert.throws(() => reassemble(expected, invalid))
  assert.throws(() => reassemble(expected, [c, a, b], 1), /too-late/)
})

test('separate unverified optional coverage without dropping a business requirement', () => {
  const coverage = { outcome: 'unverified', evidence_command_ids: [] }
  const target = { kind: 'case', test_level: 'business_blackbox', coverage_refs: ['branch'],
    title: '读取内容', steps: [{ expected: '读取成功' }] }
  const payload = { target, initial: { coverage, notes: 'unresolved' } }
  const { copy, retained } = businessView(payload)
  assert.deepEqual(retained.coverage, coverage)
  assert.deepEqual(copy.target.steps, target.steps)
  assert.equal(copy.initial.notes, 'unresolved')
  assert.equal(payload.initial.coverage, coverage)
  assert.equal(businessView({ ...payload, target: { ...target, title: '核对代码覆盖' } }), null)
  assert.equal(businessView({ ...payload, initial: { coverage: { ...coverage, evidence_command_ids: ['e'] } } }), null)
})
