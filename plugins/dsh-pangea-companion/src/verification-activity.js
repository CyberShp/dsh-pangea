import { receiptLocation, verificationScene } from './verification-scene-data.js'
import { classifyOperation, knownCommand, OPERATION_CATEGORIES, probeSummary } from './verification-operations.js'
import { sensitiveVerificationText } from './verification-redaction.js'
import { isVerifiedExecution, latestBuildVerifications } from './fault-injection-candidates.js'

// Shared by the narrow on-demand route and the already loaded detail views.
// Never send the raw transcript, stdout, whole files or generation prompts
// to a queue inspector. Keep a bounded window per stage, newest records first.
const limit = 30
const list = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []
const names = { host: '主机', array: '阵列', bg: '后台任务' }
const categorySet = new Set(OPERATION_CATEGORIES.map(item => item.key))
const sensitive = /pass(?:word|phrase|wd)|authorization|credential|token|api[-_]?key|secret|cookie|private.key|bearer|sshpass|--?p(?:\s|=)|\bsk-[\w-]{10,}|[a-z]+:\/\/[^\s/]*@|[?&]\w+=|(?:^|\s)-[iu]\s+|[\w.-]+:[^\s]+@|密码|口令|密钥/i
const brief = (text, max = 200) => {
  if (typeof text !== 'string' || !text.trim()) return ''
  if (sensitiveVerificationText(text, sensitive)) return '已隐藏敏感内容'
  const clean = text.replace(/(?:\d{1,3}\.){3}\d{1,3}|(?:[\da-f]{0,4}:){2,}[\da-f:]+/gi, '•••').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max) + '…' : clean
}
export function verificationArchiveScene(task, transcript) {
  return verificationScene(task, transcript, brief, true)
}

