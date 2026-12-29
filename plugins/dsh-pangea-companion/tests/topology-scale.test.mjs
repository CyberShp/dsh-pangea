import assert from 'node:assert/strict'
import test from 'node:test'
import { topologySnapshot } from '../src/execution/manual-topology.js'
import { mergeHost } from '../src/host-discovery.js'
import { socketKey } from '../src/manual-wiring.js'
import { overviewModel } from '../src/topology-overview.js'
import { buildBundles } from '../src/topology-bundles.js'
import { endpointIndex, assessWires } from '../src/topology-evidence.js'

const list = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const port = (i, name) => ({ id: 'p' + i, name, link: 'up' })
const end = (device, i) => ({ deviceId: device.id, portId: device.ports[i].id })

// Every row goes through the real repository schema, including the one-use
// socket and connected network checks. IDs deliberately repeat across devices.
function fixture(nh, ns, na, nics, perCtrl) {
  const hosts = list(nh, h => ({ id: 'h' + h, name: 'Host-' + h, kind: 'host', model: '2288H-V6',
    ports: list(nics, i => ({ ...port(i, 'eth' + i), hostPlacement: {
      slot: 'SLOT ' + (1 + (i >> 2)), portName: 'P' + (i % 4),
    } })) }))
  const leaves = list(ns, s => ({ id: 's' + s, name: 'Leaf-' + s, kind: 'switch', model: 'CE6865-48S8CQ-EI',
    ports: list(56, i => port(i, i < 48 ? '25GE1/0/' + (i + 1) : '100GE1/0/' + (i - 47))) }))
  const arrays = list(na, a => ({ id: 'a' + a, name: 'Dorado-' + a, kind: 'array',
    ports: list(2 * perCtrl, i => port(i, (i < perCtrl ? 'A' : 'B') +
      '.IOM' + (1 + ((i % perCtrl) >> 2)) + '.P' + (i % perCtrl % 4))) }))
  const devices = [...hosts, ...leaves, ...arrays]
  const used = leaves.map(() => 0)
  const leaf = s => end(leaves[s], used[s]++)
  const links = []
  for (const [h, host] of hosts.entries()) host.ports.forEach((_, i) => {
    links.push({ a: end(host, i), b: ns ? leaf((h + (i >> 1)) % ns) : end(arrays[0], i) })
  })
  if (ns) for (const [a, array] of arrays.entries()) array.ports.forEach((_, i) => {
    links.push({ a: leaf((a + ((i % perCtrl) >> 2)) % ns), b: end(array, i) })
  })
  const data = topologySnapshot({ revision: 1, devices, networks: [
    { id: 'network', name: 'NVMe TCP', deviceIds: devices.map(d => d.id), links },
  ] })
  return { devices: data.devices, links: data.networks[0].links }
}

function project(devices, links) {
  const endpoints = endpointIndex(devices)
  const statuses = assessWires(links, endpoints, [])
  const model = buildBundles(devices, links, statuses)
  const seen = new Set(model.missing)
  for (const group of model.groups) {
    for (const line of group.lines) {
      assert.ok(!seen.has(line.index))
      seen.add(line.index)
      const { a, b } = links[line.index]
      assert.deepEqual([line.left.key, line.right.key].sort(), [socketKey(a), socketKey(b)].sort())
      assert.equal(line.status, statuses[line.index])
      assert.equal(group.from.id, line.left.device.id)
      assert.equal(group.to.id, line.right.device.id)
    }
  }
  assert.equal(seen.size, links.length)
  assert.deepEqual(model.missing, statuses.filter(x => x.missing).map(x => x.index))
  return model
}

// Fixed seeds make each stress run reproducible on a failed assertion.
function seeded(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647
}

const identities = model => model.groups.map(g => [g.key, g.lines.map(l => l.key).sort()])

test('真实存储约束下 2 / 7 / 20 / 50 台设备，1 到 500 根线，乱序和反向登记不改变端点或归组', t => {
  const random = seeded(1217)
  function shuffled(values) {
    const items = [...values]
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[items[j], items[i]] = [items[i], items[j]]
    }
    return items
  }
  for (const [params, count, rounds] of [
    [[1, 0, 1, 1, 1], 1, 2], [[4, 2, 1, 4, 8], 32, 100],
    [[12, 6, 2, 8, 16], 160, 12], [[25, 15, 10, 12, 10], 500, 10],
  ]) {
    const { devices, links } = fixture(...params)
    const model = project(devices, links)
    assert.equal(links.length, count)
    if (count === 32) {
      assert.equal(endpointIndex(devices).size, 144)
      assert.equal(model.groups.length, 12)
      assert.deepEqual(model.groups.map(g => g.lines.length), [...Array(8).fill(2), ...Array(4).fill(4)])
    }
    const expected = identities(model)
    const started = performance.now()
    for (let i = 0; i < rounds; i++) {
      const inventory = shuffled(devices).map(d => ({ ...d, ports: shuffled(d.ports) }))
      const wires = shuffled(links).map(l => random() < 0.5 ? l : { a: l.b, b: l.a })
      assert.deepEqual(identities(project(inventory, wires)), expected)
    }
    t.diagnostic(devices.length + ' 台 · ' + count + ' 线 · ' + model.groups.length + ' 组 · ' +
      rounds + ' 轮随机重排与校验 ' + Math.round(performance.now() - started) + ' ms')
  }
})

