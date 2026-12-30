import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {knowledgeHubFromEnv} from '../src/team-knowledge.js'
import {initializeTeam,inspectTeam,prepareConnections} from '../src/knowledge-administration.js'
import {startKnowledgeService} from '../src/knowledge-service.js'
import {teamConnection} from '../src/knowledge-connection.js'
import {hasTLS,certificateLab} from './fixtures/knowledge-tls.mjs'

const fixture=async (t,separateReview=false)=>{
  const root=await mkdtemp(join(tmpdir(),'team-api-'))
  const source=join(root,'library')
  const sessions=[]
  let server
  t.after(async()=>{
    for(const conn of sessions)conn.close?conn.close():conn.disconnect()
    await server?.close()
    await rm(root,{recursive:true,force:true})
  })
  await mkdir(source)
  const {id}=await initializeTeam(source,'试用团队')
  const lab=await certificateLab(join(root,'keys'),source,id,['maintainer','contributor','reader','contributor',...(separateReview?['maintainer']:[])])
  if(separateReview)await lab.save('service.json',{...lab.service,separateReview:true})
  server=await startKnowledgeService(lab.path('service.json'))
  await lab.configure(server.port)
  const open=(n,extra={})=>{
    const user=knowledgeHubFromEnv({PANGEA_KNOWLEDGE_HOME:join(root,'user'+n),
      PANGEA_TEAM_CONNECTION:lab.path('member'+n+'.json'),...extra})
    sessions.push(user)
    return user
  }
  const conn=(n)=>{
    const c=teamConnection(lab.path('member'+n+'.json'))
    sessions.push(c)
    return c
  }
  return {lab,open,conn,source}
}
const guide={title:'核对记录',topic:'交班',body:'检查上一轮结束时的状态'}
test('service enforces distinct TLS identities, reloads grants, protects receipts and checks every write', {skip:!hasTLS},async t=>{
  const {lab,open,conn,source}=await fixture(t)
  const maintainer=open(0),author=open(1),reader=open(2,{PANGEA_TEAM_KNOWLEDGE_ROLE:'maintainer'})
  assert.equal(reader.role,'reader')
  const initial=await reader.overview()
  assert.equal(initial.warning,'')
  assert.equal(initial.team.name,'试用团队')
  assert.equal(initial.terminalRequired,true)
  await assert.rejects(conn(2).call('rehearse',{digest:'0'.repeat(64)}),/未启用/)
  const saved=await author.save(guide)
  const submit={draftId:saved.id,etag:saved.etag}
  const first=await author.submit(submit)
  assert.equal(await author.submit(submit),first)
  assert.equal((await readdir(join(source,'inbox'))).length,1)
  const row=(await maintainer.overview()).proposals[0]
  assert.equal(row.summaryOnly,true)
  assert.equal(row.body,undefined)
  const read={id:first,etag:row.etag}
  assert.equal((await maintainer.act({action:'manuscript',folder:'inbox',...read})).body,guide.body)
  await assert.rejects(conn(3).call('receipt',read),/投稿/)
  const denial={proposalId:first,etag:row.etag,decision:'reject',reason:'请补本轮结果'}
  for(const action of ['submit','inbox','review','proposal','revoke','receipt']) {
    await assert.rejects(conn(2).call(action,denial),/权限/)
  }
  await assert.rejects(conn(1).call('review',denial),/权限/)
  await maintainer.review(denial)
  const receipt=(await author.overview()).contributions[0]
  assert.equal(receipt.reason,denial.reason)
  await assert.rejects(author.submit(submit),/退回/)
  const next=await author.save({...saved,title:'账号=demo 192.0.2.35',body:'\r\n    密码=serviceDemo\r\ntoken=sample 2001:db8::4  \r\n'})
  const second=await author.submit({draftId:next.id,etag:next.etag})
  const {etag}=(await maintainer.overview()).proposals[0]
  const item=await maintainer.review({proposalId:second,etag,decision:'publish'})
  const fresh=await reader.sync()
  assert.equal(fresh.sequence,1)
  const received=await reader.content(item.digest,true)
  assert.equal(received.body,next.body)
  assert.equal(received.title,next.title)
  const active=conn(2)
  const {stamp}=await active.call('catalog')
  const status=await active.call('catalog',{summary:true})
  assert.equal(status.stamp,stamp)
  assert.equal(status.index,undefined)
  assert.equal(status.sequence,1)
  assert.equal((await active.call('catalog',{stamp})).index,undefined)
  await lab.save('members.json',lab.members.filter(m=>m.member!=='member2'))
  await assert.rejects(active.call('catalog'),/权限/)
  await assert.rejects(active.call('catalog',{summary:true}),/权限/)
  await assert.rejects(reader.content(item.digest,true),/权限/)
  const stale=await reader.overview()
  assert.match(stale.warning,/仅显示本地缓存/)
  assert.equal((await reader.content(item.digest)).body,next.body)
  await maintainer.revoke({digest:item.digest,reason:'完成验证'})
  await lab.save('members.json',lab.members)
  const changed=await active.call('catalog',{stamp})
  assert.equal(changed.delta,true)
  assert.equal(changed.index.releases.length,0)
  assert.equal(changed.index.revoked[0].digest,item.digest)
  await assert.rejects(reader.content(item.digest,true),/已停用/)
  await assert.rejects(active.call('object',{digest:item.digest}),/已停用/)
  await inspectTeam(source)
  const operations=await readFile(lab.path('state/operations.jsonl'),'utf8')
  assert.equal(operations.trim().split('\n').map(l=>JSON.parse(l)).filter(e=>e.state==='completed').length,5)
  assert.ok(!operations.includes(next.body)&&!operations.includes(denial.reason))
})
test('wrong team, claimed role, ambiguous config and extra private data fail closed', {skip:!hasTLS},async t=>{
  const {open,conn,source,lab}=await fixture(t)
  const client=JSON.parse(await readFile(lab.path('member2.json')))
  for(const patch of [{role:'maintainer'},{teamId:randomUUID()},{member:'member0',role:'maintainer'}]){
    await lab.save('member2.json',{...client,...patch})
    await assert.rejects(conn(2).call('catalog'),/权限/)
  }
  await lab.save('member2.json',{...client,origin:'http://127.0.0.1'})
  assert.throws(()=>conn(2),/HTTPS/)
  for(const user of [open(2),open(1,{PANGEA_TEAM_KNOWLEDGE_DIR:source})]){
    assert.equal(user.local,false)
    assert.equal(user.role,'reader')
    assert.match((await user.overview()).warning,/配置/)
  }
  const bad={id:randomUUID(),submittedBy:'member1',base:'',updated:new Date().toISOString(),status:'pending',...guide}
  await assert.rejects(conn(1).call('submit',{proposal:{...bad,privateInputs:['hidden']}}),/额外字段/)
  await assert.rejects(conn(1).call('submit',{proposal:{...bad,body:'password=not-a-real-secret'}}),/摘要不符/)
  assert.equal((await readdir(join(source,'inbox'))).length,0)
  await writeFile(lab.path('members.json'),'{')
  await assert.rejects(conn(1).call('catalog'),/不可用/)
})


