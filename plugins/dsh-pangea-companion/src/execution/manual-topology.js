import { physicalMac, switchPortKey } from '../switch-discovery.js'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { processPresence } from '../acp-recovery.js'
import { doradoProfile } from '../dorado-catalog.js'
import { inactivePort, observedLink, slotIndex, validNicMapping } from '../dorado-discovery.js'
import { portIdentity } from '../manual-slots.js'
import { isPhysicalNicName } from './array-nics.js'
import { normalizeLacp } from './lacp.js'
import { switchDetails } from './switch-details.js'
import { normalizeHostFields } from './host-topology.js'
import { environmentStorePath } from './environment.js'
import { WireHistory } from './wire-history.js'

const writes = new Set()
const conflict = '接线数据已变更或正在保存，请刷新后重试'

function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

function text(value, label, max = 96, required = true) {
  if (value === undefined && !required) return ''
  if (typeof value !== 'string' || (required && !value.trim())) fail(label + '不能为空')
  const cleaned = value.trim()
  if (cleaned.length > max || /[\x00-\x1f\x7f]/.test(cleaned)) fail(label + '过长或含有控制字符')
  return cleaned
}

function namedList(items, label, fields) {
  if (!Array.isArray(items)) fail(label + '列表格式有误')
  const ids = new Set()
  const names = new Set()
  return items.map(item => {
    const id = item?.id
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(id)) fail(label + '标识无效')
    if (ids.has(id)) fail(label + '标识重复')
    ids.add(id)
    const name = text(item.name, label + '名称')
    const key = name.toLowerCase()
    if (names.has(key)) fail(label + '名称重复')
    names.add(key)
    return { id, name, ...fields(item) }
  })
}

function scanTime(value) {
  const at = text(value, '采集时间', 40)
  if (!/^\d{4}-\d\d-\d\dT/.test(at) || !Number.isFinite(Date.parse(at))) fail('采集时间无效')
  return at
}

function scannedCard(row) {
  if (!Number.isSafeInteger(row?.boardId) || row.boardId < 0) fail('采集卡件 BoardID 无效')
  const { portCount, portCountConflict } = row
  if (portCountConflict !== undefined && typeof portCountConflict !== 'boolean') fail('卡件端口数量冲突标识无效')
  if (portCount !== undefined && (!Number.isInteger(portCount) || portCount < 1 || portCount > 256)) fail('卡件端口数无效')
  return {
    boardId: row.boardId, ...(portCountConflict ? { portCountConflict: true } : portCount && { portCount }),
    model: text(row.model, '采集卡件型号', 128, false),
    runningState: text(row.runningState, '卡件运行状态', 64, false),
    healthState: text(row.healthState, '卡件健康状态', 64, false),
  }
}

function scannedLocation(value) {
  const slotPort = text(value, 'Slot-Port', 48)
  const match = /^[A-D](0|[1-9]\d*)-(0|[1-9]\d*)$/.exec(slotPort)
  if (!match || !Number.isSafeInteger(Number(match[1])) || !Number.isSafeInteger(Number(match[2]))) fail('Slot-Port 无效')
  return slotPort
}

function scannedPort(row) {
  const slotPort = scannedLocation(row?.slotPort)
  if (row.positionOnly === true) {
    const linkStatus = text(row.linkStatus, '端口链路状态', 64)
    if (row.portId || row.nic || row.mac || row.reportedName || row.ifconfigMac || row.bond || row.vrf || row.lacp ||
        !inactivePort(linkStatus)) fail('未分配 PortId 的端口状态无效')
    return { slotPort, positionOnly: true, linkStatus }
  }
  const portId = text(row.portId, 'PortId', 96)
  if (!/^[a-z\d][a-z\d_.-]*$/i.test(portId) || /^(?:null|none|unknown|undefined)$/i.test(portId)) fail('PortId 无效')
  const nic = text(row.nic, '物理网卡名', 15, false)
  const reportedName = text(row.reportedName, '端口回显 Name', 15, false)
  if (reportedName && !isPhysicalNicName(reportedName)) fail('端口回显 Name 无效')
  const ifconfigMac = physicalMac(row.ifconfigMac)
  if (row.ifconfigMac !== undefined && (!ifconfigMac || !(reportedName || nic) || row.bond ||
      (row.mac && physicalMac(row.mac) !== ifconfigMac))) fail('端口补采 MAC 无效')
  const nicMapping = row.nicMapping
  if (nicMapping !== undefined && !validNicMapping(nicMapping, nic)) fail('网卡映射来源或原因无效')
  const bond = text(row.bond, '聚合接口', 15, false)
  const vrf = text(row.vrf, 'VRF 接口', 15, false)
  if (vrf && (!nic || bond || row.lacp)) fail('阵列 VRF 物理口归属冲突')
  if ([nic, bond, vrf].some(s => s && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(s))) fail('阵列接口名无效')
  const lacp = nic && bond && row.lacp?.bond === bond && normalizeLacp(row.lacp)
  return { slotPort, portId, ...(reportedName && { reportedName }), ...(ifconfigMac && { ifconfigMac }),
    ...(nic && { nic }), ...(nicMapping && { nicMapping }), ...(vrf && { vrf }), ...(bond && { bond }), ...(lacp && { lacp }),
    ...(physicalMac(row.mac) && { mac: physicalMac(row.mac) }), linkStatus: text(row.linkStatus, '端口链路状态', 64, false) }
}

