import { accessSync, constants, statSync } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, extname, isAbsolute, resolve, win32 } from 'node:path'

// Keep the Desktop scrub rules. A provider's explicit settings override the
// scrub, so only the Host may construct them. Never publish the resulting env.
export function childEnvironment(extra = {}, parent = process.env, windows = process.platform === 'win32') {
  const values = new Map()
  function put(key, value) {
    const identity = windows ? key.toUpperCase() : key
    if (value === undefined) values.delete(identity)
    else values.set(identity, [key, value])
  }
  for (const [key, value] of Object.entries(parent)) {
    if (!/KEY|PASSWORD|SECRET|TOKEN|^DSH_|^PANGEA_ACP_RUNTIME_CONFIG$|^OPENCODE_CONFIG_CONTENT$/i.test(key)) put(key, value)
  }
  for (const [key, value] of Object.entries(extra)) put(key, value)
  return Object.fromEntries(values.values())
}

function windowsValue(env, name) {
  const key = Object.keys(env).find(key => key.toUpperCase() === name)
  return key ? env[key] : undefined
}

export async function resolveExecutable(command, extra, signal) {
  signal?.throwIfAborted()
  if (typeof command !== 'string' || !command || command.includes('\0')) throw new Error('ACP executable must be a non-empty path or name')
  const windows = process.platform === 'win32'
  const env = childEnvironment(extra)
  const absolute = isAbsolute(command)
  if (!absolute && (command.includes('/') || (windows && /[\\:]/.test(command)))) {
    throw new Error('ACP executable must be an absolute path or a bare PATH name')
  }
  const executablePath = windows ? windowsValue(env, 'PATH') : env.PATH
  const extensions = windows && !absolute && !extname(command)
    ? (windowsValue(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(value => /^\.\w+$/.test(value))
    : ['']
  const directories = absolute ? [''] : (executablePath || '').split(delimiter).filter(Boolean)
  for (const directory of directories) {
    for (const extension of extensions) {
      signal?.throwIfAborted()
      const file = resolve(directory, command + extension)
      try {
        if (!(await stat(file)).isFile()) continue
        await access(file, constants.X_OK)
      } catch {
        continue
      }
      signal?.throwIfAborted()
      return file
    }
  }
  signal?.throwIfAborted()
  throw Object.assign(new Error(absolute ? 'ACP executable path unavailable' : 'ACP executable not found on PATH'), { code: 'ENOENT' })
}

// Windows cmd.exe consumes an extra pair of quotes with /s /c. A nested CALL
// can re-expand percent and caret even inside double quotes, so reject those
// characters outright. A bare option is required by wrappers examining %2.
export function windowsBatchArguments(argv) {
  const [file, ...args] = argv
  if (!file || !win32.isAbsolute(file) || !/^\.(cmd|bat)$/i.test(win32.extname(file))) {
    throw new Error('windowsBatch requires an absolute .cmd or .bat file')
  }
  const unsafe = argv.findIndex(value => typeof value !== 'string' || /[\0\r\n"%^]/.test(value))
  if (unsafe !== -1) throw new Error('windowsBatch argv cannot contain unsafe characters at argv[' + unsafe + ']')
  const quote = value => '"' + value.replace(/\\+$/, '$&$&') + '"'
  const line = [quote(file), ...args.map(value => /^--?[A-Za-z][A-Za-z0-9_-]*$/.test(value) ? value : quote(value))]
  return ['/d', '/q', '/v:off', '/s', '/c', '"' + line.join(' ') + '"']
}

export function resolveLaunch(spec, env) {
  const [program, ...args] = spec.argv
  if (!program || typeof program !== 'string') throw new Error('ACP requires a non-empty executable')
  if (!spec.windowsBatch) {
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(program)) throw new Error('ACP batch files require explicit windowsBatch')
    return { program, args, windowsVerbatimArguments: false }
  }
  if (process.platform !== 'win32') throw new Error('windowsBatch is only supported on Windows')
  const batch = windowsBatchArguments(spec.argv)
  const root = windowsValue(env, 'SYSTEMROOT')
  const interpreter = windowsValue(env, 'COMSPEC') || (root && win32.join(root, 'System32', 'cmd.exe'))
  if (!interpreter || !win32.isAbsolute(interpreter) || win32.basename(interpreter).toLowerCase() !== 'cmd.exe') {
    throw new Error('windowsBatch requires an absolute command interpreter')
  }
  if (!statSync(interpreter).isFile()) throw new Error('Windows command interpreter unavailable')
  accessSync(interpreter, constants.F_OK)
  return { program: interpreter, args: batch, windowsVerbatimArguments: true }
}
