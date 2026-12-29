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
import { findTopologyPeers, incompleteProbe, probeEligible } from '../switch-peers.js'
import { sendCommand } from './link-frame.js'
import { livePortAccess, managementCommand, probePolicy } from './direct-probe-policy.js'
import { observedState, pendingArrayPorts } from '../dorado-discovery.js'
import { readSwitchEvidence, evaluateSwitchEvidence } from './mixed-switch.js'
export { sendCommand, probePolicy }

function failure(message, statusCode = 502) {
  return Object.assign(new Error(message), { statusCode })
}

const rounds = [7, 13]

const faults = {
  42: '物理网口不可用或聚合关系已变更，请重新采集',
  43: '聚合成员请通过双向 LACP 核对物理口',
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
      if (cmd === managementCommand) throw failure(label + ' 无法复核 SSH 管理路径，已停止。', 409)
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

// Count all online physical receivers, even those we cannot listen on. An
// unknown or stale port is not counted as up, but prevents a conclusive match.
function receiverScope(arrays) {
  let expected = 0, unknown = false
  function count(row) {
    const state = observedState(row.linkStatus)
    if (state === 'up') expected++
    if (state === 'unknown') unknown = true
  }
  for (const d of arrays) {
    const scan = d.discovery
    if (!scan?.collectedAt || scan.failedAt || scan.portCoverageIncomplete || !d.ports.length ||
        scan.profiles?.some(p => !p.controller) || d.connectionIds?.some(id => !scan.profiles?.some(p => p.id === id && p.controller))) {
      unknown = true
    }
    for (const port of d.ports) {
      if (scan?.failedAt || !scan?.collectedAt || port.observed?.collectedAt !== scan.collectedAt) unknown = true
      else count(port.observed)
    }
    for (const p of pendingArrayPorts(d)) count(p)
  }
  return { expected, unknown }
}

async function receivers(ctx, arrays, owner) {
  const groups = []
  for (const [i, d] of arrays.entries()) {
    const scan = d.discovery
    if (!scan?.collectedAt || scan.failedAt) continue
    const ready = d.ports.filter(p => ctx.policy[d.id + '/' + p.id]?.allowed)
    const profiles = (scan.profiles || []).filter(p => p.controller && ready.some(t => t.observed.slotPort[0] === p.controller))
    if (!profiles.length) continue
    const saved = await selectedArrays(profiles.map(({ id, ip }) => ({ id, ip })), ctx.environments)
    for (const env of saved) {
      const ctrl = profiles.find(p => p.id === env.id).controller
      const label = '阵列 ' + (i + 1) + ' · ' + ctrl + ' 控'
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
        if (inventory.incomplete) ctx.scope.unknown = true
      } catch { throw changed() }
      const { nics, masters, vrfs, physical } = arrayNicInventory(ctrl, inventory, await exec(arrayNicsCommand))
      const mgmt_ips = [...(env.array.protected?.mgmt_ips || []), ...scan.profiles.map(p => p.ip)]
      const access = livePortAccess(await exec(managementCommand),
        { ...env.array, protected: { ...env.array.protected, mgmt_ips } }, { array: true })
      const targets = []
      const controller = (arrays.length > 1 ? '阵列 ' + (i + 1) + ' · ' : '') + ctrl + ' 控'
      const details = { arrayIndex: i + 1, controller: ctrl }
      for (const port of ports) {
        const { id, observed } = port
        const p = inventory.find(item => item.slotPort === observed.slotPort)
        if (!p || p.link !== 'up' || p.portId !== observed.portId || nics.get(p.slotPort) !== observed.nic ||
            !physical.has(observed.nic) || masters.has(observed.nic) || vrfs.get(observed.nic) !== observed.vrf) throw changed()
        const current = physicalMac(physical.get(observed.nic))
        const listed = physicalMac(p.mac)
        if (current && listed && current !== listed) throw changed()
        const mac = listed || current
        if (observed.mac && physicalMac(observed.mac) !== mac) throw changed()
        if (mac) observed.mac = mac
        const portIndex = d.ports.indexOf(port) + 1
        const check = access(observed)
        if (!check.allowed) {
          ctx.progress?.('prepare', controller + ' · 端口 ' + portIndex + ' · ' + check.reason,
            undefined, undefined, undefined, undefined, { ...details, portIndex, code: 'skipped' })
          continue
        }
        targets.push({ b: { deviceId: d.id, portId: id }, nic: observed.nic, portIndex })
      }
      // An omitted or unreadable socket may have come up since collection.
      // Compare only the owner's rows, including unplaced matrix sockets.
      const before = new Map()
      for (const { observed } of d.ports) {
        if (observed?.collectedAt === scan.collectedAt && observed.slotPort[0] === ctrl) {
          before.set(observed.slotPort, observedState(observed.linkStatus))
        }
      }
      for (const p of pendingArrayPorts(d)) if (p.slotPort[0] === ctrl) before.set(p.slotPort, observedState(p.linkStatus))
      for (const p of inventory) {
        if (p.controller !== ctrl) continue
        const state = observedState(p.linkStatus)
        if (state === 'unknown' || (state === 'up' && before.get(p.slotPort) !== 'up')) ctx.scope.unknown = true
        before.delete(p.slotPort)
      }
      if (before.size) ctx.scope.unknown = true
      ctx.progress?.('prepare', controller + ' · 已核对 ' + targets.length + ' 个在线物理口')
      if (targets.length) groups.push({ client, exec, label, controller, details, targets, cmd: counterCommand(targets.map(p => p.nic)) })
    }
  }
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
export function reconcileMixed(devices, before, after, measurements, progress, sources, { coverage, cleanup } = {}) {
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
      ? { conflict: true, reason: '多个主机口命中同一阵列口，不能确认直连。' }
      : evaluateSwitchEvidence(before, after, source, from, target, to)
    const full = row.method === 'tcpdump' && !row.reason && !row.conflict && row.hits === 3 && row.nearHits === 3 &&
      target?.kind === 'array' && to?.observed?.nic && !to.observed.bond && to.link === 'up'
    const cleared = full && verdict.clear === true && !verdict.reason && !verdict.observedSwitch
    if (cleared) {
      // The switch check validates the current source MAC and, if present,
      // the receiver MAC in both snapshots. A manual peerMac is only a veto.
      // A transparent relay may still be invisible, so label this an inference.
      const inferred = !!physicalMac(to.observed.mac) && cleanup === 'verified' &&
        coverage?.complete === true && !incompleteProbe(row, coverage)
      const status = inferred ? '已识别（推定直连）' : '直连候选'
      progress?.('verify', label + ' · 双标记吻合，' + status, i + 1, measurements.length, undefined, sourceIndex)
      return { a: row.a, b: row.b, method: row.method, hits: row.hits, nearHits: row.nearHits,
        switchChecked: true, directCandidate: true, ...(inferred && { directInferred: true }) }
    }
    const reason = [!row.b && row.reason && verdict.missingTarget ? '' : verdict.reason, row.reason]
      .filter(Boolean).join(' ') || '未通过双标记和交换机核对'
    progress?.('verify', label + ' · ' + reason, i + 1, measurements.length, undefined, sourceIndex)
    return { a: row.a, method: 'tcpdump', reason, ...((row.conflict || verdict.conflict)
      ? { conflict: true } : verdict.observedSwitch && { observedSwitch: verdict.observedSwitch }) }
  })
}

