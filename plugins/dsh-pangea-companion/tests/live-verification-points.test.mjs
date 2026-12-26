import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { FaultInjectionService } from '../src/fault-injection.js'
import { liveVerificationRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { verificationInjectionSources } from '../src/live-verification-view.js'

const ref = { run_id: 'run', task_id: 'io' }
const start = { action: 'start', mode: 'fault_injection', run_id: ref.run_id, fault_injection_task_id: ref.task_id }
const combined = build => ({ action: 'start', mode: 'fault_injection', fault_injection_build_id: build })
const preview = (build, key) => '/?view=case-scope&run_id=run&fault_injection_task_id=io&fault_injection_build_id=' + build + '&case_key=' + key

async function fixture(t, live) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-live-points-'))
  const fi = new FaultInjectionService()
  t.after(async () => { await live?.dispose(); await fi.dispose(); await rm(root, { recursive: true, force: true }) })
  const cases = ['R', 'W', 'RW']
  const manifest = { supported: true, ids: ['R', 'W'], shared: ['R', 'W'] }
  await fi.save(await fi.directory(root, ref.run_id, ref.task_id), {
    run_id: ref.run_id, id: ref.task_id, status: 'ready', case_keys: cases, point_ownership: manifest,
    cases: cases.map(key => ({ case_key: key })), repositories: [], verification: [],
    result: {
      points: manifest.ids.map(id => ({ id, marker_strings: ['SHARED', 'MARK_' + id] })),
      profiles: cases.map(case_key => ({ case_key, point_ids: [...case_key], steps: ['trigger ' + case_key] })),
      delivery: { marker_strings: ['COMMON', 'MARK_R', 'MARK_W', 'SHARED'] },
    },
  })
  let day = 0
  const push = async (id, active, operation = 'withdraw') => {
    const item = { ...ref, point_manifest: manifest, active_point_ids: active, point_revision: Boolean(active) }
    await fi.saveBuild(await fi.buildDirectory(root, id), {
      id, status: 'pushed', created_at: new Date(2026, 0, ++day).toISOString(),
      items: active?.length === 0 ? [] : [item], ...(active && { rollback: { ...item, operation } }),
      repositories: [{ repo_id: 'io', pushed: true, commit: String(day).repeat(40) }],
    })
  }
  const register = build_id => fi.recordVerification(root, ref.run_id, ref.task_id,
    { build_id, build: { package_id: 'package-' + build_id } })
  const started = []
  const service = live || { start: async input => { started.push(input); return { id: 'lv' } }, getLocks: () => ({}) }
  const request = async data => {
    const get = typeof data === 'string'
    const req = Object.assign(Readable.from(get ? [] : [JSON.stringify(data)]), {
      method: get ? 'GET' : 'POST', url: get ? data : '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(status) { this.status = status }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, service, fi, {}, { resolveRoot: async () => root, readRun: async () => ({}) })
    return res
  }
  const choices = async () => {
    const { tasks, builds } = await fi.listWorkspace(root)
    return verificationInjectionSources(tasks, builds)
  }
  await push('initial')
  await register('initial')
  return { root, fi, push, register, request, choices, started }
}

test('撤回后按新包筛选单任务、融合包和复测，不能用旧参数夹带已撤回桩点', async t => {
  const { push, register, request, choices, started } = await fixture(t)
  await push('partial', ['W'])
  const waiting = await choices()
  assert.match(waiting.tasks[0].issue, /重新构建/)
  assert.match(waiting.builds.find(b => b.id === 'initial').issue, /最新构建/)
  for (const input of [start, combined('partial'), preview('partial', 'W'), { ...start, fault_injection_build_id: 'initial' }]) {
    assert.equal((await request(input)).status, 409)
  }
  await register('partial')
  const ready = await choices()
  assert.deepEqual(ready.tasks.map(t => [t.issue, t.point_count, t.case_count]), [['', 1, 1]])
  for (const input of [combined('initial'), preview('partial', 'R'), preview('partial', 'RW'),
    { ...start, fault_injection_build_id: 'partial', case_keys: ['RW'] }]) {
    assert.equal((await request(input)).status, 409)
  }
  assert.equal(started.length, 0)
  assert.deepEqual((await request(preview('partial', 'W'))).body.points, ['W'])
  for (const input of [start, combined('partial'), { ...start, fault_injection_build_id: 'partial', case_keys: ['W'] }]) {
    const res = await request({ ...input, targets: [{ target_key: 'R' }], marker_strings: ['MARK_R'],
      points: [{ id: 'R' }], profiles: [{ case_key: 'R' }] })
    assert.equal(res.status, 202, res.body.error)
    const job = started.at(-1)
    assert.equal(job.fault_injection_build_id, 'partial')
    assert.deepEqual(job.points.map(p => p.id), ['W'])
    assert.deepEqual(job.profiles.map(p => p.case_key), ['W'])
    assert.deepEqual(job.targets.map(row => row.case_key), ['W'])
    assert.deepEqual(job.marker_strings, ['COMMON', 'SHARED', 'MARK_W'])
  }
})

test('全部撤回后旧包不可启动，恢复全部桩点后仍需新包，历史包信息不变', async t => {
  const { fi, root, push, register, request, choices, started } = await fixture(t)
  await push('empty', [])
  assert.match((await choices()).tasks[0].issue, /全部撤回/)
  for (const input of [start, combined('initial'), preview('initial', 'W')]) assert.equal((await request(input)).status, 409)
  await push('restored', ['R', 'W'], 'restore')
  assert.equal((await request(start)).status, 409)
  await register('restored')
  assert.equal((await request(preview('initial', 'R'))).status, 409)
  assert.equal((await request(combined('initial'))).status, 409)
  assert.equal(started.length, 0)
  assert.equal((await request(start)).status, 202)
  assert.equal(started[0].fault_injection_build_id, 'restored')
  assert.deepEqual(started[0].targets.map(row => row.case_key), ['R', 'W', 'RW'])
  const task = await fi.read(root, ref.run_id, ref.task_id)
  assert.equal(task.build_metadata.initial.package_id, 'package-initial')
  assert.equal(task.build_metadata.restored.package_id, 'package-restored')
})

test('跨仓变更中断或推送未确认时禁用核验，确认完成后仅接受修复后的新包', async t => {
  const { fi, root, push, register, request, choices, started } = await fixture(t)
  await push('partial', ['W'])
  const dir = await fi.buildDirectory(root, 'partial')
  const build = await fi.readBuild(root, 'partial')
  for (const first of [{ pushed: true }, { pushed: false, push_result: 'unconfirmed' }]) {
    await fi.saveBuild(dir, { ...build, status: 'failed', repositories: [first, { pushed: false }] })
    assert.match((await choices()).tasks[0].issue, /未全部确认/)
    assert.equal((await request(start)).status, 409)
    assert.equal((await request(combined('initial'))).status, 409)
  }
  assert.equal(started.length, 0)
  await push('resumed', ['W'])
  await register('resumed')
  assert.equal((await request(start)).status, 202)
  assert.equal(started[0].fault_injection_build_id, 'resumed')
})

test('最新构建的有效桩点传入真机预检、核验执行器和持久化任务', async t => {
  let received
  const live = new LiveVerificationService({
    environments: { get: async () => ({ id: 'lab', name: '模拟阵列', array: { ip: '192.0.2.8' } }) },
    ssh: { exec: async (_, command) => ({ success: true, exit_code: 0,
      stdout: command.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'OK:COMMON\nOK:SHARED\nOK:MARK_W\n' }) },
    runWorker: async ({ inputPath }) => {
      received = JSON.parse(await readFile(inputPath, 'utf8'))
      return { summary: '预检回执', items: [{ target_key: 'W', verdict: 'not_triggered', hits: 'W=0', evidence_command_ids: ['cmd-0001'] }] }
    },
  })
  const { root, push, register, request } = await fixture(t, live)
  await push('partial', ['W'])
  await register('partial')
  const res = await request({ ...start, environment_id: 'lab', target_binary: '/opt/io' })
  assert.equal(res.status, 202, res.body.error)
  const id = res.body.task.id
  await [...live.active.values()].find(entry => entry.verifyId === id)?.done
  const { task, transcript } = await live.get(root, id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.fault_injection_build_id, 'partial')
  assert.deepEqual(task.targets.map(t => [t.case_key, t.point_ids]), [['W', ['W']]])
  assert.deepEqual(received.profiles.map(p => p.case_key), ['W'])
  assert.deepEqual(received.points.map(p => p.id), ['W'])
  const grep = transcript.find(step => step.command.includes('grep -aFq'))
  assert.match(grep.command, /SHARED.*MARK_W/)
  assert.doesNotMatch(grep.command, /MARK_R/)
})
