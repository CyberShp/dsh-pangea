import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { writeTaskStoreFile } from './task-store.js'
import { annotateMarkers, pointManifest, pointOwnership, pointState } from './fault-injection-points.js'
import { inferLegacyPoints } from './fault-injection-legacy-infer.js'

const hash = data => createHash('sha256').update(data).digest('hex')
const digest = data => hash(JSON.stringify(data))
const check = (value, reason) => { if (!value) throw Object.assign(new Error(reason), { recognition: true }) }
const same = isDeepStrictEqual
const safeName = name => typeof name === 'string' && name && !/[\\\x00-\x1f:]/.test(name) &&
  name.split('/').every(p => p && p !== '.' && p !== '..' && p.toLowerCase() !== '.git')

export function historicalTask(task) {
  return !task.point_ownership?.supported && task.generation_complete !== false &&
    ['ready', 'pushed'].includes(task.status) && Boolean(task.result)
}

function project(task, version, reason, resolved) {
  const manifest = resolved?.manifest ?? { supported: false, reason }
  const state = pointState({ ...task, point_ownership: manifest }, version) || {
    supported: false, reason, points: [], active_point_ids: [], withdrawn_point_ids: [],
  }
  const total = state.points.length
  state.recognition = { status: resolved ? 'verified' : 'blocked', reason, total,
    confirmed: resolved ? total : 0, cached: resolved?.cached ?? false, evidence: resolved?.evidence ?? [] }
  if (resolved) {
    const markers = new Map(resolved.result.points.map(p => [p.id, p.marker_strings]))
    for (const point of state.points) {
      if (markers.get(point.id)?.length) point.marker_strings = markers.get(point.id)
    }
  }
  task.point_state = state
  return resolved
}

// Require independent anchors in the immutable input. Sequential edits which
// only apply after another point has been inserted are not independently safe.
function verifyFile(file, base, original, edits, apply) {
  const fail = '同文件的修改相互覆盖或无法独立撤回和恢复'
  const full = apply(file, base, original)
  check(full === apply(file, base, edits), '拆分后的内容与原补丁不一致')
  if (base === null) {
    check(edits.length === 1 && edits[0].before === null, fail)
    return
  }
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const ranges = edits.map(edit => {
    check(typeof edit.before === 'string' && edit.before.length, fail)
    const before = edit.before.replace(/\r?\n/g, eol)
    const start = base.indexOf(before)
    check(start >= 0 && base.indexOf(before, start + 1) === -1, fail)
    return { start, end: start + before.length }
  }).sort((a, b) => a.start - b.start)
  check(ranges.every((r, i) => !i || r.start >= ranges[i - 1].end), fail)
  for (const id of new Set(edits.flatMap(edit => edit.point_ids))) {
    const exclusive = edit => edit.point_ids.length === 1 && edit.point_ids[0] === id
    const removed = edits.filter(exclusive)
    if (!removed.length) continue
    const partial = apply(file, base, edits.filter(e => !exclusive(e)))
    check(partial !== full && apply(file, partial, removed) === full, fail)
  }
}