function controllerId(id) {
  if (!['A', 'B', 'C', 'D'].includes(id)) fail('采集控制器无效')
  return id
}

function discoveryFields(data) {
  const collectedAt = scanTime(data?.collectedAt)
  if (!Array.isArray(data.controllers) || !data.controllers.length ||
      new Set(data.controllers).size !== data.controllers.length) fail('采集控制器列表无效')
  const controllers = data.controllers.map(controllerId)
  if (!Array.isArray(data.profiles) || data.profiles.length < controllers.length || data.profiles.length > 4) fail('采集连接列表无效')
  const profiles = data.profiles.map(p => {
    const id = text(p?.id, '管理连接标识', 255)
    const ip = text(p?.ip, '采集地址', 255)
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || /[\s/@?#\\]/.test(ip)) fail('采集连接无效')
    if (p.controller == null) return { id, ip }
    const controller = controllerId(p.controller)
    if (!controllers.includes(controller)) fail('采集连接与控制器记录不匹配')
    return { id, ip, controller }
  })
  const bound = profiles.map(p => p.controller).filter(Boolean)
  if (new Set(bound).size !== bound.length) fail('控制器连接重复')
  if (new Set(profiles.map(p => p.id)).size !== profiles.length) fail('采集连接重复')
  if (!Array.isArray(data.unplaced)) fail('待映射槽位列表无效')
  const unplaced = data.unplaced.map(group => {
    const source = text(group?.source, '待映射槽位', 24)
    if (!/^[A-D](0|[1-9]\d*)$/.test(source) || !Array.isArray(group.ports)) fail('待映射槽位无效')
    const ports = group.ports.map(scannedPort)
    const card = group.card === undefined ? null : scannedCard(group.card)
    if (card && (!controllers.includes(source[0]) || source !== source[0] + card.boardId)) fail('待映射卡件与槽位不匹配')
    if ((!card && !ports.length) || ports.some(p => !p.slotPort.startsWith(source + '-')) ||
        new Set(ports.map(p => p.slotPort)).size !== ports.length) fail('待映射端口与槽位不匹配')
    return { source, ...(card && { card }), ports }
  })
  if (data.portCoverageIncomplete !== undefined && typeof data.portCoverageIncomplete !== 'boolean') fail('端口覆盖标识无效')
  // Keep only counts and normalized observations; raw SSH text never goes to disk.
  const extra = {}
  const count = value => {
    if (!Number.isSafeInteger(value) || value < 0) fail('端口采集计数无效')
    return value
  }
  if (data.disputed !== undefined) extra.disputed = count(data.disputed)
  if (data.portReports !== undefined) {
    if (!Array.isArray(data.portReports)) fail('端口采集统计无效')
    const remaining = new Set(controllers)
    extra.portReports = data.portReports.map(r => {
      if (!remaining.delete(r?.controller)) fail('端口采集统计控制器重复或无效')
      const read = count(r.read), parsed = count(r.parsed), invalid = count(r.invalid), conflicts = count(r.conflicts)
      if (parsed + invalid + conflicts > read) fail('端口采集统计不一致')
      const report = { controller: r.controller, read, parsed, invalid, conflicts }
      if (Array.isArray(r.unparsedDownSlots) && r.unparsedDownSlots.length) {
        report.unparsedDownSlots = [...new Set(r.unparsedDownSlots.map(scannedLocation))]
      }
      return report
    })
  }
  if (data.unresolvedPorts !== undefined) {
    if (!Array.isArray(data.unresolvedPorts)) fail('待核对端口列表无效')
    extra.unresolvedPorts = data.unresolvedPorts.map(scannedPort)
    if (extra.unresolvedPorts.some(port => !inactivePort(port.linkStatus))) extra.portCoverageIncomplete = true
  }
  return { collectedAt, controllers, profiles, unplaced, ...extra, ...(data.failedAt && { failedAt: scanTime(data.failedAt) }),
    ...(data.portCoverageIncomplete && { portCoverageIncomplete: true }) }
}

// A physical source can only occupy one bay. H/L bays have no inferred
// controller, so all observations in a manually mapped bay must agree.
function checkDiscovery(device, profile) {
  const { controllers, collectedAt, unplaced } = device.discovery
  const sources = new Set(unplaced.map(g => g.source))
  if (sources.size !== unplaced.length) fail('待映射槽位重复')
  const pending = new Map(device.ports.filter(p => p.observed).map(p => [p.id, p]))
  for (const slot of device.slots) {
    const card = slot.observed
    if (card?.collectedAt === collectedAt && !controllers.includes(card.controller)) fail('卡件所属控制器本次未采集')
    let source = card && card.controller + card.boardId
    const names = new Set()
    for (const id of slot.portIds) {
      const port = pending.get(id)
      if (!port) continue
      pending.delete(id)
      const { slotPort } = port.observed
      const [location, index] = slotPort.split('-')
      source ||= location
      if (source !== location || names.has(slotPort) || slotIndex(port.name, slot.name) !== Number(index)) {
        fail('采集端口与物理槽位或端口编号不匹配')
      }
      names.add(slotPort)
    }
    if (!source) continue
    if (profile.layout !== 'matrix' && slot.name !== source[0] + '.IOM' + source.slice(1)) fail('采集位置与机型槽位不匹配')
    if (sources.has(source)) fail('同一采集位置不能重复映射')
    sources.add(source)
  }
  if (pending.size) fail('采集端口必须属于对应槽位')
  const reported = new Set(device.ports.filter(p => p.observed?.collectedAt === collectedAt).map(p => p.observed.slotPort))
  for (const p of device.discovery.unresolvedPorts || []) {
    const owner = p.slotPort.split('-')[0]
    // A model-defined bay still exists when intfboardallinfo failed and
    // all returned ports for the bay have conflicting historical owners.
    const known = sources.has(owner) || (profile.layout !== 'matrix' &&
      device.slots.some(slot => slot.name === owner[0] + '.IOM' + owner.slice(1)))
    if (!known || unplaced.some(g => g.source === owner) || reported.has(p.slotPort)) fail('待核对端口位置重复或与卡件不符')
    reported.add(p.slotPort)
  }
}

function slotList(slots, ports, discovery) {
  if (!Array.isArray(slots)) fail('槽位列表格式有误')
  const available = new Set(ports.map(p => p.id))
  const assigned = new Set()
  const names = new Set()
  return slots.map(slot => {
    const name = text(slot?.name, '槽位名称', 48)
    const key = name.toLowerCase()
    if (names.has(key)) fail('槽位名称重复')
    names.add(key)
    const observed = discovery && slot.observed !== undefined ? {
      ...scannedCard(slot.observed), controller: controllerId(slot.observed.controller), collectedAt: scanTime(slot.observed.collectedAt),
    } : null
    const type = text(slot.type, '卡件型号', observed ? 128 : 64, false)
    if (observed && type !== observed.model) fail('卡件型号与采集结果不一致')
    if (!Array.isArray(slot.portIds)) fail('槽位端口列表格式有误')
    if (!slot.portIds.length && type && !observed) fail('空槽不能填写卡件型号')
    for (const id of slot.portIds) {
      if (!available.has(id)) fail('槽位引用了本设备不存在的端口')
      if (assigned.has(id)) fail('端口重复分配，每个端口只能属于一个槽位')
      assigned.add(id)
    }
    return { name, type, portIds: [...slot.portIds], ...(observed && { observed }) }
  })
}

function switchFields(data, kind, address) {
  const id = text(data?.profile?.id, '交换机连接标识')
  const ip = text(data?.profile?.ip, '交换机地址', 255)
  if (kind !== 'switch' || ip !== address || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) fail('交换机连接已变更，请重新采集')
  const scan = { profile: { id, ip }, collectedAt: scanTime(data.collectedAt) }
  if (data.local) scan.local = { chassisId: text(data.local.chassisId, '交换机机箱 ID', 255, false),
    systemName: text(data.local.systemName, '交换机系统名称', 255, false) }
  if (data.failedAt) scan.failedAt = scanTime(data.failedAt)
  if (Array.isArray(data.warnings)) scan.warnings = data.warnings.map(w => text(w, '采集提示', 512, false))
  return scan
}

function switchPort(row, name, scan) {
  if (!row) return { link: 'unknown' }
  if (!['up', 'down', 'unknown'].includes(row.link) || typeof row.name !== 'string' ||
    switchPortKey(row.name) !== switchPortKey(name) || !Array.isArray(row.neighbors) || !Array.isArray(row.macs)) {
    fail('交换机端口记录无效，请重新采集')
  }
  const collectedAt = scanTime(row.collectedAt)
  const neighbors = row.neighbors.map(n => Object.fromEntries(['systemName', 'chassisId', 'portId', 'portDescription']
    .map(key => [key, text(n?.[key], 'LLDP 邻居字段', 256, false)])))
  const macs = [...new Set(row.macs.map(physicalMac).filter(Boolean))]
  return { link: !scan.failedAt && collectedAt === scan.collectedAt ? row.link : 'unknown',
    switchObserved: { name: text(row.name, '交换机物理口'), ...switchDetails(row),
      ...(row.localPortId && { localPortId: text(row.localPortId, '交换机端口标识', 255) }), link: row.link, collectedAt, neighbors, macs } }
}

function peerFields(kind, mac, port) {
  if (kind === 'switch') return {}
  const result = {}
  if (mac) {
    result.peerMac = physicalMac(mac)
    if (!result.peerMac) fail('请检查物理口的 MAC 地址')
  }
  if (port) result.peerPortId = text(port, 'LLDP 端口标识', 255)
  return result
}

// Rebuild each record from allowed fields. Execution profiles and credentials
// are never copied into the device library or the topology API.
function deviceFields({ kind, model, address, ports, slots, discovery, hostDiscovery, switchDiscovery, connectionIds }) {
  if (!['host', 'array', 'switch'].includes(kind)) fail('设备类型无效')
  model = text(model, '设备型号', 128, false)
  address = text(address, '管理地址', 255, false)
  if (/[\s/@?#\\]/.test(address)) fail('管理地址只能填写 IP 或主机名')
  if (!Array.isArray(ports)) fail('每台设备至少需要一个端口')
  const profile = doradoProfile({ kind, model, slots })
  if (discovery !== undefined) {
    if (!profile) fail('仅已选 Dorado 机型可保存采集记录')
    discovery = discoveryFields(discovery)
  }
  const host = normalizeHostFields({ kind, hostDiscovery, ports })
  const sw = switchDiscovery !== undefined ? switchFields(switchDiscovery, kind, address) : null
  ports = namedList(host.ports, '端口', ({ name, link, observed, hostObserved, hostPlacement, switchObserved, peerMac, peerPortId }) => {
    if (sw) return switchPort(switchObserved, name, sw)
    const peer = peerFields(kind, peerMac, peerPortId)
    if (discovery && observed !== undefined) {
      const row = { ...scannedPort(observed), collectedAt: scanTime(observed.collectedAt) }
      return { ...peer, link: !discovery.failedAt && row.collectedAt === discovery.collectedAt ? observedLink(row.linkStatus) : 'unknown', observed: row }
    }
    if (!['up', 'down', 'unknown'].includes(link)) fail('端口 Link 状态无效')
    return { link, ...peer, ...(hostObserved && { hostObserved }), ...(hostPlacement && { hostPlacement }) }
  })
  const device = { kind, model, address, ports }
  if (sw) device.switchDiscovery = sw
  if (host.hostDiscovery) device.hostDiscovery = host.hostDiscovery
  if (slots !== undefined) device.slots = slotList(slots, ports, discovery)
  if (discovery) {
    device.discovery = discovery
    checkDiscovery(device, profile)
  }
  if (connectionIds !== undefined) {
    if (!Array.isArray(connectionIds) || connectionIds.length > (kind === 'array' ? 4 : 1) ||
        new Set(connectionIds).size !== connectionIds.length ||
        connectionIds.some(id => typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,254}$/i.test(id))) fail('设备连接标识无效或重复')
    const used = discovery?.profiles || [sw?.profile || host.hostDiscovery?.profile].filter(Boolean)
    if (used.some(p => !connectionIds.includes(p.id))) fail('设备连接与采集来源不一致，请重新采集或转为手动维护')
    device.connectionIds = [...connectionIds]
  }
  if (!ports.length && !device.connectionIds?.length && !doradoProfile(device) && !host.hostDiscovery?.cards?.length) fail('每台设备至少需要一个端口')
  return device
}

function networkFields({ deviceIds, links, service_topology, stimulus_playbook }, inventory) {
  if (!Array.isArray(deviceIds) || deviceIds.length < 2) fail('组网至少需要两台设备')
  const neighbors = new Map()
  for (const id of deviceIds) {
    if (!inventory.has(id)) fail('组网中的设备不存在')
    if (neighbors.has(id)) fail('组网设备重复')
    neighbors.set(id, new Set())
  }
  if (!Array.isArray(links) || !links.length) fail('请先连接设备端口')
  const used = new Set()
  function endpoint(value) {
    const { deviceId, portId } = value ?? {}
    if (!neighbors.has(deviceId)) fail('接线的设备不在该组网中')
    if (!inventory.get(deviceId).has(portId)) fail('接线的端口不存在')
    const key = deviceId + ':' + portId
    if (used.has(key)) fail('同一组网中，一个端口只能接一条线')
    used.add(key)
    return { deviceId, portId }
  }
  const connections = links.map(line => {
    const a = endpoint(line?.a)
    const b = endpoint(line?.b)
    if (a.deviceId === b.deviceId) fail('不能连接同一台设备的两个端口')
    neighbors.get(a.deviceId).add(b.deviceId)
    neighbors.get(b.deviceId).add(a.deviceId)
    const label = text(line.label, '业务标签', 48, false)
    const note = text(line.note, '接线备注', 160, false)
    return { a, b, ...(label && { label }), ...(note && { note }) }
  })
  const reached = new Set([deviceIds[0]])
  for (const id of reached) {
    for (const other of neighbors.get(id)) reached.add(other)
  }
  if (reached.size !== neighbors.size) fail('请将所有设备连成一套组网')
  const settings = {}
  for (const [key, value] of Object.entries({ service_topology, stimulus_playbook })) {
    if (value === undefined) continue
    if (typeof value !== 'string' || value.length > 16384 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) fail('组网核验设置格式有误或过长')
    if (value.trim()) settings[key] = value.trim()
  }
  return { deviceIds: [...deviceIds], links: connections, ...settings }
}

export function topologySnapshot(input) {
  const revision = input?.revision
  if (!Number.isSafeInteger(revision) || revision < 0) fail('接线数据版本无效')
  const devices = namedList(input.devices, '设备', deviceFields)
  const inventory = new Map(devices.map(d => [d.id, new Set(d.ports.map(p => p.id))]))
  const networks = namedList(input.networks, '组网', n => networkFields(n, inventory))
  return { revision, devices, networks }
}

// Bindings are independent of names, inventory timestamps and wire revisions.
// A detach followed by an identical attach must not revive an old grant.
function bindingIdentities(devices) {
  const result = new Map()
  for (const d of devices) {
    const sources = d.discovery?.profiles || [d.hostDiscovery?.profile || d.switchDiscovery?.profile].filter(Boolean)
    for (const id of d.connectionIds ?? sources.map(p => p.id)) {
      const key = d.kind + ':' + id
      const ctrl = sources.find(p => p.id === id)?.controller || ''
      const entries = result.get(key) || []
      entries.push(d.id + ':' + ctrl)
      result.set(key, entries)
    }
  }
  for (const [key, entries] of result) result.set(key, entries.sort().join(','))
  return result
}

function advanceBindingRevisions(previous, next) {
  const before = bindingIdentities(previous.devices)
  const after = bindingIdentities(next.devices)
  const revisions = { ...previous.bindingRevisions }
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(key) !== after.get(key)) revisions[key] = next.revision + 1
  }
  if (Object.keys(revisions).length) next.bindingRevisions = revisions
}

