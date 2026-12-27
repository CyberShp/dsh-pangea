import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForAcpTurn, AcpStalled, continuationNotIdleError, hasUnconfirmedAcpTools } from '../src/acp-progress.js'
const policy = { readyWarnMs: 10, readyIdleMs: 30, warnMs: 10, idleMs: 30, cancelMs: 15, pollMs: 2 }
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
const signal = () => new AbortController().signal

test('unclosed tool lifecycle blocks idle admission even when activeToolCount is zero', () => {
  assert.equal(hasUnconfirmedAcpTools({ activeToolCount: 0, toolLifecycle: { unclosed_count: 1 } }), true)
  assert.equal(hasUnconfirmedAcpTools({ activeToolCount: 0, toolLifecycle: { unclosed_count: 0 } }), false)
  assert.equal(hasUnconfirmedAcpTools({ activeToolCount: 2 }), true)
  assert.equal(hasUnconfirmedAcpTools({ lastToolStatus: 'pending' }), true)
  assert.equal(hasUnconfirmedAcpTools({ activeToolCount: 0, lastToolStatus: 'pending' }), false)
})

test('continuationNotIdleError recognizes Desktop admission rejections', () => {
  assert.equal(continuationNotIdleError({ code: 'ACP_CONTINUATION_NOT_IDLE' }), true)
  assert.equal(continuationNotIdleError(new Error('ACP turn is not idle for continuation; 1 tool(s) still lack a terminal status')), true)
  assert.equal(continuationNotIdleError(new Error('network reset')), false)
})

test('readiness text without a protocol return cannot release the request', async () => {
  const turn = deferred(), events = []
  const worker = { readDiagnostics: () => ({ messageChunks: 1 }), cancelTurn: () => new Promise(() => {}) }
  await assert.rejects(waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), ready: true, policy, emit: async e => events.push(e) }), e => e instanceof AcpStalled && !e.confirmed)
  assert.ok(events.some(e => e.stage === 'source_first_waiting'))
  assert.ok(!events.some(e => e.stage === 'source_first_cancel_confirmed'))
})
for (const activeToolCount of [0, 1]) test(`cancel response with ${activeToolCount} active tools`, async () => {
  const turn = deferred()
  const worker = { readDiagnostics: () => ({ activeToolCount }), cancelTurn: async () => {
    const outcome = { stopReason: 'aborted', protocolStopReason: 'cancelled' }; turn.resolve(outcome); return { confirmed: true, outcome }
  } }
  await assert.rejects(waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy }), e => e.confirmed === !activeToolCount)
})
test('late successful result wins over recovery', async () => {
  const turn = deferred(), outcome = { stopReason: 'completed', protocolStopReason: 'end_turn' }
  const worker = { cancelTurn: async () => { turn.resolve(outcome); return { confirmed: true, outcome } } }
  assert.equal(await waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy }), outcome)
})
test('activity including compaction refreshes idle time even when the first poll is delayed', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  let now = 0, activity = 0, cancels = 0
  t.mock.method(performance, 'now', () => now)
  const turn = deferred()
  const worker = { readDiagnostics: () => ({ lastActivityAt: activity }), cancelTurn: () => { cancels++ } }
  const result = waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy })
  // An event arrives before a delayed first poll. It must refresh the baseline.
  for (let i = 0; i < 5; i++) {
    activity++; now += 40; t.mock.timers.tick(2)
    await Promise.resolve()
  }
  turn.resolve({ stopReason: 'completed' })
  assert.equal((await result).stopReason, 'completed')
  assert.equal(cancels, 0)
})
test('user stop interrupts cancellation wait', async () => {
  const controller = new AbortController()
  const worker = { cancelTurn: async () => { controller.abort(new Error('user stop')); return new Promise(() => {}) } }
  await assert.rejects(waitForAcpTurn({ worker, turn: new Promise(() => {}), signal: controller.signal, policy }), /user stop/)
})

test('unaccepted or invalid tool evidence blocks continuation even with zero active tools', () => {
 for(const key of ['unaccepted_tool_events','validation_error_count','observer_error_count']) assert.equal(hasUnconfirmedAcpTools({activeToolCount:0,toolLifecycle:{unclosed_count:0,[key]:1}}),true)
})

const endTurn = { stopReason: 'completed', protocolStopReason: 'end_turn' }

