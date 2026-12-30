// The shell owns painting and reduced-motion behavior. The controls and their
// readable labels stay in the product even if the shell isn't mounted.
export function waitMark(h, mode = 'working', kind = 'inline') {
  return mode ? h('pangea-wait', { mode, kind, 'aria-hidden': 'true' }) : null
}

export function modelMotion(discovery, providerId, cwd, request, choice) {
  if (discovery.loading) return 'thinking'
  if (discovery.error) return 'error'
  if (!providerId || request?.provider_id !== providerId || request.cwd !== cwd) return 'waiting'
  if (request.status === 'loading') return 'working'
  if (request.status === 'error') return 'error'
  return request.status === 'ready' && choice.ready ? 'success' : 'waiting'
}

export function modelFeedback(h, mode, message) {
  const loading = mode === 'working' || mode === 'thinking'
  return h('span', { className: 'pg-model-feedback', role: mode === 'error' ? 'alert' : 'status', 'data-mode': mode },
    waitMark(h, mode, 'model'), h('span', null, message), loading && waitMark(h, mode, 'field'))
}

// Ignore a retained snapshot's old stage when the task has settled or lost sync.
export function executionMotion(task, running, stale) {
  if (stale || !running) return null
  if (task?.cancelling) return 'stopping'
  if (task?.status === 'running' && task.progress?.stage === 'learning' &&
      (!task.execution_stage || task.execution_stage === 'preparing')) return 'thinking'
  return 'working'
}

// Every motion is a transition between observations. No playback queue: a new
// sample can supersede a previous transition, including during a reconnect.
const icons = {
  host: 'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm8 13v3m-4 0h8',
  worker: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5 3 3-3 3m6 0h4',
  array: 'M5 3h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 9h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2ZM7 7.5h.5M7 16.5h.5m5-9h4m-4 9h4',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h5',
  repo: 'M4 19V5a2 2 0 0 1 2-2h14v14H6a2 2 0 0 0 0 4h14M18 17v4M9 7h6',
}
function symbol(h, key, size = 19) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true,
    fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round' },
  h('path', { d: icons[key] }))
}

export const operationKey = row => JSON.stringify([row.at, row.context, row.subject, row.message, row.note, row.state])

