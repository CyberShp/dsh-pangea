// The remote receipt is immutable. Multiple Runs share a single local record
// and a single transfer, addressed by the full request and package identity.
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, copyFile, lstat, open, readFile, readdir, rename, statfs, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { writeTaskStoreFile } from './task-store.js'
import { updateAdmission } from './update-admission.js'
import { agentErrors, executionOf } from './build-provider-options.js'
import { allocate, defaultData, directory, fail, fingerprint, hash, missing, packageRoot, read, regular,
  relativePath, same, unchanged, validateLocation } from './build-package-files.js'
import { PackageInbox } from './build-package-inbox.js'
import { consumeVerified } from './burn-gate.js'
export { safeName } from './build-package-files.js'

const now = () => new Date().toISOString()
const busy = state => ['queued', 'downloading', 'verifying'].includes(state)
const retryable = new Set(['FETCH_NETWORK', 'PLATFORM_NETWORK', 'ARTIFACT_QUERY_FAILED', 'CHECKOUT_QUERY_FAILED', 'FETCH_TIMEOUT'])
const messages = {
  ...agentErrors,
  ENOSPC: '写入时空间不足，已保留下载进度，可直接重试或换位置下载。',
  EACCES: '无法写入存储目录，请检查权限或更换目录。',
  EPERM: '文件被占用或无法写入，请关闭占用程序后重试。',
  FETCH_BINDING: '请在「设置 → 流程绑定」核对原构建服务，并在「构建包获取」选择支持取包的 Skill。',
  FETCH_TIMEOUT: '本次取包超时，重试可继续下载。',
  ADAPTER_NOT_CONFIGURED: '取包脚本尚未接入内网制品库。',
  ARTIFACT_EXPIRED: '远端制品已过期，无法按原引用恢复。可将原包放入人工放包目录。',
  ARTIFACT_CHANGED: '远端产物已变，未替换原包。',
  RANGE_NOT_SUPPORTED: '服务不支持续传，无法完成整包下载。',
  RANGE_UNSUPPORTED: '服务不支持续传，无法完成整包下载。',
  FETCH_RECEIPT: '下载回执不匹配，请检查取包脚本。',
  INVALID_FETCH_TARGET: '临时文件或长度发生变化，请检查保存目录。',
  INVALID_STATE_DIR: '构建状态目录不可用，请检查构建设置。',
  BUILD_NOT_BOUND: '当前构建未绑定。',
  BUILD_BINDING_MISMATCH: '构建绑定不匹配，已停止取包。',
  REQUEST_CONFLICT: '构建请求冲突，已停止取包。',
  ARTIFACT_AMBIGUOUS: '主包不唯一，请检查主包规则。',
  CHECKOUT_MISMATCH: '实际检出版本不匹配，已停止取包。',
}
const failure = error => Object.hasOwn(messages, error.code) ? messages[error.code] :
  (error.pipeline ? error.message : '取包中断，请检查构建服务或本地目录后重试。')
const bindingError = () => Object.assign(new Error(messages.FETCH_BINDING), { code: 'FETCH_BINDING' })

// The original CI binding identifies the artifact. A separate downloader
// receives its own provider ID and never inherits the build's platform rules.
function fetchRoute({ binding, fetch_binding: fetch = { mode: 'follow' } }) {
  const { mode } = fetch
  let request
  if (binding && mode === 'skill' && fetch.provider_id) {
    request = { provider_id: fetch.provider_id, build_provider_id: binding.provider_id, ...executionOf(fetch) }
  } else if (mode === 'follow' && binding?.kind === 'skill' && binding.fetch) {
    request = { provider_id: binding.provider_id, main_package: binding.main_package, ...executionOf(binding) }
  }
  return { binding, mode, provider: mode === 'skill' ? fetch.provider : mode === 'follow' ? binding?.provider : '',
    request, key: request && hash(request) }
}

// Informational only. Report the actual filesystem write error if a download
// runs out of space. Never block a range request or purge another package.
async function space(root) {
  try {
    const stats = await statfs(root)
    return stats.bavail * stats.bsize
  } catch { return null }
}

function identity(job, item = job) {
  const { build_id, request_id, job_id } = job
  const { package_id, package_sha256, artifact_ref } = item
  return { build_id, request_id, job_id, package_id, package_sha256, artifact_ref }
}

