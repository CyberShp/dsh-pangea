import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { promisify } from 'node:util'
import { liveVerificationRouteHandler } from '../src/index.js'
import { LiveVerificationService, createLiveVerificationRunner, parseStage0Snapshot } from '../src/live-verification.js'

const key = 'unit/nas-07'
const request = { action: 'start_case', run_id: 'run-1', target_key: key, environment_id: 'lab' }
const status = '/?action=case_status&run_id=run-1&target_key=' + encodeURIComponent(key)
const snapshot = [
  'PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---', 'SSH_CONN:10.0.0.1 5000 10.1.1.2 22',
  'ADDR:2: ctl0 inet 10.1.1.2/24', 'ADDR:3: data0 inet 192.0.2.3/24',
  'TOOL_PATH:diagnose_usr=/fixture/diagnose_usr', '---PANGEA_SNAP_END---',
].join('\n')

async function fixture(t, runWorker, probe = snapshot) {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'pangea-case-run-'))
  const env = { id: 'lab', name: '模拟阵列', version: 'test', array: { ip: '10.1.1.2' }, service_topology: 'NAS 通过 diagnose 的 itest 模拟' }
  const cases = [{
    projection_id: key, display_id: 'TC1', title: 'NAS 模拟写入', unit_id: 'unit', execution_readiness: 'ready',
    verification_goal: '确认原任务完成', step_pairs: [{ action: '查本次任务', expected: '有新增完成记录' }],
    expected_results: ['在原任务中看到新增完成'], constraints: ['禁止重启'], cleanup: ['恢复临时资源'],
    linked_notes: [{ title: '工具', content: '模拟 NAS 必须核对任务身份' }],
    coverage_refs: ['BR-17'], linked_risk_ids: ['R1'],
  }, { projection_id: 'unit/b', display_id: 'TC1', title: '另一个用例', steps: ['读数据'] }]
  const executed = []
  const ssh = { exec: async (_, cmd) => {
    executed.push(cmd)
    const stdout = cmd.includes('PANGEA_PREFLIGHT_OK') ? probe : '本次任务新完成一笔'
    return { success: cmd !== 'cleanup-failure', exit_code: cmd === 'cleanup-failure' ? 1 : 0, stdout }
  } }
  const service = new LiveVerificationService({ ssh, environments: { get: async () => env }, runWorker })
  t.after(async () => {
    for (const item of service.active.values()) await service.cancel({ dataRoot, verifyId: item.verifyId })
    await rm(dataRoot, { recursive: true, force: true })
  })
  const api = async data => {
    const get = typeof data === 'string'
    const req = Object.assign(Readable.from(get ? [] : [JSON.stringify(data)]), {
      method: get ? 'GET' : 'POST', url: get ? data : '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(code) { this.code = code }, end(body) { this.body = JSON.parse(body) } }
    await liveVerificationRouteHandler(req, res, service, null, {}, {
      resolveRoot: async () => dataRoot, readRun: async () => ({
        run_id: 'run-1', details: { test_cases: cases, risks: [{ risk_id: 'R1' }, { risk_id: 'R2' }] },
        input_materials: [{ structured_items: [
          { item_type: 'reference', candidate_id: 'frozen:one', topic: 'NAS', key_facts: ['原任务标识须连续'] },
          { item_type: 'reference', candidate_id: 'frozen:two', topic: '未选业务', key_facts: ['无关知识'] },
        ] }],
      }),
    })
    return res
  }
  const wait = async id => {
    const running = [...service.active.values()].find(a => a.verifyId === id)
    if (running) await running.done
    return await service.get(dataRoot, id)
  }
  return { dataRoot, service, cases, api, executed, wait }
}

async function cli(worker, action, ...args) {
  const { stdout } = await promisify(execFile)(process.execPath, [worker.cliPath, action,
    '--config', worker.gatewayConfigPath, ...args])
  return JSON.parse(stdout)
}

const outcome = (id, title = key) => ({
  target_key: title, business_outcome: 'met', observed_behavior: '原任务有新增完成',
  steps: [{ step_index: 1, observation: '新增完成', evidence_command_ids: [id] }],
  cleanup_verified: true, notes: '经验建议：判断写入完成需要核对原任务新增记录',
})

test('ordinary case goes from frozen run through CLI and back, without promoting a risk verdict', async t => {
  const started = Promise.withResolvers()
  const proceed = Promise.withResolvers()
  const { api, service, dataRoot, wait, executed, cases } = await fixture(t, async w => {
    started.resolve(w)
    await proceed.promise
    const raw = await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-observe', '--case-key', key, '--step', '1')
    const live = (await api(status + '&variant_index=1')).body.task
    assert.equal(live.progress.step_index, 1)
    assert.equal(live.progress.target_key, key)
    const candidate = { summary: '本次模拟核验', items: [outcome(raw.command_id)] }
    assert.equal(w.validateOutput(candidate).ok, true)
    const resultPath = path.join(w.scratchDirectory, 'candidate.json')
    await writeFile(resultPath, JSON.stringify(candidate))
    assert.equal((await cli(w, 'submit-result', '--file', resultPath)).ok, true)
    return JSON.parse(await readFile(w.outputPath, 'utf8'))
  })
  cases[0].variants = [{ label: 'A' }, { label: 'B' }]
  const root = path.join(dataRoot, 'runs/run-1/inputs')
  await mkdir(path.join(root, 'source/suite'), { recursive: true })
  const context_files = Array.from({ length: 42 }, (_, i) => ({
    repo_id: 'suite', path: i === 41 ? 'tiny.py' : i + '.md', reason: 'test_tool_reference',
  }))
  await Promise.all(context_files.map((file, i) => writeFile(path.join(root, 'source/suite', file.path),
    i === 41 ? '# itest 断言必须读取这个任务的独立计数' : '普通资料')))
  await writeFile(path.join(root, 'source-manifest.json'), JSON.stringify({ scope_expansion: { context_files } }))
  const before = (await api(status)).body
  assert.equal(before.task, null)
  assert.equal(executed.length, 0)
  const start = { ...request, variant_index: 1, expected_content_hash: before.case_hash, steps: ['不应接受客户端改写'] }
  const res = await api(start)
  assert.equal(res.code, 202, JSON.stringify(res.body))
  const id = res.body.task.id
  const w = await started.promise
  try {
    const input = JSON.parse(await readFile(w.inputPath, 'utf8'))
    assert.equal(input.mode, 'case')
    assert.deepEqual(input.targets[0].steps, cases[0].step_pairs)
    assert.deepEqual(input.targets[0].constraints, cases[0].constraints)
    assert.equal(input.targets[0].tool_notes[0].content, cases[0].linked_notes[0].content)
    assert.deepEqual(input.targets[0].variants, [cases[0].variants[1]])
    assert.deepEqual(input.analysis_context.risks.map(r => r.risk_id), ['R1'])
    assert.equal(input.tool_reference_files.length, 42)
    assert.deepEqual(input.skill_context[0].skills, ['nas', 'diagnose'])
    assert.match(w.prompt, /必须读取这个任务的独立计数/)
    assert.match(w.prompt, /原任务标识须连续/)
    assert.doesNotMatch(w.prompt, /无关知识/)
    assert.ok(input.skill_context[0].sources.some(row => row.kind === '冻结资料摘要' && row.location.includes('frozen:one')))
    assert.equal(input.source_snapshot_root, path.join(root, 'source'))
    assert.match(w.prompt, /live-case-result-v1/)
    assert.doesNotMatch(w.prompt, /乐观直达快车道|风险实锤|"excluded"/)
    assert.equal((await api(start)).body.task.id, id)
    assert.equal((await api(status)).body.task, null)
  } finally { proceed.resolve() }
  const { task } = await wait(id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.case_results[0].business_outcome, 'met')
  assert.equal(task.case_results[0].coverage.outcome, 'unverified')
  assert.deepEqual(task.draft_verdicts, [])
  assert.equal(task.skill_learning.length, 1)
  const memo = await readFile(path.join(dataRoot, task.skill_learning[0].file), 'utf8')
  assert.match(memo, /原任务新增记录/)
  await assert.rejects(service.confirm({ dataRoot, verifyId: id }), /普通用例/)
  assert.equal((await api(status + '&variant_index=1')).body.history.length, 1)
  cases[0].step_pairs[0].action = '修订了步骤'
  assert.equal((await api(status + '&variant_index=1')).body.task, null)
  assert.equal((await api(start)).code, 409)
})

test('the worker repairs a missing file using the case schema without replaying operations', async t => {
  let repair, starts = 0
  const runner = createLiveVerificationRunner({
    apiProxy: {}, agents: { get: () => ({ id: 'parent' }) },
    subagents: { start: async () => {
      starts++
      return { id: 'worker', result: Promise.resolve('no result'),
        continuePrompt: async ([msg]) => {
          repair = msg.text
          return JSON.stringify({ items: [{ target_key: key, business_outcome: 'not_run', notes: '缺少操作原文' }] })
        },
      }
    } },
  }, { resolveModel: async () => 'fixture', createSession: async () => 'parent' })
  const { api, dataRoot, wait, executed } = await fixture(t, runner)
  await mkdir(path.join(dataRoot, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(dataRoot, '.agents/pangea/dsh.md'), '# Test workspace\n')
  const { task } = await wait((await api({ ...request, cwd: dataRoot })).body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(starts, 1)
  assert.equal(task.case_results[0].business_outcome, 'not_run')
  assert.match(repair, /live-case-result-v1/)
  assert.doesNotMatch(repair, /"blocked"|"excluded"/)
  assert.equal(executed.length, 1)
})

test('two requests during model discovery share the same attempt', async t => {
  const { api, service, wait } = await fixture(t, async () => ({
    items: [{ target_key: key, business_outcome: 'not_run', notes: '缺少操作原文' }],
  }))
  let starts = 0
  service.validateModel = async () => { starts++; await new Promise(resolve => setTimeout(resolve, 60)); return 'test' }
  const [a, b] = await Promise.all([api(request), api(request)])
  assert.equal(a.code, 202)
  assert.equal(b.code, 202)
  assert.equal(a.body.task.id, b.body.task.id)
  assert.equal(starts, 1)
  await wait(a.body.task.id)
  assert.equal((await api(status)).body.history.length, 1)
})

test('selection is exact, persisted against its run, and cannot silently bypass required instrumentation', async t => {
  const { api, cases, wait, executed } = await fixture(t, async w => ({
    items: w.record.targets.map(t => ({ target_key: t.target_key, business_outcome: 'not_run', notes: '无观察入口' })),
  }))
  for (const patch of [{ run_id: 'old' }, { target_key: 'TC1' }, { variant_index: 3 }, { target_keys: [] }]) {
    assert.ok((await api({ ...request, ...patch })).code >= 400)
  }
  cases.push({ ...cases[0] })
  assert.equal((await api(request)).code, 409)
  cases.pop()
  cases[0].execution_readiness = 'needs_instrumentation'
  assert.equal((await api(request)).code, 409)
  assert.equal(executed.length, 0)
  delete cases[0].execution_readiness
  cases[0].source_record = { body: { readiness: 'needs_instrumentation' } }
  assert.equal((await api(request)).code, 409)
  cases[0].execution_readiness = 'ready'
  const response = await api({ ...request, target_keys: [key, 'unit/b'] })
  const { task } = await wait(response.body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(task.case_results.map(row => row.target_key), [key, 'unit/b'])
  assert.equal((await api(status.replace('unit%2Fnas-07', 'unit%2Fb'))).body.task.id, task.id)
})

test('all variants go to the worker separately, and only complete results are displayed under the source case', async t => {
  const { api, cases, wait } = await fixture(t, async w => {
    const input = JSON.parse(await readFile(w.inputPath, 'utf8'))
    assert.equal(input.targets.length, 2)
    const items = []
    for (const target of input.targets) {
      assert.equal(target.variants.length, 1)
      const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe-' + target.variants[0].label,
        '--case-key', target.target_key, '--step', '1')
      const progress = (await api(status)).body.task.progress
      assert.equal(progress.target_key, key)
      assert.equal(progress.variant_index, items.length)
      items.push(outcome(entry.command_id, target.target_key))
    }
    assert.match(w.validateOutput({ items: items.slice(0, 1) }).error, /缺少目标/)
    return { items }
  })
  cases[0].variants = [{ label: 'A' }, { label: 'B' }]
  const { task } = await wait((await api(request)).body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal((await api(status)).body.task.id, task.id)
  assert.deepEqual(task.case_results.map(r => [r.target_key, r.variant_index]), [[key, 0], [key, 1]])
  assert.equal(new Set(task.case_results.map(r => r.execution_target_key)).size, 2)
})

test('SSH route, stacked links and their aliases override a conflicting business port selection', () => {
  const snap = parseStage0Snapshot([
    '---PANGEA_SNAP_BEGIN---', 'SSH_DEV:mgmt.20', 'LOWER:mgmt.20 bond1', 'LOWER:bond1 enp1',
    'LOWER:bond1 enp2', 'ADDR:enp1 inet 192.0.2.55/24', 'ADDR:data0 inet 192.0.2.3/24',
    'ARRAY_PORT:id=CTE0.IOM1.P0 nic=enp1 ip=192.0.2.55', '---PANGEA_SNAP_END---',
  ].join('\n'), { dataNics: ['enp1', 'mgmt.20', 'data0'], dataIps: ['192.0.2.55'] })
  for (const port of ['mgmt.20', 'bond1', 'enp1', 'enp2', 'CTE0.IOM1.P0']) assert.ok(snap.mgmt_nics.includes(port), port)
  assert.deepEqual(snap.available_data_nics, ['data0'])
  assert.ok(!snap.available_data_ips.includes('192.0.2.55'))
})

test('stop awaits reverse cleanup, protects the SSH interface and releases the environment', async t => {
  const ready = Promise.withResolvers()
  const { api, dataRoot, service, executed } = await fixture(t, async w => {
    try {
      for (const op of ['exec', 'register-cleanup']) {
        await assert.rejects(cli(w, op, '--target', 'array', '--cmd', 'ip link set dev ctl0 down'), /管理网口/)
      }
      for (const name of ['first', 'second']) {
        await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'undo-' + name)
      }
      await cli(w, 'exec', '--target', 'array', '--cmd', 'fixture-write')
      ready.resolve()
    } catch (e) { ready.reject(e); throw e }
    await new Promise(resolve => w.signal.addEventListener('abort', resolve, { once: true }))
  })
  const id = (await api(request)).body.task.id
  await ready.promise
  const task = await service.cancel({ dataRoot, verifyId: id })
  assert.equal(task.status, 'cancelled')
  assert.deepEqual(executed.slice(1), ['fixture-write', 'undo-second', 'undo-first'])
  assert.equal(task.cleanup.status, 'ok')
  assert.equal(task.case_results.length, 0)
  assert.deepEqual(service.getLocks(), {})
})

test('failed cleanup cannot report recovery or produce a learning note', async t => {
  const { api, wait } = await fixture(t, async w => {
    await cli(w, 'register-cleanup', '--target', 'array', '--cmd', 'cleanup-failure')
    const entry = await cli(w, 'exec', '--target', 'array', '--cmd', 'observe')
    return { items: [outcome(entry.command_id)] }
  })
  const { task } = await wait((await api(request)).body.task.id)
  assert.equal(task.status, 'completed', task.error)
  assert.equal(task.cleanup.status, 'failed')
  assert.equal(task.case_results[0].cleanup_verified, false)
  assert.equal(task.skill_learning, undefined)
})

test('preflight failure and preflight-only evidence never give a successful case', async t => {
  const f = await fixture(t, async () => assert.fail('worker should not run'), 'offline')
  const { task } = await f.wait((await f.api(request)).body.task.id)
  assert.equal(task.status, 'blocked')
  assert.equal(task.case_results[0].business_outcome, 'not_run')
  assert.deepEqual(task.draft_verdicts, [])
  const g = await fixture(t, async w => ({ items: [outcome(w.record.preflight.command_ids[0])] }))
  const result = await g.wait((await g.api(request)).body.task.id)
  assert.equal(result.task.status, 'failed')
  assert.match(result.task.error, /业务回执/)
  assert.deepEqual(result.task.case_results, [])
})
