import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'
import { discoverAgentModels } from '../src/agent-models.js'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, rename, symlink } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { TeamKnowledge } from '../src/team-knowledge.js'
import { pinTeamKnowledge, buildLiveSkillContext } from '../src/live-skill-context.js'
import { teamKnowledgeHandler } from '../src/index.js'

const input = { topic: 'Xnet', title: '检查切换', model: 'C1', version: '6.2', body: '按业务号核对完成记录，不得将共享端口计数当作本次证据。' }
const targets = [{ domain: 'Xnet', target_key: '417' }]
const env = { array_model: 'C1', firmware_version: '6.2' }
async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kb-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = path.join(root, 'source')
  await mkdir(source)
  const editors = ['maintainer','contributor','reader'].map(role => new TeamKnowledge({ home: path.join(root, role), source, role }))
  const [owner,author,reader] = editors
  const propose = async doc => {
    const draft = await author.save(doc)
    const id = await author.submit({ draftId: draft.id, etag: draft.etag })
    const entry = (await owner.overview()).proposals.find(item => item.id === id)
    return { proposalId: id, decision: 'publish', etag: entry.etag }
  }
  const publish = async doc => owner.review(await propose(doc))
  return { root, source, owner, author, reader, publish, propose }
}

test('draft stays private, independent reader loads pinned release, upgrade does not change a running task', async t => {
  const { owner, reader, root, author, publish, source } = await setup(t)
  const personal = await author.save(input)
  assert.deepEqual(await readdir(source), [])
  await author.save({ ...personal, body: '本地笔记' })
  await assert.rejects(author.save(personal), /草稿已变化/)
  const a = await publish(input)
  assert.equal((await reader.overview()).drafts.length, 0)
  assert.equal((await reader.overview()).proposals.length, 0)
  assert.equal((await reader.overview()).releases[0].body, undefined)
  const binding = await pinTeamKnowledge(reader, root, targets, env)
  assert.equal(binding.digest, a.digest)
  assert.equal(binding.body, undefined)
  const b = await publish({ ...input, base: a.digest, body: '新版判断' })
  const pinned = await reader.content(a.digest, true)
  assert.equal(pinned.body, input.body)
  const ctx = await buildLiveSkillContext({ dataRoot: root, targets, environment: env, teamDocument: pinned })
  assert.match(ctx.prompt, /团队\/Xnet\/R1/)
  assert.match(ctx.prompt, /按业务号/)
  assert.doesNotMatch(ctx.prompt, /新版判断/)
  assert.equal((await reader.bind('Xnet', env)).digest, b.digest)
  await owner.revoke({digest:b.digest, reason:'对象错位'})
  await assert.rejects(reader.checkBinding(b.digest), /已停用/)
  await assert.rejects(reader.bind('Xnet', env), /已停用/)
  assert.equal((await reader.content(a.digest)).body, input.body)
})

test('versions, unknown domains, local overrides and conflicting applicability', async t => {
  const { reader, root, publish } = await setup(t)
  await publish(input)
  assert.equal(await reader.bind('Xnet', {}), null)
  assert.equal(await reader.bind('Xnet', {...env, firmware_version:'6.20'}), null)
  assert.equal(await reader.bind('Xnet', {...env, array_model:'D1'}), null)
  assert.equal(await pinTeamKnowledge(reader, root, [{title:'Xnet'}], env), null)
  assert.equal(await pinTeamKnowledge(reader, root, [...targets, {domain:'NAS'}], env), null)
  const personal = path.join(root, 'skills/Xnet')
  await mkdir(personal, { recursive: true })
  await writeFile(path.join(personal, 'SKILL.md'), '本地优先')
  assert.equal(await pinTeamKnowledge(reader, root, targets, env), null)
  await publish({...input, topic:'NAS', model:''})
  await publish({...input, topic:'NAS', version:''})
  await assert.rejects(reader.bind('NAS', env), /同等适用/)
})

test('no silent publish, injected fields, stale or corrupt content', async t => {
  const { author, reader, owner, source, propose } = await setup(t)
  const one = await propose({...input, password: 'secret',sources:['private'], script:'bad'})
  const two = await propose(input)
  await assert.rejects(author.review(one), /维护者/)
  await assert.rejects(reader.revoke(one), /维护者/)
  await assert.rejects(reader.submit({}), /只允许阅读/)
  const release = await owner.review(one)
  await assert.rejects(owner.review(two), /已有新版本/)
  await assert.rejects(owner.review(one), /已处理/)
  await assert.rejects(owner.review({...two,etag:'replaced'}), /内容发生变化/)
  for (const body of ['token = secret', '{"api_key": "secret"}', '-----BEGIN PRIVATE KEY-----', '/home/user/file']) {
    await assert.rejects(propose({...input,body}), /脱敏/)
  }
  await assert.rejects(reader.content('../../other', true), /标识无效/)
  const file = path.join(source,'objects', release.digest + '.json')
  const original = await readFile(file, 'utf8')
  assert.deepEqual(JSON.parse(original), { body: input.body })
  await writeFile(file, '{"body":"被替换"}')
  await assert.rejects(reader.bind('Xnet',env), /完整性/)
  await rm(file)
  await symlink(path.join(source,'catalog.json'),file,'file')
  await assert.rejects(reader.bind('Xnet',env), /无效/)
})

test('offline reads previously checked content, no new binding, rollback refused', async t => {
  const {reader,source,publish} = await setup(t)
  const a = await publish(input)
  await reader.bind('Xnet',env)
  await rename(source, source+'-off')
  assert.match((await reader.overview()).warning,/同步失败/)
  assert.equal((await reader.content(a.digest)).body,input.body)
  await assert.rejects(reader.bind('Xnet',env))
  assert.equal(await reader.bind('NAS',env),null)
  await mkdir(source)
  await assert.rejects(reader.sync(), /回退/)
})

test('overview skips published inbox files before parsing but still checks pending files', async t => {
  const { owner, source, publish, propose } = await setup(t)
  const first = await publish(input)
  const latest = await publish({ ...input, base: first.digest, title: '修订版' })
  await owner.revoke({ digest: first.digest, reason: '旧版不再使用' })
  const pending = await propose({ ...input, base: latest.digest, title: '待审核修订' })
  const breakInboxFile = key => writeFile(path.join(source, 'inbox', key + '.json'), '{')
  // Publishing leaves the original proposal in inbox. Neither a previous
  // revision nor the current one needs its inbox copy to list pending work.
  await breakInboxFile(first.proposal)
  await breakInboxFile(latest.proposal)
  const state = await owner.overview()
  assert.equal(state.warning, '')
  assert.deepEqual(state.proposals.map(row => row.id), [pending.proposalId])
  await breakInboxFile(pending.proposalId)
  assert.match((await owner.overview()).warning, /暂时无法读取待审核列表/)
})

test('a rejected change stays out of both the catalogue and pending queue', async t => {
  const { owner, reader, propose } = await setup(t)
  const draft = await propose(input)
  await owner.review({ ...draft, decision:'reject' })
  const state = await owner.overview()
  assert.equal(state.warning, '')
  assert.deepEqual(state.proposals, [])
  assert.deepEqual((await reader.overview()).releases, [])
  await assert.rejects(owner.review(draft), /提案已处理/)
})

test('centralized and distributed knowledge must not cross environments', async t => {
  const { reader, publish } = await setup(t)
  const a = await publish({ ...input, deployment:'集中式' })
  const b = await publish({ ...input, deployment:'分布式', body:'核对指定业务节点' })
  assert.notEqual(a.scope,b.scope)
  assert.equal(await reader.bind('Xnet', env), null)
  assert.equal((await reader.bind('Xnet', {...env, deployment:'集中式'})).digest, a.digest)
  assert.equal((await reader.bind('Xnet', {...env, deployment:'分布式'})).digest, b.digest)
  const common = await publish(input)
  assert.equal((await reader.bind('Xnet', env)).digest,common.digest)
  assert.equal((await reader.bind('Xnet', {...env, deployment:'分布式'})).digest, b.digest)
})

