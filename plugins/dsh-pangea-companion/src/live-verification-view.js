import { PackageTransfer, useBuildPackages, buildPackagesStyle } from './build-packages-view.js'
import { liveIssue, liveProcess, processCss, processDetail, processTrack, unmetCases } from './verification-process.js'
import { deskCss, deskEmpty, deskIcon, useDeskMarker } from './verification-workspace-ui.js'
import { verificationDeviceArt } from './verification-device-art.js'
import { verificationEnvironmentsUrl, verificationOptions, verificationWiring, networkRecovery, useVerificationNetwork } from './verification-networks-view.js'
import { createManualTopology } from './manual-topology-view.js'
import { bindingSummary, requestReturnSummary, pointVerificationIssue, recoveryProblem } from './verification-evidence.js'
import { useAgentDiscovery, agentReady } from './agent-discovery.js'
import { analysisExecutionState, loadAnalysisAgentModels } from './agent-model-selection.js'
import { casePanelCss, caseEndpoints, caseDisclosures, CasePlayback, CaseJournal, caseProgress } from './case-verification-ui.js'

export const LIVE_VERDICT_LABELS = {
  confirmed: '风险实锤',
  excluded: '实测排除',
  not_triggered: '桩未命中',
  blocked: '环境阻断',
}

export const LIVE_STATUS_LABELS = {
  preflight: 'Stage-0 预检中',
  running: '真机核验中',
  completed: '待确认归档',
  confirmed: '已确认归档',
  blocked: '环境阻断',
  failed: '执行失败',
  cancelled: '已停止',
  interrupted: '已中断',
  unreadable: '记录不可读',
}

const ACTIVE_STATUSES = new Set(['preflight', 'running'])

export function verificationInjectionSources(tasks, builds) {
  const byId = new Map(tasks.map(task => [task.run_id + '\0' + task.id, task]))
  const available = row => ['ready', 'pushed'].includes(row.status)
  return {
    tasks: tasks.filter(available).map(task => {
      const state = task.point_state
      return { ...task, issue: pointVerificationIssue(task), ...(state?.revised && {
        case_count: state.eligible_case_keys?.length ?? 0,
        point_count: state.active_point_ids?.length ?? 0,
      }) }
    }),
    builds: builds.filter(b => available(b) && !b.restore_baseline && b.items?.length !== 0).map(build => {
      const issue = (build.items || []).map(item => {
        const task = byId.get(item.run_id + '\0' + item.task_id)
        return task && pointVerificationIssue(task, build.id)
      }).find(Boolean)
      return { ...build, issue }
    }),
  }
}

export const TRANSCRIPT_PAGE_SIZE = 20
const LIVE_API = '/api/pangea-companion/live-verification'
const CASE_OUTCOMES = { met: '满足预期', not_met: '不满足预期', inconclusive: '未决', not_run: '未执行' }
const CASE_COVERAGE = { hit: '已命中', not_hit: '未命中', unverified: '未证实', not_required: '不要求' }
const RECEIPT_PHASES = { preflight: '现场预检', worker: '业务执行', cleanup: '环境清理', post_check: '恢复检查' }
const taskModeLabel = task => task.mode === 'case' ? '用例核验' : task.mode === 'direct_risk' ? '免打桩直测' : '打桩实锤'
const taskStatusLabel = task => task.mode === 'case' && task.status === 'completed' ? '结果已保存' : LIVE_STATUS_LABELS[task.status] || task.status
const pendingCount = task => task.pending_sync_count ?? task.pending_sync_targets?.length ?? 0
const awaitingArchive = task => task.status === 'completed' && task.mode !== 'case'

function environmentHolder(locks, env) {
  if (!env || !locks) return null
  const alias = name => name && locks['alias:' + name]
  return env.device_ids?.map(id => locks['device:' + id]).find(Boolean) ||
    (env.id !== 'combination:temporary' && locks['env:' + env.id]) || (env.host?.ip && locks[env.host.ip]) || (env.array?.ip && locks[env.array.ip]) ||
    alias(env.host?.legacy_alias || env.host_alias) || alias(env.array?.legacy_alias || env.array_alias) ||
    (env.id !== 'combination:temporary' && Object.values(locks).find(holder => holder?.environment_id === env.id)) || null
}

// Compare the last execution snapshot with the proposed run. Do not use
// today's profile to silently fill a gap in an older task.
function reviewTarget(previous, selected, choice) {
  if (!previous || !selected) return ''
  const target = previous.device_selection || previous.network
  if (previous.id !== selected.id) return '本次选择的核验目标与上次不同。'
  if (previous.profile_version && previous.profile_version !== selected.updated_at) return '上次使用的连接已更新。'
  if (previous.network && target.revision !== choice?.revision) return '上次使用的组网版本已变更，请核对接线及目标路径。'
  for (const role of ['host', 'array']) {
    const source = target?.[role]
    const address = previous[role + '_ip'] || previous[role]?.ip
    if (source && (choice?.[role] !== source.device_id + ':' + source.profile_id ||
      (previous.device_selection && source.binding_revision != null && source.binding_revision !== (choice?.binding_revisions?.[role] || 0)) ||
      (source.profile_version && source.profile_version !== choice?.profile_versions?.[role]))) {
      return '本次选择的设备或登录连接与上次不同。'
    }
    if ((address || '') !== (selected[role]?.ip || '')) return address ? '上次使用的管理地址已变更。' : '上次未记录此端的管理地址。'
  }
  return ''
}

function networkSummary(task) {
  const check = task.cleanup?.network_check
  if (check?.status === 'changed') return '网络仍有变化'
  if (check?.status === 'unknown') return '网络复查未采全'
  return ''
}

function taskOverview(task) {
  if (task.error) return task.error
  if (ACTIVE_STATUSES.has(task.status)) return task.progress?.message || task.progress?.stage || taskStatusLabel(task)
  if (task.outcome_summary) return task.outcome_summary
  // Detail responses include the full record instead of a projected summary.
  const verdicts = task.confirmed_verdicts?.length ? task.confirmed_verdicts : (task.draft_verdicts || [])
  const text = task.mode === 'case'
    ? (task.case_results || []).map(row => [row.target_key, caseVariantLabel(task.targets?.find(t => t.target_key === row.target_key), row),
        CASE_OUTCOMES[row.business_outcome] || '未决'].filter(Boolean).join(' · ')).join(' / ')
    : verdicts.map(v => v.target_key + ' · ' + (LIVE_VERDICT_LABELS[v.verdict] || v.verdict)).join(' / ')
  return text || task.summary || task.progress?.message || '—'
}

const LV_CSS = processCss + `
  .pangea-lv { min-width: 0; font-size: 13px; color: var(--pangea-ink, #1d232a); padding: 18px 24px 24px; }
  .pangea-lv-tabs { display: inline-flex; gap: 4px; background: #f1f3f6; padding: 3px; border-radius: 8px; }
  .pangea-lv-tabs button { min-height: 30px; padding: 4px 13px; border: 0; border-radius: 6px; background: transparent; font-size: 13px; cursor: pointer; color: #5e6773; }
  .pangea-lv-tabs button[aria-selected="true"] { background: #fff; color: var(--pangea-blue, #0079f8); font-weight: 600; box-shadow: 0 1px 2px rgba(32,74,123,.08); }
  .pangea-lv-card { padding: 14px 16px; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; background: #fff; margin-bottom: 12px; }
  .pangea-lv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 10px 14px; align-items: start; }
  .pangea-lv-row3 { display: grid; grid-template-columns: minmax(0, 1.5fr) 84px minmax(0, 1fr); gap: 8px; }
  .pangea-lv-field { display: grid; gap: 4px; margin-bottom: 8px; font-size: 12px; font-weight: 600; color: #374151; }
  .pangea-lv input:not([type=checkbox]), .pangea-lv select, .pangea-lv textarea { font: inherit; font-size: 13px; min-height: 32px; padding: 5px 9px; border: 1px solid #d5dbe3; border-radius: 6px; background: #fff; color: var(--pangea-ink, #1d232a); box-sizing: border-box; width: 100%; font-weight: 400; }
  .pangea-lv textarea { min-height: 60px; resize: vertical; }
  .pangea-lv button.lv-btn { font: inherit; font-size: 13px; min-height: 32px; padding: 4px 12px; border: 1px solid #d5dbe3; border-radius: 6px; background: #fff; color: var(--pangea-ink, #1d232a); cursor: pointer; }
  .pangea-lv button.lv-btn:hover:not(:disabled) { background: #f1f3f6; }
  .pangea-lv button.lv-btn.primary { background: var(--pangea-blue, #0079f8); border-color: var(--pangea-blue, #0079f8); color: #fff; font-weight: 600; }
  .pangea-lv button.lv-btn.danger { color: #9c2330; border-color: #f2c9cd; }
  .pangea-lv button.lv-btn:disabled { opacity: .5; cursor: default; }
  .pangea-lv-banner { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 9px 12px; margin: 8px 0; border-radius: 8px; font-size: 13px; line-height: 1.5; border: 1px solid transparent; }
  .pangea-lv-banner.danger { background: #fbefef; border-color: #f2c9cd; color: #9c2330; }
  .pangea-lv-banner.warn { background: #fbf4e6; border-color: #eedab3; color: #8c5a12; }
  .pangea-lv-banner.good { background: #eaf5ee; border-color: #c3e4cf; color: #20765a; }
  .pangea-lv-banner.info { background: #edf3f8; border-color: #cfe0ee; color: #365a7d; }
  .pangea-lv-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
  .pangea-lv-pill.good { background: #eaf5ee; color: #20765a; }
  .pangea-lv-pill.danger { background: #fbefef; color: #9c2330; }
  .pangea-lv-pill.warn { background: #fbf4e6; color: #8c5a12; }
  .pangea-lv-pill.info { background: #edf3f8; color: #365a7d; }
  .pangea-lv-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; padding: 10px 14px; border: 1px solid #e2e6ec; border-radius: 8px; background: #f8f9fb; margin-bottom: 12px; font-size: 13px; }
  .pangea-lv-strip-item { display: inline-flex; align-items: center; gap: 6px; }
  .pangea-lv-subtabs { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; border-bottom: 1px solid #e2e6ec; margin-bottom: 12px; padding-bottom: 8px; }
  .pangea-lv-scroll { max-height: 54vh; overflow-y: auto; padding-right: 4px; }
  .pangea-lv-split { display: grid; grid-template-columns: minmax(210px, 260px) minmax(0, 1fr); gap: 14px; align-items: start; }
  .pangea-lv-target-list { display: grid; gap: 6px; max-height: 52vh; overflow-y: auto; }
  .pangea-lv-target-btn { text-align: left; padding: 9px 11px; border: 1px solid #e2e6ec; border-radius: 8px; background: #fff; cursor: pointer; display: grid; gap: 4px; }
  .pangea-lv-target-btn[aria-pressed="true"] { border-color: var(--pangea-blue, #0079f8); background: #eaf4ff; }
  .pangea-lv-table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e2e6ec; border-radius: 8px; overflow: hidden; }
  .pangea-lv-table th, .pangea-lv-table td { padding: 8px 10px; border-bottom: 1px solid #e2e6ec; text-align: left; vertical-align: middle; font-size: 13px; }
  .pangea-lv-table th { color: #5e6773; font-weight: 600; background: #f8f9fb; }
  .pangea-lv-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
  .pangea-lv-tools input[type=search] { flex: 1 1 200px; min-width: 0; }
  .pangea-lv-tools select { flex: 0 1 154px; }
  .pangea-lv-meta { color: #5e6773; font-size: 12px; line-height: 1.6; }
  .pangea-lv .lv-guides { display:grid; gap:7px; min-width:0; margin:10px 0; overflow-wrap:anywhere }
  .pangea-lv .lv-guides-head { display:flex; flex-wrap:wrap; gap:6px 10px; align-items:center }
  .pangea-lv .lv-guides-head > button { margin-left:auto }
  .pangea-lv .lv-guides ol { display:grid; gap:5px; max-height:220px; overflow:auto; overscroll-behavior:contain; margin:0; padding:0; list-style:none }
  .pangea-lv .lv-guides li { display:flex; align-items:center; gap:10px; background:#fff; border:1px solid #dce4ed; padding:7px 10px; border-radius:8px }
  .pangea-lv .lv-guides li > span { flex:1; min-width:0 }
  .pangea-lv .lv-guides li small { display:block; color:#56687e }
  .pangea-lv .lv-guides li[data-invalid=true] { border-color:#eec8ac; background:#fff7ed }
  .pangea-lv .lv-guides li[data-invalid=true] small { color:#934a0d }
  .pangea-lv-table-wrap { overflow-x: auto; }
  .pangea-lv-table-wrap .pangea-lv-table { min-width: 680px; }
  .pangea-lv-table-wrap td { overflow-wrap: anywhere; }
  .pangea-lv-summary { max-width: 32ch; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .pangea-lv-page { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .pangea-lv-pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 Consolas, monospace; background: #f8f9fb; border: 1px solid #e2e6ec; border-radius: 6px; padding: 8px 10px; max-height: 180px; overflow: auto; margin: 6px 0 0; }
  .pangea-lv-link { border: 0; background: transparent; padding: 0; color: var(--pangea-blue, #0079f8); font-weight: 600; cursor: pointer; text-align: left; font-size: 13px; }
  .pangea-lv-cmd-chip { display: inline-flex; align-items: center; padding: 2px 7px; margin: 0 5px 4px 0; border-radius: 4px; border: 1px solid #d5dbe3; background: #f8f9fb; font: 600 11px Consolas, monospace; color: #365a7d; cursor: pointer; }
  .pangea-lv-cmd-chip:hover { border-color: var(--pangea-blue, #0079f8); color: var(--pangea-blue, #0079f8); }
  dialog.pangea-lv-modal-backdrop {
    position:fixed; inset:0; width:fit-content; max-width:calc(100vw - 28px); height:min(770px,calc(100dvh - 60px)); max-height:none;
    border:0; border-radius:20px; padding:0; margin:auto; background:white; color:var(--pangea-ink,#1d3555);
    overflow:hidden; box-shadow:var(--pangea-dialog-shadow,0 20px 65px #17203b38)
  }
  dialog.pangea-lv-modal-backdrop::backdrop { background:var(--pangea-veil,#17234180); backdrop-filter:blur(3px) }
  .pangea-lv .pangea-lv-trainer-panel { max-width:100%; box-sizing:border-box }
  .pangea-lv-trainer-panel .pangea-lv-drawer-head { flex-wrap:wrap; gap:10px }
  .pangea-lv-trainer-panel .pangea-lv-drawer-body { min-height:90px; overscroll-behavior:contain }
  @media (max-height:600px) {
    dialog.pangea-lv-modal-backdrop { height:calc(100dvh - 16px); overflow:auto }
    .pangea-lv .pangea-lv-trainer-panel { min-height:540px }
  }
  .pangea-lv-drawer { width: min(760px, 94vw); height: 100%; background: #fff; box-shadow: -8px 0 28px rgba(32,74,123,.16); display: flex; flex-direction: column; }
  .pangea-lv-drawer-head { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; border-bottom: 1px solid #e2e6ec; }
  .pangea-lv-drawer-body { flex: 1; overflow-y: auto; padding: 14px 18px; }
  .pangea-lv-drawer-foot { display: flex; justify-content: flex-end; gap: 8px; padding: 12px 18px; border-top: 1px solid #e2e6ec; background: #f8f9fb; }
  .pangea-lv-drawer.pangea-lv-trainer-panel { width: min(960px, 95vw); }
  .pangea-lv-drawer-foot.pangea-lv-trainer-foot { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; align-items: stretch; gap: 8px; }
  .pangea-lv-drawer-foot.pangea-lv-trainer-foot textarea { width: 100%; min-width: 0; }
  /* The queue and inspector share the same two independently fetched summaries. */
  .pangea-lv.vd-workspace {
    --lv-blue: var(--pangea-blue,#0079f8); --lv-line: var(--pangea-hairline,#151f3717);
    --lv-base: var(--pangea-canvas,#f3f4f7); --lv-paper: var(--pangea-surface,#fff);
    --lv-dim: #69717e; --lv-shadow: 0 0 0 1px #151f3710, 0 1px 3px #19243b09;
    display:flex; flex:1; flex-direction:column; background:var(--lv-base); color:var(--pangea-ink,#1d3555);
    height:100%; min-height:0; padding:0; container:verification / inline-size; overflow:auto;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  }
  .pangea-lv *, .pangea-lv *:before, .pangea-lv *:after { box-sizing:border-box }
  .pangea-lv .pangea-lv-tabs { background:#eaeaf0; padding:3px; border-radius:11px; gap:1px }
  .pangea-lv .pangea-lv-tabs button { border-radius:8px; min-height:28px; color:#365270 }
  .pangea-lv .pangea-lv-tabs button[aria-selected="true"] { color:#1d3555; box-shadow:0 1px 3px #13183328 }
  .pangea-lv button.lv-btn { border-radius:9px; background:white; color:#343943; border:1px solid #17243c20; padding:5px 12px; box-shadow:0 1px 2px #11213c0b }
  .pangea-lv button.lv-btn.primary, .pangea-lv button.lv-btn.primary:hover:not(:disabled) { background:var(--pangea-blue,#0079f8); border-color:transparent; color:white }
  .pangea-lv button.lv-btn.danger { color:#bd302c; border-color:#d7383626 }
  .pangea-lv button.lv-btn:active:not(:disabled) { filter:brightness(.95) }
  .pangea-lv :is(input:not([type=checkbox]),select,textarea) { font:inherit; background:#f6f7fa; border:1px solid #17243c1c; padding:8px 10px; border-radius:9px; color:#242936; max-width:100% }
  .pangea-lv :is(input,select,textarea,button,summary):focus-visible { outline:3px solid #448fff70; outline-offset:1px }
  .pangea-lv .pangea-lv-link { font-weight:500; color:#066fdd; overflow-wrap:anywhere }
  .pangea-lv .pangea-lv-link:hover { text-decoration:underline }
  .pangea-lv .pangea-lv-strip[hidden] { display:none }
  .pangea-lv .pangea-lv-card, .pangea-lv .pangea-lv-strip { background:white; border:0; border-radius:16px; padding:18px 20px; box-shadow:var(--lv-shadow); min-width:0; overflow-wrap:anywhere }
  .pangea-lv [data-testid=lv-detail-view], .pangea-lv > .pangea-lv-card, .pangea-lv > .pangea-lv-banner, .pangea-lv > .pangea-lv-strip { flex:none; margin:16px 20px }
  .pangea-lv [data-testid=lv-detail-view] .pangea-lv-card { margin-bottom:15px }
  .pangea-lv [data-testid=lv-detail-view] > .pangea-lv-card:first-of-type h3, .pangea-lv [data-testid=lv-create-form] > div:first-child h3 { font-size:20px!important; letter-spacing:-.3px }
  .pangea-lv-drawer-body > .pangea-lv-grid { padding:16px; background:#f4f5f8; border-radius:13px; margin:14px 0; gap:14px }
  .pangea-lv .pangea-lv-drawer-body .pangea-lv-grid :is(input,select,textarea) { background:white }
  .pangea-lv > [data-testid=lv-create-form] { width:min(960px,100% - 40px); margin:22px auto; padding:clamp(16px,2.2cqw,26px) }
  @container verification (min-width:1200px) {
    .pangea-lv > [data-testid=lv-create-form] { width:min(var(--vd-page-width),100% - 48px) }
  }
  .pangea-lv [data-testid=lv-create-form] .pangea-lv-field { min-width:0; font-size:13px; grid-template-columns:minmax(0,1fr) }
  .pangea-lv [data-testid=lv-create-form] .pangea-lv-field :is(input,textarea,select) { font-weight:400 }
  .pangea-lv [data-testid=lv-create-form] > .pangea-lv-grid { margin:16px 0 4px; gap:12px 16px }
  .pangea-lv .lv-source { grid-template-columns:minmax(0,1fr) minmax(0,2fr) }
  .lv-source > .lv-direct { grid-column:1/-1 }
  .pangea-lv [data-testid=lv-create-form] > details { border-top:1px solid var(--lv-line); margin:0 }
  .pangea-lv [data-testid=lv-create-form] > details > summary { padding:13px 0; cursor:pointer; color:#414c5b; font-weight:500 }
  .pangea-lv [data-testid=lv-create-form] > details > summary small { font-size:12px; color:var(--lv-dim); margin-left:10px }
  .lv-launch { display:flex; flex-wrap:wrap; align-items:center; gap:10px; border-top:1px solid var(--lv-line); padding-top:18px }
  @container verification (max-width:760px) {
    .pangea-lv .lv-source { grid-template-columns:minmax(0,1fr) }
  }
  .pangea-lv .pangea-lv-field { gap:6px; margin-bottom:12px }
  .pangea-lv .pangea-lv-target-btn { border-radius:11px }
  .pangea-lv .pangea-lv-target-btn[aria-pressed=true] { background:#eaf4ff; color:#075fb9 }
  .pangea-lv .pangea-lv-pre { border-radius:10px; background:#f5f6f9; border-color:#2158850f }
  .pangea-lv .pangea-lv-banner { border-radius:12px }
  .pangea-lv .pangea-lv-drawer { border-radius:20px; overflow:hidden; box-shadow:0 15px 60px #17213d3d }
  .pangea-lv .pangea-lv-drawer-body { background:var(--lv-base,#f4f5f8); padding:20px }
  .pangea-lv .pangea-lv-drawer-head,.pangea-lv .pangea-lv-drawer-foot { background:#fff; padding:18px 24px }
  .pangea-lv .pangea-lv-drawer-body > .pangea-lv-grid { background:white; box-shadow:0 1px 3px #1926430b,0 0 0 1px #1926430a }
  .pangea-lv .pangea-lv-drawer-body > .pangea-lv-card { margin-bottom:14px }
  .pangea-lv .pangea-lv-subtabs { flex-wrap:wrap; gap:8px }
  .pangea-lv > [data-testid=lv-environments-tab], .pangea-lv > .lv-desk { flex:1 0 400px; min-height:0 }
  .pangea-lv.ed-shell > .ed-main { flex:1; min-height:0 }
  .pangea-lv .lv-desk { height:100% }
  .lv-queue > header,.lv-group > header,.lv-heading,.lv-actions { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px }
  .lv-group > header,.lv-heading,.lv-queue > header { min-width:0 }
  .lv-heading > div { min-width:0; flex:1 1 200px }
  .lv-queue > header,.lv-queue > .pangea-lv-meta,.lv-queue > .pangea-lv-tools { margin:0 5px }
  .pangea-lv .lv-actions { justify-content:flex-start; gap:6px }
  .pangea-lv .lv-queue button.lv-btn,.lv-actions button.lv-btn { font-size:12px; padding:4px 9px; min-height:29px; white-space:nowrap }
  .lv-queue h3,.lv-inspector h3,.lv-inspector summary { font-size:16px; line-height:1.4; margin:0; font-weight:600; letter-spacing:-.15px }
  .lv-queue > .pangea-lv-meta { color:var(--lv-dim); font-size:12px; font-variant-numeric:tabular-nums }
  .lv-queue > .pangea-lv-tools { display:grid; grid-template-columns:minmax(0,1fr) 99px; gap:6px; flex:none }
  .pangea-lv .lv-queue .pangea-lv-tools button { grid-column:1/-1 }
  .lv-entries { flex:1; min-height:110px; overflow:auto; scrollbar-width:thin; scrollbar-color:#cbd0da transparent; overscroll-behavior:contain }
  .lv-entries table,.lv-entries tbody { display:block; padding:0; width:100%; margin:0; border:0; color:inherit }
  .lv-entries tr { display:grid; position:relative; min-height:69px; grid-template-columns:minmax(0,1fr) auto; align-content:center; gap:6px; cursor:pointer; padding:12px 12px 12px 37px; border-radius:11px }
  .lv-entries td { padding:0; border:none; font-size:12px; line-height:1.4; overflow:hidden; min-width:0; color:var(--lv-dim); text-overflow:ellipsis; white-space:nowrap }
  .lv-entries tr+tr:after { content:""; position:absolute; inset:0 10px auto 36px; height:1px; background:var(--lv-line) }
  .pangea-lv [data-tone=active] { --status:#0079f8 }
  .pangea-lv [data-tone=info] { --status:#4477c4 }
  .pangea-lv [data-tone=good] { --status:#28ac63 }
  .pangea-lv [data-tone=neutral] { --status:#9198a5 }
  .pangea-lv [data-tone=warn] { --status:#d8890c }
  .pangea-lv [data-tone=danger] { --status:#e05344 }
  .lv-entries tr:before { content:""; position:absolute; width:12px; height:12px; box-sizing:border-box; background:var(--status); top:17px; left:13px; border-radius:50%; color:white; font:bold 10px/12px system-ui; text-align:center }
  .lv-entries tr[data-tone=good]:before { content:"✓"; color:#8794a4; background:none; font-size:13px }
  .lv-entries tr[data-tone=neutral]:before { width:7px; height:7px; top:19px; left:16px; background:#b4becb }
  .lv-entries tr[data-tone=danger]:before { content:"!" }
  .lv-entries tr[data-tone=active]:before { background:none; border:2px solid var(--status); border-top-color:#babfc75e }
  .lv-entries tr:hover { background:#f2f4f8 }
  .lv-entries tr[aria-selected=true] { background:#eaf3ff; color:#075aaa; --lv-dim:#435f7c; box-shadow:inset 3px 0 #157af0 }
  .lv-entries tr[aria-selected=true][data-tone=good]:before { color:#1970ca }
  .lv-entries tr[aria-selected=true]:after,.lv-entries tr[aria-selected=true]+tr:after { content:none }
  .lv-entries button.lv-preview,.lv-entries .lv-entry-title button { border:none; box-shadow:none; padding:0; min-height:0; display:block; cursor:pointer; color:inherit; font:inherit; text-align:left; width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; background:none }
  .lv-entries button.lv-preview { min-height:24px }
  .lv-entries td.lv-entry-title { color:inherit; font-size:14px; font-weight:560 }
  .lv-entries td.lv-entry-title > button { color:inherit; font-size:inherit; font-weight:inherit }
  .lv-entries td.lv-entry-info { grid-column:1/-1 }
  .lv-entries td.lv-clock { font-variant-numeric:tabular-nums; text-align:right }
  .lv-entry-note { font-size:12px; font-weight:400; color:var(--lv-dim); margin-top:5px; text-overflow:ellipsis; overflow:hidden }
  .pangea-lv .lv-entry-note button.pangea-lv-link { display:inline; width:auto; font:inherit; color:inherit; vertical-align:bottom; text-decoration:underline; text-decoration-color:color-mix(in srgb,currentColor 26%,transparent) }
  .pangea-lv .lv-entries .lv-lock { grid-area:1/2; text-align:right }
  .pangea-lv .lv-entries .lv-lock button { color:inherit; font-size:12px }
  .lv-entries td.lv-subline { grid-column:1/-1; grid-row:2; max-width:49% }
  .lv-entries td.lv-subline+.lv-subline { justify-self:end }
  .pangea-lv .lv-queue .pangea-lv-page { margin:0; padding:9px 2px 0; border-top:1px solid var(--lv-line); justify-content:space-between; gap:5px; font-variant-numeric:tabular-nums }
  .lv-queue .pangea-lv-page .pangea-lv-meta { margin-right:auto; font-size:11.5px }
  .lv-inspector { min-width:0; min-height:0; overflow:auto; padding:clamp(20px,2.6cqw,36px); display:flex; flex-direction:column; gap:16px; scrollbar-width:thin; overflow-wrap:anywhere }
  .lv-inspector > * { flex:none; width:100%; max-width:960px; margin-inline:auto }
  .lv-heading { padding:0 2px 4px }
  .lv-heading h2 { font-size:clamp(21px,2cqw,24px); line-height:1.35; letter-spacing:-.4px; margin:0; font-weight:650 }
  .lv-heading p { color:var(--lv-dim); font-size:13px; margin:6px 0 0; white-space:pre-wrap }
  .lv-state { font-size:13px; display:inline-flex; align-items:center; gap:9px; color:#484e59 }
  .lv-state:before { content:""; width:8px; height:8px; border-radius:50%; background:var(--status); box-shadow:0 0 0 4px color-mix(in srgb,var(--status) 12%,transparent) }
  .lv-group { background:var(--lv-paper); padding:clamp(16px,1.8cqw,22px) clamp(18px,2cqw,26px); border-radius:17px; box-shadow:var(--lv-shadow) }
  .lv-group summary { cursor:pointer; width:fit-content; list-style:none }
  .lv-group summary::-webkit-details-marker { display:none }
  .lv-group summary:after { content:"›"; display:inline-block; margin-left:10px; color:#7e8491 }
  .lv-group[open] summary:after { transform:rotate(90deg) }
  .lv-group p { margin:9px 0 0; font-size:14px; line-height:1.65 }
  .lv-group dl { margin:11px 0 0 }
  .lv-fact { display:flex; justify-content:space-between; gap:20px; align-items:baseline; border-top:1px solid var(--lv-line); padding:10px 0; font-size:13px }
  .lv-fact:last-child { padding-bottom:1px }
  .lv-fact dt { color:var(--lv-dim); flex:none }
  .lv-fact dd { margin:0; text-align:right; min-width:0 }
  .lv-group > .lv-actions { margin-top:14px }
  .pangea-lv .vd-blank { display:flex; flex:1; min-height:260px }
  .pangea-lv.vd-workspace { --lv-base:var(--vd-wash); --lv-line:var(--vd-line); --lv-dim:var(--vd-muted); --lv-shadow:0 0 0 1px var(--vd-line),0 4px 14px #23416207; color:var(--vd-ink) }
  .lv-catalog { display:flex; flex-direction:column; justify-content:center; min-height:100%; width:min(1060px,92%); margin:auto; padding:32px 0 12vh; text-align:center }
  .lv-catalog h2 { font-size:clamp(22px,2.3cqw,28px); margin:0; letter-spacing:-.4px }
  .lv-catalog p { color:var(--vd-muted); margin:10px 0 32px; font-size:14px }
  .lv-products { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px }
  .lv-environments .lv-products button { --art:clamp(64px,9cqw,105px); display:grid; grid-template-columns:minmax(0,1fr); grid-template-rows:var(--art) 1fr auto; gap:6px; text-align:center;
    padding:18px 14px 24px; background:#fff; border:1px solid var(--vd-line); color:var(--vd-ink); border-radius:14px; cursor:pointer }
  .lv-environments .lv-products button:is(:hover,:focus-visible) { border-color:var(--vd-blue); background:#fff; box-shadow:0 6px 20px #192d2e0a }
  .lv-products strong { font-size:clamp(14px,1.4cqw,16px); letter-spacing:-.2px; margin-top:6px; white-space:normal; text-wrap:balance; align-self:center }
  .lv-products span { color:var(--vd-muted); font-size:13px }
  @container verification (max-width:720px) {
    .lv-products { grid-template-columns:repeat(2,minmax(0,1fr)) }
    .lv-catalog { max-width:510px; padding-bottom:32px }
  }
  .lv-environments.vd-workspace .vd-sheet {
    background:var(--vd-wash); padding:clamp(18px,2.7cqw,34px); gap:18px
  }
  .lv-environments .vd-sheet > .lv-group { background:#fff; padding:18px 22px; border-radius:14px }
  .lv-environments.vd-workspace .vd-queue .vd-row[aria-selected=true] {
    color:var(--vd-blue); --lv-dim:#5b7396; background:var(--pangea-blue-soft,#e9f2ff); box-shadow:inset 0 0 0 1px var(--pangea-line,#dce2ed)
  }
  .lv-environments.vd-workspace .vd-queue .vd-row[aria-selected=true]:after { background:inherit; box-shadow:inherit }
  .lv-environments .vd-queue .pangea-lv-tools :is(.vd-search input[type=search],select) { background:var(--vd-wash); border-color:var(--vd-line) }
  .lv-environments .lv-devices { --art:clamp(86px,min(14vh,12cqw),148px); grid-template-columns:minmax(0,1fr) minmax(54px,.55fr) minmax(0,1fr); gap:16px; margin:6px 0 2px }
  .lv-environments .lv-device { min-width:0; gap:6px }
  .lv-environments .lv-device > span { font-size:13px; font-variant-numeric:tabular-nums }
  .lv-environments .lv-connection[data-paired=true],.lv-environments .lv-inspector .pangea-lv-link { color:var(--vd-blue) }
  .lv-environments .lv-connection[data-paired=true]:before { border-color:#7ab8ac }
  .lv-environments .lv-device button.lv-btn { margin-top:6px; min-height:32px; background:#f4f8ff; border-color:#dae8e3; color:var(--vd-blue); font-size:13px }
  .lv-environments .lv-device button.lv-btn:hover:not(:disabled) { background:#e0efea }
  .lv-device [role=status],.lv-device [role=alert] { font-size:12px; line-height:1.6; color:#116963 }
  .lv-device [role=alert] { color:#ad392f }
  .lv-environments .lv-group .lv-fact { padding:8px 0 }
  .lv-environments .lv-group .lv-fact:last-child { padding-bottom:0 }
  .lv-environments .lv-inspector .lv-actions button { min-height:31px; padding-inline:12px; font-size:13px }
  .lv-overview summary:after { display:none }
  .lv-overview dl { margin:0 0 18px }
  .lv-overview .lv-setup { display:grid; grid-template-columns:minmax(0,1fr) }
  .lv-overview .lv-setup details { grid-area:1/1 }
  .lv-overview .lv-setup > span { pointer-events:none }
  .lv-overview .lv-setup > :is(button,span) { grid-area:1/1; align-self:start; justify-self:end; max-width:calc(50% - 40px); margin-right:32px; min-height:66px; line-height:66px; z-index:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
  .lv-overview .lv-devices { margin:0 0 20px; --art:clamp(85px,10cqw,130px) }
  .lv-devices { display:grid; grid-template-columns:minmax(0,1fr) minmax(70px,.72fr) minmax(0,1fr); align-items:start; --art:clamp(100px,min(16vh,13cqw),169px); margin:6px 0 3px }
  .lv-device { display:grid; min-width:0; overflow-wrap:anywhere; grid-template-columns:100%; grid-template-rows:var(--art) auto auto; justify-items:center; align-items:end; gap:3px; text-align:center }
  .lv-device-art { width:100%; height:var(--art); display:grid; place-items:center; min-width:0 }
  .lv-device-art img { width:100%; height:100%; min-height:0; object-fit:contain; filter:drop-shadow(0 6px 4px #182d2e20) }
  .lv-device .lv-example { color:var(--lv-dim); font-size:12px }
  .lv-product-editor { display:flex; gap:12px; align-items:center; margin-bottom:14px; flex-wrap:wrap }
  .lv-product-editor .lv-device-art { width:86px; --art:42px; flex-shrink:0 }
  .lv-product-editor strong { margin-right:auto; font-size:15px }
  .pangea-lv .lv-product-editor select { width:auto; min-width:148px; background:var(--vd-wash); border:1px solid var(--vd-line); font-size:13px; min-height:33px; padding:4px 8px }
  .lv-device[data-configured=false] .lv-device-art { opacity:.34 }
  .lv-device strong { font-size:14px; font-weight:560 }
  .lv-device .lv-series { display:block; margin-top:3px; text-wrap:balance }
  .lv-environments .lv-group [data-tone=danger] { color:#ad392f; font-weight:550 }
  @container verification (max-width:900px) {
    .lv-environments .lv-devices { gap:10px }
    .lv-environments .lv-inspector .lv-device > span { font-size:12px }
  }
  .lv-device > span { font-size:12px; color:var(--lv-dim) }
  .lv-connection { display:grid; place-items:center; gap:7px; position:relative; color:#697581; margin-top:calc(var(--art) * .53 - 17px) }
  .lv-connection:before { content:""; position:absolute; top:17px; left:0; right:0; border-top:1px dashed #adb8ca }
  .lv-connection span { width:35px; height:35px; border-radius:50%; background:white; display:grid; place-items:center; font-size:18px; box-shadow:0 1px 4px #131b3718,0 4px 13px #002d6210; z-index:1 }
  .lv-connection small { font-size:12px }
  .lv-connection[data-paired=true] { color:#0073e4 }
  .lv-connection[data-paired=true]:before { border-color:#63aaf4 }
  @container verification (max-width:1000px) {
    .pangea-lv .lv-queue button.lv-btn { padding-inline:7px }
    .lv-inspector { padding:18px; gap:13px }
    .lv-group { padding:15px 17px }
    .lv-inspector h3,.lv-inspector summary,.lv-queue h3 { font-size:15px }
    .lv-heading p { font-size:12px }
  }
  @container verification (max-width:649px) {
    .pangea-lv > [data-testid=lv-environments-tab] { flex-basis:auto }
    .pangea-lv .pangea-lv-tabs button { padding:4px 7px; font-size:12px }
  }
  @media(max-width: 860px) { .pangea-lv-split { grid-template-columns: 1fr; } .pangea-lv-row3 { grid-template-columns: 1fr; } }
`

