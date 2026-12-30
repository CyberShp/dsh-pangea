import { endpointAlias } from './environment.js'
import { inactivePort } from '../dorado-discovery.js'
import { parseBoards, parseController, parsePorts, unparsedDownSlots } from './dorado-output.js'
import { arrayNicsCommand, arrayNicInventory } from './array-nics.js'
import { lacpCommand, parseLacp } from './lacp.js'

function failure(message, statusCode) {
  return Object.assign(new Error(message), { statusCode })
}

export async function selectedArrays(profiles, environments) {
  if (!Array.isArray(profiles) || !profiles.length || profiles.length > 4 ||
    profiles.some(p => !p || typeof p.id !== 'string' || !p.id || typeof p.ip !== 'string' || !p.ip ||
      Object.keys(p).some(key => key !== 'id' && key !== 'ip'))) {
    throw failure('请选择 1 至 4 个已保存的阵列连接。', 400)
  }
  let saved
  try {
    saved = await environments.list()
  } catch {
    throw failure('读取阵列连接失败，请检查管理连接。', 500)
  }
  const seen = new Set()
  return profiles.map(({ id, ip }) => {
    const env = saved.find(item => item.id === id)
    if (!env?.array?.ip || env.array.ip !== ip || env.array.legacy_alias) {
      throw failure('选中的阵列连接已变更，请重新读取管理连接。', 409)
    }
    const destination = JSON.stringify([ip, env.array.port || 22])
    if (seen.has(destination)) throw failure('请勿重复选择同一阵列 SSH 地址和端口。', 400)
    seen.add(destination)
    // Only the array is queried. A paired host is not part of this operation.
    return { id, name: env.name, array: env.array }
  })
}

async function collectOne(env, ssh, signal, progress, ordinal) {
  const warnings = []
  const alias = endpointAlias(env.id, 'array')
  const label = '「' + env.name + '」'
  let source = '连接 ' + ordinal
  let session
  try {
    progress?.('collect', source + ' · 建立阵列 SSH 会话')
    const host = await ssh.resolve(alias)
    if (host.host !== env.array.ip || host.port !== env.array.port || host.user !== env.array.username) {
      return { warnings: [label + '阵列连接已变更，请重新采集。'] }
    }
    signal?.throwIfAborted()
    session = ssh.createSession(host, signal)
    // createSession normally reconnects when a socket closes. Pin this scan
    // to one connection so a floating management IP cannot change owners
    // between reading Slot ID and reading controller-local BoardIDs.
    const client = await session.getClient()
    const fixedSession = { getClient: () => client }
    // The same description feeds the live status, history and saved warnings.
    // Keep the SSH command out of all three, including partial failures.
    async function read(title, command, parse, timeout) {
      const step = source + ' · ' + title
      let result
      try {
        signal?.throwIfAborted()
        progress?.('collect', step)
        result = await ssh.exec(alias, command, timeout, { guard: true, session: fixedSession, signal })
      } catch {
        // SSH errors, stderr and unparsed output can contain private details.
      }
      if (!result?.success) {
        const message = step + (result?.timed_out ? '超时' : '失败')
        if (!signal?.aborted) progress?.('collect', message)
        warnings.push(label + message + '。')
        return null
      }
      try {
        const rows = parse(result.stdout)
        for (const notice of rows.warnings || []) warnings.push(label + notice)
        return rows
      } catch {
        const message = step + '，未识别到有效数据'
        progress?.('collect', message)
        warnings.push(label + message + '。')
        return null
      }
    }
    const controller = await read('确认控制器归属', 'head -n 16 /proc/osp/bsp', parseController, 5000)
    if (!controller) return { warnings }
    source = controller + ' 控'
    const boards = await read('读取卡件信息', 'anytest intfboardallinfo', parseBoards, 15000)
    if (boards) progress?.('collect', source + ' · 识别 ' + boards.length + ' 张卡件')
    const rejectedSlots = new Set()
    let portDiagnostics
    const ports = await read('读取物理端口和链路状态', 'anytest sysshowport', text => {
      let rows
      try {
        rows = parsePorts(text, { rejectedSlots })
        portDiagnostics = rows.diagnostics
        return rows
      } catch (error) {
        portDiagnostics = error.diagnostics
        throw error
      } finally {
        if (portDiagnostics) {
          const pending = unparsedDownSlots(text, rows)
          if (pending.length) portDiagnostics.unparsedDownSlots = pending
        }
      }
    }, 15000)
    if (portDiagnostics) progress?.('collect', source + ' · 回显 ' + portDiagnostics.read + ' 条端口记录，解析 ' +
      portDiagnostics.parsed + ' 条，未识别 ' + portDiagnostics.invalid + ' 条，冲突 ' + portDiagnostics.conflicts + ' 处')
    if (portDiagnostics?.unparsedDownSlots) progress?.('collect', source + ' · 另有 ' +
      portDiagnostics.unparsedDownSlots.length + ' 个位置出现断链标记，需核对')
    let sharedMacs = []
    if (ports?.some(p => p.controller === controller && !p.positionOnly)) {
      const inventory = await read('读取物理网口与 Bond4 信息', arrayNicsCommand + '\n' + lacpCommand, stdout => ({
        ...arrayNicInventory(controller, ports, stdout), partners: parseLacp(stdout),
      }), 10000)
      const local = ports.filter(p => p.controller === controller && !p.positionOnly)
      for (const p of local) p.nicMapping = inventory ? inventory.mapping.get(p.slotPort) : 'failed'
      if (inventory) {
        sharedMacs = inventory.sharedMacs
        const { nics, masters, vrfs, physical, partners } = inventory
        for (const p of local) {
          const nic = nics.get(p.slotPort)
          const fallback = inventory.ifconfigMacs.get(p.slotPort)
          if (fallback && !p.mac) p.ifconfigMac = fallback
          if (!nic) continue
          p.nic = nic
          if (vrfs.has(nic)) p.vrf = vrfs.get(nic)
          const lacp = partners.get(nic)
          const bond = masters.get(nic) || lacp?.bond
          if (bond) p.bond = bond
          if (lacp && lacp.bond === bond && p.link === 'up') p.lacp = lacp
          if (!bond && !p.mac && physical.get(nic)) p.mac = physical.get(nic)
        }
        progress?.('collect', source + ' · 匹配本控物理网卡名 ' + nics.size + ' / ' + local.length + ' 口')
        if (!nics.size) warnings.push(label + '未匹配本控物理网卡名，已保留卡件和端口。')
      }
    }
    // A firmware Name is display evidence only. No probe may treat it as a
    // verified controller-local interface when the kernel inventory disagrees.
    for (const p of ports || []) {
      if (p.nicCandidate && p.nicCandidate !== p.nic) p.reportedName = p.nicCandidate
      delete p.nicCandidate
    }
    return { controller, profileId: env.id, boards, ports, warnings, sharedMacs, rejectedSlots, portDiagnostics }
  } catch {
    if (!signal?.aborted) progress?.('collect', source + ' · SSH 会话失败')
    return { warnings: [label + '无法建立 SSH 连接，请在设备管理中测试阵列连接。'] }
  } finally {
    session?.close()
  }
}

