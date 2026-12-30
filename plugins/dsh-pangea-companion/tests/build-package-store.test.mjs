import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFile, copyFile, link, lstat, mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { BuildAutomation } from '../src/build-automation.js'
import { hash } from '../src/build-package-files.js'

const payload = Buffer.from('abcdefgh')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const artifact = { package_id: 'main', artifact_ref: 'frozen-obj', package_sha256: sha(payload), file_name: 'product.zip' }
const context = { variant: 'hitest', checkout_status: 'unverified',
  repositories: [{ repo_id: 'storage', branch: 'personal', commit: 'a'.repeat(40) }],
  checkout_repositories: [{ repo_id: 'MANIFEST', commit: 'b'.repeat(40) }],
  tasks: [{ run_id: 'run-1', task_id: 'task-1' }, { run_id: 'run-2', task_id: 'task-2' }] }
const job = { build_id: 'bundle', request_id: 'request-01', job_id: 'job-01', state: 'succeeded', provider: 'build',
  package_context: context, artifacts: [artifact] }
const receipt = { build_id: job.build_id, auto_request_id: job.request_id, auto_job_id: job.job_id,
  package_id: artifact.package_id, package_sha256: artifact.package_sha256 }
const read = async path => JSON.parse(await readFile(path, 'utf8'))
const failure = code => { throw Object.assign(new Error('private data'), { code }) }

async function fixture(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'build-package-')))
  const data = join(base, 'PANGEA-Data')
  const instance = join(data, 'instances', 'workbench')
  const root = join(instance, 'work', 'pangea-data')
  const home = join(instance, 'dsh')
  await mkdir(root, { recursive: true })
  await mkdir(home)
  const binding = { kind: 'skill', provider: 'build', provider_id: 'd'.repeat(64), fetch: true,
    tools: { start: 'start', status: 'status', artifacts: 'artifacts' },
    main_package: { variant: 'hitest', include: ['hitest'], exclude: ['symbols'] } }
  const key = hash([binding.provider_id, binding.tools, binding.main_package])
  const calls = []
  const f = { base, data, instance, root, home, binding, calls }
  const ctx = { serial: async (event, call) => {
    assert.equal(event, 'pangea/build-fetch')
    assert.equal(call.input.offset, (await lstat(call.target)).size)
    assert.ok(call.target.endsWith('.part'))
    assert.equal((await lstat(call.target)).nlink, 1)
    assert.deepEqual(call.main_package, binding.main_package)
    calls.push(call)
    if (f.transport) return f.transport(call)
    await appendFile(call.target, payload.subarray(call.input.offset))
    return { complete: true, total_bytes: payload.length }
  } }
  f.boot = async () => {
    await f.ci?.stop()
    f.ci = new BuildAutomation(ctx, {}, { home, root })
    f.ci.config = async () => ({ binding })
    await f.ci.restore()
    f.store = f.ci.packages
  }
  await f.boot()
  t.after(async () => { await f.ci.stop(); await rm(base, { recursive: true, force: true }) })
  f.query = () => f.ci.request(root, { view: 'pipeline-packages' })
  f.action = (op, row) => f.ci.request(root, { action: 'pipeline-package-' + op, id: row?.id })
  f.config = (directory = '', auto_fetch = false, fetch_timeout_minutes = 6) =>
    f.ci.request(root, { action: 'pipeline-packages-config', directory, auto_fetch, fetch_timeout_minutes })
  f.remember = async (record = job) => {
    const frozen = { ...record, binding_key: key }
    await writeFile(f.ci.file(record.build_id), JSON.stringify([frozen, ...await f.ci.history(record.build_id)]))
    await f.store.remember(frozen, true)
    return (await f.query()).packages.find(row => row.request_id === record.request_id)
  }
  f.idle = async () => {
    while (f.store.running.size) await Promise.all([...f.store.running.values()].map(task => task.promise))
    return (await f.query()).packages[0]
  }
  return f
}

