import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { AssetActionRuntime, dataRootFor, runPangea } from '../src/pangea-api.js'
import { apply } from '../src/index.js'

async function realPythonFixture(t) {
  const root = await workspace()
  const previousPython = process.env.PANGEA_PYTHON
  const previousUtf8 = process.env.PYTHONUTF8
  process.env.PANGEA_PYTHON = process.env.PANGEA_TEST_PYTHON
  process.env.PYTHONUTF8 = '0'
  t.after(async () => {
    if (previousPython === undefined) delete process.env.PANGEA_PYTHON; else process.env.PANGEA_PYTHON = previousPython
    if (previousUtf8 === undefined) delete process.env.PYTHONUTF8; else process.env.PYTHONUTF8 = previousUtf8
    await rm(root, { recursive: true, force: true })
  })
  const dataRoot = path.join(root, 'data')
  const run = args => runPangea({ cwd: root, args })
  return { root, dataRoot, run }
}

const realPython = { skip: !process.env.PANGEA_TEST_PYTHON }

test('real Python CLI preserves Chinese asset titles and errors with UTF8 disabled in the parent', realPython, async t => {
  const { root, dataRoot, run } = await realPythonFixture(t)
  const source = path.join(root, '中文资料.md')
  await writeFile(source, '# 资产内容\n边界检查\n', 'utf8')
  const imported = await run(['assets', 'import', '--data-root', dataRoot, '--path', source, '--type', 'reference', '--title', '中文标题验收'])
  const listed = await run(['assets', 'list', '--data-root', dataRoot])
  assert.equal(listed.items[0].title, '中文标题验收')
  assert.equal(listed.items[0].asset_id, imported.asset_id)
  await assert.rejects(run(['assets', 'get', '--data-root', dataRoot, '--asset-id', '不存在的资产']), /资产不存在：不存在的资产/)
})

test('source-first repeated imports create independent assets without overwriting the first copy', realPython, async t => {
  const { root, dataRoot, run } = await realPythonFixture(t)
  const capabilities = await run(['system', 'capabilities', '--data-root', dataRoot])
  assert.equal(capabilities.asset_operations.preview, false)
  assert.equal(capabilities.asset_operations.revisions, false)
  const source = path.join(root, '中文资料.md'), content = '# 同一份资料\n'
  await writeFile(source, content)
  const args = ['assets', 'import', '--data-root', dataRoot, '--path', source, '--type', 'reference', '--title', '中文标题验收']
  const first = await run(args), second = await run(args)
  assert.notEqual(first.asset_id, second.asset_id)
  assert.notEqual(first.source_path, second.source_path)
  const listed = await run(['assets', 'list', '--data-root', dataRoot])
  assert.equal(listed.total, 2)
  assert.deepEqual(new Set(listed.items.map(item => item.asset_id)), new Set([first.asset_id, second.asset_id]))
  await writeFile(source, '修改导入源文件')
  assert.equal(await readFile(first.source_path, 'utf8'), content)
  assert.equal(await readFile(second.source_path, 'utf8'), content)
})

test('malformed coverage fails during extraction and retains a readable persisted job error', realPython, async t => {
  const { root, dataRoot, run } = await realPythonFixture(t)
  const broken = path.join(root, 'broken.xlsx')
  await writeFile(broken, 'not a workbook')
  const imported = await run(['assets', 'import', '--data-root', dataRoot, '--path', broken, '--type', 'coverage'])
  assert.equal(imported.status, 'imported')
  const runtime = new AssetActionRuntime({})
  await assert.rejects(runtime.start({ cwd: root, dataRoot, assetId: imported.asset_id }), /zip/i)
  const job = runtime.job(dataRoot, imported.asset_id)
  assert.equal(job.status, 'failed')
  assert.match(job.error, /zip/i)
  const reopened = new AssetActionRuntime({}).job(dataRoot, imported.asset_id)
  assert.equal(reopened.status, 'failed')
  assert.equal(reopened.error, job.error)
  const detail = await run(['assets', 'get', '--data-root', dataRoot, '--asset-id', imported.asset_id])
  assert.equal(detail.asset.asset_id, imported.asset_id)
  assert.equal(await readFile(detail.asset.source_path, 'utf8'), 'not a workbook')
})

