import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { hostInventoryCommand, parseHostInventory } from '../src/execution/host-collect.js'
import { normalizeHostFields } from '../src/execution/host-topology.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { mergeHost } from '../src/host-discovery.js'
import { findTopologyPeers } from '../src/switch-peers.js'

function nic(name, kind = 'physical', carrier = 1, details = '') {
  return [
    'NIC ' + name + ' ' + kind + ' 25000 ' + carrier,
    '2: ' + name + ': <BROADCAST,UP> mtu 1500 ' + details + ' state UP link/ether 02:00:00:00:00:01',
  ].join('\n')
}

function cached(name, port = '25GE1/0/11', via = 'LLDP') {
  return ['via=' + via, 'rid=2', 'age=0 day, 00:00:07', 'chassis.mac=02:AA:00:00:00:AF',
    'chassis.name=leaf-a', 'chassis.descr=irrelevant', 'port.ifname=' + port, 'port.descr=to rack=3', 'port.ttl=120']
    .map(item => 'lldp.' + name + '.' + item).join('\n')
}

test('主机采集按完整接口名关联缓存，保留机型、主机名、物理成员及当前 MAC', () => {
  const { interfaces, system } = parseHostInventory([
    'DMI\tproduct_name\t2288H V6', 'HOSTNAME\tlinux-01', nic('eno1'), nic('eno10'), nic('p1.2', 'physical', 1, 'master bond0'),
    nic('bond0', 'bond'), cached('eno10'), cached('p1.2', '100GE2/0/1'), cached('bond0'),
  ].join('\n'))
  assert.equal(system.hostname, 'linux-01')
  assert.equal(system.product, '2288H V6')
  const [short, exact, physical, logical] = interfaces
  assert.equal(short.lldpNeighbor, undefined)
  assert.equal(exact.currentMac, '02:00:00:00:00:01')
  assert.deepEqual(exact.lldpNeighbor, { chassisId: '02:aa:00:00:00:af', systemName: 'leaf-a',
    portId: '25GE1/0/11', portDescription: 'to rack=3' })
  assert.equal(physical.bond, 'bond0')
  assert.equal(physical.lldpNeighbor.portId, '100GE2/0/1')
  assert.equal(logical.lldpNeighbor, undefined)
})

test('同口多邻居、失效或缺失记录、虚拟设备和 Down 口均不认线', () => {
  const entries = [nic('veth0', 'virtual'), nic('bond0', 'bond'), nic('eth3', 'physical', 0),
    nic('vlan1', 'physical', 1, 'vlan protocol 802.1Q id 17'), ...['veth0', 'bond0', 'eth3', 'vlan1'].map(n => cached(n))]
  const cases = [
    [cached('ens1'), cached('ens1', 'GE1/0/12')], [cached('ens1'), cached('ens1', 'Gi0/5', 'CDPv2')],
    [cached('ens1', 'Gi0/5', 'CDPv2')], [cached('ens1').replace('ttl=120', 'ttl=0')],
    [cached('ens1'), 'lldp.ens1.port.local=other'], [cached('ens1', '')], ['VM', cached('ens1')], [],
  ]
  for (const extra of cases) {
    const { interfaces } = parseHostInventory([...entries, nic('ens1'), ...extra].join('\n'))
    assert.equal(interfaces.length, 5)
    assert.ok(interfaces.every(row => !row.lldpNeighbor))
  }
})

test('单一 LLDP 缺端口时只保留被动候选，多邻居和无效记录仍阻断，广播不能覆盖', () => {
  const collectedAt = '2026-12-26T01:00:00Z'
  const array = { kind: 'array', id: 'd', name: 'D', discovery: { collectedAt },
    ports: [{ id: 'p', name: 'A.IOM1.P0', link: 'up', observed: {
      collectedAt, linkStatus: 'LINK_UP', nic: 'eth5', mac: '02:00:00:01:00:11' } }] }
  const sample = { a: { deviceId: 'h', portId: 'j' }, b: { deviceId: 'd', portId: 'p' }, method: 'tcpdump', hits: 3 }
  for (const [issue, extra] of [['multiple', [cached('eno1'), cached('eno1', 'GE1/0/9')]],
    ['incomplete', ['lldp.eno1.port.ifname=GE1/0/8']], ['incomplete', [cached('eno1', '')]]]) {
    const result = parseHostInventory([nic('eno1'), ...extra, 'NEIGH dev eno1 lladdr 02:00:00:01:00:11 REACHABLE'].join('\n'))
    const { device } = mergeHost({ id: 'h', kind: 'host', name: 'H', ports: [] },
      { ...result, collectedAt }, { id: 'host', ip: '192.0.2.1' }, () => 'j')
    const saved = { ...device, ...normalizeHostFields(device) }
    const obs = saved.ports[0].hostObserved
    assert.equal(obs.lldpIssue, issue)
    const partial = issue === 'incomplete' && extra[0].startsWith('lldp.eno1.via=')
    assert.equal(obs.neighborMac, partial ? array.ports[0].observed.mac : undefined)
    assert.equal(obs.lldpNeighbor, undefined)
    const [row] = findTopologyPeers([saved, array], [], [sample])
    assert.equal(row.status, issue === 'multiple' ? 'conflict' : partial ? 'candidate' : 'unresolved')
    assert.deepEqual(row.b, partial ? sample.b : undefined)
    if (partial) {
      assert.match(row.evidence, /ARP.*LLDP/)
      assert.equal(row.source, 'arp')
      const other = { id:'different', kind:'array', name:'leaf-a', ports:[] }
      const [conflict] = findTopologyPeers([saved, array, other])
      assert.equal(conflict.status, 'conflict')
      assert.ok(!conflict.canProbe)
    }
    assert.ok(!row.canProbe)
  }
})

