import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import ssh2 from 'ssh2'
import { collectHost, hostInventoryCommand, parseHostInventory } from '../src/execution/host-collect.js'
import { EnvironmentStore } from '../src/execution/environment.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { environmentRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { mergeHost, scanHost } from '../src/host-discovery.js'

const synthetic = [
  '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN',
  '2: ens2f0: <BROADCAST,UP,LOWER_UP> mtu 9000 master bond0 state UP \\    link/ether 00:00:00:00:00:00 \\    bond_slave state ACTIVE',
  '3: ens2f1: <NO-CARRIER,BROADCAST,UP> mtu 9000 master bond0 state DOWN',
  '4: bond0: <BROADCAST,UP,LOWER_UP> mtu 9000 state UP \\    bond mode active-backup',
  '5: test100@bond0: <BROADCAST,UP,LOWER_UP> mtu 9000 state UP \\    vlan protocol 802.1Q id 100 <REORDER_HDR>',
  '6: lab-aux: <BROADCAST> mtu 1500 state UNKNOWN',
  '7: veth0@if10: <BROADCAST,UP,LOWER_UP> mtu 1500 state UP',
  '2: ens2f0    inet 192.0.2.2/24 scope global ens2f0',
  '2: ens2f0    inet 192.0.2.3/24 scope global secondary ens2f0',
  '2: ens2f0    inet6 2001:db8::1/64 scope global',
  '5: test100    inet 192.0.2.33/24 scope global test100',
  'NIC ens2f0 physical 25000 1', 'NIC ens2f1 physical -1 0', 'NIC lab-aux physical - -',
  'NIC bond0 bond 25000 1', 'NIC test100 virtual 25000 1', 'NIC veth0 virtual 10000 1',
].join('\n')
const profile = { id: 'direct', ip: '127.0.0.1' }
const fixture = { ...parseHostInventory(synthetic), collectedAt: '2026-12-26T05:00:00.000Z' }
const host = { id: 'h', name: '主机', kind: 'host', address: '', model: 'DP', ports: [{ id: 'p', name: 'ens2f0', link: 'unknown' }] }

async function temp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pangea-host-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('物理网卡与 bond、VLAN、虚拟接口分开保存，保留所有地址、速率和灯态', () => {
  const { device } = mergeHost(host, fixture, profile)
  assert.equal(device.address, profile.ip)
  assert.deepEqual(device.ports.map(p => [p.name, p.link, p.hostObserved.speedMbps, p.hostObserved.bond]),
    [['ens2f0', 'up', 25000, 'bond0'], ['ens2f1', 'down', null, 'bond0'], ['lab-aux', 'unknown', null, '']])
  assert.equal(device.ports[0].id, 'p')
  assert.deepEqual(device.ports[0].hostObserved.ips, ['192.0.2.2', '192.0.2.3', '2001:db8::1'])
  const { logical } = device.hostDiscovery
  assert.deepEqual(logical.map(row => [row.kind, row.name]), [['bond', 'bond0'], ['vlan', 'test100'], ['virtual', 'veth0']])
  assert.deepEqual([logical[1].vlan, logical[1].parent, ...logical[1].ips], ['100', 'bond0', '192.0.2.33'])
  assert.throws(() => parseHostInventory('raw error'), /未识别/)
  assert.throws(() => mergeHost(host, { interfaces: logical, collectedAt: fixture.collectedAt }, profile), /物理网口/)
})

test('重采网口不挪动旧接线，未采到标为未知，恢复后复用原 ID，配置不含认证信息', async t => {
  const file = path.join(await temp(t), 'wiring.json')
  const store = new ManualTopologyStore(file)
  const { device } = mergeHost(host, fixture, profile)
  device.hostDiscovery.profile.password = 'secret'
  device.ports[0].hostObserved.raw = 'secret'
  const peer = { id: 'sw', kind: 'switch', name: '交换机', ports: [{ id: 'p1', name: 'P1', link: 'up' }] }
  const links = [{ a: { deviceId: 'h', portId: 'p' }, b: { deviceId: 'sw', portId: 'p1' } }]
  const networks = [{ id: 'net', name: '互联', deviceIds: ['h', 'sw'], links }]
  await store.save({ revision: 0, devices: [device, peer], networks })
  const prev = await new ManualTopologyStore(file).read()
  assert.doesNotMatch(JSON.stringify(prev), /secret/)
  const partial = mergeHost(prev.devices[0], { interfaces: fixture.interfaces.slice(1), collectedAt: '2026-12-26T05:01:00Z' }, profile)
  assert.match(partial.warnings.join(''), /ens2f0/)
  const changed = await store.save({ ...prev, devices: [partial.device, peer] })
  assert.deepEqual(changed.networks, networks)
  assert.equal(changed.devices[0].ports[0].link, 'unknown')
  const restored = mergeHost(changed.devices[0], { ...fixture, collectedAt: '2026-12-26T05:02:00Z' }, profile)
  const saved = await store.save({ ...changed, devices: [restored.device, peer] })
  assert.equal(saved.devices[0].ports[0].id, 'p')
  assert.equal(saved.devices[0].ports[0].link, 'up')
})

