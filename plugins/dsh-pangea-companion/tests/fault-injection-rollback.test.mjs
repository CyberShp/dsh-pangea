import test from 'node:test'
import { createHash } from 'node:crypto'
import { activitySnapshot } from '../src/verification-activity.js'
import { injectionChanges } from '../src/fault-injection-workbench.js'
import { verificationSource } from '../src/single-verification.js'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FaultInjectionService, injectionGit } from '../src/fault-injection.js'

const original = ['int read(void) { return 1; }', '', 'int write(void) { return 2; }', '',
  'int check(void) { return 3; }', '', 'int personal(void) { return 4; }', ''].join('\n')
const injected = original.replace('return 1;', 'return -1; /* FI A */').replace('return 2;', 'return -2; /* FI B */')
const retained = original.replace('return 2;', 'return -2; /* FI B */')
const personal = code => code.replace('return 4;', 'return 411; /* personal */')
// Equal task IDs in different Runs exercise composite identity throughout.
const a = { run_id: 'run-1', task_id: 'task' }, b = { run_id: 'run-2', task_id: 'task' }
const git = (cwd, ...args) => injectionGit(cwd, args)
const tip = remote => git(remote, 'rev-parse', 'personal')
const contents = (remote, file = 'io.c') => git(remote, 'cat-file', 'blob', 'personal:' + file)

async function fixture(t, { ids = ['core'], service = new FaultInjectionService(), shared = false, firstOnly = false, duplicate = false, special = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fi-rollback-'))
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }) })
  const data = path.join(root, 'data')
  const settings = path.join(data, '.pangea', 'repository-settings')
  await mkdir(settings, { recursive: true })
  const repos = []
  for (const repo_id of ids) {
    const source = path.join(root, repo_id), remote = source + '.git'
    await mkdir(source)
    await git(source, 'init', '-b', 'main')
    await git(source, 'config', 'user.name', 'Fixture')
    await git(source, 'config', 'user.email', 'fixture@example.test')
    await writeFile(path.join(source, 'io.c'), original)
    await writeFile(path.join(source, 'readme'), 'unchanged\n')
    await git(source, 'add', '--', 'io.c', 'readme')
    if (special) {
      await mkdir(path.join(source, 'my folder'))
      await writeFile(path.join(source, 'my folder', 'stub 1.h'), 'personal file\n')
      await git(source, 'add', '--', 'my folder')
    }
    await git(source, 'commit', '-m', 'baseline')
    await git(source, 'branch', 'personal')
    await git(root, 'init', '--bare', remote)
    await git(source, 'remote', 'add', 'origin', remote)
    await git(source, 'push', 'origin', 'main', 'personal')
    await writeFile(path.join(settings, repo_id + '.json'), JSON.stringify({
      git_path: source, personal_branch: 'personal', remote: 'origin', sync_branch: 'main',
    }))
    repos.push({ repo_id, source, remote, base_commit: await tip(remote) })
  }
  const files = []
  for (const item of [a, b]) {
    const dir = await service.directory(data, item.run_id, item.task_id)
    await mkdir(path.join(dir, 'generation'))
    const index = item === a ? 1 : 2
    const name = item === a ? 'read failure' : 'write failure'
    await writeFile(path.join(dir, 'task.json'), JSON.stringify({ id: item.task_id, run_id: item.run_id,
      status: 'ready', name, created_at: '2026-01-0' + index, generation_complete: true, repositories: repos }))
    const selectedIds = firstOnly && item === a ? ids.slice(0, 1) : ids
    const point = duplicate ? 1 : index
    const edits = selectedIds.flatMap(repo_id => [
      { repo_id, path: 'io.c', before: original,
        after: original.replace('return ' + point + ';', 'return -' + point + '; /* FI ' + (point === 1 ? 'A' : 'B') + ' */') },
      ...(special && item === a ? [{ repo_id, path: 'my folder/stub [1].h', before: null, after: 'temporary' }] : []),
      { repo_id, path: index + '.h', before: null, after: '/* helper ' + index + ' */\n' },
      ...(shared ? [{ repo_id, path: 'shared.h', before: null, after: '/* shared */\n' }] : []),
    ])
    const file = path.join(dir, 'generation', 'result.json')
    files.push(file)
    await writeFile(file, JSON.stringify({ edits }))
  }
  const delivery = await service.build(data, { items: [b, a], commit_config: { mode: 'default' } })
  assert.equal(delivery.status, 'pushed', delivery.error)
  for (const repo of repos) {
    const expected = duplicate ? original.replace('return 1;', 'return -1; /* FI A */') :
      firstOnly && repo !== repos[0] ? retained : injected
    assert.equal(await contents(repo.remote), expected)
  }
  return { root, service, data, repos, files, delivery }
}

