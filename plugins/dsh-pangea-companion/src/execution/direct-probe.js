import { setTimeout as wait } from 'node:timers/promises'
import { endpointAlias } from './environment.js'
import { withHostSession } from './host-collect.js'
import { selectedArrays } from './dorado-collect.js'
import { parseController, parsePorts } from './dorado-output.js'
import { arrayNicsCommand, mapArrayNics } from './array-nics.js'
import { counterCommand, counterDelta, parseCounters } from './port-counters.js'
import { captureLinks } from './tcpdump-probe.js'
import { findDirectPeers } from '../switch-peers.js'

function failure(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}

const rounds = [7, 13]
const nicName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/

// Local experimental EtherType, fixed-size test frame. Protocol 0 on the
// packet socket disables reception. No listener, file, IP or bond change.
export function sendCommand(nic, count, tag) {
  const tagged = tag !== undefined
  if (tagged && (typeof tag !== 'string' || !/^[a-f0-9]{32}$/.test(tag) || count !== 3)) {
    throw failure('标记帧参数无效。', 400)
  }
  const { name, bond = '', bdf = '' } = nic || {}
  if (![name, bond, bdf].every(v => typeof v === 'string') || (!tagged && !rounds.includes(count)) || !nicName.test(name) || (bond && !nicName.test(bond)) ||
      (bdf && !/^[a-f\d]{4}:[a-f\d]{2}:[a-f\d]{2}\.[0-7]$/i.test(bdf))) {
    throw failure('请选择采集到的物理口。', 400)
  }
  return `command -v python3 >/dev/null 2>&1 || exit 127
python3 - '${name}' '${bond}' '${bdf}' ${count} <<'PANGEA_FRAME'
import os, socket, subprocess, sys
from pathlib import Path
name, master, address, count = sys.argv[1:]
root = Path('/sys/class/net')
port = root / name
device = port / 'device'
# An administratively down link can return EINVAL instead of carrier=0.
try:
    carrier = (port / 'carrier').read_text().strip()
except OSError:
    sys.exit(42)
if not device.exists() or (device / 'physfn').exists() or carrier != '1':
    sys.exit(42)
if address and device.resolve().name.lower() != address.lower():
    sys.exit(42)
actual = (port / 'master').resolve().name if (port / 'master').is_symlink() else ''
if actual != master:
    sys.exit(42)
if actual and (root / actual / 'bonding' / 'mode').read_text().split()[-1] != '4':
    sys.exit(43)
# Never send through the current SSH path, including a VLAN over a bond.
client = os.environ.get('SSH_CONNECTION', '').split()
if not client:
    sys.exit(44)
try:
    route = subprocess.check_output(['ip', '-o', 'route', 'get', client[0]]).decode().split()
except (OSError, subprocess.CalledProcessError):
    sys.exit(44)
if 'dev' not in route:
    sys.exit(44)
pending, seen = [route[route.index('dev') + 1]], set()
while pending:
    current = pending.pop()
    if current == name:
        sys.exit(44)
    if current not in seen:
        seen.add(current)
        pending.extend(p.name[6:] for p in (root / current).glob('lower_*'))
src = bytes.fromhex((port / 'address').read_text().strip().replace(':', ''))
if len(src) != 6 or not any(src) or src[0] & 1:
    sys.exit(42)
frame = (bytes([255])*6 + src + bytes([136,181]) + ${tagged ? "bytes.fromhex('" + tag + "')" : "b'PANGEA-LINK'"}).ljust(60, bytes(1))
try:
    with socket.socket(socket.AF_PACKET, socket.SOCK_RAW, 0) as sock:
        sock.bind((name, 0))
        for i in range(int(count)):
            if sock.send(frame) != len(frame):
                sys.exit(45)
except PermissionError:
    sys.exit(46)
print('PANGEA_SENT', count)
PANGEA_FRAME`
}

const faults = {
  42: '物理网口不可用或聚合关系已变更，请重新采集',
  43: '仅支持独立物理口和 Bond4 成员口',
  44: '该口承载 SSH 管理连接或无法区分管理路径，已跳过',
  46: '主机账号缺少二层发包权限（CAP_NET_RAW）',
  127: '主机缺少 Python 3，无法发送测试帧',
}

