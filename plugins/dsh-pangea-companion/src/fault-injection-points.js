// The saved generation is immutable. A delivery selects a subset of its edits;
// several live owners can keep a single shared helper in the composition.
const reject = message => Object.assign(new Error(message), { statusCode: 409 })
const unique = values => new Set(values).size === values.length
const knownIds = (ids, all) => Array.isArray(ids) && unique(ids) && ids.every(id => all.has(id))
const valid = id => typeof id === 'string' && /^[\p{L}\p{N}_.:+-]{1,120}$/u.test(id)
const list = a => Array.isArray(a) ? a : []
const same = (a, b) => a.run_id === b.run_id && a.task_id === b.task_id

export function pointOwnership(result) {
  const points = list(result?.points)
  const edits = list(result?.edits)
  const ids = points.map(p => p?.id)
  const known = new Set(ids)
  const unsupported = reason => ({ ids, supported: false, reason })
  if (!ids.length || !unique(ids) || !ids.every(valid) || !edits.length) return unsupported('缺少可核对的桩点编号或修改记录')
  const owners = edits.map(e => e?.point_ids === undefined && ids.length === 1 ? ids : e?.point_ids)
  if (owners.some(group => !knownIds(group, known) || !group.length))
    return unsupported('修改未完整标注桩点归属，仅支持整任务撤回。重新生成后可按桩点操作。')
  for (const p of points) {
    if (p.depends_on != null && (!knownIds(p.depends_on, known) || p.depends_on.includes(p.id)))
      return unsupported('桩点依赖关系无效，请重新生成')
    // A shared edit alone cannot prove that removing a point changes its logic.
    if (!edits.some((e, i) => e.repo_id === p.repo_id && e.path === p.path &&
      owners[i].length === 1 && owners[i][0] === p.id && e.before !== e.after))
      return unsupported('存在未拆分的桩点逻辑，仅支持整任务撤回。请按桩点拆分修改后重新生成。')
  }
  const shared = [...new Set(owners.filter(group => group.length > 1).flat())]
  return { ids, supported: true, shared, owners }
}

export function pointManifest(result) {
  const { owners, ...manifest } = pointOwnership(result)
  return manifest
}

function hasMarker(text, marker) {
  if (typeof text !== 'string') return false
  if (!/^[A-Za-z_]\w*$/.test(marker)) return text.includes(marker)
  return new RegExp('(?<![\\w.-])' + marker + '(?![\\w.-])').test(text)
}

export function annotateMarkers(result) {
  const { supported, owners } = pointOwnership(result)
  if (!supported) return
  const markers = list(result.delivery?.marker_strings).filter(m => typeof m === 'string' && m)
  for (const point of result.points) {
    const literals = markers.filter(m => result.edits.some((edit, i) => owners[i].includes(point.id) &&
      hasMarker(edit.after, m) && !hasMarker(edit.before, m)))
    if (literals.length) point.marker_strings = [...new Set([...list(point.marker_strings), ...literals])]
  }
}

export function selectPointEdits(task, ids) {
  if (ids === undefined) return task
  const { supported, reason, owners, ids: all } = task.ownership
  if (!supported) throw reject(reason)
  if (!knownIds(ids, new Set(all))) throw reject('历史桩点清单与任务不一致')
  const live = new Set(ids)
  for (const point of task.result.points) {
    if (!live.has(point.id)) continue
    const missing = list(point.depends_on).filter(id => !live.has(id))
    if (missing.length) throw reject('桩点 ' + point.id + ' 依赖 ' + missing.join('、') + '，请一起操作')
  }
  return { ...task, activeIds: ids, edits: task.edits.filter((edit, i) => owners[i].some(id => live.has(id))) }
}

const needs = profile => [...list(profile.point_ids), ...list(profile.safety?.negative_point_ids)]

