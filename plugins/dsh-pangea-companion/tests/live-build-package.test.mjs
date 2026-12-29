import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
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
    withVerifiedBuildPackage: (root, receipt, consume) => ci.withVerifiedBuildPackage(root, receipt, consume),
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
  const request = async (data, status) => {
    const get = typeof data === 'string'
    const req = Object.assign(Readable.from(get ? [] : [JSON.stringify(data)]), {
      method: get ? 'GET' : 'POST', url: get ? data : '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(status) { this.status = status }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, live, fi, {}, { resolveRoot: async () => root, readRun: async () => ({}) })
    assert.equal(res.status, status ?? (get ? 200 : 202), res.body.error)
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
  return { root, fi, live, ci, send, request, build, inputs, done }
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
  assert.equal(manual.task.build_package.manual, true)
  assert.equal(manual.task.build_package.package_id, 'manual')
  assert.equal(manual.task.build_package.package_sha256, '')
  assert.equal(manual.task.local_package.state, 'manual')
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

test('烧包前复核和人工部署只认原任务回执，持锁期间阻止并发使用，核验完成不能直接记通过', async t => {
  const { root, fi, live, request, build, send, done } = await fixture(t)
  const first = await build()
  const newer = await build(first.request_id)
  const { build_package } = await request('/?view=build-package&fault_injection_build_id=delivery')
  const check = { ...start, action: 'check-burn', build_package, path: newer.path }
  const row = async () => (await send({ view: 'pipeline-packages' })).packages.find(x => x.id === first.id)
  for (const wrong of [newer, ...['build_id','job_id','request_id','package_id','package_sha256'].map(key => ({ ...build_package, [key]: '' }))]) {
    assert.match((await request({ ...check, build_package: wrong }, 409)).error, /登记不一致/)
  }
  const { checked } = await request(check, 200)
  assert.equal(checked.request_id, first.request_id)
  assert.equal(checked.environment_id, 'lab')
  assert.equal(checked.path, undefined)
  assert.equal((await row()).deployment, undefined)
  await live.withBurnPackage(root, fi, { ...one, build_package }, async file => {
    assert.equal(file.path, undefined)
    assert.equal(file.job_id, first.job_id)
    assert.equal((await row()).in_use, true)
    await assert.rejects(send({ action: 'pipeline-package-delete', id: first.id }), /使用/)
    await request(check, 409)
    await request(one, 409)
    const chunks = []
    for await (const chunk of file.stream()) chunks.push(chunk)
    assert.equal(Buffer.concat(chunks).toString(), 'test firmware')
  })
  const registration = { ...check, action: 'register-deployment', confirmed: true, target_key: checked.target_key }
  await request({ ...registration, confirmed: false }, 409)
  await request({ ...registration, target_key: 'other' }, 409)
  const { deployment } = await request(registration, 200)
  assert.equal(deployment.source, 'manual')
  assert.equal((await row()).deployment.at, deployment.at)
  assert.equal((await row()).verification, undefined)
  const { task } = await request(one)
  await request(check, 409)
  await done()
  assert.equal((await row()).verification, undefined)
  const record = await live.readRecord(root, task.id)
  await live.confirmRecord({ dataRoot: root, verifyId: task.id, verdicts: record.draft_verdicts })
  assert.equal((await row()).verification.passed, false)
  await send({ action: 'pipeline-package-delete', id: first.id })
  await request(check, 409)
  const missing = await row()
  assert.equal(missing.state, 'missing')
  assert.equal(missing.deployment.at, deployment.at)
  assert.equal(missing.verification.id, task.id)
  const restored = await new LiveVerificationService().packageProgress(root)
  assert.equal(restored.get(first.request_id).deployment.at, deployment.at)
  assert.equal(restored.get(first.request_id).verification.id, task.id)
  assert.equal(restored.has(newer.request_id), false)
})

test('烧包前重读 verified 索引，现场复算时拦截同大小篡改，拒绝继续登记', async t => {
  const { ci, request, build, send } = await fixture(t)
  const first = await build()
  const check = { ...one, action: 'check-burn', build_package: first }
  const index = ci.packages.indexFile(first.id)
  const saved = JSON.parse(await readFile(index, 'utf8'))
  assert.equal(saved.state, 'verified')
  for (const patch of [{ state: 'remote' }, { job_id: 'bad' }, { actual_size: 1 }]) {
    await writeFile(index, JSON.stringify({ ...saved, ...patch }))
    await request(check, 409)
  }
  await writeFile(index, JSON.stringify(saved))
  const { checked } = await request(check, 200)
  await writeFile(first.path, 'fake firmware')
  const failure = await request({ ...check, action: 'register-deployment', confirmed: true, target_key: checked.target_key }, 409)
  assert.match(failure.error, /SHA-256/)
  const [row] = (await send({ view: 'pipeline-packages' })).packages
  assert.equal(row.state, 'missing')
  assert.equal(row.deployment, undefined)
})

test('部署和真机通过须对应同一设备，归档修订和重新部署不复用旧的通过结论', async t => {
  const { root, live, request, build, send } = await fixture(t)
  const first = await build()
  const check = { ...start, action: 'check-burn', build_package: first }
  const { checked } = await request(check, 200)
  const register = { ...check, action: 'register-deployment', confirmed: true, target_key: checked.target_key }
  await request(register, 200)
  const row = async () => (await send({ view: 'pipeline-packages' })).packages[0]
  const record = {
    id: 'lv-fixture', mode: 'fault_injection', build_package: first, fault_injection_build_id: first.build_id,
    environment: { id: 'lab', array_ip: '192.0.2.46' }, created_at: new Date().toISOString(),
    status: 'confirmed', confirmed_at: new Date().toISOString(), preflight: { ok: true }, cleanup: { status: 'ok' },
    targets: [{ target_key: 'io' }], confirmed_verdicts: [{ target_key: 'io', verdict: 'excluded' }],
  }
  await live.saveRecord(root, record)
  assert.equal((await row()).verification, undefined)
  assert.equal((await row()).environments.length, 2)
  record.environment.array_ip = '192.0.2.45'
  await live.saveRecord(root, record)
  assert.equal((await row()).verification.passed, true)
  record.confirmed_verdicts[0].verdict = 'confirmed'
  await live.saveRecord(root, record)
  assert.equal((await row()).verification.passed, false)
  await request(register, 200)
  assert.equal((await row()).verification, undefined)
})

test('长时间复核期间任务改绑时不会交出旧文件，包状态刷新不会回收后台核验任务', async t => {
  const { root, fi, live, request, build, send } = await fixture(t)
  const row = await build()
  const consume = live.withVerifiedBuildPackage
  live.withVerifiedBuildPackage = (base, receipt, use) => consume(base, receipt, async file => {
    await fi.recordVerification(root, 'run1', 'io', { build_id: 'delivery', build: { package_id: 'other' } })
    return use(file)
  })
  await request({ ...one, action: 'check-burn', build_package: row }, 409)
  assert.equal(live.busy(), false)
  assert.deepEqual(live.getLocks(), {})
  await live.saveRecord(root, { id: 'pending', status: 'running', mode: 'fault_injection', build_package: row })
  live.packageCache.clear()
  await send({ view: 'pipeline-packages' })
  const pending = path.join(root, '.pangea', 'live-verification', 'pending', 'record.json')
  assert.equal(JSON.parse(await readFile(pending, 'utf8')).status, 'running')
})

test('人工补放原包后走同一烧包复核，错包不准入，部署记录与本地来源独立', async t => {
  const { build, send, request } = await fixture(t)
  const row = await build()
  const { build_package } = await request('/?view=build-package&fault_injection_build_id=delivery')
  const input = { ...start, action: 'check-burn', build_package }
  const { settings } = await send({ view: 'pipeline-packages' })
  await send({ action: 'pipeline-package-delete', id: row.id })
  await writeFile(path.join(settings.inbox, 'other.bin'), 'fake firmware')
  await send({ action: 'pipeline-package-scan' })
  await request(input, 409)
  await writeFile(path.join(settings.inbox, 'arbitrary.bin'), 'test firmware')
  await send({ action: 'pipeline-package-scan' })
  const [manual] = (await send({ view: 'pipeline-packages' })).packages
  assert.equal(manual.id, row.id)
  assert.equal(manual.source, 'manual')
  assert.equal(manual.deployment, undefined)
  const { checked } = await request(input, 200)
  assert.equal(checked.request_id, row.request_id)
  assert.equal(checked.job_id, row.job_id)
  assert.equal(checked.package_sha256, row.package_sha256)
  assert.equal((await send({ view: 'pipeline-packages' })).packages[0].deployment, undefined)
})

test('手工包按核验时的登记回写，同名换摘要及仅有包号时均拒绝旧回执', async t => {
  const { root, fi, request, done } = await fixture(t)
  const register = (id, sha = '') => fi.recordVerification(root, 'run1', 'io', {
    build_id: 'delivery', build: { package_id: id, package_sha256: sha },
    verification: { case_key: 'io', result: 'not_run' },
  })
  const sync = task => fi.recordVerification(root, 'run1', 'io', {
    build_id: 'delivery', verification: { case_key: 'io', result: 'passed', hits: 'io=1', notes: '已恢复读取，IOPS 1280' },
  }, { sourceVerifyId: task.id, syncOnly: true, verifiedPackage: task.build_package })
  const { summarizeRunVerifications } = await import('../src/fault-injection-summary.js')
  const stats = async () => (await summarizeRunVerifications(root, 'run1')).injection_counts.passed
  await register('same', 'a'.repeat(64))
  const a = (await request(one)).task
  await done()
  assert.equal(a.build_package.package_sha256, 'a'.repeat(64))
  await register('same', 'b'.repeat(64))
  await assert.rejects(sync(a), /当前登记不一致/)
  assert.equal(await stats(), 0)
  const b = (await request(one)).task
  await done()
  await sync(b)
  assert.equal(await stats(), 1)
  const oldPass = (await fi.read(root, 'run1', 'io')).verification.at(-1)
  await assert.rejects(fi.recordVerification(root, 'run1', 'io', {
    build_id: 'delivery', build: { package_id: 'only-id' }, verification: oldPass,
  }), /其他构建包/)
  await fi.recordVerification(root, 'run1', 'io', { build_id: 'delivery', build: { package_id: 'only-id' } })
  assert.equal(await stats(), 0, '换包即使没有同时回填未测也不能继承旧包成绩')
  const c = (await request(one)).task
  await done()
  await register('other')
  await register('only-id')
  await assert.rejects(sync(c), /当前登记不一致/)
  const mixed = (await request(start)).task
  await done()
  assert.equal(mixed.build_package.state, 'conflict')
  await assert.rejects(sync(mixed), /当前登记不一致/)
  assert.equal(await stats(), 0)
})
