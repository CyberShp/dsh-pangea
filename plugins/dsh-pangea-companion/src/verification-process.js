import { Elapsed, executionScene, motionCss, operationKey, waitMark, executionMotion } from './verification-motion.js'
import { activitySnapshot, currentRollback } from './verification-activity.js'
import { recoveryProblem } from './verification-evidence.js'

// Only server observations move the cursor. Finish, failure and cleanup are
// independent facts: a successful cleanup cannot erase an earlier failure.
const liveStages = ['preflight', 'preparing', 'running', 'cleanup']
const stopped = ['cancelled', 'interrupted']
const join = (...parts) => parts.filter(Boolean).join(' · ')
const statesBefore = (labels, cursor) => labels.map((_, index) => index < cursor ? 'done' : 'idle')

export function unmetCases(task) {
  if (task.mode !== 'case') return 0
  return task.not_met_count ?? task.case_results?.filter(row => row?.business_outcome === 'not_met').length ?? 0
}

export function liveIssue(task) {
  return Boolean(['blocked', 'failed', 'interrupted', 'unreadable'].includes(task.status) ||
    (task.failure_stage && task.status !== 'cancelled' && !task.cancelling) || recoveryProblem(task.cleanup) || unmetCases(task))
}

export function liveProcess(task) {
  const { progress, status } = task
  const ordinary = task.mode === 'case'
  const labels = ['环境预检', '准备核验', ordinary ? '执行用例' : '执行核验', '清理环境', ordinary ? '保存结果' : '结果归档']
  const active = status === 'running' || status === 'preflight'
  const completed = status === 'completed' || status === 'confirmed'
  const awaitingArchive = completed && !ordinary && status !== 'confirmed'
  const aborted = task.cancelling || stopped.includes(status)
  const recovery = recoveryProblem(task.cleanup)
  const count = unmetCases(task)
  const phase = task.execution_stage || (progress?.stage === 'learning' ? 'preparing' : progress?.stage)
  const running = active ? liveStages.indexOf(status === 'preflight' ? status : phase) : -1
  const failed = liveStages.indexOf(task.failure_stage || (task.preflight?.ok === false ? 'preflight' : ''))
  const problem = failed >= 0 ? failed : recovery ? 3 : count ? 2 : -1
  const cursor = running >= 0 ? running : problem >= 0 ? problem : completed ? 4 : -1
  const states = statesBefore(labels, failed >= 0 ? failed : cursor)
  if (active && running === 3 && failed < 0 && task.error) states[2] = 'stopped'
  if (completed) {
    states[4] = awaitingArchive ? 'next' : 'done'
    if (!task.cleanup) states[3] = 'unknown'
  }
  if (task.cleanup?.status === 'ok') states[3] = 'done'
  if (count) states[2] = 'issue'
  if (failed >= 0) states[failed] = aborted ? 'stopped' : 'failed'
  if (recovery) states[3] = recovery === '网络复查未采全' ? 'unknown' : 'failed'
  if (running >= 0) states[running] = 'running'
  const { step_index: index, step_count: total } = progress || {}
  const step = ordinary && Number.isSafeInteger(index) && index > 0 && Number.isSafeInteger(total) && total >= index
    ? '第 ' + index + ' / ' + total + ' 步' : ''
  const batch = progress?.target_count > 1 && progress.target_index > 0 && progress.target_index <= progress.target_count
    ? '用例 ' + progress.target_index + '/' + progress.target_count : ''
  const last = failed === 2 && step && '最后上报' + join(batch, step)
  const cause = join(task.error, last, recovery, count && count + ' 条用例不满足预期')
  let title = ''
  let message = ''
  if (active) {
    title = running >= 0 ? ['环境预检中', '准备核验中', ordinary ? '正在执行用例' : '正在执行核验', '正在清理环境'][running] : ''
    message = running === 2 && step ? join(batch, step) : progress?.message
    if (failed >= 0 && running !== failed) message = join(labels[failed] + (aborted ? '已停止' : '失败'), cause)
    else if (running === 3 && task.error) message = task.error
  } else if (problem >= 0 || liveIssue(task)) {
    if (problem >= 0) {
      const suffix = status === 'cancelled' ? '已停止' : aborted ? '中断' : status === 'blocked' ? '受阻'
        : states[problem] === 'unknown' ? '待核实' : recovery && problem === 3 ? '异常' : states[problem] === 'issue' ? '未达预期' : '失败'
      title = labels[problem] + suffix
    }
    const context = cause || task.outcome_summary || task.summary || progress?.message
    message = join(problem < 0 && status !== 'unreadable' && '阶段未记录', context)
  }
  return { labels, states, cursor, title, message, step: running === 2 && step ? [index, total] : null }
}

