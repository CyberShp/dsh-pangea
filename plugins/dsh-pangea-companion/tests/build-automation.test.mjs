import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFile, mkdtemp, mkdir, realpath, writeFile, readFile, rm, symlink, utimes } from 'node:fs/promises'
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

test('按原完整摘要升级旧绑定，修改说明仍可跟踪，脚本变化或同名冒用均不匹配', async t => {
  const f = await fixture(t)
  const skill = {kind:'skill',name:'ci',id:'1'.repeat(64),legacy_id:'2'.repeat(64),fetch:true,tools:['start','status','artifacts']}
  const transfer = {...skill,name:'download',id:'3'.repeat(64),legacy_id:'4'.repeat(64),fetch_only:true,tools:[]}
  const old = {revision:'original',binding:{...binding,provider_id:skill.legacy_id,provider:skill.name,
    kind:'skill',tools:{start:'start',status:'status',artifacts:'artifacts'}},
    fetch_binding:{mode:'skill',provider_id:transfer.legacy_id,provider:transfer.name}}
  await writeFile(join(f.scheduler.dir,'binding.json'),JSON.stringify(old))
  const serial = f.ctx.serial
  f.ctx.serial = (event,data) => event === 'pangea/build-providers' ? [skill,transfer] : serial(event,data)
  await f.scheduler.upgradeProtocolBindings()
  const config = await f.scheduler.config()
  assert.equal(config.binding.protocol_id,skill.id)
  assert.equal(config.fetch_binding.protocol_id,transfer.id)
  assert.equal(config.revision,'original')
  assert.equal((await f.scheduler.guard())[1].protocol_id,transfer.id)
  const job = (await f.send({action:'pipeline-start',revision:config.revision,request_id:''})).job
  skill.legacy_id='5'.repeat(64)
  transfer.legacy_id='6'.repeat(64)
  assert.equal((await f.scheduler.providers())[0].id, old.binding.provider_id)
  assert.ok(await f.scheduler.fetchAvailable(config.fetch_binding))
  assert.equal((await f.act(job)).state,'succeeded')
  assert.equal(f.calls.filter(c => c.action === 'start').length,1)
  skill.id = '7'.repeat(64)
  transfer.id = '8'.repeat(64)
  assert.notEqual((await f.scheduler.providers())[0].id, old.binding.provider_id)
  assert.equal(await f.scheduler.fetchAvailable(config.fetch_binding), false)
  await writeFile(join(f.scheduler.dir,'binding.json'),JSON.stringify(old))
  await f.scheduler.upgradeProtocolBindings()
  assert.deepEqual(await f.scheduler.config(),old)
})

for (const code of ['BUILD_BINDING_MISMATCH', 'BUILD_NOT_BOUND', 'INVALID_STATE_DIR']) {
  test('已提交的作业允许恢复原跟踪 ' + code, async t => {
    const f = await fixture(t)
    const job = await f.start()
    f.ctx.intercept = () => { throw Object.assign(new Error('never-project'), { code }) }
    const paused = await f.act(job)
    assert.equal(paused.state, 'paused')
    assert.equal(paused.error_code, code)
    assert.equal(paused.job_id, job.job_id)
    assert.doesNotMatch(paused.message, /never-project/)
    delete f.ctx.intercept
    const resumed = await f.act(paused, 'resume')
    assert.equal(resumed.state, 'succeeded')
    assert.equal(resumed.request_id, job.request_id)
    assert.deepEqual(f.calls.map(c => c.action), ['start', 'status', 'status', 'artifacts'])
  })
}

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

const payload = Buffer.from('a test package with a stable identity')
const checksum = createHash('sha256').update(payload).digest('hex')
async function transfers(t) {
  const f = await fixture(t)
  const skill = { id: 'a'.repeat(64), name: 'intranet-build', kind: 'skill', tools: ['start', 'status', 'artifacts'], fetch: true }
  const base = f.ctx.serial
  f.providers = [skill]
  f.providerQueries = []
  f.fetchId = skill.id
  f.downloads = []
  f.ctx.serial = async (event, call) => {
    if (event === 'pangea/build-providers') {
      f.providerQueries.push(call)
      return call?.fetch_provider ? f.providers.filter(p => p.name === call.fetch_provider) : f.providers
    }
    if (event !== 'pangea/build-fetch') return base(event, call)
    f.downloads.push(call)
    assert.equal(call.provider_id, f.fetchId)
    assert.equal(call.target.endsWith('.part'), true)
    assert.deepEqual(Object.keys(call.input).sort(), ['artifact_ref','build_id','job_id','offset','package_id','package_sha256','request_id'])
    if (f.transport) return f.transport(call)
    await appendFile(call.target, payload.subarray(call.input.offset))
    return { total_bytes: payload.length }
  }
  f.ctx.intercept = (action, receipt) => {
    if (action === 'artifacts') receipt.artifacts = [
      { ...artifact, package_sha256: checksum.toUpperCase(), file_name: '产品包 A.zip' },
      { ...artifact, package_id:'symbols', artifact_ref:'other', file_name:'../../escape', package_sha256:checksum },
    ]
    return receipt
  }
  await f.bind({ ...binding, provider_id: skill.id, tools: Object.fromEntries(skill.tools.map(k => [k,k])) })
  f.settings = () => f.send({ view:'pipeline-config' })
  f.bindFetch = async fetch_binding => f.send({ action:'pipeline-fetch-bind', fetch_binding,
    revision:(await f.scheduler.config()).revision })
  f.publish = async (request_id = '') => {
    const { revision } = await f.scheduler.config()
    const started = await f.send({ action:'pipeline-start', request_id, revision })
    const job = await f.act(started.job)
    assert.equal(job.state, 'succeeded')
    return job
  }
  f.list = async () => (await f.send({ view:'pipeline-packages' })).packages
  f.idle = async () => {
    while (f.scheduler.packages.active) await Promise.all([...f.scheduler.packages.running.values()].map(x => x.promise))
    return f.list()
  }
  f.op = (op, row, extra = {}) => f.send({ action:'pipeline-package-' + op, id:row.id, ...extra })
  f.config = (directory, auto_fetch = true) => f.send({ action:'pipeline-packages-config', directory, auto_fetch })
  return f
}

const fetchOnly = { id:'b'.repeat(64), name:'intranet-fetch', kind:'skill', tools:[], fetch:true, fetch_only:true }
const buildOnly = { id:'d'.repeat(64), name:'build-only', kind:'skill', tools:['start','status','artifacts'],
  main_package:{ include:'array', exclude:'array' } }
const ordinary = { id:'c'.repeat(64), name:'ordinary', kind:'skill', execution:'agent', fetch:true,
  tools:['start','status','artifacts','cancel'], agents:[{id:'one',label:'甲'}, {id:'two',label:'乙'}] }
const agentBinding = { ...binding, provider_id:ordinary.id, agent_provider:'one',
  tools:Object.fromEntries(ordinary.tools.map(action => [action,action])) }
const agentFetch = { mode:'skill', provider_id:ordinary.id, agent_provider:'two' }

