import { physicalMac } from '../switch-discovery.js'
import { attachSwitchDetails, switchMacEntries } from './switch-details.js'
import { endpointHost } from './ssh.js'
import { attachSwitchEvidence, attachSwitchLocal, switchInterfaces } from './switch-output.js'

// Shell and exec share the same operations. Only the title goes to progress.
const base = [
  { command: 'display interface brief', title: '读取物理端口状态' },
  { command: 'display lldp neighbor', title: '读取 LLDP 邻居表' },
  { command: 'display mac-address dynamic', title: '读取动态 MAC 地址表' },
  { command: 'display lldp local', title: '读取本机 LLDP 信息', timeout: 3000 },
]
// Three bulk reads keep the command count independent of the port count.
// Before/after direct-path checks intentionally collect only the four base tables.
const extended = [...base,
  { command: 'display eth-trunk', title: '读取链路聚合信息' },
  { command: 'display port vlan', title: '读取端口 VLAN 配置' },
  { command: 'display interface', title: '读取接口详情和收发统计', timeout: 30_000 },
]
const maxOutput = 2 * 1024 * 1024
const more = /----[ \t]*More[ \t]*----/i
const clean = text => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\x08/g, '')
const failure = (message, statusCode) => Object.assign(new Error(message), { statusCode })

// VRP normally offers an interactive user view, not a Linux exec shell.
// Keep one connection, advance its pager with Space and never change settings.
function readShell(client, commands, signal, progress) {
  if (!client.shell) return null
  return new Promise(resolve => {
    const replies = []
    let channel, prompt, done = false, buffer = '', timer
    function finish(value) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      try { channel?.close() } catch {}
      resolve(value)
    }
    const abort = () => finish(replies)
    function arm() {
      clearTimeout(timer)
      timer = setTimeout(() => {
        replies.timedOut = true
        finish(replies)
      }, commands[replies.length].timeout ?? 15_000)
    }
    function send(value) {
      try { channel.write(value) } catch { abort() }
    }
    function receive(chunk) {
      if (done) return
      buffer += chunk
      if (buffer.length >= maxOutput) return abort()
      const tail = clean(buffer.slice(-512))
      const last = tail.trimEnd().split(/[\r\n]/).at(-1).trim()
      if (prompt && more.test(last)) {
        buffer = buffer.slice(0, -512) + tail.replace(more, '')
        send(' ')
        return
      }
      if (!prompt) {
        if (!/^<[^<>\r\n]{1,128}>$/.test(last)) return
        prompt = last
      } else {
        if (last !== prompt) return
        replies.push(clean(buffer).trimEnd().slice(0, -prompt.length))
      }
      if (replies.length === commands.length) return finish(replies)
      buffer = ''
      arm()
      const { command, title } = commands[replies.length]
      progress?.('collect', title, replies.length, commands.length)
      send(command + '\n')
    }
    signal?.addEventListener('abort', abort, { once: true })
    arm()
    try {
      client.shell({ term: 'vt100', cols: 256, rows: 160 }, (error, stream) => {
        if (done) { try { stream?.close() } catch {}; return }
        if (error) return finish(null)
        channel = stream
        stream.setEncoding?.('utf8')
        stream.once('error', abort)
        stream.once('close', abort)
        stream.on('data', receive)
      })
    } catch { finish(null) }
  })
}

// Some switches support SSH exec only. Pin all commands to this connection.
// Never accept truncated output or the first page as a complete neighbor table.
async function readExec(client, ssh, commands, signal, progress) {
  const session = { getClient: () => client }
  const replies = []
  let interrupted = false
  for (const { command, title, timeout = 15_000 } of commands) {
    signal?.throwIfAborted()
    if (interrupted && replies.length >= 3) break
    progress?.('collect', title, replies.length, commands.length)
    let result
    try { result = await ssh.exec('', command, timeout, { guard: true, session, signal }) } catch {}
    if (result?.success && result.stdout?.length < maxOutput && !more.test(result.stdout)) {
      replies.push(clean(result.stdout))
    } else if (!replies.length) {
      replies.timedOut = result?.timed_out
      break
    } else {
      if (result?.timed_out || more.test(result?.stdout)) interrupted = true
      replies.push(null)
    }
  }
  return replies
}

async function readSwitch({ profiles, ssh, profile, signal, progress }, commands) {
  if (!profile || typeof profile.id !== 'string' || !profile.id || typeof profile.ip !== 'string' || !profile.ip ||
      Object.keys(profile).some(k => !['id', 'ip'].includes(k))) {
    throw failure('请选择已保存的交换机 SSH 连接。', 400)
  }
  signal?.throwIfAborted()
  let record
  try { record = await profiles.get(profile.id) } catch {
    throw failure('读取交换机连接失败，请检查 SSH 配置。', 502)
  }
  if (record?.id !== profile.id || record.switch?.ip !== profile.ip) {
    throw failure('交换机连接已变更，请重新选择。', 409)
  }
  let session, replies
  try {
    signal?.throwIfAborted()
    progress?.('collect', '建立交换机 SSH 会话')
    session = ssh.createSession(endpointHost(record.switch), signal)
    const client = await session.getClient()
    signal?.throwIfAborted()
    replies = await readShell(client, commands, signal, progress) ?? await readExec(client, ssh, commands, signal, progress)
  } catch {
    signal?.throwIfAborted()
    throw failure('无法建立交换机 SSH 连接，请检查交换机地址和登录配置。', 502)
  } finally {
    session?.close()
  }
  signal?.throwIfAborted()
  if (!replies.length && replies.timedOut) throw failure('交换机响应超时，请检查登录提示和命令权限。', 504)
  return replies
}

export async function lookupSwitchMac({ mac, ...options }) {
  mac = physicalMac(mac)
  if (!mac) throw failure('请输入完整的单播 MAC 地址。', 400)
  const vrp = mac.replaceAll(':', '').match(/.{4}/g).join('-')
  const [reply] = await readSwitch({ ...options, progress: undefined }, [{ command: 'display mac-address ' + vrp, title: '查询 MAC 地址' }])
  const entries = switchMacEntries(reply, mac)
  if (!entries) throw failure('未获得完整的 MAC 查询结果，请核对交换机命令权限和回显。', 502)
  return { mac, entries, collectedAt: new Date().toISOString() }
}

export async function collectSwitch({ validateTables, ...options }) {
  const { progress } = options
  const replies = await readSwitch(options, validateTables ? base : extended)
  const ports = switchInterfaces(replies[0] || '')
  if (!ports.length) throw failure('未获取完整的交换机物理端口数据，请核对交换机类型和读取权限。', 502)
  const trunks = new Map()
  const warnings = attachSwitchEvidence(ports, replies[1], replies[2], trunks)
  validateTables?.({ ports, lldp: replies[1], fdb: replies[2] })
  const local = attachSwitchLocal(ports, replies[3])
  if (!validateTables && replies.length >= base.length) {
    warnings.push(...attachSwitchDetails(ports, trunks, replies[4], replies[5], replies[6]))
  }
  progress?.('collect', '识别 ' + ports.length + ' 个物理口，' + ports.filter(p => p.neighbors?.length).length + ' 个口有邻居记录')
  return { collectedAt: new Date().toISOString(), ports, warnings, ...(local && { local }) }
}
