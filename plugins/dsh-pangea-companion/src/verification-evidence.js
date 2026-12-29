// Shared by the host and the browser. A successful test process is not a hit.
export const NON_HIT_FIELDS = new Set([
  'retry', 'retries', 'attempt', 'attempts', 'duration', 'duration_ms', 'elapsed', 'elapsed_ms',
  'timeout', 'timeout_ms', 'exit', 'exit_code', 'status', 'status_code', 'code', 'pid', 'port',
  'ms', 'sec', 'secs', 'seconds', 'rc', 'errno',
])
export const REVIEWED_VERIFICATION = Symbol('reviewed verification')

// A successful cleanup command cannot overrule a later host observation.
export function recoveryProblem(cleanup) {
  if (cleanup?.status === 'failed' || cleanup?.steps?.some(step => step.ok === false)) return '环境清理失败'
  if (cleanup?.post_check?.process_alive === false) return '目标进程未恢复'
  if (cleanup?.network_check?.status === 'changed') return '网络仍有变化'
  if (cleanup?.network_check?.status === 'unknown') return '网络复查未采全'
  if (cleanup?.post_check?.pid_changed) return '目标进程已重启'
  return ''
}

export function hasPointRevision(task) {
  const state = task.point_state
  return Boolean(state?.revised || state?.withdrawn_point_ids?.length || state?.requires_rebuild)
}

// A failed preflight leaves the last package usable. A partial or unconfirmed
// publication does not. A later successful publication supersedes either.
export function pointVerificationIssue(task, buildId) {
  const change = task.latest_rollback
  if (['composing', 'pushing'].includes(change?.status)) return '桩点变更中，请等待推送完成'
  if (change && (change.created_at || '') >= (task.latest_pushed_build?.created_at || '')) {
    if (['failed', 'cancelled', 'interrupted'].includes(change.status)
        && (change.pushed_count > 0 || change.failure_reason === '推送结果待确认')) return '桩点变更未全部确认，请先核对各仓推送结果'
    if (change.status === 'pushed' && !task.point_state?.active_point_ids?.length
        && change.build_id !== task.latest_pushed_build?.build_id) return '桩点已全部撤回'
  }
  if (!hasPointRevision(task)) return ''
  const state = task.point_state
  if (!state.active_point_ids?.length) return '桩点已全部撤回'
  if (state.supported === false) return state.reason || '桩点来源无法核对'
  if (!state.build_id || state.build_id !== task.latest_pushed_build?.build_id
      || (buildId && state.build_id !== buildId)) return '桩点已变更，请选择最新构建'
  if (state.requires_rebuild) return '待重新构建并登记新包'
  if (!state.eligible_case_keys?.length) return '没有桩点完整的用例'
  return ''
}

// Display the author's values verbatim. Never parse this human-readable
// label to obtain an assertion or a machine observation.
export function requestReturnLines(step) {
  const lines = Array.isArray(step?.request_states) ? step.request_states.map(row => {
    const state = row?.status === 'pending' ? '等待，无返回值' : row?.status === 'cancelled' ? '已取消，无返回值' : '状态待核对'
    return '请求 ' + (row?.request_id ?? '未提供') + ' · ' + state
  }) : []
  if (!Array.isArray(step?.request_returns)) return lines
  return lines.concat(step.request_returns.map(row => {
    const wrong = Array.isArray(row?.wrong_examples) ? row.wrong_examples.join('、') : ''
    return '请求 ' + (row?.request_id ?? '未提供') + ' · 正确返回 ' + (row?.expected ?? '未提供')
      + (wrong ? ' · 错误示例 ' + wrong + '（不能通过）' : '')
  }))
}

export function requestReturnSummary(steps) {
  if (!Array.isArray(steps)) return ''
  return steps.flatMap((step, i) => requestReturnLines(step).map(line => '第 ' + (i + 1) + ' 步 · ' + line)).join('\n')
}

const ids = values => [...new Set(values.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()))]

// null denotes a legacy record without a point manifest. An explicit empty
// list means the manifest has no points for this particular case.
export function casePointIds(plan, caseKey) {
  const profiles = Array.isArray(plan?.profiles) ? plan.profiles : []
  const points = Array.isArray(plan?.points) ? plan.points : []
  const matches = profiles.filter(p => p?.case_key === caseKey)
  if (matches.length > 1) return []
  if (Array.isArray(matches[0]?.point_ids)) return ids(matches[0].point_ids)
  if (!points.length && !profiles.length) return null
  return ids(points.filter(p => p && (!Array.isArray(p.case_keys) || p.case_keys.includes(caseKey))).map(p => p.id ?? p.point_id))
}

