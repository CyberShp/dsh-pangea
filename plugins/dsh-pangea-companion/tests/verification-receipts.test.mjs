import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { LiveVerificationService, liveVerificationRouteHandler } from '../src/index.js'
import { activitySnapshot, verificationReceipts } from '../src/verification-activity.js'

test('按落盘顺序列出当前核验的命令，使用与活动视图一致的设备、阶段和失败判定', () => {
  const task = {
    id: 'lv-one', mode: 'case', status: 'completed',
    activity: [
      { command_id: 'cmd-0002', phase: 'running', message: '检查映射卷' },
      { command_id: 'cmd-0005', phase: 'cleanup', message: '尚未收到回执', state: 'running' },
    ],
    environment_block: { command_id: 'cmd-0001', reason: '未找到目标进程' },
    cleanup: { steps: [{ command_id: 'cmd-0003', ok: false, error: '未恢复原始状态' }] },
    case_results: [{ business_outcome: 'not_met', observed_behavior: '未达预期' }],
  }
  const transcript = [
    { session_id: 'other', phase: 'worker', command_id: 'cmd-0002', command: 'hostname', exit_code: 0 },
    { phase: 'preflight', kind: 'exec', command_id: 'cmd-0001', target: 'array', command: 'pidof daemon',
      at: '2026-12-25T10:00:00Z', exit_code: 0, duration_ms: 0 },
    { phase: 'worker', session_id: 'lv-one', kind: 'exec', command_id: 'cmd-0002', target: 'host',
      command: 'multipath -ll data-v1', at: '2026-12-25T09:59:59Z', success: true, duration_ms: 17 },
    { phase: 'cleanup', kind: 'exec', command_id: 'cmd-0003', target: 'host', command: 'umount /mnt/test', success: true },
    { phase: 'post_check', kind: 'exec', command_id: 'cmd-0004', target: 'array', exit_code: 1, stderr: '进程退出' },
  ]
  const rows = verificationReceipts(task, transcript)
  assert.deepEqual(rows.map(r => [r.command_id, r.stage, r.target, r.subject, r.state, r.error]), [
    ['cmd-0001', 0, 'array', 'pidof', 'failed', '未找到目标进程'],
    ['cmd-0002', 2, 'host', 'multipath -ll data-v1', 'done', ''],
    ['cmd-0003', 3, 'host', 'umount', 'failed', '未恢复原始状态'],
    ['cmd-0004', 3, 'array', '', 'failed', '进程退出'],
  ])
  assert.equal(rows[1].message, '检查映射卷')
  assert.equal(rows[3].message, '复查阵列进程')
  assert.deepEqual(rows.map(r => r.duration_ms), [0, 17, undefined, undefined])
  const { groups } = activitySnapshot('live', task, transcript)
  for (const { stage, ...projection } of rows) {
    assert.deepEqual(projection, groups[stage].find(row => row.command_id === projection.command_id))
  }
  assert.deepEqual(verificationReceipts(task, []), [])
  // A successful SSH check can report a different process. Mark that exact
  // receipt, without adding a second operation for the same observation.
  task.cleanup.post_check = { command_id: 'cmd-0004', pid_changed: true }
  const check = [{ ...transcript.at(-1), exit_code: 0, stderr: '' }]
  const [post] = verificationReceipts(task, check)
  assert.equal(post.state, 'failed')
  assert.equal(post.error, '进程编号已变化')
  assert.equal(activitySnapshot('live', task, check).groups[3].filter(row => row.state === 'failed').length, 1)
  assert.deepEqual(verificationReceipts(task, []), [])
})