async function userEdit(root, remote, code, branch = 'personal') {
  const dev = await mkdtemp(path.join(root, 'dev-'))
  await git(dev, 'clone', '--single-branch', '--branch', branch, remote, '.')
  await writeFile(path.join(dev, 'io.c'), code)
  await writeFile(path.join(dev, 'notes.txt'), 'developer notes\n')
  await git(dev, 'add', '--', 'io.c', 'notes.txt')
  await git(dev, '-c', 'user.name=Developer', '-c', 'user.email=dev@example.test', 'commit', '-m', 'personal')
  await git(dev, 'push', 'origin', branch)
  return git(dev, 'rev-parse', 'HEAD')
}

test('selective rollback preserves same-file stubs, shared helper, personal lines, unpushed commits, index and untracked files', async t => {
  const { root, data, repos: [{ source, remote }], service, delivery } = await fixture(t, { shared: true })
  const head = await userEdit(root, remote, personal(injected))
  await userEdit(root, remote, original.replace('return 3;', 'return 31;'), 'main')
  await git(source, 'checkout', 'personal')
  await writeFile(path.join(source, 'unpublished.txt'), 'private local change')
  await git(source, 'add', '--', 'unpublished.txt')
  await git(source, 'commit', '-m', 'do not publish')
  await writeFile(path.join(source, 'io.c'), 'staged')
  await git(source, 'add', '--', 'io.c')
  await writeFile(path.join(source, 'io.c'), 'unstaged')
  await writeFile(path.join(source, 'scratch.txt'), 'untracked')
  const refs = await git(source, 'show-ref')
  const before = await git(source, 'status', '--porcelain')
  const preview = await service.rollback(data, a)
  assert.deepEqual(preview.repositories, [{ repo_id: 'core', branch: 'personal', head, files: ['1.h', 'io.c'] }])
  assert.deepEqual(preview.preserved, [{ ...b, name: 'write failure' }])
  assert.equal(await tip(remote), head)
  assert.equal((await service.listBuilds(data)).length, 1)
  const accepted = await service.rollback(data, { ...a, confirm_token: preview.confirm_token, background: true })
  await service.active.get(service.buildKey(data, accepted.id))?.done
  const rollback = await service.readBuild(data, accepted.id)
  assert.equal(rollback.status, 'pushed', rollback.error)
  assert.equal(rollback.repositories[0].commit, await tip(remote))
  assert.equal(await git(remote, 'log', '-1', '--format=%P', 'personal'), head)
  assert.equal(await contents(remote), personal(retained))
  assert.equal(await contents(remote, 'notes.txt'), 'developer notes\n')
  assert.equal(await contents(remote, 'shared.h'), '/* shared */\n')
  assert.equal(await contents(remote, '2.h'), '/* helper 2 */\n')
  await assert.rejects(contents(remote, '1.h'))
  await assert.rejects(contents(remote, 'unpublished.txt'))
  assert.equal(await git(source, 'show-ref'), refs)
  assert.equal(await git(source, 'status', '--porcelain'), before)
  assert.equal(await git(source, 'show', ':io.c'), 'staged')
  assert.equal(await readFile(path.join(source, 'io.c'), 'utf8'), 'unstaged')
  assert.equal(await readFile(path.join(source, 'scratch.txt'), 'utf8'), 'untracked')
  const overview = await service.listWorkspace(data, { overview: true })
  const removed = overview.tasks.find(row => row.run_id === a.run_id)
  assert.equal(removed.latest_rollback.build_id, rollback.id)
  assert.equal(removed.latest_rollback.status, 'pushed')
  assert.equal(removed.latest_pushed_build.build_id, delivery.id)
  assert.equal(overview.tasks.find(row => row.run_id === b.run_id).latest_pushed_build.build_id, rollback.id)
  assert.equal((await service.read(data, a.run_id, a.task_id)).latest_rollback.build_id, rollback.id)
  assert.ok(rollback.activity.some(row => row.message === '撤回本次打桩' && row.state === 'done'))
  await assert.rejects(service.build(data, { build_id: rollback.id }), /重新预览/)
  await assert.rejects(service.rollback(data, a), /已撤回/)
  const next = await service.rollback(data, b)
  const last = await service.rollback(data, { ...b, confirm_token: next.confirm_token })
  assert.equal(last.status, 'pushed', last.error)
  const saved = await service.readBuild(data, last.id)
  assert.deepEqual(saved.items, [])
  assert.deepEqual(saved.repositories[0].applied, [])
  assert.equal(await contents(remote), personal(original))
  await assert.rejects(contents(remote, 'shared.h'))
  assert.deepEqual((await readdir(path.join(data, '.pangea'))).filter(name => name.startsWith('rollback-')), [])
})

