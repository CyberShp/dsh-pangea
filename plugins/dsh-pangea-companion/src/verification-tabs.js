import { waitMark } from './verification-motion.js'
import { VerificationScene, VerificationFacts, sceneStyle } from './verification-scene.js'
import { VerificationConsole, consoleStyle } from './verification-console.js'
import { VerificationTimeline, replayDelay } from './verification-timeline.js'
import { VerificationWorkPlan } from './verification-work-plan.js'
import { useDeskReceipts, useDeskPlan } from './execution-desk-data.js'
import { deskIcon, styleOnce } from './verification-workspace-ui.js'
import { CATEGORY_LABELS, OPERATION_CATEGORIES } from './verification-operations.js'

const pages = { scene: '执行现场', commands: '命令记录', issues: '异常定位', replay: '命令回放' }
const tabs = Object.keys(pages)
const pageSize = 50
const isFailure = row => row.state === 'failed' || row.state === 'issue'
const empty = (h, message) => h('div', { className: 'vr-empty', role: 'status' }, message)
const button = (h, label, onClick, attrs) => h('button', { type: 'button', onClick, ...attrs }, label)

function CommandList({ React, trace, records, issues, selectFrame, scope, active, graphic, clock, selection, setSelection, jumpReceipt, archiveRows }) {
  const h = React.createElement
  const { query, target, category = '', key } = selection
  const change = patch => setSelection({ ...selection, ref: null, key: null, anchor: null, ...patch })
  const matches = React.useMemo(() => {
    const term = query.toLowerCase().trim()
    return records.filter(row => (!target || row.target === target) && (!category || row.category === category) && (!term ||
      [row.subject, row.command_id, row.context, row.message, row.error, CATEGORY_LABELS[row.category]].join(' ').toLowerCase().includes(term)))
  }, [records, query, target, category])
  // A reader looking at an older page owns a stable slice, even while new
  // receipts are appended. The default follows the newest command.
  const count = matches.length
  const newest = !issues && selection.anchor
  const limit = newest ? matches.findIndex(row => row.key === newest) + 1 || count : count
  const ordered = issues ? matches : matches.slice(0, limit).reverse()
  const ref = selection.ref && records.filter(row => row.command_id === selection.ref)
  const missing = ref && ref.length !== 1
  const focus = ref?.[0]?.key || key
  const page = focus ? Math.max(0, Math.floor(ordered.findIndex(row => row.key === focus) / pageSize)) : 0
  const end = Math.ceil(ordered.length / pageSize)
  const rows = ordered.slice(page * pageSize, (page + 1) * pageSize)
  const row = !missing && (rows.find(item => item.key === focus) || rows[0])
  const jump = item => change({ key: item.key, anchor: ordered[0].key })
  return h('div', { className: 'vr-archive' },
    h('div', { className: 'vr-tools' },
      issues ? h('h3', null, '异常记录 · ' + count) : h(React.Fragment, null,
        h('label', { className: 'vr-search' }, deskIcon(h, 'search', 15),
          h('input', { type: 'search', value: query, 'aria-label': '搜索命令记录', placeholder: '搜索命令、大类、编号或错误',
            onChange: e => change({ query: e.target.value }) })),
        h('select', { value: target, 'aria-label': '选择执行设备', onChange: e => change({ target: e.target.value }) },
          h('option', { value: '' }, '全部设备'), h('option', { value: 'host' }, '主机'), h('option', { value: 'array' }, '阵列')),
        h('select', { value: category, 'aria-label': '选择操作大类', onChange: e => change({ category: e.target.value }) },
          h('option', { value: '' }, '全部大类'),
          OPERATION_CATEGORIES.map(cat => h('option', { key: cat.key, value: cat.key }, cat.label))),
        h('span', null, count + ' 条回执'),
        (count > limit || page > 0) && button(h, count > limit ? (count - limit) + ' 条新回执' : '回到最新', () => change({}))),
      row?.index != null && button(h, '从这条回放', () => selectFrame(row.index), { className: 'vr-link' })),
    issues && h(VerificationFacts, { key: row?.key, React, trace, records: archiveRows, jump: jumpReceipt, row }),
    missing ? h('div', { className: 'ed-warn', role: 'status' }, '该回执缺失或编号重复，无法准确定位。', button(h, '查看全部', () => change({}))) :
    !count ? empty(h, issues ? '当前任务暂无已记录的异常' : '未找到匹配的命令') :
      h(VerificationConsole, { React, trace, scope, active, clock, graphic, mode: 'archive', rows: [row], selected: row,
        onPause: () => { if (!focus && !issues) jump(row) },
        side: h('aside', { key: page, 'aria-label': issues ? '异常列表' : '命令列表' },
          h('div', { className: 'vr-list', role: 'group', 'aria-label': issues ? '异常记录' : '命令回执' },
            rows.map(item => button(h, h(React.Fragment, null,
              graphic(h, item.state, 14),
              h('span', { key: 'body', className: 'vr-item-body' },
                h('span', { className: 'vr-item-top' },
                  item.category && CATEGORY_LABELS[item.category] &&
                    h('span', { className: 'vc-cat', 'data-cat': item.category }, CATEGORY_LABELS[item.category]),
                  h('b', null, [item.message || item.subject || item.label, item.assessment?.key].filter(Boolean).join(' · '))),
                h('small', null, [item.context, item.case_step ? '第 ' + item.case_step.index + ' 步' : item.subject && item.subject !== item.message ? item.subject : '', item.at && clock(item.at)].filter(Boolean).join(' · ')))),
            () => jump(item), { key: item.key, className: 'ed-log', 'data-state': item.state,
              title: [CATEGORY_LABELS[item.category], item.command_id, item.subject, item.error].filter(Boolean).join(' · '), 'aria-pressed': item.key === row.key }))),
          end > 1 && h('div', { className: 'vr-pages' },
            button(h, '上一页', () => jump(ordered[(page - 1) * pageSize]), { disabled: !page }),
            h('span', null, (page + 1) + ' / ' + end),
            button(h, '下一页', () => jump(ordered[(page + 1) * pageSize]), { disabled: page === end - 1 }))),
      }))
}

