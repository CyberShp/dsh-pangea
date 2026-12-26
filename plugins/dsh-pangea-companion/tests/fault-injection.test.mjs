import { writeFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { FaultInjectionService, injectionGit, applyInjectionEdits } from '../src/fault-injection.js'
import { patchPreview, replacementPreview } from '../src/fault-injection-preview.js'
import { createInjectionGenerator } from '../src/fault-injection-agent.js'
import { MULTILINE_GATE_COMMIT_TEMPLATE, DEFAULT_INTRANET_COMMIT_REGEX } from '../src/fault-injection-candidates.js'

const exec = promisify(execFile)
const original = [
  '#include <stdio.h>',
  '#include <stdlib.h>',
  '#include <string.h>',
  'int step_alpha(const char *faults) {',
  '  return 0;',
  '}',
  'int step_beta(const char *faults) {',
  '  return 0;',
  '}',
  'int main(void) {',
  '  const char *faults = getenv("PANGEA_FI");',
  '  if (step_alpha(faults) != 0) return 0;',
  '  if (step_beta(faults) != 0) return 0;',
  '  puts("ok");',
  '  return 0;',
  '}',
  '',
].join('\n')

const instrumented = [
  '#include <stdio.h>',
  '#include <stdlib.h>',
  '#include <string.h>',
  'int step_alpha(const char *faults) {',
  '  if (faults && strchr(faults, \'A\')) {',
  '    puts("hit:A queue_failed");',
  '    if (strchr(faults, \'C\')) puts("hit:C cleanup_failed");',
  '    return -1;',
  '  }',
  '  return 0;',
  '}',
  'int step_beta(const char *faults) {',
  '  if (faults && strchr(faults, \'B\')) { puts("hit:B io_failed"); return -1; }',
  '  return 0;',
  '}',
  'int main(void) {',
  '  const char *faults = getenv("PANGEA_FI");',
  '  if (step_alpha(faults) != 0) return 0;',
  '  if (step_beta(faults) != 0) return 0;',
  '  puts("ok");',
  '  return 0;',
  '}',
  '',
].join('\n')

async function fixture(t, { multi = false, syncBranch = 'main', autoSync, remoteBranch, checkoutEol } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-injection-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dataRoot = path.join(root, 'data'); await mkdir(dataRoot)
  const repositories = []
  for (const repo_id of multi ? ['target', 'helper'] : ['target']) {
    const source = path.join(root, repo_id), remote = path.join(root, `${repo_id}.git`)
    await mkdir(source)
    await injectionGit(source, ['init', '-b', 'main'])
    await injectionGit(source, ['config', 'user.name', 'Fixture'])
    await injectionGit(source, ['config', 'user.email', 'fixture@example.test'])
    // Keep the analysis file LF, but control fresh checkouts independently of the host's Git settings.
    if (checkoutEol) {
      await writeFile(path.join(source, '.gitattributes'), 'main.c text eol=' + checkoutEol + '\n')
      await injectionGit(source, ['add', '.gitattributes'])
    }
    await writeFile(path.join(source, 'main.c'), original)
    await injectionGit(source, ['add', 'main.c'])
    await injectionGit(source, ['commit', '-m', 'baseline'])
    const commit = await injectionGit(source, ['rev-parse', 'HEAD'])
    await injectionGit(source, ['branch', 'personal'])
    await injectionGit(root, ['init', '--bare', remote])
    await injectionGit(source, ['remote', 'add', 'origin', remote])
    await injectionGit(source, ['push', 'origin', 'main', 'personal'])
    await mkdir(path.join(dataRoot, '.pangea', 'repository-settings'), { recursive: true })
    await writeFile(path.join(dataRoot, '.pangea', 'repository-settings', `${repo_id}.json`), JSON.stringify({
      git_path: source, personal_branch: 'personal', remote: 'origin', remote_branch: remoteBranch,
      sync_branch: syncBranch || undefined, auto_sync: autoSync,
    }))
    repositories.push({ repo_id, source_path: source, source_root: source, remote_path: remote, git: { commit }, base_ref: commit })
  }
  await mkdir(path.join(dataRoot, '.pangea', 'fault-injection'), { recursive: true })
  await writeFile(path.join(dataRoot, '.pangea', 'fault-injection', 'commit-defaults.json'), JSON.stringify({ mode: 'default', explicit_default_mode: true }))
  const cases = ['A', 'B', 'C'].map(letter => ({ projection_id: `unit/CASE-${letter}`, test_case_id: `unit/CASE-${letter}`, title: `场景 ${letter}`, execution_readiness: 'needs_instrumentation' }))
  const run = { run_id: 'run-fi', repositories: repositories.map(repo => repo.repo_id), source_snapshot: { repositories }, details: { test_cases: cases } }
  const input = { case_keys: cases.map(item => item.test_case_id), repositories, provider_id: 'pangea-opencode', agent_model: 'fixture' }
  return { root, dataRoot, repositories, run, input }
}

function makeResult(record, edits, pointId = 'A') {
  const sourceFiles = [...new Set(edits.map(edit => edit?.path).filter(Boolean))]
  const firstAfter = edits.map(edit => edit?.after || '').join('\n')
  const marker = firstAfter.includes('PANGEA_FI') ? 'PANGEA_FI' : firstAfter.includes('hit:') ? 'hit:' : (firstAfter.trim().slice(0, 12) || 'PANGEA_FI')
  return {
    summary: '按用例控制故障',
    delivery: {
      mode: record?.delivery_mode || 'product_package',
      build_requirement: '标准产品配置即可编入，运行期默认关闭',
      replace_files: [{
        artifact: 'libtarget.a',
        kind: 'static_lib',
        source_files: sourceFiles.length ? sourceFiles : ['main.c'],
        build_evidence: 'CMakeLists.txt:1',
        post_replace_action: '替换静态库后重链宿主进程',
      }],
      marker_strings: [marker],
      artifact_verify: [`grep -aFq "${marker}" libtarget.a`],
    },
    points: [{ id: pointId, trigger_scope: { current_input: 'fixture operation argument', excluded_inputs: ['previous operations'] }, repo_id: 'target', path: 'main.c', trigger: '队列创建', times: 1, action: '申请失败', enable: `PANGEA_FI=${pointId}`, disable: '清空 PANGEA_FI', observe: `hit:${pointId}` }],
    profiles: record.case_keys.map(case_key => ({ case_key, point_ids: [pointId], safety: { setup: [':'], negative_steps: [':'], negative_point_ids: [pointId], cleanup: [':'], cleanup_verify: [':'] }, steps: ['开启目标桩', '执行业务', '检查命中并撤销'] })),
    edits,
    limitations: [],
  }
}

function generated(record) {
  return makeResult(record, record.repositories.map(repo => ({ repo_id: repo.repo_id, path: 'main.c', before: original, after: instrumented })))
}

async function wait(service) { await Promise.all([...service.active.values()].map(operation => operation.done)) }

// §7 #1: synchronized baseline + source_path worktree, status, refs/heads/*, and HEAD remain untouched after build
test('real Git + compiled C: generate from remote personal without touching local refs, synthesize build, and record verification', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  const remote = f.repositories[0].remote_path
  // Advance personal remotely, leaving the analysis checkout and all its local branch refs stale.
  const otherClone = path.join(f.root, 'other-personal')
  await injectionGit(f.root, ['clone', '--branch', 'personal', remote, otherClone])
  await injectionGit(otherClone, ['config', 'user.name', 'Other'])
  await injectionGit(otherClone, ['config', 'user.email', 'other@example.test'])
  await writeFile(path.join(otherClone, 'personal-only.txt'), 'old personal commit\n')
  await injectionGit(otherClone, ['add', 'personal-only.txt'])
  await injectionGit(otherClone, ['commit', '-m', 'prior personal branch work'])
  await injectionGit(otherClone, ['push', 'origin', 'personal'])
  const priorRemotePersonal = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])

  const beforeRefs = await injectionGit(source, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/'])
  const beforeHead = await injectionGit(source, ['rev-parse', 'HEAD'])

  const gitCalls = []
  const service = new FaultInjectionService({
    git: async (cwd, args, signal) => { gitCalls.push({ cwd, args }); return injectionGit(cwd, args, signal) },
    generate: async ({ record, prompt }) => {
      assert.match(prompt, /保留原有错误处理/)
      return generated(record)
    },
  })
  t.after(() => service.dispose())

  const task = await service.start({ ...f, cwd: f.root })
  await wait(service)
  const ready = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(ready.schema_version, 3)
  assert.equal(ready.status, 'ready', ready.error)
  assert.equal(ready.repositories[0].base_commit, priorRemotePersonal)
  assert.equal(ready.repositories[0].base_branch, 'personal')
  assert.equal(ready.repositories[0].sync_branch, 'main')
  assert.equal(gitCalls.some(call => call.args[0] === 'fetch' && call.cwd !== source), true)
  assert.equal((await readFile(path.join(ready.repositories[0].path, 'personal-only.txt'), 'utf8')).trim(), 'old personal commit')
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), priorRemotePersonal)
  assert.equal(await readFile(path.join(source, 'main.c'), 'utf8'), original)

  const repo = ready.repositories[0], binary = path.join(f.root, process.platform === 'win32' ? 'sample.exe' : 'sample')
  let compiler = true
  try { await exec('cc', ['--version']) } catch (error) { if (error.code !== 'ENOENT') throw error; compiler = false }
  await t.test('compiled fixture checks A/B blocking, dependent faults and recovery', { skip: !compiler && 'C compiler is not installed; Git round trip still runs' }, async () => {
    await exec('cc', [path.join(repo.path, 'main.c'), '-o', binary])
    const runBin = async faults => (await exec(binary, [], { env: { ...process.env, PANGEA_FI: faults } })).stdout.replace(/\r\n/g, '\n').trim()
    assert.equal(await runBin(''), 'ok')
    assert.equal(await runBin('A'), 'hit:A queue_failed')
    assert.equal(await runBin('B'), 'hit:B io_failed')
    assert.equal(await runBin('AB'), 'hit:A queue_failed')
    assert.equal(await runBin('AC'), 'hit:A queue_failed\nhit:C cleanup_failed')
    assert.equal(await runBin(''), 'ok')
  })

  assert.equal(await injectionGit(repo.path, ['branch', '--show-current']), '')
  const built = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }], confirmed_remote_diverged: { target: priorRemotePersonal } })
  assert.equal(built.status, 'pushed', built.error)
  const wantedCommit = built.repositories[0].commit
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), wantedCommit)
  assert.equal(await injectionGit(remote, ['merge-base', priorRemotePersonal, wantedCommit]), priorRemotePersonal)
  // Ancestry alone cannot tell whether the new tree accidentally deleted the personal file.
  assert.equal(await injectionGit(remote, ['show', `${wantedCommit}:personal-only.txt`]), 'old personal commit')

  // Analysis directory worktree, status, refs/heads/*, and HEAD are 100% untouched!
  assert.equal(await readFile(path.join(source, 'main.c'), 'utf8'), original)
  assert.equal(await injectionGit(source, ['status', '--porcelain']), '')
  assert.equal(await injectionGit(source, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/']), beforeRefs)
  assert.equal(await injectionGit(source, ['rev-parse', 'HEAD']), beforeHead)

  const reopened = new FaultInjectionService()
  t.after(() => reopened.dispose())
  const reread = await reopened.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(reread.status, 'ready')
  assert.equal(reread.latest_pushed_build.build_id, built.id)
  const recorded = await reopened.recordVerification(f.dataRoot, f.run.run_id, task.id, {
    build: { package_id: 'personal-001', url: 'https://ci.example.test/1' },
    verification: { case_key: f.input.case_keys[0], result: 'passed', hits: 'A=1', notes: '恢复正常' },
  })
  assert.equal(recorded.verification[0].build.build_id, built.id)
  assert.equal(recorded.verification[0].build.commits[0].commit, wantedCommit)
  assert.equal(recorded.verification[0].result, 'passed')
  assert.equal(f.run.details.test_cases[0].execution_readiness, 'needs_instrumentation')
})

