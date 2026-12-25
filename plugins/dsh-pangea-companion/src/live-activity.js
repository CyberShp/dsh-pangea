import { randomUUID } from 'node:crypto'
import { lstat, open, readdir, realpath, unlink } from 'node:fs/promises'
import path from 'node:path'
import { checks, knownCommand } from './verification-operations.js'

const limit = 12
const heartbeat = 5000
const actions = new Map([
  ['/exec', '等待 SSH 命令回执'], ['/interactive', '等待交互命令回执'],
  ['/bg-start', '启动后台任务'], ['/bg-read', '读取后台任务输出'], ['/bg-stop', '停止后台任务'],
  ['/http', '等待 HTTP 请求回执'], ['/register-cleanup', '登记恢复操作'], ['/run-cleanups', '执行已登记的恢复操作'],
])
// Never forward a command line, arguments, interaction data, filenames or error text.
function operation(endpoint, { target, command }) {
  const message = actions.get(endpoint)
  if (!message) return
  const tool = endpoint === '/exec' || endpoint === '/bg-start' ? knownCommand(command) : undefined
  return {
    message: (endpoint === '/exec' && checks.get(tool)) || message,
    ...(target === 'host' || target === 'array' ? { target } : {}),
    ...(tool ? { command: tool } : {}),
  }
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

  const name = ['.activity', Date.now(), endpoint.slice(1), op.target || '-', op.command || '-', randomUUID()].join('.')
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

async function pendingRequests(scratch) {
  const files = await readdir(scratch).catch(() => [])
  const names = files.filter(name => name.startsWith('.activity.')).sort().slice(-limit)
  const rows = await Promise.all(names.map(async name => {
    const match = /^\.activity\.(\d{13})\.([a-z-]+)\.(host|array|-)\.([a-z0-9_ -]+)\.[a-f0-9-]{36}$/.exec(name)
    if (!match) return
    const [, time, route, target, command] = match
    const op = operation('/' + route, { target, command })
    if (!op || Number(time) > Date.now()) return
    const meta = await lstat(path.join(scratch, name)).catch(() => null)
    if (!meta?.isFile() || meta.size || Math.abs(Date.now() - meta.mtimeMs) > 3 * heartbeat) return
    return { at: new Date(Number(time)).toISOString(), phase: 'running', state: 'running', ...op }
  }))
  return rows.filter(Boolean)
}

// One instance per active verification. Completed commands belong to the transcript.
export class LiveActivity {
  pending = new Set()

  async during(phase, details, run) {
    const row = { at: new Date().toISOString(), phase, state: 'running', ...details }
    this.pending.add(row)
    try { return await run() } finally { this.pending.delete(row) }
  }

  gateway(endpoint, body, run) {
    return this.during('running', operation(endpoint, body), run)
  }

  async read(phase) {
    const requests = phase === 'running' && this.workerScratch ? await pendingRequests(this.workerScratch) : []
    const rows = [...this.pending].filter(row => row.phase === phase).map(row => ({ ...row }))
    return [...rows, ...(this.workerScratch ? requests : [])].sort((a, b) => a.at.localeCompare(b.at)).slice(-limit)
  }
}
