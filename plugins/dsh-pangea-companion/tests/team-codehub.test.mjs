import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {hash} from 'node:crypto'
import {mkdtemp, mkdir, readFile, rm, rename, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {knowledgeHubFromEnv} from '../src/team-knowledge.js'
import {publicationGuard,privateInputs} from '../src/knowledge-privacy.js'
import {installProjectGitProfile} from '../src/repositories/project-git.js'
import {bindTeamGuide} from '../src/live-team-guide.js'
import {buildLiveSkillContext} from '../src/live-skill-context.js'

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

test('attachment checks still reject credentials including unlabelled values from the source or draft',()=>{
  const inputs=privateInputs()
  inputs.add('password=sourcePass')
  const guard=publicationGuard(inputs.snapshot(),{title:'账号：qa_demo',body:'密码：manualPass'})
  assert.throws(()=>guard.checkAttachment({username:'qa_demo'},'操作'),/凭据/)
  for(const command of ['ssh qa_demo@lab.example','password=samplePw','口令=samplePw','--password samplePw',
    'sshpass -p samplePw ssh qa_demo@lab.example','ssh qa_demo:samplePw@lab.example',
    'curl -u qa_demo:samplePw https://lab.example','user qa_demo password samplePw',
    '令牌：samplePw','ssh://qa_demo:samplePw@lab.example','token=samplePw',
    '-----BEGIN PRIVATE KEY-----','192.0.2.45','2001:db8::1','read sourcePass','show manualPass']){
    assert.throws(()=>guard.checkAttachment({command},'操作'),/不能改写已核对的附件/)
  }
})

test('CodeHub submits only the selected lesson and preserves repeated values verbatim',async t=>{
  const {open,git,connect}=await setup(t)
  const hub=open('author')
  await connect(hub)
  const body='ssh qa_demo@lab.example\n输入 sourcePass\n'
  const draft=await hub.learn({...value,provider_id:'test',agent_model:'test',source:'username=qa_demo\npassword=sourcePass\nprivateMaterial'},
    ({scratchDirectory})=>writeFile(join(scratchDirectory,'draft.md'),body),
    new AbortController().signal)
  const id=await hub.submit({draftId:draft.id,etag:draft.etag})
  const patch=git('show','pangea/knowledge/'+id)
  assert.match(patch,/qa_demo/)
  assert.match(patch,/输入 sourcePass/)
  assert.doesNotMatch(patch,/privateMaterial|privateInputs|password=sourcePass/)
})

test('sensitive-looking Markdown does not block a batch, change the guide, or defeat cache checks',async t=>{
  const {open,save,commit,connect,sync}=await setup(t)
  const hub=open('reader'),file='feature/NOF/login.md'
  const original='# 账号：qa_demo\nssh -p 22 qa_demo@lab.example'
  await save(file,original)
  commit()
  await connect(hub)
  const first=await hub.bind('NOF')
  const title='密码：privateDemo 192.0.2.45'
  const body=['','# '+title,'    ssh qa_demo@192.0.2.45','凭据：example','密码=privateDemo',
    'ssh://qa_demo:samplePw@lab.example/repo.git','token=privateDemo','Authorization: Bearer example',
    'IP 2001:db8::1','1.2.3.4','C:\\Users\\demo','/home/test','password="open quote  ',''].join('\r\n')
  await save(file,body)
  await save('tools/NAS/other.md','同批普通指南')
  const tip=commit()
  assert.equal((await sync(hub)).changed,2)
  assert.equal((await hub.act({action:'codehub-settings'})).commit,tip)
  assert.equal((await hub.bind('NAS')).body,'同批普通指南')
  const latest=await hub.bind('NOF')
  assert.equal(latest.title,title)
  assert.equal(latest.body,body)
  assert.equal(latest.parent,first.digest)
  assert.equal((await hub.content(first.digest)).body,original)
  const local=join(hub.home,'objects',latest.digest+'.json')
  await writeFile(local,JSON.stringify({body:body.trim()}))
  assert.equal((await hub.content(latest.digest)).body,body)
  await rm(local)
  assert.equal((await hub.content(latest.digest)).body,body)
  const fresh=open('fresh')
  await connect(fresh)
  assert.equal((await fresh.bind('NOF')).digest,latest.digest)
  assert.equal((await fresh.bind('NOF')).body,body)
})

test('四段固件版本号和含 token 的诊断说明从 CodeHub 同批同步到任务提示保持原文',async t=>{
  const {open,save,commit,connect,root}=await setup(t)
  const hub=open('reader'), domain='NVMe/TCP', firmware_version='6.1.8.100'
  const body='    检查 token 计数器，异常码 17\r\n适用版本 6.1.8.100\r\n'
  await save('feature/nvme/inspect.md',body)
  await save('feature/nvme/inspect.json',{topic:domain,title:'检查计数器',version:firmware_version})
  await save('feature/NAS/query.md','同一批的其他文章')
  commit()
  await connect(hub)
  assert.equal((await hub.bind('NAS')).body,'同一批的其他文章')
  const args={dataRoot:root,targets:[{target_key:'case',domain,title:'检查计数器'}],environment:{firmware_version}}
  const teamGuide=await bindTeamGuide(()=>hub,args)
  assert.equal(teamGuide?.body,body)
  const result=await buildLiveSkillContext({...args,teamGuide})
  const page=result.targets[0].sources.find(p=>p.kind==='团队知识')
  assert.equal(page.text,body)
  assert.equal(page.sha256,hash('sha256',body))
  assert.ok(result.prompt.includes(body))
  assert.equal(await bindTeamGuide(()=>hub,{...args,environment:{firmware_version:'6.1.8.101'}}),undefined)
})

test('replaying an older retirement still matches a Markdown file with a final newline',async t=>{
  const {open,save,commit,connect,sync}=await setup(t)
  const hub=open('old')
  await save('feature/NOF/login.md','    示例\n')
  commit()
  await connect(hub)
  const guide=await hub.bind('NOF')
  const {topic,title,model,version,revision,published,parent,proposal,category,articleId}=guide
  const legacy=hash('sha256',JSON.stringify({topic,title,model,version,revision,published,parent,proposal,body:'示例',category,articleId}))
  assert.equal(guide.digest,legacy)
  await save('revoked/'+legacy+'.json',{reason:'旧参数停用'})
  commit()
  await sync(hub)
  await assert.rejects(hub.checkBinding(guide.digest),/停用/)
  const fresh=open('fresh')
  await connect(fresh)
  await assert.rejects(fresh.checkBinding(guide.digest),/停用/)
})

test('older trimmed caches recover Markdown from the pinned blob without republishing retired guides',async t=>{
  const {open,save,commit,connect,sync}=await setup(t)
  const previous=open('legacy')
  const body='    ssh demo@lab  \r\n'
  await save('feature/NOF/login.md',body)
  commit()
  await connect(previous)
  const {home}=previous
  const {digest,articleId}=await previous.bind('NOF')
  previous.disconnect()
  // Recreate the old on-disk cache. Its two independent hashes both used
  // the trimmed body. Preserve the branch, stored commit and document ID.
  const stored={body:body.trim()}
  const meta={topic:'NOF',title:'login',model:'',version:'',category:'特性知识',articleId}
  const object=join(home,'objects',digest+'.json')
  await writeFile(object,JSON.stringify(stored))
  for(const file of ['catalog.json','index.json']){
    const filename=join(home,file)
    const data=JSON.parse(await readFile(filename,'utf8'))
    const [entry]=(data.index||data).releases
    delete entry.git_verbatim
    entry.git_content=hash('sha256',JSON.stringify([meta,stored]))
    await writeFile(filename,JSON.stringify(data))
  }
  const hub=open('legacy')
  assert.equal((await hub.bind('NOF')).body,body)
  await rm(object)
  assert.equal((await hub.content(digest)).body,body)
  await save('revoked/'+digest+'.json',{reason:'旧参数停用'})
  commit()
  await sync(hub)
  await save('feature/NOF/login.json',{title:'login'})
  commit()
  assert.equal((await sync(hub)).changed,0)
  await assert.rejects(hub.bind('NOF'),/停用/)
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

test('failed API can retry without a second branch and the contribution retains the selected text', async t=>{
  const {open,git,connect}=await setup(t)
  const hub=open('writer')
  await connect(hub,{apiUrl:'http://127.0.0.1:1/api/v4',project:'123'})
  const draft=await hub.save({...value,body:'主机 192.0.2.45，账号=qa_demo，密码=example42'})
  const id=await hub.submit({draftId:draft.id,etag:draft.etag})
  const {mr}= (await hub.overview()).contributions[0]
  assert.equal(mr.state,'error')
  const patch=git('show',mr.sha)
  assert.match(patch,/qa_demo/)
  assert.ok(patch.includes(draft.body))
  assert.doesNotMatch(patch,/privateInputs/)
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

test('a V2 guide retains account names and correct content hashes through import, contribution and merge',async t=>{
  const {open,save,commit,connect,git,sync}=await setup(t)
  const hub=open('editor')
  const original='用户名：qa_demo',body='\n    username=qa_new\nssh qa_new@192.0.2.4\r\n密码=demo token=sample  \r\n',title='账号：qa_new IP 192.0.2.4'
  const row={file:'guides/test.md',id:'test',topic:'NOF',title:'账号：qa_demo',category:'特性知识',body_sha256:hash('sha256',original)}
  await save('manifest.json',[row])
  await save(row.file,original)
  await commit()
  await connect(hub)
  const old=await hub.bind('NOF')
  assert.equal(old.title,row.title)
  assert.equal(old.body,original)
  const draft=await hub.save({...old,base:old.digest,title,body})
  const id=await hub.submit({draftId:draft.id,etag:draft.etag})
  git('merge','--ff-only','pangea/knowledge/'+id)
  const [changed]=JSON.parse(git('show','HEAD:knowledge/manifest.json'))
  assert.equal(changed.body_sha256,hash('sha256',body))
  assert.equal(changed.title,title)
  assert.equal((await sync(hub)).changed,1)
  const latest=await hub.bind('NOF')
  assert.equal(latest.articleId,old.articleId)
  assert.equal(latest.parent,old.digest)
  assert.equal(latest.title,title)
  assert.equal(latest.body,body)
})
