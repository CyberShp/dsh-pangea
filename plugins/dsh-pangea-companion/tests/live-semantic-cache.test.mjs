import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { getEventListeners } from 'node:events'
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createSemanticCache } from '../src/live-semantic-cache.js'

const keyOf = value => createHash('sha256').update(value).digest('hex')
const validate = v => v?.read === true && typeof v?.object === 'string'
const value = { read: true, object: 'test-42' }

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'intent-cache-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cacheRoot = path.join(root, 'private')
  const dataRoot = path.join(root, 'workspace')
  await mkdir(dataRoot)
  const make = (settings = {}) => createSemanticCache({ cacheRoot, ...options, ...settings })
  const cache = make()
  const request = { dataRoot, key: keyOf('parser:model:private-source'), validate, compute: async () => ({ ...value }) }
  const get = (overrides = {}, instance = cache) => instance.getOrCompute({ ...request, ...overrides })
  const files = async () => (await readdir(cacheRoot)).filter(f => f.endsWith('.dat')).map(f => path.join(cacheRoot, f))
  return { root, cacheRoot, dataRoot, make, get, files }
}

test('persistent entries are scoped to the original project, key, and parser validator', async t => {
  const { root, cacheRoot, dataRoot, make, get, files } = await fixture(t)
  assert.deepEqual(await get(), { status: 'miss', value })
  const [file] = await files()
  const stored = await readFile(file)
  assert.equal(stored.includes('private-source'), false)
  assert.equal(stored.includes(dataRoot), false)
  assert.deepEqual(await readdir(dataRoot), [])
  if (process.getuid) {
    for (const f of [file, cacheRoot, path.join(cacheRoot, 'intent-v1.key')]) assert.equal((await stat(f)).mode & 0o077, 0)
  }
  const compute = async () => assert.fail('cache hit unexpectedly requested a model')
  assert.deepEqual(await get({ compute }, make()), { status: 'hit', value })
  const fresh = await get({ dataRoot: path.join(root, 'project-2') })
  assert.equal(fresh.status, 'miss')
  assert.equal((await get({ key: keyOf('other-model') })).status, 'miss')
  assert.equal((await files()).length, 3)
  const newer = { read: true, object: 'x-43' }
  assert.deepEqual(await get({ validate: x => x?.object === newer.object, compute: async () => newer }),
    { status: 'miss', value: newer })
})

test('rejects modified, oversized and cross-project replayed records even if the schema matches', async t => {
  const { root, get, files } = await fixture(t)
  await get()
  const [file] = await files()
  const original = await readFile(file)
  const altered = Buffer.from(original)
  altered.write('test-84', original.indexOf(value.object))
  for (const bytes of [altered, Buffer.from('not-json'), Buffer.alloc(32769)]) {
    await writeFile(file, bytes)
    assert.deepEqual(await get(), { status: 'miss', value })
  }
  const other = { dataRoot: path.join(root, 'other') }
  await get(other)
  const destination = (await files()).find(f => f !== file)
  await writeFile(destination, original)
  assert.equal((await get(other)).status, 'miss')
})

test('oversized intent, unavailable store, writable project or invalid signing key fall back without persistence', async t => {
  const { cacheRoot, dataRoot, root, get, make, files } = await fixture(t)
  const giant = { ...value, object: 'q'.repeat(34000) }
  assert.deepEqual(await get({ compute: async () => giant }), { value: giant, status: 'uncached' })
  assert.deepEqual(await files(), [])
  const nested = path.join(dataRoot, 'forged')
  assert.deepEqual(await get({}, make({ cacheRoot: nested })), { status: 'uncached', value })
  assert.deepEqual(await readdir(dataRoot), [])
  const badRoot = path.join(root, 'not-directory')
  await writeFile(badRoot, 'owned')
  assert.equal((await get({}, make({ cacheRoot: badRoot }))).status, 'uncached')
  assert.equal(await readFile(badRoot, 'utf8'), 'owned')
  await writeFile(path.join(cacheRoot, 'intent-v1.key'), 'altered')
  assert.equal((await get()).status, 'uncached')
  assert.deepEqual(await files(), [])
})

