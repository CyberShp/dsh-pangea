import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { installProjectGitProfile, resolveProjectGit, redactGitMessage } from '../src/repositories/project-git.js'
import { discoverRemoteBranches, repositoryBranches, sourceGit, validateGitUrl } from '../src/repositories/git-source.js'
import { withGitLongPaths } from '../src/repositories/git-environment.js'

const exec = promisify(execFile)
test('per-process Windows configuration preserves user settings, includes and concurrent isolation', async t => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'git-env-test-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const folder = path.join(root, 'profile with spaces'), repo = path.join(root, 'repo')
  await mkdir(folder); await mkdir(repo)
  const original = path.join(folder, 'config')
  const child = path.join(folder, 'included')
  const conditional = path.join(folder, 'conditional')
  const content = '[core]\n longpaths = false\n[include]\n path = included\n[user]\n name = Original User\n'
    + `[includeIf "gitdir:${repo.replaceAll('\\', '/')}/"]\n path = conditional\n`
  await writeFile(original, content)
  await writeFile(child, '[http]\n proxy = http://proxy.example.test:8080\n[credential]\n helper = fixture-first\n helper = fixture-second\n')
  await writeFile(conditional, '[fixture]\n conditional = retained\n')
  const env = { ...process.env, GIT_CONFIG_GLOBAL: original, GIT_CONFIG_NOSYSTEM: '1' }
  const beforeEnv = { ...env }, processGlobal = process.env.GIT_CONFIG_GLOBAL
  const git = async (args, environment = env) => (await exec('git', ['-C', repo, ...args], { env: environment, windowsHide: true })).stdout.trimEnd()
  await git(['init'])
  await git(['config', '--local', 'core.longpaths', 'false'])
  const paths = await Promise.all(Array.from({ length: 3 }, () => withGitLongPaths(async isolated => {
    assert.notEqual(isolated.GIT_CONFIG_GLOBAL, original)
    assert.equal(await git(['config', '--global', '--includes', '--get', 'core.longpaths'], isolated), 'true')
    assert.equal(await git(['config', '--get', 'http.proxy'], isolated), 'http://proxy.example.test:8080')
    assert.equal(await git(['config', '--get-all', 'credential.helper'], isolated), 'fixture-first\nfixture-second')
    assert.equal(await git(['config', '--get', 'user.name'], isolated), 'Original User')
    assert.equal(await git(['config', '--get', 'fixture.conditional'], isolated), 'retained')
    assert.equal(await git(['config', '--local', '--get', 'core.longpaths'], isolated), 'false')
    return isolated.GIT_CONFIG_GLOBAL
  }, { env, platform: 'win32', tempRoot: root })))
  assert.equal(new Set(paths).size, 3)
  for (const file of paths) await assert.rejects(readFile(file), { code: 'ENOENT' })
  assert.equal(await readFile(original, 'utf8'), content)
  assert.equal(await git(['config', '--global', '--get', 'core.longpaths']), 'false')
  assert.deepEqual(env, beforeEnv)
  assert.equal(process.env.GIT_CONFIG_GLOBAL, processGlobal)
})

test('Windows configuration is cleaned after failure and cancellation, without changing parent environment', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-env-cleanup-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = path.join(root, 'original')
  await writeFile(config, '[core]\n longpaths = false\n')
  const options = { env: { ...process.env, GIT_CONFIG_GLOBAL: config }, platform: 'win32', tempRoot: root }
  await assert.rejects(withGitLongPaths(async () => { throw new Error('fixture failure') }, options), /fixture failure/)
  const controller = new AbortController()
  await assert.rejects(withGitLongPaths(async () => {
    controller.abort(new Error('fixture cancellation'))
    controller.signal.throwIfAborted()
  }, { ...options, signal: controller.signal }), /fixture cancellation/)
  await assert.rejects(withGitLongPaths(() => assert.fail('aborted callback must not run'), { ...options, signal: controller.signal }), /fixture cancellation/)
  assert.deepEqual(await readdir(root), ['original'])
  assert.equal(await readFile(config, 'utf8'), '[core]\n longpaths = false\n')
})

