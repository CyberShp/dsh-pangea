// Rebuilding keeps the build ID. Only the task's saved receipt identifies
// the exact request behind a verification. Never select the newest download.
export function registeredPackage(task, buildId) {
  if (!buildId) return null
  const receipt = task.build_metadata?.[buildId] || (task.build?.build_id === buildId ? task.build : null)
  if (!receipt || (receipt.build_id && receipt.build_id !== buildId)) return null
  if (!receipt.auto_request_id) {
    if (receipt.auto_job_id || (!receipt.package_id && !receipt.package_sha256)) return null
    return { manual: true, build_id: buildId, package_id: receipt.package_id || '',
      package_sha256: receipt.package_sha256 || '', package_revision: receipt.package_revision || 0 }
  }
  if (!receipt.auto_job_id || !receipt.package_id || !receipt.package_sha256 || receipt.build_id !== buildId) return null
  return {
    build_id: buildId, request_id: receipt.auto_request_id,
    job_id: receipt.auto_job_id,
    package_id: receipt.package_id, package_sha256: receipt.package_sha256,
  }
}

const fields = ['request_id', 'job_id', 'build_id', 'package_id', 'package_sha256']

export function completeBuildPackage(row) {
  return fields.every(key => typeof row?.[key] === 'string' && row[key].length > 0)
}

// A manually labelled build may collect results. It is never a substitute
// for the full provider identity required to manage files or check a burn.
export function sameRegisteredPackage(left, right) {
  if (left?.manual || right?.manual) {
    return Boolean(left?.manual && right?.manual && left.build_id && left.build_id === right.build_id &&
      (left.package_id || left.package_sha256) && left.package_id === right.package_id &&
      left.package_sha256 === right.package_sha256 && left.package_revision === right.package_revision)
  }
  return sameBuildPackage(left, right)
}

export function sameBuildPackage(left, right) {
  return completeBuildPackage(left) && fields.every(key => left[key] === right?.[key])
}

export function combinedPackage(receipts) {
  const first = receipts.find(row => row?.job_id) || receipts.find(Boolean)
  if (!first) return null
  return receipts.every(row => sameRegisteredPackage(first, row)) ? first : { state: 'conflict' }
}

// Resolve the path only for the browser. The saved verification and worker
// input carry the frozen identity, never a client-supplied path or a stale one.
export async function localBuildPackage(resolve, dataRoot, source) {
  if (!source) return null
  if (source.manual) return { ...source, state: 'manual' }
  if (source.state === 'conflict') return { state: 'conflict' }
  const { build_id, request_id, job_id, package_id, package_sha256 } = source
  const identity = { build_id, request_id, job_id, package_id, package_sha256 }
  try {
    const row = await resolve?.(dataRoot, {
      build_id, auto_request_id: request_id, auto_job_id: job_id, package_id, package_sha256,
    })
    if (sameBuildPackage(identity, row)) {
      if (row.state === 'ready' && row.path) return { ...identity, state: 'ready', path: row.path }
      if (row.state !== 'ready') return { ...identity, state: row.state || 'remote' }
    }
  } catch { /* Local storage is optional for an already deployed test environment. */ }
  return { ...identity, state: 'missing' }
}

// Preview only the selected source. Share one build index across all members.
export async function previewPackage(fi, dataRoot, { run_id, fault_injection_task_id: taskId, fault_injection_build_id: buildId }, validate) {
  if (run_id && taskId) {
    const task = await fi.read(dataRoot, run_id, taskId)
    const selected = buildId || task.latest_pushed_build?.build_id
    if (!task.pushed_builds?.some(item => item.build_id === selected)) return null
    validate?.(task, selected)
    return registeredPackage(task, selected)
  }
  if (!buildId || taskId) return null
  const build = await fi.readBuild(dataRoot, buildId)
  if (build.status !== 'pushed' || build.restore_baseline || !build.items?.length) return null
  const buildIndex = await fi.taskBuildIndex?.(dataRoot, { onlyBuildId: buildId })
  const receipts = []
  for (const item of build.items) {
    const task = await fi.read(dataRoot, item.run_id, item.task_id, { buildIndex })
    validate?.(task, buildId, item)
    receipts.push(registeredPackage(task, buildId))
  }
  return combinedPackage(receipts)
}
