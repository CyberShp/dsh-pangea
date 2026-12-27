import path from 'node:path'
import { createHash } from 'node:crypto'
import { appendFile, lstat, mkdir, open, readFile, readdir, realpath, stat } from 'node:fs/promises'
import { buildExecutionTimeline, timelineEvent } from './execution-timeline.js'
import { writeTaskStoreFile } from './task-store.js'

const MAX_EVENT_BYTES = 256 * 1024
const MAX_PAGE_BYTES = 1024 * 1024
const MAX_BATCH_EVENTS = 64
const MAX_BATCH_BYTES = 1024 * 1024
const pendingBatches = new Map()
const queues = new Map()
const recordingErrors = new Map()
// Process-local, timing-only cache. A restart rebuilds from the durable log in
// bounded batches. No transcript content or partial line is retained here.
const timelineCaches = new Map()
const TIMELINE_READ_BUDGET = 2 * 1024 * 1024
const TIMELINE_EVENT_LIMIT = 50000
export function isAgentSessionPathInside(root, value, pathApi = path) {
  // Windows realpath may change drive/directory casing. Use the platform's
  // path semantics while retaining case-sensitive comparisons on POSIX.
  const relative = pathApi.relative(root, value)
  return relative === '' || relative !== '..' && !relative.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(relative)
}
const inside = isAgentSessionPathInside

async function recordedPath(file) {
  try { return await realpath(file) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    // ENOENT can also mean a dangling symlink. Do not let a later append
    // follow that link and create a file outside the checked directory.
    const entry = await lstat(file).catch(cause => { if (cause.code === 'ENOENT') return null; throw cause })
    if (entry) throw new Error('Agent 会话路径包含无法解析的链接')
    const parent = path.dirname(file)
    if (parent === file) throw error
    return path.join(await recordedPath(parent), path.basename(file))
  }
}
const present = value => typeof value === 'string' && value.length > 0
const sessionTimestamp = session => {
  for (const value of [session.updated_at, session.created_at]) {
    const timestamp = typeof value === 'string' && value.trim() ? Date.parse(value) : NaN
    if (Number.isFinite(timestamp)) return timestamp
  }
  return -Infinity
}
const safeRunId = value => {
  if (!present(value) || value === '.' || value === '..' || /[\\/\0]/.test(value)) throw new Error('无效 run_id')
  return value
}
const sessionKey = meta => {
  if (!present(meta.provider) || !(present(meta.remote_session_id) || present(meta.agent_session_id))) throw new Error('Agent 会话缺少执行器或身份')
  return createHash('sha256').update(JSON.stringify([meta.provider, meta.remote_session_id || `${meta.owner_instance_id || 'legacy'}:${meta.agent_session_id}`])).digest('hex')
}
const serial = (key, operation) => {
  const result = (queues.get(key) || Promise.resolve()).then(operation)
  const pending = result.catch(() => {})
  queues.set(key, pending)
  void pending.finally(() => { if (queues.get(key) === pending) queues.delete(key) })
  return result
}

// Preserve protocol structure and command/output details. Bound individual
// records explicitly; never silently pretend omitted content was recorded.
function compactEvent(value) {
  let budget = MAX_EVENT_BYTES / 2, truncated = false
  const visit = (item, depth = 0, key = '') => {
    if (/^(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password)$/i.test(key)) return '[redacted]'
    if (depth > 16 || budget <= 0) { truncated = true; return '[truncated]' }
    if (typeof item === 'string') {
      let text = item.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/=._~-]+/gi, '$1 [redacted]')
        .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|password)(["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1$2[redacted]')
      if (Buffer.byteLength(text) > budget) { text = Buffer.from(text).subarray(0, Math.max(0, budget)).toString('utf8'); truncated = true }
      budget -= Buffer.byteLength(text)
      return text
    }
    if (item === null || typeof item === 'boolean' || typeof item === 'number') { budget -= 16; return item }
    if (Array.isArray(item)) { if (item.length > 500) truncated = true; return item.slice(0, 500).map(part => visit(part, depth + 1)) }
    if (item && typeof item === 'object') {
      const entries = Object.entries(item)
      if (entries.length > 200) truncated = true
      return Object.fromEntries(entries.slice(0, 200).map(([name, child]) => [name.slice(0, 200), visit(child, depth + 1, name)]))
    }
    return null
  }
  const event = visit(value)
  const bytes = Buffer.byteLength(JSON.stringify(event))
  if (bytes > MAX_EVENT_BYTES) return { bytes: MAX_EVENT_BYTES,
    event: { type: value.type || 'unknown', truncated: true, content: '[event exceeded recording limit]' } }
  return { bytes, event: { ...event, ...(truncated ? { truncated: true } : {}) } }
}

