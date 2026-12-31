import { waitMark } from './verification-motion.js'
import { deskIcon, styleOnce } from './verification-workspace-ui.js'
import { VerificationOutput } from './verification-output.js'

const list = value => Array.isArray(value) ? value : []
const text = value => typeof value === 'string' ? value.trim() : ''
const lines = value => Array.isArray(value) ? value.map(text).filter(Boolean) : [text(value)].filter(Boolean)
const join = (...items) => items.filter(Boolean).join(' · ')
const number = n => String(n).padStart(2, '0')
const targetKey = row => row?.execution_target_key || row?.case_key || row?.target_key
const live = task => ['preflight', 'running'].includes(task.status)
const stepOf = row => row?.step ?? row?.step_index
const time = value => {
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour12: false }) : ''
}
const choice = target => join(target.display_id, target.title || target.original_key || target.target_key,
  Number.isInteger(target.variant_index) && '变体 ' + (target.variant_index + 1))

// Only a validated case result can attest to a step. A pending operation, a
// successful shell exit and a worker's plan are three different observations.
function stateOf({ events, receipts, result, current, spec }, task, outcome) {
  const update = events.at(-1)
  if (result && outcome === 'met') return ['已完成', 'ok']
  if (update?.kind === 'blocked') return ['受阻', 'bad']
  if (live(task) && receipts.some(row => row.state === 'running')) return ['待回执', 'live']
  if (result) return ['已记录', 'info']
  if (live(task) && update?.kind === 'retry') return ['调整方案', 'live']
  if (receipts.at(-1)?.state === 'failed') return ['命令异常', 'bad']
  if (update?.kind === 'evidence' && lines(update.command_ids).some(id => receipts.some(row => row.command_id === id))) {
    return ['有证据记录', 'info']
  }
  if (current && live(task)) return ['当前步骤', 'live']
  if (receipts.length) return ['有回执', 'info']
  if (spec?.gap) return ['缺依据', 'warn']
  if (outcome === 'not_run' || (!live(task) && task.diagnostic?.position === '首条业务请求前')) return ['未执行', 'idle']
  return live(task) ? ['待执行', 'idle'] : ['未确认', 'idle']
}