// §7 #2 & #4: Cross-Run multi-task composition + dropping a task removes its changes without git revert
test('cross-Run synthesis composes multiple tasks into one merge commit, and deselecting a task drops its patch cleanly', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  const remote = f.repositories[0].remote_path
  // Advance main by 1 developer commit so main != remote personal -> commit-tree has 2 parents [remote_head, base_commit]
  await writeFile(path.join(source, 'dev.h'), '#define DEV_REV 2\n')
  await injectionGit(source, ['add', 'dev.h'])
  await injectionGit(source, ['commit', '-m', 'developer feature'])
  await injectionGit(source, ['push', 'origin', 'main'])
  const devHead = await injectionGit(source, ['rev-parse', 'HEAD'])
  const remoteBase = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])

  const run2 = {
    run_id: 'run-fi-2',
    repositories: ['target'],
    source_snapshot: f.run.source_snapshot,
    details: { test_cases: [{ projection_id: 'unit/CASE-B2', test_case_id: 'unit/CASE-B2', title: '跨 Run 场景 B', execution_readiness: 'needs_instrumentation' }] },
  }

  const service = new FaultInjectionService({
    generate: async ({ record }) => {
      if (record.run_id === 'run-fi') {
        return makeResult(record, [{
          repo_id: 'target',
          path: 'main.c',
          before: 'int step_alpha(const char *faults) {\n  return 0;\n}',
          after: 'int step_alpha(const char *faults) {\n  if (faults && strchr(faults, \'A\')) { puts("hit:A"); return -1; }\n  return 0;\n}',
        }], 'A')
      }
      return makeResult(record, [{
        repo_id: 'target',
        path: 'main.c',
        before: 'int step_beta(const char *faults) {\n  return 0;\n}',
        after: 'int step_beta(const char *faults) {\n  if (faults && strchr(faults, \'B\')) { puts("hit:B"); return -1; }\n  return 0;\n}',
      }], 'B')
    },
  })
  t.after(() => service.dispose())

  const taskA = await service.start({ ...f, input: { ...f.input, case_keys: ['unit/CASE-A'], name: '任务A' } })
  await wait(service)
  const taskB = await service.start({ dataRoot: f.dataRoot, run: run2, input: { case_keys: ['unit/CASE-B2'], repositories: f.repositories, provider_id: 'pangea-opencode', agent_model: 'fixture', name: '任务B' } })
  await wait(service)

  const buildAB = await service.build(f.dataRoot, {
    items: [
      { run_id: run2.run_id, task_id: taskB.id },
      { run_id: f.run.run_id, task_id: taskA.id },
    ],
  })
  assert.equal(buildAB.status, 'pushed', buildAB.error)
  // Ordered deterministically by created_at ascending
  assert.deepEqual(buildAB.items.map(i => i.task_id), [taskA.id, taskB.id])
  const commitAB = buildAB.repositories[0].commit
  const parentsAB = (await injectionGit(remote, ['rev-list', '--parents', '-n', '1', commitAB])).trim().split(' ').slice(1)
  assert.deepEqual(parentsAB, [remoteBase, devHead])

  const composedMainC = await injectionGit(remote, ['show', `${commitAB}:main.c`])
  assert.match(composedMainC, /hit:A/)
  assert.match(composedMainC, /hit:B/)

  // Default selection in buildContext now remembers [taskA, taskB]
  const ctxAfterAB = await service.buildContext(f.dataRoot)
  assert.deepEqual(ctxAfterAB.default_items.map(i => i.task_id), [taskA.id, taskB.id])

  // §7 #4: Next build selects ONLY taskA -> taskB's patch disappears automatically, fast-forwarding from commitAB!
  const buildOnlyA = await service.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: taskA.id }],
  })
  assert.equal(buildOnlyA.status, 'pushed', buildOnlyA.error)
  const commitOnlyA = buildOnlyA.repositories[0].commit
  assert.equal(await injectionGit(remote, ['merge-base', commitAB, commitOnlyA]), commitAB)
  const mainCOnlyA = await injectionGit(remote, ['show', `${commitOnlyA}:main.c`])
  assert.match(mainCOnlyA, /hit:A/)
  assert.doesNotMatch(mainCOnlyA, /hit:B/)
})

test('advanced baseline merges independent edits with CRLF checkout and an unterminated last line', async t => {
  const f = await fixture(t, { checkoutEol: 'crlf' })
  const baseline = original.trimEnd() + '  '
  const tail = baseline.slice(baseline.indexOf('  puts("ok");'))
  await publishFiles(f, 'main', { 'main.c': baseline })
  const edits = {
    alpha: { before: 'int step_alpha(const char *faults) {\n  return 0;', after: 'int step_alpha(const char *faults) {\n  return -1;' },
    tail: { before: tail, after: tail.replace('"ok"', '"done"') },
  }
  const service = new FaultInjectionService({
    generate: async ({ record }) => makeResult(record, [{ repo_id: 'target', path: 'main.c', ...edits[record.name] }]),
  })
  t.after(() => service.dispose())
  const items = []
  for (const name of Object.keys(edits)) {
    const task = await generateTask(service, { ...f, input: { ...f.input, name } })
    assert.equal(task.status, 'ready', task.error)
    items.push({ run_id: f.run.run_id, task_id: task.id })
  }
  const advanced = baseline.replace('#include <stdio.h>', '#include <stdio.h> // upstream')
  await publishFiles(f, 'main', { 'main.c': advanced })
  const build = await service.build(f.dataRoot, { items })
  assert.equal(build.status, 'pushed', build.error)
  const expected = advanced.replace('return 0;', 'return -1;').replace('"ok"', '"done"')
  const { stdout } = await exec('git', ['show', 'personal:main.c'], { cwd: f.repositories[0].remote_path })
  assert.equal(stdout, expected)
})

// §7 #3: Synchronized source advances after generation -> unchanged anchor succeeds, changed-line anchor mismatches -> 0 commits, 0 pushes
test('advancing the remote source branch fails overall build without committing or pushing when one selected task anchor changed', async t => {
  const f = await fixture(t, { checkoutEol: 'crlf' })
  const source = f.repositories[0].source_path
  const remote = f.repositories[0].remote_path
  const initialRemoteHead = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])
  let commitTreeCalls = 0, pushCalls = 0

  const service = new FaultInjectionService({
    git: async (cwd, args, signal) => {
      if (args.includes('commit-tree')) commitTreeCalls++
      if (args[0] === 'push') pushCalls++
      return injectionGit(cwd, args, signal)
    },
    generate: async ({ record }) => {
      const targetFn = record.name === 'A' ? 'step_alpha' : 'step_beta'
      return makeResult(record, [{
        repo_id: 'target',
        path: 'main.c',
        before: `int ${targetFn}(const char *faults) {\n  return 0;\n}`,
        after: `int ${targetFn}(const char *faults) {\n  return -1;\n}`,
      }], record.name)
    },
  })
  t.after(() => service.dispose())

  const taskA = await service.start({ ...f, input: { ...f.input, case_keys: ['unit/CASE-A'], name: 'A' } }); await wait(service)
  const taskB = await service.start({ ...f, input: { ...f.input, case_keys: ['unit/CASE-B'], name: 'B' } }); await wait(service)

  // Developer modifies step_beta on main while leaving step_alpha unchanged
  const updated = original.replace('int step_beta(const char *faults) {\n  return 0;\n}', 'int step_beta(const char *faults) {\n  return faults ? 0 : 0;\n}')
  await writeFile(path.join(source, 'main.c'), updated)
  await injectionGit(source, ['add', 'main.c'])
  await injectionGit(source, ['commit', '-m', 'upstream modifies step_beta'])
  await injectionGit(source, ['push', 'origin', 'main'])

  const failedBuild = await service.build(f.dataRoot, {
    items: [
      { run_id: f.run.run_id, task_id: taskA.id },
      { run_id: f.run.run_id, task_id: taskB.id },
    ],
  })
  assert.equal(failedBuild.status, 'failed')
  assert.equal(failedBuild.failure_phase, 'composing')
  const overview = await service.listWorkspace(f.dataRoot, { overview: true })
  for (const row of overview.tasks) {
    assert.equal(row.latest_attempt.failure_phase, 'composing')
    assert.equal(row.latest_attempt.failure_reason, '有补丁未能合入本次出包')
    assert.equal(row.latest_attempt.activity, undefined)
  }
  const mismatch = failedBuild.activity.at(-1)
  assert.equal(mismatch.state, 'failed')
  assert.equal(mismatch.path, 'main.c')
  assert.equal(mismatch.repo_id, 'target')
  assert.equal(mismatch.message, '合并文件修改')
  assert.equal(mismatch.error, '无法合并文件修改')
  assert.equal(mismatch.conflict_line, 8)
  assert.equal(failedBuild.repositories[0].applied.length, 1)
  assert.equal(failedBuild.repositories[0].applied[0].task_id, taskA.id)
  assert.equal(failedBuild.repositories[0].failures.length, 1)
  assert.equal(failedBuild.repositories[0].failures[0].task_id, taskB.id)
  assert.equal(commitTreeCalls, 0)
  assert.equal(pushCalls, 0)
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), initialRemoteHead)
})

// §7 #5: Overlapping edits between two tasks report conflict naming the earlier task on the same file
test('two tasks modifying overlapping lines fail build with overlap attribution and zero commits/pushes', async t => {
  const f = await fixture(t)
  const remote = f.repositories[0].remote_path
  const initialRemoteHead = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])

  const service = new FaultInjectionService({
    generate: async ({ record }) => makeResult(record, [{
      repo_id: 'target',
      path: 'main.c',
      before: 'int step_alpha(const char *faults) {\n  return 0;\n}',
      after: `int step_alpha(const char *faults) {\n  /* ${record.name} */\n  return -1;\n}`,
    }], 'A'),
  })
  t.after(() => service.dispose())

  const first = await service.start({ ...f, input: { ...f.input, case_keys: ['unit/CASE-A'], name: '桩任务一' } }); await wait(service)
  const second = await service.start({ ...f, input: { ...f.input, case_keys: ['unit/CASE-B'], name: '桩任务二' } }); await wait(service)

  const failed = await service.build(f.dataRoot, {
    items: [
      { run_id: f.run.run_id, task_id: first.id },
      { run_id: f.run.run_id, task_id: second.id },
    ],
  })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.repositories[0].failures.length, 1)
  assert.equal(failed.repositories[0].failures[0].task_id, second.id)
  assert.ok(failed.activity.some(row => row.message === '合并文件修改' && row.state === 'failed' && row.path === 'main.c'))
  assert.equal(failed.activity.at(-1).conflict_line, 5)
  const detail = await service.read(f.dataRoot, f.run.run_id, second.id, { activityBuildId: failed.id })
  assert.equal(detail.latest_attempt.activity.at(-1).conflict_line, 5)
  assert.equal(detail.latest_attempt.conflict_line, 5)
  assert.doesNotMatch(JSON.stringify(detail.latest_attempt), /<<<<<<<|>>>>>>>|return -1/)
  assert.match(failed.repositories[0].failures[0].error, /与已应用的打桩任务修改同一文件冲突.*桩任务一/)
  assert.equal(failed.repositories[0].commit, null)
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), initialRemoteHead)
})

test('conflict line uses the first verified diff3 block, ignores input markers and clears stale positions on retry', async t => {
  const f = await fixture(t)
  let incomplete = false
  const service = new FaultInjectionService({
    git: async (cwd, args, signal) => {
      if (incomplete && args[0] === 'merge-file') {
        await writeFile(args.at(-3), '<<<<<<< current\nprivate fragment\n||||||| base\n')
        throw new Error('incomplete merge')
      }
      return injectionGit(cwd, args, signal)
    },
    generate: async ({ record }) => makeResult(record, [{
      repo_id: 'target', path: 'main.c',
      before: 'int step_alpha(const char *faults) {\n  return 0;\n}',
      after: 'int step_alpha(const char *faults) {\n' +
        (record.name === 'marker' ? '<<<<<<< current\nprivate fragment\n||||||| base\n=======\n>>>>>>> incoming\n' : '') +
        '  return ' + (record.name === 'one' ? '-1' : '-2') + ';\n}',
    }]),
  })
  t.after(() => service.dispose())
  const items = []
  for (const name of ['one', 'two', 'marker']) {
    const task = await service.start({ ...f, input: { ...f.input, name } })
    await wait(service)
    items.push({ run_id: f.run.run_id, task_id: task.id })
  }
  const failed = await service.build(f.dataRoot, { items })
  assert.equal(failed.status, 'failed')
  assert.deepEqual(failed.repositories[0].failures.map(row => row.conflict_line), [5, undefined])
  assert.deepEqual(failed.activity.filter(row => row.state === 'failed').map(row => row.conflict_line), [5, undefined, 5])
  assert.equal(failed.activity.at(-1).message, '合成补丁')
  assert.equal(failed.conflict_line, 5)
  assert.doesNotMatch(JSON.stringify(failed), /private fragment|<<<<<<<|>>>>>>>/)
  incomplete = true
  const retried = await service.build(f.dataRoot, { build_id: failed.id })
  assert.equal(retried.status, 'failed')
  assert.doesNotMatch(JSON.stringify(retried), /conflict_line|private fragment|<<<<<<<|>>>>>>>/)
})

// §7 #6: Non-fast-forward on remote personal branch is rejected without --force, and retry re-synthesizes on new remote head
test('concurrent remote personal branch update fails fast-forward push without force, and retry re-synthesizes cleanly', async t => {
  const f = await fixture(t)
  const remote = f.repositories[0].remote_path
  const other = path.join(f.root, 'concurrent-pusher')
  await injectionGit(f.root, ['clone', '--branch', 'personal', remote, other])
  await injectionGit(other, ['config', 'user.name', 'Colleague'])
  await injectionGit(other, ['config', 'user.email', 'colleague@example.test'])

  let raceOnce = true
  const pushArgsSeen = []
  const service = new FaultInjectionService({
    git: async (cwd, args, signal) => {
      if (args[0] === 'push' && args[1] === 'origin') {
        pushArgsSeen.push(args)
        assert.equal(args.some(arg => arg.includes('force') || arg.startsWith('+')), false)
        if (raceOnce) {
          raceOnce = false
          await writeFile(path.join(other, 'colleague.txt'), 'concurrent push\n')
          await injectionGit(other, ['add', 'colleague.txt'])
          await injectionGit(other, ['commit', '-m', 'concurrent personal push'])
          await injectionGit(other, ['push', 'origin', 'personal'])
        }
      }
      return injectionGit(cwd, args, signal)
    },
    generate: async ({ record }) => generated(record),
  })
  t.after(() => service.dispose())

  const task = await service.start(f); await wait(service)
  const firstAttempt = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }] })
  assert.equal(firstAttempt.status, 'failed')
  assert.equal(firstAttempt.repositories[0].push_result, 'rejected')
  const detail = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(detail.latest_attempt.failure_phase, 'pushing')
  assert.equal(detail.latest_attempt.failure_reason, '远端拒绝了本次推送')
  assert.equal(detail.latest_attempt.activity.at(-1).error, '远端拒绝了本次推送')
  assert.match(firstAttempt.error, /重新合成提交/)
  const colleagueHead = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])

  const retried = await service.build(f.dataRoot, { build_id: firstAttempt.id, confirmed_remote_diverged: { target: colleagueHead } })
  assert.equal(retried.status, 'pushed', retried.error)
  assert.equal(retried.failure_phase, undefined)
  assert.equal(retried.failure_kind, undefined)
  assert.ok(!retried.activity.some(row => row.state === 'failed'))
  assert.notEqual(retried.repositories[0].commit, firstAttempt.repositories[0].commit)
  assert.equal(await injectionGit(remote, ['merge-base', colleagueHead, retried.repositories[0].commit]), colleagueHead)
  assert.equal(await injectionGit(remote, ['show', 'refs/heads/personal:colleague.txt']), 'concurrent push')
  assert.match(await injectionGit(remote, ['show', 'refs/heads/personal:main.c']), /hit:A queue_failed/)
  assert.equal(pushArgsSeen.length, 2)
})

