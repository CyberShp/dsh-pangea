import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { promisify } from 'node:util'
import { LiveActivity, reportGatewayActivity } from '../src/live-activity.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { callGateway } from '../src/live-verification-cli.mjs'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'
import { receiptOperation } from '../src/verification-operations.js'
import { activitySnapshot } from '../src/verification-activity.js'

const engine = await loadPangeaVerify()
const probe = [
  'PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---', 'SSH_CONN:192.0.2.1 51001 192.0.2.8 22',
  'ADDR:2: mockmgmt0    inet 192.0.2.8/24 scope global mockmgmt0', 'LINK:mockmgmt0 UP', '---PANGEA_SNAP_END---',
].join('\n')
const inspect = 'multipath -ll PRIVATE-ARGUMENT'
const restore = 'echo PRIVATE-CLEANUP'

async function mcpCommand(gatewayConfigPath) {
  const child = spawn(process.execPath, [
    path.resolve(import.meta.dirname, '../src/live-verification-mcp.mjs'), '--config', gatewayConfigPath,
  ], { timeout: 10000, stdio: ['pipe', 'pipe', 'inherit'] })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  try {
    child.stdin.write(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'exec', arguments: { target: 'host', commands: [inspect] } },
    }) + '\n')
    return JSON.parse((await lines.next()).value).result.isError
  } finally {
    child.stdin.end()
    await closed
  }
}

