import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { buildArrayCommand } from '../src/live-array-command.js'
import { arrayBlockReason } from '../src/live-array-state.js'

test('only an explicit environment or attached process failure stops the task', () => {
  const row = { target: 'array', command: buildArrayCommand('inspect fixture', { route: 'nas' }), exit_code: 0 }
  assert.match(arrayBlockReason({ ...row, stdout: 'Error: process 12 is not running\n' }), /进程未运行/)
  assert.match(arrayBlockReason({ ...row, stderr: 'diagsh: 进程未拉起' }), /进程未运行/)
  assert.match(arrayBlockReason({ ...row, command: 'anytest inspect fixture', stdout: '环境未开工' }), /环境未开工/)
  for (const stdout of ['process 21 is not running', 'object not found', 'invalid subcommand', 'log: 进程未拉起', 'service not ready']) {
    assert.equal(arrayBlockReason({ ...row, stdout }), '')
  }
  assert.equal(arrayBlockReason({ ...row, target: 'host', stderr: '环境未开工' }), '')
  assert.equal(arrayBlockReason({ ...row, command: 'cat fixture.log', stdout: '环境未开工' }), '')
})

test('array routes use the provided subcommand and a module code, without probing or opening a terminal', () => {
  assert.equal(buildArrayCommand('inspect fixture', { route: 'pgd' }), 'anytest inspect fixture')
  for (const route of ['nas', 'ntt', 'xnet', 'nof']) {
    assert.equal(buildArrayCommand('inspect fixture', { route }), "diagsh '--attach=*12' --cmd='inspect fixture'")
  }
  assert.equal(buildArrayCommand('inspect fixture', { route: 'fru' }), "diagsh '--attach=*21' --cmd='inspect fixture'")
  assert.equal(buildArrayCommand('inspect fixture', { route: 'process', process_id: 58 }), "diagsh '--attach=*58' --cmd='inspect fixture'")
})

test('array invocation rejects incomplete, conflicting or already wrapped commands', () => {
  for (const route of ['unknown', 'toString', 'process']) {
    assert.throws(() => buildArrayCommand('inspect fixture', { route }))
  }
  for (const process_id of [0, -1, 4.2, '12', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => buildArrayCommand('inspect fixture', { route: 'process', process_id }))
  }
  assert.throws(() => buildArrayCommand('inspect fixture', { route: 'fru', process_id: 12 }))
  for (const command of [undefined, '', ' ', 'one\ntwo', 'one\r', 'one\0two', 'anytest sample', 'pgd', '/bin/diagsh sample', 'diagnose_usr']) {
    for (const route of ['pgd', 'ntt']) assert.throws(() => buildArrayCommand(command, { route }))
  }
  for (const command of ['""', 'inspect "x', "inspect 'x", 'inspect x\\', '"anytest" sample']) {
    assert.throws(() => buildArrayCommand(command, { route: 'pgd' }))
  }
})

test('POSIX shell receives literal arguments and no expansion, including spaces, quotes and wildcards',
  { skip: process.platform === 'win32' }, () => {
    // set -- captures argv. No array tool is installed or launched in this test.
    const argv = (line, options) => execFileSync('/bin/sh', ['-c',
      'set -- ' + buildArrayCommand(line, options) + '\nprintf "%s\\n" "$@"',
    ], { encoding: 'utf8' }).slice(0, -1).split('\n')
    const subcommand = `inspect "a b" 'c d' "O'Brien" "" * $HOME $(printf) name=sample\\ id`
    assert.deepEqual(argv(subcommand, { route: 'pgd' }), ['anytest', 'inspect', 'a b', 'c d', "O\'Brien", '', '*', '$HOME', '$(printf)', 'name=sample id'])
    assert.deepEqual(argv(subcommand, { route: 'xnet' }), ['diagsh', '--attach=*12', '--cmd=' + subcommand])
    assert.deepEqual(argv(subcommand, { route: 'process', attach: 'PROC_101' }), ['diagsh', '--attach=PROC_101', '--cmd=' + subcommand])
  })

test('process route supports named attach mutually exclusive with process_id and rejects invalid values', () => {
  assert.equal(
    buildArrayCommand('inspect fixture', { route: 'process', attach: 'PROC_101' }),
    "diagsh '--attach=PROC_101' --cmd='inspect fixture'",
  )
  const maxAttach = 'A' + 'x'.repeat(63)
  assert.equal(
    buildArrayCommand('inspect fixture', { route: 'process', attach: maxAttach }),
    `diagsh '--attach=${maxAttach}' --cmd='inspect fixture'`,
  )
  assert.equal(
    buildArrayCommand('inspect fixture', { route: 'process', attach: 'svc.node-1_0' }),
    "diagsh '--attach=svc.node-1_0' --cmd='inspect fixture'",
  )
  // Mutually exclusive with process_id
  assert.throws(() => buildArrayCommand('inspect fixture', { route: 'process', process_id: 58, attach: 'PROC_101' }), /同时指定/)
  // Rejected on non-process routes
  for (const route of ['pgd', 'nas', 'fru']) {
    assert.throws(() => buildArrayCommand('inspect fixture', { route, attach: 'PROC_101' }), /仅 process 路由/)
  }
  // Invalid attach strings
  for (const attach of ['', ' ', '123_PROC', '*12', 'PROC 1', 'PROC;id', "PROC'1", 'A' + 'x'.repeat(64), 123]) {
    assert.throws(() => buildArrayCommand('inspect fixture', { route: 'process', attach }))
  }
})

