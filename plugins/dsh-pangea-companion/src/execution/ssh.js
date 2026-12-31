import { resolveDeviceKeyPath } from '../desktop-user.js'
import { StringDecoder } from 'node:string_decoder'
import { readFile, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import ssh2 from 'ssh2'

const { Client } = ssh2
const OUTPUT_LIMIT = 2 * 1024 * 1024
export const ARRAY_MCP_BIN = '/OSM/bin'

function splitShellClauses(text) {
  const s = String(text ?? '')
  const clauses = []
  let cur = ''
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]
    if (inSingle) {
      cur += ch
      if (ch === "'") inSingle = false
      continue
    }
    if (inDouble) {
      cur += ch
      if (ch === '\\' && i + 1 < s.length) {
        cur += s[i + 1]
        i += 1
        continue
      }
      if (ch === '"') inDouble = false
      continue
    }
    if (ch === "'") {
      inSingle = true
      cur += ch
    } else if (ch === '"') {
      inDouble = true
      cur += ch
    } else if (
      ch === ';'
      || ch === '|'
      || ch === '\n'
      || (ch === '&' && s[i - 1] !== '>' && s[i + 1] !== '>')
    ) {
      if (cur.trim()) clauses.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) clauses.push(cur)
  return clauses
}

function isReadonlyPartitionClause(clause) {
  const m = /^\s*(?:\(\s*)*(?:sudo\s+)?(fdisk|parted|gdisk|sfdisk)\b(.*)$/i.exec(clause)
  if (!m) return false
  const tool = m[1].toLowerCase()
  const rest = m[2] || ''
  if ((tool === 'fdisk' || tool === 'gdisk') && /(?:^|\s)(?:-[A-Za-z]*l\b|--list\b)/.test(rest)) return true
  if (tool === 'sfdisk' && /(?:^|\s)(?:-[A-Za-z]*[ldsvV]\b|--(?:list|dump|show-size|verify)\b)/.test(rest)) return true
  if (tool === 'parted') {
    if (/(?:^|\s)(?:-[A-Za-z]*l\b|--list\b)/.test(rest)) return true
    if (/\bprint\b/i.test(rest) && !/\b(?:mklabel|mktable|mkpart|rm|resizepart|move|name|set|toggle|disk_set|disk_toggle)\b/i.test(rest)) return true
  }
  return false
}

const CLAUSE_DANGEROUS_RULES = [
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?(?:reboot|poweroff|halt|shutdown)\b/i, reason: '禁止整机重启/关机命令（reboot/poweroff/halt/shutdown）' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?init\s+[06]\b/i, reason: '禁止切换关机或重启运行级别（init 0/6）' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?systemctl\s+(?:reboot|poweroff|halt|kexec)\b/i, reason: '禁止整机 systemctl reboot/poweroff/halt' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?(?:mkfs(?:\.[a-z0-9_]+)?|wipefs|blkdiscard)\b/i, reason: '禁止磁盘格式化或分区破坏命令（mkfs/wipefs/fdisk/parted）' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?(?:fdisk|parted|gdisk|sfdisk)\b/i, checkReadonlyPartition: true, reason: '禁止磁盘格式化或分区破坏命令（mkfs/wipefs/fdisk/parted）' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?dd\b[^\n]*\bof=\/dev\/(?:sda|vda|hda|xvda)\d*(?:\s|$|[)'"])/i, reason: '禁止 dd 直接覆写系统启动盘（of=/dev/sda|vda|hda|xvda）' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?rm\s+(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force|--force\s+--recursive)\s+(?:--no-preserve-root\s+)?(?:\/(?:\s|$)|\/(?:bin|boot|etc|lib|lib64|proc|root|sbin|sys|usr|var)(?:\/?\s|$))/i, reason: '禁止递归强删根目录或核心系统目录' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?(?:sysupgrade|flashcp|fw_setenv|uboot_upgrade)\b/i, reason: '禁止设备刷包或固件改写命令' },
  { pattern: /^\s*(?:\(\s*)*(?:sudo\s+)?(?:(?:pkill|killall)\b[^\n]*\bsshd\b|systemctl\s+(?:stop|disable)\s+sshd?\b|kill\s+(?:-[A-Z0-9]+\s+)*1(?:\s|$))/i, reason: '禁止终止 sshd 服务或 PID 1 进程' },
]

export function checkDangerousCommand(command, depth = 0) {
  const text = String(command ?? '')
  if (/\/proc\/sysrq-trigger\b/i.test(text) && !/^\s*(?:grep|egrep|fgrep)\b/i.test(text.trim())) {
    return { blocked: true, reason: '禁止写入 /proc/sysrq-trigger 触发内核强制崩溃或重启' }
  }
  const clauses = splitShellClauses(text)
  for (const rawClause of clauses) {
    const trimmed = rawClause.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (depth < 2) {
      const sub = /^\s*(?:sudo\s+)?(?:ba|da|z|k|a)?sh\s+-[A-Za-z]*c\s+(['"])([\s\S]*)\1\s*$/.exec(trimmed)
      if (sub) {
        const subCheck = checkDangerousCommand(sub[2], depth + 1)
        if (subCheck.blocked) return subCheck
      }
    }
    for (const rule of CLAUSE_DANGEROUS_RULES) {
      if (rule.pattern.test(trimmed)) {
        if (rule.checkReadonlyPartition && isReadonlyPartitionClause(trimmed)) continue
        return { blocked: true, reason: rule.reason }
      }
    }
  }
  return { blocked: false, reason: '' }
}

function dshHome() {
  return path.resolve(process.env.DSH_HOME || path.join(homedir(), '.dsh'))
}

function append(current, chunk) {
  const next = current + chunk
  return next.length > OUTPUT_LIMIT ? next.slice(next.length - OUTPUT_LIMIT) : next
}

async function hostByAlias(alias) {
  const file = path.join(dshHome(), 'dsh-ssh.json')
  const payload = JSON.parse(await new Promise((resolve, reject) => {
    readFile(file, 'utf8', (error, value) => error ? reject(error) : resolve(value))
  }))
  const host = payload?.hosts?.find(item => item.alias === alias)
  if (!host) throw new Error(`SSH alias not found: ${alias}`)
  if (Array.isArray(host.proxyJump) && host.proxyJump.length > 0) {
    throw new Error(`PANGEA interactive SSH does not support ProxyJump yet: ${alias}`)
  }
  return host
}

export function endpointHost(endpoint) {
  const authKind = endpoint.auth_kind === 'key' ? 'key' : 'password'
  return {
    host: endpoint.ip,
    port: endpoint.port ?? 22,
    user: endpoint.username,
    auth: authKind === 'key'
      ? { kind: 'key', keyPath: endpoint.key_path, ...(endpoint.passphrase ? { passphrase: endpoint.passphrase } : {}) }
      : { kind: 'password', password: endpoint.password },
  }
}

async function resolvedHost(alias, environments) {
  const match = /^pangea-environment\/([^/]+)\/(host|array)$/.exec(alias)
  if (!match) return hostByAlias(alias)
  const environment = await (environments?.getResolved ? environments.getResolved(match[1]) : environments?.get(match[1]))
  if (!environment) throw new Error(`environment not found: ${match[1]}`)
  const endpoint = environment[match[2]]
  if (endpoint?.legacy_alias) return hostByAlias(endpoint.legacy_alias)
  if (!endpoint?.ip) throw new Error(`${match[2]} connection is not configured: ${match[1]}`)
  return endpointHost(endpoint)
}

async function connectHost(host, signal) {
  signal?.throwIfAborted()
  const config = {
    host: host.host,
    port: host.port ?? 22,
    username: host.user,
    readyTimeout: 20_000,
  }
  if (host.auth?.kind === 'password') config.password = host.auth.password ?? ''
  else if (host.auth?.kind === 'key') {
    try {
      config.privateKey = readFileSync(resolveDeviceKeyPath(host.auth.keyPath))
    } catch {
      throw Object.assign(new Error('无法读取本机 SSH 私钥，请检查路径和文件权限'), { code: 'LOCAL_SSH_KEY_UNREADABLE' })
    }
    if (host.auth.passphrase) config.passphrase = host.auth.passphrase
  } else if (host.auth?.kind === 'agent') {
    config.agent = host.auth.agentPath || process.env.SSH_AUTH_SOCK
  } else throw new Error('SSH authentication is not configured')
  return await new Promise((resolve, reject) => {
    const client = new Client()
    const abort = () => fail(signal.reason)
    const closed = () => fail(new Error('SSH connection closed before authentication'))
    const cleanup = () => {
      signal?.removeEventListener('abort', abort)
      client.removeListener('close', closed)
      client.removeListener('error', fail)
      client.on('error', () => {})
    }
    const fail = error => {
      cleanup()
      client.removeAllListeners('ready')
      client.destroy()
      reject(error)
    }
    client.once('ready', () => {
      cleanup()
      resolve(client)
    })
    client.once('error', fail)
    client.once('close', closed)
    signal?.addEventListener('abort', abort, { once: true })
    try { client.connect(config) } catch (error) { fail(error) }
  })
}

async function connect(alias, environments) {
  return connectHost(await resolvedHost(alias, environments))
}

// Archive bytes verbatim and decode across SSH packet boundaries for the
// bounded text returned to callers. Ignore late data after timeout / close.
function collect(stream, target, capture, afterOutput) {
  const finish = []
  let closed = false
  for (const [field, source] of [['stdout', stream], ['stderr', stream.stderr]]) {
    if (!source) continue
    const decoder = new StringDecoder('utf8')
    source.on('data', chunk => {
      if (closed) return
      capture?.(field, chunk, source)
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
      const before = target[field].length
      target[field] = append(target[field], text)
      if (field === 'stdout') afterOutput?.(before + text.length - target[field].length)
    })
    finish.push(() => { target[field] = append(target[field], decoder.end()) })
  }
  return () => {
    if (closed) return
    // ssh2 can close stdout while its separate stderr stream is backpressured.
    if (stream.stderr?.isPaused?.()) while (stream.stderr.read() !== null) {}
    closed = true
    for (const end of finish) end()
  }
}

function stripAnsi(value) {
  return value.replace(/[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d\/#&.:=?%@~_]+)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g, '')
}

export function compileExpectRegex(raw) {
  let source = String(raw)
  const flags = new Set(['m'])
  while (true) {
    const match = /^\(\?([ims]+)\)/.exec(source)
    if (!match) break
    for (const ch of match[1]) flags.add(ch)
    source = source.slice(match[0].length)
  }
  const unsupported = /^\(\?[a-zA-Z-]+\)/.exec(source)
  if (unsupported) {
    throw new SyntaxError(`interactive expect 不支持的内联修饰符：${unsupported[0]}（仅支持前缀 (?i)/(?m)/(?s)）`)
  }
  if (!source) throw new SyntaxError('interactive expect 模式不能为空')
  return new RegExp(source, [...flags].join(''))
}

export class PangeaSshRuntime {
  constructor(environments) {
    this.environments = environments
    this.jobs = new Map()
  }

  async test(endpoint, signal) {
    if (endpoint?.environment_id && (endpoint.kind === 'host' || endpoint.kind === 'array')) {
      const host = await resolvedHost(`pangea-environment/${endpoint.environment_id}/${endpoint.kind}`, this.environments)
      const client = await connectHost(host, signal)
      client.end()
      return { connected: true, ip: host.host, port: host.port }
    }
    const authKind = endpoint?.auth_kind === 'key' ? 'key' : 'password'
    const normalized = {
      ip: typeof endpoint?.ip === 'string' ? endpoint.ip.trim() : '',
      username: typeof endpoint?.username === 'string' ? endpoint.username.trim() : '',
      auth_kind: authKind,
      password: typeof endpoint?.password === 'string' ? endpoint.password : '',
      key_path: typeof endpoint?.key_path === 'string' ? endpoint.key_path.trim() : '',
      passphrase: typeof endpoint?.passphrase === 'string' ? endpoint.passphrase : '',
      port: endpoint?.port === undefined || endpoint.port === '' ? 22 : Number(endpoint.port),
    }
    if (!normalized.ip || !normalized.username) throw new Error('IP 和用户名不能为空')
    if (authKind === 'key' && !normalized.key_path) throw new Error('私钥路径不能为空')
    if (authKind === 'password' && !normalized.password) throw new Error('密码不能为空')
    if (!Number.isInteger(normalized.port) || normalized.port < 1 || normalized.port > 65535) throw new Error('SSH 端口必须在 1 到 65535 之间')
    const client = await connectHost(endpointHost(normalized), signal)
    client.end()
    return { connected: true, ip: normalized.ip, port: normalized.port }
  }

  async resolve(alias) {
    return resolvedHost(alias, this.environments)
  }

  createSession(host, signal = null) {
    let client = null
    let connecting = null
    let closed = false
    const getClient = async () => {
      if (closed) throw new Error('SSH session is closed')
      if (client) return client
      if (!connecting) {
        connecting = connectHost(host, signal).then(conn => {
          if (closed) { try { conn.end() } catch {}; throw new Error('SSH session is closed') }
          client = conn
          const clear = () => { if (client === conn) client = null }
          conn.once('close', clear)
          conn.once('end', clear)
          return conn
        }).finally(() => { connecting = null })
      }
      return connecting
    }
    return {
      getClient,
      close() {
        closed = true
        if (client) { try { client.end() } catch {}; client = null }
      },
    }
  }

  async exec(alias, command, timeoutMs = 60_000, { capture = null, guard = false, host = null, signal = null, session = null, arrayMcp = false } = {}) {
    if (guard) {
      const check = checkDangerousCommand(command)
      if (check.blocked) {
        return { success: false, exit_code: null, timed_out: false, blocked: true, error: check.reason, stdout: '', stderr: '', duration_ms: 0 }
      }
    }
    if (signal?.aborted) {
      return { success: false, exit_code: null, timed_out: false, aborted: true, error: 'aborted', stdout: '', stderr: '', duration_ms: 0 }
    }
    const started = Date.now()
    const ownedClient = !session
    const client = session ? await session.getClient() : await (host ? connectHost(host, signal) : connect(alias, this.environments))
    return await new Promise((resolve) => {
      const output = { stdout: '', stderr: '' }
      let finishOutput
      let settled = false
      let activeStream = null
      let timer
      const finish = value => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
        if (ownedClient) { try { client.end() } catch {} }
        finishOutput?.()
        resolve({ ...value, ...output, duration_ms: Date.now() - started })
      }
      const onAbort = signal ? () => {
        try { activeStream?.signal('TERM') } catch {}
        try { activeStream?.close() } catch {}
        finish({ success: false, exit_code: null, timed_out: false, aborted: true, error: 'aborted' })
      } : null
      if (onAbort) {
        if (signal.aborted) { onAbort(); return }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      timer = setTimeout(() => {
        try { activeStream?.signal('TERM') } catch {}
        try { activeStream?.close() } catch {}
        finish({ success: false, exit_code: null, timed_out: true, error: 'timeout' })
      }, timeoutMs)
      // SSH reuses the connection, not the shell. Keep the original command
      // for checks and receipts, and set PATH on each array MCP exec channel.
      const remoteCommand = arrayMcp ? `export PATH="\${PATH:+$PATH:}${ARRAY_MCP_BIN}"\n${command}` : command
      client.exec(remoteCommand, (error, stream) => {
        if (settled) { try { stream?.close() } catch {}; return }
        if (error) return finish({ success: false, exit_code: null, timed_out: false, error: error.message })
        activeStream = stream
        finishOutput = collect(stream, output, capture)
        stream.once('close', code => finish({ success: code === 0, exit_code: code, timed_out: false }))
        stream.once('error', streamError => finish({ success: false, exit_code: null, timed_out: false, error: streamError.message }))
      })
    })
  }

  async start(alias, command, { capture = null, ownerId = null, guard = false, host = null, terminalInterrupt = false } = {}) {
    if (guard) {
      const check = checkDangerousCommand(command)
      if (check.blocked) throw new Error(check.reason)
    }
    const client = await (host ? connectHost(host) : connect(alias, this.environments))
    const jobId = crypto.randomUUID()
    return await new Promise((resolve, reject) => {
      client.exec(command, { pty: true }, (error, stream) => {
        if (error) {
          client.end()
          reject(error)
          return
        }
        let complete
        const done = new Promise(doneResolve => { complete = doneResolve })
        const job = { job_id: jobId, owner_id: ownerId, alias, client, stream, terminalInterrupt, stdout: '', stderr: '', running: true, exit_code: null, error: undefined, started_at: new Date().toISOString(), done }
        const finishOutput = collect(stream, job, capture)
        stream.once('close', code => {
          finishOutput()
          job.running = false
          job.exit_code = code
          job.ended_at = new Date().toISOString()
          client.end()
          complete()
        })
        stream.once('error', streamError => {
          finishOutput()
          job.error = streamError.message
          job.running = false
          job.ended_at = new Date().toISOString()
          client.end()
          complete()
        })
        this.jobs.set(jobId, job)
        resolve(this.snapshot(job))
      })
    })
  }

  snapshot(job) {
    return {
      job_id: job.job_id,
      alias: job.alias,
      running: job.running,
      exit_code: job.exit_code,
      stdout: job.stdout,
      stderr: job.stderr,
      error: job.error,
      stopped: job.stopped === true,
      started_at: job.started_at,
      ended_at: job.ended_at,
    }
  }

  async read(jobId, waitMs = 0) {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`background job not found: ${jobId}`)
    if (job.running && waitMs > 0) {
      await Promise.race([job.done, new Promise(resolve => setTimeout(resolve, waitMs))])
    }
    return this.snapshot(job)
  }

  forget(jobId) {
    if (this.jobs.get(jobId)?.running === false) this.jobs.delete(jobId)
  }

  async stop(jobId) {
    const job = this.jobs.get(jobId)
    if (!job) throw new Error(`background job not found: ${jobId}`)
    if (job.running) {
      // An interactive PTY can deliver Ctrl+C even on hosts that ignore the
      // SSH signal request. Only opt-in identify sessions use this fallback.
      if (job.terminalInterrupt) { try { job.stream.write('\x03') } catch {} }
      try { job.stream.signal('INT') } catch {}
      job.stopped = true
      await Promise.race([job.done, new Promise(resolve => setTimeout(resolve, 1000))])
      if (job.running) {
        try { job.stream.close() } catch {}
        try { job.client.end() } catch {}
        job.running = false
        job.ended_at = new Date().toISOString()
      }
    }
    return this.snapshot(job)
  }

  async interactive(alias, exchanges, { capture = null, guard = false, host = null, signal = null, session = null } = {}) {
    if (guard) {
      for (const exchange of exchanges || []) {
        const check = checkDangerousCommand(exchange?.send)
        if (check.blocked) {
          return { success: false, exit_code: null, blocked: true, error: check.reason, stdout: '', stderr: '', duration_ms: 0 }
        }
      }
    }
    if (signal?.aborted) {
      return { success: false, exit_code: null, aborted: true, error: 'aborted', stdout: '', stderr: '', duration_ms: 0 }
    }
    const started = Date.now()
    const ownedClient = !session
    const client = session ? await session.getClient() : await (host ? connectHost(host) : connect(alias, this.environments))
    return await new Promise((resolve) => {
      const output = { stdout: '', stderr: '' }
      let finishOutput
      let settled = false
      let pending
      let activeStream = null
      const finish = value => {
        if (settled) return
        settled = true
        if (pending?.timer) clearTimeout(pending.timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
        try { pending?.reject(new Error('interactive session closed')) } catch {}
        if (ownedClient) { try { client.end() } catch {} }
        finishOutput?.()
        resolve({ ...value, ...output, duration_ms: Date.now() - started })
      }
      const onAbort = signal ? () => {
        try { activeStream?.close() } catch {}
        finish({ success: false, exit_code: null, aborted: true, error: 'aborted' })
      } : null
      if (onAbort) {
        if (signal.aborted) { onAbort(); return }
        signal.addEventListener('abort', onAbort, { once: true })
      }
      client.shell({ term: 'xterm-256color', cols: 120, rows: 40 }, async (error, stream) => {
        if (settled) { try { stream?.close() } catch {}; return }
        if (error) return finish({ success: false, exit_code: null, error: error.message })
        activeStream = stream
        finishOutput = collect(stream, output, capture, discarded => {
          if (pending) pending.offset = Math.max(0, pending.offset - discarded)
          if (pending && pending.pattern.test(stripAnsi(output.stdout.slice(pending.offset)))) {
            clearTimeout(pending.timer)
            const resolvePending = pending.resolve
            pending = undefined
            resolvePending()
          }
        })
        stream.once('error', streamError => finish({ success: false, exit_code: null, error: streamError.message }))
        stream.once('close', code => finish({ success: false, exit_code: code, error: 'interactive shell closed before all exchanges completed' }))
        try {
          for (const exchange of exchanges) {
            const pattern = compileExpectRegex(exchange.expect)
            const offset = output.stdout.length
            if (exchange.send != null) stream.write(`${exchange.send}\n`)
            await new Promise((resolveExchange, rejectExchange) => {
              const timer = setTimeout(() => {
                pending = undefined
                rejectExchange(new Error(`interactive expect timeout: ${exchange.expect}`))
              }, (exchange.timeout_seconds ?? 30) * 1000)
              pending = { pattern, offset, timer, resolve: resolveExchange, reject: rejectExchange }
            })
          }
          try { stream.close() } catch {}
          finish({ success: true, exit_code: 0 })
        } catch (exchangeError) {
          try { stream.close() } catch {}
          finish({ success: false, exit_code: null, error: exchangeError.message })
        }
      })
    })
  }

  async disposeOwner(ownerId) {
    if (!ownerId) return
    const owned = [...this.jobs.values()].filter(job => job.owner_id === ownerId).map(job => job.job_id)
    await Promise.all(owned.map(jobId => this.stop(jobId).catch(() => undefined)))
  }

  async dispose() {
    await Promise.all([...this.jobs.keys()].map(jobId => this.stop(jobId).catch(() => undefined)))
  }
}
