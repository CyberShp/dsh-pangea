import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { extractCardFromLiveVerification, loadPangeaVerify, verifySettingsPath } from '../src/pangea-verify-bridge.js'

const engine = await loadPangeaVerify()
async function fixture(t) {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'lv-preview-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const packDir = path.join(dataRoot, 'pack')
  await mkdir(path.dirname(verifySettingsPath(dataRoot)), { recursive: true })
  await writeFile(verifySettingsPath(dataRoot), JSON.stringify({ knowledge_pack_dir: packDir }))
  const record = {
    id: 'lv-1', status: 'confirmed', confirmed_at: 'now', fault_injection_build_id: 'b1',
    targets: [{ target_key: 'A', title: '甲' }, { target_key: 'B', title: '乙' }],
    confirmed_verdicts: [
      { target_key: 'A', verdict: 'excluded', evidence_command_ids: ['start', 'check'], cleanup_verified: true },
      { target_key: 'B', verdict: 'blocked', evidence_command_ids: ['other'], cleanup_verified: false },
    ],
    preflight: { ok: true, checks: [{ kind: 'ssh', ok: true, command_id: 'pre' }] },
    cleanup: { status: 'ok', steps: [{ command_id: 'clean', ok: true }] },
  }
  const transcriptEntries = ['pre', 'start', 'check', 'other', 'clean'].map(command_id => ({
    command_id, command: 'echo ' + command_id, target: 'host', kind: 'exec', success: true,
    phase: command_id === 'pre' ? 'preflight' : command_id === 'clean' ? 'cleanup' : 'worker',
  }))
  const transcriptPath = path.join(dataRoot, 'transcript.jsonl')
  await writeFile(transcriptPath, transcriptEntries.map(e => JSON.stringify(e)).join('\n') + '\n')
  const request = patch => extractCardFromLiveVerification({ dataRoot, record, transcriptEntries, transcriptPath, ...patch })
  const preview = targetKey => request({ targetKey, previewOnly: true })
  const save = view => request({ targetKey: view.target_key, previewRevision: view.preview_revision, promote: true })
  return { preview, save, packDir, record, transcriptEntries }
}
const requiresVerify = { skip: !engine?.mod?.extractCardDraftFromTranscript && 'Requires pangea-verify' }
test('preview is read-only and target-specific and cannot be replayed across targets or revisions', requiresVerify, async t => {
  const { preview, save, packDir, record } = await fixture(t)
  await assert.rejects(preview(''), /唯一/)
  const a = await preview('A'), b = await preview('B')
  await assert.rejects(readdir(packDir), { code: 'ENOENT' })
  assert.equal(a.eligible, true, JSON.stringify(a.warnings))
  assert.equal(b.eligible, false)
  assert.deepEqual(a.shared_cleanup, ['clean'])
  assert.notEqual(a.card.id, b.card.id)
  assert.deepEqual(a.card.execute.map(s => s.command), ['echo start'])
  assert.deepEqual(a.card.verify_effect.map(s => s.command), ['echo check'])
  assert.match(b.card.title, /乙/)
  assert.doesNotMatch(JSON.stringify(b.card), /echo start|echo check/)
  await assert.rejects(save({ ...a, target_key: 'B' }), { statusCode: 409 })
  assert.equal((await save(b)).card.status, 'draft')
  const result = await save(a)
  assert.equal(result.promoted, true, result.promote_warning)
  assert.equal(result.card.status, 'verified')
  await assert.rejects(save(a), { statusCode: 409 })
  record.cleanup.status = 'failed'
  await assert.rejects(save(a), { statusCode: 409 })
  assert.equal((await preview('A')).eligible, false)
})

test('missing, blocked, duplicate and shared evidence never fall back to other worker commands', requiresVerify, async t => {
  const { preview, save, record, transcriptEntries } = await fixture(t)
  for (const ids of [[], ['absent'], ['clean'], ['pre']]) {
    record.confirmed_verdicts[1].evidence_command_ids = ids
    const b = await preview('B')
    assert.equal(b.can_save, false)
    assert.deepEqual(b.card.execute, [])
    await assert.rejects(save(b), { statusCode: 400 })
  }
  record.confirmed_verdicts[1].evidence_command_ids = ['start']
  assert.equal((await preview('A')).eligible, false)
  transcriptEntries.push({ ...transcriptEntries[1] })
  assert.equal((await preview('B')).can_save, false)
  transcriptEntries.pop()
  transcriptEntries[1].blocked = true
  assert.equal((await preview('B')).can_save, false)
})

test('empty cleanup cannot be promoted even if the saved verdict claims it was confirmed', requiresVerify, async t => {
  const { preview, save, record, transcriptEntries } = await fixture(t)
  record.cleanup.steps = []
  transcriptEntries.pop()
  const a = await preview('A')
  assert.equal(a.eligible, false)
  assert.match(a.warnings.join(' '), /清理/)
  assert.equal((await save(a)).card.status, 'draft')
})
