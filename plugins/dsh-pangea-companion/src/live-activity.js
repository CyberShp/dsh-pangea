import { livePreview } from './verification-output-reader.js'
import { queriedPort, queryPath } from './verification-scene-data.js'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises'
import path from 'node:path'
import { checks, knownCommand, probeSummary, receiptOperation } from './verification-operations.js'

const limit = 12
const heartbeat = 5000
const actions = new Map([
  ['/exec', '等待 SSH 命令回执'], ['/interactive', '等待交互命令回执'],
  ['/bg-start', '启动后台任务'], ['/bg-read', '读取后台任务输出'], ['/bg-stop', '停止后台任务'],
  ['/http', '等待 HTTP 请求回执'], ['/register-cleanup', '登记恢复操作'], ['/run-cleanups', '执行已登记的恢复操作'],
])
// Never forward a command line, arguments, interaction data, filenames or error text.
function operation(endpoint, { target, command, items }) {
  const message = actions.get(endpoint)
  if (!message) return
  if (endpoint === '/register-cleanup' && Array.isArray(items)) {
    target = items.length && items.every(item => item?.target === items[0]?.target) ? items[0]?.target : undefined
  }
  const tool = endpoint === '/exec' || endpoint === '/bg-start' ? knownCommand(command) : undefined
  return {
    message: (endpoint === '/exec' && checks.get(tool)) || message,
    ...(target === 'host' || target === 'array' ? { target } : {}),
    ...(tool ? { command: tool } : {}),
  }
}

// Background reads and stops have no device field. Match their opaque job
// reference to this session's start receipt without storing the raw job ID.
function jobReference(session, job) {
  if (typeof job !== 'string' || !job) return
  return 'job-' + createHash('sha256').update(session).update(job).digest('hex').slice(0, 16)
}

// Pending markers carry only a session-local token, never a NIC argument.
// Compare against the selected physical endpoints, never against arbitrary text.
function portRef(id, port) {
  return port && createHash('sha256').update(id + '\0' + port).digest('hex').slice(0, 24)
}

// The unified gateway lives outside the plugin. Its CLI and MCP clients can
// report a pending request, never a verdict. Only create empty, exclusive
// markers beside the current session's own config. Never take a destination
// from a config field, or follow a redirected scratch directory.
export async function reportGatewayActivity(configPath, config, endpoint, body) {
  const op = operation(endpoint, body)
  const id = config.session_id
  if (!op || !configPath || typeof id !== 'string' || !/^lv-\d{14}-[a-f0-9]{6}$/.test(id)
      || !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(config.url)) return
  const file = path.resolve(configPath)
  const root = path.resolve(file, '../../../../..')
  const relative = path.join('.pangea', 'live-verification', id)
  if (file !== path.join(root, relative, 'scratch', '.gateway.json')
      || config.transcript_path !== path.join(root, relative, 'ssh-transcript.jsonl')) return
  const scratch = path.join(await realpath(root), relative, 'scratch')
  if (await realpath(file) !== path.join(scratch, '.gateway.json')) return

  const ref = endpoint === '/bg-read' || endpoint === '/bg-stop' ? jobReference(id, body.job_id) : op.target
  const token = endpoint === '/exec' && portRef(id, queriedPort(op.target, body.command))
  const name = ['.activity', Date.now(), endpoint.slice(1), ref || '-', op.command || '-', ...(token ? [token] : []), randomUUID()].join('.')
  const marker = path.join(scratch, name)
  const handle = await open(marker, 'wx', 0o600)
  // If the client is killed mid-request, stop showing the orphan promptly.
  const timer = setInterval(() => {
    const now = new Date()
    handle.utimes(now, now).catch(() => {})
  }, heartbeat)
  timer.unref()
  return async () => {
    clearInterval(timer)
    await handle.close().catch(() => {})
    await unlink(marker).catch(() => {})
  }
}

async function pendingRequests(scratch, session, transcript, network) {
  const files = await readdir(scratch).catch(() => [])
  const names = files.filter(name => name.startsWith('.activity.')).sort().slice(-limit)
  const rows = await Promise.all(names.map(async name => {
    const match = /^\.activity\.(\d{13})\.([a-z-]+)\.(host|array|job-[a-f0-9]{16}|-)\.([a-z0-9_ -]+)\.(?:([a-f0-9]{24})\.)?[a-f0-9-]{36}$/.exec(name)
    if (!match) return
    const [, time, route, ref, command, token] = match
    let target = ref
    if (route === 'bg-read' || route === 'bg-stop') {
      target = session && transcript.findLast(row =>
        row.session_id === session && row.phase === 'worker' && row.kind === 'bg-start' &&
        !row.blocked && row.success !== false && jobReference(session, row.job_id) === ref)?.target
    }
    const op = operation('/' + route, { target, command })
    if (!op || Number(time) > Date.now()) return
    const meta = await lstat(path.join(scratch, name)).catch(() => null)
    if (!meta?.isFile() || meta.size || Math.abs(Date.now() - meta.mtimeMs) > 3 * heartbeat) return
    if (token && route === 'exec' && network?.paths && op.target) {
      const roles = ['target', 'control'].filter(role => {
        const path = network.paths[role]
        return path && portRef(session, op.target === 'host' ? path.host_physical_nic || path.host_nic : path.array_port) === token
      })
      if (roles.length === 1) op.query_path = roles[0]
    }
    return { at: new Date(Number(time)).toISOString(), phase: 'running', state: 'running', ...op }
  }))
  return rows.filter(Boolean)
}

