import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { OutputArchive } from '../src/execution/output-archive.js'
import { callGateway } from '../src/live-verification-cli.mjs'
import { LiveVerificationService } from '../src/live-verification.js'

const probe = 'PANGEA_PREFLIGHT_OK\n---PANGEA_SNAP_BEGIN---\nLINK:eth0 UP\n---PANGEA_SNAP_END---'
const output = '开头\n' + '一行内容0\n'.repeat(360000) + '末尾\n'
const changes = 'warning\n'.repeat(2200)
const cmd = 'echo completed'

test('备用 SSH 网关逐块留存大于传输窗口的原始字节，worker 和实录仍使用摘要', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'live-archive-'))
  const ssh = new PangeaSshRuntime()
  const client = { exec(command, done) {
    const channel = new PassThrough()
    channel.stderr = new PassThrough()
    done(null, channel)
    const bytes = Buffer.from(output)
    channel.write(bytes.subarray(0, 1))
    channel.write(bytes.subarray(1))
    channel.stderr.write(Buffer.from(changes))
    channel.emit('close', 0)
  } }
  let result
  const service = new LiveVerificationService({
    environments: { get: async () => ({ id: 'lab', host: { ip: '192.0.2.9', username: 'fixture' } }) },
    ssh: {
      exec: (alias, command, timeout, options) => command === cmd
        ? ssh.exec(alias, command, timeout, { ...options, session: { getClient: async () => client } })
        : { success: true, exit_code: 0, stdout: probe },
    },
    runWorker: async ({ gatewayConfigPath }) => {
      result = await callGateway('/exec', { target: 'host', command: cmd }, gatewayConfigPath)
      throw new Error('controlled worker exit')
    },
  })
  t.after(async () => { await service.dispose(); await rm(dataRoot, { recursive: true, force: true }) })
  const { id } = await service.start({
    dataRoot, mode: 'case', environment_id: 'lab',
    targets: [{ target_key: 'case-1', steps: ['检查输出'] }],
  })
  await [...service.active.values()][0].done
  const { transcript, task } = await service.get(dataRoot, id)
  assert.ok(result?.success, task.error)
  assert.ok(result.stdout.length < 16000)
  assert.ok(result.stderr.length < 16000)
  assert.equal(transcript[0].full_output, undefined)
  const row = transcript.find(entry => entry.command_id === result.command_id)
  const dir = path.join(path.dirname(service.getTranscriptPath(dataRoot, id)), 'output')
  for (const [field, value] of Object.entries({ stdout: output, stderr: changes })) {
    assert.deepEqual(row.full_output[field], { bytes: Buffer.byteLength(value), state: 'stored' })
    assert.equal(await readFile(path.join(dir, row.command_id + '.' + field + '.txt'), 'utf8'), value)
  }
  assert.equal((await readdir(dir)).length, 2)
})

test('写入失败保留摘要且不更改命令成功标记，兼容仅返回字符串的 SSH 适配器', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'live-storage-error-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const archive = new OutputArchive(path.join(dir, 'transcript.jsonl'))
  const short = { command_id: 'cmd-0001', stdout: 'demo', success: true }
  await archive.save(short, { stdout: 'demo' })
  assert.equal(short.full_output, undefined)
  await writeFile(path.join(dir, 'output'), 'keep')
  const row = { command_id: 'cmd-0002', stdout: 'summary', success: true }
  await archive.save(row, { stdout: changes })
  await archive.close()
  assert.equal(row.full_output.stdout.state, 'unavailable')
  assert.equal(row.success, true)
  assert.equal(row.stdout, 'summary')
  assert.equal(await readFile(path.join(dir, 'output'), 'utf8'), 'keep')
})

test('备用网关关闭时只为未读后台输出补实际回执，不作为清理动作', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'live-bg-archive-'))
  let capture
  const service = new LiveVerificationService({
    environments: { get: async () => ({ id: 'lab', host: { ip: '192.0.2.9', username: 'fixture' } }) },
    ssh: {
      exec: async () => ({ success: true, exit_code: 0, stdout: probe }),
      start: async (alias, command, options) => {
        capture = options.capture
        return { job_id: 'job-1', stdout: '', stderr: '', running: true, exit_code: null }
      },
      disposeOwner: async () => capture('stdout', Buffer.from(changes)),
      read: async id => ({ job_id: id, stdout: changes, stderr: '', running: false, exit_code: 0 }),
    },
    runWorker: async ({ gatewayConfigPath }) => {
      await callGateway('/bg-start', { target: 'host', command: cmd }, gatewayConfigPath)
      throw new Error('controlled worker exit')
    },
  })
  t.after(async () => { await service.dispose(); await rm(dataRoot, { recursive: true, force: true }) })
  const { id } = await service.start({
    dataRoot, mode: 'case', environment_id: 'lab', targets: [{ target_key: 'case-2', steps: ['查看后台输出'] }],
  })
  await [...service.active.values()][0].done
  const { transcript, task } = await service.get(dataRoot, id)
  const row = transcript.at(-1)
  assert.equal(row.kind, 'bg-read')
  assert.equal(row.phase, 'cleanup')
  assert.equal(row.target, 'host')
  assert.equal(row.full_output.stdout.state, 'stored')
  assert.deepEqual(task.cleanup.steps, [])
  const dir = path.join(path.dirname(service.getTranscriptPath(dataRoot, id)), 'output')
  assert.equal(await readFile(path.join(dir, row.command_id + '.stdout.txt'), 'utf8'), changes)
  assert.equal((await readdir(dir)).length, 1)
})

test('近期回执跨越 512 KiB 仍能读取至少 50 条完整记录和超长脚本', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'live-tail-'))
  const service = new LiveVerificationService()
  t.after(async () => { await service.dispose(); await rm(dataRoot, { recursive: true, force: true }) })
  const id = 'lv-large'
  await service.saveRecord(dataRoot, { id, status: 'completed' })
  const script = '检查长指令'.repeat(40000)
  const rows = Array.from({ length: 100 }, (_, i) => ({ seq: i + 1, stdout: '输出'.repeat(2400), command: i === 99 ? script : 'df' }))
  const file = service.getTranscriptPath(dataRoot, id)
  await writeFile(file, rows.map(r => JSON.stringify(r)).join('\r\n') + '\r\n')
  const recent = await service.readTranscript(dataRoot, id, { recent: true })
  assert.deepEqual(recent.slice(-50), rows.slice(-50))
  assert.ok(recent.length < rows.length)
  assert.equal((await service.readTranscript(dataRoot, id)).length, 100)
})
