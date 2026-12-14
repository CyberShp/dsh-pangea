import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { compare, prepare, score } from '../scripts/evaluate-quality.mjs'
import { writeArchitectureRun } from './architecture-source-first-fixture.mjs'

function fixture() {
  const template = { schema: 'pangea-review-v1', run_id: 'r', source_sha256: 's', records_sha256: 'r',
    task_sha256: 't', risk_applicable: true, risks: ['a', 'b', 'c', 'd'].map(id => ({ id })),
    cases: ['first', 'second', 'third'].map(id => ({ id })) }
  const sample = { id: 'queue', source_sha256: 's', issues: ['cancel', 'callback'], branches: ['one', 'two'] }
  const review = { ...template, reviewer: 'fixture',
    configuration: { executor: 'acp', model: 'baseline', rules: 'v1', knowledge: 'none' },
    usage: { model_calls: 4, retries: 0, elapsed_ms: 21, bill: { amount: 10, currency: 'USD' } },
    risks: [{ id: 'a', verdict: 'confirmed', issue_id: 'cancel' }, { id: 'b', verdict: 'confirmed', issue_id: 'cancel' },
      { id: 'c', verdict: 'false_positive', issue_id: null }, { id: 'd', verdict: 'confirmed', issue_id: 'new:other' }],
    cases: [{ id: 'first', execution: 'as_is', adoption: 'rejected', branches: ['one'] },
      { id: 'second', execution: 'edited', adoption: 'accepted', branches: ['one'] },
      { id: 'third', execution: 'blocked', adoption: 'unreviewed', branches: [] }] }
  return { template, sample, review, evaluate: () => score(template, sample, review) }
}

test('known issue recall counts a repeated finding once and keeps execution separate from adoption', () => {
  const { evaluate, review } = fixture()
  const { risks, cases, usage } = evaluate()
  assert.deepEqual(risks.found, ['cancel'])
  assert.deepEqual(risks.missed, ['callback'])
  assert.equal(risks.recall, 0.5)
  assert.equal(risks.reviewed_false_share, 0.25)
  assert.equal(risks.duplicates, 1)
  assert.equal(usage.cost_per_confirmed, 5)
  assert.equal(cases.as_is_rate, 1 / 3)
  assert.equal(cases.execution.edited, 1)
  assert.equal(cases.adoption.accepted, 1)
  assert.deepEqual(cases.covered, ['one'])
  assert.equal(cases.branch_rate, 0.5)
  review.usage.bill = null
  assert.equal(evaluate().usage.cost_per_confirmed, null)
  review.usage.bill = { amount: 0, currency: 'USD' }
  assert.equal(evaluate().usage.cost_per_confirmed, 0)
})

test('multi-object review is explicit and independent of other edits', () => {
  const { review, evaluate } = fixture()
  const [a, b, c] = review.cases
  const results = () => evaluate().cases.multi_object
  assert.equal(results().unreviewed, 3)
  a.multi_object = 'correct'
  b.multi_object = 'incorrect'
  assert.equal(results().correct_rate, null)
  c.multi_object = 'unknown'
  assert.equal(results().correct_rate, null)
  c.multi_object = 'not_applicable'
  assert.deepEqual(results(), { correct: 1, incorrect: 1, unknown: 0, not_applicable: 1, unreviewed: 0, correct_rate: 0.5 })
  b.multi_object = 'correct'
  assert.equal(results().correct, 2)
  assert.equal(evaluate().cases.execution.edited, 1)
  a.multi_object = b.multi_object = 'not_applicable'
  assert.equal(results().correct_rate, null)
  for (const value of ['incorrect', 'toString', null, true, ['correct']]) {
    a.multi_object = value
    assert.throws(evaluate, /多对象/)
  }
})

