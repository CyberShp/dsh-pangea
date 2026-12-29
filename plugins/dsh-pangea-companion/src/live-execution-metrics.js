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

// Only normalized ACP categories are public. Tool IDs are kept in memory
// solely to match partial updates. Neither titles nor inputs are persisted.
const categories = new Map([
  ['read', '读取资料'], ['search', '检索资料'], ['edit', '编辑文件'], ['execute', '执行工具'],
  ['fetch', '获取资料'], ['move', '移动文件'], ['delete', '删除文件'],
])
const statuses = new Map([['pending', '排队中'], ['in_progress', '进行中'], ['failed', '失败'], ['completed', '完成']])

export function executionClock(startedAt, now = Date.now) {
  const start = Date.parse(startedAt)
  const offsets = {}
  const metrics = { schema_version: 1, started_at: startedAt, offsets_ms: offsets }
  const mark = (key, stamp = now()) => {
    if (Number.isFinite(stamp) && offsets.finished == null) offsets[key] ??= Math.max(0, stamp - start)
  }
  const pending = new Map()
  const tools = new Map()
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
    offsets.last_event = Math.max(0, now() - start)
    if (!['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) return
    mark('first_tool')
    const id = update.toolCallId
    const done = ['completed', 'failed'].includes(update.status)
    const kind = categories.has(update.kind) ? update.kind : tools.get(id) || 'other'
    if (update.sessionUpdate === 'tool_call') metrics.tool_count = (metrics.tool_count || 0) + 1
    metrics.last_tool = { kind, status: statuses.has(update.status) ? update.status : 'unknown' }
    if (id && !done) {
      tools.set(id, kind)
      if (tools.size > 128) tools.delete(tools.keys().next().value)
    } else tools.delete(id)
    if (!id || offsets.input_read_end != null) return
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
    message = o.first_event == null ? '提示已发出，等待执行器响应' : '执行器已响应，尚未发出设备业务请求'
  }
  if (metrics.last_tool) {
    const { kind, status } = metrics.last_tool
    const count = metrics.tool_count ? '已调用工具 ' + metrics.tool_count + ' 次，' : ''
    message += ' · ' + count + '最近一次' + (categories.get(kind) || '工具调用') + (statuses.get(status) || '已上报')
  }
  const stamp = delta => new Date(Date.parse(metrics.started_at) + delta).toISOString()
  return { at: stamp(offset), phase: 'running', state: 'running', message,
    ...(Number.isFinite(o.last_event) ? { last_response_at: stamp(o.last_event) } : {}) }
}
