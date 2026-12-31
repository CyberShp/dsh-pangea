import { VerificationOutput, outputStyle } from './verification-output.js'
import { deskIcon } from './verification-workspace-ui.js'
import { Elapsed, waitMark } from './verification-motion.js'
import { CATEGORY_LABELS, OPERATION_CATEGORIES } from './verification-operations.js'

const size = 50
const names = { running: '执行中', failed: '失败', stopped: '已停止', done: '已完成', info: '记录', issue: '未达预期' }
const join = (...items) => items.filter(Boolean).join(' · ')
const button = (h, label, onClick, attrs) => h('button', { type: 'button', onClick, ...attrs }, label)
const durationText = ms => !Number.isFinite(ms) || ms < 0 ? '' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(ms < 10000 ? 2 : 1) + ' s'

function categoryBadge(h, category) {
  if (!category || !CATEGORY_LABELS[category]) return null
  return h('span', { className: 'vc-cat', 'data-cat': category }, CATEGORY_LABELS[category])
}

function rowHint(row) {
  if (row.case_step) {
    const detail = row.case_step.plan_title || row.case_step.action
    return detail ? '第 ' + row.case_step.index + ' 步 · ' + detail : '第 ' + row.case_step.index + ' 步'
  }
  if (row.checks) return '检查 · ' + row.checks
  if (row.subject && row.subject !== row.message) return row.subject
  if (row.error) return row.error
  return ''
}

