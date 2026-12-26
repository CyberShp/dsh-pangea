import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { faultInjectionRouteHandler } from '../src/index.js'
import { activitySnapshot, currentRollback } from '../src/verification-activity.js'
import { injectionProcess } from '../src/verification-process.js'
import { buildSkillRequest, injectionPipeline, injectionChanges, intranetBuildPort } from '../src/fault-injection-workbench.js'

const task = { id: 'inject-read', run_id: 'switch', status: 'ready' }
const repo = { repo_id: 'io', commit: '1'.repeat(40), confirmed_tip: '2'.repeat(40), remote_branch: 'qa/personal', pushed: true }
const build = { id: 'build-one', status: 'pushed', items: [{ run_id: task.run_id, task_id: task.id }],
  repositories: [{ ...repo, source_path: '/local/root', remote_url: 'https://guest:key@git.test/' }] }
const attempt = { build_id: build.id, status: build.status, created_at: '2026-12-25T14:00:00.000Z' }
const undo = { build_id: 'undo', created_at: '2026-12-25T15:00:00.000Z', updated_at: '2026-12-25T15:00:31.000Z', status: 'pushed' }

test('按仓库和路径投影首处变更，敏感片段只显示行号，摘要不符不出代码', () => {
  const file = 'src/path.c'
  const diff = 'diff --git a/src/path.c b/src/path.c\n--- a/src/path.c\n+++ b/src/path.c\n@@ -12 +12 @@\n-return 0;\n+return -5;\n'
  const record = contents => ({ ...task, repositories: [{ repo_id: 'io', files: [file, '.env', '../other.c'], diff: contents,
    diff_sha256: createHash('sha256').update(contents).digest('hex') }], result: { points: [
    { repo_id: 'io', path: file, id: 'read' }, { repo_id: 'tools', path: file, id: 'wrong' },
  ] } })
  const changes = injectionChanges(record(diff))
  assert.equal(changes.files.length, 1)
  assert.deepEqual(changes.files[0].points, ['read'])
  assert.equal(changes.files[0].preview.line, 12)
  const hidden = injectionChanges(record(diff.replace('return -5;', 'char *token = "private";')))
  assert.deepEqual(hidden.files[0].location, { line: 12, removed: 1, added: 1 })
  assert.doesNotMatch(JSON.stringify(hidden), /private|token|\.env|wrong|other.c/)
  const damaged = record(diff)
  damaged.repositories[0].diff += '+int broken;'
  assert.equal(injectionChanges(damaged).files[0].preview, undefined)
  assert.equal(injectionChanges(damaged).files[0].location, undefined)
})

test('预留的内网构建接口只交付已确认的清单，检查任务编号，不把 Git 推送当作编译', async () => {
  const manifest = { version: 1, build_id: build.id, repositories: [{ repo_id: 'io', branch: 'qa/personal', commit: repo.confirmed_tip }] }
  assert.deepEqual(buildSkillRequest(build), manifest)
  for (const patch of [{ status: 'pushing' }, { restore_baseline: true }, { items: [] }, { repositories: [repo, repo] },
    { repositories: [{ ...repo, pushed: false }] }, { repositories: [{ ...repo, confirmed_tip: 'short' }] }]) {
    assert.equal(buildSkillRequest({ ...build, ...patch }), null)
  }
  const view = injectionPipeline({ ...task, build_metadata: { old: { package_id: 'old-package' } } }, { ...build, pipeline_url: 'javascript:bad()' })
  assert.equal(view.skill.connected, false)
  assert.equal(view.package_id, '')
  assert.equal(view.pipeline_url, '')
  assert.doesNotMatch(JSON.stringify(view), /git\.test|local\/root/)
  assert.throws(() => injectionPipeline({ ...task, run_id: 'other' }, build), /不含所选/)
  await assert.rejects(intranetBuildPort().start(build), /尚未接入/)
  let receipt
  const port = intranetBuildPort({
    start: async request => { assert.deepEqual(request, manifest); return { job_id: 'ci-32' } },
    status: async () => receipt,
  })
  const identity = await port.start(build)
  receipt = { ...identity, job_id: 'different', state: 'succeeded' }
  await assert.rejects(port.status(identity), /不匹配/)
  receipt = { ...identity, state: 'running', token: 'do not send' }
  assert.deepEqual(await port.status(identity), { ...identity, state: 'running' })
})

