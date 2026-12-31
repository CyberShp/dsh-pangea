import { requireAcpService } from './acp-runtime.js'
import { requireAgentModel, requireExternalAnalysisProvider } from './agent-models.js'
import { analysisOptions, reviewSettings, SCENE_PROFILE } from './analysis-scenes.js'
import path from 'node:path'
import { homeVerificationQueue } from './fault-injection-summary.js'
import { taskBelongsToWorkspace } from './task-ownership.js'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { attentionRequiredOutcome } from './acp-outcome.js'
import { createAnalysisReview, supportsHostReview, MODEL_REVIEW_ENABLED } from './analysis-review.js'
import { createSourceFirstAcpRun, sourceFirstStopReceiptHandler } from './source-first-acp.js'
import { normalizeIncrementalRequest } from './incremental-request.js'
import { normalizeFlowBaseline, readFlowMetadata } from './flow-baseline.js'

import { assertSourceFirstCapabilities, relatedRepositoryFields, supportsSourceFirst, assertCodetalksSkill, createRun, resumeRun, runCoverageCommand, runPangea, workspaceRoot } from './pangea-api.js'
import { resolveCoverageSkill } from './live-skill-library.js'
import { sourceFirstReportAvailable, summarizeRun } from './reader.js'
import { taskStatusFromRun } from './task-store.js'
import { compactToolLifecycle } from './launch-log.js'
import { updateAdmission } from './update-admission.js'

const DEFAULT_PAGE_SIZE = 20
const ACP_RUNTIME_CONFIG_ENV = 'PANGEA_ACP_RUNTIME_CONFIG'

const ACP_PROVIDER_DEFAULTS = [
  { id: 'pangea-nga', label: 'NGA', command: 'nga', args: ['acp', '--skip-safe-check'] },
  { id: 'pangea-codeagent', label: 'CodeAgent', command: 'codeagent', args: ['acp', '--skip-safe-check'] },
  { id: 'pangea-opencode', label: 'OpenCode', command: 'opencode', args: ['acp'] },
]
const ANALYSIS_SCENARIOS = new Set(['risk-analysis', 'branch-analysis', 'coverage-analysis', 'module-analysis', 'issue-regression', 'root-cause', 'special-risk', 'custom'])
const ANALYSIS_MODES = new Set(['speed', 'depth'])

function projectTrustArgs(providerId, args) {
  if (!['pangea-nga', 'pangea-codeagent'].includes(providerId)) return args
  const separator = args.indexOf('--')
  const options = separator < 0 ? args : args.slice(0, separator)
  const positional = separator < 0 ? [] : args.slice(separator)
  return [...options.filter(arg => arg !== '--skip-safe-check'), '--skip-safe-check', ...positional]
}

