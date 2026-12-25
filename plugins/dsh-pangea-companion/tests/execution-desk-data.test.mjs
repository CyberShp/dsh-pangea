import assert from 'node:assert/strict'
import test from 'node:test'
import { useDeskData, useDeskReceipts } from '../src/execution-desk-data.js'

const running = { id: 'verify', status: 'running', run_id: 'r' }
const generating = { id: 'patch', status: 'generating', run_id: 'r' }
const response = value => Response.json({ status: 'ok', ...value })
const tasks = (...rows) => response({ tasks: rows })
const activity = (row, build_id, message = '记录') => response({
  activity: { id: row.id, run_id: row.run_id, build_id, groups: [[], [{ message }], [], [], []] },
})
const watch = (live, injection) => [
  ...live.slice(0, 1).map(task => ({ kind: 'live', task, key: 'live' })),
  ...injection.slice(0, 1).map(task => ({ kind: 'injection', task, build: task.latest_attempt, key: 'patch' })),
]

async function setup(t, answer, useData = useDeskData) {
  let Window
  try {
    ;({ Window } = await import('happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    t.skip('React DOM dependencies unavailable')
    return
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { act } = React
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.abort() })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const query = Object.fromEntries(searchParams)
    calls.push({ pathname, ...query, ...options })
    return answer(query)
  })
  let snapshot
  function Panel(props) {
    snapshot = useData(React, props)
    return null
  }
  const render = (props = {}) => act(async () => root.render(React.createElement(Panel, { watch, ...props })))
  const tick = ms => act(async () => t.mock.timers.tick(ms))
  const foreground = value => act(async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: value ? 'visible' : 'hidden' })
    document.dispatchEvent(new window.Event('visibilitychange'))
  })
  return { calls, render, tick, act, foreground, state: () => snapshot, detail: key => snapshot.activities.get(key) }
}

test('只读取当前模块，大队列只订阅关注的任务，重复数据保留引用', async t => {
  const old = Array.from({ length: 1000 }, (_, id) => ({ id: 'old-' + id, status: 'completed' }))
  const desk = await setup(t, q => {
    if (q.view === 'summary') return tasks({ status: 'unreadable' }, running, ...old)
    return activity(running)
  })
  if (!desk) return
  const { render, tick, calls, state, detail } = desk
  const props = { kind: 'live', cwd: '/repo & 中文', dataRoot: '/tmp/dom' }
  await render()
  await render({ kind: 'other' })
  await render({ ...props, visible: false })
  assert.equal(calls.length, 0)
  await render(props)
  assert.deepEqual(calls.map(c => c.view), ['summary', 'activity'])
  assert.equal(calls[1].verify_id, 'verify')
  assert.equal(state().live.length, 1001)
  assert.deepEqual(state().injection, [])
  assert.equal(state().loading, false)
  const previous = detail('live').data
  const list = state().live
  await tick(4000)
  assert.equal(detail('live').data, previous)
  assert.equal(state().live, list)
  await render({ ...props, watch: lv => watch(lv, [generating]) })
  assert.equal(state().activities.size, 1)
  assert.ok(calls.every(c => c.pathname === '/api/pangea-companion/live-verification'))
  assert.ok(calls.every(c => c.cwd === props.cwd && c.data_root === props.dataRoot && c.cache === 'no-store'))
  await render({ ...props, watch: () => [] })
  assert.ok(calls[1].signal.aborted)
  assert.equal(calls[0].signal.aborted, false)
  assert.equal(detail('live'), undefined)
})