test('主机 SSH 命令仅读取 lldpd 缓存，失败时丢弃不完整输出', { skip: process.platform === 'win32' }, () => {
  const start = hostInventoryCommand.indexOf('  if command -v lldpcli')
  const snippet = hostInventoryCommand.slice(start, hostInventoryCommand.indexOf('} 2>/dev/null', start))
  assert.match(snippet, /timeout -k 1 1 lldpcli -f keyvalue show neighbors hidden/)
  assert.doesNotMatch(hostInventoryCommand, /tcpdump|lldpcli .*\b(?:watch|update|configure)\b|systemctl/)
  assert.equal(spawnSync('sh', ['-n', '-c', hostInventoryCommand]).status, 0)
  // Run only the cache snippet, replacing the binary and deadline with local
  // test functions. No command in this test talks to the machine's network.
  const script = [
    'timeout() { shift 3; "$@"; }',
    'lldpcli() { printf "%s\\n" "$PEER"; return "$RESULT"; }',
    snippet,
  ].join('\n')
  const run = code => spawnSync('sh', ['-c', script], {
    encoding: 'utf8', env: { PATH: process.env.PATH, PEER: cached('ens1'), RESULT: String(code) },
  })
  const ok = run(0)
  assert.equal(ok.status, 0, ok.stderr)
  assert.doesNotMatch(ok.stdout, /irrelevant|\.rid=|\.age=/)
  assert.equal(parseHostInventory(nic('ens1') + '\n' + ok.stdout).interfaces[0].lldpNeighbor.portId, '25GE1/0/11')
  assert.equal(run(124).stdout, '')
  assert.equal(run(1).stdout, '')
})

const first = '02:ab:11:22:33:44'
const other = '02:cc:55:66:77:88'
const arp = (dev, mac = first, state = 'REACHABLE') => '192.0.2.97 dev ' + dev + ' lladdr ' + mac + ' ' + state
const nd = (dev, mac = first, state = 'REACHABLE') => '2001:db8::97 dev ' + dev + ' lladdr ' + mac + ' router ' + state
const observed = (...lines) => parseHostInventory(lines.join('\n')).interfaces[0].neighborMac

test('ARP 和 IPv6 ND 按完整物理口名合并。同一 MAC 多个地址只保留一条，歧义不认线', () => {
  const one = nic('eno1')
  assert.equal(observed(one, arp('eno1', first.toUpperCase()), nd('eno1'), arp('eno10', other)), first)
  assert.equal(observed(one, nd('eno1'), arp('eno1', first, 'STALE')), first)
  assert.equal(observed(one, arp('eno10')), undefined)
  for (const state of ['REACHABLE', 'STALE', 'DELAY', 'PROBE']) {
    assert.equal(observed(one, arp('eno1'), nd('eno1', other, state), nd('eno1')), undefined)
    assert.equal(observed(one, nd('eno1', other, state), arp('eno1')), undefined)
  }
  for (const state of ['STALE', 'DELAY', 'PROBE', 'PERMANENT', 'NOARP', 'FAILED', 'INCOMPLETE', 'proto static REACHABLE', 'extern_learn REACHABLE']) {
    assert.equal(observed(one, arp('eno1', first, state)), undefined)
  }
  for (const mac of ['ff:ff:ff:ff:ff:ff', '00:00:00:00:00:00', '01:00:5e:00:00:01', 'invalid']) {
    assert.equal(observed(one, arp('eno1', mac)), undefined)
  }
  assert.equal(observed(one, arp('eno1'), nd('eno1', other, 'FAILED')), first)
})

