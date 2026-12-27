import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { guardNetworkEdit, resolveVerificationNetwork, verificationDevices, verificationNetworks } from '../src/execution/verification-networks.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { wireHandoff } from '../src/verification-networks-view.js'

const combo = 'combination:temporary'
const selection = {
  revision: 8, host: 'host:pair', array: 'b:b1', profile_versions: { host: 'v1', array: 'v2' },
}

function lab() {
  const host = { ip: '192.0.2.1', username: 'test', device_series: 'TaiShan', default_workdir: '/work',
    test_resources: { data_nics: ['eth3'], block_devices: ['/dev/sdb'], allow_reboot: true },
    protected: { boot_disks: ['sda'], mgmt_nics: ['eth0'] } }
  const array = { ip: '192.0.2.2', username: 'array', protected: { mgmt_ips: ['192.0.2.9'] },
    test_resources: { port_slots: ['A1-2'] } }
  const profiles = [
    { id: 'pair', name: '原配对', updated_at: 'v1', host, array, firmware_version: 'old',
      service_topology: '旧服务', stimulus_playbook: '旧手册' },
    { id: 'alt', host: { ip: host.ip, username: 'another' } },
    { id: 'b1', updated_at: 'v2', array: { ip: '192.0.2.3', username: 'one', device_series: 'OceanStor',
      test_resources: { block_devices: ['VOL1'] } }, firmware_version: 'new' },
    { id: 'b2', updated_at: 'v3', array: { ip: '192.0.2.4', username: 'two' } },
  ]
  const device = (id, kind, name, address, connectionIds) => ({
    id, kind, name, address, connectionIds, ports: [{ id: 'p', name: kind === 'host' ? 'ens5' : 'B.IOM1.P1' }],
  })
  const snapshot = {
    revision: 8, bindingRevisions: { 'host:pair': 4, 'array:b1': 7 },
    devices: [
      device('host', 'host', '主机', host.ip, ['pair']),
      device('a', 'array', '阵列甲', array.ip, ['pair']),
      { ...device('b', 'array', '阵列乙', profiles[2].array.ip, ['b1', 'b2']),
        discovery: { collectedAt: 'now', profiles: [
          { id: 'b1', ip: '192.0.2.3', controller: 'A' }, { id: 'b2', ip: '192.0.2.4', controller: 'B' },
        ] } },
      device('manual', 'host', '同地址手工设备', host.ip, []),
      device('sw', 'switch', '交换机', host.ip, ['alt']),
    ],
    networks: [{ id: 'n', name: '交叉配对', deviceIds: ['host', 'b'],
      links: [{ a: { deviceId: 'host', portId: 'p' }, b: { deviceId: 'b', portId: 'p' } }] }],
  }
  const topology = { read: async () => structuredClone(snapshot) }
  const environments = { list: async () => structuredClone(profiles), get: async id => profiles.find(p => p.id === id) }
  return { snapshot, profiles, topology, environments, devices: () => verificationDevices(snapshot, profiles),
    launch: (id = combo, patch = {}) => resolveVerificationNetwork(topology, environments, id, { ...selection, ...patch }) }
}

test('只接受对应角色和采集来源的绑定，手工空绑定、错账号和交换机都不能按同一地址借用连接', async () => {
  const { snapshot, profiles, devices, launch } = lab()
  assert.deepEqual(devices().map(row => row.id), ['device:host', 'device:a', 'device:b', combo])
  assert.deepEqual(devices().at(-1).targets.host.map(row => row.key), ['host:pair'])
  assert.doesNotMatch(JSON.stringify(devices()), /username|allow_reboot|旧手册|旧服务|test_resources/)
  for (const host of ['host:alt', 'manual:pair', 'sw:alt', 'host:b1']) {
    await assert.rejects(launch(combo, { host }), { statusCode: 409 })
  }
  await assert.rejects(launch('device:host'), { statusCode: 409 })
  await assert.rejects(launch(combo, { array: undefined }), { statusCode: 409 })
  await assert.rejects(launch(combo, { revision: 7 }), { statusCode: 409 })
  await assert.rejects(launch(combo, { binding_revisions: { host: 2 } }), { statusCode: 409 })
  await assert.rejects(launch(combo, { profile_versions: { ...selection.profile_versions, host: 'v0' } }), /连接已变更/)
  await assert.rejects(launch(combo, { profile_versions: undefined }), /连接已变更/)
  snapshot.devices[0].hostDiscovery = { profile: { id: 'pair', ip: '192.0.2.55' } }
  await assert.rejects(launch(), { statusCode: 409 })
  snapshot.devices[0].hostDiscovery.profile = { id: 'pair', ip: profiles[0].host.ip }
  delete snapshot.devices[0].connectionIds
  assert.equal((await launch()).host.ip, profiles[0].host.ip)
  snapshot.devices[2].discovery.profiles[0].ip = profiles[3].array.ip
  await assert.rejects(launch(), { statusCode: 409 })
})

