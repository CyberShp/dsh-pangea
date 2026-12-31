import { currentRollback } from './verification-activity.js'
import { publishOperations } from './task-inbox.js'
const endpoints = {
  live: '/api/pangea-companion/live-verification',
  injection: '/api/pangea-companion/fault-injection',
}
const empty = Object.freeze([])
const active = task => ['preflight', 'running', 'preparing', 'generating', 'validating', 'composing', 'pushing'].includes(task?.status)
const inProgress = task => active(task) || active(task.latest_rollback) || active(task.latest_attempt) || active(task.latest_build)

// Each feed schedules its own next request only after settlement. A slow Git
// checkout must not hold up device receipts, or start overlapping reads.
function subscribe(url, select, interval, publish) {
  const controller = new AbortController()
  const { signal } = controller
  let timer, previous, failed = false
  async function read() {
    let delay
    try {
      const response = await fetch(url, { signal, cache: 'no-store' })
      if (!response.ok) throw new Error()
      const payload = await response.json()
      if (signal.aborted) return
      if (payload.status && payload.status !== 'ok') throw new Error()
      const data = select(payload)
      const signature = JSON.stringify(data)
      if (failed || signature !== previous) publish(data)
      previous = signature
      failed = false
      delay = interval(data)
    } catch {
      if (signal.aborted) return
      if (!failed) publish(null)
      failed = true
      delay = 3500
    }
    if (delay && !signal.aborted) timer = setTimeout(read, delay)
  }
  void read()
  return () => { controller.abort(); clearTimeout(timer) }
}

function useFeed(React, { url, identity = url, enabled, revision, select, interval, error, onData }) {
  const [state, setState] = React.useState(null)
  React.useEffect(() => {
    // Forget a previous scope even when switching back before the next reply.
    setState(old => old?.identity === identity ? old : null)
    if (!enabled) return
    return subscribe(url, select, interval, data => {
      if (data) { setState({ identity, data }); onData?.(data) }
      else setState(old => ({ identity, data: old?.identity === identity ? old.data : undefined, error }))
    })
  }, [url, identity, enabled, revision, select, interval, error])
  return state?.identity === identity ? state : null
}

function summaryRows({ tasks }) {
  if (!Array.isArray(tasks)) throw new Error()
  // A corrupt archive without an ID cannot be selected or subscribed to.
  return tasks.filter(task => typeof task?.id === 'string' && task.id)
}
const summaryDelay = rows => rows.some(inProgress) ? 1500 : 12000
const receiptDelay = () => 3000
const once = () => 0

function activityRequest(scope, { key, kind, task, build }, revision) {
  const { id, run_id } = task
  if (kind === 'injection' && !build) {
    build = active(task.latest_attempt) ? task.latest_attempt : active(task.latest_build) ? task.latest_build
      : task.latest_attempt || task.latest_build || task.latest_pushed_build
  }
  const buildId = kind === 'injection' ? build?.build_id || '' : ''
  const undo = kind === 'injection' && currentRollback(task)
  const query = kind === 'live' ? { verify_id: id } : { run_id, task_id: id, build_id: buildId, ...(undo && { rollback_id: undo.build_id }) }
  const url = endpoints[kind] + '?' + scope + new URLSearchParams({ view: 'activity', ...query })
  const running = active(task) || active(build) || active(undo)
  // The terminal change supersedes a pending read even for a retry that kept
  // its build ID. An unchanged completed record needs no further polling.
  const identity = JSON.stringify([url, run_id])
  const version = JSON.stringify([identity, running ? 'active' : [task.status, task.updated_at,
    build?.status, build?.updated_at, undo?.status, undo?.updated_at, task.verified_count, task.passed_count, task.infra_error_count]])
  return { key, url, identity, version, revision, running, select: ({ activity }) => {
    if (!activity || (activity.rollback_id || '') !== (undo?.build_id || '') || activity.id !== id || (activity.run_id ?? '') !== (run_id ?? '') ||
        (activity.build_id ?? '') !== buildId || !Array.isArray(activity.groups) ||
        !activity.groups.every(group => Array.isArray(group) && group.every(row => row && typeof row === 'object'))) throw new Error()
    return activity
  } }
}

function reconcile(entry, request) {
  if (entry?.version === request.version) return entry
  // The summary may arrive before the final receipt. Keep settled events,
  // never an obsolete running command, and never reuse a prior retry's data.
  const snapshot = entry?.result.data
  if (!snapshot || entry.identity !== request.identity || !entry.running || request.running) return
  const groups = snapshot.groups.map(rows => rows.filter(row => row.state !== 'running' && !row.current))
  return { version: request.version, identity: request.identity, running: false,
    result: { data: { ...snapshot, groups }, loading: true } }
}

