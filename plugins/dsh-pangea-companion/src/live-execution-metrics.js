// Offsets are relative to the task clock. Missing events are unknown, never
// rounded to zero. Do not persist raw ACP payloads, prompts, paths or tool IDs.
const inputFile = /(?:^|[\\/\s"'`])(?:input\.json|case-(?:references|\d+(?:-skill)?)\.(?:json|md))(?=$|[\s"'`])/i
function readsInput(update) {
  if (update.kind === 'execute') {
    const command = update.rawInput?.command ?? update.title
    return typeof command === 'string' && /^\s*(?:cat|head|tail|Get-Content|type)\s/i.test(command) &&
      !/[;&|><]/.test(command) && inputFile.test(command)
  }
  if (update.kind !== 'read') return false
  return [update.title, update.rawInput?.path, update.rawInput?.filePath, update.rawInput?.filepath, update.rawInput?.file_path,
    ...(Array.isArray(update.locations) ? update.locations.map(row => row?.path) : [])]
    .some(value => typeof value === 'string' && inputFile.test(value))
}

export function executionClock(startedAt, now = Date.now) {
  const start = Date.parse(startedAt)
  const offsets = {}
  const metrics = { schema_version: 1, started_at: startedAt, offsets_ms: offsets }
  const mark = (key, stamp = now()) => {
    if (Number.isFinite(stamp) && offsets.finished == null) offsets[key] ??= Math.max(0, stamp - start)
  }
  const pending = new Map()
  let readId
  function event({ type, replay, update, error }) {
    if (replay || offsets.worker_end != null || offsets.finished != null) return
    if (type === 'session_bound') mark('session_ready')
    if (type === 'prompt') {
      mark('prompt_sent')
      // Repairs share the same process. Its exit must be timed from the
      // last turn, never across a second prompt and its inference time.
      delete offsets.last_turn_end
    }
    if (type === 'turn_end' && offsets.prompt_sent != null) mark('last_turn_end')
    if (type === 'process_exit' && !error) mark('process_exit')
    if (type !== 'session_update' || offsets.prompt_sent == null || !update) return
    mark('first_event')
    if (!['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) return
    mark('first_tool')
    const id = update.toolCallId
    if (!id || offsets.input_read_end != null) return
    const done = ['completed', 'failed'].includes(update.status)
    // Some ACP clients send the filename only in a later partial update.
    if (!readId) {
      if (update.sessionUpdate === 'tool_call') pending.set(id, { at: now(), kind: update.kind })
      const call = pending.get(id)
      if (call && readsInput({ ...update, kind: update.kind ?? call.kind })) {
        readId = id
        mark('input_read_start', call.at)
        pending.clear()
      }
      if (done) pending.delete(id)
    }
    if (readId === id && done) {
      mark('input_read_end')
      metrics.input_read_status = update.status
    }
  }
  function receipt(row) {
    if (row.phase !== 'worker' || !['exec', 'interactive', 'bg-start', 'http'].includes(row.kind)
        || offsets.first_receipt != null || offsets.first_request == null) return
    const at = Date.parse(row.at)
    mark('first_receipt', Number.isFinite(at) ? at : now())
    metrics.first_receipt_blocked = Boolean(row.blocked)
  }
  return { metrics, mark, event, receipt }
}

// Describe only the wait observed by the host. Silence is not proof that the
// model is reasoning, or that a tool has finished reading its input.
export function executionWait(metrics) {
  if (!metrics) return
  const o = metrics.offsets_ms
  if (o.worker_start == null || o.worker_end != null || o.first_request != null) return
  let offset = o.worker_start
  let message = '等待执行器发出首条业务请求'
  if (o.input_read_end != null) {
    offset = o.input_read_end
    message = metrics.input_read_status === 'failed' ? '读取输入资料失败，等待执行器处理' : '首次输入读取已结束，等待首条业务请求'
  } else if (o.input_read_start != null) {
    offset = o.input_read_start
    message = '正在读取输入资料'
  } else if (o.prompt_sent != null) {
    offset = o.prompt_sent
    message = o.first_event == null ? '提示已发出，等待执行器响应' : '已收到执行器响应，等待首条业务请求'
  }
  return { at: new Date(Date.parse(metrics.started_at) + offset).toISOString(), phase: 'running', state: 'running', message }
}
