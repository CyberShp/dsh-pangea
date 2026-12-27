import { readResultJson, salvageResultFromTurnText } from './live-verification-result.js'
import { buildRepairPrompt } from './live-execution-prompt.js'

async function readWorkerDiagnosticsSummary(worker) {
  let diag
  try {
    diag = await worker?.readDiagnostics?.()
  } catch {
    return null
  }
  if (!diag || typeof diag !== 'object' || Array.isArray(diag)) return null
  const errorSummary = typeof diag.errorSummary === 'string' ? diag.errorSummary.trim().slice(0, 500) : ''
  const stderrSummary = typeof diag.stderrSummary === 'string' ? diag.stderrSummary.trim().slice(0, 500) : ''
  const permissionPaths = Array.isArray(diag.lastPermissionPaths)
    ? diag.lastPermissionPaths.map(p => String(p ?? '').trim()).filter(Boolean).slice(0, 4)
    : []
  return {
    model: diag.model ?? null,
    ...(['low', 'medium', 'high'].includes(diag.verificationEffortRequested) ? {
      verification_effort_requested: diag.verificationEffortRequested,
      verification_effort_status: ['applied', 'unsupported'].includes(diag.verificationEffortStatus) ? diag.verificationEffortStatus : 'unconfirmed',
      verification_effort_actual: ['low', 'medium', 'high'].includes(diag.verificationEffortActual) ? diag.verificationEffortActual : null,
    } : {}),
    ...(diag.verificationMcpFallback === true ? { verification_mcp_fallback: true } : {}),
    tool_calls: Number.isFinite(diag.toolCalls) ? diag.toolCalls : null,
    tool_failures: Number.isFinite(diag.toolFailures) ? diag.toolFailures : null,
    message_chunks: Number.isFinite(diag.messageChunks) ? diag.messageChunks : null,
    process_exited: Boolean(diag.processExited),
    exit_code: diag.exitCode ?? null,
    exit_signal: diag.exitSignal ?? null,
    last_tool_kind: diag.lastToolKind ?? null,
    last_tool_name: diag.lastToolName ?? null,
    last_tool_status: diag.lastToolStatus ?? null,
    last_permission_kind: diag.lastPermissionKind ?? null,
    last_permission_decision: diag.lastPermissionDecision ?? null,
    last_permission_paths: permissionPaths,
    error_code: diag.errorCode ?? null,
    error_summary: errorSummary,
    stderr_summary: stderrSummary,
  }
}

function formatWorkerDiagnostics(diag) {
  if (!diag || typeof diag !== 'object') return ''
  const parts = []
  if (diag.last_permission_decision === 'reject') {
    parts.push(`文件写权限被拒(${diag.last_permission_kind || 'edit'}: ${(diag.last_permission_paths || []).join(', ') || '未知路径'})`)
  }
  if (diag.error_summary) {
    parts.push(`执行器错误=${diag.error_summary}`)
  }
  if (!diag.error_summary && diag.stderr_summary && (diag.tool_calls === 0 || diag.process_exited)) {
    parts.push(`stderr=${diag.stderr_summary.split(/\r?\n/)[0].slice(0, 240)}`)
  }
  if (diag.tool_calls === 0) {
    parts.push('worker 未发起任何工具调用')
  }
  return parts.join('，')
}

function formatTurnStopDiagnostic(turn) {
  const stopReason = typeof turn?.stopReason === 'string' ? turn.stopReason.trim() : ''
  const protocolStopReason = typeof turn?.protocolStopReason === 'string' ? turn.protocolStopReason.trim() : ''
  const diagnostic = typeof turn?.diagnostic === 'string' ? turn.diagnostic.trim() : ''
  const parts = []
  if (stopReason && stopReason !== 'completed') {
    parts.push(`worker 结束状态=${stopReason}`)
  }
  if (protocolStopReason && protocolStopReason !== 'end_turn' && protocolStopReason !== stopReason) {
    parts.push(`protocolStopReason=${protocolStopReason}`)
  }
  if (diagnostic) {
    parts.push(diagnostic)
  }
  return parts.join('，')
}

