import { dshControllers } from './dsh-controllers.js'
import { bindAcpSession, requireAcpService } from './acp-runtime.js'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { continuationNotIdleError, hasUnconfirmedAcpTools } from './acp-progress.js'
import { createDshSession, runtimeService } from './workbench-api.js'
import { requireAgentModel } from './agent-models.js'
import { workspaceRoot } from './pangea-api.js'
import { resolveInjectionBudget } from './fault-injection-budget.js'
import { createInjectionDiagnostics, sanitizeInjectionError } from './fault-injection-diagnostic.js'

export { INJECTION_BUDGET_DEFAULTS } from './fault-injection-budget.js'

const AUTHORING_TOOL_KIND = /^(?:edit|write|patch|create|apply_patch|delete|move)$/i
const IGNORED_SCRATCH_FILES = new Set(['input.json', 'reference-result.json', 'authored-result.json'])

function lengthStop(value) {
  return [value?.stopReason, value?.protocolStopReason, value?.stop_reason, value?.protocol_stop_reason,
    value?.finish, value?.finishReason, value?.finish_reason, value?._meta?.finish, value?._meta?.finishReason, value?._meta?.finish_reason,
  ].some(reason => ['length', 'max_tokens', 'max-tokens'].includes(reason))
}

function hasEdits(value) {
  return Array.isArray(value?.edits) && value.edits.length > 0
}

