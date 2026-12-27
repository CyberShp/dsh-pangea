import { spawn as spawnProcess } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { childEnvironment, resolveExecutable, resolveLaunch } from './launch.js'
import { createWindowsRecoveryFence } from './windows-recovery-fence.js'

const failure = reason => ({ confirmed: false, processTreeStopped: false, reason })

// A bounded, byte-addressed diagnostic tail. Readers do not consume the stream.
function collectTail(stream, maxBytes) {
  let total = 0, tail = Buffer.alloc(0)
  stream.on('data', chunk => {
    total += chunk.length
    const keep = Math.min(maxBytes, chunk.length)
    const prior = Math.min(maxBytes - keep, tail.length)
    tail = Buffer.concat([tail.subarray(tail.length - prior), chunk.subarray(chunk.length - keep)])
  })
  return {
    readFrom(offset = 0) {
      const start = total - tail.length
      return { text: tail.toString('utf8', Math.max(0, offset - start)), nextOffset: total, lossy: offset < start }
    },
  }
}

// A zombie can keep kill(-pgid, 0) positive on Linux without being able to
// execute or receive signals. Any incomplete inspection fails closed.
function onlyZombies(pgid) {
  let observed = false
  try {
    for (const pid of readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue
      let record
      try { record = readFileSync('/proc/' + pid + '/stat', 'utf8') }
      catch (error) { if (error.code === 'ENOENT') continue; return false }
      const end = record.lastIndexOf(')')
      if (end < 0) return false
      const [state, , group] = record.slice(end + 2).split(' ')
      if (Number(group) !== pgid) continue
      if (!['Z', 'X'].includes(state)) return false
      observed = true
    }
  } catch { return false }
  return observed
}

function windowsJob(pid) {
  try { return createWindowsRecoveryFence(pid) }
  catch (error) {
    const reason = 'Windows Job unavailable: ' + error.message
    return { supported: false, reason, quiesceForRecovery: async () => failure(reason) }
  }
}

