import { deskIcon } from './verification-workspace-ui.js'
import { Elapsed, waitMark, executionMotion } from './verification-motion.js'
import { VerificationWorkPlan } from './verification-work-plan.js'
import { VerificationOutput, outputStyle } from './verification-output.js'
import { CATEGORY_LABELS, classifyOperation } from './verification-operations.js'

// A saved pair identifies management endpoints. Only topology data can tell
// us the physical route, NICs, speed or link state.
export function caseEndpoints(h, env) {
  const ends = ['host', 'array'].filter(role => env?.[role] || env?.[role + '_ip'])
  if (!ends.length) return null
  return h('div', { className: 'cv-endpoints', 'aria-label': '核验设备' },
    ends.map(role => h('div', { key: role },
      deskIcon(h, role === 'host' ? 'host' : 'server', 21),
      h('div', null, role === 'host' ? '主机' : '阵列',
        h('div', { className: 'cv-address' }, env[role + '_ip'] || env[role]?.ip || '未记录管理地址')))))
}

// Keep drafts mounted across switches. Expensive viewers are passed as
// factories and only mounted while visible.
export function caseDisclosures(h, id, section, select, items) {
  const entries = items.filter(Boolean)
  if (!entries.length) return null
  return h('div', { className: 'cv-tools' },
    h('div', { className: 'cv-actions' }, entries.map(([key, title, icon]) =>
      h('button', { key, type: 'button', 'aria-controls': id + key, 'aria-expanded': section === key,
        onClick: () => select(section === key ? '' : key) },
      deskIcon(h, icon, 16), title, deskIcon(h, 'next', 14)))),
    entries.map(([key, title, , content]) => h('div', {
      key, id: id + key, role: 'region', 'aria-label': title, className: 'cv-fold', hidden: section !== key,
    }, typeof content === 'function' ? section === key && content() : content)))
}

export function caseProgress(React, task, model, message, stale = false) {
  const h = React.createElement
  const progress = task.progress
  const batch = progress?.target_count > 1 && progress.target_index > 0 && progress.target_index <= progress.target_count
    ? '用例 ' + progress.target_index + '/' + progress.target_count : ''
  const mode = executionMotion(task, true, stale)
  return h('div', { className: 'cv-progress' },
    mode && waitMark(h, mode, 'wave'),
    h('div', { className: 'cv-row' },
      h('span', { role: 'status' }, [batch, message || model.title || '等待进度回传'].filter(Boolean).join(' · ')),
      task.created_at && h(Elapsed, { React, at: task.created_at })),
    model.step && h('progress', { 'aria-label': '当前用例步骤', value: model.step[0], max: model.step[1] }))
}

const join = (...values) => values.filter(Boolean).join(' · ')
const at = instant => Number.isFinite(Date.parse(instant)) ? new Date(instant).toLocaleTimeString('zh-CN', { hour12: false }) : ''
const stamp = (task, offset) => Number.isFinite(offset) && Date.parse(task.created_at) > 0
  ? new Date(Date.parse(task.created_at) + offset).toISOString() : ''
const stageLabel = { preflight: '预检', worker: '业务', cleanup: '清理', post_check: '复查' }
const roles = { host: '主机', array: '阵列' }
const clockLabels = { preflight_done:'预检结束', learning_start:'开始学习', learning_end:'学习会话结束',
  worker_start:'启动执行器', session_ready:'会话就绪', prompt_sent:'请求已发出', first_event:'收到首次响应',
  first_tool:'首次调用工具', first_request:'首条业务请求', first_receipt:'首条业务回执',
  last_event:'最后一次执行器响应', worker_end:'执行器结束', cleanup_end:'清理结束', finished:'核验结束' }