const buildPhases = ['composing', 'pushing']
const buildLabels = ['合成补丁', '推送分支']
const unsuccessful = status => status === 'failed' || stopped.includes(status)

export function buildProcess(build) {
  const { status, repositories } = build
  const active = buildPhases.includes(status)
  const index = buildPhases.indexOf(active ? status : build.failure_phase)
  const cursor = status === 'pushed' ? 1 : index
  const labels = build.restore_baseline ? ['恢复基线', '推送分支'] : buildLabels
  const states = statesBefore(labels, cursor)
  const total = build.repository_count ?? repositories?.length
  const sent = build.pushed_count ?? repositories?.filter(repo => repo.pushed).length
  const counts = index === 1 && total > 0 && Number.isInteger(sent) && sent >= 0 && sent <= total
    ? '已推送 ' + sent + '/' + total + ' 个仓库' : ''
  let title = ''
  let message = ''
  if (status === 'pushed') {
    states[1] = 'done'
    title = '个人分支已推送'
  } else if (active) {
    states[index] = 'running'
    title = '正在' + labels[index]
    message = join(index === 1 && build.current_repository, counts)
  } else if (unsuccessful(status)) {
    if (index >= 0) states[index] = stopped.includes(status) ? 'stopped' : 'failed'
    title = (labels[index] || '出包') + (status === 'cancelled' ? '已停止' : status === 'interrupted' ? '中断' : '失败')
    message = join(build.failure_repository, build.failure_reason, index < 0 && '阶段未记录', counts)
  }
  return { labels, states, cursor, title, message }
}

export function injectionProcess(task, attempt) {
  const { status, latest_pushed_build: push, verified_count, passed_count, case_count, infra_error_count } = task
  const validating = task.failure_phase === 'validating' || (status === 'generating' && task.result_saved)
  const labels = ['准备源码', validating ? '验收补丁' : '生成补丁', ...buildLabels, '真机核验']
  const taskActive = ['preparing', 'generating'].includes(status)
  if (taskActive || (unsuccessful(status) && !buildPhases.includes(attempt?.status))) {
    const phase = taskActive ? status : task.failure_phase
    const cursor = ['preparing', 'generating'].indexOf(phase === 'validating' ? 'generating' : phase)
    const states = statesBefore(labels, cursor)
    if (cursor >= 0) states[cursor] = taskActive ? 'running' : stopped.includes(status) ? 'stopped' : 'failed'
    const title = taskActive ? '正在' + labels[cursor]
      : (labels[cursor] || '打桩') + (status === 'cancelled' ? '已停止' : status === 'interrupted' ? '中断' : '失败')
    const message = taskActive ? '' : join(task.failure_reason, cursor < 0 && '阶段未记录')
    return { labels, states, cursor, title, message }
  }
  // Verification counts are scoped to a pushed build. Never paint a retry
  // green with counts from its predecessor, including retries of the same ID.
  if (attempt && (buildPhases.includes(attempt.status) || unsuccessful(attempt.status))) {
    const build = buildProcess(attempt)
    return { ...build, labels, states: ['done', 'done', ...build.states, 'idle'], cursor: build.cursor < 0 ? -1 : build.cursor + 2 }
  }
  const undo = currentRollback(task)
  if (undo) {
    const active = buildPhases.includes(undo.status)
    const done = undo.status === 'pushed'
    const states = statesBefore(labels, 4)
    const restore = undo.operation === 'restore'
    labels[4] = restore ? '恢复桩点' : undo.point_ids?.length ? '撤回桩点' : '撤回打桩'
    states[4] = active ? 'running' : done ? 'done' : 'failed'
    const title = active ? undo.status === 'pushing' ? (restore ? '正在推送恢复提交' : '正在推送撤回提交') : '正在重新合成'
      : done ? '本次打桩已撤回' : restore ? '恢复未完成' : '撤回未完成'
    return { labels, states, cursor: 4, title, message: undo.error || (done ? '原构建已归档' : '请查看版本管理') }
  }
  if (attempt?.status === 'pushed' && attempt.build_id !== push?.build_id) {
    const states = statesBefore(labels, 4)
    states[4] = 'unknown'
    return { labels, states, cursor: 3, title: '个人分支已推送', message: '请在详情中查看该构建的核验记录' }
  }
  if (push?.build_id && (!attempt || push.build_id === attempt.build_id)) {
    if (task.point_state?.requires_rebuild || (task.point_state?.revised && !task.point_state.eligible_case_keys?.length)) {
      const states = statesBefore(labels, 4)
      const rebuild = task.point_state.requires_rebuild
      if (rebuild) labels[4] = '重新构建'
      states[4] = rebuild ? 'next' : 'stopped'
      return { labels, states, cursor: 4, title: rebuild ? '待重新构建' : '暂无可核验用例',
        message: rebuild ? '请为当前提交登记新包' : '请先恢复用例依赖的桩点' }
    }
    const issue = infra_error_count > 0 || verified_count > passed_count
    const passed = case_count > 0 && passed_count === case_count && verified_count === case_count
    const states = statesBefore(labels, 4)
    states[4] = issue ? 'issue' : passed ? 'done' : 'next'
    return { labels, states, cursor: 4, title: issue ? '核验需处理' : passed ? '全部通过' : '待核验' }
  }
  const ready = task.includable || (status === 'ready' && task.result_saved && task.generation_complete !== false)
  const states = statesBefore(labels, ready ? 2 : -1)
  if (ready) states[2] = 'next'
  return { labels, states, cursor: ready ? 2 : -1, title: ready ? '待出包' : '' }
}

