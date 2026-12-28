import { doradoProfile } from './dorado-catalog.js'

export const isEmptyPort = status => /^(?:PORT_EMPTY|EMPTY_PORT|LINK_EMPTY|EMPTY|空口)$/i.test(String(status || '').trim())

// Presence and electrical link are different. Keep the raw firmware value
// on the observation; only the LED and legacy link fields use three states.
export function observedState(status) {
  if (isEmptyPort(status)) return 'empty'
  const value = String(status || '').trim().toUpperCase()
  return value === 'LINK_UP' ? 'up' : value === 'LINK_DOWN' ? 'down' : 'unknown'
}

export function inactivePort(status) {
  const state = observedState(status)
  return state === 'down' || state === 'empty'
}

export function stateLink(state) {
  return state === 'up' || state === 'down' ? state : 'unknown'
}

export function observedLink(status) {
  return stateLink(observedState(status))
}

const stateLabels = { up: 'UP', down: 'DOWN', unknown: '未知', empty: '空口', unreported: '未采集', stale: '本次未采到' }
export function portStateText(state) {
  return stateLabels[state] || '未知'
}

// Different unrecognized firmware values are not evidence of agreement.
function statusKey(status) {
  const state = observedState(status)
  return state === 'unknown' ? 'raw:' + String(status || '').trim().toUpperCase() : state
}

// These codes are advisory, never inputs for identifying a NIC or authorizing a probe.
const mappingLabels = {
  explicit: '本控 anytest show port 物理位置或 PortId',
  sysshowport: 'sysshowport 的 Name 与本控物理网卡名一致',
  mac: '本控独立物理网卡唯一 MAC',
  unsupported: '本控网卡查询命令不可用或不支持',
  failed: '本控网卡查询执行失败',
  format: '网卡查询回显未匹配已知物理口格式',
  conflict: '本控物理位置、PortId 或网卡信息冲突',
  missing: '系统物理网卡清单中没有对应接口',
  duplicate: '本控 MAC 不唯一',
  master: '上层接口类型未确认或信息冲突，无法独立探测',
  bond: 'Bond 成员可能共享 MAC，不能仅按 MAC 映射',
  ambiguous: '多个物理口指向同一系统网卡',
  unknown: '原因未确认',
}

export function validNicMapping(code, nic) {
  return typeof code === 'string' && Object.hasOwn(mappingLabels, code) &&
    Boolean(nic) === (code === 'explicit' || code === 'sysshowport' || code === 'mac')
}

export function arrayMappingText(device, observed) {
  const scan = device?.discovery
  const controller = observed?.slotPort?.[0]
  if (scan?.failedAt) return '本次采集失败，请重新采集'
  if (observed?.collectedAt && scan?.collectedAt && observed.collectedAt !== scan.collectedAt) return '本次未采到该端口'
  if (controller && scan?.controllers?.length && !scan.controllers.includes(controller)) {
    return '未登录 ' + controller + ' 控，请检查该控连接并重新采集'
  }
  if (validNicMapping(observed?.nicMapping, observed?.nic)) return mappingLabels[observed.nicMapping]
  return observed?.nic ? '来源未记录' : mappingLabels.unknown
}

// Unplaced observations do not have wire IDs yet. Count them only until placed.
export function pendingArrayPorts(device) {
  const pending = device.discovery?.unplaced
  if (!pending?.length) return []
  const seen = new Set(device.ports.map(p => p.observed?.slotPort))
  return pending.flatMap(group => group.ports || []).filter(p => {
    if (!p.slotPort || seen.has(p.slotPort)) return false
    seen.add(p.slotPort)
    return true
  })
}

// BoardID is local. A port list may also include remote controllers, so
// the port's own Slot-Port takes precedence over the source of the list.
function groupReports(reports, warnings) {
  const groups = new Map()
  const ports = new Map()
  let incomplete = reports.some(row => row.portCoverageIncomplete || row.ports?.incomplete)
  function group(controller, boardId) {
    const source = controller + boardId
    if (!groups.has(source)) groups.set(source, { source, ports: [] })
    return groups.get(source)
  }
  for (const report of reports) {
    for (const board of report.boards || []) {
      group(report.controller, board.boardId).card = board
    }
    for (const p of report.ports || []) {
      const key = p.slotPort
      const list = ports.get(key) || []
      list.push({ local: p.controller === report.controller, port: p })
      ports.set(key, list)
    }
  }
  for (const [key, list] of ports) {
    const local = list.find(row => row.local)
    const p = (local || list[0]).port
    const conflict = list.some(({ port }) => port.portId !== p.portId || statusKey(port.linkStatus) !== statusKey(p.linkStatus))
    if (conflict) {
      warnings.push(key + ' 在不同控制器的回显不一致，' + (local ? '采用本控结果。' : '本次暂不更新。'))
      if (!local) {
        if (list.some(({ port }) => !inactivePort(port.linkStatus))) incomplete = true
        continue
      }
    }
    // Do not splice a rejected controller's MAC into the local port identity.
    const macs = new Set((conflict ? [local] : list).map(row => row.port.mac).filter(Boolean))
    if (macs.size > 1) warnings.push(key + ' 在不同控制器的 MAC 不一致，跳过此端口的 MAC 匹配。')
    group(p.controller, p.boardId).ports.push({ slotPort: key, linkStatus: p.linkStatus,
      ...(p.positionOnly ? { positionOnly: true } : { portId: p.portId }),
      ...(local && validNicMapping(p.nicMapping, p.nic) && { nicMapping: p.nicMapping }),
      ...(local && p.nic && { nic: p.nic, ...(p.vrf && { vrf: p.vrf }), ...(p.bond && { bond: p.bond }), ...(p.lacp && { lacp: p.lacp }) }),
      ...(!p.positionOnly && macs.size === 1 && { mac: [...macs][0] }) })
  }
  for (const group of groups.values()) group.ports.sort((a, b) => portIndex(a) - portIndex(b))
  return { groups: [...groups.values()].sort((a, b) => a.source.localeCompare(b.source, 'en', { numeric: true })), incomplete }
}