// §7 #7: Push accepted before transport failure is reconciled even after remote advances
test('push accepted before transport failure is reconciled via ancestry on build retry even after remote advances', async t => {
  const f = await fixture(t), repo = f.repositories[0]
  const other = path.join(f.root, 'later-pusher')
  await injectionGit(f.root, ['clone', '--branch', 'personal', repo.remote_path, other])
  await injectionGit(other, ['config', 'user.name', 'Later'])
  await injectionGit(other, ['config', 'user.email', 'later@example.test'])

  let remotePushes = 0
  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
    git: async (cwd, args, signal) => {
      const output = await injectionGit(cwd, args, signal)
      if (args[0] === 'push' && args[1] === 'origin') {
        remotePushes++
        throw new Error('connection lost after acceptance')
      }
      return output
    },
  })
  t.after(() => service.dispose())

  const task = await service.start(f); await wait(service)
  const uncertain = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }] })
  assert.equal(uncertain.status, 'failed')
  assert.match(uncertain.error, /推送结果待确认/)

  await injectionGit(other, ['pull', '--ff-only', 'origin', 'personal'])
  await writeFile(path.join(other, 'later.txt'), 'later commit\n')
  await injectionGit(other, ['add', 'later.txt'])
  await injectionGit(other, ['commit', '-m', 'advance personal after accepted push'])
  await injectionGit(other, ['push', 'origin', 'personal'])

  const confirmed = await service.build(f.dataRoot, { build_id: uncertain.id })
  assert.equal(confirmed.status, 'pushed', confirmed.error)
  assert.equal(confirmed.repositories[0].push_result, 'confirmed')
  assert.equal(remotePushes, 1)
})

// §7 #8: Analysis directory checked out on personal_branch does not block generation or build; protected & missing remote branch still rejected
test('checking out personal_branch in analysis directory allows generation and build; protected and missing remote branches are rejected', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  const settingsFile = path.join(f.dataRoot, '.pangea', 'repository-settings', 'target.json')
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())

  // Generate one ready task while on main
  const readyTask = await service.start(f); await wait(service)
  assert.equal((await service.read(f.dataRoot, f.run.run_id, readyTask.id)).status, 'ready')

  // Switch analysis directory to personal -> still allows start() and build() without touching local workspace
  await injectionGit(source, ['checkout', 'personal'])
  const onPersonalTask = await service.start(f); await wait(service)
  assert.equal((await service.read(f.dataRoot, f.run.run_id, onPersonalTask.id)).status, 'ready')
  const onPersonalBuild = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: readyTask.id }] })
  assert.equal(onPersonalBuild.status, 'pushed', onPersonalBuild.error)

  // Switch back to main; test protected branch rejection (master*/develop* still refused)
  await injectionGit(source, ['checkout', 'main'])
  await writeFile(settingsFile, JSON.stringify({ git_path: source, personal_branch: 'develop_release', remote: 'origin' }))
  await assert.rejects(service.start(f), /正式出包分支/)
  await assert.rejects(service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: readyTask.id }] }), /正式出包分支/)

  // Missing remote branch fails build without creating remote branch
  await writeFile(settingsFile, JSON.stringify({ git_path: source, personal_branch: 'nonexistent-remote-branch', remote: 'origin', sync_branch: 'main' }))
  const missingBranchBuild = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: readyTask.id }] })
  assert.equal(missingBranchBuild.status, 'failed')
  assert.match(missingBranchBuild.error, /不存在个人分支 nonexistent-remote-branch/)
  assert.equal(await injectionGit(f.repositories[0].remote_path, ['branch', '--list', 'nonexistent-remote-branch']), '')
})

// §7 #9: Commit gate template & regex pre-check rejects before commit-tree, then succeeds when corrected
test('commit message regex pre-check blocks invalid message before creating any commit and succeeds once fixed', async t => {
  const f = await fixture(t)
  let commitTreeCalls = 0
  const service = new FaultInjectionService({
    git: async (cwd, args, signal) => {
      if (args.includes('commit-tree')) commitTreeCalls++
      return injectionGit(cwd, args, signal)
    },
    generate: async ({ record }) => generated(record),
  })
  t.after(() => service.dispose())

  const task = await service.start(f); await wait(service)
  await assert.rejects(
    service.build(f.dataRoot, {
      items: [{ run_id: f.run.run_id, task_id: task.id }],
      commit_config: {
        mode: 'template',
        template: MULTILINE_GATE_COMMIT_TEMPLATE,
        pattern: DEFAULT_INTRANET_COMMIT_REGEX,
        issue: 'INVALID-ISSUE',
        author: 'u001',
        reviewer: 'u002',
        summary: '合成打桩测试',
      },
    }),
    /不符合门禁规则/,
  )
  assert.equal(commitTreeCalls, 0)

  const ok = await service.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: task.id }],
    commit_config: {
      mode: 'template',
      template: MULTILINE_GATE_COMMIT_TEMPLATE,
      pattern: DEFAULT_INTRANET_COMMIT_REGEX,
      issue: 'AR20261119000001',
      author: 'u001',
      reviewer: 'u002',
      summary: '合成打桩测试',
    },
  })
  assert.equal(ok.status, 'pushed', ok.error)
  assert.equal(commitTreeCalls, 1)
  assert.match(await injectionGit(f.repositories[0].remote_path, ['log', '-1', '--format=%B', 'refs/heads/personal']), /AR20261119000001/)
})

// §7 #10: Multi-repository partial push is recorded and retry pushes only the unfinished repository
test('multi-repository partial push is recorded and build retry pushes only the unfinished repository', async t => {
  const f = await fixture(t, { multi: true }); let fail = true; const calls = []
  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
    git: async (cwd, args, signal) => {
      if (args[0] === 'push' && args[1] === 'origin') {
        calls.push(path.basename(cwd))
        if (path.basename(cwd) === 'helper' && fail) throw new Error('simulated remote unavailable')
      }
      return injectionGit(cwd, args, signal)
    },
  })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const partial = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }] })
  assert.equal(partial.status, 'failed')
  assert.equal(partial.repositories[0].pushed, true)
  assert.equal(partial.repositories[1].pushed, false)
  assert.ok(partial.activity.some(row => row.message === '推送个人分支' && row.repo_id === 'target' && row.state === 'done'))
  assert.equal(partial.activity.at(-1).repo_id, 'helper')
  assert.equal(partial.activity.at(-1).error, '推送结果待确认')
  assert.doesNotMatch(JSON.stringify(partial.activity), /simulated remote unavailable/)
  fail = false
  const completed = await service.build(f.dataRoot, { build_id: partial.id })
  assert.equal(completed.status, 'pushed', completed.error)
  assert.deepEqual(completed.activity.filter(row => row.message === '推送个人分支').map(row => row.repo_id), ['helper'])
  assert.deepEqual(calls, ['target', 'helper', 'helper'])
})

// §7 #11: Manually tweaked local result.json is accepted directly on build
test('manually edited local result.json is applied directly during build without SHA-256 tamper block', async t => {
  const f = await fixture(t)
  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
  })
  t.after(() => service.dispose())

  const task = await service.start(f); await wait(service)
  const ready = await service.read(f.dataRoot, f.run.run_id, task.id)

  const savedFile = await service.resolveSavedResultFile(await service.directory(f.dataRoot, f.run.run_id, ready.id))
  const edited = JSON.parse(await readFile(savedFile, 'utf8'))
  edited.edits[0].after += '\n/* user-tweaked */\n'
  await writeFile(savedFile, JSON.stringify(edited, null, 2))

  const built = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: ready.id }] })
  assert.equal(built.status, 'pushed', built.error)
  const pushedContent = await injectionGit(f.repositories[0].remote_path, ['show', `refs/heads/personal:${edited.edits[0].path}`])
  assert.match(pushedContent, /\/\* user-tweaked \*\//)
})

// §7 #12 + §3 historical injection commit notice: Legacy schema_version 2 compatibility & ancestor injection warning
test('legacy schema_version 2 tasks remain readable and includable in build, service.push is removed, and injection commits in HEAD emit non-blocking warnings', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  const remote = f.repositories[0].remote_path
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())

  assert.equal(service.push, undefined)

  const legacyId = 'legacy-v2-task'
  const legacyDir = await service.directory(f.dataRoot, f.run.run_id, legacyId)
  await mkdir(path.join(legacyDir, 'generation'), { recursive: true })
  const legacyPayload = generated({ case_keys: ['unit/CASE-A'], repositories: [{ repo_id: 'target' }] })
  await writeFile(path.join(legacyDir, 'generation', 'result.json'), JSON.stringify(legacyPayload, null, 2))
  await writeFile(path.join(legacyDir, 'task.json'), JSON.stringify({
    schema_version: 2,
    generation_contract_version: 2,
    id: legacyId,
    run_id: f.run.run_id,
    name: '历史 v2 打桩任务',
    status: 'pushed',
    branch: 'personal',
    created_at: '2026-11-10T00:00:00.000Z',
    updated_at: '2026-11-10T00:05:00.000Z',
    case_keys: ['unit/CASE-A'],
    cases: [f.run.details.test_cases[0]],
    repositories: [{ repo_id: 'target', base_commit: f.repositories[0].git.commit, branch: 'personal', commit: null, pushed: true }],
    source_repositories: [{ repo_id: 'target', source_path: source }],
    result: { summary: legacyPayload.summary, points: legacyPayload.points, profiles: legacyPayload.profiles, limitations: [] },
    generation_complete: true,
    verification: [],
    build: {},
  }, null, 2))

  const readLegacy = await service.read(f.dataRoot, f.run.run_id, legacyId)
  assert.equal(readLegacy.schema_version, 2)
  assert.equal(readLegacy.result_saved, true)
  const listedAll = await service.listAll(f.dataRoot)
  assert.equal(listedAll.find(item => item.id === legacyId)?.includable, true)

  const built = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: legacyId }] })
  assert.equal(built.status, 'pushed', built.error)

  // Simulate user accidentally merging/pulling the pushed build commit into their analysis directory HEAD (on main)
  await injectionGit(source, ['fetch', 'origin', 'refs/heads/personal'])
  await injectionGit(source, ['merge', '--ff-only', 'FETCH_HEAD'])
  const ctx = await service.buildContext(f.dataRoot)
  assert.equal(ctx.repositories[0].injection_commits_in_head.length, 1)
  assert.equal(ctx.repositories[0].injection_commits_in_head[0].commit, built.repositories[0].commit)
})

test('two tasks share one personal branch setting and never share writable checkouts', async t => {
  const f = await fixture(t), service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  const tasks = await Promise.all([service.start(f), service.start(f)])
  await wait(service)
  const [a, b] = await Promise.all(tasks.map(task => service.read(f.dataRoot, f.run.run_id, task.id)))
  assert.equal(a.status, 'ready', a.error); assert.equal(b.status, 'ready', b.error)
  assert.equal(a.branch, b.branch); assert.notEqual(a.repositories[0].path, b.repositories[0].path)
  assert.equal(a.repositories[0].base_commit, b.repositories[0].base_commit)
  assert.equal(await injectionGit(f.repositories[0].source_path, ['status', '--porcelain']), '')
})

test('unmatched edits fail only the injection task; original case and source stay available', async t => {
  const f = await fixture(t), service = new FaultInjectionService({ generate: async ({ record }) => ({ ...generated(record), edits: [{ repo_id: 'target', path: 'main.c', before: 'not present', after: '/* PANGEA_FI */ oops' }] }) })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const failed = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(failed.status, 'failed'); assert.match(failed.error, /未唯一匹配/)
  const failure = failed.activity.at(-1)
  assert.deepEqual(failure, {
    at: new Date(failure.at).toISOString(), phase: 'validating', state: 'failed', message: '核对补丁原文',
    repo_id: 'target', path: 'main.c', error: '文件原文未唯一匹配',
  })
  assert.equal(await readFile(path.join(f.repositories[0].source_path, 'main.c'), 'utf8'), original)
  assert.equal(f.run.details.test_cases.length, 3)
})

test('generation cancellation terminates the task and keeps the captured inputs', async t => {
  const f = await fixture(t); let began
  const started = new Promise(resolve => { began = resolve })
  const service = new FaultInjectionService({ generate: async ({ signal }) => new Promise((resolve, reject) => {
    began(); signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }) })
  t.after(() => service.dispose())
  const task = await service.start(f); await started
  const cancelled = await service.cancel(f.dataRoot, f.run.run_id, task.id)
  assert.equal(cancelled.status, 'cancelled'); assert.equal(service.busy(), false); assert.equal(cancelled.case_keys.length, 3)
  assert.equal(cancelled.activity.at(-1).state, 'stopped')
  assert.equal(cancelled.activity.at(-1).phase, 'generating')
})

