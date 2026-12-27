// The first worker report is immutable. A reconsideration can only settle
// the single, previously unavailable host tail. All other failures survive.
import {intervalReview} from './interval-facts.mjs'
import {measure} from './neutral-time.mjs'
import {decide,seal} from './proof-engine.mjs'
import {finalCheck} from './post.mjs'
import {hash} from './manual.mjs'
import {confirmFields} from './lineage.mjs'
export const followText='你接手同一用例执行者在宿主回收之后的核对工作。只使用原用例、设备手册、预登记记录、执行者先前提交与实际回执。beforePending 逐项列出先前尚无定论或缺少证据的所有原步骤号。若先前疑问不限于宿主收尾，或最后一步仍有非宿主疑问，onlyHost 必须为 false。根据 first 和 later 合并审查，每步给一项，用实际 command_id 标注所有对应回执，最后一步列出主动回收、主动复查、宿主重试及宿主复查。不得用回收成功弥补业务证据。给出整例结论和理由。'
export const followSchema=(obj,arr,str,num)=>{
 const verdict={type:'string',enum:['met','not_met','inconclusive']}
 return obj({beforePending:arr(num),onlyHost:{type:'boolean'},steps:arr(obj({step:num,verdict,ids:arr(str),observed:str})),final:verdict,because:str})
}
function eligible(d){
 const z=d.structure
 return d.raw==='inconclusive'&&d.final==='inconclusive'&&d.business==='met'&&d.operations==='ok'&&d.fields?.ok&&
  !d.missing.length&&!d.failed.length&&!d.skipped.length&&!z.issues.length&&!z.ops.length&&!z.scope.flags.length&&
  z.post?.ok&&!d.gaps?.length&&d.temporal.ok
}
export function readyForFollow(d){return !!eligible(d)}
export function complete(plan,input,binding,audit,item,target,parity=true,follow=null){
 const initial=decide(plan,input,binding,audit,item,target)
 const fields=confirmFields(plan,input,initial,audit)
 const intervals=intervalReview(plan,measure(plan,input.receipts))
 if(!intervals.ok){fields.missing.push(...intervals.missing);fields.ok=false}
 const d={...initial,fields,intervals}
 const fail=reason=>({...d,follow:{reason,resolved:false}})
 if(!parity){d.structure.issues.push('unstable-closing-snapshot');d.final='inconclusive'}
 if(!fields.ok&&d.business==='met'){
  d.missing=[...new Set([...d.missing,...fields.missing.map(x=>x.step)])]
  d.business='inconclusive';d.final='inconclusive'
 }
 if(!follow)return d
 if(!eligible(d)||!parity||audit.uncovered.length||hash(seal(input))!==hash(binding))return fail('not-only-host')
 const last=finalCheck(plan,input)
 if(!last?.ok||follow.beforePending?.length!==1||follow.beforePending[0]!==last.step||follow.onlyHost!==true||
   follow.final!=='met'||!follow.because?.trim()||follow.steps.length!==plan.checks.length)return fail('other-open-question')
 const offered=new Set([...input.receipts.map(x=>x.command_id),...input.registrations.map(x=>x.event_id)])
 for(const step of plan.checks){
  const b=follow.steps.filter(s=>s.step===step.id),first=item.steps.find(s=>s.step_index===step.id)
  const final=audit.checks.filter(c=>c.id===step.id),matched=d.structure.steps.find(x=>x.id===step.id)
  if(b.length!==1||final.length!==1||final[0].judgment!=='proven'||!first||!matched?.found.length||matched.missing.length||
    b[0].verdict!=='met'||!b[0].observed.trim()||b[0].ids.some(x=>!offered.has(x))||
    !matched.found.every(id=>b[0].ids.includes(id)&&final[0].receipts.includes(id)&&
      (first.evidence_command_ids.includes(id)||id===last.receipt)))return fail('incomplete-step-'+step.id)
  if(step.id===last.step&&![last.active,last.cleanup,last.receipt].every(id=>b[0].ids.includes(id)&&final[0].receipts.includes(id)))return fail('lifecycle')
 }
 const second=decide(plan,input,binding,audit,{...item,business_outcome:follow.final},target)
 if(second.final!=='met')return fail('recheck')
 return {...d,final:second.final,follow:{resolved:true,reason:'only-host',previous:initial.final}}
}