const portIndex = p => Number(p.slotPort.split('-')[1])
export const slotIndex = (name, slot) => {
  const label = name.toLowerCase()
  const suffix = label.startsWith(slot.toLowerCase() + '.') ? label.slice(slot.length + 1) : label
  const match = /^p?(\d+)$/.exec(suffix)
  return match ? Number(match[1]) : null
}

// Offline presets describe possible configurations. A bare rate or the
// highest reported port index does not establish the size of a live board.
export function cardPortCount(card) {
  if (!card || card.portCountConflict) return 0
  const model = card.model || ''
  const counts = [...model.matchAll(/(?:^|[^\da-z])([1-9]\d{0,2})\s*[x×*]\s*\d+\s*G(?:E|b(?:it)?(?:ps|\/s)?)?(?!\d)/gi)]
    .map(match => Number(match[1]))
  if (counts.length > 1) return 0
  if (card.portCount !== undefined) counts.push(card.portCount)
  const n = counts[0]
  return Number.isInteger(n) && n > 0 && n <= 256 && counts.every(value => value === n) ? n : 0
}

// Only UI consumers call this projection. Missing positions have no SSH,
// PortId, NIC or wire identity. Their reserved IDs cannot pass namedList.
// Re-projecting an older saved inventory does not require a migration.
export function arrayDisplayDevice(device) {
  if (device?.kind !== 'array' || !device.discovery || !device.slots?.length) return device
  const byId = new Map(device.ports.map(p => [p.id, p]))
  const names = new Set(device.ports.map(p => p.name.toLowerCase()))
  let added = false
  const slots = device.slots.map(slot => {
    const count = cardPortCount(slot.observed)
    if (!count || slot.portIds.length >= count) return slot
    const positions = new Map()
    for (const id of slot.portIds) {
      const port = byId.get(id)
      if (!port) return slot
      const index = port.observed ? portIndex(port.observed) : slotIndex(port.name, slot.name)
      if (index === null || index >= count || positions.has(index)) return slot
      positions.set(index, id)
    }
    const portIds = []
    for (let index = 0; index < count; index++) {
      let id = positions.get(index)
      if (!id) {
        const name = slot.name + '.P' + index
        if (names.has(name.toLowerCase())) continue
        id = ':position:' + name
        byId.set(id, { id, name, link: 'unknown', displayOnly: true })
        names.add(name.toLowerCase())
        added = true
      }
      portIds.push(id)
    }
    return { ...slot, portIds }
  })
  if (!added) return device
  const order = new Set(slots.flatMap(slot => slot.portIds))
  const ports = [...order].map(id => byId.get(id)).filter(Boolean)
  ports.push(...device.ports.filter(p => !order.has(p.id)))
  return { ...device, slots, ports }
}

// A matrix bay can only be reused after it was assigned explicitly. No
// relationship between A/B/C/D numbering and the H/L silk screen is assumed.
function previousSource(slot, byId) {
  if (slot.observed) return slot.observed.controller + slot.observed.boardId
  for (const id of slot.portIds) {
    const observed = byId.get(id)?.observed
    if (observed) return observed.slotPort.split('-')[0]
  }
}

