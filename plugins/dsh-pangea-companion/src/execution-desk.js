import { EmptyPipelineSettings, InjectionTabs } from './injection-tabs.js'
import { VerificationTabs } from './verification-tabs.js'
import { useDeskData } from './execution-desk-data.js'
import { injectionProcess, liveProcess } from './verification-process.js'
import { diffLines, Elapsed, operationKey, waitMark, executionMotion } from './verification-motion.js'
import { deskIcon, deskArt, styleOnce } from './verification-workspace-ui.js'

const types = { live: '真机核验', injection: '代码打桩' }
const status = { done: '已完成', failed: '失败', issue: '未达预期', running: '执行中', info: '记录', stopped: '已停止', next: '待处理' }
const icons = {
  live: 'M5 3h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 9h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2ZM7 7.5h.2M7 16.5h.2m5-9H17m-4.8 9H17',
  injection: 'M7 6 1.5 12 7 18m10-12 5.5 6L17 18M14 3l-4 18',
  running: 'M12 3a9 9 0 1 0 9 9M12 8v4l3 2', done: 'M4 12l5 5L20 6', failed: 'M6 6l12 12M6 18 18 6',
  issue: 'M12 4v9m0 5v.3', stopped: 'M6 6h12v12H6z', info: 'M6 12h12',
  pin: 'm15 3 6 6-4 1-5 5-1 5-7-7 5-1 5-5zM8 16l-5 5',
  follow: 'M4 4v7a5 5 0 0 0 5 5h11m-5-5 5 5-5 5',
  change: 'M3 8h18l-4-4M21 16H3l4 4', terminal: 'm4 6 6 6-6 6m9 0h7',
}
const graphic = (h, name, size = 16) => h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
  stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
h('path', { d: icons[name] || icons.info }))
const advancing = item => ['composing', 'pushing'].includes(item?.status)
const attempt = task => advancing(task.latest_attempt) ? task.latest_attempt : advancing(task.latest_build) ? task.latest_build
  : task.latest_attempt || task.latest_build || task.latest_pushed_build
const active = task => ['preflight', 'running', 'preparing', 'generating', 'validating'].includes(task.status) || advancing(attempt(task)) || advancing(task.latest_rollback)
const sameTask = (task, p) => p?.id === task.id && (!p.run_id || p.run_id === task.run_id)
const identity = task => ({ id: task.id, run_id: task.run_id })
const problem = state => state === 'failed' || state === 'issue'
const label = task => task.name || task.id
const join = (...items) => items.filter(Boolean).join(' · ')
const clock = at => at ? new Date(at).toLocaleTimeString('zh-CN', { hour12: false }) : '—'

// A desk owns exactly one feed. Keep the selected job stable across summary
// reorders and while a different job is still running.
function deskItem(kind, rows, pick) {
  const task = rows.find(row => sameTask(row, pick)) || rows.find(active) || rows[0]
  if (!task) return null
  const build = kind === 'injection' ? attempt(task) : null
  const key = JSON.stringify([kind, task.run_id, task.id, build?.build_id])
  return { kind, task, build, key }
}

// Source groups are newest first. Within each stage keep a stable chronological
// order; appending receipts must not remount the entry a user is inspecting.
export function deskTrace(item, data) {
  const { kind, task, build } = item
  const model = kind === 'live' ? liveProcess(task) : injectionProcess(task, build)
  const logs = []
  const counts = new Map()
  const running = active(task)
  for (let i = 0; i < model.labels.length; i++) {
    const older = kind === 'live' && data?.scene?.older?.filter(row => row.stage === i)
    for (const row of [...(data?.groups[i] || []), ...(older || [])].reverse()) {
      // The summary can advance while the previous activity read is in flight.
      if ((row.state === 'running' || row.current) &&
          (!running || (model.cursor >= 0 && model.cursor !== i))) continue
      // Parallel queries of the same tool can start in the same millisecond.
      const base = i + ':' + operationKey(row) + (row.query_path ? ':' + row.query_path : '')
      counts.set(base, (counts.get(base) || 0) + 1)
      logs.push({ ...row, key: base + ':' + counts.get(base), stage: i, label: model.labels[i] })
    }
  }
  const failed = model.states.findIndex(problem)
  const stopped = model.states.indexOf('stopped')
  const focus = failed >= 0 ? failed : stopped >= 0 ? stopped : model.cursor
  const fault = failed >= 0 && logs.find(row => row.stage === failed && problem(row.state))
  const ongoing = logs.findLast(row => row.state === 'running')
  const receipt = logs.findLast(row => row.stage === focus && !row.current)
  const step = logs.findLast(row => row.stage === focus && row.current)
  const recent = problem(receipt?.state) ? receipt : step || receipt
  // A terminal update can beat the last activity request. Don't attach a
  // previous success or an old device to a failure with no confirmed target.
  const current = failed >= 0 ? fault || null : stopped >= 0 ? logs.findLast(row => row.stage === stopped && row.state === 'stopped')
    : ongoing || recent || (!running && logs.at(-1))
  const state = failed >= 0 ? model.states[failed] : stopped >= 0 ? 'stopped' : model.states[model.cursor] ||
    (['failed', 'blocked', 'unreadable'].includes(task.status) ? 'failed' : 'info')
  const firstError = kind === 'live' && !running && !problem(state) &&
    ['completed', 'confirmed'].includes(task.status) && logs.find(row => row.command_id && problem(row.state))
  return { ...item, scene: data?.scene, point_state: data?.point_state, running, logs, model, current, firstError, state, focus, fault,
    stepAction: step && ongoing?.stage === step.stage ? step.message : '' }
}

