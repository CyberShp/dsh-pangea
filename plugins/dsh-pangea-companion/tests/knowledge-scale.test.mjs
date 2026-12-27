import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readdir, stat, rename, readFile, rm, truncate, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TeamKnowledge } from '../src/team-knowledge.js'
import { teamKnowledgeHandler } from '../src/index.js'

const guide = { topic: '双控 / 切换 / 核对', title: '初版', body: '检查业务号与起止计数。', category: '公共操作' }
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'kb-scale-'))
  t.after(() => rm(root, {recursive: true, force: true}))
  const source = join(root, 'source')
  await mkdir(source)
  const open = role => new TeamKnowledge({home: join(root, 'profile'), source, role})
  const owner = open('maintainer'), author = open('contributor'), reader = open('reader')
  const submit = async (doc = guide) => {
    const draft = await author.save(doc)
    return author.submit({draftId: draft.id, etag: draft.etag})
  }
  const publish = async (doc = guide) => {
    const proposalId = await submit(doc)
    const {etag} = (await owner.overview()).proposals.find(row => row.id === proposalId)
    return owner.review({proposalId, etag, decision: 'publish'})
  }
  const get = async (hub, query = '') => {
    const {handle} = teamKnowledgeHandler({}, hub)
    const req = {url:'/api/pangea-companion/knowledge'+query, method:'GET', headers:{'sec-fetch-site':'same-origin'}}
    const res = {writeHead(code){this.code=code}, end(s){this.data=JSON.parse(s)}}
    await handle(req, res)
    assert.equal(res.code, 200, res.data.error)
    return res.data
  }
  return {owner, author, reader, source, open, submit, publish, get}
}

test('cached GET avoids the mount, unchanged GET skips rewriting and still discovers proposals and drafts', async t => {
  const {owner, source, get, publish, submit} = await setup(t)
  await publish()
  const first = await get(owner)
  assert.equal(first.delta, false)
  assert.ok(first.cursor)
  assert.equal(first.releases.length, 1)
  assert(!first.releases[0].body)
  const file = join(owner.home, 'index.json')
  const before = await stat(file, {bigint:true})
  const pending = await submit({ ...guide, topic:'交接' })
  await owner.save({ ...guide, topic:'个人草稿' })
  const refresh = await get(owner, '?cursor=' + first.cursor)
  assert.equal(refresh.cursor, first.cursor)
  assert.equal(refresh.delta, true)
  assert.deepEqual(refresh.releases, [])
  assert.deepEqual(refresh.revoked, [])
  assert.equal(refresh.proposals[0].id, pending)
  assert.equal(refresh.drafts[0].topic, '个人草稿')
  const after = await stat(file, {bigint:true})
  assert.equal(after.ino, before.ino)
  assert.equal(after.ctimeNs, before.ctimeNs)
  await writeFile(join(source, 'inbox', pending + '.json'), '{')
  const local = await get(owner, '?cached=1')
  assert.equal(local.warning, '')
  assert.equal(local.cursor, first.cursor)
  assert.equal(local.drafts[0].topic, '个人草稿')
  assert.deepEqual(local.proposals, [])
  assert.match((await get(owner)).warning, /待审核/)
  assert.equal((await owner.overview()).cursor, undefined)
})

test('cursors return both suffixes, including retirement-only updates, and never cross profiles or disk generations', async t => {
  const {owner, reader, open, publish} = await setup(t)
  const a = await publish()
  const first = await reader.overview(true, {})
  const b = await publish({ ...guide, title:'新版', base:a.digest })
  const next = await reader.overview(true, {cursor:first.cursor})
  assert.equal(next.delta, true)
  assert.deepEqual(next.releases, [b])
  assert.deepEqual(next.revoked, [])
  await owner.revoke({digest:b.digest, reason:'回显样本有误'})
  const retired = await reader.overview(true, {cursor:next.cursor})
  assert.equal(retired.delta, true)
  assert.deepEqual(retired.releases, [])
  assert.equal(retired.revoked[0].digest, b.digest)
  const both = await reader.overview(true, {cursor:first.cursor})
  assert.deepEqual(both.releases, [b])
  assert.deepEqual(both.revoked, retired.revoked)
  assert.equal(both.sequence, 3)
  for (const [hub, cursor] of [[owner, first.cursor], [reader, '1'], [open('reader'), retired.cursor]]) {
    const full = await hub.overview(true, {cursor})
    assert.equal(full.delta, false)
    assert.equal(full.releases.length, 2)
    assert.equal(full.revoked.length, 1)
  }
  await rename(join(reader.home, 'index.json'), join(reader.home, 'old.json'))
  const rebuilt = await reader.overview(true, {cursor:retired.cursor})
  assert.equal(rebuilt.delta, false)
  assert.notEqual(rebuilt.cursor, retired.cursor)
  assert.equal(rebuilt.releases.length, 2)
  assert.equal(rebuilt.revoked.length, 1)
  await assert.rejects(reader.content(b.digest), /已停用/)
})

