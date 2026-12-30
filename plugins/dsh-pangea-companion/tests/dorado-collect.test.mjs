import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import ssh2 from 'ssh2'
import { collectDorado } from '../src/execution/dorado-collect.js'
import { arrayNicsCommand } from '../src/execution/array-nics.js'
import { lacpCommand } from '../src/execution/lacp.js'
import { EnvironmentStore } from '../src/execution/environment.js'
import { parseHostInventory } from '../src/execution/host-collect.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { probePolicy } from '../src/execution/direct-probe-policy.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { mergeHost } from '../src/host-discovery.js'
import { findDirectPeers } from '../src/switch-peers.js'
import { probeInventory } from '../src/probe-inventory.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { environmentRouteHandler } from '../src/index.js'

const commands = ['head -n 16 /proc/osp/bsp', 'anytest intfboardallinfo', 'anytest sysshowport', arrayNicsCommand + '\n' + lacpCommand]
const commandText = /head -n|\/proc\/|anytest|intfboardallinfo|sysshowport|ARRAY_NETDEV|ifconfig|\/sys\//i
const password = 'mock-private-credential'
// Synthetic controller output. The SSH servers below are local, with no access to physical arrays.
const bsp = id => 'Product: Dorado\nSlot ID is ' + id + '\n'
const board = model => 'No001 BoardID: 0\nNo001 Model: ' + model + '\nNo001 RunningState: RUNNING\n'
const ports = 'PortId    Slot-Port    link_status\n0x80001    A0-0    LINK_UP\n0x80002    B0-0    LINK_DOWN\n'

async function server(t, key, outputs) {
  const requests = []
  let connections = 0
  const listener = new ssh2.Server({ hostKeys: [key] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => {
      if (ctx.method === 'password' && ctx.username === 'tester' && ctx.password === password) ctx.accept()
      else ctx.reject()
    })
    client.on('ready', () => {
      connections++
      client.on('session', accept => accept().on('exec', (exec, _reject, info) => {
        requests.push(info.command)
        const stream = exec()
        const output = outputs[commands.indexOf(info.command)]
        if (output) stream.write(output)
        else stream.stderr.write(password)
        stream.exit(output ? 0 : 1)
        stream.end()
      }))
    })
  })
  await new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => new Promise(resolve => listener.close(resolve)))
  return { port: listener.address().port, requests, connections: () => connections }
}

