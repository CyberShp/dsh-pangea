#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractResultCandidateObject, validateVerificationResult } from './live-verification-result.js'

function parseArgs(argv) {
  const [command, ...rest] = argv
  const flags = {}
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]
    if (!token.startsWith('--')) throw new Error(`unexpected argument: ${token}`)
    const key = token.slice(2)
    const value = rest[i + 1]
    if (key === 'stdin' && (value === undefined || value.startsWith('--'))) {
      flags.stdin = true
      continue
    }
    if (value === undefined) throw new Error(`missing value for --${key}`)
    if (command === 'exec' && key === 'target' && flags.target && flags.target !== value) {
      throw new Error('exec requires a single --target')
    }
    if (command === 'exec' && key === 'cmd') {
      if (!value.trim() || value === '--cmd') throw new Error('missing value for --cmd')
      flags.cmd ??= []
      flags.cmd.push(value)
    } else flags[key] = value
    i += 1
  }
  return { command, flags }
}

async function readStdinText() {
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function writeJsonAtomic(outputPath, value) {
  const tmpPath = `${outputPath}.${randomUUID()}.tmp`
  try {
    await writeFile(tmpPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await rename(tmpPath, outputPath)
  } catch (error) {
    await rm(tmpPath, { force: true }).catch(() => {})
    throw error
  }
}

export async function showCaseProgress(flags) {
  const key = flags['case-key']?.trim()
  const index = Number(flags.step)
  if (!flags.config || !key || !/^[1-9]\d*$/.test(flags.step) || !Number.isSafeInteger(index)) return
  const file = path.join(path.dirname(path.resolve(flags.config)), 'case-progress.json')
  // This is a display hint only. It neither authorizes actions nor proves a step ran.
  await writeJsonAtomic(file, { target_key: key, step_index: index }).catch(() => {})
}

export async function submitResult(flags, config) {
  const cfgPath = flags.config
  if (!cfgPath && !flags.output) {
    throw new Error('缺少 --config 或 --output 参数')
  }
  let cfg = {}
  let scratchDir = ''
  if (cfgPath) {
    cfg = config ?? JSON.parse(await readFile(cfgPath, 'utf8'))
    scratchDir = path.dirname(path.resolve(cfgPath))
  }
  const outputPath = flags.output || cfg.output_path || path.join(scratchDir, 'result.json')
  const inputPath = flags.input || cfg.input_path || (scratchDir ? path.join(scratchDir, 'input.json') : '')
  const transcriptPath = flags.transcript || cfg.transcript_path || (scratchDir ? path.join(path.dirname(scratchDir), 'ssh-transcript.jsonl') : '')

  let rawText
  if (flags.file) {
    rawText = await readFile(flags.file, 'utf8')
  } else if (flags.json !== undefined) {
    rawText = flags.json
  } else if (flags.stdin || !process.stdin.isTTY) {
    rawText = await readStdinText()
  } else {
    throw new Error('请通过 --file、--json 或 --stdin 提供结果 JSON')
  }

  const candidateObj = extractResultCandidateObject(rawText)
  if (!candidateObj) {
    throw new Error('提交的内容不是合法 JSON 对象')
  }

  let input = {}
  let requireNonZeroHits = false
  let preflightCommandIds = []
  if (inputPath) {
    try {
      input = JSON.parse(await readFile(inputPath, 'utf8'))
      requireNonZeroHits = input?.mode === 'fault_injection' && Array.isArray(input?.points) && input.points.length > 0
      preflightCommandIds = Array.isArray(input?.preflight?.command_ids) ? input.preflight.command_ids.filter(Boolean) : []
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
  }

  const targets = Array.isArray(input?.targets) ? input.targets.filter(t => t?.target_key) : []
  const validCommandIds = new Set(preflightCommandIds)
  const transcript = []
  if (transcriptPath) {
    try {
      const transcriptText = await readFile(transcriptPath, 'utf8')
      for (const line of transcriptText.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const row = JSON.parse(trimmed)
          if (typeof row?.command_id === 'string' && row.command_id.trim()) {
            validCommandIds.add(row.command_id.trim())
            if (input?.mode === 'case') transcript.push(row)
          }
        } catch {}
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
  }

  const checked = validateVerificationResult(candidateObj, {
    mode: input?.mode, verifyId: input?.verify_id || cfg.session_id,
    targets, validCommandIds, transcript, requireNonZeroHits, firstObservation: cfg.first_observation,
  })
  if (!checked.ok) {
    throw new Error(`结果校验未通过：${checked.error}`)
  }

  await mkdir(path.dirname(outputPath), { recursive: true })
  await writeJsonAtomic(outputPath, checked.value)
  return {
    ok: true,
    output_path: outputPath,
    items_count: checked.value.items.length,
  }
}

export async function callGateway(endpoint, body, configOrPath, { cancelled, disconnected, configPath, case_key, step } = {}) {
  let baseUrl = process.env.PANGEA_VERIFY_GATEWAY_URL
  let token = process.env.PANGEA_VERIFY_GATEWAY_TOKEN
  let cfg
  if (configOrPath) {
    if (typeof configOrPath === 'string') configPath = configOrPath
    cfg = typeof configOrPath === 'string' ? JSON.parse(await readFile(configOrPath, 'utf8')) : configOrPath
    baseUrl = cfg.url || baseUrl
    token = cfg.token || token
  }
  if (!baseUrl || !token) throw new Error('missing gateway url or token (pass --config or set PANGEA_VERIFY_GATEWAY_URL/PANGEA_VERIFY_GATEWAY_TOKEN)')
  // Older gateways only understand hints on the host's first observation.
  // These fields correlate receipts with a step. They cannot authorize I/O.
  if ((cfg?.work_plan === true || (endpoint === '/exec' && cfg?.first_observation)) &&
    case_key?.trim() && Number.isSafeInteger(step) && step > 0) {
    body = { ...body, case_key: case_key.trim(), step }
  }
  // Cancelling a tool cannot undo a command the host accepted. Wait for that
  // receipt before releasing the queue, but never dispatch the rest of its batch.
  cancelled?.throwIfAborted()
  const clear = cfg?.session_id && configPath ? await import('./live-activity.js')
    .then(mod => mod.reportGatewayActivity(configPath, cfg, endpoint, body)).catch(() => {}) : null
  let response, text
  try {
    cancelled?.throwIfAborted()
    response = await fetch(`${baseUrl.replace(/\/$/, '')}${endpoint}`, {
      method: 'POST',
      signal: disconnected,
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    })
    text = await response.text()
  } finally {
    await clear?.()
  }
  let data
  try { data = JSON.parse(text) } catch { data = { error: text } }
  if (!response.ok) {
    const err = new Error(data?.error || `gateway HTTP ${response.status}`)
    err.payload = data
    throw err
  }
  if (endpoint === '/exec' && body.target === 'array') {
    const { arrayBlockReason } = await import('./live-array-state.js')
    const reason = arrayBlockReason(data)
    if (reason) return { ...data, success: false, environment_blocked: true, error: reason }
  }
  return data
}

async function readCommand(flags) {
  if (flags['cmd-file']) return (await readFile(flags['cmd-file'], 'utf8')).replace(/\r?\n$/, '')
  return flags.cmd
}

async function scriptCommands(flags, config) {
  if (!flags.config || !flags.script || !flags.params || flags.cmd || flags['cmd-file'] !== undefined) {
    throw new Error('use --script <name.py> with --params <JSON object> and --config, without --cmd or --cmd-file')
  }
  const { skill_script: script } = config ?? JSON.parse(await readFile(flags.config, 'utf8'))
  if (!/^[\w-]+\.py$/.test(flags.script) || flags.script !== script?.name) {
    throw new Error('script is not available in this verification')
  }
  const { expandSkillScript } = await import('./live-skill-script.js')
  return expandSkillScript(script.source, JSON.parse(flags.params))
}

export function failedExecution(row) {
  return !row?.success || row.blocked || row.timed_out || row.exit_code !== 0
}

export async function execute(flags, config, signals) {
  const commands = flags.script !== undefined || flags.params !== undefined ? await scriptCommands(flags, config) : flags.cmd || []
  if (flags['cmd-file'] && commands.length) throw new Error('use --cmd or --cmd-file, not both')
  const requestedTimeout = flags['timeout-ms'] ? Number(flags['timeout-ms']) : undefined
  const batchBudgetMs = Number.isFinite(signals?.batchBudgetMs) && signals.batchBudgetMs > 0 ? signals.batchBudgetMs : null
  const send = (command, timeoutMs = requestedTimeout) => callGateway('/exec', {
    target: flags.target, command,
    ...(timeoutMs ? { timeout_ms: timeoutMs } : {}),
  }, config ?? flags.config, { ...signals, case_key: flags['case-key'], step: Number(flags.step) })
  if (commands.length <= 1) {
    const timeoutMs = requestedTimeout && batchBudgetMs
      ? Math.min(requestedTimeout, batchBudgetMs)
      : (requestedTimeout ?? batchBudgetMs ?? undefined)
    return send(commands[0] ?? await readCommand(flags), timeoutMs)
  }

  // Keep one gateway check and receipt per command. HTTP 200 alone does not mean success.
  const deadline = batchBudgetMs ? Date.now() + batchBudgetMs : null
  const receipts = []
  for (const command of commands) {
    if (signals?.cancelled?.aborted) break
    let timeoutMs = requestedTimeout
    if (deadline !== null) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        receipts.push({
          skipped: true,
          timed_out: true,
          error: '批次已达 45s 上限，剩余命令未下发；请拆分短命令或改用 bg_start + bg_read',
        })
        break
      }
      timeoutMs = timeoutMs ? Math.min(timeoutMs, remaining) : remaining
    }
    let row
    try {
      row = await send(command, timeoutMs)
    } catch (error) {
      receipts.push(error.payload || { error: error.message })
      break
    }
    receipts.push(row)
    if (failedExecution(row)) break
  }
  return receipts
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2))
  if (!command) throw new Error('usage: live-verification-cli.mjs <work-plan|exec|bg-start|bg-read|bg-stop|interactive|register-cleanup|submit-result> ...')
  let result
  const cfg = flags.config
  if (flags.route !== undefined || flags['process-id'] !== undefined || flags.attach !== undefined) {
    if (!['exec', 'register-cleanup'].includes(command) || flags.target !== 'array' || !cfg ||
        flags.script || flags.params || flags.items || flags['items-file'] || flags.kind ||
        Boolean(flags.cmd) === Boolean(flags['cmd-file'])) {
      throw new Error('阵列路由仅用于本次阵列的 exec 或单条 register-cleanup，请传子命令')
    }
    if (!(JSON.parse(await readFile(cfg, 'utf8'))).has_array) throw new Error('当前任务未配置阵列')
    const { buildArrayCommand } = await import('./live-array-command.js')
    const route = {
      route: flags.route,
      process_id: flags['process-id'] === undefined ? undefined : Number(flags['process-id']),
      attach: flags.attach,
    }
    const lines = [await readCommand(flags)].flat().map(line => buildArrayCommand(line, route))
    delete flags['cmd-file']
    flags.cmd = command === 'exec' ? lines : lines[0]
  }
  const progress = { case_key: flags['case-key'], step: Number(flags.step) }
  if (['exec', 'bg-start', 'bg-read', 'bg-stop', 'interactive', 'http'].includes(command)) await showCaseProgress(flags)
  if (command === 'work-plan') {
    const { publishWorkPlan } = await import('./live-work-plan.js')
    const text = flags.file ? await readFile(flags.file, 'utf8') : flags.json ?? (flags.stdin ? await readStdinText() : '')
    if (!text) throw new Error('请通过 --file、--json 或 --stdin 提供计划 JSON')
    result = await publishWorkPlan(JSON.parse(text), cfg)
  } else if (command === 'status') {
    result = await callGateway('/status', {}, cfg)
  } else if (command === 'exec') {
    result = await execute(flags)
    if (result?.environment_blocked || (Array.isArray(result) && result.some(failedExecution))) process.exitCode = 1
  } else if (command === 'bg-start') {
    result = await callGateway('/bg-start', { target: flags.target, command: await readCommand(flags) }, cfg, progress)
  } else if (command === 'bg-read') {
    result = await callGateway('/bg-read', {
      job_id: flags['job-id'],
      ...(flags['wait-ms'] ? { wait_ms: Number(flags['wait-ms']) } : {}),
    }, cfg, progress)
  } else if (command === 'bg-stop') {
    result = await callGateway('/bg-stop', { job_id: flags['job-id'] }, cfg, progress)
  } else if (command === 'interactive') {
    const exchanges = JSON.parse(await readFile(flags['exchanges-file'], 'utf8'))
    result = await callGateway('/interactive', { target: flags.target, exchanges }, cfg, progress)
  } else if (command === 'http') {
    const jsonPayload = flags['json-file']
      ? JSON.parse(await readFile(flags['json-file'], 'utf8'))
      : (flags.json ? JSON.parse(flags.json) : undefined)
    result = await callGateway('/http', {
      target: flags.target,
      method: flags.method || 'GET',
      path: flags.path || '/',
      ...(jsonPayload !== undefined ? { json: jsonPayload } : {}),
      ...(flags.body !== undefined ? { body: flags.body } : {}),
      ...(flags['timeout-ms'] ? { timeout_ms: Number(flags['timeout-ms']) } : {}),
    }, cfg, progress)
  } else if (command === 'register-cleanup') {
    if (flags['items-file'] || flags.items) {
      const rawItems = flags['items-file']
        ? JSON.parse(await readFile(flags['items-file'], 'utf8'))
        : JSON.parse(flags.items)
      const list = Array.isArray(rawItems) ? rawItems : (Array.isArray(rawItems?.items) ? rawItems.items : null)
      if (!list) throw new Error('register-cleanup --items / --items-file must be a JSON array')
      const items = list.map(item => {
        if (!item || typeof item !== 'object') return item
        const { cmd, desc, ...rest } = item
        return {
          ...rest,
          ...(rest.command === undefined && cmd !== undefined ? { command: cmd } : {}),
          ...(rest.description === undefined && desc !== undefined ? { description: desc } : {}),
        }
      })
      result = await callGateway('/register-cleanup', { items }, cfg)
    } else if (flags.kind === 'noop') {
      result = await callGateway('/register-cleanup', {
        kind: 'noop',
        target: flags.target,
        description: flags.desc || '',
      }, cfg)
    } else if (flags.kind === 'http') {
      const jsonPayload = flags['json-file']
        ? JSON.parse(await readFile(flags['json-file'], 'utf8'))
        : (flags.json ? JSON.parse(flags.json) : undefined)
      result = await callGateway('/register-cleanup', {
        kind: 'http',
        target: flags.target,
        method: flags.method || 'DELETE',
        path: flags.path,
        ...(jsonPayload !== undefined ? { json: jsonPayload } : {}),
        description: flags.desc || '',
      }, cfg)
    } else {
      result = await callGateway('/register-cleanup', {
        target: flags.target,
        command: await readCommand(flags),
        description: flags.desc || '',
      }, cfg)
    }
  } else if (command === 'run-cleanups') {
    result = await callGateway('/run-cleanups', {}, cfg)
  } else if (command === 'submit-result') {
    result = await submitResult(flags)
  } else {
    throw new Error(`unknown command: ${command}`)
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

if (import.meta.main ?? (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))) main().catch(error => {
  process.stderr.write(`${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error), ...(error?.payload ? { details: error.payload } : {}) })}\n`)
  process.exit(1)
})
