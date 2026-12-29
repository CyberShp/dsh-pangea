import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executionClock, executionWait } from '../src/live-execution-metrics.js'
import { LiveActivity } from '../src/live-activity.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'
import { callGateway } from '../src/live-verification-cli.mjs'
import { livePreview, readVerificationOutput } from '../src/verification-output-reader.js'
import { activitySnapshot, verificationReceipts } from '../src/verification-activity.js'

const engine = await loadPangeaVerify()
const probe = 'PANGEA_PREFLIGHT_OK\n---PANGEA_SNAP_BEGIN---\nLINK:eth0 UP\n---PANGEA_SNAP_END---'
const command = 'multipath -ll testvol'
const tag = { case_key: 'C-B', step: 2 }

for (const unified of [false, true]) {
  const skip = unified && !engine && !process.env.PANGEA_VERIFY_ROOT && 'requires the pinned pangea-verify checkout'
  test((unified ? '统一' : '备用') + '网关直连可实时查看命令和脱敏回显，设备中断后按用例步骤回放', { skip, timeout: 15000 }, async t => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'streaming-'))
    const entered = Promise.withResolvers()
    const finish = Promise.withResolvers()
    const exec = async (_, cmd, options, legacy) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) return { success: true, exit_code: 0, stdout: probe }
      if (cmd !== command) return { success: true, exit_code: 0, stdout: 'fixture' }
      const { capture } = legacy || options
      const bytes = Buffer.from('链路已建立\npassword: PRIVATE\n')
      capture('stdout', bytes.subarray(0, 1))
      capture('stdout', bytes.subarray(1))
      capture('stderr', Buffer.from('等待第二条链路'))
      entered.resolve()
      await finish.promise
      capture('stdout', Buffer.from('已断开\n'))
      throw new Error('SSH channel closed')
    }
    if (unified) {
      t.mock.method(engine.mod.SshTransport.prototype, 'openNodeClient', () => assert.fail('unexpected connection'))
      t.mock.method(engine.mod.SshTransport.prototype, 'exec', exec)
    }
    const service = new LiveVerificationService({
      environments: { get: async () => ({ id: 'test', host: { ip: '192.0.2.8', username: 'fixture' } }) },
      ssh: unified ? { createSession: () => assert.fail('unexpected fallback') } : { exec },
      runWorker: async ({ gatewayConfigPath }) => {
        // No activity files and no progress hint. Observe the actual request.
        const cfg = JSON.parse(await readFile(gatewayConfigPath, 'utf8'))
        await callGateway('/exec', { target: 'host', command: 'echo start', case_key: 'wrong', step: 1 }, cfg)
        await callGateway('/exec', { target: 'host', command, ...tag }, cfg)
      },
    })
    t.after(async () => {
      finish.resolve()
      await service.dispose()
      await rm(dataRoot, { recursive: true, force: true })
    })
    const { id } = await service.start({
      dataRoot, mode: 'case', environment_id: 'test', targets: [
        { target_key: 'C-A', steps: ['核对主机'] },
        { target_key: 'C-B', steps: ['观察环境', { action: '检查数据通道', expected: '两条可用' }] },
      ],
    })
    const [{ done }] = service.active.values()
    await Promise.race([entered.promise, done])
    const { task, transcript } = await service.get(dataRoot, id, { recent: true })
    const rows = activitySnapshot('live', task, transcript).groups[2]
    const row = rows.find(item => item.stream_id)
    assert.ok(row, task.error || JSON.stringify(rows))
    assert.equal(row.case_key, tag.case_key)
    assert.equal(row.step, tag.step)
    assert.equal(row.command_id, undefined)
    assert.equal(transcript.some(item => item.command === command), false)
    assert.equal(transcript.find(item => item.command === 'echo start').case_key, undefined)
    assert.doesNotMatch(JSON.stringify(task.activity), /PRIVATE|testvol|链路/)
    const read = (options = {}) => readVerificationOutput(dataRoot, new URLSearchParams({
      verify_id: id, run_id: task.run_id || '', command_id: row.stream_id, ...options,
    }), service)
    const preview = await read()
    assert.equal(preview.streaming, true)
    assert.equal(preview.command, command)
    assert.match(preview.stdout, /链路已建立/)
    assert.doesNotMatch(preview.stdout, /PRIVATE|�/)
    assert.equal(preview.stderr, '等待第二条链路')
    assert.equal(preview.redacted, true)
    await assert.rejects(read({ run_id: 'other' }), { statusCode: 409 })
    await assert.rejects(read({ field: 'stdout' }), { statusCode: 400 })
    finish.resolve()
    await done
    await assert.rejects(read(), { statusCode: 404 })
    const final = await service.get(dataRoot, id)
    assert.equal(final.task.status, 'failed')
    const receipts = final.transcript.filter(item => item.command === command)
    assert.equal(receipts.length, 1)
    const [failed] = receipts
    assert.equal(failed.success, false)
    assert.equal(failed.error, 'SSH channel closed')
    assert.equal(failed.full_output.stdout.state, 'stored')
    const replay = verificationReceipts(final.task, final.transcript).find(item => item.command_id === failed.command_id)
    assert.equal(replay.state, 'failed')
    assert.equal(replay.case_key, tag.case_key)
    assert.equal(replay.step, tag.step)
    assert.equal(replay.case_step.action, '检查数据通道')
    const stored = await read({ command_id: failed.command_id })
    assert.match(stored.stdout, /链路已建立[\s\S]*已断开/)
    assert.doesNotMatch(stored.stdout, /PRIVATE/)
    assert.equal(stored.stderr, '等待第二条链路')
  })
}