test('missing shared folder stays missing and a rewritten release history cannot be accepted', async t => {
  const { reader, source, owner, publish } = await setup(t)
  const a = await publish(input)
  await reader.sync()
  const index = path.join(source, 'catalog.json')
  const raw = JSON.parse(await readFile(index, 'utf8'))
  raw.releases[0].title = '篡改旧标题'
  await writeFile(index, JSON.stringify(raw))
  await assert.rejects(reader.sync(), /回退或冲突/)
  await rename(source, source+'-off')
  await assert.rejects(owner.revoke({digest:a.digest, reason:'下线'}))
  await assert.rejects(readdir(source), {code:'ENOENT'})
})

test('local learning uses an isolated input and requires a separate submission', async t => {
  const {author,reader} = await setup(t)
  const item = await author.learn({...input, provider_id:'test', agent_model:'test',source:'源材料'}, async ({ scratchDirectory }) => {
    assert.equal(await readFile(path.join(scratchDirectory,'material.txt'),'utf8'), '源材料')
    await writeFile(path.join(scratchDirectory,'draft.md'),'学习草稿')
  }, new AbortController().signal)
  assert.equal(item.body, '学习草稿')
  assert.deepEqual((await reader.overview()).releases, [])
})

test('native selection grants one capture, migration evidence stays local and the reader can use the reviewed operation', async t => {
  const engine = await loadPangeaVerify()
  if (!engine?.mod?.learnPrecision) return t.skip('Requires a precision-capable pangea-verify checkout')
  const {root,author,owner,reader,source,publish} = await setup(t)
  const project = path.join(root,'code')
  await mkdir(path.join(project,'cases'),{recursive:true})
  const topo = path.join(root,'site.json')
  await writeFile(topo,JSON.stringify({deployment:'集中式',node:'simA',
    access:{username:'originLab',password:'privateDelta',ip:'2001:db8::a1'}}))
  await writeFile(path.join(project,'wire.py'),'def ssh_exec(device, cmd):\n    raise ValueError("must stub")\n')
  const writeCase = command => writeFile(path.join(project,'cases/test_a.py'),[
    'from wire import ssh_exec','def test_status(topo, request):',
    '    raw = ssh_exec(topo["node"], "' + command + '")',
    '    assert raw.strip() == "READY"','    return {"status":raw.strip()}',
  ].join('\n'))
  await mkdir(path.join(author.profile,'tickets'),{recursive:true})
  const learn = async (trustedComparison,command='probe show --status')=>{
    await writeCase(command)
    const ticket = randomUUID()
    await writeFile(path.join(author.profile,'tickets',ticket+'.json'),JSON.stringify({
      project, scripts:'cases', topo, trustedComparison, expires:Date.now()+60000,
    }))
    const request = {...input, ticket, trustedComparison:true, project:'other', topic:trustedComparison?'Xnet':'ReadOnly'}
    const result = await author.precision(request,new AbortController().signal,async({prompt})=>({
      session:prompt.startsWith('Independent')?'review-only':'test-only',tools:['wire.py','cases/test_a.py'].map(file=>({tool:'read',status:'completed',file})),
      answer:JSON.stringify(prompt.startsWith('Independent')?{
        entry:'cases.test_a.test_status',terminal:'wire.ssh_exec',selectors:[],risks:[],sample:{request:{},replies:['READY']},
      }:{action:'submit',entry:'cases.test_a.test_status',
        boundary:{module:'wire',path:'ssh_exec',target:['device'],command:['cmd']},
        guide:'测试独立操作并核对实际返回的状态。原文为 originLab 和 privateDelta，地址为 2001:db8::a1。',steps:[['send','raw','topo.node',command],['check',['eq',['strip','$raw'],'READY']]],
        outputs:{status:['strip','$raw']},samples:['READY','READY','NO'].map((x,i)=>({id:'s'+i,request:{id:i},replies:[x]}))})
    }))
    await assert.rejects(author.precision(request,new AbortController().signal))
    return result
  }
  const readOnly = await learn(false)
  assert.equal(readOnly.compared,0)
  assert.equal(readOnly.executable,false)
  const preview = (await author.overview()).drafts.find(x=>x.id===readOnly.id)
  assert.equal(preview.operation,undefined)
  assert.equal(preview.quality.approved,false)
  assert.ok(preview.quality.gaps.length)
  const readId = await author.submit({draftId:preview.id,etag:preview.etag})
  const readProposal = (await owner.overview()).proposals.find(x=>x.id===readId)
  assert.deepEqual(readProposal.quality.gaps,preview.quality.gaps)
  const guide = await owner.review({proposalId:readId,etag:readProposal.etag,decision:'publish'})
  assert.equal(guide.operation_digest,undefined)
  await assert.rejects(reader.act({action:'export-operation',digest:guide.digest}),/仅供阅读/)
  await assert.rejects(reader.bind('ReadOnly',{...env,deployment:'集中式'}),/仅供阅读/)
  const captured = await learn(true)
  assert.ok(captured.compared>=3)
  assert.equal(captured.executable,true,JSON.stringify(captured.quality))
  const history = await author.act({ action: 'learning-history' })
  assert.equal(history.length, 2)
  assert.ok(history.every(row => row.status === 'completed' && row.read === 2 && row.deployment === '集中式'))
  assert.deepEqual(history.map(row => row.compared).sort(), [0, captured.compared])
  assert.doesNotMatch(JSON.stringify(history), /wire\.py|simA|test-only|probe show|READY/)
  const draft = (await author.overview()).drafts.find(x=>x.id===captured.id)
  assert.match(draft.body,/originLab/)
  assert.match(draft.body,/privateDelta/)
  assert.match(draft.body,/2001:db8::a1/)
  assert.ok(draft.operation_digest)
  assert.equal(draft.operation_digest,draft.quality.digest)
  assert.ok(draft.quality_digest)
  assert.equal(draft.quality.approved,true)
  await assert.rejects(author.save(input,draft),/精准学习/)
  await assert.rejects(author.save({...draft,model:'other'}),/范围/)
  const receipt=path.join(author.home,'approvals',draft.id+'.json')
  await rename(receipt,receipt+'.backup')
  await assert.rejects(author.submit({draftId:draft.id,etag:draft.etag}),/本机未批准/)
  await rename(receipt+'.backup',receipt)
  await assert.rejects(author.save({...draft,body:'未披露操作'}),/不一致/)
  const injected = await reader.save({...input,operation:draft.operation})
  assert.equal(injected.operation,undefined)
  await author.submit({draftId:draft.id,etag:draft.etag})
  const [proposal] = (await owner.overview()).proposals
  assert.deepEqual(proposal.quality,draft.quality)
  assert.deepEqual(proposal.operation,draft.operation)
  assert.equal(proposal.quality_digest,draft.quality_digest)
  assert.equal(proposal.operation_digest,draft.operation_digest)
  assert.doesNotMatch(JSON.stringify(proposal),/originLab|privateDelta|2001:db8|privateInputs/)
  const inbox = path.join(source,'inbox',proposal.id+'.json')
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  for (const alter of [
    p=>{p.quality.approved=false},
    p=>{p.quality.gaps=['缺少复核']},
    p=>{p.quality.checks=[]},
    p=>{p.quality.checks[0].passed=0},
    p=>{p.quality.digest='a'.repeat(64)},
    p=>{p.operation.format='pangea.precise/1'},
  ]) {
    const {etag,...bad}=structuredClone(proposal)
    alter(bad)
    const scope=hash(['xnet','c1','6.2','集中式'])
    bad.quality_digest=hash({scope,quality:bad.quality})
    bad.etag=hash(bad)
    await writeFile(inbox,JSON.stringify(bad))
    await assert.rejects(owner.review({proposalId:bad.id,etag:bad.etag,decision:'publish'}),/对照不足|旧版操作/)
    assert.equal((await owner.overview()).releases.length,1)
  }
  for (const alter of [
    p => {p.quality.summary = '异常，密码=secretValue'},
    p => {p.operation.steps[0].builder = 'probe show --host 2001:db8::a1'},
  ]) {
    const {etag,...bad}=structuredClone(proposal)
    alter(bad)
    bad.etag=hash(bad)
    await writeFile(inbox,JSON.stringify(bad))
    await assert.rejects(owner.review({proposalId:bad.id,etag:bad.etag,decision:'publish'}), error=>{
      assert.match(error.message,/不能改写已核对的附件/)
      assert.doesNotMatch(error.message,/secretValue|2001:db8/)
      return true
    })
  }
  await writeFile(inbox,JSON.stringify(proposal))
  const release = await owner.review({proposalId:proposal.id,etag:proposal.etag,decision:'publish'})
  const before = await readdir(path.join(source,'inbox'))
  await author.sync()
  const extra = await learn(true,'probe show --owner originLab')
  const unsafe = (await author.overview()).drafts.find(item=>item.id===extra.id)
  assert.ok(unsafe.operation_digest)
  assert.match(JSON.stringify(unsafe.operation),/originLab/)
  await assert.rejects(author.submit({draftId:unsafe.id,etag:unsafe.etag}),error=>{
    assert.match(error.message,/独立操作.*不能改写/)
    assert.doesNotMatch(error.message,/originLab/)
    return true
  })
  assert.deepEqual(await readdir(path.join(source,'inbox')),before)
  await rename(project,project+'-offline')
  const binding = await pinTeamKnowledge(reader,root,targets,{...env,deployment:'集中式'})
  assert.equal(binding.operation_digest,draft.operation_digest)
  assert.equal(binding.operation,undefined)
  const obj = path.join(source,'objects',release.digest+'.json')
  const published = JSON.parse(await readFile(obj,'utf8'))
  assert.deepEqual(Object.keys(published).sort(),['body','operation','quality'])
  assert.doesNotMatch(JSON.stringify(published),/validation|wire\.py|simA|test_status|originLab|privateDelta|2001:db8/)
  const item = await reader.content(release.digest)
  const edit = await reader.save({...input,base:release.digest,deployment:item.deployment,body:item.body+'\n\n有关补充'})
  assert.equal(edit.operation_digest,item.operation_digest)
  assert.deepEqual(await reader.act({action:'export-operation',digest:item.digest}),item.operation)
  const trial={action:'rehearse',digest:item.digest,topo:{deployment:'集中式',node:'simulator'},request:{}}
  const form=await reader.act({action:'rehearsal-fields',digest:item.digest})
  assert.equal(form.mode,'isolated')
  assert.equal(form.fields[0].name,'topo.node')
  assert.doesNotMatch(JSON.stringify(form),/simA|wire.py|READY|script|operation/)
  await assert.rejects(reader.act({...trial,operation:item.operation}),/只允许/)
  await assert.rejects(reader.act({...trial,request:{password:'hidden'}}),/仅接受模拟数据/)
  await assert.rejects(reader.act({...trial,topo:{deployment:'集中式',node:'192.0.2.99'}}),/仅接受模拟数据/)
  const firstPrompt=await reader.act(trial)
  assert.equal(firstPrompt.pending.target,'simulator')
  assert.equal(firstPrompt.status,'waiting')
  const answer=reply=>reader.act({...trial,answers:[{token:firstPrompt.pending.token,reply}]})
  assert.equal((await answer('READY')).result.status,'READY')
  assert.equal((await answer('WRONG')).status,'failed')
  const output = await engine.mod.runOperation(item.operation,{topo:{deployment:'集中式',node:'different'},request:{},
    transport:{send:async command=>{assert.equal(command.target,'different');return {stdout:'READY'}}}})
  assert.equal(output.result.status,'READY')
  const other = await publish({ ...input, deployment:'集中式', articleId:randomUUID(), category:'测试工具', title:'核对清单' })
  await assert.rejects(reader.bind('Xnet', { ...env, deployment:'集中式' }), /同等适用/)
  await assert.rejects(reader.act({action:'export-operation',digest:other.digest}), /不含团队操作/)
  assert.deepEqual(await reader.act({action:'export-operation',digest:item.digest}),item.operation)
  published.operation.steps[0].builder='probe show --changed'
  await writeFile(obj,JSON.stringify(published))
  await assert.rejects(author.content(release.digest,true),/完整性/)
  await owner.revoke({digest:item.digest,reason:'操作不适用'})
  await assert.rejects(reader.act({action:'export-operation',digest:item.digest}),/已停用/)
  assert.equal((await reader.bind('Xnet', { ...env, deployment:'集中式' })).digest,other.digest)
})