// SSH commands always use the same client for a round, including the local
// controller check. A floating IP must not reconnect us to another controller.
async function openSession(ctx, alias, host, label) {
  const { signal, ssh, sessions } = ctx
  signal.throwIfAborted()
  const session = ssh.createSession(host, signal)
  sessions.push(session)
  const client = await session.getClient()
  const pinned = { getClient: () => client }
  const exec = async (cmd, sending = false, active = signal) => {
    active.throwIfAborted()
    const res = await ssh.exec(alias, cmd, 10000, { signal: active, guard: true, session: pinned })
    active.throwIfAborted()
    if (res?.timed_out) throw failure(label + ' 读取或发包超时，已停止。', 504)
    if (!res?.success) {
      if (sending) {
        const error = failure(faults[res?.exit_code] || '发送失败，请检查物理网口和主机账号权限。')
        error.skipPort = [42, 43, 44].includes(res?.exit_code)
        throw error
      }
      if (res?.exit_code === 127) throw failure(label + ' 未找到 ethtool。')
      throw failure(label + ' 读取失败，请检查连接和命令权限。')
    }
    return res.stdout || ''
  }
  return { client, exec }
}

async function receivers(ctx, arrays, owner) {
  const groups = []
  for (const [i, d] of arrays.entries()) {
    const scan = d.discovery
    if (!scan?.collectedAt || scan.failedAt) continue
    const ready = d.ports.filter(p => p.observed?.collectedAt === scan.collectedAt &&
      p.link === 'up' && p.observed.nic && p.observed.linkStatus === 'LINK_UP')
    const profiles = scan.profiles.filter(p => p.controller && ready.some(t => t.observed.slotPort[0] === p.controller))
    if (!profiles.length) continue
    const saved = await selectedArrays(profiles.map(({ id, ip }) => ({ id, ip })), ctx.environments)
    for (const env of saved) {
      const ctrl = profiles.find(p => p.id === env.id).controller
      const label = d.name + ' ' + ctrl + ' 控'
      const ports = ready.filter(p => p.observed.slotPort[0] === ctrl)
      ctx.locks.push(...ctx.liveVerification.acquireLocks(env, owner, '直连接线探测'))
      const alias = endpointAlias(env.id, 'array')
      const host = await ctx.ssh.resolve(alias)
      if (host?.host !== env.array.ip || host.port !== env.array.port || host.user !== env.array.username) {
        throw failure(label + ' 连接已变更，请重新采集。', 409)
      }
      const { client, exec } = await openSession(ctx, alias, host, label)
      const changed = () => failure(label + ' 端口映射已变化，请先重新采集。', 409)
      ctx.progress?.('prepare', '阵列 ' + (i + 1) + ' · 复核控制器归属、端口和网卡映射')
      const slotInfo = await exec('head -n 16 /proc/osp/bsp')
      const current = await exec('anytest sysshowport')
      let inventory
      try {
        if (parseController(slotInfo) !== ctrl) throw changed()
        inventory = parsePorts(current)
      } catch { throw changed() }
      const nics = mapArrayNics(ctrl, inventory, await exec(arrayNicsCommand))
      const targets = ports.map(({ id, observed }) => {
        const p = inventory.find(item => item.slotPort === observed.slotPort)
        if (!p || p.link !== 'up' || p.portId !== observed.portId || nics.get(p.slotPort) !== observed.nic) throw changed()
        return { b: { deviceId: d.id, portId: id }, nic: observed.nic }
      })
      const controller = (arrays.length > 1 ? '阵列 ' + (i + 1) + ' · ' : '') + ctrl + ' 控'
      ctx.progress?.('prepare', controller + ' · 已核对 ' + targets.length + ' 个在线物理口')
      groups.push({ client, exec, label, controller, targets, cmd: counterCommand(targets.map(p => p.nic)) })
    }
  }
  if (!groups.length) throw failure('没有已映射且在线的阵列物理口，请重新采集阵列并核对网卡名。', 409)
  return groups
}

async function counters(host, nic, groups) {
  const readings = await Promise.all([host(counterCommand([nic])), ...groups.map(g => g.exec(g.cmd))])
  const tx = parseCounters(readings[0]).get(nic)
  const rx = groups.flatMap(({ targets }, i) => {
    const stats = parseCounters(readings[i + 1])
    return targets.map(t => ({ ...t, reading: stats.get(t.nic) }))
  })
  return { tx, rx }
}

