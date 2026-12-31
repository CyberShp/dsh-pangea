import { waitMark, modelMotion, modelFeedback } from './verification-motion.js'
import { injectionRequest, useInjectionRead } from './injection-request.js'
import { BuildPackages } from './build-packages-view.js'
import { currentRollback } from './verification-activity.js'
import { buildProcess, injectionProcess, processCss, processDetail, processTrack } from './verification-process.js'
import { deskCss, deskEmpty, deskIcon, styleOnce, useDeskMarker } from './verification-workspace-ui.js'
import { useAgentDiscovery, agentReady } from './agent-discovery.js'
import { analysisExecutionState, loadAnalysisAgentModels } from './agent-model-selection.js'
import { bindingSummary, requestReturnSummary, reviewVerification } from './verification-evidence.js'
import {
  ARTIFACT_KIND_LABELS, BUILD_VARIANT_LABELS, DEFAULT_INTRANET_COMMIT_REGEX, DELIVERY_MODE_LABELS,
  MULTILINE_GATE_COMMIT_TEMPLATE, SINGLELINE_GATE_COMMIT_TEMPLATE,
  buildArtifactVerifyCommands, buildVerificationShellScript, caseKeyOf, classifyInjectionCandidate,
  defaultCommitSummary, duplicateCaseKeySet, extractRemoteHookRegex, mergeReplaceFilesFromTasks,
  normalizeBuildVariant, normalizeCommitConfig, normalizeDeliveryMode,
  isVerifiedExecution, latestBuildVerifications, parseVerificationLog, resolveCommitMessage,
} from './fault-injection-candidates.js'
import { createRepositorySettings, repositoryRequest, sourceLabel } from './repository-settings-view.js'

function validBuildLink(value) {
  const url = typeof value === 'string' && /^https?:\/\/[^/\\]/i.test(value) &&
    !/[\x00-\x1f\x7f\\]/.test(value) && URL.canParse(value) && new URL(value)
  return Boolean(url?.hostname && !url.username && !url.password)
}

export async function openBuildLink(value) {
  if (!validBuildLink(value)) throw new Error('请配置不含账号密码的 HTTP 或 HTTPS 构建地址。')
  const desktop = globalThis.window?.__PANGEA_BUILD_LINK__
  if (desktop) {
    const result = await desktop.open(value).catch(() => 'failed')
    if (result !== 'opened') throw new Error('未能打开系统浏览器，请复制构建链接后重试。')
  } else {
    if (typeof globalThis.open !== 'function') throw new Error('当前环境无法调用系统浏览器打开链接')
    globalThis.open(value, '_blank', 'noopener,noreferrer')
  }
}

export function BuildLink({ React, url, label, open = openBuildLink, disabled, className }) {
  const h = React.createElement
  const [message, setMessage] = React.useState('')
  return h('span', {style:{display:'inline-flex',flexWrap:'wrap',alignItems:'center',gap:6}},
    h('button', {type:'button', disabled, className, onClick: async () => {
      setMessage('')
      try { await open(url) }
      catch (error) { setMessage(error.message) }
    }}, label),
    message && h('span', {role:'status'}, message),
    message && validBuildLink(url) && h('button', {type:'button', onClick:async()=>{
      try { await navigator.clipboard.writeText(url); setMessage('链接已复制') }
      catch { setMessage('复制失败，请手动复制。') }
    }}, '复制链接'),
    message && validBuildLink(url) && h('code', {style:{overflowWrap:'anywhere'}}, url))
}

export const INJECTION_STATUS_LABELS = {
  preparing: '准备源码', generating: '生成打桩修改', ready: '补丁就绪',
  composing: '合成补丁中', pushing: '推送个人分支中',
  pushed: '个人分支已推送', failed: '生成失败', cancelled: '已停止', interrupted: '操作已中断', unreadable: '记录不可读',
}

export const BUILD_STATUS_LABELS = {
  composing: '合成补丁中', pushing: '推送个人分支中', pushed: '个人分支已推送',
  failed: '出包失败', cancelled: '已停止', interrupted: '操作已中断', unreadable: '记录不可读',
}

const readable = value => value == null ? '' : typeof value === 'string' ? value : Array.isArray(value) ? value.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join('\n') : JSON.stringify(value, null, 2)

function savedBuild(task, id) {
  return task.build_metadata?.[id]
    || ((task.build?.build_id || '') === id ? task.build : null)
    || task.verification?.findLast(item => (item.build?.build_id || '') === id)?.build
}

function packageKey(saved) {
  return JSON.stringify([saved?.package_revision, saved?.package_id || '', saved?.package_sha256 || '', saved?.auto_request_id])
}

function buildForm(saved, selected) {
  return {
    build_id: selected?.build_id || '',
    url: saved?.url || selected?.pipeline_url || '',
    package_id: saved?.package_id || '',
    package_sha256: saved?.package_sha256 || '',
    notes: saved?.notes || '',
  }
}

const PANEL_CSS = processCss + `
        .pangea-injection-panel { min-width: 0; font-size: 14px; color: var(--pangea-ink, #1d232a); }
        .pangea-injection-panel.is-standalone { background: transparent; border: 0; padding: 0; box-shadow: none; }
        .pangea-injection-panel .pangea-fi-workspace { overflow: visible; overscroll-behavior: contain; scrollbar-gutter: stable; }
        .pangea-injection-panel .pangea-fi-workspace:focus-visible { outline: 2px solid var(--fi-accent); outline-offset: 4px; border-radius: 8px; }
        .pangea-injection-panel .pangea-fi-workspace > * { min-width: 0; }
        .pangea-injection-panel details { border-top: 1px solid var(--pangea-line, #e2e6ec); margin-top: 8px; padding-top: 4px; }
        .pangea-injection-panel .pangea-fi-build { padding: 16px 18px; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; background: #fff; }
        .pangea-injection-panel button + button { margin-left: 8px; }
        .pangea-injection-panel summary { cursor: pointer; padding: 8px 0; font-weight: 600; color: var(--pangea-ink, #1d232a); }
        .pangea-injection-panel p { margin: 8px 0; overflow-wrap: anywhere; line-height: 1.65; }
        .pangea-injection-panel h3 { font-size: 16px; font-weight: 650; margin: 10px 0; color: var(--pangea-ink, #1d232a); }
        .pangea-injection-panel h4 { font-size: 13px; font-weight: 600; margin: 14px 0 6px; color: var(--pangea-muted, #5e6773); }
        .pangea-injection-panel .pangea-fi-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 12px 14px; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 8px; background: #fff; }
        .pangea-injection-panel .pangea-fi-toolbar input[type=search] { flex: 1; min-width: 200px; max-width: 360px; }
        .pangea-injection-panel .pangea-fi-toolbar button + button { margin-left: 0; }
        .pangea-injection-panel input:not([type=checkbox]), .pangea-injection-panel select, .pangea-injection-panel textarea { font: inherit; font-size: 13px; min-height: 36px; min-width: 0; max-width: 100%; padding: 7px 11px; border: 1px solid #d9dce4; border-radius: 10px; background: #fff; color: var(--pangea-ink, #1d232a); box-sizing: border-box; }
        .pangea-injection-panel textarea { min-height: 76px; resize: vertical; }
        .pangea-injection-panel input[type=checkbox] { width: 16px; height: 16px; accent-color: var(--fi-accent); flex-shrink: 0; cursor: pointer; }
        .pangea-injection-panel .pangea-fi-field { display: grid; gap: 6px; align-content: start; margin-bottom: 12px; font-size: 13px; font-weight: 600; }
        .pangea-injection-panel label > select { display: block; width: 100%; margin-top: 6px; }
        .pangea-injection-panel .pangea-fi-field > select { margin-top: 0; }
        .pangea-injection-panel button { font: inherit; font-size: 13px; min-height: 36px; padding: 6px 13px; border: 1px solid #d9dce4; border-radius: 10px; background: #fff; color: var(--pangea-ink, #1d232a); cursor: pointer; transition: background .15s ease, border-color .15s ease; }
        .pangea-injection-panel button:hover:not(:disabled) { background: var(--pangea-subtle, #f1f3f6); }
        .pangea-injection-panel button.primary { background: var(--fi-accent) !important; border-color: var(--fi-accent) !important; color: #fff !important; font-weight: 600; }
        .pangea-injection-panel button.primary:hover:not(:disabled) { background: #0065d9 !important; border-color: #0065d9 !important; }
        .pangea-injection-panel button:disabled { opacity: .5; cursor: default; }
        .pangea-injection-panel .pangea-fi-banner { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 12px 15px; margin: 12px 0; border-radius: 8px; font-size: 13px; line-height: 1.6; border: 1px solid transparent; }
        .pangea-injection-panel .pangea-fi-banner.danger { background: #fbefef; border-color: #f2c9cd; color: #9c2330; }
        .pangea-injection-panel .pangea-fi-banner.warn { background: #fbf4e6; border-color: #eedab3; color: #8c5a12; }
        .pangea-injection-panel .pangea-fi-banner.good { background: #eaf5ee; border-color: #c3e4cf; color: #20765a; }
        .pangea-injection-panel .pangea-fi-banner.info { background: #edf3f8; border-color: #cfe0ee; color: #365a7d; }
        .pangea-injection-panel .pangea-fi-scroll { max-height: 340px; overflow: auto; overflow-wrap: anywhere; }
        .pangea-injection-panel .pangea-fi-steps { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.65; padding-left: 22px; }
        .pangea-injection-panel .pangea-fi-steps li { padding: 5px 0; }
        .pangea-injection-panel .pangea-fi-records { list-style: none; padding: 0; margin: 12px 0 0; }
        .pangea-injection-panel .pangea-fi-records > li { padding: 12px 0; border-top: 1px solid var(--pangea-line, #e2e6ec); }
        .pangea-injection-panel .pangea-fi-records pre { white-space: pre-wrap; font: inherit; background: var(--pangea-subtle, #f1f3f6); padding: 8px 10px; border-radius: 6px; }
        .pangea-injection-panel .pangea-reading-fields dd { overflow-wrap: anywhere; }
        .pangea-fi-progress { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; padding: 0; margin: 0 0 18px; list-style: none; }
        .pangea-fi-progress li { display: flex; align-items: center; gap: 9px; padding: 8px 0 12px; border-bottom: 2px solid var(--pangea-line, #e2e6ec); color: var(--pangea-muted, #5e6773); font-size: 13px; }
        .pangea-fi-progress li b { width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--pangea-line, #d5dbe3); background: #fff; display: inline-flex; align-items: center; justify-content: center; font: 600 11px Consolas, monospace; flex-shrink: 0; }
        .pangea-fi-progress li[data-done="true"] b { background: #eaf5ee; border-color: transparent; color: #20765a; }
        .pangea-fi-progress li[aria-current="step"] { color: var(--pangea-ink, #1d232a); border-bottom-color: var(--fi-accent); font-weight: 600; }
        .pangea-fi-progress li[aria-current="step"] b { background: var(--fi-accent); border-color: var(--fi-accent); color: #fff; }
        .pangea-fi-filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 0 0 14px; }
        .pangea-fi-filters label { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; }
        .pangea-fi-filters label > select { margin-top: 0; width: auto; font-weight: 400; }
        .pangea-fi-table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; overflow: hidden; }
        .pangea-fi-table th, .pangea-fi-table td { padding: 10px 12px; border-bottom: 1px solid var(--pangea-line, #e2e6ec); text-align: left; vertical-align: top; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
        .pangea-fi-table td { white-space: pre-wrap; }
        .pangea-fi-table th { color: var(--pangea-muted, #5e6773); font-weight: 600; background: var(--pangea-subtle, #f8f9fb); }
        .pangea-fi-table td button.link-btn { min-height: 0; padding: 0; border: 0; background: transparent; color: var(--fi-accent); font-weight: 600; text-align: left; }
        .pangea-fi-table small { display: block; margin-top: 4px; color: var(--pangea-muted, #5e6773); }
        .pangea-fi-overview { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 14px; }
        .pangea-injection-panel .pangea-fi-overview button { margin: 0; display: inline-flex; align-items: center; gap: 8px; }
        .pangea-injection-panel .pangea-fi-overview button[aria-pressed=true] { color: var(--fi-link); border-color: currentColor; background: #eaf3ff; }
        .pangea-fi-overview b { font-variant-numeric: tabular-nums; }
        .pangea-fi-refresh { margin: 0 0 12px; color: var(--pangea-muted,#5e6773); font-size: 12px; }
        .pangea-fi-pager { margin: 12px 0; display: flex; justify-content: flex-end; align-items: center; gap: 8px; font-size: 13px; }
        .pangea-fi-pager span { margin-right: auto; }
        .pangea-fi-inline-list { margin: 4px 0 0; padding-left: 18px; line-height: 1.65; }
        .pangea-fi-inline-list li { margin: 2px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
        .pangea-fi-picker { display: grid; grid-template-columns: minmax(260px, 1fr) minmax(0, 1.85fr); gap: 20px; margin: 16px 0; align-items: start; }
        .pangea-fi-case-list { max-height: 62vh; overflow: auto; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; padding: 8px; background: #fff; }
        .pangea-fi-case-row { display: flex; align-items: flex-start; gap: 8px; padding: 4px; border-bottom: 1px solid #f1f3f6; }
        .pangea-fi-case-row:last-child { border-bottom: 0; }
        .pangea-fi-case-row input[type=checkbox] { margin-top: 12px; }
        .pangea-fi-case-row button { flex: 1; text-align: left; border: 0; border-radius: 7px; padding: 10px 12px; min-height: 0; background: transparent; }
        .pangea-fi-case-id { display: inline-block; margin-right: 7px; font: 600 11px/1.4 Consolas, monospace; color: var(--pangea-muted, #5e6773); background: var(--pangea-subtle, #f1f3f6); padding: 1px 6px; border-radius: 4px; }
        .pangea-fi-case-row small { display: block; margin-top: 5px; color: var(--pangea-muted, #5e6773); font-size: 12px; }
        .pangea-fi-case-detail { min-width: 0; padding: 20px 22px; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; background: #fff; }
        .pangea-fi-case-detail pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.7 inherit; margin: 0; padding: 10px 12px; border-radius: 6px; background: var(--pangea-subtle, #f1f3f6); }
        .pangea-fi-footer { position: sticky; bottom: 0; z-index: 3; display: flex; justify-content: space-between; align-items: center; gap: 12px; background: rgba(255,255,255,.96); backdrop-filter: blur(4px); padding: 14px 18px; margin-top: 18px; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; }
        .pangea-fi-create { padding: 20px 22px; border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 10px; background: #fff; }
        .pangea-fi-technical { margin: 16px 0; padding: 12px 14px; border: 1px solid var(--pangea-line, #e2e6ec) !important; border-radius: 8px; background: var(--pangea-subtle, #f8f9fb); }
        .pangea-fi-repo-box { border: 1px solid var(--pangea-line, #e2e6ec); border-radius: 8px; padding: 10px 14px; margin: 10px 0; background: #fff; }
        .pangea-fi-status-pill { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
        .pangea-fi-status-pill.good { background: #eaf5ee; color: #20765a; }
        .pangea-fi-status-pill.danger { background: #fbefef; color: #9c2330; }
        .pangea-fi-status-pill.info { background: #edf3f8; color: #365a7d; }
        .pangea-fi-tier { display: inline-block; margin-left: 6px; padding: 1px 6px; border-radius: 999px; font-size: 11px; font-weight: 600; vertical-align: middle; }
        .pangea-fi-tier.recommended { background: #fbf4e6; color: #8c5a12; }
        .pangea-fi-tier.on_demand { background: #eef1f5; color: #5e6773; font-weight: 500; }
        .pangea-fi-tier.ineligible { background: #f3f4f6; color: #9ca3af; font-weight: 500; }
        .pangea-fi-filter-pills { display: inline-flex; gap: 4px; background: #f1f3f6; padding: 3px; border-radius: 7px; }
        .pangea-fi-filter-pills button { min-height: 28px; padding: 3px 10px; border: 0; border-radius: 5px; background: transparent; font-size: 12px; }
        .pangea-fi-filter-pills button[aria-pressed="true"] { background: #fff; color: var(--fi-accent); font-weight: 600; box-shadow: 0 1px 2px rgba(32,74,123,.08); }
        /* Shared appearance for the embedded wizard, detail, and build screens. */
        .pangea-injection-panel {
          --fi-accent: var(--pangea-blue, #0079f8);
          --fi-link: #0564cd;
          --fi-hairline: var(--pangea-hairline, #171b251a);
          --fi-canvas: var(--pangea-canvas, #f3f4f7);
          --fi-white: var(--pangea-surface, #fff);
          --fi-quiet: #676d78;
          --fi-shadow: 0 1px 2px #10182f06;
          container: injection / inline-size;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
          overflow-wrap: anywhere;
        }
        .pangea-injection-panel *, .pangea-injection-panel *::before { box-sizing: border-box; }
        .pangea-injection-panel :where(button, input, select, textarea, summary):focus-visible { outline: 3px solid #54a6ff80; outline-offset: 1px; }
        .pangea-injection-panel :where(fieldset, .pangea-fi-field, .pangea-fi-task-card, .pangea-fi-build, .pangea-fi-technical) { min-width: 0; }
        .pangea-injection-panel .pangea-fi-surface, .pangea-injection-panel :is(.pangea-fi-create, .pangea-fi-case-list, .pangea-fi-case-detail, .pangea-fi-toolbar, .pangea-fi-build, .pangea-fi-footer, .pangea-fi-repo-box),
        .pangea-injection-panel .pangea-fi-task-card > details {
          background: var(--fi-white); border: 1px solid var(--fi-hairline); box-shadow: var(--fi-shadow); border-radius: 16px;
        }
        .pangea-injection-panel .pangea-fi-surface, .pangea-injection-panel .pangea-fi-task-card > .pangea-fi-repo-box { padding: 17px 21px; }
        .pangea-injection-panel .pangea-fi-task-card > details { padding: 7px 20px; margin-block: 12px; }
        .pangea-injection-panel .pangea-fi-task-card > details[open] > summary { border-bottom: 1px solid var(--fi-hairline); padding-bottom: 13px; margin-bottom: 13px; }
        .pangea-injection-panel .pangea-fi-task-card { padding: 0; background: transparent; box-shadow: none; border: none; }
        .pangea-injection-panel .fi-reuse-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
        .pangea-injection-panel .fi-reuse-head p { color: var(--fi-quiet); font-size: 12px; margin: 4px 0 0; }
        .pangea-injection-panel .pangea-fi-field :is(select,input,textarea) { font-weight: 400; }
        .pangea-injection-panel .pangea-fi-records a { color: var(--fi-link); }
        .pangea-injection-panel .fi-form-heading { margin: 0 0 16px; }
        .pangea-injection-panel .fi-receipt-issue { display:flex; align-items:center; gap:12px; flex-wrap:wrap; padding:12px 0; overflow-wrap:anywhere; }
        .pangea-injection-panel .fi-receipt-issue > div { flex:1 1 260px; min-width:0; }
        .pangea-injection-panel .fi-receipt-issue p { font-size:13px; line-height:1.55; margin:3px 0 0; color:#483f31; }
        .pangea-injection-panel .fi-receipt-issue .fi-notes { display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
        .pangea-injection-panel .fi-issues { display:block; padding-block:3px; }
        .pangea-injection-panel .fi-issues details { border-top:1px solid #8c5a1224; }
        .pangea-injection-panel .fi-form-heading > div:first-child { flex: 1 1 320px; min-width: 0; }
        .pangea-injection-panel .fi-form-heading > div:first-child > p, .pangea-injection-panel .pangea-fi-create .b05-subtle { color: var(--fi-quiet); }
        .pangea-injection-panel .fi-form-heading h3, .pangea-injection-panel .pangea-fi-create > h3 { font-size: 21px; letter-spacing: -.4px; }
        .pangea-injection-panel .fi-form-step > h4 { font-size: 16px; margin: 0 0 14px; padding-bottom: 12px; color: inherit; border-bottom: 1px solid var(--fi-hairline); }
        .pangea-injection-panel .fi-form-step { margin: 14px 0; }
        .pangea-injection-panel .fi-form-step > .pangea-fi-toolbar { border: none; box-shadow: none; padding: 0; }
        .pangea-injection-panel .pangea-fi-banner { border-radius: 12px; flex-wrap: wrap; }
        .pangea-injection-panel .pangea-fi-task-card :is(pre, code), .pangea-injection-panel .pangea-fi-create code { white-space: pre-wrap; overflow-wrap: anywhere; }
        .pangea-injection-panel .pangea-fi-case-row button { min-width: 0; overflow-wrap: anywhere; }
        .pangea-injection-panel .pangea-fi-case-row button[aria-pressed=true] { background: #e9f3ff; box-shadow: none; color: #064f9e; }
        .pangea-injection-panel .pangea-fi-tier.explicit { background: #e9f3ff; color: #0564cd; }
        .pangea-injection-panel .pangea-fi-footer { flex-wrap: wrap; backdrop-filter: none; box-shadow: 0 2px 12px #1625570a; }
        .pangea-injection-panel .pangea-fi-footer > div, .pangea-injection-panel .b05-head-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
        .pangea-injection-panel .pangea-fi-table { table-layout: fixed; }
        .pangea-injection-panel .fi-build-list { overflow-x: auto; }
        .pangea-injection-panel .fi-build-list table { min-width: 670px; }
        .pangea-injection-panel .fi-build-list th:first-child { width: 58px; }
        .pangea-injection-panel .fi-build-list th:nth-child(5) { width: 26%; }
        .pangea-injection-panel .fi-build-list tr:has(input:checked) { background: #eff6ff; }
        .pangea-injection-panel .pangea-fi-progress { margin-bottom: 14px; padding: 5px 12px; background: #e9eaf0; border-radius: 13px; gap: 4px; }
        .pangea-injection-panel .pangea-fi-progress li { padding: 6px 12px; border: 0; justify-content: center; border-radius: 10px; }
        .pangea-injection-panel .pangea-fi-progress li[aria-current=step] { background: var(--fi-white); box-shadow: 0 1px 4px #15214314; }
        .pangea-injection-panel .pangea-fi-progress li[aria-current=step] b { background: var(--fi-accent); border-color: transparent; }
        .pangea-injection-panel button.destructive { border-color: #bb263c40; color: #ad1933; }
        /* Queue and inspector share one summary request and page of visible rows. */
        .pangea-injection-page.is-queue, .pangea-injection-panel.vd-workspace { display: flex; flex: 1; flex-direction: column; min-height: 0; min-width: 0; width: 100%; }
        .pangea-injection-panel.vd-workspace { background: var(--vd-wash); overflow: auto; }
        .pangea-fi-home { flex: 1 0 400px; min-width: 0; overflow: hidden; }
        .pangea-fi-home .fi-pane, .pangea-fi-home .fi-inspector { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
        .pangea-fi-home .fi-count, .pangea-fi-home .fi-facts > div { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .pangea-fi-home .fi-inspector { flex: 1; }
        .pangea-injection-panel .pangea-fi-home button + button { margin-left: 0; }
        .pangea-injection-panel .pangea-fi-home button:not(.vd-subtle, .pangea-fi-pager button, .pangea-fi-overview button, .vd-action, .fi-toggle) { min-height: 0; background: transparent; border: 0; padding: 0; }
        .pangea-fi-home .fi-find { display: grid; grid-template-columns: minmax(0, 1fr) 36px; gap: 6px; margin: 0 5px; }
        .pangea-fi-home button.fi-filter-toggle { height: 36px; display: grid; place-items: center; color: var(--vd-muted); }
        .pangea-injection-panel .pangea-fi-home button.fi-filter-toggle:is(:hover, [aria-expanded=true]) { background: #eaf3ff; color: var(--fi-link); }
        .pangea-fi-home .fi-query { max-height: 48%; padding: 10px 5px; overflow-y: auto; }
        .pangea-fi-home .fi-query .pangea-fi-overview { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 5px; margin-bottom: 10px; }
        .pangea-fi-home .fi-query .pangea-fi-overview button { justify-content: space-between; min-height: 28px; padding: 5px 8px; font-size: 12px; }
        .pangea-fi-home .fi-query .pangea-fi-overview button[aria-pressed=true] { color: var(--fi-link); background: #eaf3ff; border-color: transparent; }
        .pangea-fi-home .fi-query .pangea-fi-filters { display: grid; gap: 7px; margin-bottom: 0; }
        .pangea-fi-home .fi-query .pangea-fi-filters label { display: grid; grid-template-columns: 86px minmax(0,1fr); font-size: 12px; font-weight: 500; }
        .pangea-fi-home .fi-query .pangea-fi-filters select { min-height: 28px; padding: 4px; margin-top: 0; font-size: 12px; }
        .pangea-fi-home .fi-count { min-height: 34px; color: var(--fi-quiet); font-size: 12px; margin: 2px 8px; }
        .pangea-fi-home .fi-count i { height: 1px; background: var(--fi-hairline); flex: 1; }
        .pangea-fi-home .pangea-fi-home-list { flex: 1; overflow-y: auto; overscroll-behavior: contain; min-height: 80px; scrollbar-width: thin; }
        .pangea-fi-home-list table { table-layout: fixed; width: 100%; border-collapse: collapse; }
        .pangea-fi-home-list td { padding: 0; border: none; }
        .pangea-fi-home [data-stage] { --fi-state: #828b99; }
        .pangea-fi-home [data-stage=attention] { --fi-state: #b45e00; }
        .pangea-fi-home [data-stage=active] { --fi-state: var(--fi-link); }
        .pangea-fi-home-list .fi-row { position: relative; display: grid; width: 100%; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: 0 5px; padding: 10px; border-radius: 9px; }
        .pangea-fi-home-list tr + tr .fi-row::before { position: absolute; content: ""; height: 1px; background: var(--fi-hairline); top: 0; left: 38px; right: 9px; }
        .pangea-fi-home-list tr[aria-current=true] .fi-row::before, .pangea-fi-home-list tr[aria-current=true] + tr .fi-row::before { display: none; }
        .pangea-fi-home-list .fi-row:hover { background: #f2f4f8; }
        .pangea-fi-home-list tr[aria-current=true] .fi-row { background: #eaf3ff; }
        .pangea-fi-home-list tr[aria-current=true] .fi-pick strong { color: var(--fi-link); }
        .pangea-fi-home-list .fi-row button.fi-pick { display: grid; grid-template-columns: 19px minmax(0,1fr); grid-template-rows: 21px 21px; gap: 2px 7px; text-align: left; align-items: center; grid-column: 1; grid-row: 1/3; width: 100%; }
        .pangea-fi-home-list .fi-pick svg { color: var(--fi-state); width: 16px; height: 16px; }
        .pangea-fi-home-list .fi-pick strong, .pangea-fi-home-list .fi-pick small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.45; }
        .pangea-fi-home-list .fi-pick strong { font-size: 14px; font-weight: 580; }
        .pangea-fi-home-list .fi-pick small { grid-column: 2; font-size: 12px; color: var(--fi-quiet); }
        .pangea-fi-home-list time, .pangea-fi-home-list .fi-row button.fi-open { grid-row: 1; grid-column: 2; align-self: center; justify-self: end; font-size: 12px; line-height: 21px; font-variant-numeric: tabular-nums; color: var(--fi-quiet); }
        .pangea-fi-home-list .fi-row button.fi-open { display: inline-flex; justify-content: flex-end; width: 100%; opacity: 0; z-index: 1; }
        .pangea-fi-home-list .fi-row:is(:hover,:focus-within) button.fi-open { opacity: 1; }
        .pangea-fi-home-list .fi-row:is(:hover,:focus-within):has(.fi-open) time { opacity: 0; }
        .pangea-fi-home-list .fi-label { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
        .pangea-fi-home-list .fi-row button.fi-action { grid-column: 2; grid-row: 2; color: var(--fi-link); font-size: 12px; line-height: 21px; text-align: right; }
        @media (hover: hover) {
          .pangea-fi-home-list .fi-row:not(:hover,:focus-within) button.fi-action { opacity: 0; pointer-events: none; }
        }
        .pangea-fi-home-list .fi-row button.fi-action:hover { color: var(--fi-link); text-decoration: underline; }
        .pangea-fi-home .pangea-fi-pager { flex-wrap: wrap; gap: 5px; font-size: 11px; padding: 10px 4px 0; margin: 0; border-top: 1px solid var(--fi-hairline); }
        .pangea-fi-home .pangea-fi-pager button { padding: 3px 6px; font-size: 12px; min-height: 26px; }
        .pangea-fi-home .pangea-fi-refresh { margin: 9px 6px 1px; font-size: 11.5px; color: var(--fi-quiet); }
        .pangea-fi-home .fi-sheet { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
        .pangea-fi-home .fi-section:not(.vd-section) { margin-inline: var(--vd-gutter); }
        .pangea-fi-home .fi-section > h4 { margin: 18px 0 10px; font-size: 14px; }
        .pangea-fi-home .fi-section .fi-facts { padding-bottom: 16px; }
        .pangea-fi-home .fi-toggle strong { font-size: 14px; font-weight: 550; white-space: nowrap; }
        .pangea-fi-home .fi-path { display: grid; grid-template-columns: minmax(0,1fr) .55fr minmax(0,1fr) .55fr minmax(0,1fr); align-items: start; gap: 6px; padding: 4px 0 18px; }
        .pangea-fi-home .fi-step { display: flex; flex-direction: column; align-items: center; gap: 3px; border-radius: 12px; }
        .pangea-fi-home .fi-step:disabled { opacity: 1; }
        .pangea-fi-home .fi-step strong { font-size: 13px; font-weight: 560; margin-top: 6px; }
        .pangea-fi-home .fi-step strong, .pangea-fi-home .fi-step small { display: block; width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 1.5; }
        .pangea-fi-home .fi-step small { font-size: 12px; color: var(--fi-quiet); }
        .pangea-fi-home .fi-step:hover strong { color: var(--fi-link); }
        .pangea-fi-home .fi-symbol { width: 32px; height: 32px; display: grid; place-items: center; background: #f0f4f9; border-radius: 50%; color: #455973; }
        .pangea-fi-home .fi-symbol[data-tone=attention] { background: #fff5e7; color: #b45e00; }
        .pangea-fi-home .fi-path > i { margin-top: 16px; height: 1px; background: #acb6c8; position: relative; }
        .pangea-fi-home .fi-path > i::after { content: ""; position: absolute; right: 0; top: -3px; width: 7px; height: 7px; border: solid #acb6c8; border-width: 1px 1px 0 0; transform: rotate(45deg); }
        .pangea-fi-home button.fi-link { color: var(--fi-link); white-space: nowrap; display: inline-flex; align-items: center; gap: 3px; font-size: 13px; }
        .pangea-fi-home button.fi-link svg { color: inherit; width: 13px; height: 13px; }
        .pangea-fi-home button.fi-link:hover { text-decoration: underline; }
        .pangea-fi-home .fi-facts { margin: 0; font-size: 13px; }
        .pangea-fi-home .fi-facts > div { padding: 10px 0; border-top: 1px solid var(--fi-hairline); }
        .pangea-fi-home .fi-facts > div:last-child { padding-bottom: 0; }
        .pangea-fi-home .fi-facts dt { color: var(--fi-quiet); flex-shrink: 0; }
        .pangea-fi-home .fi-facts dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
        @container injection (max-width: 900px) {
          .pangea-fi-home .fi-facts > div { padding-block: 8px; }
        }
        @container injection (max-width: 830px) {
          .pangea-injection-panel .pangea-fi-surface { padding: 14px 15px; }
          .pangea-fi-home .fi-path { grid-template-columns: minmax(0,1fr) .22fr minmax(0,1fr) .22fr minmax(0,1fr); }
          .pangea-fi-picker { grid-template-columns: 1fr; }
        }
        @container injection (max-width: 649px) {
          .pangea-fi-home { grid-template-columns: 1fr; height: auto; }
          .pangea-fi-home .fi-queue { max-height: 395px; border-bottom: 1px solid var(--fi-hairline); border-right: none; }
          .pangea-fi-home .fi-sheet { overflow-y: visible; }
          .pangea-fi-home .fi-query { max-height: 130px; flex-shrink: 0; }
          .pangea-fi-home .fi-queue:has(.fi-filter-toggle[aria-expanded=true]) { max-height: 525px; }
          .pangea-fi-home .fi-path { grid-template-columns: minmax(0,1fr) 12px minmax(0,1fr) 12px minmax(0,1fr); }
          .pangea-injection-panel .pangea-fi-progress { grid-template-columns: 1fr; }
          .pangea-injection-panel .pangea-fi-progress li { justify-content: flex-start; }
          .pangea-injection-panel .pangea-fi-filter-pills { flex-wrap: wrap; }
        }
        .pangea-injection-panel .fi-sync { font-size: 13px; margin: 14px 0; }
        .pangea-injection-panel .fi-sync :is(header,.fi-sync-actions) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .pangea-injection-panel .fi-sync header { justify-content: space-between; }
        .pangea-injection-panel .fi-sync-entry { border-top: 1px solid var(--fi-hairline); padding: 12px 0; }
        .pangea-injection-panel .fi-sync-row { display: grid; grid-template-columns: minmax(110px,1fr) minmax(180px,1.4fr) auto; gap: 10px; align-items: center; }
        .pangea-injection-panel .fi-sync-row > div { min-width: 0; overflow-wrap: anywhere; }
        .pangea-injection-panel .fi-sync small { display: block; color: var(--fi-quiet); font-size: 12px; margin: 4px 0; }
        .pangea-injection-panel .fi-sync button { font-size: 12px; min-height: 30px; padding: 4px 10px; margin: 0; }
        .pangea-injection-panel .fi-sync select { flex: 1; min-width: min(130px,100%); max-width: 100%; margin: 0; font-size: 13px; }
        .pangea-injection-panel .fi-sync input[type=checkbox] { vertical-align: middle; margin-right: 4px; }
        @container injection (max-width: 830px) {
          .pangea-injection-panel .fi-sync-row { grid-template-columns: repeat(auto-fit, minmax(min(205px,100%),1fr)); }
        }
        @media(prefers-reduced-motion: reduce) { .pangea-injection-panel button { transition: none; } }
`

