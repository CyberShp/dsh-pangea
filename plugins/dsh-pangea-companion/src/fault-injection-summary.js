import { readdir, readFile, realpath, lstat } from 'node:fs/promises'
import path from 'node:path'
import { isVerifiedExecution, latestBuildVerifications } from './fault-injection-candidates.js'
import { REVIEWED_VERIFICATION, reviewVerification } from './verification-evidence.js'

const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)

function projectCase(task, caseKey, build, item) {
  const result = item?.result || 'not_run'
  const buildId = build?.id || item?.build?.build_id || ''
  const metadata = buildId ? task.build_metadata?.[buildId] : null
  return {
    case_key: caseKey,
    task_id: task.id,
    task_name: task.name || '',
    task_status: task.status === 'ready' && build ? 'pushed' : task.status,
    build_id: buildId,
    branch: build?.branch || (buildId ? '' : task.branch || ''),
    verified: isVerifiedExecution(item),
    ...(item?.evidence_pending ? { evidence_pending: true } : {}),
    result,
    execution_status: item?.execution_status || (result === 'not_run' ? 'not_run' : 'completed'),
    risk_verdict: item?.risk_verdict || (item?.execution_status === 'infra_error' ? 'unknown'
      : ({ passed: 'excluded', failed: 'confirmed', not_triggered: 'not_triggered' })[result] || 'unknown'),
    hits: String(item?.hits || ''),
    notes: String(item?.notes || ''),
    build_package_id: String(item?.build?.package_id ?? metadata?.package_id ?? ''),
    build_url: String(item?.build?.url ?? metadata?.url ?? ''),
    at: item?.at || build?.at || task.updated_at || task.created_at || '',
  }
}

// Project the very same task/build selection for the case, report and home views.
function projectRun(tasks, pushedByTask, incomplete, unknownSource = false) {
  // Select the current task/build before looking at when results arrived.
  // A late write for an older package must never promote it over a newer push.
  const byCase = Object.create(null)
  const latestBuild = task => pushedByTask.get(task.id)?.values().next().value
  const currentAt = task => String(latestBuild(task)?.created_at || task.created_at || '')
  // A new draft must not displace a pushed package for the same case.
  tasks.sort((a, b) => Number(Boolean(latestBuild(a))) - Number(Boolean(latestBuild(b)))
    || currentAt(a).localeCompare(currentAt(b)) || a.id.localeCompare(b.id))
  for (const task of tasks) {
    const build = latestBuild(task)
    const latest = build?.unreadable ? new Map() : latestBuildVerifications(task, build?.id)
    const labels = new Map((Array.isArray(task.cases) ? task.cases : []).map(item => [item?.projection_id || item?.case_key || item?.test_case_id, item]))
    for (const caseKey of Array.isArray(task.case_keys) ? task.case_keys : []) {
      if (!caseKey) continue
      const item = latest.get(caseKey)
      if (!item && !build && !['ready', 'pushed', 'generating', 'preparing'].includes(task.status)) continue
      const current = projectCase(task, caseKey, build, item)
      if (build?.unreadable) current.build_unavailable = true
      const label = labels.get(caseKey)
      if (label?.title) current.case_title = String(label.title)
      if (label?.priority) current.priority = String(label.priority)
      const previous = byCase[caseKey]
      if (previous) {
        const { other_sources = [], ...source } = previous
        current.other_sources = [source, ...other_sources]
      }
      byCase[caseKey] = current
    }
  }
  for (const task of tasks) {
    // Select the latest revision per historical build before checking evidence.
    // Otherwise a pending correction could resurrect an older pass.
    const history = new Map()
    for (const item of Array.isArray(task.verification) ? task.verification : []) {
      const current = byCase[item?.case_key]
      const buildId = item.build?.build_id || ''
      if (!current || (current.task_id === task.id && current.build_id === buildId)) continue
      const key = JSON.stringify([item.case_key, buildId])
      const saved = history.get(key)
      if (!saved || String(item.at || '') >= String(saved.at || '')) history.set(key, item)
    }
    for (const entry of history.values()) {
      const item = reviewVerification(task, entry)
      if (!isVerifiedExecution(item)) continue
      const current = byCase[item.case_key]
      const buildId = item.build?.build_id || ''
      const previous = projectCase(task, item.case_key, pushedByTask.get(task.id)?.get(buildId), item)
      if (!current.previous_verification || previous.at >= current.previous_verification.at) {
        current.previous_verification = previous
      }
    }
  }
  const values = Object.values(byCase)
  // On legacy installs the broken file may be the only membership record.
  // A readable historical result is still useful, but is not a current pass.
  if (unknownSource) for (const row of values) {
    if (!row.verified) continue
    const { previous_verification, other_sources, ...historical } = row
    Object.assign(row, { verified: false, build_unavailable: true, previous_verification: historical,
      result: 'not_run', execution_status: 'not_run', risk_verdict: 'unknown', build_id: '', build_package_id: '',
      hits: '', notes: '', build_url: '', branch: '' })
  }
  const verified = values.filter(v => v.verified)
  return {
    injection_by_case: byCase,
    ...(incomplete ? { injection_warning: '部分打桩任务或构建记录不可读，实测结果可能不完整。' } : {}),
    injection_counts: {
      instrumented: values.length,
      verified: verified.length,
      passed: verified.filter(v => v.result === 'passed').length,
      failed: verified.filter(v => v.result === 'failed').length,
      not_triggered: verified.filter(v => v.result === 'not_triggered').length,
      infra_error: values.filter(v => v.execution_status === 'infra_error').length,
    },
  }
}

