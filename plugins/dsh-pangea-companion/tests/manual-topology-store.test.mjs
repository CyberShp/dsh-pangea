import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { doradoDevice, doradoModels } from '../src/dorado-catalog.js'
import { mergeDorado, placeDoradoGroup } from '../src/dorado-discovery.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { manualTopologyRouteHandler } from '../src/index.js'

async function setup(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'pangea-wiring-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = path.join(root, 'manual-topology.json')
  return { root, file, store: new ManualTopologyStore(file) }
}

const endpoint = (deviceId, portId) => ({ deviceId, portId })
const cable = (a, p, b, q) => ({ a: endpoint(a, p), b: endpoint(b, q) })

function sample() {
  const device = (kind, name, model, prefix) => ({
    id: kind, name, kind, model, address: '',
    ports: [
      { id: 'p0', name: prefix + '0', link: 'up' },
      { id: 'p1', name: prefix + '1', link: kind === 'array' ? 'down' : 'unknown' },
    ],
  })
  return {
    revision: 0,
    devices: [
      device('host', '主机', 'FusionServer Pro', 'eth'),
      device('switch', '交换机', '交换机', 'GE0/'),
      device('array', '阵列', 'OceanStor', 'A.IOM0.P'),
    ],
    networks: [
      { id: 'direct', name: '直连', deviceIds: ['host', 'array'], links: [cable('host', 'p0', 'array', 'p1')] },
      { id: 'switched', name: '经交换机', deviceIds: ['host', 'array', 'switch'], links: [
        cable('host', 'p0', 'switch', 'p0'), cable('switch', 'p1', 'array', 'p0'),
      ] },
    ],
  }
}

test('topologies survive a fresh store, stay separate from execution credentials, and never infer Link from cabling', async t => {
  const { root, file, store } = await setup(t)
  const legacy = path.join(root, 'environments.json')
  const before = '{"version":3,"environments":[{"id":"legacy"}]}'
  await writeFile(legacy, before)
  assert.deepEqual(await store.read(), { revision: 0, devices: [], networks: [] })
  const input = sample()
  input.devices[1].password = 'must-not-persist'
  input.devices[1].ports[0].passphrase = 'must-not-persist'
  input.networks[1].links[0].a.endpoint = { key_path: 'must-not-persist' }
  input.host_alias = 'must-not-persist'
  input.devices[0].name = ' 主机 '
  const expected = { ...sample(), revision: 1 }
  assert.deepEqual(await store.save(input), expected)
  assert.deepEqual(await new ManualTopologyStore(file).read(), expected)
  assert.doesNotMatch(await readFile(file, 'utf8'), /must-not-persist/)
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0)
  expected.devices[2].ports[1].link = 'unknown'
  assert.deepEqual((await store.save(expected)).networks, expected.networks)
  assert.equal(await readFile(legacy, 'utf8'), before)
  assert.deepEqual((await readdir(root)).sort(), ['environments.json', 'manual-topology.json'])
})

test('rejects invalid inventory, unsafe addresses, broken references, occupied jacks, self-links and disconnected components without changing disk', async t => {
  const { store, file } = await setup(t)
  const prior = await store.save(sample())
  const before = await readFile(file, 'utf8')
  const cases = [
    [s => { delete s.revision }, /版本/],
    [s => { s.devices[0].id = '../other' }, /标识/],
    [s => { s.devices[1].id = 'host' }, /标识重复/],
    [s => { s.devices[1].name = ' 主机 ' }, /名称重复/],
    [s => { s.devices[1].address = 'user:password@example.org' }, /管理地址/],
    [s => { s.devices[1].address = 'https://example.org' }, /管理地址/],
    [s => { s.devices[1].kind = 'unknown' }, /设备类型/],
    [s => { s.devices[1].ports = [] }, /至少需要一个端口/],
    [s => { s.devices[0].ports[1].name = ' Eth0 ' }, /端口名称重复/],
    [s => { s.devices[0].ports[0].link = true }, /Link/],
    [s => { s.devices[0].ports[0].name = ' ' }, /不能为空/],
    [s => { s.networks[1].name = '直连' }, /组网名称重复/],
    [s => { s.networks[0].deviceIds = ['host'] }, /两台设备/],
    [s => { s.networks[0].deviceIds = ['host', 'host'] }, /设备重复/],
    [s => { s.devices.pop() }, /设备不存在/],
    [s => { s.devices[2].ports.pop() }, /端口不存在/],
    [s => { s.networks[0].links = [] }, /先连接/],
    [s => { s.networks[0].links[0].a = endpoint('switch', 'p0') }, /不在该组网/],
    [s => { s.networks[0].links[0].a = endpoint('array', 'p0') }, /同一台设备/],
    [s => { s.networks[0].links.push(cable('array', 'p1', 'host', 'p1')) }, /一条线/],
    [s => {
      s.devices.push({ ...s.devices[0], id: 'peer', name: '另一台主机' })
      s.networks[0].deviceIds.push('switch', 'peer')
      s.networks[0].links.push(cable('switch', 'p0', 'peer', 'p1'))
    }, /连成一套/],
  ]
  for (const [mutate, reason] of cases) {
    const input = structuredClone(prior)
    mutate(input)
    await assert.rejects(store.save(input), { statusCode: 400, message: reason })
  }
  assert.equal(await readFile(file, 'utf8'), before)
})