const statusTone = status => status === 'pushed' || status === 'ready' ? 'good' : ['failed', 'cancelled', 'interrupted', 'unreadable'].includes(status) ? 'danger' : 'info'

const busy = item => ['preparing', 'generating', 'composing', 'pushing'].includes(item?.status)

const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: 14, alignItems: 'start' }

const itemKey = (runId, taskId) => `${runId}\0${taskId}`

export { injectionRequest, useInjectionRead }

function readFailure(h, snapshot, disabled = false) {
  return snapshot.error ? h('div', { key: 'read-error', className: 'pangea-fi-banner warn', role: 'alert' },
    h('span', null, snapshot.data ? '刷新失败，保留上次结果。' : '读取失败。', snapshot.error),
    h('button', { type: 'button', disabled, onClick: snapshot.retry }, '重试读取')) : null
}

const PAGE_SIZE = 25
function pageControls(h, count, page, change, label) {
  if (count <= PAGE_SIZE) return null
  return h('nav', { className: 'pangea-fi-pager', 'aria-label': label },
    h('span', null, `第 ${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, count)} 条，共 ${count} 条`),
    h('button', { type: 'button', disabled: page === 0, onClick: () => change(page - 1) }, '上一页'),
    h('button', { type: 'button', disabled: (page + 1) * PAGE_SIZE >= count, onClick: () => change(page + 1) }, '下一页'))
}

const buildCommitDraft = (sourceConfig, fallbackMessage = '') => {
  const normalized = normalizeCommitConfig(sourceConfig)
  const explicitSummary = typeof sourceConfig?.summary === 'string' && sourceConfig.summary.trim()
    ? sourceConfig.summary
    : null
  const customMessage = normalized.custom_message || (normalized.mode !== 'template' && fallbackMessage && !/^test: fault injection\b/.test(fallbackMessage) ? fallbackMessage : '')
  return { ...normalized, summary: explicitSummary, custom_message: customMessage }
}

function formatInjectionCommitNotice(repo) {
  if (!Array.isArray(repo?.injection_commits_in_head) || !repo.injection_commits_in_head.length) return ''
  const listed = repo.injection_commits_in_head
    .slice(0, 5)
    .map(item => `${String(item.commit || '').slice(0, 12)}（${item.source_type === 'build' ? `出包 ${String(item.source_id || '').slice(0, 8)}` : `旧任务 ${String(item.source_id || '').slice(0, 8)}`}）`)
    .join('、')
  return `${repo.repo_id}：分析目录包含历史打桩提交 ${listed}。同步会在独立副本中处理历史打桩，分析目录保持不变。`
}

function repoBlockingReason(repo, { requirePersonalBranch = false } = {}) {
  if (!repo) return ''
  if (repo.source?.kind !== 'git') return `${repo.repo_id}：源码尚未关联 Git 仓库（${repo.source?.error || '普通目录'}）`
  if (requirePersonalBranch && !repo.personal_branch) return `${repo.repo_id}：尚未配置个人开发分支`
  if (repo.protected_branch_error) return `${repo.repo_id}：${repo.protected_branch_error}`
  return ''
}

const syncBranch = repo => repo.sync_branch || 'master'
const personalTarget = repo => repo.remote_branch || repo.personal_branch
const syncKey = repos => JSON.stringify(repos.map(repo => [repo.repo_id, repo.remote, repo.personal_branch, repo.remote_branch, repo.sync_branch, repo.auto_sync, repo.source_path]))
const syncRoute = repo => `${repo.remote || 'origin'}/${syncBranch(repo)} → ${personalTarget(repo) || '未配置个人分支'}`

function syncResult(h, result, retry, disabled) {
  if (!result) return null
  const labels = {
    current: '个人分支已包含来源提交',
    behind: `个人分支落后 ${result.behind} 个提交`,
    ready: '副本已同步',
    conflict: '存在合并冲突',
    error: '操作失败',
    saved: '同步配置已保存',
  }
  const failed = result.status === 'error' || result.status === 'conflict'
  const revisions = [['来源', result.source_commit], ['个人分支', result.personal_commit], ['副本', result.base_commit]]
    .filter(([, value]) => value).map(([label, value]) => label + ' ' + value.slice(0, 10))
  return h('div', { role: failed ? 'alert' : 'status' },
    h('div', { className: 'fi-sync-actions' },
      h('strong', { style: { color: failed ? '#b62836' : result.status === 'behind' ? '#935217' : '#20765a' } }, labels[result.status] || '未检查'),
      revisions.length ? h('small', null, revisions.join(' · ')) : null),
    result.source_remote && result.target_remote ? h('small', { style: { overflowWrap: 'anywhere' } },
      '同步来源 ' + result.source_remote + ' / ' + result.sync_branch + ' · 推送目标 ' + result.target_remote + ' / ' + result.remote_branch) : null,
    result.error ? h('p', { style: { color: '#b62836', whiteSpace: 'pre-wrap' } }, result.error) : null,
    result.status === 'conflict' ? h('details', { open: true },
      h('summary', null, '查看冲突与处理方式'),
      h('ul', null, (result.conflicts || []).map(file => h('li', { key: file }, h('code', null, file)))),
      h('p', null, '请在个人分支处理冲突并提交、推送，再重新同步。也可以更换同步来源。'),
      h('button', { type: 'button', disabled, onClick: retry }, '重新同步')) : null)
}

// The queue loads repository state on demand. Generation and build views
// already have the repository list, so neither needs an extra request.
function createSyncPanel(React) {
  const h = React.createElement
  const RepositorySettings = createRepositorySettings(React)
  return function SyncPanel({ cwd, dataRoot, visible = true, reload = 0, repositories, disabled, onBusy, onBack, backLabel = '返回打桩任务列表' }) {
    const manage = !repositories
    const location = { ...(dataRoot ? { data_root: dataRoot } : {}), ...(cwd ? { cwd } : {}) }
    const snapshot = useInjectionRead(React, {
      query: { ...location, view: 'sync-context' }, visible: manage && visible, reload,
      active: () => false, select: value => value.repositories || [],
    })
    const [results, setResults] = React.useState(new Map())
    const [branches, setBranches] = React.useState(new Map())
    const [running, setRunning] = React.useState(null)
    const [edit, setEdit] = React.useState(false)
    const controller = React.useRef(null)
    React.useEffect(() => () => { controller.current?.abort() }, [])
    const repos = repositories || snapshot.data || []
    const available = repos.filter(repo => !repoBlockingReason(repo, { requirePersonalBranch: true }))
    const locked = Boolean(running || disabled)
    const update = (set, id, value) => set(prev => new Map(prev).set(id, value))
    const execute = async (action, targets, patch) => {
      if (locked || controller.current) return
      const operation = new AbortController()
      controller.current = operation
      onBusy?.(true)
      try {
        for (const repo of targets) {
          if (operation.signal.aborted) break
          const id = repo.repo_id
          setRunning({ id, action })
          try {
            if (action === 'repository-branches') {
              const value = await repositoryRequest(cwd, dataRoot, { action, repository_name: id, remote: repo.remote || 'origin', refresh: true })
              if (value.source_error) throw new Error(value.source_error)
              const sources = value.source_branches || value.remote_branches
              update(setBranches, id, sources.map(item => item.name).filter(name => name !== repo.personal_branch && name !== personalTarget(repo)))
              if (value.remote_error) update(setResults, id, { status: 'error', error: value.remote_error })
              else if (results.get(id)?.status === 'error') update(setResults, id, null)
            } else if (action === 'configure-repository') {
              await repositoryRequest(cwd, dataRoot, { action, repository_name: id, ...patch })
              snapshot.publish(repos.map(item => item.repo_id === id ? { ...item, ...patch } : item))
              update(setResults, id, { status: 'saved' })
            } else {
              const { sync } = await injectionRequest({ ...location, action, repo_id: id })
              update(setResults, id, sync)
            }
          } catch (error) {
            update(setResults, id, { status: 'error', error: error.message })
          }
        }
      } finally {
        controller.current = null
        setRunning(null)
        onBusy?.(false)
      }
    }
    const button = (label, action, targets, aria) => h('button', {
      type: 'button', 'aria-label': aria, disabled: locked || !targets.length, onClick: () => execute(action, targets),
    }, label)
    if (!manage && !repos.length) return null
    return h('section', { className: manage ? 'pangea-fi-surface fi-sync' : 'fi-sync', 'aria-label': '代码同步' },
      h('header', null, h('strong', null, manage ? '代码同步' : '同步来源与个人分支'),
        h('div', { className: 'fi-sync-actions' },
          (manage || available.length > 1) && !edit ? button('检查全部更新', 'sync-check', available) : null,
          (manage || available.length > 1) && !edit ? button('同步全部仓库', 'sync-prepare', available) : null,
          manage && repos.length ? h('button', { type: 'button', disabled: locked, onClick: () => setEdit(!edit) }, edit ? '返回同步' : '仓库配置') : null,
          onBack ? h('button', { type: 'button', disabled: locked, onClick: onBack }, backLabel) : null)),
      manage ? readFailure(h, snapshot, locked) : null,
      manage && !repos.length && !snapshot.error ? h('p', { role: 'status' }, !snapshot.data && waitMark(h), snapshot.data ? '还没有仓库，请先在项目中添加代码仓库。' : '正在读取仓库配置…') : null,
      edit ? h(RepositorySettings, { cwd, dataRoot, defaultOpen: true, onSaved: () => {
        setBranches(new Map()); setResults(new Map()); snapshot.retry(); setEdit(false)
      } }) : null,
      !edit && repos.length ? h('small', null, '同步只更新独立副本，出包或恢复时才推送到个人分支。', manage ? '刷新分支后可更换来源，选择后自动保存。' : '') : null,
      !edit ? repos.map(repo => {
        const id = repo.repo_id
        const reason = repoBlockingReason(repo, { requirePersonalBranch: true })
        const names = branches.get(id)
        const source = syncBranch(repo)
        const runningHere = running?.id === id
        const save = patch => execute('configure-repository', [repo], patch)
        return h('div', { className: 'fi-sync-entry', key: id },
          h('div', { className: 'fi-sync-row' },
            h('div', null, h('strong', null, id), h('small', null, manage
              ? `个人分支 · ${repo.personal_branch || '未配置'}${repo.remote_branch && repo.remote_branch !== repo.personal_branch ? ' → ' + repo.remote_branch : ''}`
              : syncRoute(repo))),
            !manage || reason ? h('div', null, reason || (repo.auto_sync === false ? '手动同步 · 分支变化后请重新同步' : '自动同步'))
              : h('div', null,
                h('div', { className: 'fi-sync-actions' },
                  h('label', { htmlFor: 'fi-branch-' + id }, `来源 · ${repo.remote || 'origin'}`),
                  h('select', { id: 'fi-branch-' + id, 'aria-label': '同步来源分支 ' + id, value: source, disabled: locked,
                    onChange: event => save({ sync_branch: event.target.value }) },
                    [...new Set([source, ...(names || [])])].map(name => h('option', { key: name, value: name }, name))),
                  button('刷新分支', 'repository-branches', [repo], '刷新分支 ' + id)),
                names && !names.includes(source) ? h('small', { role: 'alert', style: { color: '#b62836' } }, '当前来源不可用，请重新选择。') : null,
                h('label', null, h('input', { type: 'checkbox', 'aria-label': '打桩前自动同步 ' + id,
                  checked: repo.auto_sync !== false, disabled: locked, onChange: event => save({ auto_sync: event.target.checked }) }), '打桩前自动同步')),
            !reason ? h('div', { className: 'fi-sync-actions' },
              button('检查更新', 'sync-check', [repo], '检查更新 ' + id),
              button('立即同步', 'sync-prepare', [repo], '立即同步 ' + id)) : null),
          runningHere ? h('small', { role: 'status' }, waitMark(h), ({ 'sync-check': '正在检查更新…', 'sync-prepare': '正在同步代码…',
            'repository-branches': '正在刷新分支…', 'configure-repository': '正在保存…' })[running.action])
            : syncResult(h, results.get(id), () => execute('sync-prepare', [repo]), locked))
      }) : null)
  }
}