// Cache projections, never source files, command transcripts, or entire task
// records. Re-enumeration discovers deletes and new pushes, and stat detects
// both atomic replacements and in-place edits (including another process).
const metadata = new Map()
const MAX_RECORDS = 1024

async function readRecord(file, compact) {
  const stat = await lstat(file, { bigint: true })
  if (!stat.isFile()) throw new Error('Expected a regular verification record')
  if (!compact) return JSON.parse(await readFile(file, 'utf8'))
  const version = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
  const cached = metadata.get(file)
  if (cached?.version === version) return cached.value
  const value = compact(JSON.parse(await readFile(file, 'utf8')))
  metadata.set(file, { version, value })
  if (metadata.size > MAX_RECORDS) metadata.delete(metadata.keys().next().value)
  return value
}

function buildHeader(record) {
  const { id, status, created_at, updated_at, items, repositories } = record
  if (!validId(id) || !status) throw new Error('Invalid build identity')
  if (status !== 'pushed') return { id, status }
  if (!Array.isArray(items) || !items.length || items.some(item => !validId(item?.run_id) || !validId(item?.task_id))) {
    throw new Error('Invalid build sources')
  }
  const branch = [...new Set((repositories ?? []).map(repo => repo.remote_branch || repo.personal_branch).filter(Boolean))].join('、')
  return { id, status, created_at, at: updated_at || created_at || '', branch,
    items: items.map(({ run_id, task_id }) => ({ run_id, task_id })) }
}

// Only restore the identity of an unavailable record, never successful
// results, deployment information or an executable build from this hint.
export async function missingBuildHeader(base, name) {
  const hint = await readRecord(path.join(base, name, 'membership.json'))
  const header = buildHeader({ id: hint.id, created_at: hint.created_at, status: 'pushed', items: hint.items })
  if (header.id !== name || !header.created_at) throw new Error('Unknown source')
  return { ...header, unreadable: true }
}

function packageHeader(value) {
  if (!value) return {}
  const { build_id, package_id, package_sha256, package_revision, auto_request_id } = value
  return { build_id, package_id, package_sha256, package_revision, auto_request_id }
}

function taskHeader(record) {
  const { id, run_id, status, name, created_at, updated_at, case_keys, cases, verification, build_metadata } = record
  return { id, run_id, status, name, created_at, updated_at, case_keys,
    cases: (cases ?? []).map(({ projection_id, case_key, test_case_id, title, priority }) =>
      ({ projection_id, case_key, test_case_id, title, priority })),
    build: packageHeader(record.build),
    build_metadata: Object.fromEntries(Object.entries(build_metadata ?? {}).map(([key, value]) => [key, packageHeader(value)])),
    // Review before dropping the source evidence. The symbol only exists in this
    // in-memory cache, so a persisted flag cannot bypass the evidence check.
    verification: (verification ?? []).map(item => {
      const { case_key, result, execution_status, risk_verdict, evidence_pending, at, build } = reviewVerification(record, item)
      return { [REVIEWED_VERIFICATION]: true, case_key, result, execution_status, risk_verdict, evidence_pending,
        at, build: packageHeader(build) }
    }),
  }
}

