import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { EnvironmentStore } from '../src/execution/environment.js'
import { environmentRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { createSshMcpGateway } from '../src/ssh-mcp.js'
import { listSshTargets } from '../src/ssh-targets.js'

const binding = ({ id, updatedAt }) => ({ environmentId: id, environmentUpdatedAt: updatedAt })
const selection = (choices, role) => choices.find(item => item.targets.join(',') === role)
const paired = {
  id: 'legacy-pair', name: '旧组合',
  host: { ip: '192.0.2.1', username: 'host-login', password: 'host-secret' },
  array: { ip: '192.0.2.2', username: 'array-login', password: 'array-secret' },
}
const host = { id: 'host1', name: '主机一', kind: 'host', address: paired.host.ip, connectionIds: [paired.id] }
const array = { id: 'array1', name: '阵列一', kind: 'array', address: paired.array.ip,
  discovery: { profiles: [{ id: paired.id, ip: paired.array.ip, controller: 'B' }] } }

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ssh-devices-'))
  const store = new EnvironmentStore(path.join(dir, 'env.json'), { platform: 'linux' })
  const saved = await store.save(paired)
  const snapshot = { devices: structuredClone([host, array]), bindingRevisions: {} }
  const topology = { read: async () => structuredClone(snapshot) }
  const calls = []
  const service = new LiveVerificationService({ environments: store, topology })
  const ssh = {
    async exec(alias, command, timeout, options) {
      const { user, auth } = options.host
      calls.push([alias, command, user, auth.password, service.getEnvironmentLock(paired.id)?.activity])
      return { success: true, stdout: 'ok', stderr: '' }
    },
    async test(ep) {
      calls.push([ep.username, ep.password, service.getEnvironmentLock(paired.id)?.activity])
      return { connected: true }
    },
  }
  const gateway = createSshMcpGateway({}, store, ssh, service)
  t.after(async () => { await gateway.dispose(); await service.dispose(); await rm(dir, { recursive: true, force: true }) })
  const bind = (item, scope = 'analysis', isEnabled = async () => true) => gateway.bind({ ...binding(item), scope, isEnabled })
  const post = async ({ env }, target) => {
    const result = await fetch(env.PANGEA_SSH_URL + '/exec', {
      method: 'POST', headers: { authorization: 'Bearer ' + env.PANGEA_SSH_TOKEN },
      body: JSON.stringify({ target, command: 'echo ok' }),
    })
    return result.json()
  }
  async function route(body) {
    const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
      method: body ? 'POST' : 'GET', url: '/?ssh_targets=1', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(code) { this.code = code }, end(raw) { this.body = JSON.parse(raw) } }
    await environmentRouteHandler(req, res, store, ssh, service)
    return { code: res.code, ...res.body }
  }
  return { saved, snapshot, topology, store, calls, service, bind, post, route, list: () => listSshTargets(store, topology) }
}

test('MCP 仅列主机、阵列和原双端，登录控制器按回显标注，同 IP 不推断连接', async t => {
  const { route, snapshot } = await fixture(t)
  snapshot.devices.push({ id: 'sw', kind: 'switch', name: '交换机', connectionIds: ['sw-test'] },
    { id: 'other', kind: 'host', name: '同地址未绑定', address: paired.host.ip })
  const result = await route()
  assert.equal(result.code, 200)
  assert.doesNotMatch(JSON.stringify(result), /secret|login|192\.0\.2\.|同地址|交换机|key_path/)
  const choices = result.ssh_targets
  assert.deepEqual(choices.map(item => item.targets), [['host'], ['array'], ['host', 'array']])
  assert.equal(new Set(choices.map(item => item.id)).size, 3)
  for (const item of choices) {
    assert.match(item.id, /^[a-z0-9][a-z0-9._-]*$/i)
    assert.ok(Number.isFinite(Date.parse(item.updatedAt)))
  }
  assert.match(choices[0].name, /主机一/)
  assert.doesNotMatch(choices[0].name, /阵列一/)
  assert.match(choices[1].name, /阵列一.*B 控/)
})

test('分析与讨论的连接令牌相互独立，仅允许选定的角色，使用原连接别名、登录凭据及占用锁', async t => {
  const { bind, post, list, calls, service, saved } = await fixture(t)
  const [h, a, pair] = await list()
  let enabled = true
  assert.equal(await bind({ id: saved.id, updatedAt: saved.updated_at }), undefined)
  const first = await bind(h, 'analysis', async () => enabled)
  const other = await bind(a, 'assistant')
  assert.equal(first.env.PANGEA_SSH_TARGETS, 'host')
  assert.equal(other.env.PANGEA_SSH_TARGETS, 'array')
  assert.notEqual(first.env.PANGEA_SSH_TOKEN, other.env.PANGEA_SSH_TOKEN)
  assert.doesNotMatch(JSON.stringify([first, other]), /secret|login|192\.0\.2\./)
  assert.match((await post(first, 'array')).error, /有效/)
  assert.match((await post(other, 'host')).error, /有效/)
  assert.match((await post(first, 'switch')).error, /有效/)
  assert.deepEqual(calls, [])
  assert.equal((await post(first, 'host')).success, true)
  enabled = false
  const expired = await post(first, 'host')
  assert.match(expired.error, /重新选择目标/)
  assert.doesNotMatch(expired.error, /授权|启用/)
  assert.equal((await post(other, 'array')).success, true)
  assert.deepEqual(calls, [
    ['pangea-environment/legacy-pair/host', 'echo ok', 'host-login', 'host-secret', 'SSH MCP · 分析执行器'],
    ['pangea-environment/legacy-pair/array', 'echo ok', 'array-login', 'array-secret', 'SSH MCP · 讨论助手'],
  ])
  const dual = await bind(pair)
  assert.equal(dual.env.PANGEA_SSH_TARGETS, 'host,array')
  assert.match((await post(first, 'host')).error, /未授权/)
  assert.equal((await post(dual, 'host')).success, true)
  assert.equal((await post(dual, 'array')).success, true)
  assert.deepEqual(service.getLocks(), {})
})

