// Session history and workflow state have independent clocks. Only link
// records by their real action IDs. Do not invent durations or causal edges.
const stageNames = {
  preparing:'冻结输入', planning:'任务规划', analyzing:'源码分析', reviewing:'交叉复核',
  closing:'定向修正', reporting:'生成报告', complete:'结束',
}
const stageByAction = {
  source_first_plan:'planning', unit_planning:'planning', unit_analysis:'analyzing',
  independent_review:'reviewing', comparison_review:'reviewing', targeted_closure:'closing', report:'reporting',
}
const roles = {
  planning:'任务规划', analysis:'源码分析', analyzing:'源码分析', review:'复核', reviewing:'复核',
  reporting:'生成报告', reporter:'报告整理', worker:'执行单元', planner:'规划', reviewer:'复核', assistant:'助手',
  independent_review:'独立复核', comparison_review:'对照复核', targeted_closure:'定向修正', unit_analysis:'单元分析',
}
const list = value => Array.isArray(value) ? value : []
const logBatch = 36
export function laneName(lane) {
  return Object.hasOwn(roles,lane.title) ? roles[lane.title] : lane.title === lane.agent_session_id ? 'Agent 会话' : lane.title || 'Agent'
}
// The server lists the most recently updated session first. Keep a number
// for each observed ID for this review only. A temporarily missing lane must
// not lend its colour or number to the next worker. Store no transcript data.
export function orderSessionLanes(timeline,previous) {
  const numbers=new Map(previous)
  if(!Array.isArray(timeline?.lanes))return {timeline,numbers}
  const startOf=lane=>{
    let start=Infinity
    for(const segment of list(lane.segments))if(Number.isFinite(segment.start_at_ms))start=Math.min(start,segment.start_at_ms)
    for(const event of list(lane.events))if(Number.isFinite(event.at_ms))start=Math.min(start,event.at_ms)
    return start
  }
  const incoming=timeline.lanes.filter(lane=>lane.session_id && !numbers.has(lane.session_id))
    .map(lane=>({id:lane.session_id,start:startOf(lane)}))
    .sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id))
  for(const {id} of incoming)if(!numbers.has(id))numbers.set(id,numbers.size)
  const lanes=timeline.lanes.map(lane=>({...lane,displayIndex:numbers.get(lane.session_id)??numbers.size}))
    .sort((a,b)=>a.displayIndex-b.displayIndex)
  return {timeline:{...timeline,lanes},numbers}
}
export function traceEvents(lanes) {
  return lanes.flatMap((lane,index)=>list(lane.events).filter(event=>Number.isFinite(event.at_ms)).map(event=>({
    lane, index:lane.displayIndex ?? index, event, time:event.at_ms,
    key:JSON.stringify([lane.session_id ?? lane.agent_session_id ?? index,event.attempt_id ?? lane.attempt_id,event.seq,event.at_ms,event.kind,event.execution_id,event.action_id]),
  }))).sort((a,b)=>a.time-b.time)
}
export function nearestEvent(events,time) {
  let lo=0, hi=events.length
  while (lo<hi) {
    const i=(lo+hi)>>>1
    if (events[i].time < time) lo=i+1
    else hi=i
  }
  return !lo || (lo < events.length && events[lo].time-time < time-events[lo-1].time) ? events[lo] : events[lo-1]
}
// A review belongs to exactly one published attempt. Include both identities
// during hand-off so a new task cannot claim a previous Run's timeline.
export function reviewIdentity(cwd,root,task,run) {
  return JSON.stringify([cwd,root,task?.task_id,run?.run_id,run?.attempt_id,run?.external_execution?.attempt_id,task?.attempt_id])
}

