import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FaultInjectionService, injectionGit } from '../src/fault-injection.js'
import { rebaseInjection } from '../src/fault-injection-rebase.js'

async function fixture(t, { conflict = false, intermediate = false } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-rebase-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))
  const repo_id = 'app', source = path.join(root, 'repositories', repo_id), remote = path.join(root, 'remote.git')
  const git = (...args) => injectionGit(source, args)
  const remoteGit = (...args) => injectionGit(remote, args)
  const write = (file, data) => writeFile(path.join(source, file), data)
  const commit = async (file, data, message) => {
    await write(file, data)
    await git('add', file)
    await git('commit', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  await mkdir(source, { recursive: true })
  await git('init', '-b', 'main')
  await git('config', 'user.name', 'Fixture')
  await git('config', 'user.email', 'fixture@example.test')
  await git('config', 'commit.gpgsign', 'false')
  await commit('main.c', 'base\n', 'base')
  await git('checkout', '-b', 'qa/personal')
  const published = await commit('main.c', 'personal\n', 'personal published')
  if (intermediate) await commit('main.c', 'base\n', 'manual revert')
  await git('checkout', 'main')
  const upstream = await commit(conflict || intermediate ? 'main.c' : 'upstream.c', 'upstream\n', 'upstream')
  await git('clone', '--bare', '--', source, remote)
  await git('remote', 'add', 'origin', remote)
  const settings = path.join(root, '.pangea', 'repository-settings')
  await mkdir(settings, { recursive: true })
  await writeFile(path.join(settings, repo_id + '.json'), JSON.stringify({ personal_branch: 'qa/personal', sync_branch: 'main' }))
  const service = new FaultInjectionService()
  const request = confirm_token => rebaseInjection(service, root, { repo_id, confirm_token })
  const assertScratchRemoved = async () => {
    const dir = path.join(root, '.pangea', 'fi-sync')
    for (const key of await readdir(dir)) {
      assert.deepEqual((await readdir(path.join(dir, key))).filter(name => name.startsWith('rebase-')), [])
    }
  }
  return { root, source, git, write, remoteGit, commit, published, upstream, service, request, assertScratchRemoved }
}

test('PANGEA replays published and local commits into an isolated, reusable branch without touching the analysis tree', async t => {
  const { root, source, git, write, remoteGit, commit, published, upstream, request, service, assertScratchRemoved } = await fixture(t)
  await git('checkout', 'qa/personal')
  const local = await commit('local.c', 'local only\n', 'local work')
  await write('main.c', 'staged\n')
  await git('add', 'main.c')
  await write('main.c', 'unstaged\n')
  await write('note.txt', 'do not remove')
  const state = async () => [await git('show-ref'), await remoteGit('show-ref'), await git('symbolic-ref', 'HEAD'),
    await git('status', '--porcelain'), await git('diff'), await git('diff', '--cached'), await readFile(path.join(source, 'note.txt'), 'utf8')]
  const before = await state()
  const preview = await request()
  assert.equal(preview.status, 'preview')
  assert.equal(preview.commits, 2)
  assert.equal(preview.published, 1)
  assert.equal(preview.head, local)
  assert.equal(preview.remote_head, published)
  assert.equal(preview.source_head, upstream)
  assert.match(preview.confirm_token, /^[a-f0-9]{64}$/)
  assert.deepEqual(await state(), before)
  let replays = 0
  service.git = (cwd, args, signal) => {
    if (args.includes('rebase')) replays++
    return injectionGit(cwd, args, signal)
  }
  const [result, repeated] = await Promise.all([request(preview.confirm_token), request(preview.confirm_token)])
  assert.equal(result.status, 'completed')
  assert.deepEqual(repeated, result)
  assert.notEqual(result.result_commit, local)
  assert.match(result.result_ref, /^refs\/heads\/pangea\/rebase\//)
  assert.deepEqual(await request(preview.confirm_token), result)
  assert.deepEqual(await request(), result)
  assert.equal(replays, 1)
  assert.deepEqual(await state(), before)
  await assertScratchRemoved()

  const consumer = path.join(root, 'consumer')
  const inspect = (...args) => injectionGit(consumer, args)
  await git('init', consumer)
  await inspect('fetch', '--no-tags', '--', result.result_repo, result.result_ref)
  assert.equal(await inspect('rev-parse', 'FETCH_HEAD'), result.result_commit)
  assert.equal(await inspect('rev-parse', 'FETCH_HEAD~2'), upstream)
  assert.equal(await inspect('log', '-2', '--format=%an %s', 'FETCH_HEAD'), 'Fixture local work\nFixture personal published')
  for (const [file, text] of [['upstream.c', 'upstream'], ['main.c', 'personal'], ['local.c', 'local only']]) {
    assert.equal(await inspect('show', 'FETCH_HEAD:' + file), text)
  }
})

test('preflight blocks replaying an earlier injection underneath a later personal edit', async t => {
  const { root, published, git, commit, request } = await fixture(t)
  await git('checkout', 'qa/personal')
  await commit('local.c', 'keep this', 'personal after injection')
  const dir = path.join(root, '.pangea', 'fault-injection-builds', 'b01')
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'build.json'), JSON.stringify({ repositories: [{ repo_id: 'app', commit: published }] }))
  const result = await request()
  assert.equal(result.status, 'blocked')
  assert.match(result.message, /打桩交付记录/)
  assert.equal(result.confirm_token, undefined)
})