test('兼容性提示按入口分流，禁用项即使带有合法 ID 也不可绑定，协议服务不接受前端伪造的 Agent 模式', async t => {
  const f = await transfers(t)
  const [protocol] = f.providers
  const issue = { kind:'issue', name:'broken', reason:'缺少脚本', id:'0'.repeat(64), secret:'never-project' }
  f.providers.push(ordinary, buildOnly, fetchOnly, provider, issue,
    { kind:'issue', name:'MCP', scope:'build', reason:'连接超时' },
    { kind:'issue', name:'下载', scope:'fetch', reason:'仅取包不可用' })
  const config = await f.settings()
  assert.deepEqual(config.providers, [protocol, ordinary, buildOnly, provider])
  assert.deepEqual(config.fetch_providers, [protocol, ordinary, fetchOnly])
  assert.deepEqual(config.build_issues.map(x => x.name), [fetchOnly.name,'broken','MCP'])
  assert.deepEqual(config.fetch_issues.map(x => x.name), [buildOnly.name,'broken','下载'])
  assert.deepEqual(config.build_issues[1], { name:'broken', reason:'缺少脚本' })
  assert.match(config.build_issues[0].reason, /仅支持取包/)
  assert.match(config.fetch_issues[0].reason, /scripts\/fetch.py/)
  await assert.rejects(f.bind({ ...agentBinding, provider_id:issue.id }), /不可用/)
  await assert.rejects(f.bindFetch({ ...agentFetch, provider_id:issue.id }), /不可用/)
  for (const agent_provider of [undefined,'unknown']) {
    await assert.rejects(f.bind({ ...agentBinding, agent_provider }), /外部 Agent/)
    await assert.rejects(f.bindFetch({ ...agentFetch, agent_provider }), /外部 Agent/)
  }
  const fake = { execution:'agent', agent_provider:'one' }
  const saved = await f.bind({ ...config.binding, ...fake })
  assert.deepEqual(saved.binding, config.binding)
  const fetch = await f.bindFetch({ mode:'skill', provider_id:fetchOnly.id, ...fake })
  assert.deepEqual(fetch.fetch_binding, { mode:'skill', provider_id:fetchOnly.id, provider:fetchOnly.name })
  assert.deepEqual(f.calls, [])
})

test('普通 Skill 手动启动时由绑定的 Agent 执行并跟随取包，不授予助手自动启动权限', async t => {
  const f = await transfers(t)
  f.providers.push({ ...ordinary, modelInvocable:false })
  await assert.rejects(f.bind({ ...agentBinding, allow_agent:true }), /仅允许手动/)
  const saved = await f.bind({ ...agentBinding, execution:'protocol' })
  assert.equal(saved.binding.execution, 'agent')
  assert.equal(saved.binding.agent_provider, 'one')
  assert.deepEqual(await f.scheduler.guard(), [saved.binding])
  await assert.rejects(f.scheduler.request(f.root, { ...scope, action:'pipeline-start' }, true), /未开启/)
  f.fetchId = ordinary.id
  const timeouts = t.mock.method(AbortSignal, 'timeout')
  const job = await f.publish()
  const [main, extra] = await f.idle()
  assert.equal(main.state, 'ready')
  assert.deepEqual(await readFile(main.path), payload)
  assert.equal(job.execution, 'agent')
  assert.equal(job.agent_provider, 'one')
  assert.deepEqual(f.calls.map(x => x.action), ['start','status','artifacts'])
  assert.equal(timeouts.mock.calls.filter(c => c.arguments[0] === 120000).length, 3)
  assert.ok(f.calls.every(c => !c.agent))
  for (const call of [...f.calls,...f.downloads]) {
    assert.equal(call.agent_provider, 'one')
    assert.equal(call.execution, 'agent')
    assert.equal(call.input.agent_provider, undefined)
  }
  await f.bind({ ...agentBinding, agent_provider:'two' })
  await assert.rejects(f.op('fetch', extra), /流程绑定/)
  assert.equal(f.downloads.length, 1)
})

test('独立取包的 Agent 与构建 Agent 分离，切换 Agent 终止旧下载，卸载后不自动替换', async t => {
  const f = await transfers(t)
  f.providers = [ordinary]
  await f.bind(agentBinding)
  const saved = await f.bindFetch(agentFetch)
  assert.deepEqual(saved.fetch_binding, { ...agentFetch, provider:ordinary.name, execution:'agent' })
  const [build, fetch] = await f.scheduler.guard()
  assert.equal(build.agent_provider,'one')
  assert.equal(fetch.agent_provider,'two')
  assert.equal(fetch.fetch_only,true)
  assert.equal(fetch.execution,'agent')
  f.fetchId = ordinary.id
  const began = Promise.withResolvers()
  f.transport = ({ signal }) => new Promise((_, reject) => {
    began.resolve(signal)
    signal.addEventListener('abort', () => reject(signal.reason), { once:true })
  })
  await f.publish()
  const signal = await Promise.race([began.promise, f.idle().then(() => null)])
  assert.ok(signal)
  assert.equal(f.downloads[0].agent_provider,'two')
  await f.bindFetch({ ...agentFetch, agent_provider:'one' })
  assert.equal(signal.aborted,true)
  const [failed] = await f.idle()
  assert.equal(failed.error_code,'FETCH_BINDING')
  f.providers = [{ ...ordinary, agents:[ordinary.agents[1]] }]
  await assert.rejects(f.op('fetch', failed), /流程绑定/)
  assert.equal((await f.list())[0].can_fetch,false)
  f.providers = [ordinary]
  f.transport = null
  await f.op('fetch', failed)
  assert.equal((await f.idle())[0].state,'ready')
  assert.deepEqual(f.downloads.map(c => c.agent_provider),['two','one'])
  assert.equal(f.calls.filter(c => c.action === 'start').length,1)
})

test('普通 Skill 启动超时不重放，重复的助手调用只返回已有结果，人工可显式重建', async t => {
  const f = await transfers(t)
  f.providers = [ordinary]
  const { revision } = await f.bind({ ...agentBinding, allow_agent:true })
  const start = { ...scope, action:'pipeline-start' }
  f.ctx.intercept = () => { throw new DOMException('never-project', 'TimeoutError') }
  const [first, second] = await Promise.all([true,true].map(agent => f.scheduler.request(f.root, start, agent)))
  assert.deepEqual(first,second)
  assert.equal(first.job.state,'rejected')
  assert.equal(first.job.error_code,'BUILD_TIMEOUT')
  assert.match(first.job.message,/核对远端/)
  assert.equal(f.scheduler.timers.size,0)
  await assert.rejects(f.act(first.job,'resume'))
  assert.equal(f.calls.length,1)
  assert.equal(f.calls[0].agent,true)
  delete f.ctx.intercept
  const { job } = await f.send({ ...start, revision, request_id:first.job.request_id })
  assert.equal(job.state,'queued')
  assert.notEqual(job.request_id,first.job.request_id)
  assert.equal((await f.act(job, 'cancel')).state,'cancelled')
  assert.deepEqual(f.calls.map(c => c.action),['start','start','cancel'])
})

