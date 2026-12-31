import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createBusinessEngine, hostReadGrants, matchSkillRead } from 'dsh-pangea-companion/business-engine'
import { freezeSkillLibrary, learnProjectSkills } from 'dsh-pangea-companion/skill-library'
import { LiveVerificationService } from 'dsh-pangea-companion/verification'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'
import { callGateway, execute, submitResult } from '../src/live-verification-cli.mjs'
import { caseExecutionRequest } from '../src/live-case-request.js'
import { bindTeamGuide } from '../src/live-team-guide.js'

const sha = raw => createHash('sha256').update(raw).digest('hex')
const guide = '---\nname: bins\ndescription: 货架只读查询\n---\nstorectl show bin ID 只读，返回容量与状态。\n'
const env = { id: 'test', name: 'fixture', host: { ip: '192.0.2.8', username: 'fixture' }, firmware_version: '7.0' }
const grant = { domain: 'bins', target: 'host', host: env.host.ip, environmentId: env.id,
  version: env.firmware_version, objectScope: ['Z-98'], skillDigest: sha(guide) }
const row = { target_key: 'r1', title: '货架检查', domain: 'bins', steps: [{ action: '查看 Z-98 的容量', expected: '有余量' }] }
const command = 'storectl show bin Z-98'
const ctx = (text = guide) => ({
  record: { mode: 'case', preflight: { ok: true } }, environment: structuredClone(env),
  grants: [{ ...grant, skillDigest: sha(text) }], targets: [{ ...row, kind: 'case' }],
  skillContext: { targets: [{ target_key: row.target_key, scope: { version_known: true },
    sources: [{ kind: 'Skill', location: '项目/bins/SKILL.md', sha256: sha(text), text }] }] },
})
const snapshot = 'PANGEA_PREFLIGHT_OK\n---PANGEA_SNAP_BEGIN---\nSSH_CONN:192.0.2.1 51001 192.0.2.8 22\nADDR:2: ctl0 inet 192.0.2.8/24\n---PANGEA_SNAP_END---\n'
const result = id => ({ items: [{ target_key: row.target_key, business_outcome: 'met', cleanup_verified: true,
  steps: [{ step_index: 1, observation: '有余量', evidence_command_ids: [id] }] }] })

test('read template and fields come from the approved Skill, object comes from the first action', () => {
  assert.equal(matchSkillRead(ctx()).command, command)
  const next = ctx('wms inspect <name> read-only, 容量及状态')
  next.targets[0].steps = ['读取 ID42 的状态']
  next.targets[0].title = '状态核对'
  next.grants[0].objectScope = ['ID42']
  assert.equal(matchSkillRead(next).command, 'wms inspect ID42')
  next.targets[0].steps = ['读取 ID42 的颜色']
  assert.equal(matchSkillRead(next).status, 'skipped')
  assert.deepEqual(hostReadGrants('{'), [])
  assert.deepEqual(hostReadGrants(JSON.stringify([grant])), [grant])
})

