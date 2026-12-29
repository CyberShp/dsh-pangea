import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { FaultInjectionService } from '../src/fault-injection.js'
import { liveVerificationRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { createHash } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { BuildAutomation } from '../src/build-automation.js'

const members = [{ run_id: 'run1', task_id: 'io' }, { run_id: 'run2', task_id: 'net' }]
const start = { action: 'start', mode: 'fault_injection', environment_id: 'lab', target_binary: '/opt/io',
  fault_injection_build_id: 'delivery' }
const one = { ...start, run_id: 'run1', fault_injection_task_id: 'io', case_keys: ['io'] }

async function fixture(t) {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'live-package-')))
  const root = path.join(base, 'workspace'), home = path.join(base, 'dsh')
  await mkdir(root); await mkdir(home)
  const fi = new FaultInjectionService()
  const repo = { repo_id: 'device', branch: 'qa/test', commit: 'a'.repeat(40) }
  await fi.saveBuild(await fi.buildDirectory(root, 'delivery'), {
    id: 'delivery', status: 'pushed', items: members, created_at: '2026-10-01T12:00:00Z',
    repositories: [{ ...repo, remote_branch: repo.branch, pushed: true }],
  })
  for (const { run_id, task_id } of members) {
    await fi.save(await fi.directory(root, run_id, task_id), {
      id: task_id, run_id, status: 'pushed', case_keys: [task_id], cases: [{ case_key: task_id }],
      verification: [], repositories: [], result: {
        delivery: { marker_strings: ['MARK'] }, points: [{ id: task_id, marker_strings: [task_id] }],
        profiles: [{ case_key: task_id, point_ids: [task_id] }],
      },
    })
  }
  const payload = Buffer.from('test firmware')
  const artifact = { package_id: 'same-name', artifact_ref: 'ci-01', package_sha256: createHash('sha256').update(payload).digest('hex') }
  const skill = { id: 'f'.repeat(64), kind: 'skill', name: 'test-skill', fetch: true, tools: ['start', 'status', 'artifacts'] }
  const ci = new BuildAutomation({
    emit() {},
    async serial(event, req) {
      if (event === 'pangea/build-providers') return [skill]
      if (event === 'pangea/build-fetch') {
        await appendFile(req.target, payload)
        return { complete: true }
      }
      assert.equal(event, 'pangea/build-invoke')
      const { build_id, request_id } = req.input
      const common = { build_id, request_id, job_id: 'job-' + request_id }
      if (req.action === 'artifacts') return { ...common, repositories: [repo], artifacts: [artifact] }
      return { ...common, state: req.action === 'start' ? 'queued' : 'succeeded' }
    },
  }, fi, { home, root })
  let finish
  const hold = new Promise(resolve => { finish = resolve })
  const inputs = []
  const live = new LiveVerificationService({
    resolveBuildPackage: (root, receipt) => ci.resolveBuildPackage(root, receipt),
    environments: { get: async () => ({ id: 'lab', name: '模拟阵列', array: { ip: '192.0.2.45' } }) },
    ssh: { exec: async (_, cmd) => ({ success: true, exit_code: 0,
      stdout: cmd.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'OK:MARK\nOK:io\nOK:net\n' }) },
    runWorker: async ({ inputPath }) => {
      const input = JSON.parse(await readFile(inputPath, 'utf8'))
      inputs.push(input)
      await hold
      return { summary: '完成', items: input.targets.map(({ target_key }) => ({
        target_key, verdict: 'not_triggered', hits: '0', evidence_command_ids: ['cmd-0001'],
      })) }
    },
  })
  ci.verifications = live
  t.after(async () => { finish(); await live.dispose(); await ci.stop(); await fi.dispose(); await rm(base, { recursive: true, force: true }) })
  const request = async data => {
    const get = typeof data === 'string'
    const req = Object.assign(Readable.from(get ? [] : [JSON.stringify(data)]), {
      method: get ? 'GET' : 'POST', url: get ? data : '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(status) { this.status = status }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, live, fi, {}, { resolveRoot: async () => root, readRun: async () => ({}) })
    assert.equal(res.status, get ? 200 : 202, res.body.error)
    return res.body
  }
  const send = input => ci.request(root, input)
  const { revision } = await send({ action: 'pipeline-bind', revision: '0', binding: {
    provider_id: skill.id, tools: Object.fromEntries(skill.tools.map(key => [key, key])),
    allow_agent: false, poll_seconds: 60, timeout_minutes: 10,
  } })
  const build = async (previous = '') => {
    const scope = { ...members[0], build_id: 'delivery', revision }
    const { job } = await send({ ...scope, action: 'pipeline-start', request_id: previous })
    await send({ ...scope, action: 'pipeline-refresh', request_id: job.request_id })
    for (let i = 0; i < 200; i++) {
      const row = (await send({ view: 'pipeline-packages' })).packages.find(x => x.request_id === job.request_id)
      if (row?.state === 'ready') return row
      if (row?.state === 'failed') assert.fail(row.message)
      await wait(10)
    }
    assert.fail('构建包未完成取包')
  }
  const done = async () => { finish(); await Promise.all([...live.active.values()].map(x => x.done)) }
  return { root, fi, live, send, request, build, inputs, done }
}

test('单条复测、整任务和跨 Run 融合包锁定相同初始请求，同名重建不改归属，清理后释放', async t => {
  const { root, live, request, build, send, inputs, done } = await fixture(t)
  const first = await build()
  const newer = await build(first.request_id)
  assert.notEqual(newer.path, first.path)
  const scoped = await request('/?view=case-scope&run_id=run1&fault_injection_task_id=io&fault_injection_build_id=delivery&case_key=io')
  assert.equal(scoped.build_package.request_id, first.request_id)
  const preview = await request('/?view=build-package&fault_injection_build_id=delivery')
  assert.deepEqual(preview.build_package, scoped.build_package)
  const { task } = await request({ ...one, build_package: newer, local_package: { path: 'forged' } })
  assert.equal(task.local_package.path, first.path)
  assert.equal(task.build_package.state_at_start, 'ready')
  assert.equal(live.isBuildPackageInUse(root, first), true)
  assert.equal(live.isBuildPackageInUse(root, newer), false)
  await assert.rejects(send({ action: 'pipeline-package-delete', id: first.id }), /核验/)
  await done()
  assert.equal(live.isBuildPackageInUse(root, first), false)
  assert.equal(inputs[0].build_package.request_id, first.request_id)
  assert.ok(!JSON.stringify(inputs).includes(first.path))
  const { case_keys, ...whole } = one
  const full = await request(whole)
  assert.equal(full.task.local_package.path, first.path)
  await done()
  const batch = await request(start)
  assert.equal(batch.task.targets.length, 2)
  assert.equal(batch.task.local_package.path, first.path)
  await done()
  await send({ action: 'pipeline-package-delete', id: first.id })
  const detail = await live.get(root, task.id)
  assert.equal(detail.task.local_package.state, 'missing')
  assert.equal(detail.task.local_package.path, undefined)
  assert.equal(detail.task.build_package.request_id, first.request_id)
  assert.equal(detail.task.build_package.state_at_start, 'ready')
  assert.equal((await request(one)).task.local_package.state, 'missing')
  await done()
})

test('手工登记和融合出包登记不一致时不阻断启动，回写不能落到另一个包', async t => {
  const { root, live, fi, build, request, done } = await fixture(t)
  const first = await build()
  const res = await request(one)
  await done()
  await fi.recordVerification(root, 'run1', 'io', { build_id: 'delivery', build: { package_id: 'manual' } })
  await assert.rejects(fi.recordVerification(root, 'run1', 'io', { build_id: 'delivery' }, {
    sourceVerifyId: res.task.id, syncOnly: true, verifiedPackage: res.task.build_package,
  }), /当前登记不一致/)
  const manual = await request({ ...one, build_package: first })
  assert.equal(manual.task.build_package, undefined)
  await done()
  const mixed = await request(start)
  assert.equal(mixed.task.local_package.state, 'conflict')
  assert.equal(mixed.task.local_package.path, undefined)
  assert.equal(live.isBuildPackageInUse(root, first), false)
  await done()
})

test('启动查询未返回时已保护原包，启动失败时释放，索引不可用不阻断已有核验', async t => {
  const { root, live, build, request, done } = await fixture(t)
  const row = await build()
  let checked = false
  live.resolveBuildPackage = async () => { checked = live.isBuildPackageInUse(root, row); throw new Error('not mounted') }
  await assert.rejects(live.start({ mode: 'fault_injection', dataRoot: root },
    { buildPackage: row }), /选择目标真机环境/)
  assert.ok(checked)
  assert.equal(live.isBuildPackageInUse(root, row), false)
  const running = await request(one)
  assert.equal(running.task.local_package.state, 'missing')
  assert.equal(running.task.build_package.request_id, row.request_id)
  await done()
})
