import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { processPresence } from '../acp-recovery.js'
import { portIdentity } from '../manual-slots.js'
import { environmentStorePath } from './environment.js'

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

function slotList(slots, ports) {
  if (!Array.isArray(slots)) fail('槽位列表格式有误')
  const available = new Set(ports.map(p => p.id))
  const assigned = new Set()
  const names = new Set()
  return slots.map(slot => {
    const name = text(slot?.name, '槽位名称', 48)
    const key = name.toLowerCase()
    if (names.has(key)) fail('槽位名称重复')
    names.add(key)
    const type = text(slot.type, '卡件型号', 64, false)
    if (!Array.isArray(slot.portIds)) fail('槽位端口列表格式有误')
    if (!slot.portIds.length && type) fail('空槽不能填写卡件型号')
    for (const id of slot.portIds) {
      if (!available.has(id)) fail('槽位引用了本设备不存在的端口')
      if (assigned.has(id)) fail('端口重复分配，每个端口只能属于一个槽位')
      assigned.add(id)
    }
    return { name, type, portIds: [...slot.portIds] }
  })
}

// Rebuild each record from allowed fields. Execution profiles and credentials
// are never copied into the device library or the topology API.
function deviceFields({ kind, model, address, ports, slots }) {
  if (!['host', 'array', 'switch'].includes(kind)) fail('设备类型无效')
  model = text(model, '设备型号', 128, false)
  address = text(address, '管理地址', 255, false)
  if (/[\s/@?#\\]/.test(address)) fail('管理地址只能填写 IP 或主机名')
  if (!Array.isArray(ports) || !ports.length) fail('每台设备至少需要一个端口')
  ports = namedList(ports, '端口', ({ link }) => {
    if (!['up', 'down', 'unknown'].includes(link)) fail('端口 Link 状态无效')
    return { link }
  })
  const device = { kind, model, address, ports }
  if (slots !== undefined) device.slots = slotList(slots, ports)
  return device
}

function networkFields({ deviceIds, links }, inventory) {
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
    return { a, b }
  })
  const reached = new Set([deviceIds[0]])
  for (const id of reached) {
    for (const other of neighbors.get(id)) reached.add(other)
  }
  if (reached.size !== neighbors.size) fail('请将所有设备连成一套组网')
  return { deviceIds: [...deviceIds], links: connections }
}

function snapshot(input) {
  const revision = input?.revision
  if (!Number.isSafeInteger(revision) || revision < 0) fail('接线数据版本无效')
  const devices = namedList(input.devices, '设备', deviceFields)
  const inventory = new Map(devices.map(d => [d.id, new Set(d.ports.map(p => p.id))]))
  const networks = namedList(input.networks, '组网', n => networkFields(n, inventory))
  return { revision, devices, networks }
}

// The same port can occur in several wiring plans. Its physical location stays
// fixed until all references to that device/port pair have been removed.
function wiredPorts({ devices, networks }) {
  const inventory = new Map(devices.map(d => [d.id, portIdentity(d)]))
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
  const old = wiredPorts(previous)
  for (const [key, identity] of wiredPorts(next)) {
    if (old.has(key) && old.get(key) !== identity) {
      fail('已接线的端口不能改名或移到其他槽位，请先移除相关接线')
    }
  }
}

export class ManualTopologyStore {
  constructor(file = path.join(path.dirname(environmentStorePath()), 'manual-topology.json')) {
    this.file = path.resolve(file)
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
      return snapshot(data)
    } catch (cause) {
      // An unreadable snapshot must never be treated as an empty library.
      throw new Error('接线文件格式有误', { cause })
    }
  }

  async save(input) {
    const next = snapshot(input)
    if (!Number.isSafeInteger(next.revision + 1)) fail('接线数据版本超出范围')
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
