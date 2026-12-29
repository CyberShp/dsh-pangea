import { dshControllers } from './dsh-controllers.js'
import { acpService } from './acp-runtime.js'
import { repositoryOperation, reserveAnalysisRepositories, cancelRepositoryOperation, repositoryOperationsBusy, stopRepositoryOperations } from './repositories/operations.js'
import { discoverRemoteBranches, repositoryBranches, createTrackingBranch, pullRepositoryLfs, readRepositorySettings } from './repositories/git-source.js'
import { supportsHostReview, MODEL_REVIEW_ENABLED } from './analysis-review.js'
import { inspectSourceFirstAcpRecovery, sourceFirstAcpUpdateBusy, stopSourceFirstAcpRun } from './source-first-acp.js'
import { companionUpdateBusy, registerUpdateParticipant } from './update-admission.js'
import { knowledgeHubFromEnv } from './team-knowledge.js'
import { AgentSessionStore } from './agent-sessions.js'
import { runtimeObservation } from './runtime-observation.js'
import { inspectSourceFirstChildren, interruptSourceFirstChildren } from './report-policy.js'
import { processPresence, readAcpBindings } from './acp-recovery.js'
import { randomUUID } from 'node:crypto'
import { listViews, viewArtifact } from './architecture-views.js'
import { companionSnapshot, discoverPangeaDataRoot, listRuns, summarizeRun } from './reader.js'
import { readSourceFirstSnippet, readEvidenceSnippet, readSavedSupplementalSources } from './source.js'
import { buildTestCaseCsv, buildTestCaseXlsx, buildTestCaseCsvBundle } from './export.js'
import { buildOfflineReport, reportSnapshotHash } from './offline-report.js'
import { CaseReviewStore, caseContentHash, selectExportCases } from './case-review-store.js'
import { caseIdentity } from './case-review-projection.js'
import { readFile, writeFile, mkdtemp, rm, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRuntimeMonitor } from './monitor.js'
import { createTaskStore } from './task-store.js'
import { sameDirectoryEntity, taskBelongsToWorkspace, taskWorkspaceMatches } from './task-ownership.js'
import { ATTENTION_REQUIRED_CODE, decodeAcpOutcomeDetail } from './acp-outcome.js'
import { createLaunchLogStore } from './launch-log.js'
import { createAcpSettingsStore } from './acp-settings.js'
import { discoverAgentModels, requireAgentModel, requireExternalAnalysisProvider } from './agent-models.js'
import { EnvironmentStore } from './execution/environment.js'
import { beginEnvironmentProgress, readEnvironmentProgress } from './execution/environment-progress.js'
import { SwitchProfileStore } from './execution/switch-profiles.js'
import { collectSwitch, lookupSwitchMac } from './execution/switch-collect.js'
import { collectHost } from './execution/host-collect.js'
import { hostLights, identifyHostPort, stopHostLight } from './execution/host-identify.js'
import { probeDirect } from './execution/direct-probe.js'
import { collectDorado } from './execution/dorado-collect.js'
import { devicePreview } from './execution/device-bindings.js'
import { deviceTopologyResponse } from './execution/device-migration.js'
import { listSshTargets, testSshTarget } from './ssh-targets.js'
import { verificationNetworks, verificationDevices } from './execution/verification-networks.js'
import { ManualTopologyStore } from './execution/manual-topology.js'
import { PangeaSshRuntime } from './execution/ssh.js'
import { createSshMcpGateway } from './ssh-mcp.js'
import { configuredCaseSemantics } from './live-semantic-provider.js'
import { LiveVerificationService, createLiveVerificationRunner, createLiveSkillLearner, directRiskSummary } from './live-verification.js'
import { casePointIds, hasPointRevision } from './verification-evidence.js'
import {
  buildTrainerBootstrapPrompt,
  exportVerifyLocalBundle,
  extractCardFromLiveVerification,
  getPangeaVerifyBridgeStatus,
  readTrainerSessions,
  readVerifySettings,
  recordTrainerSession,
  resolveVerifyLayerConflict,
  saveVerifySettings,
  syncEnvironmentsToTopologyStore,
  syncOfficialKnowledgePack,
  verifyTopologyStorePath,
} from './pangea-verify-bridge.js'
import { SCENE_PROFILE } from './analysis-scenes.js'
import { createRun, ingestDtsFile, listDtsPatterns, relatedRepositoryFields, runSourceFirstCommand, runPangea, setDtsPatternStatus, workspaceRoot } from './pangea-api.js'
import { acpProviderOption, acpProviderOptions, analysisDerivationOptions, createDshSession, createTaskConversation, dataRootFor, deriveAnalysisInput, homeSnapshot, launchAnalysisSession, queryCoverageAsset, importCoverageAsset, stopAnalysisRun, workbenchSnapshot } from './workbench-api.js'
import { inspectSource, configureRepository } from './repositories/git-source.js'
import { importRepository, invalidateRepositoryStatusCache, reimportRepository, repositoryStatus } from './repositories/import.js'
import { scopeTree, validateScope, validateRelatedRoots, previewScope, confirmScope, previewTestTools, confirmTestTools } from './repositories/scope.js'
import { BuildAutomation } from './build-automation.js'
import { FaultInjectionService } from './fault-injection.js'
import { rebaseInjection } from './fault-injection-rebase.js'
import { buildSkillRequest, injectionChanges, injectionPipeline, rollbackProgress } from './fault-injection-workbench.js'
import { activitySnapshot, verificationReceipts, verificationArchiveScene } from './verification-activity.js'
import { readVerificationOutput } from './verification-output-reader.js'
import { registeredPackage, combinedPackage, previewPackage } from './live-build-package.js'
import { singleVerificationScope, verificationSource } from './single-verification.js'
import { summarizeRunVerifications } from './fault-injection-summary.js'
import { createInjectionGenerator } from './fault-injection-agent.js'
import { updateAdmission } from './update-admission.js'
import { buildDiagnosticBundle } from './diagnostic-bundle.js'

export const name = 'dsh-pangea-companion'
export const inject = ['tools', 'webServer', 'agents', 'sessionController', 'workspaceController', 'llm', 'settingsController', 'credentials', 'jobs']

const API_PATH = '/api/pangea-companion/state'
const SOURCE_API_PATH = '/api/pangea-companion/source'
const EXPORT_API_PATH = '/api/pangea-companion/export'
const CASE_REVIEW_API_PATH = '/api/pangea-companion/case-reviews'
const FAULT_INJECTION_API_PATH = '/api/pangea-companion/fault-injection'
const ENVIRONMENT_API_PATH = '/api/pangea-companion/environments'
const MANUAL_TOPOLOGY_API_PATH = '/api/pangea-companion/manual-topology'
const LIVE_VERIFICATION_API_PATH = '/api/pangea-companion/live-verification'
const WORKBENCH_API_PATH = '/api/pangea-companion/workbench'
const LAUNCH_LOG_API_PATH = '/api/pangea-companion/launch-log'
const REPOSITORY_API_PATH = '/api/pangea-companion/repositories'
const ACP_SETTINGS_API_PATH = '/api/pangea-companion/acp-settings'
const DIAGNOSTIC_BUNDLE_API_PATH = '/api/pangea-companion/diagnostic-bundle'
const hostInstanceId = randomUUID()
// Shared by requests for one store, never by task IDs from another workspace.
const taskOperationStates = new WeakMap()
function taskOperationState(tasks) {
  let state = taskOperationStates.get(tasks)
  if (!state) { state = { launches: new Map(), stops: new Map(), deletions: new Map() }; taskOperationStates.set(tasks, state) }
  return state
}

function launchStoppedError() {
  return Object.assign(new Error('PANGEA 分析已请求停止，尚未放行的执行已取消'), { code: 'PANGEA_STOP_REQUESTED' })
}

function rpc(payload) {
  return { rpcId: `pangea-companion-${Date.now()}-${Math.random()}`, payload }
}

function apiValue(response) {
  if (!response?.result?.ok) throw new Error(response?.result?.error?.message ?? 'DSH API request failed')
  return response.result.value
}

function runtimeService(runtime, name) {
  return runtime?.[name] ?? runtime?.get?.(name)
}

async function appendLaunchSafe(launchLogs, taskId, event) {
  if (!taskId) return
  try { await launchLogs.append(taskId, event) } catch { /* diagnostics must never change workflow */ }
}

const STATUS_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['run_id'],
  properties: {
    data_root: { type: 'string', description: '可选：PANGEA 数据目录绝对路径。省略时从当前 DSH 工作区自动发现 pangea-data。' },
    run_id: { type: 'string', minLength: 1, description: '必填：当前会话已明确持有或用户指定的 PANGEA Run ID。不允许用无参数查询猜测历史 Run。' },
  },
}

const RUN_CREATE_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['repository', 'target', 'source_scope'],
  properties: {
    repository: { type: 'string', minLength: 1, description: '当前冻结输入中的仓库 ID。创建前只做确定性目录/文件名范围准备。' },
    related_repositories: { type: 'array', uniqueItems: true, items: { type: 'string', minLength: 1 }, description: '仅填写用户明确选择的其他已登记仓库 ID，按需只读追查，不扩大主仓分析范围。' },
    target: { type: 'string', minLength: 1, description: '用户确认的分析对象原文。' },
    source_scope: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: '分析起始目录，使用真实存在的仓库相对下级路径；可追查当前已选仓库内相关实现。' },
    focus: { type: 'array', items: { type: 'string', minLength: 1 } },
    asset_ids: { type: 'array', items: { type: 'string', minLength: 1 } },
    test_case_examples: { type: 'array', items: { type: 'string', minLength: 1 } },
    data_root: { type: 'string' },
    runtime_commit: { type: 'string' },
    model_id: { type: 'string' },
    effective_context_budget: { type: 'integer', minimum: 1 },
  },
}

const RUN_RESUME_PARAMETERS = {
  type: 'object',
  additionalProperties: false,
  required: ['run_id'],
  properties: {
    data_root: { type: 'string' },
    run_id: { type: 'string', minLength: 1 },
    limit: { type: 'integer', minimum: 1, maximum: 8 },
  },
}

function requireCurrentAnalysisInputs(input) {
  if (input?.context_scope != null && (!Array.isArray(input.context_scope) || input.context_scope.length > 0)) {
    throw new Error('新建分析不再支持参考源码范围，请使用源码范围指定分析对象')
  }
  if (input?.flow_baseline != null) throw new Error('新建分析不再支持流程基线')
}

const PHASE_LABELS = {
  PREPARING: '等待 Skill 初始化', STEP_BOOTSTRAP: '初始化 Skill',
  STEP_01: 'Step 01 · 范围与契约', STEP_02: 'Step 02 · 输入与计划', STEP_03: 'Step 03 · 广度盘点',
  STEP_04: 'Step 04 · 深度讲解', STEP_05: 'Step 05 · 场景与风险', STEP_06: 'Step 06 · SFMEA 翻译',
  STEP_07: 'Step 07 · 测试设计', STEP_08: 'Step 08 · 独立 Judge', STEP_09: 'Step 09 · 正式交付',
  PLANNING: 'source-first · Planning 单元划分', ANALYZING: 'source-first · 源码区域分析',
  REVIEWING: 'source-first · 复核', CLOSING: 'source-first · 定向 closure',
  REPORTING: 'source-first · 报告组装',
  COMPLETE: '已完成', INCOMPLETE: '未完整结束', STOPPED: '已停止', FAILED: '运行失败', UNKNOWN: '未知',
}
const QUALITY_LABELS = { PASS: '通过', UNRESOLVED: '未解决' }
const SOURCE_LABELS = { 'final-state': '最终聚合结果', 'worker-results': '运行中 Worker 结果' }
const HEALTH_LABELS = { ok: '正常', warning: '需关注', error: '异常' }

function workspaceCwd(exec) {
  const cwd = exec?.agent?.session?.header?.cwd
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
}

function resolvedDataRoot(exec, value) {
  const root = workspaceRoot(workspaceCwd(exec))
  return path.resolve(root, typeof value === 'string' && value.trim() !== '' ? value : 'pangea-data')
}

function renderCount(run, key, label) {
  const check = run.reader_health?.count_checks?.[key]
  if (check?.status === 'mismatch') {
    return `${label}：读取异常（结构化 ${check.structured} / 报告 ${check.report}）`
  }
  if (run.counts?.[key] === null || run.counts?.[key] === undefined) return `${label}：暂不可读取`
  return `${label}：${run.counts?.[key] ?? 0}`
}

function renderStatus(value) {
  const run = value.current
  if (run === null) return [{ type: 'text', text: `PANGEA 数据目录：${value.data_root}\n当前没有可读取的 Run。` }]
  const health = run.reader_health
  const lines = [
    `PANGEA Run：${run.run_id}`,
    `阶段：${run.phase_title ?? PHASE_LABELS[run.phase] ?? run.phase}`,
    `质量状态：${QUALITY_LABELS[run.quality_status] ?? run.quality_status ?? '待定'}`,
    run.workflow_version === 'source-first-v1'
      ? `源码分析单元：${run.analysis.completed}/${run.analysis.total || '由 Graph action 记录'}`
      : `Skill 步骤：${run.analysis.completed}/${run.analysis.total}`,
    `执行：当前 ${run.analysis.running ?? 0} / 等待 ${run.analysis.pending ?? 0} / 已完成 ${run.analysis.submitted ?? 0}`,
    renderCount(run, 'risks', '风险'),
    renderCount(run, 'test_cases', '测试用例'),
    renderCount(run, 'evidence', '证据'),
    `数据源：${SOURCE_LABELS[run.data_source] ?? run.data_source ?? '未知'}`,
    `源码快照：${['frozen', 'verified', 'manifest_verified'].includes(run.source_snapshot?.status) ? `${run.source_snapshot.file_count ?? 0} 个文件，已复制到 Run` : run.source_snapshot?.status === 'legacy_unavailable' ? '历史 Run 未冻结' : '需要检查'}`,
    `读取健康：${HEALTH_LABELS[health?.status] ?? health?.status ?? '未知'}`,
  ]
  if (health?.status === 'warning') {
    lines.push('重要：当前结构化结果与报告不一致，不能把 0 条风险/用例解释为“没有风险/用例”。')
  }
  if (run.errors.length > 0) {
    lines.push(`当前错误：${run.errors.length}`)
    lines.push(...run.errors.slice(0, 20).map(item => `- ${item.code ?? 'validation_error'}${item.step ? ` · Step ${item.step}` : ''}: ${item.message ?? item}`))
  }
  if (Array.isArray(health?.issues) && health.issues.length > 0) {
    lines.push(`读取诊断：${health.issues.join('；')}`)
  }
  if (run.artifacts.report_md !== null) lines.push(`报告：${run.artifacts.report_md}`)
  return [{ type: 'text', text: lines.join('\n') }]
}

function json(res, status, body, replacer) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body, replacer))
}

function sameOriginBrowserRequest(req) {
  if (req.headers['sec-fetch-site'] === 'same-origin') return true
  const origin = req.headers.origin
  const host = req.headers.host
  if (typeof origin !== 'string' || typeof host !== 'string') return false
  try { return new URL(origin).host === host } catch { return false }
}

async function requestJson(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    const block = Buffer.from(chunk)
    bytes += block.length
    if (bytes > 1024 * 1024) throw new Error('request body is too large')
    chunks.push(block)
  }
  const body = Buffer.concat(chunks).toString('utf8')
  const value = JSON.parse(body || '{}')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('request body must be an object')
  return value
}

function textResponse(res, status, contentType, body, headers = {}) {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store', ...headers })
  res.end(body)
}

// The ACP job is an execution boundary around a Skill Run.  If that boundary
// reaches a terminal failure, the Run's own state file may still say
// "running" because the Skill process did not get a chance to settle it.
// Expose the stronger observed terminal state to readers immediately instead
// of showing a red ACP error next to an apparently active analysis forever.
export function applyTaskExecutionState(snapshot, task, observation) {
  if (!snapshot?.current || !task) return snapshot
  let current = snapshot.current
  const sameRun = typeof task.run_id === 'string' && task.run_id === current.run_id
  const sameDataRoot = !task.data_root || !current.data_root
    || path.resolve(task.data_root) === path.resolve(current.data_root)
  const currentAttempt = Array.isArray(task.attempts)
    ? task.attempts.find(attempt => attempt?.attempt_id === task.attempt_id)
    : null
  if (!sameRun || !sameDataRoot || !task.attempt_id || (currentAttempt && currentAttempt.attempt_id !== task.attempt_id)) return snapshot
  if (observation) {
    current = { ...current, runtime_observation: observation }
    snapshot = { ...snapshot, current }
  }
  const review = task.host_review
  if (current.review_policy !== 'disabled' && review?.task_id === task.task_id && review.run_id === task.run_id && review.attempt_id === task.attempt_id) {
    const verified = review.status === 'complete' && review.reviewer_turn_completed_at
      && review.producer_session_id && review.reviewer_session_id && review.producer_session_id !== review.reviewer_session_id
    const waiting = review.status === 'waiting' || task.status === 'needs_attention'
    current = { ...current,
      semantic_review: { ...current.semantic_review, method: verified ? 'independent_verified' : 'independent_pending',
        verdict: verified ? review.verdict : null, summary: review.summary ?? '', evidence_status: 'host_recorded',
        producer_session_id: review.producer_session_id, reviewer_session_id: review.reviewer_session_id,
        execution_verification: review.execution_verification ?? null },
      ...(!verified ? { lifecycle_status: waiting ? 'attention_required' : 'running', terminal: waiting,
        phase: review.status === 'pending' && current.lifecycle_status !== 'complete' ? current.phase : 'REVIEW',
        phase_title: review.status === 'pending' && current.lifecycle_status !== 'complete' ? current.phase_title : waiting ? '独立复核需要处理' : review.status === 'verifying' ? '执行校验中' : '独立复核中', attention_required: waiting } : {}),
    }
    snapshot = { ...snapshot, current }
  }
  const executionStatus = task.execution_status
  if (executionStatus === 'stopping') return { ...snapshot, current: { ...current, run_lifecycle_status: current.lifecycle_status, lifecycle_status: 'stopping', terminal: false, phase: 'STOPPING', phase_title: '正在停止', stop_operation: task.stop_operation, external_execution: { status: 'stopping', task_id: task.task_id, attempt_id: task.attempt_id } } }
  const failed = task.status === 'failed' || ['failed', 'interrupted'].includes(executionStatus)
  const stopped = task.status === 'stopped' || executionStatus === 'stopped'
  if (!failed && !stopped) return snapshot
  const stateUpdatedAt = Date.parse(current.state_read?.updated_at ?? '')
  const executionEndedAt = currentAttempt?.ended_at ?? task.ended_at
  // The Skill may keep advancing after a runtime connection was classified as
  // interrupted. A newer state file is direct evidence that this terminal
  // execution observation no longer describes the active workflow.
  if (Number.isFinite(stateUpdatedAt) && Number.isFinite(executionEndedAt) && stateUpdatedAt > executionEndedAt) return snapshot
  const message = task.terminal_error || task.launch_error || (failed ? '外部 Agent 执行失败' : 'Run 已停止')
  if (current.workflow_version === 'source-first-v1' && current.lifecycle_status === 'complete' && current.report_available === true) {
    return { ...snapshot, current: { ...current, external_execution: {
      status: executionStatus || task.status, provider: task.provider ?? null, task_id: task.task_id, attempt_id: task.attempt_id, message,
    } } }
  }
  const error = failed && !(current.errors ?? []).some(item => item?.code === 'ACP_AGENT_FAILED')
    ? { code: 'ACP_AGENT_FAILED', message }
    : null
  return {
    ...snapshot,
    current: {
      ...current,
      lifecycle_status: failed ? 'failed' : 'stopped',
      phase: failed ? 'FAILED' : 'STOPPED',
      phase_title: failed ? '执行失败' : '已停止',
      terminal: true,
      attention_required: failed,
      errors: error ? [...(current.errors ?? []), error] : current.errors,
      external_execution: {
        status: executionStatus || task.status,
        provider: task.provider ?? null,
        task_id: task.task_id,
        attempt_id: task.attempt_id,
        message,
      },
    },
  }
}