for (const gateway of ['legacy', 'unified CLI', 'unified MCP', 'unified without client hints']) {
  const unified = gateway !== 'legacy'
  const noHint = gateway === 'unified without client hints'
  const skip = unified && !engine && !process.env.PANGEA_VERIFY_ROOT && 'requires the pinned pangea-verify checkout'
  test(gateway + ' reports in-flight work only for its own active detail', { skip, timeout: 15000 }, async t => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'live-activity-'))
    const gates = Object.fromEntries(['preflight', 'running', 'cleanup'].map(phase =>
      [phase, { entered: Promise.withResolvers(), release: Promise.withResolvers() }]))
    const seen = []
    const exec = async (_, command) => {
      const phase = command.includes('PANGEA_PREFLIGHT_OK') ? 'preflight' : command === restore ? 'cleanup' : 'running'
      seen.push(phase)
      gates[phase].entered.resolve()
      await gates[phase].release.promise
      if (phase === 'preflight') return { success: true, exit_code: 0, stdout: probe }
      return { success: false, exit_code: 1, stderr: 'PRIVATE-ERROR' }
    }
    if (unified) {
      t.mock.method(engine.mod.SshTransport.prototype, 'openNodeClient', () => assert.fail('unexpected connection'))
      t.mock.method(engine.mod.SshTransport.prototype, 'exec', exec)
    }
    const service = new LiveVerificationService({
      environments: { get: async () => ({ id: 'fixture', host: { ip: '192.0.2.8', username: 'fixture' } }) },
      ssh: unified ? { createSession: () => assert.fail('legacy path') } : { exec },
      runWorker: async ({ cliPath, gatewayConfigPath }) => {
        await callGateway('/register-cleanup', { target: 'host', command: restore, description: 'restore' }, gatewayConfigPath)
        if (gateway === 'unified MCP') {
          if (!await mcpCommand(gatewayConfigPath)) throw new Error('expected a failed MCP receipt')
        } else if (noHint) {
          const cfg = JSON.parse(await readFile(gatewayConfigPath, 'utf8'))
          await callGateway('/exec', { target: 'host', command: inspect }, cfg)
        } else {
          await promisify(execFile)(process.execPath, [cliPath, 'exec', '--config', gatewayConfigPath, '--target', 'host', '--cmd', inspect])
        }
        throw new Error('PRIVATE-FAILURE')
      },
    })
    t.after(async () => {
      for (const gate of Object.values(gates)) gate.release.resolve()
      await service.dispose()
      await rm(dataRoot, { recursive: true, force: true })
    })
    const { id } = await service.start({
      dataRoot, mode: 'case', environment_id: 'fixture',
      targets: [{ target_key: 'CASE', steps: [{ action: '查看多路径' }] }],
    })
    const [{ done }] = service.active.values()
    const dir = path.join(dataRoot, '.pangea', 'live-verification', id)
    for (const [phase, gate] of Object.entries(gates)) {
      await Promise.race([gate.entered.promise, done.then(async () => {
        if (!seen.includes(phase)) assert.fail('did not reach ' + phase + ': ' + (await service.get(dataRoot, id)).task.error)
      })])
      const { task } = await service.get(dataRoot, id)
      if (noHint && phase === 'running' && ![...service.active.values()][0].activity.native) {
        assert.deepEqual(task.activity, [])
        gate.release.resolve()
        continue
      }
      assert.equal(task.activity.length, 1)
      const [item] = task.activity
      if ([...service.active.values()][0].activity.native) {
        assert.match(item.stream_id, /^live-[a-f0-9]{32}$/)
        assert.ok(service.readLivePreview(dataRoot, id, item.stream_id).command)
      }
      assert.equal(item.phase, phase)
      assert.equal(item.target, 'host')
      assert.equal(item.state, 'running')
      assert.ok(item.message)
      if (phase === 'preflight') assert.match(item.checks, /SSH 连通性.*IP 地址.*网卡状态/)
      assert.equal(new Date(item.at).toISOString(), item.at)
      assert.doesNotMatch(JSON.stringify(item), /PRIVATE|192\.0\.2|fixture/)
      assert.ok((await service.listSummaries(dataRoot)).every(row => !('activity' in row)))
      assert.equal('activity' in JSON.parse(await readFile(path.join(dir, 'record.json'))), false)
      const files = (await readdir(path.join(dir, 'scratch'))).filter(file => file.startsWith('.activity.'))
      assert.equal(files.length, unified && !noHint && phase === 'running' ? 1 : 0)
      assert.doesNotMatch(files.join(''), /PRIVATE/)
      if (phase === 'running') {
        assert.equal(item.message, '检查多路径状态')
        assert.equal(item.command, 'multipath -ll')
        item.message = 'modified'
        assert.equal((await service.get(dataRoot, id)).task.activity[0].message, '检查多路径状态')
        const other = path.join(dataRoot, 'other')
        const otherDir = path.join(other, '.pangea', 'live-verification', id)
        await mkdir(otherDir, { recursive: true })
        await writeFile(path.join(otherDir, 'record.json'), JSON.stringify({ id, status: 'completed', activity: ['PRIVATE'] }))
        assert.deepEqual((await service.get(other, id)).task.activity, [])
      }
      gate.release.resolve()
    }
    await done
    const { task, transcript } = await service.get(dataRoot, id)
    assert.equal(task.status, 'failed')
    assert.equal(task.failure_stage, 'running')
    assert.equal(task.error, 'PRIVATE-FAILURE')
    assert.equal(task.cleanup.status, 'failed')
    assert.deepEqual(task.activity, [])
    assert.deepEqual(seen, ['preflight', 'running', 'cleanup'])
    assert.deepEqual(transcript.map(row => [row.phase, row.target, row.command_id]), [
      ['preflight', 'host', 'cmd-0001'], ['worker', 'host', 'cmd-0002'], ['cleanup', 'host', 'cmd-0003'],
    ])
    assert.equal(receiptOperation(transcript[0]), '检查连接与网络配置')
    assert.equal(receiptOperation(transcript[2]), '执行已登记的恢复操作')
  })
}

