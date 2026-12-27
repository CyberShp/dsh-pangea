import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import ssh2 from 'ssh2'
import { EnvironmentStore } from '../src/execution/environment.js'
import { SwitchProfileStore } from '../src/execution/switch-profiles.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { environmentRouteHandler, manualTopologyRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { mergeHost } from '../src/host-discovery.js'

const secret = 'mock-device-pass'
function makeDraft(kind, ip = '127.0.0.1', port = 22) {
  return { name: '测试连接', id: (kind === 'switch' ? 'sw-' : 'env-') + randomUUID(), kind,
    create: true, endpoint: { ip, username: 'tester', password: secret, auth_kind: 'password', port } }
}

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-binding-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const topology = new ManualTopologyStore(path.join(root, 'topology.json'))
  const environments = new EnvironmentStore(path.join(root, 'environments.json'), { platform: 'linux' })
  const profiles = new SwitchProfileStore(environments)
  const ssh = new PangeaSshRuntime(environments)
  const live = new LiveVerificationService({ environments, topology, ssh })
  async function call(body) {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), {
      method: 'POST', url: '/', headers: { 'sec-fetch-site': 'same-origin' },
    })
    const res = { writeHead(code) { this.code = code }, end(raw) {
      assert.doesNotMatch(raw, /mock-device-pass|password_encrypted|passphrase_encrypted/)
      this.body = JSON.parse(raw)
    } }
    if (body.action && body.action !== 'migrate_device_connections') await environmentRouteHandler(req, res, environments, ssh, live, profiles)
    else await manualTopologyRouteHandler(req, res, topology, live, profiles)
    return { code: res.code, ...res.body }
  }
  return { call, environments, profiles, topology, live }
}

const device = d => ({ id: 'dev', name: '测试设备', kind: d.kind, ports: [],
  address: d.endpoint.ip, connectionIds: [d.id] })
const create = draft => ({ revision: 0, devices: [device(draft)], networks: [], connectionDrafts: [draft] })

test('新增主机时在本机 SSH 测试、采集后退出不落连接，确认保存只持久化引用和加密凭据', async t => {
  const { call, environments, topology, live } = await fixture(t)
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const server = new ssh2.Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => ctx.method === 'password' && ctx.password === secret ? ctx.accept() : ctx.reject())
    client.on('ready', () => client.on('session', accept => accept().on('exec', exec => {
      const stream = exec()
      stream.write('2: ens3: <BROADCAST,UP,LOWER_UP> mtu 1500 state UP\nNIC ens3 physical 25000 1\n')
      stream.exit(0)
      stream.end()
    })))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const draft = makeDraft('host', '127.0.0.1', server.address().port)
  const { id, kind } = draft
  const checked = await call({ action: 'test_device_connection', id, kind, connectionDrafts: [draft] })
  assert.equal(checked.result?.connected, true, JSON.stringify(checked))
  const profile = { id, ip: draft.endpoint.ip }
  const result = await call({ action: 'collect_host', profile, connectionDrafts: [draft] })
  assert.equal(result.code, 200, JSON.stringify(result))
  assert.deepEqual(await environments.list(), [])
  assert.deepEqual(live.getLocks(), {})
  const data = create(draft)
  data.devices[0] = mergeHost(data.devices[0], result, profile).device
  const saved = await call(data)
  assert.equal(saved.code, 200, JSON.stringify(saved))
  assert.equal(saved.devices[0].ports[0].name, 'ens3')
  assert.deepEqual(saved.devices[0].connectionIds, [id])
  assert.doesNotMatch(await readFile(topology.file, 'utf8'), /password|username|mock-device-pass|connectionDrafts/)
  assert.doesNotMatch(await readFile(environments.file, 'utf8'), /mock-device-pass/)
  assert.equal((await environments.getResolved(id)).host.password, secret)
  assert.equal((await call({ action: 'test_device_connection', id, kind })).result?.connected, true)
})

