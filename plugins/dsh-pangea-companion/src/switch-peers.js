import { socketKey } from './manual-wiring.js'
import { physicalMac, switchPortKey } from './switch-discovery.js'
import { observedState } from './dorado-discovery.js'

const text = value => (value || '').trim().toLowerCase()
const end = (device, port) => ({ deviceId: device.id, portId: port.id })

function add(index, key, value) {
  if (!key) return
  if (!index.has(key)) index.set(key, new Set())
  index.get(key).add(value)
}

// Index only the selected inventory. A saved label can outlive a renamed NIC,
// and a missing scan row remains in the editor to preserve the user's wiring.
function inventory(devices) {
  const systems = new Map(), addresses = new Map(), names = new Map(), terminals = new Map()
  const staleMacs = new Set(), switchIds = new Set()
  for (const device of devices) {
    const host = device.hostDiscovery
    for (const label of [device.name, device.address, host?.system?.hostname]) add(systems, text(label), device)
    for (const profile of device.discovery?.profiles || []) {
      if (profile.controller) add(systems, text(profile.ip), device)
    }
    if (device.kind === 'switch') {
      const local = device.switchDiscovery?.local
      if (local?.chassisId) switchIds.add(chassisKey(local.chassisId))
      if (local?.systemName) switchIds.add(text(local.systemName))
      continue
    }
    if (host?.system?.virtual) continue
    const byName = new Map()
    names.set(device, byName)
    for (const p of device.ports) {
      const nic = p.hostObserved, array = p.observed
      // A missing port, just like a failed device, cannot make a shared MAC
      // unique. Keep its veto but never identify a peer using the stale row.
      if (host?.failedAt || device.discovery?.failedAt ||
          (nic && (!host?.collectedAt || nic.collectedAt !== host.collectedAt)) ||
          (array && (!device.discovery?.collectedAt || array.collectedAt !== device.discovery.collectedAt))) {
        for (const mac of [nic?.currentMac, nic?.permanentMac, array?.mac, p.peerMac].map(physicalMac)) {
          if (mac) staleMacs.add(mac)
        }
        continue
      }
      if (nic && (nic.wwpn || (nic.kind && nic.kind !== 'physical') || nic.vlan)) continue
      const permanent = physicalMac(nic?.permanentMac || array?.mac) || physicalMac(p.peerMac)
      const arrayState = array && observedState(array.linkStatus)
      const peer = { device, port: p, b: end(device, p), permanent, bond: nic?.bond || array?.bond, arrayState,
        down: p.link === 'down' || nic?.link === 'down' || arrayState === 'down' }
      terminals.set(socketKey(peer.b), peer)
      add(addresses, permanent, peer)
      // Current addresses may be borrowed from a bond or changed at runtime.
      // Keep even duplicates so that another member cannot claim that MAC.
      add(addresses, physicalMac(nic?.currentMac), peer)
      const labels = [physicalMac(p.peerPortId) || p.peerPortId, nic?.name, array?.slotPort, array?.nic]
      if (!nic && (array || (!device.discovery && !host))) labels.push(p.name)
      for (const label of labels) add(byName, text(label), peer)
    }
  }
  for (const mac of staleMacs) addresses.delete(mac)
  return { systems, addresses, names, terminals, staleMacs, switchIds }
}

const unresolved = (reason, evidence) => ({ status: 'unresolved', reason, evidence })
const conflict = (reason, evidence) => ({ status: 'conflict', reason, evidence })
const physicalConflict = (reason, evidence) => ({ ...conflict(reason, evidence), physicalConflict: true })

// Keep an explicitly empty socket in the index to surface stale neighbor
// claims as conflicts, without treating unscanned manual ports as empty.
function linkConflict(peer, evidence, switchDown = false) {
  if (peer.arrayState === 'empty') return conflict('阵列显示空口，请重新采集两端状态', evidence)
  if (peer.down || switchDown) return conflict('端口处于 Down，请重新采集两端状态', evidence)
}