function configuredProviders(env) {
  const raw = env[ACP_RUNTIME_CONFIG_ENV]
  if (typeof raw !== 'string' || raw.trim() === '') return {}
  let parsed
  try { parsed = JSON.parse(raw) } catch (error) {
    throw new Error(`${ACP_RUNTIME_CONFIG_ENV} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
  if (parsed?.version !== 1 || !parsed.providers || typeof parsed.providers !== 'object' || Array.isArray(parsed.providers)) {
    throw new Error(`${ACP_RUNTIME_CONFIG_ENV} 必须包含 version=1 和 providers 对象`)
  }
  return parsed.providers
}

// External ACP agents are intentionally configured as commands rather than
// model routes.  This keeps credentials and process ownership in DSH.
export function acpProviderOptions(env = process.env) {
  const configured = configuredProviders(env)
  return ACP_PROVIDER_DEFAULTS.map(defaults => {
    const value = configured[defaults.id]
    if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) {
      throw new Error(`${defaults.id} 的 ACP 配置必须是对象`)
    }
    const command = typeof value?.command === 'string' && value.command.trim() ? value.command.trim() : defaults.command
    const args = value?.args === undefined ? defaults.args : value.args
    if (!Array.isArray(args) || args.some(item => typeof item !== 'string' || !item.trim())) {
      throw new Error(`${defaults.id} 的 args 必须是非空字符串数组`)
    }
    return {
      ...defaults,
      command,
      args: projectTrustArgs(defaults.id, [...args]),
      configured: value !== undefined,
      resolved_command: typeof value?.resolved_command === 'string' && value.resolved_command.trim() ? value.resolved_command.trim() : null,
      available: value?.available !== false,
      resolution_status: typeof value?.resolution_status === 'string' ? value.resolution_status : null,
      resolution_error: typeof value?.resolution_error === 'string' ? value.resolution_error : null,
      version: typeof value?.version === 'string' ? value.version : null,
      version_status: typeof value?.version_status === 'string' ? value.version_status : null,
      version_error: typeof value?.version_error === 'string' ? value.version_error : null,
      login_status: typeof value?.login_status === 'string' ? value.login_status : null,
      launcher_kind: typeof value?.launcher_kind === 'string' ? value.launcher_kind : null,
    }
  })
}

export function validateAcpRuntimeConfig(value) {
  const encoded = JSON.stringify(value)
  const providers = acpProviderOptions({ ...process.env, [ACP_RUNTIME_CONFIG_ENV]: encoded })
  const validated = JSON.parse(encoded)
  for (const provider of providers) {
    if (provider.configured && ['pangea-nga', 'pangea-codeagent'].includes(provider.id)) {
      validated.providers[provider.id].args = provider.args
    }
  }
  return validated
}

export function acpProviderOption(providerId, env = process.env) {
  const id = typeof providerId === 'string' ? providerId.trim() : ''
  if (id === 'pangea-claude-code' || id === 'claude-code') {
    throw new Error('Claude Code 支持已移除，历史任务和结果仍保留。请改选 NGA、CodeAgent 或 OpenCode 后重新发起任务。')
  }
  return acpProviderOptions(env).find(provider => provider.id === id) ?? null
}

function rpc(payload) {
  return { rpcId: `pangea-workbench-${Date.now()}-${Math.random()}`, payload }
}

function apiValue(response) {
  if (!response?.result?.ok) {
    throw new Error(response?.result?.error?.message ?? 'DSH API request failed')
  }
  return response.result.value
}

function valueAtPath(value, path) {
  let current = value
  for (const segment of Array.isArray(path) ? path : []) {
    if (!current || typeof current !== 'object' || !Object.hasOwn(current, segment)) return undefined
    current = current[segment]
  }
  return current
}

function modelRoute(value) {
  const provider = typeof value?.provider === 'string' ? value.provider.trim() : ''
  const model = typeof value?.model === 'string' ? value.model.trim() : ''
  const reasoningEffort = typeof value?.reasoning_effort === 'string' ? value.reasoning_effort.trim() : ''
  if (!provider || !model) return null
  return { provider, model, ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}) }
}

export async function internalModelOptions(api) {
  const [providerValue, modelValue, settingsValue] = await Promise.all([
    api.llm.providers(rpc({})),
    api.llm.models(rpc({})),
    api.settings.describe(rpc({})),
  ]).then(values => values.map(apiValue))
  const namespaces = new Map((settingsValue.namespaces ?? []).map(item => [item.ns, item]))
  // `declared` distinguishes adapter-known routes from hand-declared ones; it does not indicate whether a route can run.
  const providers = (providerValue.providers ?? []).filter(item => item.active === true)
  const providerRows = providers.map(entry => {
    const namespace = namespaces.get(entry.settingsNs)
    const profile = valueAtPath(namespace?.value, entry.settingsPath)
    const apiKeyEnv = typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv.trim()
      ? profile.apiKeyEnv.trim()
      : null
    return { entry, apiKeyEnv }
  })
  const refs = [...new Set(providerRows.map(item => item.apiKeyEnv).filter(Boolean))]
  const credentials = refs.length > 0
    ? apiValue(await api.credentials.describe(rpc({ refs }))).credentials ?? {}
    : {}
  const groups = new Map((modelValue.groups ?? []).map(group => [group.id, group]))
  const options = []
  for (const { entry, apiKeyEnv } of providerRows) {
    const credentialConfigured = apiKeyEnv === null
      || credentials[apiKeyEnv]?.configured === true
      || (typeof process.env[apiKeyEnv] === 'string' && process.env[apiKeyEnv].trim() !== '')
    for (const model of groups.get(entry.provider)?.models ?? []) {
      options.push({
        provider: entry.provider,
        provider_name: entry.displayName,
        model: model.id,
        model_name: model.name,
        reasoning: model.reasoning ?? entry.reasoning ?? null,
        credential_configured: credentialConfigured,
        route_class: 'configured-internal',
      })
    }
  }
  return { models: options, failures: modelValue.failures ?? [] }
}

export async function requireInternalModel(api, value) {
  const selected = modelRoute(value)
  if (!selected) throw new Error('请选择一个已配置的内部模型')
  const catalog = await internalModelOptions(api)
  const option = catalog.models.find(item => item.provider === selected.provider && item.model === selected.model)
  if (!option) throw new Error(`所选模型不属于当前已配置的内部模型：${selected.provider}/${selected.model}`)
  if (!option.credential_configured) throw new Error(`所选内部模型尚未配置凭证：${selected.provider}/${selected.model}`)
  if (selected.reasoning_effort) {
    const efforts = option.reasoning?.efforts ?? []
    if (!efforts.some(item => item.id === selected.reasoning_effort)) {
      throw new Error(`所选模型不支持推理级别：${selected.reasoning_effort}`)
    }
  }
  return { ...selected, route_class: option.route_class }
}

function dataRootFor(root, explicit) {
  if (typeof explicit === 'string' && explicit.trim() !== '') {
    return path.isAbsolute(explicit) ? path.resolve(explicit) : path.resolve(root, explicit)
  }
  return path.join(root, 'pangea-data')
}

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isInteger(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : fallback
}

function stringList(value) {
  return Array.isArray(value)
    ? [...new Set(value.map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean))]
    : []
}

function normalizeAnalysisInput(value, capabilities, allowEmptySourceScope, resume = false) {
  const semantic = supportsSourceFirst(capabilities)
  if (value?.flow_baseline != null && (!semantic || !capabilities.source_first?.contract_fields?.includes('flow_baseline'))) {
    throw new Error('当前分析引擎不支持流程基线，请更新配套组件')
  }
  if (value?.flow_baseline != null && value.analysis_profile !== SCENE_PROFILE) throw new Error('流程基线仅支持当前业务分析场景版本，请新建分析')
  if (value?.incremental_request != null && (!semantic || !capabilities.source_first?.contract_fields?.includes('incremental_request'))) {
    throw new Error('当前分析引擎不支持定向补充或变更分析，请更新配套组件')
  }
  if (value?.source_investigation_policy != null) {
    if (value.source_investigation_policy !== 'repository-local-v1') throw new Error('不支持的源码调查策略')
    if (!semantic || !capabilities.source_first?.contract_fields?.includes('source_investigation_policy')) throw new Error('当前分析引擎不支持仓内追查，请更新配套组件')
  }
  if (semantic) assertSourceFirstCapabilities(capabilities)
  else {
    assertCodetalksSkill(capabilities)
    const rejected = ['focus', 'test_case_examples', 'context_scope'].filter(key => Object.hasOwn(value ?? {}, key))
    if (rejected.length && !value?.task_id) throw new Error(`新建分析不支持字段：${rejected.join(', ')}`)
  }
  const repository = typeof value?.repository === 'string' ? value.repository.trim() : ''
  const target = typeof value?.target === 'string' ? value.target.trim() : ''
  const scenario = typeof value?.scenario === 'string' && value.scenario.trim() ? value.scenario.trim() : 'module-analysis'
  const mode = typeof value?.mode === 'string' && value.mode.trim() ? value.mode.trim() : 'depth'
  const review = reviewSettings(value, capabilities)
  const objective = value?.objective
  if (semantic) {
    const options = analysisOptions(capabilities, value?.analysis_profile)
    if (objective != null && !options.objectives?.includes(objective)) throw new Error('当前分析引擎不支持所选分析目标')
    if (!options.scenarios?.includes(scenario) || !options.modes?.includes(mode)) throw new Error('当前分析引擎不支持所选场景或模式，请更新配套组件或选择已支持的设置')
    if (value?.coverage_input != null && options.coverage_input !== true) throw new Error('当前分析引擎不支持独立覆盖率输入，请通过分析资产选择 Coverage')
  }
  const sourceScope = stringList(value?.source_scope)
  if (!repository) throw new Error('repository is required')
  if (!target) throw new Error('target is required')
  if (!ANALYSIS_SCENARIOS.has(scenario)) throw new Error(`不支持的分析场景：${scenario}`)
  if (!ANALYSIS_MODES.has(mode)) throw new Error(`不支持的分析模式：${mode}`)
  if (sourceScope.length === 0 && !allowEmptySourceScope && scenario !== 'coverage-analysis') {
    throw new Error('source_scope must contain at least one path')
  }
  if (Array.isArray(capabilities?.repositories) && !capabilities.repositories.includes(repository)) {
    throw new Error(`repository is not registered: ${repository}`)
  }
  const rawDts = scenario === 'risk-analysis' && value?.dts_context && typeof value.dts_context === 'object' && !Array.isArray(value.dts_context) ? value.dts_context : null
  const dtsIds = rawDts ? stringList(rawDts.dts_ids) : []
  const mrUrls = rawDts ? stringList(rawDts.mr_urls) : []
  const dtsContext = dtsIds.length || mrUrls.length
    ? { ...(dtsIds.length ? { dts_ids: dtsIds } : {}), ...(mrUrls.length ? { mr_urls: mrUrls } : {}) }
    : null
  return {
    ...(!semantic ? { request_version: '2.0' } : {}),
    ...(semantic ? { workflow_version: 'source-first-v1', focus: stringList(value?.focus), context_scope: stringList(value?.context_scope), test_case_examples: stringList(value?.test_case_examples), effective_context_budget: value?.effective_context_budget } : {}),
    repository,
    ...relatedRepositoryFields(value, capabilities, { resume }),
    target,
    ...(value?.incremental_request != null ? { incremental_request: normalizeIncrementalRequest(value.incremental_request) } : {}),
    ...(value?.flow_baseline != null ? { flow_baseline: normalizeFlowBaseline(value.flow_baseline) } : {}),
    scenario,
    mode,
    ...(review.review_policy ? { analysis_settings: review } : {}),
    ...(objective != null ? { objective } : {}),
    ...(dtsContext ? { dts_context: dtsContext } : {}),
    source_scope: sourceScope,
    ...(Object.hasOwn(value ?? {}, 'source_investigation_policy') ? { source_investigation_policy: value.source_investigation_policy ?? null } : {}),
    ...(Array.isArray(value?.test_tool_sources) && value.test_tool_sources.length ? { test_tool_sources: structuredClone(value.test_tool_sources), expected_test_tool_revision: value.expected_test_tool_revision } : {}),
    ...(value?.expected_scope_revision ? { expected_scope_revision: value.expected_scope_revision } : {}),
    ...(value?.analysis_profile === SCENE_PROFILE ? { analysis_profile: SCENE_PROFILE, asset_revisions: value.asset_revisions ?? {} } : scenario === 'coverage-analysis' ? { coverage_input: value.coverage_input } : {}),
    asset_ids: stringList(value?.asset_ids),
    provider_id: typeof value?.provider_id === 'string' && value.provider_id.trim() ? value.provider_id.trim() : null,
    agent_model: value?.provider_id && typeof value?.agent_model === 'string' ? value.agent_model.trim() || null : null,
  }
}

export function normalizeRunInput(value, capabilities) {
  return normalizeAnalysisInput(value, capabilities, false)
}

export async function analysisDerivationOptions({ task, runId, runner = runPangea }) {
  if (!task?.run_id || runId !== task.run_id) throw new Error('来源 Run 不属于所选任务')
  return runner({
    cwd: task.workspace,
    args: ['runs', 'derivation-options', '--data-root', dataRootFor(task.workspace, task.data_root), '--run-id', task.run_id],
  })
}

export function deriveAnalysisInput(parent, input, options) {
  if (options?.can_derive !== true) throw new Error(options?.blocked_reason || '该 Run 暂不支持定向补充或变更分析')
  if (options.parent_run_id !== parent.run_id) throw new Error('来源 Run 的候选结果不匹配，请刷新后重试')
  const incrementalRequest = normalizeIncrementalRequest({ ...input, parent_run_id: parent.run_id })
  const units = new Set((options.units ?? []).map(unit => unit.unit_id))
  const records = new Set((options.records ?? []).map(record => JSON.stringify([record.action_id, record.record_id])))
  if (incrementalRequest.selected_unit_ids.some(id => !units.has(id))) throw new Error('所选业务单元不属于来源 Run，请刷新后重试')
  if (incrementalRequest.selected_records.some(record => !records.has(JSON.stringify([record.action_id, record.record_id])))) {
    throw new Error('所选记录不属于来源 Run，请刷新后重试')
  }
  const related = parent.related_repositories ?? []
  if (options.related_repositories !== undefined && JSON.stringify(options.related_repositories) !== JSON.stringify(related)) {
    throw new Error('来源任务与 Run 冻结的关联源码仓不一致，请刷新后重试')
  }
  if (related.length && incrementalRequest.changed_paths.some(file => file.includes(':') && !file.startsWith(parent.repository + ':'))) {
    throw new Error('变更分析仅支持主仓文件，关联源码仓仅供追查')
  }
  const suffix = incrementalRequest.mode === 'changed-files' ? '变更分析' : '定向补充'
  // Construct a fresh task contract explicitly. Runtime identities and mutable
  // execution state from the source task must never leak into the child task.
  return {
    workflow_version: 'source-first-v1',
    repository: parent.repository,
    ...(related.length ? { related_repositories: [...related] } : {}),
    target: typeof input?.target === 'string' && input.target.trim() ? input.target.trim() : `${parent.target} · ${suffix}`,
    scenario: parent.scenario,
    ...(parent.objective ? { objective: parent.objective } : {}),
    ...(parent.dts_context ? { dts_context: structuredClone(parent.dts_context) } : {}),
    mode: parent.mode,
    analysis_profile: parent.analysis_profile,
    asset_revisions: parent.asset_revisions,
    source_scope: parent.source_scope,
    source_investigation_policy: parent.source_investigation_policy ?? null,
    ...(Array.isArray(parent.test_tool_sources) && parent.test_tool_sources.length
      ? {
          test_tool_sources: structuredClone(parent.test_tool_sources),
          ...(parent.expected_test_tool_revision !== undefined ? { expected_test_tool_revision: parent.expected_test_tool_revision } : {}),
        }
      : {}),
    context_scope: parent.context_scope,
    asset_ids: parent.asset_ids,
    focus: parent.focus,
    test_case_examples: parent.test_case_examples,
    coverage_input: parent.coverage_input,
    effective_context_budget: parent.effective_context_budget,
    provider_id: parent.provider,
    agent_model: parent.agent_model,
    model_route: parent.model_route,
    source_task_id: parent.task_id,
    incremental_request: incrementalRequest,
  }
}

export async function queryCoverageAsset({ cwd, dataRoot, query, runner = runPangea }) {
  const root = workspaceRoot(cwd)
  query = { ...query, scope: query?.scope || query?.module }
  for (const key of ['product', 'c_version', 'scope']) {
    if (typeof query?.[key] !== 'string' || !query[key].trim()) throw new Error(`覆盖率查询缺少 ${key}`)
  }
  if (query.b_version !== undefined && typeof query.b_version !== 'string') throw new Error('b_version 必须是字符串')
  if (query.source !== undefined && typeof query.source !== 'string') throw new Error('source 必须是字符串')
  const resolved = dataRootFor(root, dataRoot)
  const binding = await resolveCoverageSkill(resolved)
  // Keep values beginning with "-" literal, even when they match a CLI option.
  const literal = (flag, value) => value.startsWith('-') ? [flag + '=' + value] : [flag, value]
  return runCoverageCommand({ cwd: root, runner, binding, args: ['assets', 'query-coverage', '--data-root', resolved,
    ...literal('--product', query.product), ...literal('--version', query.c_version), ...literal('--scope', query.scope),
    ...(query.recursive === false ? ['--no-recursive'] : []),
    ...literal('--source', query.source || 'summary'),
    ...(query.b_version ? literal('--b-version', query.b_version) : [])] })
}

export async function importCoverageAsset({ cwd, dataRoot, source, runner = runPangea }) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('请选择覆盖率文件')
  const root = workspaceRoot(cwd), resolved = dataRootFor(root, dataRoot)
  const asset = await runner({ cwd: root, args: ['assets', 'import', '--data-root', resolved, '--path', source, '--type', 'coverage'] })
  await runner({ cwd: root, args: ['assets', 'extract', '--data-root', resolved, '--asset-id', asset.asset_id] })
  const detail = await runner({ cwd: root, args: ['assets', 'get', '--data-root', resolved, '--asset-id', asset.asset_id] })
  return { ...(detail.result?.acquisition ?? {}), status: detail.asset?.status === 'available' ? detail.result?.acquisition?.status ?? 'success' : 'no_data', asset: detail.asset,
    record_count: detail.asset?.structured_item_count ?? 0, warnings: detail.result?.warnings ?? [],
    message: detail.asset?.status === 'available' ? '覆盖率文件已解析并加入可选资产。' : '未取得可用覆盖记录，请检查文件格式和内容。' }
}

async function withRunReports(run, dataRoot) {
  if (!run?.run_id) return run
  const directory = path.resolve(dataRoot, 'runs', run.run_id)
  const relative = path.relative(path.resolve(dataRoot, 'runs'), directory)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid Run path')
  if (run.workflow_version !== 'source-first-v1') {
    try { await stat(path.join(directory, '内部索引', '运行状态.json')) }
    catch (error) { if (error.code === 'ENOENT') return run; throw error }
    const legacy = await summarizeRun(dataRoot, run.run_id)
    return { ...run, ...legacy, reports: { html: legacy.artifacts.report_html, markdown: legacy.artifacts.report_md } }
  }
  const available = await sourceFirstReportAvailable(directory, run.lifecycle_status)
  const { warnings, ...flowMetadata } = await readFlowMetadata(directory, run.run_id, run)
  return { ...run, ...flowMetadata, reader_warnings: [...(run.reader_warnings ?? []), ...warnings], report_available: available, reports: {
    html: available ? path.join(directory, 'report.html') : null,
    markdown: available ? path.join(directory, 'report.md') : null,
  } }
}

async function homeJson(filename) {
  let source
  try { source = await readFile(filename, 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
  const value = JSON.parse(source.replace(/^\uFEFF/, ''))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid metadata object: ${filename}`)
  return value
}

async function homeDirectories(directory) {
  try { return (await readdir(directory, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

async function homeFile(filename) {
  try { return (await stat(filename)).isFile() }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
}

// Read only lifecycle/naming metadata and report existence. The home page never needs
// result records, source snapshots, plans, tool output or a Python subprocess.
// The home view already reads progress.json. Project counts from that snapshot
// only, without loading task bodies, logs, reports or exposing action payloads.
function homeUnitProgress(progress) {
  if (!progress.actions || typeof progress.actions !== 'object') return {}
  let total = 0, accepted = 0
  for (const action of Object.values(progress.actions)) {
    if (action?.stage !== 'unit_analysis') continue
    total++
    if (action.status === 'accepted') accepted++
  }
  return total ? { unit_progress: { accepted, total } } : {}
}

async function homeRun(dataRoot, runId) {
  try {
    if (typeof runId !== 'string' || !runId || /[\\/]/.test(runId) || ['.', '..'].includes(runId)) throw new Error('Invalid Run path')
    const directory = path.join(dataRoot, 'runs', runId)
    const progress = await homeJson(path.join(directory, 'progress.json'))
    if (progress?.run_id && progress.run_id !== runId) throw new Error(`Run metadata identity mismatch: ${runId}`)
    let summary
    if (progress?.workflow_version === 'source-first-v1') {
      const lifecycle = progress.lifecycle_status ?? 'running'
      if (!['running', 'complete', 'stopped', 'failed'].includes(lifecycle)) throw new Error(`Unknown Run lifecycle: ${lifecycle}`)
      let contract = null, namingWarning = null
      try {
        contract = await homeJson(path.join(directory, 'inputs', 'task-contract.json'))
        if (contract?.run_id && contract.run_id !== runId) throw new Error(`Run contract identity mismatch: ${runId}`)
      } catch (error) {
        contract = null
        namingWarning = `任务命名元数据不可读取：${error instanceof Error ? error.message : String(error)}`
      }
      const settings = contract?.analysis_settings && typeof contract.analysis_settings === 'object' && !Array.isArray(contract.analysis_settings)
        ? {
          ...Object.fromEntries(['scenario', 'mode', 'objective', 'review_policy'].filter(key => typeof contract.analysis_settings[key] === 'string' && contract.analysis_settings[key].trim()).map(key => [key, contract.analysis_settings[key]])),
          ...(contract.analysis_settings.dts_context && typeof contract.analysis_settings.dts_context === 'object' ? { dts_context: contract.analysis_settings.dts_context } : {}),
        }
        : null
      // Read only the presentation flag for the frozen scene. A missing or
      // mismatched scene must never turn on a risk entry the detail view hides.
      let presentation
      if (contract?.analysis_profile === SCENE_PROFILE && settings?.scenario) {
        const scene = await homeJson(path.join(directory, 'inputs', 'analysis-scene.json')).catch(() => null)
        if (scene?.format_version === 'analysis-scene-v1' && scene.profile === contract.analysis_profile &&
            scene.id === settings.scenario && typeof scene.presentation?.risks === 'boolean') {
          presentation = { risks: scene.presentation.risks }
        }
      }
      summary = {
        run_id: runId, workflow_version: progress.workflow_version,
        repository: typeof contract?.repository === 'string' ? contract.repository : null,
        ...(contract?.related_repositories?.length ? { related_repositories: stringList(contract.related_repositories) } : {}),
        source_scope: stringList(contract?.source_scope),
        source_investigation_policy: contract?.source_investigation_policy ?? null,
        analysis_profile: typeof contract?.analysis_profile === 'string' ? contract.analysis_profile : null,
        // The frozen contract stores the explicit objective in analysis_settings;
        // expose the same naming field used by the full reader without loading results.
        analysis_scene: settings?.objective || presentation ? {
          ...(settings?.objective ? { objective: settings.objective } : {}),
          ...(presentation ? { presentation } : {}),
        } : null,
        analysis_settings: settings, scenario: settings?.scenario ?? 'module-analysis', mode: settings?.mode ?? null,
        ...(namingWarning ? { reader_warnings: [namingWarning] } : {}),
        lifecycle_status: lifecycle, stage: progress.stage ?? 'preparing',
        phase: lifecycle === 'complete' ? 'COMPLETE' : lifecycle === 'stopped' ? 'STOPPED' : lifecycle === 'failed' ? 'FAILED' : String(progress.stage ?? 'preparing').toUpperCase(),
        review_policy: progress.review_policy ?? null,
        quality_status: progress.quality_status ?? null,
        errors: Array.isArray(progress.errors) ? progress.errors : [],
        attention_required: progress.needs_user === true || lifecycle === 'failed',
        needs_user: progress.needs_user === true, blocking_reason: progress.blocking_reason ?? null,
        updated_at: progress.updated_at ?? null, completed_at: progress.completed_at ?? null,
        ...homeUnitProgress(progress),
        report_available: await sourceFirstReportAvailable(directory, lifecycle),
      }
    } else {
      const metadata = await homeJson(path.join(dataRoot, '.pangea', 'skill-runs', runId, 'metadata.json'))
      if (metadata) {
        if (metadata.run_id && metadata.run_id !== runId) throw new Error(`Run metadata identity mismatch: ${runId}`)
        const state = await homeJson(path.join(directory, '内部索引', '运行状态.json'))
        const lifecycle = metadata.status === 'stopped' ? 'stopped' : !state ? 'preparing'
          : state.status === 'complete' ? 'complete' : state.status === 'validation_failed' ? 'attention_required' : 'running'
        summary = {
          run_id: runId, workflow_version: 'legacy-v1', lifecycle_status: lifecycle,
          phase: lifecycle === 'complete' ? 'COMPLETE' : lifecycle === 'stopped' ? 'STOPPED' : lifecycle === 'attention_required' ? 'INCOMPLETE' : !state ? 'PREPARING' : `STEP_${state.current_step || 'BOOTSTRAP'}`,
          quality_status: state?.verdict ?? null,
          errors: state?.validation?.status === 'failed' ? state.validation.errors ?? [] : [],
          attention_required: lifecycle === 'attention_required',
          updated_at: state?.updated_at ?? metadata.updated_at ?? null, completed_at: state?.completed_at ?? null,
          report_available: lifecycle === 'complete' && await homeFile(path.join(directory, '正式输出', '完整分析报告.md')),
        }
      } else {
        if (!progress) throw new Error(`Run metadata is missing: ${runId}`)
        if (!progress.lifecycle_status && !progress.phase && !progress.stage) throw new Error(`Run lifecycle is missing: ${runId}`)
        if (progress.workflow_version && progress.workflow_version !== 'legacy-v1') throw new Error(`Unsupported Run workflow: ${progress.workflow_version}`)
        const phase = String(progress.phase ?? progress.stage ?? 'UNKNOWN')
        const lifecycle = progress.lifecycle_status ?? (phase === 'COMPLETE' || phase === 'INCOMPLETE' ? 'complete' : phase === 'STOPPED' ? 'stopped' : 'running')
        if (!['running', 'complete', 'stopped', 'cancelled', 'failed', 'attention_required'].includes(lifecycle)) throw new Error(`Unknown Run lifecycle: ${lifecycle}`)
        let reportAvailable = false
        if (lifecycle === 'complete') {
          const marker = await homeJson(path.join(directory, 'report-complete.json'))
          reportAvailable = JSON.stringify(marker?.files) === JSON.stringify(['report.md', 'report.html'])
            && (await Promise.all(['report.md', 'report.html'].map(name => homeFile(path.join(directory, name))))).every(Boolean)
        }
        summary = { run_id: runId, workflow_version: progress.workflow_version ?? null, lifecycle_status: lifecycle, phase,
          quality_status: progress.quality_status ?? null, errors: Array.isArray(progress.errors) ? progress.errors : [],
          attention_required: progress.needs_user === true, needs_user: progress.needs_user === true,
          blocking_reason: progress.blocking_reason ?? null, updated_at: progress.updated_at ?? null,
          completed_at: progress.completed_at ?? null, report_available: reportAvailable }
      }
    }
    return summary
  } catch (error) {
    return { run_id: runId, lifecycle_status: 'unknown', report_available: false,
      reader_error: error instanceof Error ? error.message : String(error) }
  }
}

function homeTask(task, run, workspace, dataRoot) {
  // Match TaskStore.reconcileRuns precedence without mutating persisted tasks.
  let status = task.status
  let executionStatus = task.execution_status
  const pendingReview = run?.review_policy !== 'disabled' && task.host_review && task.host_review.status !== 'complete'
    && !(run?.workflow_version === 'source-first-v1' && task.host_review.status === 'pending' && !task.host_review.reviewer_session_id)
  const activeProvider = task.provider && ['starting', 'running', 'stopping'].includes(task.execution_status)
  const strongerTerminal = ['failed', 'stopped', 'interrupted'].includes(task.execution_status)
    && !['complete', 'failed', 'stopped', 'cancelled'].includes(run?.lifecycle_status)
  if (task.runtime_issue) status = 'needs_attention'
  else if (run?.reader_error && !strongerTerminal && !activeProvider && !pendingReview) status = 'needs_attention'
  else if (run && !pendingReview && !activeProvider && !strongerTerminal) {
    const next = taskStatusFromRun(run)
    if (!(next === 'running' && task.status === 'failed' && task.launch_error_code && task.launch_error_code !== 'RUN_ATTENTION_REQUIRED')) status = next
  }
  if (!task.runtime_issue && !pendingReview && !activeProvider) {
    if (run && !run.reader_error) {
      const terminal = { complete: 'completed', failed: 'failed', stopped: 'stopped', cancelled: 'stopped' }[run.lifecycle_status]
      if (terminal) executionStatus = terminal
    }
    // A worker finishing is not proof of formal delivery. Keep an interrupted
    // handoff visible until the same Run has its completed report available.
    if (executionStatus === 'completed' && (run?.lifecycle_status !== 'complete' || run?.report_available !== true)) status = 'needs_attention'
  }
  const fields = ['task_id', 'workspace', 'data_root', 'title', 'repository', 'related_repositories', 'target', 'scenario', 'run_id', 'attempt_id',
    'workflow_version', 'execution_status', 'provider', 'active_conversation_id', 'conversations',
    'created_at', 'updated_at', 'launch_error', 'launch_error_code', 'terminal_error']
  return { ...Object.fromEntries(fields.filter(key => Object.hasOwn(task, key)).map(key => [key, task[key]])),
    workspace, data_root: dataRoot, status,
    ...(executionStatus === 'stopping' && task.stop_operation?.status
      ? { stop_operation: { status: task.stop_operation.status } } : {}),
    ...(executionStatus !== undefined ? { execution_status: executionStatus } : {}),
    ...(run?.workflow_version ? { workflow_version: run.workflow_version } : {}),
    ...(task.runtime_issue ? { runtime_issue: task.runtime_issue, execution_status: 'interrupted' } : {}),
    ...(task.runtime_issue ? { needs_user_reason: task.runtime_issue }
      : run?.reader_error ? { reader_error: run.reader_error, needs_user_reason: `无法读取最新运行状态：${run.reader_error}` }
      : run?.blocking_reason ? { needs_user_reason: run.blocking_reason } : {}) }
}

export async function homeSnapshot({ cwd, dataRoot, tasks = [], cursor = 0, limit = DEFAULT_PAGE_SIZE }) {
  const root = workspaceRoot(cwd)
  const resolvedDataRoot = dataRootFor(root, dataRoot)
  const pageCursor = boundedInteger(cursor, 0, 0, Number.MAX_SAFE_INTEGER)
  const pageLimit = boundedInteger(limit, DEFAULT_PAGE_SIZE, 1, 100)
  const [runIds, repositoryIds] = await Promise.all([
    homeDirectories(path.join(resolvedDataRoot, 'runs')),
    homeDirectories(path.join(resolvedDataRoot, 'repositories')),
  ])
  runIds.sort().reverse()
  const page = runIds.slice(pageCursor, pageCursor + pageLimit)
  const workspaceTasks = tasks.filter(task => taskBelongsToWorkspace(task, root, resolvedDataRoot))
  const requested = [...new Set([...page, ...workspaceTasks.map(task => task.run_id).filter(Boolean)])]
  const summaries = new Map()
  // Bound filesystem fan-out for workspaces with many historical tasks.
  let next = 0
  await Promise.all(Array.from({ length: Math.min(16, requested.length) }, async () => {
    while (next < requested.length) {
      const runId = requested[next++]
      summaries.set(runId, await homeRun(resolvedDataRoot, runId))
    }
  }))
  const items = workspaceTasks.map(task => homeTask(task, summaries.get(task.run_id) ?? null, root, resolvedDataRoot))
  const nextCursor = pageCursor + page.length
  return {
    status: 'ok', view: 'home', data_root: resolvedDataRoot,
    verification_queue: await homeVerificationQueue(resolvedDataRoot, items, summaries),
    // This read-only projection does not probe Python/API compatibility. Analysis
    // still performs that check before exposing model choices or starting work.
    compatibility: { compatible: null, api_version: null, checked: false, source: 'local-metadata' },
    capabilities: { repositories: repositoryIds.filter(id => !id.startsWith('.pangea-import-')).sort() },
    runs: { items: page.map(id => summaries.get(id)), next_cursor: nextCursor < runIds.length ? nextCursor : null, total: runIds.length },
    tasks: { items, total: items.length }, run: null, run_detail: null,
    pagination: { cursor: pageCursor, limit: pageLimit },
  }
}

const CAPABILITIES_CACHE = new Map()
const CAPABILITIES_TTL_MS = 60_000
const INFLIGHT_CAPABILITIES = new Map()

function containedInRun(realRoot, candidate) {
  const relative = path.relative(realRoot, candidate)
  return Boolean(relative) && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
}

async function readContainedJson(realRunDir, candidatePath) {
  const realTarget = await realpath(candidatePath)
  if (!containedInRun(realRunDir, realTarget)) throw new Error('Path escapes run directory')
  const source = await readFile(realTarget, 'utf8')
  return JSON.parse(source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source)
}

async function localRunSummary(runsDir, runId) {
  if (typeof runId !== 'string' || !runId || /[\\/]/.test(runId) || ['.', '..'].includes(runId)) {
    throw new Error('Invalid Run path')
  }
  const runDir = path.resolve(runsDir, runId)
  const relative = path.relative(runsDir, runDir)
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error('Invalid Run path')
  }
  const realRunDir = await realpath(runDir)
  let contract = {}
  try {
    const parsed = await readContainedJson(realRunDir, path.join(runDir, 'inputs', 'task-contract.json'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) contract = parsed
  } catch {
    contract = {}
  }
  const progressPath = path.join(runDir, 'progress.json')
  const hasProgress = await homeFile(progressPath)
  let progress = {}
  if (hasProgress) {
    const parsed = await readContainedJson(realRunDir, progressPath)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid progress metadata: ${runId}`)
    }
    progress = parsed
  }
  const phase = String(progress.phase || progress.stage || 'UNKNOWN')
  const lifecycle_status = progress.lifecycle_status
    || (phase === 'COMPLETE' || phase === 'INCOMPLETE' ? 'complete' : phase === 'STOPPED' ? 'stopped' : hasProgress ? 'running' : 'failed')
  let unit_count
  if (progress.workflow_version !== 'source-first-v1') {
    unit_count = Array.isArray(progress.analysis_units)
      ? new Set(progress.analysis_units.filter(u => u && typeof u === 'object' && u.unit_id).map(u => u.unit_id)).size
      : 0
  } else {
    unit_count = null
    try {
      const plan = await readContainedJson(realRunDir, path.join(runDir, 'inputs', 'source-first-plan.json'))
      if (Array.isArray(plan?.units)) {
        unit_count = new Set(plan.units.filter(u => u && typeof u === 'object' && u.unit_id).map(u => u.unit_id)).size
      }
    } catch {
      unit_count = null
    }
  }
  const completed = new Set(Array.isArray(progress.completed_analysis_units) ? progress.completed_analysis_units : [])
  if (progress.workflow_version === 'source-first-v1' && progress.actions && typeof progress.actions === 'object') {
    for (const action of Object.values(progress.actions)) {
      if (action?.role !== 'analysis' || !['settled', 'accepted'].includes(action.status)
        || typeof action.task_path !== 'string' || !action.task_path) {
        continue
      }
      try {
        const taskPath = path.isAbsolute(action.task_path) ? action.task_path : path.resolve(runDir, action.task_path)
        const task = await readContainedJson(realRunDir, taskPath)
        if (task?.unit_id) completed.add(task.unit_id)
      } catch {
        // Skip missing, invalid, or out-of-bounds task files.
      }
    }
  }
  const report_available = lifecycle_status === 'complete' && await sourceFirstReportAvailable(runDir, lifecycle_status)
  return {
    run_id: runId,
    ...(Array.isArray(contract?.related_repositories) && contract.related_repositories.length
      ? { related_repositories: contract.related_repositories }
      : {}),
    workflow_version: progress.workflow_version ?? null,
    lifecycle_status,
    phase,
    stage: progress.stage ?? null,
    quality_status: progress.quality_status ?? null,
    review_policy: progress.review_policy ?? null,
    unit_count,
    completed_unit_count: completed.size,
    errors: Array.isArray(progress.errors) ? progress.errors : [],
    needs_user: Boolean(progress.needs_user),
    blocking_reason: progress.blocking_reason ?? null,
    first_finish_revisions: progress.first_finish_revisions ?? {},
    accepted_revisions: progress.accepted_revisions ?? {},
    report_available,
  }
}

export async function localRunsList(dataRoot, pageCursor = 0, pageLimit = DEFAULT_PAGE_SIZE) {
  const runsDir = path.resolve(dataRoot, 'runs')
  const runIds = await homeDirectories(runsDir)
  if (!runIds.length) return { items: [], next_cursor: null, total: 0 }
  runIds.sort().reverse()
  const cursor = boundedInteger(pageCursor, 0, 0, Number.MAX_SAFE_INTEGER)
  const limit = boundedInteger(pageLimit, DEFAULT_PAGE_SIZE, 1, 200)
  const page = runIds.slice(cursor, cursor + limit)
  const items = new Array(page.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(16, page.length) }, async () => {
    while (next < page.length) {
      const index = next++
      const runId = page[index]
      try {
        items[index] = await localRunSummary(runsDir, runId)
      } catch (error) {
        items[index] = {
          run_id: runId,
          lifecycle_status: 'unknown',
          report_available: false,
          reader_error: error instanceof Error ? error.message : String(error),
        }
      }
    }
  }))
  const nextOffset = cursor + page.length
  return {
    items,
    next_cursor: nextOffset < runIds.length ? nextOffset : null,
    total: runIds.length,
  }
}

async function cachedCapabilities({ cwd, dataRoot, runner }) {
  const pending = resolveCoverageSkill(dataRoot)
  const binding = pending && await pending
  const read = () => runCoverageCommand({ cwd, runner, binding, args: ['system', 'capabilities', '--data-root', dataRoot] })
  if (runner !== runPangea) return read()
  const key = `${cwd}\0${dataRoot}`
  const selection = JSON.stringify(binding ?? process.env.PANGEA_LOCAL_SKILLS_ROOT)
  const cached = CAPABILITIES_CACHE.get(key)
  if (cached && cached.selection === selection && Date.now() - cached.at < CAPABILITIES_TTL_MS) {
    const repositories = (await homeDirectories(path.join(dataRoot, 'repositories')))
      .filter(id => !id.startsWith('.pangea-import-'))
      .sort()
    return { ...cached.value, repositories }
  }
  const inflightKey = `${key}\0${selection}`
  let inflight = INFLIGHT_CAPABILITIES.get(inflightKey)
  if (!inflight) {
    inflight = read()
      .then(value => {
        CAPABILITIES_CACHE.set(key, { at: Date.now(), selection, value })
        return value
      })
      .finally(() => {
        if (INFLIGHT_CAPABILITIES.get(inflightKey) === inflight) INFLIGHT_CAPABILITIES.delete(inflightKey)
      })
    INFLIGHT_CAPABILITIES.set(inflightKey, inflight)
  }
  return inflight
}

export function warmWorkbenchCapabilities({ cwd, dataRoot, runner = runPangea }) {
  if (runner !== runPangea) return Promise.resolve(null)
  const root = workspaceRoot(cwd)
  return cachedCapabilities({ cwd: root, dataRoot: dataRootFor(root, dataRoot), runner })
}

export async function workbenchSnapshot({ cwd, dataRoot, runId, cursor = 0, limit = DEFAULT_PAGE_SIZE, runner = runPangea }) {
  const root = workspaceRoot(cwd)
  const resolvedDataRoot = dataRootFor(root, dataRoot)
  const pageCursor = boundedInteger(cursor, 0, 0, Number.MAX_SAFE_INTEGER)
  const pageLimit = boundedInteger(limit, DEFAULT_PAGE_SIZE, 1, 100)
  try {
    const requestedRunId = typeof runId === 'string' ? runId.trim() : ''
    const [capabilities, runs, detailResult] = await Promise.all([
      cachedCapabilities({ cwd: root, dataRoot: resolvedDataRoot, runner }),
      runner === runPangea
        ? localRunsList(resolvedDataRoot, pageCursor, pageLimit)
        : runner({
            cwd: root,
            args: ['runs', 'list', '--data-root', resolvedDataRoot, '--cursor', String(pageCursor), '--limit', String(pageLimit)],
          }),
      requestedRunId
        ? runner({
            cwd: root,
            args: ['runs', 'get', '--data-root', resolvedDataRoot, '--run-id', requestedRunId],
          })
            .then(async value => ({
              run: await withRunReports(value, resolvedDataRoot),
              runDetail: { run_id: requestedRunId, status: 'ok', error: null },
            }))
            .catch(error => ({
              run: null,
              runDetail: { run_id: requestedRunId, status: 'error', error: error instanceof Error ? error.message : String(error) },
            }))
        : Promise.resolve({ run: null, runDetail: null }),
    ])
    runs.items = await Promise.all((runs.items ?? []).map(async run => {
      try { return await withRunReports(run, resolvedDataRoot) }
      catch (error) {
        return { ...run, lifecycle_status: 'unknown', report_available: false, reports: { html: null, markdown: null },
          reader_error: error instanceof Error ? error.message : String(error) }
      }
    }))
    return {
      status: 'ok',
      data_root: resolvedDataRoot,
      compatibility: { compatible: true, api_version: '1.0' },
      capabilities,
      runs,
      run: detailResult.run,
      run_detail: detailResult.runDetail,
      pagination: { cursor: pageCursor, limit: pageLimit },
    }
  } catch (error) {
    return {
      status: 'ok',
      data_root: resolvedDataRoot,
      compatibility: {
        compatible: false,
        api_version: null,
        error: error instanceof Error ? error.message : String(error),
      },
      capabilities: null,
      runs: { items: [], next_cursor: null, total: 0 },
      run: null,
      run_detail: null,
      pagination: { cursor: pageCursor, limit: pageLimit },
    }
  }
}

export async function createDshSession(api, root, title) {
  let payload = { cwd: root }
  if (api.workspace?.list) {
    const workspaces = apiValue(await api.workspace.list(rpc({}))).items
    const workspace = workspaces.find(item => path.resolve(item.path) === root)
    if (!workspace) throw new Error(`current DSH workspace is not registered: ${root}`)
    payload = { workspaceId: workspace.workspaceId }
  }
  const sessionId = apiValue(await api.sessions.create(rpc(payload))).sessionId
  apiValue(await api.sessions.rename(rpc({ sessionId, title })))
  return sessionId
}

async function emitLaunch(onEvent, event) {
  try { await onEvent(event) } catch { /* logging must never change launch behavior */ }
}

function launchDetails(value, fallback = {}) {
  const error = value && typeof value === 'object' ? value : {}
  const text = (camel, snake, defaultValue) => {
    const candidate = error[camel] ?? error[snake] ?? defaultValue
    return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined
  }
  return {
    launch_stage: text('launchStage', 'launch_stage', fallback.launch_stage),
    configured_command: text('configuredCommand', 'configured_command', fallback.configured_command),
    resolved_command: text('resolvedCommand', 'resolved_command', fallback.resolved_command),
    launcher_kind: text('launcherKind', 'launcher_kind', fallback.launcher_kind),
    launcher_command: text('launcherCommand', 'launcher_command', fallback.launcher_command),
    cwd: text('cwd', 'cwd', fallback.cwd),
    error_code: Number.isInteger(error.code) ? String(error.code) : text('code', 'error_code', fallback.error_code),
    syscall: text('syscall', 'syscall', fallback.syscall),
    ...(text('stderrSummary', 'stderr_summary', fallback.stderr_summary) ? { stderr_summary: text('stderrSummary', 'stderr_summary', fallback.stderr_summary) } : {}),
    errno: Number.isInteger(error.errno) ? error.errno : fallback.errno,
  }
}

async function launchStep(onEvent, stage, action, successDetails = () => ({})) {
  const startedAt = Date.now()
  await emitLaunch(onEvent, { stage, status: 'start' })
  try {
    const value = await action()
    await emitLaunch(onEvent, { stage, status: 'ok', duration_ms: Date.now() - startedAt, ...successDetails(value) })
    return value
  } catch (error) {
    await emitLaunch(onEvent, { stage, status: 'error', duration_ms: Date.now() - startedAt, error })
    throw error
  }
}

export function runtimeService(runtime, name) {
  return runtime?.[name] ?? runtime?.get?.(name)
}

function runProgressFingerprint(run) {
  return JSON.stringify([
    run?.lifecycle_status ?? null,
    run?.phase ?? null,
    run?.completed_steps?.length ?? null,
    run?.publication?.revision ?? null,
    run?.step_progress?.completed ?? null,
    run?.step_progress?.total ?? null,
    run?.step_progress?.current?.id ?? null,
    run?.report_available === true,
    run?.stage ?? null, run?.accepted_revisions ?? null,
  ])
}

function continuationPrompt(run) {
  return [
    '上一轮回答已经结束，但当前 Codetalks Run 尚未完成。',
    run?.phase === 'PREPARING' ? '当前 Run 尚未写出初始化状态。先使用首轮提供的 Python 路径执行请求中的 run_guard.py init；若执行失败，报告具体命令、退出码和受限错误摘要并结束。' : null,
    '请读取运行根目录中的 `内部索引/运行状态.json` 以及当前步骤交接文件，以落盘状态为准继续执行。',
    `当前阶段：${run?.phase ?? '未知'}；已完成步骤：${run?.completed_steps?.length ?? '未知'}/${run?.workflow?.steps?.length ?? '按当前冻结 manifest'}。`,
    '继续当前 Run，不要创建新的 Run。模型审核暂不执行，不执行审核或审核触发的修订；若旧冻结步骤要求审核，保留结果并报告兼容阻塞，不伪造通过。',
  ].filter(Boolean).join('\n')
}

function acpRunDiagnostics(run) {
  const value = run.readDiagnostics?.() ?? {}
  return {
    remote_session_id: run.remoteSessionId,
    model: value.model || 'unavailable',
    message_chunks: value.messageChunks,
    tool_calls: value.toolCalls,
    tool_failures: value.toolFailures,
    error_code: value.errorCode,
    error_summary: value.errorSummary,
    stderr_summary: value.stderrSummary,
    agent_version: value.agentVersion,
    last_tool_id: value.lastToolId,
    last_tool_status: value.lastToolStatus,
    active_tool_count: value.activeToolCount,
    tool_lifecycle: compactToolLifecycle(value.toolLifecycle),
    turn_duration_ms: value.turnDurationMs,
    first_event_ms: value.firstEventMs,
    stderr_bytes: value.stderrBytes,
    stderr_truncated: value.stderrTruncated,
    output_truncated: value.outputTruncated,
    process_exited: value.processExited,
    exit_code: value.exitCode,
    exit_signal: value.exitSignal,
  }
}

async function settleAcpRun(start, signal, wasCancelled, lifecycle = {}) {
  let operationError
  let run
  try {
    run = await start
    let result = await run.result
    let output = ''
    let previousProgress = null
    let unchangedTurns = 0
    let turn = 1
    while (true) {
      await lifecycle.onTurnEvent?.({
        stage: run.kind === 'source_first_coordinator' ? 'acp_coordinator_finished' : 'acp_turn_finished',
        status: result.stopReason === 'error' ? 'error' : 'info', turn,
        stop_reason: run.kind === 'source_first_coordinator' && result.attentionRequired ? 'paused' : result.stopReason,
        protocol_stop_reason: result.protocolStopReason,
        ...(run.kind === 'source_first_coordinator' ? { message: result.attentionRequired ? '宿主调度已暂停；各 ACP 请求结果见对应请求记录' : '宿主调度已结束；各 ACP 请求结果见对应请求记录' } : {}),
        ...(run.kind === 'source_first_coordinator' ? {} : acpRunDiagnostics(run)),
      })
      output += (result.output ?? [])
        .filter(item => item?.type === 'text')
        .map(item => item.text)
        .join('')
      if (result.attentionRequired) return { ...attentionRequiredOutcome(result.diagnostic ?? '当前 action 需要处理'), output }
      if (result.stopReason === 'aborted' && result.diagnostic === undefined && wasCancelled()) return { status: 'killed' }
      if (result.stopReason !== 'completed') {
        return { status: 'failed', detail: result.diagnostic ? `${result.stopReason}; diagnostic: ${result.diagnostic}` : result.stopReason, output }
      }
      if (typeof lifecycle.inspectRun !== 'function') return { status: 'completed', output }
      const state = await lifecycle.inspectRun()
      await lifecycle.onTurnEvent?.({ stage: 'acp_run_inspected', status: 'info', turn, phase: state?.phase,
        completed: state?.completed_steps?.length,
        state_path: state?.run_root ? path.join(state.run_root, '内部索引', '运行状态.json') : undefined,
      })
      if (signal.aborted || wasCancelled()) return { status: 'killed' }
      let reviewTurn
      if (MODEL_REVIEW_ENABLED && lifecycle.review) {
        try { reviewTurn = await lifecycle.review.afterProducerTurn(run, state, signal) }
        catch (error) {
          if (signal.aborted || wasCancelled()) return { status: 'killed' }
          await lifecycle.onReviewWaiting?.(error.message)
          return { ...attentionRequiredOutcome(error.message), output }
        }
        if (signal.aborted || wasCancelled()) return { status: 'killed' }
        if (reviewTurn?.complete) return { status: 'completed', output }
      } else if (state?.lifecycle_status === 'complete' && state?.report_available === true) return { status: 'completed', output }
      if (typeof run.continuePrompt !== 'function') {
        return {
          ...attentionRequiredOutcome(`ACP 本轮已结束，但当前 Run 尚未完成（${state?.phase ?? state?.lifecycle_status ?? 'unknown'}）`),
          output,
        }
      }
      const fingerprint = runProgressFingerprint(state)
      unchangedTurns = fingerprint === previousProgress ? unchangedTurns + 1 : 0
      previousProgress = fingerprint
      if (unchangedTurns >= 2) {
        return {
          ...attentionRequiredOutcome(`ACP 连续续接未推进当前 Run（${state?.phase ?? 'unknown'}）`),
          output,
        }
      }
      turn += 1
      await lifecycle.onTurnEvent?.({ turn, stage: 'acp_turn_continued', phase: state?.phase, completed: state?.completed_steps?.length })
      result = await run.continuePrompt([{ type: 'text', text: reviewTurn?.prompt ?? lifecycle.continuationPrompt?.(state) ?? continuationPrompt(state) }])
    }
  } catch (error) {
    operationError = error
    return wasCancelled()
      ? { status: 'killed' }
      : { status: 'failed', detail: error instanceof Error ? error.message : String(error) }
  } finally {
    const cleanup = await Promise.allSettled([
      Promise.resolve().then(() => lifecycle.review?.dispose?.()),
      Promise.resolve().then(() => run?.dispose?.()),
    ])
    try {
      if (run) await lifecycle.onTurnEvent?.({
        stage: cleanup[1]?.value?.retained === true ? 'acp_workers_retained' : 'acp_process_cleanup',
        status: cleanup.some(item => item.status === 'rejected') ? 'error' : 'info',
        ...(cleanup[1]?.value?.retained === true ? { message: '已保留暂停 worker 的原会话与进程，等待工具确认或手动停止' } : {}),
        ...(run.kind === 'source_first_coordinator' ? {} : acpRunDiagnostics(run)),
      })
    } catch { /* preserve the cleanup failure below */ }
    const cleanupFailures = cleanup.filter(item => item.status === 'rejected')
    if (cleanupFailures.length) throw new AggregateError(
      [...(operationError ? [operationError] : []), ...cleanupFailures.map(item => item.reason)],
      [...(operationError ? [`执行错误：${operationError.message ?? String(operationError)}`] : []),
        `任务进程清理未完成：${cleanupFailures.map(item => item.reason?.message ?? String(item.reason)).join('；')}`].join('；'),
      operationError ? { cause: operationError } : undefined)
  }
}

async function startAcpJob(runtime, pangeaAcp, parent, providerId, prompt, label, onEvent, lifecycle = {}, agentModel = null) {
  const jobs = runtimeService(runtime, 'jobs')
  if (!jobs?.start) throw new Error('DSH background jobs unavailable: load dsh-jobs and dsh-jobs-local')
  if (!parent) throw new Error('DSH owner Agent is not live for this analysis session')
  if (!pangeaAcp.getProvider?.(providerId)) throw new Error(`ACP Provider 未注册：${providerId}`)
  let hooks
  let releaseStart
  let rejectStart
  const startGate = new Promise((resolve, reject) => {
    releaseStart = resolve
    rejectStart = reject
  })
  const jobId = jobs.start({
    kind: 'subagent',
    label,
    owner: parent.id,
    // ACP drains incremental text. rc.4 pumps this source and performs the
    // last read before settlement, even when the workbench is closed.
    output: [{
      read(fromByte) {
        const text = hooks?.readOutput() ?? ''
        return { text, nextOffset: fromByte + Buffer.byteLength(text), lossy: false }
      },
    }],
    run: () => {
      const controller = new AbortController()
      let activeRun, binding
      const recordStart = run => binding ??= Promise.resolve().then(() => lifecycle.onAgentStarted?.({
        provider: providerId,
        agent_session_id: String(run.id),
        pid: Number.isInteger(run.processId) ? run.processId : undefined,
      }))
      let cancelled = false
      const observed = startGate.then(async () => {
        await emitLaunch(onEvent, {
          stage: 'acp_process_spawn', status: 'start', provider: providerId,
          ...lifecycle.launchContext,
        })
        if (lifecycle.startRun) return lifecycle.startRun({ pangeaAcp, parent, signal: controller.signal })
        return pangeaAcp.start(providerId, {
          label, beforeFirstPrompt: recordStart,
          prompt: [{ type: 'text', text: prompt }],
          parent,
          signal: controller.signal,
          ...(agentModel ? { agentOptions: { model: agentModel } } : {}),
        })
      }).then(async run => {
        activeRun = run
        const details = launchDetails(run.launch, lifecycle.launchContext)
        await recordStart(run)
        void emitLaunch(onEvent, {
          stage: 'acp_session_created', status: 'ok', provider: providerId,
          agent_session_id: String(run.id), pid: Number.isInteger(run.processId) ? run.processId : undefined,
          ...acpRunDiagnostics(run),
          ...details,
        })
        return run
      }).catch(async error => {
        await emitLaunch(onEvent, {
          stage: 'acp_process_spawn', status: 'error', provider: providerId, error,
          ...launchDetails(error, { ...lifecycle.launchContext, launch_stage: 'spawn_process' }),
        })
        controller.abort(error)
        try { await activeRun?.dispose?.() } catch { /* the failed launch remains observable through the Job */ }
        throw error
      })
      hooks = {
        cancel: reason => {
          cancelled = true
          controller.abort(reason ?? 'PANGEA analysis stopped')
        },
        abort: reason => controller.abort(reason),
        done: settleAcpRun(observed, controller.signal, () => cancelled, lifecycle),
        readOutput: () => [typeof activeRun?.readOutput === 'function' ? activeRun.readOutput() : '', lifecycle.review?.readOutput?.()].filter(Boolean).join('\n\n[独立 Reviewer]\n'),
      }
      return hooks
    },
  })
  try {
    const job = jobs.get?.(jobId, parent.id)
    if (!Number.isFinite(job?.startedAt)) throw new Error(`ACP Job snapshot 缺少 startedAt：${jobId}`)
    await lifecycle.onJobCreated?.({
      jobId: String(jobId),
      ownerSessionId: parent.id,
      jobStartedAt: job.startedAt,
    })
    releaseStart()
  } catch (error) {
    rejectStart(error)
    try {
      if (error?.code === 'PANGEA_STOP_REQUESTED') hooks?.cancel?.(error)
      else hooks?.abort?.(error)
    } catch { /* local cleanup below remains authoritative */ }
    try { await hooks?.done } catch { /* settlement has already captured the launch failure */ }
    throw error
  }
  return jobId
}

export async function launchAnalysisSession(
  api,
  { cwd, dataRoot, input, model, resumeRunId, hostQuiescent = false, resumeOwnerSessionId },
  runner = runPangea,
  onSession = async () => {},
  onEvent = async () => {},
  runtime,
  env = process.env,
  lifecycle = {},
) {
  const root = workspaceRoot(cwd)
  const resolvedDataRoot = dataRootFor(root, dataRoot)
  await emitLaunch(onEvent, { stage: 'workspace_resolved', status: 'ok' })
  const capabilities = await launchStep(onEvent, 'capabilities_check', () => runner({
    cwd: root,
    args: ['system', 'capabilities', '--data-root', resolvedDataRoot],
  }), value => ({ repository_count: Array.isArray(value?.repositories) ? value.repositories.length : 0 }))
  const request = normalizeAnalysisInput(input, capabilities, true, Boolean(resumeRunId))
  const semantic = supportsSourceFirst(capabilities)
  if (semantic && request.provider_id && !request.agent_model && input?.model_route?.model) request.agent_model = input.model_route.model
  await emitLaunch(onEvent, { stage: 'input_validated', status: 'ok' })
  const selectedProvider = request.provider_id
  requireExternalAnalysisProvider(selectedProvider)
  if (!runtime) throw new Error(`外部执行 Agent 需要 DSH ACP runtime：${selectedProvider}`)
  if (resumeRunId && !request.agent_model) throw new Error('历史任务未固定模型，无法确认原执行模型；已保留结果，请选择外部 Agent 和具体模型新建分析')
  const pangeaAcp = requireAcpService(runtime)
  request.agent_model = await launchStep(onEvent, 'model_validate',
    () => requireAgentModel(runtime, { providerId: selectedProvider, cwd: root, model: request.agent_model }),
    value => ({ provider: selectedProvider, model: value }))
  const selectedModel = null
  const requestedResumeRunId = typeof resumeRunId === 'string' ? resumeRunId.trim() : ''
  const executionRecovery = capabilities.source_first?.execution_recovery
  if (semantic && requestedResumeRunId && executionRecovery?.host_quiescent_resume !== true) {
    throw new Error('当前 PANGEA 后端不支持确认旧执行静止后的安全续跑，请升级后端；已保存结果保持不变')
  }
  const run = await launchStep(
    onEvent,
    requestedResumeRunId ? 'run_resume' : 'run_create',
    () => requestedResumeRunId
      ? resumeRun(root, { dataRoot: resolvedDataRoot, runId: requestedResumeRunId, hostQuiescent: semantic && hostQuiescent }, runner)
      : (() => {
        const { provider_id: _providerId, agent_model: _agentModel, ...skillRequest } = request
        return createRun(root, { ...skillRequest, data_root: resolvedDataRoot, ...(semantic ? {
          model_id: selectedProvider ? request.agent_model : selectedModel?.model,
          model_settings: { provider: selectedProvider ?? selectedModel?.provider,
            ...(selectedModel?.reasoning_effort ? { reasoning_effort: selectedModel.reasoning_effort } : {}) },
          effective_context_budget: input?.effective_context_budget ?? 250000,
        } : {}) }, runner)
      })(),
    value => ({
      run_id: value.run_id,
      request_path: value.request_path,
      file_count: value.source_snapshot?.file_count,
      total_bytes: value.source_snapshot?.total_bytes,
      snapshot_duration_ms: value.source_snapshot?.snapshot_duration_ms,
    }),
  )
  await lifecycle.onRunReady?.({ ...run, workflow_version: semantic ? 'source-first-v1' : run.workflow_version })
  lifecycle.assertLaunchAllowed?.()
  const sessionId = await launchStep(
    onEvent,
    semantic && !selectedProvider && requestedResumeRunId && resumeOwnerSessionId ? 'session_resume' : 'session_create',
    () => semantic && !selectedProvider && requestedResumeRunId && resumeOwnerSessionId
      ? resumeOwnerSessionId : createDshSession(api, root, `PANGEA 分析 · ${request.target}`),
    value => ({ session_id: value }),
  )
  if (!runtime || !selectedProvider) await launchStep(onEvent, 'model_select', async () => {
    apiValue(await api.sessions.selectModel(rpc({
      sessionId,
      provider: selectedModel.provider,
      model: selectedModel.model,
      ...(selectedModel.reasoning_effort ? { reasoningEffort: selectedModel.reasoning_effort } : {}),
    })))
  }, () => ({ session_id: sessionId, provider: selectedModel.provider, model: selectedModel.model }))
  await launchStep(onEvent, 'session_record', () => onSession({
    session_id: sessionId,
    input: request,
    data_root: resolvedDataRoot,
    model: selectedModel,
    run,
  }), () => ({ session_id: sessionId }))
  await lifecycle.onOwnerReady?.({ ownerSessionId: sessionId })
  lifecycle.assertLaunchAllowed?.()
  const managedReview = Boolean(!semantic && selectedProvider && supportsHostReview(request) && lifecycle.reviewBinding && !requestedResumeRunId)
  const legacyPrompt = [
    requestedResumeRunId
      ? `继续已有的 Codetalks Skill ${request.mode === 'speed' ? '速度型' : '深度型'} ${request.scenario} 分析，从最近检查点恢复执行，不要创建第二个 Run。`
      : `立即开始已经创建好的 Codetalks Skill ${request.mode === 'speed' ? '速度型' : '深度型'} ${request.scenario} 分析，按当前 Run 冻结 workflow-manifest.json 完整执行各阶段，不需要再次确认，也不要创建第二个 Run。`,
    '必须先读取 `.agents/pangea/dsh.md`，再读取下面的 Skill 运行请求并严格执行。',
    `运行请求：${run.request_path}`,
    `Run ID：${run.run_id}`,
    `运行根目录：${run.run_root}`,
    env.PANGEA_PYTHON ? `Desktop Python 可执行文件：${env.PANGEA_PYTHON}。执行 run_guard.py 时使用此路径；PowerShell 用 & 调用并单引号引用路径（路径内单引号写成两个）。` : null,
    '遇到宿主环境阻塞时，报告失败步骤、命令退出码和必要错误摘要，然后结束；不要搜索安装目录、凭据配置或历史日志。',
    requestedResumeRunId ? '这是一次续跑：先读取内部索引/运行状态.json，调用 run_guard.py init --resume 保留已完成步骤，再从当前步骤继续。' : null,
    '旧 PANGEA Graph、Planning、Worker action、Review、Closure、Reporting、bind、validate 和 settle 均不存在。',
    '生命周期只以运行根目录中的 `内部索引/运行状态.json` 为准。',
    '模型审核暂不执行：不要执行独立审核、comparison、Reviewer 或审核触发的定向修订。只执行规划、分析与报告；不伪造审核结论。若旧冻结脚本要求审核才能交付，保留已生成结果，明确报告兼容阻塞并结束，不为满足旧 gate 调用模型审核。',
    managedReview ? '本任务由宿主派发独立 Reviewer。完成阶段 03 后保存并发布分析与用例，结束本轮回复等待宿主；不要执行阶段 04/05，不自行派发或编写独立审查结论。收到宿主复核或修订消息后，只按该消息继续当前 Run。' : null,
    '',
    '现在读取运行请求并执行。',
  ].filter(Boolean).join('\n')
  const runDetails = [
    `冻结 task contract：${run.request_path ?? '由 Graph 返回的当前 Run 输入'}`,
    `Run ID：${run.run_id}`,
    `数据根目录：${run.data_root ?? resolvedDataRoot}`,
  ]
  const externalPrompt = [
    '立即执行 Desktop 已经创建好的 PANGEA source-first Run，不需要再次确认，不得调用 pangea_run_create 创建第二个 Run。',
    '必须先读取 `.opencode/agents/pangea-agent.md`，并以 OpenCode 的 PANGEA 主 Agent 规则协调当前 Run。',
    '只调用 OpenCode 插件的 pangea_action_dispatch，并传入当前 data_root、run_id 与 Graph 返回的 exact action_id；dispatch 内部负责创建或续接 worker、bind、等待和 settle。不得绕过它手工处理生命周期，也不得读取或修改其他 Run。',
    ...runDetails,
    `首批待执行 action：${JSON.stringify((Array.isArray(run.agent_actions) ? run.agent_actions : []).map(action => ({ action_id: action?.action_id, action: action?.action, stage: action?.stage })).filter(action => action.action_id))}`,
    '逐项 dispatch 首批 action；每次 dispatch 返回后继续处理其 settle 结果中新出现的 action，直到 Run 形成正式报告或 Graph 明确进入需要人工处理的终态。continue_agent 必须保持原 task_id。',
    '生命周期、质量和报告只以当前 Run 的 progress/report 为准；旧 Skill Run 只能由历史 reader 读取，不得迁移成新结果。',
    '',
    '现在从上面的首批 action 开始执行 source-first 工作流。',
  ].join('\n')
  const internalPrompt = [
    '立即执行 Desktop 已经创建好的 PANGEA source-first Run，不需要再次确认，也不要创建第二个 Run。',
    '必须先读取 `.agents/pangea/dsh.md`，再按其中的 DSH 根 Agent 生命周期规则执行。',
    ...runDetails,
    '先用以上 data_root 和 run_id 调用 pangea_action_next，让当前 DSH 会话绑定 Graph 状态；随后只对返回的 exact action_id 调用 pangea_action_dispatch。',
    '子 Agent 完成通知到达后，第一且唯一的工作流调用是对该 exact action_id 执行 pangea_action_settle；再继续 dispatch settle 返回的新 action。不得手工 bind、猜 task_id 或读取其他 Run。',
    '最终只以当前 Run 的 lifecycle_status、quality_status 和正式报告为准；UNRESOLVED 只报告具体原因，不泛化反问用户要新开 Run 还是继续修。',
    '',
    '现在读取当前 action 并执行 source-first 工作流。',
  ].join('\n')
  const prompt = semantic ? (runtime && selectedProvider
    ? selectedProvider === 'pangea-opencode' ? externalPrompt : 'Desktop 宿主按 Graph 派发当前 Run 的 worker。'
    : internalPrompt) : legacyPrompt
  if (runtime && selectedProvider) {
    const parent = runtimeService(runtime, 'agents')?.get?.(sessionId)
    const providerOption = acpProviderOption(selectedProvider, env)
    const resolvedCommand = providerOption?.resolved_command ?? providerOption?.command
    const launcherKind = providerOption?.launcher_kind
      ?? (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(resolvedCommand ?? '') ? 'windows-batch' : 'direct')
    const launchContext = {
      configured_command: providerOption?.command,
      resolved_command: resolvedCommand,
      launcher_kind: launcherKind,
      launcher_command: launcherKind === 'windows-batch' ? env.ComSpec ?? 'cmd.exe' : resolvedCommand,
      cwd: root,
    }
    const acpLifecycle = {
      ...lifecycle,
      launchContext,
      inspectRun: async () => withRunReports(await runner({
        cwd: root,
        args: ['runs', 'get', '--data-root', resolvedDataRoot, '--run-id', run.run_id],
      }), resolvedDataRoot),
      ...(semantic ? { continuationPrompt: () => `${prompt}\n继续当前 Run，从 pangea_action_next 返回的 action 恢复执行。` } : {}),
      onTurnEvent: event => emitLaunch(onEvent, { status: 'ok', provider: selectedProvider, run_id: run.run_id, ...event }),
      ...(semantic ? {
        startRun: ({ pangeaAcp, parent, signal }) => createSourceFirstAcpRun({
          runtime, pangeaAcp, parent, signal, providerId: selectedProvider, agentModel: request.agent_model,
          admission: updateAdmission(runtime),
          cwd: root, dataRoot: resolvedDataRoot, sourceInput: { ...input, scenario: request.scenario },
          runId: run.run_id, runner, python: env.PANGEA_PYTHON, mode: request.mode,
          attemptId: lifecycle.attemptId, runtimeInstanceId: lifecycle.runtimeInstanceId,
          executionIds: executionRecovery?.execution_ids === true,
          onEvent: event => emitLaunch(onEvent, { status: 'ok', provider: selectedProvider, run_id: run.run_id, ...event }),
        }),
      } : {}),
    }
    if (managedReview) {
      acpLifecycle.review = createAnalysisReview({
        binding: { ...lifecycle.reviewBinding, run_id: run.run_id, run_root: run.run_root, request_path: run.request_path, data_root: resolvedDataRoot },
        verifyCases: ({ reviewRequestId, formal, signal }) => runner({
          cwd: root, signal,
          args: ['runs', 'verify-cases', '--data-root', resolvedDataRoot, '--run-id', run.run_id,
            '--review-request-id', reviewRequestId, ...(formal ? ['--formal'] : [])],
        }),
        startReviewer: async (reviewPrompt, signal) => {
          await emitLaunch(onEvent, { stage: 'reviewer_spawn', status: 'start', run_id: run.run_id })
          const reviewer = await pangeaAcp.start(selectedProvider, {
            label: `PANGEA 独立复核 · ${request.target}`, prompt: [{ type: 'text', text: reviewPrompt }], parent, signal,
            ...(request.agent_model ? { agentOptions: { model: request.agent_model } } : {}),
          })
          await emitLaunch(onEvent, { stage: 'reviewer_session_created', status: 'ok', run_id: run.run_id,
            agent_session_id: String(reviewer.id), ...acpRunDiagnostics(reviewer) })
          return reviewer
        },
        record: async value => {
          await lifecycle.onReviewState(value)
          await emitLaunch(onEvent, { ...value, stage: 'reviewer_state', status: 'ok', review_status: value.status, semantic_verdict: value.verdict })
        },
      })
    }
    const jobId = await launchStep(onEvent, 'acp_job_create', () => {
      lifecycle.assertLaunchAllowed?.()
      lifecycle.onSubmitted?.()
      return startAcpJob(runtime, pangeaAcp, parent, selectedProvider, prompt, `PANGEA · ${request.target} · ${selectedProvider}`, onEvent, acpLifecycle, request.agent_model)
    }, value => ({ job_id: value, provider: selectedProvider, requested_model: request.agent_model }))
    await emitLaunch(onEvent, { stage: 'skill_started', status: 'ok', session_id: sessionId, job_id: jobId, provider: selectedProvider, run_id: run.run_id, message: 'Codetalks Skill ACP 分析已启动。' })
    return { status: 'ok', session_id: sessionId, job_id: jobId, provider: selectedProvider, input: request, data_root: resolvedDataRoot, model: selectedModel, run }
  }
  await launchStep(onEvent, 'prompt_submit', async () => {
    lifecycle.assertLaunchAllowed?.()
    lifecycle.onSubmitted?.()
    apiValue(await api.sessions.prompt(rpc({ sessionId, mode: 'queue', content: [{ type: 'text', text: prompt }] })))
  }, () => ({ session_id: sessionId }))
  await emitLaunch(onEvent, { stage: semantic ? 'source_first_started' : 'skill_started', status: 'ok', session_id: sessionId, run_id: run.run_id, message: 'PANGEA source-first 分析会话已启动。' })
  return { status: 'ok', session_id: sessionId, input: request, data_root: resolvedDataRoot, model: selectedModel, run }
}

export async function createTaskConversation(api, { cwd, title }) {
  const root = workspaceRoot(cwd)
  const sessionId = await createDshSession(api, root, textTitle(title))
  return { status: 'ok', session_id: sessionId }
}

function textTitle(value) {
  const title = typeof value === 'string' ? value.trim() : ''
  return title || 'PANGEA 任务会话'
}

export async function stopAnalysisRun({ cwd, dataRoot, runId, runner = runPangea }) {
  const root = workspaceRoot(cwd)
  const resolvedDataRoot = dataRootFor(root, dataRoot)
  if (typeof runId !== 'string' || runId.trim() === '') throw new Error('run_id is required')
  const acknowledge = sourceFirstStopReceiptHandler({ dataRoot: resolvedDataRoot, runId: runId.trim() })
  const run = await runner({
    cwd: root,
    args: ['runs', 'stop', '--data-root', resolvedDataRoot, '--run-id', runId.trim()],
  })
  await acknowledge?.(run)
  return { status: 'ok', data_root: resolvedDataRoot, run }
}

export async function resumeAnalysisRun({ cwd, dataRoot, runId, runner = runPangea }) {
  const root = workspaceRoot(cwd)
  const resolvedDataRoot = dataRootFor(root, dataRoot)
  if (typeof runId !== 'string' || runId.trim() === '') throw new Error('run_id is required')
  const run = await resumeRun(root, { dataRoot: resolvedDataRoot, runId: runId.trim() }, runner)
  return { status: 'ok', data_root: resolvedDataRoot, run }
}

export { dataRootFor }
