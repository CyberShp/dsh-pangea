import { mergeSwitch, physicalMac, switchPortKey } from '../switch-discovery.js'
import { observedState } from '../dorado-discovery.js'
import { collectSwitch } from './switch-collect.js'
import { attachSwitchEvidence } from './switch-output.js'

const text = value => (value || '').trim().toLowerCase()
const chassis = value => physicalMac(value) || text(value)
const key = (device, port) => device.id + '/' + port.id
const id = (device, port) => ({ deviceId: device.id, portId: port.id })

function fail(message, statusCode = 409) {
  throw Object.assign(new Error(message), { statusCode })
}

// The normal collector deliberately shows only physical switch ports. Keep
// logical/unknown destinations as vetoes without inventing a physical jack.
// Never treat a table header by itself as an explicit zero-entry response.
function inspectTables({ ports, fdb, lldp }, snapshot) {
  const missing = () => fail('交换机动态 MAC 表缺失或不完整，无法排除交换路径。', 502)
  if (!fdb) missing()
  const known = new Map(ports.map(p => [switchPortKey(p.name), p]))
  let rows = 0, total
  for (const raw of fdb.split(/[\r\n]+/)) {
    const line = raw.trim()
    if (!line || /^[-=\s]{3,}$/.test(line)) continue
    if (total !== undefined) missing()
    if (/^display\s+mac-address\s+dynamic$/i.test(line) ||
        /^MAC\s+Address\s+.*(?:Type|Learned-From)/i.test(line)) continue
    const count = /^Total\s+items\s+displayed\s*=\s*(\d+)$/i.exec(line)
    if (count) {
      total = Number(count[1])
      continue
    }
    const parts = line.split(/\s+/)
    const mac = physicalMac(parts[0])
    if (!mac || parts.length < 4 || !parts.some(field => /^dynamic$/i.test(field))) missing()
    rows++
    const jack = parts.slice(1).find(token => known.has(switchPortKey(token)))
    if (!jack || !known.get(switchPortKey(jack)).macs.includes(mac)) snapshot.unmapped.add(mac)
  }
  // Even a nonempty table may end at an arbitrary page boundary.
  if (total !== rows) missing()

  const others = new Map()
  for (const match of (lldp || '').matchAll(/^\s*(\S+)\s+has\s+\d+\s+neighbor(?:s|\(s\))?\s*:/gim)) {
    const k = switchPortKey(match[1])
    if (!known.has(k)) others.set(k, { name: match[1], neighbors: [], macs: [] })
  }
  if (others.size) {
    const extra = [...others.values()]
    if (attachSwitchEvidence(extra, lldp, 'Total items displayed = 0').length) {
      fail('交换机逻辑端口的 LLDP 邻居表不完整，无法排除交换路径。', 502)
    }
    for (const port of extra) snapshot.neighbors.push(...port.neighbors)
  }
}

function validateIdentity(device, result) {
  const scan = device.switchDiscovery
  const changed = () => fail('交换机身份或物理端口已变化，请重新采集后再探测。')
  if (scan.local?.chassisId && chassis(scan.local.chassisId) !== chassis(result.local?.chassisId)) changed()
  if (scan.local?.systemName && text(scan.local.systemName) !== text(result.local?.systemName)) changed()
  const ports = new Map(result.ports.map(p => [switchPortKey(p.name), p]))
  if (ports.size !== device.ports.length) changed()
  for (const p of device.ports) {
    const old = p.switchObserved
    const name = switchPortKey(p.name)
    const now = ports.get(name)
    if (!now || !old || old.collectedAt !== scan.collectedAt || switchPortKey(old.name || '') !== name ||
        (old.localPortId && now.localPortId !== old.localPortId)) changed()
    ports.delete(name)
  }
}

function addresses(port) {
  const nic = port.hostObserved || port.observed
  return new Set([nic?.currentMac, nic?.permanentMac, nic?.mac, port.peerMac, nic?.lacp?.actorSystem].map(physicalMac).filter(Boolean))
}