function TaskPicker({ React, kind, rows, selected, onChoose }) {
  const h = React.createElement
  const [open, toggle] = React.useState(false)
  const [query, search] = React.useState('')
  const [limit, more] = React.useState(20)
  const button = React.useRef(null)
  const close = () => {
    toggle(false)
    button.current?.focus({ preventScroll: true })
  }
  const results = open ? rows.filter(r => join(r.name, r.id, r.run_id, r.environment?.name, ...(r.repo_ids || []))
    .toLowerCase().includes(query.trim().toLowerCase())) : []
  const name = '切换' + types[kind] + '任务'
  return h('div', { className: 'ed-picker', onBlur: event => {
    if (!event.currentTarget.contains(event.relatedTarget)) toggle(false)
  }, onKeyDown: e => { if (e.key === 'Escape') { e.stopPropagation(); close() } } },
  h('button', { className: 'ed-pick', type: 'button', ref: button, 'aria-expanded': open, 'aria-label': name, title: name,
    onClick: () => { search(''); more(20); toggle(!open) } }, graphic(h, 'change'), rows.length),
  open && h('div', { className: 'ed-menu', role: 'group', 'aria-label': name },
    h('input', { type: 'search', value: query, autoFocus: true, placeholder: '名称、编号或来源', 'aria-label': '搜索' + types[kind],
      onChange: e => { search(e.target.value); more(20) } }),
    h('div', null, results.slice(0, limit).map(row =>
      h('button', { type: 'button', key: JSON.stringify([row.run_id, row.id]), 'aria-pressed': sameTask(row, selected),
        onClick: () => { onChoose(row); close() } },
      h('b', null, label(row)), h('small', null, join(active(row) && '运行中', row.run_id, row.id)))),
    !results.length && h('p', null, '未找到匹配任务'),
    results.length > limit && h('button', { type: 'button', onClick: () => more(n => n + 20) }, '显示更多'))))
}

function taskRow(React, trace, onSelect, rows, onChoose) {
  const h = React.createElement
  const { kind, task, current, state, model, loading, stale } = trace
  const mode = executionMotion(task, trace.running, stale)
  const index = model.cursor
  const stage = model.labels[index]
  const bad = problem(state)
  const failure = bad && (current?.context && current.message
    ? join(current.context, current.message + status[state])
    : model.labels[trace.focus] ? model.labels[trace.focus] + status[state] : model.title || '出现异常')
  const title = stale ? '同步中断' : failure || (current?.state === 'running'
    ? join(current.context, current.message) : model.title || current?.message || task.outcome_summary || '暂无执行记录')
  const subject = (current?.file && current.subject) || (bad && (current?.error || model.message)) ||
    current?.subject || current?.context || (loading ? '正在读取操作…' : task.outcome_summary || current?.message || model.message)
  const source = kind === 'live' ? task.environment?.name : join(task.repo_ids?.join('、'), trace.build?.branch)
  const phase = stage && join(state === 'next' ? '下一步' : (index + 1) + '/' + model.labels.length, stage)
  return h('div', { className: 'ed-row', 'data-kind': kind, 'data-state': stale ? 'stale' : state,
    'data-selected': true, key: kind },
    h('button', { type: 'button', className: 'ed-task', title: '返回执行现场',
      'aria-label': join(types[kind], label(task), title, subject), onClick: onSelect },
      h('span', { className: 'ed-ident' }, mode ? waitMark(h, mode, 'model') : graphic(h, kind, 21), h('span', null,
        h('b', { title: label(task) }, label(task)), h('small', { title: source }, kind === 'live' ? join(types[kind], source) : source || task.id))),
      h('span', { className: 'ed-now' }, mode && waitMark(h, mode, 'wave'), h('b', { key: title, title }, loading && !stale && !mode && waitMark(h), title),
        subject && title !== subject && h('code', { key: 'sub-' + subject, title: subject }, subject)),
      h('span', { className: 'ed-progress', 'data-phase': model.states[index], title: model.message || undefined },
        h('span', null, phase || (task.status === 'unreadable' ? '记录不可读' : '阶段未记录')),
        h('span', { className: 'ed-bars', 'aria-hidden': true }, model.states.map((s, i) =>
          h('i', { key: i, 'data-state': s, title: model.labels[i] })))),
      h('span', { className: 'ed-tip' }, graphic(h, 'follow', 16))),
    rows.length > 1 && h(TaskPicker, { React, rows, kind, selected: task, onChoose }))
}

