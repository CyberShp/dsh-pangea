import path from 'node:path'
import { lstat } from 'node:fs/promises'
import { writeTaskStoreFile } from './task-store.js'
import { maskedCaseText as safe } from './verification-output-reader.js'
import { scrubSkillText } from './live-skill-context.js'
import { readWorkPlan } from './live-work-plan.js'
import { recoveryProblem } from './verification-evidence.js'

// Snapshot the materials actually selected for this run while they still
// exist. A reference is not a claim that the agent has run a business task.
export function studySummary(record, context) {
  const sources = []
  const groups = context?.targets || []
  const seen = new Set()
  let budget = 96 * 1024
  // Bound the excerpt text, not the list of pinned guides. Keep every title
  // and source position, even in a batch that exceeds the excerpt budget.
  const width = groups.reduce((n, g) => Math.max(n, g.sources?.length || 0), 0)
  let remaining = groups.reduce((n, g) => n + (g.sources?.length || 0), 0)
  for (let i = 0; i < width; i++) {
    for (const { target_key, sources: pages } of groups) {
      const page = pages?.[i]
      if (!page) continue
      const { kind, location, line, sha256, text } = page
      const title = kind === '团队知识' && safe(page.title, 180)
      const name = title ? '团队知识 · ' + title : safe(kind, 64)
      const origin = safe(location, 300)
      const limit = Math.min(kind === 'Skill' ? 4800 : 2400, Math.floor(budget / remaining))
      remaining--
      const excerpt = limit > 1 ? safe(kind === '团队知识' && text ? scrubSkillText(text) : text, limit - 1) : ''
      const description = kind === 'Skill' && /^---\r?\n[\s\S]*?^---/m.exec(excerpt)?.[0].match(/^description:[ \t]*(.+)$/m)?.[1]
      sources.push({ case_key: target_key, name, ...(title && { title }), location: origin, line, sha256, excerpt,
        ...(description && { description: description.trim().slice(0, 280) }) })
      budget -= excerpt.length
      seen.add(sha256 || origin)
    }
  }
  const reviewed = record.skill_generation?.reviewed === true
  const status = record.skill_generation?.status === 'reused' ? 'reused' : reviewed ? 'reviewed' :
    sources.length ? 'referenced' : 'unresolved'
  const message = { reused: '复用已核对的学习成果', reviewed: '学习成果已复核',
    referenced: '已匹配核验资料', unresolved: '未匹配到可展示的操作资料，待核对执行依据' }[status]
  return { status, summary: message + (seen.size ? ' · ' + seen.size + ' 份资料' : ''),
    sources, finished_at: new Date().toISOString() }
}

export async function loadJournal(dir, targets, transcript) {
  return readWorkPlan(path.join(dir, 'scratch', '.gateway.json'), targets, transcript)
}

function summaryOfReceipt(row) {
  const { command_id, case_key, step, phase, at, target, kind, exit_code, blocked, timed_out, duration_ms, success } = row
  const ready = phase === 'worker' && kind !== 'interactive' && kind !== 'http'
  return { command_id, case_key, step, phase, at, target, kind, exit_code, blocked, timed_out, duration_ms, success,
    ...(ready && { command_preview: safe(row.command, 720), stdout_preview: safe(row.stdout, 1200),
      stderr_preview: safe(row.stderr, 600), error: safe(row.error, 500) }) }
}

// Apply host observations to new reports and old snapshots on read. Keep
// the business outcome and the cleanup commands' own status unchanged.
export function withCaseRecovery(report, cleanup) {
  const problem = recoveryProblem(cleanup)
  if (!problem) return report
  return {
    ...report, cleanup: { ...report.cleanup, recovery_problem: problem },
    case_results: report.case_results?.map(row => ({ ...row, cleanup_verified: false })),
  }
}

