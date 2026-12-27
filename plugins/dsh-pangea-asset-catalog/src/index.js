import { dshControllers } from '../../dsh-pangea-companion/src/dsh-controllers.js'
import { acpService } from '../../dsh-pangea-companion/src/acp-runtime.js'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { AssetActionRuntime, dataRootFor, runPangea } from './pangea-api.js'
import { MethodologyCandidateRuntime } from './methodology-runtime.js'
import { AssetExtractionQueue } from './extraction-queue.js'
import { installAssetUpdateAdmission } from './update-admission.js'
import {
  attestTestCapability,
  configureOfficialKnowledgePack,
  deleteCommandReference,
  deleteTestCapabilityDraft,
  getCommandReferenceDetail,
  getTestCapabilityDetail,
  importCapabilitiesFromSpreadsheet,
  importCommandReferenceSpreadsheet,
  importTestCapabilitiesBatch,
  listTestCapabilities,
  resolveCapabilityConflict,
  saveTestCapability,
} from './capability-catalog.js'
import { acpProviderOption } from '../../dsh-pangea-companion/src/workbench-api.js'

export const name = 'dsh-pangea-asset-catalog'
export const inject = ['tools', 'webServer', 'sessionController', 'workspaceController', 'llm', 'settingsController', 'credentials', 'agents']

const API_PATH = '/api/pangea-asset-catalog/state'
const PAGE_SIZES = new Set([20, 50, 100])
const ASSET_TYPES = new Set(['requirement', 'design', 'historical_defect', 'reference', 'coverage', 'test_case_example'])
const ASSET_STATUSES = new Set(['imported', 'extracting', 'awaiting_review', 'available', 'no_items', 'rejected', 'failed', 'archived'])
const KNOWLEDGE_KINDS = new Set(['semantic', 'evidence'])
const MAX_IMPORT_BYTES = 24 * 1024 * 1024
const MAX_MERGE_FILES = 200

function extractionRuntime(runtime) { return runtime.queue ?? runtime }

export function extractionJobs({ cwd, dataRoot, assetIds, runtime }) {
  if (assetIds.length > 100 || assetIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 200)) {
    throw new Error('处理记录查询最多支持 100 个有效资产编号')
  }
  const resolvedDataRoot = dataRootFor(cwd, dataRoot)
  return { status: 'ok', jobs: Object.fromEntries([...new Set(assetIds)].map(id => [id, extractionRuntime(runtime).job(resolvedDataRoot, id)])) }
}

