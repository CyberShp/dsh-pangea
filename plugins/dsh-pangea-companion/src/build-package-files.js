// The host allocates directories. Neither a remote object reference nor an
// absolute path in a receipt can choose where a file is written.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
export const fail = (message, statusCode = 409) => { throw Object.assign(new Error(message), { pipeline: true, statusCode }) }
export const missing = error => { if (error.code !== 'ENOENT') throw error }
const marker = '.pangea-key'
export const safeName = name => typeof name === 'string' && name.length <= 90 && name.trim() &&
  !/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
export const fileName = row => {
  const given = row.file_name || (/\.[a-z0-9]{1,10}$/i.test(row.artifact_ref) ? row.artifact_ref : row.package_id)
  return safeName(given) && !/\.part$/i.test(given) && given.toLowerCase() !== marker ? given : 'package.bin'
}

export async function read(path, fallback) {
  const info = await lstat(path).catch(missing)
  if (!info) return fallback
  if (!info.isFile() || info.nlink !== 1) fail('构建包索引不可读。')
  return JSON.parse(await readFile(path, 'utf8'))
}

// Check each existing parent before creating a directory. Never follow a junction
// from the managed subtree when publishing or removing a package.
export async function directory(path, create = false) {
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

export async function regular(path) {
  const stat = await lstat(path).catch(missing)
  if (stat && (!stat.isFile() || stat.nlink !== 1 || !same(await realpath(path), path))) fail('构建包文件路径无效。')
  return stat
}

export const unchanged = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino &&
  a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs

export async function fingerprint(path, signal) {
  const before = await regular(path)
  if (!before) fail('构建包已移除。')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!unchanged(before, await file.stat())) fail('校验期间文件已变化。')
    const digest = createHash('sha256')
    for await (const chunk of file.createReadStream({ signal, autoClose: false })) digest.update(chunk)
    if (!unchanged(before, await regular(path))) fail('校验期间文件已变化。')
    return { info: before, sha256: digest.digest('hex') }
  } finally { await file.close() }
}

export const packageRoot = data => join(data, 'instances', 'workbench', 'artifacts')
export function defaultData(home) {
  const instance = dirname(home)
  return basename(instance) === 'workbench' && basename(dirname(instance)) === 'instances'
    ? dirname(dirname(instance)) : instance
}

export async function validateLocation(data, owner) {
  const instance = dirname(owner.home)
  const forbidden = [owner.root, owner.home, join(instance, 'work'), join(instance, 'updates'),
    process.env.PANGEA_WORKSPACE_ROOT, process.env.PANGEA_BUILD_STATE_DIR]
  const python = process.env.PANGEA_PYTHON
  if (python && basename(dirname(dirname(python))) === 'runtime') forbidden.push(dirname(dirname(dirname(python))))
  for (const dir of forbidden.filter(Boolean)) {
    const part = relative(dir, data)
    if (!isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep)) fail('请选择安装、工作区、更新和构建状态目录以外的位置。')
  }
  for (let dir = data; dirname(dir) !== dir; dir = dirname(dir)) {
    if (await lstat(join(dir, 'PANGEA.exe')).catch(missing)) fail('请在安装目录以外选择数据根目录。')
    if (/^(downloads|下载)$/i.test(basename(dir)) || await lstat(join(dir, '.git')).catch(missing))
      fail('请在下载目录和代码仓以外选择数据根目录。')
  }
}

// Protect each shortened component, even when two workspaces share a volume.
// Unknown pre-existing directories are occupied. Old indices may reclaim their
// exact legacy layout, but never a path claimed by a different full digest.
const lengths = [16, 16, 20]
function keys(workspace, row) { return [workspace, hash(row.request_id), row.id] }
export function relativePath(workspace, row, saved) {
  const full = keys(workspace, row)
  const parts = saved?.split(/[\\/]/) ?? full.map((id, i) => id.slice(0, lengths[i]))
  if (saved && (parts.length !== 4 || parts.pop() !== fileName(row) ||
    parts.some((key, i) => key.length < lengths[i] || !full[i].startsWith(key)))) fail('构建包相对路径与索引不符。')
  return join(...parts, fileName(row))
}

async function claim(parent, full, start, legacy) {
  for (let size = start; size < 72; size += 8) {
    const path = join(parent, full.slice(0, size))
    const keyFile = join(path, marker)
    let created = false
    try { await mkdir(path, { mode: 0o700 }); created = true } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    if (!await directory(path)) fail('构建包目录不可用。')
    if (created || legacy && size === start) {
      try { await writeFile(keyFile, full, { flag: 'wx', mode: 0o600 }) } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    }
    const info = await regular(keyFile)
    if (info?.size === full.length && await readFile(keyFile, 'utf8') === full) return path
    if (size >= full.length) break
  }
  fail('构建包目录标识冲突，原文件已保留。')
}

export async function allocate(root, workspace, row, legacy = false) {
  await directory(root, true)
  let path = root
  const full = keys(workspace, row)
  const prior = row.root === root && row.relative_path?.split(sep)
  for (const [i, key] of full.entries()) {
    path = await claim(path, key, prior?.[i]?.length || lengths[i], legacy)
  }
  return relative(root, join(path, fileName(row)))
}
