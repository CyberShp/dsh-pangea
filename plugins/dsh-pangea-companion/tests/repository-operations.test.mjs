import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { repositoryOperation, repositoryOperationsBusy, reserveAnalysisRepositories, stopRepositoryOperations } from '../src/repositories/operations.js'
test('repository mutation lock rejects overlap and update cancellation drains it', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'repo-lock-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  let entered
  const ready = new Promise(resolve => { entered = resolve })
  const operation = repositoryOperation(root, 'repo', signal => new Promise((resolve, reject) => { entered(); signal.addEventListener('abort', () => reject(signal.reason), { once: true }) }))
  const rejected = assert.rejects(operation, /停止/)
  await ready
  assert.equal(repositoryOperationsBusy(), true)
  await assert.rejects(repositoryOperation(root, 'repo', () => {}), /正在导入或修改/)
  await stopRepositoryOperations(); await rejected
  assert.equal(repositoryOperationsBusy(), false)
  assert.equal(await repositoryOperation(root, 'repo', () => 'reusable'), 'reusable')
})

test('analyses and repository writes exclude only shared sources, including related, linked and tool repositories', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'repo-reads-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const linked = path.join(root, 'repositories', 'tools')
  await mkdir(linked, { recursive: true })
  const block = Promise.withResolvers()
  const started = Promise.withResolvers()
  const writer = repositoryOperation(root, 'A', () => { started.resolve(); return block.promise })
  await started.promise
  const releaseB = reserveAnalysisRepositories(root, { repository: 'B' })
  const releaseOther = reserveAnalysisRepositories(path.join(root, 'other'), { repository: 'A' })
  try {
    for (const input of [{ repository: 'A' }, { repository: 'B', related_repositories: ['A'] },
      { repository: 'B', test_tool_sources: [{ repo_id: 'A' }] }]) {
      assert.throws(() => reserveAnalysisRepositories(root, input), { statusCode: 409, message: /A 正在导入/ })
    }
    assert.equal(await repositoryOperation(root, 'free', () => 'ok'), 'ok')
  } finally { block.resolve(); await writer; releaseB(); releaseOther() }
  const done = reserveAnalysisRepositories(root, { repository: 'B', related_repositories: ['A'], test_tool_sources: [{ repo_id: 'tools' }] })
  const alsoB = reserveAnalysisRepositories(root, { repository: 'B' })
  try {
    for (const id of ['A', 'B', 'tools']) {
      await assert.rejects(repositoryOperation(root, id, () => assert.fail()), { statusCode: 409, message: /正在用于分析/ })
    }
    await assert.rejects(repositoryOperation(root, 'linked', () => assert.fail(), { sourcePath: linked }), /正在用于分析/)
    assert.equal(await repositoryOperation(root, 'other', () => 'ok'), 'ok')
    done()
    await assert.rejects(repositoryOperation(root, 'B', () => assert.fail()), /正在用于分析/)
  } finally { done(); alsoB() }
  assert.equal(await repositoryOperation(root, 'B', () => 'ok'), 'ok')
})
