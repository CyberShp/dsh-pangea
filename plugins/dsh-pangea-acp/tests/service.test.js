import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync,existsSync,readFileSync,rmSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createAcpService } from '../src/index.js'

const id='pangea-opencode'
const prompt=text=>[{type:'text', text}]
function setup(t, mode='normal', options={}) {
  const cwd=mkdtempSync(join(tmpdir(),'acp-service-'))
  const log=join(cwd,id+'.jsonl')
  const service=createAcpService({...options,providers:[{
    providerName:id,command:process.execPath,disposeEofGraceMs:200,disposeGraceMs:200,
    args:[join(import.meta.dirname,'peer.mjs'),cwd,id,mode]
  }]})
  const rows=()=>existsSync(log) ? readFileSync(log,'utf8').trim().split('\n').map(JSON.parse) : []
  const prompts=()=>rows().filter(x=>x.method==='session/prompt')
  t.after(async()=>{await service.dispose();rmSync(cwd,{recursive:true,force:true})})
  const request={cwd,signal:AbortSignal.timeout(5000),agentOptions:{model:'fixture/test'}}
  return {service,rows,prompts,request}
}

test('open is silent, discovery is prompt-free and original session survives a child restart', async t=>{
  const {service:s,request,prompts,rows}=setup(t)
  assert.equal(s.getProvider(id),s.getProvider(id))
  assert.equal((await s.discoverModels(id,request)).models.length,2)
  const w=await s.open(id,request)
  await w.ready
  assert.equal(prompts().length,0)
  assert.equal((await w.prompt(prompt('go'))).output[0].text,id+'|fixture/test|1|go')
  const resume={remoteSessionId:w.remoteSessionId, taskId:w.id}
  await assert.rejects(s.resume(id,{...request,resume}),/active owner/)
  assert.equal(rows().filter(r=>r.method==='session/load').length,0)
  assert.equal((await w.stopExecution()).processTreeStopped,true)
  const next=await s.resume(id,{...request,resume})
  assert.equal(prompts().length,1)
  assert.equal((await next.continuePrompt(prompt('done'))).output[0].text,id+'|fixture/test|2|done')
  assert.equal(next.readDiagnostics().activeToolCount,0)
  await next.dispose()
  assert.equal(s.status().active,0)
  assert.notEqual(prompts()[0].child,prompts()[1].child)
  assert.deepEqual(prompts().map(x=>x.id),[resume.remoteSessionId,resume.remoteSessionId])
})
test('late cleanup of the old worker cannot release the resumed session',async t=>{
  const {service:s,request,rows}=setup(t)
  const old=await s.open(id,request)
  const resume={remoteSessionId:old.remoteSessionId,taskId:old.id}
  assert.equal((await old.stopExecution()).processTreeStopped,true)
  const current=await s.resume(id,{...request,resume})
  for (const cleanup of [()=>old.dispose(),()=>old.stopExecution()]) {
    await cleanup()
    await assert.rejects(s.resume(id,{...request,resume}),/active owner/)
    assert.equal(s.status().active,1)
    assert.equal(rows().filter(r=>r.method==='session/load').length,1)
  }
  await current.dispose()
  const next=await s.resume(id,{...request,resume})
  await next.dispose()
  assert.equal(s.status().active,0)
})
test('binding failure or duplicate identity cannot reach the first business prompt',async t=>{
  const {service:s,request,prompts}=setup(t,'duplicate')
  const direct={...request,prompt:prompt('once')}
  await assert.rejects(s.start(id,{...direct,beforeFirstPrompt(){throw Error('binding refused')}}),/binding refused/)
  assert.equal(prompts().length,0)
  const w=await s.start(id,{...direct,beforeFirstPrompt:async binding=>{
    assert.ok(binding.id && binding.processId>0 && binding.remoteSessionId)
    await wait(5)
    assert.equal(prompts().length,0)
  }})
  await w.result
  await assert.rejects(s.start(id,direct), /active owner/)
  assert.equal(prompts().length,1)
  await w.dispose()
})
test('a live tool blocks the next turn, even after end_turn',async t=>{
  const {service:s,request,prompts}=setup(t)
  const w=await s.start(id,{...request,prompt:prompt('dangling')})
  assert.equal((await w.result).protocolStopReason,'end_turn')
  await assert.rejects(w.continuePrompt(prompt('never')), {code:'ACP_CONTINUATION_NOT_IDLE'})
  assert.equal(prompts().length,1)
  assert.equal((await w.quiesceForRecovery()).confirmed,true)
  await assert.rejects(w.continuePrompt(prompt('never')),/stopped/)
})
test('reject overlapping turns, confirm cancellation and close idempotently',async t=>{
  const {service:s,request,prompts}=setup(t)
  const w=await s.start(id,{...request,prompt:prompt('hold')})
  await assert.rejects(w.continuePrompt(prompt('double')),{code:'ACP_CONTINUATION_NOT_IDLE'})
  const cancelled=await w.cancelTurn()
  assert.equal(cancelled.confirmed,true)
  assert.equal((await w.result).stopReason,'aborted')
  assert.equal(prompts().length,1)
  await Promise.all([s.dispose(),s.dispose()])
  assert.equal(s.status().active,0)
  await assert.rejects(s.start(id,request),/draining/)
})
for(const mode of ['no-load','wrong']) test('no silent replacement on restore: '+mode,async t=>{
  const {service:s,request,rows,prompts}=setup(t,mode)
  const w=await s.open(id,request)
  const resume={taskId:w.id,remoteSessionId:w.remoteSessionId}
  await w.dispose()
  await assert.rejects(s.resume(id,{...request,resume}),mode==='no-load'? /未声明支持恢复/ : /其他会话/)
  assert.equal(rows().filter(r=>r.method==='session/new').length,1)
  assert.equal(prompts().length,0)
})
test('drain cancels a pending initialization and disables reentrant start',async t=>{
  const {service:s,request,rows}=setup(t,'hang')
  const startup=s.open(id,request)
  const rejected=assert.rejects(startup,/abort|stopping|cancel/i)
  for(let i=0;i<100 && !rows().length;i++) await wait(10)
  assert.equal(rows()[0].method,'initialize')
  assert.equal(s.status().starting,1)
  const drain=s.drain()
  await assert.rejects(s.open(id,request),/draining/)
  await Promise.all([drain,rejected])
  assert.equal(s.status().starting,0)
  assert.equal(s.status().active,0)
})
test('a halt during startup prevents dispatch, with no policy or provider fallback',async t=>{
  let frozen=false
  const admission={assertOpen(){if(frozen) throw Error('frozen')},registerParticipant(){return ()=>{}}}
  const {service:s,request,prompts}=setup(t,'normal',{admission})
  await assert.rejects(s.open('unavailable',request),/unavailable/)
  await assert.rejects(s.start(id,{...request,prompt:prompt('x'),pangeaAnalysis:{},scratchDirectory:request.cwd}),/policy/)
  await assert.rejects(s.start(id,{...request,prompt:prompt('x'),beforeFirstPrompt(){frozen=true}}),/frozen/)
  assert.equal(prompts().length,0)
})