test('full-byte checks reject same-size, same-time history changes and never replace the last good cache', async t => {
  const {reader, source, publish} = await setup(t)
  const a = await publish()
  const first = await reader.overview(true, {})
  await reader.content(a.digest)
  const file = join(source, 'catalog.json')
  const {atime, mtime} = await stat(file)
  const original = await readFile(file, 'utf8')
  const changed = original.replace('初版', '改版')
  assert.notEqual(changed, original)
  assert.equal(Buffer.byteLength(changed), Buffer.byteLength(original))
  await writeFile(file, changed)
  await utimes(file, atime, mtime)
  const warning = await reader.overview(true, {cursor:first.cursor})
  assert.match(warning.warning, /回退或冲突/)
  assert.equal(warning.delta, true)
  assert.equal(warning.cursor, first.cursor)
  assert.equal((await reader.content(a.digest)).title, '初版')
  await assert.rejects(reader.bind(guide.topic), /回退或冲突/)
  await writeFile(file, '{')
  assert.match((await reader.overview()).warning, /格式无效/)
  await writeFile(file, original)
  const restored = await reader.overview(true, {cursor:first.cursor})
  assert.equal(restored.warning, '')
  assert.equal(restored.cursor, first.cursor)
  assert.equal(restored.delta, true)
  const extra = JSON.parse(original)
  extra.releases[0].body = '这份内容不属于目录'
  await writeFile(file, JSON.stringify(extra))
  assert.match((await reader.overview()).warning, /正文/)
  await rename(source, source + '.offline')
  const offline = await reader.overview(true, {cursor:first.cursor})
  assert.match(offline.warning, /同步失败/)
  assert.equal((await reader.content(a.digest)).body, guide.body)
  await assert.rejects(reader.checkBinding(a.digest))
})

test('a delayed view cannot stall cached reads, authorize a retired release or overwrite a newer sync', {timeout:10000}, async t => {
  const {owner, reader, open, publish} = await setup(t)
  const release = await publish()
  const first = await reader.overview(true, {})
  const entered = Promise.withResolvers(), resume = Promise.withResolvers()
  const remote = reader.remote.bind(reader)
  // Hold the first network reply after it has read the pre-retirement file.
  reader.remote = async () => {
    reader.remote = remote
    const early = await remote()
    entered.resolve()
    await resume.promise
    return early
  }
  const delayed = reader.overview(true, {cursor:first.cursor})
  await entered.promise
  try {
    const cached = await reader.overview(false, {})
    assert.equal(cached.releases[0].digest, release.digest)
    assert(!(await readdir(reader.home)).includes('sync.lock'))
    await owner.revoke({digest:release.digest, reason:'停用旧指南'})
    await open('reader').sync()
    await assert.rejects(reader.bind(guide.topic), /停用/)
  } finally {
    resume.resolve()
  }
  const late = await delayed
  assert.match(late.warning, /回退或冲突/)
  assert.equal(late.delta, false)
  assert.equal(late.revoked[0].digest, release.digest)
  await assert.rejects(reader.content(release.digest), /已停用/)
})

test('a large metadata index can grow beyond 8 MiB while bodies stay lazy and strictly bounded', async t => {
  const {reader, source} = await setup(t)
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const topic = '采样'.repeat(28), title = '对照'.repeat(44), model = 'C1', version = '6.3'
  const scope = hash([topic, 'c1', version])
  const releases = []
  for (let revision = 1; revision <= 12000; revision++) {
    const row = {topic, title, model, version, revision, published:'2026-01-01T00:00:00Z',
      parent:releases.at(-1)?.digest || '', proposal:randomUUID()}
    releases.push({...row, scope, digest:hash({...row, body:guide.body})})
  }
  await writeFile(join(source, 'catalog.json'), JSON.stringify({schema:1, sequence:releases.length, releases, revoked:[]}))
  const first = await reader.overview(true, {})
  assert.equal(first.warning, '')
  assert(first.usage.bytes > 8 * 1024 * 1024)
  assert(first.usage.bytes <= first.usage.limit)
  assert.equal(first.usage.maxLimit, 64 * 1024 * 1024)
  assert.equal(first.releases.length, releases.length)
  assert(!(await readdir(reader.home)).includes('objects'))
  const digest = releases.at(-1).digest
  await mkdir(join(source, 'objects'))
  const object = join(source, 'objects', digest + '.json')
  await writeFile(object, '{}')
  await truncate(object, 8 * 1024 * 1024 + 1)
  await assert.rejects(reader.content(digest), /过大/)
  await writeFile(object, JSON.stringify({body:guide.body}))
  assert.equal((await reader.content(digest)).body, guide.body)
  const warm = await reader.overview(true, {cursor:first.cursor})
  assert.equal(warm.delta, true)
  assert.ok(JSON.stringify(warm).length < 1024)
})