test('实时预览在分包及长行截断后继续脱敏，不回传交互输入', async () => {
  const preview = livePreview('curl --password PRIVATE')
  preview.append('stdout', '通道建立\npass')
  preview.append('stdout', 'word:\nPRIVATE')
  preview.append('stderr', '-----BEGIN PRIVATE KEY-----\n' + 'X'.repeat(15000))
  preview.append('stderr', 'PRIVATE\nPRIVATE')
  preview.append('body', '业务进度 1%')
  assert.doesNotMatch(JSON.stringify(preview.read()), /PRIVATE/)
  assert.equal(preview.read().body, '业务进度 1%')
  preview.append('stderr', '\n-----END PRIVATE KEY-----\n恢复')
  assert.match(preview.read().stderr, /恢复/)
  assert.doesNotMatch(JSON.stringify(preview.read()), /PRIVATE/)
  const activity = new LiveActivity()
  const interaction = activity.observe('/interactive', { target: 'array', exchanges: [{ send: 'PRIVATE' }] })
  interaction.onData('stdout', '执行中')
  const [row] = await activity.read('running')
  assert.equal(activity.streams.get(row.stream_id).read().command, '')
  interaction.finish()
  assert.equal(activity.streams.size, 0)
})

test('后台进程发新回显后可跟踪，读取和停止关联启动设备与步骤，不重复显示', async () => {
  const activity = new LiveActivity()
  const start = activity.observe('/bg-start', { target: 'host', command: 'echo start' }, tag)
  const job_id = 'PRIVATE'
  start.finish({ job_id, command_id: 'cmd-0001', running: true })
  start.onData('stdout', '正在模拟 I/O')
  const [pending] = await activity.read('running')
  assert.equal(pending.target, 'host')
  assert.doesNotMatch(JSON.stringify(pending), /PRIVATE/)
  const read = activity.observe('/bg-read', { job_id })
  assert.deepEqual(read.metadata, tag)
  const rows = await activity.read('running')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].target, 'host')
  assert.equal(activity.streams.get(rows[0].stream_id).read().stdout, '正在模拟 I/O')
  read.finish({ running: true })
  const stop = activity.observe('/bg-stop', { job_id })
  stop.finish({ running: false })
  assert.deepEqual(await activity.read('running'), [])
  assert.equal(activity.streams.size, 0)
})

test('首条设备请求前区分工具活动和设备回执，响应时间随事件更新，敏感输入不出现在活动里', () => {
  let now = 1000
  const clock = executionClock(new Date(0).toISOString(), () => now++)
  clock.mark('worker_start')
  clock.event({ type: 'prompt' })
  const send = (sessionUpdate, update) => clock.event({ type: 'session_update', update: {
    sessionUpdate, toolCallId: 'PRIVATE', rawInput: { command: 'PRIVATE' }, ...update,
  } })
  send('tool_call', { kind: 'search', status: 'in_progress' })
  send('tool_call_update', { status: 'completed' })
  const item = executionWait(clock.metrics)
  assert.match(item.message, /尚未发出设备业务请求.*工具 1 次.*检索资料完成/)
  send('tool_call', { kind: 'PRIVATE', status: 'PRIVATE' })
  const next = executionWait(clock.metrics)
  assert.match(next.message, /工具 2 次/)
  assert.ok(next.last_response_at > item.last_response_at)
  const [row] = activitySnapshot('live', { activity: [next] }, []).groups[2]
  assert.equal(row.last_response_at, next.last_response_at)
  assert.doesNotMatch(JSON.stringify([clock.metrics, row]), /PRIVATE/)
  clock.mark('first_request')
  assert.equal(executionWait(clock.metrics), undefined)
})

test('执行器断开后，等待在途设备回执落盘再清理，不等待未结束的后台进程', async () => {
  const activity = new LiveActivity()
  const command = activity.observe('/exec', { target: 'array', command: 'lsblk' })
  const read = activity.observe('/bg-read', { job_id: 'fixture' })
  let settled = false
  const pending = activity.drain().then(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  command.finish()
  await pending
  assert.equal(settled, true)
  read.finish()
  assert.equal(activity.streams.size, 0)
})
