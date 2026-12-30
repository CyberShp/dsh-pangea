import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { apply, extractionJobs, importAndExtract, listOptions, runPangea } from '../src/index.js'
import { AssetExtractionQueue } from '../src/extraction-queue.js'

const realPangea = { skip: !process.env.PANGEA_TEST_PYTHON }

test('normalizes asset pagination filters for the public API', () => {
  assert.deepEqual(
    listOptions(new URLSearchParams('page=2&page_size=50&type=historical_defect&status=awaiting_review&kind=semantic&repository_id=repo-one&module_tag=dhcp&q=callback')),
    { page: 2, pageSize: 50, type: 'historical_defect', status: 'awaiting_review', kind: 'semantic', repositoryId: 'repo-one', moduleTag: 'dhcp', query: 'callback' },
  )
  assert.deepEqual(
    listOptions(new URLSearchParams('page=-1&page_size=999&type=bad&status=bad')),
    { page: 1, pageSize: 20, type: '', status: '', kind: '', repositoryId: '', moduleTag: '', query: '' },
  )
})

test('host registers asset APIs and methodology lifecycle listeners', async () => {
  const tools = []
  const routes = []
  const events = []
  let effectDescription = ''
  await apply({
    on(name) { events.push(name); return () => {} },
    tools: { register(tool) { tools.push(tool); return () => {} } },
    sessionController: {}, workspaceController: {},
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(factory, description) { effectDescription = description; return factory() },
  })
  assert.deepEqual(tools.map(tool => tool.name), ['pangea_assets_list'])
  assert.match(tools[0].description, /已导入资产/)
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/api/pangea-asset-catalog/state')
  assert.deepEqual(events, ['session/event', 'agent/assistant-stream', 'agent/status', 'agent/error'])
  assert.match(effectDescription, /PANGEA Asset Management 2\.0 API/)
})

test('semantic asset pagination excludes archived records before slicing', async () => {
  const { semanticAssetList } = await import('../src/index.js')
  const result = await semanticAssetList({ cwd: '/tmp', dataRoot: '/tmp/data',
    options: { page: 1, pageSize: 1, type: '', status: '', query: '' },
    runner: async ({ args }) => {
      assert.equal(args.includes('--exclude-archived'), false)
      return { items: [{ asset_id: 'old', status: 'archived' }, { asset_id: 'live', status: 'available' }], next_cursor: null }
    },
  })
  assert.equal(result.total, 1)
  assert.equal(result.items[0].asset_id, 'live')
  assert.equal(result.summary.available, 1)
})

test('asset actions follow declared capabilities independently of workflow version', async () => {
  const { assetFeatures } = await import('../src/index.js')
  const capabilities = { workflow_versions: ['source-first-v1'], asset_operations: { restore: true, metadata: true, preview: true } }
  assert.equal(assetFeatures(capabilities).restore, true)
  assert.equal(assetFeatures(capabilities).metadata, true)
  assert.equal(assetFeatures(capabilities).revisions, false)
  assert.equal(assetFeatures({ asset_operations: { restore: false } }).restore, false)
  assert.equal(assetFeatures({ workflow_versions: ['source-first-v1'] }).preview, false)
})

test('interrupted extraction appears in failed filter while preserving asset status', async () => {
  const { semanticAssetList } = await import('../src/index.js')
  const result = await semanticAssetList({ cwd: '/tmp', dataRoot: '/tmp/data',
    options: { page: 1, pageSize: 20, status: 'failed' },
    runtime: { job: () => ({ status: 'interrupted' }) },
    runner: async () => ({ items: [{ asset_id: 'working', status: 'extracting' }, { asset_id: 'archived', status: 'archived' }], next_cursor: null }),
  })
  assert.equal(result.total, 1)
  assert.equal(result.summary.failed, 1)
  assert.equal(result.items[0].asset_id, 'working')
  assert.equal(result.items[0].status, 'extracting')
})

