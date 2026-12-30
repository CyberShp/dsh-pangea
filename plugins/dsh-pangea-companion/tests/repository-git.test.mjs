import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, lstat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { sourceGit, inspectSource, saveRepositorySettings, repositoryBranches, createTrackingBranch, checkoutImportedBranch, verifyImportedCheckout, compareSnapshot, readRepositorySettings } from '../src/repositories/git-source.js'
import { importRepository, repositoryStatus } from '../src/repositories/import.js'
import { repositoryRouteHandler } from '../src/index.js'
import { createSourceFirstAcpRun } from '../src/source-first-acp.js'
import { FaultInjectionService, injectionGit } from '../src/fault-injection.js'

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'project-git-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = path.join(root, 'source'), dataRoot = path.join(root, 'data'), remote = path.join(root, 'remote.git')
  await mkdir(source); await mkdir(dataRoot)
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true }); await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), 'fixture')
  await sourceGit(source, ['init', '-b', 'main'])
  await sourceGit(source, ['config', 'user.name', 'Test']); await sourceGit(source, ['config', 'user.email', 'test@example.test'])
  await writeFile(path.join(source, 'target.c'), 'int operation(void) { return 0; }\n')
  await sourceGit(source, ['add', '.']); await sourceGit(source, ['commit', '-m', 'base'])
  const commit = await sourceGit(source, ['rev-parse', 'HEAD'])
  await sourceGit(root, ['clone', '--bare', source, remote]); await sourceGit(source, ['remote', 'add', 'origin', remote])
  const request = async body => {
    const req = Readable.from(body ? [JSON.stringify(body)] : [])
    req.method = body ? 'POST' : 'GET'; req.url = '/api/pangea-companion/repositories?' + new URLSearchParams({ data_root: dataRoot, cwd: root }); req.headers = { 'sec-fetch-site': 'same-origin' }
    let code, result
    await repositoryRouteHandler(req, { writeHead(value) { code = value }, end(value) { result = JSON.parse(value) } })
    return { code, ...result }
  }
  return { root, source, dataRoot, remote, commit, request }
}
test('plain directories import and remain analysable without Git installed', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'plain-source-')); t.after(() => rm(root, { recursive: true, force: true }))
  const source = path.join(root, 'plain'); await mkdir(source); await writeFile(path.join(source, 'x.c'), 'plain')
  const oldPath = process.env.PATH; process.env.PATH = path.join(root, 'no-executables')
  try {
    const result = await importRepository({ dataRoot: path.join(root, 'data'), sourcePath: source, repositoryId: 'plain' })
    assert.equal(result.source.kind, 'folder')
    assert.equal((await repositoryStatus(path.join(root, 'data'))).repositories[0].source.kind, 'folder')
  } finally { process.env.PATH = oldPath }
})
test('Git import preserves branch and dirty files while reporting source identity', async t => {
  const f = await fixture(t)
  await writeFile(path.join(f.source, 'target.c'), 'dirty source')
  const response = await f.request({ source_path: f.source, repository_name: 'target', pipeline_url: 'https://ci.example.test/build' })
  assert.equal(response.code, 200); assert.equal(response.repository.source.kind, 'git'); assert.equal(response.repository.source.dirty, true)
  assert.equal(await sourceGit(f.source, ['branch', '--show-current']), 'main')
  assert.equal(await readFile(path.join(f.source, 'target.c'), 'utf8'), 'dirty source')
  const status = await f.request(); assert.equal(status.repositories[0].settings.pipeline_url, 'https://ci.example.test/build')
  assert.equal(status.repositories[0].source.commit, f.commit)
})
test('Git URL clone selects branch/tag and failed clone does not create a project', async t => {
  const f = await fixture(t)
  await sourceGit(f.source, ['tag', 'analysis-v1']); await sourceGit(f.source, ['push', 'origin', 'analysis-v1'])
  const config = path.join(f.root, 'gitconfig')
  await writeFile(config, `[url "${f.remote.replace(/\\/g, '/')}"]\n  insteadOf = https://fixture.test/repo.git\n`)
  const previous = process.env.GIT_CONFIG_GLOBAL; process.env.GIT_CONFIG_GLOBAL = config
  try {
    const result = await f.request({ git_url: 'https://fixture.test/repo.git', base_ref: 'analysis-v1', repository_name: 'clone' })
    assert.equal(result.code, 200, result.error); assert.equal(result.repository.source.commit, f.commit)
    assert.equal(await sourceGit(f.source, ['branch', '--show-current']), 'main')
    const linked = await f.request({ action: 'configure-repository', repository_name: 'clone', git_url: 'https://fixture.test/repo.git', base_ref: 'analysis-v1' })
    assert.equal(linked.code, 200, linked.error); assert.equal(linked.settings.base_ref, f.commit)
    assert.notEqual(linked.settings.git_path, path.join(f.dataRoot, 'repositories', 'clone'))
    await sourceGit(f.source, ['branch', 'personal']); await sourceGit(f.source, ['push', 'origin', 'personal'])
    const linkedWithPersonal = await f.request({ action: 'configure-repository', repository_name: 'clone', git_url: 'https://fixture.test/repo.git', base_ref: 'main', personal_branch: 'personal' })
    assert.equal(linkedWithPersonal.code, 200, linkedWithPersonal.error)
    assert.equal(await sourceGit(linkedWithPersonal.settings.git_path, ['branch', '--show-current']), 'main')
    assert.equal(await sourceGit(linkedWithPersonal.settings.git_path, ['rev-parse', '--verify', 'refs/heads/personal^{commit}']), f.commit)
    const failure = await f.request({ git_url: 'https://fixture.test/repo.git', base_ref: 'does-not-exist', repository_name: 'failed' })
    assert.equal(failure.code, 400)
    assert.deepEqual((await f.request()).repositories.map(repo => repo.name), ['clone'])
  } finally { if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = previous }
})
test('HTTPS project login works through discovery, clone, branch selection and linked worktree import', async t => {
  const f = await fixture(t)
  const url = 'https://alice@codehub.example/team/repo.git'
  const config = path.join(f.root, 'gitconfig')
  const previous = process.env.GIT_CONFIG_GLOBAL
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL
    else process.env.GIT_CONFIG_GLOBAL = previous
  })
  process.env.GIT_CONFIG_GLOBAL = config
  // Only the test configuration maps the exact login URL to a local repository.
  await writeFile(config, '[url "' + f.remote.replaceAll('\\', '/') + '"]\n  insteadOf = ' + url + '\n')
  const discovery = await f.request({ action:'remote-branches', git_url:url })
  assert.equal(discovery.code, 200, discovery.error)
  assert.deepEqual(discovery.branches, [{ name:'main', commit:f.commit }])
  const imported = await f.request({ git_url:url, base_ref:'main', expected_commit:f.commit, repository_name:'clone' })
  assert.equal(imported.code, 200, imported.error)
  const repo = path.join(f.dataRoot, 'repositories', 'clone')
  assert.equal(await sourceGit(repo, ['config', 'remote.origin.url']), url)
  const refreshed = await repositoryBranches(f.dataRoot, 'clone', { refresh:true })
  assert.deepEqual(refreshed.remote_branches.map(row => row.name), ['main'])
  // Exercise real origin reads without any global rewrite masking the username.
  await writeFile(config, '')
  const catalog = await repositoryBranches(f.dataRoot, 'clone', { refresh:false })
  assert.deepEqual(catalog.remote_branches.map(row => row.name), ['main'])
  assert.equal(catalog.remotes[0].url, 'https://***@codehub.example/team/repo.git')
  const worktree = path.join(f.root, 'linked')
  await sourceGit(repo, ['worktree', 'add', '-b', 'personal', worktree])
  const saved = await f.request({ action:'configure-repository', repository_name:'clone', personal_branch:'personal', sync_branch:'main' })
  assert.equal(saved.code, 200, saved.error)
  assert.equal(saved.settings.personal_branch, 'personal')
  await importRepository({ dataRoot:f.dataRoot, sourcePath:worktree, repositoryId:'linked' })
  const copy = path.join(f.dataRoot, 'repositories', 'linked')
  for (const options of [[], ['--push', '--all']]) {
    assert.equal(await sourceGit(copy, ['remote', 'get-url', ...options, 'origin']), url)
  }
})

