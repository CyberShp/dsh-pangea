import { constants } from 'node:fs'
import { lstat, open, readFile } from 'node:fs/promises'
import path from 'node:path'
import { sensitiveVerificationText } from './verification-redaction.js'

// This is an append-only display journal, not a command queue. Never read a
// referenced path, run a command or use an agent assertion to grant execution.
const eventLimit = 96 * 1024
const journalLimit = 8 * 1024 * 1024
const kinds = ['plan', 'retry', 'evidence', 'blocked']
const secret = /pass(?:word|phrase|wd)|authorization|credential|secret|cookie|(?:private|api|access)[_ -]?key|token\b|token[_-]|sshpass|\b(?:bearer|basic)\s+\S+|\bsk-[\w-]{10,}|\b[a-z]+:\/\/[^\s/]*@|(?:^|\s)--?(?:user|pass|u)(?:\s|=)|(?:^|\s)-p(?:=|\s+)(?!\d+\b)|密码|口令|密钥|凭据/i
const expect = (ok, message) => { if (!ok) throw new Error('核验计划：' + message) }

function normalize(event, targets, token) {
  const { kind, case_key, step, at } = event
  const target = targets.get(case_key)
  expect(target && typeof case_key === 'string' && !(token && case_key.includes(token)) && kinds.includes(kind),
    '请核对原 target_key 和 kind')
  const checkStep = value => {
    expect(Number.isSafeInteger(value) && value > 0 && value <= target.steps?.length,
      `step 必须是当前目标的原步骤序号（1..${target.steps?.length || 1}）`)
    return value
  }
  const text = (raw, limit = 1024) => {
    const value = typeof raw === 'string' && raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
    expect(value, '缺少必要的文字内容')
    if (sensitiveVerificationText(value, secret) || (token && value.includes(token))) return '[敏感内容已隐藏]'
    return value.length <= limit ? value : value.slice(0, limit) + '…'
  }
  const strings = (value, size) => {
    expect(Array.isArray(value) && value.length <= 64, '请使用精简的字符串数组')
    return value.map(item => text(item, size))
  }
  const row = { kind, case_key, at }
  if (kind === 'plan') {
    row.summary = text(event.summary, 2048)
    if (event.business) {
      expect(Array.isArray(event.business) && event.business.length <= 32, '请按实际业务列出对象')
      row.business = event.business.map(({ name, mode, objects }) => ({
        name: text(name, 128), ...(mode && { mode: text(mode, 256) }),
        ...(objects && { objects: strings(objects, 256) }),
      }))
    }
  } else {
    row.step = checkStep(step)
    row.reason = text(event.reason, 2048)
    const ids = event.command_ids || []
    expect(Array.isArray(ids) && ids.length <= 64 && ids.every(id =>
      typeof id === 'string' && /^[\w-][\w.-]{0,39}$/.test(id) && !secret.test(id) && !(token && id.includes(token))),
    'command_ids 必须是本次回执编号数组')
    const distinct = [...new Set(ids)]
    if (kind === 'retry') expect(distinct.length >= 2, '更换命令前请引用首次尝试和只读复查的回执')
    if (kind === 'evidence') expect(distinct.length, '实际观测必须引用回执')
    if (ids.length) row.command_ids = distinct
  }
  if (kind === 'plan' || kind === 'retry') {
    expect(Array.isArray(event.steps) && event.steps.length, '请提供 steps')
    row.steps = event.steps.map(item => {
      const entry = { step: checkStep(item.step), title: text(item.title, 256) }
      if (kind === 'retry') expect(item.step === step && item.commands?.length, '重试只能更新当前步骤的命令')
      for (const key of ['commands', 'parameters', 'sources']) {
        if (item[key]) entry[key] = strings(item[key], key === 'commands' ? 4096 : 1024)
      }
      for (const key of ['target', 'criteria', 'excerpt', 'gap']) {
        if (item[key]) entry[key] = text(item[key], key === 'excerpt' ? 3000 : 1024)
      }
      return entry
    })
  }
  return row
}

function receiptIndex(rows, id) {
  const index = new Map()
  for (const row of rows) {
    if (row?.phase !== 'worker' || (row.session_id && row.session_id !== id)) continue
    index.set(row.command_id, index.has(row.command_id) ? null : row)
  }
  return index
}