function Entry({ React, trace, row, clock, selected, archived, active, scope, onInspect }) {
  const h = React.createElement
  const waiting = row.state === 'running' && !archived && !trace.stale
  const status = archived ? '历史快照' : trace.stale ? '上次同步' : waiting && row.target ? '等待回执' : names[row.state]
  const port = row.query_path && trace.scene?.paths.find(path => path.role === row.query_path)?.wires
    .flatMap(wire => [wire.a, wire.b]).find(end => end.kind === row.target)?.port
  const step = row.case_step
  const showOutput = waiting ? row.stream_id : row.state !== 'running' && row.command_id
  return h('article', { className: 'vc-entry' + (selected ? ' ed-output' : ''), 'data-state': row.state,
    'data-cat': row.category || undefined, 'aria-current': selected, 'data-receipt': showOutput ? row.command_id : undefined },
    h('header', null,
      categoryBadge(h, row.category),
      row.evidence_tag && h('span', { className: 'vc-tag', 'data-blocked': row.blocked || undefined }, row.evidence_tag),
      row.context && h('b', { 'data-device': row.target }, join(row.context, row.controller, port)),
      h('strong', null, row.message),
      h('span', { className: 'vc-status' },
        row.at && h('time', { dateTime: row.at, title: row.at }, clock(row.at)),
        active && waiting && !showOutput && waitMark(h),
        h('span', { className: 'vc-state-pill' }, status),
        waiting && row.at && h(Elapsed, { key: row.at, React, at: row.at }))),
    waiting && selected && trace.stepAction && h('div', { className: 'ed-purpose' }, trace.stepAction),
    row.checks && h('div', { className: 'ed-purpose' }, '检查项　', row.checks),
    row.error && h('div', { className: 'vc-error' }, row.error),
    showOutput ? h(VerificationOutput, { React, row, scope, task: trace.task, active, onInspect })
      : row.subject && h('code', null, row.subject),
    step && h('div', { className: 'vs-step' },
      h('b', null, '第 ' + step.index + ' 步 · ' + (step.plan_title || step.action)),
      step.plan_title && step.action && step.plan_title !== step.action && h('div', null, '原步骤　', step.action),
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
  const [categoryFilter, setCategoryFilter] = React.useState('')
  const log = React.useRef(null)
  const content = React.useRef(null)
  const list = React.useRef(null)
  const anchor = React.useRef(null)
  const userScroll = React.useRef(false)
  const paused = React.useRef(false)
  const current = selected?.key
  const follow = !held && !pin
  const waiting = live && !held && !pin && !categoryFilter && waitingText(trace)
  const recent = held || rows
  const first = recent.find(row => row.command_id && row.state !== 'running')
  const cut = older?.rows?.length && first ? older.rows.findIndex(row => row.command_id === first.command_id) : 0
  const source = cut > 0 ? older.rows.slice(0, cut).concat(recent) : recent
  const cursor = source.findIndex(r => r.key === current)
  // A jump to an earlier phase keeps the path back to the live tail.
  const start = Math.max(0, Math.min(source.length - limit, cursor < 0 ? source.length : cursor))
  const fullChunk = source.slice(start)
  const categoryCounts = React.useMemo(() => {
    const counts = new Map()
    for (const row of fullChunk) {
      if (row.category && CATEGORY_LABELS[row.category]) {
        counts.set(row.category, (counts.get(row.category) || 0) + 1)
      }
    }
    return counts
  }, [fullChunk])
  const activeFilter = categoryFilter && categoryCounts.has(categoryFilter) ? categoryFilter : ''
  const chunk = activeFilter ? fullChunk.filter(row => row.category === activeFilter) : fullChunk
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
    setCategoryFilter('')
    if (pin) setPin(null)
    else if (follow) setPin(selected || rows.at(-1))
  }
  function earlier() {
    if (!hasMore || older?.loading || anchor.current) return
    pause()
    const first = content.current?.querySelector('article')
    anchor.current = first && { node: first, y: first.getBoundingClientRect().top, key: fullChunk[0]?.key }
    show(fullChunk.length + size)
    if (start < size && older?.available) older.request()
  }
  React.useLayoutEffect(() => {
    if (anchor.current && !older?.loading && (anchor.current.key !== fullChunk[0]?.key || !hasMore || older?.error)) {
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
      if ((live && newest && !activeFilter) || replay) pane.scrollTop = pane.scrollHeight
      else reveal(pane, target, true)
    }
    scroll()
    if (typeof ResizeObserver === 'undefined' || pin || !active || (!newest && !replay)) return
    const observer = new ResizeObserver(scroll)
    observer.observe(content.current)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [current, held, pin, active, wide, replay, newest, waiting, activeFilter])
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
  }, [current, held, pin, active, wide, activeFilter])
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
  const showFilters = !side && categoryCounts.size > 0 && fullChunk.length > 1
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
    showFilters && h('div', { className: 'vc-filters', role: 'group', 'aria-label': '按操作大类筛选' },
      h('button', { type: 'button', className: 'vc-filter-pill', 'aria-pressed': !activeFilter,
        onClick: () => setCategoryFilter('') }, '全部', h('small', null, fullChunk.length)),
      OPERATION_CATEGORIES.filter(cat => categoryCounts.has(cat.key)).map(cat =>
        h('button', { key: cat.key, type: 'button', className: 'vc-filter-pill', 'data-cat': cat.key,
          'aria-pressed': activeFilter === cat.key,
          onClick: () => setCategoryFilter(activeFilter === cat.key ? '' : cat.key) },
          cat.label, h('small', null, categoryCounts.get(cat.key))))),
    h('div', { className: 'vc-split' },
      side || h('aside', { className: 'vc-list', ref: list, 'aria-label': '操作记录', onWheel: interact, onTouchStart: interact,
        onPointerDown: e => { if (e.target === list.current) interact(e) }, onScroll },
        moreButton,
        chunk.map(row => {
          const hint = rowHint(row)
          const dur = durationText(row.duration_ms)
          return h('button', { type: 'button', key: row.key, 'data-state': row.state, 'data-cat': row.category || undefined,
            'aria-pressed': row.key === chosen?.key, onClick: () => setPin(row),
            title: join(CATEGORY_LABELS[row.category], row.message, hint, row.note) },
            h('span', { className: 'vc-row-icon' }, graphic(h, row.state, 14)),
            h('span', { className: 'vc-row-body' },
              h('span', { className: 'vc-row-top' },
                categoryBadge(h, row.category),
                h('b', null, row.message || row.subject || row.label)),
              hint && h('span', { className: 'vc-row-hint' }, hint),
              h('small', null, join(row.context || row.label, row.evidence_tag, dur, row.at && clock(row.at)))))
        }),
        !chunk.length && h('span', { className: 'ed-muted' }, activeFilter ? '当前大类暂无记录' : '暂无操作记录')),
      h('div', { className: 'vc-scroll', ref: log, tabIndex: 0, role: 'region', 'aria-label': '命令与回显',
        onScroll, onWheel: interact, onTouchStart: interact, onPointerDown: e => {
          if (e.target === log.current) interact(e)
        }, onKeyDown: e => { if (['Home', 'End', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) interact(e) } },
        h('div', { ref: content, className: 'vc-content' },
          moreButton,
          chunk.map(entry),
          !chunk.length && !waiting && h('div', { className: 'ed-output ed-placeholder', role: 'status' }, active && trace.loading && !trace.stale && waitMark(h), activeFilter ? '当前大类暂无操作记录' : intro),
          waiting && h('div', { className: 'vc-wait' + (!chunk.length ? ' ed-output' : ''), role: 'status' }, active && waitMark(h, 'queued'), waiting)))),
    transport)
}

