import test from 'node:test'
import assert from 'node:assert/strict'
import { arrayNicsCommand, arrayNicInventory } from '../src/execution/array-nics.js'
import { collectDorado } from '../src/execution/dorado-collect.js'
import { probeDirect, probePolicy, sendCommand } from '../src/execution/direct-probe.js'
import { livePortAccess, managementCommand } from '../src/execution/direct-probe-policy.js'
import { topologySnapshot } from '../src/execution/manual-topology.js'
import { WireHistory } from '../src/execution/wire-history.js'
import { verificationNetworks } from '../src/execution/verification-networks.js'
import { counterCommand } from '../src/execution/port-counters.js'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { findDirectPeers } from '../src/switch-peers.js'
import { probeInventory } from '../src/probe-inventory.js'

const mac = '02:00:00:00:11:04'
const netdev = (name, type) => 'ARRAY_NETDEV\teth-s4\t' + mac + '\t' + name + '\t' + type
const header = 'ARRAY_PORT_ERROR\t127\nARRAY_NETDEV_LIST\n'
const table = 'PortId CARD Slot-Port Name Link_Status\n0x100 NIC A1-0 eth-s4 LINK_UP'
const vrf = 'vrf-srv'
const ip = '192.0.2.21'
const route = (via, extra = '') => [
  'PROBE_ROUTE 192.0.2.99 dev ' + via, 'PROBE_SSH ' + ip,
  'PROBE_VRF eth-s4 ' + mac + ' ' + vrf, extra, 'PROBE_END',
].join('\n')

test('由内核类型区分 VRF 和 Bond，设备名称、悬空 master、矛盾的 LACP 记录都不能替代类型', () => {
  const port = { controller: 'A', portId: '1', slotPort: 'A1-0', mac }
  const read = (name, type, extra = '') => arrayNicInventory('A', [port], header + netdev(name, type) + extra)
  assert.equal(read('bond0', 'vrf').nics.get('A1-0'), 'eth-s4')
  assert.equal(read('red', 'vrf').vrfs.get('eth-s4'), 'red')
  assert.equal(read(vrf, 'bond').masters.get('eth-s4'), vrf)
  assert.equal(read(vrf, 'bond').mapping.get('A1-0'), 'bond')
  for (const type of ['bridge', 'unknown', '']) {
    const inv = read('br0', type)
    assert.equal(inv.masters.size, 0)
    assert.equal(inv.nics.size, 0)
    assert.equal(inv.mapping.get('A1-0'), 'master')
  }
  assert.equal(read(vrf, 'vrf', '\nLACP\tagg7\tSlave Interface: eth-s4').nics.size, 0)
})

test('仅阵列可以监听 VRF 物理从口，管理路径、受保护地址、白名单和归属变化仍会阻止监听', () => {
  const row = { nic: 'eth-s4', vrf, mac }
  const access = (via, extra, options) => livePortAccess(route(via, extra), { ip, ...options }, { array: true })
  assert.equal(access('mgmt0')(row).allowed, true)
  assert.equal(access('mgmt0')({ ...row, vrf: 'red' }).allowed, false)
  assert.equal(access('mgmt0')({ ...row, vrf: undefined }).allowed, false)
  assert.equal(access('mgmt0')({ ...row, mac: '02:00:00:00:11:05' }).allowed, false)
  assert.equal(livePortAccess(route('mgmt0'), { ip })({ name: row.nic }).allowed, false)
  for (const via of [row.nic, vrf]) assert.equal(access(via)(row).allowed, false)
  assert.equal(access('mgmt0', '3: vrf-srv inet ' + ip + '/24')(row).allowed, false)
  assert.equal(access('mgmt0', '', { protected: { mgmt_nics: [vrf] } })(row).allowed, false)
  assert.equal(access('mgmt0', '', { test_resources: { data_nics: ['eth9'] } })(row).allowed, false)
})

async function lab(withMac, scanRows = '', checkRows = scanRows) {
  const profiles = [{ id: 'array1', ip }]
  const records = [{ id: 'array1', array: { ip, username: 'test', port: 22 } },
    { id: 'host1', host: { ip: '192.0.2.10', username: 'test', port: 22 } }]
  const hostNic = { name: 'enp4s0', kind: 'physical', link: 'up', ips: [], speedMbps: 25000,
    bdf: '0000:04:00.0', currentMac: '02:00:00:00:22:04', neighborMac: mac }
  const state = { master: netdev(vrf, 'vrf'), via: 'mgmt0', sent: [] }
  let collecting = true
  const outputs = withMac ? table.replace('Link_Status', 'Link_Status MAC') + ' ' + mac : table
  let count = 10
  const ssh = {
    resolve: async alias => ({ host: alias.endsWith('/array') ? ip : records[1].host.ip, user: 'test', port: 22 }),
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    async exec(alias, command) {
      const array = alias.endsWith('/array')
      const ok = stdout => ({ success: true, stdout })
      if (command === 'head -n 16 /proc/osp/bsp') return ok('Slot ID is 0')
      if (command === 'anytest intfboardallinfo') return ok('BoardID: 1\nModel: 4x25G RoCE')
      if (command === 'anytest sysshowport') return ok(outputs + (collecting ? scanRows : checkRows))
      if (command.startsWith(arrayNicsCommand)) return ok(header + state.master)
      if (command === managementCommand) return ok(array ? route(state.via) :
        'PROBE_ROUTE 192.0.2.99 dev mgmt0\nPROBE_SSH 192.0.2.10\nPROBE_PHY enp4s0 ' + hostNic.currentMac + '\nPROBE_END')
      const nic = array ? 'eth-s4' : 'enp4s0'
      if (command === counterCommand([nic])) return ok('PORT_COUNTERS\t' + nic + '\n' +
        (array ? 'rx' : 'tx') + '_broadcast_phy: ' + count + '\nPORT_COUNTERS_END\n')
      for (const n of [7, 13]) if (!array && command === sendCommand(hostNic, n)) {
        count += n
        state.sent.push(n)
        return ok('PANGEA_SENT ' + n)
      }
      assert.fail('Unexpected fixture command')
    },
  }
  const environments = { list: async () => records }
  const liveVerification = { acquireLocks: () => [], releaseLocks() {} }
  const result = await collectDorado({ profiles, environments, ssh, liveVerification })
  const draft = { ...doradoDevice('5000-v6-nvme'), id: 'd', name: 'Dorado', kind: 'array' }
  collecting = false
  const device = mergeDorado(draft, JSON.parse(JSON.stringify(result)), profiles).device
  const saved = topologySnapshot({ revision: 1, devices: [device], networks: [] }).devices[0]
  const host = { kind: 'host', id: 'h', name: 'Linux', hostDiscovery: { collectedAt: result.collectedAt,
    profile: { id: 'host1', ip: records[1].host.ip } }, ports: [{ id: 'p', name: hostNic.name, link: 'up',
      hostObserved: { ...hostNic, collectedAt: result.collectedAt } }] }
  const snapshot = { revision: 1, devices: [host, saved] }
  liveVerification.topology = { read: async () => snapshot }
  const run = () => probeDirect({ input: { revision: 1, deviceIds: ['h', 'd'], hostId: 'h', portIds: ['p'] },
    liveVerification, environments, ssh })
  return { state, run, saved, snapshot, records }
}