test('500 线随机断链、重采改名、换卡、采集失败、缺口和恢复，旧位置不转移给同名新接口', () => {
  const { devices, links } = fixture(25, 15, 10, 12, 10)
  const before = project(devices, links)
  const inventory = structuredClone(devices)
  const index = endpointIndex(inventory)
  const dropped = new Set()
  const random = seeded(455)
  for (let i = 2; i < links.length; i++) {
    const { a, b } = links[i]
    if (random() < .15) { index.get(socketKey(a)).port.link = 'down'; dropped.add(i) }
    if (random() < .1) { index.get(socketKey(b)).port.link = 'down'; dropped.add(i) }
  }
  const changed = project(inventory, links)
  assert.equal(changed.groups.reduce((n, g) => n + g.down, 0), dropped.size)
  assert.deepEqual(new Set(changed.groups.flatMap(g => g.lines.filter(l => l.down).map(l => l.index))), dropped)
  assert.deepEqual(identities(changed), identities(before))

  const profile = { id: 'profile', ip: '192.0.2.1' }
  const rows = inventory[0].ports.map((p, i) => ({ kind: 'physical', name: p.name, link: p.link,
    ips: [], speedMbps: 25000, permanentMac: '02:00:00:00:00:' + i.toString(16).padStart(2, '0') }))
  const scan = (tick, interfaces) => mergeHost(inventory[0], {
    collectedAt: '2026-01-01T00:00:0' + tick + 'Z', interfaces,
  }, profile, () => 'replacement').device
  inventory[0] = scan(1, rows)
  const modified = rows.toReversed().map(p => p.name === 'eth0' ? { ...p, name: 'ens20' } :
    p.name === 'eth1' ? { ...p, permanentMac: '02:aa:bb:cc:dd:ee' } : p)
  inventory[0] = scan(2, modified)
  const refreshed = project(inventory, links)
  assert.deepEqual(identities(refreshed), identities(before))
  const lines = refreshed.groups.flatMap(g => g.lines)
  assert.match(lines.find(l => l.index === 0).left.label, /ens20/)
  const old = lines.find(l => l.index === 1)
  assert.equal(old.left.link, 'unknown')
  assert.equal(old.abnormal, true)
  assert.ok(!lines.some(l => l.left.port.id === 'replacement'))
  inventory[0].hostDiscovery.failedAt = '2026-01-01T00:00:03Z'
  const failed = project(inventory, links).groups.flatMap(g => g.lines).filter(l => l.left.device.id === 'h0')
  assert.equal(failed.length, 12)
  assert.ok(failed.every(l => l.abnormal && l.left.link === 'unknown'))
  inventory[0].ports = inventory[0].ports.filter(p => p.id !== old.left.port.id)
  assert.deepEqual(project(inventory, links).missing, [1])
  inventory[0] = devices[0]
  assert.deepEqual(identities(project(inventory, links)), identities(before))
})

test('500 根接线随机交叉改接并拔除阵列接口卡，缺失线与分区内的线完整覆盖登记', () => {
  const { devices, links } = fixture(25, 15, 10, 12, 10)
  const random = seeded(1229)
  const orig = structuredClone(links)
  for (let round = 0; round < 12; round++) {
    // All host endpoints occupy the first 300 entries. Swap their switch peers
    // in pairs, preserving single occupancy even when switching to another leaf.
    for (let j = 0; j < 10; j++) {
      const p = Math.floor(random() * 300), q = (p + 1 + Math.floor(random() * 299)) % 300
      const old = links[p].b
      links[p].b = links[q].b
      links[q].b = old
    }
    const inventory = structuredClone(devices)
    const device = inventory[40 + Math.floor(random() * 10)]
    const slot = (round % 2 ? 'B' : 'A') + '.IOM' + (1 + Math.floor(random() * 2))
    const lost = device.ports.filter(p => p.name.startsWith(slot + '.'))
    assert.equal(lost.length, 4)
    device.ports = device.ports.filter(p => !lost.includes(p))
    const model = project(inventory, links)
    const total = overviewModel(inventory, model, {})
    const expected = links.flatMap(({ b }, index) =>
      b.deviceId === device.id && lost.some(p => p.id === b.portId) ? [index] : [])
    assert.deepEqual(total.missing, expected)
    const covered = [...total.missing]
    for (const zone of total.zones) {
      const local = overviewModel(inventory, model, { zone: zone.id })
      assert.ok(local.groups.length <= 8)
      for (const group of local.groups) {
        assert.ok(local.panel.includes(group.from) && local.panel.includes(group.to))
        covered.push(...group.lines.map(line => line.index))
      }
    }
    assert.deepEqual(covered.sort((a, b) => a - b), links.map((_, i) => i))
    assert.deepEqual(project(devices, links).missing, [])
  }
  assert.notDeepEqual(links, orig)
  assert.deepEqual(links.map(l => l.a), orig.map(l => l.a))
  assert.deepEqual(links.map(l => socketKey(l.b)).sort(), orig.map(l => socketKey(l.b)).sort())
})