function evidence(React, trace, row, archived) {
  const h = React.createElement
  const { kind, model, task, loading, stale } = trace
  if (!row) return h('div', { className: 'ed-output ed-placeholder', role: 'status' },
    model.title || (task.status === 'unreadable' ? '记录不可读' : types[kind]),
    h('span', null, stale ? '等待恢复同步' : loading ? '正在读取操作记录…' : model.message || task.outcome_summary ||
      (trace.running ? '等待执行器上报具体操作…' : '此任务没有操作记录')))
  const past = archived || stale
  const state = past && row.state === 'running' ? 'info' : row.state
  const waiting = state === 'running'
  const target = !past && row.target && (state === 'done' || state === 'failed' ? [row.context, '执行器'] : ['执行器', row.context])
  const location = kind === 'live' ? row.context || row.label : row.subject || row.context || row.label
  const port = row.query_path && trace.scene?.paths.find(path => path.role === row.query_path)?.wires
    .flatMap(w => [w.a, w.b]).find(end => end.kind === row.target)?.port
  const stepAction = waiting && trace.current?.key === row.key && trace.stepAction
  const receipt = kind === 'injection' && !past && state === 'done' && (row.stage === 3 ? trace.build : row.stage === 4 ? task.latest_rollback : null)
  const delivered = receipt?.status === 'pushed' && row === trace.logs.findLast(item => item.stage === row.stage)
  const outcome = archived ? '历史快照' : stale ? '上次同步' : waiting && row.target ? '等待回执' : status[state]
  return h('div', { className: 'ed-output', 'data-state': state, 'aria-label': '操作现场' },
    h('div', { className: 'ed-outhead' },
      target ? h('span', { className: 'ed-route', 'data-device': row.target }, target[0],
        h('i', { key: row.key, 'aria-hidden': true }, deskIcon(h, 'arrow', 16)), target[1])
        : h('span', { className: 'ed-place' }, graphic(h, kind === 'live' ? 'terminal' : 'injection'), location),
      h('span', { className: 'ed-result', role: 'status' }, outcome,
        waiting && row.at && h(Elapsed, { key: row.at, React, at: row.at }))),
    h('div', { className: 'ed-body' },
      row.preview && !past ? h('div', { key: row.key }, diffLines(h, row)) : h('div', { key: row.key, className: 'ed-action' },
        stepAction && h('small', { className: 'ed-purpose' }, stepAction),
        h('strong', null, row.message),
        delivered && receipt.commits?.map(item => h('code', { key: item.repo_id, title: item.commit },
          join(item.repo_id, receipt.branch, item.commit?.slice(0, 10)))),
        row.subject && kind === 'live' && h('code', null, h('span', { 'aria-hidden': true }, '$ '), row.subject, port && h('small', { className: 'vs-command-port' }, '  ·  ', port)),
        row.file && row.context && h('code', null, row.context + ' / ' + row.subject)),
      row.conflict_line && h('span', { className: 'ed-reason' }, '合成结果第 ' + row.conflict_line + ' 行发生冲突'),
      row.error && h('span', { className: 'ed-reason' }, row.error)),
    row.case_step && h('div', { className: 'vs-step' },
      h('b', null, '第 ' + row.case_step.index + ' 步 · ' + row.case_step.action),
      row.case_step.expected && h('div', null, '预期　', row.case_step.expected),
      row.case_step.observed && h('div', null, '实测　', row.case_step.observed)),
    h('div', { className: 'ed-foot' }, h('span', null, join(row.label, row.note)),
      row.at && h('time', { dateTime: row.at, title: row.at }, clock(row.at))))
}

// Keep the stage list stationary even when one operation yields many receipts.
// Command history has its own paged view and never reorders this list.
function phaseList(h, trace, selected, pin, setPin) {
  const { model, logs, current, fault, running } = trace
  return h('div', { className: 'ed-stages', role: 'group', 'aria-label': '执行阶段' },
    model.labels.map((label, stage) => {
      const state = model.states[stage]
      const file = trace.kind === 'injection' && logs.findLast(item => item.stage === stage && item.file && item.preview)
      const row = [fault, current].find(item => item?.stage === stage) || file || logs.findLast(item => item.stage === stage)
      const picked = stage === (selected?.stage ?? trace.focus)
      const detail = status[state] || (state === 'unknown' ? '无记录' : running ? '待执行' : '未执行')
      return h('button', { key: stage, type: 'button', className: 'ed-log ed-stage', 'data-state': state,
        'aria-pressed': picked, disabled: !row, title: row ? join(row.context, row.message, row.subject) : detail,
        onClick: () => setPin(pin && picked ? null : row) },
        h('span', { className: 'ed-phase-icon' }, ['idle', 'unknown', 'next'].includes(state) ? stage + 1 : graphic(h, state, 14)),
        h('span', null, label), h('small', null, detail))
    }))
}