test('edits preserve CRLF, create support files and reject traversal/symlink writes before applying', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-edits-')); t.after(() => rm(root, { recursive: true, force: true }))
  const repo = path.join(root, 'repo'); await mkdir(repo)
  await writeFile(path.join(repo, 'a.c'), 'one\r\ntwo\r\n')
  await applyInjectionEdits(repo, [{ path: 'a.c', before: 'one\ntwo', after: 'one\nthree' }, { path: 'support/fi.h', before: null, after: '/* support */' }])
  assert.equal(await readFile(path.join(repo, 'a.c'), 'utf8'), 'one\r\nthree\r\n')
  assert.equal(await readFile(path.join(repo, 'support/fi.h'), 'utf8'), '/* support */')
  await assert.rejects(applyInjectionEdits(repo, [{ path: '../outside', before: null, after: 'oops' }]), /仓库/)
  await assert.rejects(applyInjectionEdits(repo, [{ path: '.git/config', before: null, after: 'oops' }]), /仓库/)
  await symlink(root, path.join(repo, 'linked'), 'junction')
  await assert.rejects(applyInjectionEdits(repo, [{ path: 'linked/outside', before: null, after: 'oops' }]), /越界|普通目录/)
})

test('invalid case selection is rejected before creating a generation task', async t => {
  const f = await fixture(t), service = new FaultInjectionService()
  await assert.rejects(service.start({ ...f, input: { ...f.input, case_keys: ['missing'] } }), /用例不存在/)
  assert.equal((await service.list(f.dataRoot, f.run.run_id)).length, 0)
})

test('missing execution profiles retain the authored output without committing a partial result', async t => {
  const f = await fixture(t), service = new FaultInjectionService({ generate: async ({ record }) => ({ ...generated(record), profiles: [] }) })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const failed = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(failed.status, 'failed'); assert.match(failed.error, /执行说明/)
  assert.equal(failed.failure_phase, 'validating')
  assert.equal(failed.failure_reason, '生成结果未通过补丁验收')
  const raw = JSON.parse(await readFile(path.join(await service.directory(f.dataRoot, f.run.run_id, task.id), 'generation', 'authored-result.json'), 'utf8'))
  assert.equal(raw.edits.length, 1)
})

test('an interrupted generation cannot be included in a build', async t => {
  const f = await fixture(t), service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const record = await service.read(f.dataRoot, f.run.run_id, task.id)
  record.status = 'generating'; record.generation_complete = false
  await service.save(await service.directory(f.dataRoot, f.run.run_id, task.id), record)
  assert.equal((await service.read(f.dataRoot, f.run.run_id, task.id)).status, 'interrupted')
  await assert.rejects(service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }] }), /完整生成/)
})

for (const checkoutEol of ['lf', 'crlf']) {
  test('patch preview distinguishes dry runs from isolated writes and never persists source in activity: ' + checkoutEol,
    t => checkPatchPreview(t, checkoutEol))
}

async function checkPatchPreview(t, checkoutEol) {
  const f = await fixture(t, { checkoutEol })
  const eol = checkoutEol === 'crlf' ? '\r\n' : '\n'
  let inspect, preflight, written
  const service = new FaultInjectionService({
    generate: async ({ record, validateOutput, onActivity }) => {
      inspect = () => service.read(f.dataRoot, f.run.run_id, record.id, { activityBuildId: '' })
      onActivity({ message: '编辑源码', path: 'main.c', repo_id: 'target', state: 'done', preview: { before: ['forged'] } })
      const result = generated(record)
      const file = path.join(record.repositories[0].path, 'main.c')
      const initial = await readFile(file)
      assert.equal(initial.toString('utf8'), original.replaceAll('\n', eol))
      await validateOutput(result)
      preflight = await inspect()
      assert.deepEqual(await readFile(file), initial)
      return result
    },
    git: async (cwd, args, signal) => {
      if (args[0] === 'add' && args.includes('main.c')) {
        written = await inspect()
        assert.equal(await readFile(path.join(cwd, 'main.c'), 'utf8'), instrumented.replaceAll('\n', eol))
      }
      return injectionGit(cwd, args, signal)
    },
  })
  t.after(() => service.dispose())
  const task = await service.start(f)
  await wait(service)
  const ready = await inspect()
  assert.equal(ready.status, 'ready', ready.error)
  const change = { line: 5, before: [], after: [instrumented.split('\n')[4]], truncated: true }
  const preview = ({ activity }) => activity.filter(row => row.preview)
  assert.deepEqual(preview(preflight).map(row => row.preview), [{ ...change, mode: 'preflight' }])
  assert.ok(!preflight.activity.some(row => row.message === '写入补丁'))
  for (const snapshot of [written, ready]) {
    const [row] = preview(snapshot)
    assert.equal(preview(snapshot).length, 1)
    assert.equal(row.message, '写入补丁')
    assert.equal(row.state, 'done')
    assert.equal(row.path, 'main.c')
    assert.deepEqual(row.preview, { ...change, mode: 'write' })
  }
  assert.equal(await readFile(path.join(f.repositories[0].source_path, 'main.c'), 'utf8'), original)
  const directory = await service.directory(f.dataRoot, f.run.run_id, task.id)
  await service.save(directory, ready)
  const disk = JSON.parse(await readFile(path.join(directory, 'task.json'), 'utf8'))
  assert.doesNotMatch(JSON.stringify(disk.activity), /preview|strchr|forged/)
  assert.doesNotMatch(JSON.stringify(await service.listWorkspace(f.dataRoot, { overview: true })), /preview|strchr|forged/)
  assert.deepEqual(preview(await inspect()), preview(ready))
  const again = await service.revalidate(f.dataRoot, f.run.run_id, task.id)
  const boundary = again.activity.findLastIndex(row => row.message === '重新验收补丁')
  assert.ok(boundary >= 0)
  assert.equal(preview(again).length, 1)
  assert.ok(again.activity.findIndex(row => row.preview) > boundary)
  disk.activity.find(row => row.message === '写入补丁').preview = { before: ['forged'] }
  disk.repositories[0].diff_sha256 = 'incorrect'
  await writeFile(path.join(directory, 'task.json'), JSON.stringify(disk))
  assert.deepEqual(preview(await inspect()), [])
}

test('patch preview limits replay to three distinct files and never crosses revalidation', async t => {
  const f = await fixture(t)
  const files = ['alpha.h', 'beta.h', 'gamma.h']
  const service = new FaultInjectionService({
    generate: async ({ record }) => makeResult(record, [
      ...generated(record).edits,
      ...files.map((file, index) => ({ repo_id: 'target', path: file, before: null, after: 'int value_' + index + ' = 0;\n' })),
    ]),
  })
  t.after(() => service.dispose())
  const task = await service.start(f)
  await wait(service)
  const read = () => service.read(f.dataRoot, f.run.run_id, task.id)
  const ready = await read()
  assert.equal(ready.status, 'ready', ready.error)
  const previews = async () => (await read()).activity.filter(row => row.preview)
  assert.deepEqual((await previews()).map(row => row.path), files)
  assert.deepEqual((await previews()).map(row => row.preview.after[0]), files.map((_, i) => 'int value_' + i + ' = 0;'))
  const directory = await service.directory(f.dataRoot, f.run.run_id, task.id)
  const at = new Date().toISOString()
  ready.activity.push({ at, phase: 'validating', state: 'failed', message: '核对补丁原文', repo_id: 'target', path: files[2] })
  await service.save(directory, ready)
  assert.deepEqual((await previews()).map(row => row.path), files.slice(0, 2))
  ready.activity.push({ at, phase: 'validating', state: 'info', message: '重新验收补丁' })
  await service.save(directory, ready)
  assert.deepEqual(await previews(), [])
})

test('patch preview uses bounded exact changes and suppresses sensitive or ambiguous patches', () => {
  const change = replacementPreview('src/queue.c', 'init();\r\n  return 0;\r\n', 'init();\r\n  return -1;\r\n', false)
  assert.deepEqual(change, { line: 2, before: ['  return 0;'], after: ['  return -1;'], mode: 'check' })
  const patch = ['diff --git a/src/queue.c b/src/queue.c', 'index 00..11 100644', '--- a/src/queue.c', '+++ b/src/queue.c',
    '@@ -1,2 +1,2 @@', ' init();', '-  return 0;', '+  return -1;'].join('\n')
  assert.deepEqual(patchPreview('src/queue.c', patch), { ...change, mode: 'write' })
  assert.equal(patchPreview('other.c', patch), undefined)
  assert.equal(patchPreview('src/queue.c', patch + '\n' + patch), undefined)
  assert.equal(patchPreview('src/queue.c', patch + 'x'.repeat(300000)), undefined)
  for (const file of ['../secret.c', 'config/api_keys.h', 'src/auth.c', 'src/.env.js', 'secrets.ini', '/source.c']) {
    assert.equal(replacementPreview(file, 'return 0;', 'return 1;', false), undefined)
  }
  for (const line of ['password = 123456;', 'token = abc;', 'return getenv("PANGEA_FI");',
    '/* user prompt */', 'return 0; /* comment */', 'return private_key;', 'printf("hit:A");', 'return \u202e;', 'x'.repeat(140) + '();']) {
    assert.equal(replacementPreview('src/queue.c', 'return 0;', line, false), undefined)
    assert.equal(patchPreview('src/queue.c', patch.replace('  return -1;', line)), undefined)
  }
  const insert = replacementPreview('src/queue.c', '', 'f();\ng();\nh();\nj();', true)
  assert.deepEqual(insert, { line: 1, before: [], after: ['f();', 'g();', 'h();'], mode: 'preflight', truncated: true })
})

test('task and build activity exposes live file work, persists receipts and stays out of overview', async t => {
  const f = await fixture(t)
  const gate = () => ({ entered: Promise.withResolvers(), release: Promise.withResolvers() })
  const tool = gate(), checking = gate(), composing = gate()
  let current = checking
  const pause = async point => {
    point.entered.resolve(true)
    await point.release.promise
  }
  const service = new FaultInjectionService({
    generate: async ({ record, onActivity }) => {
      const read = { phase: 'generating', repo_id: 'target', message: '读取源码', state: 'done' }
      const saved = saves.mock.callCount()
      for (let i = 0; i < 100; i++) onActivity({ ...read, path: 'src/file-' + i + '.c' })
      onActivity({ ...read, message: 'private-value' })
      onActivity({ ...read, path: '../private-value' })
      onActivity({ ...read, path: '/private-value' })
      onActivity({ ...read, path: 'C:\\private-value' })
      onActivity({ ...read, path: '.env.private-value' })
      onActivity({ ...read, repo_id: undefined, path: 'private-value' })
      onActivity({ ...read, repo_id: 'unknown', path: 'private-value' })
      onActivity({ ...read, path: 'src/other.c', state: 'failed', error: 'private-value' })
      for (let i = 0; i < 5; i++) onActivity({ ...read, path: 'main.c', state: 'running' })
      assert.equal(saves.mock.callCount(), saved)
      await pause(tool)
      onActivity({ ...read, path: 'main.c' })
      return generated(record)
    },
    git: async (cwd, args, signal) => {
      if (args[0] === 'check-attr' && args.at(-1) === 'main.c') await pause(current)
      return injectionGit(cwd, args, signal)
    },
  })
  const saves = t.mock.method(service, 'save')
  t.after(async () => {
    for (const point of [tool, checking, composing]) point.release.resolve()
    await service.dispose()
  })
  const task = await service.start(f)
  const detail = () => service.read(f.dataRoot, f.run.run_id, task.id)
  const overview = async () => (await service.listWorkspace(f.dataRoot, { overview: true })).tasks[0]
  const enter = async point => assert.equal(await Promise.race([point.entered.promise, wait(service)]), true)
  await enter(tool)
  const live = await detail()
  assert.equal(live.activity.length, 80)
  assert.equal(live.activity.filter(row => row.state === 'running').length, 1)
  assert.equal(live.activity.at(-1).path, 'main.c')
  assert.equal(live.activity.at(-2).error, '工具执行失败')
  assert.doesNotMatch(JSON.stringify(live.activity), /private-value/)
  assert.equal((await overview()).activity, undefined)
  tool.release.resolve()
  await enter(checking)
  const check = (await detail()).activity.at(-1)
  assert.deepEqual(check, {
    at: new Date(check.at).toISOString(), phase: 'validating', state: 'running', message: '检查文件属性',
    repo_id: 'target', path: 'main.c',
  })
  assert.equal(live.activity.at(-1).state, 'running', 'earlier snapshots remain immutable')
  checking.release.resolve()
  await wait(service)
  const ready = await detail()
  assert.equal(ready.status, 'ready', ready.error)
  assert.ok(ready.activity.some(row => row.message === '写入补丁' && row.path === 'main.c' && row.state === 'done'))
  assert.equal(ready.activity.at(-1).message, '验收补丁')
  assert.doesNotMatch(JSON.stringify(ready.activity), /private-value|PANGEA_FI|git diff/)
  current = composing
  const build = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }], background: true })
  await enter(composing)
  const snapshot = await detail()
  assert.deepEqual(snapshot.activity, ready.activity)
  const attempt = snapshot.latest_attempt
  assert.equal(attempt.activity.at(-1).phase, 'composing')
  assert.equal(attempt.activity.at(-1).path, 'main.c')
  assert.equal(attempt.activity.at(-1).state, 'running')
  assert.deepEqual(attempt.activity, (await service.readBuild(f.dataRoot, build.id)).activity)
  assert.equal((await overview()).latest_attempt.activity, undefined)
  composing.release.resolve()
  await wait(service)
  const saved = await service.readBuild(f.dataRoot, build.id)
  assert.equal(saved.status, 'pushed', saved.error)
  assert.ok(saved.activity.some(row => row.message === '写入补丁' && row.path === 'main.c' && row.state === 'done'))
  assert.ok(saved.activity.some(row => row.message === '推送个人分支' && row.repo_id === 'target' && row.state === 'done'))
  assert.deepEqual(saved.activity, (await detail()).latest_attempt.activity)
  assert.equal((await overview()).latest_attempt.activity, undefined)
})

