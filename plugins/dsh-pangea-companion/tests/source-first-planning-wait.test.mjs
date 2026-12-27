import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setImmediate as flush } from 'node:timers/promises'
import { createSourceFirstAcpRun } from '../src/source-first-acp.js'

const done = {stopReason:'completed', protocolStopReason:'end_turn'}
async function fixture(t, {beforeSend = false, saved = false, active = false, unconfirmed = false} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'planning-wait-'))
  const controller = new AbortController()
  const events = [], prompts = []
  const entered = Promise.withResolvers(), release = Promise.withResolvers()
  const response = Promise.withResolvers()
  let paused = false, cancels = 0, settled = 0, now = 0, reads = 0
  t.mock.timers.enable({apis:['setInterval','setTimeout']})
  t.mock.method(performance, 'now', () => now)
  const tick = async ms => { now += ms; t.mock.timers.tick(ms); await flush() }
  const task = {action_id:'run:plan',action:'dispatch_agent',stage:'unit_planning',role:'planning'}
  const diagnostics = {activeToolCount:0,toolCalls:0,promptPending:false}
  const worker = {
    id:'planner',remoteSessionId:'original',result:Promise.resolve(done),
    readDiagnostics:()=>({...diagnostics}),dispose:async()=>{},
    continuePrompt(content) {
      prompts.push(content[0].text)
      if (prompts.length>1) { diagnostics.toolCalls++; return Promise.resolve(done) }
      Object.assign(diagnostics,{promptPending:true,activeToolCount:active?1:0,toolCalls:7,
        lastToolId:'tool7',lastToolStatus:active?'in_progress':'completed',lastToolFinishedAt:active?null:1})
      entered.resolve()
      return response.promise
    },
    async cancelTurn() {
      cancels++
      if (!prompts.length) return {confirmed:true,outcome:done} // previous handshake
      if (unconfirmed) return {confirmed:false}
      diagnostics.promptPending=false
      const outcome={stopReason:'aborted',protocolStopReason:'cancelled'}
      response.resolve(outcome)
      return {confirmed:true,outcome}
    }
  }
  const run=createSourceFirstAcpRun({
    providerId:'pangea-opencode',parent:{id:'test'},cwd:root,dataRoot:root,runId:'run',signal:controller.signal,
    progressPolicy:beforeSend ? {readyIdleMs:660000}:undefined,
    pangeaAcp:{start:async()=>worker},
    runner:async({args})=>{
      if(args[1]==='execution' && args.includes('paused'))paused=true
      if(args[1]==='next')return {run_id:'run',workflow_version:'source-first-v1',actions:settled||paused?[]:[task],lifecycle_status:settled?'complete':'running'}
      if(args[1]==='settle'){settled++;return {accepted_revisions:{[task.action_id]:2}}}
      if(args[0]==='task-open')return {task:{}}
      if(args[0]==='result-read'){reads++;return {revision:saved?2:1,completion_complete:saved,completion_declared_revision:saved?2:null}}
      return {}
    },
    onEvent:async e=>{
      events.push(e)
      if(beforeSend && e.stage==='source_first_acp_request'&&e.status==='start'){
        entered.resolve(); await release.promise
      }
    }
  })
  t.after(async()=>{release.resolve();response.resolve(done);controller.abort();await run.result.catch(()=>{});await run.dispose();await rm(root,{recursive:true,force:true})})
  await Promise.race([entered.promise,run.result.then(()=>assert.fail('expected a planning prompt'))])
  await flush()
  await tick(1000) // observe the last tool update
  return {run,events,prompts,tick,release,response,diagnostics,stats:()=>({cancels,settled,reads})}
}

test('slow host bookkeeping cannot cancel a previous turn or authorize another dispatch',async t=>{
  const f=await fixture(t,{beforeSend:true})
  await f.tick(601000)
  assert.equal(f.stats().cancels,0)
  assert.equal(f.prompts.length,0)
  f.release.resolve();f.response.resolve(done)
  await f.run.result
  assert.equal(f.prompts.length,1)
  assert.equal(f.stats().settled,1)
})

for (const gap of [154331,156448]) test('quiet planner reports its last known tool state without interrupting a '+gap+' ms gap',async t=>{
  const f=await fixture(t)
  await f.tick(61000)
  const warning=f.events.find(e=>e.stage==='source_first_waiting')
  assert.equal(warning?.last_tool_id,'tool7')
  assert.equal(warning?.phase,'after_tool')
  assert.equal(warning?.active_tool_count,0)
  await f.tick(gap-61000)
  f.response.resolve(done)
  await f.run.result
  assert.deepEqual(f.stats(),{cancels:0,settled:1,reads:0})
  assert.equal(f.prompts.length,1)
})

for (const saved of [true,false]) test('quiet planner with confirmed cancellation checks the saved revision, complete='+saved,async t=>{
  const f=await fixture(t,{saved})
  await f.tick(430348)
  assert.equal(f.stats().cancels,1)
  await f.run.result
  assert.equal(f.stats().settled,1)
  assert.equal(f.stats().reads,1)
  assert.equal(f.prompts.length,saved?1:2)
  if(!saved)assert.match(f.prompts[1],/先 result-read/)
})

test('long-running tool does not enter the shorter post-tool window',async t=>{
  const f=await fixture(t,{active:true})
  await f.tick(430348)
  assert.equal(f.stats().cancels,0)
  f.diagnostics.activeToolCount=0;f.diagnostics.lastToolStatus='completed'
  f.response.resolve(done)
  await f.run.result
  assert.equal(f.stats().settled,1)
})

test('unknown cancellation outcome never resends or settles even a declared plan',async t=>{
  const f=await fixture(t,{unconfirmed:true,saved:true})
  await f.tick(430348)
  assert.equal(f.stats().cancels,1)
  await f.tick(31000)
  assert.ok((await f.run.result).attentionRequired)
  assert.equal(f.stats().settled,0)
  assert.equal(f.prompts.length,1)
})

test('expired dispatch fence cannot send a late business prompt or settle the handshake', async t=>{
  const f=await fixture(t,{beforeSend:true})
  const expired=assert.rejects(f.run.result,/尚未发送/)
  await f.tick(661000)
  await expired
  f.release.resolve()
  await flush()
  assert.equal(f.prompts.length,0)
  assert.deepEqual(f.stats(),{cancels:0,settled:0,reads:0})
})

test('unconfirmed tool evidence prevents an automatic re-send even with zero active tools',async t=>{
  const f=await fixture(t)
  f.diagnostics.toolLifecycle={unaccepted_tool_events:1}
  await f.tick(430348)
  assert.equal(f.stats().cancels,0)
  await f.tick(180000)
  assert.ok((await f.run.result).attentionRequired)
  assert.equal(f.prompts.length,1)
  assert.equal(f.stats().settled,0)
})
