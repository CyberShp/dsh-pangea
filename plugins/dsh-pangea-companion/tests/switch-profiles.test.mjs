import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { environmentRouteHandler } from '../src/index.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { manualSwitchPorts, mergeSwitch } from '../src/switch-discovery.js'
import { EnvironmentStore } from '../src/execution/environment.js'
import { SwitchProfileStore } from '../src/execution/switch-profiles.js'

const ip = '192.0.2.88'
const password = 'example-switch-credential'
const endpoint = { ip, port: 2202, username: 'reader', password }
const config = { name: '业务交换机 A', switch: endpoint }
const secrets = /example-switch-credential|_encrypted|ciphertext|example-passphrase/

async function stores(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-switch-profiles-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const environments = new EnvironmentStore(path.join(dir, 'environments.json'), { platform: 'linux' })
  return { environments, profiles: new SwitchProfileStore(environments) }
}

test('交换机连接独立保存，复用 SSH 凭据加密，编辑同一登录可保留密码', async t => {
  const { environments, profiles } = await stores(t)
  assert.deepEqual(await profiles.list(), [])
  const added = await profiles.save({ ...config, array: endpoint, host: endpoint })
  assert.deepEqual(added.switch, { ip, username: 'reader', port: 2202, auth_kind: 'password', has_password: true })
  assert.equal(path.basename(profiles.file), 'switch-profiles.json')
  const file = await readFile(profiles.file, 'utf8')
  assert.doesNotMatch(file, /example-switch-credential|"host"|"array"/)
  assert.match(file, /password_encrypted/)
  const again = new SwitchProfileStore(environments)
  assert.deepEqual(await again.list(), [added])
  assert.deepEqual(await environments.list(), [])
  await again.save({ ...added, switch: { ...added.switch, password: '' }, name: '改名' })
  assert.deepEqual((await again.get(added.id)).switch, { ...endpoint, auth_kind: 'password' })
  await assert.rejects(again.save({ ...added, switch: { ...added.switch, username: 'new-user' } }), /password/)
  await assert.rejects(again.save({ ...added, switch: { ...added.switch, ip: '192.0.2.99' } }), /password/)
  const key = { ip, username: 'reader', key_path: '~/.ssh/ce', auth_kind: 'key', passphrase: 'example-passphrase' }
  const updated = await again.save({ ...added, switch: key })
  assert.equal(updated.switch.has_password, false)
  assert.equal(updated.switch.has_passphrase, true)
  await again.save(updated)
  assert.deepEqual((await again.get(added.id)).switch, { ...key, port: 22 })
  assert.doesNotMatch(JSON.stringify(await again.list()), secrets)
  await assert.rejects(again.save({ ...updated, id: '../bad' }), { statusCode: 400 })
  await assert.rejects(again.save({ ...updated, id: 'deleted' }), { statusCode: 409 })
  assert.equal(await again.remove(added.id), true)
  assert.equal(await again.get(added.id), undefined)
  assert.deepEqual(await again.list(), [])
})

test('无效连接和失效配置文件不能覆盖已有交换机登录', async t => {
  const { profiles } = await stores(t)
  const valid = await profiles.save(config)
  for (const bad of [{ ip: 'a b' }, { ip: '' }, { username: '' }, { port: 70000 }, { auth_kind: 'key' }, { auth_kind: 'other' }]) {
    await assert.rejects(profiles.save({ ...valid, switch: { ...endpoint, ...bad } }))
  }
  assert.deepEqual(await profiles.list(), [valid])
  await writeFile(profiles.file, '{not json}')
  await assert.rejects(profiles.save(config), /格式/)
  assert.equal(await readFile(profiles.file, 'utf8'), '{not json}')
})

