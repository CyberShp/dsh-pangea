import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { environmentRouteHandler } from '../src/index.js'
import { beginEnvironmentProgress, readEnvironmentProgress } from '../src/execution/environment-progress.js'
import { hostInventoryCommand } from '../src/execution/host-collect.js'
import { LiveVerificationService } from '../src/live-verification.js'

test('进度仅记录正整数源口序号，未指定时省略且无需跟随子任务总数', () => {
  const store = {}, id = randomUUID()
  const task = beginEnvironmentProgress(store, id)
  for (const value of [undefined, null, 0, -1, 1.5, 'eth0', '2', Number.MAX_SAFE_INTEGER + 1]) {
    task.send('match', '核对', 1, 2, undefined, value)
  }
  task.send('verify', '已复核', 2, 2, undefined, 3)
  task.finish('done', '完成')
  const { events } = readEnvironmentProgress(store, id)
  assert.deepEqual(events.filter(e => Object.hasOwn(e, 'sourceIndex')).map(e => e.sourceIndex), [3])
  assert.equal(events.at(-2).total, 2)
})

test('设备进度按环境库隔离，历史限长、过期回收，不覆盖在途请求', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = {}
  const first = randomBytes(16).toString('hex')
  const last = randomUUID()
  const tasks = [first, ...Array.from({ length: 63 }, randomUUID)].map(id => beginEnvironmentProgress(store, id))
  assert.throws(() => beginEnvironmentProgress(store, last), { statusCode: 409 })
  assert.equal(readEnvironmentProgress({}, first).state, 'missing')
  for (let i = 0; i < 250; i++) tasks[0].send('collect', '测试记录 ' + i)
  const { events } = readEnvironmentProgress(store, first)
  assert.equal(events.length, 160)
  assert.equal(events.at(-1).seq, 250)
  assert.ok(Number.isFinite(Date.parse(events[0].at)))
  tasks[1].finish('done', '完成')
  const task = beginEnvironmentProgress(store, last)
  assert.equal(readEnvironmentProgress(store, first).state, 'running')
  task.finish('done', '完成')
  task.send('error', '迟到的消息')
  assert.equal(readEnvironmentProgress(store, last).events.at(-1).stage, 'done')
  t.mock.timers.tick(90_001)
  assert.equal(readEnvironmentProgress(store, last).state, 'missing')
  assert.equal(readEnvironmentProgress(store, first).state, 'running')
})

test('主机采集执行中可只读查询，不透传 SSH 回显，不允许复用、跨源查询或更改请求', { timeout: 8000 }, async t => {
  const profile = { id: 'sample', ip: '192.0.2.2' }
  const host = { ip: profile.ip, port: 22, username: 'tester' }
  const store = { list: async () => [{ id: profile.id, name: 'sensitive', host }] }
  const start = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const executed = []
  const ssh = {
    resolve: async () => ({ host: host.ip, port: host.port, user: host.username }),
    async exec(_, command) {
      executed.push(command)
      start.resolve()
      await finish.promise
      return { success: true, stdout: 'NO_LINK\nNIC ens1 physical 1000 1\nDMI\tproduct_name\tprivate-server-name' }
    },
  }
  const live = new LiveVerificationService({ environments: store, ssh })
  const api = createServer((req, res) => environmentRouteHandler(req, res, store, ssh, live))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => new Promise(resolve => { finish.resolve(); api.close(resolve); api.closeAllConnections() }))
  const origin = 'http://127.0.0.1:' + api.address().port
  async function post(body, code = 200, source = origin) {
    const res = await fetch(origin + '/api/pangea-companion/environments', {
      method: 'POST', headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    assert.equal(res.status, code)
    return res.json()
  }
  const progressId = randomUUID()
  const read = { action: 'progress', progressId }
  const job = { action: 'collect_host', profile, progressId }
  assert.deepEqual(await post(read), { status: 'ok', state: 'missing', events: [] })
  for (const bad of [null, '', 42, {}, [progressId], 'wrong-key']) {
    await post({ ...read, progressId: bad }, 400)
    await post({ ...job, progressId: bad }, 400)
  }
  await post({ ...read, profile }, 400)
  await post({ ...job, command: 'untrusted' }, 400)
  assert.deepEqual(executed, [])
  const operation = post(job)
  await start.promise
  try {
    const liveRead = await post(read)
    assert.equal(liveRead.state, 'running')
    assert.deepEqual(liveRead.events.map(e => e.stage), ['prepare', 'collect'])
    assert.ok(!('events' in await post(read, 403, 'https://example.org')))
    await post(job, 409)
    assert.deepEqual(executed, [hostInventoryCommand])
  } finally { finish.resolve() }
  const result = await operation
  assert.equal(result.progress.state, 'done')
  assert.match(result.progress.events.at(-2).message, /1 个物理口，1 个 Link Up/)
  assert.deepEqual(await post(read), { status: 'ok', ...result.progress })
  assert.doesNotMatch(JSON.stringify(result.progress), /sensitive|192\.0\.2|tester|private-server-name|sample|ens1|ip -o/)
  assert.deepEqual(live.getLocks(), {})
})
