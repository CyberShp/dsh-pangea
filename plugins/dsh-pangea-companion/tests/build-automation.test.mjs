import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BuildAutomation } from '../src/build-automation.js'
import { FaultInjectionService } from '../src/fault-injection.js'
import { buildTool } from '../src/index.js'

const item = { run_id: 'analysis-a', task_id: 'point-a' }
const scope = { ...item, build_id: 'delivery' }
const provider = { id: 'f'.repeat(64), kind: 'mcp', name: 'mock', tools: ['begin', 'lookup', 'read', 'stop'] }
const binding = { provider_id: provider.id, allow_agent: false, timeout_minutes: 5, poll_seconds: 60,
  tools: { start: 'begin', status: 'lookup', artifacts: 'read', cancel: 'stop' } }
const repos = [{ repo_id: 'storage', branch: 'qa/branch', commit: 'a'.repeat(40) }]
const artifact = { package_id: 'verified', package_sha256: 'c'.repeat(64), artifact_ref: 'ci-001' }

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'automation-')))
  const home = join(base, 'profile'), root = join(base, 'workspace')
  await mkdir(home); await mkdir(root)
  const service = new FaultInjectionService()
  const build = { id: scope.build_id, status: 'pushed', items: [item], created_at: '2026-01-01T11:00:00Z',
    repositories: [{ repo_id: 'storage', remote_branch: 'qa/branch', commit: 'b'.repeat(40),
      confirmed_tip: repos[0].commit, pushed: true, source_path: '/private/checkout' }] }
  const saveBuild = async (b = build) => service.saveBuild(await service.buildDirectory(root, b.id), b)
  await saveBuild()
  const dir = await service.directory(root, item.run_id, item.task_id)
  const task = { id: item.task_id, run_id: item.run_id, case_keys: [], status: 'pushed', verification: [] }
  await service.save(dir, task)
  const calls = []
  const ctx = {
    emit() {},
    async serial(event, call) {
      if (event === 'pangea/build-providers') return [provider]
      assert.equal(event, 'pangea/build-invoke')
      calls.push(call)
      const { input, action } = call
      const result = { job_id: 'ci-001', build_id: input.build_id, request_id: input.request_id, secret: 'never-project' }
      if (action === 'start') Object.assign(result, { state: 'queued' })
      else if (action === 'artifacts') Object.assign(result, { repositories: repos, artifacts: [{ ...artifact, raw_url: 'never-project' }] })
      else Object.assign(result, { state: action === 'status' ? 'succeeded' : 'cancelled' })
      return ctx.intercept ? ctx.intercept(action, result) : result
    },
  }
  const scheduler = new BuildAutomation(ctx, service, { home, root })
  t.after(async () => { await scheduler.stop(); await service.dispose(); await rm(base, {recursive:true, force:true}) })
  const send = input => scheduler.request(root, { ...scope, ...input })
  const bind = async value => send({ action: 'pipeline-bind', binding: value, revision: (await scheduler.config()).revision })
  const { revision } = await bind(binding)
  const start = async (request_id = '') => (await send({ action: 'pipeline-start', request_id, revision })).job
  const act = async (job, op = 'refresh') => (await send({ action: 'pipeline-' + op, request_id: job.request_id })).job
  const read = async () => JSON.parse(await readFile(join(dir, 'task.json'), 'utf8'))
  return { home, root, send, bind, start, act, calls, ctx, scheduler, service, task, dir, read, build, saveBuild }
}

