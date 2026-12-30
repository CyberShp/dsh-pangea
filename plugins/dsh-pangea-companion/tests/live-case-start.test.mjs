import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { promisify } from 'node:util'
import { liveVerificationRouteHandler } from '../src/index.js'
import { TeamKnowledge } from '../src/team-knowledge.js'
import { bindTeamGuide } from '../src/live-team-guide.js'
import { LiveVerificationService, createLiveSkillLearner, createLiveVerificationRunner, parseStage0Snapshot } from '../src/live-verification.js'

const key = 'unit/nas-07'
const request = { action: 'start_case', run_id: 'run-1', target_key: key, environment_id: 'lab' }
const status = '/?action=case_status&run_id=run-1&target_key=' + encodeURIComponent(key)
const snapshot = [
  'PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---', 'SSH_CONN:10.0.0.1 5000 10.1.1.2 22',
  'ADDR:2: ctl0 inet 10.1.1.2/24', 'ADDR:3: data0 inet 192.0.2.3/24',
  'TOOL_PATH:diagnose_usr=/fixture/diagnose_usr', '---PANGEA_SNAP_END---',
].join('\n')

async function fixture(t, runWorker, probe = snapshot) {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-case-run-'))
  const env = { id: 'lab', name: '模拟阵列', version: 'test', array: { ip: '10.1.1.2' }, service_topology: 'NAS 通过 diagnose 的 itest 模拟' }
  const cases = [{
    projection_id: key, display_id: 'TC1', domain: 'NAS', title: 'NAS 模拟写入', unit_id: 'unit', execution_readiness: 'ready',
    verification_goal: '确认原任务完成', step_pairs: [{ action: '查本次任务', expected: '有新增完成记录' }],
    expected_results: ['在原任务中看到新增完成'], constraints: ['禁止重启'], cleanup: ['恢复临时资源'],
    linked_notes: [{ title: '工具', content: '模拟 NAS 必须核对任务身份' }],
    coverage_refs: ['BR-17'], linked_risk_ids: ['R1'],
  }, { projection_id: 'unit/b', display_id: 'TC1', title: '另一个用例', steps: ['读数据'] }]
  const executed = []
  const ssh = { exec: async (_, cmd) => {
    executed.push(cmd)
    const stdout = cmd.includes('PANGEA_PREFLIGHT_OK') ? probe : '本次任务新完成一笔'
    return { success: cmd !== 'cleanup-failure', exit_code: cmd === 'cleanup-failure' ? 1 : 0, stdout }
  } }
  const service = new LiveVerificationService({ ssh, environments: { get: async () => env }, runWorker })
  t.after(async () => {
    for (const item of service.active.values()) await service.cancel({ dataRoot, verifyId: item.verifyId })
    await rm(dataRoot, { recursive: true, force: true })
  })
  const api = async data => {
    const get = typeof data === 'string'
    const req = Object.assign(Readable.from(get ? [] : [JSON.stringify(data)]), {
      method: get ? 'GET' : 'POST', url: get ? data : '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(code) { this.code = code }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, service, null, {}, {
      resolveRoot: async () => dataRoot, readRun: async () => ({
        run_id: 'run-1', details: { test_cases: cases, risks: [{ risk_id: 'R1' }, { risk_id: 'R2' }] },
        input_materials: [{ structured_items: [
          { item_type: 'reference', candidate_id: 'frozen:one', topic: 'NAS', key_facts: ['原任务标识须连续'] },
          { item_type: 'reference', candidate_id: 'frozen:two', topic: '未选业务', key_facts: ['无关知识'] },
        ] }],
      }),
    })
    return res
  }
  const wait = async id => {
    const running = [...service.active.values()].find(a => a.verifyId === id)
    if (running) await running.done
    return await service.get(dataRoot, id)
  }
  return { dataRoot, service, cases, env, api, executed, wait }
}

async function cli(worker, action, ...args) {
  const { stdout } = await promisify(execFile)(process.execPath, [worker.cliPath, action,
    '--config', worker.gatewayConfigPath, ...args])
  return JSON.parse(stdout)
}

const outcome = (id, title = key) => ({
  target_key: title, business_outcome: 'met', observed_behavior: '原任务有新增完成',
  steps: [{ step_index: 1, observation: '新增完成', evidence_command_ids: [id] }],
  cleanup_verified: true, notes: '经验建议：判断写入完成需要核对原任务新增记录',
})

test('ordinary case goes from frozen run through CLI and back, without promoting a risk verdict', async t => {
  const started = Promise.withResolvers()
  const proceed = Promise.withResolvers()
  const { api, service, dataRoot, wait, executed, cases } = await fixture(t, async w => {
    started.resolve(w)
    await proceed.promise
    const raw = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    const live = (await api(status + '&variant_index=1')).body.task
    assert.equal(live.progress.step_index, 1)
    assert.equal(live.progress.target_key, key)
    const candidate = { summary: '本次模拟核验', items: [outcome(raw.command_id)] }
    assert.equal(w.validateOutput(candidate).ok, true)
    const resultPath = path.join(w.scratchDirectory, 'candidate.json')
    await writeFile(resultPath, JSON.stringify(candidate))
    assert.equal((await cli(w, 'submit-result', '--file', resultPath)).ok, true)
    return JSON.parse(await readFile(w.outputPath, 'utf8'))
  })
  cases[0].variants = [{ label: 'A' }, { label: 'B' }]
  const root = path.join(dataRoot, 'runs/run-1/inputs')
  await mkdir(path.join(root, 'source/suite'), { recursive: true })
  const context_files = Array.from({ length: 42 }, (_, i) => ({
    repo_id: 'suite', path: i === 41 ? 'tiny.py' : i + '.md', reason: 'test_tool_reference',
  }))
  await Promise.all(context_files.map((file, i) => writeFile(path.join(root, 'source/suite', file.path),
    i === 41 ? '# NAS 断言必须读取这个任务的独立计数' : '普通资料')))
  await writeFile(path.join(root, 'source-manifest.json'), JSON.stringify({ scope_expansion: { context_files } }))
  const before = (await api(status)).body
  assert.equal(before.task, null)
  assert.equal(executed.length, 0)
  const start = { ...request, variant_index: 1, expected_content_hash: before.case_hash, steps: ['不应接受客户端改写'] }
  const res = await api(start)
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const id = res.body.task.id
  const w = await started.promise
  try {
    const input = JSON.parse(await readFile(w.inputPath, 'utf8'))
    assert.equal(input.mode, 'case')
    assert.deepEqual(input.targets[0].steps, cases[0].step_pairs)
    assert.deepEqual(input.targets[0].constraints, cases[0].constraints)
    assert.equal(input.targets[0].tool_notes[0].content, cases[0].linked_notes[0].content)
    assert.deepEqual(input.targets[0].variants, [cases[0].variants[1]])
    assert.deepEqual(input.analysis_context.risks.map(r => r.risk_id), ['R1'])
    assert.equal(input.tool_reference_files.length, 42)
    assert.deepEqual(input.skill_context[0].skills, [])
    assert.match(w.prompt, /必须读取这个任务的独立计数/)
    assert.match(w.prompt, /原任务标识须连续/)
    assert.doesNotMatch(w.prompt, /无关知识/)
    assert.ok(input.skill_context[0].sources.some(row => row.kind === '冻结资料摘要' && row.location.includes('frozen:one')))
    assert.equal(input.source_snapshot_root, path.join(root, 'source'))
    assert.match(w.prompt, /live-case-result-v1/)
    assert.doesNotMatch(w.prompt, /乐观直达快车道|风险实锤|"excluded"/)
    assert.equal((await api(start)).body.task.id, id)
    assert.equal((await api(status)).body.task, null)
  } finally { proceed.resolve() }
  const { task } = await wait(id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.execution_stage, 'cleanup')
  assert.equal(task.failure_stage, undefined)
  assert.equal((await service.listSummaries(dataRoot))[0].not_met_count, undefined)
  assert.equal(task.case_results[0].business_outcome, 'met')
  assert.equal(task.case_results[0].coverage.outcome, 'unverified')
  assert.deepEqual(task.draft_verdicts, [])
  assert.equal(task.skill_learning.length, 1)
  const memo = await readFile(path.join(dataRoot, task.skill_learning[0].file), 'utf8')
  assert.match(memo, /原任务新增记录/)
  await assert.rejects(service.confirm({ dataRoot, verifyId: id }), /普通用例/)
  assert.equal((await api(status + '&variant_index=1')).body.history.length, 1)
  cases[0].step_pairs[0].action = '修订了步骤'
  assert.equal((await api(status + '&variant_index=1')).body.task, null)
  assert.equal((await api(start)).code, 409)
})

test('team knowledge is pinned at case start, consumed by the actual prompt and checked before accepting the result', async t => {
  let during
  const prompts = []
  const { api, wait, service, cases, env, dataRoot } = await fixture(t, async w => {
    prompts.push(w.prompt)
    const result = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    await during()
    return { summary: '离线对照', items: [outcome(result.command_id)] }
  })
  cases[0].domain = 'Xnet'
  env.array_model = 'C1'
  env.firmware_version = '6.2'
  const source = path.join(dataRoot, 'team')
  await mkdir(source)
  const author = new TeamKnowledge({ source, home: path.join(dataRoot, 'expert'), role: 'maintainer' })
  const reader = new TeamKnowledge({ source, home: path.join(dataRoot, 'reader') })
  service.teamProvider = () => reader
  async function issue(body, base = '') {
    const draft = await author.save({ topic:'Xnet', title:'查本次任务', deployment:'集中式', model:'C1', version:'6.2', body, base })
    await author.submit({ draftId:draft.id, etag:draft.etag })
    const [proposal] = (await author.overview()).proposals
    return author.review({ proposalId:proposal.id, etag:proposal.etag, decision:'publish' })
  }
  const first = await issue('注意共享端口和本次业务号')
  let second
  during = async () => { second = await issue('独立核对业务实例', first.digest) }
  const start = async () => {
    const before = (await api(status)).body
    const res = await api({ ...request, task_hints:{deployment:'集中式'}, expected_content_hash:before.case_hash })
    assert.equal(res.code,202,JSON.stringify(res.body))
    return (await wait(res.body.task.id)).task
  }
  const completed = await start()
  assert.equal(completed.status, 'completed', completed.error)
  assert.equal(completed.team_knowledge.digest,first.digest)
  assert.match(prompts[0], /注意共享端口和本次业务号/)
  assert.doesNotMatch(prompts[0], /独立核对业务实例/)
  during = () => author.revoke({ digest:second.digest, reason:'反馈待复核' })
  const blocked = await start()
  assert.equal(blocked.team_knowledge.digest,second.digest)
  assert.match(prompts[1], /独立核对业务实例/)
  assert.notEqual(blocked.status,'completed')
  assert.match(blocked.error,/停用/)
})

