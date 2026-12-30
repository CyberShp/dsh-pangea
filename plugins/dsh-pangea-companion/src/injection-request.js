import { publishOperations } from './task-inbox.js'

export async function injectionRequest(input, signal) {
  const url = '/api/pangea-companion/fault-injection'
  const response = await fetch(input.action ? url : `${url}?${new URLSearchParams(input)}`, input.action
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : { signal })
  const value = await response.json()
  if (!response.ok || value.status === 'error') throw new Error(value.error || '打桩操作失败')
  return value
}

// Refresh only after the previous read has settled. A hidden page or a write
// cancels the outstanding read before it can overwrite a newer server reply.
export function useInjectionRead(React, { query, visible, reload, select, active, interval = 1000 }) {
  const key = JSON.stringify(query)
  const [snapshot, setSnapshot] = React.useState(null)
  const [retry, setRetry] = React.useState(0)
  const current = React.useRef(null)
  const publish = data => setSnapshot({ key, data, updated: new Date() })
  React.useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    const { signal } = controller
    current.current = controller
    let timer
    let running = Boolean(query.build_id)
    const read = async () => {
      if (signal.aborted) return
      try {
        const value = await injectionRequest(query, signal)
        if (signal.aborted) return
        const data = select(value)
        running = active(data)
        publish(data)
        // Forward only validated, visible reads. A hidden page has already
        // aborted its signal; an in-flight write must await its next read.
        if (query.view === 'overview') publishOperations('injection',query.cwd,query.data_root,data.tasks)
        if (!query.view && query.task_id && data?.id === query.task_id && data.run_id === query.run_id) {
          publishOperations('injection',query.cwd,query.data_root,[data],true)
        }
        if (query.view === 'pipeline-jobs' && Array.isArray(data)) {
          publishOperations('pipeline',query.cwd,query.data_root,[{
            id:query.task_id,run_id:query.run_id,build_id:query.build_id,state:data[0]?.state,
          }],true)
        }
        if (running) timer = setTimeout(read, typeof interval === 'function' ? interval(data) : interval)
      } catch (reason) {
        if (signal.aborted) return
        setSnapshot(prev => ({ ...(prev?.key === key ? prev : {}), key, error: reason.message || '读取失败' }))
        if (running) timer = setTimeout(read, 4000)
      }
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [key, visible, reload, retry])
  return {
    ...(snapshot?.key === key ? snapshot : {}),
    stop: () => current.current?.abort(),
    publish,
    retry: () => setRetry(count => count + 1),
  }
}
