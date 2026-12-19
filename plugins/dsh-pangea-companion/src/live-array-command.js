// Only the invocation convention is shared. Subcommands come from the current
// case's local references. Process numbers are array module codes, not OS PIDs.
const routes = Object.freeze({ pgd: null, nas: 12, ntt: 12, xnet: 12, nof: 12, fru: 21, process: null })
export const ARRAY_ROUTES = Object.freeze(Object.keys(routes))

const quote = value => `'${value.replaceAll("'", "'\\''")}'`

// anytest takes separate arguments. Preserve quoted spaces and empty arguments
// without evaluating variables, command substitutions or globs on the shell.
function pgdArguments(line) {
  const args = []
  let word = '', delimiter = '', started = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (!delimiter && /[ \t]/.test(c)) {
      if (started) args.push(word)
      word = ''
      started = false
      continue
    }
    started = true
    if (!delimiter && (c === '"' || c === "'")) delimiter = c
    else if (c === delimiter) delimiter = ''
    else if (c === '\\' && delimiter !== "'") {
      if (++i === line.length) throw new Error('pgd 参数转义不完整')
      if (delimiter === '"' && !/["$\x60\\]/.test(line[i])) word += '\\'
      word += line[i]
    } else word += c
  }
  if (delimiter) throw new Error('pgd 参数引号未闭合')
  if (started) args.push(word)
  return args
}

export function buildArrayCommand(command, { route, process_id }) {
  if (!Object.hasOwn(routes, route)) throw new Error('请选择阵列命令的 route')
  if (route === 'process') {
    if (!Number.isSafeInteger(process_id) || process_id < 1) throw new Error('process 路由需要正整数进程代号 process_id')
  } else if (process_id !== undefined) throw new Error('仅 process 路由可指定 process_id')
  if (typeof command !== 'string' || !command.trim() || /[\x00-\x08\x0a-\x1f\x7f\u2028\u2029]/.test(command)) {
    throw new Error('每条阵列子命令必须是非空单行文本')
  }
  const line = command.trim()
  const args = route === 'pgd' ? pgdArguments(line) : null
  const verb = args ? args[0] : line.split(/\s/, 1)[0].replace(/['"]/g, '')
  if (!verb || /^(?:\S*\/)?(?:anytest|pgd|diagsh|diagnose_usr)$/i.test(verb)) {
    throw new Error('仅填写子命令，省略 anytest、pgd、diagsh 和 diagnose_usr 入口')
  }
  if (args) return 'anytest ' + args.map(arg => /^[a-z0-9_.,:/+=@-]+$/i.test(arg) ? arg : quote(arg)).join(' ')
  return `diagsh '--attach=*${process_id ?? routes[route]}' --cmd=${quote(line)}`
}
