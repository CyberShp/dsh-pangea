import { partName, workbookParts } from './live-case-xlsx-zip.js'
import { scanPart } from './live-case-xlsx-xml.js'

const pkg = 'http://schemas.openxmlformats.org/package/2006/'
const office = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships/', 'http://purl.oclc.org/ooxml/officeDocument/relationships/']
const sheets = ['http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main']
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const auxiliary = new Set(['执行条件与依据', '条件与依据', '共用操作说明'])
const invalid = () => { throw new Error('XLSX 工作簿结构、工作表引用或单元格内容无效') }
const key = text => text.normalize('NFKC').trim().toLowerCase()

function types(files, budget) {
  const map = new Map()
  scanPart(files.get('[Content_Types].xml'), 'Types', [pkg + 'content-types'], {
    open({ tag, attrs, parent, uri }) {
      if (!parent) return
      if (parent.tag !== 'Types' || parent.uri !== uri || !attrs.ContentType) invalid()
      if (/macro|vbaProject|activeX|externalLink|oleObject|queryTable|connections/i.test(attrs.ContentType)) {
        throw new Error('XLSX 不支持宏、外部链接或嵌入对象')
      }
      if (tag === 'Default') return
      if (tag !== 'Override' || !attrs.PartName?.startsWith('/')) invalid()
      const name = partName(attrs.PartName.slice(1))
      if (map.has(name)) invalid()
      map.set(name, attrs.ContentType)
    },
  }, budget)
  return map
}

function relationships(files, budget) {
  const byPart = new Map()
  for (const [name, bytes] of files) {
    if (/(^|\/)(?:vbaProject\.bin|externalLinks|activeX|macrosheets|embeddings|connections\.xml|queryTables)(?:\/|$)/i.test(name)) {
      throw new Error('XLSX 不支持宏、外部链接或嵌入对象')
    }
    if (!/\.rels$/i.test(name)) continue
    const rel = name.match(/^(.*\/)?_rels\/([^/]*)\.rels$/)
    if (!rel) invalid()
    const base = rel[1] || ''
    const part = base + rel[2]
    if (byPart.has(part)) invalid()
    const refs = new Map()
    scanPart(bytes, 'Relationships', [pkg + 'relationships'], {
      open({ tag, attrs, parent, uri }) {
        if (!parent) return
        const { Id, Type, Target, TargetMode } = attrs
        if (tag !== 'Relationship' || parent.tag !== 'Relationships' || parent.uri !== uri ||
          !Id || !Target || !Type || refs.has(Id)) invalid()
        if ((TargetMode != null && TargetMode !== 'Internal') || /(?:externalLink|hyperlink|oleObject|vbaProject|attachedTemplate)/i.test(Type)
          || /^(?:\/\/|\w+:)/.test(Target)) throw new Error('XLSX 不允许外部链接、宏或嵌入对象')
        // Absolute OPC part URIs start with one slash. No URI ever goes to fs.
        const target = partName(Target.startsWith('/') ? Target.slice(1) : base + Target)
        if (!files.has(target)) invalid()
        const prefix = office.find(prefix => Type.startsWith(prefix))
        refs.set(Id, { kind: prefix ? Type.slice(prefix.length) : '', target })
      },
    }, budget)
    byPart.set(part, refs)
  }
  return byPart
}

function onlyRef(refs, kind, optional = false) {
  const matches = [...(refs?.values() || [])].filter(r => r.kind === kind)
  if (optional && !matches.length) return
  if (matches.length !== 1) invalid()
  return matches[0].target
}

function sheetList(bytes, refs, budget) {
  const names = new Set(), ids = new Set(), paths = new Set()
  const list = []
  scanPart(bytes, 'workbook', sheets, {
    open({ tag, attrs, ns, parent, uri }) {
      if (tag !== 'sheet') return
      const name = attrs.name
      const links = Object.keys(attrs).filter(k => k.endsWith(':id') && office.includes(ns[k.slice(0, -3)] + '/'))
      const ref = refs?.get(attrs[links[0]])
      if (links.length !== 1 || !sheets.includes(uri) || parent?.tag !== 'sheets' || parent.parent?.tag !== 'workbook'
        || !name?.trim() || !/^[1-9]\d*$/.test(attrs.sheetId) || ref?.kind !== 'worksheet' ||
        ![undefined, 'visible', 'hidden', 'veryHidden'].includes(attrs.state)) invalid()
      if (names.has(key(name)) || ids.has(attrs.sheetId) || paths.has(ref.target)) throw new Error('XLSX 工作表名称、编号或引用重复')
      names.add(key(name))
      ids.add(attrs.sheetId)
      paths.add(ref.target)
      list.push({ name, target: ref.target, hidden: Boolean(attrs.state && attrs.state !== 'visible') })
    },
    close({ tag, text }) {
      if (tag === 'definedName' && /[\[\]|=()]/.test(text)) throw new Error('XLSX 不支持命名公式或外部链接')
    },
  }, budget)
  if (!list.length || list.length > 64) throw new Error('XLSX 需要 1 至 64 张工作表')
  return list
}