async function directoryExists(directory) {
  try {
    if (!(await lstat(directory)).isDirectory()) throw new Error('Invalid verification directory')
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

async function directories(directory) {
  if (!await directoryExists(directory)) return []
  const entries = await readdir(directory, { withFileTypes: true })
  return entries.filter(entry => validId(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()))
}

async function parallel(items, fn) {
  let index = 0
  await Promise.all(Array.from({ length: Math.min(items.length, 12) }, async () => {
    while (index < items.length) await fn(items[index++])
  }))
}

async function verificationRecords(dataRoot, runIds, home) {
  const runs = new Map(runIds.map(id => [id, { tasks: [], builds: new Map(), incomplete: false }]))
  if (!runs.size) return runs
  const base = path.join(await realpath(dataRoot), '.pangea')
  if (!await directoryExists(base)) return runs
  const buildsRoot = path.join(base, 'fault-injection-builds')
  const builds = []
  let incomplete = false
  await parallel(await directories(buildsRoot), async entry => {
    try {
      if (!entry.isDirectory()) throw new Error('Invalid build directory')
      const build = await readRecord(path.join(buildsRoot, entry.name, 'build.json'), buildHeader)
      if (build.id !== entry.name) throw new Error('Build identity mismatch')
      if (build.status === 'pushed') builds.push(build)
    } catch {
      try {
        if (!entry.isDirectory()) throw new Error('Not a build directory')
        builds.push(await missingBuildHeader(buildsRoot, entry.name))
      } catch { incomplete = true }
    }
  })
  builds.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) || b.id.localeCompare(a.id))
  for (const build of builds) {
    for (const { run_id, task_id } of build.items) {
      const run = runs.get(run_id)
      if (!run) continue
      if (build.unreadable) run.incomplete = true
      if (!run.builds.has(task_id)) run.builds.set(task_id, new Map())
      run.builds.get(task_id).set(build.id, build)
    }
  }
  const tasksRoot = path.join(base, 'fault-injection')
  const haveTasks = await directoryExists(tasksRoot)
  const requests = []
  await parallel([...runs], async ([runId, run]) => {
    run.incomplete ||= incomplete
    run.unknownSource = incomplete
    if (!haveTasks || (home && !run.builds.size)) return
    const runDir = path.join(tasksRoot, runId)
    try {
      for (const entry of await directories(runDir)) {
        if (home && !run.builds.has(entry.name)) continue
        if (!entry.isDirectory()) { run.incomplete = true; continue }
        requests.push({ run, runId, id: entry.name, file: path.join(runDir, entry.name, 'task.json') })
      }
    } catch { run.incomplete = true }
  })
  await parallel(requests, async ({ run, runId, id, file }) => {
    try {
      const task = await readRecord(file, home ? taskHeader : null)
      if (task?.id !== id || task.run_id !== runId || !Array.isArray(task.case_keys)
        || !task.case_keys.length || new Set(task.case_keys).size !== task.case_keys.length
        || task.case_keys.some(key => typeof key !== 'string' || !key.trim())
        || (task.verification != null && (!Array.isArray(task.verification)
          || task.verification.some(item => typeof item?.case_key !== 'string' || !item.case_key.trim()
            || !['passed', 'failed', 'not_triggered', 'not_run'].includes(item.result))))) {
        run.incomplete = true
        return
      }
      run.tasks.push(task)
    } catch { run.incomplete = true }
  })
  return runs
}

export async function summarizeRunVerifications(dataRoot, runId) {
  if (!dataRoot || !validId(runId)) return projectRun([], new Map(), false)
  const { tasks, builds, incomplete, unknownSource } = (await verificationRecords(dataRoot, [runId], false)).get(runId)
  return projectRun(tasks, builds, incomplete, unknownSource)
}

// File projections have stable identity until replaced. Recompute only Runs
// whose task membership, builds or judgments changed. Eviction is harmless.
const homeSummaries = new WeakMap()
function homeCases({ tasks, builds }) {
  if (!tasks.length) return []
  tasks.sort((a, b) => a.id.localeCompare(b.id))
  const anchor = tasks[0]
  const inputs = tasks.flatMap(task => [task, ...builds.get(task.id).values()])
  const previous = homeSummaries.get(anchor)
  if (previous?.inputs.length === inputs.length && inputs.every((value, i) => value === previous.inputs[i])) {
    return previous.rows
  }
  const rows = Object.values(projectRun(tasks, builds, false).injection_by_case)
  homeSummaries.set(anchor, { inputs, rows })
  return rows
}

const followupOrder = { infra_error: 0, not_triggered: 1, unknown: 2, not_run: 3 }

export async function homeVerificationQueue(dataRoot, tasks, summaries) {
  const owners = new Map()
  const items = []
  for (const task of tasks) {
    if (validId(task.run_id) && !owners.has(task.run_id)) owners.set(task.run_id, task.task_id)
  }
  let incomplete = false
  try {
    const records = await verificationRecords(dataRoot, [...owners.keys()], true)
    for (const [run_id, run] of records) {
      if (run.incomplete) incomplete = true
      if (run.builds.size && summaries.get(run_id)?.reader_error) {
        incomplete = true
        continue
      }
      for (const row of homeCases(run)) {
        if (!row.build_id || row.build_unavailable || (row.verified && ['passed', 'failed'].includes(row.result))) continue
        const reason = row.evidence_pending ? 'unknown'
          : row.execution_status === 'infra_error' ? 'infra_error'
          : row.result === 'not_triggered' ? 'not_triggered'
            : row.result === 'not_run' && row.execution_status === 'not_run' ? 'not_run' : 'unknown'
        items.push({ run_id, task_id: owners.get(run_id), case_key: row.case_key, case_title: row.case_title,
          injection_task_id: row.task_id, build_id: row.build_id,
          ...(row.evidence_pending ? { evidence_pending: true } : {}),
          package_id: row.build_package_id, priority: row.priority, reason, updated_at: row.at,
          previous_build_id: row.previous_verification?.build_id || null })
      }
    }
  } catch {
    return { status: 'unavailable', total: null, items: [], checked_at: new Date().toISOString() }
  }
  items.sort((a, b) => followupOrder[a.reason] - followupOrder[b.reason]
    || String(a.priority || 'Z').localeCompare(String(b.priority || 'Z'))
    || String(b.updated_at).localeCompare(String(a.updated_at)) || a.case_key.localeCompare(b.case_key))
  return { status: incomplete ? 'partial' : 'ok', total: incomplete ? null : items.length, items, checked_at: new Date().toISOString() }
}