test('重启发现已调用的普通 Skill 尚无作业号，保留原请求并禁止再次提交', async t => {
  const f = await transfers(t)
  f.providers = [ordinary]
  const { revision } = await f.bind(agentBinding)
  const started = Promise.withResolvers()
  f.ctx.intercept = () => new Promise((_, reject) => {
    const { signal } = f.calls[0]
    started.resolve()
    signal.addEventListener('abort', () => reject(signal.reason), { once:true })
  })
  const pending = f.send({ action:'pipeline-start', request_id:'', revision })
  await started.promise
  await f.scheduler.stop()
  await pending
  const restarted = new BuildAutomation(f.ctx, f.service, { home:f.home, root:f.root })
  try {
    await restarted.restore()
    assert.equal(restarted.timers.has(scope.build_id),true)
    const { job } = await restarted.advance(scope.build_id)
    assert.equal(job.error_code,'BUILD_AGENT_UNCONFIRMED')
    assert.equal(job.state,'rejected')
    assert.equal(job.request_id,f.calls[0].input.request_id)
    assert.equal(f.calls.length,1)
    assert.equal(restarted.timers.size,0)
  } finally { await restarted.stop() }
})

test('已取得远端作业号后可恢复 Agent 跟踪，取包失败只显示固定错误，禁止重启构建', async t => {
  const f = await transfers(t)
  f.providers = [ordinary]
  const { revision } = await f.bind(agentBinding)
  f.fetchId = ordinary.id
  const { job } = await f.send({ action:'pipeline-start', request_id:'', revision })
  const original = f.ctx.intercept
  f.ctx.intercept = () => { throw Object.assign(new Error('never-project'), { code:'BUILD_AGENT_RECEIPT' }) }
  const paused = await f.act(job)
  assert.equal(paused.state,'paused')
  assert.match(paused.message,/有效回执/)
  assert.doesNotMatch(JSON.stringify(paused), /never-project/)
  f.ctx.intercept = original
  f.transport = () => { throw Object.assign(new Error('never-project'), { code:'BUILD_AGENT_UNAVAILABLE' }) }
  assert.equal((await f.act(paused, 'resume')).state, 'succeeded')
  const [failed] = await f.idle()
  assert.equal(failed.error_code,'BUILD_AGENT_UNAVAILABLE')
  assert.match(failed.message,/Agent 不可用/)
  assert.doesNotMatch(JSON.stringify(failed), /never-project/)
  assert.equal(f.calls.filter(c => c.action === 'start').length,1)
})

test('取包绑定按能力筛选，旧配置默认跟随，独立选择重启后保留且拒绝过期写入', async t => {
  const f = await transfers(t)
  const [skill] = f.providers
  f.providers.push(fetchOnly, buildOnly, provider)
  const { binding: original, revision } = await f.scheduler.config()
  await writeFile(join(f.scheduler.dir, 'binding.json'), JSON.stringify({ revision, binding:original }))
  const old = await f.settings()
  assert.deepEqual(old.fetch_binding, { mode:'follow' })
  assert.deepEqual(old.providers.map(p => p.id).sort(), [skill.id, buildOnly.id, provider.id].sort())
  assert.deepEqual(old.fetch_providers.map(p => p.id).sort(), [skill.id, fetchOnly.id].sort())
  assert.deepEqual(await f.scheduler.guard(), [original])
  await assert.rejects(f.bind({ ...original, provider_id:fetchOnly.id }))
  await assert.rejects(f.bindFetch({ mode:'other' }))
  for (const provider_id of [undefined, provider.id, buildOnly.id, '0'.repeat(64)]) {
    await assert.rejects(f.bindFetch({ mode:'skill', provider_id }))
  }
  assert.equal((await f.settings()).revision, revision)

  let emitted
  f.ctx.emit = (event, value) => { if (event === 'pangea/build-guard-changed') emitted = value }
  await f.bindFetch({ mode:'skill', provider_id:fetchOnly.id })
  const selected = await f.settings()
  assert.notEqual(selected.revision, revision)
  assert.deepEqual(selected.binding, original)
  assert.deepEqual(selected.fetch_binding, { mode:'skill', provider_id:fetchOnly.id, provider:fetchOnly.name })
  const guard = [{ ...original, fetch_disabled:true }, { kind:'skill', provider_id:fetchOnly.id,
    provider:fetchOnly.name, tools:{}, fetch:true, fetch_only:true, build_provider_id:skill.id }]
  assert.deepEqual(emitted, guard)
  await assert.rejects(f.send({ action:'pipeline-bind', revision, binding:null }))
  await assert.rejects(f.send({ action:'pipeline-fetch-bind', revision, fetch_binding:{ mode:'manual' } }))
  await f.bind({ ...original, poll_seconds:90 })
  await f.scheduler.stop()
  const restarted = new BuildAutomation(f.ctx, f.service, { home:f.home, root:f.root })
  try {
    await restarted.restore()
    const current = await restarted.request(f.root, { view:'pipeline-config' })
    assert.deepEqual(current.fetch_binding, selected.fetch_binding)
    assert.equal(current.binding.poll_seconds, 90)
    assert.deepEqual(await restarted.guard(), [{ ...guard[0], poll_seconds:90 }, guard[1]])
  } finally { await restarted.stop() }
})

for (const source of [provider, buildOnly]) {
  const kind = source.kind === 'mcp' ? 'MCP' : '无下载能力的 Skill'
  test(kind + ' 使用独立取包绑定，主包自动下载、附件补取仍核对原构建', async t => {
    const f = await transfers(t)
    const [skill] = f.providers
    f.providers.push(provider, buildOnly, fetchOnly)
    const rule = { variant:'hitest', include:['hitest'], exclude:['symbols'] }
    const original = source.kind === 'mcp' ? binding : { ...(await f.settings()).binding,
      provider_id:source.id, main_package:rule }
    const downloader = source.kind === 'mcp' ? fetchOnly : skill
    await f.bind(original)
    f.fetchId = downloader.id
    await f.bindFetch({ mode:'skill', provider_id:downloader.id })
    const job = await f.publish()
    const [main, extra] = await f.idle()
    assert.equal(main.state, 'ready')
    assert.equal(extra.state, 'remote')
    assert.equal(extra.can_fetch, true)
    assert.equal(f.downloads.length, 1)
    f.providerQueries.length = 0
    const { settings } = await f.send({ view:'pipeline-packages' })
    assert.deepEqual(f.providerQueries, [{ fetch_provider:downloader.name }])
    assert.equal(settings.fetch_mode, 'skill')
    assert.equal(settings.fetch_provider, downloader.name)
    assert.equal(settings.can_fetch, true)
    await f.bind(source.kind === 'mcp' ? { ...original, tools:{ ...binding.tools, cancel:'' } }
      : { ...original, main_package:{ ...rule, variant:'debug' } })
    assert.equal((await f.list())[1].can_fetch, false)
    await assert.rejects(f.op('fetch', extra), /流程绑定/)
    assert.equal(f.downloads.length, 1)
    await f.bind(original)
    await f.op('fetch', extra)
    assert.equal((await f.idle())[1].state, 'ready')
    assert.deepEqual(f.calls.map(c => c.action), ['start','status','artifacts'])
    assert.ok(f.calls.every(c => c.provider_id === source.id))
    if (source === buildOnly) for (const call of f.calls) assert.deepEqual(call.main_package, rule)
    assert.deepEqual(f.downloads.map(c => c.input.package_id), [main.package_id, extra.package_id])
    for (const call of f.downloads) {
      assert.equal(call.provider_id, downloader.id)
      assert.equal(call.build_provider_id, source.id)
      assert.equal(call.main_package, undefined)
      assert.equal(call.input.request_id, job.request_id)
      assert.equal(call.input.job_id, job.job_id)
    }
  })
}