function applyGroups(device, groups, target, makeId, warnings) {
  const { collectedAt } = device.discovery
  let incomplete = device.discovery.portCoverageIncomplete
  const byId = new Map(device.ports.map(p => [p.id, p]))
  const names = new Set(device.ports.map(p => p.name.toLowerCase()))
  const slots = new Map(device.slots.map(s => [s.name, s]))
  const unplaced = []
  for (const { source, card, ports } of groups) {
    const slot = slots.get(target(source))
    if (!slot) {
      unplaced.push({ source, ...(card && { card }), ports })
      continue
    }
    const ids = [...slot.portIds]
    const matches = new Map()
    for (const id of ids) {
      const port = byId.get(id)
      const index = port.observed ? portIndex(port.observed) : slotIndex(port.name, slot.name)
      if (index !== null) matches.set(index, matches.has(index) ? null : port)
    }
    for (const p of ports) {
      const index = portIndex(p)
      const previous = matches.get(index)
      const name = slot.name + '.P' + index
      if (previous === null || (!previous && names.has(name.toLowerCase()))) {
        warnings.push(name + ' 对应的原有端口不唯一或未分槽，已保留原记录。')
        if (!inactivePort(p.linkStatus)) incomplete = true
        continue
      }
      const port = previous || { id: makeId(), name }
      if (!previous) {
        ids.push(port.id)
        names.add(name.toLowerCase())
      }
      byId.set(port.id, { ...port, link: observedLink(p.linkStatus), observed: { ...p, collectedAt } })
    }
    const position = id => {
      const port = byId.get(id)
      return port.observed ? portIndex(port.observed) : slotIndex(port.name, slot.name) ?? Infinity
    }
    ids.sort((a, b) => position(a) - position(b))
    const next = { ...slot, portIds: ids }
    if (card) {
      next.observed = { ...card, controller: source[0], collectedAt }
      next.type = card.model || ''
    }
    slots.set(slot.name, next)
  }
  return {
    ...device, ports: [...byId.values()], slots: [...slots.values()],
    discovery: { ...device.discovery, unplaced, ...(incomplete && { portCoverageIncomplete: true }) },
  }
}

const createId = () => globalThis.crypto.randomUUID()

export function mergeDorado(device, result, profiles, makeId = createId) {
  const model = doradoProfile(device)
  if (!model) throw new Error('请先选择 Dorado 机型。')
  if (!result?.reports?.length || !result.collectedAt) throw new Error('未收到卡件或端口数据，已保留原有记录。')
  const warnings = [...(result.warnings || [])]
  const controllers = result.reports.map(row => row.controller).sort()
  const { groups, incomplete } = groupReports(result.reports, warnings)
  if (!groups.length) throw new Error('没有可确认的卡件或端口位置，已保留原有记录。')
  const matrix = model.layout === 'matrix'
  const byId = new Map(device.ports.map(p => [p.id, p]))
  const mapped = new Map(device.slots.map(s => [previousSource(s, byId), s.name]))
  const target = source => matrix ? mapped.get(source) : source[0] + '.IOM' + source.slice(1)
  // Profiles stay in the chosen order. A sorted list of responding controllers
  // is not an SSH mapping, especially if one controller did not respond.
  const owners = new Map(result.reports.map(row => [row.profileId, row.controller]))
  const discovery = {
    collectedAt: result.collectedAt, controllers,
    ...(incomplete && { portCoverageIncomplete: true }),
    profiles: profiles.map(({ id, ip }) => ({ id, ip, ...(owners.has(id) && { controller: owners.get(id) }) })),
  }
  // Preserve existing socket identities and wiring when a command is partial,
  // a controller is offline or the card was removed. Never keep a stale green LED.
  const ports = device.ports.map(p => p.observed ? { ...p, link: 'unknown' } : p)
  const draft = { ...device, address: device.address?.trim() || profiles[0].ip, discovery, ports }
  const next = applyGroups(draft, groups, target, makeId, warnings)
  const stale = next.ports.filter(p => p.observed && p.observed.collectedAt !== discovery.collectedAt)
  if (stale.length) warnings.push(stale.length + ' 个历史端口本次未确认，已保留接线，灯态为未知。')
  return { device: next, warnings }
}

export function placeDoradoGroup(device, source, name, makeId = createId) {
  const slot = device.slots.find(s => s.name === name)
  const pending = device.discovery.unplaced
  const group = pending.find(item => item.source === source)
  if (doradoProfile(device)?.layout !== 'matrix' || !slot || !group) throw new Error('请选择有效的 H/L 槽位。')
  const ports = new Map(device.ports.map(p => [p.id, p]))
  if (previousSource(slot, ports)) throw new Error('此位置已绑定其他槽位。')
  const warnings = []
  const next = applyGroups(device, [group], () => name, makeId, warnings)
  if (warnings.length) throw new Error(warnings[0])
  next.discovery.unplaced = pending.filter(item => item.source !== source)
  return next
}

export function scanDorado(request, device, profiles, signal) {
  if (!profiles?.length) throw new Error('请选择阵列管理连接。')
  if (device.address?.trim() && !profiles.some(p => p.ip === device.address.trim())) {
    throw new Error('所选连接中需包含设备的管理地址。')
  }
  return request('/api/pangea-companion/environments', {
    method: 'POST', body: JSON.stringify({ action: 'collect_dorado', profiles: profiles.map(({ id, ip }) => ({ id, ip })) }), signal,
  }).then(result => mergeDorado(device, result, profiles))
}
