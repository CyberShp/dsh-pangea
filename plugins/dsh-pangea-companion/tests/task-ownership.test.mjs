import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

import { desktopMigrationOwner, taskBelongsToWorkspace } from '../src/task-ownership.js'
import { faultInjectionRouteHandler, liveVerificationRouteHandler, workbenchRouteHandler } from '../src/index.js'
import { companionSnapshot } from '../src/reader.js'
import { createTaskStore } from '../src/task-store.js'

async function workspace(root) {
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# workspace')
}

async function homeRead(cwd, dataRoot, tasks) {
  const req = Readable.from([])
  req.method = 'GET'
  req.url = `/api/pangea-companion/workbench?${new URLSearchParams({ cwd, data_root: dataRoot, view: 'home' })}`
  req.headers = { 'sec-fetch-site': 'same-origin' }
  const response = {}
  await workbenchRouteHandler(req, {
    writeHead(status) { response.status = status }, end(body) { response.body = JSON.parse(body) },
  }, {}, tasks, new Set(), {}, {}, {}, async () => { throw new Error('home view must not invoke Python') })
  assert.equal(response.status, 200)
  return response.body
}

test('portable workspace alias keeps the saved Task and report visible after restart while isolating sibling data', async t => {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'task-owner-upgrade-')))
  t.after(() => rm(base, { recursive: true, force: true }))
  const installRoot = path.join(base, 'new-install')
  const installKey = createHash('sha256').update(installRoot.toLowerCase(), 'utf8').digest('hex')
  const persisted = path.join(base, `pangea-data-${installKey}`, 'launch-root')
  const alias = path.join(installRoot, 'launch-root')
  const unownedAlias = path.join(base, 'unmanaged', 'launch-root')
  const sibling = path.join(base, 'other-install', 'launch-root')
  await workspace(persisted)
  await workspace(sibling)
  const persistedData = path.join(persisted, 'pangea-data')
  const aliasedData = path.join(alias, 'pangea-data')
  const siblingData = path.join(sibling, 'pangea-data')
  const runDir = path.join(persistedData, 'runs', 'run-kept')
  await mkdir(path.join(runDir, 'inputs'), { recursive: true })
  await writeFile(path.join(runDir, 'progress.json'), JSON.stringify({
    workflow_version: 'source-first-v1', run_id: 'run-kept', lifecycle_status: 'complete', quality_status: 'PASS',
  }))
  await writeFile(path.join(runDir, 'inputs', 'task-contract.json'), JSON.stringify({ run_id: 'run-kept', repository: 'repo' }))
  for (const filename of ['report.md', 'report.html', 'report-complete.json']) await writeFile(path.join(runDir, filename), 'delivered')
  // A large unrelated Run payload must not be parsed to show the old report.
  const noisy = path.join(runDir, 'bulk')
  await mkdir(noisy)
  const largeDirectoryCount = process.env.PANGEA_TEST_LARGE_DIRECTORY === '1' ? 100_000 : 100
  for (let i = 0; i < largeDirectoryCount; i += 1) await writeFile(path.join(noisy, `evidence-${i}.bin`), '')
  await mkdir(path.dirname(alias), { recursive: true })
  await symlink(persisted, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await mkdir(path.dirname(unownedAlias), { recursive: true })
  await symlink(persisted, unownedAlias, process.platform === 'win32' ? 'junction' : 'dir')
  const launchStat = await stat(persisted, { bigint: true })
  const identity = `${launchStat.dev.toString(16).padStart(8, '0').slice(-8)}-${launchStat.ino.toString(16).padStart(16, '0').slice(-16)}`
  await writeFile(path.join(base, `.pangea-update-${installKey}.json.data.json`), JSON.stringify({
    schema_version: 1, install_root: installRoot, owner: desktopMigrationOwner(),
    entries: [{ name: 'launch-root', identity }, { name: 'local-skills', identity: '00000000-0000000000000000' }],
  }))

  const storePath = path.join(base, 'profile', 'tasks-v1.json')
  const input = { repository: 'repo', target: 'saved analysis' }
  const firstStore = createTaskStore({ storePath, idFactory: () => 'saved-task' })
  const original = await firstStore.create({ workspace: await realpath(persisted), dataRoot: persistedData, input })
  await firstStore.bindRun(original.task_id, 'run-kept', 'source-first-v1')
  const beforeMove = await homeRead(persisted, persistedData, firstStore)
  assert.equal(beforeMove.tasks.items[0].task_id, original.task_id, 'the first install shows its existing task')
  const reopened = createTaskStore({ storePath })
  const rootAlias = await realpath(alias)
  const aliasTask = (await reopened.list({ workspace: alias }))[0]
  assert.equal(aliasTask.task_id, original.task_id, 'repeated startup discovers the existing task through the same directory identity')
  assert.equal(taskBelongsToWorkspace(aliasTask, alias, aliasedData), true)
  assert.equal(taskBelongsToWorkspace(aliasTask, sibling, siblingData), false, 'same-named, different directories do not share task ownership')
  assert.equal(taskBelongsToWorkspace(aliasTask, unownedAlias, path.join(unownedAlias, 'pangea-data')), false,
    'an arbitrary symlink without the matching Desktop receipt is not a managed alias')
  const forgedInstall = path.join(base, 'forged-install')
  const forgedAlias = path.join(forgedInstall, 'launch-root')
  await mkdir(forgedInstall)
  await symlink(persisted, forgedAlias, process.platform === 'win32' ? 'junction' : 'dir')
  const forgedKey = createHash('sha256').update(forgedInstall.toLowerCase(), 'utf8').digest('hex')
  await writeFile(path.join(base, `.pangea-update-${forgedKey}.json.data.json`), JSON.stringify({
    schema_version: 1, install_root: forgedInstall, owner: desktopMigrationOwner(),
    entries: [{ name: 'launch-root', identity }, { name: 'local-skills', identity: '00000000-0000000000000000' }],
  }))
  assert.equal(taskBelongsToWorkspace(aliasTask, forgedAlias, path.join(forgedAlias, 'pangea-data')), false,
    'a plausible receipt cannot authorize a target outside its hash-bound Desktop sibling directory')

  assert.equal(taskBelongsToWorkspace({ ...aliasTask, workspace: alias, data_root: aliasedData },
    unownedAlias, path.join(unownedAlias, 'pangea-data')), false, 'a valid alias cannot validate another symlink')
  const startedAt = performance.now()
  const snapshot = await homeRead(alias, aliasedData, reopened)
  const elapsedMs = performance.now() - startedAt
  assert.equal(snapshot.tasks.total, 1)
  assert.equal(snapshot.tasks.items[0].task_id, original.task_id)
  assert.equal(snapshot.tasks.items[0].run_id, 'run-kept')
  assert.equal(snapshot.runs.items[0].report_available, true, 'the existing report remains discoverable through the managed data-root alias')
  assert.deepEqual(await reopened.getByRun('run-kept', { dataRoot: aliasedData }).then(task => task?.task_id), original.task_id)
  assert.equal(rootAlias, await realpath(persisted), 'the alias resolves to the exact persisted workspace entity')

  // Home and the state reader must agree on the root identity in the client.
  for (const dataRoot of [undefined, aliasedData]) {
    const state = await companionSnapshot({ cwd: alias, dataRoot, runId: 'run-kept' })
    assert.equal(state.data_root, snapshot.data_root)
    assert.equal(state.current.data_root, snapshot.tasks.items[0].data_root)
    assert.equal(state.current.run_id, snapshot.tasks.items[0].run_id)
    assert.equal(state.runs[0].data_root, snapshot.data_root)
  }
  const unmanaged = await companionSnapshot({ cwd: unownedAlias, runId: 'run-kept' })
  assert.equal(unmanaged.data_root, await realpath(persistedData), 'an unowned alias must not replace the canonical identity')

  await unlink(alias)
  await symlink(persisted, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const afterRollback = await homeRead(alias, path.join(alias, 'pangea-data'), reopened)
  assert.equal(afterRollback.tasks.total, 1, 'rollback retains the original Task and report identity')
  assert.equal(afterRollback.runs.items[0].report_available, true)

  assert.equal(taskBelongsToWorkspace(aliasTask, alias, path.join(base, 'unrelated', 'pangea-data')), false,
    'matching workspace names cannot bridge distinct data directories')
  t.diagnostic(`${largeDirectoryCount} unrelated payload files; home report lookup ${elapsedMs.toFixed(1)} ms on ${process.platform}/${process.arch}`)
})