// Backend-only snapshots. Callers must not serialize the MAC/LLDP indexes or
// the inventory into the probe response. No login material or CLI transcript
// belongs in a progress event or a diagnostic.
export async function readSwitchEvidence({ devices, profiles, ssh, signal, progress }, phase) {
  const switches = devices.filter(device => device.kind === 'switch')
  if (!['before', 'after'].includes(phase) || !switches.length || !profiles?.get) {
    fail('缺少交换机连接，无法核对探测前后的交换路径。')
  }
  const snapshot = { phase, switches: [], identity: [], owners: new Map(), unmapped: new Set(), neighbors: [] }
  for (const d of devices) {
    if (d.kind === 'switch') continue
    for (const p of d.ports) {
      for (const mac of addresses(p)) {
        if (!snapshot.owners.has(mac)) snapshot.owners.set(mac, new Set())
        snapshot.owners.get(mac).add(key(d, p))
      }
    }
  }
  const seen = new Set()
  for (const [i, device] of switches.entries()) {
    signal?.throwIfAborted()
    const scan = device.switchDiscovery
    const profile = scan?.profile
    if (!profile?.id || !profile.ip || device.address !== profile.ip || !scan.collectedAt || scan.failedAt || !device.ports?.length) {
      fail('有交换机未绑定连接或最近采集失败，请先采集所有交换机。')
    }
    const step = (phase === 'before' ? '探测前' : '探测后') + ' · 交换机 ' + (i + 1) + '/' + switches.length + ' · '
    let destination
    const result = await collectSwitch({
      profile, ssh, signal,
      profiles: { async get(profileId) {
        const saved = await profiles.get(profileId)
        if (saved?.switch) destination = [saved.switch.ip, saved.switch.port ?? 22].join('/')
        return saved
      } },
      progress: (stage, message, done, total) => progress?.(stage, step + message, done, total),
      validateTables: tables => inspectTables(tables, snapshot),
    })
    if (seen.has(destination)) fail('多个交换机绑定了相同的 SSH 连接，请核对设备。')
    seen.add(destination)
    if (result.warnings.length) fail('交换机 LLDP 或动态 MAC 表不完整或已截断，无法排除交换路径。', 502)
    validateIdentity(device, result)
    const { device: updated } = mergeSwitch(device, result, profile)
    snapshot.switches.push(updated)
    const ports = updated.ports.map(p => [p.id, switchPortKey(p.name), p.switchObserved.localPortId, p.link])
      .sort(([a], [b]) => a.localeCompare(b))
    snapshot.identity.push([device.id, profile.id, destination, chassis(result.local?.chassisId), text(result.local?.systemName), ports])
    for (const p of updated.ports) snapshot.neighbors.push(...p.switchObserved.neighbors)
  }
  snapshot.identity.sort(([a], [b]) => a.localeCompare(b))
  return snapshot
}

function referenced(snapshot, device, port, macs) {
  const nic = port.hostObserved || port.observed
  const labels = [device.name, device.address, device.hostDiscovery?.system?.hostname,
    ...(device.discovery?.profiles || []).map(p => p.ip)].filter(Boolean).map(text)
  const ports = [port.name, port.peerPortId, nic?.name, nic?.slotPort, nic?.portId, nic?.nic, nic?.bond].filter(Boolean).map(text)
  return snapshot.neighbors.some(neighbor => {
    if (macs.has(physicalMac(neighbor.portId))) return true
    if (!ports.includes(text(neighbor.portId)) && !ports.includes(text(neighbor.portDescription))) return false
    // The advertised chassis MAC can belong to another NIC on the same box.
    const owners = snapshot.owners.get(physicalMac(neighbor.chassisId))
    return labels.includes(text(neighbor.systemName)) || labels.includes(text(neighbor.chassisId)) ||
      Boolean(owners && device.ports.some(p => owners.has(key(device, p))))
  })
}

function evidence(snapshot, device, port) {
  const macs = addresses(port)
  const hits = new Map()
  for (const sw of snapshot.switches) {
    for (const p of sw.ports) {
      if (p.switchObserved.macs.some(mac => macs.has(mac))) hits.set(key(sw, p), { sw, p })
    }
  }
  const unmapped = [...macs].some(mac => snapshot.unmapped.has(mac))
  const neighbor = referenced(snapshot, device, port, macs)
  return { hits, unmapped, neighbor }
}

function unique(snapshot, mac, device, port) {
  const owners = snapshot.owners.get(mac)
  return owners?.size === 1 && owners.has(key(device, port))
}