test('网络中断以实际落盘长度续传，超时独立，索引保存冻结身份、提交、检出和任务', async t => {
  const f = await fixture(t)
  await f.config('', true)
  f.transport = async ({ target, input }) => {
    if (!input.offset) {
      await appendFile(target, payload.subarray(0, 3))
      failure('FETCH_NETWORK')
    }
    await appendFile(target, payload.subarray(input.offset))
    return { complete: true }
  }
  await f.remember()
  const row = await f.idle()
  assert.equal(row.state, 'ready')
  assert.deepEqual(f.calls.map(c => c.input.offset), [0, 3])
  assert.ok(f.calls.every(c => c.timeout_ms === 360000))
  assert.deepEqual(row.checkout_repositories, context.checkout_repositories)
  const saved = await read(f.store.indexFile(row.id))
  assert.equal(saved.state, 'verified')
  assert.equal(saved.source, 'auto')
  assert.equal(saved.actual_size, payload.length)
  assert.ok(Date.parse(saved.verified_at))
  for (const field of ['build_id', 'request_id', 'job_id', 'provider']) assert.equal(saved[field], job[field])
  for (const field of Object.keys(artifact)) assert.equal(saved[field], artifact[field])
  for (const field of Object.keys(context)) assert.deepEqual(saved[field], context[field])
  assert.equal(saved.root, join(f.instance, 'artifacts'))
  assert.equal(saved.relative_path, relative(saved.root, row.path))
  assert.equal(saved.relative_path.split(sep).length, 4)
  await f.boot()
  assert.equal((await f.store.resolve(receipt)).path, row.path)
  assert.equal(f.calls.length, 2)
})

test('不做磁盘空间预检，真实写满才报错，保留部分文件，重启后可在原位置继续', async t => {
  const f = await fixture(t)
  f.transport = async ({ target }) => {
    await appendFile(target, payload.subarray(0, 4))
    failure('ENOSPC')
  }
  // Deliberately exceed the free bytes on the test volume. A precheck would
  // prevent the adapter from observing the actual write error.
  const huge = Number.MAX_SAFE_INTEGER
  await f.remember({ ...job, artifacts: [{ ...artifact, total_bytes: huge }] })
  let row = await f.idle()
  assert.equal(row.error_code, 'ENOSPC')
  assert.equal(row.bytes_written, 4)
  assert.equal(row.can_fetch, true)
  await f.boot()
  await f.action('fetch', row)
  row = await f.idle()
  assert.equal(row.error_code, 'ENOSPC')
  assert.deepEqual(f.calls.map(c => c.input.offset), [0, 4])
  assert.equal(row.bytes_written, 8)
})

test('空间不足可直接重试成功。换盘与重建使用独立目录，旧索引重启后仍可用', async t => {
  const f = await fixture(t)
  f.transport = async ({ target }) => {
    await appendFile(target, payload.subarray(0, 3))
    failure('ENOSPC')
  }
  await f.remember()
  const failed = await f.idle()
  f.transport = null
  await f.action('fetch', failed)
  const first = await f.idle()
  assert.equal(first.state, 'ready')
  assert.deepEqual(f.calls.map(c => c.input.offset), [0, 3])
  const data = join(f.base, 'new-data')
  await f.config(data, true)
  await f.remember({ ...job, request_id: 'rebuild', job_id: 'job-02' })
  await f.idle()
  await f.boot()
  const { settings, packages } = await f.query()
  assert.equal(settings.root, join(data, 'instances', 'workbench', 'artifacts'))
  assert.equal(settings.inbox, join(data, 'inbox'))
  assert.equal((await f.store.resolve(receipt)).path, first.path)
  assert.ok(packages.find(row => row.job_id === 'job-02').path.startsWith(settings.root + sep))
  assert.deepEqual(await readFile(first.path), payload)
})

test('不支持 Range 只能从零重取并复算摘要，远端变化和过期的原对象不会被替换', async t => {
  const f = await fixture(t)
  f.transport = async ({ target, input }) => {
    if (input.offset) failure('RANGE_NOT_SUPPORTED')
    if (f.calls.length === 1) {
      await appendFile(target, payload.subarray(0, 4))
      return { total_bytes: payload.length, complete: false }
    }
    await appendFile(target, Buffer.alloc(payload.length))
    return { complete: true, total_bytes: payload.length }
  }
  await f.remember()
  const failed = await f.idle()
  assert.match(failed.message, /摘要/)
  assert.deepEqual(f.calls.map(c => c.input.offset), [0, 4, 0])
  for (const code of ['ARTIFACT_CHANGED', 'BUILD_NOT_BOUND', 'BUILD_BINDING_MISMATCH', 'REQUEST_CONFLICT',
    'ARTIFACT_AMBIGUOUS', 'CHECKOUT_MISMATCH', 'ARTIFACT_EXPIRED']) {
    const count = f.calls.length
    f.transport = async () => failure(code)
    await f.action('fetch', failed)
    const row = await f.idle()
    assert.equal(f.calls.length, count + 1)
    assert.equal(row.error_code, code)
    assert.equal(row.path, '')
    assert.doesNotMatch(row.message, /private/)
    if (code === 'ARTIFACT_EXPIRED') assert.match(row.message, /过期.*无法/)
  }
})

