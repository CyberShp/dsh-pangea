import { styleOnce } from './verification-workspace-ui.js'

// Transcript "at" is the receipt time, after the command returned. Replay
// follows append order even if the wall clock moved backwards.
function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(value)) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

export function replayDelay(records, position, speed = 1) {
  if (!records?.[position] || !records[position + 1]) return 0
  const at = timestamp(records[position].at)
  const next = timestamp(records[position + 1].at)
  const delay = at == null || next == null || next < at ? 1600 : Math.max(650, Math.min(next - at, 4000))
  return Math.round(delay / (Number.isFinite(speed) && speed > 0 ? speed : 1))
}

const failure = row => row.state === 'failed' || row.state === 'issue'
const clock = (time, precise = false) => {
  const value = new Date(time)
  return value.toTimeString().slice(0, 8) + (precise ? '.' + String(value.getMilliseconds()).padStart(3, '0') : '')
}
const elapsed = ms => ms < 1000 ? Math.round(ms) + ' ms' : ms < 60000
  ? +(ms / 1000).toFixed(2) + ' s' : Math.floor(ms / 60000) + ' 分 ' + Math.floor(ms / 1000 % 60) + ' 秒'
const same = (a, b) => a === b || (a?.key != null && a.key === b?.key)
const status = { failed: '失败', issue: '异常', stopped: '停止', done: '完成', running: '执行中' }

function device(row) {
  if (row.target === 'host') return '主机'
  if (row.target === 'array') {
    const ctrl = String(row.controller ?? '').trim().toUpperCase()
    return /^[0-9]?[A-H]$|^[0-7]$/.test(ctrl) ? '阵列 ' + ctrl : '阵列'
  }
  return row.context === '后台任务' || row.target === 'bg' ? '后台' : '其他'
}

function interval(row, now) {
  const at = timestamp(row.at)
  const started = timestamp(row.started_at)
  if (row.state === 'running') {
    // For older pending actions "at" may be a snapshot, not a start time.
    // A stale feed never advances; retain only a previously observed extent.
    if (started == null) return { start: at, end: at }
    return { start: started, end: Math.max(started, now ?? started) }
  }
  if (at == null) return { start: null, end: null }
  if (started != null) return { start: Math.min(started, at), end: at }
  const duration = row.duration_ms
  return { start: Number.isFinite(duration) && duration > 0 && duration <= at ? at - duration : at, end: at }
}

function describe(item) {
  const { row, start, end, index } = item
  return [device(row), row.command_id || '第 ' + (index + 1) + ' 条', status[row.state], row.message, row.subject,
    end == null ? '时间未知' : clock(end, true), end > start && elapsed(end - start)].filter(Boolean).join(' · ')
}

// Allocate rows by genuine half-open execution intervals, before rounding
// anything to pixels. Points have no measured extent and cannot imply overlap.
function timeline(records, now) {
  const devices = new Map(), missing = [], events = [], items = []
  let first = Infinity, last = -Infinity
  records.forEach((row, index) => {
    const item = { row, index, ...interval(row, now) }
    items.push(item)
    if (item.end == null) { missing.push(item); return }
    first = Math.min(first, item.start)
    last = Math.max(last, item.end)
    const label = device(row)
    if (!devices.has(label)) devices.set(label, [])
    devices.get(label).push(item)
    if (item.end > item.start) events.push([item.start, 1], [item.end, -1])
  })
  let peak = 0, count = 0
  for (const [, delta] of events.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    count += delta
    peak = Math.max(peak, count)
  }
  const priority = label => label === '主机' ? 0 : label.startsWith('阵列') ? 1 : 2
  const lanes = [...devices.keys()].sort((a, b) => priority(a) - priority(b) || a.localeCompare(b)).map(label => {
    const tracks = []
    for (const item of devices.get(label).sort((a, b) => a.start - b.start || a.index - b.index)) {
      const point = item.start === item.end
      let track = point ? tracks[0] : tracks.find(t => t.until <= item.start)
      if (!track) {
        track = { until: -Infinity, items: [] }
        tracks.push(track)
      }
      track.items.push(item)
      if (!point) track.until = item.end
    }
    return { label, tracks }
  })
  return { lanes, peak, first, last, missing, failures: items.filter(item => failure(item.row)) }
}