for (const unified of [false, true]) {
  const skip = unified && !engine && !process.env.PANGEA_VERIFY_ROOT && 'requires the pinned pangea-verify checkout'
  const name = (unified ? 'unified' : 'legacy') + ' tracks two devices, background jobs and cleanup from real receipts'
  test(name, { skip, timeout: 15000 }, async t => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'device-activity-'))
    const phases = ['both', 'read', 'stop', 'restoreArray', 'restoreHost', 'post']
    const gates = Object.fromEntries(phases.map(key => [key, { entered: Promise.withResolvers(), resume: Promise.withResolvers() }]))
    const pause = async key => {
      gates[key].entered.resolve()
      await gates[key].resume.promise
    }
    let probes = 0, checks = 0
    const exec = async (_, command) => {
      let stdout = ''
      if (command.includes('PANGEA_PREFLIGHT_OK')) {
        if (++probes === 2) gates.both.entered.resolve()
        await gates.both.resume.promise
        stdout = probe
      } else if (command.startsWith('pidof ')) {
        if (++checks === 2) await pause('post')
        stdout = '4321'
      } else await pause(command === 'echo array-cleanup' ? 'restoreArray' : 'restoreHost')
      return { success: true, exit_code: 0, stdout }
    }
    const job = { job_id: 'PRIVATE-JOB', target: 'array', running: true, exit_code: null }
    const start = async () => job
    const read = async () => { await pause('read'); return job }
    const stop = async () => { await pause('stop'); return { ...job, running: false, stopped: true, exit_code: 0 } }
    if (unified) {
      const methods = { exec, startBackground: start, readBackground: read, stopBackground: stop,
        openNodeClient: () => assert.fail('unexpected connection') }
      for (const [name, mock] of Object.entries(methods)) t.mock.method(engine.mod.SshTransport.prototype, name, mock)
    }
    const service = new LiveVerificationService({
      environments: { get: async () => ({
        id: 'fixture', host: { ip: '192.0.2.8', username: 'fixture' }, array: { ip: '192.0.2.9', username: 'fixture' },
      }) },
      ssh: unified ? { createSession: () => assert.fail('legacy path') } : { exec, start, read, stop },
      runWorker: async ({ gatewayConfigPath }) => {
        const call = (route, body) => callGateway(route, body, gatewayConfigPath)
        await call('/register-cleanup', { items: [
          { target: 'host', command: 'lsblk PRIVATE-RESTORE', description: 'PRIVATE-HOST' },
          { target: 'array', command: 'echo array-cleanup', description: 'PRIVATE-ARRAY' },
        ] })
        const { job_id } = await call('/bg-start', { target: 'array', command: 'echo PRIVATE-BACKGROUND' })
        // An untrusted target on the read/stop request cannot override the start receipt.
        await call('/bg-read', { job_id, target: 'host' })
        await call('/bg-stop', { job_id, target: 'host' })
        throw new Error('controlled worker failure')
      },
    })
    t.after(async () => {
      for (const gate of Object.values(gates)) gate.resume.resolve()
      await service.dispose()
      await rm(dataRoot, { recursive: true, force: true })
    })
    const { id } = await service.start({
      dataRoot, mode: 'case', environment_id: 'fixture', target_process: 'fixture-daemon',
      targets: [{ target_key: 'CASE', steps: [{ action: '核对设备状态' }] }],
    })
    const [{ done }] = service.active.values()
    for (const key of phases) {
      const gate = gates[key]
      await Promise.race([gate.entered.promise, done])
      const { task, transcript } = await service.get(dataRoot, id, { recent: true })
      const active = task.activity
      assert.equal(active.length, key === 'both' ? 2 : 1, key + ' ' + task.error)
      assert.doesNotMatch(JSON.stringify(active), /PRIVATE|fixture|192\.0\.2/)
      const { groups } = activitySnapshot('live', task, transcript)
      const current = groups.flat().filter(row => row.state === 'running')
      assert.deepEqual(current.map(row => row.target).sort(), active.map(row => row.target).sort())
      assert.doesNotMatch(JSON.stringify(groups), /PRIVATE|fixture|192\.0\.2/)
      if (key === 'both') {
        assert.deepEqual(active.map(row => row.target).sort(), ['array', 'host'])
      } else if (key === 'restoreArray' && unified && !active[0].stream_id) {
        assert.equal(active[0].target, undefined, 'the gateway has not yet distinguished the two pending devices')
      } else if (key === 'restoreHost') {
        assert.equal(active[0].target, 'host')
        assert.equal(active[0].command, 'lsblk')
      } else assert.equal(active[0].target, 'array', key)
      if (key === 'read' || key === 'stop') {
        const scratch = path.join(dataRoot, '.pangea', 'live-verification', id, 'scratch')
        assert.doesNotMatch((await readdir(scratch)).join(''), /PRIVATE/)
      }
      gate.resume.resolve()
    }
    await done
    const { task, transcript } = await service.get(dataRoot, id, { recent: true })
    assert.deepEqual(task.activity, [])
    assert.equal(task.cleanup.status, 'ok')
    assert.deepEqual(transcript.filter(row => row.phase === 'worker').map(row => [row.kind, row.target]),
      [['bg-start', 'array'], ['bg-read', 'array'], ['bg-stop', 'array']])
    assert.deepEqual(transcript.filter(row => row.phase === 'cleanup').map(row => row.target), ['array', 'host'])
    assert.equal(receiptOperation(transcript.at(-1)), '复查阵列进程')
    assert.equal(transcript.at(-1).command_id, task.cleanup.post_check.command_id)
    const { groups } = activitySnapshot('live', task, transcript)
    for (const entry of transcript) {
      const receipt = groups.flat().find(row => row.note.includes(entry.command_id))
      assert.equal(receipt.target, entry.target)
      assert.equal(receipt.context, entry.target === 'host' ? '主机' : '阵列')
      if (entry.phase !== 'worker') assert.equal(receipt.message, receiptOperation(entry))
    }
    assert.doesNotMatch(JSON.stringify(groups), /PRIVATE|fixture|192\.0\.2/)
  })
}