// ACP only needs protocol pipes and a bounded stderr tail. This private
// backend never installs itself as the Host's general-purpose subprocess API.
function spawnWorker(spec, release) {
  spec.signal?.throwIfAborted()
  const env = childEnvironment(spec.env)
  const { program, args, windowsVerbatimArguments } = resolveLaunch(spec, env)
  const { stdin = 'pipe', stdout = 'pipe', stderr = { maxBytes: 8192 } } = spec.stdio ?? {}
  const capture = mode => typeof mode === 'object' && mode !== null && Number.isSafeInteger(mode.maxBytes) && mode.maxBytes >= 0
  if (!['pipe', 'ignore'].includes(stdin) || (stdout !== 'pipe' && !capture(stdout)) ||
      (!capture(stderr) && !['pipe', 'ignore'].includes(stderr))) {
    throw new Error('Unsupported ACP stdio configuration')
  }
  const grace = spec.graceMs ?? 3000
  if (!Number.isSafeInteger(grace) || grace < 0 || grace > 2147483647) throw new Error('Invalid process grace period')
  const windows = process.platform === 'win32'
  const child = spawnProcess(program, args, {
    env, cwd: spec.cwd, shell: false, detached: !windows, windowsHide: true,
    windowsVerbatimArguments, stdio: [stdin, 'pipe', capture(stderr) ? 'pipe' : stderr],
  })
  const pid = child.pid ?? -1
  // Establish ownership before the protocol can send initialize. A discovery
  // child is also cleaned up by Job, without exposing a recovery capability.
  const job = windows && pid > 0 ? windowsJob(pid) : undefined
  const collected = {}
  if (capture(stdout)) collected.stdout = collectTail(child.stdout, stdout.maxBytes)
  if (capture(stderr)) collected.stderr = collectTail(child.stderr, stderr.maxBytes)
  const done = Promise.withResolvers()
  const joined = Promise.withResolvers()
  // Process-group exit can precede the drain of inherited stdio. A successful
  // join includes both, so diagnostics cannot publish a late child exit event.
  const completion = Promise.all([joined.promise, done.promise.catch(() => {})]).then(() => {
    release(handle)
    return true
  })
  let rootExited = false, settled = false, finished = false, stopping = false
  let escalation, observer, drain

  // Once absence has been observed, no future stop may signal a reused PID.
  function isGone() {
    if (finished) return true
    if (!rootExited) return false
    if (pid <= 0) return true
    if (windows) {
      // An unsupported Job has only an exact root handle for normal cleanup.
      // Its quiesceForRecovery() always reports a failed proof.
      if (!job.supported) return true
      try { return job.isEmpty() } catch { return false }
    }
    try {
      process.kill(-pid, 0)
      return process.platform === 'linux' && onlyZombies(pid)
    } catch (error) { return error.code === 'ESRCH' }
  }

  function observe() {
    if (finished || !isGone()) return
    finished = true
    clearInterval(observer)
    clearTimeout(escalation)
    spec.signal?.removeEventListener('abort', terminate)
    joined.resolve(true)
  }

  function signalTree(signal) {
    observe()
    if (finished || pid <= 0) return
    if (windows) {
      if (job.supported) {
        try { job.terminate(); return } catch { /* Still close the owned root. */ }
      }
      if (!rootExited) child.kill('SIGKILL')
    } else {
      try { process.kill(-pid, signal) }
      catch {
        // Only the original ChildProcess handle remains safe as a fallback.
        if (!rootExited) child.kill(signal)
      }
    }
  }

  function terminate() {
    if (stopping || finished) return
    stopping = true
    signalTree('SIGTERM')
    if (!finished) escalation = setTimeout(() => signalTree('SIGKILL'), grace)
  }

  async function waitForExit(signal) {
    observe()
    if (finished && settled) return completion
    if (signal?.aborted) return false
    // An explicit bounded wait may expire normally. A final join must throw
    // on uncertainty since callers may otherwise mistake it for a stop proof.
    let timeout
    const interrupted = Promise.withResolvers()
    const cancel = () => interrupted.resolve(false)
    if (signal) signal.addEventListener('abort', cancel, { once: true })
    else timeout = setTimeout(() => interrupted.reject(new Error('ACP process tree stop could not be confirmed')), Math.min(2147483647, grace + 10000))
    try { return await Promise.race([completion, interrupted.promise]) }
    finally {
      if (timeout) clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
    }
  }

  async function quiesceForRecovery() {
    if (pid <= 0 || !spec.recoveryFence) return failure('No recovery capability for this launch')
    if (windows) return job.quiesceForRecovery()
    try {
      terminate()
      await waitForExit()
      return { confirmed: true, processTreeStopped: true, method: 'process-group' }
    } catch (error) { return failure(error.message) }
  }

  const handle = {
    pid, stdin: child.stdin ?? undefined, stdout: collected.stdout ? undefined : child.stdout,
    stderr: collected.stderr ? undefined : child.stderr,
    collected, done: done.promise, terminate, waitForExit, quiesceForRecovery,
    terminateForHostExit: () => signalTree('SIGKILL'),
    recoveryFenceStatus: Object.freeze({
      supported: Boolean(spec.recoveryFence && pid > 0 && (!windows || job.supported)),
      rootPid: pid, method: windows ? 'windows-job' : 'process-group',
      reason: pid <= 0 ? 'Process did not start' : !spec.recoveryFence ? 'Recovery was not requested' : job?.reason ?? null,
    }),
  }

  function rootExit() {
    if (rootExited) return
    rootExited = true
    observe()
    if (!finished) {
      observer = setInterval(observe, 20)
      observer.unref()
    }
  }
  function settle(exitCode, signal) {
    if (settled) return
    settled = true
    rootExit()
    clearTimeout(drain)
    if (collected.stdout) child.stdout.destroy()
    if (collected.stderr) child.stderr.destroy()
    done.resolve({ exitCode, signal })
  }
  child.once('exit', (code, signal) => {
    rootExit()
    // A descendant can inherit diagnostic pipes. Bound the wait for close.
    drain = setTimeout(() => settle(code, signal), grace)
  })
  child.once('close', settle)
  child.on('error', error => {
    if (pid <= 0 && !settled) {
      settled = true
      rootExit()
      done.reject(error)
    }
  })
  spec.signal?.addEventListener('abort', terminate, { once: true })
  return handle
}

export function createAcpProcessBackend() {
  const live = new Set()
  const onExit = () => {
    for (const worker of live) {
      try { worker.terminateForHostExit() } catch { /* Continue cleaning other workers. */ }
    }
  }
  let disposal
  return {
    resolveExecutable,
    spawn(spec) {
      if (disposal) throw new Error('ACP process backend is closed')
      const handle = spawnWorker(spec, worker => {
        live.delete(worker)
        if (!live.size) process.off('exit', onExit)
      })
      if (!live.size) process.on('exit', onExit)
      live.add(handle)
      return handle
    },
    dispose() {
      disposal ??= Promise.allSettled([...live].map(async worker => {
        worker.terminate()
        await worker.waitForExit()
        await worker.done.catch(() => {})
      })).then(results => {
        const errors = results.filter(entry => entry.status === 'rejected').map(entry => entry.reason)
        if (errors.length) throw new AggregateError(errors, 'ACP process teardown incomplete')
      })
      return disposal
    },
  }
}

// Host tooling can exercise the installed batch encoder and inspect a Job with
// a controlled native binding without parsing compiled dependency text.
export { windowsBatchArguments } from './launch.js'
export { createWindowsRecoveryFence }
