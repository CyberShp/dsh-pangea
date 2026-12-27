// Streaming events for the XML subset used by OOXML. No DTD, custom entities,
// external resources, processing instructions or tolerant repair of broken tags.
const utf8 = new TextDecoder('utf-8', { fatal: true })
const entities = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['apos', "'"], ['quot', '"']])
const illegal = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]/u
const error = () => { throw new Error('XLSX XML 无效或含不支持的声明、实体或命名空间') }

function decode(text) {
  if (!text.includes('&')) return text
  return text.replace(/&(?:([a-z]+|#\d{1,8}|#x[\da-fA-F]{1,6});)?/g, (_, key) => {
    if (entities.has(key)) return entities.get(key)
    if (!key?.startsWith('#')) error()
    const n = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    if (n > 0x10ffff) error()
    const value = String.fromCodePoint(n)
    if (illegal.test(value)) error()
    return value
  })
}

export function scanPart(bytes, rootName, namespaces, events, budget) {
  if (!bytes) throw new Error('XLSX 缺少必要的工作簿或工作表部件')
  let xml
  try { xml = utf8.decode(bytes) } catch { error() }
  if (illegal.test(xml)) error()
  xml = xml.replace(/\r\n?/g, '\n')
  const header = xml.match(/^<\?xml\s+version\s*=\s*["']1\.0["'](?:\s+encoding\s*=\s*["']utf-?8["'])?(?:\s+standalone\s*=\s*["'](?:yes|no)["'])?\s*\?>/i)
  let pos = header?.[0].length || 0
  const name = /[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?/y
  const space = /[\t\n ]*/y
  function take(pattern) {
    pattern.lastIndex = pos
    const value = pattern.exec(xml)
    if (!value) error()
    pos = pattern.lastIndex
    return value[0]
  }
  const stack = []
  let root
  function text(value) {
    const node = stack.at(-1)
    if (node && ['t', 'v', 'definedName'].includes(node.tag)) {
      if (node.text.length + value.length > 65536) throw new Error('XLSX 单元格文本过长')
      node.text += value
    } else if ((!node || ['sheetData', 'row', 'c', 'is', 'si', 'sst'].includes(node.tag)) && value.trim()) error()
  }
  while (pos < xml.length) {
    if (xml[pos] !== '<') {
      const next = xml.indexOf('<', pos)
      const chunk = xml.slice(pos, next < 0 ? xml.length : next)
      if (chunk.includes(']]>')) error()
      text(decode(chunk))
      pos += chunk.length
      continue
    }
    if (xml.startsWith('<!--', pos)) {
      const end = xml.indexOf('--', pos + 4)
      if (end < 0 || xml[end + 2] !== '>') error()
      pos = end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', pos)) {
      const end = xml.indexOf(']]>', pos + 9)
      if (!stack.length || end < 0) error()
      text(xml.slice(pos + 9, end))
      pos = end + 3
      continue
    }
    if (xml.startsWith('</', pos)) {
      pos += 2
      const node = stack.pop()
      if (!node || node.qname !== take(name)) error()
      take(space)
      if (xml[pos++] !== '>') error()
      events.close?.(node)
      continue
    }
    pos++
    if (++budget.nodes > 500000 || stack.length >= 64) throw new Error('XLSX XML 层级或节点数超限')
    const qname = take(name)
    const parent = stack.at(-1)
    if (parent && ['t', 'v', 'definedName'].includes(parent.tag)) error()
    const ns = Object.create(parent?.ns ?? null)
    const attrs = Object.create(null)
    let n = 0
    while (true) {
      const spacing = take(space)
      if (xml[pos] === '>' || xml[pos] === '/') break
      if (!spacing || ++n > 128) error()
      const key = take(name)
      if (Object.hasOwn(attrs, key)) error()
      take(space)
      if (xml[pos++] !== '=') error()
      take(space)
      const quote = xml[pos++]
      if (quote !== '"' && quote !== "'") error()
      const end = xml.indexOf(quote, pos)
      if (end < 0 || end - pos > 65536) error()
      const raw = xml.slice(pos, end)
      if (raw.includes('<')) error()
      const value = attrs[key] = decode(raw)
      if (key === 'xmlns') ns[''] = value
      if (key.startsWith('xmlns:')) ns[key.slice(6)] = value
      pos = end + 1
    }
    const self = xml[pos] === '/'
    if (self) pos++
    if (xml[pos++] !== '>') error()
    const colon = qname.indexOf(':')
    const tag = qname.slice(colon + 1)
    const uri = ns[colon < 0 ? '' : qname.slice(0, colon)]
    if (!uri) error()
    const node = { tag, qname, parent, attrs, ns, uri, text: '' }
    if (!parent) {
      if (root || tag !== rootName || !namespaces.includes(uri)) error()
      root = node
    }
    if (/^(?:f|formula\d*|calculatedColumnFormula|totalsRowFormula|externalReference|externalLink|oleObject|ddeLink)$/i.test(tag)) {
      throw new Error('XLSX 不允许公式、嵌入对象或外部链接，请另存为纯值工作簿')
    }
    if (tag === 'definedName' && !/^_xlnm\.(?:_FilterDatabase|Print_Area|Print_Titles)$/i.test(attrs.name || '')) {
      throw new Error('XLSX 不支持自定义名称或命名公式')
    }
    events.open?.(node)
    if (self) events.close?.(node)
    else stack.push(node)
  }
  if (stack.length || !root) error()
}
