#!/usr/bin/env node
// One stdio peer per verification worker. The host owns the gateway, SSH and cleanup.
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { callGateway, execute, failedExecution, showCaseProgress, submitResult } from './live-verification-cli.mjs'
import { ARRAY_ROUTES, buildArrayCommand } from './live-array-command.js'
import { publishWorkPlan } from './live-work-plan.js'

const [, , flag, configPath] = process.argv
const sshOnly = flag === '--ssh'
if (!sshOnly && (flag !== '--config' || !configPath)) throw new Error('Expected --config <task gateway>')
const config = sshOnly
  ? { url: process.env.PANGEA_SSH_URL, token: process.env.PANGEA_SSH_TOKEN }
  : JSON.parse(await readFile(configPath, 'utf8'))
if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(config.url) || !config.token) throw new Error('Invalid local verification gateway')

const text = { type: 'string', minLength: 1 }
const target = { type: 'string', enum: ['host', 'array'].filter(key => !sshOnly || process.env.PANGEA_SSH_TARGETS?.split(',').includes(key)) }
const positive = { type: 'integer', minimum: 1 }
const progress = sshOnly ? {} : { case_key: text, step: positive }
const list = (items, minItems = 1) => ({ type: 'array', items, minItems })
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const script = config.skill_script
const workPlan = !sshOnly && config.work_plan === true
const VERIFY_DEFAULT_TIMEOUT_MS = 30_000
const VERIFY_MAX_TIMEOUT_MS = 45_000
const arrayRoute = config.has_array === true
  ? { route: { type: 'string', enum: ARRAY_ROUTES }, process_id: positive, attach: text }
  : null
const execTool = {
  name: 'exec',
  description: sshOnly
    ? '通过 SSH 在所选环境的已配置节点按序执行 commands。host 为主机，array 为阵列。每条最多 30 秒，首错即停。'
    : '在已连接的节点上按序执行 commands。每条独立回执，首错即停，不要重放已执行部分。单次调用上限 45000ms（默认 30000ms），超长等待请改用 bg_start + bg_read。' +
    (script ? '也可只传本次 script 和 params 代替 commands。' : ''),
  inputSchema: object({
    target, commands: list(text), timeout_ms: positive, ...progress,
    ...(script ? { script: { type: 'string', enum: [script.name] }, params: { type: 'object' } } : {}),
  }, script ? ['target'] : ['target', 'commands']),
}
const tools = sshOnly ? [execTool] : [
  ...(workPlan ? [{
    name: 'work_plan',
    description: '仅向工作台追加本目标的学习计划或变更，不下发设备命令。plan 传 summary、business、steps；retry 传 step、reason、command_ids（原尝试、复查）、steps（同一步的备选命令）；evidence、blocked 传 step、reason、可用的 command_ids。未使用的可选字段（如 gap、excerpt、criteria、target、parameters、sources）请直接省略，勿传空串或 null。最小 plan 示例：{"case_key":"<target_key>","kind":"plan","summary":"简述计划","steps":[{"step":1,"title":"步骤标题","commands":["cmd1"]}]}。不得包含凭据。',
    inputSchema: object({
      case_key: text, kind: { type: 'string', enum: ['plan', 'retry', 'evidence', 'blocked'] },
      summary: text, step: positive, reason: text, command_ids: list(text, 0),
      business: list(object({ name: text, mode: text, objects: list(text, 0) }, ['name']), 0),
      steps: list(object({
        step: positive, title: text, target: text, commands: list(text, 0), parameters: list(text, 0),
        sources: list(text, 0), excerpt: text, criteria: text, gap: text,
      }, ['step', 'title'])),
    }, ['case_key', 'kind']),
  }] : []),
  ...(arrayRoute ? [{
    name: 'array_command',
    description: '直接执行本次资料中的阵列子命令。pgd 经 anytest，nas/ntt/xnet/nof 经 diagsh 进程 12，fru 经 21。其他进程选 process 并填进程代号 process_id 或实例名 attach（二选一）。commands 仅填子命令，每条独立回执，首错即停。单次调用上限 45000ms（默认 30000ms），超长等待请改用 bg_start + bg_read。变更前登记恢复命令。',
    inputSchema: object({ ...arrayRoute, commands: list(text), timeout_ms: positive, ...progress }, ['route', 'commands']),
  }] : []),
  execTool,
  {
    name: 'interactive', description: '在同一终端按顺序发送文本并等待 expect 正则（支持前缀 (?i)/(?m)/(?s)）。省略 send 时只等待。',
    inputSchema: object({ target, exchanges: list(object({
      send: { type: 'string' }, expect: text, timeout_seconds: positive,
    }, ['expect'])), ...progress }, ['target', 'exchanges']),
  },
  {
    name: 'bg_start', description: '启动需持续运行的任务，返回 job_id。',
    inputSchema: object({ target, command: text, ...progress }, ['target', 'command']),
  },
  {
    name: 'bg_read', description: '读取本次后台任务输出。',
    inputSchema: object({ job_id: text, wait_ms: { type: 'integer', minimum: 0 }, ...progress }, ['job_id']),
  },
  {
    name: 'bg_stop', description: '停止本次后台任务。',
    inputSchema: object({ job_id: text, ...progress }, ['job_id']),
  },
  {
    name: 'register_cleanup', description: '变更前登记针对本次对象的恢复命令，宿主逆序清理。确实自恢复时用 noop 并说明原因。' +
      (arrayRoute ? '阵列恢复可用 target=array 和 array_command 的 route、process_id 或 attach，command 仅填一条子命令。' : ''),
    inputSchema: object({ items: list(object({
      target, command: text, description: text, kind: { type: 'string', enum: ['ssh', 'noop'] }, ...arrayRoute,
    }, ['target', 'description'])) }, ['items']),
  },
  {
    name: 'submit_result', description: '将完整核验结果 JSON 对象作为 result 提交。校验失败时仅修正结果，不重放操作。',
    inputSchema: object({ result: { type: 'object', properties: { items: list({ type: 'object' }) }, required: ['items'] } }, ['result']),
  },
]
if (config.session_id) tools.push({ name: 'status', description: '仅在阶段不明时查询网关阶段和清理登记数。', inputSchema: object({}) })