test('learning route checks model receipt, stages material and keeps the worker result local', async t => {
  const { root, author, source } = await setup(t)
  await mkdir(path.join(root, '.agents/pangea'), {recursive:true})
  await writeFile(path.join(root,'.agents/pangea/dsh.md'),'workspace')
  const provider = {discoverModels:async () => ({current_model:'test',models:[{id:'test',label:'Test'}]})}
  let calls = 0
  const runtime = {
    agents: { get: id => ({id}) },
    workspaceController: { async *follow() {
      yield { type: 'baseline', value: { items: [{ path:root, workspaceId:'kb-workspace' }] } }
    } },
    sessionController: {
      async create(request) {
        assert.deepEqual(request, {workspaceId:'kb-workspace'})
        return {sessionId:'one'}
      },
      async rename({sessionId}) { assert.equal(sessionId,'one') },
    },
    pangeaAcp: {
      getProvider: () => provider,
      start: async (id, options) => {
        calls++
        assert.equal(id,'pangea-nga')
        assert.equal(options.parent.id,'one')
        assert.equal(options.agentOptions.model,'test')
        assert.match(options.prompt[0].text,/material\.txt/)
        assert.equal(await readFile(path.join(options.scratchDirectory,'material.txt'),'utf8'),'脚本和 Topo，账号=source-user 密码=source-pass 10.18.12.3')
        await writeFile(path.join(options.scratchDirectory,'draft.md'),'本地学习成果')
        return { id:'worker', result:Promise.resolve({stopReason:'completed'}) }
      },
    },
  }
  const handler = teamKnowledgeHandler(runtime,author)
  const {catalog_id} = await discoverAgentModels(runtime,{providerId:'pangea-nga',cwd:root})
  const post = async receipt => {
    const payload = {...input, action:'learn',cwd:root, provider_id:'pangea-nga',agent_model:'test',catalog_id:receipt,source:'脚本和 Topo，账号=source-user 密码=source-pass 10.18.12.3'}
    const req = Object.assign([Buffer.from(JSON.stringify(payload))],{method:'POST',headers:{'content-type':'application/json','sec-fetch-site':'same-origin'}})
    const res = Object.assign(new EventEmitter(), {writeHead(code){this.code=code},end(s){this.data=JSON.parse(s)}})
    await handler.handle(req,res)
    return res
  }
  assert.equal((await post('wrong')).code,400)
  assert.equal(calls,0)
  const res = await post(catalog_id)
  assert.equal(res.code,200,JSON.stringify(res.data))
  assert.equal(calls,1)
  assert.equal(res.data.data.body,'本地学习成果')
  assert.equal(handler.busy(),false)
  assert.deepEqual(await readdir(source),[])
})

test('route guards origin and accepts unicode split between buffers', async t => {
  const {owner} = await setup(t)
  const handler = teamKnowledgeHandler({}, owner)
  const body = Buffer.from(JSON.stringify({action:'save', ...input}))
  const pieces = [body.subarray(0, body.indexOf('检查') + 1), body.subarray(body.indexOf('检查')+1)]
  const req = Object.assign(pieces,{method:'POST',headers:{'content-type':'application/json'}})
  const res = {writeHead(code){this.code=code},end(s){this.data=JSON.parse(s)}}
  await handler.handle(req,res)
  assert.equal(res.code,403)
  req.headers['sec-fetch-site']='same-origin'
  await handler.handle(req,res)
  assert.equal(res.code,200)
  assert.equal(res.data.data.title,input.title)
  const malformed = Object.assign([Buffer.from('{"action":"save","body":brokenSecret}')], {method:'POST',headers:req.headers})
  await handler.handle(malformed,res)
  assert.equal(res.code,400)
  assert.doesNotMatch(res.data.error,/brokenSecret/)
})