test('same-line personal conflict on second repo stops all pushes and leaves source and remote unchanged', async t => {
  const { root, data, service, repos } = await fixture(t, { ids: ['core', 'tools'] })
  const changed = injected.replace('return -1;', 'return 42;')
  await userEdit(root, repos[1].remote, changed)
  const heads = await Promise.all(repos.map(({ remote }) => tip(remote)))
  await assert.rejects(service.rollback(data, a), /冲突.*io.c/)
  assert.deepEqual(await Promise.all(repos.map(({ remote }) => tip(remote))), heads)
  assert.equal(await contents(repos[0].remote), injected)
  assert.equal(await contents(repos[1].remote), changed)
  assert.equal((await service.listBuilds(data)).length, 1)
})

test('stale previews, substituted tasks, and changed retained result bytes cannot authorize publication', async t => {
  const { root, data, service, repos: [{ remote }], files } = await fixture(t)
  const { confirm_token } = await service.rollback(data, a)
  await assert.rejects(service.rollback(data, { ...b, confirm_token }), /重新预览/)
  const head = await userEdit(root, remote, personal(injected))
  await assert.rejects(service.rollback(data, { ...a, confirm_token }), /重新预览/)
  const overview = await service.listWorkspace(data, { overview: true })
  assert.match(overview.tasks.find(row => row.run_id === a.run_id).latest_rollback.error, /重新预览/)
  await writeFile(files[1], (await readFile(files[1], 'utf8')) + '\n')
  await assert.rejects(service.rollback(data, a), /补丁已变化/)
  assert.equal(await tip(remote), head)
  assert.equal(await contents(remote), personal(injected))
})

test('second-repo push failure can be resumed without reapplying the first removal', async t => {
  let pushes = 0, failing = false
  const service = new FaultInjectionService({ git: (cwd, args, signal) => {
    if (args[0] === 'push' && failing && ++pushes === 2) throw Error('test transport interrupted')
    return injectionGit(cwd, args, signal)
  } })
  const { data, repos } = await fixture(t, { ids: ['core', 'tools'], service })
  const plan = await service.rollback(data, a)
  failing = true
  const partial = await service.rollback(data, { ...a, confirm_token: plan.confirm_token })
  assert.equal(partial.status, 'failed')
  assert.equal(partial.failure_repository, 'tools')
  assert.equal(await contents(repos[0].remote), retained)
  assert.equal(await contents(repos[1].remote), injected)
  const first = await tip(repos[0].remote)
  const remaining = await service.rollback(data, a)
  assert.deepEqual(remaining.repositories.map(r => r.repo_id), ['tools'])
  const completed = await service.rollback(data, { ...a, confirm_token: remaining.confirm_token })
  assert.equal(completed.status, 'pushed', completed.error)
  assert.equal(await tip(repos[0].remote), first)
  assert.equal(await contents(repos[1].remote), retained)
})