test('lightweight progress is keyed by asset and reads queue state without starting Python', () => {
  const calls = []
  const jobs = { a: { status: 'running', output: 'A 日志' }, b: { status: 'waiting', output: '', queue_position: 1 } }
  const value = extractionJobs({ dataRoot: '/tmp/asset-job-test', assetIds: ['b', 'a', 'b'], runtime: {
    job() { throw new Error('the queue must take precedence') },
    queue: { job(root, id) { calls.push([root, id]); return jobs[id] } },
  } })
  assert.deepEqual(value, { status: 'ok', jobs: { b: jobs.b, a: jobs.a } })
  assert.equal(calls.length, 2)
  assert.throws(() => extractionJobs({ assetIds: Array(101).fill('a'), runtime: {} }), /100/)
  assert.throws(() => extractionJobs({ assetIds: [''], runtime: {} }), /有效资产编号/)
})

test('batch import returns after enqueue rather than waiting for a model start', async () => {
  const calls = []
  const asset = await importAndExtract({ cwd: '/fixture', dataRoot: '/fixture/data', sourcePath: '/input/design.md',
    body: { asset_type: 'design', provider_id: 'configured', agent_model: 'selected' },
    runner: async ({ args }) => { calls.push(args); return { asset: { asset_id: 'asset-1' } } },
    runtime: { start() { throw new Error('must enqueue') }, queue: { start(params) { calls.push(params); return { queued: true } } } },
  })
  assert.equal(asset.asset_id, 'asset-1')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].assetId, 'asset-1')
  assert.equal(calls[1].agentModel, 'selected')
})

test('retired Claude Code import is rejected before importing the file or enqueuing extraction', async () => {
  await assert.rejects(importAndExtract({
    cwd: '/fixture', dataRoot: '/fixture/data', sourcePath: '/input/design.md',
    body: { asset_type: 'design', provider_id: 'pangea-claude-code', agent_model: 'old-model' },
    runner() { assert.fail('must not import an asset for a retired executor') },
    runtime: { queue: { start() { assert.fail('must not enqueue extraction') } } },
  }), /Claude Code 支持已移除/)
})

test('retired Claude Code HTTP import and extraction reject before entering the persistent queue', async t => {
  const enqueue = t.mock.method(AssetExtractionQueue.prototype, 'enqueue', () => assert.fail('must not alter the saved queue'))
  let route, dispose
  await apply({
    on: () => () => {}, tools: { register: () => () => {} }, sessionController: {}, workspaceController: {},
    webServer: { register(value) { route = value; return () => {} } },
    effect(factory) { dispose = factory() },
  })
  t.after(() => dispose?.())
  for (const action of ['import', 'extract']) {
    const req = Readable.from([Buffer.from(JSON.stringify({ action, asset_id: 'saved-asset', asset_type: 'design',
      provider_id: 'pangea-claude-code', agent_model: 'old-model', restart: true }))])
    req.method = 'POST'
    req.url = '/api/pangea-asset-catalog/state?cwd=/fixture&data_root=/fixture/data'
    req.headers = { 'sec-fetch-site': 'same-origin' }
    const response = {}
    await route.handler(req, { writeHead(status) { response.status = status }, end(body) { response.body = JSON.parse(body) } })
    assert.equal(response.status, 400)
    assert.match(response.body.error, /Claude Code 支持已移除/)
  }
  assert.equal(enqueue.mock.callCount(), 0)
})