test('comparison pools reviewed cases across runs, without filling gaps in old scores', () => {
  function group(rules) {
    return [0, 1, 2].map(i => {
      const { template, review, evaluate } = fixture()
      template.run_id = review.run_id = rules + i
      review.configuration.rules = rules
      review.cases[0].multi_object = i ? 'correct' : 'not_applicable'
      review.cases[1].multi_object = i === 2 ? 'incorrect' : 'not_applicable'
      review.cases[2].multi_object = 'not_applicable'
      return evaluate()
    })
  }
  const before = group('v1'), after = group('v2')
  assert.equal(compare(before, after).after.multi_object.correct_rate, 2 / 3)
  delete before[1].cases.multi_object
  assert.equal(compare(before, after).before.multi_object, null)
  assert.equal(compare(before, after).after.multi_object.incorrect, 1)
})

test('original recovery coverage excludes edited steps and counts each branch once per run', () => {
  function trial(run, original) {
    const { template, sample, review, evaluate } = fixture()
    template.run_id = review.run_id = run
    sample.branches = ['normal', 'restore']
    review.cases[0].branches = original ? ['normal', 'restore'] : ['normal']
    review.cases[1].branches = ['restore']
    return evaluate()
  }
  const a = [trial('a1', true), trial('a2', false), trial('a3', false)]
  const b = [trial('b1', true), trial('b2', true), trial('b3', true)]
  for (const run of b) run.configuration.rules = 'v2'
  assert.equal(a[1].cases.branch_rate, 1)
  assert.equal(a[1].cases.as_is_branch_rate, 0.5)
  assert.deepEqual(a[1].cases.as_is_missing, ['restore'])
  assert.deepEqual(a[0].cases.edited_only, [])
  assert.deepEqual(a[1].cases.edited_only, ['restore'])
  const { before, after } = compare(a, b)
  assert.deepEqual(before.edited_only_rounds, { normal: 0, restore: 2 })
  assert.deepEqual(after.edited_only_rounds, { normal: 0, restore: 0 })
  // A prior score with original and combined coverage remains comparable.
  delete a[1].cases.edited_only
  assert.deepEqual(compare(a, b).before.edited_only_rounds, before.edited_only_rounds)
  assert.deepEqual(before.as_is_branch_rounds, { normal: 3, restore: 1 })
  assert.deepEqual(after.as_is_branch_rounds, { normal: 3, restore: 3 })
  assert.equal(after.as_is_branch_rate, 1)

  // Older scores did not distinguish originally executable cases.
  delete a[0].cases.as_is_covered
  delete a[0].cases.as_is_branch_rate
  assert.equal(compare(a, b).before.edited_only_rounds, null)
  assert.equal(compare(a, b).before.as_is_branch_rounds, null)
  assert.equal(compare(a, b).before.as_is_branch_rate, null)
})

test('multiple edits count once and an uncovered branch stays missing', () => {
  const { review, evaluate } = fixture()
  review.cases[0].execution = 'edited'
  const { cases } = evaluate()
  assert.deepEqual(cases.edited_only, ['one'])
  assert.deepEqual(cases.missing, ['two'])
})

test('cleanup alone is not a reviewed recovery hit and a zero denominator stays unknown', () => {
  const { evaluate, sample, review } = fixture()
  sample.branches = ['recover']
  review.cases[0].branches = []
  review.cases[0].reason = 'reset in cleanup only'
  review.cases[1].branches = []
  assert.deepEqual(evaluate().cases.as_is_missing, ['recover'])
  assert.deepEqual(evaluate().cases.edited_only, [])
  assert.equal(evaluate().cases.as_is_branch_rate, 0)
  sample.branches = []
  assert.equal(evaluate().cases.as_is_branch_rate, null)
})

test('pending assessments do not turn into confirmed misses or zero cost', () => {
  const { evaluate, review } = fixture()
  review.risks[2].verdict = 'unreviewed'
  review.cases[2].execution = 'unreviewed'
  const result = evaluate()
  assert.equal(result.risks.recall, null)
  assert.equal(result.risks.missed, null)
  assert.equal(result.cases.missing, null)
  assert.equal(result.cases.branch_rate, null)
  assert.equal(result.cases.as_is_branch_rate, null)
  assert.equal(result.cases.as_is_missing, null)
  assert.equal(result.cases.edited_only, null)
  assert.equal(result.usage.cost_per_confirmed, null)
})