// Match the exact execution key, including variants. A shared topology, title
// or coincident timestamp never implies that another target owns a receipt.
export function workPlanView(task, rows, pinnedKey, selectedKeys) {
  const all = list(task.work_targets).length ? task.work_targets : list(task.targets)
  const keys = selectedKeys && new Set(selectedKeys)
  const targets = all.filter(t => t?.target_key && (!keys || keys.has(t.target_key) || keys.has(t.original_key)))
  const actions = list(rows).filter(r => (r?.command_id || r?.stream_id) &&
    (!r.session_id || r.session_id === task.id) && (r.stage == null || r.stage === 2) &&
    (!r.phase || r.phase === 'worker' || (r.phase === 'running' && r.stream_id)))
  const progress = task.progress
  const last = !live(task) && task.diagnostic
  const currentKey = last?.last_case_key || targetKey(progress) || actions.findLast(r => r.case_key)?.case_key ||
    list(task.work_plan).at(-1)?.case_key
  const target = targets.find(t => t.target_key === pinnedKey) || targets.find(t => t.target_key === currentKey) || targets[0]
  if (!target) return null
  const key = target.target_key
  const matches = row => targetKey(row) === key && (row.variant_index == null || row.variant_index === target.variant_index)
  const events = list(task.work_plan).filter(matches)
  const plan = events.findLast(e => e.kind === 'plan')
  const result = list(task.case_results).find(matches)
  const business = list(plan?.business)
  const summary = task.study_summary || {}
  const shared = list(summary.sources).filter(s => !targetKey(s) || matches(s))
  const sources = shared.length ? shared : list(task.skill_context).filter(matches).flatMap(r => list(r.sources))
  const items = new Map()
  // A case without a submitted plan still has its original requirements.
  const add = (index, original) => {
    if (!Number.isSafeInteger(index) || index < 1) return
    if (!items.has(index)) items.set(index, { index, original, events: [], revisions: [], receipts: [] })
    return items.get(index)
  }
  list(target.steps).forEach((step, i) => add(i + 1, step))
  for (const e of events) {
    for (const spec of list(e.steps)) {
      const item = add(stepOf(spec))
      if (item) {
        item.spec = spec
        item.revisions.push({ spec, event: e })
      }
    }
    if (e.kind !== 'plan') add(stepOf(e))?.events.push(e)
  }
  const cited = new Map()
  for (const observation of list(result?.steps)) {
    const item = add(observation.step_index)
    if (!item) continue
    item.result = observation
    for (const id of new Set(lines(observation.evidence_command_ids))) {
      if (!cited.has(id)) cited.set(id, [])
      cited.get(id).push(item)
    }
  }
  // Historic rows can lack step metadata. Only final result references are
  // usable then; agent-proposed IDs alone never grant access to a receipt.
  for (const row of actions) {
    if (targetKey(row) && !matches(row)) continue
    const linked = matches(row) && add(stepOf(row))
    if (linked) linked.receipts.push(row)
    for (const item of cited.get(row.command_id) || []) {
      if (item !== linked) item.receipts.push(row)
    }
  }
  const steps = [...items.values()].sort((a, b) => a.index - b.index)
  for (const item of steps) {
    const { spec, original, index } = item
    item.action = text(original) || text(original?.action)
    item.title = text(spec?.title) || item.action || '第 ' + index + ' 步'
    item.current = live(task) && (key === targetKey(progress) || (!targetKey(progress) && all.length === 1)) &&
      progress?.step_index === index
    item.retries = item.events.filter(e => e.kind === 'retry').length
    const [status, tone] = stateOf(item, task, result?.business_outcome)
    Object.assign(item, { status, tone })
  }
  const focus = steps.find(i => i.current) || steps.find(i => i.receipts.some(r => r.state === 'running')) ||
    steps.find(i => i.tone === 'bad') || (key === last?.last_case_key && items.get(last.last_step)) ||
    items.get(stepOf(events.at(-1))) || steps.findLast(i => i.receipts.length) || steps[0]
  return { key, targets, target, currentKey, plan, summary, sources, business, result, steps, focus,
    changes: events.filter(e => e.kind === 'retry').length, signals: events.filter(e => e.kind !== 'plan' && !stepOf(e)) }
}

function chip(h, value, tone = 'info') {
  return h('span', { className: 'vwp-chip', 'data-vwp-tone': tone }, value)
}

function fields(h, label, value, code = false) {
  const values = lines(value)
  if (!values.length) return null
  return h('div', { className: 'vwp-field' },
    h('span', null, label), code ? h('pre', null, values.join('\n')) :
      h('div', null, values.map((v, i) => h('div', { key: i }, v))))
}

function pathDiagram(h, model) {
  if (!model.business.length) return h('div', { className: 'vwp-muted' },
    join(text(model.target.domain) && '用例领域 · ' + model.target.domain, '尚未收到本用例的业务路径'))
  return h('div', { className: 'vwp-paths', 'aria-label': '计划业务路径' },
    h('div', { className: 'vwp-muted' }, '计划业务路径'),
    model.business.map((b, k) => h('div', { className: 'vwp-path', key: k },
      h('span', { className: 'vwp-business' }, deskIcon(h, 'topology'), h('b', null, b.name), b.mode),
      lines(b.objects).map((v, i) => h('span', { className: 'vwp-node', key: i },
        deskIcon(h, 'arrow', 16), h('span', null, v))))))
}

function sourceList(h, model) {
  return h('div', { className: 'vwp-sources' },
    model.sources.length ? model.sources.map((source, i) => h('details', { key: i },
      h('summary', null, join(text(source.name) || text(source.kind), text(source.location)) || '资料 ' + (i + 1)),
      fields(h, '资料位置', join(text(source.location), source.line && '第 ' + source.line + ' 行')),
      source.excerpt ? fields(h, '已保存片段', source.excerpt, true) : h('span', { className: 'vwp-muted' }, '未保存资料片段'),
      fields(h, 'SHA-256', source.sha256))) : h('span', { className: 'vwp-muted' }, '未记录材料原文'))
}