// A chassis ID identifies the box, never the socket. Its MAC can be that of
// a completely different adapter on the same machine.
function lldp(neighbor, index, direct = false) {
  const { systemName, chassisId, portId, portDescription } = neighbor
  const system = index.systems.get(text(systemName))
  const chassisMac = physicalMac(chassisId)
  const chassisPorts = [...(index.addresses.get(chassisMac) || [])]
  const chassis = chassisMac ? chassisPorts.map(p => p.device) : index.systems.get(text(chassisId))
  const owners = new Set([...(system || []), ...(chassis || [])])
  const identity = owners.size === 1 ? [...owners][0] : null
  const named = index.names.get(identity)
  const address = physicalMac(portId)
  const evidence = ['LLDP', identity?.name, address ? 'Port ID · MAC 尾号 ' + address.slice(-5) :
    portId && 'Port ID ' + portId].filter(Boolean).join(' · ')
  if (index.staleMacs.has(address) || index.staleMacs.has(chassisMac)) {
    return unresolved('邻居 MAC 关联到未采到的端口或采集失败的设备，请重新采集', evidence)
  }
  if (owners.size > 1) return conflict('邻居设备标识不唯一，请核对系统名和机箱 ID', evidence)
  if (direct && identity && identity.kind !== 'array') return conflict('LLDP 邻居并非所选阵列，请核对设备范围与接线', evidence)
  if (identity?.kind === 'switch') return unresolved('邻居为交换机，不能据此推断下游接线', evidence)
  if (identity?.hostDiscovery?.logical?.some(row => text(row.name) === text(portId))) {
    return unresolved('邻居通告的是逻辑接口，无法定位物理成员口', evidence)
  }
  // Only a Port ID carrying a unique, stable MAC can stand on its own.
  const byMac = index.addresses.get(address)
  const byName = named?.get(address || text(portId))
  const ports = byMac || byName
  const descriptions = named?.get(text(portDescription))
  if (ports?.size > 1) return unresolved('端口标识由多个物理口共用', evidence)
  const peer = ports?.size ? [...ports][0] : null
  if (!peer) {
    if (!address && descriptions?.size === 1) return {
      peer: [...descriptions][0], status: 'candidate', reason: '仅端口描述吻合，请核对实际插口',
      evidence: evidence + ' · 描述 ' + portDescription,
    }
    return unresolved(identity ? '设备已识别，未匹配物理口，请核对 Port ID' : '未能定位已选设备及物理口', evidence)
  }
  if ((identity && peer.device !== identity) || (descriptions?.size && !descriptions.has(peer)) ||
      (byMac && byName && (byName.size > 1 || !byName.has(peer)))) {
    return conflict('邻居的设备或端口信息相互矛盾', evidence)
  }
  if (byMac && peer.permanent !== address) {
    if (peer.bond) return unresolved('当前 MAC 无法确定 bond 成员口', evidence)
    return { peer, status: 'candidate', reason: '仅匹配主机当前 MAC，请核对物理口', evidence }
  }
  if (!byMac && !system?.size && chassisMac && !chassisPorts.some(row => row.permanent === chassisMac)) {
    return { peer, status: 'candidate', reason: '机箱 ID 仅匹配当前 MAC，请核对设备', evidence }
  }
  return { peer, status: 'matched', reason: byMac ? '端口 MAC 唯一吻合' : '设备和物理端口标识吻合', evidence }
}

function identify(reading, index) {
  const neighbors = reading.neighbors || []
  if (neighbors.length > 1) return unresolved('同一端口发现多个邻居', 'LLDP · ' + neighbors.length + ' 个邻居')
  if (neighbors.length) return lldp(neighbors[0], index)
  // A learned address can belong to a station behind another switch. Even a
  // single permanent address is only a candidate, never a direct-cable fact.
  const learned = new Set((reading.macs || []).map(physicalMac).filter(Boolean))
  const id = [...learned].find(key => index.addresses.has(key) || index.staleMacs.has(key))
  if (!id) return null
  if (learned.size > 1) return unresolved('可能为上联口，无法确定直连对象', '动态表 · ' + learned.size + ' 个 MAC')
  const ports = index.addresses.get(id)
  const evidence = '动态 MAC 表 · 尾号 ' + id.slice(-5)
  if (index.staleMacs.has(id)) return unresolved('该 MAC 关联到未采到的端口或采集失败的设备，请重新采集', evidence)
  if (ports.size !== 1) return unresolved('该 MAC 由多个物理口共用', evidence)
  const peer = [...ports][0]
  if (peer.bond) return unresolved('动态 MAC 无法确定 bond 成员口', evidence)
  return { peer, status: 'candidate', reason: '仅学习到 MAC，需确认是否直连', evidence }
}

const chassisKey = value => physicalMac(value) || text(value)
const portKey = value => physicalMac(value) || switchPortKey(value || '')

