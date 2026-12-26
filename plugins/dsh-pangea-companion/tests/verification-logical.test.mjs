import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeHost } from '../src/host-discovery.js'
import { parseHostInventory } from '../src/execution/host-collect.js'
import { resolveVerificationNetwork, verificationNetworks } from '../src/execution/verification-networks.js'
import { resolveWiringPaths } from '../src/verification-paths.js'

const profile = { id: 'ssh', ip: '192.0.2.1' }
const profiles = [{ id: profile.id,
  host: { ip: profile.ip, protected: { mgmt_ips: ['2001:db8:0:0:0:0:0:1'], mgmt_nics: ['ops'] } },
  array: { ip: '192.0.2.2' },
}]
const paths = { target: [0], control: [1] }
function topology(...lines) {
  const inventory = parseHostInventory([
    '2: ens2f0: <UP,LOWER_UP> master bond0 state UP',
    '3: ens2f1: <UP,LOWER_UP> state UP',
    '4: bond0: <UP,LOWER_UP> state UP bond mode 802.3ad',
    '5: storage@bond0: <UP,LOWER_UP> vlan protocol 802.1Q id 100',
    '6: vlan200@ens2f1: <UP,LOWER_UP> vlan protocol 802.1Q id 200',
    '7: ens2f0.300@ens3: <UP,LOWER_UP> vlan protocol 802.1Q id 300',
    '8: ops@bond0: <UP,LOWER_UP> vlan protocol 802.1Q id 400',
    '2: ens2f0 inet6 fe80::1/64',
    '4: bond0 inet 192.0.2.1/24',
    '4: bond0 inet6 2001:db8::1/64',
    '5: storage@bond0 inet 198.51.100.1/24',
    '6: vlan200 inet 198.51.100.2/24',
    '7: ens2f0.300 inet 198.51.100.3/24',
    '8: ops inet 198.51.100.4/24',
    ...lines,
  ].join('\n'))
  const { device } = mergeHost({ id: 'h', name: '主机', kind: 'host', ports: [] },
    { collectedAt: '2026-12-26T03:00:00Z', ...inventory }, profile)
  const array = { id: 'a', kind: 'array', name: '阵列', address: profiles[0].array.ip,
    ports: ['A', 'B'].map(id => ({ id, name: id + '.IOM0.P0' })) }
  const links = device.ports.map((p, i) => ({
    a: { deviceId: device.id, portId: p.id }, b: { deviceId: array.id, portId: array.ports[i].id },
  }))
  return { revision: 3, devices: [device, array], networks: [{ id: 'n', deviceIds: ['h', 'a'], links }] }
}

async function launch(data, host_interfaces) {
  const env = await resolveVerificationNetwork({ read: async () => data }, { list: async () => profiles },
    'network:n', { revision: data.revision, host: 'h:ssh', array: 'a:ssh', paths, host_interfaces })
  assert.equal(env.host.test_resources, undefined)
  return env.network
}

test('按真实上下层关系带出 bond 和任意命名的 VLAN，直连 VLAN 不串口，前后端结果一致', async () => {
  const data = topology()
  const [network] = verificationNetworks(data, profiles)
  const selected = { host: network.targets.host[0], array: network.targets.array[0] }
  const saved = await launch(data)
  assert.deepEqual(saved.links, network.links)
  assert.deepEqual(saved.paths, resolveWiringPaths(network.links, paths, selected).paths)
  assert.doesNotMatch(JSON.stringify(saved.links), /ens2f0\.300/)
  const { target, control } = saved.paths
  assert.equal(target.host_physical_nic, 'ens2f0')
  assert.equal(target.host_nic, 'storage')
  assert.equal(target.host_ip, '198.51.100.1')
  assert.deepEqual(target.host_candidates, [
    { nic: 'ens2f0', ips: [], via: ['ens2f0'] },
    { nic: 'bond0', ips: [], via: ['ens2f0', 'bond0'] },
    { nic: 'storage', ips: ['198.51.100.1'], via: ['ens2f0', 'bond0', 'storage'] },
  ])
  assert.equal(control.host_physical_nic, 'ens2f1')
  assert.equal(control.host_nic, 'vlan200')
  assert.equal(control.host_ip, '198.51.100.2')
  assert.deepEqual(control.host_candidates.at(-1).via, ['ens2f1', 'vlan200'])
})

test('手选目标和对照业务接口可覆盖默认值，无地址口不沿用默认 IP', async () => {
  const data = topology()
  const saved = await launch(data, { target: { nic: 'bond0' }, control: { nic: 'ens2f1' } })
  assert.equal(saved.paths.target.host_nic, 'bond0')
  assert.equal(saved.paths.target.host_ip, undefined)
  assert.equal(saved.paths.control.host_nic, 'ens2f1')
  assert.equal(saved.paths.control.host_ip, undefined)
  const manual = await launch(data, { target: { nic: 'storage' } })
  assert.equal(manual.paths.target.host_ip, '198.51.100.1')
  for (const wrong of [
    { target: { nic: 'vlan200' } }, { control: { nic: 'storage' } },
    { target: { nic: 'storage', ip: '198.51.100.2' } },
    { target: { nic: 'bond0', ip: profile.ip } }, { target: { nic: 'ops' } },
  ]) await assert.rejects(launch(data, wrong), /重新选择业务接口/)
})