export async function collectDorado({ profiles, environments, ssh, liveVerification, signal, progress }) {
  const arrays = await selectedArrays(profiles, environments)
  const owner = Symbol('dorado-collect')
  const locks = []
  const results = []
  try {
    for (const env of arrays) {
      // Multiple forwarded SSH ports may share one IP lock.
      const profile_ids = arrays.filter(item => item.array.ip === env.array.ip).map(item => item.id)
      locks.push(...liveVerification.acquireLocks({ ...env, profile_ids }, owner, 'Dorado 卡件和端口采集'))
    }
    for (let i = 0; i < arrays.length; i += 2) {
      signal?.throwIfAborted()
      results.push(...await Promise.all(arrays.slice(i, i + 2).map((env, j) => collectOne(env, ssh, signal, progress, i + j + 1))))
    }
    signal?.throwIfAborted()
  } finally {
    liveVerification.releaseLocks(locks, owner)
  }
  const warnings = results.flatMap(row => row.warnings)
  const reports = []
  const excludedMacs = new Set()
  const rejected = new Set()
  const controllers = new Set(results.map(row => row.controller).filter(Boolean))
  for (const controller of controllers) {
    const matches = results.filter(row => row.controller === controller)
    if (matches.length !== 1) {
      warnings.push('多个连接均指向 ' + controller + ' 控，已跳过该控，请检查管理地址。')
      continue
    }
    const { profileId, boards, ports, sharedMacs, rejectedSlots, portDiagnostics } = matches[0]
    for (const slot of rejectedSlots) if (slot[0] === controller) rejected.add(slot)
    for (const mac of sharedMacs) excludedMacs.add(mac)
    // Array metadata does not survive JSON serialization. Carry this veto
    // alongside the rows through the API and the saved inventory.
    if (boards?.length || ports?.length) reports.push({ controller, profileId, boards, ports,
      ...(portDiagnostics && { portDiagnostics }), ...((!ports || ports.incomplete) && { portCoverageIncomplete: true }) })
  }
  if (!reports.length) throw failure(warnings.join(' ') || '未采集到卡件或端口。', 502)
  // Another controller's copy must not restore a locally disputed socket.
  if (rejected.size) for (const report of reports) {
    if (!report.ports?.some(p => rejected.has(p.slotPort))) continue
    if (report.ports.some(p => rejected.has(p.slotPort) && !inactivePort(p.linkStatus))) {
      report.portCoverageIncomplete = true
    }
    report.ports = report.ports.filter(p => !rejected.has(p.slotPort))
  }
  // A remote controller may repeat a disputed address. Remove it from every
  // report so dropping one claim cannot make another look uniquely matched.
  const ports = reports.flatMap(report => report.ports || [])
  const disputed = new Set(ports.filter(p => ['conflict', 'ambiguous', 'duplicate', 'bond', 'master'].includes(p.nicMapping))
    .map(p => p.slotPort))
  for (const p of ports) if (p.mac && disputed.has(p.slotPort)) excludedMacs.add(p.mac)
  for (const p of ports) {
    if (excludedMacs.has(p.mac)) delete p.mac
    if (excludedMacs.has(p.ifconfigMac) || disputed.has(p.slotPort)) delete p.ifconfigMac
  }
  progress?.('collect', '有效控制器 ' + reports.map(r => r.controller).join('、'), reports.length, arrays.length)
  return { reports, warnings, collectedAt: new Date().toISOString() }
}