const stateText = { idle: '等待', running: '进行中', next: '待操作', done: '已完成', failed: '异常', issue: '需处理', stopped: '已中断', unknown: '无记录' }
const glyph = {
  done: 'm4.5 10 3.5 3.5 7.5-7.5', failed: 'm6 6 8 8m0-8-8 8', issue: 'M10 5v6m0 3.4v.1',
  stopped: 'M7 6v8m6-8v8', next: 'M5 10h10m-4-4 4 4-4 4', unknown: 'M6 10h8',
}

// Each mounted track belongs to one task or build. Queue views load only the
// selected task's bounded activity; detail pages reuse their existing poll.
export function processTrack(React, model, options) {
  const { kind, task, url, build } = options
  const key = JSON.stringify([kind, url, task.run_id, task.id, build?.build_id])
  return React.createElement(Track, { ...options, key, React, model })
}

const hasIssue = state => ['failed', 'issue', 'stopped'].includes(state)

function Track({ React, model, kind, task, url, build, transcript, visible = true, monitor = false, env, stale = false }) {
  const h = React.createElement
  // Only the selected active task gets a live glance. History stays on demand.
  const watch = monitor && model.states[model.cursor] === 'running'
  const problem = model.states.findIndex(hasIssue)
  const focus = problem < 0 ? model.cursor : problem
  const [index, select] = React.useState(watch ? focus : null)
  const [expanded, expand] = React.useState(false)
  const dismissed = React.useRef(false)
  const [snapshot, setSnapshot] = React.useState(null)
  const [failed, setFailed] = React.useState(false)
  const [retry, reload] = React.useState(0)
  const opener = React.useRef(null)
  const follow = React.useRef(watch)
  const panel = React.useRef(null)
  const id = React.useId()
  const active = model.states.includes('running') || ['running', 'preflight'].includes(task.status)
  const open = index != null
  const detailed = expanded || hasIssue(model.states[index])
  React.useLayoutEffect(() => {
    if (watch && !open && !dismissed.current) {
      follow.current = true
      select(focus)
    }
  }, [watch, open, focus])
  const close = () => {
    dismissed.current = true
    expand(false)
    select(null)
    opener.current?.focus({ preventScroll: true })
  }
  React.useEffect(() => {
    if (!url || !visible || !open) return
    const controller = new AbortController()
    const { signal } = controller
    let timer
    async function read() {
      let delay = 1000
      try {
        const res = await fetch(url, { signal, cache: 'no-store' })
        if (!res.ok) throw new Error()
        const data = await res.json()
        // Older plugin hosts may still return their standard detail payload.
        const result = data.activity || (data.task && activitySnapshot(kind, data.task, data.transcript))
        if (signal.aborted) return
        if (!Array.isArray(result?.groups) || result.id !== task.id ||
          (kind === 'injection' && result.run_id !== task.run_id) ||
          (kind === 'injection' && (result.build_id || '') !== (build?.build_id || ''))) throw new Error()
        setSnapshot(result)
        setFailed(false)
      } catch {
        if (signal.aborted) return
        setFailed(true)
        delay = 3500
      }
      if (active && !signal.aborted) timer = setTimeout(read, delay)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
    // Read the terminal snapshot once even if a poll is in flight.
  }, [url, visible, open, retry, active, kind, task.id, task.run_id, build?.build_id])

  React.useLayoutEffect(() => {
    if (expanded) panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expanded])

  // Follow a normal transition only when the user opened the running step.
  // Never take a failed operation off screen just because cleanup started.
  React.useLayoutEffect(() => {
    if (!open || !follow.current || model.cursor === index) return
    if (model.states[index] === 'done' && (model.states[model.cursor] === 'running' || hasIssue(model.states[model.cursor]))) {
      select(model.cursor)
    } else follow.current = false
  }, [open, index, model.cursor, model.states])

  const toggle = (event, i) => {
    if (i === index && detailed) { close(); return }
    expand(true)
    opener.current = event.currentTarget
    follow.current = model.states[i] === 'running'
    if (!open) { setSnapshot(null); setFailed(false) }
    select(i)
  }
  const steps = h('ol', { className: 'vd-process', 'aria-label': '执行过程',
    style: { '--vp-count': model.states.length, '--vp-position': model.cursor, '--vp-active': watch ? 1 : 0 } }, model.labels.map((label, i) => {
    const state = model.states[i]
    const current = model.cursor === i
    const available = state !== 'idle' || i === index
    return h('li', { key: i, 'data-state': state, 'aria-current': current ? 'step' : undefined,
      title: label + ' · ' + stateText[state] + (available ? ' · 查看明细' : '') },
      i > 0 ? h('span', { 'aria-hidden': true, className: 'vp-line', 'data-linked': model.states[i - 1] === 'done' }) : null,
      h('button', { className: 'vp-step', type: 'button', disabled: !available,
        'aria-label': label + '，' + stateText[state] + (available ? '，查看执行明细' : ''),
        'aria-expanded': available ? index === i && detailed : undefined, 'aria-controls': index === i ? id : undefined,
        onClick: event => toggle(event, i), onKeyDown: event => { if (open && event.key === 'Escape') close() } },
        h('span', { className: 'vp-dot', 'aria-hidden': true },
          glyph[state] ? h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none',
            stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: glyph[state] })) : null),
        h('span', { className: 'vp-label' }, label)))
  }))
  if (!open) return h(React.Fragment, null, steps)
  const data = url ? snapshot : activitySnapshot(kind, task, transcript, build)
  const state = model.states[index]
  const priority = hasIssue(state)
  const records = (data?.groups[index] || []).filter(row => row.state !== 'running' || state === 'running')
  const rows = priority ? [...records].sort((a, b) => Number(b.state === state) - Number(a.state === state)) : records
  const running = state === 'running'
  const title = model.labels[index] + (detailed ? '明细' : '')
  const offline = failed || stale
  const live = running && visible && !offline
  const seen = new Map()
  const empty = !data ? '正在读取操作记录…' : running ? '等待执行器上报具体操作…'
    : state === 'next' ? '这一步尚未开始' : '这一步没有留下操作记录'
  const summary = offline ? '同步中断' : running ? '实时更新' : stateText[state]
  return h(React.Fragment, null, steps,
    h('section', { className: 'vp-inspect', id, ref: panel, 'aria-label': title,
      onKeyDown: event => { if (event.key === 'Escape') { event.stopPropagation(); close() } } },
      h('header', null, h('b', null, title),
        h('span', { 'data-state': offline ? 'failed' : state, role: 'status' }, summary),
        !detailed && h('button', { className: 'vm-expand', type: 'button', onClick: () => expand(true) }, '展开记录'),
        h('button', { type: 'button', 'aria-label': '关闭执行明细', title: '收起明细', className: 'vp-dismiss', onClick: close },
          h('svg', { width: 16, height: 16, viewBox: '0 0 20 20', 'aria-hidden': true, stroke: 'currentColor',
            strokeWidth: 1.8, strokeLinecap: 'round' }, h('path', { d: 'M5 5l10 10M5 15 15 5' })))),
      failed ? h('div', { className: 'vp-warning', role: 'alert' },
        data ? '读取失败，保留上次记录' : '暂时无法读取执行记录',
        h('button', { type: 'button', onClick: () => reload(n => n + 1) }, '重试')) : null,
      !failed && !rows.length ? h('div', { className: 'vp-wait' },
        !offline && visible && (!data || running) && waitMark(h, !data ? 'working' : 'queued'), empty) : null,
      // The terminal summary and receipt can arrive in either order. Never
      // present an older successful operation as the source of a fresh error.
      (!priority || rows[0]?.state === state) && executionScene(React, kind, rows, visible && !offline, env, index),
      h('ol', { className: 'vp-events', 'aria-label': priority ? '操作记录，异常在前' : '操作记录，最新在前', tabIndex: rows.length ? 0 : undefined, key: index },
        (detailed ? rows : rows.slice(0, 1)).map(item => {
          const { at, context, message, note, subject, error } = item
          const label = { done: '已完成', failed: '失败', issue: '异常', running: '执行中', info: '记录', stopped: '已停止' }[item.state]
          const key = operationKey(item)
          seen.set(key, (seen.get(key) || 0) + 1)
          return h('li', { key: key + seen.get(key), 'data-state': item.state },
            h('time', { dateTime: at || undefined, title: at || undefined },
              at ? new Date(at).toLocaleTimeString('zh-CN', { hour12: false }) : '—'),
            h('div', { className: 'vp-op' },
              h('div', { className: 'vp-caption' }, context && h('span', null, context), message || '操作记录',
                note && h('small', null, note)),
              subject && h('code', null, subject, item.conflict_line ? ' · 合成结果第 ' + item.conflict_line + ' 行' : ''),
              error && h('div', { className: 'vp-reason' }, error)),
            h('span', { className: 'vp-outcome' }, offline && item.state === 'running' ? '上次状态' : label,
              item.state === 'running' && live && at && h(Elapsed, { React, at })))
        }))))
}