test('no partial parse, scope escalation or unchecked source', () => {
  for (const action of ['读取 Z-98 之外的对象', '查看 Z-98 的容量，放行后才可执行', '查询 Z-98 和 Z-99',
    '读取 Z-98; echo x', '读取 Z-98/foo', '读取 Z-98。修改容量后重查', '读取 --name', '读取 Z-98 或 A1', '改变 Z-98']) {
    const c = ctx()
    c.targets[0].steps = [action]
    assert.equal(matchSkillRead(c).status, 'skipped', action)
  }
  for (const change of [
    c => { c.targets[0].title = '仅供演练，本次不执行任何读取' },
    c => { c.targets[0].expected_results = ['本次观察需另行获得许可'] },
    c => { c.targets[0].cleanup = ['本次请求须延迟至明日'] },
    c => { c.targets[0].steps = [{ action: '查看 Z-98', expected: '尚未获准执行' }] },
    c => { c.record.mode = 'direct_risk' }, c => { c.record.instructions = '稍后执行' },
    c => { c.record.task_hints = { firmware_version: '7.0' } }, c => { c.requiredInput = true },
    c => { c.environment.host.port = 23 }, c => { c.environment.host.ip = '192.0.2.9' },
    c => { c.environment.firmware_version = '7.1' }, c => { c.environment.id = 'lab' },
    c => { c.targets[0].constraints = ['仅限 host。操作只可在值班员放行后进行。'] },
    c => { c.targets[0].preconditions = ['已发起授权申请'] }, c => { c.targets[0].observability = ['等待放行'] },
    c => { c.targets[0].variants = ['other'] }, c => { c.grants[0].objectScope = ['Z-1'] },
    c => { c.grants[0].user = 'other' }, c => { c.grants = [] }, c => c.grants.push(grant),
    c => { c.skillContext.targets[0].sources[0].partial = true },
    c => { c.skillContext.targets[0].sources[0].text += ' ' },
    c => { c.skillContext.targets[0].sources[0].kind = '团队知识' },
    c => { c.skillContext.targets[0].sources[0].location = '个人/bins/SKILL.md' },
  ]) {
    const c = ctx()
    change(c)
    assert.equal(matchSkillRead(c).status, 'skipped', String(change))
  }
  for (const text of [guide + 'storectl get ID 只读，返回容量。', 'storectl write ID 只读，返回容量。',
    'storectl show ID | cat 只读，容量', 'storectl show ID 只读，容量。\nstorectl get NAME read-only, 容量']) {
    assert.equal(matchSkillRead(ctx(text)).status, 'skipped')
  }
})

test('an uncertain first receipt is terminal and never replayed', async () => {
  for (const bad of [{ timed_out: true }, { command: 'other' }, { phase: 'preflight' }, { target: 'array' }, { exit_code: 1 }]) {
    const engine = createBusinessEngine(ctx())
    await assert.rejects(engine.observe(async () => ({
      target: 'host', phase: 'worker', kind: 'exec', command, command_id: 'a', success: true, exit_code: 0, ...bad,
    })), /回执/)
    await assert.rejects(engine.observe(() => assert.fail()), /已尝试/)
  }
})

async function fixture(t, options = {}) {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'business-read-'))
  const observed = []
  const current = structuredClone(env)
  const exec = async (_, cmd) => {
    if (cmd.includes('PANGEA_PREFLIGHT_OK')) return { success: true, exit_code: 0, stdout: snapshot }
    observed.push(cmd)
    return { success: true, exit_code: 0, stdout: '有余量', stderr: '' }
  }
  let ssh = { exec }
  if (options.unified) {
    const { mod } = await loadPangeaVerify()
    t.mock.method(mod.SshTransport.prototype, 'openNodeClient', () => assert.fail('unexpected network access'))
    t.mock.method(mod.SshTransport.prototype, 'exec', exec)
    ssh = { createSession: () => assert.fail('wrong gateway') }
  }
  const service = new LiveVerificationService({ environments: { get: async () => current }, ssh,
    readGrants: [grant], ...options, runWorker: opts => options.worker(opts, observed) })
  t.after(async () => {
    await service.dispose()
    await rm(dataRoot, { recursive: true, force: true })
  })
  async function start(kind, settings = {}) {
    const task = await service.startCases({ source: { kind, id: 'manual-1' }, cases: [row] },
      { dataRoot, cwd: dataRoot, environment_id: current.id, ...settings })
    await Promise.all([...service.active.values()].map(item => item.done))
    assert.deepEqual(service.getLocks(), {})
    return (await service.get(dataRoot, task.id)).task
  }
  return { service, current, dataRoot, observed, start }
}