test('Dorado 双控使用已保存的阵列 SSH，按控复用同一连接，保留同槽及跨控端口', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-dorado-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const environments = new EnvironmentStore(path.join(dir, 'env.json'), { platform: 'linux' })
  const ssh = new PangeaSshRuntime(environments)
  const liveVerification = new LiveVerificationService({ environments, ssh })
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const key = privateKey.export({ type: 'pkcs1', format: 'pem' })
  const nicInfo = ['A.IOM0.P0 nic=eth0', 'B.IOM0.P0 nic=eth0', 'ARRAY_NETDEV_LIST',
    'ARRAY_NETDEV\teth0\t02:00:00:00:09:01\tbond1\tbond',
    ...['Bonding Mode: IEEE 802.3ad Dynamic link aggregation', 'Slave Interface: eth0', 'MII Status: up',
      'details actor lacp pdu:', 'system mac address: 02:00:00:00:09:01', 'port number: 6', 'port state: 61',
      'details partner lacp pdu:', 'system mac address: 02:00:00:00:09:02', 'port number: 1', 'port state: 61',
    ].map(row => 'LACP\tbond1\t' + row)].join('\n')
  const first = await server(t, key, [bsp(0), board('25G TOE'), ports, nicInfo])
  const second = await server(t, key, [bsp(1), board('25G RoCE'), null])
  const profiles = []
  for (const [id, node] of [['primary', first], ['secondary', second]]) {
    const ip = '127.0.0.1'
    await environments.save({ id, name: id, array: { ip, username: 'tester', password, port: node.port } })
    profiles.push({ id, ip })
  }
  const api = createServer((req, res) => environmentRouteHandler(req, res, environments, ssh, liveVerification))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => new Promise(resolve => api.close(resolve)))
  const origin = 'http://127.0.0.1:' + api.address().port
  const request = (extra = {}, source = origin) => fetch(origin + '/api/pangea-companion/environments', {
    method: 'POST', headers: { origin: source, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'collect_dorado', profiles, ...extra }),
  })
  assert.equal((await request({}, 'https://example.org')).status, 403)
  for (const extra of [{ command: 'echo' }, { password }, { endpoint: { ip: '192.0.2.1' } }]) {
    const invalid = await request(extra)
    assert.equal(invalid.status, 400)
    assert.doesNotMatch(await invalid.text(), /mock-private-credential/)
  }
  assert.equal(first.connections() + second.connections(), 0)
  const response = await request({ progressId: randomUUID() })
  const result = await response.json()
  assert.equal(response.status, 200, result.error)
  assert.equal(result.status, 'ok')
  assert.equal(result.progress.state, 'done')
  const messages = result.progress.events.map(e => e.message)
  assert.ok(messages.includes('连接 1 · 确认控制器归属'))
  assert.ok(messages.includes('A 控 · 读取卡件信息'))
  assert.ok(messages.includes('A 控 · 读取物理网口与 Bond4 信息'))
  assert.ok(messages.includes('B 控 · 读取物理端口和链路状态失败'))
  assert.doesNotMatch(JSON.stringify([result.progress, result.warnings]), commandText)
  assert.equal(result.progress.events.at(-2).done, 2)
  assert.doesNotMatch(JSON.stringify(result.progress), /primary|secondary|127\.0\.0\.1|eth0|LACP|02:00:00/)
  for (const node of [first, second]) {
    assert.deepEqual(node.requests, node === first ? commands : commands.slice(0, 3))
    assert.equal(node.connections(), 1)
  }
  assert.deepEqual(result.reports.map(r => [r.controller, r.profileId, r.boards[0].boardId, r.boards[0].model]),
    [['A', 'primary', 0, '25G TOE'], ['B', 'secondary', 0, '25G RoCE']])
  assert.deepEqual(result.reports[0].ports.map(p => [p.portId, p.slotPort, p.link]),
    [['0x80001', 'A0-0', 'up'], ['0x80002', 'B0-0', 'down']])
  const [local, remote] = result.reports[0].ports
  assert.equal(local.nic, 'eth0')
  assert.equal(local.mac, undefined)
  assert.equal(local.bond, 'bond1')
  assert.deepEqual(local.lacp, { bond: 'bond1', actorSystem: '02:00:00:00:09:01', actorPort: 6,
    partnerSystem: '02:00:00:00:09:02', partnerPort: 1 })
  assert.equal(remote.nic, undefined)
  assert.equal(remote.bond, undefined)
  assert.equal(result.reports[1].ports, null)
  assert.match(result.warnings.join(), /secondary.*B 控.*读取物理端口和链路状态失败/)
  assert.ok(Number.isFinite(Date.parse(result.collectedAt)))
  assert.doesNotMatch(JSON.stringify(result), /mock-private-credential|username|password|No001|Slot ID/)
  assert.deepEqual(liveVerification.getLocks(), {})
})