// A clear result ONLY removes a switch veto. It must be combined with both
// marker types received on the very same physical port, never used by itself.
export function evaluateSwitchEvidence(before, after, hostDevice, hostPort, arrayDevice, arrayPort) {
  const preflight = before === after && !arrayDevice && !arrayPort
  if (before?.phase !== 'before' || !before.switches?.length || (!preflight &&
      (after?.phase !== 'after' || JSON.stringify(before.identity) !== JSON.stringify(after.identity)))) {
    return { reason: '探测前后交换机或端口状态发生变化，无法确认路径。' }
  }
  const nic = hostPort?.hostObserved
  const source = physicalMac(nic?.currentMac)
  if (!source || hostDevice?.kind !== 'host' || hostPort.link !== 'up' || (nic.kind && nic.kind !== 'physical') ||
      !nic.collectedAt || nic.collectedAt !== hostDevice.hostDiscovery?.collectedAt ||
      hostDevice.hostDiscovery.failedAt || hostDevice.hostDiscovery.system?.virtual || nic.link !== 'up' ||
      nic.parent || nic.vlan || nic.wwpn || ![before, after].every(s => unique(s, source, hostDevice, hostPort))) {
    const shared = source && [before, after].some(s => s.owners.get(source)?.size > 1)
    return { ...(shared && { conflict: true }), reason: '无法唯一确认主机发包 MAC，请重新采集并检查共享地址。' }
  }
  if (nic.bond) return { reason: '主机聚合成员口无法独立核对发包 MAC。' }
  const prior = evidence(before, hostDevice, hostPort)
  const now = preflight ? prior : evidence(after, hostDevice, hostPort)
  if (nic.lldpIssue || nic.lldpNeighbor || prior.neighbor || now.neighbor) {
    return { reason: '主机端口有 LLDP 邻居记录，无法排除交换路径。' }
  }
  if (prior.unmapped || now.unmapped) return { reason: '交换机在聚合或未定位端口记录了主机 MAC。' }
  if (new Set([...prior.hits.keys(), ...now.hits.keys()]).size > 1) {
    return { conflict: true, reason: '主机 MAC 在交换机端口间漂移或出现在多口，不能定位。' }
  }
  if (now.hits.size) {
    const { sw, p } = now.hits.values().next().value
    const { neighbors, macs } = p.switchObserved
    // A different station or uplink can age out during the probe.
    const old = before.switches.find(d => d.id === sw.id).ports.find(port => port.id === p.id).switchObserved
    const candidate = p.link === 'up' && !neighbors.length && macs.length === 1 && macs[0] === source &&
      !old.neighbors.length && old.macs.every(mac => mac === source)
    const reason = prior.hits.size ? '交换机在探测前已学到主机 MAC' : '交换机在探测后新学到主机 MAC'
    return { reason: reason + (candidate ? '，仅作交换机口候选。' : '，不能确定唯一物理口。'),
      ...(candidate && { observedSwitch: id(sw, p) }) }
  }
  if (prior.hits.size) return { reason: '交换机在探测前已学到主机 MAC，探测后记录消失，不能确认直连。' }
  if (preflight) return { clear: true }
  const target = arrayPort?.observed
  if (!target?.collectedAt || !target.nic || arrayDevice?.kind !== 'array' ||
      target.collectedAt !== arrayDevice.discovery?.collectedAt ||
      arrayDevice.discovery.failedAt || observedState(target.linkStatus) !== 'up' || arrayPort.link !== 'up') {
    return { missingTarget: true, reason: '缺少可核对的阵列物理端口，不能确认直连。' }
  }
  for (const snapshot of [before, after]) {
    const seen = evidence(snapshot, arrayDevice, arrayPort)
    if (seen.neighbor) return { reason: '交换机 LLDP 邻居指向阵列物理口，不能确认直连。' }
    if (seen.hits.size || seen.unmapped) return { reason: '交换机记录了阵列 MAC，不能确认直连。' }
    const mac = target.mac || arrayPort.peerMac
    if (mac && !unique(snapshot, physicalMac(mac), arrayDevice, arrayPort)) {
      return { conflict: true, reason: '阵列 MAC 不唯一，无法确认接线。' }
    }
  }
  if (target.bond) return { reason: '阵列聚合成员口无法独立核对。' }
  return { clear: true }
}