test('切换模块会中断摘要及操作请求，不保留另一页的记录或错误，迟到数据无效', async t => {
  const pending = Promise.withResolvers(), late = Promise.withResolvers()
  let liveReads = 0, activityReads = 0
  const desk = await setup(t, q => {
    if (q.view === 'overview') return pending.promise
    if (q.view === 'summary') return ++liveReads === 1 ? tasks(running) : new Response('', { status: 500 })
    if (q.verify_id) return ++activityReads === 1 ? activity(running) : late.promise
    return activity(generating)
  })
  if (!desk) return
  const { render, tick, calls, state, act, detail } = desk
  await render({ kind: 'live' })
  await tick(1500)
  assert.ok(state().errors.live)
  assert.ok(detail('live').data)
  const previous = [...calls]
  await render({ kind: 'injection' })
  assert.ok(previous.every(c => c.signal.aborted))
  assert.equal(state().loading, true)
  assert.deepEqual(state().live, [])
  assert.deepEqual(state().errors, {})
  assert.equal(state().activities.size, 0)
  await tick(30000)
  assert.deepEqual(calls.slice(previous.length).map(c => c.view), ['overview'])
  await act(async () => pending.resolve(tasks(generating)))
  await act(async () => late.resolve(activity(running)))
  assert.deepEqual(state().injection, [generating])
  assert.deepEqual(state().live, [])
  assert.ok(detail('patch').data)
  assert.equal(detail('live'), undefined)
  assert.equal(state().loading, false)
  assert.equal(calls.at(-1).pathname, '/api/pangea-companion/fault-injection')
  assert.equal(calls.at(-1).build_id, '')
  assert.equal(calls.at(-1).task_id, generating.id)
  assert.equal(calls.at(-1).run_id, generating.run_id)
  await render({ kind: 'live' })
  assert.deepEqual(state().injection, [])
  assert.deepEqual(state().live, [])
  assert.equal(state().activities.size, 0)
})

test('同一任务只保留当前项目、运行和构建，隐藏时取消请求，迟到响应不会串入', async t => {
  const slow = Promise.withResolvers()
  const build = { build_id: 'build-1', status: 'composing' }
  const row = { ...generating, status: 'ready', latest_attempt: build }
  const desk = await setup(t, q => {
    if (q.view === 'overview') return tasks(row)
    return q.cwd === '/a' ? slow.promise : activity(row, build.build_id, '正确')
  })
  if (!desk) return
  const { render, tick, act, calls, detail, foreground } = desk
  await render({ kind: 'injection', cwd: '/a' })
  assert.ok(detail('patch').loading)
  const first = calls.at(-1)
  assert.equal(first.build_id, build.build_id)
  await tick(6000)
  assert.equal(calls.filter(c => c.task_id).length, 1)
  await render({ kind: 'injection', cwd: '/b' })
  assert.ok(first.signal.aborted)
  await act(async () => slow.resolve(activity(row, build.build_id, '过期')))
  assert.equal(detail('patch').data.groups[1][0].message, '正确')
  const before = calls.length
  await foreground(false)
  assert.ok(calls.every(c => c.signal.aborted))
  await tick(30000)
  assert.equal(calls.length, before)
  await foreground(true)
  assert.equal(calls.length, before + 2)
  await render({ kind: 'injection', cwd: '/b', visible: false })
  assert.ok(calls.every(c => c.signal.aborted))
})

test('出包结束取消悬挂中的读请求，最后一份回执只读一次，重试相同构建时重新订阅', async t => {
  const slow = Promise.withResolvers()
  let status = 'pushing'
  const row = { ...generating, status: 'ready' }
  let reads = 0
  const desk = await setup(t, q => {
    if (q.view === 'overview') return tasks({ ...row, latest_attempt: { status, build_id: 'abc' } })
    return ++reads === 2 ? slow.promise : activity(row, 'abc', status)
  })
  if (!desk) return
  const { render, calls, act, tick, detail } = desk
  await render({ kind: 'injection' })
  await tick(1000)
  const pending = calls.at(-1)
  assert.equal(reads, 2)
  status = 'failed'
  await tick(500)
  assert.ok(pending.signal.aborted)
  assert.equal(reads, 3)
  await act(async () => slow.resolve(activity(row, 'abc', 'pushing')))
  await tick(12000)
  assert.equal(reads, 3)
  assert.equal(detail('patch').data.groups[1][0].message, 'failed')
  status = 'pushing'
  await tick(12000)
  assert.equal(reads, 4)
  assert.equal(detail('patch').data.groups[1][0].message, 'pushing')
})