// Query results come from existing neighbor records only. Missing or old
// telemetry never causes the editor to start a network operation.
function cachedNeighbors(devices) {
  const rows = []
  for (const device of devices) {
    if (device.kind !== 'host' || !device.hostDiscovery?.collectedAt || device.hostDiscovery.failedAt) continue
    const { collectedAt } = device.hostDiscovery
    for (const port of device.ports) {
      const obs = port.hostObserved
      if (obs?.collectedAt !== collectedAt || !obs.lldpNeighbor) continue
      rows.push({ b: end(device, port), neighbor: obs.lldpNeighbor, collectedAt })
    }
  }
  return rows
}

function reversePeers(devices, received, terminals, direct) {
  const hits = new Map()
  if (!received.length) return hits
  const switches = []
  for (const d of devices) {
    const scan = d.switchDiscovery
    if (d.kind !== 'switch' || scan?.failedAt) continue
    const ports = new Map()
    for (const p of d.ports) {
      if (scan && (!scan.collectedAt || p.switchObserved?.collectedAt !== scan.collectedAt)) continue
      add(ports, portKey(p.name), p)
      if (scan) add(ports, portKey(p.switchObserved.localPortId), p)
    }
    switches.push({ d, ports, chassis: chassisKey(scan?.local?.chassisId), system: text(scan?.local?.systemName) })
  }
  for (const { b, neighbor, collectedAt } of received) {
    const peer = b && terminals.get(socketKey(b))
    if (!peer || !collectedAt || !neighbor?.portId) continue
    const chassis = chassisKey(neighbor.chassisId), system = text(neighbor.systemName)
    const byChassis = switches.filter(sw => chassis && sw.chassis === chassis)
    const byName = switches.filter(sw => system && (sw.system || text(sw.d.name)) === system)
    const owners = byChassis.length ? byChassis : byName
    const key = portKey(neighbor.portId)
    if (!key || (!chassis && !system)) continue
    // A terminal heard an unlisted switch/port. It cannot also be a
    // confirmed direct cable to another port in the selected network.
    if (!owners.some(sw => sw.ports.has(key))) {
      add(direct, socketKey(peer.b), 'unlisted')
      continue
    }
    for (const sw of owners) {
      const ports = sw.ports.get(key)
      if (!ports) continue
      const description = sw.ports.get(portKey(neighbor.portDescription))
      const verified = byChassis.length > 0 || Boolean(sw.system)
      const portLabel = physicalMac(key) ? 'MAC 尾号 ' + key.slice(-5) : neighbor.portId
      const evidence = '主机 LLDP 缓存 · ' +
        (byChassis.length ? '机箱 ID' : '系统名') + ' · ' + portLabel
      for (const port of ports) {
        const source = socketKey(end(sw.d, port))
        add(direct, socketKey(peer.b), source)
        let detail
        if (owners.length > 1 || ports.size > 1) {
          detail = conflict('交换机或通告的 Port ID 不唯一', evidence)
        } else if ((chassis && sw.chassis && chassis !== sw.chassis) ||
            (system && sw.system && system !== sw.system) ||
            (byChassis.length && byName.length && !byName.includes(sw))) {
          detail = conflict('交换机机箱 ID 与系统名不一致', evidence)
        } else if (description && !description.has(port)) {
          detail = conflict('交换机端口标识与描述指向不同端口', evidence)
        } else if (!verified) {
          detail = { status: 'candidate', reason: '仅匹配手动设备名，请核对交换机', evidence }
        } else {
          detail = { status: 'matched', reason: '接收口与交换机通告的物理端口吻合', evidence }
        }
        const old = hits.get(source)
        if (old && old.peer !== peer) {
          hits.set(source, physicalConflict('多个终端收到同一交换机口的通告', evidence))
        } else if (!old || detail.status === 'conflict' || (old.status === 'candidate' && detail.status === 'matched')) {
          hits.set(source, { peer, ...detail })
        }
      }
    }
  }
  return hits
}

function reconcile(reading, forward, reverse) {
  if (!reverse) return forward
  if (reverse.status === 'conflict' || !forward || !reading?.neighbors?.length) return reverse
  const evidence = reverse.evidence.replace(/^主机 LLDP 缓存/, '双向 LLDP')
  if (reading.neighbors.length > 1 || forward.status === 'conflict' ||
      (forward.peer && forward.peer !== reverse.peer)) {
    return physicalConflict('交换机和终端收到的邻居信息冲突', evidence)
  }
  if (!forward.peer) return { ...reverse, status: 'candidate', reason: '交换机收到的另一端身份尚未确认' }
  const result = forward.status === 'matched' ? forward : reverse
  return { ...result, evidence }
}