test('a retained task spanning an untouched repo is not falsely recorded as verified against one new commit', async t => {
  const { data, repos, service, delivery } = await fixture(t, { ids: ['core', 'tools'], firstOnly: true })
  const originalTools = await tip(repos[1].remote)
  const plan = await service.rollback(data, a)
  assert.deepEqual(plan.repositories.map(r => r.repo_id), ['core'])
  assert.deepEqual(plan.preserved, [{ ...b, name: 'write failure' }])
  const removed = await service.rollback(data, { ...a, confirm_token: plan.confirm_token })
  assert.equal(removed.status, 'pushed', removed.error)
  assert.deepEqual(removed.items, [])
  assert.deepEqual(removed.preserved_partial.map(row => row.run_id), [b.run_id])
  assert.equal((await service.read(data, b.run_id, b.task_id)).latest_pushed_build.build_id, delivery.id)
  assert.equal(await tip(repos[1].remote), originalTools)
  for (const repo of repos) assert.equal(await contents(repo.remote), retained)
  const remaining = await service.rollback(data, b)
  assert.deepEqual(remaining.repositories.map(r => r.repo_id), ['core', 'tools'])
  const completed = await service.rollback(data, { ...b, confirm_token: remaining.confirm_token })
  assert.equal(completed.status, 'pushed', completed.error)
  for (const repo of repos) assert.equal(await contents(repo.remote), original)
})

test('rejects duplicate code ownership even when a private helper would otherwise be removed', async t => {
  const { data, repos: [{ remote }], service } = await fixture(t, { duplicate: true })
  const before = await tip(remote)
  await assert.rejects(service.rollback(data, a), /无法单独分离/)
  assert.equal(await tip(remote), before)
  assert.equal(await contents(remote, '1.h'), '/* helper 1 */\n')
})

test('spaces and glob characters in an owned filename do not remove adjacent personal files', async t => {
  const { data, repos: [{ remote }], service } = await fixture(t, { special: true })
  const plan = await service.rollback(data, a)
  assert.ok(plan.repositories[0].files.includes('my folder/stub [1].h'))
  const result = await service.rollback(data, { ...a, confirm_token: plan.confirm_token })
  assert.equal(result.status, 'pushed', result.error)
  assert.equal(await contents(remote, 'my folder/stub 1.h'), 'personal file\n')
  await assert.rejects(contents(remote, 'my folder/stub [1].h'))
})

test('different tasks producing identical Git content do not silently acquire the same rollback authority', async t => {
  const { data, repos: [{ remote }], service, files } = await fixture(t)
  const c = { run_id: 'run-3', task_id: 'task' }
  const dir = await service.directory(data, c.run_id, c.task_id)
  await mkdir(path.join(dir, 'generation'))
  await writeFile(path.join(dir, 'task.json'), JSON.stringify({ id: c.task_id, run_id: c.run_id,
    status: 'ready', name: 'same bytes', created_at: '2026-01-01', generation_complete: true }))
  await writeFile(path.join(dir, 'generation', 'result.json'), await readFile(files[0]))
  const before = await tip(remote)
  const reused = await service.build(data, { items: [c, b] })
  assert.equal(reused.status, 'pushed', reused.error)
  assert.equal(reused.repositories[0].push_result, 'unchanged')
  await assert.rejects(service.rollback(data, a), /其他任务复用/)
  assert.equal(await tip(remote), before)
  assert.equal(await contents(remote), injected)
})

test('remote head moving between the last check and push is protected by a lease', async t => {
  let race
  const service = new FaultInjectionService({ git: async (cwd, args, signal) => {
    if (args[0] === 'push' && race) await race()
    return injectionGit(cwd, args, signal)
  } })
  const { root, data, repos: [{ remote }] } = await fixture(t, { service })
  const plan = await service.rollback(data, a)
  let personalHead
  race = async () => { personalHead = await userEdit(root, remote, personal(injected)) }
  const result = await service.rollback(data, { ...a, confirm_token: plan.confirm_token })
  assert.equal(result.status, 'failed')
  assert.equal(result.repositories[0].push_result, 'rejected')
  assert.match(result.error, /重新预览/)
  assert.equal(await tip(remote), personalHead)
  assert.equal(await contents(remote), personal(injected))
})

