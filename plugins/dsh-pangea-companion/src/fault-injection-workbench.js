import { createHash } from 'node:crypto'
import { patchLocation, patchPreview } from './fault-injection-preview.js'
import { activitySnapshot } from './verification-activity.js'

const invalid = message => Object.assign(new Error(message), { statusCode: 409 })
const sha = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
const list = value => Array.isArray(value) ? value : []
const same = (item, task) => item?.run_id === task.run_id && item.task_id === task.id
const identifier = value => typeof value === 'string' && /^[\p{L}\p{N}_.:+-]{1,120}$/u.test(value)
  && !/^(?:sk-|token|password|secret|bearer)/i.test(value)

// Use the same filtered projection as live evidence. Never open paths from a
// request or send the raw diff, command text or authored result to the desk.
export function injectionChanges(task) {
  const files = []
  const points = list(task.result?.points)
  for (const repo of list(task.repositories)) {
    if (!identifier(repo?.repo_id)) continue
    const verified = task.generation_complete !== false && typeof repo.diff === 'string' && repo.diff_sha256 === createHash('sha256').update(repo.diff).digest('hex')
    for (const path of new Set(list(repo.files))) {
      if (typeof path !== 'string' || path.length > 320) continue
      const preview = verified ? patchPreview(path, repo.diff) : undefined
      const event = { phase: 'validating', repo_id: repo.repo_id, path, message: '写入补丁', state: 'done', preview }
      const row = activitySnapshot('injection', { activity: [event] }).groups[1][0]
      if (!row?.file || row.subject !== path) continue
      const ids = points.filter(point => point?.repo_id === repo.repo_id && point.path === path && identifier(point.id))
        .map(point => point.id)
      const location = verified && !row.preview && patchLocation(path, repo.diff)
      files.push({ repo_id: repo.repo_id, path, points: ids, ...(row.preview ? { preview: row.preview } : {}),
        ...(location ? { location } : {}) })
    }
  }
  const state = task.point_state
  const point_state = state?.recognition
    ? { ...state, points: list(state.points).map(({ marker_strings, ...point }) => point) } : state
  return { run_id: task.run_id, task_id: task.id, files, ...(point_state && { point_state }) }
}

// Intranet Skill v1. The adapter is injected by the host only. The UI can
// inspect a manifest but cannot supply a command, Git URL, branch or revision.
export function buildSkillRequest(build) {
  const repos = list(build.repositories)
  if (!identifier(build.id) || build.status !== 'pushed' || build.restore_baseline || !repos.length || !list(build.items).length ||
      new Set(repos.map(r => r.repo_id)).size !== repos.length) return null
  const repositories = []
  for (const repo of repos) {
    const branch = repo.remote_branch || repo.personal_branch
    const commit = repo.confirmed_tip || repo.commit
    if (!repo.pushed || !identifier(repo.repo_id) || !sha(commit) || !branch || typeof branch !== 'string' ||
        /[\s\x00-\x1f]/.test(branch)) return null
    repositories.push({ repo_id: repo.repo_id, branch, commit })
  }
  return { version: 1, build_id: build.id, repositories }
}

/**
 * @typedef {{ start: (manifest: object) => Promise<{job_id: string}>,
 *             status: (identity: {build_id: string, job_id: string}) => Promise<object> }} IntranetBuildSkill
 * @param {IntranetBuildSkill | undefined} skill
 */
export function intranetBuildPort(skill) {
  const connected = typeof skill?.start === 'function' && typeof skill?.status === 'function'
  return {
    connected,
    async start(build) {
      if (!connected) throw invalid('内网构建 Skill 尚未接入')
      const request = buildSkillRequest(build)
      if (!request) throw invalid('缺少已确认推送的仓库版本')
      const result = await skill.start(request)
      if (!identifier(result?.job_id)) throw invalid('流水线未返回有效的任务编号')
      return { build_id: build.id, job_id: result.job_id }
    },
    async status({ build_id, job_id }) {
      if (!connected) throw invalid('内网构建 Skill 尚未接入')
      if (!identifier(build_id) || !identifier(job_id)) throw invalid('构建编号无效')
      const receipt = await skill.status({ build_id, job_id })
      if (receipt?.job_id !== job_id || receipt.build_id !== build_id ||
          !['queued', 'running', 'failed', 'succeeded', 'cancelled'].includes(receipt.state)) throw invalid('流水线回执不匹配')
      return { build_id, job_id, state: receipt.state }
    },
  }
}

const pipelineLink = value => {
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {}
  return ''
}

export function injectionPipeline(task, build) {
  if (!list(build.items).some(item => same(item, task))) throw invalid('该出包记录不含所选打桩任务')
  const saved = task.build_metadata?.[build.id] || (task.build?.build_id === build.id ? task.build : null)
  const link = pipelineLink(saved?.url || build.pipeline_url)
  const repositories = list(build.repositories).map(repo => ({
    repo_id: repo.repo_id, branch: repo.remote_branch || repo.personal_branch,
    commit: repo.confirmed_tip || repo.commit, pushed: repo.pushed === true,
    pipeline_url: pipelineLink(repo.pipeline_url),
  }))
  return {
    run_id: task.run_id, task_id: task.id, build_id: build.id, status: build.status, repositories,
    skill: { connected: intranetBuildPort().connected, request: buildSkillRequest(build) },
    pipeline_url: link,
    ...(identifier(saved?.auto_job_id) && { auto_job_id: saved.auto_job_id }),
    package_id: typeof saved?.package_id === 'string' ? saved.package_id.slice(0, 180) : '',
    package_sha256: sha(saved?.package_sha256) && saved.package_sha256.length === 64 ? saved.package_sha256 : '',
  }
}

export function rollbackProgress(build, input) {
  if (!same(build.rollback, { run_id: input.run_id, id: input.task_id })) throw invalid('撤回记录与所选任务不符')
  const { groups } = activitySnapshot('build', build)
  return {
    operation: build.rollback.operation, point_ids: build.rollback.point_ids,
    build_id: build.id, status: build.status, updated_at: build.updated_at, error: build.error || null,
    repositories: list(build.repositories).map(repo => ({
      repo_id: repo.repo_id, branch: repo.remote_branch, commit: repo.commit, pushed: repo.pushed === true, push_result: repo.push_result,
    })),
    groups,
  }
}