export function createExecutionDesk(React) {
  const h = React.createElement
  function Desk({ initialKind: kind, initialTask, onNew, cwd, dataRoot, visible = true, reload, onManage, onEnvironment, onOpenBuild, onOpenLiveVerification, onOpenBindings }) {
    const [pick, choose] = React.useState(initialTask)
    const [pin, remember] = React.useState(null)
    const [chosenTab, setTab] = React.useState(null)
    const data = useDeskData(React, { cwd, dataRoot, visible, reload, kind,
      watch: (live, injection) => {
        const item = deskItem(kind, kind === 'live' ? live : injection, pick)
        return item ? [item] : []
      } })
    const rows = data[kind]
    const item = deskItem(kind, rows, pick)
    const tab = chosenTab ?? (kind === 'injection' && pick?.tab === 'changes' && item && sameTask(item.task, pick) ? 'changes' : 'scene')
    React.useEffect(() => {
      if (!pick && item && active(item.task)) choose(identity(item.task))
    }, [rows, pick])
    const read = item && data.activities.get(item.key)
    const trace = item && { ...deskTrace(item, read?.data), stale: Boolean(read?.error || data.errors[kind]),
      loading: read?.loading, error: read?.error }
    const chooseTask = task => {
      choose(identity(task))
      if (kind === 'injection') setTab('scene')
      remember(null)
    }
    const setPin = row => {
      if (row) choose(identity(item.task))
      remember(row ? { scope: item.key, row } : null)
    }
    const resume = () => { setPin(null); setTab('scene') }
    const warning = data.errors[kind] || (read?.error && types[kind] + '操作记录同步中断')
    const count = rows.filter(active).length
    return h('div', { className: 'ed-main' + (kind === 'injection' ? ' iw-main' : ''), 'data-testid': 'execution-desk' },
      styleOnce(h, 'pangea-style-desk', deskStyle),
      h('div', { className: 'ed-inner' },
        h('header', { className: 'ed-heading' },
          h('h2', null, kind === 'live' ? '核验进度' : '打桩进度'),
          h('span', { className: 'ed-sync', 'data-active': Boolean(count && !warning), role: 'status' },
            warning ? '同步异常' : count ? count + ' 项运行中' : data.loading ? '同步中' : rows.length + ' 项'),
          h('button', { title: '刷新执行工作台', 'aria-label': '刷新执行工作台', type: 'button', onClick: data.refresh },
            deskIcon(h, 'refresh', 16))),
        warning && h('div', { className: 'ed-warn', role: 'alert' }, warning,
          h('button', { type: 'button', onClick: data.refresh }, '重试')),
        trace && h('div', { className: 'ed-tasks', role: 'group', 'aria-label': '跟踪任务' },
          taskRow(React, trace, resume, rows, chooseTask)),
        kind === 'live' ? h(VerificationTabs, { key: item?.key || 'empty', React, cwd, dataRoot, visible,
          reload, trace, tab, setTab, onManage, onEnvironment, resume, evidence, graphic, clock,
          pin: pin?.scope === item?.key ? pin?.row : null, setPin, phaseList }) :
          trace && h(InjectionTabs, { key: item.key, React, trace, tab, setTab, cwd, dataRoot, visible, reload, onManage,
            onOpenBuild, onOpenLiveVerification, onOpenBindings, pin: pin?.scope === item.key ? pin.row : null, setPin,
            refresh: data.refresh, phaseList, evidence, graphic, clock }),
        !trace && !warning && h('div', { className: 'ed-empty', 'data-ready': !data.loading },
          h('div', { className:'ed-instrument' },
            h('svg', { viewBox:'0 0 620 156', className:'ed-circuit', 'aria-hidden':true, fill:'none', strokeWidth:1.5 },
              [-1,1].map(side=>h('g',{ key:side, transform:'translate(310 0) scale(' + side + ' 1)' },
                h('path',{ d:'M75 67h49l28-29h52l32 31h78M88 87h90l30 30h106M46 106h63l27 24h28' }),
                h('path',{ className:'ed-wire', pathLength:100, d:'M75 67h49l28-29h52l32 31h78' }),
                h('circle',{ cx:152,cy:38,r:4 }), h('circle',{ cx:178,cy:87,r:3.5 }), h('circle',{ cx:164,cy:130,r:3.5 })))),
            data.loading ? waitMark(h, 'working', 'hero') : deskArt(h,kind==='live'?'live':'patch')),
          h('strong', { role:'status' }, data.loading ? '正在读取任务…' : kind === 'live' ? '暂无真机核验记录' : '暂无打桩任务'),
          !data.loading && h('span', null, kind === 'live' ? '选择已有构建或免打桩直测，核验时可在这里查看设备操作和命令回执。' : '从分析任务选择用例，生成后可在这里跟踪源码和补丁改动。'),
          !data.loading && h('div', { className:'ed-empty-actions' },
            onNew && h('button',{ type:'button', className:'ed-start', onClick:onNew },
              kind==='live'?'选择核验来源':'选择分析任务',graphic(h,'follow',16)),
            kind === 'injection' && h(EmptyPipelineSettings, { React, onOpenBindings })))))
  }
  return function ExecutionDesk(props) {
    return h(Desk, { ...props, key: JSON.stringify([props.cwd, props.dataRoot, props.initialKind,
      props.initialTask?.run_id, props.initialTask?.id]) })
  }
}

