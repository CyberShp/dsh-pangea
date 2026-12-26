import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { hostInventoryCommand, parseHostInventory } from '../src/execution/host-collect.js'
import { normalizeHostFields } from '../src/execution/host-topology.js'
import { lacpCommand, normalizeLacp, parseLacp } from '../src/execution/lacp.js'
import { mergeHost } from '../src/host-discovery.js'

const actorSystem = '02:00:00:aa:10:01'
const partnerSystem = '02:00:00:bb:20:02'
const expected = { bond: 'bond0', actorSystem, actorPort: 1, partnerSystem, partnerPort: 22 }
const header = ['Bonding Mode: IEEE 802.3ad Dynamic link aggregation', 'MII Status: up',
  'Active Aggregator Info:', '\tAggregator ID: 9', '\tPartner Mac Address: ' + partnerSystem]
const member = (nic, local, remote) => [
  'Slave Interface: ' + nic, 'MII Status: up', 'Speed: 25000 Mbps', 'Aggregator ID: 9',
  'details actor lacp pdu:', '    system priority: 65535', '    system mac address: ' + actorSystem.toUpperCase(),
  '    port number: ' + local, '    port state: 61',
  'details partner lacp pdu:', '    system mac address: ' + partnerSystem, '    oper key: 5',
  '    port number: ' + remote, '    port state: 63',
]
const port = member('ens2f0', 1, 22)
const report = (lines, bond = 'bond0') => lines.map(row => 'LACP\t' + bond + '\t' + row).join('\r\n')
const record = report([...header, ...port])

test('与采集共用的 shell 片段仅读取各聚合口的成员状态和双方标识，无需等待报文', { skip: process.platform === 'win32' }, async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-bonds-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const command = lacpCommand.replace('/proc/net/bonding/', './')
  const run = () => execFileSync('sh', ['-c', command], { cwd: dir, encoding: 'utf8' })
  assert.equal(run(), '')
  await writeFile(path.join(dir, 'bond0'), [...header, ...port, ...member('ens2f1', 2, 21)].join('\n'))
  await writeFile(path.join(dir, 'other'), [...header, ...member('ens3f0', 3, 23)].join('\n'))
  const output = run()
  assert.ok(hostInventoryCommand.includes(lacpCommand))
  assert.doesNotMatch(output, /Speed:|Partner Mac Address|oper key|system priority/)
  const groups = parseLacp('NIC ens2f0 physical 25000 1\n' + output + '\nCTE0.IOM0.P0 eth0')
  assert.equal(groups.size, 3)
  assert.deepEqual(groups.get('ens2f0'), expected)
  assert.deepEqual(groups.get('ens2f1'), { ...expected, actorPort: 2, partnerPort: 21 })
  assert.deepEqual(groups.get('ens3f0'), { ...expected, bond: 'other', actorPort: 3, partnerPort: 23 })
})

test('仅接受两端已同步的 mode 4 成员，拒绝其他模式、未参与、默认或过期的伙伴', () => {
  assert.deepEqual(parseLacp(record).get('ens2f0'), expected)
  assert.deepEqual(parseLacp(record.replace('state: 63', 'state: 0x3c')).get('ens2f0'), expected)
  for (const bad of [
    record.replace('IEEE 802.3ad Dynamic link aggregation', 'fault-tolerance (active-backup)'),
    record.replace('MII Status: up', 'MII Status: down'), record.replace('ID: 9', 'ID: 4'),
    record.replace('state: 61', 'state: 53'), record.replace('state: 63', 'state: 127'),
    record.replace('state: 61', 'state: 189'), record.replace('state: 63', 'state: 255'),
    record.replace('state: 61', 'state: 59'), record.replace('state: 63', 'state: 1'),
    record.replace('partner lacp', 'actor lacp'), record.replace('number: 22', 'number: 0'),
    record.replace('number: 1', 'number: 65536'), record.replaceAll(partnerSystem, '00:00:00:00:00:00'),
    record.replaceAll(partnerSystem, actorSystem), record.replace('port state: 63', ''),
    record.split('details partner')[0], report([...header, ...port, ...port]),
    record + '\n' + report([...header, ...port], 'bond1'),
  ]) assert.equal(parseLacp(bad).size, 0, bad)
  const down = member('ens2f1', 2, 21).map(s => s.replace('Status: up', 'Status: down'))
  assert.deepEqual([...parseLacp(report([...header, ...down, ...port]))], [['ens2f0', expected]])
})

const physical = ['NIC bond0 bond 25000 1', 'NIC ens2f0 physical 25000 1',
  '2: ens2f0: <BROADCAST,SLAVE,UP,LOWER_UP> mtu 1500 master bond0 state UP bond_slave state active',
  '3: bond0: <BROADCAST,MASTER,UP,LOWER_UP> mtu 1500 state UP bond mode 802.3ad'].join('\n')

test('采集时将 LACP 归到实际物理成员，排除虚拟、非同一聚合、已断开、VLAN 和缺失的接口', () => {
  const parse = text => parseHostInventory(text + '\n' + record).interfaces
  assert.deepEqual(parse(physical)[0].lacp, expected)
  assert.equal(parse(physical)[1].lacp, undefined)
  for (const text of [
    physical + '\nVM', physical.replace('physical', 'virtual'), physical.replace('master bond0', 'master bond1'),
    physical.replace('master bond0', ''), physical.replace('physical 25000 1', 'physical 25000 0'),
    physical.replace('bond_slave', 'vlan protocol 802.1Q id 15'), physical.replace('ens2f0:', 'ens2f0@ens1f2:'),
    physical.replace('NIC ens2f0', 'NIC eno2'), physical.replaceAll('ens2f0', 'ens2f01'),
  ]) assert.ok(parse(text).every(row => !row.lacp), text)
})

test('持久化仅保留最新成员的标准化 LACP 对端，失败、旧批次与重采缺失不沿用', () => {
  const profile = { id: 'host', ip: '192.0.2.1' }, collectedAt = '2026-12-26T10:00:00Z'
  const fresh = { ...parseHostInventory(physical + '\n' + record), collectedAt }
  const { device } = mergeHost({ id: 'h', kind: 'host', name: 'H', ports: [] }, fresh, profile)
  const observed = device.ports[0].hostObserved
  observed.lacp.raw = 'not retained'
  assert.deepEqual(normalizeHostFields(device).ports[0].hostObserved.lacp, expected)
  assert.deepEqual(normalizeLacp({ ...expected, partnerSystem: '0200-00BB-2002' }), expected)
  for (const bad of [{ actorSystem: 'broken' }, { actorPort: '1' }, { partnerPort: 0 },
    { bond: 'not valid' }, { partnerSystem: 'ff:ff:ff:ff:ff:ff' }]) {
    assert.equal(normalizeLacp({ ...expected, ...bad }), undefined)
  }
  const stale = '2026-12-26T10:01:00Z'
  for (const change of [{ bond: 'bond2' }, { link: 'unknown' }, { vlan: '30' }, { collectedAt: stale }]) {
    const ports = [{ hostObserved: { ...observed, ...change } }]
    assert.equal(normalizeHostFields({ ...device, ports }).ports[0].hostObserved.lacp, undefined)
  }
  device.hostDiscovery.failedAt = stale
  assert.equal(normalizeHostFields(device).ports[0].hostObserved.lacp, undefined)
  const next = mergeHost(device, { ...parseHostInventory(physical), collectedAt: stale }, profile)
  assert.equal(next.device.ports[0].hostObserved.lacp, undefined)
})
