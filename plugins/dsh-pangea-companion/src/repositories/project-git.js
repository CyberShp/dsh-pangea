// Only the trusted desktop host installs this module-local snapshot. In particular
// it is never part of process.env, the DSH launch snapshot or an ACP request.
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { withGitLongPaths } from './git-environment.js'
import { plainAccount } from '../knowledge-privacy.js'

const execute = promisify(execFile)
const userKeys = [
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME',
  'USERNAME', 'USERDOMAIN', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'PROGRAMW6432', 'SYSTEMDRIVE',
  'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'SSH_ASKPASS', 'SSH_ASKPASS_REQUIRE', 'DISPLAY',
  'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_SSH_VARIANT', 'GIT_ASKPASS', 'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
]
let projectGit

// Ignore empty/relative PATH entries. Never search the project directory for git.exe.
// Prefer the user's Git for Windows (including its helpers); MinGit is the fallback.
async function isFile(name) {
  try { return (await stat(name)).isFile() } catch { return false }
}

export async function resolveProjectGit(profile, host, platform = process.platform, available = isFile) {
  const windows = platform === 'win32'
  const paths = windows ? path.win32 : path.posix
  const absolute = value => typeof value === 'string' && paths.isAbsolute(value) &&
    (!windows || /^(?:[a-z]:[\\/]|\\\\)/i.test(value))
  const home = [profile.HOME, profile.USERPROFILE].find(absolute)
  if (!home) throw new Error('无法定位 Windows 用户的 Git 主目录，请检查 HOME 或 USERPROFILE。')
  const env = {}
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG']) {
    if (host[key] !== undefined) env[key] = host[key]
  }
  for (const key of userKeys) {
    if (typeof profile[key] === 'string') env[key] = profile[key]
  }
  env.HOME = home
  if (!absolute(env.USERPROFILE)) env.USERPROFILE = home
  const dirs = new Set()
  let executable
  for (const value of [profile.PATH, host.PATH]) {
    for (const entry of (value || '').split(paths.delimiter)) {
      const dir = entry.trim().replace(/^"(.*)"$/, '$1')
      if (!absolute(dir) || dirs.has(dir)) continue
      dirs.add(dir)
      if (executable) continue
      const candidate = paths.join(dir, windows ? 'git.exe' : 'git')
      if (await available(candidate)) executable = candidate
    }
  }
  env.PATH = [...dirs].join(paths.delimiter)
  // OpenSSH performs verification and updates the user's known_hosts itself.
  // The packaged fallback only offers a native yes/no prompt for first contact.
  if (windows && !env.SSH_ASKPASS && profile.PANGEA_GIT_ASKPASS) {
    env.SSH_ASKPASS = profile.PANGEA_GIT_ASKPASS
    env.PANGEA_PROJECT_ASKPASS = '1'
  }
  if (windows && env.SSH_ASKPASS) env.SSH_ASKPASS_REQUIRE ||= 'force'
  return { executable, env }
}

export function installProjectGitProfile(profile) {
  const previous = projectGit
  // Never stall desktop startup on a disconnected PATH entry or a bad user setting.
  const input = { ...profile }
  let resolved
  const next = () => resolved ??= resolveProjectGit(input, process.env)
  projectGit = next
  return () => { if (projectGit === next) projectGit = previous }
}

export async function runProjectGit(cwd, args, hooksPath, options) {
  // CodeHub runs plumbing commands without a checkout. Keep article bytes off
  // the command line and give each proposal its own index, even on Windows.
  const { input, indexFile, fallbackProfile, bare = false, ...execution } = options
  const profile = projectGit ?? fallbackProfile
  const { executable, env } = profile ? await profile() : {
    executable: 'git', env: { ...process.env, GCM_INTERACTIVE: 'never' },
  }
  if (!executable) throw Object.assign(new Error('Git executable not found'), { code: 'ENOENT' })
  // A first-time host prompt may require the user to verify a fingerprint.
  if (profile && ['ls-remote', 'fetch'].includes(args[0]) && options.timeout === 30000) {
    execution.timeout = 120000
  }
  // -C avoids CreateProcess's cwd length limit. Preserve the long-path overlay,
  // disabled hooks, explicit push refspec and lazy LFS policy for both callers.
  return withGitLongPaths(async configured => {
    const run = async command => {
      const pending = execute(executable, [
        '-c', `core.hooksPath=${hooksPath}`, '-c', 'core.longpaths=true',
        ...(command[0] === 'push' ? ['-c', 'push.followTags=false', '-c', 'push.recurseSubmodules=no'] : []),
        '-C', path.resolve(cwd), ...(bare ? ['--git-dir=.'] : []), ...command,
      ], {
        ...execution, windowsHide: true,
        env: { ...configured, GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1',
          ...(indexFile ? { GIT_INDEX_FILE: indexFile } : {}) },
      })
      if (input === undefined || !pending.child.stdin) return pending
      const [result] = await Promise.all([pending, pipeline([input], pending.child.stdin)])
      return result
    }
    const result = await run(args)
    // get-url expands url.*.insteadOf. Never persist a user token from that
    // expansion in an injection checkout, task receipt or reimported remote.
    if (args[0] === 'remote' && args[1] === 'get-url' && hasUserInfo(result.stdout)) {
      const remote = args.at(-1)
      const keys = args.includes('--push') ? ['pushurl', 'url'] : ['url']
      for (const key of keys) {
        const raw = await run(['config', '--get-all', `remote.${remote}.${key}`]).catch(error => {
          if (error.code !== 1) throw error
        })
        if (!raw) continue
        const url = raw.stdout.trimEnd()
        if (!url || /[\r\n]/.test(url) || unsafeGitLogin(url)) break
        if (url === result.stdout.trimEnd()) return raw
        const expanded = await run(['ls-remote', '--get-url', '--', url])
        if (expanded.stdout.trimEnd() === result.stdout.trimEnd()) return raw
        break
      }
      throw Object.assign(new Error('Git 远端地址含密码、令牌或不支持的用户名。请使用 Git 凭据管理器或 SSH。'), { code: 'GIT_REMOTE_USERINFO' })
    }
    return result
  }, { env, cwd, signal: options.signal })
}

const hasUserInfo = value => /(?:https?:\/\/[^/\s]+|ssh:\/\/[^/\s:]*:[^/\s]+)@/i.test(value)
// Inspect the original authority. URL parsing normalizes empty passwords
// and encoded delimiters, which must not turn credentials into a login.
export function unsafeGitLogin(url) {
  const login = /^https?:\/\/([^/\s]*)@/i.exec(url)
  if (!login) return hasUserInfo(url)
  return !/^https:\/\//i.test(url) || !plainAccount(login[1]) || /[?#\\]/.test(url)
}
export const redactGitMessage = message => String(message)
  .replace(/(https?:\/\/)[^/\s]+@/gi, '$1***@')
  .replace(/(ssh:\/\/)[^/\s:]*:[^/\s]+@/gi, '$1***@')
