import { normalizeAcpLaunchArgs } from './launch-args.js'

const DEFAULTS = [
  { providerName: 'pangea-nga', command: 'nga', args: ['acp'] },
  { providerName: 'pangea-codeagent', command: 'codeagent', args: ['acp'] },
  { providerName: 'pangea-opencode', command: 'opencode', args: ['acp'] }
]

function runtimeProviders(env = process.env) {
  const raw = env.PANGEA_ACP_RUNTIME_CONFIG
  if (typeof raw !== 'string' || raw.trim() === '') return {}
  const parsed = JSON.parse(raw)
  if (parsed?.version !== 1 || !parsed.providers || typeof parsed.providers !== 'object' || Array.isArray(parsed.providers)) {
    throw new Error('PANGEA_ACP_RUNTIME_CONFIG must contain version=1 and a providers object')
  }
  return parsed.providers
}

export function configuredProviders(env = process.env, platform = process.platform) {
  const configured = runtimeProviders(env)
  const entries = []
  for (const defaults of DEFAULTS) {
    const value = configured[defaults.providerName] ?? {}
    if (value.available === false) continue
    const configuredCommand = typeof value.command === 'string' && value.command.trim()
      ? value.command.trim()
      : defaults.command
    const command = typeof value.resolved_command === 'string' && value.resolved_command.trim()
      ? value.resolved_command.trim()
      : configuredCommand
    const args = normalizeAcpLaunchArgs(defaults.providerName, Array.isArray(value.args) ? value.args : defaults.args)
    if (defaults.providerName === 'pangea-opencode' && args.includes('acp')) {
      if (!args.includes('--print-logs')) args.push('--print-logs')
      if (!args.some(arg => arg === '--log-level' || arg.startsWith('--log-level='))) args.push('--log-level', 'ERROR')
    }
    const providerEnv = {}
    if (defaults.providerName === 'pangea-opencode') {
      // Desktop owns the Graph binding. OpenCode's PANGEA plugin tools use a
      // different dispatcher and must not be exposed in these ACP sessions.
      const inline = JSON.parse(env.OPENCODE_CONFIG_CONTENT || '{}')
      const permission = typeof inline.permission === 'string'
        ? { '*': inline.permission } : { ...inline.permission }
      delete permission['pangea_*']
      permission['pangea_*'] = 'deny'
      providerEnv.OPENCODE_CONFIG_CONTENT = JSON.stringify({ ...inline, permission })
    }
    if (platform === 'win32' && defaults.providerName === 'pangea-codeagent') {
      const key = Object.keys(env).find(key => key.toUpperCase() === 'CODEAGENT3_WINDOWS_SHELL_TYPE') ?? 'CODEAGENT3_WINDOWS_SHELL_TYPE'
      providerEnv[key] = typeof env[key] === 'string' && env[key].trim() ? env[key] : 'powershell'
    }
    entries.push({
      providerName: defaults.providerName,
      command,
      configuredCommand,
      args,
      permission: 'allow',
      env: providerEnv
    })
  }
  return entries
}