// LACP port numbers are scoped to their system, not to a controller or
// panel. Require a reciprocal match on both ends of the physical member.
function memberPeer(nic, index) {
  const local = nic.lacp
  if (!local || !nic.bond || local.bond !== nic.bond) return null
  const evidence = 'LACP · ' + local.bond + ' · ' + local.actorPort + ' ↔ ' + local.partnerPort
  const terminals = [...index.terminals.values()]
  if (terminals.filter(p => {
    const other = p.port.hostObserved?.lacp
    return other?.actorSystem === local.actorSystem && other.actorPort === local.actorPort
  }).length !== 1) return conflict('主机 LACP 成员标识重复', evidence)
  const owners = terminals.filter(p => {
    const remote = p.port.observed?.lacp
    return p.device.kind === 'array' && remote && remote.bond === p.bond &&
      remote.actorSystem === local.partnerSystem && remote.actorPort === local.partnerPort
  })
  if (owners.length > 1) return conflict('阵列 LACP 成员标识重复', evidence)
  const peer = owners[0]
  if (!peer) return null
  const reverse = peer.port.observed.lacp
  if (reverse.partnerSystem !== local.actorSystem || reverse.partnerPort !== local.actorPort) {
    return physicalConflict('两端 LACP 记录指向不同成员口', evidence)
  }
  return { peer, source: 'lacp', status: 'matched', evidence, reason: 'Bond4 两端系统和成员端口号互相吻合' }
}

function neighborIssue(nic) {
  return nic.lldpIssue === 'multiple'
    ? { ...physicalConflict('同一主机口发现多个邻居，无法确认物理接线', 'LLDP · 多个邻居'), source: 'lldp' }
    : { ...unresolved('LLDP 邻居记录不完整，请重新采集', 'LLDP · 记录不完整'), source: 'lldp' }
}

function directReading(nic, index) {
  if (nic.lldpIssue) {
    if (nic.lldpIssue !== 'incomplete' || !nic.lldpChassis || nic.lldpNeighbor) return neighborIssue(nic)
    // Only passive, independent evidence may complement a missing port.
    // The original issue stays on the interface and vetoes all probes.
    const result = passiveReading(nic, index)
    if (result.status === 'conflict') return result
    if (!result.peer) return neighborIssue(nic)
    const { chassisId, systemName } = nic.lldpChassis
    const mac = physicalMac(chassisId)
    if (index.staleMacs.has(mac)) return neighborIssue(nic)
    const owners = new Set([...(index.systems.get(text(systemName)) || []),
      ...(index.systems.get(text(chassisId)) || []), ...[...(index.addresses.get(mac) || [])].map(p => p.device)])
    const evidence = result.evidence + ' · LLDP 缺少端口号'
    if (index.switchIds.has(chassisKey(chassisId)) || index.switchIds.has(text(systemName)) ||
        (owners.size && (owners.size !== 1 || !owners.has(result.peer.device)))) {
      return physicalConflict('LLDP 邻居与被动证据指向不同设备，请核对接线', evidence)
    }
    if (result.source === 'arp') return { ...result, evidence, reason: '邻居 MAC 唯一吻合，仅说明二层可达，请人工核对物理接线' }
    return { ...result, evidence }
  }
  if (nic.lldpNeighbor) {
    const member = memberPeer(nic, index)
    const result = { ...lldp(nic.lldpNeighbor, index, true), source: 'lldp' }
    if (result.peer && result.peer.device.kind !== 'array') {
      return { ...conflict('LLDP 邻居并非所选阵列，请核对设备范围与接线', result.evidence), source: 'lldp' }
    }
    if (member && (member.status === 'conflict' || (result.peer && result.peer !== member.peer))) {
      return physicalConflict('LLDP 与 LACP 信息不一致，请核对端口', result.evidence)
    }
    if (member && result.status !== 'matched' && result.status !== 'conflict') return member
    if (result.status === 'unresolved') result.reason = '已收到 LLDP，未定位对端 · ' + result.reason
    return result
  }
  return passiveReading(nic, index)
}

