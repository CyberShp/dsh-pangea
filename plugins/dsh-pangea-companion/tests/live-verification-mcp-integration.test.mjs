import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import ssh2 from 'ssh2'

import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { createLiveVerificationRunner, LiveVerificationService } from '../src/live-verification.js'

// Stand in for the ACP client only. Launch the server exactly as the worker requested.
async function runTools({ pangeaVerificationMcp: server, prompt, scratchDirectory, signal }) {
  assert.equal(server.name, 'liveverify')
  assert.match(prompt[0].text, /liveverify/)
  assert.doesNotMatch(JSON.stringify({ server, prompt }), /fixture-pass/)
  assert.deepEqual(server.args.slice(1), ['--config', path.join(scratchDirectory, '.gateway.json')])
  const help = await readFile(path.join(scratchDirectory, 'gateway-cli.txt'), 'utf8')
  assert.match(help, /register-cleanup .* --items /)
  assert.match(help, /submit-result .* --stdin/)
  assert.doesNotMatch(help, /fixture-pass/)
  return withPeer({ server, scratchDirectory, signal }, async ({ call, tools }) => {
    for (const name of ['exec', 'array_command', 'register_cleanup', 'submit_result']) assert.ok(tools.some(t => t.name === name))
    await call('array_command', { route: 'pgd', commands: ['inspect fixture', 'pgd'] }, true)
    const cleanup = { target: 'array', route: 'xnet', command: 'finish fixture', description: 'finish' }
    for (const invalid of [{ target: 'host' }, { kind: 'noop' }, { route: 'process' }, { process_id: 21 }]) {
      await call('register_cleanup', { items: [cleanup, { ...cleanup, ...invalid }] }, true)
    }
    const baseline = await call('array_command', { case_key: 'C-1', step: 1, route: 'pgd', commands: ['inspect fixture'] })
    await call('register_cleanup', { items: [cleanup] })
    const batch = await call('exec', { target: 'array', commands: ['echo first', 'echo second'] })
    const rows = [baseline, ...batch]
    assert.deepEqual(rows.map(row => row.stdout.trim()), ['baseline', 'first', 'second'])
    const progress = JSON.parse(await readFile(path.join(scratchDirectory, 'case-progress.json'), 'utf8'))
    assert.deepEqual(progress, { target_key: 'C-1', step_index: 1 })
    const result = { items: [{
      target_key: 'C-1', business_outcome: 'met', observed_behavior: 'Both observations completed',
      steps: [{ step_index: 1, observation: 'baseline, first, second', evidence_command_ids: rows.map(row => row.command_id) }],
    }] }
    assert.equal((await call('submit_result', { result })).ok, true)
    result.items[0].steps[0].evidence_command_ids = ['nonexistent']
    await call('submit_result', { result }, true)
    return { stopReason: 'completed', output: [] }
  })
}

async function withPeer({ server, scratchDirectory, signal }, exercise) {
  const child = spawn(server.command, server.args, {
    cwd: scratchDirectory, signal, timeout: 15_000, stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, ...Object.fromEntries(server.env.map(({ name, value }) => [name, value])) },
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  const send = packet => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...packet }) + '\n')
  async function request(method, params = {}) {
    send({ id: ++id, method, params })
    const line = await lines.next()
    assert.equal(line.done, false, 'MCP closed before ' + method)
    const response = JSON.parse(line.value)
    assert.equal(response.id, id)
    assert.equal(response.error, undefined)
    return response.result
  }
  async function call(name, args, expectError = false) {
    const result = await request('tools/call', { name, arguments: args })
    assert.equal(result.isError, expectError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  try {
    await request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'loopback', version: '1' },
    })
    send({ method: 'notifications/initialized' })
    const { tools } = await request('tools/list')
    return await exercise({ call, send, tools })
  } finally {
    child.stdin.end()
    assert.deepEqual(await closed, [0, null])
  }
}

test('one SSH login covers preflight, MCP batch with distinct receipts and host cleanup', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'live MCP 空格 '))
  const previous = process.env.PANGEA_LOCAL_SKILLS_ROOT
  process.env.PANGEA_LOCAL_SKILLS_ROOT = path.join(dataRoot, 'skills')
  t.after(async () => {
    if (previous === undefined) delete process.env.PANGEA_LOCAL_SKILLS_ROOT
    else process.env.PANGEA_LOCAL_SKILLS_ROOT = previous
    await rm(dataRoot, { recursive: true, force: true })
  })
  await mkdir(path.join(dataRoot, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(dataRoot, '.agents', 'pangea', 'dsh.md'), '# fixture\n')
  const commands = [], auth = []
  let connections = 0
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const server = new ssh2.Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
    connections++
    client.on('authentication', ctx => {
      if (ctx.method !== 'none') auth.push(ctx.method)
      if (ctx.method === 'password' && ctx.password === 'fixture-pass') ctx.accept()
      else ctx.reject()
    })
    client.on('ready', () => client.on('session', accept => accept().on('exec', (open, _, { command }) => {
      const stream = open()
      const probe = command.includes('PANGEA_PREFLIGHT_OK')
      commands.push(probe ? 'preflight' : command)
      const reply = command === 'anytest inspect fixture' ? 'baseline' : command.slice(5)
      stream.write((probe ? 'PANGEA_PREFLIGHT_OK' : reply) + '\n')
      stream.exit(0)
      stream.end()
    })))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const env = { id: 'fixture', name: 'loopback', array: {
    ip: '127.0.0.1', port: server.address().port, username: 'tester', auth_kind: 'password',
  } }
  const environments = {
    get: async () => env, getResolved: async () => ({ ...env, array: { ...env.array, password: 'fixture-pass' } }),
  }
  const ssh = new PangeaSshRuntime(environments)
  const runWorker = createLiveVerificationRunner({
    agents: { get: () => ({ id: 'parent' }) },
    subagents: { start: async (_, request) => ({ id: 'worker', result: await runTools(request) }) },
  }, { resolveModel: async () => 'fixture', createSession: async () => 'parent' })
  const service = new LiveVerificationService({ environments, ssh, runWorker })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => server.close(resolve))
  })
  const task = await service.start({
    dataRoot, cwd: dataRoot, mode: 'case', environment_id: env.id, provider_id: 'pangea-opencode',
    targets: [{ target_key: 'C-1', steps: [{ action: 'Read both observations' }] }],
  })
  await Promise.all([...service.active.values()].map(item => item.done))
  const { task: done, transcript } = await service.get(dataRoot, task.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(connections, 1)
  assert.deepEqual(auth, ['password'])
  assert.deepEqual(commands, ['preflight', 'anytest inspect fixture', 'echo first', 'echo second', "diagsh '--attach=*12' --cmd='finish fixture'"])
  assert.equal(done.gateway_calls_used, 3)
  assert.deepEqual(transcript.map(row => row.phase), ['preflight', 'worker', 'worker', 'worker', 'cleanup'])
  assert.equal(new Set(transcript.map(row => row.command_id)).size, 5)
  assert.deepEqual(done.case_results[0].evidence_command_ids, transcript.slice(1, -1).map(row => row.command_id))
  assert.equal(done.cleanup.status, 'ok')
  assert.equal(done.cleanup.steps[0].command_id, transcript.at(-1).command_id)
})