test('a locked host cannot drift while validating the model or resolving SSH', async t => {
  for (const during of ['model', 'resolve']) {
    const { current, start } = await fixture(t, {
      validateModel: async () => { if (during === 'model') current.host.ip = '192.0.2.63' },
      ssh: { resolve: async () => ({ host: '192.0.2.63', user: 'fixture' }), exec: () => assert.fail('unexpected SSH') },
    })
    await assert.rejects(start('paste'), /目标连接或环境版本已变更/)
  }
})

const unifiedEnabled = Boolean(await loadPangeaVerify())
for (const unified of [false, true]) {
  const where = unified ? 'unified' : 'compatibility'
  const skip = unified && !unifiedEnabled
  test(where + ' gateway reuses one reviewed library without any Run and rejects duplicate or missing evidence', { skip }, async t => {
    const { dataRoot, observed, start } = await fixture(t, { unified,
      worker: async ({ prompt, record, gatewayConfigPath: config }, seen) => {
        assert.equal(record.run_id, null)
        const { command_id: id } = record.first_observation
        assert.equal(record.first_observation.status, 'applied')
        assert.ok(prompt.includes(id) && prompt.includes('有余量'))
        assert.equal(seen.at(-1), command)
        await assert.rejects(execute({ config, target: 'host', cmd: [command], 'case-key': 'r1', step: 1 }), /首读/)
        await assert.rejects(submitResult({ config, json: JSON.stringify({ items: [{
          target_key: 'r1', business_outcome: 'inconclusive', notes: '未说明引用', steps: [],
        }] }) }), /首读/)
        return result(id)
      },
    })
    const { id } = await freezeSkillLibrary({ dataRoot, domain: 'bins', version: env.firmware_version,
      materials: [{ kind: 'manual', name: 'm.md', text: guide }] })
    const summary = await learnProjectSkills({
      dataRoot, cwd: dataRoot, libraryId: id, environment: env, providerId: 'test', model: 'offline',
      learn: async ({ scratchDirectory: dir, label }) => {
        if (label) return writeFile(path.join(dir, 'checks.json'), '{"ok":true}')
        await mkdir(path.join(dir, 'skills/bins'))
        await writeFile(path.join(dir, 'skills/bins/SKILL.md'), guide)
      },
    })
    assert.equal(summary.status, 'reviewed')
    for (const kind of ['paste', 'api', 'import']) {
      const task = await start(kind, { skill_library_id: id })
      assert.equal(task.status, 'completed', task.error)
      assert.equal(task.skill_generation.status, 'reused')
      assert.equal(task.gateway_calls_used, 1)
      assert.ok(task.execution_metrics.offsets_ms.first_request <= task.execution_metrics.offsets_ms.worker_start)
    }
    assert.deepEqual(observed, [command, command, command])
  })

  test(where + ' gateway blocks a revoked guide before dispatch without blocking host cleanup', { skip }, async t => {
    const doc = { digest: sha(guide), title: row.title, topic: 'bins', revision: 1, version: '7.0', body: guide }
    let revoked = false
    const teamKnowledge = {
      bind: async (domain, scope) => {
        assert.equal(domain, 'bins')
        assert.deepEqual(Object.keys(scope).sort(), ['array_model', 'deployment', 'firmware_version'])
        return doc
      },
      content: async (digest, online) => { assert.equal(digest, doc.digest); assert.ok(online); return doc },
      checkBinding: async () => { if (revoked) throw new Error('已撤回'); return doc },
    }
    const { start, observed, dataRoot } = await fixture(t, { unified, teamKnowledge,
      worker: async ({ gatewayConfigPath: config, record, prompt, inputPath }) => {
        assert.ok(prompt.includes('团队/bins/R1'))
        const input = JSON.parse(await readFile(inputPath, 'utf8'))
        assert.equal(input.knowledge_catalog, undefined)
        assert.equal(input.domain_presets, undefined)
        assert.equal(record.knowledge_pack_dir, undefined)
        assert.equal(record.team_knowledge.digest, doc.digest)
        assert.equal(record.first_observation.status, 'skipped')
        await callGateway('/register-cleanup', { items: [{ target: 'host', command: 'echo restore', description: '恢复' }] }, config)
        revoked = true
        return callGateway('/exec', { target: 'host', command }, config)
      },
    })
    // Existing directories and obsolete settings must not affect guide binding or cleanup.
    const oldDir = path.join(dataRoot, 'knowledge-pack')
    await mkdir(oldDir)
    await mkdir(path.join(dataRoot, '.pangea'), { recursive: true })
    await writeFile(path.join(dataRoot, '.pangea/verify-settings.json'), JSON.stringify({ knowledge_pack_dir: oldDir }))
    await writeFile(path.join(oldDir, 'catalog.json'), 'invalid legacy catalog')
    const task = await start('api')
    assert.equal(await readFile(path.join(oldDir, 'catalog.json'), 'utf8'), 'invalid legacy catalog')
    assert.equal(task.status, 'failed')
    assert.match(task.error, /撤回|停用/)
    assert.equal(task.cleanup.status, 'ok')
    assert.deepEqual(observed, ['echo restore'])
  })
}

