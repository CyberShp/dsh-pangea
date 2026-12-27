// Re-run the same isolated programs over the original frozen inputs. No model or network.
import {readFileSync as read,writeFileSync as write,existsSync as exists,readdirSync as ls} from 'node:fs'
import {resolveReadings,intact} from '../src/reading.mjs'
import * as extended from '../src/lineage.mjs'
import * as closer from '../src/closure-verdict.mjs'
import {inspect} from '../src/plan-gate.mjs'
import {analyze,seal} from '../src/proof-engine.mjs'
import {measure,summarize} from '../src/neutral-time.mjs'
import {businessView} from '../src/business-only.mjs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const json=p=>JSON.parse(read(p))
const lines=p=>exists(p)?read(p,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
const pure=x=>JSON.parse(JSON.stringify(x))
const h=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const failures=exists('results/chain-errors.json')?json('results/chain-errors.json'):{}
const all=[], out='results/recomputed.json'
const phases=process.argv.slice(2)
for(const phase of phases){
 for(const t of json(phase+'/manifest.json').trials){
  const d=phase+'/runs/'+t.id+'/',p=d+'experiment/'
  assert(exists(d+'exit.txt'))
  const data=k=>json(p+k+'.json')
  const target=data('target'),events=lines(p+'events.jsonl')
  const o={id:t.id,phase,plans:0,completed:false}
  for(const name of ls(p).filter(k=>/^check\d+\.json$/.test(k)).sort()){
   const key=name.slice(0,-5),plan=data(key+'.plan'),original=data(key)
   const chosen=ls(p).filter(k=>/^manual[0-9]+_[0-9]+\.resolution\.json$/.test(k)).map(q=>q.split('.')[0]).find(q=>h(data(q+'.resolution').index)===h(plan.index))
   assert(chosen,t.id+' no source resolution')
   const handbook=target.domain.toLowerCase()
   const materials=[{source:'本地/'+handbook+'/SKILL.md',text:read(d+'existing-skills/'+handbook+'/SKILL.md','utf8')}]
   let primary=exists(p+chosen+'_source.json')?data(chosen+'_source'):null
   if(exists(p+chosen+'.used.json')){
    if(exists(p+chosen+'_citation.json')){
     const retry=data(chosen+'_citation')
     const updated=data(chosen+'.used')
     if(h(updated)!==h(primary)){
      assert(updated.records.length===primary.records.length)
      for(const r of updated.records){
       const original=primary.records.find(x=>x.index===r.index)
       assert(r.effect===original.effect&&r.exact===original.exact&&r.operand===original.operand)
       if(h(original)!==h(r))assert(retry.records.some(e=>h(e)===h(r)))
      }
      primary=updated
     }
    }
    assert.deepEqual(primary,data(chosen+'.used'))
   }
   const dual=exists(p+chosen+'_contrast.json')?data(chosen+'_contrast'):null
   const fields=exists(p+chosen+'_operand.json')?data(chosen+'_operand'):null
   const resolved=resolveReadings(plan,target,materials,data(chosen),primary,dual,fields)
   assert.deepEqual(pure(resolved),data(chosen+'.resolution'))
   assert.deepEqual(resolved.index,plan.index)
   assert(intact(plan,target))
   {
    const k='matrix'+key.slice(5)+'_'
    const candidates=ls(p).filter(n=>n.startsWith(k)&&n.endsWith('.verified.json'))
    const label=candidates.find(v=>data(v.slice(0,-5)).stamp===plan.matrix.stamp)?.split('.')[0]
    assert(label)
    const result=extended.bindSources(target,plan,materials,exists(p+label+'.json')?data(label):{bindings:[],faults:[]})
    assert.deepEqual(result,plan.matrix)
    assert.deepEqual(result,data(label+'.verified'))
    o.checkedSlots=(o.checkedSlots||0)+result.slots.length
   }
   const res=inspect(target,plan,{checkTerms:true})
   assert.deepEqual(pure(res),original,t.id+' '+key)
   assert.equal(res.planHash,h(plan))
   o.plans++
  }
  const failed=failures[t.id]
  if(failed){
   assert.equal(failed.group,phase)
   assert.equal(failed.fault,'max_output_tokens')
   assert.equal(failed.modelExit,1)
   assert.equal(+read(d+'exit.txt','utf8'),failed.process)
   assert(!exists(p+'decision.json')&&!exists(p+'blocked.json')&&!exists(p+failed.alias+'.json'))
   assert.equal(events.find(x=>x.key===failed.alias+'.start').prompt_sha256,failed.prompt)
   assert(!events.some(x=>x.key===failed.alias+'.end'))
   const record=json(d+'audit/sample-warm/record.json')
   assert.equal(record.evidence_review?.final??null,failed.returned)
   assert.notEqual(failed.returned,'met')
   assert.equal(record.status,failed.service)
   o.failure={role:failed.alias,fault:failed.fault,issued:failed.issued,returned:failed.returned}
   if(failed.issued){
    const plan=data('frozen'),approval=data('approval'),source=data('source'),binding=data('binding')
    assert.equal(approval.sha,h(plan))
    assert.equal(source.sha,h(plan))
    assert.deepEqual(plan,data('check'+approval.attempts+'.plan'))
    assert(inspect(target,plan).ok)
    assert.equal(events.find(x=>x.key==='plan.frozen').sha,h(plan))
    assert.deepEqual(pure(seal(source)),binding)
    assert.deepEqual(pure(analyze(plan,source,binding)),data('structural'))
    const calc=measure(plan,source.receipts),facts=summarize(calc)
    assert.deepEqual(pure(calc),data('time'))
    assert.equal(h(data('closing').facts),h(facts))
    const marker=events.find(q=>q.key==='time.checked')
    assert(marker.parity&&marker.source===h(source.receipts)&&marker.recomputed===h(facts))
    assert.deepEqual(pure(extended.observeMatrix(plan,source,data('structural'))),data('field-evidence'))
    assert.equal(record.case_results[0].business_outcome,failed.returned)
    o.parity=true
   }else{
    assert(!exists(p+'source.json')&&!exists(p+'approval.json'))
    assert.equal(json(d+'audit/sample-warm/gateway.json').filter(x=>x.phase!=='preflight').length,0)
   }
   all.push(o)
   continue
  }
  if(exists(p+'blocked.json')){
   assert.equal(read(d+'exit.txt','utf8').trim(),'1')
   assert(!exists(p+'source.json'))
   assert.equal(json(d+'audit/sample-warm/gateway.json').filter(q=>q.phase!=='preflight').length,0)
   o.halt=data('blocked').code
  }else{
   assert(exists(p+'decision.json'),t.id+' no final or plan rejection')
   const plan=data('frozen'),approval=data('approval'),source=data('source'),binding=data('binding')
   const review=data('auditor'),result=data('decision'),record=json(d+'audit/sample-warm/record.json')
   const worker=record.case_results[0]
   const item={target_key:worker.target_key,business_outcome:result.raw,steps:worker.steps.map(({step_index,evidence_command_ids})=>({step_index,evidence_command_ids}))}
   assert.equal(read(d+'exit.txt','utf8').trim(),'0')
   const frozen=inspect(target,plan)
   assert(frozen.ok)
   assert.equal(approval.sha,h(plan));assert.equal(source.sha,h(plan))
   assert.deepEqual(plan,data('check'+approval.attempts+'.plan'))
   assert.equal(events.find(x=>x.key==='plan.frozen').sha,h(plan))
   assert.deepEqual(pure(seal(source)),binding)
   assert.deepEqual(pure(analyze(plan,source,binding)),data('structural'),t.id+' structural')
   const calc=measure(plan,source.receipts),facts=summarize(calc)
   assert.deepEqual(pure(calc),data('time'),t.id+' time')
   const parity=h(data('closing').facts)===h(facts)
   const log=events.find(x=>x.key==='time.checked')
   assert.equal(parity,log.parity);assert.equal(h(facts),log.recomputed)
   assert.equal(h(source.receipts),log.source)
   let final
   {
    const raw=data('initial-item')
    assert.deepEqual(raw.steps.map(({step_index,evidence_command_ids})=>({step_index,evidence_command_ids})),item.steps)
    assert.equal(raw.business_outcome,item.business_outcome)
    const observations=extended.observeMatrix(plan,source,data('structural'))
    assert.deepEqual(pure(observations),data('field-evidence'))
    const lock=closer.complete(plan,source,binding,review,raw,target,parity)
    assert.deepEqual(pure(lock),data('provisional'))
    const follow=exists(p+'follow.json')?data('follow'):null
    assert.equal(closer.readyForFollow(lock),!!follow)
    if(follow){
     const partial=businessView({target,initial:raw})
     assert.equal(!!partial,exists(p+'coverage-separate.json'))
     if(partial)assert.deepEqual(partial.retained,data('coverage-separate'))
    }
    final=closer.complete(plan,source,binding,review,raw,target,parity,follow)
    assert.equal(worker.business_outcome,final.final)
    o.fields=observations.rows.length
   }
   assert.deepEqual(pure(final),result,t.id+' decision')
   o.completed=true;o.parity=parity;o.result=final.final;o.worker=final.raw
   o.promptWaits=final.structure.channels.matches.reduce((a,b)=>a+(b.waits||[]).length,0)
   o.completions=final.structure.channels.matches.filter(b=>b.completion).length
  }
  all.push(o)
 }
}
write(out,JSON.stringify(all,null,2))
console.log({trials:all.length,verifiedPlans:all.reduce((a,x)=>a+x.plans,0),completed:all.filter(x=>x.completed).length,parityFailures:all.filter(x=>x.parity===false).map(x=>x.id),prompts:all.reduce((a,b)=>a+(b.promptWaits||0),0),closed:all.reduce((a,b)=>a+(b.completions||0),0)})