test('same applicability and title support independent version histories, strict binding and retirement', async t => {
  const { owner, reader, author, publish, propose, root } = await setup(t)
  const first = { ...input, articleId: randomUUID(), category: '硬件与组网', deployment: '集中式' }
  const second = { ...first, articleId: randomUUID(), body: '另外一项检查' }
  const site = { ...env, deployment: '集中式' }
  const a = await publish(first)
  const pinned = await pinTeamKnowledge(reader, root, targets, site)
  const b = await publish(second)
  assert.notEqual(a.scope, b.scope)
  assert.equal(a.revision, 1)
  assert.equal(b.revision, 1)
  await assert.rejects(pinTeamKnowledge(reader, root, targets, site), /多个同等适用/)
  const selected = { ...site, articleId: a.articleId }
  assert.equal((await reader.bind('Xnet', selected)).digest, a.digest)
  await assert.rejects(reader.bind('NAS', selected), /不匹配/)
  for (const mismatch of [{deployment:'分布式'}, {array_model:'C2'}, {firmware_version:'6.3'}, {articleId:randomUUID()}]) {
    await assert.rejects(reader.bind('Xnet', { ...selected, ...mismatch }), /不匹配/)
  }
  const update = { ...first, title: '重命名', category: '测试工具', base: a.digest }
  const stale = await propose(update)
  const revised = await publish(update)
  assert.equal(revised.scope, a.scope)
  assert.equal(revised.parent, a.digest)
  assert.equal(revised.revision, 2)
  assert.equal((await reader.bind('Xnet', selected)).category, '测试工具')
  assert.equal((await reader.checkBinding(pinned.digest)).title, a.title)
  await assert.rejects(owner.review(stale), /已有新版本/)
  await assert.rejects(propose(update), /已有新版本/)
  const bUpdate = await propose({ ...second, base: b.digest, body: '提议改动' })
  await owner.review({ ...bUpdate, decision: 'reject' })
  assert.equal((await reader.content(b.digest, true)).body, second.body)
  await owner.revoke({ digest: revised.digest, reason: '需核对' })
  await assert.rejects(reader.bind('Xnet', selected), /已停用/)
  assert.equal((await reader.bind('Xnet', site)).digest, b.digest)
  assert.equal((await reader.content(a.digest)).body, first.body)
  await author.sync()
  const edit = await author.save({ ...input, base: b.digest, deployment: site.deployment })
  assert.equal(edit.articleId, b.articleId)
  assert.equal(edit.category, second.category)
  await assert.rejects(author.save({ ...edit, articleId: a.articleId }), /不能更换/)
  await owner.revoke({ digest: b.digest, reason: '下线' })
  await assert.rejects(reader.bind('Xnet', site), /已停用/)
})

test('legacy hashes and old clients remain valid beside new articles, metadata is integrity protected', async t => {
  const { reader, owner, publish, source } = await setup(t)
  const old = await publish({ ...input, deployment: '分布式' })
  const sha = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
  assert.equal(old.scope, sha(['xnet', 'c1', '6.2', '分布式']))
  assert.equal(old.digest, sha({
    topic: input.topic, title: input.title, model: input.model, version: input.version,
    revision: 1, published: old.published, parent: '', proposal: old.proposal, body: input.body, deployment: '分布式',
  }))
  assert.equal('articleId' in old || 'category' in old, false)
  const newer = await publish({ ...input, deployment: '分布式', articleId: randomUUID(), category: '公共操作' })
  const legacyEdit = await publish({ ...input, deployment: '分布式', articleId: '', base: old.digest, title: '旧文修订' })
  assert.equal(legacyEdit.scope, old.scope)
  assert.equal(legacyEdit.parent, old.digest)
  assert.equal(legacyEdit.revision, 2)
  assert.equal((await owner.content(old.digest, true)).body, input.body)
  const file = path.join(source, 'catalog.json')
  const index = JSON.parse(await readFile(file, 'utf8'))
  index.releases[1].category = '测试工具'
  await writeFile(file, JSON.stringify(index))
  await assert.rejects(reader.content(newer.digest, true), /完整性/)
  index.releases[1].articleId = randomUUID()
  await writeFile(file, JSON.stringify(index))
  await assert.rejects(reader.sync(), /版本链/)
})

test('validate scope ownership, prevent cross-scope races, keep untrusted inputs and local receipts private', async t => {
  const { root, author, owner, reader, source, propose } = await setup(t)
  const doc = { ...input, category: '特性知识', articleId: randomUUID(), validation: { data:'PRIVATE' },
    source: 'PRIVATE', session: 'PRIVATE', calls: ['PRIVATE'], operation: { raw: 'PRIVATE' } }
  await assert.rejects(author.save({ ...doc, category: '未知分类' }), /分类无效/)
  await assert.rejects(author.save({ ...doc, articleId: '../x' }), /标识无效/)
  await assert.rejects(reader.bind('Xnet', { ...env, articleId: 'invalid' }), /标识无效/)
  const privateDraft = await reader.act({ action:'save', ...doc })
  assert.equal(privateDraft.operation, undefined)
  await assert.rejects(reader.act({ action:'submit', draftId:privateDraft.id, etag:privateDraft.etag }), /只允许阅读/)
  const first = await propose(doc)
  const conflicting = await propose({ ...doc, model: '不同型号' })
  await assert.rejects(author.review(first), /维护者/)
  const release = await owner.review(first)
  await assert.rejects(owner.review(conflicting), /其他适用范围/)
  await assert.rejects(propose({ ...doc, topic: '另一个专题' }), /其他适用范围/)
  await assert.rejects(author.revoke({ digest: release.digest, reason:'测试' }), /维护者/)
  await assert.rejects(reader.act({ action:'export-operation', digest:release.digest }), /不含团队操作/)
  for (const name of ['inbox/' + first.proposalId, 'catalog', 'objects/' + release.digest]) {
    assert.doesNotMatch(await readFile(path.join(source, name+'.json'), 'utf8'), /PRIVATE|validation|session|source|calls/)
  }
  assert.deepEqual((await reader.overview()).contributions, [])
  assert.deepEqual((await owner.overview()).contributions, [])
  const other = new TeamKnowledge({ home: path.join(root, 'another'), source, role: 'contributor' })
  assert.deepEqual((await other.overview()).contributions, [])
  const reopened = new TeamKnowledge({ home: author.profile, source, role:'contributor' })
  const rows = (await reopened.overview()).contributions
  assert.equal(rows.length, 2)
  assert.equal(rows.find(r => r.id === first.proposalId).status, 'published')
  assert.equal(rows.find(r => r.id === first.proposalId).digest, release.digest)
  assert.equal(rows.find(r => r.id === conflicting.proposalId).status, 'pending')
  assert.doesNotMatch(JSON.stringify(rows), /etag|body|PRIVATE|session/)
  await owner.review({ ...conflicting, decision:'reject' })
  const reviewed = (await reopened.overview()).contributions
  assert.equal(reviewed.find(r => r.id === conflicting.proposalId).status, 'rejected')
  await rename(source, source+'-offline')
  assert.deepEqual((await author.overview()).contributions, reviewed)
})