const budgetFields = [
  ['softDurationMs', '探索时长（分钟）', 60000, 1440],
  ['softToolCalls', '探索工具调用次数', 1, 10000],
  ['hardDurationMs', '总时长上限（分钟）', 60000, 1440],
  ['stallDurationMs', '无进展超时（分钟）', 60000, 1440],
]

function readBudgetInputs(inputs, defaults) {
  if (!defaults) return {}
  const budget = {}
  for (const [key, label, scale, max] of budgetFields) {
    const value = inputs[key]?.trim()
    if (!value) continue
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
      return { error: `${label}请填写 1 至 ${max} 的整数。` }
    }
    budget[key] = Number(value) * scale
  }
  if ((budget.hardDurationMs ?? defaults.hardDurationMs) <= (budget.softDurationMs ?? defaults.softDurationMs)) {
    return { error: '总时长上限须大于探索时长，给生成结果留出时间。' }
  }
  return { budget: Object.keys(budget).length ? budget : undefined }
}

function executionSummary(t) {
  return [
    `模型轮次 ${t.turns ?? 0}`, `工具调用 ${t.tool_calls ?? 0} 次`, `上下文压缩 ${t.compactions ?? 0} 次`,
    t.soft_duration_ms && `探索时长预算 ${t.soft_duration_ms / 60000} 分钟`,
    t.soft_tool_budget && `探索工具预算 ${t.soft_tool_budget} 次`,
    t.hard_duration_ms && `总时长上限 ${t.hard_duration_ms / 60000} 分钟`,
    t.length_continuations && `截断后续写 ${t.length_continuations} 次`,
    t.budget_wrapup_triggered && (t.stall_detected ? '已触发无进展恢复' : '已触发探索预算收口'),
  ].filter(Boolean).join(' · ')
}

function viewHelpers(h, { working, openPoints }) {
  const field = (label, value, change, options = {}) => h('label', { className: 'pangea-fi-field' }, h('span', null, label),
    h(options.multiline ? 'textarea' : 'input', { 'aria-label': label, value: readable(value), onChange: event => change(event.target.value),
      disabled: working, ...(options.multiline ? { rows: 3 } : { type: 'text' }), placeholder: options.placeholder }))
  const renderValueList = value => {
    if (Array.isArray(value)) {
      const items = value.map(readable).filter(Boolean)
      if (!items.length) return ''
      if (items.length === 1) return items[0]
      return h('ul', { className: 'pangea-fi-inline-list' }, items.map((item, idx) => h('li', { key: idx }, item)))
    }
    return readable(value)
  }
  const renderSteps = steps => h('ol', { className: 'pangea-fi-steps pangea-fi-scroll' }, (Array.isArray(steps) ? steps : [steps]).filter(step => step != null).map((step, at) => h('li', { key: at }, readable(step))))
  const renderPoints = points => Array.isArray(points) && points.length ? points.map((point, index) => h('details', { key: point.id || index, open: openPoints, className: 'pangea-fi-point' },
    h('summary', null, `${readable(point.id)} · ${readable(point.action) || '桩点说明'}`),
    point.repo_id || point.path ? h('p', { className: 'b05-subtle' }, [readable(point.repo_id), readable(point.path)].filter(Boolean).join(':')) : null,
    point.trigger_scope ? h('dl', { className: 'pangea-reading-fields' },
      h('dt', null, '当前输入来源'), h('dd', { style: { whiteSpace: 'pre-wrap' } }, readable(point.trigger_scope.current_input)),
      h('dt', null, '排除的历史与非目标输入'), h('dd', { style: { whiteSpace: 'pre-wrap' } }, renderValueList(point.trigger_scope.excluded_inputs || []))) : null,
    h('dl', { className: 'pangea-reading-fields' }, ...[['symbol', '代码位置'], ['action', '注入动作'], ['trigger', '触发条件'], ['times', '触发次数'], ['enable', '启用方式'], ['disable', '关闭方式'], ['observe', '命中检查'], ['cleanup', '恢复操作'], ['depends_on', '依赖桩点'], ['exclusive_with', '互斥桩点']].flatMap(([key, label]) => point[key] == null || (Array.isArray(point[key]) && !point[key].length) ? [] : [h('dt', { key: `${key}-label` }, label), h('dd', { key, style: { whiteSpace: 'pre-wrap' } }, renderValueList(point[key]))])))) : h('p', { className: 'b05-subtle' }, '该用例按需打桩，具体注入点将在源码生成阶段定位。')
  return { field, renderSteps, renderPoints, renderValueList }
}

export function createFaultInjectionPanel(React) {
  const h = React.createElement
  const SyncPanel = createSyncPanel(React)
  const RepositorySettings = createRepositorySettings(React)
  return function FaultInjectionPanel({ runId, dataRoot, cwd, cases = [], standalone = false, onBack, onCreated, initialCaseKeys = [], handoffRevision = 0 }) {
    const [open, setOpen] = React.useState(standalone)
    const [step, setStep] = React.useState(2)
    const [chosen, setChosen] = React.useState(() => Array.isArray(initialCaseKeys) ? [...initialCaseKeys] : [])
    const [syncing, setSyncing] = React.useState(false)
    const [handoffNote, setHandoffNote] = React.useState('')
    const [repoSetupOpen, setRepoSetupOpen] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [focused, setFocused] = React.useState('')
    const [settings, setSettings] = React.useState(null)
    const [budgetInputs, setBudgetInputs] = React.useState({})
    const [initialProviders, setProviders] = React.useState([])
    const scope = JSON.stringify([runId, dataRoot, cwd])
    const discovery = useAgentDiscovery(React, open && scope, { initial: initialProviders })
    const providers = discovery.providers.filter(agentReady)
    const providerReady = providers.some(item => item.id === settings?.provider_id)
    const repoDetailsRef = React.useRef(null)
    const [error, setError] = React.useState('')
    const [working, setWorking] = React.useState(false)
    const [modelState, setModelState] = React.useState({ status: 'idle' })
    const [modelRefresh, setModelRefresh] = React.useState(0)
    const [tierFilter, setTierFilter] = React.useState('all')
    const keyOf = caseKeyOf
    const duplicateKeys = duplicateCaseKeySet(cases)
    const candidateOf = item => classifyInjectionCandidate(item, duplicateKeys)
    const selectableKeys = cases.filter(item => candidateOf(item).selectable).map(keyOf)
    const recommendedKeys = cases.filter(item => ['explicit', 'recommended'].includes(candidateOf(item).tier)).map(keyOf)
    const explicitKeys = cases.filter(item => candidateOf(item).tier === 'explicit').map(keyOf)
    React.useEffect(() => {
      if (!handoffRevision || !Array.isArray(initialCaseKeys) || !initialCaseKeys.length) return
      const valid = initialCaseKeys.filter(key => cases.some(item => keyOf(item) === key && candidateOf(item).selectable))
      const requested = initialCaseKeys.length
      setChosen(valid)
      setTierFilter('all')
      if (valid[0]) setFocused(valid[0])
      setStep(2)
      setHandoffNote(valid.length
        ? `已带入 ${valid.length} 条用例${valid.length < requested ? `（其余 ${requested - valid.length} 条缺少唯一身份）` : ''}；未预设桩点的用例将在生成阶段结合源码自动定位。`
        : '所选用例缺少唯一编号，请在下方列表中选择可用用例。')
    }, [handoffRevision, runId, cases.length])
    React.useEffect(() => {
      if (!open || !providerReady) { setModelState({ status: 'idle' }); return }
      return loadAnalysisAgentModels({ providerId: settings.provider_id, cwd, onState: setModelState })
    }, [open, settings?.provider_id, providerReady, discovery.providers, cwd, modelRefresh])
    const modelCatalog = providerReady && modelState.provider_id === settings?.provider_id && modelState.cwd === cwd && modelState.status === 'ready' ? modelState.catalog : null
    const effectiveSettings = settings && settings.agent_model_inherited && modelCatalog && Array.isArray(modelCatalog.models) && !modelCatalog.models.some(item => item.id === settings.agent_model)
      ? { ...settings, agent_model: '', agent_model_inherited: false }
      : settings
    const modelSelection = analysisExecutionState(effectiveSettings || {}, providers, modelState, cwd)
    const modelMode = modelMotion(discovery, settings?.provider_id, cwd, modelState, modelSelection)
    const selectedKeys = standalone ? chosen.filter(key => selectableKeys.includes(key)) : cases.map(keyOf).filter(Boolean)
    const { budget_defaults: baseBudget, budget_auto_tools: autoTools, ...generationSettings } = effectiveSettings ?? {}
    const extraTools = autoTools === false ? 0 : Math.min(6, Math.max(0, selectedKeys.length - 1)) * 4
    const defaults = baseBudget && { ...baseBudget, softToolCalls: baseBudget.softToolCalls + extraTools }
    const { budget, error: budgetError } = readBudgetInputs(budgetInputs, defaults)
    const selectedCases = cases.filter(item => selectedKeys.includes(keyOf(item)))
    const focusedCase = cases.find(item => keyOf(item) === focused) || selectedCases[0] || cases[0]
    const returns = requestReturnSummary(focusedCase?.step_pairs ?? focusedCase?.steps)
    React.useEffect(() => { setBudgetInputs({}) }, [scope])
    const request = (payload = null) => injectionRequest({ run_id: runId, ...(dataRoot ? { data_root: dataRoot } : {}), ...(cwd ? { cwd } : {}), ...payload })
    React.useEffect(() => {
      if (!open) return
      let live = true
      request().then(value => {
        if (!live) return
        setProviders(value.providers ?? [])
        const inheritedModel = value.defaults?.agent_model || ''
        setSettings(previous => previous ?? {
          ...value.defaults,
          agent_model: inheritedModel,
          agent_model_inherited: Boolean(inheritedModel),
          delivery_mode: 'product_package',
          build_variant: 'debug',
          instructions: '',
        })
        setError('')
      }).catch(reason => { if (live) setError(reason.message) })
      return () => { live = false }
    }, [open, scope])
    const generate = async payload => {
      setWorking(true); setError('')
      try { onCreated((await request({ action: 'generate', ...payload })).task) }
      catch (reason) { setError(reason.message) }
      finally { setWorking(false) }
    }
    const { field, renderPoints, renderValueList } = viewHelpers(h, { working, openPoints: false })
    const renderCaseSummaryFields = item => {
      const rows = [
        ['用例编号', item.display_id || item.test_case_id || '未标注'],
        ['验证目标', item.verification_goal || item.summary],
        ['用例类型', item.case_type || item.test_level],
        ['观察点', item.observability],
        ['清理动作', item.cleanup],
      ].filter(([, value]) => Array.isArray(value) ? value.some(v => String(v ?? '').trim() !== '') : value != null && String(value).trim() !== '')
      return h('dl', { className: 'pangea-reading-fields', style: { marginTop: 8 } },
        ...rows.flatMap(([label, value]) => [h('dt', { key: `${label}-dt` }, label), h('dd', { key: `${label}-dd`, style: { whiteSpace: 'pre-wrap' } }, renderValueList(value))]))
    }
    const enabledRepos = (settings?.repositories || []).filter(repo => repo.enabled !== false)
    const blockingErrors = enabledRepos.map(repo => repoBlockingReason(repo, { requirePersonalBranch: true })).filter(Boolean)
    const headInjectionNotices = enabledRepos.map(formatInjectionCommitNotice).filter(Boolean)
    const dirtyRepos = enabledRepos.filter(repo => repo.source?.dirty)
    const needsRepoSetup = blockingErrors.length > 0
    return h('section', { className: standalone ? 'pangea-injection-panel is-standalone' : 'b05-card pangea-injection-panel', 'data-testid': 'fault-injection-panel' },
      styleOnce(h, 'pangea-style-fi-panel', PANEL_CSS),
      !standalone ? h('div', { className: 'b05-head-actions', style: { justifyContent: 'space-between', marginBottom: open ? 14 : 0 } },
        h('div', null, h('strong', null, '打桩补丁生成'), h('p', { className: 'b05-subtle', style: { margin: '4px 0 0' } }, selectedKeys.length ? `已选择 ${selectedKeys.length} 条用例，可在独立源码副本中生成打桩补丁。` : '选择用例生成打桩补丁。')),
        h('button', { type: 'button', className: 'btn', 'aria-expanded': open, onClick: () => setOpen(value => !value) }, open ? '收起打桩' : '打开打桩工作区'))
        : h('div', { className: 'b05-head-actions', style: { justifyContent: 'space-between', marginBottom: 14 } },
          h('p', { className: 'b05-subtle', title: runId, style: { margin: 0, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, '分析运行 · ', runId),
          h('button', { type: 'button', onClick: onBack }, '更换分析任务')),
      open ? h('div', { className: 'pangea-fi-workspace', role: 'region', 'aria-label': '新建打桩任务', tabIndex: 0 },
        standalone ? h('ol', { className: 'pangea-fi-progress', 'aria-label': '新建打桩步骤' },
          ['选择分析任务', '选择用例', '设置与生成'].map((label, index) => h('li', {
            key: label,
            'data-done': step > index + 1 ? 'true' : undefined,
            'aria-current': step === index + 1 ? 'step' : undefined,
          }, h('b', null, step > index + 1 ? '✓' : `0${index + 1}`), label))) : null,
        error ? h('div', { role: 'alert', className: 'pangea-fi-banner danger' }, h('span', null, error)) : null,
        handoffNote && standalone && step === 2 ? h('div', { role: 'status', className: 'pangea-fi-banner info' },
          h('span', null, handoffNote),
          selectedKeys.length && settings ? h('button', { type: 'button', className: 'primary', onClick: () => setStep(3) }, '直接进入设置与生成') : null) : null,
        standalone && step === 2 ? h('section', null,
          h('div', { className: 'pangea-fi-toolbar' },
            h('input', { type: 'search', 'aria-label': '搜索打桩用例', placeholder: '搜索用例编号或名称…', value: query, onChange: event => setQuery(event.target.value) }),
            h('div', { className: 'pangea-fi-filter-pills', role: 'group', 'aria-label': '按打桩建议筛选' },
              [['all', `全部 ${cases.length}`], ['recommended', `推荐打桩 ${recommendedKeys.length}`], ['explicit', `预设桩点 ${explicitKeys.length}`]].map(([id, label]) => h('button', {
                key: id, type: 'button', 'aria-pressed': tierFilter === id, onClick: () => setTierFilter(id),
              }, label))),
            recommendedKeys.length ? h('button', { type: 'button', disabled: recommendedKeys.every(k => selectedKeys.includes(k)), onClick: () => setChosen(prev => [...new Set([...prev, ...recommendedKeys])]) }, `全选推荐（${recommendedKeys.length}）`) : null,
            selectableKeys.length && selectableKeys.length !== recommendedKeys.length ? h('button', { type: 'button', disabled: selectedKeys.length === selectableKeys.length, onClick: () => setChosen(selectableKeys) }, `全选可选（${selectableKeys.length}）`) : null,
            selectedKeys.length ? h('button', { type: 'button', onClick: () => setChosen([]) }, '清空选择') : null,
            h('span', { role: 'status', style: { marginLeft: 'auto', fontSize: 13, color: '#5e6773', fontWeight: 600 } }, `已选择 ${selectedKeys.length} 条`)),
          h('div', { className: 'pangea-fi-picker' },
            h('div', { className: 'pangea-fi-case-list' }, cases.filter(item => {
              const cand = candidateOf(item)
              if (tierFilter === 'recommended' && !['explicit', 'recommended'].includes(cand.tier)) return false
              if (tierFilter === 'explicit' && cand.tier !== 'explicit') return false
              return `${item.display_id || ''} ${readable(item.title)}`.toLowerCase().includes(query.toLowerCase())
            }).map((item, index) => {
              const cand = candidateOf(item)
              return h('div', { key: `${keyOf(item)}:${index}`, className: 'pangea-fi-case-row' },
                h('input', { type: 'checkbox', 'aria-label': `选择打桩用例 ${readable(item.title)}`, checked: selectedKeys.includes(keyOf(item)), disabled: !cand.selectable, onChange: event => setChosen(previous => event.target.checked ? [...new Set([...previous, keyOf(item)])] : previous.filter(key => key !== keyOf(item))) }),
                h('button', { type: 'button', 'aria-pressed': focusedCase === item, onClick: () => setFocused(keyOf(item)) },
                  item.display_id || item.test_case_id ? h('span', { className: 'pangea-fi-case-id' }, item.display_id || item.test_case_id) : null,
                  readable(item.title),
                  h('span', { className: `pangea-fi-tier ${cand.tier}` }, cand.label),
                  !cand.selectable ? h('small', null, cand.reason) : null))
            })),
            h('article', { className: 'pangea-fi-case-detail', 'aria-label': '打桩用例详情' }, focusedCase ? h(React.Fragment, { key: keyOf(focusedCase) },
              h('h3', { style: { marginTop: 0 } },
                focusedCase.display_id ? h('span', { className: 'pangea-fi-case-id' }, focusedCase.display_id) : null,
                readable(focusedCase.title)),
              h('p', { className: 'b05-subtle' }, readable(candidateOf(focusedCase).reason)),
              ...[['preconditions', '前置条件', focusedCase.preconditions],
                ['steps', '操作步骤', Array.isArray(focusedCase.steps) && focusedCase.steps.length ? focusedCase.steps : Array.isArray(focusedCase.step_pairs) ? focusedCase.step_pairs.map((s, i) => s?.action ? `${i + 1}. ${s.action}` : '').filter(Boolean) : focusedCase.steps],
                ['expected_results', '预期结果', Array.isArray(focusedCase.expected_results) && focusedCase.expected_results.length ? focusedCase.expected_results : Array.isArray(focusedCase.step_pairs) ? focusedCase.step_pairs.map((s, i) => s?.expected ? `${i + 1}. ${s.expected}` : '').filter(Boolean) : focusedCase.expected_results],
                ...(returns ? [['request_returns', '逐笔核对业务返回', returns]] : [])].map(([key, label, val]) => h('section', { key }, h('h4', null, label), h('pre', null, readable(val) || '未提供'))),
              h('h4', null, '打桩信息'), renderPoints((focusedCase.instrumentation || focusedCase.source_record?.body?.instrumentation)?.points),
              h('details', null, h('summary', null, '完整用例信息'), renderCaseSummaryFields(focusedCase))) : h('p', null, '当前分析任务暂无用例'))),
          h('footer', { className: 'pangea-fi-footer' },
            h('button', { type: 'button', onClick: onBack }, '上一步'),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
              !selectedKeys.length ? h('span', { style: { fontSize: 12, color: '#5e6773' } }, '请先勾选至少 1 条用例') : null,
              h('button', { type: 'button', className: 'primary', disabled: !selectedKeys.length || !settings, onClick: () => setStep(3) }, '下一步：设置与生成')))) : null,
        (!standalone || step === 3) && settings ? h('section', { className: 'pangea-fi-create' },
          h('h3', { style: { marginTop: 0 } }, '设置与生成'),
          h('details', null, h('summary', null, `已选择 ${selectedKeys.length} 条用例`), h('p', { className: 'pangea-fi-scroll' }, selectedCases.map(item => `${item.display_id ? `${item.display_id} ` : ''}${readable(item.title)}`).join('、') || '请先选择用例')),
          blockingErrors.length ? h('div', { role: 'alert', className: 'pangea-fi-banner danger' },
            h('div', null, blockingErrors.map((msg, idx) => h('p', { key: idx, style: { margin: idx ? '4px 0 0' : 0 } }, msg))),
            h('button', { type: 'button', onClick: () => {
              setRepoSetupOpen(true)
              const quiet = globalThis.document?.documentElement?.dataset?.pangeaMotion === 'quiet' ||
                globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
              repoDetailsRef.current?.scrollIntoView?.({ behavior: quiet ? 'instant' : 'smooth', block: 'nearest' })
            } }, '定位仓库配置')) : null,
          headInjectionNotices.length ? h('div', { role: 'status', className: 'pangea-fi-banner warn', style: { display: 'block' } },
            headInjectionNotices.map((msg, idx) => h('p', { key: idx, style: { margin: idx ? '4px 0 0' : 0 } }, msg))) : null,
          dirtyRepos.length ? h('div', { role: 'status', className: 'pangea-fi-banner info' },
            h('span', null, `${dirtyRepos.map(repo => repo.repo_id).join('、')} 工作区存在未提交改动，这些改动保留在本地，不参与打桩。`)) : null,
          h('div', { style: { marginTop: 14 } },
            h('div', { style: grid },
              h('div', { className: 'pangea-fi-field' }, h('span', null, '执行器'),
                h('select', { 'aria-label': '打桩执行器', value: providerReady ? settings.provider_id : '', disabled: working || !discovery.available,
                  onChange: event => setSettings({ ...settings, provider_id: event.target.value, agent_model: '', agent_model_inherited: false }) },
                  h('option', { value: '' }, discovery.available ? '选择执行器' : discovery.loading ? '正在读取外部 Agent…' : '暂无可用执行器'),
                  providers.map(provider => h('option', { key: provider.id, value: provider.id }, provider.label))),
                h('button', { type: 'button', style: { justifySelf: 'start', minHeight: 30, fontSize: 12 }, disabled: working || discovery.loading,
                  onClick: discovery.refresh }, discovery.loading && waitMark(h, 'thinking'), '重新检测')),
              h('div', { className: 'pangea-fi-field' },
                h('label', { style: { display: 'grid', gap: 6 } }, h('span', null, '打桩模型'), h('select', { 'aria-label': '打桩模型', value: effectiveSettings?.agent_model || '', disabled: working || !modelCatalog,
                  onChange: event => setSettings({ ...settings, agent_model: event.target.value, agent_model_inherited: false }) },
                  h('option', { value: '' }, modelMode === 'working' ? '正在读取模型…' : modelCatalog?.current_model ? `使用 Agent 默认（${modelCatalog.current_model}）` : '请选择可用模型'),
                  (modelCatalog?.models || []).map(model => h('option', { key: model.id, value: model.id }, model.label && model.label !== model.id ? `${model.label} · ${model.id}` : model.id)))),
                h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
                  modelFeedback(h, modelMode, discovery.message || modelSelection.message),
                  h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12 }, disabled: working || !providerReady || modelState.status === 'loading', onClick: () => setModelRefresh(value => value + 1) }, '刷新模型'))),
              field('任务名称', settings.name, value => setSettings({ ...settings, name: value }), { placeholder: '可选，便于区分多次打桩任务' }),
              h('label', { className: 'pangea-fi-field' }, h('span', null, '交付形态'),
                h('select', { 'aria-label': '交付形态', value: normalizeDeliveryMode(settings.delivery_mode), disabled: working, onChange: event => setSettings({ ...settings, delivery_mode: event.target.value }) },
                  h('option', { value: 'product_package' }, DELIVERY_MODE_LABELS.product_package),
                  h('option', { value: 'unit_test' }, DELIVERY_MODE_LABELS.unit_test))),
              normalizeDeliveryMode(settings.delivery_mode) === 'product_package'
                ? h('label', { className: 'pangea-fi-field' }, h('span', null, '目标部署变体'),
                    h('select', { 'aria-label': '目标部署变体', value: normalizeBuildVariant(settings.build_variant), disabled: working, onChange: event => setSettings({ ...settings, build_variant: event.target.value }) },
                      h('option', { value: 'debug' }, BUILD_VARIANT_LABELS.debug),
                      h('option', { value: 'hitest' }, BUILD_VARIANT_LABELS.hitest)),
                    h('span', { style: { fontSize: 12, fontWeight: 400, color: '#5e6773' } }, '部署变体用于核验和补丁复用检查，不控制流水线编译。'))
                : null),
            enabledRepos.length ? h(SyncPanel, { key: syncKey(enabledRepos), cwd, dataRoot, repositories: enabledRepos, disabled: working, onBusy: setSyncing })
              : h('p', { role: 'alert' }, '请在代码来源与高级设置中选择仓库。'),
            h('details', { ref: repoDetailsRef, className: 'pangea-fi-technical', open: needsRepoSetup || repoSetupOpen || undefined },
              h('summary', null, '代码来源与高级设置'),
              defaults ? h('fieldset', { className: 'pangea-fi-repo-box' },
                h('legend', null, '本次打桩预算'),
                h('p', { className: 'b05-subtle', style: { fontSize: 12 } }, '留空使用默认值。达到探索预算后，执行器会尝试停止探索并写出结果。总时长已包含写出时间。'),
                h('div', { style: grid }, budgetFields.map(([key, label, scale]) => h('label', { key, className: 'pangea-fi-field' },
                  h('span', null, label),
                  h('input', { type: 'text', inputMode: 'numeric', 'aria-label': label, disabled: working,
                    placeholder: `默认 ${defaults[key] / scale}`, value: budgetInputs[key] ?? '',
                    onChange: event => setBudgetInputs({ ...budgetInputs, [key]: event.target.value }) }))))) : null,
              h(RepositorySettings, { cwd, dataRoot, defaultOpen: needsRepoSetup || repoSetupOpen, repositories: settings.repositories || [], onSaved: async () => {
                const value = await request()
                setSettings(previous => ({ ...previous, repositories: value.defaults.repositories.map(repo => ({
                  ...repo, enabled: previous.repositories.find(item => item.repo_id === repo.repo_id)?.enabled !== false,
                })), pipeline_url: value.defaults.pipeline_url }))
              } }),
              (settings.repositories ?? []).map((repo, index) => h('fieldset', { key: repo.repo_id, className: 'pangea-fi-repo-box' },
                h('legend', null, h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 } }, h('input', { type: 'checkbox', checked: repo.enabled !== false, disabled: working || syncing, 'aria-label': `本次包含 ${repo.repo_id}`, onChange: event => setSettings({ ...settings, repositories: settings.repositories.map((item, at) => at === index ? { ...item, enabled: event.target.checked } : item) }) }), readable(repo.repo_id))),
                h('p', { style: { fontSize: 12, color: '#5e6773' } }, '分析目录当前源码：', sourceLabel(repo.source)),
                repo.comparison?.changed_count ? h('p', { style: { fontSize: 12 } }, `分析快照中有 ${repo.comparison.changed_count} 个文件与本地提交不同。生成时会在同步后的副本重新定位桩点。`) : null,
                repo.comparison?.eol_only_count ? h('p', { style: { fontSize: 12, color: '#5e6773' } }, `${repo.comparison.eol_only_count} 个文件仅 CRLF/LF 换行符不同，单独记录，不计入内容变化。`) : null,
                repo.comparison?.error ? h('p', { role: 'alert', style: { color: '#b62836', fontSize: 12 } }, repo.comparison.error) : null,
                h('p', { style: { fontSize: 12, color: '#5e6773' } }, `Git 仓库：${repo.source_path}；远端：${repo.remote}；个人分支：${repo.personal_branch || '未配置（生成前需配置）'}`)))),
            budgetError ? h('div', { role: 'alert', className: 'pangea-fi-banner danger' }, `高级设置中的${budgetError}`) : null,
            h('p', { className: 'b05-subtle', style: { fontSize: 12 } }, '生成前先核对分支更新。合并冲突会在调用模型前提示。'),
            field('补充说明', settings.instructions, value => setSettings({ ...settings, instructions: value }), { multiline: true, placeholder: '可选：补充模块 diagnose/pgd 命令参数、单次触发控制文件路径（如 /dev/shm/...）或构建约束…' }),
            h('footer', { className: 'pangea-fi-footer' },
              standalone ? h('button', { type: 'button', disabled: working || syncing, onClick: () => setStep(2) }, '上一步') : h('span', null),
              h('button', { type: 'button', className: 'btn primary', disabled: working || syncing || !modelSelection.ready || !selectedKeys.length || !enabledRepos.length || blockingErrors.length > 0 || Boolean(budgetError),
                onClick: () => generate({ ...generationSettings, budget, agent_model: modelSelection.model, agent_catalog_id: modelSelection.catalogId, repositories: enabledRepos, case_keys: selectedKeys }) }, working && waitMark(h), working ? '正在提交…' : standalone ? '生成打桩修改' : `生成打桩修改（${selectedKeys.length} 条用例）`))))
          : !settings && !error ? h('p', { className: 'pangea-fi-surface', role: 'status' }, waitMark(h), '正在读取打桩设置…') : null,
        ) : null)
  }
}

