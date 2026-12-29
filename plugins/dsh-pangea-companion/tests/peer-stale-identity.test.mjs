import assert from 'node:assert/strict'
import test from 'node:test'
import { findTopologyPeers } from '../src/switch-peers.js'
import { mergeHost } from '../src/host-discovery.js'

const collectedAt = '2026-12-26T01:00:00Z'
const failedAt = '2026-12-26T01:05:00Z'
const mac = '02:00:00:00:00:01'
const other = '02:00:00:00:00:02'
const neighbor = { chassisId: 'unknown', portId: '0200-0000-0001' }
const host = id => ({ id, name: id, kind: 'host', hostDiscovery: { collectedAt },
  ports: [{ id: 'p', name: 'eth1', link: 'up', hostObserved: { collectedAt, name: 'eth1', link: 'up', permanentMac: mac } }] })
const array = id => ({ id, name: id, kind: 'array', discovery: { collectedAt },
  ports: [{ id: 'p', name: 'A.IOM0.P0', link: 'up', observed: { collectedAt, mac, nic: 'eth5', linkStatus: 'LINK_UP' } }] })
const sw = reading => ({ id: 's', kind: 'switch', switchDiscovery: { collectedAt, profile: { id: 's' } },
  ports: [{ id: 'p', name: 'GE1/0/1', link: 'up', switchObserved: { collectedAt, link: 'up', ...reading } }] })

function unresolved(row) {
  assert.equal(row.status, 'unresolved')
  assert.equal(row.b, undefined)
}

test('主机刷新失败时，共用的当前或永久 MAC 不能变成另一台主机的唯一 LLDP 或动态表证据', () => {
  for (const field of ['permanentMac', 'currentMac', 'peerMac']) {
    const first = host('h1'), second = host('h2')
    const port = second.ports[0]
    delete port.hostObserved.permanentMac
    if (field === 'peerMac') port.peerMac = mac
    else port.hostObserved[field] = mac
    const read = reading => findTopologyPeers([sw(reading), first, second])[0]
    unresolved(read({ neighbors: [neighbor] }))
    second.hostDiscovery.failedAt = failedAt
    unresolved(read({ neighbors: [neighbor] }))
    unresolved(read({ neighbors: [{ chassisId: mac, portId: 'eth1' }] }))
    unresolved(read({ macs: [mac] }))
    delete second.hostDiscovery.failedAt
    if (field === 'peerMac') port.peerMac = other
    else port.hostObserved[field] = other
    assert.deepEqual(read({ neighbors: [neighbor] }).b, { deviceId: 'h1', portId: 'p' })
  }
})

test('刷新只漏采同 MAC 的一口时，LLDP 和动态表保留歧义，新鲜的非共享标识仍能认线', () => {
  const first = host('h1'), second = host('h2')
  const scan = (device, at, interfaces) => mergeHost(device, { collectedAt: at, interfaces },
    { id: 'h2', ip: '192.0.2.2' }, () => 'q').device
  const fresh = { name: 'eth2', kind: 'physical', link: 'up', permanentMac: other }
  const partial = scan(second, failedAt, [fresh])
  assert.equal(partial.ports[0].link, 'unknown')
  const read = (reading, d = partial) => findTopologyPeers([sw(reading), first, d])[0]
  unresolved(read({ neighbors: [neighbor] }, second))
  unresolved(read({ neighbors: [neighbor] }))
  unresolved(read({ macs: [mac] }))
  assert.deepEqual(read({ neighbors: [{ portId: other }] }).b, { deviceId: 'h2', portId: 'q' })
  const full = scan(partial, '2026-12-26T01:10:00Z', [fresh,
    { name: 'eth1', kind: 'physical', link: 'up', permanentMac: mac }])
  unresolved(read({ neighbors: [neighbor] }, full))
  const another = array('a')
  another.discovery.collectedAt = failedAt
  unresolved(read({ neighbors: [neighbor] }, another))
})

test('混合组网中一台阵列失联不能让主机 LLDP 自动认定另一台直连，也不复用旧 MAC 作对端', () => {
  const h = host('h'), a = array('a'), b = array('b')
  const nic = h.ports[0].hostObserved
  nic.permanentMac = other
  nic.lldpNeighbor = neighbor
  const read = () => findTopologyPeers([h, a, b, sw({})])[0]
  unresolved(read())
  b.discovery.failedAt = failedAt
  unresolved(read())
  delete nic.lldpNeighbor
  nic.neighborMac = mac
  unresolved(findTopologyPeers([h, a, b])[0])
  nic.lldpNeighbor = neighbor
  a.ports[0].observed.mac = '02:00:00:00:00:03'
  unresolved(read())
  nic.lldpNeighbor = { ...neighbor, portId: a.ports[0].observed.mac }
  assert.deepEqual(read().b, { deviceId: 'a', portId: 'p' })
})
