import { registeredPackage } from './live-build-package.js'
import { hasPointRevision, pointVerificationIssue } from './verification-evidence.js'

// The preview and the start route must resolve the same saved, pushed source.
// Never infer a broader scope from an invalid or stale single-case selection.
function reject(message) {
  throw Object.assign(new Error(message), { statusCode: 400 })
}

function stale(message) {
  throw Object.assign(new Error(message), { statusCode: 409 })
}

const keyFor = item => item.case_key || item.projection_id || item.key || item.test_case_id

// Keep the authored task intact. All three launch paths (single case, task,
// combined package) consume this same view of the selected delivery.
export function verificationSource(task, buildId, item) {
  const issue = pointVerificationIssue(task, buildId)
  if (issue) stale(issue)
  if (!hasPointRevision(task)) return task
  const state = task.point_state
  const active = new Set(state.active_point_ids)
  if (!task.pushed_builds?.some(build => build.build_id === state.build_id)) {
    stale('桩点已变更，请选择变更后最新推送的构建。')
  }
  const samePoints = list => Array.isArray(list) && list.length === active.size && new Set(list).size === active.size && list.every(id => active.has(id))
  if (item?.active_point_ids != null && !samePoints(item.active_point_ids)) stale('构建的有效桩点与当前任务不一致。')
  const result = task.result || {}
  const recognized = new Map((state.points || []).filter(p => p.marker_strings?.length).map(p => [p.id, p.marker_strings]))
  const allPoints = (result.points || []).map(p => recognized.has(p.id) ? { ...p, marker_strings: recognized.get(p.id) } : p)
  const points = allPoints.filter(point => active.has(point.id))
  if (points.length !== active.size || !samePoints(points.map(point => point.id))
      || points.some(p => p.depends_on != null && (!Array.isArray(p.depends_on) || p.depends_on.some(id => !active.has(id))))) {
    stale('当前构建的桩点或依赖缺失，请重新核对打桩任务。')
  }
  // Do not truncate an execution script that needs several points. A case
  // can run only with its complete trigger and negative-control requirements.
  const eligible = new Set(state.eligible_case_keys)
  const profiles = (result.profiles || []).filter(profile => eligible.has(profile.case_key))
  const covered = ids => Array.isArray(ids) && ids.every(id => active.has(id))
  if (profiles.length !== eligible.size || new Set(profiles.map(p => p.case_key)).size !== eligible.size
      || profiles.some(p => !p.point_ids?.length || !covered(p.point_ids) || !covered(p.safety?.negative_point_ids ?? []))) {
    stale('用例依赖已撤回或缺失的桩点，请先核对执行配置。')
  }
  const cases = task.cases?.length ? task.cases.filter(row => eligible.has(keyFor(row)))
    : (task.case_keys || []).filter(key => eligible.has(key)).map(key => ({ key, kind: 'case' }))
  if (cases.length !== eligible.size || new Set(cases.map(keyFor)).size !== eligible.size) {
    stale('当前构建的用例清单与任务不一致。')
  }
  const delivery = result.delivery || {}
  const owned = new Set(allPoints.flatMap(p => p.marker_strings || []))
  const common = (delivery.marker_strings || task.marker_strings || []).filter(marker => !owned.has(marker))
  const marker_strings = [...new Set([...common, ...points.flatMap(p => p.marker_strings || [])])]
  return { ...task, marker_strings, cases: cases.map(row => ({ ...row, case_key: keyFor(row), target_key: keyFor(row) })), case_keys: [...eligible],
    result: { ...result, profiles, points, delivery: { ...delivery, marker_strings } } }
}

export async function singleVerificationScope(service, dataRoot, input) {
  const { run_id: run, fault_injection_task_id: taskId, fault_injection_build_id: buildId, case_keys: keys } = input
  const valid = value => typeof value === 'string' && value.trim() && value === value.trim()
  if (!service || input.mode !== 'fault_injection' || ![run, taskId, buildId].every(valid)
    || !Array.isArray(keys) || keys.length !== 1 || !valid(keys[0])) {
    reject('单条复测需要指定分析任务、打桩任务、已推送构建和唯一用例，请重新选择')
  }
  const task = verificationSource(await service.read(dataRoot, run, taskId), buildId)
  if (task.id !== taskId || task.run_id !== run || !task.pushed_builds?.some(build => build.build_id === buildId)) {
    reject('指定构建未推送或未包含所选打桩任务，请重新选择构建')
  }
  const [key] = keys
  if (task.point_state?.revised && !task.case_keys.includes(key)) stale('该用例依赖已撤回的桩点，请恢复后再复测。')
  const cases = (task.cases || []).filter(item => keyFor(item) === key)
  if (task.case_keys?.filter(k => k === key).length !== 1 || cases.length !== 1) reject('用例不存在或身份重复，请重新选择')
  const { points = [], profiles = [], delivery = {} } = task.result || {}
  const matched = profiles.filter(profile => profile.case_key === key)
  if (matched.length !== 1 || !Array.isArray(matched[0].point_ids) || !matched[0].point_ids.length) {
    reject('缺少唯一的用例执行配置，无法单独复测，请核对来源任务')
  }
  const [profile] = matched
  if (!Array.isArray(points) || (profile.safety?.negative_point_ids != null && !Array.isArray(profile.safety.negative_point_ids))) {
    reject('桩点或清理配置不可读，请核对来源任务')
  }
  const selected = new Map()
  const visiting = new Set()
  function include(id) {
    if (selected.has(id)) return
    const matches = points.filter(point => point.id === id)
    if (!valid(id) || visiting.has(id) || matches.length !== 1) reject('桩点依赖缺失、重复或成环，请核对来源任务')
    const [point] = matches
    if ((point.depends_on != null && !Array.isArray(point.depends_on))
      || (point.case_keys != null && (!Array.isArray(point.case_keys) || !point.case_keys.includes(key)))) {
      const related = Array.isArray(point.case_keys) ? point.case_keys.join('、') : ''
      reject(`桩点 ${id} 无法单独使用${related ? '，还涉及 ' + related : ''}，请核对关联范围后选择整任务核验`)
    }
    visiting.add(id)
    for (const dependency of point.depends_on || []) include(dependency)
    visiting.delete(id)
    selected.set(id, point)
  }
  for (const id of profile.point_ids) include(id)
  for (const id of profile.safety?.negative_point_ids || []) include(id)
  const scopedPoints = [...selected.values()]
  // Retain package-wide identity checks and only the point-specific markers in scope.
  const pointMarkers = new Set(points.flatMap(point => point.marker_strings || []))
  const markers = new Set((delivery.marker_strings || task.marker_strings || []).filter(m => !pointMarkers.has(m)))
  for (const point of scopedPoints) for (const marker of point.marker_strings || []) markers.add(marker)
  const target = { ...cases[0], target_key: key, case_key: key, kind: 'case' }
  const linked = new Set(target.linked_risk_ids || target.risk_refs || [])
  const risks = (task.analysis_context?.risks || []).filter(risk =>
    linked.has(risk.risk_id || risk.projection_id) || risk.linked_test_case_ids?.includes(key))
  return { target, risks, buildPackage: registeredPackage(task, buildId), points: scopedPoints, profiles: [profile], marker_strings: [...markers], replace_files: delivery.replace_files || [] }
}