const statusTone = status => status === 'confirmed' || status === 'completed' ? 'good' : ['blocked', 'failed', 'cancelled', 'interrupted', 'unreadable'].includes(status) ? 'danger' : 'info'
const verdictTone = v => v === 'confirmed' ? 'danger' : v === 'excluded' ? 'good' : v === 'not_triggered' ? 'warn' : 'info'

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    cache: 'no-store',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(payload?.error || `HTTP ${response.status}`), payload?.progress ? { progress: payload.progress } : {})
  return payload
}

function formatEndpointDataSummary(ep) {
  const slots = Array.isArray(ep?.test_resources?.port_slots) ? ep.test_resources.port_slots : []
  const ips = Array.isArray(ep?.test_resources?.data_ips) ? ep.test_resources.data_ips : []
  const nics = Array.isArray(ep?.test_resources?.data_nics) ? ep.test_resources.data_nics : []
  const parts = [...slots, ...ips, ...nics].filter(Boolean)
  return parts.length ? `业务口: ${parts.join(', ')}` : ''
}

// These are hints for one launch, separate from saved SSH endpoints and allowed resources.
const TASK_HINT_FIELDS = [
  ['host_nic', '主机业务网口', 'host', '如 ens2f0'],
  ['host_ip', '主机业务 IP', 'host'],
  ['controller', '目标控制器', 'array', '如 A 控'],
  ['array_port', '阵列业务端口', 'array', '如 A.IOM0.P0'],
  ['array_ip', '阵列业务 IP', 'array'],
  ['deployment', '部署形态', null],
  ['array_model', '阵列型号', 'array'],
  ['firmware_version', '阵列固件版本', 'array'],
  ['resources', '已有业务资源', null, '如存储池、LUN、文件系统的名称或 ID'],
  ['notes', '其他环境信息', null, '如组网方式、已有挂载关系'],
]

// Only an expanded ordinary-case form needs the published directory. Never
// fetch article bodies or retain personal drafts, proposals or learning data.
const sharedGuideCategories = new Set(['公共操作', '测试工具', '硬件与组网'])
const guideLimit = 12

function useCaseGuides(React, domain, scope, expanded) {
  const [open, setOpen] = React.useState('')
  const [list, setList] = React.useState(null)
  const visible = expanded ?? (open === scope)
  React.useEffect(() => {
    if (!domain || !visible) return
    const controller = new AbortController()
    const { signal } = controller
    const show = (rows, message = '') => { if (!signal.aborted) setList({ scope, rows, message }) }
    // A collapsed panel cancels this refresh. Retain its last known choices
    // until a new snapshot arrives. The host rechecks every digest at launch.
    setList(prev => ({ scope, rows: prev?.scope === scope ? prev.rows : [], message: '正在读取团队目录…' }))
    apiRequest('/api/pangea-companion/knowledge?directory=1', { signal }).then(data => {
      if (data.local) return show([], '当前为个人知识库，不能指定团队指南。')
      if (data.warning) return show([], '团队目录未同步，请重新展开核验条件。')
      const latest = new Map(data.releases.map(r => [r.scope, r]))
      const retired = new Set(data.revoked.map(r => r.digest))
      const applicable = [...latest.values()].filter(r => r.articleId && !retired.has(r.digest) &&
        Boolean(r.operation_digest) === Boolean(r.quality_digest) &&
        (r.topic.toLowerCase() === domain.toLowerCase() || sharedGuideCategories.has(r.category)))
      const rows = applicable.filter(r => !r.operation_access)
      show(rows, rows.length ? '' : applicable.length
        ? '此领域的操作仅限隔离复演或专用宿主。请在团队知识库中查看。'
        : '当前领域没有可手选的团队指南。')
    }).catch(() => show([], '团队目录不可用，请检查知识源。'))
    return () => controller.abort()
  }, [scope, domain, visible])
  return {
    onToggle: domain ? e => setOpen(e.currentTarget.open ? scope : '') : undefined,
    rows: list?.scope === scope ? list.rows : [],
    message: list?.scope === scope ? list.message : '',
  }
}

const guideScope = r => [r.category, r.topic, r.deployment || '通用形态', r.model, r.version].filter(Boolean).join(' · ')
const guideTitle = r => [r.title || r.topic, 'R' + r.revision].join(' · ')

function CaseGuidePicker({ React, domain, guides, chosen, applicable, problems, busy, change }) {
  const h = React.createElement
  const [filter, setFilter] = React.useState('')
  const full = chosen.length >= guideLimit
  const selected = new Set(chosen.map(r => r.articleId))
  const searchable = guides.rows.length > guideLimit
  const terms = searchable ? filter.toLowerCase().split(/\s+/).filter(Boolean) : []
  const options = terms.length ? guides.rows.filter(r => {
    const text = (guideTitle(r) + ' ' + guideScope(r)).toLowerCase()
    return terms.every(term => text.includes(term))
  }) : guides.rows
  const current = chosen.at(-1)
  const add = event => {
    const digest = event.target.value
    if (!digest) return change([])
    const row = guides.rows.find(r => r.digest === digest)
    if (!row || full || !applicable(row) || selected.has(row.articleId)) return
    change([...chosen, row])
    setFilter('')
  }
  const message = guides.message || (full ? '已选满 12 篇，移除后可继续添加。'
    : terms.length && !options.length ? '没有匹配的指南，请更换关键词。'
    : chosen.length ? '可继续选择。启动时核对每一篇的版次，正文合计最多 6 万字符。'
    : '启动时按用例目标、步骤和环境自动组合。也可在此逐篇选定。')
  return h('div', { className: 'lv-guides', role: 'group', 'aria-label': '核验指南' },
    h('div', { className: 'lv-guides-head' },
      h('span', null, '团队指南 · ' + domain),
      h('small', { 'aria-live': 'polite' }, chosen.length ? '已选 ' + chosen.length + ' / ' + guideLimit + ' 篇' : '自动组合'),
      chosen.length > 0 && h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => change([]) }, '清空并恢复自动匹配')),
    searchable && h('input', { type: 'search', 'aria-label': '筛选团队指南', placeholder: '搜索标题、专题、型号或固件',
      value: filter, disabled: busy, onChange: e => setFilter(e.target.value) }),
    h('div', { className: 'pangea-lv-field' },
      h('select', { 'aria-label': '团队指南', value: current && !terms.length ? current.digest : '',
        disabled: busy || full || !options.length, onChange: add },
        h('option', { value: '', disabled: Boolean(terms.length && current) },
          current ? terms.length ? '继续添加指南' : '自动匹配（清空已选）' : '自动匹配 · 按任务组合'),
        current && !terms.length && !options.some(r => r.digest === current.digest) &&
          h('option', { value: current.digest, disabled: true }, guideTitle(current) + ' · 已不可用'),
        options.map(r => h('option', { key: r.digest, value: r.digest, disabled: selected.has(r.articleId) || !applicable(r) },
          [selected.has(r.articleId) && '已选', r.title, guideScope(r), 'R' + r.revision].filter(Boolean).join(' · '))))),
    chosen.length > 0 && h('ol', { 'aria-label': '已选指南' }, chosen.map((r, i) =>
      h('li', { key: r.digest, 'data-invalid': !!problems[i] },
        h('span', null, guideTitle(r), h('small', null, [problems[i], guideScope(r)].filter(Boolean).join(' · '))),
        h('button', { type: 'button', className: 'lv-btn', disabled: busy, 'aria-label': '移除 ' + guideTitle(r),
          onClick: () => change(chosen.filter(item => item.digest !== r.digest)) }, '移除')))),
    problems.some(Boolean) && h('small', { role: 'alert', 'data-tone': 'warn' }, '有指南不再适用，请移除对应版本或调整核验条件。'),
    h('small', { className: 'pangea-lv-meta' }, message))
}

const routeFields = ['controller', 'array_port', 'array_ip', 'host_nic', 'host_ip']
const commonHints = edits => Object.fromEntries(Object.entries(edits).filter(([key]) => !routeFields.includes(key)))

function controllerLetter(value) {
  const id = /^([A-D0-3])(?:\s*控)?$/i.exec(value?.trim())?.[1]
  return id && ('ABCD'[id] || id.toUpperCase())
}

function portController(value) {
  const token = /^(?:(?:CTE|CT|CTRL_?)?([A-D0-3])\.IOM\d+\.P\d+|([A-D])\d+-\d+|([A-D0-3])控\d+槽\d+口)$/i.exec(value?.trim())
  return token && controllerLetter(token[1] || token[2] || token[3])
}

// A new logical interface changes only the host-side arguments. Keep edits
// to the array and test resources while the physical route stays the same.
function retainedHints(draft, scope, pathKey, hostKey) {
  if (draft?.scope !== scope) return {}
  if (draft.pathKey !== pathKey) return commonHints(draft.values)
  if (draft.hostKey === hostKey) return draft.values
  const { host_nic, host_ip, ...other } = draft.values
  return other
}

function useTaskHints(React, env, task, busy, { defaults, pathKey, hostKey, deviceScope }, domain = '', expanded) {
  const h = React.createElement
  const scope = JSON.stringify([deviceScope || [env?.id, env?.array?.ip, env?.host?.ip], domain, ...task])
  const [draft, setDraft] = React.useState(null)
  const embedded = expanded !== undefined
  const guides = useCaseGuides(React, domain, scope, embedded ? expanded && !!env : undefined)
  // Forget old overrides when the target changes, including A → B → A.
  React.useEffect(() => setDraft(prev => {
    if (prev?.scope !== scope) return null
    if (prev.pathKey === pathKey && prev.hostKey === hostKey) return prev
    return { scope, pathKey, hostKey, values: retainedHints(prev, scope, pathKey, hostKey) }
  }), [scope, pathKey, hostKey])
  if (!env) return { fields: null }
  const retained = retainedHints(draft, scope, pathKey, hostKey)
  const values = { ...defaults, ...retained }
  function update(key, value) {
    const next = { ...retained, [key]: value }
    if (defaults && key === 'host_nic') {
      // An address inferred for the old NIC is not a default for a new one.
      const nic = value.trim()
      const match = defaults.host_candidates?.find(row => row.nic === nic)
      if (nic === defaults.host_nic) delete next.host_ip
      else next.host_ip = match?.ips.length === 1 ? match.ips[0] : ''
    } else if (defaults && key === 'array_port') {
      const owner = portController(value)
      if (owner && owner !== controllerLetter(values.controller)) next.controller = owner
    } else if (defaults && key === 'controller') {
      const owner = portController(values.array_port)
      const id = controllerLetter(value)
      if (owner && id && owner !== id) next.array_port = ''
    }
    setDraft({ scope, pathKey, hostKey, values: next })
  }
  const overrides = defaults && routeFields.filter(key => (values[key] || '') !== (defaults[key] || ''))
    .map(key => values[key] || '已清空' + TASK_HINT_FIELDS.find(([field]) => field === key)[1]).join(' · ')
  const fields = TASK_HINT_FIELDS.filter(([, , node]) => !node || env[node])
  const hints = Object.fromEntries(fields.filter(([key]) => values[key]?.trim()).map(([key]) => [key, values[key].trim()]))
  const chosen = values.guides || []
  const count = Object.keys(hints).length + Number(chosen.length > 0)
  const applicable = r => (!r.deployment || r.deployment === (hints.deployment || env.deployment)) &&
    (!r.model || r.model.toLowerCase() === String(hints.array_model || env.array_model || '').trim().toLowerCase()) &&
    (!r.version || r.version === String(hints.firmware_version || env.firmware_version || env.product_version || env.version || '').trim())
  const problems = chosen.map(guide => {
    const selected = guides.rows.find(r => r.digest === guide.digest && r.articleId === guide.articleId)
    return !selected ? '所选版本已不可用' : !applicable(selected) ? '不满足本次条件' : ''
  })
  const blocked = problems.some(Boolean)
  if (chosen.length === 1) {
    hints.team_article_id = chosen[0].articleId
    hints.team_digest = chosen[0].digest
  } else if (chosen.length > 1) {
    hints.team_guides = chosen.map(({ articleId, digest }) => ({ articleId, digest }))
  }
  const group = (role, title) => {
    const rows = fields.filter(([, , node]) => node === role)
    if (!rows.length) return null
    return h('div', { role: 'group', 'aria-label': title, key: title,
      style: { marginTop: 8, borderTop: '1px solid #dce3e9', paddingTop: 8 } },
    h('strong', { style: { fontSize: 13 } }, title),
    h('div', { className: 'pangea-lv-grid', style: { marginTop: 5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))' } },
      rows.map(([key, label, node, placeholder]) => h('label', { key, className: 'pangea-lv-field', style: { minWidth: 0, marginBottom: 0 } },
        h('span', null, label, defaults?.[key] && !Object.hasOwn(retained, key) &&
          h('small', { style: { marginInlineStart: 6, color: '#166455' } }, '已带入')),
        key === 'deployment' ? h('select', {
          'aria-label': label, disabled: Boolean(busy), value: values[key] || '',
          onChange: e => update(key, e.target.value),
        }, h('option', { value: '' }, '未知，不选用形态专属知识'),
        h('option', null, '集中式'), h('option', null, '分布式')) : h(node ? 'input' : 'textarea', {
          'aria-label': label, autoComplete: 'off', disabled: Boolean(busy), placeholder,
          maxLength: node ? 128 : 1000, value: values[key] || '',
          onChange: e => update(key, e.target.value),
        })))))
  }
  return {
    payload: count ? hints : undefined,
    blocked,
    overrides,
    fields: h(embedded ? 'div' : 'details', { key: scope, style: { margin: '6px 0' }, 'data-testid': 'task-hints', onToggle: embedded ? undefined : guides.onToggle },
      h(embedded ? 'div' : 'summary', { style: embedded ? { display: 'flex', gap: 8, flexWrap: 'wrap' } : { cursor: 'pointer', fontWeight: 600 } }, '本次核验条件（选填）',
        h('small', { style: { fontWeight: 400, color: '#5e6773' } }, count ? `已填 ${count} 项` : '留空按需探测'),
        overrides && h('small', { style: { marginInlineStart: 8, color: '#91581c', overflowWrap: 'anywhere' } }, '手动调整 · ' + overrides)),
      overrides && h('button', { type: 'button', className: 'pangea-lv-link', disabled: Boolean(busy),
        onClick: () => setDraft({ scope, pathKey, hostKey, values: commonHints(retained) }) }, '恢复目标路径参数'),
      h('small', null, defaults ? '已带入目标路径，可以修改。' : '仅用于本次任务。', '业务 IP 每栏填一个地址，不带掩码，请避开管理地址。'),
      domain ? h(CaseGuidePicker, { React, domain, guides, chosen, applicable, problems, busy: Boolean(busy),
        change: rows => update('guides', rows) }) : null,
      group('host', '测试主机'), group('array', '存储阵列'), group(null, '业务资源与说明')),
  }
}

const SHOW_VERIFY_EXPERT_UI = true

function receiptBody(h, entry) {
  return h('div', null,
    entry.full_output && h('small', null, Object.values(entry.full_output).some(item => item.state === 'stored')
      ? '这里显示回显摘要。可在执行工作台的「命令记录」中按回执编号查看已保存的全文。'
      : '完整回显未能保存，仅保留以下摘要。'),
    entry.error ? h('div', { className: 'pangea-lv-banner danger' }, entry.error) : null,
    [entry.command, entry.stdout, entry.stderr, entry.body].map((value, i) => value
      ? h('pre', { key: i, className: 'pangea-lv-pre', style: i === 2 ? { color: '#9c2330' } : null },
        typeof value === 'string' ? value : JSON.stringify(value, null, 2)) : null))
}

// Keep each reading tied to its receipt, in gateway order even when the
// worker cites them out of order. Unstructured output stays in the raw view.
function stepReadings(h, step, receipts) {
  const cited = new Set(step.evidence_command_ids)
  const lines = []
  for (const [id, entry] of receipts) {
    if (!cited.has(id) || entry.phase !== 'worker' || entry.blocked || entry.timed_out || entry.error ||
        entry.success === false || (entry.exit_code != null ? entry.exit_code !== 0 : entry.success !== true)) continue
    let reply
    try { reply = JSON.parse(entry.stdout) } catch { continue }
    const data = reply?.data ?? reply
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue
    const values = Object.entries(data).filter(([, value]) => Number.isFinite(value)
      || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 64 && !/[\r\n]/.test(value)))
    if (!values.length) continue
    lines.push(h('div', { key: id }, h('code', null, id), ' · ', values.map(([k, v]) => k + '=' + v).join(' ')))
  }
  return lines.length ? h('div', { 'data-testid': 'step-readings', style: { overflowWrap: 'anywhere', fontSize: 13 } },
    h('strong', null, '设备回执读数'), lines) : null
}

function caseStepAction(target, index) {
  const step = target?.steps?.[index - 1]
  const text = typeof step === 'string' ? step : step?.action
  return typeof text === 'string' ? text : ''
}