test('real Python CLI merges multiple Python and Shell example scripts into one asset via materializeImportSource', realPython, async t => {
  const { materializeImportSource, importAndExtract } = await import('../src/index.js')
  const { root, dataRoot, run } = await realPythonFixture(t)
  const source = await materializeImportSource({
    files: [
      { file_name: 'test_reconnect.py', file_data: Buffer.from('def test_reconnect():\n    assert True\n').toString('base64') },
      { file_name: 'inject_drop.sh', file_data: Buffer.from('#!/usr/bin/env bash\necho drop\n').toString('base64') },
    ],
  })
  let imported
  try {
    imported = await importAndExtract({
      cwd: root,
      dataRoot,
      sourcePath: source.path,
      sourcePaths: source.paths,
      body: { asset_type: 'test_case_example', title: '网络重连脚本合集' },
      runtime: { queue: { start: async () => ({ queued: true }) } },
    })
  } finally {
    await source.cleanup()
  }
  const listed = await run(['assets', 'list', '--data-root', dataRoot])
  assert.equal(listed.total, 1)
  assert.equal(listed.items[0].asset_id, imported.asset_id)
  assert.equal(listed.items[0].title, '网络重连脚本合集')
  assert.equal(listed.items[0].asset_type, 'test_case_example')
  const extracted = await run(['assets', 'extract', '--data-root', dataRoot, '--asset-id', imported.asset_id])
  assert.equal(extracted.action.role, 'asset_extraction')
  const detail = await run(['assets', 'get', '--data-root', dataRoot, '--asset-id', imported.asset_id])
  assert.match(detail.normalized_preview, /SOURCE FILE \[1\/2\]: test_reconnect\.py/)
  assert.match(detail.normalized_preview, /SOURCE FILE \[2\/2\]: inject_drop\.sh/)
})

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-asset-runtime-'))
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), 'rules\n')
  return root
}