test('non-Windows Git keeps its existing configuration and allocates no files', async () => {
  const env = { GIT_CONFIG_GLOBAL: 'original' }
  await withGitLongPaths(async inherited => {
    assert.deepEqual(inherited, env)
    inherited.GIT_CONFIG_GLOBAL = 'callback-only'
  }, { env, platform: 'linux', tempRoot: '/missing/not-used' })
  assert.equal(env.GIT_CONFIG_GLOBAL, 'original')
})


test('explicit fixture configuration survives disposable Windows overlays', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-env-fixture-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = path.join(root, 'fixture config')
  const remote = path.join(root, 'remote.git').replaceAll('\\', '/')
  await writeFile(config, '')
  const options = { env: { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' }, platform: 'win32', tempRoot: root }
  const git = async (args, env) => (await exec('git', args, { env, cwd: root, windowsHide: true })).stdout.trimEnd()
  // Each write and read gets a different overlay, even on a Linux test host.
  for (const [key, value] of [[`url.${remote}.insteadOf`, 'https://import-fixture.test/repo.git'],
    ['filter.import-fixture.smudge', 'fixture-command smudge'], ['filter.import-fixture.required', 'true']]) {
    await withGitLongPaths(env => git(['config', '--file', config, key, value], env), options)
  }
  await withGitLongPaths(async env => {
    assert.equal(await git(['ls-remote', '--get-url', 'https://import-fixture.test/repo.git'], env), remote)
    assert.equal(await git(['config', '--get', 'filter.import-fixture.smudge'], env), 'fixture-command smudge')
    assert.equal(await git(['config', '--get', 'filter.import-fixture.required'], env), 'true')
  }, options)
  assert.deepEqual(await readdir(root), ['fixture config'])
})


test('Windows project Git selects the absolute user executable and inherits only Git-related user settings', async () => {
  const user = {
    HOME: 'D:/用户 目录', USERPROFILE: 'C:/Users/dev', APPDATA: 'C:/Users/dev/Roaming',
    PATH: '.;relative;\\root-relative;"D:\\Git Tools\\cmd";C:\\Windows\\System32',
    SSH_AUTH_SOCK: 'user-agent', GIT_SSH_COMMAND: 'ssh -F custom', GIT_CONFIG_GLOBAL: 'D:/config',
    SSH_ASKPASS: 'D:/toolbox/ask.exe', PANGEA_GIT_ASKPASS: 'D:/PANGEA.exe',
    HTTPS_PROXY: 'https://proxy.test', GIT_SSL_CAINFO: 'D:/ca.pem', GIT_ASKPASS: 'D:/git-ask.exe',
    GIT_DIR: 'unexpected', GIT_CONFIG_PARAMETERS: 'unexpected', GIT_CONFIG_COUNT: '1', NODE_OPTIONS: 'unexpected',
    GITHUB_TOKEN: 'unexpected', PANGEA_BOOT_TOKEN: 'unexpected',
  }
  const host = {
    PATH: 'D:\\runtime\\git\\cmd', HOME: 'D:/isolation', USERPROFILE: 'D:/isolation',
    GIT_SSH_COMMAND: 'ssh -oBatchMode=yes -oIdentityAgent=none', GIT_CONFIG_GLOBAL: '', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_PARAMETERS: "'credential.helper='", GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never',
    TMP: 'D:/isolation/tmp', SystemRoot: 'C:/Windows',
  }
  const before = structuredClone({ user, host })
  const probes = []
  const { executable, env } = await resolveProjectGit(user, host, 'win32', file => { probes.push(file); return true })
  assert.deepEqual(probes, ['D:\\Git Tools\\cmd\\git.exe'])
  assert.equal(executable, probes[0])
  assert.equal(env.PATH, 'D:\\Git Tools\\cmd;C:\\Windows\\System32;D:\\runtime\\git\\cmd')
  for (const name of ['HOME','USERPROFILE','APPDATA','GIT_CONFIG_GLOBAL','SSH_AUTH_SOCK','GIT_SSH_COMMAND','SSH_ASKPASS','GIT_ASKPASS','HTTPS_PROXY','GIT_SSL_CAINFO']) {
    assert.equal(env[name], user[name], name)
  }
  for (const name of ['GIT_DIR','GIT_CONFIG_COUNT','GIT_CONFIG_PARAMETERS','GIT_CONFIG_NOSYSTEM','GCM_INTERACTIVE','NODE_OPTIONS','GITHUB_TOKEN','PANGEA_BOOT_TOKEN','PANGEA_PROJECT_ASKPASS']) {
    assert.equal(Object.hasOwn(env, name), false, name)
  }
  assert.equal(env.TMP, host.TMP)
  assert.deepEqual({ user, host }, before)
})

test('MinGit fallback retains real user HOME and native host verification without an agent override', async () => {
  const base = { PATH: 'D:/MinGit/cmd', SSH_ASKPASS_REQUIRE: 'never', GIT_CONFIG_GLOBAL: '', GIT_ASKPASS: 'false' }
  const profile = { HOME: 'relative', USERPROFILE: 'D:/用户', PATH: 'C:/Other', PANGEA_GIT_ASKPASS: 'D:/app/PANGEA.exe' }
  const { executable, env } = await resolveProjectGit(profile, base, 'win32', file => file.includes('MinGit'))
  assert.equal(executable, 'D:\\MinGit\\cmd\\git.exe')
  assert.equal(env.HOME, profile.USERPROFILE)
  for (const key of ['GIT_CONFIG_GLOBAL','GIT_ASKPASS','GIT_SSH_COMMAND']) assert.equal(env[key], undefined)
  assert.equal(env.SSH_ASKPASS, profile.PANGEA_GIT_ASKPASS)
  assert.equal(env.SSH_ASKPASS_REQUIRE, 'force')
  assert.equal(env.PANGEA_PROJECT_ASKPASS, '1')
  const custom = await resolveProjectGit({ ...profile, SSH_ASKPASS_REQUIRE:'never', GIT_CONFIG_GLOBAL:'' }, base, 'win32', () => true)
  assert.equal(custom.env.SSH_ASKPASS_REQUIRE, 'never')
  assert.equal(custom.env.GIT_CONFIG_GLOBAL, '')
})

test('credential-bearing user rewrites never reach a saved remote or a diagnostic', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-rewrite-'))
  t.after(() => rm(root, { recursive:true, force:true }))
  const url = 'https://git.example.test/group/project'
  const config = path.join(root, 'gitconfig')
  const secret = 'https://private-token@git.example.test/'
  await writeFile(config, `[url "${secret}"]\n  insteadOf = https://git.example.test/\n`)
  t.after(installProjectGitProfile({ HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:config }))
  await sourceGit(root, ['init'])
  await sourceGit(root, ['remote', 'add', 'origin', url])
  for (const opts of [[], ['--push', '--all']]) {
    assert.equal(await sourceGit(root, ['remote', 'get-url', ...opts, 'origin']), url)
  }
  assert.doesNotMatch(redactGitMessage('fatal: ' + secret + 'group/project'), /private-token/)
  assert.doesNotMatch(await readFile(path.join(root,'.git','config'),'utf8'), /private-token/)
})