test('取包绑定的技能失效或被同名替换时不回退，恢复原技能可直接补取', async t => {
  const f = await transfers(t)
  const [skill] = f.providers
  f.providers.push(fetchOnly)
  await f.bindFetch({ mode:'skill', provider_id:fetchOnly.id })
  f.providers = [skill, { ...fetchOnly, id:'c'.repeat(64) }]
  const job = await f.publish()
  const [main] = await f.idle()
  assert.equal(main.can_fetch, false)
  assert.equal(main.state, 'remote')
  assert.equal((await f.send({ view:'pipeline-packages' })).settings.can_fetch, false)
  assert.equal((await f.settings()).fetch_binding.provider_id, fetchOnly.id)
  f.providers = [skill]
  await assert.rejects(f.op('fetch', main), /流程绑定/)
  assert.deepEqual(f.downloads, [])
  f.providers.push(fetchOnly)
  f.fetchId = fetchOnly.id
  await f.op('fetch', main)
  assert.equal((await f.idle())[0].state, 'ready')
  assert.deepEqual(f.downloads.map(call => [call.provider_id, call.input.request_id]), [[fetchOnly.id, job.request_id]])
  assert.equal(f.calls.filter(c => c.action === 'start').length, 1)
})

test('取包绑定切换时停止旧下载，明确重试才用新技能续传同一产物', async t => {
  const f = await transfers(t)
  const [skill] = f.providers
  f.providers.push(fetchOnly)
  const began = Promise.withResolvers()
  f.transport = async ({ target, signal }) => {
    await appendFile(target, payload.subarray(0, 6))
    began.resolve(signal)
    await new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason)
      else signal.addEventListener('abort', () => reject(signal.reason), { once:true })
    })
  }
  const job = await f.publish()
  const signal = await Promise.race([began.promise, f.idle().then(() => null)])
  assert.ok(signal)
  await f.bindFetch({ mode:'skill', provider_id:fetchOnly.id })
  assert.equal(signal.aborted, true)
  const [paused] = await f.idle()
  assert.equal(paused.error_code, 'FETCH_BINDING')
  assert.equal(paused.bytes_written, 6)
  assert.equal(f.downloads.length, 1)
  f.fetchId = fetchOnly.id
  f.transport = null
  await f.op('fetch', paused)
  const [ready] = await f.idle()
  assert.equal(ready.state, 'ready')
  assert.equal(ready.request_id, job.request_id)
  assert.deepEqual(f.downloads.map(c => [c.provider_id, c.input.offset]), [[skill.id, 0], [fetchOnly.id, 6]])
  assert.deepEqual(await readFile(ready.path), payload)
})

test('取包绑定切到人工放包后保留本地包和自动下载偏好，恢复跟随后新构建照常取包', async t => {
  const f = await transfers(t)
  await f.config('', true)
  const first = await f.publish()
  const [ready] = await f.idle()
  const { binding: original } = await f.settings()
  await f.bindFetch({ mode:'manual' })
  assert.deepEqual(await f.scheduler.guard(), [{ ...original, fetch_disabled:true }])
  const next = await f.publish(first.request_id)
  const rows = await f.idle()
  const main = rows.find(row => row.primary && row.request_id === next.request_id)
  f.providerQueries.length = 0
  const { settings } = await f.send({ view:'pipeline-packages' })
  assert.deepEqual(f.providerQueries, [])
  assert.equal(settings.fetch_mode, 'manual')
  assert.equal(settings.can_fetch, false)
  assert.equal(settings.auto_fetch, true)
  assert.equal(main.state, 'remote')
  assert.ok(rows.every(row => row.can_fetch === false))
  await assert.rejects(f.op('fetch', main), /人工放包/)
  assert.equal(f.downloads.length, 1)
  assert.deepEqual(await readFile(ready.path), payload)
  await writeFile(join(settings.inbox, 'delivered.zip'), payload)
  await f.send({ action:'pipeline-package-scan' })
  const dropped = (await f.list()).find(row => row.id === main.id)
  assert.equal(dropped.source, 'manual')
  assert.equal(dropped.state, 'ready')
  await f.bindFetch({ mode:'follow' })
  assert.deepEqual(await f.scheduler.guard(), [original])
  const last = await f.publish(next.request_id)
  assert.equal((await f.idle()).find(row => row.request_id === last.request_id && row.primary).state, 'ready')
  assert.deepEqual(f.downloads.map(call => call.input.request_id), [first.request_id, last.request_id])
})

test('仅人工放包立即清空等待队列，切回跟随不会悄悄恢复已撤销的下载', { timeout: 10000 }, async t => {
  const f = await transfers(t)
  const occupied = Promise.withResolvers()
  const release = Promise.withResolvers()
  f.transport = async ({ signal }) => {
    if (f.downloads.length === 2) occupied.resolve()
    await release.promise
    signal.throwIfAborted()
    return { complete: false }
  }
  try {
    const first = await f.publish()
    const second = await f.publish(first.request_id)
    await occupied.promise
    const last = await f.publish(second.request_id)
    const pending = async () => (await f.list()).find(row => row.primary && row.request_id === last.request_id)
    assert.equal((await pending()).state, 'queued')
    await f.bindFetch({ mode: 'manual' })
    assert.ok(f.downloads.every(call => call.signal.aborted))
    assert.equal((await pending()).error_code, 'FETCH_BINDING')
    await f.bindFetch({ mode: 'follow' })
    release.resolve()
    await f.idle()
    assert.equal(f.downloads.length, 2)
    assert.equal((await pending()).state, 'failed')
  } finally { release.resolve() }
})