test('a concurrent save or a stale editor cannot silently replace another snapshot', async t => {
  const { file, store } = await setup(t)
  const other = new ManualTopologyStore(file)
  const old = sample()
  const variant = sample()
  variant.devices[0].name = '另一种名称'
  const results = await Promise.allSettled([store.save(old), other.save(variant)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(results.find(r => r.status === 'rejected').reason.statusCode, 409)
  const saved = results.find(r => r.status === 'fulfilled').value
  await assert.rejects(other.save(old), { statusCode: 409 })
  assert.deepEqual(await store.read(), saved)
  const empty = await other.save({ revision: 1, devices: [], networks: [] })
  assert.deepEqual(empty, { revision: 2, devices: [], networks: [] })
})

test('multiple boards, empty slots and unassigned ports survive a fresh store without changing endpoint IDs or Link', async t => {
  const { file, store } = await setup(t)
  const input = sample()
  const array = input.devices[2]
  array.ports[1].name = 'B.IOM1.P0'
  array.ports.push({ id: 'p2', name: 'MGMT', link: 'unknown' })
  array.slots = [
    { name: 'A.IOM0', type: '25GbE', portIds: ['p0'] },
    { name: 'A.IOM1', type: '', portIds: [] },
    { name: 'B.IOM1', type: '32G FC', portIds: ['p1'] },
  ]
  const expected = { ...structuredClone(input), revision: 1 }
  array.slots[0].password = 'must-not-persist'
  array.slots[0].name = '  A.IOM0 '
  array.slots[2].type = ' 32G FC '
  assert.deepEqual(await store.save(input), expected)
  assert.deepEqual(await new ManualTopologyStore(file).read(), expected)
  assert.doesNotMatch(await readFile(file, 'utf8'), /must-not-persist/)
  const reordered = structuredClone(expected)
  reordered.devices[2].ports.reverse()
  reordered.devices[2].slots.reverse()
  reordered.devices[2].slots[0].type = '25GbE'
  reordered.devices[2].ports[1].link = 'up'
  reordered.devices[2].ports[0].name = 'MGMT0'
  const saved = await store.save(reordered)
  assert.deepEqual(saved.networks, expected.networks)
  assert.deepEqual(saved.devices[2], reordered.devices[2])
})

test('rejects malformed slots, ambiguous assignments and ports that belong to another device', async t => {
  const { store, file } = await setup(t)
  const initial = sample()
  initial.devices[0].ports[1].id = 'host-only'
  const prior = await store.save(initial)
  const before = await readFile(file, 'utf8')
  const slot = { name: 'A.IOM0', type: '25GbE', portIds: ['p0'] }
  for (const [slots, reason] of [
    [null, /槽位列表/], [[null], /槽位名称/],
    [[{ ...slot, name: ' ' }], /槽位名称/],
    [[{ ...slot, name: 'a'.repeat(49) }], /槽位名称/],
    [[slot, { name: ' a.iom0 ', type: '', portIds: [] }], /槽位名称重复/],
    [[{ ...slot, type: 'b'.repeat(65) }], /卡件型号/],
    [[{ ...slot, type: 10 }], /卡件型号/],
    [[{ ...slot, portIds: [] }], /空槽/],
    [[{ ...slot, portIds: 'p0' }], /端口列表/],
    [[{ ...slot, portIds: ['host-only'] }], /不存在的端口/],
    [[{ ...slot, portIds: ['p0', 'p0'] }], /一个槽位/],
    [[slot, { ...slot, name: 'B.IOM0' }], /一个槽位/],
  ]) {
    const edited = structuredClone(prior)
    edited.devices[2].slots = slots
    await assert.rejects(store.save(edited), { statusCode: 400, message: reason })
  }
  assert.equal(await readFile(file, 'utf8'), before)
})

test('protects port identity across legacy slot inference, slot changes, link removal and edits to other plans', async t => {
  const { store, file } = await setup(t)
  const legacy = await store.save(sample())
  assert.ok(!Object.hasOwn(legacy.devices[2], 'slots'))
  const upgraded = structuredClone(legacy)
  upgraded.devices[2].slots = [{ name: 'A.IOM0', type: '25GbE', portIds: ['p0', 'p1'] }]
  const saved = await store.save(upgraded)
  assert.deepEqual(saved.networks, legacy.networks)
  const before = await readFile(file, 'utf8')
  const moveOne = d => {
    d.slots[0].portIds = ['p0']
    d.slots.push({ name: 'B.IOM0', type: '', portIds: ['p1'] })
  }
  for (const mutate of [
    d => { d.ports[1].name = 'A.IOM0.P2' },
    d => { d.slots[0].name = 'A.IOM2' },
    moveOne,
  ]) {
    const edit = structuredClone(saved)
    mutate(edit.devices[2])
    await assert.rejects(store.save(edit), { statusCode: 400, message: /已接线/ })
  }
  assert.equal(await readFile(file, 'utf8'), before)
  const stillConnected = structuredClone(saved)
  stillConnected.networks.shift()
  stillConnected.devices[0].ports[0].name = 'eth3'
  await assert.rejects(store.save(stillConnected), { statusCode: 400, message: /已接线/ })
  const free = structuredClone(saved)
  free.networks.shift()
  moveOne(free.devices[2])
  free.devices[2].ports[1].name = 'B.IOM0.P0'
  const next = await store.save(free)
  assert.deepEqual(next.networks, [saved.networks[1]])
  assert.deepEqual(next.devices, free.devices)
})

test('manual wiring HTTP endpoint checks origin, reports conflicts, and preserves malformed or newer files', async t => {
  const { file, store } = await setup(t)
  const server = createServer((req, res) => manualTopologyRouteHandler(req, res, store))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/api/pangea-companion/manual-topology'
  const request = (method, body, source = origin) => fetch(url, {
    method, headers: { origin: source, 'content-type': 'application/json' }, body,
  })
  assert.equal((await request('GET', undefined, 'http://example.org')).status, 403)
  assert.equal((await request('POST', JSON.stringify(sample()), 'http://example.org')).status, 403)
  assert.equal((await request('DELETE')).status, 405)
  assert.equal((await request('POST', '{"error":"sensitive')).status, 400)
  assert.equal((await request('POST', JSON.stringify({ name: 'x'.repeat(1024 * 1024) }))).status, 400)
  assert.equal((await request('POST', '{}')).status, 400)
  const body = JSON.stringify(sample())
  const saved = await request('POST', body)
  assert.equal(saved.status, 200)
  assert.equal(saved.headers.get('cache-control'), 'no-store')
  const expected = { ...sample(), revision: 1, status: 'ok' }
  assert.deepEqual(await saved.json(), expected)
  const stale = await request('POST', body)
  assert.equal(stale.status, 409)
  assert.match((await stale.json()).error, /刷新/)
  assert.deepEqual(await (await request('GET')).json(), expected)
  for (const broken of ['{private', '{"version":2}', '{"version":1,"revision":1,"devices":[{}],"networks":[]}']) {
    await writeFile(file, broken)
    const read = await request('GET')
    assert.equal(read.status, 500)
    assert.doesNotMatch((await read.json()).error, /private|manual-topology.json/)
    assert.equal((await request('POST', body)).status, 500)
    assert.equal(await readFile(file, 'utf8'), broken)
  }
})

test('manual wiring route accepts Chinese device names split across request chunks', async t => {
  const { store } = await setup(t)
  const bytes = Buffer.from(JSON.stringify(sample()))
  const split = bytes.indexOf(Buffer.from('主机')) + 1
  const req = Readable.from([bytes.subarray(0, split), bytes.subarray(split)])
  req.headers = { 'sec-fetch-site': 'same-origin' }
  req.method = 'POST'
  const res = { writeHead(code) { assert.equal(code, 200) }, end(body) { this.data = JSON.parse(body) } }
  await manualTopologyRouteHandler(req, res, store)
  assert.equal(res.data.devices[0].name, '主机')
})

test('允许保存全空的已知机框，不凭空添加端口；残缺面板和任意空设备仍不可保存', async t => {
  const { store, file } = await setup(t)
  const devices = doradoModels.map(({ id, label }) =>
    ({ id, name: label, kind: 'array', address: '', ...doradoDevice(id) }))
  await store.save({ revision: 0, devices, networks: [] })
  const read = await new ManualTopologyStore(file).read()
  assert.deepEqual(read.devices, devices)
  const bare = read.devices.find(d => d.ports.length === 0)
  assert.ok(bare)
  bare.slots.pop()
  await assert.rejects(store.save(read), /至少需要一个端口/)
})

const scanTime = '2026-12-26T03:04:05.000Z'
const scanProfiles = [{ id: 'controller-b', ip: '192.0.2.2' }]
const scanCard = (boardId, model) => ({ boardId, model, runningState: 'RUNNING', healthState: 'NORMAL' })
const scanPort = (controller, boardId, index, linkStatus) => ({
  controller, boardId, index, slotPort: controller + boardId + '-' + index,
  portId: '0x' + controller + boardId + index, linkStatus,
})

function collected(model = '5000-v6-nvme') {
  const device = { id: 'array', name: '实验阵列', kind: 'array', ...doradoDevice(model) }
  const reports = [{
    controller: 'B', boards: [scanCard(0, '25G RoCE'), scanCard(1, 'X'.repeat(128))],
    ports: [scanPort('A', 0, 0, 'LINK_DOWN'), scanPort('B', 0, 0, 'LINK_UP'), scanPort('C', 0, 1, 'PENDING')],
  }]
  return mergeDorado(device, { collectedAt: scanTime, reports }, scanProfiles).device
}

test('Dorado 采集结果只持久化受支持的字段，已采到卡件但无端口也可保存', async t => {
  const { file, store } = await setup(t)
  const device = collected()
  const snapshot = { revision: 0, devices: [device], networks: [] }
  const expected = structuredClone(snapshot)
  expected.revision++
  expected.bindingRevisions = { 'array:controller-b': 1 }
  const slot = device.slots.find(s => s.name === 'B.IOM0')
  const port = device.ports.find(p => p.name === 'B.IOM0.P0')
  const pending = device.discovery.unplaced[0]
  for (const value of [device.discovery, device.discovery.profiles[0], slot.observed, port.observed, pending, pending.ports[0]]) {
    Object.assign(value, { password: 'private', key_path: 'private', raw: 'private' })
  }
  port.link = 'down'
  device.ports.find(p => p.name === 'A.IOM0.P0').link = 'up'
  assert.deepEqual(await store.save(snapshot), expected)
  assert.deepEqual(await new ManualTopologyStore(file).read(), expected)
  assert.doesNotMatch(await readFile(file, 'utf8'), /private|password|key_path|raw/)
  const blank = { id: 'other', name: '无口阵列', kind: 'array', ...doradoDevice('5000-v6-sas') }
  const reports = [{ controller: 'B', boards: [scanCard(0, 'UNKNOWN')], ports: null }]
  const next = mergeDorado(blank, { collectedAt: scanTime, reports }, scanProfiles).device
  assert.equal(next.ports.length, 0)
  assert.deepEqual((await store.save({ ...expected, devices: [next] })).devices, [next])
})

test('Dorado 重采缺失端口时保留接线与历史 Link 原文，实际灯态为未知', async t => {
  const { file, store } = await setup(t)
  const device = collected()
  const port = device.ports.find(p => p.name === 'B.IOM0.P0')
  const host = sample().devices[0]
  const networks = [{ id: 'direct', name: '直连', deviceIds: ['host', 'array'], links: [cable('host', 'p0', 'array', port.id)] }]
  const prior = await store.save({ revision: 0, devices: [host, device], networks })
  const reports = [{ controller: 'A', boards: [scanCard(0, '25G TOE')], ports: null }]
  const updated = mergeDorado(device, { collectedAt: '2026-12-26T03:10:00.000Z', reports },
    [{ id: 'controller-a', ip: '192.0.2.1' }]).device
  updated.ports.find(p => p.id === port.id).link = 'up'
  await store.save({ ...prior, devices: [host, updated] })
  const read = await new ManualTopologyStore(file).read()
  const stored = read.devices[1].ports.find(p => p.id === port.id)
  assert.equal(stored.link, 'unknown')
  assert.equal(stored.observed.linkStatus, 'LINK_UP')
  assert.equal(stored.observed.collectedAt, scanTime)
  assert.deepEqual(read.networks, networks)
})

test('Dorado H/L 手工绑定保留已映射及待映射记录，拒绝错控、错槽、错序号及多重绑定', async t => {
  const { file, store } = await setup(t)
  const device = collected('8000-v6')
  Object.assign(device.discovery.unplaced.find(g => g.source === 'B0').ports[0], { nic: 'eth0', nicMapping: 'explicit' })
  const snapshot = { revision: 0, devices: [device], networks: [] }
  const expected = structuredClone(snapshot)
  device.discovery.unplaced.find(g => g.card).card.private_key = 'private'
  const first = await store.save(snapshot)
  assert.deepEqual(first.devices, expected.devices)
  const mapped = placeDoradoGroup(first.devices[0], 'B0', 'IOM.H7')
  assert.deepEqual((await store.save({ ...first, devices: [mapped] })).devices, [mapped])
  const prior = await new ManualTopologyStore(file).read()
  assert.deepEqual(prior.devices, [mapped])
  const before = await readFile(file, 'utf8')
  const active = d => d.slots.find(s => s.name === 'IOM.H7')
  for (const mutate of [
    d => { d.model = '其他阵列' },
    d => { d.discovery.controllers = ['A'] },
    d => { d.discovery.profiles[0].ip = 'ssh://secret' },
    d => { d.discovery.unplaced[0].source = 'D3' },
    d => { d.discovery.unplaced.push({ source: 'B0', card: scanCard(0, 'M'), ports: [] }) },
    d => { active(d).observed.boardId = 1 },
    d => { d.ports[0].observed.slotPort = 'C0-0' },
    d => { d.ports[0].observed.slotPort = 'B0-1' },
    d => { d.ports[0].observed.collectedAt = 'bad-date' },
    d => { d.ports[0].observed.nicMapping = 'private' },
    d => { d.ports[0].observed.nicMapping = 'conflict' },
    d => { active(d).portIds = [] },
  ]) {
    const bad = structuredClone(prior)
    mutate(bad.devices[0])
    await assert.rejects(store.save(bad), { statusCode: 400 })
  }
  assert.equal(await readFile(file, 'utf8'), before)
})

test('组网的服务拓扑和激励手册只保存到指定组网，换成员清除原组合设置', async t => {
  const { store } = await setup(t)
  const initial = sample()
  const { planDeviceRemoval } = await import('../src/manual-wiring.js')
  const { environmentToVerifyTopology } = await import('../src/pangea-verify-bridge.js')
  initial.networks[1].service_topology = '站点1\n站点2'
  initial.networks[1].stimulus_playbook = '读业务'
  await store.save(initial)
  const { networks, devices } = await store.read()
  assert.equal(networks[1].service_topology, '站点1\n站点2')
  assert.equal(networks[1].stimulus_playbook, '读业务')
  assert.equal(networks[0].stimulus_playbook, undefined)
  const next = planDeviceRemoval('host', devices, networks).nextNetworks
  assert.equal(next.length, 1)
  assert.equal(next[0].service_topology, undefined)
  assert.equal(next[0].stimulus_playbook, undefined)
  const topology = environmentToVerifyTopology({ id: 'device:primary', device_selection: { revision: 1 },
    host: { ip: '192.0.2.1', username: 'tester' } })
  assert.equal(topology.id, 'device-primary')
})
