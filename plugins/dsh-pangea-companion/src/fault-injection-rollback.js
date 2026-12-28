import { isRepositoryId } from './repositories/identity.js'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import { latestDelivery, mergedTree, openSyncStore, snapshot } from './fault-injection-sync.js'
import { readRepositorySettings } from './repositories/git-source.js'
import { changePoints, pointManifest, selectPointEdits } from './fault-injection-points.js'
import { resolveCommitMessage } from './fault-injection-candidates.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const reject = message => Object.assign(new Error(message), { statusCode: 409 })
const key = item => item.run_id + '\0' + item.task_id
const sha = value => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)
const paths = output => output.split('\0').filter(Boolean)
const stale = () => reject('分支、任务或桩点范围已变化，请重新预览后再确认')

// Activity lists may outlive a failed push. Never copy raw transport diagnostics
// (remote URLs, paths, credentials or command lines) into these receipts.
function failureSummary(error, build, cancelled) {
  if (build.repositories.some(repo => !repo.pushed && repo.push_result === 'unconfirmed')) return '推送结果待确认，请重新预览以核对远端分支'
  const action = build.rollback?.operation === 'restore' ? '恢复' : '撤回'
  if (cancelled) return action + '已停止，请核对各仓库的推送结果'
  if (error?.conflicts || /个人修改与桩点重叠/.test(error?.message)) return '个人修改与桩点冲突，请保留现场并手动核对'
  if (/重新预览|stale info|non-fast-forward|fetch first/i.test(error?.message)) return stale().message
  if (/无需再次推送/.test(error?.message)) return '此任务已撤回，无需再次推送'
  if (/补丁已变化|无法重放|无法单独分离|安全撤回|任务清单|文件清单/.test(error?.message)) return '补丁或归属记录无法核对，已停止' + action
  if (build.failure_phase === 'pushing') return '远端未接受' + action + '，请核对个人分支和提交门禁'
  return '无法核对当前分支的有效出包，请重新预览' + action + '范围'
}

// Compare the actual removed and added lines, ignoring blob IDs and hunk offsets.
// A merge driver that silently chooses one side must not authorize unrelated edits.
async function delta(run, from, to) {
  const output = await run('diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--binary', '--unified=0', from, to, '--')
  return output.replace(/^index [0-9a-f]+\.\.[0-9a-f]+/gm, 'index').replace(/^@@ .*? @@.*$/gm, '@@')
}

async function openRepository(service, dataRoot, repo, signal) {
  const repoId = repo.repo_id
  const settings = await readRepositorySettings(dataRoot, repoId)
  const sourcePath = await realpath(settings.git_path || path.join(dataRoot, 'repositories', repoId))
  if (sourcePath !== repo.source_path || settings.personal_branch !== repo.personal_branch ||
      (settings.remote_branch || settings.personal_branch) !== repo.remote_branch) throw stale()
  return openSyncStore({ git: service.git, dataRoot, repoId, sourcePath, settings, signal })
}