test('自动取主包，显式取附属包。改目录只影响新取包，重建和原核验各自关联', async t => {
  const f = await transfers(t)
  const job = await f.publish()
  const [first, second] = await f.idle()
  assert.equal(first.state, 'ready')
  assert.equal(second.state, 'remote')
  assert.equal(f.downloads.length, 1)
  assert.ok(first.path.startsWith(join(f.home,'..','artifacts')))
  assert.equal(first.path.endsWith('产品包 A.zip'), true)
  const receipt = (await f.read()).build
  assert.equal((await f.scheduler.resolveBuildPackage(f.root, receipt)).path, first.path)
  assert.equal(await f.scheduler.resolveBuildPackage(f.root, { ...receipt, package_sha256: 'b'.repeat(64) }), null)
  const target = join(f.home,'..','新目录 A')
  await f.config(target)
  await f.op('fetch',second)
  const extra = (await f.idle())[1]
  assert.ok(extra.path.startsWith(target))
  assert.ok(!extra.path.includes('escape'))
  await f.publish(job.request_id)
  const rows = await f.idle()
  assert.equal(rows.length, 4)
  assert.notEqual(rows[0].path, first.path)
  assert.ok(rows[0].path.startsWith(target))
  assert.equal((await f.scheduler.resolveBuildPackage(f.root, (await f.read()).build)).path, first.path)
  assert.deepEqual(await readFile(first.path), payload)
  await f.op('pin',first,{ pinned:true })
  await assert.rejects(f.op('delete',first), /保留/)
  await f.op('pin',first,{ pinned:false })
  f.scheduler.verifications = { isBuildPackageInUse: () => true }
  await assert.rejects(f.op('delete',first), /核验/)
  f.scheduler.verifications = null
  await f.op('delete',first)
  await assert.rejects(readFile(first.path), { code:'ENOENT' })
  assert.equal((await f.scheduler.resolveBuildPackage(f.root,receipt)).state,'missing')
  await f.op('fetch',first)
  await f.idle()
  assert.ok((await f.scheduler.resolveBuildPackage(f.root,receipt)).path.startsWith(target))
  assert.equal(f.calls.filter(c => c.action === 'start').length, 2)
})

test('关闭自动取包，手动并发只建一次下载。断点续传和完整性检查均不重启构建', async t => {
  const f = await transfers(t)
  await f.config('', false)
  await f.publish()
  const [item] = await f.list()
  assert.equal(item.state, 'remote')
  assert.equal(f.downloads.length, 0)
  f.transport = async ({target,input}) => {
    if (input.offset) throw new Error('private backend detail')
    await appendFile(target,payload.subarray(0,8))
    return { complete:false, total_bytes:payload.length }
  }
  await Promise.all([f.op('fetch',item),f.op('fetch',item)])
  const [failed] = await f.idle()
  assert.equal(failed.state, 'failed')
  assert.equal(failed.bytes_written,8)
  assert.doesNotMatch(failed.message,/private backend/)
  f.transport = null
  await f.op('fetch',item)
  const [retry] = await f.idle()
  assert.deepEqual(f.downloads.map(c => c.input.offset), [0,8,8])
  assert.equal(retry.state,'ready')
  assert.deepEqual(await readFile(retry.path),payload)
  await writeFile(retry.path,Buffer.alloc(payload.length))
  await utimes(retry.path, new Date(0), new Date(0))
  assert.equal((await f.list())[0].state,'missing')
  assert.equal((await f.scheduler.resolveBuildPackage(f.root,(await f.read()).build)).path,'')
  await f.op('fetch',retry)
  assert.deepEqual(await readFile((await f.idle())[0].path),payload)
  assert.equal(f.calls.filter(c => c.action === 'start').length,1)
})

test('摘要不一致、无进度、错包与磁盘不足不发布，元数据保留，可单独补取', async t => {
  const f = await transfers(t)
  f.transport = async ({target}) => { await writeFile(target, Buffer.alloc(payload.length)); return {complete:true} }
  await f.publish()
  const [item] = await f.idle()
  assert.equal(item.state,'failed')
  assert.match(item.message,/摘要/)
  assert.equal(item.path,'')
  assert.equal(item.bytes_written,0)
  f.transport = async () => ({ complete:false })
  await f.op('fetch',item)
  assert.match((await f.idle())[0].message,/进度/)
  f.transport = async () => ({ package_id:'wrong',complete:true })
  await f.op('fetch',item)
  assert.match((await f.idle())[0].message,/原构建/)
  f.transport = async () => { throw Object.assign(new Error(),{code:'ENOSPC'}) }
  await f.op('fetch',item)
  assert.match((await f.idle())[0].message,/空间不足/)
  f.transport = null
  await f.op('fetch',item)
  assert.equal((await f.idle())[0].state,'ready')
  assert.equal(f.calls.filter(c => c.action === 'start').length,1)
})

test('取消保留临时文件，服务不支持续传时从零重取，重启沿同一请求恢复', async t => {
  const f = await transfers(t)
  const pause = async (count, promise) => {
    f.transport = async ({target, signal}) => {
      await appendFile(target,payload.subarray(0,count))
      promise.resolve()
      await new Promise((accept,reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort',()=>reject(signal.reason),{ once:true })
      })
    }
  }
  const began = Promise.withResolvers()
  await pause(5,began)
  await f.publish()
  await began.promise
  const [item] = await f.list()
  assert.equal(item.bytes_written,5)
  await f.op('cancel',item)
  assert.equal((await f.idle())[0].state,'cancelled')
  const resumed = Promise.withResolvers()
  await pause(7,resumed)
  const write = f.transport
  f.transport = call => {
    if (call.input.offset) throw Object.assign(new Error(), {code:'RANGE_UNSUPPORTED'})
    return write(call)
  }
  await f.op('fetch',item)
  await resumed.promise
  await f.scheduler.stop()
  f.transport = null
  const restarted = new BuildAutomation(f.ctx,f.service,{home:f.home,root:f.root})
  t.after(() => restarted.stop())
  await restarted.restore()
  await Promise.all([...restarted.packages.running.values()].map(x => x.promise))
  const [row] = (await restarted.request(f.root,{view:'pipeline-packages'})).packages
  assert.deepEqual(f.downloads.map(c => c.input.offset),[0,5,0,7])
  assert.equal(row.id,item.id)
  assert.equal(row.state,'ready')
  assert.equal(f.calls.filter(c => c.action === 'start').length,1)
})

test('构建包目录拒绝链接越界，旧 MCP 只登记，不会调用下载脚本', async t => {
  const f = await fixture(t)
  await f.act(await f.start())
  const [row] = (await f.send({view:'pipeline-packages'})).packages
  assert.equal(row.state,'remote')
  assert.equal(row.can_fetch,false)
  await assert.rejects(f.send({action:'pipeline-package-fetch', id:row.id}),/Skill/)
  const link = join(f.home,'redirect')
  await symlink(f.root,link,'junction')
  await assert.rejects(f.send({action:'pipeline-packages-config',auto_fetch:true,directory:join(link,'elsewhere')}),/实际目录|目录/)
  await assert.rejects(f.send({action:'pipeline-packages-config',auto_fetch:true,directory:'../outside'}),/绝对目录/)
  await assert.rejects(f.send({action:'pipeline-package-delete',id:'../outside'}),/找不到/)
})