function choose(list, sheet) {
  const visible = list.filter(s => !s.hidden && !auxiliary.has(s.name))
  if (sheet != null && sheet !== '') {
    const selected = visible.find(s => s.name === sheet)
    if (!selected) throw new Error('XLSX 未找到指定的可见用例表')
    return selected
  }
  const preferred = visible.filter(s => ['测试用例', '用例'].includes(s.name))
  const choices = preferred.length ? preferred : visible
  if (choices.length !== 1) throw new Error('XLSX 没有唯一的用例表，请明确指定工作表名称')
  return choices[0]
}

function officeText(text) {
  const value = text.replace(/_x([\da-fA-F]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]/u.test(value)) invalid()
  return value
}

// Only the base text of rich runs is displayed. Phonetic annotations are not
// part of an identifier and must not be appended to the user's case.
function textOwner(node) {
  const parent = node.parent?.tag === 'r' ? node.parent.parent : node.parent
  if (parent && (parent.tag === 'si' || parent.tag === 'is')) {
    if (!sheets.includes(node.uri) || !sheets.includes(parent.uri)) invalid()
    if (parent.text.length + node.text.length > 65536) throw new Error('XLSX 单元格文本过长')
    parent.text += node.text
  }
}

function strings(bytes, budget) {
  if (!bytes) return []
  const shared = []
  scanPart(bytes, 'sst', sheets, {
    close(node) {
      if (node.tag === 't') textOwner(node)
      if (node.tag === 'si') {
        if (node.parent?.tag !== 'sst' || !sheets.includes(node.uri) || shared.length >= 100000) invalid()
        shared.push(officeText(node.text))
      }
    },
  }, budget)
  return shared
}

function cellValue(cell, shared) {
  const { t } = cell.attrs
  if (cell.inline !== undefined) {
    if (t !== 'inlineStr' || cell.value != null) invalid()
    return officeText(cell.inline)
  }
  const v = cell.value
  if (!['inlineStr', 's', 'b', 'n', 'str', 'd', undefined].includes(t)) throw new Error('XLSX 存在错误单元格或不支持的数据类型')
  if (v == null || v === '') {
    if (t === 's') invalid()
    return ''
  }
  if (t === 's') {
    if (!/^\d+$/.test(v) || +v >= shared.length) invalid()
    return shared[+v]
  }
  if (t === 'b') {
    if (v !== '0' && v !== '1') invalid()
    return v === '1' ? 'TRUE' : 'FALSE'
  }
  if (t === 'str' || t === 'd') return officeText(v)
  if (t === 'inlineStr' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v) || !Number.isFinite(+v)) invalid()
  return v
}