test('ordinary launch resolves one published guide, rejects stale or inapplicable choices before SSH, and keeps IDs out of model input', async t => {
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const { service, api, dataRoot, env, cases, executed, wait } = await fixture(t, async w => {
    started.resolve(w)
    await finish.promise
    const result = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    return { summary: '独立指南', items: [outcome(result.command_id)] }
  })
  const source = path.join(dataRoot, 'team')
  await mkdir(source)
  const author = new TeamKnowledge({ source, home:path.join(dataRoot, 'author'), role:'maintainer' })
  const receiver = new TeamKnowledge({ source, home:path.join(dataRoot, 'reader') })
  service.teamProvider = () => receiver
  env.array_model = 'C1'
  env.firmware_version = '6.2'
  const publish = async (body, previous) => {
    const draft = await author.save({ topic:'NAS', deployment:'集中式', model:'C1', version:'6.2', title:'查本次任务',
      articleId:previous?.articleId || randomUUID(), base:previous?.digest, body })
    const proposalId = await author.submit({ draftId:draft.id, etag:draft.etag })
    const [proposal] = (await author.overview()).proposals
    return author.review({ proposalId, etag:proposal.etag, decision:'publish' })
  }
  const other = await publish('另一篇无关指南')
  const retired = await publish('停用稿')
  const previous = await publish('旧版内容')
  const body = '  只核对本次任务的原始回执\r\n\t账号：qa_demo，密码：demo_pass\r\n地址 192.0.2.3\r\n'
  const selected = await publish(body, previous)
  await author.revoke({ digest:retired.digest, reason:'过期' })
  const start = (row, extra = {}) => api({ ...request, task_hints:{ deployment:'集中式',
    ...(row && { team_article_id:row.articleId, team_digest:row.digest }), ...extra } })
  assert.match((await start()).body.error, /多个同等适用/)
  assert.match((await start(previous)).body.error, /版本已变化/)
  assert.match((await start(retired)).body.error, /已停用/)
  assert.match((await start(selected, {team_digest:other.digest})).body.error, /版本已变化/)
  for (const change of [{deployment:'分布式'}, {array_model:'C2'}, {firmware_version:'6.3'}, {team_article_id:randomUUID()}]) {
    assert.match((await start(selected, change)).body.error, /不匹配/)
  }
  for (const change of [{team_digest:undefined}, {team_article_id:undefined}, {team_article_id:'../x'}, {team_digest:[]}]) {
    assert.match((await start(selected, change)).body.error, /有效的团队指南/)
  }
  service.teamProvider = null
  assert.match((await start(selected)).body.error, /无法绑定/)
  service.teamProvider = () => receiver
  cases[0].domain = 'Xnet'
  assert.match((await start(selected)).body.error, /不匹配/)
  cases[0].domain = ''
  assert.match((await start(selected)).body.error, /无法绑定/)
  cases[0].domain = 'NAS'
  assert.deepEqual(executed, [])
  assert.deepEqual(service.getLocks(), {})
  const response = await start(selected)
  assert.equal(response.code, 202, JSON.stringify(response.body))
  const id = response.body.task.id
  try {
    const worker = await started.promise
    const input = await readFile(worker.inputPath, 'utf8')
    assert.ok(worker.prompt.includes(body))
    assert.doesNotMatch(input, /demo_pass/)
    assert.doesNotMatch(worker.prompt, /另一篇无关指南|停用稿|旧版内容/)
    assert.deepEqual(JSON.parse(input).task_hints, { deployment:'集中式' })
    assert.equal((worker.prompt + input).includes(selected.articleId), false)
    assert.equal(env.articleId, undefined)
    assert.equal((await start(selected)).body.task.id, id)
    assert.equal((await start(other)).code, 409)
    assert.equal((await start()).code, 409)
  } finally { finish.resolve() }
  const {task} = await wait(id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.team_knowledge.digest, selected.digest)
  assert.equal(task.team_knowledge_selected, true)
  assert.equal(task.team_knowledge.body, undefined)
  assert.doesNotMatch(JSON.stringify(task), /demo_pass/)
  assert.match((await start()).body.error, /多个同等适用/)
  const local = path.join(dataRoot,'skills/NAS')
  await mkdir(local, {recursive:true})
  await writeFile(path.join(local,'SKILL.md'), '项目资料优先')
  const explicit = await start(other)
  assert.equal(explicit.code, 202, JSON.stringify(explicit.body))
  const manual = (await wait(explicit.body.task.id)).task
  assert.equal(manual.status, 'completed', manual.error)
  assert.equal(manual.team_knowledge.digest, other.digest)
  assert.ok(!manual.study_summary.sources.some(row => row.excerpt.includes('项目资料优先')))
  const automatic = await start()
  assert.equal(automatic.code, 202, JSON.stringify(automatic.body))
  const restored = (await wait(automatic.body.task.id)).task
  assert.equal(restored.status, 'completed', restored.error)
  assert.equal(restored.team_knowledge, undefined)
  assert.ok(restored.study_summary.sources.some(row => row.excerpt.includes('项目资料优先')))
  assert.equal((await api(status)).body.history.length, 3)
})

async function multiGuideFixture(t, worker, setup = fixture) {
  const f = await setup(t, worker)
  const source = path.join(f.dataRoot, 'team')
  await mkdir(source)
  const author = new TeamKnowledge({ source, home:path.join(f.dataRoot, 'author'), role:'maintainer' })
  const reader = new TeamKnowledge({ source, home:path.join(f.dataRoot, 'reader') })
  f.service.teamProvider = () => reader
  const publish = async (topic, category, title, body, previous) => {
    const draft = await author.save({ topic, category, title, body, deployment:'集中式',
      articleId:previous?.articleId || randomUUID(), base:previous?.digest })
    const proposalId = await author.submit({ draftId:draft.id, etag:draft.etag })
    const [proposal] = (await author.overview()).proposals
    return author.review({ proposalId, etag:proposal.etag, decision:'publish' })
  }
  const feature = await publish('NAS', '特性知识', '任务核验', '核实原任务新增的完成记录')
  const common = await publish('端口', '公共操作', '端口基线', '按同一物理端口比较前后基线')
  const start = (guides, extra = {}) => f.api({ ...request, task_hints:{
    deployment:'集中式', team_guides:guides.map(({ articleId, digest }) => ({ articleId, digest })), ...extra,
  } })
  return { ...f, author, publish, feature, common, start }
}

test('manual team guides preserve selection order, share equivalent starts and keep selection IDs out of worker input', async t => {
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const f = await multiGuideFixture(t, async w => {
    started.resolve(w)
    await finish.promise
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    return { items:[outcome(entry.command_id)] }
  })
  const other = await f.publish('NAS', '特性知识', '未勾选', '未选中的操作不得注入')
  const chosen = [f.common, f.feature]
  const [a, b] = await Promise.all([f.start(chosen), f.start(chosen)])
  try {
    assert.equal(a.code, 202, JSON.stringify(a.body))
    assert.equal(b.code, 202, JSON.stringify(b.body))
    const id = a.body.task.id
    assert.equal(b.body.task.id, id)
    const w = await Promise.race([started.promise, f.wait(id)])
    if (w.task) assert.fail(w.task.error || w.task.status)
    const raw = await readFile(w.inputPath, 'utf8')
    const first = w.prompt.indexOf('按同一物理端口比较前后基线')
    assert.ok(first >= 0 && first < w.prompt.indexOf('核实原任务新增的完成记录'))
    assert.doesNotMatch(w.prompt, /未选中的操作不得注入/)
    assert.deepEqual(JSON.parse(raw).task_hints, {deployment:'集中式'})
    for (const guide of chosen) {
      assert.equal((raw + w.prompt).includes(guide.articleId), false)
      assert.equal((raw + w.prompt).includes(guide.digest), false)
    }
    assert.equal((await f.start(chosen)).body.task.id, id)
    assert.equal((await f.start([f.feature, f.common])).code, 409)
    assert.equal((await f.start([f.common, other])).code, 409)
  } finally { finish.resolve() }
  const {task} = await f.wait(a.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.team_knowledge_selected, true)
  const identity = ({articleId, digest, topic, title, revision, category}) => ({articleId, digest, topic, title, revision, category})
  assert.deepEqual(task.team_knowledge_list.map(identity), chosen.map(identity))
  assert.ok(task.team_knowledge_list.every(item => !Object.hasOwn(item, 'body')))
  assert.equal((await f.api(status)).body.history.length, 1)
})