function compileExpectRegex(raw) {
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

// Validate the advertised subset before doing anything, including the full batch.
function check(schema, value, key) {
  const fail = reason => { throw new Error(`参数无效 ${key}：${reason}`) }
  if (schema.enum && !schema.enum.includes(value)) fail(`须为 ${schema.enum.join(' / ')}`)
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('须为对象')
    const required = new Set(schema.required || [])
    for (const name of required) if (!Object.hasOwn(value, name)) fail(`缺少必填字段 ${name}`)
    for (const [name, item] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, name)) {
        const prop = schema.properties[name]
        if (!required.has(name) && (item === null || item === undefined ||
          (prop.type === 'string' && prop.minLength && !prop.enum && typeof item === 'string' && !item.trim()))) {
          delete value[name]
          continue
        }
        check(prop, item, `${key}.${name}`)
      } else if (schema.additionalProperties === false) fail(`未知字段 ${name}`)
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) fail('须为数组')
    if (schema.minItems && value.length < schema.minItems) fail(`至少包含 ${schema.minItems} 项`)
    for (let i = 0; i < value.length; i++) check(schema.items, value[i], `${key}[${i}]`)
  } else if (schema.type === 'integer') {
    if (!Number.isSafeInteger(value) || (schema.minimum !== undefined && value < schema.minimum)) {
      fail(schema.minimum !== undefined ? `须为 >= ${schema.minimum} 的整数` : '须为整数')
    }
  } else if (typeof value !== 'string') {
    fail('须为字符串')
  } else if (schema.minLength && !value.trim()) {
    fail('须为非空字符串')
  }
}

const jobTargets = new Map()
const lifetime = new AbortController()
async function call({ name, arguments: args = {} }, cancelled) {
  const signals = sshOnly
    ? { cancelled, disconnected: AbortSignal.any([cancelled, lifetime.signal]) }
    : { cancelled, disconnected: lifetime.signal, configPath }
  const tool = tools.find(item => item.name === name)
  if (!tool) throw new Error(sshOnly ? 'SSH MCP 仅支持 exec' : '本次核验未提供此工具')
  check(tool.inputSchema, args, name)
  if (name === 'work_plan') return publishWorkPlan(args, configPath, config)
  const { case_key, step, ...body } = args
  if (name === 'submit_result') return submitResult({ config: configPath, json: JSON.stringify(body.result) }, config)
  if (name === 'exec' && (body.commands ? body.script || body.params : !body.script || !body.params)) {
    throw new Error('请提供 commands 或本次脚本的 script 和 params，二选一')
  }
  if (name === 'array_command') {
    body.target = 'array'
    body.commands = body.commands.map(command => buildArrayCommand(command, body))
  }
  if (name === 'register_cleanup' && arrayRoute) {
    body.items = body.items.map(({ route, process_id, attach, ...item }) => {
      if (route === undefined && process_id === undefined && attach === undefined) return item
      if (item.target !== 'array' || item.kind === 'noop') throw new Error('仅阵列恢复命令可指定 route')
      return { ...item, command: buildArrayCommand(item.command, { route, process_id, attach }) }
    })
  }
  if (name === 'interactive') {
    // A late malformed expression must not leave a partially sent interaction.
    for (const { expect } of body.exchanges) compileExpectRegex(expect)
  }
  if (case_key && step) await showCaseProgress({ config: configPath, 'case-key': case_key, step })
  if (name === 'exec' || name === 'array_command') {
    const timeoutMs = sshOnly
      ? body.timeout_ms
      : Math.min(body.timeout_ms ?? VERIFY_DEFAULT_TIMEOUT_MS, VERIFY_MAX_TIMEOUT_MS)
    return execute({
      config: configPath, 'case-key': case_key, step, target: body.target, 'timeout-ms': timeoutMs, cmd: body.commands,
      script: body.script, params: JSON.stringify(body.params),
    }, config, sshOnly ? signals : { ...signals, batchBudgetMs: VERIFY_MAX_TIMEOUT_MS })
  }
  const data = await callGateway('/' + name.replace('_', '-'), body, config, { ...signals, case_key, step })
  if (name === 'bg_start' && typeof data?.job_id === 'string' && data.job_id) {
    jobTargets.set(data.job_id, body.target)
  }
  return data
}

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
function reply(id, payload) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n')
}

