import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createTaskStore, isDiscussionSession } from '../src/index.js'

test('only saved discussion bindings on live tasks can use assistant extensions', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'pangea-discussion-'))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  const storePath = join(workspace, 'tasks.json')
  const tasks = createTaskStore({ storePath })
  const task = await tasks.create({ workspace, input: { repository: 'demo', target: 'x' } })
  for (const kind of ['assistant', 'architecture', 'analysis']) {
    await tasks.addConversation(task.task_id, { sessionId: kind, kind, title: '讨论' })
  }
  const reopened = createTaskStore({ storePath })
  for (const id of [undefined, '', 'unrelated', 'analysis', 'architecture']) {
    assert.equal(await isDiscussionSession(reopened, id), false)
  }
  assert.equal(await isDiscussionSession(reopened, 'assistant'), true)
  await reopened.markStopped(task.task_id, null, { force: true })
  await reopened.softDelete(task.task_id)
  assert.equal(await isDiscussionSession(reopened, 'assistant'), false)
})