function validIndex(saved, row) {
  return saved?.id === row.id && saved.binding_key === row.binding_key &&
    Object.entries(identity(row)).every(([k, value]) => saved[k] === value)
}

const partStamp = info => ({ bytes: info.size, mtime: info.mtimeMs, dev: info.dev, ino: info.ino })
const samePart = (stamp, info) => stamp.bytes === info.size &&
  (stamp.mtime == null || stamp.mtime === info.mtimeMs) &&
  (stamp.dev == null || stamp.dev === info.dev) && (stamp.ino == null || stamp.ino === info.ino)

export class BuildPackageStore {
  constructor(owner) {
    this.owner = owner
    this.defaultRoot = owner.home && join(dirname(owner.home), 'artifacts')
    this.workspace = hash(owner.root || '')
    this.rows = new Map()
    this.queue = new Map()
    this.running = new Map()
    this.leases = new Set()
    this.settings = { auto_fetch: true, directory: '', fetch_timeout_minutes: 30 }
    if (owner.dir) this.inbox = new PackageInbox(this)
  }
  get dataRoot() { return this.settings.directory || defaultData(this.owner.home) }
  get root() {
    if (!this.settings.directory) return this.defaultRoot
    return this.settings.legacy ? this.settings.directory : packageRoot(this.settings.directory)
  }
  get active() { return this.running.size > 0 || this.queue.size > 0 || this.leases.size > 0 || Boolean(this.inbox?.scanning) }
  get configFile() { return join(this.owner.dir, 'packages.json') }
  get index() { return join(this.owner.dir, 'packages') }
  indexFile(id) { return join(this.index, id + '.json') }
  paths(row) {
    const file = join(row.root, relativePath(this.workspace, row, row.relative_path))
    const dir = dirname(file)
    return { dir, part: join(dir, 'download.part'), file }
  }
  // A short key can expand when another package already occupies a prefix.
  // Remember the allocated path as well as the volume, never a UI-supplied path.
  partPaths(row, prior) {
    return this.paths({ ...row, root: prior.root, relative_path: prior.relative_path })
  }
  async previousParts(row, location, manual = false) {
    const next = this.paths({ ...row, ...location }).part
    const previous = row.previous_parts.filter(prior => manual || !same(this.partPaths(row, prior).part, next))
    if (!row.root || !['failed', 'cancelled'].includes(row.state)) return previous
    const { dir, part } = this.paths(row)
    if ((!manual && same(part, next)) || previous.some(prior => same(this.partPaths(row, prior).part, part))) return previous
    // Capture the stamp when the transfer failed, so even a disk already
    // offline at retry time can be safely revisited after a restart.
    let stamp = row.partial_stamp
    if (!stamp) {
      try {
        const info = await directory(dir) && await regular(part)
        if (info) stamp = partStamp(info)
      } catch { /* Keep the last recorded size for an unavailable disk. */ }
    }
    if (stamp || row.bytes_written > 0) previous.push({ root: row.root, relative_path: row.relative_path,
      ...(stamp ?? { bytes: row.bytes_written }) })
    return previous
  }
  async clearPreviousParts(row) {
    const remaining = []
    for (const prior of row.previous_parts) {
      try {
        const { dir, part } = this.partPaths(row, prior)
        if (!await directory(prior.root)) { remaining.push(prior); continue }
        if (!await directory(dir)) continue
        const info = await regular(part)
        if (!info) continue
        if (!samePart(prior, info) || !await this.ownsPart(row, dir) || !unchanged(info, await regular(part)) ||
            this.owner.verifications?.isBuildPackageInUse?.(this.owner.root, row)) {
          remaining.push(prior)
          continue
        }
        await unlink(part)
      } catch { remaining.push(prior) }
    }
    return remaining
  }
  async ownsPart(row, dir) {
    for (const expected of [row.id, hash(row.request_id), this.workspace]) {
      const marker = join(dir, '.pangea-key')
      if ((await regular(marker))?.size !== expected.length || await readFile(marker, 'utf8') !== expected) return false
      dir = dirname(dir)
    }
    return true
  }
  async location(row, root, legacy) {
    return this.owner.serial('artifact-keys', async () => ({
      root, relative_path: await allocate(root, this.workspace, row, legacy),
    }))
  }
  async save(row, changes) {
    const next = { ...row, ...changes, updated_at: now() }
    const { context, ...fields } = next
    const index = {
      ...fields, version: 2, state: next.state === 'ready' ? 'verified' : next.state,
      workspace: this.workspace, repositories: context?.repositories || [], tasks: context?.tasks || [],
      checkout_repositories: context?.checkout_repositories || [],
    }
    await writeTaskStoreFile(this.indexFile(row.id), JSON.stringify(index))
    Object.assign(row, next)
  }
  async initialize() {
    if (!this.init) this.init = this.load().catch(e => { this.init = null; throw e })
    return this.init
  }
  async load() {
    await directory(this.index, true)
    const config = await read(this.configFile, {})
    this.settings = { auto_fetch: config.auto_fetch !== false, directory: config.directory || '',
      legacy: Boolean(config.directory && config.legacy !== false), fetch_timeout_minutes: config.fetch_timeout_minutes ?? 30 }
    await directory(this.root, true).catch(() => {})
    for (const name of await readdir(this.owner.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
      try {
        const jobs = await read(join(this.owner.dir, name), [])
        for (const job of jobs) {
          if (this.owner.file(job.build_id) === join(this.owner.dir, name)) await this.remember(job, false)
        }
      } catch { this.owner.ctx.logger?.warn?.('已跳过不可读的构建包记录。') }
    }
    await this.inbox.load().catch(() => this.owner.ctx.logger?.warn?.('人工放包目录暂不可用。'))
    this.inbox.start()
  }
  // Never import file identities from a local path. Rebuild rows from frozen
  // CI receipts, including those registered before local downloads existed.
  async remember(job, fresh) {
    if (job.state !== 'succeeded' || !job.artifacts?.length) return
    for (const [n, item] of job.artifacts.entries()) {
      const fields = identity(job, item)
      const id = hash(fields)
      if (this.rows.has(id)) continue
      const saved = await read(this.indexFile(id), {})
      const context = job.package_context
      const row = {
        ...fields, id, binding_key: job.binding_key, provider: job.provider, primary: n === 0,
        context, checkout_status: context?.checkout_status || 'unverified',
        variant: item.reported_variant || (n === 0 ? context?.variant || '' : ''),
        variant_source: item.reported_variant ? 'platform' : (n === 0 ? context?.variant_source || '' : ''),
        created_at: job.updated_at || job.created_at, updated_at: saved.updated_at || job.updated_at,
        state: saved.state === 'verified' ? 'ready' : saved.state || 'remote', root: saved.root, pinned: Boolean(saved.pinned),
        file_name: item.file_name || saved.file_name, message: saved.message || '', error_code: saved.error_code,
        bytes_written: saved.bytes_written || 0, total_bytes: item.total_bytes || saved.total_bytes || 0, mtime: saved.mtime,
        actual_size: saved.actual_size, verified_at: saved.verified_at, source: saved.source,
        partial_stamp: saved.partial_stamp, previous_parts: [],
      }
      if (saved.version === 2 && (!validIndex(saved, row) || saved.workspace !== this.workspace)) fail('构建包索引身份不符。')
      if (saved.root) row.relative_path = relativePath(this.workspace, row, saved.relative_path)
      if (Array.isArray(saved.previous_parts)) for (const prior of saved.previous_parts) {
        if (typeof prior?.root !== 'string' || !isAbsolute(prior.root) || !Number.isSafeInteger(prior.bytes) || prior.bytes < 0) continue
        try {
          const relative_path = relativePath(this.workspace, row, prior.relative_path)
          row.previous_parts.push({ ...prior, relative_path })
        } catch { this.owner.ctx.logger?.warn?.('已跳过原目录位置不匹配的临时文件。') }
      }
      this.rows.set(id, row)
      if (saved.state && !saved.version && saved.root) {
        // Old copies retained their exact path. Upgrade them without moving
        // user files, and require a fresh digest before granting burn access.
        if (row.state === 'ready') {
          try {
            const { file } = this.paths(row)
            const { info, sha256 } = await fingerprint(file, this.owner.controller.signal)
            if (sha256 !== row.package_sha256 || info.size !== row.bytes_written) fail('原包已变更。')
            await this.recordVerified(row, info, 'auto')
          } catch { await this.save(row, { state: 'missing', message: '原包不可用，请重新取包。' }) }
        } else if (busy(row.state) || row.bytes_written) {
          await this.save(row, await this.location(row, row.root, true))
        }
      }
      const auto = (fresh || job.package_pending) && row.primary && !saved.state && this.settings.auto_fetch
      if (busy(row.state) || auto) {
        const route = await this.availableRoute()
        if (this.eligible(row, route) && (!saved.transfer_key || saved.transfer_key === route.key)) {
          await this.enqueue(row, route)
          continue
        }
        if (busy(row.state)) await this.save(row, { state: 'failed', message: messages.FETCH_BINDING })
      }
      if (!saved.version && !busy(row.state)) await this.save(row, {})
    }
  }
  eligible(row, route) {
    return Boolean(route?.request && this.owner.bindingMatches(row, route.binding))
  }
  async availableRoute() {
    const config = await this.owner.config()
    const route = fetchRoute(config)
    if (route.request && (route.mode === 'skill' || route.request.execution === 'agent')) {
      const selected = route.mode === 'skill' ? config.fetch_binding : config.binding
      if (!await this.owner.fetchAvailable(selected)) route.request = undefined
    }
    return route
  }
  async bindingChanged(config) {
    const route = fetchRoute(config)
    const revoked = row => !this.eligible(row, route) || row.transfer_key !== route.key
    // Drain queued work before aborting writers. Re-selecting the old
    // provider later must not silently restart a previously revoked job.
    const stopped = []
    for (const [id, row] of this.queue) {
      if (!revoked(row)) continue
      this.queue.delete(id)
      stopped.push(row)
    }
    for (const { controller, row } of this.running.values()) {
      if (revoked(row)) controller.abort(bindingError())
    }
    for (const row of stopped) {
      const changes = { state: 'failed', error_code: 'FETCH_BINDING', message: messages.FETCH_BINDING }
      try { await this.save(row, changes) }
      catch {
        Object.assign(row, changes)
        this.owner.ctx.logger?.warn?.('已停止排队的下载，无法写入取包状态。')
      }
    }
  }
  async checkRoute(row) {
    const route = fetchRoute(await this.owner.config())
    if (!this.eligible(row, route) || row.transfer_key !== route.key) throw bindingError()
    return route.request
  }
  inUse(row) {
    return this.leases.has(row.id) || Boolean(this.owner.verifications?.isBuildPackageInUse?.(this.owner.root, row))
  }
  async inspect(row, route, detailed = false) {
    const { binding_key, transfer_key, root, mtime, context, partial_stamp, ...view } = row
    view.previous_parts = row.previous_parts.map(prior => ({
      root: prior.root, bytes: prior.bytes, path: this.partPaths(row, prior).part,
    }))
    view.task_count = context?.tasks?.length || 0
    view.checkout_repositories = context?.checkout_repositories || []
    if (context?.repositories && row.primary) {
      view.repository_count = context.repositories.length
      view.commits = detailed ? context.repositories : context.repositories.slice(0, 8)
      if (context.parameters) view.parameters = context.parameters
    }
    view.in_use = this.inUse(row)
    view.can_fetch = this.eligible(row, route)
    view.path = ''
    if (root && (view.state === 'ready' || view.state === 'downloading')) {
      const { dir, file, part } = this.paths(row)
      try {
        const info = await directory(dir) && await regular(view.state === 'ready' ? file : part)
        if (view.state === 'downloading') view.bytes_written = info?.size || 0
        else if (!info || info.size !== view.actual_size || mtime !== info.mtimeMs) {
          view.state = 'missing'
          view.message = info ? '本地文件已更改，请重新校验或取包。' : '本地文件已移除，可以重新取包。'
          // External deletion is observable without reading file contents.
          // Preserve the frozen identity and verification history on disk too.
          if (!info && row.state === 'ready' && row.updated_at === view.updated_at && !this.inUse(row)) {
            this.leases.add(row.id)
            try { await this.save(row, { state: 'missing', message: view.message, bytes_written: 0 }) }
            finally { this.leases.delete(row.id) }
          }
        } else view.path = file
      } catch {
        view.state = 'missing'
        view.message = '本地文件不可读，请检查存储目录。'
      }
    }
    return view
  }
  find(receipt) {
    if (!receipt?.auto_request_id || !receipt.auto_job_id || !receipt.package_sha256) return null
    return [...this.rows.values()].find(item => item.request_id === receipt.auto_request_id &&
      item.build_id === receipt.build_id && item.package_id === receipt.package_id &&
      item.package_sha256 === receipt.package_sha256 && item.job_id === receipt.auto_job_id)
  }
  async resolve(receipt) {
    await this.initialize()
    const row = this.find(receipt)
    return row ? this.inspect(row, null) : null
  }
  async withVerified(receipt, consume) {
    await this.initialize()
    const row = this.find(receipt)
    if (!row || row.state !== 'ready' || !row.root) fail('任务没有身份一致且已校验的本地包。')
    if (this.inUse(row) || this.running.has(row.id)) fail('构建包正在使用中，暂不能烧包。')
    this.leases.add(row.id)
    try {
      const saved = await read(this.indexFile(row.id), null)
      if (!validIndex(saved, row) || saved.state !== 'verified' || saved.workspace !== this.workspace ||
          saved.root !== row.root || saved.relative_path !== row.relative_path ||
          saved.actual_size !== row.actual_size || saved.bytes_written !== row.actual_size ||
          saved.total_bytes !== row.actual_size) fail('本地包索引与任务不符或尚未校验。')
      return await consumeVerified({ ...identity(row), path: this.paths(row).file, actual_size: row.actual_size }, consume)
    } catch (error) {
      if (error.code === 'BURN_FILE_CHANGED') await this.save(row, { state: 'missing', message: '本地包已移除或内容发生变化，请重新取包。' })
      throw error
    } finally { this.leases.delete(row.id) }
  }
  async list(buildId) {
    await this.initialize()
    if (buildId) await this.owner.publishing.get(buildId)
    const route = await this.availableRoute()
    const packages = []
    for (const row of this.rows.values()) {
      if (!buildId || buildId === row.build_id) packages.push(await this.inspect(row, route, Boolean(buildId)))
    }
    packages.sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)) || Number(b.primary) - Number(a.primary))
    return { settings: { ...this.settings, root: this.root, free_bytes: await space(this.root),
      inbox: this.inbox.path, drops: this.inbox.recent, can_fetch: Boolean(route.request),
      fetch_mode: route.mode, fetch_provider: route.provider || '' }, packages }
  }
  async configure(input) {
    const path = input.directory?.trim()
    const timeout = input.fetch_timeout_minutes ?? this.settings.fetch_timeout_minutes
    if (typeof path !== 'string' || typeof input.auto_fetch !== 'boolean' ||
        !Number.isInteger(timeout) || timeout < 1 || timeout > 1440) fail('请检查构建包设置和取包超时（1–1440 分钟）。')
    if (path && (!isAbsolute(path) || /^[/\\]{2}/.test(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path)))) {
      fail('请选择本机磁盘上的绝对目录。')
    }
    const data = path ? resolve(path) : defaultData(this.owner.home)
    const legacy = Boolean(path && this.settings.legacy && same(this.settings.directory, data))
    const settings = { auto_fetch: input.auto_fetch, directory: path ? data : '', fetch_timeout_minutes: timeout, legacy }
    const root = path ? legacy ? data : packageRoot(data) : this.defaultRoot
    try {
      if (path && !legacy) await validateLocation(data, this.owner)
      await directory(root, true)
      await access(root, constants.W_OK)
      await directory(join(data, 'inbox'), true)
    } catch (error) { fail(error.pipeline ? error.message : '无法写入该目录，请检查磁盘和权限。') }
    const moved = !same(data, this.dataRoot)
    if (moved) await this.inbox.stop()
    try {
      await writeTaskStoreFile(this.configFile, JSON.stringify(settings))
      this.settings = settings
      if (moved) this.inbox.records.clear()
    } finally { if (moved) this.inbox.start() }
  }
  async action(input) {
    await this.initialize()
    const { id, action } = input
    if (action === 'pipeline-packages-config') return this.configure(input)
    if (action === 'pipeline-package-scan') return this.inbox.scan(true)
    const row = this.rows.get(id)
    if (!row) fail('找不到该构建包，请刷新。', 404)
    if (action === 'pipeline-package-cancel') {
      if (this.queue.delete(id)) await this.save(row, { state: 'cancelled', message: '已取消取包。' })
      else this.running.get(id)?.controller.abort()
      return
    }
    if (action === 'pipeline-package-fetch') {
      const route = await this.availableRoute()
      if (route.mode === 'manual') fail('当前仅允许人工放包，请将文件放到人工放包目录。')
      if (!this.eligible(row, route)) fail(messages.FETCH_BINDING)
      return this.enqueue(row, route)
    }
    if (busy(row.state) || this.running.has(id)) fail('取包进行中，请先取消。')
    if (action === 'pipeline-package-pin' && typeof input.pinned === 'boolean') {
      if (this.leases.has(id)) fail('该包正在使用中。')
      return this.save(row, { pinned: input.pinned })
    }
    if (!['pipeline-package-delete', 'pipeline-package-clear-parts'].includes(action)) fail('未知构建包操作。')
    if (row.pinned || this.inUse(row)) fail('该包已保留、正在使用或正在核验中，不能删除。')
    this.leases.add(id)
    try {
      if (action === 'pipeline-package-clear-parts') {
        const previous_parts = await this.clearPreviousParts(row)
        await this.save(row, { previous_parts, ...(!previous_parts.length && row.state === 'missing'
          ? { message: '已移除本地文件，可按原记录重新取包。' } : {}) })
        if (previous_parts.length) fail('部分旧目录不可用或临时文件已变化，已保留记录。')
        return
      }
      if (row.root && ['ready', 'failed', 'cancelled'].includes(row.state)) {
        const { dir, file, part } = this.paths(row)
        if (!await directory(row.root)) fail('当前存储目录不可用，已保留原记录。')
        if (await directory(dir)) {
          const path = row.state === 'ready' ? file : part
          const info = await regular(path)
          if (info) {
            if (row.state === 'ready' ? info.size !== row.actual_size || info.mtimeMs !== row.mtime
              : !await this.ownsPart(row, dir) || !samePart(row.partial_stamp ?? { bytes: row.bytes_written }, info)) fail('本地文件已变化，已保留原文件。')
            if (this.owner.verifications?.isBuildPackageInUse?.(this.owner.root, row)) fail('该包正在核验中，不能删除。')
            await unlink(path)
          }
        }
      }
      const previous_parts = await this.clearPreviousParts(row)
      await this.save(row, { state: 'missing', previous_parts, partial_stamp: null, bytes_written: 0,
        message: previous_parts.length ? '已移除当前文件。部分旧目录不可用或临时文件已变化，已保留记录。' : '已移除本地文件，可按原记录重新取包。' })
    } finally { this.leases.delete(id) }
  }
  async enqueue(row, route) {
    if (this.running.has(row.id) || this.queue.has(row.id)) return
    if (row.state === 'ready' && (await this.inspect(row, route)).path) return
    if (this.inUse(row)) fail('构建包正在使用中。')
    this.leases.add(row.id)
    const root = row.root && busy(row.state) ? row.root : this.root
    try {
      const location = await this.location(row, root)
      const previous_parts = await this.previousParts(row, location)
      const { part } = this.paths({ ...row, ...location })
      const resumed = row.root && same(this.paths(row).part, part)
      const prior = row.previous_parts.find(item => same(this.partPaths(row, item).part, part))
      // A process can stop mid-write. Its in-flight index necessarily lags
      // the file. Only a settled failure/cancellation is a stable stamp.
      const stamp = prior ?? (resumed && !busy(row.state) ? row.partial_stamp : null)
      const info = stamp && await regular(part)
      if (info && !samePart(stamp, info)) fail('原临时文件已变化，已保留原文件，请更换存储目录。')
      await this.save(row, { ...location, previous_parts, transfer_key: route.key, state: 'queued', message: '', error_code: null,
        partial_stamp: info ? partStamp(info) : null, bytes_written: info?.size ?? (resumed ? row.bytes_written : 0) })
    } catch (error) {
      row.state = 'failed'
      row.message = failure(error)
      fail(row.message)
    } finally { this.leases.delete(row.id) }
    this.queue.set(row.id, row)
    this.pump()
  }
  pump() {
    while (this.queue.size && this.running.size < 2 && !this.owner.controller.signal.aborted) {
      const [id, row] = this.queue.entries().next().value
      this.queue.delete(id)
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, this.owner.controller.signal])
      const promise = this.transfer(row, signal).catch(async e => {
        if (this.owner.controller.signal.aborted) return
        if (controller.signal.reason?.code === 'FETCH_BINDING') e = controller.signal.reason
        const cancelled = controller.signal.aborted && e.code !== 'FETCH_BINDING'
        const { dir, part } = this.paths(row)
        let partial_stamp = row.partial_stamp, bytes_written = row.bytes_written
        try {
          if (await directory(dir)) {
            const info = await regular(part)
            partial_stamp = info ? partStamp(info) : null
            bytes_written = info?.size ?? 0
          }
        } catch { /* Preserve the last known progress if the disk went offline. */ }
        const changes = { state: cancelled ? 'cancelled' : 'failed', partial_stamp, bytes_written,
          error_code: cancelled ? null : retryable.has(e.code) || Object.hasOwn(messages, e.code) ? e.code : 'FETCH_FAILED',
          message: cancelled ? '取包已取消，可继续下载。' : failure(e) }
        // The index and the package can share a full disk. Keep the current
        // error visible even if persisting it fails; recovery uses .part size.
        Object.assign(row, changes)
        await this.save(row, changes)
      }).catch(() => this.owner.ctx.logger?.warn?.('无法写入取包状态。')).finally(() => {
        this.running.delete(id)
        this.pump()
      })
      this.running.set(id, { controller, promise, row })
    }
  }
  async stop() {
    this.queue.clear()
    await this.inbox?.stop()
    await Promise.allSettled([...this.running.values()].map(x => x.promise))
  }
  async recordVerified(row, info, source, location = {}) {
    await this.save(row, { ...location, state: 'ready', partial_stamp: null, source, verified_at: now(), actual_size: info.size,
      bytes_written: info.size, total_bytes: info.size, mtime: info.mtimeMs, message: '', error_code: null })
  }
  // Both automatic and manual files arrive here with a host-computed digest.
  // Publish within the destination volume and only then commit the index.
  async publish(row, location, sourcePath, info, source, signal) {
    const { file } = this.paths({ ...row, ...location })
    if (!info.size || row.total_bytes && info.size !== row.total_bytes) fail('文件长度与构建产物不一致。')
    if (!unchanged(info, await regular(sourcePath))) fail('校验期间文件已变化，请重试取包。')
    if (this.owner.verifications?.isBuildPackageInUse?.(this.owner.root, row)) fail('该包正在核验中，暂不能替换。')
    signal.throwIfAborted()
    if (sourcePath !== file) {
      if (await regular(file)) {
        if (row.pinned) fail('已保留的文件不能被替换。')
        await rename(file, file + '.changed-' + randomUUID())
      }
      await rename(sourcePath, file)
    }
    try {
      const published = await regular(file)
      if (!published || published.dev !== info.dev || published.ino !== info.ino ||
          published.size !== info.size || published.mtimeMs !== info.mtimeMs) fail('发布期间文件已变化。')
      await this.recordVerified(row, published, source, location)
    } catch (error) {
      // If the index volume filled up, put the verified bytes back where a
      // retry or inbox scan will find them. Never overwrite a newer drop.
      if (sourcePath !== file && !await lstat(sourcePath).catch(missing)) {
        const actual = await regular(file)
        if (actual?.dev === info.dev && actual.ino === info.ino) await rename(file, sourcePath)
      }
      throw error
    }
  }
  async importDrop(row, source, info, move, signal) {
    if (busy(row.state) || this.running.has(row.id) || this.inUse(row)) return false
    this.leases.add(row.id)
    try {
      if (row.state === 'ready' && (await this.inspect(row, null)).path) return true
      const location = await this.location(row, this.root)
      location.previous_parts = await this.previousParts(row, location, true)
      const { dir } = this.paths({ ...row, ...location })
      if (move && info.dev === (await lstat(dir)).dev) {
        await this.publish(row, location, source, info, 'manual', signal)
      } else {
        const staged = join(dir, 'manual-' + randomUUID() + '.part')
        await copyFile(source, staged, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
        try {
          const checked = await fingerprint(staged, signal)
          if (checked.sha256 !== row.package_sha256) fail('人工放包在复制期间发生变化。')
          await this.publish(row, location, staged, checked.info, 'manual', signal)
        } finally { await unlink(staged).catch(() => {}) }
      }
      return true
    } finally { this.leases.delete(row.id) }
  }
  async transfer(row, signal) {
    await this.checkRoute(row)
    // Hash outside the lock. Commit the result only if its original build
    // and selected download service are still current at publication time.
    const commit = (path, info, source = 'auto') => this.owner.serial('settings', async () => {
      await this.checkRoute(row)
      return this.publish(row, {}, path, info, source, signal)
    })
    const { dir, file, part } = this.paths(row)
    await directory(dir, true)
    if (await regular(file)) {
      const checked = await fingerprint(file, signal)
      if (checked.sha256 === row.package_sha256) return commit(file, checked.info, row.source || 'auto')
    }
    if (!await regular(part)) await (await open(part, 'wx', 0o600)).close()
    let restarted = false, retries = 0, recovering = true
    await this.save(row, { state: 'downloading', partial_stamp: null })
    for (;;) {
      signal.throwIfAborted()
      updateAdmission(this.owner.ctx)?.assertOpen()
      const request = await this.checkRoute(row)
      const before = await regular(part)
      if (!before) fail('临时文件已移除。')
      const offset = before.size
      // A process can disappear after writing the final byte. Recover that
      // case without issuing another request at the end of the object.
      if (recovering && offset && (!row.total_bytes || offset === row.total_bytes)) {
        const check = await fingerprint(part, signal)
        if (check.sha256 === row.package_sha256) return commit(part, check.info)
      }
      if (row.total_bytes && offset >= row.total_bytes) {
        await resetPartial(part, before)
        continue
      }
      const input = { ...identity(row), offset }
      const timeout_ms = this.settings.fetch_timeout_minutes * 60000
      const deadline = AbortSignal.timeout(timeout_ms)
      let reply
      try {
        reply = await this.owner.ctx.serial('pangea/build-fetch', { ...request, input, target: part,
          timeout_ms, signal: AbortSignal.any([signal, deadline]) })
        deadline.throwIfAborted()
      } catch (error) {
        signal.throwIfAborted()
        const failure = deadline.aborted ? Object.assign(new Error(), { code: 'FETCH_TIMEOUT' }) : error
        if (['RANGE_NOT_SUPPORTED', 'RANGE_UNSUPPORTED'].includes(failure.code) && offset && !restarted) {
          restarted = true
          await resetPartial(part, before)
        } else if (retryable.has(failure.code) && retries < 2) {
          await delay(250 * 2 ** retries++, undefined, { signal })
        } else throw failure
        recovering = true
        continue
      }
      signal.throwIfAborted()
      const info = await regular(part)
      if (!info || info.dev !== before.dev || info.ino !== before.ino || !reply ||
          Object.entries(identity(row)).some(([key, value]) => reply[key] !== undefined && reply[key] !== value))
        fail('取包回执与原构建不一致。')
      const total = reply.total_bytes ?? row.total_bytes
      if (!Number.isSafeInteger(total) || total < 0 || (total && info.size > total) ||
          (row.total_bytes && total !== row.total_bytes) || (reply.bytes_written != null && reply.bytes_written !== info.size))
        fail('取包回执与文件长度不一致。')
      const complete = reply.complete ?? (total > 0 && info.size === total)
      if (typeof complete !== 'boolean' || info.size <= offset) fail('取包进度未变化，请检查服务后重试。')
      if (total && complete !== (info.size === total)) fail('文件尚未下载完整。')
      if (total && !row.total_bytes) await this.save(row, { total_bytes: total })
      row.bytes_written = info.size
      recovering = false
      if (complete) break
    }
    await this.save(row, { state: 'verifying' })
    const check = await fingerprint(part, signal)
    if (check.sha256 !== row.package_sha256) {
      await unlink(part)
      fail('文件摘要不一致，已移除不完整的下载，请重新取包。')
    }
    await commit(part, check.info)
  }
}

async function resetPartial(path, before) {
  const info = await regular(path)
  if (!info || info.dev !== before.dev || info.ino !== before.ino) fail('临时文件已变化。')
  const handle = await open(path, constants.O_WRONLY | constants.O_NOFOLLOW)
  try {
    if (!unchanged(info, await handle.stat())) fail('重试前临时文件已变化。')
    await handle.truncate(0)
  } finally { await handle.close() }
}
