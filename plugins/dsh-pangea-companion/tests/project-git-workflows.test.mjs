import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { installProjectGitProfile } from '../src/repositories/project-git.js'
import { importRepository } from '../src/repositories/import.js'
import { discoverRemoteBranches, saveRepositorySettings } from '../src/repositories/git-source.js'
import { FaultInjectionService } from '../src/fault-injection.js'

const exec = promisify(execFile)
const git = async (cwd, ...args) => (await exec('git', args, { cwd })).stdout.trim()
const gitUrl = 'git@127.0.0.1:alias.git'

test('only host project Git uses the user SSH agent and global config for import, sync and injection push', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'project-git-'))
  const home = path.join(root, '用户 home'), isolated = path.join(root, 'workbench')
  const dataRoot = path.join(isolated, 'data'), remote = path.join(home, 'origin.git')
  const sandbox = {
    HOME: isolated, USERPROFILE: isolated, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '',
    GIT_SSH_COMMAND: 'echo git-isolated >&2; exit 97', SSH_AUTH_SOCK: 'isolated', SSH_ASKPASS_REQUIRE: 'never',
  }
  const saved = Object.entries(sandbox).map(([key]) => [key, process.env[key]])
  t.after(async () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  })
  Object.assign(process.env, sandbox)
  await mkdir(home)
  await mkdir(isolated)
  const seed = path.join(root, 'seed')
  await git(root, 'init', '-b', 'master', seed)
  await writeFile(path.join(seed, 'target.c'), 'int test(void) { return 0; }\n')
  await git(seed, 'add', 'target.c')
  const commit = message => git(seed, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.test', 'commit', '--allow-empty', '-m', message)
  await commit('base')
  await git(seed, 'branch', 'personal')
  await commit('upstream')
  await git(root, 'clone', '--bare', seed, remote)
  const upstream = await git(remote, 'rev-parse', 'master')

  // The fixture supplies only the SSH transport. Git performs all real pack transfers locally.
  const config = `[url "git@127.0.0.1:resolved.git"]\n  insteadOf = ${gitUrl}\n`
  await writeFile(path.join(home, '.gitconfig'), config)
  await writeFile(path.join(home, 'transport.sh'), `
    test "$SSH_AUTH_SOCK" = "fixture-agent" || exit 91
    case "$*" in
      *"git-upload-pack 'resolved.git'") exec git upload-pack "$HOME/origin.git" ;;
      *"git-receive-pack 'resolved.git'") exec git receive-pack "$HOME/origin.git" ;;
      *) exit 92 ;;
    esac
  `)
  const checkIsolation = async () => {
    assert.equal(await git(isolated, 'ls-remote', '--get-url', gitUrl), gitUrl)
    await assert.rejects(git(isolated, 'ls-remote', gitUrl), /git-isolated/)
    for (const [key, value] of Object.entries(sandbox)) assert.equal(process.env[key], value)
  }
  await checkIsolation()
  const uninstall = installProjectGitProfile({
    HOME: home, USERPROFILE: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1',
    GIT_SSH_COMMAND: 'sh "$HOME/transport.sh"', GIT_SSH_VARIANT: 'ssh', SSH_AUTH_SOCK: 'fixture-agent',
  })
  t.after(uninstall)
  const [catalog] = await Promise.all([discoverRemoteBranches(isolated, gitUrl), checkIsolation()])
  assert.deepEqual(catalog.branches.map(branch => branch.name).sort(), ['master', 'personal'])
  const project = await importRepository({ dataRoot, repositoryId: 'target', gitUrl, baseRef: 'personal' })
  await saveRepositorySettings(dataRoot, 'target', { personal_branch: 'personal' })
  const service = new FaultInjectionService({ generate: async () => {
    await checkIsolation()
    return {
      summary: 'fixture failure',
      delivery: {
        mode: 'product_package', build_requirement: 'standard build',
        replace_files: [{ artifact: 'libtarget.a', kind: 'static_lib', source_files: ['target.c'], build_evidence: 'CMakeLists.txt:1', post_replace_action: 'relink' }],
        marker_strings: ['return -1;'], artifact_verify: ['grep -aFq "return -1;" libtarget.a'],
      },
      points: [{ id: 'p', repo_id: 'target', trigger_scope: { current_input: 'fixture operation', excluded_inputs: ['previous calls'] } }],
      profiles: [{ case_key: 'case/A', point_ids: ['p'], steps: ['trigger'], safety: { setup: [':'], negative_steps: [':'], negative_point_ids: ['p'], cleanup: [':'], cleanup_verify: [':'] } }],
      edits: [{ repo_id: 'target', path: 'target.c', before: 'return 0;', after: 'return -1;' }],
    }
  } })
  t.after(() => service.dispose())
  const sync = await service.syncRepository(dataRoot, 'target', { prepare: true })
  assert.equal(sync.behind, 1)
  assert.equal(sync.base_commit, upstream)
  const run = { run_id: 'run', repositories: ['target'], details: { test_cases: [{ projection_id: 'case/A', title: 'fixture' }] } }
  const input = { case_keys: ['case/A'], provider_id: 'fixture', agent_model: 'fixture' }
  const task = await service.start({ dataRoot, run, input })
  await Promise.all([...service.active.values()].map(operation => operation.done))
  const ready = await service.read(dataRoot, 'run', task.id)
  assert.equal(ready.status, 'ready', ready.error)
  const build = await service.build(dataRoot, {
    items: [{ run_id: 'run', task_id: task.id }],
    commit_config: { mode: 'default', explicit_default_mode: true },
  })
  assert.equal(build.status, 'pushed', build.error)
  assert.equal(await git(remote, 'rev-parse', 'personal'), build.repositories[0].commit)
  assert.match(await git(remote, 'show', 'personal:target.c'), /return -1;/)
  assert.equal(await git(remote, 'rev-parse', 'master'), upstream)
  assert.equal(await git(project.source.path, 'rev-parse', 'HEAD'), project.source.commit)
  assert.equal(await readFile(path.join(home, '.gitconfig'), 'utf8'), config)
  await checkIsolation()
})