export const consoleStyle = outputStyle + `
  .ed-shell .ed-main:has(.vr-workspace) .ed-inner { max-width:none; padding-inline:var(--ed-wide-inset,clamp(14px,2.5cqw,40px)); min-height:100%; display:flex; flex-direction:column }
  .ed-shell .ed-main :is(.vr-workspace,.vr-content,.vs-live,.vr-replay,.vr-archive,.vc-console) { min-width:0; display:flex; flex:1; flex-direction:column }
  .ed-shell .ed-main .vr-content .vc-console .ed-subhead { margin:10px 0 8px; min-height:30px }
  .ed-shell .ed-main .vc-console .ed-actions { gap:6px }
  .ed-shell .ed-main .vc-console .vc-expand { color:var(--ed-accent); font-weight:550 }
  .ed-shell .ed-main .vc-console[data-wide=true] { position:fixed; z-index:100; inset:0; background:var(--vd-wash,#f2f6fd); padding:10px 18px 18px; overflow:auto }
  .ed-shell .ed-main .vc-console[data-wide=true] .vc-split { display:flex }
  .ed-shell .ed-main .vc-console[data-wide=true] aside { display:none }
  .ed-shell .ed-main .vc-filters { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:0 0 8px }
  .ed-shell .ed-main button.vc-filter-pill {
    display:inline-flex; align-items:center; gap:5px; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:520;
    color:#475569; background:#fff; border:1px solid #dbe4ef; transition:background .15s,border-color .15s,color .15s
  }
  .ed-shell .ed-main button.vc-filter-pill small { font-size:11px; color:#64748b; font-variant-numeric:tabular-nums }
  .ed-shell .ed-main button.vc-filter-pill:hover { background:#f1f5f9; border-color:#cbd5e1; color:#1e293b }
  .ed-shell .ed-main button.vc-filter-pill[aria-pressed=true] { background:#1e293b; border-color:#1e293b; color:#fff }
  .ed-shell .ed-main button.vc-filter-pill[aria-pressed=true] small { color:#cbd5e1 }
  .ed-shell .ed-main button.vc-filter-pill[data-cat=fault][aria-pressed=true] { background:#c2410c; border-color:#c2410c }
  .ed-shell .ed-main button.vc-filter-pill[data-cat=cleanup][aria-pressed=true] { background:#0f766e; border-color:#0f766e }
  .ed-shell .ed-main button.vc-filter-pill[data-cat=business][aria-pressed=true] { background:#1d4ed8; border-color:#1d4ed8 }
  .ed-shell .ed-main button.vc-filter-pill[data-cat=observe][aria-pressed=true] { background:#0369a1; border-color:#0369a1 }
  .ed-shell .ed-main .vc-split {
    display:grid; grid-template-columns:minmax(248px,32fr) minmax(0,68fr); gap:0; flex:1;
    min-height:clamp(300px,calc(100vh - 370px),580px); position:relative;
    background:#fff; border:1px solid var(--vd-line); border-radius:14px; overflow:hidden;
    box-shadow:0 2px 10px #17345b08
  }
  .ed-shell .ed-main .vc-split>aside,.ed-shell .ed-main .vc-scroll {
    min-width:0; height:0; min-height:100%; overflow:auto; overscroll-behavior:contain;
    scrollbar-width:thin; scrollbar-color:#cbd5e1 transparent; flex:1
  }
  .ed-shell .ed-main .vc-split>aside::-webkit-scrollbar,
  .ed-shell .ed-main .vc-scroll::-webkit-scrollbar { width:6px; height:6px }
  .ed-shell .ed-main .vc-split>aside::-webkit-scrollbar-track,
  .ed-shell .ed-main .vc-scroll::-webkit-scrollbar-track { background:transparent }
  .ed-shell .ed-main .vc-split>aside::-webkit-scrollbar-thumb,
  .ed-shell .ed-main .vc-scroll::-webkit-scrollbar-thumb { background:#cbd5e1; border-radius:999px }
  .ed-shell .ed-main .vc-split>aside::-webkit-scrollbar-thumb:hover,
  .ed-shell .ed-main .vc-scroll::-webkit-scrollbar-thumb:hover { background:#94a3b8 }
  .ed-shell .ed-main .vc-split>aside {
    border:0; border-right:1px solid var(--vd-line); border-radius:0; padding:8px; background:#f8fafc
  }
  .ed-shell .ed-main .vc-scroll {
    border:0; border-radius:0; background:#fff; color:var(--vd-ink);
    font-variant-numeric:tabular-nums; user-select:text
  }
  .ed-shell .ed-main .vc-scroll:focus-visible { outline:2px solid #64748b; outline-offset:-2px }
  .ed-shell .ed-main .vc-list>button:not(.vc-more) {
    display:flex; align-items:flex-start; width:100%; text-align:left; justify-content:flex-start;
    padding:9px 10px; gap:8px; font-size:13px; color:#334155; border-radius:10px;
    border:1px solid transparent; margin-bottom:3px; transition:background .14s,border-color .14s,box-shadow .14s
  }
  .ed-shell .ed-main .vc-list>button:not(.vc-more):hover { background:#f1f5f9 }
  .ed-shell .ed-main .vc-row-icon { display:inline-flex; align-items:center; padding-top:2px; color:#64748b; flex:none }
  .ed-shell .ed-main .vc-list>button[data-state=done] .vc-row-icon { color:#0f766e }
  .ed-shell .ed-main .vc-list>button[data-state=running] .vc-row-icon { color:#2563eb }
  .ed-shell .ed-main .vc-list>button:is([data-state=issue],[data-state=failed]) .vc-row-icon { color:#dc2626 }
  .ed-shell .ed-main .vc-row-body { display:grid; gap:3px; min-width:0; flex:1 }
  .ed-shell .ed-main .vc-row-top { display:flex; align-items:center; gap:6px; min-width:0 }
  .ed-shell .ed-main .vc-list b { text-overflow:ellipsis; overflow:hidden; white-space:nowrap; font-weight:560; color:#1e293b; flex:1; min-width:0 }
  .ed-shell .ed-main .vc-row-hint {
    font-size:12px; color:#475569; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
    font-family:var(--pangea-font,"PingFang SC","Microsoft YaHei",sans-serif)
  }
  .ed-shell .ed-main .vc-list small { color:#64748b; font-size:11.5px; font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .vc-list>button[aria-pressed=true] {
    background:#fff; color:#0f3f88; border-color:#c7dcfb;
    box-shadow:0 1px 3px #15345e12, inset 3px 0 #3b82f6
  }
  .ed-shell .ed-main .vc-list>button[aria-pressed=true] b { color:#0f3f88 }
  .ed-shell .ed-main .vc-list>button[data-state=running] { color:var(--ed-accent) }
  .ed-shell .ed-main .vc-list>button:is([data-state=issue],[data-state=failed]) { color:var(--ed-bad) }
  .ed-shell .ed-main .vc-list>button:is([data-state=issue],[data-state=failed])[aria-pressed=true] {
    border-color:#f5c2b8; box-shadow:0 1px 3px #7f1d1d12, inset 3px 0 #dc2626
  }
  .ed-shell .ed-main .vc-cat,.ed-shell .ed-main .vc-tag {
    display:inline-flex; align-items:center; flex:none; font-size:11px; line-height:1.35; font-weight:560;
    padding:1px 6px; border-radius:5px; white-space:nowrap; letter-spacing:.01em
  }
  .ed-shell .ed-main .vc-cat[data-cat=preflight] { background:#eef2f7; color:#475569 }
  .ed-shell .ed-main .vc-cat[data-cat=observe] { background:#e0f2fe; color:#0369a1 }
  .ed-shell .ed-main .vc-cat[data-cat=fault] { background:#ffedd5; color:#c2410c }
  .ed-shell .ed-main .vc-cat[data-cat=business] { background:#e0e7ff; color:#3730a3 }
  .ed-shell .ed-main .vc-cat[data-cat=cleanup] { background:#dcfce7; color:#15803d }
  .ed-shell .ed-main .vc-cat[data-cat=other] { background:#f1f5f9; color:#475569 }
  .ed-shell .ed-main .vc-tag { background:#eff6ff; color:#1d4ed8 }
  .ed-shell .ed-main .vc-tag[data-blocked=true] { background:#fee2e2; color:#b91c1c }
  .ed-shell .ed-main .vc-split time { flex:none; white-space:nowrap; font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .vc-content :is(.vc-entry,.ed-output) {
    display:block; background:none; box-shadow:none; border-radius:0; border:0; margin:0;
    min-height:0; padding:15px 20px; overflow-wrap:anywhere
  }
  .ed-shell .ed-main .vc-entry+.vc-entry { border-top:1px solid #eef2f7 }
  .ed-shell .ed-main .vc-entry[aria-current=true] { background:#f8fbff; box-shadow:inset 3px 0 #3b82f6 }
  .ed-shell .ed-main .vc-entry:is([data-state=failed],[data-state=issue]) { box-shadow:inset 3px 0 #e05246 }
  .ed-shell .ed-main .vc-entry header {
    display:flex; gap:6px 10px; flex-wrap:wrap; align-items:center;
    color:#64748b; font-size:12px; margin:0 0 8px; padding:0; border:none; background:none
  }
  .ed-shell .ed-main .vc-entry header strong { color:#0f172a; font-weight:600; font-size:14px }
  .ed-shell .ed-main .vc-entry header b {
    color:#0f766e; background:#f0fdfa; border:1px solid #ccfbf1; padding:1px 7px; border-radius:5px; font-weight:550; font-size:11.5px
  }
  .ed-shell .ed-main .vc-entry header b[data-device=array] { color:#1d4ed8; background:#eff6ff; border-color:#dbeafe }
  .ed-shell .ed-main .vc-entry .vc-status { display:flex; align-items:center; gap:8px; margin-left:auto; font-size:12px }
  .ed-shell .ed-main .vc-entry .vc-state-pill {
    padding:1px 7px; border-radius:999px; background:#f1f5f9; color:#475569; font-weight:540
  }
  .ed-shell .ed-main .vc-entry[data-state=done] .vc-state-pill { background:#ecfdf5; color:#047857 }
  .ed-shell .ed-main .vc-entry[data-state=running] .vc-state-pill { background:#fffbeb; color:#b45309 }
  .ed-shell .ed-main .vc-entry:is([data-state=failed],[data-state=issue]) .vc-state-pill { background:#fef2f2; color:#b91c1c }
  .ed-shell .ed-main .vc-entry .vc-error {
    color:#b91c1c; background:#fef2f2; border:1px solid #fecaca; border-radius:8px;
    padding:7px 11px; margin:6px 0; font-size:12.5px
  }
  .ed-shell .ed-main .vc-entry footer { color:#64748b; font-size:11.5px; padding:0; margin:8px 0 0; background:none; border:0 }
  .ed-shell .ed-main .vc-entry>code {
    display:block; white-space:pre-wrap; font:13px/1.55 var(--ed-mono); color:#0f766e;
    background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 12px; margin:6px 0
  }
  .ed-shell .ed-main .vc-entry .vs-step {
    margin:9px 0 2px; padding:9px 12px; border-radius:9px; background:#f8fafc;
    border:1px solid #e2e8f0; color:#334155; font-size:12.5px; line-height:1.55
  }
  .ed-shell .ed-main .vc-entry .vs-step b { color:#0f172a; font-weight:600 }
  .ed-shell .ed-main .vc-wait { padding:14px 20px; font-size:13px; background:#f8fbff; color:#1d4ed8; border-top:1px solid #eef2f7 }
  .ed-shell .ed-main button.vc-more { width:100%; color:var(--ed-accent); padding:8px; font-size:12px; border-radius:8px; margin-bottom:4px }
  .ed-shell .ed-main .vc-scroll button.vc-more { background:#f8fafc; color:var(--ed-accent); border-radius:0; border-bottom:1px solid #eef2f7; margin:0 }
  .ed-shell .ed-main .vc-scroll button.vc-more:hover { background:#f1f5f9 }
  .ed-shell .ed-main .vs-live .ed-stages {
    grid-template-columns:repeat(5,minmax(0,1fr)); gap:4px; margin-top:10px;
    padding:4px; background:#fff; border:1px solid var(--vd-line); border-radius:12px
  }
  .ed-shell .ed-main .vs-live button.ed-stage { padding:5px 10px; gap:8px; font-size:13px; height:36px; border-radius:8px }
  .ed-shell .ed-main .vs-live button.ed-stage:after { display:none }
  .ed-shell .ed-main .vc-monitor {
    margin-top:8px; border:1px solid var(--vd-line); border-radius:12px; background:#fff;
    color:#375173; font-size:13px; padding:0 12px
  }
  .ed-shell .ed-main .vc-monitor>summary { padding:8px 2px; cursor:pointer; user-select:none; font-weight:540 }
  .ed-shell .ed-main .vc-monitor>summary:hover { color:var(--ed-accent) }
  .ed-shell .ed-main .vc-monitor>summary small { font-size:12px; margin-left:10px; color:var(--ed-quiet); font-weight:400 }
  .ed-shell .ed-main .vc-monitor>div { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(342px,100%),1fr)); gap:10px; align-items:start; padding-bottom:8px }
  .ed-shell .ed-main .vc-monitor:not([open])>div { display:none }
  .ed-shell .ed-main .vc-monitor :is(.vt-flow,.vs-scene) { margin:0 0 4px }
  .ed-shell .ed-main .vr-archive .vc-split .ed-log { overflow-wrap:anywhere; padding:9px 10px; border-radius:9px }
  .ed-shell .ed-main .vr-archive .vr-pages { position:sticky; bottom:0; background:#f8fafc; z-index:1; padding-bottom:4px }
  @container ed (max-width:920px) {
    .ed-shell .ed-main .vs-live .ed-stage small { display:none }
    .ed-shell .ed-main .vc-console .ed-actions { margin-left:auto }
  }
  @container ed (max-width:680px) {
    .ed-shell .ed-main .vc-split { display:flex; flex-direction:column; gap:0; min-height:380px }
    .ed-shell .ed-main .vc-split>aside { min-height:0; height:auto; max-height:150px; flex:none; border-right:0; border-bottom:1px solid var(--vd-line) }
    .ed-shell .ed-main .vc-split>.vc-list { display:flex; flex-wrap:nowrap; gap:6px }
    .ed-shell .ed-main .vc-list>button:not(.vc-more),.ed-shell .ed-main .vc-list>button.vc-more { flex:none; width:auto; max-width:220px; margin-bottom:0 }
    .ed-shell .ed-main .vc-split .vc-scroll { min-height:240px; height:auto; flex:1 0 0 }
    .ed-shell .ed-main .vs-live .ed-stages { display:flex; overflow:auto }
    .ed-shell .ed-main .vs-live button.ed-stage { flex:none; font-size:12px; gap:5px }
    .ed-shell .ed-main .vc-content :is(.vc-entry,.ed-output) { padding:12px 14px }
  }
`
