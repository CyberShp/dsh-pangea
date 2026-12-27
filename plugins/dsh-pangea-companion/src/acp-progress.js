// Transport liveness only. No interpretation of model text or analysis quality.
export const ACP_PROGRESS_DEFAULTS = Object.freeze({
  readyWarnMs: 60000, readyIdleMs: 180000, warnMs: 180000,
  idleMs: 600000, cancelMs: 30000, pollMs: 1000,
})

export class AcpStalled extends Error {
  constructor(message, confirmed = false, outcome) {
    super(message)
    this.name = 'AcpStalled'
    this.confirmed = confirmed
    // A real prompt response proves only that the prompt ended. Tool execution
    // must be confirmed separately before a continuation is safe.
    this.outcome = outcome
  }
}

export function hasUnconfirmedAcpTools(diagnostics = {}) {
  if (['unaccepted_tool_events', 'validation_error_count', 'observer_error_count'].some(key => diagnostics.toolLifecycle?.[key] > 0)) return true
  const unclosed = diagnostics.toolLifecycle?.unclosed_count
  if (Number.isInteger(unclosed) && unclosed > 0) return true
  if (diagnostics.activeToolCount > 0) return true
  // Older ACP handles may only expose the last tool status.
  return diagnostics.activeToolCount === undefined && ['pending', 'in_progress'].includes(diagnostics.lastToolStatus)
}

export function continuationNotIdleError(error) {
  return error?.code === 'ACP_CONTINUATION_NOT_IDLE'
    || /not idle for continuation/i.test(String(error?.message ?? ''))
}

export async function waitForAcpTurn({ worker, turn, signal, ready = false, policy = {}, emit = async () => {} }) {
  const limits = { ...ACP_PROGRESS_DEFAULTS, ...policy }
  for (const value of Object.values(limits)) if (!Number.isFinite(value) || value <= 0) throw new Error('Invalid ACP progress timeout')
  const started = performance.now()
  const notify = async event => {
    try { await emit(event) } catch { /* A diagnostic cannot decide whether a turn is live. */ }
  }
  const activityFingerprint = d => JSON.stringify([d.lastActivityAt, d.messageChunks, d.toolCalls, d.lastToolStatus, d.lastToolFinishedAt])
  let lastActivity = started, fingerprint = activityFingerprint(worker.readDiagnostics?.() ?? {}), warned = false, settled = false, interval, abort
  const observed = Promise.resolve(turn).then(value => { settled = true; return value }, error => { settled = true; throw error })
  const idleExpired = () => {
    const d = worker.readDiagnostics?.() ?? {}
    const next = activityFingerprint(d)
    if (fingerprint !== next) { lastActivity = performance.now(); warned = false }
    fingerprint = next
    const idle = performance.now() - lastActivity
    if (!warned && idle >= (ready ? limits.readyWarnMs : limits.warnMs)) {
      warned = true
      void notify({ stage: 'source_first_waiting', status: 'info', duration_ms: Math.round(performance.now() - started), idle_duration_ms: Math.round(idle),
        message: `${ready ? '等待 Agent 就绪' : '等待执行器响应'}，已 ${Math.floor(idle / 1000)} 秒无新进展`,
        last_tool_id: d.lastToolId, last_tool_status: d.lastToolStatus, active_tool_count: d.activeToolCount,
        model: d.model ?? null, model_request_timing: 'unavailable', first_token_ms: null })
    }
    if (ready) return idle >= limits.readyIdleMs
    // The driver clears lastToolFinishedAt at the start of each prompt. No
    // shorter deadline while a tool may still be running or its state is lost.
    const afterTool = limits.postToolIdleMs != null && d.promptPending === true
      && Number.isFinite(d.lastToolFinishedAt) && d.lastToolFinishedAt > 0
      && d.activeToolCount === 0 && !hasUnconfirmedAcpTools(d)
    return idle >= (afterTool ? Math.min(limits.idleMs, limits.postToolIdleMs) : limits.idleMs)
  }
  const expired = Symbol('ACP idle')
  const waitForIdle = () => new Promise(resolve => {
    interval = setInterval(() => {
      if (!idleExpired()) return
      clearInterval(interval)
      resolve(expired)
    }, limits.pollMs)
  })
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason ?? new Error('执行已取消'))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
  try {
    while (true) {
      const response = await Promise.race([observed, waitForIdle(), cancelled])
      signal.throwIfAborted()
      if (response !== expired) return response
      // A late response or real progress can arrive while the timer fires, or
      // while the host is persisting the diagnostic. Never cancel on stale data.
      if (settled) return await observed
      if (!idleExpired()) continue
      let timer
      try {
        await Promise.race([
          notify({ stage: 'source_first_cancel_requested', status: 'info', message: '长时间无响应，正在确认原请求结束；尚未重复发送' }),
          observed, cancelled,
          new Promise(resolve => { timer = setTimeout(resolve, limits.cancelMs) }),
        ])
      } finally { clearTimeout(timer) }
      signal.throwIfAborted()
      if (settled) return await observed
      if (!idleExpired()) continue
      if (typeof worker.cancelTurn !== 'function') throw new AcpStalled('执行器不支持确认取消，已暂停；未重复发送')
      try {
        // A successful protocol response is authoritative even if writing the
        // cancel notification hangs or the executor cannot confirm delivery.
        const completion = observed.then(outcome => outcome?.stopReason === 'completed' && outcome.protocolStopReason === 'end_turn'
          ? { confirmed: true, outcome } : null, () => null)
        let cancelError
        const requestCancellation = async () => worker.cancelTurn()
        const cancellation = requestCancellation().then(
          ack => ack?.confirmed ? ack : completion,
          error => { cancelError = error; return completion },
        )
        const acknowledgement = await Promise.race([
          cancellation, completion.then(done => done ?? cancellation), cancelled,
          new Promise(resolve => { timer = setTimeout(() => resolve(null), limits.cancelMs) }),
        ])
        signal.throwIfAborted()
        if (!acknowledgement?.confirmed && cancelError) throw cancelError
        if (!acknowledgement?.confirmed) throw new AcpStalled('原请求取消未确认，已暂停；未重复发送')
        void notify({ stage: 'source_first_cancel_confirmed', status: 'ok', message: '原 ACP 回合已结束' })
        if (hasUnconfirmedAcpTools(worker.readDiagnostics?.())) {
          throw new AcpStalled('原回合已结束，但工具执行状态未确认；已暂停，未重复工具操作', false, acknowledgement.outcome)
        }
        if (acknowledgement.outcome?.stopReason === 'completed') return acknowledgement.outcome
        throw new AcpStalled('原回合已确认取消，可以续接原会话', true)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof AcpStalled) throw error
        throw new AcpStalled(`取消确认失败，未重复发送：${error.message}`)
      } finally { clearTimeout(timer) }
    }
  } finally {
    clearInterval(interval)
    signal.removeEventListener('abort', abort)
  }
}