test('preflight reports conflicting files, while a conflicting intermediate commit only stops the disposable checkout', async t => {
  const first = await fixture(t, { conflict: true })
  const blocked = await first.request()
  assert.equal(blocked.status, 'blocked')
  assert.deepEqual(blocked.conflicts, ['main.c'])
  assert.equal(blocked.confirm_token, undefined)
  const second = await fixture(t, { intermediate: true })
  const preview = await second.request()
  assert.equal(preview.status, 'preview')
  const before = [await second.git('show-ref'), await second.remoteGit('show-ref')]
  await assert.rejects(second.request(preview.confirm_token), { statusCode: 409, message: /冲突.*main\.c/ })
  assert.deepEqual([await second.git('show-ref'), await second.remoteGit('show-ref')], before)
  await second.assertScratchRemoved()
  assert.equal((await second.request()).status, 'preview')
})

test('a new upstream or personal commit invalidates confirmation, including changes during rebase', async t => {
  const { request, git, remoteGit, commit, service, assertScratchRemoved } = await fixture(t)
  const preview = await request()
  await assert.rejects(request(''), { statusCode: 409 })
  await commit('upstream.c', 'new upstream', 'new upstream')
  await git('push', 'origin', 'main')
  await assert.rejects(request(preview.confirm_token), { statusCode: 409, message: /重新预检/ })
  const next = await request()
  await git('checkout', 'qa/personal')
  await commit('local.c', 'new local', 'new local')
  await assert.rejects(request(next.confirm_token), { statusCode: 409, message: /重新预检/ })
  const fresh = await request()
  const oldRemote = await remoteGit('rev-parse', 'qa/personal')
  service.git = async (cwd, args, signal) => {
    const output = await injectionGit(cwd, args, signal)
    if (args.includes('rebase')) await git('push', 'origin', 'qa/personal')
    return output
  }
  await assert.rejects(request(fresh.confirm_token), { statusCode: 409, message: /重新预检/ })
  assert.notEqual(await remoteGit('rev-parse', 'qa/personal'), oldRemote)
  assert.equal((await request()).status, 'preview')
  await assertScratchRemoved()
})

test('a diverged personal branch blocks rebase instead of selecting only one side', async t => {
  const { git, remoteGit, commit, request } = await fixture(t)
  await git('checkout', 'qa/personal')
  await commit('local.c', 'local only', 'local only')
  await remoteGit('update-ref', 'refs/heads/qa/personal', 'refs/heads/main')
  const result = await request()
  assert.equal(result.status, 'blocked')
  assert.match(result.message, /均有独立提交/)
  assert.equal(result.confirm_token, undefined)
})

test('checkout and rebase disable Git hooks and pass the no-smudge setting to Git filters', async t => {
  const { root, git, commit, request } = await fixture(t)
  await git('checkout', 'qa/personal')
  await commit('.gitattributes', 'main.c filter=probe\n', 'filter probe')
  const config = path.join(root, 'global.gitconfig')
  const hooks = path.join(root, 'hooks')
  const marker = path.join(root, 'smudge')
  await mkdir(hooks)
  for (const hook of ['pre-rebase', 'post-checkout']) {
    await writeFile(path.join(hooks, hook), '#!/bin/sh\nexit 87\n', { mode: 0o755 })
  }
  const previous = process.env.GIT_CONFIG_GLOBAL
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL
    else process.env.GIT_CONFIG_GLOBAL = previous
  })
  process.env.GIT_CONFIG_GLOBAL = config
  const set = (key, value) => git('config', '--file', config, key, value)
  await set('core.hooksPath', hooks)
  await set('filter.probe.smudge', 'echo "$GIT_LFS_SKIP_SMUDGE" > "' + marker.replaceAll('\\', '/') + '" && cat')
  await set('filter.probe.clean', 'cat')
  await set('filter.probe.required', 'true')
  const preview = await request()
  const result = await request(preview.confirm_token)
  assert.equal(result.status, 'completed')
  assert.equal((await readFile(marker, 'utf8')).trim(), '1')
})

test('a published remote-only commit is replayed even with an older local branch', async t => {
  const { git, remoteGit, request, published } = await fixture(t)
  const older = await git('rev-parse', 'qa/personal~1')
  await git('update-ref', 'refs/heads/qa/personal', older, published)
  const plan = await request()
  assert.equal(plan.head, published)
  assert.equal(plan.published, 1)
  const result = await request(plan.confirm_token)
  assert.equal(result.status, 'completed')
  assert.equal(await injectionGit(result.result_repo, ['show', result.result_ref + ':main.c']), 'personal')
  assert.equal(await git('rev-parse', 'qa/personal'), older)
  assert.equal(await remoteGit('rev-parse', 'qa/personal'), published)
})

test('no action is offered for current histories or for a merge that would be flattened', async t => {
  const { git, commit, request } = await fixture(t)
  await git('checkout', 'qa/personal')
  await git('merge', '--no-ff', '-m', 'merge current source', 'main')
  const current = await request()
  assert.equal(current.status, 'current')
  assert.equal(current.confirm_token, undefined)
  await git('checkout', 'main')
  await commit('latest.c', 'latest', 'advance source')
  await git('push', 'origin', 'main')
  const blocked = await request()
  assert.equal(blocked.status, 'blocked')
  assert.match(blocked.message, /合并提交/)
  assert.equal(blocked.confirm_token, undefined)
})