test('完整、重复或异常 LLDP 不使用 ARP。跳过下层不明、聚合、虚拟及断开设备', () => {
  const one = nic('eno1')
  for (const lines of [
    [one, cached('eno1')], [one, cached('eno1'), cached('eno1', '25GE1/0/9')],
    [one, cached('eno1', '', 'CDPv2')], [one, cached('eno1', '').replace('ttl=120', 'ttl=0')],
    [one, 'lldp.eno1.port.ifname=25GE1/0/9'],
    [one, 'VM'], [one, 'VF\t0000:02:00.0', 'NET\teno1\t/devices/0000:02:00.0\tmlx5_core\tp0\t0\t' + other],
    ['NO_LINK', 'NIC eno1 physical 25000 1'], ['2: eno1: <UP,LOWER_UP> mtu 1500 state UP'],
    [nic('eno1', 'virtual')], [nic('eno1', 'bond')], [nic('eno1', 'physical', 0)],
    [nic('eno1', 'physical', 1, 'master bond0')], [nic('eno1', 'physical', 1, 'master br0')],
    [nic('eno1', 'physical', 1, 'vlan protocol 802.1Q id 17')],
  ]) assert.equal(observed(...lines, arp('eno1')), undefined, lines.join('\n'))
})

test('ARP 只持久化当前独立口邻居 MAC，重采未见或失败不复用旧记录', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-neighbor-cache-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new ManualTopologyStore(path.join(dir, 'topology.json'))
  const profile = { id: 'profile', ip: '192.0.2.10' }
  const collectedAt = '2026-12-26T09:00:00Z'
  const result = parseHostInventory([nic('eno1'), arp('eno1'), nd('eno1')].join('\n'))
  const { device } = mergeHost({ kind: 'host', id: 'host', name: '性能主机', ports: [] }, { ...result, collectedAt }, profile)
  assert.equal(device.ports[0].hostObserved.neighborMac, first)
  await store.save({ revision: 0, devices: [device], networks: [] })
  const data = await store.read()
  assert.equal(data.devices[0].ports[0].hostObserved.neighborMac, first)
  assert.doesNotMatch(await readFile(store.file, 'utf8'), /192\.0\.2\.97|2001:db8::97|lladdr|REACHABLE/)
  for (const patch of [{ link: 'down' }, { master: 'br0' }, { bond: 'bond0' }, { vlan: '17' },
    { parent: 'parent0' }, { neighborMac: 'invalid' }, { collectedAt: '2026-12-26T07:00:00Z' }]) {
    const [port] = device.ports
    const changed = { ...device, ports: [{ ...port, hostObserved: { ...port.hostObserved, ...patch } }] }
    assert.equal(normalizeHostFields(changed).ports[0].hostObserved.neighborMac, undefined)
  }
  const failedAt = '2026-12-26T09:05:00Z'
  data.devices[0].hostDiscovery.failedAt = failedAt
  await store.save(data)
  const failed = (await store.read()).devices[0]
  assert.equal(failed.hostDiscovery.failedAt, failedAt)
  assert.equal(failed.ports[0].link, 'unknown')
  assert.equal(failed.ports[0].hostObserved.neighborMac, undefined)
  const refreshed = mergeHost(failed, { ...parseHostInventory(nic('eno1')), collectedAt: '2026-12-26T09:10:00Z' }, profile)
  assert.equal(refreshed.device.hostDiscovery.failedAt, undefined)
  assert.equal(refreshed.device.ports[0].hostObserved.neighborMac, undefined)
})

test('同一 SSH 采集内只读现有邻居表，去掉邻居 IP，忽略无 lladdr 和异常退出', { skip: process.platform === 'win32' }, () => {
  const start = hostInventoryCommand.indexOf('  if entries=$(ip -o neigh show)')
  assert.ok(start >= 0)
  const snippet = hostInventoryCommand.slice(start, hostInventoryCommand.indexOf('  if command -v lldpcli', start))
  assert.doesNotMatch(snippet, /ping|probe|flush|tcpdump|sleep/)
  const run = code => spawnSync('sh', ['-c', [
    'ip() { [ "$*" = "-o neigh show" ] || return 1; printf "%s\\n" "$ENTRIES"; return "$RESULT"; }',
    snippet,
  ].join('\n')], {
    encoding: 'utf8', env: { PATH: process.env.PATH, RESULT: String(code),
      ENTRIES: [arp('enp2s0'), nd('enp2s0'), '192.0.2.97 dev eno1 FAILED'].join('\n') },
  })
  const ok = run(0)
  assert.equal(ok.status, 0, ok.stderr)
  assert.doesNotMatch(ok.stdout, /192\.0\.2\.97|2001:db8::97|eno1|FAILED/)
  assert.equal(observed(nic('enp2s0'), ok.stdout), first)
  assert.equal(run(1).stdout, '')
})