test('身份不匹配或读取失败保留已核对快照，独立退避并支持手动重试', async t => {
  const versions = [activity(running), activity({ ...running, id: 'else' }),
    activity({ ...running, run_id: 'other' }), activity(running, 'unexpected'), activity(running)]
  let fail = false
  const desk = await setup(t, q => {
    if (q.view === 'summary') return fail ? new Response('', { status: 500 }) : tasks(running)
    return versions.shift() || activity(running)
  })
  if (!desk) return
  const { render, tick, act, state, detail } = desk
  await render({ kind: 'live' })
  const verified = detail('live').data
  await tick(1000)
  for (let attempt = 0; attempt < 3; attempt++) {
    assert.ok(detail('live').error)
    assert.equal(detail('live').data, verified)
    await tick(3500)
  }
  assert.ok(!detail('live').error)
  fail = true
  await tick(1500)
  assert.ok(state().errors.live)
  assert.equal(state().live[0].id, running.id)
  assert.ok(!state().errors.injection)
  fail = false
  await act(async () => state().refresh())
  assert.ok(!state().errors.live)
})

test('切换构建 ID 清空旧记录，拒绝旧分支的成功回执，即使任务和运行标识相同', async t => {
  let build_id = 'first'
  const next = Promise.withResolvers()
  const desk = await setup(t, q => {
    if (q.view === 'overview') return tasks({ ...generating, status: 'ready', latest_build: { build_id, status: 'pushing' } })
    if (q.build_id === 'first') return activity(generating, 'first', '已推送')
    return next.promise
  })
  if (!desk) return
  const { render, state, calls, act, tick, detail } = desk
  await render({ kind: 'injection' })
  assert.equal(detail('live'), undefined)
  assert.equal(state().live.length, 0)
  assert.equal(detail('patch').data.build_id, 'first')
  build_id = 'second'
  await tick(1500)
  assert.equal(calls.at(-1).build_id, 'second')
  assert.equal(detail('patch').data, undefined)
  await act(async () => next.resolve(activity(generating, 'first', '已推送')))
  assert.equal(detail('patch').data, undefined)
  assert.ok(detail('patch').error)
})

test('终态回执迟到时只保留已完成记录，重试同一构建不带入上次状态', async t => {
  let status = 'pushing'
  const row = { ...generating, status: 'ready' }
  const terminal = Promise.withResolvers()
  const retry = Promise.withResolvers()
  const desk = await setup(t, q => {
    if (q.view === 'overview') return tasks({ ...row, latest_attempt: { status, build_id: 'same' } })
    if (status === 'failed') return terminal.promise
    if (status === 'composing') return retry.promise
    return response({ activity: { id: row.id, run_id: row.run_id, build_id: 'same',
      groups: [[], [], [{ state: 'done' }], [{ state: 'running' }, { state: 'info', current: true }], []] } })
  })
  if (!desk) return
  const { render, act, tick, detail, calls } = desk
  await render({ kind: 'injection' })
  assert.equal(detail('patch').data.groups[3].length, 2)
  status = 'failed'
  await tick(1500)
  const last = calls.at(-1)
  assert.equal(detail('patch').loading, true)
  assert.equal(detail('patch').data.groups[2].length, 1)
  assert.equal(detail('patch').data.groups[3].length, 0)
  status = 'composing'
  await tick(12000)
  assert.ok(last.signal.aborted)
  assert.equal(detail('patch').data, undefined)
  await act(async () => terminal.resolve(activity(row, 'same', '上次失败')))
  assert.equal(detail('patch').data, undefined)
  await act(async () => retry.resolve(activity(row, 'same', '新尝试')))
  assert.equal(detail('patch').data.groups[1][0].message, '新尝试')
})

const receipts = (task, command_id) => response({ id: task.id, run_id: task.run_id, receipts: [{ command_id }] })