function Replay({ React, trace, records, frame, setFrame, visible, resume, scope, active, graphic, clock, onEnvironment, jumpReceipt }) {
  const h = React.createElement
  const [playing, play] = React.useState(false)
  const [speed, setSpeed] = React.useState(1)
  const [adaptive, pace] = React.useState(true)
  const last = records.length - 1
  const position = Math.min(frame, last)
  const row = records[position]
  const next = records[position + 1]
  const canAdvance = Boolean(next)
  const delay = adaptive ? replayDelay(records, position, speed) : 1600 / speed
  const pauseAtNext = canAdvance && (position + 1 === last || isFailure(next))
  const seek = value => { play(false); setFrame(value) }
  // Only move a cursor over settled receipts. Never post a command, synthesize
  // a missing step, or skip an error when another batch arrives.
  React.useEffect(() => {
    const stopHidden = () => { if (document.visibilityState === 'hidden') play(false) }
    document.addEventListener('visibilitychange', stopHidden)
    return () => document.removeEventListener('visibilitychange', stopHidden)
  }, [])
  React.useEffect(() => {
    if (!playing) return
    if (!visible || !canAdvance || document.visibilityState === 'hidden') { play(false); return }
    const timer = setTimeout(() => {
      setFrame(position + 1)
      if (pauseAtNext) play(false)
    }, delay)
    return () => clearTimeout(timer)
  }, [playing, visible, position, canAdvance, pauseAtNext, delay, setFrame])
  const toggle = () => {
    if (!playing && position === last) {
      setFrame(0)
      if (isFailure(records[0])) return
    }
    play(!playing)
  }
  const nextError = records.findIndex((r, i) => i > position && isFailure(r))
  return h('div', { className: 'vr-replay' },
    h('div', { className: 'vr-tools' },
      h('h3', null, '只读回放'),
      h('span', { role: 'status' }, isFailure(row) && !playing ? '已停在异常回执' : '按回执顺序播放'),
      button(h, '回到现场', resume, { className: 'vr-link' })),
    h(Monitor, { React, trace, records, selected: row, visible, replay: true, onSelect: item => seek(item.index),
      jump: jumpReceipt, onEnvironment }),
    h(VerificationConsole, { React, trace, scope, active, graphic, clock, mode: 'replay',
      rows: records.slice(0, position + 1), selected: row, setPin: item => seek(item.index), onPause: () => play(false),
      transport: h('div', { className: 'vr-transport' },
      button(h, '上一条', () => seek(position - 1), { disabled: position === 0 }),
      button(h, playing ? '暂停' : position === last ? '重播' : '播放', toggle, { disabled: !last, className: 'vr-play' }),
      button(h, '下一条', () => seek(position + 1), { disabled: position === last }),
      h('input', { type: 'range', min: 1, max: records.length, value: position + 1, 'aria-label': '回放位置',
        'aria-valuetext': '第 ' + (position + 1) + ' 条，共 ' + records.length + ' 条',
        onChange: e => seek(Number(e.target.value) - 1), onPointerDown: () => play(false) }),
      h('span', null, (position + 1) + ' / ' + records.length),
      h('select', { value: adaptive ? 'adaptive' : 'fixed', 'aria-label': '回放节奏',
        title: '按回执间隔播放，1× 时每条停留 0.65 至 4 秒', onChange: e => pace(e.target.value === 'adaptive') },
        h('option', { value: 'adaptive' }, '跟随间隔'), h('option', { value: 'fixed' }, '匀速')),
      h('select', { value: speed, 'aria-label': '播放倍速', onChange: e => setSpeed(Number(e.target.value)) },
        [0.5, 1, 2, 5].map(rate => h('option', { key: rate, value: rate }, rate + '×'))),
      nextError > 0 && button(h, '下一处异常', () => seek(nextError), { className: 'vr-alert' })),
    }))
}

