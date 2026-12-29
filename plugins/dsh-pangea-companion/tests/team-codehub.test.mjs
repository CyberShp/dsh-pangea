import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {hash} from 'node:crypto'
import {mkdtemp, mkdir, readFile, rm, rename, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {knowledgeHubFromEnv} from '../src/team-knowledge.js'
import {installProjectGitProfile} from '../src/repositories/project-git.js'
import {bindTeamGuide} from '../src/live-team-guide.js'

const value = {category:'特性知识',topic:'NOF',title:'检查连接',body:'对照连接数。'}
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(),'知识-'))
  const repo = join(root,'知识工程')
  await mkdir(repo)
  const global = join(root,'user.gitconfig')
  await writeFile(global,'[user]\n name = Member\n email = member@example.test\n[core]\n autocrlf = false\n')
  const env = {...process.env,HOME:root,GIT_CONFIG_GLOBAL:global,GIT_CONFIG_NOSYSTEM:'1'}
  const restore = installProjectGitProfile(env)
  const git = (...args)=>execFileSync('git',args,{encoding:'utf8',cwd:repo,env}).trim()
  git('init','-qb','master')
  git('commit','-qm','initial','--allow-empty')
  const save = async (file,content)=>{
    const name = join(repo,'knowledge',file)
    if(content===null)return rm(name)
    await mkdir(dirname(name),{recursive:true})
    await writeFile(name,typeof content==='string'?content:JSON.stringify(content))
  }
  const commit = ()=>{
    git('add','-A')
    git('commit','-qm','team')
    return git('rev-parse','HEAD')
  }
  const hubs = []
  const open = name => {
    const hub=knowledgeHubFromEnv({PANGEA_KNOWLEDGE_HOME:join(root,name)})
    hubs.push(hub)
    return hub
  }
  t.after(async ()=>{
    for (const hub of hubs) hub.disconnect()
    restore()
    await rm(root,{force:true,recursive:true,maxRetries:3})
  })
  const config = {enabled:true,url:repo,webUrl:'https://code.example/team/kb',intervalMinutes:0}
  const connect = (hub,patch={})=>hub.act({action:'codehub-configure',config:{...config,...patch}})
  const sync = hub=>hub.act({action:'codehub-sync'})
  return {open,git,save,commit,root,repo,connect,sync}
}

test('manual MR, two clients, replay-safe submission, revision, fixed task evidence and explicit retirement', async t=>{
  const {open,git,root,connect,sync}=await setup(t)
  const writer=open('writer'),reader=open('reader')
  const original=git('rev-parse','HEAD')
  assert.equal((await connect(writer)).commit,original)
  await connect(reader)
  const propose=async fields=>{
    const draft=await writer.save(fields)
    const action={action:'submit',draftId:draft.id,etag:draft.etag}
    const id=await writer.act(action)
    assert.equal(await writer.act(action),id)
    const record=(await writer.overview()).contributions.find(r=>r.id===id)
    assert.equal(record.mr.state,'manual')
    assert.equal(record.status,'pending')
    assert.ok(record.mr.url.includes('merge_requests/new?'))
    return record.mr.branch
  }
  const first=await propose(value)
  assert.equal(git('rev-parse','HEAD'),original)
  assert.equal(await reader.bind('NOF'),null)
  const merge=branch=>{git('merge','--no-ff','-qm','reviewed',branch); return git('rev-parse','HEAD')}
  const merged=merge(first)
  assert.equal((await sync(reader)).changed,1)
  assert.equal((await sync(reader)).changed,0)
  await sync(writer)
  assert.equal((await writer.overview()).contributions[0].status,'published')
  const task=await bindTeamGuide(()=>reader,{dataRoot:root,targets:[{domain:'NOF',title:'检查连接'}],environment:{}})
  assert.equal(task.bindings[0].git_commit,merged)
  const row=await reader.bind('NOF')
  const stale=await writer.save({...value,articleId:row.articleId,base:row.digest,body:'冲突内容'})
  const second=await propose({...value,articleId:row.articleId,base:row.digest,body:'对照新基线。'})
  merge(second)
  await assert.rejects(writer.submit({draftId:stale.id,etag:stale.etag}),/条目已更新/)
  await task.check()
  assert.equal(task.body,value.body)
  const current=await reader.bind('NOF')
  assert.equal(current.revision,2)
  const id=await writer.revoke({digest:row.digest,reason:'旧版参数不适用'})
  await task.check()
  merge('pangea/knowledge/'+id)
  await assert.rejects(task.check(),/停用/)
  const fresh=open('fresh')
  await connect(fresh)
  assert.deepEqual((await fresh.overview()).releases,(await reader.overview()).releases)
  assert.equal((await fresh.bind('NOF')).digest,current.digest)
  assert.equal((await fresh.overview()).revoked[0].digest,row.digest)
})

