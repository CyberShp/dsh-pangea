import { pointOwnership } from './fault-injection-points.js'

const sameFile = (a, b) => a.repo_id === b.repo_id && a.path === b.path
const fail = reason => ({ edits: null, evidence: [], reason })
const unique = values => [...new Set(values)]
const list = values => Array.isArray(values) ? values : []

// Ignore comments when finding markers, and ignore literals as well for
// declarations/calls. Preserve offsets so splits copy the original bytes.
function mask(source, literals = true) {
  return source.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g,
    token => literals || token.startsWith('/') ? token.replace(/[^\n]/g, ' ') : token)
}

// Only ordinary C definitions, not calls, prototypes or arbitrary occurrences
// of a symbol. A truncated last definition is common in historical anchors.
function definitions(source) {
  const code = mask(source)
  const signature = /^[ \t]*([A-Za-z_][\w \t*]*?[ \t*])([A-Za-z_]\w*)\s*\([^();{}]*\)\s*\{/gm
  const found = []
  let match
  while ((match = signature.exec(code))) {
    if (/^\s*(?:return|else|if|for|while|switch)\b/.test(match[1])) continue
    const start = match.index
    const body = signature.lastIndex
    let end = body, depth = 1
    while (end < code.length && depth) {
      if (code[end] === '{') depth++
      else if (code[end] === '}') depth--
      end++
    }
    found.push({ name: match[2], local: /\bstatic\b/.test(match[1]), complete: !depth,
      start, end, header: source.slice(start, body) })
    signature.lastIndex = end
  }
  return found
}

// Split a large replacement at unchanged function signatures. Intervening
// changes may only insert a complete static helper around unchanged context.
// Every returned slice is non-overlapping and keeps its own original anchor.
function splitEdit(edit) {
  const before = edit.before ?? '', after = edit.after
  const old = definitions(before), next = definitions(after)
  if (!old.length && !next.length) return [{ edit }]
  if (unique(next.map(f => f.name)).length !== next.length) return null
  const parts = []
  function gap(a, start, end, additions) {
    const b = after.slice(start, end)
    if (a === b) return true
    const fn = additions[0]
    if (additions.length !== 1 || !fn.complete || !fn.local) return false
    const prefix = after.slice(start, fn.start).trimEnd(), suffix = after.slice(fn.end, end).trimStart()
    if (prefix.length + suffix.length > a.length || !a.startsWith(prefix) || !a.endsWith(suffix) ||
      a.slice(prefix.length, a.length - suffix.length).trim()) return false
    parts.push({ edit: { ...edit, before: a, after: b }, helper: fn.name })
    return true
  }
  let left = 0, right = 0, offset = 0
  for (const fn of old) {
    let index = offset
    while (index < next.length && next[index].name !== fn.name) index++
    const match = next[index]
    if (!match || match.header !== fn.header || match.complete !== fn.complete) return null
    if (!gap(before.slice(left, fn.start), right, match.start, next.slice(offset, index))) return null
    const original = before.slice(fn.start, fn.end), replacement = after.slice(match.start, match.end)
    if (original !== replacement) parts.push({ edit: { ...edit, before: original, after: replacement }, symbol: fn.name })
    left = fn.end
    right = match.end
    offset = index + 1
  }
  if (!gap(before.slice(left), right, after.length, next.slice(offset))) return null
  if (parts.length === 1) parts[0].edit = edit
  else if (parts.some(part => !part.edit.before.trim())) return null
  return parts.length ? parts : null
}

function tokens(source) {
  const values = new Set(source.match(/\[FI_HIT:[\p{L}\p{N}_.:+-]+\]|(?<![\w.-])[A-Za-z_]\w*(?![\w.-])/gu))
  for (const value of source.match(/(?<!\\)"[\p{L}\p{N}_.:+-]+"/gu) ?? []) values.add(value)
  return values
}
function markers(point, delivery) {
  const words = tokens([point.enable, point.observe, point.action, point.trigger].filter(v => typeof v === 'string').join('\n'))
  const declared = new Set(list(delivery?.marker_strings))
  const tags = [...words].filter(word => /^(?:FI_(?!HIT$)\w+|\[FI_HIT:[\w.+-]+\])$/.test(word) ||
    (declared.has(word) && /^[A-Za-z]\w*_\w+$/.test(word)))
  if (typeof point.enable === 'string') {
    for (const [, name] of point.enable.matchAll(/\b([A-Z][A-Z0-9]*_[A-Z0-9_]+)\s*=/g)) tags.push(name)
  }
  for (const marker of [point.id, ...list(point.marker_strings)]) {
    if (typeof marker === 'string' && /^(?:[A-Za-z_]\w*_\w+|\[FI_HIT:[\w.+-]+\])$/.test(marker)) tags.push(marker)
  }
  // Short or generic IDs are only direct evidence as declared literal markers.
  if (declared.has(point.id)) tags.push('"' + point.id + '"')
  tags.push('[FI_HIT:' + point.id + ']')
  return unique(tags)
}

function hasNewCall(part, name) {
  const token = new RegExp('\\b' + name + '\\b', 'g')
  const after = mask(part.edit.after)
  const references = [...after.matchAll(token)]
  if (!references.length) return false
  if (part.helper || token.test(mask(part.edit.before ?? '')) ||
    references.some(m => !/^\s*\(/.test(after.slice(m.index + name.length)) ||
      /(?:\.|->|::)\s*$/.test(after.slice(0, m.index)))) return null
  return true
}

// Matching a marker doesn't prove that the marked statement stands alone.
// Look for names introduced by a declaration, assignment, macro or type.
// Ambiguous scope is a reason to refuse a split, never to co-own business code.
function bindings(code) {
  const names = new Set()
  const patterns = [
    /^[ \t]*#[ \t]*(?:define|undef)[ \t]+([A-Za-z_]\w*)/gm,
    /^[ \t]*(?!default\b)([A-Za-z_]\w*)[ \t]*:(?!:)/gm,
    /\b(?:struct|enum|class|union|using)\s+([A-Za-z_]\w*)/g,
    /\b(?!return\b|else\b|case\b|goto\b)[A-Za-z_]\w*[\s*]+([A-Za-z_]\w*)\s*(?=[,;=(\[])/g,
    /,[\s*]*([A-Za-z_]\w*)\s*(?=;)/g,
    /\}\s*([A-Za-z_]\w*)\s*[,;]/g,
    /\(\s*\*\s*([A-Za-z_]\w*)\s*\)/g,
    /\b([A-Za-z_]\w*)\s*(?=(?:[+\-*/%&|^]|<<|>>)?=(?!=)|\+\+|--)/g,
  ]
  for (const pattern of patterns) for (const [, name] of code.matchAll(pattern)) names.add(name)
  for (const [, body] of code.matchAll(/\benum\b[^;{}]*\{([^{}]*)\}/g)) {
    for (const entry of body.split(',')) {
      const name = entry.trim().match(/^[A-Za-z_]\w*/)?.[0]
      if (name) names.add(name)
    }
  }
  return names
}

function crossesOwners(parts) {
  const scope = parts.map(({ edit, owners }) => {
    const before = bindings(mask((edit.before ?? '').replace(/\\\r?\n/g, '')))
    const after = mask(edit.after.replace(/\\\r?\n/g, ''))
    return { owners, names: [...bindings(after)].filter(name => !before.has(name)),
      references: new Set(after.match(/[A-Za-z_]\w*/g)) }
  })
  // E.g. a new shared helper can be removed only after its final user.
  // The converse (a shared helper reading a point-local declaration) is unsafe.
  return scope.some(source => scope.some(user => user.owners.some(id => !source.owners.includes(id))
    && source.names.some(name => user.references.has(name))))
}

export function inferLegacyPoints(result) {
  const points = list(result?.points), edits = list(result?.edits)
  if (!points.length || !edits.length || points.some(p => typeof p?.id !== 'string' || !p.path || !p.repo_id) ||
    edits.some(e => !e?.path || !e.repo_id || typeof e.after !== 'string' || e.after === e.before ||
      (e.before !== null && (typeof e.before !== 'string' || !e.before)))) return fail('历史任务缺少桩点或原始修改记录')
  if (edits.some(e => e.point_ids !== undefined)) return fail('历史任务的桩点归属标注不完整，无法安全补齐')
  const basis = new Map()
  const parts = []
  const tags = points.map(p => markers(p, result.delivery))
  const occurrences = new Map()
  for (const edit of edits) {
    const candidates = points.filter(p => sameFile(p, edit))
    if (points.length === 1) {
      const id = points[0].id
      basis.set(id, '任务仅一个桩点')
      parts.push({ edit, owners: [id] })
      continue
    }
    if (!candidates.length) return fail('有修改无法对应到桩点所在的仓库和文件')
    const slices = candidates.length === 1 ? [{ edit }] : splitEdit(edit)
    if (!slices) return fail('同文件的函数或共用修改无法安全拆分')
    for (const part of slices) {
      const before = tokens(mask(part.edit.before ?? '', false))
      const after = tokens(mask(part.edit.after, false))
      const introduced = tags.map(group => group.filter(tag => !before.has(tag) && after.has(tag)))
      const marked = points.filter((p, i) => introduced[i].length)
      for (const tag of introduced.flat()) occurrences.set(tag, (occurrences.get(tag) ?? 0) + 1)
      if (part.helper) {
        if (marked.length || candidates.some(p => p.symbol === part.helper)) return fail('共用函数中包含桩点专属逻辑')
      } else {
        const symbols = part.symbol ? candidates.filter(p => p.symbol === part.symbol || p.symbol === part.symbol + '()') : []
        const exact = candidates.length === 1 ? candidates : symbols
        const matches = exact.length === 1 ? unique([...exact, ...marked]) : marked
        if (matches.length !== 1 || !candidates.includes(matches[0]) ||
          (symbols.length && !symbols.includes(matches[0]))) return fail('同一文件内缺少唯一的函数或桩点标记，无法确认归属')
        if (exact.length !== 1) part.proof = introduced.flat()
        part.owners = [matches[0].id]
        basis.set(matches[0].id, candidates.length === 1 ? '文件仅一个桩点' : marked.length ? '独立桩点标记' : '独立函数签名')
      }
      parts.push(part)
    }
  }
  if (parts.some(part => part.proof && !part.proof.some(tag => occurrences.get(tag) === 1)))
    return fail('桩点标记重复出现在多处修改中，无法确认归属')
  // The source checkout is validated separately. Refuse obvious sequential
  // edits here: skipping one owner must not remove another owner's anchor.
  if (points.length > 1) {
    for (const { edit } of parts) {
      if (parts.some(({ edit: other }) => other !== edit && sameFile(edit, other) &&
        (edit.before === null || other.before?.includes(edit.before) || other.after.includes(edit.before))))
        return fail('同文件存在重叠或依赖上一步生成的原文，无法独立撤回')
    }
  }
  for (const part of parts.filter(p => p.helper)) {
    const owners = new Set()
    for (const other of parts) {
      if (other === part || !sameFile(other.edit, part.edit)) continue
      const called = hasNewCall(other, part.helper)
      if (called === null) return fail('新增辅助函数存在无法确认的引用')
      if (called) owners.add(other.owners[0])
    }
    if (!owners.size) return fail('找不到新增辅助函数的调用桩点')
    part.owners = points.map(p => p.id).filter(id => owners.has(id))
  }
  if (points.length > 1 && crossesOwners(parts)) return fail('其他桩点引用了本次新增的变量、类型或定义，无法独立撤回')
  const inferred = parts.map(({ edit, owners }) => ({ ...edit, point_ids: owners }))
  const ownership = pointOwnership({ points, edits: inferred })
  if (!ownership.supported || points.some(p => !basis.has(p.id))) return fail('无法核对每个桩点的独占修改和依赖关系')
  return { edits: inferred, evidence: points.map(({ id }) => ({ id, basis: basis.get(id), shared: ownership.shared.includes(id) })) }
}
