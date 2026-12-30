import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'

// A stale PID, elapsed time, or a restarted Electron process cannot establish
// that the entire local worker tree has gone away. Query once per host.
let boot
export function acpBootIdentity() {
  boot ??= (async () => {
    let epoch
    if (process.platform === 'linux') {
      epoch = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim()
      if (!/^[a-f0-9-]{36}$/i.test(epoch)) return null
    } else if (process.platform === 'win32' && process.env.SystemRoot) {
      const executable = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const { stdout } = await promisify(execFile)(executable, ['-NonInteractive', '-NoProfile', '-Command',
        '(Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).LastBootUpTime.ToUniversalTime().Ticks'],
      { timeout: 4000, windowsHide: true })
      epoch = stdout.trim()
      if (!/^\d{17,19}$/.test(epoch)) return null
    } else return null
    return { machine: createHash('sha256').update(process.platform + '/' + hostname()).digest('hex'), epoch }
  })().catch(() => null)
  return boot
}

// A PID is used only to prove absence. A reused PID or permission error must
// block recovery, never authorize terminating an unrelated process.
export function processPresence(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return 'unknown'
  try { process.kill(pid, 0); return 'present' }
  catch (error) { return error?.code === 'ESRCH' ? 'absent' : 'unknown' }
}

export function acpBindingsPath(dataRoot, runId) {
  if (!runId || runId === '.' || runId === '..' || /[\\/]/.test(runId)) throw new Error('无效 run_id')
  return path.join(path.resolve(dataRoot), 'runs', runId, 'acp-workers.json')
}

export async function readAcpBindings(dataRoot, runId) {
  try {
    const saved = JSON.parse(await readFile(acpBindingsPath(dataRoot, runId), 'utf8'))
    if (saved.runId !== runId || !saved.workers || typeof saved.workers !== 'object' || Array.isArray(saved.workers)) throw new Error('ACP 会话记录与 Run 不一致')
    return saved
  } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

export function inspectAcpBindings(saved, { currentInstanceId, presence = processPresence, task, currentBoot } = {}) {
  const blocked = reason => ({ can_resume: false, blocked_reason: reason, summary: '已保存结果保留；旧执行尚未确认结束' })
  if (!saved) return blocked('缺少 ACP 执行记录，无法确认旧请求已结束')
  const owner = saved.owner
  if (owner?.active && owner.instance_id !== currentInstanceId && presence(owner.pid) !== 'absent') {
    return blocked('原宿主进程仍存在或无法确认已退出，不能重复派发')
  }
  const workers = Object.values(saved.workers)
  if (owner?.pending_starts?.length) {
    if (!Array.isArray(owner.pending_starts) || owner.start_mode !== 'open-before-prompt-v1') {
      return blocked('旧启动记录无法证明未发送外部请求，需确认原执行已结束')
    }
    if (!task?.task_id || !task.attempt_id || !task.run_id || !task.runtime_instance_id || !task.owner_session_id
        || owner.task_id !== task.task_id || owner.attempt_id !== task.attempt_id || saved.runId !== task.run_id
        || owner.runtime_instance_id !== task.runtime_instance_id || owner.owner_session_id !== task.owner_session_id
        || owner.pid !== task.host_process_id || !owner.instance_id || owner.instance_id === currentInstanceId
        || presence(owner.pid) !== 'absent') {
      return blocked('无法核对启动记录的原任务、执行批次或宿主，保留原执行')
    }
    if (!currentBoot?.machine || currentBoot.machine !== owner.boot?.machine || !currentBoot.epoch
        || !owner.boot?.epoch || currentBoot.epoch === owner.boot.epoch) {
      return blocked('会话创建中断，尚不能确认原进程树已退出。系统重启后可重试，已保存结果保留')
    }
    if (workers.some(binding => binding.inflight || binding.blocked || binding.quiescent !== true
        || binding.requires_process_tree_confirmation || (binding.process_id != null && presence(binding.process_id) !== 'absent'))) {
      return blocked('其他 Agent 的外部请求或工具退出尚未确认，保留原会话')
    }
    return { can_resume: true, blocked_reason: null, summary: '已核对原任务，系统已重启，中断的会话创建未发出请求，可保留结果续跑' }
  }
  if (!owner && !workers.length) return blocked('缺少原宿主与 worker 的执行身份，不能确认旧执行已结束')
  for (const binding of workers) {
    if (binding.requires_process_tree_confirmation === true) return blocked('旧执行进程树停止尚未确认；仅根进程退出不能恢复')
    if (binding.quiescent === true) continue
    if (presence(binding.process_id) !== 'absent') return blocked('原 ACP 请求或工具仍可能运行；进程结束尚未确认')
  }
  return { can_resume: true, blocked_reason: null, summary: '旧执行已静止；保留结果并续接原 worker 会话' }
}