function caseVariantLabel(target, row) {
  const index = row?.variant_index ?? target?.variant_index
  if (!Number.isInteger(index)) return ''
  const id = target?.variants?.[target.variant_index != null ? 0 : index]?.variant_id
  return '变体 ' + (index + 1) + (id ? ' · ' + id : '')
}

// Read only the task's pinned snapshot, including historical single-guide tasks.
function taskGuides(task) {
  if (Array.isArray(task.team_knowledge_list) && task.team_knowledge_list.length) return task.team_knowledge_list
  return task.team_knowledge ? [task.team_knowledge] : []
}

function boundGuides(h, task, selectedKeys) {
  const rows = taskGuides(task).filter(row => !selectedKeys || !row.targets ||
    row.targets.some(ref => selectedKeys.includes(ref.target_key)))
  if (!rows.length) return null
  const labels = new Map((task.targets || []).map(t => [t.target_key, t.display_id || t.title || t.target_key]))
  function applied(row) {
    if (!row.targets?.length) return null
    const names = row.targets.map(ref => (labels.get(ref.target_key) || ref.target_key) +
      (ref.variant_index == null ? '' : ' · 变体 ' + (ref.variant_index + 1)))
    return h('small', null, '用于 ' + names.slice(0, 3).join('、') + (names.length > 3 ? ' 等 ' + names.length + ' 项' : ''))
  }
  const mode = task.team_knowledge_selected ? '手动选择' : rows.length > 1 ? '自动组合' : '自动匹配'
  return h('div', { className: 'lv-guides', 'data-testid': 'case-bound-guides' },
    h('div', { className: 'lv-guides-head' }, '本次绑定的团队指南', h('small', null, mode + ' · ' + rows.length + ' 篇')),
    h('ol', null, rows.map(r => h('li', { key: r.digest },
      h('span', null, guideTitle(r), h('small', null, guideScope(r)), applied(r))))))
}

function renderCaseDiagnostics(h, task, receipts, selectedKeys) {
  const references = (task.skill_context || []).filter(row => !selectedKeys || selectedKeys.includes(row.target_key))
  const warnings = task.reference_warnings || []
  const cleanup = task.cleanup?.steps || []
  const post = task.cleanup?.post_check
  const learning = {
    learning: '正在从本次资料学习业务和工具用法',
    candidate: '已生成 Skill，等待独立核验和清理结果',
    unconfirmed: '本次生成的 Skill 未保存供其他任务复用',
    saved: task.skill_generation?.version
      ? `已保存 项目 Skill，同环境版本 ${task.skill_generation.version} 可复用`
      : '已保存 项目 Skill，未指定固件版本，仅本次分析可复用',
    reused: '本次复用了已保存的 项目 Skill',
    skipped: '本次沿用可用的原始资料',
    interrupted: '学习已中止，未保存新 Skill',
  }[task.skill_generation?.status]
  if (!learning && !references.length && !warnings.length && !cleanup.length && !post) return null
  const receipt = id => {
    const entry = receipts.get(id)
    if (!id) return null
    return entry ? h('details', null, h('summary', null, '查看回执 · ' + id), receiptBody(h, entry))
      : h('small', null, id + ' · 未载入原文')
  }
  return h('details', { 'data-testid': 'case-diagnostics' },
    h('summary', null, '本次依据与清理记录' + (warnings.length ? ' · ' + warnings.length + ' 条提醒' : '')),
    learning ? h('p', { 'data-testid': 'case-skill-learning' }, learning) : null,
    warnings.map((warning, i) => h('p', { key: i, className: 'pangea-lv-banner warn' }, warning)),
    references.map((row, index) => h('div', { key: JSON.stringify([row.target_key, index]) },
      h('strong', null, [row.target_key, caseVariantLabel(task.targets?.find(t => t.target_key === row.target_key), row),
        (row.skills || []).join('、')].filter(Boolean).join(' · ')),
      row.scope?.label ? h('div', null, row.scope.label) : null,
      h('ul', null, (row.sources || []).map((source, i) => h('li', { key: i },
        [source.kind, source.location, source.line != null && '第 ' + source.line + ' 行'].filter(Boolean).join(' · '),
        source.sha256 ? h('div', null, h('code', null, 'SHA-256 ' + source.sha256)) : null))))),
    cleanup.length || post ? h('div', null,
      h('strong', null, '任务清理与恢复检查'),
      h('ol', null, cleanup.map((step, index) => h('li', { key: index },
        [step.ok === true ? '已执行' : step.ok === false ? '失败' : '待确认', step.target, step.description, step.error].filter(Boolean).join(' · '),
        receipt(step.command_id)))),
      post ? h('div', null,
        post.process_alive === false ? '未找到原进程' : post.pid_changed ? '进程已变化' : post.process_alive ? '进程存活' : '进程状态未确认',
        receipt(post.command_id)) : null) : null)
}

const effortLabels = new Map([['low', '低'], ['medium', '中'], ['high', '高']])

function effortField(h, value, disabled, onChange) {
  return h('label', { className: 'pangea-lv-field' },
    h('span', null, '执行推理强度'),
    h('select', { 'aria-label': '执行推理强度', value, disabled, onChange: e => onChange(e.target.value) },
      h('option', { value: '' }, '沿用执行器默认'),
      [...effortLabels].map(([id, label]) => h('option', { key: id, value: id }, label))),
    h('small', { className: 'pangea-lv-meta' }, '只影响核验执行，未提供该档位时沿用默认。'))
}

const semanticLabels = {
  hit: '缓存命中', miss: '首次解析并缓存', shared: '复用并发解析', uncached: '未写入缓存',
  fallback: '解析未确认，交给核验 Agent', skipped: '无需语义解析',
}
function semanticCaption(semantic) {
  const source = {local: '本地规则', model: '语义模型', restricted: '访问限制'}[semantic?.route]
  return [source, semanticLabels[semantic?.status]].filter(Boolean).join(' · ')
}

function executionDetails(h, task) {
  const offsets = task.execution_metrics?.offsets_ms || {}
  const diagnostics = task.worker_diagnostics || {}
  const requested = effortLabels.get(diagnostics.verification_effort_requested || task.execution_effort)
  const actual = effortLabels.get(diagnostics.verification_effort_actual)
  const status = diagnostics.verification_effort_status
  const effort = requested && [
    '执行推理强度 · ' + requested,
    status === 'applied' ? '已生效' : status === 'unsupported' ? '执行器未提供该档位，沿用默认'
      : status === 'unconfirmed' ? '未确认生效' : '尚无生效记录',
    actual && actual !== requested && '实际为' + actual,
  ].filter(Boolean).join(' · ')
  const rows = []
  const span = (label, start, end) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) return
    const ms = end - start
    rows.push([label, ms < 1 && ms > 0 ? '< 1 毫秒' : ms < 1000 ? Math.round(ms) + ' 毫秒' : (ms / 1000).toFixed(2) + ' 秒'])
  }
  const parsed = task.case_parse
  const source = ({ analysis: '分析生成', import: '导入', paste: '粘贴', api: '接口' })[task.case_source?.kind]
  span('用例解析（含来源读取）', 0, parsed?.elapsed_ms)
  span('语义处理（含缓存查询）', 0, parsed?.semantic?.elapsed_ms)
  if (parsed?.semantic?.inference_ms > 0) span('语义模型推断', 0, parsed.semantic.inference_ms)
  span('任务启动至预检完成', 0, offsets.preflight_done)
  span('Skill 准备', offsets.learning_start, offsets.learning_end)
  if (task.first_observation?.status === 'applied') span('任务启动至 Skill 首条只读请求', 0, offsets.first_request)
  else if (parsed) span('任务启动至首条业务请求', 0, offsets.first_request)
  span('执行器启动至发出提示', offsets.worker_start, offsets.prompt_sent)
  span('发出提示至首个事件', offsets.prompt_sent, offsets.first_event)
  span('发出提示至首次调用工具', offsets.prompt_sent, offsets.first_tool)
  span('发出提示至首条业务请求', offsets.prompt_sent, offsets.first_request)
  if (!Number.isFinite(offsets.prompt_sent)) span('执行器启动至首条业务请求', offsets.worker_start, offsets.first_request)
  span(task.execution_metrics?.input_read_status === 'failed' ? '首次读取输入资料（失败）' : '首次读取输入资料',
    offsets.input_read_start, offsets.input_read_end)
  span('读取结束至首条业务请求', offsets.input_read_end, offsets.first_request)
  span(task.execution_metrics?.first_receipt_blocked ? '首条业务请求至拦截回执' : '首条业务请求至回执',
    offsets.first_request, offsets.first_receipt)
  span('末轮结束至进程退出', offsets.last_turn_end, offsets.process_exit)
  span(task.execution_metrics?.dispose_failed ? '会话释放（异常）' : '会话释放', offsets.dispose_start, offsets.dispose_end)
  span('环境清理与复查', offsets.cleanup_start, offsets.cleanup_end)
  span('核验全程', 0, offsets.finished)
  if (!rows.length && !effort && !task.learning_model) return null
  return h('details', { 'data-testid': 'lv-execution-details', style: { marginTop: 6, fontSize: 12 } },
    h('summary', { style: { cursor: 'pointer' } }, rows.length ? '执行设置与耗时' : '执行设置记录',
      status === 'unsupported' ? ' · 已沿用默认强度' : status === 'unconfirmed' ? ' · 推理强度未确认' : ''),
    effort ? h('div', null, effort) : null,
    parsed ? h('div', null, (source || '用例') + ' · ' + parsed.count + ' 条用例，' + parsed.candidates + ' 条首读候选') : null,
    parsed?.semantic ? h('div', null, semanticCaption(parsed.semantic)) : null,
    taskGuides(task).length > 0 && h('div', null, '团队指南 · ' + taskGuides(task).length + ' 篇'),
    task.first_observation?.status === 'applied' ? h('div', null, 'Skill 首读回执 · ' + task.first_observation.command_id) : null,
    task.agent_model ? h('div', null, '执行模型 · ' + task.agent_model) : null,
    Number.isSafeInteger(task.execution_metrics?.input?.inline_chars) && Number.isSafeInteger(task.execution_metrics.input.full_chars)
      ? h('div', null, '首轮内联输入 · ' + task.execution_metrics.input.inline_chars + ' 字符，完整输入 ' + task.execution_metrics.input.full_chars + ' 字符')
      : null,
    task.learning_model ? h('div', null, 'Skill 学习模型 · ' + task.learning_model) : null,
    rows.map(([label, duration]) => h('div', { key: label }, label + ' · ', h('strong', null, duration))),
    rows.length > 1 ? h('small', { className: 'pangea-lv-meta' }, '各项按事件间隔计时，部分时段重叠。') : null)
}

function caseProgressText(task) {
  const progress = task.progress
  const stepLabel = progress?.stage !== 'cleanup' && progress?.step_index ? '第 ' + progress.step_index + ' 步' : ''
  const runningTarget = task.targets?.find(t => t.target_key === progress?.target_key) ||
    (task.targets?.length === 1 ? task.targets[0] : null)
  const summary = progress?.message || (task.status === 'preflight' ? '正在核对环境和用例条件' : '正在执行用例，等待业务回执')
  return [task.targets?.length > 1 && (runningTarget?.title || progress?.target_key), caseVariantLabel(runningTarget, progress),
    stepLabel && !summary.includes(stepLabel) && stepLabel, summary,
    stepLabel && caseStepAction(runningTarget, progress.step_index)].filter(Boolean).join(' · ')
}

function caseRecovery(task, rows) {
  const { status, steps, post_check: post, network_check: network } = task.cleanup || {}
  if (status === 'failed' || steps?.some(step => step.ok === false)) return '失败'
  if (network?.status === 'changed') return task.targets?.length > 1 ? '批次结束后网络仍有变化' : '网络仍有变化'
  return !post?.pid_changed && post?.process_alive !== false && (!network || network.status === 'unchanged') &&
    status === 'ok' && rows.length && rows.every(row => row.cleanup_verified === true) ? '已核实' : '未确认'
}

// Keep the outcome visible even when all the evidence is folded. Count actual
// observations (including variants), never treat missing results as passes.
function caseSummary(h, task, keys) {
  const rows = (task.case_results || []).filter(row => keys.includes(row.target_key))
  const countBy = (label, tones) => {
    const counts = new Map()
    for (const row of rows) {
      const title = label(row)
      counts.set(title, (counts.get(title) || 0) + 1)
    }
    return [...counts].map(([title, n]) => h('div', { key: title, 'data-tone': tones?.[title] },
      rows.length > 1 ? n + ' 项' + title : title))
  }
  const recovery = caseRecovery(task, rows)
  const failed = rows.find(row => row.business_outcome === 'not_met')
  const problem = rows.find(row => row.business_outcome !== 'met')
  const reported = new Set(rows.map(row => row.target_key))
  const missing = keys.filter(key => !reported.has(key)).length
  const warning = task.error || (task.cleanup?.post_check?.process_alive === false ? '恢复检查未找到原进程，请核对环境。'
    : task.cleanup?.post_check?.pid_changed ? '恢复检查发现进程已变化，请核对环境。' : networkSummary(task))
  const item = (label, value, tone) => h('div', null, h('span', null, label), h('div', { 'data-tone': tone }, value))
  const reason = failed || problem
  return h('div', { className: 'cv-summary', 'aria-label': '上次核验结果' },
    warning && h('div', { className: 'cv-alert', role: 'alert' }, warning),
    rows.length ? h('div', { className: 'cv-results' },
      item('业务结果', countBy(row => CASE_OUTCOMES[row.business_outcome] || '未决',
        { [CASE_OUTCOMES.met]: 'ok', [CASE_OUTCOMES.not_met]: 'error' }), 'warn'),
      item('覆盖', countBy(row => CASE_COVERAGE[row.coverage?.outcome] || '未证实')),
      item('环境恢复', recovery, recovery === '已核实' ? 'ok' : recovery === '失败' ? 'error' : 'warn'),
      item('风险', '未作判定')) : h('div', { role: 'status' }, task.preflight?.ok === false ? '预检未通过，用例未执行。'
        : '未取得业务结论，环境恢复' + recovery + '。'),
    rows.length > 0 && missing > 0 && h('div', { className: 'cv-alert', role: 'alert' }, missing + ' 条用例未取得结果'),
    reason?.observed_behavior && h('div', { className: 'cv-reason', role: 'status' },
      rows.length > 1 && (task.targets?.find(t => t.target_key === reason.target_key)?.title || reason.target_key) + ' · ',
      reason.observed_behavior))
}

// Historical records need their own selection. A click must never open the
// current run's receipt with the same local command number.
function AttemptRecord({ React, task, transcript, scope, selectedKeys, historical }) {
  const h = React.createElement
  const [focus, setFocus] = React.useState(null)
  const replay = React.useRef(null)
  React.useLayoutEffect(() => {
    if (!focus || !replay.current) return
    replay.current.open = true
    replay.current.scrollIntoView?.({ block: 'nearest' })
  }, [focus])
  return h('div', { className: 'cv-panel' },
    h('style', null, casePanelCss),
    h(CaseJournal, { React, task, transcript, scope, selectedKeys, historical, onReceipt: id => setFocus({id}) }),
    renderCaseAttempt(h, task, transcript, selectedKeys),
    h('details', { ref: replay }, h('summary', null, '本次命令回放'),
      h(CasePlayback, { key: focus?.id || '', React, task, transcript, scope, renderReceipt: receiptBody,
        pageSize: TRANSCRIPT_PAGE_SIZE, focus })))
}

// A case reports business, coverage and restoration independently. There is no
// implicit risk verdict, even when all business expectations are satisfied.
function renderCaseAttempt(h, task, transcript, selectedKeys = null) {
  const active = ACTIVE_STATUSES.has(task.status)
  const results = (task.case_results || []).filter(row => !selectedKeys || selectedKeys.includes(row.target_key))
  const receipts = new Map((transcript || []).filter(row => !row.session_id || row.session_id === task.id)
    .map(row => [row.command_id, row]))
  const post = task.cleanup?.post_check
  const failed = task.cleanup?.status === 'failed' || task.cleanup?.steps?.some(step => step.ok === false)
  const changed = post?.pid_changed || post?.process_alive === false
  const wiring = verificationWiring(h, task.environment?.network, null, task.task_hints)
  return h('div', { className: 'pangea-case-attempt', 'data-testid': 'case-attempt',
    style: wiring && !active ? { marginTop: 12, borderTop: '1px solid #dce3e9', paddingTop: 10 } : undefined },
    selectedKeys && active ? null : h('div', { role: 'status', className: selectedKeys ? 'cv-last' : undefined }, h('strong', null, taskStatusLabel(task)),
      ' · ', [task.environment?.name || '环境未记录', task.environment?.host_ip, task.environment?.array_ip].filter(Boolean).join(' · '),
      task.created_at ? ' · ' + new Date(task.created_at).toLocaleString() : '',
      active ? ' · ' + caseProgressText(task) : ''),
    selectedKeys ? executionDetails(h, task) : null,
    wiring && !active && task.environment.network.paths
      ? h('details', { style: { marginTop: 5 } },
        h('summary', { style: { cursor: 'pointer' } }, '核验时的路径 · ',
          [task.task_hints?.host_nic || task.environment.network.paths.target.host_nic || task.environment.network.paths.target.host_physical_nic,
            task.task_hints?.array_port || task.environment.network.paths.target.array_port].filter(Boolean).join(' → ')), wiring)
      : wiring,
    networkRecovery(h, task.cleanup?.network_check),
    boundGuides(h, task, selectedKeys),
    task.error ? h('div', { role: 'alert', className: 'pangea-lv-banner danger' }, task.error) : null,
    changed ? h('div', { role: 'alert', className: 'pangea-lv-banner warn' },
      post.process_alive === false ? '恢复检查未找到原进程，请核对环境。' : '恢复检查发现进程已变化，请核对环境。') : null,
    !active && !results.length ? h('p', null, failed ? '环境恢复失败，未取得业务结论。' :
      task.preflight?.ok === false ? '预检未通过，用例未执行。' : '未取得业务结论，环境恢复未确认。') : null,
    results.map(row => {
      const target = task.targets?.find(t => t.target_key === row.target_key)
      const variant = caseVariantLabel(target, row)
      const variantIndex = row.variant_index ?? target?.variant_index
      const recovery = caseRecovery(task, [row])
      const showReason = selectedKeys && row.business_outcome !== 'met' && row.observed_behavior
      const notes = [!showReason && row.observed_behavior, row.coverage?.observation, row.notes].filter(Boolean)
        .map((text, i) => h('div', { key: i }, text))
      const steps = row.steps || []
      const ids = [...new Set([...(row.evidence_command_ids || []), ...(row.coverage?.evidence_command_ids || []),
        ...steps.flatMap(step => step.evidence_command_ids || [])])]
      const scoped = new Map([...receipts].filter(([, entry]) =>
        (!entry.target_key || entry.target_key === (row.execution_target_key || row.target_key)) &&
        (entry.variant_index == null || entry.variant_index === variantIndex)))
      return h('section', { key: JSON.stringify([row.target_key, variantIndex]),
        'aria-label': ['业务核验结果', row.target_key, variant].filter(Boolean).join(' ') },
        results.length > 1 || variant ? h('strong', null, [target?.title || row.target_key, variant].filter(Boolean).join(' · ')) : null,
        h('div', { className: 'pangea-lv-strip', style: { margin: '8px 0' } },
          h('span', { 'data-tone': row.business_outcome === 'met' ? 'ok' : row.business_outcome === 'not_met' ? 'error' : 'warn' }, '业务 · ' + (CASE_OUTCOMES[row.business_outcome] || '未决')),
          h('span', null, '覆盖 · ' + (CASE_COVERAGE[row.coverage?.outcome] || '未证实')),
          h('span', { style: recovery !== '已核实' ? { color: '#9c2330' } : undefined }, '环境恢复 · ' + recovery),
          h('span', null, '风险 · 未作判定')),
        showReason && h('div', { className: 'cv-reason' }, row.observed_behavior),
        !selectedKeys && notes,
        h('details', null, h('summary', null, '步骤与依据 · ' + ids.length + ' 条回执'),
          selectedKeys && notes,
          h('small', null, [task.run_id, row.target_key, task.id].join(' · ')),
          steps.map(step => h('div', { key: step.step_index, style: { margin: '12px 0' } },
            h('strong', null, '第 ' + step.step_index + ' 步 ' + caseStepAction(target, step.step_index)),
            h('br'), step.observation, ' ', h('small', null, step.evidence_command_ids?.join('、')),
            stepReadings(h, step, scoped))),
          ids.map(id => {
            const entry = scoped.get(id)
            if (!entry) return h('div', { key: id }, id + ' · 未载入原文')
            return h('details', { key: id }, h('summary', null, id + ' · ' + (RECEIPT_PHASES[entry.phase] || '实录')), receiptBody(h, entry))
          })))
    }),
    renderCaseDiagnostics(h, task, receipts, selectedKeys))
}

