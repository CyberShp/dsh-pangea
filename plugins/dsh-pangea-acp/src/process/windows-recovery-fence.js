// PANGEA Windows Job containment, migrated from desktop patch 21.
// Only the native x64 Windows path needs the optional native binding.
import { createRequire } from 'node:module'

// Recovery-only containment, established synchronously before the ACP handshake.
// The protocol must not execute business tools before initialize/session/prompt.
// Ordinary process teardown does not use this proof or change its semantics.
export function createWindowsRecoveryFence(rootPid, native = nativeWindowsFence(), policy = {}) {
  const intervalMs = policy.intervalMs ?? 20
  const timeoutMs = policy.timeoutMs ?? 10000
  let job, root, reason, released = false, stopped = false, recovery, releaseTimer
  let stage = 'validate_root', inspectedPid = rootPid
  const members = new Map()
  const close = () => {
    if (released) return
    released = true
    clearInterval(releaseTimer)
    for (const member of members.values()) native.close(member.handle)
    if (job) native.close(job)
  }
  const failed = message => ({ confirmed: false, processTreeStopped: false, reason: message })
  const proof = () => ({ confirmed: true, processTreeStopped: true, method: 'windows-job' })
  const empty = () => {
    if (stopped) return true
    // Release exited process references before querying Job accounting.
    // Retaining these handles can itself delay the accounting decrement.
    for (const [pid, member] of members) {
      if (!native.isActive(member.handle)) {
        native.close(member.handle)
        members.delete(pid)
      }
    }
    if (native.activeProcesses(job) !== 0 || members.size !== 0) return false
    stopped = true
    return true
  }
  try {
    if (!Number.isInteger(rootPid) || rootPid <= 0) throw new Error('invalid root process')
    stage = 'create_job'
    job = native.createJob()
    stage = 'open_root'
    root = native.open(rootPid)
    if (!root) throw new Error('root identity unavailable')
    members.set(rootPid, root)
    if (!native.isActive(root.handle)) throw new Error('root already exited')
    stage = 'assign_root'
    native.assign(job, root.handle)
    let previous, stable = false
    for (let pass = 0; pass < 4; pass++) {
      if (!native.isActive(root.handle)) throw new Error('root exited before containment was established')
      stage = 'snapshot'; inspectedPid = rootPid
      const table = native.snapshot()
      if (!Array.isArray(table) || !table.some(entry => entry.pid === rootPid)) throw new Error('root missing from process snapshot')
      const children = new Map()
      for (const entry of table) {
        const list = children.get(entry.parentPid) ?? []
        list.push(entry.pid); children.set(entry.parentPid, list)
      }
      const observed = new Set(), identities = []
      const visit = (pid, parent) => {
        if (observed.has(pid)) throw new Error('ambiguous process ancestry')
        observed.add(pid)
        let member = members.get(pid)
        stage = 'open_member'; inspectedPid = pid
        const current = native.open(pid)
        if (!current) throw new Error('process identity is unreadable')
        if (member) {
          native.close(current.handle)
          if (member.started !== current.started) throw new Error('process identity changed during containment')
        } else {
          member = current
          members.set(pid, member)
        }
        if (parent && BigInt(member.started) < BigInt(parent.started)) throw new Error('stale parent process identity')
        stage = 'assign_member'
        if (native.isActive(member.handle)) native.assign(job, member.handle)
        identities.push(`${pid}:${member.started}`)
        for (const childPid of children.get(pid) ?? []) visit(childPid, member)
      }
      visit(rootPid)
      const signature = identities.sort().join(',')
      if (signature === previous) { stable = true; break }
      previous = signature
    }
    if (!stable || !native.isActive(root.handle)) throw new Error('startup process ancestry did not stabilize')
    stage = 'query_job'; inspectedPid = rootPid
    // Confirm query rights now; query failures must not later be mistaken for zero.
    native.activeProcesses(job)
  } catch (error) {
    reason = `root PID ${rootPid}, PID ${inspectedPid}, stage ${stage}: ${String(error?.message ?? error)}`
    close()
  }
  return {
    supported: !reason,
    reason,
    // Ordinary cleanup and synchronous Host exit use the same owned Job.
    // Neither signalling it nor observing only the root can produce proof.
    terminate() {
      if (!reason && !stopped && !released) native.terminate(job)
    },
    isEmpty() {
      if (reason) return false
      if (!empty()) return false
      close()
      return true
    },
    quiesceForRecovery() {
      if (reason) return Promise.resolve(failed(reason))
      if (stopped) return Promise.resolve(proof())
      if (recovery) return recovery
      recovery = (async () => {
        try {
          native.terminate(job)
          const deadline = Date.now() + timeoutMs
          while (!empty()) {
            if (Date.now() >= deadline) return failed('Windows job did not become quiescent before the deadline')
            await new Promise(resolve => setTimeout(resolve, intervalMs))
          }
          close()
          return proof()
        } catch (error) { return failed(String(error?.message ?? error)) }
      })().finally(() => {
        // A failed observation must not prevent an explicit stop from checking
        // the same owned Job again. Concurrent calls still share one attempt.
        if (!stopped) recovery = undefined
      })
      return recovery
    },
    releaseWhenEmpty() {
      if (reason || released || releaseTimer) return
      const inspect = () => {
        try { if (empty()) close() } catch { /* Unknown is never an empty job. Keep the proof handle. */ }
      }
      inspect()
      if (!released) { releaseTimer = setInterval(inspect, intervalMs); releaseTimer.unref?.() }
    },
  }
}