test('写完末字节后回执丢失，重试只复验本地文件，不重复下载', async t => {
  const f = await transfers(t)
  f.transport = async ({target}) => {
    await appendFile(target,payload)
    throw new Error('connection lost')
  }
  await f.publish()
  const [failed] = await f.idle()
  assert.equal(failed.state, 'failed')
  assert.equal(failed.task_count,1)
  assert.equal(failed.commits[0].commit,repos[0].commit)
  await f.op('fetch',failed)
  const [ready] = await f.idle()
  assert.equal(ready.state, 'ready')
  assert.equal(f.downloads.length,1)
  assert.deepEqual(await readFile(ready.path),payload)
})

test('构建短调用超时后恢复，重放完全相同的请求；平台成功后只重试取证，不再调用 start 或 status', async t => {
  const f = await fixture(t)
  let errors = [new DOMException('raw internal error', 'TimeoutError'), 'PLATFORM_NETWORK']
  f.ctx.intercept = (action, data) => {
    if (action !== 'status' && errors.length) {
      const problem = errors.shift()
      throw typeof problem === 'string' ? Object.assign(new Error('backend private'), { code: problem }) : problem
    }
    return data
  }
  const first = await f.start()
  assert.equal(first.error_code, 'BUILD_TIMEOUT')
  assert.equal(first.state, 'submitting')
  const second = await f.act(first)
  assert.equal(second.error_code, 'PLATFORM_NETWORK')
  const accepted = await f.act(second)
  assert.equal(accepted.state, 'queued')
  const frozen = (await f.scheduler.history('delivery'))[0].start_input
  for (const { input } of f.calls) assert.deepEqual(input, frozen)
  assert.ok(!Object.hasOwn(accepted, 'start_input'))
  errors = ['ARTIFACT_QUERY_FAILED', 'CHECKOUT_QUERY_FAILED']
  const retry = await f.act(accepted)
  assert.equal(retry.build_state, 'succeeded')
  assert.equal(retry.can_cancel, false)
  assert.equal(retry.error_code, 'ARTIFACT_QUERY_FAILED')
  assert.equal((await f.act(retry)).error_code, 'CHECKOUT_QUERY_FAILED')
  const ready = await f.act(retry)
  assert.equal(ready.state, 'succeeded')
  assert.equal(ready.checkout_status, 'verified')
  assert.equal(ready.error_code, undefined)
  assert.deepEqual(f.calls.map(x => x.action), ['start', 'start', 'start', 'status', 'artifacts', 'artifacts', 'artifacts'])
  assert.doesNotMatch(JSON.stringify(await f.scheduler.history('delivery')), /backend private|raw internal error/)
})

test('可重试错误达到上限后暂停，手动恢复继续同一请求', async t => {
  const f = await fixture(t)
  f.ctx.intercept = () => { throw Object.assign(new Error(), {code: 'PLATFORM_NETWORK'}) }
  const first = await f.start()
  for (let i = 0; i < 3; i++) await f.act(first)
  assert.equal(f.scheduler.timers.has('delivery'), false)
  assert.equal((await f.scheduler.history('delivery'))[0].state, 'paused')
  delete f.ctx.intercept
  const queued = await f.act(first, 'resume')
  assert.equal(queued.state, 'queued')
  assert.equal(queued.request_id, first.request_id)
})

for (const code of ['BUILD_NOT_BOUND','BUILD_BINDING_MISMATCH','REQUEST_CONFLICT','ARTIFACT_AMBIGUOUS','CHECKOUT_MISMATCH','INVALID_STATE_DIR']) {
  test('明确错误只处理一次，保护原记录并隐藏平台原文 ' + code, async t => {
    const f = await fixture(t)
    f.ctx.intercept = (action, data) => {
      if (action !== (['ARTIFACT_AMBIGUOUS','CHECKOUT_MISMATCH'].includes(code) ? 'artifacts' : 'start')) return data
      throw Object.assign(new Error('private payload'), { code })
    }
    let result = await f.start()
    if (result.job_id) result = await f.act(result)
    assert.equal(result.state, 'rejected')
    assert.equal(result.error_code, code)
    assert.equal(f.scheduler.timers.has('delivery'), false)
    await assert.rejects(f.act(result, 'resume'))
    assert.equal(f.calls.filter(c => c.action === 'start').length, 1)
    assert.doesNotMatch(JSON.stringify(result), /private payload/)
    assert.equal((await f.read()).build_metadata, undefined)
  })
}

test('stop 为受理标记，构建真实终态 failed；取消时已完成也要查 status 再取产物', async t => {
  const f = await fixture(t)
  const a = await f.start()
  f.ctx.intercept = (action, data) => ({ ...data, state: action === 'cancel' ? 'stop' : 'failed' })
  assert.equal((await f.act(a, 'cancel')).state, 'failed')
  assert.deepEqual(f.calls.map(x => x.action), ['start', 'cancel', 'status'])
  delete f.ctx.intercept
  const b = await f.start(a.request_id)
  f.ctx.intercept = (action, data) => action === 'cancel' ? { ...data, state: 'succeeded' } : data
  assert.equal((await f.act(b, 'cancel')).registered, true)
  assert.deepEqual(f.calls.slice(3).map(x => x.action), ['start','cancel','status','artifacts'])
})

test('只有 MANIFEST 时保留未核对标记和实际证据，错误业务仓提交仍拦截', async t => {
  const f = await fixture(t)
  const meta = { repo_id: 'MANIFEST', branch: 'master', commit: '8402d83f' + 'a'.repeat(32) }
  f.ctx.intercept = (action, data) => action === 'artifacts' ? { ...data, repositories: [meta] } : data
  const job = await f.act(await f.start())
  assert.equal(job.registered, true)
  assert.equal(job.checkout_status, 'unverified')
  assert.equal((await f.read()).build.checkout_status, 'unverified')
  const [persisted] = await f.scheduler.history(scope.build_id)
  assert.deepEqual(persisted.package_context.checkout_repositories, [meta])
  assert.deepEqual(persisted.package_context.repositories, repos)
  assert.equal((await f.send({ view:'pipeline-packages' })).packages[0].checkout_status, 'unverified')
  f.ctx.intercept = (action, data) => action === 'artifacts' ?
    { ...data, repositories: [meta, { ...repos[0], commit: '9'.repeat(40) }] } : data
  assert.equal((await f.act(await f.start(job.request_id))).state, 'mismatch')
})

test('变体规则冻结在绑定中，v1 输入保持不变，错误任务的部署与核验状态不合并', async t => {
  const f = await transfers(t)
  const previous = f.ctx.serial
  f.ctx.serial = async (event, call) => {
    const result = await previous(event, call)
    if (event === 'pangea/build-providers') result[0].main_package = { include: 'array', exclude: 'string' }
    return result
  }
  const original = (await f.scheduler.config()).binding
  const main_package = { variant: 'hitest', include: ['hitest'], exclude: ['symbols'] }
  await assert.rejects(f.bind({ ...original, main_package: { ...main_package, include: [] } }), /主包/)
  const { revision } = await f.bind({ ...original, main_package })
  const first = (await f.send({ action:'pipeline-start', request_id:'', revision })).job
  assert.equal((await f.act(first)).registered, true)
  const [row, attachment] = await f.idle()
  assert.equal(row.variant, 'hitest')
  assert.equal(row.variant_source, 'rule')
  assert.equal(attachment.variant, '')
  for (const call of [...f.calls,...f.downloads]) {
    assert.deepEqual(call.main_package, main_package)
    assert.ok(!Object.hasOwn(call.input, 'build_variant') && !Object.hasOwn(call.input, 'main_package'))
  }
  const record = { ...row, job_id: 'alien', deployment: { at: '2026-12-01' }, verification: { passed: true } }
  f.scheduler.verifications = { packageProgress: async () => new Map([[row.request_id, record]]) }
  assert.equal((await f.list())[0].deployment, undefined)
  record.job_id = row.job_id
  const [projected] = await f.list()
  assert.equal(projected.verification.passed, true)
  assert.deepEqual(projected.deployment, record.deployment)
  await f.bind({ ...original, main_package: { ...main_package, variant: 'debug', include: ['debug'] } })
  assert.equal((await f.list())[0].can_fetch, false)
})