// One physical TX and the same single physical RX must each report the
// complete burst twice. Re-read slow statistics without repeating the send.
export async function measurePort({ read, send, signal, pause = wait }) {
  signal.throwIfAborted()
  let before = await read()
  if (!before.tx?.tx) return { reason: '主机物理口没有可用的发送计数' }
  if (!before.rx.length || before.rx.some(p => !p.reading?.rx)) return { reason: '阵列物理口缺少接收计数，未发包' }
  let winner
  for (const count of rounds) {
    signal.throwIfAborted()
    await send(count)
    const expected = BigInt(count)
    let after, sent, received
    for (const ms of [80, 250, 800]) {
      await pause(ms, undefined, { signal })
      after = await read()
      sent = counterDelta(before.tx, after.tx, 'tx')
      received = before.rx.map((p, i) => counterDelta(p.reading, after.rx[i]?.reading, 'rx'))
      if (sent === null || received.includes(null)) return { reason: '计数字段发生变化、缺失或被重置' }
      if (sent >= expected && received.some(n => n >= expected)) break
    }
    if (sent !== expected) return { reason: '主机实发计数与 ' + count + ' 帧不符' }
    if (received.filter(n => n >= expected).length > 1) return { reason: '多个阵列口计数同时增长，请核对直连关系' }
    const hits = received.flatMap((n, i) => n === expected ? [i] : [])
    if (!hits.length) return { reason: '没有阵列口匹配 ' + count + ' 帧增量' }
    if (winner !== undefined && winner !== hits[0]) return { reason: '两轮计数指向不同的阵列口' }
    winner = hits[0]
    before = after
  }
  return { b: before.rx[winner].b, rounds: [...rounds] }
}

export async function probeDirect({ input, liveVerification, environments, ssh, signal = new AbortController().signal, progress }) {
  const { revision, deviceIds, hostId, portIds, method = 'counter' } = input
  if (method !== 'tcpdump' && method !== 'counter') throw failure('请选择有效的直连探测方式。', 400)
  const ids = list => Array.isArray(list) && list.length && list.length === new Set(list).size && list.every(v => typeof v === 'string')
  if (!ids(deviceIds) || !ids(portIds)) throw failure('请选择直连物理口。', 400)
  const snapshot = await liveVerification.topology.read()
  if (snapshot.revision !== revision) throw failure('设备库已变化，请重新读取组网。', 409)
  const devices = snapshot.devices.filter(d => deviceIds.includes(d.id))
  const server = devices.find(d => d.kind === 'host' && d.id === hostId)
  const arrays = devices.filter(d => d.kind === 'array')
  if (!server || !arrays.length || devices.length !== deviceIds.length || devices.some(d => d.kind === 'switch')) {
    throw failure('逐口探测仅适用于主机与阵列直连。', 400)
  }
  const eligible = findDirectPeers(devices).filter(r => r.a.deviceId === hostId && r.canProbe)
  if (portIds.some(id => !eligible.some(r => r.a.portId === id))) throw failure('请选择未识别且在线的主机物理口。', 409)
  const ctx = { liveVerification, environments, ssh, signal, progress, sessions: [], locks: [] }
  return withHostSession({ ...ctx, profile: server.hostDiscovery.profile }, '直连接线探测', async (alias, host, owner) => {
    try {
      const groups = await receivers(ctx, arrays, owner)
      const { exec } = await openSession(ctx, alias, host, server.name)
      const sources = portIds.map(portId => ({
        a: { deviceId: hostId, portId },
        nic: server.ports.find(p => p.id === portId).hostObserved,
      }))
      async function transmit(nic, count, tag, active) {
        const reply = await exec(sendCommand(nic, count, tag), true, active)
        if (reply.trim() !== 'PANGEA_SENT ' + count) throw failure('主机未确认本轮发包，已停止。')
      }
      if (method === 'tcpdump') {
        return await captureLinks({ groups, sources, signal, progress,
          send: (nic, tag, active) => transmit(nic, 3, tag, active) })
      }
      const measurements = []
      for (const { a, nic } of sources) {
        signal.throwIfAborted()
        const port = '主机口 ' + (measurements.length + 1)
        progress?.('match', port + ' · 读取双端物理计数', measurements.length, sources.length)
        const read = () => counters(exec, nic.name, groups)
        const send = async count => {
          await transmit(nic, count)
          progress?.('match', port + ' · 已发送 ' + count + ' 帧，核对计数增量', measurements.length, sources.length)
        }
        try {
          const result = await measurePort({ read, send, signal })
          measurements.push({ a, ...result })
        } catch (e) {
          if (!e.skipPort) throw e
          measurements.push({ a, reason: e.message })
        }
        progress?.('match', port + (measurements.at(-1).b ? ' · 两轮计数一致' : ' · 未确认唯一对端'), measurements.length, sources.length)
      }
      return { measurements }
    } finally {
      for (const s of ctx.sessions) s.close()
      liveVerification.releaseLocks(ctx.locks, owner)
    }
  })
}