test('verification and injection do not borrow runs from a parent workspace during first load', async t => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'nested-verification-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const cwd = path.join(parent, 'child')
  await workspace(parent)
  await workspace(cwd)
  await mkdir(path.join(parent, 'pangea-data', 'runs'), { recursive: true })
  const calls = []
  const service = {
    listWorkspace: async root => { calls.push(root); return { tasks: [], builds: [] } },
    listSummaries: async root => { calls.push(root); return [] },
    getLocks: () => ({}),
  }
  for (const [handler, view] of [[faultInjectionRouteHandler, 'overview'], [liveVerificationRouteHandler, 'summary']]) {
    const url = '/?' + new URLSearchParams({ cwd, view })
    const response = {}
    await handler({ method: 'GET', url, headers: { 'sec-fetch-site': 'same-origin' } }, {
      writeHead(code) { response.code = code }, end(body) { response.data = JSON.parse(body) },
    }, service)
    assert.equal(response.data.status, 'error')
    assert.match(response.data.error, /does not contain runs/)
  }
  assert.deepEqual(calls, [])
})

test('injection picker reads only the current workspace labels without a Python snapshot or conversation details', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'injection-owner-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await workspace(root)
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot)
  const own = { task_id: 't1', run_id: 'r1', title: 'queue', workspace: root, data_root: dataRoot,
    source_scope: ['src'], analysis_settings: { objective: 'module', prompt: 'private' },
    conversations: [{ session_id: 'private' }], result: 'private' }
  const tasks = { list: async () => [own, { ...own, workspace: dataRoot }, { ...own, data_root: root }] }
  const response = {}
  const url = '/api/pangea-companion/workbench?' + new URLSearchParams({ cwd: root, view: 'injection' })
  let invoked = false
  await workbenchRouteHandler({ method: 'GET', url, headers: { 'sec-fetch-site': 'same-origin' } }, {
    writeHead(code) { response.code = code }, end(body) { response.data = JSON.parse(body) },
  }, {}, tasks, new Set(), {}, {}, {}, async () => { invoked = true })
  assert.equal(invoked, false)
  assert.equal(response.code, 200)
  assert.equal(response.data.data_root, dataRoot)
  assert.deepEqual(response.data.tasks, { total: 1, items: [
    { task_id: 't1', run_id: 'r1', title: 'queue', data_root: dataRoot, source_scope: ['src'], objective: 'module' },
  ] })
})