test('team guidance rejects replay, specialised operations and changed versions', async t => {
  const { dataRoot } = await fixture(t)
  const base = { digest: sha(guide), title: row.title, revision: 1, topic: 'bins', body: guide }
  for (const change of [{ operation_access: 'replay-only' }, { operation: { format: 'pangea.precise/4' } },
    { quality: { migration: { access: 'restricted' } } }, { version: '9.1' }, { digest: sha('changed') }]) {
    await assert.rejects(bindTeamGuide(() => ({ bind: async () => base, content: async () => ({ ...base, ...change }) }),
      { dataRoot, targets: [row], environment: env }), /团队知识/)
  }
})

test('invalid display labels never reach a team provider and free text stays in the local selector', async () => {
  for (const domain of ['', ' '.repeat(3), '\nNAS', 'host\t192.0.2.8 internal', 'a'.repeat(65)]) {
    await bindTeamGuide(() => assert.fail('provider should never be called'), {
      dataRoot: '.', targets: [{ domain }], environment: env,
    })
  }
  let reads = 0
  await bindTeamGuide(() => ({ bindForTask(...args) {
    reads++
    assert.equal(args.length, 1)
    assert.equal(typeof args[0], 'function')
    return args[0]([], [])
  } }), { dataRoot:'.', targets:[{domain:'host 192.0.2.8 internal'}], environment:env })
  assert.equal(reads, 1)
})

test('one typed observation selects one declared field without embedding command text in a case', async t => {
  const text = 'storectl get rack NAME 只读，返回编号、区域。\nstorectl show bin ID 只读，返回容量与状态。\n'
  const { dataRoot, service, observed } = await fixture(t, {
    readGrants: [{ ...grant, skillDigest: sha(text) }],
    worker: async ({ record }) => result(record.first_observation.command_id),
  })
  await mkdir(path.join(dataRoot, 'skills/bins'), { recursive: true })
  await writeFile(path.join(dataRoot, 'skills/bins/SKILL.md'), text)
  const req = { target_key: row.target_key, domain: row.domain, observation: { object: 'Z-98', field: '容量', equals: 24 } }
  const start = item => service.startCases({ source: { kind: 'api', id: 'ordered' }, cases: [item] },
    { dataRoot, cwd: dataRoot, environment_id: env.id })
  for (const extra of [{ steps: ['等待审批'] }, { constraints: ['不可访问'] }, { title: '暂缓' },
    { observation: { ...req.observation, object: 'Z|cat' } }, { observation: { ...req.observation, equals: Infinity } },
    { observation: { ...req.observation, command: 'echo' } }]) {
    await assert.rejects(start({ ...req, ...extra }), /结构化观察/)
  }
  const task = await start(req)
  await Promise.all([...service.active.values()].map(item => item.done))
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(observed, [command])
  const duplicate = ctx(text.replace('区域', '容量'))
  const normalized = caseExecutionRequest({ source: { kind: 'api', id: 'test' }, cases: [req] })
  duplicate.targets = normalized.targets
  duplicate.record.case_source = normalized.case_source
  assert.equal(matchSkillRead(duplicate).reason, 'ambiguous_template')
})

