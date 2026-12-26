import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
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
