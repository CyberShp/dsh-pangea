import { createHash } from 'node:crypto'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const invalid = message => Object.assign(new Error(message), { statusCode: 400 })

// Verify falls back to every worker when evidenceCommandIds is empty, and
// automatically appends every cleanup entry. Scope both inputs before extraction.
export function verificationCardPreview({ record, targetKey, transcriptEntries, topology, extract, packDir }) {
  const targets = record.targets ?? []
  const key = targetKey || (targets.length === 1 ? targets[0].target_key : '')
  const matches = targets.filter(t => t.target_key === key)
  if (!key || matches.length !== 1) throw invalid('请选择唯一的核验目标')
  const target = matches[0]
  const confirmed = Boolean(record.confirmed_verdicts?.length)
  const verdicts = confirmed ? record.confirmed_verdicts : record.draft_verdicts ?? []
  const selected = verdicts.filter(v => v.target_key === key)
  if (selected.length !== 1) throw invalid('找不到此目标唯一的已保存结论')
  const verdict = selected[0]
  const warnings = new Set()
  if (!confirmed || !record.confirmed_at || record.status !== 'confirmed' ||
      !['confirmed', 'excluded'].includes(verdict.verdict) || record.preflight?.ok !== true) {
    warnings.add('目标尚未归档、受阻或未触发，只能保存草稿')
  }
  const ids = new Set(verdict.evidence_command_ids ?? [])
  const others = new Set(verdicts.filter(v => v !== verdict).flatMap(v => v.evidence_command_ids ?? []))
  const counts = new Map()
  for (const e of transcriptEntries) counts.set(e.command_id, (counts.get(e.command_id) ?? 0) + 1)
  const steps = record.cleanup?.steps ?? []
  const shared = []
  const entries = []
  const good = e => e.success === true && !e.timed_out && !e.error && (e.exit_code == null || e.exit_code === 0)
  const owns = e => !e.target_key || e.target_key === key
  const usable = e => e.command_id && counts.get(e.command_id) === 1 && !e.blocked && owns(e) &&
    (!e.kind || e.kind === 'exec') && typeof e.command === 'string' && e.command.trim()
  const checks = new Set((record.preflight?.checks ?? []).filter(c => c.kind === 'ssh' && c.ok).map(c => c.command_id))
  for (const e of transcriptEntries) {
    if (!usable(e)) continue
    if (e.phase === 'cleanup') {
      const step = steps.find(s => s.command_id === e.command_id)
      if (step && !owns(step)) continue
      if (!e.target_key && !step?.target_key && targets.length > 1) shared.push(e.command_id)
      if (!step?.ok) warnings.add('清理执行凭据不完整')
    } else if (e.phase === 'preflight' && checks.has(e.command_id)) {
      // Include only the recorded SSH connectivity check for shared setup.
    } else {
      if (!ids.has(e.command_id) || !['worker', 'preflight', 'probe_readonly'].includes(e.phase)) continue
      if (others.has(e.command_id)) warnings.add('证据由多个目标共用，归属需核对')
    }
    if (!good(e)) warnings.add('有命令缺少成功执行凭据')
    entries.push(e)
  }
  if ([...ids].some(id => !entries.some(e => e.command_id === id))) warnings.add('部分目标证据缺失、被拦截或不支持提炼')
  const executable = entries.some(e => e.phase === 'worker')
  if (!executable) warnings.add('此目标没有可提炼的执行证据')
  const registered = (record.registered_cleanups ?? []).filter(c => owns(c) && c.kind !== 'noop')
  const cleanupIds = new Set(entries.filter(e => e.phase === 'cleanup').map(e => e.command_id))
  // The host also returns "ok" when it had nothing to run. Only an
  // explicit no-op or a successful, attributable cleanup establishes closure.
  const noOp = steps.some(s => owns(s) && s.kind === 'noop' && s.ok === true)
  if ((!cleanupIds.size && !noOp) || verdict.cleanup_verified !== true || record.cleanup?.status !== 'ok' ||
      record.cleanup.post_check?.process_alive === false || record.cleanup.post_check?.pid_changed ||
      steps.some(s => owns(s) && (!s.ok || (s.kind !== 'noop' && !cleanupIds.has(s.command_id)))) ||
      registered.length > cleanupIds.size) warnings.add('清理或进程恢复尚未确认')
  if (!cleanupIds.size && targets.length > 1 && registered.some(c => !c.target_key)) shared.push('未执行的共享清理')
  const baseline = record.preflight?.baseline
  const version = [
    record.fault_injection_build_id && '来源构建 ' + record.fault_injection_build_id,
    baseline?.binary_sha256 && '设备文件 SHA-256 ' + baseline.binary_sha256,
    '设备版本未核实',
  ].filter(Boolean).join(' · ')
  const extracted = extract({
    transcriptEntries: entries, evidenceCommandIds: entries.map(e => e.command_id),
    registeredCleanups: registered, topology,
    cardMeta: {
      id: 'stimulus.lv.' + digest([record.id, key]).slice(0, 32),
      title: '真机实测 · ' + (target.title || key), domain: 'general',
      intent: target.trigger || target.title || key,
      expected_observation: target.external_observation || verdict.observed_behavior,
      version_match: version,
      notes: ['来源 ' + record.id, '目标 ' + key, shared.length && '共享清理 ' + shared.join('、')].filter(Boolean).join(' · '),
    },
  })
  const card = extracted.card
  if (card.precheck.some(s => s.command === 'echo precheck_ok')) warnings.add('缺少真实前置检查，预检占位步骤须人工修订')
  // The engine mirrors the last command in verify_effect. Never execute it twice.
  if (card.execute.length > 1) card.execute.pop()
  else if (card.execute.length && card.side_effect === 'mutating') warnings.add('缺少独立观测步骤，请先修订草稿')
  const preview = {
    verify_id: record.id, target_key: key, verdict: verdict.verdict, card, command_ids: extracted.command_ids,
    shared_cleanup: shared, warnings: [...warnings], can_save: executable, eligible: executable && !warnings.size,
  }
  return { ...preview, preview_revision: digest([preview, packDir, record.confirmed_at, record.updated_at, entries, verdict, record.cleanup]) }
}
