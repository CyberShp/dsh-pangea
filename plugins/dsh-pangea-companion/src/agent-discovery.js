// Provider availability is independent of model discovery, task lists and Run history.
export const agentReady = provider => provider?.registered === true && provider.available !== false
export const noAgents = '未检测到可用的外部 Agent。请确认当前用户可在终端运行 nga、codeagent 或 opencode，然后重新检测。'
const endpoint = '/api/pangea-companion/acp-settings'
const empty = []

// Read the registered providers on entry when the page has no authoritative
// snapshot of its own. Only an explicit retry asks Desktop to rescan local CLIs.
export function useAgentDiscovery(React, scope, { initial, auto = false, onResult } = {}) {
  const [state, setState] = React.useState({})
  const request = React.useRef(null)
  const read = async rediscover => {
    if (!scope) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setState({ scope, loading: true })
    const clock = typeof setTimeout === 'function' ? globalThis : window
    const timer = clock.setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setState({ scope, error: '读取外部 Agent 超时，请重新检测。' })
    }, 20000)
    controller.signal.addEventListener('abort', () => clock.clearTimeout(timer), { once: true })
    try {
      const response = await fetch(rediscover ? endpoint : endpoint + '?view=providers', {
        cache: 'no-store', signal: controller.signal,
        ...(rediscover && { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'rediscover' }) }),
      })
      const result = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok || result.status !== 'ok' || !Array.isArray(result.providers)) {
        throw new Error(result.error || '外部 Agent 列表读取失败，请重新检测。')
      }
      setState(onResult ? {} : { scope, providers: result.providers })
      onResult?.(result.providers)
    } catch (reason) {
      if (!controller.signal.aborted) setState({ scope, error: reason.message || '外部 Agent 列表读取失败，请重新检测。' })
    } finally {
      clock.clearTimeout(timer)
    }
  }
  React.useEffect(() => {
    if (scope && auto) void read(false)
    else setState(previous => previous.scope ? {} : previous)
    return () => request.current?.abort()
  }, [scope, auto])
  const current = state.scope === scope ? state : { loading: Boolean(scope && auto) }
  const providers = current.loading || current.error ? empty : current.providers ?? initial ?? empty
  const available = providers.some(agentReady)
  const invalid = providers.filter(p => p.resolution_status === 'invalid_provider')
  const unavailable = providers.some(p => p.resolution_status === 'invalid_settings')
    ? '无法读取 acp-runtime-v1.json，已停用外部 Agent。请检查文件及路径后重新检测。'
    : invalid.length ? invalid.map(p => p.label).join('、') + ' 配置无效，请检查 acp-runtime-v1.json 后重新检测。' : noAgents
  const message = current.loading ? '正在读取外部 Agent…' : current.error || (available ? '' : unavailable)
  return { providers, available, message, error: current.error, loading: Boolean(current.loading), refresh: () => read(true) }
}