async function readValidOutputJson(filePath) {
  try {
    const st = await stat(filePath)
    if (!st.isFile() || st.size === 0) return null
    const parsed = JSON.parse(await readFile(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch { return null }
}

async function scratchFingerprint(scratchDirectory) {
  if (!scratchDirectory) return ''
  try {
    const entries = await readdir(scratchDirectory, { withFileTypes: true })
    const parts = []
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || IGNORED_SCRATCH_FILES.has(entry.name)) continue
      try {
        const st = await stat(path.join(scratchDirectory, entry.name))
        parts.push(`${entry.name}:${st.size}:${Math.trunc(st.mtimeMs)}`)
      } catch {}
    }
    return parts.join('|')
  } catch { return '' }
}

function isAuthoringToolUpdate(update, scratchDirectory, outputPath) {
  const kind = typeof update?.kind === 'string' ? update.kind.trim() : ''
  if (AUTHORING_TOOL_KIND.test(kind)) return true
  const outNorm = outputPath ? path.resolve(outputPath).replaceAll('\\', '/').toLowerCase() : ''
  const outName = outputPath ? path.basename(outputPath) : 'result.json'
  const scratchNorm = scratchDirectory ? path.resolve(scratchDirectory).replaceAll('\\', '/').toLowerCase() : ''
  if (Array.isArray(update?.locations)) {
    for (const loc of update.locations) {
      if (typeof loc?.path !== 'string' || !loc.path.trim()) continue
      const locNorm = path.resolve(loc.path).replaceAll('\\', '/').toLowerCase()
      if (outNorm && locNorm === outNorm) return true
      if (scratchNorm && scratchNorm !== '/' && (locNorm === scratchNorm || locNorm.startsWith(`${scratchNorm}/`))) return true
    }
  }
  const parts = []
  if (typeof update?.title === 'string') parts.push(update.title)
  if (typeof update?.rawInput === 'string') parts.push(update.rawInput)
  else if (update?.rawInput && typeof update.rawInput === 'object') {
    try { parts.push(JSON.stringify(update.rawInput)) } catch {}
  }
  if (Array.isArray(update?.locations)) {
    for (const loc of update.locations) if (typeof loc?.path === 'string') parts.push(loc.path)
  }
  const blob = parts.join(' ').replaceAll('\\', '/')
  if (!blob) return false
  const rawScratch = scratchDirectory ? String(scratchDirectory).replaceAll('\\', '/') : ''
  if (outName && blob.includes(outName) && /(?:write|Set-Content|Out-File|json\.dump|write_text|open\s*\(|>)/i.test(blob)) return true
  if (rawScratch && rawScratch !== '/' && blob.includes(rawScratch) && /(?:write|Set-Content|Out-File|json\.dump|write_text|open\s*\(|>|\.py\b|\.mjs\b)/i.test(blob)) return true
  return false
}

// A tool title or shell input can contain prompts, source and credentials.
// Only structured paths inside a known checkout can name a source file.
function generationActivity(record, root, outputPath, emit) {
  const calls = new Map()
  return update => {
    if (!emit || !update.toolCallId) return
    const id = update.toolCallId
    const previous = calls.get(id)
    const state = update.status === 'completed' ? 'done' : update.status === 'failed' ? 'failed'
      : ['cancelled', 'canceled'].includes(update.status) ? 'stopped' : 'running'
    const kind = typeof update.kind === 'string' ? update.kind : previous?.kind
    if (!kind || (previous && previous.state !== 'running')) return
    const entry = { ...previous?.entry, phase: 'generating', state }
    if (!previous || update.kind) {
      entry.message = AUTHORING_TOOL_KIND.test(kind) ? '编辑源码'
        : kind === 'read' ? '读取源码' : kind === 'search' ? '搜索源码' : '运行工具'
    }
    const locations = Array.isArray(update.locations) ? update.locations : []
    const file = locations.find(item => typeof item?.path === 'string' && item.path)?.path
    if (file && !/[\0-\x1f]/.test(file)) {
      const absolute = path.resolve(root, file)
      if (outputPath && absolute === path.resolve(outputPath) && AUTHORING_TOOL_KIND.test(kind)) {
        entry.message = '写入补丁方案'
      } else {
        for (const repo of record.repositories || []) {
          if (!repo.path || !repo.repo_id) continue
          const relative = path.relative(repo.path, absolute)
          if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue
          entry.path = relative.split(path.sep).join('/')
          entry.repo_id = repo.repo_id
          break
        }
      }
    }
    // Authoring scratch files does not mean a product file has been modified.
    if (!entry.path && entry.message === '编辑源码') entry.message = '运行工具'
    if (state === 'failed') entry.error = '工具执行失败'
    if (previous && previous.state === state && previous.entry.message === entry.message && previous.entry.path === entry.path) return
    calls.set(id, { state, kind, entry })
    emit(entry)
  }
}

async function fileFingerprint(filePath) {
  if (!filePath) return ''
  try {
    const st = await stat(filePath)
    return `${st.size}:${Math.trunc(st.mtimeMs)}`
  } catch { return '' }
}

export function injectionWrapUpPrompt(outputPath, record, reason) {
  const posixOutput = String(outputPath).replaceAll('\\', '/')
  return [
    reason === 'length'
      ? '上一轮输出达到长度上限。继续，减少思考，直接产出完整结果 JSON，禁止重新探索源码。'
      : '已达到探索步数/耗时预算上限：立即停止目录浏览、grep 和源码读取，仅可读取已有草稿。',
    '如有同目录的 result.draft.json 草稿，请沿用已确认的内容并补全；草稿本身不能作为最终结果。',
    `现在直接基于已读取的源码与任务输入构造并写入 ${posixOutput}（任务 ID：${record.id}）。`,
    ...(record?.generation_contract_version >= 3
      ? ['顶层须包含 delivery（build_requirement、覆盖全部修改业务源码的 replace_files，以及逐字出现在 edits[].after 中的 marker_strings）。']
      : []),
    'edits[].before 只截取能唯一匹配的 1~5 行最短原文；steps 数组禁止包含空字符串 ""；未核实的构建或环境细节如实写入 limitations，不要空转重试。写完立即结束回合。',
  ].join('\n')
}

export function injectionRepairPrompt(outputPath, record, validationError) {
  const posixOutput = String(outputPath).replaceAll('\\', '/')
  return [
    `宿主对 ${posixOutput} 执行确定性合同/语法预检未通过（任务 ID：${record.id}）：`,
    String(validationError || '未知校验错误'),
    `请保留 ${posixOutput} 中其余有效的 points、profiles、delivery 与 edits，仅针对上述精确错误修正并覆写 ${posixOutput}。`,
    '修改 CMakeLists.txt 或列表类代码时，before 必须包含闭合定界符 `)`/`}` 并在内部插入，禁止追加到闭括号外；delivery.marker_strings 须逐字出现在 edits[].after 中。修正后立即结束回合。',
  ].join('\n')
}

// A separate user-requested code-generation session. It never binds, settles or
// changes the source-first analysis action that produced the selected cases.
export function createInjectionGenerator(runtime, {
  resolveModel = requireAgentModel,
  createSession = createDshSession,
  budget: defaultBudget = {},
} = {}) {
  return async ({ record, cwd, scratchDirectory, outputPath, prompt, signal, onStarted, onTelemetry, onActivity, validateOutput, budget: callBudget = {} }) => {
    const limits = resolveInjectionBudget(record, defaultBudget, callBudget)
    const rawRoot = workspaceRoot(cwd)
    const root = await realpath(rawRoot).catch(() => rawRoot)
    const pangeaAcp = requireAcpService(runtime)
    const model = await resolveModel(runtime, { providerId: record.provider_id, model: record.agent_model, cwd: root })
    signal.throwIfAborted()
    const sessionId = await createSession(dshControllers(runtime), root, `PANGEA 打桩 · ${record.id.slice(0, 8)}`)
    const parent = runtimeService(runtime, 'agents')?.get?.(sessionId)
    if (!parent) throw new Error('打桩会话尚未就绪')
    const startedMs = Date.now()
    const seenToolIds = new Set()
    const authoringToolIds = new Set()
    const activeAuthoringIds = new Set()
    const activeExploreIds = new Set()
    let lastContextUsed = null
    const diagnostics = createInjectionDiagnostics()
    let lastProgressMs = startedMs, lastStreamMs = null, lengthReported = false
    let activeRequestId = null, beforeStop, earlyDelivery = false
    let worker, hardTimer, hardExpired = false
    let observedTurns = 0, submittedTurns = 1
    const telemetry = {
      started_at: new Date(startedMs).toISOString(),
      finished_at: null,
      duration_ms: 0,
      turns: 0,
      tool_calls: 0,
      explore_tool_calls: 0,
      authoring_tool_calls: 0,
      soft_tool_budget: limits.softToolCalls,
      soft_duration_ms: limits.softDurationMs,
      hard_duration_ms: limits.hardDurationMs,
      stall_duration_ms: limits.stallDurationMs,
      length_continuations: 0,
      stream_chunks: 0,
      thought_chunks: 0,
      last_stream_at: null,
      quiescence_wait_ms: 0,
      tool_failures: 0,
      tool_kinds: {},
      compactions: 0,
      max_context_tokens: null,
      context_window_tokens: null,
      budget_wrapup_triggered: false,
      budget_wrapup_reason: null,
      stall_detected: false,
      session_resumes: 0,
      repair_turns: 0,
      salvaged_disk_result: false,
      stop_reason: null,
    }
    const markProgress = () => { lastProgressMs = Date.now() }
    const markStream = () => {
      markProgress()
      lastStreamMs = lastProgressMs
      telemetry.last_stream_at = new Date(lastStreamMs).toISOString()
    }
    let lastDiagProgress = { chunks: 0, thoughts: 0, calls: 0, finished: 0 }
    // lastActivityAt includes usage updates and provider heartbeats. Only
    // changes to actual chunk/tool counters can renew a progress lease.
    const observeDiagnosticProgress = d => {
      const chunks = d.messageChunks ?? 0, thoughts = d.thoughtChunks ?? d.reasoningChunks ?? 0
      const calls = d.toolCalls ?? 0, finished = d.lastToolFinishedAt ?? 0
      if (chunks > lastDiagProgress.chunks || thoughts > lastDiagProgress.thoughts) markStream()
      if (calls > lastDiagProgress.calls || finished > lastDiagProgress.finished) markProgress()
      lastDiagProgress = { chunks, thoughts, calls, finished }
    }
    const syncDiagnostics = d => {
      if (!d || typeof d !== 'object') return
      if (Number.isInteger(d.toolCalls) && d.toolCalls > telemetry.tool_calls) telemetry.tool_calls = d.toolCalls
      if (Number.isInteger(d.toolFailures) && d.toolFailures > telemetry.tool_failures) telemetry.tool_failures = d.toolFailures
      diagnostics.observeDiagnostics(d)
      if (lengthStop(d)) lengthReported = true
      observeDiagnosticProgress(d)
      if (d.contextUsage && Number.isFinite(d.contextUsage.used)) {
        const used = d.contextUsage.used
        if (lastContextUsed !== null && lastContextUsed - used > 10000) telemetry.compactions += 1
        lastContextUsed = used
        telemetry.max_context_tokens = Math.max(telemetry.max_context_tokens ?? 0, used)
        if (Number.isFinite(d.contextUsage.size)) telemetry.context_window_tokens = d.contextUsage.size
      }
    }
    const terminalToolStatus = status => ['completed', 'failed', 'cancelled', 'canceled'].includes(status)
    const reportActivity = generationActivity(record, root, outputPath, onActivity)
    const onSessionEvent = event => {
      if (!event || event.replay) return
      diagnostics.observeEvent(event)
      if (event.type === 'turn_start' || event.type === 'prompt') {
        activeRequestId = event.request_id ?? null
        if (event.type === 'turn_start') observedTurns++
        markProgress()
        return
      }
      if (activeRequestId && event.request_id && event.request_id !== activeRequestId) return
      if (event.type === 'turn_end' && lengthStop(event)) lengthReported = true
      if (event.type !== 'session_update') return
      const update = event.update
      if (!update) return
      if (['agent_message_chunk', 'agent_thought_chunk', 'reasoning_chunk'].includes(update.sessionUpdate)) {
        const text = update.content?.text ?? update.text ?? update.delta
        if (typeof text === 'string' && text.length) {
          markStream()
          telemetry.stream_chunks++
          if (update.sessionUpdate !== 'agent_message_chunk') telemetry.thought_chunks++
        }
      }
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        markProgress()
        try { reportActivity(update) } catch { /* Progress reporting cannot interrupt generation. */ }
      }
      if (update.sessionUpdate === 'tool_call') {
        const id = update.toolCallId || `tool-${seenToolIds.size + 1}`
        const isAuthoring = isAuthoringToolUpdate(update, scratchDirectory, outputPath)
        if (!seenToolIds.has(id)) {
          seenToolIds.add(id)
          telemetry.tool_calls = Math.max(telemetry.tool_calls, seenToolIds.size)
          const kind = typeof update.kind === 'string' && update.kind ? update.kind.slice(0, 32) : 'unknown'
          telemetry.tool_kinds[kind] = (telemetry.tool_kinds[kind] ?? 0) + 1
          if (isAuthoring) {
            authoringToolIds.add(id)
            telemetry.authoring_tool_calls += 1
          } else {
            telemetry.explore_tool_calls += 1
          }
        }
        if (terminalToolStatus(update.status)) {
          activeAuthoringIds.delete(id)
          activeExploreIds.delete(id)
        } else if (authoringToolIds.has(id) || isAuthoring) {
          activeAuthoringIds.add(id)
        } else {
          activeExploreIds.add(id)
        }
      }
      if (update.sessionUpdate === 'tool_call_update' && update.toolCallId) {
        if (terminalToolStatus(update.status)) {
          activeAuthoringIds.delete(update.toolCallId)
          activeExploreIds.delete(update.toolCallId)
        }
      }
      if ((update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') && update.status === 'failed') {
        telemetry.tool_failures += 1
      }
      if (update.sessionUpdate === 'usage_update' && Number.isFinite(update.used)) {
        if (lastContextUsed !== null && lastContextUsed - update.used > 10000) telemetry.compactions += 1
        lastContextUsed = update.used
        telemetry.max_context_tokens = Math.max(telemetry.max_context_tokens ?? 0, update.used)
        if (Number.isFinite(update.size)) telemetry.context_window_tokens = update.size
      }
    }

    let outcome, lastScratchState, lastOutputState, workerGeneration = 0
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    const deadline = new Promise((_, reject) => {
      const rejectAborted = () => reject(controller.signal.reason)
      controller.signal.addEventListener('abort', rejectAborted, { once: true })
      if (controller.signal.aborted) rejectAborted()
      hardTimer = setTimeout(() => {
        hardExpired = true
        controller.abort(new Error(`打桩生成超过总时长上限（${Math.round(limits.hardDurationMs / 1000)}s），已终止；任务 ID：${record.id}`))
      }, limits.hardDurationMs)
    })
    deadline.catch(() => {})
    const checkRunning = () => controller.signal.throwIfAborted()
    const guarded = promise => Promise.race([promise, deadline])
    const publish = async () => {
      telemetry.turns = Math.max(observedTurns, worker ? submittedTurns : 0)
      telemetry.duration_ms = Date.now() - startedMs
      try { await onTelemetry?.({ ...telemetry, tool_kinds: { ...telemetry.tool_kinds } }) } catch {}
    }
    const startWorker = async resume => {
      checkRunning()
      const generation = ++workerGeneration
      const beforeFirstPrompt = bindAcpSession(sessionId, onStarted, controller.signal)
      worker = await pangeaAcp.start(record.provider_id, {
        parent, signal: controller.signal, label: `用例打桩${resume ? '恢复' : ''} · ${record.id.slice(0, 8)}`,
        scratchDirectory, beforeFirstPrompt, agentOptions: { model },
        ...(resume ? { resume } : { prompt: [{ type: 'text', text: prompt }] }),
        onSessionEvent: event => { if (generation === workerGeneration) onSessionEvent(event) },
        onDiagnostic: d => { if (generation === workerGeneration) syncDiagnostics(d) },
      })
      worker.result?.catch?.(() => {})
      checkRunning()
      await beforeFirstPrompt(worker)
    }
    let workerDiagnostics = {}
    const inspect = async () => {
      const target = worker
      try {
        const d = await target?.readDiagnostics?.() ?? {}
        if (target === worker) {
          workerDiagnostics = d
          syncDiagnostics(d)
        }
        return d
      } catch {
        return { unavailable: true }
      }
    }
    const rememberDiagnostic = (value, error) => {
      const detail = beforeStop !== undefined ? beforeStop : diagnostics.snapshot(value, error)
      if (detail) telemetry.diagnostic = detail
      return detail
    }
    const toolsBusy = d => activeExploreIds.size > 0 || activeAuthoringIds.size > 0 || hasUnconfirmedAcpTools(d)
    const streaming = now => lastStreamMs !== null && now - lastStreamMs < limits.streamQuietMs

    // A single in-flight poll per turn. No cancelled observer can interrupt
    // the next prompt after a slow filesystem read.
    const watchTurn = async (turn, timeoutLabel = '') => {
      let timer, finished = false
      const started = Date.now()
      if (timeoutLabel) markProgress()
      const watch = async () => {
        while (!finished) {
          await new Promise(resolve => { timer = setTimeout(resolve, limits.pollMs) })
          if (finished) return
          const [scratch, output] = await Promise.all([scratchFingerprint(scratchDirectory), fileFingerprint(outputPath)])
          if (finished) return
          if (scratch !== lastScratchState || output !== lastOutputState) {
            lastScratchState = scratch
            lastOutputState = output
            markProgress()
          }
          const d = await inspect()
          if (finished) return
          checkRunning()
          const now = Date.now(), idleMs = now - lastProgressMs
          if (d.processExited) throw new Error('打桩执行器进程已退出')
          const stalled = idleMs >= limits.stallDurationMs
          if (timeoutLabel) {
            const leaseExpired = now - started >= limits.wrapUpDurationMs && idleMs >= limits.progressLeaseMs
            if (!stalled && (!leaseExpired || activeAuthoringIds.size || streaming(now))) continue
            // A stalled writer must not exempt a partial/old file from timeout.
            if (stalled) telemetry.stall_detected = true
            beforeStop = diagnostics.snapshot()
            try { Promise.resolve(worker.cancelTurn?.()).catch(() => {}) } catch {}
            if (stalled) {
              try { await worker.stopExecution?.() } catch {}
            }
            throw new Error(`${timeoutLabel}（${Math.round((now - started) / 1000)}s 内无有效写出完成）`)
          }
          if (stalled) return { reason: 'stall', progress: lastProgressMs }
          const count = seenToolIds.size ? telemetry.explore_tool_calls : telemetry.tool_calls
          const overTools = count >= limits.softToolCalls
          if (!overTools && now - startedMs < limits.softDurationMs) continue
          // A prior draft write is not a permanent exemption. Protect a live
          // write or stream, even with pending reads or a spent tool budget.
          if (activeAuthoringIds.size || streaming(now)) continue
          if (!overTools && activeExploreIds.size === 0 && idleMs < limits.progressLeaseMs) continue
          if (output && hasEdits(await readValidOutputJson(outputPath))) continue
          if (finished || activeAuthoringIds.size || streaming(Date.now())) continue
          return { reason: overTools ? 'tool_budget' : 'time_budget' }
        }
      }
      try {
        return await guarded(Promise.race([Promise.resolve(turn).then(value => ({ value })), watch()]))
      } finally {
        finished = true
        clearTimeout(timer)
      }
    }

    // A cancel notification alone is not proof. Wait for the original prompt
    // response, then check both the stream and accepted tool lifecycle. All
    // late events and admission retries share a single absolute deadline.
    const continueWhenIdle = async (text, label, { cancel = false } = {}) => {
      const started = Date.now(), until = started + limits.idleWaitMs
      const notIdle = message => Object.assign(new Error(message), { code: 'INJECTION_NOT_IDLE' })
      const waitError = notIdle(`等待原回合结束超时（${Math.round(limits.idleWaitMs / 1000)}s），仍有工具或输出未结束`)
      let timer, waiting = true
      const idleDeadline = new Promise((_, reject) => { timer = setTimeout(() => reject(waitError), limits.idleWaitMs) })
      idleDeadline.catch(() => {})
      const wait = promise => Promise.race([promise, deadline, idleDeadline])
      try {
        checkRunning()
        if (cancel) {
          let grace
          try {
            const response = await wait(Promise.race([
              worker.cancelTurn(),
              new Promise(resolve => { grace = setTimeout(() => resolve(null), limits.cancelGraceMs) }),
            ]))
            if (response?.outcome) outcome = response.outcome
            checkRunning()
            if (!response?.confirmed) throw notIdle('原回合未能确认取消')
          } finally { clearTimeout(grace) }
        }
        for (;;) {
          checkRunning()
          if (cancel && hasEdits(await wait(readValidOutputJson(outputPath)))) {
            earlyDelivery = true
            telemetry.salvaged_disk_result = true
            return outcome ?? { stopReason: 'completed' }
          }
          const d = await wait(inspect())
          checkRunning()
          if (d.processExited) throw new Error('打桩执行器进程已退出')
          const now = Date.now()
          if (now >= until) throw waitError
          if (!toolsBusy(d) && !d.unavailable && !d.promptPending && !streaming(now)) {
            // No await between the last idle check and the driver admission.
            diagnostics.resetTurn()
            lengthReported = false
            lastStreamMs = null
            try {
              const result = await watchTurn(worker.continuePrompt([{ type: 'text', text }]), label)
              submittedTurns++
              waiting = false
              telemetry.quiescence_wait_ms += now - started
              return result.value
            } catch (error) {
              if (!continuationNotIdleError(error)) {
                submittedTurns++
                waiting = false
                telemetry.quiescence_wait_ms += now - started
                throw error
              }
              // The adapter rejected admission before sending any prompt.
              // A late tool may still close within the same idle window.
            }
          }
          await wait(new Promise(resolve => setTimeout(resolve, Math.min(limits.pollMs, 100))))
        }
      } finally {
        clearTimeout(timer)
        if (waiting) telemetry.quiescence_wait_ms += Date.now() - started
      }
    }

    const recover = async (reason, failure) => {
      const d = workerDiagnostics
      const resume = { taskId: String(worker.id), remoteSessionId: worker.remoteSessionId }
      beforeStop = diagnostics.snapshot(outcome, failure)
      const message = reason === 'stall'
        ? `执行器工具流静默中断超过 ${Math.round(limits.stallDurationMs / 1000)}s`
        : `探索预算已到（${reason}）`
      checkRunning()
      // Never load the same ACP session into a second live process.
      let stopped
      try { stopped = await guarded(worker.stopExecution?.()) } catch { checkRunning() }
      if (!d.canLoadSession || !resume.remoteSessionId || telemetry.session_resumes >= limits.maxSessionResumes
        || stopped?.confirmed !== true || stopped?.processTreeStopped !== true) {
        throw new Error(`${message}，${failure.message}，无法恢复原会话；任务 ID：${record.id}`)
      }
      workerGeneration++
      await guarded(worker.dispose?.())
      worker = null
      checkRunning()
      if (beforeStop) telemetry.recovery_diagnostic = beforeStop
      beforeStop = undefined
      workerDiagnostics = {}
      outcome = null
      telemetry.session_resumes++
      activeAuthoringIds.clear()
      activeExploreIds.clear()
      lastStreamMs = null
      lastDiagProgress = { chunks: 0, thoughts: 0, calls: 0, finished: 0 }
      diagnostics.resetTurn({ newWorker: true })
      await startWorker(resume)
      if (typeof worker.continuePrompt !== 'function') return await guarded(worker.result)
      return await continueWhenIdle(injectionWrapUpPrompt(outputPath, record), '原会话恢复收口超时')
    }

    const finishTruncated = async value => {
      checkRunning()
      if (earlyDelivery) return value
      // A fast response may finish before the first diagnostic poll.
      if (!lengthReported && !lengthStop(value) && !value?.diagnostic && value?.stopReason === 'completed'
        && !await fileFingerprint(outputPath)) await guarded(inspect())
      if (!lengthReported && !lengthStop(value)) return value
      telemetry.truncation_detected = true
      const disk = await readValidOutputJson(outputPath)
      if (hasEdits(disk)) {
        telemetry.salvaged_disk_result = true
        return value
      }
      if (telemetry.length_continuations || typeof worker.continuePrompt !== 'function'
        || ['aborted', 'cancelled', 'error'].includes(value?.stopReason)) return value
      const d = await guarded(inspect())
      const problem = diagnostics.snapshot(value)
      if (d.processExited || (problem && problem.kind !== 'stderr')) return value
      telemetry.length_continuations++
      await publish()
      return await continueWhenIdle(injectionWrapUpPrompt(outputPath, record, 'length'), '截断续写超时')
    }

    try {
      lastScratchState = await scratchFingerprint(scratchDirectory)
      lastOutputState = await fileFingerprint(outputPath)
      await startWorker()
      let first
      // A queued response, a new stream chunk or a live write while task.json
      // is being saved supersedes the earlier budget decision.
      let settled = false
      const initialTurn = Promise.resolve(worker.result).finally(() => { settled = true })
      for (;;) {
        first = await watchTurn(initialTurn)
        if (!first.reason) break
        telemetry.budget_wrapup_triggered = true
        telemetry.budget_wrapup_reason = first.reason
        telemetry.stall_detected = first.reason === 'stall'
        await publish()
        const saved = await guarded(readValidOutputJson(outputPath))
        checkRunning()
        if (!settled && (first.reason === 'stall' ? first.progress === lastProgressMs
          : !activeAuthoringIds.size && !streaming(Date.now()))) {
          if (hasEdits(saved)) {
            earlyDelivery = true
            telemetry.salvaged_disk_result = true
            first = { value: { stopReason: 'completed' } }
          }
          break
        }
        telemetry.budget_wrapup_triggered = false
        telemetry.budget_wrapup_reason = null
        telemetry.stall_detected = false
      }
      if (!first.reason) {
        outcome = first.value
      } else if (typeof worker.cancelTurn === 'function' && typeof worker.continuePrompt === 'function') {
        try {
          outcome = await continueWhenIdle(injectionWrapUpPrompt(outputPath, record),
            first.reason === 'stall' ? '流静默恢复收口超时' : '探索预算收口超时', { cancel: true })
        } catch (error) {
          if (error.code !== 'INJECTION_NOT_IDLE') throw error
          outcome = await recover(first.reason, error)
        }
      } else if (first.reason === 'stall') {
        throw new Error(`执行器工具流静默中断超过 ${Math.round(limits.stallDurationMs / 1000)}s，已停止；任务 ID：${record.id}`)
      } else {
        outcome = await guarded(worker.result)
      }
      telemetry.stop_reason = outcome?.stopReason ?? null
      outcome = await finishTruncated(outcome)
      checkRunning()
      const truncated = lengthReported || lengthStop(outcome)
      telemetry.stop_reason = truncated ? 'max-tokens' : outcome?.stopReason ?? null
      let parsed
      if (telemetry.stop_reason !== 'completed') {
        parsed = await readValidOutputJson(outputPath)
        if (!hasEdits(parsed)) {
          throw new Error(`打桩生成结束：${telemetry.stop_reason ?? 'unknown'}${truncated ? '，输出达到长度上限，未交付完整结果' : ''}`)
        }
        telemetry.salvaged_disk_result = true
      } else {
        try { parsed = JSON.parse(await readFile(outputPath, 'utf8')) }
        catch (error) {
          if (['ENOENT', 'ENOTDIR'].includes(error.code)) {
            throw new Error(`打桩执行器已结束，但未交付结果文件。任务 ID：${record.id}；执行器会话：${worker.remoteSessionId || worker.id || '未提供'}`)
          }
          throw new Error(`打桩生成结果不可读取：${error.message}`)
        }
      }

      // Keep the existing host preflight and its single deterministic repair.
      // The service validates again before any edit can be applied.
      if (telemetry.salvaged_disk_result) rememberDiagnostic(outcome)
      if (!earlyDelivery && typeof validateOutput === 'function' && !toolsBusy(await guarded(inspect()))) {
        checkRunning()
        try {
          await validateOutput(parsed)
        } catch (validationError) {
          checkRunning()
          if (telemetry.repair_turns < limits.maxRepairTurns && typeof worker.continuePrompt === 'function'
            && !workerDiagnostics.processExited && !toolsBusy(await guarded(inspect()))) {
            telemetry.repair_turns++
            await publish()
            try {
              const repaired = await continueWhenIdle(injectionRepairPrompt(outputPath, record, validationError.message),
                '同会话确定性修复超时')
              outcome = await finishTruncated(repaired)
              if (outcome?.stopReason !== 'completed') {
                await guarded(inspect())
                rememberDiagnostic(outcome)
              }
            } catch (error) {
              checkRunning()
              telemetry.repair_error = sanitizeInjectionError(error.message)
              if (beforeStop === undefined) await guarded(inspect())
              rememberDiagnostic(null, error)
            }
            parsed = await readValidOutputJson(outputPath) ?? parsed
          }
        }
      }
      checkRunning()
      return parsed
    } catch (error) {
      signal.throwIfAborted()
      const disk = await readValidOutputJson(outputPath)
      signal.throwIfAborted()
      if (!outcome?.diagnostic && worker && !hardExpired && beforeStop === undefined && error.code !== 'INJECTION_NOT_IDLE') {
        let timer
        try {
          await guarded(Promise.race([inspect(), new Promise(resolve => { timer = setTimeout(resolve, 250) })]))
        } catch {} finally { clearTimeout(timer) }
      }
      signal.throwIfAborted()
      const diagnostic = rememberDiagnostic(outcome, error)
      if (hasEdits(disk)) {
        telemetry.salvaged_disk_result = true
        return disk
      }
      let message = sanitizeInjectionError(error?.message ?? String(error))
      if (diagnostic && diagnostic.kind !== 'stderr') {
        if (outcome?.stopReason === 'error' && message === '打桩生成结束：error') message = diagnostic.message
        else if (message.includes('未交付结果文件')) {
          const [title, ...detail] = diagnostic.message.split('；')
          message = [message.replace('打桩执行器已结束，但', `${title}，`), ...detail].join('；')
        } else if (!message.includes(diagnostic.message)) message = `${message}；${diagnostic.message}`
      }
      throw Object.assign(new Error(message, { cause: error }), { diagnostic, code: error?.code })
    } finally {
      clearTimeout(hardTimer)
      signal.removeEventListener('abort', abort)
      telemetry.finished_at = new Date().toISOString()
      await publish()
      await worker?.dispose?.()
    }
  }
}
