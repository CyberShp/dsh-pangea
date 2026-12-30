import { constants } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { lstat, open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { sensitiveVerificationText } from './verification-redaction.js'

const fields = ['command', 'stdout', 'stderr', 'body']
const pageBytes = 64 * 1024
const peekBytes = 8 * 1024
const cutMarker = /…（输出过长，中间已省略 \d+ 字符）…/
const error = (statusCode, message) => Object.assign(new Error(message), { statusCode })

// Do not use paths from the request or from the receipt. All names below are
// derived from verified identities under the canonical data root.
async function withFile(file, read) {
  const entry = await lstat(file)
  if (!entry.isFile() || entry.nlink !== 1 || await realpath(file) !== file) throw error(403, '回执文件路径异常')
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const stat = await handle.stat()
    if (stat.ino !== entry.ino || stat.dev !== entry.dev || !stat.isFile() || stat.nlink !== 1) throw error(409, '回执文件已变化')
    return await read(handle, stat)
  } finally { await handle.close() }
}

async function bytes(handle, start, length) {
  const buffer = Buffer.alloc(length)
  let pos = 0
  while (pos < length) {
    const { bytesRead } = await handle.read(buffer, pos, length - pos, start + pos)
    if (!bytesRead) throw error(409, '回执文件已变化')
    pos += bytesRead
  }
  return buffer
}

// Index byte locations, not response content. Readers for the same snapshot
// share the scan. A growing append-only transcript only needs its new lines.
const identities = new Map()
const indexes = new Map()
const fingerprint = stat => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
function remember(cache, file, value, limit) {
  cache.delete(file)
  cache.set(file, value)
  if (cache.size > limit) cache.delete(cache.keys().next().value)
  value.ready.catch(() => { if (cache.get(file) === value) cache.delete(file) })
}

// A saved record may include large case definitions. Keep only the task
// identity, never its environment or the contents of the worker prompt.
async function identity(dir) {
  const file = path.join(dir, 'record.json')
  return withFile(file, (handle, stat) => {
    const stamp = fingerprint(stat)
    const known = identities.get(file)
    if (known?.stamp === stamp) return known.ready
    const ready = handle.readFile('utf8').then(text => {
      const { id, run_id } = JSON.parse(text)
      return { id, run_id: typeof run_id === 'string' ? run_id : undefined }
    })
    remember(identities, file, { stamp, ready }, 8)
    return ready
  })
}

async function receiptIndex(handle, stat, id, previous) {
  const prior = previous && await previous.ready
  const extend = prior && prior.complete && stat.size > previous.stat.size &&
    stat.ino === previous.stat.ino && stat.dev === previous.stat.dev
  const locations = extend ? prior.locations : new Map()
  let offset = extend ? previous.stat.size : 0
  let pending = Buffer.alloc(0)
  function add(data) {
    let row
    try { row = JSON.parse(data.toString()) } catch { return }
    const key = row?.command_id
    if (typeof key !== 'string' || key.length > 40 || (row.session_id != null && row.session_id !== id)) return
    locations.set(key, locations.has(key) ? null : { offset, length: data.length })
  }
  for (let pos = offset; pos < stat.size; pos += pageBytes) {
    const part = await bytes(handle, pos, Math.min(pageBytes, stat.size - pos))
    const chunk = pending.length ? Buffer.concat([pending, part]) : part
    let start = 0
    for (let end; (end = chunk.indexOf(10, start)) !== -1; start = end + 1) {
      add(chunk.subarray(start, end))
      offset += end - start + 1
    }
    pending = chunk.subarray(start)
  }
  if (pending.length) add(pending)
  return { locations, complete: !pending.length }
}

async function receipt(dir, id, key) {
  const file = path.join(dir, 'ssh-transcript.jsonl')
  return withFile(file, async (handle, stat) => {
    let index = indexes.get(file)
    if (!index || fingerprint(index.stat) !== fingerprint(stat)) {
      index = { stat, ready: receiptIndex(handle, stat, id, index) }
      remember(indexes, file, index, 8)
    }
    const position = (await index.ready).locations.get(key)
    if (position === null) throw error(409, '命令回执编号重复，无法定位')
    if (!position) throw error(404, '未找到该命令回执')
    const row = JSON.parse((await bytes(handle, position.offset, position.length)).toString())
    if (row.command_id !== key || (row.session_id != null && row.session_id !== id)) throw error(409, '命令回执与核验任务不匹配')
    return row
  })
}

