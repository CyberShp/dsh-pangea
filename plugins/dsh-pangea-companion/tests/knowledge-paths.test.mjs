import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readVerifySettings, saveVerifySettings } from '../src/pangea-verify-bridge.js'

test('explicit settings win, clearing restores deployed paths and unrelated saves do not pin them', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pack-settings-'))
  const local = 'PANGEA_VERIFY_KNOWLEDGE_PACK', official = 'PANGEA_VERIFY_OFFICIAL_KNOWLEDGE_PACK'
  const before = {...process.env}
  t.after(async () => {
    for (const key of [local,official]) {
      if (before[key] === undefined) delete process.env[key]
      else process.env[key] = before[key]
    }
    await rm(root, {recursive:true, force:true})
  })
  process.env[local] = join(root,'local')
  process.env[official] = join(root,'official')
  const saved = {knowledge_pack_dir:join(root,'mine'), official_knowledge_pack_dir:join(root,'team')}
  const check = (info, localDir = process.env[local], officialDir = process.env[official]) => {
    assert.equal(info.knowledge_pack_dir, localDir)
    assert.equal(info.official_knowledge_pack_dir, officialDir)
  }
  check(await readVerifySettings(root))
  await saveVerifySettings(root, saved)
  check(await readVerifySettings(root), saved.knowledge_pack_dir, saved.official_knowledge_pack_dir)
  check(await saveVerifySettings(root, {knowledge_pack_dir:'',official_knowledge_pack_dir:''}))
  await saveVerifySettings(root, {official_git_branch:'main'})
  process.env[official] = join(root,'new-team')
  check(await readVerifySettings(root))
  await assert.rejects(saveVerifySettings(root, {knowledge_pack_dir:process.env[official]}),/双目录/)
})