function Monitor({ React, trace, records, selected, visible, replay, onSelect, jump, onEnvironment, pinned }) {
  const h = React.createElement
  const devices = Object.keys(trace.scene?.devices || {})
  if (!records.length && !devices.length) return null
  const seen = replay ? records.slice(0, selected.index + 1) : records
  return h('details', { className: 'vc-monitor' },
    h('summary', null, devices.length ? '组网与执行时序' : '执行时序',
      h('small', null, !replay && trace.scene?.windowed ? '近期 ' : '', records.length + ' 条',
        records.some(isFailure) && ' · ' + records.filter(isFailure).length + ' 条异常')),
    h('div', null,
      h(VerificationScene, { React, trace, records: seen, selected, pinned, onSelect, jump, onEnvironment, replay }),
      h(VerificationTimeline, { React, records, selected, onSelect, compact: replay,
        running: !replay && visible && trace.running, stale: trace.stale })))
}

function Live({ React, trace, pin, setPin, clock, graphic, visible, onEnvironment, phaseList, selectFrame, jumpReceipt, scope, active, cwd, dataRoot, plan }) {
  const h = React.createElement
  const [history, request] = React.useState(false)
  const archived = useDeskReceipts(React, { cwd, dataRoot, task: trace.task, visible, enabled: history, running: false })
  const older = React.useMemo(() => ({
    available: trace.scene?.windowed && (!history || archived.loading || !!archived.error),
    loading: archived.loading, error: archived.error,
    request: history ? archived.refresh : () => request(true),
    rows: archived.rows.map((row, index) => ({ ...row, index, key: 'history-' + index, label: trace.model.labels[row.stage] })),
  }), [history, trace.scene?.windowed, archived.rows, archived.loading, archived.error, archived.refresh])
  const nearbyError = trace.firstError && trace.logs.slice(-pageSize).includes(trace.firstError)
  const selected = pin ? trace.logs.find(r => r.key === pin.key) || pin : nearbyError ? trace.firstError : trace.current
  const events = trace.logs.filter(row => row.command_id || row.state === 'running')
  const linked = selected?.command_id || selected?.target ? selected : null
  const rows = trace.logs.filter(row => !row.current || row === selected || row.key === pin?.key)
  if (pin && !rows.some(row => row.key === pin.key)) rows.push(pin)
  return h('div', { className: 'vs-live' },
    phaseList(h, trace, selected, pin, setPin),
    active && visible && trace.task.mode === 'case' && trace.task.id && !plan &&
      h('div', { className: 'pg-operation-band', role: 'status' }, waitMark(h), '正在读取学习记录与工作计划…'),
    plan?.error && h('div', { role: 'status' }, plan.error),
    plan?.data && h(VerificationWorkPlan, { key: trace.task.id, React, task: plan.data.task, scope, active, trace, stale: !!plan.error || trace.stale,
      rows: [...plan.data.rows, ...events.filter(row => row.stream_id)], onReceipt: jumpReceipt }),
    h(Monitor, { React, trace, records: events, selected: linked, pinned: !!pin, onSelect: setPin,
      visible, onEnvironment, jump: jumpReceipt }),
    h(VerificationConsole, { React, trace, scope, active, graphic, clock, rows, selected, mode: 'live',
      pin, setPin, older, onReplay: selectFrame,
      tools: !pin && trace.firstError && !nearbyError && button(h, '查看首次异常', () => setPin(trace.firstError)) }))
}