export function createFaultInjectionTaskDetail(React) {
  const h = React.createElement
  return function FaultInjectionTaskDetail({ runId, taskId, inspect = false, dataRoot, cwd, visible = true, reload = 0, initialBuildId, initialCaseKey, handoffId, onSwitch, onOpenBuild, onOpenLiveVerification, onOpenPoints }) {
    const [reuse, setReuse] = React.useState(null)
    const [historyPage, setHistoryPage] = React.useState(0)
    const [profileKey, setProfileKey] = React.useState('')
    const [selection, setSelection] = React.useState(null)
    const [buildDrafts, setBuildDrafts] = React.useState(() => new Map())
    const [notice, setNotice] = React.useState('')
    const [error, setError] = React.useState('')
    const [pendingAction, setWorking] = React.useState('')
    const working = Boolean(pendingAction)
    const scope = JSON.stringify([runId, taskId, dataRoot, cwd])
    const handoff = JSON.stringify([scope, handoffId, initialBuildId, initialCaseKey])
    const query = { run_id: runId, ...(dataRoot ? { data_root: dataRoot } : {}), ...(cwd ? { cwd } : {}), task_id: taskId }
    const request = payload => injectionRequest({ ...query, ...payload })
    const snapshot = useInjectionRead(React, {
      query, visible: visible && !working, reload: JSON.stringify([reload, handoff]), active: inProgress,
      select: ({ task }) => {
        if (!task || task.id !== taskId || (task.run_id && task.run_id !== runId)) throw new Error('打桩任务与当前分析不匹配。')
        return task
      },
    })
    const task = snapshot.data
    const activeAction = React.useRef(0)
    const [checkingReuse, setCheckingReuse] = React.useState(false)
    const reuseRequest = React.useRef(0)
    React.useEffect(() => {
      setWorking(false)
      setSelection(null)
      setBuildDrafts(new Map())
      return () => { activeAction.current++ }
    }, [scope])
    React.useEffect(() => {
      setHistoryPage(0)
      setError('')
      setNotice('')
    }, [handoff])
    React.useEffect(() => {
      const requestId = ++reuseRequest.current
      const check = Boolean(visible && inspect && task?.result_saved && !busy(task))
      setReuse(null)
      setCheckingReuse(check)
      if (check) {
        request({ action: 'inspect-reuse' }).then(value => {
          if (requestId === reuseRequest.current) setReuse(value.plan)
        }).catch(reason => {
          if (requestId === reuseRequest.current) setError(reason.message)
        }).finally(() => {
          if (requestId === reuseRequest.current) setCheckingReuse(false)
        })
      }
      return () => { reuseRequest.current++ }
    }, [scope, visible, inspect, task?.result_saved, task?.status, task?.build_variant])
    const running = busy(task)
    const act = async (action, extra = {}) => {
      const version = ++activeAction.current
      reuseRequest.current++
      setCheckingReuse(false)
      snapshot.stop()
      setWorking(action); setError(''); setNotice('')
      try {
        const value = await request({ action, ...extra })
        if (version !== activeAction.current) return
        if (action === 'inspect-reuse') { setReuse(value.plan); return }
        if (value.task.id !== taskId) { onSwitch(value.task); return }
        snapshot.publish(value.task)
        if (action === 'verify') {
          setBuildDrafts(previous => {
            const cases = new Map(draft?.cases)
            cases.delete(extra.verification.case_key)
            return new Map(previous).set(buildId, {
              source: packageKey(savedBuild(value.task, buildId)), logText: draft?.logText, cases,
            })
          })
        }
        if (['configure', 'verify'].includes(action)) setNotice('已保存')
      } catch (reason) { if (version === activeAction.current) setError(reason.message) }
      finally {
        if (version === activeAction.current) {
          setWorking(false)
          snapshot.retry()
        }
      }
    }
    const banners = [
      readFailure(h, snapshot, working),
      working && h('div', { key:'action', role:'status', className:'pg-operation-band' },
        waitMark(h, pendingAction === 'cancel' ? 'stopping' : 'working'),
        ({'inspect-reuse':'正在核对复用条件…', 'reuse-result':'正在试应用已有补丁…', cancel:'正在请求停止…', revalidate:'正在重新验收…', verify:'正在保存核验结果…' })[pendingAction] || '正在提交打桩操作…'),
      error ? h('div', { key: 'error', role: 'alert', className: 'pangea-fi-banner danger' }, h('span', null, error)) : null,
      notice ? h('div', { key: 'notice', role: 'status', className: 'pangea-fi-banner good' }, h('span', null, notice)) : null,
    ]
    if (!task) return h('section', { className: 'pangea-injection-panel is-standalone', 'data-testid': 'fault-injection-task' }, styleOnce(h, 'pangea-style-fi-panel', PANEL_CSS),
      ...banners, snapshot.error ? null : h('p', { role: 'status', className: 'pangea-fi-surface' }, waitMark(h), '正在读取打桩任务…'))
    const profiles = Array.isArray(task.result?.profiles) ? task.result.profiles : []
    const profile = profiles.find(item => item.case_key === profileKey) || profiles[0]
    const includable = Boolean(task.result_saved && task.generation_complete !== false && ['ready', 'pushed'].includes(task.status)
      && (!task.point_state?.revised || task.point_state.active_point_ids.length))
    const pushedBuilds = Array.isArray(task.pushed_builds) && task.pushed_builds.length
      ? task.pushed_builds
      : (task.latest_pushed_build ? [task.latest_pushed_build] : [])
    // The handoff selects a build and case even when two consecutive visits
    // have the same target. Only local edits override a refreshed receipt.
    const cursor = selection?.handoff === handoff ? selection : null
    const buildId = cursor?.buildId || initialBuildId || (!task.build_unavailable && pushedBuilds[0]?.build_id) || ''
    const selectedPushedBuild = pushedBuilds.find(item => item.build_id === buildId)
    const needsBuild = Boolean((buildId || task.build_unavailable) && !selectedPushedBuild)
    const { field, renderSteps, renderPoints } = viewHelpers(h, { working: working || needsBuild, openPoints: true })
    const recognition = task.point_state?.recognition
    const revised = task.point_state?.revised
    const historical = revised && task.point_state.build_id !== buildId
    const availableCases = revised && !historical ? task.point_state.eligible_case_keys : task.case_keys
    const canStart = !historical && !task.point_state?.requires_rebuild && (!revised || availableCases.length > 0)
    const requestedCase = cursor?.caseKey ?? (initialCaseKey || availableCases[0] || '')
    const caseKey = task.case_keys.includes(requestedCase) ? requestedCase : ''
    const registered = savedBuild(task, buildId)
    const source = packageKey(registered)
    const local = buildDrafts.get(buildId)
    const draft = !needsBuild && local?.source === source ? local : null
    const currentResults = needsBuild || draft?.packageChanged ? new Map() : latestBuildVerifications(task, buildId)
    const build = needsBuild ? { build_id: '', url: '', package_id: '', package_sha256: '', notes: '' }
      : draft?.build ?? buildForm(registered, selectedPushedBuild)
    const logText = draft?.logText || ''
    const verification = {
      result: 'not_run', hits: '', notes: '',
      ...(!needsBuild && caseKey ? draft?.cases?.get(caseKey) ?? currentResults.get(caseKey) : null),
      case_key: caseKey,
    }
    const select = (key, id = buildId) => setSelection({ handoff, buildId: id, caseKey: key })
    const updateBuild = (patch, key = caseKey) => {
      if (needsBuild) return
      select(key)
      setBuildDrafts(previous => {
        const current = previous.get(buildId)
        return new Map(previous).set(buildId, { source, ...(current?.source === source ? current : null), ...patch })
      })
    }
    const setBuild = next => {
      const renamed = build.package_id !== next.package_id
      if (!renamed && build.package_sha256 === next.package_sha256) return updateBuild({ build: next })
      // A package replacement invalidates all case results, including parsed log drafts.
      setNotice('')
      updateBuild({ build: renamed ? { ...next, package_sha256: '' } : next,
        packageChanged: true, cases: new Map(), logText: '' })
    }
    const setLogText = logText => updateBuild({ logText })
    const setVerification = (value, entries = [value]) => {
      const cases = new Map(draft?.cases)
      for (const entry of entries) cases.set(entry.case_key, entry)
      updateBuild({ cases }, value.case_key)
    }
    const history = Array.isArray(task.verification) ? task.verification : []
    const historyIndex = Math.min(historyPage, Math.max(0, Math.ceil(history.length / PAGE_SIZE) - 1))
    const historyEnd = history.length - historyIndex * PAGE_SIZE
    const verificationSource = (receipt, label = '查看来源核验') => {
      const buildId = receipt?.build?.build_id
      if (!onOpenLiveVerification || !receipt?.source_verify_id || !buildId || task.id !== taskId || task.run_id !== runId
          || !task.case_keys.includes(receipt.case_key) || !pushedBuilds.some(item => item.build_id === buildId)) return null
      return h('button', { type: 'button', className: 'btn', disabled: working,
        onClick: () => onOpenLiveVerification({ mode: 'view_verification', verifyId: receipt.source_verify_id,
          runId, faultInjectionTaskId: taskId, faultInjectionBuildId: buildId, caseKeys: [receipt.case_key] }),
      }, label)
    }
    // Only surface saved receipts for this exact build. A draft, an old push
    // or an unbound legacy record must not explain the current failure.
    const issues = selectedPushedBuild ? task.case_keys.map(key => currentResults.get(key)).filter(item =>
      item?.execution_status === 'infra_error' || (isVerifiedExecution(item) && item.result !== 'passed')) : []
    const issueTitles = issues.length ? new Map((task.cases || []).map(row => [row.case_key, row.title])) : null
    const renderIssue = item => {
      const reason = item.execution_status === 'infra_error' ? '执行或清理异常，结论待定'
        : item.result === 'not_triggered' ? '目标故障未触发'
          : item.risk_verdict === 'confirmed' ? '风险已复现' : '用例未通过'
      const title = issueTitles.get(item.case_key)
      return h('div', { className: 'fi-receipt-issue', key: item.case_key },
        h('div', null,
          h('strong', null, reason, ' · ', buildId),
          h('p', null, [item.case_key, readable(title)].filter(Boolean).join(' · ')),
          item.notes ? h('p', { className: 'fi-notes' }, readable(item.notes)) : null),
        verificationSource(item, '打开核验详情'))
    }
    const passedCount = task.case_keys.filter(key => isVerifiedExecution(currentResults.get(key)) && currentResults.get(key).result === 'passed').length
    const pinned = Boolean(cursor?.buildId || initialBuildId)
    const attempt = pinned ? selectedPushedBuild : latestAttempt(task)
    const previous = selectedPushedBuild && (historical || Boolean(currentRollback(task)) || busy(task) || (attempt && (attempt.build_id !== buildId || busy(attempt) || statusTone(attempt.status) === 'danger')))
    const saved = task.case_keys.map(key => currentResults.get(key)).filter(Boolean)
    const process = injectionProcess({
      ...task, includable, latest_pushed_build: selectedPushedBuild, case_count: availableCases.length,
      passed_count: passedCount, verified_count: saved.filter(isVerifiedExecution).length,
      infra_error_count: saved.filter(item => item.execution_status === 'infra_error').length,
    }, attempt)
    const scopeLabel = task.build_unavailable ? '历史构建' : previous ? '上次推送' : pinned ? '所选构建' : '当前构建'
    const branchText = selectedPushedBuild?.branch || (!needsBuild && !pushedBuilds.length ? task.branch : '')
    const canVerify = Boolean(includable || pushedBuilds.length || (task.repositories || []).some(repo => repo.commit))
    const activeCommits = needsBuild ? [] : selectedPushedBuild?.commits
      || (!pushedBuilds.length && task.build?.commits)
      || (task.repositories || []).filter(repo => repo.commit).map(repo => ({ repo_id: repo.repo_id, commit: repo.commit }))
    return h('section', { className: 'pangea-injection-panel is-standalone', 'data-testid': 'fault-injection-task' }, styleOnce(h, 'pangea-style-fi-panel', PANEL_CSS),
      ...banners,
      h('div', { className: 'pangea-fi-task-card' },
        requestedCase && !caseKey ? h('div', { className: 'pangea-fi-banner warn', role: 'alert' },
          `当前任务没有用例 ${requestedCase}，请重新选择。`) : null,
        task.build_unavailable ? h('div', { className: 'pangea-fi-banner warn', role: 'alert' },
          unavailableMessage(task), selectedPushedBuild ? '当前查看的是历史构建。'
            : pushedBuilds.length ? '如需查看历史构建，请手动选择。' : '当前没有可选构建。')
        : needsBuild ? h('div', { className: 'pangea-fi-banner warn', role: 'alert' },
          `未找到原核验对应的构建 ${buildId}。`, pushedBuilds.length ? '如需查看其他构建，请手动选择。' : '当前没有可选构建。') : null,
        inProgress(task) && snapshot.updated ? h('div', { className: 'pangea-fi-refresh' }, '运行中 · 自动刷新 · 最近同步 ', snapshot.updated.toLocaleTimeString()) : null,
        h('div', { className: 'fi-form-heading', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
          h('div', null,
            h('h3', { style: { margin: 0 } }, task.name || task.cases?.[0]?.title || '打桩任务'),
            h('p', { className: 'b05-subtle', style: { margin: '6px 0 0', fontSize: 13 } },
              `${availableCases.length} 条用例 · ${revised && !historical ? task.point_state.active_point_ids.length : task.result?.points?.length || 0} 个桩点 · ${needsBuild ? '尚未选择构建' : selectedPushedBuild ? `${scopeLabel} ${passedCount}/${availableCases.length} 通过` : '尚未推送'}`,
              branchText ? h(React.Fragment, null, ' · 个人分支 ', h('code', null, branchText)) : null)),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
            recognition && onOpenPoints && h('button', { type: 'button', className: 'btn', disabled: working || Boolean(snapshot.error),
              onClick: () => onOpenPoints(task) }, recognition.status === 'verified'
              ? '桩点变更 · 已识别 ' + recognition.confirmed + '/' + recognition.total : '查看未确认的桩点归属'),
            includable && !previous && canStart && onOpenLiveVerification ? h('button', { type: 'button', className: 'primary', disabled: working || needsBuild, onClick: () => onOpenLiveVerification({ mode: 'fault_injection', runId, faultInjectionTaskId: task.id, taskBuildId: selectedPushedBuild?.build_id, name: `核验 · ${task.name || task.id}` }) }, '烧包后去真机核验') : null,
            busy(task) ? h('button', { type: 'button', className: 'btn destructive', disabled: working, onClick: () => act('cancel') }, '停止本次操作') : null)),
        revised && h('p', { className: 'pangea-fi-banner warn', role: 'status' }, historical ? '这是历史构建，原有记录仅供查阅。'
          : task.point_state.requires_rebuild ? '桩点已变更。请在内网构建的产物页登记当前提交的新包，再启动核验。'
          : '仅核验仍具备全部所需桩点的用例。'),
        !needsBuild ? processDetail(React, process, INJECTION_STATUS_LABELS[task.status], { kind: 'injection', monitor: true, visible, stale: Boolean(snapshot.error), task, build: attempt }) : null,
        task.error ? h('div', { role: 'alert', className: 'pangea-fi-banner danger', style: { display: 'block' } },
          h('p', { style: { margin: 0, fontWeight: 600 } }, task.failure_phase === 'preparing' ? '准备源码失败，尚未开始生成打桩修改。' : '本次操作未完成。'),
          h('details', { open: task.failure_phase === 'preparing' || Boolean(task.generation_complete) || undefined }, h('summary', null, '查看错误详情'), h('pre', { style: { whiteSpace: 'pre-wrap', margin: '6px 0 0' } }, task.error))) : null,
        issues.length ? h('section', { className: 'pangea-fi-banner warn fi-issues', 'aria-label': task.build_unavailable ? '历史构建异常用例' : previous ? '上次推送异常用例' : '当前构建异常用例' },
          renderIssue(issues[0]),
          issues.length > 1 ? h('details', { key: buildId }, h('summary', null, '另有 ' + (issues.length - 1) + ' 条异常用例'),
            issues.slice(1).map(renderIssue)) : null) : null,
        Array.isArray(task.notices) && task.notices.length ? h('div', { role: 'status', className: 'pangea-fi-banner warn', style: { display: 'block' } }, task.notices.map((text, index) => h('p', { key: index, style: { margin: index ? '6px 0 0' : 0 } }, text))) : null,
        task.reused_from ? h('p', { className: 'b05-subtle', style: { fontSize: 12 } }, '本任务直接复用了已留存的生成结果，未调用模型。') : null,
        task.telemetry ? h('p', { className: 'b05-subtle', style: { fontSize: 12, margin: '6px 0 0' } }, executionSummary(task.telemetry)) : null,
        !running && task.result_saved ? h('section', { className: 'pangea-fi-repo-box', 'aria-label': '打桩复用核对' },
          h('header', { className: 'fi-reuse-head' },
            h('div', null, h('strong', null, '复用已有补丁'),
              h('p', { className: 'b05-subtle' }, '对照当前代码和所选用例，检查这份补丁能否继续使用。')),
            h('button', { type: 'button', disabled: working || checkingReuse, onClick: () => act('inspect-reuse') }, checkingReuse && waitMark(h), checkingReuse ? '正在核对复用条件…' : reuse ? '重新核对复用条件' : '核对打桩复用')),
          reuse ? h('div', { style: { fontSize: 13, overflowWrap: 'anywhere' } },
            h('p', null, '本次操作包含原打桩任务全部 ' + reuse.case_keys.length + ' 条用例 · ' + reuse.case_keys.join('、')),
            h('p', null, DELIVERY_MODE_LABELS[reuse.delivery_mode] + ' · ' + BUILD_VARIANT_LABELS[reuse.build_variant] + ' · 复用前重新检查同步基线，新包需重新实测。'),
            reuse.repositories.map(repo => h('div', { key: repo.repo_id }, repo.repo_id + ' · ' + (repo.path || '仓库不可用'),
              h('code', null, ' ' + (repo.before?.slice(0, 12) || '未知') + ' → ' + (repo.after?.slice(0, 12) || '未知')),
              repo.before !== repo.after ? ' · 基线已变化' : '', repo.dirty ? ' · 未提交改动不参与' : '')),
            [...reuse.blockers, ...reuse.reasons].map((reason, i) => h('p', { key: i, className: 'pangea-fi-banner warn' }, reason)),
            reuse.can_reuse ? h('p', null, '用例、仓库和交付形态一致。先在独立副本试应用，失败时停止，不会自动调用模型。') : null,
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
              h('button', { type: 'button', disabled: working || !reuse.can_reuse, onClick: () => act('reuse-result', { reuse_revision: reuse.revision }) }, '试应用并复用（不调用模型）'),
              h('button', { type: 'button', disabled: working || !reuse.can_reference, onClick: () => act('retry-with-reference', { reuse_revision: reuse.revision }) }, '参考上次结果重新生成（调用模型）'))) : null)
          : inspect && !running ? h('p', null, '当前打桩任务没有可复用的生成结果。') : null,
        ['failed', 'cancelled', 'interrupted'].includes(task.status) && !task.generation_complete ? h('div', { style: { marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 } },
          task.result_saved ? h('button', { type: 'button', className: 'primary', disabled: working, onClick: () => act('revalidate') }, '原地重新验收（不调用模型）') : null,
          h('button', { type: 'button', className: task.result_saved ? '' : 'primary', style: { marginLeft: 0 }, disabled: working, onClick: () => act('retry') }, '沿用本任务配置重新生成')) : null,
        includable ? h('section', { className: 'pangea-fi-repo-box', style: { marginTop: 14 } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
            h('div', null,
              h('strong', null, '补丁就绪，可加入合成出包'),
              h('p', { className: 'b05-subtle', style: { margin: '4px 0 0', fontSize: 12 } },
                task.latest_build
                  ? `最近出包状态：${BUILD_STATUS_LABELS[task.latest_build.status] || task.latest_build.status}${task.latest_build.commits?.length ? `（${task.latest_build.commits.map(c => `${c.repo_id} ${String(c.commit || '').slice(0, 12)}`).join('、')}）` : ''}`
                  : '出包时会再次检查来源分支和个人分支的更新，然后合成勾选的补丁。')),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
              onOpenBuild ? h('button', { type: 'button', className: 'btn primary', disabled: working, onClick: () => onOpenBuild({ run_id: task.run_id, task_id: task.id }) }, '加入出包 / 推送个人分支') : null,
              h('button', { type: 'button', style: { marginLeft: 0 }, disabled: working, onClick: () => act('retry') }, '沿用本任务配置重新生成')))) : null,
        task.result ? (() => {
          const delivery = task.result?.delivery || null
          const verifyInfo = buildArtifactVerifyCommands(task, task.build_variant)
          const replaceFiles = verifyInfo.replace_files
          const copyText = async (text, okMsg) => {
            try { await navigator.clipboard.writeText(text); setNotice(okMsg) }
            catch { setError('复制失败，请手动选中复制') }
          }
          return h('section', { className: 'pangea-fi-repo-box', style: { marginTop: 14, borderColor: '#cfe0ee', background: '#fbfdff' }, 'data-testid': 'fault-injection-replace-files' },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 8 } },
              h('div', null,
                h('strong', null, '产物归属、应单独替换的文件与部署核验'),
                h('p', { className: 'b05-subtle', style: { margin: '4px 0 0', fontSize: 12 } },
                  `交付形态：${DELIVERY_MODE_LABELS[normalizeDeliveryMode(task.delivery_mode ?? delivery?.mode)]} · 当前变体：${verifyInfo.variant_label}`)),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' } },
                  '目标部署变体',
                  h('select', {
                    'aria-label': '切换目标部署变体',
                    value: verifyInfo.variant,
                    disabled: working || busy(task),
                    style: { minHeight: 30, padding: '3px 8px', fontSize: 12, width: 'auto', marginTop: 0 },
                    onChange: event => act('set-variant', { build_variant: event.target.value }),
                  },
                  h('option', { value: 'debug' }, BUILD_VARIANT_LABELS.debug),
                  h('option', { value: 'hitest' }, BUILD_VARIANT_LABELS.hitest))),
                replaceFiles.length ? h('button', {
                  type: 'button',
                  style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 },
                  onClick: () => copyText(replaceFiles.map(item => item.artifact).join('\n'), '已复制受影响产物清单'),
                }, '复制文件清单') : null)),
            h('div', { role: 'status', className: 'pangea-fi-banner info', style: { margin: '8px 0' } }, h('span', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.6 } }, verifyInfo.variant_hint + ' 切换变体会影响核验指引和旧补丁复用，不控制流水线编译。请在构建设置核对主包规则。')),
            delivery?.build_requirement ? h('p', { style: { fontSize: 13, margin: '8px 0', whiteSpace: 'pre-wrap', lineHeight: 1.6 } }, h('strong', null, '构建前提：'), delivery.build_requirement) : null,
            replaceFiles.length
              ? h('table', { className: 'pangea-fi-table', 'aria-label': '应单独替换的文件清单', style: { marginTop: 8 } },
                  h('thead', null, h('tr', null, ...['受影响产物 / 应替换文件', '类型', '对应修改源码', '构建依据', '打包或替换说明'].map(label => h('th', { key: label }, label)))),
                  h('tbody', null, replaceFiles.map((item, idx) => h('tr', { key: `${item.artifact}:${idx}` },
                    h('td', null,
                      h('code', { style: { fontWeight: 600 } }, item.artifact),
                      h('div', { style: { marginTop: 4 } }, h('button', {
                        type: 'button',
                        style: { minHeight: 24, padding: '2px 8px', fontSize: 11 },
                        onClick: () => copyText(item.artifact, `已复制 ${item.artifact}`),
                      }, '复制'))),
                    h('td', null, ARTIFACT_KIND_LABELS[item.kind] || item.kind),
                    h('td', null, item.source_files.map((src, sIdx) => h('div', { key: sIdx }, h('code', null, src)))),
                    h('td', null, item.build_evidence || '—'),
                    h('td', null, item.post_replace_action || '—')))))
              : h('p', { className: 'b05-subtle', style: { fontSize: 12 } }, '此历史任务未包含结构化替换文件清单，请参考下方“待合成补丁差异”或重新生成。'),
            verifyInfo.markers.length ? h('details', { style: { marginTop: 10 } },
              h('summary', null, '部署核验命令与桩标识'),
              h('p', { style: { fontSize: 12, margin: '0 0 6px' } },
                h('strong', null, '桩特征标识（已核对存在于补丁源码）：'),
                verifyInfo.markers.map((marker, idx) => h('code', { key: idx, style: { marginRight: 8 } }, marker))),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
                h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12 }, onClick: () => copyText(verifyInfo.pre_replace_cmd, '已复制构建后验组件库命令') }, '复制：① 构建后验组件库命令（防漏编）'),
                h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 }, onClick: () => copyText(verifyInfo.post_deploy_cmd, '已复制大包内验宿主二进制命令') }, '复制：② 构建后验大包宿主二进制命令（防同源失配）'),
                verifyInfo.proc_exe_cmd ? h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 }, onClick: () => copyText(verifyInfo.proc_exe_cmd, '已复制真机运行进程核验命令') }, '复制：③ 部署后验真机 /proc/<pid>/exe 命令') : null,
                verifyInfo.safe_relink_cmd ? h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 }, onClick: () => copyText(verifyInfo.safe_relink_cmd, '已复制盒上临时安全重链代理命令') }, '复制：盒上临时安全重链命令（可选 · 重启还原）') : null)) : null)
        })() : null,
        !includable && !busy(task) && task.schema_version === 1 ? h('div', { role: 'status', className: 'pangea-fi-banner warn' }, '此历史任务缺少可复用的结构化修改记录，请按当前最新代码重新生成。') : null,
        canVerify ? h('details', { key: handoff, open: Boolean(initialBuildId) || undefined, style: { marginTop: 12 } },
          h('summary', null, '构建包与验证记录'),
          h('p', { className: 'b05-subtle', style: { fontSize: 12 } },
            '当前关联提交：',
            needsBuild ? '未选择构建' : activeCommits.map(item => `${item.repo_id} ${String(item.commit || '').slice(0, 12)}`).join('、') || '未记录',
            '。烧包测试后，在这里记录验证结果。'),
          pushedBuilds.length > 1 || ((needsBuild || task.build_unavailable) && pushedBuilds.length) ? h('label', { className: 'pangea-fi-field', style: { marginBottom: 8 } },
            h('span', null, '验证对应构建'),
            h('select', {
              'aria-label': '验证对应构建',
              value: selectedPushedBuild?.build_id || '',
              disabled: working,
              onChange: event => {
                select(caseKey, event.target.value)
                setNotice('')
                setError('')
              },
            }, [
              h('option', { key: '__select__', value: '', disabled: true }, '请选择本次验证对应的构建…'),
              ...pushedBuilds.map(item => h('option', { key: item.build_id, value: item.build_id },
                `${item.build_id} (${(item.commits || []).map(c => `${c.repo_id} ${String(c.commit || '').slice(0, 8)}`).join(', ')})`)),
            ]),
            !selectedPushedBuild ? h('span', { role: 'status', style: { fontSize: 12, color: '#8c5a12', marginTop: 4 } }, '请先选择对应的已推送构建，再保存记录。') : null) : null,
          selectedPushedBuild && pushedBuilds.length === 1 && !task.build_unavailable ? h('p', { className: 'b05-subtle' }, scopeLabel + ' ', h('code', null, selectedPushedBuild.build_id)) : null,
          h('div', { style: grid }, field('构建链接', build.url, value => setBuild({ ...build, url: value })), field('个人包名称或版本', build.package_id, value => setBuild({ ...build, package_id: value })), field('包 SHA256（可选）', build.package_sha256, value => setBuild({ ...build, package_sha256: value }))),
          draft?.packageChanged && registered ? h('p', { role: 'status', className: 'b05-subtle' }, '包标识已变更，请填写新包的实测结果。已保存的旧记录可在验证历史中查看。') : null,
          h('details', { style: { margin: '4px 0 12px' } },
            h('summary', null, '从执行日志自动填充'),
            h('div', { style: { display: 'grid', gap: 8, paddingTop: 6 } },
              h('input', { key: JSON.stringify([scope, buildId, source, packageKey(build)]), type: 'file', 'aria-label': '选择执行日志文件', accept: '.log,.txt,text/plain', disabled: working || needsBuild, onChange: async event => {
                const input = event.target
                const file = input.files?.[0]
                if (!file) return
                try {
                  const text = await file.text()
                  if (input.isConnected) setLogText(text)
                } catch (reason) {
                  if (input.isConnected) setError(reason?.message || '读取日志文件失败')
                }
              } }),
              h('textarea', { 'aria-label': '执行日志内容', rows: 3, disabled: working || needsBuild, value: logText, placeholder: '粘贴串口或脚本输出日志（自动识别 [PANGEA_VERIFY] 或桩点命中特征）…', onChange: event => setLogText(event.target.value) }),
              h('div', null, h('button', { type: 'button', disabled: working || !logText.trim(), onClick: () => {
                const parsed = parseVerificationLog(logText, task)
                if (!parsed.entries.length) {
                  setError('日志中未识别到匹配的桩点命中或 [PANGEA_VERIFY] 记录，请核对日志或手动填写')
                  return
                }
                setError('')
                const target = parsed.entries.find(item => item.case_key === verification.case_key) || parsed.entries[0]
                setVerification(target, parsed.entries)
                const conflicts = parsed.entries.filter(entry => entry.result === 'needs_review')
                setNotice(conflicts.length ? '回执与测试结果冲突，请核对用例并选择实际结果：' + conflicts.map(entry => entry.case_key).join('、')
                  : `已从日志自动填充 ${parsed.matchedCount} 条用例结果，请核对后点击“保存构建与验证记录”`)
              } }, '解析日志填充')))),
          selectedPushedBuild && canStart && availableCases.includes(verification.case_key) && onOpenLiveVerification ? h('button', {
            type: 'button', className: 'btn', disabled: working,
            onClick: () => onOpenLiveVerification({ mode: 'fault_injection', runId, faultInjectionTaskId: task.id,
              taskBuildId: selectedPushedBuild.build_id, caseKeys: [verification.case_key], name: `复测 · ${verification.case_key}` }),
          }, '只复测这一条') : null,
          h('div', { style: grid },
            h('label', { className: 'pangea-fi-field' }, h('span', null, '验证用例'), h('select', { 'aria-label': '验证用例', value: verification.case_key, onChange: event => {
              select(event.target.value)
            } }, !verification.case_key ? h('option', { value: '', disabled: true }, '请选择验证用例') : null,
              task.cases.map(item => h('option', { key: item.case_key, value: item.case_key, disabled: !availableCases.includes(item.case_key) },
                readable(item.title) + (availableCases.includes(item.case_key) ? '' : ' · 缺少桩点'))))),
            h('label', { className: 'pangea-fi-field' }, h('span', null, '实际结果'), h('select', { 'aria-label': '实际结果', disabled: working || needsBuild, value: verification.execution_status === 'infra_error' ? 'infra_error' : verification.result, onChange: event => {
              if (event.target.value === 'infra_error') {
                setVerification({ ...verification, result: 'failed', execution_status: 'infra_error', risk_verdict: 'unknown' })
                return
              }
              const nextResult = event.target.value
              const nextExecutionStatus = nextResult === 'not_run' ? 'not_run' : 'completed'
              const nextRiskVerdict = nextResult === 'failed'
                ? 'confirmed'
                : nextResult === 'passed'
                  ? 'excluded'
                  : nextResult === 'not_triggered'
                    ? 'not_triggered'
                    : 'blocked'
              setVerification({ ...verification, result: nextResult, execution_status: nextExecutionStatus, risk_verdict: nextRiskVerdict })
            } }, verification.result === 'needs_review' ? h('option', { value: 'needs_review', disabled: true }, '结果冲突（待核对）') : null,
            [['not_run', '未执行'], ['passed', '通过（风险未复现）'], ['failed', '失败（风险复现）'], ['infra_error', '环境或清理异常（待重测）'], ['not_triggered', '目标故障未触发']].map(([value, label]) => h('option', { key: value, value }, label)))),
            field('桩点实际命中', verification.hits, value => setVerification({ ...verification, hits: value }))),
          verification.result === 'passed' ? h('p', null, '逐笔核对时，命中行和业务记录需带同一请求号，例如 request_id=21 A=1 和 request_id=21 expected=222 actual=222。整批观测可直接填写桩点次数和业务结果。') : null,
          field('验证现象与记录', verification.notes, value => setVerification({ ...verification, notes: value }), { multiline: true }),
          h('button', { type: 'button', className: 'btn primary', disabled: verification.result === 'needs_review' || working || busy(task) || needsBuild || historical || !availableCases.includes(verification.case_key), onClick: () => {
            if (needsBuild) {
              setError('本打桩任务存在多个已推送构建，请先在上方“验证对应构建”中选择本次验证对应的构建后再保存。')
              return
            }
            const explicitBuildId = selectedPushedBuild?.build_id || undefined
            const buildPayload = { ...build }
            if (explicitBuildId) buildPayload.build_id = explicitBuildId
            else delete buildPayload.build_id
            return act('verify', { build_id: explicitBuildId, build: buildPayload, verification })
          } }, '保存构建与验证记录'),
          history.length ? h(React.Fragment, null,
            h('h4', null, '全部构建的验证历史（', history.length, '）'),
            pageControls(h, history.length, historyIndex, setHistoryPage, '验证历史分页'),
            h('ul', { className: 'pangea-fi-records pangea-fi-scroll', 'aria-label': '验证历史' },
              history.slice(Math.max(0, historyEnd - PAGE_SIZE), historyEnd).reverse().map((original, index) => {
            const value = reviewVerification(task, original)
            const legacyLabel = value.evidence_pending ? '原记录为通过，实测证据不足，待重新核验'
              : value.execution_status === 'infra_error' ? '结论待定' : ({ passed: '通过', failed: '失败', not_triggered: '目标故障未触发', not_run: '未执行' })[value.result] || value.result
            const dimLabel = value.execution_status === 'infra_error'
              ? '执行/清理异常'
              : ({ confirmed: '风险实锤', excluded: '实测排除', not_triggered: '桩未命中', blocked: '环境阻断', unknown: '结论待定' })[value.risk_verdict] || ''
            return h('li', { key: historyEnd - index }, `${value.at} · ${readable(task.cases.find(item => item.case_key === value.case_key)?.title || value.case_key)} · ${legacyLabel} · ${value.hits}${dimLabel ? ` · ${dimLabel}` : ''}`,
              value.request_binding ? h('p', null, bindingSummary(value.request_binding)) : null,
              value.notes ? h('details', null, h('summary', null, '查看验证记录'), h('pre', null, value.notes)) : null,
              h('p', { className: 'b05-subtle', style: { fontSize: 12 } }, `构建：${value.build?.build_id || '未绑定'}；验证包：${value.build?.package_id || '未填写'}；提交：${(value.build?.commits || []).map(repo => `${repo.repo_id} ${String(repo.commit || '').slice(0, 12)}`).join('、')}`),
              verificationSource(original),
              value.build?.url ? h(BuildLink, {React, url:value.build.url, label:'查看本次构建'}) : null)
          }))) : null) : null,
        task.result?.summary ? h('details', null, h('summary', null, '修改摘要与用例'), h('div', { className: 'pangea-fi-scroll' }, h('p', { style: { whiteSpace: 'pre-wrap' } }, readable(task.result.summary)), h('p', { style: { fontSize: 12, color: '#5e6773' } }, task.cases.map(item => readable(item.title)).join('、')))) : null,
        task.result?.points?.length ? h('details', null, h('summary', null, `桩点说明（${task.result.points.length}）`), h('div', { className: 'pangea-fi-scroll' }, renderPoints(task.result.points))) : null,
        profiles.length ? h('details', { key: `profiles:${task.id}` }, h('summary', null, `逐用例执行说明（${profiles.length}）`),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 12px' } },
            h('button', { type: 'button', onClick: () => {
              try {
                const content = buildVerificationShellScript(task)
                const blob = new Blob([content], { type: 'text/x-shellscript;charset=utf-8' })
                const href = URL.createObjectURL(blob)
                const link = document.createElement('a')
                link.href = href
                link.download = `pangea-verify-${String(task.id || 'task').slice(0, 8)}.sh`
                link.click()
                setTimeout(() => URL.revokeObjectURL(href), 0)
                setNotice('已生成可执行验证脚本')
              } catch (reason) { setError(reason?.message || '生成验证脚本失败') }
            } }, '下载验证脚本'),
            h('button', { type: 'button', style: { marginLeft: 0 }, onClick: async () => {
              try { await navigator.clipboard.writeText(buildVerificationShellScript(task)); setNotice('已复制验证脚本') }
              catch { setError('复制失败，请使用“下载验证脚本”') }
            } }, '复制验证脚本')),
          h('label', { className: 'pangea-fi-field' }, h('span', null, '选择执行说明'), h('select', { 'aria-label': '选择执行说明', value: profile?.case_key || '', onChange: event => setProfileKey(event.target.value) },
            profiles.map(item => h('option', { key: item.case_key, value: item.case_key }, readable(task.cases.find(value => value.case_key === item.case_key)?.title || item.case_key))))),
          profile?.safety ? h('div', { 'aria-label': '安全执行流程' },
            ...[['setup', '准备与原状态快照'], ['negative_steps', '历史与非目标输入验证'], ['steps', '故障命中与恢复'], ['cleanup', '退出清理'], ['cleanup_verify', '独立恢复检查']].map(([key, label]) =>
              h('details', { key }, h('summary', null, label), renderSteps(key === 'steps' ? profile.steps : profile.safety[key]))))
            : renderSteps(profile?.steps)) : null,
        task.result?.limitations?.length ? h('details', null, h('summary', null, `生成限制（${task.result.limitations.length}）`),
          Array.isArray(task.result.limitations)
            ? h('ul', { className: 'pangea-fi-steps pangea-fi-scroll' }, task.result.limitations.map((item, at) => h('li', { key: at }, readable(item))))
            : h('p', { className: 'pangea-fi-scroll', style: { whiteSpace: 'pre-wrap' } }, readable(task.result.limitations))) : null,
        (task.repositories || []).map(repo => h('details', { key: repo.repo_id, style: { marginTop: 12 } },
          h('summary', null, `${repo.repo_id}${repo.base_branch ? ` · 基线分支 ${repo.base_branch}` : ''} · ${repo.diff ? '待合成补丁差异' : '未修改'}`),
          h('p', { style: { fontSize: 12, color: '#5e6773' } },
            repo.sync_branch ? `同步来源：${repo.sync_branch} ${repo.source_commit?.slice(0, 10) || ''} · ` : null,
            '生成基线：', h('code', null, repo.base_commit),
            repo.analysis_commit && repo.analysis_commit !== repo.base_commit ? h(React.Fragment, null, ' · 分析快照：', h('code', null, repo.analysis_commit)) : null,
            repo.commit ? h(React.Fragment, null, ' · 历史单任务提交：', h('code', null, repo.commit)) : null),
          repo.diff ? h('pre', { style: { maxHeight: 400, overflow: 'auto', padding: 12, borderRadius: 8, border: '1px solid #e2e6ec', background: '#f8f9fb', font: '12px/1.6 Consolas, monospace' } }, repo.diff) : null)),
      ))
  }
}