// Detect secrets before cutting pages, including a key or credential that
// starts on one page and ends on the next. Cache only hidden byte intervals.
const sensitive = /pass(?:word|phrase|wd)|authorization|credential|(?:api|private|access)[_ -]?key|secret|cookie|token\b|token[_-]|\b(?:bearer|basic)\s+[\w+./=-]+|sshpass|(?:^|\s)--?(?:user|pass|password|token|api-key|u)(?:\s|=)|\bsk-[\w-]{10,}|\b[a-z]+:\/\/[^\s/]*@|(?:^|\s)-p(?:=|\s+)(?!\d+\b)|密码|口令|密钥/i
const beginKey = /-----BEGIN [\w ]*PRIVATE KEY-----/
const endKey = /-----END [\w ]*PRIVATE KEY-----/
const pendingSecret = /(?:password|passwd|passphrase|token|secret|密码|口令)["']?\s*[:=：]\s*$/i
const masks = new Map()
function scanner(legacy = false) {
  const spans = []
  // Archive pages are byte windows. A multibyte credential label can start
  // in one window and end in the next, including inside a single character.
  const decoder = new StringDecoder('utf8')
  let pos = 0, start = 0, carry = '', hidden = false, key = false, next = false
  function push(buffer, final) {
    let cursor = 0
    while (cursor < buffer.length) {
      const newline = buffer.indexOf(10, cursor)
      const stop = newline === -1 ? buffer.length : newline + 1
      const line = carry + decoder.write(buffer.subarray(cursor, stop))
      // A short diagnostic can end this page at "密码" and continue with
      // "校验失败" on the next one. Classify it only after reading the rest.
      if (newline === -1 && !final && line.length <= 256) {
        carry = line
        pos += stop - cursor
        break
      }
      hidden ||= next || key || sensitiveVerificationText(line, sensitive)
      if (beginKey.test(line)) key = true
      if (endKey.test(line)) { hidden = true; key = false }
      pos += stop - cursor
      cursor = stop
      if (newline === -1 && !final) { carry = line.slice(-256); break }
      if (hidden) {
        const end = pos - Number(newline !== -1)
        if (spans.at(-1)?.[1] === start - 1) spans.at(-1)[1] = end
        else spans.push([start, end])
      }
      next = pendingSecret.test(line) || (legacy && cutMarker.test(line))
      hidden = false
      start = pos
      carry = ''
    }
  }
  return { spans, push }
}

function filtered(data, start, spans) {
  let output = '', cursor = 0
  for (const [from, to] of spans) {
    if (from >= start + data.length) break
    if (to <= start) continue
    if (from >= start) {
      output += data.toString('utf8', cursor, from - start)
      output += '*'.repeat(Math.min(3, to - from, start + data.length - from))
    }
    cursor = to - start
  }
  return output + data.toString('utf8', cursor)
}

async function storedMasks(file, handle, stat) {
  const stamp = fingerprint(stat)
  const known = masks.get(file)
  if (known?.stamp === stamp) return known.ready
  const ready = (async () => {
    const scan = scanner()
    for (let pos = 0; pos < stat.size; pos += pageBytes) {
      const data = await bytes(handle, pos, Math.min(pageBytes, stat.size - pos))
      scan.push(data, pos + data.length === stat.size)
    }
    return scan.spans
  })()
  remember(masks, file, { stamp, ready }, 32)
  return ready
}

function page(data, offset, size, spans) {
  if (offset > size || (data[0] & 0xc0) === 0x80) throw error(400, '无效的回显偏移')
  let length = Math.min(data.length, pageBytes)
  while (length && (data[length] & 0xc0) === 0x80) length--
  return { text: filtered(data.subarray(0, length), offset, spans), redacted: !!spans.length,
    next: offset + length < size ? offset + length : null }
}

function preview(field, data, legacy = false) {
  const scan = scanner(legacy)
  scan.push(data, true)
  return shortText(field, filtered(data, 0, scan.spans), !!scan.spans.length)
}

function shortText(field, text, redacted, clipped = false) {
  let value = text
  if (field === 'command') {
    if (value.length > 720) value = value.slice(0, 720) + '…'
  } else {
    const lines = value.split(/\r?\n/)
    if (lines.at(-1) === '') lines.pop()
    if (lines.length > 10) value = [...lines.slice(0, 5), '…', ...lines.slice(-5)].join('\n')
    if (value.length > 1200) value = value.slice(0, 600) + '\n…\n' + value.slice(-600)
  }
  return { text: value, redacted, more: clipped || value !== text }
}

// Only the scoped detail API can read this bounded, in-memory tail. Keep
// masking state across packets AND across the rolling window; an omitted
// password label or private-key header must still hide subsequent data.
function liveTail() {
  const decoder = new StringDecoder('utf8')
  let previous = '', pending = '', key = false, next = false, overflow = false, hidden = false
  const conceal = line => overflow || key || next || sensitiveVerificationText(line, sensitive) || beginKey.test(line) || endKey.test(line)
  return {
    append(chunk) {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
      const lines = (pending + text).split('\n')
      pending = lines.pop()
      let completed = ''
      for (const line of lines) {
        const mask = conceal(line)
        completed += (mask ? '***' : line) + '\n'
        hidden ||= mask
        if (beginKey.test(line)) key = true
        if (endKey.test(line)) key = false
        next = pendingSecret.test(line)
        overflow = false
      }
      if (completed) previous = (previous + completed).slice(-peekBytes)
      if (pending.length > peekBytes) {
        if (beginKey.test(pending)) key = true
        pending = pending.slice(-256)
        overflow = true
      }
    },
    read(field) {
      const mask = pending && conceal(pending)
      return shortText(field, previous + (mask ? '***' : pending), Boolean(hidden || mask))
    },
  }
}

export function livePreview(command) {
  const cmd = preview('command', Buffer.from(command || ''))
  const tails = { stdout: liveTail(), stderr: liveTail(), body: liveTail() }
  return {
    append: (field, chunk) => { if (Object.hasOwn(tails, field)) tails[field].append(chunk) },
    read() {
      const result = { command: cmd.text, redacted: cmd.redacted, streaming: true, more: {} }
      for (const [name, tail] of Object.entries(tails)) {
        const value = tail.read(name)
        result[name] = value.text
        result.redacted ||= value.redacted
      }
      return result
    },
  }
}

async function readField(dir, row, field, offset) {
  const archive = field !== 'command' && row.full_output?.[field]
  const raw = typeof row[field] === 'string' ? row[field] : ''
  if (field === 'command' && ['interactive', 'http'].includes(row.kind)) {
    // Interactive sends may be bare answers to login prompts.
    return { text: '', redacted: !!raw, more: false, next: null }
  }
  if (archive?.state === 'stored') {
    const file = path.join(dir, 'output', row.command_id + '.' + field + '.txt')
    try {
      return await withFile(file, async (handle, stat) => {
        if (stat.size !== archive.bytes) throw error(409, '回显文件大小与回执不一致')
        if (offset == null) {
          if (stat.size <= 2 * peekBytes) return preview(field, await bytes(handle, 0, stat.size))
          const head = await bytes(handle, 0, peekBytes)
          const tail = await bytes(handle, stat.size - peekBytes, peekBytes)
          // Normally the two small windows contain complete lines. For a
          // long single line (including a credential whose label may be in
          // the omitted middle) or the tail of a private key, use the same
          // byte masks as full pages. Never splice two unfiltered fragments.
          const first = head.toString().split('\n', 8)
          const last = tail.toString().split('\n')
          if (first.length === 8 && last.length > 7 && !endKey.test(tail.toString()) && !beginKey.test(head.toString())) {
            const excerpt = first.slice(0, 7).concat(last.slice(-7)).join('\n')
            return { ...preview(field, Buffer.from(excerpt)), more: true }
          }
          const spans = await storedMasks(file, handle, stat)
          return shortText(field, filtered(head, 0, spans) + '\n…\n' + filtered(tail, stat.size - peekBytes, spans),
            !!spans.length, true)
        }
        if (offset > stat.size) throw error(400, '无效的回显偏移')
        const spans = await storedMasks(file, handle, stat)
        const data = await bytes(handle, offset, Math.min(stat.size - offset, pageBytes + 1))
        return page(data, offset, stat.size, spans)
      })
    } catch (reason) {
      if (reason.code !== 'ENOENT') throw reason
      if (offset) throw error(409, '完整回显已不可用')
    }
  }
  // The old truncation marker can split a credential from its label.
  // Treat the first incomplete line after that gap as sensitive.
  const partial = !!archive || cutMarker.test(raw)
  const data = Buffer.from(raw)
  if (offset == null) return { ...preview(field, data, partial), partial }
  const scan = scanner(partial)
  scan.push(data, true)
  return { ...page(data.subarray(offset), offset, data.length, scan.spans), partial }
}

export async function readVerificationOutput(dataRoot, query, service) {
  const id = query.get('verify_id'), key = query.get('command_id')
  const field = query.get('field'), offset = query.get('offset') ?? '0'
  if (!/^[\w-][\w.-]{0,127}$/.test(id || '') || !/^[\w-][\w.-]{0,39}$/.test(key || '') ||
    id.endsWith('.') || key.endsWith('.') || (field != null && !fields.includes(field)) ||
    !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)) || (field == null && query.has('offset')) ||
    ['verify_id', 'run_id', 'command_id', 'field', 'offset'].some(k => query.getAll(k).length > 1)) throw error(400, '无效的核验回执请求')
  try {
    const dir = path.join(await realpath(dataRoot), '.pangea', 'live-verification', id)
    const record = await identity(dir)
    if (record.id !== id || (query.has('run_id') && query.get('run_id') !== (record.run_id ?? ''))) throw error(409, '核验任务不匹配')
    const reply = { status: 'ok', id, run_id: record.run_id, command_id: key, partial: false, redacted: false }
    // A stream token is never inserted into the immutable transcript index.
    if (/^live-[0-9a-f]{32}$/.test(key)) {
      if (field) throw error(400, '运行中仅提供实时预览')
      const value = service?.readLivePreview?.(dataRoot, id, key)
      if (!value) throw error(404, '实时预览已结束')
      return { ...reply, ...value }
    }
    const row = await receipt(dir, id, key)
    if (!field) reply.more = {}
    for (const name of field ? [field] : fields) {
      const value = await readField(dir, row, name, field ? Number(offset) : null)
      if (field) Object.assign(reply, { field, text: value.text, next: value.next })
      else {
        reply[name] = value.text
        reply.more[name] = value.more
      }
      if (value.partial) reply.partial = true
      if (value.redacted) reply.redacted = true
    }
    if (reply.partial) reply.notice = '旧记录已截断或完整回显不可用，仅显示已保存的摘要。'
    return reply
  } catch (reason) {
    if (reason.statusCode) throw reason
    if (reason.code === 'ENOENT') throw error(404, '未找到核验回执')
    throw error(500, '无法读取核验回执，请检查任务文件和读取权限')
  }
}

// Apply the same multiline masking before including snippets in a case report.
export function maskedCaseText(text, limit = 1024) {
  if (typeof text !== 'string' || !text) return ''
  const data = Buffer.from(text)
  const scan = scanner(true)
  scan.push(data, true)
  const safe = filtered(data, 0, scan.spans)
  return safe.length > limit ? safe.slice(0, limit) + '…' : safe
}

// A report remains available if the transcript has since been rotated.
export async function savedCaseReport(dataRoot, task) {
  const dir = path.join(await realpath(dataRoot), '.pangea', 'live-verification', task.id)
  const report = await withFile(path.join(dir, 'verification-report.json'), async handle =>
    JSON.parse(await handle.readFile('utf8')))
  if (report?.kind !== 'case-verification-report' || report.verify_id !== task.id ||
      report.run_id !== task.run_id || report.diagnostic?.saved_at !== task.diagnostic?.saved_at) {
    throw error(409, '过程报告与当前任务不一致')
  }
  return report
}