test('rejects invalid assignments, stale reviews and out-of-scope or repeated records', () => {
  for (const mutate of [
    ({ review }) => { review.risks[0].issue_id = 'typo' },
    ({ review }) => { review.cases[0].branches = ['unknown'] },
    ({ review }) => { review.cases[2].branches = ['one'] },
    ({ review }) => { review.risks[0].id = 'b' },
    ({ review }) => { review.cases[0].id = 'other' },
    ({ review }) => { review.usage.bill.amount = -1 },
    ({ review }) => { review.usage.model_calls = '2' },
    ({ review }) => { review.records_sha256 = 'wrong' },
    ({ review }) => { review.run_id = 'other-run' },
    ({ sample }) => { sample.source_sha256 = 'stale' },
    ({ sample }) => { sample.branches.push('one') },
    ({ sample }) => { sample.issues.push('cancel') },
  ]) {
    const f = fixture()
    mutate(f)
    assert.throws(f.evaluate)
  }
})

test('comparison isolates one factor across repeated independent trials and reports stable branch changes', () => {
  function group(model, branch) {
    return [1, 2, 3].map(i => {
      const { template, review, evaluate } = fixture()
      review.run_id = template.run_id = model + '-' + i
      review.configuration.model = model
      review.cases[0].branches = review.cases[1].branches = [branch]
      return evaluate()
    })
  }
  const a = group('baseline', 'one'), b = group('candidate', 'two')
  const comparison = compare(a, b)
  assert.deepEqual(comparison.gained, ['two'])
  assert.deepEqual(comparison.lost, ['one'])
  assert.equal(comparison.factor, 'model')
  assert.equal(comparison.after.cost_per_confirmed, 5)
  assert.throws(() => compare(a.slice(1), b.slice(1)))
  assert.throws(() => compare(a, a))
  for (const change of [
    s => { s.sample_sha256 = 'different' }, s => { s.task_sha256 = 'other' },
    s => { s.configuration.rules = 'v2' }, s => { s.usage.bill.currency = 'EUR' },
    s => { s.risks.unreviewed = 1 }, s => { s.reviewer = 'human' },
  ]) {
    const c = structuredClone(b)
    change(c[0])
    assert.throws(() => compare(a, c))
  }
  b[0].usage.bill = null
  b[0].usage.cost_per_confirmed = null
  assert.equal(compare(a, b).after.amount, null)
})

test('prepare fingerprints actual saved inputs and records without exporting authored content', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-evaluation-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { run, resultPath } = await writeArchitectureRun(root)
  const source = path.join(run, 'inputs', 'source', 'repo')
  await mkdir(source, { recursive: true })
  const file = path.join(source, 'tls.c')
  await writeFile(file, 'int private_fixture(void) { return 1; }')
  const template = await prepare(run)
  assert.deepEqual(template.cases.map(item => item.id), ['tls/c1', 'tls/c2'])
  assert.deepEqual(template.cases.map(item => item.multi_object), ['unreviewed', 'unreviewed'])
  assert.doesNotMatch(JSON.stringify(template), /private_fixture|TLS session|Connect|Reject|pangea-evaluation-/)
  assert.equal(template.usage.bill, null)
  assert.deepEqual(template, await prepare(run))
  await writeFile(file, 'int private_fixture(void) { return 2; }')
  assert.notEqual((await prepare(run)).source_sha256, template.source_sha256)
  const result = JSON.parse(await readFile(resultPath, 'utf8'))
  result.records.find(item => item.record_id === 'c1').body.title = 'changed'
  await writeFile(resultPath, JSON.stringify(result))
  assert.notEqual((await prepare(run)).records_sha256, template.records_sha256)
  await rm(path.join(run, 'report-complete.json'))
  await assert.rejects(prepare(run))
})