// A retry of an earlier build can be active while the most recent push
// remains the source of the verification counts.
const latestAttempt = task => busy(task.latest_attempt) ? task.latest_attempt
  : busy(task.latest_build) ? task.latest_build : task.latest_attempt || task.latest_build
const inProgress = task => busy(task) || busy(latestAttempt(task)) || busy(task.latest_rollback)
const overviewSections = [
  ['all', '全部'], ['active', '进行中'], ['attention', '需处理'], ['ready', '待出包'],
  ['verify', '待核验'], ['passed', '全部通过'], ['other', '其他'],
]

function unavailableMessage(task) {
  return '构建待核对。无法读取最新构建' + (task.unavailable_build_id ? ' ' + task.unavailable_build_id : '') + '，历史结果不计入当前核验。'
}

function overviewStage(task) {
  if (inProgress(task)) return 'active'
  if (task.build_unavailable) return 'attention'
  if (currentRollback(task)) return currentRollback(task).status === 'pushed' ? 'other' : 'attention'
  if (task.point_state?.requires_rebuild || (task.point_state?.revised && !task.case_count)) return 'other'
  if ([task.status, latestAttempt(task)?.status].some(state => statusTone(state) === 'danger')) return 'attention'
  const attempt = latestAttempt(task)
  if (attempt?.status === 'pushed' && attempt.build_id !== task.latest_pushed_build?.build_id) return 'other'
  if (task.latest_pushed_build?.build_id) {
    if (task.infra_error_count || task.verified_count > task.passed_count) return 'attention'
    return task.case_count > 0 && task.passed_count === task.case_count && task.verified_count === task.case_count ? 'passed' : 'verify'
  }
  return task.includable ? 'ready' : 'other'
}