// One instance per active verification. Completed commands belong to the transcript.
export class LiveActivity {
  pending = new Set()
  constructor(network) { this.network = network }

  streams = new Map()
  background = new Map()

  // Called by the gateway that actually accepted this request, even if
  // neither CLI nor MCP left a client marker. Opaque handles only in lists.
  observe(endpoint, body, metadata, phase = 'running') {
    const backgroundRead = ['/bg-read', '/bg-stop'].includes(endpoint)
    const job = backgroundRead ? this.background.get(body.job_id) : null
    const target = backgroundRead ? job?.target : body.target
    const info = operation(endpoint, { ...body, target })
    if (phase !== 'running') info.message = receiptOperation(body) || info.message
    if (phase === 'preflight') info.checks = probeSummary(body.command)
    const path = endpoint === '/exec' && queryPath(this.network, target, body.command)
    if (path) info.query_path = path
    const ref = 'live-' + randomUUID().replaceAll('-', '')
    const view = job?.view || livePreview(['/exec', '/bg-start'].includes(endpoint) ? String(body.command || '') : '')
    if (!metadata && job && body.case_key == null && body.step == null) metadata = job.metadata
    const row = {
      at: new Date().toISOString(), phase: phase === 'post_check' ? 'cleanup' : phase, state: 'running',
      details: { ...info, ...metadata, kind: endpoint.slice(1), stream_id: ref },
    }
    this.pending.add(row)
    this.streams.set(ref, view)
    if (job) job.readers++
    // The worker can exit while an accepted request is still producing
    // bytes. Wait for its signed receipt before cleanup closes the archive.
    // Do not await background reads here: they can depend on disposal.
    const drain = phase === 'running' && !backgroundRead && Promise.withResolvers()
    if (drain) this.inFlight.add(drain.promise)
    let started
    return {
      metadata, preview: view.read,
      onData: (field, chunk) => {
        view.append(field, chunk)
        if (started) started.updated = Date.now()
      },
      finish: result => {
        if (drain) {
          this.inFlight.delete(drain.promise)
          drain.resolve()
        }
        this.pending.delete(row)
        this.streams.delete(ref)
        if (endpoint === '/bg-start' && result?.job_id && result.command_id && !result.blocked && result.running !== false) {
          started = { target, view, metadata, ref, at: row.at, updated: 0, readers: 0 }
          this.background.set(result.job_id, started)
          this.streams.set(ref, view)
        } else if (job) {
          job.readers--
          if (result?.running === false || result?.stopped) {
            this.background.delete(body.job_id)
            this.streams.delete(job.ref)
          }
        }
      },
    }
  }

  inFlight = new Set()

  drain() {
    return Promise.all(this.inFlight)
  }

  async during(phase, details, run) {
    if (this.native && ['preflight', 'cleanup'].includes(phase)) return run()
    const row = { at: new Date().toISOString(), phase, state: 'running', details }
    this.pending.add(row)
    try { return await run() } finally { this.pending.delete(row) }
  }

  gateway(endpoint, body, run) {
    const op = operation(endpoint, body)
    const path = endpoint === '/exec' && queryPath(this.network, body.target, body.command)
    if (path) op.query_path = path
    return this.during('running', op, run)
  }

  cleanup(items, run) {
    // Unified cleanup is one host call. The gateway marks each registration
    // attempted on receipt. Don't guess the device from registration order.
    return this.during('cleanup', () => {
      const pending = items.filter(item => item.kind !== 'noop' && !item.attempted && !item.succeeded)
      if (!pending.length) return null
      const [first] = pending
      const same = pending.every(item => item.target === first.target)
      const target = same && ['host', 'array'].includes(first.target) ? first.target : undefined
      const command = pending.length === 1 && first.kind === 'ssh' && knownCommand(first.command)
      const message = pending.length > 1 ? '处理待恢复的操作' :
        receiptOperation({ phase: 'cleanup', kind: first.kind, command: first.command })
      return { message, ...(target ? { target } : {}), ...(command ? { command } : {}) }
    }, run)
  }

  async read(phase, session, transcript = []) {
    const requests = phase === 'running' && this.workerScratch ? await pendingRequests(this.workerScratch, session, transcript, this.network) : []
    const rows = []
    for (const { details, ...row } of this.pending) {
      if (row.phase !== phase) continue
      const current = typeof details === 'function' ? details() : details
      if (current) rows.push({ ...row, ...current })
    }
    if (phase === 'running') {
      for (const job of this.background.values()) {
        // Once a background process goes quiet do not imply it is still
        // running. Its immutable start/read/stop receipts remain available.
        if (job.readers || Date.now() - job.updated > heartbeat) continue
        rows.push({ at: job.at, phase, state: 'running', target: job.target, ...job.metadata,
          stream_id: job.ref, message: '后台任务输出更新' })
      }
    }
    return [...rows, ...(this.workerScratch ? requests : [])].sort((a, b) => a.at.localeCompare(b.at)).slice(-limit)
  }
}
