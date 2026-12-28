import { isEmptyPort } from '../dorado-discovery.js'
import { physicalMac } from '../switch-discovery.js'
import { isPhysicalNicName } from './array-nics.js'

// Decode only the explicit controller, board and port fields. A No001 prefix
// delimits a record, and is never an address. Diagnostics omit raw SSH output.
function lines(text) {
  return (typeof text === 'string' ? text : '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r\n?|\n/)
}

export function parseController(text) {
  const slots = new Set()
  for (const line of lines(text)) {
    for (const match of line.matchAll(/\bSlot\s+ID\s*(?:is\b|[:=])\s*([^\s,;]+)/gi)) {
      slots.add(match[1].replace(/\.$/, ''))
    }
  }
  if (slots.size !== 1 || !/^[0-3]$/.test([...slots][0])) {
    throw new Error('无法从 /proc/osp/bsp 的 Slot ID 唯一确认本控（0 至 3）')
  }
  return 'ABCD'[Number([...slots][0])]
}

const boardKeys = ['boardid', 'model', 'runningstate', 'healthstate', 'portcount', 'portnum', 'portnumber']
const portKeys = ['portid', 'slotport', 'linkstatus', 'card', 'name', 'mac', 'macaddr', 'macaddress']
const keyOf = word => word.toLowerCase().replace(/[-_\s]/g, '')
// Bare Name and CARD are port labels, but may be part of a board's model.
const commonLabels = /(?:board|port)[-_ ]?id|slot[-_ ]?port|link[-_ ]?status|mac(?:[-_ ]?addr(?:ess)?)?|model|(?:running|health)[-_ ]?state/
const fields = labels => new RegExp(String.raw`(?:^|[\s,;|])(${labels}|[a-z]\w*(?=\s*[:=：]))\b\s*(?:[:=：]\s*)?`, 'gi')
const boardField = fields(commonLabels.source + '|port[-_ ]?(?:count|num(?:ber)?)')
const portField = fields(commonLabels.source + '|card|name')

function cells(line, delimiter) {
  return line.replace(/^\||\|$/g, '').trim().split(delimiter).map(s => s.trim())
}

function tableHeader(line, keys) {
  if (/[:=：]|\b(?:[A-D]\d+-\d+|\d+|0x[\da-f]+)\b/i.test(line)) return null
  for (const delimiter of line.includes('|') ? [/\|/] : [/\t+| {2,}/, /\s+/]) {
    const names = cells(line, delimiter).map(keyOf)
    if (names.includes(keys[0]) && names.includes(keys[1])) return { names, delimiter }
  }
  return null
}

// Accept labelled blocks, single-line key/value records and column tables.
// Never infer columns by position when the header is missing.
function* records(text, keys) {
  const field = keys === portKeys ? portField : boardField
  let table = null
  let row = {}
  let prefix = ''
  for (const raw of lines(text)) {
    const line = raw.trim()
    if (!line) continue
    if (/^[-=+|\s]{3,}$/.test(line)) {
      if (Object.keys(row).length) yield row
      row = {}
      prefix = ''
      continue
    }
    const header = tableHeader(line, keys)
    if (header) {
      if (Object.keys(row).length) yield row
      row = {}
      prefix = ''
      table = header
      continue
    }
    // Other columns can contain a MAC, WWN or IPv6 address. Only a
    // labelled field, not any colon in a data row, ends table mode.
    if (table && !/^(?:No\d+\s+)?(?:(?:board|port)[-_ ]?id|slot[-_ ]?port|link[-_ ]?status|card|name|model|(?:running|health)[-_ ]?state)\s*[:=：]/i.test(line)) {
      const { names, delimiter } = table
      let values = cells(line, delimiter)
      if (values.length !== names.length && !line.includes('|')) values = cells(line, /\s+/)
      if (values.length === names.length - 1) {
        // Whitespace collapses an empty Name before a recognizable link state.
        const i = names.indexOf('name')
        if (i >= 0 && names[i + 1] === 'linkstatus' && /^(?:LINK_(?:UP|DOWN|EMPTY)|EMPTY|PORT_EMPTY)$/i.test(values[i])) values.splice(i, 0, '')
        else if (['linkstatus', 'name'].includes(names.at(-1))) values.push('')
      }
      if (values.length === names.length) {
        yield Object.fromEntries(names.flatMap((name, i) => keys.includes(name) ? [[name, values[i]]] : []))
      } else if (/^(?:\|\s*)?(?:No\d+|0x[\da-f]+|\d+|[a-d]\d+-\d+)\b/i.test(line)) {
        yield {}
      }
      continue
    }
    const number = /^No\d+\b/i.exec(line)?.[0].toLowerCase()
    if (number && prefix && number !== prefix) {
      if (Object.keys(row).length) yield row
      row = {}
    }
    if (number) prefix = number
    const matches = [...line.matchAll(field)]
    // An unnumbered record may start with the physical address before PortId.
    // Flush before consuming any fields in the next record.
    if (!number && Object.hasOwn(row, keys[0]) && matches.some(m => keyOf(m[1]) === keys[0])) {
      yield row
      row = {}
    }
    for (const [i, match] of matches.entries()) {
      const key = keyOf(match[1])
      if (!keys.includes(key)) continue
      table = null
      const value = line.slice(match.index + match[0].length, matches[i + 1]?.index)
        .trim().replace(/[,;|]+$/, '').trim()
      if (Object.hasOwn(row, key) && row[key] !== value) row.invalid = true
      row[key] = value
    }
  }
  if (Object.keys(row).length) yield row
}

function collect(text, keys, name, identity, decode, skip) {
  const byLocation = new Map()
  const portLocations = new Map()
  let invalid = 0
  for (const row of records(text, keys)) {
    if (!row.invalid && skip?.(row)) continue
    const item = !row.invalid && decode(row)
    if (!item) {
      invalid++
      continue
    }
    const key = item[identity]
    if (item.portId) {
      const id = item.controller + ':' + item.portId.toLowerCase()
      const previous = portLocations.get(id)
      if (previous && previous !== key) {
        byLocation.set(previous, null)
        byLocation.set(key, null)
        continue
      }
      portLocations.set(id, key)
    }
    if (!byLocation.has(key)) byLocation.set(key, item)
    else if (JSON.stringify(byLocation.get(key)) !== JSON.stringify(item)) byLocation.set(key, null)
  }
  const items = [...byLocation.values()].filter(Boolean)
  const conflicts = byLocation.size - items.length
  if (!items.length) throw new Error('未能解析有效的' + name + '信息' + (conflicts ? '，同一位置的记录存在冲突' : '，请检查命令回显格式'))
  const warnings = []
  if (invalid) warnings.push('跳过 ' + invalid + ' 条无法识别的' + name + '记录')
  if (conflicts) warnings.push('已跳过 ' + conflicts + ' 个回显冲突的' + name + '位置')
  Object.defineProperty(items, 'warnings', { value: warnings })
  return items
}

export function parseBoards(text) {
  return collect(text, boardKeys, '卡件', 'boardId', row => {
    if (!/^(?:\d+|0x[\da-f]+)$/i.test(row.boardid)) return
    const boardId = Number(row.boardid)
    if (!Number.isSafeInteger(boardId)) return
    const counts = [row.portcount, row.portnum, row.portnumber].filter(v => /^\d{1,3}$/.test(v)).map(Number)
    const portCount = counts[0]
    const valid = portCount > 0 && portCount <= 256 && counts.every(n => n === portCount)
    return { boardId, ...(valid && { portCount }), model: row.model || '', runningState: row.runningstate || '', healthState: row.healthstate || '' }
  })
}

export function parsePorts(text) {
  const ports = collect(text, portKeys, '端口', 'slotPort', row => {
    const match = /^([A-D])(\d+)-(\d+)$/i.exec(row.slotport)
    if (!match) return
    const positionOnly = Object.hasOwn(row, 'portid') && /^(?:-+|null|none|n\/a)?$/i.test(row.portid) &&
      (/^LINK_DOWN$/i.test(row.linkstatus) || isEmptyPort(row.linkstatus))
    if (!positionOnly && (!row.portid || !/^[a-z\d][a-z\d_.-]*$/i.test(row.portid) ||
        /^(?:null|none|unknown|undefined)$/i.test(row.portid))) return
    const controller = match[1].toUpperCase()
    const boardId = Number(match[2])
    const index = Number(match[3])
    if (!Number.isSafeInteger(boardId) || !Number.isSafeInteger(index)) return
    const slotPort = controller + boardId + '-' + index
    const linkStatus = row.linkstatus || ''
    const state = linkStatus.toUpperCase()
    const link = state === 'LINK_UP' ? 'up' : state === 'LINK_DOWN' ? 'down' : 'unknown'
    // An explicit inactive slot is useful even if the firmware has not
    // allocated a PortId. Do not assign a MAC or a Linux device to it.
    if (positionOnly) return { positionOnly, slotPort, controller, boardId, index, link, linkStatus }
    const mac = physicalMac(row.mac || row.macaddr || row.macaddress)
    // Name can also be a display label. Only arrayNicInventory can promote
    // it to a NIC, after checking the owning controller's physical devices.
    return { portId: row.portid, slotPort, controller, boardId, index, link, linkStatus, ...(mac && { mac }),
      ...(isPhysicalNicName(row.name) && { nicCandidate: row.name }) }
  }, row => Object.hasOwn(row, 'card') && row.card.toUpperCase() !== 'NIC')
  const unknown = ports.filter(p => p.link === 'unknown' && !isEmptyPort(p.linkStatus)).length
  if (unknown) ports.warnings.push(unknown + ' 个端口的 link_status 缺失或未识别，保留为未知')
  return ports
}