test('never follows directory and file redirects or uses a world-writable cache', { skip: !process.getuid }, async t => {
  const { root, cacheRoot, get, make, files } = await fixture(t)
  const redirect = path.join(root, 'alias')
  await get()
  await symlink(cacheRoot, redirect)
  assert.equal((await get({}, make({ cacheRoot: redirect }))).status, 'uncached')
  const [file] = await files()
  const external = path.join(root, 'external')
  await writeFile(external, await readFile(file), { mode: 0o600 })
  const unchanged = await readFile(external)
  await rm(file)
  await symlink(external, file)
  assert.equal((await get()).status, 'miss')
  assert.deepEqual(await readFile(external), unchanged)
  await chmod(cacheRoot, 0o777)
  assert.equal((await get()).status, 'uncached')
})

test('bounded records expire and do not remove unrelated files', async t => {
  const { get, cacheRoot, files } = await fixture(t, { ttlMs: 5, maxEntries: 2 })
  await get()
  await wait(12)
  assert.equal((await get()).status, 'miss')
  const marker = path.join(cacheRoot, 'unrelated.dat')
  await writeFile(marker, 'retain')
  for (const k of ['1','2','3']) assert.equal((await get({ key: keyOf(k) })).status, 'miss')
  assert.equal((await files()).length, 3) // two entries plus unrelated.dat
  assert.equal(await readFile(marker, 'utf8'), 'retain')
  assert.equal((await readdir(cacheRoot)).some(n => n.endsWith('.tmp')), false)
})

test('isolates shared reader results, suppresses duplicate concurrent work and retries failed computes', async t => {
  const { get } = await fixture(t)
  await assert.rejects(get({ compute: async () => { throw new Error('unavailable') } }), /unavailable/)
  await assert.rejects(get({ compute: async () => ({ read: false }) }), /校验/)
  await assert.rejects(get({ key: '../intent.key' }), /请求/)
  let calls = 0
  const compute = async () => { calls++; await wait(30); return { ...value } }
  const jobs = await Promise.all(Array.from({ length: 9 }, () => get({ compute })))
  assert.equal(calls, 1)
  assert.equal(jobs.filter(r => r.status === 'miss').length, 1)
  assert.equal(jobs.filter(r => r.status === 'shared').length, 8)
  jobs[0].value.object = 'mutated'
  assert.deepEqual(jobs[1].value, value)
})

test('one reader can cancel without aborting another attached consumer', { timeout: 5000 }, async t => {
  const { get } = await fixture(t)
  const first = new AbortController(), second = new AbortController()
  const started = Promise.withResolvers(), done = Promise.withResolvers()
  const compute = async ({ signal }) => { started.resolve(signal); return done.promise }
  const one = get({ signal: first.signal, compute })
  const internal = await started.promise
  const two = get({ signal: second.signal, compute })
  while (!getEventListeners(second.signal, 'abort').length) await wait(2)
  first.abort()
  await assert.rejects(one, { name: 'AbortError' })
  assert.equal(internal.aborted, false)
  done.resolve(value)
  assert.deepEqual(await two, { status: 'shared', value })
  assert.equal(getEventListeners(second.signal, 'abort').length, 0)
  assert.equal((await get()).status, 'hit')
})

test('last cancellation aborts a running parser and lets a new request start independently', async t => {
  const { get } = await fixture(t)
  const started = Promise.withResolvers(), done = Promise.withResolvers()
  const controller = new AbortController()
  const run = get({ signal: controller.signal, compute: async ({ signal }) => { started.resolve(signal); return done.promise } })
  const internal = await started.promise
  controller.abort()
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(internal.aborted, true)
  await assert.rejects(get({ signal: controller.signal }), { name: 'AbortError' })
  assert.equal((await get()).status, 'miss')
  done.resolve({ ...value, object: 'stale' })
  assert.deepEqual(await get(), { value, status: 'hit' })
})
