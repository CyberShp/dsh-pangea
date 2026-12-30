import { createCoordination, useReviewCursor, workflowColumns, sessionLabels } from './run-coordination.js'

// Host-recorded execution windows only. No model calls and no inferred history.
// At the minimum 600px track width, markers within 27px share one target.
// Exact recorded events remain independently reachable in the event list.
export function groupTimelineEvents(events, start, end) {
  const span = Math.max(end - start, 1000), groups = []
  for (const event of [...events].filter(event => Number.isFinite(event.at_ms)).sort((a, b) => a.at_ms - b.at_ms)) {
    const previous = groups.at(-1)
    if (previous && (event.at_ms - previous.at_ms) / span < 0.045) previous.events.push(event)
    else groups.push({ at_ms: event.at_ms, events: [event] })
  }
  return groups
}

export function createExecutionTimelineView(React, icon = () => null) {
  const h = React.createElement
  const labels = { running: '执行中', finished: '执行结束', paused: '已暂停', unknown: '边界未知' }
  const time = value => Number.isFinite(value) ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : '未知'
  const clock = new Intl.DateTimeFormat('zh-CN', { hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false, fractionalSecondDigits:3 })
  const preciseTime = value => Number.isFinite(value) ? clock.format(value) : '未知'
  const Coordination = createCoordination(React,icon,preciseTime)
  return function ExecutionTimelineView({ timeline, stale = false, runLive, mode, workflow, execution, risks, inspect, openRisk, onSession, review, children }) {
    const scratch = React.useRef({})
    const memory = review || scratch.current
    const [now, setNow] = React.useState(Date.now())
    const [eventSelection, setEventSelection] = React.useState(memory.eventSelection ?? null)
    // Workflow state is available before a session has any recorded intervals.
    // The timeline clock advances only while an interval is actually live.
    const live = runLive !== false && timeline?.is_live === true && !stale
    const active = !stale && (runLive ?? live)
    React.useEffect(() => {
      if (!live) return undefined
      setNow(Date.now())
      const timer = setInterval(() => setNow(Date.now()), 1000)
      return () => clearInterval(timer)
    }, [live, timeline?.projected_at_ms])
    const lanes = timeline?.lanes ?? []
    const pending = timeline?.projection_read?.pending === true && !stale
    const boundaryLabel = (lane, segment) => {
      if (lane.history_pending) return stale ? '读取中断' : '正在读取执行记录'
      if (segment.process_stopped && !Number.isFinite(segment.end_at_ms)) return '进程已停止，未记录工作流结束时间'
      // A later turn can be proven even when a hard crash left no exit event.
      // Keep the original duration open instead of using the next start as its end.
      if (lane.history_status === 'recorded' && segment.action_id && segment.execution_id
        && Number.isFinite(segment.start_at_ms) && !Number.isFinite(segment.end_at_ms)
        && lane.events?.some(item => item.kind === 'execution_started' && item.action_id === segment.action_id
          && item.execution_id && item.execution_id !== segment.execution_id && item.at_ms > segment.start_at_ms)) {
        return '同一任务已继续，本段结束时间未记录'
      }
      return Number.isFinite(segment.start_at_ms) ? '结束未知' : Number.isFinite(segment.end_at_ms) ? '开始未知' : '起止未知'
    }
    const cursor = useReviewCursor(React,lanes,live,preciseTime,memory)
    const stream = React.useRef(cursor)
    stream.current = cursor
    ;(React.useLayoutEffect || React.useEffect)(()=>{
      if (typeof document==='undefined') return
      const root = document.documentElement
      const configure = () => {
        const manual = root.dataset.pangeaFollow==='manual'
        if (memory.manual!==manual) {memory.manual=manual;memory.liveOverride=false}
        const state=stream.current
        if (manual && !memory.liveOverride && !state.pinned && state.events.length) state.pin(state.events.at(-1))
      }
      configure()
      if (typeof MutationObserver!=='function') return
      const observer = new MutationObserver(configure)
      observer.observe(root,{attributes:true,attributeFilter:['data-pangea-follow']})
      return ()=>observer.disconnect()
    },[memory,!!cursor.events.length])
    const columns = React.useMemo(()=>workflowColumns(workflow,execution,active ? lanes : [],live),[workflow,execution,lanes,active,live])
    const names = React.useMemo(()=>sessionLabels(lanes,columns),[lanes,columns])
    const observed = timeline?.observed_at_ms ?? timeline?.projected_at_ms
    const end = live ? Math.max(now, timeline?.end_at_ms || now) : timeline?.end_at_ms
    const start = timeline?.start_at_ms
    const hasRange = Number.isFinite(start) && Number.isFinite(end)
    const groups = React.useMemo(()=>hasRange
      ? lanes.map(lane=>groupTimelineEvents(lane.events ?? [],start,end)) : [], [lanes,start,end,hasRange])
    const span = hasRange ? Math.max(end - start, 1000) : 1000
    const cursorRatio = hasRange && cursor.record ? Math.max(0,Math.min(1,(cursor.record.time-start)/span)) : null
    const left = value => `${Math.max(0, Math.min(100, (value - start) / span * 100))}%`
    const open = (lane, segment) => {
      const entry=cursor.eventLookup.get(segment) || cursor.firstExecution.get(lane)?.get(segment?.execution_id)
      if (entry && entry!==cursor.fixed) cursor.pin(entry)
      if (lane.session_id && onSession) onSession({ initialSessionId: lane.session_id, initialActionId: segment?.action_id, initialExecutionId: segment?.execution_id })
    }
    const selectedLane = eventSelection && lanes.find((lane, index) => (lane.session_id || `unbound-${index}`) === eventSelection.lane)
    const eventKey = event => `${event.seq}:${event.at_ms}:${event.kind}`
    const selectedKeys = React.useMemo(() => eventSelection?.events ? new Set(eventSelection.events) : null, [eventSelection])
    const selectedEvents = selectedLane ? (selectedLane.events ?? []).filter(event => !selectedKeys || selectedKeys.has(eventKey(event))) : []
    const detailsRef = React.useRef(null)
    const triggerRef = React.useRef(null)
    // A live tick, a replay update or returning from the session inspector must
    // never steal the reader's focus. Only an explicit open/close may move it.
    const revealRef = React.useRef(false)
    const toggleDetails = (trigger, lane, events) => {
      const close = lane === eventSelection?.lane && (events
        ? selectedKeys?.size === events.length && events.every(key => selectedKeys.has(key))
        : !selectedKeys)
      if (!close) triggerRef.current = trigger
      revealRef.current = true
      memory.eventSelection = close ? null : events ? { lane, events } : { lane }
      setEventSelection(memory.eventSelection)
    }
    const closeDetails = () => {
      revealRef.current = true
      memory.eventSelection = null
      setEventSelection(null)
    }
    ;(React.useLayoutEffect || React.useEffect)(() => {
      if (!revealRef.current) return
      revealRef.current = false
      const target = eventSelection ? detailsRef.current : triggerRef.current
      if (!eventSelection) triggerRef.current = null
      if (!target?.isConnected) return
      const doc = target.ownerDocument
      const quiet = doc.documentElement.dataset.pangeaMotion === 'quiet'
        || doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const scroller = target.querySelector('.pg-event-entries')
      if (scroller) scroller.scrollTop = 0
      target.focus({preventScroll:true})
      target.scrollIntoView?.({block:'nearest', inline:'nearest', behavior:quiet ? 'instant' : 'smooth'})
    }, [eventSelection])
    return h('section', { className: 'pangea-execution-timeline', 'aria-label': '执行与 Agent 会话时间轴', 'data-timeline-pending': pending, 'data-stale':stale,
      onKeyDown: event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        if (selectedLane) { event.preventDefault(); event.stopPropagation(); closeDetails() }
        else cursor.follow()
      } },
      (workflow?.steps?.length || cursor.events.length) ? h(Coordination,{cursor,columns,names,risks,stale,live:active,inspect,openRisk,openSession:open}) : null,
      h('div', {className:'pangea-timeline-heading'},
        h('h3', null, '执行与 Agent 会话时间轴'),
        h('span', {'data-live':live}, active && h('pangea-wait', { kind:'inline', mode:mode || (live ? 'working' : 'queued'), 'aria-hidden':'true' }), live ? '实时' : stale ? '读取中断 · 保留最后观测' : active ? '等待新的执行记录' : '历史记录'),
        (cursor.events.length > 0 || cursor.pinned) && h('div',{className:'pg-time-controls','data-pinned':!!cursor.pinned},
          h('span',{title:'拖动指针可预览，点击时间轴空白处可固定最近事件。'},'悬停预览 · 点击固定'),
          cursor.events.length>0 && h('div',{role:'slider',tabIndex:0,'aria-label':'按时间浏览执行事件','aria-valuemin':1,
            'aria-valuemax':cursor.events.length,'aria-valuenow':(cursor.position??0)+1,
            'aria-valuetext':cursor.record ? `第 ${cursor.position+1} 条 · ${cursor.time} · ${cursor.record.event.label}` : cursor.time,
            title:'方向键逐条查看，Home / End 跳转，Esc 解除固定',onKeyDown:cursor.keyDown},
            h('span',null,cursor.label), h('time',null,cursor.time)),
          h('button',{type:'button','data-pg-follow':true,'data-added':cursor.added>0,onClick:cursor.follow,disabled:!cursor.pinned && !cursor.hover},
            icon('RefreshCw'),cursor.added>0?`新增 ${cursor.added} 条 · `:'',active?'回到实时':'回到最新')),
        children),
      cursor.pinned && !cursor.fixed && !pending && h('p',{role:'status',className:'pg-missing-record'},
        `原先固定的 ${preciseTime(cursor.anchor.time)} ${cursor.anchor.title || '事件'} 不在当前记录范围内。可选择其他事件，或回到最新记录。`),
      pending ? h('p', { role:'status',className:'small muted' },h('pangea-wait',{mode:'working',kind:'inline','aria-hidden':'true'}),'正在读取历史记录，执行区间将陆续显示。') : null,
      !lanes.length ? h('p', { role: 'status', className: 'small muted' }, '尚无可读取的时间轴记录；仍可使用 Agent 会话管理查看已有内容。') : h('div', { className: 'pangea-timeline-scroll', 'data-scroll-key':'run-swimlanes', tabIndex: 0, role: 'region', 'aria-label': '执行泳道横向浏览' },
        h('div', { className: 'pangea-timeline-grid' },
          h('div', { className: 'pangea-timeline-axis' }, h('span', null, '会话 / 执行'),
            h('div', hasRange ? cursor.track(start,span) : null,
              hasRange ? [0, .25, .5, .75, 1].map(fraction => h('time', { key:fraction,
                style:{left:`${fraction * 100}%`},'data-covered':cursorRatio != null && Math.abs(fraction-cursorRatio)<(fraction===0 || fraction===1 ? .155 : .115),
              },time(start+span*fraction))) : '时间边界未记录',
              cursorRatio != null && h('span', {className:'pg-axis-time','aria-hidden':true,
                style:{left:`clamp(30px, ${left(cursor.record.time)}, 100% - 30px)`}},time(cursor.record.time)))),
          lanes.map((lane, index) => h('div', { key: lane.session_id || index, className: 'pangea-timeline-row', 'data-tone':(lane.displayIndex ?? index)%4, 'data-current':cursor.record?.lane===lane },
            h('div', { className: 'pangea-timeline-label' }, h('button', { type: 'button', disabled: !lane.session_id, onClick: () => open(lane), title:[names.get(lane),lane.title].filter(Boolean).join(' · ') }, names.get(lane)),
              h('small', { title: lane.agent_session_id || lane.session_id || '会话身份未知', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, lane.session_id ? `Agent ${String((lane.displayIndex ?? index)+1).padStart(2,'0')}` : '会话身份未知'),
              lane.history_pending ? h('small', null, stale ? '读取中断' : '正在读取')
                : lane.history_status !== 'recorded' ? h('small', null, '历史不完整') : null,
              (lane.events ?? []).length ? h('button', { type: 'button', className: 'pangea-timeline-event-list-toggle', 'aria-expanded': selectedLane === lane && !selectedKeys,
                onClick: e => toggleDetails(e?.currentTarget, lane.session_id || `unbound-${index}`) }, `${lane.events.length} 条事件`) : null),
            h('div', { className: 'pangea-timeline-track', ...(hasRange ? cursor.track(start,span,lane) : {}) },
              hasRange && cursor.record && h('i',{className:'pg-cursor-line','aria-hidden':true,
                'data-pinned':!!cursor.pinned,style:{left:left(cursor.record.time)}}),
              hasRange ? h(React.Fragment, null,
                (lane.segments ?? []).filter(segment => Number.isFinite(segment.start_at_ms) && (Number.isFinite(segment.end_at_ms) || segment.status === 'running')).map(segment => {
                  const finish = Number.isFinite(segment.end_at_ms) ? segment.end_at_ms : live ? end : observed
                  if (!Number.isFinite(finish) || finish < segment.start_at_ms) return null
                  const duration = Math.max(0,(Math.min(finish,start+span) - Math.max(start,segment.start_at_ms)) / span * 100)
                  // A short final interval is still selectable. Keep its minimum
                  // marker inside the last tick without extending the time scale.
                  const width = duration < 1 ? `max(4px, ${duration}%)` : `${duration}%`
                  const position = left(segment.start_at_ms)
                  const bar = {left:duration < 1 ? `min(${position}, 100% - ${width})` : position, width}
                  const label = !live && segment.status === 'running' ? '最后观测执行中' : labels[segment.status] || '边界未知'
                  return h('button', { key: segment.execution_id, type: 'button',
                    ...cursor.focusEntry(cursor.firstExecution.get(lane)?.get(segment.execution_id)),
                    'data-current':cursor.record?.lane===lane && !!segment.execution_id && cursor.record?.event.execution_id===segment.execution_id,
                    className: `pangea-timeline-segment ${!live && segment.status === 'running' ? 'unknown' : segment.status}`, disabled: !lane.session_id, style:bar,
                    title: `${segment.action_id || '任务未记录'} · ${label}\n${time(segment.start_at_ms)} – ${Number.isFinite(segment.end_at_ms) ? time(segment.end_at_ms) : live ? '现在' : '最后观测'}\n点击查看原会话`, 'aria-label': `${segment.action_id || segment.execution_id} ${label}，查看原会话`, onClick: () => open(lane, segment) }, h('span',{className:'pg-window-label','data-long':label.length>4},label))
                }),
                groups[index].map((group, eventIndex) => {
                  const event = group.events[0], grouped = group.events.length > 1
                  return h('button', { key: `${event.seq}:${eventIndex}`, type: 'button', className: `pangea-timeline-event ${grouped ? 'cluster' : event.kind}`, disabled: !grouped && !lane.session_id,
                    ...cursor.focusEntry(cursor.eventLookup.get(event)),
                    'data-current':cursor.record?.lane===lane && group.events.includes(cursor.record?.event),
                    style: { left: left(group.at_ms), transform: `translateX(-${left(group.at_ms)})` },
                    title: grouped ? `${group.events.length} 条相邻事件，展开查看` : `${event.label} · ${time(event.at_ms)}`,
                    'aria-label': grouped ? `${time(group.at_ms)} 起的 ${group.events.length} 条相邻事件，展开查看` : `${event.label} ${time(event.at_ms)}，查看原会话`,
                    'aria-expanded': grouped ? selectedLane === lane && selectedKeys?.size === group.events.length && group.events.every(item => selectedKeys.has(eventKey(item))) : undefined,
                    onClick: e => grouped ? toggleDetails(e?.currentTarget, lane.session_id || `unbound-${index}`, group.events.map(eventKey)) : open(lane, event) }, grouped ? group.events.length : h('i',{'aria-hidden':true}))
                }),
                live ? h('span', { className: 'pangea-timeline-now', style: { left: left(end), transform: 'translateX(-100%)' }, 'aria-label': '现在' }) : null) : null,
              h('div', { className: 'pangea-timeline-unknown' }, (lane.segments ?? []).filter(segment => !Number.isFinite(segment.start_at_ms) || (!Number.isFinite(segment.end_at_ms) && segment.status !== 'running')).map(segment => h('button', { key: segment.execution_id, type: 'button', disabled: !lane.session_id, onClick: () => open(lane, segment) }, `${segment.action_id || segment.execution_id} · ${boundaryLabel(lane, segment)}`)))))))),
      selectedLane ? h('section', { className: 'pangea-timeline-event-list', 'aria-label': '执行事件明细', ref:detailsRef, tabIndex:-1, 'data-tone':(selectedLane.displayIndex ?? lanes.indexOf(selectedLane))%4 },
        h('header', null, h('strong', null, names.get(selectedLane)), h('span', null, `${selectedEvents.length} 条${selectedKeys ? '相邻' : ''}事件`),
          h('button', { type: 'button', onClick: closeDetails, 'aria-label': '收起执行事件明细' }, '收起')),
        h('p', null, selectedLane.session_id ? '选择事件查看原始会话。回合返回和进程退出分别记录。' : '未关联原始会话，仅展示已记录的事件。'),
        h('div', { className:'pg-event-entries','data-scroll-key':'run-event-details' }, selectedEvents.length ? selectedEvents.map((event, index) =>
          h('button', { key: `${eventKey(event)}:${index}`, type: 'button', disabled: !selectedLane.session_id,
            title:[event.label,event.action_id,event.execution_id].filter(Boolean).join(' · '),
            'data-current': cursor.record?.event === event,
            ...cursor.focusEntry(cursor.eventLookup.get(event)), onClick: () => open(selectedLane, event) },
            h('time', null, Number.isFinite(event.at_ms) ? preciseTime(event.at_ms) : '时间未记录'),
            h('strong', null, event.label || '未标注事件'),
            h('small', null, event.action_id || event.execution_id || '任务未记录'),
            selectedLane.session_id && icon('ArrowUpRight')))
          : h('p', {role:'status'}, '当前记录中已找不到所选事件。'))) : null,
      lanes.length ? h('p', { className:'small muted pg-time-caption' },
        '横条表示已记录的执行区间，空白表示没有已知执行区间。选择数字展开相邻事件。') : null,
      (timeline?.notices ?? []).length ? h('details', { className: 'small muted' }, h('summary', null, '记录范围与限制'), h('ul', null, timeline.notices.map((notice, index) => h('li', { key: index }, notice)))) : null)
  }
}