function workspaceCwd(exec) {
  const cwd = exec?.agent?.session?.header?.cwd
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function sameOriginBrowserRequest(req) {
  if (req.headers['sec-fetch-site'] === 'same-origin') return true
  const origin = req.headers.origin
  const host = req.headers.host
  if (typeof origin !== 'string' || typeof host !== 'string') return false
  try { return new URL(origin).host === host } catch { return false }
}

async function readBody(req) {
  let body = ''
  for await (const chunk of req) {
    body += chunk.toString('utf8')
    if (body.length > 34 * 1024 * 1024) throw new Error('request body is too large')
  }
  const value = JSON.parse(body || '{}')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('request body must be an object')
  return value
}

function validateUploadFileName(fileName) {
  if (
    typeof fileName !== 'string'
    || fileName.trim() === ''
    || fileName.includes('/')
    || fileName.includes('\\')
    || path.basename(fileName) !== fileName
  ) {
    throw new Error('导入文件名无效')
  }
  return fileName
}

function decodeUploadBase64(fileData, label = '导入文件') {
  if (typeof fileData !== 'string' || fileData.trim() === '') {
    throw new Error(`请选择要导入的文件`)
  }
  const encoded = fileData.trim()
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error(`${label}编码无效`)
  const content = Buffer.from(encoded, 'base64')
  if (content.length === 0) throw new Error(`${label}内容为空`)
  if (content.length > MAX_IMPORT_BYTES) throw new Error(`${label}超过 24 MiB 限制`)
  return content
}

export async function materializeImportSource(body, dataRoot) {
  if (Array.isArray(body.files) && body.files.length > 0) {
    if (body.files.length > MAX_MERGE_FILES) {
      throw new Error(`单次合并导入最多支持 ${MAX_MERGE_FILES} 个文件`)
    }
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-asset-import-'))
    const paths = []
    let totalBytes = 0
    try {
      for (let index = 0; index < body.files.length; index += 1) {
        const entry = body.files[index]
        if (!entry || typeof entry !== 'object') throw new Error('合并导入文件项无效')
        const fileName = validateUploadFileName(entry.file_name)
        const content = decodeUploadBase64(entry.file_data, `文件「${fileName}」`)
        totalBytes += content.length
        if (totalBytes > MAX_IMPORT_BYTES) throw new Error('合并导入文件总大小超过 24 MiB 限制')
        const slotDir = path.join(temporaryRoot, String(index + 1).padStart(3, '0'))
        await mkdir(slotDir, { recursive: true })
        const temporaryPath = path.join(slotDir, fileName)
        await writeFile(temporaryPath, content)
        paths.push(temporaryPath)
      }
      return {
        path: paths[0],
        paths,
        cleanup: () => rm(temporaryRoot, { recursive: true, force: true }),
      }
    } catch (error) {
      await rm(temporaryRoot, { recursive: true, force: true })
      throw error
    }
  }
  if (typeof body.path === 'string' && body.path.trim() !== '') {
    const trimmed = body.path.trim()
    return { path: trimmed, paths: [trimmed], cleanup: async () => {} }
  }
  if (typeof body.file_data !== 'string' || body.file_data.trim() === '') {
    throw new Error('请选择要导入的文件')
  }
  const fileName = validateUploadFileName(body.file_name)
  const content = decodeUploadBase64(body.file_data, '导入文件')
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-asset-import-'))
  const temporaryPath = path.join(temporaryRoot, fileName)
  await writeFile(temporaryPath, content)
  return {
    path: temporaryPath,
    paths: [temporaryPath],
    cleanup: () => rm(temporaryRoot, { recursive: true, force: true }),
  }
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function listOptions(searchParams) {
  const pageSizeValue = positiveInteger(searchParams.get('page_size'), 20)
  const typeValue = searchParams.get('type') ?? ''
  const statusValue = searchParams.get('status') ?? ''
  const kindValue = searchParams.get('kind') ?? ''
  const repositoryValue = (searchParams.get('repository_id') ?? '').trim().slice(0, 200)
  const moduleValue = (searchParams.get('module_tag') ?? '').trim().slice(0, 200)
  return {
    page: positiveInteger(searchParams.get('page'), 1),
    pageSize: PAGE_SIZES.has(pageSizeValue) ? pageSizeValue : 20,
    type: ASSET_TYPES.has(typeValue) ? typeValue : '',
    status: ASSET_STATUSES.has(statusValue) ? statusValue : '',
    kind: KNOWLEDGE_KINDS.has(kindValue) ? kindValue : '',
    repositoryId: repositoryValue,
    moduleTag: moduleValue,
    query: (searchParams.get('q') ?? '').trim().slice(0, 200),
  }
}

export function assetFeatures(capabilities) {
  const declared = capabilities?.asset_operations
  if (declared) return Object.fromEntries(['metadata', 'restore', 'revisions', 'item_review', 'preview', 'list_filters'].map(key => [key, declared[key] === true]))
  // Older runtimes predate operation discovery; retain their known CLI contract.
  const legacy = !(capabilities?.source_first?.version === 'source-first-v1' || capabilities?.workflow_versions?.includes('source-first-v1'))
  return { metadata: legacy, restore: legacy, revisions: legacy, item_review: legacy, preview: legacy, list_filters: legacy }
}

async function importPreview({ cwd, args, semantic, sourcePath }) {
  if (!semantic) return runPangea({ cwd, args })
  const content = await readFile(sourcePath)
  return { source_name: path.basename(sourcePath), source_size: content.length,
    source_sha256: createHash('sha256').update(content).digest('hex'), conflicts: [], duplicate: null }
}

export async function semanticAssetList({ cwd, dataRoot, options, runtime, runner = runPangea }) {
  const items = []
  let cursor = 0
  do {
    const page = await runner({ cwd, args: ['assets', 'list', '--data-root', dataRoot, '--cursor', String(cursor), '--limit', '200'] })
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor !== null && cursor !== undefined)
  const displayStatus = item => item.status !== 'archived' && ['failed', 'interrupted', 'needs_attention'].includes(runtime && extractionRuntime(runtime).job(dataRoot, item.asset_id)?.status) ? 'failed' : item.status
  const filtered = items.filter(item => (options.status ? displayStatus(item) === options.status : item.status !== 'archived')
    && (!options.type || item.asset_type === options.type)
    && (!options.query || [item.asset_id, item.title, item.source_path].join(' ').toLowerCase().includes(options.query.toLowerCase())))
  const start = (options.page - 1) * options.pageSize
  return { items: filtered.slice(start, start + options.pageSize), total: filtered.length,
    summary: { total: filtered.length, available: filtered.filter(x => x.status === 'available').length,
      review: filtered.filter(x => x.status === 'awaiting_review').length, failed: filtered.filter(x => displayStatus(x) === 'failed').length } }
}

const ASSET_CAPABILITIES_CACHE = new Map()
const ASSET_METHODOLOGIES_CACHE = new Map()
const ASSET_CAPABILITIES_TTL_MS = 60_000
const ASSET_METHODOLOGIES_TTL_MS = 30_000

async function cachedAssetCapabilities(cwd, resolvedDataRoot) {
  const key = `${cwd ?? ''}\0${resolvedDataRoot}`
  const cached = ASSET_CAPABILITIES_CACHE.get(key)
  if (cached && Date.now() - cached.at < ASSET_CAPABILITIES_TTL_MS) return cached.value
  const value = await runPangea({ cwd, args: ['system', 'capabilities', '--data-root', resolvedDataRoot] })
  ASSET_CAPABILITIES_CACHE.set(key, { at: Date.now(), value })
  return value
}

async function cachedMethodologiesList(cwd, resolvedDataRoot) {
  const key = `${cwd ?? ''}\0${resolvedDataRoot}`
  const cached = ASSET_METHODOLOGIES_CACHE.get(key)
  if (cached && Date.now() - cached.at < ASSET_METHODOLOGIES_TTL_MS) return cached.value
  const value = await runPangea({ cwd, args: ['methodologies', 'list', '--data-root', resolvedDataRoot, '--limit', '200'] })
  ASSET_METHODOLOGIES_CACHE.set(key, { at: Date.now(), value })
  return value
}

function invalidateAssetCatalogCaches(cwd, resolvedDataRoot) {
  const key = `${cwd ?? ''}\0${resolvedDataRoot}`
  ASSET_METHODOLOGIES_CACHE.delete(key)
}

async function listState({ cwd, dataRoot, runtime, options }) {
  const resolvedDataRoot = dataRootFor(cwd, dataRoot)
  const capabilities = await cachedAssetCapabilities(cwd, resolvedDataRoot)
  const features = assetFeatures(capabilities)
  const cursor = (options.page - 1) * options.pageSize
  const args = [
    'assets', 'list', '--data-root', resolvedDataRoot,
    '--cursor', String(cursor), '--limit', String(options.pageSize),
  ]
  if (options.type) args.push('--type', options.type)
  if (options.status) args.push('--status', options.status)
  else args.push('--exclude-archived')
  if (options.kind) args.push('--kind', options.kind)
  if (options.repositoryId) args.push('--repository-id', options.repositoryId)
  if (options.moduleTag) args.push('--module-tag', options.moduleTag)
  if (options.query) args.push('--query', options.query)
  const [result, methodologies, methodologyJob, testCapabilities] = await Promise.all([
    !features.list_filters ? semanticAssetList({ cwd, dataRoot: resolvedDataRoot, options, runtime }) : runPangea({ cwd, args }),
    cachedMethodologiesList(cwd, resolvedDataRoot),
    runtime.methodologies.job(cwd, resolvedDataRoot),
    listTestCapabilities(resolvedDataRoot).catch(() => ({
      available: false,
      pack_dir: '',
      official_pack_dir: '',
      official_mounted: false,
      official_git_url: '',
      official_git_branch: '',
      official_git: null,
      custom_pack: false,
      items: [],
      command_references: [],
      conflicts: [],
      counts: { total: 0, formal: 0, verified: 0, attested: 0, draft: 0, official: 0, local: 0, references: 0 },
    })),
  ])
  const totalPages = Math.max(1, Math.ceil(result.total / options.pageSize))
  return {
    status: 'ok',
    data_root: resolvedDataRoot,
    features,
    asset_types: capabilities.asset_types ?? [],
    queue_recovery_pending: runtime.queue?.needsRecovery?.(resolvedDataRoot) ?? false,
    assets: result.items.map(asset => ({
      ...asset,
      extraction_job: extractionRuntime(runtime).job(resolvedDataRoot, asset.asset_id),
    })),
    summary: result.summary ?? {},
    methodologies: {
      ...methodologies,
      candidate_schema_path: capabilities.methodologies?.candidate_schema_path ?? capabilities.candidate_schema_path ?? null,
      generation_job: methodologyJob,
    },
    test_capabilities: testCapabilities,
    pagination: {
      page: Math.min(options.page, totalPages), page_size: options.pageSize,
      total: result.total, total_pages: totalPages,
      type: options.type, status: options.status, query: options.query,
      repository_id: options.repositoryId, module_tag: options.moduleTag,
    },
  }
}

async function assetDetail({ cwd, dataRoot, runtime, assetId }) {
  const resolvedDataRoot = dataRootFor(cwd, dataRoot)
  const detail = await runPangea({
    cwd,
    args: ['assets', 'get', '--data-root', resolvedDataRoot, '--asset-id', assetId],
  })
  return {
    status: 'ok', data_root: resolvedDataRoot,
    asset: { ...detail.asset, extraction_job: extractionRuntime(runtime).job(resolvedDataRoot, assetId) },
    result: detail.result,
    normalized_preview: detail.normalized_preview ?? null,
    integrity: detail.integrity ?? null,
    allowed_steps: detail.allowed_steps ?? [],
    review: detail.review ?? null,
    failure_record: detail.failure_record ?? null,
  }
}

async function methodologyDetail({ cwd, dataRoot, methodologyId }) {
  const resolvedDataRoot = dataRootFor(cwd, dataRoot)
  return {
    status: 'ok', data_root: resolvedDataRoot,
    methodology: await runPangea({ cwd, args: ['methodologies', 'get', '--data-root', resolvedDataRoot, '--id', methodologyId] }),
  }
}

async function routeHandler(req, res, runtime) {
  if (!sameOriginBrowserRequest(req)) return json(res, 403, { status: 'error', error: 'same-origin-browser-request-required' })
  const url = new URL(req.url ?? API_PATH, 'http://localhost')
  const cwd = url.searchParams.get('cwd') ?? undefined
  const dataRoot = url.searchParams.get('data_root') ?? undefined
  const options = listOptions(url.searchParams)
  try {
    if (req.method === 'GET') {
      if (url.searchParams.get('execution_options') === '1') return json(res, 200, { status: 'ok', ...await runtime.executionOptions() })
      if (url.searchParams.get('jobs_only') === '1') return json(res, 200, extractionJobs({ cwd, dataRoot, runtime, assetIds: url.searchParams.getAll('asset_id') }))
      if (url.searchParams.get('capabilities_only') === '1') {
        const resolved = dataRootFor(cwd, dataRoot)
        return json(res, 200, { status: 'ok', data_root: resolved, test_capabilities: await listTestCapabilities(resolved) })
      }
      const capabilityId = url.searchParams.get('capability_id')
      if (capabilityId) {
        const resolved = dataRootFor(cwd, dataRoot)
        return json(res, 200, { status: 'ok', data_root: resolved, ...await getTestCapabilityDetail(resolved, capabilityId) })
      }
      const referenceId = url.searchParams.get('reference_id')
      if (referenceId) {
        const resolved = dataRootFor(cwd, dataRoot)
        return json(res, 200, { status: 'ok', data_root: resolved, ...await getCommandReferenceDetail(resolved, referenceId) })
      }
      const assetId = url.searchParams.get('asset_id')
      const methodologyId = url.searchParams.get('methodology_id')
      const value = methodologyId
        ? await methodologyDetail({ cwd, dataRoot, methodologyId })
        : assetId
        ? await assetDetail({ cwd, dataRoot, runtime, assetId })
        : await listState({ cwd, dataRoot, runtime, options })
      return json(res, 200, value)
    }
    if (req.method !== 'POST') return json(res, 405, { status: 'error', error: 'method-not-allowed' })
    const body = await readBody(req)
    if (['import', 'extract'].includes(body.action) && body.provider_id) acpProviderOption(body.provider_id)
    const resolvedDataRoot = dataRootFor(cwd, dataRoot)
    if (body.action === 'resume-queue') {
      runtime.queue?.recover(resolvedDataRoot, cwd)
      return json(res, 200, await listState({ cwd, dataRoot: resolvedDataRoot, runtime, options }))
    }
    // Cancellation must not wait for capability discovery or a full catalogue read.
    if (body.action === 'stop') {
      const result = await extractionRuntime(runtime).stop({ cwd, dataRoot: resolvedDataRoot, assetId: body.asset_id })
      return json(res, 200, { status: 'ok', ...result })
    }
    if (body.action === 'save_capability') {
      const savedCapability = await saveTestCapability(resolvedDataRoot, {
        card: body.card,
        attest: body.attest === true,
        attestedBy: body.attested_by,
        reason: body.reason,
        firmwareHint: body.firmware_hint,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        saved_capability: savedCapability,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'import_capabilities_batch') {
      const batchResult = await importTestCapabilitiesBatch(resolvedDataRoot, {
        manifestText: body.manifest_text,
        cards: body.cards,
        attest: body.attest === true,
        attestedBy: body.attested_by,
        reason: body.reason,
        firmwareHint: body.firmware_hint,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        batch_result: batchResult,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'import_capabilities_spreadsheet') {
      const batchResult = await importCapabilitiesFromSpreadsheet(resolvedDataRoot, {
        fileName: body.file_name,
        fileBase64: body.file_content_base64,
        rawText: body.raw_text,
        topologyTags: body.topology_tags,
        environmentScope: body.environment_scope,
        attest: body.attest === true,
        attestedBy: body.attested_by,
        reason: body.reason,
        firmwareHint: body.firmware_hint,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        batch_result: batchResult,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'import_command_reference') {
      const imported = await importCommandReferenceSpreadsheet(resolvedDataRoot, {
        fileName: body.file_name,
        fileBase64: body.file_content_base64,
        rawText: body.raw_text,
        title: body.title,
        id: body.id,
        topologyTags: body.topology_tags,
        environmentScope: body.environment_scope,
        notes: body.notes,
        sanitizeIps: body.sanitize_ips === true,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        saved_reference: imported.reference,
        format: imported.format,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'delete_command_reference') {
      const deleted = await deleteCommandReference(resolvedDataRoot, { referenceId: body.reference_id })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        ...deleted,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'attest_capability') {
      const savedCapability = await attestTestCapability(resolvedDataRoot, {
        capabilityId: body.capability_id,
        attestedBy: body.attested_by,
        reason: body.reason,
        firmwareHint: body.firmware_hint,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        saved_capability: savedCapability,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'delete_capability_draft') {
      const deleted = await deleteTestCapabilityDraft(resolvedDataRoot, { capabilityId: body.capability_id })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        ...deleted,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'sync_official_knowledge_pack') {
      const sync_result = await configureOfficialKnowledgePack(resolvedDataRoot, {
        officialGitUrl: body.official_git_url,
        officialGitBranch: body.official_git_branch,
        officialPackDir: body.official_knowledge_pack_dir,
        localPackDir: body.knowledge_pack_dir,
        sync: body.sync !== false,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        sync_result,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    if (body.action === 'resolve_capability_conflict') {
      const resolution = await resolveCapabilityConflict(resolvedDataRoot, {
        capabilityId: body.capability_id,
        choice: body.choice,
      })
      return json(res, 200, {
        status: 'ok',
        data_root: resolvedDataRoot,
        resolution,
        test_capabilities: await listTestCapabilities(resolvedDataRoot),
      })
    }
    const capabilities = await cachedAssetCapabilities(cwd, resolvedDataRoot)
    const features = assetFeatures(capabilities)
    const semantic = !features.preview
    invalidateAssetCatalogCaches(cwd, resolvedDataRoot)
    const required = { restore: 'restore', update_metadata: 'metadata', review_items: 'item_review' }[body.action]
    if (required && !features[required]) throw new Error('当前分析引擎尚未提供此资产操作')
    if (['import', 'preview_import'].includes(body.action) && Array.isArray(capabilities.asset_types) && !capabilities.asset_types.includes(body.asset_type)) throw new Error('当前分析引擎不支持此资产类型')
    if (body.action === 'preview_import') {
      const source = await materializeImportSource(body, resolvedDataRoot)
      try {
        const args = [
          'assets', 'preview', '--data-root', resolvedDataRoot,
          '--path', source.path, '--type', body.asset_type,
        ]
        if (body.title) args.push('--title', body.title)
        return json(res, 200, { status: 'ok', preview: await importPreview({ cwd, args, semantic, sourcePath: source.path }) })
      } finally {
        await source.cleanup()
      }
    } else if (body.action === 'import') {
      const source = await materializeImportSource(body, resolvedDataRoot)
      let imported
      try {
        imported = await importAndExtract({ cwd, dataRoot: resolvedDataRoot, body, sourcePath: source.path, sourcePaths: source.paths, runtime })
      } finally { await source.cleanup() }
      if (body.batch === true) return json(res, 200, { status: 'ok', imported_asset_id: imported.asset_id, asset: imported,
        extraction_job: extractionRuntime(runtime).job(resolvedDataRoot, imported.asset_id) })
      return json(res, 200, { ...await listState({ cwd, dataRoot: resolvedDataRoot, runtime, options }), imported_asset_id: imported.asset_id })
    } else if (body.action === 'extract') {
      const assetRevision = await runtime.inputRevision(cwd, resolvedDataRoot, body.asset_id)
      await extractionRuntime(runtime).start({ cwd, dataRoot: resolvedDataRoot, assetId: body.asset_id, assetRevision,
        providerId: body.provider_id, model: body.model_route, agentModel: body.agent_model, restart: body.restart === true })
    } else if (body.action === 'review') {
      await runPangea({
        cwd,
        args: [
          'assets', 'review', '--data-root', resolvedDataRoot,
          '--asset-id', body.asset_id, '--decision', body.decision,
        ],
      })
    } else if (body.action === 'review_items') {
      if (!Number.isInteger(body.revision) || typeof body.result_sha256 !== 'string' || !Array.isArray(body.decisions)) {
        throw new Error('逐条审核需要 revision、result_sha256 和 decisions')
      }
      const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-review-'))
      const decisionsPath = path.join(temporaryRoot, 'decisions.json')
      try {
        await writeFile(decisionsPath, `${JSON.stringify(body.decisions)}\n`, 'utf8')
        await runPangea({
          cwd,
          args: [
            'assets', 'review-items', '--data-root', resolvedDataRoot,
            '--asset-id', body.asset_id, '--revision', String(body.revision),
            '--result-sha256', body.result_sha256, '--decisions', decisionsPath,
          ],
        })
      } finally {
        await rm(temporaryRoot, { recursive: true, force: true })
      }
    } else if (body.action === 'archive') {
      const params = { cwd, dataRoot: resolvedDataRoot, assetId: body.asset_id }
      const archive = () => runPangea({
        cwd,
        args: ['assets', 'archive', '--data-root', resolvedDataRoot, '--asset-id', body.asset_id],
      })
      if (runtime.queue) await runtime.queue.archive(params, archive)
      else { await runtime.stop(params); await archive() }
    } else if (body.action === 'restore') {
      await runPangea({
        cwd,
        args: ['assets', 'restore', '--data-root', resolvedDataRoot, '--asset-id', body.asset_id],
      })
      runtime.queue?.restored({ cwd, dataRoot: resolvedDataRoot, assetId: body.asset_id })
    } else if (body.action === 'update_metadata') {
      if (typeof body.title !== 'string' || body.title.trim() === '') throw new Error('资产标题不能为空')
      for (const field of ['repository_ids', 'module_tags', 'language_tags']) {
        if (body[field] !== undefined && (!Array.isArray(body[field]) || body[field].some(value => typeof value !== 'string'))) {
          throw new Error(`${field} 必须是字符串数组`)
        }
      }
      const args = [
        'assets', 'update-metadata', '--data-root', resolvedDataRoot,
        '--asset-id', body.asset_id, '--title', body.title.trim(),
      ]
      if (body.asset_type !== undefined) args.push('--asset-type', body.asset_type)
      for (const value of body.repository_ids ?? []) args.push('--repository-id', value)
      for (const value of body.module_tags ?? []) args.push('--module-tag', value)
      for (const value of body.language_tags ?? []) args.push('--language-tag', value)
      await runPangea({ cwd, args })
    } else if (body.action === 'generate_methodology') {
      await runtime.methodologies.start({ cwd, dataRoot: resolvedDataRoot, assetIds: body.asset_ids })
    } else if (body.action === 'enable_methodology' || body.action === 'disable_methodology') {
      await runPangea({
        cwd,
        args: [
          'methodologies', body.action === 'enable_methodology' ? 'enable' : 'disable',
          '--data-root', resolvedDataRoot, '--id', body.methodology_id,
        ],
      })
    } else {
      return json(res, 400, { status: 'error', error: 'unsupported-action' })
    }
    return json(res, 200, await listState({ cwd, dataRoot: resolvedDataRoot, runtime, options }))
  } catch (error) {
    return json(res, 400, { status: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}

export async function importAndExtract({ cwd, dataRoot, body, sourcePath, sourcePaths, runtime, runner = runPangea }) {
  if (body.provider_id) acpProviderOption(body.provider_id)
  const paths = Array.isArray(sourcePaths) && sourcePaths.length > 0 ? sourcePaths : [sourcePath]
  const args = ['assets', 'import', '--data-root', dataRoot]
  for (const itemPath of paths) args.push('--path', itemPath)
  args.push('--type', body.asset_type)
  if (body.title) args.push('--title', body.title)
  const result = await runner({ cwd, args })
  const asset = result.asset ?? result
  if (!asset.asset_id) throw new Error('导入结果未返回资产编号')
  try {
    const assetRevision = asset.input_revision ?? await runtime.inputRevision?.(cwd, dataRoot, asset.asset_id)
    await extractionRuntime(runtime).start({ cwd, dataRoot, assetId: asset.asset_id, assetRevision, providerId: body.provider_id,
      model: body.model_route, agentModel: body.agent_model })
  } catch { /* The imported file and the persisted failed job remain visible for retry. */ }
  return asset
}

export async function apply(ctx) {
  const api = dshControllers(ctx)
  const runtime = new AssetActionRuntime(api, runPangea, { agents: ctx.agents, get pangeaAcp() { return acpService(ctx) } })
  runtime.queue = new AssetExtractionQueue(runtime, { concurrency: 2 })
  runtime.methodologies = new MethodologyCandidateRuntime(api)
  installAssetUpdateAdmission(ctx, runtime)
  ctx.on('session/event', (session, event) => runtime.handleSessionEvent(session, event))
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (frame.type === 'chunk') runtime.handleSessionEvent(agent.session, { type: 'assistant/chunk', data: frame })
  })
  ctx.on('agent/status', ({ agent, status }) => { runtime.handleAgentStatus(agent, status); runtime.methodologies.handleAgentStatus(agent, status) })
  ctx.on('agent/error', ({ agent, error }) => { runtime.handleAgentError(agent, error); runtime.methodologies.handleAgentError(agent, error) })
  const toolDisposers = [ctx.tools.register({
    name: 'pangea_assets_list',
    description: '只读列出 PANGEA 已导入资产及其结构化/审核状态。',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        data_root: { type: 'string' }, type: { type: 'string' },
        status: { type: 'string' }, kind: { type: 'string' }, query: { type: 'string' },
      },
    },
    async execute(args, exec) {
      const state = await listState({
        cwd: workspaceCwd(exec), dataRoot: args.data_root, runtime,
        options: { page: 1, pageSize: 50, type: args.type ?? '', status: args.status ?? '', kind: args.kind ?? '', query: args.query ?? '' },
      })
      // A live job has optional fields (e.g. completed_at). Match the HTTP
      // snapshot and persisted history before rc.4 validates the tool output.
      return JSON.parse(JSON.stringify(state))
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
  })]
  const disposeRoute = ctx.webServer.register({ kind: 'exact', path: API_PATH, handler: (req, res) => routeHandler(req, res, runtime) })
  ctx.effect?.(() => () => {
    runtime.queue.dispose()
    disposeRoute()
    for (const dispose of toolDisposers) dispose()
  }, 'dsh-pangea-asset-catalog: PANGEA Asset Management 2.0 API')
}

export { AssetActionRuntime, dataRootFor, runPangea } from './pangea-api.js'
export { MethodologyCandidateRuntime } from './methodology-runtime.js'