function fixture(count, respond) {
  const profiles = Array.from({ length: count }, (_, i) => ({ id: 'env' + i, ip: '192.0.2.' + (i + 1) }))
  const saved = profiles.map(({ id, ip }, i) => ({
    id, name: '配置' + i, array: { ip, username: 'tester', port: 22 }, host: { ip: '192.0.2.99' },
  }))
  const environments = { async list() { return saved } }
  const clients = []
  const ssh = {
    async resolve(alias) {
      const env = saved.find(row => alias === 'pangea-environment/' + row.id + '/array')
      return { host: env.array.ip, user: 'tester', port: 22 }
    },
    createSession(host) {
      const client = { i: profiles.findIndex(p => p.ip === host.host), closed: false, requests: [] }
      clients.push(client)
      return {
        getClient() {
          if (client.pinned) throw new Error('unexpected reconnection')
          client.pinned = true
          return client
        },
        close() { client.closed = true },
      }
    },
    async exec(alias, command, timeoutMs, { guard, session, signal }) {
      const client = await session.getClient()
      client.requests.push({ alias, command, timeoutMs, guard })
      const stdout = await respond(client.i, commands.indexOf(command), signal)
      return typeof stdout === 'string' ? { success: true, stdout } : stdout
    },
  }
  const liveVerification = new LiveVerificationService({ environments, ssh })
  return { profiles, environments, ssh, liveVerification, saved, clients }
}

test('阵列连接改动、主机角色、外部命令、重复或超量选择都不下发命令', async () => {
  const f = fixture(1)
  const [p] = f.profiles
  for (const profiles of [[], [p, p], Array(5).fill(p), [{ ...p, command: 'echo' }], [{ ...p, password }], [null]]) {
    await assert.rejects(collectDorado({ ...f, profiles }), { statusCode: 400 })
  }
  await assert.rejects(collectDorado({ ...f, profiles: [{ id: p.id, ip: '192.0.2.99' }] }), { statusCode: 409 })
  delete f.saved[0].array
  await assert.rejects(collectDorado(f), { statusCode: 409 })
  assert.equal(f.clients.length, 0)
})

test('已有核验锁阻止采集，前面已取的锁释放，已有锁不受影响', async () => {
  const f = fixture(2)
  const keys = f.liveVerification.acquireLocks(f.saved[1], 'in-use')
  const before = f.liveVerification.getLocks()
  await assert.rejects(collectDorado(f), { statusCode: 409 })
  assert.equal(f.clients.length, 0)
  assert.deepEqual(f.liveVerification.getLocks(), before)
  f.liveVerification.releaseLocks(keys, 'in-use')
})

test('同名网卡按控制器区分，独立口补充 MAC，聚合成员缺少 LACP 时仍标记所属 bond', async () => {
  const f = fixture(2, (i, step) => [bsp(i), board('25G'), ports,
    ['0x80001 A0-0 nic=eth0', '0x80002 B0-0 nic=eth0', 'ARRAY_NETDEV_LIST',
      'ARRAY_NETDEV\teth0\t02:00:00:00:00:01\t' + (i ? 'bond0\tbond' : '-')].join('\n')][step])
  const { reports } = await collectDorado(f)
  assert.deepEqual(reports.map(r => r.ports.map(p => p.nic)), [['eth0', undefined], [undefined, 'eth0']])
  assert.deepEqual(reports.map(r => r.ports.map(p => p.nicMapping)), [['explicit', undefined], [undefined, 'explicit']])
  assert.equal(reports[0].ports[0].mac, '02:00:00:00:00:01')
  assert.equal(reports[1].ports[1].bond, 'bond0')
  assert.equal(reports[1].ports[1].mac, undefined)
  assert.equal(reports[1].ports[1].lacp, undefined)
})

