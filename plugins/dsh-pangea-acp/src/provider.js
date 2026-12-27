import { accessSync, constants, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { scratchEditPermission } from './policy.js'
import { launchError } from './protocol.js'
import { startAcpRun } from './worker.js'

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647
}

export function validateProvider(config) {
  const spec = { permission: 'reject', args: [], env: {}, disposeEofGraceMs: 6000,
    disposeGraceMs: 3000, ...config }
  for (const key of ['providerName', 'command']) {
    if (typeof spec[key] !== 'string' || !spec[key].trim()) throw Error('Invalid ACP ' + key)
  }
  if (!Array.isArray(spec.args) || spec.args.some(value => typeof value !== 'string')) throw Error('Invalid ACP arguments')
  if (!['allow', 'reject'].includes(spec.permission)) throw Error('Invalid ACP permission')
  if (!spec.env || typeof spec.env !== 'object' || Array.isArray(spec.env) ||
    Object.values(spec.env).some(value => typeof value !== 'string')) throw Error('Invalid ACP environment')
  for (const key of ['disposeEofGraceMs', 'disposeGraceMs', 'diagnosticOutputLimit']) {
    if (key === 'diagnosticOutputLimit' && spec[key] == null) continue
    if (!positiveInteger(spec[key])) throw Error('Invalid ACP ' + key)
  }
  return Object.freeze({ ...spec, args: [...spec.args], env: { ...spec.env } })
}

function workspace(config, request) {
  const cwd = config.cwd ?? request.cwd ?? request.parent?.session?.header?.cwd
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || !statSync(cwd).isDirectory()) {
    throw Error('ACP requires an absolute working directory')
  }
  accessSync(cwd, constants.X_OK)
  return cwd
}

export async function startProvider(config, request, host) {
  request.signal.throwIfAborted()
  const cwd = workspace(config, request)
  const env = { ...config.env }
  // Scope the dispatcher marker and temporary paths to this worker only.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'PANGEA_WORKER_TRANSPORT') delete env[key]
  }
  if (!request.discoverOnly) env.PANGEA_WORKER_TRANSPORT = 'desktop-cli'
  if (request.scratchDirectory !== undefined) {
    const scratch = request.scratchDirectory
    if (typeof scratch !== 'string' || !isAbsolute(scratch)) throw Error('ACP scratchDirectory must be an absolute path')
    await mkdir(scratch, { recursive: true })
    for (const key of Object.keys(env)) {
      if (['TEMP','TMP','TMPDIR','PANGEA_WORKER_SCRATCH'].includes(key.toUpperCase())) delete env[key]
    }
    Object.assign(env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch, PANGEA_WORKER_SCRATCH: scratch })
    if (config.providerName === 'pangea-opencode') env.OPENCODE_PERMISSION = scratchEditPermission(env)
  }
  const configuredCommand = config.configuredCommand ?? config.command
  const windows = process.platform === 'win32'
  let command = config.command
  try {
    if (windows) command = await host.backend.resolveExecutable(command, env, request.signal)
  } catch (error) {
    throw launchError(error, { launchStage: 'resolve_executable', configuredCommand,
      resolvedCommand: command, launcherKind: 'direct', cwd })
  }
  const windowsBatch = windows && /\.(cmd|bat)$/i.test(command)
  const launch = { configuredCommand, resolvedCommand: command, cwd,
    launcherKind: windowsBatch ? 'windows-batch' : 'direct',
    launcherCommand: windowsBatch ? process.env.ComSpec ?? 'cmd.exe' : command }
  request.signal.throwIfAborted()
  try {
    return await startAcpRun(request, {
      ...config, command, cwd, env, launch, windowsBatch,
      codeagentPermissionInput: config.providerName === 'pangea-codeagent',
      recoveryFence: !request.discoverOnly,
      spawn: spec => host.backend.spawn(spec),
      analysisMcpServers: host.analysisMcpServers,
      onError: () => host.warn?.('ACP worker failed for ' + config.providerName + '. Check the task diagnostics.')
    })
  } catch (error) { throw launchError(error, launch) }
}
