import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { endpointAlias } from './execution/environment.js'
import { endpointHost } from './execution/ssh.js'
import { buildRuntimeProtectionState, checkRuntimeNetworkIsolation, readBodyJson, safeTokenEqual, truncateOutput } from './live-verification.js'
import { updateAdmission } from './update-admission.js'

const entry = fileURLToPath(new URL('./live-verification-mcp.mjs', import.meta.url))
const targets = ['host', 'array']

// The child gets a loopback capability, never a password, key path or selectable
// environment. Desktop supplies a scope-specific settings check through Cordis.
export function createSshMcpGateway(ctx, environments, ssh, verification) {
  const grants = new Map()
  const pending = new Set()
  let server, listening, generation = 0

  async function execute(grant, body, signal) {
    const { target, command, timeout_ms: timeout } = body ?? {}
    if (!grant.targets.includes(target) || typeof command !== 'string' || !command.trim() ||
        Object.keys(body).some(key => !['target', 'command', 'timeout_ms'].includes(key)) ||
        (timeout !== undefined && (!Number.isSafeInteger(timeout) || timeout < 1))) {
      return { error: '请使用已选环境的节点和有效的 SSH 命令。' }
    }
    const { scope, environmentId, environmentUpdatedAt, isEnabled } = grant
    const expired = { error: 'SSH 授权或环境已变化，请在 MCP 设置中重新选择并启用。' }
    if (!(await isEnabled()) || grants.get(scope) !== grant) return expired
    signal.throwIfAborted()
    const owner = Symbol('ssh')
    const activity = scope === 'analysis' ? 'SSH MCP · 分析执行器' : 'SSH MCP · 讨论助手'
    let locks
    try {
      locks = verification.acquireLocks(grant.environment, owner, activity)
    } catch (error) {
      if (error.statusCode === 409) return { error: '该环境正在核验或执行 SSH 命令，请稍后再试。' }
      throw error
    }
    try {
      // Read after acquiring the lock. Connect with that exact record, so a
      // concurrent settings change cannot direct the command to a new host.
      const current = await environments.getResolved(environmentId)
      if (!current?.[target]?.ip || current.updated_at !== environmentUpdatedAt ||
          !(await isEnabled()) || grants.get(scope) !== grant) return expired
      signal.throwIfAborted()
      const { nodes, allMgmtIps } = buildRuntimeProtectionState(current)
      const check = checkRuntimeNetworkIsolation(command, nodes[target], allMgmtIps)
      if (check.blocked) return { blocked: true, error: check.reason }
      const result = await ssh.exec(endpointAlias(environmentId, target), command, Math.min(timeout ?? 30000, 30000), {
        guard: true, host: endpointHost(current[target]), signal,
      })
      const { success, exit_code, timed_out, blocked, duration_ms, stdout, stderr } = result
      return {
        target, success, exit_code, timed_out, blocked, duration_ms,
        stdout: truncateOutput(stdout), stderr: truncateOutput(stderr),
        ...(result.error ? { error: blocked ? result.error : timed_out ? 'SSH 命令执行超时。' : 'SSH 命令执行失败。' } : {}),
      }
    } finally {
      verification.releaseLocks(locks, owner)
    }
  }

  async function handle(req, res) {
    const respond = (status, value) => {
      if (res.destroyed) return
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    const grant = [...grants.values()].find(item => safeTokenEqual(req.headers.authorization, 'Bearer ' + item.token))
    if (!grant || req.method !== 'POST' || req.url !== '/exec') return respond(403, { error: '未授权的 SSH 请求。' })
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    try {
      const body = await readBodyJson(req, 64 * 1024)
      const admission = updateAdmission(ctx)
      const run = () => execute(grant, body, controller.signal)
      respond(200, await (admission ? admission.run(run) : run()))
    } catch (error) {
      // SSH and key-provider errors may contain private paths or credentials.
      const frozen = error.code === 'PANGEA_UPDATE_FROZEN'
      respond(frozen ? 409 : 400, { error: frozen ? '正在准备升级，请稍后再试。' : 'SSH 调用失败，请在环境管理中测试连接。' })
    }
  }

  async function bind({ environmentId, environmentUpdatedAt, scope, isEnabled }) {
    const startGeneration = generation
    if (!['analysis', 'assistant'].includes(scope) || !environmentId || !environmentUpdatedAt ||
        typeof isEnabled !== 'function' || !(await isEnabled())) return
    const environment = await environments.get(environmentId)
    const available = targets.filter(target => environment?.[target]?.ip)
    if (startGeneration !== generation || !available.length || environment.updated_at !== environmentUpdatedAt) return
    if (!server) {
      server = createServer((req, res) => {
        const task = handle(req, res)
        pending.add(task)
        task.finally(() => pending.delete(task))
      })
      listening = once(server, 'listening')
      server.listen(0, '127.0.0.1').unref()
    }
    try { await listening }
    catch (error) {
      if (startGeneration === generation) server = undefined
      throw error
    }
    if (startGeneration !== generation) return
    let grant = grants.get(scope)
    if (!grant || grant.environmentId !== environmentId || grant.environmentUpdatedAt !== environmentUpdatedAt) {
      grant = { scope, environment, environmentId, environmentUpdatedAt, isEnabled, targets: available, token: randomBytes(32).toString('hex') }
      grants.set(scope, grant)
    }
    return {
      name: 'liveverify', transport: 'stdio', command: process.execPath, args: [entry, '--ssh'],
      env: {
        PANGEA_SSH_URL: 'http://127.0.0.1:' + server.address().port, PANGEA_SSH_TOKEN: grant.token,
        PANGEA_SSH_TARGETS: available.join(','),
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      },
    }
  }

  async function dispose() {
    generation++
    grants.clear()
    if (server) {
      server.close()
      server.closeAllConnections()
      server = undefined
    }
    await Promise.allSettled([...pending])
  }
  return { bind, dispose }
}
