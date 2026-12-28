import { normalizeRepositoryId } from './identity.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'

const context = new AsyncLocalStorage()
const active = new Map()
const analyses = new Set()
const canonical = value => {
  let resolved = path.resolve(value)
  try { resolved = realpathSync.native(resolved) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    // During first import or repair the leaf may not exist yet.
    try { resolved = path.join(realpathSync.native(path.dirname(resolved)), path.basename(resolved)) }
    catch (parentError) { if (parentError.code !== 'ENOENT') throw parentError }
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}
const repositoryPath = (dataRoot, id) => canonical(path.join(dataRoot, 'repositories', normalizeRepositoryId(id)))
const conflict = message => Object.assign(new Error(message), { statusCode: 409 })

// The check and registration are synchronous. Readers may share a checkout,
// but a write cannot slip in between launch validation and coordinator start.
export function reserveAnalysisRepositories(dataRoot, input) {
  const ids = [input.repository, ...(input.related_repositories ?? []),
    ...(input.test_tool_sources ?? []).map(source => source.repo_id)]
  const roots = new Set()
  for (const id of ids) {
    if (!id) continue
    const root = repositoryPath(dataRoot, id)
    if ([...active.values()].some(op => op.roots.has(root))) throw conflict('仓库 ' + id + ' 正在导入或修改，请完成后再启动分析')
    roots.add(root)
  }
  analyses.add(roots)
  return () => analyses.delete(roots)
}
export const repositoryOperationSignal = () => context.getStore()?.signal
export const repositoryOperationsBusy = () => active.size > 0
export async function stopRepositoryOperations() {
  const operations = [...active.values()]
  for (const operation of operations) operation.controller.abort(new Error('仓库操作已停止'))
  await Promise.allSettled(operations.map(operation => operation.done))
}
export async function cancelRepositoryOperation(dataRoot, repoId) {
  const operation = active.get(repositoryPath(dataRoot, repoId))
  if (operation) { operation.controller.abort(new Error('用户停止仓库操作')); await operation.done.catch(() => {}) }
  return { cancelled: Boolean(operation) }
}
// Separate from Git's index.lock: protects application transactions, not Git internals.
export async function repositoryOperation(dataRoot, repoId, callback, { wait = false, signal, sourcePath } = {}) {
  const key = repositoryPath(dataRoot, repoId)
  while (wait && active.has(key)) {
    signal?.throwIfAborted()
    const previous = active.get(key).done
    let cancel
    try {
      await Promise.race([previous.catch(() => {}), new Promise((_, reject) => {
        cancel = () => reject(signal.reason)
        signal?.addEventListener('abort', cancel, { once: true })
      })])
    } finally { signal?.removeEventListener('abort', cancel) }
  }
  signal?.throwIfAborted()
  if (active.has(key)) throw Object.assign(new Error('此仓库正在导入或修改，请稍后重试'), { statusCode: 409 })
  const roots = new Set([key])
  if (sourcePath) roots.add(canonical(sourcePath))
  for (const root of roots) {
    if ([...analyses].some(used => used.has(root))) throw conflict('仓库 ' + repoId + ' 正在用于分析，请稍后重试')
    if ([...active.values()].some(op => op.roots.has(root))) throw conflict('仓库 ' + repoId + ' 的源码目录正在导入或修改，请稍后重试')
  }
  const controller = new AbortController(), operation = { controller, roots, done: null }
  active.set(key, operation)
  const operationSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  operation.done = context.run({ signal: operationSignal }, async () => {
    const directory = path.join(dataRoot, '.pangea', 'repository-locks')
    const file = path.join(directory, createHash('sha256').update(repoId).digest('hex') + '.lock')
    await mkdir(directory, { recursive: true })
    let handle
    try { handle = await open(file, 'wx') }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      let owner
      try { owner = JSON.parse(await readFile(file, 'utf8')) } catch {}
      let dead = false
      if (Number.isInteger(owner?.pid) && owner.pid > 0) {
        try { process.kill(owner.pid, 0) } catch (reason) { dead = reason.code === 'ESRCH' }
      }
      if (!dead) throw Object.assign(new Error('另一进程正在修改此仓库，请稍后重试'), { statusCode: 409 })
      await unlink(file); handle = await open(file, 'wx')
    }
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, repo_id: repoId }))
      operationSignal.throwIfAborted()
      return await callback(operationSignal)
    } finally { await handle.close(); await unlink(file) }
  })
  try { return await operation.done } finally { active.delete(key) }
}