test('正常 -u 诊断可见，受限查询内容和认证参数仍不进入列表', () => {
  const commands = ['journalctl -u iscsid', 'ss -u -a', 'curl -u user:PRIVATE']
  const diagnostic = 'CHAP 密码校验失败，错误码 17'
  const rows = verificationReceipts({ id:'lv-one' }, commands.map((command, i) => ({
    command, phase:'worker', command_id:'cmd-' + i, kind:'exec', exit_code:1,
    stderr:i === 2 ? '密码：PRIVATE' : diagnostic,
  })))
  assert.deepEqual(rows.slice(0, 2).map(row => row.subject), commands.slice(0, 2))
  assert.equal(rows[0].error, diagnostic)
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/)
})

test('过滤输出、提示词、路径、凭据和非法命令编号，保留可显示的报错和命令', () => {
  const rows = verificationReceipts({ id: 'lv-one' }, [
    { phase: 'worker', command_id: 'cmd-0001', kind: 'exec', command: 'lsblk -o NAME,SIZE',
      stdout: 'private-value', stderr: 'private-value', prompt: 'private-value', success: true },
    { phase: 'worker', command_id: 'cmd-0002', kind: 'exec', command: 'cat private-value', blocked: true,
      error: 'Authorization: Bearer private-value' },
    { phase: 'worker', command_id: 'token=private-value', kind: 'http', path: 'api/private-value',
      repo_id: 'private-value', command: 'private-value', status_code: 500, stderr: '请求失败' },
    { phase: 'worker', command_id: 'cmd-0004', kind: 'interactive', command: 'private-value', timed_out: true },
  ])
  assert.doesNotMatch(JSON.stringify(rows), /private-value|stdout|stderr|prompt/)
  assert.deepEqual(rows.map(r => r.subject), ['lsblk -o NAME,SIZE', 'cat', '', ''])
  assert.equal(rows[1].error, '已隐藏敏感内容')
  assert.equal(rows[2].command_id, '')
  assert.equal(rows[2].error, '请求失败')
  assert.equal(rows[3].error, '执行超时')
})

test('回执 API 从完整实录读取超过 512 KiB 和 200 条的历史，活动 API 保留 30 条上限', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-receipts-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const service = new LiveVerificationService()
  const task = { id: 'lv-one', run_id: 'run-one', status: 'completed', instructions: 'private-value' }
  task.preflight = { ok: true, command_ids: ['cmd-0001'] }
  await service.saveRecord(root, task)
  const transcript = Array.from({ length: 250 }, (_, index) => ({
    session_id: task.id, command_id: 'cmd-' + String(index + 1).padStart(4, '0'),
    phase: 'worker', kind: 'exec', command: 'df -k .', target: 'host', exit_code: 0, stdout: 'private-value'.repeat(200),
  }))
  await writeFile(service.getTranscriptPath(root, task.id), transcript.map(row => JSON.stringify(row)).join('\n'))
  const get = async (query, site = 'same-origin') => {
    const req = { method: 'GET', url: '/api/pangea-companion/live-verification?' + query, headers: { 'sec-fetch-site': site } }
    const res = { writeHead(code) { this.code = code }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, service, null, {}, { resolveRoot: async () => root })
    return res
  }
  const query = 'view=receipts&verify_id=lv-one'
  const { code, body } = await get(query)
  assert.equal(code, 200)
  assert.deepEqual(body, { status: 'ok', id: task.id, run_id: task.run_id, receipts: verificationReceipts(task, transcript) })
  assert.deepEqual(body.receipts.map(row => row.command_id), transcript.map(row => row.command_id))
  assert.doesNotMatch(JSON.stringify(body), /private-value/)
  const recent = (await get('view=activity&verify_id=lv-one')).body.activity
  assert.equal(recent.groups[2].length, 30)
  assert.equal(recent.scene.windowed, true)
  assert.deepEqual(recent.scene.facts[0].ids, [])
  assert.deepEqual((await get(query + '&scene=1')).body.scene.facts[0].ids, ['cmd-0001'])
  assert.equal((await get('view=receipts')).code, 400)
  assert.equal((await get('view=receipts&verify_id=missing')).code, 404)
  assert.equal((await get(query, 'cross-site')).code, 403)
})