test('单端和重组移除旧双端授权、保留管理和系统盘保护，原配对可复用，服务端拒绝虚构接线', async () => {
  const { launch, profiles } = lab()
  const single = await launch('device:host', { array: undefined, profile_versions: { host: 'v1' } })
  const changed = await launch()
  assert.equal(single.array, null)
  assert.equal(single.firmware_version, undefined)
  assert.equal(single.array_alias, undefined)
  assert.equal(changed.name, '主机 + 阵列乙')
  assert.equal(changed.device_selection.array.login_controller, 'A')
  assert.equal(changed.device_selection.array.binding_revision, 7)
  assert.equal(changed.firmware_version, 'new')
  assert.deepEqual(changed.array.test_resources, profiles[2].array.test_resources)
  assert.deepEqual(changed.array.protected.mgmt_ips, ['192.0.2.3', '192.0.2.4'])
  for (const result of [single, changed]) {
    assert.equal(result.network, undefined)
    assert.equal(result.stimulus_playbook, undefined)
    assert.equal(result.service_topology, undefined)
    assert.equal(result.host.default_workdir, '/work')
    assert.equal(result.host.test_resources, undefined)
    assert.deepEqual(result.host.protected, { ...profiles[0].host.protected, strict_isolation: true })
  }
  const arrayOnly = await launch('device:a', { host: undefined, array: 'a:pair', profile_versions: { array: 'v1' } })
  assert.equal(arrayOnly.array.test_resources, undefined)
  assert.equal(arrayOnly.array.protected.strict_isolation, true)
  assert.equal(arrayOnly.firmware_version, 'old')
  const pair = await launch(combo, { array: 'a:pair', profile_versions: { array: 'v1', host: 'v1' } })
  assert.equal(pair.stimulus_playbook, '旧手册')
  assert.equal(pair.service_topology, '旧服务')
  assert.deepEqual(pair.host.test_resources, profiles[0].host.test_resources)
  assert.deepEqual(pair.array.test_resources, profiles[0].array.test_resources)
  for (const patch of [{ paths: { target: [0] } }, { host_interfaces: { control: { nic: 'ens5' } } }]) {
    await assert.rejects(launch(combo, patch), /需要已保存组网/)
  }
})

test('组网业务信息只供该组网，阵列登录控和业务控独立，历史重开校验角色、版本和绑定', async () => {
  const { launch, snapshot, profiles, devices } = lab()
  Object.assign(snapshot.networks[0], { service_topology: '新服务', stimulus_playbook: '新手册' })
  const [network] = verificationNetworks(snapshot, profiles)
  assert.equal(network.targets.host[0].profile_id, 'pair')
  const active = await launch(network.id, { paths: { target: [0] } })
  assert.equal(active.network.paths.target.controller, 'B')
  assert.equal(active.network.array.login_controller, 'A')
  assert.equal(active.host.test_resources, undefined)
  assert.equal(active.service_topology, '新服务')
  assert.equal(active.stimulus_playbook, '新手册')
  const switched = await launch(network.id, { array: 'b:b2', profile_versions: { host: 'v1', array: 'v3' }, paths: { target: [0] } })
  assert.equal(switched.network.array.login_controller, 'B')
  assert.equal(switched.array.test_resources, undefined)
  assert.equal(switched.firmware_version, undefined)
  assert.deepEqual(switched.network.paths, active.network.paths)
  const { device_selection } = await launch()
  const restore = () => wireHandoff(devices().at(-1), { id: combo, device_selection })
  snapshot.revision++
  assert.deepEqual(restore().choice, { host: selection.host, array: selection.array })
  snapshot.bindingRevisions['host:pair']++
  assert.ok(restore().stale)
  snapshot.bindingRevisions['host:pair']--
  profiles[2].updated_at = 'v4'
  assert.ok(restore().stale)
  profiles[2].updated_at = 'v2'
  snapshot.devices[2].discovery.failedAt = 'later'
  assert.ok(restore().stale)
  assert.equal(devices().at(-1).targets.array.find(item => item.profile_id === 'b1').login_controller, undefined)
})

