import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { parseHostInventory } from '../src/execution/host-collect.js'
import { mergeHost } from '../src/host-discovery.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { findDirectPeers, findSwitchPeers } from '../src/switch-peers.js'
import { selectedWires } from '../src/switch-peer-view.js'
import { socketKey } from '../src/manual-wiring.js'
import { displayPortLink } from '../src/dorado-editor.js'

const collectedAt = '2026-12-26T01:00:00.000Z'
const failedAt = '2026-12-26T01:30:00.000Z'
const mac = i => '02:aa:bb:cc:dd:0' + i
const peer = i => ({ chassisId: '02:02:03:04:05:06', systemName: 'Dorado', portId: 'A0-' + i })
function crossed() {
  const ports = [0, 1].map(i => ({ portId: '0xA' + i, index: i, slotPort: 'A0-' + i,
    controller: 'A', boardId: 0, linkStatus: 'LINK_UP', mac: mac(i) }))
  const boards = [{ boardId: 0, model: '25G RoCE', runningState: 'RUNNING', healthState: 'NORMAL' }]
  let id = 0
  const array = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', name: 'Dorado', id: 'd' },
    { collectedAt, reports: [{ controller: 'A', profileId: 'd1', boards, ports }] },
    [{ id: 'd1', ip: '192.0.2.1' }], () => 'd' + id++).device
  const stdout = [0, 1].flatMap(i => [
    (i+1) + ': ens2f' + i + ': <BROADCAST,UP,LOWER_UP> mtu 9000 state UP',
    'NIC ens2f' + i + ' physical 25000 1',
    'NEIGH dev ens2f' + i + ' lladdr ' + mac(1-i) + ' REACHABLE',
  ]).join('\n')
  const host = mergeHost({ id: 'h', kind: 'host', name: 'H', ports: [] },
    { collectedAt, ...parseHostInventory(stdout) }, { id: 'h1', ip: '192.0.2.2' }, () => 'p'+id++).device
  return [host, array]
}
const all = rows => selectedWires(rows, new Set(rows.map(r => socketKey(r.a))), [])

async function topology(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-direct-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new ManualTopologyStore(path.join(dir, 'devices.json'))
}

test('无交换机和 LLDP，按各物理口的已有邻居识别交叉接线，保存后保持一一对应', async t => {
  const db = await topology(t)
  const data = await db.save({ devices: crossed(), networks: [], revision: 0 })
  const links = findDirectPeers(data.devices)
  assert.deepEqual(links.map(r => r.status), ['matched', 'matched'])
  assert.deepEqual(selectedWires(links, new Set(), []), [])
  assert.deepEqual(links.map(r => r.b.portId), data.devices[1].ports.map(p => p.id).reverse())
  const plan = { id: 'direct', name: '交叉', deviceIds: ['h', 'd'], links: all(links) }
  const saved = await db.save({ ...data, networks: [plan] })
  assert.deepEqual(findDirectPeers(saved.devices, plan.links).map(r => r.status), ['existing', 'existing'])
  saved.devices[1].discovery.failedAt = failedAt
  const failed = await db.save(saved)
  assert.equal(failed.devices[1].discovery.failedAt, failedAt)
  assert.equal(displayPortLink(failed.devices[1], failed.devices[1].ports[0]), 'unknown')
  assert.deepEqual(all(findDirectPeers(failed.devices)), [])
  assert.deepEqual(failed.networks[0].links, plan.links)
})

test('直连 LLDP 需对准阵列物理口，未知交换机、Down 口和原有接线冲突时不套用 MAC', () => {
  const [h, d] = crossed()
  h.ports[0].hostObserved.lldpNeighbor = peer(1)
  h.ports[1].hostObserved.lldpNeighbor = { ...peer(0), systemName: 'other', portId: '100GE1/0/1' }
  const rows = () => findDirectPeers([h, d])
  assert.deepEqual(rows().map(r => r.status), ['matched', 'unresolved'])
  assert.equal(rows()[0].b.portId, d.ports[1].id)
  assert.equal(all(findDirectPeers([h, d], [{ a: rows()[0].a, b: { deviceId: 'd', portId: d.ports[0].id } }])).length, 0)
  d.ports[1].link = 'down'
  assert.equal(rows()[0].status, 'conflict')
  assert.deepEqual(all(rows()), [])
  assert.deepEqual(findDirectPeers([h, d, { kind: 'switch' }]), [])
})

test('只有 UP、共用 MAC、bond、两个主机口争同一个阵列口时不猜线', () => {
  for (const change of [
    h => h.ports.forEach(p => delete p.hostObserved.neighborMac),
    (h, d) => { d.ports[1].observed.mac = mac(0) },
    h => h.ports.forEach(p => { p.hostObserved.bond = 'bond0' }),
    h => { h.ports[1].hostObserved.neighborMac = mac(1) },
    h => { h.hostDiscovery.failedAt = failedAt },
    h => { h.hostDiscovery.collectedAt = failedAt },
    (h, d) => { d.discovery.collectedAt = failedAt },
  ]) {
    const devices = crossed()
    change(...devices)
    assert.deepEqual(all(findDirectPeers(devices)), [])
  }
})

function bonded() {
  const [host, array] = crossed()
  // Member numbers and NIC names intentionally differ from panel indices.
  // Each bond shares one MAC and the two systems use different bond names.
  for (const i of [0, 1]) {
    const nic = host.ports[i].hostObserved
    nic.currentMac = mac(7)
    nic.bond = 'bond0'
    nic.lacp = { bond: nic.bond, actorSystem: mac(7), actorPort: 21 + i, partnerSystem: mac(8), partnerPort: 62 - i }
    const port = array.ports[i].observed
    port.nic = 'eth' + (5 + i)
    port.mac = mac(8)
    port.bond = 'bond3'
    port.lacp = { bond: port.bond, actorSystem: mac(8), actorPort: 61 + i, partnerSystem: mac(7), partnerPort: 22 - i }
  }
  return [host, array]
}

