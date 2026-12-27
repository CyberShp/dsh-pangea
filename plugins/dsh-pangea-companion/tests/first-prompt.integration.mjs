// Exercise the real local ACP SDK and service with a disposable, deterministic
// stdio peer. Observe writes from both processes, never a real provider.
import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createAcpService } from 'dsh-pangea-acp'
import { createLiveSkillLearner } from '../src/live-verification.js'

if (!process.env.PANGEA_TEST_APP_ROOT) throw new Error('PANGEA_TEST_APP_ROOT must point to a prepared Desktop app root')

test('a real ACP peer observes exactly one business prompt only after a successful durable session binding', { timeout: 20000 }, async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'first-prompt-'))
  const configPath = path.join(cwd, 'fixture.json')
  const auditPath = path.join(cwd, 'audit.jsonl')
  const cleanupPath = path.join(cwd, 'cleanup')
  const pangeaAcp = createAcpService({ providers: [{
    providerName: 'pangea-nga', command: process.execPath, cwd,
    args: [fileURLToPath(new URL('./fixtures/recovery-acp-peer.mjs', import.meta.url))],
    env: { PANGEA_TEST_APP_ROOT: process.env.PANGEA_TEST_APP_ROOT, PANGEA_RECOVERY_FIXTURE_CONFIG: configPath },
    disposeEofGraceMs: 200, disposeGraceMs: 100,
  }] })
  t.after(async () => {
    await writeFile(cleanupPath, 'stop this fixture only')
    await pangeaAcp.dispose()
    await rm(cwd, { recursive: true, force: true })
  })
  await mkdir(path.join(cwd, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents/pangea/dsh.md'), 'fixture')
  await writeFile(configPath, JSON.stringify({ auditPath, cleanupPath }))
  const learn = createLiveSkillLearner({ pangeaAcp, agents: { get: () => ({ id: 'owner' }) } }, {
    createSession: async () => 'owner', resolveModel: async () => undefined,
  })
  const args = { cwd, record: { id: 'fixture', provider_id: 'pangea-nga' },
    prompt: 'PROBE_FIRST_BUSINESS_PROMPT', signal: new AbortController().signal }
  await assert.rejects(learn({ ...args, scratchDirectory: path.join(cwd, 'failed'),
    onStarted: async () => { throw new Error('write refused') } }), /write refused/)
  await learn({ ...args, scratchDirectory: path.join(cwd, 'ok'),
    onStarted: async session => {
      assert.ok(session.agent_session_id)
      assert.equal(session.owner_session_id, 'owner')
      await appendFile(auditPath, JSON.stringify({ event: 'binding', sessionId: session.remote_session_id }) + '\n')
    } })
  const rows = (await readFile(auditPath, 'utf8')).trim().split('\n').map(row => JSON.parse(row))
    .filter(row => ['new_session', 'binding', 'business_prompt'].includes(row.event))
  assert.deepEqual(rows.map(row => row.event), ['new_session', 'new_session', 'binding', 'business_prompt'])
  assert.notEqual(rows[0].sessionId, rows[1].sessionId)
  assert.equal(rows[2].sessionId, rows[1].sessionId)
  assert.equal(rows[3].sessionId, rows[1].sessionId)
})
