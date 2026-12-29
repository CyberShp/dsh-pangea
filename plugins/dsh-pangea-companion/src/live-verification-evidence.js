import { createHash } from 'node:crypto'
import { checkResults, linesOf, locate, matchCounter, readEvent } from './request-evidence.js'
import { onlyCounters, positiveHitCounts, recoveryProblem } from './verification-evidence.js'
import { isBusinessReceipt } from './live-verification-result.js'

const clean = value => typeof value === 'string' ? value.trim() : ''

// A planned restart is reviewable only when the host actually read back
// the new PID. Preserve the original post-check and the operator's reason.
function reviewRecovery(cleanup, review, receipts) {
  const problem = recoveryProblem(cleanup)
  if (!problem) return {}
  const post = cleanup.post_check
  if (post?.pid_changed && !recoveryProblem({ ...cleanup, post_check: { ...post, pid_changed: false } })) {
    const receipt = receipts.get(post.command_id)
    const reason = clean(review.restart_reason)
    const pid = String(post.after_pid || '')
    if (reason && post.process_alive === true && /^\d+$/.test(pid) && pid !== String(post.baseline_pid)
        && receipt?.phase === 'post_check' && !receipt.blocked && !receipt.error && !receipt.timed_out
        && receipt.success !== false && (receipt.exit_code === 0 || (receipt.exit_code == null && receipt.success === true))
        && clean(receipt.stdout).split(/\s+/).includes(pid)) {
      return { restart_reason: reason, restart_command_id: post.command_id }
    }
    return { error: '进程已变化，恢复尚未核实。计划重启需提供重启依据和新进程的有效复查回执。' }
  }
  return { error: problem + '，清理或恢复尚未核实。请恢复后复测，不能排除风险。' }
}

// A draft can contain an unflushed count, including a crash during the
// experiment. Only a reviewed exclusion can be promoted to a passing test.
// These review fields are never taken from the worker's normalized draft.
export function validateExclusion(record, item, review, receipts, pointIds, target) {
  const workerReceipt = id => {
    if (!id || !item.evidence_command_ids.includes(id)) return null
    const entry = receipts.get(id)
    if (!entry || entry.blocked || entry.timed_out || entry.error
        || (entry.phase && entry.phase !== 'worker')
        || (entry.target_key && entry.target_key !== item.target_key)
        || record.preflight?.command_ids?.includes(id)) return null
    return entry
  }
  const cited = item.evidence_command_ids.map(workerReceipt).filter(Boolean)
  const value = reviewRecovery(record.cleanup, review, receipts)
  if (value.error) return value
  if (record.mode === 'direct_risk') {
    const selected = clean(review.business_command_id)
    const business = cited.find(row => row.phase === 'worker' && isBusinessReceipt(row)
      && (!selected || row.command_id === selected)
      && (!row.case_key || row.case_key === item.target_key)
      && (clean(row.stdout) || clean(row.stderr) || clean(row.body) || row.status_code > 0))
    if (!business || !item.observed_behavior) {
      return { error: '免打桩直测需引用本次实际业务回执并填写观察现象，仅预检或清理不能排除风险。' }
    }
    return { value: { ...value, business_command_id: business.command_id } }
  }
  let trigger, hitPoint = null
  let counters = pointIds
  const trace = review.hit_trace
  if (trace) {
    const command_id = clean(trace.command_id)
    const point_id = clean(trace.point_id)
    const quote = clean(trace.quote)
    const entry = workerReceipt(command_id)
    const lines = entry && locate(entry, quote)
    // Match the entire point token, not a prefix in a neighbouring point
    // or just a counter assignment copied out of the same receipt.
    const escaped = point_id.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
    const point = new RegExp('(?:^|[^A-Za-z0-9_.-])' + escaped + '(?![A-Za-z0-9_.-]|\\s*[:=]\\s*[-+]?\\d)')
    if (!entry || !point_id || !pointIds?.includes(point_id) || quote.length <= point_id.length
        || !point.test(quote) || lines?.length !== 1) {
      return { error: '独立命中轨迹需逐字引用本条实录，含对应桩点和执行事件，不能只引用计数。' }
    }
    trigger = readEvent(lines[0], point_id, true)
    if (trigger.error) return trigger
    hitPoint = point_id
    value.hit_trace = { command_id, point_id, quote }
  } else {
    const options = { pointIds, allowTotal: record.targets.length === 1 && !(pointIds?.length > 1) }
    const claimed = positiveHitCounts(item.hits, options)
    counters ??= [...claimed.keys()]
    if (!claimed.size) return { error: '缺少本用例的命中证据。未命中请选桩未命中，计数未落盘可提供独立命中轨迹。' }
    const hit = matchCounter(cited, claimed, options)
    if (hit.error) return hit
    trigger = hit.row
    hitPoint = trigger.point
    value.hit_command_id = hit.command
  }
  if (!item.cleanup_verified) {
    return { error: '清理或恢复尚未核实，不能排除风险。' }
  }
  if (!['met', 'expected_rejection'].includes(review.business_outcome)) {
    return { error: '业务观测尚未核实或未达到预期，不能排除风险。' }
  }
  const id = clean(review.business_command_id)
  const business = workerReceipt(id)
  const quote = clean(review.business_quote) || item.observed_behavior
  const rejected = review.business_outcome === 'expected_rejection'
  const usable = business && isBusinessReceipt(business) && (rejected
    ? ((Number.isInteger(business.exit_code) && business.exit_code > 0) || business.status_code >= 400)
    : (business.success !== false && (business.exit_code === 0 || (business.exit_code == null && business.success === true))))
  const selected = usable && locate(business, quote)
  if (!selected?.length
      || !item.observed_behavior
      || (trace && id === value.hit_trace.command_id && !quote.replace(value.hit_trace.quote, '').trim())
      || /\[PANGEA_(?:VERIFY|CASE_BEGIN|CASE_END|CLEANUP)\]/.test(quote)
      || onlyCounters(quote, counters) || selected.every(line => onlyCounters(line, counters))) {
    return { error: '请核对本次业务回执并摘录实际结果。仅命令成功、桩计数或预检不足以排除风险。' }
  }
  const hitId = value.hit_command_id ?? value.hit_trace.command_id
  const source = workerReceipt(hitId)
  const all = cited.flatMap(linesOf)
  const proof = checkResults(trigger, selected, all, target, {
    business, rejected, hits: item.hits, note: item.observed_behavior,
    sameCommand: id === hitId && [source.stdout, source.stderr, source.body].some(text =>
      typeof text === 'string' && text.includes(trigger.raw) && text.includes(quote)),
    instructions: record.targets.length === 1 ? record.instructions : '',
  })
  if (proof.error) return proof
  value.business_outcome = review.business_outcome
  value.business_command_id = id
  value.business_quote = quote
  // Keep source pointers and a digest in the task, not a second copy of
  // device output. The archived verification still holds both excerpts.
  value.request_binding = {
    point_id: hitPoint, request_id: trigger.id ?? null,
    hit_command_id: hitId, business_command_id: id, checks: proof.checks,
    digest: createHash('sha256').update(JSON.stringify([trigger.raw, selected, ...(proof.timeline || [])])).digest('hex'),
  }
  // Background reads can return cumulative snapshots with new command IDs.
  const scope = source.job_id ? ['job', source.job_id] : ['command', hitId]
  const hitKey = JSON.stringify([scope, hitPoint, trigger.id ?? null])
  return { value, hitKey }
}