async function pointFixture(t, { dependent = false, missing = false } = {}) {
  const fx = await fixture(t)
  const { service, data, files } = fx
  // The independent task must be applicable by itself on a personal baseline.
  // Its original fixture intentionally anchors the entire outdated source.
  const other = JSON.parse(await readFile(files[1]))
  Object.assign(other.edits[0], { before: 'return 2;', after: 'return -2; /* FI B */' })
  await writeFile(files[1], JSON.stringify(other))
  const points = ['read', 'check'].map(id => ({ id, repo_id: 'core', path: 'io.c' }))
  if (dependent) points[1].depends_on = ['read']
  const edit = (point_ids, before, after) => ({ repo_id: 'core', path: 'io.c', point_ids, before, after })
  const profiles = [{ case_key: 'read', point_ids: ['read'] }, { case_key: 'check', point_ids: ['check'] },
    { case_key: 'pair', point_ids: ['read', 'check'] }, { case_key: 'negative', point_ids: ['check'], safety: { negative_point_ids: ['read'] } }]
  const edits = [
    edit(['read', 'check'], 'int read(void)', 'static int fi(int v) { return -v; }\nint read(void)'),
    edit(['read'], 'return 1;', 'return fi(1);'),
    edit(['check'], 'return 3;', 'return fi(3);'),
  ]
  if (missing) delete edits[0].point_ids
  await writeFile(files[0], JSON.stringify({ points, profiles, edits }))
  const directory = await service.directory(data, a.run_id, a.task_id)
  const taskFile = path.join(directory, 'task.json')
  const record = JSON.parse(await readFile(taskFile))
  await writeFile(taskFile, JSON.stringify({ ...record, result: { points, profiles }, case_keys: profiles.map(p => p.case_key) }))
  const build = () => service.build(data, { items: [a, b], commit_config: { mode: 'default' } })
  const start = await build()
  assert.equal(start.status, 'pushed', start.error)
  const read = () => service.read(data, a.run_id, a.task_id)
  const apply = async (operation, ...point_ids) => {
    const request = operation ? { ...a, operation, point_ids } : a
    const plan = await service.rollback(data, request)
    const result = await service.rollback(data, { ...request, confirm_token: plan.confirm_token })
    assert.equal(result.status, 'pushed', result.error)
    return { plan, result, state: (await read()).point_state }
  }
  return { ...fx, build, start, read, apply }
}

test('同任务同文件共享辅助函数，逐桩撤回、重新出包、整撤与批量恢复保留个人改动和其他任务', async t => {
  const { root, data, repos: [{ source, remote }], service, build, read, apply, start } = await pointFixture(t)
  const initial = personal(await contents(remote))
  await userEdit(root, remote, initial)
  await writeFile(path.join(source, 'io.c'), 'staged')
  await git(source, 'add', 'io.c')
  await writeFile(path.join(source, 'io.c'), 'unstaged')
  await writeFile(path.join(source, 'private'), 'private')
  const refs = await git(source, 'show-ref')
  const first = await apply('withdraw', 'read')
  assert.deepEqual(first.plan.shared_files, ['io.c'])
  assert.deepEqual(first.plan.affected_case_keys, ['read', 'pair', 'negative'])
  assert.deepEqual(first.state.active_point_ids, ['check'])
  assert.deepEqual(first.state.eligible_case_keys, ['check'])
  assert.equal(first.state.requires_rebuild, true)
  assert.equal(first.state.build_id, first.result.id)
  const afterRead = initial.replace('return fi(1);', 'return 1;')
  assert.equal(await contents(remote), afterRead)
  await assert.rejects(service.recordVerification(data, a.run_id, a.task_id, {
    build_id: start.id, verification: { case_key: 'read', result: 'not_run' },
  }), /失效/)
  await service.recordVerification(data, a.run_id, a.task_id, { build_id: first.result.id, build: { package_id: 'fresh' } })
  assert.equal((await read()).point_state.requires_rebuild, false)
  const again = await build()
  assert.equal(again.status, 'pushed', again.error)
  assert.equal(await contents(remote), afterRead)
  assert.deepEqual(again.items.find(row => row.run_id === a.run_id).active_point_ids, ['check'])
  assert.equal((await read()).point_state.requires_rebuild, true)
  const removed = await apply()
  assert.deepEqual(removed.state.active_point_ids, [])
  assert.equal(await contents(remote), personal(retained))
  await assert.rejects(build(), /已全部撤回/)
  // A later build containing only the other task must preserve the ability
  // to restore from an ancestor without overwriting newer upstream changes.
  await userEdit(root, remote, original, 'main')
  const others = await service.build(data, { items: [b], commit_config: { mode: 'default' } })
  assert.equal(others.status, 'pushed', others.error)
  assert.equal(await contents(remote), personal(retained))
  const back = await apply('restore', 'check', 'read')
  assert.equal(await git(remote, 'rev-parse', 'personal^'), others.repositories[0].commit)
  assert.deepEqual(back.state.active_point_ids, ['read', 'check'])
  assert.equal(await contents(remote), initial)
  await apply('withdraw', 'read', 'check')
  assert.equal(await contents(remote), personal(retained))
  await apply('restore', 'check')
  assert.equal(await contents(remote), afterRead)
  assert.equal(await git(source, 'show-ref'), refs)
  assert.equal(await git(source, 'show', ':io.c'), 'staged')
  assert.equal(await readFile(path.join(source, 'io.c'), 'utf8'), 'unstaged')
  assert.equal(await readFile(path.join(source, 'private'), 'utf8'), 'private')
})