async function stateRouteHandler(req, res, monitor, tasks, runtime, launchLogs) {
  if (req.method !== 'GET') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  const url = new URL(req.url ?? API_PATH, 'http://localhost')
  const cwd = url.searchParams.get('cwd') ?? undefined
  const dataRoot = url.searchParams.get('data_root') ?? undefined
  const runId = url.searchParams.get('run_id') ?? undefined
  const sessionId = url.searchParams.get('session_id') ?? undefined
  try {
    const snapshot = await companionSnapshot({ cwd, dataRoot, runId, limit: 12 })
    const task = snapshot.current?.run_id ? await tasks.getByRun(snapshot.current.run_id, { dataRoot: snapshot.data_root }) : null
    const recovery = task ? await assessTaskResumeEligibility(runtime, task) : null
    const log = task ? await launchLogs.read(task.task_id, { limit: 200 }) : null
    const effectiveSnapshot = applyTaskExecutionState(snapshot, task, task ? runtimeObservation(task, log?.events, recovery) : null)
    if (effectiveSnapshot.current) await monitor.observeRunSnapshot(snapshot.data_root, effectiveSnapshot.current)
    effectiveSnapshot.monitor = await monitor.snapshot({ sessionId, dataRoot: snapshot.data_root, runId: effectiveSnapshot.current?.run_id })
    json(res, 200, effectiveSnapshot)
  } catch (error) {
    json(res, 404, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

async function sourceRouteHandler(req, res) {
  if (req.method !== 'GET') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  const url = new URL(req.url ?? SOURCE_API_PATH, 'http://localhost')
  const cwd = url.searchParams.get('cwd') ?? undefined
  const dataRoot = url.searchParams.get('data_root') ?? undefined
  const location = url.searchParams.get('location') ?? undefined
  const runId = url.searchParams.get('run_id') ?? undefined
  const contextValue = name => { const value = url.searchParams.get(name); return value !== null && /^(?:0|[1-9]\d?)$/.test(value) && Number(value) <= 20 ? Number(value) : undefined }
  try {
    let snapshotRoot
    let repositoryId
    const options = { location, contextBefore: contextValue('context_before'), contextAfter: contextValue('context_after') }
    if (runId && dataRoot) {
      if (runId === '.' || runId === '..' || /[\\/]/.test(runId)) throw new Error('invalid Run identity')
      const runDirectory = path.join(dataRoot, 'runs', runId)
      let manifest
      try {
        manifest = JSON.parse(await readFile(path.join(runDirectory, 'inputs', 'source-manifest.json'), 'utf8'))
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      if (manifest?.workflow_version === 'source-first-v1') {
        return json(res, 200, await readSourceFirstSnippet(runDirectory, manifest, options))
      }
      const metadataPath = path.join(dataRoot, '.pangea', 'skill-runs', runId, 'metadata.json')
      const metadata = JSON.parse(await readFile(metadataPath, 'utf8'))
      repositoryId = metadata.request?.repository
      if (metadata.source_snapshot) snapshotRoot = path.join(metadata.run_root, 'inputs', 'source')
    }
    const snippet = await readEvidenceSnippet({ cwd, dataRoot, snapshotRoot, repositoryId, ...options })
    json(res, 200, snippet)
  } catch (error) {
    json(res, 404, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

async function launchLogRouteHandler(req, res, launchLogs) {
  if (req.method !== 'GET') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    const url = new URL(req.url ?? LAUNCH_LOG_API_PATH, 'http://localhost')
    const taskId = url.searchParams.get('task_id') ?? ''
    const record = await launchLogs.read(taskId, { limit: 100 })
    return json(res, 200, { status: 'ok', task_id: taskId, ...record })
  } catch (error) {
    return json(res, error.statusCode ?? 400, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

export async function manualTopologyRouteHandler(req, res, store, liveVerification = null, profiles = null) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  let input
  if (req.method === 'POST') {
    try {
      // A multibyte port or device name can span several request chunks.
      req.setEncoding?.('utf8')
      input = await requestJson(req)
    } catch (error) {
      const message = error.message === 'request body is too large' ? '接线数据过大' : '接线数据格式有误'
      return json(res, 400, { status: 'error', error: message })
    }
  }
  try {
    const snapshot = await deviceTopologyResponse(store, input, liveVerification, profiles)
    const { lights } = await hostLights(liveVerification?.ssh)
    const locks = liveVerification?.getLocks?.() || {}
    return json(res, 200, { status: 'ok', ...snapshot, desktopVersion: process.env.PANGEA_DESKTOP_VERSION,
      ...(lights.length && { lights }), ...(Object.keys(locks).length && { locks }) })
  } catch (error) {
    const known = error.statusCode === 400 || error.statusCode === 409
    return json(res, known ? error.statusCode : 500, { status: 'error', error: known ? error.message : '读写设备与接线数据失败，请检查本地文件及权限' })
  }
}

export async function environmentRouteHandler(req, res, store, ssh, liveVerification = null, profiles = new SwitchProfileStore(store)) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    if (req.method === 'GET') {
      const query = new URL(req.url || ENVIRONMENT_API_PATH, 'http://localhost').searchParams
      if (query.get('locks') === '1') return json(res, 200, { status: 'ok', locks: liveVerification?.getLocks?.() || {} })
      if (query.get('ssh_targets') === '1') return json(res, 200, {
        status: 'ok', ssh_targets: await listSshTargets(store, liveVerification?.topology),
      })
      if (query.get('switch_profiles') === '1') return json(res, 200, { status: 'ok', profiles: await profiles.list() })
      if (query.get('host_lights') === '1') {
        return json(res, 200, { status: 'ok', ...await hostLights(ssh) })
      }
      const environments = await store.list()
      const response = { status: 'ok', environments, locks: liveVerification?.getLocks?.() ?? {} }
      if (liveVerification?.topology && query.get('include_networks') === '1') {
        try {
          const snapshot = await liveVerification.topology.read()
          response.networks = [...verificationNetworks(snapshot, environments), ...verificationDevices(snapshot, environments)]
        } catch {
          response.network_error = '无法读取环境组网，请在环境管理中检查接线数据。已保存的连接仍可使用。'
        }
      }
      return json(res, 200, response)
    }
    if (req.method === 'POST') {
      req.setEncoding?.('utf8')
      const input = await requestJson(req)
      if (input?.action === 'progress') {
        if (Object.keys(input).some(k => k !== 'action' && k !== 'progressId')) {
          return json(res, 400, { status: 'error', error: '请仅提供进度标识。' })
        }
        return json(res, 200, { status: 'ok', ...readEnvironmentProgress(store, input.progressId) })
      }
      if (input?.action === 'test_device_connection' || input?.action === 'test_ssh_target') {
        const abort = new AbortController()
        const cancel = () => { if (!res.writableEnded) abort.abort() }
        res.on?.('close', cancel)
        try {
          if (input.action === 'test_ssh_target') {
            await testSshTarget(store, ssh, liveVerification, input, abort.signal)
          } else {
            const preview = await devicePreview(input, store, profiles, ssh, liveVerification)
            await preview.test(input.kind, input.id, abort.signal)
          }
          return json(res, 200, { status: 'ok', result: { connected: true } })
        } catch (error) {
          if (error.code === 'LOCAL_SSH_KEY_UNREADABLE') {
            return json(res, 400, { status: 'error', error: '无法读取本机 SSH 私钥，请检查路径和文件权限' })
          }
          const code = [400, 409, 504].includes(error.statusCode) ? error.statusCode : 502
          return json(res, code, { status: 'error', error: code === 409 ? '设备正在使用或连接已变更，请刷新后重试'
            : code === 400 ? '请检查管理地址、SSH 端口、用户名和认证信息' : 'SSH 连接失败，请检查管理网络与登录凭据' })
        } finally {
          res.removeListener?.('close', cancel)
        }
      }
      if (input?.connectionDrafts !== undefined && !['collect_host', 'collect_switch', 'lookup_switch_mac', 'collect_dorado'].includes(input.action)) {
        return json(res, 400, { status: 'error', error: '此操作不接受设备连接草稿' })
      }
      if (input.action === 'save_switch_profile') {
        return json(res, 200, { status: 'ok', profile: await profiles.save(input, liveVerification?.topology) })
      }
      if (input.action === 'delete_switch_profile') {
        return json(res, 200, { status: 'ok', removed: await profiles.remove(input.id, liveVerification?.topology) })
      }
      if (input?.action === 'stop_host_light') return json(res, 200, { status: 'ok', ...await stopHostLight(ssh, input.id) })
      const identify = input?.action === 'identify_host_port'
      const probe = input?.action === 'probe_direct'
      const host = identify || input?.action === 'collect_host'
      const lookup = input?.action === 'lookup_switch_mac'
      const isSwitch = lookup || input?.action === 'collect_switch'
      if (probe || host || isSwitch || input?.action === 'collect_dorado') {
        const role = host ? '主机' : isSwitch ? '交换机' : '阵列'
        const keys = probe ? ['action', 'revision', 'deviceIds', 'hostId', 'portIds', 'method', 'mixed', 'automatic', 'policyRevisions'] : identify ? ['action', 'profile', 'nic', 'bdf', 'seconds'] : ['action', host || isSwitch ? 'profile' : 'profiles']
        if (lookup) keys.push('mac')
        if (!identify) keys.push('progressId')
        if (!identify && !probe) keys.push('connectionDrafts')
        if (Object.keys(input).some(k => !keys.includes(k))) {
          return json(res, 400, { status: 'error', error: identify || probe ? '请选择已采集的主机物理网口。' : '采集只接受已保存的' + role + '连接。' })
        }
        const progress = beginEnvironmentProgress(store, input.progressId)
        const receipt = () => progress && { progress: readEnvironmentProgress(store, input.progressId) }
        const operation = lookup ? '交换机 MAC 查询' : probe ? input.mixed ? '混合组网探测' : '直连探测' : role + '采集'
        progress?.send('prepare', probe ? '校验组网版本和探测端口' : '校验' + role + '连接和占用状态')
        const abort = new AbortController()
        const cancel = () => { if (!res.writableEnded) abort.abort() }
        res.on?.('close', cancel)
        try {
          const source = input.connectionDrafts === undefined ? { environments: store, profiles, ssh }
            : await devicePreview(input, store, profiles, ssh, liveVerification)
          const common = { environments: source.environments, ssh: source.ssh, liveVerification, signal: abort.signal, progress: progress?.send }
          const result = lookup ? await lookupSwitchMac({ ...common, profiles: source.profiles, profile: input.profile, mac: input.mac })
            : isSwitch ? await collectSwitch({ ...common, profiles: source.profiles, profile: input.profile })
            : probe ? await probeDirect({ ...common, input, profiles })
            : identify ? await identifyHostPort({ ...common, profile: input.profile, nic: input.nic, bdf: input.bdf, seconds: input.seconds })
            : host ? await collectHost({ ...common, profile: input.profile })
            : await collectDorado({ ...common, profiles: input.profiles })
          if (!identify && !lookup && !abort.signal.aborted) {
            const { connectionDrafts: _drafts, ...observation } = input
            liveVerification?.topology?.recordObservation?.(observation, result)
          }
          const detail = probe ? '，' + result.measurements.filter(row => row.b).length + ' / ' + result.measurements.length + ' 个端口有单一命中'
            : result.warnings?.length ? '，' + result.warnings.length + ' 项提示' : ''
          progress?.finish('done', operation + '完成' + detail)
          return json(res, 200, { status: 'ok', ...result, ...receipt() })
        } catch (error) {
          const known = [400, 409, 502, 504].includes(error.statusCode)
          const message = known ? error.message : probe ? '直连探测未完成，请检查主机与阵列连接。'
            : identify ? '闪灯失败，请检查主机 SSH 连接。' : '采集失败，请检查' + role + ' SSH 连接和命令权限。'
          const preflight = probe && input.method === 'tcpdump' && !error.probeCleanup
          if (preflight) progress?.send('cleanup', '未上传临时工具', undefined, undefined, 'not-started')
          if (abort.signal.aborted) progress?.finish('cancelled', operation + '已取消')
          else progress?.finish('error', operation + (error.statusCode === 504 ? '超时' : '未完成'))
          return json(res, known ? error.statusCode : 502, { status: 'error', error: message + (preflight ? ' 未上传工具' : ''), ...receipt() })
        } finally {
          res.removeListener?.('close', cancel)
        }
      }
      if (input?.action === 'test') return json(res, 200, { status: 'ok', result: await ssh.test(input.endpoint) })
      const lock = input?.id ? liveVerification?.getEnvironmentLock?.(String(input.id).trim()) : null
      if (lock) return json(res, 409, { status: 'error', error: `该环境正被${lock.activity || `真机核验任务「${lock.verify_id}」`}占用，请等待完成或停止后再修改` })
      return json(res, 200, { status: 'ok', environment: await store.save(input) })
    }
    if (req.method === 'DELETE') {
      const url = new URL(req.url ?? ENVIRONMENT_API_PATH, 'http://localhost')
      const id = url.searchParams.get('id')
      if (!id) return json(res, 400, { status: 'error', error: 'id-is-required' })
      const lock = liveVerification?.getEnvironmentLock?.(id)
      if (lock) return json(res, 409, { status: 'error', error: `该环境正被${lock.activity || `真机核验任务「${lock.verify_id}」`}占用，请等待完成或停止后再删除` })
      return json(res, 200, { status: 'ok', removed: await store.remove(id) })
    }
    return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  } catch (error) {
    return json(res, error.statusCode ?? 400, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

async function readFrozenToolReferenceFiles(dataRoot, runId) {
  if (!dataRoot || !runId || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId)) return []
  try {
    const sourceRoot = path.resolve(dataRoot, 'runs', runId, 'inputs', 'source')
    const manifestPath = path.join(dataRoot, 'runs', runId, 'inputs', 'source-manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const contextFiles = Array.isArray(manifest?.scope_expansion?.context_files) ? manifest.scope_expansion.context_files : []
    const files = []
    const seen = new Set()
    for (const item of contextFiles) {
      if (item?.reason !== 'test_tool_reference') continue
      const repoId = typeof item?.repo_id === 'string' ? item.repo_id.trim() : ''
      const rel = typeof item?.path === 'string' ? item.path.trim().replaceAll('\\', '/') : ''
      if (!repoId || !rel || /[\\/:\x00-\x1f]/.test(repoId) || repoId === '.' || repoId === '..') continue
      const resolved = path.resolve(sourceRoot, repoId, rel)
      const relative = path.relative(path.join(sourceRoot, repoId), resolved)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
      const dedupeKey = `${repoId}\0${rel}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      files.push({
        repo_id: repoId,
        source_run_id: runId,
        relative_path: rel,
        frozen_path: resolved,
      })
    }
    return files
  } catch {
    return []
  }
}

function compactAnalysisRisks(risks = [], limit = 16) {
  const seen = new Set()
  const out = []
  for (const r of risks) {
    const id = r?.risk_id || r?.projection_id || ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const body = r?.source_record?.body && typeof r.source_record.body === 'object' ? r.source_record.body : {}
    out.push({
      risk_id: id,
      ...(r.display_id ? { display_id: r.display_id } : {}),
      title: r.title || id,
      ...(r.severity ? { severity: r.severity } : {}),
      ...(r.trigger || body.trigger ? { trigger: r.trigger || body.trigger } : {}),
      ...(r.system_result || body.system_result ? { system_result: r.system_result || body.system_result } : {}),
      ...(r.external_observation || body.external_observation ? { external_observation: r.external_observation || body.external_observation } : {}),
      ...(r.exclusion_condition || body.exclusion_condition ? { exclusion_condition: r.exclusion_condition || body.exclusion_condition } : {}),
      ...(Array.isArray(r.source_evidence) && r.source_evidence.length ? { source_evidence: r.source_evidence.slice(0, 10) } : {}),
    })
    if (out.length >= limit) break
  }
  return out
}

function hydrateTargetFromItem(item, { sourceFiTaskId = null, sourceRunId = null } = {}) {
  const body = item?.source_record?.body && typeof item.source_record.body === 'object' ? item.source_record.body : {}
  const targetKey = String(item?.target_key || item?.case_key || item?.risk_id || item?.projection_id || item?.test_case_id || item?.key || '').trim()
  const kind = item?.kind === 'risk' || Boolean(item?.risk_id && !item?.case_key && !item?.test_case_id) ? 'risk' : 'case'
  const readiness = item?.execution_readiness ?? body.execution_readiness ?? item?.readiness ?? body.readiness
  const expectedResults = item?.expected_results || body.expected_results || item?.expected_result || body.expected_result || item?.expected || body.expected || undefined
  const toolNotes = (Array.isArray(item?.linked_notes) ? item.linked_notes : []).map(note => {
    const detail = note?.source_record?.body ?? note
    return {
      unit_id: note?.unit_id, record_id: note?.source_record?.record_id ?? note?.projection_id,
      title: detail?.title ?? note?.title,
      content: typeof detail === 'string' ? detail : detail?.content ?? note?.content,
      source_evidence: detail?.source_evidence ?? note?.source_evidence,
    }
  }).filter(note => note.content)
  return {
    target_key: targetKey,
    case_key: String(item?.case_key || targetKey).trim(),
    ...(item?.display_id ? { display_id: String(item.display_id).trim() } : {}),
    title: String(item?.title || targetKey).trim(),
    kind,
    severity: item?.severity || '',
    trigger: item?.trigger || body?.trigger || '',
    interleaving_or_path: Array.isArray(item?.interleaving_or_path) ? item.interleaving_or_path : (Array.isArray(body?.interleaving_or_path) ? body.interleaving_or_path : undefined),
    system_result: item?.system_result || body?.system_result || '',
    runtime_uncertainty: item?.runtime_uncertainty || body?.runtime_uncertainty || '',
    external_observation: item?.external_observation || body?.external_observation || '',
    exclusion_condition: item?.exclusion_condition || body?.exclusion_condition || '',
    entry: item?.entry || body?.entry || '',
    ...(readiness ? { execution_readiness: readiness } : {}),
    ...Object.fromEntries(['unit_id', 'verification_goal', 'readiness_reason', 'coverage_refs', 'linked_risk_ids',
      'variants', 'constraints', 'domain', 'test_level', 'instrumentation', 'missing_execution_conditions'].flatMap(field => {
      const value = item?.[field] ?? body[field]
      return value == null ? [] : [[field, value]]
    })),
    ...(toolNotes.length ? { tool_notes: toolNotes } : Array.isArray(item?.tool_notes) ? { tool_notes: item.tool_notes } : {}),
    preconditions: item?.preconditions || body?.preconditions || undefined,
    steps: item?.step_pairs?.length ? item.step_pairs : (item?.steps?.length ? item.steps : body.step_pairs || body.steps),
    ...(expectedResults ? { expected_results: expectedResults } : {}),
    observability: item?.observability || item?.external_observations || body.observability || body.external_observations || undefined,
    cleanup: item?.cleanup || body?.cleanup || undefined,
    source_evidence: Array.isArray(item?.source_evidence) ? item.source_evidence : body.source_evidence,
    ...(sourceFiTaskId ? { source_fi_task_id: sourceFiTaskId } : {}),
    ...(sourceRunId ? { source_run_id: sourceRunId } : {}),
  }
}

function caseRequestError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

// Never substitute a display alias or a same-named risk for the selected source case.
async function resolveCaseTargets(dataRoot, input, readRun) {
  const runId = String(input.run_id || '').trim()
  const keys = [...new Set((Array.isArray(input.target_keys) ? input.target_keys : [input.target_key])
    .map(key => String(key || '').trim()))]
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId) || !keys.length || keys.some(key => !key)) {
    throw caseRequestError('缺少有效的来源 Run 或用例标识')
  }
  const run = await readRun(dataRoot, runId, { includeDetails: true })
  if (run?.run_id && run.run_id !== runId) throw caseRequestError('来源分析任务不匹配', 409)
  const cases = run?.details?.test_cases || []
  const targets = keys.map(key => {
    const matches = cases.filter(item => caseIdentity(item) === key)
    if (matches.length !== 1) throw caseRequestError(`用例「${key}」不存在或标识重复，请重新加载原始用例`, 409)
    const item = matches[0]
    const hash = caseContentHash(item)
    const expected = input.expected_content_hashes?.[key] ?? (keys.length === 1 ? input.expected_content_hash : undefined)
    if (expected && hash !== expected) throw caseRequestError('用例内容已变化，重新加载后再核验', 409)
    const target = hydrateTargetFromItem({ ...item, kind: 'case', case_key: key, target_key: key }, { sourceRunId: runId })
    target.case_hash = hash
    if (input.variant_index != null) {
      const index = Number(input.variant_index)
      if (keys.length !== 1 || input.variant_index === '' || !Number.isInteger(index) || !target.variants?.[index]) {
        throw caseRequestError('所选变体不在当前用例中', 409)
      }
      target.variant_index = index
      target.variants = [target.variants[index]]
    }
    return target
  })
  const riskIds = new Set(targets.flatMap(t => t.linked_risk_ids || []))
  const risks = compactAnalysisRisks((run?.details?.risks || []).filter(r => riskIds.has(r.risk_id)))
  const references = (run?.input_materials || []).flatMap(asset =>
    (asset.structured_items || []).filter(row => row.item_type === 'reference'))
  return { runId, targets, risks, references }
}

function agentProviders(runtime) {
  const service = acpService(runtime)
  // Share only known status codes with workbench views, never a command,
  // full path, parser diagnostic or arbitrary text from the saved settings.
  return acpProviderOptions().map(({ id, label, available, resolution_status }) => ({
    id, label, available, registered: Boolean(service?.getProvider?.(id)),
    ...(!available && ['invalid_settings', 'invalid_provider', 'not_found'].includes(resolution_status)
      ? { resolution_status } : {}),
  }))
}

// Strip attachments at serialization, including nested drafts and proposals.
// Keep body, digests and quality summaries intact without mutating cached records.
function knowledgePreviewField(key, value) {
  return key === 'operation' || key === 'privateInputs' ? undefined : value
}

export function teamKnowledgeHandler(runtime, hub = knowledgeHubFromEnv()) {
  const workers = new Set()
  const handle = async (req, res) => {
    const preview = body => json(res, 200, body, knowledgePreviewField)
    if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: '需要同源请求' })
    if (!hub) return json(res, 503, { status: 'error', error: '当前宿主未启用团队知识库' })
    try {
      if (req.method === 'GET') {
        if (new URL(req.url ?? '/', 'http://localhost').searchParams.get('directory') === '1') {
          return preview({ status: 'ok', ...await hub.directory() })
        }
        const query = new URL(req.url ?? '/', 'http://localhost').searchParams
        const data = await hub.overview(query.get('cached') !== '1', {cursor:query.get('cursor')||'',poll:query.get('poll')==='1',compact:query.get('compact')==='1'})
        return preview({ status: 'ok', ...data, providers: agentProviders(runtime).filter(p => p.available && p.registered) })
      }
      if (req.method !== 'POST' || !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
        return json(res, 400, { status: 'error', error: '需要 JSON 请求' })
      }
      const input = await requestJson(req)
      updateAdmission(runtime)?.assertOpen()
      if (!['learn','precision','rehearse'].includes(input.action)) {
        const data = await hub.act(input)
        // Only the explicit export has passed the host's current publication checks.
        if (input.action === 'export-operation') return json(res, 200, { status: 'ok', data })
        return preview({ status: 'ok', data })
      }
      if (workers.size) throw new Error('上一项学习或隔离复演尚未完成')
      const controller = new AbortController()
      workers.add(controller)
      const abort = () => controller.abort(new Error(input.action === 'rehearse' ? '隔离复演已取消' : '学习已取消'))
      res.once('close', abort)
      try {
        if (input.action === 'rehearse') {
          return preview({ status: 'ok', data: await hub.act(input, controller.signal) })
        }
        if (input.action === 'precision') {
          return preview({ status: 'ok', data: await hub.precision(input, controller.signal) })
        }
        await requireAgentModel(runtime, { providerId: input.provider_id, model: input.agent_model,
          catalogId: input.catalog_id, requireReceipt: true, cwd: workspaceRoot(input.cwd) })
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)])
        const data = await hub.learn(input, createLiveSkillLearner(runtime), signal)
        return preview({ status: 'ok', data })
      } finally {
        res.removeListener('close', abort)
        workers.delete(controller)
      }
    } catch (error) {
      // JSON parser diagnostics can quote a fragment of the uploaded material.
      const failure = error instanceof SyntaxError ? '知识库请求或资料格式无效' : error.message
      return json(res, 400, { status: 'error', error: error.code && !/^CODEHUB_|^GIT_MISSING$/.test(error.code)
        ? '知识库操作失败 ' + error.code : failure,
        ...(error.retrySelection === true ? { retrySelection: true } : {}) })
    }
  }
  return { handle, busy: () => workers.size > 0 || !!hub?.configuring || !!hub?.codehub?.busy,
    stop: () => { for (const controller of workers) controller.abort() } }
}

// A newly created nested workspace may not have runs yet. Never borrow the
// parent's records while waiting for the workbench to resolve its data root.
function verificationDataRoot({ cwd, dataRoot }) {
  if (dataRoot === undefined && cwd) {
    let root
    try { root = workspaceRoot(cwd) } catch { /* standalone, markerless data directory */ }
    if (root) dataRoot = dataRootFor(root)
  }
  return discoverPangeaDataRoot({ cwd, dataRoot })
}

export async function liveVerificationRouteHandler(req, res, service, faultInjection, runtime, { resolveRoot = verificationDataRoot, readRun = summarizeRun, readRuns = listRuns, readSnapshot = null } = {}) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    if (req.method === 'GET') {
      const url = new URL(req.url ?? LIVE_VERIFICATION_API_PATH, 'http://localhost')
      const cwd = url.searchParams.get('cwd') ?? undefined
      const dataRootParam = url.searchParams.get('data_root') ?? undefined
      const dataRoot = await resolveRoot({ cwd, dataRoot: dataRootParam })
      const view = url.searchParams.get('view')
      const verifyId = url.searchParams.get('verify_id')
      if (view === 'output') return json(res, 200, await readVerificationOutput(dataRoot, url.searchParams, service))
      if (view === 'case-report') {
        if (!verifyId) return json(res, 400, { status: 'error', error: '缺少核验任务' })
        return json(res, 200, { status: 'ok', report: await service.getCaseReport(dataRoot, verifyId) })
      }
      if (view === 'receipts') {
        if (!verifyId) return json(res, 400, { status: 'error', error: '缺少 verify_id' })
        const { task, transcript } = await service.get(dataRoot, verifyId)
        return json(res, 200, { status: 'ok', id: task.id, run_id: task.run_id, receipts: verificationReceipts(task, transcript),
          ...(url.searchParams.get('scene') === '1' && { scene: verificationArchiveScene(task, transcript) }) })
      }
      if (view === 'case_status' || url.searchParams.get('action') === 'case_status') {
        const { runId, targets: [target] } = await resolveCaseTargets(dataRoot, Object.fromEntries(url.searchParams), readRun)
        const history = (await service.list(dataRoot)).filter(task => task.mode === 'case' && task.run_id === runId
          && task.targets?.some(t => t.target_key === target.target_key && t.case_hash === target.case_hash
            && (t.variant_index ?? null) === (target.variant_index ?? null)))
        const current = history.find(t => ['preflight', 'running'].includes(t.status)) ?? history[0]
        const detail = current ? await service.get(dataRoot, current.id) : { task: null, transcript: [] }
        const attempts = history.map(({ id, mode, run_id, created_at, environment, targets }) => ({
          id, mode, run_id, created_at, environment,
          targets: targets.map(({ target_key, case_hash, variant_index }) => ({ target_key, case_hash, variant_index })),
        }))
        return json(res, 200, { status: 'ok', ...detail, case_hash: target.case_hash, history: attempts,
          semantic_mode: !service.caseSemantics ? 'basic' :
            service.readGrants?.some(g => g?.domain === target.domain) ? 'enabled' : 'not_granted',
          ...(service.caseSemantics && service.readGrants?.some(g => g?.domain === target.domain)
            ? { semantic_preparation: true } : {}),
          locks: service.getLocks(), providers: agentProviders(runtime) })
      }
      if (view === 'build-package') {
        const source = await previewPackage(faultInjection, dataRoot, Object.fromEntries(url.searchParams))
        return json(res, 200, { status: 'ok', build_package: source })
      }
      if (view === 'case-scope') {
        const scope = await singleVerificationScope(faultInjection, dataRoot, {
          ...Object.fromEntries(url.searchParams), mode: 'fault_injection', case_keys: url.searchParams.getAll('case_key'),
        })
        const safety = scope.profiles[0].safety || {}
        return json(res, 200, {
          ...(scope.buildPackage && { build_package: scope.buildPackage }),
          status: 'ok', title: scope.target.title, points: scope.points.map(point => point.id),
          setup: safety.setup || [], cleanup: safety.cleanup || [], cleanup_verify: safety.cleanup_verify || [],
        })
      }
      if (view === 'run-candidates') {
        const runId = url.searchParams.get('run_id')
        if (!runId) {
          const rawRuns = readSnapshot
            ? (await readSnapshot({ cwd, dataRoot, limit: 30 }).catch(() => ({ runs: [] })))?.runs
            : await readRuns(dataRoot, { limit: 30 }).catch(() => [])
          const runs = (Array.isArray(rawRuns) ? rawRuns : []).map(r => ({
            run_id: r.run_id,
            title: r.target || r.repository || r.run_id,
            repository: r.repository || '',
            scenario: r.scenario || '',
            status: r.lifecycle_status || r.status || '',
            risk_count: r.counts?.risks ?? 0,
            case_count: r.counts?.test_cases ?? 0,
          }))
          return json(res, 200, { status: 'ok', runs })
        }
        const run = await readRun(dataRoot, runId, { includeDetails: true })
        const rawRisks = Array.isArray(run?.details?.risks) ? run.details.risks : []
        const risks = rawRisks.map(r => ({
          target_key: r.risk_id || r.projection_id || r.display_id || '',
          ...(r.display_id ? { display_id: r.display_id } : {}),
          title: r.title || r.risk_id || '',
          kind: 'risk',
          severity: r.severity || '',
          verification_status: r.verification_status || r.source_record?.body?.verification_status || '',
          trigger: r.trigger || r.reproduction || '',
          external_observation: r.external_observation || r.observation || '',
          exclusion_condition: r.exclusion_condition || r.source_record?.body?.exclusion_condition || '',
        })).filter(r => r.target_key).sort((a, b) => (b.verification_status === 'needs_runtime_verification' ? 1 : 0) - (a.verification_status === 'needs_runtime_verification' ? 1 : 0))
        const rawCases = Array.isArray(run?.details?.test_cases) ? run.details.test_cases : []
        const testCases = rawCases.map(c => ({
          target_key: c.projection_id || c.test_case_id || c.case_id || '',
          ...(c.display_id ? { display_id: c.display_id } : {}),
          title: c.title || c.test_case_id || '',
          kind: 'case',
          execution_readiness: c.execution_readiness || '',
        })).filter(c => c.target_key)
        return json(res, 200, { status: 'ok', run_id: runId, risks, test_cases: testCases })
      }
      if (verifyId) {
        const detail = await service.get(dataRoot, verifyId, { recent: view === 'activity' })
        if (view === 'case-plan') {
          const { id, run_id, status, mode, work_targets, progress, work_plan, case_results, study_summary, diagnostic } = detail.task
          if (mode !== 'case' || id !== verifyId) return json(res, 404, { status: 'error', error: '无对应的用例计划' })
          return json(res, 200, { status: 'ok', task: { id, run_id, status, mode, work_targets, progress, work_plan,
            case_results, study_summary, diagnostic }, receipts: verificationReceipts(detail.task, detail.transcript) })
        }
        // Poll receipt metadata only. Output is read by ID when its row is
        // visible. The final snapshot remains compatible with older receipts.
        if (view === 'case-live' && detail.task.mode === 'case' && ['preflight', 'running'].includes(detail.task.status)) {
          const transcript = detail.transcript.map(({ command_id, session_id, seq, at, phase, target, kind,
            case_key, step, exit_code, status_code, timed_out, blocked, success, error }) => ({
            command_id, session_id, seq, at, phase, target, kind, case_key, step, exit_code,
            status_code, timed_out, blocked, success, error: Boolean(error), metadata_only: true,
          }))
          return json(res, 200, { status: 'ok', task: detail.task, transcript })
        }
        if (view === 'activity') return json(res, 200, {
          status: 'ok', activity: activitySnapshot('live', detail.task, detail.transcript),
        })
        return json(res, 200, { status: 'ok', ...detail, locks: service.getLocks() })
      }
      if (view === 'summary') {
        const tasks = await service.listSummaries(dataRoot)
        return json(res, 200, { status: 'ok', tasks, locks: service.getLocks(), providers: agentProviders(runtime) })
      }
      // Keep the combined response for existing clients. The expert panel can
      // initialize independently without blocking the task or environment list.
      const tasks = view === 'expert' ? undefined : await service.list(dataRoot)
      const verifySettings = await readVerifySettings(dataRoot)
      const [verifyEngine, trainerSessions] = await Promise.all([
        getPangeaVerifyBridgeStatus({ dataRoot, packDir: verifySettings.knowledge_pack_dir }),
        readTrainerSessions(dataRoot),
      ])
      return json(res, 200, {
        status: 'ok',
        ...(tasks ? { tasks, locks: service.getLocks(), providers: agentProviders(runtime) } : {}),
        verify_settings: verifySettings,
        verify_engine: verifyEngine,
        trainer_sessions: trainerSessions,
      })
    }
    if (req.method === 'POST') {
      try { updateAdmission(runtime)?.assertOpen() } catch (error) { return json(res, 409, { status: 'error', error: error.message }) }
      const receivedAt = Date.now()
      const input = await requestJson(req)
      const dataRoot = await resolveRoot({ cwd: input.cwd, dataRoot: input.data_root })
      const action = input.action
      if (action === 'check-burn' || action === 'register-deployment') {
        const receipt = await service.burnPackage(dataRoot, faultInjection, input)
        return json(res, 200, { status: 'ok', ...receipt })
      }
      if (action === 'prepare_case') {
        if (!service.caseSemantics || typeof input.expected_content_hash !== 'string' ||
            !input.expected_content_hash.trim() || input.expected_content_hashes != null || input.target_keys != null) {
          throw caseRequestError('需要已启用的语义解析器和单条原始用例版本')
        }
        const {runId, targets} = await resolveCaseTargets(dataRoot, input, readRun)
        if (!service.readGrants?.some(g => g?.domain === targets[0].domain)) {
          throw caseRequestError('该业务域未配置预读', 409)
        }
        const prepared = await service.prepareCases({source: {kind:'analysis', id:runId}, cases:targets},
          { dataRoot, run_id: runId })
        // A preview grants no authority. Only timing and status return to the
        // client. Execution will hydrate the original case and validate again.
        return json(res, 200, {status:'ok', case_hash:targets[0].case_hash,
          semantic:prepared.semantic[0], elapsed_ms: Date.now() - receivedAt})
      }
      if (action === 'start_case') {
        const { runId, targets, risks, references } = await resolveCaseTargets(dataRoot, input, readRun)
        const task = await service.startCases({ source: { kind: 'analysis', id: runId }, cases: targets }, {
          dataRoot, cwd: input.cwd, run_id: runId,
          environment_id: input.environment_id, provider_id: input.provider_id, agent_model: input.agent_model,
          execution_effort: input.execution_effort, learning_model: input.learning_model,
          ...(input.skill_library_id ? { skill_library_id: input.skill_library_id } : {}),
          network_selection: input.network_selection, instructions: input.instructions, task_hints: input.task_hints,
          analysis_context: risks.length ? { risks } : null,
          tool_reference_files: await readFrozenToolReferenceFiles(dataRoot, runId), reference_items: references,
        }, receivedAt)
        return json(res, 202, { status: 'ok', task, locks: service.getLocks() })
      }
      if (action === 'start') {
        if (input.mode === 'case') throw caseRequestError('请从原始用例发起核验')
        const referenceWarnings = []
        let enriched = { ...input, dataRoot }
        let buildPackage = null
        if (Object.hasOwn(input, 'case_keys')) {
          const { target, risks, buildPackage: selected, ...scope } = await singleVerificationScope(faultInjection, dataRoot, input)
          buildPackage = selected
          enriched = {
            ...enriched, ...scope,
            targets: [hydrateTargetFromItem(target, { sourceFiTaskId: input.fault_injection_task_id, sourceRunId: input.run_id })],
            analysis_context: risks.length ? { risks: compactAnalysisRisks(risks) } : null,
          }
        } else if (input.mode !== 'direct_risk' && faultInjection) {
          if (input.fault_injection_task_id && !input.run_id) throw caseRequestError('请选择打桩任务所属的分析任务')
          if (input.fault_injection_build_id && !input.fault_injection_task_id) {
            const build = await faultInjection.readBuild(dataRoot, input.fault_injection_build_id)
            const items = Array.isArray(build?.items) ? build.items : []
            if (!items.length) throw Object.assign(new Error('所选合成出包不包含任何打桩任务'), { statusCode: 400 })
            const receipts = []
            const mergedMarkers = new Set()
            let scoped = false
            const mergedPoints = []
            const mergedProfiles = []
            const mergedReplace = []
            const mergedTargets = []
            const mergedRisks = []
            let firstRunId = input.run_id || ''
            for (const item of items) {
              if (!firstRunId && item.run_id) firstRunId = item.run_id
              const saved = await faultInjection.read(dataRoot, item.run_id, item.task_id)
              const fiTask = verificationSource(saved, input.fault_injection_build_id, item)
              receipts.push(registeredPackage(fiTask, input.fault_injection_build_id))
              if (hasPointRevision(fiTask)) scoped = true
              for (const m of (fiTask.result?.delivery?.marker_strings ?? fiTask.marker_strings ?? [])) mergedMarkers.add(m)
              if (Array.isArray(fiTask.result?.points)) {
                mergedPoints.push(...fiTask.result.points)
                for (const p of fiTask.result.points) {
                  for (const m of (Array.isArray(p?.marker_strings) ? p.marker_strings : [])) mergedMarkers.add(m)
                }
              }
              if (Array.isArray(fiTask.result?.profiles)) mergedProfiles.push(...fiTask.result.profiles)
              if (Array.isArray(fiTask.result?.delivery?.replace_files)) mergedReplace.push(...fiTask.result.delivery.replace_files)
              const taskRisks = Array.isArray(fiTask.analysis_context?.risks) ? fiTask.analysis_context.risks : []
              mergedRisks.push(...taskRisks)
              for (const c of (fiTask.cases || [])) {
                const target = hydrateTargetFromItem(c, { sourceFiTaskId: fiTask.id, sourceRunId: item.run_id || fiTask.run_id })
                // Resolve before flattening: two runs can have the same case key.
                mergedTargets.push({ ...target, point_ids: casePointIds(fiTask.result, target.case_key) })
              }
            }
            buildPackage = combinedPackage(receipts)
            const compactRisks = compactAnalysisRisks(mergedRisks)
            // A draft from before a withdrawal may still contain old steps.
            // Once any task changed, take the entire package scope from disk.
            const overrides = scoped ? {} : input
            enriched = {
              ...enriched,
              run_id: firstRunId,
              marker_strings: Array.isArray(overrides.marker_strings) ? [...new Set([...overrides.marker_strings, ...mergedMarkers])] : [...mergedMarkers],
              points: overrides.points?.length ? overrides.points : mergedPoints,
              profiles: overrides.profiles?.length ? overrides.profiles : mergedProfiles,
              replace_files: overrides.replace_files?.length ? overrides.replace_files : mergedReplace,
              targets: overrides.targets?.length ? overrides.targets : mergedTargets,
              analysis_context: compactRisks.length ? { risks: compactRisks } : null,
            }
          } else if (input.run_id && input.fault_injection_task_id) {
            const saved = await faultInjection.read(dataRoot, input.run_id, input.fault_injection_task_id)
            const fiTask = verificationSource(saved, input.fault_injection_build_id)
            const overrides = hasPointRevision(fiTask) ? {} : input
            if (input.fault_injection_build_id && !fiTask.pushed_builds?.some(build => build.build_id === input.fault_injection_build_id)) {
              throw Object.assign(new Error('指定构建未推送或未包含所选打桩任务，请重新选择构建'), { statusCode: 400 })
            }
            const points = Array.isArray(fiTask.result?.points) ? fiTask.result.points : []
            const markerSet = new Set(fiTask.result?.delivery?.marker_strings ?? fiTask.marker_strings ?? [])
            for (const p of points) {
              for (const m of (Array.isArray(p?.marker_strings) ? p.marker_strings : [])) markerSet.add(m)
            }
            let taskRisks = Array.isArray(fiTask.analysis_context?.risks) ? fiTask.analysis_context.risks : []
            let rawCases = Array.isArray(fiTask.cases) && fiTask.cases.length
              ? fiTask.cases
              : (Array.isArray(fiTask.case_keys) ? fiTask.case_keys.map(k => ({ key: k, kind: 'case' })) : [])
            if (!taskRisks.length && input.run_id) {
              try {
                const run = await readRun(dataRoot, input.run_id, { includeDetails: true })
                const runRisks = Array.isArray(run?.details?.risks) ? run.details.risks : []
                const runCases = Array.isArray(run?.details?.test_cases) ? run.details.test_cases : []
                taskRisks = runRisks
                rawCases = rawCases.map(c => {
                  const k = c.key || c.target_key || c.id || ''
                  const r = runRisks.find(item => [item.risk_id, item.projection_id, item.display_id].includes(k))
                  if (r) return { ...r, ...c, key: k, kind: 'risk' }
                  const tc = runCases.find(item => [item.projection_id, item.test_case_id, item.case_id].includes(k))
                  if (tc) return { ...tc, ...c, key: k, kind: 'case' }
                  return c
                })
              } catch (readError) {
                referenceWarnings.push(`未能读取关联分析 Run（${input.run_id}）补充上下文：${readError instanceof Error ? readError.message : String(readError)}`)
              }
            }
            if (fiTask.build_unavailable && !input.fault_injection_build_id) {
              throw caseRequestError('当前构建记录不完整，请明确选择已推送的历史构建。')
            }
            buildPackage = registeredPackage(fiTask, input.fault_injection_build_id || fiTask.latest_pushed_build?.build_id)
            const compactRisks = compactAnalysisRisks(taskRisks)
            enriched = {
              ...enriched,
              fault_injection_build_id: input.fault_injection_build_id || fiTask.latest_pushed_build?.build_id || '',
              marker_strings: overrides.marker_strings?.length ? overrides.marker_strings : [...markerSet],
              points: overrides.points?.length ? overrides.points : points,
              profiles: overrides.profiles?.length ? overrides.profiles : (fiTask.result?.profiles ?? []),
              replace_files: overrides.replace_files?.length ? overrides.replace_files : (fiTask.result?.delivery?.replace_files ?? []),
              targets: overrides.targets?.length ? overrides.targets : rawCases.map(c => hydrateTargetFromItem(c, { sourceFiTaskId: fiTask.id, sourceRunId: input.run_id })),
              analysis_context: overrides.analysis_context ?? fiTask.analysis_context ?? (compactRisks.length ? { risks: compactRisks } : null),
            }
          }
        } else if (input.mode === 'direct_risk' && input.run_id && Array.isArray(input.targets) && input.targets.length) {
          let run = null
          try {
            run = await readRun(dataRoot, input.run_id, { includeDetails: true })
          } catch (readError) {
            referenceWarnings.push(`未能读取关联分析 Run（${input.run_id}），本次核验仅携带目标编号：${readError instanceof Error ? readError.message : String(readError)}`)
          }
          if (run) {
            const risks = Array.isArray(run?.details?.risks) ? run.details.risks : []
            const cases = Array.isArray(run?.details?.test_cases) ? run.details.test_cases : []
            const linkedRiskIds = new Set()
            enriched.targets = input.targets.map(t => {
              const key = String(t.target_key || '').trim()
              const exactRisk = risks.find(r => r.risk_id === key || r.projection_id === key)
              if (exactRisk) {
                linkedRiskIds.add(exactRisk.risk_id)
                return hydrateTargetFromItem({ ...exactRisk, kind: 'risk', target_key: exactRisk.risk_id || key }, { sourceRunId: input.run_id })
              }
              const exactCase = cases.find(c => c.projection_id === key || c.test_case_id === key || c.case_id === key)
              if (exactCase) {
                for (const rid of (exactCase.linked_risk_ids || exactCase.risk_refs || [])) linkedRiskIds.add(rid)
                return hydrateTargetFromItem({ ...exactCase, kind: 'case', target_key: exactCase.projection_id || exactCase.test_case_id || key }, { sourceRunId: input.run_id })
              }
              const byDisplayRisk = risks.filter(r => r.display_id === key)
              const byDisplayCase = cases.filter(c => c.display_id === key)
              const totalDisplay = byDisplayRisk.length + byDisplayCase.length
              if (totalDisplay > 1) {
                throw Object.assign(new Error(`编号「${key}」在多个分析单元中重复，请从候选列表勾选具体目标`), { statusCode: 400 })
              }
              if (byDisplayRisk.length === 1) {
                const foundRisk = byDisplayRisk[0]
                linkedRiskIds.add(foundRisk.risk_id)
                return hydrateTargetFromItem({ ...foundRisk, kind: 'risk', target_key: foundRisk.risk_id || key, display_id: key }, { sourceRunId: input.run_id })
              }
              if (byDisplayCase.length === 1) {
                const foundCase = byDisplayCase[0]
                for (const rid of (foundCase.linked_risk_ids || foundCase.risk_refs || [])) linkedRiskIds.add(rid)
                return hydrateTargetFromItem({ ...foundCase, kind: 'case', target_key: foundCase.projection_id || foundCase.test_case_id || key, display_id: key }, { sourceRunId: input.run_id })
              }
              return t
            })
            const relevantRisks = compactAnalysisRisks(risks.filter(r => linkedRiskIds.has(r.risk_id)))
            if (relevantRisks.length) enriched.analysis_context = { risks: relevantRisks }
          }
        }
        enriched.reference_warnings = referenceWarnings
        enriched.tool_reference_files = enriched.run_id ? await readFrozenToolReferenceFiles(dataRoot, enriched.run_id) : []
        const task = await service.start(enriched, { buildPackage })
        return json(res, 202, { status: 'ok', task, locks: service.getLocks() })
      }
      if (action === 'cancel') {
        const task = await service.cancel({ dataRoot, verifyId: input.verify_id })
        return json(res, 200, { status: 'ok', task, locks: service.getLocks() })
      }
      if (action === 'retry-sync') {
        const task = await service.retrySync({
          dataRoot, verifyId: input.verify_id, syncRevision: input.sync_revision, faultInjectionService: faultInjection,
        })
        return json(res, 200, { status: 'ok', task, locks: service.getLocks() })
      }
      if (action === 'confirm') {
        const task = await service.confirm({
          dataRoot,
          verifyId: input.verify_id,
          verdicts: input.verdicts,
          sync_to_fault_injection: input.sync_to_fault_injection === true,
          faultInjectionService: faultInjection,
        })
        return json(res, 200, { status: 'ok', task, locks: service.getLocks() })
      }
      if (action === 'save-settings') {
        const patch = {}
        if (Object.hasOwn(input, 'knowledge_pack_dir')) patch.knowledge_pack_dir = input.knowledge_pack_dir
        if (Object.hasOwn(input, 'official_knowledge_pack_dir')) patch.official_knowledge_pack_dir = input.official_knowledge_pack_dir
        if (Object.hasOwn(input, 'official_git_url')) patch.official_git_url = input.official_git_url
        if (Object.hasOwn(input, 'official_git_branch')) patch.official_git_branch = input.official_git_branch
        const verifySettings = await saveVerifySettings(dataRoot, patch)
        const verifyEngine = await getPangeaVerifyBridgeStatus({ dataRoot, packDir: verifySettings.knowledge_pack_dir })
        return json(res, 200, { status: 'ok', verify_settings: verifySettings, verify_engine: verifyEngine })
      }
      if (action === 'sync-official-pack') {
        const syncResult = await syncOfficialKnowledgePack(dataRoot, {
          gitUrl: input.official_git_url,
          branch: input.official_git_branch,
          officialDir: input.official_knowledge_pack_dir,
        })
        const verifySettings = await readVerifySettings(dataRoot)
        const verifyEngine = await getPangeaVerifyBridgeStatus({ dataRoot, packDir: verifySettings.knowledge_pack_dir })
        return json(res, 200, {
          status: 'ok',
          sync: syncResult,
          verify_settings: verifySettings,
          verify_engine: verifyEngine,
        })
      }
      if (action === 'resolve-conflict') {
        const resolution = await resolveVerifyLayerConflict({
          dataRoot,
          cardId: input.card_id,
          choice: input.choice,
        })
        const verifySettings = await readVerifySettings(dataRoot)
        const verifyEngine = await getPangeaVerifyBridgeStatus({ dataRoot, packDir: verifySettings.knowledge_pack_dir })
        return json(res, 200, { status: 'ok', resolution, verify_engine: verifyEngine })
      }
      if (action === 'export-local-bundle') {
        const bundle = await exportVerifyLocalBundle({ dataRoot })
        return json(res, 200, { status: 'ok', bundle })
      }
      if (action === 'extract-card' || action === 'preview-card') {
        const verifyId = String(input.verify_id || '').trim()
        if (!verifyId) throw Object.assign(new Error('缺少 verify_id'), { statusCode: 400 })
        const detail = await service.get(dataRoot, verifyId)
        const env = detail.task?.environment?.id
          ? await service.environments?.get?.(detail.task.environment.id).catch(() => null)
          : null
        const extracted = await extractCardFromLiveVerification({
          dataRoot,
          record: detail.task,
          transcriptEntries: detail.transcript,
          transcriptPath: service.getTranscriptPath(dataRoot, verifyId),
          environment: env,
          targetKey: input.target_key,
          previewOnly: action === 'preview-card',
          previewRevision: input.preview_revision,
          promote: input.promote === true,
        })
        if (action === 'preview-card') return json(res, 200, { status: 'ok', extracted })
        const verifySettings = await readVerifySettings(dataRoot)
        const verifyEngine = await getPangeaVerifyBridgeStatus({ dataRoot, packDir: verifySettings.knowledge_pack_dir })
        return json(res, 200, { status: 'ok', extracted, verify_engine: verifyEngine })
      }
      if (action === 'open-trainer' || action === 'trainer-handoff') {
        const verifySettings = await readVerifySettings(dataRoot)
        const packDir = String(input.knowledge_pack_dir || verifySettings.knowledge_pack_dir || '').trim()
        const status = await getPangeaVerifyBridgeStatus({ dataRoot, packDir })
        if (!status.available) {
          return json(res, 503, { status: 'error', error: '当前环境尚未就绪 pangea-verify 引擎，无法开启专家驯化会话' })
        }
        const storePath = verifyTopologyStorePath(dataRoot)
        const synced = await syncEnvironmentsToTopologyStore(service.environments, storePath)
        const envs = (await service.environments?.list?.()) || []
        let handoffSummary = String(input.handoff_summary || '').trim()
        if (action === 'trainer-handoff' && !handoffSummary) {
          const lines = [
            `正式能力卡 ${status.verified_card_count ?? 0} 张（官方 ${status.official_card_count ?? 0} / 本地 ${status.local_card_count ?? 0}），待实测草稿 ${status.draft_count ?? 0} 张，失配反馈 ${status.mismatch_count ?? 0} 条。`,
          ]
          if (status.conflicts?.length) {
            lines.push(`双层冲突待裁决：${status.conflicts.map(c => c.card_id).join('、')}`)
          }
          if (input.last_goal) lines.push(`上一会话最后目标：${String(input.last_goal).trim()}`)
          handoffSummary = lines.join('\n')
        }
        const bootstrapPrompt = buildTrainerBootstrapPrompt({
          cliPath: status.cli_path,
          skillPath: status.skill_path,
          packDir: status.pack_dir,
          officialPackDir: status.official_pack_dir,
          storePath: synced.store_path,
          dataRoot,
          environments: envs,
          handoffSummary,
        })
        const api = dshControllers(runtime)
        if (!api) {
          return json(res, 503, { status: 'error', error: 'DSH 会话服务未就绪，无法拉起驯化对话窗口' })
        }
        const sessionCwd = typeof input.cwd === 'string' && input.cwd.trim()
          ? path.resolve(input.cwd.trim())
          : path.dirname(path.resolve(dataRoot))
        const title = String(input.title || '').trim()
          || (action === 'trainer-handoff' ? `真机知识专家 · 续接 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}` : `真机知识专家 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`)
        const sessionId = await createDshSession(api, sessionCwd, title)
        if (typeof api.sessions?.prompt === 'function') {
          await api.sessions.prompt({
            payload: {
              sessionId,
              mode: 'queue',
              content: [{ type: 'text', text: bootstrapPrompt }],
            },
          })
        }
        const trainerSessions = await recordTrainerSession(dataRoot, {
          session_id: sessionId,
          title,
          created_at: new Date().toISOString(),
          pack_dir: status.pack_dir,
          official_pack_dir: status.official_pack_dir || '',
          ...(action === 'trainer-handoff' && input.from_session_id ? { handoff_from: String(input.from_session_id) } : {}),
        })
        return json(res, 200, {
          status: 'ok',
          session_id: sessionId,
          title,
          trainer_sessions: trainerSessions,
          synced_environments: synced.synced,
          pack_dir: status.pack_dir,
          store_path: synced.store_path,
          bootstrap_prompt: bootstrapPrompt,
        })
      }
      if (action === 'trainer-history') {
        const sessionId = String(input.session_id || '').trim()
        if (!sessionId) throw Object.assign(new Error('缺少 session_id'), { statusCode: 400 })
        const api = dshControllers(runtime)
        if (!api?.sessions?.history) {
          return json(res, 503, { status: 'error', error: 'DSH 会话服务未就绪' })
        }
        const history = apiValue(await api.sessions.history(rpc({ sessionId, maxMessages: 120 })))
        const parsed = summarizeTrainerHistory(history)
        return json(res, 200, { status: 'ok', session_id: sessionId, ...parsed })
      }
      if (action === 'trainer-prompt') {
        const sessionId = String(input.session_id || '').trim()
        const text = String(input.text || '').trim()
        if (!sessionId) throw Object.assign(new Error('缺少 session_id'), { statusCode: 400 })
        if (!text) throw Object.assign(new Error('消息内容不能为空'), { statusCode: 400 })
        const api = dshControllers(runtime)
        if (!api?.sessions?.prompt) {
          return json(res, 503, { status: 'error', error: 'DSH 会话服务未就绪' })
        }
        await api.sessions.prompt({
          payload: {
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text }],
          },
        })
        return json(res, 200, { status: 'ok', session_id: sessionId })
      }
      if (action === 'trainer-cancel') {
        const sessionId = String(input.session_id || '').trim()
        if (!sessionId) throw Object.assign(new Error('缺少 session_id'), { statusCode: 400 })
        const api = dshControllers(runtime)
        if (api?.sessions?.cancel) {
          try { apiValue(await api.sessions.cancel(rpc({ sessionId }))) } catch {}
        }
        return json(res, 200, { status: 'ok', session_id: sessionId })
      }
      return json(res, 400, { status: 'error', error: `unknown live-verification action: ${action}` })
    }
    return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  } catch (error) {
    return json(res, error.statusCode ?? 400, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

function extractMessageText(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(part => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          if (part.type && part.type !== 'text') return ''
          if (typeof part.text === 'string') return part.text
          if (typeof part.content === 'string') return part.content
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text
  return ''
}

function summarizeTrainerHistory(history) {
  const messages = []
  let running = false
  if (Array.isArray(history?.messages) && history.messages.length) {
    for (const msg of history.messages) {
      const role = msg?.role === 'user' ? 'user' : msg?.role === 'assistant' ? 'assistant' : 'system'
      const text = extractMessageText(msg?.content ?? msg?.text)
      if (!text.trim()) continue
      messages.push({ role, text, at: msg?.createdAt || msg?.at || null })
    }
  } else if (Array.isArray(history?.events)) {
    let currentAssistant = ''
    let inTurn = false
    for (const raw of history.events) {
      const ev = raw?.event ?? raw
      const type = ev?.type || ev?.name || ''
      const data = ev?.data ?? ev?.payload ?? {}
      // rc.4 also journals workspace reminders and subagent notices as
      // user/message. Only actual user prompts belong in trainer history.
      if (type === 'user/message' && data?.source?.kind !== 'user') continue
      if (type === 'turn/start' || type === 'prompt' || type === 'user/message') {
        if (currentAssistant.trim()) {
          messages.push({ role: 'assistant', text: currentAssistant.trim(), at: ev?.time ?? ev?.at ?? null })
          currentAssistant = ''
        }
        inTurn = true
        const userText = extractMessageText(data?.content ?? data?.text ?? data?.prompt)
        if (userText.trim()) messages.push({ role: 'user', text: userText.trim(), at: ev?.time ?? ev?.at ?? null })
      } else if (type === 'message/delta' || type === 'text/delta' || type === 'assistant/delta') {
        const delta = extractMessageText(data?.delta ?? data?.text ?? data?.content)
        if (delta) currentAssistant += delta
      } else if (type === 'message/complete' || type === 'assistant/message') {
        const full = extractMessageText(data?.message?.content ?? data?.content ?? data?.text)
        if (full.trim()) {
          messages.push({ role: 'assistant', text: full.trim(), at: ev?.time ?? ev?.at ?? null })
          currentAssistant = ''
        }
      } else if (type === 'turn/end') {
        inTurn = false
        if (currentAssistant.trim()) {
          messages.push({ role: 'assistant', text: currentAssistant.trim(), at: ev?.time ?? ev?.at ?? null })
          currentAssistant = ''
        }
      }
    }
    if (currentAssistant.trim()) {
      messages.push({ role: 'assistant', text: currentAssistant.trim(), at: null })
    }
    running = inTurn
  }

  const charCount = messages.reduce((sum, m) => sum + (m.text?.length || 0), 0)
  const estimatedTokens = Math.round(charCount / 2.8)
  const contextLimit = 128_000
  const contextRatio = Math.min(1, estimatedTokens / contextLimit)
  const turnCount = messages.filter(m => m.role === 'user').length
  const warningLevel = (contextRatio >= 0.8 || turnCount >= 25)
    ? 'critical'
    : (contextRatio >= 0.6 || turnCount >= 15)
      ? 'warn'
      : 'ok'

  return {
    messages,
    running,
    context_metrics: {
      turn_count: turnCount,
      message_count: messages.length,
      char_count: charCount,
      estimated_tokens: estimatedTokens,
      context_limit: contextLimit,
      context_ratio: Number(contextRatio.toFixed(3)),
      warning_level: warningLevel,
    },
  }
}

function requireWorkspaceTask(task, cwd, taskId, { allowDeleted = false } = {}) {
  if (!task) throw new Error(`task not found: ${taskId}`)
  const root = workspaceRoot(cwd)
  const hasHostDataRoot = typeof process.env.PANGEA_DATA_ROOT === 'string' && process.env.PANGEA_DATA_ROOT.trim() !== ''
  const belongs = hasHostDataRoot
    ? taskBelongsToWorkspace(task, root, dataRootFor(root, process.env.PANGEA_DATA_ROOT))
    : taskWorkspaceMatches(task, root)
  if (!belongs) throw new Error(`task does not belong to current workspace${hasHostDataRoot ? ' and data directory' : ''}: ${taskId}`)
  if (!allowDeleted && Number.isFinite(task.deleted_at)) throw new Error('任务已删除')
  return task
}

function sessionFailure(history) {
  const entries = Array.isArray(history?.events) ? history.events : []
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const event = entries[index]?.event ?? entries[index]
    if (event?.type !== 'turn/end' && event?.name !== 'turn/end') continue
    const data = event.data ?? event.payload ?? {}
    if (data?.reason?.kind !== 'error') return null
    const error = data.reason.error ?? data.error
    return {
      code: typeof error?.code === 'string' ? error.code : 'MODEL_REQUEST_FAILED',
      message: typeof error?.message === 'string' ? error.message : '模型请求失败，未创建 PANGEA Run',
    }
  }
  return null
}

function assertRegisteredAcpProvider(runtime, providerId) {
  const option = acpProviderOption(providerId)
  if (!option) throw new Error(`未知的 ACP 执行 Agent：${providerId}`)
  const acp = acpService(runtime)
  if (!acp) throw new Error('外部 Agent 服务不可用，请检查 dsh-pangea-acp 插件')
  if (!acp.getProvider?.(option.id)) throw new Error(`ACP Provider 未注册：${option.id}`)
  return option
}

async function reconcileTaskLaunches(api, tasks, taskItems, launchLogs, runtime, now = Date.now()) {
  const timeoutMs = 5 * 60 * 1000
  for (const task of taskItems) {
    if (!task.provider && task.workflow_version === 'source-first-v1' && task.execution_status === 'stopping') {
      // Explicit stops own write fencing, errors and durable publication. A
      // quiet native session alone must not bypass that transaction on GET.
      if (task.stop_operation || taskOperationState(tasks).stops.has(task.task_id)) continue
      const recovery = await nativeRecovery(runtime, task)
      if (recovery.can_resume) await tasks.markStopped(task.task_id)
      continue
    }
    if (!['preparing', 'running'].includes(task.status)) continue
    if (task.execution_status === 'stopping') continue
    if (task.job_id) continue
    const conversation = [...task.conversations].reverse().find(item => item.kind === 'analysis')
    if (!conversation) continue
    try {
      const history = apiValue(await api.sessions.history(rpc({ sessionId: conversation.session_id, maxMessages: 12 })))
      const failure = sessionFailure(history)
      if (failure) {
        await appendLaunchSafe(launchLogs, task.task_id, {
          stage: 'session_turn_end', status: 'error', session_id: conversation.session_id,
          error_code: failure.code, error: failure.message,
        })
        await tasks.markLaunchFailed(task.task_id, failure.message, failure.code)
        continue
      }
      if (!task.run_id && task.launch_started_at && now - task.launch_started_at >= timeoutMs) {
        try { apiValue(await api.sessions.cancel(rpc({ sessionId: conversation.session_id }))) } catch { /* already stopped */ }
        await appendLaunchSafe(launchLogs, task.task_id, {
          stage: 'launch_timeout', status: 'error', session_id: conversation.session_id,
          error_code: 'LAUNCH_TIMEOUT', error: '启动超时：会话未在 5 分钟内创建 PANGEA Run',
        })
        await tasks.markLaunchFailed(task.task_id, '启动超时：会话未在 5 分钟内创建 PANGEA Run', 'LAUNCH_TIMEOUT')
      }
    } catch (error) {
      if (!task.run_id && task.launch_started_at && now - task.launch_started_at >= timeoutMs) {
        const message = `无法恢复启动会话：${error instanceof Error ? error.message : String(error)}`
        await appendLaunchSafe(launchLogs, task.task_id, {
          stage: 'session_reconcile', status: 'error', session_id: conversation.session_id,
          error_code: 'SESSION_RECONCILE_FAILED', error: message,
        })
        await tasks.markLaunchFailed(task.task_id, message, 'SESSION_RECONCILE_FAILED')
      }
    }
  }
}

function jobOwner(task) {
  if (!task.owner_session_id) throw new Error('原 ACP Job 所有者不可用，停止尚未确认')
  return task.owner_session_id
}

function readJobOutput(jobs, id, owner) {
  const update = jobs?.read?.(id, owner)
  if (!update) return
  return {
    snapshot: update.job ?? update.snapshot,
    text: update.chunks?.map(chunk => chunk.text).join('') ?? update.text ?? '',
  }
}

export async function faultInjectionRouteHandler(req, res, service, runtime, { readRun = summarizeRun, resolveRoot = verificationDataRoot, pipelines } = {}) {
  if (!['GET', 'POST'].includes(req.method)) return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    const url = new URL(req.url ?? FAULT_INJECTION_API_PATH, 'http://localhost')
    const input = req.method === 'POST' ? await requestJson(req) : Object.fromEntries(url.searchParams)
    const dataRoot = await resolveRoot({ cwd: input.cwd, dataRoot: input.data_root })
    if ((req.method === 'GET' && ['pipeline-config', 'pipeline-jobs', 'pipeline-packages'].includes(input.view)) ||
        (req.method === 'POST' && typeof input.action === 'string' && input.action.startsWith('pipeline-'))) {
      if (!pipelines) return json(res, 503, { status: 'error', error: '当前宿主未启用自动构建。' })
      const request = req.method === 'GET' ? { ...input, action: undefined } : { ...input, view: undefined }
      return json(res, 200, { status: 'ok', ...await pipelines.request(dataRoot, request) })
    }
    if (req.method === 'GET' && (input.view === 'all' || input.view === 'overview')) {
      const overview = input.view === 'overview'
      const { tasks, builds } = await service.listWorkspace(dataRoot, { overview })
      return json(res, 200, { status: 'ok', tasks, ...(overview
        ? { unreadable_build_count: builds.filter(item => item.status === 'unreadable').length }
        : { builds }) })
    }
    if (req.method === 'GET' && input.view === 'build-context') {
      return json(res, 200, { status: 'ok', ...await service.buildContext(dataRoot) })
    }
    if (req.method === 'GET' && input.view === 'sync-context') {
      return json(res, 200, { status: 'ok', repositories: await service.syncContext(dataRoot) })
    }
    if (req.method === 'POST' && ['sync-check', 'sync-prepare'].includes(input.action)) {
      updateAdmission(runtime)?.assertOpen()
      if (typeof input.repo_id !== 'string' || !input.repo_id.trim()) return json(res, 400, { status: 'error', error: 'repo_id 无效' })
      const sync = await service.syncRepository(dataRoot, input.repo_id, { prepare: input.action === 'sync-prepare' })
      return json(res, 200, { status: 'ok', sync })
    }
    if (req.method === 'POST' && ['rollback', 'rebase'].includes(input.action)) {
      updateAdmission(runtime)?.assertOpen()
      const valid = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
      const { run_id, task_id, repo_id, confirm_token } = input
      if (confirm_token !== undefined && (typeof confirm_token !== 'string' || !confirm_token.trim())) {
        return json(res, 400, { status: 'error', error: '请重新预检并确认' })
      }
      if (input.action === 'rebase') {
        if (!valid(repo_id)) return json(res, 400, { status: 'error', error: 'repo_id 无效' })
        return json(res, 200, { status: 'ok', rebase: await rebaseInjection(service, dataRoot, { repo_id, confirm_token }) })
      }
      if (!valid(run_id) || !valid(task_id)) return json(res, 400, { status: 'error', error: '打桩任务编号无效' })
      const scoped = input.operation !== undefined || input.point_ids !== undefined
      if (scoped && (!['withdraw', 'restore'].includes(input.operation) || !Array.isArray(input.point_ids) ||
        !input.point_ids.length || new Set(input.point_ids).size !== input.point_ids.length ||
        input.point_ids.some(id => typeof id !== 'string' || !id.trim()))) {
        return json(res, 400, { status: 'error', error: '桩点操作或选择无效' })
      }
      const result = await service.rollback(dataRoot, { run_id, task_id,
        ...(scoped && { operation: input.operation, point_ids: input.point_ids }),
        ...(confirm_token ? { confirm_token, background: true } : {}) })
      if (!confirm_token) return json(res, 200, { status: 'ok', plan: result })
      return json(res, 202, { status: 'ok', progress: rollbackProgress(result, input) })
    }
    if (req.method === 'GET' && ['changes', 'pipeline', 'rollback-status'].includes(input.view)) {
      if (!input.run_id || !input.task_id || (input.view !== 'changes' && !input.build_id)) {
        return json(res, 400, { status: 'error', error: '缺少任务或出包编号' })
      }
      if (input.view === 'rollback-status') {
        const progress = rollbackProgress(await service.readBuild(dataRoot, input.build_id), input)
        return json(res, 200, { status: 'ok', progress })
      }
      const task = await service.read(dataRoot, input.run_id, input.task_id)
      const detail = input.view === 'changes' ? injectionChanges(task) : injectionPipeline(task, await service.readBuild(dataRoot, input.build_id))
      if (detail.skill && pipelines?.root === dataRoot) detail.skill.connected = !!(await pipelines.config()).binding
      return json(res, 200, { status: 'ok', detail })
    }
    if (req.method === 'GET' && input.build_id && !input.run_id) {
      return json(res, 200, { status: 'ok', build: await service.readBuild(dataRoot, input.build_id) })
    }
    if (req.method === 'POST' && ['build', 'build-cancel', 'build-configure'].includes(input.action)) {
      if (input.action === 'build-cancel') {
        return json(res, 200, { status: 'ok', build: await service.cancelBuild(dataRoot, input.build_id) })
      }
      updateAdmission(runtime)?.assertOpen()
      if (input.action === 'build-configure') {
        return json(res, 200, { status: 'ok', ...await service.configureBuildPipeline(dataRoot, input.build_id, input.pipeline_url) })
      }
      const build = await service.build(dataRoot, { ...input, background: input.background !== false })
      return json(res, 200, { status: 'ok', build })
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(input.run_id || '')) throw Object.assign(new Error('run_id 无效'), { statusCode: 400 })
    if (req.method === 'GET' && input.task_id) {
      const task = await service.read(dataRoot, input.run_id, input.task_id,
        input.view === 'activity' ? { activityBuildId: input.build_id } : undefined)
      if (input.view === 'activity') {
        if (input.rollback_id) {
          const build = await service.readBuild(dataRoot, input.rollback_id)
          if (build.rollback?.run_id !== task.run_id || build.rollback?.task_id !== task.id) {
            return json(res, 409, { status: 'error', error: '撤回记录与所选任务不符' })
          }
          task.latest_rollback = { build_id: build.id, status: build.status, activity: build.activity,
            operation: build.rollback.operation, point_ids: build.rollback.point_ids,
            error: build.error, created_at: build.created_at, updated_at: build.updated_at }
        }
        return json(res, 200, { status: 'ok', activity: activitySnapshot('injection', task) })
      }
      return json(res, 200, { status: 'ok', task })
    }
    if (req.method === 'POST') {
      let task
      if (input.action === 'cancel') task = await service.cancel(dataRoot, input.run_id, input.task_id)
      else {
        updateAdmission(runtime)?.assertOpen()
        if (input.action === 'configure') return json(res, 200, { status: 'ok', ...await service.configurePipeline(dataRoot, input.run_id, input.task_id, input.pipeline_url) })
        if (input.action === 'set-variant') task = await service.setBuildVariant(dataRoot, input.run_id, input.task_id, input.build_variant)
        else if (input.action === 'revalidate') task = await service.revalidate(dataRoot, input.run_id, input.task_id)
        else if (input.action === 'retry') task = await service.retry(dataRoot, input.run_id, input.task_id, input.cwd, { budget: input.budget })
        else if (['inspect-reuse', 'reuse-result', 'retry-with-reference'].includes(input.action)) {
          const run = await readRun(dataRoot, input.run_id, { includeDetails: true })
          if (run.run_id !== input.run_id) throw Object.assign(new Error('读取的用例不属于当前 Run'), { statusCode: 409 })
          if (input.action === 'inspect-reuse') return json(res, 200, { status: 'ok', plan: await service.inspectReuse(dataRoot, run, input.task_id) })
          task = await service.retry(dataRoot, input.run_id, input.task_id, input.cwd, {
            mode: input.action === 'reuse-result' ? 'reuse' : 'reference', run, revision: input.reuse_revision, budget: input.budget,
          })
        }
        else if (input.action === 'verify') task = await service.recordVerification(dataRoot, input.run_id, input.task_id, input)
        else if (!['generate', 'preview-baseline'].includes(input.action)) throw Object.assign(new Error('未知打桩操作'), { statusCode: 400 })
      }
      if (task) return json(res, 200, { status: 'ok', task })
    }
    const run = await readRun(dataRoot, input.run_id, { includeDetails: true })
    if (run.run_id !== input.run_id) throw Object.assign(new Error('读取的用例不属于当前 Run'), { statusCode: 409 })
    if (req.method === 'POST' && input.action === 'preview-baseline') return json(res, 200, { status: 'ok', repositories: await service.previewBaseline(dataRoot, run, input) })
    if (req.method === 'POST') return json(res, 202, { status: 'ok', task: await service.start({ dataRoot, run, input, cwd: input.cwd }) })
    return json(res, 200, { status: 'ok', defaults: await service.defaults(dataRoot, run),
      providers: agentProviders(runtime).filter(p => p.available && p.registered) })
  } catch (error) { return json(res, error.statusCode ?? (error.code === 'ENOENT' ? 404 : 500), { status: 'error', error: error.message }) }
}

export async function caseReviewRouteHandler(req, res, { readRun = summarizeRun, resolveRoot = discoverPangeaDataRoot } = {}) {
  if (!['GET', 'POST'].includes(req.method)) return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    const url = new URL(req.url ?? CASE_REVIEW_API_PATH, 'http://localhost')
    const input = req.method === 'POST' ? await requestJson(req) : Object.fromEntries(url.searchParams)
    if (!/^[A-Za-z0-9._-]+$/.test(input.run_id || '')) return json(res, 400, { status: 'error', code: 'invalid_run_id', error: 'run_id 无效' })
    const dataRoot = await resolveRoot({ cwd: input.cwd, dataRoot: input.data_root })
    const run = await readRun(dataRoot, input.run_id, { includeDetails: true })
    if (run.run_id !== input.run_id) return json(res, 409, { status: 'error', code: 'run_mismatch', error: '读取的用例不属于请求 Run' })
    if (run.reader_health?.collection_status?.test_cases === 'unavailable') return json(res, 422, { status: 'error', code: 'cases_unreadable', error: '用例暂不可读取' })
    const store = new CaseReviewStore({ dataRoot, runId: input.run_id }), items = run.details?.test_cases ?? []
    const projected = req.method === 'POST'
      ? (input.action === 'inherit_parent' ? await store.inheritFromParent(items, input.parent_run_id) : await store.update(items, input))
      : await store.project(items)
    const injection = await summarizeRunVerifications(dataRoot, input.run_id)
    const direct = input.include_direct === '1' ? await directRiskSummary(dataRoot, input.run_id) : {}
    return json(res, 200, { ...projected, ...injection, ...direct })
  } catch (reason) { return json(res, reason.statusCode ?? (reason.code === 'ENOENT' ? 404 : 500), { status: 'error', code: reason.code ?? 'review_failed', error: reason.message }) }
}

export async function diagnosticBundleRouteHandler(req, res, { readRun = summarizeRun, resolveRoot = discoverPangeaDataRoot } = {}) {
  if (req.method !== 'GET') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    const url = new URL(req.url ?? DIAGNOSTIC_BUNDLE_API_PATH, 'http://localhost')
    const runId = url.searchParams.get('run_id') ?? ''
    if (!/^[A-Za-z0-9._-]+$/.test(runId) || ['.', '..'].includes(runId)) return json(res, 400, { status: 'error', error: 'run_id is required' })
    const dataRoot = await resolveRoot({ cwd: url.searchParams.get('cwd') || undefined, dataRoot: url.searchParams.get('data_root') || undefined })
    let summary = null
    try { summary = await readRun(dataRoot, runId, { includeDetails: false }) } catch {}
    const pluginPackage = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
    const bundle = await buildDiagnosticBundle({ dataRoot, runId, summary, version: pluginPackage.version })
    res.writeHead(200, {
      'Content-Type': bundle.contentType,
      'Content-Disposition': `attachment; filename="${bundle.filename}"`,
      'Cache-Control': 'no-store',
    })
    res.end(bundle.buffer)
  } catch (reason) {
    return json(res, reason.statusCode ?? 500, { status: 'error', error: reason.message })
  }
}

export async function exportRouteHandler(req, res, { readRun = summarizeRun, resolveRoot = discoverPangeaDataRoot } = {}) {
  if (!['GET', 'POST'].includes(req.method)) return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    const url = new URL(req.url ?? EXPORT_API_PATH, 'http://localhost')
    const input = req.method === 'POST' ? await requestJson(req) : Object.fromEntries(url.searchParams)
    const runId = input.run_id ?? '', format = input.format ?? 'csv'
    if (typeof runId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(runId) || ['.', '..'].includes(runId)) return json(res, 400, { status: 'error', error: 'run_id is required' })
    if (!['csv', 'xlsx', 'csv-bundle', 'report-bundle'].includes(format)) return json(res, 400, { status: 'error', error: '不支持的导出格式' })
    const dataRoot = await resolveRoot({ cwd: input.cwd, dataRoot: input.data_root })
    const run = await readRun(dataRoot, runId, { includeDetails: true })
    if (run.run_id !== runId) return json(res, 409, { status: 'error', code: 'run_mismatch', error: '导出内容不属于请求 Run' })
    if (format === 'report-bundle') {
      const portablePaths = input.portable_paths === '1' || input.portable_paths === true
      if (input.portable_paths != null && !portablePaths && !['0', false].includes(input.portable_paths)) {
        return json(res, 400, { status: 'error', error: '导出路径选项无效' })
      }
      let originalText = '', originalTextDiagnostic = ''
      let publicationManifest = null
      let artifactWindow = run.artifacts?.report_md || run.artifacts?.report_complete ? 'verified' : 'unavailable'
      const artifactDiagnostics = [], samples = []
      const initialHash = reportSnapshotHash(run)
      const boundFile = async (candidate, label) => {
        const root = await realpath(path.join(dataRoot, 'runs', runId))
        const file = await realpath(candidate), relative = path.relative(root, file)
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`${label}路径越出当前 Run`)
        return file
      }
      const sampleArtifact = async (candidate, label) => {
        try {
          const file = await boundFile(candidate, label), text = await readFile(file, 'utf8')
          // Only successful reads participate in the before/after comparison.
          samples.push({ file, text, label })
          return text
        } catch (error) {
          artifactWindow = 'unverified'
          artifactDiagnostics.push(`${label}不可读取：${portablePaths ? error.code || '文件路径或类型无效' : error.message}`)
          return null
        }
      }
      if (run.artifacts?.report_md) originalText = await sampleArtifact(run.artifacts.report_md, '原文字报告') ?? ''
      else artifactDiagnostics.push('当前 Run 未提供文字报告；完整快照与图形事实已保留。')
      if (run.artifacts?.report_complete) {
        const markerText = await sampleArtifact(run.artifacts.report_complete, '发布记录')
        if (markerText !== null) {
          try { publicationManifest = JSON.parse(markerText) }
          catch (error) { artifactDiagnostics.push(`发布记录不可解析：${portablePaths ? '格式无效' : error.message}`) }
        }
      }
      const supplementalSources = run.source_investigation_policy === 'repository-local-v1'
        ? await readSavedSupplementalSources(path.join(dataRoot, 'runs', runId), run) : []
      const finalRun = await readRun(dataRoot, runId, { includeDetails: true })
      let publicationChanged = initialHash !== reportSnapshotHash(finalRun)
      for (const sample of samples) {
        try {
          const file = await boundFile(sample.file, sample.label)
          if (file !== sample.file || sample.text !== await readFile(file, 'utf8')) publicationChanged = true
        } catch (error) {
          artifactWindow = 'unverified'
          artifactDiagnostics.push(`${sample.label}在导出复核时不可读取；保留首次读取内容，附件版本窗口未验证：${portablePaths ? error.code || '文件不可用' : error.message}`)
        }
      }
      if (publicationChanged) {
        return json(res, 409, { status: 'error', code: 'publication_changed', error: '导出期间发布版本发生变化，请重试以获取同一版本的报告和图形。' })
      }
      const accepted = Object.fromEntries((run.workflow?.actions ?? []).filter(action => action.accepted_revision != null).map(action => [action.action_id, action.accepted_revision]))
      const published = publicationManifest?.accepted_revisions
      const revisionMatch = publicationManifest?.run_id === runId && published && Object.entries(accepted).every(([id, revision]) => published[id] === revision)
        && Object.entries(published).every(([id, revision]) => accepted[id] === revision)
      // Old publication markers carry revision ids but no content digest. State
      // that limitation without assuming the portable bundle contains the raw text.
      const versionNote = !revisionMatch ? '原文字报告缺少匹配当前结果的发布版本记录。图形与事实使用本次同一快照。'
        : '发布记录的接受版本已核对；旧发布记录未保存文字内容哈希，原文字报告的生成版本仅能核对至结果版本。'
      originalTextDiagnostic = [...artifactDiagnostics, versionNote].join('\n')
      const report = buildOfflineReport(run, { portablePaths, originalText, originalTextDiagnostic, publicationManifest, supplementalSources,
        consistency: { snapshot_window: 'verified_before_after', artifact_window: artifactWindow, original_text_version: revisionMatch && artifactWindow === 'verified' ? 'accepted_revisions_match_no_original_digest' : 'unverified', accepted_revisions: accepted } })
      return textResponse(res, 200, 'application/zip', report.bytes, { 'content-disposition': `attachment; filename="pangea-${runId}-offline-report${portablePaths ? '-portable' : ''}.zip"` })
    }
    if (run.reader_health?.collection_status?.test_cases === 'unavailable') return json(res, 422, { status: 'error', error: '用例暂不可读取，无法导出' })
    const items = run.details?.test_cases ?? []
    const selected = req.method === 'POST' ? await selectExportCases(items, input, new CaseReviewStore({ dataRoot, runId })) : items
    const snapshot = { ...run, details: { ...run.details, test_cases: selected } }
    const filename = `pangea-${runId}-test-cases.${format === 'csv-bundle' ? 'zip' : format}`
    const body = format === 'xlsx' ? buildTestCaseXlsx(snapshot) : format === 'csv-bundle' ? buildTestCaseCsvBundle(snapshot) : buildTestCaseCsv(snapshot)
    return textResponse(res, 200, format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : format === 'csv-bundle' ? 'application/zip' : 'text/csv; charset=utf-8', body, {
      'content-disposition': `attachment; filename="${filename}"`,
    })
  } catch (reason) { return json(res, reason.statusCode ?? (reason.code === 'ENOENT' ? 404 : 500), { status: 'error', code: reason.code ?? 'export_failed', error: reason.message }) }
}

function jobReference(runtime, task, jobId = task?.job_id) {
  return {
    jobId: String(jobId ?? ''),
    ...(task?.attempt_id ? { attemptId: task.attempt_id } : {}),
    ...(task?.owner_session_id ? { ownerSessionId: task.owner_session_id } : {}),
    ...(Number.isFinite(task?.job_started_at) ? { jobStartedAt: task.job_started_at } : {}),
  }
}

function jobIdentityIssue(task, snapshot) {
  if (!snapshot) return `ACP Job ${task?.job_id ?? ''} 不存在，旧执行停止尚未确认`
  if (!Number.isFinite(task?.job_started_at)) return `ACP Job ${task?.job_id ?? ''} 缺少持久化 startedAt，旧执行身份无法确认`
  if (!Number.isFinite(snapshot.startedAt) || snapshot.startedAt !== task.job_started_at) {
    return `ACP Job ${task?.job_id ?? ''} 身份不匹配，旧执行停止尚未确认`
  }
  return null
}

function readJobSnapshot(runtime, task) {
  if (!task?.job_id) return null
  const jobs = runtimeService(runtime, 'jobs')
  if (!jobs?.get) return null
  const owner = jobOwner(task)
  let snapshot
  try { snapshot = jobs.get(task.job_id, owner) }
  catch (error) {
    // Local Jobs are held in memory and disappear after a host restart. Treat
    // only this exact lookup miss as absent; callers still need independent
    // stop evidence. Access failures and other registry errors must propagate.
    if (error instanceof Error && error.message === `unknown job ${task.job_id}`) return null
    throw error
  }
  if (snapshot) { const issue = jobIdentityIssue(task, snapshot); if (issue) throw Object.assign(new Error(issue), { code: 'ACP_JOB_IDENTITY_UNVERIFIED' }) }
  return snapshot
}

// Home only checks in-memory ownership. It must not consume output, persist
// reconciliation or start Python just to paint a status card. Lost ownership
// is shown as unverified rather than presenting an old running flag as live.
function homeRuntimeTask(runtime, task) {
  if (!['starting', 'running', 'stopping'].includes(task.execution_status)) return task
  const uncertain = message => ({ ...task, runtime_issue: message })
  if (task.job_id) {
    let snapshot
    try { snapshot = readJobSnapshot(runtime, task) }
    catch (error) { return uncertain(error instanceof Error ? error.message : String(error)) }
    const issue = jobIdentityIssue(task, snapshot)
    if (issue) return uncertain(issue)
    if (['failed', 'killed'].includes(snapshot.status)) {
      return uncertain(snapshot.detail || '执行已结束，请打开任务检查结果和停止状态')
    }
    if (snapshot.status === 'completed') {
      // Completion still requires the current Run's verified report metadata.
      return { ...task, status: 'needs_attention', execution_status: 'completed' }
    }
    return task
  }
  if (!task.provider && task.workflow_version === 'source-first-v1') {
    const binding = nativeOwnerBinding(task)
    if (binding.owner_session_id && !runtimeService(runtime, 'agents')?.get?.(binding.owner_session_id)) {
      return uncertain('原执行会话当前不可用，请打开任务核验执行状态')
    }
  }
  return task
}

function deriveTaskResumeEligibility(runtime, task, sourceRecovery) {
  if (!task?.run_id) return { can_resume: false, resume_blocked_reason: '没有可继续的 Run' }
  if (task.status === 'completed') return { can_resume: false, resume_blocked_reason: '当前 Run 已交付完成' }
  if (!task.provider) return { can_resume: false, resume_blocked_reason: '内部 API 分析支持已移除；历史结果仍保留，请选择外部 Agent 新建分析' }
  if (task.workflow_version !== 'source-first-v1' && task.host_review?.reviewer_session_id && task.host_review.status !== 'complete') {
    return { can_resume: false, resume_blocked_reason: '旧 Run 停在暂不执行的模型审核阶段；历史结果保留，请新建无审核分析' }
  }
  if (task.workflow_version === 'source-first-v1' && sourceRecovery) {
    // A persisted terminal task must never override a still-running exact Job.
    let job
    try { job = readJobSnapshot(runtime, task) } catch { /* process facts below remain conservative */ }
    if (job && !['completed', 'failed', 'killed'].includes(job.status)) return { can_resume: false, resume_blocked_reason: '旧执行仍未结束' }
    if (!sourceRecovery.can_resume) return { can_resume: false, resume_blocked_reason: sourceRecovery.blocked_reason, summary: sourceRecovery.summary }
    if (task.execution_status === 'interrupted') {
      return { can_resume: true, resume_blocked_reason: null, summary: sourceRecovery.summary, host_quiescent: true }
    }
  }
  if (task.execution_status === 'interrupted') return { can_resume: false, resume_blocked_reason: '旧执行停止尚未确认' }
  if (['preparing', 'starting', 'running', 'stopping'].includes(task.execution_status)) {
    return { can_resume: false, resume_blocked_reason: task.execution_status === 'stopping' ? '正在等待停止确认' : '当前执行仍在进行' }
  }
  const terminal = ['failed', 'stopped'].includes(task.execution_status)
    || ['failed', 'needs_attention', 'stopped'].includes(task.status)
  if (!terminal) return { can_resume: false, resume_blocked_reason: '当前 Run 不满足续跑条件' }
  if (!task.job_id) {
    return task.agent_session_id || task.process_id
      ? { can_resume: false, resume_blocked_reason: '旧执行停止尚未确认' }
      : { can_resume: true, resume_blocked_reason: null }
  }
  const persistedAttempt = task.attempts?.find(attempt => attempt.attempt_id === task.attempt_id)
  const persistedTerminal = persistedAttempt
    && persistedAttempt.job_id === task.job_id
    && persistedAttempt.owner_session_id === task.owner_session_id
    && Number.isFinite(task.job_started_at)
    && persistedAttempt.job_started_at === task.job_started_at
    && ['completed', 'failed', 'stopped'].includes(persistedAttempt.execution_status)
    && Number.isFinite(persistedAttempt.ended_at)
  if (persistedTerminal) return { can_resume: true, resume_blocked_reason: null }
  let snapshot
  try { snapshot = readJobSnapshot(runtime, task) } catch { return { can_resume: false, resume_blocked_reason: '旧执行停止尚未确认' } }
  const identityIssue = jobIdentityIssue(task, snapshot)
  if (identityIssue) return { can_resume: false, resume_blocked_reason: identityIssue }
  if (!['completed', 'failed', 'killed'].includes(snapshot.status)) {
    return { can_resume: false, resume_blocked_reason: '旧执行仍未结束' }
  }
  return { can_resume: true, resume_blocked_reason: null, ...(sourceRecovery?.can_resume ? { host_quiescent: true } : {}) }
}

function nativeOwnerBinding(task) {
  const attempt = [...(task.attempts ?? [])].reverse().find(item => item.owner_session_id)
  return { owner_session_id: task.owner_session_id ?? attempt?.owner_session_id
    ?? [...(task.conversations ?? [])].reverse().find(item => item.kind === 'analysis')?.session_id,
    host_process_id: task.host_process_id ?? attempt?.host_process_id,
    runtime_instance_id: task.runtime_instance_id ?? attempt?.runtime_instance_id }
}

async function nativeRecovery(runtime, task) {
  const binding = nativeOwnerBinding(task)
  const blocked = reason => ({ can_resume: false, blocked_reason: reason })
  if (!binding.owner_session_id) return { can_resume: true, summary: '尚未创建原生执行会话' }
  const agents = runtimeService(runtime, 'agents')
  if (!agents?.get) return blocked('无法核验原 DSH Producer 会话是否静止')
  const owner = agents.get(binding.owner_session_id)
  if (!owner) {
    if (processPresence(binding.host_process_id) !== 'absent') return blocked('原 DSH 宿主或会话的结束状态尚未确认')
    return { can_resume: true, after_host_restart: true, summary: '原宿主已退出；保留结果并恢复原 DSH 会话' }
  }
  if (owner.status !== 'idle' || typeof owner.whenIdle !== 'function') return blocked('原 DSH Producer 仍在运行或尚未确认静止')
  let timer
  try {
    const idle = await Promise.race([Promise.resolve(owner.whenIdle()).then(() => true), new Promise(resolve => { timer = setTimeout(() => resolve(false), 25) })])
    if (!idle || owner.status !== 'idle') return blocked('原 DSH Producer 仍有待处理工作')
  } catch { return blocked('无法确认原 DSH Producer 已静止') }
  finally { clearTimeout(timer) }
  const children = inspectSourceFirstChildren({ dataRoot: task.data_root, runId: task.run_id })
  if (!children.quiescent) return blocked(children.blocked_reason ?? '原 DSH worker 尚未确认结束')
  return { can_resume: true, summary: '原 Producer 与 worker 已静止；续接原 DSH 会话' }
}

export async function assessTaskResumeEligibility(runtime, task) {
  if (!task?.provider) return deriveTaskResumeEligibility(runtime, task)
  let recovery
  if (task?.workflow_version === 'source-first-v1' && task.provider && task.run_id
      && !['preparing', 'starting', 'running', 'stopping'].includes(task.execution_status)) {
    // A launch that failed before any owner/worker existed needs no process proof.
    if (task.job_id || task.agent_session_id || task.process_id || task.execution_status === 'interrupted') {
      try { recovery = await inspectSourceFirstAcpRecovery({ dataRoot: task.data_root, runId: task.run_id }) }
      catch (error) { recovery = { can_resume: false, blocked_reason: `无法核验原 ACP 执行：${error.message}` } }
    }
  }
  return deriveTaskResumeEligibility(runtime, task, recovery)
}

async function readStopJob(runtime, task) {
  try { return readJobSnapshot(runtime, task) }
  catch (error) {
    // A new host can reuse subagent-N. Never cancel that new Job. Only independent
    // evidence for the exact old Run/attempt may make the obsolete reference irrelevant.
    if (error?.code !== 'ACP_JOB_IDENTITY_UNVERIFIED'
      || task.workflow_version !== 'source-first-v1' || !task.runtime_instance_id
      || task.runtime_instance_id === hostInstanceId || processPresence(task.host_process_id) !== 'absent') throw error
    const saved = await readAcpBindings(task.data_root, task.run_id)
    if (!task.attempt_id || saved?.owner?.attempt_id !== task.attempt_id) throw error
    const proof = await inspectSourceFirstAcpRecovery({ dataRoot: task.data_root, runId: task.run_id })
    if (!proof.can_resume) throw error
    return null
  }
}

async function taskStopEvidence(runtime, task, launchLocks, sourceDrained, launch, previouslyConfirmed = false) {
  const blocked = reason => ({ confirmed: false, reason })
  if (launchLocks.has(task.task_id)) return { ...blocked('启动请求尚未结束，正在等待取消确认'), pending: true }
  if (task.job_id) {
    let job
    try { job = await readStopJob(runtime, task) }
    catch (error) { return blocked(error.message) }
    if (job) {
      const issue = jobIdentityIssue(task, job)
      if (issue) return blocked(issue)
      if (!['completed', 'failed', 'killed'].includes(job.status)) return { ...blocked('原 ACP Job 尚未确认结束'), pending: true }
    } else if (!sourceDrained && !previouslyConfirmed) {
      if (task.workflow_version !== 'source-first-v1') {
        if (processPresence(task.process_id) !== 'absent') return blocked('原 ACP Job 已不可读取，进程结束尚未确认')
      }
    }
  }
  if (task.provider) {
    if (task.workflow_version !== 'source-first-v1' && (task.job_id || task.agent_session_id || task.process_id)
      && !previouslyConfirmed && processPresence(task.process_id) !== 'absent') {
      return blocked('原 ACP Job 已结束，但执行进程释放尚未确认；保留任务供重试')
    }
    if (task.workflow_version === 'source-first-v1' && task.run_id && (task.job_id || task.agent_session_id || task.process_id)) {
      if (!sourceDrained && !previouslyConfirmed) {
        try {
          const evidence = await inspectSourceFirstAcpRecovery({ dataRoot: task.data_root, runId: task.run_id })
          if (!evidence.can_resume) return blocked(evidence.blocked_reason)
        } catch (error) { return blocked(`无法核验 ACP worker 是否停止：${error.message}`) }
      }
    } else if (!task.job_id && (task.agent_session_id || task.process_id) && processPresence(task.process_id) !== 'absent') {
      return blocked('原 ACP 执行进程结束尚未确认')
    }
    return { confirmed: true }
  }
  const binding = nativeOwnerBinding(task)
  if (!binding.owner_session_id || launch?.submitted === false) return { confirmed: true }
  if (previouslyConfirmed && !runtimeService(runtime, 'agents')?.get?.(binding.owner_session_id)) return { confirmed: true }
  if (task.workflow_version === 'source-first-v1') {
    const evidence = await nativeRecovery(runtime, task)
    return evidence.can_resume ? { confirmed: true } : blocked(evidence.blocked_reason)
  }
  const owner = runtimeService(runtime, 'agents')?.get?.(binding.owner_session_id)
  if (!owner) return processPresence(binding.host_process_id) === 'absent'
    ? { confirmed: true } : blocked('原 DSH 会话结束尚未确认')
  if (owner.status !== 'idle' || typeof owner.whenIdle !== 'function') return blocked('原 DSH 会话尚未静止')
  let timer
  try {
    const idle = await Promise.race([Promise.resolve(owner.whenIdle()).then(() => true), new Promise(resolve => { timer = setTimeout(() => resolve(false), 25) })])
    return idle && owner.status === 'idle' ? { confirmed: true } : blocked('原 DSH 会话仍有待处理工作')
  } catch { return blocked('无法确认原 DSH 会话已静止') }
  finally { clearTimeout(timer) }
}

async function stopTaskExecution({ api, tasks, task, launchLocks, launchLogs, runtime, runner }) {
  const state = taskOperationState(tasks)
  const launch = state.launches.get(task.task_id)
  if (launch) launch.cancelled = true
  const errors = []
  const recordFailure = (stage, error) => {
    const message = error instanceof Error ? error.message : String(error)
    errors.push(message)
    return appendLaunchSafe(launchLogs, task.task_id, { stage, status: 'error', error: message })
  }
  const operation = { operation_id: randomUUID(), task_id: task.task_id, run_id: task.run_id ?? null,
    attempt_id: task.attempt_id ?? null, runtime_instance_id: hostInstanceId, status: 'running',
    started_at: Date.now(), updated_at: Date.now(), message: '已收到停止请求，正在停止本次分析。',
    steps: ['run_fence', 'job_cancel', 'workers', 'session', 'verify', 'persist'].map(id => ({ id, status: 'pending' })) }
  let progressPublished = false
  const progress = async (id, status, message, details = {}) => {
    Object.assign(operation, { updated_at: Date.now(), message })
    if (id) Object.assign(operation.steps.find(step => step.id === id), { status, message, ...details })
    try { await tasks.recordStopProgress?.(task.task_id, operation, { begin: !progressPublished }); progressPublished = true }
    catch (error) { await recordFailure('task_stop_progress_persist', error) }
  }
  await progress(null, 'running', operation.message)
  const wasCompleted = task.status === 'completed'
  const previouslyConfirmed = Number.isFinite(task.stop_confirmed_at)
  try { task = await tasks.markStopping(task.task_id, null, { force: true }) }
  catch (error) {
    // Persistence can be temporarily locked on Windows. Still send exact
    // cancellation, but do not report a durable stop or allow deletion.
    await recordFailure('task_stop_persist', error)
    task = await tasks.get(task.task_id) ?? task
  }
  await progress('run_fence', 'running', '正在关闭本次分析的结果写入入口。')
  let stopped = { data_root: task.data_root, run: null }
  let runStop = { status: 'not_bound', error: null }
  if (task.run_id && !wasCompleted && !previouslyConfirmed) {
    try {
      stopped = await stopAnalysisRun({ cwd: task.workspace, dataRoot: task.data_root, runId: task.run_id, runner })
      runStop = { status: 'ok', error: null }
    } catch (error) {
      // A formally completed Run can still be shown as needs_attention (for
      // example UNRESOLVED quality). Its immutable terminal state rejects
      // runs stop; verify that state instead of treating any CLI error as OK.
      let current
      try { current = await runner({ cwd: task.workspace, args: ['runs', 'get', '--data-root', task.data_root, '--run-id', task.run_id] }) }
      catch { /* Preserve the original stop failure below. */ }
      if (current?.run_id === task.run_id && current.lifecycle_status === 'complete') {
        stopped = { data_root: task.data_root, run: current }
        runStop = { status: 'ok', result: 'already-complete', error: null }
      } else {
        runStop = { status: 'error', error: error.message ?? String(error) }
        await recordFailure('run_stop_sync', error)
      }
    }
  }
  await progress('run_fence', runStop.status === 'error' ? 'blocked' : 'done', runStop.error || (task.run_id ? '本次分析已停止接收结果。' : '尚无 Run，已取消未放行的启动。'))
  // Close admission in the Run first, then cancel each exact execution. Failed
  // cancellation must not fabricate a stopped Run or hide its task record.
  await progress('job_cancel', 'running', '正在核对并取消本次执行任务。')
  let jobStop = { status: 'not_bound', job_id: task.job_id, error: null }
  if (task.job_id) {
    try {
      const jobs = runtimeService(runtime, 'jobs')
      const owner = jobOwner(task)
      const job = await readStopJob(runtime, task)
      if (job) {
        const issue = jobIdentityIssue(task, job)
        if (issue) throw new Error(issue)
        if (job.status === 'stopping') jobStop = { status: 'requested', job_id: task.job_id, result: 'already-requested', error: null }
        else if (!['completed', 'failed', 'killed'].includes(job.status)) {
          if (!owner || typeof jobs?.kill !== 'function') throw new Error('原 ACP Job 所有者不可用，停止尚未确认')
          const result = await jobs.kill(task.job_id, owner, '用户请求停止 PANGEA 分析')
          jobStop = { status: 'requested', job_id: task.job_id, result, error: null }
        } else jobStop = { status: 'ok', job_id: task.job_id, result: 'already-finished', error: null }
      } else jobStop = { status: 'unavailable', job_id: task.job_id, error: null }
    } catch (error) {
      jobStop = { status: 'error', job_id: task.job_id, error: error.message ?? String(error) }
      await recordFailure('acp_job_stop', error)
    }
  }
  await progress('job_cancel', jobStop.status === 'error' ? 'blocked' : 'done', jobStop.error || (jobStop.status === 'requested' ? '已向本次执行任务发送取消请求；尚未确认退出。' : '执行任务身份检查已结束，继续核验工具退出。'))
  await progress('workers', 'running', '正在停止本次分析的 Agent 和工具进程。')
  const workerErrorStart = errors.length
  let sourceDrained = false
  if (task.run_id) {
    try { sourceDrained = await stopSourceFirstAcpRun({ dataRoot: task.data_root, runId: task.run_id,
      onProgress: details => progress('workers', 'running', details.pending_starts ? '正在等待已取消的 Agent 启动结束。' : `已确认 ${details.stopped}/${details.total} 个 Agent 执行单元停止。`, { workers: details }),
      onStopped: async () => {
        const current = await tasks.get(task.task_id)
        if (!current || current.attempt_id !== task.attempt_id || current.run_id !== task.run_id
          || current.execution_status !== 'stopping' || Number.isFinite(current.deleted_at)) return
        // The original stop may still be settling; reconcile after it completes.
        await state.stops.get(task.task_id)?.catch(() => {})
        const latest = await tasks.get(task.task_id)
        if (latest?.attempt_id === task.attempt_id && latest.execution_status === 'stopping') {
          await requestTaskStop({ api, tasks, task: latest, launchLocks, launchLogs, runtime, runner })
        }
      },
    }) }
    catch (error) { await recordFailure('acp_children_stop', error) }
    try { await interruptSourceFirstChildren({ dataRoot: task.data_root, runId: task.run_id }) }
    catch (error) { await recordFailure('native_children_stop', error) }
  }
  await progress('workers', errors.length > workerErrorStart ? 'blocked' : sourceDrained ? 'done' : 'waiting', errors.length > workerErrorStart ? errors.slice(workerErrorStart).join('；') : sourceDrained ? '本次分析的 Agent 和工具进程已确认退出。' : '未取得在线执行句柄，将核验已保存的退出证据。')
  await progress('session', 'running', '正在停止本次分析的宿主会话。')
  const sessionId = nativeOwnerBinding(task).owner_session_id
  let sessionCancel = { status: 'not_bound', session_id: null, error: null }
  if (sessionId) {
    try {
      const owner = runtimeService(runtime, 'agents')?.get?.(sessionId)
      let quiescent = !owner && (previouslyConfirmed || processPresence(nativeOwnerBinding(task).host_process_id) === 'absent')
      if (owner?.status === 'idle' && typeof owner.whenIdle === 'function') {
        let timer
        try {
          quiescent = await Promise.race([Promise.resolve(owner.whenIdle()).then(() => owner.status === 'idle'),
            new Promise(resolve => { timer = setTimeout(() => resolve(false), 25) })])
        } finally { clearTimeout(timer) }
      }
      if (!quiescent) apiValue(await api.sessions.cancel(rpc({ sessionId })))
      sessionCancel = { status: 'ok', session_id: sessionId, result: quiescent ? 'already-idle' : 'requested', error: null }
    } catch (error) {
      sessionCancel = { status: 'error', session_id: sessionId, error: error.message ?? String(error) }
      await recordFailure('session_stop', error)
    }
  }
  await progress('session', sessionCancel.status === 'error' ? 'blocked' : 'done', sessionCancel.error || '宿主会话取消处理已完成，继续核验停止状态。')
  await progress('verify', 'running', '正在核验原执行及其工具均已停止。')
  task = await tasks.get(task.task_id)
  const evidence = await taskStopEvidence(runtime, task, launchLocks, sourceDrained, launch, previouslyConfirmed)
  if (!evidence.confirmed && !evidence.pending) errors.push(evidence.reason)
  if (evidence.confirmed && errors.length === workerErrorStart && !sourceDrained) await progress('workers', 'done', '已通过保存的执行记录核验 Agent 和工具退出。')
  await progress('verify', evidence.confirmed ? 'done' : evidence.pending ? 'waiting' : 'blocked', evidence.confirmed ? '原执行退出证据核验完成。' : evidence.reason)
  let confirmed = evidence.confirmed && errors.length === 0
  let error = [...new Set(errors.filter(Boolean))].join('；') || null
  await progress('persist', 'running', '正在保存停止确认与已完成结果的记录。')
  // Progress persistence can fail as well; keep the overall result conservative.
  confirmed = confirmed && errors.length === 0
  error = [...new Set(errors.filter(Boolean))].join('；') || null
  let updated
  if (confirmed) {
    operation.status = 'completed'; operation.message = '已停止。已保存结果保留。'; operation.updated_at = Date.now()
    Object.assign(operation.steps.find(step => step.id === 'persist'), { status: 'done', message: operation.message })
  }
  try {
    updated = confirmed
      ? await tasks.markStopped(task.task_id, null, { force: true, stopOperation: operation })
      : await tasks.markStopping(task.task_id, error, { force: true })
  } catch (failure) {
    await recordFailure('task_stop_persist', failure)
    confirmed = false
    error = [...new Set(errors.filter(Boolean))].join('；')
    // markStopped updates memory before publishing. Keep later GETs and retry
    // decisions conservative when that final durable write failed as well.
    try { await tasks.markStopping(task.task_id, error, { force: true }) }
    catch { /* The in-memory stopping state remains visible until a retry. */ }
    updated = { ...await tasks.get(task.task_id), execution_status: 'stopping', stop_confirmed_at: null,
      launch_error: error, launch_error_code: 'STOP_PERSIST_FAILED' }
  }
  operation.status = confirmed ? 'completed' : evidence.pending && !errors.length ? 'waiting' : 'blocked'
  if (!confirmed) await progress('persist', operation.status === 'waiting' ? 'pending' : 'blocked', error || evidence.reason || '停止尚未确认，请检查停止状态。')
  if (!confirmed && errors.length) {
    operation.status = 'blocked'; error = [...new Set(errors)].join('；')
    operation.message = error; Object.assign(operation.steps.find(step => step.id === 'persist'), { status: 'blocked', message: error })
    try { updated = await tasks.markStopping(task.task_id, error, { force: true }) } catch {}
  }
  updated = { ...(await tasks.get(task.task_id) ?? updated), ...(confirmed ? {} : { execution_status: 'stopping', stop_confirmed_at: null }), stop_operation: operation }
  await appendLaunchSafe(launchLogs, task.task_id, { stage: 'task_stop', status: confirmed ? 'ok' : 'info', message: error ?? operation.message })
  return { ...stopped, status: confirmed ? 'ok' : 'stopping', stop_confirmed: confirmed,
    stopping: !confirmed, pending: operation.status === 'waiting', error, job_stop: jobStop, run_stop: runStop, session_cancel: sessionCancel, task: updated }
}

function requestTaskStop(options) {
  const state = taskOperationState(options.tasks)
  const id = options.task.task_id
  let operation = state.stops.get(id)
  if (!operation) {
    operation = stopTaskExecution(options)
    state.stops.set(id, operation)
    void operation.finally(() => { if (state.stops.get(id) === operation) state.stops.delete(id) }).catch(() => {})
  }
  return operation
}

async function waitForTaskStop(operation, tasks, taskId) {
  let timer
  try {
    const result = await Promise.race([operation, new Promise(resolve => { timer = setTimeout(() => resolve(null), 3000) })])
    return result ?? { status: 'stopping', stopping: true, stop_confirmed: false,
      pending: true, error: null, message: '已收到停止请求，正在等待原执行和工具释放。', task: await tasks.get(taskId) }
  } finally { clearTimeout(timer) }
}

async function settleAcpTask(runtime, tasks, launchLogs, snapshot, owner, runner = runPangea, readSnapshot = companionSnapshot) {
  if (snapshot?.kind !== 'subagent') return null
  const ownerSessionId = typeof owner === 'string' ? owner : typeof owner?.id === 'string' ? owner.id : typeof owner?.session_id === 'string' ? owner.session_id : null
  const lookup = {
    ...(ownerSessionId ? { ownerSessionId } : {}),
    ...(Number.isFinite(snapshot?.startedAt) ? { jobStartedAt: snapshot.startedAt } : {}),
  }
  const task = await tasks.getByJob(String(snapshot.id), lookup)
  if (!task) return null
  const attempt = task.attempts?.find(item => item.job_id === String(snapshot.id)
    && (!ownerSessionId || item.owner_session_id === ownerSessionId)
    && (!Number.isFinite(snapshot?.startedAt) || item.job_started_at === snapshot.startedAt))
  const reference = jobReference(runtime, attempt ?? {
    ...task,
    owner_session_id: task.owner_session_id ?? ownerSessionId,
    job_started_at: Number.isFinite(snapshot?.startedAt) ? snapshot.startedAt : task.job_started_at,
  }, snapshot.id)
  let output = ''
  try {
    output = readJobOutput(runtimeService(runtime, 'jobs'), snapshot.id, ownerSessionId)?.text ?? ''
  } catch { /* terminal state remains authoritative even if final output cannot be read */ }
  if (output) await tasks.recordJobActivity(reference, output)
  let outcome = snapshot
  const attention = decodeAcpOutcomeDetail(snapshot.detail)
  if (attention) {
    outcome = {
      ...snapshot,
      detail: attention.message,
      attention_required: true,
      attention_code: ATTENTION_REQUIRED_CODE,
    }
  }
  if (snapshot.status === 'completed') {
    try {
      let run = await runner({
        cwd: task.workspace,
        args: ['runs', 'get', '--data-root', task.data_root, '--run-id', task.run_id],
      })
      // Semantic runtime reports use the same source-first reader as the UI.
      // The public CLI's legacy report_available projection does not describe them.
      if (run.workflow_version === 'source-first-v1') {
        const view = await readSnapshot({ cwd: task.workspace, dataRoot: task.data_root, runId: task.run_id })
        if (view.current?.run_id !== task.run_id) throw new Error('当前任务的 source-first Run 不可读取')
        run = view.current
      }
      if (run.lifecycle_status !== 'complete' || run.report_available !== true) {
        outcome = {
          ...snapshot,
          status: 'failed',
          detail: `ACP Agent 已结束，但 Run 未形成通过验证的正式交付（${run.phase ?? run.lifecycle_status ?? 'unknown'}）`,
        }
      }
    } catch (error) {
      outcome = {
        ...snapshot,
        status: 'failed',
        detail: `ACP Agent 已结束，但无法验证 Run 正式交付：${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }
  await appendLaunchSafe(launchLogs, task.task_id, {
    stage: 'acp_job_settled',
    status: outcome.status === 'completed' ? 'ok' : outcome.status === 'killed' ? 'info' : 'error',
    job_id: String(snapshot.id),
    provider: task.provider,
    model: task.model_route?.model,
    reasoning_effort: task.model_route?.reasoning_effort,
    attempt_id: reference.attemptId,
    exit_status: outcome.status,
    detail: outcome.detail,
    output,
  })
  return tasks.settleJob(reference, outcome)
}

// Boot only resumes an exact running attempt. Unlike a workbench GET this
// must not reconcile unrelated tasks, nor reinterpret a user stop as a crash.
function checkCrashAttempt(task, expected, interrupted = false) {
  const fields = ['attempt_id', 'job_id', 'owner_session_id', 'runtime_instance_id',
    'host_process_id', 'job_started_at', 'provider', 'run_id', 'agent_model']
  if (!expected || fields.some(key => !task[key] || task[key] !== expected[key])
    || task.workflow_version !== 'source-first-v1' || task.runtime_instance_id === hostInstanceId
    || task.stop_operation || task.stop_confirmed_at != null || task.deleted_at != null
    || (interrupted ? task.status !== 'failed' || task.execution_status !== 'interrupted' || task.launch_error_code !== 'ACP_JOB_LOST'
      : task.status !== 'running' || task.execution_status !== 'running')) {
    throw new Error('原执行身份或状态已变化，已取消自动恢复')
  }
}

async function reconcileAcpJobs(runtime, tasks, taskItems, launchLogs) {
  for (const task of taskItems) {
    if (!task.job_id || !['starting', 'running', 'stopping'].includes(task.execution_status)) continue
    let snapshot
    try {
      const owner = jobOwner(task)
      const jobs = runtimeService(runtime, 'jobs')
      snapshot = readJobSnapshot(runtime, task)
      const identityIssue = jobIdentityIssue(task, snapshot)
      if (identityIssue) throw new Error(identityIssue)
      const update = readJobOutput(jobs, task.job_id, owner)
      if (update?.snapshot) {
        const updateIdentityIssue = jobIdentityIssue(task, update.snapshot)
        if (updateIdentityIssue) throw new Error(updateIdentityIssue)
        snapshot = update.snapshot
      }
      if (update?.text) {
        await tasks.recordJobActivity(jobReference(runtime, task), update.text)
        await appendLaunchSafe(launchLogs, task.task_id, {
          stage: 'acp_output', status: 'info', job_id: task.job_id, attempt_id: task.attempt_id, output: update.text,
        })
      }
    } catch (error) {
      const message = `无法恢复 ACP Job ${task.job_id}：${error instanceof Error ? error.message : String(error)}`
      await appendLaunchSafe(launchLogs, task.task_id, {
        stage: 'acp_job_reconcile', status: 'error', job_id: task.job_id,
        attempt_id: task.attempt_id, error_code: 'ACP_JOB_LOST', error: message,
      })
      if (task.execution_status !== 'stopping') await tasks.markInterrupted(task.task_id, message)
      continue
    }
    if (!snapshot) {
      const message = `ACP Job ${task.job_id} 不存在，无法证明外部 Agent 仍在运行`
      await appendLaunchSafe(launchLogs, task.task_id, {
        stage: 'acp_job_reconcile', status: 'error', job_id: task.job_id,
        attempt_id: task.attempt_id, error_code: 'ACP_JOB_LOST', error: message,
      })
      if (task.execution_status !== 'stopping') await tasks.markInterrupted(task.task_id, message)
      continue
    }
    if (snapshot && ['completed', 'killed', 'failed'].includes(snapshot.status)) {
      await settleAcpTask(runtime, tasks, launchLogs, snapshot, jobOwner(task))
    }
  }
}

export async function architectureArtifactRoute(req, res, tasks) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    if (req.method !== 'GET') return json(res, 405, { status: 'error' })
    const url = new URL(req.url, 'http://localhost')
    const task = requireWorkspaceTask(await tasks.get(url.searchParams.get('task_id')), url.searchParams.get('cwd'), url.searchParams.get('task_id'))
    const format = url.searchParams.get('format') || 'html'
    const variant = url.searchParams.get('variant') || 'verified'
    const data = await viewArtifact(task, url.searchParams.get('view_id'), format, variant)
    res.setHeader('Content-Type', format === 'svg' ? 'image/svg+xml' : format === 'json' ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8')
    res.setHeader('Content-Security-Policy', "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (url.searchParams.get('download') === '1') res.setHeader('Content-Disposition', `attachment; filename="${variant === 'draft' ? 'draft' : format === 'json' ? 'graph' : 'diagram'}.${format}"`)
    res.end(data)
  } catch (error) { return json(res, 400, { status: 'error', error: error.message }) }
}

export async function workbenchRouteHandler(req, res, api, tasks, launchLocks, launchLogs, runtime, monitor, runner = runPangea) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  const url = new URL(req.url ?? WORKBENCH_API_PATH, 'http://localhost')
  const cwd = url.searchParams.get('cwd') ?? undefined
  const dataRoot = url.searchParams.get('data_root') ?? undefined
  const runId = url.searchParams.get('run_id') ?? undefined
  const taskId = url.searchParams.get('task_id') ?? undefined
  const sessionId = url.searchParams.get('session_id') ?? undefined
  try {
    if (req.method === 'GET') {
      if (['agent-sessions', 'agent-session'].includes(url.searchParams.get('view'))) {
        if (!runId) throw new Error('Agent 会话读取必须指定 run_id')
        const root = await discoverPangeaDataRoot({ cwd, dataRoot })
        const sessions = new AgentSessionStore({ dataRoot: root, runId })
        const result = url.searchParams.get('view') === 'agent-session'
          ? await sessions.read(sessionId, { cursor: url.searchParams.get('cursor') ?? 0, limit: url.searchParams.get('limit') ?? 100 })
          : await sessions.list()
        return json(res, 200, result)
      }
      if (url.searchParams.get('view') === 'injection') {
        // Labels and the Run picker need only saved, workspace-owned tasks.
        // Fetch the expensive analysis snapshot once a Run is actually opened.
        const root = workspaceRoot(cwd)
        const resolved = dataRootFor(root, dataRoot)
        const items = (await tasks.list()).filter(task => taskBelongsToWorkspace(task, root, resolved))
          .map(task => ({
            task_id: task.task_id, run_id: task.run_id, title: task.title, repository: task.repository,
            data_root: task.data_root, target: task.target, source_scope: task.source_scope,
            analysis_profile: task.analysis_profile, scenario: task.scenario ?? task.analysis_settings?.scenario,
            objective: task.objective ?? task.analysis_scene?.objective ?? task.analysis_settings?.objective,
            status: task.status, execution_status: task.execution_status,
          }))
        return json(res, 200, { status: 'ok', data_root: resolved, tasks: { items, total: items.length } })
      }
      if (url.searchParams.get('view') === 'home') {
        const taskItems = await tasks.list()
        const snapshot = await homeSnapshot({
          cwd,
          dataRoot,
          cursor: url.searchParams.get('cursor') ?? 0,
          limit: url.searchParams.get('limit') ?? 20,
          tasks: taskItems.map(task => homeRuntimeTask(runtime, task)),
        })
        return json(res, 200, { ...snapshot, monitor_persistence: monitor?.getPersistenceStatus?.() ?? null })
      }
      const snapshot = await workbenchSnapshot({
        cwd,
        dataRoot,
        runId,
        cursor: url.searchParams.get('cursor') ?? 0,
        limit: url.searchParams.get('limit') ?? 20,
        runner,
      })
      await tasks.reconcileRuns(snapshot.runs?.items, { dataRoot: snapshot.data_root })
      const currentWorkspace = workspaceRoot(cwd)
      const currentTasks = async () => (await tasks.list()).filter(task => taskBelongsToWorkspace(task, currentWorkspace, snapshot.data_root))
      let taskItems = await currentTasks()
      await reconcileAcpJobs(runtime, tasks, taskItems, launchLogs)
      taskItems = await currentTasks()
      for (const task of taskItems) {
        if (task.execution_status !== 'stopping' || task.stop_operation?.status !== 'waiting'
          || taskOperationState(tasks).stops.has(task.task_id)) continue
        let job
        try { job = await readStopJob(runtime, task) } catch { continue }
        if (job && ['completed', 'failed', 'killed'].includes(job.status)) {
          await waitForTaskStop(requestTaskStop({ api, tasks, task, launchLocks, launchLogs, runtime, runner }), tasks, task.task_id)
        }
      }
      taskItems = await currentTasks()
      await reconcileTaskLaunches(api, tasks, taskItems, launchLogs, runtime)
      taskItems = await currentTasks()
      taskItems = await Promise.all(taskItems.map(async task => ({ ...task, workspace: currentWorkspace, data_root: snapshot.data_root,
        ...await assessTaskResumeEligibility(runtime, task) })))
      const selectedCandidate = taskId
        ? taskItems.find(item => item.task_id === taskId)
        : sessionId ? taskItems.find(item => item.conversations?.some(conversation => conversation.session_id === sessionId)) : null
      const selectedTask = selectedCandidate && taskBelongsToWorkspace(selectedCandidate, currentWorkspace, snapshot.data_root) ? selectedCandidate : null
      const launchLog = selectedTask ? await launchLogs.read(selectedTask.task_id, { limit: 100 }) : null
      let acpJob = null
      if (selectedTask?.job_id && ['starting', 'running', 'stopping'].includes(selectedTask.execution_status)) {
        try { acpJob = readJobSnapshot(runtime, selectedTask) } catch { /* reconciliation already persisted the exact error */ }
      }
      return json(res, 200, {
        ...snapshot,
        monitor_persistence: monitor?.getPersistenceStatus?.() ?? null,
        tasks: { items: taskItems, total: taskItems.length },
        acp_providers: agentProviders(runtime),
        selected_task_id: selectedTask?.task_id ?? null,
        acp_job: acpJob,
        launch_log: launchLog,
      })
    }
    if (req.method !== 'POST') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
    const body = await requestJson(req)
    const actionDataRoot = typeof body.data_root === 'string' ? body.data_root : dataRoot
    if (['derivation-options', 'task-derive'].includes(body.action)) {
      const parent = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      const parentDataRoot = dataRootFor(parent.workspace, parent.data_root)
      if (actionDataRoot && !sameDirectoryEntity(dataRootFor(workspaceRoot(cwd), actionDataRoot), parentDataRoot)) throw new Error('定向分析必须使用来源任务的数据目录')
      const options = await analysisDerivationOptions({ task: parent, runId: body.run_id, runner })
      if (body.action === 'derivation-options') return json(res, 200, { status: 'ok', options })
      const input = deriveAnalysisInput(parent, body.input, options)
      requireExternalAnalysisProvider(input.provider_id)
      input.agent_model = await requireAgentModel(runtime, { providerId: input.provider_id, cwd: parent.workspace, model: input.agent_model })
      const task = await tasks.create({ workspace: parent.workspace, dataRoot: parentDataRoot, input })
      await appendLaunchSafe(launchLogs, task.task_id, {
        stage: 'task_derived', status: 'ok', source_task_id: parent.task_id,
        parent_run_id: parent.run_id, message: `${input.incremental_request.mode === 'changed-files' ? '变更分析' : '定向补充'}：${parent.run_id}`,
      })
      return json(res, 200, { status: 'ok', task })
    }
    if (body.action === 'coverage-query') {
      const acquisition = await queryCoverageAsset({ cwd, dataRoot: actionDataRoot, query: body.query, runner })
      return json(res, 200, { status: 'ok', acquisition })
    }
    if (body.action === 'coverage-import') {
      const acquisition = await importCoverageAsset({ cwd, dataRoot: actionDataRoot, source: body.path, runner })
      return json(res, 200, { status: 'ok', acquisition })
    }
    if (body.action === 'coverage-refresh') {
      const task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      if (!task.run_id || body.run_id !== task.run_id) throw new Error('覆盖率请求不属于当前任务的 Run')
      if (['starting', 'running', 'stopping'].includes(task.execution_status)) throw new Error('请先停止当前分析，再修正覆盖率查询，避免输入在分析过程中变化')
      const folder = await mkdtemp(path.join(os.tmpdir(), 'pangea-coverage-refresh-'))
      try {
        const file = path.join(folder, 'query.json')
        await writeFile(file, JSON.stringify(body.query), 'utf8')
        const page = await runner({ cwd: task.workspace, args: ['runs', 'coverage-refresh', '--data-root', task.data_root, '--run-id', task.run_id, '--query-file', file] })
        return json(res, 200, { status: 'ok', run_id: task.run_id, page })
      } finally { await rm(folder, { recursive: true, force: true }) }
    }
    if (body.action === 'coverage-page') {
      const task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      if (!task.run_id || body.run_id !== task.run_id) throw new Error('覆盖率请求不属于当前任务的 Run')
      const args = ['runs', 'coverage-page', '--data-root', task.data_root, '--run-id', task.run_id]
      for (const [key, flag] of Object.entries({ cursor: '--cursor', limit: '--limit', source: '--source',
        file_path: '--file-path', kind: '--kind', scope_status: '--scope-status', flow_id: '--flow-id', query: '--query',
        analysis_status: '--analysis-status', disposition: '--disposition' })) {
        if (body[key] !== undefined && body[key] !== null && body[key] !== '') args.push(flag, String(body[key]))
      }
      const page = await runner({ cwd: task.workspace, args })
      return json(res, 200, { status: 'ok', run_id: task.run_id, page })
    }
    if (body.action.startsWith('architecture-')) {
      const task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      if (!task.run_id) throw new Error('任务尚未关联 Run')
      if (body.action === 'architecture-list') {
        return json(res, 200, { status: 'ok', views: await listViews(task), read_only: true })
      }
      if (['architecture-create', 'architecture-validate', 'architecture-stop'].includes(body.action)) {
        throw new Error('独立生图已移除。流程图根据分析 Agent 提交的业务流程自动生成，历史图仅供查看。')
      }
      throw new Error('Unknown architecture action')
    }
    if (body.action === 'dts-patterns-list') {
      const root = workspaceRoot(cwd)
      const dataRoot = dataRootFor(root, actionDataRoot)
      const cursor = Number.isInteger(body.cursor) && body.cursor >= 0 ? body.cursor : undefined
      const limit = Number.isInteger(body.limit) && body.limit >= 1 && body.limit <= 200 ? body.limit : undefined
      const result = await listDtsPatterns(root, {
        dataRoot,
        track: typeof body.track === 'string' && body.track ? body.track : undefined,
        status: typeof body.status === 'string' && body.status ? body.status : undefined,
        query: typeof body.query === 'string' && body.query ? body.query : undefined,
        cursor,
        limit,
      }, runner)
      return json(res, 200, { status: 'ok', ...result })
    }
    if (body.action === 'dts-patterns-ingest') {
      const root = workspaceRoot(cwd)
      const dataRoot = dataRootFor(root, actionDataRoot)
      const filePath = typeof body.path === 'string' ? body.path.trim() : ''
      if (!filePath) throw new Error('请填写 DTS 离线文件完整路径')
      const result = await ingestDtsFile(root, {
        dataRoot,
        filePath,
        sourceKind: typeof body.source_kind === 'string' && body.source_kind ? body.source_kind : undefined,
      }, runner)
      const listed = await listDtsPatterns(root, { dataRoot }, runner)
      return json(res, 200, { status: 'ok', ingest: result, ...listed })
    }
    if (body.action === 'dts-patterns-set-status') {
      const root = workspaceRoot(cwd)
      const dataRoot = dataRootFor(root, actionDataRoot)
      const patternId = typeof body.pattern_id === 'string' ? body.pattern_id.trim() : ''
      const status = body.status === 'disabled' ? 'disabled' : 'enabled'
      if (!patternId) throw new Error('pattern_id is required')
      const updated = await setDtsPatternStatus(root, { dataRoot, patternId, status }, runner)
      return json(res, 200, { status: 'ok', pattern: updated })
    }
    if (body.action === 'task-create') {
      const root = workspaceRoot(cwd)
      requireCurrentAnalysisInputs(body.input)
      if (body.input?.incremental_request != null) throw new Error('定向补充或变更分析请从来源任务发起')
      if (body.input?.source_task_id) requireWorkspaceTask(await tasks.get(body.input.source_task_id), cwd, body.input.source_task_id)
      const dataRoot = dataRootFor(root, actionDataRoot)
      await validateScope({ ...body.input, dataRoot })
      const related = body.input?.related_repositories
      if (related !== undefined && !(Array.isArray(related) && related.length === 0)) {
        const capabilities = await runner({ cwd: root, args: ['system', 'capabilities', '--data-root', dataRoot] })
        const fields = relatedRepositoryFields(body.input, capabilities)
        await validateRelatedRoots(dataRoot, body.input.repository, fields.related_repositories)
      }
      if (body.input?.scope_preview_id || body.input?.expected_scope_revision) { const checked = await confirmScope({ ...body.input, cwd: root, dataRoot }, runner); body.input.source_scope = checked.normalized_scope }
      if (body.input?.test_tool_sources?.length) { const checked = await confirmTestTools({ ...body.input, cwd: root, dataRoot }, runner); body.input.test_tool_sources = checked.normalized_sources }
      const providerId = typeof body.input?.provider_id === 'string' ? body.input.provider_id.trim() : ''
      requireExternalAnalysisProvider(providerId)
      const agentModel = await requireAgentModel(runtime, { providerId, cwd: root, model: body.input?.agent_model,
        catalogId: body.input?.agent_catalog_id, requireReceipt: true })
      const task = await tasks.create({
        workspace: root,
        dataRoot,
        input: { ...body.input, provider_id: providerId, agent_model: agentModel, model_route: null },
      })
      await appendLaunchSafe(launchLogs, task.task_id, { stage: 'task_created', status: 'ok' })
      return json(res, 200, { status: 'ok', task })
    }
    if (body.action === 'task-start') {
      let task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      if ((task.incremental_request || task.flow_baseline || task.related_repositories?.length) && actionDataRoot != null
        && !sameDirectoryEntity(dataRootFor(workspaceRoot(cwd), actionDataRoot), task.data_root)) {
        if (task.related_repositories?.length) throw new Error('必须使用选择关联源码仓时的数据目录')
        throw new Error(task.flow_baseline ? '流程基线必须使用选择该版本时的数据目录' : '定向分析必须使用来源任务的数据目录')
      }
      const resume = body.resume === true
      requireExternalAnalysisProvider(task.provider)
      if (Object.hasOwn(body, 'provider_id') && body.provider_id !== task.provider) throw new Error('任务执行 Agent 已冻结，请重新选择模型并新建分析')
      if (resume && task.run_id && !task.agent_model?.trim()) throw new Error('历史任务未固定模型，无法确认原执行模型；已保留结果，请选择外部 Agent 和具体模型新建分析')
      const crash = Object.hasOwn(body, 'resume_after_crash')
      if (crash) {
        checkCrashAttempt(task, body.resume_after_crash)
        assertRegisteredAcpProvider(runtime, task.provider)
        const saved = await readAcpBindings(task.data_root, task.run_id)
        const proof = await inspectSourceFirstAcpRecovery({ dataRoot: task.data_root, runId: task.run_id })
        task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
        checkCrashAttempt(task, body.resume_after_crash)
        const state = taskOperationState(tasks)
        if (!resume || task.workspace !== cwd || task.data_root !== actionDataRoot
          || !proof.can_resume || !saved?.owner?.active || saved.owner.pid !== task.host_process_id
          || saved.owner.attempt_id !== task.attempt_id
          || processPresence(task.host_process_id) !== 'absent' || !runtimeService(runtime, 'jobs')?.get
          || readJobSnapshot(runtime, task) || launchLocks.has(task.task_id)
          || state.stops.has(task.task_id) || state.deletions.has(task.task_id)) {
          throw new Error('无法确认原执行已退出，已取消自动恢复')
        }
        // Publish the loss before awaiting diagnostics. A stop received while
        // the log is being written must win the final check before launch.
        const message = '原宿主已退出，ACP Job 已丢失，旧执行已确认静止'
        task = await tasks.markInterrupted(task.task_id, message)
        await appendLaunchSafe(launchLogs, task.task_id, {
          stage: 'acp_job_reconcile', status: 'error', job_id: task.job_id, attempt_id: task.attempt_id,
          error_code: 'ACP_JOB_LOST', error: message,
        })
        checkCrashAttempt(task, body.resume_after_crash, true)
      }
      const resumeEligibility = await assessTaskResumeEligibility(runtime, task)
      if (task.run_id && !resume) throw new Error('task already has a Run; use resume to continue it')
      if (resume && !task.run_id) throw new Error('没有可继续的 Run')
      if (resume && !resumeEligibility.can_resume) throw new Error(resumeEligibility.resume_blocked_reason)
      const latest = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      if (crash) checkCrashAttempt(latest, body.resume_after_crash, true)
      if (latest.attempt_id !== task.attempt_id || latest.execution_status !== task.execution_status) throw new Error('任务执行状态已变化，请刷新后重试')
      const operationState = taskOperationState(tasks)
      if (operationState.stops.has(task.task_id) || operationState.deletions.has(task.task_id)) throw new Error('任务正在停止或删除，请等待操作完成')
      if (launchLocks.has(task.task_id)) throw new Error('task launch is already in progress')
      const releaseRepositories = reserveAnalysisRepositories(dataRootFor(task.workspace, actionDataRoot ?? task.data_root), task)
      launchLocks.add(task.task_id)
      const launch = { cancelled: false, submitted: false }
      operationState.launches.set(task.task_id, launch)
      const assertLaunchAllowed = () => { if (launch.cancelled) throw launchStoppedError() }
      await appendLaunchSafe(launchLogs, task.task_id, { stage: 'launch_requested', status: 'start', message: `${resume ? '继续分析' : '启动'}尝试 ${task.launch_attempts + 1}` })
      let preparedTask = task
      try {
        const selectedProvider = task.provider
        let selectedModel = null
        if (selectedProvider) {
          const providerOption = assertRegisteredAcpProvider(runtime, selectedProvider)
          await appendLaunchSafe(launchLogs, task.task_id, {
            stage: 'acp_provider_resolve', status: 'ok', provider: selectedProvider,
            configured_command: providerOption.command,
            resolved_command: providerOption.resolved_command ?? providerOption.command,
            launcher_kind: providerOption.launcher_kind
              ?? (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(providerOption.resolved_command ?? providerOption.command)
                ? 'windows-batch'
                : 'direct'),
          })
          assertLaunchAllowed()
          const agentModel = await requireAgentModel(runtime, { providerId: selectedProvider, cwd: task.workspace, model: task.agent_model })
          assertLaunchAllowed()
          preparedTask = await tasks.prepareProviderLaunch(task.task_id, selectedProvider, agentModel)
        }
        await appendLaunchSafe(launchLogs, task.task_id, { stage: 'task_prepare', status: 'ok' })
        assertLaunchAllowed()
        let launchedRun = null
        const launched = await launchAnalysisSession(api, {
          cwd,
          dataRoot: actionDataRoot ?? task.data_root,
          input: { ...task, provider_id: selectedProvider || null, agent_model: preparedTask.agent_model },
          model: selectedModel,
          resumeRunId: resume ? task.run_id : null,
          hostQuiescent: resume && (resumeEligibility.host_quiescent === true || task.workflow_version === 'source-first-v1' && Boolean(selectedProvider)),
          resumeOwnerSessionId: resume && !selectedProvider ? nativeOwnerBinding(task).owner_session_id : null,
        }, runner, async session => {
          await tasks.addConversation(task.task_id, { sessionId: session.session_id, title: `${task.title} · 分析`, kind: 'analysis' })
          assertLaunchAllowed()
        }, async event => {
          await launchLogs.append(task.task_id, { ...event, attempt_id: preparedTask.attempt_id })
        }, runtime, process.env, {
          assertLaunchAllowed,
          onSubmitted: () => { launch.submitted = true },
          attemptId: preparedTask.attempt_id,
          reviewBinding: { task_id: task.task_id, attempt_id: preparedTask.attempt_id },
          onReviewState: value => tasks.recordReview(task.task_id, value),
          onReviewWaiting: async message => {
            const current = await tasks.get(task.task_id)
            if (current.host_review) await tasks.recordReview(task.task_id, { ...current.host_review, status: 'waiting', summary: message })
          },
          onRunReady: async run => {
            launchedRun = run
            const bound = await tasks.bindRun(task.task_id, run.run_id, run.workflow_version)
            assertLaunchAllowed()
            if (!resume && selectedProvider && supportsHostReview(bound)) await tasks.recordReview(task.task_id, {
              task_id: task.task_id, attempt_id: preparedTask.attempt_id, run_id: run.run_id, data_root: bound.data_root, status: 'pending',
            })
            return bound
          },
          onOwnerReady: async ({ ownerSessionId }) => {
            const bound = await tasks.bindOwnerSession(task.task_id, {
              attemptId: preparedTask.attempt_id,
              ownerSessionId,
              runtimeInstanceId: hostInstanceId,
              hostProcessId: process.pid,
            })
            assertLaunchAllowed()
            try {
              await monitor.bindExecution(ownerSessionId, {
                run_id: launchedRun?.run_id ?? bound.run_id,
                data_root: bound.data_root,
                phase: 'PREPARING',
                analysis: { completed: 0, total: launchedRun?.workflow?.steps?.length ?? null, reworked: 0 },
              }, {
                dataRoot: bound.data_root,
                taskId: bound.task_id,
                attemptId: preparedTask.attempt_id,
              })
            } catch (error) {
              await appendLaunchSafe(launchLogs, task.task_id, {
                stage: 'monitor_bind', status: 'error', error,
                error_code: 'MONITOR_IDENTITY_CONFLICT', attempt_id: preparedTask.attempt_id,
              })
            }
            return bound
          },
          onJobCreated: async ({ jobId, ownerSessionId, jobStartedAt }) => {
            const bound = await tasks.bindJob(task.task_id, {
              jobId,
              provider: selectedProvider,
              ownerSessionId,
              attemptId: preparedTask.attempt_id,
              jobStartedAt,
            })
            if (launch.cancelled || bound.execution_status === 'stopping') {
              const error = new Error('PANGEA 分析已请求停止，ACP 尚未放行')
              error.code = 'PANGEA_STOP_REQUESTED'
              throw error
            }
            return bound
          },
          onAgentStarted: ({ agent_session_id, pid }) => tasks.bindAgentRuntime(task.task_id, {
            attemptId: preparedTask.attempt_id,
            agentSessionId: agent_session_id,
            processId: pid,
          }),
        })
        assertLaunchAllowed()
        await appendLaunchSafe(launchLogs, task.task_id, { stage: 'session_launch_complete', status: 'ok', session_id: launched.session_id, attempt_id: preparedTask.attempt_id })
        const updatedTask = await tasks.get(task.task_id)
        return json(res, 200, { ...launched, task: { ...updatedTask, ...await assessTaskResumeEligibility(runtime, updatedTask) } })
      } catch (error) {
        await appendLaunchSafe(launchLogs, task.task_id, {
          stage: 'launch_failed', status: 'error', error,
          error_code: typeof error?.code === 'string' ? error.code : 'LAUNCH_FAILED',
          attempt_id: preparedTask.attempt_id,
        })
        const latest = await tasks.get(task.task_id)
        if (launch.cancelled || latest?.execution_status === 'stopping' || error?.code === 'PANGEA_STOP_REQUESTED') {
          // Any creation/prompt RPC that was already in flight has now returned.
          // Release its gate before rechecking the exact executions, so a stop
          // issued before the Run/session existed cannot be lost.
          launchLocks.delete(task.task_id)
          const previousStop = operationState.stops.get(task.task_id)
          if (previousStop) await previousStop.catch(() => {})
          await requestTaskStop({ api, tasks, task: await tasks.get(task.task_id), launchLocks, launchLogs, runtime, runner })
        } else {
          await tasks.markLaunchFailed(
            task.task_id,
            error instanceof Error ? error.message : String(error),
            typeof error?.code === 'string' ? error.code : 'LAUNCH_FAILED',
          )
        }
        throw error
      } finally {
        releaseRepositories()
        launchLocks.delete(task.task_id)
        if (operationState.launches.get(task.task_id) === launch) operationState.launches.delete(task.task_id)
      }
    }
    if (body.action === 'task-conversation-create') {
      const task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : `${task.title} · 新会话`
      const created = await createTaskConversation(api, { cwd, title })
      const updated = await tasks.addConversation(task.task_id, { sessionId: created.session_id, title })
      return json(res, 200, { ...created, task: updated })
    }
    if (body.action === 'task-conversation-activate') {
      requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      const task = await tasks.activateConversation(body.task_id, body.conversation_id)
      return json(res, 200, { status: 'ok', task })
    }
    if (body.action === 'deliver-current') {
      const task = requireWorkspaceTask(await tasks.get(body.task_id), cwd, body.task_id)
      if (!task.run_id || task.run_id !== body.run_id) throw new Error('交付请求与当前任务 Run 不一致')
      if (launchLocks.has(task.task_id)) throw new Error('当前任务仍在启动，请等待启动完成')
      const current = await runner({ cwd: workspaceRoot(cwd), args: ['runs', 'get', '--data-root', task.data_root, '--run-id', task.run_id] })
      if (current.stage !== 'closing' || current.workflow_version !== 'source-first-v1') throw new Error('当前 Run 不在定向修正阶段')
      // The serialized stop drains in-flight result mutations and closes write
      // admission first. Cancel exact workers before rendering the saved revision.
      await stopAnalysisRun({ cwd, dataRoot: task.data_root, runId: task.run_id, runner })
      await stopSourceFirstAcpRun({ dataRoot: task.data_root, runId: task.run_id })
      await interruptSourceFirstChildren({ dataRoot: task.data_root, runId: task.run_id })
      if (task.job_id) {
        const owner = jobOwner(task)
        const jobs = runtimeService(runtime, 'jobs')
        const issue = jobIdentityIssue(task, jobs?.get?.(task.job_id, owner))
        if (issue) throw new Error(issue)
        await jobs.kill(task.job_id, owner, '用户结束修正并交付当前结果')
        const settled = await jobs.wait(task.job_id, 30000, owner)
        if (!['completed', 'failed', 'killed'].includes(settled.status)) throw new Error('停止请求已保存，worker 尚未确认结束；可稍后再次交付')
      }
      const analysis = [...task.conversations].reverse().find(item => item.kind === 'analysis')
      if (analysis) apiValue(await api.sessions.cancel(rpc({ sessionId: analysis.session_id })))
      const run = await runner({ cwd: workspaceRoot(cwd), args: ['runs', 'deliver-current', '--data-root', task.data_root, '--run-id', task.run_id] })
      await tasks.reconcileRuns([run], { dataRoot: task.data_root })
      return json(res, 200, { status: 'ok', run, task: await tasks.get(task.task_id) })
    }
    if (body.action === 'stop' || body.action === 'task-delete') {
      let requestedTask = body.task_id ? await tasks.get(body.task_id) : null
      const pendingDeletion = body.task_id ? taskOperationState(tasks).deletions.get(body.task_id) : null
      if (pendingDeletion) {
        await pendingDeletion
        requestedTask = await tasks.get(body.task_id)
      }
      if (!body.task_id && body.action === 'stop' && body.run_id) {
        const root = dataRootFor(workspaceRoot(cwd), actionDataRoot)
        requestedTask = await tasks.getByRun(body.run_id, { dataRoot: root })
        if (!requestedTask) {
          // Historical Runs may predate task records. Keep their explicit
          // stop operation, without guessing an owner session or inventing a
          // task/terminal execution record from the Run's lifecycle flag.
          const stopped = await stopAnalysisRun({ cwd, dataRoot: root, runId: body.run_id, runner })
          const drained = await stopSourceFirstAcpRun({ dataRoot: root, runId: body.run_id })
          await interruptSourceFirstChildren({ dataRoot: root, runId: body.run_id })
          return json(res, 200, { ...stopped, status: drained ? 'ok' : 'stopping', stop_confirmed: drained,
            stopping: !drained, task: null, run_stop: { status: 'ok', error: null },
            error: drained ? null : 'Run 已停止接收结果，但没有关联任务可核验原执行状态；未宣称会话或工具已停止' })
        }
      }
      if (!body.task_id && !requestedTask) throw new Error('task_id is required')
      const task = requireWorkspaceTask(requestedTask, cwd, body.task_id ?? requestedTask?.task_id, { allowDeleted: body.action === 'task-delete' })
      if (body.run_id != null && body.run_id !== task.run_id) throw new Error('停止/删除请求与当前任务 Run 不一致')
      if (body.attempt_id != null && body.attempt_id !== task.attempt_id) throw new Error('任务已进入新的执行代次，请刷新后重新操作')
      if (actionDataRoot && !sameDirectoryEntity(dataRootFor(workspaceRoot(cwd), actionDataRoot), task.data_root)) {
        throw new Error('停止/删除请求与当前任务的数据目录不一致')
      }
      const preserved = ['runs', 'reports', 'conversations', 'logs']
      if (Number.isFinite(task.deleted_at)) return json(res, 200, { status: 'ok', deleted: true, task_id: task.task_id, task, preserved })
      const result = await waitForTaskStop(requestTaskStop({ api, tasks, task, launchLocks, launchLogs, runtime, runner }), tasks, task.task_id)
      if (body.action === 'task-delete') {
        if (!result.stop_confirmed) return json(res, 200, { ...result, deleted: false, task_id: task.task_id })
        // No await between checking the launch gate and starting the durable
        // tombstone: task-start also checks the mutation gate below.
        const state = taskOperationState(tasks)
        if (launchLocks.has(task.task_id)) throw new Error('任务已重新启动，请刷新后再次删除')
        const deletion = state.deletions.get(task.task_id) ?? tasks.softDelete(task.task_id)
        state.deletions.set(task.task_id, deletion)
        try {
          const removed = await deletion
          await appendLaunchSafe(launchLogs, task.task_id, { stage: 'task_deleted', status: 'ok', message: '任务已从列表移除；Run、报告、会话和日志已保留' })
          return json(res, 200, { ...result, status: 'ok', deleted: true, task_id: task.task_id, task: removed, preserved })
        } finally { if (state.deletions.get(task.task_id) === deletion) state.deletions.delete(task.task_id) }
      }
      return json(res, 200, { ...result, task: { ...result.task, ...await assessTaskResumeEligibility(runtime, result.task) } })
    }
    return json(res, 400, { status: 'error', error: 'unsupported-action' })
  } catch (error) {
    return json(res, error.statusCode ?? 400, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

export async function repositoryRouteHandler(req, res, runner = runPangea) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  const url = new URL(req.url ?? REPOSITORY_API_PATH, 'http://localhost')
  const cwd = url.searchParams.get('cwd') ?? process.env.PANGEA_WORKSPACE_ROOT ?? undefined
  const explicitDataRoot = url.searchParams.get('data_root') ?? undefined
  try {
    const dataRoot = dataRootFor(workspaceRoot(cwd), explicitDataRoot ?? process.env.PANGEA_DATA_ROOT)
    if (req.method === 'GET' && url.searchParams.get('view') === 'tree') return json(res, 200, await scopeTree({ dataRoot, ...Object.fromEntries(url.searchParams) }))
    if (req.method === 'GET') return json(res, 200, await repositoryStatus(dataRoot, { forceRefresh: url.searchParams.get('fresh') === '1' }))
    if (req.method !== 'POST') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
    const body = await requestJson(req)
    if (body.action === 'reimport-repository') {
      const repository = await repositoryOperation(dataRoot, body.repository_name, () => reimportRepository({ dataRoot, repositoryId: body.repository_name, baseRef: body.base_ref }))
      invalidateRepositoryStatusCache(dataRoot)
      return json(res, 200, { status: 'ok', repository })
    }
    if (body.action === 'pull-lfs') {
      const sourcePath = (await readRepositorySettings(dataRoot, body.repository_name)).git_path
      const result = await repositoryOperation(dataRoot, body.repository_name, () => pullRepositoryLfs(dataRoot, body.repository_name, body), { sourcePath })
      invalidateRepositoryStatusCache(dataRoot)
      return json(res, 200, { status: 'ok', ...result })
    }
    if (body.action === 'cancel-import') return json(res, 200, { status: 'ok', ...await cancelRepositoryOperation(dataRoot, body.repository_name) })
    if (body.action === 'remote-branches') return json(res, 200, { status: 'ok', ...await discoverRemoteBranches(workspaceRoot(cwd), body.git_url) })
    if (body.action === 'repository-branches') return json(res, 200, { status: 'ok', ...await repositoryBranches(dataRoot, body.repository_name, body) })
    if (body.action === 'create-tracking-branch') {
      const sourcePath = body.git_path || (await readRepositorySettings(dataRoot, body.repository_name)).git_path
      const result = await repositoryOperation(dataRoot, body.repository_name, () => createTrackingBranch(dataRoot, body.repository_name, body), { sourcePath })
      invalidateRepositoryStatusCache(dataRoot)
      return json(res, 200, { status: 'ok', ...result })
    }
    if (body.action === 'inspect-source') return json(res, 200, { status: 'ok', source: await inspectSource(body.source_path) })
    if (body.action === 'configure-repository') {
      const settings = await repositoryOperation(dataRoot, body.repository_name, () => configureRepository(dataRoot, body.repository_name, body))
      invalidateRepositoryStatusCache(dataRoot)
      return json(res, 200, { status: 'ok', settings })
    }
    if (body.action === 'validate-scope') return json(res, 200, await validateScope({ ...body, dataRoot }))
    if (body.action === 'preview-test-tools') return json(res, 200, await previewTestTools({ ...body, dataRoot, cwd }, runner))
    if (body.action === 'preview-scope') return json(res, 200, await previewScope({ ...body, dataRoot, cwd }, runner))
    const imported = await repositoryOperation(dataRoot, body.repository_name, () => importRepository({
      dataRoot,
      sourcePath: body.source_path,
      repositoryId: body.repository_name, gitUrl: body.git_url, baseRef: body.base_ref, expectedCommit: body.expected_commit, pipelineUrl: body.pipeline_url,
      syncBranch: body.sync_branch, autoSync: body.auto_sync, restartUnconfirmed: body.restart_unconfirmed === true,
    }))
    invalidateRepositoryStatusCache(dataRoot)
    return json(res, 200, { status: 'ok', repository: imported })
  } catch (error) {
    return json(res, error.statusCode ?? 400, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

export async function acpSettingsRouteHandler(req, res, settings, runtime) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  try {
    if (req.method === 'GET') {
      if (new URL(req.url ?? ACP_SETTINGS_API_PATH, 'http://localhost').searchParams.get('view') === 'providers') {
        return json(res, 200, { status: 'ok', providers: agentProviders(runtime) })
      }
      const providers = acpProviderOptions()
      // An isolated host with unreadable runtime settings stays available for
      // repair. Do not re-parse the damaged file or echo its contents here.
      const repair = providers.some(p => !p.available && ['invalid_settings', 'invalid_provider'].includes(p.resolution_status))
      const config = repair ? {version:1, providers:Object.fromEntries(
        providers.filter(p => p.available).map(p => [p.id, {command:p.command, args:p.args}])
      )} : await settings.read()
      return json(res, 200, {
        status: 'ok',
        config,
        providers: providers.map(provider => ({
          ...provider,
          registered: Boolean(acpService(runtime)?.getProvider?.(provider.id)),
        })),
      })
    }
    if (req.method === 'POST') {
      const body = await requestJson(req)
      if (body.action === 'rediscover') {
        const service = acpService(runtime)
        if (!service?.refreshProviders) return json(res, 503, { status: 'error', error: '当前宿主无法重新检测外部 Agent，请重启 PANGEA。' })
        await service.refreshProviders()
        return json(res, 200, { status: 'ok', providers: agentProviders(runtime) })
      }
      if (body.action === 'models') {
        const controller = new AbortController()
        const disconnect = () => { if (!res.writableEnded) controller.abort(new Error('模型列表请求已取消')) }
        res.on('close', disconnect)
        try {
          const catalog = await discoverAgentModels(runtime, { providerId: body.provider_id, cwd: body.cwd, signal: controller.signal })
          return json(res, 200, { status: 'ok', ...catalog })
        } finally { res.removeListener('close', disconnect) }
      }
      if (body.action === 'test') {
        const checks = acpProviderOptions().map(provider => {
          const registered = Boolean(acpService(runtime)?.getProvider?.(provider.id))
          const reasons = []
          if (!provider.available) reasons.push(provider.resolution_error ?? '启动命令不可用')
          if (!registered) reasons.push('Provider 未注册')
          return { id: provider.id, label: provider.label, ok: reasons.length === 0, registered, reasons }
        })
        return json(res, 200, { status: 'ok', checks })
      }
      if (body.action !== 'save') return json(res, 400, { status: 'error', error: 'unsupported-action' })
      const config = await settings.save(body.config)
      return json(res, 200, { status: 'ok', config, restart_required: true })
    }
    return json(res, 405, { status: 'error', error: 'method-not-allowed' })
  } catch (error) {
    return json(res, 400, { status: 'error', error: error instanceof Error ? error.message : String(error), diagnostics: error.diagnostics, diagnostic_log_path: error.diagnosticLogPath })
  }
}

function toolOutput() {
  return { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

const SOURCE_BINDING_PROPERTIES = {
  data_root: { type: 'string', minLength: 1, description: 'Graph 返回的当前 Run 数据根目录。' },
  run_id: { type: 'string', minLength: 1 },
  action_id: { type: 'string', minLength: 1 },
  task_id: { type: 'string', minLength: 1 },
}

function sourceCommandArgs(args, { includeTask = true } = {}) {
  const values = ['--data-root', args.data_root, '--run-id', args.run_id, '--action-id', args.action_id]
  if (includeTask) values.push('--task-id', args.task_id)
  return values
}

function optionalCommandArg(values, flag, value) {
  if (value === undefined || value === null || value === '') return
  values.push(flag, String(value))
}

async function executeSourceFirst(exec, command, values) {
  return runSourceFirstCommand(workspaceCwd(exec), [command, ...values])
}

export function sourceFirstTools(ctx, execute = executeSourceFirst) {
  const binding = (required = ['data_root', 'run_id', 'action_id', 'task_id']) => ({
    type: 'object',
    additionalProperties: false,
    required,
    properties: SOURCE_BINDING_PROPERTIES,
  })
  return [
    ctx.tools.register({
      name: 'pangea_task_open',
      description: '读取当前已绑定任务；prepare_source=true 同时准备授权范围内的冻结源码原文。pending_reads 必须继续读取，完整交付不代表语义正确。',
      parameters: { ...binding(), properties: { ...SOURCE_BINDING_PROPERTIES, prepare_source: { type: 'boolean' } } },
      async execute(args, exec) {
        return execute(exec, 'task-open', [...sourceCommandArgs(args), ...(args.prepare_source === true ? ['--prepare-source'] : [])])
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_input_read',
      description: '按 input_id 分页读取当前 task 明确授权的冻结资料或方法论。',
      parameters: { ...binding(), required: [...binding().required, 'input_id'], properties: { ...SOURCE_BINDING_PROPERTIES, input_id: { type: 'string', minLength: 1 }, cursor: { type: 'string' }, max_chars: { type: 'integer', minimum: 1, maximum: 24000 } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--input-id', args.input_id]
        optionalCommandArg(values, '--cursor', args.cursor)
        optionalCommandArg(values, '--max-chars', args.max_chars)
        return execute(exec, 'input-read', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_action_next',
      description: '读取当前明确 Run 的待处理 action。只把 Graph 返回的 exact action_id 交给 bind/settle，不根据顺序或单元名猜测。',
      parameters: { type: 'object', additionalProperties: false, required: ['data_root', 'run_id'], properties: { data_root: SOURCE_BINDING_PROPERTIES.data_root, run_id: SOURCE_BINDING_PROPERTIES.run_id, limit: { type: 'integer', minimum: 1, maximum: 8 } } },
      async execute(args, exec) {
        const values = ['--data-root', args.data_root, '--run-id', args.run_id]
        optionalCommandArg(values, '--limit', args.limit)
        return execute(exec, 'adapter', ['next', ...values])
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_action_bind',
      description: '把一个 Graph action 绑定到当前真实 Agent task。continue_agent 只能回显并复用 Graph 已记录的原 task_id。',
      parameters: binding(),
      async execute(args, exec) {
        return execute(exec, 'adapter', ['bind', ...sourceCommandArgs(args)])
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_action_settle',
      description: '按 exact action_id 在一次调用内校验并推进当前 Run；不要先调用 validate，也不要把另一个 action 的通知当作当前 action。',
      parameters: binding(['data_root', 'run_id', 'action_id']),
      async execute(args, exec) {
        return execute(exec, 'adapter', ['settle', ...sourceCommandArgs(args, { includeTask: false })])
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_source_index',
      description: '按当前任务策略查看源码位置。repository-local-v1 可在已选仓库内浏览目录；repo_id+path 指向文件时读取稳定 region 坐标，补查不扩大主责。',
      parameters: { ...binding(), properties: { ...SOURCE_BINDING_PROPERTIES, repo_id: { type: 'string' }, path: { type: 'string' }, cursor: { type: 'string' }, page_size: { type: 'integer', minimum: 1, maximum: 200 } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args)]
        optionalCommandArg(values, '--repo-id', args.repo_id)
        optionalCommandArg(values, '--path', args.path)
        optionalCommandArg(values, '--cursor', args.cursor)
        optionalCommandArg(values, '--page-size', args.page_size)
        return execute(exec, 'source-index', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_source_read',
      description: '读取当前任务授权源码。repository-local-v1 允许在已选仓库内追查，首次读取补存到 Run；旧任务沿用冻结范围。整文件省略行范围；next_read 非空时复制整对象继续读取，保留宿主绑定。request_complete 仅表示本次范围交付完成。长行片段需拼接后阅读。',
      parameters: { ...binding(), required: [...binding().required, 'repo_id'], properties: { ...SOURCE_BINDING_PROPERTIES, repo_id: { type: 'string', minLength: 1 }, path: { type: 'string' }, region_id: { type: 'string' }, line_start: { type: 'integer', minimum: 1 }, line_end: { type: 'integer', minimum: 1 }, cursor: { type: 'string' }, max_lines: { type: 'integer', minimum: 1, maximum: 2000 }, view: { type: 'string', enum: ['legacy', 'compact', 'text'] }, page_token: { type: 'string' }, max_chars: { type: 'integer', minimum: 1 } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--repo-id', args.repo_id]
        for (const [flag, value] of [['--path', args.path], ['--region-id', args.region_id], ['--line-start', args.line_start], ['--line-end', args.line_end], ['--cursor', args.cursor], ['--max-lines', args.max_lines], ['--view', args.view ?? (args.cursor ? 'legacy' : 'text')], ['--page-token', args.page_token], ['--max-chars', args.max_chars]]) optionalCommandArg(values, flag, value)
        return execute(exec, 'source-read', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_source_search',
      description: '按当前 task 策略做字面搜索。repository-local-v1 可指定仓内目录，命中先保存再返回；旧任务仅限冻结范围。沿 next_cursor 续扫，注意 searched_scope、filters、failures 和 scan_complete；零命中不代表全仓不存在。',
      parameters: { ...binding(), required: [...binding().required, 'query'], properties: { ...SOURCE_BINDING_PROPERTIES, query: { type: 'string', minLength: 1 }, repo_id: { type: 'string' }, path: { type: 'string' }, cursor: { type: 'string' }, page_size: { type: 'integer', minimum: 1, maximum: 512 } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--query', args.query]
        for (const [flag, value] of [['--repo-id', args.repo_id], ['--path', args.path], ['--cursor', args.cursor], ['--page-size', args.page_size]]) optionalCommandArg(values, flag, value)
        return execute(exec, 'source-search', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_result_write',
      description: '向 Graph 创建的当前 task result_path 增量写入少量原文 records；body 原样保存，revision 冲突局部恢复。',
      parameters: { ...binding(), required: [...binding().required, 'expected_revision', 'records'], properties: { ...SOURCE_BINDING_PROPERTIES, expected_revision: { type: 'integer', minimum: 0 }, records: { type: 'array', minItems: 1 }, request_id: { type: 'string' } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--expected-revision', String(args.expected_revision), '--records', JSON.stringify(args.records)]
        optionalCommandArg(values, '--request-id', args.request_id)
        return execute(exec, 'result-write', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_result_supersede',
      description: '替换当前 active 原记录并保留历史。普通文字正文（含 JSON 序列化字符串）优先单条完整替换：target_record_ids 填原记录 ID，replacement={kind,body,evidence,relates_to} 保留有效内容与证据；后续修改使用 created_records 的新 ID。结构化对象局部修订使用 edits，path 指向文本、old 唯一匹配。匹配失败交回同一 worker 修正参数。',
      parameters: { ...binding(), required: [...binding().required, 'expected_revision', 'target_record_ids'], properties: {
        ...SOURCE_BINDING_PROPERTIES, expected_revision: { type: 'integer', minimum: 0 },
        target_record_ids: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string', pattern: '^rec-[0-9]{6}$' } },
        replacement: { type: 'object', required: ['body'], properties: { kind: { type: 'string' }, body: {}, evidence: { type: 'array' }, relates_to: { type: 'array' } } },
        edits: { type: 'array', minItems: 1, items: { type: 'object', required: ['path', 'old', 'new'], properties: {
          path: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'integer', minimum: 0 }] } },
          old: { type: 'string', minLength: 1 }, new: { type: 'string' },
        } } }, request_id: { type: 'string' },
      } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--expected-revision', String(args.expected_revision), '--target-record-ids', JSON.stringify(args.target_record_ids)]
        if (args.replacement !== undefined) values.push('--replacement', JSON.stringify(args.replacement))
        if (args.edits !== undefined) values.push('--edits', JSON.stringify(args.edits))
        optionalCommandArg(values, '--request-id', args.request_id)
        return execute(exec, 'result-supersede', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_result_read',
      description: '读取当前 task 已保存的原文 records、revision 和 completion；不从其他 Run 或结果路径兜底。',
      parameters: { ...binding(), properties: { ...SOURCE_BINDING_PROPERTIES, record_id: { type: 'string' }, cursor: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 500 } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args)]
        for (const [flag, value] of [['--record-id', args.record_id], ['--cursor', args.cursor], ['--limit', args.limit]]) optionalCommandArg(values, flag, value)
        return execute(exec, 'result-read', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_result_repair',
      description: '仅当当前唯一结果外壳不可读取时，由同一已绑定 worker 使用诊断 sha256 重发自己的 records；可读结果不会被覆盖。',
      parameters: { ...binding(), required: [...binding().required, 'expected_sha256', 'records'], properties: { ...SOURCE_BINDING_PROPERTIES, expected_sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' }, records: { type: 'array' } } },
      async execute(args, exec) {
        return execute(exec, 'result-repair', [
          ...sourceCommandArgs(args),
          '--expected-sha256', args.expected_sha256,
          '--records', JSON.stringify(args.records),
        ])
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_comparison_read',
      description: 'comparison Reviewer 的只读输入。必须使用 Graph 给出的 opaque version_set_id，只能读取被锁定的 accepted analysis 与 independent review 版本。',
      parameters: { ...binding(), required: [...binding().required, 'version_set_id'], properties: { ...SOURCE_BINDING_PROPERTIES, version_set_id: { type: 'string', minLength: 1 }, unit_id: { type: 'string' }, cursor: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 500 } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--version-set-id', args.version_set_id]
        for (const [flag, value] of [['--unit-id', args.unit_id], ['--cursor', args.cursor], ['--limit', args.limit]]) optionalCommandArg(values, flag, value)
        return execute(exec, 'comparison-read', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_plan_write',
      description: '保存 Planning Agent 的一个原文单元计划。新建由程序分配 unit_id；更新只能复用已返回的 unit_id，并返回 owned region 完整性诊断。',
      parameters: {
        ...binding(),
        required: [...binding().required, 'expected_revision', 'unit'],
        properties: {
          ...SOURCE_BINDING_PROPERTIES,
          expected_revision: { type: 'integer', minimum: 0 },
          unit: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'purpose'],
            properties: {
              unit_id: { type: 'string', minLength: 1 },
              title: { type: 'string', minLength: 1 },
              purpose: { type: 'string', minLength: 1 },
              owned_regions: { type: 'array', items: { type: 'string', minLength: 1 } },
              owned_files: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['repo_id', 'path'], properties: { repo_id: { type: 'string' }, path: { type: 'string' } } } },
              context_regions: { type: 'array', items: { type: 'string', minLength: 1 } },
              context_files: { type: 'array', items: { type: 'string', minLength: 1 } },
              coverage_ids: { type: 'array', items: { type: 'string', minLength: 1 } },
              asset_item_ids: { type: 'array', items: { type: 'string', minLength: 1 } },
              mechanism_ids: { type: 'array', items: { type: 'string', minLength: 1 } },
            },
          },
          request_id: { type: 'string' },
        },
      },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--expected-revision', String(args.expected_revision), '--unit', JSON.stringify(args.unit)]
        optionalCommandArg(values, '--request-id', args.request_id)
        return execute(exec, 'plan-write', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_work_finish',
      description: '提交当前 result revision 的 Agent 完成声明；不按字数、关键词或字段数量判断内容质量。',
      parameters: { ...binding(), required: [...binding().required, 'revision'], properties: { ...SOURCE_BINDING_PROPERTIES, revision: { type: 'integer', minimum: 0 }, complete: { type: 'boolean' }, note: { type: 'string' }, request_id: { type: 'string' } } },
      async execute(args, exec) {
        const values = [...sourceCommandArgs(args), '--revision', String(args.revision)]
        if (args.complete === false) values.push('--no-complete')
        optionalCommandArg(values, '--note', args.note)
        optionalCommandArg(values, '--request-id', args.request_id)
        return execute(exec, 'work-finish', values)
      },
      output: toolOutput(),
    }),
    ctx.tools.register({
      name: 'pangea_review_decide',
      description: '保存 Reviewer 的原文决定；仅 disposition 和 comparison version_set_id 用于确定性路由，其余语义字段不受 Python 重写。',
      parameters: {
        ...binding(),
        required: [...binding().required, 'expected_revision', 'decision'],
        properties: {
          ...SOURCE_BINDING_PROPERTIES,
          expected_revision: { type: 'integer', minimum: 0 },
          decision: {
            type: 'object',
            additionalProperties: false,
            required: ['version_set_id', 'disposition', 'summary'],
            properties: {
              version_set_id: { type: 'string', minLength: 1 },
              disposition: { type: 'string', enum: ['pass', 'unresolved', 'finding'] },
              summary: { type: 'string' },
              finding_keys: { type: 'array', items: { type: 'string' } },
              closure_units: { type: 'array', items: { type: 'string' } },
              body: {},
            },
          },
          request_id: { type: 'string' },
        },
      },
      async execute(args, exec) {
        if (!MODEL_REVIEW_ENABLED) throw Object.assign(new Error('模型审核暂不执行'), { code: 'MODEL_REVIEW_DISABLED' })
        const values = [...sourceCommandArgs(args), '--expected-revision', String(args.expected_revision), '--decision', JSON.stringify(args.decision)]
        optionalCommandArg(values, '--request-id', args.request_id)
        return execute(exec, 'review-decide', values)
      },
      output: toolOutput(),
    }),
  ]
}

// A workspace, session title or selected model cannot distinguish a discussion
// from the owner of an analysis. Only a live task's saved binding can do that.
export async function isDiscussionSession(tasks, sessionId) {
  if (typeof sessionId !== 'string' || !sessionId) return false
  const task = await tasks.getBySession(sessionId)
  return task?.deleted_at === null &&
    task.conversations.some(item => item.session_id === sessionId && item.kind === 'assistant')
}

// Resolve scope from the assistant session. No tool argument can select a
// workspace, install an adapter, change the binding or start a second attempt.
export function buildTool(tasks, pipelines) {
  return {
    name: 'pangea_intranet_build',
    description: '在本次分析的讨论中用 list 查看已推送的打桩出包。仅在用户要求构建时用 start 和明确的出包编号启动。status 查询本地跟踪进度。构建成功不代表已部署或通过核验。',
    parameters: { type: 'object', additionalProperties: false, required: ['action'],
      properties: { action: { type: 'string', enum: ['list', 'start', 'status'] }, build_id: { type: 'string' } } },
    async execute(args, exec) {
      const session = exec?.agent?.session
      if (!session?.id || exec.agent.id !== session.id || session.header?.origin === 'subagent' ||
          !await isDiscussionSession(tasks, session.id)) throw new Error('仅当前分析的讨论助手可使用内网构建。')
      const owner = await tasks.getBySession(session.id)
      if (!owner?.run_id || owner.deleted_at !== null || !owner.data_root) throw new Error('当前讨论未关联分析任务。')
      const root = owner.data_root
      await pipelines.scope(root)
      // list/status are local reads. BuildAutomation checks allow_agent when
      // starting a build under its job lock and again before invoking the provider.
      const builds = (await pipelines.service.listBuilds(root)).filter(b => buildSkillRequest(b) &&
        b.items.some(item => item.run_id === owner.run_id))
      if (args.action === 'list') return { builds: builds.map(b => ({ build_id: b.id, created_at: b.created_at ?? null, task_count: b.items.length })) }
      const selected = builds.find(b => b.id === args.build_id)
      if (args.action === 'start' && selected?.items.some(i => i.run_id !== owner.run_id))
        throw new Error('跨分析的合成出包需在内网构建页面确认启动。')
      const item = selected?.items.find(i => i.run_id === owner.run_id)
      if (!item || !['start','status'].includes(args.action)) throw new Error('请指定本次分析关联的已推送出包编号。')
      const scope = { run_id: owner.run_id, task_id: item.task_id, build_id: args.build_id }
      const result = await pipelines.request(root, args.action === 'start'
        ? { ...scope, action: 'pipeline-start' } : { ...scope, view: 'pipeline-jobs' }, true)
      const job = result.job ?? result.jobs?.[0]
      if (!job) return { build_id: scope.build_id, state: 'not_started' }
      const summary = { build_id: job.build_id, state: job.state }
      for (const key of ['job_id', 'progress', 'registered', 'message']) {
        if (job[key] != null) summary[key] = job[key]
      }
      return summary
    },
    output: toolOutput(),
  }
}

export function apply(ctx, config = {}) {
  const api = dshControllers(ctx)
  const budget = config?.injectionBudget
  const faultInjection = new FaultInjectionService({
    budget,
    generate: createInjectionGenerator(ctx, { budget }),
    validateModel: options => requireAgentModel(ctx, options),
  })
  const monitor = createRuntimeMonitor()
  const disposeMonitor = monitor.start(ctx)
  const tasks = createTaskStore()
  ctx.on('pangea/is-discussion', sessionId => isDiscussionSession(tasks, sessionId))
  const pipelines = new BuildAutomation(ctx, faultInjection)
  ctx.on('pangea/build-guard', () => pipelines.guard())
  void pipelines.restore().catch(() => ctx.logger?.warn?.('自动构建记录尚不可用。'))
  registerUpdateParticipant(ctx, 'pipeline-jobs', () => pipelines.locks.size > 0 || pipelines.packages.active, () => pipelines.stop())
  const launchLogs = createLaunchLogStore()
  const acpSettings = createAcpSettingsStore()
  acpSettings.loadIntoEnvironment()
  const launchLocks = new Set()
  const environments = new EnvironmentStore()
  const switchProfiles = new SwitchProfileStore(environments)
  const topology = new ManualTopologyStore()
  const ssh = new PangeaSshRuntime(environments)
  const teamKnowledge = knowledgeHubFromEnv()
  const knowledge = teamKnowledgeHandler(ctx, teamKnowledge)
  registerUpdateParticipant(ctx, 'team-knowledge', knowledge.busy, knowledge.stop)
  const liveVerification = new LiveVerificationService({
    resolveBuildPackage: (dataRoot, receipt) => pipelines.resolveBuildPackage(dataRoot, receipt),
    withVerifiedBuildPackage: (root, receipt, consume) => pipelines.withVerifiedBuildPackage(root, receipt, consume),
    teamKnowledge,
    environments, topology,
    ssh,
    caseSemantics: configuredCaseSemantics(),
    runWorker: createLiveVerificationRunner(ctx),
    learnSkills: createLiveSkillLearner(ctx),
    validateModel: options => requireAgentModel(ctx, options),
  })
  pipelines.verifications = liveVerification
  const sshMcp = createSshMcpGateway(ctx, environments, ssh, liveVerification)
  ctx.on('pangea/ssh-mcp', sshMcp.bind)
  registerUpdateParticipant(ctx, 'repository-operations', repositoryOperationsBusy, stopRepositoryOperations)
  registerUpdateParticipant(ctx, 'fault-injection', () => faultInjection.busy(), () => faultInjection.dispose())
  registerUpdateParticipant(ctx, 'live-verification', () => liveVerification.busy(), () => liveVerification.dispose())
  registerUpdateParticipant(ctx, 'companion', () => companionUpdateBusy({
    operations: taskOperationState(tasks), launchLocks, sourceFirstBusy: sourceFirstAcpUpdateBusy,
    ssh,
  }), async () => {
    // Cancel the pending launches before awaiting persistence or stop requests.
    const operations = taskOperationState(tasks)
    for (const launch of operations.launches.values()) launch.cancelled = true
    const pending = (await tasks.list()).filter(task =>
      ['starting', 'running', 'stopping'].includes(task.execution_status)
      || ['preparing', 'running', 'needs_attention'].includes(task.status))
    const results = await Promise.allSettled(pending.map(task => requestTaskStop({
      api, tasks, task, launchLocks, launchLogs, runtime: ctx, runner: runPangea,
    })))
    await sshMcp.dispose()
    await liveVerification.dispose()
    await ssh.dispose()
    const failures = results.filter(result => result.status === 'rejected' || !result.value.stop_confirmed)
    if (failures.length) throw new Error(`部分分析任务停止尚未确认：${failures.map(result =>
      result.status === 'rejected' ? result.reason?.message : result.value.error).join('；')}`)
  })

  const toolDisposers = [ctx.tools.register({
    name: 'pangea_run_create',
    description: '创建 source-first PANGEA Run：Graph 冻结源码索引、结果外壳、task/action/result 绑定，并返回第一批待派发 action。',
    parameters: RUN_CREATE_PARAMETERS,
    async execute(args, exec) {
      requireCurrentAnalysisInputs(args)
      const result = await createRun(workspaceCwd(exec), {
        ...args,
        ...(args.related_repositories?.length ? { analysis_profile: SCENE_PROFILE } : {}),
        source_investigation_policy: 'repository-local-v1',
        effective_context_budget: args.effective_context_budget ?? 250000,
      })
      if (result?.workflow_version !== 'source-first-v1') {
        throw new Error('PANGEA 新 Run 未返回 source-first-v1，拒绝进入 DSH 派发流程')
      }
      return { ...result, data_root: result.data_root ?? resolvedDataRoot(exec, args.data_root) }
    },
    output: toolOutput(),
  }), ctx.tools.register({
    name: 'pangea_run_resume',
    description: '按明确 run_id 恢复 source-first Run 的待执行 action；不扫描、猜测或重建历史 task。',
    parameters: RUN_RESUME_PARAMETERS,
    async execute(args, exec) {
      const dataRoot = resolvedDataRoot(exec, args.data_root)
      const values = ['adapter', 'next', '--data-root', dataRoot, '--run-id', args.run_id]
      optionalCommandArg(values, '--limit', args.limit)
      const result = await runSourceFirstCommand(workspaceCwd(exec), values)
      if (result?.workflow_version !== 'source-first-v1') {
        throw new Error('历史 Run 缺少 source-first-v1 workflow_version，不能猜测恢复路径')
      }
      return { ...result, data_root: dataRoot }
    },
    output: toolOutput(),
  }), ctx.tools.register({
    name: 'pangea_status',
    description: '只读查看一个明确 run_id 的 PANGEA 阶段、质量状态、分析进度、结果数量和读取健康状态；不得用它扫描或猜测历史 Run。',
    parameters: STATUS_PARAMETERS,
    async execute(args, exec) {
      return companionSnapshot({ cwd: workspaceCwd(exec), dataRoot: args.data_root, runId: args.run_id })
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => renderStatus(value) },
  }), ...sourceFirstTools(ctx), ctx.tools.register(buildTool(tasks, pipelines))]

  const disposeStateRoute = ctx.webServer.register({ kind: 'exact', path: API_PATH, handler: (req, res) => stateRouteHandler(req, res, monitor, tasks, ctx, launchLogs) })
  const disposeSourceRoute = ctx.webServer.register({ kind: 'exact', path: SOURCE_API_PATH, handler: sourceRouteHandler })
  const disposeCaseReviewRoute = ctx.webServer.register({ kind: 'exact', path: CASE_REVIEW_API_PATH, handler: (req, res) => caseReviewRouteHandler(req, res) })
  const disposeFaultInjectionRoute = ctx.webServer.register({ kind: 'exact', path: FAULT_INJECTION_API_PATH, handler: (req, res) => faultInjectionRouteHandler(req, res, faultInjection, ctx, { pipelines }) })
  const disposeExportRoute = ctx.webServer.register({ kind: 'exact', path: EXPORT_API_PATH, handler: exportRouteHandler })
  const disposeDiagnosticBundleRoute = ctx.webServer.register({ kind: 'exact', path: DIAGNOSTIC_BUNDLE_API_PATH, handler: diagnosticBundleRouteHandler })
  const disposeLaunchLogRoute = ctx.webServer.register({ kind: 'exact', path: LAUNCH_LOG_API_PATH, handler: (req, res) => launchLogRouteHandler(req, res, launchLogs) })
  const disposeEnvironmentRoute = ctx.webServer.register({ kind: 'exact', path: ENVIRONMENT_API_PATH, handler: (req, res) => environmentRouteHandler(req, res, environments, ssh, liveVerification, switchProfiles) })
  const disposeTopologyRoute = ctx.webServer.register({ kind: 'exact', path: MANUAL_TOPOLOGY_API_PATH, handler: (req, res) => manualTopologyRouteHandler(req, res, topology, liveVerification, switchProfiles) })
  const disposeKnowledgeRoute = ctx.webServer.register({ kind: 'exact', path: '/api/pangea-companion/knowledge', handler: knowledge.handle })
  const disposeLiveVerificationRoute = ctx.webServer.register({ kind: 'exact', path: LIVE_VERIFICATION_API_PATH, handler: (req, res) => liveVerificationRouteHandler(req, res, liveVerification, faultInjection, ctx) })
  const disposeAcpSettingsRoute = ctx.webServer.register({ kind: 'exact', path: ACP_SETTINGS_API_PATH, handler: (req, res) => acpSettingsRouteHandler(req, res, acpSettings, ctx) })
  const jobs = ctx.jobs ?? ctx.get?.('jobs')
  const disposeJobController = jobs?.attachController?.('pangea-companion')
  const disposeJobDone = jobs?.events?.subscribe({ owners: 'scope' }, event => {
    if (event.type === 'settled' && event.job.owner) {
      void settleAcpTask(ctx, tasks, launchLogs, event.job, event.job.owner).catch(error => {
        ctx.logger?.warn?.('PANGEA Job 收尾失败 ' + event.job.id + ': ' + error.message)
      })
    }
  })
  const disposeArchitectureRoute = ctx.webServer.register({ kind: 'exact', path: '/api/pangea-companion/architecture-artifact', handler: (req, res) => architectureArtifactRoute(req, res, tasks) })
  const disposeWorkbenchRoute = ctx.webServer.register({ kind: 'exact', path: WORKBENCH_API_PATH, handler: (req, res) => workbenchRouteHandler(req, res, api, tasks, launchLocks, launchLogs, ctx, monitor) })
  const disposeRepositoryRoute = ctx.webServer.register({ kind: 'exact', path: REPOSITORY_API_PATH, handler: (req, res) => {
    if (req.method === 'POST') {
      try { updateAdmission(ctx)?.assertOpen() } catch (error) { return json(res, 409, { status: 'error', error: error.message }) }
    }
    return repositoryRouteHandler(req, res)
  } })
  ctx.effect?.(() => async () => {
    disposeRepositoryRoute()
    disposeArchitectureRoute()
    disposeWorkbenchRoute()
    knowledge.stop()
    teamKnowledge?.disconnect()
    disposeKnowledgeRoute()
    disposeLiveVerificationRoute()
    disposeAcpSettingsRoute()
    disposeEnvironmentRoute()
    disposeTopologyRoute()
    disposeLaunchLogRoute()
    disposeDiagnosticBundleRoute()
    disposeSourceRoute()
    disposeExportRoute()
    disposeCaseReviewRoute()
    disposeFaultInjectionRoute()
    await pipelines.stop()
    await sshMcp.dispose()
    await liveVerification.dispose()
    await faultInjection.dispose()
    disposeStateRoute()
    disposeJobDone?.()
    disposeJobController?.()
    for (const dispose of toolDisposers) dispose()
    await ssh.dispose()
    await tasks.flush()
    await disposeMonitor()
  }, 'dsh-pangea-companion: state, launch diagnostics, repositories, environments, and live verification')
}

export { companionSnapshot } from './reader.js'
export { parseEvidenceLocation, readEvidenceSnippet, resolveEvidenceFile } from './source.js'
export { createRuntimeMonitor, RuntimeMonitor } from './monitor.js'
export { createTaskStore, TaskStore } from './task-store.js'
export { createLaunchLogStore, LaunchLogStore } from './launch-log.js'
export { AcpSettingsStore, createAcpSettingsStore } from './acp-settings.js'
export { EnvironmentStore } from './execution/environment.js'
export { PangeaSshRuntime } from './execution/ssh.js'
export { LiveVerificationService } from './live-verification.js'
export { createRun, resumeRun, runAdapter, runSourceFirstCommand, runPangea, workspaceRoot } from './pangea-api.js'
export { launchAnalysisSession, normalizeRunInput, resumeAnalysisRun, stopAnalysisRun, workbenchSnapshot } from './workbench-api.js'
export { importRepository, normalizeRepositoryId, repositoryStatus } from './repositories/import.js'
export { deriveTaskResumeEligibility, reconcileAcpJobs, sessionFailure, settleAcpTask }