test('background build returns while blocked, can stop via cancelBuild, and resumes the exact synthesized commit', async t => {
  const f = await fixture(t); let block = true, started
  const began = new Promise(resolve => { started = resolve })
  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
    git: async (cwd, args, signal) => {
      if (args[0] === 'push' && block) {
        started()
        await new Promise((resolve, reject) => {
          if (signal.aborted) reject(signal.reason)
          else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      }
      return injectionGit(cwd, args, signal)
    },
  })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const accepted = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: task.id }], background: true })
  assert.ok(['composing', 'pushing'].includes(accepted.status))
  await began
  const { latest_attempt } = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(latest_attempt.status, 'pushing')
  assert.equal(latest_attempt.branch, 'personal')
  assert.equal(latest_attempt.repository_count, 1)
  assert.equal(latest_attempt.pushed_count, 0)
  assert.equal(latest_attempt.activity.at(-1).state, 'running')
  assert.equal(latest_attempt.activity.at(-1).message, '推送个人分支')
  assert.equal(latest_attempt.activity.at(-1).repo_id, 'target')
  const stopped = await service.cancelBuild(f.dataRoot, accepted.id)
  assert.equal(stopped.status, 'cancelled'); assert.match(stopped.error, /已停止/)
  assert.equal(stopped.activity.at(-1).state, 'stopped')
  assert.equal(stopped.activity.at(-1).error, '推送结果待确认')
  const stoppedAttempt = (await service.listWorkspace(f.dataRoot, { overview: true })).tasks[0].latest_attempt
  assert.equal(stoppedAttempt.failure_phase, 'pushing')
  assert.equal(stoppedAttempt.failure_reason, '推送结果待确认')
  block = false
  const resumed = await service.build(f.dataRoot, { build_id: accepted.id })
  assert.equal(resumed.status, 'pushed', resumed.error)
  const resumedAttempt = (await service.read(f.dataRoot, f.run.run_id, task.id)).latest_attempt
  assert.equal(resumedAttempt.pushed_count, 1)
  assert.equal(resumedAttempt.failure_reason, undefined)
  assert.ok(!resumedAttempt.activity.some(row => row.state === 'stopped'))
  assert.equal(resumed.repositories[0].commit, stopped.repositories[0].commit)
})

test('queued build can be cancelled without waiting for the branch owner', async t => {
  const f = await fixture(t)
  let release, began
  const held = new Promise(resolve => { release = resolve }), started = new Promise(resolve => { began = resolve })
  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
    git: async (cwd, args, signal) => {
      if (args[0] === 'push' && args[1] === 'origin') { began(); await held }
      return injectionGit(cwd, args, signal)
    },
  })
  t.after(() => service.dispose())
  const a = await service.start(f), b = await service.start(f); await wait(service)
  const buildA = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: a.id }], background: true })
  await started
  const buildB = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: b.id }], background: true })
  let timer
  try {
    const cancelled = await Promise.race([
      service.cancelBuild(f.dataRoot, buildB.id),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('queued cancelBuild blocked behind owner')), 1500) }),
    ])
    assert.equal(cancelled.status, 'cancelled')
    assert.equal((await service.readBuild(f.dataRoot, buildA.id)).status, 'pushing')
  } finally { clearTimeout(timer); release(); await wait(service) }
})

test('retry preserves captured cases and resolved baseline in a new task', async t => {
  const f = await fixture(t); let fail = true
  const service = new FaultInjectionService({ generate: async ({ record }) => { if (fail) throw Error('model failed'); return generated(record) } })
  t.after(() => service.dispose())
  const first = await service.start(f); await wait(service)
  fail = false
  const retry = await service.retry(f.dataRoot, f.run.run_id, first.id, f.root); await wait(service)
  const ready = await service.read(f.dataRoot, f.run.run_id, retry.id)
  assert.equal(ready.status, 'ready'); assert.notEqual(first.id, retry.id)
  assert.equal(first.activity.at(-1).state, 'failed')
  assert.ok(!ready.activity.some(row => row.state === 'failed'))
  assert.deepEqual(ready.case_keys, first.case_keys)
  assert.equal(ready.repositories[0].base_commit, first.repositories[0].base_commit)
  assert.equal((await service.read(f.dataRoot, f.run.run_id, first.id)).status, 'failed')
})

test('generation budget follows plugin defaults, explicit task overrides and partial retries', async t => {
  const f = await fixture(t)
  const calls = []
  const service = new FaultInjectionService({
    budget: { softToolCalls: 45, hardDurationMs: 70 * 60_000 },
    generate: async ({ record, prompt, budget }) => {
      calls.push({ budget, prompt })
      return generated(record)
    },
  })
  t.after(() => service.dispose())
  const defaults = await service.defaults(f.dataRoot, f.run)
  assert.equal(defaults.budget_auto_tools, false)
  assert.equal(defaults.budget_defaults.softToolCalls, 45)
  assert.equal(defaults.budget_defaults.hardDurationMs, 70 * 60_000)
  for (const budget of [{ softToolCalls: 0 }, { pollMs: 1 }, { softDurationMs: 70 * 60_000 }]) {
    await assert.rejects(service.start({ ...f, input: { ...f.input, budget } }), { statusCode: 400 })
  }
  assert.equal(service.active.size, 0)
  assert.equal(calls.length, 0)

  const budget = { softDurationMs: 31 * 60_000 }
  const first = await service.start({ ...f, input: { ...f.input, budget } })
  await wait(service)
  assert.deepEqual((await service.read(f.dataRoot, f.run.run_id, first.id)).budget, budget)
  assert.deepEqual(calls[0].budget, budget)
  assert.match(calls[0].prompt, /45 次只读工具调用/)
  const second = await service.retry(f.dataRoot, f.run.run_id, first.id, f.root, { budget: { softToolCalls: 51 } })
  await wait(service)
  const third = await service.retry(f.dataRoot, f.run.run_id, second.id, f.root)
  await wait(service)
  for (const call of calls.slice(1)) {
    assert.deepEqual(call.budget, { ...budget, softToolCalls: 51 })
    assert.match(call.prompt, /51 次只读工具调用/)
  }
  assert.equal(calls.length, 3)
  assert.equal((await service.read(f.dataRoot, f.run.run_id, third.id)).status, 'ready')
  await assert.rejects(service.retry(f.dataRoot, f.run.run_id, third.id, f.root, { budget: { hardDurationMs: 30 * 60_000 } }), { statusCode: 400 })
})

test('draft-only failure preserves executor diagnostics on disk without exposing a reusable result', async t => {
  const f = await fixture(t)
  const diagnostic = { kind: 'process_exit', exit_code: 1, stderr_tail: 'spawn clangd.exe ENOENT' }
  const fallback = { kind: 'connection', session_error: 'ConnectionRefused' }
  const prompts = []
  const service = new FaultInjectionService({
    generate: async ({ scratchDirectory, prompt, onTelemetry }) => {
      prompts.push(prompt)
      await writeFile(path.join(scratchDirectory, 'result.draft.json'), JSON.stringify({ edits: [] }))
      await onTelemetry({ diagnostic: fallback })
      if (prompts.length === 1) throw Object.assign(new Error('执行器进程已退出（exitCode=1）'), { diagnostic, stderr: 'secondary stderr' })
      throw new Error('执行器连接失败')
    },
  })
  t.after(() => service.dispose())
  const defaults = await service.defaults(f.dataRoot, f.run)
  assert.equal(defaults.budget_auto_tools, true)
  const task = await service.start(f)
  await wait(service)
  const dir = await service.directory(f.dataRoot, f.run.run_id, task.id)
  const saved = JSON.parse(await readFile(path.join(dir, 'task.json'), 'utf8'))
  assert.equal(saved.status, 'failed')
  assert.equal(saved.failure_phase, 'generating')
  assert.equal(saved.error, '执行器进程已退出（exitCode=1）')
  assert.deepEqual(saved.diagnostic, diagnostic)
  assert.equal((await service.read(f.dataRoot, f.run.run_id, task.id)).result_saved, false)
  assert.ok(prompts[0].includes(`${defaults.budget_defaults.softToolCalls + 8} 次只读工具调用`))
  assert.match(prompts[0], /generation\/result\.draft\.json.*草稿不能作为最终交付.*generation\/result\.json/)
  const retry = await service.retry(f.dataRoot, f.run.run_id, task.id, f.root)
  await wait(service)
  const failed = await service.read(f.dataRoot, f.run.run_id, retry.id)
  assert.deepEqual(failed.diagnostic, fallback)
  assert.equal(failed.error, '执行器连接失败')
})

test('ACP delivery failure persists redacted executor evidence in task.json without misclassifying a missing result', async t => {
  const f = await fixture(t)
  await mkdir(path.join(f.root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(f.root, '.agents', 'pangea', 'dsh.md'), '# fixture')
  // Keep the actual model-catalogue probe's launch log inside this fixture.
  const home = process.env.DSH_HOME
  process.env.DSH_HOME = path.join(f.root, 'dsh')
  t.after(() => { if (home === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = home })
  const ok = value => ({ result: { ok: true, value } })
  const provider = { discoverModels: async () => ({ models: [{ id: f.input.agent_model }] }) }
  let launches = 0
  const runtime = {
    agents: { get: () => ({ session: { header: { cwd: f.root } } }) },
    apiProxy: { sessions: { create: async () => ok({ sessionId: 'owner' }), rename: async () => ok({}) } },
    subagents: {
      getProvider: () => provider,
      start: async (_, { onSessionEvent }) => {
        const crash = ++launches === 1
        if (crash) onSessionEvent({ type: 'session.error', properties: {
          error: { message: 'ConnectionRefused api_key="private-session-key"' },
        } })
        onSessionEvent({ type: 'turn_end', stop_reason: 'completed', protocol_stop_reason: 'end_turn' })
        if (crash) onSessionEvent({ type: 'process_exit', exit_code: 2 })
        return {
          id: 'worker', remoteSessionId: 'remote-fixture',
          result: Promise.resolve({ stopReason: 'completed', protocolStopReason: 'end_turn' }),
          readDiagnostics: () => crash ? {
            stderrSummary: 'uncaughtException: spawn clangd.exe ENOENT\nAuthorization: Bearer private-stderr-token',
          } : {},
          dispose: async () => {},
        }
      },
    },
  }
  const service = new FaultInjectionService({ generate: createInjectionGenerator(runtime) })
  t.after(() => service.dispose())
  const run = async () => {
    const task = await service.start({ ...f, cwd: f.root })
    await wait(service)
    const directory = await service.directory(f.dataRoot, f.run.run_id, task.id)
    const raw = await readFile(path.join(directory, 'task.json'), 'utf8')
    assert.doesNotMatch(raw, /private-session-key|private-stderr-token/)
    const saved = JSON.parse(raw)
    assert.equal(saved.status, 'failed')
    assert.equal(saved.failure_phase, 'generating')
    assert.equal(saved.telemetry?.stop_reason, 'completed', saved.error)
    assert.equal(saved.result_saved, false)
    return saved
  }
  const crashed = await run()
  assert.equal(crashed.diagnostic?.kind, 'process_exit', crashed.error)
  assert.equal(crashed.diagnostic.exit_code, 2)
  assert.match(crashed.diagnostic.session_error, /ConnectionRefused/)
  assert.match(crashed.diagnostic.stderr_tail, /spawn clangd.exe ENOENT/)
  assert.match(crashed.error, /exitCode=2/)
  const missing = await run()
  assert.equal(missing.diagnostic, null)
  assert.match(missing.error, /未交付.*remote-fixture/)
  assert.doesNotMatch(missing.error, /进程已退出|ConnectionRefused|clangd|exitCode/)
})

test('defaults use the selected Run frozen model contract, with legacy progress fallback', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fi-defaults-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = path.join(root, 'runs', 'selected', 'inputs'); await mkdir(dir, { recursive: true })
  const service = new FaultInjectionService(), run = { run_id: 'selected' }
  await writeFile(path.join(dir, '..', 'progress.json'), JSON.stringify({ model_settings: { provider: 'legacy' }, model_id: 'legacy-model' }))
  assert.equal((await service.defaults(root, run)).provider_id, 'legacy')
  await writeFile(path.join(dir, 'task-contract.json'), JSON.stringify({ model_settings: { provider: 'pangea-opencode' }, model_id: 'contract-model' }))
  const defaults = await service.defaults(root, run)
  assert.equal(defaults.provider_id, 'pangea-opencode'); assert.equal(defaults.agent_model, 'contract-model')
  assert.equal((await service.defaults(root, { run_id: 'other' })).provider_id, '')
})

test('a terminal publication racing a read is not reported as interrupted', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fi-read-race-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const service = new FaultInjectionService(), record = { id: 'task', run_id: 'run', status: 'generating' }
  const dir = await service.directory(root, 'run', 'task'); await service.save(dir, record)
  let completed = false
  t.mock.method(service.active, 'has', () => {
    if (!completed) {
      completed = true
      writeFileSync(path.join(dir, 'task.json'), JSON.stringify({ ...record, status: 'ready' }))
    }
    return false
  })
  assert.equal((await service.read(root, 'run', 'task')).status, 'ready')
  await service.save(dir, record)
  assert.equal((await service.read(root, 'run', 'task')).status, 'interrupted')
})