export function VerificationTabs(props) {
  const { React, trace, tab, setTab, cwd, dataRoot, visible, reload, onManage } = props
  const h = React.createElement
  const uid = React.useId()
  const [frame, setFrame] = React.useState(0)
  const [commands, setCommands] = React.useState({ query: '', target: '', key: null })
  const [errors, setErrors] = React.useState({ query: '', target: '', key: null })
  const archive = useDeskReceipts(React, { cwd, dataRoot, task: trace?.task, visible, reload,
    running: trace?.running, enabled: tab !== 'scene' })
  const plan = useDeskPlan(React, { task: trace?.task, scope: archive.scope,
    enabled: Boolean(trace && tab === 'scene' && archive.foreground && visible), running: trace?.running })
  const records = React.useMemo(() => archive.rows.map((row, index) => ({
    ...row, index, key: index + ':' + (row.command_id || row.at), label: trace?.model.labels[row.stage] || '命令回执',
  })), [archive.rows, trace?.task.mode])
  const problems = React.useMemo(() => records.filter(isFailure), [records])
  const jumpReceipt = ref => {
    setCommands({ query: '', target: '', key: null, ref })
    setTab('commands')
  }
  const archivedTrace = archive.scene ? { ...trace, scene: archive.scene } : trace
  const facts = archivedTrace?.scene?.facts || []
  const issues = tab === 'issues'
  const hasProblem = trace && (isFailure(trace) || trace.logs.some(isFailure) || facts.some(isFailure) || problems.length > 0)
  const selectFrame = position => { setFrame(position); setTab('replay') }
  const keyDown = event => {
    const i = tabs.indexOf(tab)
    const to = { ArrowLeft: (i + tabs.length - 1) % tabs.length, ArrowRight: (i + 1) % tabs.length, Home: 0, End: tabs.length - 1 }
    if (!Object.hasOwn(to, event.key)) return
    event.preventDefault()
    const next = tabs[to[event.key]]
    setTab(next)
    document.getElementById(uid + next)?.focus()
  }
  function panel() {
    if (!trace) return null
    const consoleProps = { ...props, scope: archive.scope, active: archive.foreground, jumpReceipt, selectFrame }
    if (tab === 'scene') return h(Live, { ...consoleProps, plan })
    if (archive.loading) return empty(h, h(React.Fragment, null, waitMark(h), '正在读取命令回执…'))
    if (archive.error) return h('div', { className: 'ed-warn', role: 'alert' }, archive.error,
      button(h, '重新读取', archive.refresh))
    if (trace.task.status === 'unreadable') return empty(h, '该任务的核验记录不可读')
    if (issues && !facts.length && !problems.length && isFailure(trace) && !trace.logs.some(isFailure)) {
      return h('div', { className: 'vr-fallback' }, props.evidence(React, trace, null, false))
    }
    if (!issues && !records.length) return empty(h, trace.stale ? '同步中断，等待恢复' : trace.running && !trace.task.cancelling
      ? h(React.Fragment, null, waitMark(h, 'queued'), '等待第一条命令回执…') : '该任务没有已记录的命令')
    if (tab === 'replay') {
      const byId = typeof frame === 'string' && records.filter(row => row.command_id === frame)
      if (byId && byId.length !== 1) return h('div', { className: 'ed-warn', role: 'status' },
        '回执缺失或编号重复，无法准确定位。', button(h, '回到现场', props.resume))
      return h(Replay, { ...consoleProps, trace: archivedTrace, records, frame: byId ? byId[0].index : frame, setFrame, jumpReceipt })
    }
    // Keep stage failures that have no SSH receipt, such as a failed recovery
    // check, alongside command errors. Do not list the same receipt twice.
    const additional = issues && trace.logs.filter(row => isFailure(row) && !problems.some(p =>
      p.stage === row.stage && p.at === row.at && p.note === row.note) && !facts.some(f => isFailure(f) && (
      f.key && row.subject === f.key && row.message === '不满足预期' ||
      !f.key && f.detail && f.detail === row.error)))
    // Preserve the failed assessment even when every cited SSH call returned 0.
    const assessments = issues && facts.filter(isFailure).map((f, i) => {
      const matched = records.find(r => f.ids.includes(r.command_id) && isFailure(r)) ||
        records.find(r => f.ids.includes(r.command_id))
      return { key: 'assessment-' + i + '-' + f.key, assessment: f, at: matched?.at, state: f.state, context: f.label, message: f.value,
        label: f.label, subject: f.key, error: f.detail, note: matched?.command_id || '', index: matched?.index }
    })
    return h(CommandList, { ...consoleProps, trace: archivedTrace, issues, archiveRows: records, jumpReceipt,
      records: issues ? problems.concat(additional, assessments) : records,
      selectFrame, selection: issues ? errors : commands, setSelection: issues ? setErrors : setCommands })
  }
  return h('div', { className: 'vr-workspace' },
    styleOnce(h, 'pangea-style-verification-tabs', tabStyle + sceneStyle + consoleStyle),
    h('div', { className: 'vr-bar' },
      h('div', { role: 'tablist', className: 'vr-tabs', 'aria-label': '真机核验工作台', onKeyDown: keyDown },
        tabs.map(name => h('button', { type: 'button', key: name, role: 'tab', 'aria-selected': tab === name,
          id: uid + name, 'aria-controls': uid + 'panel', disabled: !trace, tabIndex: name === tab ? 0 : -1,
          onClick: () => setTab(name), 'data-issue': name === 'issues' && Boolean(hasProblem) }, pages[name]))),
      onManage && trace && trace.task.status !== 'unreadable' &&
        button(h, '管理核验', () => onManage(trace.task), { className: 'ed-manage' })),
    h('div', { id: uid + 'panel', role: 'tabpanel', 'aria-labelledby': uid + tab, className: 'vr-content' }, panel()))
}