test('交换机与四控阵列允许先绑定，禁止跨设备类型、过期修订号和未绑定草稿写入', async t => {
  const { call, profiles, topology, environments } = await fixture(t)
  const sw = makeDraft('switch')
  const saved = await call(create(sw))
  assert.equal(saved.code, 200, JSON.stringify(saved))
  assert.equal((await profiles.list())[0].id, sw.id)
  assert.deepEqual(await environments.list(), [])
  const drafts = [1, 2, 3, 4].map(i => makeDraft('array', '192.0.2.' + i))
  const next = create(drafts[0])
  next.connectionDrafts = drafts
  next.devices[0].connectionIds = drafts.map(p => p.id)
  assert.equal((await call(next)).code, 409)
  next.revision = 1
  const bad = structuredClone(next)
  bad.devices[0].address = '192.0.2.100'
  assert.equal((await call(bad)).code, 409)
  assert.equal((await call({ ...next, devices: [] })).code, 400)
  assert.equal((await call({ ...next, connectionDrafts: [...drafts, sw] })).code, 400)
  assert.equal((await call({ action: 'collect_host', profile: { id: sw.id, ip: sw.endpoint.ip }, connectionDrafts: [sw] })).code, 400)
  assert.equal((await call({ action: 'probe_direct', connectionDrafts: drafts })).code, 400)
  assert.deepEqual(await environments.list(), [])
  assert.equal((await call(next)).code, 200)
  assert.equal((await environments.list()).length, 4)
  const device = (await topology.read()).devices[0]
  assert.deepEqual(device.connectionIds, next.devices[0].connectionIds)
  assert.deepEqual(device.ports, [])
})

test('被占用的连接禁止改绑，保存设备与修改密码同时失败时旧密码可用', async t => {
  const { call, environments, topology, live } = await fixture(t)
  const host = makeDraft('host')
  const saved = await call(create(host))
  assert.equal(saved.code, 200)
  const owner = Symbol('verification')
  const lock = live.acquireLocks(await environments.get(host.id), owner)
  const input = await topology.read()
  assert.equal((await call({ ...input, devices: [] })).code, 409)
  live.releaseLocks(lock, owner)
  const draft = { ...host, create: false, updated_at: (await environments.get(host.id)).updated_at,
    endpoint: { ...host.endpoint, password: 'new-test-pass' } }
  topology.save = async () => { throw Object.assign(new Error('模拟版本冲突'), { statusCode: 409 }) }
  assert.equal((await call({ ...input, connectionDrafts: [draft] })).code, 409)
  assert.equal((await environments.getResolved(host.id)).host.password, secret)
})

