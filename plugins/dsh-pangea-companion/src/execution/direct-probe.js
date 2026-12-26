import { setTimeout as wait } from 'node:timers/promises'
import { endpointAlias } from './environment.js'
import { withHostSession } from './host-collect.js'
import { selectedArrays } from './dorado-collect.js'
import { parseController, parsePorts } from './dorado-output.js'
import { arrayNicsCommand, arrayNicInventory } from './array-nics.js'
import { counterCommand, counterDelta, parseCounters } from './port-counters.js'
import { captureLinks } from './tcpdump-probe.js'
import { physicalMac } from '../switch-discovery.js'
import { socketKey } from '../manual-wiring.js'
import { findTopologyPeers } from '../switch-peers.js'
import { sendCommand } from './link-frame.js'
import { readSwitchEvidence, evaluateSwitchEvidence } from './mixed-switch.js'
export { sendCommand }

function failure(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}

const rounds = [7, 13]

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
      const { nics, masters, physical } = arrayNicInventory(ctrl, inventory, await exec(arrayNicsCommand))
      const targets = ports.map(({ id, observed }) => {
        const p = inventory.find(item => item.slotPort === observed.slotPort)
        if (!p || p.link !== 'up' || p.portId !== observed.portId || nics.get(p.slotPort) !== observed.nic) throw changed()
        if (ctx.mixed) {
          const master = masters.get(observed.nic)
          const current = physicalMac(physical.get(observed.nic))
          const listed = physicalMac(p.mac)
          if ((master || '') !== (observed.bond || '') || (!master && current && listed && current !== listed)) throw changed()
          const mac = listed || current
          if (mac && !master) {
            if (observed.mac && physicalMac(observed.mac) !== mac) throw changed()
            // This is a private copy. Index live NIC addresses for both
            // table reads even on firmware without a MAC in sysshowport.
            observed.mac = mac
          }
        }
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

// Never publish a broadcast hit. The physical endpoint must survive
// independent source/receiver checks and both switch table snapshots.
export function reconcileMixed(devices, before, after, measurements, progress, sources) {
  const byId = new Map(devices.map(d => [d.id, d]))
  const counts = new Map()
  for (const { b } of measurements) if (b) counts.set(socketKey(b), (counts.get(socketKey(b)) || 0) + 1)
  return measurements.map((row, i) => {
    const source = byId.get(row.a.deviceId)
    const from = source.ports.find(p => p.id === row.a.portId)
    // captureLinks returns one row per source, excluding preflight skips.
    const sourceIndex = sources?.[i]?.sourceIndex ?? i + 1
    const label = '主机口 ' + sourceIndex
    const target = byId.get(row.b?.deviceId)
    const to = target?.ports.find(p => p.id === row.b.portId)
    const verdict = row.b && counts.get(socketKey(row.b)) > 1
      ? { reason: '多个主机口命中同一阵列口，不能确认直连。' }
      : evaluateSwitchEvidence(before, after, source, from, target, to)
    const full = row.method === 'tcpdump' && !row.reason && row.hits === 3 && row.nearHits === 3 &&
      target?.kind === 'array' && to?.observed?.nic && !to.observed.bond && to.link === 'up'
    const cleared = full && verdict.clear === true && !verdict.reason && !verdict.observedSwitch
    // A transparent relay can pass both markers without learning either
    // MAC. Even a clean snapshot only supports a candidate, never proof.
    if (cleared) {
      progress?.('verify', label + ' · 双标记吻合，列为直连候选', i + 1, measurements.length, undefined, sourceIndex)
      return { ...row, switchChecked: true, directCandidate: true }
    }
    const reason = [!row.b && row.reason && verdict.missingTarget ? '' : verdict.reason, row.reason]
      .filter(Boolean).join(' ') || '未通过双标记和交换机核对'
    progress?.('verify', label + ' · ' + reason, i + 1, measurements.length, undefined, sourceIndex)
    return { a: row.a, method: 'tcpdump', reason, ...(verdict.observedSwitch && { observedSwitch: verdict.observedSwitch }) }
  })
}

export async function probeDirect({ input, liveVerification, environments, profiles, ssh, signal = new AbortController().signal, progress }) {
  const { revision, deviceIds, hostId, portIds, method = 'counter' } = input
  if (method !== 'tcpdump' && method !== 'counter') throw failure('请选择有效的直连探测方式。', 400)
  const ids = list => Array.isArray(list) && list.length && list.length === new Set(list).size && list.every(v => typeof v === 'string')
  if (!ids(deviceIds) || !ids(portIds)) throw failure('请选择直连物理口。', 400)
  const snapshot = await liveVerification.topology.read()
  if (snapshot.revision !== revision) throw failure('设备库已变化，请重新读取组网。', 409)
  const devices = structuredClone(snapshot.devices.filter(d => deviceIds.includes(d.id)))
  const server = devices.find(d => d.kind === 'host' && d.id === hostId)
  const arrays = devices.filter(d => d.kind === 'array')
  const mixed = devices.some(d => d.kind === 'switch')
  if (!server || !arrays.length || devices.length !== deviceIds.length ||
      (mixed ? input.mixed !== true || method !== 'tcpdump' : input.mixed !== undefined)) {
    throw failure('请选择主机与阵列，含交换机时必须使用混合组网双标记探测。', 400)
  }
  const eligible = findTopologyPeers(devices).filter(r => r.a.deviceId === hostId && r.canProbe)
  if (portIds.some(id => !eligible.some(r => r.a.portId === id))) throw failure('请选择未识别且在线的主机物理口。', 409)
  const ctx = { liveVerification, environments, profiles, devices, mixed, ssh, signal, progress, sessions: [], locks: [] }
  return withHostSession({ ...ctx, profile: server.hostDiscovery.profile }, '直连接线探测', async (alias, host, owner) => {
    try {
      const groups = await receivers(ctx, arrays, owner)
      if (mixed) progress?.('baseline', '发包前核对交换机邻居和动态 MAC 表', 0, 1)
      const before = mixed && await readSwitchEvidence(ctx, 'before')
      if (mixed) progress?.('baseline', '发包前交换机记录已核对', 1, 1)
      const skipped = new Map()
      const sources = []
      for (const [i, portId] of portIds.entries()) {
        const sourceIndex = i + 1
        const port = server.ports.find(p => p.id === portId)
        const a = { deviceId: hostId, portId }
        const decision = mixed && evaluateSwitchEvidence(before, before, server, port)
        if (mixed && !decision.clear) {
          skipped.set(portId, { a, method: 'tcpdump', reason: decision.reason || '发包前交换机证据不足',
            ...(decision.observedSwitch && { observedSwitch: decision.observedSwitch }) })
          progress?.('prepare', '主机口 ' + sourceIndex + ' · 跳过发包 · ' + decision.reason,
            undefined, undefined, undefined, sourceIndex)
        } else sources.push({ a, nic: port.hostObserved, sourceIndex })
      }
      if (!sources.length) {
        progress?.('cleanup', '全部端口已跳过，未上传工具', undefined, undefined, 'not-started')
        return { cleanup: 'not-started', measurements: [...skipped.values()] }
      }
      const { exec } = await openSession(ctx, alias, host, server.name)
      async function transmit(nic, count, tag, active, nearTag) {
        const reply = await exec(sendCommand(nic, count, tag, nearTag), true, active)
        if (reply.trim() !== 'PANGEA_SENT ' + count) throw failure('主机未确认本轮发包，已停止。')
      }
      if (method === 'tcpdump') {
        const result = await captureLinks({ groups, sources, signal, progress, mixed,
          send: (nic, tag, active, nearTag) => transmit(nic, 3, tag, active, nearTag) })
        if (!mixed) return result
        try {
          const after = await readSwitchEvidence(ctx, 'after')
          signal.throwIfAborted()
          if ((await liveVerification.topology.read()).revision !== revision) {
            throw failure('组网在探测期间已变化，请重新读取。', 409)
          }
          const rows = reconcileMixed(devices, before, after, result.measurements, progress, sources)
          const measured = new Map(rows.map(r => [r.a.portId, r]))
          return { cleanup: result.cleanup, measurements: portIds.map(id => skipped.get(id) || measured.get(id)) }
        } catch (e) {
          const why = e.statusCode ? e.message : '交换机复查未完成。'
          throw Object.assign(failure(why + ' 临时工具已清理，未采用本轮结果。', e.statusCode || 502),
            { probeCleanup: '临时工具已清理' })
        }
      }
      const measurements = []
      for (const { a, nic, sourceIndex } of sources) {
        signal.throwIfAborted()
        const report = message => progress?.('match', '主机口 ' + sourceIndex + ' · ' + message,
          measurements.length, sources.length, undefined, sourceIndex)
        report('读取双端物理计数')
        const read = () => counters(exec, nic.name, groups)
        const send = async count => {
          await transmit(nic, count)
          report('已发送 ' + count + ' 帧，核对计数增量')
        }
        try {
          const result = await measurePort({ read, send, signal })
          measurements.push({ a, ...result })
        } catch (e) {
          if (!e.skipPort) throw e
          measurements.push({ a, reason: e.message })
        }
        report(measurements.at(-1).b ? '两轮计数一致' : '未确认唯一对端')
      }
      return { measurements }
    } finally {
      for (const s of ctx.sessions) s.close()
      liveVerification.releaseLocks(ctx.locks, owner)
    }
  })
}