export function changePoints(task, item, target) {
  const { supported, ids, owners, reason } = task.ownership
  if (!supported) throw reject(reason)
  const before = item.active_point_ids ?? ids
  const active = new Set(before)
  const restore = target.operation === 'restore'
  const changed = target.point_ids ?? before
  if (!changed.length || !knownIds(changed, new Set(ids))) throw reject('桩点编号不存在、重复或为空，请重新选择')
  if (changed.some(id => active.has(id) === restore)) throw reject(restore ? '所选桩点已生效，请刷新' : '所选桩点已撤回，请刷新')
  for (const id of changed) restore ? active.add(id) : active.delete(id)
  const next = ids.filter(id => active.has(id))
  const selected = selectPointEdits(task, next)
  const shared = task.edits.filter((edit, i) => owners[i].length > 1 && owners[i].some(id => changed.includes(id))
    && owners[i].some(id => active.has(id)))
  const cases = list(task.result.profiles).filter(p => needs(p).some(id => changed.includes(id))).map(p => p.case_key)
  return { selected, active_point_ids: next, withdrawn_point_ids: ids.filter(id => !active.has(id)),
    affected_case_keys: cases, shared_files: [...new Set(shared.map(e => e.path))] }
}

// Build IDs identify the exact set of points certified by a package. Keep the
// last successful selection even if a later attempt failed before publication.
export function pointState(task, version, detail = true) {
  const points = list(task.result?.points)
  if (!points.length) return
  const manifest = task.point_ownership || version?.point_manifest
  const ids = points.map(p => p.id)
  const active = new Set(version?.active_point_ids ?? ids)
  const withdrawn = ids.filter(id => !active.has(id))
  const profiles = list(task.result.profiles)
  const eligible = profiles.filter(p => list(p.point_ids).length && needs(p).every(id => active.has(id))).map(p => p.case_key)
  const revised = Boolean(version?.revised)
  const buildId = version?.build_id
  const receipt = task.build_metadata?.[buildId] || (task.build?.build_id === buildId ? task.build : null)
  const requires = revised && active.size > 0 && !(String(receipt?.package_id || '').trim() || /^[0-9a-f]{64}$/i.test(receipt?.package_sha256))
  const reason = !buildId ? '推送个人分支后可操作桩点' :
    version.result_sha256 && task.result_sha256 && version.result_sha256 !== task.result_sha256 ? '原始补丁已变化，请重新核对' :
    !manifest?.supported ? manifest?.reason || '历史任务缺少修改归属，仅支持整任务撤回' : ''
  return {
    supported: !reason, reason, revised, requires_rebuild: requires, build_id: buildId,
    active_point_ids: ids.filter(id => active.has(id)), withdrawn_point_ids: withdrawn,
    affected_case_keys: version?.affected_case_keys || [], eligible_case_keys: eligible,
    ...(detail && { points: points.map(p => ({
      id: p.id, name: String(p.name || p.symbol || p.id).slice(0, 100), repo_id: p.repo_id, path: p.path,
      active: active.has(p.id), shared: Boolean(manifest?.shared?.includes(p.id)),
      case_keys: profiles.filter(profile => needs(profile).includes(p.id)).map(profile => profile.case_key),
    })) }),
  }
}

export function indexPointVersions(build, versions) {
  if (build.status !== 'pushed') return
  const rows = [...(build.items || [])]
  if (build.rollback && !rows.some(item => same(item, build.rollback))) rows.push(build.rollback)
  for (const item of rows) {
    const key = item.run_id + '\0' + item.task_id
    if (versions.has(key)) continue
    const change = build.rollback && same(build.rollback, item)
    versions.set(key, { build_id: build.id, result_sha256: item.result_sha256,
      active_point_ids: item.active_point_ids ?? (change ? [] : undefined),
      point_manifest: item.point_manifest, revised: Boolean(change || item.point_revision),
      affected_case_keys: change ? build.rollback.affected_case_keys : item.affected_case_keys })
  }
}