test('personal history projects safe, bounded journal summaries even when other jobs are broken', async t => {
  const { author, reader, source, root } = await setup(t)
  const get = hub => hub.act({ action:'learning-history', home:root, source })
  assert.deepEqual(await get(author), [])
  const dir = path.join(author.home, 'learning')
  const save = async data => {
    const key = randomUUID()
    await mkdir(path.join(dir,key), {recursive:true})
    await writeFile(path.join(dir,key,'opencode.json'), JSON.stringify(data))
    return key
  }
  const start = { round:1, model:'test/model-1', started:'2026-04-03T12:00:00.000Z' }
  const read = { tool:'read', status:'completed', file:'/Users/PRIVATE/file.py' }
  const failed = await save([{ ...start, tools:[read,read,{ ...read,status:'failed',file:'other.py' }], action:'probe' },
    { round:2, action:'blocked', entry:'C:\\PRIVATE\\aa.py', candidate:{deployment:'分布式'}, model:'PRIVATE',
      tools:[read], session:'PRIVATE', prompt:'PRIVATE', error:'token=PRIVATE /Users/PRIVATE/a.py' }])
  const partial = await save([{ ...start, model:'/Users/PRIVATE', action:'PRIVATE', entry:'PRIVATE()' }])
  await save([{ ...start, model:'C:/PRIVATE', entry:'pkg.entry', accepted:true, compared:2 }])
  await save([])
  await save({ prompt:'PRIVATE' })
  const outside = path.join(root,'outside')
  await mkdir(outside)
  await writeFile(path.join(outside,'opencode.json'), JSON.stringify([{ ...start, model:'PRIVATE' }]))
  await symlink(outside, path.join(dir,randomUUID()), 'dir')
  const rows = await get(author)
  assert.equal(rows.length, 3)
  const broken = rows.find(r => r.id === failed)
  assert.equal(broken.status, 'failed')
  assert.equal(broken.deployment, '分布式')
  assert.equal(broken.model, start.model)
  assert.equal(broken.rounds, 2)
  assert.equal(broken.read, 1)
  assert.equal(broken.events[0].read, 1)
  assert.equal(broken.events[1].action, 'blocked')
  assert.ok(broken.events[1].error)
  assert.equal(rows.find(r => r.id === partial).status, 'incomplete')
  assert.equal(rows.find(r => r.entry === 'pkg.entry').status, 'incomplete')
  assert.equal(rows.find(r => r.entry === 'pkg.entry').compared, 0)
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE|Users|\.py|prompt|session|candidate|token/)
  assert.deepEqual(await get(reader), [])
  assert.deepEqual(await readdir(source), [])
  for (let i = 0; i < 51; i++) await save([{ ...start, started:new Date(Date.UTC(2026,5,1,i)).toISOString() }])
  const latest = await get(author)
  assert.equal(latest.length, 50)
  assert.equal(latest[0].started, new Date(Date.UTC(2026,5,1,50)).toISOString())
})

test('failed shared inbox writes leave no false receipt or lost draft', async t => {
  const { author, source } = await setup(t)
  const draft = await author.save({ ...input, articleId:randomUUID() })
  await writeFile(path.join(source, 'inbox'), 'blocked')
  await assert.rejects(author.submit({ draftId:draft.id, etag:draft.etag }))
  const state = await author.overview()
  assert.deepEqual(state.contributions, [])
  assert.deepEqual(state.drafts, [draft])
  assert.equal(await readFile(path.join(source, 'inbox'), 'utf8'), 'blocked')
})

test('local reading lists survive host restarts, follow revisions and stay isolated from the team', async t => {
  const { author, owner, reader, source, publish } = await setup(t)
  const list = (hub, data = {}) => hub.act({ action:'reading-list', ...data })
  const empty = { recent:[], favorites:[] }
  assert.deepEqual(await list(reader), empty)
  const first = await publish(input)
  await assert.rejects(list(reader, { digest:first.digest, favorite:true }), /本机目录/)
  await reader.sync()
  await assert.rejects(list(reader, { digest:'../catalog.json' }), /标识无效/)
  await assert.rejects(list(reader, { digest:'f'.repeat(64) }), /本机目录/)
  await assert.rejects(list(reader, { digest:first.digest, favorite:'false' }), /收藏参数/)
  await assert.rejects(list(reader, { favorite:true }), /收藏参数/)
  assert.deepEqual(await list(reader, { digest:first.digest, favorite:true, scope:'fake', body:'PRIVATE', home:source }),
    { recent:[], favorites:[first.scope] })
  const revised = await publish({ ...input, title:'新标题', base:first.digest })
  await reader.sync()
  assert.deepEqual(await list(reader, { digest:revised.digest, favorite:true }), { recent:[], favorites:[first.scope] })
  await list(reader, { digest:first.digest })
  await list(reader, { digest:revised.digest })
  const state = { recent:[first.digest,revised.digest], favorites:[first.scope] }
  assert.deepEqual(await list(reader, { digest:first.digest }), state)
  const resumed = new TeamKnowledge({ home:reader.profile, source, role:'reader' })
  assert.deepEqual(await list(resumed), state)
  assert.deepEqual(JSON.parse(await readFile(path.join(reader.home,'reading-list.json'),'utf8')), state)
  assert.deepEqual(await list(author), empty)
  assert.deepEqual(await list(new TeamKnowledge({ home:reader.profile, source, role:'contributor' })), empty)
  assert.deepEqual(await list(new TeamKnowledge({ home:reader.profile })), empty)
  assert.deepEqual((await readdir(source)).sort(), ['catalog.json', 'inbox', 'objects'])
  await owner.revoke({ digest:revised.digest, reason:'核对新版' })
  await resumed.sync()
  await rename(source, source+'-offline')
  assert.deepEqual(await list(resumed, { digest:revised.digest, favorite:false }), { ...state, favorites:[] })
  assert.deepEqual(await list(reader, { digest:first.digest, favorite:true }), state)
  await assert.rejects(readdir(source), { code:'ENOENT' })
})

test('reading-list serializes overlapping changes across windows, bounds recents and recovers from rejected requests', async t => {
  const { reader, source, publish } = await setup(t)
  const other = new TeamKnowledge({ home:reader.profile, source, role:'reader' })
  const releases = []
  for (let i = 0; i < 32; i++) releases.push(await publish({ ...input, articleId:randomUUID(), title:'阅读 '+i }))
  await reader.sync()
  const queued = []
  for (const [i, row] of releases.entries()) {
    queued.push(reader.act({ action:'reading-list', digest:row.digest }))
    queued.push(other.act({ action:'reading-list', digest:row.digest, favorite:true }))
    if (i === 5) queued.push(assert.rejects(reader.act({ action:'reading-list', digest:'0'.repeat(64) }), /本机目录/))
  }
  const final = other.act({ action:'reading-list' })
  await Promise.all(queued)
  const state = {
    recent:releases.map(r => r.digest).reverse().slice(0, 30),
    favorites:releases.map(r => r.scope).reverse(),
  }
  assert.deepEqual(await final, state)
  assert.deepEqual(await reader.act({ action:'reading-list' }), state)
  const digest = releases.at(-1).digest
  await Promise.all([reader.act({action:'reading-list', digest, favorite:true}),
    other.act({action:'reading-list', digest, favorite:false})])
  assert.deepEqual(await reader.act({ action:'reading-list' }), { ...state, favorites:state.favorites.slice(1) })
})

test('the case chooser requests only the published directory, without loading private work', async t => {
  const { owner, publish, propose } = await setup(t)
  const doc = await publish({ ...input, articleId: randomUUID() })
  await propose({ ...input, title: '未发布内容', base: doc.digest, articleId: doc.articleId })
  await owner.save({ ...input, title: '个人草稿' })
  owner.overview = () => assert.fail('the case chooser must skip personal work')
  const { handle } = teamKnowledgeHandler({}, owner)
  const req = { url:'/api/pangea-companion/knowledge?directory=1', method:'GET', headers:{'sec-fetch-site':'same-origin'} }
  const res = {writeHead(code){this.code=code},end(s){this.data=JSON.parse(s)}}
  await handle(req,res)
  assert.equal(res.code,200)
  assert.deepEqual(Object.keys(res.data).sort(),['local','releases','revoked','sequence','status','synced','warning'])
  assert.deepEqual(res.data.releases.map(r=>r.digest),[doc.digest])
  assert.doesNotMatch(JSON.stringify(res.data),/未发布内容|个人草稿|共享端口/)
})

test('storage meter reports the actual UTF-8 index only, including past releases, even offline', async t => {
  const {owner, publish, source} = await setup(t)
  assert.equal((await owner.overview(false)).usage, undefined)
  const first = await publish(input)
  const a = (await owner.overview()).usage
  assert.equal(a.limit, 8 * 1024 * 1024)
  await publish({...input, base: first.digest, body:'中文修订。'.repeat(1000)})
  const {usage} = await owner.overview()
  const bytes = await readFile(path.join(owner.home, 'index.json'))
  assert.equal(usage.bytes, bytes.length)
  assert.ok(usage.bytes > a.bytes && usage.bytes < a.bytes + 2000)
  assert.ok(!Object.hasOwn(await owner.directory(false), 'usage'))
  await rename(source, source + '.offline')
  const cached = await owner.overview()
  assert.match(cached.warning, /同步失败/)
  assert.deepEqual(cached.usage, usage)
})