function showPlan(h, item, spec) {
  return h('div', { className: 'vwp-plan-spec' },
    fields(h, '计划命令', spec?.commands, true),
    fields(h, '执行位置', spec?.target),
    fields(h, '参数依据', spec?.parameters),
    fields(h, '判定条件', spec?.criteria || item.original?.expected),
    fields(h, 'Agent 引用来源', spec?.sources),
    fields(h, 'Agent 引用片段', spec?.excerpt, true),
    spec?.gap && h('div', { className: 'vwp-warning' }, '待补依据 · ', spec.gap))
}

const eventTitle = { retry: '替代方案', evidence: '证据记录', blocked: '阻断原因' }
function signal(h, event, i) {
  return h('div', { className: 'vwp-signal', key: i, 'data-kind': event.kind },
    h('strong', null, join(time(event.at), eventTitle[event.kind] || '执行记录')),
    h('div', null, event.reason || event.summary),
    lines(event.command_ids).length > 0 && h('small', null, '引用 · ', event.command_ids.join('、')))
}

function StepReceipts({ React, task, item, scope, active, onReceipt }) {
  const h = React.createElement
  const [inspect, setInspect] = React.useState('')
  const [limit, setLimit] = React.useState(12)
  const latest = item.receipts.slice(-limit).reverse()
  const rows = latest.map(row => {
    const id = row.command_id || row.stream_id
    const failed = row.state === 'failed'
    const entry = join(time(row.at), row.command_id, row.context, row.message || row.subject, row.note)
    const expanded = inspect === id
    return h('div', { key: id, className: 'vwp-receipt' },
      h('div', { className: 'vwp-head' },
        h('button', { type: 'button', className: 'vwp-read', 'aria-expanded': expanded,
          onClick: () => setInspect(expanded ? '' : id) },
          deskIcon(h, 'next', 15), entry || '查看记录',
          row.state === 'running' && chip(h, '待回执', 'live'), failed && chip(h, '异常', 'bad')),
        onReceipt && row.command_id && row.state !== 'running' &&
          h('button', { type: 'button', onClick: () => onReceipt(row.command_id) }, '定位命令')),
      failed && row.error && h('span', { className: 'vwp-error' }, row.error),
      expanded && h('div', { className: 'vwp-terminal' },
        h(VerificationOutput, { React, row, task, scope, active })))
  })
  return h('div', { className: 'vwp-receipts' },
    h('div', { className: 'vwp-title' }, '命令与回显', chip(h, item.receipts.length + ' 条')),
    rows, item.receipts.length > limit &&
      h('button', { type: 'button', onClick: () => setLimit(n => n + 12) }, '加载更早记录'))
}

function StepDetail(props) {
  const { React, item } = props
  const h = React.createElement
  const { spec } = item
  return h('div', { className: 'vwp-detail', 'aria-label': '步骤详情' },
    h('div', { className: 'vwp-title' }, number(item.index), '　', item.title, chip(h, item.status, item.tone)),
    item.action && item.action !== item.title && fields(h, '原始步骤', item.action),
    spec?.criteria && fields(h, '原始预期', item.original?.expected),
    item.events.map((e, i) => signal(h, e, i)),
    item.result && fields(h, '实测记录', item.result.observation),
    item.receipts.length > 0 && h(StepReceipts, props),
    item.revisions.length > 1 && h('details', null, h('summary', null, '查看此前计划 · ', item.revisions.length - 1, ' 版'),
      item.revisions.slice(0, -1).map(({ spec, event }, i) => h('div', { className: 'vwp-prior', key: i },
        h('strong', null, join('第 ' + (i + 1) + ' 版', time(event.at), spec.title)), showPlan(h, item, spec)))),
    !lines(spec?.commands).length && !spec?.gap && h('div', { className: 'vwp-muted' }, '本步未提供计划命令'),
    showPlan(h, item, spec))
}

