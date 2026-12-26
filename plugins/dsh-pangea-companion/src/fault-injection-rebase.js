import { createHash } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import { openSyncStore } from './fault-injection-sync.js'
import { readRepositorySettings } from './repositories/git-source.js'

const reject = message => Object.assign(new Error(message), { statusCode: 409 })
const stale = () => reject('个人分支、同步来源或仓库配置已变化，请重新预检 Rebase。')

// A rebase must not silently drop remote-only changes or flatten merges.
// Use the newer personal tip only if it contains the other one in full.
async function plan(service, dataRoot, ctx) {
  const { sync, run } = ctx
  const { repo_id, personal_branch: branch, remote_branch, sync_branch, personal_commit: remote,
    local_commit: local, source_commit: source } = sync
  const [localOnly, remoteOnly] = (await run('rev-list', '--count', '--left-right', local + '...' + remote)).split(/\s+/).map(Number)
  const head = localOnly ? local : remote
  const range = source + '..' + head
  const published = Number(await run('rev-list', '--count', source + '..' + remote))
  const commits = head === remote ? published : Number(await run('rev-list', '--count', range))
  const info = { repo_id, branch, remote_branch, sync_branch, head, remote_head: remote, source_head: source, published, commits }
  const blocked = message => ({ ...info, status: 'blocked', message })
  if (localOnly && remoteOnly) return blocked('本地和远端个人分支均有独立提交，请先合并两端修改。')
  if (!await run('rev-list', '--max-count=1', head + '..' + source)) {
    return { ...info, status: 'current', message: '个人分支已包含同步来源，无需 Rebase。' }
  }
  // Rollback identifies a delivery by its original commit. Never turn a
  // tracked delivery into an untracked patch, even in a new branch.
  const records = await service.collectRecordedInjectionCommits(dataRoot, repo_id, { includeRestore: true, limit: Infinity })
  if (records.length && commits) {
    const history = new Set(records.map(item => item.commit))
    for (let skip = 0; skip < commits; skip += 4096) {
      const page = await run('rev-list', '--max-count=4096', '--skip=' + skip, range)
      if (page.split('\n').some(sha => history.has(sha))) {
        return blocked('待重放历史包含打桩交付记录。为保留按任务撤回能力，请使用常规同步。')
      }
    }
  }
  if (await run('rev-list', '--merges', '--max-count=1', range)) {
    return blocked('待重放历史包含合并提交，请使用常规同步以保留原有冲突处理。')
  }
  let tree
  try {
    tree = (await run('merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', source, head)).split('\0')[0]
  } catch (error) {
    if (!error.mergeConflicts?.length) throw error
    return { ...blocked('Rebase 预检冲突：' + error.mergeConflicts.join('、')), conflicts: error.mergeConflicts }
  }
  return { ...info, status: 'preview', tree,
    message: '仅在隔离仓库重放已提交的修改。保留原分支和未提交内容，不推送远端。' }
}

async function replay(service, dataRoot, ctx, preview, ref) {
  const { signal, store } = ctx
  const { repo_id, source_head, head, commits, tree } = preview
  const scratch = await mkdtemp(path.join(path.dirname(store), 'rebase-'))
  const git = (...args) => service.git(scratch, args, signal)
  try {
    await git('clone', '--shared', '--no-checkout', '--', store, '.')
    await git('checkout', '--detach', head)
    try {
      await git('-c', 'user.name=PANGEA', '-c', 'user.email=pangea@localhost', '-c', 'commit.gpgSign=false',
        '-c', 'rerere.enabled=false', '-c', 'rebase.updateRefs=false', 'rebase', '--merge',
        '--no-fork-point', '--no-rebase-merges', '--reapply-cherry-picks', '--empty=keep', source_head)
    } catch (error) {
      signal.throwIfAborted()
      const conflicts = (await git('diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean)
      if (!conflicts.length) throw error
      throw reject('逐次重放提交时发生冲突，未改动原分支：' + conflicts.join('、'))
    }
    const result = await git('rev-parse', 'HEAD')
    if (await git('merge-base', source_head, result) !== source_head ||
        Number(await git('rev-list', '--count', source_head + '..' + result)) !== commits ||
        await git('rev-parse', 'HEAD^{tree}') !== tree) {
      throw reject('重放后的提交数或文件内容与预检不符，已停止保存。')
    }
    // The repository operation lock coordinates PANGEA, not external clients.
    // Refresh both remote tips and the local branch before retaining a result.
    const settings = await readRepositorySettings(dataRoot, repo_id)
    const sourcePath = await realpath(settings.git_path || path.join(dataRoot, 'repositories', repo_id))
    const fresh = await openSyncStore({ git: service.git, dataRoot, repoId: repo_id, sourcePath, settings, signal })
    if (ctx.revision !== fresh.revision) throw stale()
    await ctx.run('fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--', scratch, 'HEAD:' + ref)
    return result
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
}

// withSyncStore holds the same repositoryOperation lock as build and sync.
// Results are local branches in PANGEA's private store. The analysis checkout
// and the remote receive neither a checkout, an updated ref nor a push.
export async function rebaseInjection(service, dataRoot, { repo_id, confirm_token } = {}) {
  return service.withSyncStore(dataRoot, repo_id, async ctx => {
    const token = createHash('sha256').update(JSON.stringify(['rebase', await realpath(dataRoot), repo_id, ctx.revision])).digest('hex')
    if (confirm_token !== undefined && confirm_token !== token) throw stale()
    const { tree, ...preview } = await plan(service, dataRoot, ctx)
    if (preview.status !== 'preview') {
      if (confirm_token !== undefined) throw reject(preview.message)
      return preview
    }
    const ref = 'refs/heads/pangea/rebase/' + token.slice(0, 24)
    const saved = await ctx.run('for-each-ref', '--format=%(objectname)', ref)
    if (!saved && confirm_token === undefined) return { ...preview, confirm_token: token }
    if (saved && await ctx.run('rev-parse', ref + '^{tree}') !== tree) throw reject('隔离分支已变化，已停止覆盖。')
    const result = saved || await replay(service, dataRoot, ctx, { ...preview, tree }, ref)
    return { ...preview, status: 'completed', result_repo: ctx.store, result_ref: ref, result_commit: result,
      message: 'Rebase 结果已保存在隔离分支。原个人分支和远端保持不变。' }
  })
}
