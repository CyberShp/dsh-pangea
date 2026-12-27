import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createAcpService } from '../src/index.js'
import { createAcpProcessBackend } from '../src/process/index.js'

const opencode = 'pangea-opencode'
const other = 'pangea-nga'
const peer = join(import.meta.dirname, 'peer.mjs')
const prompt = text => [{ type: 'text', text }]

function fixture(t, mode) {
  const cwd = mkdtempSync(join(tmpdir(), 'acp-startup-'))
  const backend = createAcpProcessBackend()
  const spawn = backend.spawn.bind(backend)
  const starts = []
  backend.spawn = spec => {
    const child = spawn(spec)
    starts.push({ provider: spec.argv[3], pid: child.pid })
    return child
  }
  const service = createAcpService({
    backend, providers: [opencode, other].map(providerName => ({
      providerName, command: process.execPath, args: [peer, cwd, providerName, mode],
      disposeEofGraceMs: 200, disposeGraceMs: 200
    }))
  })
  const log = join(cwd, opencode + '.jsonl')
  const rows = method => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse).filter(r => r.method === method) : []
  const gate = join(cwd, 'hold-first')
  const release = () => rmSync(gate, { force: true })
  const request = { cwd, signal: AbortSignal.timeout(10000) }
  const resume = (id, signal = request.signal) => service.resume(opencode, {
    cwd, signal, resume: { taskId: 'task-' + id, remoteSessionId: id }
  })
  t.after(async () => {
    release()
    try { await service.dispose() } finally { rmSync(cwd, { recursive: true, force: true }) }
  })
  if (mode === 'hold-load') {
    writeFileSync(gate, '')
    for (const id of ['first', 'cancelled', 'last']) {
      writeFileSync(join(cwd, opencode + '-' + id + '.json'), JSON.stringify({ id, turn: 1, model: 'fixture/test' }))
    }
  }
  return { service, resume, request, release, rows, starts }
}

async function until(condition) {
  const deadline = Date.now() + 4000
  while (!condition()) {
    if (Date.now() >= deadline) assert.fail('Timed out waiting for a peer event')
    await wait(10)
  }
}

test('OpenCode queues process creation through session/load, not the lifetime of a business turn', async t => {
  const { service, resume, rows, starts, request, release } = fixture(t, 'hold-load')
  const first = resume('first')
  await until(() => rows('session/load').length === 1)
  const cancel = new AbortController()
  const middle = resume('cancelled', cancel.signal)
  const rejected = assert.rejects(middle, /cancel queued/)
  const last = resume('last')
  const discovery = service.discoverModels(opencode, request)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(service.status().starting, 4)
  cancel.abort(new Error('cancel queued'))
  await rejected
  // A different provider must finish while OpenCode is still inside session/load.
  const unrelated = await service.open(other, request)
  assert.deepEqual(starts.map(s => s.provider), [opencode, other])
  assert.equal(service.status().starting, 3)
  await unrelated.dispose()
  release()
  const [a, b, catalog] = await Promise.all([first, last, discovery])
  assert.equal(catalog.models.length, 2)
  assert.equal(starts.length, 4)
  assert.deepEqual(rows('session/load').map(r => r.id), ['first', 'last'])
  assert.equal(rows('session/new')[0].child, starts.at(-1).pid)
  assert.equal(rows('session/prompt').length, 0)
  assert.equal(service.status().active, 2)
  // The gate ends before model work. B must answer while A awaits cancellation.
  const held = a.prompt(prompt('hold'))
  await until(() => rows('session/prompt').length === 1)
  const response = await b.prompt(prompt('done'))
  assert.equal(response.output[0].text, opencode + '|fixture/test|2|done')
  assert.equal((await a.cancelTurn()).confirmed, true)
  assert.equal((await held).stopReason, 'aborted')
  assert.deepEqual(rows('session/prompt').map(r => r.id), ['first', 'last'])
  assert.notEqual(a.processId, b.processId)
  const retried = await resume('cancelled')
  assert.equal(retried.remoteSessionId, 'cancelled')
  assert.equal(service.status().starting, 0)
})

test('cancelling the queue holder releases its successor and drain never launches queued children', async t => {
  const { service, resume, rows, starts } = fixture(t, 'hold-load')
  const cancel = new AbortController()
  const rejected = assert.rejects(resume('first', cancel.signal), /abort holder/)
  await until(() => rows('session/load').length === 1)
  const next = resume('last')
  cancel.abort(new Error('abort holder'))
  await rejected
  const ready = await next
  assert.equal(ready.remoteSessionId, 'last')
  await ready.dispose()
  const one = assert.rejects(resume('first'), /host stopping/)
  await until(() => rows('session/load').length === 3)
  const two = assert.rejects(resume('cancelled'), /host stopping/)
  await new Promise(resolve => setImmediate(resolve))
  await Promise.all([service.drain(), one, two])
  assert.equal(starts.length, 3)
  assert.equal(service.status().starting, 0)
  assert.equal(service.status().active, 0)
})

for (const [mode, provider, stage, locked] of [
  ['locked', opencode, 'acp_initialize', true],
  ['busy', opencode, 'acp_initialize', true],
  ['closed', opencode, 'acp_initialize', false],
  ['locked', other, 'acp_initialize', false],
  ['busy-after-init', opencode, 'session_load', false]
]) test('startup database classification: ' + provider + ' / ' + mode, async t => {
  const { service, request, rows, starts } = fixture(t, mode)
  const events = []
  const failure = service.resume(provider, {
    ...request, onSessionEvent: e => events.push(e),
    resume: { taskId: 'task-original', remoteSessionId: 'original' }
  })
  await assert.rejects(failure, err => {
    assert.equal(err.launchStage, stage)
    assert.equal(err.code === 'OPENCODE_DATABASE_LOCKED', locked)
    if (locked) assert.match(err.message, /OpenCode.*数据库.*未发出/)
    return true
  })
  const event = events.find(e => e.type === 'error')
  assert.equal(event.stage, stage)
  assert.equal(event.error.code === 'OPENCODE_DATABASE_LOCKED', locked)
  assert.equal(event.remote_session_id, 'original')
  assert.equal(starts.length, 1)
  assert.equal(rows('session/new').length + rows('session/prompt').length, 0)
  assert.equal(service.status().starting + service.status().active, 0)
})