test('Bond4 使用双端系统和成员端口号，保存重读后同 MAC 的成员依旧按交叉关系识别', async t => {
  const db = await topology(t)
  const devices = bonded()
  await db.save({ devices, networks: [], revision: 0 })
  const saved = await db.read()
  const [host, array] = saved.devices
  assert.equal(host.ports[0].hostObserved.neighborMac, undefined)
  for (const i of [0, 1]) {
    assert.deepEqual(host.ports[i].hostObserved.lacp, devices[0].ports[i].hostObserved.lacp)
    assert.deepEqual(array.ports[i].observed.lacp, devices[1].ports[i].observed.lacp)
    assert.equal(array.ports[i].observed.nic, 'eth' + (5 + i))
  }
  const rows = findDirectPeers([array, host])
  assert.deepEqual(rows.map(r => r.status), ['matched', 'matched'])
  assert.ok(rows.every(r => r.evidence.includes('LACP') && !r.canProbe))
  assert.deepEqual(rows.map(r => r.b.portId), [array.ports[1].id, array.ports[0].id])
  const plan = { id: 'direct', name: 'Bond4', deviceIds: ['h', 'd'], links: all(rows) }
  await db.save({ ...saved, networks: [plan] })
  const read = await db.read()
  assert.deepEqual(findDirectPeers(read.devices, read.networks[0].links).map(r => r.status), ['existing', 'existing'])
})

test('LACP 反向成员号、系统 MAC 或 LLDP 矛盾只阻断异常线，成员标识重复时不抢占端口', () => {
  for (const change of [
    (h, d) => { d.ports[1].observed.lacp.partnerPort = 51 },
    (h, d) => { d.ports[1].observed.lacp.partnerSystem = mac(9) },
    h => { h.ports[0].hostObserved.lldpNeighbor = peer(0) },
  ]) {
    const devices = bonded()
    change(...devices)
    const rows = findDirectPeers(devices)
    assert.deepEqual(rows.map(r => r.status), ['conflict', 'matched'])
    assert.equal(all(rows).length, 1)
    assert.equal(all(rows)[0].b.portId, devices[1].ports[0].id)
  }
  const [host, array] = bonded()
  array.ports[0].observed.lacp.actorPort = array.ports[1].observed.lacp.actorPort
  assert.deepEqual(all(findDirectPeers([host, array])), [])
})

test('主机 LACP 成员标识重复，即便阵列两个不同端口分别反查命中，也不确认任一成员', () => {
  const [host, array] = bonded()
  const member = host.ports[0].hostObserved.lacp.actorPort
  host.ports[1].hostObserved.lacp.actorPort = member
  array.ports[0].observed.lacp.partnerPort = member
  const rows = findDirectPeers([host, array])
  assert.deepEqual(rows.map(row => row.status), ['conflict', 'conflict'])
  assert.deepEqual(all(rows), [])
})

test('直连唯一 MAC 可确认，有交换机仅作候选，阵列聚合成员即使 MAC 独有也不单凭 MAC 确认', () => {
  const [host, array] = crossed()
  assert.deepEqual(findDirectPeers([host, array]).map(r => r.status), ['matched', 'matched'])
  const sw = {
    id: 's', kind: 'switch', name: 'CE', switchDiscovery: { collectedAt },
    ports: [{ id: 'sw1', name: '25GE1/0/1', link: 'up', switchObserved: { collectedAt, link: 'up', macs: [mac(1)] } }],
  }
  assert.deepEqual(findDirectPeers([sw, host, array]), [])
  const [row] = findSwitchPeers([sw, host, array])
  assert.equal(row.status, 'candidate')
  assert.equal(row.b.portId, array.ports[1].id)
  array.ports[1].observed.bond = 'bond3'
  assert.deepEqual(findDirectPeers([host, array]).map(r => r.status), ['unresolved', 'matched'])
})

test('二层探测只补充无被动证据的端口，必须两轮命中同一有效阵列网口，不覆盖原有接线', () => {
  const devices = bonded()
  const [host, array] = devices
  const a = { deviceId: host.id, portId: host.ports[0].id }
  const b = { deviceId: array.id, portId: array.ports[1].id }
  const rows = (rounds, links = []) => findDirectPeers(devices, links, [{ a, b, rounds }])
  assert.match(rows([7, 13])[0].evidence, /LACP/)
  delete host.ports[0].hostObserved.lacp
  const missing = rows([7])[0]
  assert.equal(missing.canProbe, true)
  assert.equal(missing.status, 'unresolved')
  assert.equal(rows([7, 12])[0].status, 'unresolved')
  const sampled = rows([7, 13])[0]
  assert.equal(sampled.status, 'matched')
  assert.deepEqual(sampled.b, b)
  assert.equal(rows([7, 13], [{ a, b }])[0].canProbe, undefined)
  const profile = host.hostDiscovery.profile
  delete host.hostDiscovery.profile
  assert.equal(rows([7, 13])[0].canProbe, undefined)
  assert.equal(rows([7, 13])[0].status, 'unresolved')
  host.hostDiscovery.profile = profile
  delete array.ports[1].observed.nic
  assert.equal(rows([7, 13])[0].status, 'unresolved')
})
