import assert from 'node:assert/strict'
import test from 'node:test'
import { inferLegacyPoints } from '../src/fault-injection-legacy-infer.js'
import { pointOwnership, selectPointEdits } from '../src/fault-injection-points.js'

const file = { repo_id: 'store', path: 'target.c' }
const point = (id, extra) => ({ ...file, id, ...extra })
const edit = (before, after, extra) => ({ ...file, before, after, ...extra })
const helper = 'static int match(int x) { return x > 0; }'
const addHelper = edit('#include <stdio.h>', '#include <stdio.h>\n' + helper)
const points = [point('FI_R'), point('FI_W')]
const read = edit('int load(int x) {\n  use(x);', 'int load(int x) {\n  if (match(x)) log("FI_R");')
const write = edit('int save(int x) {\n  use(x);', 'int save(int x) {\n  if (match(x)) log("FI_W");')
function requireSuccess(result) {
  const snapshot = structuredClone(result)
  const inferred = inferLegacyPoints(result)
  assert.deepEqual(result, snapshot)
  assert.ok(inferred.edits, inferred.reason)
  assert.deepEqual(inferLegacyPoints(result), inferred)
  const ownership = pointOwnership({ ...result, edits: inferred.edits })
  assert.equal(ownership.supported, true)
  return { ...inferred, ownership, result }
}
function refuse(result) {
  const snapshot = structuredClone(result)
  const inferred = inferLegacyPoints(result)
  assert.deepEqual(result, snapshot)
  assert.equal(inferred.edits, null)
  assert.ok(inferred.reason)
  assert.deepEqual(inferred.evidence, [])
}

test('a historical single point keeps its auxiliary files and original metadata', () => {
  const task = requireSuccess({ points: [point('a')], edits: [edit(null, 'int f(){}'), edit('x', 'y', { path: 'build', line: 2 })] })
  assert.deepEqual(task.edits, task.result.edits.map(e => ({ ...e, point_ids: ['a'] })))
  assert.equal(task.evidence[0].shared, false)
})

test('file identity includes the repository and does not depend on list order', () => {
  const lib = { repo_id: 'lib' }, header = { path: 'other.c' }
  const task = requireSuccess({ points: [point('a'), point('b', lib), point('c', header)],
    edits: [edit('one', '1', header), edit('two', '2', lib), edit('three', '3')] })
  assert.deepEqual(task.ownership.owners, [['c'], ['b'], ['a']])
})

test('truncated C anchors keep a static helper only for actual callers, not strings or comments', () => {
  const third = edit('use(3);', 'log("FI_X match(3)"); /* match(3) */')
  const task = requireSuccess({ points: [...points, point('FI_X')], edits: [write, addHelper, third, read] })
  assert.deepEqual(task.ownership.owners, [['FI_W'], ['FI_R', 'FI_W'], ['FI_X'], ['FI_R']])
  assert.deepEqual(task.evidence.map(p => p.shared), [true, true, false])
  assert.deepEqual(selectPointEdits(task, ['FI_X']).edits, [task.edits[2]])
  assert.deepEqual(selectPointEdits(task, ['FI_W']).edits, task.edits.slice(0, 2))
  assert.deepEqual(selectPointEdits(task, []).edits, [])
})

test('split a whole-file replacement by exact definitions and replay every subset byte for byte', () => {
  const header = '#include <stdio.h>\r\n'
  const shared = helper + '\r\n'
  const base1 = 'int next(void) { return 1; }\r\n'
  const base2 = 'int next_long(void) { return 2; }\r\n'
  const one = 'int next(void) { log("}"); if (match(1)) { return -1; } return 1; }\r\n'
  const two = 'int next_long(void) { /* } */ return match(2) ? -2 : 2; }\r\n'
  const middle = 'int personal_flag = 73;\r\n'
  const before = header + base1 + middle + base2
  const after = header + shared + one + middle + two
  const task = requireSuccess({ points: [point('b', { symbol: 'next_long' }), point('a', { symbol: 'next' })],
    edits: [edit(before, after)] })
  assert.equal(task.edits.length, 3)
  for (const ids of [[], ['a'], ['b'], ['a', 'b']]) {
    const selected = selectPointEdits(task, ids)
    let content = before
    for (const part of selected.edits) {
      assert.equal(content.split(part.before).length, 2)
      content = content.replace(part.before, () => part.after)
    }
    assert.equal(content, header + (ids.length ? shared : '') + (ids.includes('a') ? one : base1)
      + middle + (ids.includes('b') ? two : base2))
  }
})

test('use exact declared markers for two edits in the same function', () => {
  const points = [point('a', { symbol: 'act', observe: 'grep [FI_HIT:READ]' }), point('b', { symbol: 'act', enable: 'export FI_WRITE=1' })]
  const edits = [edit('use(2);', 'if (getenv("FI_WRITE")) return -2;'), edit('use(1);', 'log("[FI_HIT:READ]");')]
  assert.deepEqual(requireSuccess({ points, edits }).ownership.owners, [['b'], ['a']])
})

test('refuse guesses from order, partial tokens, comments, pre-existing markers and contradictory evidence', () => {
  for (const other of [
    edit('a;', 'b;'), edit('a;', 'log("FI_R_MORE");'), edit('a;', 'return 1; /* FI_R */'),
    edit('log("FI_R");', 'log("FI_R"); return 1;'), edit('a;', 'log("FI_R"); log("FI_W");'),
  ]) refuse({ points, edits: [other, write] })
  refuse({ points: [point('FI_R', { symbol: 'save' }), point('FI_W', { symbol: 'load' })], edits: [read, write] })
  refuse({ points, edits: [read, write, edit(null, 'abc', { path: 'CMakeLists.txt' })] })
  refuse({ points, edits: [read, { ...write, point_ids: ['FI_W'] }] })
  refuse({ points, edits: [read] })
  refuse({ points: [point('FI_R'), point('FI_R')], edits: [read] })
  refuse({ points: [point('FI_R', { depends_on: ['missing'] }), points[1]], edits: [read, write] })
})

