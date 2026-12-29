import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import ssh2 from 'ssh2'

import { createSshMcpGateway } from '../src/ssh-mcp.js'
import { EnvironmentStore } from '../src/execution/environment.js'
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
    await call('register_cleanup', { items: [
      cleanup,
      { target: 'array', route: 'process', process_id: 58, command: 'restore second', description: 'second' },
      { target: 'array', command: "diagsh '--attach=*12' --cmd='restore third'", description: 'third' },
      { target: 'array', route: 'fru', command: 'restore fourth', description: 'fourth' },
    ] })
    const processRow = await call('array_command', { route: 'process', process_id: 58, commands: ['inspect process'] })
    const batch = await call('exec', { target: 'array', commands: ['echo first', 'echo second'] })
    const rows = [baseline, processRow, ...batch]
    assert.deepEqual(rows.map(row => row.stdout.trim()), ['baseline', 'process', 'first', 'second'])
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
    env: { ...process.env, ...(Array.isArray(server.env) ? Object.fromEntries(server.env.map(({ name, value }) => [name, value])) : server.env) },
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

async function loopbackSsh(t) {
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
    client.on('ready', () => client.on('session', accept => accept().on('exec', (open, _, { command: wire }) => {
      const stream = open()
      // Model an array where the non-login shell cannot resolve its tools.
      const prefix = 'export PATH="${PATH:+$PATH:}/OSM/bin"\n'
      if (!wire.startsWith(prefix)) {
        stream.stderr.write('command not found\n')
        stream.exit(127)
        stream.end()
        return
      }
      const command = wire.slice(prefix.length)
      const probe = command.includes('PANGEA_PREFLIGHT_OK')
      commands.push(probe ? 'preflight' : command)
      const reply = command === 'anytest inspect fixture' ? 'baseline'
        : command === "diagsh '--attach=*58' --cmd='inspect process'" ? 'process' : command.slice(5)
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
  t.after(() => new Promise(resolve => server.close(resolve)))
  return { env, commands, auth, get connections() { return connections } }
}

test('one SSH login supplies PATH for preflight, MCP commands and four reverse cleanups with original receipts', async t => {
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
  const fixture = await loopbackSsh(t)
  const { env, commands, auth } = fixture
  const environments = {
    get: async () => env, getResolved: async () => ({ ...env, array: { ...env.array, password: 'fixture-pass' } }),
  }
  const ssh = new PangeaSshRuntime(environments)
  let afterResult
  const runWorker = createLiveVerificationRunner({
    agents: { get: () => ({ id: 'parent' }) },
    pangeaAcp: { start: async (_, request) => ({
      id: 'worker', result: await runTools(request),
      async dispose() {
        const { url, token } = JSON.parse(await readFile(request.pangeaVerificationMcp.args[2]))
        const res = await fetch(url + '/exec', { method: 'POST', headers: { authorization: 'Bearer ' + token },
          body: JSON.stringify({ target: 'array', command: 'echo late' }) })
        afterResult = { status: res.status, message: (await res.json()).error }
      },
    }) },
  }, { resolveModel: async () => 'fixture', createSession: async () => 'parent' })
  const service = new LiveVerificationService({ environments, ssh, runWorker })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
  })
  const task = await service.start({
    dataRoot, cwd: dataRoot, mode: 'case', environment_id: env.id, provider_id: 'pangea-opencode',
    targets: [{ target_key: 'C-1', steps: [{ action: 'Read both observations' }] }],
  })
  await Promise.all([...service.active.values()].map(item => item.done))
  const { task: done, transcript } = await service.get(dataRoot, task.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(fixture.connections, 1)
  assert.deepEqual(auth, ['password'])
  assert.deepEqual(commands, [
    'preflight', 'anytest inspect fixture', "diagsh '--attach=*58' --cmd='inspect process'", 'echo first', 'echo second',
    "diagsh '--attach=*21' --cmd='restore fourth'", "diagsh '--attach=*12' --cmd='restore third'",
    "diagsh '--attach=*58' --cmd='restore second'", "diagsh '--attach=*12' --cmd='finish fixture'",
  ])
  assert.equal(done.gateway_calls_used, 4)
  assert.deepEqual(transcript.slice(1).map(row => row.command), commands.slice(1))
  assert.deepEqual(transcript.map(row => row.phase), ['preflight', ...Array(4).fill('worker'), ...Array(4).fill('cleanup')])
  assert.equal(new Set(transcript.map(row => row.command_id)).size, 9)
  assert.deepEqual(done.case_results[0].evidence_command_ids, transcript.slice(1, -4).map(row => row.command_id))
  assert.equal(afterResult.status, 409)
  assert.match(afterResult.message, /会话正在释放/)
  const offsets = done.execution_metrics.offsets_ms
  assert.ok(offsets.first_request >= offsets.worker_start)
  assert.equal(offsets.first_receipt, Date.parse(transcript[1].at) - Date.parse(done.created_at))
  assert.ok(offsets.first_receipt >= offsets.first_request)
  assert.ok(offsets.finished >= offsets.worker_end)
  assert.equal(done.cleanup.status, 'ok')
  assert.deepEqual(done.cleanup.steps.map(step => step.exit_code), [0, 0, 0, 0])
  assert.deepEqual(done.cleanup.steps.map(step => step.command_id), transcript.slice(-4).map(row => row.command_id))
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

test('built-in SSH MCP uses the selected encrypted environment and shares verification locks, never verification tools', { timeout: 15000 }, async t => {
  const scratchDirectory = await mkdtemp(path.join(tmpdir(), 'SSH 环境 '))
  t.after(() => rm(scratchDirectory, { recursive: true, force: true }))
  const { env, commands } = await loopbackSsh(t)
  const store = new EnvironmentStore(path.join(scratchDirectory, 'env.json'), { platform: 'linux' })
  const saved = await store.save({ ...env, array: { ...env.array, password: 'fixture-pass', protected: { mgmt_nics: ['mgmt0'] } } })
  const ssh = new PangeaSshRuntime(store)
  const service = new LiveVerificationService({ environments: store, ssh })
  const gateway = createSshMcpGateway({}, store, ssh, service)
  t.after(async () => { await gateway.dispose(); await service.dispose(); await ssh.dispose() })
  let enabled = true
  const binding = { environmentId: saved.id, environmentUpdatedAt: saved.updated_at, scope: 'analysis', isEnabled: async () => enabled }
  for (const override of [{ scope: 'other' }, { environmentUpdatedAt: 'older' }, { environmentId: 'unknown' }, { isEnabled: async () => false }]) {
    assert.equal(await gateway.bind({ ...binding, ...override }), undefined)
  }
  const server = await gateway.bind(binding)
  const other = await gateway.bind({ ...binding, scope: 'assistant' })
  assert.equal(server.env.PANGEA_SSH_URL, other.env.PANGEA_SSH_URL)
  assert.notEqual(server.env.PANGEA_SSH_TOKEN, other.env.PANGEA_SSH_TOKEN)
  assert.equal(server.name, 'liveverify')
  assert.equal(server.transport, 'stdio')
  assert.doesNotMatch(JSON.stringify(server), /fixture-pass|tester|env\.json/)
  assert.doesNotMatch(JSON.stringify(server.args), new RegExp(server.env.PANGEA_SSH_TOKEN))
  const post = (token, extra) => fetch(server.env.PANGEA_SSH_URL + '/exec', {
    method: 'POST', headers: { authorization: 'Bearer ' + token },
    body: JSON.stringify({ target: 'array', command: 'echo ignored', ...extra }),
  })
  assert.equal((await post('not-authorized')).status, 403)
  for (const bad of [{ target: 'host' }, { environmentId: 'other' }, { command: '' }, { timeout_ms: -1 }]) {
    assert.match((await (await post(server.env.PANGEA_SSH_TOKEN, bad)).json()).error, /有效/)
  }
  await withPeer({ server, scratchDirectory }, async ({ tools, call }) => {
    assert.deepEqual(tools.map(row => row.name), ['exec'])
    assert.deepEqual(tools[0].inputSchema.properties.target.enum, ['array'])
    const args = { target: 'array', commands: ['echo expected'] }
    await call('submit_result', { result: { items: [{}] } }, true)
    await call('exec', { ...args, target: 'host' }, true)
    await call('exec', { ...args, case_key: 'C-1', step: 1 }, true)
    for (const command of ['reboot', 'ip link set mgmt0 down']) {
      assert.equal((await call('exec', { ...args, commands: [command] }, true)).blocked, true)
    }
    const locks = service.acquireLocks(saved, 'verification')
    assert.match((await call('exec', args, true)).error, /正在核验/)
    service.releaseLocks(locks, 'verification')
    assert.deepEqual(commands, [])
    assert.equal((await call('exec', args)).stdout.trim(), 'expected')
    assert.deepEqual(service.getLocks(), {})
    enabled = false
    assert.match((await call('exec', args, true)).error, /SSH 目标或连接已变化.*重新选择目标/)
    assert.deepEqual(commands, ['echo expected'], 'a disabled binding cannot dispatch a second command')
    enabled = true
    const changed = await store.save({ ...saved, array: { ...saved.array, port: saved.array.port + (saved.array.port < 65535 ? 1 : -1) } })
    assert.notEqual(saved.updated_at, changed.updated_at)
    assert.equal(await gateway.bind(binding), undefined)
    assert.match((await call('exec', args, true)).error, /已变化/)
    assert.deepEqual(commands, ['echo expected'])
  })
})

test('SSH gateway masks failures and releases the environment when a pending call is cancelled', { timeout: 10000 }, async t => {
  const record = { id: 'test', updated_at: 'v1', host: { ip: '192.0.2.10', username: 'user' } }
  const store = { get: async () => record, getResolved: async () => record }
  const service = new LiveVerificationService()
  const started = Promise.withResolvers()
  const cancelled = Promise.withResolvers()
  const ssh = {
    async exec(alias, command, timeout, options) {
      assert.equal(alias, 'pangea-environment/test/host')
      assert.equal(options.guard, true)
      assert.equal(options.arrayMcp, false)
      assert.equal(timeout, 30000)
      if (command !== 'wait') throw new Error('private-key-path')
      started.resolve()
      await once(options.signal, 'abort')
      cancelled.resolve()
      return { success: false, aborted: true }
    },
  }
  const gateway = createSshMcpGateway({}, store, ssh, service)
  t.after(() => gateway.dispose())
  const server = await gateway.bind({ environmentId: 'test', environmentUpdatedAt: 'v1', scope: 'assistant', isEnabled: async () => true })
  await withPeer({ server }, async ({ send, call }) => {
    const args = { target: 'host', commands: ['inspect'], timeout_ms: 999999 }
    assert.match((await call('exec', args, true)).error, /环境管理中测试连接/)
    assert.deepEqual(service.getLocks(), {})
    send({ id: 'waiting', method: 'tools/call', params: { name: 'exec', arguments: { ...args, commands: ['wait'] } } })
    await started.promise
    const holder = service.getLocks()[record.host.ip]
    assert.equal(holder.activity, 'SSH MCP · 讨论助手')
    assert.equal(holder.verify_id, undefined)
    assert.deepEqual(service.getEnvironmentLock(record.id), holder)
    assert.throws(() => service.acquireLocks(record, 'conflict'), /SSH MCP · 讨论助手 占用/)
    send({ method: 'notifications/cancelled', params: { requestId: 'waiting' } })
    await cancelled.promise
  })
  assert.deepEqual(service.getLocks(), {})
})

test('disposing the SSH gateway releases a lock during SSH login and invalidates the old transport', { timeout: 10000 }, async t => {
  const listener = createTcpServer(socket => socket.resume())
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const env = { id: 'stall', updated_at: 'v1', host: {
    ip: '127.0.0.1', port: listener.address().port, username: 'tester', password: 'fixture-pass',
  } }
  const store = { get: async () => env, getResolved: async () => env }
  const service = new LiveVerificationService()
  const gateway = createSshMcpGateway({}, store, new PangeaSshRuntime(store), service)
  t.after(async () => { await gateway.dispose(); listener.close() })
  const binding = { environmentId: env.id, environmentUpdatedAt: env.updated_at, scope: 'assistant', isEnabled: async () => true }
  const server = await gateway.bind(binding)
  const accepted = once(listener, 'connection')
  const request = fetch(server.env.PANGEA_SSH_URL + '/exec', {
    method: 'POST', headers: { authorization: 'Bearer ' + server.env.PANGEA_SSH_TOKEN },
    body: JSON.stringify({ target: 'host', command: 'echo ignored' }),
  }).catch(() => null)
  const [socket] = await accepted
  const closed = once(socket, 'close')
  assert.ok(service.getEnvironmentLock(env.id))
  await gateway.dispose()
  await closed
  await request
  assert.deepEqual(service.getLocks(), {})
  const reopened = await gateway.bind(binding)
  assert.notEqual(reopened.env.PANGEA_SSH_TOKEN, server.env.PANGEA_SSH_TOKEN)
})