test('typed fields use exact boundaries, reject ambiguous output declarations and extra instructions', () => {
  const request = caseExecutionRequest({ source: { kind: 'import', id: 'typed' }, cases: [{
    target_key: row.target_key, domain: row.domain, observation: { object: 'Z-98', field: '容量', equals: 15 },
  }] })
  const declaration = 'storectl show bin ID 只读，返回货架的容量。'
  const context = text => ({ ...ctx(text), record: { ...ctx().record, case_source: request.case_source }, targets: request.targets })
  assert.equal(matchSkillRead(context(declaration)).command, command)
  for (const text of [
    'storectl show bin ID 只读，返回货架的剩余容量。',
    declaration + '\nstorectl get NAME 只读，返回容量。',
    declaration + '\nstorectl get NAME 只读，返回尺寸。仅内部使用。',
    'storectl show bin ID 只读，返回标签，不返回容量。',
  ]) assert.equal(matchSkillRead(context(text)).status, 'skipped')
  const mixed = context(declaration)
  mixed.targets[0].constraints.push('须暂停核对')
  assert.equal(matchSkillRead(mixed).status, 'skipped')
})

test('end-to-end request clock includes API acquisition and persists the same structured plan as preview', async t => {
  const { parseCaseBatch } = await import('dsh-pangea-companion/case-parser')
  const { readFile } = await import('node:fs/promises')
  const { service, dataRoot, observed } = await fixture(t, { worker: async ({ record }) => result(record.first_observation.command_id) })
  const source = { kind: 'api', id: 'warehouse' }
  await mkdir(path.join(dataRoot, 'skills/bins'), { recursive: true })
  await writeFile(path.join(dataRoot, 'skills/bins/SKILL.md'), guide)
  const preview = await parseCaseBatch({ source, payload: [row] })
  const began = Date.now()
  const started = await service.startCases({ source }, { dataRoot, cwd: dataRoot, environment_id: env.id,
    fetchCases: async () => {
      await new Promise(resolve => setTimeout(resolve, 30))
      return JSON.stringify([row])
    } })
  await Promise.all([...service.active.values()].map(item => item.done))
  const { task } = await service.get(dataRoot, started.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.case_parse.candidates, 1)
  assert.ok(task.case_parse.adapter_ms >= 25)
  assert.ok(task.case_parse.elapsed_ms >= task.case_parse.adapter_ms)
  assert.ok(Date.parse(task.created_at) >= began)
  assert.ok(task.execution_metrics.offsets_ms.first_request >= task.case_parse.elapsed_ms - 2)
  assert.equal(task.first_observation.status, 'applied')
  assert.deepEqual(observed, [command])
  const file = path.join(dataRoot, '.pangea/live-verification', task.id, 'case-plan.json')
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.deepEqual(saved.source, preview.source)
  assert.deepEqual(saved.cases[0].first_read, preview.cases[0].first_read)
  assert.deepEqual(saved.cases[0].steps, preview.cases[0].steps)
  assert.deepEqual((await service.listSummaries(dataRoot))[0].case_parse, task.case_parse)
})

