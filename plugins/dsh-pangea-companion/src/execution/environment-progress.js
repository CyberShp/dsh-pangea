// A progress ticket is a short-lived read capability scoped to one EnvironmentStore.
// Keep it off URLs and disk. Only emit fixed operation names, controller letters and
// counts here, never SSH payloads, errors, connection labels or packet markers.
const stores = new WeakMap()
const maxTickets = 64
const maxEvents = 160
const retention = 90_000
const probeCodes = new Set(['coverage', 'uploading', 'uploaded', 'listening', 'sending', 'sent', 'hit', 'skipped', 'cleaned', 'unconfirmed', 'zero', 'multiple', 'unique'])

function validate(id) {
  if (typeof id !== 'string' || !/^(?:[a-f\d]{32}|[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})$/i.test(id)) {
    throw Object.assign(new Error('无效的进度标识。'), { statusCode: 400 })
  }
}

export function readEnvironmentProgress(store, id) {
  validate(id)
  const item = stores.get(store)?.get(id)
  if (!item) return { state: 'missing', events: [] }
  const { state, events, cleanup } = item
  return { state, events: events.slice(), ...(cleanup && { cleanup }) }
}

export function beginEnvironmentProgress(store, id) {
  if (id === undefined) return
  validate(id)
  if (!stores.has(store)) stores.set(store, new Map())
  const entries = stores.get(store)
  if (entries.has(id)) throw Object.assign(new Error('进度标识已使用，请重新发起。'), { statusCode: 409 })
  if (entries.size >= maxTickets) {
    const expired = [...entries].find(([, entry]) => entry.state !== 'running')
    if (!expired) throw Object.assign(new Error('设备操作过多，请稍后再试。'), { statusCode: 409 })
    clearTimeout(expired[1].timer)
    entries.delete(expired[0])
  }
  const item = { state: 'running', events: [], seq: 0 }
  entries.set(id, item)
  const started = performance.now()
  function send(stage, message, done, total, cleanup, sourceIndex, details) {
    if (item.state !== 'running') return
    const event = { seq: ++item.seq, at: new Date().toISOString(), elapsedMs: Math.floor(performance.now() - started), stage, message }
    if (probeCodes.has(details?.code)) {
      event.code = details.code
      if (['A', 'B', 'C', 'D'].includes(details.controller)) event.controller = details.controller
      for (const key of ['arrayIndex', 'portIndex', 'frames', 'expected', 'listening', 'hitPorts']) {
        if (Number.isSafeInteger(details[key]) && details[key] >= 0) event[key] = details[key]
      }
    }
    if (total > 0) Object.assign(event, { done, total })
    if (cleanup) item.cleanup = event.cleanup = cleanup
    if (Number.isSafeInteger(sourceIndex) && sourceIndex > 0) event.sourceIndex = sourceIndex
    if (item.events.length === maxEvents) item.events.shift()
    item.events.push(event)
  }
  function finish(state, message) {
    if (item.state !== 'running') return
    send(state, message)
    item.state = state
    item.timer = setTimeout(() => entries.delete(id), retention)
    item.timer.unref()
  }
  return { send, finish }
}