// The same port can occur in several wiring plans. Its physical location stays
// fixed until all references to that device/port pair have been removed.
function wiredPorts(networks, inventory) {
  const wired = new Map()
  for (const network of networks) {
    for (const { a, b } of network.links) {
      for (const { deviceId, portId } of [a, b]) {
        wired.set(deviceId + ':' + portId, inventory.get(deviceId).get(portId))
      }
    }
  }
  return wired
}

function protectWiring(previous, next) {
  if (!previous.networks.length || !next.networks.length) return
  const prior = new Map(previous.devices.map(d => [d.id, portIdentity(d)]))
  const current = new Map(next.devices.map(d => [d.id, portIdentity(d, prior.get(d.id))]))
  const old = wiredPorts(previous.networks, prior)
  for (const [key, identity] of wiredPorts(next.networks, current)) {
    if (old.has(key) && old.get(key) !== identity) {
      fail('已接线的端口不能改名或移到其他槽位，请先移除相关接线')
    }
  }
}

export class ManualTopologyStore {
  #history = new WireHistory()

  constructor(file = path.join(path.dirname(environmentStorePath()), 'manual-topology.json')) {
    this.file = path.resolve(file)
  }

  recordObservation(input, result) {
    this.#history.record(input, result)
  }

  async read() {
    let raw
    try {
      raw = await readFile(this.file, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') return { revision: 0, devices: [], networks: [] }
      throw error
    }
    try {
      const data = JSON.parse(raw)
      if (data?.version !== 1) throw new Error('unsupported topology version')
      const snapshot = topologySnapshot(data)
      if (data.bindingRevisions !== undefined) {
        const revisions = data.bindingRevisions
        if (!revisions || typeof revisions !== 'object' || Array.isArray(revisions) ||
            Object.entries(revisions).some(([key, n]) => !/^(host|array|switch):[a-z0-9][a-z0-9._-]{0,254}$/i.test(key) ||
              !Number.isSafeInteger(n) || n < 1 || n > snapshot.revision)) throw new Error('设备连接修订号无效')
        snapshot.bindingRevisions = revisions
      }
      return this.#history.project(snapshot, data)
    } catch (cause) {
      // An unreadable snapshot must never be treated as an empty library.
      throw new Error('接线文件格式有误', { cause })
    }
  }

  async save(input) {
    const next = topologySnapshot(input)
    if (!Number.isSafeInteger(next.revision + 1)) fail('接线数据版本超出范围')
    // Build provenance from server records only. The revision is rechecked
    // under the cross-process writer claim before publishing this snapshot.
    const baseline = await this.read()
    if (baseline.revision !== next.revision) fail(conflict, 409)
    advanceBindingRevisions(baseline, next)
    if (next.networks.length) this.#history.project(next, baseline, deviceFields)
    const body = JSON.stringify({ version: 1, ...next, revision: next.revision + 1 })
    // Keep the canonical form small enough to send back in one edit request.
    if (Buffer.byteLength(body) > 1024 * 1024) fail('接线数据过大')
    if (writes.has(this.file)) fail(conflict, 409)
    const directory = path.dirname(this.file)
    const prefix = path.basename(this.file) + '.'
    const pending = prefix + process.pid + '.' + randomUUID() + '.tmp'
    const temp = path.join(directory, pending)
    writes.add(this.file)
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(temp, body + '\n', { flag: 'wx', mode: 0o600, flush: true })
      // The staged file doubles as a writer claim across host processes. Check
      // peers *before* the revision. A peer whose claim vanished by rename has
      // already published its revision. Never clear another live writer's file.
      for (const name of await readdir(directory)) {
        if (name === pending || !name.startsWith(prefix)) continue
        const owner = /^(\d+)\.[a-f0-9-]{36}\.tmp$/.exec(name.slice(prefix.length))
        if (!owner) continue
        if (processPresence(Number(owner[1])) !== 'absent') fail(conflict, 409)
      }
      const previous = await this.read()
      if (previous.revision !== next.revision) fail(conflict, 409)
      protectWiring(previous, next)
      await rename(temp, this.file)
      return { ...next, revision: next.revision + 1 }
    } catch (error) {
      if (error.code !== 'EEXIST') await unlink(temp).catch(() => {})
      throw error
    } finally {
      writes.delete(this.file)
    }
  }
}