function passiveReading(nic, index) {
  const member = memberPeer(nic, index)
  if (member) return member
  if (nic.bond) return unresolved('缺少可交叉核对的 LACP 成员记录', nic.bond)
  const mac = physicalMac(nic.neighborMac)
  if (!mac) return unresolved('未收到 LLDP，可选择物理口进行直连探测', '无可用的邻居记录')
  const evidence = 'ARP / ND · MAC 尾号 ' + mac.slice(-5)
  const peers = index.addresses.get(mac)
  const missing = reason => ({ ...unresolved(reason, evidence), source: 'arp' })
  if (peers?.size > 1) return missing('该 MAC 由多个物理口共用')
  const peer = peers && [...peers][0]
  if (peer?.device.kind !== 'array') return missing('所选阵列未找到对应的物理口 MAC，可继续核对探测条件')
  if (peer.bond) return missing('聚合地址无法区分阵列成员口')
  return { peer, status: 'candidate', source: 'arp', evidence, reason: '邻居 MAC 唯一吻合，仅说明二层可达，请逐口探测核对直连' }
}

export function incompleteProbe(sample, coverage = sample?.coverage) {
  return sample?.incomplete === true || (coverage != null && (coverage.complete !== true ||
    !Number.isSafeInteger(coverage.expected) || coverage.expected < 1 || coverage.listening !== coverage.expected))
}

export function isMixedCandidate(sample) {
  return sample?.method === 'tcpdump' && sample.switchChecked === true && sample.directCandidate === true &&
    sample.hits === 3 && sample.nearHits === 3 && !sample.observedSwitch && !sample.reason && !sample.conflict
}

// Older probes did not require both endpoint MACs. Never upgrade them by
// reconstructing a stronger conclusion from frame counts in the renderer.
export function isInferredDirect(sample, coverage = sample?.coverage) {
  return sample?.directInferred === true && !!sample.b && isMixedCandidate(sample) &&
    !incompleteProbe(sample, coverage) && (sample.cleanup === undefined || sample.cleanup === 'verified')
}

export function findDirectPeers(devices, links = [], measurements = []) {
  if (devices.some(d => d.kind === 'switch') || !devices.some(d => d.kind === 'array')) return []
  return directPeers(devices, links, measurements)
}