function PlanBrowser(props) {
  const { React, model } = props
  const h = React.createElement
  const [pinned, pin] = React.useState(null)
  const chosen = model.steps.find(i => i.index === pinned) || model.focus
  const listRef = React.useRef(null)
  React.useLayoutEffect(() => {
    const list = listRef.current
    const node = list?.querySelector('[aria-pressed=true]')
    if (!node || pinned != null) return
    const space = list.getBoundingClientRect()
    const box = node.getBoundingClientRect()
    if (box.top < space.top) list.scrollTop += box.top - space.top
    else if (box.bottom > space.bottom) list.scrollTop += box.bottom - space.bottom
  }, [chosen?.index, pinned])
  if (!chosen) return h('div', { className: 'vwp-muted' }, '本用例暂无步骤记录')
  return h('div', { className: 'vwp-grid' },
    h('div', { className: 'vwp-todos' },
      h('div', { className: 'vwp-head' }, h('strong', null, model.plan ? '执行计划 · TODO' : '原用例步骤'),
        pinned != null && h('button', { type: 'button', onClick: () => pin(null) }, '跟随当前')),
      h('div', { className: 'vwp-list', ref: listRef }, model.steps.map(item =>
        h('button', { key: item.index, type: 'button', 'aria-pressed': chosen.index === item.index,
          'data-vwp-tone': item.tone, onClick: () => pin(item.index) },
          h('span', { className: 'vwp-num' }, number(item.index)),
          h('span', null, item.title, item.retries > 0 && h('small', null, '替代方案 × ' + item.retries),
            item.spec?.commands?.[0] && h('code', { title: item.spec.commands.join('\n') }, item.spec.commands[0])),
          h('span', { className: 'vwp-status' }, item.status))))),
    h(StepDetail, { ...props, item: chosen, key: chosen.index }))
}

