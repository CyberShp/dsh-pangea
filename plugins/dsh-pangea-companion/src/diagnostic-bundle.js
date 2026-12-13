import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { zipStore } from './export.js'
import { summarizeRunVerifications } from './fault-injection-summary.js'

const RUN_ID_RE = /^[A-Za-z0-9._-]+$/

const inside = (root, target) => {
  const rel = path.relative(root, target)
  return Boolean(rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

// These fields are identifiers or enums. Reject free text, including paths,
// credentials and objects, instead of trying to sanitize arbitrary payloads.
const token = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) ? value : null
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null

function numericProjection(source, fields) {
  return Object.fromEntries(fields.map(key => [key, count(source?.[key])]))
}

function sanitizeProgress(raw, requestedRunId) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.run_id != null && raw.run_id !== requestedRunId) return null
  const actions = Object.create(null)
  for (const [id, act] of Object.entries(raw.actions && typeof raw.actions === 'object' && !Array.isArray(raw.actions) ? raw.actions : {})) {
    if (!act || typeof act !== 'object') continue
    const safeId = token(id)
    if (!safeId) continue
    actions[safeId] = {
      action_id: token(act.action_id),
      role: token(act.role),
      stage: token(act.stage),
      status: token(act.status),
      worker_turns: count(act.worker_turns),
      auto_continuations: count(act.auto_continuations),
      execution_elapsed_ms: count(act.execution_elapsed_ms),
      validation_failures: count(act.validation_failures),
      has_error: Boolean(act.error),
    }
  }
  return {
    schema_version: token(raw.schema_version) ?? count(raw.schema_version),
    run_id: requestedRunId,
    workflow_version: token(raw.workflow_version),
    lifecycle_status: token(raw.lifecycle_status),
    stage: token(raw.stage),
    quality_status: token(raw.quality_status),
    partial_delivery: raw.partial_delivery === true,
    actions,
    degradations_count: Array.isArray(raw.degradations) ? raw.degradations.length : null,
    errors_count: Array.isArray(raw.errors) ? raw.errors.length : null,
  }
}

function summaryLifecycle(summary, progress) {
  return token(summary?.lifecycle_status) ?? token(summary?.status) ?? token(progress?.lifecycle_status)
}

function summaryQuality(summary, progress) {
  return token(summary?.quality_status) ?? token(summary?.verdict)
    ?? token(summary?.semantic_review?.verdict) ?? token(progress?.quality_status)
}

export async function buildDiagnosticBundle({ dataRoot, runId, summary = null, version = 'unknown' }) {
  if (!RUN_ID_RE.test(runId || '') || runId === '.' || runId === '..') {
    const err = new Error('run_id 无效')
    err.statusCode = 400
    throw err
  }
  let progress = null
  let injectionSummary = null
  const safeSummary = summary?.run_id != null && summary.run_id !== runId ? null : summary
  if (dataRoot) {
    try {
      const root = await realpath(dataRoot)
      const runsRoot = await realpath(path.join(root, 'runs'))
      const expectedRunDirectory = path.resolve(runsRoot, runId)
      const runDirectory = await realpath(expectedRunDirectory)
      if (runDirectory === expectedRunDirectory && inside(root, runDirectory)) {
        const progressCandidate = path.join(runDirectory, 'progress.json')
        const progressReal = await realpath(progressCandidate)
        if (progressReal === progressCandidate && inside(runDirectory, progressReal)) {
          progress = sanitizeProgress(JSON.parse(await readFile(progressReal, 'utf8')), runId)
        }
      }
    } catch {}
    try {
      const verification = await summarizeRunVerifications(dataRoot, runId)
      const fields = ['instrumented', 'verified', 'passed', 'failed', 'not_triggered', 'infra_error']
      const sourceCounts = verification?.injection_counts
      const hasWarning = Boolean(verification && Object.hasOwn(verification, 'injection_warning'))
      const uncertain = hasWarning
        || !sourceCounts || typeof sourceCounts !== 'object' || Array.isArray(sourceCounts)
      injectionSummary = {
        ...(hasWarning ? { injection_warning: true } : {}),
        injection_counts: numericProjection(uncertain ? null : sourceCounts, fields),
      }
    } catch {}
  }
  const lifecycle = summaryLifecycle(safeSummary, progress)
  const manifest = {
    format_version: 'pangea-diagnostic-bundle-v1',
    generated_at: new Date().toISOString(),
    plugin_version: version,
    platform: process.platform,
    arch: process.arch,
    node_version: process.version,
    run_id: runId,
    redaction_policy: 'No user source code, raw tool stdout/stderr, environment variables, or credentials included.',
    run_summary: safeSummary || progress ? {
      run_id: runId,
      status: lifecycle,
      lifecycle_status: lifecycle,
      quality_status: summaryQuality(safeSummary, progress),
      scenario: token(safeSummary?.scenario),
      workflow_version: token(safeSummary?.workflow_version) ?? token(progress?.workflow_version),
      counts: numericProjection(safeSummary?.counts, ['risks', 'test_cases', 'evidence', 'business_flows', 'review_issues']),
      case_readiness: numericProjection(safeSummary?.case_readiness, ['ready', 'needs_setup', 'unclassified', 'needs_instrumentation', 'unknown']),
      reader_health: { status: ['ok', 'pending', 'warning', 'error'].includes(safeSummary?.reader_health?.status) ? safeSummary.reader_health.status : null },
    } : null,
  }
  const entries = [
    ['manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')],
    ...(progress ? [['progress.json', Buffer.from(`${JSON.stringify(progress, null, 2)}\n`, 'utf8')]] : []),
    ...(injectionSummary ? [['fault-injection-summary.json', Buffer.from(`${JSON.stringify(injectionSummary, null, 2)}\n`, 'utf8')]] : []),
  ]
  return {
    filename: `pangea-diagnostic-${runId}.zip`,
    contentType: 'application/zip',
    buffer: zipStore(entries),
  }
}
