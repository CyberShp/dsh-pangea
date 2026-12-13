import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

const PANGEA_MARKER = path.join('.agents', 'pangea', 'dsh.md')

function directoryIdentity(value) {
  if (typeof value !== 'string' || value.trim() === '') return null
  try {
    const canonical = realpathSync.native(path.resolve(value))
    const stat = statSync(canonical, { bigint: true })
    if (!stat.isDirectory()) return null
    return { canonical, dev: stat.dev.toString(), ino: stat.ino.toString() }
  } catch {
    return null
  }
}

function desktopDirectoryIdentity(identity) {
  if (!identity) return null
  const dev = BigInt(identity.dev).toString(16).padStart(8, '0').slice(-8)
  const ino = BigInt(identity.ino).toString(16).padStart(16, '0').slice(-16)
  return `${dev}-${ino}`
}

let ownerCache
export function desktopMigrationOwner() {
  if (ownerCache !== undefined) return ownerCache
  if (process.platform !== 'win32') return os.userInfo().username
  try {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR
    if (!systemRoot || !path.win32.isAbsolute(systemRoot)) return (ownerCache = null)
    const whoami = path.win32.join(systemRoot, 'System32', 'whoami.exe')
    if (!existsSync(whoami)) return (ownerCache = null)
    const value = execFileSync(whoami, ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }).trim()
    const sid = value.split(',').at(-1)?.trim().replace(/^"|"$/g, '')
    ownerCache = /^S-1-\d+(?:-\d+)+$/.test(sid ?? '') ? sid : null
    return ownerCache
  } catch { return (ownerCache = null) }
}

function transactionPathIsUnlinked(value) {
  let cursor = path.resolve(value)
  try {
    while (true) {
      if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) return false
      const parent = path.dirname(cursor)
      if (parent === cursor) return true
      cursor = parent
    }
  } catch { return false }
}

function desktopManagedLaunchRoot(workspace) {
  if (typeof workspace !== 'string' || path.basename(path.resolve(workspace)).toLowerCase() !== 'launch-root') return false
  try {
    if (!lstatSync(path.resolve(workspace)).isSymbolicLink()) return false
    const installRoot = path.resolve(path.dirname(workspace))
    if (!transactionPathIsUnlinked(installRoot)) return false
    const parent = realpathSync.native(path.dirname(installRoot))
    const canonicalInstall = path.join(parent, path.basename(installRoot))
    const installKey = createHash('sha256').update(canonicalInstall.toLowerCase(), 'utf8').digest('hex')
    const receiptPath = path.join(parent, `.pangea-update-${installKey}.json.data.json`)
    if (!transactionPathIsUnlinked(receiptPath) || !lstatSync(receiptPath).isFile()) return false
    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8').replace(/^\uFEFF/, ''))
    const owner = desktopMigrationOwner()
    if (!owner || receipt?.schema_version !== 1 || receipt.owner !== owner
      || typeof receipt.install_root !== 'string'
      || (process.platform === 'win32'
        ? receipt.install_root.toLowerCase() !== canonicalInstall.toLowerCase()
        : receipt.install_root !== canonicalInstall)
      || !Array.isArray(receipt.entries) || receipt.entries.length !== 2) return false
    const names = new Set()
    let expectedIdentity = null
    for (const entry of receipt.entries) {
      if (!['launch-root', 'local-skills'].includes(entry?.name) || names.has(entry.name)
        || typeof entry.identity !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{16}$/.test(entry.identity)) return false
      names.add(entry.name)
      if (entry.name === 'launch-root') expectedIdentity = entry.identity
    }
    const dataTarget = path.join(parent, `pangea-data-${installKey}`, 'launch-root')
    const actualTarget = realpathSync.native(path.resolve(workspace))
    const expectedTarget = realpathSync.native(dataTarget)
    const targetMatches = process.platform === 'win32'
      ? actualTarget.toLowerCase() === expectedTarget.toLowerCase()
      : actualTarget === expectedTarget
    return names.has('launch-root') && names.has('local-skills')
      && transactionPathIsUnlinked(dataTarget)
      && targetMatches
      && desktopDirectoryIdentity(directoryIdentity(workspace)) === expectedIdentity
  } catch { return false }
}

function samePath(left, right) {
  if (typeof left !== 'string' || !left.trim() || typeof right !== 'string' || !right.trim()) return false
  const a = path.resolve(left), b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function managedAlias(value) {
  if (desktopManagedLaunchRoot(value)) return true
  // The child must be real, not a second junction to some unrelated data root.
  const parent = path.dirname(path.resolve(value))
  return desktopManagedLaunchRoot(parent) && !lstatSync(value).isSymbolicLink()
}

export function sameDirectoryEntity(left, right) {
  // Identical stored paths also cover legacy tasks whose directory is not yet created.
  if (samePath(left, right)) return true
  const a = directoryIdentity(left), b = directoryIdentity(right)
  if (!a || !b || a.dev !== b.dev || a.ino !== b.ino || !samePath(a.canonical, b.canonical)) return false
  // A valid receipt on one side must never bless an arbitrary link on the other.
  try {
    return (samePath(left, a.canonical) && managedAlias(right)) ||
      (samePath(right, b.canonical) && managedAlias(left))
  } catch { return false }
}

export function taskBelongsToWorkspace(task, workspace, dataRoot) {
  return Boolean(task && typeof workspace === 'string' && existsSync(path.join(workspace, PANGEA_MARKER)) &&
    sameDirectoryEntity(task.workspace, workspace) && sameDirectoryEntity(task.data_root, dataRoot))
}

export function taskWorkspaceMatches(task, workspace) {
  if (!task || !existsSync(path.join(workspace, PANGEA_MARKER))) return false
  // Standalone tasks can have a custom data directory. Crossing a managed
  // alias without an explicit host root still requires the Desktop data root.
  return samePath(task.workspace, workspace) ||
    taskBelongsToWorkspace(task, workspace, path.join(workspace, 'pangea-data'))
}
