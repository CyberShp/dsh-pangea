import { validateScope } from './repositories/scope.js'
import { analysisOptions, reviewSettings, SCENE_PROFILE } from './analysis-scenes.js'
import { runProvenance } from './runtime-provenance.js'
import { normalizeIncrementalRequest } from './incremental-request.js'
import { normalizeFlowBaseline, normalizeModelSettings } from './flow-baseline.js'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const PANGEA_MARKER = path.join('.agents', 'pangea', 'dsh.md')
const PENDING_REQUEST = path.join('pangea-data', '.pangea', 'pending-skill-request.json')
const SOURCE_FIRST_VERSION = 'source-first-v1'
const REQUIRED_ANALYSIS_SKILL = Object.freeze({ skill_id: 'codetalks-skill', version: '1.4.9' })
const ANALYSIS_SCENARIOS = new Set(['risk-analysis', 'branch-analysis', 'coverage-analysis', 'module-analysis', 'issue-regression', 'root-cause', 'special-risk', 'custom'])
const ANALYSIS_MODES = new Set(['speed', 'depth'])

export function normalizeSourceScope(values, repository) {
  const items = Array.isArray(values) ? values : []
  const repositoryName = typeof repository === 'string' ? repository.trim() : ''
  return [...new Set(items.map(item => {
    const original = typeof item === 'string' ? item.trim() : ''
    let value = original.replace(/^['"]|['"]$/g, '')
    if (/^file:\/\//i.test(value)) value = value.replace(/^file:\/\/+?/i, '')
    if (!value) return ''
    const absolute = path.win32.isAbsolute(value) || path.posix.isAbsolute(value)
    if (!absolute) return value.replaceAll('\\', '/').replace(/^\.\/+/, '')
    const parts = value.split(/[\\/]+/).filter(Boolean)
    const repositoryIndex = parts.map(part => part.toLowerCase()).lastIndexOf(repositoryName.toLowerCase())
    if (!repositoryName || repositoryIndex < 0) {
      throw new Error(`源码范围不属于已选仓库“${repositoryName}”：${original}。请粘贴该仓库内的地址，或填写仓库相对路径。`)
    }
    return parts.slice(repositoryIndex + 1).join('/') || '.'
  }).filter(Boolean))]
}

export function assertCodetalksSkill(capabilities) {
  const skill = capabilities?.analysis_skill
  if (skill?.skill_id !== REQUIRED_ANALYSIS_SKILL.skill_id || skill?.version !== REQUIRED_ANALYSIS_SKILL.version) {
    throw new Error(`PANGEA backend must provide ${REQUIRED_ANALYSIS_SKILL.skill_id} ${REQUIRED_ANALYSIS_SKILL.version}`)
  }
  return skill
}

export function workspaceRoot(cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') throw new Error('workspace cwd is required')
  let cursor = path.resolve(cwd)
  while (true) {
    if (existsSync(path.join(cursor, PANGEA_MARKER))) return cursor
    const parent = path.dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  throw new Error(`PANGEA workspace not found from: ${cwd}`)
}

function pythonExecutable(root) {
  if (typeof process.env.PANGEA_PYTHON === 'string' && process.env.PANGEA_PYTHON.trim() !== '') {
    return process.env.PANGEA_PYTHON
  }
  const candidates = process.platform === 'win32'
    ? [path.join(root, '.venv', 'Scripts', 'python.exe'), 'python']
    : [path.join(root, '.venv', 'bin', 'python'), 'python3']
  return candidates.find(candidate => !path.isAbsolute(candidate) || existsSync(candidate))
}

function parseEnvelope(stdout) {
  const lines = stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(lines[index])
      if (value?.api_version === '1.0' && typeof value.ok === 'boolean') return value
    } catch {
      // Only the PANGEA JSON envelope is accepted.
    }
  }
  throw new Error('PANGEA CLI did not return a JSON envelope')
}

// The binding comes only from the host's catalog. Do not copy options from
// the renderer into CLI arguments or mutate the environment shared by tasks.
export async function runCoverageCommand({ cwd, args, runner, binding }) {
  if (!binding) return runner({ cwd, args })
  if (args[0] === 'assets' && !binding.root) throw new Error(binding.reason)
  const result = await runner({ cwd, args: [...args, '--coverage-skill-root', binding.root] })
  if (args[0] !== 'system') return result
  const skill = binding.root
    ? { ...result.coverage_query_skill, name: binding.name }
    : { available: false, name: binding.name, reason: binding.reason, root_path: null, missing_files: [] }
  return { ...result, coverage_query_skill: skill }
}

export function runPangea({ cwd, args, signal }) {
  if (signal?.aborted) return Promise.reject(new Error('PANGEA CLI 已取消'))
  const root = workspaceRoot(cwd)
  const executable = pythonExecutable(root)
  return new Promise((resolve, reject) => {
    const cancelDirectory = signal && args[0] === 'runs' && args[1] === 'verify-cases'
      ? mkdtempSync(path.join(os.tmpdir(), 'pangea-verification-cancel-')) : null
    const cancelFile = cancelDirectory ? path.join(cancelDirectory, 'cancel') : null
    const cleanup = () => { signal?.removeEventListener('abort', abort); if (cancelDirectory) rmSync(cancelDirectory, { recursive: true, force: true }) }
    const child = spawn(executable, ['-m', 'pangea_agent.cli.main', ...args, ...(cancelFile ? ['--cancel-file', cancelFile] : [])], {
      cwd: root,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONPATH: [path.join(root, 'src'), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const abort = () => {
      // Let the Python owner terminate its probe Job and release the profile/ACLs.
      if (cancelFile) { writeFileSync(cancelFile, 'cancelled'); return }
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        killer.once('error', () => child.kill())
      } else child.kill()
    }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.once('error', error => { cleanup(); reject(error) })
    child.once('close', code => {
      cleanup()
      if (signal?.aborted) { reject(new Error('PANGEA CLI 已取消')); return }
      try {
        const envelope = parseEnvelope(stdout)
        if (code !== 0 || envelope.ok !== true) {
          const message = envelope.error?.message || stderr.trim() || `PANGEA CLI exited with ${code}`
          const detail = typeof envelope.error?.detail === 'string' ? envelope.error.detail.trim() : ''
          reject(new Error(detail ? `${message}\nPython 调用位置：\n${detail.slice(-6000)}` : message))
          return
        }
        resolve(envelope.result)
      } catch (error) {
        reject(new Error(/页面文件太小|paging file is too small|WinError 1455/i.test(stderr) ? `Windows 提交内存不足，Python 尚未启动；请检查已提交内存、页面文件及残留进程。\n${stderr.trim()}` : stderr.trim() || error.message))
      }
    })
  })
}

export async function createRun(cwd, input, runner = runPangea) {
  const root = workspaceRoot(cwd)
  if (input.incremental_request?.mode !== 'supplement') {
    const dataRoot = typeof input.data_root === 'string' && input.data_root.trim() ? path.resolve(root, input.data_root) : path.join(root, 'pangea-data')
    const checked = await validateScope({ dataRoot, repository: input.repository, source_scope: input.source_scope })
    input = { ...input, source_scope: checked.normalized_scope }
    for (const source of input.incremental_request ? [] : input.test_tool_sources || []) await validateScope({ dataRoot, repository: source.repo_id, source_scope: source.paths })
  }
  const detected = await runner({ cwd: root, args: ['system', 'capabilities', '--data-root', typeof input.data_root === 'string' ? path.resolve(root, input.data_root) : path.join(root, 'pangea-data')] })
  if (supportsSourceFirst(detected)) return createSourceFirstRun(cwd, input, runner)
  reviewSettings(input, detected)
  relatedRepositoryFields(input, detected)
  if (input.source_investigation_policy != null) throw new Error('当前分析引擎不支持仓内追查，请更新配套组件')
  if (input.incremental_request != null) throw new Error('当前分析引擎不支持定向补充或变更分析，请更新配套组件')
  if (input.flow_baseline != null) throw new Error('当前分析引擎不支持流程基线，请更新配套组件')
  if (input.test_tool_sources?.length) throw new Error('测试工具代码参考需要 source-first 分析引擎')
  const rejectedFields = ['focus', 'test_case_examples', 'context_scope'].filter(field => Object.hasOwn(input ?? {}, field))
  if (rejectedFields.length) throw new Error(`新建分析不支持字段：${rejectedFields.join(', ')}`)
  const pendingPath = path.join(root, PENDING_REQUEST)
  const dataRoot = typeof input.data_root === 'string' && input.data_root.trim() !== ''
    ? path.resolve(root, input.data_root)
    : path.join(root, 'pangea-data')
  const scenario = input.scenario ?? 'module-analysis'
  const mode = input.mode ?? 'depth'
  if (!ANALYSIS_SCENARIOS.has(scenario)) throw new Error(`不支持的分析场景：${scenario}`)
  if (!ANALYSIS_MODES.has(mode)) throw new Error(`不支持的分析模式：${mode}`)
  const request = {
    request_version: '2.0',
    data_root: dataRoot,
    repository: input.repository,
    target: input.target,
    source_scope: normalizeSourceScope(input.source_scope, input.repository),
    ...(input.test_tool_sources?.length ? { test_tool_sources: input.test_tool_sources, expected_test_tool_revision: input.expected_test_tool_revision } : {}),
    ...(input.expected_scope_revision ? { expected_scope_revision: input.expected_scope_revision } : {}),
    asset_ids: input.asset_ids ?? [],
    scenario,
    ...(scenario === 'coverage-analysis' ? { coverage_input: input.coverage_input } : {}),
    mode,
  }
  const capabilities = await runner({
    cwd: root,
    args: ['system', 'capabilities', '--data-root', dataRoot],
  })
  assertCodetalksSkill(capabilities)
  await mkdir(path.dirname(pendingPath), { recursive: true })
  await rm(pendingPath, { force: true })
  await writeFile(pendingPath, `${JSON.stringify(request, null, 2)}\n`, 'utf8')
  try {
    return await runner({ cwd: root, args: ['runs', 'create', '--request', pendingPath] })
  } finally {
    await rm(pendingPath, { force: true })
  }
}

export async function resumeRun(cwd, { dataRoot, runId, hostQuiescent = false }, runner = runPangea) {
  const root = workspaceRoot(cwd)
  const resolvedDataRoot = typeof dataRoot === 'string' && dataRoot.trim() !== ''
    ? path.resolve(root, dataRoot)
    : path.join(root, 'pangea-data')
  if (typeof runId !== 'string' || runId.trim() === '') throw new Error('run_id is required')
  const result = await runner({
    cwd: root,
    args: ['runs', 'resume', '--data-root', resolvedDataRoot, '--run-id', runId.trim(), ...(hostQuiescent ? ['--host-quiescent'] : [])],
  })
  if (result?.requires_host_quiescence === true) throw new Error(result.blocked_reason ?? result.execution_view?.recovery?.blocked_reason ?? '原执行尚未确认结束，不能创建新的续跑会话')
  return result
}

export async function runSourceFirstCommand(cwd, args, runner = runPangea) {
  const root = workspaceRoot(cwd)
  if (!Array.isArray(args) || args.length === 0 || args.some(item => typeof item !== 'string' || item.trim() === '')) {
    throw new TypeError('PANGEA command arguments must be non-empty strings')
  }
  return runner({ cwd: root, args })
}

// The DSH lifecycle policy needs the same deterministic CLI boundary as the
// explicit source-first tools.  Keep the adapter operation and its identity
// fields together so a dispatched child can only bind/settle the Graph action
// that created it.
export async function runAdapter(cwd, operation, input) {
  if (!['bind', 'settle'].includes(operation)) throw new Error(`unsupported PANGEA adapter operation: ${operation}`)
  const values = [
    'adapter', operation,
    '--data-root', input?.data_root,
    '--run-id', input?.run_id,
    '--action-id', input?.action_id,
  ]
  if (operation === 'bind') values.push('--task-id', input?.task_id)
  return runSourceFirstCommand(cwd, values)
}

export function assertSourceFirstCapabilities(capabilities) {
  const versions = Array.isArray(capabilities?.workflow_versions)
    ? capabilities.workflow_versions
    : []
  if (!versions.includes(SOURCE_FIRST_VERSION) && capabilities?.source_first?.version !== SOURCE_FIRST_VERSION) {
    throw new Error(`PANGEA backend must provide ${SOURCE_FIRST_VERSION}`)
  }
  return capabilities.source_first ?? { version: SOURCE_FIRST_VERSION }
}

async function createSourceFirstRun(cwd, input, runner = runPangea) {
  if (input.flow_baseline != null && input.analysis_profile !== SCENE_PROFILE) throw new Error('流程基线仅支持当前业务分析场景版本，请新建分析')
  const root = workspaceRoot(cwd)
  const pendingPath = path.join(root, path.dirname(PENDING_REQUEST), `pending-source-first-${randomUUID()}.json`)
  const dataRoot = typeof input.data_root === 'string' && input.data_root.trim() !== ''
    ? path.resolve(root, input.data_root)
    : path.join(root, 'pangea-data')
  const request = {
    workflow_version: SOURCE_FIRST_VERSION,
    ...(Object.hasOwn(input, 'source_investigation_policy') ? { source_investigation_policy: input.source_investigation_policy ?? null } : {}),
    runtime_provenance: runProvenance(root),
    ...(input.analysis_profile ? { analysis_profile: input.analysis_profile } : {}),
    ...(input.asset_revisions ? { asset_revisions: input.asset_revisions } : {}),
    analysis_settings: {
      scenario: input.scenario ?? 'module-analysis',
      mode: input.mode ?? 'depth',
      ...(input.objective ? { objective: input.objective } : {}),
      ...(input.dts_context && typeof input.dts_context === 'object' ? { dts_context: input.dts_context } : {}),
    },
    data_root: dataRoot,
    repository: input.repository,
    target: input.target,
    ...(input.incremental_request != null ? { incremental_request: normalizeIncrementalRequest(input.incremental_request) } : {}),
    ...(input.flow_baseline != null ? { flow_baseline: normalizeFlowBaseline(input.flow_baseline) } : {}),
    ...(normalizeModelSettings(input.model_settings) ? { model_settings: normalizeModelSettings(input.model_settings) } : {}),
    source_scope: normalizeSourceScope(input.source_scope, input.repository),
    ...(input.test_tool_sources?.length ? { test_tool_sources: input.test_tool_sources, expected_test_tool_revision: input.expected_test_tool_revision } : {}),
    ...(input.expected_scope_revision ? { expected_scope_revision: input.expected_scope_revision } : {}),
    ...(Array.isArray(input.context_scope) ? { context_scope: normalizeSourceScope(input.context_scope, input.repository) } : {}),
    asset_ids: input.asset_ids ?? [],
    focus: Array.isArray(input.focus) ? input.focus : [],
    test_case_examples: Array.isArray(input.test_case_examples) ? input.test_case_examples : [],
    ...(typeof input.runtime_commit === 'string' && input.runtime_commit.trim() ? { runtime_commit: input.runtime_commit.trim() } : {}),
    ...(typeof input.model_id === 'string' && input.model_id.trim() ? { model_id: input.model_id.trim() } : {}),
    ...(Number.isInteger(input.effective_context_budget) && input.effective_context_budget > 0
      ? { effective_context_budget: input.effective_context_budget }
      : {}),
  }
  const capabilities = await runner({
    cwd: root,
    args: ['system', 'capabilities', '--data-root', dataRoot],
  })
  assertSourceFirstCapabilities(capabilities)
  Object.assign(request.analysis_settings, reviewSettings(input, capabilities))
  Object.assign(request, relatedRepositoryFields(input, capabilities))
  if (request.source_investigation_policy != null && (request.source_investigation_policy !== 'repository-local-v1' || !capabilities.source_first?.contract_fields?.includes('source_investigation_policy'))) throw new Error('当前分析引擎不支持仓内追查，请更新配套组件')
  if (request.incremental_request && !capabilities.source_first?.contract_fields?.includes('incremental_request')) throw new Error('当前分析引擎不支持定向补充或变更分析，请更新配套组件')
  if (request.flow_baseline && !capabilities.source_first?.contract_fields?.includes('flow_baseline')) throw new Error('当前分析引擎不支持流程基线，请更新配套组件')
  if (!capabilities.source_first?.contract_fields?.includes('model_settings')) delete request.model_settings
  const options = analysisOptions(capabilities, input.analysis_profile)
  if (input.objective && !options.objectives?.includes(input.objective)) throw new Error('当前分析引擎不支持所选分析目标，请更新配套组件')
  if (!options.scenarios?.includes(request.analysis_settings.scenario) || !options.modes?.includes(request.analysis_settings.mode) || (input.coverage_input != null && options.coverage_input !== true)) throw new Error('当前分析引擎不支持所选分析设置')
  if (input.analysis_profile === SCENE_PROFILE && ['analysis_profile', 'analysis_settings', 'asset_revisions'].some(field => !capabilities.source_first?.contract_fields?.includes(field))) throw new Error('引擎缺少场景或资产修订合同支持')
  for (const field of ['analysis_settings', 'runtime_provenance']) if (!capabilities.source_first?.contract_fields?.includes(field)) delete request[field]
  await mkdir(path.dirname(pendingPath), { recursive: true })
  await writeFile(pendingPath, `${JSON.stringify(request, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
  try {
    return await runner({ cwd: root, args: ['runs', 'create', '--contract', pendingPath] })
  } finally {
    await rm(pendingPath, { force: true })
  }
}


export function supportsSourceFirst(capabilities) {
  return capabilities?.workflow_versions?.includes(SOURCE_FIRST_VERSION) || capabilities?.source_first?.version === SOURCE_FIRST_VERSION
}

// Related repositories are explicit read-only search permissions, independent
// of the primary source scope and any directories selected as test tools.
export function relatedRepositoryFields(input, capabilities, { resume = false } = {}) {
  const ids = input?.related_repositories
  if (ids === undefined || (Array.isArray(ids) && !ids.length)) return {}
  if (!Array.isArray(ids)) throw new Error('关联源码仓必须是仓库名数组')
  const fields = capabilities?.source_first?.contract_fields
  if (!supportsSourceFirst(capabilities) || !Array.isArray(fields)
    || !fields.includes('related_repositories') || !fields.includes('source_investigation_policy')) {
    throw new Error('当前分析引擎不支持关联源码仓，请更新配套组件')
  }
  if (input.analysis_profile !== SCENE_PROFILE || input.source_investigation_policy !== 'repository-local-v1') {
    throw new Error('关联源码仓仅支持 behavior-test-v2 和 repository-local-v1')
  }
  analysisOptions(capabilities, SCENE_PROFILE)
  const primary = typeof input.repository === 'string' ? input.repository.trim() : ''
  if (!primary || input.repositories?.length) throw new Error('关联源码仓需要单个主仓')
  const frozen = resume || input.incremental_request?.mode === 'supplement'
  const seen = new Set()
  for (const id of ids) {
    if (typeof id !== 'string' || !id || id.trim() !== id || ['.', '..'].includes(id)
      || /[\\/:\0]/.test(id) || id.startsWith('.pangea-import-')) throw new Error('关联源码仓必须使用已登记的仓库名')
    if (id === primary) throw new Error('关联源码仓不能包含主仓')
    if (seen.has(id)) throw new Error('关联源码仓不能重复')
    if (!frozen && (!Array.isArray(capabilities.repositories) || !capabilities.repositories.includes(id))) {
      throw new Error('关联源码仓未登记：' + id)
    }
    seen.add(id)
  }
  return { related_repositories: [...ids] }
}

export async function listDtsPatterns(cwd, { dataRoot, track, status, query, cursor, limit } = {}, runner = runPangea) {
  const args = ['dts-patterns', 'list']
  if (dataRoot) args.push('--data-root', String(dataRoot))
  if (track) args.push('--track', String(track))
  if (status) args.push('--status', String(status))
  if (query) args.push('--query', String(query))
  if (Number.isInteger(cursor)) args.push('--cursor', String(cursor))
  if (Number.isInteger(limit)) args.push('--limit', String(limit))
  return runSourceFirstCommand(cwd, args, runner)
}

export async function getDtsPattern(cwd, { dataRoot, patternId }, runner = runPangea) {
  const args = ['dts-patterns', 'get', '--pattern-id', String(patternId)]
  if (dataRoot) args.push('--data-root', String(dataRoot))
  return runSourceFirstCommand(cwd, args, runner)
}

export async function ingestDtsFile(cwd, { dataRoot, filePath, sourceKind }, runner = runPangea) {
  const args = ['dts-patterns', 'ingest', '--path', String(filePath)]
  if (dataRoot) args.push('--data-root', String(dataRoot))
  if (sourceKind) args.push('--source-kind', String(sourceKind))
  return runSourceFirstCommand(cwd, args, runner)
}

export async function setDtsPatternStatus(cwd, { dataRoot, patternId, status }, runner = runPangea) {
  const args = ['dts-patterns', 'set-status', '--pattern-id', String(patternId), '--status', String(status)]
  if (dataRoot) args.push('--data-root', String(dataRoot))
  return runSourceFirstCommand(cwd, args, runner)
}