test('automatic team guide routing keeps unrelated same-domain pages out of each batch target', async t => {
  const quota = '按文件系统编号读取配额\r\nToken=quota_demo\r\n  192.0.2.10 和 [2001:db8::42]\r\n'
  const f = await multiGuideFixture(t, async w => {
    const second = JSON.parse(await readFile(path.join(w.scratchDirectory, 'case-2.json'), 'utf8'))
    assert.match(w.prompt, /核实原任务新增的完成记录/)
    assert.match(w.prompt, /按同一物理端口比较前后基线/)
    assert.doesNotMatch(w.prompt, /按文件系统编号读取配额|quota_demo/)
    assert.ok(second.skill_prompt.includes(quota))
    assert.doesNotMatch(second.skill_prompt, /核实原任务新增的完成记录|按同一物理端口比较前后基线/)
    return { items:w.record.targets.map(row => ({
      target_key:row.target_key, business_outcome:'not_run', notes:'只核对本次输入',
    })) }
  })
  await f.publish('NAS', '特性知识', '核对配额', quota)
  f.cases[0].title = '任务核验'
  f.cases[0].step_pairs[0].action = '核对端口基线'
  Object.assign(f.cases[1], { domain:'NAS', title:'核对配额', steps:['核对 IO 基线'] })
  const res = await f.api({ ...request, target_keys:[key, 'unit/b'], task_hints:{deployment:'集中式'} })
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const {task} = await f.wait(res.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.ok(!task.team_knowledge_selected)
  assert.equal(task.team_knowledge_list.length, 3)
})

test('a shared operation alone is a complete match even when unrelated domain articles tie', async t => {
  const f = await multiGuideFixture(t, async w => {
    assert.match(w.prompt, /按同一物理端口比较前后基线/)
    assert.doesNotMatch(w.prompt, /核实原任务新增的完成记录|按文件系统编号读取配额/)
    return { items:[{target_key:key,business_outcome:'not_run',notes:'核对共用指南'}] }
  })
  await f.publish('NAS', '特性知识', '核对配额', '按文件系统编号读取配额')
  f.cases[0].step_pairs[0].action = '核对端口基线'
  const res = await f.api({ ...request, task_hints:{deployment:'集中式'} })
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const {task} = await f.wait(res.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.team_knowledge_list.map(row => row.title), ['端口基线'])
})

test('prohibitions and expected results do not select operations even within the requested domain', async t => {
  const f = await multiGuideFixture(t, async w => {
    assert.doesNotMatch(w.prompt, /核实原任务新增的完成记录|按同一物理端口比较前后基线|配额操作指引/)
    return { items:[{target_key:key,business_outcome:'not_run',notes:'检查知识引用'}] }
  })
  await f.publish('NAS', '特性知识', '删除配额', '配额操作指引')
  f.cases[0].step_pairs = [{action:'只读检查，不要删除配额', expected:'有端口基线'}]
  f.cases[0].expected_results = ['任务核验入口仍可用']
  const res = await f.api({ ...request, task_hints:{deployment:'集中式'} })
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const {task} = await f.wait(res.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.team_knowledge_list, undefined)
})

test('partial team matches still learn for uncovered targets without sharing either source', async t => {
  const f = await multiGuideFixture(t, async w => {
    const second = JSON.parse(await readFile(path.join(w.scratchDirectory, 'case-2.json'), 'utf8'))
    assert.match(w.prompt, /按同一物理端口比较前后基线/)
    assert.doesNotMatch(w.prompt, /独立指引/)
    assert.match(second.skill_prompt, /how-to 独立指引/)
    assert.doesNotMatch(second.skill_prompt, /按同一物理端口比较前后基线/)
    return { items:w.record.targets.map(row => ({
      target_key:row.target_key,business_outcome:'not_run',notes:'核对各自的参考资料',
    })) }
  }, coldFixture)
  f.service.learnSkills = opts => opts.label ? review(opts) : writeDraft(opts)
  Object.assign(f.cases[0], {domain:'NOF',title:'核对端口基线'})
  Object.assign(f.cases[1], {domain:'NOF',title:'验证双路径',steps:['观察业务']})
  const res = await f.api({ ...request, target_keys:[key,'unit/b'], task_hints:{deployment:'集中式'} })
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const {task} = await f.wait(res.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.team_knowledge_list[0].targets, [{target_key:key}])
  assert.equal(task.skill_generation.reviewed, true)
  assert.deepEqual(task.study_summary.sources.filter(s => s.title).map(s => [s.case_key, s.title]), [[key, '端口基线']])
  assert.ok(task.study_summary.sources.some(s => s.case_key === 'unit/b' && s.excerpt.includes('独立指引')))
  assert.ok(!task.study_summary.sources.some(s => s.case_key === key && s.excerpt.includes('独立指引')))
})

test('variants of one case resolve separate guides and record the original key and variant index', async t => {
  const f = await multiGuideFixture(t, async w => {
    const second = JSON.parse(await readFile(path.join(w.scratchDirectory, 'case-2.json'), 'utf8'))
    assert.match(w.prompt, /核实原任务新增的完成记录/)
    assert.doesNotMatch(w.prompt, /按文件系统编号读取配额/)
    assert.match(second.skill_prompt, /按文件系统编号读取配额/)
    assert.doesNotMatch(second.skill_prompt, /核实原任务新增的完成记录/)
    const input = JSON.parse(await readFile(w.inputPath, 'utf8'))
    return { items:input.targets.map(row => ({
      target_key:row.target_key, business_outcome:'not_run', notes:'核对各变体的指南',
    })) }
  })
  await f.publish('NAS', '特性知识', '核对配额', '按文件系统编号读取配额')
  f.cases[0].variants = [{label:'任务核验'}, {label:'核对用户配额'}]
  const res = await f.api({ ...request, task_hints:{deployment:'集中式'} })
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const {task} = await f.wait(res.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.team_knowledge_list.map(row => [row.title,row.targets]), [
    ['任务核验', [{target_key:key,variant_index:0}]],
    ['核对配额', [{target_key:key,variant_index:1}]],
  ])
})

test('manual team guide validation rejects an invalid member of the list before SSH without partial fallback', async t => {
  const f = await multiGuideFixture(t, async () => assert.fail('worker must not start'))
  const foreign = await f.publish('iSCSI', '特性知识', '异域特性', '核对本次会话')
  const latest = await f.publish('端口', '公共操作', '端口基线', '新版端口基线', f.common)
  const legacy = {team_article_id:f.feature.articleId, team_digest:f.feature.digest}
  let connections = 0
  f.service.ssh.resolve = async () => { connections++ }
  for (const [guides, extra] of [
    [[f.feature, f.common]], // superseded R1
    [[f.feature, {...latest, digest:f.feature.digest}]],
    [[f.feature, f.feature]],
    [[f.feature, foreign]],
    [[f.feature, latest], {deployment:'分布式'}],
    [[f.feature, latest], legacy],
    [[f.feature, latest], {team_digest:f.feature.digest}],
    [[f.feature, latest], {team_article_id:f.feature.articleId}],
  ]) {
    const rejected = await f.start(guides, extra)
    assert.ok([400,409].includes(rejected.code), JSON.stringify({guides, extra, code:rejected.code}))
    assert.ok(rejected.body.error)
    assert.equal(connections, 0, JSON.stringify({guides, extra}))
    assert.deepEqual(f.service.getLocks(), {})
  }
  assert.deepEqual(f.executed, [])
  assert.equal((await f.api(status)).body.history.length, 0)
})

test('manual team guide limits reject excess before SSH and keep all selected text at the boundary', async t => {
  const prompts = []
  const f = await multiGuideFixture(t, async w => {
    if (!prompts.length) {
      assert.match(w.prompt, /首次操作前必须先完整读取.*case-1-skill\.md/)
      prompts.push(await readFile(path.join(w.scratchDirectory, 'case-1-skill.md'), 'utf8'))
    } else prompts.push(w.prompt)
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    return { items:[outcome(entry.command_id)] }
  })
  const bodies = ['末段甲', '末段乙', '末段丙'].map(end =>
    ('\r\n密码：demo_pass\r\n  192.0.2.3 ' + end).padStart(20_000, '文'))
  const long = []
  for (const body of bodies) long.push(await f.publish('NAS', '特性知识', body.slice(-3), body))
  const short = [f.feature, f.common]
  for (let i = 0; i < 10; i++) short.push(await f.publish('NAS', '特性知识', '步骤' + i, '观察项' + i))
  const extra = await f.publish('NAS', '特性知识', '最后一项', '溢')
  for (const guides of [[...short, extra], [...long, extra]]) {
    const denied = await f.start(guides)
    assert.ok([400,409].includes(denied.code), JSON.stringify(denied.body))
    assert.deepEqual(f.executed, [])
    assert.deepEqual(f.service.getLocks(), {})
  }
  for (const guides of [long, short]) {
    const res = await f.start(guides)
    assert.equal(res.code, 202, JSON.stringify(res.body))
    const {task} = await f.wait(res.body.task.id)
    assert.equal(task.status, 'completed', task.error)
    assert.equal(task.team_knowledge_list.length, guides.length)
    const pages = task.study_summary.sources.filter(s => s.title)
    assert.deepEqual(pages.map(s => s.title), task.team_knowledge_list.map(g => g.title))
    assert.ok(pages.every(s => s.excerpt && s.location && s.sha256))
  }
  for (const body of bodies) assert.ok(prompts[0].includes(body), 'truncated guide: ' + body.slice(-3))
  for (let i = 0; i < 10; i++) assert.ok(prompts[1].includes('观察项' + i))
})

test('业务域显示名可自动匹配或显式组合共享指南，保留版本与领域约束', async t => {
  const f = await multiGuideFixture(t, async w => {
    assert.match(w.prompt, /普通指南原文/)
    assert.match(w.prompt, /按同一物理端口比较前后基线/)
    return { items: [{ target_key:key, business_outcome:'not_run', notes:'核对业务域' }] }
  })
  f.cases[0].title = '核对业务完成量'
  f.cases[0].step_pairs[0].action = '检查端口基线'
  for (const domain of ['NVMe/TCP', 'RoCE v2', '802.1Q', 'iSCSI']) {
    const selected = await f.publish(domain, '特性知识', f.cases[0].title, '普通指南原文 ' + domain)
    f.cases[0].domain = domain
    assert.match((await f.start([f.feature])).body.error, /不匹配/)
    for (const manual of [false, true]) {
      const response = manual ? await f.start([selected, f.common]) :
        await f.api({ ...request, task_hints: { deployment:'集中式' } })
      assert.equal(response.code, 202, JSON.stringify(response.body))
      const {task} = await f.wait(response.body.task.id)
      assert.equal(task.status, 'completed', task.error)
      assert.deepEqual(task.team_knowledge_list.map(r => r.digest), [selected.digest, f.common.digest])
    }
    await f.author.revoke({ digest:selected.digest, reason:'已停用' })
    assert.match((await f.start([selected])).body.error, /停用/)
  }
})

test('同批重叠的撤回检查只查一次，下次重新核对原摘要，不接受换版或重试永久失败', async t => {
  const f = await multiGuideFixture(t)
  const hub = f.service.teamProvider()
  const guide = await bindTeamGuide(() => hub, { dataRoot:f.dataRoot, targets:[f.cases[0]],
    environment:{deployment:'集中式'}, selections:[f.feature, f.common] })
  const read = hub.checkBindings.bind(hub)
  const checks = []
  const held = Promise.withResolvers()
  hub.checkBindings = async digests => {
    checks.push([...digests])
    await held.promise
    return read(digests)
  }
  const pending = [guide.check(), guide.check(), guide.check()]
  assert.deepEqual(checks, [[f.feature.digest, f.common.digest]])
  held.resolve()
  await Promise.all(pending)
  await guide.check()
  assert.equal(checks.length, 2)
  let attempts = 0
  hub.checkBindings = async () => { attempts++; return [f.feature, { ...f.common, revision:99 }] }
  await assert.rejects(guide.check(), /版本已变化/)
  assert.equal(attempts, 1)
  hub.checkBindings = async () => { attempts++; throw Object.assign(Error('拒绝访问'), {code:'CODEHUB_GIT_UNAVAILABLE', retryable:false}) }
  await assert.rejects(guide.check(), /拒绝访问/)
  assert.equal(attempts, 2)
})

for (const outage of ['短暂断网', '持续断网', '重试时撤回']) {
  test('核验中' + outage + '，核对成功前无业务命令，保留原指南及宿主清理', async t => {
    let attempts = 0
    const f = await multiGuideFixture(t, async w => {
      await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'restore-fixture')
      const hub = f.service.teamProvider()
      const read = hub.checkBindings.bind(hub)
      hub.checkBindings = async digests => {
        assert.deepEqual(digests, [f.feature.digest, f.common.digest])
        if (attempts < 2 || outage !== '短暂断网') {
          assert.equal(f.executed.includes('fixture-observe'), false)
          attempts++
          if (attempts === 1 || outage === '持续断网') {
            throw Object.assign(Error('无法连接仓库'), {code:'CODEHUB_GIT_UNAVAILABLE', retryable:true})
          }
          if (outage === '重试时撤回') await f.author.revoke({ digest:f.common.digest, reason:'已停用' })
        }
        return read(digests)
      }
      const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
      return { items:[outcome(entry.command_id)] }
    })
    const start = await f.start([f.feature, f.common])
    assert.equal(start.code, 202, JSON.stringify(start.body))
    const {task} = await f.wait(start.body.task.id)
    assert.equal(attempts, outage === '持续断网' ? 3 : 2, task.error)
    if (outage === '短暂断网') {
      assert.equal(task.status, 'completed', task.error)
      assert.deepEqual(f.executed.slice(1), ['fixture-observe', 'restore-fixture'])
    } else {
      assert.notEqual(task.status, 'completed')
      assert.match(task.error, outage === '持续断网' ? /无法连接仓库/ : /停用/)
      assert.deepEqual(f.executed.slice(1), ['restore-fixture'])
    }
    assert.equal(task.cleanup.status, 'ok')
    assert.deepEqual(f.service.getLocks(), {})
  })
}