test('手工投递依摘要登记，未匹配文件和同名异包保留，旧包不覆盖', async t => {
  const f = await fixture(t)
  await f.config()
  const { inbox } = (await f.query()).settings
  const renamed = join(inbox, 'arbitrary.bin')
  await writeFile(renamed, payload)
  await f.action('scan')
  assert.equal((await f.query()).settings.drops[0].state, 'unmatched')
  assert.deepEqual(await readFile(renamed), payload)
  const row = await f.remember()
  assert.equal(row.state, 'remote')
  await f.store.inbox.scan(false)
  const ready = (await f.query()).packages[0]
  assert.equal(ready.source, 'manual')
  assert.equal(ready.state, 'ready')
  assert.equal((await read(f.store.indexFile(row.id))).state, 'verified')
  await writeFile(join(inbox, artifact.file_name), 'wrong package')
  await f.action('scan')
  const dropped = (await f.query()).settings.drops.find(item => item.name === artifact.file_name)
  assert.equal(dropped.state, 'unmatched')
  assert.match(dropped.message, /同名.*等待匹配/)
  assert.equal(await readFile(join(inbox, artifact.file_name), 'utf8'), 'wrong package')
  assert.deepEqual(await readFile(ready.path), payload)
  await f.boot()
  assert.equal((await f.store.resolve(receipt)).source, 'manual')
  await f.action('delete', row)
  await f.action('scan')
  assert.equal((await f.store.resolve(receipt)).state, 'missing')
  assert.equal(f.calls.length, 0)
})

test('同名新包早于回执到达，重启后自动匹配新摘要，不覆盖原构建', async t => {
  const f = await fixture(t)
  await f.config()
  const { inbox } = (await f.query()).settings
  const file = join(inbox, artifact.file_name)
  await f.remember()
  await writeFile(file, payload)
  await f.action('scan')
  const first = await f.store.resolve(receipt)
  const next = Buffer.from('new bytes')
  await writeFile(file, next)
  await f.store.inbox.scan(false)
  await f.store.inbox.scan(false)
  assert.equal((await f.query()).settings.drops[0].state, 'unmatched')
  await f.boot()
  await f.store.inbox.scan(false)
  assert.deepEqual(await readFile(file), next)
  await f.remember({ ...job, request_id:'request-02', job_id:'job-02',
    artifacts:[{ ...artifact, package_sha256:sha(next) }] })
  await f.store.inbox.scan(false)
  const second = (await f.query()).packages.find(p => p.job_id === 'job-02')
  assert.equal(second.state, 'ready')
  assert.deepEqual(await readFile(second.path), next)
  assert.deepEqual(await readFile(first.path), payload)
  assert.equal(f.calls.length, 0)
})

test('轮询只接收已稳定的普通文件，硬链接与临时文件不进入索引，同摘要多次构建分别保存', async t => {
  const f = await fixture(t)
  await f.config()
  await f.remember()
  await f.remember({ ...job, request_id: 'rebuild', job_id: 'job-02' })
  const { inbox } = (await f.query()).settings
  const outside = join(f.base, 'outside')
  await writeFile(outside, payload)
  await link(outside, join(inbox, 'hardlink'))
  await copyFile(outside, join(inbox, 'download.part'))
  await f.action('scan')
  assert.ok((await f.query()).packages.every(row => row.state === 'remote'))
  const path = join(inbox, 'copy.bin')
  await writeFile(path, payload.subarray(0, 4))
  await f.store.inbox.scan(false)
  await appendFile(path, payload.subarray(4))
  await f.store.inbox.scan(false)
  assert.ok((await f.query()).packages.every(row => row.state === 'remote'))
  await f.store.inbox.scan(false)
  const { packages } = await f.query()
  assert.ok(packages.every(row => row.source === 'manual' && row.state === 'ready'))
  assert.notEqual(packages[0].path, packages[1].path)
  assert.deepEqual(await readFile(outside), payload)
})

test('工作区、请求和包三级短键均检测碰撞，重启与补取仍选择原目录', async t => {
  const f = await fixture(t)
  await f.config()
  const row = await f.remember()
  const parts = [[f.store.workspace, 16], [hash(row.request_id), 16], [row.id, 20]]
  let parent = f.store.root
  for (const [key, length] of parts) {
    const conflict = join(parent, key.slice(0, length))
    await mkdir(conflict)
    await writeFile(join(conflict, '.pangea-key'), 'foreign-owner')
    await writeFile(join(conflict, 'product.zip'), 'other')
    parent = join(parent, key.slice(0, length + 8))
    await mkdir(parent)
    await writeFile(join(parent, '.pangea-key'), key)
  }
  await f.action('fetch', row)
  const ready = await f.idle()
  assert.equal(dirname(ready.path), parent)
  assert.equal(await readFile(join(dirname(parent), row.id.slice(0, 20), 'product.zip'), 'utf8'), 'other')
  await f.boot()
  await unlink(ready.path)
  assert.equal((await f.query()).packages[0].state, 'missing')
  assert.equal((await read(f.store.indexFile(row.id))).state, 'missing')
  assert.equal((await f.store.resolve(receipt)).state, 'missing')
  await f.action('fetch', row)
  assert.equal((await f.idle()).path, ready.path)
  f.binding.main_package.variant = 'debug'
  await assert.rejects(f.action('fetch', row), /Skill/)
})