test('duplicate usage and configuration are recorded but only changed usage and thought chunks renew progress',async t=>{
  const {service,request}=setup(t)
  let now=Date.now()
  const history=[]
  const worker=await service.open(id,{...request,onSessionEvent(event){
    if(event.type!=='session_update') return
    now+=5
    queueMicrotask(()=>history.push(worker.readDiagnostics().lastActivityAt))
  }})
  t.mock.method(Date,'now',()=>now)
  for (let i=0;i<2;i++){
    const start=now
    history.length=0
    const result=await worker.prompt(prompt('metadata'))
    assert.equal(result.protocolStopReason,'end_turn')
    assert.deepEqual(history.map(at=>at-start),[5,10,10,10,25,30,35])
    assert.equal(worker.readDiagnostics().contextUsage.used,100)
  }
  await worker.dispose()
})

function verification(request, verificationEffort='low') {
  const scratchDirectory=join(request.cwd,'核验 scratch')
  return {...request, scratchDirectory, prompt:prompt('done'),
    agentOptions:{...request.agentOptions,verificationEffort},
    pangeaVerificationMcp:{name:'liveverify',command:process.execPath,env:[],
      args:[join(request.cwd,'live-verification-mcp.mjs'),'--config',join(scratchDirectory,'.gateway.json')]}}
}