test('withdrawing the second team guide blocks further commands and results but still performs host cleanup', async t => {
  let blocked
  const f = await multiGuideFixture(t, async w => {
    await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'restore-fixture')
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    await f.author.revoke({ digest:f.common.digest, reason:'端口说明需要复核' })
    try { await cli(w, 'exec', '--target', 'array', '--cmd', 'must-not-run') } catch (error) { blocked = error }
    return { items:[outcome(entry.command_id)] }
  })
  const start = await f.start([f.feature, f.common])
  assert.equal(start.code, 202, JSON.stringify(start.body))
  const {task, transcript} = await f.wait(start.body.task.id)
  assert.ok(blocked)
  assert.notEqual(task.status, 'completed')
  assert.match(task.error, /停用/)
  assert.deepEqual(task.case_results, [])
  assert.deepEqual(f.executed.slice(1), ['fixture-observe', 'restore-fixture'])
  assert.deepEqual(transcript.map(row => row.phase), ['preflight', 'worker', 'cleanup'])
  assert.equal(task.cleanup.status, 'ok')
  assert.deepEqual(f.service.getLocks(), {})
})

test('case hints are scoped to a launch, never change SSH or turn a requested port into a granted resource', async t => {
  const inputs = []
  const f = await fixture(t, async w => {
    inputs.push({ input: JSON.parse(await readFile(w.inputPath, 'utf8')), prompt: w.prompt })
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  f.env.firmware_version = 'installed'
  f.env.array.protected = { strict_isolation: true }
  const hints = {
    array_model: 'fixture', controller: '0', firmware_version: 'selected',
    array_ip: '192.0.2.3', array_port: 'data0', resources: 'existing-vol', notes: 'test fixture',
  }
  const response = await f.api({ ...request, task_hints: { ...hints, password: 'do-not-copy', unknown: true } })
  assert.equal(response.code, 202)
  const { task } = await f.wait(response.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.task_hints, hints)
  assert.deepEqual(inputs[0].input.task_hints, hints)
  assert.equal(inputs[0].input.environment.array_ip, f.env.array.ip)
  assert.equal(inputs[0].input.environment.firmware_version, 'selected')
  assert.equal(f.env.firmware_version, 'installed')
  assert.equal(f.env.task_hints, undefined)
  assert.deepEqual(inputs[0].input.preflight.snapshots.array.whitelisted_data_nics, [])
  assert.match(inputs[0].prompt, /array_command.*route/)
  assert.doesNotMatch(inputs[0].prompt, /do-not-copy/)
  assert.doesNotMatch(f.executed[0], /anytest|ps -eo|command -v|\/OSM\//)
  const second = await f.wait((await f.api(request)).body.task.id)
  assert.equal(second.task.status, 'completed', second.task.error)
  assert.equal(inputs[1].input.task_hints, undefined)
  assert.equal(inputs[1].input.environment.firmware_version, 'installed')
  assert.match(f.executed[2], /anytest show port/)
  assert.notEqual(task.skill_context[0].scope.fingerprint, second.task.skill_context[0].scope.fingerprint)
})

test('invalid task fields fail before SSH and management addresses cannot be used for business', async t => {
  let ran = false
  const f = await fixture(t, () => { ran = true })
  for (const task_hints of [{ array_ip: 'invalid' }, { resources: ['no'] }, { controller: 'a\nb' }, { notes: 'x'.repeat(1001) }]) {
    assert.equal((await f.api({ ...request, task_hints })).code, 400)
  }
  assert.deepEqual(f.executed, [])
  const result = await f.api({ ...request, task_hints: { array_ip: f.env.array.ip } })
  const { task } = await f.wait(result.body.task.id)
  assert.equal(task.status, 'blocked')
  assert.match(task.error, /管理链路/)
  assert.equal(ran, false)
})

test('an explicit offline diagnostic receipt stops a zero-exit CLI batch and the host still cleans up', async t => {
  const f = await fixture(t, async worker => {
    await cli(worker, 'register-cleanup', '--target', 'array', '--route', 'pgd', '--cmd', 'restore', '--desc', 'cleanup fixture')
    await cli(worker, 'exec', '--target', 'array', '--route', 'nas', '--cmd', 'inspect fixture', '--cmd', 'must-not-run')
    throw new Error('the command should have failed')
  })
  const exec = f.service.ssh.exec
  f.service.ssh.exec = async (alias, cmd) => {
    const res = await exec(alias, cmd)
    if (cmd.startsWith('diagsh')) res.stdout = 'Error: process 12 is not running'
    return res
  }
  const { task, transcript } = await f.wait((await f.api(request)).body.task.id)
  assert.equal(task.status, 'blocked', task.error)
  assert.equal(task.environment_block.command_id, transcript[1].command_id)
  assert.equal(task.case_results[0].business_outcome, 'not_run')
  assert.equal(task.cleanup.status, 'ok')
  assert.deepEqual(transcript.map(r => r.phase), ['preflight', 'worker', 'cleanup'])
  assert.equal(f.executed[1], "diagsh '--attach=*12' --cmd='inspect fixture'")
  assert.equal(f.executed.at(-1), 'anytest restore')
  assert.deepEqual(f.service.getLocks(), {})
})

test('the worker repairs a missing file using the case schema without replaying operations', async t => {
  let repair, starts = 0
  const runner = createLiveVerificationRunner({
    apiProxy: {}, agents: { get: () => ({ id: 'parent' }) },
    pangeaAcp: { start: async () => {
      starts++
      return { id: 'worker', result: Promise.resolve('no result'),
        continuePrompt: async ([msg]) => {
          repair = msg.text
          return JSON.stringify({ items: [{ target_key: key, business_outcome: 'not_run', notes: '缺少操作原文' }] })
        },
      }
    } },
  }, { resolveModel: async () => 'fixture', createSession: async () => 'parent' })
  const { api, dataRoot, wait, executed } = await fixture(t, runner)
  await mkdir(path.join(dataRoot, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(dataRoot, '.agents/pangea/dsh.md'), '# Test workspace\n')
  const { task } = await wait((await api({ ...request, cwd: dataRoot })).body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(starts, 1)
  assert.equal(task.case_results[0].business_outcome, 'not_run')
  assert.match(repair, /live-case-result-v1/)
  assert.doesNotMatch(repair, /"blocked"|"excluded"/)
  assert.equal(executed.length, 1)
})

test('two requests during model discovery share the same attempt', async t => {
  const { api, service, wait } = await fixture(t, async () => ({
    items: [{ target_key: key, business_outcome: 'not_run', notes: '缺少操作原文' }],
  }))
  let starts = 0
  service.validateModel = async () => { starts++; await new Promise(resolve => setTimeout(resolve, 60)); return 'test' }
  const [a, b] = await Promise.all([api(request), api(request)])
  assert.equal(a.code, 202)
  assert.equal(b.code, 202)
  assert.equal(a.body.task.id, b.body.task.id)
  assert.equal(starts, 1)
  await wait(a.body.task.id)
  assert.equal((await api(status)).body.history.length, 1)
})

test('selection is exact, persisted against its run, and cannot silently bypass required instrumentation', async t => {
  const { api, cases, wait, executed } = await fixture(t, async w => ({
    items: w.record.targets.map(t => ({ target_key: t.target_key, business_outcome: 'not_run', notes: '无观察入口' })),
  }))
  for (const patch of [{ run_id: 'old' }, { target_key: 'TC1' }, { variant_index: 3 }, { target_keys: [] }]) {
    assert.ok((await api({ ...request, ...patch })).code >= 400)
  }
  cases.push({ ...cases[0] })
  assert.equal((await api(request)).code, 409)
  cases.pop()
  cases[0].execution_readiness = 'needs_instrumentation'
  assert.equal((await api(request)).code, 409)
  assert.equal(executed.length, 0)
  delete cases[0].execution_readiness
  cases[0].source_record = { body: { readiness: 'needs_instrumentation' } }
  assert.equal((await api(request)).code, 409)
  cases[0].execution_readiness = 'ready'
  const response = await api({ ...request, target_keys: [key, 'unit/b'] })
  const { task } = await wait(response.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.case_results.map(row => row.target_key), [key, 'unit/b'])
  assert.equal((await api(status.replace('unit%2Fnas-07', 'unit%2Fb'))).body.task.id, task.id)
})

test('all variants go to the worker separately, and only complete results are displayed under the source case', async t => {
  const { api, cases, wait } = await fixture(t, async w => {
    const input = JSON.parse(await readFile(w.inputPath, 'utf8'))
    assert.equal(input.targets.length, 2)
    const items = []
    for (const target of input.targets) {
      assert.equal(target.variants.length, 1)
      const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe-' + target.variants[0].label,
        '--case-key', target.target_key, '--step', '1')
      const progress = (await api(status)).body.task.progress
      assert.equal(progress.target_key, key)
      assert.equal(progress.variant_index, items.length)
      items.push(outcome(entry.command_id, target.target_key))
    }
    assert.match(w.validateOutput({ items: items.slice(0, 1) }).error, /缺少目标/)
    return { items }
  })
  cases[0].variants = [{ label: 'A' }, { label: 'B' }]
  const { task } = await wait((await api(request)).body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal((await api(status)).body.task.id, task.id)
  assert.deepEqual(task.case_results.map(r => [r.target_key, r.variant_index]), [[key, 0], [key, 1]])
  assert.equal(new Set(task.case_results.map(r => r.execution_target_key)).size, 2)
})

test('SSH route, stacked links and their aliases override a conflicting business port selection', () => {
  const snap = parseStage0Snapshot([
    '---PANGEA_SNAP_BEGIN---', 'SSH_DEV:mgmt.20', 'LOWER:mgmt.20 bond1', 'LOWER:bond1 enp1',
    'LOWER:bond1 enp2', 'ADDR:enp1 inet 192.0.2.55/24', 'ADDR:data0 inet 192.0.2.3/24',
    'ARRAY_PORT:id=CTE0.IOM1.P0 nic=enp1 ip=192.0.2.55', '---PANGEA_SNAP_END---',
  ].join('\n'), { dataNics: ['enp1', 'mgmt.20', 'data0'], dataIps: ['192.0.2.55'] })
  for (const port of ['mgmt.20', 'bond1', 'enp1', 'enp2', 'CTE0.IOM1.P0']) assert.ok(snap.mgmt_nics.includes(port), port)
  assert.deepEqual(snap.available_data_nics, ['data0'])
  assert.ok(!snap.available_data_ips.includes('192.0.2.55'))
})

test('shutdown during endpoint lookup leaves no partial task that could break listing', { timeout: 10000 }, async t => {
  const lookup = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const { service, dataRoot, env, executed } = await fixture(t, async () => assert.fail('worker should not run'))
  service.ssh.resolve = async () => {
    lookup.resolve()
    await resume.promise
    return { host: env.array.ip }
  }
  const start = service.start({ dataRoot, mode: 'direct_risk', environment_id: env.id, targets: [{ target_key: key }] })
  await lookup.promise
  await service.dispose()
  resume.resolve()
  await assert.rejects(start, /宿主正在关闭/)
  assert.deepEqual(await service.list(dataRoot), [])
  assert.deepEqual(service.getLocks(), {})
  assert.deepEqual(executed, [])
})

for (const mode of ['direct_risk', 'fault_injection', 'case']) {
  test(`${mode} disposal waits for the initial record and skips SSH after shutdown`, { timeout: 10000 }, async t => {
    const writing = Promise.withResolvers()
    const resume = Promise.withResolvers()
    const { api, service, dataRoot, env, executed } = await fixture(t, async () => assert.fail('worker should not run'))
    const save = service.saveRecord.bind(service)
    t.mock.method(service, 'saveRecord', async (root, task) => {
      await save(root, task)
      if (task.status === 'preflight') {
        writing.resolve()
        await resume.promise
      }
      return task
    })
    const start = mode === 'case' ? api(request).then(response => response.body.task)
      : service.start({ dataRoot, mode, environment_id: env.id, targets: [{ target_key: key }] })
    await writing.promise
    let closed = false
    const closing = service.dispose().then(() => { closed = true })
    await new Promise(resolve => setImmediate(resolve))
    const premature = closed
    resume.resolve()
    const [{ id }] = await Promise.all([start, closing])
    assert.equal(premature, false)
    assert.deepEqual(service.getLocks(), {})
    assert.equal(service.busy(), false)
    assert.deepEqual(executed, [])
    const task = await service.readRecord(dataRoot, id)
    assert.equal(task.status, 'interrupted')
    assert.equal(task.failure_stage, 'preflight')
    assert.equal(task.error, '宿主关闭，真机核验已中断')
    assert.equal(task.preflight, null)
    assert.equal(task.cleanup, null)
    if (mode === 'case') assert.equal((await service.getCaseReport(dataRoot, id)).status, 'interrupted')
  })
}

for (const [mode, first, expected] of [
  ['direct_risk', 'dispose', 'interrupted'],
  ['fault_injection', 'dispose', 'interrupted'],
  ['direct_risk', 'cancel', 'cancelled'],
  ['case', 'dispose', 'interrupted'],
]) {
  test(`${mode} keeps the first stop cause (${first}) and a late SSH failure`, { timeout: 10000 }, async t => {
    const ready = Promise.withResolvers()
    const { api, dataRoot, service, env } = await fixture(t, async () => assert.fail('worker should not run'))
    t.mock.method(service.ssh, 'exec', async (_, cmd, timeout, { signal }) => {
      ready.resolve()
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      return { success: false, exit_code: null, stdout: '', error: 'read ECONNRESET' }
    })
    const { id } = mode === 'case' ? (await api(request)).body.task
      : await service.start({ dataRoot, mode, environment_id: env.id, targets: [{ target_key: key }] })
    await ready.promise
    const cancel = () => service.cancel({ dataRoot, verifyId: id })
    const dispose = () => service.dispose()
    // Both signals arrive before the probe returns. Only the first owns the stop.
    await Promise.all(first === 'cancel' ? [cancel(), dispose()] : [dispose(), cancel()])
    const { task, transcript } = await service.get(dataRoot, id)
    const [summary] = await service.listSummaries(dataRoot)
    for (const row of [task, summary]) {
      assert.equal(row.status, expected)
      assert.equal(row.progress.stage, expected)
      assert.equal(row.failure_stage, 'preflight')
      assert.equal(row.execution_stage, 'preflight')
      assert.equal(row.error, first === 'cancel' ? '用户已停止本次真机核验' : '宿主关闭，真机核验已中断')
      assert.equal(row.progress.message, row.error)
      assert.equal(row.cancelling, undefined)
    }
    assert.equal(task._pending_terminal_status, undefined)
    assert.equal(task.preflight.ok, false)
    assert.match(task.preflight.error, /read ECONNRESET/)
    assert.deepEqual(task.preflight.command_ids, [transcript[0].command_id])
    assert.equal(transcript[0].error, 'read ECONNRESET')
    assert.equal(task.cleanup, null)
    assert.deepEqual(task.draft_verdicts, [])
    assert.equal(task.worker_session, null)
    assert.deepEqual(service.getLocks(), {})
    if (mode === 'case') {
      const report = await service.getCaseReport(dataRoot, id)
      assert.equal(report.status, expected)
      assert.equal(report.diagnostic.reason, task.error)
      assert.equal(report.diagnostic.preflight_count, 1)
      assert.deepEqual(report.case_results, [])
      assert.equal(report.cleanup.status, 'unknown')
    } else {
      assert.equal(task.confirmed_at, null)
      assert.deepEqual(task.confirmed_verdicts, [])
    }
  })
}

test('cancelling an in-flight preflight retains that stage if the probe subsequently succeeds', { timeout: 10000 }, async t => {
  const ready = Promise.withResolvers()
  const { service, dataRoot, api } = await fixture(t, async () => assert.fail('worker should not run'))
  const exec = service.ssh.exec
  t.mock.method(service.ssh, 'exec', async (...args) => {
    const { signal } = args[3]
    ready.resolve()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    return exec(...args)
  })
  const verifyId = (await api(request)).body.task.id
  await ready.promise
  const task = await service.cancel({ dataRoot, verifyId })
  const [summary] = await service.listSummaries(dataRoot)
  for (const item of [task, summary]) {
    assert.equal(item.status, 'cancelled')
    assert.equal(item.failure_stage, 'preflight')
    assert.equal(item.execution_stage, 'cleanup')
    assert.equal(item.cancelling, undefined)
  }
  assert.deepEqual(service.getLocks(), {})
})

test('stop awaits reverse cleanup, protects the SSH interface and releases the environment', async t => {
  const ready = Promise.withResolvers()
  const { api, dataRoot, service, executed } = await fixture(t, async w => {
    try {
      for (const op of ['exec', 'register-cleanup']) {
        await assert.rejects(cli(w, op, '--target', 'array', '--cmd', 'ip link set dev ctl0 down'), /管理网口/)
      }
      for (const name of ['first', 'second']) {
        await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'undo-' + name)
      }
      await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-write', '--case-key', key, '--step', '1')
      ready.resolve()
    } catch (e) { ready.reject(e); throw e }
    await new Promise(resolve => w.signal.addEventListener('abort', resolve, { once: true }))
  })
  const id = (await api(request)).body.task.id
  await ready.promise
  const during = []
  const exec = service.ssh.exec
  t.mock.method(service.ssh, 'exec', async (...args) => {
    if (args[1] === 'undo-second') {
      during.push((await service.get(dataRoot, id)).task, ...(await service.listSummaries(dataRoot)))
    }
    return exec(...args)
  })
  const task = await service.cancel({ dataRoot, verifyId: id })
  assert.equal(during.length, 2)
  const [summary] = await service.listSummaries(dataRoot)
  for (const item of [...during, task, summary]) {
    assert.equal(item.status, during.includes(item) ? 'running' : 'cancelled')
    assert.equal(item.cancelling, during.includes(item) ? true : undefined)
    assert.equal(item.failure_stage, 'running')
    assert.equal(item.execution_stage, 'cleanup')
    assert.equal(item.progress.step_index, 1)
    assert.equal(item.progress.step_count, 1)
  }
  assert.deepEqual(executed.slice(1), ['fixture-write', 'undo-second', 'undo-first'])
  assert.equal(task.cleanup.status, 'ok')
  assert.equal(task.case_results.length, 0)
  assert.deepEqual(service.getLocks(), {})
})

test('failed cleanup cannot report recovery or produce a learning note', async t => {
  const { api, wait } = await fixture(t, async w => {
    await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'cleanup-failure')
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  const { task } = await wait((await api(request)).body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.cleanup.status, 'failed')
  assert.equal(task.failure_stage, 'cleanup')
  assert.equal(task.case_results[0].cleanup_verified, false)
  assert.equal(task.skill_learning, undefined)
})

test('preflight failure and preflight-only evidence never give a successful case', async t => {
  const f = await fixture(t, async () => assert.fail('worker should not run'), 'offline')
  const { task } = await f.wait((await f.api(request)).body.task.id)
  assert.equal(task.status, 'blocked')
  assert.equal(task.execution_stage, 'preflight')
  assert.equal(task.failure_stage, 'preflight')
  assert.equal(task.cleanup, null)
  assert.equal(task.case_results[0].business_outcome, 'not_run')
  assert.deepEqual(task.draft_verdicts, [])
  const g = await fixture(t, async w => ({ items: [outcome(w.record.preflight.command_ids[0])] }))
  const result = await g.wait((await g.api(request)).body.task.id)
  assert.equal(result.task.status, 'failed')
  assert.equal(result.task.failure_stage, 'running')
  assert.equal(result.task.progress.step_index, undefined)
  assert.match(result.task.error, /业务回执/)
  assert.deepEqual(result.task.case_results, [])
})

test('a reported step survives worker and cleanup failures without assigning blame to that step', async t => {
  const f = await fixture(t, async w => {
    await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'cleanup-failure')
    await cli(w, 'exec', '--target', 'array', '--cmd', 'observe', '--case-key', key, '--step', '1')
    throw new Error('worker unavailable after reporting')
  })
  const { task } = await f.wait((await f.api(request)).body.task.id)
  const [row] = await f.service.listSummaries(f.dataRoot)
  for (const item of [task, row]) {
    assert.equal(item.status, 'failed')
    assert.equal(item.execution_stage, 'cleanup')
    assert.equal(item.failure_stage, 'running')
    assert.equal(item.error, 'worker unavailable after reporting')
    assert.equal(item.progress.step_index, 1)
    assert.equal(item.progress.step_count, 1)
    assert.equal(item.cleanup.status, 'failed')
  }
  assert.deepEqual(row.cleanup, { status: 'failed' })
})

test('a failed process check stays visible even after successful cleanup commands', async t => {
  const f = await fixture(t, async w => {
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [{ target_key: key, verdict: 'excluded', evidence_command_ids: [entry.command_id], cleanup_verified: true }] }
  })
  const started = await f.service.start({
    dataRoot: f.dataRoot, mode: 'direct_risk', environment_id: f.env.id, targets: [{ target_key: key }],
    target_process: 'fixture', target_pid: '42',
  })
  const { task } = await f.wait(started.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.draft_verdicts[0].cleanup_verified, false)
  const [row] = await f.service.listSummaries(f.dataRoot)
  assert.equal(row.failure_stage, 'cleanup')
  assert.deepEqual(row.cleanup, { status: 'ok', post_check: { process_alive: false, pid_changed: false } })
})

for (const mode of ['direct_risk', 'fault_injection']) {
  test(mode + ' publishes actual preparation, worker and cleanup stages, retaining the first failure', async t => {
    const f = await fixture(t, async () => { throw new Error('worker unavailable') })
    const { service, dataRoot } = f
    const save = service.saveRecord.bind(service)
    const published = []
    t.mock.method(service, 'saveRecord', async (root, record) => {
      await save(root, record)
      if (record.status === 'running') {
        const [row] = await service.listSummaries(root)
        published.push([row.execution_stage, row.progress.stage, row.failure_stage])
        if (mode === 'direct_risk' && record.execution_stage === 'preparing') throw new Error('preparation interrupted')
      }
      return record
    })
    const started = await service.start({ dataRoot, mode, environment_id: f.env.id, targets: [{ target_key: key }] })
    const { task } = await f.wait(started.id)
    const failure = mode === 'direct_risk' ? 'preparing' : 'running'
    assert.deepEqual(published, [
      ['preparing', 'preparing', undefined],
      ...(failure === 'running' ? [['running', 'running', undefined]] : []),
      ['cleanup', 'cleanup', failure],
    ])
    const [row] = await service.listSummaries(dataRoot)
    for (const item of [row, task]) {
      assert.equal(item.status, 'failed')
      assert.equal(item.execution_stage, 'cleanup')
      assert.equal(item.failure_stage, failure)
      assert.equal(item.cleanup.status, 'ok')
    }
    assert.deepEqual(service.getLocks(), {})
  })
}

async function coldFixture(t, runWorker) {
  const f = await fixture(t, runWorker)
  f.env.firmware_version = '3.7.2'
  const root = path.join(f.dataRoot, 'runs/run-1/inputs')
  await mkdir(path.join(root, 'source/tool'), { recursive: true })
  await writeFile(path.join(root, 'source/tool/reference.md'), '# NAS 命令手册\n资料标记7')
  const manifest = path.join(root, 'source-manifest.json')
  const context_files = [{ repo_id: 'tool', path: 'reference.md', reason: 'test_tool_reference' }]
  await writeFile(manifest, JSON.stringify({ scope_expansion: { context_files } }))
  await mkdir(path.join(f.dataRoot, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(f.dataRoot, '.agents/pangea/dsh.md'), '# Test workspace\n')
  const run = async () => {
    const res = await f.api({ ...request, cwd: f.dataRoot })
    assert.equal(res.code, 202, JSON.stringify(res.body))
    return (await f.wait(res.body.task.id)).task
  }
  return { ...f, manifest, run }
}

function draft(name) {
  const example = name === 'controls' ? '`diagnose itest start pool=example mode=read`' : ''
  return `---\nname: ${name}\ndescription: 文档说明\n---\n版本 3.7.2 的 ${name} 独立指引\n${example}\n`
}

async function writeDraft({ scratchDirectory }, names = ['how-to', 'controls']) {
  for (const name of names) {
    const dir = path.join(scratchDirectory, 'skills', name)
    await mkdir(path.join(dir, 'scripts'), { recursive: true })
    await writeFile(path.join(dir, 'SKILL.md'), draft(name))
  }
}

async function review({ scratchDirectory }, checks = []) {
  await writeFile(path.join(scratchDirectory, 'checks.json'), JSON.stringify({ ok: true, checks }))
}

test('cold learning uses domain and version without case details and rechecks replacement manuals', async t => {
  const starts = []
  const f = await coldFixture(t, async w => {
    const input = JSON.parse(await readFile(w.inputPath, 'utf8'))
    starts.push({ prompt: w.prompt, input })
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  let disposed = false
  f.service.learnSkills = createLiveSkillLearner({
    agents: { get: id => ({ id }) },
    pangeaAcp: { start: async (_, opts) => {
      assert.equal(opts.parent.id, 'learning-owner')
      assert.equal(opts.pangeaVerificationMcp, undefined)
      assert.equal(opts.agentOptions.model, 'test-model')
      const prompt = opts.prompt[0].text
      assert.doesNotMatch(prompt, /nas-07|BR-17|查本次任务|\.gateway|NAS 模拟写入|确认原任务完成/)
      assert.match(prompt, /"domain":"NAS","version":"3\.7\.2"/)
      if (path.basename(opts.scratchDirectory) === 'skill-review') {
        assert.match(prompt, /controls 独立指引/)
        assert.match(prompt, /独立核对/)
        await review(opts)
        return { id: 'review-session', result: Promise.resolve({ stopReason: 'completed' }) }
      }
      assert.equal(path.basename(opts.scratchDirectory), 'learner')
      assert.match(prompt, /实际命令.*参数取值.*回执/)
      assert.match(prompt, /实际入口|完整命令示例/)
      assert.doesNotMatch(prompt, /diagnose|itest|模拟阵列|读写方向|所属链路|ri8|wo3|WA5|NAS-1[1-5]/i)
      const material = JSON.parse(await readFile(path.join(opts.scratchDirectory, 'materials.json'), 'utf8'))
      assert.equal(material.files.length, 1)
      assert.match(material.files[0], /(?:reference|manual)\.md$/)
      await writeDraft(opts)
      return { id: 'learner-session', result: Promise.resolve({ stopReason: 'completed' }), dispose() { disposed = true } }
    } },
  }, { resolveModel: async () => 'test-model', createSession: async () => 'learning-owner' })
  const first = await f.run()
  assert.equal(first.skill_generation?.status, 'saved', JSON.stringify(first.reference_warnings))
  assert.equal(first.learner_session.agent_session_id, 'learner-session')
  assert.equal(first.skill_review_session.agent_session_id, 'review-session')
  assert.equal(first.skill_generation.reviewed, true)
  assert.deepEqual(first.skill_generation.names, ['controls', 'how-to'])
  assert.ok(disposed)
  assert.equal(starts[0].input.environment.firmware_version, '3.7.2')
  assert.match(starts[0].prompt, /与当前版本一致的完整项目 Skill/)
  for (const name of ['controls', 'how-to']) {
    assert.equal(await readFile(path.join(f.dataRoot, first.skill_generation.folder, 'skills', name, 'SKILL.md'), 'utf8'), draft(name))
  }
  assert.doesNotMatch(starts[0].prompt, /资料标记7|对照版本手册/)
  assert.deepEqual(first.skill_context[0].sources.map(s => s.kind), ['Skill', 'Skill'])
  assert.equal(starts[0].input.tool_reference_files.length, 1, 'still able to resolve missing syntax in this Run')
  assert.match(starts[0].prompt, /直接执行.*不要.*探/)
  assert.match(starts[0].prompt, /不查其他 Run/)
  assert.match(starts[0].prompt, /一次 exec 用 commands 数组.*无需看回显.*必须追加到本批/)
  assert.match(starts[0].prompt, /不在采样处拆批.*同批回收/)
  assert.match(starts[0].prompt, /独立 command_id.*首错即停/)
  assert.doesNotMatch(starts[0].prompt, /NAS 模拟业务的多阶段观测|所属链路|运行模式及上限/)
  assert.match(starts[0].prompt, /首次回执.*逐项核对/)
  assert.match(starts[0].prompt, /只读采集基线/)
  assert.match(starts[0].prompt, /register_cleanup 一次提交 items 数组.*登记成功后再变更/)
  assert.match(starts[0].prompt, /宿主预检已完成登录.*liveverify.*不要自行 SSH/)
  assert.match(starts[0].prompt, /等异步状态达标才能继续.*必须拆开/)
  assert.match(starts[0].prompt, /数值、布尔值和短文本由界面按回执顺序展示.*非结构化/)
  assert.match(starts[0].prompt, /用前一条返回的新编号.*拆开/)
  assert.match(starts[0].prompt, /一次工具调用.*submit_result.*result 字段/)
  assert.doesNotMatch(starts[0].prompt, /--config|--cmd|--items-file|--stdin|\.gateway\.json/)
  assert.doesNotMatch(starts[0].prompt, /只在同一业务步骤内合并无依赖的查询|依赖前一步回执或观察时分步执行/)
  await rm(f.manifest)
  await rm(path.join(path.dirname(f.manifest), 'source/tool'), { recursive: true })
  const assets = path.join(path.dirname(f.manifest), 'assets')
  await mkdir(assets, { recursive: true })
  await writeFile(path.join(assets, 'manual.md'), '新手册标记')
  await writeFile(path.join(assets, 'manifest.json'), JSON.stringify({ assets: [{ frozen_source_path: 'manual.md' }] }))
  f.cases[0].step_pairs[0].action = '观察另一个新任务'
  f.cases[0].title = '另一项用例'
  const second = await f.run()
  assert.equal(second.skill_generation?.status, 'saved')
  assert.notEqual(second.skill_generation.folder, first.skill_generation.folder)
  assert.equal(second.learner_session.agent_session_id, 'learner-session')
  assert.equal(second.skill_review_session.agent_session_id, 'review-session')
  assert.equal(starts[1].input.tool_reference_files, undefined)
  assert.equal(starts[1].input.source_snapshot_root, undefined)
  assert.match(starts[1].prompt, /直接用网关完成尚缺的基线观察.*不要先列目录/)
  assert.deepEqual(starts[1].input.manual_files, [path.join(assets, 'manual.md')])
  assert.doesNotMatch(starts[1].prompt, /新手册标记/)
  assert.match(starts[1].prompt, /观察另一个新任务/)
  assert.match(starts[1].prompt, /how-to 独立指引/)
  assert.match(starts[1].prompt, /缺项.*只读补证/)
  assert.match(starts[1].prompt, /短期观察.*明确冲突/)
  assert.match(starts[1].prompt, /禁止重建.*跳过依赖步骤.*只做清理和基线复查/)
  assert.match(starts[1].prompt, /回执已证明原步骤不满足预期时判 not_met/)
  assert.ok(starts[1].prompt.indexOf('首次回执') > starts[1].prompt.indexOf('controls 独立指引'))
  assert.match(starts[1].prompt, /controls 独立指引/)
  assert.doesNotMatch(starts[1].prompt, /资料标记7|查本次任务/)
  await rm(path.join(assets, 'manifest.json'))
  f.env.firmware_version = '4.0'
  assert.equal((await f.run()).skill_generation, undefined)
  assert.doesNotMatch(starts[2].prompt, /独立指引|NAS 模拟业务的多阶段观测/)
})

test('only verified skills for the selected model and version are reused across task-specific resources', async t => {
  const f = await coldFixture(t, async w => {
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  let learns = 0
  f.service.learnSkills = async opts => {
    if (opts.label) return review(opts)
    learns++
    assert.doesNotMatch(opts.prompt, /per-launch-resource/)
    await writeDraft(opts)
  }
  const run = async (array_model, firmware_version, resources) => {
    const res = await f.api({ ...request, cwd: f.dataRoot, task_hints: { array_model, firmware_version, resources } })
    return (await f.wait(res.body.task.id)).task.skill_generation
  }
  const first = await run('array-a', 'v1', 'per-launch-resource')
  assert.equal(first.status, 'saved')
  const reused = await run('array-a', 'v1', 'other')
  assert.equal(reused.status, 'reused')
  assert.equal(first.folder, reused.folder)
  assert.notEqual((await run('array-b', 'v1', 'other')).folder, first.folder)
  assert.notEqual((await run('array-a', 'v2', 'other')).folder, first.folder)
  assert.equal(learns, 3)
  assert.equal(f.env.firmware_version, '3.7.2')
})

test('optional builder is checked in a separate session, reused verbatim and disabled on drift', async t => {
  const prompts = []
  const f = await coldFixture(t, async w => {
    prompts.push(w.prompt)
    const args = w.prompt.includes('script="choose.py"')
      ? ['--script', 'choose.py', '--params', '{"id":"live"}'] : ['--cmd', 'observe']
    const entry = await cli(w, 'exec', '--target', 'array', ...args)
    return { items: [outcome(entry.command_id)] }
  })
  const script = 'skills/how-to/scripts/choose.py'
  const source = '"""按 id 查询任务"""\ndef build(params):\n    return ["diagnose itest show id~" + params["id"]]'
  const sessions = []
  f.service.learnSkills = async opts => {
    const dir = path.basename(opts.scratchDirectory)
    sessions.push(dir)
    await opts.onStarted({ agent_session_id: dir })
    if (dir === 'learner') {
      assert.doesNotMatch(opts.prompt, /choose\.py|查本次任务|BR-17|observe\.py/)
      await writeDraft(opts)
      await writeFile(path.join(opts.scratchDirectory, script), source)
    } else {
      assert.match(opts.prompt, /按 id 查询任务/)
      for (const file of ['materials.json', 'checks.json']) assert.ok(opts.prompt.includes(path.resolve(opts.scratchDirectory, file)))
      assert.doesNotMatch(opts.prompt, /diagnose itest show|查本次任务|BR-17/)
      const checks = ['a', 'b'].map(id => ({ params: { id }, commands: ['diagnose itest show id~' + id] }))
      await review(opts, checks)
    }
  }
  const first = await f.run()
  assert.equal(first.skill_generation?.script?.status, 'validated', JSON.stringify(first.reference_warnings))
  const file = path.join(f.dataRoot, first.skill_generation.folder, script)
  assert.equal(await readFile(file, 'utf8'), source)
  assert.equal((await f.run()).skill_generation.script.status, 'reused')
  assert.equal(f.executed.filter(x => x === 'diagnose itest show id~live').length, 2)
  await writeFile(file, source + '\n# changed')
  assert.equal((await f.run()).skill_generation.script.status, 'skipped')
  assert.doesNotMatch(prompts[2], /script="[^"]+\.py"/)
  assert.deepEqual(sessions, ['learner', 'skill-review'])
})

test('one repair keeps independent examples private and publishes only the rechecked source', async t => {
  const f = await coldFixture(t, async w => {
    assert.match(w.prompt, /script="[^"]+\.py"/)
    return { items: [outcome((await cli(w, 'exec', '--target', 'array', '--script', 'read.py', '--params', '{"id":"live"}')).command_id)] }
  })
  const file = 'skills/how-to/scripts/read.py'
  const fixed = '"""按 id 读取"""\ndef build(params):\n    return ["diagnose itest read id~" + params["id"]]'
  const calls = []
  f.service.learnSkills = async opts => {
    calls.push(opts.label)
    if (!opts.label) {
      await writeDraft(opts)
      return writeFile(path.join(opts.scratchDirectory, file), fixed.replace('id~', 'id='))
    }
    if (opts.label === 'Skill 独立核对') {
      const checks = ['secretA', 'secretB'].map(id => ({ params: { id }, commands: ['diagnose itest read id~' + id] }))
      return review(opts, checks)
    }
    assert.match(opts.prompt, /独立推演不符/)
    assert.doesNotMatch(opts.prompt, /secretA|secretB|read id~|checks\.json/)
    await opts.onStarted({ agent_session_id: 'repair' })
    await writeFile(path.join(opts.scratchDirectory, file), fixed)
  }
  const first = await f.run()
  assert.equal(first.script_repair_session.agent_session_id, 'repair')
  assert.equal(first.skill_generation.script.status, 'validated')
  assert.equal(await readFile(path.join(f.dataRoot, first.skill_generation.folder, file), 'utf8'), fixed)
  assert.equal((await f.run()).skill_generation.script.status, 'reused')
  assert.equal(f.executed.filter(x => x === 'diagnose itest read id~live').length, 2)
  assert.deepEqual(calls, [undefined, 'Skill 独立核对', 'Skill 脚本修正'])
})

test('mismatched independent commands keep the usable Markdown without enabling the script', async t => {
  const f = await coldFixture(t, async w => {
    assert.doesNotMatch(w.prompt, /script="[^"]+\.py"/)
    assert.match(w.prompt, /how-to 独立指引/)
    return { items: [outcome((await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')).command_id)] }
  })
  let repairs = 0
  f.service.learnSkills = async opts => {
    if (opts.label === 'Skill 脚本修正') { repairs++; return }
    if (opts.label) {
      const checks = [1, 2].map(i => ({ params: { i }, commands: ['diagnose itest read n~' + i] }))
      return review(opts, checks)
    }
    await writeDraft(opts)
    await writeFile(path.join(opts.scratchDirectory, 'skills/how-to/scripts/read.py'),
      '"""read by number"""\ndef build(params):\n    return ["diagnose itest read n~1"]')
  }
  const result = await f.run()
  assert.equal(result.skill_generation.status, 'saved')
  assert.equal(result.skill_generation.script.status, 'skipped')
  assert.match(result.reference_warnings.join(' '), /独立推演不符/)
  assert.equal((await f.run()).skill_generation.script, undefined)
  assert.equal(repairs, 1)
})

test('a factually wrong Markdown draft rejected by independent review never reaches the worker or cache', async t => {
  const f = await coldFixture(t, async w => {
    assert.match(w.prompt, /资料标记7/)
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  f.service.learnSkills = async opts => {
    if (opts.label) {
      assert.match(opts.prompt, /start\(pool, mode\)/)
      return writeFile(path.join(opts.scratchDirectory, 'checks.json'), JSON.stringify({ ok: false, reason: '命令示例缺参数' }))
    }
    await writeDraft(opts)
    const page = draft('controls').replace('`diagnose itest start pool=example mode=read`', '# itest NAS 参数说明\n入口 `diagnose itest`，调用 start(pool, mode)')
    await writeFile(path.join(opts.scratchDirectory, 'skills/controls/SKILL.md'), page)
  }
  const result = await f.run()
  assert.equal(result.status, 'completed')
  assert.equal(result.skill_generation.status, 'skipped')
  assert.match(result.reference_warnings.join(' '), /命令示例/)
})

test('failed cleanup, unconfirmed business or a broken draft cannot publish learned pages', async t => {
  let trial = 0
  const f = await coldFixture(t, async w => {
    if (trial === 1) await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'cleanup-failure')
    if (trial === 2) return { items: [{ target_key: key, business_outcome: 'not_run', notes: '缺少确认' }] }
    if (trial === 3) {
      assert.doesNotMatch(w.prompt, /how-to 独立指引/)
      assert.match(w.prompt, /资料标记7/)
    }
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  f.service.learnSkills = async opts => {
    if (opts.label) return review(opts)
    trial++
    await writeDraft(opts)
    if (trial === 3) await writeFile(path.join(opts.scratchDirectory, 'skills/controls/SKILL.md'), '')
  }
  for (const expected of ['unconfirmed', 'unconfirmed', 'skipped']) {
    const task = await f.run()
    assert.equal(task.status, 'completed', task.error)
    assert.equal(task.skill_generation?.status, expected)
  }
  assert.equal(trial, 3)
})

test('cancelling during learning never starts verification and releases the environment', async t => {
  const ready = Promise.withResolvers()
  const f = await coldFixture(t, async () => assert.fail('must not verify'))
  f.service.learnSkills = async opts => {
    ready.resolve()
    await new Promise(resolve => opts.signal.addEventListener('abort', resolve, { once: true }))
  }
  const res = await f.api(request)
  await ready.promise
  const task = await f.service.cancel({ dataRoot: f.dataRoot, verifyId: res.body.task.id })
  assert.equal(task.status, 'cancelled')
  assert.equal(task.failure_stage, 'preparing')
  assert.equal((await f.service.listSummaries(f.dataRoot))[0].failure_stage, 'preparing')
  assert.equal(f.executed.length, 1)
  assert.deepEqual(f.service.getLocks(), {})
  assert.equal(task.skill_generation?.status, 'interrupted')
})

test('new domains learn independently from a blank slate and explicit project guidance takes priority', async t => {
  const f = await coldFixture(t, async w => {
    const cmd = await cli(w, 'exec', '--target', 'array', '--cmd', 'check')
    return { items: [{ ...outcome(cmd.command_id), business_outcome: 'not_met' }] }
  })
  const learned = []
  f.service.learnSkills = async opts => {
    if (opts.label) return review(opts)
    learned.push(opts.record.targets[0].domain)
    await writeDraft(opts, ['ops'])
  }
  const folders = []
  for (const domain of ['iSCSI', 'RAID', '另一领域']) {
    f.cases[0] = { projection_id: key, domain, title: '校验', steps: ['检查计数'] }
    const task = await f.run()
    assert.equal(task.skill_generation?.status, 'saved', JSON.stringify(task.reference_warnings))
    folders.push(task.skill_generation.folder)
    assert.deepEqual(task.skill_context[0].skills, ['ops'])
    assert.equal((await f.run()).skill_generation.status, 'reused')
  }
  assert.equal(new Set(folders).size, 3)
  await mkdir(path.join(f.dataRoot, 'skills/nas'), { recursive: true })
  await writeFile(path.join(f.dataRoot, 'skills/nas/SKILL.md'), '# 手写项目说明')
  f.cases[0] = { projection_id: key, domain: 'NAS', title: 'NAS 模拟业务', steps: ['检查建链'] }
  assert.equal((await f.run()).skill_generation, undefined)
  assert.deepEqual(learned, ['iSCSI', 'RAID', '另一领域'])
})

test('an undeclared version confines reuse to the original analysis, even with an identical environment', async t => {
  const f = await coldFixture(t, async w => {
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'read-current')
    return { items: [outcome(entry.command_id)] }
  })
  delete f.env.firmware_version
  delete f.env.version
  f.service.learnSkills = opts => opts.label ? review(opts) : writeDraft(opts)
  const first = await f.run()
  assert.equal(first.skill_generation.status, 'saved')
  const same = await f.run()
  assert.equal(same.skill_generation.status, 'reused')
  const task = await f.service.start({
    cwd: f.dataRoot, dataRoot: f.dataRoot, mode: 'case', run_id: 'different-analysis',
    environment_id: f.env.id, targets: [{ ...first.targets[0], source_run_id: 'different-analysis' }],
  })
  const { task: other } = await f.wait(task.id)
  assert.equal(other.status, 'completed', other.error)
  assert.equal(other.skill_generation, undefined)
  assert.ok(!other.skill_context[0].sources.some(s => s.location.startsWith('项目学习/')))
})

test('an incomplete ACP turn discards its output even if two valid-looking files were left', async t => {
  const f = await coldFixture(t, async w => {
    assert.doesNotMatch(w.prompt, /how-to 独立指引/)
    return { items: [{ target_key: key, business_outcome: 'not_run', notes: '未执行' }] }
  })
  f.service.learnSkills = createLiveSkillLearner({
    agents: { get: () => ({}) }, pangeaAcp: { start: async (_, opts) => {
      await writeDraft(opts)
      return { id: 'cut-short', result: Promise.resolve({ stopReason: 'max-tokens' }) }
    } },
  }, { resolveModel: async () => 'test-model', createSession: async () => 'owner' })
  const result = await f.run()
  assert.equal(result.status, 'completed', result.error)
  assert.equal(result.skill_generation.status, 'skipped')
  assert.match(result.reference_warnings.join(' '), /max-tokens/)
})

test('semantic prewarming checks the original Run version and creates no verification or device activity', async t => {
  const { api, service, executed, cases, dataRoot } = await fixture(t, async () => assert.fail('unexpected worker'))
  const { createCaseSemantics } = await import('../src/live-case-semantics.js')
  const cacheRoot = await mkdtemp(path.join(os.tmpdir(), 'semantic-preview-'))
  t.after(() => rm(cacheRoot, { recursive: true, force: true }))
  const draft = { action:'prepare_case', run_id:'run-1', target_key:key }
  assert.equal((await api(draft)).code,400)
  const target = cases[0]
  delete target.verification_goal
  delete target.linked_notes
  target.step_pairs = [{ action:'麻烦把 K4 的容量查一遍。', expected:'有余量' }]
  service.readGrants = [{domain:'NAS'}]
  let count=0
  service.caseSemantics = createCaseSemantics({cacheRoot, identity:'preview-route',
    infer:async ({prompt})=>{
      count++
      assert.match(prompt,/K4/)
      assert.doesNotMatch(prompt,/CLIENT_CONTENT/)
      return JSON.stringify({object:'K4',fields:['容量']})
    }})
  const detail=(await api(status)).body
  assert.equal(detail.semantic_preparation,true)
  assert.equal(count,0)
  assert.equal((await api({...draft,expected_content_hash:'wrong'})).code,409)
  const body={...draft,expected_content_hash:detail.case_hash,steps:['CLIENT_CONTENT']}
  const first=await api(body)
  assert.equal(first.code,200,JSON.stringify(first.body))
  assert.equal(first.body.semantic.status,'miss')
  assert.equal(first.body.semantic.route,'model')
  assert.equal((await api(body)).body.semantic.status,'hit')
  assert.equal(count,1)
  target.title='已变更'
  assert.equal((await api(body)).code,409)
  assert.deepEqual(await service.list(dataRoot),[])
  assert.deepEqual(service.getLocks(),{})
  assert.deepEqual(executed,[])
})

test('ordinary case keeps learning, in-progress plan and scoped receipts after a worker exits without a result', async t => {
  const plan = { kind:'plan', case_key:key, summary:'核对 NAS 原任务', business:[{ name:'NAS', mode:'模拟', objects:['原任务'] }],
    steps:[{ step:1, title:'查询原任务', commands:['fixture-observe'], criteria:'有新增完成记录' }] }
  let live, receipt, taskDir
  const { api, wait, dataRoot } = await fixture(t, async worker => {
    taskDir = path.dirname(worker.scratchDirectory)
    const id = path.basename(taskDir)
    await cli(worker, 'work-plan', '--json', JSON.stringify(plan))
    receipt = await cli(worker, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    live = (await api('/?view=case-live&verify_id=' + id)).body
    throw new Error('worker stopped after receipt')
  })
  const start = await api({ ...request, expected_content_hash:(await api(status)).body.case_hash })
  assert.equal(start.code, 202)
  const id = start.body.task.id
  const { task, transcript } = await wait(id)
  assert.equal(task.status, 'failed')
  assert.match(task.error, /worker stopped after receipt/)
  assert.equal(live.task.status, 'running')
  assert.ok(live.task.study_summary?.finished_at)
  assert.equal(live.task.work_plan[0].steps[0].title, plan.steps[0].title)
  assert.equal(task.work_plan[0].summary, plan.summary)
  const desk = (await api('/?view=case-plan&verify_id=' + id)).body
  assert.deepEqual(desk.task.work_plan, task.work_plan)
  const linked = desk.receipts.find(r => r.command_id === receipt.command_id)
  assert.equal(linked.case_key, key)
  assert.equal(linked.step, 1)
  assert.equal(linked.stdout, undefined)
  assert.deepEqual(task.study_summary, live.task.study_summary)
  const metadata = live.transcript.find(r => r.command_id === receipt.command_id)
  assert.equal(metadata.case_key, key)
  assert.equal(metadata.step, 1)
  assert.ok(!('stdout' in metadata) && !('command' in metadata))
  assert.equal(task.diagnostic.worker_count, 1)
  assert.equal(task.diagnostic.last_command_id, receipt.command_id)
  assert.equal(task.diagnostic.result_file, 'missing')
  assert.equal(taskDir, path.join(dataRoot, '.pangea', 'live-verification', id))
  const stored = JSON.parse(await readFile(path.join(taskDir, 'verification-report.json'), 'utf8'))
  assert.equal(stored.diagnostic.result_file, 'missing')
  assert.ok(stored.receipts.some(r => r.command_id === receipt.command_id && r.stdout_preview.includes('本次任务')))
  const exported = (await api('/?view=case-report&verify_id=' + id)).body.report
  assert.deepEqual(exported, stored)
  assert.ok(transcript.some(row => row.command_id === receipt.command_id && row.command === 'fixture-observe'))
  assert.equal((await api(status)).body.task.diagnostic.last_command_id, receipt.command_id)
})

test('no business call is distinguished from a failed business command without manufacturing an outcome', async t => {
  const { api, wait } = await fixture(t, async () => { throw new Error('agent failed during initialization') })
  const start = await api({ ...request, expected_content_hash:(await api(status)).body.case_hash })
  const { task } = await wait(start.body.task.id)
  assert.equal(task.status, 'failed')
  assert.equal(task.diagnostic.worker_count, 0)
  assert.equal(task.diagnostic.position, '首条业务请求前')
  assert.equal(task.diagnostic.result_file, 'missing')
  assert.ok(task.diagnostic.preflight_count > 0)
  assert.equal(task.diagnostic.last_command_id, undefined)
  assert.equal(task.case_results?.length || 0, 0)
})

test('an interrupted host retains learning, incomplete plans and a separate export even after receipt rotation', async t => {
  const { dataRoot, service } = await fixture(t, async () => { throw new Error('must not launch') })
  const id = randomUUID()
  const dir = path.join(dataRoot, '.pangea', 'live-verification', id)
  const entry = { id, mode:'case', run_id:'run-1', status:'running', execution_stage:'running',
    targets:[{ target_key:key, steps:['检查任务'] }], study_summary:{ summary:'实际核对资料' } }
  const plan = { case_key:key, kind:'plan', at:new Date().toISOString(), summary:'查询原任务', steps:[{step:1,title:'检查任务'}] }
  const receipt = { session_id:id, case_key:key, command_id:'cmd-01', step:1, phase:'worker', kind:'exec',
    command:'observe', stdout:'found\npassword=not-for-report\n', exit_code:0 }
  await mkdir(path.join(dir,'scratch'), { recursive:true })
  await writeFile(path.join(dir,'record.json'), JSON.stringify(entry))
  await writeFile(path.join(dir,'scratch','work-plan.jsonl'), JSON.stringify(plan) + '\n{"incomplete":')
  await writeFile(path.join(dir,'ssh-transcript.jsonl'), JSON.stringify(receipt) + '\n')
  const { task } = await service.get(dataRoot, id)
  assert.equal(task.status, 'interrupted')
  assert.equal(task.work_plan.length, 1)
  assert.equal(task.diagnostic.last_command_id, receipt.command_id)
  await rm(path.join(dir,'ssh-transcript.jsonl'))
  const report = await service.getCaseReport(dataRoot,id)
  assert.equal(report.status, 'interrupted')
  assert.equal(report.study_summary.summary, '实际核对资料')
  assert.equal(report.receipts.length, 1)
  assert.doesNotMatch(JSON.stringify(report), /not-for-report/)
})

test('worker posts a replacement before dispatch and keeps the first failure, the readback and later evidence', async t => {
  const { api, wait, executed } = await fixture(t, async w => {
    const report = entry => cli(w, 'work-plan', '--json', JSON.stringify({ ...entry, case_key:key }))
    const run = cmd => cli(w, 'exec', '--target', 'array', '--cmd', cmd, '--case-key', key, '--step', '1')
    const spec = { step:1, title:'查询任务', commands:['cleanup-failure'] }
    await report({ kind:'plan', summary:'按原任务读取完成量', steps:[spec] })
    const original = await run('cleanup-failure')
    const readback = await run('fixture-readback')
    await report({ kind:'retry', step:1, reason:'模拟只读入口不可用，复查后改用等价查询',
      command_ids:[original.command_id, readback.command_id], steps:[{...spec,commands:['fixture-alternate']}] })
    const before = (await api(status)).body.task
    if (before.work_plan?.at(-1)?.kind !== 'retry' || executed.includes('fixture-alternate')) {
      throw new Error('替代方案必须先显示，记录计划也不能触发操作')
    }
    const other = await run('fixture-alternate')
    await report({ kind:'evidence', step:1, reason:'原任务新增完成', command_ids:[other.command_id] })
    return { summary:'核对完成', items:[outcome(other.command_id)] }
  })
  const start = await api({ ...request, expected_content_hash:(await api(status)).body.case_hash })
  const {task,transcript} = await wait(start.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.work_plan.map(e => e.kind), ['plan','retry','evidence'])
  const rows = transcript.filter(r => r.phase === 'worker')
  assert.deepEqual(rows.map(r => r.exit_code), [1,0,0])
  assert.deepEqual(rows.map(r => r.command_id), task.work_plan.slice(1).flatMap(e => e.command_ids))
  assert.equal(task.diagnostic.last_error_id, rows[0].command_id)
  assert.equal(task.diagnostic.last_command_id, rows.at(-1).command_id)
  assert.equal(executed.filter(cmd => cmd === 'fixture-alternate').length, 1)
})
