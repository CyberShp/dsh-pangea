// Optional in both Cordis generations. A missing ACP service must not prevent
// opening existing workspaces or using native local agents. Only ctx.get can
// look up optional services in a Cordis plugin context without hard injection.
export function acpService(runtime) {
  return typeof runtime?.get === 'function' ? runtime.get('pangeaAcp') : runtime?.pangeaAcp
}

export function requireAcpService(runtime) {
  const service = acpService(runtime)
  if (typeof service?.start !== 'function') throw new Error('外部 Agent 服务不可用，请检查 dsh-pangea-acp 插件')
  return service
}

// Unlike analysis/asset readiness handshakes, a verification, learning or
// injection prompt can perform real work immediately. Persist its binding
// before the first send. A resumed worker may have no initial prompt, so its
// returned handle also observes the same single write before continuation.
export function bindAcpSession(ownerSessionId, onStarted, signal) {
  let saved
  return ({ id, remoteSessionId }) => {
    saved ??= (async () => {
      signal.throwIfAborted()
      await onStarted?.({
        owner_session_id: ownerSessionId,
        agent_session_id: String(id),
        remote_session_id: remoteSessionId ?? null,
      })
      signal.throwIfAborted()
    })()
    return saved
  }
}