function useActivities(React, requested, enabled) {
  const readers = React.useRef(new Map())
  const [cache, setCache] = React.useState(new Map())
  // Reconcile by identity, not list position. Changing the selected record
  // leaves reads for other active tasks (and their animation state) intact.
  React.useEffect(() => {
    const current = readers.current
    for (const [key, reader] of current) {
      const next = requested.get(key)
      if (enabled && reader.version === next?.version && reader.revision === next.revision) continue
      reader.stop()
      current.delete(key)
    }
    if ([...cache].some(([key, entry]) => requested.get(key)?.version !== entry.version)) {
      setCache(old => {
        const next = new Map()
        for (const [key, request] of requested) {
          const entry = reconcile(old.get(key), request)
          if (entry) next.set(key, entry)
        }
        return next
      })
    }
    if (!enabled) return
    for (const [key, request] of requested) {
      if (current.has(key)) continue
      const { url, identity, version, revision, running, select } = request
      const stop = subscribe(url, select, () => running ? 1000 : 0, data => {
        setCache(old => {
          const prior = old.get(key)
          const result = data ? { data } : {
            error: '操作记录同步中断', data: prior?.version === version ? prior.result.data : undefined,
          }
          return new Map(old).set(key, { identity, version, running, result })
        })
      })
      current.set(key, { version, revision, stop })
    }
  })
  React.useEffect(() => () => {
    for (const reader of readers.current.values()) reader.stop()
    readers.current.clear()
  }, [])
  const visible = new Map()
  for (const [key, request] of requested) {
    const entry = reconcile(cache.get(key), request)
    visible.set(key, entry?.result || { loading: enabled })
  }
  return visible
}

function useReadOptions(React, { cwd, dataRoot, visible = true, reload = 0 }) {
  const [manual, setManual] = React.useState(0)
  const refresh = React.useCallback(() => setManual(n => n + 1), [])
  const [foreground, setForeground] = React.useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  React.useEffect(() => {
    const onChange = () => setForeground(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', onChange)
    onChange()
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  const enabled = visible && foreground
  const revision = JSON.stringify([reload, manual])
  const params = new URLSearchParams()
  if (cwd) params.set('cwd', cwd)
  if (dataRoot) params.set('data_root', dataRoot)
  const scope = params.size ? params.toString() + '&' : ''
  return { scope, enabled, revision, refresh }
}

export function useDeskData(React, options) {
  const { kind, watch } = options
  const { scope, enabled: foreground, revision, refresh } = useReadOptions(React, options)
  const valid = kind === 'live' || kind === 'injection'
  const enabled = valid && foreground
  const url = valid ? endpoints[kind] + '?' + scope + 'view=' + (kind === 'live' ? 'summary' : 'overview') : ''
  const summary = useFeed(React, { url, enabled, revision, select: summaryRows, interval: summaryDelay,
    onData: rows => publishOperations(kind,options.cwd,options.dataRoot,rows),
    error: kind === 'live' ? '核验任务同步中断' : '打桩任务同步中断' })
  const rows = summary?.data || empty
  const live = kind === 'live' ? rows : empty
  const injection = kind === 'injection' ? rows : empty
  const requested = new Map()
  for (const item of watch(live, injection)) {
    if (!rows.length || item.kind !== kind || item.task.status === 'unreadable' || (kind === 'injection' && !item.task.run_id)) continue
    requested.set(item.key, activityRequest(scope, item, revision))
  }
  const activities = useActivities(React, requested, enabled)
  return { live, injection, loading: enabled && !summary,
    errors: summary?.error ? { [kind]: summary.error } : {}, activities, refresh }
}

export function useDeskReceipts(React, options) {
  const { task, running = active(task) } = options
  const { scope, enabled: foreground, revision, refresh } = useReadOptions(React, options)
  const id = task?.id, runId = task?.run_id ?? ''
  const valid = typeof id === 'string' && Boolean(id) && task.status !== 'unreadable'
  const url = valid ? endpoints.live + '?' + scope + new URLSearchParams({ view: 'receipts', verify_id: id, scene: '1' }) : ''
  const enabled = Boolean(options.enabled && foreground && url)
  const select = React.useCallback(payload => {
    const rows = payload.receipts
    if (payload.status !== 'ok' || payload.id !== id || (payload.run_id ?? '') !== runId ||
        !Array.isArray(rows) || !rows.every(row => row && typeof row === 'object' && !Array.isArray(row) &&
          (row.session_id == null || row.session_id === id))) throw new Error()
    return { rows, scene: payload.scene }
  }, [id, runId])
  const feed = useFeed(React, { url, enabled, revision: JSON.stringify([revision, Boolean(running)]), select,
    identity: JSON.stringify([url, runId]), interval: running ? receiptDelay : once, error: '命令回执同步中断' })
  return { scope, foreground, rows: feed?.data?.rows || empty, scene: feed?.data?.scene, loading: enabled && !feed, error: feed?.error, refresh }
}

// Only the case open on the live desk needs learning material. Keep source
// excerpts out of the task list and the multi-task activity stream.
export function useDeskPlan(React, { task, scope, enabled, running }) {
  const id = task?.id
  const run = task?.run_id ?? ''
  const url = task?.mode === 'case' && id
    ? endpoints.live + '?' + scope + new URLSearchParams({ view: 'case-plan', verify_id: id }) : ''
  const select = React.useCallback(payload => {
    if (payload.task?.mode !== 'case' || payload.task.id !== id || (payload.task.run_id ?? '') !== run ||
      !Array.isArray(payload.receipts)) throw new Error()
    return { task: payload.task, rows: payload.receipts }
  }, [id, run])
  return useFeed(React, { url, enabled: Boolean(enabled && url), revision: running,
    identity: JSON.stringify([url, run]), select, interval: running ? receiptDelay : once, error: '学习记录同步中断' })
}