test('桩点预览绑定操作和选择，同一行个人改动使恢复失败，不得覆盖远端', async t => {
  const { root, data, repos: [{ remote }], service, apply } = await pointFixture(t)
  const request = { ...a, operation: 'withdraw', point_ids: ['read'] }
  const before = await tip(remote)
  for (const point_ids of [[], ['read', 'read'], ['unknown'], null]) {
    await assert.rejects(service.rollback(data, { ...request, point_ids }), /桩点/)
  }
  const { confirm_token } = await service.rollback(data, request)
  await assert.rejects(service.rollback(data, { ...request, confirm_token, point_ids: ['check'] }), /重新预览/)
  await assert.rejects(service.rollback(data, { ...a, confirm_token }), /重新预览/)
  assert.equal(await tip(remote), before)
  await apply('withdraw', 'read')
  const restore = { ...request, operation: 'restore' }
  const plan = await service.rollback(data, restore)
  const user = (await contents(remote)).replace('return 1;', 'return 81;')
  const tipWithEdit = await userEdit(root, remote, user)
  await assert.rejects(service.rollback(data, { ...restore, confirm_token: plan.confirm_token }), /冲突|个人修改|重新预览/)
  await assert.rejects(service.rollback(data, restore), /冲突|个人修改/)
  assert.equal(await tip(remote), tipWithEdit)
  assert.equal(await contents(remote), user)
})

test('禁止断开依赖，未声明归属不能按桩点操作', async t => {
  for (const option of [{ dependent: true }, { missing: true }]) {
    const { data, service, repos: [{ remote }], apply } = await pointFixture(t, option)
    const before = await tip(remote)
    await assert.rejects(service.rollback(data, { ...a, operation: 'withdraw', point_ids: ['read'] }), /依赖|归属/)
    assert.equal(await tip(remote), before)
    await apply()
    assert.equal(await contents(remote), retained)
  }
})

// A pre-point-ownership task only persisted points and a staged diff in the
// task record. All edits remained in the saved generation, without point_ids.
async function historyFixture(t) {
  const fx = await fixture(t)
  const { data, service, files, root, repos: [{ source, remote, base_commit }] } = fx
  const directory = await service.directory(data, a.run_id, a.task_id)
  const taskFile = path.join(directory, 'task.json')
  const record = JSON.parse(await readFile(taskFile))
  const resultFile = files[0]
  const cache = path.join(directory, 'point-ownership-v1.json')
  const repo = { repo_id: 'core', path: 'io.c' }
  const helper = 'static int fi(int v, const char *key) { (void)key; return -v; }\n'
  const markers = ['FI_READ', 'FI_READ_2']
  const points = markers.map((id, i) => ({ ...repo, id, symbol: i ? 'check' : 'read' }))
  const profiles = points.map(p => ({ case_key: p.id, point_ids: [p.id] }))
  const result = { points, profiles, delivery: { marker_strings: [...markers, 'LIB_COMMON'] } }
  const after = helper + original.replace('return 1;', 'return fi(1, "FI_READ");').replace('return 3;', 'return fi(3, "FI_READ_2");')
  const edits = [
    { ...repo, before: 'int read(void)', after: helper + 'int read(void)' },
    { ...repo, before: 'return 1;', after: 'return fi(1, "FI_READ");' },
    { ...repo, before: 'return 3;', after: 'return fi(3, "FI_READ_2");' },
  ]
  // Use a real isolated generation checkout, never the developer's index.
  const checkout = path.join(directory, 'repositories', 'core')
  await git(root, 'clone', '--shared', '--no-checkout', source, checkout)
  await git(checkout, 'checkout', '--detach', base_commit)
  await writeFile(path.join(checkout, repo.path), after)
  await git(checkout, 'add', '--', repo.path)
  const diff = await git(checkout, 'diff', '--cached', '--no-ext-diff', '--no-textconv')
  const sha = input => createHash('sha256').update(input).digest('hex')
  const generated = JSON.stringify({ ...result, edits })
  await writeFile(resultFile, generated)
  const originalRecord = { ...record, result, result_sha256: sha(generated), case_keys: markers,
    verification: [{ case_key: 'FI_READ', result: 'passed', note: '历史核验' }],
    repositories: [{ repo_id: 'core', base_commit, diff, diff_sha256: sha(diff), files: [repo.path] }] }
  await writeFile(taskFile, JSON.stringify(originalRecord))
  const delivery = await service.build(data, { items: [a], commit_config: { mode: 'default' } })
  assert.equal(delivery.status, 'pushed', delivery.error)
  assert.equal(await contents(remote), after)
  assert.equal(delivery.items[0].point_manifest, undefined)
  const receipt = path.join(await service.buildDirectory(data, delivery.id), 'build.json')
  const snapshot = () => Promise.all([taskFile, resultFile, receipt].map(f => readFile(f).then(sha)))
  return { ...fx, delivery, cache, originalRecord, after, generated, resultFile, taskFile, snapshot }
}