// Reading a case is independent of device access. Only a host-configured
// semantic provider and an approved domain opt in to preparation on selection.
export function createCaseVerificationPanel(React) {
  const h = React.createElement
  function Session({ cwd, dataRoot, runId, cases, selectionCount, variantIndex, onVariant, settings, setSettings, onEnvironment, onReload }) {
    const keys = cases.map(item => item.target_key)
    const firstKey = keys[0]
    const batch = keys.length > 1
    const scope = { cwd, data_root: dataRoot, run_id: runId }
    const query = new URLSearchParams({ ...scope, action: 'case_status', target_key: firstKey })
    if (variantIndex != null) query.set('variant_index', String(variantIndex))
    const statusUrl = LIVE_API + '?' + query.toString()
    const [snapshot, setSnapshot] = React.useState(null)
    const [readError, setReadError] = React.useState('')
    const [failure, setFailure] = React.useState('')
    const [busy, setBusy] = React.useState('')
    const [revision, setRevision] = React.useState(0)
    const { envId, instructions, provider, model } = settings
    const [section, setSection] = React.useState('')
    const [focus, setFocus] = React.useState(null)
    const outputScope = new URLSearchParams({ cwd, data_root: dataRoot }).toString() + '&'
    const panelId = React.useId()
    const editing = section === 'settings'
    const [models, setModels] = React.useState({ status: 'idle' })
    const [preparation, setPreparation] = React.useState(null)
    const preparing = React.useRef('')
    const [past, setPast] = React.useState(null)
    const writing = React.useRef(false)
    const reload = () => setRevision(n => n + 1)
    const changed = cases[0].hash && snapshot?.case_hash && cases[0].hash !== snapshot.case_hash
    const current = changed ? null : snapshot?.task
    const jumpReceipt = id => {
      setFocus({ id, task: current.id })
      setSection('commands')
    }
    React.useLayoutEffect(() => {
      if (section === 'commands' && focus?.task && focus.task === current?.id) {
        document.getElementById(panelId + 'commands')?.scrollIntoView?.({ block: 'nearest' })
      }
    }, [focus, section, current?.id])
    const active = ACTIVE_STATUSES.has(current?.status)
    const loaded = snapshot?.revision === revision && !readError
    const environments = snapshot?.environments || []
    const networks = snapshot?.networks || []
    const available = networks.length + environments.length
    const network = useVerificationNetwork(React, { environmentId: envId, network: networks.find(n => n.id === envId),
      environments, busy, refresh: reload, request: apiRequest, error: snapshot?.network_error, compact: true })
    const selected = network.env || environments.find(env => env.id === envId) || (!envId && available === 1 ? environments[0] : null)
    const domain = cases[0]?.domain?.trim?.()
    const hints = useTaskHints(React, selected, [cwd, dataRoot, runId, keys, current?.id], busy, network,
      domain && cases.every(c => c.domain === domain) ? domain : '', section === 'conditions' && loaded && !active)
    const chooseEnvironment = networks.length || environments.length > 1 || (environments.length && !selected)
    const holder = environmentHolder(snapshot?.locks, selected)
    const [acceptedTarget, acceptTarget] = React.useState('')
    const warning = !active && !network.issue && current && selected &&
      reviewTarget(current.environment || { id: current.environment_id }, selected, network.payload?.network_selection)
    const proposed = warning && JSON.stringify([current.id, selected.id, selected.host?.ip, selected.array?.ip,
      selected.updated_at, network.payload?.network_selection])
    const checkTarget = proposed && proposed !== acceptedTarget
    const discovery = useAgentDiscovery(React, loaded && !active && statusUrl, {
      initial: snapshot?.providers,
      onResult: providers => setSnapshot(previous => ({ ...previous, providers })),
    })
    const providers = discovery.providers.filter(agentReady)
    const providerId = (providers.find(p => p.id === provider) || providers[0])?.id || ''
    const selectedModel = providerId === provider ? model : ''
    const learningModel = providerId === provider ? settings.learningModel : ''
    const effort = providerId === provider ? settings.effort : ''
    const missingHash = cases.some(item => !item.hash)
    const modelState = analysisExecutionState({ provider_id: providerId, agent_model: selectedModel }, providers, models, cwd)
    const catalogLoaded = models.status === 'ready' && models.provider_id === providerId && models.cwd === cwd
    const learningMissing = learningModel && catalogLoaded &&
      !models.catalog?.models?.some(m => m.id === learningModel)
    const matchesBatch = task => !batch || (task?.targets?.length === keys.length && cases.every(c =>
      task.targets.some(t => t.target_key === c.target_key && t.case_hash === c.hash && t.variant_index == null)))
    const matchesCase = (task, hash) => task?.run_id === runId && task.mode === 'case' &&
      task.targets?.some(t => t.target_key === firstKey && t.case_hash === hash && (t.variant_index ?? null) === variantIndex)

    React.useEffect(() => {
      if (changed) onReload?.()
    }, [changed])

    React.useEffect(() => {
      if (!editing || !providerId) return
      return loadAnalysisAgentModels({ providerId, cwd, onState: setModels })
    }, [editing, providerId, cwd, revision])

    // A late GET cannot roll the visible state back across a start or stop.
    React.useEffect(() => {
      if (busy) return
      const controller = new AbortController()
      const { signal } = controller
      let timer
      let envData
      let pending
      async function read() {
        try {
          // The Run and its history are stable during an attempt. Poll just
          // the live task, then reconcile the source once the attempt ends.
          if (pending) {
            const params = new URLSearchParams({ cwd, data_root: dataRoot, verify_id: pending.id, view: 'case-live' })
            const detail = await apiRequest(LIVE_API + '?' + params, { signal })
            if (signal.aborted || writing.current) return
            if (detail.task?.id !== pending.id || !matchesCase(detail.task, pending.hash)) {
              throw new Error('核验记录与当前用例不一致，请刷新后重试。')
            }
            setSnapshot(prev => ({ ...prev, ...detail }))
            setReadError('')
            if (ACTIVE_STATUSES.has(detail.task.status)) {
              timer = setTimeout(read, 850)
              return
            }
            pending = null
          }
          const [res, env] = await Promise.all([
            apiRequest(statusUrl, { signal }),
            envData || apiRequest(verificationEnvironmentsUrl, { signal }),
          ])
          if (signal.aborted || writing.current) return
          envData = env
          if (!res.case_hash) throw new Error('未取得用例版本，请刷新后重试。')
          let task = res.task
          if (task && !matchesCase(task, res.case_hash)) {
            throw new Error('核验记录与当前用例不一致，请刷新后重试。')
          }
          // A selection can include cases with unrelated earlier attempts.
          // Never display the first case's prior result as the whole batch.
          const previous = !matchesBatch(task) && res.history?.find(t => matchesBatch(t) && matchesCase(t, res.case_hash))
          if (previous) {
            const params = new URLSearchParams({ cwd, data_root: dataRoot, verify_id: previous.id, view: 'case-live' })
            const detail = await apiRequest(LIVE_API + '?' + params, { signal })
            if (signal.aborted || writing.current) return
            if (detail.task?.id === previous.id && matchesCase(detail.task, res.case_hash) && matchesBatch(detail.task)) {
              task = detail.task
              res.transcript = detail.transcript
            }
          }
          const relevant = matchesBatch(task)
          setSnapshot({ ...res, task: relevant ? task : null, environments: env.environments,
            networks: env.networks, network_error: env.network_error,
            locks: res.locks || env.locks, revision })
          setReadError('')
          if (relevant && ACTIVE_STATUSES.has(task?.status)) {
            pending = { id: task.id, hash: res.case_hash }
            timer = setTimeout(read, 850)
          }
        } catch (error) {
          if (signal.aborted || writing.current) return
          setReadError(error.message)
          if (pending) timer = setTimeout(read, 2000)
        }
      }
      void read()
      return () => { controller.abort(); clearTimeout(timer) }
    }, [statusUrl, busy, revision])

    // Only the first selected case can initiate a pre-read. Debounce
    // navigation. Starting while preparation is active joins the same work.
    const prepareKey = JSON.stringify([statusUrl, snapshot?.case_hash])
    const canPrepare = Boolean(loaded && snapshot?.semantic_preparation && !changed &&
      !missingHash && !busy && !active && !instructions.trim())
    React.useEffect(() => {
      if (!canPrepare || preparing.current === prepareKey) return
      const timer = setTimeout(async () => {
        preparing.current = prepareKey
        setPreparation({key:prepareKey, text:'正在提前解析首条用例，不连接设备…'})
        try {
          const data = await apiRequest(LIVE_API, {method:'POST', body:JSON.stringify({
            action:'prepare_case', ...scope, target_key:firstKey, expected_content_hash:snapshot.case_hash,
            ...(variantIndex != null ? {variant_index:variantIndex} : {}),
          })})
          if (preparing.current !== prepareKey || data.case_hash !== snapshot.case_hash) return
          setPreparation({key:prepareKey, text:'用例预解析 · ' + semanticCaption(data.semantic) +
            ' · ' + (data.elapsed_ms >= 1000 ? (data.elapsed_ms / 1000).toFixed(2) + ' 秒' : data.elapsed_ms + ' 毫秒')})
        } catch {
          if (preparing.current === prepareKey) setPreparation({key:prepareKey, text:'预解析未完成，启动核验时重新检查。'})
        }
      }, 400)
      return () => clearTimeout(timer)
    }, [canPrepare, prepareKey])

    const submit = async () => {
      if (writing.current || (active ? current.cancelling : actionBlocked)) return
      const body = active ? { action: 'cancel', cwd, data_root: dataRoot, verify_id: current.id } : {
        action: 'start_case', ...scope, environment_id: selected.id, provider_id: providerId, agent_model: selectedModel,
        ...(effort ? { execution_effort: effort } : {}),
        ...(learningModel ? { learning_model: learningModel } : {}),
        ...network.payload, task_hints: hints.payload,
        ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        ...(batch ? { target_keys: keys, expected_content_hashes: Object.fromEntries(cases.map(c => [c.target_key, c.hash])) }
          : { target_key: firstKey, expected_content_hash: snapshot.case_hash }),
        ...(variantIndex != null ? { variant_index: variantIndex } : {}),
      }
      writing.current = true
      setBusy(body.action)
      setSection('')
      setPast(null)
      setFailure('')
      try {
        await apiRequest(LIVE_API, { method: 'POST', body: JSON.stringify(body) })
        if (!active) network.remember?.()
      } catch (error) {
        // An interrupted response may have followed a successful launch.
        // Reconcile with the server before offering a new attempt. Never replay.
        setFailure(error.message)
      } finally {
        writing.current = false
        reload()
        setBusy('')
      }
    }
    const loadPast = async id => {
      setPast({ id })
      try {
        const params = new URLSearchParams({ cwd, data_root: dataRoot, verify_id: id })
        const res = await apiRequest(LIVE_API + '?' + params)
        if (res.task?.id !== id || !matchesCase(res.task, snapshot.case_hash) || !matchesBatch(res.task)) throw new Error('该记录与当前用例不符。')
        setPast(value => value?.id === id ? { id, ...res } : value)
      } catch (error) {
        setPast(value => value?.id === id ? { id, error: error.message } : value)
      }
    }
    const history = (snapshot?.history || []).filter(t => t.id && t.id !== current?.id && matchesCase(t, snapshot.case_hash) && matchesBatch(t))
    const modelBlocked = (editing || catalogLoaded) && !modelState.ready
    const actionBlocked = !loaded || !selected || network.issue || checkTarget || holder || !providerId || changed || missingHash ||
      hints.blocked || learningMissing || modelBlocked
    const envLabel = env => environments.some(other => other !== env && other.name === env.name)
      ? [env.name, env.host?.ip, env.array?.ip, env.id].filter(Boolean).join(' · ') : env.name || env.id
    const extras = selected && [formatEndpointDataSummary(selected.host), formatEndpointDataSummary(selected.array)].filter(Boolean)
    const configure = loaded && !active && !available
    const confirm = loaded && checkTarget
    const previousEnv = confirm && environments.find(env => env.id === (current.environment?.id || current.environment_id))
    const restore = current?.environment && previousEnv && previousEnv.id !== selected.id && !reviewTarget(current.environment, previousEnv)
    const stopping = busy === 'cancel' || (active && current.cancelling)
    const action = stopping ? '正在停止并清理…' : busy ? '正在启动…' :
      active ? (current.targets?.length > 1 ? '停止整批并清理（' + current.targets.length + ' 条）' : '停止并清理')
        : configure ? '配置测试环境' : confirm ? '确认本次目标' : batch || selectionCount > 1 ? '核验所选 ' + keys.length + ' 条' : current ? '再次核验' : '开始核验'
    const alert = (message, control) => h('div', { className: 'cv-alert', role: 'alert' },
      h('span', null, message), control)
    const secondary = (label, handler, disabled = false) => h('button', { type: 'button', className: 'lv-btn',
      disabled: Boolean(busy || disabled), onClick: handler }, label)
    const processModel = current && liveProcess(current)
    const [status, tone] = active ? [current.cancelling ? '正在清理' : processModel.title || taskStatusLabel(current), 'live']
      : readError ? ['读取失败', 'error'] : !loaded ? ['正在读取', 'live'] : configure ? ['未配置环境', 'warn']
      : confirm ? ['待确认', 'warn'] : changed ? ['用例已变更', 'warn'] : missingHash ? ['核对版本中', 'live']
      : holder ? ['环境占用', 'warn'] : !selected ? ['待选环境', 'warn'] : actionBlocked ? ['待处理', 'warn']
      : current ? [taskStatusLabel(current), liveIssue(current) || networkSummary(current) ? 'warn' : ''] : ['就绪', 'ok']
    const form = loaded && !active
    const variants = !active && !batch && cases[0].variants?.length > 0
    const settingsForm = form && providerId && selected && h(React.Fragment, null,
        h('div', { className: 'pangea-lv-grid' },
          h('label', { className: 'pangea-lv-field' }, '用例执行器',
            h('select', { 'aria-label': '用例执行器', value: providerId, disabled: Boolean(busy),
              onChange: e => setSettings({ ...settings, provider: e.target.value, model: '', learningModel: '', effort: '' }) },
              providers.map(p => h('option', { key: p.id, value: p.id }, p.label || p.id)))),
          h('label', { className: 'pangea-lv-field' }, '用例执行模型',
            h('select', { 'aria-label': '用例执行模型', value: selectedModel, disabled: Boolean(busy),
              onChange: e => setSettings({ ...settings, provider: providerId, model: e.target.value, learningModel, effort }) },
              h('option', { value: '' }, '默认模型'),
              selectedModel && catalogLoaded && !modelState.ready && h('option', { value: selectedModel, disabled: true }, '原模型不可用，请重新选择'),
              models.catalog?.models?.map(m => h('option', { key: m.id, value: m.id }, m.label || m.id)))),
          effortField(h, effort, Boolean(busy), value => setSettings({ ...settings, provider: providerId, model: selectedModel, learningModel, effort: value })),
          h('label', { className: 'pangea-lv-field' }, 'Skill 学习模型',
            h('select', { 'aria-label': 'Skill 学习模型', value: learningModel, disabled: Boolean(busy) || !models.catalog,
              onChange: e => setSettings({ ...settings, provider: providerId, model: selectedModel, effort, learningModel: e.target.value }) },
              h('option', { value: '' }, '跟随用例执行模型'),
              learningMissing ? h('option', { value: learningModel, disabled: true }, '原模型不可用，请重新选择') : null,
              models.catalog?.models?.map(m => h('option', { key: m.id, value: m.id }, m.label || m.id))))),
        modelState.ready && h('small', null, modelState.message),
        h('label', { className: 'pangea-lv-field' }, '本次附加约束（可选）',
          h('textarea', { value: instructions, onChange: e => setSettings({ ...settings, instructions: e.target.value }) })))
    const parseInfo = ['basic','not_granted'].includes(snapshot?.semantic_mode)
      ? h('div', {className:'pangea-lv-meta','data-testid':'case-parse-mode'},
          snapshot.semantic_mode === 'basic' ? '基础解析 · 未配置可用的语义预读工具或模型' : '基础解析 · 当前业务域未配置语义预读') : null
    const preparationInfo = canPrepare && preparation?.key === prepareKey &&
      h('div', { role: 'status', className: 'pangea-lv-meta', 'data-testid': 'case-preparation' }, preparation.text)
    const attemptHistory = h(React.Fragment, null,
      history.length ? history.map(entry =>
        h('button', { key: entry.id, type: 'button', className: 'pangea-lv-link', onClick: () => void loadPast(entry.id) },
          [entry.created_at ? new Date(entry.created_at).toLocaleString() : '', entry.environment?.name, entry.id].filter(Boolean).join(' · ')))
        : h('span', null, '暂无其他核验记录'),
      past?.task ? h(AttemptRecord, { key: past.task.id, React, task: past.task, transcript: past.transcript,
        selectedKeys: keys, scope: outputScope, historical: true }) : past?.error ? h('p', { role: 'alert' }, past.error)
        : past ? h('span', { role: 'status' }, '正在读取记录…') : null)
    const tools = [
      form && hints.fields && ['conditions', '核验条件', 'list', h(React.Fragment, null,
        extras?.length ? h('small', null, extras.join(' · ')) : null, hints.fields, parseInfo, preparationInfo)],
      settingsForm && ['settings', '执行设置', 'filter', settingsForm],
      current && [active ? 'operations' : 'evidence', active ? '操作详情' : '核验依据', active ? 'list' : 'book',
        h(React.Fragment, null,
          section === (active ? 'operations' : 'evidence') && processTrack(React, processModel,
            { kind: 'live', monitor: true, stale: Boolean(readError), task: current, transcript: snapshot.transcript }),
          renderCaseAttempt(h, current, snapshot.transcript, keys))],
      current && ['commands', '命令回放', 'terminal', () => h(CasePlayback, {
        key: current.id + '/' + (focus?.id || ''), React, task: current, transcript: snapshot.transcript,
        renderReceipt: receiptBody, pageSize: TRANSCRIPT_PAGE_SIZE, scope: outputScope,
        focus: focus?.task === current.id ? focus : null,
      })],
      !changed && (selected || current || history.length) && ['history', '历史记录', 'time', attemptHistory],
    ]
    return h('section', { 'aria-label': '用例真机核验', 'data-testid': 'case-verification', className: 'pangea-lv cv-panel' },
      h('style', null, LV_CSS + casePanelCss),
      h('div', { className: 'cv-row' },
        h('div', { className: 'cv-title' }, deskIcon(h, 'host', 21), '真机核验',
          h('span', { className: 'cv-state', role: 'status', 'data-tone': tone }, status)),
        h('button', { type: 'button', className: 'lv-btn cv-primary ' + (active ? 'danger' : 'primary'),
          disabled: Boolean(busy || stopping || (!active && !configure && !confirm && actionBlocked)),
          onClick: event => {
            // A double click on confirm must not also launch (or cancel) a run.
            if (event.detail > 1) return
            if (configure) onEnvironment()
            else if (confirm) acceptTarget(proposed)
            else void submit()
          } },
        deskIcon(h, active ? 'stop' : configure ? 'add' : confirm ? 'checked' : 'play'), action)),
      active && caseProgress(React, current, processModel, caseProgressText(current)),
      current && h(CaseJournal, { key: current.id, React, task: current, transcript: snapshot.transcript,
        scope: outputScope, selectedKeys: keys, onReceipt: jumpReceipt }),
      (form && available > 0) || variants ? h('div', { className: 'cv-fields' },
        form && available > 0 && (chooseEnvironment ? h('label', { className: 'pangea-lv-field' }, '测试环境',
          h('select', { 'aria-label': '本次核验环境', value: selected?.id || '', disabled: Boolean(busy),
            onChange: e => { acceptTarget(''); setSettings({ ...settings, envId: e.target.value }) } },
          h('option', { value: '' }, '请选择测试环境'), verificationOptions(h, environments, networks, envLabel)))
          : h('div', { className: 'pangea-lv-field' }, '测试环境', h('div', { className: 'cv-single' }, envLabel(selected)))),
        variants ? h('label', { className: 'pangea-lv-field' }, '参数变体',
          h('select', { 'aria-label': '核验参数变体', value: variantIndex ?? '', disabled: Boolean(busy),
            onChange: e => onVariant(e.target.value === '' ? null : Number(e.target.value)) },
            h('option', { value: '' }, '全部变体（' + cases[0].variants.length + '）'),
            cases[0].variants.map((variant, i) => h('option', { key: i, value: i },
              (i + 1) + ' · ' + (variant.variant_id || variant.input || '参数变体'))))) : null) : null,
      active ? caseEndpoints(h, current.environment) : form && !network.env && caseEndpoints(h, selected),
      form && network.fields,
      confirm && alert([warning, '上次使用 ' + (current.environment?.name || current.environment_id || '未记录'),
        current.environment?.host_ip || current.environment?.host?.ip, current.environment?.array_ip || current.environment?.array?.ip].filter(Boolean).join(' · '),
        restore && secondary('恢复原选择', () => { acceptTarget(''); setSettings({ ...settings, envId: previousEnv.id }) })),
      form && holder && alert(holder.activity ? holder.activity + ' 正在使用当前环境，请稍后重试或选择其他环境。' : '当前环境正在使用，请稍后重试或选择其他环境。'),
      form && hints.blocked && section !== 'conditions' && alert('团队指南不再适用，请在核验条件中重新选择。', secondary('调整条件', () => setSection('conditions'))),
      form && hints.overrides && section !== 'conditions' && alert('已手动调整路径参数 · ' + hints.overrides, secondary('检查参数', () => setSection('conditions'))),
      form && learningMissing && alert('原 Skill 学习模型不可用，请重新选择。', !editing && secondary('选择模型', () => setSection('settings'))),
      form && modelBlocked && !learningMissing && alert(modelState.message, !editing && secondary('选择模型', () => setSection('settings'))),
      form && !providerId && alert(discovery.message, secondary('重新检测', discovery.refresh, discovery.loading)),
      (readError || failure) && alert(readError || failure),
      (changed || missingHash || readError || failure || holder || (loaded && (!available || !providerId || (envId && !selected))))
        && h('div', { className: 'cv-actions' },
          (changed || missingHash || readError || failure) && secondary('刷新原用例', onReload),
          (readError || failure || holder || !available || !providerId || (envId && !selected)) && secondary('重新读取状态', reload)),
      !hints.fields && preparationInfo,
      current && !active && !confirm && h(React.Fragment, null,
        (warning || !selected) && h('div', { className: 'cv-last' }, '上次核验 · ',
          [current.environment?.name || current.environment_id || '环境未记录', current.environment?.host_ip, current.environment?.array_ip].filter(Boolean).join(' · ')),
        caseSummary(h, current, keys)),
      caseDisclosures(h, panelId, section, key => { setFocus(null); setSection(key) }, tools))
  }
  return function CaseVerificationPanel(props) {
    const [variant, setVariant] = React.useState(props.initialVariant ?? null)
    const [settings, setSettings] = React.useState({ envId: '', instructions: '', provider: props.defaultProviderId,
      model: props.defaultAgentModel || '', learningModel: '', effort: '' })
    return h(Session, { ...props, key: variant ?? 'all', settings, setSettings, variantIndex: variant,
      onVariant: index => { props.onVariant?.(index); setVariant(index) } })
  }
}

// The worker supplies a draft. These fields are edited only during review.
function exclusionReview(h, item, target, transcript, update) {
  const trace = item.hit_trace
  const cited = new Set(item.evidence_command_ids || [])
  const commands = transcript.filter(c => cited.has(c.command_id) && !c.blocked && (!c.phase || c.phase === 'worker')
    && (!c.target_key || c.target_key === item.target_key))
  const field = (label, control) => h('label', { className: 'pangea-lv-field' }, h('span', null, label), control)
  const selectReceipt = (label, id, select) => {
    const current = commands.find(c => c.command_id === id)
    return h('div', null, field(label, h('select', {
      'aria-label': label, value: id || '', onChange: e => select(e.target.value),
    }, h('option', { value: '' }, '选择已引用的实测回执'), commands.map(c =>
      h('option', { key: c.command_id, value: c.command_id }, c.command_id + (c.target ? ' · ' + c.target : ''))))),
    current ? h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 130, overflow: 'auto' } },
      [current.stdout, current.stderr, current.body].filter(Boolean).join('\n') || '回执没有输出') : null)
  }
  const checkbox = (label, text, checked, change) => h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', margin: '8px 0' } },
    h('input', { type: 'checkbox', 'aria-label': label, checked, onChange: e => change(e.target.checked) }), text)
  const options = [['', '请选择本次观测结果'], ['met', '有有效样本，业务达到预期'], ['expected_rejection', '操作按预期被业务拒绝'],
    ['no_completion', '有请求在途，完成数为零'], ['no_load', '未下发业务'], ['missing_sample', '缺少有效采样'], ['mismatch', '实际结果不符合预期']]
  const returns = requestReturnSummary(target?.steps)
  const setTrace = patch => update({ hit_trace: { ...trace, ...patch } })
  return h('fieldset', { style: { minWidth: 0, border: '1px solid #d5dbe3', borderRadius: 8, margin: '12px 0' } },
    h('legend', null, '排除依据'),
    item.request_binding ? h('p', { 'aria-label': '已归档的对应关系' }, bindingSummary(item.request_binding)) : null,
    h('p', null, '核对同一请求的命中和返回。多笔请求请摘录完整编号、预期和实际结果。缺少采样时保留待确认，目标未触发时请选择桩未命中。'),
    !returns && target?.execution_readiness === 'unknown'
      ? h('p', null, '用例依据待核实。逐笔返回需要用例预期或对应命中中的独立预置值，不能只用人工登记。') : null,
    returns ? h('div', { 'aria-label': '用例逐笔预期', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, returns) : null,
    target?.steps?.some(step => step?.request_states)
      ? h('p', null, '请在同一命令的同一输出中按实测顺序记录 seq、步骤号 step（均从 1 起）、request_id 和 status。等待 pending、取消 cancelled 需 has_value=false，完成 completed 需 actual。') : null,
    target?.point_ids?.length ? h('p', null, '本用例桩点 · ' + target.point_ids.join('、')) : null,
    checkbox('独立命中轨迹', '计数未落盘，引用独立执行轨迹', Boolean(trace),
      checked => update({ hit_trace: checked ? { point_id: target?.point_ids?.length === 1 ? target.point_ids[0] : '' } : undefined })),
    trace ? h('div', null,
      selectReceipt('命中轨迹回执', trace.command_id, command_id => setTrace({ command_id, quote: '' })),
      field('命中桩点', h('input', { 'aria-label': '命中桩点', value: trace.point_id || '', onChange: e => setTrace({ point_id: e.target.value }) })),
      field('命中轨迹原文', h('textarea', { 'aria-label': '命中轨迹原文', placeholder: '摘录包含桩点编号和执行事件的原文', value: trace.quote || '', onChange: e => setTrace({ quote: e.target.value }) }))) : null,
    selectReceipt('业务结果回执', item.business_command_id, business_command_id => update({ business_command_id, business_quote: '', business_outcome: '' })),
    field('业务结果原文', h('textarea', { 'aria-label': '业务结果原文', placeholder: '请摘录业务结果。观察现象已逐字引用时可留空。',
      value: item.business_quote || '', onChange: e => update({ business_quote: e.target.value }) })),
    field('业务核对结果', h('select', { 'aria-label': '业务核对结果', value: item.business_outcome || '',
      onChange: e => update({ business_outcome: e.target.value }) }, options.map(([value, text]) => h('option', { key: value, value }, text)))),
    checkbox('恢复已核对', '已核对清理和业务恢复情况', Boolean(item.cleanup_verified), cleanup_verified => update({ cleanup_verified })))
}

function needsReview(item) {
  const trace = item.hit_trace
  return item.verdict === 'excluded' && (!item.business_command_id || !['met', 'expected_rejection'].includes(item.business_outcome)
    || !item.cleanup_verified || !item.observed_behavior?.trim()
    || (trace ? !trace.command_id || !trace.point_id?.trim() || !trace.quote?.trim() : !item.hits?.trim()))
}