const tabStyle = `
  .ed-shell .ed-main .vr-bar { display:flex; align-items:center; justify-content:space-between; gap:6px 16px; margin-top:14px; flex-wrap:wrap }
  .ed-shell .ed-main .vr-tabs button[data-issue=true] { padding-right:18px }
  .ed-shell .ed-main .vr-tabs button[data-issue=true]::after { content:""; position:absolute; top:9px; right:6px; width:6px; height:6px; border-radius:50%; background:var(--ed-bad) }
  .ed-shell .ed-main .vr-bar .ed-manage { font-size:13px; color:var(--vd-muted); padding:6px 10px }
  .ed-shell .ed-main .vr-content .ed-subhead { margin-block:20px 12px }
  .ed-shell .ed-main .vr-content :is(.ed-subhead h3,.vr-tools h3) { font-size:15px; font-weight:600 }
  .ed-shell .ed-main .vr-content :is(.ed-warn,.vr-fallback) { margin-top:23px }
  .ed-shell .ed-main .vr-empty {
    display:grid; place-items:center; min-height:195px; padding:24px; margin-top:18px; color:var(--ed-quiet);
    font-size:14px; background:white; border:1px solid var(--vd-line); border-radius:16px
  }
  .ed-shell .ed-main :is(.vr-tools,.vr-pages,.vr-transport) { display:flex; align-items:center; gap:8px 13px; font-size:13px; flex-wrap:wrap; color:var(--vd-muted) }
  .ed-shell .ed-main .vr-tools { margin-block:14px 12px; min-height:34px }
  .ed-shell .ed-main .vr-tools h3 { color:var(--vd-ink) }
  .ed-shell .ed-main :is(.vr-tools,.vr-pages,.vr-transport) button { padding:6px 10px; font-size:13px; min-height:33px }
  .ed-shell .ed-main .vr-tools .vr-link { margin-left:auto; color:var(--ed-accent); background:var(--ed-pick); font-weight:550 }
  .ed-shell .ed-main .vr-pages { margin-top:9px; justify-content:space-between; border-top:1px solid var(--vd-line); padding-top:6px }
  .ed-shell .ed-main .vr-workspace button:disabled { cursor:default; opacity:.55 }
  .ed-shell .ed-main .vr-search,.ed-shell .ed-main .vr-workspace select { border:1px solid var(--vd-line); border-radius:8px; background:white; font-size:13px; color:var(--vd-muted); padding:0 10px; height:35px; width:auto; min-width:0; max-width:100%; outline-offset:2px }
  .ed-shell .ed-main .vr-search { display:flex; align-items:center; gap:7px; min-width:0; width:min(249px,30cqw) }
  .ed-shell .ed-main .vr-search:focus-within { border-color:var(--ed-accent) }
  .ed-shell .ed-main .vr-search input { border:0; background:transparent; outline:none; font:inherit; min-width:0; width:100%; color:var(--vd-ink); padding:0; box-shadow:none; height:auto }
  .ed-shell .ed-main .vr-transport { margin-top:12px; border-radius:12px; background:white; border:1px solid var(--vd-line); padding:10px 12px; gap:6px 10px; font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .vr-transport .vr-play { background:var(--ed-accent); color:white; padding-inline:18px }
  .ed-shell .ed-main .vr-transport input {
    flex:1; accent-color:#475569; padding:0; border:none; height:22px; min-width:90px; width:auto; cursor:pointer; margin:0 7px
  }
  .ed-shell .ed-main .vr-transport .vr-alert { color:var(--ed-bad) }
  .ed-shell .ed-main .vr-list .vr-item-body { display:grid; gap:3px; min-width:0; flex:1 }
  .ed-shell .ed-main .vr-list .vr-item-top { display:flex; align-items:center; gap:6px; min-width:0 }
  .ed-shell .ed-main .vr-list .vr-item-top b { font-weight:550; color:#1e293b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; flex:1 }
  .ed-shell .ed-main .vr-list .ed-log[aria-pressed=true] { background:#fff; border:1px solid #c7dcfb; box-shadow:0 1px 3px #15345e12, inset 3px 0 #3b82f6 }
  .ed-shell .ed-main .vr-list .ed-log[aria-pressed=true] .vr-item-top b { color:#0f3f88 }
  .ed-shell .ed-main .vr-list .vr-item-body small { font-size:11.5px; color:#64748b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
  .ed-shell .ed-main .vr-archive .ed-output { min-height:244px }
  .ed-shell .ed-main .vr-replay .ed-output { min-height:246px }
  .ed-shell .ed-main .vc-monitor:not([open])>div { content-visibility:auto }
  @media (prefers-reduced-motion:no-preference) {
    .ed-shell .ed-main .vr-content > :is(.vr-replay,.vr-archive,.ed-inspect) { animation:ed-event .18s ease-out }
  }
  @container ed (max-width:720px) {
    .ed-shell .ed-main .vr-transport input { order:-1; flex:1 0 95% }
    .ed-shell .ed-main .vr-search { width:min(200px,46cqw) }
  }
  @container ed (max-width:484px) {
    .ed-shell .ed-main .vr-bar .ed-manage { margin-left:auto }
    .ed-shell .ed-main .vr-tools { gap:8px }
  }
`