test('stdio validates batches, preserves failure receipts and drains accepted work on cancellation', { timeout: 15000 }, async t => {
  const scratchDirectory = await mkdtemp(path.join(tmpdir(), 'verify-stdio-'))
  const configPath = path.join(scratchDirectory, '.gateway.json')
  const sent = []
  const started = Promise.withResolvers()
  const gateway = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer test')
    let raw = ''
    for await (const chunk of req) raw += chunk
    const { command } = JSON.parse(raw)
    sent.push(command || req.url)
    if (command === 'echo wait') {
      started.resolve()
      await new Promise(resolve => setTimeout(resolve, 100))
      sent.push('finished')
    }
    const command_id = 'id-' + sent.length
    if (req.url === '/bg-read') return res.end(JSON.stringify({ command_id, running: false, exit_code: 8 }))
    if (req.url === '/bg-stop') return res.end(JSON.stringify({ command_id, stopped: true, running: false, exit_code: 130 }))
    const success = command !== 'echo failed' && command !== "diagsh '--attach=*21' --cmd='failed'"
    res.end(JSON.stringify({ success, command_id, exit_code: success ? 0 : 4 }))
  })
  t.after(async () => {
    gateway.close()
    await rm(scratchDirectory, { recursive: true, force: true })
  })
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  const server = {
    command: process.execPath, env: [],
    args: [path.resolve(import.meta.dirname, '../src/live-verification-mcp.mjs'), '--config', configPath],
  }
  await writeFile(configPath, JSON.stringify({
    url: 'http://127.0.0.1:' + gateway.address().port, token: 'test',
    skill_script: { name: 'batch.py', source: 'def build(p): return ["echo " + v for v in p["values"]]' },
  }))
  await withPeer({ server, scratchDirectory }, async ({ call, send, tools }) => {
    assert.ok(!tools.some(tool => ['session_start', 'status', 'shutdown', 'array_command'].includes(tool.name)))
    await call('array_command', { route: 'pgd', commands: ['inspect fixture'] }, true)
    // This process must stay bound to the original host, even if the path changes.
    await writeFile(configPath, '{}')
    const target = 'array'
    await call('exec', { target, commands: ['one', ' '] }, true)
    await call('exec', { target, commands: ['one'], config: 'other' }, true)
    await call('exec', { target, script: 'other.py', params: {} }, true)
    await call('interactive', { target, exchanges: [{ send: 'one', expect: 'ok' }, { expect: '[' }] }, true)
    assert.deepEqual(sent, [])
    const rows = await call('exec', { target, script: 'batch.py', params: { values: ['one', 'failed', 'never'] } }, true)
    assert.deepEqual(rows.map(row => row.command_id), ['id-1', 'id-2'])
    assert.deepEqual(sent, ['echo one', 'echo failed'])
    await call('bg_read', { job_id: 'j' }, true)
    await call('bg_stop', { job_id: 'j' })
    send({ id: 'waiting', method: 'tools/call', params: { name: 'exec', arguments: { target, commands: ['echo wait', 'echo skipped'] } } })
    await started.promise
    send({ method: 'notifications/cancelled', params: { requestId: 'waiting' } })
    await call('exec', { target, commands: ['echo next'] })
    assert.deepEqual(sent, ['echo one', 'echo failed', '/bg-read', '/bg-stop', 'echo wait', 'finished', 'echo next'])
  })
  await writeFile(configPath, JSON.stringify({
    url: 'http://127.0.0.1:' + gateway.address().port, token: 'test', has_array: true,
  }))
  await withPeer({ server, scratchDirectory }, async ({ call }) => {
    const before = sent.length
    await call('array_command', { route: 'pgd', target: 'host', commands: ['inspect fixture'] }, true)
    await call('array_command', { route: 'process', commands: ['inspect fixture'] }, true)
    const rows = await call('array_command', { route: 'fru', commands: ['one', 'failed', 'never'] }, true)
    assert.deepEqual(rows.map(row => row.exit_code), [0, 4])
    assert.notEqual(rows[0].command_id, rows[1].command_id)
    assert.deepEqual(sent.slice(before), ["diagsh '--attach=*21' --cmd='one'", "diagsh '--attach=*21' --cmd='failed'"])
  })
})