// A transport launches one session and owns its protocol. The agent only sees
// execution data and a result validator. It cannot load Runs or select devices.
export function createExecutionAgent({ launchSession, hardDurationMs = null }) {
  if (typeof launchSession !== 'function') throw new TypeError('缺少核验会话启动器')
  return async ({ record, cwd, scratchDirectory, outputPath, prompt, signal, validateOutput, onStarted, onDiagnostics, onSessionEvent, onDisposal, cliPath = '', gatewayConfigPath = '' }) => {
    let worker
    let hardTimer
    let diagnosticsCollected = false
    let workerDiag = null
    const collectDiagnostics = async () => {
      if (diagnosticsCollected) return workerDiag
      diagnosticsCollected = true
      workerDiag = await readWorkerDiagnosticsSummary(worker)
      if (workerDiag) {
        try { await onDiagnostics?.(workerDiag) } catch {}
      }
      return workerDiag
    }
    try {
      signal.throwIfAborted()
      const { id, provider_id, agent_model, execution_effort } = record
      const session = await launchSession({
        record: { id, provider_id, agent_model, execution_effort },
        cwd, scratchDirectory, prompt, signal, gatewayConfigPath, onSessionEvent, onStarted,
      })
      worker = session.worker
      // The session can finish while its identity is still being saved.
      const firstResult = Promise.resolve(worker.result)
      firstResult.catch(() => {})
      // ACP may already have persisted the binding before sending the first prompt.
      if (session.beforeFirstPrompt) await session.beforeFirstPrompt(worker)
      else await onStarted?.({
        owner_session_id: session.sessionId,
        agent_session_id: String(worker.id),
        remote_session_id: worker.remoteSessionId ?? null,
      })
      const hasHardLimit = Number.isFinite(hardDurationMs) && hardDurationMs > 0
      const deadline = hasHardLimit
        ? new Promise((_, reject) => {
            hardTimer = setTimeout(() => {
              const err = new Error(`真机核验超过总时长上限（${Math.round(hardDurationMs / 1000)}s），已终止`)
              err.code = 'LIVE_VERIFY_DEADLINE'
              reject(err)
            }, hardDurationMs)
          })
        : null
      deadline?.catch(() => {})
      const awaitWithDeadline = promise => deadline
        ? Promise.race([Promise.resolve(promise), deadline])
        : Promise.resolve(promise)

      const evaluateAttempt = async turnOutcome => {
        const readRes = await readResultJson(outputPath)
        if (readRes.ok) {
          const checked = validateOutput(readRes.value)
          if (checked.ok) return { ok: true, value: checked.value }
          const salvaged = salvageResultFromTurnText(turnOutcome, validateOutput)
          if (salvaged.ok) return { ok: true, value: salvaged.value }
          return { ok: false, kind: 'validation', error: checked.error }
        }
        const salvaged = salvageResultFromTurnText(turnOutcome, validateOutput)
        if (salvaged.ok) return { ok: true, value: salvaged.value }
        return {
          ok: false,
          kind: readRes.kind,
          error: readRes.error,
          ...(salvaged.validationError ? { textValidationError: salvaged.validationError } : {}),
        }
      }

      const firstTurn = await awaitWithDeadline(firstResult)
      signal.throwIfAborted()
      let attempt = await evaluateAttempt(firstTurn)
      const firstTextValidationError = attempt.textValidationError || ''
      let repairTurn = null
      let repairError = ''

      if (!attempt.ok && typeof worker.continuePrompt === 'function') {
        const repairPrompt = buildRepairPrompt({
          outputPath,
          failureKind: attempt.kind,
          failureError: attempt.error,
          record,
          cliPath,
          configPath: gatewayConfigPath,
          textValidationError: firstTextValidationError,
        })
        try {
          repairTurn = await awaitWithDeadline(worker.continuePrompt([{ type: 'text', text: repairPrompt }]))
        } catch (err) {
          if (signal.aborted || err?.code === 'LIVE_VERIFY_DEADLINE') throw err
          repairError = err instanceof Error ? err.message : String(err)
        }
        signal.throwIfAborted()
        attempt = await evaluateAttempt(repairTurn)
      }

      if (!attempt.ok) {
        const diag = await collectDiagnostics()
        const stopDiag = formatTurnStopDiagnostic(repairTurn) || formatTurnStopDiagnostic(firstTurn)
        const workerDiagText = formatWorkerDiagnostics(diag)
        const finalTextValidationError = attempt.textValidationError || firstTextValidationError
        const extras = []
        if (stopDiag) extras.push(stopDiag)
        if (workerDiagText) extras.push(workerDiagText)
        if (attempt.kind === 'missing' && finalTextValidationError) {
          extras.push(`对话候选JSON校验未过=${finalTextValidationError}`)
        }
        if (repairError) extras.push(`修复轮异常：${repairError}`)
        const suffix = extras.length ? `（${extras.join('；')}）` : ''
        throw new Error(`核验结果校验失败：${attempt.error}${suffix}`)
      }
      await collectDiagnostics()
      return attempt.value
    } finally {
      clearTimeout(hardTimer)
      if (worker) await collectDiagnostics()
      if (typeof worker?.dispose === 'function') {
        // Disposal includes the provider's own shutdown policy. Never race
        // it against a timer or claim that a return proves process exit.
        try { onDisposal?.('start') } catch {}
        let failed = false
        try { await worker.dispose() } catch { failed = true }
        try { onDisposal?.('end', failed) } catch {}
      }
    }
  }
}