test('asset catalog ignores obsolete card storage and rejects all retired mutations', realPangea, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'asset-only-'))
  const { mkdir, readFile } = await import('node:fs/promises')
  const data = path.join(root, 'data')
  const obsolete = path.join(data, 'knowledge-pack', 'catalog.json')
  let route, dispose
  t.after(async () => { dispose?.(); await rm(root, { recursive: true, force: true }) })
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), 'isolated fixture')
  await mkdir(path.dirname(obsolete), { recursive: true })
  await writeFile(obsolete, 'unreadable catalog')
  await apply({
    on: () => () => {}, tools: { register: () => () => {} }, sessionController: {}, workspaceController: {},
    webServer: { register(value) { route = value; return () => {} } },
    effect(factory) { dispose = factory() },
  })
  const request = async action => {
    const req = Readable.from(action ? [Buffer.from(JSON.stringify({ action }))] : [])
    req.method = action ? 'POST' : 'GET'
    req.url = '/api/pangea-asset-catalog/state?' + new URLSearchParams({ cwd: root, data_root: data })
    req.headers = { 'sec-fetch-site': 'same-origin' }
    const response = {}
    await route.handler(req, { writeHead(status) { response.status = status }, end(body) { response.body = JSON.parse(body) } })
    return response
  }
  const catalog = await request()
  assert.equal(catalog.status, 200)
  assert.equal(Object.hasOwn(catalog.body, 'test_capabilities'), false)
  assert.ok(Array.isArray(catalog.body.methodologies.items))
  for (const action of ['save_capability', 'import_capabilities_batch', 'import_capabilities_spreadsheet',
    'import_command_reference', 'delete_command_reference', 'attest_capability', 'delete_capability_draft',
    'sync_official_knowledge_pack', 'resolve_capability_conflict']) {
    const result = await request(action)
    assert.equal(result.status, 400, action)
    assert.equal(result.body.error, 'unsupported-action', action)
  }
  assert.equal(await readFile(obsolete, 'utf8'), 'unreadable catalog')
})

test('HTTP service restart replays exactly three unstarted requests from a five asset two-slot queue', realPangea, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-asset-recovery-route-'))
  const dataRoot = path.join(root, 'data')
  await writeFile(path.join(root, '.workspace-placeholder'), '')
  const workspaceMarker = path.join(root, '.agents', 'pangea', 'dsh.md')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(path.dirname(workspaceMarker), { recursive: true })
  await writeFile(workspaceMarker, 'isolated integration workspace\n')
  const assetIds = []
  const starts = []
  let route, dispose
  const oldQueue = new AssetExtractionQueue({
    job: () => null,
    start: params => { starts.push(params.assetId); return new Promise(() => {}) },
    stop: async () => ({ stopped: true }),
  }, { concurrency: 2, pollIntervalMs: 10000 })
  t.after(async () => { oldQueue.dispose(); dispose?.(); await rm(root, { recursive: true, force: true }) })
  for (let index = 0; index < 5; index += 1) {
    const source = path.join(root, `coverage-${index}.json`)
    await writeFile(source, JSON.stringify({ status: 'no_data' }))
    const imported = await runPangea({ cwd: root, args: ['assets', 'import', '--data-root', dataRoot,
      '--path', source, '--type', 'coverage', '--title', `恢复资产 ${index + 1}`] })
    assetIds.push(imported.asset_id)
  }
  const revisions = []
  for (let index = 0; index < assetIds.length; index += 1) {
    const detail = await runPangea({ cwd: root, args: ['assets', 'get', '--data-root', dataRoot, '--asset-id', assetIds[index]] })
    revisions.push(detail.asset.input_revision)
  }
  for (let index = 0; index < assetIds.length; index += 1) {
    oldQueue.enqueue({ cwd: root, dataRoot, assetId: assetIds[index], assetRevision: revisions[index], requestId: `recovery-request-${index + 1}` })
  }
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(starts.length, 2, 'the old process had dispatched only the first two assets')
  oldQueue.dispose()

  await apply({
    on: () => () => {}, tools: { register: () => () => {} }, sessionController: {}, workspaceController: {},
    webServer: { register(value) { route = value; return () => {} } },
    effect(factory) { dispose = factory() },
  })
  async function request(method, url) {
    const req = Readable.from(method === 'POST' ? [Buffer.from(JSON.stringify({ action: 'resume-queue' }))] : [])
    req.method = method; req.url = url; req.headers = { 'sec-fetch-site': 'same-origin' }
    const response = {}
    await route.handler(req, { writeHead(status) { response.status = status }, end(body) { response.body = JSON.parse(body) } })
    assert.equal(response.status, 200, JSON.stringify(response.body))
    return response.body
  }
  const base = `/api/pangea-asset-catalog/state?cwd=${encodeURIComponent(root)}&data_root=${encodeURIComponent(dataRoot)}`
  assert.equal((await request('GET', base)).queue_recovery_pending, true)
  assert.equal((await request('POST', base)).queue_recovery_pending, false)
  await request('POST', base)
  const until = Date.now() + 12000
  let jobs
  do {
    const query = new URLSearchParams({ cwd: root, data_root: dataRoot, jobs_only: '1' })
    for (const id of assetIds) query.append('asset_id', id)
    jobs = (await request('GET', `/api/pangea-asset-catalog/state?${query}`)).jobs
    if (assetIds.slice(2).every(id => jobs[id]?.status === 'completed')) break
    await new Promise(resolve => setTimeout(resolve, 25))
  } while (Date.now() < until)
  assert.deepEqual(assetIds.slice(0, 2).map(id => jobs[id]?.status), ['interrupted', 'interrupted'])
  assert.deepEqual(assetIds.slice(2).map(id => jobs[id]?.status), ['completed', 'completed', 'completed'])
  for (let index = 2; index < assetIds.length; index += 1) {
    const record = JSON.parse(await (await import('node:fs/promises')).readFile(oldQueue.recordPath(dataRoot, assetIds[index]), 'utf8'))
    assert.equal(record.request_id, `recovery-request-${index + 1}`)
  }
})