// The latest *reachable* composition, not the last selected checkboxes, owns
// the stubs. Verify both its recorded membership and exact result bytes.
async function membership(service, dataRoot, ctx, target, tasks, unchanged, change) {
  const repoId = ctx.sync.repo_id
  const records = await service.collectRecordedInjectionCommits(dataRoot, repoId, { includeRestore: true, limit: Infinity })
  const previous = await latestDelivery(ctx, records, { includeRestore: true })
  if (!previous || previous.source_type === 'legacy_task') throw reject(repoId + '：当前个人分支没有可核对的打桩出包记录')
  const delivery = await service.readBuild(dataRoot, previous.source_id)
  const original = delivery.repositories?.find(r => r.repo_id === repoId && r.commit === previous.commit)
  if (!original || !sha(original.commit) || !sha(original.base_commit) ||
      original.remote_branch !== ctx.sync.remote_branch || original.personal_branch !== ctx.sync.personal_branch) {
    throw reject(repoId + '：远端分支与原始出包记录不一致')
  }
  // Git can skip a publication when two task sets generate the very same
  // bytes. An unchanged delivery does not own the original commit, but a
  // different membership on that commit must block its removal.
  const claims = rows => digest((rows || []).map(key).sort())
  const competing = unchanged.filter(repo => repo.repo_id === repoId && repo.remote_branch === original.remote_branch &&
    sha(repo.commit) && claims(repo.applied) !== claims(original.applied))
  if (competing.length) {
    const competingTip = await latestDelivery(ctx, [previous, ...competing], { includeRestore: true })
    if (competingTip !== previous) throw reject(repoId + '：当前提交被其他任务复用，无法单独分离桩点')
  }
  const previousAction = delivery.rollback && key(delivery.rollback) === key(target) &&
    delivery.rollback.result_sha256 === target.result_sha256
  if (previousAction && !change && !delivery.rollback.active_point_ids?.length) {
    // A multi-repository push is not atomic. Resume only repositories whose
    // rollback has not reached the remote. Never publish a second inverse.
    return { original, already: true }
  }
  const dormant = [...(original.dormant || [])]
  // A later ordinary package may contain only the other tasks. Recover an
  // inactive selection only from its proven withdrawal in this branch's history.
  if (target.operation === 'restore' && !change.before.length && !delivery.restore_baseline &&
      ![...(original.applied || []), ...dormant].some(item => key(item) === key(target))) {
    const version = tasks.get(key(target)).record.point_state
    const removed = version?.build_id && await latestDelivery(ctx,
      records.filter(record => record.source_id === version.build_id), { includeRestore: true })
    if (removed) {
      const receipt = await service.readBuild(dataRoot, removed.source_id)
      const old = receipt.repositories.find(row => row.repo_id === repoId && row.commit === removed.commit)
      const prior = old?.dormant?.find(item => key(item) === key(target))
      if (old?.remote_branch === original.remote_branch && old.personal_branch === original.personal_branch &&
          receipt.status === 'pushed' && receipt.rollback && key(receipt.rollback) === key(target) &&
          prior?.active_point_ids?.length === 0 && prior.result_sha256 === target.result_sha256) dormant.push(prior)
    }
  }
  const scope = [...(original.applied || []), ...dormant]
  if (original.composition_order) {
    const order = new Map(original.composition_order.map((id, index) => [id, index]))
    scope.sort((a, b) => (order.get(key(a)) ?? scope.length) - (order.get(key(b)) ?? scope.length))
  }
  if (!scope.some(item => key(item) === key(target))) {
    throw reject(repoId + '：当前个人分支的有效出包中没有此任务，已停止撤回')
  }
  const entries = []
  for (const applied of scope) {
    const item = dormant.includes(applied) ? applied :
      [...(delivery.items || []), ...(delivery.preserved_partial || [])].find(candidate => key(candidate) === key(applied))
    if (!item || entries.some(row => key(row.item) === key(item))) throw reject(repoId + '：出包任务清单不完整或重复')
    if (!tasks.has(key(item))) tasks.set(key(item), await service.loadAndValidateBuildTask(dataRoot, item))
    const raw = tasks.get(key(item))
    if (item.result_sha256 !== raw.resultSha256) throw reject(repoId + '：历史任务补丁已变化，不能安全撤回')
    const task = selectPointEdits(raw, item.active_point_ids)
    const local = entry => entry.edits.filter(edit => edit.repo_id === repoId)
    if (change && key(item) === key(target)) {
      const expected = selectPointEdits(raw, change.before)
      if (digest(local(task)) !== digest(local(expected)) &&
          !(previousAction && delivery.status !== 'pushed' && digest(local(task)) === digest(local(change.selected)) &&
            digest(delivery.rollback.active_point_ids) === digest(target.active_point_ids))) throw stale()
    }
    const files = [...new Set(local(task).map(edit => edit.path))].sort()
    if ((!files.length !== dormant.includes(applied)) || digest(files) !== digest([...(applied.files || [])].sort()))
      throw reject(repoId + '：任务文件清单不一致')
    entries.push({ item, task, files })
  }
  return { original, entries }
}