test('提交前写入请求号，双击不重复，超时后复用原请求，回执只保留白名单', async t => {
  const f = await fixture(t)
  f.ctx.intercept = async action => {
    assert.equal(action, 'start')
    assert.equal((await f.scheduler.history(scope.build_id))[0].state, 'submitting')
    throw new Error('never-project')
  }
  const pair = await Promise.allSettled([f.start(), f.start()])
  assert.equal(pair.filter(row => row.status === 'fulfilled').length, 1)
  const paused = pair.find(row => row.status === 'fulfilled').value
  assert.equal(paused.state, 'paused')
  assert.equal(f.calls.length, 1)
  assert.deepEqual(f.calls[0].input, { version: 1, build_id: 'delivery', request_id: paused.request_id, repositories: repos })
  delete f.ctx.intercept
  const queued = await f.act(paused, 'resume')
  assert.deepEqual(f.calls[0].input, f.calls[1].input)
  assert.equal(queued.state, 'queued')
  const final = await f.act(queued)
  assert.deepEqual(final.artifacts, [artifact])
  assert.equal(final.registered, true)
  assert.deepEqual((await f.read()).build.commits, [{repo_id:'storage',commit:repos[0].commit}])
  assert.doesNotMatch(JSON.stringify([paused, await f.read(), await f.scheduler.history(scope.build_id)]), /never-project|private\/checkout/)
  const next = await f.start(queued.request_id)
  assert.notEqual(next.request_id, queued.request_id)
  await assert.rejects(f.act(queued, 'cancel'))
  assert.equal((await f.act(next, 'cancel')).state, 'cancelled')
  assert.equal((await f.read()).build.auto_request_id, queued.request_id)
})

for (const fault of ['wrong job', 'wrong request', 'wrong version', 'duplicate repo', 'bad hash', 'untrusted ref', 'moved manifest']) {
  test('拒绝错配回执且不发包 ' + fault, async t => {
    const f = await fixture(t)
    const job = await f.start()
    if (fault === 'moved manifest') {
      f.build.repositories[0].confirmed_tip = '0'.repeat(40)
      await f.saveBuild()
    }
    f.ctx.intercept = (action, row) => {
      if (fault === 'wrong job') row.job_id = 'another'
      if (fault === 'wrong request') row.request_id = 'unknown'
      if (action === 'artifacts') {
        if (fault === 'wrong version') row.repositories = [{...repos[0], commit:'b'.repeat(40)}]
        if (fault === 'duplicate repo') row.repositories = [...repos, ...repos]
        if (fault === 'bad hash') row.artifacts[0].package_sha256 = 'X'
        if (fault === 'untrusted ref') row.artifacts[0].artifact_ref = 'https://invalid/?token=never-project'
      }
      return row
    }
    const result = await f.act(job)
    assert.equal(result.state, 'mismatch')
    assert.equal((await f.read()).build_metadata, undefined)
    assert.doesNotMatch(JSON.stringify(result), /never-project/)
  })
}

test('迟到的成功包无权更新新出包、人工登记或过去的核验记录', async t => {
  const f = await fixture(t)
  const first = await f.start()
  await f.service.save(f.dir, { ...f.task, build_metadata: { delivery: { package_id: 'manual' } }, verification: [{result:'failed'}] })
  assert.equal((await f.act(first)).registered, false)
  assert.equal((await f.read()).build_metadata.delivery.package_id, 'manual')
  assert.deepEqual((await f.read()).verification, [{result:'failed'}])
  await f.service.save(f.dir, f.task)
  const second = await f.start(first.request_id)
  await f.saveBuild({ ...f.build, id: 'newer', created_at: '2026-12-01T00:00:00Z' })
  const result = await f.act(second)
  assert.equal(result.state, 'succeeded')
  assert.equal(result.registered, false)
  assert.equal((await f.read()).build_metadata, undefined)
  await assert.rejects(f.start(second.request_id), /失效|替换/)
})

test('配置并发写、跨目录、伪造工具、错误任务均拒绝；撤销后不调用，恢复后沿用任务号', async t => {
  const f = await fixture(t)
  await assert.rejects(f.send({ action: 'pipeline-bind', revision: 'old', binding }))
  await assert.rejects(f.scheduler.request(f.home, { view:'pipeline-config' }))
  await assert.rejects(f.bind({ ...binding, tools: { ...binding.tools, start: 'arbitrary' } }))
  await assert.rejects(f.send({ view:'pipeline-jobs', task_id:'other' }))
  const job = await f.start()
  await f.bind(null)
  await f.scheduler.serial('job:delivery', () => f.scheduler.advance('delivery'))
  assert.equal((await f.scheduler.history('delivery'))[0].state, 'paused')
  assert.equal(f.calls.length, 1)
  await f.bind(binding)
  assert.equal((await f.act(job, 'resume')).registered, true)
  assert.equal(f.calls.filter(c => c.action === 'start').length, 1)
})

