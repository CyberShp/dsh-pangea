import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createSourceFirstAcpRun } from '../src/source-first-acp.js'

// A declared revision can still have been rejected by Graph. Only a new repair
// request should invalidate the usual shortcut for a previously saved result.
for (const mode of ['required', 'dispatched', 'none']) {
  test('resume original closure with a saved completion and repair status ' + mode, async t => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'saved-closure-'))
    t.after(() => rm(dataRoot, { recursive: true, force: true }))
    const runId = 'same-session', taskId = 'original', remoteSessionId = 'bound'
    const actionId = runId + ':closure:unit-0001'
    const dir = path.join(dataRoot, 'runs', runId)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'acp-workers.json'), JSON.stringify({runId,workers:{
      [taskId]:{providerId:'pangea-opencode', remoteSessionId, quiescent:true, last_prompt_action_id:actionId},
    }}))
    const action={action_id:actionId, task_id:taskId, stage:'targeted_closure', role:'closure', action:'continue_agent',
      repair_status:mode, ...(mode==='none'?{}:{pending_repair:{attempt:1,error:{code:'INVALID_SOURCE',message:'correct missing source'}}})}
    const controller=new AbortController(), prompts=[]
    let starts=0, settled=0
    const run=createSourceFirstAcpRun({cwd:dataRoot,dataRoot,runId,providerId:'pangea-opencode',parent:{}, signal:controller.signal,
      runner:async ({args})=>{
        if(args[0]==='task-open')return {task:{}}
        if(args[0]==='result-read')return {revision:3, completion_complete:true,completion_declared_revision:3}
        if(args[1]==='next')return {run_id:runId,workflow_version:'source-first-v1',review_policy:'enabled',
          lifecycle_status:settled?'complete':'running',actions:settled?[]:[action]}
        if(args[1]==='settle'){settled++;return {accepted_revisions:{[actionId]:prompts.length?4:3}}}
        return {}
      },
      pangeaAcp:{start:async (provider,request)=>{
        starts++
        assert.equal(provider,'pangea-opencode')
        assert.deepEqual(request.resume,{taskId,remoteSessionId})
        return {id:taskId,remoteSessionId,readDiagnostics:()=>({activeToolCount:0,toolCalls:prompts.length}),
          continuePrompt:async content=>{prompts.push(content[0].text);return {stopReason:'completed',protocolStopReason:'end_turn'}},
          dispose:async()=>{}}
      }},
    })
    try{
      const result=await run.result
      assert.equal(result.stopReason,'completed')
      assert.equal(starts,1)
      assert.equal(settled,1)
      assert.equal(prompts.length,mode==='required'?1:0)
      if(mode==='required')assert.match(prompts[0],/correct missing source/)
    }finally{controller.abort();await run.dispose()}
  })
}