async function composeRollback(service, build, repo, ctx, target, membership, scratch, hooks, change) {
  const { original, entries } = membership
  const { signal } = ctx
  const { repo_id: repoId } = repo
  const tip = ctx.sync.personal_commit
  const report = (name, state = 'running') => hooks.addActivity(build, 'composing', state, name, repoId)
  const selected = entries.find(row => key(row.item) === key(target))
  const localEdits = task => task.edits.filter(edit => edit.repo_id === repoId)
  const replacement = change && { task: change.selected,
    item: { ...selected.item, point_revision: true, active_point_ids: change.active_point_ids,
      point_manifest: target.point_manifest, affected_case_keys: change.affected_case_keys },
    files: [...new Set(localEdits(change.selected).map(edit => edit.path))] }
  const next = entries.map(row => row === selected ? replacement : row).filter(Boolean)
  const kept = next.filter(row => row.task.edits.length)
  const before = localEdits(selected.task), after = change ? localEdits(change.selected) : []
  const edits = before.filter(edit => !after.includes(edit)).concat(after.filter(edit => !before.includes(edit)))
  const allowed = new Set(edits.map(edit => edit.path))
  const checkout = path.join(scratch, repoId)
  const run = (...args) => service.git(checkout, args, signal)
  const local = { ...ctx, run }
  report('校验原始出包')
  await hooks.cloneIsolatedCheckout(service.git, scratch, ctx.store, checkout, signal)
  // Hydrate only registered files. Keep the entire base tree in the scratch
  // index, including unchanged binaries and LFS pointers. Never edit source_path.
  const previousFiles = [...new Set(entries.flatMap(row => row.files))]
  const files = [...new Set([...previousFiles, ...allowed])]
  // The synchronization base can contain later personal edits. Replaying
  // broad (whole-file) anchors must use the immutable original input instead.
  const base = original.composition_base || original.base_commit
  if (!sha(base)) throw reject(repoId + '：缺少有效的原始合成基线')
  await run('read-tree', base)
  const existing = paths(await run('--literal-pathspecs', 'ls-tree', '-r', '-z', '--name-only', base, '--', ...files))
  if (existing.some(file => !files.includes(file))) throw reject(repoId + '：打桩路径与基线目录重叠')
  if (existing.length) await run('checkout-index', '--', ...existing)
  const compose = async rows => {
    const stage = { repo_id: repoId, failures: [], applied: [] }
    await service.composeInjectionTree({ build, buildDir: scratch, repo: stage, checkout, baseCommit: base,
      loadedTasks: rows.map(row => row.task), opSignal: signal })
    if (stage.failures.length) throw reject(repoId + '：无法重放原始补丁，' + stage.failures[0].error)
    return stage
  }
  const all = await compose(entries)
  if (all.tree !== (original.composition_tree || original.tree) ||
      original.tree !== await run('rev-parse', original.commit + '^{tree}')) {
    throw reject(repoId + '：重放结果与已推送代码不一致，不能安全撤回')
  }
  report('校验原始出包', 'done')
  report('保留其他桩点')
  if (previousFiles.length) await run('--literal-pathspecs', 'restore', '--source=' + base, '--staged', '--worktree', '--', ...previousFiles)
  const retained = await compose(kept)
  const changed = paths(await run('diff', '--no-renames', '--name-only', '-z', all.tree, retained.tree, '--'))
  const sharedEdits = edits.some(edit => edit.before != null && edit.before !== edit.after && !changed.includes(edit.path))
  if (sharedEdits || (!changed.length && edits.length) || changed.some(file => !allowed.has(file))) {
    throw reject(repoId + '：无法单独分离此任务的修改，已停止撤回')
  }
  report('保留其他桩点', 'done')
  report('检查个人修改')
  let clean = original.base_commit
  let tree = retained.tree
  if (tip !== original.commit) {
    // Preserve a clean basis for a future sync. No upstream or unpushed
    // local changes are published as a side effect of a rollback.
    clean = await snapshot(ctx, await mergedTree(ctx, tip, clean, original.commit), tip)
  }
  if (tip !== original.commit || all.tree !== original.tree || base !== clean) {
    const allCommit = await snapshot(local, all.tree, base)
    const keptCommit = await snapshot(local, retained.tree, base)
    tree = await mergedTree(local, tip, keptCommit, allCommit)
    if (await delta(run, tip, tree) !== await delta(run, all.tree, retained.tree) ||
        await delta(run, tip, clean) !== await delta(run, all.tree, base)) {
      throw reject(repoId + '：个人修改与桩点重叠，无法无损撤回')
    }
  }
  report('检查个人修改', 'done')
  const dormant = next.filter(row => !row.files.length).map(row => row.item)
  if (dormant.length) {
    repo.dormant = dormant
    repo.composition_order = next.map(row => key(row.item))
  }
  Object.assign(repo, { applied: retained.applied, files: changed, base_commit: clean, tree,
    composition_base: base, composition_tree: retained.tree,
    removed_commit: original.commit, personal_commit: tip, remote_head: tip, sync_revision: ctx.revision })
  return { run, kept, cleanTree: await ctx.run('rev-parse', clean + '^{tree}') }
}