function table(bytes, sheet, shared, budget) {
  let rowNum = 0, col = 0, line, headers, columns, hasData = false
  const rows = []
  scanPart(bytes, 'worksheet', sheets, {
    open({ tag, attrs, parent, uri }) {
      if (parent?.tag === 'c' && !['v', 'is', 'extLst'].includes(tag)) invalid()
      if (parent?.tag === 'sheetData' && tag !== 'row') invalid()
      if (parent?.tag === 'row' && !['c', 'extLst'].includes(tag)) invalid()
      if (tag === 'mergeCell') throw new Error('XLSX 不支持合并单元格，请拆分并补齐每行内容')
      if (!['sheetData', 'row', 'c', 'is', 'v'].includes(tag)) return
      if (!sheets.includes(uri)) invalid()
      if (tag === 'sheetData') {
        if (hasData || parent?.tag !== 'worksheet') invalid()
        hasData = true
      }
      if (tag === 'row') {
        const num = attrs.r ?? String(rowNum + 1)
        if (parent?.tag !== 'sheetData' || !/^[1-9]\d*$/.test(num) || +num <= rowNum || +num > 1048576) invalid()
        rowNum = +num
        col = 0
        line = []
      }
      if (tag === 'c') {
        if (parent?.tag !== 'row') invalid()
        let index = col + 1
        if (attrs.r != null) {
          const ref = /^([A-Z]{1,3})([1-9]\d*)$/.exec(attrs.r)
          if (!ref || +ref[2] !== rowNum) invalid()
          index = 0
          for (const ch of ref[1]) index = index * 26 + ch.charCodeAt(0) - 64
        }
        if (index <= col) throw new Error('XLSX 单元格地址重复或顺序异常')
        if (index > 256) throw new Error('XLSX 超过 256 列')
        col = index
      }
      if ((tag === 'is' || tag === 'v') && parent?.tag !== 'c') invalid()
    },
    close(node) {
      const { tag, parent, text } = node
      if (tag === 't') textOwner(node)
      if (tag === 'is' || tag === 'v') {
        const field = tag === 'is' ? 'inline' : 'value'
        if (parent[field] !== undefined) invalid()
        parent[field] = text
      }
      if (tag === 'c') {
        const value = cellValue(node, shared)
        budget.chars += Buffer.byteLength(value)
        if (budget.chars > 8 * 1024 * 1024) throw new Error('XLSX 展开后的单元格文本总量超限')
        if (value) line[col - 1] = value
      }
      if (tag !== 'row' || !line.some(v => v.trim())) return
      if (!headers) {
        headers = Array.from({ length: line.length }, (_, i) => (line[i] || '').trim())
        // Empty spacer columns have no meaning, but retain their coordinates
        // until every data row has been checked against its original header.
        columns = headers.flatMap((h, i) => h ? [i] : [])
        const fields = columns.map(i => key(headers[i]))
        if (new Set(fields).size !== fields.length) throw new Error('XLSX 表头存在重复列名')
        return
      }
      if (line.some((v, i) => v.trim() && !headers[i])) throw new Error('XLSX 数据列缺少对应表头')
      if (++budget.rows > 10000) throw new Error('XLSX 数据超过 10000 行')
      rows.push(columns.map(i => line[i] || ''))
    },
  }, budget)
  if (!hasData) invalid()
  return { headers: columns?.map(i => headers[i]) || [], rows, sheet }
}

function readWorkbook(bytes, sheet) {
  const files = workbookParts(bytes)
  const budget = { nodes: 0, rows: 0, chars: 0 }
  const content = types(files, budget)
  const links = relationships(files, budget)
  const workbook = onlyRef(links.get(''), 'officeDocument')
  if (content.get(workbook) !== mime + 'sheet.main+xml') invalid()
  const refs = links.get(workbook)
  const list = sheetList(files.get(workbook), refs, budget)
  const selected = choose(list, sheet)
  const stringsFile = onlyRef(refs, 'sharedStrings', true)
  if (stringsFile && content.get(stringsFile) !== mime + 'sharedStrings+xml') invalid()
  const shared = strings(files.get(stringsFile), budget)
  const supplementary = []
  const kinds = new Set()
  let main
  for (const item of list) {
    if (content.get(item.target) !== mime + 'worksheet+xml') invalid()
    const body = files.get(item.target)
    if (item !== selected && !auxiliary.has(item.name)) {
      // A cover page need not be a table. Still reject other sheets with formulas.
      scanPart(body, 'worksheet', sheets, {}, budget)
      continue
    }
    const data = table(body, item.name, shared, budget)
    if (item === selected) {
      main = data
    } else if (data.rows.length) {
      const kind = item.name === '共用操作说明' ? 'notes' : 'conditions'
      if (item.hidden || kinds.has(kind)) throw new Error('XLSX 补充表隐藏或重复，不能确定归属')
      kinds.add(kind)
      supplementary.push(data)
    }
  }
  if (!main?.headers.length || !main.rows.length) throw new Error('XLSX 用例表缺少表头或数据行')
  return { ...main, supplementary }
}

export function readCaseWorkbook(bytes, { sheet } = {}) {
  try {
    return readWorkbook(bytes, sheet)
  } catch (error) {
    throw Object.assign(error, { statusCode: 400 })
  }
}