// Resolve only explicit links. A unit, source file or test case shared
// between a risk and a graph cannot by itself prove a specific branch.
export function linkedRiskFlows(risk,flows,cases=[]) {
  const results = []
  const branches = new Set(list(risk.linked_branch_ids).filter(Boolean))
  const direct = new Set(list(risk.linked_flow_ids).filter(Boolean))
  const candidates = list(flows).filter(item=>item?.flow_id)
  const byId = new Map(), byUnit = new Map(), records = new Map()
  const unique = (map,id,item)=>map.set(id,map.has(id)?null:item)
  const scoped = (unit,id)=>JSON.stringify([unit,id])
  for (const flow of candidates) {
    unique(byId,flow.flow_id,flow)
    unique(byUnit,scoped(flow.unit_id,flow.flow_id),flow)
    if (flow.source_record?.record_id) unique(records,scoped(flow.unit_id,flow.source_record.record_id),flow)
  }
  const resolved = new Set()
  for (const id of direct) {
    const match=byId.get(id) || (risk.unit_id && byUnit.get(scoped(risk.unit_id,id)))
    if (match) resolved.add(match)
  }
  for (const ref of [...list(risk.source_record?.relates_to),...list(risk.flow_refs)]) {
    const unit = ref?.unit_id ?? risk.unit_id
    const id = typeof ref==='string' ? ref : ref?.record_id ?? ref?.flow_id
    if (!id) continue
    const record=unit && records.get(scoped(unit,id))
    const byFlow=byId.get(id)
    if (byFlow && record && record!==byFlow) continue
    if (record || byFlow) resolved.add(record || byFlow)
  }
  const count = new Map()
  for (const flow of (resolved.size ? resolved : candidates)) {
    for (const branch of list(flow.branches)) if (branch?.branch_id) count.set(branch.branch_id,1+(count.get(branch.branch_id)||0))
  }
  for (const flow of candidates) {
    if (byUnit.get(scoped(flow.unit_id,flow.flow_id))!==flow) continue
    const refs = list(flow.branches).filter(branch=>branch?.branch_id && (
      (risk.risk_id && list(branch.linked_risk_ids).includes(risk.risk_id)) ||
      ((!resolved.size || resolved.has(flow)) && count.get(branch.branch_id)===1 && branches.has(branch.branch_id))
    ))
    for (const branch of refs) results.push({flow,branch})
    if (!refs.length && (resolved.has(flow) || (risk.risk_id && list(flow.linked_risk_ids).includes(risk.risk_id)))) results.push({flow})
  }
  // The behavior-test projection also stores risk → case → flow links.
  // Require unambiguous projected IDs and the reciprocal case link. Those
  // links support opening a diagram but cannot establish a particular edge.
  if (!results.length && !direct.size && !branches.size && risk.risk_id && list(risk.linked_test_case_ids).length) {
    const byCase=new Map(), via=new Map()
    for(const item of list(cases))if(item?.test_case_id)unique(byCase,item.test_case_id,item)
    for(const id of list(risk.linked_test_case_ids)) {
      const item=byCase.get(id)
      if(!item || !list(item.linked_risk_ids).includes(risk.risk_id))continue
      for(const flowId of list(item.linked_flow_ids)) {
        const flow=byId.get(flowId)
        if(!flow)continue
        if(!via.has(flow))via.set(flow,new Set())
        via.get(flow).add(id)
      }
    }
    for(const [flow,ids] of via)results.push({flow,viaCases:ids.size})
  }
  return results
}

export function traceRisks(risks,record,events=[record]) {
  const action = record?.event.action_id
  if (!action) return []
  // A reused action cannot disambiguate retry turns by itself.
  const ambiguous = events.some(item=>item?.event.action_id===action &&
    ((item.event.execution_id && item.event.execution_id!==record.event.execution_id) ||
      (item.lane?.session_id && item.lane.session_id!==record.lane?.session_id)))
  return list(risks).filter(risk=>{
    const source = risk?.source_record ?? risk
    if (source?.action_id !== action) return false
    if (source.task_id && record.lane?.agent_session_id && source.task_id!==record.lane.agent_session_id) return false
    const attempt = record.event.attempt_id ?? record.lane?.attempt_id
    if (source.attempt_id && attempt && source.attempt_id !== attempt) return false
    if (source.execution_id) return source.execution_id === record.event.execution_id
    return !ambiguous
  })
}
// The graph, timeline and session filters must agree even if the execution
// view lists actions in a different order. An ID fragment is not a binding.
function linkedActions(workflow,execution,turns,ends) {
  const bindings = new Map()
  for (const item of list(execution?.actions)) {
    if (!item?.action_id || !item.task_id || !item.unit_id) continue
    const previous = bindings.get(item.action_id)
    if (previous === null) continue
    const conflict = previous && (previous.task_id!==item.task_id || previous.unit_id!==item.unit_id ||
      previous.execution_id!==item.execution_id || previous.status!==item.status || previous.stage!==item.stage)
    bindings.set(item.action_id, conflict ? null : item)
  }
  return list(workflow?.actions).map(action=>{
    const binding = bindings.get(action.action_id)
    const turn = turns?.get(action.action_id)
    const sameTask = binding && binding.task_id===action.task_id
    // A fresh notes file is still "pending" until the worker first reads or
    // writes results. Its task can already be executing. Only the live map can
    // use this link for a title, never as a claim about saved results.
    const pendingTurn = sameTask && action.binding_status==='pending' &&
      action.stage==='unit_analysis' && binding.stage===action.stage &&
      action.status==='dispatched' && binding.status===action.status &&
      turn?.recorded && turn.task===binding.task_id &&
      binding.execution_id && binding.execution_id===turn.id
    const linkable = !action.binding_status || action.binding_status==='bound' || pendingTurn
    const linked = linkable && sameTask
    const onClock = !!turn && !!linkable && binding!==null &&
      (!turn.task || turn.task===action.task_id) &&
      (!binding || sameTask && (!action.unit_id || binding.unit_id===action.unit_id) &&
        (!binding.execution_id || binding.execution_id===turn.id))
    // The last workflow snapshot can still say "dispatched" after this
    // exact turn ended. That boundary does not imply accepted results.
    const end = linked && ends?.get(binding.execution_id)
    const returned = end && end.action===action.action_id && end.task===action.task_id &&
      action.status==='dispatched' && binding.status===action.status && action.binding_status==='bound'
    return { ...action, unit_id:action.unit_id || (linked ? binding.unit_id : null),
      phase:onClock ? 'running' : returned ? 'turn_finished' : null }
  })
}