// Mixed networks require independent link-local evidence. ARP/ND, counters
// and broadcast reachability can all cross a switch.
function directPeers(devices, links, measurements, mixed) {
  const index = inventory(devices)
  const rows = [], claims = new Map()
  const measured = new Map(measurements.map(r => [socketKey(r.a), r]))
  const used = new Map(links.flatMap(w => [[socketKey(w.a), w.b], [socketKey(w.b), w.a]]))
  for (const { device, port, b: a } of index.terminals.values()) {
    const nic = port.hostObserved
    if (device.kind !== 'host' || !nic || nic.link !== 'up' || port.link === 'down' || nic.parent) continue
    if (mixed?.occupied.has(socketKey(a))) continue
    const result = directReading(mixed && nic.neighborMac ? { ...nic, neighborMac: undefined } : nic, index)
    const mac = physicalMac(nic.currentMac)
    const unique = mac && !index.staleMacs.has(mac) && index.addresses.get(mac)?.size === 1
    const hasNeighbor = nic.lldpNeighbor || nic.lldpIssue
    if (mixed && !hasNeighbor && result.status === 'unresolved') {
      result.reason = !mixed.ready ? '交换机采集不完整，请检查连接并重新采集'
        : !unique || nic.bond ? '当前 MAC 缺失、共用或属于聚合口，无法独立核对'
        : '广播或邻居 MAC 不能确认直连，需核对双标记和交换机记录'
      result.evidence = nic.neighborMac ? 'ARP / ND · 仅说明二层可达' : '缺少直连证据'
      if (!nic.bond && index.addresses.get(mac)?.size > 1) {
        Object.assign(result, conflict('多个物理口共用发包 MAC，无法唯一定位', '主机 MAC · 尾号 ' + mac.slice(-5)))
      }
    }
    const available = !nic.bond && !nic.lacp && port.link === 'up' && (!mixed || mixed.ready && unique) &&
      (result.status === 'unresolved' || result.source === 'arp') && !hasNeighbor && !!device.hostDiscovery?.profile &&
      /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,14}$/.test(nic.name)
    const saved = used.get(socketKey(a))
    const canProbe = available && (!saved || !!mixed)
    const sample = available && measured.get(socketKey(a))
    const target = sample?.b && index.terminals.get(socketKey(sample.b))
    const capture = sample?.method === 'tcpdump'
    const valid = mixed ? isMixedCandidate(sample)
      : capture ? Number.isInteger(sample.hits) && sample.hits >= 1 && sample.hits <= 3
      : (sample?.method ?? 'counter') === 'counter' && Array.isArray(sample?.rounds) &&
        sample.rounds.length === 2 && sample.rounds[0] === 7 && sample.rounds[1] === 13
    if (sample) {
      // An inconclusive recheck cannot turn the earlier ARP hint into a wire.
      delete result.peer
      result.source = capture ? mixed ? 'dual_marker' : 'tcpdump' : 'counter'
      Object.assign(result, unresolved(sample.reason || '未收到有效的端口回执，请核对监听范围后复测', capture ? 'tcpdump · 标记帧' : '二层探测'))
      if (incompleteProbe(sample)) result.incomplete = true
    }
    if (sample?.cleanup && sample.cleanup !== 'verified' && capture) {
      result.reason = '清理未确认，未采用本轮结果'
    } else if (sample?.conflict) {
      Object.assign(result, conflict(sample.reason || '探测结果存在冲突，请核对接线', result.evidence))
    } else if (!sample?.reason && valid && target?.device.kind === 'array' && target.port.observed?.nic && !target.bond &&
        !target.port.observed.lacp && target.arrayState === 'up') {
      const inferred = mixed && isInferredDirect(sample)
      Object.assign(result, { peer: target, status: (mixed && !inferred) || result.incomplete ? 'candidate' : 'matched',
        evidence: mixed ? 'tcpdump · 广播 3 帧 · 最近桥 3 帧' : capture ? 'tcpdump · 收到 ' + sample.hits + ' 个标记帧' : '二层探测 · 7 + 13 帧',
        reason: inferred ? '双端 MAC 唯一，双标记仅命中此口，探测前后交换机无冲突。仍可能存在透明转发'
          : result.incomplete ? '监听范围不完整，仅有一个可见命中，请补齐接收端后复测' + (mixed ? '，并排除透明转发' : '')
          : mixed ? '仅此口收到双标记，未取得双端 MAC 唯一核验结果，仍需排除透明转发'
          : target.port.observed.nic + (capture ? ' 唯一收到本轮标记' : ' 两轮收发增量唯一吻合') })
    }
    if (!mixed && saved && !sample && !result.peer && result.status === 'unresolved' && !hasNeighbor) {
      rows.push({ a, b: saved, status: 'existing', evidence: '已记录接线', reason: '缺少新的邻居记录，保留原接线' })
      continue
    }
    const { peer, ...details } = result
    const row = { a, ...details, ...(canProbe && { canProbe: true, attempted: !!sample }) }
    rows.push(row)
    if (!peer) continue
    row.b = peer.b
    if (mixed?.occupied.has(socketKey(peer.b))) {
      Object.assign(row, conflict('阵列口另有交换机证据，不能确认直连', row.evidence))
      continue
    }
    const inactive = linkConflict(peer, row.evidence)
    if (inactive) {
      Object.assign(row, inactive)
      continue
    }
    if (row.status === 'matched' && (peer.arrayState === 'unknown' ||
        (!peer.port.observed && !physicalMac(peer.port.peerMac)) || peer.port.link !== 'up')) {
      row.status = 'candidate'
      row.reason = '阵列口状态未确认，请核对接线'
    }
    add(claims, socketKey(row.b), row)
  }
  checkClaims(claims, links, null)
  for (const row of rows) if (row.status === 'conflict' && !row.attempted && !row.arpConflict) delete row.canProbe
  return rows
}