test('live verification chooses the model before setting effort, with one prompt and a confirmed exit',async t=>{
  const {service,request,rows}=setup(t,'verify-normal')
  const events=[]
  const worker=await service.start(id,{...verification(request),onSessionEvent:e=>events.push(e.type)})
  await worker.result
  await worker.dispose()
  assert.deepEqual(rows().map(r=>r.method),['initialize','session/new','session/set_config_option','session/set_config_option','session/prompt'])
  assert.deepEqual(rows()[1].mcp,['liveverify'])
  assert.deepEqual(rows().filter(r=>r.configId).map(r=>[r.configId,r.value]),[['llm','fixture/test'],['effort','low']])
  const diag=worker.readDiagnostics()
  assert.equal(diag.model,'fixture/test')
  assert.equal(diag.verificationEffortRequested,'low')
  assert.equal(diag.verificationEffortActual,'low')
  assert.equal(diag.verificationEffortStatus,'applied')
  assert.deepEqual(events.filter(e=>['session_bound','prompt','turn_end','process_exit'].includes(e)),
    ['session_bound','prompt','turn_end','process_exit'])
  assert.equal(service.status().active,0)
})

test('unsupported or already selected live efforts send no extra configuration request',async t=>{
  const {service,request,rows}=setup(t,'verify-normal')
  for (const [model,level,status,actual] of [
    ['fixture/default','low','unsupported',null],
    ['fixture/test','high','unsupported','medium'],
    ['fixture/test','medium','applied','medium']
  ]) {
    const worker=await service.start(id,verification({...request,agentOptions:{model}},level))
    await worker.result
    const diag=worker.readDiagnostics()
    assert.equal(diag.verificationEffortRequested,level)
    assert.equal(diag.verificationEffortStatus,status)
    assert.equal(diag.verificationEffortActual,actual)
    await worker.dispose()
  }
  assert.equal(rows().some(r=>r.configId==='effort'),false)
})

test('skill learning ignores verification preferences and does not relax explicit reasoning settings',async t=>{
  const {service,request,rows}=setup(t,'verify-normal')
  const live=verification(request)
  const worker=await service.start(id,{...live,pangeaVerificationMcp:undefined})
  await worker.result
  assert.equal(worker.readDiagnostics().verificationEffortStatus,undefined)
  await worker.dispose()
  await assert.rejects(service.start(id,{...live,agentOptions:{...live.agentOptions,reasoningEffort:'high'}}),
    /does not support requested reasoning effort/)
  assert.equal(rows().some(r=>r.configId==='effort'),false)
})

test('an ignored verification effort reports the active level as unconfirmed',async t=>{
  const {service,request}=setup(t,'verify-ignore')
  const worker=await service.start(id,verification(request))
  await worker.result
  assert.equal(worker.readDiagnostics().verificationEffortStatus,'unconfirmed')
  assert.equal(worker.readDiagnostics().verificationEffortActual,'medium')
  await worker.dispose()
})

test('changing the model during verification effort setup prevents the first prompt',async t=>{
  const {service,request,prompts}=setup(t,'verify-switch')
  await assert.rejects(service.start(id,verification(request)),/model changed/)
  assert.equal(prompts().length,0)
  assert.equal(service.status().active,0)
})

test('an explicit legacy MCP rejection falls back only at startup and does not replay the prompt',async t=>{
  const {service,request,rows,prompts}=setup(t,'verify-legacy-mcp')
  const worker=await service.start(id,verification(request))
  await worker.result
  assert.equal(worker.readDiagnostics().verificationMcpFallback,true)
  assert.equal(worker.readDiagnostics().verificationEffortStatus,'applied')
  assert.deepEqual(rows().filter(r=>r.method==='session/new').map(r=>r.mcp),[['liveverify'],[]])
  assert.equal(prompts().length,1)
  await worker.dispose()
})

test('legacy model selection discards the previous model’s thought levels',async t=>{
  const {service,request,rows}=setup(t,'verify-legacy-model')
  const worker=await service.start(id,verification(request))
  await worker.result
  assert.deepEqual(rows().map(r=>r.method),['initialize','session/new','session/set_model','session/prompt'])
  assert.equal(worker.readDiagnostics().model,'fixture/test')
  assert.equal(worker.readDiagnostics().verificationEffortStatus,'unsupported')
  assert.equal(worker.readDiagnostics().verificationEffortActual,null)
  await worker.dispose()
})