test('show port 不支持时按本控 sysshowport Name 取 MAC，重读后 ARP 和 ND 分别定位同名网卡并允许逐口复核', async t => {
  const macs = ['02:00:00:00:11:04', '02:00:00:00:22:04']
  const table = ['PortId CARD Slot-Port Name Link_Status', '0x100 NIC A1-0 eth-s4 LINK_UP',
    '0x100 NIC B1-0 eth-s4 LINK_UP', '0x101 NIC A1-1 eth-s5 LINK_UP'].join('\n')
  const f = fixture(2, (i, step) => [bsp(i), 'BoardID: 1\nModel: 25G', table,
    ['ARRAY_PORT_ERROR\t127', 'ARRAY_NETDEV_LIST', 'ARRAY_NETDEV\teth-s4\t' + macs[i] + '\t-',
      'ARRAY_NETDEV\teth-s5\t02:00:00:00:99:00\tbond0\tbond'].join('\n')][step])
  const result = await collectDorado(f)
  for (const c of f.clients) assert.deepEqual(c.requests.map(r => r.command), commands)
  for (const report of result.reports) {
    assert.ok(report.ports.every(p => !Object.hasOwn(p, 'nicCandidate')))
    for (const p of report.ports.filter(p => p.controller !== report.controller)) {
      assert.equal(p.nic, undefined)
      assert.equal(p.mac, undefined)
    }
  }
  const array = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', id: 'd', name: 'Dorado' },
    result, f.profiles).device
  const inventory = parseHostInventory([
    '2: eno1: <BROADCAST,UP,LOWER_UP> mtu 1500 state UP', 'NIC eno1 physical 25000 1',
    '192.0.2.81 dev eno1 lladdr ' + macs[1] + ' REACHABLE',
    '3: eno2: <BROADCAST,UP,LOWER_UP> mtu 1500 state UP', 'NIC eno2 physical 25000 1',
    '2001:db8::82 dev eno2 lladdr ' + macs[0] + ' REACHABLE',
  ].join('\n'))
  const host = mergeHost({ kind: 'host', id: 'h', name: 'Linux', ports: [] },
    { ...inventory, collectedAt: result.collectedAt }, { id: f.saved[0].id, ip: f.saved[0].host.ip }).device
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-dorado-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new ManualTopologyStore(path.join(dir, 'devices.json'))
  await store.save({ revision: 0, devices: [host, array], networks: [] })
  const saved = await store.read()
  const port = slot => saved.devices[1].ports.find(p => p.observed.slotPort === slot)
  for (const [i, slot] of ['A1-0', 'B1-0'].entries()) {
    const { nic, nicMapping, mac } = port(slot).observed
    assert.deepEqual([nic, nicMapping, mac], ['eth-s4', 'sysshowport', macs[i]])
  }
  assert.equal(port('A1-1').observed.bond, 'bond0')
  assert.equal(port('A1-1').observed.mac, undefined)
  const rows = findDirectPeers(saved.devices)
  assert.deepEqual(rows.map(row => row.b?.portId), [port('B1-0').id, port('A1-0').id])
  assert.ok(rows.every(row => row.source === 'arp' && row.status === 'candidate' && row.canProbe))
  const decisions = probeInventory(saved.devices, rows, [], false, probePolicy(saved, f.saved))
  assert.equal(decisions.filter(p => p.canSend).length, 2)
  assert.deepEqual(decisions.filter(p => p.canListen).map(p => p.slotPort), ['A1-0', 'B1-0'])

  // A rescan must neither reuse B's old address nor match A's now-shared address.
  macs[1] = macs[0]
  const refreshed = mergeDorado(saved.devices[1], await collectDorado(f), f.profiles).device
  const repeated = findDirectPeers([saved.devices[0], refreshed])
  assert.deepEqual(repeated.map(row => row.status), ['unresolved', 'unresolved'])
  assert.ok(repeated.every(row => !row.b))
})

test('同控共享 MAC 不作为唯一邻居依据，表内自带 MAC 或远控带回相同地址也不能绕过', async () => {
  const mac = '02:00:00:00:11:04'
  for (const rows of ['1 A0-0 eth-s4 LINK_UP -', '1 A0-0 eth-s4 LINK_UP ' + mac,
    '1 A0-0 eth-s4 LINK_UP ' + mac + '\n2 A0-1 - LINK_UP ' + mac]) {
    const f = fixture(2, (i, step) => [bsp(i), board('25G'),
      'PortId Slot-Port Name Link_Status MAC\n' + (i ? '1 A0-0 eth-s4 LINK_UP ' + mac : rows),
      ['ARRAY_PORT_ERROR\t127', 'ARRAY_NETDEV_LIST', 'ARRAY_NETDEV\teth-s4\t' + mac + '\t-',
        'ARRAY_NETDEV\teth-s5\t' + mac + '\t-'].join('\n')][step])
    const result = await collectDorado(f)
    const { device } = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', id: 'd', name: 'Dorado' },
      result, f.profiles)
    assert.equal(device.ports[0].observed.nic, 'eth-s4')
    assert.ok(device.ports.every(p => !p.observed.mac))
  }
})