export async function rollbackInjection(service, dataRoot, input, hooks) {
  const { run_id, task_id, confirm_token } = input
  const execute = confirm_token !== undefined
  if (execute && (typeof confirm_token !== 'string' || !/^[a-f0-9]{64}$/.test(confirm_token))) throw stale()
  const selected = await service.loadAndValidateBuildTask(dataRoot, { run_id, task_id }, { resolvePoints: true })
  const target = { run_id, task_id, name: selected.record.name || task_id, result_sha256: selected.resultSha256 }
  const scoped = input.operation !== undefined || input.point_ids !== undefined
  if (scoped && (!['withdraw', 'restore'].includes(input.operation) || !Array.isArray(input.point_ids) || !input.point_ids.length))
    throw reject('请指定桩点操作及非空桩点清单')
  const restoring = input.operation === 'restore'
  const state = selected.record.point_state
  let change
  if (scoped || (selected.ownership.supported && state)) {
    if (state?.revised && !state.supported) throw reject(state.reason)
    const before = state?.active_point_ids ?? selected.ownership.ids
    if (!scoped && !before.length) throw reject('此任务已撤回，无需再次推送')
    Object.assign(target, { operation: input.operation || 'withdraw',
      ...(scoped && { point_ids: [...input.point_ids].sort() }), point_manifest: selected.manifest || pointManifest(selected.result) })
    change = { ...changePoints(selected, { active_point_ids: before }, target), before }
    Object.assign(target, { active_point_ids: change.active_point_ids, affected_case_keys: change.affected_case_keys })
  }
  const repos = []
  for (const repo_id of [...new Set(selected.edits.map(edit => edit.repo_id))].sort()) {
    if (!isRepositoryId(repo_id)) throw reject('仓库标识无效')
    const settings = await readRepositorySettings(dataRoot, repo_id)
    const source_path = await realpath(settings.git_path || path.join(dataRoot, 'repositories', repo_id))
    repos.push({ repo_id, source_path, personal_branch: settings.personal_branch, remote: settings.remote || 'origin',
      remote_branch: settings.remote_branch || settings.personal_branch, applied: [], failures: [], pushed: false })
  }
  const config = await service.readCommitDefaults(dataRoot)
  const label = restoring ? '恢复桩点' : scoped ? '撤回桩点' : '撤回打桩'
  const message = resolveCommitMessage({ ...config, summary: label + ' ' + target.name,
    custom_message: (restoring ? 'test: restore fault injection ' : 'revert: remove fault injection ') + task_id +
      (scoped ? ' (' + target.point_ids.join(', ') + ')' : '') }, { id: task_id })
  if (!message.ok) throw reject(message.error)
  const build = { id: randomUUID(), created_at: new Date().toISOString(), status: 'composing',
    rollback: target, items: [], repositories: repos, notices: [], error: null, activity: [], commit_message: message.message }
  const dir = execute ? await service.buildDirectory(dataRoot, build.id) : null
  const controller = new AbortController()
  const operation = { controller, status: build.status, activity: build.activity }
  const save = () => service.saveBuild(dir, build)
  const report = (message, state = 'running', repo) => hooks.addActivity(build, build.status, state, message, repo?.repo_id)
  const scopeMessage = restoring ? '核对恢复范围' : '核对撤回范围'
  report(scopeMessage)
  const perform = async signal => {
    const scratch = await mkdtemp(path.join(await realpath(dataRoot), '.pangea', 'rollback-'))
    try {
      const preserved = new Map(), plans = [], identities = [], tasks = new Map([[key(target), selected]])
      const unchanged = (await service.listBuilds(dataRoot)).flatMap(row => row.repositories || [])
        .filter(repo => repo.push_result === 'unchanged')
      for (const repo of repos) {
        signal.throwIfAborted()
        build.current_repository = repo.repo_id
        const ctx = await openRepository(service, dataRoot, repo, signal)
        const members = await membership(service, dataRoot, ctx, target, tasks, unchanged, change)
        identities.push([repo.source_path, ctx.revision, members.original.commit])
        if (members.already) continue
        const plan = await composeRollback(service, build, repo, ctx, target, members, scratch, hooks, change)
        for (const { item } of plan.kept) preserved.set(key(item), item)
        plans.push({ repo, ctx, ...plan })
      }
      if (!plans.some(plan => plan.repo.files.length)) throw reject('此任务已撤回或无法单独分离桩点，无需再次推送')
      build.repositories = plans.map(plan => plan.repo)
      // A multi-repository task can survive in repositories outside this
      // rollback. Keep its membership for future undo, without certifying a
      // partial set of commits as a complete new verification version.
      const partial = []
      for (const item of preserved.values()) {
        const covered = tasks.get(key(item)).edits.every(edit => plans.some(plan =>
          plan.repo.repo_id === edit.repo_id && plan.kept.some(row => key(row.item) === key(item))))
        if (covered) build.items.push(item)
        else partial.push(item)
      }
      if (partial.length) build.preserved_partial = partial
      delete build.current_repository
      const repositories = build.repositories.filter(repo => repo.files.length).map(repo => ({
        repo_id: repo.repo_id, branch: repo.remote_branch, head: repo.personal_commit, files: repo.files,
      }))
      const token = digest([target, identities, repositories, build.items, partial, message.message,
        plans.map(({ repo, cleanTree }) => [repo.tree, cleanTree])])
      if (!execute) return { confirm_token: token, repositories,
        ...(change && { operation: target.operation, point_ids: target.point_ids || change.before,
          active_point_ids: change.active_point_ids, withdrawn_point_ids: change.withdrawn_point_ids,
          shared_files: change.shared_files, affected_case_keys: change.affected_case_keys }),
        preserved: [...preserved.values()].filter(item => key(item) !== key(target)).map(({ run_id, task_id, name }) =>
        ({ run_id, task_id, name })), commit_message: message.message }
      if (token !== confirm_token) throw stale()
      report(scopeMessage, 'done')
      build.status = operation.status = 'pushing'
      await save()
      // Complete all checks and synthesize all one-parent commits before the
      // first network write. Only the captured personal tip can be the parent.
      for (const { repo, ctx, run } of plans) {
        build.current_repository = repo.repo_id
        report('核对个人分支', 'running', repo)
        const fresh = await openRepository(service, dataRoot, repo, signal)
        if (fresh.revision !== ctx.revision) throw stale()
        await ctx.run('update-ref', 'refs/pangea/bases/' + repo.base_commit, repo.base_commit)
        report('核对个人分支', 'done', repo)
        if (!repo.files.length) {
          repo.commit = repo.personal_commit
          repo.push_result = 'unchanged'
          repo.pushed = true
          continue
        }
        const author = ['-c', 'commit.gpgsign=false']
        for (const [name, fallback] of [['user.name', 'PANGEA'], ['user.email', 'pangea@localhost']]) {
          let value
          try { value = await service.git(repo.source_path, ['config', '--get', name], signal) }
          catch { signal.throwIfAborted() }
          author.push('-c', name + '=' + (value || fallback))
        }
        repo.commit = await run(...author, 'commit-tree', repo.tree, '-p', repo.personal_commit, '-m', message.message)
        repo.committed_message = message.message
        report('生成提交', 'done', repo)
      }
      for (const { repo, ctx, run } of plans) {
        signal.throwIfAborted()
        build.current_repository = repo.repo_id
        if (repo.push_result === 'unchanged') continue
        report('推送个人分支', 'running', repo)
        repo.push_result = 'unconfirmed'
        await save()
        const ref = 'refs/heads/' + repo.remote_branch
        try {
          // Explicit lease also rejects a deleted or rewound remote. This is
          // strictly fast-forward: commit-tree used that exact tip as parent.
          await run('push', '--force-with-lease=' + ref + ':' + repo.personal_commit, '--', ctx.targetUrl, repo.commit + ':' + ref)
        } catch (error) {
          if (hooks.isRemotePushRejected(error) || /stale info|non-fast-forward|fetch first/i.test(error.message)) repo.push_result = 'rejected'
          throw error
        }
        repo.pushed = true
        repo.push_result = 'confirmed'
        report('推送个人分支', 'done', repo)
        await save()
      }
      delete build.current_repository
      report(restoring ? '恢复桩点' : scoped ? '撤回所选桩点' : '撤回本次打桩', 'done')
      build.status = 'pushed'
      await save()
      return build
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }
  const locked = () => service.branchExclusive(build, perform, controller.signal, dataRoot)
  if (!execute) return service.buildExclusive(dataRoot, 'rollback-' + build.id, locked)
  const activeKey = service.buildKey(dataRoot, build.id)
  service.active.set(activeKey, operation)
  const published = save()
  operation.done = published.then(locked).catch(async error => {
    build.failure_phase = build.status
    build.failure_repository = build.current_repository
    delete build.current_repository
    build.status = controller.signal.aborted ? 'cancelled' : 'failed'
    build.error = failureSummary(error, build, controller.signal.aborted)
    hooks.activityFailure(build, build.failure_phase, error, build.failure_phase === 'pushing' ? '推送阶段未完成' : '补丁合成失败', controller.signal.aborted)
    await save()
    if (error.statusCode === 409 && !input.background && build.failure_phase === 'composing') throw error
    return build
  }).finally(() => service.active.delete(activeKey))
  if (input.background === true) {
    operation.done.catch(() => {})
    await published
    return structuredClone(build)
  }
  return operation.done
}