let bindings
function nativeWindowsFence() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows recovery containment requires Windows x64')
  if (!bindings) {
    const koffi = createRequire(import.meta.url)('koffi')
    const kernel = koffi.load('kernel32.dll')
    const bind = (name, result, args) => kernel.func('__stdcall', name, result, args)
    bindings = {
      create: bind('CreateJobObjectW', 'void *', ['void *', 'void *']),
      assign: bind('AssignProcessToJobObject', 'int', ['void *', 'void *']),
      inJob: bind('IsProcessInJob', 'int', ['void *', 'void *', 'void *']),
      query: bind('QueryInformationJobObject', 'int', ['void *', 'int', 'void *', 'uint32', 'void *']),
      terminate: bind('TerminateJobObject', 'int', ['void *', 'uint32']),
      open: bind('OpenProcess', 'void *', ['uint32', 'int', 'uint32']),
      times: bind('GetProcessTimes', 'int', ['void *', 'void *', 'void *', 'void *', 'void *']),
      wait: bind('WaitForSingleObject', 'uint32', ['void *', 'uint32']),
      snapshot: bind('CreateToolhelp32Snapshot', 'void *', ['uint32', 'uint32']),
      first: bind('Process32FirstW', 'int', ['void *', 'void *']),
      next: bind('Process32NextW', 'int', ['void *', 'void *']),
      error: bind('GetLastError', 'uint32', []),
      close: bind('CloseHandle', 'int', ['void *']),
    }
  }
  const api = bindings
  const valid = handle => handle != null && handle !== 0n && handle !== -1n && handle !== 18446744073709551615n
  const checked = (ok, operation) => { if (!ok) throw new Error(`${operation} failed (${api.error()})`) }
  const close = handle => { if (valid(handle)) api.close(handle) }
  return {
    createJob() {
      const job = api.create(null, null)
      if (!valid(job)) throw new Error(`CreateJobObjectW failed (${api.error()})`)
      // A private unnamed Job: no BREAKAWAY flags and no KILL_ON_JOB_CLOSE.
      return job
    },
    open(pid) {
      const handle = api.open(0x101101, 0, pid) // synchronize, query, set-quota, terminate
      if (!valid(handle)) {
        const code = api.error()
        // ERROR_INVALID_PARAMETER for a validated positive PID means the PID
        // no longer exists. It is not proof that all descendants were fenced.
        const kind = code === 87 ? 'process absent' : code === 5 ? 'access denied' : 'identity unavailable'
        throw new Error(`OpenProcess PID ${pid}: ${kind} (Windows error ${code})`)
      }
      try {
        const creation = Buffer.alloc(8)
        checked(api.times(handle, creation, Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8)), 'GetProcessTimes')
        return { handle, started: creation.readBigUInt64LE().toString() }
      } catch (error) { close(handle); throw error }
    },
    isActive(handle) {
      const state = api.wait(handle, 0)
      if (state === 0) return false
      if (state === 258) return true
      throw new Error(`WaitForSingleObject failed (${state})`)
    },
    assign(job, processHandle) {
      const present = Buffer.alloc(4)
      checked(api.inJob(processHandle, job, present), 'IsProcessInJob')
      if (present.readUInt32LE() === 0) checked(api.assign(job, processHandle), 'AssignProcessToJobObject')
    },
    activeProcesses(job) {
      // Microsoft JOBOBJECT_BASIC_ACCOUNTING_INFORMATION: four LARGE_INTEGERs
      // (32 bytes), TotalPageFaultCount DWORD, TotalProcesses DWORD, then
      // ActiveProcesses DWORD at offset 40; total structure size is 48.
      const accounting = Buffer.alloc(48)
      checked(api.query(job, 1, accounting, accounting.length, null), 'QueryInformationJobObject')
      return accounting.readUInt32LE(40)
    },
    terminate(job) { checked(api.terminate(job, 1223), 'TerminateJobObject') },
    snapshot() {
      const handle = api.snapshot(2, 0)
      if (!valid(handle)) throw new Error(`CreateToolhelp32Snapshot failed (${api.error()})`)
      try {
        // Windows x64 PROCESSENTRY32W: ULONG_PTR introduces alignment at 16;
        // th32ProcessID is at 8, th32ParentProcessID at 32, WCHAR[260] at 44.
        const entry = Buffer.alloc(568); entry.writeUInt32LE(entry.length)
        const rows = []
        let ok = api.first(handle, entry)
        while (ok) {
          rows.push({ pid: entry.readUInt32LE(8), parentPid: entry.readUInt32LE(32) })
          ok = api.next(handle, entry)
        }
        if (api.error() !== 18) throw new Error('Process enumeration ended without ERROR_NO_MORE_FILES')
        return rows
      } finally { close(handle) }
    },
    close,
  }
}