test('命令回执按需读取，关页或切换到后台停止，返回前台再继续', async t => {
  const desk = await setup(t, () => receipts(running, 'c1'), useDeskReceipts)
  if (!desk) return
  const { render, calls, tick, state, foreground } = desk
  const props = { task: running, cwd: '/repo & 中文', dataRoot: '/tmp/a b', enabled: true, running: true }
  await render({ task: running })
  await render({ ...props, enabled: false })
  await render({ ...props, task: null })
  await render({ ...props, task: { id: 'bad', status: 'unreadable' } })
  await render({ ...props, visible: false })
  assert.equal(calls.length, 0)
  assert.deepEqual(state().rows, [])
  assert.equal(state().loading, false)
  await render(props)
  assert.equal(calls.length, 1)
  const rows = state().rows
  assert.deepEqual(rows, [{ command_id: 'c1' }])
  await render({ ...props, task: { ...running } })
  await tick(2999)
  assert.equal(calls.length, 1)
  await tick(1)
  assert.equal(calls.length, 2)
  assert.equal(state().rows, rows)
  await foreground(false)
  assert.ok(calls.every(c => c.signal.aborted))
  await tick(15000)
  assert.equal(calls.length, 2)
  await foreground(true)
  assert.equal(calls.length, 3)
  await render({ ...props, enabled: false })
  assert.ok(calls.at(-1).signal.aborted)
  assert.deepEqual(state().rows, [])
  await tick(15000)
  assert.equal(calls.length, 3)
  assert.ok(calls.every(c => c.view === 'receipts' && c.pathname === '/api/pangea-companion/live-verification' &&
    c.verify_id === running.id && c.cwd === props.cwd && c.data_root === props.dataRoot && c.cache === 'no-store'))
})

test('命令回执隔离任务、运行和目录，拒绝错配及无效回执，失败可自动恢复和主动刷新', async t => {
  const slow = Promise.withResolvers()
  const next = { ...running, id: 'next' }, retry = { ...next, run_id: 'updated' }
  const replies = [receipts(running, 'first'), slow.promise, receipts(next, 'old-run'),
    receipts(running, 'old-id'), response({ ...retry, status: 'ok', receipts: [null] }),
    receipts(retry, 'ok'), new Response('', { status: 503 }), receipts(retry, 'manual'), receipts(retry, 'reload'),
    new Response('', { status: 500 })]
  const desk = await setup(t, () => replies.shift(), useDeskReceipts)
  if (!desk) return
  const { render, state, calls, act, tick } = desk
  const props = { task: retry, enabled: true }
  await render({ ...props, task: running })
  assert.equal(state().rows[0].command_id, 'first')
  await render({ ...props, task: next })
  assert.equal(state().loading, true)
  assert.deepEqual(state().rows, [])
  await render(props)
  assert.ok(calls[1].signal.aborted)
  await act(async () => slow.resolve(receipts(next, 'late')))
  for (let i = 0; i < 3; i++) {
    assert.ok(state().error)
    assert.deepEqual(state().rows, [])
    await tick(3500)
  }
  assert.equal(state().rows[0].command_id, 'ok')
  await tick(3000)
  assert.ok(state().error)
  assert.equal(state().rows[0].command_id, 'ok')
  await act(async () => state().refresh())
  assert.ok(!state().error)
  assert.equal(state().rows[0].command_id, 'manual')
  await render({ ...props, reload: 1 })
  assert.equal(state().rows[0].command_id, 'reload')
  await render({ ...props, cwd: '/other' })
  assert.deepEqual(state().rows, [])
  assert.ok(state().error)
})

test('运行中的回执读取不重入，终态中止旧读并只补取一次，重试不展示上一轮回执', async t => {
  const slow = Promise.withResolvers(), last = Promise.withResolvers(), retry = Promise.withResolvers()
  const replies = [receipts(running, 'first'), slow.promise, last.promise, retry.promise]
  const desk = await setup(t, () => replies.shift(), useDeskReceipts)
  if (!desk) return
  const { render, state, calls, act, tick } = desk
  const props = { enabled: true, task: running, running: true }
  await render(props)
  await tick(3000)
  await tick(18000)
  assert.equal(calls.length, 2)
  await render({ ...props, running: false })
  assert.equal(calls.length, 3)
  assert.ok(calls[1].signal.aborted)
  assert.ok(state().loading)
  await act(async () => last.resolve(receipts(running, 'last')))
  await act(async () => slow.resolve(receipts(running, 'stale')))
  await tick(18000)
  assert.equal(calls.length, 3)
  assert.equal(state().rows[0].command_id, 'last')
  await render(props)
  assert.ok(state().loading)
  assert.deepEqual(state().rows, [])
  await act(async () => retry.resolve(receipts(running, 'retry')))
  assert.equal(state().rows[0].command_id, 'retry')
})
