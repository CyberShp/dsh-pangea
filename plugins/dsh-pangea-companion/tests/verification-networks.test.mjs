import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { EnvironmentStore } from '../src/execution/environment.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { doradoDevice, doradoSetCard } from '../src/dorado-catalog.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { resolveVerificationNetwork, verificationDevices, verificationNetworks } from '../src/execution/verification-networks.js'
import { environmentRouteHandler, liveVerificationRouteHandler, manualTopologyRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { environmentToVerifyTopology } from '../src/pangea-verify-bridge.js'

const host = { ip: '192.0.2.10', username: 'tester', password: 'host-test-secret' }
const array = { ip: '192.0.2.20', username: 'operator', password: 'array-test-secret' }
const device = (id, kind, name, address) => ({ id, kind, name, address, ports: [{ id: 'p', name: 'P0', link: 'unknown' }] })
const wire = (a, b, portId = 'p') => ({ a: { deviceId: a, portId: 'p' }, b: { deviceId: b, portId } })
const initial = {
  revision: 0,
  devices: [device('h', 'host', '测试机', host.ip), {
    ...device('a', 'array', '存储', array.ip), slots: [{ name: 'IOM5', type: '', portIds: ['p'] }],
  }],
  networks: [{ id: 'one', name: '互联实验组', deviceIds: ['h', 'a'], links: [wire('h', 'a')] }],
}
const selection = { revision: 1, host: 'h:host-ssh', array: 'a:array-ssh' }
const networkId = 'network:one'
const profile = (role, connection) => ({ id: role + '-ssh', name: role, [role]: connection })

async function api(handler, url, body, ...args) {
  const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
    method: body ? 'POST' : 'GET', url, headers: { 'sec-fetch-site': 'same-origin' },
  })
  const res = { writeHead(code) { this.code = code }, end(raw) { this.body = JSON.parse(raw) } }
  await handler(req, res, ...args)
  return res
}

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'verification-network-'))
  const topology = new ManualTopologyStore(path.join(root, 'topology.json'))
  const store = new EnvironmentStore(path.join(root, 'profiles.json'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const snapshot = await topology.save(initial)
  return { root, topology, store, snapshot }
}

test('组网可独立列出，地址须匹配设备角色，双端配置不能借用组外对端', async t => {
  const { topology, store, snapshot } = await fixture(t)
  const list = url => api(environmentRouteHandler, url, null, store, null, { topology })
  assert.equal((await list('/')).body.networks, undefined)
  const url = '/?include_networks=1'
  const empty = (await list(url)).body
  assert.deepEqual(empty.environments, [])
  assert.equal(empty.networks[0].name, '互联实验组')
  assert.equal(empty.networks[0].targets.array[0].profile_id, '')
  await store.save({ id: 'foreign', name: '其他组', host, array: { ...array, ip: '192.0.2.33' } })
  await store.save({ id: 'wrong', name: '其他角色', host: array })
  await store.save({ id: 'pair', name: '成对配置', host, array })
  await store.save(profile('host', host))
  const data = (await list(url)).body
  assert.doesNotMatch(JSON.stringify(data), /test-secret/)
  const { targets } = data.networks[0]
  assert.deepEqual(targets.host.map(o => o.key), ['h:pair', 'h:host-ssh'])
  assert.deepEqual(targets.array.map(o => o.key), ['a:pair'])
  const resolve = patch => resolveVerificationNetwork(topology, store, networkId, { ...selection, ...patch })
  await assert.rejects(resolve({ host: 'h:foreign' }), { statusCode: 409 })
  await assert.rejects(resolve({ host: undefined }), { statusCode: 409 })
  await assert.rejects(resolve({ array: 'a:pair' }), /同一套/)
  const pair = { host: 'h:pair', array: 'a:pair' }
  assert.deepEqual((await resolve(pair)).profile_ids, ['pair'])
  await topology.save(snapshot)
  await assert.rejects(resolve(pair), /重新读取/)
})

test('Dorado 从设备库装卡到真机核验保留物理端口与卡件型号，接线不代表实际 Link', async t => {
  const { topology, store, snapshot } = await fixture(t)
  const d = doradoSetCard({ ...snapshot.devices[1], ...doradoDevice('5000-v6-nvme') }, 'B.IOM2', '25g-roce')
  await topology.save({
    ...snapshot, devices: [snapshot.devices[0], d],
    networks: [{ ...snapshot.networks[0], links: [wire('h', 'a', d.ports[2].id)] }],
  })
  await store.save(profile('host', host))
  await store.save(profile('array', array))
  const saved = await topology.read()
  const visible = verificationNetworks(saved, await store.list())[0]
  const resolved = await resolveVerificationNetwork(topology, store, networkId, { ...selection, revision: saved.revision })
  assert.deepEqual(visible.links, resolved.network.links)
  assert.equal(resolved.array_model, d.model)
  assert.equal(environmentToVerifyTopology(resolved).id, 'network-one')
  assert.deepEqual(visible.links[0].b, {
    device: '存储', role: 'array', port: 'B.IOM2.P2', device_model: 'OceanStor Dorado 5000 V6 (NVMe)', card_model: '25G RoCE',
  })
  assert.equal(saved.devices[1].ports[2].link, 'unknown')
  assert.equal(resolved.array.test_resources?.port_slots, undefined)
})

test('用例核验按组网解密两端连接，锁住组网和来源配置，接线快照不参与白名单', async t => {
  const { root, topology, store, snapshot } = await fixture(t)
  await store.save(profile('host', host))
  await store.save({ ...profile('array', array), firmware_version: 'V6' })
  const ssh = new PangeaSshRuntime(store)
  const aliases = []
  const worker = Promise.withResolvers()
  const release = Promise.withResolvers()
  const service = new LiveVerificationService({
    topology, environments: store,
    ssh: {
      async resolve(alias) {
        const endpoint = await ssh.resolve(alias)
        assert.equal(endpoint.auth.password, endpoint.host === array.ip ? array.password : host.password)
        aliases.push(alias)
        return endpoint
      },
      async exec() { return { success: true, exit_code: 0, stdout: 'PANGEA_PREFLIGHT_OK\n' } },
    },
    async runWorker({ inputPath }) {
      worker.resolve(JSON.parse(await readFile(inputPath, 'utf8')))
      await release.promise
      throw new Error('fixture complete')
    },
  })
  const scope = { resolveRoot: async () => root, readRun: async () => ({
    run_id: 'run-1', details: { test_cases: [{ projection_id: 'case/one', title: '读取', steps: ['查看设备'] }] },
  }) }
  const live = (url, body) => api(liveVerificationRouteHandler, url, body, service, null, {}, scope)
  const status = await live('/?action=case_status&run_id=run-1&target_key=case%2Fone')
  const start = await live('/', { action: 'start_case', run_id: 'run-1', target_key: 'case/one',
    expected_content_hash: status.body.case_hash, environment_id: networkId, network_selection: selection })
  assert.equal(start.code, 202, JSON.stringify(start.body))
  const active = [...service.active.values()][0]
  try {
    const input = await Promise.race([worker.promise, active.done.then(() => service.readRecord(root, start.body.task.id))])
    assert.ok(input.environment?.manual_network, input.error)
    const env = input.environment
    assert.equal(env.name, '互联实验组')
    assert.equal(env.host_ip, host.ip)
    assert.equal(env.array_ip, array.ip)
    assert.equal(env.firmware_version, 'V6')
    assert.equal(env.manual_network.links[0].b.port, 'IOM5 · P0')
    assert.equal(env.array_test_resources, undefined)
    assert.equal(env.service_topology, undefined)
    assert.doesNotMatch(JSON.stringify([input, start.body]), /test-secret/)
    assert.deepEqual(aliases, ['pangea-environment/host-ssh/host', 'pangea-environment/array-ssh/array'])
    assert.equal(service.getLocks()[array.ip].environment_id, networkId)
    assert.throws(() => service.acquireLocks({ id: networkId, network: {}, host: { ip: '192.0.2.99' } }, 'another'), { statusCode: 409 })
    assert.equal(service.getEnvironmentLock('host-ssh').verify_id, start.body.task.id)
    const edit = await api(environmentRouteHandler, '/', profile('array', array), store, null, service)
    assert.equal(edit.code, 409)
    const remove = await api(manualTopologyRouteHandler, '/', { ...snapshot, networks: [] }, topology, service)
    assert.equal(remove.code, 409)
    const add = await api(manualTopologyRouteHandler, '/', {
      ...snapshot, devices: [...snapshot.devices, device('new', 'host', '组外设备', '')],
    }, topology, service)
    assert.equal(add.code, 200)
  } finally {
    release.resolve()
    await active.done
  }
  assert.deepEqual(service.getLocks(), {})
  const { task } = await service.get(root, start.body.task.id)
  assert.equal(task.environment.network.host.device_id, 'h')
  assert.equal(task.environment.network.array.profile_id, 'array-ssh')
})

test('用例与新建核验都能选择组网。缺管理地址和 SSH 时可补录，多台主机需明确选中', async t => {
  let Window
  try {
    ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const { createLiveVerificationWorkspace, createCaseVerificationPanel } = await import('../src/live-verification-view.js')
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const snapshot = structuredClone(initial)
  snapshot.revision = 1
  snapshot.devices[1].address = ''
  const profiles = [profile('host', { ip: host.ip, username: host.username, port: 22 })]
  const starts = []
  const guide = { scope: 'guide', articleId: '11111111-1111-4111-a111-111111111111', digest: 'd'.repeat(64),
    title: '检查对照路径', revision: 2, topic: 'STORAGE', deployment: '分布式' }
  const providers = [{ id: 'demo', registered: true }]
  const current = { id: 'lv-one', run_id: 'run', name: '核验', mode: 'case', status: 'running',
    environment: { id: networkId, name: '互联实验组' }, targets: [{ target_key: 'unit/a', case_hash: 'hash' }] }
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, window.location.href)
    const body = options.body && JSON.parse(options.body)
    const key = body?.action || searchParams.get('action') || searchParams.get('view') || pathname.split('/').pop()
    switch (key) {
      case 'environments':
        assert.ok(!body, '缺少连接时须连同设备绑定一起保存')
        assert.equal(searchParams.get('include_networks'), '1')
        return Response.json({ environments: profiles,
          networks: [...verificationNetworks(snapshot, profiles), ...verificationDevices(snapshot, profiles)] })
      case 'manual-topology':
        if (body) {
          assert.equal(body.devices[1].address, array.ip)
          assert.doesNotMatch(JSON.stringify(body.devices), /password|username|test-secret/)
          if (body.connectionDrafts.length) {
            const [{ kind, endpoint, create, id }] = body.connectionDrafts
            assert.equal(kind, 'array')
            assert.equal(create, true)
            assert.match(id, /^env-[\da-f-]{36}$/)
            assert.equal(endpoint.ip, array.ip)
            assert.equal(endpoint.password, array.password)
            assert.deepEqual(body.devices[1].connectionIds, [id])
            profiles.push({ id, name: 'array', updated_at: 'saved',
              array: { ip: array.ip, username: endpoint.username, port: 22 } })
          }
          snapshot.devices = body.devices
          snapshot.revision++
        }
        return Response.json(snapshot)
      case 'knowledge':
        assert.equal(searchParams.get('directory'), '1')
        return Response.json({ local: false, releases: [guide], revoked: [] })
      case 'case_status': return Response.json({ providers, case_hash: 'hash', task: null })
      case 'summary': return Response.json({ tasks: [] })
      case 'providers': return Response.json({ status: 'ok', providers })
      case 'expert': return Response.json({})
      case 'all': return Response.json({ tasks: [], builds: [{ id: 'pkg', status: 'pushed', items: [{}] }] })
      case 'models': return Response.json({ status: 'ok', provider_id: 'demo', catalog_id: 'model-list',
        current_model: 'fixture', models: [{ id: 'fixture' }] })
      case 'start_case':
      case 'start':
        starts.push(body)
        return Response.json({ task: current })
      default: throw new Error('Unexpected request ' + key)
    }
  })
  const button = label => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === label)
  const click = label => act(async () => {
    assert.equal(button(label)?.disabled, false, label)
    button(label).click()
  })
  const field = label => container.querySelector('[aria-label="' + label + '"]')
  const select = (label, value) => act(async () => {
    const el = field(label)
    assert.ok(el, label)
    el.value = value
    el.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await act(async () => root.render(h(createCaseVerificationPanel(React), {
    cwd: '/demo', dataRoot: 'data', runId: 'run', cases: [{ target_key: 'unit/a', hash: 'hash', domain: 'STORAGE' }],
    defaultProviderId: 'demo', defaultAgentModel: 'fixture',
  })))
  await select('本次核验环境', networkId)
  assert.match(container.textContent, /测试机 · P0 ↔ 存储 · IOM5 · P0/)
  assert.equal(button('开始核验').disabled, true)
  await click('补充管理地址')
  field('存储 管理地址').value = array.ip
  await click('保存到设备管理')
  await click('补充 SSH 连接')
  field('存储 SSH 用户名').value = array.username
  field('存储 SSH 密码').value = array.password
  await click('加密保存到设备管理')
  const refreshed = { ...selection, array: 'a:' + profiles.at(-1).id, revision: 3, profile_versions: { array: 'saved' } }
  const form = container.querySelector('[data-testid="task-hints"]')
  await act(async () => {
    form.open = true
    form.dispatchEvent(new window.Event('toggle'))
  })
  await select('部署形态', '分布式')
  const nic = field('主机业务网口')
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nic), 'value').set.call(nic, 'enp6s0f1')
    nic.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(field('团队指南').options[1].disabled, false)
  await select('团队指南', guide.digest)
  assert.equal(field('主机业务网口').value, 'enp6s0f1')
  await select('部署形态', '集中式')
  assert.equal(button('开始核验').disabled, true)
  await select('部署形态', '分布式')
  await click('开始核验')
  assert.equal(starts[0].task_hints.team_article_id, guide.articleId)
  assert.equal(starts[0].task_hints.team_digest, guide.digest)
  assert.equal(starts[0].task_hints.deployment, '分布式')
  assert.equal(starts[0].task_hints.host_nic, 'enp6s0f1')
  assert.equal(starts[0].environment_id, networkId)
  assert.equal(starts[0].action, 'start_case')
  assert.deepEqual(starts[0].network_selection, refreshed)

  snapshot.devices.push(device('h2', 'host', '备机', '192.0.2.12'))
  snapshot.devices[1].ports.push({ id: 'p2', name: 'P1', link: 'unknown' })
  snapshot.networks[0].deviceIds.push('h2')
  snapshot.networks[0].links.push(wire('h2', 'a', 'p2'))
  snapshot.revision++
  await act(async () => root.render(h(createLiveVerificationWorkspace(React), {
    cwd: '/demo', dataRoot: 'data', ExecutionDesk: () => null,
  })))
  await click('新建真机核验')
  await select('选择已打桩任务', 'build:pkg')
  await select('目标真机环境', networkId)
  assert.equal(button('启动真机核验').disabled, true)
  await select('组网测试主机', selection.host)
  await click('启动真机核验')
  assert.equal(starts[1].environment_id, networkId)
  assert.equal(starts[1].action, 'start')
  assert.equal(starts[1].task_hints?.team_digest, undefined)
  assert.deepEqual(starts[1].network_selection, { ...refreshed, revision: 4 })
  snapshot.devices[0].connectionIds = ['host-ssh']
  snapshot.devices[2].connectionIds = ['backup']
  profiles.push({ id: 'backup', name: '另一个账号', updated_at: 'v3', host: { ip: '192.0.2.12', username: 'alternate' } })
  snapshot.bindingRevisions = { 'host:backup': 4 }
  const panel = async count => act(async () => root.render(h(createCaseVerificationPanel(React), {
    cwd: '/demo', dataRoot: 'data', runId: 'run', cases: ['unit/a', 'unit/b'].slice(0, count).map(target_key => ({ target_key, hash: 'hash' })),
    defaultProviderId: 'demo', defaultAgentModel: 'fixture',
  })))
  await panel(1)
  await select('本次核验环境', 'device:h')
  assert.equal(field('阵列业务端口'), null)
  assert.equal(button('图上选线'), undefined)
  await click('开始核验')
  assert.equal(starts[2].environment_id, 'device:h')
  assert.deepEqual(starts[2].network_selection, { revision: 4, host: selection.host })
  await panel(2)
  await select('本次核验环境', 'combination:temporary')
  assert.equal(button('核验所选 2 条').disabled, true)
  await select('临时组合测试主机', selection.host)
  await act(async () => {
    const el = field('主机业务网口')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, 'eth7')
    el.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  assert.equal(field('主机业务网口').value, 'eth7')
  await select('临时组合测试主机', 'h2:backup')
  assert.equal(field('主机业务网口').value, '')
  await click('核验所选 2 条')
  assert.equal(starts[3].environment_id, 'combination:temporary')
  assert.deepEqual(starts[3].target_keys, ['unit/a', 'unit/b'])
  assert.deepEqual(starts[3].network_selection, { revision: 4, host: 'h2:backup', array: refreshed.array,
    profile_versions: { host: 'v3', array: 'saved' }, binding_revisions: { host: 4 } })
  assert.doesNotMatch(JSON.stringify(starts), /test-secret|username|eth7/)
})
