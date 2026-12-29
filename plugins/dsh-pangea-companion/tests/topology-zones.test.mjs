import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBundles } from '../src/topology-bundles.js'
import { bundleZones } from '../src/topology-zones.js'

const device = (kind, id) => ({ kind, id, name: id, ports: [] })
function connect(from, to, name) {
  function port(d, label) {
    const id = 'p' + d.ports.length
    d.ports.push({ id, name: label || id, link: 'up' })
    return { deviceId: d.id, portId: id }
  }
  return { a: port(from), b: port(to, name) }
}

function check(devices, groups) {
  const before = structuredClone({ devices, groups })
  const zones = bundleZones(devices, groups)
  assert.deepEqual({ devices, groups }, before)
  assert.equal(new Set(zones.map(z => z.id)).size, zones.length)
  const included = zones.flatMap(z => z.groups)
  assert.equal(included.length, groups.length)
  assert.ok(groups.every(group => included.includes(group)))
  const shown = zones.flatMap(z => z.devices)
  assert.ok(devices.every(d => shown.includes(d)))
  for (const zone of zones) {
    assert.ok(zone.devices.length > 0 && zone.devices.length <= 9)
    assert.ok(zone.groups.length <= 8)
    assert.equal(new Set(zone.devices).size, zone.devices.length)
    const ends = new Set(zone.groups.flatMap(g => [g.from, g.to]))
    if (zone.groups.length) assert.deepEqual(new Set(zone.devices), ends)
    else assert.ok(zone.devices.every(d => !groups.some(g => g.from === d || g.to === d)))
  }
  assert.deepEqual(bundleZones(devices.toReversed(), groups.toReversed()), zones)
  return zones
}

test('双交换机互联只归属一个分区，跨区设备可复用，直连与未接线设备独立保留', () => {
  const sw = device('switch', 's2'), spine = device('switch', 's10')
  const host = device('host', 'h'), array = device('array', 'd')
  const spare = device('switch', 'spare')
  const devices = [host, spine, spare, array, sw]
  const links = [connect(spine, sw), connect(sw, host), connect(host, spine), connect(host, array, 'A.GE.P0'),
    connect(sw, array, 'B.GE.P0'), connect(sw, spine)]
  const { groups } = buildBundles(devices, links)
  const zones = check(devices, groups)
  assert.deepEqual(zones.map(z => z.name), ['交换机 · s2', '交换机 · s10', '直连 · d', '无完整接线的设备'])
  assert.deepEqual(zones.map(z => z.groups.length), [3, 1, 1, 0])
  assert.deepEqual(zones[0].groups.find(g => g.from.kind === 'switch' && g.to.kind === 'switch').lines.map(l => l.index), [0, 5])
  assert.deepEqual(zones[3].devices, [spare])
  const summary = list => list.map(z => [z.id, z.groups.map(g => g.key), z.devices.map(d => d.id)])
  const old = summary(zones)
  for (const item of devices) item.name = '同名设备'
  const reversed = links.toReversed().map(({ a, b }) => ({ a: b, b: a }))
  assert.deepEqual(summary(bundleZones(devices, buildBundles(devices, reversed).groups)), old)
})

test('无交换机时按直连阵列分区，保留不同控制器的分束，纯主机互联也可定位', () => {
  const a = device('array', 'a'), b = device('array', 'b')
  const host = device('host', 'h1'), other = device('host', 'h2')
  const devices = [other, a, host, b]
  const links = [connect(host, a, 'A.GE.P0'), connect(host, a, 'B.GE.P0'), connect(host, b), connect(other, host)]
  const zones = check(devices, buildBundles(devices, links).groups)
  assert.deepEqual(zones.map(z => z.name), ['直连 · a', '直连 · b', '直连 · h1'])
  assert.deepEqual(zones[0].groups.map(g => g.toController), ['A', 'B'])
  assert.deepEqual(zones[0].devices, [a, host])
})

test('大区按整组拆开，保留高密度线束，未接线设备同样分段且不丢失', () => {
  const sw = device('switch', 'leaf:1')
  const hosts = Array.from({ length: 19 }, (_, i) => device('host', 'h' + i))
  const spare = Array.from({ length: 10 }, (_, i) => device('array', 'd' + i))
  const devices = [sw, ...hosts, ...spare]
  const links = hosts.flatMap((host, i) => Array.from({ length: i ? 1 : 24 }, () => connect(host, sw)))
  const zones = check(devices, buildBundles(devices, links).groups)
  assert.equal(zones.length, 5)
  assert.equal(zones[0].groups[0].lines.length, 24)
  assert.equal(zones.filter(z => z.devices.includes(sw)).length, 3)
  assert.deepEqual(zones.filter(z => !z.groups.length).flatMap(z => z.devices), spare)
  assert.deepEqual(check([], []), [])
  assert.equal(check(spare, []).length, 2)
})
