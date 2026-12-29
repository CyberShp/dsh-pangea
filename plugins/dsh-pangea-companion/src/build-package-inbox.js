import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { updateAdmission } from './update-admission.js'
import { directory, fileName, fingerprint, read, regular, unchanged } from './build-package-files.js'

const signature = info => [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('/')
const now = () => new Date().toISOString()

// Ignore partial browser downloads. Periodic scans wait for an unchanged file
// on two passes so a large copy in progress cannot be mistaken for a bad drop.
export class PackageInbox {
  constructor(store) {
    this.store = store
    this.records = new Map()
    this.history = join(store.owner.dir, 'inbox.json')
  }
  get path() { return join(this.store.dataRoot, 'inbox') }
  get recent() {
    return [...this.records.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, 50).map(({ stamp, ...record }) => record)
  }
  async load() {
    await directory(this.path, true)
    const saved = await read(this.history, {})
    if (saved.path === this.path && Array.isArray(saved.records))
      for (const item of saved.records) this.records.set(item.name, item)
  }
  start() {
    this.timer = setInterval(() => this.scan(false).catch(() =>
      this.store.owner.ctx.logger?.warn?.('无法扫描人工放包目录。')), 15000)
    this.timer.unref()
  }
  async stop() {
    clearInterval(this.timer)
    await this.scanning?.catch(() => {})
  }
  scan(explicit) {
    if (!this.scanning) this.scanning = this.run(explicit).finally(() => { this.scanning = null })
    return this.scanning
  }
  async run(explicit) {
    const { store, path } = this
    const signal = store.owner.controller.signal
    updateAdmission(store.owner.ctx)?.assertOpen()
    await directory(path, true)
    const byHash = new Map(), names = new Set()
    for (const row of store.rows.values()) {
      const rows = byHash.get(row.package_sha256) || []
      rows.push(row)
      byHash.set(row.package_sha256, rows)
      names.add(fileName(row).toLowerCase())
    }
    let dirty = false
    const remaining = new Set(this.records.keys())
    for (const entry of await readdir(path, { withFileTypes: true })) {
      signal.throwIfAborted()
      const name = entry.name
      if (!entry.isFile() || /\.(part|crdownload|download|tmp)$/i.test(name)) continue
      const source = join(path, name)
      remaining.delete(name)
      const old = this.records.get(name)
      const record = { name, updated_at: now() }
      try {
        const info = await regular(source)
        if (!info) continue
        record.stamp = signature(info)
        record.size = info.size
        const stable = old?.stamp === record.stamp
        if (!explicit && !stable) record.state = 'pending'
        else {
          // A new frozen receipt may match a previous unmatched file.
          const known = stable && !explicit && old.state === 'unmatched' && old.package_sha256
          if (known && !byHash.has(known) && !names.has(name.toLowerCase())) continue
          if (!explicit && stable && old.state === 'verified') continue
          // The metadata cache only skips unrelated files. Always hash the
          // actual bytes again before a previously unmatched file can publish.
          const digest = (await fingerprint(source, signal)).sha256
          record.package_sha256 = digest
          if (!unchanged(info, await regular(source))) continue
          const rows = byHash.get(digest)
          if (rows) {
            record.state = 'verified'
            for (const [i, row] of rows.entries()) {
              // Keep the original until all matching receipts have a copy.
              if (!await store.importDrop(row, source, info, i === rows.length - 1, signal)) {
                record.state = 'pending'
                break
              }
            }
          } else if (names.has(name.toLowerCase())) {
            const quarantine = join(path, 'quarantine')
            await directory(quarantine, true)
            const folder = join(quarantine, randomUUID())
            await mkdir(folder, { mode: 0o700 })
            if (!unchanged(info, await regular(source))) continue
            await rename(source, join(folder, name))
            Object.assign(record, { state: 'quarantined', path: folder, message: '同名文件摘要不匹配，已隔离。' })
          } else record.state = 'unmatched'
        }
      } catch (error) {
        signal.throwIfAborted()
        record.state = 'failed'
        record.message = error.code === 'ENOSPC' ? '写入时空间不足，原包已保留。' :
          (error.pipeline ? error.message : '无法读取或接收该文件，请检查文件占用和权限。')
      }
      this.records.set(name, record)
      dirty = true
    }
    for (const name of remaining) {
      if (['pending', 'unmatched', 'failed'].includes(this.records.get(name).state)) {
        this.records.delete(name)
        dirty = true
      }
    }
    if (dirty) await writeTaskStoreFile(this.history, JSON.stringify({ path, records: [...this.records.values()] }))
  }
}
