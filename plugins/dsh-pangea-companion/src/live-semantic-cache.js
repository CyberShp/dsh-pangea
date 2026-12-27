import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

const maxBytes = 32 * 1024
const filePattern = /^intent-[a-f0-9]{64}\.dat$/
const isPrivate = stat => !process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o077))
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const tag = (secret, id, body) => createHmac('sha256', secret).update(id).update(body).digest()

// Resolve existing ancestors even before the caller has created a project.
async function canonical(file) {
  try { return await realpath(file) } catch (error) {
    const parent = path.dirname(file)
    if (error.code !== 'ENOENT' || file === parent) throw error
    return path.join(await canonical(parent), path.basename(file))
  }
}

async function privateFile(file, limit) {
  const before = await lstat(file)
  if (!before.isFile() || !isPrivate(before) || before.size > limit) throw new Error('不可用的语义缓存文件')
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const stat = await handle.stat()
    if (stat.dev !== before.dev || stat.ino !== before.ino || stat.size > limit) throw new Error('缓存文件已更换')
    return await handle.readFile()
  } finally { await handle.close() }
}

// Publish completed values by rename. The authentication key must never
// replace a key concurrently established by another process.
async function publish(file, bytes, exclusive = false) {
  const temp = file + '.' + randomUUID() + '.tmp'
  const handle = await open(temp, 'wx', 0o600)
  try {
    try { await handle.writeFile(bytes) } finally { await handle.close() }
    if (exclusive) await link(temp, file)
    else await rename(temp, file)
  } finally { await unlink(temp).catch(() => {}) }
}

async function openStore(root, project) {
  const relative = path.relative(project, await canonical(root))
  if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) return
  await mkdir(root, { recursive: true, mode: 0o700 })
  const stat = await lstat(root)
  if (!stat.isDirectory() || !isPrivate(stat)) return
  const file = path.join(root, 'intent-v1.key')
  let secret
  try { secret = await privateFile(file, 32) } catch (err) {
    if (err.code !== 'ENOENT') throw err
    try { await publish(file, randomBytes(32), true) } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    secret = await privateFile(file, 32)
  }
  if (secret.length === 32) return secret
}

async function lookup(file, secret, id, ttlMs, validate) {
  const bytes = await privateFile(file, maxBytes)
  if (bytes.length <= 32) return
  const body = bytes.subarray(32)
  if (!timingSafeEqual(bytes.subarray(0, 32), tag(secret, id, body))) return
  const { at, value } = JSON.parse(body.toString('utf8'))
  const age = Date.now() - at
  if (Number.isSafeInteger(at) && age >= 0 && age < ttlMs && validate(value) === true) return value
}

// Only evict this module's own files. Hits need no directory scan.
async function trim(root, limit) {
  const names = (await readdir(root)).filter(name => filePattern.test(name))
  if (names.length <= limit) return
  const entries = await Promise.all(names.map(async name => {
    const file = path.join(root, name)
    const stat = await lstat(file).catch(() => null)
    return stat?.isFile() && isPrivate(stat) ? { file, time: stat.mtimeMs } : null
  }))
  const sorted = entries.filter(Boolean).sort((a, b) => b.time - a.time || b.file.localeCompare(a.file))
  for (const { file } of sorted.slice(limit)) await unlink(file).catch(() => {})
}

function subscribe(job, signal, shared, validate) {
  job.count++
  return new Promise((resolve, reject) => {
    let waiting = true
    function leave() {
      waiting = false
      signal?.removeEventListener('abort', cancel)
      job.count--
    }
    function cancel() {
      leave()
      if (!job.count) job.controller.abort()
      reject(signal.reason)
    }
    signal?.addEventListener('abort', cancel, { once: true })
    job.result.then(({ value, status }) => {
      if (!waiting) return
      leave()
      if (shared && validate(value) !== true) throw new Error('共享语义解析结果未通过校验')
      resolve({ value: structuredClone(value), status: shared ? 'shared' : status })
    }, error => {
      if (waiting) { leave(); reject(error) }
    }).catch(reject)
  })
}

// cacheRoot must be a dedicated host-owned directory outside the project.
// The caller supplies a digest of its parser version, model and full input.
// Only the validated compact intent is stored, never the source or a grant.
export function createSemanticCache({
  cacheRoot = path.join(homedir(), '.pangea-semantic-cache-v1'),
  maxEntries = 512, ttlMs = 7 * 24 * 60 * 60 * 1000,
} = {}) {
  if (!path.isAbsolute(cacheRoot) || !Number.isSafeInteger(maxEntries) || maxEntries < 1 ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new TypeError('语义缓存配置无效')
  const pending = new Map()

  async function evaluate(project, id, compute, validate, signal) {
    const secret = project && await openStore(cacheRoot, project).catch(() => null)
    const file = path.join(cacheRoot, 'intent-' + id + '.dat')
    if (secret) {
      const hit = await lookup(file, secret, id, ttlMs, validate).catch(() => undefined)
      if (hit !== undefined) return { value: hit, status: 'hit' }
    }
    signal.throwIfAborted()
    const value = await compute({ signal })
    signal.throwIfAborted()
    if (!value || typeof value !== 'object' || Array.isArray(value) || validate(value) !== true) {
      throw new Error('语义解析结果未通过校验')
    }
    if (secret) {
      const body = Buffer.from(JSON.stringify({ at: Date.now(), value }))
      if (body.length + 32 <= maxBytes) {
        const bytes = Buffer.concat([tag(secret, id, body), body])
        try {
          await publish(file, bytes)
          await trim(cacheRoot, maxEntries).catch(() => {})
          return { value, status: 'miss' }
        } catch { /* A read-only profile must not prevent analysis. */ }
      }
    }
    return { value, status: 'uncached' }
  }

  async function getOrCompute({ dataRoot, key, compute, validate, signal }) {
    signal?.throwIfAborted()
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key) || typeof dataRoot !== 'string' ||
        !dataRoot.trim() || typeof validate !== 'function' || typeof compute !== 'function') throw new TypeError('语义缓存请求无效')
    const scope = path.resolve(dataRoot)
    const project = await canonical(scope).catch(() => null)
    signal?.throwIfAborted()
    const id = digest(['intent-v1', scope, project, key])
    const active = pending.get(id)
    if (active && !active.controller.signal.aborted) return subscribe(active, signal, true, validate)
    const job = { count: 0, controller: new AbortController() }
    pending.set(id, job)
    job.result = evaluate(project, id, compute, validate, job.controller.signal).finally(() => {
      if (pending.get(id) === job) pending.delete(id)
    })
    return subscribe(job, signal, false, validate)
  }
  return { getOrCompute }
}
