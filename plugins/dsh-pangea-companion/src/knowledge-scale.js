import { createHash, randomUUID } from 'node:crypto'

// The original quota still applies to every object, draft, proposal and proof.
// Only the two metadata files can grow. Leave room for the local sync time.
const unit = 8 * 1024 * 1024
const maxLimit = 8 * unit
export function knowledgeFileLimit(name) {
  return name === 'index.json' ? maxLimit : name === 'catalog.json' ? maxLimit - 128 : unit
}
export function directoryUsage(bytes) {
  return { bytes, limit: Math.max(1, Math.ceil(bytes / unit)) * unit, maxLimit }
}

export function localStamp(info) {
  return [info.dev, info.ino, info.ctimeNs, info.mtimeNs, info.size].join('/')
}
export function remoteStamp(data) {
  // Shared mounts can return stale or coarse modification times. Always read
  // the shared file and fingerprint its actual bytes, even for a warm check.
  return createHash('sha256').update(data).digest('hex')
}

// Compare the entire metadata record, including the order of the keys and
// legacy extension fields. Re-hashing both full JSON arrays on every append
// used to allocate multiple extra copies of the entire catalogue.
function sameRecord(candidate, known) {
  if (candidate === known) return true
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false
  const keys = Object.keys(candidate)
  const expected = Object.keys(known)
  if (keys.length !== expected.length) return false
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (key !== expected[i]) return false
    const a = candidate[key], b = known[key]
    if (a === b) continue
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
        JSON.stringify(a) !== JSON.stringify(b)) return false
  }
  return true
}

export function hasPrefix(rows, prefix) {
  if (rows === prefix) return true
  if (rows.length < prefix.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (!sameRecord(rows[i], prefix[i])) return false
  }
  return true
}

// Only reuse records from a validated, immutable directory. A different
// history still goes through the normal full chain and rollback checks.
export function reuseValidatedPrefix(rows, prefix) {
  if (!prefix || !hasPrefix(rows, prefix)) return 0
  for (let i = 0; i < prefix.length; i++) rows[i] = prefix[i]
  return prefix.length
}

export function immutableDirectory(index) {
  for (const row of index.releases) Object.freeze(row)
  for (const row of index.revoked) Object.freeze(row)
  Object.freeze(index.releases)
  Object.freeze(index.revoked)
  return Object.freeze(index)
}

// A cursor is a receipt for an exact, previously delivered prefix, scoped to
// this profile and process. Only an append verified under sync.lock carries
// receipts over to the next index. External writes force a complete response.
export class LocalDirectory {
  #cursors = new Map()
  #cursor = ''

  replace(stamp, index, parent) {
    if (!parent || this.index !== parent) this.#cursors.clear()
    this.stamp = stamp
    this.index = index
    this.#cursor = ''
    if (!index) return
    this.#cursor = randomUUID()
    this.#cursors.set(this.#cursor, { released: index.releases.length, retired: index.revoked.length })
    if (this.#cursors.size > 32) this.#cursors.delete(this.#cursors.keys().next().value)
  }

  project(snapshot, cursor) {
    // A concurrent refresh may have installed a newer file while this request
    // was listing drafts. Never assign its cursor to a different snapshot.
    if (this.index?.releases !== snapshot.releases || this.index.revoked !== snapshot.revoked)
      return { ...snapshot, cursor: '', delta: false }
    const base = this.#cursors.get(cursor)
    if (!base) return { ...snapshot, cursor: this.#cursor, delta: false }
    return { ...snapshot, cursor: this.#cursor, delta: true,
      releases: snapshot.releases.slice(base.released), revoked: snapshot.revoked.slice(base.retired) }
  }
}

const publications = new WeakMap()
export function publishedProposals(releases) {
  if (!publications.has(releases)) {
    publications.set(releases, new Map(releases.map(row => [row.proposal, row.digest])))
  }
  return publications.get(releases)
}