// The only clock in the scene measures elapsed wall time since a real start.
export function Elapsed({ React, at }) {
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.floor((now - Date.parse(at)) / 1000)
  if (!(seconds >= 0)) return null
  return React.createElement('small', { className: 'vm-elapsed' },
    seconds >= 60 ? Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒' : seconds + ' 秒')
}

function Topology({ React, rows, enabled, env }) {
  const h = React.createElement
  const prior = React.useRef(null)
  const actions = rows.filter(item => item.target)
  // A prior success must not light up a device for an unassigned error.
  const current = !rows[0].target && rows[0].state !== 'info' ? null : actions[0]
  const keys = new Set(actions.map(operationKey))
  const incoming = enabled && prior.current && actions.filter(row => !prior.current.has(operationKey(row)))
  React.useLayoutEffect(() => { prior.current = enabled ? keys : null })
  if (!current) return null
  const node = (target, label) => {
    const selected = current.target === target || target === 'worker'
    const active = actions.find(item => item.target === target && item.state === 'running')
    const item = selected ? current : active
    const state = item && (enabled || item.state !== 'running' ? item.state : 'info')
    return h('span', { className: 'vm-end', 'data-device': target, 'data-state': state },
      symbol(h, target, 21), label)
  }
  const wire = target => {
    const observed = actions.filter(row => row.target === target)
    const active = observed.find(row => row.state === 'running')
    const latest = current.target === target ? current : active
    const pulses = (incoming || []).filter(row => row.target === target)
    const receipt = pulses.find(row => ['done', 'failed'].includes(row.state))
    const command = pulses.find(row => row.state === 'running')
    return h('span', { className: 'vm-wire', 'aria-hidden': true, 'data-path': target,
      'data-state': latest?.state === 'running' && !enabled ? 'info' : latest?.state },
      receipt && h('i', { key: operationKey(receipt), 'data-way': 'in', 'data-state': receipt.state }),
      command && h('i', { key: operationKey(command), 'data-way': 'out', 'data-state': 'running',
        style: { animationDelay: receipt ? '120ms' : undefined } }))
  }
  const present = key => Boolean(env?.[key]?.ip) || actions.some(item => item.target === key)
  return h('div', { className: 'vm-map', role: 'group', 'aria-label': '设备操作路径' },
    present('host') && node('host', '主机'), present('host') && wire('host'),
    node('worker', '执行器'), present('array') && wire('array'), present('array') && node('array', '阵列'))
}

// Keep the common part of a replacement fixed. Colour only the edited span.
function markChange(h, text, other) {
  if (!other) return text
  let left = 0, right = 0
  const size = Math.min(text.length, other.length)
  while (left < size && text[left] === other[left]) left++
  while (right < size - left && text.at(-1 - right) === other.at(-1 - right)) right++
  const end = text.length - right
  return [text.slice(0, left), h('mark', { key: 'edit' }, text.slice(left, end)), text.slice(end)]
}

export function diffLines(h, row) {
  const { before, after, line, truncated, mode } = row.preview
  const side = (lines, other, sign) => lines.map((text, i) =>
    h('code', { key: JSON.stringify([sign, line + i, text]), 'data-sign': sign },
      h('span', { className: 'vm-number' }, line + i), h('span', null, sign),
      h('span', null, markChange(h, text, other[i]))))
  const label = mode === 'preflight' ? '试应用' : mode === 'check' ? '原文核对' :
    row.state === 'done' ? '已写入隔离副本' : row.state === 'running' ? '正在写入' : '写入未完成'
  return h('div', { className: 'vm-diff', 'data-mode': mode },
    h('div', { className: 'vm-file-title' }, label, ' · 第 ', line, ' 行', truncated ? ' · 节选' : ''),
    side(before, after, '−'), side(after, before, '+'))
}

function Files({ React, rows, enabled }) {
  const h = React.createElement
  const [chosen, choose] = React.useState(null)
  const files = new Map()
  for (const item of rows) {
    if (!item.file) continue
    const key = JSON.stringify([item.context, item.subject])
    if (!files.has(key)) files.set(key, item)
    if (files.size === 3) break
  }
  if (!files.size) return null
  // Keep previously seen files in place as new events move the focus.
  const ids = [...new Set(rows.filter(item => item.file).reverse()
    .map(item => JSON.stringify([item.context, item.subject])).filter(id => files.has(id)))]
  const head = operationKey(rows[0])
  const focus = chosen?.head === head && files.has(chosen.id) ? chosen.id : files.keys().next().value
  const selected = files.get(focus)
  const stale = !enabled && selected.state === 'running'
  const parent = row => [row.context, ...row.subject.split(/[\\/]/).slice(0, -1)].filter(Boolean).join(' / ')
  const common = [...files.values()].every(row => parent(row) === parent(selected))
  const directory = common ? parent(selected) : ''
  const labels = { running: '执行中', done: '已完成', failed: '失败', stopped: '已停止' }
  return h('div', { className: 'vm-source', 'data-state': stale ? 'info' : selected.state },
    h('div', { className: 'vm-tree' },
      h('div', { className: 'vm-file-title', title: directory }, symbol(h, 'repo', 14), directory || '相关文件'),
      h('div', { className: 'vm-files', role: 'group', 'aria-label': '最近操作的文件' },
        h('span', { className: 'vm-marker', 'aria-hidden': true, style: { transform: 'translateY(' + ids.indexOf(focus) * 100 + '%)' } }),
        ids.map(id => {
          const file = files.get(id)
          const title = [file.context, file.subject].filter(Boolean).join(' / ')
          return h('button', { key: id, type: 'button', title, 'aria-label': title, 'aria-pressed': focus === id,
            onClick: () => choose({ head, id }) }, symbol(h, 'file', 15),
            h('span', null, common ? file.subject.split(/[\\/]/).at(-1) : title))
        }))),
    selected.preview && !stale ? diffLines(h, selected) :
      h('div', { className: 'vm-plain', key: operationKey(selected) },
        h('span', { className: 'vm-file-title' }, [selected.message, stale ? '上次状态' : labels[selected.state]].filter(Boolean).join(' · ')),
        h('code', null, selected.subject),
        selected.conflict_line && h('span', { className: 'vm-conflict' }, '合成结果第 ', selected.conflict_line, ' 行发生冲突')))
}

function delivery(h, rows, enabled) {
  // Only show repositories that were observed in this phase. A check of an
  // existing branch isn't a push, even when it exits successfully.
  const current = rows[0]
  if (!current.phase) return null
  const recent = new Map()
  for (const row of rows) {
    if (!row.context || recent.has(row.context)) continue
    recent.set(row.context, row)
    if (recent.size === 3) break
  }
  if (!recent.size) return null
  return h('div', { className: 'vm-repos', role: 'group', 'aria-label': '仓库进度' },
    [...recent].reverse().map(([repo, row]) => {
      const stale = !enabled && row.state === 'running'
      const label = stale ? '上次状态' : row.state === 'failed' ? '失败' : row.state === 'done' ? '完成' :
        row.state === 'running' ? '进行中' : row.state === 'stopped' ? '已停止' : '记录'
      return h('div', { key: repo, 'data-state': stale ? 'info' : row.state },
        h('span', { title: repo }, symbol(h, 'repo', 16), repo),
        h('span', { className: 'vm-bridge', 'aria-hidden': true }),
        h('span', { key: operationKey(row) }, row.message, ' · ', label))
    }))
}

export function executionScene(React, kind, rows, enabled, env, index) {
  if (!rows.length) return null
  if (kind !== 'live') {
    if (!rows[0].file && ['failed', 'stopped', 'issue'].includes(rows[0].state)) return null
    if (!rows.some(row => row.file)) return delivery(React.createElement, rows, enabled)
  }
  return React.createElement(kind === 'live' ? Topology : Files, { key: 'scene-' + index, React, rows, enabled, env })
}

export const motionCss = `
  .vp-inspect { --vm-accent:#526782; --vm-tint:#edf2fa }
  .vp-inspect [data-state=running] { --vm-accent:#1c61cd; --vm-tint:#e6f0ff }
  .vp-inspect [data-state=done] { --vm-accent:#08765d; --vm-tint:#e1f5ee }
  .vp-inspect [data-state=failed],.vp-inspect [data-state=issue] { --vm-accent:#b52d25; --vm-tint:#ffebe8 }
  .vp-inspect .vm-conflict { color:#b52d25; display:block; padding:2px 14px; font-weight:550 }
  .vp-inspect .vm-repos { padding:8px 16px; border-bottom:1px solid #e3eaf4 }
  .vp-inspect .vm-repos > div { display:flex; align-items:center; gap:12px; padding:4px 0; font-size:12px; color:var(--vm-accent) }
  .vp-inspect .vm-repos span:first-child { max-width:44%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600 }
  .vp-inspect .vm-repos svg { vertical-align:-3px; margin-right:6px }
  .vp-inspect .vm-repos span:last-child { background:var(--vm-tint); padding:3px 8px; border-radius:6px }
  .vp-inspect .vm-bridge { background:#dbe6f4; height:2px; flex:1; min-width:8px }
  .vp-inspect .vm-bridge:after { display:block; content:""; background:var(--vm-accent); height:100%; transform-origin:left; transform:scaleX(0) }
  .vp-inspect [data-state=done] .vm-bridge:after { transform:scaleX(1) }
  .vp-inspect .vm-map,.vp-inspect .vm-source {
    display:flex; align-items:center; justify-content:center; padding:15px 5%; gap:12px;
    background:linear-gradient(to bottom,#fff,#fafcff); border-bottom:1px solid #e3eaf4
  }
  .vp-inspect .vm-end {
    display:flex; align-items:center; justify-content:center; padding:8px 12px; gap:8px;
    color:#75869e; font-size:13px; font-weight:550; line-height:1.3; white-space:nowrap; border-radius:9px
  }
  .vp-inspect .vm-end[data-state] { color:var(--vm-accent); background:var(--vm-tint) }
  .vp-inspect .vm-wire {
    display:block; position:relative; flex:1; width:0; height:2px; max-width:150px; border-radius:3px;
    background:repeating-linear-gradient(to right,#d3dde9 0 4px,transparent 4px 8px); overflow:hidden
  }
  .vp-inspect .vm-wire[data-state] { background:color-mix(in srgb,var(--vm-accent) 45%,white) }
  .vp-inspect .vm-wire > i { display:block; position:absolute; inset:0; opacity:0; background:linear-gradient(to right,transparent 20%,var(--vm-accent) 44% 56%,transparent 80%) }
  .vp-inspect .vm-elapsed { display:block; color:inherit; font:500 12px/1.45 system-ui; font-variant-numeric:tabular-nums; text-align:end }
  .vp-inspect .vm-source { padding:0; gap:0; align-items:stretch; justify-content:flex-start; background:white }
  .vp-inspect .vm-tree {
    width:30%; box-sizing:border-box; padding:8px 9px 10px; background:#f9fbfe; border-right:1px solid #e6edf6; min-width:0
  }
  .vp-inspect .vm-file-title { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#546987; font-size:12px; padding:3px 8px 7px; line-height:1.5 }
  .vp-inspect .vm-file-title svg { vertical-align:-2px; margin-right:6px }
  .vp-inspect .vm-files { position:relative; --vm-row:30px }
  .vp-inspect .vm-marker { position:absolute; inset:0 0 auto; height:var(--vm-row); background:var(--vm-tint); box-shadow:inset 2px 0 var(--vm-accent); border-radius:3px 6px 6px 3px }
  .vp-inspect .vm-files button {
    display:flex; align-items:center; justify-content:flex-start; position:relative; width:100%; box-sizing:border-box;
    min-height:0; height:var(--vm-row); padding:0 8px; gap:7px; color:#455c78; margin:0; cursor:pointer;
    border:none; border-radius:6px; box-shadow:none; background:none; transform:none; font:500 12px/1.5 ui-monospace,Consolas,monospace
  }
  .vp-inspect .vm-files button[aria-pressed=true] { color:var(--vm-accent); font-weight:630 }
  .vp-inspect .vm-files button[aria-pressed=false]:hover { background:#edf2f9 }
  .vp-inspect .vm-files button svg { flex:none }
  .vp-inspect .vm-files button span { white-space:nowrap; text-overflow:ellipsis; overflow:hidden }
  .vp-inspect .vm-diff,.vp-inspect .vm-plain { padding:8px 0 10px; flex:1; min-width:0; align-self:center }
  .vp-inspect :is(.vm-diff,.vm-plain) .vm-file-title { padding-inline:14px }
  .vp-inspect :is(.vm-diff,.vm-plain) code {
    display:block; background:none; padding:2px 14px; margin:0; border:0; border-radius:0;
    font:500 12px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace; color:#1c3657;
    white-space:pre-wrap; overflow-wrap:anywhere; tab-size:2
  }
  .vp-inspect .vm-diff code { display:grid; grid-template-columns:minmax(2ch,auto) 1ch 1fr; gap:9px }
  .vp-inspect .vm-diff .vm-number { text-align:right; opacity:.82; user-select:none }
  .vp-inspect .vm-diff [data-sign="+"] { background:#e8f8f0; color:#085f47; --vm-mark:#bdeed4 }
  .vp-inspect .vm-diff [data-sign="−"] { background:#fff1ef; color:#9c3328; --vm-mark:#ffd7d2 }
  .vp-inspect .vm-diff mark { color:inherit; background:var(--vm-mark); border-radius:2px }
  .vp-inspect > header button.vm-expand {
    background:transparent; box-shadow:none; border:none; padding:0 4px; min-height:26px; margin:0 0 0 auto;
    height:auto; font:500 12px/1.4 system-ui; color:#215ebf; cursor:pointer; white-space:nowrap
  }
  .vp-inspect > header button.vm-expand:hover { background:#e7effd }
  .vp-inspect > header .vm-expand + button.vp-dismiss { margin-left:0 }
  .vp-inspect .vp-events:has(> li:only-child) { max-height:none }
  .vp-inspect .vm-map + .vp-events li,.vp-inspect .vm-source + .vp-events li { padding-block:10px }
  @container vpInspect (max-width:480px) {
    .vp-inspect .vm-map { padding:10px 12px; gap:6px }
    .vp-inspect .vm-end { flex-direction:column; font-size:12px; gap:4px; padding:6px 9px }
    .vp-inspect .vm-source { flex-direction:column }
    .vp-inspect .vm-tree { width:auto; border-right:0; padding:5px 9px }
    .vp-inspect .vm-file-title { padding-bottom:4px }
    .vp-inspect .vm-elapsed { display:inline; margin-left:6px }
    .vp-inspect > header { gap:4px; padding-inline:9px }
    .vp-inspect > header b { font-size:13px }
  }
  @media (prefers-reduced-motion:no-preference) {
    .vp-inspect .vm-bridge:after { transition:transform .28s ease-out }
    .vp-inspect .vm-repos span:last-child { animation:vm-arrive .16s ease-out }
    .vp-inspect .vm-end,.vp-inspect .vm-wire { transition:color .16s,background-color .16s }
    .vp-inspect .vm-wire i { animation:vm-transmit .28s ease-out }
    .vp-inspect .vm-wire[data-path=host] [data-way=out],.vp-inspect .vm-wire[data-path=array] [data-way=in] { animation-direction:reverse }
    .vp-inspect .vm-marker { transition:transform .22s cubic-bezier(.2,.75,.25,1),background-color .16s,box-shadow .16s }
    .vp-inspect .vm-diff [data-sign="+"] { animation:vm-insert .22s ease-out }
    .vp-inspect .vm-plain,.vp-inspect .vp-events > li:first-child { animation:vm-arrive .16s ease-out }
    @keyframes vm-transmit { 0% { transform:translateX(-90%); opacity:0 } 35%,65% { opacity:1 } 100% { transform:translateX(90%); opacity:0 } }
    @keyframes vm-insert { from { opacity:.35; transform:translateY(-5px) } }
    @keyframes vm-arrive { from { opacity:.5; transform:translateY(-3px) } }
  }
`
