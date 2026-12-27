import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,rename,mkdir,readdir,readFile,writeFile,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {TeamKnowledge,knowledgeHubFromEnv} from '../src/team-knowledge.js'
import {initializeTeam,inspectTeam,copyTeam} from '../src/knowledge-administration.js'

async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'library-admin-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const source=join(root,'library')
  await mkdir(source)
  const team=await initializeTeam(source,'操作实验室')
  const home=join(root,'home')
  const open=(role,teamId=team.id,where=source)=>new TeamKnowledge({source:where,home,role,teamId})
  const admin=open('maintainer'), reader=open('reader'), writer=open('contributor')
  const propose=async topic=>{
    const doc=await writer.save({topic,title:'手册',body:'请先确认需求'})
    const id=await writer.submit({draftId:doc.id,etag:doc.etag})
    const {etag}=(await admin.overview()).proposals.find(r=>r.id===id)
    return {proposalId:id,etag}
  }
  return {root,team,home,source,open,reader,writer,admin,propose}
}

test('a pinned library never silently accepts a wrong mount or initializes a missing path',async t=>{
  const {root,team,source,home,open,reader,admin,propose}=await setup(t)
  await assert.rejects(initializeTeam(source,'其他团队'),/空目录/)
  const one=await admin.review({...await propose('甲'),decision:'publish'})
  const first=await reader.overview(true,{})
  assert.equal(first.team.id,team.id)
  await reader.content(one.digest)
  const wrong=open('maintainer',randomUUID())
  assert.notEqual(admin.home,wrong.home)
  await assert.rejects(wrong.sync(),/团队编号/)
  const unpinned=open('maintainer','')
  await assert.rejects(unpinned.sync(),/团队编号/)
  const missing=knowledgeHubFromEnv({PANGEA_KNOWLEDGE_HOME:home,PANGEA_TEAM_KNOWLEDGE_ID:team.id,PANGEA_TEAM_KNOWLEDGE_ROLE:'maintainer'})
  assert.equal(missing.role,'reader')
  assert.equal(missing.local,false)
  await assert.rejects(missing.sync(),/配置共享目录/)
  const pending=await propose('乙')
  await rename(source,join(root,'moved'))
  const notMounted=await reader.overview(true,{cursor:first.cursor,poll:true})
  assert.match(notMounted.warning,/同步失败/)
  await assert.rejects(admin.review({...pending,decision:'publish'}))
  assert(!((await readdir(root)).includes('library')))
  await mkdir(source)
  await initializeTeam(source,'其他团队')
  const state=await reader.overview()
  assert.match(state.warning,/团队编号/)
  assert.equal(state.releases.length,1)
  assert.equal((await reader.content(one.digest)).body,'请先确认需求')
  await assert.rejects(reader.checkBinding(one.digest),/团队编号/)
  await assert.rejects(admin.revoke({digest:one.digest,reason:'核对'}),/团队编号/)
  assert.equal((await inspectTeam(source)).sequence,0)
})

test('administrator snapshot and restore cover active, retired, pending and rejected records without private drafts',async t=>{
  const {root,team,source,admin,propose,open,writer}=await setup(t)
  const old=await admin.review({...await propose('甲'),decision:'publish'})
  await admin.revoke({digest:old.digest,reason:'过期'})
  const active=await admin.review({...await propose('乙'),decision:'publish'})
  const pending=await propose('待审')
  await admin.review({...await propose('退回'),decision:'reject',reason:'请补充'})
  await writer.save({topic:'私人',title:'个人笔记',body:'请勿分享'})
  const backup=join(root,'backup'),restored=join(root,'fresh')
  const receipt=await copyTeam(source,backup)
  assert.deepEqual(receipt,await inspectTeam(source))
  assert.equal(receipt.releases,2)
  assert.equal(receipt.revoked,1)
  assert.equal(receipt.returned,1)
  assert.equal(receipt.pending,1)
  await assert.rejects(copyTeam(backup,restored,'0'.repeat(64)),/不一致/)
  await assert.rejects(copyTeam(source,backup),/尚不存在/)
  await assert.rejects(copyTeam(source,join(source,'invalid')),/团队目录外/)
  assert.deepEqual(await copyTeam(backup,restored,receipt.checksum),receipt)
  assert.deepEqual((await readdir(restored)).sort(),['catalog.json','inbox','objects','team.json'])
  const owner=open('maintainer',team.id,restored)
  const data=await owner.overview()
  assert.equal(data.proposals[0].id,pending.proposalId)
  assert.equal(data.drafts.length,0)
  await assert.rejects(owner.content(old.digest),/已停用/)
  assert.equal((await owner.content(active.digest)).title,'手册')
  const body=join(backup,'objects',old.digest+'.json')
  await writeFile(body,JSON.stringify({body:'改错'}))
  await assert.rejects(copyTeam(backup,join(root,'corrupted'),receipt.checksum),/摘要异常/)
  assert.equal((await readFile(join(restored,'objects',old.digest+'.json'),'utf8')).includes('改错'),false)
})

test('legacy migration is a copy and occupied locks are never stolen or snapshotted',async t=>{
  const {source,root,admin,propose}=await setup(t)
  await admin.review({...await propose('甲'),decision:'publish'})
  await rename(join(source,'team.json'),join(root,'marker'))
  const target=join(root,'v2')
  const report=await copyTeam(source,target,undefined,'迁移库')
  assert.equal(report.releases,1)
  assert.equal((await readdir(source)).includes('team.json'),false)
  const lock=join(target,'publishing.lock')
  await mkdir(lock)
  assert.equal((await inspectTeam(target)).locked,true)
  await assert.rejects(copyTeam(target,join(root,'snapshot')),/写入锁/)
  assert.deepEqual(await readdir(lock),[])
  await rename(lock,join(root,'old-lock'))
  await symlink(target,join(root,'alias'))
  await assert.rejects(inspectTeam(join(root,'alias')),/非链接/)
})
