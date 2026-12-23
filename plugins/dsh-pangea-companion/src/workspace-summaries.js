import { lstat } from 'node:fs/promises'

// Keep I/O bounded even when a single Run owns thousands of records. Return
// the original order so that equal timestamps sort the same on every refresh.
export async function mapRecords(entries, read) {
  let next = 0
  const rows = new Array(entries.length)
  await Promise.all(Array.from({ length: Math.min(12, entries.length) }, async () => {
    while (next < entries.length) {
      const index = next++
      rows[index] = await read(entries[index])
    }
  }))
  return rows
}

// Cache only small list projections. Always enumerate the directory again and
// check the file identity, including atomic replacements by another process.
// An in-flight operation can change status independently of its disk record.
export class WorkspaceSummaries {
  #entries = new Map()

  async read(file, project, { active, revision = '' } = {}) {
    const info = await lstat(file, { bigint: true })
    if (!info.isFile()) throw new Error('任务记录应为普通文件')
    const version = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, revision].join(':')
    const cached = this.#entries.get(file)
    if (cached?.version === version && !active?.()) return structuredClone(cached.row)
    const row = await project()
    if (!active?.() && !['running', 'preflight', 'generating', 'preparing', 'composing', 'pushing', 'unreadable'].includes(row.status)) {
      this.#entries.set(file, { version, row: structuredClone(row) })
      if (this.#entries.size > 4096) this.#entries.delete(this.#entries.keys().next().value)
    }
    return row
  }
}

export function newestFirst(a, b) {
  return String(b.created_at || '').localeCompare(String(a.created_at || ''))
}