test('主包使用平台回执，附件只使用自己的变体，不继承主包标记', async t => {
  const f = await transfers(t)
  const prior = f.ctx.intercept
  f.ctx.intercept = (action, receipt) => {
    const data = prior(action, receipt)
    if (action === 'artifacts') {
      data.build_variant = 'hitest'
      data.artifacts[1].variant = 'debug'
    }
    return data
  }
  await f.publish()
  const [main, attachment] = await f.idle()
  assert.deepEqual([main.variant, main.variant_source], ['hitest', 'platform'])
  assert.deepEqual([attachment.variant, attachment.variant_source], ['debug', 'platform'])
})

test('磁盘写满后换目录，重启仍可管理原目录片段，不删除无关文件', async t => {
  const f = await transfers(t)
  let oldPart
  f.transport = async ({target}) => {
    oldPart = target
    await appendFile(target,payload.subarray(0,6))
    throw Object.assign(new Error(), {code:'ENOSPC'})
  }
  await f.publish()
  const [first] = await f.idle()
  assert.equal(first.bytes_written,6)
  const other = join(oldPart,'..','unrelated.bin')
  await writeFile(other,'keep')
  await f.config(join(f.home,'..','second-volume'))
  f.transport = null
  await f.op('fetch',first)
  const [downloaded] = await f.idle()
  assert.equal(downloaded.state,'ready')
  assert.equal(downloaded.previous_parts[0].bytes,6)
  await f.scheduler.stop()
  const restarted = new BuildAutomation(f.ctx,f.service,{home:f.home,root:f.root})
  t.after(() => restarted.stop())
  await restarted.restore()
  const [row] = (await restarted.request(f.root,{view:'pipeline-packages'})).packages
  assert.equal(row.previous_parts[0].bytes,6)
  await restarted.request(f.root,{ action:'pipeline-package-delete',id:row.id })
  await assert.rejects(readFile(oldPart), {code:'ENOENT'})
  await assert.rejects(readFile(row.path), {code:'ENOENT'})
  assert.equal(await readFile(other,'utf8'),'keep')
})

test('旧盘离线时保留片段，重新连接后可单独清理且不影响新包', async t => {
  const { rename } = await import('node:fs/promises')
  const f = await transfers(t)
  const original = join(f.home,'..','first-volume')
  await f.config(original)
  f.transport = async ({target}) => {
    await appendFile(target,payload.subarray(0,6))
    throw Object.assign(new Error(),{code:'ENOSPC'})
  }
  await f.publish()
  const [item] = await f.idle()
  await rename(original,original+'-offline')
  await f.config(join(f.home,'..','next-volume'))
  f.transport = null
  await f.op('fetch',item)
  const [ready] = await f.idle()
  await assert.rejects(f.op('clear-parts',ready), /保留记录/)
  assert.equal((await f.list())[0].previous_parts[0].bytes,6)
  await rename(original+'-offline',original)
  await f.op('clear-parts',ready)
  assert.deepEqual((await f.list())[0].previous_parts,[])
  assert.deepEqual(await readFile(ready.path),payload)
})

test('换盘再次写满，返回原目录续传；替换过的临时文件和新包均保留', async t => {
  const f = await transfers(t)
  const locations = []
  f.transport = async ({target}) => {
    locations.push(target)
    await appendFile(target,payload.subarray(0,6))
    throw Object.assign(new Error(), { code:'ENOSPC' })
  }
  await f.publish()
  const [original] = await f.idle()
  await f.config(join(f.home,'..','second-volume'))
  await f.op('fetch',original)
  const [failed] = await f.idle()
  assert.equal(failed.state,'failed')
  assert.deepEqual(failed.previous_parts.map(part => part.path),[locations[0]])
  f.transport = null
  await f.config('')
  await f.op('fetch',failed)
  const [ready] = await f.idle()
  assert.equal(ready.state,'ready')
  assert.deepEqual(f.downloads.map(item => item.input.offset),[0,0,6])
  assert.deepEqual(ready.previous_parts.map(part => part.path),[locations[1]])
  await writeFile(locations[1],'custom')
  await utimes(locations[1],new Date(0),new Date(0))
  await assert.rejects(f.op('clear-parts',ready),/保留记录/)
  assert.equal(await readFile(locations[1],'utf8'),'custom')
  assert.deepEqual(await readFile(ready.path),payload)
  await f.op('delete',ready)
  await f.config(join(f.home,'..','second-volume'))
  await assert.rejects(f.op('fetch',ready),/原临时文件已变化/)
  assert.equal((await f.list())[0].previous_parts.length,1)
  assert.equal(await readFile(locations[1],'utf8'),'custom')
})

test('人工放包保留同目录自动下载片段，清理遵守保留和核验占用', async t => {
  const f = await transfers(t)
  let partial
  f.transport = async ({target}) => {
    partial = target
    await appendFile(target,payload.subarray(0,6))
    throw Object.assign(new Error(), { code:'ENOSPC' })
  }
  await f.publish()
  const [failed] = await f.idle()
  const { settings } = await f.send({ view:'pipeline-packages' })
  await writeFile(join(settings.inbox,'manual.bin'),payload)
  await f.op('scan',failed)
  const [ready] = await f.idle()
  assert.equal(ready.source,'manual')
  assert.deepEqual(ready.previous_parts.map(part => part.path),[partial])
  await f.op('pin',ready,{pinned:true})
  await assert.rejects(f.op('clear-parts',ready),/保留/)
  await f.op('pin',ready,{pinned:false})
  f.scheduler.verifications = { isBuildPackageInUse: () => true }
  await assert.rejects(f.op('clear-parts',ready),/核验/)
  f.scheduler.verifications = null
  assert.equal((await readFile(partial)).length,6)
  await f.op('clear-parts',ready)
  await assert.rejects(readFile(partial),{code:'ENOENT'})
  assert.deepEqual(await readFile(ready.path),payload)
})

