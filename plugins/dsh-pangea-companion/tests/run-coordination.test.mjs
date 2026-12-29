import test from 'node:test'
import assert from 'node:assert/strict'
import { sessionUnitReader, sessionLabels, traceEvents, nearestEvent, traceRisks, workflowColumns, useReviewCursor, stageLabel, stageMode } from '../src/run-coordination.js'

const first = { title:'analysis', session_id:'session-one', events:[
  { seq:1, at_ms:100, kind:'bound', action_id:'choice', execution_id:'a' },
  { seq:2, at_ms:100, kind:'prompt', action_id:'choice', execution_id:'a' },
] }
const last = { title:'analysis', session_id:'session-two', events:[
  { seq:1, at_ms:200, kind:'bound', action_id:'other', execution_id:'b' },
] }
const actions = [
  { action_id:'choice', task_id:'one', stage:'unit_analysis', binding_status:'bound' },
  { action_id:'other', task_id:'two', stage:'unit_analysis', binding_status:'bound' },
]
const workflow = {
  steps:[{stage:'planning'},{stage:'analyzing'},{stage:'reporting'},{stage:'complete'}],
  units:[{unit_id:'x', title:'核对结果'},{unit_id:'y', title:'发送消息'}], actions,
}

test('labels join execution IDs to the recorded action/task pair even with reordered units', () => {
  const execution = {actions:[{...actions[1],unit_id:'x'},{...actions[0],unit_id:'y'}]}
  const columns = workflowColumns(workflow,execution)
  assert.deepEqual(columns.map(column=>column.length),[1,2,1])
  assert.deepEqual(columns[1].map(node=>node.ids),[['other'],['choice']])
  assert.deepEqual([...sessionLabels([first,last],columns).values()],['发送消息','核对结果'])
  const mixed = {...last,segments:[{action_id:'choice'}]}
  assert.equal(sessionLabels([mixed],columns).get(mixed),'源码分析')
  const foreign = { actions:[{...actions[0],task_id:'foreign',unit_id:'x'}] }
  assert.equal(workflowColumns(workflow,foreign).flat().some(node=>node.ids.length),false)
  assert.equal(workflowColumns(workflow).flat().some(node=>node.ids.length),false)
  assert.equal(workflow.actions[0].unit_id,undefined)
  assert.deepEqual(workflowColumns(null),[])
})

test('history excludes missing times and distinguishes events recorded in the same millisecond', () => {
  const events = traceEvents([last,{...first,events:[...first.events,{at_ms:null}]}])
  assert.equal(events.length,3)
  assert.equal(new Set(events.map(row=>row.key)).size,3)
  assert.equal(nearestEvent(events,10),events[0])
  assert.equal(nearestEvent(events,100),events[0])
  assert.equal(nearestEvent(events,170),events[2])
  assert.equal(nearestEvent(events,300),events[2])
  assert.equal(nearestEvent([],100),undefined)
  const matching = { source_record:{ action_id:'choice', execution_id:'a' } }
  assert.deepEqual(traceRisks([{action_id:'choice',execution_id:'b'},matching,{action_id:'unknown'}],events[0]),[matching])
  assert.deepEqual(traceRisks([matching],null),[])
  assert.doesNotMatch(stageLabel('running',true),/^执行中$/)
})

test('keyboard, hover and live updates keep a pinned event distinct from the live head', () => {
  const slots = []
  let index
  const React = {
    useState(initial) {
      const i=index++
      return [slots[i] ?? initial, value=>{slots[i]=value}]
    },
    useMemo: fn=>fn(),
  }
  const render = (lanes=[first,last])=>{
    index=0
    return useReviewCursor(React,lanes,true,String)
  }
  const key = key=>render().keyDown({key,preventDefault(){}})
  assert.equal(render().label,'实时')
  key('Home')
  assert.equal(render().position,0)
  key('ArrowRight')
  const pinned=render().record
  assert.equal(render().position,1)
  assert.equal(pinned.time,100)
  render().preview(render().events[2])
  assert.equal(render().label,'预览')
  assert.equal(render().fixed.key,pinned.key)
  render().preview(null)
  assert.equal(render().record.key,pinned.key)
  const extra = {...last,events:[...last.events,{seq:2,at_ms:400}]}
  assert.equal(render([extra,first]).record.key,pinned.key)
  assert.equal(render([extra]).time,'记录已超出范围')
  key('Escape')
  assert.equal(render([extra,first]).record.time,400)
})

test('a recorded action never animates when the execution has stopped or is stale', () => {
  for (const status of ['running','active','in_progress']) {
    assert.equal(stageMode(status,false,true),'live')
    assert.equal(stageMode(status,false,false),'muted')
    assert.equal(stageMode(status,true,true),'muted')
    assert.equal(stageLabel(status,true),'上次执行中')
  }
  assert.equal(stageMode('accepted',false,false),'done')
  assert.equal(stageMode('paused',false,false),'attention')
  assert.equal(stageLabel('settled',false),'结果待接收')
})


test('dispatched units require their own open execution interval, even when another unit is live', () => {
  const execution = {actions:[{...actions[1],unit_id:'x'},{...actions[0],unit_id:'y'}]}
  const work = {...workflow,units:workflow.units.map(unit=>({...unit,status:'dispatched'}))}
  const status = segments => workflowColumns(work,execution,[{segments}])[1].map(item=>stageLabel(item.status,false))
  const segment = {action_id:'choice',start_at_ms:100,status:'running'}
  assert.deepEqual(status([]),['已派发','已派发'])
  assert.deepEqual(status([segment]),['已派发','执行中'])
  assert.deepEqual(status([{...segment,process_stopped:true}]),['已派发','已派发'])
  assert.deepEqual(status([{...segment,end_at_ms:101}]),['已派发','已派发'])
  assert.deepEqual(status([{...segment,action_id:'not-ours'}]),['已派发','已派发'])
})