async function boundedJson(file, limit = 4 * 1024 * 1024) {
  try {
    if ((await stat(file)).size > limit) throw new Error('Agent 会话索引超过读取上限')
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

// The Run queue owns one writer. A rejected append can still have written
// any byte prefix, including the whole batch. Inspect only that bounded tail.
async function logBoundary(file) {
  const handle = await open(file, 'r').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!handle) return { size: 0 }
  try {
    const before = await handle.stat()
    if (before.size) {
      const last = Buffer.alloc(1)
      const read = await handle.read(last, 0, 1, before.size - 1)
      if (read.bytesRead !== 1 || last[0] !== 10) throw new Error('会话日志尾行不完整，已保留原文件并停止追加')
    }
    return before
  } finally { await handle.close() }
}

async function appendBatch(file, before, bytes, checkPath) {
  let position = 0
  for (let attempt = 0; attempt < 2; attempt++) {
    try { await appendFile(file, bytes.subarray(position)); return }
    catch (error) {
      await checkPath()
      const handle = await open(file, 'r').catch(cause => {
        if (cause.code !== 'ENOENT' || before.ino !== undefined || position) throw error
        return null
      })
      if (handle) {
        try {
          const after = await handle.stat()
          const length = after.size - before.size
          if ((before.ino !== undefined && (before.ino !== after.ino || before.dev !== after.dev)) ||
              length < position || length > bytes.length) throw error
          if (length) {
            const tail = Buffer.alloc(length)
            const read = await handle.read(tail, 0, length, before.size)
            if (read.bytesRead !== length || !tail.equals(bytes.subarray(0, length))) throw error
          }
          if (length === bytes.length) return
          position = length
        } finally { await handle.close() }
      }
      if (attempt) throw error
    }
  }
}

function sessionIndex(old, value, meta, root) {
  const { session_id: id, run_id: runId, at } = value
  const supported = old.transcript_available === true || value.type !== 'host_event'
  const hasContent = old.has_transcript_content === true || value.type === 'prompt' || value.type === 'permission'
    || value.type === 'session_update' && /(?:message|thought)_chunk|tool_call/.test(value.update?.sessionUpdate || value.update?.type || '')
  const current = { ...old, schema_version: 1, run_id: runId, session_id: id, created_at: old.created_at || at, updated_at: at || old.updated_at,
    event_count: (old.event_count || 0) + 1, transcript_available: supported, history_status: supported ? 'recorded' : 'metadata_only',
    has_transcript_content: hasContent,
    recording_error: recordingErrors.get(root) || old.recording_error || null,
    history_message: old.history_replay_skipped ? old.history_message : supported ? null : '执行器未提供会话事件，仅记录宿主摘要；没有可还原的 Agent 正文。',
    truncated: Boolean(old.truncated || value.truncated), status: old.status || 'ready' }
  for (const key of ['agent_session_id', 'remote_session_id', 'provider', 'role', 'stage', 'unit_id', 'attempt_id', 'owner_session_id']) {
    if (meta[key] != null) current[key] = meta[key]
  }
  if (meta.model != null) current.requested_model = meta.model
  if (present(value.model)) { current.model = value.model; current.model_source = 'agent' }
  else if (current.model_source !== 'agent' && meta.model != null) { current.model = meta.model; current.model_source = 'requested' }
  current.action_ids = [...new Set([...(old.action_ids || []), meta.action_id].filter(Boolean))]
  if (value.type === 'prompt') current.status = 'running'
  if (value.type === 'turn_end') current.status = value.response_received === false ? 'unconfirmed'
    : value.protocol_stop_reason === 'cancelled' ? 'paused' : 'idle'
  if (value.type === 'error') current.status = 'error'
  if (value.type === 'process_exit') current.status = 'exited'
  if (value.type === 'host_event' && /paused|attention/.test(value.stage || '')) current.status = 'paused'
  if (value.type === 'host_event' && value.stage === 'source_first_action_settled') current.status = value.validation === 'valid' ? 'completed' : 'idle'
  const update = value.update || {}
  if (update.toolCallId && !value.replay) current.last_tool_id = update.toolCallId
  if (update.status && !value.replay) current.last_tool_status = update.status
  if (value.last_tool_id) current.last_tool_id = value.last_tool_id
  if (value.last_tool_status) current.last_tool_status = value.last_tool_status
  return current
}

// A crash between appending complete lines and renaming the index leaves a
// bounded, unindexed tail. Rebuild only that suffix before deciding to skip
// OpenCode history replay. No content is copied back into the log.
async function reconcileIndex(file, size, index, id, runId, meta, root) {
  const mark = index.log_position
  // Older indexes did not pair a byte offset with their event count.
  // On the first write after an upgrade, skip exactly the lines accounted
  // for in the published count, then adopt any remaining complete lines.
  const anchored = !!mark && mark.events === index.event_count
  let skip = anchored ? 0 : index.event_count || 0
  const start = anchored ? mark.bytes : 0
  if (start === size) return index
  if (!Number.isSafeInteger(start) || start < 0 || start > size) {
    throw new Error('会话日志和索引的偏移不符，已保留原文件')
  }
  const handle = await open(file, 'r')
  try {
    // Older writers did not assign byte-based sequence numbers. Validate
    // identity on each complete line, tracking the cursor from bytes alone.
    let pending = Buffer.alloc(0), oversized = false
    for (let offset = start; offset < size;) {
      const part = Buffer.alloc(Math.min(MAX_EVENT_BYTES, size - offset))
      const { bytesRead } = await handle.read(part, 0, part.length, offset)
      if (!bytesRead) throw new Error('会话记录未读完')
      offset += bytesRead
      const data = Buffer.concat([pending, part.subarray(0, bytesRead)])
      let pos = 0, next
      while ((next = data.indexOf(10, pos)) !== -1) {
        if (skip > 0) skip--
        else if (oversized || next - pos > MAX_BATCH_BYTES) {
          index = { ...index, truncated: true, recording_error: '会话索引恢复时跳过超长记录' }
        } else {
          const event = JSON.parse(data.subarray(pos, next).toString('utf8'))
          if (event.run_id !== runId || event.session_id !== id) throw new Error('会话记录身份不符，已保留原文件')
          index = sessionIndex(index, event, { provider: meta.provider, remote_session_id: meta.remote_session_id,
            agent_session_id: meta.agent_session_id, action_id: event.action_id }, root)
        }
        pos = next + 1
        oversized = false
      }
      oversized ||= data.length - pos > MAX_BATCH_BYTES
      pending = oversized ? Buffer.alloc(0) : data.subarray(pos)
    }
    if (pending.length || oversized || skip > 0) throw new Error('会话记录尾部不完整')
    return index
  } finally { await handle.close() }
}

export class AgentSessionStore {
  constructor({ dataRoot, runId }) {
    this.dataRoot = path.resolve(dataRoot)
    this.runId = safeRunId(runId)
    this.runRoot = path.join(this.dataRoot, 'runs', this.runId)
    this.root = path.join(this.runRoot, 'agent-sessions')
    this.replayHistoryExists = new Map()
  }

  async safePath(file, { create = false } = {}) {
    // Check real paths as well as lexical paths; a symlink must not turn this
    // read-only API into an arbitrary local-file reader.
    const dataRoot = await realpath(this.dataRoot)
    const runRoot = await realpath(this.runRoot)
    if (path.relative(path.join(dataRoot, 'runs', this.runId), runRoot) !== '') throw new Error('Agent 会话目录越出当前 Run')
    const root = await recordedPath(this.root)
    if (!inside(runRoot, root)) throw new Error('Agent 会话目录越出当前 Run')
    if (create) await mkdir(root, { recursive: true })
    const target = await recordedPath(file)
    if (!inside(root, target)) throw new Error('Agent 会话文件越出当前 Run')
    return target
  }

  async append(meta, value) {
    meta = { ...meta }
    const { event, bytes } = compactEvent(value)
    if (!present(event.at)) event.at = new Date().toISOString()
    const id = sessionKey(meta)
    // Drain only already queued notifications. No timer or extra flush is
    // needed for a lone event. The existing Run queue remains the read barrier.
    let batch = pendingBatches.get(this.root)
    if (!batch || batch.count >= MAX_BATCH_EVENTS || batch.bytes + bytes > MAX_BATCH_BYTES) {
      batch = { count: 0, bytes: 0, sessions: new Map() }
      pendingBatches.set(this.root, batch)
      batch.done = serial(this.root, async () => {
        if (pendingBatches.get(this.root) === batch) pendingBatches.delete(this.root)
        for (const [sessionId, group] of batch.sessions) {
          try { await this.#appendSession(sessionId, group.items) }
          catch (error) { recordingErrors.set(this.root, error.message); group.error = error }
        }
      })
    }
    let group = batch.sessions.get(id)
    if (!group) batch.sessions.set(id, group = { items: [] })
    const item = { meta, value: event, replayHistoryExists: this.replayHistoryExists }
    group.items.push(item)
    batch.count++
    batch.bytes += bytes
    await batch.done
    if (group.error) throw group.error
    return item.result
  }

  async #appendSession(id, items) {
    const metaPath = await this.safePath(path.join(this.root, `${id}.json`), { create: true })
    const eventPath = await this.safePath(path.join(this.root, `${id}.jsonl`))
    const initial = await boundedJson(metaPath) || {}
    if (initial.run_id && (initial.run_id !== this.runId || initial.session_id !== id)) throw new Error('Agent 会话身份不一致')
    const before = await logBoundary(eventPath)
    let old = await reconcileIndex(eventPath, before.size, initial, id, this.runId, items[0].meta, this.root)
    let offset = before.size
    const lines = []
    for (const item of items) {
      const { meta, value, replayHistoryExists } = item
      if (value.replay === true) {
        if (!replayHistoryExists.has(id)) replayHistoryExists.set(id, old.has_transcript_content === true)
        if (replayHistoryExists.get(id)) {
          item.result = old
          if (!old.history_replay_skipped) old = { ...old, history_replay_skipped: true,
            history_message: '保留已有采集记录；恢复回放未重复写入，不保证覆盖此前全部历史。' }
          continue
        }
      }
      // session/load emits replay before session_bound. Reset the per-load
      // decision only when that load has finished, never per repeated chunk.
      if (value.type === 'session_bound') replayHistoryExists.delete(id)
      const at = value.at
      const event = { ...value, action_id: meta.action_id ?? value.action_id, execution_id: meta.execution_id ?? value.execution_id,
        run_id: this.runId, session_id: id, seq: offset + 1, at }
      const current = sessionIndex(old, event, meta, this.root)
      const line = `${JSON.stringify(event)}\n`
      lines.push(line)
      offset += Buffer.byteLength(line)
      current.log_position = { bytes: offset, events: current.event_count }
      item.result = current
      old = current
    }
    if (lines.length) await appendBatch(eventPath, before, Buffer.from(lines.join('')), async () => {
      if (await this.safePath(path.join(this.root, `${id}.jsonl`)) !== eventPath) throw new Error('会话日志路径已变更')
    })
    if (old === initial) return
    // Publishing is a separate operation. Never replay JSONL on an index fault.
    old.log_position = { bytes: offset, events: old.event_count }
    const snapshot = JSON.stringify(old)
    try { await writeTaskStoreFile(metaPath, snapshot) }
    catch (error) {
      if (await this.safePath(path.join(this.root, `${id}.json`)) !== metaPath) throw error
      const observed = JSON.stringify(await boundedJson(metaPath) || {})
      if (observed === snapshot) return
      if (observed !== JSON.stringify(initial)) throw error
      await writeTaskStoreFile(metaPath, snapshot)
    }
  }

  async legacySessions() {
    const read = async filename => {
      const file = path.join(this.runRoot, filename)
      const canonical = await recordedPath(file)
      const root = await realpath(this.runRoot)
      if (!inside(root, canonical)) throw new Error('Agent 会话来源越出当前 Run')
      return boundedJson(canonical)
    }
    const [bindings, progress] = await Promise.all([read('acp-workers.json'), read('progress.json')])
    if (bindings?.runId && bindings.runId !== this.runId || progress?.run_id && progress.run_id !== this.runId) throw new Error('Agent 会话来源与 Run 不一致')
    const actions = Object.entries(progress?.actions || {})
    return Object.entries(bindings?.workers || {}).map(([id, value]) => {
      const matched = actions.filter(([, action]) => action.task_id === id)
      const action = matched.at(-1)?.[1] || {}
      const meta = { provider: value.providerId || 'unknown', agent_session_id: id, remote_session_id: value.remoteSessionId || null }
      return { ...meta, session_id: sessionKey(meta), run_id: this.runId, model: value.agentModel || null,
        role: action.role || null, stage: action.stage || null, unit_id: action.unit_id || null,
        action_ids: matched.map(([key]) => key), status: value.blocked ? 'paused' : value.inflight ? 'running' : action.status || 'unknown',
        event_count: 0, transcript_available: false, history_status: 'metadata_only',
        history_message: '此会话创建时未记录正文，仅保留身份与执行摘要。', recording_error: null, truncated: false }
    })
  }

  async list() {
    await this.safePath(this.root)
    await queues.get(this.root)
    let files
    try { files = await readdir(this.root) } catch (error) { if (error.code !== 'ENOENT') throw error; files = [] }
    const items = [], errors = []
    for (const name of files.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).slice(0, 2000)) {
      try {
        const value = await boundedJson(await this.safePath(path.join(this.root, name)))
        if (value?.run_id !== this.runId || `${value.session_id}.json` !== name) throw new Error('会话身份不一致')
        items.push(value)
      } catch (error) { errors.push(error.message) }
    }
    // If the first index rename never happened, project the committed
    // lines in memory. Browsing is read-only and never publishes an index.
    const names = new Set(files)
    for (const name of files.filter(name => /^[a-f0-9]{64}\.jsonl$/.test(name) && !names.has(name.slice(0, -1)))
      .slice(0, 2000 - items.length)) {
      try {
        const file = await this.safePath(path.join(this.root, name))
        const { size } = await logBoundary(file)
        if (!size) continue
        if (size > 2 * MAX_BATCH_BYTES) throw new Error('缺少索引的会话超过只读补建上限')
        const id = name.slice(0, 64)
        const projected = await reconcileIndex(file, size, {}, id, this.runId, {}, this.root)
        if (projected.session_id === id) items.push(projected)
      } catch (error) { errors.push(error.message) }
    }
    const seen = new Set(items.map(item => item.session_id))
    try { for (const item of await this.legacySessions()) if (!seen.has(item.session_id)) items.push(item) }
    catch (error) { errors.push(error.message) }
    return { status: 'ok', run_id: this.runId, items: items.sort((a, b) => {
      const left = sessionTimestamp(a), right = sessionTimestamp(b)
      return left === right ? a.session_id.localeCompare(b.session_id) : left > right ? -1 : 1
    }), total: items.length,
      recording_error: recordingErrors.get(this.root) || errors.join('；') || null, truncated: files.length > 4000 }
  }

  async timeline(progress = {}, { now = Date.now(), maxBytes = TIMELINE_READ_BUDGET } = {}) {
    return serial(`timeline:${this.root}`, async () => {
      const listing = await this.list(), histories = [], diagnostics = []
      const root = await this.safePath(this.root)
      let cache = timelineCaches.get(root)
      if (!cache) {
        cache = { sessions: new Map(), next: 0, eventCount: 0 }
        timelineCaches.set(root, cache)
      }
      // LRU is per run, so thousands of sessions in one run cannot evict each
      // other and force every unchanged poll to scan them from byte zero.
      timelineCaches.delete(root); timelineCaches.set(root, cache)
      while (timelineCaches.size > 8) timelineCaches.delete(timelineCaches.keys().next().value)
      let remaining = Math.min(TIMELINE_READ_BUDGET, Math.max(0, Number(maxBytes) || 0)), bytesReadTotal = 0, validationBytes = 0
      if (listing.recording_error) diagnostics.push(listing.recording_error)
      if (listing.truncated) diagnostics.push('会话列表已限量，时间线不是完整历史。')
      const ordered = [...listing.items.slice(cache.next), ...listing.items.slice(0, cache.next)]
      // A partial record at EOF needs a writer, not another immediate read.
      // Only a bounded scan that made progress may request fast continuation.
      let lastRead = null, remainingBytes = 0, advancedBytes = 0
      for (const session of ordered) {
        let state = cache.sessions.get(session.session_id), handle
        if (!session.event_count) { histories.push({ session_id: session.session_id, events: [], complete: false }); continue }
        try {
          handle = await open(await this.safePath(path.join(this.root, `${session.session_id}.jsonl`)), 'r')
          const info = await handle.stat(), identity = `${info.dev}:${info.ino}`, signature = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`
          const fingerprint = async (offset, length) => {
            const buffer = Buffer.alloc(length)
            const { bytesRead } = await handle.read(buffer, 0, length, offset)
            remaining -= bytesRead; bytesReadTotal += bytesRead; validationBytes += bytesRead
            return createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex')
          }
          let rewritten = false
          if (state && state.identity === identity && info.size > state.size && state.prefix && state.anchor) {
            // A file may be truncated and regrown between polls without an
            // inode change. Validate both ends of the committed prefix before
            // trusting its offset. Cache only fingerprints, never transcript.
            if (remaining < state.prefix.length + state.anchor.length + 256) {
              remainingBytes += info.size - state.offset
              histories.push({ session_id: session.session_id, events: state.events, complete: false, pending: true })
              continue
            }
            rewritten = await fingerprint(0, state.prefix.length) !== state.prefix.hash
              || await fingerprint(state.anchor.offset, state.anchor.length) !== state.anchor.hash
          }
          if (!state || rewritten || state.identity !== identity || info.size < state.size
            || info.size === state.size && state.signature !== signature) {
            cache.eventCount -= state?.events.length ?? 0
            state = { identity, size: info.size, signature, offset: 0, scannedSignature: null, events: [], damaged: false, skipping: false, complete: false }
            cache.sessions.set(session.session_id, state)
          }
          state.size = info.size; state.signature = signature
          if (state.scannedSignature !== signature && remaining > 256) {
            const previousOffset = state.offset
            let offset = previousOffset, pending = Buffer.alloc(0)
            const end = Math.min(info.size, offset + remaining - 256)
            while (offset < end) {
              const chunk = Buffer.alloc(Math.min(64 * 1024, end - offset))
              const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset)
              if (!bytesRead) break
              offset += bytesRead; remaining -= bytesRead; bytesReadTotal += bytesRead; lastRead = session.session_id
              const buffer = Buffer.concat([pending, chunk.subarray(0, bytesRead)])
              let begin = 0
              for (let newline; (newline = buffer.indexOf(10, begin)) >= 0; begin = newline + 1) {
                state.offset += newline + 1 - begin
                if (state.skipping || newline - begin > MAX_EVENT_BYTES) { state.damaged = true; state.skipping = false; continue }
                try {
                  const event = JSON.parse(buffer.subarray(begin, newline).toString('utf8'))
                  if (event.run_id !== this.runId || event.session_id !== session.session_id) throw new Error('事件身份不一致')
                  const projected = timelineEvent(event)
                  if (projected) {
                    if (cache.eventCount < TIMELINE_EVENT_LIMIT) { state.events.push(projected); cache.eventCount++ }
                    else state.damaged = true
                  }
                } catch { state.damaged = true }
              }
              pending = buffer.subarray(begin)
              if (pending.length > MAX_EVENT_BYTES) {
                state.offset += pending.length; pending = Buffer.alloc(0); state.skipping = true; state.damaged = true
              }
            }
            if (state.offset > 0) {
              const length = Math.min(128, state.offset)
              state.prefix = { length, hash: await fingerprint(0, length) }
              state.anchor = { offset: state.offset - length, length, hash: await fingerprint(state.offset - length, length) }
            }
            advancedBytes += state.offset - previousOffset
            state.scannedSignature = offset === info.size ? signature : null
            state.complete = offset === info.size && state.offset === info.size && !state.skipping && !state.damaged
          }
          // Any appended bytes not yet scanned invalidate the previous complete flag.
          const complete = state.complete && state.scannedSignature === signature
          const pending = state.scannedSignature !== signature && state.offset < info.size
          if (pending) remainingBytes += info.size - state.offset
          histories.push({ session_id: session.session_id, events: state.events, complete, pending })
          if (!complete && (!pending || state.damaged)) diagnostics.push('会话记录存在损坏、缺失或未完成写入，无法确认部分执行边界。')
        } catch (error) {
          histories.push({ session_id: session.session_id, events: [], complete: false })
          diagnostics.push(`会话时间线不可读取：${error.message}`)
        } finally { await handle?.close() }
      }
      // Fairly continue the next session after exhausting the shared byte budget.
      if (lastRead !== null && listing.items.length) cache.next = (listing.items.findIndex(item => item.session_id === lastRead) + 1) % listing.items.length
      const visible = new Set(listing.items.map(item => item.session_id))
      for (const [id, state] of cache.sessions) if (!visible.has(id)) { cache.eventCount -= state.events.length; cache.sessions.delete(id) }
      const pending = remainingBytes > 0 && advancedBytes > 0
      if (!pending && remainingBytes) {
        for (const history of histories) history.pending = false
        diagnostics.push('本次未能读完新的会话事件，稍后再试。')
      }
      return { ...buildExecutionTimeline({ progress, sessions: listing.items, histories, now, diagnostics }),
        projection_read: { bytes_read: bytesReadTotal, validation_bytes: validationBytes, byte_budget: TIMELINE_READ_BUDGET,
          pending, remaining_bytes: remainingBytes } }
    })
  }

  async flush() { await queues.get(this.root) }

  async read(sessionId, { cursor = 0, limit = 100 } = {}) {
    if (!/^[a-f0-9]{64}$/.test(sessionId || '')) throw new Error('无效 session_id')
    const latest = cursor === 'latest', earlier = typeof cursor === 'string' && cursor.startsWith('before:')
    const offset = latest ? 0 : earlier && /^before:\d+$/.test(cursor) ? Number(cursor.slice(7)) : earlier ? NaN : Number(cursor)
    const count = Number(limit)
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(count) || count < 1 || count > 200) throw new Error('无效会话分页参数')
    const listing = await this.list(), session = listing.items.find(item => item.session_id === sessionId)
    if (!session) throw new Error('Agent 会话不属于当前 Run')
    const result = { status: 'ok', run_id: this.runId, session, events: [], next_cursor: offset, has_more: false,
      history_cursor: offset, has_history: offset > 0,
      history_status: session.history_status, recording_error: listing.recording_error }
    if (!session.event_count) return result
    const file = await this.safePath(path.join(this.root, `${sessionId}.jsonl`))
    const handle = await open(file, 'r')
    try {
      const { size } = await handle.stat()
      if (offset > size) throw new Error('会话游标超出记录范围')
      if (offset > 0) {
        const before = Buffer.alloc(1); await handle.read(before, 0, 1, offset - 1)
        if (before[0] !== 10) throw new Error('会话游标不在记录边界')
      }
      let start = offset, buffer
      if (latest || earlier) {
        // The extra record budget locates the first complete boundary and
        // excludes an in-progress tail. Returned page bytes still stay within
        // MAX_PAGE_BYTES; reading an entire growing transcript is unnecessary.
        const boundary = latest ? size : offset
        const scanStart = Math.max(0, boundary - MAX_PAGE_BYTES - MAX_EVENT_BYTES - 1)
        const scanned = Buffer.alloc(boundary - scanStart)
        const { bytesRead } = await handle.read(scanned, 0, scanned.length, scanStart)
        const completeEnd = bytesRead > 0 ? scanned.lastIndexOf(10, bytesRead - 1) + 1 : 0
        let begin = completeEnd, records = 0
        while (begin > 0 && records < count) {
          const previous = begin > 1 ? scanned.lastIndexOf(10, begin - 2) : -1
          const candidate = previous + 1
          if ((candidate === 0 && scanStart > 0) || completeEnd - candidate > MAX_PAGE_BYTES) break
          begin = candidate
          records++
        }
        start = scanStart + begin
        if (!records) {
          // Do not advance a live cursor past any incomplete/unread record.
          // Valid recorded events fit in the bounded scan; an oversized or
          // damaged tail is surfaced rather than silently skipped.
          start = boundary === 0 || scanStart === 0 ? 0 : offset
          if (boundary > 0) result.recording_error = '会话尾部尚未写完或记录超过读取上限'
        }
        buffer = scanned.subarray(begin, completeEnd)
      } else {
        buffer = Buffer.alloc(Math.min(MAX_PAGE_BYTES, size - start))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
        buffer = buffer.subarray(0, bytesRead)
      }
      let begin = 0
      while (begin < buffer.length && result.events.length < count) {
        const end = buffer.indexOf(10, begin)
        if (end < 0) break // A concurrently appended partial record is retried.
        try {
          const event = JSON.parse(buffer.subarray(begin, end).toString('utf8'))
          if (event.run_id !== this.runId || event.session_id !== sessionId) throw new Error('事件身份不一致')
          result.events.push(event)
        } catch (error) {
          result.recording_error = `会话记录损坏：${error.message}`
          result.events.push({ type: 'recording_error', seq: start + begin + 1, at: null, message: result.recording_error })
        }
        begin = end + 1
      }
      result.next_cursor = start + begin
      result.history_cursor = start
      result.has_history = start > 0
      result.has_more = result.next_cursor < size
      if (buffer.length > 0 && begin === 0) result.recording_error = '会话尾部尚未写完或记录超过读取上限'
      return result
    } finally { await handle.close() }
  }
}

export function createAgentSessionRecorder(options) {
  const store = new AgentSessionStore(options)
  return { store, record: (meta, event) => store.append(meta, event).catch(() => null), flush: () => store.flush() }
}