test('本机 SSH 模拟 Linux 主机，复用双端配置只执行主机采集，错误与取消后释放占用', async t => {
  const environments = new EnvironmentStore(path.join(await temp(t), 'env.json'), { platform: 'linux' })
  const ssh = new PangeaSshRuntime(environments)
  const liveVerification = new LiveVerificationService({ environments, ssh })
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const commands = []
  const server = new ssh2.Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, c => {
    c.on('error', () => {})
    c.on('authentication', ctx => ctx.method === 'password' && ctx.password === 'mock-pass' ? ctx.accept() : ctx.reject())
    c.on('ready', () => c.on('session', accept => accept().on('exec', (exec, _, info) => {
      commands.push(info.command)
      const stream = exec()
      stream.write(synthetic)
      stream.exit(0)
      stream.end()
    })))
  })
  server.listen(0, profile.ip)
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const endpoint = { username: 'tester', ip: profile.ip, password: 'mock-pass', port: server.address().port }
  await environments.save({ id: profile.id, name: '两端', host: endpoint, array: { ...endpoint, ip: '192.0.2.8' } })
  const api = createServer((req, res) => environmentRouteHandler(req, res, environments, ssh, liveVerification))
  api.listen(0, profile.ip)
  await once(api, 'listening')
  t.after(() => new Promise(resolve => api.close(resolve)))
  const origin = 'http://' + profile.ip + ':' + api.address().port
  const request = async (url, init) => {
    const response = await fetch(origin + url, { ...init, headers: { origin, 'content-type': 'application/json' } })
    const value = await response.json()
    if (!response.ok) throw new Error(value.error)
    return value
  }
  await assert.rejects(scanHost(request, host, { ...profile, ip: '192.0.2.1' }), /已变更/)
  const { device } = await scanHost(request, host, { ...profile, password: 'mock-pass' })
  assert.deepEqual(commands, [hostInventoryCommand])
  assert.equal(device.ports[0].hostObserved.link, 'up')
  assert.doesNotMatch(JSON.stringify(device), /mock-pass|password|username/)
  const input = { profile, ssh, environments, liveVerification }
  await assert.rejects(collectHost({ ...input, signal: AbortSignal.abort() }), { name: 'AbortError' })
  await assert.rejects(collectHost({ ...input, ssh: { resolve: async () => { throw new Error('mock-pass') } } }), /检查直连配置/)
  assert.deepEqual(liveVerification.getLocks(), {})
  assert.equal(commands.length, 1)
})

test('设备库点击导入后区分两端角色、采集主机、筛选组网并复用指定阵列 SSH', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { createManualDevices } = await import('../src/manual-devices.js')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  let devices = []
  let queries = 0
  const array = { ip: '192.0.2.9', port: 22, username: 'reader' }
  const request = async (url, opts) => {
    queries++
    assert.ok(url.endsWith('/environments'))
    if (!opts.body) return { environments: [
      { id: 'other', name: '旧配置', array },
      { id: profile.id, name: '新配置', host: { ip: profile.ip, port: 22, username: 'reader', device_series: 'TaiShan' }, array },
    ] }
    assert.deepEqual(JSON.parse(opts.body), { action: 'collect_host', profile })
    return fixture
  }
  const Devices = createManualDevices(React, request)
  const render = () => root.render(React.createElement(Devices, {
    compared: devices.length ? new Map([[devices[0].id, [{ name: 'ens2f0', field: '链路', before: 'DOWN', after: 'UP' }]]]) : null,
    devices, networks: devices.length ? [{ name: '组网甲', deviceIds: [devices[0].id], links: [] }] : [],
    onSave: async next => { devices = next; render() },
  }))
  const find = selector => container.querySelector(selector)
  const field = label => find('[aria-label="' + label + '"]')
  const click = label => act(async () => {
    const button = [...container.querySelectorAll('button')].find(el => el.textContent.includes(label))
    assert.equal(button?.disabled, false, label)
    button.click()
  })
  const input = (label, value) => act(async () => {
    const el = field(label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  await act(async () => render())
  assert.equal(queries, 0)
  await click('从直连导入')
  await click('主机新配置')
  assert.equal(field('设备型号').value, 'auto')
  assert.equal(field('选择连接').value, profile.id)
  await click('采集主机信息')
  assert.match(find('.md-ports').textContent, /25 Gbps.*bond0/)
  assert.match(find('.md-logical').textContent, /VLAN 100.*192.0.2.33/)
  await click('保存设备')
  assert.deepEqual(devices[0].connectionIds, [profile.id])
  assert.deepEqual(devices[0].ports.map(p => p.name), ['ens2f0', 'ens2f1', 'lab-aux'])
  assert.match(find('.md-changes').textContent, /最近采集变化（1）.*ens2f0.*DOWN → UP/)
  await input('搜索设备', '新配置 组网甲')
  assert.ok(find('.md-item'))
  await input('筛选设备类型', 'array')
  assert.equal(find('.md-item'), null)
  await click('清除筛选')
  await click('从直连导入')
  await click('阵列新配置')
  assert.equal(field('管理地址 1').value, array.ip)
  await input('阵列机型', '5000-v6-nvme')
  assert.equal(field('选择连接 1').value, profile.id)
  await click('取消')
  await click('从直连导入')
  await click('主机新配置')
  assert.ok(field('设备类型').disabled)
  await click('保存设备')
  assert.equal(devices.length, 1)
})