test('Name 与独立口实际 MAC 冲突时，原始 MAC 也不能流入邻居索引', async () => {
  const f = fixture(1, (_, step) => [bsp(0), board('25G'),
    'PortId Slot-Port Name Link_Status MAC\n1 A0-0 eth-s4 LINK_UP 02:00:00:00:11:04',
    'ARRAY_PORT_ERROR\t127\nARRAY_NETDEV_LIST\nARRAY_NETDEV\teth-s4\t02:00:00:00:11:05\t-'][step])
  const { device } = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', id: 'd', name: 'Dorado' },
    await collectDorado(f), f.profiles)
  const [p] = device.ports
  assert.equal(p.observed.nicMapping, 'conflict')
  assert.equal(p.observed.nic, undefined)
  assert.equal(p.observed.mac, undefined)
})

test('可选网口采集失败时原有卡件和链路仍可用，不回传命令或诊断原文', async () => {
  const f = fixture(1, (_, step) => [bsp(0), board('25G'), ports, { success: false, stderr: password }][step])
  const data = await collectDorado(f)
  assert.equal(data.reports[0].ports[0].link, 'up')
  assert.equal(data.reports[0].ports[0].nicMapping, 'failed')
  assert.equal(data.reports[0].boards[0].model, '25G')
  assert.match(data.warnings.join(), /物理网口与 Bond4 信息/)
  assert.doesNotMatch(JSON.stringify(data), /mock-private-credential|ARRAY_NETDEV|_path/)
})

test('控制器不明时跳过，重复指向同一控时不混用。单条命令超时仍返回另一条结果', async () => {
  let peak = 0
  const f = fixture(4, (i, step) => {
    peak = Math.max(peak, f.clients.filter(client => !client.closed).length)
    if (step === 0) return ['Slot ID is 9', bsp(2), bsp(2), bsp(3)][i]
    if (step === 1) return i === 3 ? { success: false, timed_out: true, error: password } : board('TOE')
    return 'portid: 0x80005 slot-port: D0-0 link_status: NOT_KNOWN'
  })
  const messages = []
  const result = await collectDorado({ ...f, progress: (_, text) => messages.push(text) })
  assert.ok(messages.includes('连接 1 · 确认控制器归属，未识别到有效数据'))
  assert.ok(messages.includes('D 控 · 读取卡件信息超时'))
  assert.doesNotMatch(JSON.stringify([messages, result.warnings]), commandText)
  assert.ok(peak <= 2)
  assert.deepEqual(result.reports.map(r => r.controller), ['D'])
  assert.equal(result.reports[0].boards, null)
  assert.equal(result.reports[0].ports[0].link, 'unknown')
  assert.equal(f.clients.find(c => c.i === 0).requests.length, 1)
  for (const c of f.clients) {
    assert.equal(c.closed, true)
    assert.ok(c.requests.every(r => r.guard && r.timeoutMs > 0 && r.timeoutMs <= 15000))
  }
  for (const pattern of [/未识别/, /C 控/, /超时/, /link_status/]) assert.match(result.warnings.join(), pattern)
  assert.doesNotMatch(JSON.stringify(result), /mock-private-credential/)
  assert.deepEqual(f.liveVerification.getLocks(), {})
})