export function createLiveVerificationWorkspace(React) {
  const h = React.createElement

  // The package list shows the latest result across environments. A selected
  // machine must never inherit another target's deployment or verification.
  function packageForTarget(item, environmentId, targetKey, network) {
    if (!environmentId || !item.environments?.length) return item
    const rows = item.environments.filter(row => row.environment_id === environmentId)
    const selection = network?.network_selection
    const ambiguous = rows.length > 1 || selection?.host || selection?.array
    const match = targetKey ? rows.find(row => row.target_key === targetKey) : !ambiguous && rows[0]
    return { ...item, deployment: match?.deployment, verification: match?.verification,
      progress_unavailable: item.progress_unavailable || Boolean(rows.length && !targetKey && ambiguous) }
  }

  function LinkedTransfer({ source, store, selection, querySuffix, item, environmentId, targetKey }) {
    const [busy, setBusy] = React.useState(false)
    const [result, show] = React.useState({})
    const { environment_id, network, key } = selection || {}
    const submit = async register => {
      const [run_id, task] = key.startsWith('build:') ? [] : key.replace(/^task:/, '').split('\0')
      setBusy(true)
      // Do not let the periodic refresh hide our own exclusive read.
      store.stop()
      try {
        const data = await apiRequest(LIVE_API, { method: 'POST', body: JSON.stringify({
          ...Object.fromEntries(new URLSearchParams(querySuffix)), ...network,
          action: register ? 'register-deployment' : 'check-burn',
          environment_id, run_id, fault_injection_task_id: task,
          fault_injection_build_id: source.build_id, build_package: source,
          ...(register && { confirmed: true, target_key: result.checked.target_key }),
        }) })
        const receipt = register ? data.deployment : data.checked
        if (!receipt?.target_key || receipt.environment_id !== environment_id ||
            (register && receipt.target_key !== result.checked.target_key) ||
            ['request_id', 'build_id', 'job_id', 'package_id', 'package_sha256'].some(name => receipt[name] !== source[name]))
          throw new Error('复核回执不匹配，请刷新后重试。')
        show(data)
      } catch (error) { show({ error: error.message }) }
      finally { setBusy(false); store.retry() }
    }
    const disabled = busy || selection?.disabled || !environment_id || store.disabled
    const checked = !busy && result.checked
    const canCheck = selection && item.state === 'ready' && item.path && !item.in_use
    const progress = packageForTarget(item, environment_id || environmentId,
      result.checked?.target_key || result.deployment?.target_key || targetKey, network)
    return h('div', { className: 'bp-panel bp-linked' },
      h(PackageTransfer, { React, item: progress, linked: true,
        store: busy ? { ...store, busy: true, disabled: true } : store }),
      (canCheck || busy) && h('div', { className: 'bp-line bp-burn' },
        !environment_id && h('span', { className: 'bp-note' }, '请先选择目标真机环境'),
        !busy && result.error && h('span', { role: 'alert' }, result.error),
        checked && h('strong', { role: 'status' }, '烧包前复核通过'),
        checked && h('span', null, '请手工烧包，完成后再登记部署。'),
        !busy && result.deployment && h('span', { role: 'status' }, '已登记人工部署 · ' + (result.deployment.environment_name || environment_id)),
        !busy && !checked && !result.error && !result.deployment && environment_id &&
          h('span', null, '复核文件和构建版本，不会自动部署。'),
        h('div', { className: 'bp-line bp-actions' },
          h('button', { type: 'button', className: checked ? 'bp-secondary' : 'bp-primary', disabled, onClick: () => submit(false) },
            busy ? '正在复算 SHA-256…' : checked ? '重新复核' : '烧包前复核'),
          checked && h('button', { type: 'button', className: 'bp-primary', disabled, onClick: () => submit(true) },
            '确认已部署至 ' + (checked.environment_name || environment_id)))))
  }

  function LinkedPackage({ source, visible, querySuffix, selection, environmentId, targetKey }) {
    const store = useBuildPackages(React, {
      scope: Object.fromEntries(new URLSearchParams(querySuffix)), buildId: source.build_id,
      visible: visible && Boolean(source.request_id),
    })
    if (source.state === 'conflict') return h('p', { className: 'pangea-lv-banner warn' },
      '融合任务的登记信息不一致。可继续核验，结果会保留在本次核验中，不自动回填到各包。')
    if (source.manual) return h('p', { className: 'pangea-lv-banner', style: { overflowWrap: 'anywhere' } },
      '手工登记包 · ' + (source.package_id || '未提供包号') + (source.package_sha256 ? ' · SHA-256 ' + source.package_sha256 : ' · 未提供摘要'))
    const item = !store.error && store.data?.packages.find(row => row.build_id === source.build_id && row.request_id === source.request_id &&
      row.package_id === source.package_id && row.package_sha256 === source.package_sha256 &&
      source.job_id && row.job_id === source.job_id)
    return h('section', { className: 'bp-ui', 'aria-label': '关联构建包', style: { marginBlock: 16 } },
      h('style', null, buildPackagesStyle),
      item ? h(LinkedTransfer, {
        key: JSON.stringify([item.id, item.state, item.verified_at, item.in_use, source.request_id, selection?.environment_id, selection?.network]),
        source, store, item, querySuffix, selection, environmentId, targetKey,
      }) : h('div', { className: 'bp-panel' },
        h('div', { className: 'bp-line' },
          h('strong', null, '关联构建包 · ' + source.package_id),
          h('span', null, source.job_id || source.request_id),
          h('span', null, '仅核对来源，不自动部署'),
          h('button', { type: 'button', className: 'bp-actions', disabled: store.busy, onClick: store.retry }, '刷新包状态')),
        store.error ? h('span', { role: 'alert' }, store.error)
          : h('span', { className: 'bp-note' }, !store.data ? '正在读取构建包…' : '未找到匹配的本地包，可继续核验已部署的环境。'),
        h('details', null, h('summary', null, '核对包版本'),
          h('code', null, '请求编号 · ' + source.request_id),
          h('code', null, 'SHA-256 · ' + source.package_sha256))))
  }
  const ManualTopology = createManualTopology(React, apiRequest)
  let sequence = 0
  const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' })
  function shortDate(value) {
    const date = value ? Date.parse(value) : NaN
    return Number.isFinite(date) ? dayFormat.format(date) : ''
  }

  // Each pane owns its request. Replacing a read cancels its predecessor, and
  // the next poll is scheduled only after the previous body has been consumed.
  function useRead(url, accept, pollMs = 0) {
    const [state, setState] = React.useState({})
    const current = React.useRef(null)
    const handler = React.useRef(accept)
    handler.current = accept
    const refresh = React.useCallback(async () => {
      if (!url) return
      current.current?.abort()
      const controller = new AbortController()
      current.current = controller
      const ticket = ++sequence
      setState(prev => ({ url, ready: prev.url === url && prev.ready, updated: prev.url === url ? prev.updated : null, loading: true }))
      try {
        const data = await apiRequest(url, { signal: controller.signal })
        if (controller.signal.aborted) return
        handler.current(data, ticket)
        setState({ url, ready: true, loading: false, updated: new Date() })
      } catch (reason) {
        if (!controller.signal.aborted) setState(prev => ({
          ...prev, loading: false, error: reason instanceof Error ? reason.message : String(reason),
        }))
      }
    }, [url])
    React.useEffect(() => {
      void refresh()
      return () => current.current?.abort()
    }, [refresh])
    React.useEffect(() => {
      if (!url || state.url !== url || !pollMs || state.loading) return
      const timer = setTimeout(refresh, pollMs)
      return () => clearTimeout(timer)
    }, [refresh, url, state, pollMs])
    return { ...(state.url === url ? state : { loading: !!url }), refresh }
  }

  function readMessage(read, title, showLoading = true) {
    if (read.error) return h('div', { role: 'alert', className: 'pangea-lv-banner danger' },
      h('span', null, title + '读取失败。' + (read.ready ? '显示上次数据。' : '') + read.error),
      h('button', { type: 'button', className: 'lv-btn', onClick: read.refresh }, '重试'))
    return showLoading && read.loading && !read.ready
      ? h('p', { role: 'status', className: 'pangea-lv-meta' }, '正在读取' + title + '…') : null
  }

  function refreshIfStale(read) {
    if (!read.loading && (read.error || !read.updated || Date.now() - read.updated.getTime() >= 1000)) void read.refresh()
  }

  const useQueueScroll = (table, active) => {
    const element = React.useRef(null)
    const saved = React.useRef(0)
    const page = table.position
    React.useLayoutEffect(() => {
      saved.current = 0
      if (element.current) element.current.scrollTop = 0
    }, [page])
    React.useLayoutEffect(() => {
      if (active && element.current) element.current.scrollTop = saved.current
    }, [active])
    // Reveal cross-page links once, without interrupting scroll on background refresh.
    const reveal = React.useRef(false)
    React.useLayoutEffect(() => {
      if (!active || !reveal.current || !element.current) return
      const row = element.current.querySelector('tr[aria-selected=true]')
      if (!row) return
      reveal.current = false
      row.scrollIntoView?.({ block: 'nearest' })
    })
    return {
      bind: { ref: element, onScroll: e => { saved.current = e.currentTarget.scrollTop } },
      revealSelection: () => { reveal.current = true },
    }
  }

  function useTable(rows, match, identify) {
    const [search, setSearch] = React.useState('')
    const [filter, setFilter] = React.useState('')
    const [page, setPage] = React.useState(1)
    const [selectedId, pick] = React.useState('')
    const query = search.trim().toLowerCase()
    const results = filter || query ? rows.filter(row => match(row, filter, query)) : rows
    const pages = Math.max(1, Math.ceil(results.length / 20))
    // A deep link may precede the first response. Find its page by ID on
    // every refresh until the user changes the search, filter or page.
    const index = selectedId && identify ? results.findIndex(row => identify(row) === selectedId) : -1
    const current = index < 0 ? Math.min(page, pages) : Math.floor(index / 20) + 1
    const goTo = value => { pick(''); setPage(value) }
    const select = value => { setFilter(value); goTo(1) }
    const controls = (title, placeholder, options) => h('div', { className: 'pangea-lv-tools' },
      h('div', { className: 'vd-search' }, deskIcon(h, 'search', 16),
        h('input', { type: 'search', value: search, 'aria-label': '搜索' + title, placeholder,
          onChange: e => { setSearch(e.target.value); goTo(1) } })),
      h('select', { value: filter, 'aria-label': title + '状态筛选', onChange: e => select(e.target.value) },
        h('option', { value: '' }, '全部状态'),
        options.map(([key, label]) => h('option', { key, value: key }, label))),
      (filter || query) ? h('button', { type: 'button', className: 'lv-btn', onClick: () => { setSearch(''); select('') } }, '清空筛选') : null)
    const pager = results.length > 0 && (pages > 1 || filter || query) ? h('div', { className: 'pangea-lv-page' },
      h('span', { className: 'pangea-lv-meta' }, '共 ' + results.length + ' 条 · 第 ' + current + ' / ' + pages + ' 页'),
      pages > 1 ? h(React.Fragment, null,
        h('button', { type: 'button', className: 'lv-btn', disabled: current <= 1, onClick: () => goTo(current - 1) }, '上一页'),
        h('button', { type: 'button', className: 'lv-btn', disabled: current >= pages, onClick: () => goTo(current + 1) }, '下一页')) : null) : null
    const locate = id => {
      setSearch('')
      setFilter('')
      pick(id)
    }
    return { controls, pager, locate, pick, selectedId, selected: results[index],
      position: JSON.stringify([current, search, filter]), rows: results.slice((current - 1) * 20, current * 20) }
  }

  const seriesOptions = Object.keys(verificationDeviceArt)
  // Display names can change independently of the saved device_series key.
  const seriesName = series => verificationDeviceArt[series]?.label || series
  function productPhoto(kind, series, compact = false) {
    const specified = seriesOptions.includes(series)
    const example = kind === 'host' ? '2288H' : 'OceanStor'
    const art = verificationDeviceArt[specified ? series : example]
    const caption = (specified ? '系列示例' : '未指定系列，示例') + ' · ' + art.model
    return h('div', { className: 'lv-device-art', title: caption },
      h('img', { alt: compact ? '' : caption, decoding: 'async', src: art.src }))
  }

  // Keep requests, drafts and historical detail bound to one data root.
  return function LiveVerificationWorkspace(props) {
    return h(Workspace, { ...props, key: JSON.stringify([props.cwd, props.dataRoot, Boolean(props.standaloneEnvironments)]) })
  }

  function Workspace({
    cwd = '',
    dataRoot = '',
    ExecutionDesk = null,
    draft = null,
    onConsumeDraft = null,
    visible = true,
    onOpenInjection = null,
    standaloneEnvironments = false,
    onOpenEnvironment = null,
    onOpenVerification = null,
    defaultProviderId = '',
    defaultAgentModel = '',
  }) {
    const markRow = useDeskMarker(React, 'top')
    const markTab = useDeskMarker(React, 'left')
    const [tab, setTab] = React.useState(standaloneEnvironments ? 'environments' : ExecutionDesk && !draft?.requestId ? 'desk' : 'tasks')
    const [networkLocate, setNetworkLocate] = React.useState(null)
    const [deviceLocate, setDeviceLocate] = React.useState(null)
    const [environmentPane, setEnvironmentPane] = React.useState(
      ['view_environment', 'configure_environment'].includes(draft?.mode) && !draft?.environmentId?.startsWith?.('network:') ? 'devices' : 'networks')
    const manual = tab === 'environments'
    const [deskTask, setDeskTask] = React.useState(null)
    const [backToDesk, setBackToDesk] = React.useState(false)
    const showingDesk = tab === 'desk'
    const [subView, setSubView] = React.useState('list') // 'list' | 'create' | 'detail'
    const newVerification = () => {
      setBackToDesk(showingDesk)
      setTab('tasks')
      setSubView('create')
    }
    const [detailTab, setDetailTab] = React.useState('verdicts') // 'verdicts' | 'transcript' | 'checks'
    const [selectedVerdictIdx, setSelectedVerdictIdx] = React.useState(0)
    const [focusedCmdId, setFocusedCmdId] = React.useState('')
    const [tasks, setTasks] = React.useState([])
    const [locks, setLocks] = React.useState({})
    const [verifyEngine, setVerifyEngine] = React.useState(null)
    const [packEditing, setPackEditing] = React.useState(false)
    const [packDirInput, setPackDirInput] = React.useState('')
    const [officialPackDirInput, setOfficialPackDirInput] = React.useState('')
    const [officialGitUrlInput, setOfficialGitUrlInput] = React.useState('')
    const [officialGitBranchInput, setOfficialGitBranchInput] = React.useState('')
    const [trainerSessions, setTrainerSessions] = React.useState([])
    const [trainerDrawerOpen, setTrainerDrawerOpen] = React.useState(false)
    const [activeTrainerSessionId, setActiveTrainerSessionId] = React.useState('')
    const [trainerMessages, setTrainerMessages] = React.useState([])
    const [trainerContext, setTrainerContext] = React.useState(null)
    const [trainerRunning, setTrainerRunning] = React.useState(false)
    const [trainerInput, setTrainerInput] = React.useState('')
    const [trainerBusy, setTrainerBusy] = React.useState(false)
    const [environments, setEnvironments] = React.useState([])
    const [networks, setNetworks] = React.useState([])
    const [networkError, setNetworkError] = React.useState('')
    const [fiTasks, setFiTasks] = React.useState([])
    const [fiBuilds, setFiBuilds] = React.useState([])
    const [analysisRuns, setAnalysisRuns] = React.useState([])
    const [runCandidates, setRunCandidates] = React.useState({ run_id: '', risks: [], test_cases: [], loading: false })
    const [selectedDirectKeys, setSelectedDirectKeys] = React.useState([])
    const [activeTask, setActiveTask] = React.useState(null)
    const [detailId, setDetailId] = React.useState('')
    const [transcript, setTranscript] = React.useState([])
    const [transcriptFilter, setTranscriptFilter] = React.useState('all')
    const [transcriptPage, setTranscriptPage] = React.useState(1)
    const [verdictDrafts, setVerdictDrafts] = React.useState([])
    const verdictEdits = React.useRef(false)
    const [cardPreview, setCardPreview] = React.useState(null)
    React.useEffect(() => { setCardPreview(null) }, [activeTask?.id, activeTask?.updated_at, selectedVerdictIdx])
    const [syncToFi, setSyncToFi] = React.useState(true)
    const [casePreview, setCasePreview] = React.useState(null)
    const [createForm, setCreateForm] = React.useState({
      case_keys: null,
      name: '', mode: 'fault_injection', environment_id: '', fault_injection_key: '',
      run_id: '', fault_injection_task_id: '', fault_injection_build_id: '',
      target_process: '', target_pid: '', target_binary: '', knowledge_pack_dir: '',
      direct_target_key: '', direct_target_title: '', instructions: '',
      provider_id: defaultProviderId || '', agent_model: defaultAgentModel || '', execution_effort: '',
    })
    const [modelState, setModelState] = React.useState({ status: 'idle' })
    const [modelRefresh, setModelRefresh] = React.useState(0)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [notice, setNotice] = React.useState('')

    const querySuffix = React.useMemo(() => {
      const params = new URLSearchParams()
      if (cwd) params.set('cwd', cwd)
      if (dataRoot) params.set('data_root', dataRoot)
      return params.toString()
    }, [cwd, dataRoot])

    const urlFor = (view, params = {}) => {
      const query = new URLSearchParams(querySuffix)
      if (view) query.set('view', view)
      for (const [key, value] of Object.entries(params)) query.set(key, value)
      return LIVE_API + '?' + query
    }
    const lastLocks = React.useRef(0)
    const lastDetail = React.useRef(new Map())
    const acceptLocks = (value, ticket) => {
      if (!value || ticket < lastLocks.current) return
      lastLocks.current = ticket
      setLocks(value)
    }
    const acceptTask = (task, ticket) => {
      // Keep only rows changed during a concurrent summary read.
      lastDetail.current.set(task.id, ticket)
      const { id, name, status, mode, created_at, updated_at, run_id, fault_injection_task_id, fault_injection_build_id } = task
      const check = task.cleanup?.network_check
      const row = { id, name, status, mode, created_at, updated_at, run_id, fault_injection_task_id, fault_injection_build_id,
        environment: { id: task.environment?.id || task.environment_id, name: task.environment?.name || task.environment_name,
          host_ip: task.environment?.host_ip, array_ip: task.environment?.array_ip, device_selection: task.environment?.device_selection,
          host_series: task.environment?.host_series, array_series: task.environment?.array_series },
        execution_stage: task.execution_stage, cancelling: task.cancelling, failure_stage: task.failure_stage, error: task.error, not_met_count: unmetCases(task),
        cleanup: task.cleanup ? { status: task.cleanup.status, post_check: task.cleanup.post_check,
          ...(check && { network_check: { status: check.status, checked: check.checked, unknown: check.unknown } }) } : undefined,
        pending_sync_count: pendingCount(task), outcome_summary: String(taskOverview(task)).slice(0, 240), progress: task.progress }
      setTasks(prev => prev.some(item => item.id === task.id)
        ? prev.map(item => item.id === task.id ? row : item)
        : [row, ...prev])
    }
    const counts = React.useMemo(() => {
      const result = { active: 0, archive: 0, pending: 0, failed: 0 }
      for (const task of tasks) {
        if (ACTIVE_STATUSES.has(task.status)) result.active++
        if (awaitingArchive(task)) result.archive++
        if (pendingCount(task)) result.pending++
        if (liveIssue(task)) result.failed++
      }
      return result
    }, [tasks])
    const viewingDetail = tab === 'tasks' && subView === 'detail'
    const creating = tab === 'tasks' && subView === 'create'
    // The execution desk reads its own task list while mounted.
    const summaryRead = useRead(visible && !showingDesk && !manual ? urlFor('summary') : null, (data, ticket) => {
      if (!Array.isArray(data.tasks)) throw new Error('核验任务列表格式异常。')
      const newer = new Set()
      for (const [id, stamp] of lastDetail.current) {
        if (stamp > ticket) newer.add(id)
        else lastDetail.current.delete(id)
      }
      setTasks(prev => newer.size ? [
        ...prev.filter(row => newer.has(row.id)), ...data.tasks.filter(row => !newer.has(row.id)),
      ] : data.tasks)
      acceptLocks(data.locks, ticket)
    }, !viewingDetail && counts.active ? 1500 : 0)
    const environmentRead = useRead(visible && !showingDesk && !manual ? verificationEnvironmentsUrl : null, (data, ticket) => {
      if (!Array.isArray(data.environments)) throw new Error('环境列表格式异常。')
      setEnvironments(data.environments)
      setNetworks(data.networks || [])
      setNetworkError(data.network_error || '')
      acceptLocks(data.locks, ticket)
    }, creating ? 1500 : 0)
    const showEnvironments = () => setTab('environments')
    const showTasks = () => {
      setTab('tasks')
      if (subView === 'list') refreshIfStale(summaryRead)
    }
    const expertRead = useRead(visible && !standaloneEnvironments && SHOW_VERIFY_EXPERT_UI ? urlFor('expert') : null, data => {
      if (data.verify_engine) {
        const engine = data.verify_engine
        setVerifyEngine(engine)
        setPackDirInput(prev => prev || engine.pack_dir || engine.default_knowledge_pack_dir || '')
        setOfficialPackDirInput(prev => prev || engine.official_pack_dir || '')
        setOfficialGitUrlInput(prev => prev || engine.official_git_url || '')
        setOfficialGitBranchInput(prev => prev || engine.official_git_branch || '')
      }
      if (Array.isArray(data.trainer_sessions)) {
        setTrainerSessions(data.trainer_sessions)
        if (data.trainer_sessions.length) setActiveTrainerSessionId(prev => prev || data.trainer_sessions[0].session_id)
      }
    })
    const injectionRead = useRead(visible && creating && createForm.mode === 'fault_injection'
      ? '/api/pangea-companion/fault-injection?view=all' + (querySuffix ? '&' + querySuffix : '') : null, data => {
      if (!Array.isArray(data.tasks) || !Array.isArray(data.builds)) throw new Error('打桩列表格式异常。')
      const sources = verificationInjectionSources(data.tasks, data.builds)
      setFiTasks(sources.tasks)
      setFiBuilds(sources.builds)
    })
    const runRead = useRead(visible && creating && createForm.mode === 'direct_risk' ? urlFor('run-candidates') : null, data => {
      if (!Array.isArray(data.runs)) throw new Error('分析任务列表格式异常。')
      setAnalysisRuns(data.runs)
    })
    const requestedSource = React.useRef(null)
    const detailRead = useRead(visible && viewingDetail && detailId && !busy ? urlFor('', { verify_id: detailId }) : null,
      (data, ticket) => {
        const task = data.task
        if (task?.id !== detailId) throw new Error('核验记录与所选任务不一致。')
        const source = task.confirmed_verdicts?.length ? task.confirmed_verdicts : (task.draft_verdicts || [])
        const link = requestedSource.current
        if (link?.caseKeys?.length || link?.faultInjectionTaskId || link?.faultInjectionBuildId) {
          const matches = (task.targets || []).filter(target =>
            (!link.runId || (target.source_run_id || task.run_id) === link.runId) &&
            (!link.faultInjectionTaskId || (target.source_fi_task_id || task.fault_injection_task_id) === link.faultInjectionTaskId) &&
            (!link.caseKeys?.length || (target.case_key || target.target_key) === link.caseKeys[0]))
          if (!matches.length || (link.caseKeys?.length && matches.length !== 1) ||
            (link.faultInjectionBuildId && task.fault_injection_build_id !== link.faultInjectionBuildId)) {
            throw new Error('该核验记录与来源打桩任务、构建或用例不匹配，请返回来源核对。')
          }
          const index = source.findIndex(verdict => matches.some(target => target.target_key === verdict.target_key))
          if (index < 0 && (source.length || !ACTIVE_STATUSES.has(task.status))) {
            throw new Error('当前归档中没有找到该来源的核验结论，请返回来源核对。')
          }
          if (index >= 0) {
            setSelectedVerdictIdx(index)
            requestedSource.current = null
          }
        }
        setActiveTask(task)
        setTranscript(Array.isArray(data.transcript) ? data.transcript : [])
        acceptLocks(data.locks, ticket)
        acceptTask(task, ticket)
        setVerdictDrafts(prev => (verdictEdits.current && prev[0]?._verify_id === task.id)
          ? prev
          : source.map(v => ({ ...v, _verify_id: task.id })))
      }, ACTIVE_STATUSES.has(activeTask?.status) ? 1500 : 0)

    const openDetail = (id, initial = null, source = null) => {
      setBackToDesk(showingDesk && !source)
      requestedSource.current = source
      verdictEdits.current = false
      setError('')
      setNotice('')
      setTab('tasks')
      setPreviewTaskId(id)
      setDetailId(id)
      setActiveTask(initial)
      setTranscript([])
      setTranscriptPage(1)
      setTranscriptFilter('all')
      setFocusedCmdId('')
      setVerdictDrafts([])
      setSelectedVerdictIdx(0)
      setDetailTab('verdicts')
      setSubView('detail')
      if (viewingDetail && id === detailId) void detailRead.refresh()
    }
    const returnToList = () => {
      if (backToDesk) setTab('desk')
      setSubView('list')
      setDetailId('')
      setActiveTask(null)
      setTranscript([])
      setError('')
    }

    const candidateRun = creating && createForm.mode === 'direct_risk' && createForm.run_id
    const candidateRead = useRead(visible && candidateRun ? urlFor('run-candidates', { run_id: candidateRun }) : null, data => {
      if (data.run_id !== candidateRun || !Array.isArray(data.risks) || !Array.isArray(data.test_cases)) {
        throw new Error('候选项与所选分析任务不一致。')
      }
      setRunCandidates({ run_id: candidateRun, risks: data.risks, test_cases: data.test_cases })
    })
    React.useEffect(() => {
      setSelectedDirectKeys([])
      setRunCandidates({ run_id: '', risks: [], test_cases: [] })
    }, [candidateRun])

    const caseQuery = React.useMemo(() => {
      if (!createForm.case_keys) return ''
      const params = new URLSearchParams(querySuffix)
      params.set('view', 'case-scope')
      params.set('run_id', createForm.run_id)
      params.set('fault_injection_task_id', createForm.fault_injection_task_id)
      params.set('fault_injection_build_id', createForm.fault_injection_build_id)
      for (const key of createForm.case_keys) params.append('case_key', key)
      return params.toString()
    }, [querySuffix, createForm.case_keys, createForm.run_id, createForm.fault_injection_task_id, createForm.fault_injection_build_id])
    React.useEffect(() => {
      setCasePreview(null)
      if (!caseQuery) return
      let cancelled = false
      apiRequest(`/api/pangea-companion/live-verification?${caseQuery}`)
        .then(data => { if (!cancelled) setCasePreview({ query: caseQuery, data }) })
        .catch(reason => { if (!cancelled) setCasePreview({ query: caseQuery, error: reason.message }) })
      return () => { cancelled = true }
    }, [caseQuery])
    const preview = casePreview?.query === caseQuery ? casePreview : null
    const [linked, setLinked] = React.useState(null)
    const packageQuery = (() => {
      const key = createForm.fault_injection_key
      if (!visible || !creating || createForm.mode !== 'fault_injection' || caseQuery || !key) return null
      if (key.startsWith('build:')) return urlFor('build-package', { fault_injection_build_id: key.slice(6) })
      const [run, task] = key.replace(/^task:/, '').split('\0')
      return run && task ? urlFor('build-package', { run_id: run, fault_injection_task_id: task,
        fault_injection_build_id: createForm.fault_injection_build_id || '' }) : null
    })()
    const packageRead = useRead(packageQuery, data => setLinked({ query: packageQuery, source: data.build_package }))
    const linkedPackage = caseQuery ? preview?.data?.build_package
      : packageRead.ready && !packageRead.error && linked?.query === packageQuery && linked?.source
    const lastDraftReq = React.useRef(0)
    React.useEffect(() => {
      if (!visible || !draft?.requestId || draft.requestId === lastDraftReq.current) return
      const environmentRequest = draft.mode === 'configure_environment' || draft.mode === 'view_environment'
      if (standaloneEnvironments && !environmentRequest) return
      lastDraftReq.current = draft.requestId
      setBackToDesk(false)
      if (environmentRequest) {
        if (draft.mode === 'view_environment' && !draft.environmentId) setError('缺少要查看的环境编号。')
        else openEnvironment(draft.environmentId, draft.device_selection, draft.requestId)
        onConsumeDraft?.(draft.requestId)
        return
      }
      if (draft.mode === 'view_verification' && draft.verifyId) {
        openDetail(draft.verifyId, null, draft)
        onConsumeDraft?.(draft.requestId)
        return
      }
      setTab('tasks')
      setSubView('create')
      if (draft.mode === 'network_path') {
        setCreateForm(prev => ({ ...prev, environment_id: draft.environmentId,
          wiring: { ...draft.wiring, requestId: draft.requestId, id: draft.environmentId } }))
        onConsumeDraft?.(draft.requestId)
        return
      }
      setSelectedDirectKeys([])
      const fiKey = draft.faultInjectionBuildId
        ? `build:${draft.faultInjectionBuildId}`
        : (draft.runId && draft.faultInjectionTaskId ? `task:${draft.runId}\0${draft.faultInjectionTaskId}` : '')
      setCreateForm(prev => ({
        ...prev,
        wiring: null,
        mode: draft.mode === 'direct_risk' ? 'direct_risk' : 'fault_injection',
        run_id: draft.runId || '',
        fault_injection_task_id: draft.faultInjectionTaskId || '',
        fault_injection_build_id: draft.faultInjectionBuildId || draft.taskBuildId || '',
        fault_injection_key: fiKey,
        case_keys: fiKey.startsWith('task:') && draft.caseKeys?.length ? draft.caseKeys : null,
        instructions: '',
        name: draft.name || '',
        direct_target_key: draft.targets?.[0]?.target_key || '',
        direct_target_title: draft.targets?.[0]?.title || '',
      }))
      onConsumeDraft?.(draft.requestId)
    }, [draft, onConsumeDraft, standaloneEnvironments, visible])

    const discovery = useAgentDiscovery(React, visible && creating && cwd, { auto: true })
    const { providers } = discovery

    React.useEffect(() => {
      if (!discovery.available) return
      const usable = providers.filter(agentReady)
      setCreateForm(prev => {
        if (prev.provider_id && usable.some(p => p.id === prev.provider_id)) return prev
        let remembered = ''
        try { remembered = window.localStorage?.getItem('pangea.acp-provider.v1') ?? '' } catch { /* storage unavailable */ }
        const preferred = [defaultProviderId, remembered, usable[0]?.id].find(id => id && usable.some(p => p.id === id)) || ''
        if (preferred === prev.provider_id) return prev
        return { ...prev, provider_id: preferred, agent_model: preferred === defaultProviderId ? (defaultAgentModel || '') : '', execution_effort: '' }
      })
    }, [providers, defaultProviderId, defaultAgentModel])

    const providerRegistered = providers.some(p => p.id === createForm.provider_id && agentReady(p))

    React.useEffect(() => {
      if (!visible || tab !== 'tasks' || subView !== 'create' || !createForm.provider_id || !providerRegistered) {
        setModelState({ status: 'idle' })
        return undefined
      }
      return loadAnalysisAgentModels({
        providerId: createForm.provider_id,
        cwd,
        onState: setModelState,
      })
    }, [visible, tab, subView, createForm.provider_id, providerRegistered, providers, cwd, modelRefresh])

    const modelCatalog = modelState.provider_id === createForm.provider_id && modelState.cwd === cwd && modelState.status === 'ready' ? modelState.catalog : null
    const catalogModels = Array.isArray(modelCatalog?.models) ? modelCatalog.models : []
    const effectiveAgentModel = createForm.agent_model && modelCatalog && !catalogModels.some(m => m.id === createForm.agent_model)
      ? ''
      : createForm.agent_model
    const modelSelection = analysisExecutionState(
      { provider_id: createForm.provider_id, agent_model: effectiveAgentModel },
      providers,
      modelState,
      cwd,
    )

    const network = useVerificationNetwork(React, { environmentId: createForm.environment_id, network: networks.find(n => n.id === createForm.environment_id), handoff: createForm.wiring,
      environments, busy, refresh: environmentRead.refresh, request: apiRequest, error: networkError })
    const selectedEnv = network.env || environments.find(e => e.id === createForm.environment_id)
    const fiSource = createForm.mode === 'fault_injection' && fiTasks.find(t => 'task:' + t.run_id + '\0' + t.id === createForm.fault_injection_key)
    const sourceIssue = fiSource ? pointVerificationIssue(fiSource, createForm.fault_injection_build_id)
      : createForm.mode === 'fault_injection' && fiBuilds.find(b => 'build:' + b.id === createForm.fault_injection_key)?.issue
    const hints = useTaskHints(React, selectedEnv, [querySuffix, subView, lastDraftReq.current,
      createForm.mode, createForm.run_id, createForm.fault_injection_key], busy, network)
    const handleStartVerification = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        if (sourceIssue) throw new Error(sourceIssue)
        if (network.issue) throw new Error(network.issue)
        if (!selectedEnv) throw new Error('请选择目标真机环境')
        if (!modelSelection.ready) throw new Error(modelSelection.message || '请先确认可用的执行 Agent 与模型')
        let payload = {
          action: 'start',
          cwd,
          data_root: dataRoot || undefined,
          name: createForm.name.trim(),
          mode: createForm.mode,
          environment_id: createForm.environment_id,
          ...network.payload, task_hints: hints.payload,
          provider_id: createForm.provider_id,
          agent_model: modelSelection.model,
          ...(createForm.execution_effort ? { execution_effort: createForm.execution_effort } : {}),
          target_process: createForm.target_process.trim(),
          target_pid: createForm.target_pid.trim(),
          target_binary: createForm.target_binary.trim(),
          knowledge_pack_dir: createForm.knowledge_pack_dir.trim(),
          instructions: createForm.instructions.trim(),
        }
        if (createForm.mode === 'fault_injection') {
          const rawKey = createForm.fault_injection_key || ''
          if (rawKey.startsWith('build:')) {
            const buildId = rawKey.slice('build:'.length).trim()
            if (!buildId) throw new Error('请选择一个已就绪/已推送的融合出包或打桩任务')
            payload = { ...payload, fault_injection_build_id: buildId }
          } else {
            const normalized = rawKey.startsWith('task:') ? rawKey.slice('task:'.length) : rawKey
            const [runId, taskId] = normalized.split('\0')
            if (!runId || !taskId) throw new Error('请选择一个已就绪/已推送的融合出包或打桩任务')
            const version = fiSource?.point_state?.revised && fiSource.point_state.build_id
            payload = { ...payload, run_id: runId, fault_injection_task_id: taskId, fault_injection_build_id: createForm.fault_injection_build_id || version || undefined }
            if (createForm.case_keys) payload.case_keys = createForm.case_keys
          }
        } else {
          const candidateMap = new Map()
          for (const item of runCandidates.risks) candidateMap.set(item.target_key, { target_key: item.target_key, title: item.title || item.target_key, kind: 'risk' })
          for (const item of runCandidates.test_cases) candidateMap.set(item.target_key, { target_key: item.target_key, title: item.title || item.target_key, kind: 'test_case' })
          const targets = selectedDirectKeys.map(k => candidateMap.get(k)).filter(Boolean)
          const manualKey = createForm.direct_target_key.trim()
          if (manualKey && !targets.some(t => t.target_key === manualKey)) {
            targets.push({ target_key: manualKey, title: createForm.direct_target_title.trim() || manualKey, kind: 'risk' })
          }
          if (!targets.length) throw new Error('请选择至少一个待核验风险/用例，或手动填写风险编号（如 R-CONC-001）')
          payload = {
            ...payload,
            run_id: createForm.run_id || undefined,
            targets,
          }
        }
        const res = await apiRequest('/api/pangea-companion/live-verification', { method: 'POST', body: JSON.stringify(payload) })
        network.remember?.()
        const stamp = ++sequence
        acceptLocks(res.locks, stamp)
        acceptTask(res.task, stamp)
        if (ExecutionDesk) {
          setDeskTask({ id: res.task.id, run_id: res.task.run_id })
          setSubView('list')
          setTab('desk')
        } else {
          openDetail(res.task.id, res.task)
          setNotice('已启动真机核验（正在执行 Stage-0 在位预检）')
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const acceptMutation = result => {
      const stamp = ++sequence
      acceptLocks(result.locks, stamp)
      if (!result.task || result.task.id !== activeTask?.id) return
      acceptTask(result.task, stamp)
      setActiveTask(previous => previous?.id === result.task.id ? result.task : previous)
    }
    const handleCancelActive = async () => {
      if (!activeTask?.id) return
      setBusy(true); setError('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({ action: 'cancel', cwd, data_root: dataRoot || undefined, verify_id: activeTask.id }),
        })
        acceptMutation(res)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const handleRetrySync = async () => {
      if (busy || !activeTask?.sync_revision) return
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({ action: 'retry-sync', cwd, data_root: dataRoot || undefined,
            verify_id: activeTask.id, sync_revision: activeTask.sync_revision }),
        })
        acceptMutation(res)
        if (!res.task.pending_sync_targets?.length) setNotice('已补回填，原归档时间保持不变。')
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const handleConfirmVerdicts = async () => {
      if (!activeTask?.id) return
      setBusy(true); setError(''); setNotice('')
      try {
        const verdicts = verdictDrafts.map(({ _verify_id, ...rest }) => rest)
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'confirm',
            cwd,
            data_root: dataRoot || undefined,
            verify_id: activeTask.id,
            verdicts,
            sync_to_fault_injection: Boolean(syncToFi && activeTask.status !== 'blocked' && activeTask.preflight?.ok !== false && (activeTask.fault_injection_task_id || activeTask.fault_injection_build_id)),
          }),
        })
        setNotice('真机核验结论已确认归档')
        verdictEdits.current = false
        acceptMutation(res)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const [previewTaskId, setPreviewTaskId] = React.useState('')
    const [knowledgeOpen, setKnowledgeOpen] = React.useState(false)
    const openEnvironment = (environmentId, selection, requestId) => {
      if (onOpenEnvironment && !standaloneEnvironments) {
        return onOpenEnvironment(environmentId ? { mode: 'view_environment', environmentId,
          ...(selection && { device_selection: selection }) } : { mode: 'configure_environment' })
      }
      if (!standaloneEnvironments) showEnvironments()
      const request = requestId || Date.now()
      if (environmentId?.startsWith('network:')) {
        setEnvironmentPane('networks')
        setNetworkLocate({ id: environmentId.slice(8), request })
      } else {
        setEnvironmentPane('devices')
        setDeviceLocate({ id: environmentId || '', request, device_selection: selection })
      }
    }
    const movePreview = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      const tr = event.target.closest('tr')
      const sibling = event.key === 'ArrowUp' ? tr?.previousElementSibling : tr?.nextElementSibling
      const button = sibling?.querySelector('[data-preview]')
      if (!button) return
      event.preventDefault()
      button.focus()
      button.click()
      sibling.scrollIntoView?.({ block: 'nearest' })
    }

    const fact = (key, value) => value ? h('div', { className: 'lv-fact' }, h('dt', null, key), h('dd', null, value)) : null
    const stamp = value => value ? new Date(value).toLocaleString() : null
    const link = (label, onClick, title) => h('button', { type: 'button', className: 'pangea-lv-link', title, onClick }, label)
    // A current connection may have been reassigned since the run. Render
    // only the recorded addresses, even while the device library is available.
    const devices = taskEnv => {
      const { id, name, device_selection: selection } = taskEnv
      const device = (kind, title) => {
        const address = taskEnv[kind + '_ip']
        const series = taskEnv[kind + '_series']
        const saved = selection?.[kind]
        return h('div', { className: 'lv-device', 'data-kind': kind, 'data-series': series || '', 'data-configured': !!address },
          productPhoto(kind, series),
          h('strong', null, saved?.name || title, series && h('span', { className: 'lv-series' }, seriesName(series))),
          h('span', null, address || '未记录'),
          saved?.login_controller && h('small', null, '登录 ' + saved.login_controller + ' 控'),
          !series && address && h('small', { className: 'lv-example' }, '系列未记录 · 示例图'))
      }
      return h('section', { className: 'lv-setup vd-section' },
        h('details', null, h('summary', { className: 'vd-fold' }, deskIcon(h, 'host', 18), '核验环境 · 执行时记录',
          h('span', { className: 'vd-chevron' }, deskIcon(h, 'next', 16))),
          h('div', { className: 'lv-devices' }, device('host', '测试主机'),
            h('div', { className: 'lv-connection' }, h('small', null, '执行目标')), device('array', '存储阵列'))),
        id ? link(name || id, () => openEnvironment(id, selection), '查看当前设备或组网 · ' + (name || id))
          : h('span', { className: 'pangea-lv-meta' }, name || '未记录'))
    }

    const toggleDirectKey = key => {
      setSelectedDirectKeys(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key])
    }

    const renderCreateView = () => {
      const lockedHolder = environmentHolder(locks, selectedEnv)
      return h('div', { className: 'pangea-lv-card', 'data-testid': 'lv-create-form' },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 } },
          h('h3', { style: { margin: 0, fontSize: 15 } }, '新建真机核验'),
          h('button', { type: 'button', className: 'lv-btn', onClick: returnToList }, backToDesk ? '返回执行工作台' : '返回核验列表')),
        readMessage(environmentRead, '测试环境'),
        readMessage(summaryRead, '核验任务', false),
        readMessage(injectionRead, '打桩任务'),
        readMessage(runRead, '分析任务'),
        readMessage(candidateRead, '风险和用例'),
        h('div', { className: 'pangea-lv-grid lv-source' },
          h('label', { className: 'pangea-lv-field' }, h('span', null, '核验来源模式'),
            h('select', { 'aria-label': '核验来源模式', value: createForm.mode, onChange: e => setCreateForm(prev => ({ ...prev, mode: e.target.value, name: prev.case_keys || prev.direct_target_key ? '' : prev.name, case_keys: null, fault_injection_key: '', fault_injection_build_id: '', direct_target_key: '', direct_target_title: '' })) },
              h('option', { value: 'fault_injection' }, '打桩核验'),
              h('option', { value: 'direct_risk' }, '免打桩直测'))),
          createForm.mode === 'fault_injection'
          ? h('label', { className: 'pangea-lv-field' }, h('span', null, '融合出包或打桩任务'),
              h('select', { 'aria-label': '选择已打桩任务', value: createForm.fault_injection_key, onChange: e => setCreateForm(prev => ({ ...prev, fault_injection_key: e.target.value, fault_injection_build_id: '', case_keys: null, name: prev.case_keys ? '' : prev.name })) },
                h('option', { value: '' }, '请选择融合出包或打桩任务…'),
                fiBuilds.length ? h('optgroup', { label: '融合出包' },
                  fiBuilds.map(b => h('option', { key: `build:${b.id}`, value: `build:${b.id}`, disabled: Boolean(b.issue) }, `[融合包] ${b.name || b.id}（${b.items?.length ?? b.task_refs?.length ?? 0} 任务 · ${b.point_count ?? 0} 桩点 · ${b.issue || (b.status === 'pushed' ? '已推送' : '已就绪')}）`))) : null,
                fiTasks.length ? h('optgroup', { label: '已打桩单任务' },
                  fiTasks.map(t => h('option', { key: `task:${t.run_id}\0${t.id}`, value: `task:${t.run_id}\0${t.id}`, disabled: Boolean(t.issue) }, `${t.name || t.id}（${t.case_count ?? 0} 用例 · ${t.point_count ?? 0} 桩点 · ${t.issue || (t.status === 'pushed' || t.point_state?.revised ? '已推送' : '补丁就绪')}）`))) : null),
              createForm.fault_injection_key.startsWith('task:') && createForm.fault_injection_build_id
                ? h('small', null, `核验指定构建 · ${createForm.fault_injection_build_id}`) : null,
              sourceIssue ? h('span', { role: 'alert' }, sourceIssue)
              : caseQuery ? h('span', { className: 'pangea-lv-banner info', role: 'status' },
                h('strong', null, `仅复测 1 条 · ${createForm.case_keys[0]}`),
                preview?.data ? h('span', { style: { display: 'block', whiteSpace: 'pre-wrap' } },
                  [preview.data.title, `涉及桩点 · ${preview.data.points.join('、')}`,
                    ...[['准备', preview.data.setup], ['清理', preview.data.cleanup], ['清理检查', preview.data.cleanup_verify]]
                      .filter(([, steps]) => Array.isArray(steps) && steps.length).map(([label, steps]) => label + ' · ' + steps.join('\n'))].filter(Boolean).join('\n'))
                  : h('span', { role: preview?.error ? 'alert' : undefined }, preview?.error || ' 正在核对复测范围…'))
                : fiSource?.point_state?.revised ? h('small', null, `仅核验桩点完整的 ${fiSource.case_count} 条用例，已撤回 ${fiSource.point_state.withdrawn_point_ids.length} 个桩点。`)
                : createForm.fault_injection_key ? h('small', null, createForm.fault_injection_key.startsWith('build:')
                  ? '将核验融合包中桩点完整的用例。' : '将核验所选任务的全部用例。') : null)
          : h('div', { className: 'lv-direct' },
              analysisRuns.length ? h('label', { className: 'pangea-lv-field' },
                h('span', null, '关联分析任务（可选）'),
                h('select', { 'aria-label': '关联分析任务', value: createForm.run_id, onChange: e => setCreateForm(prev => ({ ...prev, run_id: e.target.value, name: prev.direct_target_key ? '' : prev.name, direct_target_key: '', direct_target_title: '' })) },
                  h('option', { value: '' }, '不关联（仅手动填写目标）'),
                  analysisRuns.map(r => h('option', { key: r.run_id, value: r.run_id }, `${r.title || r.run_id} (${r.run_id})`)))) : null,
              createForm.run_id && (runCandidates.risks.length || runCandidates.test_cases.length)
                ? h('div', { style: { marginBottom: 8, padding: '8px 10px', border: '1px solid #e2e6ec', borderRadius: 6, background: '#f8f9fb', maxHeight: 150, overflowY: 'auto' } },
                    candidateRead.loading
                      ? h('span', { style: { fontSize: 12, color: '#5e6773' } }, '正在读取该分析任务的风险与用例…')
                      : h('div', { style: { display: 'grid', gap: 5 } },
                          runCandidates.risks.map(item => h('label', { key: `r:${item.target_key}`, style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: selectedDirectKeys.includes(item.target_key), onChange: () => toggleDirectKey(item.target_key) }),
                            h('code', null, item.target_key),
                            (item.verification_status === 'needs_runtime_verification' || item.needs_runtime_verification) ? h('span', { className: 'pangea-lv-pill warn', style: { fontSize: 11, padding: '1px 6px' } }, '待真机实锤') : null,
                            h('span', { style: { color: '#374151' } }, item.title))),
                          runCandidates.test_cases.map(item => h('label', { key: `c:${item.target_key}`, style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' } },
                            h('input', { type: 'checkbox', checked: selectedDirectKeys.includes(item.target_key), onChange: () => toggleDirectKey(item.target_key) }),
                            h('code', null, item.target_key),
                            h('span', { className: 'pangea-lv-pill info', style: { fontSize: 11, padding: '1px 6px' } }, '用例'),
                            h('span', { style: { color: '#374151' } }, item.title)))))
                : null,
              h('div', { className: 'pangea-lv-grid' },
                h('label', { className: 'pangea-lv-field' }, h('span', null, '待核验风险编号'), h('input', { value: createForm.direct_target_key, placeholder: '如 R-CONC-001（勾选上方风险时可留空）', onChange: e => setCreateForm(prev => ({ ...prev, direct_target_key: e.target.value })) })),
                h('label', { className: 'pangea-lv-field' }, h('span', null, '风险标题 / 核验目标'), h('input', { value: createForm.direct_target_title, placeholder: '简要描述待复现现象', onChange: e => setCreateForm(prev => ({ ...prev, direct_target_title: e.target.value })) }))))),
        !sourceIssue && linkedPackage && h(LinkedPackage, { key: createForm.fault_injection_key, source: linkedPackage, visible, querySuffix,
          selection: { key: createForm.fault_injection_key, environment_id: createForm.environment_id, network: network.payload,
            disabled: busy || Boolean(network.issue || lockedHolder) } }),
        h('div', { className: 'pangea-lv-grid' },
          h('label', { className: 'pangea-lv-field' }, h('span', null, '目标真机环境'),
            h('select', { 'aria-label': '目标真机环境', value: createForm.environment_id, onChange: e => setCreateForm(prev => ({ ...prev, environment_id: e.target.value, wiring: null })) },
              h('option', { value: '' }, environments.length || networks.length ? '请选择环境…' : !environmentRead.ready ? '正在读取环境…' : '暂无环境，请先去「环境管理」新增'),
              verificationOptions(h, environments, networks, env => `${env.name} (${[env.host?.ip ? `Host:${env.host.ip}` : '', env.array?.ip ? `Array:${env.array.ip}` : ''].filter(Boolean).join(' / ')})`))),
          h('div', { className: 'pangea-lv-field' }, h('span', null, '核验执行 Agent'),
            h('select', {
              'aria-label': '核验执行 Agent',
              value: discovery.available ? createForm.provider_id : '',
              disabled: busy || !discovery.available,
              onChange: e => setCreateForm(prev => ({ ...prev, provider_id: e.target.value, agent_model: '', execution_effort: '' })),
            },
              !providerRegistered ? h('option', { value: '', disabled: true }, discovery.loading ? '正在读取外部 Agent…' : discovery.error ? '读取失败' : discovery.available ? '请选择已加载的外部 Agent' : '暂无可用的外部 Agent') : null,
              providers.map(p => h('option', { key: p.id, value: p.id, disabled: !agentReady(p) }, agentReady(p) ? (p.label || p.id) : `${p.label || p.id}（未就绪）`))),
            h('div', { className: 'pangea-lv-meta' },
              !discovery.loading && discovery.message && h('span', { role: 'alert' }, discovery.message),
              h('button', { type: 'button', className: 'lv-btn', disabled: busy || discovery.loading, onClick: discovery.refresh }, '重新检测'))),
          h('div', { className: 'pangea-lv-field' },
            h('label', { style: { display: 'grid', gap: 4 } },
              h('span', null, '执行模型'),
              h('select', {
                'aria-label': '执行模型',
                value: effectiveAgentModel || '',
                disabled: busy || !modelCatalog,
                onChange: e => setCreateForm(prev => ({ ...prev, agent_model: e.target.value })),
              },
                h('option', {
                  value: '',
                  disabled: !(modelCatalog?.current_model && catalogModels.some(m => m.id === modelCatalog.current_model)),
                }, modelCatalog?.current_model && catalogModels.some(m => m.id === modelCatalog.current_model)
                  ? `使用 Agent 默认（${modelCatalog.current_model}）`
                  : modelState.status === 'loading' ? '读取模型中…' : '请选择可用模型'),
                catalogModels.map(m => h('option', { key: m.id, value: m.id }, m.label && m.label !== m.id ? `${m.label} · ${m.id}` : m.id)))),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 2 } },
              modelState.status === 'error'
                ? h('details', { style: { minWidth: 0, fontSize: 12, color: '#9c2330' } },
                    h('summary', { style: { cursor: 'pointer' } }, h('span', { role: 'alert' }, '未能读取执行模型')),
                    h('pre', { className: 'pangea-lv-pre' }, modelSelection.message))
                : h('span', { role: 'status', className: 'pangea-lv-meta' }, modelSelection.message),
              h('button', {
                type: 'button',
                className: 'lv-btn',
                style: { minHeight: 26, padding: '2px 9px', fontSize: 12, flexShrink: 0 },
                disabled: busy || !createForm.provider_id || !providerRegistered || modelState.status === 'loading',
                onClick: () => setModelRefresh(value => value + 1),
              }, '刷新模型'))),
          effortField(h, createForm.execution_effort, busy, value => setCreateForm(prev => ({ ...prev, execution_effort: value })))),
        network.fields,
        lockedHolder ? h('div', { className: 'pangea-lv-banner warn' }, `当前环境正由 ${lockedHolder.activity || `任务 ${lockedHolder.verify_id}`} 使用，请稍后再启动核验。`) : null,
        hints.fields,
        h('details', null,
          h('summary', null, '任务名称与说明', h('small', null,
            [createForm.name, createForm.instructions?.trim() && '已填说明'].filter(Boolean).join(' · ') || '选填')),
          h('label', { className: 'pangea-lv-field' }, h('span', null, '核验任务名称'),
            h('input', { value: createForm.name, placeholder: '留空自动按环境命名', onChange: e => setCreateForm(prev => ({ ...prev, name: e.target.value })) })),
          h('label', { className: 'pangea-lv-field' }, h('span', null, '本次核验说明'),
            h('textarea', { value: createForm.instructions, placeholder: '补充核验目标、操作限制或预期结果',
              onChange: e => setCreateForm(prev => ({ ...prev, instructions: e.target.value })) })),
          createForm.mode === 'fault_injection' ? h('p', { className: 'pangea-lv-meta' },
            '单目标可逐行登记请求与预期返回，例如 request_id=21 expected=222。多目标按各用例的预期核对。') : null),
        h('details', null,
          h('summary', null, '高级选项', h('small', null,
            createForm.target_process || createForm.target_binary || createForm.knowledge_pack_dir ? '已自定义' :
              SHOW_VERIFY_EXPERT_UI ? '进程、二进制与知识包' : '进程与二进制')),
          h('div', { className: 'pangea-lv-grid', style: { marginTop: 8 } },
            h('label', { className: 'pangea-lv-field' }, h('span', null, '目标守护进程名'), h('input', { value: createForm.target_process, placeholder: selectedEnv?.array?.default_process || '按需填写', onChange: e => setCreateForm(prev => ({ ...prev, target_process: e.target.value })) })),
            h('label', { className: 'pangea-lv-field' }, h('span', null, '部署二进制绝对路径'), h('input', { value: createForm.target_binary, placeholder: '留空自动定位进程或 .so', onChange: e => setCreateForm(prev => ({ ...prev, target_binary: e.target.value })) }))),
          SHOW_VERIFY_EXPERT_UI
            ? h('label', { className: 'pangea-lv-field' },
                h('span', null, '本地个人知识包目录覆写（可选 · 默认与官方只读层双层合并）'),
                h('input', { value: createForm.knowledge_pack_dir, placeholder: '留空使用默认工作区知识包', onChange: e => setCreateForm(prev => ({ ...prev, knowledge_pack_dir: e.target.value })) }))
            : null),
        h('div', { className: 'lv-launch' },
          h('button', { type: 'button', className: 'lv-btn primary', disabled: busy || Boolean(sourceIssue || network.issue || lockedHolder) || !modelSelection.ready || Boolean(caseQuery && !preview?.data), onClick: () => void handleStartVerification() }, '启动真机核验'),
          h('span', { className: 'pangea-lv-meta' }, createForm.mode === 'fault_injection' ? '启动后先预检并核对真机二进制标记' : '启动后先预检真机环境'),
          environmentRead.ready && !environments.length && !networks.length ? h('button', { type: 'button', className: 'lv-btn', onClick: () => openEnvironment() }, '去新增环境') : null))
    }

    const renderDetailView = () => {
      if (!activeTask) return h('div', { className: 'pangea-lv-card' },
        readMessage(detailRead, '核验详情'),
        h('button', { type: 'button', className: 'lv-btn', onClick: returnToList }, backToDesk ? '返回执行工作台' : '返回列表'))
      const filteredTranscript = transcript.filter(item => transcriptFilter === 'all' ? true : transcriptFilter === 'blocked' ? item.blocked : item.target === transcriptFilter)
      const orderedTranscript = [...filteredTranscript].reverse()
      const totalTranscriptPages = Math.max(1, Math.ceil(orderedTranscript.length / TRANSCRIPT_PAGE_SIZE))
      const currentTranscriptPage = Math.min(Math.max(1, transcriptPage), totalTranscriptPages)
      const pagedTranscript = orderedTranscript.slice(
        (currentTranscriptPage - 1) * TRANSCRIPT_PAGE_SIZE,
        currentTranscriptPage * TRANSCRIPT_PAGE_SIZE,
      )
      const gatewayCallsUsed = Math.max(
        activeTask.gateway_calls_used || 0,
        transcript.filter(t => t.phase === 'worker' && ['exec', 'bg-start', 'interactive', 'http'].includes(t.kind)).length,
      )
      const progressModel = liveProcess(activeTask)
      const restored = progressModel.states[3] === 'done'
      const unchecked = progressModel.states[3] === 'unknown'
      if (activeTask.error && progressModel.message) {
        // The detail banner already contains the full error and diagnostics.
        progressModel.message = progressModel.message.replace(activeTask.error, '').replace(/^ · | · $/g, '')
      }
      const isCase = activeTask.mode === 'case'
      const canConfirm = !isCase && ['completed', 'blocked', 'confirmed'].includes(activeTask.status) && verdictDrafts.length > 0
      const activeIdx = Math.min(selectedVerdictIdx, Math.max(0, verdictDrafts.length - 1))
      const currentVerdict = verdictDrafts[activeIdx] || null
      // A merged build has no single source Run. Until there is a matching
      // verdict, let the user choose an exact Run/task pair from the targets.
      const linked = (activeTask.targets || []).filter(item => item?.source_run_id && item.source_fi_task_id)
      const matches = currentVerdict ? linked.filter(item => item.target_key === currentVerdict.target_key) : linked
      const choices = matches.length ? matches : linked
      const source = matches.length === 1 ? matches[0] : null
      const runId = source?.source_run_id || activeTask.run_id
      const openTaskId = source?.source_fi_task_id || activeTask.fault_injection_task_id
      const buildId = activeTask.fault_injection_build_id
      const caseKey = source?.case_key || activeTask.targets?.find(item => item?.target_key === currentVerdict?.target_key)?.case_key || currentVerdict?.target_key
      const returnToInjection = (runId, openTaskId, caseKey) => {
        if (runId && openTaskId) onOpenInjection({ runId, openTaskId, ...(buildId ? { buildId } : {}), ...(caseKey ? { caseKeys: [caseKey] } : {}) })
      }
      const needsEvidence = activeTask.mode !== 'direct_risk'
      const pendingReview = needsEvidence && verdictDrafts.find(needsReview)
      const updateVerdict = patch => {
        verdictEdits.current = true
        setVerdictDrafts(prev => prev.map((v, i) => i === activeIdx ? { ...v, ...patch, request_binding: undefined } : v))
      }
      const preview = cardPreview?.verify_id === activeTask.id && cardPreview.target_key === currentVerdict?.target_key ? cardPreview : null
      const baseline = activeTask.preflight?.baseline
      const jumpToCmd = cmdId => {
        const reversedAll = [...transcript].reverse()
        const idx = reversedAll.findIndex(item => item.command_id === cmdId)
        const targetPage = idx >= 0 ? Math.floor(idx / TRANSCRIPT_PAGE_SIZE) + 1 : 1
        setFocusedCmdId(cmdId)
        setTranscriptFilter('all')
        setTranscriptPage(targetPage)
        setDetailTab('transcript')
      }

      return h('div', { 'data-testid': 'lv-detail-view' },
        readMessage(detailRead, '核验详情', false),
        // Compact header card
        h('div', { className: 'pangea-lv-card' },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
            h('div', null,
              h('h3', { style: { margin: 0, fontSize: 15 } }, activeTask.name),
              h('div', { style: { fontSize: 12, color: '#5e6773', marginTop: 3 } },
                `${activeTask.id} · ${activeTask.environment?.name || ''} · ${taskModeLabel(activeTask)}`)),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              progressModel.title && !ACTIVE_STATUSES.has(activeTask.status) ? h('span', { className: 'pangea-lv-pill info' }, taskStatusLabel(activeTask)) : null,
              onOpenInjection && runId && openTaskId ? h('button', {
                type: 'button', className: 'lv-btn',
                onClick: () => returnToInjection(runId, openTaskId, caseKey),
              }, '返回打桩') : onOpenInjection && choices.length ? h('select', {
                'aria-label': '返回来源打桩任务', value: '', style: { maxWidth: 250 },
                onChange: event => {
                  const target = choices[event.target.value]
                  if (target) returnToInjection(target.source_run_id, target.source_fi_task_id, target.case_key || target.target_key)
                },
              }, h('option', { value: '', disabled: true }, '选择来源打桩任务'),
              choices.map((item, i) => h('option', { key: i, value: String(i) },
                [item.source_run_id, item.source_fi_task_id, item.case_key || item.target_key].join(' · ')))) : null,
              ACTIVE_STATUSES.has(activeTask.status) ? h('button', { type: 'button', className: 'lv-btn danger', disabled: busy, onClick: () => void handleCancelActive() }, '停止并清理') : null,
              h('button', { type: 'button', className: 'lv-btn', disabled: busy || detailRead.loading, onClick: detailRead.refresh }, '刷新'),
              h('button', { type: 'button', className: 'lv-btn', onClick: returnToList }, backToDesk ? '返回执行工作台' : '返回列表'))),
          activeTask.build_package && h(LinkedPackage, { key: activeTask.id, source: activeTask.build_package, visible, querySuffix,
            environmentId: activeTask.environment?.id, targetKey: activeTask.package_verification?.target_key }),
          !isCase && verificationWiring(h, activeTask.environment?.network, null, activeTask.task_hints),
          !isCase && networkRecovery(h, activeTask.cleanup?.network_check),
          processDetail(React, progressModel, taskStatusLabel(activeTask), { kind: 'live', monitor: true, visible, stale: Boolean(detailRead.error), task: activeTask, transcript }),
          executionDetails(h, activeTask),
          activeTask.error ? h('div', { className: 'pangea-lv-banner danger' },
            h('div', { style: { minWidth: 0 } },
              h('div', null, activeTask.error),
              activeTask.status === 'failed' && activeTask.worker_diagnostics
                ? (() => {
                    const d = activeTask.worker_diagnostics
                    const parts = []
                    if (Number.isFinite(d.tool_calls)) parts.push(`工具调用 ${d.tool_calls} 次`)
                    if (d.last_permission_decision === 'reject') {
                      parts.push(`权限被拒(${d.last_permission_kind || 'edit'}: ${(d.last_permission_paths || []).join(', ') || '未知路径'})`)
                    }
                    if (d.stderr_summary) parts.push(`stderr: ${String(d.stderr_summary).split(/\r?\n/)[0].slice(0, 160)}`)
                    else if (d.error_summary) parts.push(`错误: ${String(d.error_summary).slice(0, 160)}`)
                    return parts.length
                      ? h('div', {
                          'data-testid': 'lv-worker-diagnostics',
                          style: { marginTop: 4, fontSize: 12, opacity: 0.9 },
                        }, `执行器诊断：${parts.join(' · ')}`)
                      : null
                  })()
                : null)) : null,
          activeTask.preflight?.guidance && !activeTask.preflight.ok ? h('div', { className: 'pangea-lv-banner warn' }, activeTask.preflight.guidance) : null,
          Array.isArray(activeTask.preflight?.warnings) && activeTask.preflight.warnings.length
            ? h('div', { className: 'pangea-lv-banner warn' }, activeTask.preflight.warnings.join('；')) : null,
          Array.isArray(activeTask.sync_warnings) && activeTask.sync_warnings.length
            ? h('div', { className: 'pangea-lv-banner warn' }, `回写来源打桩任务告警：${activeTask.sync_warnings.join('；')}`) : null,
          activeTask.sync_requested && activeTask.sync_revision && activeTask.pending_sync_targets?.length > 0
            ? h('div', { className: 'pangea-lv-banner warn' },
                `待回填 ${activeTask.pending_sync_targets.length} 条。只使用已归档的结论，不提交当前编辑，也不会重新执行核验。`,
                h('button', { type: 'button', className: 'lv-btn', disabled: busy, style: { marginLeft: 8 }, onClick: () => void handleRetrySync() }, '仅补回填'))
            : activeTask.sync_warnings?.length && !activeTask.sync_revision
              ? h('p', null, '旧归档未记录回填范围，请人工核对来源任务。') : null,
          !isCase && Array.isArray(activeTask.reference_warnings) && activeTask.reference_warnings.length
            ? h('div', { className: 'pangea-lv-banner warn' }, `关联分析参考告警：${activeTask.reference_warnings.join('；')}`) : null,
          (!activeTask.cleanup && Array.isArray(activeTask.registered_cleanups) && activeTask.registered_cleanups.length && !ACTIVE_STATUSES.has(activeTask.status))
            ? h('div', { className: 'pangea-lv-banner danger' },
                '任务异常中断，以下已登记的撤桩/清理命令可能尚未执行，请在真机核查并手动恢复：',
                h('ul', { style: { margin: '6px 0 0', paddingLeft: 18, fontSize: 12 } },
                  activeTask.registered_cleanups.map((item, idx) => h('li', { key: idx },
                    `[${item.target}] `, h('code', null, item.command), item.description ? ` — ${item.description}` : ''))))
            : null,
          activeTask.summary ? h('div', { className: 'pangea-lv-banner info', style: { marginBottom: 0 } }, activeTask.summary) : null),

        // Single-line compact health strip (Stage-0 + Cleanup)
        h('div', { className: 'pangea-lv-strip', hidden: !activeTask.preflight && !activeTask.cleanup && !gatewayCallsUsed && !activeTask.max_gateway_calls },
          activeTask.preflight ? h('span', { className: 'pangea-lv-strip-item' },
            h('span', { className: `pangea-lv-pill ${!activeTask.preflight.ok ? 'danger' : (activeTask.preflight.warnings?.length ? 'warn' : 'good')}` },
              `Stage-0 在位预检：${!activeTask.preflight.ok ? '阻断' : (activeTask.preflight.warnings?.length ? '通过（有提醒）' : '通过')}`),
            activeTask.preflight.baseline?.binary_path ? h('span', { style: { color: '#5e6773', fontSize: 12 } }, `${activeTask.preflight.baseline.binary_path}${activeTask.preflight.baseline.pid ? ` (PID ${activeTask.preflight.baseline.pid})` : ''}`) : null) : null,
          activeTask.mode === 'fault_injection' && activeTask.preflight ? h('div', { style: { width: '100%', overflowWrap: 'anywhere', fontSize: 12 } },
            h('strong', null, '设备版本未核实 · '), '桩标记和安装包摘要无法单独证明运行版本。 ',
            baseline?.binary_sha256 ? h('code', null, (baseline.binary_source === 'process' ? '进程映像' : '设备文件') + ' SHA-256 ' + baseline.binary_sha256) : '未能获取运行文件摘要') : null,
          activeTask.cleanup ? h('span', { className: 'pangea-lv-strip-item' },
            h('span', { className: `pangea-lv-pill ${restored ? 'good' : unchecked ? 'warn' : 'danger'}` },
              restored ? '宿主兜底清理与进程对账：正常' : unchecked ? '环境恢复：待核实' : '环境恢复：异常'),
            !restored && h('button', { type: 'button', className: 'lv-btn', onClick: () => setDetailTab('checks') }, '查看恢复依据'),
            activeTask.cleanup.post_check ? h('span', { style: { color: '#5e6773', fontSize: 12 } }, `进程${activeTask.cleanup.post_check.process_alive ? '存活' : '未运行'} · PID ${activeTask.cleanup.post_check.baseline_pid || '?'} → ${activeTask.cleanup.post_check.after_pid || '?'}`) : null) : null,
          h('span', { className: 'pangea-lv-strip-item', style: { marginLeft: 'auto', color: '#5e6773', fontSize: 12 } },
            activeTask.max_gateway_calls
              ? `网关调用：${gatewayCallsUsed} / ${activeTask.max_gateway_calls}`
              : `网关调用：${gatewayCallsUsed} 次`)),

        // Main detail card with internal tabs so page stays compact
        h('div', { className: 'pangea-lv-card', style: { marginBottom: 0 } },
          h('div', { className: 'pangea-lv-subtabs' },
            h('div', { className: 'pangea-lv-tabs', role: 'tablist' },
              h('button', { type: 'button', role: 'tab', 'aria-selected': detailTab === 'verdicts', onClick: () => setDetailTab('verdicts') }, isCase ? '用例结果' : `核验结论（${verdictDrafts.length}）`),
              h('button', { type: 'button', role: 'tab', 'aria-selected': detailTab === 'transcript', onClick: () => setDetailTab('transcript') }, `SSH 命令实录（${transcript.length}）`),
              h('button', { type: 'button', role: 'tab', 'aria-selected': detailTab === 'checks', onClick: () => setDetailTab('checks') }, '预检与清理明细')),
            detailTab === 'transcript'
              ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                  orderedTranscript.length > 0
                    ? h('span', { 'data-testid': 'lv-transcript-page-info', style: { fontSize: 12, color: '#5e6773' } },
                        `最新命令置顶 · 共 ${orderedTranscript.length} 条 · 第 ${currentTranscriptPage} / ${totalTranscriptPages} 页`)
                    : null,
                  totalTranscriptPages > 1
                    ? h('div', { style: { display: 'inline-flex', gap: 4 } },
                        h('button', {
                          type: 'button',
                          className: 'lv-btn',
                          style: { minHeight: 28, padding: '2px 8px', fontSize: 12 },
                          disabled: currentTranscriptPage <= 1,
                          onClick: () => setTranscriptPage(1),
                        }, '首页'),
                        h('button', {
                          type: 'button',
                          className: 'lv-btn',
                          style: { minHeight: 28, padding: '2px 8px', fontSize: 12 },
                          disabled: currentTranscriptPage <= 1,
                          onClick: () => setTranscriptPage(Math.max(1, currentTranscriptPage - 1)),
                        }, '上一页'),
                        h('button', {
                          type: 'button',
                          className: 'lv-btn',
                          style: { minHeight: 28, padding: '2px 8px', fontSize: 12 },
                          disabled: currentTranscriptPage >= totalTranscriptPages,
                          onClick: () => setTranscriptPage(Math.min(totalTranscriptPages, currentTranscriptPage + 1)),
                        }, '下一页'),
                        h('button', {
                          type: 'button',
                          className: 'lv-btn',
                          style: { minHeight: 28, padding: '2px 8px', fontSize: 12 },
                          disabled: currentTranscriptPage >= totalTranscriptPages,
                          onClick: () => setTranscriptPage(totalTranscriptPages),
                        }, '末页'))
                    : null,
                  h('select', {
                    'aria-label': '命令过滤',
                    style: { width: 'auto', minHeight: 30 },
                    value: transcriptFilter,
                    onChange: e => { setTranscriptFilter(e.target.value); setTranscriptPage(1) },
                  },
                    h('option', { value: 'all' }, '全部命令'),
                    h('option', { value: 'array' }, '仅存储阵列 (array)'),
                    h('option', { value: 'host' }, '仅测试主机 (host)'),
                    h('option', { value: 'blocked' }, '仅高危拦截')))
              : null),

          detailTab === 'verdicts' ? (
            isCase ? h(AttemptRecord, { key:activeTask.id, React, task:activeTask, transcript,
              scope:new URLSearchParams({ cwd, data_root: dataRoot }).toString() + '&' }) : !canConfirm
              ? h('p', { style: { color: '#5e6773', margin: '8px 0' } }, ACTIVE_STATUSES.has(activeTask.status) ? '核验执行中，完成后将在此生成四态结论草稿…' : '暂无待确认结论。')
              : h('div', null,
                  h('div', { className: verdictDrafts.length > 1 ? 'pangea-lv-split' : '' },
                    verdictDrafts.length > 1 ? h('div', { className: 'pangea-lv-target-list' }, verdictDrafts.map((item, idx) =>
                      h('button', { key: item.target_key, type: 'button', className: 'pangea-lv-target-btn', 'aria-pressed': idx === activeIdx, onClick: () => setSelectedVerdictIdx(idx) },
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 } },
                          h('strong', { style: { fontSize: 13 } }, item.target_key),
                          h('span', { className: `pangea-lv-pill ${verdictTone(item.verdict)}` }, LIVE_VERDICT_LABELS[item.verdict] || item.verdict)),
                        item.hits ? h('span', { style: { fontSize: 11, color: '#5e6773' } }, item.hits) : null))) : null,
                    currentVerdict ? h('div', null,
                      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
                        h('strong', { style: { fontSize: 14 } }, currentVerdict.target_key),
                        h('span', { className: `pangea-lv-pill ${verdictTone(currentVerdict.verdict)}` }, LIVE_VERDICT_LABELS[currentVerdict.verdict] || currentVerdict.verdict)),
                      h('div', { className: 'pangea-lv-grid' },
                        h('label', { className: 'pangea-lv-field' }, h('span', null, '四态核验结论'),
                          h('select', { value: currentVerdict.verdict, onChange: e => updateVerdict({ verdict: e.target.value }) },
                            Object.entries(LIVE_VERDICT_LABELS)
                              .filter(([k]) => (activeTask.status !== 'blocked' && activeTask.preflight?.ok !== false) || k === 'blocked')
                              .map(([k, label]) => h('option', { key: k, value: k }, label)))),
                        needsEvidence ? h('label', { className: 'pangea-lv-field' }, h('span', null, '桩点命中计数'),
                          h('input', { value: currentVerdict.hits || '', onChange: e => updateVerdict({ hits: e.target.value }) }))
                          : currentVerdict.verdict === 'excluded' && h('label', { className: 'pangea-lv-field' }, h('span', null, '直测业务回执'),
                            h('select', { 'aria-label': '直测业务回执', value: currentVerdict.business_command_id || '',
                              onChange: e => {
                                const id = e.target.value
                                const ids = currentVerdict.evidence_command_ids || []
                                updateVerdict({ business_command_id: id, evidence_command_ids: !id || ids.includes(id) ? ids : [...ids, id] })
                              } }, h('option', { value: '' }, '使用已引用的业务回执'),
                            transcript.filter(row => row.phase === 'worker' && !row.blocked && !row.timed_out && !row.error &&
                              row.kind !== 'bg-start' && row.source_phase !== 'cleanup' && (!row.target_key || row.target_key === currentVerdict.target_key))
                              .map(row => h('option', { key: row.command_id, value: row.command_id }, [row.command_id, row.target].filter(Boolean).join(' · ')))))),
                      currentVerdict.evidence_command_ids?.length ? h('div', { style: { marginBottom: 8, fontSize: 12, color: '#5e6773' } },
                        '引用真实回执（点击定位）：',
                        currentVerdict.evidence_command_ids.map(cid => h('button', { key: cid, type: 'button', className: 'pangea-lv-cmd-chip', onClick: () => jumpToCmd(cid) }, cid))) : null,
                      h('label', { className: 'pangea-lv-field' }, h('span', null, '实际观察现象与备注'),
                        h('textarea', { value: currentVerdict.observed_behavior ?? currentVerdict.notes ?? '', onChange: e => updateVerdict({ observed_behavior: e.target.value }) })),
                      currentVerdict.verdict === 'excluded' && activeTask.cleanup?.post_check?.pid_changed
                        ? h('label', { className: 'pangea-lv-field' }, h('span', null, '计划重启依据（请核对进程复查回执 ' + (activeTask.cleanup.post_check.command_id || '缺失') + '）'),
                          h('input', { value: currentVerdict.restart_reason || '', onChange: e => updateVerdict({ restart_reason: e.target.value }) })) : null,
                      needsEvidence && currentVerdict.verdict === 'excluded' ? exclusionReview(h, currentVerdict,
                        activeTask.targets?.find(t => t.target_key === currentVerdict.target_key), transcript, updateVerdict) : null) : null),
                  pendingReview ? h('p', { role: 'status' }, pendingReview.target_key + ' 待核对。请补全命中、观察现象和业务实录，或按实际情况修改结论。') : null,
                  preview ? h('section', { 'aria-label': '能力卡预览', style: { background: '#f6f8fa', padding: 12, overflowWrap: 'anywhere' } },
                    h('strong', null, preview.card.title + ' · ' + preview.target_key),
                    h('p', null, '使用已保存结论 · ' + (LIVE_VERDICT_LABELS[preview.verdict] || preview.verdict)),
                    h('div', null, '适用版本 · ' + preview.card.version_match),
                    [['precheck', '前置检查'], ['execute', '执行'], ['verify_effect', '观测'], ['cleanup', '清理']].map(([slot, label]) =>
                      h('div', { key: slot, style: { marginTop: 8 } }, h('strong', null, label),
                        preview.card[slot].length ? preview.card[slot].map((step, idx) => h('div', { key: idx },
                          h('code', null, '[' + step.target + '] ' + step.command), step.expect ? ' · ' + step.expect : null)) : ' · 未记录')),
                    preview.shared_cleanup.length ? h('p', null, '共享清理 · ' + preview.shared_cleanup.join('、')) : null,
                    preview.warnings.map(text => h('p', { key: text, style: { color: '#935411' } }, text)),
                    h('button', { type: 'button', className: 'lv-btn', disabled: busy || !preview.can_save,
                      onClick: () => void handleExtractCard(activeTask.id, preview.target_key, preview, false) }, '保存草稿'),
                    preview.eligible ? h('button', { type: 'button', className: 'lv-btn primary', disabled: busy,
                      onClick: () => void handleExtractCard(activeTask.id, preview.target_key, preview, true) }, '核对证据并转正') : null) : null,
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 12, paddingTop: 10, borderTop: '1px solid #eef0f3' } },
                    (activeTask.fault_injection_task_id || activeTask.fault_injection_build_id) ? h('label', { style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 13 } },
                      h('input', { type: 'checkbox', checked: syncToFi && !(activeTask.status === 'blocked' || activeTask.preflight?.ok === false), disabled: activeTask.status === 'blocked' || activeTask.preflight?.ok === false, onChange: e => setSyncToFi(e.target.checked) }),
                      (activeTask.status === 'blocked' || activeTask.preflight?.ok === false) ? '环境已阻断，不能同步为实测通过/排除' : '将各条实测结果同步到对应的来源打桩任务') : h('span'),
                    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                      currentVerdict && ['completed', 'confirmed'].includes(activeTask.status) && activeTask.preflight?.ok !== false
                        ? h('button', {
                            type: 'button',
                            className: 'lv-btn',
                            disabled: busy,
                            'data-testid': 'lv-extract-card-btn',
                            onClick: () => void handleExtractCard(activeTask.id, currentVerdict.target_key),
                          }, '预览本目标能力卡')
                        : null,
                      h('button', { type: 'button', className: 'lv-btn primary', disabled: busy || Boolean(pendingReview), onClick: () => void handleConfirmVerdicts() }, activeTask.status === 'confirmed' ? '更新归档结论' : '确认归档'))))
          ) : detailTab === 'transcript' ? (
            h('div', { 'data-testid': 'lv-transcript-list' },
              !pagedTranscript.length
                ? h('p', { style: { color: '#5e6773', margin: 0 } }, '暂无 SSH 命令记录。')
                : pagedTranscript.map(entry => h('details', { key: entry.command_id, open: focusedCmdId === entry.command_id || undefined, style: { borderBottom: '1px solid #eef0f3', padding: '7px 0' } },
                    h('summary', { style: { cursor: 'pointer', fontSize: 13 } },
                      h('code', { style: { marginRight: 8 } }, entry.command_id),
                      h('span', { className: `pangea-lv-pill ${entry.blocked ? 'danger' : entry.exit_code === 0 ? 'good' : 'warn'}`, style: { marginRight: 8 } },
                        entry.blocked ? '已拦截' : `${entry.target} · exit ${entry.exit_code ?? '—'}`),
                      RECEIPT_PHASES[entry.phase] || entry.kind || '实录'),
                    receiptBody(h, entry))))
          ) : (
            h('div', { className: 'pangea-lv-scroll' },
              h('h4', { style: { margin: '0 0 6px', fontSize: 13 } }, 'Stage-0 在位预检明细'),
              h('ul', { style: { margin: '0 0 12px', paddingLeft: 18, fontSize: 13 } },
                (activeTask.preflight?.checks || []).map((c, idx) => h('li', { key: idx, style: { color: c.ok ? '#20765a' : '#9c2330' } },
                  c.kind === 'marker'
                    ? `[${c.ok ? 'OK' : c.detail ? 'ERROR' : 'MISSING'}] 标记 "${c.marker}" @ ${c.binary}${c.detail ? ` — ${c.detail}` : ''} (${c.command_id})`
                    : `[${c.ok ? 'OK' : 'FAIL'}] ${c.target} SSH: ${c.detail} (${c.command_id})`))),
              h('h4', { style: { margin: '0 0 6px', fontSize: 13 } }, '宿主兜底清理与进程对账'),
              isCase && networkRecovery(h, activeTask.cleanup?.network_check),
              activeTask.cleanup?.post_check ? h('p', { style: { margin: '0 0 6px', fontSize: 13 } },
                `目标进程存活: ${activeTask.cleanup.post_check.process_alive ? '是' : '否'} · 初始 PID: ${activeTask.cleanup.post_check.baseline_pid || '未知'} → 当前 PID: ${activeTask.cleanup.post_check.after_pid || '未知'}`) : null,
              activeTask.cleanup?.steps?.length
                ? h('ul', { style: { margin: '0 0 10px', paddingLeft: 18, fontSize: 12 } },
                    activeTask.cleanup.steps.map((s, idx) => h('li', { key: idx }, `[${s.ok ? 'OK' : 'FAIL'}] (${s.target}) ${s.description || ''} ${s.command_id || s.error || ''}`)))
                : h('p', { style: { color: '#5e6773', margin: '0 0 10px', fontSize: 12 } }, '无已执行的清理步骤。'),
              Array.isArray(activeTask.registered_cleanups) && activeTask.registered_cleanups.length
                ? h('div', null,
                    h('h4', { style: { margin: '0 0 6px', fontSize: 13 } }, `已登记撤桩/清理命令（${activeTask.registered_cleanups.length}）`),
                    h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12 } },
                      activeTask.registered_cleanups.map((item, idx) => h('li', { key: idx }, `[${item.target}] `, h('code', null, item.command), item.description ? ` — ${item.description}` : ''))))
                : null))))
    }

    const taskTable = useTable(tasks, (task, filter, query) => {
      if (filter === 'active' && !ACTIVE_STATUSES.has(task.status)) return false
      if (filter === 'archive' && !awaitingArchive(task)) return false
      if (filter === 'saved' && !(task.status === 'completed' && task.mode === 'case')) return false
      if (filter === 'pending' && !pendingCount(task)) return false
      if (filter === 'issues' && !liveIssue(task)) return false
      if (filter === 'recovery' && !recoveryProblem(task.cleanup)) return false
      if (filter && !['active', 'archive', 'saved', 'pending', 'issues', 'recovery'].includes(filter) && task.status !== filter) return false
      return !query || [task.name, task.id, task.environment?.name, task.run_id, task.fault_injection_task_id,
        task.fault_injection_build_id, taskModeLabel(task), taskOverview(task), networkSummary(task)].join(' ').toLowerCase().includes(query)
    })
    const previewTask = taskTable.rows.find(row => row.id === previewTaskId) || taskTable.rows[0]
    // Keep the same native disclosures mounted as the user scans the queue.
    const inspector = React.useRef(null)
    React.useLayoutEffect(() => {
      if (inspector.current) inspector.current.scrollTop = 0
    }, [previewTask?.id])
    const taskScroll = useQueueScroll(taskTable, tab === 'tasks' && subView === 'list')
    const taskTone = task => liveIssue(task) ? 'danger' : ACTIVE_STATUSES.has(task.status) ? 'active' :
      awaitingArchive(task) || pendingCount(task) ? 'warn' : task.status === 'cancelled' ? 'neutral' : statusTone(task.status)
    const renderTaskPreview = task => {
      const tone = taskTone(task)
      const env = { name: task.environment?.name, host: { ip: task.environment?.host_ip }, array: { ip: task.environment?.array_ip } }
      const process = liveProcess(task)
      const summary = process.message || taskOverview(task)
      const status = process.title || taskStatusLabel(task)
      const pending = pendingCount(task)
      const action = ACTIVE_STATUSES.has(task.status) ? '查看进度'
        : pending ? '查看回填' : awaitingArchive(task) ? '核对结论' : '查看详情'
      return h('article', { ref: inspector, className: 'lv-inspector vd-sheet', 'aria-label': '核验概览' },
        h('header', { className: 'lv-heading vd-heading' },
          h('div', { key: task.id },
            h('h2', { title: task.name || task.id }, task.name || task.id),
            h('p', { className: 'vd-meta' }, deskIcon(h, 'time', 15), [taskModeLabel(task), stamp(task.created_at)].filter(Boolean).join('  ·  ')))),
        h('div', { className: 'lv-group lv-overview vd-panel' },
          h('section', { className: 'lv-outcome vd-result', 'data-tone': tone },
            h('div', { key: task.id, role: 'status', 'aria-atomic': true },
              h('h3', null, status,
                networkSummary(task) && h('span', { className: 'pangea-lv-pill warn' }, networkSummary(task)),
                pending ? h('span', { className: 'pangea-lv-pill warn' }, '待回填 ' + pending + ' 条') : null),
              summary !== '—' && summary !== status ? h('p', { key: process.step?.join('-'), className: summary.length > 16 ? 'vd-copy' : undefined }, summary) : null),
            h('button', { type: 'button', className: 'vd-action', onClick: () => openDetail(task.id) }, action, deskIcon(h, 'arrow', 16)),
            processTrack(React, process, { kind: 'live', task, visible, env, stale: Boolean(summaryRead.error), monitor: Boolean(task.execution_stage), url: urlFor('activity', { verify_id: task.id }) })),
          devices({ ...task.environment, id: task.environment?.id || task.environment_id }),
          h('details', { className: 'vd-section' },
            h('summary', { className: 'vd-fold' }, deskIcon(h, 'link', 18), '关联记录',
              h('span', { className: 'vd-chevron' }, deskIcon(h, 'next', 16))),
            h('dl', null, fact('核验编号', task.id),
              fact('分析运行', task.run_id), fact('打桩任务', task.fault_injection_task_id),
              fact('构建', task.fault_injection_build_id), fact('最近更新', stamp(task.updated_at) || stamp(task.created_at))))))
    }
    const taskRefresh = h('button', { type: 'button', className: 'vd-subtle', disabled: summaryRead.loading, 'aria-busy': summaryRead.loading, onClick: summaryRead.refresh,
      'aria-label': '刷新任务', title: summaryRead.updated ? '最近同步 ' + summaryRead.updated.toLocaleTimeString() : '刷新任务' }, deskIcon(h, 'refresh'))
    const emptyQueue = !tasks.length && summaryRead.ready && !summaryRead.error
    const renderListView = () => emptyQueue
      ? h('div', { 'data-testid': 'lv-task-list', className: 'vd-blank' },
          deskEmpty(h, 'live', '暂无真机核验记录', '新建风险或构建核验，也可以从分析用例开始。'))
      : h('div', { className: 'lv-desk vd-grid', 'data-testid': 'lv-task-list' },
          h('div', { className: 'lv-queue vd-queue' },
            h('header', { className: 'vd-queue-head' },
              h('h3', null, '任务列表', h('small', null, summaryRead.ready ? tasks.length : '…')), taskRefresh),
            readMessage(summaryRead, '核验任务'),
            tasks.length ? taskTable.controls('核验任务', '搜索任务或环境', [
              ['active', '进行中 ' + counts.active], ['issues', '异常 ' + counts.failed],
              ['recovery', '恢复待核实'],
              ['archive', '待归档 ' + counts.archive], ['pending', '待回填 ' + counts.pending], ['saved', '结果已保存'],
              ...Object.entries(LIVE_STATUS_LABELS).filter(([key]) => key !== 'completed'),
            ]) : null,
            !taskTable.rows.length ? null
              : h('div', { ...taskScroll.bind, className: 'lv-entries' },
                  h('table', { 'aria-label': '真机核验任务列表', onKeyDown: movePreview },
                    h('tbody', null, taskTable.rows.map(task => {
                      const selected = previewTask.id === task.id
                      const pick = () => setPreviewTaskId(task.id)
                      return h('tr', { className: 'vd-row', key: task.id, ref: selected ? markRow : null, 'aria-selected': selected, 'data-tone': taskTone(task), onClick: pick },
                        h('td', { className: 'lv-entry-title' }, link(task.name || task.id, () => openDetail(task.id), '打开核验详情 · ' + task.id)),
                        h('td', { className: 'lv-clock' }, shortDate(task.created_at)),
                        h('td', { className: 'lv-entry-info' },
                          h('button', { type: 'button', className: 'lv-preview', 'data-preview': true, 'aria-pressed': selected,
                            'aria-label': '预览 ' + (task.name || task.id), onClick: pick },
                          [liveProcess(task).title || taskStatusLabel(task), networkSummary(task), pendingCount(task) ? '待回填 ' + pendingCount(task) + ' 条' : null, task.environment?.name || taskModeLabel(task)].filter(Boolean).join(' · '))))
                    })))), taskTable.pager),
          previewTask ? renderTaskPreview(previewTask) : tasks.length
            ? deskEmpty(h, 'live', '没有匹配的核验任务', '试试其他关键词，或清空筛选。') : null)

    const handleSaveKnowledgePack = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'save-settings',
            cwd,
            data_root: dataRoot || undefined,
            knowledge_pack_dir: packDirInput.trim(),
            official_knowledge_pack_dir: officialPackDirInput.trim(),
            official_git_url: officialGitUrlInput.trim(),
            official_git_branch: officialGitBranchInput.trim(),
          }),
        })
        if (res.verify_engine) {
          setVerifyEngine(res.verify_engine)
          setPackDirInput(res.verify_engine.pack_dir || '')
          setOfficialPackDirInput(res.verify_engine.official_pack_dir || '')
          setOfficialGitUrlInput(res.verify_engine.official_git_url || '')
          setOfficialGitBranchInput(res.verify_engine.official_git_branch || '')
        }
        setPackEditing(false)
        setNotice('已保存双层知识包配置（官方只读层 + 本地个人层）')
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const handleSyncOfficialPack = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'sync-official-pack',
            cwd,
            data_root: dataRoot || undefined,
            official_knowledge_pack_dir: officialPackDirInput.trim(),
            official_git_url: officialGitUrlInput.trim() || undefined,
            official_git_branch: officialGitBranchInput.trim() || undefined,
          }),
        })
        if (res.verify_engine) {
          setVerifyEngine(res.verify_engine)
          setOfficialPackDirInput(res.verify_engine.official_pack_dir || '')
          setOfficialGitUrlInput(res.verify_engine.official_git_url || '')
          setOfficialGitBranchInput(res.verify_engine.official_git_branch || '')
        }
        setPackEditing(false)
        setNotice(res.sync?.message || '已同步官方知识包最新更新')
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const handleResolveConflict = async (cardId, choice) => {
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'resolve-conflict',
            cwd,
            data_root: dataRoot || undefined,
            card_id: cardId,
            choice,
          }),
        })
        if (res.verify_engine) setVerifyEngine(res.verify_engine)
        setNotice(choice === 'official' ? `卡片「${cardId}」已采用官方新版` : `卡片「${cardId}」已保留本地修改版`)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const handleExportLocalBundle = async () => {
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'export-local-bundle',
            cwd,
            data_root: dataRoot || undefined,
          }),
        })
        const bundle = res.bundle
        const text = `${JSON.stringify(bundle, null, 2)}\n`
        if (typeof window !== 'undefined' && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function') {
          const blob = new Blob([text], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = `pangea-local-knowledge-bundle-${new Date().toISOString().slice(0, 10)}.json`
          a.click()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
        }
        setNotice(`已导出本地贡献包（卡片 ${bundle?.counts?.cards ?? 0} 张，手册 ${bundle?.counts?.manuals ?? 0} 份，反馈 ${bundle?.counts?.feedback ?? 0} 条），可交给内网管家 Agent 合入官方 Git 仓`)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const handleExtractCard = async (verifyId, targetKey, preview = null, promote = false) => {
      setCardPreview(null)
      setBusy(true); setError(''); setNotice('')
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: preview ? 'extract-card' : 'preview-card',
            target_key: targetKey,
            preview_revision: preview?.preview_revision,
            cwd,
            data_root: dataRoot || undefined,
            verify_id: verifyId,
            promote,
          }),
        })
        if (res.verify_engine) setVerifyEngine(res.verify_engine)
        if (!preview) { setCardPreview(res.extracted); return }
        const card = res.extracted?.card
        const promoted = res.extracted?.promoted
        setNotice(promoted
          ? `已提炼并实测盖戳为正式能力卡「${card?.id || ''}」（verified），存入本地个人层`
          : `已提炼为参数化草稿卡「${card?.id || ''}」存入本地个人层${res.extracted?.promote_warning ? `（待转正：${res.extracted.promote_warning}）` : ''}`)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setBusy(false) }
    }

    const loadTrainerHistory = React.useCallback(async sessionId => {
      if (!sessionId) return
      try {
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'trainer-history',
            cwd,
            data_root: dataRoot || undefined,
            session_id: sessionId,
          }),
        })
        setTrainerMessages(Array.isArray(res.messages) ? res.messages : [])
        setTrainerContext(res.context_metrics || null)
        setTrainerRunning(Boolean(res.running))
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      }
    }, [cwd, dataRoot])

    React.useEffect(() => {
      if (!trainerDrawerOpen || !activeTrainerSessionId) return undefined
      void loadTrainerHistory(activeTrainerSessionId)
      const timer = setInterval(() => { void loadTrainerHistory(activeTrainerSessionId) }, trainerRunning ? 2000 : 5000)
      return () => clearInterval(timer)
    }, [trainerDrawerOpen, activeTrainerSessionId, trainerRunning, loadTrainerHistory])

    const handleNewTrainerSession = async ({ handoff = false } = {}) => {
      setTrainerBusy(true); setError(''); setNotice('')
      try {
        const lastUserMsg = [...trainerMessages].reverse().find(m => m.role === 'user')?.text || ''
        const res = await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: handoff ? 'trainer-handoff' : 'open-trainer',
            cwd,
            data_root: dataRoot || undefined,
            ...(handoff && activeTrainerSessionId ? { from_session_id: activeTrainerSessionId } : {}),
            ...(handoff && lastUserMsg ? { last_goal: lastUserMsg.slice(0, 300) } : {}),
          }),
        })
        if (Array.isArray(res.trainer_sessions)) setTrainerSessions(res.trainer_sessions)
        setActiveTrainerSessionId(res.session_id)
        setTrainerMessages([])
        setTrainerContext(null)
        setTrainerRunning(true)
        setTrainerDrawerOpen(true)
        setNotice(handoff ? '已携带当前知识包进度开启清爽新会话（上下文已重置）' : `已启动隔离版真机知识专家会话（同步 ${res.synced_environments ?? 0} 个环境，不干扰源码分析会话）`)
        void loadTrainerHistory(res.session_id)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setTrainerBusy(false) }
    }

    const handleOpenTrainer = async () => {
      setTrainerDrawerOpen(true)
      if (activeTrainerSessionId) {
        void loadTrainerHistory(activeTrainerSessionId)
        return
      }
      if (trainerSessions.length > 0) {
        const sid = trainerSessions[0].session_id
        setActiveTrainerSessionId(sid)
        void loadTrainerHistory(sid)
        return
      }
      await handleNewTrainerSession({ handoff: false })
    }

    const handleSendTrainerMessage = async () => {
      const text = trainerInput.trim()
      if (!text || !activeTrainerSessionId) return
      setTrainerBusy(true); setError('')
      try {
        await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'trainer-prompt',
            cwd,
            data_root: dataRoot || undefined,
            session_id: activeTrainerSessionId,
            text,
          }),
        })
        setTrainerInput('')
        setTrainerRunning(true)
        void loadTrainerHistory(activeTrainerSessionId)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally { setTrainerBusy(false) }
    }

    const handleCancelTrainerTurn = async () => {
      if (!activeTrainerSessionId) return
      try {
        await apiRequest('/api/pangea-companion/live-verification', {
          method: 'POST',
          body: JSON.stringify({
            action: 'trainer-cancel',
            cwd,
            data_root: dataRoot || undefined,
            session_id: activeTrainerSessionId,
          }),
        })
        setTrainerRunning(false)
        void loadTrainerHistory(activeTrainerSessionId)
      } catch {}
    }

    const trainerDialog = React.useRef(null)
    React.useEffect(() => {
      const pane = trainerDialog.current
      if (!trainerDrawerOpen || !pane) return undefined
      const source = pane.ownerDocument.activeElement
      if (!pane.open) pane.showModal?.()
      return () => {
        pane.close?.()
        if (source?.isConnected) source.focus?.({ preventScroll: true })
      }
    }, [trainerDrawerOpen])
    const renderTrainerDrawer = () => {
      if (!trainerDrawerOpen) return null
      const warnLevel = trainerContext?.warning_level || 'ok'
      const pct = trainerContext ? Math.round((trainerContext.context_ratio || 0) * 100) : 0
      return h('dialog', { className: 'pangea-lv-modal-backdrop', ref: trainerDialog, 'data-testid': 'lv-trainer-drawer',
        'aria-label': '真机知识专家', onCancel: event => { event.preventDefault(); setTrainerDrawerOpen(false) } },
        h('div', { className: 'pangea-lv-drawer pangea-lv-trainer-panel' },
          h('div', { className: 'pangea-lv-drawer-head' },
            h('div', null,
              h('strong', { style: { fontSize: 21 } }, '真机知识专家'),
              h('div', { style: { fontSize: 14, color: 'var(--pangea-muted)', marginTop: 5 } }, '独立会话，用于管理知识包和记录试跑结果。')),
            h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('button', { type: 'button', className: 'lv-btn', disabled: trainerBusy, onClick: () => void handleNewTrainerSession({ handoff: false }) }, '新建会话'),
              h('button', { type: 'button', className: 'lv-btn', onClick: () => setTrainerDrawerOpen(false) }, '关闭'))),
          h('div', { style: { padding: '10px 18px', borderBottom: '1px solid #eef0f3', background: '#f8f9fb', display: 'grid', gap: 8 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('select', {
                'aria-label': '切换真机知识专家会话',
                style: { flex: '1 1 200px', minHeight: 30 },
                value: activeTrainerSessionId,
                onChange: e => { setActiveTrainerSessionId(e.target.value); void loadTrainerHistory(e.target.value) },
              },
                trainerSessions.length
                  ? trainerSessions.map(s => h('option', { key: s.session_id, value: s.session_id }, s.title || s.session_id))
                  : h('option', { value: '' }, '暂无会话')),
              trainerContext
                ? h('span', {
                    className: `pangea-lv-pill ${warnLevel === 'critical' ? 'danger' : warnLevel === 'warn' ? 'warn' : 'info'}`,
                    'data-testid': 'lv-trainer-context-pill',
                  }, `上下文 ${pct}% · ${trainerContext.turn_count} 轮`)
                : null),
            warnLevel === 'warn'
              ? h('div', { className: 'pangea-lv-banner warn', 'data-testid': 'lv-trainer-context-warning', style: { margin: 0, fontSize: 12 } },
                  h('span', null, `当前会话上下文已达 ${pct}%（${trainerContext.turn_count} 轮），建议尽快收尾当前卡片并开启新会话，防止长日志影响判断准确度。`),
                  h('button', { type: 'button', className: 'lv-btn', disabled: trainerBusy, onClick: () => void handleNewTrainerSession({ handoff: true }) }, '带进度开新会话'))
              : null,
            warnLevel === 'critical'
              ? h('div', { className: 'pangea-lv-banner danger', 'data-testid': 'lv-trainer-context-warning', style: { margin: 0, fontSize: 12 } },
                  h('span', null, `长上下文红灯预警（${pct}% / ${trainerContext.turn_count} 轮）！继续追问容易遗忘早期约束或截断，强烈建议立即一键带进度开新会话。`),
                  h('button', { type: 'button', className: 'lv-btn primary', disabled: trainerBusy, onClick: () => void handleNewTrainerSession({ handoff: true }) }, '一键带进度开新会话'))
              : null),
          h('div', { className: 'pangea-lv-drawer-body', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            !trainerMessages.length
              ? h('p', { style: { color: '#5e6773', fontSize: 13 } }, trainerRunning ? '专家 Agent 正在读取知识包并初始化…' : '暂无消息，请在下方输入指令（如：帮我扫描源码 CLI、把草稿卡上真机试跑转正）。')
              : trainerMessages.map((msg, idx) => h('div', {
                  key: idx,
                  style: {
                    alignSelf: msg.role === 'user' ? 'flex-end' : 'stretch',
                    maxWidth: msg.role === 'user' ? '85%' : '100%',
                    padding: '9px 12px',
                    borderRadius: 8,
                    border: '1px solid #e2e6ec',
                    background: msg.role === 'user' ? '#fbf0f2' : '#fff',
                    fontSize: 13,
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    lineHeight: 1.6,
                  },
                },
                  h('div', { style: { fontSize: 11, fontWeight: 600, color: '#5e6773', marginBottom: 4 } }, msg.role === 'user' ? '你' : '真机知识专家'),
                  msg.text))),
          h('div', { className: 'pangea-lv-drawer-foot pangea-lv-trainer-foot', 'data-testid': 'lv-trainer-foot' },
            h('textarea', {
              rows: 4,
              value: trainerInput,
              placeholder: '输入指令，如：把 setup.nas.nfs_share 草稿在当前环境按 0控1槽0口 实测转正…',
              onChange: e => setTrainerInput(e.target.value),
              onKeyDown: e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void handleSendTrainerMessage() } },
            }),
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
              h('span', { style: { fontSize: 11, color: '#5e6773' } }, trainerRunning ? 'Agent 正在回复中…' : 'Ctrl+Enter 快速发送'),
              h('div', { style: { display: 'flex', gap: 8 } },
                trainerRunning ? h('button', { type: 'button', className: 'lv-btn danger', onClick: () => void handleCancelTrainerTurn() }, '停止') : null,
                h('button', { type: 'button', className: 'lv-btn primary', disabled: trainerBusy || !trainerInput.trim() || !activeTrainerSessionId, onClick: () => void handleSendTrainerMessage() }, '发送'))))))
    }

    const banners = h(React.Fragment, null,
      error ? h('div', { role: 'alert', className: 'pangea-lv-banner danger' }, error) : null,
      notice ? h('div', { role: 'status', className: 'pangea-lv-banner good' }, notice) : null)
    const managementTabs = h('div', { className: 'vd-tabs', role: 'group', 'aria-label': '环境管理视图' },
      [['devices', '设备管理'], ['networks', '环境组网']].map(([key, label]) =>
        h('button', { type: 'button', key, 'aria-pressed': environmentPane === key,
          onClick: () => setEnvironmentPane(key) }, deskIcon(h, key === 'devices' ? 'server' : 'cable', 16), label)))
    const management = manual && h(ManualTopology, { locate: networkLocate, deviceLocate, onVerify: onOpenVerification,
      pane: environmentPane, setPane: setEnvironmentPane, visible })
    if (standaloneEnvironments) return h('section', { className: 'pangea-lv vd-workspace lv-environments', 'data-testid': 'environment-management-workspace' },
      h('style', null, LV_CSS + deskCss),
      h('header', { className: 'vd-bar' }, h('h2', null, deskIcon(h, 'topology', 20), '环境管理'), managementTabs),
      banners, management)

    return h('section', { className: 'pangea-lv vd-workspace' + (showingDesk ? ' ed-shell' : ''), 'data-testid': 'live-verification-workspace' },
      h('style', null, LV_CSS + deskCss),
      h('header', { className: 'vd-bar' },
        h('h2', null, '真机核验'),
        !showingDesk && h('div', { className: 'vd-tabs', role: 'tablist', 'aria-label': '真机核验视图' },
          ExecutionDesk ? h('button', { type: 'button', role: 'tab', 'aria-selected': showingDesk, ref: showingDesk ? markTab : null, onClick: () => setTab('desk') }, '执行工作台') : null,
          h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'tasks', ref: tab === 'tasks' ? markTab : null, onClick: showTasks }, '核验任务'),
          !onOpenEnvironment && h('button', { type: 'button', role: 'tab', 'aria-selected': tab === 'environments', ref: tab === 'environments' ? markTab : null, onClick: showEnvironments }, '环境管理')),
        h('div', { className: 'vd-tools' },
          showingDesk && h('button', { type: 'button', className: 'vd-subtle', onClick: showTasks }, deskIcon(h, 'book'), '核验任务'),
          showingDesk && !onOpenEnvironment && h('button', { type: 'button', className: 'vd-subtle', onClick: showEnvironments }, deskIcon(h, 'host'), '环境管理'),
          SHOW_VERIFY_EXPERT_UI && verifyEngine?.available
            ? h('button', { type: 'button', className: 'vd-subtle', 'aria-expanded': knowledgeOpen,
                onClick: () => setKnowledgeOpen(open => !open) }, deskIcon(h, 'book'), '知识包') : null,
          SHOW_VERIFY_EXPERT_UI && verifyEngine?.available
            ? h('button', { type: 'button', className: 'vd-subtle', disabled: busy,
                'data-testid': 'lv-open-trainer-btn', onClick: () => void handleOpenTrainer() },
                deskIcon(h, 'expert'), '真机知识专家') : null,
          tab === 'tasks' && subView === 'list' && emptyQueue ? taskRefresh : null,
          showingDesk || (tab === 'tasks' && subView === 'list')
            ? h('button', { type: 'button', className: 'vd-create', onClick:newVerification }, deskIcon(h, 'add'), '新建真机核验') : null,
          manual && managementTabs)),
      readMessage(expertRead, '真机知识库', false),
      SHOW_VERIFY_EXPERT_UI && verifyEngine?.available
        ? h('div', { className: 'pangea-lv-strip', 'data-testid': 'lv-knowledge-strip', hidden: !knowledgeOpen, style: { justifyContent: 'space-between' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
              h('span', { className: 'pangea-lv-strip-item' },
                h('strong', null, '双层知识包'),
                verifyEngine.official_git
                  ? h('span', { className: 'pangea-lv-pill info' }, `官方只读 ${verifyEngine.official_git.branch || 'main'}@${verifyEngine.official_git.head_sha || ''} (${verifyEngine.official_card_count ?? 0})`)
                  : verifyEngine.official_mounted
                    ? h('span', { className: 'pangea-lv-pill info' }, `官方只读目录 (${verifyEngine.official_card_count ?? 0})`)
                    : h('span', { className: 'pangea-lv-pill info' }, `官方层未绑定`)),
              h('span', { className: 'pangea-lv-pill good' }, `正式能力卡 ${verifyEngine.verified_card_count ?? 0}`),
              verifyEngine.local_card_count > 0 ? h('span', { className: 'pangea-lv-pill info' }, `本地新增 ${verifyEngine.local_card_count}`) : null,
              verifyEngine.draft_count > 0 ? h('span', { className: 'pangea-lv-pill info' }, `草稿 ${verifyEngine.draft_count}`) : null,
              verifyEngine.mismatch_count > 0 ? h('span', { className: 'pangea-lv-pill warn' }, `待修失配 ${verifyEngine.mismatch_count}`) : null,
              verifyEngine.conflicts?.length > 0 ? h('span', { className: 'pangea-lv-pill warn' }, `双层冲突 ${verifyEngine.conflicts.length}`) : null,
              verifyEngine.lint_ok === false ? h('span', { className: 'pangea-lv-pill danger' }, `目录告警 ${verifyEngine.lint_errors?.length ?? 1}`) : null),
            h('div', {className:'pangea-lv-meta',style:{overflowWrap:'anywhere'},'data-testid':'knowledge-active-paths'},
              h('div', null, '个人层 · ',verifyEngine.pack_dir || verifyEngine.default_knowledge_pack_dir || '未设置'),
              h('div', null, '官方层 · ',verifyEngine.official_pack_dir || '未设置')),
            packEditing
              ? h('div', { style: { display: 'grid', gap: 6, width: '100%', marginTop: 8 } },
                  h('div', { className: 'pangea-lv-grid' },
                    h('label', { className: 'pangea-lv-field', style: { marginBottom: 0 } },
                      h('span', null, '官方只读 Git 仓库地址（仅快进更新）'),
                      h('input', { value: officialGitUrlInput, placeholder: '如 http://intranet-git/qa/pangea-knowledge-pack.git', onChange: e => setOfficialGitUrlInput(e.target.value) })),
                    h('label', { className: 'pangea-lv-field', style: { marginBottom: 0 } },
                      h('span', null, '分支（留空用默认分支）'),
                      h('input', { value: officialGitBranchInput, placeholder: 'main', onChange: e => setOfficialGitBranchInput(e.target.value) })),
                    h('label', { className: 'pangea-lv-field', style: { marginBottom: 0 } },
                      h('span', null, '或直接指定本机已克隆的官方只读目录（免填 Git 凭据）'),
                      h('input', { 'aria-label': '或直接指定本机已克隆的官方只读目录（免填 Git 凭据）', value: officialPackDirInput, placeholder: '如 D:\\pangea\\official-knowledge-pack', onChange: e => setOfficialPackDirInput(e.target.value) })),
                    h('label', { className: 'pangea-lv-field', style: { marginBottom: 0 } },
                      h('span', null, '本地个人层目录（留空用默认目录）'),
                      h('input', { 'aria-label': '专家知识包目录', value: packDirInput, placeholder: '<pangea-data>/knowledge-pack', onChange: e => setPackDirInput(e.target.value) }))),
                  h('div', { style: { display: 'flex', gap: 6, justifyContent: 'flex-end' } },
                    h('button', { type: 'button', className: 'lv-btn primary', disabled: busy, onClick: () => void handleSaveKnowledgePack() }, '保存配置'),
                    (officialGitUrlInput.trim() || officialPackDirInput.trim()) ? h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => void handleSyncOfficialPack() }, '保存并同步官方') : null,
                    h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => setPackEditing(false) }, '取消')))
              : h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  (verifyEngine.official_git_url || verifyEngine.official_git)
                    ? h('button', { type: 'button', className: 'lv-btn', disabled: busy, 'data-testid': 'lv-sync-official-btn', onClick: () => void handleSyncOfficialPack() }, '同步官方更新')
                    : null,
                  h('button', { type: 'button', className: 'lv-btn', disabled: busy, 'data-testid': 'lv-export-bundle-btn', onClick: () => void handleExportLocalBundle() }, '导出本地贡献'),
                  h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => { setPackDirInput(verifyEngine.pack_dir || ''); setOfficialPackDirInput(verifyEngine.official_pack_dir || ''); setOfficialGitUrlInput(verifyEngine.official_git_url || ''); setOfficialGitBranchInput(verifyEngine.official_git_branch || ''); setPackEditing(true) } }, '配置知识包')))
        : null,
      SHOW_VERIFY_EXPERT_UI && Array.isArray(verifyEngine?.conflicts) && verifyEngine.conflicts.length > 0
        ? h('div', { className: 'pangea-lv-banner warn', 'data-testid': 'lv-conflict-banner', style: { flexDirection: 'column', gap: 6 } },
            h('strong', null, `检测到 ${verifyEngine.conflicts.length} 张卡片在官方与本地同时修改（当前默认生效官方新版，本地版本已保留）：`),
            verifyEngine.conflicts.map(c => h('div', { key: c.card_id, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', flexWrap: 'wrap' } },
              h('span', null, h('code', null, c.card_id), ` · ${c.title || ''}`),
              h('div', { style: { display: 'flex', gap: 6 } },
                h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => void handleResolveConflict(c.card_id, 'official') }, '用官方新版'),
                h('button', { type: 'button', className: 'lv-btn', disabled: busy, onClick: () => void handleResolveConflict(c.card_id, 'local') }, '保留本地版')))))
        : null,
      banners,
      showingDesk ? h(ExecutionDesk, { cwd, dataRoot, visible, initialKind: 'live', initialTask: deskTask, onNew:newVerification,
        onEnvironment: onOpenEnvironment ? openEnvironment : null,
        onManage: task => {
          setDeskTask({ id: task.id, run_id: task.run_id })
          openDetail(task.id)
        },
      }) : tab === 'environments'
        ? management
        : subView === 'create'
          ? renderCreateView()
          : subView === 'detail'
            ? renderDetailView()
            : renderListView(),
      renderTrainerDrawer())
  }
}
