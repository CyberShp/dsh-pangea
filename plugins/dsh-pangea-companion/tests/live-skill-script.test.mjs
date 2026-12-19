import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { expandSkillScript } from '../src/live-skill-script.js'

const source = `def build(params):
    if not isinstance(params.get('ids'), list):
        raise ValueError('missing ids')
    return [f"diagnose plane:test itest read id~{i}" for i in params['ids']]`

test('command builder accepts JSON and rejects invalid input or commands before dispatch', async () => {
  const expand = ids => expandSkillScript(source, { ids })
  assert.deepEqual(await expand(['B', 'A']), ['diagnose plane:test itest read id~B', 'diagnose plane:test itest read id~A'])
  assert.deepEqual(await expandSkillScript('def build(p): return ["/bin/demo-cli --ref dev:7/2 --list"]', {}), ['/bin/demo-cli --ref dev:7/2 --list'])
  await assert.rejects(expand(null), /missing ids/)
  for (const ids of [[], ['A', 'B\nextra'], ['A;other'], ['x && y'], ['x||y'], ['A\rB'], ['X\n'], ['$(echo)'], ['A>B']]) await assert.rejects(expand(ids), /single-line/)
  await assert.rejects(expandSkillScript('import os\n' + source, {}), /imports/)
  await assert.rejects(expandSkillScript('def build(p): return p.__class__', {}), /private/)
  await assert.rejects(expandSkillScript('def build(p): return open("unused")', {}), /not defined/)
})

test('exec --script uses only the named snapshot and keeps the original batch failure receipts', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-script-'))
  const received = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    received.push([req.url, JSON.parse(raw)])
    const n = received.length
    res.end(JSON.stringify({ command_id: 'c' + n, success: n !== 2, exit_code: n === 2 ? 4 : 0 }))
  })
  t.after(async () => { server.close(); await rm(root, { recursive: true, force: true }) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const config = path.join(root, 'gateway.json')
  await writeFile(config, JSON.stringify({
    url: 'http://127.0.0.1:' + server.address().port, token: 'test', skill_script: { name: 'read.py', source },
  }))
  const run = (name, ...extra) => promisify(execFile)(process.execPath, [
    path.resolve(import.meta.dirname, '../src/live-verification-cli.mjs'), 'exec', '--target', 'array',
    '--config', config, '--script', name, '--params', '{"ids":["A","B","C"]}', ...extra,
  ])
  await assert.rejects(run('../read.py'), /not available/)
  await assert.rejects(run('read.py', '--cmd', 'other'), /without --cmd/)
  await assert.rejects(run('read.py', '--cmd-file', 'other'), /without --cmd/)
  assert.equal(received.length, 0)
  await assert.rejects(run('read.py'), error => {
    assert.equal(error.code, 1)
    assert.deepEqual(JSON.parse(error.stdout).map(r => r.command_id), ['c1', 'c2'])
    return true
  })
  assert.deepEqual(received, ['A', 'B'].map(id => ['/exec', { target: 'array', command: 'diagnose plane:test itest read id~' + id }]))
})