// Keep the learning result visible independently of transient worker events.
// Actual command output is fetched only after the user opens a scoped row.
export function VerificationWorkPlan({ React, task, trace, rows, onReceipt, scope, active = true, selectedKeys, stale = false }) {
  const h = React.createElement
  const [pinned, setPinned] = React.useState('')
  const [opened, setOpened] = React.useState('')
  if (task?.mode !== 'case') return null
  const model = workPlanView(task, rows || trace?.logs, pinned, selectedKeys)
  if (!model) return null
  const { key, targets, business, plan, focus, summary, steps, changes } = model
  const activeCase = targets.some(t => t.target_key === model.currentKey)
  const learning = !stale && !trace?.stale && trace?.running !== false && live(task) && !task.cancelling &&
    (summary.status === 'learning' || task.progress?.stage === 'learning')
  const guides = model.sources.map(s => text(s.title)).filter(Boolean)
  const learned = text(plan?.summary) || (guides.length && '已绑定团队指南 · ' + guides.join('、')) ||
    model.sources.map(s => text(s.description)).find(Boolean) || text(summary.summary)
  const status = learned || (learning ? '正在核对用例与操作资料' : live(task) ? '尚未收到学习总结' : '未记录学习总结')
  const domain = text(model.target.domain)
  const label = join(business.length ? business.map(b => text(b.name)).join('、') : domain && '用例领域 · ' + domain,
    plan && '计划 v' + (changes + 1))
  const controls = (tab, icon, title) => h('button', { type: 'button', 'aria-expanded': opened === tab,
    onClick: () => setOpened(opened === tab ? '' : tab) }, deskIcon(h, icon, 15), title)
  const current = focus && join('第 ' + focus.index + ' / ' + steps.length + ' 步', focus.title, focus.status)
  const preview = live(task) && !opened && lines(focus?.spec?.commands)[0]
  const outcome = { met: '满足预期', not_met: '不满足预期', not_run: '未执行', inconclusive: '未决' }[model.result?.business_outcome]
  return h('section', { className: 'vwp-root', 'aria-label': '学习总结与执行计划', 'data-testid': 'verification-work-plan' },
    styleOnce(h, 'pangea-style-verification-work-plan', workPlanStyle),
    h('div', { className: 'vwp-head' },
      h('div', { className: 'vwp-title' }, deskIcon(h, 'book', 17), plan ? '学习总结' : learned || !live(task) ? '学习记录' : '学习进度', label && chip(h, label, 'live'),
        outcome && chip(h, outcome, model.result.business_outcome === 'met' ? 'ok' : 'warn')),
      targets.length > 1 && h('div', { className: 'vwp-picker' },
        h('select', { 'aria-label': '选择计划用例', value: key, onChange: e => setPinned(e.target.value) },
          targets.map((target, i) => h('option', { key: target.target_key, value: target.target_key }, i + 1 + '. ' + choice(target)))),
        pinned && activeCase && h('button', { type: 'button', onClick: () => setPinned('') }, '跟随用例')),
      h('div', { className: 'vwp-controls' },
        controls('study', 'book', '学习依据'), controls('plan', 'list', (plan ? '执行计划' : '原用例步骤') + ' · ' + steps.length + ' 项'))),
    h('div',{className:'vwp-brief'},
      h('div', { className: 'vwp-summary', title: status }, active && learning && !learned && waitMark(h, 'thinking'), status),
      current && h('div', { className: 'vwp-focus', title: current, 'data-vwp-tone': focus.tone }, current)),
    preview && h('div', { className: 'vwp-preview' },
      h('span', null, '本步计划命令'), h('code', { title: preview }, preview)),
    model.signals.map((e, i) => signal(h, e, i)),
    opened && h('div', { className: 'vwp-open', key: JSON.stringify([task.id, task.run_id, key]) },
      pathDiagram(h, model),
      opened === 'study' && h('div', { className: 'vwp-study' },
        fields(h, '原用例', choice(model.target)),
        fields(h, '核验目标', model.target.verification_goal),
        fields(h, '原用例预期', model.target.expected_results),
        fields(h, '执行约束', model.target.constraints),
        fields(h, '缺少的条件', model.target.missing_execution_conditions),
        fields(h, '本条学习总结', plan?.summary || model.sources.map(s => text(s.description)).filter(Boolean)),
        text(summary.summary) !== text(plan?.summary) && fields(h, targets.length > 1 ? '本批次学习' : '学习记录',
          join(time(summary.finished_at), summary.summary)),
        h('details', null, h('summary', null, '已关联资料 · ', model.sources.length, ' 份'), sourceList(h, model))),
      h(PlanBrowser, { React, model, task, scope, active, onReceipt })))
}