test('旧授权只可复用未改绑的原记录，改绑、恢复、设备删除或连接更新均须重新选择', async t => {
  const { list, bind, post, calls, snapshot, store, saved } = await fixture(t)
  snapshot.devices = []
  const legacy = selection(await list(), 'host,array')
  assert.deepEqual(binding(legacy), { environmentId: saved.id, environmentUpdatedAt: saved.updated_at })
  const session = await bind(legacy)
  snapshot.devices = structuredClone([host, array])
  assert.match((await post(session, 'array')).error, /已变化/)
  const [h, a] = await list()
  const single = await bind(a)
  snapshot.devices[1].discovery.profiles[0].controller = 'A'
  assert.match((await post(single, 'array')).error, /已变化/)
  assert.ok(await bind(h, 'assistant'))
  snapshot.devices[1].discovery.profiles[0].controller = 'B'
  snapshot.bindingRevisions['array:' + paired.id] = 3
  assert.equal(await bind(a), undefined)
  assert.match((await post(single, 'array')).error, /已变化/)
  snapshot.devices = []
  assert.equal(await bind(legacy), undefined)
  const next = selection(await list(), 'array')
  const afterRemoval = await bind(next)
  await store.save({ ...paired, array: { ...paired.array, password: 'replaced-secret' } })
  assert.equal(await bind(next), undefined)
  assert.match((await post(afterRemoval, 'array')).error, /已变化/)
  assert.deepEqual(calls, [])
})

test('按目标试连复查身份，共用核验占用锁，拒绝冒用另一端、过期选择和额外登录字段', async t => {
  const { route, list, calls, service, snapshot } = await fixture(t)
  const [h] = await list()
  const input = { action: 'test_ssh_target', ...binding(h), kind: 'host' }
  assert.equal((await route({ ...input, kind: 'array' })).code, 409)
  assert.equal((await route({ ...input, kind: 'switch' })).code, 400)
  assert.equal((await route({ ...input, endpoint: paired.host })).code, 400)
  const lock = service.acquireLocks(paired, 'other')
  assert.equal((await route(input)).code, 409)
  service.releaseLocks(lock, 'other')
  assert.deepEqual(calls, [])
  assert.deepEqual((await route(input)).result, { connected: true })
  assert.deepEqual(calls, [['host-login', 'host-secret', 'SSH MCP · 测试连接']])
  snapshot.bindingRevisions['host:' + paired.id] = 5
  assert.equal((await route(input)).code, 409)
  assert.equal(calls.length, 1)
  assert.deepEqual(service.getLocks(), {})
})

test('真实设备库跨重启保留改绑修订号，改名不影响授权，解绑后按相同 ID 恢复也不能复用', async t => {
  const { store } = await fixture(t)
  const file = path.join(store.keyDir, 'manual.json')
  const topology = new ManualTopologyStore(file)
  const list = async () => selection(await listSshTargets(store, new ManualTopologyStore(file)), 'host')
  const device = { ...host, ports: [] }
  let snapshot = await topology.save({ revision: 0, devices: [device], networks: [] })
  const initial = await list()
  snapshot = await topology.save({ ...snapshot, devices: [{ ...device, name: '改名' }] })
  assert.equal((await list()).id, initial.id)
  snapshot = await topology.save({ ...snapshot, devices: [] })
  assert.notEqual((await list()).id, initial.id)
  await topology.save({ ...snapshot, devices: [device] })
  assert.notEqual((await list()).id, initial.id)
})

test('浮动管理地址不替代控制器的实际登录配置，多个设备声明同一连接时禁止隐式授权', async t => {
  const { store, list, snapshot, bind, post, service, calls } = await fixture(t)
  const id = 'second'
  const endpoint = { ...paired.array, ip: '192.0.2.3' }
  await store.save({ id, name: '另一控制器', array: endpoint })
  snapshot.devices[1].connectionIds = [id, paired.id]
  snapshot.devices[1].discovery.profiles.push({ id, ip: endpoint.ip, controller: 'A' })
  const entries = await list()
  assert.equal(entries.filter(item => item.targets.join(',') === 'array').length, 2)
  assert.ok(entries.some(item => item.name.includes('A 控') && item.name.includes('另一控制器')))
  const selected = await bind(entries.find(item => item.targets.length === 1 && item.name.includes('B 控')))
  const locked = service.acquireLocks({ id: 'active-network', array: endpoint }, 'verify')
  assert.match((await post(selected, 'array')).error, /正在核验/)
  assert.equal(service.getEnvironmentLock(paired.id), null)
  assert.deepEqual(calls, [])
  service.releaseLocks(locked, 'verify')
  assert.equal((await post(selected, 'array')).success, true)
  assert.equal(calls[0][2], 'array-login')
  assert.deepEqual(service.getLocks(), {})
  snapshot.devices.push({ ...host, id: 'host2' })
  assert.ok((await list()).every(item => !item.targets.includes('host')))
})