// Pack colliding hit areas, not execution times. A compact count replaces
// overlapping short marks, while a group opens the exact underlying records.
function cluster(items, scale, width) {
  const groups = []
  // A sustained burst must not collapse the whole time axis into one pill.
  // Bound each cluster to one readable time bin in the current viewport.
  const columns = Math.max(1, Math.floor(width / 30))
  const pitch = width / columns
  for (const item of items) {
    const start = scale(item.start)
    const end = scale(item.end)
    if (end - start >= pitch) {
      groups.push({ items: [item], left: start, right: end })
      continue
    }
    const bin = Math.min(columns - 1, Math.floor((start + end) / 2 / pitch))
    if (groups.at(-1)?.bin === bin) groups.at(-1).items.push(item)
    else groups.push({ items: [item], bin, left: bin * pitch, right: (bin + 1) * pitch })
  }
  // A single measured interval can straddle a bin boundary. Never clip it.
  for (const group of groups) {
    if (group.items.length !== 1) continue
    group.left = Math.min(group.left, scale(group.items[0].start))
    group.right = Math.max(group.right, scale(group.items[0].end))
  }
  return groups
}

function EntryGroup({ React, items, selected, onSelect, close }) {
  const h = React.createElement
  const index = Math.max(0, items.findIndex(item => same(item.row, selected)))
  const size = 4
  const start = Math.floor(index / size) * size
  const page = (label, text, position) => h('button', { type: 'button', 'aria-label': label,
    disabled: !onSelect || !items[position], onClick: () => onSelect(items[position].row) }, text)
  return h('div', { className: 'vt-picks', role: 'group', 'aria-label': '逐条查看' },
    h('strong', null, (index + 1) + ' / ' + items.length),
    items.length > size && page('上一组命令', '‹', start - 1),
    items.slice(start, start + size).map(item => h('button', {
      key: item.index, type: 'button', disabled: !onSelect, 'data-failed': failure(item.row), 'aria-pressed': same(item.row, selected),
      title: describe(item), 'aria-label': describe(item), onClick: () => onSelect(item.row),
    }, item.row.command_id || '#' + (item.index + 1))),
    items.length > size && page('下一组命令', '›', start + size),
    close && h('button', { type: 'button', 'aria-label': '收起逐条查看', onClick: close }, '×'))
}

