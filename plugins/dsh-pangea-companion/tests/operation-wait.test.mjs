import assert from 'node:assert/strict'
import test from 'node:test'
import { createFaultInjectionPanel } from '../src/fault-injection-view.js'
import { buildProcess, injectionProcess, liveProcess, processDetail } from '../src/verification-process.js'
import { executionMotion, modelMotion } from '../src/verification-motion.js'

test('执行器、目录、默认模型和人工选择是独立的判定条件', () => {
  const request = { status: 'ready', provider_id: 'A', cwd: 'first' }
  const mode = (discovery, patch = {}, ready = true) =>
    modelMotion(discovery, 'A', 'first', { ...request, ...patch }, { ready })
  assert.equal(mode({ loading: true }), 'thinking')
  assert.equal(mode({ error: '读取失败' }), 'error')
  assert.equal(mode({}, { provider_id: 'B' }), 'waiting')
  assert.equal(mode({}, { cwd: 'previous' }), 'waiting')
  assert.equal(mode({}, { status: 'loading' }), 'working')
  assert.equal(mode({}, { status: 'error' }), 'error')
  assert.equal(mode({}, {}, false), 'waiting')
  assert.equal(mode({}), 'success')
})

test('执行台只按任务状态和活动回执变化，清理、取消和同步中断优先', () => {
  const task = { id: 'task', status: 'running', progress: { stage: 'learning' } }
  assert.equal(executionMotion(task, true, false), 'thinking')
  assert.equal(executionMotion({ ...task, execution_stage: 'cleanup' }, true, false), 'working')
  assert.equal(executionMotion({ ...task, cancelling: true }, true, false), 'stopping')
  assert.equal(executionMotion(task, true, true), null)
  assert.equal(executionMotion(task, false, false), null)
  const React = { createElement: (tag, props, ...children) => ({ tag, props, children }) }
  for (const [kind, project, sample, expected] of [
    ['live', liveProcess, task, 'thinking'],
    ['live', liveProcess, { ...task, status: 'confirmed' }, null],
    ['live', liveProcess, { ...task, status: 'failed', failure_stage: 'running' }, null],
    ['live', liveProcess, { ...task, cancelling: true, execution_stage: 'cleanup' }, 'stopping'],
    ['injection', injectionProcess, { id: 'i', status: 'generating' }, 'working'],
    ['injection', injectionProcess, { id: 'i', status: 'cancelled' }, null],
    ['build', buildProcess, { id: 'b', status: 'pushing' }, 'working'],
    ['build', buildProcess, { id: 'b', status: 'pushed' }, null],
  ]) {
    for (const stale of [false, true]) {
      const detail = processDetail(React, project(sample), '执行状态', { kind, task: sample, stale })
      const marks = detail.children[0].children.filter(n => n?.tag === 'pangea-wait')
      assert.deepEqual(marks.map(n => n.props.mode), stale || !expected ? [] : [expected, expected])
    }
  }
})

test('打桩工作区切换执行器时旧请求失效，重试、手选和就绪在原位切换', async t => {
  let Window
  try { ({ Window } = await import('happy-dom')) }
  catch (error) {
    if (process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    return t.skip('React DOM dependencies unavailable')
  }
  const window = new Window({ url: 'http://localhost/' })
  const previous = new Map()
  const requests = []
  const fetch = async (url, options) => {
    const input = options?.body && JSON.parse(options.body)
    if (input?.action === 'models') return new Promise(resolve => {
      requests.push({ provider: input.provider_id, signal: options.signal, resolve: body => resolve(Response.json(body)) })
    })
    return Response.json({ status: 'ok', providers: ['A', 'B'].map(id => ({ id, label:id, registered:true })),
      defaults: { provider_id:'A', repositories: [{ repo_id:'test', personal_branch:'work', source:{kind:'git',commit:'c'.repeat(40)} }],
        budget_defaults: { softDurationMs: 1800000, hardDurationMs: 3600000, softToolCalls: 40, stallDurationMs: 600000 } } })
  }
  for (const [name, value] of Object.entries({ window, document: window.document, fetch, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, writable:true, configurable:true })
  }
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const container = window.document.body.appendChild(window.document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => {
    await React.act(async () => root.unmount())
    await window.happyDOM.abort()
    for (const [name, old] of previous) {
      if (old) Object.defineProperty(globalThis, name, old)
      else delete globalThis[name]
    }
  })
  const Panel = createFaultInjectionPanel(React)
  const click = name => React.act(async () => {
    const button = [...container.querySelectorAll('button')].find(item => item.textContent.startsWith(name))
    assert.equal(button?.disabled, false, name)
    button.click()
  })
  const pick = (name, value) => React.act(async () => {
    const select = container.querySelector('select[aria-label="' + name + '"]')
    assert.equal(select?.disabled, false)
    select.value = value
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const reply = (request, payload) => React.act(async () => request.resolve(payload))
  const mode = () => container.querySelector('.pg-model-feedback pangea-wait[kind=model]')?.getAttribute('mode')
  await React.act(async () => root.render(React.createElement(Panel, {
    runId:'run', cwd:'/workspace', cases:[{projection_id:'case', title:'测试用例'}],
  })))
  await click('打开打桩工作区')
  const first = requests.at(-1)
  assert.equal(mode(), 'working')
  await pick('打桩执行器', 'B')
  assert.equal(first.signal.aborted, true)
  const next = requests.at(-1)
  assert.equal(next.provider, 'B')
  await reply(first, { status:'ok', provider_id:'A', catalog_id:'old', current_model:'old', models:[{ id:'old' }] })
  assert.equal(mode(), 'working')
  await reply(next, { status:'error', error:'连接中断' })
  assert.equal(mode(), 'error')
  await click('刷新模型')
  assert.equal(mode(), 'working')
  await reply(requests.at(-1), { status:'ok', provider_id:'B', catalog_id:'new', models:[{ id:'chosen' }] })
  assert.equal(mode(), 'waiting')
  await pick('打桩模型', 'chosen')
  assert.equal(mode(), 'success')
  assert.match(container.textContent, /已确认模型：chosen/)
})
