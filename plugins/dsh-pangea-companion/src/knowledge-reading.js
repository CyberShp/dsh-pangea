// Parse a deliberately small set of blocks. All document content stays in text nodes.
const heading = /^ {0,3}(#{1,6})[ \t]+(.+)$/
const fence = /^ {0,3}(`{3,}|~{3,})/
const bullet = /^( {0,3})([-+*]|\d{1,9}[.)])([ \t]+)(.+)$/
const quote = /^ {0,3}>[ \t]?/
const divider = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const detail = /^  (恢复回显 |Python 流程 )/
const recovery = /^  写入前预登记恢复 topo\.\S+ → /
const step = /^(#\d+)[ \t](.*)$/
const output = /^输出\s+\w+\s*=/
const linesOf = text => String(text ?? '').split(/\r\n?|\n/)

function inline(text, h) {
  const parts = []
  let start = 0
  for (const match of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__/g)) {
    if (match.index > start) parts.push(text.slice(start, match.index))
    const value = match[1] ?? match[2] ?? match[3]
    parts.push(h ? h(match[1] ? 'code' : 'strong', { key: match.index }, value) : value)
    start = match.index + match[0].length
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts
}

function cells(line) {
  if (!line?.includes('|')) return null
  const fields = ['']
  for (const [part] of line.trim().matchAll(/`[^`]+`|\\\||\||[^`\\|]+|./g)) {
    if (part === '|') fields.push('')
    else fields[fields.length - 1] += part === '\\|' ? '|' : part
  }
  if (fields.length === 1) return null
  if (!fields[0]) fields.shift()
  if (!fields.at(-1)) fields.pop()
  return fields.map(s => s.trim())
}

function readBlocks(lines, titles, depth = 0) {
  // Collapse pathological nesting to ordinary text before it can exhaust the stack.
  if (depth >= 16) return [{ type: 'p', text: lines.join('\n') }]
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const mark = fence.exec(line)?.[1]
    if (mark) {
      const end = new RegExp('^ {0,3}' + mark[0] + '{' + mark.length + ',}[ \\t]*$')
      const start = ++i
      while (i < lines.length && !end.test(lines[i])) i++
      blocks.push({ type: 'pre', text: lines.slice(start, i).join('\n') })
      i++
    } else if (/^(?:    |\t)/.test(line)) {
      const body = []
      while (i < lines.length && /^(?:    |\t|$)/.test(lines[i])) body.push(lines[i++].replace(/^(?:    |\t)/, ''))
      blocks.push({ type: 'pre', text: body.join('\n') })
    } else if (heading.test(line)) {
      const [, hashes, title] = heading.exec(line)
      const text = title.trim().replace(/[ \t]#+$/, '').trimEnd()
      const level = hashes.length
      blocks.push({ type: 'h' + Math.min(4, level + 1), text, index: titles.length })
      titles.push({ level, text, depth, line: i++ })
    } else if (divider.test(line)) {
      blocks.push({ type: 'hr' })
      i++
    } else if (quote.test(line)) {
      const body = []
      while (i < lines.length && quote.test(lines[i])) body.push(lines[i++].replace(quote, ''))
      blocks.push({ type: 'blockquote', children: readBlocks(body, titles, depth + 1) })
    } else if (bullet.test(line)) {
      const [, indent, marker] = bullet.exec(line)
      const ordered = /^\d/.test(marker)
      const items = []
      while (i < lines.length) {
        const m = bullet.exec(lines[i])
        if (!m || m[1] !== indent || /^\d/.test(m[2]) !== ordered || divider.test(lines[i])) break
        const width = m[0].length - m[4].length
        const body = [m[4]]
        i++
        while (i < lines.length) {
          if (!lines[i].trim()) { body.push(''); i++; continue }
          const spaces = lines[i].search(/\S/)
          if (spaces <= indent.length) break
          body.push(lines[i++].slice(Math.min(width, spaces)))
        }
        items.push(readBlocks(body, titles, depth + 1))
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', start: ordered ? parseInt(marker, 10) : undefined, items })
    } else {
      const rule = cells(lines[i + 1])
      const header = rule?.length && rule.every(s => /^:?-{3,}:?$/.test(s)) && cells(line)
      if (header && header.length === rule.length) {
        const rows = []
        i += 2
        while (i < lines.length) {
          const row = cells(lines[i])
          if (!row || row.length !== header.length) break
          rows.push(row)
          i++
        }
        blocks.push({ type: 'table', header, rows })
      } else {
        const last = blocks.at(-1)
        if (last?.type === 'p' && lines[i - 1].trim()) last.text += '\n' + line
        else blocks.push({ type: 'p', text: line })
        i++
      }
    }
  }
  return blocks
}

export function knowledgeSections(text) {
  const overview = String(text ?? '')
  const lines = linesOf(overview)
  const titles = []
  readBlocks(lines, titles)
  const roots = titles.filter(title => !title.depth)
  const names = entries => entries.map(title => inline(title.text).join(''))
  // Only detach the generated, adjacent pair. An ordinary “输入” heading or an
  // example inside a code block must never make a chapter disappear.
  for (let i = roots.length - 1; i > 0; i--) {
    const a = roots[i - 1], b = roots[i]
    if (a.level !== 2 || a.text !== '输入' || b.level !== 2 || b.text !== '命令与回显') continue
    const end = roots[i + 1]?.line ?? lines.length
    const fields = lines.slice(a.line + 1, b.line).filter(s => s.trim())
    if (fields.length !== 1 || /^(?:    |\t)/.test(fields[0])) continue
    const inputs = fields[0].trim()
    if (!inputs.split('、').every(s => /^(?:request|topo)\.[\w-][\w.()[\]=-]*$/.test(s.trim()))) continue
    const body = lines.slice(b.line + 1, end)
    const first = body.findIndex(s => s.trim())
    if (!/^#1[ \t]+\S/.test(body[first] ?? '')) continue
    if (!body.every(s => !s.trim() || step.test(s) || detail.test(s) || recovery.test(s) || output.test(s) || /^  - topo\.\S+ → /.test(s))) continue
    const remaining = [...lines.slice(0, a.line), ...lines.slice(end)]
    if (end === lines.length) while (remaining.length && !remaining.at(-1).trim()) remaining.pop()
    return {
      overview: remaining.join('\n'),
      inputs, commands: body.slice(first, body.findLastIndex(s => s.trim()) + 1).join('\n'),
      headings: names(titles.filter(t => t !== a && t !== b)),
    }
  }
  return { overview, inputs: '', commands: '', headings: names(titles) }
}

export function renderKnowledge(h, text, prefix = 'doc', compare) {
  function render({ type, text, index, items, start, children, header, rows }, key) {
    if (type === 'pre') return h('pre', { key }, h('code', null, text))
    if (type === 'hr') return h('hr', { key })
    if (type === 'blockquote') return h(type, { key }, children.map(render))
    if (items) return h(type, { key, start }, items.map((item, k) => h('li', { key: k }, item.map(render))))
    if (type === 'table') {
      const row = (tag, values, k) => h('tr', { key: k }, values.map((s, j) => h(tag, { key: j }, inline(s, h))))
      return h('div', { key, className: 'kl-table' }, h('table', null,
        h('thead', null, row('th', header, 0)),
        h('tbody', null, rows.map((values, k) => row('td', values, k)))))
    }
    const props = index == null ? { key } : { key, id: prefix + '-' + index }
    return h(type, props, inline(text, h))
  }
  const blocks = readBlocks(linesOf(text), [])
  if (compare === undefined) return h('div', { className: 'kl-markdown' }, blocks.map(render))
  // Mark differing top-level blocks only. Keep all original steps in order on both sides.
  const fingerprint = block => JSON.stringify(block, (k, value) => k === 'index' ? undefined : value)
  const counts = new Map()
  for (const block of readBlocks(linesOf(compare), [])) {
    const value = fingerprint(block)
    counts.set(value, (counts.get(value) || 0) + 1)
  }
  return h('div', { className: 'kl-markdown' }, blocks.map((block, key) => {
    const value = fingerprint(block)
    if (counts.get(value)) {
      counts.set(value, counts.get(value) - 1)
      return render(block, key)
    }
    return h('div', { key, className: 'kl-change ' + prefix }, render(block, 0))
  }))
}

const labels = { send: '设备', check: '核对', cleanup: '恢复', parse: '解析', output: '输出', other: '原文' }
function commandKind(body) {
  if (/^核对\s/.test(body)) return 'check'
  if (/^预登记恢复/.test(body)) return 'cleanup'
  if (/^(?:解析|Python 计算)\s/.test(body)) return 'parse'
  return body.includes(' → ') ? 'send' : 'other'
}

export function commandRows(text) {
  const rows = []
  for (const line of linesOf(text)) {
    const match = step.exec(line)
    if (match) rows.push({ number: match[1], kind: commandKind(match[2]), body: match[2] })
    else if (recovery.test(line) && rows.at(-1)?.kind === 'send')
      rows.push({ number: rows.at(-1).number, kind: 'cleanup', body: line.trim() })
    else if (output.test(line)) rows.push({ number: '', kind: 'output', body: line })
    else if (rows.length) rows.at(-1).body += '\n' + line
    else if (line) rows.push({ number: '', kind: 'other', body: line })
  }
  return rows
}
export function renderCommands(h, text, kindFilter = '') {
  const rows = commandRows(text).filter(row => !kindFilter || row.kind === kindFilter)
  return h('ol', { className: 'kl-commands' }, rows.map(({ number, kind, body }, key) =>
    h('li', { key, className: 'kl-command', 'data-kind': kind },
      h('span', { className: 'kl-step' }, number),
      h('span', { className: 'kl-kind' }, labels[kind]),
      h('code', null, body))))
}