test('设备管理页面通过实际接口新建未采集主机，重开留空保密，取消修改不写入', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS) throw e
    return t.skip('React DOM test dependencies not installed')
  }
  const { createManualTopology } = await import('../src/manual-topology-view.js')
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { act } = React
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const { call, environments, topology } = await fixture(t)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  let operation
  const Page = createManualTopology(React, (url, options) => {
    operation = (async () => {
      if (!options?.body) {
        if (url.endsWith('manual-topology')) return topology.read()
        if (url.includes('host_lights')) return { lights: [] }
        return { environments: await environments.list() }
      }
      const result = await call(JSON.parse(options.body))
      if (result.code !== 200) throw new Error(result.error)
      return result
    })()
    return operation
  })
  const view = () => document.querySelector('.mt-library')
  const button = action => view().querySelector('[data-testid="mt-device-' + action + '"]')
  const click = el => act(async () => { assert.equal(el?.disabled, false, el?.textContent); el.click(); await operation })
  const input = label => view().querySelector('[aria-label="' + label + '"]')
  const set = (label, value) => act(async () => {
    const el = input(label)
    assert.equal(el?.disabled, false, label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  await act(async () => root.render(React.createElement(Page, { pane: 'devices', visible: true })))
  await act(async () => { await operation })
  await click(button('add'))
  await set('设备名称', '主机一')
  await click([...view().querySelectorAll('button')].find(el => el.textContent === 'SSH 自动采集'))
  await set('管理地址', '192.0.2.7')
  await set('用户名', 'operator')
  await set('SSH 密码', secret)
  assert.deepEqual(await environments.list(), [])
  await click(button('save'))
  const [saved] = (await topology.read()).devices
  assert.ok(saved, view().textContent.slice(-180))
  assert.equal(saved.address, '192.0.2.7')
  assert.deepEqual(saved.ports, [])
  assert.deepEqual(saved.connectionIds, (await environments.list()).map(p => p.id))
  await click(button('edit'))
  await act(async () => { await operation })
  assert.equal(input('SSH 密码').value, '')
  assert.equal(input('用户名').value, 'operator')
  await set('SSH 密码', 'different')
  await click(button('cancel'))
  assert.equal((await environments.getResolved(saved.connectionIds[0])).host.password, secret)
  assert.equal((await topology.read()).revision, 1)
})

test('取消设备 SSH 测试会结束尚未完成的认证并释放设备占用', async t => {
  const { environments, profiles, live } = await fixture(t)
  const draft = makeDraft('host')
  const req = Object.assign(Readable.from([JSON.stringify({
    action: 'test_device_connection', kind: 'host', id: draft.id, connectionDrafts: [draft],
  })]), { method: 'POST', url: '/', headers: { 'sec-fetch-site': 'same-origin' } })
  const res = new Readable({ read() {} })
  res.writeHead = code => { res.code = code }
  res.end = () => {}
  let requested = false
  let cancelled = false
  const ssh = { async test(endpoint, signal) {
    requested = true
    assert.ok(live.getEnvironmentLock(draft.id))
    res.emit('close')
    cancelled = signal?.aborted
    if (!cancelled) throw new Error('missing cancellation')
    return live.ssh.test(endpoint, signal)
  } }
  await environmentRouteHandler(req, res, environments, ssh, live, profiles)
  assert.ok(requested)
  assert.ok(cancelled)
  assert.equal(res.code, 502)
  assert.deepEqual(live.getLocks(), {})
  assert.deepEqual(await environments.list(), [])
})

test('H1 + A 迁移后按实际接口重组 H1 + B，旧组合范围、旧授权和物理接线均不迁移到 B', async t => {
  const { resolveVerificationNetwork } = await import('../src/execution/verification-networks.js')
  const { findSshTarget } = await import('../src/ssh-targets.js')
  const { environments, live, topology, call, profiles } = await fixture(t)
  const from = ip => ({ ip, username: 'operator', password: secret })
  const first = await environments.save({ id: 'original', name: 'H1 + A',
    host: { ...from('192.0.2.1'), test_resources: { block_devices: ['disk-a'] }, protected: { boot_disks: ['sda'] } },
    array: from('192.0.2.2'), stimulus_playbook: 'array-a-only', service_topology: 'A-only', firmware_version: 'A1' })
  await environments.save({ id: 'other', name: 'B', array: from('192.0.2.3'), firmware_version: 'B2' })
  async function read(url) {
    const req = { headers: { 'sec-fetch-site': 'same-origin' }, method: 'GET', url }
    const res = { writeHead(code) { this.code = code }, end(raw) { this.body = JSON.parse(raw) } }
    if (url === '/') await manualTopologyRouteHandler(req, res, topology, live, profiles)
    else await environmentRouteHandler(req, res, environments, live.ssh, live, profiles)
    assert.equal(res.code, 200)
    return res.body
  }
  const oldGrant = { environmentId: first.id, environmentUpdatedAt: first.updated_at }
  assert.ok(await findSshTarget(environments, topology, oldGrant))
  const { revision, migration } = await read('/')
  const migrated = await call({ action: 'migrate_device_connections', revision, token: migration.token,
    selections: migration.entries.map(({ kind, id, deviceId }) => ({ kind, id, deviceId })) })
  assert.equal(migrated.code, 200)
  assert.equal(migrated.devices.length, 3)
  assert.deepEqual(migrated.networks, [])
  const { networks } = await read('/?include_networks=1')
  const combination = networks.find(n => n.id === 'combination:temporary')
  const host = combination.targets.host[0]
  const array = combination.targets.array.find(p => p.profile_id === 'other')
  const choice = { revision: combination.revision, host: host.key, array: array.key,
    binding_revisions: { host: host.binding_revision, array: array.binding_revision },
    profile_versions: { host: host.profile_version, array: array.profile_version } }
  const result = await resolveVerificationNetwork(topology, environments, combination.id, choice)
  assert.equal(result.host.ip, '192.0.2.1')
  assert.equal(result.array.ip, '192.0.2.3')
  assert.equal(result.firmware_version, 'B2')
  assert.equal(result.host.protected.strict_isolation, true)
  assert.deepEqual(result.host.protected.boot_disks, ['sda'])
  assert.doesNotMatch(JSON.stringify(result), /disk-a|array-a-only|A-only|192\.0\.2\.2|mock-device-pass/)
  assert.equal(result.network, undefined)
  assert.equal((await environments.get('original')).stimulus_playbook, 'array-a-only')
  assert.ok(!(await findSshTarget(environments, topology, oldGrant)))
  const { ssh_targets } = await read('/?ssh_targets=1')
  assert.equal(ssh_targets.filter(p => p.targets.length === 2).length, 1)
  assert.ok(!ssh_targets.some(p => p.id === first.id))
})

test('设备保存后的探测预检沿用真实连接保护和许可，重采同口保持许可，策略变更使勾选失效', async t => {
  const { call, topology, environments } = await fixture(t)
  const draft = makeDraft('host', '192.0.2.9')
  draft.endpoint.protected = { mgmt_nics: ['eno1'] }
  draft.endpoint.test_resources = { data_nics: ['eno1', 'eno2'] }
  const profile = { id: draft.id, ip: draft.endpoint.ip }
  const scan = (d, collectedAt) => mergeHost(d, { collectedAt, interfaces: ['eno1', 'eno2', 'eno3'].map(name =>
    ({ kind: 'physical', name, link: 'up', ips: [], speedMbps: null })) }, profile, (() => {
      let i = 0
      return () => 'p' + ++i
    })()).device
  const data = create(draft)
  data.devices[0] = scan(data.devices[0], '2026-12-26T10:00:00.000Z')
  const first = await call(data)
  assert.equal(first.code, 200, first.error)
  const policy = first.probePolicy
  assert.deepEqual(Object.values(policy).map(p => [p.allowed, p.preselected]), [[false, false], [true, true], [false, false]])
  assert.doesNotMatch(JSON.stringify(policy), /192\.0\.2|tester|password|eno[1-3]/)
  assert.doesNotMatch(await readFile(topology.file, 'utf8'), /probePolicy|test_resources|mgmt_nics/)
  const updated = await call({ revision: first.revision, networks: [], devices: [
    scan(first.devices[0], '2026-12-26T11:00:00.000Z'),
  ] })
  assert.equal(updated.code, 200, updated.error)
  assert.deepEqual(updated.probePolicy, policy)
  const edited = { ...draft, create: false, updated_at: (await environments.get(draft.id)).updated_at,
    endpoint: { ...draft.endpoint, test_resources: { data_nics: ['eno3'] } } }
  const changed = await call({ revision: updated.revision, networks: [], devices: updated.devices, connectionDrafts: [edited] })
  assert.equal(changed.code, 200, changed.error)
  assert.notEqual(changed.probePolicy['dev/p2'].revision, policy['dev/p2'].revision)
  assert.equal(changed.probePolicy['dev/p2'].allowed, false)
  assert.equal(changed.probePolicy['dev/p3'].preselected, true)
})
