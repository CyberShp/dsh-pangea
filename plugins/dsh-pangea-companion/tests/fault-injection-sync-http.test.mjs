import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { faultInjectionRouteHandler, repositoryRouteHandler } from '../src/index.js'
import { readRepositorySettings, sourceGit } from '../src/repositories/git-source.js'

async function fixture(t, service = {}, runtime = {}) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'fi-sync-http-'))
  const dataRoot = path.join(cwd, 'data')
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(path.join(cwd, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents', 'pangea', 'dsh.md'), '# fixture')
  await mkdir(dataRoot)
  const server = createServer((req, res) => {
    if (req.url.startsWith('/api/pangea-companion/repositories?')) void repositoryRouteHandler(req, res)
    else void faultInjectionRouteHandler(req, res, service, runtime, {
      resolveRoot: async input => {
        assert.deepEqual(input, { cwd, dataRoot })
        return dataRoot
      },
      readRun: async () => assert.fail('sync operations do not need a Run'),
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) })
  const request = async (route, input = {}, post = false, site = 'same-origin') => {
    const scope = { cwd, data_root: dataRoot }
    const query = new URLSearchParams(post ? scope : { ...scope, ...input })
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/pangea-companion/${route}?${query}`, {
      method: post ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': site },
      body: post ? JSON.stringify({ ...scope, ...input }) : undefined,
    })
    return { code: response.status, ...await response.json() }
  }
  return { cwd, dataRoot, request, repositories: body => request('repositories', body, Boolean(body)) }
}

test('sync settings default without rewriting old projects and preserve unrelated options on partial changes', async t => {
  const { dataRoot, repositories } = await fixture(t)
  const repo = 'legacy'
  const file = path.join(dataRoot, '.pangea', 'repository-settings', repo + '.json')
  await mkdir(path.join(dataRoot, 'repositories', repo), { recursive: true })
  await mkdir(path.dirname(file), { recursive: true })
  const original = { git_path: '/linked', base_ref: '123abc', personal_branch: 'alice', remote: 'upstream', remote_branch: 'alice-build' }
  await writeFile(file, JSON.stringify(original))
  const defaults = { sync_branch: 'master', auto_sync: true }
  assert.deepEqual(await readRepositorySettings(dataRoot, 'no-settings'), defaults)
  assert.deepEqual((await repositories()).repositories[0].settings, { ...original, ...defaults })
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(original))

  const save = patch => repositories({ action: 'configure-repository', repository_name: repo, ...patch })
  const changed = { ...original, sync_branch: 'develop/release-2', auto_sync: false }
  assert.deepEqual((await save({ sync_branch: changed.sync_branch, auto_sync: false })).settings, changed)
  assert.deepEqual((await repositories()).repositories[0].settings, changed)
  assert.deepEqual((await save({ sync_branch: 'feature/storage' })).settings, { ...changed, sync_branch: 'feature/storage' })
  const pipeline_url = 'https://ci.example.test/project'
  assert.equal((await save({ pipeline_url })).settings.auto_sync, false)
  assert.deepEqual((await save({ auto_sync: true })).settings, { ...original, sync_branch: 'feature/storage', auto_sync: true, pipeline_url })
  const saved = await readFile(file, 'utf8')
  for (const sync_branch of ['HEAD', 'refs/heads/master', '@{-1}', 'a..b', 'alice', 'alice-build', '', '-bad', null]) {
    const result = await save({ sync_branch, auto_sync: false })
    assert.equal(result.code, 400, String(sync_branch))
    assert.match(result.error, /同步来源分支/)
  }
  assert.equal((await save({ auto_sync: 'false' })).code, 400)
  assert.equal(await readFile(file, 'utf8'), saved)
})

test('import keeps sync options and live branch refresh uses the configured remote without touching local refs', async t => {
  const { cwd, dataRoot, repositories } = await fixture(t)
  const source = path.join(cwd, 'source'), remote = path.join(cwd, 'remote.git')
  await sourceGit(cwd, ['init', '-b', 'master', source])
  await sourceGit(source, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-m', 'base'])
  await sourceGit(source, ['branch', 'alice'])
  await sourceGit(cwd, ['clone', '--bare', source, remote])
  await sourceGit(source, ['remote', 'add', 'upstream', remote])
  const repository_name = 'target'
  const sync_branch = 'release/storage'
  const imported = await repositories({ source_path: source, repository_name, sync_branch, auto_sync: false })
  assert.equal(imported.code, 200, imported.error)
  const saved = await repositories({ action: 'configure-repository', repository_name, personal_branch: 'alice', remote: 'upstream' })
  assert.equal(saved.code, 200, saved.error)
  assert.equal(saved.settings.sync_branch, sync_branch)
  assert.equal(saved.settings.auto_sync, false)
  await sourceGit(remote, ['branch', sync_branch, 'master'])
  const branches = refresh => repositories({ action: 'repository-branches', repository_name, refresh })
  assert.deepEqual((await branches(false)).remote_branches, [])
  const live = await branches(true)
  assert.equal(live.code, 200, live.error)
  assert.equal(live.live, true)
  assert.ok(live.remote_branches.some(item => item.name === sync_branch))
  assert.deepEqual((await branches(false)).remote_branches, [])
  assert.equal(await sourceGit(path.join(dataRoot, 'repositories', repository_name), ['branch', '--show-current']), 'master')
})

test('branch picker lists synchronization sources from fetch URL and personal targets from push URL', async t => {
  const { cwd, dataRoot, repositories } = await fixture(t)
  const source = path.join(cwd, 'upstream'), fork = path.join(cwd, 'fork.git')
  await sourceGit(cwd, ['init', '-b', 'master', source])
  await sourceGit(source, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-m', 'shared'])
  await sourceGit(cwd, ['clone', '--bare', source, fork])
  await sourceGit(source, ['branch', 'release/source-only'])
  await sourceGit(fork, ['branch', 'users/push-only', 'master'])
  const repository_name = 'linked'
  const local = path.join(dataRoot, 'repositories', repository_name)
  await mkdir(path.dirname(local), { recursive: true })
  await sourceGit(cwd, ['clone', source, local])
  await sourceGit(local, ['remote', 'set-url', '--push', 'origin', fork])
  const list = refresh => repositories({ action: 'repository-branches', repository_name, refresh })
  const names = list => list.map(item => item.name).sort()
  const cached = await list(false)
  assert.deepEqual(names(cached.source_branches), ['master', 'release/source-only'])
  assert.deepEqual(cached.remote_branches, [])
  const fresh = await list(true)
  assert.deepEqual(names(fresh.source_branches), ['master', 'release/source-only'])
  assert.deepEqual(names(fresh.remote_branches), ['master', 'users/push-only'])
  await sourceGit(local, ['remote', 'set-url', 'origin', path.join(cwd, 'offline')])
  const partial = await list(true)
  assert.match(partial.source_error, /读取同步来源分支失败/)
  assert.deepEqual(partial.source_branches, [])
  assert.deepEqual(names(partial.remote_branches), ['master', 'users/push-only'])
})

test('workspace sync routes separate check and prepare, enforce admission and surface service conflicts', async t => {
  const calls = [], runtime = {}
  const service = {
    async syncContext(root) { calls.push([root]); return [{ repo_id: 'target' }] },
    async syncRepository(root, repoId, options) {
      calls.push([root, repoId, options])
      if (repoId === 'busy') throw Object.assign(new Error('仓库正在使用'), { statusCode: 409 })
      return { repo_id: repoId, prepared: options.prepare }
    },
  }
  const { dataRoot, request } = await fixture(t, service, runtime)
  const post = (body, site) => request('fault-injection', body, true, site)
  assert.deepEqual(await request('fault-injection', { view: 'sync-context' }), { code: 200, status: 'ok', repositories: [{ repo_id: 'target' }] })
  for (const prepare of [false, true]) {
    const result = await post({ action: prepare ? 'sync-prepare' : 'sync-check', repo_id: 'target', prepare: !prepare })
    assert.deepEqual(result, { code: 200, status: 'ok', sync: { repo_id: 'target', prepared: prepare } })
  }
  const action = 'sync-prepare'
  assert.deepEqual(await post({ action, repo_id: 'busy' }), { code: 409, status: 'error', error: '仓库正在使用' })
  assert.equal((await post({ action })).code, 400)
  assert.equal((await post({ action, repo_id: 'target' }, 'cross-site')).code, 403)
  runtime.pangeaUpdateAdmission = { assertOpen() { throw Object.assign(new Error('升级中'), { statusCode: 409 }) } }
  assert.equal((await post({ action, repo_id: 'target' })).code, 409)
  assert.deepEqual(calls, [
    [dataRoot], [dataRoot, 'target', { prepare: false }], [dataRoot, 'target', { prepare: true }], [dataRoot, 'busy', { prepare: true }],
  ])
})