test('临时组合实际启动、去重、设备占用及历史快照均按具体两端，不能换控绕过锁', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'verify-combination-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const { topology, environments, profiles, snapshot, launch } = lab()
  const worker = Promise.withResolvers(), release = Promise.withResolvers()
  const aliases = []
  const service = new LiveVerificationService({ topology, environments,
    ssh: {
      async resolve(alias) {
        aliases.push(alias)
        const [, id, role] = alias.split('/')
        const endpoint = (await environments.get(id))[role]
        return { host: endpoint.ip, user: endpoint.username, auth: { password: 'redacted-test-only' } }
      },
      async exec() { return { success: true, exit_code: 0, stdout: 'PANGEA_PREFLIGHT_OK\n' } },
    },
    async runWorker({ inputPath }) {
      worker.resolve(JSON.parse(await readFile(inputPath, 'utf8')))
      await release.promise
      throw new Error('fixture completed')
    },
  })
  const request = { dataRoot, mode: 'case', run_id: 'run', targets: [{ target_key: 'case' }],
    environment_id: combo, network_selection: selection }
  const task = await service.start(request)
  const active = [...service.active.values()][0]
  try {
    const input = await Promise.race([worker.promise, active.done.then(() => service.readRecord(dataRoot, task.id))])
    assert.deepEqual(input.environment.device_selection, task.environment.device_selection, input.error)
    assert.equal(input.environment.manual_network, undefined)
    assert.equal(input.environment.host_test_resources, undefined)
    assert.equal(input.environment.host_protected.strict_isolation, true)
    assert.doesNotMatch(JSON.stringify([input, task]), /redacted-test-only|旧手册|旧服务/)
    assert.deepEqual(aliases, ['pangea-environment/pair/host', 'pangea-environment/b1/array'])
    assert.equal((await service.start(request)).id, task.id)
    const otherController = await launch('device:b', { array: 'b:b2', host: undefined, profile_versions: { array: 'v3' } })
    assert.throws(() => service.acquireLocks(otherController, 'another'), { statusCode: 409 })
    assert.equal(service.getEnvironmentLock('pair').verify_id, task.id)
    assert.equal(service.getEnvironmentLock('b2').verify_id, task.id)
    assert.throws(() => service.acquireLocks(profiles[3], 'collect'), { statusCode: 409 })
    const other = { id: combo, host: { ip: '192.0.2.88' }, array: { ip: '192.0.2.89' }, device_ids: ['else', 'new'] }
    service.releaseLocks(service.acquireLocks(other, 'else'), 'else')
    const changed = structuredClone(snapshot)
    changed.devices[2].name = 'else'
    await assert.rejects(guardNetworkEdit(topology, changed, service.getLocks()), { statusCode: 409 })
  } finally {
    release.resolve()
    await active.done
  }
  assert.deepEqual(service.getLocks(), {})
  profiles.length = 0
  const [history] = await service.listSummaries(dataRoot)
  assert.deepEqual(history.environment.device_selection, task.environment.device_selection)
  assert.equal(history.environment.host_ip, '192.0.2.1')
  assert.equal(history.environment.array_ip, '192.0.2.3')
  assert.equal(history.environment.host_series, 'TaiShan')
  assert.equal(history.environment.array_series, 'OceanStor')
})

test('准备模型期间变更连接、解密目标与快照不符、历史组合版本过期均在执行前拦截并释放锁', async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'verify-version-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const { profiles, topology, environments } = lab()
  const service = new LiveVerificationService({
    topology, environments, async runWorker() { assert.fail('不应启动') },
    async validateModel() { profiles[2].updated_at = 'v4' },
    ssh: { async resolve() { return { host: '192.0.2.99' } } },
  })
  const start = opts => service.start({ dataRoot, mode: 'case', run_id: 'run', targets: [{ target_key: 'case' }], ...opts })
  await assert.rejects(start({ environment_id: combo, network_selection: selection }), /连接已变更/)
  assert.deepEqual(service.getLocks(), {})
  await assert.rejects(start({ environment_id: 'device:host',
    network_selection: { revision: 8, host: 'host:pair', profile_versions: { host: 'v1' } } }), /登录目标已变更/)
  await assert.rejects(start({ environment_id: 'pair', network_selection: { profile_version: 'old' } }), { statusCode: 409 })
  assert.deepEqual(service.getLocks(), {})
})