function buildLabel(task) {
  if (task.status === 'unreadable') return ''
  const build = latestAttempt(task)
  if (!build) return task.status === 'pushed' ? '历史推送' : '未出包'
  if (busy(build) || !build.pushed) return BUILD_STATUS_LABELS[build.status] || build.status
  const shortSha = String(build.commits?.[0]?.commit || '').slice(0, 8)
  return shortSha ? `已推送 ${shortSha}` : '已推送'
}

const overviewDefaults = { stage: 'all', status: '', run_id: '', repo_id: '', order: 'desc', search: '' }
const sectionLabels = Object.fromEntries(overviewSections)
const queueKey = task => itemKey(task.run_id, task.id)
const displayDate = value => {
  const date = value && new Date(value)
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString() : '未记录'
}

function injectionIcon(h, type) {
  const paths = {
    source: 'M6 5v14 M18 9v1c0 5-8 2-11 7 M3.5 5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0 M3.5 19a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0 M15.5 6a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
    build: 'm12 2 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10',
    verify: 'M12 2 3 6v5c0 5 4 9 9 11 5-2 9-6 9-11V6z M7 12h2l2-3 2 6 2-3h2',
    attention: 'M12 8v5m0 3v.1 M2.5 17.5 11 3a1.2 1.2 0 0 1 2 0l8.5 14.5q1 2-1.5 2H4q-2.5 0-1.5-2Z',
    passed: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M8 12l3 3 5-6',
    active: 'M12 3a9 9 0 1 1-9 9 M3.7 8.5 4 8 M7 4.5l.6-.3',
    other: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M12 7v5l4 2',
    filter: 'M3 7h2m6 0h10 M3 17h10m6 0h2 M5 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M13 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
    search: 'M3 10.5a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0 M16 16l5 5',
    next: 'M9 5l7 7-7 7',
  }
  return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
  h('path', { d: paths[type === 'ready' ? 'build' : type] }))
}

// Only use the overview payload. In particular, the most recent attempt may
// differ from the pushed build to which the verification counts belong.
function queueEntry(task, unreadable, { onOpen, onOpenBuild, onOpenLiveVerification }) {
  const attempt = latestAttempt(task)
  const pushed = task.latest_pushed_build
  const newer = Boolean(pushed && (currentRollback(task) || busy(task) || (attempt && (attempt.build_id !== pushed.build_id || busy(attempt) || statusTone(attempt.status) === 'danger'))))
  const stage = overviewStage(task)
  const broken = task.status === 'unreadable'
  const name = task.name || task.id
  const status = task.status === 'failed' || (task.status === 'generating' && task.result_saved)
    ? injectionProcess(task).title : INJECTION_STATUS_LABELS[task.status] || task.status
  const build = task.build_unavailable ? '构建待核对' : unreadable && !attempt && !broken ? '无匹配的可读记录' : buildLabel(task)
  const missed = task.verified_count - task.passed_count
  const result = [task.verified_count ? `${task.passed_count}/${task.case_count} 通过` : '',
    task.infra_error_count ? `环境异常 ${task.infra_error_count} 条` : '',
    missed > 0 ? missed + ' 条未通过' : ''].filter(Boolean).join(' · ')
  const open = !broken && onOpen ? () => onOpen(task) : null
  const action = stage === 'ready' && onOpenBuild
    ? ['选入出包', () => onOpenBuild({ run_id: task.run_id, task_id: task.id })]
    : stage === 'verify' && pushed?.build_id && !newer && !unreadable && onOpenLiveVerification
      ? ['去核验', () => onOpenLiveVerification({ mode: 'fault_injection', runId: task.run_id,
          faultInjectionTaskId: task.id, taskBuildId: pushed.build_id, name: `核验 · ${name}` })]
      : [stage === 'active' ? '查看进度' : stage === 'attention' ? '查看原因' : '查看详情', open]
  let label = unreadable && stage === 'ready' ? '可出包' : sectionLabels[stage]
  if (stage === 'active') label = busy(attempt) ? build : status
  else if (statusTone(task.status) === 'danger') label = status
  else if (statusTone(attempt?.status) === 'danger') label = build
  else if (stage === 'attention') label = '核验需处理'
  else if (stage === 'other') label = status
  const process = injectionProcess(task, attempt)
  if ((currentRollback(task) || ['attention', 'other'].includes(stage)) && process.title) label = process.title
  if (task.build_unavailable && stage !== 'active') {
    label = build
    process.message = unavailableMessage(task)
  }
  return { task, name, stage, attempt, pushed, newer, status, build, result, broken, open, action, label, process }
}

function injectionPreview(React, entry, source, tab, setTab, sections, toggleSection, options) {
  const h = React.createElement
  const { task, name, stage, attempt, pushed, newer, status, build, result, broken, open, action, label } = entry
  const section = (title, content) => h('section', { className: 'fi-section', key: title }, h('h4', null, title), content)
  const fold = (id, title, summary, content) => {
    const expanded = sections.has(id)
    return h('section', { className: 'fi-section vd-section', key: id },
      h('button', { type: 'button', className: 'fi-toggle vd-fold', 'aria-expanded': expanded, onClick: () => toggleSection(id) },
        deskIcon(h, id === 'flow' ? 'branch' : 'link', 18), h('strong', null, title), h('small', null, summary),
        h('span', { className: 'vd-chevron' }, deskIcon(h, 'next', 16))),
      h('div', { className: 'vd-reveal', hidden: !expanded, inert: expanded ? undefined : 'inert' }, content))
  }
  const facts = pairs => h('dl', { className: 'fi-facts' }, pairs.map(([key, value]) =>
    h('div', { key }, h('dt', null, key), h('dd', null, value || '未记录'))))
  const step = (icon, title, value, onClick, tone) => h('button', { type: 'button', className: 'fi-step', disabled: !onClick, onClick },
    h('span', { className: 'fi-symbol', 'data-tone': tone || icon }, injectionIcon(h, icon)),
    h('strong', { title }, title), h('small', { title: value }, value))
  const builds = () => {
    const info = [['最近出包', build], ['构建编号', attempt?.build_id]]
    if (attempt?.branch) info.push(['个人分支', attempt.branch])
    if (attempt?.commits?.length) info.push(['提交', attempt.commits.map(c => c.repo_id + ' · ' + String(c.commit || '').slice(0, 12)).join('、')])
    if (attempt?.updated_at) info.push(['更新时间', displayDate(attempt.updated_at)])
    if (newer) info.push(['上次已推送构建', pushed.build_id])
    return section('构建信息', facts(info))
  }
  const progress = result || '暂无记录'
  const target = newer ? '上次已推送构建 ' + pushed.build_id : pushed?.build_id
  const verified = () => section('核验记录', facts([
    ['对应构建', target || (result ? '历史记录' : '未记录')],
    ['用例总数', String(task.case_count ?? 0)], ['已核验', String(task.verified_count ?? 0)],
    ['通过', String(task.passed_count ?? 0)], ['环境异常', String(task.infra_error_count ?? 0)],
  ]))
  const { process } = entry
  const prior = newer ? target + ' · ' + progress : !pushed && result ? '历史记录 · ' + result : ''
  const stageMessage = process.message || (!prior && result) || (stage === 'ready' ? '补丁已就绪，可合成出包'
    : stage === 'verify' ? '已推送，尚无核验结果' : '')
  const heading = stage === 'active' && process.title ? process.title : label
  const identity = [task.repo_ids?.join('、'), attempt?.build_id || pushed?.build_id || task.id].filter(Boolean).join(' · ')
  const size = `${task.case_count ?? 0} 用例 · ${task.point_count ?? 0} 桩点`
  const primaryLabel = action[0] === '查看详情' ? '任务详情' : action[0]
  const resultLabel = newer ? '上次推送' : !pushed && result ? '历史核验' : '核验结果'
  const resultTone = !result ? 'none' : task.infra_error_count || task.verified_count > task.passed_count
    ? 'attention' : stage === 'passed' ? 'passed' : 'verify'
  return h('article', { className: 'fi-inspector', 'aria-label': '打桩任务概览' },
    h('div', { className: 'fi-sheet vd-sheet', key: JSON.stringify([task.run_id, task.id]) },
      h('header', { className: 'fi-title vd-heading' },
        h('div', null, h('h3', { title: name }, name),
          identity && identity !== name ? h('small', { className: 'vd-meta' }, deskIcon(h, 'branch', 15),
            h('span', { title: identity }, identity)) : null),
        open && action[1] !== open ? h('button', { type: 'button', className: 'fi-link', onClick: open }, '任务详情', injectionIcon(h, 'next')) : null),
      broken ? h('div', { className: 'pangea-fi-banner danger', role: 'alert' }, task.error || '记录不可读')
        : h('div', { className: 'pangea-fi-surface vd-panel' },
          h('section', { className: 'fi-next vd-result', 'data-stage': stage },
            h('div', { role: 'status', 'aria-atomic': true }, h('h4', null, heading),
              stageMessage ? h('p', { className: stageMessage.length > 16 ? 'vd-copy' : undefined }, stageMessage) : null,
              prior ? h('small', { className: 'vp-prior' }, prior) : null),
            action[1] ? h('button', { type: 'button', className: 'vd-action', onClick: action[1] }, primaryLabel, deskIcon(h, 'arrow', 16)) : null,
            processTrack(React, process, { kind: 'injection', monitor: true, task, build: attempt, visible: options.visible, stale: options.stale,
              url: '/api/pangea-companion/fault-injection?' + new URLSearchParams({
                view: 'activity', run_id: task.run_id, task_id: task.id, build_id: attempt?.build_id || '',
                ...(currentRollback(task) && { rollback_id: task.latest_rollback.build_id }),
                ...(options.dataRoot ? { data_root: options.dataRoot } : {}), ...(options.cwd ? { cwd: options.cwd } : {}),
              }) })),
          tab === 0 ? fold('flow', '打桩流程', [...new Set([status, build])].join(' · '), h('div', { className: 'fi-path' },
            step('source', status, task.id, open),
            h('i', { 'aria-hidden': true }),
            step('build', build, attempt?.build_id || '构建', () => setTab(1), attempt ? 'build' : 'none'),
            h('i', { 'aria-hidden': true }),
            step(resultTone === 'none' ? 'verify' : resultTone, resultLabel, progress, () => setTab(2), resultTone)))
            : tab === 1 ? builds() : verified(),
          fold('records', '关联记录', size, facts([
            ['任务编号', task.id], ['分析任务', source], ['代码仓库', task.repo_ids?.join('、')],
            ['创建时间', displayDate(task.created_at)], ['更新时间', displayDate(task.updated_at)],
          ])))))
}

export function createFaultInjectionHome(React) {
  const h = React.createElement
  const SyncPanel = createSyncPanel(React)
  return function FaultInjectionHome({ dataRoot, cwd, reload = 0, onRefresh, refreshBusy, visible = true, analysisLabel = id => id, onOpen, onCreate, onOpenBuild, onOpenLiveVerification, queueRef, ExecutionDesk, onOpenBindings }) {
    const scope = JSON.stringify([cwd, dataRoot])
    const saved = queueRef?.current?.scope === scope ? queueRef.current : null
    const [filters, setFilters] = React.useState(saved?.filters || overviewDefaults)
    const [page, setPage] = React.useState(saved?.page || 0)
    const [focus, setFocus] = React.useState(saved?.focus || '')
    const markRow = useDeskMarker(React, 'top')
    const markTab = useDeskMarker(React, 'left')
    const [tab, setTab] = React.useState(saved?.tab ?? (ExecutionDesk ? -1 : 0))
    const desk = Boolean(ExecutionDesk && tab === -1)
    const [expanded, setExpanded] = React.useState(false)
    const [syncOpen, setSyncOpen] = React.useState(false)
    const [packagesOpen, setPackagesOpen] = React.useState(false)
    const [sections, setSections] = React.useState(() => saved?.sections || new Map())
    const list = React.useRef(null)
    const restore = React.useRef(saved?.top || 0)
    const snapshot = useInjectionRead(React, {
      query: { view: 'overview', ...(dataRoot ? { data_root: dataRoot } : {}), ...(cwd ? { cwd } : {}) },
      visible: visible && !desk && !syncOpen && !packagesOpen, reload, interval: 1500, active: ({ tasks }) => tasks.some(inProgress),
      select: ({ tasks, unreadable_build_count = 0 }) => {
        if (!Array.isArray(tasks)) throw new Error('未收到打桩任务列表。')
        return { tasks, unreadable: unreadable_build_count }
      },
    })
    const { tasks: all = [], unreadable = 0 } = snapshot.data || {}
    const changePage = next => {
      setPage(next)
      setFocus('')
      if (list.current) list.current.scrollTop = 0
    }
    const update = patch => { setFilters({ ...filters, ...patch }); changePage(0) }
    const options = values => [...new Set(values)].sort()
    const labels = new Map(options(all.map(task => task.run_id)).map(id => [id, analysisLabel(id)]))
    const counts = { all: all.length }
    const term = filters.search.trim().toLowerCase()
    const shown = all.filter(task => {
      const stage = overviewStage(task)
      counts[stage] = (counts[stage] || 0) + 1
      return (filters.stage === 'all' || stage === filters.stage)
        && (!filters.status || task.status === filters.status)
        && (!filters.run_id || task.run_id === filters.run_id)
        && (!filters.repo_id || task.repo_ids?.includes(filters.repo_id))
        && (!term || [task.id, task.name, task.run_id, labels.get(task.run_id), ...(task.repo_ids || []),
          latestAttempt(task)?.build_id, task.latest_pushed_build?.build_id, task.unavailable_build_id].join(' ').toLowerCase().includes(term))
    }).sort((a, b) => (filters.order === 'asc' ? 1 : -1) * String(a.created_at || '').localeCompare(String(b.created_at || '')))
    const focusedIndex = focus ? shown.findIndex(row => queueKey(row) === focus) : -1
    const current = focusedIndex < 0 ? Math.min(page, Math.max(0, Math.ceil(shown.length / PAGE_SIZE) - 1))
      : Math.floor(focusedIndex / PAGE_SIZE)
    const includableCount = all.filter(task => task.includable).length
    const entries = shown.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)
      .map(task => queueEntry(task, unreadable, { onOpen, onOpenBuild, onOpenLiveVerification }))
    const active = entries[focusedIndex < 0 ? 0 : focusedIndex % PAGE_SIZE]
    const activeTab = desk ? -1 : active?.broken ? 0 : tab
    const sectionKey = active && JSON.stringify([scope, active.task.run_id, active.task.id])
    const toggleSection = id => setSections(previous => {
      const next = new Map(previous)
      const opened = new Set(previous.get(sectionKey))
      if (opened.has(id)) opened.delete(id)
      else opened.add(id)
      if (opened.size) next.set(sectionKey, opened)
      else next.delete(sectionKey)
      return next
    })
    React.useLayoutEffect(() => {
      if (!list.current || !restore.current) return
      list.current.scrollTop = restore.current
      restore.current = 0
    }, [snapshot.data, syncOpen, packagesOpen])
    const remember = task => {
      if (!queueRef) return
      if (desk) {
        queueRef.current = { ...saved, scope, tab, deskTask: task ? { id: task.id, run_id: task.run_id } : saved?.deskTask }
        return
      }
      queueRef.current = { scope, filters, page: current, focus: task ? queueKey(task) : '', tab, sections, top: list.current?.scrollTop || 0 }
    }
    const choose = task => {
      setFocus(queueKey(task))
      setExpanded(false)
    }
    const filter = (label, key, values) => h('label', null, label, h('select', {
      'aria-label': label, value: filters[key], onChange: event => update({ [key]: event.target.value }),
    }, ...values))
    const filtered = Object.keys(overviewDefaults).some(key => key !== 'order' && filters[key] !== overviewDefaults[key])
    const renderRow = (entry, index) => {
      const { task, name, stage, build, status, broken, label, open, action } = entry
      const selected = active === entry
      const created = task.created_at && new Date(task.created_at)
      const stamp = created && Number.isFinite(created.getTime())
        ? String(created.getHours()).padStart(2, '0') + ':' + String(created.getMinutes()).padStart(2, '0') : ''
      return h('tr', { key: queueKey(task), 'data-stage': stage, 'aria-current': selected },
        h('td', null, h('div', { className: 'fi-row vd-row', ref: selected ? markRow : null, onClick: event => {
          if (event.target === event.currentTarget) choose(task)
        } },
          h('button', { type: 'button', className: 'fi-pick', 'aria-pressed': selected, 'aria-label': '预览 ' + name,
            title: [name, labels.get(task.run_id), status, build].filter(Boolean).join(' · '),
            onClick: () => choose(task),
            onKeyDown: event => {
              const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
              if (!direction) return
              event.preventDefault()
              const next = entries[index + direction]
              if (!next) return
              choose(next.task)
              list.current?.querySelectorAll('.fi-pick')[index + direction]?.focus()
            },
          }, injectionIcon(h, stage), h('strong', null, name),
          h('small', null, broken ? task.error || status : unreadable && !entry.attempt ? build : label)),
          h('time', { title: displayDate(task.created_at) }, stamp),
          !broken ? h('button', { type: 'button', className: 'fi-open', disabled: !open, title: '打开任务详情', onClick: () => { remember(task); open() } },
            h('span', { className: 'fi-label' }, name), injectionIcon(h, 'next')) : null,
          !broken ? h('button', { type: 'button', className: 'fi-action', disabled: !action[1], onClick: () => { remember(task); action[1]() } }, action[0]) : null)))
    }
    if (packagesOpen) return h('section', { className: 'pangea-injection-panel is-standalone vd-workspace vd-subpage' },
      styleOnce(h, 'pangea-style-fi-desk', PANEL_CSS + deskCss),
      h(BuildPackages, { key: scope, React, visible, reload, scope: { ...(cwd && { cwd }), ...(dataRoot && { data_root: dataRoot }) },
        onBack: () => setPackagesOpen(false), backLabel: desk ? '返回执行工作台' : '返回打桩任务列表' }))
    if (syncOpen) return h('section', { className: 'pangea-injection-panel is-standalone vd-workspace vd-subpage' },
      styleOnce(h, 'pangea-style-fi-desk', PANEL_CSS + deskCss),
      h('div', { className: 'vd-content', style: { width: '100%' } },
        h(SyncPanel, { key: scope, cwd, dataRoot, visible, reload, onBack: () => setSyncOpen(false),
          backLabel: desk ? '返回执行工作台' : undefined })))
    const refresh = onRefresh ? h('button', { type: 'button', className: 'vd-subtle', disabled: refreshBusy, 'aria-busy': refreshBusy,
      'aria-label': '刷新', title: '刷新', onClick: onRefresh }, refreshBusy ? waitMark(h) : deskIcon(h, 'refresh')) : null
    const tools = h('div', { className: 'vd-tools', onClickCapture: () => remember(desk ? null : active?.task) },
      !desk && !all.length ? refresh : null,
      h('button', { type: 'button', className: 'vd-subtle', onClick: () => {
        restore.current = list.current?.scrollTop || 0
        setSyncOpen(true)
      } }, deskIcon(h, 'branch'), '代码同步'),
      onOpenBuild ? h('button', { type: 'button', className: 'vd-subtle', onClick: () => onOpenBuild() }, deskIcon(h, 'box'), !desk && includableCount ? `合成出包（${includableCount} 个可用）` : '合成出包') : null,
      h('button', { type: 'button', className: 'vd-subtle', onClick: () => {
        restore.current = list.current?.scrollTop || 0
        setPackagesOpen(true)
      } }, deskIcon(h, 'save'), '构建包管理'),
      h('button', { type: 'button', className: 'vd-create', onClick: onCreate }, deskIcon(h, 'add'), '新建打桩任务'))
    return h('section', { className: 'pangea-injection-panel is-standalone vd-workspace' + (desk ? ' ed-shell' : ''), 'data-testid': 'fault-injection-home' },
      styleOnce(h, 'pangea-style-fi-desk', PANEL_CSS + deskCss),
      h('header', { className: 'fi-bar vd-bar' },
        h('h2', null, '代码打桩'),
        h('div', { className: 'fi-tabs vd-tabs', role: 'group', 'aria-label': '打桩任务视图' },
          ExecutionDesk && h('button', { type: 'button', 'aria-pressed': desk, ref: desk ? markTab : null,
            onClick: () => setTab(-1) }, '执行工作台'),
          (desk ? ['概览'] : ['概览', '构建', '核验']).map((text, i) => h('button', { key: text, type: 'button',
            'aria-pressed': i === activeTab, ref: i === activeTab ? markTab : null, disabled: !desk && (!active || (active.broken && i !== 0)), onClick: () => setTab(i) }, text))),
        tools),
      desk ? h(ExecutionDesk, { key: scope, cwd, dataRoot, visible, reload, initialKind: 'injection', onNew:onCreate,
        initialTask: saved?.deskTask, onOpenBindings,
        onOpenLiveVerification,
        onOpenBuild: onOpenBuild && (item => {
          remember({ run_id: item.run_id, id: item.task_id })
          onOpenBuild(item)
        }),
        onManage: task => {
          remember(task)
          onOpen?.(task)
        },
      }) : h(React.Fragment, null,
      readFailure(h, snapshot),
      unreadable > 0 ? h('div', { role: 'alert', className: 'pangea-fi-banner warn' },
        `部分出包记录不可读，以下按可读记录显示（${unreadable} 条不可读）。`) : null,
      !snapshot.data ? (snapshot.error ? null : deskEmpty(h, 'patch', h(React.Fragment, null, waitMark(h), '正在读取打桩任务…')))
        : !all.length ? deskEmpty(h, 'patch', '暂无打桩任务', '新建打桩任务，从分析结果中选择用例。')
        : h('div', { className: 'pangea-fi-home vd-grid' },
          h('div', { className: 'fi-queue vd-queue' },
            h('div', { className: 'fi-queue-head vd-queue-head' },
              h('h3', null, '任务列表', h('small', null, all.length)), refresh),
            h('div', { className: 'fi-find' },
              h('div', { className: 'vd-search' }, deskIcon(h, 'search', 16),
                h('input', { type: 'search', 'aria-label': '搜索打桩任务', placeholder: '任务、仓库或构建编号', value: filters.search,
                  onChange: event => update({ search: event.target.value }) })),
              h('button', { type: 'button', className: 'fi-filter-toggle', 'aria-label': '筛选与排序', title: '筛选与排序',
                'aria-expanded': expanded, onClick: () => setExpanded(!expanded) }, deskIcon(h, 'filter', 19))),
            h('div', { className: 'fi-query', hidden: !expanded },
              h('div', { className: 'pangea-fi-overview', role: 'group', 'aria-label': '打桩任务阶段' },
                overviewSections.map(([stage, label]) => stage === 'other' && !counts[stage] && filters.stage !== stage ? null
                  : h('button', { type: 'button', key: stage, 'aria-pressed': filters.stage === stage, onClick: () => update({ stage }) },
                      unreadable && stage === 'ready' ? '可出包' : label, h('b', null, counts[stage] || 0)))),
              h('div', { className: 'pangea-fi-filters' },
                filter('按状态筛选', 'status', [h('option', { key: '', value: '' }, '全部状态'), ...options(all.map(task => task.status).concat(filters.status || [])).map(value => h('option', { key: value, value }, INJECTION_STATUS_LABELS[value] || value))]),
                filter('按分析任务筛选', 'run_id', [h('option', { key: '', value: '' }, '全部分析任务'), ...[...labels].map(([value, label]) => h('option', { key: value, value }, label))]),
                filter('按仓库筛选', 'repo_id', [h('option', { key: '', value: '' }, '全部仓库'), ...options(all.flatMap(task => task.repo_ids || [])).map(value => h('option', { key: value, value }, value))]),
                filter('排序', 'order', [h('option', { key: 'desc', value: 'desc' }, '最新在前'), h('option', { key: 'asc', value: 'asc' }, '最早在前')]))),
            filtered || filters.order !== overviewDefaults.order ? h('div', { className: 'fi-count' },
              h('span', null, filtered ? `已筛选 · ${shown.length} 条` : '最早在前'),
              h('i', null), h('button', { type: 'button', className: 'fi-link', onClick: () => update(overviewDefaults) }, '清除筛选')) : null,
            h('div', { className: 'pangea-fi-home-list', ref: list },
              shown.length ? h('table', { 'aria-label': '打桩任务列表' }, h('tbody', null, entries.map(renderRow))) : null),
            pageControls(h, shown.length, current, changePage, '打桩任务分页'),
            h('div', { className: 'pangea-fi-refresh' }, `${counts.active ? '运行中自动刷新 · ' : ''}最近同步 ${snapshot.updated.toLocaleTimeString()}`)),
          h('div', { className: 'fi-pane', onClickCapture: () => { if (active) remember(active.task) } },
            active ? injectionPreview(React, active, labels.get(active.task.run_id), activeTab, setTab,
              sections.get(sectionKey) || new Set(), toggleSection, { visible, dataRoot, cwd, stale: Boolean(snapshot.error) })
              : deskEmpty(h, 'patch', '没有符合筛选条件的打桩任务', '试试其他关键词，或清除筛选。')))))
  }
}