export function processDetail(React, model, fallback, options) {
  const h = React.createElement
  const mode = executionMotion(options.task, options.visible !== false && model.states[model.cursor] === 'running', options.stale)
  return h('section', { className: 'vp-detail', 'aria-label': '执行进度' },
    h('div', { role: 'status', 'aria-atomic': true },
      mode && waitMark(h, mode, 'wave'), mode && waitMark(h, mode, 'model'),
      h('strong', null, model.title || fallback),
      model.message ? h('span', null, model.message) : null),
    processTrack(React, model, options))
}

export const processCss = motionCss + `
  .vp-detail {
    margin:14px 0; border:1px solid #dfe8f3; padding:17px 20px 18px; border-radius:14px;
    container:vpDetail / inline-size; background:linear-gradient(to bottom,#f7faff,#fff)
  }
  .vp-detail > div { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 14px; margin:0 0 18px; font-size:14px; color:#526681; overflow-wrap:anywhere }
  .vp-detail strong { color:#152f51; font-size:16px; font-weight:620 }
  .vp-detail:has(li:is([data-state=failed],[data-state=issue])) strong { color:#b53229 }
  ol.vd-process {
    --vp-blue:#2167dc; --vp-done:#12806b; --vp-ring:#e1edff; --vp-light:#c7d5e6;
    list-style:none; grid-column:1/-1; display:flex; padding:0; margin:0; align-self:center;
    width:100%; max-width:900px; justify-self:center; margin-inline:auto; position:relative
  }
  ol.vd-process:before {
    content:""; position:absolute; top:-5px; left:0; width:calc(100% / var(--vp-count)); height:38px;
    background:radial-gradient(circle closest-side,#dceaff 97%,transparent); opacity:var(--vp-active);
    transform:translateX(calc(100% * var(--vp-position))); pointer-events:none
  }
  .vd-process > li {
    display:grid; justify-items:center; align-content:start; flex:1 1 0; position:relative;
    color:#526a88; text-align:center; min-width:0; gap:10px; padding:0; margin:0;
    font-size:clamp(12px,2.35cqw,14px); line-height:1.35; font-weight:500; text-wrap:balance
  }
  .vd-process > li > button.vp-step {
    display:grid; align-content:start; justify-items:center; position:relative; gap:10px; box-sizing:border-box;
    min-width:0; width:100%; min-height:0; height:auto; color:inherit; font:inherit; margin:0; padding:0;
    background:none; border:0; border-radius:6px; box-shadow:none; opacity:1; transform:none; white-space:normal
  }
  .vd-process > li > button.vp-step:enabled { cursor:pointer }
  .vd-process > li > button.vp-step:disabled { cursor:default }
  .vd-process .vp-step .vp-label { position:relative; text-wrap:balance }
  .vd-process .vp-step[aria-expanded=true] .vp-label,
  .vd-process .vp-step:enabled:is(:hover,:focus-visible) .vp-label { text-decoration:underline; text-underline-offset:5px }
  .vd-process :is([aria-current=step] button,button[aria-expanded=true]) .vp-label {
    box-sizing:border-box; padding-inline:11px; max-width:100%
  }
  .vd-process :is([aria-current=step] button,button[aria-expanded=true]) .vp-label:after {
    content:""; position:absolute; right:1px; top:32%; width:4px; height:4px; border:solid currentColor;
    border-width:0 1.5px 1.5px 0; transform:rotate(45deg)
  }
  .vd-process .vp-step[aria-expanded=true] .vp-label:after { top:43%; transform:rotate(225deg) }
  .vd-process .vp-step:focus-visible,.vp-inspect :focus-visible { outline:2px solid #427ee4; outline-offset:3px }
  .vp-inspect {
    grid-column:1/-1; min-width:0; border:1px solid #dbe5ef; border-radius:13px; background:white; overflow:clip;
    font-size:13px; line-height:1.55; color:#243950; text-align:left; container:vpInspect / inline-size;
    box-shadow:0 2px 5px #1c336009; scroll-margin:12px
  }
  .vp-detail > .vp-inspect,.pangea-case-attempt + .vp-inspect { margin-top:18px }
  .vd-workspace .vd-result .vp-inspect { margin-top:-6px }
  .vp-inspect > header { display:flex; align-items:center; gap:10px; padding:9px 12px 9px 16px; margin:0; background:#f6f9fc; border-bottom:1px solid #e7edf4 }
  .vp-inspect > header b { font-size:14px; font-weight:620; color:#193455 }
  .vp-inspect > header span,.vp-inspect .vp-outcome { font-size:12px; white-space:nowrap; color:#64748b }
  .vp-inspect > header button.vp-dismiss { display:grid; place-items:center; margin:0 0 0 auto; min-height:26px; width:26px; height:26px; padding:0; border:none; background:transparent; color:#52657d; box-shadow:none; cursor:pointer }
  .vp-inspect > header button.vp-dismiss:hover { background:#e5ecf5 }
  .vp-inspect .vp-warning,.vp-inspect .vp-wait { padding:14px 16px; overflow-wrap:anywhere; color:#60748b }
  .vp-inspect .vp-warning { color:#ab352f }
  .vp-inspect .vp-warning button { margin-left:12px }
  .vp-inspect .vp-events { display:block; list-style:none; margin:0; padding:0; overflow:auto; max-height:min(32vh,280px); scrollbar-width:thin; overscroll-behavior:contain }
  .vp-inspect .vp-events > li { display:grid; margin:0; padding:13px 16px; align-items:baseline; grid-template-columns:auto minmax(0,1fr) auto; gap:6px 16px; border-top:1px solid #eaf0f6 }
  .vp-inspect .vp-events > li:first-child { border:none }
  .vp-inspect [data-state=running] .vp-outcome,.vp-inspect > header [data-state=running] { color:#195fc4 }
  .vp-inspect [data-state=done] .vp-outcome { color:#0c765e }
  .vp-inspect .vp-events > li[data-state=running] { box-shadow:inset 3px 0 #307ced; background:#f5f9ff }
  .vp-inspect .vp-events > li:is([data-state=failed],[data-state=issue]) { box-shadow:inset 3px 0 #d94036; background:#fff6f4 }
  .vp-inspect .vp-reason,.vp-inspect :is([data-state=failed],[data-state=issue]) .vp-outcome,
  .vp-inspect > header :is([data-state=failed],[data-state=issue]) { color:#b32c23 }
  .vp-inspect time,.vp-inspect .vp-caption small { font-size:12px; color:#61748a; font-variant-numeric:tabular-nums }
  .vp-inspect time { white-space:nowrap }
  .vp-inspect .vp-op { display:grid; gap:4px; overflow-wrap:anywhere; min-width:0 }
  .vp-inspect .vp-op code { display:block; margin:0; padding:0; background:none; border:0; line-height:1.5; color:#152f51; font:500 13px/1.55 ui-monospace,SFMono-Regular,Consolas,monospace; white-space:pre-wrap; overflow-wrap:anywhere }
  .vp-inspect .vp-caption { display:flex; gap:3px 10px; align-items:baseline; flex-wrap:wrap; font-weight:520 }
  .vp-inspect .vp-caption span { color:#526784; font-size:12px }
  .vp-inspect .vp-caption small { font-weight:400 }
  @container vpInspect (max-width:480px) {
    .vp-inspect .vp-events > li { grid-template-columns:1fr auto; padding:10px 12px; gap:4px 10px }
    .vp-inspect .vp-op { grid-area:2/1/3/-1 }
    .vp-inspect .vp-outcome { grid-area:1/2 }
  }
  @container (max-width:430px) {
    .vd-process .vp-step .vp-label:after { display:none }
  }
  .vd-process .vp-line {
    position:absolute; top:13px; right:calc(50% + 21px); width:calc(100% - 42px);
    height:2px; border-radius:2px; background:#dae3ee; overflow:hidden
  }
  .vd-process .vp-line:after { content:""; display:block; height:100%; background:#63b6a5; transform:scaleX(0); transform-origin:left }
  .vd-process [data-linked=true]:after { transform:scaleX(1) }
  .vd-process .vp-dot {
    position:relative; display:grid; place-items:center; width:28px; height:28px; border-radius:50%; box-sizing:border-box;
    background:#fff; border:1.5px solid var(--vp-light); color:#7789a1
  }
  .vd-process [data-state=idle] .vp-dot:after,.vd-process [data-state=running] .vp-dot:after {
    content:""; display:block; width:6px; height:6px; background:var(--vp-light); border-radius:50%
  }
  .vd-process [data-state=done] { color:#395b62 }
  .vd-process [data-state=done] .vp-dot { background:#e0f4ef; color:var(--vp-done); border-color:#bee7de }
  .vd-process [aria-current=step],.vd-process :is(li[data-state=failed],li[data-state=issue]) { font-weight:650 }
  .vd-process [data-state=done][aria-current=step] { color:var(--vp-done) }
  .vd-process [data-state=done][aria-current=step] .vp-dot { background:var(--vp-done); color:white; border-color:transparent }
  .vd-process :is(li[data-state=running],li[data-state=next]) { color:#155bc6 }
  .vd-process :is(li[data-state=running],li[data-state=next]) .vp-dot {
    background:var(--vp-blue); border-color:var(--vp-blue); color:white; box-shadow:0 0 0 3px var(--vp-ring)
  }
  .vd-process [data-state=next] .vp-dot { background:white; color:var(--vp-blue) }
  .vd-process [data-state=running] .vp-dot:after { background:#fff; width:10px; height:10px }
  .vd-process :is(li[data-state=failed],li[data-state=issue]) { color:#b02a21 }
  .vd-process :is(li[data-state=failed],li[data-state=issue]) .vp-dot {
    color:white; background:#cf4035; border-color:transparent; box-shadow:0 0 0 5px #ffe6e2
  }
  .vd-process [data-state=stopped] .vp-dot { background:#52647d; color:white; border-color:transparent }
  @media (prefers-reduced-motion:no-preference) {
    .vd-process .vp-line:after { transition:transform .28s ease-out }
    .vd-process .vp-dot { transition:background-color .16s,box-shadow .16s,border-color .16s }
    ol.vd-process:before { transition:transform .28s cubic-bezier(.2,.8,.2,1), opacity .1s }
  }
`
