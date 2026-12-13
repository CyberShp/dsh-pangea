// The preview and the start route must resolve the same saved, pushed source.
// Never infer a broader scope from an invalid or stale single-case selection.
function reject(message) {
  throw Object.assign(new Error(message), { statusCode: 400 })
}

export async function singleVerificationScope(service, dataRoot, input) {
  const { run_id: run, fault_injection_task_id: taskId, fault_injection_build_id: buildId, case_keys: keys } = input
  const valid = value => typeof value === 'string' && value.trim() && value === value.trim()
  if (!service || input.mode !== 'fault_injection' || ![run, taskId, buildId].every(valid)
    || !Array.isArray(keys) || keys.length !== 1 || !valid(keys[0])) {
    reject('单条复测需要指定分析任务、打桩任务、已推送构建和唯一用例，请重新选择')
  }
  const task = await service.read(dataRoot, run, taskId)
  if (task.id !== taskId || task.run_id !== run || !task.pushed_builds?.some(build => build.build_id === buildId)) {
    reject('指定构建未推送或未包含所选打桩任务，请重新选择构建')
  }
  const [key] = keys
  const cases = (task.cases || []).filter(item => (item.case_key || item.projection_id || item.key || item.test_case_id) === key)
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
  return { target, risks, points: scopedPoints, profiles: [profile], marker_strings: [...markers], replace_files: delivery.replace_files || [] }
}
