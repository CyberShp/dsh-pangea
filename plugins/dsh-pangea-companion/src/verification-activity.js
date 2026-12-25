import { checks, knownCommand } from './verification-operations.js'
import { isVerifiedExecution, latestBuildVerifications } from './fault-injection-candidates.js'

// Shared by the narrow on-demand route and the already loaded detail views.
// Never send the raw transcript, stdout, file contents or generation prompts
// to a queue inspector. Keep a bounded window per stage, newest records first.
const limit = 30
const list = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []
const names = { host: '主机', array: '阵列', bg: '后台任务' }
const sensitive = /pass(?:word|phrase|wd)|authorization|credential|token|api[-_]?key|secret|cookie|private.key|bearer|sshpass|--?p(?:\s|=)|\bsk-[\w-]{10,}|[a-z]+:\/\/[^\s/]*@|[?&]\w+=|(?:^|\s)-[iu]\s+|[\w.-]+:[^\s]+@/i
const brief = (text, max = 200) => {
  if (typeof text !== 'string' || !text.trim()) return ''
  if (sensitive.test(text)) return '已隐藏敏感内容'
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max) + '…' : clean
}
function fileName(path) {
  if (typeof path !== 'string' || /^(?:[\\/]|[a-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)|[\u0000-\u001f]/i.test(path)) return ''
  if (path.split(/[\\/]/).some(part => /^(?:\.env|\.ssh|\.git|id_rsa|id_ed25519)(?:\.|$)|\.(?:pem|p12|key)$|^sk-[\w-]{12}/i.test(part))) return ''
  return path.slice(0, 320)
}

const phases = { preflight: 0, preparing: 1, learning: 1, running: 2, worker: 2, cleanup: 3, post_check: 3 }
const kinds = { exec: '执行命令', 'bg-start': '启动后台任务', 'bg-stop': '停止后台任务',
  'bg-read': '获取后台结果', interactive: '交互操作', http: 'HTTP 请求' }

// Keep arguments only for a small set of read-only device queries.
// For other commands the safe, known program name is enough to locate the receipt.
function receiptCommand(text) {
  if (typeof text !== 'string' || /[\n\r]/.test(text)) return ''
  if (/^(?:lsblk -o [A-Z:,]+|blockdev --getsize64 \/dev\/(?:mapper\/)?[\w.-]+|multipath -ll [\w.-]+)$/.test(text)) return text
  return knownCommand(text) || ''
}

function receipt(entry) {
  const failed = entry.error || entry.timed_out || entry.blocked || entry.success === false ||
    (Number.isInteger(entry.exit_code) && entry.exit_code !== 0) || entry.status_code >= 400
  const status = entry.blocked ? '已拦截' : entry.timed_out ? '执行超时' :
    Number.isInteger(entry.exit_code) ? '退出码 ' + entry.exit_code : Number.isInteger(entry.status_code) ? 'HTTP ' + entry.status_code : ''
  const command = entry.kind === 'interactive' || entry.kind === 'http' ? '' : receiptCommand(entry.command)
  return { ...entry, command,
    state: failed ? 'failed' : entry.success === true || status ? 'done' : 'info',
    message: (entry.kind === 'exec' && checks.get(knownCommand(command))) || kinds[entry.kind] || '操作回执', status,
    error: failed ? brief(entry.error || entry.stderr) || status || '操作未成功' : '' }
}

function live(task, transcript, add) {
  const actions = list(task.activity)
  const byId = new Map(actions.filter(row => row.command_id).map(row => [row.command_id, row]))
  for (const entry of list(transcript).slice(-200)) {
    if (entry.session_id && entry.session_id !== task.id) continue
    const action = byId.get(entry.command_id)
    const item = receipt(entry)
    if (action) {
      byId.delete(entry.command_id)
      item.message = action.message || item.message
      item.error ||= action.error
    }
    add(phases[entry.phase], item)
  }
  for (const item of actions) {
    if (!item.command_id || byId.has(item.command_id)) add(phases[item.phase], item)
  }
  const p = task.progress
  const target = list(task.targets).find(row => row.target_key === p?.target_key)
  const step = target?.steps?.[p?.step_index - 1]
  const action = typeof step === 'string' ? step : step?.action
  if (action && p?.stage === 'running' && task.status === 'running') {
    add(2, { state: 'info', current: true, message: '第 ' + p.step_index + ' 步 · ' + action })
  }
  if (task.failure_stage && task.error) add(phases[task.failure_stage], {
    state: 'failed', message: '核验异常', error: task.error, at: task.updated_at,
  }, true)
  for (const result of list(task.case_results)) {
    if (result.business_outcome === 'not_met') add(2, {
      state: 'issue', message: '不满足预期', path: result.target_key, error: result.observed_behavior,
    })
  }
  if (task.cleanup?.post_check?.process_alive === false || task.cleanup?.post_check?.pid_changed) {
    add(3, { state: 'failed', message: '恢复检查', error: task.cleanup.post_check.process_alive === false ? '未找到目标进程' : '进程编号已变化' })
  }
  if (task.status === 'confirmed' || task.status === 'completed') {
    add(4, { at: task.confirmed_at || task.updated_at, state: task.mode === 'case' || task.status === 'confirmed' ? 'done' : 'info',
      message: task.mode === 'case' ? '已保存用例结果' : task.status === 'confirmed' ? '已确认归档' : '等待确认归档' })
  }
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
  if (buildOnly || !build.build_id || build.status !== 'pushed') return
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

export function activitySnapshot(kind, task, transcript, build = task.latest_attempt || task.latest_build || task.latest_pushed_build) {
  const standalone = kind === 'build'
  const groups = Array.from({ length: standalone ? 2 : 5 }, () => [])
  const add = (index, item, fallback = false) => {
    const group = groups[index]
    if (!group || !Number.isInteger(index)) return
    if (fallback && group.some(row => row.state === 'failed' || row.state === 'stopped')) return
    const state = ['running', 'failed', 'done', 'stopped', 'issue'].includes(item.state) ? item.state : 'info'
    const timestamp = typeof item.at === 'string' ? Date.parse(item.at) : NaN
    const command = brief(item.command)
    const status = brief(item.status, 30)
    const error = brief(item.error, 360)
    group.push({
      at: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '',
      state, ...(item.current === true ? { current: true } : {}), message: brief(item.message), context: Object.hasOwn(names, item.target) ? names[item.target] : brief(item.repo_id, 100),
      subject: fileName(item.path) || command, error,
      note: [brief(item.command_id, 40), status !== error && status, Number.isFinite(item.duration_ms) && item.duration_ms + ' ms'].filter(Boolean).join(' · '),
    })
  }
  if (kind === 'live') live(task, transcript, add)
  else injection(task, standalone ? task : build, add, standalone)
  const rank = row => row.state === 'running' ? 2 : row.current ? 1 : 0
  for (const rows of groups) {
    rows.reverse().sort((a, b) => rank(b) - rank(a) || b.at.localeCompare(a.at))
    rows.splice(limit)
  }
  return { id: task.id, run_id: task.run_id, build_id: build?.build_id, groups }
}