test('已撤回任务的现场展示撤回回执，重新发布后回到新版本', () => {
  const state = { ...task, latest_rollback: undo, latest_pushed_build: attempt,
    case_count: 1, verified_count: 1, passed_count: 1 }
  assert.equal(injectionProcess(state, attempt).title, '本次打桩已撤回')
  assert.equal(activitySnapshot('injection', state).groups[4][0].message, '本次打桩已撤回')
  for (const [status, expected] of [['failed', 'failed'], ['pushing', 'running'], ['interrupted', 'failed']]) {
    assert.equal(injectionProcess({ ...state, latest_rollback: { ...undo, status } }, attempt).states[4], expected)
  }
  state.latest_pushed_build = { ...attempt, created_at: '2026-12-25T16:00:00.000Z' }
  assert.equal(currentRollback(state), null)
  assert.equal(injectionProcess(state, state.latest_pushed_build).labels[4], '真机核验')
})

test('HTTP 撤回只转发当前任务和预检令牌，拒绝串任务读取和跨站操作', async t => {
  const calls = []
  const result = { ...undo, id: undo.build_id, rollback: { run_id: task.run_id, task_id: task.id },
    activity: [{ phase: 'pushing', state: 'done', message: '推送个人分支', at: undo.created_at }], repositories: build.repositories }
  const service = {
    rollback: async (_root, input) => { calls.push(input); return input.confirm_token ? result : { confirm_token: 'test-token' } },
    readBuild: async () => result, read: async () => ({ ...task, latest_pushed_build: attempt }),
  }
  const runtime = {}
  const server = createServer((req, res) => void faultInjectionRouteHandler(req, res, service, runtime, { resolveRoot: async () => 'isolated' }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const url = 'http://127.0.0.1:' + server.address().port + '/api/pangea-companion/fault-injection'
  const scope = result.rollback
  const request = async (input, site = 'same-origin') => {
    const response = await fetch(input.action ? url : url + '?' + new URLSearchParams(input), {
      headers: { 'Sec-Fetch-Site': site, 'Content-Type': 'application/json' },
      ...(input.action && { method: 'POST', body: JSON.stringify(input) }),
    })
    return { code: response.status, ...await response.json() }
  }
  for (const action of ['rebase', 'rollback']) {
    assert.equal((await request({ action, ...scope, repo_id: 'io' }, 'cross-site')).code, 403)
    assert.equal((await request({ action, ...scope, repo_id: 'io', confirm_token: '' })).code, 400)
  }
  const body = { ...scope, action: 'rollback', branch: 'forbidden', repo_ids: ['not-selected'], restore_baseline: true }
  const { plan } = await request(body)
  const executed = await request({ ...body, confirm_token: plan.confirm_token })
  assert.deepEqual(calls, [scope, { ...scope, background: true, confirm_token: 'test-token' }])
  assert.equal(executed.code, 202)
  assert.doesNotMatch(JSON.stringify(executed), /guest:key|local\/root/)
  const query = { ...scope, view: 'activity', build_id: build.id, rollback_id: 'undo' }
  const { activity } = await request(query)
  assert.equal(activity.rollback_id, 'undo')
  assert.deepEqual(activity.groups[4].map(item => item.message), ['本次打桩已撤回', '推送个人分支'])
  result.rollback = { ...scope, run_id: 'another' }
  assert.equal((await request(query)).code, 409)
  assert.equal((await request({ ...scope, view: 'rollback-status', build_id: 'undo' })).code, 409)
  runtime.pangeaUpdateAdmission = { assertOpen() { throw Object.assign(new Error('升级中'), { statusCode: 409 }) } }
  assert.equal((await request(body)).code, 409)
  assert.equal(calls.length, 2)
})
