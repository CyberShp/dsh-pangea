import test from 'node:test'
import assert from 'node:assert/strict'
import { orderSessionLanes, linkedRiskFlows, reviewIdentity, sessionUnitReader, sessionLabels, traceEvents, nearestEvent, traceRisks, workflowColumns, useReviewCursor, stageLabel, stageMode } from '../src/run-coordination.js'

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
  const current={session_id:'current',agent_session_id:'one',status:'running',attempt_id:'a',action_ids:['choice']}
  const reader=(lanes=[lane],action=binding)=>sessionUnitReader(work,{actions:[action]},lanes,'a')
  assert.equal(reader()(current),'x')
  for(const patch of [{session_id:'earlier'},{agent_session_id:'another'},{attempt_id:'old'},{status:'exited'},{recording_error:'partial'}]){
    assert.equal(reader()({...current,...patch}),null)
  }
  assert.equal(reader([lane,lane])(current),null)
  assert.equal(reader([{...lane,history_pending:true}])(current),null)
  assert.equal(reader([lane],{...binding,execution_id:'different'})(current),null)
  assert.equal(reader([{...lane,segments:[{...segment,process_stopped:true}]}])(current),null)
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

test('remounting a review restores its event after reordering and counts only newly observed keys at the live head',()=>{
  const memory={}
  const draw=lanes=>useReviewCursor({useMemo:fn=>fn(),useState:value=>[value,()=>{}]},lanes,true,String,memory)
  const cursor=draw([first,last])
  cursor.pin(cursor.events[1])
  const arrival={...last,events:[
    {at_ms:12,seq:0,kind:'bound'},
    ...last.events,
    {at_ms:200,seq:2,kind:'prompt'},
    {at_ms:203,seq:3,kind:'turn_end'}
  ]}
  for(let i=0;i<2;i++) {
    const after=draw([arrival,first])
    assert.equal(after.added,2)
    assert.equal(after.fixed.key,cursor.events[1].key)
    assert.equal(after.label,'已固定')
  }
  const missing=draw([arrival])
  assert.equal(missing.fixed,undefined)
  assert.equal(missing.record,undefined)
  assert.equal(missing.time,'记录已超出范围')
  missing.follow()
  assert.equal(draw([arrival]).added,0)
  assert.equal(draw([arrival]).record.time,203)
})

test('review scope and event identity distinguish retries and never assign an action-only risk to an ambiguous turn',()=>{
  const scope=(id,turn,task='t')=>reviewIdentity('/work','/root',{task_id:task},{run_id:id,external_execution:{attempt_id:turn}})
  assert.notEqual(scope('r','1'),scope('r','2'))
  assert.notEqual(scope('r','1'),scope('r2','1'))
  assert.notEqual(scope('r','1'),scope('r','1','other'))
  const history=traceEvents([{...first,attempt_id:'old'},{...first,attempt_id:'new'}])
  assert.notEqual(history[0].key,history[2].key)
  const record=history[0]
  const retry={...record,event:{...record.event,execution_id:'another'}}
  const direct={action_id:'choice',execution_id:'a'}
  const foreign={...direct,attempt_id:'new'}
  assert.deepEqual(traceRisks([{action_id:'choice'},direct,foreign],record,[record,retry]),[direct])
})

test('risk tracing requires an explicit unique relationship and does not guess from titles, source locations or units',()=>{
  const a={flow_id:'alpha',unit_id:'u',branches:[{branch_id:'shared'}],source_record:{record_id:'source'}}
  const b={flow_id:'beta',unit_id:'v',branches:[{branch_id:'shared'},{branch_id:'single'}]}
  const risk={risk_id:'r',unit_id:'u',title:'alpha'}
  assert.deepEqual(linkedRiskFlows(risk,[a,b]),[])
  assert.deepEqual(linkedRiskFlows({...risk,linked_branch_ids:['shared']},[a,b]),[])
  assert.deepEqual(linkedRiskFlows({...risk,linked_flow_ids:['alpha'],linked_branch_ids:['shared']},[a,b]),[{flow:a,branch:a.branches[0]}])
  assert.deepEqual(linkedRiskFlows({...risk,source_record:{relates_to:['source']}},[a,b]),[{flow:a}])
  assert.deepEqual(linkedRiskFlows({...risk,linked_branch_ids:['single']},[a,b]),[{flow:b,branch:b.branches[1]}])
  a.branches[0].linked_risk_ids=['r']
  assert.deepEqual(linkedRiskFlows(risk,[a,b]),[{flow:a,branch:a.branches[0]}])
})

test('display identity survives reversed polls, partial history and insertion without leaking into another attempt',()=>{
  const one=orderSessionLanes({lanes:[last,first]})
  assert.deepEqual(one.timeline.lanes.map(row=>[row.session_id,row.displayIndex]),[['session-one',0],['session-two',1]])
  const newer={session_id:'earlier-recovered',events:[{seq:1,at_ms:50}]}
  const partial=orderSessionLanes({lanes:[newer,last]},one.numbers)
  assert.deepEqual(partial.timeline.lanes.map(row=>row.displayIndex),[1,2])
  assert.deepEqual(traceEvents(partial.timeline.lanes).map(row=>row.index),[2,1])
  const restored=orderSessionLanes({lanes:[newer,first,last]},partial.numbers)
  assert.deepEqual(restored.timeline.lanes.map(row=>row.session_id),['session-one','session-two','earlier-recovered'])
  assert.equal(orderSessionLanes({lanes:[last]}).timeline.lanes[0].displayIndex,0)
  assert.equal(Object.hasOwn(first,'displayIndex'),false)
  assert.equal(one.numbers.size,2)
})

test('a reciprocal risk and test case can open the corresponding diagram without inventing a branch',async()=>{
  const {sourceFirstProjection}=await import('../src/source-first-projection.js')
  const artifacts=['left','right'].map(unit_id=>({
    stage:'unit_analysis',action_id:unit_id,task:{unit_id},records:[
      {kind:'risk',record_id:'r',body:{risk_id:'R-01',title:'入口判断',linked_test_case_ids:['T-01']}},
      {kind:'flow',record_id:'f',body:{flow_id:'F-01',title:'校验响应',paths:[{path_id:'p',case_ids:['T-01']}]}},
      {kind:'test_case',record_id:'t',body:{case_id:'T-01',title:'校验失效',risk_refs:['R-01'],flow_refs:['F-01']}},
    ]
  }))
  const {risks,business_flows:flows,test_cases:cases}=sourceFirstProjection(artifacts)
  const risk=risks[1],flow=flows[1],example=cases[1]
  assert.deepEqual(linkedRiskFlows(risk,flows,cases),[{flow,viaCases:1}])
  assert.deepEqual(linkedRiskFlows(risk,flows,[example,example]),[])
  assert.deepEqual(linkedRiskFlows(risk,[...flows,flow],cases),[])
  assert.deepEqual(linkedRiskFlows(risk,flows,[{...example,linked_risk_ids:[risks[0].risk_id]}]),[])
  assert.deepEqual(linkedRiskFlows({...risk,linked_flow_ids:[flows[0].flow_id]},flows,cases),[{flow:flows[0]}])
  assert.deepEqual(linkedRiskFlows({...risk,linked_branch_ids:['unknown']},flows,cases),[])
})
