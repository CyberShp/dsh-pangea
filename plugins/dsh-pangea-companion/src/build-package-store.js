// Package bytes live outside the workspace and outside the temporary Skill home.
// The receipt is immutable. Only the local copy's state changes on retry/removal.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, lstat, mkdir, open, readdir, readFile, realpath, rename, statfs, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { updateAdmission } from './update-admission.js'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const now = () => new Date().toISOString()
const busy = state => ['queued', 'downloading', 'verifying'].includes(state)
const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { pipeline: true, statusCode }) }
const missing = error => { if (error.code !== 'ENOENT') throw error }
export const safeName = name => typeof name === 'string' && name.length <= 90 && name.trim() &&
  !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
const fileName = row => {
  const given = row.file_name || (/\.[a-z0-9]{1,10}$/i.test(row.artifact_ref) ? row.artifact_ref : row.package_id)
  return safeName(given) && !/\.part$/i.test(given) ? given : 'package.bin'
}
const failure = error => ({
  ENOSPC: '存储空间不足，请清理磁盘或更换目录后重新取包。',
  EACCES: '无法写入存储目录，请检查权限或更换目录。',
  EPERM: '文件被占用或无法写入，请关闭占用程序后重试。',
  FETCH_BINDING: '原构建 Skill 不可用，请检查构建绑定。',
  FETCH_TIMEOUT: '本次取包超时，重试可继续下载。',
  ADAPTER_NOT_CONFIGURED: '取包脚本尚未接入内网制品库。',
  ARTIFACT_EXPIRED: '远端制品已过期，请核对流水线保留期限。',
  ARTIFACT_CHANGED: '远端制品发生变化，未替换原包。',
  RANGE_UNSUPPORTED: '服务不支持续传，请检查取包脚本。',
  FETCH_RECEIPT: '下载回执不匹配，请检查取包脚本。',
}[error.code] || (error.pipeline ? error.message : '取包中断，请检查构建服务或本地目录后重试。'))

async function read(path, fallback) {
  const info = await lstat(path).catch(missing)
  if (!info) return fallback
  if (!info.isFile() || info.nlink !== 1) fail('构建包索引不可读。')
  return JSON.parse(await readFile(path, 'utf8'))
}

// Check each existing parent before creating a directory. Never follow a junction
// from the managed subtree when publishing or removing a package.
async function directory(path, create = false) {
  if (!isAbsolute(path) || /^[/\\]{2}/.test(path)) fail('请选择本机磁盘上的绝对目录。')
  let info = await lstat(path).catch(missing)
  if (!info) {
    if (!create || dirname(path) === path) return false
    if (!await directory(dirname(path), true)) fail('存储磁盘不可用。')
    await mkdir(path, { mode: 0o700 }).catch(e => { if (e.code !== 'EEXIST') throw e })
    info = await lstat(path)
  }
  if (!info.isDirectory() || !same(await realpath(path), path)) fail('请选择实际目录，不能使用链接目录。')
  return true
}

async function regular(path) {
  const stat = await lstat(path).catch(missing)
  if (stat && (!stat.isFile() || stat.nlink !== 1 || !same(await realpath(path), path))) fail('构建包文件路径无效。')
  return stat
}

async function space(root) {
  let path = root
  while (true) {
    try {
      const stats = await statfs(path)
      return stats.bavail * stats.bsize
    } catch (e) {
      if (e.code !== 'ENOENT' || path === dirname(path)) return null
      path = dirname(path)
    }
  }
}

async function matches(path, expected, signal) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path, { signal })) digest.update(chunk)
  return digest.digest('hex') === expected
}

function identity(job, item = job) {
  const { build_id, request_id, job_id } = job
  const { package_id, package_sha256, artifact_ref } = item
  return { build_id, request_id, job_id, package_id, package_sha256, artifact_ref }
}