const workPlanStyle = `
.vwp-root {
  --wp-ink:#1b3453; --wp-sub:#50657d; --wp-line:#dce6ef; --wp-blue:#165ecc;
  color:var(--wp-ink); padding:12px 14px; margin:10px 0; min-width:0; border-radius:12px;
  border:1px solid var(--wp-line); background:white; font:13px/1.55 "Segoe UI","Microsoft YaHei",sans-serif;
  container:vwp / inline-size; overflow-wrap:anywhere
}
.vwp-root :is(.vwp-head,.vwp-controls,.vwp-picker,.vwp-title,.vwp-business,.vwp-path,.vwp-node) { display:flex; align-items:center; flex-wrap:wrap; gap:7px }
.vwp-root .vwp-head { justify-content:space-between }
.vwp-root .vwp-brief { display:flex; gap:0 16px; flex-wrap:wrap; align-items:baseline }
.vs-live .vwp-root { padding:8px 13px; margin:8px 0 5px }
.ed-shell .ed-main .vwp-title .vwp-chip { padding:2px 7px; border-radius:6px; line-height:1.4; font-weight:550; font-size:12px; color:#325b8a; background:#edf5ff }
.ed-shell .ed-main .vwp-title .vwp-chip[data-vwp-tone=ok] { color:#08735e; background:#e3f8f0 }
.ed-shell .ed-main .vwp-title .vwp-chip[data-vwp-tone=warn] { color:#965715; background:#fff1de }
.vwp-root .vwp-title { font-size:14px; font-weight:600 }
.vwp-root .vwp-title>.vd-icon,.vwp-root .vwp-node>.vd-icon { color:var(--wp-blue) }
.vwp-root .vwp-picker { flex:1; min-width:min(150px,100%); justify-content:flex-end }
.vwp-root .vwp-picker select { font:inherit; color:inherit; padding:4px; border-radius:6px; flex:1; min-width:0; max-width:min(320px,100%); background:white; border:1px solid var(--wp-line) }
.vwp-root .vwp-chip { color:var(--wp-sub); font-size:12px; font-weight:500; background:#f0f4f9; padding:1px 7px; border-radius:6px }
.vwp-root [data-vwp-tone=live] { color:var(--wp-blue) }
.vwp-root .vwp-chip[data-vwp-tone=live] { background:#ebf3ff }
.vwp-root [data-vwp-tone=ok] { color:#087355 }
.vwp-root [data-vwp-tone=warn] { color:#905206 }
.vwp-root [data-vwp-tone=bad],.vwp-root .vwp-error { color:#a6363c }
.vwp-root .vwp-preview { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px; align-items:baseline; color:var(--wp-sub); margin-top:6px; font-size:12px }
.vwp-root .vwp-preview code { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font:12px/1.6 Consolas,monospace }
.vwp-root :is(.vwp-summary,.vwp-focus) { margin-top:5px; overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical }
.vwp-root .vwp-focus { font-size:12px; -webkit-line-clamp:1 }
.vwp-root .vwp-muted { color:var(--wp-sub); font-size:12px; padding:6px 0 }
.vwp-root :is(.vwp-head,.vwp-receipts,.vwp-list) button {
  display:inline-flex; flex-wrap:wrap; align-items:center; gap:5px; padding:4px 8px; min-width:0; max-width:100%;
  font:inherit; line-height:1.5; color:var(--wp-blue); text-align:left; white-space:normal; overflow-wrap:anywhere;
  border-radius:7px; border:1px solid transparent; background:none; cursor:pointer
}
.vwp-root .vwp-controls button { background:#f7faff; border-color:#cddcec }
.vwp-root :is(.vwp-head,.vwp-receipts,.vwp-list) button:is(:hover,[aria-expanded=true],[aria-pressed=true]) { color:#144fac; background:#edf5ff; border-color:#bcd6fc }
.vwp-root .vwp-open { margin-top:10px; padding-top:10px; border-top:1px solid var(--wp-line) }
.vwp-root .vwp-path { margin:0 0 8px }
.vwp-root .vwp-business { color:var(--wp-blue); background:#edf4ff; padding:5px 9px; border-radius:7px }
.vwp-root .vwp-node { flex-wrap:nowrap; min-width:0; color:var(--wp-sub) }
.vwp-root .vwp-node>span { background:#f4f7fa; padding:4px 8px; border-radius:7px }
.vwp-root .vwp-study { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:18px;
  max-height:235px; overflow:auto; margin-bottom:10px; padding:8px 12px; background:#f7faff; border-radius:8px }
.vwp-root .vwp-study>details { grid-column:1/-1 }
.vwp-root .vwp-study>.vwp-field { margin:3px 0 }
.vwp-root .vwp-grid { display:grid; grid-template-columns:minmax(186px,32%) minmax(0,1fr); gap:13px; align-items:start }
.vwp-root .vwp-todos { min-width:0 }
.vwp-root .vwp-todos .vwp-head { min-height:31px; padding:0 7px }
.vwp-root .vwp-list,.vwp-root .vwp-detail { max-height:min(430px,56vh); overflow:auto; scrollbar-width:thin; overscroll-behavior:contain }
.vwp-root .vwp-list button {
  width:100%; display:grid; grid-template-columns:21px minmax(0,1fr) auto; gap:7px;
  padding:8px 6px; color:var(--wp-ink); margin:2px 0; justify-content:start
}
.vwp-root .vwp-list .vwp-status { color:var(--wp-sub); font-size:12px }
.vwp-root .vwp-list [data-vwp-tone=bad] .vwp-status { color:#ae3036 }
.vwp-root .vwp-list [data-vwp-tone=live] .vwp-status { color:var(--wp-blue) }
.vwp-root .vwp-list [data-vwp-tone=ok] .vwp-status { color:#087355 }
.vwp-root .vwp-list small { display:block; color:var(--wp-blue); font-size:12px }
.vwp-root .vwp-list code { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font:12px/1.6 Consolas,monospace; color:var(--wp-sub) }
.vwp-root .vwp-num { font:12px/21px Consolas,monospace; text-align:center; background:#eef2f8; border-radius:6px }
.vwp-root .vwp-list [aria-pressed=true] .vwp-num { color:white; background:#2765cc }
.vwp-root .vwp-detail { min-width:0; padding:10px 14px; border:1px solid var(--wp-line); border-radius:10px; user-select:text }
.vwp-root .vwp-field { min-width:0; margin:8px 0 }
.vwp-root .vwp-field>span { color:var(--wp-sub); font-size:12px; display:block; margin-bottom:3px }
.vwp-root .vwp-field>div { white-space:pre-wrap }
.vwp-root .vwp-field pre,.vwp-root .vwp-terminal :is(pre,code) {
  margin:4px 0; background:#f2f7ff; color:#27496d; font:13px/1.6 Consolas,monospace;
  padding:9px 12px; border-radius:7px; white-space:pre-wrap; overflow-wrap:anywhere; max-height:210px; overflow:auto; user-select:text
}
.vwp-root .vwp-prior,.vwp-root .vwp-sources { padding:5px 10px; border-left:2px solid var(--wp-line) }
.vwp-root :is(.vwp-study,.vwp-detail) summary { cursor:pointer; color:var(--wp-blue); font-size:13px; margin:4px 0 }
.vwp-root .vwp-signal,.vwp-root .vwp-warning { margin:7px 0; padding:8px 10px; background:#edf4ff; border-radius:7px; white-space:pre-wrap }
.vwp-root .vwp-warning,.vwp-root .vwp-signal[data-kind=blocked] { color:#8a4803; background:#fff6e1 }
.vwp-root .vwp-signal small { font-size:12px }
.vwp-root .vwp-receipts { margin:9px 0 }
.vwp-root .vwp-receipts>.vwp-title { font-size:13px }
.vwp-root .vwp-receipt { margin-top:4px }
.vwp-root .vwp-receipt .vwp-read { flex:1 1 165px; justify-content:flex-start; font-size:12px; padding:5px; background:#f2f6fc }
.vwp-root .vwp-read[aria-expanded=true] svg { transform:rotate(90deg) }
.vwp-root .vwp-terminal { background:#f2f7ff; color:#375478; border-radius:8px; padding:9px 10px; margin-top:5px }
.vwp-root .vwp-terminal .vo-tools { display:flex; gap:6px; align-items:center; flex-wrap:wrap }
.vwp-root .vwp-terminal .vo-tools button { color:#0961c9; font-size:12px; padding:1px 5px }
.vwp-root .vwp-terminal .vo-tools>span:first-child { margin-right:auto }
.vwp-root .vwp-terminal .vo-field pre { padding:2px 0 }
.vwp-root .vwp-terminal .vo-field pre[data-folded=true] { max-height:4.8em; overflow:hidden }
.vwp-root .vwp-terminal [data-field=stderr] pre { color:#ac3d2e }
@container vwp (max-width:600px) {
 .vwp-root .vwp-grid,.vwp-root .vwp-study { grid-template-columns:minmax(0,1fr); gap:7px }
 .vwp-root .vwp-list { max-height:145px }
 .vwp-root .vwp-detail { padding:9px }
 .vwp-root .vwp-picker { flex-basis:100%; justify-content:flex-start }
 .vwp-root .vwp-controls button { padding:5px 7px }
}
`