test('never share mixed business edits, ambiguous helper bodies, uncalled helpers or function pointers', () => {
  for (const added of [
    helper + '\nint user = 2;', 'int user;\n' + helper, helper.replace('static ', ''), helper.replace('match', 'unused'),
    helper.replace('x > 0', 'getenv("FI_R")'), helper + '\nstatic int wrapper(int n) { return match(n); }',
  ]) refuse({ points, edits: [edit('int user;', 'int user;\n' + added), read, write] })
  refuse({ points, edits: [addHelper, read, edit('a;', 'callback = match; log("FI_W");')] })
})

test('confirm marker provenance from a variable assignment or an observation, not an arbitrary action word', () => {
  const points = [point('r', { enable: 'export IO_READ_FAIL=1' }), point('w', { observe: '检查日志 WRITE_FAIL' })]
  const edits = [edit('use(1);', 'if (getenv("IO_READ_FAIL")) return 1;'), edit('use(2);', 'log("WRITE_FAIL");')]
  refuse({ points, edits })
  assert.deepEqual(requireSuccess({ points, edits, delivery: { marker_strings: ['WRITE_FAIL'] } }).ownership.owners, [['r'], ['w']])
  refuse({ points: [point('FI_R'), point('FI_W', { path: 'second.c' })], edits: [write, { ...read, path: 'second.c' }] })
})

test('reject chained replacements, repeated markers and partial identifiers', () => {
  refuse({ points, edits: [read, edit(read.after, 'log("FI_W");')] })
  refuse({ points, edits: [read, write, edit('call();', 'log("FI_R");')] })
  for (const token of ['2FI_R', 'FI_R-ANOTHER', 'FI_R.more', 'READ_FI_R'])
    refuse({ points, edits: [edit('call();', 'log("' + token + '");'), write] })
})

test('ordinary names are not markers unless declared and inserted as exact string literals', () => {
  const points = [point('read'), point('write')]
  const delivery = { marker_strings: ['read', 'write'] }
  const edits = [edit('a();', 'log("read");'), edit('b();', 'log("write");')]
  refuse({ points, edits })
  refuse({ points, delivery, edits: [edit('a();', 'read();'), edits[1]] })
  assert.deepEqual(requireSuccess({ points, delivery, edits }).ownership.owners, [['read'], ['write']])
})

test('preserve a complete original anchor when only a helper was inserted before the function', () => {
  const anchor = 'int run(void) {'
  const addition = edit(anchor, helper + '\n' + anchor)
  const task = requireSuccess({ points, edits: [addition, read, write] })
  assert.deepEqual(task.edits[0], { ...addition, point_ids: ['FI_R', 'FI_W'] })
  refuse({ points, edits: [addHelper, { ...read, after: read.after.replace('match(', 'obj.match(') }, write] })
})

test('two distinct markers cannot separate a newly defined variable, macro, type or callback from its user', () => {
  const points = [point('FI_R', { symbol: 'act' }), point('FI_W', { symbol: 'act' })]
  for (const [definition, condition] of [
    ['const char *v = getenv("FI_R"); if (v) return -1;', '!v'],
    ['int needed; if (getenv("FI_R")) return -1;', 'needed'],
    ['int counter, limit; if (getenv("FI_R")) return -1;', 'limit'],
    ['#define FLAG(x) ((x) != 0)\nif (FLAG(getenv("FI_R"))) return -1;', 'FLAG(code)'],
    ['typedef int status_t; if (getenv("FI_R")) return -1;', '(status_t) code'],
    ['typedef struct { int x; } Info; if (getenv("FI_R")) return -1;', 'sizeof(Info)'],
    ['typedef int (*callback)(int); if (getenv("FI_R")) return -1;', 'sizeof(callback)'],
    ['enum { SUCCESS = 0, ERROR_CODE }; if (getenv("FI_R")) return -1;', 'code == ERROR_CODE'],
    ['code = getenv("FI_R") != 0;', '!code'],
  ]) {
    const a = edit('enter();', definition)
    const b = edit('leave();', 'if (' + condition + ' && getenv("FI_W")) return -2;')
    for (const edits of [[a, b], [b, a]]) {
      const result = inferLegacyPoints({ points, edits })
      assert.equal(result.edits, null, definition)
      assert.match(result.reason, /引用/, definition)
    }
  }
})

test('cross-file declarations and shared helpers may not depend on a single point', () => {
  const header = { path: 'types.h' }
  const points = [point('FI_R', header), point('FI_W')]
  refuse({ points, edits: [
    edit('typedef int old_t;', 'typedef int extra_t;', header), edit('check();', 'check((extra_t) value);'),
  ] })
  refuse({ points: points.map(p => ({ ...p, ...file })), edits: [
    edit('int a;', 'int a;\nstatic int match(int x) { return x == shared_code; }'),
    edit('start();', 'int shared_code = match(1); log("FI_R");'), write,
  ] })
})

test('ignore variable names in comments and literals when finding cross-point references', () => {
  const edits = [edit('enter();', 'const char *v = getenv("FI_R"); if (v) return -1;'),
    edit('leave();', 'if (getenv("FI_W")) log("v"); /* v */')]
  assert.deepEqual(requireSuccess({ points, edits }).ownership.owners, [['FI_R'], ['FI_W']])
})
