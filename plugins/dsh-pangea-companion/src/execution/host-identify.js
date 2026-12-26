import { withHostSession } from './host-collect.js'

function error(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}

// Keep only handles to our own PTY jobs. They outlive the browser view and
// are closed by the desktop SSH runtime on shutdown. Never persist a PID.
const sessions = new WeakMap()
function registry(ssh) {
  if (!sessions.has(ssh)) sessions.set(ssh, new Map())
  return sessions.get(ssh)
}

function explain(result) {
  const detail = [result.stdout, result.stderr].join(' ')
  if (result.exit_code === 127) return '主机未找到 ethtool，无法闪灯。'
  if (result.exit_code === 42 || /No such device/i.test(detail)) return '网口已变化或不是物理口，请重新采集主机信息。'
  if (/not supported|unsupported/i.test(detail)) return '当前网卡驱动不支持闪灯定位。'
  if (/not permitted|permission denied/i.test(detail)) return '当前 SSH 账号没有网卡闪灯权限。'
  if (/busy/i.test(detail)) return '网卡正忙，请先停止已有的定位。'
  return '闪灯命令已中断，请检查主机连接和网卡驱动。'
}

export async function hostLights(ssh) {
  const lights = [], ended = []
  if (ssh) for (const [id, item] of registry(ssh)) {
    const state = await ssh.read(id)
    if (state.running) lights.push(item)
    else {
      const completed = item.seconds > 0 && state.exit_code === 0
      ended.push({ ...item, message: state.stopped ? '已停止闪灯' : completed ? '定时闪灯结束' : explain(state) })
      registry(ssh).delete(id)
      ssh.forget?.(id)
    }
  }
  return { lights, ended }
}

export async function stopHostLight(ssh, id) {
  const item = registry(ssh).get(id)
  if (item) await ssh.stop(id)
  return hostLights(ssh)
}

// The port is checked again on the SSH host. No duration argument from the
// browser is interpolated until it has matched a fixed numeric option.
export async function identifyHostPort({ nic, bdf = '', seconds = 0, ...session }) {
  if (![0, 15, 300, 900].includes(seconds)) throw error('请选择支持的定位时长。', 400)
  if (typeof nic !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/.test(nic) ||
      typeof bdf !== 'string' || (bdf && !/^[\da-f]{4}:[\da-f]{2}:[\da-f]{2}\.[0-7]$/i.test(bdf))) {
    throw error('请选择采集到的主机物理网口。', 400)
  }
  return withHostSession(session, '主机网口闪灯定位', async (alias, host) => {
    const { ssh, profile } = session
    const current = (await hostLights(ssh)).lights.find(item => item.ip === profile.ip)
    if (current) {
      if (current.nic === nic) return hostLights(ssh)
      throw error('该主机正在定位 ' + current.nic + '，请先停止闪灯。', 409)
    }
    const command = [
      'LC_ALL=C; export LC_ALL',
      'command -v ethtool >/dev/null 2>&1 || exit 127',
      "dev='/sys/class/net/" + nic + "/device'",
      '[ -d "$dev" ] && [ ! -e "$dev/physfn" ] || exit 42',
      ...(bdf ? ['case "$(readlink -f "$dev")" in */' + bdf.toLowerCase() + ') ;; *) exit 42 ;; esac'] : []),
      "exec ethtool -p '" + nic + "' " + seconds,
    ].join('\n')
    const job = await ssh.start(alias, command, { host, ownerId: Symbol('identify'), guard: true, terminalInterrupt: true })
    const id = job.job_id
    const item = { id, ip: profile.ip, nic, seconds, startedAt: job.started_at }
    registry(ssh).set(id, item)
    // Unsupported drivers normally fail immediately and PTYs merge stderr.
    const status = await ssh.read(id, 400)
    if (!status.running || session.signal?.aborted) {
      await stopHostLight(ssh, id)
      session.signal?.throwIfAborted()
      throw error(explain(status))
    }
    return hostLights(ssh)
  })
}
