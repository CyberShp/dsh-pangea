import { VerificationOutput, outputStyle } from './verification-output.js'
import { deskIcon } from './verification-workspace-ui.js'
import { Elapsed, waitMark } from './verification-motion.js'

const size = 50
const names = { running: '执行中', failed: '失败', stopped: '已停止', done: '已完成', info: '记录', issue: '未达预期' }
const join = (...items) => items.filter(Boolean).join(' · ')
const button = (h, label, onClick, attrs) => h('button', { type: 'button', onClick, ...attrs }, label)

function Entry({ React, trace, row, clock, selected, archived, active, scope, onInspect }) {
  const h = React.createElement
  const waiting = row.state === 'running' && !archived && !trace.stale
  const status = archived ? '历史快照' : trace.stale ? '上次同步' : waiting && row.target ? '等待回执' : names[row.state]
  const port = row.query_path && trace.scene?.paths.find(path => path.role === row.query_path)?.wires
    .flatMap(wire => [wire.a, wire.b]).find(end => end.kind === row.target)?.port
  const step = row.case_step
  const showOutput = waiting ? row.stream_id : row.state !== 'running' && row.command_id
  return h('article', { className: 'vc-entry' + (selected ? ' ed-output' : ''), 'data-state': row.state,
    'aria-current': selected, 'data-receipt': showOutput ? row.command_id : undefined },
    h('header', null,
      row.at && h('time', { dateTime: row.at, title: row.at }, clock(row.at)),
      row.context && h('b', { 'data-device': row.target }, join(row.context, row.controller, port)),
      h('strong', null, row.message),
      h('span', { className: 'vc-status' }, active && waiting && !showOutput && waitMark(h), status, waiting && row.at && h(Elapsed, { key: row.at, React, at: row.at }))),
    waiting && selected && trace.stepAction && h('div', { className: 'ed-purpose' }, trace.stepAction),
    row.checks && h('div', { className: 'ed-purpose' }, '检查项　', row.checks),
    row.error && h('div', { className: 'vc-error' }, row.error),
    showOutput ? h(VerificationOutput, { React, row, scope, task: trace.task, active, onInspect })
      : row.subject && h('code', null, row.subject),
    step && h('div', { className: 'vs-step' },
      h('b', null, '第 ' + step.index + ' 步 · ' + step.action),
      step.expected && h('div', null, '预期　', step.expected),
      step.observed && h('div', null, '实测　', step.observed)),
    h('footer', null, join(row.label, row.note, row.last_response_at && '最近响应 ' + clock(row.last_response_at))))
}

// Never attach a previous response to the next case step. A pending marker
// only establishes that a request is in progress, not what it will return.
function waitingText(trace) {
  if (!trace.running || trace.stale || trace.fault || trace.task.cancelling ||
      trace.logs.some(row => row.state === 'running')) return ''
  if (trace.model.cursor === 2) {
    return trace.logs.some(row => row.command_id && row.stage === 2)
      ? '等待执行器上报下一项操作或用例结果' : '已进入执行阶段，尚未收到业务命令回执'
  }
  return trace.model.message || '等待执行器上报具体操作…'
}

function reveal(list, selected, alignTop) {
  if (!list || !selected) return
  const box = list.getBoundingClientRect()
  const row = selected.getBoundingClientRect()
  if (alignTop || row.top < box.top) list.scrollTop += row.top - box.top
  else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom
  if (row.left < box.left) list.scrollLeft += row.left - box.left
  else if (row.right > box.right) list.scrollLeft += row.right - box.right
}