test('历史补丁重放支持通过别名访问的临时目录', async t => {
  const { service, data, root } = await historyFixture(t)
  const target = path.join(root, 'runner temp')
  // Windows may already expose "runner temp" as RUNNER~1 via its 8.3 name.
  const alias = path.join(root, 'fi-temp-junction')
  await mkdir(target)
  await symlink(target, alias, 'junction')
  t.mock.method(os, 'tmpdir', () => alias)
  const { point_state } = await service.read(data, a.run_id, a.task_id)
  assert.equal(point_state.recognition.status, 'verified', point_state.recognition.reason)
  assert.ok(!(await readdir(target)).some(name => name.startsWith('pangea-fi-check-')))
})

test('历史任务首次打开核对原文，重启后只复用匹配的记录，单点撤回和恢复保留共用代码与旧核验', async t => {
  const { service, root, data, cache, snapshot, repos: [{ source, remote }], after } = await historyFixture(t)
  const before = await snapshot()
  const personalTip = await userEdit(root, remote, personal(after))
  await writeFile(path.join(source, 'io.c'), 'developer index')
  await git(source, 'add', 'io.c')
  await writeFile(path.join(source, 'io.c'), 'developer working tree')
  const refs = await git(source, 'show-ref')
  await service.listWorkspace(data, { overview: true })
  await service.listWorkspace(data)
  await assert.rejects(readFile(cache), { code: 'ENOENT' })
  const open = s => s.read(data, a.run_id, a.task_id)
  const saved = await Promise.all([open(service), open(service)])
  const first = saved[0].point_state
  assert.equal(first.recognition.status, 'verified', first.recognition.reason)
  assert.equal(first.recognition.confirmed, 2)
  assert.equal(first.recognition.cached, false)
  assert.ok(first.supported && first.points.every(p => p.shared))
  assert.deepEqual(first.points.map(p => p.marker_strings), [['FI_READ'], ['FI_READ_2']])
  assert.deepEqual(activitySnapshot('injection', saved[0]).point_state, { recognition: { status: 'verified' } })
  assert.equal(injectionChanges(saved[0]).point_state.points[0].marker_strings, undefined)
  const receipt = JSON.parse(await readFile(cache))
  assert.ok(!JSON.stringify(receipt).includes('return fi'))
  assert.deepEqual(receipt.owners[0], ['FI_READ', 'FI_READ_2'])
  assert.deepEqual(await snapshot(), before)
  assert.equal(await tip(remote), personalTip)
  const fresh = new FaultInjectionService({ git: () => assert.fail('cache hit must not start Git'), generate: () => assert.fail('must not regenerate') })
  t.after(() => fresh.dispose())
  assert.equal((await open(fresh)).point_state.recognition.cached, true)
  await writeFile(cache, JSON.stringify({ ...receipt, owners: [['FI_READ']] }))
  assert.equal((await open(service)).point_state.recognition.cached, false)
  assert.deepEqual(JSON.parse(await readFile(cache)), receipt)
  for (const operation of ['withdraw', 'restore']) {
    const input = { ...a, operation, point_ids: ['FI_READ'] }
    const plan = await service.rollback(data, input)
    assert.deepEqual(plan.shared_files, ['io.c'])
    const changed = await service.rollback(data, { ...input, confirm_token: plan.confirm_token })
    assert.equal(changed.status, 'pushed', changed.error)
    const { activity } = await service.readBuild(data, changed.id)
    assert.equal(activity[0].message, operation === 'withdraw' ? '核对撤回范围' : '核对恢复范围')
    assert.equal(activity.at(-1).message, operation === 'withdraw' ? '撤回所选桩点' : '恢复桩点')
    const detail = await open(fresh)
    assert.equal(detail.point_state.recognition.cached, true)
    assert.ok(detail.point_state.requires_rebuild)
    assert.equal(await contents(remote), personal(operation === 'withdraw' ? after.replace('return fi(1, "FI_READ");', 'return 1;') : after))
    if (operation === 'withdraw') {
      const eligible = verificationSource({ ...detail, build_metadata: {}, point_state: { ...detail.point_state, requires_rebuild: false } }, changed.id)
      assert.deepEqual(eligible.marker_strings, ['LIB_COMMON', 'FI_READ_2'])
      assert.deepEqual(eligible.case_keys, ['FI_READ_2'])
    }
    assert.deepEqual(await snapshot(), before)
    assert.equal(await git(source, 'show-ref'), refs)
    assert.equal(await git(source, 'show', ':io.c'), 'developer index')
    assert.equal(await readFile(path.join(source, 'io.c'), 'utf8'), 'developer working tree')
  }
})