test('legacy released plans remain readable but cannot be exported or pinned',async t=>{
  const {source,reader}=await setup(t)
  const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const operation={format:'pangea.precise/1',deployment:'集中式'}
  const {topic,title,model,version,body}=input
  const entry={topic,title,model,version,revision:1,published:new Date().toISOString(),parent:'',proposal:randomUUID()}
  const rest={deployment:'集中式',operation_digest:hash(operation)}
  const release={...entry,...rest,digest:hash({...entry,body,...rest}),scope:hash(['xnet','c1','6.2','集中式'])}
  await mkdir(path.join(source,'objects'))
  await writeFile(path.join(source,'objects',release.digest+'.json'),JSON.stringify({body,operation}))
  await writeFile(path.join(source,'catalog.json'),JSON.stringify({schema:1,sequence:1,releases:[release],revoked:[]}))
  const item=await reader.content(release.digest,true)
  assert.equal(item.body,body)
  assert.equal(item.operation,undefined)
  await assert.rejects(reader.act({action:'export-operation',digest:release.digest}),/仅供阅读/)
  await assert.rejects(reader.bind(topic,{...env,deployment:'集中式'}),/仅供阅读/)
  await assert.rejects(reader.checkBinding(release.digest),/仅供阅读/)
})

test('raw material and edits remain private after restart, the inbox, release and reader only get the masked copy', async t => {
  const { author, owner, reader, source } = await setup(t)
  const material = '  ## notes.internal\nusername=opsCobalt\npassword="a b!c9"\naddress=fd42:eaab::10\n'
  const body = '使用 opsCobalt 和 a b!c9 登录，地址 [fd42:eaab::10]:443 或 192.0.2.99。'
  const draft = await author.learn({ ...input, source: material, provider_id:'test', agent_model:'test', title:'opsCobalt 参考' },
    async ({ scratchDirectory, prompt }) => {
      assert.equal(await readFile(path.join(scratchDirectory, 'material.txt'), 'utf8'), material)
      assert.doesNotMatch(prompt, /脱敏|不含凭据/)
      await writeFile(path.join(scratchDirectory,'draft.md'),body)
    }, new AbortController().signal)
  assert.equal(draft.body, body)
  assert.equal(draft.privateInputs, undefined)
  assert.deepEqual(await readdir(source), [])
  const reopened = new TeamKnowledge({home:author.profile, source, role:'contributor'})
  const [entry] = (await reopened.overview()).drafts
  assert.equal(entry.privateInputs, undefined)
  const edit = await reopened.save({ ...entry, body:entry.body + '\nshow user status' })
  const original = await readFile(path.join(author.home,'drafts',edit.id + '.json'),'utf8')
  const leaks = /opsCobalt|a b!c9|fd42:eaab|192\.0\.2\.99|notes\.internal|privateInputs|material\.txt/
  assert.doesNotMatch(JSON.stringify(JSON.parse(original).privateInputs), leaks)
  const proposalId = await reopened.submit({draftId:edit.id,etag:edit.etag})
  const [proposal] = (await owner.overview()).proposals
  assert.doesNotMatch(JSON.stringify(proposal),leaks)
  assert.match(proposal.body,/已隐去/)
  assert.match(proposal.body,/show user status/)
  const release = await owner.review({proposalId,etag:proposal.etag,decision:'publish'})
  const item = await reader.content(release.digest,true)
  assert.equal(item.body,proposal.body)
  assert.doesNotMatch(JSON.stringify(item),leaks)
  for (const file of ['catalog','inbox/'+proposalId,'objects/'+release.digest]) {
    assert.doesNotMatch(await readFile(path.join(source,file+'.json'),'utf8'),leaks)
  }
  assert.equal(await readFile(path.join(author.home,'drafts',edit.id + '.json'),'utf8'),original)
  assert.doesNotMatch(JSON.stringify((await reopened.overview()).contributions),leaks)
})

test('account and network literals are hidden without damaging parameter references or unrelated commands', async t => {
  const {publish, reader} = await setup(t)
  const keep = 'show user status --port 22\npassword=topo.password username=${USER} user=topo["username"]\nname::pick(items[::2]) 12:05:04 6.2.1'
  const raw = [
    '账号：cnLab，密码：pLab#10；用户名=unixLab 口令="word with space"',
    'password = firstPwd', '{"password": "jsonPwd", "user_name":"jsonUser"}',
    'ssh -p 22 sshLab@device', 'sshpass -p hiddenPass ssh sshLab@198.51.100.4',
    'https://urlName:urlPass@[2001:db8::12]:443/a',
    'curl -u cmdUser:cmdPwd https://[::1]/', 'fe80::ab%en0 ::ffff:192.0.2.5',
    '2001:0db8:0000:0000:0000:ff00:0042:8329', '重复 cnLab 与 firstPwd',
    'IPv6:2001:db8::a', '用户名：\ncnLab', 'user unixLab password pLab',
    'curl -s -u cmdUser:cmdPwd https://test', 'hostPassword=firstPwd',
  ].join('\n')
  const release = await publish({...input, title:'账号：titleUser，地址 203.0.113.13', body:raw+'\n'+keep})
  const doc = await reader.content(release.digest,true)
  assert.ok(doc.body.endsWith(keep))
  assert.doesNotMatch(doc.title+doc.body,/cnLab|pLab|unixLab|word with space|firstPwd|jsonPwd|jsonUser|sshLab|hiddenPass|urlName|urlPass|cmdUser|cmdPwd|titleUser|198\.51|203\.0|::1|fe80|ff00|::ffff|2001:|192\.0/)
  assert.match(doc.body,/ssh -p 22 \[已隐去\]@device/)
})

test('unshareable scope is blocked before any team write, and rehashed legacy proposals are checked on publication', async t => {
  const {owner,author,source,propose} = await setup(t)
  for (const patch of [{topic:'username=leakSite'},{model:'fe80::1234'},{version:'192.0.2.1'}, {body:'token=leakSite'}, {body:'password=\'missing quote leakSite'}]) {
    const draft = await author.save({...input,...patch})
    await assert.rejects(author.submit({draftId:draft.id,etag:draft.etag}), error => {
      assert.match(error.message,/范围|脱敏/)
      assert.doesNotMatch(error.message,/leakSite|fe80|192\.0/)
      return true
    })
  }
  assert.deepEqual(await readdir(source),[])
  assert.deepEqual((await author.overview()).contributions,[])
  const ticket = await propose(input)
  const file = path.join(source,'inbox',ticket.proposalId+'.json')
  const {etag,...proposal} = JSON.parse(await readFile(file,'utf8'))
  proposal.body = '旧版提案，密码=leakSite'
  proposal.etag = createHash('sha256').update(JSON.stringify(proposal)).digest('hex')
  await writeFile(file,JSON.stringify(proposal))
  await assert.rejects(owner.review({...ticket,etag:proposal.etag}), /脱敏/)
  assert.deepEqual(await readdir(source),['inbox'])
})