test('provision produces public per-user descriptors without keys and rejects duplicate certificates or private input', {skip:!hasTLS},async t=>{
  const {lab}=await fixture(t)
  const {origin,teamId}=JSON.parse(await readFile(lab.path('member0.json')))
  const members=lab.members.map(({member,role})=>({member,role,cert:member+'.crt'}))
  const prepare=async(entries,name)=>{
    await lab.save('users.json',{origin,teamId,members:entries,offerRehearsal:true})
    return prepareConnections(lab.path('users.json'),lab.path(name))
  }
  const report=await prepare(members,'descriptors')
  assert.deepEqual(report.roles,{maintainer:1,contributor:2,reader:1})
  assert.deepEqual(JSON.parse(await readFile(lab.path('descriptors/members.json'))),lab.members)
  for(const {member,role} of members) {
    const doc=JSON.parse(await readFile(lab.path('descriptors/connection-'+member+'.json')))
    assert.deepEqual(doc,{schema:1,teamId,origin,member,role,ca:'team-ca.pem',cert:'member.pem',key:'member.key',offerRehearsal:true})
  }
  await assert.rejects(prepare(members,'descriptors'),/未占用/)
  await assert.rejects(prepare([...members,{...members[0],member:'other'}],'duplicate'),/重复/)
  await assert.rejects(prepare([{...members[1],cert:'member1.key'}],'private'),/私钥/)
  await assert.rejects(prepare([{...members[1],member:'../invalid'}],'invalid'),/成员编号/)
})

