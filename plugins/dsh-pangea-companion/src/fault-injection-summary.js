import { readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { isVerifiedExecution, latestBuildVerifications } from './fault-injection-candidates.js'

const validId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)
const inside = (root, file) => {
  const rel = path.relative(root, file)
  return Boolean(rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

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

export async function summarizeRunVerifications(dataRoot, runId) {
  const empty = {
    injection_by_case: {},
    injection_counts: { instrumented: 0, verified: 0, passed: 0, failed: 0, not_triggered: 0, infra_error: 0 },
  }
  if (!dataRoot || !validId(runId)) return empty
  let root, runDir
  try {
    root = await realpath(dataRoot)
    runDir = path.join(root, '.pangea', 'fault-injection', runId)
    if (!inside(root, runDir)) return empty
  } catch {
    return empty
  }
  let entries
  try {
    entries = await readdir(runDir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return empty
    throw error
  }
  let incomplete = false
  const tasks = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !validId(entry.name)) continue
    try {
      const record = JSON.parse(await readFile(path.join(runDir, entry.name, 'task.json'), 'utf8'))
      if (record && record.id === entry.name && record.run_id === runId) tasks.push(record)
    } catch (error) {
      if (error.code !== 'ENOENT') incomplete = true
    }
  }
  const pushedByTask = new Map()
  try {
    const buildsRoot = path.join(root, '.pangea', 'fault-injection-builds')
    if (inside(root, buildsRoot)) {
      const buildEntries = await readdir(buildsRoot, { withFileTypes: true })
      const builds = []
      for (const entry of buildEntries) {
        if (!entry.isDirectory() || !validId(entry.name)) continue
        try {
          const build = JSON.parse(await readFile(path.join(buildsRoot, entry.name, 'build.json'), 'utf8'))
          if (build && build.id === entry.name && build.status === 'pushed') builds.push(build)
        } catch (error) { if (error.code !== 'ENOENT') incomplete = true }
      }
      builds.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      for (const build of builds) {
        const branch = [...new Set((build.repositories || []).map(repo => repo.remote_branch || repo.personal_branch).filter(Boolean))].join('、')
        for (const item of Array.isArray(build.items) ? build.items : []) {
          if (item?.run_id !== runId || !validId(item.task_id)) continue
          if (!pushedByTask.has(item.task_id)) pushedByTask.set(item.task_id, new Map())
          pushedByTask.get(item.task_id).set(build.id, {
            id: build.id, branch, created_at: build.created_at, at: build.updated_at || build.created_at || '',
          })
        }
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') incomplete = true
  }
  // Select the current task/build before looking at when results arrived.
  // A late write for an older package must never promote it over a newer push.
  const byCase = Object.create(null)
  const latestBuild = task => pushedByTask.get(task.id)?.values().next().value
  const currentAt = task => String(latestBuild(task)?.created_at || task.created_at || '')
  tasks.sort((a, b) => currentAt(a).localeCompare(currentAt(b)))
  for (const task of tasks) {
    const build = latestBuild(task)
    const latest = latestBuildVerifications(task, build?.id)
    for (const caseKey of Array.isArray(task.case_keys) ? task.case_keys : []) {
      if (!caseKey) continue
      const item = latest.get(caseKey)
      if (!item && !build && !['ready', 'pushed', 'generating', 'preparing'].includes(task.status)) continue
      const current = projectCase(task, caseKey, build, item)
      const previous = byCase[caseKey]
      if (previous) {
        const { other_sources = [], ...source } = previous
        current.other_sources = [source, ...other_sources]
      }
      byCase[caseKey] = current
    }
  }
  for (const task of tasks) {
    for (const item of Array.isArray(task.verification) ? task.verification : []) {
      const current = byCase[item?.case_key]
      if (!current || !isVerifiedExecution(item)) continue
      const buildId = item.build?.build_id || ''
      if (current.task_id === task.id && current.build_id === buildId) continue
      const previous = projectCase(task, item.case_key, pushedByTask.get(task.id)?.get(buildId), item)
      if (!current.previous_verification || previous.at >= current.previous_verification.at) {
        current.previous_verification = previous
      }
    }
  }
  const values = Object.values(byCase)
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
