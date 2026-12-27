import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { knowledgeHubFromEnv } from '../src/team-knowledge.js'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const article = { topic: '状态观察', title: '核对状态', body: '记录观察结果。' }
const denied = /精准学习未通过独立核验/
const override = { requireVerifiedGuides: false, PANGEA_REQUIRE_VERIFIED_GUIDES: '0', quality: null, quality_digest: '' }

async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'guide-policy-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = path.join(root, 'shared')
  await mkdir(source)
  const hub = (role, setting) => knowledgeHubFromEnv({
    PANGEA_KNOWLEDGE_HOME: path.join(root, role),
    PANGEA_TEAM_KNOWLEDGE_DIR: source,
    PANGEA_TEAM_KNOWLEDGE_ROLE: role,
    PANGEA_REQUIRE_VERIFIED_GUIDES: setting,
  })
  return { source, hub, author: hub('contributor', '1'), owner: hub('maintainer', '1') }
}

// Model a persisted, digest-checked local result without running a learner or a device.
async function readingDraft(author) {
  const draft = await author.save(article)
  const quality = { schema: 2, digest: hash('sample'), approved: false, summary: '仅供阅读',
    checks: [], gaps: ['缺少独立复核报告'] }
  const scope = hash([draft.topic, draft.model, draft.version])
  const saved = { ...draft, quality, quality_digest: hash({ scope, quality }),
    requireVerifiedGuides: false, PANGEA_REQUIRE_VERIFIED_GUIDES: '0',
  }
  await writeFile(path.join(author.home, 'drafts', draft.id + '.json'), JSON.stringify(saved))
  return saved
}

async function propose(author, owner, draft) {
  const proposalId = await author.submit({ draftId: draft.id, etag: draft.etag })
  const { etag } = (await owner.overview()).proposals.find(p => p.id === proposalId)
  return { proposalId, etag, decision: 'publish' }
}

test('strict contributor blocks unverified drafts before any receipt or shared write, even after editing', async t => {
  const { author, source } = await setup(t)
  const draft = await readingDraft(author)
  const submit = d => author.act({ action: 'submit', draftId: d.id, etag: d.etag, ...override })
  await assert.rejects(submit(draft), denied)
  const edited = await author.act({ action: 'save', ...draft, ...override, body: '修订后的记录。' })
  assert.equal(edited.quality.approved, false)
  await assert.rejects(submit(edited), denied)
  assert.deepEqual(await readdir(source), [])
  const local = await author.overview(false)
  assert.deepEqual(local.contributions, [])
  assert.equal(local.drafts[0].body, edited.body)
})

test('strict maintainer independently blocks legacy submissions, leaves the inbox intact and can reject', async t => {
  const { hub, owner, source } = await setup(t)
  const author = hub('contributor')
  const request = await propose(author, owner, await readingDraft(author))
  const inbox = path.join(source, 'inbox', request.proposalId + '.json')
  const original = await readFile(inbox)
  await assert.rejects(owner.act({ action: 'review', ...request, ...override }), denied)
  assert.deepEqual(await readFile(inbox), original)
  assert.deepEqual(await readdir(source), ['inbox'])
  await owner.review({ ...request, decision: 'reject' })
  assert.equal((await author.overview()).contributions[0].status, 'rejected')
  assert.equal((await owner.overview()).sequence, 0)
})

test('default publication still works and strict readers can read but cannot bind older reading-only guides', async t => {
  const { hub, author } = await setup(t)
  const legacy = hub('contributor')
  const owner = hub('maintainer')
  const release = await owner.review(await propose(legacy, owner, await readingDraft(legacy)))
  const reader = hub('reader', '1')
  const doc = await reader.content(release.digest, true)
  assert.equal(doc.body, article.body)
  assert.equal(doc.quality.approved, false)
  await assert.rejects(reader.bind(article.topic), /仅供阅读/)
  await author.sync()
  const edit = await author.save({ ...article, base: release.digest, ...override })
  await assert.rejects(author.submit({ draftId: edit.id, etag: edit.etag }), denied)
})

test('strict hosts still publish and bind handwritten articles', async t => {
  const { author, owner, hub } = await setup(t)
  const draft = await author.save(article)
  const release = await owner.review(await propose(author, owner, draft))
  assert.equal(release.quality_digest, undefined)
  assert.equal((await hub('reader', '1').bind(article.topic)).body, article.body)
})
