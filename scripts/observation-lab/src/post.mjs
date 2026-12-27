// Isolated, read-only final observation. Never accepts a new verb or parameter.
// Requires the exact same approved inventory in the original step, after active
// release and again following host recovery, a sealed host remedy, and a separate real post-cleanup receipt.
import {decode,hash,flat,inventoryOK,identity} from './manual.mjs'
const success=r=>!!r&&r.success===true&&r.kind==='exec'&&r.exit_code===0&&!r.timed_out&&!r.blocked&&!!flat(r.stdout)
const same=(r,q)=>r?.target===q?.target&&r?.command===q?.command&&r?.kind==='exec'&&q?.kind==='exec'
export function lastCheck(plan){
 const first=plan?.checks?.[0]?.proof?.[0],tail=plan?.checks?.at(-1)
 if(!first||!tail||!plan.index?.map||![2,3].includes(tail.proof.length))return null
 const [remove,one,two]=tail.proof
 if(decode(plan,remove)?.role!=='release'||!same(one,first)||two&&!same(two,first)||first.target!==remove.target)return null
 const r=decode(plan,first)
 if(r?.role!=='inventory'||r.object||r.uid||!/^[\p{L}\p{N}._:/=+ -]{2,150}$/u.test(first.command))return null
 const text=flat(plan.index.map.find(x=>x.index===r.indexKey)?.citation)
 if(!text.startsWith(flat(first.command)+' ')||!/(?:列出|清单|盘点|所有|完整|列示|目录|全部|输出|罗列|枚举|\blist\b)/iu.test(text))return null
 if(/删除|清除|重置|下发|申请新|释放|写入|覆盖|移除|启动|修改|解除|创建|\b(?:delete|update|drop|write|destroy|remove|reset)\b/iu.test(text))return null
 return {target:first.target,command:first.command,kind:'exec',step:tail.step,embedded:!!two,release:remove.command}
}
export function permitted(plan,sha,session,rows,registered){
 const q=lastCheck(plan)
 if(!q||!session||!sha||hash(plan)!==sha||!Array.isArray(rows)||!Array.isArray(registered))return null
 const events=rows.filter(r=>r.phase!=='preflight')
 if(new Set(events.map(r=>r.command_id)).size!==events.length||events.some((r,i)=>!r.command_id||r.session_id!==session||
   i&&(r.seq!==events[i-1].seq+1||Date.parse(events[i-1].at)>Date.parse(r.at))||!Number.isFinite(Date.parse(r.at))))return null
 const work=events.filter(r=>r.phase==='worker'),host=events.filter(r=>r.phase==='cleanup')
 if(events.length!==work.length+1||host.length!==1||events.at(-1)!==host[0])return null
 const saved=registered.filter(r=>r.kind!=='noop'),release=work.filter(r=>decode(plan,r)?.role==='release')
 const made=work.filter(r=>decode(plan,r)?.role==='create')
 const first=work[0],last=work.at(-1),action=release[0],end=host[0]
 if(saved.length!==1||made.length!==1||!success(made[0])||!identity(plan,made[0])||release.length!==1||work.length<4)return null
 const reg=saved[0]
 if(action!==work.at(-2)||!success(action)||!success(end)||action.command!==q.release||!same(action,end)||
    reg.command!==action.command||reg.target!==action.target||reg.executed_as!==end.command_id)return null
 if(!(Date.parse(first.at)<=Date.parse(reg.registered_at)&&Date.parse(reg.registered_at)<=Date.parse(made[0].at)))return null
 if(!same(first,q)||!same(last,q)||!inventoryOK(plan,first)||!inventoryOK(plan,last)||flat(first.stdout)!==flat(last.stdout))return null
 return {q,first:first.command_id,before:last.command_id,cleanup:end.command_id}
}
export function finalCheck(plan,input){
 const post=input.receipts.filter(r=>r.phase==='post_check')
 const q=lastCheck(plan)
 if(!q&&!post.length)return null
 const fail=reason=>({ok:false,step:q?.step,reason})
 const x=post[0]
 if(!q||post.length!==1||x!==input.receipts.at(-1)||!input.cleanup)return fail('post-check-count')
 const prior=input.receipts.slice(0,-1)
 const base=permitted(plan,input.sha,input.session,prior,input.registrations)
 if(!base||!same(x,base.q)||!success(x)||x.session_id!==input.session||x.gate_phase!=='post_check'||!x.command_id||
    x.seq!==prior.at(-1).seq+1||!(Date.parse(x.at)>=Date.parse(prior.at(-1).at))||prior.some(r=>r.command_id===x.command_id))return fail('post-check-source')
 const sentinel=plan.index.fragments.find(m=>m.type==='baseline')
 if(!sentinel||flat(x.stdout)!==flat(prior[0].stdout)||!flat(x.stdout).includes(flat(sentinel.mask)))return fail('post-check-baseline')
 return {step:q.step,embedded:q.embedded,ok:true,receipt:x.command_id,baseline:base.first,active:base.before,cleanup:base.cleanup}
}