function bound(row, index, single) {
  if (!row.command_ids) return true
  const entries = row.command_ids.map(id => index.get(id))
  if (entries.some(entry => !entry || (entry.case_key ? entry.case_key !== row.case_key : !single))) return false
  // A baseline may be cited alongside the current observation, never alone
  // as proof of a later step. A legacy receipt may lack a step annotation.
  if (row.kind === 'evidence') return entries.some(entry => !entry.step || entry.step === row.step)
  if (row.kind !== 'retry') return true
  // This only checks receipt ownership and order. A zero exit alone cannot
  // establish whether an operation took effect or whether retry is permitted.
  const last = entries.at(-1)
  return entries.every(entry => !entry.step || entry.step === row.step)
    && !last.blocked && !last.timed_out && !last.error && last.success !== false && last.exit_code === 0
    && (!last.seq || !entries[0].seq || last.seq > entries[0].seq)
}

// The worker also writes to scratch. Reject redirected or linked journals,
// revalidate on every host read and tolerate a truncated final line.
async function journal(dir, append, use) {
  const file = path.join(dir, 'work-plan.jsonl')
  expect((await lstat(dir)).isDirectory(), '任务目录异常')
  const flags = append ? constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT : constants.O_RDONLY
  const handle = await open(file, flags | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0), 0o600)
  try {
    const stat = await handle.stat(), entry = await lstat(file)
    expect(stat.isFile() && stat.nlink === 1 && entry.isFile() && entry.ino === stat.ino && entry.dev === stat.dev, '记录路径异常')
    expect(stat.size <= journalLimit, '记录过大')
    return await use(handle, stat.size)
  } finally { await handle.close() }
}

export async function publishWorkPlan(payload, configPath, config) {
  expect(configPath, '缺少本次网关配置')
  const dir = path.dirname(path.resolve(configPath))
  const cfg = config ?? JSON.parse(await readFile(configPath, 'utf8'))
  expect(cfg.work_plan === true, '本任务未启用进度记录')
  const input = JSON.parse(await readFile(path.join(dir, 'input.json'), 'utf8'))
  expect(input.mode === 'case' && (!cfg.session_id || cfg.session_id === input.verify_id), '任务不匹配')
  const targets = new Map(input.targets.map(t => [t.target_key, t]))
  expect(Buffer.byteLength(JSON.stringify(payload)) <= eventLimit, '请缩短计划和摘录')
  const row = normalize({ ...payload, at: new Date().toISOString() }, targets, cfg.token)
  if (row.command_ids) {
    const ids = new Set(row.command_ids)
    const receipts = []
    const handle = await open(path.join(dir, '..', 'ssh-transcript.jsonl'), constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      for await (const line of handle.readLines({ autoClose: false })) {
        try {
          const entry = JSON.parse(line)
          if (ids.has(entry?.command_id)) receipts.push(entry)
        } catch {}
      }
    } finally { await handle.close() }
    expect(bound(row, receiptIndex(receipts, input.verify_id), targets.size === 1), '回执缺失、归属不符或未取得成功复查回执')
  }
  const line = JSON.stringify(row) + '\n'
  expect(Buffer.byteLength(line) <= eventLimit, '请缩短计划和摘录')
  await journal(dir, true, async (handle, size) => {
    expect(size + Buffer.byteLength(line) <= journalLimit, '记录已满')
    await handle.appendFile(line)
  })
  return { ok: true, kind: row.kind, case_key: row.case_key, at: row.at }
}

export async function readWorkPlan(configPath, targets, transcript) {
  try {
    const dir = path.dirname(path.resolve(configPath))
    const byKey = new Map(targets.map(t => [t.target_key, t]))
    const index = transcript && receiptIndex(transcript, path.basename(path.dirname(dir)))
    return await journal(dir, false, async (handle, size) => {
      const rows = []
      const data = Buffer.alloc(size)
      let offset = 0
      while (offset < size) {
        const { bytesRead } = await handle.read(data, offset, size - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      for (const line of data.toString('utf8', 0, offset).split('\n')) {
        if (!line || Buffer.byteLength(line) > eventLimit) continue
        try {
          const item = JSON.parse(line)
          if (typeof item.at !== 'string' || new Date(item.at).toISOString() !== item.at) continue
          const row = normalize(item, byKey)
          if (!index || bound(row, index, byKey.size === 1)) rows.push(row)
        } catch { /* A malformed progress hint must not hide other steps. */ }
      }
      return rows
    })
  } catch { return [] }
}
