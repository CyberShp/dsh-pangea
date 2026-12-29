import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { verificationNetworks } from '../src/execution/verification-networks.js'
import { parseHostInventory } from '../src/execution/host-collect.js'
import { mergeHost } from '../src/host-discovery.js'
import { manualSwitchPorts, mergeSwitch } from '../src/switch-discovery.js'
import { findSwitchPeers } from '../src/switch-peers.js'
import { selectedWires } from '../src/switch-peer-view.js'
import { displayPortLink } from '../src/dorado-editor.js'
import { wiringImage } from '../src/network-review.js'
import { inventoryChanges } from '../src/network-review.js'

const stamp = '2026-12-26T04:00:00.000Z'
const profile = { id: 'ce', ip: '192.0.2.12', password: 'not-in-output' }
const local = { systemName: 'CE01', chassisId: '0200-0000-0001' }
const hostText = [
  'HOSTNAME\tlab-01',
  '2: ens2f0: <BROADCAST,UP,LOWER_UP> mtu 9000 state UP link/ether 02:00:00:00:01:01',
  'NIC ens2f0 physical 25000 1',
  'lldp.ens2f0.via=LLDP', 'lldp.ens2f0.chassis.mac=02:00:00:00:00:01',
  'lldp.ens2f0.chassis.name=CE01', 'lldp.ens2f0.port.local=712',
].join('\n')
const host = mergeHost({ id: 'h', kind: 'host', name: 'H', ports: [] },
  { ...parseHostInventory(hostText), collectedAt: stamp }, { id: 'h1', ip: '192.0.2.11' }, () => 'hp').device
const array = { id: 'a', name: 'D', kind: 'array', ports: [
  { id: 'ap', name: 'A.IOM0.P0', link: 'up', peerMac: '0200-0000-0002', peerPortId: 'storage-01' },
] }
const manual = { id: 's', name: 'S', kind: 'switch', ports: [
  { id: 'sp', name: 'XGE1/0/1', link: 'unknown' }, { id: 'sa', name: '10GE1/0/2', link: 'unknown' },
] }
const rows = [
  { name: '10GE1/0/1', link: 'up', localPortId: '712' },
  { name: '10GE1/0/2', link: 'up', macs: ['02:00:00:00:00:02'] },
]
const sw = mergeSwitch(manual, { collectedAt: stamp, ports: rows, local }, profile).device
const plan = { id: 'network', name: 'n', deviceIds: ['s', 'h', 'a'], links: [
  { a: { deviceId: 's', portId: 'sp' }, b: { deviceId: 'h', portId: 'hp' } },
  { a: { deviceId: 's', portId: 'sa' }, b: { deviceId: 'a', portId: 'ap' } },
] }
async function memory(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-inventory-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new ManualTopologyStore(path.join(dir, 'inventory.json'))
}

test('主机已有邻居缓存与交换机本机 Port ID 反查，动态 MAC 需另选，原接线始终保留', async t => {
  const store = await memory(t)
  await store.save({ devices: [host, sw, array], networks: [], revision: 0 })
  const data = await store.read()
  assert.doesNotMatch(JSON.stringify(data), /not-in-output/)
  assert.equal(data.devices[0].hostDiscovery.system.hostname, 'lab-01')
  assert.equal(data.devices[0].ports[0].hostObserved.currentMac, '02:00:00:00:01:01')
  assert.deepEqual(data.devices[1].switchDiscovery.local, local)
  assert.equal(data.devices[1].ports[0].name, 'XGE1/0/1')
  const peers = findSwitchPeers(data.devices, [])
  assert.deepEqual(peers.map(p => p.status), ['matched', 'candidate'])
  assert.match(peers[0].evidence, /主机 LLDP 缓存/)
  const both = new Set(['s/sp','s/sa'])
  assert.deepEqual(selectedWires(peers, both, []), plan.links)
  assert.deepEqual(selectedWires(peers, new Set(['s/sp']), []), plan.links.slice(0, 1))
  assert.deepEqual(selectedWires(peers, both, [plan.links[0]]), [plan.links[1]])
  const wired = await store.save({ ...data, networks: [plan] })
  assert.deepEqual(findSwitchPeers(wired.devices, wired.networks[0].links).map(p => p.status), ['existing', 'existing'])
  const network = verificationNetworks(wired, [])[0]
  assert.equal(network.links[0].a.link_status, 'LINK_UP')
  assert.equal(network.links[0].a.collected_at, stamp)
  assert.ok(!network.links[0].a.manual_link)
  assert.doesNotMatch(JSON.stringify(network), /0200-0000-0001|CE01|lldpNeighbor|peerMac/)
  assert.doesNotMatch(wiringImage('demo', wired.devices, plan.links), /CE01|0200-0000|192\.0\.2\.12/)
})
test('重采缺失、采集失败、切回手动均不沿用历史状态或改写已接线端口', async t => {
  const store = await memory(t)
  let data = await store.save({ devices: [host, sw, array], networks: [plan], revision: 0 })
  const scanned = mergeSwitch(sw, { collectedAt: '2026-12-26T04:01:00Z', ports: [rows[1]], local }, profile).device
  assert.ok(inventoryChanges(sw, scanned).some(r => r.after === '未采到'))
  const failed = { ...sw, switchDiscovery: { ...sw.switchDiscovery, failedAt: '2026-12-26T04:02:00Z' } }
  const unbound = { ...sw, switchDiscovery: undefined, ports: manualSwitchPorts(sw.ports) }
  for (const next of [scanned, failed, unbound]) {
    data = await store.save({ ...data, devices: [host, next, array] })
    const device = data.devices[1]
    assert.equal(displayPortLink(device, device.ports.find(p => p.id === 'sp')), 'unknown')
    assert.equal(verificationNetworks(data, [])[0].links[0].a.link_status, undefined)
    assert.ok(!findSwitchPeers(data.devices, []).some(r => r.status === 'matched'))
    assert.deepEqual(data.networks[0].links, plan.links)
  }
})

test('交换机刷新对比 PVID、允许 VLAN、聚合组与速率，流量变化不产生配置差异', () => {
  const before = structuredClone(sw)
  const row = before.ports[0].switchObserved
  row.vlan = { type: 'trunk', pvid: 10, allowed: '1 10' }
  row.stats = { speedMbps: 25000, rxPackets: 90 }
  row.trunk = 'Eth-Trunk8'
  const after = structuredClone(before)
  after.switchDiscovery.collectedAt = '2026-12-26T04:02:00Z'
  for (const p of after.ports) p.switchObserved.collectedAt = after.switchDiscovery.collectedAt
  const next = after.ports[0].switchObserved
  next.stats.rxPackets++
  assert.deepEqual(inventoryChanges(before, after), [])
  next.vlan.allowed = '1 10 12'
  next.stats.speedMbps = 10000
  next.trunk = 'Eth-Trunk9'
  const changes = inventoryChanges(before, after)
  assert.deepEqual(changes.map(r => [r.field, r.after]), [['聚合成员', 'Eth-Trunk9'], ['VLAN', 'trunk · PVID 10 · 1 10 12'], ['速率', '10000 Mbps']])
})