test('全失败时不生成空快照，错误脱敏且释放连接、核验锁', async () => {
  const f = fixture(2, (i, step) => {
    if (i === 1) throw new Error(password)
    return step === 0 ? bsp(0) : password
  })
  await assert.rejects(collectDorado(f), e => {
    assert.match(e.message, /A 控.*读取卡件信息.*未识别到有效数据/)
    assert.doesNotMatch(e.message, commandText)
    return e.statusCode === 502 && !e.message.includes(password)
  })
  assert.ok(f.clients.every(c => c.closed))
  assert.deepEqual(f.liveVerification.getLocks(), {})
})

test('中途取消后不启动新的 SSH 命令或连接', async () => {
  const stop = new AbortController()
  const f = fixture(4, () => { stop.abort(); return bsp(0) })
  await assert.rejects(collectDorado({ ...f, signal: stop.signal }), { name: 'AbortError' })
  assert.ok(f.clients.length <= 2)
  assert.ok(f.clients.every(c => c.closed && c.requests.length <= 1))
  assert.deepEqual(f.liveVerification.getLocks(), {})
})

test('本控同一位置给出两个 PortId 时，异控不能将被剔除的位置重新补回', async () => {
  for (const good of ['', '1 A1-0 LINK_UP -\n']) {
    const f = fixture(2, (i, step) => [bsp(i), board('25G'),
      'PortId Slot-Port Link_Status MAC\n' + (i ? '2 A1-1 LINK_UP 02:00:00:00:01:02' :
        good + '2 A1-1 LINK_UP -\n3 A1-1 LINK_UP -'), { success: false }][step])
    const data = JSON.parse(JSON.stringify(await collectDorado(f)))
    const { device } = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', id: 'd', name: 'Dorado' },
      data, f.profiles)
    assert.deepEqual(device.ports.map(p => p.observed?.slotPort), good ? ['A1-0'] : [])
    assert.equal(device.discovery.portCoverageIncomplete, true)
  }
})

test('双控不同的未识别状态不能借用异控 MAC', async () => {
  const f = fixture(2, (i, step) => [bsp(i), board('25G'),
    'PortId Slot-Port Link_Status MAC\n1 A1-0 ' + (i ? 'FAULT 02:00:00:00:01:02' : 'NEGOTIATING -'),
    { success: false }][step])
  const { device } = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', id: 'd', name: 'Dorado' },
    JSON.parse(JSON.stringify(await collectDorado(f))), f.profiles)
  assert.equal(device.ports[0].observed.mac, undefined)
  assert.equal(device.ports[0].observed.linkStatus, 'NEGOTIATING')
})

test('双控端口身份矛盾时不借用异控 MAC 认线，身份相同才可补充', async () => {
  const mac = '02:00:00:00:01:02'
  for (const [remote, agrees] of [['2 A1-0 LINK_DOWN', false], ['1 A1-0 LINK_DOWN', false],
    ['2 A1-0 LINK_UP', false], ['1 A1-0 LINK_UP', true]]) {
    const f = fixture(2, (i, step) => [bsp(i), board('25G'),
      'PortId Slot-Port Link_Status MAC\n' + (i ? remote + ' ' + mac : '1 A1-0 LINK_UP -'),
      { success: false }][step])
    const result = JSON.parse(JSON.stringify(await collectDorado(f)))
    const { device, warnings } = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', id: 'd', name: 'Dorado' },
      result, f.profiles)
    const { collectedAt } = result
    const host = { id: 'h', name: 'Linux', kind: 'host', hostDiscovery: { collectedAt },
      ports: [{ id: 'p', name: 'eth0', link: 'up', hostObserved: { name: 'eth0', kind: 'physical',
        collectedAt, link: 'up', lldpNeighbor: { portId: mac } } }] }
    const [row] = findDirectPeers([host, device])
    const local = device.ports[0]
    assert.equal(local.observed.portId, '1')
    assert.equal(local.link, 'up')
    if (!agrees) assert.match(warnings.join(''), /A1-0.*本控/)
    assert.deepEqual([local.observed.mac, row.status], agrees ? [mac, 'matched'] : [undefined, 'unresolved'], remote)
  }
})