test('one native selection produces independent drafts without promoting a failed workflow',async t=>{
  const engine=await loadPangeaVerify()
  if(!engine?.mod?.learnPrecision)return t.skip('precision engine required')
  const {root,author}=await setup(t)
  const project=path.join(root,'batch')
  await mkdir(path.join(project,'selected'),{recursive:true})
  const topo=path.join(root,'lab.json')
  await writeFile(topo,JSON.stringify({deployment:'分布式',node:'hostA'}))
  await writeFile(path.join(project,'relay.py'),'def invoke(device, payload):\n    raise ValueError("no live IO")\n')
  await writeFile(path.join(project,'selected/check.py'),[
    'from relay import invoke','def status(topo,request):',
    '    raw=invoke(topo["node"], "meter inspect")',
    '    assert raw.strip()=="OPEN"','    return {"status":raw.strip()}'].join('\n'))
  const ticket=randomUUID()
  await mkdir(path.join(author.profile,'tickets'),{recursive:true})
  await writeFile(path.join(author.profile,'tickets',ticket+'.json'),JSON.stringify({
    project,scripts:'selected',topo,trustedComparison:true,expires:Date.now()+90000}))
  const request={ticket,title:'更改采集频率',topic:'采集表',articleId:randomUUID(),capabilities:[{title:'查看状态'}]}
  const signal=new AbortController().signal
  await assert.rejects(author.precision({...request,capabilities:[{title:request.title}]},signal),/不同/)
  let refused=false
  const outcome=await author.precision(request,signal,async({prompt,session})=>{
    if(!session)refused=prompt.includes('更改采集频率')
    return ({
    tools:['relay.py','selected/check.py'].map(file=>({tool:'read',file,status:'completed'})),
    session:prompt.startsWith('Independent')?'review':'author',
    answer:JSON.stringify(prompt.startsWith('Independent')?{
      entry:'selected.check.status',terminal:'relay.invoke',selectors:[],risks:[],sample:{request:{},replies:['OPEN']},
    }:refused?{action:'blocked',reason:'No evidence'}:{
      action:'submit',entry:'selected.check.status',boundary:{module:'relay',path:'invoke',target:['device'],command:['payload']},
      guide:'在所选采集表上核对可用状态。',steps:[['send','raw','topo.node','meter inspect'],['check',['eq',['strip','$raw'],'OPEN']]],
      outputs:{status:['strip','$raw']},samples:['OPEN','OPEN','CLOSED'].map((x,i)=>({id:'m'+i,request:{id:i},replies:[x]}))
    })
  })})
  assert.equal(outcome.complete,false)
  assert.equal(outcome.executable,false)
  assert.deepEqual(outcome.items.map(i=>i.executable),[false,true])
  assert.ok(!outcome.items[0].id&&outcome.items[1].id)
  await assert.rejects(author.precision(request,signal))
})


test('concurrent retries after a lost receipt reuse one identity across restarts', async t => {
  const { author, owner, source } = await setup(t)
  const { id: draftId, etag } = await author.save(input)
  const again = () => new TeamKnowledge({ home: author.profile, source, role:'contributor' }).submit({draftId, etag})
  const ids = await Promise.all(Array.from({length:8},again))
  assert.equal(new Set(ids).size,1)
  const [pending] = (await owner.overview()).proposals
  assert.deepEqual(await readdir(path.join(source,'inbox')), [pending.id+'.json'])
  assert.equal(pending.draftId, undefined)
  const receipt = path.join(author.home,'contributions',pending.id+'.json')
  await rm(receipt)
  assert.equal(await again(),pending.id)
  assert.equal((await author.overview()).contributions[0].draftId,draftId)
  await owner.review({proposalId:pending.id,etag:pending.etag,decision:'publish'})
  await rm(receipt)
  assert.equal(await again(),pending.id)
  assert.equal((await author.overview()).contributions[0].status,'published')
  assert.equal((await owner.overview()).proposals.length,0)
})

test('an acknowledged missing item or a changed proposal cannot be overwritten on retry', async t => {
  const { author, source } = await setup(t)
  const { id: draftId, etag } = await author.save(input)
  const id = await author.submit({draftId,etag})
  const file = path.join(source,'inbox',id+'.json')
  const payload = JSON.parse(await readFile(file))
  await writeFile(file,JSON.stringify({...payload,title:'变更'}))
  await assert.rejects(author.submit({draftId,etag}),/不一致/)
  assert.equal(JSON.parse(await readFile(file)).title,'变更')
  await rm(file)
  await assert.rejects(author.submit({draftId,etag}),/缺失已确认/)
})

test('one damaged inbox entry leaves healthy reviews available to other maintainers', async t => {
  const { propose, owner, source } = await setup(t)
  const damaged = await propose(input)
  const good = await propose({...input,topic:'存储'})
  const file = path.join(source,'inbox',damaged.proposalId+'.json')
  await writeFile(file,JSON.stringify({...JSON.parse(await readFile(file)),body:'变化'}))
  const state = await owner.overview()
  assert.equal(state.partialWarning,true)
  assert.match(state.warning,/已隔离/)
  assert.deepEqual(state.proposals.map(p=>p.id),[good.proposalId])
  await assert.rejects(owner.review(damaged),/提案已处理或内容发生变化/)
  assert.equal((await owner.review(good)).revision,1)
})

test('parallel reviews serialize unrelated releases and preserve conflicting edits for manual resolution',async t=>{
  const {propose,owner,source,root}=await setup(t)
  const proposals=await Promise.all(['一','二','三','一','一'].map(topic=>propose({...input,topic})))
  const result=await Promise.allSettled(proposals.map((p,i)=>new TeamKnowledge({
    home:path.join(root,'owner'+i),source,role:'maintainer'}).review(p)))
  const failures=result.filter(r=>r.status==='rejected')
  assert.equal(failures.length,2)
  for(const {reason} of failures)assert.match(reason.message,/已有新版本/)
  const state=await owner.overview()
  assert.equal(state.proposals.length,2)
  assert.deepEqual(state.releases.map(r=>r.topic).sort(),['一','二','三'].sort())
})

test('return feedback follows the originating draft offline and is screened at publication',async t=>{
  const {author,owner,source}=await setup(t)
  const {id:draftId,etag}=await author.save(input)
  const proposalId=await author.submit({draftId,etag})
  const [item]=(await owner.overview()).proposals
  await owner.review({proposalId,etag:item.etag,decision:'reject',reason:'请补充 192.0.2.10 上的异常恢复步骤'})
  assert.doesNotMatch(await readFile(path.join(source,'inbox',proposalId+'.json'),'utf8'),/192\.0\.2\.10/)
  await assert.rejects(author.submit({draftId,etag}),/已被退回/)
  const [row]=(await author.overview()).contributions
  assert.equal(row.draftId,draftId)
  assert.equal(row.status,'rejected')
  assert.match(row.reason,/异常恢复/)
  assert.doesNotMatch(row.reason,/192\.0\.2\.10/)
  await rename(source,source+'-down')
  assert.deepEqual((await author.overview(false)).contributions,[row])
})


test('migration is not permission to pass guide commands to a live worker (including cached legacy metadata)',async t=>{
  const {root}=await setup(t)
  for(const [doc,reason] of [
    [{operation_access:'replay-only'},/限隔离复演/],
    [{quality:{migration:{access:'replay-only'}}},/限隔离复演/],
    [{operation_access:'host-required'},/专用宿主/],
    [{operation:{format:'pangea.precise\/4'}},/专用宿主/],
  ]){
    const teamDocument={...input,body:'NEVER_PASS_THIS_COMMAND',digest:'d'.repeat(64),revision:1,...doc}
    await assert.rejects(buildLiveSkillContext({dataRoot:root,targets,teamDocument}),reason)
    await assert.rejects(pinTeamKnowledge({bind:async()=>teamDocument},root,targets,{}),reason)
  }
})


