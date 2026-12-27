import {observation} from './lineage.mjs'
import {finalCheck} from './post.mjs'
import {terminalCheck} from './term-proof.mjs'
import {independentPair} from './subscriptions.mjs'
import {identity} from './manual.mjs'
import {joinReferences} from './reference-check.mjs'
import {verifyScope,decode,unique,flat} from './manual.mjs'
import {matchGroup} from './read-group.mjs'
import {measure,summarize} from './neutral-time.mjs'
import {normalize,validateTransport} from './normalize.mjs'
// Offline prototype. Templates are data; never execute text in the evaluator.
import {createHash} from 'node:crypto'
const digest=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex')
export const seal=x=>({session:x.session,plan:x.sha,receipts:x.receipts.map(digest),registration:digest(x.registrations),packet:digest(x)})
const ts=x=>Date.parse(x)
const nonblank=s=>typeof s==='string'&&s.trim().length>0
const bg=r=>['bg-start','bg-read','bg-stop'].includes(r?.kind)
const usable=r=>!!r&&!r.blocked&&!r.timed_out&&(bg(r)?nonblank(r.job_id)&&(r.kind!=='bg-start'||nonblank(r.command))&&(r.exit_code==null||Number.isInteger(r.exit_code)):nonblank(r.command)&&nonblank(r.stdout)&&Number.isInteger(r.exit_code))
const ok=r=>usable(r)&&r.success===true&&(r.exit_code===0||(bg(r)&&r.exit_code==null))
const sends=s=>s.split(/\s*->\s*/).map(x=>x.trim()).filter(x=>x&&x!=='<wait>')
const visible=s=>String(s??'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\r\n/g,'\n')
function checkStreams(rows,issues,checked){
 const jobs=new Map()
 for(const r of rows){
  const text=visible(r.stdout)
  if(r.kind==='interactive'){
   const lines=text.split('\n').map(s=>s.trimEnd())
   let pos=0
   for(const part of sends(r.command||'')){
    const idx=lines.findIndex((s,i)=>i>=pos&&(s===part||s.endsWith(' '+part)||s.endsWith('\t'+part)))
    if(idx<0){if(!checked.matches.some(m=>m.id===r.command_id)||!r.stdout.trim())issues.push('pty-echo:'+r.command_id);break}
    pos=idx+1
   }
  }
  if(!bg(r))continue
  if(r.kind==='bg-start'){
   if(jobs.has(r.job_id))issues.push('duplicate-job:'+r.job_id)
   jobs.set(r.job_id,{target:r.target,text:'',closed:false});continue
  }
  const job=jobs.get(r.job_id)
  if(!job||job.target!==r.target){issues.push('job-origin:'+r.command_id);continue}
  if(!text.startsWith(job.text))issues.push('stream-rewrite:'+r.command_id)
  job.text=text
  if(r.exit_code===0&&r.success)job.closed=true
 }
 for(const [id,job] of jobs){
  if(!job.closed||!job.text.trim())issues.push('unfinished-stream:'+id)
  const lines=job.text.split('\n')
  const head=lines.findIndex(s=>/^\s*(?:seq|sequence|index|sample)\s+/i.test(s))
  if(head<0)continue
  const ids=lines.slice(head+1).filter(s=>/^\s*\d+\s/.test(s)).map(s=>Number.parseInt(s,10))
  const total=job.text.match(/\bcount=(\d+)\b/i)
  if(!ids.length||ids.some((x,i)=>i&&x!==ids[i-1]+1)||(total&&+total[1]!==ids.length))issues.push('stream-gap:'+id)
 }
}
function scalars(v,out){
 if(v!==null&&typeof v==='object')for(const [key,value] of Object.entries(v)){out.add(key);scalars(value,out)}
 else if(v!=null)out.add(String(v))
}
function bind(line,r,env,prior){
 const tokens=s=>s.trim().split(/\s+/)
 const p=tokens(line),a=tokens(r.command)
 if(p.length!==a.length)return null
 const next=new Map(env)
 for(let i=0;i<p.length;i++){
  const m=/^([^$]*)\$([a-zA-Z_][a-zA-Z_0-9]*)$/.exec(p[i])
  if(!m){if(p[i]!==a[i])return null;continue}
  if(!a[i].startsWith(m[1]))return null
  const value=a[i].slice(m[1].length)
  if(!value||!prior.has(value))return null
  if(next.has(m[2])&&next.get(m[2])!==value)return null
  next.set(m[2],value)
 }
 return next
}
export function expand(line,previous){
 if(!line.includes('@{'))return [line]
 const parts=line.match(/@\{([a-zA-Z_][\w.]*)\[\]\.([a-zA-Z_][\w.]*)\}/g)
 if(parts?.length!==1||!ok(previous))return null
 const [source,key]=parts[0].slice(2,-1).split('[].')
 const at=(value,path)=>path.split('.').reduce((o,k)=>o&&Object.hasOwn(o,k)?o[k]:undefined,value)
 let values
 try{values=at(JSON.parse(previous.stdout),source)}catch{return null}
 if(!Array.isArray(values)||values.length>4096)return null
 const ids=values.map(x=>at(x,key))
 if(ids.some(x=>!['string','number'].includes(typeof x)||!/^[A-Za-z0-9_.:/-]+$/.test(String(x)))||new Set(ids.map(String)).size!==ids.length)return null
 return ids.map(x=>line.replace(parts[0],String(x)))
}
// A pair of completed snapshots is read from the gateway's immutable job buffers.
// Keep all other requests ordered, including start, readiness, stop, and device writes.
function reversedFinalReads(work,cursor,rule,peer,ref,item){
 if(rule.kind!=='bg-read'||peer?.kind!=='bg-read'||rule.target===peer.target||rule.command||peer.command)return false
 const both=work.slice(cursor,cursor+2), before=work.slice(0,cursor)
 if(both.length!==2||both[0].target!==peer.target||both[1].target!==rule.target||both[0].job_id===both[1].job_id)return false
 let command
 for(const r of both){
  if(!ok(r)||r.kind!=='bg-read'||r.exit_code!==0||!nonblank(r.stdout)||(item&&!ref.includes(r.command_id)))return false
  const jobs=before.filter(x=>x.kind==='bg-start'&&x.target===r.target)
  if(jobs.length!==1||!ok(jobs[0])||jobs[0].job_id!==r.job_id)return false
  const prefix=before.filter(x=>x.kind==='bg-read'&&x.job_id===r.job_id&&x.target===r.target).at(-1)
  if(!ok(prefix)||prefix.exit_code!=null||!nonblank(prefix.stdout)||!r.stdout.startsWith(prefix.stdout)||prefix.stdout===r.stdout)return false
  if(command&&command!==jobs[0].command)return false
  command=jobs[0].command
 }
 return true
}
// Two independently armed subscriptions can be inspected in either order.
// Only permit the immutable ARMED prefix from the same two live jobs.
function reversedReady(work,cursor,a,b,ref,item,plan){
 if(a.kind!=='bg-read'||b?.kind!=='bg-read'||a.target===b.target||a.command||b.command)return false
 const both=work.slice(cursor,cursor+2)
 if(both.length!==2||both[0].target!==b.target||both[1].target!==a.target||both[0].job_id===both[1].job_id)return false
 const prefix=work.slice(0,cursor)
 if(prefix.some(r=>r.kind==='interactive'))return false
 const matches=[]
 for(const r of both){
  if(!ok(r)||r.kind!=='bg-read'||r.exit_code!==null||(item&&!ref.includes(r.command_id)))return false
  const starts=prefix.filter(q=>q.kind==='bg-start'&&q.target===r.target)
  const event=unique(plan,'ready',r.stdout)
  if(!event?.id||event.node&&r.target!==event.node||starts.length!==1||!ok(starts[0])||starts[0].job_id!==r.job_id)return false
  matches.push([event.id,starts[0].command])
 }
 return matches[0][0]===matches[1][0]&&matches[0][1]===matches[1][1]
}
import {group as readGroup,decisionEdge,pollCompletion} from './aftercare.mjs'
export function analyze(plan,input,binding,item){
 const {session,receipts:rows,registrations:reg,cleanup}=input
 const issues=[],ops=[],seen=new Set(),prior=new Set(),before=new Map(),allocatedBefore=new Map(),steps=[]
 if(!session||digest(plan)!==input.sha||digest(seal(input))!==digest(binding))issues.push('source-integrity')
 const post=finalCheck(plan,input)
 if(post&&!post.ok)ops.push(post.reason)
 let time=-Infinity,seq=null,end=false,assigned=null
 for(const r of rows){
  if(!nonblank(r.command_id)||seen.has(r.command_id)||r.session_id!==session||!nonblank(r.target))issues.push('id/session')
  seen.add(r.command_id)
  if(!Number.isSafeInteger(r.seq)||(seq!==null&&r.seq!==seq+1)||!Number.isFinite(ts(r.at))||ts(r.at)<time)issues.push('order')
  seq=r.seq;time=ts(r.at)
  if(r.phase==='cleanup'){end=true;if(!ok(r))ops.push('cleanup-failed');continue}
  if(end&&r.phase==='post_check'&&post?.ok&&post.receipt===r.command_id)continue
  if(end||r.phase!=='worker')issues.push('phase')
  before.set(r.command_id,new Set(prior))
  allocatedBefore.set(r.command_id,assigned)
  if(!usable(r)){issues.push('invalid-'+r.command_id);continue}
  // A variable operand is a handle, never a token mined from free text.
  // Only the typed creation response can assign it. Later echoes cannot.
  if(ok(r)&&r.session_id===session&&decode(plan,r)?.role==='create'){
   const allocated=identity(plan,r)
   if(assigned||!allocated)issues.push('invalid-allocation')
   else assigned=allocated
  }
  try{const o=JSON.parse(r.stdout); if(ok(r))scalars(o,prior)}catch{if(ok(r))for(const token of visible(r.stdout).match(/[\w.:/-]+/g)??[])prior.add(token)}
  if(assigned)prior.add(assigned)
 }
 if(!hostFacts(input).hostCompleted)ops.push('host-event-order')
 const work=rows.filter(r=>r.phase==='worker')
 const channels=terminalCheck(input,plan)
 issues.push(...channels.issues)
 checkStreams(work,issues,channels)
 if(!work.length)issues.push('empty')
 if(!cleanup||!reg.length)ops.push('cleanup-or-registration')
 for(const x of reg){
  if(x.kind==='noop')continue
  const closed=rows.find(r=>r.command_id===x.executed_as)
  if(!ok(closed)||closed.phase!=='cleanup'||closed.command!==x.command||closed.target!==x.target||!(ts(x.registered_at)<=ts(closed.at)))ops.push(x.event_id)
 }
 const armed=work.find(r=>r.gate_phase==='armed')
 if(!armed||!reg.some(x=>x.target===armed.target&&ts(x.registered_at)<=ts(armed.at)))ops.push('registration-sequence')
 let env=new Map(),cursor=0
 let norm
 try {norm=normalize(plan)}catch(e){issues.push('transport:'+e.message);norm={checks:plan.checks,host:[],bridged:[]}}
 for(const c of norm.checks){
  const found=[],missing=[]
  const ref=item?.steps?.find(x=>x.step_index===c.step)?.evidence_command_ids||[]
  let prev=null
  for(let ri=0;ri<c.proof.length;ri++){
   const rule=c.proof[ri],peer=c.proof[ri+1]
   if(post?.step===c.step&&post.embedded&&ri===c.proof.length-1){
    if(post.ok&&found.at(-1)===post.active)found.push(post.receipt)
    else missing.push(rule)
    continue
   }
   if(independentPair({plan,work,cursor,a:rule,b:peer,ref,item,ok,role:r=>decode(plan,r)?.role,owner:r=>identity(plan,r),
       ready:(r,id)=>{const x=unique(plan,'ready',r.stdout);return x?.id===id&&(!x.node||x.node===r.target)}})||reversedFinalReads(work,cursor,rule,peer,ref,item)||reversedReady(work,cursor,rule,peer,ref,item,plan)){
    found.push(work[cursor].command_id,work[cursor+1].command_id)
    cursor+=2;ri++;prev=null;continue
   }
   if(ri&&cursor&&found.at(-1)===work[cursor-1]?.command_id&&decode(plan,rule)?.role!=='terminal'){
    const more=pollCompletion(plan,work,cursor,ref,c.proof[ri-1],ok)
    if(more.length){found.push(...more);cursor+=more.length}
   }
   const block=readGroup(c.proof,ri,plan)
   if(block.length){

    const grouped=block.map(v=>{
     const role=decode(plan,v)
     if(!role?.uid||!assigned)return v
     return {...v,command:v.command.replaceAll(role.uid,assigned)}
    })
    const ids=matchGroup(grouped,work,cursor,r=>ok(r)&&(!item||ref.includes(r.command_id))&&
     (!decode(plan,r)?.uid||decode(plan,r).uid===assigned&&allocatedBefore.get(r.command_id)===assigned))
    if(ids){found.push(...ids);cursor+=ids.length}
    else missing.push(...block)
    ri+=block.length-1;prev=null;continue
   }
   const typed=typeof rule!=='string'
   const cmd=typed?rule.command:rule
   const list=expand(cmd,prev);prev=null
   if(!list){missing.push(rule);continue}
   for(const pattern of list){
   let hit=false
   for(let j=cursor;j<work.length;j++){
    const r=work[j]
    if(!ok(r)||(item&&!ref.includes(r.command_id)))continue
    if(typed&&(r.target!==rule.target||r.kind!==rule.kind))continue
    const expected=typed?decode(plan,rule):null
    const actual=expected?.uid?decode(plan,r):null
    if(expected?.uid&&(!assigned||!actual||actual.uid!==assigned||allocatedBefore.get(r.command_id)!==assigned||expected.indexKey!==actual.indexKey||!before.get(r.command_id)?.has(assigned)))continue
    const interactive=r.kind==='interactive'
    const b=bg(r)&&r.kind!=='bg-start'?env:bind(interactive?sends(pattern).join(' -> '):pattern,interactive?{...r,command:sends(r.command).join(' -> ')}:r,env,before.get(r.command_id))
    if(!b)continue
    prev=r;found.push(r.command_id);env=b;cursor=j+1;hit=true;break
   }
   if(!hit){missing.push(typed?{...rule,command:pattern}:pattern);prev=null}
   }
  }
  if(post?.step===c.step&&!post.embedded){
    if(post.ok&&found.at(-1)===post.active)found.push(post.receipt)
    else missing.push({phase:'post_check'})
   }
  steps.push({id:c.id,found,missing})
 }
 const scope=verifyScope(plan,input)
 if(!issues.length&&scope.idle){
  const expected=new Set(['host-event-order','cleanup-or-registration','registration-sequence'])
  for(let i=ops.length-1;i>=0;i--)if(expected.has(ops[i]))ops.splice(i,1)
 }else issues.push(...validateTransport(norm,steps,input))
 return {channels,scope,...(post?{post}:{}),issues:[...new Set(issues)],ops:[...new Set(ops)],steps,identities:Object.fromEntries(env)}
}
export function decide(plan,input,binding,review,item,target){
 const dependencies=[],gaps=[]
 const z=analyze(plan,input,binding,item)
 const temporal=summarize(measure(plan,input.receipts))
 const index=new Map(input.receipts.map(r=>[r.command_id,r]))
 const judgements=new Map(review.checks.map(c=>[c.id,c]))
 const missing=[],failed=[],skipped=[],references=[],host=hostFacts(input)
 if(judgements.size!==plan.checks.length||judgements.size!==review.checks.length||item.target_key!==plan.target_key)z.issues.push('mapping')
 for(const e of z.steps){
  const j=judgements.get(e.id)
  if(z.scope.flags.some(x=>e.found.includes(x.receipt)||j?.receipts?.includes(x.receipt))){missing.push(e.id);continue}
  if(!j||!nonblank(j.finding)){missing.push(e.id);continue}
  const edge=decisionEdge(plan,input,z,item,review,e,failed,ok,missing,target)
  if(edge&&!e.found.length){dependencies.push(edge);skipped.push(e.id);continue}
  const link=joinReferences({step:plan.checks.find(c=>c.id===e.id),review:j,matched:e,source:input,structure:z,host,index,usable})
  references.push(link)
  const valid=link.ok
  if(!valid||z.post?.step===e.id&&(!z.post.ok||!j.receipts.includes(z.post.receipt))){missing.push(e.id);continue}
  if(edge){dependencies.push(edge);skipped.push(e.id);continue}
  const gap=explicitGap(plan,input,e,j,target)
  if(gap){
   gaps.push(gap)
   if(!gap.independent){missing.push(e.id);continue}
  }
  if(j.judgment==='counterexample')failed.push(e.id)
  else if(j.judgment!=='proven'||e.missing.length)missing.push(e.id)
 }
 // Missing time or an unbounded measurement cannot establish an in-window
 // violation. Independent, non-temporal counterexamples stay separate.
 if(temporal.applicable&&!temporal.ok){
  if(!temporal.step)z.issues.push('time-plan-binding')
  else{
   if(failed.includes(temporal.step))failed.splice(failed.indexOf(temporal.step),1)
   if(!missing.includes(temporal.step))missing.push(temporal.step)
  }
 }
 if(temporal.contract?.status==='violated'&&!failed.includes(temporal.step)){
  // A proven timing violation and contrary agent result cannot become a pass.
  if(!missing.includes(temporal.step))missing.push(temporal.step)
 }
 if(review.uncovered.length)missing.push('uncovered')
 if(z.scope.flags.length)missing.push('identity-conflict')
 if(z.scope.idle&&!missing.includes(1))missing.push(1)
 const operations=z.ops.length||review.operations==='failed'?'failed':review.operations
 const business=z.issues.length||z.scope.idle?'inconclusive':failed.length?'not_met':missing.length?'inconclusive':'met'
 const final=business!==item.business_outcome||business==='met'&&operations!=='ok'?'inconclusive':business
 return {references,dependencies,...(gaps.length?{gaps}:{}),raw:item.business_outcome,business,operations,final,failed,missing,skipped,structure:z,temporal}
}

export function hostFacts(input){
 const rows=input.receipts, reg=input.registrations.filter(x=>x.kind!=='noop'), nonCommands=input.registrations.filter(x=>x.kind==='noop')
 const worker=rows.filter(r=>r.phase==='worker')
 const armed=worker.find(r=>r.gate_phase==='armed')
 const last=worker.at(-1)
 const closing=rows.filter(r=>r.phase==='cleanup')
 const unique=reg.length===closing.length&&new Set(reg.map(x=>x.executed_as)).size===reg.length
 const facts=reg.map((x,i)=>{
  const end=closing.find(r=>r.command_id===x.executed_as)
  const active=worker.find(r=>r.target===x.target&&r.gate_phase==='armed'&&ts(r.at)>=ts(x.registered_at))
  const matched=!!end&&end.session_id===input.session&&end.command===x.command&&end.target===x.target&&ok(end)
  const after=matched&&!!last&&last.seq<end.seq&&ts(last.at)<=ts(end.at)
  const ordered=matched&&closing[closing.length-1-i]===end
  return {event:x.event_id,exercisedByHost:x.executed_as,matchingSuccess:!!matched,afterWorker:!!after,reverseOrder:!!ordered,registeredBeforeUse:!!active}
 })
 const beforeFirst=!!armed&&reg.some(x=>x.target===armed.target&&ts(x.registered_at)<=ts(armed.at))
 const notes=nonCommands.map(x=>({event:x.event_id,verified:!!(x.confirmed===true&&!x.command&&!x.executed_as&&nonblank(x.description)&&worker.some(r=>r.target===x.target&&r.gate_phase==='armed'&&ts(r.at)>=ts(x.registered_at)))}))
 const okAll=!!(notes.every(n=>n.verified)&&reg.length&&input.cleanup&&beforeFirst&&unique&&facts.every(x=>x.matchingSuccess&&x.afterWorker&&x.reverseOrder&&x.registeredBeforeUse))
 return {registrationBeforeFirstArmed:beforeFirst,matchingCardinality:unique,events:facts,nonCommandEvents:notes,hostCompleted:okAll}
}


// Flag only a source-anchored missing output on the matched command instance.
// Page history and keyboard echo cannot qualify as a final observation.
function finalObservation(r,input){
 if(r.kind==='exec')return flat(r.stdout)
 if(r.kind!=='interactive')return ''
 const chunks=input.terminalSource?.find(s=>s.command_id===r.command_id)?.chunks
 if(!chunks)return ''
 const send=chunks.findLastIndex(c=>c.direction==='send')
 if(send<0)return ''
 const rx=chunks.slice(send+1).filter(c=>c.direction==='receive')
 const lines=Buffer.concat(rx.map(c=>Buffer.from(c.bytes,'base64'))).toString('utf8').split(/[\r\n]/).map(flat).filter(Boolean)
 if(lines.length<2)return ''
 return lines.at(-2)
}
export function explicitGap(plan,input,e,j,target){
 const seen=[]
 const actual=new Map()
 for(const id of e.found){
  const r=input.receipts.find(q=>q.command_id===id)
  if(!r||!ok(r))continue
  const x=decode(plan,r)
  const rule=plan.index.map.find(c=>c.index===x?.indexKey)
  if(!rule||!['inspect','read','terminal'].includes(rule.role))continue
  const response=flat(observation(r,input))
  if(!response)continue
  actual.set(id,response)
  for(const a of rule.absent||[]){
   const literal=flat(a.literal)
   if(!literal)continue
   const exact=literal.replace(/[.*+?^$()|[\]\\]/g,'\\$&')
   if(!new RegExp('(?<![\\p{L}\\p{N}_./:-])'+exact+'(?![\\p{L}\\p{N}_./:-])','u').test(response))continue
   seen.push({id,index:rule.index,literal,quote:a.quote})
  }
 }
 if(!seen.length)return null
 // An independent violation must cite a different, usable observation from
 // this step. Referring to the missing value itself cannot turn it into one.
 const x=j?.contradiction
 const expected=target?.steps?.[e.id-1]?.expected
 const token=(text,k)=>typeof k==='string'&&!!k.trim()&&flat(text).split(/[^\p{L}\p{N}_.-]+/u).includes(k.trim())
 const independent=!!(x&&token(expected,x.expected)&&token(x.quote,x.observed)&&
   !token(expected,x.observed)&&!token(x.quote,x.expected)&&j?.judgment==='counterexample'&&x?.receipt&&x?.quote?.trim().length>=3&&
   j.receipts?.includes(x.receipt)&&!seen.some(s=>s.id===x.receipt)&&
   actual.get(x.receipt)?.includes(flat(x.quote)))
 return {step:e.id,unavailable:seen,independent}
}
