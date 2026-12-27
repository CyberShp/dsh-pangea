// Physical bounds are calculated from the current gateway receipts only.
import {ok,select,unique,flat,plain,decode,identity,trace} from './manual.mjs'
import {assessTerms} from './time-contract.mjs'
import {assessWindow} from './time-window.mjs'
export function compile(plan){
 const actions=trace(plan),event=actions.find(x=>x.role==='event')
 return {applicable:!!event,step:event?.step,nodes:actions.filter(x=>x.role==='subscribe').map(x=>x.node),actions,event}
}
export function checkReady(plan,receipts,expected){
 const rows=receipts.filter(ok)
 const checked=[]
 for(const n of compile(plan).nodes){
  const local=rows.filter(r=>r.target===n)
  const jobs=local.filter(q=>decode(plan,q)?.role==='subscribe')
  const job=jobs[0],poll=local.filter(r=>r.kind==='bg-read'&&r.job_id===job?.job_id).at(-1)
  const ready=unique(plan,'ready',poll?.stdout)
  const clocks=local.filter(r=>decode(plan,r)?.role==='clock')
  const clock=clocks.at(-1),pair=unique(plan,'clock',clock?.stdout)
  if(!expected||jobs.length!==1||!job.job_id||!poll||poll.exit_code!==null||poll.seq<=job.seq||
   ready?.id!==expected||ready?.node&&ready.node!==n||local.some(r=>r.kind==='bg-stop'))return {ok:false,code:'readiness',node:n}
  if(!pair||pair.tx>pair.rx)return {ok:false,code:'clock',node:n}
  checked.push({node:n,job:job.command_id,ready:poll.command_id,clock:clock.command_id})
 }
 return checked.length?{ok:true,checked}:{ok:false,code:'no-observer'}
}
export function measure(plan,receipts){
 const {applicable,step,nodes,actions}=compile(plan)
 const out={applicable,step,planned:nodes,nodes:{},issues:[],ok:!applicable}
 if(!applicable)return out
 const all=receipts.filter(ok),role=r=>decode(plan,r)?.role
 const opened=all.filter(r=>role(r)==='create')
 const uid=opened.length===1&&identity(plan,opened[0])
 const cut=all.find(r=>role(r)==='release')
 const rows=all.filter(r=>r.seq>opened[0]?.seq&&(!cut||r.seq<cut.seq))
 const events=rows.filter(r=>role(r)==='event'),event=events[0]
 const stop=why=>{out.issues.push(why);return out}
 if(!uid||events.length!==1||identity(plan,event)!==uid)return stop('trigger-identity')
 const ready=checkReady(plan,rows.filter(r=>r.seq<event.seq),uid)
 if(!ready.ok)return stop(ready.code)
 const pages=rows.filter(r=>role(r)==='terminal'&&r.seq>event.seq&&identity(plan,r)===uid)
 const windows=pages.flatMap(p=>select(plan,'window',p.stdout))
 if(!windows.length)return stop('no-controller-window')
 if(new Set(windows.map(w=>JSON.stringify(w))).size!==1)return stop('conflicting-windows')
 const {begin,finish,anchor}=windows[0],ppm=plan.index.ppm
 Object.assign(out,{uid,trigger:event.command_id,pages:pages.map(r=>r.command_id),begin,finish,ppm})
 for(const n of nodes){
  try{
   const local=rows.filter(r=>r.target===n)
   const job=local.find(r=>role(r)==='subscribe').job_id
   const final=local.filter(r=>r.kind==='bg-read'&&r.job_id===job&&r.seq>event.seq&&r.exit_code===0).at(-1)
   if(!final)throw Error('no-final-data')
   const header=unique(plan,'ready',final.stdout),footer=unique(plan,'closed',final.stdout)
   if([header,footer].some(v=>v?.id!==uid||v.node&&v.node!==n))throw Error('stream-identity')
   const lines=plain(final.stdout).split(/\r?\n/).map(flat).filter(Boolean)
   if(!unique(plan,'ready',lines[0])||!unique(plan,'closed',lines.at(-1)))throw Error('stream-boundary')
   const samples=[]
   for(const [i,line] of lines.slice(1,-1).entries()){
    const sample=unique(plan,'sample',line,true)
    if(!sample){
     if(i===0&&!/\d/.test(line))continue
     throw Error('unparsed-data-line')
    }
    const {left,right,good,err,state,value}=sample
    if(good<0||err<0)throw Error('invalid-counter')
    const states={}
    if(state!==undefined)states.STATE=state
    if(value!==undefined)states.VALUE=value
    samples.push({left,right,good,err,states})
   }
   const probes=local.filter(r=>role(r)==='clock').map(r=>{
    const m=unique(plan,'clock',r.stdout)
    if(!m)throw Error('invalid-clock')
    return {...m,id:r.command_id,before:r.seq<event.seq}
   })
   const terms=plan.terms.find(t=>t.step===step)
   const an=anchor===undefined?{}:Object.fromEntries((terms?.offsets||[]).map(x=>[x.anchor,anchor]))
   const z=assessWindow({probes,ppm,rows:samples,begin,finish,anchors:an})
   if(!probes.some(p=>p.before&&p.remote<begin))z.issues.push('no-pre-clock')
   if(!probes.some(p=>!p.before&&p.remote>finish))z.issues.push('no-post-clock')
   out.nodes[n]={job,evidence:final.command_id,probes,...z}
   out.issues.push(...z.issues.map(x=>n+':'+x))
  }catch(e){out.issues.push(n+':'+e.message)}
 }
 out.anchorRequired=anchor!==undefined
 out.contract=assessTerms(plan.terms||[],out)
 out.issues.push(...out.contract.issues)
 out.ok=out.issues.length===0&&nodes.length>0
 return out
}
export function summarize(m){
 const {nodes,...rest}=m
 const brief={}
 for(const [node,{evidence,probes,issues,leftMs,rightMs,covered,maxSpanMs,changes,gaps,rows}] of Object.entries(nodes)){
  brief[node]={evidence,clocks:probes.map(x=>x.id),issues,leftMs,rightMs,covered,maxSpanMs,changes,gaps,
    inside:rows.filter(r=>r.inside).map(r=>[r.left,r.right]),possibleCount:rows.filter(r=>r.overlaps).length}
 }
 return {...rest,nodes:brief}
}