test('跟踪超时只暂停，平台失败不登记', async t => {
  const f = await fixture(t)
  const first = await f.start()
  const jobs = await f.scheduler.history(scope.build_id)
  jobs[0].deadline = 0
  await f.scheduler.persist(jobs)
  assert.equal((await f.act(first)).state, 'paused')
  assert.equal(f.calls.length, 1)
  f.ctx.intercept = (_, row) => ({ ...row, state: 'failed' })
  assert.equal((await f.act(first, 'resume')).state, 'failed')
  assert.equal((await f.read()).build_metadata, undefined)
})

test('关闭自动启动仍可查看当前分析的本地出包和进度，不能代为提交或跨会话读取', async t => {
  const f = await fixture(t)
  const task = { deleted_at:null, run_id:item.run_id, data_root:f.root, conversations:[{session_id:'assistant',kind:'assistant'}] }
  const tool = buildTool({getBySession: async () => task}, f.scheduler)
  const call = (action, id = 'assistant') => tool.execute({action, build_id:scope.build_id}, {agent:{id, session:{id, header:{}}}})
  assert.equal((await call('list')).builds.length, 1)
  assert.equal((await call('status')).state, 'not_started')
  await assert.rejects(call('list', 'unbound'), /讨论助手/)
  await assert.rejects(call('status', 'unbound'), /讨论助手/)
  await assert.rejects(call('start'), /未开启 Agent 自动启动构建/)
  assert.deepEqual(f.calls, [])
  await f.bind({...binding, allow_agent:true})
  await assert.rejects(call('start','unbound'), /讨论助手/)
  await assert.rejects(tool.execute({action:'start'}, {agent:{id:'sub',session:{id:'assistant'}}}))
  assert.equal((await call('list')).builds.length, 1)
  assert.equal((await call('status')).state, 'not_started')
  const result = await call('start')
  assert.equal(result.state, 'queued')
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
  assert.deepEqual(await call('start'), result)
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0].agent, true)
  assert.equal((await call('status')).job_id, result.job_id)
  f.build.items.push({run_id:'analysis-b',task_id:'point-a'})
  await f.saveBuild()
  await assert.rejects(call('start'), /跨分析/)
  await f.bind(binding)
  assert.equal((await call('status')).job_id, result.job_id)
  assert.equal(f.calls.length, 1)
})

test('同版本重建只保留历史，核验继续关联原产物和提交', async t => {
  const f = await fixture(t)
  const a = await f.start()
  assert.equal((await f.act(a)).registered, true)
  const b = await f.start(a.request_id)
  f.ctx.intercept = (action, row) => {
    if (action === 'artifacts') row.artifacts[0].package_id = 'new'
    return row
  }
  const next = await f.act(b)
  assert.equal(next.registered, false)
  assert.equal(next.artifacts[0].package_id, 'new')
  assert.equal((await f.read()).build.auto_request_id, a.request_id)
  await f.service.recordVerification(f.root, item.run_id, item.task_id, { build_id:'delivery', build:{build_id:'delivery'} })
  assert.equal((await f.read()).build.commits[0].commit, repos[0].commit)
})

test('中途写入失败，恢复仅重放已校验并固化的产物', async t => {
  const f = await fixture(t)
  const job = await f.start()
  const register = f.service.registerPipelinePackage.bind(f.service)
  f.service.registerPipelinePackage = async () => { throw new Error('write failed') }
  const paused = await f.act(job)
  assert.equal(paused.state, 'paused')
  f.service.registerPipelinePackage = register
  assert.equal((await f.act(paused, 'resume')).registered, true)
  assert.equal(f.calls.filter(c => c.action === 'artifacts').length, 1)
  assert.equal((await f.read()).build.auto_request_id, job.request_id)
})