test('V2 manifest, independent Markdown, corrupt tip recovery, move, delete and offline use',async t=>{
  const {open,save,commit,repo,connect,sync}=await setup(t)
  const hub=open('hub')
  const file='guides/read.md'
  const row={id:'read',file,title:'查看基线',topic:'Xnet',category:'硬件与组网',body_sha256:hash('sha256','检查端口状态')}
  await save('manifest.json',[row])
  await save(file,'检查端口状态')
  await save('feature/NOF/check.md','# 路径检查\n两端都需确认')
  await save('../04-export/unused.md','草稿不得出现在目录')
  const head=commit()
  assert.equal((await connect(hub)).changed,2)
  assert.equal((await hub.overview()).releases.length,2)
  const pinned=await hub.bind('NOF')
  const body='检查端口速率'
  await save(file,body)
  commit()
  await assert.rejects(sync(hub),/摘要/)
  assert.equal((await hub.act({action:'codehub-settings'})).commit,head)
  assert.equal((await hub.content(pinned.digest)).title,'路径检查')
  await save('manifest.json',[{...row,body_sha256:hash('sha256',body)}])
  commit()
  assert.equal((await sync(hub)).changed,1)
  assert.equal((await hub.bind('Xnet')).revision,2)
  assert.equal((await hub.bind('Xnet')).body,body)
  await save('feature/NOF/check.md',null)
  commit()
  await assert.rejects(hub.checkBinding(pinned.digest),/停用/)
  const other=open('other')
  await connect(other)
  assert.equal((await other.bind('Xnet')).revision,2)
  const latest=await hub.bind('Xnet')
  assert.equal((await other.bind('Xnet')).digest,latest.digest)
  await rename(repo,repo+'-offline')
  await assert.rejects(sync(hub),/同步失败/)
  assert.equal((await hub.content(latest.digest)).body,body)
  await assert.rejects(hub.bind('Xnet'),/同步失败/)
  await assert.rejects(hub.checkBinding(latest.digest),/同步失败/)
})

test('settings survive restart, restore old workspace, avoid bad source switches and honor the auto-sync interval',async t=>{
  const {open,save,commit,root,connect}=await setup(t)
  const hub=open('member')
  const personal=await hub.save(value)
  await connect(hub,{intervalMinutes:1,token:'not-for-disk'})
  const oldHome=hub.home
  assert.doesNotMatch(await readFile(join(root,'member','codehub.json'),'utf8'),/not-for-disk/)
  await assert.rejects(connect(hub,{branch:'wrong'}),/同步失败/)
  await assert.rejects(connect(hub,{directory:'../work'}))
  await assert.rejects(connect(hub,{url:'https://user:secret@server/repo.git'}))
  assert.equal(hub.home,oldHome)
  await save('tools/NOF/flow.md','连接状态')
  const head=commit()
  assert.equal((await hub.overview()).releases.length,0)
  hub.disconnect()
  const next=open('member')
  for(let i=0;i<200 && (await next.overview(false)).releases.length===0;i++)await sleep(20)
  assert.equal((await next.overview(false)).releases[0].git_commit,head)
  assert.equal(next.home,oldHome)
  await next.act({action:'codehub-configure',config:{enabled:false}})
  assert.equal(next.local,true)
  assert.equal((await next.overview()).drafts[0].id,personal.id)
  assert.equal(open('member').local,true)
})

