import assert from 'node:assert/strict'
import test from 'node:test'
import { observeOperation } from '../src/environment-process.js'

const endpoint = '/api/pangea-companion/environments'
const options = { method: 'POST', body: JSON.stringify({ action: 'probe_direct', method: 'tcpdump' }) }
const collect = { method: 'POST', body: JSON.stringify({ action: 'collect_host' }) }
const event = (seq, stage) => ({ seq, stage, message: '步骤 ' + seq })
const flush = () => new Promise(resolve => setImmediate(resolve))

test('普通请求原样转交，非安全上下文仍能为每次快速采集生成独立的随机进度标识', async t => {
  const crypto = globalThis.crypto
  t.mock.getter(globalThis, 'crypto', () => ({ getRandomValues: crypto.getRandomValues.bind(crypto) }))
  const events = [], requests = []
  const run = opts => observeOperation(async (_, init) => {
    requests.push(init)
    return { progress: { state: 'done', events: [event(1, 'collect'), event(2, 'done')] } }
  }, endpoint, opts, e => events.push(e))
  const unchanged = { body: JSON.stringify({ action: 'test' }) }
  await run(unchanged)
  assert.equal(requests[0], unchanged)
  assert.deepEqual(events, [])
  await run(collect)
  await run(collect)
  const ids = requests.slice(1).map(o => JSON.parse(o.body).progressId)
  assert.ok(ids.every(id => /^[a-f0-9]{32}$/.test(id)))
  assert.notEqual(...ids)
  assert.deepEqual(events.map(e => e.stage), ['request', 'collect', 'done', 'request', 'collect', 'done'])
})

test('采集进度轮询去重，最终响应补齐记录，已关闭的轮询不能覆盖终态', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const job = Promise.withResolvers(), slow = Promise.withResolvers()
  const events = [], calls = []
  const task = observeOperation(async (_, init) => {
    calls.push(JSON.parse(init.body))
    if (calls.length === 1) return job.promise
    if (calls.length === 2) return { state: 'running', events: [event(1, 'collect')] }
    return slow.promise
  }, endpoint, collect, e => events.push(e))
  t.mock.timers.tick(350)
  await flush()
  assert.equal(events.at(-1).stage, 'collect')
  t.mock.timers.tick(450)
  await flush()
  job.resolve({ progress: { state: 'done', events: [event(1, 'collect'), event(2, 'done')] } })
  await task
  slow.resolve({ events: [event(3, 'error')] })
  await flush()
  t.mock.timers.tick(3000)
  assert.equal(calls.length, 3)
  assert.equal(new Set(calls.map(c => c.progressId)).size, 1)
  assert.deepEqual(events.map(e => e.stage), ['request', 'collect', 'done'])
})

test('取消立即返回，独立查询等待真实清理，不重发探测、不采纳断线前结果', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stop = new AbortController()
  const events = [], calls = [], signals = []
  const run = observeOperation(async (_, init) => {
    calls.push(JSON.parse(init.body))
    signals.push(init.signal)
    if (calls.length === 1) {
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))
    }
    if (calls.length === 2) return { state: 'running', events: [event(1, 'cleanup')] }
    return { state: 'cancelled', events: [event(1, 'cleanup'), event(2, 'cancelled')], cleanup: 'verified',
      measurements: [{ secret: 'old-result' }] }
  }, endpoint, { ...options, signal: stop.signal }, e => events.push(e))
  stop.abort()
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(calls.length, 1)
  assert.equal(events.at(-1).stage, 'interrupted')
  t.mock.timers.tick(250)
  await flush()
  assert.equal(events.at(-1).stage, 'cleanup')
  assert.notEqual(signals[0], signals[1])
  assert.ok(!signals[1].aborted)
  t.mock.timers.tick(450)
  await flush()
  assert.equal(events.at(-1).stage, 'receipt')
  assert.equal(events.at(-1).cleanup, 'verified')
  assert.doesNotMatch(JSON.stringify(events), /old-result/)
  t.mock.timers.tick(10_000)
  assert.equal(events.filter(e => e.stage === 'receipt').length, 1)
  assert.deepEqual(calls.map(c => c.action), ['probe_direct', 'progress', 'progress'])
  assert.deepEqual(calls[1], { action: 'progress', progressId: calls[0].progressId })
  assert.deepEqual(calls[1], calls[2])
})

test('清理回读超时后保持待确认，迟到的成功响应不会误改状态', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const late = Promise.withResolvers()
  const events = []
  const task = observeOperation(async (_, init) => {
    if (JSON.parse(init.body).action === 'progress') return late.promise
    throw new Error('断线')
  }, endpoint, options, e => events.push(e))
  await assert.rejects(task, /断线/)
  t.mock.timers.tick(9001)
  assert.equal(events.at(-1).cleanup, 'unconfirmed')
  late.resolve({ state: 'done', cleanup: 'verified', events: [event(2, 'done')] })
  await flush()
  assert.deepEqual(events.map(e => e.stage), ['request', 'interrupted', 'receipt'])
  assert.equal(events.at(-1).cleanup, 'unconfirmed')
})

test('明确收到失败操作的原结果时直接展示清理记录，无额外请求', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let count = 0
  const events = []
  const task = observeOperation(async () => {
    count++
    const progress = { state: 'error', cleanup: 'not-started', events: [event(1, 'cleanup'), event(2, 'error')] }
    throw Object.assign(new Error('未上传工具'), { progress })
  }, endpoint, options, e => events.push(e))
  await assert.rejects(task, /未上传工具/)
  t.mock.timers.tick(10000)
  assert.equal(count, 1)
  assert.deepEqual(events.map(e => e.stage), ['request', 'cleanup', 'error'])
})
