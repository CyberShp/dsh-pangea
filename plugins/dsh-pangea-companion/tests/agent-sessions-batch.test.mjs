import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { AgentSessionStore, createAgentSessionRecorder } from '../src/agent-sessions.js'

const meta = { provider: 'opencode', remote_session_id: 'one', action_id: 'analysis' }
const other = { ...meta, remote_session_id: 'two' }
const chunk = (text, extra = {}) => ({ type: 'session_update',
  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }, ...extra })

async function fixture(t) {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'agent-session-batch-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const options = { dataRoot, runId: 'run' }
  await mkdir(path.join(dataRoot, 'runs', 'run'), { recursive: true })
  const store = new AgentSessionStore(options)
  const file = (id, ext = 'jsonl') => path.join(store.root, `${id}.${ext}`)
  return { options, store, file }
}

test('interleaved bursts keep per-event snapshots, timestamps and exact UTF-8 cursors across bounded writes', async t => {
  const { store, file, options } = await fixture(t)
  const first = await store.append(meta, { type: 'prompt', at: '2026-01-01T00:00:00Z' })
  const safe = store.safePath.bind(store)
  let checks = 0
  store.safePath = (...args) => { checks++; return safe(...args) }
  const records = []
  for (let i = 0; i < 130; i++) {
    const value = chunk(`中文🙂\n${i}`, { at: new Date(1800000000000 + i).toISOString() })
    records.push(store.append(meta, value), store.append(other, value))
    value.update.content.text = 'later mutation'
  }
  const final = store.append({ ...meta, action_id: 'closure' },
    { type: 'host_event', stage: 'source_first_action_settled', validation: 'valid' })
  await new AgentSessionStore(options).flush()
  const index = JSON.parse(await readFile(file(first.session_id, 'json'), 'utf8'))
  assert.equal(index.event_count, 132)
  assert.deepEqual(index, await final)
  assert.equal(index.status, 'completed')
  assert.equal(index.created_at, '2026-01-01T00:00:00Z')
  assert.deepEqual(index.action_ids, ['analysis', 'closure'])
  assert.ok(checks > 4 && checks <= 24, `expected bounded path checks, got ${checks}`)
  const receipts = await Promise.all(records)
  const reopened = new AgentSessionStore(options)
  for (const [side, start] of [[0, 1], [1, 0]]) {
    const id = receipts[side].session_id
    const page = await reopened.read(id, { limit: 200 })
    const lines = (await readFile(file(id), 'utf8')).trimEnd().split('\n')
    assert.equal(page.events.length, 130 + 2 * start)
    let cursor = 0
    for (const [n, line] of lines.entries()) {
      assert.equal(page.events[n].seq, cursor + 1)
      cursor += Buffer.byteLength(line) + 1
    }
    assert.equal(page.next_cursor, cursor)
    for (let i = 0; i < 130; i++) {
      const receipt = receipts[i * 2 + side]
      assert.equal(receipt.event_count, i + start + 1)
      assert.equal(receipt.updated_at, new Date(1800000000000 + i).toISOString())
      assert.equal(page.events[i + start].update.content.text, `中文🙂\n${i}`)
    }
  }
})

test('large payloads split before the event count cap and a lone awaited event is already on disk', async t => {
  const { store, file } = await fixture(t)
  const first = await store.append(meta, chunk('first'))
  assert.equal(JSON.parse(await readFile(file(first.session_id), 'utf8')).update.content.text, 'first')
  const safe = store.safePath.bind(store)
  let checks = 0
  store.safePath = (...args) => { checks++; return safe(...args) }
  const payload = '测'.repeat(40000)
  const results = await Promise.all(Array.from({ length: 15 }, () => store.append(meta, chunk(payload))))
  assert.ok(checks >= 4 && checks < 12, `unexpected path checks: ${checks}`)
  assert.equal(results.at(-1).event_count, 16)
  const page = await store.read(first.session_id)
  assert.equal(page.has_more, true)
  const next = await store.read(first.session_id, { cursor: page.next_cursor })
  assert.equal(next.events[0].seq, page.next_cursor + 1)
  assert.deepEqual([...page.events, ...next.events].slice(1).map(e => e.update.content.text), Array(15).fill(payload))
})

test('events arriving during a disk write join the next batch and flush waits for both', async t => {
  const { options, store, file } = await fixture(t)
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const safe = store.safePath.bind(store)
  store.safePath = async (...args) => {
    started.resolve()
    await release.promise
    return safe(...args)
  }
  const first = store.append(meta, chunk('first'))
  await started.promise
  const second = store.append(meta, chunk('second'))
  const recorder = createAgentSessionRecorder(options)
  const last = recorder.record(meta, { type: 'host_event', stage: 'source_first_execution',
    execution_event: 'finished', at_ms: 1800000000000 })
  const flushed = recorder.flush()
  release.resolve()
  await flushed
  const { session_id: id } = await first
  const lines = (await readFile(file(id), 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(lines.map(e => e.update?.content.text || e.execution_event), ['first', 'second', 'finished'])
  assert.equal(lines[2].at_ms, 1800000000000)
  assert.equal((await second).event_count, 2)
  assert.deepEqual(JSON.parse(await readFile(file(id, 'json'), 'utf8')), await last)
})

test('one load hydrates all replay chunks across batches and later loads skip duplicates', async t => {
  const { options } = await fixture(t)
  const recorder = createAgentSessionRecorder(options)
  const replay = i => recorder.record(meta, chunk(String(i), { replay: true }))
  const bound = () => recorder.record(meta, { type: 'session_bound', resumed: true, model: 'actual' })
  const writes = [...Array.from({ length: 80 }, (_, i) => replay(i)), bound(), replay(0), replay(1), bound(),
    recorder.record(meta, chunk('live'))]
  await recorder.flush()
  const [first] = await Promise.all(writes)
  const { events, session } = await new AgentSessionStore(options).read(first.session_id)
  assert.deepEqual(events.filter(e => e.replay).map(e => e.update.content.text), Array.from({ length: 80 }, (_, i) => String(i)))
  assert.equal(session.model, 'actual')
  assert.equal(session.event_count, 83)
  assert.equal(session.history_replay_skipped, true)
  assert.equal(events.at(-1).update.content.text, 'live')
})

test('a replaced path is checked again and a failed group does not drop a sibling session', async t => {
  const { store, file } = await fixture(t)
  const first = await store.append(meta, { type: 'prompt' })
  const external = path.join(store.dataRoot, 'outside')
  await writeFile(external, 'unchanged')
  await rm(file(first.session_id))
  await symlink(external, file(first.session_id), 'file')
  const results = await Promise.allSettled([
    store.append(meta, chunk('blocked')), store.append(other, chunk('saved')),
    store.append(meta, chunk('blocked again')), store.append(other, chunk('saved again')),
  ])
  assert.deepEqual(results.map(r => r.status), ['rejected', 'fulfilled', 'rejected', 'fulfilled'])
  assert.match(results[0].reason.message, /越出/)
  assert.equal(await readFile(external, 'utf8'), 'unchanged')
  const saved = await store.read(results[1].value.session_id)
  assert.deepEqual(saved.events.map(e => e.update.content.text), ['saved', 'saved again'])
  assert.match(saved.recording_error, /越出/)
})