test('a response while recording idle cancellation prevents the cancel notification', async () => {
  const turn = deferred()
  let cancels = 0
  const worker = { cancelTurn: async () => { cancels++; return { confirmed: false } } }
  const result = await waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy, emit: async event => {
    if (event.stage === 'source_first_cancel_requested') turn.resolve(endTurn)
  } })
  assert.equal(result, endTurn)
  assert.equal(cancels, 0)
})

test('new progress during timeout logging re-arms the idle watch', async () => {
  let activity = 0, attempts = 0, cancels = 0
  const turn = deferred()
  const worker = {
    readDiagnostics: () => ({ lastActivityAt: activity }),
    cancelTurn: async () => { cancels++; return { confirmed: true, outcome: endTurn } },
  }
  const result = await waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy,
    emit: async event => {
      if (event.stage !== 'source_first_cancel_requested') return
      if (++attempts === 1) activity++
      else turn.resolve(endTurn)
    } })
  assert.equal(result, endTurn)
  assert.equal(attempts, 2)
  assert.equal(cancels, 0)
})

for (const unconfirmed of [false, true]) test('late end_turn wins over a stuck cancellation, with tool fence ' + unconfirmed, async () => {
  const turn = deferred()
  const worker = {
    readDiagnostics: () => ({ activeToolCount: 0, toolLifecycle: { unaccepted_tool_events: +unconfirmed } }),
    cancelTurn: () => { turn.resolve(endTurn); return new Promise(() => {}) },
  }
  const result = waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy })
  if (unconfirmed) await assert.rejects(result, error => error instanceof AcpStalled && !error.confirmed && error.outcome === endTurn)
  else assert.equal(await result, endTurn)
})

test('a completed cancellation acknowledgement cannot release live tools', async () => {
  const worker = {
    readDiagnostics: () => ({ activeToolCount: 1 }),
    cancelTurn: async () => ({ confirmed: true, outcome: endTurn }),
  }
  await assert.rejects(waitForAcpTurn({ worker, turn: deferred().promise, signal: signal(), policy }),
    error => error instanceof AcpStalled && !error.confirmed && error.outcome === endTurn)
})

test('manual abort while logging wins over a simultaneous reply and prevents cancellation', async () => {
  const controller = new AbortController(), turn = deferred()
  let cancels = 0
  const worker = { cancelTurn: () => { cancels++ } }
  await assert.rejects(waitForAcpTurn({ worker, turn: turn.promise, signal: controller.signal, policy,
    emit: async event => {
      if (event.stage === 'source_first_cancel_requested') {
        turn.resolve(endTurn)
        controller.abort(new Error('user stop'))
      }
    } }), /user stop/)
  assert.equal(cancels, 0)
})

test('only an idle live prompt after a confirmed tool ending uses the shorter post-tool limit', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  let now = 0
  t.mock.method(performance, 'now', () => now)
  for (const [name, diagnostics, ready, shorter] of [
    ['idle', {}, false, true],
    ['readiness', {}, true, false],
    ['no tool in turn', { lastToolFinishedAt: null }, false, false],
    ['unknown activity', { activeToolCount: undefined }, false, false],
    ['tool running', { activeToolCount: 1 }, false, false],
    ['tool unconfirmed', { toolLifecycle: { unclosed_count: 1 } }, false, false],
    ['tool invalid', { toolLifecycle: { validation_error_count: 1 } }, false, false],
    ['not pending', { promptPending: false }, false, false],
  ]) {
    const turn = deferred()
    let cancels = 0
    const worker = {
      readDiagnostics: () => ({ lastToolFinishedAt: 123, activeToolCount: 0, promptPending: true, ...diagnostics }),
      cancelTurn: () => { cancels++; turn.resolve(endTurn); return { confirmed: true, outcome: endTurn } },
    }
    const result = waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), ready, policy: { ...policy, postToolIdleMs: 15 } })
    now += 16
    t.mock.timers.tick(2)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(cancels, +shorter, name)
    turn.resolve(endTurn)
    assert.equal(await result, endTurn)
  }
})

test('an unconfirmed cancel notification does not trump a real end_turn within the grace period', async () => {
  const turn = deferred()
  const worker = { cancelTurn: () => { setImmediate(() => turn.resolve(endTurn)); return { confirmed: false } } }
  assert.equal(await waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy }), endTurn)
})

test('a bare success without protocol confirmation cannot substitute for cancellation', async () => {
  const turn = deferred()
  const worker = { cancelTurn: () => { turn.resolve({ stopReason: 'completed' }); return { confirmed: false } } }
  await assert.rejects(waitForAcpTurn({ worker, turn: turn.promise, signal: signal(), policy }),
    error => error instanceof AcpStalled && !error.confirmed)
})