// Live and replay share the same bounded tail. Only transcript metadata is
// paged here. Each visible entry owns its own scoped, cancellable text read.
export function VerificationConsole({ React, trace, clock, graphic, rows, selected, scope, active, pin, setPin,
  mode, onReplay, onPause, older, side, transport, tools }) {
  const h = React.createElement
  const live = mode === 'live'
  const replay = mode === 'replay'
  const [wide, expand] = React.useState(false)
  const [held, hold] = React.useState(null)
  const [limit, show] = React.useState(size)
  const log = React.useRef(null)
  const content = React.useRef(null)
  const list = React.useRef(null)
  const anchor = React.useRef(null)
  const userScroll = React.useRef(false)
  const paused = React.useRef(false)
  const current = selected?.key
  const follow = !held && !pin
  const waiting = live && !held && !pin && waitingText(trace)
  const recent = held || rows
  const first = recent.find(row => row.command_id && row.state !== 'running')
  const cut = older?.rows?.length && first ? older.rows.findIndex(row => row.command_id === first.command_id) : 0
  const source = cut > 0 ? older.rows.slice(0, cut).concat(recent) : recent
  const cursor = source.findIndex(r => r.key === current)
  // A jump to an earlier phase keeps the path back to the live tail.
  const start = Math.max(0, Math.min(source.length - limit, cursor < 0 ? source.length : cursor))
  const chunk = source.slice(start)
  const lastSeen = held?.findLast(row => row.command_id && row.state !== 'running')
  const previous = lastSeen ? rows.findIndex(r => r.key === lastSeen.key) : -1
  const hasMore = start > 0 || !!older?.available
  const newest = !pin && !held && !trace.fault && (!trace.firstError || selected !== trace.firstError)
  const pause = () => {
    paused.current = true
    if (live && !held) hold(rows)
    if (!live) onPause()
  }
  function resume() {
    paused.current = userScroll.current = false
    hold(null)
    show(size)
    if (pin) setPin(null)
    else if (follow) setPin(selected || rows.at(-1))
  }
  function earlier() {
    if (!hasMore || older?.loading || anchor.current) return
    pause()
    const first = content.current?.querySelector('article')
    anchor.current = first && { node: first, y: first.getBoundingClientRect().top, key: chunk[0]?.key }
    show(chunk.length + size)
    if (start < size && older?.available) older.request()
  }
  React.useLayoutEffect(() => {
    if (anchor.current && !older?.loading && (anchor.current.key !== chunk[0]?.key || !hasMore || older?.error)) {
      const { node, y } = anchor.current
      if (node.isConnected) log.current.scrollTop += node.getBoundingClientRect().top - y
      anchor.current = null
    }
  })
  React.useLayoutEffect(() => {
    if (!live || !held || !pin) return
    if (!source.some(r => r.key === pin.key)) hold(null)
    else reveal(log.current, content.current?.querySelector('[aria-current=true]'), true)
  }, [pin])
  React.useLayoutEffect(() => {
    if (held) return
    userScroll.current = false
    paused.current = !!pin
    const pane = log.current
    const target = content.current?.querySelector('[aria-current=true]')
    const scroll = () => {
      if (paused.current && !pin) return
      if ((live && newest) || replay) pane.scrollTop = pane.scrollHeight
      else reveal(pane, target, true)
    }
    scroll()
    if (typeof ResizeObserver === 'undefined' || pin || !active || !newest && !replay) return
    const observer = new ResizeObserver(scroll)
    observer.observe(content.current)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [current, held, pin, active, wide, replay, newest, waiting])
  React.useLayoutEffect(() => {
    const rail = list.current
    if (!rail || held || !active || wide) return
    // The work plan can finish loading after the initial selection. A size
    // change must keep the rail aligned without stealing manual scroll.
    const showSelection = () => {
      if (!userScroll.current) reveal(rail, rail.querySelector('[aria-pressed=true]'))
    }
    showSelection()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(showSelection)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [current, held, pin, active, wide])
  React.useEffect(() => {
    if (!wide) return
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); expand(false) } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [wide])
  function interact(event) {
    userScroll.current = true
    if (!live || event.deltaY < 0) pause()
  }
  function onScroll(e) {
    if (!userScroll.current) return
    const box = e.currentTarget
    if (box.scrollTop + box.clientHeight < box.scrollHeight - 3) pause()
    if (box.scrollTop < 24 && (live || replay)) earlier()
  }
  const chosen = chunk.find(row => row.key === current) || chunk.at(-1)
  const amount = previous < 0 ? 0 : rows.slice(previous + 1).filter(r => r.command_id && r.state !== 'running').length
  const back = pin || held
  const intro = trace.stale ? '等待恢复同步' : trace.loading ? '正在读取操作记录…' :
    trace.model.message || trace.task.outcome_summary || trace.model.title || '此任务没有操作记录'
  const moreButton = hasMore && button(h, older?.loading ? h(React.Fragment, null, waitMark(h), '正在加载…') : older?.error ? '重试加载历史' : '加载更早记录', earlier,
    { disabled: !!older?.loading, className: 'vc-more' })
  const entry = row => {
    const past = live && row.state === 'running' && !trace.logs.some(item => item.key === row.key)
    return h(Entry, { React, key: row.key, row, trace, scope, clock, active,
      selected: chosen?.key === row.key, archived: past, onInspect: pause })
  }
  return h('section', { className: 'vc-console ed-inspect', 'data-wide': wide, 'aria-label': replay ? '回放详情' : '操作详情' },
    h('header', { className: 'ed-subhead' },
      h('h3', null, '操作详情'),
      live && trace.model.step && h('span', { className: 'ed-step' }, '用例第 ' + trace.model.step.join(' / ') + ' 步'),
      h('div', { className: 'ed-actions' },
        tools,
        live && trace.fault && chosen?.key !== trace.fault.key && h('span', { className: 'ed-attention' }, '有异常'),
        live && chosen?.command_id && chosen.state !== 'running' && button(h, '从这条回放', () => onReplay(chosen.command_id), { className: 'vs-replay-at' }),
        live && (back || selected || rows.length > 0) && button(h, back ? join(amount > 0 && amount + ' 条新记录', pin ? '回到当前' : '回到最新') :
          selected && selected === trace.firstError ? '固定异常回执' : trace.running ? '跟随最新' : '固定记录', resume,
          { className: 'ed-follow', 'aria-pressed': follow, title: back ? '继续跟随任务' : '固定当前记录' }),
        button(h, h(React.Fragment, null, deskIcon(h, 'fit', 16), wide ? '还原' : '放大'), () => expand(!wide),
          { 'aria-pressed': wide, className: 'vc-expand', 'aria-label': wide ? '还原操作详情' : '放大操作详情' }))),
    h('div', { className: 'vc-split' },
      side || h('aside', { className: 'vc-list', ref: list, 'aria-label': '操作记录', onWheel: interact, onTouchStart: interact,
        onPointerDown: e => { if (e.target === list.current) interact(e) }, onScroll },
        moreButton,
        chunk.map(row => h('button', { type: 'button', key: row.key, 'data-state': row.state,
          'aria-pressed': row.key === chosen?.key, onClick: () => setPin(row), title: join(row.message, row.subject, row.note) },
          graphic(h, row.state, 15), h('span', null, h('b', null, row.message || row.subject || row.label),
            h('small', null, join(row.context || row.label, row.at && clock(row.at)))))),
        !chunk.length && h('span', { className: 'ed-muted' }, '暂无操作记录')),
      h('div', { className: 'vc-scroll', ref: log, tabIndex: 0, role: 'region', 'aria-label': '命令与回显',
        onScroll, onWheel: interact, onTouchStart: interact, onPointerDown: e => {
          if (e.target === log.current) interact(e)
        }, onKeyDown: e => { if (['Home', 'End', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) interact(e) } },
        h('div', { ref: content, className: 'vc-content' },
          moreButton,
          chunk.map(entry),
          !chunk.length && !waiting && h('div', { className: 'ed-output ed-placeholder', role: 'status' }, active && trace.loading && !trace.stale && waitMark(h), intro),
          waiting && h('div', { className: 'vc-wait' + (!chunk.length ? ' ed-output' : ''), role: 'status' }, active && waitMark(h, 'queued'), waiting)))),
    transport)
}

export const consoleStyle = outputStyle + `
  .ed-shell .ed-main:has(.vr-workspace) .ed-inner { max-width:none; padding-inline:var(--ed-wide-inset,clamp(14px,2.5cqw,40px)); min-height:100%; display:flex; flex-direction:column }
  .ed-shell .ed-main :is(.vr-workspace,.vr-content,.vs-live,.vr-replay,.vr-archive,.vc-console) { min-width:0; display:flex; flex:1; flex-direction:column }
  .ed-shell .ed-main .vr-content .vc-console .ed-subhead { margin:6px 0 8px; min-height:30px }
  .ed-shell .ed-main .vc-console .ed-actions { gap:4px }
  .ed-shell .ed-main .vc-console .vc-expand { color:var(--ed-accent); font-weight:550 }
  .ed-shell .ed-main .vc-console[data-wide=true] { position:fixed; z-index:100; inset:0; background:var(--vd-wash,#f2f6fd); padding:8px 16px 16px; overflow:auto }
  .ed-shell .ed-main .vc-split { display:grid; grid-template-columns:minmax(196px,28fr) minmax(0,72fr); gap:14px; flex:1; min-height:clamp(196px,calc(60vh - 242px),322px); position:relative }
  .ed-shell .ed-main .vc-console[data-wide=true] .vc-split { display:flex }
  .ed-shell .ed-main .vc-console[data-wide=true] aside { display:none }
  .ed-shell .ed-main .vc-split>aside,.ed-shell .ed-main .vc-scroll { min-width:0; height:0; min-height:100%; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; border-radius:11px; flex:1 }
  .ed-shell .ed-main .vc-split>aside { border:1px solid var(--vd-line); padding:5px; background:#fff; scrollbar-color:#91b7f0 transparent }
  .ed-shell .ed-main .vc-scroll { border:1px solid var(--vd-line); background:white; color:var(--vd-ink); scrollbar-color:#96b6e2 transparent; font-variant-numeric:tabular-nums; user-select:text }
  .ed-shell .ed-main .vc-scroll:focus-visible { outline:2px solid #2682f4; outline-offset:2px }
  .ed-shell .ed-main .vc-list>button:not(.vc-more) { display:flex; width:100%; text-align:left; justify-content:flex-start; padding:9px 10px; gap:9px; font-size:13px; color:var(--vd-muted) }
  .ed-shell .ed-main .vc-split time { flex:none; white-space:nowrap; font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .vc-list>button>span { display:grid; gap:3px; min-width:0 }
  .ed-shell .ed-main .vc-list b { text-overflow:ellipsis; overflow:hidden; white-space:nowrap; font-weight:530 }
  .ed-shell .ed-main .vc-list small { color:var(--vd-muted); font-size:12px }
  .ed-shell .ed-main .vc-list>button[aria-pressed=true] { background:var(--ed-pick); color:#134ea5 }
  .ed-shell .ed-main .vc-list>button[data-state=running] { color:var(--ed-accent); font-weight:550 }
  .ed-shell .ed-main .vc-list>button:is([data-state=issue],[data-state=failed]) { color:var(--ed-bad) }
  .ed-shell .ed-main .vc-content :is(.vc-entry,.ed-output) { display:block; background:none; box-shadow:none; border-radius:0; border:0; margin:0; min-height:0; padding:13px 18px; overflow-wrap:anywhere }
  .ed-shell .ed-main .vc-entry+.vc-entry { border-top:1px solid var(--vd-line) }
  .ed-shell .ed-main .vc-entry[aria-current=true] { box-shadow:inset 3px 0 #2481ef; background:#eff6ff }
  .ed-shell .ed-main .vc-entry:is([data-state=failed],[data-state=issue]) { box-shadow:inset 3px 0 #eb735e }
  .ed-shell .ed-main .vc-entry header { display:flex; gap:4px 11px; flex-wrap:wrap; align-items:baseline; color:var(--vd-muted); font-size:12px; margin:0 0 5px; padding:0; border:none; background:none }
  .ed-shell .ed-main .vc-entry header strong { color:var(--vd-ink); font-weight:550; font-size:14px }
  .ed-shell .ed-main .vc-entry header b { color:#057768; font-weight:550 }
  .ed-shell .ed-main .vc-entry header b[data-device=array] { color:#1664cb }
  .ed-shell .ed-main .vc-entry .vc-status { display:flex; align-items:center; gap:7px; margin-left:auto }
  .ed-shell .ed-main .vc-entry[data-state=running] .vc-status { color:#955300 }
  .ed-shell .ed-main .vc-entry:is([data-state=failed],[data-state=issue]) .vc-status,.ed-shell .ed-main .vc-entry .vc-error { color:var(--ed-bad) }
  .ed-shell .ed-main .vc-entry footer { color:var(--vd-muted); font-size:12px; padding:0; margin:5px 0 0; background:none; border:0 }
  .ed-shell .ed-main .vc-entry>code { display:block; white-space:pre-wrap; font:13px/1.55 var(--ed-mono); color:#016f65 }
  .ed-shell .ed-main .vc-entry .vs-step { margin:7px 0 }
  .ed-shell .ed-main .vc-wait { padding:14px 18px; font-size:13px; background:#eff6ff; color:var(--ed-accent) }
  .ed-shell .ed-main button.vc-more { width:100%; color:var(--ed-accent); padding:8px; font-size:12px }
  .ed-shell .ed-main .vc-scroll button.vc-more { background:#eff6ff; color:var(--ed-accent) }
  .ed-shell .ed-main .vc-scroll button.vc-more:hover { background:#deedff }
  .ed-shell .ed-main .vs-live .ed-stages { grid-template-columns:repeat(5,minmax(0,1fr)); gap:4px; margin-top:10px }
  .ed-shell .ed-main .vs-live button.ed-stage { padding:5px 9px; gap:8px; font-size:13px; height:36px }
  .ed-shell .ed-main .vs-live button.ed-stage:after { display:none }
  .ed-shell .ed-main .vc-monitor { margin-top:5px; border-block:1px solid var(--vd-line); color:#375173; font-size:13px }
  .ed-shell .ed-main .vc-monitor>summary { padding:6px 8px; cursor:pointer; user-select:none }
  .ed-shell .ed-main .vc-monitor>summary:hover { color:var(--ed-accent) }
  .ed-shell .ed-main .vc-monitor>summary small { font-size:12px; margin-left:10px; color:var(--ed-quiet) }
  .ed-shell .ed-main .vc-monitor>div { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(342px,100%),1fr)); gap:10px; align-items:start }
  .ed-shell .ed-main .vc-monitor:not([open])>div { display:none }
  .ed-shell .ed-main .vc-monitor :is(.vt-flow,.vs-scene) { margin:0 0 8px }
  .ed-shell .ed-main .vr-archive .vc-split .ed-log { overflow-wrap:anywhere; padding:10px 9px }
  .ed-shell .ed-main .vr-archive .vr-pages { position:sticky; bottom:0; background:white; z-index:1 }
  @container ed (max-width:920px) {
    .ed-shell .ed-main .vs-live .ed-stage small { display:none }
    .ed-shell .ed-main .vc-console .ed-actions { margin-left:auto }
  }
  @container ed (max-width:680px) {
    .ed-shell .ed-main .vc-split { display:flex; flex-direction:column; gap:8px; min-height:360px }
    .ed-shell .ed-main .vc-split>aside { min-height:0; height:auto; max-height:135px; flex:none }
    .ed-shell .ed-main .vc-split>.vc-list { display:flex; flex-wrap:nowrap }
    .ed-shell .ed-main .vc-list>button:not(.vc-more),.ed-shell .ed-main .vc-list>button.vc-more { flex:none; width:auto; max-width:200px }
    .ed-shell .ed-main .vc-split .vc-scroll { min-height:230px; height:auto; flex:1 0 0 }
    .ed-shell .ed-main .vs-live .ed-stages { display:flex; overflow:auto }
    .ed-shell .ed-main .vs-live button.ed-stage { flex:none; font-size:12px; gap:5px }
    .ed-shell .ed-main .vc-content :is(.vc-entry,.ed-output) { padding:12px }
  }
`