function CaseReport({ React, task, scope, jump }) {
  const h = React.createElement
  const [message, setMessage] = React.useState('')
  const diag = task.diagnostic
  if (!diag) return null
  const offsets = Object.entries(diag.offsets_ms || {}).filter(([name, ms]) => clockLabels[name] && Number.isFinite(ms))
    .sort((a,b) => a[1]-b[1])
  async function download() {
    setMessage('正在读取…')
    try {
      const q = new URLSearchParams({ view: 'case-report', verify_id: task.id })
      const response = await fetch('/api/pangea-companion/live-verification?' + scope + q, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const { report } = await response.json()
      if (report?.verify_id !== task.id || (report.run_id || '') !== (task.run_id || '')) throw new Error()
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'verification-report-' + task.id + '.json'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
      setMessage('')
    } catch { setMessage('报告读取失败，请重试') }
  }
  const id = diag.last_error_id || diag.last_command_id
  return h('section', { className: 'cv-diag', 'aria-label': '核验过程报告' },
    h('div', { className: 'cv-row' },
      h('strong', null, diag.position),
      h('button', { type: 'button', className:'pangea-lv-link', disabled: message === '正在读取…', onClick: download }, '导出过程报告')),
    h('div', null, join('预检 ' + diag.preflight_count + ' 条', '业务回执 ' + diag.worker_count + ' 条',
      '清理及复查 ' + diag.cleanup_count + ' 条', diag.result_file === 'missing' && '执行器未写入 result.json',
      !diag.report_file && '报告文件保存失败')),
    diag.reason && h('div', { className: 'cv-reason' }, diag.reason),
    id && jump && h('button', { type: 'button', className: 'pangea-lv-link', onClick: () => jump(id) },
      join(diag.last_error_id ? '查看异常回执' : '查看最后业务回执', id)),
    message && h('span', {role:'status'}, message),
    offsets.length > 0 && h('details', null, h('summary', null, '阶段记录'),
      offsets.map(([name, ms]) => h('div', { key:name }, join(at(stamp(task, ms)), clockLabels[name])))))
}

function CommandTail({ React, task, scope, rows, jump }) {
  const h = React.createElement
  const [frozen, setFrozen] = React.useState(null)
  const commands = rows.filter(row => row.command_id || row.stream_id)
  const worker = commands.filter(row => row.phase === 'worker')
  const pending = commands.filter(row => row.stream_id)
  // Retired stream tokens cannot be replayed. Resume following on the handoff
  // to a durable receipt rather than leaving a stale pending command on screen.
  const expired = frozen?.some(row => row.stream_id && !pending.some(r => r.stream_id === row.stream_id))
  React.useEffect(() => { if (expired) setFrozen(null) }, [expired])
  const feed = frozen && !expired ? frozen : commands.slice(-5).reverse()
  const waiting = task.activity?.find(r => !r.command_id && !r.stream_id && r.state === 'running')
  const last = stamp(task, task.execution_metrics?.offsets_ms?.last_event)
  const box = React.useRef(null)
  const newest = feed[0]?.command_id || feed[0]?.stream_id
  React.useLayoutEffect(() => { if (box.current && !frozen) box.current.scrollTop = 0 }, [newest, frozen])
  return h('section', { className:'cv-tail', 'aria-label': '实时命令与回显' },
    h('div', { className:'cv-row' }, h('strong', null, '命令与回显'),
      h('span', null, join('业务 ' + worker.filter(r => r.command_id).length + ' 条回执', pending.length && pending.length + ' 条执行中')),
      feed.length > 0 && h('button', {type:'button', onClick:()=>setFrozen(frozen ? null : feed)}, frozen ? '回到最新' : '暂停跟随')),
    waiting && h('div', { className:'cv-wait' }, waiting.message,
      waiting.at && h(Elapsed, { React, key:waiting.at, at:waiting.at })),
    last && !pending.length && h('div', { className:'cv-wait' }, '最后一次执行器响应 ' + at(last),
      !worker.length && task.execution_metrics?.offsets_ms?.first_request == null && ' · 尚无业务请求'),
    !feed.length && !waiting && h('span', null, '尚无命令回执'),
    h('div', { className:'cv-tail-scroll', ref:box, onScroll:e => {
      if (!frozen && e.currentTarget.scrollTop > 10) setFrozen(feed)
    } }, feed.map(row => {
      const id = row.command_id || row.stream_id
      const cat = row.category && CATEGORY_LABELS[row.category]
      return h('article', { key:id, 'data-state':row.state },
        h('div', { className:'cv-row' }, h('span', null, join(at(row.at), cat || stageLabel[row.phase], roles[row.target] || row.target,
          row.message || row.kind, row.case_key, row.step && '第 ' + row.step + ' 步')),
          row.command_id ? h('button', {type:'button', onClick:()=>jump(id)}, join(id, row.note)) :
            h('span', null, '等待回执 ', row.at && h(Elapsed, {React,at:row.at}))),
        h(VerificationOutput, { React, row, task, scope, active:true, onInspect:() => setFrozen(feed) }))
    })))
}

function visibleRow(entry) {
  const failed = entry.blocked || entry.error || entry.timed_out || entry.success === false || Number(entry.exit_code) > 0 || entry.status_code >= 400
  const note = entry.blocked ? '已拦截' : entry.timed_out ? '超时' : entry.exit_code != null ? 'exit ' + entry.exit_code : failed ? '异常' : ''
  const classified = classifyOperation(entry)
  return { command_id:entry.command_id, session_id:entry.session_id, at:entry.at, target:entry.target, phase:entry.phase, step:entry.step,
    case_key:entry.case_key, kind:entry.kind, category:classified.category, note, context:roles[entry.target] || entry.target,
    message:classified.message || entry.kind, state:failed?'failed':'done' }
}

export function CaseJournal({ React, task, transcript, scope, selectedKeys, onReceipt, historical=false }) {
  const h = React.createElement
  const rows = React.useMemo(() => [
    ...(transcript || []).filter(r => r.command_id && (!r.session_id || r.session_id === task.id)).map(visibleRow),
    ...(task.activity || []).filter(r => r.stream_id).map(r => ({ ...r, phase:r.phase === 'running' ? 'worker' : r.phase })),
  ], [task, transcript])
  const running = !historical && ['preflight','running'].includes(task.status)
  return h(React.Fragment, null,
    h(VerificationWorkPlan, { React, task, rows, selectedKeys, scope, onReceipt }),
    running && h(CommandTail, { React, task, scope, rows, jump:onReceipt }),
    !running && h(CaseReport, { React, task, scope, jump:onReceipt }))
}

// Opening the replay reads saved receipts only. Never dispatch a command.
export function CasePlayback({ React, task, transcript, scope, pageSize, renderReceipt, focus }) {
  const h = React.createElement
  const [limit, setLimit] = React.useState(pageSize)
  const [expanded, setExpanded] = React.useState(focus?.id || null)
  const [playing, play] = React.useState(false)
  const list = React.useRef(null)
  const rows = (transcript || []).filter(row => row.command_id && (!row.session_id || row.session_id === task.id))
  const pos = rows.findIndex(row => row.command_id === expanded)
  const go = index => {
    if (!rows[index]) return
    setLimit(n => Math.max(n, rows.length - index))
    setExpanded(rows[index].command_id)
  }
  React.useLayoutEffect(() => {
    if (!expanded || pos < 0) return
    if (rows.length - pos > limit) { setLimit(rows.length - pos); return }
    const node = list.current?.querySelector('[aria-expanded=true]')
    if (node) list.current.scrollTop += node.getBoundingClientRect().top - list.current.getBoundingClientRect().top
  }, [expanded,limit,pos])
  React.useEffect(() => {
    if (!playing) return
    if (pos >= rows.length - 1) { play(false); return }
    const timer = setTimeout(() => go(pos + 1), 2500)
    return () => clearTimeout(timer)
  }, [playing,pos,rows.length])
  if (!rows.length) return h('div', { role:'status' }, task.diagnostic?.position || '暂无命令回执')
  return h(React.Fragment, null,
    h('div',{className:'cv-row'},
      h('span',null,(pos+1)+' / '+rows.length+' 条回执'),
      h('div',{className:'cv-actions'},
        h('button',{type:'button',disabled:pos<=0,onClick:()=>{play(false);go(pos-1)}},'上一条'),
        h('button',{type:'button',onClick:()=>{if(!playing&&(pos<0||pos===rows.length-1))go(0);play(!playing)}},playing?'暂停':'播放'),
        h('button',{type:'button',disabled:pos>=rows.length-1,onClick:()=>{play(false);go(pos+1)}},'下一条'))),
    h('div', { className: 'cv-replay', ref:list },
    rows.slice(-limit).reverse().map(row => {
      const id = row.command_id
      const { state, note: status, category, message } = visibleRow(row)
      const failed = state === 'failed'
      const target = { host: '主机', array: '阵列' }[row.target] || row.target
      return h('div', { key: id },
        h('button', { type: 'button', 'aria-expanded': expanded === id, onClick: () => { play(false);setExpanded(expanded === id ? null : id) } },
          deskIcon(h, 'next', 14), [id, at(row.at), CATEGORY_LABELS[category] || stageLabel[row.phase], target, message, row.case_key, row.step && '第 ' + row.step + ' 步', status].filter(Boolean).join(' · ')),
        expanded === id && (row.full_output || row.seq || task.diagnostic || row.metadata_only
          ? h(VerificationOutput, { React, row: { command_id: id, state: failed ? 'failed' : 'done' }, task, scope })
          : renderReceipt(h, row)))
    }),
    rows.length > limit && h('button', { type: 'button', onClick: () => setLimit(n => n + pageSize) }, '加载更早的回执')))
}

export const casePanelCss = `
${outputStyle.replaceAll('.ed-shell .ed-main', '.cv-panel .cv-tail')}
.cv-panel .cv-tail { color:#1e4367; background:#f8fafc; border:1px solid #e2e8f0; font-size:13px; padding:10px 14px; border-radius:10px; margin-block:10px; min-width:0 }
.cv-panel .cv-tail .cv-row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:5px 10px; background:none; color:inherit; overflow-wrap:anywhere }
.cv-panel .cv-tail button { color:#1168d2; background:transparent; border:0; font:inherit; cursor:pointer; padding:4px }
.cv-panel .cv-tail article { border-top:1px solid #e2e8f0; padding:8px 0; font-size:12px; color:#475569 }
.cv-panel .cv-tail article[data-state=failed]>.cv-row button { color:#ac3b28 }
.cv-panel .cv-tail-scroll { max-height:300px; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; scrollbar-color:#cbd5e1 transparent }
.cv-panel .cv-tail .cv-wait { display:flex; align-items:center; gap:10px; color:#526e8e; font-size:12px; padding:3px 0 }
.cv-panel .cv-diag { display:grid; gap:6px; font-size:13px; padding:12px 14px; margin-block:10px; background:var(--cv-pale); border-radius:10px }
.cv-panel .cv-diag button { justify-self:start }

.pangea-lv.cv-panel {
  --cv-accent:#1264db; --cv-ink:#202c3d; --cv-sub:#56687e; --cv-border:#cbd5e1; --cv-pale:#f5f8fc;
  container:case-verify / inline-size; min-width:0; margin:14px 0; padding:18px 20px; line-height:1.55;
  color:var(--cv-ink); background:#fff; border:1px solid #dce4ed; border-radius:13px;
  box-shadow:0 2px 6px #19356206; overflow-wrap:anywhere; font-size:13px; font-weight:400;
}
.cv-panel [hidden] { display:none!important }
.cv-panel .vd-icon { flex:none }
.cv-panel .cv-row,.cv-panel .cv-title,.cv-panel .cv-actions,.cv-panel .cv-alert,.cv-panel .vo-tools,
.cv-panel .cv-endpoints,.cv-panel .cv-endpoints>div { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
.cv-panel .cv-row { justify-content:space-between; margin-bottom:14px }
.cv-panel .cv-title { font-size:16px; font-weight:600 }
.cv-panel .cv-title>.vd-icon { color:var(--cv-accent) }
.cv-panel .cv-state { display:inline-flex; gap:6px; align-items:center; font-size:12px; color:var(--cv-sub); font-weight:400 }
.cv-panel .cv-state:before { content:''; width:6px; height:6px; border-radius:50%; background:currentColor }
.cv-panel [data-tone=live] { color:var(--cv-accent) }
.cv-panel [data-tone=ok] { color:#087855 }
.cv-panel [data-tone=warn] { color:#90510a }
.cv-panel [data-tone=error] { color:#ac2e34 }
.cv-panel .cv-fields { display:grid; grid-template-columns:minmax(0,1.3fr) minmax(0,1fr); gap:12px; margin:12px 0 }
.cv-panel .cv-fields>:only-child { grid-column:1/-1 }
.cv-panel .pangea-lv-field { min-width:0; margin:0; gap:6px; color:var(--cv-sub); font-size:13px; font-weight:400 }
.pangea-lv.cv-panel .pangea-lv-field select { min-width:0; min-height:38px; background:white; border:1px solid var(--cv-border); color:var(--cv-ink); text-overflow:ellipsis }
.cv-panel .cv-single { color:var(--cv-ink); font-size:14px; align-content:center; min-height:38px }
.cv-panel .cv-endpoints { background:var(--cv-pale); gap:16px; padding:12px 16px; border-radius:9px; margin:12px 0 }
.cv-panel .cv-endpoints>div { min-width:0; flex-wrap:nowrap }
.cv-panel .cv-endpoints>div>div { min-width:0 }
.cv-panel .cv-endpoints>div+div { flex:1; justify-content:flex-end }
.cv-panel .cv-endpoints>div+div:before { content:''; flex:1; height:1px; background:#c9d7ea; margin-right:5px }
.cv-panel .cv-address { font:12px/1.55 Consolas,monospace; color:var(--cv-sub) }
.cv-panel .cv-actions { gap:8px; border-top:1px solid #e1e7ef; margin-top:16px; padding-top:15px }
.cv-panel .cv-actions button:last-child:not(:only-child) { margin-left:auto }
.pangea-lv.cv-panel :is(button.lv-btn,button.pangea-lv-link,.cv-actions button,.cv-replay button,summary) {
  display:inline-flex; align-items:center; gap:7px; max-width:100%; min-height:34px; padding:6px 11px;
  font:inherit; font-weight:500; line-height:1.4; text-align:left; white-space:normal; cursor:pointer; color:#29394d;
  background:white; border:1px solid var(--cv-border); border-radius:8px; box-shadow:0 1px 2px #10203b06; text-decoration:none;
}
.pangea-lv.cv-panel :is(button.lv-btn,button.pangea-lv-link,.cv-actions button,.cv-replay button,summary):hover:not(:disabled),
.pangea-lv.cv-panel .cv-actions button[aria-expanded=true] { color:var(--cv-accent); background:#eef5ff; border-color:#9fc0f6; text-decoration:none }
.pangea-lv.cv-panel button.cv-primary.lv-btn { min-height:40px; padding:8px 18px; font-size:14px; border:0; background:var(--cv-accent); color:white; justify-content:center; font-weight:600 }
.pangea-lv.cv-panel button.cv-primary.lv-btn:hover:not(:disabled) { color:white; background:var(--cv-accent); filter:brightness(.94) }
.pangea-lv.cv-panel button.cv-primary.danger { --cv-accent:#c83437 }
.pangea-lv.cv-panel button:disabled { cursor:not-allowed }
.cv-panel .cv-actions button>svg:last-child,.cv-panel .cv-replay button[aria-expanded=true]>svg { transform:rotate(90deg) }
.cv-panel .cv-actions button[aria-expanded=true]>svg:last-child { transform:rotate(-90deg) }
.cv-panel .cv-fold { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; margin-top:14px; padding:14px; background:var(--cv-pale); border-radius:9px }
.cv-panel .cv-alert { margin:10px 0; border-radius:8px; padding:10px 13px; color:#854d0e; background:#fff6e4; font-weight:400 }
.cv-panel .cv-alert>span { flex:1 1 220px }
.cv-panel .cv-progress .cv-row>span { flex:1 1 200px }
.cv-panel .cv-progress progress { display:block; width:100%; height:6px; accent-color:var(--cv-accent) }
.cv-panel .cv-results { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:16px 0 }
.cv-panel .cv-results span,.cv-panel .cv-last { font-size:12px; color:var(--cv-sub) }
.cv-panel .cv-results>div>div { margin-top:3px; font-size:14px; font-weight:500 }
.cv-panel .cv-reason { color:#99441c; margin:6px 0 }
.cv-panel .cv-summary .cv-reason { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden }
.cv-panel .pangea-case-attempt { min-width:0 }
.cv-panel .pangea-case-attempt>section { padding:10px 0; border-top:1px solid #e2e7ef }
.cv-panel .pangea-case-attempt .pangea-lv-strip { background:var(--cv-pale); border-radius:9px; padding:12px; gap:10px 24px }
.cv-panel .pangea-case-attempt details { margin:8px 0 }
.cv-panel summary:before { content:'›'; font:18px/1 sans-serif }
.cv-panel details[open]>summary:before { transform:rotate(90deg) }
.cv-panel .cv-replay { display:grid; grid-template-columns:minmax(0,1fr); max-height:360px; overflow:auto; gap:8px; padding:3px }
.cv-panel .cv-replay pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:230px; overflow:auto; font:12px/1.55 Consolas,monospace }
.cv-panel .cv-replay pre[data-folded=true] { max-height:4.65em; overflow:hidden }
.cv-panel .vo-tools { margin-top:8px }
@container case-verify (max-width:490px) {
 .cv-panel .cv-results { grid-template-columns:repeat(2,minmax(0,1fr)) }
 .cv-panel .vd-process .vp-step .vp-label { padding-inline:0 }
 .cv-panel .vd-process .vp-step .vp-label:after { display:none }
 .cv-panel .cv-fields { grid-template-columns:minmax(0,1fr) }
 .cv-panel .cv-actions button { flex:1 1 auto; justify-content:center; padding-inline:8px }
 .cv-panel .cv-actions button>svg:first-child { display:none }
 .cv-panel .cv-endpoints { display:grid; grid-template-columns:minmax(0,1fr); gap:8px }
 .cv-panel .cv-endpoints>div+div { justify-content:flex-start }
 .cv-panel .cv-endpoints>div+div:before { display:none }
}
@container case-verify (max-width:335px) {
 .cv-panel button.cv-primary { width:100% }
 .cv-panel .cv-fold { padding:10px }
}
`