export function VerificationTimeline({ React, records, selected, onSelect, running, compact, stale }) {
  const h = React.createElement
  const plot = React.useRef(null)
  const [width, resize] = React.useState(640)
  const [opened, open] = React.useState(null)
  const live = !!running && !stale && records.some(row => row.state === 'running' && timestamp(row.started_at) != null)
  const [now, tick] = React.useState(() => live ? Date.now() : null)
  React.useEffect(() => {
    if (!live) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(timer)
  }, [live])
  const model = React.useMemo(() => timeline(records, running ? now : null), [records, running, now])
  const { lanes, peak, first, last, missing, failures } = model
  const timed = lanes.length > 0
  React.useLayoutEffect(() => {
    const box = plot.current?.querySelector('.vt-scale')
    if (!box) return
    const measure = () => { if (box.clientWidth) resize(box.clientWidth) }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [timed])
  React.useLayoutEffect(() => {
    const box = plot.current
    const active = box?.querySelector('.vt-hit[aria-pressed=true]')
    if (!active || !box.clientHeight) return
    const top = active.getBoundingClientRect().top - box.getBoundingClientRect().top
    if (top < 0) box.scrollTop += top
    else if (top + active.offsetHeight > box.clientHeight) box.scrollTop += top + active.offsetHeight - box.clientHeight
  }, [selected?.key, selected?.command_id, timed])
  if (!records.length) return null
  const span = last - first
  const scale = at => span > 0 ? (at - first) / span * width : width / 2
  const pct = x => (x / width * 100) + '%'
  const choose = item => onSelect?.(item.row)
  // Pin the visible set on click. A burst arriving while reading may change
  // the packing, but must not change which commands the user is inspecting.
  const reveal = items => {
    const picked = items.find(item => same(item.row, selected)) ||
      items.find(item => failure(item.row)) || items[0]
    open(items.length > 1 ? items.map(item => item.row.key ?? item.row) : null)
    choose(picked)
  }
  let detail
  if (opened) {
    const byKey = new Map(records.map((row, index) => [row.key ?? row, { row, index, ...interval(row, now) }]))
    const rows = opened.map(key => byKey.get(key)).filter(Boolean)
    if (rows.length > 1 && rows.some(item => same(item.row, selected))) detail = rows
  }
  const current = records.findIndex(row => same(row, selected))
  const cursor = current >= 0 ? interval(records[current], running ? now : null).end : null
  const nextIssue = failures.find(item => item.index > current) || failures[0]
  function mark({ items, left, right }) {
    const picked = items.find(item => same(item.row, selected))
    const bad = items.find(item => failure(item.row))
    const active = items.find(item => item.row.state === 'running')
    const main = picked || bad || active || items[0]
    const many = items.length > 1
    const point = main.end === main.start
    const label = many ? items.length + ' 条命令' + (bad ? '，含异常' : '') + '，展开逐条查看' : describe(main)
    const duration = scale(main.end) - scale(main.start)
    const leftInset = Math.max(0, scale(main.start) - left)
    const text = main.row.message || main.row.subject || main.row.command_id
    return h('button', { key: items[0].row.key ?? items[0].index, type: 'button', className: 'vt-hit',
      'data-failed': !!bad, 'data-live': !!active && live, 'data-point': !many && point, 'data-group': many,
      'aria-pressed': !!picked, 'aria-label': label, title: label, disabled: !onSelect, onClick: () => reveal(items),
      style: { left: pct(left), width: pct(right - left) } },
    h('i', { className: 'vt-bar', style: many ? undefined : {
      left: 100 * leftInset / (right - left) + '%',
      width: 100 * Math.max(duration, 2) / (right - left) + '%',
    } }, many ? items.length : duration > 78 ? text : bad && duration > 14 ? '!' : ''))
  }
  return h('section', { className: 'vt-flow', 'aria-label': '命令执行时序', 'data-compact': !!compact, 'data-stale': !!stale },
    styleOnce(h, 'pangea-style-verification-timeline', styles),
    h('div', { className: 'vt-top' },
      h('strong', null, '执行时序'),
      h('div', null, records.length + ' 条'),
      peak > 1 && h('div', null, '峰值并发 ', h('b', null, peak)),
      nextIssue && h('button', { type: 'button', disabled: !onSelect, onClick: () => { open(null); choose(nextIssue) },
        className: 'vt-alert', title: '定位异常命令' }, failures.length + ' 条异常'),
      timed && missing.length > 0 && h('button', { type: 'button', disabled: !onSelect,
        onClick: () => reveal(missing), title: '查看缺少时间的记录' }, missing.length + ' 条无时间'),
      h('div', { className: 'vt-total' }, stale ? '同步中断' : !timed ? '按记录顺序' : span > 0 ? elapsed(span) : '时间点')),
    timed && h('div', { className: 'vt-axis' },
      h('div', null, clock(first, span < 1000)),
      span > 0 && h('div', null, '+' + elapsed(span / 2)),
      span > 0 && h('div', null, clock(last, span < 1000))),
    timed && h('div', { className: 'vt-plot', ref: plot },
      lanes.map(({ label, tracks }) => h('div', { className: 'vt-lane', key: label },
        h('div', { className: 'vt-label' }, label),
        h('div', { className: 'vt-scale' },
          tracks.map(({ items }, track) => h('div', { className: 'vt-track', key: track },
            cluster(items, scale, width).map(mark))),
          cursor != null && cursor >= first && cursor <= last && h('div', { className: 'vt-cursor', style: { left: pct(scale(cursor)) } }))))),
    (!timed || detail) && h(EntryGroup, { React, items: detail || missing, selected,
      onSelect, close: timed ? () => open(null) : null }))
}

const styles = `
  .vt-flow {
    --vt-label:60px; --vt-ink:var(--vd-ink); --vt-green:var(--ed-accent); --vt-red:#a73726; --vt-line:var(--vd-line);
    --vt-mono:var(--ed-mono,"SFMono-Regular",Consolas,monospace);
    min-width:0; padding:10px 14px 9px; color:var(--vt-ink); background:#fff;
    border:1px solid var(--vt-line); border-radius:12px; margin:10px 0; font-size:12px; line-height:1.4;
    font-variant-numeric:tabular-nums; container:vt / inline-size
  }
  .vt-flow * { box-sizing:border-box }
  .vt-flow .vt-top,.vt-flow .vt-picks { display:flex; align-items:center; gap:12px; min-width:0; font-size:12px; line-height:18px; color:var(--vd-muted) }
  .vt-flow .vt-top { min-height:20px; margin-bottom:5px; flex-wrap:wrap; row-gap:3px }
  .vt-flow .vt-top strong { color:var(--vt-ink); font-size:13px; font-weight:620 }
  .vt-flow .vt-top b { font-weight:650; color:var(--vt-green) }
  .vt-flow .vt-total { margin-left:auto; font:12px/18px var(--vt-mono); color:var(--vd-muted) }
  .vt-flow[data-stale=true] .vt-total { color:#9a6127 }
  .vt-flow .vt-top button,.vt-flow .vt-picks button {
    display:inline-flex; align-items:center; justify-content:center; color:var(--vt-green); background:transparent;
    font:inherit; min-width:0; padding:0; margin:0; border:0; border-radius:5px; cursor:pointer
  }
  .vt-flow .vt-top button:hover { text-decoration:underline; text-underline-offset:3px }
  .vt-flow .vt-top button.vt-alert { color:var(--vt-red); font-weight:600; gap:5px }
  .vt-flow .vt-alert:before { content:""; width:6px; height:6px; background:currentColor; transform:rotate(45deg) }
  .vt-flow .vt-plot { max-height:134px; min-width:0; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; scrollbar-color:#cbd5e1 transparent }
  .vt-flow .vt-plot::-webkit-scrollbar { width:6px; height:6px }
  .vt-flow .vt-plot::-webkit-scrollbar-track { background:transparent }
  .vt-flow .vt-plot::-webkit-scrollbar-thumb { background:#cbd5e1; border-radius:999px }
  .vt-flow .vt-plot::-webkit-scrollbar-thumb:hover { background:#94a3b8 }
  .vt-flow .vt-axis {
    display:flex; justify-content:space-between; align-items:center; margin:0 5px 1px var(--vt-label);
    color:var(--vd-muted); font:11px/15px var(--vt-mono)
  }
  .vt-axis div:only-child { margin:auto }
  .vt-flow .vt-lane { display:grid; grid-template-columns:var(--vt-label) minmax(0,1fr); align-items:center; padding-right:5px }
  .vt-flow .vt-lane + .vt-lane { border-top:1px solid var(--vd-wash) }
  .vt-flow .vt-label { font-size:12px; font-weight:550; line-height:18px; white-space:nowrap; color:var(--vd-muted); align-self:start; padding-top:4px }
  .vt-flow .vt-scale {
    position:relative; padding:1px 0; background:linear-gradient(90deg,var(--vd-line) 1px,transparent 1px) 0 0/25% 100%;
    box-shadow:inset -1px 0 var(--vd-line)
  }
  .vt-flow .vt-track { position:relative; height:24px; background:linear-gradient(var(--ed-pick),var(--ed-pick)) center/100% 1px no-repeat }
  .vt-flow .vt-cursor { position:absolute; inset:0 auto 0 0; width:1px; background:#225d5280; pointer-events:none }
  .vt-flow .vt-track button.vt-hit {
    --vt-fill:#91b7f0; --vt-accent:var(--vt-green); --vt-text:#134ea5;
    position:absolute; top:0; bottom:0; display:block; margin:0; padding:0; border:0; box-shadow:none;
    background:transparent; border-radius:4px; cursor:pointer; isolation:isolate; color:var(--vt-text);
    font:11px/17px var(--vt-mono); text-align:center; white-space:nowrap
  }
  .vt-flow .vt-track button.vt-hit:hover { background:#16634e0b }
  .vt-flow .vt-track button.vt-hit[aria-pressed=true] { z-index:1 }
  .vt-flow .vt-track button.vt-hit[data-failed=true] { --vt-fill:#f9d7cf; --vt-accent:var(--vt-red); --vt-text:#8d2d21 }
  .vt-flow .vt-hit .vt-bar {
    position:absolute; top:50%; transform:translateY(-50%); height:17px; margin:0; max-width:100%; min-width:4px;
    display:block; background:var(--vt-fill); color:inherit; font:inherit; line-height:17px; border-radius:4px;
    box-shadow:inset 2px 0 var(--vt-accent); white-space:nowrap; text-overflow:ellipsis; overflow:hidden
  }
  .vt-flow .vt-hit[data-group=true] .vt-bar {
    inset-inline:1px; box-shadow:inset 0 0 0 1px var(--vt-accent); font-weight:600;
    background:repeating-linear-gradient(110deg,#ffffff38 0 2px,transparent 2px 6px),var(--vt-fill)
  }
  .vt-flow .vt-hit[data-point=true] .vt-bar {
    width:8px!important; min-width:8px; height:8px; border-radius:50%; transform:translate(-50%,-50%); box-shadow:none; background:var(--vt-accent)
  }
  .vt-flow .vt-hit[data-live=true] .vt-bar {
    background:repeating-linear-gradient(120deg,#ffffff40 0 4px,transparent 4px 8px),#8fc3ff;
    border-right:2px solid var(--vt-accent)
  }
  .vt-flow .vt-hit[data-failed=true] .vt-bar { box-shadow:inset 3px 0 var(--vt-red) }
  .vt-flow .vt-hit:is([aria-pressed=true],:hover,:focus-visible) .vt-bar {
    color:white; background:var(--vt-accent); box-shadow:0 0 0 1px white,0 0 0 2px var(--vt-accent)
  }
  .vt-flow .vt-picks { gap:4px; padding-top:6px; border-top:1px solid var(--vt-line); font:11px/20px var(--vt-mono) }
  .vt-flow .vt-picks strong { min-width:calc(var(--vt-label) - 4px); font-weight:500; white-space:nowrap }
  .vt-flow .vt-picks button { flex:0 0 22px; height:22px; font-size:17px; color:var(--vd-muted) }
  .vt-flow .vt-picks button[aria-pressed] {
    flex:0 1 100px; display:block; overflow:hidden; font:11px/22px var(--vt-mono); text-align:center;
    white-space:nowrap; text-overflow:ellipsis; border-radius:5px; background:#f6f9fe; color:var(--vt-green)
  }
  .vt-flow .vt-picks button[aria-pressed=true] { background:var(--vt-green); color:white }
  .vt-flow .vt-picks button[data-failed=true] { color:var(--vt-red); background:#ffece6 }
  .vt-flow .vt-picks button[data-failed=true][aria-pressed=true] { color:white; background:var(--vt-red) }
  .vt-flow .vt-picks button:not(:disabled):hover { outline:1px solid currentColor; outline-offset:-1px }
  .vt-flow .vt-picks button:disabled { opacity:.4; cursor:default }
  .vt-flow[data-compact=true] { padding-block:7px }
  .vt-flow[data-compact=true] .vt-track { height:20px }
  .vt-flow[data-compact=true] .vt-label { padding-top:1px }
  .vt-flow[data-compact=true] .vt-scale { padding-block:0 }
  .vt-flow[data-compact=true] .vt-hit .vt-bar { height:14px; line-height:14px }
  .vt-flow[data-compact=true] .vt-hit[data-point=true] .vt-bar { height:8px }
  .vt-flow[data-compact=true] .vt-plot { max-height:85px }
  .vt-flow[data-compact=true]:has(.vt-picks) .vt-plot { max-height:56px }
  @media (prefers-reduced-motion:no-preference) {
    .vt-flow .vt-bar { transition:background-color .12s,box-shadow .12s }
    .vt-flow .vt-hit[data-live=true] { transition:left .25s,width .25s }
  }
  @container vt (max-width:520px) {
    .vt-flow .vt-top { column-gap:9px }
    .vt-flow .vt-picks button[aria-pressed] { font-size:10px }
  }
`
