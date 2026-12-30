import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { codeHubGit, validateCodeHubGit } from '../src/team-codehub-git.js'
import { shellQuote } from '../src/repositories/git-environment.js'
import { installProjectGitProfile } from '../src/repositories/project-git.js'

const exec = promisify(execFile)
const config = { url: 'git@kb-alias:team/kb.git', branch: 'main', directory: '正式/knowledge' }
async function fixture(t) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'kb git-'))
  t.after(() => rm(home, { force: true, recursive: true }))
  const remote = path.join(home, 'team source'), cache = path.join(home, 'cache.git')
  const profile = path.join(home, 'user.gitconfig'), root = path.join(remote, config.directory)
  await mkdir(root, { recursive: true })
  await writeFile(profile, '[core]\n autocrlf = false\n[safe]\n bareRepository = explicit\n[user]\n name = Team author\n email = tester@example.test\n' +
    '[url "' + remote.replaceAll('\\', '/') + '"]\n insteadOf = ' + config.url + '\n')
  const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: profile, GIT_CONFIG_NOSYSTEM: '1' }
  const git = async (...args) => (await exec('git', ['-C', remote, ...args], { env })).stdout.trimEnd()
  const save = (file, text) => writeFile(path.join(root, file), text)
  const commit = async message => {
    await git('add', '-A')
    await git('commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  await git('init', '-qb', 'main')
  await save('guide.md', '指南 1\r\n\n')
  await writeFile(path.join(remote, 'README.md'), 'outside')
  const first = await commit('initial')
  const source = codeHubGit({ ...config, cache, env })
  return { env, git, save, commit, first, cache, root, home, remote, source }
}

test('SSH aliases, HTTPS and nested names accepted without tokens, helpers, injected refs or traversal', () => {
  for (const url of [config.url, 'https://code.example/qa/kb.git', 'https://qa_01@code.example:8443/qa_01/kb.git',
    'ssh://user@code.example:2222/qa/kb', 'kb-alias:qa/repo']) {
    assert.equal(validateCodeHubGit({ ...config, url, branch: 'release/测试' }).url, url)
  }
  for (const user of ['user:pw','user%3Apw','name@other','glpat-example','ghp_example','user:','']) {
    assert.throws(() => validateCodeHubGit({ ...config, url: 'https://' + user + '@code.example/team/repo.git' }), /凭据/)
  }
  for (const url of ['https://test:password@example.org/team/kb.git', 'https://example.org/team?token=secret', 'ext::echo', '--help', 'file:///tmp/repo', '../repo']) {
    assert.throws(() => validateCodeHubGit({ ...config, url }))
  }
  for (const branch of ['HEAD', 'refs/heads/dev', '-f', 'x:y', 'test~', 'test@{1}', 'x.lock', 'x..y', 'x/', 'dev\nnext']) {
    assert.throws(() => validateCodeHubGit({ ...config, branch }))
  }
  for (const directory of ['', '../x', 'a/.Git', '/root', 'a*/kb', 'a\\b', ':(glob)']) {
    assert.throws(() => validateCodeHubGit({ ...config, directory }))
  }
})

test('knowledge and project lookups both accept the original HTTPS login', async t => {
  const { env, git, first, cache, remote } = await fixture(t)
  const url = 'https://qa01@code.example:8443/qa01/kb.git'
  await git('config', '--global', '--add', 'url.' + remote.replaceAll('\\','/') + '.insteadOf', url)
  const source = codeHubGit({ ...config, cache, url, env })
  assert.equal((await source.fetch()).commit, first)
  const { validateGitUrl } = await import('../src/repositories/git-source.js')
  assert.equal(validateGitUrl(url), url)
})

test('bare incremental fetch, bounded UTF-8 reads, first-parent MR history and offline fallback', async t => {
  const { source, cache, home, git, save, commit, first, root, remote } = await fixture(t)
  assert.deepEqual(await source.fetch(), { commit: first, full: true, changed: ['guide.md'], deleted: [] })
  assert.equal(await source.read(first, 'guide.md'), '指南 1\r\n\n')
  await assert.rejects(source.read(first, '../README.md'))
  await assert.rejects(source.read(first, 'absent'), { code: 'ENOENT' })
  assert.deepEqual(await source.fetch(first), { commit: first, full: false, changed: [], deleted: [] })
  await git('checkout', '-qb', 'review')
  await save('guide.md', '未发布')
  const hidden = await commit('review version')
  await save('guide.md', '指南 2\n')
  await save('例子 [2].md', '中文教程\n\n')
  await commit('ready')
  await git('checkout', '-q', 'main')
  await writeFile(path.join(remote, 'README.md'), 'only outside')
  const outside = await commit('no guide changes')
  await git('merge', '--no-ff', 'review', '-m', 'merge knowledge request')
  const merge = await git('rev-parse', 'HEAD')
  await rename(path.join(root, 'guide.md'), path.join(root, 'new.md'))
  const head = await commit('move')
  assert.deepEqual(await source.fetch(first), { commit: head, full: false, changed: ['new.md', '例子 [2].md'], deleted: ['guide.md'] })
  const items = await source.history('', head)
  assert.deepEqual(items.map(row => row.commit), [first, merge, head])
  assert.deepEqual(items[1].changed, ['guide.md', '例子 [2].md'])
  assert.ok(items.every(row => new Date(row.at).toISOString() === row.at))
  assert.deepEqual(await source.history(outside, head), items.slice(1))
  assert.deepEqual(await source.history(first, outside), [])
  await assert.rejects(source.history(hidden, head), { code: 'CODEHUB_REWIND' })
  assert.deepEqual(await source.readMany(head, ['new.md', '例子 [2].md']), new Map([['new.md', '指南 2\n'], ['例子 [2].md', '中文教程\n\n']]))
  assert.ok(!(await readdir(cache)).includes('正式'))
  await git('reset', '--hard', first)
  await assert.rejects(source.fetch(head), { code: 'CODEHUB_REWIND' })
  await git('reset', '--hard', head)
  assert.deepEqual(await source.fetch(head), { commit: head, full: false, changed: [], deleted: [] })
  await rename(remote, path.join(home, 'offline'))
  await assert.rejects(source.fetch(head), { code: 'CODEHUB_GIT_UNAVAILABLE' })
  assert.equal(await source.read(head, 'new.md'), '指南 2\n')
})

test('contribute only to new branch, preserve unrelated content, reconcile retries and conflicts', async t => {
  const { home, env, git, first, cache } = await fixture(t)
  const profileBefore = await readFile(env.GIT_CONFIG_GLOBAL, 'utf8')
  t.after(installProjectGitProfile({ ...env, PANGEA_DESKTOP_TOKEN: 'private' }))
  const source = codeHubGit({ ...config, cache, env: { GIT_CONFIG_GLOBAL: path.join(home, 'wrong') } })
  await source.fetch()
  const request = { base: first, branch: 'guide/one', message: '团队投稿', files: { 'guide.md': null, 'NOF/业务.md': '步骤一\n\n' } }
  await assert.rejects(source.push({ ...request, branch: 'main' }))
  await assert.rejects(source.push({ ...request, files: { '../README.md': 'wrong' } }))
  const { commit } = await source.push(request)
  assert.equal(await git('rev-parse', 'main'), first)
  assert.equal(await git('rev-parse', 'guide/one'), commit)
  assert.equal(await git('show', 'guide/one:README.md'), 'outside')
  assert.equal(await git('show', 'guide/one:' + config.directory + '/NOF/业务.md'), '步骤一')
  assert.equal(await git('log', '-1', '--format=%an', 'guide/one'), 'Team author')
  await assert.rejects(git('show', 'guide/one:' + config.directory + '/guide.md'))
  const fresh = codeHubGit({ ...config, cache: path.join(home, 'new.git') })
  await fresh.fetch()
  assert.deepEqual(await fresh.push(request), { commit })
  await assert.rejects(source.push({ ...request, files: { 'another.md': 'different' } }), { code: 'CODEHUB_CONFLICT' })
  await git('branch', 'existing', first)
  await assert.rejects(source.push({ ...request, branch: 'existing' }), { code: 'CODEHUB_CONFLICT' })
  assert.equal(await git('rev-parse', 'guide/one'), commit)
  assert.equal(await git('rev-parse', 'existing'), first)
  assert.equal(await git('status', '--porcelain'), '')
  assert.equal(await readFile(env.GIT_CONFIG_GLOBAL, 'utf8'), profileBefore)
  assert.equal((await readdir(cache)).some(name => name.startsWith('proposal-') || name === 'index'), false)
})

test('untrusted document mode/encoding rejected, hooks disabled and large requests batched', async t => {
  const { source, cache, git, save, commit, first } = await fixture(t)
  await source.fetch()
  await mkdir(path.join(cache, 'hooks'), { recursive: true })
  await writeFile(path.join(cache, 'hooks', 'pre-push'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  const names = Array.from({ length: 180 }, (_, i) => i + '-a-long-guide-name-that-needs-batching-and-must-not-use-many-git-processes.md')
  await Promise.all(names.map(name => save(name, name + '\n')))
  await save('bad.md', Buffer.from([0xff, 0xff]))
  await commit('batch')
  const blob = await git('rev-parse', 'HEAD:README.md')
  await git('update-index', '--add', '--cacheinfo', '120000,' + blob + ',' + config.directory + '/link')
  await git('commit', '-qm', 'link')
  const { commit: head } = await source.fetch(first)
  await assert.rejects(source.read(head, 'link'), /普通文件/)
  await assert.rejects(source.read(head, 'bad.md'), /UTF-8/)
  const rows = await source.readMany(head, names)
  assert.equal(rows.size, names.length)
  for (const name of names) assert.equal(rows.get(name), name + '\n')
  await Promise.all(['one', 'two'].map(n => source.push({ base: head, branch: 'review/' + n, message: n, files: { [n]: n } })))
  assert.equal(await git('show', 'review/one:' + config.directory + '/one'), 'one')
  await assert.rejects(git('show', 'review/one:' + config.directory + '/two'))
})

test('Git receives the user SSH agent, not Desktop or MR tokens, and stderr stays private', async t => {
  const { home, env, cache } = await fixture(t)
  const script = path.join(home, 'ssh fixture.cjs'), trace = path.join(home, 'trace')
  await writeFile(script, `
    const { SSH_AUTH_SOCK, PANGEA_DESKTOP_TOKEN, PANGEA_CODEHUB_TOKEN } = process.env
    require('node:fs').writeFileSync(${JSON.stringify(trace)}, JSON.stringify({ SSH_AUTH_SOCK, PANGEA_DESKTOP_TOKEN, PANGEA_CODEHUB_TOKEN }))
    console.error('Permission denied, secret-from-helper')
    process.exit(1)
  `)
  const ssh = [process.execPath, script].map(file => shellQuote(file.replaceAll('\\', '/'))).join(' ')
  t.after(installProjectGitProfile({ ...env, GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'ssh',
    SSH_AUTH_SOCK: 'agent-socket', PANGEA_DESKTOP_TOKEN: 'private', PANGEA_CODEHUB_TOKEN: 'private' }))
  const source = codeHubGit({ ...config, url: 'git@isolated:team/kb.git', cache })
  await assert.rejects(source.fetch(), error => {
    assert.doesNotMatch(error.message, /secret-from-helper|private/)
    return error.code === 'CODEHUB_GIT_UNAVAILABLE'
  })
  assert.deepEqual(JSON.parse(await readFile(trace, 'utf8')), { SSH_AUTH_SOCK: 'agent-socket' })
})

test('fetch and push classify transport failures without echoing remote or helper data', async t => {
  const { source, first, cache, env, home } = await fixture(t)
  await source.fetch()
  // Inject Git/HTTP/SSH diagnostics through a local transport, with no real
  // server, credentials, proxy or changes to the user's Git configuration.
  const script = path.join(home, 'transport.cjs')
  const ssh = [process.execPath, script].map(file => shellQuote(file.replaceAll('\\', '/'))).join(' ')
  const offline = codeHubGit({ ...config, url: 'git@isolated:team/kb.git', cache,
    env: { ...env, GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'ssh' } })
  const check = async (diagnostic, expected, push = false, retryable = false) => {
    const stderr = 'fatal: https://private-user:secret-value@private-host/kb.git ' + diagnostic
    await writeFile(script, 'console.error(' + JSON.stringify(stderr) + ');process.exitCode=1')
    const attempt = push ? offline.push({ base: first, branch: 'guide/rejected', message: '投稿', files: { 'new.md': '正文' } }) : offline.fetch()
    await assert.rejects(attempt, error => {
      assert.equal(error.code, 'CODEHUB_GIT_UNAVAILABLE')
      assert.equal(error.retryable, retryable)
      assert.match(error.message, push ? /投稿推送失败/ : /同步失败/)
      assert.match(error.message, expected)
      assert.doesNotMatch(error.stack + JSON.stringify(error), /private-|secret-value|isolated|https:/)
      return true
    })
  }
  for (const [diagnostic, expected, retryable] of [
    ['SSL certificate problem: self-signed certificate in certificate chain', /HTTPS 证书/],
    ['schannel: next InitializeSecurityContext failed: SEC_E_UNTRUSTED_ROOT', /证书/],
    ['OpenSSL SSL_connect: SSL_ERROR_SYSCALL', /TLS 握手/],
    ['could not read Username for remote: terminal prompts disabled', /凭据管理器/],
    ['Authentication failed for remote', /认证失败/],
    ['仓库 private-host 未找到', /不可见/],
    ['private-host 鉴权失败', /认证失败/],
    ['unable to update url base from redirection', /重定向/],
    ['The requested URL returned error: 401', /401.*凭据/],
    ['The requested URL returned error: 404', /404.*不可见/],
    ['The requested URL returned error: 502', /HTTP 502/, true],
    ['CONNECT tunnel failed, response 407', /代理/],
    ['Could not resolve hostname private-host', /DNS/, true],
    ['Failed to connect to private-host: connection refused', /端口/, true],
    ['Failed to connect to private-host: connection timed out', /超时/, true],
    ['Permission denied (publickey)', /SSH 公钥/],
    ['Host key verification failed', /主机指纹/],
    ["couldn't find remote ref refs/heads/main", /远端分支/],
    ['unexpected error', /git ls-remote/],
  ]) await check(diagnostic, expected, false, retryable)
  await check('The requested URL returned error: 403', /403.*仓库权限/, true)
  await check('The requested URL returned error: 502', /HTTP 502/, true)
})

test('MR review pins the remote head, uses its merge base and never hides moves beyond the knowledge directory', async t => {
  const { source, git, first, save, commit, root, remote } = await fixture(t)
  await source.fetch()
  const branch = 'pangea/knowledge/proposal'
  const { commit: sha } = await source.push({ base: first, branch, message: 'new guide',
    files: { '指南 1.md': '内容\n', 'guide.md': null } })
  await writeFile(path.join(remote, 'README.md'), 'target only')
  await save('other.md', 'target only')
  await commit('target advanced')
  const diff = await source.reviewDiff({ branch, sha })
  assert.match(diff, /diff --git a\/正式\/knowledge\/指南 1.md/)
  assert.match(diff, /\+内容/)
  assert.match(diff, /-指南 1/)
  assert.doesNotMatch(diff, /other.md|README|target only/)
  await assert.rejects(source.reviewDiff({ branch: 'other/proposal', sha }), /贡献分支/)
  await git('checkout', '-q', branch)
  await rename(path.join(root, '指南 1.md'), path.join(remote, 'outside.md'))
  const next = await commit('move outside')
  await assert.rejects(source.reviewDiff({ branch, sha }), /已变化/)
  await assert.rejects(source.reviewDiff({ branch, sha: next }), /目录外/)
})

test('MR review refuses binaries and symlinks alongside normal changes', async t => {
  const { source, git, save, commit } = await fixture(t)
  const branch = 'pangea/knowledge/check'
  await git('checkout', '-qb', branch)
  await save('normal.md', 'text')
  await save('other.md', Buffer.from([65, 0, 66]))
  const sha = await commit('binary')
  await assert.rejects(source.reviewDiff({ branch, sha }), /二进制/)
  const blob = await git('rev-parse', 'HEAD:README.md')
  await git('update-index', '--add', '--cacheinfo', '120000,' + blob + ',' + config.directory + '/link')
  await git('commit', '-qm', 'link')
  await assert.rejects(source.reviewDiff({ branch, sha: await git('rev-parse', 'HEAD') }), /非普通文件/)
})
