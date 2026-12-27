import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { EnvironmentStore } from '../src/execution/environment.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { deviceTopologyResponse } from '../src/execution/device-migration.js'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'

const endpoint = (ip, username = 'operator') => ({ ip, username, password: 'not-exposed', port: 22 })
const pair = { id: 'original', name: '原始组合', host: endpoint('192.0.2.1'), array: endpoint('192.0.2.2') }
const action = ({ revision, migration }, rows = migration.entries) => ({
  action: 'migrate_device_connections', revision, token: migration.token, selections: rows.map(({ id, kind, deviceId }) => ({ id, kind, deviceId })),
})

async function setup(t, profiles = [pair]) {
  const root = await mkdtemp(path.join(tmpdir(), 'device-migration-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new ManualTopologyStore(path.join(root, 'manual-topology.json'))
  const environments = new EnvironmentStore(path.join(root, 'environments.json'), { platform: 'linux' })
  const original = JSON.stringify({ version: 2, environments: profiles })
  await writeFile(environments.file, original)
  const live = { environments }
  return { store, live, original, request: input => deviceTopologyResponse(store, input, live) }
}

test('旧组合先预览后确认，保留原文件与接线，断线重试不重复建档，删除后只允许手动恢复', async t => {
  const { request, original, live, store } = await setup(t)
  const preview = await request()
  assert.deepEqual(preview.devices, [])
  assert.deepEqual(preview.migration.entries.map(p => [p.id, p.kind, p.status]), [
    ['original', 'host', 'create'], ['original', 'array', 'create'],
  ])
  assert.doesNotMatch(JSON.stringify(preview), /not-exposed|password|key_path/)
  await assert.rejects(readFile(store.file), { code: 'ENOENT' })
  const input = action(preview)
  const first = await request({ ...input, devices: [{ name: 'forged' }], bindingRevisions: {}, connectionDrafts: [pair] })
  assert.deepEqual(first.devices.map(d => [d.kind, d.connectionIds, d.ports]), [
    ['host', ['original'], []], ['array', ['original'], []],
  ])
  assert.deepEqual(first.networks, [])
  assert.deepEqual(first.bindingRevisions, { 'host:original': 1, 'array:original': 1 })
  assert.deepEqual(await request(input), first)
  assert.equal(await readFile(live.environments.file, 'utf8'), original)
  assert.doesNotMatch(await readFile(store.file, 'utf8'), /forged|not-exposed|password|username|operator|migration/)
  const removed = await request({ ...first, devices: [first.devices[1]], bindingRevisions: { 'array:forged': 44 } })
  assert.deepEqual(removed.bindingRevisions, { 'host:original': 2, 'array:original': 1 })
  assert.deepEqual(removed.migration.entries.map(p => p.status), ['review', 'bound'])
  await assert.rejects(request(input), { statusCode: 409 })
  const restored = await request(action(removed, [removed.migration.entries[0]]))
  assert.equal(restored.devices[1].id, first.devices[0].id)
  assert.deepEqual(restored.bindingRevisions, { 'host:original': 3, 'array:original': 1 })
})

test('同地址不同账号需确认，不允许错误设备、过期连接、占用或中断造成部分保存', async t => {
  const other = { id: 'other', name: '同地址', host: endpoint(pair.host.ip, 'secondary') }
  const { request, live, store } = await setup(t, [pair, other])
  const manual = { id: 'manual', name: '已有主机', kind: 'host', address: pair.host.ip, ports: [{ id: 'p', name: 'eth0', link: 'unknown' }] }
  await store.save({ revision: 0, devices: [manual], networks: [] })
  const preview = await request()
  assert.deepEqual(preview.migration.entries.map(p => p.status), ['review', 'create', 'review'])
  const row = preview.migration.entries[0]
  assert.deepEqual(row.candidates, [{ id: manual.id, name: manual.name }])
  await assert.rejects(request(action(preview, [{ ...row, deviceId: 'wrong' }])), { statusCode: 409 })
  const approved = action(preview, [{ ...row, deviceId: manual.id }])
  live.getLocks = () => ({ [pair.host.ip]: { environment_id: 'in-use' } })
  assert.equal((await request()).migration.entries[0].status, 'blocked')
  await assert.rejects(request(approved), { statusCode: 409 })
  live.getLocks = () => ({})
  await writeFile(live.environments.file, JSON.stringify({ version: 2, environments: [{ ...pair, name: '改名' }, other] }))
  await assert.rejects(request(approved), { statusCode: 409 })
  assert.equal((await store.read()).revision, 1)
  const current = await request()
  const next = await request(action(current, [{ ...row, deviceId: manual.id }]))
  assert.equal(next.devices.length, 1)
  assert.equal(next.devices[0].ports[0].id, manual.ports[0].id)
  assert.deepEqual(next.devices[0].connectionIds, ['original'])
})

test('旧多控阵列复用全部控制器身份，不改变端口和接线，只有变更登录控才更新对应修订', async t => {
  const rows = [{ id: 'a', name: '一', array: endpoint('192.0.2.10') }, { id: 'b', name: '二', array: endpoint('192.0.2.11') }]
  const { request, store } = await setup(t, rows)
  const collectedAt = '2026-12-26T01:00:00Z'
  const reports = ['A', 'B'].map((controller, i) => ({ controller, profileId: rows[i].id,
    ports: [{ slotPort: controller + '0-0', controller, boardId: 0, portId: '01', linkStatus: 'LINK_UP' }] }))
  const array = mergeDorado({ id: 'd', name: '设备', kind: 'array', ...doradoDevice('5000-v6-nvme') },
    { collectedAt, reports }, rows.map(p => ({ id: p.id, ip: p.array.ip }))).device
  const host = { id: 'h', name: '主机', kind: 'host', ports: [{ id: 'p', name: 'eth0', link: 'down' }] }
  const networks = [{ id: 'n', name: '原线', deviceIds: ['d', 'h'], links: [{
    a: { deviceId: 'h', portId: 'p' }, b: { deviceId: 'd', portId: array.ports[0].id },
  }] }]
  await store.save({ revision: 0, devices: [array, host], networks })
  const preview = await request()
  assert.deepEqual(preview.migration.entries.map(p => p.status), ['reuse', 'reuse'])
  const next = await request(action(preview))
  assert.deepEqual(next.devices[0].connectionIds, ['a', 'b'])
  assert.deepEqual(next.devices[0].ports, array.ports)
  assert.deepEqual(next.networks, networks)
  assert.deepEqual(next.bindingRevisions, preview.bindingRevisions)
  delete next.devices[0].discovery.profiles[0].controller
  const updated = await store.save(next)
  assert.deepEqual(updated.bindingRevisions, { 'array:a': 3, 'array:b': 1 })
  assert.deepEqual((await new ManualTopologyStore(store.file).read()).bindingRevisions, updated.bindingRevisions)
})

test('设备页展示旧连接和任务组合，显式确认才保存，只发送经过预览的归属标识', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw e
    return t.skip('React DOM test dependencies not installed')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { createManualTopology } = await import('../src/manual-topology-view.js')
  const { request, store } = await setup(t)
  const writes = []
  const initial = await request()
  let write
  const Topology = createManualTopology(React, async (url, options) => {
    assert.ok(url.endsWith('/manual-topology'))
    if (!options.body) return initial
    const payload = JSON.parse(options.body)
    writes.push(payload)
    write = request(payload)
    return write
  })
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.close() })
  const render = deviceLocate => React.act(async () => root.render(React.createElement(Topology,
    { pane: 'devices', visible: true, deviceLocate })))
  await render({ id: pair.id, request: 1 })
  const panel = document.querySelector('[aria-label=待确认连接]')
  assert.match(panel.textContent, /任务引用的连接.*原始组合.*保留原组合/)
  assert.equal(writes.length, 0)
  await React.act(async () => { panel.querySelector('.md-use').click(); await write })
  assert.equal(document.querySelectorAll('.md-item').length, 2)
  assert.equal(writes.length, 1)
  assert.deepEqual(Object.keys(writes[0]).sort(), ['action', 'revision', 'selections', 'token'])
  assert.deepEqual(Object.keys(writes[0].selections[0]).sort(), ['deviceId', 'id', 'kind'])
  const { devices } = await store.read()
  const device_selection = Object.fromEntries(devices.map(d => [d.kind, { device_id: d.id, name: d.name }]))
  await render({ id: 'combination:old', request: 2, device_selection })
  const combo = document.querySelector('[aria-label=任务引用的设备]')
  assert.match(combo.textContent, /主机.*阵列/)
  assert.equal(writes.length, 1)
})