test('retired Claude Code asset extraction is rejected before altering assets or jobs', async () => {
  const root = await workspace()
  try {
    const runtime = new AssetActionRuntime({}, () => assert.fail('must not alter asset state'))
    await assert.rejects(runtime.start({ cwd: root, assetId: 'saved-asset', providerId: 'pangea-claude-code' }), /Claude Code 支持已移除/)
    assert.equal(runtime.jobs.size, 0)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('asset extraction runs the deterministic PANGEA command without a DSH session', async () => {
  const root = await workspace()
  const calls = []
  const runner = async input => {
    calls.push(input.args)
    return { asset: { asset_id: 'asset-1', title: '历史缺陷', status: 'available' } }
  }
  try {
    const dataRoot = path.join(root, 'pangea-data')
    const runtime = new AssetActionRuntime({}, runner)
    const started = await runtime.start({ cwd: root, dataRoot, assetId: 'asset-1' })
    assert.equal(started.completed, true)
    assert.deepEqual(started.asset, { asset_id: 'asset-1', title: '历史缺陷', status: 'available' })
    assert.deepEqual(calls, [[
      'assets', 'extract', '--data-root', dataRoot, '--asset-id', 'asset-1',
    ]])
    assert.equal(runtime.job(dataRoot, 'asset-1').status, 'completed')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('coverage extraction can complete without creating a model session', async () => {
  const root = await workspace()
  const runtime = new AssetActionRuntime({}, async () => ({
    asset: { asset_id: 'coverage-1', status: 'available' },
  }))
  try {
    const result = await runtime.start({ cwd: root, assetId: 'coverage-1' })
    assert.equal(result.completed, true)
    assert.equal(dataRootFor(root), path.join(root, 'pangea-data'))
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('an extraction failure is explicit and is never retried or settled', async () => {
  const root = await workspace()
  let calls = 0
  const runner = async () => {
    calls += 1
    throw new Error('normalized text is required')
  }
  try {
    const dataRoot = path.join(root, 'pangea-data')
    const runtime = new AssetActionRuntime({}, runner)
    await assert.rejects(
      runtime.start({ cwd: root, dataRoot, assetId: 'asset-2' }),
      /normalized text is required/,
    )
    assert.equal(calls, 1)
    const job = runtime.job(dataRoot, 'asset-2')
    assert.equal(job.status, 'failed')
    assert.match(job.error, /normalized text/)
  } finally { await rm(root, { recursive: true, force: true }) }
})


test('semantic extraction binds and settles the actual session; repeated requests do not dispatch twice', async () => {
  const root = await workspace(), calls = [], prompts = []
  const ok = value => ({ result: { ok: true, value } })
  let created = 0
  const selected = []
  const api = { llm: { providers: async () => ok({ providers: [{ provider: 'configured', declared: true, active: true }] }),
      models: async () => ok({ groups: [{ id: 'configured', models: [{ id: 'model-1' }] }] }) }, settings: { describe: async () => ok({ namespaces: [] }) },
    sessions: { create: async () => { created++; return ok({ sessionId: 'session-1' }) }, rename: async () => ok({}),
      selectModel: async input => { selected.push(input.payload); return ok({}) },
      prompt: async input => { assert.equal(selected.length, 1); prompts.push(input); return ok({}) } } }
  const runner = async ({ args }) => { calls.push(args); return args[0] === 'assets' ? { asset: { asset_id: 'a', title: '设计', status: 'extracting' }, action: { action_id: 'asset:a:extract', task_path: '/tasks/a.json', status: 'pending' } } : { asset: { status: 'available' } } }
  try {
    const runtime = new AssetActionRuntime(api, runner)
    const result = await runtime.start({ cwd: root, assetId: 'a', model: { provider: 'configured', model: 'model-1' } })
    assert.equal(result.completed, false)
    assert.equal(runtime.job(dataRootFor(root), 'a').status, 'queued')
    await runtime.start({ cwd: root, assetId: 'a' })
    assert.equal(created, 1); assert.equal(prompts.length, 1)
    assert.deepEqual(selected, [{ sessionId: 'session-1', provider: 'configured', model: 'model-1' }])
    assert.ok(calls[1].includes('session-1'))
    runtime.handleAgentStatus({ session: { id: 'unrelated' } }, 'idle')
    runtime.handleAgentStatus({ session: { id: 'session-1' } }, 'running')
    runtime.handleAgentStatus({ session: { id: 'session-1' } }, 'idle')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.at(-1)[1], 'settle')
    assert.equal(runtime.job(dataRootFor(root), 'a').status, 'completed')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('restart submits the persisted extraction action without creating another session', async () => {
  const root = await workspace(), calls = []
  try {
    const runtime = new AssetActionRuntime({}, async ({ args }) => { calls.push(args); return args[0] === 'assets' ? { asset: { status: 'extracting' }, action: { action_id: 'asset:a:extract', task_path: '/a', task_id: 'original-session', status: 'dispatched' } } : { asset: { status: 'awaiting_review' } } })
    const result = await runtime.start({ cwd: root, assetId: 'a' })
    assert.equal(result.asset.status, 'awaiting_review')
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1].slice(0, 2), ['adapter', 'settle'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('explicit retry settles the exact saved action before it can create a duplicate extraction', async () => {
  const root = await workspace(), dataRoot = dataRootFor(root), calls = []
  try {
    const first = new AssetActionRuntime({}, async ({ args }) => {
      calls.push(args)
      if (args[0] === 'assets') return { asset: { asset_id: 'a', revision: 6, status: 'extracting' },
        action: { action_id: 'asset:a:extract:original', task_path: '/private/task.json', task_id: 'saved-session' } }
      throw new Error('result-not-ready')
    })
    await assert.rejects(first.start({ cwd: root, dataRoot, assetId: 'a', requestId: 'request-original',
      model: { provider: 'provider-x', model: 'model-y', apiKey: 'DO_NOT_PERSIST' } }))
    const stored = first.saved(dataRoot, 'a')
    assert.equal(stored.request_id, 'request-original')
    assert.equal(stored.asset_revision, 6)
    assert.equal(stored.action_id, 'asset:a:extract:original')
    assert.deepEqual(stored.config_ref, { executor_id: '', provider_id: 'provider-x', model_id: 'model-y' })
    assert.equal(stored.worker_id, 'saved-session')
    assert.doesNotMatch(JSON.stringify(stored), /prompt|source|credential|apiKey|DO_NOT_PERSIST/)

    const resumed = new AssetActionRuntime({}, async ({ args }) => {
      calls.push(args)
      assert.deepEqual(args.slice(0, 2), ['adapter', 'settle'])
      assert.ok(args.includes('asset:a:extract:original'))
      return { asset: { asset_id: 'a', revision: 6, status: 'available' } }
    })
    const result = await resumed.start({ cwd: root, dataRoot, assetId: 'a', restart: true,
      requestId: 'request-retry', model: { provider: 'provider-x', model: 'model-y' } })
    assert.equal(result.completed, true)
    assert.equal(result.recovered, true)
    assert.deepEqual(calls.at(-1).slice(0, 2), ['adapter', 'settle'])
    assert.equal(calls.some(args => args[0] === 'assets' && args.includes('--restart')), false)
    assert.equal(resumed.job(dataRoot, 'a').action_id, 'asset:a:extract:original')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('missing internal model fails before creating or prompting a blank-provider session', async () => {
  const root = await workspace()
  try {
    const runtime = new AssetActionRuntime({ sessions: { create: async () => assert.fail('must not create') } }, async () => ({
      asset: { status: 'extracting' }, action: { action_id: 'asset:a:extract', task_path: '/a' } }))
    await assert.rejects(runtime.start({ cwd: root, assetId: 'a' }), /请选择一个已配置的内部模型/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('CodeAgent asset extraction binds the external worker, waits for completion and settles', async () => {
  const root = await workspace(), calls = [], prompts = []
  const ok = value => ({ result: { ok: true, value } })
  const api = { sessions: { create: async () => ok({ sessionId: 'owner' }), rename: async () => ok({}),
    prompt: async () => assert.fail('must not prompt blank internal model') } }
  let bound = false, finished = false
  const runner = async ({ args }) => {
    calls.push(args)
    if (args[0] === 'assets') return { asset: { status: 'extracting' }, action: { action_id: 'asset:a:extract', task_path: '/a' } }
    if (args[1] === 'bind') { assert.equal(args.at(-1), 'external-worker'); bound = true; return {} }
    assert.equal(finished, true); return { asset: { status: 'awaiting_review' } }
  }
  const runtime = new AssetActionRuntime(api, runner, { agents: { get: id => ({ id }) }, subagents: {
    getProvider: () => ({}), start: async (id, request) => {
      assert.equal(id, 'pangea-codeagent'); assert.equal(request.agentOptions.model, 'selected')
      assert.equal(request.signal.aborted, false)
      return { id: 'external-worker', result: Promise.resolve({ stopReason: 'completed' }),
        continuePrompt: async prompt => { assert.equal(bound, true); prompts.push(prompt); finished = true; return { stopReason: 'completed' } }, dispose: async () => {} }
    } } })
  try {
    const started = await runtime.start({ cwd: root, assetId: 'a', providerId: 'pangea-codeagent', agentModel: 'selected' })
    assert.equal(started.session_id, 'owner')
    await [...runtime.jobs.values()][0].done
    assert.equal(runtime.job(dataRootFor(root), 'a').status, 'completed')
    assert.doesNotMatch(prompts[0][0].text, /\.opencode|\.agents\/pangea/)
    assert.equal(calls.at(-1)[1], 'settle')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('asset process survives runtime recreation with provider, output and retry history', async () => {
  const root = await workspace(), dataRoot = dataRootFor(root)
  try {
    const runtime = new AssetActionRuntime({})
    const job = { dataRoot, assetId: 'a', status: 'running', startedAt: '2026-09-14T00:00:00Z', providerId: 'pangea-codeagent', model: 'selected-model', sessionId: 'worker', ownerSessionId: 'owner', output: '已读取需求文档\n', events: [] }
    runtime.jobs.set(`${path.resolve(dataRoot)}\na`, job)
    runtime.sessions.set('worker', job)
    runtime.handleSessionEvent({ id: 'unrelated' }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Unrelated' }] } } })
    runtime.handleSessionEvent({ id: 'worker' }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '正在提取适用条件' }] } } })
    const recovered = new AssetActionRuntime({}).job(dataRoot, 'a')
    assert.equal(recovered.status, 'interrupted')
    assert.equal(recovered.session_available, false)
    assert.equal(recovered.provider_id, 'pangea-codeagent')
    assert.match(recovered.output, /适用条件/)
    assert.doesNotMatch(recovered.output, /Unrelated/)
    const calls = []
    const next = new AssetActionRuntime({}, async ({ args }) => { calls.push(args); return { asset: { asset_id: 'a', status: 'available' } } })
    await next.start({ cwd: root, assetId: 'a', restart: true })
    assert.ok(calls[0].includes('--restart'))
    const final = new AssetActionRuntime({}).job(dataRoot, 'a')
    assert.equal(final.status, 'completed')
    assert.equal(final.history.length, 1)
    assert.match(final.history[0].output, /适用条件/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('one import starts processing with the selected executor and retains a failed import result', async () => {
  const { importAndExtract } = await import('../src/index.js')
  const calls = [], starts = []
  const asset = await importAndExtract({ cwd: '/workspace', dataRoot: '/data', sourcePath: '/input/case.md',
    body: { asset_type: 'test_case_example', title: '重连示例', provider_id: 'pangea-codeagent', agent_model: 'chosen' },
    runner: async ({ args }) => { calls.push(args); return { asset: { asset_id: 'case-1' } } },
    runtime: { async start(request) { starts.push(request); throw new Error('Provider failed after import') } } })
  assert.equal(asset.asset_id, 'case-1')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].slice(0, 2), ['assets', 'import'])
  assert.equal(starts[0].assetId, 'case-1')
  assert.equal(starts[0].providerId, 'pangea-codeagent')
  assert.equal(starts[0].agentModel, 'chosen')
})


for (const external of [false, true]) for (const repaired of [false, true]) {
  test(`type mismatch repairs once in the same ${external ? 'ACP' : 'API'} session; corrected=${repaired}`, async () => {
    const root = await workspace()
    let settles = 0, continuations = 0
    const prompts = []
    const runtime = new AssetActionRuntime({ sessions: { prompt: async request => { prompts.push(request.payload); return { result: { ok: true, value: {} } } } } }, async () => {
      settles++
      if (settles === 1 || !repaired) throw new Error('提取结果类型与资产类型不一致：expected=design；条目=[r1,requirement]')
      return { asset: { asset_id: 'repair-1', status: 'available' } }
    })
    const job = { assetId: 'repair-1', dataRoot: root, cwd: root, sessionId: 'original', status: 'running', action: { action_id: 'asset:repair' } }
    if (external) job.worker = { continuePrompt: async () => { continuations++; return { stopReason: 'completed' } } }
    try {
      await runtime.finish(job)
      if (!external) {
        assert.equal(prompts.length, 1)
        assert.equal(prompts[0].sessionId, 'original')
        assert.match(prompts[0].content[0].text, /同一结果文件/)
        job.status = 'running'; await runtime.finish(job)
      }
      assert.equal(settles, 2)
      assert.equal(job.status, repaired ? 'completed' : 'needs_attention')
      if (external) assert.equal(continuations, 1)
      assert.equal(job.sessionId, 'original')
      await runtime.finish(job)
      assert.equal(settles, 2)
    } finally { await rm(root, { recursive: true, force: true }) }
  })
}

test('queue recovery checks the persisted revision and does not restart unknown or already settled work', async t => {
  const root = await workspace(), dataRoot = dataRootFor(root)
  t.after(() => rm(root, { recursive: true, force: true }))
  const calls = []
  const runtime = new AssetActionRuntime({}, async ({ args }) => {
    calls.push(args)
    if (args[1] === 'get') return { asset: { asset_id: 'changed', input_revision: 'new' } }
    if (args.at(-1) === 'not-ready') throw new Error('result missing')
    return { asset: { asset_id: 'ready', status: 'available' } }
  })
  await assert.rejects(runtime.start({ cwd: root, dataRoot, assetId: 'changed', assetRevision: 'old', recovered: true }), /资产已变更/)
  for (const id of ['ready', 'not-ready']) {
    const file = runtime.historyPath(dataRoot, id)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify({ status: 'running', request_id: id, action_id: id, worker_id: 'worker', session_id: 'session' }))
    const options = { cwd: root, dataRoot, assetId: id, requestId: id, recovered: true, settleOnly: true }
    await assert.rejects(runtime.start({ ...options, requestId: 'wrong' }), /无法核对/)
    if (id === 'ready') {
      assert.equal((await runtime.start(options)).recovered, true)
      assert.equal(runtime.saved(dataRoot, id).status, 'completed')
      await assert.rejects(runtime.start(options), /无法核对/)
    } else {
      await assert.rejects(runtime.start(options), /未重新派发/)
      assert.equal(runtime.saved(dataRoot, id).action_id, id)
    }
  }
  assert.deepEqual(calls.map(args => args.slice(0, 2)), [['assets', 'get'], ['adapter', 'settle'], ['adapter', 'settle']])
})

test('reopening a queue after a worker saved its result settles only that real CLI action', realPython, async t => {
  const { AssetExtractionQueue } = await import('../src/extraction-queue.js')
  const { root, dataRoot, run } = await realPythonFixture(t)
  const source = path.join(root, 'reference.md')
  await writeFile(source, '# 仅测试原会话恢复\n')
  const asset = await run(['assets', 'import', '--data-root', dataRoot, '--type', 'reference', '--path', source])
  const assetId = asset.asset_id
  const scope = ['--data-root', dataRoot, '--asset-id', assetId]
  const prepared = await run(['assets', 'extract', ...scope])
  const actionId = prepared.action.action_id
  await run(['adapter', 'bind', ...scope, '--action-id', actionId, '--task-id', 'saved-worker'])
  await writeFile(prepared.asset.result_path, JSON.stringify({ asset_id: assetId, summary: 'no items', items: [] }))
  const calls = []
  const runtime = new AssetActionRuntime({}, async options => { calls.push(options.args); return run(options.args) })
  const queue = new AssetExtractionQueue(runtime, { pollIntervalMs: 10 })
  t.after(() => queue.dispose())
  const requestId = 'saved-request'
  const history = runtime.historyPath(dataRoot, assetId)
  await mkdir(path.dirname(history), { recursive: true })
  await writeFile(history, JSON.stringify({ status: 'running', request_id: requestId, action_id: actionId, worker_id: 'saved-worker' }))
  queue.persist({ params: { dataRoot, assetId }, record: { cwd: root, asset_id: assetId, request_id: requestId, status: 'started', events: [] } })
  assert.equal(queue.recover(dataRoot, root), 1)
  const until = Date.now() + 15000
  while (Date.now() < until && queue.job(dataRoot, assetId)?.status !== 'completed') {
    if (queue.job(dataRoot, assetId)?.status === 'failed') break
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  const job = queue.job(dataRoot, assetId)
  assert.equal(job.status, 'completed', job.error)
  assert.deepEqual(calls, [['adapter', 'settle', ...scope, '--action-id', actionId]])
  assert.equal(job.worker_id, 'saved-worker')
  const reopened = new AssetExtractionQueue(new AssetActionRuntime({}, () => assert.fail('must never re-dispatch completed work')))
  t.after(() => reopened.dispose())
  assert.equal(reopened.recover(dataRoot, root), 0)
  assert.equal(reopened.job(dataRoot, assetId).status, 'completed')
})