test('separate review uses the authenticated submitter and the stored manuscript on every publish', {skip:!hasTLS},async t=>{
  const {open,conn,source}=await fixture(t,true)
  const author=open(0),reviewer=open(4),reader=open(2)
  const draft=await author.save(guide)
  const proposalId=await author.submit({draftId:draft.id,etag:draft.etag})
  const inbox=await reviewer.overview(true,{compact:true})
  assert.equal(inbox.team.separateReview,true)
  assert.equal(inbox.proposals.length,1)
  const [{etag,submittedBy}]=inbox.proposals
  assert.equal(submittedBy,'member0')
  const input={proposalId,etag,decision:'publish'}
  await assert.rejects(author.review(input),/另一位维护者/)
  await assert.rejects(conn(0).call('review',{...input,submittedBy:'member4'}),/另一位维护者/)
  assert.equal((await reader.sync()).sequence,0)
  assert.equal((await reader.overview()).proposals.length,0)
  const release=await reviewer.review(input)
  assert.equal(release.revision,1)
  const doc=await reader.content(release.digest,true)
  assert.equal(doc.body,guide.body)
  assert(!('submittedBy' in doc))
  assert(!(await readFile(join(source,'catalog.json'),'utf8')).includes('member0'))
  await assert.rejects(author.review(input))
})

test('new process checks the server before using the on-disk directory, including after removal', {skip:!hasTLS},async t=>{
  const {open,lab}=await fixture(t)
  const admin=open(0)
  const draft=await admin.save(guide)
  const proposalId=await admin.submit({draftId:draft.id,etag:draft.etag})
  const {etag}=(await admin.overview()).proposals[0]
  const release=await admin.review({proposalId,etag,decision:'publish'})
  const first=open(2)
  await first.sync()
  first.disconnect()
  assert.equal((await open(2).sync()).sequence,1)
  await lab.save('members.json',lab.members.filter(x=>x.member!=='member2'))
  await assert.rejects(open(2).sync(),e=>e.code==='TEAM_ACCESS_DENIED')
  await admin.revoke({digest:release.digest,reason:'已复查'})
  await lab.save('members.json',lab.members)
  const reopened=open(2)
  await assert.rejects(reopened.checkBinding(release.digest),/已停用/)
  assert.equal((await reopened.sync()).sequence,2)
})

test('receipt batches disclose only positions for this author, never review content or unauthenticated decisions', {skip:!hasTLS},async t=>{
  const {open,conn,source}=await fixture(t)
  const author=open(1),maintainer=open(0)
  const draft=await author.save(guide)
  const id=await author.submit({draftId:draft.id,etag:draft.etag})
  const {etag}=(await maintainer.overview()).proposals[0]
  const own=conn(1),query={items:[{id,etag}]}
  const invalid={changed:[],unknown:[0]}
  await assert.rejects(conn(2).call('receipt',query),/权限/)
  await assert.rejects(own.call('receipt',{items:[]}))
  await assert.rejects(own.call('receipt',{items:Array(65).fill({id,etag})}))
  assert.deepEqual(await own.call('receipt',query),{changed:[],unknown:[]})
  assert.equal((await own.call('receipt',{id,etag})).body,guide.body)
  assert.deepEqual(await conn(3).call('receipt',query),invalid)
  await maintainer.review({proposalId:id,etag,decision:'reject',reason:'检查结束状态'})
  assert.deepEqual(await conn(3).call('receipt',query),invalid)
  assert.deepEqual(await own.call('receipt',{items:[{id,etag:'0'.repeat(64)}]}),invalid)
  assert.deepEqual(await own.call('receipt',query),{changed:[0],unknown:[]})
  const file=join(source,'inbox',id+'.json'),prior=await readFile(file,'utf8')
  await writeFile(file,JSON.stringify({...JSON.parse(prior),body:'内容有变化'}))
  const stale=await author.overview()
  assert(stale.partialWarning)
  assert.equal(stale.contributions[0].unconfirmed,true)
  assert.equal(stale.contributions[0].status,'pending')
  assert.equal(stale.contributions[0].reason,undefined)
  await writeFile(file,prior)
  const fresh=await author.overview()
  assert.equal(fresh.warning,'')
  assert.equal(fresh.contributions[0].reason,'检查结束状态')
  assert.equal(fresh.contributions[0].status,'rejected')
  assert.deepEqual((await author.overview(false)).contributions,fresh.contributions)
})