export async function probeDirect({ input, liveVerification, environments, profiles, ssh, signal = new AbortController().signal, progress }) {
  const { revision, deviceIds, hostId, portIds, method = 'counter', automatic, policyRevisions } = input
  if (automatic !== undefined && (automatic !== true || method !== 'tcpdump')) {
    throw failure('自动探测仅允许标记帧，计数须手动选择。', 400)
  }
  if (method !== 'tcpdump' && method !== 'counter') throw failure('请选择有效的直连探测方式。', 400)
  const ids = list => Array.isArray(list) && list.length && list.length === new Set(list).size && list.every(v => typeof v === 'string')
  if (!ids(deviceIds) || !ids(portIds)) throw failure('请选择直连物理口。', 400)
  const snapshot = await liveVerification.topology.read()
  if (snapshot.revision !== revision) throw failure('设备库已变化，请重新读取组网。', 409)
  const devices = structuredClone(deviceIds.map(id => snapshot.devices.find(d => d.id === id)).filter(Boolean))
  const server = devices.find(d => d.kind === 'host' && d.id === hostId)
  const arrays = devices.filter(d => d.kind === 'array')
  const mixed = devices.some(d => d.kind === 'switch')
  if (!server || !arrays.length || devices.length !== deviceIds.length ||
      (mixed ? input.mixed !== true || method !== 'tcpdump' : input.mixed !== undefined)) {
    throw failure('请选择主机与阵列，含交换机时必须使用混合组网双标记探测。', 400)
  }
  if (devices.some(d => d.kind === 'switch' && d.connectionIds && !d.connectionIds.includes(d.switchDiscovery?.profile?.id))) {
    throw failure('交换机采集来源与绑定不一致，请重新采集。', 409)
  }
  const requested = portIds.map(id => hostId + '/' + id)
  if ((automatic || policyRevisions !== undefined) && (!policyRevisions || typeof policyRevisions !== 'object' ||
      Array.isArray(policyRevisions) || Object.keys(policyRevisions).length !== requested.length ||
      !requested.every(key => typeof policyRevisions[key] === 'string'))) {
    throw failure('请明确选择本次允许探测的主机端口，并重新核对探测范围。', 400)
  }
  const records = await environments.list()
  const policy = probePolicy({ ...snapshot, devices }, records)
  const eligible = findTopologyPeers(devices).filter(r => r.a.deviceId === hostId && probeEligible(r))
  for (const key of requested) {
    if (!policy[key]?.allowed) throw failure(policy[key]?.reason || '请选择未识别且在线的主机物理口。', 409)
    if (policyRevisions && policyRevisions[key] !== policy[key].revision) {
      throw failure('网口身份、设备连接或允许测试范围已变化，请重新确认。', 409)
    }
    if (!eligible.some(r => socketKey(r.a) === key)) throw failure('请选择未识别且在线的主机物理口。', 409)
  }
  const scope = receiverScope(arrays)
  function noReceivers() {
    progress?.('prepare', '0 个可监听口，已停止探测', undefined, undefined, undefined, undefined,
      { code: 'coverage', expected: scope.expected, listening: 0 })
    throw failure('没有已映射且可用的阵列物理口，请核对登录控制器、管理路径和网卡映射。', 409)
  }
  if (!arrays.some(d => d.ports.some(p => policy[d.id + '/' + p.id]?.allowed))) noReceivers()
  // Revalidation must use the server's current inventory and settings, not
  // the private receiver copy enriched with live MAC observations.
  async function current() {
    signal.throwIfAborted()
    const [now, list] = await Promise.all([liveVerification.topology.read(), environments.list()])
    signal.throwIfAborted()
    if (now.revision !== revision) throw failure('组网在探测期间已变化，请重新读取。', 409)
    const refreshed = probePolicy({ ...now, devices: now.devices.filter(d => deviceIds.includes(d.id)) }, list)
    if (Object.keys(policy).some(k => policy[k].revision !== refreshed[k]?.revision || policy[k].allowed !== refreshed[k].allowed)) {
      throw failure('设备身份或探测范围已变化，请重新确认。', 409)
    }
  }
  const ctx = { liveVerification, environments, profiles, devices, mixed, ssh, signal, progress, policy, scope, sessions: [], locks: [] }
  const profile = server.hostDiscovery.profile
  return withHostSession({ ...ctx, profile }, '直连接线探测', async (alias, host, owner) => {
    try {
      await current()
      // Invalidate only validated source ports under the host lock. A failed
      // or aborted run never reaches the route's successful result handler.
      liveVerification.topology.recordObservation?.(input, { pending: true })
      const groups = await receivers(ctx, arrays, owner)
      if (!groups.length) noReceivers()
      const available = groups.reduce((sum, group) => sum + group.targets.length, 0)
      const complete = !scope.unknown && available === scope.expected
      const coverage = { expected: scope.expected, listening: 0, complete }
      const { exec } = await openSession(ctx, alias, host, '主机')
      const access = livePortAccess(await exec(managementCommand), records.find(e => e.id === profile.id).host)
      if (mixed) progress?.('baseline', '发包前核对交换机邻居和动态 MAC 表', 0, 1)
      const before = mixed && await readSwitchEvidence(ctx, 'before')
      if (mixed) progress?.('baseline', '发包前交换机记录已核对', 1, 1)
      const skipped = new Map()
      const sources = []
      for (const [i, portId] of portIds.entries()) {
        const sourceIndex = i + 1
        const port = server.ports.find(p => p.id === portId)
        const a = { deviceId: hostId, portId }
        const check = access(port.hostObserved)
        const decision = check.allowed && mixed ? evaluateSwitchEvidence(before, before, server, port) : check
        if (!check.allowed || (mixed && !decision.clear)) {
          skipped.set(portId, { a, method, reason: decision.reason || '发包前交换机证据不足',
            ...(decision.conflict && { conflict: true }),
            ...(decision.observedSwitch && { observedSwitch: decision.observedSwitch }) })
          progress?.('prepare', '主机口 ' + sourceIndex + ' · 跳过发包 · ' + decision.reason,
            undefined, undefined, undefined, sourceIndex, { code: 'skipped' })
        } else sources.push({ a, nic: port.hostObserved, sourceIndex })
      }
      if (!sources.length) {
        if (method === 'tcpdump') progress?.('cleanup', '全部端口已跳过，未上传工具', undefined, undefined, 'not-started')
        return { cleanup: 'not-started', measurements: [...skipped.values()], coverage: { ...coverage, complete: false } }
      }
      async function transmit(nic, count, tag, active, nearTag) {
        await current()
        const reply = await exec(sendCommand(nic, count, tag, nearTag), true, active)
        if (reply.trim() !== 'PANGEA_SENT ' + count) throw failure('主机未确认本轮发包，已停止。')
      }
      function finish(rows, cleanup) {
        const measured = new Map(rows.map(r => [r.a.portId, r]))
        const measurements = portIds.map(id => skipped.get(id) || measured.get(id))
          .map(row => coverage.complete ? row : { ...row, incomplete: true })
        return { measurements, coverage, ...(cleanup && { cleanup }) }
      }
      if (method === 'tcpdump') {
        const result = await captureLinks({ groups, sources, signal, progress, mixed, coverage, beforeUpload: current,
          send: (nic, tag, active, nearTag) => transmit(nic, 3, tag, active, nearTag) })
        try {
          const after = mixed && await readSwitchEvidence(ctx, 'after')
          await current()
          const rows = mixed ? reconcileMixed(devices, before, after, result.measurements, progress, sources,
            { coverage, cleanup: result.cleanup }) : result.measurements
          return finish(rows, result.cleanup)
        } catch (e) {
          const why = e.statusCode ? e.message : '设备复查未完成。'
          throw Object.assign(failure(why + ' 临时工具已清理，未采用本轮结果。', e.statusCode || 502),
            { probeCleanup: '临时工具已清理' })
        }
      }
      const measurements = []
      coverage.listening = available
      for (const { a, nic, sourceIndex } of sources) {
        signal.throwIfAborted()
        const report = (message, detail) => progress?.('match', '主机口 ' + sourceIndex + ' · ' + message,
          measurements.length, sources.length, undefined, sourceIndex, detail)
        report('读取双端物理计数')
        const read = async () => {
          const result = await counters(exec, nic.name, groups)
          const readable = result.rx.filter(t => t.reading?.rx).length
          coverage.listening = Math.min(coverage.listening, readable)
          if (readable < available) coverage.complete = false
          return result
        }
        let sent = false
        const send = async count => {
          report('准备发送 ' + count + ' 帧', { code: 'sending' })
          await transmit(nic, count)
          sent = true
          report('已发送 ' + count + ' 帧，核对计数增量', { code: 'sent', frames: count })
        }
        try {
          const result = await measurePort({ read, send, signal })
          measurements.push({ a, ...result })
        } catch (e) {
          if (!e.skipPort) throw e
          measurements.push({ a, reason: e.message })
        }
        const last = measurements.at(-1)
        if (last.b) report('两轮计数一致', { code: 'unique', hitPorts: 1 })
        else report(last.reason || '未确认唯一对端', !sent ? { code: 'skipped' } : undefined)
      }
      await current()
      return finish(measurements)
    } finally {
      for (const session of ctx.sessions) {
        try { session.close() } catch { /* continue closing the other pinned sessions */ }
      }
      liveVerification.releaseLocks(ctx.locks, owner)
    }
  })
}