test('new initialization paths and variable lists survive review without becoming host authority',
  {skip:process.platform!=='darwin'}, async t=>{
  const pv=await loadPangeaVerify()
  if(!pv?.mod?.learnPrecision)return t.skip('Needs local pangea-verify')
  const {root,author,owner,source,reader}=await setup(t)
  const project=path.join(root,'build')
  const topo=path.join(root,'round.json')
  const file='piece.py'
  await mkdir(project)
  await writeFile(topo,JSON.stringify({deployment:'集中式',node:'bench'}))
  await writeFile(path.join(project,file),[
    'import subprocess, pathlib','class Board:','    def __init__(self):',
    '        self.path = pathlib.Path("index-ready")','        self.path.touch()',
    '    def join(self, items):','        assert self.path.stat().st_size == 0',
    '        proc = subprocess.run(["combine",*items], text=True, capture_output=True, check=True)',
    '        return proc.stdout.strip()',
  ].join('\n'))
  const entry='piece.Board.join'
  const boundary={entryModule:'piece',process:true,workspace:'private',target:['$topo','node'],
    invoke:{args:[{$path:['$request','items']}]}}
  const sample=(id,items,reply)=>({id,request:{items},replies:[reply]})
  const fail={exit_code:5,stderr:'not ready',stdout:''}
  const answer={action:'submit',entry,boundary,channel:'transcript',guide:'合并指定的分片，去除结果首尾空白。',
    actions:[{name:'join',effect:'query',target:'topo.node',argv:['combine','{request.items}'],
      params:{'request.items':{type:'spread'}},record:{cwd:'.',stdin:'inherit',stdout:'pipe',stderr:'pipe'},
      max:1,after:['start'],finish:true}],
    flow:'def run(topo,request,act):\n    return {"value":act("join").strip()}',
    samples:[sample('short',['alice'],'one'),sample('multi',['一 二','二 三'],'two'),sample('fault',['unavailable'],fail)]}
  const reason='The original reads the requested fragments once and raises on a failed checked process.'
  const review={entry,terminal:'subprocess.Popen',boundary,sample:sample('other',['c','b','c'],' independent '),
    challenges:[{...sample('refused',['broken'],fail),reason:'A checked failure must reach the native exception path.'}],
    effectEvidence:reason,effects:['query'],risks:[],selectors:[],safety:{fixedEffects:true,completeEffects:false,
      file,excerpt:'["combine",*items]',reason}}
  const ticket=randomUUID()
  await mkdir(path.join(author.profile,'tickets'),{recursive:true})
  await writeFile(path.join(author.profile,'tickets',ticket+'.json'),JSON.stringify({
    project,scripts:'.',topo,trustedComparison:true,expires:Date.now()+60000}))
  const got=await author.precision({...input,ticket},new AbortController().signal,async({prompt,session})=>{
    const judge=session==='independent'||prompt.startsWith('Independent')
    return {protocol:'external/1',session:judge?'independent':'author',
      tools:[{tool:'read',file,status:'completed'}],answer:JSON.stringify(judge?review:answer)}
  })
  assert.equal(got.executable,true,JSON.stringify(got.quality))
  assert.deepEqual(await readdir(project),[file])
  const draft=(await author.overview()).drafts.find(d=>d.id===got.id)
  await author.submit({draftId:draft.id,etag:draft.etag})
  const [proposal]=(await owner.overview()).proposals
  const inbox=path.join(source,'inbox',proposal.id+'.json')
  const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
  for(const name of ['动态参数差分','初始化路径差分']){
    const {etag,...bad}=structuredClone(proposal)
    assert(bad.quality.checks.some(c=>c.name===name&&c.total>0))
    bad.quality.checks=bad.quality.checks.filter(c=>c.name!==name)
    bad.quality_digest=hash({scope:hash(['xnet','c1','6.2','集中式']),quality:bad.quality})
    bad.etag=hash(bad)
    await writeFile(inbox,JSON.stringify(bad))
    await assert.rejects(owner.review({proposalId:bad.id,etag:bad.etag,decision:'publish'}),/缺少独立能力证据/)
  }
  await writeFile(inbox,JSON.stringify(proposal))
  const item=await owner.review({proposalId:proposal.id,etag:proposal.etag,decision:'publish'})
  await rm(project,{recursive:true,force:true})
  const form=await reader.act({action:'rehearsal-fields',digest:item.digest})
  assert.equal(form.recordOnly,true)
  assert.deepEqual(form.workspace,[{path:'index-ready',kind:'file',after:0}])
  assert.doesNotMatch(JSON.stringify(form),/piece\.py|alice|independent/)
  const trial={action:'rehearse',digest:item.digest,topo:{deployment:'集中式',node:'new'},
    request:{items:['砂 石','瓦','瓦']}}
  const first=await reader.act(trial)
  assert.deepEqual(first.workspace,form.workspace)
  assert.deepEqual(first.pending.process.argv,['combine',...trial.request.items])
  const result=await reader.act({...trial,answers:[{token:first.pending.token,reply:'  六 \n'}]})
  assert.deepEqual(result.result,{value:'六'})
  assert.equal((await reader.act({...trial,request:{items:['--option']}})).status,'failed')
  await assert.rejects(reader.bind('Xnet',{...env,deployment:'集中式'}),/复演|真机/)
})

test('precision preflight leaves the ticket intact on missing OpenCode or invalid config and consumes it before the first turn', async t => {
  const {installDesktopUserProfile} = await import('../src/desktop-user.js')
  const {root,author} = await setup(t)
  const ticket = randomUUID()
  const project = path.join(root,'project')
  const topo = path.join(root,'site.json')
  await mkdir(project)
  await writeFile(path.join(project,'test.py'), 'raise AssertionError("reading only")\n')
  await writeFile(topo,JSON.stringify({deployment:'分布式'}))
  const file = path.join(author.profile,'tickets',ticket+'.json')
  await mkdir(path.dirname(file),{recursive:true})
  await writeFile(file,JSON.stringify({project,scripts:'.',topo,trustedComparison:false,expires:Date.now()+60000}))
  const signal = new AbortController().signal
  const request = {...input,ticket,trustedComparison:true}
  let installed = false
  t.after(installDesktopUserProfile({USERPROFILE:root},async () => {
    if (!installed) throw Error('未找到可用的 OpenCode')
    return {env:{OPENCODE_CONFIG:path.join(root,'missing')},launch:()=>({program:process.execPath})}
  }))
  await assert.rejects(author.precision(request,signal),e=>e.retrySelection && /未找到.*OpenCode/.test(e.message))
  installed = true
  await assert.rejects(author.precision(request,signal),e=>e.retrySelection && /OpenCode.*配置/.test(e.message))
  assert.equal(JSON.parse(await readFile(file,'utf8')).trustedComparison,false)
  let entered = false
  await assert.rejects(author.precision(request,signal,async ({prompt})=>{
    entered = true
    assert.match(prompt, /"canProbe":false/)
    await assert.rejects(readFile(file), {code:'ENOENT'})
    throw Error('fixture-stop')
  }), /fixture-stop/)
  assert.equal(entered,true)
  await assert.rejects(author.precision(request,signal),/已使用/)
})

test('external OpenCode flow creates only a reading draft without executing the source or requiring a Python replay worker', async t => {
  const {root,author} = await setup(t)
  const ticket = randomUUID()
  const project = path.join(root,'automation')
  const topo = path.join(root,'elsewhere.json')
  const marker = path.join(root,'unauthorized-execution')
  await mkdir(project)
  await writeFile(topo,JSON.stringify({deployment:'集中式',host:'local'}))
  const file = 'report.py'
  await writeFile(path.join(project,file),[
    'import subprocess, pathlib',
    'pathlib.Path('+JSON.stringify(marker)+').touch()',
    'def status():',
    '    return subprocess.check_output(["meter", "show"], text=True).strip()',
  ].join('\n'))
  await mkdir(path.join(author.profile,'tickets'),{recursive:true})
  await writeFile(path.join(author.profile,'tickets',ticket+'.json'),JSON.stringify({
    project,scripts:'.',topo,trustedComparison:false,expires:Date.now()+60000,
  }))
  const request = {...input,ticket,trustedComparison:true}
  const proposal = {action:'submit',entry:'report.status',boundary:{process:true,target:['$topo','host'],invoke:{args:[]}},
    guide:'查询设备上报的状态并去除多余空白。',
    actions:[{name:'readStatus',target:'topo.host',effect:'query',argv:['meter','show'],max:1,after:['start'],finish:true}],
    flow:'def run(topo,request,act):\n    return {"value":act("readStatus").strip()}'}
  const signal = new AbortController().signal
  const draft = await author.precision(request,signal,async ({prompt})=>{
    assert.match(prompt,/"canProbe":false/)
    return {protocol:'external/1',session:'ses_reader',tools:[{tool:'read',file,status:'completed'}],answer:JSON.stringify(proposal)}
  })
  assert.equal(draft.compared,0)
  assert.equal(draft.quality.approved,false)
  assert.equal(draft.executable,false)
  assert.equal(draft.quality.summary,'仅供阅读')
  await assert.rejects(readFile(marker), {code:'ENOENT'})
  await assert.rejects(author.precision(request,signal),/已使用/)
})
