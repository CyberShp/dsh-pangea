import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { importGuideFolder } from '../src/knowledge-import.js'
import { TeamKnowledge } from '../src/team-knowledge.js'
import { teamKnowledgeHandler } from '../src/index.js'

const body = '# 检查路径\r\n\r\n    逐条核对路径，账号=demo 密码=sample IP 192.0.2.8\r\ntoken=example  \r\n'
const sha = data => createHash('sha256').update(data).digest('hex')
const row = (id,extra={}) => ({
  id,batch:'B01',file:'guides/'+id+'.md',category:'特性知识',topic:'NOF',title:'路径检查 '+id,
  deployment:'集中式',model:'C2',version:'A1',action:'new',articleId:'',base:'',
  ver:sha(id),body_sha256:sha(body),same_scope:'',last_stage:'',...extra,
})
const file = (path,data) => Object.assign(new File([data],path.split('/').at(-1)),{webkitRelativePath:'export/'+path})
const folder = rows => [file('manifest.json',JSON.stringify(rows)),...rows.map(r=>file(r.file,body))]

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'kb-import-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const source = join(root,'share')
  await mkdir(source)
  const open = (role='contributor',home=role) => new TeamKnowledge({source,home:join(root,home),role})
  const actor = open(), reviewer = open('maintainer')
  // Exercise the actual route and structured response in both directions.
  const {handle} = teamKnowledgeHandler({},actor)
  const send = async (action,args) => {
    const req = Object.assign([Buffer.from(JSON.stringify({...args,action}))],{method:'POST',
      headers:{'sec-fetch-site':'same-origin','content-type':'application/json'}})
    const res = {writeHead(code){this.code=code},end(s){this.data=JSON.parse(s)}}
    await handle(req,res)
    if (res.code !== 200) throw Error(res.data.error)
    return res.data.data
  }
  const publish = async draft => {
    const proposalId = await send('submit',{draftId:draft.id,etag:draft.etag})
    const proposal = (await reviewer.overview()).proposals.find(p=>p.id===proposalId)
    return reviewer.review({proposalId,etag:proposal.etag,decision:'publish'})
  }
  return {actor,send,source,open,publish}
}

test('export directory to personal drafts, resume after abort or lost response, manual edits survive', async t => {
  const {actor,send,source,open} = await fixture(t)
  const rows = [row('Inspect'),row('Check'),row('Third')]
  const files = folder(rows)
  const controller = new AbortController()
  const interrupted = await importGuideFolder(files,async (...args)=>{
    const receipt = await send(...args)
    controller.abort()
    return receipt
  },()=>{},controller.signal)
  assert.equal(interrupted.stopped,true)
  assert.equal(interrupted.done,1)
  assert.equal(interrupted.created,1)
  const resumed = await importGuideFolder(files,send,()=>{})
  assert.equal(resumed.created,2)
  assert.equal(resumed.skipped,1)
  const restart = open()
  const drafts = (await restart.overview()).drafts
  assert.equal(drafts.length,3)
  const draft = drafts.find(d=>d.title===rows[0].title)
  for (const k of ['category','topic','title','deployment','model','version']) assert.equal(draft[k],rows[0][k])
  assert.equal(draft.body,body)
  assert.ok(draft.articleId)
  assert.deepEqual(await readdir(source),[])
  assert.equal((await open('reader').overview()).drafts.length,0)
  await restart.save({...draft,body:'请保留人工补充'})
  const repeat = await importGuideFolder(files,send,()=>{})
  assert.equal(repeat.conflict,1)
  assert.equal(repeat.skipped,2)
  assert.equal(repeat.issues[0].draftId,draft.id)
  assert.equal((await restart.overview()).drafts.find(d=>d.id===draft.id).body,'请保留人工补充')
  const simultaneous = await Promise.all([send('import-guide',{row:row('Same'),body}),send('import-guide',{row:row('Same'),body})])
  assert.deepEqual(simultaneous.map(x=>x.status).sort(),['created','skipped'])
  assert.equal(simultaneous[0].articleId,simultaneous[1].articleId)
})

