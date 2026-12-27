// Mixed evidence is a typed join. Host events NEVER produce device matches.
// One verified release may support its registration and active-release steps.
export function joinReferences({step,review,matched,source,structure,host,index,usable}){
 const ids=review?.receipts
 const fail=reason=>({ok:false,step:step?.id,reason,device:[],host:[]})
 if(!step||!Array.isArray(ids)||!ids.length)return fail('no-reference')
 const related=ids.filter(id=>matched.found.includes(id))
 if(!related.length||!related.some(id=>index.get(id)?.phase==='worker'&&usable(index.get(id))))return fail('no-step-device')
 const linked=[]
 for(const id of ids){
  const registrations=source.registrations.filter(r=>r.event_id===id)
  if(index.has(id)){
   if(registrations.length||!usable(index.get(id)))return fail('ambiguous-or-invalid-command')
   continue
  }
  if(registrations.length!==1||!id||ids.filter(k=>k===id).length!==1)return fail('unknown-or-ambiguous-event')
  if(structure.ops.length||structure.issues.length||!host.hostCompleted||matched.missing.length)return fail('incomplete-lifecycle')
  const [reg]=registrations, sweep=index.get(reg.executed_as)
  const fact=host.events.find(h=>h.event===id)
  if(reg.kind==='noop'||!reg.command||!fact?.matchingSuccess||!fact.afterWorker||!fact.reverseOrder||!fact.registeredBeforeUse||
     sweep?.session_id!==source.session||sweep.phase!=='cleanup'||sweep.command!==reg.command||
     sweep.target!==reg.target||sweep.exit_code!==0||!sweep.success||!usable(sweep))return fail('unverified-host-event')
  const owns=step.proof.some(p=>p.kind==='register-cleanup'&&p.command===reg.command&&p.target===reg.target)
  const release=step.proof.some(p=>p.kind==='exec'&&p.command===reg.command&&p.target===reg.target)&&
     related.some(cid=>{const r=index.get(cid);return r.phase==='worker'&&r.command===reg.command&&r.target===reg.target&&r.success&&r.exit_code===0})
  if(!owns&&!release)return fail('foreign-step')
  linked.push({event:id,confirmedBy:sweep.command_id,target:reg.target,command:reg.command,role:owns?'registration':'active-release'})
 }
 return {ok:true,step:step.id,device:related,host:linked}
}