test('CLI markers are task-local, allowlisted, bounded, expire, and clear independently', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'activity-marker-'))
  const id = 'lv-20261223000000-abcdef'
  const taskDir = path.join(root, '.pangea', 'live-verification', id)
  const scratch = path.join(taskDir, 'scratch')
  const cfg = { url: 'http://127.0.0.1:12345', token: 'fixture', session_id: id, transcript_path: path.join(taskDir, 'ssh-transcript.jsonl') }
  const configPath = path.join(scratch, '.gateway.json')
  const activity = new LiveActivity()
  activity.workerScratch = scratch
  const clears = []
  t.after(async () => {
    await Promise.all(clears.map(clear => clear()))
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(scratch, { recursive: true })
  await writeFile(configPath, JSON.stringify(cfg))
  const issue = (command, target = 'host') => reportGatewayActivity(configPath, cfg, '/exec', { command, target })
  for (const [command, message] of [
    ['lsblk -p PRIVATE', '读取块设备列表'],
    ['/usr/sbin/blockdev --getsize64 PRIVATE', '读取卷容量'],
    ['iscsiadm -m session -u', '等待 SSH 命令回执'],
    ['PRIVATE --password PRIVATE', '等待 SSH 命令回执'],
  ]) {
    clears.push(await issue(command, 'PRIVATE'))
    const [row] = await activity.read('running')
    assert.equal(row.message, message)
    assert.doesNotMatch(JSON.stringify(row), /PRIVATE|password/)
    await clears.pop()()
  }
  clears.push(await issue('lsblk'))
  const file = (await readdir(scratch)).find(name => name.startsWith('.activity.'))
  await utimes(path.join(scratch, file), new Date(0), new Date(0))
  assert.deepEqual(await activity.read('running'), [])
  await clears.pop()()
  for (let i = 0; i < 14; i++) clears.push(await issue('echo PRIVATE'))
  assert.equal((await activity.read('running')).length, 12)
  assert.deepEqual(await activity.read('cleanup'), [])
  await Promise.all(clears.splice(0).map(clear => clear()))
  await assert.rejects(callGateway('/exec', { target: 'host', command: 'lsblk' }, configPath, {
    disconnected: AbortSignal.abort(new Error('disconnected')),
  }), /disconnected/)
  assert.deepEqual(await readdir(scratch), ['.gateway.json'])
})

test('mismatched, misplaced and redirected gateway configs cannot select a marker directory', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'activity-scope-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const id = 'lv-20261223000000-abcdef'
  const task = path.join(root, '.pangea', 'live-verification', id)
  const other = path.join(root, 'other')
  const config = { url: 'http://127.0.0.1:12345', session_id: id, transcript_path: path.join(task, 'ssh-transcript.jsonl') }
  await mkdir(task, { recursive: true })
  await mkdir(other)
  await writeFile(path.join(other, '.gateway.json'), JSON.stringify(config))
  await symlink(other, path.join(task, 'scratch'), 'junction')
  for (const dir of [other, path.join(task, 'scratch')]) {
    assert.equal(await reportGatewayActivity(path.join(dir, '.gateway.json'), config, '/exec', { command: 'lsblk' }), undefined)
  }
  assert.deepEqual(await readdir(other), ['.gateway.json'])
})
