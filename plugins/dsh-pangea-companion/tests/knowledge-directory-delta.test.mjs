import test from 'node:test'
import assert from 'node:assert/strict'
import {directorySync,mergeDirectory,searchRank,changedRange,compareArticle} from '../src/knowledge-directory.js'
import {diagnosis,progressStep,groupChecks,localFiles} from '../src/knowledge-diagnosis.js'
import {knowledgeSections} from '../src/knowledge-reading.js'
const base={cursor:'a',sequence:1,synced:'today',releases:[{title:'Guide',topic:'Tools'}],revoked:[],proposals:[{}]}
const delta={cursor:'b',sequence:2,releases:[],revoked:[{digest:'1'}],delta:true}
test('out-of-order sync cannot re-append or bring back retired content',async()=>{
 const seen=[],pending=[],read=[]
 const cache=directorySync(async url=>{
   read.push(url)
   if(url==='?cached=1')return base
   return new Promise(resolve=>pending.push(resolve))
 },x=>seen.push(x))
 const a=cache.refresh()
 await new Promise(r=>setImmediate(r))
 assert(seen[0].checking)
 const b=cache.refresh()
 pending[1](delta)
 await b
 pending[0](base)
 await a
 assert.equal(seen.length,2)
 assert.equal(seen.at(-1).releases,base.releases)
 assert.deepEqual(seen.at(-1).revoked,[{digest:'1'}])
 assert.deepEqual(read,['?cached=1','?cursor=a','?cursor=a'])
 assert.throws(()=>mergeDirectory(base,delta,'stale'))
 assert.throws(()=>mergeDirectory(base,{...delta,sequence:5},'a'))
})
test('lost link keeps cache, never claims a successful check or offers stale proposals',async()=>{
 const views=[]
 const sync=directorySync(async url=>{
   if(url==='?cached=1')return base
   throw Error('offline')
 },x=>views.push(x))
 const latest=await sync.refresh()
 assert.equal(latest.releases,base.releases)
 assert.deepEqual(latest.proposals,[])
 assert.match(latest.warning,/缓存/)
 assert(!latest.checking)
})
test('a rejected delta automatically retries with a full snapshot',async()=>{
 const reads=[],seen=[]
 const client=directorySync(async url=>{
   reads.push(url)
   return url==='?cached=1'?base:url?{...delta,sequence:6}:{...base,sequence:0,releases:[]}
 },r=>seen.push(r))
 await client.refresh()
 assert.equal(reads.at(-1),'')
 assert.equal(seen.at(-1).delta,undefined)
})
test('rank and exact review ranges account for duplicates, blank lines and operation changes',()=>{
 const r=searchRank([{title:'x',topic:'one'},{title:'net stack',topic:'two'},{title:'net',topic:'tools'}],'nET')
 assert.deepEqual(r.map(x=>x.title),['net','net stack','x'])
 assert.deepEqual(changedRange('a\n\nb\nb\nx','a\nb\nx'),{line:2,old:['','b'],next:[]})
 const rows=compareArticle({body:'one',operation_digest:'a'},{body:'two',operation_digest:'b'},knowledgeSections)
 assert.deepEqual(rows.map(x=>x.title),['操作说明','独立操作摘要'])
 assert.equal(changedRange('a','a'),null)
})
test('local diagnostics give actionable reasons, never include raw tokens or source',()=>{
 const detail=diagnosis({error:'Missing dependency: password=abcdef'})
 assert.equal(detail.code,'dependency')
 assert(!JSON.stringify(detail).includes('abcdef'))
 assert.equal(progressStep('候选已锁定，独立会话正在复核'),3)
 assert.deepEqual(groupChecks([{name:'变异检出'},{name:'独立复核'},{name:'资源归属复核'}]).map(([k,v])=>[k,v.length]),[['独立复核',2],['资源保护',1]])
 assert.deepEqual(localFiles([{tools:['../secret','/home/hidden','src/file','src/file','C:\\home'].map(file=>({tool:'read',status:'completed',file}))}]),['src/file'])
})

test('blocked history distinguishes attempted entry from completed results without exposing arbitrary input',async t=>{
 const {TeamKnowledge}=await import('../src/team-knowledge.js')
 const {mkdir,mkdtemp,rm,writeFile}=await import('node:fs/promises')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {randomUUID}=await import('node:crypto')
 const home=await mkdtemp(join(tmpdir(),'history-view-'))
 t.after(()=>rm(home,{recursive:true,force:true}))
 const hub=new TeamKnowledge({home,role:'contributor'})
 const dir=join(hub.home,'learning',randomUUID())
 await mkdir(dir,{recursive:true})
 const journal=[
   {action:'probe',entry:'disk.state.read',compared:3},
   {action:'observe',entry:'disk.state.query'},
   {action:'submit',entry:'/home/private/file.py'},
   {action:'blocked',error:'private reason'}
 ]
 await writeFile(join(dir,'opencode.json'),JSON.stringify(journal))
 const [row]=await hub.act({action:'learning-history'})
 assert.equal(row.entry,'')
 assert.equal(row.attemptedEntry,'disk.state.read')
 assert.equal(row.events[1].entry,'disk.state.query')
 assert.equal(row.events[0].compared,3)
 assert.equal(row.compared,0)
 assert.equal(row.status,'failed')
 assert.doesNotMatch(JSON.stringify(row),/private|file\.py/)
})