test('injection timeline uses the latest attempt without copying diagnostics or moving older receipts', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fi-progress-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const service = new FaultInjectionService()
  const taskDir = await service.directory(root, 'r', 't')
  const secret = 'private-fi-progress-detail'
  const overview = async () => (await service.listWorkspace(root, { overview: true })).tasks[0]
  const detail = () => service.read(root, 'r', 't')
  await service.save(taskDir, {
    id: 't', run_id: 'r', status: 'failed', failure_phase: 'generating', error: secret,
    diagnostic: { kind: 'connection', session_error: secret }, telemetry: { repair_error: secret },
  })
  assert.equal((await overview()).failure_reason, '执行器连接失败')
  assert.doesNotMatch(JSON.stringify(await overview()), /private-fi-progress-detail/)
  await service.save(taskDir, { id: 't', run_id: 'r', status: 'preparing' })
  assert.equal((await overview()).failure_phase, 'preparing')
  await service.save(taskDir, { id: 't', run_id: 'r', status: 'ready', result_saved: true })
  const saveBuild = async (id, status, created_at, props) => writeFile(
    path.join(await service.buildDirectory(root, id), 'build.json'),
    JSON.stringify({ id, status, items: [{ run_id: 'r', task_id: 't' }], created_at, ...props }))
  await saveBuild('released', 'pushed', '2026-10-02')
  await saveBuild('retry', 'failed', '2026-10-01', {
    updated_at: '2026-10-03', error: secret, pipeline_url: secret, failure_phase: secret, failure_kind: secret,
    repositories: [{ source_path: secret, remote_url: secret, remote_branch: 'personal', pushed: true }, { pushed: false }],
  })
  const row = await overview()
  assert.doesNotMatch(JSON.stringify(row), /private-fi-progress-detail/)
  assert.equal(row.latest_attempt.failure_phase, undefined)
  assert.equal(row.latest_attempt.pushed_count, 1)
  assert.equal(row.latest_attempt.repository_count, 2)
  assert.equal(row.latest_attempt.branch, 'personal')
  assert.equal(row.latest_attempt.build_id, 'retry')
  assert.deepEqual((await detail()).latest_attempt, row.latest_attempt)
  assert.equal((await detail()).latest_pushed_build.build_id, 'released')
  await service.save(taskDir, await detail())
  assert.equal(JSON.parse(await readFile(path.join(taskDir, 'task.json'), 'utf8')).latest_attempt, undefined)
  const repositories = [{ repo_id: 'api', pushed: true }, { repo_id: 'io', pushed: false }]
  await saveBuild('retry', 'failed', '2026-10-01', {
    updated_at: '2026-10-04', repositories, failure_repository: 'io', failure_kind: 'rejected', failure_phase: 'pushing',
  })
  assert.equal((await overview()).latest_attempt.failure_repository, 'io')
  assert.equal((await detail()).latest_attempt.failure_reason, '远端拒绝了本次推送')
  await saveBuild('retry', 'composing', '2026-10-01', { updated_at: '2026-10-04',
    activity: [{ at: new Date().toISOString(), phase: 'composing', state: 'running', message: '合成补丁' }] })
  assert.equal((await detail()).latest_attempt.failure_phase, 'composing')
  assert.equal((await detail()).latest_attempt.activity.at(-1).state, 'info')
  const key = service.buildKey(root, 'retry')
  service.active.set(key, { status: 'composing' })
  try {
    for (const get of [overview, detail]) {
      const active = await get()
      assert.equal(active.latest_attempt.status, 'composing')
      assert.equal(active.latest_attempt.failure_phase, undefined)
      assert.equal(active.latest_attempt.failure_reason, undefined)
      assert.equal(active.latest_build.build_id, 'released')
    }
    await saveBuild('retry', 'pushing', '2026-10-01', { repositories, current_repository: 'io' })
    assert.equal((await overview()).latest_attempt.current_repository, 'io')
    assert.equal((await detail()).latest_attempt.failure_repository, undefined)
  } finally { service.active.delete(key) }
})

test('initial publication is already owned while another request reads it', async t => {
  const f = await fixture(t)
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  let published, release
  const visible = new Promise(resolve => { published = resolve })
  const held = new Promise(resolve => { release = resolve })
  const save = service.save.bind(service)
  t.mock.method(service, 'save', async (directory, record) => {
    await save(directory, record)
    if (record.status === 'preparing' && !record.repositories.length) { published(record.id); await held }
  })
  const start = service.start({ ...f, cwd: f.root })
  const taskId = await visible
  try { assert.equal((await service.read(f.dataRoot, f.run.run_id, taskId)).status, 'preparing') }
  finally { release(); await start; await wait(service) }
})

test('source preparation failure records its phase and never starts the generator', async t => {
  const f = await fixture(t)
  let generatedCount = 0
  const service = new FaultInjectionService({ generate: async () => { generatedCount++ }, git: async (cwd, args, signal) => {
    if (args[0] === 'checkout') throw new Error('error: unable to create file nested/header.h: Filename too long')
    return injectionGit(cwd, args, signal)
  } })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const failed = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.failure_phase, 'preparing')
  assert.equal(failed.activity.at(-1).state, 'failed')
  assert.equal(failed.activity.at(-1).repo_id, 'target')
  assert.doesNotMatch(JSON.stringify(failed.activity), /nested|Filename too long/)
  assert.match(failed.error, /Filename too long/)
  assert.equal(generatedCount, 0)
  assert.equal(await injectionGit(f.repositories[0].source_path, ['status', '--porcelain']), '')
})

test('dirty and linked original does not block generation or build, and uncommitted edits are preserved untouched', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  // Create both an untracked file and uncommitted tracked modification on main.c!
  await writeFile(path.join(source, 'local-only.txt'), 'original workspace draft')
  const dirtyMain = original + '// developer unsaved local edit\n'
  await writeFile(path.join(source, 'main.c'), dirtyMain)
  f.input.repositories[0].linked = true
  let captured
  const service = new FaultInjectionService({ generate: async ({ record, prompt }) => {
    captured = record
    assert.match(prompt, /分析基线与本次基线不同则重新定位/)
    return generated(record)
  } })
  t.after(() => service.dispose())
  const task = await service.start(f); await wait(service)
  const ready = await service.read(f.dataRoot, f.run.run_id, task.id)
  assert.equal(ready.status, 'ready', ready.error)
  assert.equal(captured.source_repositories[0].working_tree_dirty, true)
  await assert.rejects(readFile(path.join(ready.repositories[0].path, 'local-only.txt')), { code: 'ENOENT' })

  const built = await service.build(f.dataRoot, { items: [{ run_id: f.run.run_id, task_id: ready.id }] })
  assert.equal(built.status, 'pushed', built.error)
  assert.equal(await readFile(path.join(source, 'local-only.txt'), 'utf8'), 'original workspace draft')
  assert.equal(await readFile(path.join(source, 'main.c'), 'utf8'), dirtyMain)
})

test('new task records advisory notice for missing safety contract instead of failing and allows pre-push verification recording', async t => {
  const f = await fixture(t)
  const service = new FaultInjectionService({ generate: async ({ record }) => {
    assert.equal(record.generation_contract_version, 3)
    const result = generated(record)
    delete result.profiles[0].safety.cleanup
    return result
  } })
  t.after(() => service.dispose())
  const started = await service.start({ ...f, cwd: f.root })
  await wait(service)
  const ready = await service.read(f.dataRoot, f.run.run_id, started.id)
  assert.equal(ready.status, 'ready', ready.error)
  assert.ok(Array.isArray(ready.notices) && ready.notices.some(n => /安全清理提醒/.test(n)))
  const saved = await service.resolveSavedResultFile(await service.directory(f.dataRoot, f.run.run_id, started.id))
  assert.ok(saved)
  assert.ok(JSON.parse(await readFile(saved, 'utf8')).edits.length)

  // Manual verification recording works even before pushing a build
  const verified = await service.recordVerification(f.dataRoot, f.run.run_id, started.id, {
    verification: { case_key: ready.case_keys[0], result: 'passed', hits: 'A=1', notes: 'local debug verification' },
  })
  assert.equal(verified.verification.length, 1)
  assert.equal(verified.verification[0].result, 'passed')
})

test('restore_baseline build clears injected changes on remote personal branch without touching analysis directory', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  const remote = f.repositories[0].remote_path
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())

  // Push one injected build first
  const task = await service.start(f); await wait(service)
  const injectedBuild = await service.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: task.id }],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(injectedBuild.status, 'pushed', injectedBuild.error)
  assert.match(await injectionGit(remote, ['show', 'refs/heads/personal:main.c']), /hit:A queue_failed/)

  // Invalid restore_baseline payloads are rejected
  await assert.rejects(
    service.build(f.dataRoot, { restore_baseline: true, repo_ids: ['target'], items: [{ run_id: f.run.run_id, task_id: task.id }] }),
    /恢复干净基线模式不能同时包含打桩任务/,
  )
  await assert.rejects(
    service.build(f.dataRoot, { restore_baseline: true, repo_ids: [] }),
    /请选择需要恢复干净基线的目标仓库/,
  )

  // Restore clean baseline through build pipeline (BOM-free gate template, no local checkout change)
  const restored = await service.build(f.dataRoot, {
    restore_baseline: true,
    repo_ids: ['target'],
    commit_config: { mode: 'template', issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(restored.status, 'pushed', restored.error)
  assert.equal(restored.restore_baseline, true)
  assert.deepEqual(restored.items, [])
  assert.equal(restored.repositories[0].push_result, 'confirmed')
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal^{tree}']), await injectionGit(source, ['rev-parse', 'main^{tree}']))
  assert.equal(await injectionGit(remote, ['show', 'refs/heads/personal:main.c']), original.trimEnd())

  const commitMsg = await injectionGit(remote, ['log', '-1', '--format=%B', 'refs/heads/personal'])
  assert.equal(commitMsg, '【问题单号/AR/STORY/CR】：DTS2026111111059\n【修改人】：h00600350\n【审核人】：h00600350\n【修改说明】：恢复干净基线（清空打桩）')

  // Analysis directory remains untouched on main
  assert.equal(await injectionGit(source, ['branch', '--show-current']), 'main')
  assert.equal(await injectionGit(source, ['status', '--porcelain']), '')

  // Restore commit is not flagged as a historical fault-injection commit
  const recorded = await service.collectRecordedInjectionCommits(f.dataRoot, 'target')
  assert.ok(!recorded.some(item => item.commit === restored.repositories[0].commit))

  // Second restore is idempotent (unchanged, no extra commit)
  const again = await service.build(f.dataRoot, {
    restore_baseline: true,
    repo_ids: ['target'],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(again.status, 'pushed', again.error)
  assert.equal(again.repositories[0].push_result, 'unchanged')
  assert.equal(again.repositories[0].commit, restored.repositories[0].commit)

  // F1: Building a fault-injection task AFTER restore_baseline must NOT trigger false REMOTE_BRANCH_DIVERGED
  const rebuiltAfterRestore = await service.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: task.id }],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(rebuiltAfterRestore.status, 'pushed', rebuiltAfterRestore.error)
  assert.equal(rebuiltAfterRestore.error_code, undefined)

  // F7: Branch locks must live under dataRoot/.pangea/locks, never inside user repo .git
  const gitEntries = await readdir(path.join(source, '.git'))
  assert.ok(!gitEntries.some(name => name.startsWith('pangea-injection-') && name.endsWith('.lock')))
})

test('WP1.3: multi-task build three-way merges overlapping CMakeLists.txt appends and still blocks true semantic line conflicts', async t => {
  const f = await fixture(t)
  const source = f.repositories[0].source_path
  const remote = f.repositories[0].remote_path
  await writeFile(path.join(source, 'CMakeLists.txt'), 'add_library(core STATIC\n  main.c\n)\n')
  await injectionGit(source, ['add', 'CMakeLists.txt'])
  await injectionGit(source, ['commit', '-m', 'add cmake'])
  await injectionGit(source, ['push', 'origin', 'HEAD:refs/heads/main', 'HEAD:refs/heads/personal'])
  const head = await injectionGit(source, ['rev-parse', 'HEAD'])
  f.repositories[0].git.commit = head
  f.repositories[0].base_ref = head

  const makeService = (editsFactory, pointId) => new FaultInjectionService({
    generate: async ({ record }) => makeResult(record, editsFactory(), pointId),
  })

  const svcA = makeService(() => [
    { repo_id: 'target', path: 'stub_a.c', before: null, after: 'const char *m_a = "PANGEA_FI";\n' },
    { repo_id: 'target', path: 'CMakeLists.txt', before: 'add_library(core STATIC\n  main.c\n)\n', after: 'add_library(core STATIC\n  main.c\n  stub_a.c\n)\n' },
  ], 'A')
  const svcB = makeService(() => [
    { repo_id: 'target', path: 'stub_b.c', before: null, after: 'const char *m_b = "PANGEA_FI";\n' },
    { repo_id: 'target', path: 'CMakeLists.txt', before: 'add_library(core STATIC\n  main.c\n)\n', after: 'add_library(core STATIC\n  main.c\n  stub_b.c\n)\n' },
  ], 'B')
  t.after(() => { svcA.dispose(); svcB.dispose() })

  const taskA = await svcA.start({ ...f, cwd: f.root, input: { ...f.input, case_keys: ['unit/CASE-A'] } })
  await wait(svcA)
  const taskB = await svcB.start({ ...f, cwd: f.root, input: { ...f.input, case_keys: ['unit/CASE-B'] } })
  await wait(svcB)

  const built = await svcA.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: taskA.id }, { run_id: f.run.run_id, task_id: taskB.id }],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(built.status, 'pushed', built.error)
  const mergedCmake = await injectionGit(remote, ['show', `${built.repositories[0].commit}:CMakeLists.txt`])
  assert.match(mergedCmake, /stub_a\.c/)
  assert.match(mergedCmake, /stub_b\.c/)
  assert.match(mergedCmake, /\)\s*$/)
  assert.doesNotMatch(mergedCmake, /<<<<<<<|=======|>>>>>>>/)

  // True semantic conflict on the same existing CMake line must be blocked cleanly
  const svcConflict1 = makeService(() => [
    { repo_id: 'target', path: 'CMakeLists.txt', before: 'add_library(core STATIC', after: 'add_library(core SHARED' },
  ], 'C1')
  const svcConflict2 = makeService(() => [
    { repo_id: 'target', path: 'CMakeLists.txt', before: 'add_library(core STATIC', after: 'add_library(core OBJECT' },
  ], 'C2')
  t.after(() => { svcConflict1.dispose(); svcConflict2.dispose() })
  const taskC1 = await svcConflict1.start({ ...f, cwd: f.root, input: { ...f.input, case_keys: ['unit/CASE-A'] } })
  await wait(svcConflict1)
  const taskC2 = await svcConflict2.start({ ...f, cwd: f.root, input: { ...f.input, case_keys: ['unit/CASE-B'] } })
  await wait(svcConflict2)
  const conflictBuild = await svcConflict1.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: taskC1.id }, { run_id: f.run.run_id, task_id: taskC2.id }],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(conflictBuild.status, 'failed')
  assert.match(conflictBuild.error, /行级冲突.*CMakeLists\.txt/)
  assert.equal(conflictBuild.activity.at(-1).conflict_line, 1)
  assert.ok(!built.activity.some(row => row.conflict_line))
})