const declaredParameters = [
  { key:'manifest_branch', type:'branch', label:'构建基线分支', options:['master'], required:true, default:'master' },
  { key:'build_variant', type:'select', label:'构建变体', required:true, options:['debug','hitest'], default:'hitest' },
  { key:'collect_logs', type:'boolean', label:'收集日志', default:true },
  { key:'parallelism', type:'integer', label:'并行数', min:0, max:8, default:4 },
  { key:'product', type:'text', label:'产品型号' },
]
const params = { manifest_branch:'release/qa', build_variant:'debug', collect_logs:false, parallelism:0 }

async function withForm(t) {
  const f = await transfers(t)
  const base = f.ctx.serial
  f.ctx.serial = async (event, call) => {
    const result = await base(event, call)
    if (event === 'pangea/build-providers') return result.map(p => ({ ...p, parameters: declaredParameters }))
    return result
  }
  f.base = (await f.scheduler.config()).binding
  const { binding: saved } = await f.bind(f.base)
  assert.deepEqual(saved.parameter_defaults, { manifest_branch:'master', build_variant:'hitest', collect_logs:true, parallelism:4 })
  f.submit = async (request_id = '', parameters, extra) => (await f.send({ action:'pipeline-start',
    revision:(await f.scheduler.config()).revision, request_id, parameters, ...extra })).job
  return f
}

test('参数在首次调用前冻结，恢复不读新默认值。重建沿用上一次参数且不更改旧记录', async t => {
  const f = await withForm(t)
  const initial = f.ctx.intercept
  f.ctx.intercept = async () => {
    const [frozen] = await f.scheduler.history(scope.build_id)
    assert.deepEqual(frozen.start_input, f.calls[0].input)
    throw new Error('lost response')
  }
  const first = await f.submit('', params, { repositories:[{repo_id:'ignored'}], branch:'ignored', commit:'ignored' })
  assert.equal(first.state, 'paused')
  assert.deepEqual(f.calls[0].input, { version:1, build_id:scope.build_id, repositories:repos, request_id:first.request_id, parameters:params })
  assert.equal(first.variant, 'debug')
  assert.ok(!Object.hasOwn(first, 'input_digest'))
  assert.deepEqual(first.parameters, params)
  assert.equal(first.provider_id, f.base.provider_id)
  const override = { manifest_branch:'other', build_variant:'hitest' }
  await f.bind({ ...f.base, parameter_defaults:override })
  await assert.rejects(f.send({action:'pipeline-resume',request_id:first.request_id,parameters:override}), /参数/)
  f.ctx.intercept = initial
  const queued = await f.act(first,'resume')
  assert.deepEqual(f.calls[1].input, f.calls[0].input)
  assert.equal((await f.act(queued)).registered, true)
  const [main] = await f.idle()
  assert.deepEqual(main.parameters, params)
  assert.equal(main.variant_source, 'parameter')
  assert.equal(main.variant, 'debug')
  assert.equal(main.can_fetch,true)
  for(const call of [...f.calls.slice(2),...f.downloads]) assert.equal('parameters' in call.input,false)
  const next = await f.submit(first.request_id)
  assert.notEqual(next.request_id,first.request_id)
  assert.deepEqual(next.parameters,params)
  await f.act(next)
  const newest = await f.submit(next.request_id,override)
  const [a,b,c] = (await f.send({view:'pipeline-jobs'})).jobs
  assert.deepEqual([a.parameters,b.parameters,c.parameters],[override,params,params])
  assert.equal(a.request_id,newest.request_id)
  assert.deepEqual((await f.scheduler.config()).binding.parameter_defaults,override)
})

test('声明外的值、伪造仓库、非法分支、越界或缺少必填项均在启动前拒绝，支持可选项留空', async t => {
  const f = await withForm(t)
  await assert.rejects(f.bind({ ...f.base, main_package:{variant:'hitest', include:['*'], exclude:[]} }),/固定主包/)
  await assert.rejects(f.bind({ ...f.base, parameter_defaults:{}, allow_agent:true }), /构建基线分支/)
  await f.bind({ ...f.base, parameter_defaults:{} })
  await assert.rejects(f.submit(),/构建基线分支/)
  for (const invalid of [null, [], 'x', { branch:'x' }, { repositories:repos }, { key:'x' },
      {manifest_branch:'refs/heads/master'}, {collect_logs:'false'}, {parallelism:9}, {build_variant:'product'}]) {
    await assert.rejects(f.submit('', invalid && invalid.constructor === Object ? {...params,...invalid} : invalid), /参数|分支/)
  }
  assert.equal(f.calls.length,0)
  assert.deepEqual(await f.scheduler.history(scope.build_id), [])
  await f.submit('',params)
  assert.deepEqual(f.calls[0].input.parameters,params)
})

test('讨论助手只能使用已绑定默认值，无声明的旧服务不接受参数', async t => {
  const legacy = await fixture(t)
  await assert.rejects(legacy.bind({...binding,parameter_defaults:params}), /声明/)
  await assert.rejects(legacy.send({action:'pipeline-start', request_id:'', revision:(await legacy.scheduler.config()).revision,parameters:params}), /参数/)
  const f = await withForm(t)
  await f.bind({...f.base,allow_agent:true,parameter_defaults:params})
  const start = { ...scope,action:'pipeline-start' }
  await assert.rejects(f.scheduler.request(f.root,{...start,parameters:{...params,product:'new'}},true),/参数/)
  const first = await f.scheduler.request(f.root,start,true)
  assert.deepEqual(f.calls[0].input.parameters,params)
  assert.equal((await f.scheduler.request(f.root,start,true)).job.request_id, first.job.request_id)
  assert.equal(f.calls.length,1)
})

test('已声明的变体和 MANIFEST 分支若与平台明确提供的证据不一致，禁止登记', async t => {
  const f = await withForm(t)
  const initial = f.ctx.intercept
  const run = async (request_id, manifest_branch, variant, main = {}) => {
    f.ctx.intercept = (action, result) => {
      initial(action,result)
      if (action === 'artifacts') {
        result.repositories = [{repo_id:'MANIFEST',branch:manifest_branch,commit:'c'.repeat(40)}]
        result.build_variant = variant
        Object.assign(result.artifacts[0], main)
      }
      return result
    }
    return f.act(await f.submit(request_id,params))
  }
  const a = await run('', 'other','debug')
  assert.equal(a.state, 'mismatch')
  const b = await run(a.request_id, 'release/qa', 'hitest')
  assert.equal(b.state, 'mismatch')
  const empty = await run(b.request_id, 'release/qa', 'hitest', { variant: '' })
  assert.equal(empty.state, 'mismatch')
  const contradictory = await run(empty.request_id, 'release/qa', 'hitest', { variant: 'debug' })
  assert.equal(contradictory.state, 'mismatch')
  const aliases = await run(contradictory.request_id, 'release/qa', 'debug', { build_variant: 'debug', variant: 'hitest' })
  assert.equal(aliases.state, 'mismatch')
  assert.deepEqual(await f.list(),[])
  const c = await run(aliases.request_id,'release/qa','debug', { variant: '' })
  assert.equal(c.registered,true)
  const [main] = await f.idle()
  assert.equal(main.checkout_status,'unverified')
  assert.equal(main.variant_source,'platform')
})