test('failed API can retry without a second branch, original source is never submitted to the repository', async t=>{
  const {open,git,connect}=await setup(t)
  const hub=open('writer')
  await connect(hub,{apiUrl:'http://127.0.0.1:1/api/v4',project:'123'})
  const draft=await hub.save({...value,body:'主机 192.0.2.45，密码=example42'})
  const id=await hub.submit({draftId:draft.id,etag:draft.etag})
  const {mr}= (await hub.overview()).contributions[0]
  assert.equal(mr.state,'error')
  assert.doesNotMatch(git('show',mr.sha),/192\.0\.2\.45|example42|privateInputs/)
  assert.equal((await hub.act({action:'codehub-retry',id})).branch,mr.branch)
  assert.equal(git('branch','--list','pangea/knowledge/*').split('\n').length,1)
  await assert.rejects(hub.review({decision:'publish'}),/CodeHub/)
  assert.equal((await hub.overview()).releases.length,0)
})

test('periodic sync applies only edited files, repairs an evicted body, and exposes the source commit for the task',async t=>{
  const {open,save,commit,connect,root}=await setup(t)
  const hub=open('periodic')
  await save('feature/NOF/flow.md','观察连接')
  await save('hardware/switch/port.md','确认端口')
  const first=commit()
  await connect(hub,{intervalMinutes:1,directory:'knowledge/'})
  const source=hub.codehub
  const readMany=source.git.readMany
  const batches=[]
  source.git.readMany=(oid,files)=>{batches.push([...files]); return readMany(oid,files)}
  const before=await hub.overview(false)
  await save('hardware/switch/port.md','确认端口状态')
  const next=commit()
  t.mock.timers.enable({apis:['Date','setInterval'],now:Date.now()})
  // Replace the wall-clock timer with the same timer on the test clock.
  const another=open('timer')
  await connect(another,{intervalMinutes:1})
  const stored=another.codehub.git.readMany
  another.codehub.git.readMany=(oid,files)=>{batches.push([...files]);return stored(oid,files)}
  await save('hardware/switch/port.md','确认端口速率')
  const tip=commit()
  t.mock.timers.tick(65000)
  for(let i=0;i<150 && (await another.overview(false)).releases.length<4;i++)await sleep(20)
  assert.equal((await another.overview(false)).releases.length,4)
  assert.deepEqual(batches,[['hardware/switch/port.md']])
  const guide=before.releases.find(r=>r.topic==='NOF')
  await rm(join(hub.home,'objects',guide.digest+'.json'))
  assert.equal((await hub.content(guide.digest)).body,'观察连接')
  assert.equal(await bindTeamGuide(()=>hub,{dataRoot:root,targets:[{domain:'NOF'}],environment:{}}),undefined)
  const task=await bindTeamGuide(()=>hub,{dataRoot:root,targets:[{domain:'NOF',title:guide.title}],environment:{}})
  assert.equal(task.bindings[0].git_commit,first)
  assert.equal(task.bindings[0].git_source_commit,tip)
  const rows=(await hub.overview(false)).releases
  assert.equal(rows[2].git_commit,next)
  assert.equal(rows[3].git_commit,tip)
  another.disconnect()
  t.mock.timers.reset()
})

test('a V2 guide can be revised through a contribution, preserving the rest of the manifest and its content hashes',async t=>{
  const {open,save,commit,connect,git,sync}=await setup(t)
  const hub=open('editor')
  const row={file:'guides/test.md',id:'test',topic:'NOF',title:'原指南',category:'特性知识',body_sha256:hash('sha256','旧版')}
  await save('manifest.json',[row])
  await save(row.file,'旧版')
  await commit()
  await connect(hub)
  const old=await hub.bind('NOF')
  const draft=await hub.save({...old,base:old.digest,body:'新版'})
  const id=await hub.submit({draftId:draft.id,etag:draft.etag})
  git('merge','--ff-only','pangea/knowledge/'+id)
  const [changed]=JSON.parse(git('show','HEAD:knowledge/manifest.json'))
  assert.equal(changed.body_sha256,hash('sha256','新版'))
  assert.equal((await sync(hub)).changed,1)
  const latest=await hub.bind('NOF')
  assert.equal(latest.articleId,old.articleId)
  assert.equal(latest.parent,old.digest)
  assert.equal(latest.body,'新版')
})