test('SSH aliases, alternate users and explicit ports resolve with the user Git configuration', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-alias-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = path.join(root, 'gitconfig')
  const aliases = ['qa@lab:team/repo.git', 'lab:team/repo.git', 'git@lab:team/repo.git',
    'ssh://qa@lab:2222/team/repo.git', 'qa@[::1]:team/repo.git']
  const repo = path.join(root, 'source')
  await mkdir(repo)
  await writeFile(config, '[url "' + repo.replaceAll('\\', '/') + '"]\n' +
    aliases.map(url => '  insteadOf = ' + url + '\n').join(''))
  t.after(installProjectGitProfile({ HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config }))
  await sourceGit(repo, ['init', '-b', 'main'])
  await sourceGit(repo, ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-m', 'base'])
  for (const url of aliases) {
    const result = await discoverRemoteBranches(root, url)
    assert.equal(result.default_branch, 'main', url)
    assert.deepEqual(result.branches.map(b => b.name), ['main'])
  }
  for (const address of ['D:\\repo', 'C:/repo.git', 'd:repo', '../local', './a:b', 'dir/sub:repo', 'lab:',
    'file:///local', 'ext::transport', '-invalid:repo', 'bad user@lab:repo', 'git@lab:', 'ssh://', 'ssh:///local',
    'ssh://qa@lab:bad/repo', 'https://', 'qa@[bad]:repo']) {
    assert.throws(() => validateGitUrl(address), /请输入/, address)
  }
  for (const address of ['https://name@lab/repo', 'https://测试.01@lab:8443/repo']) {
    assert.equal(validateGitUrl(address), address)
    assert.doesNotMatch(redactGitMessage(address), /name@|测试/)
  }
  for (const address of ['http://name@lab/repo', 'http://qa:secret@lab/repo', 'ssh://qa:secret@lab/repo',
    ...['user:pw', 'user%3Apw', 'name@other', 'glpat-example', 'ghp_example', 'user:', '', 'a'.repeat(32)]
      .map(login => 'https://' + login + '@lab/repo'), 'https://qa@lab/repo?token=secret']) {
    assert.throws(() => validateGitUrl(address), /凭据/)
  }
  for (const address of ['http://name@lab/repo', 'https://qa:secret@lab/repo', 'ssh://qa:secret@lab/repo']) {
    assert.doesNotMatch(redactGitMessage(address), /name@|secret/)
  }
})