test('linked worktree becomes a standalone copy including uncommitted edits', async t => {
  const f = await fixture(t), worktree = path.join(f.root, 'worktree')
  await sourceGit(f.source, ['worktree', 'add', '-b', 'work', worktree])
  await writeFile(path.join(worktree, 'target.c'), 'worktree edits')
  const result = await importRepository({ dataRoot: f.dataRoot, sourcePath: worktree, repositoryId: 'work' })
  const destination = path.join(f.dataRoot, 'repositories', 'work')
  assert.ok((await lstat(path.join(destination, '.git'))).isDirectory())
  assert.equal(result.source.commit, f.commit); assert.equal(result.source.dirty, true)
  assert.equal(await sourceGit(worktree, ['branch', '--show-current']), 'work')
  assert.equal(await readFile(path.join(destination, 'target.c'), 'utf8'), 'worktree edits')
})
function fixtureService(repo_id) {
  return new FaultInjectionService({ generate: async ({ record }) => ({ summary: 'test fixture', delivery: { mode: 'product_package', build_requirement: '标准产品配置即可编入', replace_files: [{ artifact: 'libtarget.a', kind: 'static_lib', source_files: ['target.c'], build_evidence: 'CMakeLists.txt:1', post_replace_action: '替换静态库并重链' }], marker_strings: ['return -1;'], artifact_verify: ['grep -aFq "return -1;" libtarget.a'] }, points: [{ id: 'p', trigger_scope: { current_input: 'fixture operation', excluded_inputs: ['previous calls'] }, repo_id }], profiles: [{ case_key: record.case_keys[0], point_ids: ['p'], safety: { setup: [':'], negative_steps: [':'], negative_point_ids: ['p'], cleanup: [':'], cleanup_verify: [':'] }, steps: ['触发故障'] }], edits: [{ repo_id, path: 'target.c', before: 'return 0;', after: 'return -1;' }] }) })
}
test('plain project → link Git → compare analysis snapshot → relocate on target without acknowledgement → generate and build', async t => {
  const f = await fixture(t), plain = path.join(f.root, 'plain'); await mkdir(plain)
  await sourceGit(f.source, ['branch', 'personal'])
  await sourceGit(f.source, ['push', 'origin', 'personal'])
  await writeFile(path.join(plain, 'target.c'), 'analysis-only change\n')
  assert.equal((await f.request({ source_path: plain, repository_name: 'target' })).code, 200)
  const configured = await f.request({ action: 'configure-repository', repository_name: 'target', git_path: f.source, base_ref: 'main', sync_branch: 'main', personal_branch: 'personal', pipeline_url: 'https://ci.example.test/pipeline' })
  assert.equal(configured.code, 200, configured.error)
  const snapshot = path.join(f.dataRoot, 'runs', 'run', 'inputs', 'source', 'target'); await mkdir(snapshot, { recursive: true })
  await writeFile(path.join(snapshot, 'target.c'), 'analysis-only change\n')
  assert.equal((await compareSnapshot(f.source, f.commit, snapshot)).changed_count, 1)
  const run = { run_id: 'run', repositories: ['target'], details: { test_cases: [{ projection_id: 'case/A', title: '失败恢复' }] } }
  const service = fixtureService('target')
  t.after(() => service.dispose())
  const defaults = await service.defaults(f.dataRoot, run)
  assert.equal(defaults.pipeline_url, 'https://ci.example.test/pipeline'); assert.equal(defaults.repositories[0].comparison.changed_count, 1)
  const preview = await service.previewBaseline(f.dataRoot, run, { repositories: defaults.repositories })
  assert.equal(preview[0].comparison.files[0], 'target.c'); assert.equal(preview[0].base_ref, f.commit)
  const input = { case_keys: ['case/A'], provider_id: 'fixture', agent_model: 'fixture' }
  const next = await service.start({ dataRoot: f.dataRoot, run, input }); await Promise.all([...service.active.values()].map(op => op.done))
  const ready = await service.read(f.dataRoot, 'run', next.id)
  assert.equal(ready.status, 'ready', ready.error)
  assert.equal(ready.source_repositories[0].comparison.changed_count, 1)
  const built = await service.build(f.dataRoot, {
    items: [{ run_id: 'run', task_id: next.id }],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(built.status, 'pushed', built.error)
  assert.equal(await sourceGit(f.remote, ['rev-parse', `refs/heads/${built.repositories[0].remote_branch}`]), built.repositories[0].commit)
  assert.equal(await readFile(path.join(f.dataRoot, 'repositories', 'target', 'target.c'), 'utf8'), 'analysis-only change\n')
  assert.equal(await sourceGit(f.source, ['rev-parse', 'HEAD']), f.commit)
  assert.equal((await readRepositorySettings(f.dataRoot, 'target')).base_ref, f.commit)
  assert.equal((await f.request({ action: 'configure-repository', repository_name: 'target', pipeline_url: 'https://ci.example.test/new' })).code, 200)
  assert.equal((await service.defaults(f.dataRoot, run)).pipeline_url, 'https://ci.example.test/new')
  assert.equal((await service.read(f.dataRoot, 'run', next.id)).pipeline_url, 'https://ci.example.test/pipeline')
})


test('snapshot separates CRLF-only differences without hiding edits, missing files, BOM or binary data', async t => {
  const f = await fixture(t), snapshot = path.join(f.root, 'snapshot-eol')
  await mkdir(snapshot)
  await sourceGit(f.source, ['config', 'core.autocrlf', 'false'])
  const originals = {
    'text.c': Buffer.from('first\nsecond\n'),
    'bom.c': Buffer.from('\ufefffirst\n'),
    'binary.dat': Buffer.from([0, 10, 65]),
    'invalid.dat': Buffer.from([255, 10, 65]),
  }
  for (const [name, bytes] of Object.entries(originals)) await writeFile(path.join(f.source, name), bytes)
  await sourceGit(f.source, ['add', '.'])
  await sourceGit(f.source, ['commit', '-m', 'line ending fixtures'])
  const ref = await sourceGit(f.source, ['rev-parse', 'HEAD'])
  const snapshots = {
    'text.c': Buffer.from('first\r\nsecond\r\n'),
    'bom.c': Buffer.from('\ufefffirst\r\n'),
    'binary.dat': Buffer.from([0, 13, 10, 65]),
    'invalid.dat': Buffer.from([255, 13, 10, 65]),
    'missing.c': Buffer.from('new\r\n'),
  }
  for (const [name, bytes] of Object.entries(snapshots)) await writeFile(path.join(snapshot, name), bytes)
  const result = await compareSnapshot(f.source, ref, snapshot)
  assert.equal(result.eol_only_count, 2)
  assert.equal(result.changed_count, 3)
  assert.deepEqual(result.eol_only_files.sort(), ['bom.c', 'text.c'])
  for (const [name, bytes] of Object.entries(snapshots)) assert.deepEqual(await readFile(path.join(snapshot, name)), bytes)
  await writeFile(path.join(snapshot, 'text.c'), 'first\r\nchanged\r\n')
  const changed = await compareSnapshot(f.source, ref, snapshot)
  assert.equal(changed.changed_count, 4)
  assert.equal(changed.eol_only_count, 1)
  await writeFile(path.join(snapshot, 'bom.c'), 'first\r\n')
  assert.equal((await compareSnapshot(f.source, ref, snapshot)).changed_count, 5)
})

test('Git wrappers enable longpaths per invocation without changing repository configuration', async t => {
  const f = await fixture(t)
  await sourceGit(f.source, ['config', '--local', 'core.longpaths', 'false'])
  // Reproduce the incident: a normal-length repository root with a deep tracked file.
  // A >260-character repository root hits a separate Git chdir/Windows spawn limit.
  const relative = path.join(...Array.from({ length: 5 }, (_, i) => `tracked-${i}-${'x'.repeat(20)}`), 'target.c')
  await mkdir(path.dirname(path.join(f.source, relative)), { recursive: true })
  await writeFile(path.join(f.source, relative), 'int deep(void) { return 0; }\n')
  await sourceGit(f.source, ['add', '.'])
  await sourceGit(f.source, ['commit', '-m', 'deep tracked file'])
  const commit = await sourceGit(f.source, ['rev-parse', 'HEAD'])
  for (const git of [sourceGit, injectionGit]) {
    assert.equal(await git(f.source, ['config', '--get', 'core.longpaths']), 'true')
    assert.equal(await git(f.source, ['config', '--local', '--get', 'core.longpaths']), 'false')
    const target = path.join(f.root, ...Array.from({ length: 3 }, (_, i) => `workspace-${i}-${'x'.repeat(20)}`))
    assert.ok(target.length < 240, `repository root must stay below MAX_PATH: ${target.length}`)
    assert.ok(path.join(target, relative).length > 280, 'tracked file must exceed MAX_PATH')
    await mkdir(path.dirname(target), { recursive: true })
    await git(f.root, ['clone', '--no-checkout', '--', f.source, target])
    await git(target, ['checkout', '--detach', commit])
    assert.equal(await git(target, ['status', '--porcelain']), '')
    assert.equal(await git(target, ['branch', '--show-current']), '')
    assert.ok((await readFile(path.join(target, relative))).length > 0)
    await rm(target, { recursive: true, force: true })
  }
})


test('current source distinguishes an untracked Agent directory from tracked source edits', async t => {
  const f = await fixture(t)
  await mkdir(path.join(f.source, '.cac'))
  await writeFile(path.join(f.source, '.cac', 'session.txt'), 'fixture')
  const untracked = await inspectSource(f.source)
  assert.equal(untracked.dirty, true)
  assert.equal(untracked.tracked_changes, false)
  assert.equal(untracked.untracked_files, true)
  const { sourceLabel } = await import('../src/repository-settings-view.js')
  assert.match(sourceLabel(untracked), /有未跟踪文件/)
  assert.doesNotMatch(sourceLabel(untracked), /有未提交修改/)
  await writeFile(path.join(f.source, 'target.c'), 'changed source')
  assert.match(sourceLabel(await inspectSource(f.source)), /有未提交修改.*有未跟踪文件/)
})

test('remote import creates a tracking branch and settings separate local and push branches', async t => {
  const f = await fixture(t)
  await sourceGit(f.source, ['branch', 'personal'])
  await sourceGit(f.source, ['push', 'origin', 'personal'])
  const config = path.join(f.root, 'gitconfig')
  await writeFile(config, `[url "${f.remote.replace(/\\/g, '/')}"]\n  insteadOf = https://fixture.test/repo.git\n`)
  const previous = process.env.GIT_CONFIG_GLOBAL; process.env.GIT_CONFIG_GLOBAL = config
  try {
    const discovered = await f.request({ action: 'remote-branches', git_url: 'https://fixture.test/repo.git' })
    assert.equal(discovered.default_branch, 'main')
    assert.deepEqual(discovered.branches.map(item => item.name), ['main', 'personal'])
    const result = await f.request({ git_url: 'https://fixture.test/repo.git', base_ref: 'personal', repository_name: 'cloned' })
    assert.equal(result.code, 200, result.error)
    assert.equal(result.repository.source.branch, 'personal')
    const root = path.join(f.dataRoot, 'repositories', 'cloned')
    assert.equal(await sourceGit(root, ['rev-parse', '--abbrev-ref', '@{upstream}']), 'origin/personal')
    await sourceGit(root, ['branch', 'local-personal', 'personal'])
    const settings = await saveRepositorySettings(f.dataRoot, 'cloned', { personal_branch: 'local-personal', remote: 'origin', remote_branch: 'personal' })
    assert.equal(settings.remote_branch, 'personal')
    const catalog = await repositoryBranches(f.dataRoot, 'cloned', { refresh: true })
    assert.ok(catalog.local.some(item => item.name === 'local-personal'))
    assert.equal(catalog.live, true)
    await assert.rejects(saveRepositorySettings(f.dataRoot, 'cloned', { remote: 'personal_hyf' }), /现有远端：origin/)
    await sourceGit(root, ['branch', '-D', 'local-personal'])
    await saveRepositorySettings(f.dataRoot, 'cloned', { pipeline_url: 'https://ci.example.test/new' })
    await assert.rejects(saveRepositorySettings(f.dataRoot, 'cloned', { personal_branch: 'missing', remote_branch: 'personal' }), /创建本地跟踪分支/)
    await createTrackingBranch(f.dataRoot, 'cloned', { personal_branch: 'local-personal', remote_branch: 'personal' })
    assert.equal(await sourceGit(root, ['branch', '--show-current']), 'personal')
    assert.equal(await sourceGit(root, ['rev-parse', 'local-personal']), f.commit)
  } finally { if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = previous }
})
test('empty index is rejected without resetting user content', async t => {
  const f = await fixture(t)
  await sourceGit(f.source, ['read-tree', '--empty'])
  await assert.rejects(verifyImportedCheckout(f.source), /索引或工作区不完整/)
  assert.equal(await sourceGit(f.source, ['ls-files']), '')
  assert.match(await readFile(path.join(f.source, 'target.c'), 'utf8'), /operation/)
})
test('LFS hydrated content is equivalent only when hash and size match the pointer', async t => {
  const f = await fixture(t), snapshot = path.join(f.root, 'lfs-snapshot')
  const { createHash } = await import('node:crypto')
  const bytes = Buffer.from('large file fixture')
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${createHash('sha256').update(bytes).digest('hex')}\nsize ${bytes.length}\n`
  await writeFile(path.join(f.source, 'large.dat'), pointer)
  await sourceGit(f.source, ['add', '.']); await sourceGit(f.source, ['commit', '-m', 'pointer'])
  await mkdir(snapshot); await writeFile(path.join(snapshot, 'large.dat'), bytes)
  const result = await compareSnapshot(f.source, 'HEAD', snapshot)
  assert.equal(result.changed_count, 0); assert.equal(result.lfs_equivalent_count, 1)
  await writeFile(path.join(snapshot, 'large.dat'), 'modified file')
  assert.equal((await compareSnapshot(f.source, 'HEAD', snapshot)).changed_count, 1)
})

test('repair import retains settings and old checkout and refuses unsaved changes', async t => {
  const f = await fixture(t)
  await importRepository({ dataRoot: f.dataRoot, sourcePath: f.source, repositoryId: 'target' })
  const root = path.join(f.dataRoot, 'repositories', 'target')
  await saveRepositorySettings(f.dataRoot, 'target', { personal_branch: 'main', pipeline_url: 'https://ci.example.test/job' })
  const repaired = await f.request({ action: 'reimport-repository', repository_name: 'target' })
  assert.equal(repaired.code, 200, repaired.error)
  assert.equal(await sourceGit(root, ['rev-parse', 'HEAD']), f.commit)
  assert.equal(await sourceGit(repaired.repository.backup_path, ['rev-parse', 'HEAD']), f.commit)
  assert.equal((await readRepositorySettings(f.dataRoot, 'target')).pipeline_url, 'https://ci.example.test/job')
  await writeFile(path.join(root, 'target.c'), 'unsaved')
  const blocked = await f.request({ action: 'reimport-repository', repository_name: 'target' })
  assert.equal(blocked.code, 400); assert.match(blocked.error, /未提交/)
  assert.equal(await readFile(path.join(root, 'target.c'), 'utf8'), 'unsaved')
})
test('interrupted repair restores missing published directory from retained backup', async t => {
  const f = await fixture(t)
  await importRepository({ dataRoot: f.dataRoot, sourcePath: f.source, repositoryId: 'target' })
  const { rename } = await import('node:fs/promises')
  const root = path.join(f.dataRoot, 'repositories', 'target'), backup = path.join(f.dataRoot, '.pangea', 'repository-backups', 'target', 'fixture')
  const recovery = path.join(f.dataRoot, '.pangea', 'repository-recovery')
  await mkdir(path.dirname(backup), { recursive: true }); await mkdir(recovery)
  await rename(root, backup)
  await writeFile(path.join(recovery, 'target.json'), JSON.stringify({ root, backup }))
  const status = await repositoryStatus(f.dataRoot)
  assert.equal(status.repositories[0].source.commit, f.commit)
  assert.equal(await sourceGit(root, ['rev-parse', 'HEAD']), f.commit)
})

test('linked worktree with a Windows-compatible project name reads upstream and publishes only to the fork', async t => {
  const f = await fixture(t), linked = path.join(f.root, 'linked'), fork = path.join(f.root, 'fork.git')
  await sourceGit(f.source, ['worktree', 'add', '-b', 'personal', linked])
  await sourceGit(f.root, ['clone', '--bare', '--', f.source, fork])
  await sourceGit(f.source, ['commit', '--allow-empty', '-m', 'upstream'])
  await sourceGit(f.source, ['push', 'origin', 'main'])
  const upstream = await sourceGit(f.remote, ['rev-parse', 'main'])
  assert.notEqual(upstream, f.commit)
  await sourceGit(linked, ['remote', 'set-url', '--push', 'origin', fork])
  const repo_id = '_存储 驱动+TCP'
  const result = await f.request({ source_path: linked, repository_name: repo_id })
  assert.equal(result.code, 200, result.error)
  await saveRepositorySettings(f.dataRoot, repo_id, { personal_branch: 'personal', sync_branch: 'main' })
  const service = fixtureService(repo_id)
  t.after(() => service.dispose())
  assert.deepEqual((await service.syncContext(f.dataRoot)).map(r => r.repo_id), [repo_id])
  for (const invalid of ['CON', 'aux.txt', '..', '../target', 'a\\b', 'target.']) {
    await assert.rejects(service.syncRepository(f.dataRoot, invalid), /仓库标识无效/)
  }
  const sync = await service.syncRepository(f.dataRoot, repo_id, { prepare: true })
  assert.equal(sync.source_remote, 'remote.git')
  assert.equal(sync.target_remote, 'fork.git')
  assert.equal(sync.source_commit, upstream)
  assert.equal(sync.base_commit, upstream)
  const run = { run_id: 'run', repositories: [repo_id], details: { test_cases: [{ projection_id: 'case/A', title: '失败恢复' }] } }
  const input = { case_keys: ['case/A'], provider_id: 'fixture', agent_model: 'fixture' }
  const next = await service.start({ dataRoot: f.dataRoot, run, input })
  await Promise.all([...service.active.values()].map(op => op.done))
  const ready = await service.read(f.dataRoot, 'run', next.id)
  assert.equal(ready.status, 'ready', ready.error)
  const built = await service.build(f.dataRoot, {
    items: [{ run_id: 'run', task_id: next.id }],
    commit_config: { mode: 'default', explicit_default_mode: true },
  })
  assert.equal(built.status, 'pushed', built.error)
  assert.equal(await sourceGit(fork, ['rev-parse', 'personal']), built.repositories[0].commit)
  assert.equal(await sourceGit(fork, ['rev-parse', 'main']), f.commit)
  assert.equal(await sourceGit(f.remote, ['rev-parse', 'main']), upstream)
  assert.equal(await sourceGit(f.remote, ['branch', '--list', 'personal']), '')
  assert.equal(await sourceGit(linked, ['rev-parse', 'HEAD']), f.commit)
})

test('active and resumed coordinators exclude reimport of their sources only and release on disposal', async t => {
  const f = await fixture(t), runId = 'repo-scope'
  for (const repositoryId of ['A', 'B']) {
    await importRepository({ dataRoot: f.dataRoot, sourcePath: f.source, repositoryId })
  }
  const repair = repository_name => f.request({ action: 'reimport-repository', repository_name })
  for (const sourceInput of [{ repository: 'B' }, { repository: 'C', related_repositories: ['B'] }]) {
    const entered = Promise.withResolvers(), finish = Promise.withResolvers()
    const run = createSourceFirstAcpRun({
      cwd: f.root, dataRoot: f.dataRoot, providerId: 'fixture', runId, sourceInput, signal: new AbortController().signal,
      pangeaAcp: { start() { assert.fail('empty run never starts a worker') } },
      runner: async () => { entered.resolve(); return finish.promise },
    })
    try {
      await Promise.race([entered.promise, run.result.then(() => assert.fail('run ended before dispatch'))])
      const blocked = await repair('B')
      assert.equal(blocked.code, 409)
      assert.match(blocked.error, /B 正在用于分析/)
      const independent = await repair('A')
      assert.equal(independent.code, 200, independent.error)
    } finally {
      finish.resolve({ run_id: runId, lifecycle_status: 'complete', actions: [] })
      try { await run.result } finally { await run.dispose() }
    }
    const free = await repair('B')
    assert.equal(free.code, 200, free.error)
  }
})