async function invoke({ id, params }, signal) {
  if (signal.aborted) return
  let data, isError
  try {
    data = await call(params, signal)
    if (params.name === 'exec' || params.name === 'array_command') isError = [data].flat().some(failedExecution)
    else if (params.name.startsWith('bg_')) {
      isError = Boolean(data.error) || (data.running === false && !data.stopped && data.exit_code !== 0)
    } else isError = data?.success === false
  } catch (error) {
    isError = true
    data = error.payload ?? { error: error.message }
  }
  if (!signal.aborted) reply(id, { result: { content: [{ type: 'text', text: JSON.stringify(data) }], isError } })
}

// In verification mode, host and array use independent lanes with barriers for
// cross-lane operations; sshOnly stays single-queued to avoid self-409 locks.
const pending = new Map()
let queue = Promise.resolve()
const lanes = { host: Promise.resolve(), array: Promise.resolve() }
let planQueue = Promise.resolve()

function enqueueLane(lane, run) {
  const next = lanes[lane].then(run, run)
  lanes[lane] = next.catch(() => {})
  return next
}

function enqueueBarrier(run) {
  const next = Promise.all([lanes.host, lanes.array, planQueue]).then(run)
  const settled = next.catch(() => {})
  lanes.host = settled
  lanes.array = settled
  return next
}

function enqueueWorkPlan(hasCommandIds, run) {
  const deps = hasCommandIds ? [lanes.host, lanes.array, planQueue] : [planQueue]
  const next = Promise.all(deps).then(run)
  planQueue = next.catch(() => {})
  return next
}

function schedule(params, run) {
  if (sshOnly) {
    const next = queue.then(run, run)
    queue = next.catch(() => {})
    return next
  }
  const name = params?.name
  const args = params?.arguments
  if (name === 'array_command') return enqueueLane('array', run)
  if (name === 'exec' || name === 'interactive' || name === 'bg_start') {
    if (args?.target === 'host' || args?.target === 'array') return enqueueLane(args.target, run)
    return run()
  }
  if (name === 'bg_read' || name === 'bg_stop') {
    const lane = typeof args?.job_id === 'string' ? jobTargets.get(args.job_id) : undefined
    return lane ? enqueueLane(lane, run) : enqueueBarrier(run)
  }
  if (name === 'work_plan') {
    const hasCommandIds = Array.isArray(args?.command_ids) && args.command_ids.length > 0
    return enqueueWorkPlan(hasCommandIds, run)
  }
  if (name === 'register_cleanup' || name === 'submit_result' || name === 'status') {
    return enqueueBarrier(run)
  }
  return run()
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on('line', line => {
  let request
  try { request = JSON.parse(line) } catch { return reply(null, { error: { code: -32700, message: 'Parse error' } }) }
  const { id, method, params } = request ?? {}
  if (method === 'notifications/cancelled') pending.get(params?.requestId)?.abort()
  if (id === undefined) return
  if (method === 'initialize') return reply(id, { result: {
    protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
    capabilities: { tools: {} }, serverInfo: { name: 'liveverify', version: '1.0.0' },
  } })
  if (method === 'ping') return reply(id, { result: {} })
  if (method === 'tools/list') return reply(id, { result: { tools } })
  if (method !== 'tools/call') return reply(id, { error: { code: -32601, message: 'Method not found' } })
  const controller = new AbortController()
  pending.set(id, controller)
  schedule(params, () => invoke(request, controller.signal)).finally(() => pending.delete(id))
})
input.once('close', () => {
  lifetime.abort()
  for (const controller of pending.values()) controller.abort()
})