test('one broken remote does not hide other remotes, local branches or the active refresh', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'git-remotes-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  t.after(installProjectGitProfile({ HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' }))
  const repo = path.join(root, 'repositories', 'copy')
  await sourceGit(root, ['init', '-b', 'main'])
  await sourceGit(root, ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-m', 'base'])
  await sourceGit(root, ['clone', '--', root, repo])
  await sourceGit(repo, ['remote', 'add', 'legacy', 'https://test-user:secret-canary@invalid.example.test/project'])
  // An invalid fetch address can also have a perfectly usable push address.
  await sourceGit(repo, ['remote', 'add', 'split', 'https://ghp_secret-canary@invalid.example.test/project'])
  await sourceGit(repo, ['remote', 'set-url', '--push', 'split', root])
  for (const refresh of [false, true]) {
    const selected = await repositoryBranches(root, 'copy', { refresh })
    assert.equal(selected.live, refresh)
    assert.deepEqual(selected.remote_branches.map(b => b.name), ['main'])
    assert.deepEqual(selected.source_branches.map(b => b.name), ['main'])
    assert.match(selected.remotes.find(r => r.name === 'legacy').error, /密码、令牌/)
    assert.doesNotMatch(JSON.stringify(selected), /test-user|secret-canary|invalid\.example/)
    for (const remote of ['legacy', 'split']) {
      const blocked = await repositoryBranches(root, 'copy', { remote, refresh })
      assert.equal(blocked.live, false)
      assert.match(blocked.remote_error, /密码、令牌/)
      assert.equal(blocked.remotes.find(r => r.name === remote).url, undefined)
      assert.equal(blocked.remotes.find(r => r.name === 'origin').error, undefined)
      assert.deepEqual(blocked.remote_branches, [])
      assert.deepEqual(blocked.local.map(b => b.name), ['main'])
      assert.doesNotMatch(JSON.stringify(blocked), /test-user|secret-canary|invalid\.example/)
    }
  }
})