test('历史缓存不能授权原始补丁或归属已变化的操作，失败时不改旧记录和个人分支', async t => {
  const { service, data, originalRecord, resultFile, taskFile, cache, snapshot, generated, repos: [{ remote }] } = await historyFixture(t)
  const read = () => service.read(data, a.run_id, a.task_id)
  const head = await tip(remote)
  assert.equal((await read()).point_state.recognition.status, 'verified')
  const cached = await readFile(cache)
  for (const [target, dataToWrite, reason] of [
    [resultFile, generated + ' ', /摘要/],
    [taskFile, JSON.stringify({ ...originalRecord, repositories: [{ ...originalRecord.repositories[0], diff: 'other' }] }), /补丁/],
    [taskFile, JSON.stringify({ ...originalRecord, result: { ...originalRecord.result, points: [...originalRecord.result.points].reverse() } }), /桩点信息/],
  ]) {
    const original = await readFile(target)
    await writeFile(target, dataToWrite)
    const baseline = await snapshot()
    const state = (await read()).point_state
    assert.equal(state.recognition.status, 'blocked')
    assert.match(state.reason, reason)
    await assert.rejects(service.rollback(data, { ...a, operation: 'withdraw', point_ids: ['FI_READ'] }), reason)
    assert.equal(await tip(remote), head)
    assert.deepEqual(await snapshot(), baseline)
    assert.deepEqual(await readFile(cache), cached)
    await writeFile(target, original)
  }
})

test('历史任务首次单点撤回后，排队中的全量构建不能重新推上被撤回的桩点', async t => {
  const { service, data, repos: [{ remote }] } = await historyFixture(t)
  const load = service.loadBuildSelection.bind(service)
  const loaded = Promise.withResolvers(), release = Promise.withResolvers()
  service.loadBuildSelection = async (...args) => {
    const task = await load(...args)
    loaded.resolve()
    await release.promise
    return task
  }
  const waiting = service.build(data, { items: [a], commit_config: { mode: 'default' } })
  await Promise.race([loaded.promise, waiting.then(() => assert.fail('普通出包提前结束'))])
  let head
  try {
    const request = { ...a, operation: 'withdraw', point_ids: ['FI_READ'] }
    const preview = await service.rollback(data, request)
    const result = await service.rollback(data, { ...request, confirm_token: preview.confirm_token })
    assert.equal(result.status, 'pushed', result.error)
    head = await tip(remote)
  } finally { release.resolve() }
  const queued = await waiting
  assert.equal(queued.status, 'failed')
  assert.match(queued.error, /桩点选择已变化/)
  assert.equal(await tip(remote), head)
  assert.doesNotMatch(await contents(remote), /"FI_READ"/)
})
