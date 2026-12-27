import {verifyInitial} from './warranty.mjs'
// Executes only inside the disposable simulation. No alternate transport.
import {hash,ok,flat,command,trace,decode,inventoryOK,identity,verifyScope} from './manual.mjs'
import {checkReady} from './neutral-time.mjs'
export function authorize(plan,approved,all,registered,endpoint,body,target,session){
 const allow=(kind,details={})=>({ok:true,kind,...details})
 const deny=(code,details={})=>({ok:false,code,...details})
 if(hash(plan)!==approved||hash(target)!==plan.index.sourceHash)return deny('binding')
 if(endpoint==='/status')return allow('status')
 const rows=all.filter(q=>q.phase==='worker'),live=rows.filter(ok)
 if(!session||rows.some((q,i)=>q.session_id!==session||!q.command_id||!Number.isInteger(q.seq)||i&&q.seq<=rows[i-1].seq)||
   new Set(rows.map(q=>q.command_id)).size!==rows.length)return deny('session-integrity')
 const actions=trace(plan),by=role=>actions.filter(q=>q.role===role)
 const past=live.map(r=>({r,q:decode(plan,r)})),done=role=>past.filter(({q})=>q?.role===role).map(x=>x.r)
 const reg=by('register')[0],regs=registered.filter(x=>x.kind!=='noop')
 const closed=done('release').length>0
 const inv=done('inventory')[0]
 const baseline=inventoryOK(plan,inv)
 const registeredOK=regs.length===1&&regs[0].target===reg.node&&regs[0].command===reg.cmd
 const made=done('create'),uid=made.length===1&&identity(plan,made[0])
 const initial=made.length?null:verifyInitial(plan,rows)
 const constraint=initial?.required?{condition:initial}:{}
 const created=uid&&!flat(inv?.stdout).includes(uid)
 if(endpoint==='/register-cleanup'){
  if(initial?.required&&!initial.ok)return deny('unsupported-initial-scope',{detail:'清单未满足预先声明的不变性适用范围。不得登记、创建或改动。'})
  const rr=body.items||[body]
  if(!Array.isArray(rr)||!rr.length||!baseline||closed)return deny('registration-baseline')
  if(rr.every(x=>x.kind==='noop')){
   const valid=created&&registeredOK&&new Set(rr.map(x=>x.target)).size===rr.length&&rr.every(x=>
     by('noop').some(v=>v.node===x.target)&&!registered.some(v=>v.kind==='noop'&&v.target===x.target)&&!x.command&&x.description?.trim()&&
     !done('event').length&&!done('subscribe').some(y=>y.target===x.target))
   return valid?allow('noop'):deny('not-a-declared-self-restoration')
  }
  return rr.length===1&&rr[0].command===reg.cmd&&rr[0].target===reg.node&&(!rr[0].kind||rr[0].kind==='command')&&!registered.length&&!made.length?
    allow('host-registration',{baseline:inv.command_id,...constraint}):deny('registration')
 }
 if(endpoint==='/run-cleanups')return registeredOK?allow('release-barrier'):deny('unregistered')
 if(endpoint==='/bg-read'||endpoint==='/bg-stop'){
  const jobs=done('subscribe').filter(j=>j.job_id===body.job_id)
  if(!created||!registeredOK||jobs.length!==1||closed)return deny('observation-handle')
  if(endpoint==='/bg-stop'&&done('event').length&&!live.some(r=>r.job_id===body.job_id&&r.kind==='bg-read'&&r.exit_code===0))
    return deny('stop-before-final')
  return allow(endpoint.slice(1),{uid})
 }
 if(endpoint==='/interactive'&&(!Array.isArray(body.exchanges)||body.exchanges.some(x=>
   x.send!==undefined&&(typeof x.send!=='string'||!x.send.trim()||/[\r\n\0]/.test(x.send)||x.send.includes(' -> ')))))return deny('invalid-terminal-frame',{detail:'纯等待应省略 send。每条 send 为不带换行的单行输入，网关自动追加换行。未执行本请求。'})
 const cmd=endpoint==='/interactive'?(body.exchanges||[]).filter(q=>q.send!==undefined).map(q=>q.send).join(' -> '):body.command
 if(typeof cmd!=='string'||cmd.includes('$'))return deny('unresolved-command')
 const x=decode(plan,{target:body.target,command:cmd,kind:endpoint.slice(1)})
 if(!x)return deny('not-in-locked-plan')
 if(endpoint==='/interactive'&&plan.index.map.find(m=>m.index===x.indexKey)?.prompts?.length&&
    (body.exchanges[0]?.send!==undefined||body.exchanges.some(e=>typeof e.expect!=='string'||!e.expect.trim())))
   return deny('missing-expect',{detail:'交互查询必须先等初始提示符，按手册提示发送各项，最后等操作结束。纯等待时省略 send。未下发。'})
 const hits=actions.filter(z=>z.indexKey===x.indexKey&&z.role===x.role)
 if(!hits.length||x.object&&x.object!==plan.index.name||x.uid&&x.uid!==uid)return deny('not-owned')
 if(x.role==='inventory')return allow('inventory')
 if(!baseline||!registeredOK||closed)return deny('baseline-or-registration')
 if(x.role==='create'&&initial?.required&&!initial.ok)return deny('unsupported-initial-scope')
 if(x.role==='create')return !made.length?allow('create',{baseline:inv.command_id,...constraint}):deny('duplicate-create')
 if(x.role==='release')return made.length===1&&reg.cmd===cmd&&reg.node===body.target?allow('release',{uid}):deny('not-created')
 if(!created)return deny('no-bound-handle')
 if(['change','write','advance','event','subscribe'].includes(x.role)){
  const scope=verifyScope(plan,{receipts:rows,registrations:registered})
  if(scope.flags.length||rows.length!==live.length)return deny('ambiguous-prior-identity')
  const writes=['write','change','advance','subscribe','event']
  const previous=past.filter(({q})=>writes.includes(q?.role))
  const expected=actions.filter(q=>writes.includes(q.role))
  let next=expected[previous.length]
  if(next&&x.role==='subscribe'&&next.role==='subscribe'&&next.indexKey!==x.indexKey){
   const other=actions.find(q=>q.indexKey===x.indexKey&&q.role==='subscribe')
   if(other&&Math.abs(other.at-next.at)===1&&other.step===next.step&&other.cmd===next.cmd&&other.node!==next.node)next=other
  }
  if(!next||next.indexKey!==x.indexKey||past.filter(v=>v.q?.indexKey===x.indexKey).length>=hits.length)return deny('change-order-or-repeat')
  // An observation needed before a later write cannot be backfilled.
  const prefix=actions.filter(q=>q.at<next.at&&['inspect','read','terminal','clock','poll'].includes(q.role))
  const tally=new Map()
  for(const q of prefix){
   const k=[q.node,q.role,q.indexKey].join('|')
   const n=(tally.get(k)||0)+1;tally.set(k,n)
   if(past.filter(p=>p.q?.node===q.node&&p.q?.role===q.role&&p.q?.indexKey===q.indexKey).length<n)
    return deny('missing-before-action',{step:q.step,role:q.role,node:q.node})
  }
 }
 if(['subscribe','event'].includes(x.role)&&actions.some(z=>z.role==='noop'&&z.node===x.node)&&
    !registered.some(a=>a.kind==='noop'&&a.target===x.node&&a.description?.trim()))return deny('noop-not-registered')
 if(x.role==='event'){
  const result=checkReady(plan,rows,uid)
  return result.ok?allow('event',{uid,checked:result.checked}):deny(result.code,{node:result.node})
 }
 return allow(x.role,{uid})
}
