// Post-test offline experiment. It cannot add a successful verdict to a skipped step.
import {decode} from './manual.mjs'
const passive = q=>['clock','read','inspect','terminal'].includes(q?.role)
export function group(proof,i,plan){
 const all=[]
 // Each pair must be an identical, explicitly unordered read on two nodes.
 // A longer run never relaxes ordering WITHIN either node or moves a write.
 for(let k=i;k<proof.length;k+=2){
  const [x,y]=proof.slice(k,k+2)
  if(![x,y].every(q=>q?.independent===true&&q.kind==='exec'&&passive(decode(plan,q))))break
  if(!x.command||x.command!==y.command||x.target===y.target)break
  if(all.length&&![x,y].every(z=>all.slice(0,2).some(p=>p.target===z.target)))break
  all.push(x,y)
 }
 return all
}
// Only classify a dependent branch when its source condition, predecessor,
// any retained read-only tail, and the cleanup boundary can all be verified.
// The preceding failure/unknown is never removed or converted into a pass.
import {hash} from './manual.mjs'
function condition(action,prev){
 const q=String(action||'').normalize('NFKC').replace(/\s+/g,'')
 if(/(?:即使|不论|无论|不管|不满足|未通过|不符合|无须|失败时|无需|不要求|不依赖|未满足|未达标|不成功|不成立|仍需|仍应|否则|或失败)/u.test(q))return false
 const m=q.match(/^(?:若|当|在|仅在|只有|如果|确认|待)?(?:上一步|前一步|前一项|前项|第(\d+)步)[^。；，,;]{0,10}?(?:满足|通过|符合|成功|达标|成立)(?:要求|预期|条件|检查|标准)?(?:后|才|方可|时|则|，再|,再)/u)
 return !!m&&(!m[1]||Number(m[1])===prev)
}
export function decisionEdge(plan,input,z,item,review,e,failed,ok,missing,target){
 const id=e.id,prev=id-1
 if(!target||hash(target)!==plan.index.sourceHash||hash(plan)!==input.sha||!condition(target.steps?.[id-1]?.action,prev))return null
 if(z.ops.length||z.issues.length||z.scope.flags.length||!z.scope.uid||review.operations!=='ok'||!input.cleanup)return null
 const j=review.checks.find(c=>c.id===id),cause=review.checks.find(c=>c.id===prev)
 if(!j||j.judgment!=='skipped'||!cause||!cause.finding?.trim())return null
 const unknown=cause.judgment==='unknown'&&missing.includes(prev)
 if(!unknown&&!(failed.includes(prev)&&cause.judgment==='counterexample'))return null
 if(!['not_met',...(unknown?['inconclusive']:[])].includes(item.business_outcome))return null
 const before=z.steps.find(q=>q.id===prev),next=z.steps.find(q=>q.id===id+1)
 if(!before?.found?.length||!next?.found?.length||before.missing.length||next.missing.length)return null
 const proof=plan.checks.find(p=>p.step===id)?.proof,init=decode(plan,proof?.[0])
 if(!['advance','change','write'].includes(init?.role)||!proof.slice(1).every(q=>passive(decode(plan,q))))return null
 if(decode(plan,plan.checks[id].proof[0])?.role!=='release')return null
 const rows=input.receipts.filter(r=>r.phase==='worker')
 const start=rows.findIndex(r=>r.command_id===before.found.at(-1))
 const stop=rows.findIndex(r=>r.command_id===next.found[0])
 const trusted=r=>ok(r)&&r.session_id===input.session
 if(start<0||stop<=start||stop-start-1!==e.found.length||!trusted(rows[stop]))return null
 const tail=rows.slice(start+1,stop)
 const byId=new Map(rows.map(r=>[r.command_id,r]))
 const refs=n=>item.steps.find(x=>x.step_index===n)?.evidence_command_ids||[]
 const supports=before.found.filter(k=>cause.receipts.includes(k)&&refs(prev).includes(k)&&trusted(byId.get(k))&&
   passive(decode(plan,byId.get(k)))&&identity(plan,byId.get(k))===z.scope.uid)
 if(!supports.length||!Array.isArray(j.receipts)||j.receipts.some(k=>!before.found.includes(k)&&!e.found.includes(k)))return null
 if(!tail.length){
  if(!supports.some(k=>j.receipts.includes(k))||refs(id).some(k=>!before.found.includes(k))||e.missing.length!==proof.length)return null
 }else{
  if(e.missing.length!==1||proof.length!==tail.length+1||hash(e.missing[0])!==hash(proof[0])||refs(id).length!==tail.length)return null
  if(!tail.some(r=>j.receipts.includes(r.command_id)))return null
  if(!tail.every((r,i)=>trusted(r)&&r.command_id===e.found[i]&&refs(id).includes(r.command_id)&&
    (j.receipts.includes(r.command_id)||cause.receipts.includes(r.command_id))&&
    passive(decode(plan,r))&&identity(plan,r)===z.scope.uid&&decode(plan,r)?.indexKey===decode(plan,proof[i+1])?.indexKey))return null
 }
 return {step:id,previous:prev,because:unknown?'unknown':'counterexample',evidence:supports,observed:e.found,cleanup:next.found[0]}
}

import {identity,select,trace} from './manual.mjs'
// A status poll can return "in progress" several times. Never consume intervening
// requests, a different command/subject, a completed page, or a reply outside this step.
export function pollCompletion(plan,work,cursor,ref,rule,ok){
 const first=work[cursor-1],p=decode(plan,rule)
 if(!first||!rule||p?.role!=='terminal'||!ref.includes(first.command_id)||
    decode(plan,first)?.indexKey!==p.indexKey||!ok(first)||select(plan,'window',first.stdout).length)return []
 const uid=identity(plan,first),more=[]
 if(!uid)return []
 for(const r of work.slice(cursor)){
  if(!ok(r)||r.session_id!==first.session_id||r.target!==first.target||r.kind!==first.kind||
   r.command!==first.command||r.seq!==first.seq+more.length+1||!ref.includes(r.command_id)||
   decode(plan,r)?.indexKey!==p.indexKey||identity(plan,r)!==uid)return []
  more.push(r.command_id)
  const windows=select(plan,'window',r.stdout)
  if(windows.length)return windows.length===1&&windows[0].begin<windows[0].finish?more:[]
 }
 return []
}
// The runtime already refuses any new active release after its first successful one.
export function releaseConflict(plan){
 const prior=trace(plan).filter(q=>q.role==='release')
 if(prior.length<2)return []
 return prior.slice(1).map(q=>({area:'cleanup',step:q.step,code:'release-after-closure'}))
}
