import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import path from 'node:path'

const meta = { provider: 'opencode', remote_session_id: 'one', action_id: 'analysis' }
const message = i => `第${i}条🧭`
const chunk = i => ({ type: 'session_update', update: {
  sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: message(i) },
} })
const ioError = () => Object.assign(new Error('injected recording I/O error'), { code: 'EIO' })

test('agent session batch I/O faults', async t => {
  // task-store captures rename at module initialization. Install the scoped
  // delegates before the first import, then restore both CJS and ESM bindings.
  const { appendFile, rename } = fs
  let fault
  t.mock.method(fs, 'appendFile', async (file, data, ...args) => {
    if (fault?.append && path.dirname(file) === fault.root && file.endsWith('.jsonl')) {
      return fault.append(file, data, ...args)
    }
    return appendFile(file, data, ...args)
  })
  t.mock.method(fs, 'rename', async (from, to) => {
    if (fault?.rename && path.dirname(to) === fault.root && to.endsWith('.json')) return fault.rename(from, to)
    return rename(from, to)
  })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  const { AgentSessionStore, createAgentSessionRecorder } = await import('../src/agent-sessions.js')
  async function fixture(sub, prefix = 1) {
    const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pangea-session-fault-'))
    sub.after(async () => {
      fault = undefined
      await fs.rm(dataRoot, { recursive: true, force: true })
    })
    const options = { dataRoot, runId: 'run' }
    await fs.mkdir(path.join(dataRoot, 'runs', options.runId), { recursive: true })
    const recorder = createAgentSessionRecorder(options)
    await fs.mkdir(recorder.store.root, { recursive: true })
    const seed = prefix ? await recorder.store.append(meta, chunk(0)) : null
    const root = await fs.realpath(recorder.store.root)
    fault = { root }
    const log = id => path.join(root, id + '.jsonl')
    return { seed, log, options, recorder, store: recorder.store }
  }

  for (const phase of ['before append', 'inside UTF-8 character', 'after append', 'index rename']) {
    await t.test(phase + ' fails once and preserves every record and byte cursor', async sub => {
      // Exercise both a brand-new session with a second queued batch and a
      // durable prefix that a retry must leave untouched.
      const prefix = phase === 'before append' || phase === 'index rename' ? 0 : 1
      const { log, options, recorder } = await fixture(sub, prefix)
      let failures = 0
      if (phase === 'index rename') {
        fault.rename = async () => {
          delete fault.rename
          failures++
          throw ioError()
        }
      } else {
        fault.append = async (file, data, ...args) => {
          delete fault.append
          if (phase === 'inside UTF-8 character') {
            const bytes = Buffer.from(data)
            const start = bytes.indexOf(Buffer.from(message(17)))
            assert.notEqual(start, -1)
            const cut = start + Buffer.byteLength('第17条') + 2
            await appendFile(file, bytes.subarray(0, cut))
          } else if (phase === 'after append') await appendFile(file, data, ...args)
          failures++
          throw ioError()
        }
      }
      const writes = Array.from({ length: 65 - prefix }, (_, i) => recorder.record(meta, chunk(i + prefix)))
      await recorder.flush()
      const results = await Promise.all(writes)
      assert.equal(failures, 1)
      assert.equal(results.filter(value => value === null).length, 0)
      assert.deepEqual(results.map(value => value.event_count), writes.map((_, i) => i + prefix + 1))

      const store = new AgentSessionStore(options)
      const id = results[0].session_id
      const raw = await fs.readFile(log(id))
      const index = JSON.parse(await fs.readFile(path.join(fault.root, id + '.json'), 'utf8'))
      assert.equal(index.event_count, 65)
      const lines = raw.toString('utf8').split('\n')
      assert.equal(lines.pop(), '')
      assert.equal(lines.length, 65)
      let cursor = 0
      for (let i = 0; i < lines.length; i++) {
        const item = JSON.parse(lines[i])
        assert.equal(item.update.content.text, message(i))
        assert.equal(item.seq, cursor + 1)
        cursor += Buffer.byteLength(lines[i]) + 1
      }
      assert.equal(cursor, raw.length)
      const first = await store.read(id, { limit: 18 })
      const rest = await store.read(id, { cursor: first.next_cursor })
      assert.equal(first.next_cursor, JSON.parse(lines[18]).seq - 1)
      assert.equal(rest.next_cursor, raw.length)
      assert.equal(rest.has_more, false)
      assert.deepEqual([...first.events, ...rest.events], lines.map(line => JSON.parse(line)))
    })
  }

  for (const phase of ['persistent append failure', 'conflicting partial tail']) {
    await t.test(phase + ' rejects the group and exposes the recording error', async sub => {
      const { store, log, seed } = await fixture(sub)
      const prefix = await fs.readFile(log(seed.session_id))
      const conflict = Buffer.from('unexpected tail')
      const persistent = phase === 'persistent append failure'
      let failures = 0
      fault.append = async file => {
        failures++
        if (!persistent) {
          delete fault.append
          await appendFile(file, conflict)
        }
        throw ioError()
      }
      const results = await Promise.allSettled([store.append(meta, chunk(1)), store.append(meta, chunk(2))])
      await store.flush()
      assert.ok(failures > 0)
      assert.deepEqual(results.map(r => r.status), ['rejected', 'rejected'])
      const listing = await store.list()
      assert.ok(listing.recording_error)
      assert.equal(listing.items[0].event_count, 1)
      if (!persistent) await assert.rejects(store.append(meta, chunk(3)))
      assert.deepEqual(await fs.readFile(log(seed.session_id)), persistent ? prefix : Buffer.concat([prefix, conflict]))
    })
  }
})