const deskStyle = `
  .ed-shell .ed-main {
    flex:1; min-height:0; min-width:0; width:100%; overflow:auto; overscroll-behavior:contain; container:ed / inline-size;
    color:var(--vd-ink); background:var(--vd-wash); font:14px/1.5 var(--pangea-font,"PingFang SC","Microsoft YaHei","Segoe UI",sans-serif)
  }
  .ed-main * { box-sizing:border-box }
  .ed-shell .ed-main :is(h2,h3,code,span,small,time,b) { margin:0; padding:0; font:inherit; color:inherit; background:none; border:0; box-shadow:none }
  .ed-shell .ed-main button {
    display:inline-flex; justify-content:center; align-items:center; gap:7px; padding:0; margin:0; border:0; box-shadow:none; border-radius:7px;
    cursor:pointer; color:inherit; min-height:0; min-width:0; height:auto; font:inherit; text-align:left; background:none; transform:none; white-space:normal
  }
  .ed-shell .ed-main :is(button,input):focus-visible { outline:2px solid var(--ed-accent); outline-offset:-2px }
  .ed-shell .ed-main button:hover { background:var(--vd-wash) }
  .ed-main svg { display:block; flex:none }
  .ed-shell .ed-inner { width:100%; max-width:var(--vd-page-width); margin:0 auto; padding:clamp(12px,2vh,22px) var(--ed-wide-inset,clamp(18px,3cqw,42px)) 30px }
  @container ed (min-width:1200px) {
    .ed-shell .ed-inner { --ed-wide-inset:var(--pangea-gutter,32px) }
  }
  .ed-main :is(.ed-heading,.ed-subhead,.ed-actions,.ed-ident,.ed-outhead,.ed-route,.ed-place,.ed-foot,.ed-result) { display:flex; align-items:center; gap:12px; min-width:0 }
  .ed-shell .ed-main .ed-heading { padding:0; margin:0 0 12px; border:0; background:none; min-height:32px }
  .ed-shell .ed-heading h2 { font-size:19px; font-weight:630; letter-spacing:-.2px; line-height:1.4 }
  .ed-shell .ed-heading .ed-sync { font-size:13px; color:var(--ed-quiet); display:flex; gap:7px; align-items:center }
  .ed-shell .ed-sync[data-active=true]:before { content:""; width:6px; height:6px; border-radius:50%; background:#187568; box-shadow:0 0 0 3px #dcf0e8 }
  .ed-shell .ed-main .ed-heading button { padding:8px; color:var(--ed-quiet); margin-left:auto }
  .ed-shell .ed-main .ed-warn { display:flex; gap:12px; align-items:center; margin:0 0 14px; font-size:13px; color:#904d17; flex-wrap:wrap }
  .ed-shell .ed-main .ed-warn button { font-weight:600; text-decoration:underline }
  .ed-shell .ed-main .vr-workspace:has(.vr-content:empty) { flex:none }
  .ed-shell .ed-main .ed-empty {
    min-height:clamp(228px,41dvh,416px); display:grid; justify-items:center; align-content:center; gap:10px;
    color:var(--ed-quiet); padding:24px; text-align:center; background:white; border:1px solid var(--vd-line);
    border-radius:16px; box-shadow:0 3px 12px #213e6605
  }
  .ed-shell .ed-main .vr-workspace + .ed-empty { margin-top:18px }
  .ed-shell .ed-main .ed-empty {
    background:radial-gradient(ellipse 48% 76% at 50% 25%,#e3f2ff,transparent),#fff;
    position:relative; isolation:isolate; overflow:hidden;
  }
  .ed-shell .ed-inner .ed-empty:before {
    content:""; position:absolute; inset:0; z-index:-1; pointer-events:none;
    background:radial-gradient(#95befa88 .65px,transparent .95px) 0 0/15px 15px;
    mask-image:radial-gradient(ellipse 51% 41% at 50% 24%,#fff,transparent);
  }
  .ed-shell .ed-main .ed-instrument { width:min(100%,640px); height:clamp(112px,17vh,163px); display:grid; grid-template:100% / minmax(0,1fr); place-items:center }
  .ed-shell .ed-instrument > * { grid-area:1/1 }
  .ed-shell .ed-instrument .vd-art { position:relative; display:block; width:auto; height:100%; aspect-ratio:342/248; background:center/contain no-repeat }
  .ed-shell .ed-instrument .ed-circuit { width:100%; height:100%; stroke:#b1d7ff; mask-image:linear-gradient(90deg,transparent,#fff 28%,#fff 72%,transparent) }
  .ed-shell .ed-circuit circle { fill:white; stroke:#73b2ff }
  .ed-shell .ed-circuit .ed-wire { stroke:#368cff; stroke-dasharray:8 92; stroke-dashoffset:-54; stroke-linecap:round; stroke-width:2 }
  .ed-shell .ed-main .ed-empty strong { font-weight:630; font-size:20px; color:var(--vd-ink) }
  .ed-shell .ed-main .ed-empty > span { font-size:14px; color:#4b6685; line-height:1.72; max-width:min(100%,560px); text-wrap:balance }
  .ed-shell .ed-empty-actions { display:flex; align-items:center; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:10px }
  .ed-shell .ed-main .ed-empty-actions button {
    display:inline-flex; align-items:center; gap:7px; line-height:1.4; font-weight:550; font-size:13px;
    padding:9px 14px; background:#fff; color:#245786; border:1px solid #c2d9f3; border-radius:10px;
  }
  .ed-shell .ed-main .ed-empty-actions button:hover { color:#0866dd; border-color:#98c7ff }
  .ed-shell .ed-main .ed-empty-actions button.ed-start {
    color:#fff; background:linear-gradient(180deg,#1170f4,#075dde); border-color:#126ae8;
    box-shadow:inset 0 1px #ffffff4d,0 3px 9px #0568e525;
  }
  .ed-shell .ed-main .ed-empty-actions button.ed-start:hover { background:linear-gradient(180deg,#177aff,#0759cf); box-shadow:0 4px 14px #0e61d838 }
  .ed-shell .ed-empty-actions button.ed-start svg { transform:scaleY(.85) }
  @keyframes ed-signal { to { stroke-dashoffset:-154 } }
  @keyframes ed-arrival { from { opacity:.25; translate:0 6px } }
  @media(prefers-reduced-motion:no-preference) {
    :root:not([data-pangea-motion=quiet]) .ed-shell {
      & .ed-empty[data-ready=true] :is(strong,span:not(.vd-art,.vd-stack,.vd-plane),.ed-empty-actions) { animation:ed-arrival .3s cubic-bezier(.2,.82,.22,1) backwards }
      & .ed-empty-actions button, & .ed-empty-actions svg { transition:translate .26s var(--vd-ease),box-shadow .23s,border-color .2s }
      & .ed-empty-actions button:hover { translate:0 -1px }
      & .ed-empty-actions button:active { translate:0 1px }
      & .ed-empty-actions button:hover svg { translate:2px 0 }
      & .ed-empty:is(:hover,:focus-within) .ed-wire { animation:ed-signal 2.25s linear infinite }
      & .ed-heading button:hover svg { rotate:.5turn }
      & .ed-heading button svg { transition:rotate .36s var(--vd-ease) }
    }
  }
  .ed-main .ed-tasks {
    --ed-h:clamp(75px,9vh,86px); position:relative; isolation:isolate; border-radius:14px; background:linear-gradient(112deg,#fff 28%,#f8fcff); border:1px solid var(--vd-line);
    box-shadow:var(--pangea-card-shadow,0 4px 14px -8px #11488526); z-index:2
  }
  .ed-main .ed-row { display:flex; align-items:center; height:var(--ed-h); padding-right:14px }
  .ed-main .ed-row { position:relative; border-radius:inherit }
  .ed-main .ed-row:before { content:""; position:absolute; inset:22px auto 22px -1px; width:3px; background:var(--ed-accent); border-radius:2px }
  .ed-main .ed-row:is([data-state=failed],[data-state=issue]):before { background:var(--ed-bad) }
  .ed-shell .ed-main button.ed-task {
    flex:1; display:grid; grid-template-columns:minmax(0,1.33fr) minmax(0,1.15fr) minmax(112px,14%) 18px;
    height:100%; align-items:center; padding:0 12px 0 20px; gap:clamp(14px,2cqw,30px); border-radius:inherit
  }
  .ed-shell .ed-main .ed-task:hover { background:#2280fa08 }
  .ed-shell .ed-main .ed-ident { gap:12px; min-width:0 }
  .ed-shell .ed-main .ed-ident>svg,.ed-shell .ed-main .ed-tip { color:var(--ed-quiet) }
  .ed-shell .ed-main .ed-task .ed-ident>svg { color:var(--ed-accent); background:var(--ed-pick); width:38px; height:38px; padding:8px; border-radius:11px }
  .ed-shell .ed-main .ed-row[data-kind=live] .ed-ident>svg { color:#007b72; background:#e1f7f3 }
  .ed-shell .ed-main :is(.vr-tabs,.iw-nav [role=tablist]) {
    display:flex; align-items:center; gap:2px; max-width:100%; min-width:0; padding:3px; border-radius:11px;
    background:#e6eef9; overflow-x:auto; scrollbar-width:thin
  }
  .ed-shell .ed-main :is(.vr-tabs,.iw-nav) button[role=tab] {
    position:relative; isolation:isolate; flex:none; border-radius:8px; white-space:nowrap; padding:5px clamp(9px,1.45cqw,17px);
    min-height:32px; font-size:14px; font-weight:530; color:#4c6688;
  }
  .ed-shell .ed-main :is(.vr-tabs,.iw-nav) button[role=tab]:hover { background:#ffffff80; color:#1064cc }
  .ed-shell .ed-main :is(.vr-tabs,.iw-nav) button[aria-selected=true] { color:var(--vd-ink); background:none; font-weight:600 }
  .ed-shell .ed-main :is(.vr-tabs,.iw-nav) button[aria-selected=true]::before {
    content:""; position:absolute; inset:0; z-index:-1; border-radius:inherit; transform-origin:0 0;
    background:white; box-shadow:0 1px 4px #15498221,inset 0 0 0 1px #e0eafa; pointer-events:none
  }
  .ed-shell .ed-main .ed-ident span,.ed-shell .ed-main .ed-now,.ed-shell .ed-main .ed-progress { min-width:0; display:grid; gap:5px }
  .ed-shell .ed-main .ed-task :is(b,small,code),.ed-shell .ed-main .ed-log span { min-width:0; white-space:nowrap; text-overflow:ellipsis; overflow:hidden }
  .ed-shell .ed-main .ed-ident b { font-size:16px; font-weight:610; line-height:1.5 }
  .ed-shell .ed-main .ed-ident small,.ed-shell .ed-main .ed-now code { color:var(--vd-muted); font-size:12.5px }
  .ed-shell .ed-main .ed-task .ed-ident small {
    line-height:1.32; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;
    white-space:normal; overflow-wrap:anywhere
  }
  .ed-shell .ed-main .ed-now b { font-weight:540; font-size:14px }
  .ed-shell .ed-main .ed-now code,.ed-shell .ed-main time { font-family:var(--ed-mono); font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .ed-progress { gap:9px; font-size:12px; font-weight:550; font-variant-numeric:tabular-nums; text-align:right; color:var(--ed-accent) }
  .ed-shell .ed-main .ed-row:is([data-state=failed],[data-state=issue]) .ed-now b,
  .ed-shell .ed-main .ed-progress:is([data-phase=failed],[data-phase=issue]) { color:var(--ed-bad) }
  .ed-shell .ed-main .ed-bars { display:flex; gap:4px }
  .ed-shell .ed-main .ed-bars i { flex:1; height:4px; background:var(--vd-line); border-radius:3px; overflow:hidden }
  .ed-main .ed-bars i:after { content:""; display:block; height:100%; transform-origin:left; transform:scaleX(0); background:#68ac98 }
  .ed-main .ed-bars i:is([data-state=done],[data-state=running],[data-state=failed],[data-state=issue],[data-state=stopped]):after { transform:scaleX(1) }
  .ed-main .ed-bars i[data-state=running]:after { background:var(--ed-accent) }
  .ed-main .ed-bars i[data-state=stopped]:after { background:#667575 }
  .ed-main .ed-bars i:is([data-state=failed],[data-state=issue]):after { background:var(--ed-bad) }
  .ed-shell .ed-main .ed-picker { position:relative; flex:none }
  .ed-shell .ed-main button.ed-pick { height:34px; padding:0 8px; font-size:12px; color:var(--vd-muted); gap:5px }
  .ed-shell .ed-picker .ed-menu { position:absolute; top:100%; right:0; width:min(370px,78cqw); padding:10px; border-radius:12px; border:1px solid var(--vd-line); background:white; box-shadow:0 6px 28px #17373320; z-index:4 }
  .ed-shell .ed-picker .ed-menu>div { max-height:min(290px,36vh); overflow:auto; padding-top:5px; overscroll-behavior:contain }
  .ed-shell .ed-picker .ed-menu input { border-radius:7px; padding:8px 11px; border:1px solid var(--vd-line); color:var(--vd-ink); min-width:0; font-size:14px; width:100%; height:auto; background:white }
  .ed-shell .ed-picker .ed-menu button { display:grid; justify-content:stretch; gap:2px; padding:7px 10px; width:100%; font-size:13px; overflow-wrap:anywhere }
  .ed-shell .ed-picker .ed-menu button[aria-pressed=true] { background:var(--ed-pick); color:var(--ed-accent) }
  .ed-shell .ed-picker .ed-menu small { font-size:11px; color:var(--ed-quiet) }
  .ed-shell .ed-main .ed-subhead { border:0; padding:0; margin:28px 0 14px; background:none; min-height:32px; flex-wrap:wrap }
  .ed-shell .ed-main .ed-subhead h3 { font-size:17px; font-weight:610 }
  .ed-shell .ed-main .ed-step { font-size:12px; color:var(--ed-quiet); font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .ed-actions { margin-left:auto; gap:6px; flex-wrap:wrap }
  .ed-shell .ed-main .ed-actions button { font-size:13px; color:var(--vd-muted); padding:6px 9px }
  .ed-shell .ed-actions button.ed-follow[aria-pressed=false] { color:var(--ed-accent); background:var(--ed-pick); font-weight:600 }
  .ed-shell .ed-actions .ed-attention { font-size:12px; color:var(--ed-bad) }
  .ed-shell .ed-main .ed-grid { display:grid; grid-template-columns:minmax(235px,34fr) minmax(0,66fr); gap:22px; align-items:start }
  .ed-shell .ed-main button.ed-log { width:100%; display:flex; justify-content:flex-start; padding:10px 11px; gap:10px; margin-bottom:3px; font-size:13px; line-height:17px; font-weight:480; color:var(--vd-muted) }
  .ed-shell .ed-main button.ed-log svg { color:var(--ed-quiet) }
  .ed-shell .ed-main button.ed-log[data-state=done] svg { color:#29836e }
  .ed-shell .ed-main button.ed-log[data-state=running] svg { color:var(--ed-accent) }
  .ed-shell .ed-main .ed-log time { margin-left:auto; font-size:11px; color:var(--ed-quiet) }
  .ed-shell .ed-main button.ed-log[aria-pressed=true] { background:var(--ed-pick); color:#134ea5; font-weight:585 }
  .ed-shell .ed-main button.ed-log:is([data-state=failed],[data-state=issue]) { color:var(--ed-bad) }
  .ed-shell .ed-main button.ed-log:is([data-state=failed],[data-state=issue]) svg { color:inherit }
  .ed-shell .ed-main button.ed-log:is([data-state=failed],[data-state=issue])[aria-pressed=true] { background:#f9e9e5 }
  .ed-shell .ed-main .ed-stages { display:grid; gap:3px }
  .ed-shell .ed-main button.ed-stage { position:relative; gap:13px; height:44px; margin:0; font-size:14px; padding-inline:12px; overflow:visible }
  .ed-shell .ed-main .ed-stage small { font-size:12px; color:var(--ed-quiet); font-weight:450; margin-left:auto }
  .ed-shell .ed-main .ed-stages button.ed-stage:disabled { opacity:1; color:var(--vd-muted) }
  .ed-shell .ed-main .ed-stages button.ed-stage:disabled:not([aria-pressed=true]) { background:none }
  .ed-shell .ed-main .ed-stage .ed-phase-icon { background:#e2eee9; color:var(--ed-accent); display:grid; place-items:center; width:22px; height:22px; border-radius:50%; font-size:12px }
  .ed-shell .ed-main .ed-stage:not(:last-child):after { content:""; position:absolute; top:35px; left:22.5px; height:21px; width:1px; background:var(--vd-line) }
  .ed-shell .ed-main .ed-stage:is([data-state=next],[data-state=idle],[data-state=unknown]) .ed-phase-icon { background:var(--vd-wash); color:var(--ed-quiet) }
  .ed-shell .ed-main .ed-stage[data-state=running] .ed-phase-icon { background:var(--ed-accent) }
  .ed-shell .ed-main .ed-stage[data-state=running] .ed-phase-icon svg { color:white }
  .ed-shell .ed-main .ed-stage[data-state=running] small { color:var(--ed-accent) }
  .ed-shell .ed-main .ed-stage:is([data-state=failed],[data-state=issue]) small { color:var(--ed-bad) }
  .ed-shell .ed-main .ed-stage:is([data-state=failed],[data-state=issue]) .ed-phase-icon { background:#f6ddd9; color:var(--ed-bad) }
  .ed-shell .ed-main .ed-muted { display:block; color:var(--ed-quiet); padding:10px 4px; font-size:13px }
  .ed-shell .ed-main .ed-output {
    min-height:235px; border-radius:13px; min-width:0; display:flex; flex-direction:column; background:linear-gradient(130deg,#f6faff,#fff 53%); border:1px solid var(--vd-line);
    color:var(--vd-ink); box-shadow:0 9px 24px -14px #2370bc26; overflow:hidden; overflow-wrap:anywhere
  }
  .ed-shell .ed-main .ed-placeholder { padding:24px; justify-content:center; gap:9px; font-size:16px }
  .ed-shell .ed-main .ed-placeholder span { font-size:13px; color:var(--vd-muted) }
  .ed-shell .ed-main :is(.ed-outhead,.ed-foot) { justify-content:space-between; gap:10px; font-size:12px; padding:15px 20px; color:var(--vd-muted); flex-wrap:wrap }
  .ed-shell .ed-main .ed-outhead { border-bottom:1px solid var(--vd-line); padding-block:14px }
  .ed-shell .ed-main .ed-foot { align-items:baseline; margin-top:auto; padding-top:8px; font-variant-numeric:tabular-nums }
  .ed-shell .ed-main .ed-route,.ed-shell .ed-main .ed-place { font-weight:520; gap:10px; font-size:13px; color:var(--vd-ink) }
  .ed-shell .ed-main .ed-place { font-family:var(--ed-mono) }
  .ed-shell .ed-main .ed-route i { width:48px; display:flex; align-items:center; justify-content:end; position:relative; color:var(--ed-accent) }
  .ed-shell .ed-main .ed-route i:before { content:""; position:absolute; inset:50% 5px auto 0; height:1px; background:currentColor; opacity:.72; transform-origin:left }
  .ed-shell .ed-main .ed-result { gap:8px; font-weight:540; color:#067363 }
  .ed-shell .ed-main .ed-output:is([data-state=failed],[data-state=issue]) .ed-result { color:var(--ed-bad) }
  .ed-shell .ed-main .ed-result .vm-elapsed { font-variant-numeric:tabular-nums; color:var(--vd-muted); font-size:12px }
  .ed-shell .ed-main .ed-body { flex:1; display:grid; align-content:center; gap:8px; padding-block:17px; min-width:0 }
  .ed-shell .ed-main .ed-action { display:grid; gap:9px; padding:0 20px; overflow-wrap:anywhere }
  .ed-shell .ed-main .ed-purpose { color:var(--vd-muted); font-size:13px }
  .ed-shell .ed-main .ed-action strong { font-weight:520; font-size:16px; color:var(--vd-ink) }
  .ed-shell .ed-main .ed-action code { font:14px/1.65 var(--ed-mono); white-space:pre-wrap; color:#1b4776; overflow-wrap:anywhere }
  .ed-shell .ed-main .ed-action code span { color:var(--ed-accent) }
  .ed-shell .ed-main .ed-reason { padding:7px 20px; font:13px/1.6 var(--ed-mono); color:var(--ed-bad); background:#fff2ed; overflow-wrap:anywhere }
  .ed-shell .ed-main .vm-file-title { font-size:12px; margin:0 20px 10px; color:var(--vd-muted) }
  .ed-shell .ed-main .vm-diff code { display:grid; grid-template-columns:minmax(2ch,auto) 1ch minmax(0,1fr); gap:10px; padding:4px 19px; font:13px/1.6 var(--ed-mono); white-space:pre-wrap; overflow-wrap:anywhere; tab-size:2 }
  .ed-shell .ed-main .vm-number { text-align:right; opacity:.87 }
  .ed-shell .ed-main .vm-diff [data-sign="−"] { background:#fff0ed; color:#923523; --ed-mark:#ffd7ce }
  .ed-shell .ed-main .vm-diff [data-sign="+"] { background:#e3faf3; color:#085e4f; --ed-mark:#afeed9 }
  .ed-shell .ed-main .vm-diff mark { color:inherit; background:var(--ed-mark); border-radius:2px }
  @media (prefers-reduced-motion:no-preference) {
    .ed-shell .ed-main .ed-task .ed-ident>svg { transition:scale .27s var(--pg-spring),rotate .32s var(--pg-spring) }
    .ed-shell .ed-main .ed-task:is(:hover,:focus-visible) .ed-ident>svg { scale:1.08; rotate:-4deg }
    .ed-shell .ed-main .ed-task:is(:hover,:focus-visible) .ed-tip { transform:translateX(3px) }
    .ed-main .ed-tip,.ed-main .ed-bars i:after { transition:transform .2s ease-out,background .16s }
    .ed-main :is(.ed-now b,.ed-now code,.ed-action,.ed-reason,.ed-log,.ed-route i) { animation:ed-event .18s ease-out }
    .ed-main .ed-route i:before { animation:ed-route .34s ease-out }
    .ed-main .ed-route svg { animation:ed-sent .34s ease-out }
    .ed-main .vm-diff [data-sign="+"] { animation:ed-change .36s ease-out }
    @keyframes ed-route { from { transform:scaleX(.18) } }
    @keyframes ed-sent { from { transform:translateX(-32px) } }
    @keyframes ed-change { from { background-color:#c1f6e6; transform:translateX(-4px) } }
    .ed-main .ed-log { transition:background .16s,color .16s }
    .ed-shell .ed-main .ed-picker .ed-menu { animation:ed-open .22s var(--pg-settle) backwards; transform-origin:top right }
    .ed-shell .ed-main .ed-pick svg { transition:rotate .3s var(--pg-spring) }
    .ed-shell .ed-main .ed-pick[aria-expanded=true] svg { rotate:180deg }
    @keyframes ed-open { from { opacity:0; translate:0 -5px; scale:.98 } }
    @keyframes ed-event { from { opacity:.45; transform:translateY(-4px) } }
  }
  @media(max-height:740px) {
    .ed-shell .ed-main .ed-inner { padding-block:10px 16px }
    .ed-shell .ed-main .ed-tasks { --ed-h:74px }
    .ed-shell .ed-main .ed-subhead { margin-block:18px 10px }
    .ed-shell .ed-main .ed-output { min-height:200px }
  }
  @container ed (max-width:780px) {
    .ed-shell .ed-main .ed-inner { padding-inline:20px }
    .ed-shell .ed-main button.ed-task { padding-left:16px; gap:12px; grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) 106px 15px }
    .ed-shell .ed-main .ed-ident { gap:9px }
    .ed-shell .ed-main .ed-task .ed-ident>svg { width:33px; height:33px; padding:7px }
    .ed-shell .ed-main .ed-ident b { font-size:14px }
    .ed-shell .ed-main .ed-grid { gap:14px; grid-template-columns:minmax(210px,35fr) minmax(0,65fr) }
    .ed-shell .ed-main button.ed-log { padding-inline:7px; gap:6px }
  }
  @container ed (max-width:610px) {
    .ed-shell .ed-main .ed-tasks { --ed-h:123px }
    .ed-shell .ed-main .ed-row { padding-right:7px }
    .ed-shell .ed-main .ed-ident>svg,.ed-shell .ed-main .ed-tip { display:none }
    .ed-shell .ed-main button.ed-task { grid-template-columns:minmax(0,1fr) 89px; gap:4px 12px; align-content:center; padding-right:4px }
    .ed-shell .ed-main .ed-now { grid-column:1/-1; gap:0 }
    .ed-shell .ed-main .ed-ident span { gap:0 }
    .ed-shell .ed-main .ed-grid { display:flex; flex-direction:column }
    .ed-shell .ed-main :is(.ed-output,.ed-stages,.ed-grid>div) { width:100% }
    .ed-shell .ed-main .ed-output { order:-1 }
    .ed-shell .ed-main .ed-subhead { gap:4px 12px }
  }
`