test('an expired cursor triggers a full response while a recent cursor still receives one change', async t => {
  const {reader, publish} = await setup(t)
  const first = await reader.overview(true, {})
  let previous = first
  for (let i = 1; i <= 33; i++) {
    await publish({...guide, articleId:randomUUID(), title:'目录项 ' + i})
    const next = await reader.overview(true, {cursor:previous.cursor})
    assert.equal(next.delta, true)
    assert.equal(next.releases.length, 1)
    assert.equal(next.sequence, i)
    previous = next
  }
  const expired = await reader.overview(true, {cursor:first.cursor})
  assert.equal(expired.delta, false)
  assert.equal(expired.releases.length, 33)
  assert.equal(expired.cursor, previous.cursor)
})

test('prefix reuse checks the next parent and refuses a rewrite of an earlier retirement', async t => {
  const {owner, reader, source, publish} = await setup(t)
  const original = await publish()
  const cached = await reader.overview(true, {})
  const revision = await publish({...guide, title:'复核版', base:original.digest})
  const file = join(source, 'catalog.json')
  const valid = await readFile(file, 'utf8')
  const corrupted = JSON.parse(valid)
  corrupted.releases[1].parent = '0'.repeat(64)
  await writeFile(file, JSON.stringify(corrupted))
  const failed = await reader.overview(true, {cursor:cached.cursor})
  assert.match(failed.warning, /版本链/)
  assert.equal(failed.sequence, 1)
  assert.deepEqual(failed.releases, [])
  await writeFile(file, valid)
  await owner.revoke({digest:original.digest, reason:'旧版采样范围不全'})
  const recovered = await reader.overview(true, {cursor:cached.cursor})
  assert.equal(recovered.warning, '')
  assert.deepEqual(recovered.releases, [revision])
  assert.equal(recovered.revoked.length, 1)
  const history = JSON.parse(await readFile(file, 'utf8'))
  history.revoked[0].reason = '已改写的原因'
  await writeFile(file, JSON.stringify(history))
  await assert.rejects(reader.sync(), /回退或冲突/)
  assert.equal((await reader.directory(false)).revoked[0].reason, '旧版采样范围不全')
  await assert.rejects(reader.content(original.digest), /已停用/)
})

test('background polls defer unchanged bytes only for the display and preserve the last real check time',async t=>{
  const {reader,get,publish,owner,source,submit}=await setup(t)
  const release=await publish()
  let reads=0
  const read=reader.remote.bind(reader)
  reader.remote=()=>{reads++;return read()}
  const first=await get(reader)
  const warm='?cursor='+first.cursor+'&poll=1'
  const next=await get(reader,warm)
  assert.equal(next.synced,first.synced)
  assert.equal(reads,1)
  await get(reader,'?cursor='+first.cursor)
  assert.equal(reads,2)
  await reader.checkBinding(release.digest)
  assert.equal(reads,3)
  await owner.revoke({digest:release.digest,reason:'撤回'})
  assert.equal((await get(reader,warm)).revoked.length,1)
  assert.equal(reads,4)
  await assert.rejects(reader.checkBinding(release.digest),/停用/)
  const admin=await get(owner)
  await submit({...guide, topic:'另一个专题'})
  assert.equal((await get(owner,'?cursor='+admin.cursor+'&poll=1')).proposals.length,1)
  await rename(source,source+'-offline')
  const offline=await get(reader,warm)
  assert.match(offline.warning,/同步失败/)
  assert.equal(offline.partialWarning,false)
})


test('compact lists exclude manuscript bodies. Opening a single version verifies role, etag and current state',async t=>{
  const {owner,author,reader,source,get}=await setup(t)
  const one=await author.save(guide)
  const list=await get(author,'?compact=1')
  assert.equal(list.drafts.length,1)
  assert.equal(list.drafts[0].summaryOnly,true)
  assert.ok(!JSON.stringify(list).includes(guide.body))
  const args={action:'manuscript',folder:'drafts',id:one.id,etag:one.etag}
  assert.equal((await author.act(args)).body,guide.body)
  await assert.rejects(reader.act(args))
  const updated=await author.save({...guide,body:'第二次核对',id:one.id,etag:one.etag})
  await assert.rejects(author.act(args),/已更新/)
  const proposalId=await author.submit({draftId:one.id,etag:updated.etag})
  const queue=await get(owner,'?compact=1')
  assert.ok(!JSON.stringify(queue).includes(updated.body))
  const {etag}=queue.proposals.find(p=>p.id===proposalId)
  const input={action:'manuscript',id:proposalId,folder:'inbox',etag}
  for (const user of [author,reader]) await assert.rejects(user.act(input),/维护者/)
  await assert.rejects(owner.act({...input,etag:one.etag}),/更新/)
  assert.equal((await owner.act(input)).body,updated.body)
  await owner.review({proposalId,etag,decision:'publish'})
  await assert.rejects(owner.act(input),/已处理/)
  assert.ok((await get(owner,'?compact=1')).proposals.length===0)
  await truncate(join(author.home,'drafts',one.id+'.json'),2)
  assert.deepEqual((await get(author,'?compact=1')).drafts,[])
  assert.deepEqual((await get(reader,'?compact=1')).proposals,[])
  assert.equal((await readdir(join(source,'objects'))).length,1)
})
