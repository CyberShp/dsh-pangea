// PANGEA ACP · adapted from DeepSeek Harness 0.1.1-rc.2 and the PANGEA Desktop transport. See LICENSE.deepseek.
import { randomUUID } from "node:crypto"
import { Readable, Writable } from "node:stream"
import { ClientSideConnection, PROTOCOL_VERSION, ndJsonStream } from "@agentclientprotocol/sdk"
import { isScratchLocation, permissionLocations, rejectedPermission, verificationMcpServers, unsupportedVerificationMcp } from "./policy.js"
import { createToolLifecycleObserver } from "./tools.js"
import { acpStopReason, acpContentText, toAcpPrompt, estimatePromptTokensUpperBound, continuationOutputBudget, toError, launchError, sessionModels, applyRequestedSessionConfig } from "./protocol.js"

async function disposeAcpChild(child, graceMs) {
  if (!(child.pid > 0)) { await child.done.catch(() => {}); return }
  child.stdin?.end()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), graceMs)
  try {
    if (await child.waitForExit(controller.signal)) return
  } finally { clearTimeout(timer) }
  child.terminate()
  if (!await child.waitForExit()) throw new Error('ACP process exit is unconfirmed')
}

async function startAcpRun(request, spec) {
  if (request.signal.aborted) throw new Error("subagent request was aborted before the ACP child started");
  const verification = verificationMcpServers(request);
  const analysis = request.pangeaAnalysis;
  if (analysis !== void 0 && (!request.scratchDirectory || request.discoverOnly || request.pangeaVerificationMcp !== void 0)) {
    throw new Error("无效的分析扩展使用范围。");
  }
  let mcpServers = verification;
  // Never include resolved headers or stdio environment values in diagnostics.
  const hideMcpValues = () => analysis !== void 0 && mcpServers.some(server => server.env?.length || server.headers?.length);
  const id = request.resume?.taskId ?? randomUUID();
  let sessionId;
  let observedSession = false;
  let currentRequestId = null;
  let sessionLoading = false;
  const toolRequests = new Map();
  // Observe protocol evidence independently of diagnostics. The observer cannot
  // mutate transport payloads, delay a turn, or fail ACP execution.
  const emitSessionEvent = (type, details = {}) => {
    if (typeof request.onSessionEvent !== "function" || request.discoverOnly) return;
    try {
      const event = structuredClone({ type, at: new Date().toISOString(), agent_session_id: id,
        remote_session_id: sessionId ?? request.resume?.remoteSessionId ?? null,
        request_id: currentRequestId, ...details });
      Promise.resolve(request.onSessionEvent(event)).catch(() => {});
    } catch {}
  };
  let child;
  try {
    child = spec.spawn({
      argv: [spec.command, ...spec.args],
      windowsBatch: spec.windowsBatch,
      recoveryFence: spec.recoveryFence,
      cwd: spec.cwd,
      stdio: {
        stdin: "pipe",
        stdout: "pipe",
        stderr: { maxBytes: 8192 }
      },
      graceMs: spec.disposeGraceMs,
      env: spec.env
    });
  } catch (error) {
    emitSessionEvent("error", { stage: "spawn_process", error: { code: error?.code ?? null, message: toError(error).message } });
    throw launchError(error, { launchStage: "spawn_process" });
  }

  if (!child.stdin || !child.stdout) {
    await disposeAcpChild(child, spec.disposeEofGraceMs)
    throw new Error("ACP child must expose both protocol streams")
  }

  const spawnFailed = child.done.then(

    () => new Promise(() => {}),
    (err) => Promise.reject(launchError(err, { launchStage: "spawn_process" }))
  );
  spawnFailed.catch(() => {});
  let processDisposal;
  const disposeProcess = () => processDisposal ??= disposeAcpChild(child, spec.disposeEofGraceMs);
  const chunks = [];
  let pendingOutput = "";
  let currentTurnOutput = "";
  let boundedOutput = "";
  const retain = (text) => spec.diagnosticOutputLimit ? text.slice(-spec.diagnosticOutputLimit) : text;
  const diagnostics = { activeToolCount: 0, model: null, messageChunks: 0, toolCalls: 0, toolFailures: 0, toolOutput: "", errorCode: null, errorSummary: null };
  // Some peers periodically repeat the same metadata while a prompt is stuck.
  // Keep every update in the transcript. Only changes count as new activity.
  const metadata = new Map();
  const isProgress = update => {
    let value;
    switch (update.sessionUpdate) {
      case "usage_update": value = [update.used, update.size]; break;
      case "config_option_update": value = update.configOptions.map(option => [option.id, option.currentValue]); break;
      case "current_mode_update": value = update.currentModeId; break;
      case "current_model_update": value = update.currentModelId; break;
      default: return true;
    }
    const signature = JSON.stringify(value);
    if (metadata.get(update.sessionUpdate) === signature) return false;
    metadata.set(update.sessionUpdate, signature);
    return true;
  };
  let turnStartedAt = null;
  const startedAt = Date.now();
  const toolStarts = new Map();
  const toolKinds = new Map();
  const toolStatuses = new Map();
  // Terminal history belongs to the remote session, not the prompt window.
  // Keep only accepted statuses; transport-only evidence is not completion.
  const terminalToolStatuses = new Map();
  const toolLifecycle = createToolLifecycleObserver({ requestId: () => currentRequestId,
    sessionId: () => sessionId ?? request.resume?.remoteSessionId ?? null, replay: () => sessionLoading,
    toolStarts, toolStatuses, emit: emitSessionEvent });
  const emitDiagnostic = (stage) => {
    diagnostics.stage = stage;
    try { request.onDiagnostic?.({ ...diagnostics, toolLifecycle: toolLifecycle.snapshot(), durationMs: Date.now() - startedAt, processId: child.pid }); } catch {}
  };
  diagnostics.stopProofCapability = child.recoveryFenceStatus ?? { supported: process.platform !== "win32", method: process.platform === "win32" ? "unavailable" : "process-group", reason: process.platform === "win32" ? "Windows Job stop capability unavailable" : null };
  emitDiagnostic("spawn_process");
  diagnostics.processExited = false;
  diagnostics.outputTruncated = false;
  child.done.then(outcome => {
    Object.assign(diagnostics, { processExited: true, exitCode: outcome.exitCode, exitSignal: outcome.signal });
    emitSessionEvent("process_exit", { exit_code: outcome.exitCode, exit_signal: outcome.signal });
  }, error => {
    diagnostics.processExited = true;
    emitSessionEvent("process_exit", { error: { code: error?.code ?? null, message: toError(error).message } });
  });
  const observeModel = (options) => {
    const model = options?.find((option) => option.category === "model")?.currentValue;
    if (typeof model === "string") diagnostics.model = model;
  };
  const flags = { cancelled: false };
  const makeClient = (_agent) => ({
    sessionUpdate(params) {
      observedSession = true;
      const update = params.update;
      if (!sessionLoading && update.sessionUpdate === "tool_call") toolRequests.set(update.toolCallId, currentRequestId);
      emitSessionEvent("session_update", { remote_session_id: params.sessionId,
        request_id: update.toolCallId ? toolRequests.get(update.toolCallId) ?? currentRequestId : currentRequestId,
        replay: sessionLoading, update });
      // loadSession replays history, including tools whose final notification
      // was never published. Keep the transcript and SDK acceptance evidence,
      // but do not turn historical records into live execution or output.
      // Session load may publish the current usage after external compaction.
      if (update.sessionUpdate === "usage_update" && Number.isFinite(update.used) && Number.isFinite(update.size) && update.size > 0) diagnostics.contextUsage = { used: update.used, size: update.size, observedAt: Date.now() };
      if (sessionLoading) {
        if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") toolLifecycle.accept(params, update.status ?? "unknown");
        return Promise.resolve();
      }
      if (isProgress(update)) diagnostics.lastActivityAt = Date.now();
      if (turnStartedAt !== null && diagnostics.firstEventMs === null) diagnostics.firstEventMs = Date.now() - turnStartedAt;
      if (update.sessionUpdate === "config_option_update") observeModel(update.configOptions);
      if (update.sessionUpdate === "current_model_update" && typeof update.currentModelId === "string") diagnostics.model = update.currentModelId;
      if (update.sessionUpdate === "tool_call") diagnostics.toolCalls++;
      if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
        if (typeof update.kind === "string") toolKinds.set(update.toolCallId, update.kind.slice(0, 64));
        diagnostics.lastToolKind = toolKinds.get(update.toolCallId) ?? null;
        diagnostics.lastToolId = String(update.toolCallId ?? "").slice(0, 256);
        // tool_call_update is a partial update. Content/title-only updates
        // must not reopen a tool that already reported completed or failed.
        const terminalKey = JSON.stringify([params.sessionId, update.toolCallId]);
        const priorStatus = update.sessionUpdate === "tool_call_update"
          ? toolStatuses.get(update.toolCallId) ?? terminalToolStatuses.get(terminalKey) : void 0;
        const toolStatus = update.status ?? priorStatus ?? "unknown";
        if (["completed", "failed"].includes(toolStatus)) terminalToolStatuses.set(terminalKey, toolStatus);
        else terminalToolStatuses.delete(terminalKey);
        toolStatuses.set(update.toolCallId, toolStatus);
        diagnostics.lastToolStatus = String(toolStatus).slice(0, 64);
        diagnostics.lastToolName = String(update.title ?? diagnostics.lastToolName ?? update.toolCallId ?? "").slice(0, 256);
        if (update.sessionUpdate === "tool_call") toolStarts.set(update.toolCallId, Date.now());
        diagnostics.lastToolStartedAt = toolStarts.get(update.toolCallId) ?? null;
        if (["completed", "failed"].includes(toolStatus)) {
          diagnostics.lastToolFinishedAt = Date.now();
          diagnostics.lastToolDurationMs = diagnostics.lastToolStartedAt === null ? null : Date.now() - diagnostics.lastToolStartedAt;
          toolStarts.delete(update.toolCallId);
          toolKinds.delete(update.toolCallId);
        } else {
          if (!toolStarts.has(update.toolCallId)) toolStarts.set(update.toolCallId, Date.now());
          diagnostics.lastToolFinishedAt = null; diagnostics.lastToolDurationMs = null;
        }
        diagnostics.activeToolCount = toolStarts.size;
        toolLifecycle.accept(params, toolStatus);
        emitDiagnostic("tool_event");
        for (const item of update.content ?? []) if (item.type === "content" && item.content?.type === "text") diagnostics.toolOutput = (diagnostics.toolOutput + item.content.text).slice(-8192);
      }
      if ((update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") && update.status === "failed") diagnostics.toolFailures++;
      if (update.sessionUpdate === "agent_message_chunk") {
        diagnostics.messageChunks++;
        const text = acpContentText(update.content);
        if (spec.diagnosticOutputLimit && currentTurnOutput.length + text.length > spec.diagnosticOutputLimit) diagnostics.outputTruncated = true;
        if (spec.diagnosticOutputLimit) boundedOutput = retain(boundedOutput + text);
        else chunks.push(text);
        pendingOutput = retain(pendingOutput + text);
        currentTurnOutput = retain(currentTurnOutput + text);
      }
      return Promise.resolve();
    },
    async requestPermission(params) {
      observedSession = true;
      const permissionRequestId = toolRequests.get(params.toolCall.toolCallId) ?? currentRequestId;
      const respond = (outcome) => {
        emitSessionEvent("permission", { remote_session_id: params.sessionId,
          request_id: permissionRequestId, request: params, outcome });
        return { outcome };
      };
      const deny = async () => {
        const outcome = rejectedPermission(params.options);
        if (outcome.outcome === "cancelled" && !flags.cancelled && !request.signal.aborted) {
          // No one-shot rejection was offered. Cancel the turn explicitly instead
          // of leaving an agent waiting for a selected permission indefinitely.
          emitDiagnostic("permission_cancel_requested");
          await _agent.cancel({ sessionId: params.sessionId });
        }
        return respond(outcome);
      };
      if (flags.cancelled || request.signal.aborted) return respond({ outcome: "cancelled" });
      if (!request.discoverOnly && spec.permission === "allow") {
        const constrained = request.scratchDirectory !== void 0 && ["edit", "delete", "move"].includes(params.toolCall.kind);
        if (constrained) {
          const locations = permissionLocations(params.toolCall, spec.codeagentPermissionInput === true);
          const allowed = params.options.some((o) => o.kind === "allow_once") && Array.isArray(locations) && locations.length > 0 && (await Promise.all(locations.map((location) => isScratchLocation(request.scratchDirectory, location?.path)))).every(Boolean);
          diagnostics.lastPermissionKind = params.toolCall.kind;
          diagnostics.lastPermissionPaths = Array.isArray(locations) ? locations.map((location) => location?.path) : [];
          diagnostics.lastPermissionDecision = allowed ? "allow_once" : "reject";
          emitDiagnostic("file_permission");
          if (flags.cancelled || request.signal.aborted) return respond({ outcome: "cancelled" });
          if (!allowed) return deny();
        }
        const allow = params.options.find((o) => o.kind === "allow_once" || (!constrained && o.kind === "allow_always"));
        if (allow !== void 0) return respond({ outcome: "selected", optionId: allow.optionId });
      }
      return flags.cancelled || request.signal.aborted ? respond({ outcome: "cancelled" }) : deny();
    }
  });
  // Some CLIs emit a session error outside the SDK's standard update union,
  // then still return end_turn. Observe only this session's error envelope.
  const observeSessionError = (error) => {
    if (!error || !diagnostics.promptPending || sessionLoading) return;
    const text = typeof error === "string" ? error : error.data?.message ?? error.message ?? error.name;
    if (typeof text !== "string" && error.code == null) return;
    emitSessionEvent("session.error", { error: { code: error.code == null ? null : String(error.code).slice(0, 128),
      message: typeof text === "string" ? text.slice(0, 8192) : String(error.code).slice(0, 128) } });
  };
  const transport = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout));
  const conn = new ClientSideConnection(makeClient, { writable: transport.writable,
    readable: transport.readable.pipeThrough(new TransformStream({ transform(message, controller) {
      toolLifecycle.receive(message);
      // The SDK does not recognize these extension notifications. Consume
      // them here to keep their raw payloads out of its error logger.
      const envelope = message?.method === "session/update" ? message.params?.update : message?.params;
      if (message?.id == null && (message?.method === "session.error" || message?.method === "session/error" ||
        (message?.method === "session/update" && ["session.error", "session_error"].includes(envelope?.sessionUpdate)))) {
        if (sessionId && message.params?.sessionId === sessionId) observeSessionError(envelope?.error ?? envelope?.properties?.error ?? envelope);
        return;
      }
      controller.enqueue(message);
    } })) });
  let modelCatalog;
  let signalCancelSettled;
  const cancelSettled = new Promise((resolve) => {
    signalCancelSettled = resolve;
  });
  const requestCancel = () => {
    if (flags.cancelled) return;
    flags.cancelled = true;
    signalCancelSettled();

    if (sessionId !== void 0) conn.cancel({ sessionId }).catch(() => {});
  };
  const onAbort = () => {
    requestCancel();
  };
  request.signal.addEventListener("abort", onAbort, { once: true });
  if (request.signal.aborted) requestCancel();
  const collectOutput = () => spec.diagnosticOutputLimit ? [{ type: "text", text: boundedOutput }] : chunks.length ? [{ type: "text", text: chunks.join("") }] : [];
  const collectTurnOutput = () => currentTurnOutput ? [{ type: "text", text: currentTurnOutput }] : [];
  try {
    await Promise.race([
      (async () => {
        emitDiagnostic("acp_initialize");
        const initialized = await conn.initialize({
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {}
        });
        diagnostics.agentVersion = typeof initialized.agentInfo?.version === "string" ? initialized.agentInfo.version.slice(0, 128) : null;
        diagnostics.canLoadSession = initialized.agentCapabilities?.loadSession === true;
        if (analysis !== void 0) {
          const { analysisMcpServers } = spec;
          if (!analysisMcpServers) throw new Error("ACP analysis extension policy is unavailable");
          mcpServers = analysisMcpServers(analysis, initialized.agentCapabilities?.mcpCapabilities);
          request.signal.throwIfAborted();
        }
        emitDiagnostic(request.resume ? "session_load" : "session_new");
        let session;
        if (request.resume) {
          if (!diagnostics.canLoadSession) throw new Error("执行器未声明支持恢复原 ACP 会话；保留原任务，不创建替代会话");
          sessionLoading = true;
          try { session = await conn.loadSession({ sessionId: request.resume.remoteSessionId, cwd: spec.cwd, mcpServers }); }
          finally { sessionLoading = false; }
          if (session.sessionId && session.sessionId !== request.resume.remoteSessionId) throw new Error("ACP 返回了其他会话，拒绝替换原绑定");
          sessionId = request.resume.remoteSessionId;
        } else {
          try {
            session = await conn.newSession({ cwd: spec.cwd, mcpServers });
          } catch (error) {
            if (!verification.length || flags.cancelled || request.signal.aborted || observedSession ||
              sessionId !== void 0 || !unsupportedVerificationMcp(error)) throw error;
            // Same child, before the first prompt. Never retry a load or a tool call.
            diagnostics.verificationMcpFallback = true;
            session = await conn.newSession({ cwd: spec.cwd, mcpServers: [] });
          }
          sessionId = Reflect.get(session, "sessionId");
          if (typeof sessionId !== "string") throw new Error("ACP child published without a session id");
        }
        if (!request.discoverOnly) request.claim(sessionId);
        emitDiagnostic("models_received");
        diagnostics.model = typeof session.models?.currentModelId === "string" ? session.models.currentModelId : null;
        observeModel(session.configOptions);
        modelCatalog = sessionModels(session);
        diagnostics.model = await applyRequestedSessionConfig(conn, sessionId, session,
          request.agentOptions, Boolean(request.resume), verification.length ? diagnostics : undefined);
        emitSessionEvent("session_bound", { resumed: Boolean(request.resume),
          can_load_session: diagnostics.canLoadSession, agent_version: diagnostics.agentVersion, model: diagnostics.model });
        if (!request.resume && !request.discoverOnly && !request.deferPrompt) {
          // Require durable identity binding before the very first business action.
          await request.beforeFirstPrompt?.({ id, remoteSessionId: sessionId, processId: child.pid });
        }
        request.signal.throwIfAborted();
        request.admit();
        if (flags.cancelled) throw new Error("subagent cancelled before the ACP session started");
      })(),
      spawnFailed,
      cancelSettled.then(() => {
        throw new Error("subagent cancelled before the ACP session started");
      })
    ]);
  } catch (error) {
    request.signal.removeEventListener("abort", onAbort);
    await disposeProcess();
    const failure = hideMcpValues() ? new Error("分析会话启动失败，请检查执行器及 MCP 服务配置。") :
      flags.cancelled ? toError(request.signal.reason ?? error) : toError(error);
    if (!flags.cancelled && spec.providerName === 'pangea-opencode' && diagnostics.stage === 'acp_initialize'
      && /database is locked|SQLITE_BUSY/i.test(child.collected?.stderr?.readFrom(0).text ?? '')) {
      failure.code = 'OPENCODE_DATABASE_LOCKED'
      failure.message = 'OpenCode 初始化时本地数据库被占用，未发出本次模型请求。'
    }
    emitSessionEvent("error", { stage: diagnostics.stage, error: { code: failure.code ?? null, message: failure.message } });
    throw launchError(failure, { launchStage: diagnostics.stage, diagnostics: { ...diagnostics, durationMs: Date.now() - startedAt }, stderrSummary: hideMcpValues() ? "" : child.collected?.stderr?.readFrom(0).text });
  }

  if (sessionId === void 0) throw new Error("unreachable: ACP startup fulfilled without a session id");
  const remoteSessionId = sessionId;
  if (request.discoverOnly) {
    request.signal.removeEventListener("abort", onAbort);
    await disposeProcess();
    return { ...modelCatalog, diagnostics: { ...diagnostics, durationMs: Date.now() - startedAt } };
  }
  const runPrompt = async (prompt) => {
    const requestId = randomUUID();
    currentRequestId = requestId;
    let responseReceived = false, outcome;
    diagnostics.lastActivityAt = Date.now();
    diagnostics.promptPending = true;
    diagnostics.protocolStopReason = null;
    currentTurnOutput = "";
    turnStartedAt = Date.now();
    diagnostics.firstEventMs = null;
    diagnostics.turnDurationMs = null;
    metadata.clear();
    toolStarts.clear();
    toolKinds.clear();
    toolStatuses.clear();
    toolLifecycle.reset();
    diagnostics.activeToolCount = 0;
    diagnostics.lastToolKind = null;
    diagnostics.lastToolName = null;
    diagnostics.lastToolStartedAt = null;
    diagnostics.lastToolFinishedAt = null;
    diagnostics.lastToolDurationMs = null;
    diagnostics.lastToolId = null;
    diagnostics.lastToolStatus = null;
    diagnostics.toolOutput = "";
    diagnostics.errorCode = null;
    diagnostics.errorSummary = null;
    try {
      const execute = async () => {
        const acpPrompt = toAcpPrompt(prompt);
        emitSessionEvent("prompt", { request_id: requestId, prompt: acpPrompt });
        const promptResult = await conn.prompt({ sessionId: remoteSessionId, prompt: acpPrompt });
        responseReceived = true;
        diagnostics.protocolStopReason = promptResult.stopReason;
        const meta = promptResult._meta;
        observeSessionError(meta?.session?.error ?? meta?.sessionError ?? meta?.["session.error"]);
        const finish = meta?.finish ?? meta?.finishReason ?? meta?.finish_reason;
        const length = ["length", "max_tokens", "max-tokens"].includes(finish);
        emitSessionEvent("turn_end", { request_id: requestId, stop_reason: acpStopReason(promptResult.stopReason),
          protocol_stop_reason: promptResult.stopReason, response_received: true, ...(length ? { finish_reason: "length" } : {}) });
        return {
          output: collectTurnOutput(),
          stopReason: acpStopReason(promptResult.stopReason),
          protocolStopReason: promptResult.stopReason
        };
      };
      let exitGraceTimer = null;
      const childExited = child.done.then(async (exitOutcome) => {
        await Promise.race([
          conn.closed,
          new Promise((resolveGrace) => { exitGraceTimer = setTimeout(resolveGrace, 250); })
        ]);
        throw new Error(`ACP child exited before completing session/prompt (exitCode=${exitOutcome.exitCode ?? "unknown"}, signal=${exitOutcome.signal ?? "none"})`);
      });
      childExited.catch(() => {});
      try {
        outcome = await Promise.race([execute(), childExited, cancelSettled.then(() => ({
          output: collectTurnOutput(),
          stopReason: "aborted"
        }))]);
      } finally {
        if (exitGraceTimer !== null) clearTimeout(exitGraceTimer);
      }
      return outcome;
    } catch (error) {

      if (flags.cancelled) return outcome = {
        output: collectTurnOutput(),
        stopReason: "aborted"
      };
      diagnostics.errorCode = error?.code == null ? null : String(error.code).slice(0, 128);
      const rawMessage = hideMcpValues() ? "ACP request failed with protected MCP settings" : toError(error).message;
      let exited = diagnostics.processExited, exitCode = diagnostics.exitCode, exitSignal = diagnostics.exitSignal;
      if (!exited && error?.code == null && !rawMessage.includes("exitCode=")) {
        let exitWaitTimer = null;
        try {
          const settled = await Promise.race([
            child.done.then((exitOutcome) => ({ exited: true, exitCode: exitOutcome.exitCode ?? null, exitSignal: exitOutcome.signal ?? null })),
            new Promise((resolveWait) => { exitWaitTimer = setTimeout(() => resolveWait(null), 150); })
          ]);
          if (settled) {
            exited = true;
            exitCode = settled.exitCode;
            exitSignal = settled.exitSignal;
          }
        } finally {
          if (exitWaitTimer !== null) clearTimeout(exitWaitTimer);
        }
      }
      const exitSuffix = exited && !rawMessage.includes("exitCode=")
        ? ` (exitCode=${exitCode ?? "unknown"}, signal=${exitSignal ?? "none"})`
        : "";
      diagnostics.errorSummary = `${rawMessage}${exitSuffix}`.slice(0, 8192);
      emitSessionEvent("error", { request_id: requestId, stage: "session_prompt", error: { code: diagnostics.errorCode, message: diagnostics.errorSummary } });
      try {
        spec.onError?.(toError(error), "error");
      } catch {}
      return outcome = {
        output: collectTurnOutput(),
        stopReason: "error"
      };
    } finally {
      diagnostics.promptPending = false; diagnostics.turnDurationMs = Date.now() - turnStartedAt;
      if (!responseReceived) emitSessionEvent("turn_end", { request_id: requestId,
        stop_reason: outcome?.stopReason ?? "error", protocol_stop_reason: null, response_received: false });
      const lifecycle = toolLifecycle.snapshot();
      if (lifecycle.unclosed_count || lifecycle.unaccepted_tool_events || lifecycle.validation_error_count || lifecycle.observer_error_count) {
        emitSessionEvent("tool_lifecycle", { request_id: requestId, tool_lifecycle: lifecycle });
      }
    }
  };
  let turn = request.resume || request.deferPrompt ? Promise.resolve({ output: [], stopReason: "completed" }) : runPrompt(request.prompt);
  const result = turn;
  let continuing = false;
  let disposal;
  let recoveryQuiescence;
  let recoveryStarted = false;
  return {
    id,
    remoteSessionId,
    readDiagnostics() {
      const stderr = hideMcpValues() ? undefined : child.collected?.stderr?.readFrom(0);
      return { ...diagnostics, toolLifecycle: toolLifecycle.snapshot(), stderrSummary: stderr?.text ?? "", stderrBytes: stderr?.nextOffset ?? 0, stderrTruncated: stderr?.lossy ?? false };
    },
    launch: spec.launch,
    processId: child.pid,
    readOutput() {
      const output = pendingOutput;
      pendingOutput = "";
      return output;
    },
    async cancelTurn() {
      // session/cancel is a notification, not proof of cancellation. Only the
      // original prompt response can confirm that the turn has ended.
      const pending = turn;
      await conn.cancel({ sessionId: remoteSessionId });
      const outcome = await pending;
      return { confirmed: Boolean(outcome.protocolStopReason) && !flags.cancelled, outcome };
    },
    continuePrompt(prompt) {
      if (disposal && !recoveryStarted) return Promise.reject(new Error("ACP worker has been disposed"));
      if (continuing || diagnostics.promptPending) return Promise.reject(Object.assign(
        new Error("ACP turn already in flight"), {code: "ACP_CONTINUATION_NOT_IDLE"}));
      continuing = true;
      if (recoveryStarted) { continuing = false; return Promise.reject(new Error("ACP worker stopped for recovery; restore the original session before continuing")); }
      // Preserve the last successful turn as the chain head when admission
      // rejects. Otherwise one blocked continue would poison later resumes
      // after tools finally report a terminal status.
      const prior = turn;
      const attempt = prior.then(() => {
        if (recoveryStarted) throw new Error("ACP worker stopped for recovery; restore the original session before continuing");
        if (flags.cancelled) return { output: collectOutput(), stopReason: "aborted" };
        // end_turn alone does not prove the worker is idle. A host that
        // continues while tools still lack a terminal status can interrupt
        // live reads and blow the next prompt past the model input limit.
        const lifecycle = toolLifecycle.snapshot();
        const activeTools = diagnostics.activeToolCount ?? 0;
        if (lifecycle.unclosed_count > 0 || activeTools > 0 || lifecycle.unaccepted_tool_events > 0 || lifecycle.validation_error_count > 0 || lifecycle.observer_error_count > 0) {
          emitSessionEvent("continuation_rejected", {
            reason: "unclosed_tools",
            unclosed_count: lifecycle.unclosed_count,
            active_tool_count: activeTools,
            tool_lifecycle: lifecycle
          });
          throw Object.assign(
            new Error(`ACP turn is not idle for continuation; ${lifecycle.unclosed_count || activeTools} tool(s) still lack a terminal status`),
            { code: "ACP_CONTINUATION_NOT_IDLE" }
          );
        }
        const usage = diagnostics.contextUsage;
        const promptTokenUpperBound = estimatePromptTokensUpperBound(prompt);
        const outputBudget = usage ? continuationOutputBudget(usage.size) : null;
        if (usage && usage.used + promptTokenUpperBound + outputBudget >= usage.size) {
          emitSessionEvent("continuation_rejected", { reason: "context_headroom", used: usage.used, size: usage.size,
            prompt_token_upper_bound: promptTokenUpperBound, output_budget_tokens: outputBudget });
          throw Object.assign(new Error("ContextOverflowError: insufficient context headroom; compact the original session before continuation"), { name: "ContextOverflowError", code: "ACP_CONTEXT_LIMIT" });
        }
        request.admit();
        return runPrompt(prompt);
      });
      turn = attempt.catch((error) => {
        if (["ACP_CONTINUATION_NOT_IDLE", "ACP_CONTEXT_LIMIT"].includes(error?.code)) return prior;
        throw error;
      });
      return attempt.finally(() => { continuing = false; });
    },
    stopExecution() { return this.quiesceForRecovery({ explicitStop: true }); },
    quiesceForRecovery({ explicitStop = false } = {}) {
      if (recoveryQuiescence) return recoveryQuiescence;
      // Neither an empty tool input nor a root PID exit proves execution has
      // stopped. This capability requires a real normal prompt response and
      // the owned subprocess seam's awaited whole-tree exit proof.
      if (!explicitStop && (diagnostics.promptPending !== false || diagnostics.protocolStopReason !== "end_turn" || (flags.cancelled && !recoveryStarted))) {
        return Promise.resolve({ confirmed: false, processTreeStopped: false });
      }
      recoveryStarted = true;
      const attempt = (async () => {
        flags.cancelled = true;
        // On Windows the legacy waitForExit path only fences the root PID.
        // Require launch-time Job containment and its kernel membership proof.
        let proofFailure;
        if (process.platform === "win32") {
          try {
            const proof = await child.quiesceForRecovery?.();
            if (proof?.confirmed !== true || proof.processTreeStopped !== true) proofFailure = proof?.reason || "Windows Job stop capability unavailable or inspection failed";
          } catch (error) { proofFailure = String(error?.message ?? error) || "Windows Job stop inspection failed"; }
        }
        // Proof failure is not permission to abandon our owned child. Always
        // perform exact-handle cleanup, without treating root exit as proof.
        request.signal.removeEventListener("abort", onAbort);
        disposal ??= disposeProcess();
        await disposal;
        if (proofFailure) {
          diagnostics.stopProofFailure = proofFailure;
          emitDiagnostic("stop_unconfirmed");
          return { confirmed: false, processTreeStopped: false, reason: proofFailure };
        }
        diagnostics.stopProofFailure = null;
        diagnostics.processTreeStopped = true;
        emitSessionEvent("worker_quiesced", { reason: "missing_tool_terminal", process_tree_stopped: true,
          tool_lifecycle: toolLifecycle.snapshot() });
        return { confirmed: true, processTreeStopped: true };
      })();
      recoveryQuiescence = attempt;
      // A failed proof can be checked again by explicit stop; it never
      // authorizes another prompt on this possibly interrupted handle.
      const retryable = () => { if (recoveryQuiescence === attempt) recoveryQuiescence = void 0; };
      attempt.then(proof => { if (!proof.confirmed) retryable(); }, retryable);
      return attempt;
    },
    localAgent: void 0,
    result,
    dispose() {
      if (disposal !== void 0) return disposal;
      request.signal.removeEventListener("abort", onAbort);
      requestCancel();
      disposal = disposeProcess();
      return disposal;
    }
  };
}

export { startAcpRun }
