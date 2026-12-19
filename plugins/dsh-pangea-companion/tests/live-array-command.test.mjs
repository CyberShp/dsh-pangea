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
    const argv = (line, route) => execFileSync('/bin/sh', ['-c',
      'set -- ' + buildArrayCommand(line, { route }) + '\nprintf "%s\\n" "$@"',
    ], { encoding: 'utf8' }).slice(0, -1).split('\n')
    const subcommand = `inspect "a b" 'c d' "O'Brien" "" * $HOME $(printf) name=sample\\ id`
    assert.deepEqual(argv(subcommand, 'pgd'), ['anytest', 'inspect', 'a b', 'c d', "O\'Brien", '', '*', '$HOME', '$(printf)', 'name=sample id'])
    assert.deepEqual(argv(subcommand, 'xnet'), ['diagsh', '--attach=*12', '--cmd=' + subcommand])
  })