test('session filters resolve only unambiguous unit links, using the same bindings as the graph', () => {
  const bound = {...actions[0],unit_id:'y'}
  const other = {...actions[1],unit_id:'x'}
  const read = sessionUnitReader(workflow,{actions:[other,bound]})
  assert.equal(read({action_ids:['choice']}),'y')
  assert.equal(read({action_ids:['choice','choice']}),'y')
  assert.equal(read({action_ids:['choice','other']}),null)
  assert.equal(read({action_ids:['choice','unknown']}),null)
  assert.equal(read({unit_id:'by-session',action_ids:['other']}),'by-session')
  assert.equal(read({action_ids:[]}),null)
  const foreign = {...bound,task_id:'another'}
  assert.equal(sessionUnitReader(workflow,{actions:[foreign]})({action_ids:['choice']}),null)
  assert.equal(sessionUnitReader(workflow,{actions:[foreign,bound]})({action_ids:['choice']}),null)
  assert.equal(sessionUnitReader({actions:[{...bound,binding_status:'unbound',unit_id:null}]},{actions:[bound]})({action_ids:['choice']}),null)
  assert.equal(read(null),null)
})

test('a live analysis turn does not have to wait for the first notes write', () => {
  const pending={...actions[0],status:'dispatched',binding_status:'pending'}
  const work={...workflow,actions:[pending],units:workflow.units.map(u=>({...u,status:'dispatched'}))}
  const binding={...pending,unit_id:'x',execution_id:'now'}
  const segment={status:'running',execution_id:'now',action_id:pending.action_id,start_at_ms:201}
  const lane={session_id:'current',agent_session_id:'one',history_status:'recorded',segments:[segment]}
  const map=(lanes=[lane],rows=[binding],state=work)=>workflowColumns(state,{actions:rows},lanes)[1].map(n=>n.status)
  const sent=['dispatched','dispatched']
  assert.deepEqual(map(),['running','dispatched'])
  assert.deepEqual(map([]),sent)
  assert.deepEqual(map([{...lane,history_pending:true}]),sent)
  assert.deepEqual(map([{...lane,history_status:'partial'}]),sent)
  assert.deepEqual(map([{...lane,agent_session_id:'different'}]),sent)
  assert.deepEqual(map([lane,{...lane,session_id:'stale'}]),sent)
  assert.deepEqual(map([{...lane,segments:[{...segment,process_stopped:true}]}]),sent)
  assert.deepEqual(map([{...lane,segments:[{...segment,end_at_ms:280}]}]),sent)
  assert.deepEqual(map([lane],[binding,{...binding,unit_id:'y'}]),sent)
  for(const change of [{execution_id:'prior'}, {task_id:'different'}, {stage:'targeted_closure'}, {status:'settled'}, {execution_id:null}]) {
    assert.deepEqual(map([lane],[{...binding,...change}]),sent)
  }
  assert.deepEqual(map([lane],[binding],{...work,actions:[{...pending,binding_status:'not_delivered'}]}),sent)
  assert.equal(sessionUnitReader(work,{actions:[binding]})({action_ids:['choice']}),null)
  assert.equal(pending.unit_id,undefined)
})

test('assignment and receipt are distinct from an executing pulse and stop with the run', () => {
  for(const [status,mode] of [['dispatched','sent'],['settled','settled']]){
    assert.equal(stageMode(status,false,true),mode)
    assert.equal(stageMode(status,false,false),'muted')
    assert.equal(stageMode(status,true,true),'muted')
  }
})

test('the current turn can finish before the result lands, without going back to sent', () => {
  const action={...actions[0],status:'dispatched'}
  const work={...workflow,actions:[action],units:workflow.units.map(unit=>({...unit,status:'dispatched'}))}
  const binding={...action,execution_id:'latest',unit_id:'y'}
  const segment={action_id:'choice',execution_id:'latest',status:'finished',start_at_ms:1,end_at_ms:4,end_source:'recorded_execution_event'}
  const lane={session_id:'active',agent_session_id:'one',history_status:'recorded',segments:[segment]}
  const status=(changes={},laneChanges={},ticking=false)=>{
    const rows=[{...lane,segments:[{...segment,...changes}],...laneChanges}]
    return workflowColumns(work,{actions:[binding]},rows,ticking)[1].map(node=>stageLabel(node.status,false))
  }
  assert.deepEqual(status(),['已派发','执行结束'])
  assert.deepEqual(status({}, {}, true),['已派发','执行结束'])
  const sent=['已派发','已派发']
  assert.deepEqual(status({execution_id:'old'}),sent)
  assert.deepEqual(status({action_id:'other'}),sent)
  assert.deepEqual(status({status:'paused'}),sent)
  assert.deepEqual(status({end_at_ms:0}),sent)
  assert.deepEqual(status({end_source:null}),sent)
  assert.deepEqual(status({status:'running',end_at_ms:null}),sent)
  assert.deepEqual(status({},{agent_session_id:'another'}),sent)
  assert.deepEqual(status({},{history_status:'partial'}),sent)
  assert.deepEqual(status({},{history_pending:true}),sent)
})