test('交换机 HTTP 路由只采集指定的保存连接，凭据不进入组网，已绑定连接需先解绑', async t => {
  const { environments, profiles } = await stores(t)
  const topology = new ManualTopologyStore(path.join(profiles.keyDir, 'manual-topology.json'))
  const calls = []
  const replies = {
    'display interface brief': 'Interface PHY Protocol\n10GE1/0/1 up down\n10GE1/0/2 down down\n',
    'display lldp neighbor': '10GE1/0/1 has 1 neighbor(s):\nChassis ID : 0200-0000-0001\nPort ID : ens3f0\nSystem name : host1',
    'display mac-address dynamic': '0200-0000-0002  101  10GE1/0/1  dynamic',
    'display mac-address 0200-0000-0002': '0200-0000-0002 101/-/- Eth-Trunk9 dynamic',
  }
  const ssh = {
    createSession(host) {
      calls.push(host)
      return { getClient: async () => ({}), close() {} }
    },
    async exec(alias, command) {
      return { success: true, stdout: replies[command] }
    },
  }
  const api = createServer((req, res) => environmentRouteHandler(req, res, environments, ssh, { topology }, profiles))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => new Promise(resolve => api.close(resolve)))
  const origin = 'http://127.0.0.1:' + api.address().port
  async function request(input, status = 200, source = origin) {
    const isGet = typeof input === 'string'
    const response = await fetch(origin + '/api/pangea-companion/environments' + (isGet ? input : ''), {
      method: isGet ? 'GET' : 'POST', headers: { origin: source, 'content-type': 'application/json' },
      body: isGet ? undefined : JSON.stringify(input),
    })
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    assert.doesNotMatch(JSON.stringify(data), secrets)
    return data
  }
  const save = { action: 'save_switch_profile', ...config }
  await request(save, 403, 'https://example.org')
  assert.deepEqual((await request('?switch_profiles=1')).profiles, [])
  const { profile } = await request(save)
  const { id } = profile
  assert.deepEqual((await request('?switch_profiles=1')).profiles, [profile])
  assert.deepEqual((await request('')).environments, [])
  const scan = { action: 'collect_switch', profile: { id, ip } }
  await request({ ...scan, command: 'other' }, 400)
  await request({ ...scan, profile: { id, ip, password } }, 400)
  await request({ ...scan, profile: { id, ip: '192.0.2.100' } }, 409)
  assert.equal(calls.length, 0)
  const result = await request(scan)
  assert.deepEqual(calls, [{ host: ip, port: 2202, user: 'reader', auth: { kind: 'password', password } }])
  assert.deepEqual(result.ports.map(p => p.link), ['up', 'down'])
  assert.equal(result.ports[0].neighbors[0].portId, 'ens3f0')
  assert.deepEqual(result.ports[0].macs, ['02:00:00:00:00:02'])
  const { device } = mergeSwitch({ id: 's', name: 'CE1', kind: 'switch', ports: [] }, result, scan.profile)
  const bound = await topology.save({ revision: 0, networks: [], devices: [device] })
  const lookup = { action: 'lookup_switch_mac', profile: { id, ip }, mac: '02:00:00:00:00:02' }
  await request({ ...lookup, command: 'other' }, 400)
  await request({ ...lookup, profile: { id, ip, password } }, 400)
  await request({ ...lookup, mac: '0200-0000-0002; other' }, 400)
  await request({ ...lookup, profile: { id, ip: '192.0.2.100' } }, 409)
  assert.equal(calls.length, 1)
  const located = await request({ ...lookup, connectionDrafts: [] })
  assert.deepEqual(located.entries, [{ port: 'Eth-Trunk9', type: 'dynamic', aggregate: true, vlan: '101/-/-' }])
  assert.equal(located.mac, lookup.mac)
  assert.deepEqual((await topology.read()).devices, bound.devices)
  assert.doesNotMatch(JSON.stringify(bound), /username|reader|password|example-switch/)
  const remove = { action: 'delete_switch_profile', id }
  assert.match((await request(remove, 409)).error, /CE1/)
  await request({ ...save, id, switch: { ...endpoint, ip: '192.0.2.99' } }, 409)
  await request({ ...save, id, switch: { ...endpoint, password: '' }, name: '修改连接名称' })
  assert.equal((await profiles.get(id)).switch.password, password)
  const manual = { ...device, ports: manualSwitchPorts(device.ports), switchDiscovery: undefined }
  await topology.save({ ...bound, devices: [manual] })
  assert.equal((await request(remove)).removed, true)
  assert.deepEqual((await request('?switch_profiles=1')).profiles, [])
  await request(scan, 409)
  await request(lookup, 409)
  assert.equal(calls.length, 2)
  assert.equal((await topology.read()).devices[0].ports.length, 2)
})
