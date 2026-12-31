import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createInjectionGenerator } from '../src/fault-injection-agent.js'
import { activitySnapshot } from '../src/verification-activity.js'
import { injectionProcess, processTrack } from '../src/verification-process.js'

test('命令回执按阶段和会话隔离，超时和清理同时存在，过滤敏感内容和原始输出', () => {
  const task = { id: 't', status: 'running', execution_stage: 'cleanup', failure_stage: 'running', error: '读取超时',
    activity: [{ phase: 'cleanup', message: '检查环境', state: 'running' }] }
  const { groups } = activitySnapshot('live', task, [
    { session_id: 'elsewhere', phase: 'worker', command: 'private-value' },
    { phase: 'preflight', command: 'curl -H "Authorization: Bearer private-value"', error: 'token=private-value' },
    { phase: 'preflight', command: 'cat private-value' },
    { phase: 'worker', command_id: 'cmd-0003', kind: 'exec', target: 'host', command: 'multipath -ll',
      exit_code: 1, timed_out: true, stdout: 'private-value', stderr: '等待读取超时' },
    { phase: 'cleanup', kind: 'interactive', command: 'private-value', blocked: true },
  ])
  assert.doesNotMatch(JSON.stringify(groups), /private-value/)
  assert.equal(groups[0][0].subject, 'cat')
  assert.equal(groups[2].length, 1)
  assert.equal(groups[2][0].state, 'failed')
  assert.match(groups[2][0].subject, /multipath/)
  assert.match(groups[2][0].note, /cmd-0003.*执行超时/)
  assert.deepEqual(groups[3].map(row => row.state), ['running', 'failed'])
})

test('显示正在执行的用例动作，按阶段限制记录数量，打桩只关联指定尝试', () => {
  const task = { id: 't', status: 'running', progress: { stage: 'running', target_key: 'test', step_index: 2 },
    targets: [{ target_key: 'test', steps: ['忽略', { action: '核对路径切换后的容量' }] }] }
  const rows = Array.from({ length: 80 }, (_, i) => ({ phase: 'worker', command: 'lsblk /dev/test' + i, exit_code: 0 }))
  const current = activitySnapshot('live', task, rows)
  assert.equal(current.groups[2].length, 30)
  assert.match(current.groups[2][0].message, /第 2 步.*核对路径/)
  const selected = { build_id: 'new', status: 'failed', failure_phase: 'composing', activity: [
    { phase: 'composing', message: '合成补丁', state: 'failed', repo_id: 'io', path: 'src/file.c', error: '合成失败' },
  ] }
  const injection = { id: 't', run_id: 'r', latest_attempt: selected,
    latest_pushed_build: { build_id: 'old', status: 'pushed' },
    verification: [{ case_key: 'unit/example', build: { build_id: 'old' }, result: 'passed' }], case_keys: ['unit/example'],
    activity: [{ phase: 'validating', message: '检查文件属性', path: '../private-value', state: 'done' }] }
  const snapshot = activitySnapshot('injection', injection)
  assert.equal(snapshot.groups[2][0].subject, 'src/file.c')
  assert.equal(snapshot.groups[1][0].subject, '')
  assert.equal(snapshot.groups[4].length, 0)
  assert.deepEqual(activitySnapshot('build', { ...selected, id: 'new' }).groups[0], snapshot.groups[2])
})