// The host artifact is independent of the worker submission. Never replace a
// missing or rejected result.json with invented step outcomes or a verdict.
export function caseReport(task, transcript, targets) {
  return withCaseRecovery({
    schema_version: 1, kind: 'case-verification-report', verify_id: task.id, run_id: task.run_id,
    status: task.status, created_at: task.created_at, diagnostic: task.diagnostic,
    study_summary: task.study_summary, work_plan: task.work_plan || [],
    targets: targets.map(t => ({ target_key: t.target_key, variant_index: t.variant_index, title: safe(t.title, 320),
      steps: (Array.isArray(t.steps) ? t.steps : []).map(s => safe(typeof s === 'string' ? s : s?.action)) })),
    case_results: (task.case_results || []).map(r => ({
      target_key: r.target_key, execution_target_key: r.execution_target_key, variant_index: r.variant_index,
      business_outcome: r.business_outcome, observed_behavior: safe(r.observed_behavior, 2048),
      ...(r.notes && { notes: safe(r.notes, 2048) }),
      cleanup_verified: r.cleanup_verified, evidence_command_ids: r.evidence_command_ids,
    })),
    cleanup: { status: task.cleanup?.status || 'unknown', network: task.cleanup?.network_check?.status,
      steps: task.cleanup?.steps?.map(s => ({ ok: s.ok, command_id: s.command_id, target: s.target, error: safe(s.error) })) },
    transcript: 'ssh-transcript.jsonl',
    receipts: transcript.filter(r => !r.session_id || r.session_id === task.id).map(summaryOfReceipt),
  }, task.cleanup)
}

function locate(task, worker, last, timing) {
  if (task.failure_stage === 'preflight') return '环境预检'
  if (task.failure_stage === 'preparing') return '用例学习与执行准备'
  if (task.failure_stage === 'cleanup') return '环境恢复'
  if (!worker.length && task.status === 'interrupted') return '中断前未保存业务回执'
  if (worker.length === 0) return timing.first_request != null ? '已收到业务请求，未取得回执' :
    task.gateway_calls_used > 0 ? '未取得业务回执' : '首条业务请求前'
  if (last.blocked || last.timed_out || last.success === false || last.error || last.exit_code > 0 || last.status_code >= 400) {
    return '最后一条业务回执异常'
  }
  return task.status === 'completed' ? '核验结束' : '最后一条业务回执之后'
}

export async function closeJournal(dir, task, targets, readTranscript) {
  try {
    const rows = (await readTranscript()).filter(r => !r.session_id || r.session_id === task.id)
    const worker = rows.filter(r => r.phase === 'worker' && r.command_id)
    const last = worker.at(-1)
    const offsets = task.execution_metrics?.offsets_ms || {}
    const result = await lstat(path.join(dir, 'scratch', 'result.json')).catch(e => e.code === 'ENOENT' ? null : undefined)
    const events = await loadJournal(dir, targets, rows)
    task.work_plan = events
    task.diagnostic = {
      stage: task.failure_stage || (task.status === 'completed' ? 'completed' : task.execution_stage),
      position: locate(task, worker, last, offsets), reason: safe(task.error, 1600),
      result_file: result === null ? 'missing' : result?.isFile() ? 'present' : 'unknown',
      preflight_count: rows.filter(r => r.phase === 'preflight' && r.command_id).length,
      worker_count: worker.length, cleanup_count: rows.filter(r => ['cleanup','post_check'].includes(r.phase)).length,
      last_command_id: last?.command_id, last_case_key: last?.case_key, last_step: last?.step,
      last_error_id: worker.findLast(r => r.blocked || r.timed_out || r.error || r.exit_code > 0 || r.status_code >= 400 || r.success === false)?.command_id,
      offsets_ms: offsets, worker_started: offsets.worker_start != null || Boolean(task.worker_session), report_file: 'verification-report.json',
      saved_at: new Date().toISOString(),
    }
    await writeTaskStoreFile(path.join(dir, task.diagnostic.report_file), JSON.stringify(caseReport(task, rows, targets), null, 2) + '\n')
  } catch (error) {
    // A diagnostic I/O failure must not change the original result or lock.
    if (task.diagnostic) delete task.diagnostic.report_file
    task.reference_warnings ??= []
    task.reference_warnings.push('核验过程报告未能保存 · ' + (error.code || '写入异常'))
  }
}