// Aggregate MACs identify the whole bundle. Only reciprocal system + port
// pairs can separate two physical members using the same address. Never
// choose between duplicate actor IDs based on inventory or CLI row order.
function switchMembers(devices, index) {
  const actors = new Map(), partners = new Map()
  const fresh = new Map([...index.terminals.values()].map(peer => [peer.port, peer]))
  const actor = r => r.actorSystem + '/' + r.actorPort
  const partner = r => r.partnerSystem + '/' + r.partnerPort
  for (const device of devices) {
    const sw = device.kind === 'switch'
    if (device.hostDiscovery?.system?.virtual) continue
    for (const port of device.ports) {
      const obs = sw ? port.switchObserved : port.hostObserved || port.observed
      const record = obs?.lacp
      if (!record || record.bond !== (sw ? obs.trunk : obs.bond)) continue
      add(actors, actor(record), port)
      if (sw) add(partners, partner(record), port)
    }
  }
  return (reading, other) => {
    if (!reading.trunk) return other
    const local = reading.lacp
    const evidence = 'LACP · ' + reading.trunk + (local ? ' · ' + local.actorPort + ' ↔ ' + local.partnerPort : '')
    const pending = () => other || unresolved('缺少双方可交叉核对的聚合成员记录', evidence)
    if (!local || local.bond !== reading.trunk || !/^selected$/i.test(reading.trunkState) || reading.link !== 'up') return pending()
    const owners = actors.get(partner(local))
    if (actors.get(actor(local))?.size !== 1 || partners.get(partner(local))?.size !== 1 || owners?.size > 1) {
      return physicalConflict('LACP 成员标识重复，无法唯一定位物理口', evidence)
    }
    const port = owners?.values().next().value
    const peer = fresh.get(port)
    if (!peer) return pending()
    const remote = (peer.port.hostObserved || peer.port.observed).lacp
    if (partner(remote) !== actor(local)) return physicalConflict('两端 LACP 记录指向不同成员口', evidence)
    if (other?.status === 'conflict' || (other?.peer && other.peer !== peer) || reading.neighbors?.length > 1) {
      return physicalConflict('LLDP 与 LACP 信息不一致，请核对端口', evidence)
    }
    const neighbor = reading.neighbors?.[0]
    if (neighbor) {
      const systems = index.systems.get(text(neighbor.systemName))
      if (systems?.size && !systems.has(peer.device)) return physicalConflict('LLDP 与 LACP 对端设备不一致', evidence)
    }
    const up = peer.port.link === 'up' && (!peer.port.hostObserved || peer.port.hostObserved.link === 'up')
    return { peer, source: 'lacp', status: up ? 'matched' : 'candidate', evidence,
      reason: up ? '交换机与对端的 LACP 系统和成员端口号双向吻合' : '对端成员口状态未确认，请核对接线' }
  }
}

export function findSwitchPeers(devices, links = [], received = cachedNeighbors(devices)) {
  const index = inventory(devices)
  const claims = new Map(), direct = new Map(), rows = []
  const receivedAt = reversePeers(devices, received, index.terminals, direct)
  const member = switchMembers(devices, index)
  for (const device of devices) {
    const scan = device.switchDiscovery
    if (device.kind !== 'switch' || scan?.failedAt) continue
    for (const port of device.ports) {
      const a = end(device, port), source = socketKey(a)
      const reverse = receivedAt.get(source)
      const reading = port.switchObserved
      const down = reading?.link === 'down' || port.link === 'down'
      const fresh = scan?.collectedAt && reading?.collectedAt === scan.collectedAt
      if (!reverse && (!fresh || down)) continue
      const forward = fresh && !down && (!reading.trunk || reading.neighbors?.length) && identify(reading, index)
      if (forward?.peer && reading.neighbors?.length) add(direct, socketKey(forward.peer.b), source)
      const seen = reconcile(reading, forward, reverse)
      const result = fresh && !down ? member(reading, seen) : seen
      if (result?.source === 'lacp') add(direct, socketKey(result.peer.b), source)
      if (!result) continue
      const { peer, ...details } = result
      const row = { a, ...details }
      rows.push(row)
      if (!peer) continue
      row.b = peer.b
      if (row.status === 'conflict') continue
      if (peer.port.hostObserved?.lldpIssue) {
        Object.assign(row, neighborIssue(peer.port.hostObserved))
        continue
      }
      const inactive = linkConflict(peer, row.evidence, down)
      if (inactive) {
        Object.assign(row, inactive)
        continue
      }
      if (row.status === 'matched' && peer.arrayState === 'unknown') {
        row.status = 'candidate'
        row.reason = '阵列口状态未确认，请核对接线'
      } else if (row.status === 'matched' && reading?.link !== 'up') {
        row.status = 'candidate'
        row.reason = '交换机端口状态未知，请核对接线'
      }
      add(claims, socketKey(row.b), row)
    }
  }
  checkClaims(claims, links, direct)
  return rows
}