test('命令按 5+1 测试意图大类归类，涵盖故障注入、observe 阶段与未知私有 CLI 兜底且不泄露参数', () => {
  const task = {
    id: 'lv-cat', mode: 'fault_injection', status: 'completed',
    points: [{ id: 'P1', enable: 'stubctl --enable P1', disable: 'stubctl --disable P1', observe: 'stubctl --status P1' }],
    draft_verdicts: [{ target_key: 'R-1', verdict: 'confirmed', hit_command_id: 'cmd-4', business_command_id: 'cmd-5', evidence_command_ids: ['cmd-4', 'cmd-5'] }],
    work_plan: [{ kind: 'plan', case_key: 'C-1', steps: [{ step: 1, title: '触发链路故障并验证切换' }] }],
    targets: [{ target_key: 'C-1', steps: [{ action: '断开网口观察业务' }] }],
  }
  const transcript = [
    { session_id: 'lv-cat', phase: 'preflight', kind: 'exec', command_id: 'cmd-1', target: 'host', command: 'echo PANGEA_PREFLIGHT_OK; ip -br link show', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'worker', gate_phase: 'probe_readonly', kind: 'exec', command_id: 'cmd-2', target: 'array', command: '/opt/bin/custom_probe --secret-arg=PRIVATE', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'worker', gate_phase: 'armed', kind: 'exec', command_id: 'cmd-3', target: 'array', command: 'stubctl --enable P1 --token=PRIVATE', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'observe', kind: 'exec', command_id: 'cmd-4', target: 'array', command: 'stubctl --status P1', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'worker', gate_phase: 'armed', kind: 'exec', command_id: 'cmd-5', target: 'host', command: 'sudo fio --name=io --rw=randread', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'worker', gate_phase: 'armed', kind: 'exec', command_id: 'cmd-6', target: 'host', command: 'ip link set dev eth2 down', case_key: 'C-1', step: 1, exit_code: 0 },
    { session_id: 'lv-cat', phase: 'worker', gate_phase: 'armed', kind: 'exec', command_id: 'cmd-7', target: 'array', command: '/OSM/bin/vendor_tool --apply PRIVATE | grep ok', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'worker', gate_phase: 'armed', kind: 'exec', command_id: 'cmd-8', target: 'array', command: 'stubctl --disable P1', exit_code: 0 },
    { session_id: 'lv-cat', phase: 'cleanup', kind: 'exec', command_id: 'cmd-9', target: 'host', command: 'ip link set dev eth2 up', exit_code: 0 },
  ]
  const snapshot = activitySnapshot('live', task, transcript)
  const byId = new Map(snapshot.groups.flat().filter(r => r.command_id).map(r => [r.command_id, r]))
  assert.doesNotMatch(JSON.stringify(snapshot.groups), /PRIVATE/)
  assert.equal(byId.get('cmd-1').category, 'preflight')
  assert.equal(byId.get('cmd-2').category, 'observe')
  assert.equal(byId.get('cmd-2').message, '查看 · custom_probe')
  assert.equal(byId.get('cmd-3').category, 'fault')
  assert.equal(byId.get('cmd-3').message, '启用故障注入桩点')
  assert.equal(byId.get('cmd-4').category, 'observe')
  assert.equal(byId.get('cmd-4').evidence_tag, '桩命中证据')
  assert.equal(byId.get('cmd-5').category, 'business')
  assert.equal(byId.get('cmd-5').message, '执行 FIO 读写压测')
  assert.equal(byId.get('cmd-5').evidence_tag, '业务实测回执')
  assert.equal(byId.get('cmd-6').category, 'fault')
  assert.equal(byId.get('cmd-6').message, '断开网口链路')
  assert.equal(byId.get('cmd-6').case_step.plan_title, '触发链路故障并验证切换')
  assert.equal(byId.get('cmd-7').category, 'other')
  assert.equal(byId.get('cmd-7').message, '运行 vendor_tool → grep')
  assert.equal(byId.get('cmd-8').category, 'cleanup')
  assert.equal(byId.get('cmd-8').message, '关闭并撤除故障桩点')
  assert.equal(byId.get('cmd-9').category, 'cleanup')
})