test('多地址只确定接口，多个有业务地址的接口不猜测，按选择精确带入', async () => {
  const more = '5: storage inet6 2001:db8::100/64'
  const multi = (await launch(topology(more))).paths.target
  assert.equal(multi.host_nic, 'storage')
  assert.equal(multi.host_ip, undefined)
  const data = topology(more, '4: bond0 inet 198.51.100.5/24')
  const auto = (await launch(data)).paths.target
  assert.equal(auto.host_nic, undefined)
  assert.equal(auto.host_physical_nic, 'ens2f0')
  assert.equal(auto.host_ip, undefined)
  const select = async target => (await launch(data, { target })).paths.target.host_ip
  assert.equal(await select({ nic: 'storage' }), undefined)
  assert.equal(await select({ nic: 'storage', ip: '2001:db8::100' }), '2001:db8::100')
  assert.equal(await select({ nic: 'bond0' }), '198.51.100.5')
})

test('纯物理口有多个业务地址时可选 IP，过期的中间层和过期物理采集不提供候选', async () => {
  const data = topology('3: ens2f1 inet 198.51.100.6/24', '3: ens2f1 inet 198.51.100.7/24')
  const host = data.devices[0]
  for (const row of host.hostDiscovery.logical) {
    if (['bond0', 'vlan200'].includes(row.name)) row.collectedAt = '2026-12-25T03:00:00Z'
  }
  const { target, control } = (await launch(data, { control: { nic: 'ens2f1', ip: '198.51.100.7' } })).paths
  assert.equal(target.host_candidates, undefined)
  assert.equal(target.host_ip, undefined)
  assert.equal(control.host_ip, '198.51.100.7')
  assert.equal(control.host_physical_nic, undefined)
  assert.deepEqual(control.host_candidates, [{ nic: 'ens2f1', ips: ['198.51.100.6', '198.51.100.7'], via: ['ens2f1'] }])
  host.ports[1].hostObserved.collectedAt = '2026-12-25T03:00:00Z'
  await assert.rejects(launch(data, { control: { nic: 'ens2f1', ip: '198.51.100.7' } }), /对照路径.*重新选择业务接口/)
  const stale = await launch(data)
  assert.equal(stale.paths.control.host_nic, undefined)
  assert.equal(stale.links[1].a.host_missing, true)
})

test('核验沿用机型、修正后的槽位和当前网口，FC 的 host 编号不当作以太网业务口', () => {
  const data = topology('DMI\tproduct_name\t2288H V6')
  const host = data.devices[0]
  host.model = 'auto'
  host.ports[0].hostPlacement = { slot: 'SLOT 2', portName: 'P0' }
  Object.assign(host.ports[0].hostObserved, { model: '25GE', slot: 'SLOT 6', name: 'ens2renamed' })
  Object.assign(host.ports[1].hostObserved, { name: 'host7', wwpn: '0x210000abcdef0000' })
  const net = verificationNetworks(data, profiles)[0]
  const [first, second] = net.links.map(l => l.a)
  assert.match(first.device_model, /2288H V6/)
  assert.equal(first.card_model, '25GE')
  assert.equal(first.port, 'SLOT 2 · P0 · ens2renamed')
  assert.equal(first.nic, 'ens2renamed')
  assert.equal(second.wwpn, '0x210000abcdef0000')
  assert.equal(second.nic, undefined)
  const { paths: resolved } = resolveWiringPaths(net.links, paths, { host: net.targets.host[0], array: net.targets.array[0] })
  assert.equal(resolved.control.host_nic, undefined)
})

test('接线清单按路径交替排列时，选线简图按对端归组并保留原始线号', async () => {
  const { diagram } = await import('../src/verification-map.js')
  const links = [0, 1].flatMap(n => [
    { a: { device: '主机', role: 'host', port: 'ens2f' + n }, b: { device: '交换机', role: 'switch', port: 'GE' + n } },
    { a: { device: '交换机', role: 'switch', port: 'GE' + (n + 4) }, b: { device: '阵列', role: 'array', port: (n ? 'B' : 'A') + '.IOM0.P0' } },
  ])
  const { rows, wires } = diagram(links)
  assert.deepEqual(rows[0][0].ports.map(p => [p.i, p.end.port]), [[0, 'GE0'], [2, 'GE1'], [1, 'GE4'], [3, 'GE5']])
  assert.equal(rows[0][0].ports[1].socket, wires[2].b)
  assert.equal(rows[1][1].ports[0].socket, wires[1].b)
})
