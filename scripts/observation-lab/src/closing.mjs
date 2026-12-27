// The worker still uses the original gateway. A loopback entrance observes the
// exact release request, snapshots the verified read-only tail, then forwards it.
import {authorize} from './request-guard.mjs'
import {appendFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {readFile,writeFile} from 'node:fs/promises'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {callGateway} from './live-verification-cli.mjs'
import {compile,measure,summarize} from './neutral-time.mjs'
import {flat,ok,trace,decode,identity} from './manual.mjs'
// No hand-built commands, prompts or PTY replies. Only drain already-started jobs
// and issue exact declared noninteractive read-only final queries, never writes.
export async function finishEvidence({plan,read,execute,registered,signal,why}){
 const start=Date.now(),added=[],errors=[]
 const snapshot=async()=> (await read()).filter(ok)
 const result=async status=>({status,why,start,end:Date.now(),added,errors,facts:summarize(measure(plan,await read()))})
 const {actions,event}=compile(plan)
 const live=await snapshot(),were=(r,x)=>decode(plan,r)?.role===x
 if(!event||live.some(r=>were(r,'release')))return result('no-pending-window')
 const events=live.filter(r=>were(r,'event'))
 const creation=live.filter(r=>were(r,'create'))
 const reg=actions.find(q=>q.role==='register')
 const uid=creation.length===1&&identity(plan,creation[0])
 if(events.length!==1||!uid||identity(plan,events[0])!==uid||
  !registered().some(r=>r.target===reg.node&&r.command===reg.cmd))return result('no-owned-trigger')
 const ev=events[0]
 for(const x of actions.filter(x=>x.at>event.at&&['poll','clock','read','inspect','terminal'].includes(x.role))){
   try{
    if(signal?.aborted||Date.now()-start>24000)throw Error('closeout-timeout')
    const rows=await snapshot()
    if(rows.some(r=>were(r,'release')))throw Error('already-released')
    const prior=rows.filter(r=>r.target===x.node&&r.seq>ev.seq&&r.exit_code===0)
    let path,body
    if(x.role==='poll'){
      const jobs=rows.filter(r=>r.target===x.node&&r.seq<ev.seq&&were(r,'subscribe'))
      if(jobs.length!==1)throw Error('unknown-job')
      if(prior.some(r=>r.kind==='bg-read'&&r.job_id===jobs[0].job_id))continue
      path='/bg-read';body={job_id:jobs[0].job_id,wait_ms:9500}
    }else{
      if(prior.some(r=>decode(plan,r)?.indexKey===x.indexKey))continue
      if(x.kind!=='exec'||x.cmd.includes('$')){errors.push(x.role+'-needs-agent');continue}
      path='/exec';body={target:x.node,command:x.cmd}
    }
    const z=await execute(path,body)
    const r=(await snapshot()).find(k=>k.command_id===z?.command_id&&k.target===x.node)
    if(!r)throw Error('supplement-not-received')
    added.push({step:x.step,target:x.node,kind:r.kind,action:x.role,id:r.command_id})
   }catch(e){errors.push(x.role+':'+e.message)}
 }
 return result(errors.length?'partial':added.length?'supplemented':'observed')
}
export async function startCloseout({plan,approved,target,session,read,registered,signal,file,configPath}){
 const cfg=JSON.parse(await readFile(configPath,'utf8'))
 const base=new URL(cfg.url)
 if(base.hostname!=='127.0.0.1'||base.protocol!=='http:'||!cfg.token)throw Error('loopback-only')
 const spec=compile(plan)
 const allowed=new Set(['/status','/exec','/bg-read','/bg-start','/bg-stop','/interactive','/register-cleanup','/run-cleanups'])
 const release=plan.checks.flatMap(c=>c.proof).find(r=>r.kind==='register-cleanup'&&r.command)
 const closingRoute=(endpoint,body)=>endpoint==='/run-cleanups'||(endpoint==='/exec'&&body.target===release.target&&flat(body.command)===release.command)
 let saved=null
 function finish(why){
  if(!saved)saved=(async()=>{
   const run=async(endpoint,body)=>callGateway(endpoint,body,cfg,{cancelled:signal,disconnected:AbortSignal.timeout(12500)})
   let report
   try{report=await finishEvidence({plan,read,registered,signal,execute:run,why})}
   catch(e){report={status:'unavailable',why,errors:[e.name],added:[],facts:null}}
   await writeFile(file,JSON.stringify(report,null,2),{mode:0o600,flag:'wx'})
   return report
  })()
  return saved
 }
 // Serialize this lab's worker calls, including the release barrier. Host recovery
 // after cancellation still runs directly in the original session.
 let tail=Promise.resolve()
 const server=createServer((req,res)=>{
  const send=(status,payload)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(payload))}
  const task=async()=>{
   if(req.method!=='POST'||req.headers.authorization!=='Bearer '+cfg.token||!allowed.has(req.url))return send(403,{error:'invalid request'})
   let text=''
   for await(const part of req){text+=part;if(text.length>1048576)return send(413,{error:'request size'})}
   const body=JSON.parse(text),endpoint=req.url
   const test=authorize(plan,approved,await read(),registered(),endpoint,body,target,session)
   await appendFile(file.replace(/closing\.json$/,'admission.jsonl'),JSON.stringify({at:Date.now(),endpoint,...test})+'\n')
   if(!test.ok)return send(403,{error:'Precondition failed: '+test.code,detail:test})
   const extra=closingRoute(endpoint,body)?await finish('before-release'):null
   const response=await fetch(new URL(endpoint,base),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.token},body:text,signal,redirect:'error'})
   const data=await response.json()
   if(extra&&data&&typeof data==='object'){
    const rows=await read()
    data.closeout={state:extra.status,computed:extra.facts,errors:extra.errors,
      supplemental:extra.added.map(x=>({...x,stdout:rows.find(r=>r.command_id===x.id)?.stdout}))}
   }
   send(response.status,data)
  }
  tail=tail.then(task).catch(()=>send(502,{error:'loopback request failed'}))
 })
 server.listen(0,'127.0.0.1');await once(server,'listening')
 try{
  await writeFile(configPath,JSON.stringify({...cfg,url:'http://127.0.0.1:'+server.address().port}),{mode:0o600})
 }catch(e){server.close();throw e}
 return async()=>{
  const stopped=new Promise(resolve=>server.close(resolve))
  server.closeIdleConnections?.()
  await tail;await stopped
  if(!signal.aborted)await finish('before-host-cleanup')
 }
}