export function createFaultInjectionBuild(React) {
  const h = React.createElement
  const SyncPanel = createSyncPanel(React)
  const RepositorySettings = createRepositorySettings(React)
  return function FaultInjectionBuild({ dataRoot, cwd, reload = 0, visible = true, initialItems = null, analysisLabel = id => id, onOpenTask, onOpenPipeline, onOpenLiveVerification, onBack, backLabel = '返回打桩任务列表' }) {
    const [context, setContext] = React.useState(null)
    const [syncing, setSyncing] = React.useState(false)
    const [selectedKeys, setSelectedKeys] = React.useState([])
    const [activeBuild, setActiveBuild] = React.useState(null)
    const [commitDraft, setCommitDraft] = React.useState(() => ({ ...normalizeCommitConfig({}), summary: null }))
    const [pipelineUrl, setPipelineUrl] = React.useState('')
    const [pipelineEdited, setPipelineEdited] = React.useState(false)
    const [repoSetupOpen, setRepoSetupOpen] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [buildAction, setWorking] = React.useState('')
    const working = Boolean(buildAction)
    const [notice, setNotice] = React.useState('')
    const [error, setError] = React.useState('')
    const contextRequest = React.useRef(null)
    const [contextError, setContextError] = React.useState('')
    const [listPage, setListPage] = React.useState(0)
    const [buildPage, setBuildPage] = React.useState(0)
    const initializedSelection = React.useRef('')
    const initialSignature = JSON.stringify(initialItems || [])
    const location = { ...(dataRoot ? { data_root: dataRoot } : {}), ...(cwd ? { cwd } : {}) }
    const request = payload => injectionRequest({ ...location, ...payload })

    const loadContext = React.useCallback(async ({ preserveSelection = false } = {}) => {
      contextRequest.current?.abort()
      const controller = new AbortController()
      contextRequest.current = controller
      let value
      try {
        value = await injectionRequest({ ...location, view: 'build-context' }, controller.signal)
        if (!Array.isArray(value.tasks) || !Array.isArray(value.builds)) throw new Error('未收到出包列表。')
      } catch (reason) {
        if (!controller.signal.aborted) setContextError(reason.message)
        return
      }
      if (controller.signal.aborted) return
      setContextError('')
      setContext(value)
      const includableKeys = new Set((value.tasks || []).filter(item => item.includable).map(item => itemKey(item.run_id, item.id)))
      const selectionToken = `${dataRoot || ''}:${cwd || ''}:${initialSignature}`
      if (!preserveSelection && initializedSelection.current !== selectionToken) {
        initializedSelection.current = selectionToken
        const baseDefault = (value.default_items || []).map(item => itemKey(item.run_id, item.task_id)).filter(key => includableKeys.has(key))
        const requested = Array.isArray(initialItems)
          ? initialItems.map(item => itemKey(item.run_id, item.task_id)).filter(key => includableKeys.has(key))
          : []
        setSelectedKeys([...new Set([...baseDefault, ...requested])])
        setCommitDraft(buildCommitDraft(value.commit_config))
        setPipelineUrl('')
        setPipelineEdited(false)
        const runningOrLatest = (value.builds || []).find(item => busy(item)) || (value.builds || [])[0] || null
        setActiveBuild(runningOrLatest)
      } else {
        setSelectedKeys(prev => prev.filter(key => includableKeys.has(key)))
        setActiveBuild(previous => busy(previous) ? previous
          : value.builds.find(busy) || value.builds.find(item => item.id === previous?.id) || value.builds[0] || null)
      }
      return value
    }, [dataRoot, cwd, initialSignature])

    React.useEffect(() => {
      if (!visible) return
      void loadContext()
      return () => contextRequest.current?.abort()
    }, [visible, loadContext, reload])

    const buildRunning = busy(activeBuild)
    const revealProgress = React.useRef(false)
    const resultPanel = React.useRef(null)
    React.useLayoutEffect(() => {
      // Reveal a new operation once without interrupting readers on each poll.
      if (!revealProgress.current || !activeBuild) return
      revealProgress.current = false
      resultPanel.current?.querySelector('.vp-detail')?.scrollIntoView?.({ block: 'nearest' })
    }, [activeBuild])
    const watchBuild = useInjectionRead(React, {
      query: { ...location, build_id: activeBuild?.id },
      visible: visible && buildRunning && Boolean(activeBuild?.id) && !working, reload,
      active: busy,
      select: ({ build }) => {
        if (!build || build.id !== activeBuild.id) throw new Error('出包记录与选中构建不符。')
        return build
      },
    })
    React.useEffect(() => {
      const build = watchBuild.data
      if (!build) return
      setActiveBuild(previous => previous?.id === build.id && busy(previous) ? build : previous)
      if (!busy(build)) void loadContext({ preserveSelection: true })
    }, [watchBuild.data, loadContext])

    const { field } = viewHelpers(h, { working: working || buildRunning, openPoints: false })
    const contextFailure = readFailure(h, { error: contextError, data: context, retry: () => void loadContext() }, working)
    if (!context) {
      return h('section', { className: 'pangea-injection-panel is-standalone', 'data-testid': 'fault-injection-build' },
        styleOnce(h, 'pangea-style-fi-panel', PANEL_CSS),
        contextFailure || h('p', { role: 'status', className: 'pangea-fi-surface' }, waitMark(h), '正在读取合成出包上下文…'))
    }

    const includableTasks = (context.tasks || []).filter(item => item.includable)
    const selectedSet = new Set(selectedKeys)
    const selectedTasks = includableTasks
      .filter(item => selectedSet.has(itemKey(item.run_id, item.id)))
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)))
    const repoMap = new Map((context.repositories || []).map(repo => [repo.repo_id, repo]))
    const touchedRepoIds = [...new Set(selectedTasks.flatMap(task => task.repo_ids || []))].sort()
    const shownRepos = (touchedRepoIds.length ? touchedRepoIds.map(id => repoMap.get(id)).filter(Boolean) : (context.repositories || []))
    const blockingErrors = touchedRepoIds.map(id => repoBlockingReason(repoMap.get(id), { requirePersonalBranch: true })).filter(Boolean)
    const restoreTargetRepos = shownRepos.filter(repo => repo?.source?.kind === 'git' && repo.personal_branch)
    const restoreBlockingErrors = restoreTargetRepos.map(repo => repoBlockingReason(repo, { requirePersonalBranch: true })).filter(Boolean)
    const headInjectionNotices = shownRepos.map(formatInjectionCommitNotice).filter(Boolean)
    const dirtyRepos = shownRepos.filter(repo => repo.source?.dirty)
    const repoSetKey = touchedRepoIds.join('\0')
    const defaultForRepoSet = (repoSetKey && context.pushed_items_by_repo_set?.[repoSetKey]) || context.default_items || []

    const restoreCommitSubject = { id: 'restore', restore_baseline: true, items: [] }
    const commitSubject = selectedTasks.length
      ? { id: activeBuild?.id || 'pending', items: selectedTasks.map(task => ({ run_id: task.run_id, task_id: task.id, name: task.name || task.id })) }
      : restoreCommitSubject
    const effectiveCommitConfig = { ...commitDraft, summary: commitDraft.summary ?? defaultCommitSummary(commitSubject) }
    const commitCheck = (selectedTasks.length || restoreTargetRepos.length)
      ? resolveCommitMessage(effectiveCommitConfig, commitSubject, { allowDefaultSummary: commitDraft.summary === null })
      : { ok: true, message: '', error: null }
    const restoreCommitCheck = restoreTargetRepos.length
      ? resolveCommitMessage({ ...commitDraft, summary: commitDraft.summary ?? defaultCommitSummary(restoreCommitSubject) }, restoreCommitSubject, { allowDefaultSummary: commitDraft.summary === null })
      : { ok: false, message: '', error: null }
    const remoteHookRegex = extractRemoteHookRegex(activeBuild?.error)
    const targetGateRegex = remoteHookRegex || DEFAULT_INTRANET_COMMIT_REGEX
    const showRemoteGateHelper = Boolean(activeBuild && (remoteHookRegex || /【问题单号/.test(activeBuild.error || '')) && (effectiveCommitConfig.mode !== 'template' || (remoteHookRegex && effectiveCommitConfig.pattern !== remoteHookRegex)))

    const selectedRepoPipelines = shownRepos
      .map(repo => ({ repo_id: repo.repo_id, pipeline_url: String(repo.pipeline_url || '').trim() }))
      .filter(entry => Boolean(entry.pipeline_url))
    const selectedDefaultPipelineUrl = selectedRepoPipelines[0]?.pipeline_url || ''
    const displayedPipelineUrl = pipelineEdited
      ? pipelineUrl
      : (selectedDefaultPipelineUrl || (touchedRepoIds.length ? '' : (context.pipeline_url || '')))
    const activeBuildPipelines = Array.isArray(activeBuild?.repository_pipelines) && activeBuild.repository_pipelines.length
      ? activeBuild.repository_pipelines.filter(entry => entry?.pipeline_url)
      : (activeBuild?.repositories || []).filter(repo => repo?.pipeline_url).map(repo => ({ repo_id: repo.repo_id, pipeline_url: repo.pipeline_url }))
    const activeBuildHasRepos = Array.isArray(activeBuild?.repositories) && activeBuild.repositories.length > 0
    const savedPipelineUrl = activeBuild?.pipeline_url
      || activeBuildPipelines[0]?.pipeline_url
      || (activeBuildHasRepos ? '' : selectedDefaultPipelineUrl)
    const pipelineDirty = pipelineEdited && Boolean(pipelineUrl.trim()) && pipelineUrl.trim() !== savedPipelineUrl
    const hasPatchFailures = Boolean(activeBuild?.repositories?.some(repo => repo.failures?.length > 0))
    const canRetryActiveBuild = Boolean(
      activeBuild && !activeBuild.rollback
      && ['failed', 'cancelled', 'interrupted'].includes(activeBuild.status)
      && !hasPatchFailures,
    )

    const startBuild = async ({ retryId = null, restoreBaseline = false } = {}) => {
      if (restoreBaseline) {
        const targets = restoreTargetRepos.map(r => `${r.repo_id}（${syncRoute(r)}）`).join('、')
        if (typeof window?.confirm !== 'function' || !window.confirm(`确认同步 ${targets}，清除历史打桩并推送到远端个人分支？\n保留个人开发提交和本地分析目录。`)) {
          return
        }
      }
      setWorking('compose'); setError(''); setNotice('')
      let latestBuild = null
      try {
        const subject = retryId && activeBuild
          ? { id: activeBuild.id, restore_baseline: activeBuild.restore_baseline === true, items: activeBuild.items || [] }
          : restoreBaseline
            ? restoreCommitSubject
            : commitSubject
        const cfg = { ...commitDraft, summary: commitDraft.summary ?? defaultCommitSummary(subject) }
        const checked = resolveCommitMessage(cfg, subject, { allowDefaultSummary: commitDraft.summary === null })
        if (!checked.ok) throw new Error(checked.error)
        const explicitPipeline = pipelineEdited ? pipelineUrl.trim() : ''
        const effectiveBuildPipeline = explicitPipeline || selectedDefaultPipelineUrl
        const payload = retryId
          ? { action: 'build', build_id: retryId, commit_config: cfg, commit_message: checked.message, ...(pipelineDirty ? { pipeline_url: explicitPipeline } : {}) }
          : restoreBaseline
            ? {
                action: 'build',
                restore_baseline: true,
                repo_ids: restoreTargetRepos.map(repo => repo.repo_id),
                commit_config: cfg,
                commit_message: checked.message,
                ...(effectiveBuildPipeline ? { pipeline_url: effectiveBuildPipeline } : {}),
              }
            : {
                action: 'build',
                items: selectedTasks.map(task => ({ run_id: task.run_id, task_id: task.id })),
                commit_config: cfg,
                commit_message: checked.message,
                ...(effectiveBuildPipeline ? { pipeline_url: effectiveBuildPipeline } : {}),
              }
        const value = await request(payload)
        latestBuild = value.build
        if (!busy(value.build)) await loadContext({ preserveSelection: true })
      } catch (reason) {
        setError(reason.message)
      } finally {
        if (latestBuild) {
          revealProgress.current = true
          setActiveBuild(latestBuild)
        }
        setWorking(false)
      }
    }

    const cancelActive = async () => {
      if (!activeBuild?.id) return
      watchBuild.stop()
      setWorking('cancel'); setError('')
      let latestBuild = null
      try {
        const value = await request({ action: 'build-cancel', build_id: activeBuild.id })
        latestBuild = value.build
        await loadContext({ preserveSelection: true })
      } catch (reason) {
        setError(reason.message)
      } finally {
        if (latestBuild) setActiveBuild(latestBuild)
        setWorking(false)
      }
    }

    const savePipeline = async () => {
      // The post-push refresh can contain the old URL. Never let it
      // overwrite the save response or the target of the Open button.
      contextRequest.current?.abort()
      setWorking('save'); setError(''); setNotice('')
      try {
        const nextUrl = displayedPipelineUrl.trim()
        const value = await request({ action: 'build-configure', ...(activeBuild?.id ? { build_id: activeBuild.id } : {}), pipeline_url: nextUrl })
        if (value.build) {
          setActiveBuild(value.build)
          void loadContext({ preserveSelection: true })
        }
        setPipelineUrl(value.pipeline_url || '')
        setPipelineEdited(false)
        setNotice('已保存流水线地址')
      } catch (reason) {
        setError(reason.message)
      } finally {
        setWorking(false)
      }
    }

    const search = query.trim().toLowerCase()
    const filteredTasks = !search ? includableTasks : includableTasks.filter(task =>
      `${task.name || ''} ${analysisLabel(task.run_id)} ${(task.repo_ids || []).join(' ')}`.toLowerCase().includes(search))
    const taskPage = Math.min(listPage, Math.max(0, Math.ceil(filteredTasks.length / PAGE_SIZE) - 1))
    const historyPage = Math.min(buildPage, Math.max(0, Math.ceil(context.builds.length / PAGE_SIZE) - 1))

    return h('section', { className: 'pangea-injection-panel is-standalone', 'data-testid': 'fault-injection-build' },
      styleOnce(h, 'pangea-style-fi-panel', PANEL_CSS),
      contextFailure,
      buildRunning ? readFailure(h, watchBuild, working) : null,
      working && h('div', { role:'status', className:'pg-operation-band' },
        waitMark(h, buildAction === 'cancel' ? 'stopping' : 'working'),
        buildAction === 'cancel' ? '正在请求停止出包…' : buildAction === 'save' ? '正在保存流水线地址…' : '正在提交合成任务，等待任务编号…'),
      error ? h('div', { role: 'alert', className: 'pangea-fi-banner danger' }, h('span', null, error)) : null,
      notice ? h('div', { role: 'status', className: 'pangea-fi-banner good' }, h('span', null, notice)) : null,
      h('div', { className: 'pangea-fi-task-card' },
        h('div', { className: 'fi-form-heading', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
          h('div', null,
            h('h3', { style: { margin: 0 } }, '合成打桩补丁并推送个人分支'),
            h('p', { className: 'b05-subtle', style: { margin: '4px 0 0', fontSize: 13 } },
              '出包前重新检查两个分支，保留个人开发修改，只合成本次勾选的补丁。')),
          onBack ? h('button', { type: 'button', onClick: onBack }, backLabel) : null),

        h('section', { className: 'pangea-fi-surface fi-form-step' },
        h('h4', null, `1. 选择纳入本次出包的打桩任务（已选 ${selectedTasks.length} / 可用 ${includableTasks.length}）`),
        h('div', { className: 'pangea-fi-toolbar', style: { marginBottom: 12 } },
          h('input', { type: 'search', 'aria-label': '搜索可出包任务', placeholder: '搜索任务名称、分析任务或仓库…', value: query, onChange: event => { setQuery(event.target.value); setListPage(0) } }),
          includableTasks.length ? h('button', { type: 'button', disabled: working || buildRunning || selectedTasks.length === includableTasks.length, onClick: () => setSelectedKeys(includableTasks.map(t => itemKey(t.run_id, t.id))) }, `全选可用（${includableTasks.length}）`) : null,
          defaultForRepoSet.length ? h('button', { type: 'button', disabled: working || buildRunning, onClick: () => setSelectedKeys(defaultForRepoSet.map(i => itemKey(i.run_id, i.task_id))) }, `恢复上次已推送勾选（${defaultForRepoSet.length}）`) : null,
          selectedTasks.length ? h('button', { type: 'button', disabled: working || buildRunning, onClick: () => setSelectedKeys([]) }, '清空勾选') : null),

        !includableTasks.length
          ? h('p', { role: 'status', className: 'b05-subtle' }, '当前没有就绪的打桩任务。请先新建打桩任务并等待补丁生成完成。')
          : h('div', { className: 'fi-build-list' }, h('table', { className: 'pangea-fi-table', 'aria-label': '可出包打桩任务列表' },
              h('thead', null, h('tr', null, ...['选择', '打桩任务', '分析任务', '规模', '源码基线对比', '创建时间'].map(label => h('th', { key: label }, label)))),
              h('tbody', null, filteredTasks.slice(taskPage * PAGE_SIZE, (taskPage + 1) * PAGE_SIZE).map(task => {
                const key = itemKey(task.run_id, task.id)
                const checked = selectedSet.has(key)
                const baselineNotes = (task.repo_ids || []).map(repoId => {
                  const repo = repoMap.get(repoId)
                  const genSha = task.base_commits?.[repoId] || ''
                  const anaSha = task.analysis_commits?.[repoId] || ''
                  const parts = [`${repoId}: 生成 ${genSha ? genSha.slice(0, 8) : '未知'}`]
                  if (anaSha && genSha !== anaSha) parts.push(`分析快照 ${anaSha.slice(0, 8)}`)
                  if (repo) parts.push(`本次来源 ${syncBranch(repo)}`)
                  return parts.join(' · ')
                })
                return h('tr', { key },
                  h('td', null, h('input', {
                    type: 'checkbox',
                    'aria-label': `勾选出包任务 ${task.name || task.id}`,
                    checked,
                    disabled: working || buildRunning,
                    onChange: event => setSelectedKeys(prev => event.target.checked ? [...new Set([...prev, key])] : prev.filter(item => item !== key)),
                  })),
                  h('td', null, onOpenTask
                    ? h('button', { type: 'button', className: 'link-btn', onClick: () => onOpenTask({ run_id: task.run_id, id: task.id }) }, task.name || '打桩任务')
                    : (task.name || '打桩任务')),
                  h('td', null, analysisLabel(task.run_id)),
                  h('td', null, `${task.case_count ?? 0} 用例 · ${task.point_count ?? 0} 桩点`),
                  h('td', null, baselineNotes.map((line, idx) => h('div', { key: idx, style: { fontSize: 12, color: '#5e6773' } }, line))),
                  h('td', null, task.created_at ? new Date(task.created_at).toLocaleString() : ''))
              })))),

        includableTasks.length && !filteredTasks.length ? h('p', { role: 'status' }, '没有匹配的可出包任务。') : null,
        pageControls(h, filteredTasks.length, taskPage, setListPage, '可出包任务分页')),

        h('section', { className: 'pangea-fi-surface fi-form-step' },
        h('h4', null, '2. 目标仓库与基线检查'),
        blockingErrors.length ? h('div', { role: 'alert', className: 'pangea-fi-banner danger' },
          h('div', null, blockingErrors.map((msg, idx) => h('p', { key: idx, style: { margin: idx ? '4px 0 0' : 0 } }, msg))),
          h('button', { type: 'button', onClick: () => setRepoSetupOpen(true) }, '打开仓库配置')) : null,
        headInjectionNotices.length ? h('div', { role: 'status', className: 'pangea-fi-banner warn', style: { display: 'block' } },
          headInjectionNotices.map((msg, idx) => h('p', { key: idx, style: { margin: idx ? '4px 0 0' : 0 } }, msg))) : null,
        dirtyRepos.length ? h('div', { role: 'status', className: 'pangea-fi-banner info' },
          h('span', null, `${dirtyRepos.map(r => r.repo_id).join('、')} 分析目录存在未提交修改，这些改动保留在本地，不参与出包。`)) : null,
        h(SyncPanel, { key: syncKey(shownRepos), cwd, dataRoot, repositories: shownRepos, disabled: working || buildRunning, onBusy: setSyncing }),
        h('details', { className: 'pangea-fi-technical', open: blockingErrors.length > 0 || repoSetupOpen || undefined },
          h('summary', null, '仓库与个人分支配置'),
          h(RepositorySettings, {
            cwd,
            dataRoot,
            defaultOpen: blockingErrors.length > 0 || repoSetupOpen,
            repositories: context.repositories || [],
            onSaved: async () => { await loadContext({ preserveSelection: true }) },
          })),

        selectedTasks.length ? (() => {
          const merged = mergeReplaceFilesFromTasks(selectedTasks)
          if (!merged.replace_files.length && !merged.marker_strings.length) return null
          const verifyInfo = buildArtifactVerifyCommands({ replace_files: merged.replace_files, marker_strings: merged.marker_strings, build_variant: selectedTasks[0]?.build_variant })
          const copyText = async (text, okMsg) => {
            try { await navigator.clipboard.writeText(text); setNotice(okMsg) }
            catch { setError('复制失败，请手动选中复制') }
          }
          return h('section', { className: 'pangea-fi-repo-box', style: { marginTop: 12, borderColor: '#cfe0ee', background: '#fbfdff' }, 'data-testid': 'fault-injection-build-replace-files' },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 8 } },
              h('strong', null, `本次出包汇总：受影响产物与标记验收门（${merged.replace_files.length} 个产物）`),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
                merged.replace_files.length ? h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12 }, onClick: () => copyText(merged.replace_files.map(item => item.artifact).join('\n'), '已复制本次出包产物清单') }, '复制文件清单') : null,
                verifyInfo.pre_replace_cmd ? h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 }, onClick: () => copyText(verifyInfo.pre_replace_cmd, '已复制汇总验库命令') }, '复制：① 验组件库命令') : null,
                verifyInfo.post_deploy_cmd ? h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 }, onClick: () => copyText(verifyInfo.post_deploy_cmd, '已复制汇总验大包宿主二进制命令') }, '复制：② 验大包宿主二进制命令') : null,
                verifyInfo.proc_exe_cmd ? h('button', { type: 'button', style: { minHeight: 30, padding: '3px 10px', fontSize: 12, marginLeft: 0 }, onClick: () => copyText(verifyInfo.proc_exe_cmd, '已复制真机 /proc/<pid>/exe 核验命令') }, '复制：③ 验真机进程命令') : null)),
            merged.replace_files.length ? h('table', { className: 'pangea-fi-table', 'aria-label': '本次出包应单独替换文件清单' },
              h('thead', null, h('tr', null, ...['受影响产物 / 应替换文件', '类型', '来源任务', '对应修改源码', '打包或替换说明'].map(label => h('th', { key: label }, label)))),
              h('tbody', null, merged.replace_files.map((item, idx) => h('tr', { key: `${item.artifact}:${idx}` },
                h('td', null, h('code', { style: { fontWeight: 600 } }, item.artifact)),
                h('td', null, ARTIFACT_KIND_LABELS[item.kind] || item.kind),
                h('td', null, (item.task_names || []).join('、') || '—'),
                h('td', null, item.source_files.map((src, sIdx) => h('div', { key: sIdx }, h('code', null, src)))),
                h('td', null, item.post_replace_action || '—'))))) : null)
        })() : null),

        h('section', { className: 'pangea-fi-surface fi-form-step' },
        h('h4', null, '3. 提交门禁信息与构建流水线'),
        h('div', { className: 'pangea-fi-repo-box' },
          showRemoteGateHelper ? h('div', { role: 'status', className: 'pangea-fi-banner warn', style: { marginTop: 0 } },
            h('span', null, '检测到远端 pre-receive 提交门禁规则，可一键载入规则并在原地修正提交说明（无需重新调用模型）。'),
            h('button', { type: 'button', className: 'primary', disabled: working || buildRunning, onClick: () => setCommitDraft(previous => ({ ...previous, mode: 'template', explicit_default_mode: false, template: previous.template || MULTILINE_GATE_COMMIT_TEMPLATE, pattern: targetGateRegex })) }, '按远端门禁规则填写')) : null,
          h('label', { className: 'pangea-fi-field' }, h('span', null, '提交信息格式'),
            h('select', { 'aria-label': '提交信息格式', value: effectiveCommitConfig.mode, disabled: working || buildRunning, onChange: event => {
              const nextMode = event.target.value
              setCommitDraft(previous => ({
                ...previous,
                mode: nextMode,
                explicit_default_mode: nextMode === 'default',
                pattern: nextMode === 'template'
                  ? (previous.pattern || targetGateRegex)
                  : (previous.pattern === DEFAULT_INTRANET_COMMIT_REGEX || previous.pattern === remoteHookRegex ? '' : previous.pattern),
              }))
            } },
              h('option', { value: 'template' }, '项目门禁模板（问题单号 / 修改人 / 审核人 / 修改说明）'),
              h('option', { value: 'default' }, '默认简要格式（仅无门禁钩子仓库）'))),
          effectiveCommitConfig.mode === 'template' ? h(React.Fragment, null,
            h('div', { style: grid },
              field('问题单号', effectiveCommitConfig.issue, value => setCommitDraft(previous => ({ ...previous, issue: value })), { placeholder: '如 DTS2026111111059 / AR... / SR...（多个用分号分隔）' }),
              field('修改人', effectiveCommitConfig.author, value => setCommitDraft(previous => ({ ...previous, author: value })), { placeholder: '工号或姓名（如 h00600350）' }),
              field('审核人', effectiveCommitConfig.reviewer, value => setCommitDraft(previous => ({ ...previous, reviewer: value })), { placeholder: '检视人工号或姓名' })),
            field('修改说明', effectiveCommitConfig.summary, value => setCommitDraft(previous => ({ ...previous, summary: value })), { placeholder: '简要说明本次合成打桩内容（单行）' }),
            h('details', { style: { marginBottom: 10 } },
              h('summary', { style: { fontSize: 12 } }, '自定义模板与本地正则预检（兼容单行 / 多行 pre-receive 钩子）'),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 8px' } },
                h('button', { type: 'button', disabled: working || buildRunning, onClick: () => setCommitDraft(previous => ({ ...previous, template: MULTILINE_GATE_COMMIT_TEMPLATE })) }, '使用多行门禁模板'),
                h('button', { type: 'button', style: { marginLeft: 0 }, disabled: working || buildRunning, onClick: () => setCommitDraft(previous => ({ ...previous, template: SINGLELINE_GATE_COMMIT_TEMPLATE })) }, '使用单行门禁模板'),
                h('button', { type: 'button', style: { marginLeft: 0 }, disabled: working || buildRunning, onClick: () => setCommitDraft(previous => ({ ...previous, pattern: DEFAULT_INTRANET_COMMIT_REGEX })) }, '填入默认门禁正则'),
                effectiveCommitConfig.pattern ? h('button', { type: 'button', style: { marginLeft: 0 }, disabled: working || buildRunning, onClick: () => setCommitDraft(previous => ({ ...previous, pattern: '' })) }, '清空预检正则') : null),
              field('提交信息模板', effectiveCommitConfig.template, value => setCommitDraft(previous => ({ ...previous, template: value })), { multiline: true }),
              field('本地预检正则', effectiveCommitConfig.pattern, value => setCommitDraft(previous => ({ ...previous, pattern: value })), { placeholder: '可选：粘贴项目钩子正则进行推送前校验' })),
            h('pre', { 'aria-label': '提交信息预览', style: { whiteSpace: 'pre-wrap', margin: '6px 0', padding: '8px 10px', borderRadius: 6, background: '#f8f9fb', border: '1px solid #e2e6ec', fontSize: 12 } }, commitCheck.message || ''))
            : field('提交信息', effectiveCommitConfig.custom_message, value => setCommitDraft(previous => ({ ...previous, custom_message: value })), { placeholder: '可选：留空使用默认合成打桩提交说明' }),
          !commitCheck.ok ? h('p', { role: 'alert', style: { fontSize: 12, color: '#9c2330', margin: '6px 0 0' } }, commitCheck.error) : null,
          field('构建流水线 URL', displayedPipelineUrl, value => { setPipelineEdited(true); setPipelineUrl(value) }, { placeholder: '例如 https://ci.example.internal/pipeline/...' }),
          pipelineDirty && activeBuild?.status === 'pushed' ? h('div', { style: { marginBottom: 10 } },
            h('p', { role: 'status', style: { fontSize: 12, color: '#8c5a12', margin: '0 0 6px' } }, '流水线地址已更改，请先点击“保存流水线地址”后再打开流水线。'),
            h('button', { type: 'button', className: 'primary', disabled: working, onClick: savePipeline }, '保存流水线地址')) : null,
          h('div', { style: { marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 } },
            h('button', {
              type: 'button',
              className: 'btn primary',
              disabled: working || syncing || buildRunning || !selectedTasks.length || blockingErrors.length > 0 || !commitCheck.ok,
              onClick: () => startBuild(),
            }, buildAction === 'compose' && waitMark(h), buildRunning ? (BUILD_STATUS_LABELS[activeBuild?.status] || '正在出包…') : `合成并推送到个人分支（${selectedTasks.length} 个任务）`),
            restoreTargetRepos.length ? h('button', {
              type: 'button', className: 'destructive',
              style: { marginLeft: 0 },
              disabled: working || syncing || buildRunning || restoreBlockingErrors.length > 0 || !restoreCommitCheck.ok,
              onClick: () => startBuild({ restoreBaseline: true }),
            }, '恢复干净基线（清空打桩）') : null,
            canRetryActiveBuild ? h('button', {
              type: 'button',
              style: { marginLeft: 0 },
              disabled: working || syncing || buildRunning || !commitCheck.ok,
              onClick: () => startBuild({ retryId: activeBuild.id }),
            }, '重试本次出包') : null,
            buildRunning ? h('button', { type: 'button', style: { marginLeft: 0 }, disabled: working, className: 'destructive', onClick: cancelActive }, '停止本次出包') : null))),

        activeBuild ? h('section', { ref: resultPanel, className: 'pangea-fi-build', style: { marginTop: 16 }, 'data-testid': 'fault-injection-build-result' },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' } },
            h('div', null,
              h('h3', { style: { margin: 0 } }, activeBuild.rollback ? '撤回结果' : activeBuild.restore_baseline ? '基线恢复结果' : '合成出包结果'),
              h('p', { className: 'b05-subtle', style: { margin: '4px 0 0', fontSize: 12 } },
                `${activeBuild.id} · ${activeBuild.restore_baseline ? '恢复干净基线（清空打桩）' : `包含 ${(activeBuild.items || []).length} 个打桩任务`}${activeBuild.created_at ? ` · ${new Date(activeBuild.created_at).toLocaleString()}` : ''}`))),
          processDetail(React, buildProcess(activeBuild), BUILD_STATUS_LABELS[activeBuild.status], { kind: 'build', monitor: true, visible, stale: Boolean(watchBuild.error), task: activeBuild }),
          activeBuild.error ? h('div', { role: 'alert', className: 'pangea-fi-banner danger', style: { display: 'block' } },
            h('p', { style: { margin: 0, fontWeight: 600 } }, hasPatchFailures ? '部分打桩补丁与同步后的基线失配，本次未提交且未推送。' : '本次出包未完成。'),
            h('details', { open: true }, h('summary', null, '查看错误详情'), h('pre', { style: { whiteSpace: 'pre-wrap', margin: '6px 0 0' } }, activeBuild.error))) : null,
          Array.isArray(activeBuild.notices) && activeBuild.notices.length ? h('div', { role: 'status', className: 'pangea-fi-banner warn', style: { display: 'block' } },
            activeBuild.notices.map((msg, idx) => h('p', { key: idx, style: { margin: idx ? '4px 0 0' : 0 } }, msg))) : null,
          (activeBuild.repositories || []).map(repo => h('div', { key: repo.repo_id, className: 'pangea-fi-repo-box', style: { fontSize: 13 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 } },
              h('strong', null, `${repo.repo_id} → ${repo.remote}/${repo.remote_branch}`),
              h('span', { style: { color: repo.pushed ? '#20765a' : repo.failures?.length ? '#9c2330' : '#5e6773', fontWeight: 600 } },
                repo.pushed ? (repo.push_result === 'unchanged' ? '远端分支内容已一致（无需新提交）' : '已推送') : repo.failures?.length ? '补丁失配' : '待推送')),
            h('p', { style: { fontSize: 12, color: '#5e6773', margin: '4px 0' } },
              repo.sync_branch ? `同步来源：${repo.sync_branch} ${repo.source_commit?.slice(0, 10) || ''} · ` : null,
              '合成基线：', h('code', null, repo.base_commit || '待读取'),
              repo.commit ? h(React.Fragment, null, ' · 个人分支提交：', h('code', null, repo.commit)) : null),
            repo.applied?.length ? h('div', { style: { fontSize: 12, margin: '4px 0' } },
              h('span', null, `已合成补丁（${repo.applied.length}）：`),
              repo.applied.length > 1
                ? h('ul', { className: 'pangea-fi-inline-list', style: { marginTop: 4 } },
                    repo.applied.map((item, idx) => h('li', { key: `${item.name}:${idx}` }, `${item.name}（${(item.files || []).join(', ')}）`)))
                : h('span', null, `${repo.applied[0].name}（${(repo.applied[0].files || []).join(', ')}）`)) : null,
            (repo.failures || []).map((failure, idx) => h('div', { key: `${failure.task_id}:${idx}`, className: 'pangea-fi-banner danger', style: { margin: '8px 0 0' } },
              h('div', null,
                h('strong', null, `任务「${failure.name}」失配：`),
                h('span', null, failure.error)),
              onOpenTask ? h('button', { type: 'button', onClick: () => onOpenTask({ run_id: failure.run_id, id: failure.task_id }) }, '打开任务重新生成') : null)))),
          activeBuild.status === 'pushed' ? (() => {
            const distinctPipelines = []
            const seenUrls = new Set()
            for (const entry of activeBuildPipelines) {
              const url = String(entry?.pipeline_url || '').trim()
              if (!url || seenUrls.has(url)) continue
              seenUrls.add(url)
              distinctPipelines.push({ repo_id: entry.repo_id, pipeline_url: url })
            }
            const multiPipelines = distinctPipelines.length > 1
            return h('div', { style: { marginTop: 12 } },
              !multiPipelines && !savedPipelineUrl
                ? h('p', { role: 'status', style: { fontSize: 12, color: '#8c5a12', margin: '0 0 8px' } }, '当前出包涉及的仓库尚未配置构建流水线地址，请先在仓库设置中配置，或在上方填写并保存后再打开流水线。')
                : null,
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
              ...(multiPipelines
                ? distinctPipelines.map(entry => h(BuildLink, {
                    key: 'open-pipeline:' + entry.repo_id, React, url:entry.pipeline_url,
                    className:'btn primary', disabled:working, open:onOpenPipeline,
                    label:'打开 ' + entry.repo_id + ' 构建流水线',
                  }))
                : [
                    h('button', {
                      key: 'open-pipeline-single',
                      type: 'button',
                      className: 'btn primary',
                      disabled: working || !savedPipelineUrl || pipelineDirty,
                      onClick: async () => {
                        try {
                          if (!onOpenPipeline) throw new Error('当前环境无法调用系统浏览器打开链接')
                          await onOpenPipeline(savedPipelineUrl)
                        } catch (reason) {
                          setError(reason.message)
                        }
                      },
                    }, '在系统浏览器打开构建流水线'),
                  ]),
              h('button', {
                type: 'button',
                style: { marginLeft: 0 },
                disabled: working || !savedPipelineUrl || pipelineDirty,
                onClick: async () => {
                  try { await navigator.clipboard.writeText(savedPipelineUrl); setNotice('已复制构建流水线链接') }
                  catch { setError('复制失败，请手动复制上方构建流水线 URL') }
                },
              }, '复制流水线链接'),
            h('button', {
              type: 'button',
              style: { marginLeft: 0 },
              onClick: async () => {
                const branches = [...new Set((activeBuild.repositories || []).map(r => r.personal_branch).filter(Boolean))].join('、')
                try { await navigator.clipboard.writeText(branches); setNotice(`已复制个人分支：${branches}`) }
                catch { setError('复制失败，请手动复制上方个人分支名称') }
              },
            }, '复制个人分支'),
            onOpenLiveVerification && !activeBuild.restore_baseline && activeBuild.items?.[0] ? h('button', {
              type: 'button',
              style: { marginLeft: 0 },
              onClick: () => onOpenLiveVerification({
                mode: 'fault_injection',
                runId: activeBuild.items[0].run_id,
                faultInjectionTaskId: activeBuild.items[0].task_id,
                faultInjectionBuildId: activeBuild.id,
                name: `核验 · ${activeBuild.items[0].name || activeBuild.id}`,
              }),
            }, '烧包后去真机核验') : null))
          })() : null) : null,

        (context.builds || []).length > 1 ? h('details', { style: { marginTop: 14 } },
          h('summary', null, `历史出包记录（${context.builds.length}）`),
          pageControls(h, context.builds.length, historyPage, setBuildPage, '出包历史分页'),
          h('ul', { className: 'pangea-fi-records pangea-fi-scroll' }, context.builds.slice(historyPage * PAGE_SIZE, (historyPage + 1) * PAGE_SIZE).map(b => h('li', { key: b.id },
            h('button', { type: 'button', className: 'link-btn', disabled: working || buildRunning, onClick: () => setActiveBuild(b) },
              `${b.created_at ? new Date(b.created_at).toLocaleString() : b.id} · ${BUILD_STATUS_LABELS[b.status] || b.status} · ${b.rollback ? '撤回 ' + b.rollback.name : b.restore_baseline ? '恢复干净基线（清空打桩）' : ((b.items || []).map(i => i.name).join('、') || b.id)}`))))) : null),
    )
  }
}