test('show port 不支持时，VRF 从口保留唯一 MAC 和 ARP/ND 候选，重读后通过逐口计数复核', async () => {
  for (const withMac of [false, true]) {
    const { snapshot, saved, records } = await lab(withMac)
    const port = saved.ports[0]
    assert.equal(port.observed.vrf, vrf)
    assert.equal(port.observed.bond, undefined)
    assert.equal(port.observed.mac, mac)
    const rows = findDirectPeers(snapshot.devices)
    assert.equal(rows[0].status, 'candidate')
    assert.equal(rows[0].b.portId, port.id)
    const decisions = probeInventory(snapshot.devices, rows, [], false, probePolicy(snapshot, records))
    assert.deepEqual(decisions.filter(p => p.canListen).map(p => p.slotPort), ['A1-0'])
  }
  const { run, saved, state } = await lab(false)
  const reply = await run()
  assert.deepEqual(state.sent, [7, 13])
  assert.deepEqual(reply.measurements[0].b, { deviceId: 'd', portId: saved.ports[0].id })
  assert.deepEqual(reply.coverage, { expected: 1, listening: 1, complete: true })
})

test('执行前 VRF 改名、切换成 Bond、上层类型未知或成为管理路径，均在发包前停止', async () => {
  const { state, run } = await lab(false)
  for (const master of [netdev('red', 'vrf'), netdev(vrf, 'bond'), netdev('br0', 'unknown')]) {
    state.master = master
    await assert.rejects(run, /端口映射已变化/)
  }
  state.master = netdev(vrf, 'vrf')
  state.via = vrf
  await assert.rejects(run, /没有已映射且可用/)
  assert.deepEqual(state.sent, [])
})

const disputed = '\n2 NIC A1-1 eth1 LINK_UP\n3 NIC A1-1 eth2 LINK_UP'
for (const [when, repeat] of [['变成未知', '\n2 NIC A1-1 eth1 NEGOTIATING'], ['消失', '']]) {
  test('复核时曾经明确离线的位置' + when + '，不能继续判为完整', async () => {
    const { run, snapshot } = await lab(false, '\n2 NIC A1-1 eth1 LINK_DOWN', repeat)
    const result = await run()
    const [row] = findDirectPeers(snapshot.devices, [], result.measurements)
    assert.deepEqual([result.coverage.complete, row.status, row.incomplete], [false, 'candidate', true])
  })
}

for (const [when, initial, repeat] of [['采集', disputed, ''], ['复核', '', disputed], ['两次', disputed, disputed]]) {
  test(when + '发现在线位置冲突时，唯一可见命中不能升级为已识别接线', async () => {
    const { run, snapshot, records } = await lab(false, initial, repeat)
    const result = await run()
    const [row] = findDirectPeers(snapshot.devices, [], result.measurements)
    assert.deepEqual([result.coverage.complete, row.status, row.incomplete], [false, 'candidate', true])
    assert.equal(result.coverage.listening, 1)
    const history = new WireHistory()
    const deviceIds = ['h', 'd']
    history.record({ action: 'probe_direct', revision: snapshot.revision, deviceIds }, result)
    const plan = { id: 'n', name: '直连', deviceIds, links: [{ a: row.a, b: row.b }] }
    const projected = history.project({ ...snapshot, networks: [plan] }, snapshot)
    const [choice] = verificationNetworks(projected, records)
    assert.equal(choice.links[0].evidence.strength, 'candidate')
  })
}

test('明确空口、DOWN 和仅按型号补出的插口不会让完整监听降级', async () => {
  const { run, snapshot } = await lab(false, '\n- NIC A1-1 - EMPTY\n- NIC A1-2 - LINK_DOWN')
  const result = await run()
  assert.deepEqual(result.coverage, { expected: 1, listening: 1, complete: true })
  assert.equal(findDirectPeers(snapshot.devices, [], result.measurements)[0].status, 'matched')
})
