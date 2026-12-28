import { childEnvironment, resolveLaunch } from './process/launch.js'
import { delimiter, join } from 'node:path'
import { apply as install } from './index.js'

// The Windows launcher supplies these privately, before the product plugin
// starts. Never put this profile in the host environment or a web response.
const common = [
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'USERNAME', 'USERDOMAIN',
  'PATH', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE'
]
const specific = {
  'pangea-nga': ['NGA_HOME', 'NGA_CONFIG', 'NGA_CONFIG_DIR', 'NGA_CONFIG_PATH'],
  'pangea-codeagent': [
    'CODEAGENT_HOME', 'CODEAGENT_CONFIG', 'CODEAGENT_CONFIG_DIR', 'CODEAGENT_CONFIG_PATH',
    'CODEAGENT3_HOME', 'CODEAGENT3_CONFIG', 'CODEAGENT3_CONFIG_DIR', 'CODEAGENT3_CONFIG_PATH',
    'CODEAGENT3_WINDOWS_SHELL_TYPE'
  ],
  'pangea-opencode': ['OPENCODE_HOME', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR', 'OPENCODE_DATA_DIR']
}
let desktop

function providerEnvironments(profile = {}, host = process.env) {
  const values = new Map()
  for (const [key, value] of Object.entries(profile)) {
    if (typeof value === 'string' && value.trim() && !value.includes('\0')) values.set(key.toUpperCase(), value)
  }
  // The isolated DSH profile sets XDG explicitly. The CLI must see the same
  // defaults as in a normal shell even if the login only supplies USERPROFILE.
  const home = values.get('HOME') || values.get('USERPROFILE')
  if (home) {
    values.set('HOME', home)
    if (!values.has('USERPROFILE')) values.set('USERPROFILE', home)
    if (!values.has('XDG_CONFIG_HOME')) values.set('XDG_CONFIG_HOME', join(home, '.config'))
    if (!values.has('XDG_DATA_HOME')) values.set('XDG_DATA_HOME', join(home, '.local', 'share'))
    if (!values.has('XDG_STATE_HOME')) values.set('XDG_STATE_HOME', join(home, '.local', 'state'))
  }
  // Keep the packaged runtime available to npm batch launchers when the
  // user's shell does not have its own Node. TEMP, Git and SSH stay isolated.
  if (values.has('PATH') && host.PATH) {
    values.set('PATH', values.get('PATH') + delimiter + host.PATH)
  }
  const environments = new Map()
  for (const [id, keys] of Object.entries(specific)) {
    const env = {}
    for (const key of [...common, ...keys]) if (values.has(key)) env[key] = values.get(key)
    environments.set(id, env)
  }
  return environments
}

// Reuse provider-specific profile filtering and safe Windows npm shim handling.
// The caller supplies only trusted host discovery results, never project args.
export function desktopOpenCodeLauncher(profile, provider, host) {
  const env = childEnvironment(providerEnvironments(profile,host).get('pangea-opencode'),host)
  const launch = args => resolveLaunch({
    argv: [provider.resolved_command, ...args], windowsBatch: provider.launcher_kind === 'windows-batch',
  }, env)
  return { env, launch }
}

export function installDesktopAgents({ profile, discover }) {
  desktop = {
    environments: providerEnvironments(profile),
    discover: discover && (async () => {
      const { version, providers, profile: updated } = await discover()
      return { version, providers, environments: updated && providerEnvironments(updated) }
    })
  }
}

// Only the product entry consumes this private channel. Standalone services
// (including their process backends) cannot read the installed profile.
export const applyProduct = ctx => install(ctx, { requireProductHost: true, desktop })
