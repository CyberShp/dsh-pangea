import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { createFaultInjectionPanel, createFaultInjectionTaskDetail } from '../src/fault-injection-view.js'
const window = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Event', 'MouseEvent']) Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react'), { createRoot } = await import('react-dom/client'), { act } = React
const calls = []
let catalogMode = 'ready'
let defaultAgentModel = 'old-analysis-model'
const budgetDefaults = { softDurationMs: 30 * 60000, hardDurationMs: 60 * 60000, softToolCalls: 40, stallDurationMs: 10 * 60000 }
let autoTools = true
let registered = true
globalThis.fetch = async (url, options = {}) => {
  const body = options.body ? JSON.parse(options.body) : null
  calls.push(body)
  if (body?.action === 'rediscover') {
    registered = true
    return Response.json({ status: 'ok', providers: [{ id: 'a', label: 'A', available: true, registered: true }] })
  }
  if (body?.action === 'models') {
    if (catalogMode === 'error') return Response.json({ status: 'error', error: '刷新模型：连接失败' }, { status: 400 })
    return Response.json({ status: 'ok', provider_id: body.provider_id, catalog_id: `receipt-${body.provider_id}`, current_model: `${body.provider_id}/default`, models: catalogMode === 'empty' ? [] : [{ id: `${body.provider_id}/default` }, { id: `${body.provider_id}/other` }] })
  }
  if (body?.action === 'generate') return Response.json({ status: 'ok', task: { id: 'task', status: 'ready', repositories: [], case_keys: ['case'], cases: [], verification: [] } })
  if (new URL(url, 'http://localhost/').searchParams.get('task_id')) {
    return Response.json({ status: 'ok', task: { id: 'task', status: 'failed', repositories: [], cases: [], verification: [], case_keys: ['case'],
      telemetry: { soft_duration_ms: 2100000, soft_tool_budget: 55, hard_duration_ms: 5400000, length_continuations: 1 } } })
  }
  return Response.json({ status: 'ok', providers: registered ? [{ id: 'a', label: 'A', registered: true }, { id: 'b', label: 'B', registered: true }] : [], defaults: { budget_defaults: budgetDefaults, budget_auto_tools: autoTools, provider_id: 'a', agent_model: defaultAgentModel, repositories: [{ repo_id: 'repo', personal_branch: 'main', source: { kind: 'git', commit: 'a'.repeat(40) } }] } })
}
const container = document.createElement('div'); document.body.append(container)
const root = createRoot(container), Panel = createFaultInjectionPanel(React), created = []
const findButton = text => [...container.querySelectorAll('button')].find(item => item.textContent.startsWith(text))
const click = async text => { const button = findButton(text); assert.ok(button, text); assert.equal(button.disabled, false); await act(async () => button.click()) }
const input = label => container.querySelector(`[aria-label="${label}"]`)
const change = async (label, value) => {
  const element = input(label)
  assert.ok(element, label)
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set
  await act(async () => { setter.call(element, value); element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })
}
try {
  await act(async () => root.render(React.createElement(Panel, { runId: 'run', cwd: '/workspace', cases: [{ projection_id: 'case', title: 'case' }], onCreated: task => created.push(task) })))
  await click('打开打桩工作区')
  assert.equal(container.querySelector('[aria-label="打桩模型"]').tagName, 'SELECT')
  assert.equal(container.querySelector('[aria-label="打桩模型"]').value, '')
  assert.equal(findButton('生成打桩修改').disabled, false)
  await change('打桩模型', 'a/other')
  await change('打桩执行器', 'b')
  assert.equal(container.querySelector('[aria-label="打桩模型"]').value, '')
  assert.ok(calls.some(body => body?.action === 'models' && body.provider_id === 'b'))
  catalogMode = 'error'; await click('刷新模型')
  assert.equal(findButton('生成打桩修改').disabled, true); assert.match(container.textContent, /连接失败/)
  catalogMode = 'empty'; await click('刷新模型')
  assert.equal(findButton('生成打桩修改').disabled, true)
  catalogMode = 'ready'; await click('刷新模型'); await click('生成打桩修改')
  const sent = calls.find(body => body?.action === 'generate')
  assert.equal(sent.agent_catalog_id, 'receipt-b'); assert.equal(sent.agent_model, 'b/default')
  for (const key of ['budget', 'budget_defaults', 'budget_auto_tools']) assert.equal(Object.hasOwn(sent, key), false)
  assert.equal(created.at(-1).id, 'task')
  assert.equal(input('探索时长（分钟）').placeholder, '默认 30')
  assert.equal(input('探索工具调用次数').placeholder, '默认 40')
  assert.equal(input('总时长上限（分钟）').placeholder, '默认 60')
  assert.equal(input('无进展超时（分钟）').placeholder, '默认 10')
  await change('探索时长（分钟）', '60')
  assert.equal(findButton('生成打桩修改').disabled, true)
  assert.match(container.textContent, /总时长上限须大于探索时长/)
  await change('探索时长（分钟）', '35')
  await change('总时长上限（分钟）', '1441')
  assert.equal(findButton('生成打桩修改').disabled, true)
  await change('总时长上限（分钟）', '90')
  for (const invalid of ['0', '1.5', '10001', '-5', 'NaN']) {
    await change('探索工具调用次数', invalid)
    assert.equal(findButton('生成打桩修改').disabled, true, invalid)
  }
  await change('探索工具调用次数', '55')
  await change('无进展超时（分钟）', '12')
  await click('生成打桩修改')
  assert.deepEqual(calls.at(-1).budget, { softDurationMs: 2100000, hardDurationMs: 5400000, softToolCalls: 55, stallDurationMs: 720000 })
  await change('探索工具调用次数', '')
  await click('生成打桩修改')
  assert.equal(Object.hasOwn(calls.at(-1).budget, 'softToolCalls'), false)

  // Verify Round 4 model-inheritance fix: when Run defaults.agent_model ('a/other') exists in provider catalog, keep fast model instead of falling back to 'a/default'
  calls.length = 0
  defaultAgentModel = 'a/other'
  const cases = Array.from({ length: 8 }, (_, i) => ({ projection_id: `case-${i}`, title: `case-${i}` }))
  await act(async () => root.render(React.createElement(Panel, { key: 'run-fast', runId: 'run-fast', cwd: '/workspace', cases, onCreated: task => created.push(task) })))
  await click('打开打桩工作区')
  assert.equal(input('探索工具调用次数').placeholder, '默认 64')
  assert.equal(container.querySelector('[aria-label="打桩模型"]').value, 'a/other')
  await click('生成打桩修改')
  const fastSent = calls.find(body => body?.action === 'generate')
  assert.equal(fastSent.agent_catalog_id, 'receipt-a')
  assert.equal(fastSent.agent_model, 'a/other')
  assert.equal(fastSent.budget, undefined)
  autoTools = false
  budgetDefaults.softToolCalls = 48
  await act(async () => root.render(React.createElement(Panel, { key: 'configured', runId: 'configured', cwd: '/workspace', cases })))
  await click('打开打桩工作区')
  assert.equal(input('探索工具调用次数').placeholder, '默认 48')
  registered = false
  calls.length = 0
  await act(async () => root.render(React.createElement(Panel, { key: 'rediscover', runId: 'rediscover', cwd: '/workspace', cases })))
  await click('打开打桩工作区')
  assert.equal(input('打桩执行器').disabled, true)
  assert.equal(findButton('生成打桩修改').disabled, true)
  assert.ok(!calls.some(body => body?.action === 'models'))
  await click('重新检测')
  assert.equal(input('打桩执行器').value, 'a')
  assert.equal(input('打桩模型').value, 'a/other')
  assert.equal(findButton('生成打桩修改').disabled, false)
  await click('重新检测')
  assert.equal(calls.filter(body => body?.action === 'models').length, 2, '重新检测同一执行器后也要更新模型')
  await act(async () => root.render(React.createElement(createFaultInjectionTaskDetail(React), { runId: 'run', taskId: 'task' })))
  assert.match(container.textContent, /探索时长预算 35 分钟.*探索工具预算 55 次.*总时长上限 90 分钟.*截断后续写 1 次/)
  console.log('PASS: model selection, catalog receipt, injection budget overrides, scaled defaults and task telemetry in React DOM')
} finally { await act(async () => root.unmount()); window.happyDOM.abort() }