test('WP1.4: build fast-forward pushes directly onto remote personal branch even when remote has other commits', async t => {
  const f = await fixture(t)
  const remote = f.repositories[0].remote_path
  const tempClone = path.join(f.root, 'dev-clone')
  await injectionGit(f.root, ['clone', '--branch', 'personal', remote, tempClone])
  await injectionGit(tempClone, ['config', 'user.name', 'Dev'])
  await injectionGit(tempClone, ['config', 'user.email', 'dev@local'])
  await writeFile(path.join(tempClone, 'feature.txt'), 'unmerged feature work\n')
  await injectionGit(tempClone, ['add', 'feature.txt'])
  await injectionGit(tempClone, ['commit', '-m', 'feat: manual unmerged dev work'])
  await injectionGit(tempClone, ['push', 'origin', 'HEAD:refs/heads/personal'])
  const manualHead = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])

  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
  })
  t.after(() => service.dispose())
  const task = await service.start({ ...f, cwd: f.root })
  await wait(service)

  const pushed = await service.build(f.dataRoot, {
    items: [{ run_id: f.run.run_id, task_id: task.id }],
    commit_config: { issue: 'DTS2026111111059', author: 'h00600350', reviewer: 'h00600350' },
  })
  assert.equal(pushed.status, 'pushed', pushed.error)
  const newHead = await injectionGit(remote, ['rev-parse', 'refs/heads/personal'])
  assert.notEqual(newHead, manualHead)
  assert.equal(await injectionGit(remote, ['merge-base', manualHead, newHead]), manualHead)
  assert.equal(await injectionGit(remote, ['show', 'refs/heads/personal:feature.txt']), 'unmerged feature work')
})

// Simulate another developer, leaving all branch refs (including remote tracking refs)
// in the analysis checkout unchanged.
async function publishFiles(f, branch, files, from = branch) {
  const work = await mkdtemp(path.join(f.root, 'dev-'))
  await injectionGit(work, ['clone', '-q', '-b', from, f.repositories[0].remote_path, '.'])
  for (const [name, content] of Object.entries(files)) await writeFile(path.join(work, name), content)
  await injectionGit(work, ['add', '--', ...Object.keys(files)])
  await injectionGit(work, ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.test', 'commit', '-m', 'developer update'])
  await injectionGit(work, ['push', 'origin', 'HEAD:refs/heads/' + branch])
  return injectionGit(work, ['rev-parse', 'HEAD'])
}

async function generateTask(service, f) {
  const task = await service.start(f)
  await wait(service)
  return service.read(f.dataRoot, f.run.run_id, task.id)
}

test('default master sync preserves local and remote personal commits, excludes unrelated checked-out code, and refreshes at build', async t => {
  const f = await fixture(t, { syncBranch: null })
  const { source_path: source, remote_path: remote } = f.repositories[0]
  await injectionGit(source, ['checkout', 'personal'])
  await writeFile(path.join(source, 'local.h'), '#define LOCAL 1\n')
  await injectionGit(source, ['add', 'local.h'])
  await injectionGit(source, ['commit', '-m', 'unpublished personal feature'])
  const local = await injectionGit(source, ['rev-parse', 'HEAD'])
  await injectionGit(source, ['checkout', 'main'])
  await writeFile(path.join(source, 'unrelated.h'), '#error unrelated work\n')
  await injectionGit(source, ['add', 'unrelated.h'])
  await injectionGit(source, ['commit', '-m', 'unrelated analysis work'])
  const analysis = await injectionGit(source, ['rev-parse', 'HEAD'])
  const upstream = await publishFiles(f, 'master', { 'api.h': '#define API 1\n' }, 'main')
  const personal = await publishFiles(f, 'personal', { 'remote.h': '#define REMOTE 1\n' })
  const refs = await injectionGit(source, ['show-ref'])
  let calls = 0
  const service = new FaultInjectionService({ generate: async ({ record }) => {
    calls++
    const root = record.repositories[0].path
    assert.equal((await readFile(path.join(root, 'api.h'), 'utf8')).trim(), '#define API 1')
    assert.equal((await readFile(path.join(root, 'remote.h'), 'utf8')).trim(), '#define REMOTE 1')
    assert.equal((await readFile(path.join(root, 'local.h'), 'utf8')).trim(), '#define LOCAL 1')
    await assert.rejects(readFile(path.join(root, 'unrelated.h')), { code: 'ENOENT' })
    const result = generated(record)
    result.edits[0].after = '#include "api.h"\n#include "remote.h"\n#include "local.h"\n' + instrumented
    return result
  } })
  t.after(() => service.dispose())
  const check = await service.syncRepository(f.dataRoot, 'target', { prepare: false })
  assert.equal(check.sync_branch, 'master')
  assert.equal(check.source_commit, upstream)
  assert.equal(check.personal_commit, personal)
  assert.equal(check.status, 'behind')
  assert.equal(check.behind, 1)
  const task = await generateTask(service, f)
  assert.equal(task.status, 'ready', task.error)
  assert.equal(task.repositories[0].sync_branch, 'master')
  assert.equal(task.repositories[0].analysis_commit, f.repositories[0].git.commit)
  assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), personal)

  const newest = await publishFiles(f, 'master', { 'api.h': '#define API 2\n' })
  const build = await service.build(f.dataRoot, { items: [{ run_id: task.run_id, task_id: task.id }] })
  assert.equal(build.status, 'pushed', build.error)
  assert.equal(calls, 1)
  assert.equal(await injectionGit(remote, ['rev-parse', 'master']), newest)
  assert.equal(await injectionGit(remote, ['show', 'personal:api.h']), '#define API 2')
  assert.equal(await injectionGit(remote, ['show', 'personal:local.h']), '#define LOCAL 1')
  assert.equal(await injectionGit(remote, ['show', 'personal:remote.h']), '#define REMOTE 1')
  assert.match(await injectionGit(remote, ['show', 'personal:main.c']), /hit:A queue_failed/)
  await assert.rejects(injectionGit(remote, ['cat-file', '-e', 'personal:unrelated.h']))
  for (const head of [personal, newest, local]) {
    assert.equal(await injectionGit(remote, ['merge-base', 'personal', head]), head)
  }
  assert.equal(await injectionGit(source, ['show-ref']), refs)
  assert.equal(await injectionGit(source, ['rev-parse', 'HEAD']), analysis)
  assert.equal(await injectionGit(source, ['status', '--porcelain']), '')
  // Compile the exact tree seen by the downstream build, not the generation checkout.
  await t.test('fresh clone of the pushed branch compiles with all synchronized headers and executes the injection', async t => {
    try { await exec('cc', ['--version']) } catch (error) { if (error.code !== 'ENOENT') throw error; t.skip('C compiler is unavailable'); return }
    const ci = path.join(f.root, 'ci'), binary = path.join(ci, process.platform === 'win32' ? 'sample.exe' : 'sample')
    await injectionGit(f.root, ['clone', '-q', '-b', 'personal', remote, ci])
    await exec('cc', ['main.c', '-o', binary], { cwd: ci })
    assert.equal((await exec(binary, [], { env: { ...process.env, PANGEA_FI: 'A' } })).stdout.trim(), 'hit:A queue_failed')
  })
})

test('selectable release source with manual sync blocks stale generation and stale build until re-prepared', async t => {
  const branch = 'release/team-1', target = 'users/alice'
  const f = await fixture(t, { syncBranch: branch, autoSync: false, remoteBranch: target })
  const { remote_path: remote, git } = f.repositories[0]
  const personal = await publishFiles(f, target, { 'personal.txt': 'alice\n' }, 'personal')
  await publishFiles(f, 'master', { 'api.h': '#error wrong branch\n' }, 'main')
  const sourceCommit = await publishFiles(f, branch, { 'api.h': '#define API 7\n' }, 'main')
  let calls = 0
  const service = new FaultInjectionService({ generate: async ({ record }) => { calls++; return generated(record) } })
  t.after(() => service.dispose())
  const check = await service.syncRepository(f.dataRoot, 'target', { prepare: false })
  assert.equal(check.source_commit, sourceCommit)
  assert.equal(check.personal_commit, personal)
  assert.equal(check.status, 'behind')
  const blocked = await generateTask(service, f)
  assert.equal(blocked.status, 'failed')
  assert.match(blocked.error, /同步/)
  assert.equal(calls, 0)
  const sync = await service.syncRepository(f.dataRoot, 'target', { prepare: true })
  assert.equal(sync.status, 'ready', sync.error)
  assert.equal(sync.sync_branch, branch)
  assert.equal(await injectionGit(remote, ['rev-parse', target]), personal)
  const task = await generateTask(service, f)
  assert.equal(task.status, 'ready', task.error)
  assert.equal(task.repositories[0].base_commit, sync.base_commit)
  assert.equal((await readFile(path.join(task.repositories[0].path, 'api.h'), 'utf8')).trim(), '#define API 7')

  await publishFiles(f, branch, { 'api.h': '#define API 8\n' })
  const stale = await service.build(f.dataRoot, { items: [{ run_id: task.run_id, task_id: task.id }] })
  assert.equal(stale.status, 'failed')
  assert.match(stale.error, /同步/)
  assert.equal(await injectionGit(remote, ['rev-parse', target]), personal)
  const updated = await service.syncRepository(f.dataRoot, 'target', { prepare: true })
  assert.equal(updated.status, 'ready', updated.error)
  assert.notEqual(updated.base_commit, sync.base_commit)
  const built = await service.build(f.dataRoot, { build_id: stale.id })
  assert.equal(built.status, 'pushed', built.error)
  assert.equal(await injectionGit(remote, ['show', target + ':api.h']), '#define API 8')
  assert.equal(await injectionGit(remote, ['show', target + ':personal.txt']), 'alice')
  assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), git.commit)
  assert.equal(calls, 1)
})

test('missing master never falls back to the checked-out branch or starts the generator', async t => {
  const f = await fixture(t, { syncBranch: null })
  let calls = 0
  const service = new FaultInjectionService({ generate: async () => { calls++ } })
  t.after(() => service.dispose())
  const failed = await generateTask(service, f)
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /master/)
  assert.match(failed.error, /同步来源|来源分支/)
  assert.equal(calls, 0)
})

test('a conflict between personal and source reports file names, stops generation and prevents pushes', async t => {
  const f = await fixture(t)
  const { remote_path: remote } = f.repositories[0]
  let calls = 0
  const service = new FaultInjectionService({ generate: async ({ record }) => { calls++; return generated(record) } })
  t.after(() => service.dispose())
  const task = await generateTask(service, f)
  assert.equal(task.status, 'ready', task.error)
  const personal = await publishFiles(f, 'personal', { 'api.h': '#define API 1\n' })
  const upstream = await publishFiles(f, 'main', { 'api.h': '#define API 2\n' })
  const sync = await service.syncRepository(f.dataRoot, 'target', { prepare: true })
  assert.equal(sync.status, 'conflict')
  assert.deepEqual(sync.conflicts, ['api.h'])
  const failed = await generateTask(service, f)
  assert.equal(failed.status, 'failed')
  assert.match(failed.error, /api\.h/)
  assert.equal(calls, 1)
  const built = await service.build(f.dataRoot, { items: [{ run_id: task.run_id, task_id: task.id }] })
  assert.equal(built.status, 'failed')
  assert.match(built.error, /api\.h/)
  assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), personal)
  assert.equal(await injectionGit(remote, ['rev-parse', 'main']), upstream)
})

