import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { protectedBranchReason } from './repositories/branch-policy.js'
import { writeTaskStoreFile } from './task-store.js'

const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const sha = value => /^(?:[\da-f]{40}|[\da-f]{64})$/.test(value)
const reject = message => Object.assign(new Error(message), { statusCode: 409 })
// Show only enough of each endpoint to distinguish a fork from its
// upstream. Do not add raw URLs, credentials or local paths to receipts.
const endpoint = url => {
  if (path.isAbsolute(url)) return path.basename(url)
  if (url.includes('://')) {
    const parsed = URL.parse(url)
    return parsed ? parsed.host + parsed.pathname : '已配置远端'
  }
  return url.split(/[?#]/, 1)[0].replace(/^[^/:]+@/, '')
}
const heads = branch => 'refs/heads/' + branch

// Fetch and merge only in an isolated object store. The caller owns the
// repositoryOperation lock. The analysis checkout may be on any branch.
export async function openSyncStore({ git, dataRoot, repoId, sourcePath, settings, signal }) {
  const { personal_branch: personal, remote_branch: target = personal, remote = 'origin', sync_branch: branch = 'master' } = settings
  if (!personal || !target) throw reject(repoId + '：请先在仓库配置中选择个人开发分支')
  const forbidden = protectedBranchReason(personal) || protectedBranchReason(target)
  if (forbidden) throw reject(repoId + '：' + forbidden)
  if (target === branch || personal === branch) throw reject(repoId + '：同步来源不能与远端个人分支相同')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(remote)) throw reject('远端名称无效')
  const local = (...args) => git(sourcePath, args, signal)
  if (await realpath(await local('rev-parse', '--show-toplevel')) !== sourcePath) throw reject(repoId + '：请指定 Git 仓库根目录')
  for (const name of new Set([branch, personal, target])) {
    if (!name || typeof name !== 'string' || /^(?:-|refs\/|HEAD$)/.test(name)) throw reject('请使用有效的分支名称')
    await local('check-ref-format', heads(name))
  }
  const urls = (await local('remote', 'get-url', '--push', '--all', remote)).split(/\r?\n/).filter(Boolean)
  if (urls.length !== 1) throw reject(repoId + '：请配置唯一的个人分支推送地址')
  // A relative filesystem remote is relative to the user's checkout, not
  // the new object store. Preserve absolute paths, URI and scp-style remotes.
  const resolveUrl = url => path.isAbsolute(url) || /^[^/]+:/.test(url) ? url : path.resolve(sourcePath, url)
  const sourceUrl = resolveUrl(await local('remote', 'get-url', remote))
  const targetUrl = resolveUrl(urls[0])
  const objectDir = await realpath(path.resolve(sourcePath, await local('rev-parse', '--git-path', 'objects')))
  const format = await local('rev-parse', '--show-object-format')
  // Keep private merge trees usable across a reimport or a workspace move.
  const root = path.join(dataRoot, '.pangea', 'fi-sync', digest([repoId, format]).slice(0, 24))
  const store = path.join(root, 'objects.git')
  const run = (...args) => git(store, args, signal)
  await mkdir(root, { recursive: true })
  const receipt = path.join(root, 'prepared.json')
  const alternates = path.join(store, 'objects', 'info', 'alternates')
  const objectPath = objectDir.split(path.sep).join('/') + '\n'
  let existing
  try { existing = await readFile(alternates, 'utf8') }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
    await git(root, ['init', '--bare', '--object-format=' + format, store], signal)
  }
  if (existing !== objectPath) await writeTaskStoreFile(alternates, objectPath)
  // Keep credentials out of both the receipt and the object store's config.
  const fetch = async (url, pairs) => {
    try {
      await run('fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', url,
        ...pairs.map(([name, slot]) => '+' + heads(name) + ':refs/pangea/' + slot))
    } catch (error) {
      signal?.throwIfAborted()
      const message = String(error.message)
      if (/couldn't find remote ref|not our ref|无法找到远程引用/i.test(message)) {
        if (message.trim().endsWith(heads(target))) throw reject(repoId + '：远端 ' + remote + ' 上不存在个人分支 ' + target)
        throw reject(repoId + '：远端不存在同步来源分支 ' + branch + '，请在打桩管理中选择其他来源分支')
      }
      throw error
    }
  }
  const pair = [target, 'personal']
  if (sourceUrl === targetUrl) await fetch(targetUrl, [pair, [branch, 'source']])
  else {
    await fetch(targetUrl, [pair])
    await fetch(sourceUrl, [[branch, 'source']])
  }
  const personalCommit = await run('rev-parse', '--verify', 'refs/pangea/personal^{commit}')
  const sourceCommit = await run('rev-parse', '--verify', 'refs/pangea/source^{commit}')
  const localCommit = await local('rev-parse', '--verify', heads(personal) + '^{commit}')
  const behind = Number(await run('rev-list', '--count', personalCommit + '..' + sourceCommit))
  const sync = {
    repo_id: repoId, remote, personal_branch: personal, remote_branch: target, sync_branch: branch,
    source_remote: endpoint(sourceUrl), target_remote: endpoint(targetUrl),
    auto_sync: settings.auto_sync !== false, behind, conflicts: [], base_commit: null,
    personal_commit: personalCommit, source_commit: sourceCommit, local_commit: localCommit,
    status: behind ? 'behind' : 'current',
  }
  const identity = digest([sourceUrl, targetUrl, remote, branch, target, personal, sourceCommit, localCommit])
  const revision = digest([identity, personalCommit, sync.auto_sync])
  let saved
  try { saved = JSON.parse(await readFile(receipt, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error }
  if (saved?.revision === revision && sha(saved.base_commit)) {
    const pinned = await run('for-each-ref', '--format=%(objectname)', 'refs/pangea/bases/' + saved.base_commit)
    if (pinned === saved.base_commit) Object.assign(sync, { status: 'ready', base_commit: pinned, removed_commit: saved.removed_commit })
  }
  return { sync, store, revision, identity, receipt, run, targetUrl, signal }
}

export async function mergedTree(ctx, ours, theirs, base) {
  try {
    const tree = await ctx.run('merge-tree', '--write-tree', '--name-only', '--no-messages', '-z',
      ...(base ? ['--merge-base=' + base] : []), ours, theirs)
    return tree.split('\0')[0]
  } catch (error) {
    ctx.signal?.throwIfAborted()
    if (error.mergeConflicts?.length) {
      const conflicts = error.mergeConflicts
      const what = base ? '移除上次打桩修改' : '合并分支'
      const reason = reject(ctx.sync.repo_id + '：' + what + '时发生冲突：' + conflicts.join('、') + '。请在个人分支处理冲突并提交，再重新同步。')
      reason.conflicts = conflicts
      throw reason
    }
    throw error
  }
}

// Temporary merge commits are local only. Publication names the actual remote,
// local and upstream tips as parents, never these bookkeeping commits.
export const snapshot = (ctx, tree, ...parents) => ctx.run('-c', 'user.name=PANGEA', '-c', 'user.email=pangea@localhost',
  '-c', 'commit.gpgsign=false', 'commit-tree', tree, ...parents.flatMap(p => ['-p', p]), '-m', 'PANGEA synchronized baseline')

async function merge(ctx, ours, theirs) {
  if (ours === theirs) return ours
  const common = await ctx.run('merge-base', ours, theirs)
  if (common === ours) return theirs
  if (common === theirs) return ours
  return snapshot(ctx, await mergedTree(ctx, ours, theirs), ours, theirs)
}

// Only the most recent composition on this branch is active. A restore is a
// boundary: older injections must not be inverted a second time.
export async function latestDelivery(ctx, records, { includeRestore = false } = {}) {
  if (!records.length) return null
  const byCommit = new Map(records.map(record => [record.commit, record]))
  // A developer may merge a delivered package as the second parent of a
  // personal commit. A first-parent walk would silently leave its stubs in.
  const tip = ctx.sync.personal_commit
  if (byCommit.has(tip)) {
    const entry = byCommit.get(tip)
    return !includeRestore && entry.source_type === 'restore_baseline' ? null : entry
  }
  for (let skip = 0; ; skip += 4096) {
    const page = (await ctx.run('rev-list', '--topo-order', '--max-count=4096', '--skip=' + skip, tip)).split('\n')
    for (const commit of page) {
      const entry = byCommit.get(commit)
      if (entry) return !includeRestore && entry.source_type === 'restore_baseline' ? null : entry
    }
    if (page.length < 4096) break
  }
  return null
}

export async function prepareSync(ctx, history, { manual = false } = {}) {
  const { sync, run } = ctx
  if (sync.status === 'ready') return sync
  if (!sync.auto_sync && !manual) throw reject(sync.repo_id + '：尚未同步或分支已更新，请先在打桩管理中点击“立即同步”')
  const previous = await latestDelivery(ctx, await history())
  let clean = sync.personal_commit
  const local = sync.local_commit
  let pending = local !== clean && await run('merge-base', local, clean) !== local
  if (previous) {
    const base = previous.base_commit
    if (!sha(base)) throw reject(sync.repo_id + '：历史打桩记录缺少干净基线，请先确认个人分支上的旧桩')
    if (pending && await run('merge-base', local, previous.commit) === previous.commit) {
      clean = await merge(ctx, clean, local)
      pending = false
    }
    // Invert only the previous injection, preserving subsequent edits.
    if (clean === previous.commit) {
      // A divergent local tip can be based on an even older injected
      // package. Preserve ancestry so its changes don't reintroduce old stubs.
      const tree = await run('rev-parse', '--verify', base + '^{tree}')
      clean = pending ? await snapshot(ctx, tree, clean) : base
    } else {
      clean = await snapshot(ctx, await mergedTree(ctx, clean, base, previous.commit), clean)
    }
    sync.removed_commit = previous.commit
  }
  if (pending) clean = await merge(ctx, clean, local)
  sync.base_commit = await merge(ctx, clean, sync.source_commit)
  // Retain earlier bases for revalidation, overlapping edits and undo.
  await run('update-ref', '--no-deref', 'HEAD', sync.base_commit)
  await run('update-ref', 'refs/pangea/bases/' + sync.base_commit, sync.base_commit)
  sync.status = 'ready'
  await writeTaskStoreFile(ctx.receipt, JSON.stringify({
    revision: ctx.revision, base_commit: sync.base_commit, removed_commit: sync.removed_commit,
  }) + '\n')
  return sync
}

export async function publicationParents(git, checkout, repo, signal) {
  const parents = [repo.personal_commit]
  for (const tip of new Set([repo.local_commit, repo.source_commit])) {
    let covered = parents.includes(tip)
    for (const parent of parents) {
      if (covered || await git(checkout, ['merge-base', tip, parent], signal) === tip) { covered = true; break }
    }
    if (!covered) parents.push(tip)
  }
  return parents.flatMap(parent => ['-p', parent])
}

// A lost response is not grounds to replay a push. If the tip advanced, check
// the actual changes as well as ancestry: merging the same delta again should
// leave the current tree intact. This allows unrelated subsequent edits.
export async function verifyDelivery(ctx, repo, inputs, restore) {
  const tip = ctx.sync.personal_commit
  const outdated = () => reject(repo.repo_id + '：此前已推送，但个人分支、同步来源或打桩内容已变化，请重新发起出包。')
  if (repo.sync_identity !== ctx.identity || repo.inputs_hash !== inputs) throw outdated()
  if (repo.pushed) {
    if ((repo.confirmed_tip || repo.commit) !== tip) throw outdated()
    return
  }
  if (tip !== repo.commit) {
    const base = restore ? repo.personal_commit : repo.base_commit
    try {
      const result = await mergedTree(ctx, tip, repo.commit, base)
      if (result !== await ctx.run('rev-parse', tip + '^{tree}')) throw outdated()
    } catch {
      ctx.signal?.throwIfAborted()
      throw outdated()
    }
  }
  repo.confirmed_tip = tip
}