function checkClaims(claims, links, direct) {
  const saved = new Map()
  for (const { a, b } of links) {
    saved.set(socketKey(a), socketKey(b))
    saved.set(socketKey(b), socketKey(a))
  }
  // Resolve all claims before examining the saved plan. Input order must
  // never determine which competing source gets the same physical endpoint.
  for (const [key, group] of claims) {
    const confirmed = [...group].filter(r => r.status === 'matched')
    const sources = direct?.get(key)
    const arpOnly = !direct && group.size > 1 && [...group].every(r => r.source === 'arp')
    for (const row of group) {
      const source = socketKey(row.a)
      if (sources && !sources.has(source)) {
        Object.assign(row, conflict('LLDP 指向其他交换机端口', row.evidence))
      } else if (sources?.size > 1 || (group.size > 1 && !(confirmed.length === 1 && confirmed[0] === row &&
          (direct || [...group].every(other => other === row || other.source === 'arp'))))) {
        if (row.status === 'matched' && (sources?.size > 1 || confirmed.length > 1)) row.physicalConflict = true
        Object.assign(row, conflict(direct ? '多个交换机端口指向同一物理口' : '多个主机口指向同一阵列口', row.evidence))
        // Competing layer-3 hints veto assignment, not independent testing.
        if (arpOnly) row.arpConflict = true
      } else if (saved.get(source) === key) {
        if (row.status === 'candidate') row.confirmed = false
        row.reason = row.status === 'matched' ? '与已有接线一致' : '与已有接线相符，仍需核对直连关系'
        row.status = 'existing'
      } else if (saved.has(source) || saved.has(key)) {
        Object.assign(row, conflict('端口已连接到其他位置，请先核对原接线', row.evidence))
        if (row.source === 'arp') row.arpConflict = true
        else if (!direct && ['counter', 'tcpdump'].includes(row.source)) row.registrationMismatch = true
      }
    }
  }
}

export function probeEligible(row) {
  return !!row?.canProbe && (row.status !== 'conflict' || (row.source === 'arp' && row.arpConflict === true) ||
    row.registrationMismatch === true)
}

// A switch claim reserves the physical socket even if its MAC is only
// a candidate. Never derive a direct cable by subtracting saved wires.
export function findTopologyPeers(devices, links = [], measurements = []) {
  const switches = devices.filter(d => d.kind === 'switch')
  if (!switches.length) return findDirectPeers(devices, links, measurements)
  if (!devices.some(d => d.kind === 'host') || !devices.some(d => d.kind === 'array')) return findSwitchPeers(devices, links)
  const via = findSwitchPeers(devices)
  const occupied = new Set(via.filter(row => row.b).map(row => socketKey(row.b)))
  const ready = switches.every(d => d.switchDiscovery?.profile && d.switchDiscovery.collectedAt && !d.switchDiscovery.failedAt)
  const direct = directPeers(devices, [], measurements, { occupied, ready })
  const learned = new Map()
  const used = new Set(via.map(r => socketKey(r.a)))
  for (const sample of measurements || []) {
    const ref = sample.observedSwitch
    if (!ref || !sample.reason || !ready || (sample.cleanup && !['verified', 'not-started'].includes(sample.cleanup))) continue
    const sw = switches.find(d => d.id === ref.deviceId)
    const p = sw?.ports.find(p => p.id === ref.portId)
    if (!p || p.link !== 'up' || used.has(socketKey(ref))) continue
    add(learned, socketKey(ref), sample)
  }
  const kept = direct.filter(row => {
    if (!row.attempted || row.b) return true
    const sample = measurements.find(m => socketKey(m.a) === socketKey(row.a))
    const ref = sample?.observedSwitch
    if (!ref || learned.get(socketKey(ref))?.size !== 1) return true
    const candidate = { a: ref, b: row.a, status: 'candidate',
      evidence: '探测前后 · 交换机 MAC 表', reason: sample.reason }
    via.push(candidate)
    return false
  })
  const byPort = new Map(links.flatMap(({ a, b }) => [[socketKey(a), socketKey(b)], [socketKey(b), socketKey(a)]]))
  return [...via, ...kept].map(row => {
    if (!row.b || !['candidate', 'matched'].includes(row.status)) return row
    const a = socketKey(row.a), b = socketKey(row.b)
    const existing = byPort.get(a) === b
    if (!existing && (byPort.has(a) || byPort.has(b))) return { ...row, status: 'conflict',
      ...(row.source === 'dual_marker' && { registrationMismatch: true }),
      reason: row.reason + ' · 与已登记的接线不符，请核对' }
    if (row.source === 'dual_marker' && row.status === 'matched') row.directInferred = true
    if (existing) return { ...row, status: 'existing', confirmed: row.status === 'matched' }
    return row
  })
}
