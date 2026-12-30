import { inactivePort, observedLink, observedState } from '../dorado-discovery.js'
import { physicalMac } from '../switch-discovery.js'
import { isPhysicalNicName } from './array-nics.js'

// Decode only the explicit controller, board and port fields. A No001 prefix
// delimits a record, and is never an address. Diagnostics omit raw SSH output.
function lines(text) {
  return (typeof text === 'string' ? text : '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r\n?|\n/)
}

// Cross-check the source independently of the column parser. A damaged row
// can still identify a socket worth reviewing. This never creates a port,
// selects a NIC or changes a link state. Only normalized locations survive.
export function unparsedDownSlots(text, ports) {
  const known = new Set(ports?.map(p => p.slotPort))
  const pending = new Set()
  for (const line of lines(text)) {
    if (!/\b(?:LINK[-_ ]?)?DOWN\b/i.test(line) || /\b(?:PCI-?E?|FC|SAS|(?:LINK[-_ ]?)?UP)\b/i.test(line)) continue
    const labelled = /\b(?:slot[-_ ]?port|port[-_ ]?id|card|name|link[-_ ]?status|running[-_ ]?state)\s*[:=：]/i.test(line)
    if (labelled ? !/\blink[-_ ]?status\s*[:=：]\s*(?:LINK[-_ ]?)?DOWN\b/i.test(line)
      : !/\b(?:NIC|ETH(?:ERNET)?|(?:eth|en)[\w-]*\d[\w-]*)\b/i.test(line)) continue
    const positions = [...line.matchAll(/(?:^|[\s,;|=:：])([A-D])(\d+)-(\d+)(?=$|[\s,;|])/gi)]
    if (positions.length !== 1) continue
    const [, ctrl, board, port] = positions[0]
    if (!Number.isSafeInteger(+board) || !Number.isSafeInteger(+port)) continue
    const location = ctrl.toUpperCase() + Number(board) + '-' + Number(port)
    if (!known.has(location)) pending.add(location)
  }
  return [...pending]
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
// Only confirmed non-network records can be skipped before diagnostics.
const nonNic = card => /^(?:pci-?e?|fc|sas)(?:$|[-_ /])/i.test(card)
const nicCard = card => /^(?:nic|eth(?:ernet)?|以太网卡?)$/i.test(card)
const physicalName = name => isPhysicalNicName(name) && /^(?:eth|en)[\w-]*\d[\w-]*$/i.test(name)
const position = value => /^[a-d]\d+-\d+$/i.test(value)

function setField(row, key, value) {
  if (['portcount', 'portnum', 'portnumber'].includes(key)) {
    // Preserve contradictory counts even if they share a normalized header.
    if (/^\d+$/.test(value)) (row.counts ??= new Set()).add(Number(value))
    return
  }
  if (Object.hasOwn(row, key) && row[key] !== value) {
    row.invalid = true
    // A later duplicate cannot hide a possible online NIC in a rejected row.
    if ((key === 'linkstatus' && !inactivePort(row[key])) || (key === 'card' && !nonNic(row[key]))) return
  }
  row[key] = value
}

function cells(line, delimiter) {
  return line.split(delimiter).map(s => s.trim())
}

function tableHeader(line, keys) {
  if (/[:=：]|\b(?:[A-D]\d+-\d+|\d+|0x[\da-f]+)\b/i.test(line)) return null
  for (const delimiter of line.includes('|') ? ['|'] : ['\t', /\t+| {2,}/, /\s+/]) {
    const names = cells(line, delimiter).map(keyOf)
    if (names.includes(keys[1]) && (names.includes(keys[0]) ||
        (keys === portKeys && names.includes('card') && names.includes('linkstatus')))) return { names, delimiter }
  }
  return null
}

const speedColumn = key => /^(?:link|port)?speed(?:\([kmg]?bps\))?$/.test(key)
const macColumn = key => /^mac(?:addr(?:ess)?)?$/.test(key)
const metric = key => speedColumn(key) || macColumn(key)

function matchesPortColumn(key, value) {
  if (key === 'slotport') return position(value)
  if (key === 'linkstatus') return observedState(value) !== 'unknown'
  if (key === 'name') return physicalName(value)
  return macColumn(key) && Boolean(physicalMac(value))
}

// A single space between CARD and PortId can force whitespace tokenization.
// Rejoin a split speed at its own column before any free-text tail is trimmed.
function alignSpeed(names, values) {
  const i = names.findIndex((key, j) => speedColumn(key) && /^unknown$/i.test(values[j]) && /^speed$/i.test(values[j + 1]))
  if (i < 0) return
  let restored = false
  for (let j = i + 1; j < names.length; j++) {
    // Never shift an already aligned identity or state into a different field.
    if (matchesPortColumn(names[j], values[j])) return
    if (matchesPortColumn(names[j], values[j + 1])) restored = true
  }
  if (values.length === names.length) {
    // An omitted trailing MAC or note can mask the extra token.
    const last = names.at(-1)
    if (!restored || (portKeys.includes(last) && !macColumn(last))) return
    values.push('')
  }
  values.splice(i, 2, values[i] + ' ' + values[i + 1])
}

// Speed and MAC can be absent on a disconnected port. Keep an identity in
// a shortened span only if the surviving columns can still be distinguished.
function shortenedSpan(row, labels, data) {
  const hasMac = data.some(physicalMac)
  const hasSpeed = data.some(v => /^\d+(?:\.\d+)?[KMG]B?(?:PS|\/S)?$/i.test(v))
  const fields = labels.filter(k => !metric(k) || (k.startsWith('mac') ? hasMac : hasSpeed))
  if (fields.length !== data.length || fields.length === labels.length) return false
  for (const [i, key] of fields.entries()) {
    const value = data[i]
    // A bare number could be a speed. A word like AUTO isn't a NIC.
    if (key === 'portid' && !/^0x[\da-f]+$/i.test(value)) return false
    if (key === 'name' && !physicalName(value)) return false
  }
  for (const [i, key] of fields.entries()) if (portKeys.includes(key)) setField(row, key, data[i])
  return true
}

// A padded TSV can have surplus tabs, even in front of the state when
// Speed is omitted. Keep explicit blanks until the row actually overflows.
function inactiveCells(names, values, spaced) {
  const state = names.indexOf('linkstatus')
  const card = names.indexOf('card')
  while (values.length > names.length && !values.at(-1)) values.pop()
  if (values.filter(position).length > 1) return []
  // Other fields (e.g. RunningState) can contain DOWN too. Read a complete
  // aligned record by header. Require a unique state only to recover a shift.
  if (values.length === names.length && position(values[names.indexOf('slotport')]) &&
      observedState(values[state]) !== 'unknown') return values
  if (values.filter(v => observedState(v) !== 'unknown').length > 1) return []
  const freeTail = spaced && !portKeys.includes(names.at(-1))
  if (freeTail && values.length > names.length && inactivePort(values[state])) {
    // An auxiliary last column can contain free text such as "Not Available".
    values.length = names.length
  }
  // An explicit blank link column followed by a note or RunningState
  // must stay unknown. Neither is a substitute for Link_Status.
  if (!values[state] && inactivePort(values[state + 1]) && names[state + 1]) {
    if (!metric(names[state + 1])) return values
    values.splice(state, 1)
  }
  if (values.length > names.length && values.includes('')) {
    const compact = values.filter(Boolean)
    if (position(compact[names.indexOf('slotport')]) && inactivePort(compact[state])) values = compact
  }
  if (card >= 0 && (values.length < names.length || freeTail) && !values.some(nicCard) && !values.some(nonNic)) {
    // A space-aligned blank CARD collapses to no token. Restore only a
    // blank and only when the other identity columns map exactly. A two-word
    // trailing metric can mask this missing column by keeping the same width.
    for (const fields of [values, values.toSpliced(card, 0, '')]) {
      if (position(fields[names.indexOf('slotport')]) && physicalName(fields[names.indexOf('name')]) &&
          inactivePort(fields[state])) return names.map((_, i) => fields[i] ?? '')
    }
  }
  return values
}

// In space-aligned output an unused NIC may lack PortId, Name, Speed or MAC.
// Locate a single explicit inactive socket, without shifting arbitrary fields
// left or assigning the row number to PortId. Never repair an online reading.
function inactiveRow(names, values, structured) {
  const positions = values.filter(position)
  const states = values.filter(v => observedState(v) !== 'unknown')
  if (positions.length !== 1 || states.length !== 1 || !inactivePort(states[0])) return
  const row = { slotport: positions[0], linkstatus: states[0] }
  const columnOfState = names[values.indexOf(states[0])]
  if (!portKeys.includes(columnOfState) && !metric(columnOfState)) return
  if (values.some(nonNic)) return
  if (names.includes('card')) {
    const cards = values.filter(nicCard)
    if (cards.length !== 1) return
    row.card = cards[0]
  }
  // Between anchors, structured tables must account for every missing cell.
  // A missing field may shorten a span, never lengthen it or reverse it.
  if (Object.keys(row).some(k => names.indexOf(k) !== names.lastIndexOf(k))) return
  const anchors = Object.keys(row).map(k => [names.indexOf(k), values.indexOf(row[k])])
    .sort(([a], [b]) => a - b)
  let column = -1, token = -1
  for (const [end, next] of [...anchors, [names.length, values.length]]) {
    if (end <= column || next <= token || next - token > end - column) return
    if (next - token === end - column) {
      for (let i = column + 1; i < end; i++) {
        if (portKeys.includes(names[i])) setField(row, names[i], values[token + i - column])
      }
    } else {
      const labels = names.slice(column + 1, end)
      const data = values.slice(token + 1, next)
      if (!shortenedSpan(row, labels, data) && structured) {
        // A TSV/pipe writer may omit trailing delimiters. Only pad after
        // every anchor, and only when the suffix has no required fields.
        if (end !== names.length || labels.slice(data.length).includes('portid')) return
        for (const [i, value] of data.entries()) if (portKeys.includes(labels[i])) setField(row, labels[i], value)
      }
    }
    column = end
    token = next
  }
  return row
}

// A trailing CARD or PortId can still describe the current socket. Only
// start a new block here if a second position follows before the next state.
function precedesSlot(input, index, labels) {
  const seen = new Set(labels)
  if (seen.has('slotport')) return true
  if (seen.has('linkstatus')) return false
  for (let i = index + 1; i < input.length; i++) {
    const line = input[i].trim()
    if (!line) continue
    if (/^No\d+\b/i.test(line) || tableHeader(line, portKeys)) return false
    const next = [...line.matchAll(portField)].map(m => keyOf(m[1]))
    if (!next.length || next.some(key => seen.has(key) || !portKeys.includes(key))) return false
    if (next.includes('slotport')) return true
    if (next.includes('linkstatus')) return false
    for (const key of next) seen.add(key)
  }
  return false
}

// Accept labelled blocks, single-line key/value records and column tables.
// Never infer columns by position when the header is missing.
function* records(text, keys) {
  const field = keys === portKeys ? portField : boardField
  let table = null
  let row = {}
  let prefix = ''
  let idBeforeSlot = false
  const input = lines(text)
  for (const [index, raw] of input.entries()) {
    const line = raw.trim()
    if (!line) continue
    if (/^[-=+|\s]{3,}$/.test(line)) {
      if (Object.keys(row).length) yield row
      row = {}
      prefix = ''
      idBeforeSlot = false
      continue
    }
    const header = tableHeader(line, keys)
    if (header) {
      if (Object.keys(row).length) yield row
      row = {}
      prefix = ''
      idBeforeSlot = false
      table = header
      if (header.delimiter === '\t') table.indent = raw.match(/^\s*/)[0]
      continue
    }
    // Other columns can contain a MAC, WWN or IPv6 address. Only a
    // labelled field, not any colon in a data row, ends table mode.
    if (table && !/^(?:No\d+\s+)?(?:(?:board|port)[-_ ]?id|slot[-_ ]?port|link[-_ ]?status|card|name|model|(?:running|health)[-_ ]?state)\s*[:=：]/i.test(line)) {
      const { names, delimiter } = table
      // Preserve empty cells in delimited output. A lone indent on a
      // space-aligned table is not a missing first field.
      const tabs = raw.includes('\t') && delimiter !== '|' && (delimiter === '\t' || raw.split('\t').length === names.length)
      let values = tabs ? cells(raw, '\t') : cells(line, delimiter)
      // Remove only indentation shared with the header. Never trim away
      // the empty PortId at the start of a structured record.
      if (tabs && table.indent && raw.startsWith(table.indent) && (values.length > names.length ||
          (keys === portKeys && values.some(inactivePort) && !/^[a-d]\d+-\d+$/i.test(values[names.indexOf('slotport')])))) {
        values = cells(raw.slice(table.indent.length), '\t')
      }
      const spaced = !tabs && delimiter !== '|'
      if (spaced && values.length !== names.length) values = cells(line, /\s+/)
      if (keys === portKeys) {
        if (spaced) {
          // Rejoin LINK DOWN or DOWN (0) first, as they can precede SPEED.
          for (let i = 1; i < values.length; i++) {
            const joined = values[i - 1] + ' ' + values[i]
            if (inactivePort(joined)) {
              values.splice(i - 1, 2, joined)
              i--
            }
          }
          alignSpeed(names, values)
        }
        if (values.some(inactivePort)) {
          if (nonNic(values[names.indexOf('card')]) && !values.some(nicCard)) continue
          values = inactiveCells(names, values, spaced)
          if (values.length < names.length) {
            yield inactiveRow(names, values, !spaced) || {}
            continue
          }
        }
      }
      if (values.length === names.length - 1) {
        // Whitespace collapses an empty Name before a recognizable link state.
        const i = names.indexOf('name')
        if (spaced && i >= 0 && names[i + 1] === 'linkstatus' && observedState(values[i]) !== 'unknown') values.splice(i, 0, '')
        else if (['linkstatus', 'name'].includes(names.at(-1))) values.push('')
      }
      if (values.length === names.length) {
        const entry = {}
        for (const [i, key] of names.entries()) if (keys.includes(key)) setField(entry, key, values[i])
        yield entry
      } else if (/^(?:\|\s*)?(?:No\d+|0x[\da-f]+|\d+)\b|\b(?:[a-d]\d+-\d+|NIC)\b/i.test(line)) {
        yield {}
      }
      continue
    }
    const number = /^No\d+\b/i.exec(line)?.[0].toLowerCase()
    if (number && number !== prefix) {
      if (Object.keys(row).length) yield row
      row = {}
      idBeforeSlot = false
    }
    if (number) prefix = number
    const matches = [...line.matchAll(field)]
    // An unnumbered record may start with the physical address before PortId.
    // Flush before consuming any fields in the next record.
    const labels = matches.map(m => keyOf(m[1]))
    const positioned = keys === portKeys && row.slotport
    const order = Object.keys(row)
    const slotFirst = order[0] === 'slotport'
    // A standalone PortId after Link_Status belongs to this position.
    // Only cross a missing ID on an inactive row when the same block has
    // already established an ID-first layout and another position follows.
    const leadingId = labels[0] === 'portid' && (labels.includes('slotport') ||
      (idBeforeSlot && inactivePort(row.linkstatus)))
    const nextSlot = !number && positioned && (
      (labels[0] === 'slotport' && (row.linkstatus || (slotFirst && Object.hasOwn(row, 'portid')))) ||
      (row.linkstatus && labels.includes('slotport') && labels.includes('linkstatus')) ||
      (row.linkstatus && (leadingId || (labels[0] === 'card' && (!slotFirst || row.card))) &&
        precedesSlot(input, index, labels)))
    const nextId = labels.includes(keys[0]) && Object.hasOwn(row, keys[0])
    if (!number && (nextSlot || nextId)) {
      if (!prefix && positioned && Object.hasOwn(row, 'portid')) {
        idBeforeSlot = !row.invalid && order.indexOf('portid') < order.indexOf('slotport')
      }
      yield row
      row = {}
      prefix = ''
    }
    for (const [i, match] of matches.entries()) {
      const key = keyOf(match[1])
      if (!keys.includes(key)) continue
      table = null
      const value = line.slice(match.index + match[0].length, matches[i + 1]?.index)
        .trim().replace(/[,;|]+$/, '').trim()
      setField(row, key, value)
    }
  }
  if (Object.keys(row).length) yield row
}

function collect(text, keys, name, identity, decode, rejectedSlots) {
  const byLocation = new Map()
  const portLocations = new Map()
  const possibleReceivers = new Set()
  let incomplete = false
  let read = 0
  let invalid = 0
  for (const row of records(text, keys)) {
    if (keys === portKeys && nonNic(row.card)) continue
    read++
    const item = !row.invalid && decode(row)
    if (!item) {
      invalid++
      if (keys === portKeys && !inactivePort(row.linkstatus)) incomplete = true
      continue
    }
    const key = item[identity]
    if (keys === portKeys && !inactivePort(row.linkstatus)) possibleReceivers.add(key)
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
  const diagnostics = { read, parsed: items.length, invalid, conflicts }
  // Keep the owning controller's veto even if every row was rejected.
  if (rejectedSlots) for (const [key, item] of byLocation) if (!item) rejectedSlots.add(key)
  if (!items.length) {
    const error = new Error('未能解析有效的' + name + '信息' + (conflicts ? '，同一位置的记录存在冲突' : '，请检查命令回显格式'))
    if (keys === portKeys) Object.defineProperty(error, 'diagnostics', { value: diagnostics })
    throw error
  }
  const warnings = []
  if (invalid) warnings.push('跳过 ' + invalid + ' 条无法识别的' + name + '记录')
  if (conflicts) warnings.push('已跳过 ' + conflicts + ' 个回显冲突的' + name + '位置')
  Object.defineProperty(items, 'warnings', { value: warnings })
  if (keys === portKeys) {
    Object.defineProperty(items, 'diagnostics', { value: diagnostics })
    // Either order of conflicting observations can invalidate a live port.
    incomplete ||= [...possibleReceivers].some(key => !byLocation.get(key))
    Object.defineProperty(items, 'incomplete', { value: incomplete })
  }
  return items
}

export function parseBoards(text) {
  const boards = collect(text, boardKeys, '卡件', 'boardId', row => {
    if (!/^(?:\d+|0x[\da-f]+)$/i.test(row.boardid)) return
    const boardId = Number(row.boardid)
    if (!Number.isSafeInteger(boardId)) return
    const [portCount] = row.counts || []
    const count = row.counts?.size > 1 ? { portCountConflict: true } : portCount > 0 && portCount <= 256 && { portCount }
    return { boardId, ...count, model: row.model || '', runningState: row.runningstate || '', healthState: row.healthstate || '' }
  })
  const disputed = boards.filter(card => card.portCountConflict)
  if (disputed.length) boards.warnings.push(disputed.length + ' 张卡件的端口数不一致，未按型号补齐端口')
  return boards
}

export function parsePorts(text, { rejectedSlots } = {}) {
  const ports = collect(text, portKeys, '端口', 'slotPort', row => {
    const match = /^([A-D])(\d+)-(\d+)$/i.exec(row.slotport)
    if (!match) return
    // Repeated zero/all-ones placeholders on disconnected sockets do not
    // identify the NIC. Exclude them from both PortId deduplication and I/O.
    const positionOnly = inactivePort(row.linkstatus) &&
      /^(?:-+|-1|null|none|unknown|undefined|n\/a|0+|0x0+|4294967295|(?:0x)?f{8})?$/i.test(row.portid ?? '')
    if (Object.hasOwn(row, 'card') && !nicCard(row.card)) {
      // A missing card type cannot qualify an online port for probing.
      if (!/^(?:-+|unknown|null|none|n\/a|undefined)?$/i.test(row.card) ||
          observedState(row.linkstatus) !== 'down' || positionOnly ||
          !/^(?:\d+|0x[\da-f]+)$/i.test(row.portid) || !physicalName(row.name)) return
    }
    if (!positionOnly && (!row.portid || !/^[a-z\d][a-z\d_.-]*$/i.test(row.portid) ||
        /^(?:null|none|unknown|undefined)$/i.test(row.portid))) return
    const controller = match[1].toUpperCase()
    const boardId = Number(match[2])
    const index = Number(match[3])
    if (!Number.isSafeInteger(boardId) || !Number.isSafeInteger(index)) return
    const slotPort = controller + boardId + '-' + index
    const linkStatus = row.linkstatus || ''
    const link = observedLink(linkStatus)
    // An explicit inactive slot is useful even if the firmware has not
    // allocated a PortId. Do not assign a MAC or a Linux device to it.
    if (positionOnly) return { positionOnly, slotPort, controller, boardId, index, link, linkStatus }
    const mac = physicalMac(row.mac || row.macaddr || row.macaddress)
    // Name can also be a display label. Only arrayNicInventory can promote
    // it to a NIC, after checking the owning controller's physical devices.
    return { portId: row.portid, slotPort, controller, boardId, index, link, linkStatus, ...(mac && { mac }),
      ...(isPhysicalNicName(row.name) && { nicCandidate: row.name }) }
  }, rejectedSlots)
  const unknown = ports.filter(p => observedState(p.linkStatus) === 'unknown').length
  if (unknown) ports.warnings.push(unknown + ' 个端口的 link_status 缺失或未识别，保留为未知')
  return ports
}