test('目录导入按显示名保留协议专题，条目标识、路径及控制字符仍独立校验', async t => {
  const { actor, send } = await fixture(t)
  const topics = ['NVMe/TCP', '802.1Q', 'RoCE v2', 'iSCSI']
  const rows = topics.map((topic,i) => row('Domain'+i,{topic, version:'6.1.8.100'}))
  const result = await importGuideFolder(folder(rows),send,()=>{})
  assert.equal(result.created,topics.length)
  const drafts = (await actor.overview()).drafts
  assert.deepEqual(drafts.map(d=>d.topic).sort(),topics.sort())
  assert.ok(drafts.every(d => d.version === '6.1.8.100' && d.body === body))
  for (const invalid of [{topic:'bad\nvalue'},{topic:'x'.repeat(65)},{topic:'\x7f'},{topic:''},
    {id:'NVMe/TCP'}, {file:'guides/../outside.md'}]) {
    await assert.rejects(send('import-guide',{row:row('Invalid',invalid),body}))
  }
})

test('bad files are isolated, host checks body digest and text limits, nested payloads cannot submit',async t=>{
  const {actor,send,source} = await fixture(t)
  const rows = [row('Duplicated'),row('duplicated'),row('BadPath',{file:'../outside.md'}),row('Missing'),
    row('BadHash',{body_sha256:sha('x')}),row('BadEncoding'),row('TooBig'),row('End',{operation:'ignore'})]
  const files = [file('manifest.json',JSON.stringify(rows)),file(rows[4].file,body),
    file(rows[5].file,new Uint8Array([255])),file(rows[6].file,'a'.repeat(80001)),file(rows[7].file,body)]
  const report = await importGuideFolder(files,send,()=>{})
  assert.equal(report.failed,7)
  assert.equal(report.created,1)
  assert.deepEqual(report.issues.map(r=>r.label),rows.slice(0,7).map(r=>r.id))
  assert.match(report.issues[4].message,/摘要/)
  const drafts = (await actor.overview()).drafts
  assert.equal(drafts.length,1)
  assert.equal(drafts[0].operation,undefined)
  for (const text of ['\uFEFFdata','a\0b','😀'.repeat(10001),'\n']) {
    await assert.rejects(send('import-guide',{row:row('Test',{body_sha256:sha(text)}),body:text}),/正文/)
  }
  await assert.rejects(send('import-guide',{row:row('Test',{action:'review'}),body}),/操作/)
  await assert.rejects(importGuideFolder([file('manifest.json','{'),file('fields.csv','')],send,()=>{}),/manifest/)
  assert.deepEqual(await readdir(source),[])
})

test('CSV fallback supports Excel BOM, commas, apostrophe guard and quoted text',async t=>{
  const {actor,send} = await fixture(t)
  const record = row('Csv',{title:"'=核对, \"路径\""})
  const csv = '\uFEFF'+Object.keys(record).join(',')+'\r\ninvalid\r\n'+Object.values(record)
    .map(v=>'"'+v.replaceAll('"','""')+'"').join(',')+'\r\n'
  const report = await importGuideFolder([file('fields.csv',csv),file(record.file,body)],send,()=>{})
  assert.equal(report.failed,1)
  assert.equal(report.created,1)
  assert.equal((await actor.overview()).drafts[0].title,'=核对, "路径"')
})

test('published guides keep their identity on revision and are usable by the reader',async t=>{
  const {actor,send,open,publish} = await fixture(t)
  const input = row('Example')
  await send('import-guide',{row:input,body})
  const first = await publish((await actor.overview()).drafts[0])
  const update = row('Revision',{action:'revise',articleId:first.articleId,base:first.digest,title:'更新后的标题'})
  for (const delta of [{articleId:randomUUID()},{base:sha('missing')},{version:'A2'},{deployment:'分布式'}]) {
    assert.equal((await send('import-guide',{row:{...update,...delta},body})).status,'conflict')
  }
  const result = await send('import-guide',{row:update,body})
  assert.equal(result.status,'created')
  const draft = (await actor.overview()).drafts.find(d=>d.id===result.draftId)
  assert.equal(draft.articleId,first.articleId)
  assert.equal(draft.base,first.digest)
  const next = await publish(draft)
  assert.equal(next.revision,2)
  assert.equal(next.articleId,first.articleId)
  const reader = open('reader')
  const bound = await reader.bind('NOF',{array_model:'C2',firmware_version:'A1',deployment:'集中式'})
  assert.equal(bound.digest,next.digest)
  assert.equal(bound.title,update.title)
  assert.equal(bound.body,body)
  const stale = await open('contributor','another').act({action:'import-guide',row:update,body})
  assert.equal(stale.status,'conflict')
})