export class BuildPackageStore {
  constructor(owner) {
    this.owner = owner
    this.defaultRoot = owner.home && join(dirname(owner.home), 'artifacts')
    this.workspace = hash(owner.root || '').slice(0, 16)
    this.rows = new Map()
    this.queue = new Map()
    this.running = new Map()
    this.settings = { auto_fetch: true, directory: '' }
  }
  get root() { return this.settings.directory || this.defaultRoot }
  get active() { return this.running.size > 0 || this.queue.size > 0 }
  get configFile() { return join(this.owner.dir, 'packages.json') }
  get index() { return join(this.owner.dir, 'packages') }
  paths(row, root = row.root) {
    const dir = join(root, this.workspace, hash(row.request_id).slice(0, 16), row.id.slice(0, 20))
    return { dir, part: join(dir, 'download.part'), file: join(dir, fileName(row)) }
  }
  async save(row, changes) {
    Object.assign(row, changes, { updated_at: now() })
    const { id, root, state, bytes_written, total_bytes, pinned, message, updated_at, mtime, file_name } = row
    await writeTaskStoreFile(join(this.index, id + '.json'), JSON.stringify({
      id, root, state, bytes_written, total_bytes, pinned, message, updated_at, mtime, file_name,
    }))
  }
  async initialize() {
    if (!this.init) this.init = this.load().catch(e => { this.init = null; throw e })
    return this.init
  }
  async load() {
    await directory(this.index, true)
    const config = await read(this.configFile, {})
    if (!config.directory) await directory(this.defaultRoot, true).catch(() => {})
    this.settings = { auto_fetch: config.auto_fetch !== false, directory: config.directory || '' }
    for (const name of await readdir(this.owner.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
      try {
        const jobs = await read(join(this.owner.dir, name), [])
        for (const job of jobs) {
          if (this.owner.file(job.build_id) === join(this.owner.dir, name)) await this.remember(job, false)
        }
      } catch { this.owner.ctx.logger?.warn?.('已跳过不可读的构建包记录。') }
    }
  }
  // Load old receipts for manual retrieval. Never bulk download historical builds.
  async remember(job, fresh) {
    if (job.state !== 'succeeded' || !job.artifacts?.length) return
    for (const [n, item] of job.artifacts.entries()) {
      const fields = identity(job, item)
      const id = hash(fields)
      if (this.rows.has(id)) continue
      const saved = await read(join(this.index, id + '.json'), {})
      const row = {
        ...fields, id, binding_key: job.binding_key, provider: job.provider, primary: n === 0,
        context: job.package_context,
        created_at: job.updated_at || job.created_at, updated_at: saved.updated_at || job.updated_at,
        state: saved.state || 'remote', root: saved.root, pinned: Boolean(saved.pinned),
        file_name: saved.file_name || item.file_name, message: saved.message || '',
        bytes_written: saved.bytes_written || 0, total_bytes: saved.total_bytes || item.total_bytes || 0, mtime: saved.mtime,
      }
      this.rows.set(id, row)
      if (busy(row.state) || ((fresh || job.package_pending) && row.primary && !saved.state && this.settings.auto_fetch)) {
        const binding = (await this.owner.config()).binding
        if (!this.eligible(row, binding)) {
          if (busy(row.state)) await this.save(row, { state: 'failed', message: '请恢复原构建绑定后继续取包。' })
          continue
        }
        await this.enqueue(row, binding, true)
      }
    }
  }
  eligible(row, binding) {
    return Boolean(binding?.kind === 'skill' && binding.fetch &&
      (this.owner.bindingMatches(row, binding) || row.provider === binding.provider))
  }
  inUse(row) {
    return Boolean(this.owner.verifications?.isBuildPackageInUse?.(this.owner.root, row))
  }
  async inspect(row, binding, forUse = false) {
    const { binding_key, root, mtime, context, ...view } = row
    view.task_count = context?.tasks?.length || 0
    if (context && row.primary) view.commits = context.repositories.slice(0, 8)
    view.in_use = this.inUse(row)
    view.can_fetch = this.eligible(row, binding)
    view.path = ''
    if (root && (row.state === 'ready' || row.state === 'downloading')) {
      const { dir, file, part } = this.paths(row)
      try {
        const info = await directory(dir) && await regular(row.state === 'ready' ? file : part)
        if (row.state === 'downloading') view.bytes_written = info?.size || 0
        else if (!info || info.size !== row.bytes_written) {
          view.state = 'missing'
          view.message = info ? '文件大小有变化，请重新取包。' : '本地文件已移除，可以重新取包。'
        } else if (mtime !== info.mtimeMs && (!forUse || !await matches(file, row.package_sha256))) {
          view.state = 'missing'
          view.message = '本地文件已更改，请重新校验或取包。'
        } else {
          if (mtime !== info.mtimeMs) {
            row.mtime = info.mtimeMs
            view.state = 'ready'
          }
          view.path = file
        }
      } catch {
        view.state = 'missing'
        view.message = '本地文件不可读，请检查存储目录。'
      }
    }
    return view
  }
  async resolve(receipt) {
    if (!receipt?.auto_request_id || !receipt.package_sha256) return null
    await this.initialize()
    const row = [...this.rows.values()].find(item => item.request_id === receipt.auto_request_id &&
      item.build_id === receipt.build_id && item.package_id === receipt.package_id &&
      item.package_sha256 === receipt.package_sha256 && (!receipt.auto_job_id || item.job_id === receipt.auto_job_id))
    return row ? this.inspect(row, null, true) : null
  }
  async list(buildId) {
    await this.initialize()
    // A status poll can observe the persisted receipt a few ms before indexing.
    // Wait only for local publication, never for a remote CI job or a download.
    if (buildId) await this.owner.publishing.get(buildId)
    const { binding } = await this.owner.config()
    const packages = []
    for (const row of this.rows.values()) {
      if (!buildId || buildId === row.build_id) packages.push(await this.inspect(row, binding))
    }
    packages.sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)) || Number(b.primary) - Number(a.primary))
    return { settings: { ...this.settings, root: this.root, free_bytes: await space(this.root), can_fetch: Boolean(binding?.fetch) }, packages }
  }
  async configure(input) {
    const path = input.directory?.trim()
    if (typeof path !== 'string' || typeof input.auto_fetch !== 'boolean') fail('请检查构建包设置。')
    if (path && (!isAbsolute(path) || /^[/\\]{2}/.test(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path)))) {
      fail('请选择本机磁盘上的绝对目录。')
    }
    const settings = { auto_fetch: input.auto_fetch, directory: path ? resolve(path) : '' }
    const root = settings.directory || this.defaultRoot
    try {
      await directory(root, true)
      await access(root, constants.W_OK)
    } catch (error) { fail(error.pipeline ? error.message : '无法写入该目录，请检查磁盘和权限。') }
    await writeTaskStoreFile(this.configFile, JSON.stringify(settings))
    this.settings = settings
  }
  async action(input) {
    await this.initialize()
    const { id, action } = input
    if (action === 'pipeline-packages-config') return this.configure(input)
    const row = this.rows.get(id)
    if (!row) fail('找不到该构建包，请刷新。', 404)
    if (action === 'pipeline-package-cancel') {
      if (this.queue.delete(id)) await this.save(row, { state: 'cancelled', message: '已取消取包。' })
      else this.running.get(id)?.controller.abort()
      return
    }
    if (action === 'pipeline-package-fetch') {
      const { binding } = await this.owner.config()
      if (!this.eligible(row, binding)) fail('请绑定支持取包的原构建 Skill。')
      return this.enqueue(row, binding, false)
    }
    if (busy(row.state) || this.running.has(id)) fail('取包进行中，请先取消。')
    if (action === 'pipeline-package-pin' && typeof input.pinned === 'boolean') {
      return this.save(row, { pinned: input.pinned })
    }
    if (action !== 'pipeline-package-delete') fail('未知构建包操作。')
    if (row.pinned || this.inUse(row)) fail('该包已保留或正在核验中，不能删除。')
    if (row.root) {
      const { dir, file, part } = this.paths(row)
      if (await directory(dir)) {
        const path = row.state === 'ready' ? file : part
        if (await regular(path)) {
          if (this.inUse(row)) fail('该包正在核验中，不能删除。')
          await unlink(path)
        }
      }
    }
    await this.save(row, { state: 'missing', message: '已移除本地文件，可按原记录重新取包。', bytes_written: 0, root: null })
  }
  async enqueue(row, binding, automatic) {
    if (this.running.has(row.id) || this.queue.has(row.id)) return
    if (row.state === 'ready' && (await this.inspect(row, binding)).path) return
    if (automatic && !this.owner.bindingMatches(row, binding)) {
      await this.save(row, { state: 'failed', message: '构建绑定已更改，请手动重试取包。' })
      return
    }
    const root = row.root && busy(row.state) ? row.root : this.root
    try {
      await this.save(row, { root, state: 'queued', message: '', bytes_written: row.root === root ? row.bytes_written : 0 })
    } catch (error) {
      row.state = 'failed'
      row.message = failure(error)
      fail(row.message)
    }
    this.queue.set(row.id, { row, provider: binding.provider_id })
    this.pump()
  }
  pump() {
    while (this.queue.size && this.running.size < 2 && !this.owner.controller.signal.aborted) {
      const [id, { row, provider }] = this.queue.entries().next().value
      this.queue.delete(id)
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, this.owner.controller.signal])
      const promise = this.transfer(row, provider, signal).catch(async e => {
        if (this.owner.controller.signal.aborted) return // resume from local file size on restart
        const cancelled = controller.signal.aborted
        const { dir, part } = this.paths(row)
        let bytes = 0
        try { if (await directory(dir)) bytes = (await regular(part))?.size || 0 } catch {}
        await this.save(row, { state: cancelled ? 'cancelled' : 'failed', bytes_written: bytes,
          message: cancelled ? '取包已取消，可继续下载。' : failure(e) })
      }).catch(() => this.owner.ctx.logger?.warn?.('无法写入取包状态。')).finally(() => {
        this.running.delete(id)
        this.pump()
      })
      this.running.set(id, { controller, promise })
    }
  }
  async stop() {
    this.queue.clear()
    await Promise.allSettled([...this.running.values()].map(x => x.promise))
  }
  async transfer(row, provider_id, signal) {
    const { dir, file, part } = this.paths(row)
    await directory(dir, true)
    const existing = await regular(file)
    if (existing && await matches(file, row.package_sha256, signal)) {
      return this.save(row, { state: 'ready', bytes_written: existing.size, total_bytes: existing.size, mtime: existing.mtimeMs })
    }
    let info = await regular(part)
    if (!info) {
      await (await open(part, 'wx', 0o600)).close()
      info = await regular(part)
    }
    let offset = info.size
    let restarted = false
    // A process may stop after writing the last byte but before the final
    // receipt. A complete .part can be verified without another range request.
    const recovered = offset > 0 && (!row.total_bytes || row.total_bytes === offset) &&
      await matches(part, row.package_sha256, signal)
    if (!recovered && row.total_bytes && offset >= row.total_bytes) {
      await (await open(part, 'w')).close()
      offset = 0
    }
    await this.save(row, { state: recovered ? 'verifying' : 'downloading', bytes_written: offset })
    while (!recovered) {
      signal.throwIfAborted()
      updateAdmission(this.owner.ctx)?.assertOpen()
      if ((await this.owner.config()).binding?.provider_id !== provider_id) throw Object.assign(new Error(), { code:'FETCH_BINDING' })
      const free = await space(dir)
      if (free !== null && row.total_bytes - offset > free) fail('还需 ' + (row.total_bytes - offset) + ' 字节，可用 ' + free + ' 字节，请更换目录。')
      const input = { ...identity(row), offset }
      let reply
      try {
        reply = await this.owner.ctx.serial('pangea/build-fetch', { provider_id, input, target: part, signal })
      } catch (error) {
        if (error.code !== 'RANGE_UNSUPPORTED' || !offset || restarted) throw error
        restarted = true
        if (!await regular(part)) throw error
        await (await open(part, 'w')).close()
        offset = 0
        continue
      }
      signal.throwIfAborted()
      info = await regular(part)
      if (!info || !reply || Object.entries(identity(row)).some(([key, value]) => reply[key] !== undefined && reply[key] !== value))
        fail('取包回执与原构建不一致。')
      const total = reply.total_bytes ?? row.total_bytes
      if (!Number.isSafeInteger(total) || total < 0 || (total && info.size > total) ||
          (reply.bytes_written != null && reply.bytes_written !== info.size)) fail('取包回执与文件长度不一致。')
      const complete = reply.complete ?? (total > 0 && info.size === total)
      if (!complete && info.size <= offset) fail('取包进度未变化，请检查服务后重试。')
      offset = info.size
      row.bytes_written = offset
      row.total_bytes = total
      if (complete) {
        if (!offset || (total && total !== offset)) fail('文件尚未下载完整。')
        break
      }
    }
    if (!recovered) await this.save(row, { state: 'verifying' })
    if (!recovered && !await matches(part, row.package_sha256, signal)) {
      await unlink(part)
      fail('文件摘要不一致，已移除不完整的下载，请重新取包。')
    }
    signal.throwIfAborted()
    const verified = await regular(part)
    if (!verified || info.ino !== verified.ino || info.size !== verified.size || info.mtimeMs !== verified.mtimeMs)
      fail('校验期间文件已变化，请重试取包。')
    if (existing) {
      if (this.inUse(row)) fail('该包正在核验中，暂不能替换。')
      await rename(file, file + '.changed-' + Date.now())
    }
    await rename(part, file)
    await this.save(row, { state: 'ready', bytes_written: offset, total_bytes: offset, mtime: info.mtimeMs, message: '' })
  }
}