export function sessionUnitReader(workflow,execution,liveLanes=[],attemptId) {
  const byAction = new Map()
  const {turns}=executionTurns(liveLanes,true)
  const temporary = new Map()
  for (const action of linkedActions(workflow,execution,turns)) {
    if (!action.action_id) continue
    const id = action.unit_id || null
    const mixed = byAction.has(action.action_id) && byAction.get(action.action_id)!==id
    byAction.set(action.action_id, mixed ? null : id)
    if(action.binding_status==='pending')temporary.set(action.action_id,turns.get(action.action_id))
  }
  return session=>{
    if (session?.unit_id) return session.unit_id
    const ids = new Set(list(session?.action_ids).map(key=>{
      // A title can follow a dispatched unit before its first notes write,
      // only on the exact recorded lane, worker, attempt and open execution.
      if(temporary.has(key)){
        const turn=temporary.get(key)
        if(!turn?.recorded || !turn.task || turn.session!==session.session_id ||
          turn.task!==session.agent_session_id || !attemptId || session.attempt_id!==attemptId ||
          session.recording_error || !['running','in_progress','awaiting_tool'].includes(session.status))return null
      }
      return byAction.get(key)
    }))
    return ids.size===1 ? [...ids][0] || null : null
  }
}

function executionTurns(liveLanes,ticking) {
  const turns = new Map(), ends = new Map()
  for (const lane of liveLanes) for (const segment of list(lane.segments)) {
    const key = segment.action_id
    if (!key || !Number.isFinite(segment.start_at_ms)) continue
    const recorded = !!lane.session_id && lane.history_status==='recorded' && !lane.history_pending
    if (recorded && segment.execution_id && segment.status==='finished' &&
        segment.end_source==='recorded_execution_event' && Number.isFinite(segment.end_at_ms) &&
        segment.end_at_ms>=segment.start_at_ms) {
      const id=segment.execution_id
      ends.set(id, ends.has(id) ? null : {action:key,task:lane.agent_session_id})
    }
    if (!ticking || segment.status!=='running' || segment.process_stopped || Number.isFinite(segment.end_at_ms)) continue
    // Two open turns for one action cannot both prove the current execution.
    turns.set(key, turns.has(key) ? null : {
      task:lane.agent_session_id, session:lane.session_id, id:segment.execution_id, recorded,
    })
  }
  return {turns,ends}
}
export function workflowColumns(workflow,execution,liveLanes=[],ticking=true) {
  const {turns,ends}=executionTurns(liveLanes,ticking)
  const steps=list(workflow?.steps)
  const units=list(workflow?.units)
  const actions=linkedActions(workflow,execution,turns,ends)
  const columns = steps.filter(step=>step.stage!=='complete').map((step,index)=>{
    const matching = actions.filter(action=> (stageByAction[action.stage] ?? action.stage) === step.stage)
    const node = (unit,unitIndex) => {
      const own = matching.filter(action=>!unit || (unit.unit_id && action.unit_id === unit.unit_id))
      const ids = own.map(action=>action.action_id).filter(Boolean)
      const phase = unit?.status==='dispatched' && (own.some(a=>a.phase==='running') ? 'running'
        : own.length===1 ? own[0].phase : null)
      const name = unit?.title || unit?.name || unit?.objective
      return {
        key:JSON.stringify([step.step ?? index,unit?.unit_id ?? unitIndex]),
        step, unit, ids,
        status:phase || unit?.status || step.status,
        title:unit ? (typeof name==='string' && name.trim() || `分析单元 ${unitIndex+1}`)
          : Object.hasOwn(stageNames,step.stage) ? stageNames[step.stage] : step.title || `阶段 ${index+1}`,
      }
    }
    return step.stage==='analyzing' && units.length>1 ? units.map(node) : [node(null,0)]
  })
  return columns
}
// Name a lane after an analysis unit only if the explicit links agree.
export function sessionLabels(lanes,columns) {
  const byAction = new Map()
  for (const node of columns.flat()) if (node.unit) {
    for (const id of node.ids) byAction.set(id, node.title)
  }
  const byLane = new Map()
  for (const lane of lanes) {
    const names = new Set()
    for (const row of [...list(lane.segments), ...list(lane.events)]) {
      const name = byAction.get(row.action_id)
      if (name) names.add(name)
    }
    byLane.set(lane, names.size === 1 ? [...names][0] : laneName(lane))
  }
  return byLane
}
// A stopped Run can retain the last in-flight action. Only the Run can authorize a live pulse.
export function stageMode(status,stale,live) {
  if (stale) return 'muted'
  if (live && status==='dispatched') return 'sent'
  if (live && (status==='settled' || status==='turn_finished')) return 'settled'
  if (['running','active','in_progress'].includes(status)) return live ? 'live' : 'muted'
  if (['completed','finished','accepted','submitted'].includes(status)) return 'done'
  return ['failed','paused','blocked','needs_attention','stopped'].includes(status) ? 'attention' : 'muted'
}
export function stageLabel(status,stale) {
  if (stale && ['active','running','in_progress'].includes(status)) return '上次执行中'
  const labels = {
    completed:'已完成', finished:'已结束', accepted:'已接受', submitted:'已提交', running:'执行中',
    active:'执行中', in_progress:'执行中', pending:'待执行', queued:'已排队', skipped:'已跳过',
    dispatched:'已派发', turn_finished:'执行结束', settled:'结果待接收', ready:'已就绪', rejected:'未通过', cancelled:'已取消', interrupted:'已中断',
    failed:'执行失败', stopped:'已停止', paused:'已暂停', blocked:'等待处理', needs_attention:'需要处理',
  }
  return Object.hasOwn(labels,status) ? labels[status] : '状态未知'
}
// The review cursor is a record identity, never a percentage of the changing
// live window. Hover is transient. On leave the pinned event is restored.
export function useReviewCursor(React,lanes,live,preciseTime,review={}) {
  const [anchor,setAnchor]=React.useState(review.anchor ?? null)
  const pinned=anchor?.key ?? null
  const [hover,setHover]=React.useState(null)
  const cache = React.useMemo(()=>{
    const events=traceEvents(lanes)
    const laneEvents=new Map()
    const firstExecution=new Map()
    const eventLookup=new Map()
    for (const entry of events) {
      if (!laneEvents.has(entry.lane)) {
        laneEvents.set(entry.lane,[])
        firstExecution.set(entry.lane,new Map())
      }
      laneEvents.get(entry.lane).push(entry)
      const execution = entry.event.execution_id
      const byId = firstExecution.get(entry.lane)
      if (execution && !byId.has(execution)) byId.set(execution,entry)
      eventLookup.set(entry.event,entry)
    }
    return {events,laneEvents,firstExecution,eventLookup,index:new Map(events.map((record,i)=>[record.key,i]))}
  },[lanes])
  const {events,index}=cache
  const target = index.has(hover) ? hover : pinned
  const position = target ? index.get(target) : events.length-1
  const record = events[position]
  const preview = entry => setHover(entry?.key || null)
  // Compare stable keys within the observed window. A late historical read
  // (older than the original head) is not new work. Trimming does not shift
  // this baseline and duplicate snapshots cannot inflate the counter.
  const added = React.useMemo(()=>anchor ? new Set(events.filter(item=>
    item.time>=anchor.head && !anchor.seen.has(item.key)).map(item=>item.key)).size : 0,[events,anchor])
  const pin = (entry,logStart) => {
    const value=entry ? {
      key:entry.key, head:anchor?.head ?? events.at(-1).time,
      seen:anchor?.seen ?? new Set(events.map(item=>item.key)),
      logStart:logStart ?? events[Math.max(0,Math.min(events.length-logBatch,Math.floor(index.get(entry.key)/logBatch)*logBatch))]?.key,
      title:entry.event.label, time:entry.time,
    } : null
    review.anchor=value
    delete review.logScroll
    setAnchor(value)
    setHover(null)
  }
  const follow = () => {review.liveOverride=true;pin(null)}
  const first = events[0], last = events.at(-1)
  const keyDown = event => {
    if (event.key==='Escape') {follow();return}
    const key = event.key
    if (!['Home','End','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key) || event.metaKey || event.altKey || event.ctrlKey) return
    event.preventDefault()
    const offset = ['ArrowRight','ArrowUp'].includes(key) ? 1 : -1
    pin(key==='Home' ? first : key==='End' ? last : events[Math.max(0,Math.min(events.length-1,(position??0)+offset))])
  }
  const track = (start,span,lane) => {
    const source = cache.laneEvents.get(lane) || events
    const sample = (e,click) => {
      if (e.target.closest('button') || !events.length) return
      const rect=e.currentTarget.getBoundingClientRect()
      if (!rect.width || !Number.isFinite(start)) return
      const entry=nearestEvent(source,start+span*(e.clientX-rect.left)/rect.width)
      if (!entry) return
      if (click) pin(entry)
      else if (e.pointerType!=='touch') preview(entry)
    }
    return {onPointerMove:e=>sample(e,false), onPointerLeave:()=>preview(null),onClick:e=>sample(e,true)}
  }
  const focusEntry = entry => ({
    onPointerEnter:event=>{ if(event.pointerType!=='touch') preview(entry) },
    onPointerLeave:()=>preview(null), onFocus:()=>preview(entry), onBlur:()=>preview(null),
  })
  return {eventLookup:cache.eventLookup,firstExecution:cache.firstExecution,events,position,record,review,anchor,added,index,fixed:events[index.get(pinned)],preview,pin,pinned,hover:index.has(hover)?hover:null,follow,keyDown,track,focusEntry,
    label:index.has(hover)?'预览':pinned?'已固定':live?'实时':'最新记录',
    time:record ? preciseTime(record.time) : pinned?'记录已超出范围':'尚无事件'}
}

export function createCoordination(React,icon,preciseTime) {
  const h = React.createElement
  const glyph = {preparing:'LockKeyhole',planning:'GitBranch',analyzing:'ScanLine',reviewing:'ShieldCheck',closing:'RefreshCw',reporting:'FileText'}
  function joins(before,after,stale,live) {
    const n=Math.max(before.length,after.length)
    const y=(i,count)=>(i+.5)/count*100
    const links=Array.from({length:n},(_,i)=>{
      const a=before.length===1?0:i, b=after.length===1?0:i
      const start=y(a,before.length), end=y(b,after.length)
      const d=`M0 ${start} C47 ${start} 53 ${end} 100 ${end}`
      const mode=stageMode(after[b]?.status,stale,live)
      return h('g',{key:i,'data-mode':mode},
        h('path',{d,vectorEffect:'non-scaling-stroke'}),
        h('path',{d,className:'pg-route-fill',pathLength:100,vectorEffect:'non-scaling-stroke'}),
        mode==='live' && h('path',{d,className:'pg-route-pulse',pathLength:100,vectorEffect:'non-scaling-stroke'}))
    })
    return h('svg',{className:'pg-route',viewBox:'0 0 100 100',preserveAspectRatio:'none','aria-hidden':true},links)
  }

  function AgentDiagram({columns,cursor,stale,inspect,live,wide}) {
    const memory = cursor.review
    const [groupPage,setGroupPage] = React.useState(memory.groupPage ?? null)
    const [tools,setTools] = React.useState(memory.tools ?? true)
    const [zoom,setZoom] = React.useState(memory.zoom ?? 1)
    const mapRef = React.useRef(null)
    const drag = React.useRef(null)
    const center = React.useRef(null)
    const resize = next => {
      const map=mapRef.current
      if (!map || next===zoom) return
      center.current=[(map.scrollLeft+map.clientWidth/2)/Math.max(1,map.scrollWidth),
        (map.scrollTop+map.clientHeight/2)/Math.max(1,map.scrollHeight)]
      memory.zoom=next
      setZoom(next)
    }
    ;(React.useLayoutEffect||React.useEffect)(()=>{
      const map=mapRef.current
      if (!map) return
      const saved = memory[wide?'wideMap':'smallMap']
      if (center.current) {
        map.scrollLeft=map.scrollWidth*center.current[0]-map.clientWidth/2
        map.scrollTop=map.scrollHeight*center.current[1]-map.clientHeight/2
        center.current=null
      } else {
        map.scrollLeft=saved?.left || 0
        map.scrollTop=saved?.top || 0
      }
      const end=()=>{ drag.current=null; delete map.dataset.dragging }
      map.ownerDocument.defaultView.addEventListener('blur',end)
      return ()=>{map.ownerDocument.defaultView.removeEventListener('blur',end);end()}
    },[zoom,wide,Boolean(columns.length)])
    const [spot,setSpot] = React.useState(null)
    const flat=columns.flat()
    const links = React.useMemo(()=>{
      const map=new Map()
      for (const entry of cursor.events) if (entry.event.action_id) map.set(entry.event.action_id,entry)
      return map
    },[cursor.events])
    const matches = node => node.ids.includes(cursor.record?.event.action_id)
    const active = flat.find(matches)
    const hoverNode = flat.find(node=>node.key===spot)
    const marked = hoverNode || active
    const widest = Math.max(1,...columns.map(nodes=>nodes.length))
    const pages=Math.ceil(widest/3)
    const markedColumn = marked && columns.find(nodes=>nodes.length>3 && nodes.includes(marked))
    // A deliberate page selection wins until the next explicit event preview.
    const pageForEvent = markedColumn ? Math.floor(markedColumn.indexOf(marked)/3) : null
    const showPage = pageForEvent!==null && (cursor.hover || cursor.pinned) && groupPage?.key!==cursor.record?.key
      ? pageForEvent : Math.min(pages-1,groupPage?.page ?? 0)
    const go = page => {
      memory.groupPage={page,key:cursor.record?.key}
      setGroupPage(memory.groupPage)
    }
    const shown=columns.map(nodes=>nodes.length>3?nodes.slice(showPage*3,showPage*3+3):nodes)
    const buttons=(nodes)=>nodes.map(node=>{
      const entry=node.ids.map(id=>links.get(id)).filter(Boolean).sort((a,b)=>b.time-a.time)[0]
      const kind=stageMode(node.status,stale,live)
      const focus=()=>{setSpot(node.key);cursor.preview(entry)}
      const blur=()=>{setSpot(null);cursor.preview(null)}
      return h('button',{key:node.key,type:'button',className:'pg-step','data-mode':kind,'data-tone':entry && entry.index%4,
        'data-highlight':marked===node, 'data-stage':node.step.stage, 'aria-pressed':!!cursor.pinned && node.ids.includes(cursor.fixed?.event.action_id), title:[node.title,node.step.title,stageLabel(node.status,stale || !live)].filter(Boolean).join(' · '),
        disabled:!entry && !inspect,
        onPointerEnter:e=>{if(e.pointerType!=='touch')focus()},onPointerLeave:blur,onFocus:focus,onBlur:blur,
        onClick:()=>{
          setSpot(null)
          if (entry) cursor.pin(entry)
          else if (inspect) inspect(node.step)
        }},
        h('span',{className:'pg-step-icon'},icon(glyph[node.step.stage]||'ScanLine')),
        h('span',null,h('b',null,node.title),h('small',null,h('i'),stageLabel(node.status,stale || !live))))
    })
    if (!columns.length) return h('div',{className:'pg-not-recorded'},'未记录阶段划分，可按右侧事件定位会话。')
    return h(React.Fragment,null,
      wide && h('div',{className:'pg-map-tools',role:'group','aria-label':'协作图工具'},
        h('button',{type:'button','aria-expanded':tools,'aria-label':tools?'收起协作图工具':'展开协作图工具',
          onClick:()=>{ memory.tools=!tools; setTools(!tools) }},
          h('svg',{viewBox:'0 0 24 24',stroke:'currentColor',strokeWidth:1.7,fill:'none',strokeLinecap:'round','aria-hidden':true},
            h('path',{d:'M3 7h4m5 0h9M3 17h9m5 0h4'}),h('circle',{cx:9.5,cy:7,r:2.5}),h('circle',{cx:14.5,cy:17,r:2.5})),
          tools?'收起':'工具'),
        tools && h(React.Fragment,null,
          h('button',{type:'button','aria-label':'缩小协作图',disabled:zoom<=1,onClick:()=>resize(zoom-.25)},'−'),
          h('button',{type:'button','aria-label':'还原协作图比例',title:'还原大小',onClick:()=>resize(1)},Math.round(zoom*100)+'%'),
          h('button',{type:'button','aria-label':'放大协作图比例',disabled:zoom>=2,onClick:()=>resize(zoom+.25)},'+'))),
      h('div',{className:'pg-map-scroll',tabIndex:0,role:'region','aria-label':'运行阶段与分析单元',ref:mapRef,
        onScroll:e=>{const el=e.currentTarget; memory[wide?'wideMap':'smallMap']={left:el.scrollLeft,top:el.scrollTop}},
        onPointerDown:e=>{
          if (!wide || e.target.closest('button') || e.button || e.pointerType==='touch') return
          const el=e.currentTarget
          if (e.clientX-el.getBoundingClientRect().left>=el.clientWidth || e.clientY-el.getBoundingClientRect().top>=el.clientHeight) return
          drag.current={id:e.pointerId,x:el.scrollLeft+e.clientX,y:el.scrollTop+e.clientY}
          el.setPointerCapture(e.pointerId)
          el.dataset.dragging='true'
        },
        onPointerMove:e=>{
          const info=drag.current
          if (!info || info.id!==e.pointerId || !e.buttons) return
          e.currentTarget.scrollLeft=info.x-e.clientX
          e.currentTarget.scrollTop=info.y-e.clientY
        },
        onLostPointerCapture:e=>{drag.current=null;delete e.currentTarget.dataset.dragging}},
        h('div',{className:'pg-map','data-single':shown.length===1,style:{'--steps':shown.length,'--branches':Math.min(widest,3),...(wide?{zoom,width:zoom*100+'%',height:zoom*100+'%'}:{})}},
          shown.map((nodes,index)=>h(React.Fragment,{key:index},
            index ? joins(shown[index-1],nodes,stale,live) : null,
            h('div',{className:'pg-map-column'},buttons(nodes)))))),
      h('footer',{className:'pg-map-note'},
        h('span',null,stale?'只显示上次读取的状态':widest>1 ? '分支为分析单元，时长见下方时间轴。' : live?'按实际阶段更新':'阶段状态取自运行记录'),
        pages>1 && h('div',null,
          h('button',{type:'button',disabled:showPage===0,onClick:()=>go(showPage-1),'aria-label':'上一组分析单元'},'‹'),
          `${showPage+1} / ${pages}`,
          h('button',{type:'button',disabled:showPage+1===pages,onClick:()=>go(showPage+1),'aria-label':'下一组分析单元'},'›')),
        inspect && marked && h('button',{type:'button',onClick:()=>inspect(marked.step)},'阶段详情',icon('ArrowRight'))))
  }

  return function Coordination({cursor,columns,names,stale,live,risks,inspect,openRisk,openSession}) {
    const memory=cursor.review
    const [wide,setWide]=React.useState(memory.wide ?? false)
    const title = entry => names.get(entry.lane) || laneName(entry.lane)
    const eventList=React.useRef(null)
    const current=cursor.record
    const relevant=traceRisks(risks,current,cursor.events)
    // Bound the log independently of the full timeline (up to 2,000 events).
    const whole = cursor.events
    const batch = logBatch
    // Remember the actual page anchor, not a page number which moves when
    // the retained 2,000-record window rolls over during a long inspection.
    const snap=cursor.index.get(cursor.anchor?.logStart)
    const position=cursor.pinned ? cursor.index.get(cursor.pinned) : cursor.position
    // In live mode show a continuous tail, not a page containing just one
    // event whenever the number of records happens to pass a batch boundary.
    const tail=Math.max(0,whole.length-batch)
    const offset=snap!=null && position>=snap && position<snap+batch ? snap
      : position==null || position>=tail ? tail : Math.floor(position/batch)*batch
    const visible = whole.slice(offset,offset+batch)
    const follow = !cursor.hover && !cursor.pinned
    const revealKey=cursor.pinned || current?.key
    const pinLog=entry=>cursor.pin(entry,visible[0]?.key)
    const holdLog=el=>{
      if (cursor.pinned || !whole.length || el.scrollHeight<=el.clientHeight) return
      const top=el.getBoundingClientRect().top
      const at=[...el.children].findIndex(row=>row.getBoundingClientRect().top>=top-1)
      const entry=visible[Math.max(0,at)]
      if (entry) {
        pinLog(entry)
        memory.logScroll={key:entry.key,top:el.scrollTop}
      }
    }
    ;(React.useLayoutEffect||React.useEffect)(()=>{
      const el=eventList.current
      if (!el) return
      const reveal=()=>{
        if (follow) { el.scrollTop=el.scrollHeight; return }
        if (memory.logScroll?.key===revealKey && cursor.pinned) {
          el.scrollTop=memory.logScroll.top
          return
        }
        if (el.matches(':hover,:focus-within') && !cursor.pinned) return
        const item=el.querySelector(cursor.pinned?'[aria-pressed=true]':'[data-current=true]')
        if (item) {
          const diff=item.getBoundingClientRect().top-el.getBoundingClientRect().top
          if (diff<0 || diff+item.offsetHeight>el.clientHeight) el.scrollTop+=diff-(el.clientHeight-item.offsetHeight)/2
        }
      }
      reveal()
      if (typeof ResizeObserver!=='function') return
      const observer=new ResizeObserver(reveal)
      observer.observe(el)
      return ()=>observer.disconnect()
    },[revealKey,follow,wide,!!cursor.fixed])
    const modes=columns.flat().map(node=>stageMode(node.status,stale,live))
    const liveCount=modes.filter(mode=>mode==='live').length
    const assigned=modes.filter(mode=>mode==='sent').length
    const summary=stale?'上次记录':liveCount?`${liveCount} 项执行中`:assigned?`${assigned} 项已派发`
      :modes.includes('settled')?'等待接收结果':live?'运行记录':'阶段与单元'
    return h('div',{className:'pg-coordination','data-wide':wide},
      h('section',{className:'pg-studio'},
        h('div',{className:'pg-studio-head'},h('h3',null,'Agent 协作'),
          h('span',null,summary),
          h('button',{type:'button','aria-label':wide?'还原协作图':'放大协作图',title:wide?'还原协作图':'放大协作图','aria-pressed':wide,onClick:()=>{memory.wide=!wide;setWide(!wide)}},
            h('svg',{width:16,height:16,viewBox:'0 0 24 24',stroke:'currentColor',strokeWidth:1.75,fill:'none',strokeLinejoin:'round','aria-hidden':true},
              h('path',{d:wide?'M3 9h6V3M21 15h-6v6M9 9 2 2M15 15l7 7':'M21 9V3h-6M3 15v6h6M21 3l-7 7M3 21l7-7'})))),
        h(AgentDiagram,{columns,cursor,stale,inspect,live,wide})),
      h('section',{className:'pg-log'},
        h('div',{className:'pg-studio-head'},h('h3',null,'执行日志'),h('span',{className:'pg-log-count'},`${current ? cursor.position+1 + ' / ' : ''}${whole.length}`),
          whole.length>batch && h('div',{className:'pg-log-page'},
            h('button',{type:'button',disabled:offset===0,onClick:()=>cursor.pin(whole[offset-1]),'aria-label':'上一组日志'},'‹'),
            h('button',{type:'button',disabled:offset+batch>=whole.length,onClick:()=>cursor.pin(whole[offset+batch]),'aria-label':'下一组日志'},'›')),
          current?.lane.session_id && h('button',{type:'button','aria-label':'原会话',title:'查看当前事件的原会话',onClick:()=>openSession(current.lane,current.event)},'原会话',icon('ArrowUpRight'))),
        h('div',{className:'pg-log-list',ref:eventList,role:'region',tabIndex:0,'aria-label':'执行日志，向上滚动暂停跟随',
          onWheel:e=>{if (e.deltaY<0) holdLog(e.currentTarget)},
          onTouchMove:e=>holdLog(e.currentTarget),
          onPointerDown:e=>{if(e.target===e.currentTarget)holdLog(e.currentTarget)},
          onKeyDown:e=>{if(['PageUp','ArrowUp','Home'].includes(e.key))holdLog(e.currentTarget)},
          onScroll:e=>{if(cursor.pinned)memory.logScroll={key:cursor.pinned,top:e.currentTarget.scrollTop}}},
          visible.length ? visible.map(entry=>h('button',{type:'button',key:entry.key,className:'pg-log-entry',...cursor.focusEntry(entry),
            'data-current':current===entry,'data-kind':entry.event.kind,'data-tone':entry.index%4,
            title:`${preciseTime(entry.time)} · ${title(entry)} · ${entry.event.label}`,'aria-pressed':cursor.pinned===entry.key,
            onClick:()=>pinLog(entry)},
            h('time',null,preciseTime(entry.time).slice(0,8)),h('i',{'aria-hidden':true}),
            h('span',null,h('b',null,entry.event.label),h('small',null,title(entry)))))
            : h('p',{className:'pg-not-recorded'},'尚无已记录的会话事件。')),
        Array.isArray(risks) && h('div',{className:'pg-log-risk'},icon('ShieldAlert'),
          relevant.length ? h('div',{className:'pg-linked-risks'},relevant.map((risk,i)=>h('button',{type:'button',key:i,
            onClick:()=>{
              if (current!==cursor.fixed) pinLog(current)
              const el=eventList.current
              if (el && visible.includes(current)) memory.logScroll={key:current.key,top:el.scrollTop}
              openRisk?.(risk,{label:title(current),time:preciseTime(current.time),key:current.key})
            }},`关联风险${relevant.length>1?' '+(i+1)+'/'+relevant.length:''} · ${risk.title || risk.display_id || '查看详情'}`)))
            : h('span',null,current?'这条事件没有直接关联的风险':'选择事件查看关联风险'))))
  }
}