test('semantic cache has no command authority and cannot preserve an outdated Skill or object grant', async t => {
  const { createCaseSemantics } = await import('dsh-pangea-companion/case-semantics')
  const cacheRoot = await mkdtemp(path.join(tmpdir(), 'reviewed-intent-'))
  t.after(() => rm(cacheRoot, { recursive: true, force: true }))
  const c = ctx()
  c.targets[0].steps = [{ action: '麻烦把 Z-98 的容量查一遍。', expected: '有余量' }]
  const options = {dataRoot:path.join(cacheRoot,'space')}
  const parser = createCaseSemantics({cacheRoot,identity:'warehouse-v1',infer:async () =>
    JSON.stringify({object:'Z-98',fields:['容量']})})
  assert.equal((await parser.parse(c.targets[0],options)).metrics.status,'miss')
  const warm=await parser.parse(c.targets[0],options)
  assert.equal(warm.metrics.status,'hit')
  c.plans=[warm.plan]
  assert.equal(matchSkillRead(c).command,command)
  assert.equal(matchSkillRead({...c,grants:[]}).status,'skipped')
  assert.equal(matchSkillRead({...c,grants:[{...grant,objectScope:['another-id']}]}).status,'skipped')
  assert.equal(matchSkillRead({...c,environment:{...env,firmware_version:'next'}}).status,'skipped')
  assert.equal(matchSkillRead({...c,record:{...c.record,instructions:'等待'}}).status,'skipped')
  assert.equal(matchSkillRead({...c,requiredInput:true}).status,'skipped')
  const next=ctx(guide.replace('storectl','newtool'))
  assert.equal(matchSkillRead({...c,skillContext:next.skillContext}).status,'skipped')
  assert.equal(matchSkillRead({...c,skillContext:next.skillContext,grants:next.grants}).command,'newtool show bin Z-98')
})

test('ordinary routing filters by requested action before matching versions, preserving manual choices and CodeHub pins', async t => {
  const { dataRoot } = await fixture(t)
  const target = { domain:'iSCSI', title:'4K 随机读', steps:['发起读业务'] }
  const page = (title, change = {}) => ({ digest:sha(title), articleId:title, revision:1, title,
    topic:'iSCSI', body:'用于测试的指南', git_commit:'source', git_source_commit:'snapshot', ...change })
  const create = page('创建映射')
  const query = page('查询链路')
  const replay = page('4K 随机读', { operation_access:'replay-only' })
  const bind = (rows, overrides = {}) => bindTeamGuide(() => ({
    bindForTask: select => select(rows, []),
  }), {dataRoot, targets:[target], environment:env, ...overrides})
  for (const rows of [[create], [create,query], [replay], [page('4K 随机读', { operation:{ format:'pangea.precise/4' } })]]) {
    assert.equal(await bind(rows), undefined)
  }
  const explicit = await bind([create, query], {selections:[create]})
  assert.equal(explicit.binding.articleId, create.articleId)
  await assert.rejects(bind([replay], {selections:[replay]}), /隔离复演/)
  const task = {targets:[{...target, steps:['查询链路', '创建映射']}]}
  const result = await bind([create, query, replay], task)
  assert.deepEqual(result.bindings.map(b => b.title), ['查询链路','创建映射'])
  assert.equal(result.binding.git_source_commit, 'snapshot')
  await assert.rejects(bind([query, page('查询链路', {digest:sha('other'),articleId:'other'})], task), /多个同等适用/)
  await assert.rejects(bind([query, page('iSCSI 查询链路')], task), /多个同等适用/)
  const legacy = () => ({bind: async () => query, content: async () => assert.fail('unrelated document')})
  assert.equal(await bindTeamGuide(legacy, {dataRoot, targets:[target], environment:env}), undefined)

  const statsGuide = page('查询断链统计')
  const withObs = await bind([create, statsGuide], {
    targets: [{ ...target, observability: ['断链后查询断链统计并确认计数递增'] }],
  })
  assert.deepEqual(withObs.bindings.map(b => b.title), ['查询断链统计'])
  const negatedObs = await bind([create, statsGuide], {
    targets: [{ ...target, observability: ['无需查询断链统计，不要创建映射'] }],
  })
  assert.equal(negatedObs, undefined)
})