test('禁止把数据根放入工作区、状态目录、安装更新缓存、下载目录或代码仓', async t => {
  const f = await fixture(t)
  const repo = join(f.base, 'repository')
  await mkdir(join(repo, '.git'), { recursive: true })
  for (const location of [f.root, f.home, join(f.instance, 'updates'), join(f.base, 'Downloads'), join(repo, 'sub')])
    await assert.rejects(f.config(location), /目录|代码仓/)
})

test('现场复核要求完整作业身份和磁盘 verified 状态，持锁期间禁止删除和重复占用', async t => {
  const f = await fixture(t)
  await f.remember()
  const row = await f.idle()
  const take = callback => f.store.withVerified(receipt, callback)
  for (const key of ['auto_job_id', 'auto_request_id', 'package_id', 'package_sha256', 'build_id'])
    await assert.rejects(f.store.withVerified({ ...receipt, [key]: '' }, () => assert.fail()), /身份/)
  await take(async file => {
    await assert.rejects(f.action('delete', row), /使用/)
    await assert.rejects(take(() => assert.fail()), /使用/)
    const chunks = []
    for await (const chunk of file.stream()) chunks.push(chunk)
    assert.deepEqual(Buffer.concat(chunks), payload)
  })
  const index = f.store.indexFile(row.id)
  const saved = await read(index)
  for (const changes of [{ state: 'ready' }, { job_id: 'substitute' }, { actual_size: 1 }, { relative_path: '../other' }]) {
    await writeFile(index, JSON.stringify({ ...saved, ...changes }))
    await assert.rejects(take(() => assert.fail()), /索引/)
  }
  await writeFile(index, JSON.stringify(saved))
  await writeFile(row.path, Buffer.alloc(payload.length))
  await assert.rejects(take(() => assert.fail()), { code: 'BURN_FILE_CHANGED' })
  assert.equal((await read(index)).state, 'missing')
})

test('人工放包或自动发布后索引写满可恢复，补写索引无需重新下载', async t => {
  for (const manual of [false, true]) {
    const f = await fixture(t)
    await f.config()
    const row = await f.remember()
    const { inbox } = (await f.query()).settings
    const source = join(inbox, 'drop.bin')
    const original = f.store.save.bind(f.store)
    f.store.save = async (row, changes) => {
      if (changes.state === 'ready') failure('ENOSPC')
      return original(row, changes)
    }
    if (manual) {
      await writeFile(source, payload)
      await f.action('scan')
      assert.deepEqual(await readFile(source), payload)
      assert.equal((await f.query()).settings.drops[0].state, 'failed')
    } else {
      await f.action('fetch', row)
      const failed = await f.idle()
      assert.equal(failed.error_code, 'ENOSPC')
      assert.equal(failed.bytes_written, payload.length)
    }
    await f.boot()
    await f.action(manual ? 'scan' : 'fetch', row)
    const ready = await f.idle()
    assert.equal(ready.state, 'ready')
    assert.equal(ready.source, manual ? 'manual' : 'auto')
    assert.deepEqual(await readFile(ready.path), payload)
    assert.equal(f.calls.length, Number(!manual))
  }
})

test('旧索引在原磁盘迁移，完整包复算后入库，不批量重下历史构建', async t => {
  const f = await fixture(t)
  await f.config()
  const row = await f.remember()
  const old = join(f.base, 'legacy')
  const file = join(old, hash(f.root).slice(0, 16), hash(job.request_id).slice(0, 16), row.id.slice(0, 20), artifact.file_name)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, payload)
  await writeFile(f.store.configFile, JSON.stringify({ auto_fetch: true, directory: old }))
  await writeFile(f.store.indexFile(row.id), JSON.stringify({ id: row.id, state: 'ready',
    root: old, bytes_written: payload.length, total_bytes: payload.length, mtime: (await lstat(file)).mtimeMs }))
  await f.boot()
  assert.equal((await f.query()).settings.root, old)
  assert.equal((await f.store.resolve(receipt)).path, file)
  const disk = await read(f.store.indexFile(row.id))
  assert.equal(disk.state, 'verified')
  assert.equal(disk.package_sha256, artifact.package_sha256)
  assert.equal(f.calls.length, 0)
})
