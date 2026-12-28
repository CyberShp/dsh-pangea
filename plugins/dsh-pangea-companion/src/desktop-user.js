import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

// Private workbench IPC only. Do not merge these values into the DSH host,
// executable script environment, persisted topology settings or HTTP payloads.
let desktop
export function installDesktopUserProfile(profile, prepareOpenCode) {
  const previous = desktop
  const env = {}
  for (const key of ['USERPROFILE','HOME','CODEX_HOME','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY',
    'SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','REQUESTS_CA_BUNDLE','CURL_CA_BUNDLE']) {
    const value = profile?.[key]
    if (typeof value === 'string' && value.trim() && !value.includes('\0')) env[key] = value
  }
  const home = [env.USERPROFILE,env.HOME].find(value => value && isAbsolute(value))
  const next = { home, env, prepareOpenCode }
  desktop = next
  return () => { if (desktop === next) desktop = previous }
}

export function semanticUserEnv() {
  return { ...desktop?.env }
}

export function resolveDeviceKeyPath(value) {
  if (typeof value !== 'string' || !/^~(?:[\\/]|$)/.test(value)) return value
  const home = desktop ? desktop.home : homedir()
  if (!home) throw new Error('无法定位当前用户目录，请填写 SSH 私钥的绝对路径')
  return join(home, value.slice(2))
}

export async function precisionLauncher() {
  return desktop?.prepareOpenCode?.()
}