// Without a manifest only accept an identifiable legacy point, not arbitrary metrics.
function isPointId(key, pointIds) {
  return pointIds ? pointIds.includes(key) : /^(?:[A-Z]|(?:INJ|FI|POINT|P)[_.-]?\d+|(?:INJ|FI|POINT)[_.-][a-zA-Z0-9_.-]+|point)$/.test(key)
}

// A human note and a quoted business result must both add evidence beyond a count.
export function onlyCounters(text, pointIds) {
  if (typeof text !== 'string' || !text.trim()) return true
  text = text.trim()
  const counter = name => NON_HIT_FIELDS.has(name.toLowerCase()) || /^hits?$/i.test(name) || isPointId(name, pointIds)
  if (text.startsWith('{')) {
    try {
      const fields = Object.keys(JSON.parse(text))
      return fields.every(counter)
    } catch { /* A quoted fragment need not contain the whole JSON document. */ }
  }
  const fields = text.replace(/[ \t]*([:=])[ \t]*/g, '$1').split(/[\s,;，；]+/).filter(Boolean)
  return fields.every(field => {
    const pair = /^([^=:]+)[:=]/.exec(field)
    return pair ? counter(pair[1]) : /^[+-]?\d+(?:\.\d+)?$/.test(field)
  })
}

export function hasBusinessNotes(task, key, notes) {
  return !onlyCounters(notes, casePointIds(task?.result, key))
}

export function hitCounts(hits, { pointIds = null, allowTotal = true } = {}) {
  const text = String(hits ?? '').trim()
  if (!text || pointIds?.length === 0) return new Map()
  // Counts must be whole tokens. Do not read the leading 1 in 1.5, 1e-2 or 1ms.
  const whole = value => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0
  if (whole(text) || /^0+$/.test(text)) return allowTotal ? new Map([[null, Number(text)]]) : new Map()
  const counters = new Map()
  let named = false
  const pairs = /(?:^|[\s,;，；[(])([^\s=,:;，；()[\]]+)[ \t]*[:=][ \t]*([^\s,;，；)\]]+)/gu
  let fields = Array.from(text.matchAll(pairs), match => [match[1], match[2]])
  if (text.startsWith('{')) {
    try { fields = Object.entries(JSON.parse(text)) } catch { /* May be a log fragment. */ }
  }
  for (const [key, value] of fields) {
    if (NON_HIT_FIELDS.has(key.toLowerCase())) continue
    if (/^hits?$/i.test(key)) {
      counters.set(null, whole(value) ? Number(value) : 0)
      continue
    }
    named = true
    if (isPointId(key, pointIds)) counters.set(key, whole(value) ? Number(value) : 0)
  }
  if (named || !allowTotal) counters.delete(null)
  return counters
}

export function positiveHitCounts(hits, options) {
  const counters = hitCounts(hits, options)
  for (const [id, count] of counters) if (!count) counters.delete(id)
  return counters
}

export function hasPositiveHitCount(hits, options) {
  return positiveHitCounts(hits, options).size > 0
}

export function hasCaseHit(task, key, hits) {
  return hasPositiveHitCount(hits, {
    pointIds: casePointIds(task?.result, key),
    allowTotal: !(task?.case_keys?.length > 1),
  })
}

// The alternative is produced only by live confirmation after looking up
// the verbatim excerpt. Never accept a client-supplied flag on manual writes.
export function hasReviewedTrace(task, key, trace) {
  if (![trace?.point_id, trace?.command_id, trace?.quote].every(v => typeof v === 'string' && v.trim())) return false
  const allowed = casePointIds(task?.result, key)
  return allowed === null || allowed.includes(trace.point_id)
}

export function reviewVerification(task, item) {
  if (item?.[REVIEWED_VERIFICATION] || item?.result !== 'passed') return item
  const hit = hasCaseHit(task, item.case_key, item.hits)
    || (item.source_verify_id && hasReviewedTrace(task, item.case_key, item.hit_trace))
  if (hit && hasBusinessNotes(task, item.case_key, item.notes)) return item
  return { ...item, evidence_pending: true, result: 'not_run', risk_verdict: 'unknown', execution_status: 'not_run' }
}

// Only render the server-derived binding. Editing a verdict clears the preview.
export function bindingSummary(binding) {
  if (!binding?.hit_command_id || !binding.business_command_id || !Array.isArray(binding.checks)) return ''
  const labels = { cancelled: '已核对取消且无返回值', target: '核验前预期', hit: '命中记录预置值', receipt: '回执内对照', observation: '业务观测' }
  const checks = binding.checks.map(check => (check.request_id == null ? '整批' : '请求 ' + check.request_id)
    + '（' + (labels[check.source] || '待核对') + '）')
  return ['桩点 ' + (binding.point_id || '总计'), '命中回执 ' + binding.hit_command_id,
    '业务回执 ' + binding.business_command_id, ...checks].join(' · ')
}
