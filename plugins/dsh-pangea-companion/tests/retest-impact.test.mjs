import assert from 'node:assert/strict'
import test from 'node:test'
import { retestImpact } from '../src/retest-impact.js'
import { sourceFirstProjection } from '../src/source-first-projection.js'

const file = { repo_id: 'one', path: 'src/main.c', status: 'modified', before_sha256: 'a'.repeat(64), after_sha256: 'b'.repeat(64) }
const records = [
  { record_id: 'R', kind: 'risk', body: { title: '风险' }, evidence: ['one:src/main.c:44-56'], relates_to: ['T'] },
  { record_id: 'T', kind: 'test_case', body: { title: '检查' }, evidence: ['one:src\\main.c#L3-L7'] },
  { record_id: 'Q', kind: 'risk', body: { title: '其他' }, evidence: ['two:src/main.c:44', 'one:other/src/main.c:44'] },
]
const frozen = JSON.stringify({ reference_only: true, parent_run_id: 'parent', unit_id: 'u', records })
const current = sourceFirstProjection([{ stage: 'unit_analysis', task: { unit_id: 'u' }, records }])

test('retest links retain exact repo, path, reason and Run when projection IDs collide', () => {
  const result = retestImpact(current, 'parent', frozen, { changed_files: [file] })
  assert.deepEqual(result.warnings, [])
  const matches = result.files[0].matches
  for (const source of ['current', 'parent']) {
    const scoped = matches.filter(m => m.source === source)
    assert.deepEqual(scoped.map(m => [m.id, m.via]), [['u/R', ''], ['u/T', 'u/R'], ['u/T', '']])
    assert.equal(scoped[1].location, 'one:src/main.c:44-56')
  }
  const empty = sourceFirstProjection([])
  const child = retestImpact(empty, 'parent', frozen, { changed_files: [file] })
  assert.equal(child.files[0].matches.length, 3)
  assert.ok(child.files[0].matches.every(m => m.source === 'parent'))
  assert.equal(empty.test_cases.length, 0)
})

test('incomplete baseline, unreadable parent, unrelated files and absent links require manual review', () => {
  for (const text of [null, 'broken', frozen.replace('parent"', 'foreign"'), frozen.replace('true', 'false')]) {
    const result = retestImpact(current, 'parent', text, { changed_files: [
      { ...file, status: 'deleted' }, { ...file, status: 'baseline-missing' },
      { ...file, before_sha256: 'a' }, { ...file, path: 'main.c' }, { ...file, repo_id: 'two' },
      { ...file, status: 'unchanged', before_sha256: file.after_sha256 },
    ] })
    assert.ok(result.warnings.length)
    assert.equal(result.files.length, 5)
    assert.ok(result.files.every(row => row.review.length > 0))
    assert.ok(result.files.slice(0, 4).every(row => !row.matches.length))
    assert.match(result.files[4].review[0], /缺少关联用例/)
  }
})
