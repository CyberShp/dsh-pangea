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
export function laneName(lane) {
  return Object.hasOwn(roles,lane.title) ? roles[lane.title] : lane.title === lane.agent_session_id ? 'Agent 会话' : lane.title || 'Agent'
}
export function traceEvents(lanes) {
  return lanes.flatMap((lane,index)=>list(lane.events).filter(event=>Number.isFinite(event.at_ms)).map(event=>({
    lane, index, event, time:event.at_ms,
    key:JSON.stringify([lane.session_id ?? index,event.seq,event.at_ms,event.kind,event.execution_id,event.action_id]),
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
export function traceRisks(risks,record) {
  const action = record?.event.action_id
  if (!action) return []
  return list(risks).filter(risk=>{
    const source = risk.source_record ?? risk
    if (source.action_id !== action) return false
    return !source.execution_id || source.execution_id === record.event.execution_id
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
    // use this link, never the session reader or a claim about saved results.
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

export function sessionUnitReader(workflow,execution) {
  const byAction = new Map()
  for (const action of linkedActions(workflow,execution)) {
    if (!action.action_id) continue
    const id = action.unit_id || null
    const mixed = byAction.has(action.action_id) && byAction.get(action.action_id)!==id
    byAction.set(action.action_id, mixed ? null : id)
  }
  return session=>{
    if (session?.unit_id) return session.unit_id
    const ids = new Set(list(session?.action_ids).map(key=>byAction.get(key)))
    return ids.size===1 ? [...ids][0] || null : null
  }
}

export function workflowColumns(workflow,execution,liveLanes=[],ticking=true) {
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
      task:lane.agent_session_id, id:segment.execution_id, recorded,
    })
  }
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
export function useReviewCursor(React,lanes,live,preciseTime) {
  const [pinned,setPinned]=React.useState(null)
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
  const pin = entry => {setPinned(entry?.key || null);setHover(null)}
  const follow = () => pin(null)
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
      if (click) pin(entry)
      else if (e.pointerType!=='touch') preview(entry)
    }
    return {onPointerMove:e=>sample(e,false), onPointerLeave:()=>preview(null),onClick:e=>sample(e,true)}
  }
  const focusEntry = entry => ({
    onPointerEnter:event=>{ if(event.pointerType!=='touch') preview(entry) },
    onPointerLeave:()=>preview(null), onFocus:()=>preview(entry), onBlur:()=>preview(null),
  })
  return {eventLookup:cache.eventLookup,firstExecution:cache.firstExecution,events,position,record,fixed:events[index.get(pinned)],preview,pin,pinned,hover,follow,keyDown,track,focusEntry,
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

  function AgentDiagram({columns,cursor,stale,inspect,live}) {
    const [groupPage,setGroupPage] = React.useState(null)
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
    const go = page => setGroupPage({page,key:cursor.record?.key})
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
      h('div',{className:'pg-map-scroll',tabIndex:0,role:'region','aria-label':'运行阶段与分析单元'},
        h('div',{className:'pg-map','data-single':shown.length===1,style:{'--steps':shown.length,'--branches':Math.min(widest,3)}},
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
    const [wide,setWide]=React.useState(false)
    const title = entry => names.get(entry.lane) || laneName(entry.lane)
    const eventList=React.useRef(null)
    const current=cursor.record
    const relevant=traceRisks(risks,current)
    // Bound the log independently of the full timeline (up to 2,000 events).
    const whole = cursor.events
    const batch = 36
    const offset = Math.floor(Math.max(0,cursor.position ?? whole.length-1)/batch)*batch
    const visible = whole.slice(offset,offset+batch)
    const follow = !cursor.hover && !cursor.pinned
    React.useLayoutEffect(()=>{
      const el=eventList.current
      if (!el) return
      // A shorter viewport or an expanded map can otherwise push the current
      // entry below the fold. Never fight a reader inside the log.
      const reveal=()=>{
        if (el.matches(':hover,:focus-within')) return
        if (follow) { el.scrollTop=el.scrollHeight; return }
        const item=el.querySelector('[data-current=true]')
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
    },[current?.key,follow,wide])
    const modes=columns.flat().map(node=>stageMode(node.status,stale,live))
    const liveCount=modes.filter(mode=>mode==='live').length
    const assigned=modes.filter(mode=>mode==='sent').length
    const summary=stale?'上次记录':liveCount?`${liveCount} 项执行中`:assigned?`${assigned} 项已派发`
      :modes.includes('settled')?'等待接收结果':live?'运行记录':'阶段与单元'
    return h('div',{className:'pg-coordination','data-wide':wide},
      h('section',{className:'pg-studio'},
        h('div',{className:'pg-studio-head'},h('h3',null,'Agent 协作'),
          h('span',null,summary),
          h('button',{type:'button','aria-label':wide?'还原协作图':'放大协作图',title:wide?'还原协作图':'放大协作图','aria-pressed':wide,onClick:()=>setWide(!wide)},
            h('svg',{width:16,height:16,viewBox:'0 0 24 24',stroke:'currentColor',strokeWidth:1.75,fill:'none',strokeLinejoin:'round','aria-hidden':true},
              h('path',{d:wide?'M3 9h6V3M21 15h-6v6M9 9 2 2M15 15l7 7':'M21 9V3h-6M3 15v6h6M21 3l-7 7M3 21l7-7'})))),
        h(AgentDiagram,{columns,cursor,stale,inspect,live})),
      h('section',{className:'pg-log'},
        h('div',{className:'pg-studio-head'},h('h3',null,'执行日志'),h('span',{className:'pg-log-count'},`${current ? cursor.position+1 + ' / ' : ''}${whole.length}`),
          whole.length>batch && h('div',{className:'pg-log-page'},
            h('button',{type:'button',disabled:offset===0,onClick:()=>cursor.pin(whole[offset-1]),'aria-label':'上一组日志'},'‹'),
            h('button',{type:'button',disabled:offset+batch>=whole.length,onClick:()=>cursor.pin(whole[offset+batch]),'aria-label':'下一组日志'},'›')),
          current?.lane.session_id && h('button',{type:'button','aria-label':'原会话',title:'查看当前事件的原会话',onClick:()=>openSession(current.lane,current.event)},'原会话',icon('ArrowUpRight'))),
        h('div',{className:'pg-log-list',ref:eventList},
          visible.length ? visible.map(entry=>h('button',{type:'button',key:entry.key,className:'pg-log-entry',...cursor.focusEntry(entry),
            'data-current':current===entry,'data-kind':entry.event.kind,'data-tone':entry.index%4,
            title:`${preciseTime(entry.time)} · ${title(entry)} · ${entry.event.label}`,'aria-pressed':cursor.pinned===entry.key,
            onClick:()=>cursor.pin(entry)},
            h('time',null,preciseTime(entry.time).slice(0,8)),h('i',{'aria-hidden':true}),
            h('span',null,h('b',null,entry.event.label),h('small',null,title(entry)))))
            : h('p',{className:'pg-not-recorded'},'尚无已记录的会话事件。')),
        Array.isArray(risks) && h('div',{className:'pg-log-risk'},icon('ShieldAlert'),
          relevant.length ? h('button',{type:'button',onClick:()=>openRisk?.(relevant[0])},
            `关联风险 ${relevant.length} · ${relevant[0].title || '查看详情'}`)
            : h('span',null,current?'这条事件没有直接关联的风险':'选择事件查看关联风险'))))
  }
}