// Only hydrate paths registered in the original task. Read objects through
// alternates, never run checkout/add, or create refs, in the user's repository.
async function proveRepo(directory, repo, original, edits, { git, apply, applyEdits, readSafe }) {
  const { repo_id: id, base_commit: base } = repo
  const files = [...new Set(original.map(e => e.path))].sort()
  check(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && /^(?:[\da-f]{40}|[\da-f]{64})$/.test(base) &&
    files.every(safeName) && same(files, [...repo.files].sort()), '历史基线或修改文件清单不完整')
  // Windows TEMP may use an 8.3 alias. readSafe compares against real file paths.
  const temp = await mkdtemp(path.join(await realpath(os.tmpdir()), 'pangea-fi-check-'))
  const run = (...args) => git(temp, args)
  try {
    const format = base.length === 64 ? 'sha256' : 'sha1'
    await run('init', '--quiet', '--object-format=' + format)
    const sync = path.resolve(directory, '../../../fi-sync', digest([id, format]).slice(0, 24), 'objects.git')
    const sources = [path.join(directory, 'repositories', id, '.git'), sync]
    const roots = []
    for (const source of sources) {
      try {
        const objects = await realpath(path.join(source, 'objects'))
        if (!/[\n\r]/.test(objects)) roots.push(objects.split(path.sep).join('/'))
      } catch { /* One of the isolated stores may have been archived. */ }
    }
    check(roots.length, '找不到原任务的 Git 基线，无法校验历史补丁')
    const alternates = path.join(temp, '.git/objects/info/alternates')
    const paths = roots.join('\n') + '\n'
    await writeFile(alternates, paths)
    await run('read-tree', base)
    const entries = (await run('--literal-pathspecs', 'ls-tree', '-z', base, '--', ...files)).split('\0').filter(Boolean)
    check(entries.every(row => /^100(?:644|755) blob /.test(row)), '历史修改包含非普通文件')
    const existing = entries.map(row => row.slice(row.indexOf('\t') + 1))
    if (existing.length) await run('checkout-index', '--', ...existing)
    for (const file of files) {
      const input = await readSafe(temp, file)
      const authored = original.filter(e => e.path === file)
      verifyFile(file, input, authored, edits.filter(e => e.path === file), apply)
    }
    await applyEdits(temp, edits)
    // Git may freshen an existing loose object's mtime when adding a blob
    // already present in an alternate. Write only to the disposable store.
    await writeFile(alternates, '')
    await run('--literal-pathspecs', 'add', '--', ...files)
    await writeFile(alternates, paths)
    const diff = await run('diff', '--cached', '--no-ext-diff', '--no-textconv', base)
    check(hash(diff) === repo.diff_sha256, '重放结果与历史补丁不一致')
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

// The cache contains no source. Derive the mapping from the immutable authored
// result on every load and bind the proof to both the input and the exact plan.
// An edited cache can never supply its own edit text, owners or marker strings.
async function prove(directory, repositories, result, inferred, receipt, hooks) {
  const cache = path.join(directory, 'point-ownership-v1.json')
  try {
    const stat = await lstat(cache)
    check(stat.isFile() && stat.size < 1024 * 1024, '桩点识别记录不可读')
    if (same(JSON.parse(await readFile(cache, 'utf8')), receipt)) return true
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
  }
  for (const repo of repositories) {
    const local = edits => edits.filter(e => e.repo_id === repo.repo_id)
    await proveRepo(directory, repo, local(result.edits), local(inferred.edits), hooks)
  }
  await writeTaskStoreFile(cache, JSON.stringify(receipt, null, 2) + '\n')
  return false
}

export class HistoricalPoints {
  #pending = new Map()
  constructor(hooks) { this.hooks = hooks }

  async identify(directory, record, version, saved) {
    try {
      const { result, resultSha256 } = await saved()
      if (result.edits?.length && result.edits.every(e => Array.isArray(e?.point_ids)) && pointOwnership(result).supported) return
      check(resultSha256 === record.result_sha256 && (!version?.result_sha256 || version.result_sha256 === resultSha256),
        '原始生成结果与历史记录的摘要不一致')
      check(!version?.build_id || version.result_sha256, '历史出包缺少原始生成结果的摘要，无法核对版本')
      const inferred = inferLegacyPoints(result)
      check(inferred.edits, inferred.reason)
      const { edits, ...metadata } = result
      check(same(metadata, record.result), '桩点信息与原始生成结果不一致')
      const ids = new Set(edits.map(e => e.repo_id))
      const repositories = record.repositories.filter(r => ids.has(r.repo_id) || r.diff || r.files?.length)
      check(repositories.length === ids.size && repositories.every(r => ids.delete(r.repo_id) &&
        typeof r.diff === 'string' && r.diff && hash(r.diff) === r.diff_sha256 && Array.isArray(r.files)),
        '原始补丁缺失或摘要不一致，无法确认桩点归属')
      const receipt = {
        schema: 1, run_id: record.run_id, task_id: record.id, result_sha256: resultSha256,
        repositories: repositories.map(({ repo_id, base_commit, diff_sha256, files }) => ({ repo_id, base_commit, diff_sha256, files })),
        plan_sha256: digest(inferred.edits), owners: inferred.edits.map(e => e.point_ids), evidence: inferred.evidence,
      }
      const fingerprint = digest([receipt.schema, receipt.result_sha256, receipt.repositories, receipt.plan_sha256])
      check(!version?.point_manifest?.history_sha256 || version.point_manifest.history_sha256 === fingerprint,
        '历史桩点归属与最近一次变更不一致')
      const key = JSON.stringify([directory, fingerprint])
      if (!this.#pending.has(key)) {
        this.#pending.set(key, prove(directory, repositories, result, inferred, receipt, this.hooks)
          .finally(() => this.#pending.delete(key)))
      }
      const cached = await this.#pending.get(key)
      const resolved = { ...result, points: result.points.map(p => ({ ...p })), edits: inferred.edits }
      annotateMarkers(resolved)
      const manifest = { ...pointManifest(resolved), history_sha256: fingerprint }
      return project(record, version, '', { result: resolved, manifest, cached, evidence: inferred.evidence })
    } catch (error) {
      const reason = error.recognition ? error.message : '无法用原始基线重放历史补丁，已保留原记录'
      project(record, version, reason)
      return { reason }
    }
  }
}