test('materializeImportSource writes merged files into isolated slots preserving duplicate names and validates limits', async () => {
  const { existsSync } = await import('node:fs')
  const { readFile } = await import('node:fs/promises')
  const path = await import('node:path')
  const { materializeImportSource } = await import('../src/index.js')

  const source = await materializeImportSource({
    files: [
      { file_name: 'test_io.py', file_data: Buffer.from('def test_a(): pass\n').toString('base64') },
      { file_name: 'test_io.py', file_data: Buffer.from('def test_b(): pass\n').toString('base64') },
      { file_name: 'setup.sh', file_data: Buffer.from('#!/bin/sh\necho ok\n').toString('base64') },
    ],
  })
  try {
    assert.equal(source.paths.length, 3)
    assert.equal(path.basename(source.paths[0]), 'test_io.py')
    assert.equal(path.basename(source.paths[1]), 'test_io.py')
    assert.notEqual(source.paths[0], source.paths[1])
    assert.equal(await readFile(source.paths[0], 'utf8'), 'def test_a(): pass\n')
    assert.equal(await readFile(source.paths[1], 'utf8'), 'def test_b(): pass\n')
    assert.equal(await readFile(source.paths[2], 'utf8'), '#!/bin/sh\necho ok\n')
  } finally {
    await source.cleanup()
  }
  assert.equal(existsSync(source.paths[0]), false, 'cleanup must remove temporary slots')

  await assert.rejects(
    materializeImportSource({ files: [{ file_name: '../evil.py', file_data: Buffer.from('x').toString('base64') }] }),
    /导入文件名无效/,
  )
  await assert.rejects(
    materializeImportSource({ files: [{ file_name: 'empty.sh', file_data: '' }] }),
    /请选择要导入的文件/,
  )
})

test('importAndExtract passes repeatable --path flags when merging multiple example scripts', async () => {
  const calls = []
  const asset = await importAndExtract({
    cwd: '/fixture',
    dataRoot: '/fixture/data',
    sourcePaths: ['/tmp/001/a.py', '/tmp/002/b.sh'],
    body: { asset_type: 'test_case_example', title: '容灾脚本合集', provider_id: 'configured', agent_model: 'selected' },
    runner: async ({ args }) => { calls.push(args); return { asset: { asset_id: 'asset-merged-1' } } },
    runtime: { queue: { start(params) { calls.push(params); return { queued: true } } } },
  })
  assert.equal(asset.asset_id, 'asset-merged-1')
  assert.deepEqual(calls[0], [
    'assets', 'import', '--data-root', '/fixture/data',
    '--path', '/tmp/001/a.py', '--path', '/tmp/002/b.sh',
    '--type', 'test_case_example', '--title', '容灾脚本合集',
  ])
  assert.equal(calls[1].assetId, 'asset-merged-1')
})