function fileName(path) {
  if (typeof path !== 'string' || /^(?:[\\/]|[a-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)|[\u0000-\u001f]/i.test(path)) return ''
  if (path.split(/[\\/]/).some(part => /^(?:\.env|\.ssh|\.git|id_rsa|id_ed25519)(?:\.|$)|\.(?:pem|p12|key)$|^sk-[\w-]{12}/i.test(part))) return ''
  return path.slice(0, 320)
}

const phases = { preflight: 0, preparing: 1, learning: 1, running: 2, worker: 2, observe: 2, cleanup: 3, post_check: 3 }
const kinds = { exec: '执行命令', 'bg-start': '启动后台任务', 'bg-stop': '停止后台任务',
  'bg-read': '获取后台结果', interactive: '交互操作', http: 'HTTP 请求' }

// Keep arguments only for a small set of read-only device queries.
// For other commands the safe, known program name is enough to locate the receipt.
function receiptCommand(text) {
  if (typeof text !== 'string' || /[\n\r]/.test(text)) return ''
  if (/^(?:lsblk -o [A-Z:,]+|blockdev --getsize64 \/dev\/(?:mapper\/)?[\w.-]+|multipath -ll [\w.-]+|journalctl -u [\w.@-]+|ss(?: -[a-zA-Z]+)+)$/.test(text)) return text
  return knownCommand(text) || ''
}

function operationContext(task) {
  const cleanupIds = new Set([
    ...list(task?.cleanup?.steps).map(s => s.command_id),
    ...(Array.isArray(task?.cleanup?.network_check?.command_ids) ? task.cleanup.network_check.command_ids : []),
    task?.cleanup?.post_check?.command_id,
  ].filter(Boolean))
  const verdicts = task?.mode === 'case' ? list(task?.case_results)
    : list(task?.confirmed_verdicts?.length ? task.confirmed_verdicts : task?.draft_verdicts)
  const hitIds = new Set()
  const businessIds = new Set()
  for (const row of verdicts) {
    const hit = row.hit_command_id || row.hit_trace?.command_id
    if (hit) hitIds.add(hit)
    if (row.business_command_id) businessIds.add(row.business_command_id)
  }
  const collectPointSnippets = field => list(task?.points)
    .map(p => (typeof p?.[field] === 'string' ? p[field].trim() : ''))
    .filter(s => s.length >= 6)
  const planTitles = new Map()
  for (const event of list(task?.work_plan)) {
    if (!event.case_key || !Array.isArray(event.steps)) continue
    for (const spec of event.steps) {
      const step = spec?.step ?? spec?.step_index
      const title = typeof spec?.title === 'string' ? spec.title.trim() : ''
      if (Number.isSafeInteger(step) && step > 0 && title) {
        planTitles.set(event.case_key + '\0' + step, brief(title, 120))
      }
    }
  }
  return {
    mode: task?.mode,
    cleanupIds,
    hitIds,
    businessIds,
    pointEnable: collectPointSnippets('enable'),
    pointDisable: collectPointSnippets('disable'),
    pointObserve: collectPointSnippets('observe'),
    planTitles,
  }
}

function receipt(entry, context) {
  const failed = entry.error || entry.timed_out || entry.blocked || entry.success === false ||
    (Number.isInteger(entry.exit_code) && entry.exit_code !== 0) || entry.status_code >= 400
  const status = entry.blocked ? '已拦截' : entry.timed_out ? '执行超时' :
    Number.isInteger(entry.exit_code) ? '退出码 ' + entry.exit_code : Number.isInteger(entry.status_code) ? 'HTTP ' + entry.status_code : ''
  const command = entry.kind === 'interactive' || entry.kind === 'http' ? '' : receiptCommand(entry.command)
  // Accept only receipt fields. In particular an HTTP path, request body or
  // repository name in the transcript is never a command or a device label.
  const id = entry.command_id
  const command_id = typeof id === 'string' && /^[\w.-]{1,40}$/.test(id) && !sensitive.test(id) ? id : ''
  const classified = classifyOperation({ ...entry, command_id }, context)
  const evidence_tag = entry.blocked ? '安全拦截'
    : command_id && context?.hitIds?.has(command_id) ? '桩命中证据'
    : command_id && context?.businessIds?.has(command_id) ? '业务实测回执' : ''
  return { at: entry.at, target: entry.target, command, command_id, category: classified.category,
    ...(entry.blocked ? { blocked: true } : {}),
    ...(evidence_tag ? { evidence_tag } : {}),
    checks: entry.phase === 'preflight' ? probeSummary(entry.command) : '',
    ...(Number.isFinite(entry.duration_ms) && entry.duration_ms >= 0 ? { duration_ms: entry.duration_ms } : {}),
    state: failed ? 'failed' : entry.success === true || status ? 'done' : 'info',
    message: classified.message || kinds[entry.kind] || '操作回执', status,
    error: failed ? brief(entry.error || entry.stderr) || status || '操作未成功' : '' }
}

// A step can cite multiple receipts. Do not attribute a shared observation to
// the last device that happened to answer, or infer a step from its timestamp.
function receiptSteps(task, planTitles) {
  const byId = new Map()
  const targets = new Map(list(task.targets).map(t => [t.target_key, t]))
  for (const result of list(task.case_results)) {
    const target = targets.get(result.target_key)
    for (const step of list(result.steps)) {
      if (!Number.isSafeInteger(step.step_index) || step.step_index < 1 || !Array.isArray(step.evidence_command_ids)) continue
      const input = target?.steps?.[step.step_index - 1]
      const planTitle = planTitles?.get((result.execution_target_key || result.target_key) + '\0' + step.step_index) ||
        planTitles?.get(result.target_key + '\0' + step.step_index) || ''
      const info = { index: step.step_index, action: brief(typeof input === 'string' ? input : input?.action, 120) || planTitle,
        ...(planTitle ? { plan_title: planTitle } : {}),
        expected: brief(input?.expected, 160), observed: brief(step.observation, 180) }
      for (const id of new Set(step.evidence_command_ids)) byId.set(id, byId.has(id) ? null : info)
    }
  }
  return byId
}

function addReceipts(task, entries, add) {
  const context = operationContext(task)
  const steps = receiptSteps(task, context.planTitles)
  const targets = new Map(list(task.work_targets ?? task.targets).map(t => [t.target_key, t]))
  const actions = list(task.activity)
  // An appliance can report a stopped process even though SSH exited 0.
  // Trust the service's assessment of this exact receipt, never parse stdout here.
  const issues = new Map()
  const block = task.environment_block
  if (block?.command_id) issues.set(block.command_id, brief(block.reason) || '设备环境已阻断')
  for (const step of list(task.cleanup?.steps)) {
    if (step.command_id && step.ok === false) issues.set(step.command_id, brief(step.error) || '恢复操作失败')
  }
  const post = task.cleanup?.post_check
  let postError = post?.process_alive === false ? '未找到目标进程' : post?.pid_changed ? '进程编号已变化' : ''
  const byId = new Map(actions.filter(row => row.command_id).map(row => [row.command_id, row]))
  for (const entry of entries) {
    if (entry.session_id != null && entry.session_id !== task.id) continue
    const stage = phases[entry.phase]
    if (!Number.isInteger(stage) || !(entry.command_id || entry.command || Object.hasOwn(kinds, entry.kind))) continue
    const action = byId.get(entry.command_id)
    const item = { ...receipt(entry, context), ...receiptLocation(task, entry) }
    // A command can fail before the worker writes a verdict. Retain its
    // declared step in replay without claiming a successful observation.
    const step = entry.step
    const input = targets.get(entry.case_key)?.steps?.[step - 1]
    if ((entry.phase === 'worker' || entry.phase === 'observe') && Number.isSafeInteger(step) && step > 0 && input != null) {
      item.case_key = entry.case_key
      item.step = step
      const planTitle = context.planTitles.get(entry.case_key + '\0' + step) || ''
      if (!steps.has(item.command_id)) item.case_step = { index: step,
        action: brief(typeof input === 'string' ? input : input.action, 120) || planTitle,
        ...(planTitle ? { plan_title: planTitle } : {}),
        expected: brief(input.expected, 160), observed: '' }
    }
    if (steps.get(item.command_id)) item.case_step = steps.get(item.command_id)
    const checks = task.cleanup?.network_check?.command_ids
    if (stage === 3 && Array.isArray(checks) && checks.includes(item.command_id)) {
      item.message = '复查组网端口'
      item.category = 'cleanup'
    }
    if (action) {
      byId.delete(entry.command_id)
      item.message = action.message || item.message
      item.error ||= action.error
    }
    if (issues.has(entry.command_id)) {
      item.state = 'failed'
      item.error = issues.get(entry.command_id)
    }
    if (postError && post.command_id && post.command_id === entry.command_id) {
      item.state = 'failed'
      item.error ||= postError
      postError = ''
    }
    add(stage, item)
  }
  return { unmatched: actions.filter(item => !item.command_id || byId.has(item.command_id)), postError, context }
}

// The command tab follows append order, including equal or reversed timestamps.
// Pending operations, result summaries and other synthetic events have no receipt.
export function verificationReceipts(task, transcript) {
  const rows = []
  addReceipts(task, list(transcript), (stage, item) => {
    rows.push({ ...activityRow('live', stage, item), stage, command_id: item.command_id, ...(item.case_step ? { case_step: item.case_step } : {}),
      ...(item.duration_ms != null ? { duration_ms: item.duration_ms } : {}) })
  })
  return rows
}

function live(task, transcript, add) {
  const { unmatched, postError, context } = addReceipts(task, list(transcript).slice(-200), add)
  for (const item of unmatched) {
    const classified = item.category ? { category: item.category } : classifyOperation(item, context)
    add(phases[item.phase], { ...item, category: classified.category, case_step: undefined, ...receiptLocation(task, item) })
  }
  const p = task.progress
  const target = list(task.targets).find(row => row.target_key === p?.target_key)
  const step = target?.steps?.[p?.step_index - 1]
  const action = typeof step === 'string' ? step : step?.action
  if (action && p?.stage === 'running' && task.status === 'running') {
    add(2, { state: 'info', current: true, message: '第 ' + p.step_index + ' 步 · ' + action })
  }
  const stopped = task.cancelling || ['cancelled', 'interrupted'].includes(task.status)
  if (stopped && task.failure_stage) add(phases[task.failure_stage], {
    state: 'stopped', message: task.status === 'interrupted' ? '核验中断' : '核验已停止', at: task.updated_at,
  }, true)
  else if (task.failure_stage && task.error) add(phases[task.failure_stage], {
    state: 'failed', message: '核验异常', error: task.error, at: task.updated_at,
  }, true)
  for (const result of list(task.case_results)) {
    if (result.business_outcome === 'not_met') add(2, {
      state: 'issue', message: '不满足预期', path: result.target_key, error: result.observed_behavior,
    })
  }
  if (postError) add(3, { state: 'failed', category: 'cleanup', message: '恢复检查', error: postError })
  if (task.status === 'confirmed' || task.status === 'completed') {
    add(4, { at: task.confirmed_at || task.updated_at, state: task.mode === 'case' || task.status === 'confirmed' ? 'done' : 'info',
      message: task.mode === 'case' ? '已保存用例结果' : task.status === 'confirmed' ? '已确认归档' : '等待确认归档' })
  }
}

// Only project structured excerpts from the service's checked edit or Git diff.
// Never relay unknown preview fields or embed a file's full contents.
function excerpt(item) {
  const p = item.preview
  if (!p || !['preflight', 'check', 'write'].includes(p.mode) || !Number.isSafeInteger(p.line) || p.line < 1) return
  if (![p.before, p.after].every(side => Array.isArray(side) && side.length <= 3 &&
    side.every(line => typeof line === 'string' && line.length <= 120 && !sensitive.test(line) && !/[\r\n]/.test(line)))) return
  if (!p.before.length && !p.after.length) return
  return { mode: p.mode, line: p.line, before: p.before, after: p.after, truncated: p.truncated === true }
}

// A rollback is a receipt about an earlier delivery. Do not count the old
// build's verification as a result of the inverse, or mask a later re-delivery.
export function currentRollback(task) {
  const undo = task?.latest_rollback
  if (!undo?.build_id) return null
  if (['composing', 'pushing'].includes(undo.status)) return undo
  const push = task.latest_pushed_build
  if (push?.build_id === undo.build_id && undo.status === 'pushed') return null
  return (push?.created_at || '') > (undo.created_at || '') ? null : undo
}

function injection(task, build, add, buildOnly) {
  if (!buildOnly) {
    const steps = { preparing: 0, generating: 1, validating: 1 }
    for (const item of list(task.activity)) add(steps[item.phase], item)
    if (!task.activity?.length) {
      for (const repo of list(task.repositories)) {
        for (const path of (Array.isArray(repo.files) ? repo.files : []).slice(-limit)) {
          add(1, { state: 'done', repo_id: repo.repo_id, path, message: '补丁涉及文件' })
        }
      }
    }
    if (task.failure_phase) add(steps[task.failure_phase], {
      state: 'failed', message: '打桩异常', error: task.failure_reason || task.error, at: task.updated_at,
    }, true)
  }
  if (!build) return
  const start = buildOnly ? 0 : 2
  const steps = { composing: start, pushing: start + 1 }
  for (const item of list(build.activity)) add(steps[item.phase], item)
  if (build.failure_phase) add(steps[build.failure_phase], {
    state: 'failed', message: '出包异常', repo_id: build.failure_repository,
    error: build.failure_reason || build.error, at: build.updated_at,
  }, true)
  if (build.status === 'pushed' && !build.activity?.some?.(item => item?.phase === 'pushing')) {
    add(start + 1, { state: 'done', message: '个人分支已推送', repo_id: build.build_id || build.id, at: build.updated_at })
  }
  const undo = !buildOnly && currentRollback(task)
  if (undo) {
    for (const item of list(undo.activity)) {
      if (item.message !== '撤回本次打桩' || undo.status !== 'pushed') add(4, item)
    }
    if (undo.status === 'pushed') add(4, { state: 'done', message: '本次打桩已撤回', at: undo.updated_at })
    else if (!['composing', 'pushing'].includes(undo.status)) add(4, { state: 'failed',
      message: undo.operation === 'restore' ? '恢复未完成' : '撤回未完成', error: undo.error || '请核对个人分支', at: undo.updated_at }, true)
    return
  }
  if (buildOnly || !build.build_id || build.status !== 'pushed') return
  if (task.point_state?.requires_rebuild && task.point_state.build_id === build.build_id) {
    add(4, { state: 'info', message: '桩点已变更，请按新提交构建并登记产物', at: build.updated_at })
    return
  }
  const current = latestBuildVerifications(task, build.build_id)
  for (const key of task.case_keys || []) {
    const row = current.get(key)
    if (!row) continue
    const infra = row.execution_status === 'infra_error'
    const verified = isVerifiedExecution(row)
    const passed = verified && row.result === 'passed'
    add(4, { at: row.at, path: key, state: infra ? 'failed' : passed ? 'done' : verified ? 'issue' : 'info',
      message: infra ? '执行或清理异常' : passed ? '核验通过' : !verified ? '未完成核验' :
        row.result === 'not_triggered' ? '桩未命中' : '用例未通过' })
  }
}

function activityRow(kind, index, item) {
  const state = ['running', 'failed', 'done', 'stopped', 'issue'].includes(item.state) ? item.state : 'info'
  const timestamp = typeof item.at === 'string' ? Date.parse(item.at) : NaN
  const command = brief(item.command)
  const status = brief(item.status, 30)
  const error = brief(item.error, 360)
  const file = fileName(item.path)
  const source = kind !== 'live' && index !== 4 && file
  const preview = source && index === 1 && kind === 'injection' ? excerpt(item) : null
  return {
    at: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '',
    state, ...(item.current === true ? { current: true } : {}), message: brief(item.message), context: Object.hasOwn(names, item.target) ? names[item.target] : brief(item.repo_id, 100),
    subject: kind === 'live' ? brief(file) || command : file || command, error,
    ...(source && item.phase === 'composing' && state === 'failed' && Number.isSafeInteger(item.conflict_line) &&
      item.conflict_line > 0 ? { conflict_line: item.conflict_line } : {}),
    ...(['composing', 'pushing'].includes(item.phase) && kind !== 'live' ? { phase: item.phase } : {}),
    ...(source ? { file: true } : {}), ...(preview ? { preview } : {}),
    ...(kind === 'live' && index === 0 && item.checks ? { checks: brief(item.checks) } : {}),
    ...(kind === 'live' && ['host', 'array'].includes(item.target) ? { target: item.target } : {}),
    ...(kind === 'live' && categorySet.has(item.category) ? { category: item.category } : {}),
    ...(kind === 'live' && item.blocked === true ? { blocked: true } : {}),
    ...(kind === 'live' && ['安全拦截', '桩命中证据', '业务实测回执'].includes(item.evidence_tag) ? { evidence_tag: item.evidence_tag } : {}),
    ...(kind === 'live' && state === 'running' && /^live-[0-9a-f]{32}$/.test(item.stream_id) ? { stream_id: item.stream_id } : {}),
    ...(kind === 'live' && item.case_key && brief(item.case_key) === item.case_key && Number.isSafeInteger(item.step) && item.step > 0
      ? { case_key: item.case_key, step: item.step } : {}),
    ...(kind === 'live' && item.command_id && /^[\w.-]{1,40}$/.test(item.command_id) && !sensitive.test(item.command_id) ? { command_id: item.command_id } : {}),
    ...(kind === 'live' && Number.isFinite(item.duration_ms) && item.duration_ms >= 0 ? { duration_ms: item.duration_ms } : {}),
    ...(kind === 'live' && state === 'running' && typeof item.last_response_at === 'string' && Number.isFinite(Date.parse(item.last_response_at))
      ? { last_response_at: new Date(item.last_response_at).toISOString() } : {}),
    ...(kind === 'live' && state === 'running' && Number.isFinite(timestamp) ? { started_at: new Date(timestamp).toISOString() } : {}),
    ...(kind === 'live' && ['target', 'control'].includes(item.query_path) ? { query_path: item.query_path } : {}),
    ...(kind === 'live' && /^[A-D]$/.test(item.controller) ? { controller: item.controller } : {}),
    note: [brief(item.command_id, 40), status !== error && status, Number.isFinite(item.duration_ms) && item.duration_ms + ' ms'].filter(Boolean).join(' · '),
  }
}

export function activitySnapshot(kind, task, transcript, build = task.latest_attempt || task.latest_build || task.latest_pushed_build) {
  const standalone = kind === 'build'
  const groups = Array.from({ length: standalone ? 2 : 5 }, () => [])
  const add = (index, item, fallback = false) => {
    const group = groups[index]
    if (!group || !Number.isInteger(index)) return
    if (fallback && group.some(row => row.state === 'failed' || row.state === 'stopped')) return
    group.push({ ...activityRow(kind, index, item), ...(kind === 'live' && item.case_step && item.state !== 'running' ? { case_step: item.case_step } : {}) })
  }
  if (kind === 'live') live(task, transcript, add)
  else injection(task, standalone ? task : build, add, standalone)
  const rank = row => row.state === 'running' ? 2 : row.current ? 1 : 0
  const older = []
  for (const [stage, rows] of groups.entries()) {
    rows.reverse().sort((a, b) => rank(b) - rank(a) || b.at.localeCompare(a.at))
    const extra = rows.splice(limit)
    if (kind === 'live') for (const row of extra) {
      if (row.command_id) older.push({ ...row, stage })
    }
  }
  return { id: task.id, run_id: task.run_id, build_id: build?.build_id, groups,
    ...(kind === 'injection' && task.point_state?.recognition
      ? { point_state: { recognition: { status: task.point_state.recognition.status } } } : {}),
    ...(kind === 'injection' && currentRollback(task) ? { rollback_id: currentRollback(task).build_id } : {}),
    ...(kind === 'live' ? { scene: { ...verificationScene(task, transcript, brief), older } } : {}) }
}
