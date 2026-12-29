import { deskIcon } from './verification-workspace-ui.js'
import { Elapsed } from './verification-motion.js'
import { VerificationOutput } from './verification-output.js'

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

export function caseProgress(React, task, model, message) {
  const h = React.createElement
  const progress = task.progress
  const batch = progress?.target_count > 1 && progress.target_index > 0 && progress.target_index <= progress.target_count
    ? '用例 ' + progress.target_index + '/' + progress.target_count : ''
  return h('div', { className: 'cv-progress' },
    h('div', { className: 'cv-row' },
      h('span', { role: 'status' }, [batch, message || model.title || '等待进度回传'].filter(Boolean).join(' · ')),
      task.created_at && h(Elapsed, { React, at: task.created_at })),
    model.step && h('progress', { 'aria-label': '当前用例步骤', value: model.step[0], max: model.step[1] }))
}

// Opening the replay reads saved receipts only. Never dispatch a command.
export function CasePlayback({ React, task, transcript, scope, pageSize, renderReceipt }) {
  const h = React.createElement
  const [limit, setLimit] = React.useState(pageSize)
  const [expanded, setExpanded] = React.useState(null)
  const rows = (transcript || []).filter(row => row.command_id && (!row.session_id || row.session_id === task.id))
  if (!rows.length) return h('div', { role: 'status' }, '暂无命令回执')
  return h('div', { className: 'cv-replay' },
    rows.slice(-limit).reverse().map(row => {
      const id = row.command_id
      const failed = row.blocked || row.error || row.timed_out || row.success === false || Number(row.exit_code) > 0
      const status = row.blocked ? '已拦截' : row.timed_out ? '超时' : row.exit_code != null ? 'exit ' + row.exit_code : failed ? '异常' : ''
      const target = { host: '主机', array: '阵列' }[row.target] || row.target
      return h('div', { key: id },
        h('button', { type: 'button', 'aria-expanded': expanded === id, onClick: () => setExpanded(expanded === id ? null : id) },
          deskIcon(h, 'next', 14), [id, target, row.kind, status].filter(Boolean).join(' · ')),
        expanded === id && (row.full_output
          ? h(VerificationOutput, { React, row: { command_id: id, state: failed ? 'failed' : 'done' }, task, scope })
          : renderReceipt(h, row)))
    }),
    rows.length > limit && h('button', { type: 'button', onClick: () => setLimit(n => n + pageSize) }, '加载更早的回执'))
}

export const casePanelCss = `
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
