// Migrated from Desktop's Windows Job tests. These cases simulate native calls.
import assert from 'node:assert/strict'
import { it } from 'node:test'
import { createWindowsRecoveryFence } from '../src/process/windows-recovery-fence.js'

function fixture() {
  const state = { live: new Map([[10, true], [11, true]]), identity: new Map([[10, '100'], [11, '110']]),
    assigned: new Set(), closed: [], terminated: 0, queryError: false, retainAfterKill: false, snapshotError: false }
  const job = { job: true }
  const native = {
    createJob: () => job,
    open: pid => ({ handle: { pid, token: Symbol() }, started: state.identity.get(pid) }),
    isActive: handle => state.live.get(handle.pid) === true,
    snapshot: () => {
      if (state.snapshotError) throw new Error('snapshot access denied')
      return [{ pid: 10, parentPid: 1 }, { pid: 11, parentPid: 10 }]
    },
    assign: (_, handle) => state.assigned.add(handle.pid),
    activeProcesses: () => {
      if (state.queryError) throw new Error('job query access denied')
      return [...state.assigned].filter(pid => state.live.get(pid)).length
    },
    terminate: () => { state.terminated++; if (!state.retainAfterKill) for (const pid of state.assigned) state.live.set(pid, false) },
    close: handle => state.closed.push(handle),
  }
  return { state, native, job }
}

it('attaches root and existing startup descendants before returning a recovery capability', async () => {
  const { state, native } = fixture()
  const fence = createWindowsRecoveryFence(10, native)
  assert.equal(fence.supported, true)
  assert.deepEqual([...state.assigned], [10, 11])
  assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: true, processTreeStopped: true, method: 'windows-job' })
  assert.equal(state.terminated, 1)
  assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: true })
  assert.equal(state.terminated, 1)
})

it('keeps the job after the root exits and terminates a surviving descendant by job membership', async () => {
  const { state, native, job } = fixture()
  const fence = createWindowsRecoveryFence(10, native)
  state.live.set(10, false)
  fence.releaseWhenEmpty()
  assert.ok(!state.closed.includes(job))
  assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: true, processTreeStopped: true })
  assert.equal(state.live.get(11), false)
  assert.ok(state.closed.includes(job))
})

for (const failure of ['snapshot', 'unreadable', 'reused-pid', 'old-parent', 'assignment', 'root-exited', 'unstable']) {
  it(`fails closed at startup without terminating the normal agent (${failure})`, async () => {
    const { state, native, job } = fixture()
    if (failure === 'snapshot') state.snapshotError = true
    if (failure === 'unreadable') native.open = () => { throw new Error('cannot read process identity') }
    if (failure === 'assignment') native.assign = () => { throw new Error('job assignment denied') }
    if (failure === 'root-exited') state.live.set(10, false)
    if (failure === 'old-parent') state.identity.set(11, '1')
    if (failure === 'reused-pid') {
      let rootReads = 0; const open = native.open
      native.open = pid => { const value = open(pid); if (pid === 10 && ++rootReads > 1) value.started = '999'; return value }
    }
    if (failure === 'unstable') {
      let count = 11
      native.snapshot = () => {
        state.identity.set(++count, String(count * 10)); state.live.set(count, true)
        return [{ pid: 10, parentPid: 1 }, ...[...state.identity.keys()].filter(pid => pid !== 10).map(pid => ({ pid, parentPid: 10 }))]
      }
    }
    const fence = createWindowsRecoveryFence(10, native)
    assert.equal(fence.supported, false)
    assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: false, processTreeStopped: false })
    assert.equal(state.terminated, 0)
    assert.ok(state.closed.includes(job))
  })
}

for (const failure of ['query', 'wait', 'terminate', 'timeout']) {
  it(`does not convert an unknown or incomplete stop into a recovery proof (${failure})`, async () => {
    const { state, native } = fixture()
    const fence = createWindowsRecoveryFence(10, native, { timeoutMs: 5, intervalMs: 1 })
    if (failure === 'query') state.queryError = true
    if (failure === 'wait') native.isActive = () => { throw new Error('process wait failed') }
    if (failure === 'terminate') native.terminate = () => { throw new Error('job termination failed') }
    if (failure === 'timeout') state.retainAfterKill = true
    assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: false, processTreeStopped: false })
  })
}

it('rechecks the same owned Job after a failed observation without duplicating an in-flight attempt', async () => {
  const { state, native } = fixture()
  const fence = createWindowsRecoveryFence(10, native)
  state.queryError = true
  const first = fence.quiesceForRecovery()
  assert.equal(fence.quiesceForRecovery(), first)
  assert.partialDeepStrictEqual(await first, { confirmed: false })
  state.queryError = false
  assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: true, processTreeStopped: true })
  assert.equal(state.terminated, 2)
})

it('releases exited process references before requiring zero Job accounting', async () => {
  const { state, native } = fixture()
  const openHandles = new Set()
  const open = native.open, close = native.close
  native.open = pid => { const value = open(pid); openHandles.add(value.handle); return value }
  native.close = handle => { openHandles.delete(handle); close(handle) }
  native.activeProcesses = () => [...state.assigned].filter(pid => state.live.get(pid)
    || [...openHandles].some(handle => handle.pid === pid)).length
  const fence = createWindowsRecoveryFence(10, native, { timeoutMs: 20, intervalMs: 1 })
  assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: true, processTreeStopped: true })
  assert.equal(openHandles.size, 0)
})

it('reports the exact failing startup PID and stage without claiming a vanished snapshot member is contained', async () => {
  const { state, native } = fixture()
  const open = native.open
  native.open = pid => {
    if (pid === 11) throw new Error('OpenProcess PID 11: process absent (Windows error 87)')
    return open(pid)
  }
  const fence = createWindowsRecoveryFence(10, native)
  assert.equal(fence.supported, false)
  assert.ok(fence.reason.includes('root PID 10, PID 11, stage open_member'))
  assert.ok(fence.reason.includes('process absent'))
  assert.partialDeepStrictEqual(await fence.quiesceForRecovery(), { confirmed: false, processTreeStopped: false })
  assert.equal(state.terminated, 0)
})

it('checks Job membership even if the root is gone and only newly spawned descendants remain', async () => {
  const { native, state, job } = fixture()
  const fence = createWindowsRecoveryFence(10, native)
  state.live.set(10, false)
  state.live.set(11, false)
  state.assigned.add(12)
  state.live.set(12, true)
  assert.equal(fence.isEmpty(), false)
  fence.terminate()
  assert.equal(state.live.get(12), false)
  assert.equal(fence.isEmpty(), true)
  assert.equal(state.closed.filter(item => item === job).length, 1)
  assert.equal((await fence.quiesceForRecovery()).confirmed, true)
  assert.equal(state.terminated, 1)
})