test('a later developer change in the same file survives a fresh generation and restore, which remove only the prior injection', async t => {
  const f = await fixture(t)
  const { remote_path: remote } = f.repositories[0]
  const before = 'int step_alpha(const char *faults) {\n  return 0;\n}'
  const after = 'int step_alpha(const char *faults) {\n  if (faults) return -1; /* PANGEA_FI */\n  return 0;\n}'
  const service = new FaultInjectionService({ generate: async ({ record }) => makeResult(record, [
    { repo_id: 'target', path: 'main.c', before, after },
    { repo_id: 'target', path: 'fi_only.h', before: null, after: '#define PANGEA_FI 1\n' },
  ]) })
  t.after(() => service.dispose())
  await publishFiles(f, 'main', { 'api.h': '#define API 1\n' })
  const task = await generateTask(service, f)
  assert.equal(task.status, 'ready', task.error)
  const pushed = await service.build(f.dataRoot, { items: [{ run_id: task.run_id, task_id: task.id }] })
  assert.equal(pushed.status, 'pushed', pushed.error)
  const injected = await injectionGit(remote, ['show', 'personal:main.c'])
  assert.ok(injected.includes(after))
  assert.equal(await injectionGit(remote, ['show', 'personal:fi_only.h']), '#define PANGEA_FI 1')
  const devSuffix = '\nint personal_feature(void) { return 42; }\n'
  const manual = await publishFiles(f, 'personal', { 'main.c': injected + devSuffix, 'notes.txt': 'personal work\n' })
  const next = await generateTask(service, f)
  assert.equal(next.status, 'ready', next.error)
  const { path: checkout, base_commit: base } = next.repositories[0]
  const clean = original.trimEnd() + devSuffix.trimEnd()
  assert.equal(await injectionGit(checkout, ['show', base + ':main.c']), clean)
  await assert.rejects(injectionGit(checkout, ['cat-file', '-e', base + ':fi_only.h']))
  assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), manual)
  await publishFiles(f, 'main', { 'api.h': '#define API 2\n' })
  const restored = await service.build(f.dataRoot, { restore_baseline: true, repo_ids: ['target'] })
  assert.equal(restored.status, 'pushed', restored.error)
  assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), clean)
  assert.equal(await injectionGit(remote, ['show', 'personal:notes.txt']), 'personal work')
  assert.equal(await injectionGit(remote, ['show', 'personal:api.h']), '#define API 2')
  await assert.rejects(injectionGit(remote, ['cat-file', '-e', 'personal:fi_only.h']))
})

async function buildFixtureTask(service, f, task) {
  assert.equal(task.status, 'ready', task.error)
  return service.build(f.dataRoot, { items: [{ run_id: task.run_id, task_id: task.id }] })
}

test('restore finds an injection merged as the second parent and keeps manual changes in the same file', async t => {
  const f = await fixture(t)
  const { source_path: source, remote_path: remote } = f.repositories[0]
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  const pushed = await buildFixtureTask(service, f, await generateTask(service, f))
  assert.equal(pushed.status, 'pushed', pushed.error)

  // The developer's local branch predates the injection, so a normal pull
  // puts the PANGEA delivery on the second parent of a user merge.
  const suffix = 'int personal_feature(void) { return 42; }\n'
  await injectionGit(source, ['checkout', 'personal'])
  await writeFile(path.join(source, 'main.c'), original + suffix)
  await injectionGit(source, ['add', 'main.c'])
  await injectionGit(source, ['commit', '-m', 'unpublished personal work'])
  await injectionGit(source, ['fetch', 'origin'])
  await injectionGit(source, ['merge', '--no-edit', 'origin/personal'])
  await injectionGit(source, ['push', 'origin', 'personal'])
  const merge = await injectionGit(remote, ['rev-parse', 'personal'])
  assert.equal(await injectionGit(remote, ['rev-parse', 'personal^2']), pushed.repositories[0].commit)
  assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), (instrumented + suffix).trimEnd())
  const localRefs = await injectionGit(source, ['show-ref'])

  const restored = await service.build(f.dataRoot, { restore_baseline: true, repo_ids: ['target'] })
  assert.equal(restored.status, 'pushed', restored.error)
  assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), (original + suffix).trimEnd())
  assert.equal(await injectionGit(remote, ['merge-base', merge, 'personal']), merge)
  assert.equal(await injectionGit(source, ['show-ref']), localRefs)
  assert.equal(await injectionGit(source, ['status', '--porcelain']), '')
})

test('restore does not reintroduce an older injection when a local commit forks from the first of two deliveries', async t => {
  const f = await fixture(t)
  const { source_path: source, remote_path: remote } = f.repositories[0]
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  const task = await generateTask(service, f)
  const first = await buildFixtureTask(service, f, task)
  assert.equal(first.status, 'pushed', first.error)
  await injectionGit(source, ['checkout', 'personal'])
  await injectionGit(source, ['pull', '--ff-only', 'origin', 'personal'])
  assert.equal(await injectionGit(source, ['rev-parse', 'HEAD']), first.repositories[0].commit)
  await publishFiles(f, 'main', { 'api.h': '#define API 2\n' })
  const second = await buildFixtureTask(service, f, task)
  assert.equal(second.status, 'pushed', second.error)
  assert.notEqual(second.repositories[0].commit, first.repositories[0].commit)
  await writeFile(path.join(source, 'local.txt'), 'local work after first delivery\n')
  await injectionGit(source, ['add', 'local.txt'])
  await injectionGit(source, ['commit', '-m', 'local work on an older injection'])
  const local = await injectionGit(source, ['rev-parse', 'HEAD'])

  const restored = await service.build(f.dataRoot, { restore_baseline: true, repo_ids: ['target'] })
  assert.equal(restored.status, 'pushed', restored.error)
  assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), original.trimEnd())
  assert.equal(await injectionGit(remote, ['show', 'personal:local.txt']), 'local work after first delivery')
  assert.equal(await injectionGit(remote, ['show', 'personal:api.h']), '#define API 2')
  for (const head of [local, second.repositories[0].commit]) {
    assert.equal(await injectionGit(remote, ['merge-base', head, 'personal']), head)
  }
  assert.equal(await injectionGit(source, ['rev-parse', 'HEAD']), local)
  assert.equal(await injectionGit(source, ['status', '--porcelain']), '')
})

for (const drift of ['source', 'personal', 'both']) {
  test('partial delivery retry stops before the unfinished push if the published repository changed: ' + drift, async t => {
    const f = await fixture(t, { multi: true })
    const [target, helper] = f.repositories
    const pushes = []
    let fail = true
    const service = new FaultInjectionService({
      generate: async ({ record }) => generated(record),
      git: async (cwd, args, signal) => {
        if (args[0] === 'push') {
          pushes.push(path.basename(cwd))
          if (path.basename(cwd) === 'helper' && fail) throw new Error('helper offline')
        }
        return injectionGit(cwd, args, signal)
      },
    })
    t.after(() => service.dispose())
    const partial = await buildFixtureTask(service, f, await generateTask(service, f))
    assert.equal(partial.status, 'failed')
    assert.equal(partial.repositories[0].pushed, true)
    assert.equal(partial.repositories[1].pushed, false)
    assert.equal(await injectionGit(target.remote_path, ['show', 'personal:main.c']), instrumented.trimEnd())

    if (drift !== 'personal') await publishFiles(f, 'main', { 'api.h': '#define API 3\n' })
    if (drift !== 'source') await publishFiles(f, 'personal', { 'main.c': original })
    const refs = await injectionGit(target.remote_path, ['show-ref'])
    fail = false
    const retry = await service.build(f.dataRoot, { build_id: partial.id })
    assert.equal(retry.status, 'failed', retry.error)
    assert.match(retry.error, /重新发起出包/)
    assert.deepEqual(pushes, ['target', 'helper'])
    assert.equal(await injectionGit(target.remote_path, ['show-ref']), refs)
    assert.equal(await injectionGit(helper.remote_path, ['rev-parse', 'personal']), helper.git.commit)
  })
}

for (const restored of [false, true]) {
  test('lost push acknowledgement after ' + (restored ? 'a subsequent restore stops retry' : 'an unrelated edit in the same file confirms without repushing'), async t => {
    const f = await fixture(t)
    const remote = f.repositories[0].remote_path
    let pushes = 0
    const service = new FaultInjectionService({
      generate: async ({ record }) => generated(record),
      git: async (cwd, args, signal) => {
        const result = await injectionGit(cwd, args, signal)
        if (args[0] === 'push') {
          pushes++
          if (pushes === 1) throw new Error('acknowledgement lost after acceptance')
        }
        return result
      },
    })
    t.after(() => service.dispose())
    const uncertain = await buildFixtureTask(service, f, await generateTask(service, f))
    assert.equal(uncertain.status, 'failed')
    assert.equal(uncertain.repositories[0].push_result, 'unconfirmed')
    const delivered = uncertain.repositories[0].commit
    assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), delivered)
    if (restored) {
      const recovery = await service.build(f.dataRoot, { restore_baseline: true, repo_ids: ['target'] })
      assert.equal(recovery.status, 'pushed', recovery.error)
    } else {
      await publishFiles(f, 'personal', { 'main.c': instrumented + 'int other_work(void) { return 123; }\n' })
    }
    const head = await injectionGit(remote, ['rev-parse', 'personal'])
    assert.notEqual(head, delivered)
    assert.equal(await injectionGit(remote, ['merge-base', delivered, head]), delivered)
    const retry = await service.build(f.dataRoot, { build_id: uncertain.id })
    if (restored) {
      assert.equal(retry.status, 'failed', retry.error)
      assert.match(retry.error, /重新发起出包/)
      assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), original.trimEnd())
    } else {
      assert.equal(retry.status, 'pushed', retry.error)
      assert.equal(retry.repositories[0].push_result, 'confirmed')
      assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), instrumented + 'int other_work(void) { return 123; }')
    }
    assert.equal(pushes, restored ? 2 : 1)
    assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), head)
  })
}

test('preview and reuse use the synchronized commit and invalidate an approved result when the source moves', async t => {
  const f = await fixture(t)
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  const first = await publishFiles(f, 'main', { 'api.h': '#define API 1\n' })
  const [preview] = await service.previewBaseline(f.dataRoot, f.run, f.input)
  assert.equal(preview.base_ref, first)
  const task = await generateTask(service, f)
  assert.equal(task.status, 'ready', task.error)
  const plan = await service.inspectReuse(f.dataRoot, f.run, task.id)
  assert.equal(plan.repositories[0].after, first)
  const newest = await publishFiles(f, 'main', { 'api.h': '#define API 2\n' })
  await assert.rejects(service.retry(f.dataRoot, f.run.run_id, task.id, f.root,
    { mode: 'reuse', revision: plan.revision, run: f.run }), /重新核对/)
  assert.equal((await service.inspectReuse(f.dataRoot, f.run, task.id)).repositories[0].after, newest)
})

test('source update between composition and publication requires a new tree, even on the same build id', async t => {
  const f = await fixture(t)
  const { remote_path: remote, git } = f.repositories[0]
  let advance = true, pushes = 0
  const service = new FaultInjectionService({
    generate: async ({ record }) => generated(record),
    git: async (cwd, args, signal) => {
      const output = await injectionGit(cwd, args, signal)
      if (args[0] === 'write-tree' && advance) {
        advance = false
        await publishFiles(f, 'main', { 'late.h': 'new upstream header\n' })
      }
      if (args[0] === 'push') pushes++
      return output
    },
  })
  t.after(() => service.dispose())
  const first = await buildFixtureTask(service, f, await generateTask(service, f))
  assert.equal(first.status, 'failed')
  assert.match(first.error, /重新同步/)
  assert.equal(pushes, 0)
  assert.equal(await injectionGit(remote, ['rev-parse', 'personal']), git.commit)
  const retry = await service.build(f.dataRoot, { build_id: first.id })
  assert.equal(retry.status, 'pushed', retry.error)
  assert.notEqual(retry.repositories[0].tree, first.repositories[0].tree)
  assert.equal(await injectionGit(remote, ['show', 'personal:late.h']), 'new upstream header')
  assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), instrumented.trimEnd())
  assert.equal(pushes, 1)
})

test('a relinked checkout can restore a merged personal baseline using the original project history', async t => {
  const f = await fixture(t)
  const { source_path: source, remote_path: remote } = f.repositories[0]
  await injectionGit(source, ['remote', 'set-url', 'origin', path.relative(source, remote)])
  await publishFiles(f, 'personal', { 'dev.h': '#define PERSONAL 1\n' })
  await publishFiles(f, 'main', { 'api.h': '#define API 3\n' })
  const service = new FaultInjectionService({ generate: async ({ record }) => generated(record) })
  t.after(() => service.dispose())
  const build = await buildFixtureTask(service, f, await generateTask(service, f))
  assert.equal(build.status, 'pushed', build.error)
  assert.match(await injectionGit(remote, ['show', 'personal:main.c']), /hit:A/)
  const replacement = path.join(f.root, 'relinked')
  await injectionGit(f.root, ['clone', '--branch', 'personal', remote, replacement])
  const file = path.join(f.dataRoot, '.pangea', 'repository-settings', 'target.json')
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), git_path: replacement }))
  const restored = await service.build(f.dataRoot, { restore_baseline: true, repo_ids: ['target'] })
  assert.equal(restored.status, 'pushed', restored.error)
  assert.equal(await injectionGit(remote, ['show', 'personal:dev.h']), '#define PERSONAL 1')
  assert.equal(await injectionGit(remote, ['show', 'personal:api.h']), '#define API 3')
  assert.equal(await injectionGit(remote, ['show', 'personal:main.c']), original.trimEnd())
})