test('生成器只报告已知仓内的结构化文件位置，工具完成更新和失败保持原文件', async t => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'fi-live-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(path.join(cwd, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents', 'pangea', 'dsh.md'), 'fixture')
  const outputPath = path.join(cwd, 'result.json')
  const checkout = path.join(cwd, 'checkout')
  const events = []
  const generate = createInjectionGenerator({
    agents: { get: () => ({}) },
    pangeaAcp: { start: async (_, req) => {
      const tool = (toolCallId, update) => req.onSessionEvent({ type: 'session_update',
        update: { sessionUpdate: 'tool_call', toolCallId, title: 'secret-title', rawInput: 'secret-input', ...update } })
      tool('r', { kind: 'read', status: 'in_progress', locations: [{ path: path.join(checkout, 'src', 'a.c') }] })
      tool('r', { sessionUpdate: 'tool_call_update', status: 'completed' })
      tool('w', { kind: 'edit', status: 'failed', locations: [{ path: path.join(checkout, 'src', 'b.c') }] })
      tool('x', { kind: 'edit', status: 'completed', locations: [{ path: path.join(cwd, 'secret-outside') }] })
      tool('o', { kind: 'edit', status: 'completed', locations: [{ path: outputPath }] })
      await writeFile(outputPath, JSON.stringify({ edits: [] }))
      return { id: 'worker', result: Promise.resolve({ stopReason: 'completed' }), dispose: async () => {} }
    } },
  }, { resolveModel: async () => 'model', createSession: async () => 'parent' })
  await generate({ record: { id: 'task', provider_id: 'fixture', repositories: [{ repo_id: 'storage', path: checkout }] },
    cwd, scratchDirectory: cwd, outputPath, prompt: 'test', onStarted: async () => {}, signal: new AbortController().signal, onActivity: row => events.push(row) })
  assert.deepEqual(events.map(e => [e.message, e.state, e.path]), [
    ['读取源码', 'running', 'src/a.c'], ['读取源码', 'done', 'src/a.c'], ['编辑源码', 'failed', 'src/b.c'],
    ['运行工具', 'done', undefined], ['写入补丁方案', 'done', undefined],
  ])
  assert.equal(events[2].error, '工具执行失败')
  assert.doesNotMatch(JSON.stringify(events), /secret-|checkout/)
})

test('展开才请求明细，按任务隔离慢响应，错误可重试，关闭取消轮询', async t => {
  let Window
  try {
    ;({ Window } = await import('happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    return t.skip('React DOM dependencies unavailable')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { act } = React
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.abort() })
  const requests = []
  const pending = Promise.withResolvers()
  let respond = () => pending.promise
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    requests.push({ url, signal })
    return respond()
  })
  const task = { run_id: 'r', status: 'generating' }
  const render = (id, visible = true) => act(async () => {
    root.render(processTrack(React, injectionProcess(task), { kind: 'injection', task: { ...task, id }, url: '/' + id, visible }))
  })
  const click = selector => act(async () => document.querySelector(selector).click())
  const current = '[aria-current=step] button'
  const payload = (id, file) => Response.json({ activity: activitySnapshot('injection', {
    ...task, id, activity: [{ state: 'running', phase: 'generating', message: '读取源码', path: file }],
  }) })
  await render('one')
  assert.equal(requests.length, 0)
  await click(current)
  await render('two')
  assert.equal(requests[0].signal.aborted, true)
  assert.equal(document.querySelector('.vp-inspect'), null)
  respond = () => payload('one', 'wrong.c')
  await click(current)
  assert.match(document.body.textContent, /暂时无法读取/)
  respond = () => payload('two', 'right.c')
  await click('.vp-warning button')
  await act(async () => pending.resolve(payload('one', 'stale.c')))
  assert.match(document.body.textContent, /right\.c/)
  assert.doesNotMatch(document.body.textContent, /stale\.c|wrong\.c/)
  await render('two', false)
  assert.equal(requests.at(-1).signal.aborted, true)
  await render('two')
  await click('.vp-dismiss')
  assert.equal(requests.at(-1).signal.aborted, true)
  assert.equal(document.querySelector('.vp-inspect'), null)
  assert.equal(document.activeElement, document.querySelector(current))

  task.status = 'preparing'
  await render('two')
  await click(current)
  task.status = 'generating'
  await render('two')
  assert.equal(document.querySelector(current).getAttribute('aria-expanded'), 'true')
  assert.match(document.querySelector('.vp-inspect').textContent, /right\.c/)
  await click('.vd-process > li:first-child button')
  task.status = 'ready'
  await render('two')
  assert.match(document.querySelector('.vp-inspect').textContent, /准备源码明细/)
})
