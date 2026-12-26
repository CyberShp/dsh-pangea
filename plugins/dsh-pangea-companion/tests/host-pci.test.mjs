import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { hostInventoryCommand, parseHostInventory } from '../src/execution/host-collect.js'
import { normalizeHostFields } from '../src/execution/host-topology.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { mergeHost } from '../src/host-discovery.js'

const profile = { id: 'test', ip: '192.0.2.1' }
const host = { id: 'host', name: '主机', kind: 'host', ports: [] }
const first = '2026-12-26T01:00:00Z', second = '2026-12-26T02:00:00Z'

async function temp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'host-pci-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  return dir
}

test('在隔离 sysfs 上运行完整 SSH 命令，合并 PCI/SMBIOS/驱动证据，保留无驱动卡，排除 VF', {
  skip: process.platform !== 'linux',
}, async t => {
  const root = await temp(t)
  async function file(name, contents) {
    const dest = path.join(root, name)
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, contents + '\n', { mode: 0o755 })
  }
  async function stub(cmd, output) {
    await file('bin/' + cmd, "#!/bin/sh\ncat <<'OUT'\n" + output + '\nOUT')
  }
  await stub('ip', '2: eth9: <BROADCAST,UP> mtu 1500\n3: vf9: <BROADCAST,UP> mtu 1500')
  await file('bin/systemd-detect-virt', '#!/bin/sh\nexit 1')
  await stub('ethtool', 'Permanent address: 00:10:20:30:40:AA')
  await stub('lspci', [
    'Slot:\t0000:21:00.5', 'Class:\tEthernet controller [0200]',
    'Device:\tEthernet X [1234]', 'SDevice:\tDual Port 25G Adapter [5678]', '',
    'Slot:\t0000:22:00.0', 'Class:\tEthernet controller [0200]', 'Device:\tVirtual Function [5679]',
  ].join('\n'))
  await stub('dmidecode', [
    'Handle 0x0001, DMI type 1', '\tProduct Name: TaiShan 200', '\tSerial Number: private-serial',
    'Handle 0x0002, DMI type 9', '\tDesignation: OCP1', '\tBus Address: 0000:23:00.0',
  ].join('\n'))
  await file('class/dmi/id/sys_vendor', 'Huawei')
  await file('class/dmi/id/product_version', 'V2')
  await file('bus/pci/slots/2/address', '0000:21:00')
  for (const bdf of ['0000:21:00.5', '0000:22:00.0', '0000:23:00.0']) {
    await file('bus/pci/devices/' + bdf + '/class', '0x020000')
  }
  const pf = path.join(root, 'bus/pci/devices/0000:21:00.5')
  const vf = path.join(root, 'bus/pci/devices/0000:22:00.0')
  await symlink(pf, path.join(vf, 'physfn'))
  await symlink('/fake/path/mlx5_core', path.join(pf, 'driver'))
  await file('bus/pci/devices/0000:23:00.0/vendor', '0x19e5')
  await file('bus/pci/devices/0000:23:00.0/device', '0x1234')
  await file('class/net/eth9/dev_port', '0')
  await file('class/net/eth9/phys_port_name', 'p0')
  await file('class/net/eth9/carrier', '1')
  await file('class/net/eth9/speed', '25000')
  await file('class/net/vf9/speed', '25000')
  await symlink(pf, path.join(root, 'class/net/eth9/device'))
  await symlink(vf, path.join(root, 'class/net/vf9/device'))
  const stdout = execFileSync('sh', ['-c', hostInventoryCommand.replaceAll('/sys/', root + '/')], {
    env: { PATH: root + '/bin:/usr/bin:/bin' }, encoding: 'utf8',
  })
  assert.doesNotMatch(stdout, /private-serial/)
  const data = parseHostInventory(stdout)
  assert.deepEqual(data.system, { vendor: 'Huawei', product: 'TaiShan 200', version: 'V2', virtual: false })
  const { device } = mergeHost(host, { ...data, collectedAt: first }, profile)
  assert.deepEqual(device.hostDiscovery.logical.map(row => row.name), ['vf9'])
  assert.equal(device.ports.length, 1)
  assert.deepEqual(device.ports[0].hostObserved, {
    name: 'eth9', kind: 'physical', speedMbps: 25000, link: 'up', ips: [], bond: '', vlan: '', parent: '',
    bdf: '0000:21:00.5', driver: 'mlx5_core', model: 'Dual Port 25G Adapter', slot: 'SLOT 2',
    portName: 'p0', devPort: 0, permanentMac: '00:10:20:30:40:aa', collectedAt: first,
  })
  assert.deepEqual(data.cards, [{ bdf: '0000:23:00.0', model: '19e5:1234', slot: 'OCP 1' }])
})

test('网卡无驱动时可记录 PCI 功能，不创建虚构端口；VM 保留可接线接口并省略物理槽位', () => {
  const pci = 'PCI\t0000:ab:01.0\t0x020000\t\t19e5:1234\nSLOT\t0000:ab:01\t3'
  const bare = mergeHost(host, { ...parseHostInventory(pci), collectedAt: first }, profile).device
  assert.deepEqual(bare.ports, [])
  assert.deepEqual(normalizeHostFields(bare).hostDiscovery.cards, [{ bdf: '0000:ab:01.0', model: '19e5:1234', slot: 'SLOT 3' }])
  const vm = parseHostInventory([pci, 'DMI\tproduct_name\tVirtual Machine', '2: eth0: <UP> mtu 1500',
    'NIC eth0 physical 1000 1', 'NET\teth0\t0000:ab:01.0\thv_netvsc\t\t\t00:00:00:00:00:00'].join('\n'))
  assert.equal(vm.system.virtual, true)
  assert.equal(vm.interfaces[0].kind, 'physical')
  assert.equal(vm.interfaces[0].slot, undefined)
  assert.equal(vm.interfaces[0].permanentMac, undefined)
  assert.deepEqual(vm.cards, [])
})

test('精简系统缺少 iproute2 时仍能从 sysfs 读取网口和驱动，不伪造地址或上层关系', () => {
  const data = parseHostInventory(['NO_LINK', 'NO_ADDR', 'NIC lo virtual - -', 'NIC eth0 physical - 0',
    'NET\teth0\t0000:aa:00.3\thns3\t\t0\t', 'NIC bond0 bond - -'].join('\n'))
  assert.deepEqual(data.interfaces.map(r => r.name), ['eth0', 'bond0'])
  assert.equal(data.interfaces[0].link, 'down')
  assert.equal(data.interfaces[0].driver, 'hns3')
  assert.equal(data.interfaces[0].bond, '')
  assert.deepEqual(data.interfaces[0].ips, [])
  assert.equal(data.warnings.length, 2)
})

test('同卡多功能共享槽位，接口名和 PCI function 不猜插口，代表口和 NPIV 不额外占据插口', () => {
  const inventory = parseHostInventory([
    'SLOT\t0000:25:00.0\tFlexIO 1', 'SLOT\t0000:26\t9', 'SLOT\t0000:27:00\t7',
    '2: ens3f1: <UP> mtu 1500', 'NET\tens3f1\t0000:25:00.1\tixgbe\t\t\t',
    '3: ens3f2: <UP> mtu 1500', 'NET\tens3f2\t0000:25:00.2\tixgbe\t\t\t',
    '4: rep: <UP> mtu 1500', 'NET\trep\t0000:25:00.1\tixgbe\tp0pf1vf2\t0\t',
    '5: ens9f2: <UP> mtu 1500', 'NET\tens9f2\t0000:26:00.2\tice\t\t\t',
    'PCI\t0000:27:00.7\t0x0c0400\tqla2xxx\t1234:5678',
    'FC\thost5\t/pci/0000:27:00.7/host5/fc_host/host5\t0x210000ABCDEF0000\tOnline\t32 Gbit',
    'FC\thost6\t/pci/0000:27:00.7/host5/vport-5:0-1/host6\t0x210000ABCDEF0001\tOnline\t32 Gbit',
  ].join('\n'))
  const { device } = mergeHost(host, { ...inventory, collectedAt: first }, profile)
  const rows = device.ports.map(p => p.hostObserved)
  assert.deepEqual(rows.map(r => r.slot), ['FlexIO 1', 'FlexIO 1', undefined, 'SLOT 7'])
  assert.ok(rows.every(row => row.devPort === undefined && row.portName === undefined))
  assert.equal(device.hostDiscovery.logical[0].name, 'rep')
  assert.deepEqual([rows[3].driver, rows[3].wwpn, rows[3].link, rows[3].speedMbps], ['qla2xxx', '0x210000abcdef0000', 'up', 32000])
})

test('重采按永久 MAC / WWPN 保留原线和手工位置，网口互换名字也保留对应关系，换卡同名不继承旧线', async t => {
  const store = new ManualTopologyStore(path.join(await temp(t), 'topology.json'))
  const initial = parseHostInventory([
    '2: p0: <UP> mtu 1500', 'NET\tp0\t0000:01:00.0\tice\tp0\t0\t00:11:22:33:44:55',
    '3: p1: <UP> mtu 1500', 'NET\tp1\t0000:01:00.1\tice\tp1\t1\t00:11:22:33:44:66',
    'FC\thost1\t/pci/0000:02:00.0/host1\t0x210000ABCDEF0000\tOnline\t16 Gbit',
    'DMI\tsys_vendor\tHuawei', 'PCI\t0000:03:00.0\t0x020000\t\tabcd:1234',
  ].join('\n'))
  const { device } = mergeHost(host, { ...initial, collectedAt: first }, profile)
  const placement = { slot: 'SLOT 5', portName: 'B' }
  device.ports[0].hostPlacement = { ...placement, raw: 'private' }
  device.hostDiscovery.system.serial = 'private'
  device.hostDiscovery.cards[0].ssh = 'private'
  const peer = { id: 'peer', name: '阵列', kind: 'array', ports: [{ id: 'a', name: 'A', link: 'unknown' }] }
  const networks = [{ id: 'n', name: '网络', deviceIds: ['host', 'peer'],
    links: [{ a: { deviceId: 'host', portId: device.ports[0].id }, b: { deviceId: 'peer', portId: 'a' } }] }]
  const state = await store.save({ revision: 0, devices: [device, peer], networks })
  assert.doesNotMatch(JSON.stringify(state), /private/)
  const next = { ...initial, collectedAt: second, interfaces: initial.interfaces.map((row, i) => ({
    ...row, name: ['p1', 'p0', 'host5'][i],
  })).reverse() }
  const refreshed = mergeHost(state.devices[0], next, profile)
  const saved = await store.save({ ...state, devices: [refreshed.device, peer] })
  const ports = saved.devices[0].ports
  assert.deepEqual(ports.map(p => [p.id, p.name]), device.ports.map(p => [p.id, p.name]))
  assert.deepEqual(ports.map(p => p.hostObserved.name), ['p1', 'p0', 'host5'])
  assert.deepEqual(ports[0].hostPlacement, placement)
  assert.equal(ports[0].hostObserved.devPort, 0)
  assert.deepEqual(saved.networks, networks)
  const replacement = mergeHost(state.devices[0], { ...initial, collectedAt: second,
    interfaces: [{ ...initial.interfaces[0], permanentMac: '22:33:44:55:66:77' }] }, profile)
  assert.equal(replacement.device.ports[0].link, 'unknown')
  assert.equal(replacement.device.ports[3].name, 'p0 (2)')
  assert.equal(replacement.device.ports[3].hostPlacement, undefined)
  assert.match(replacement.warnings.join(' '), /身份不符/)
})

test('网卡自带 PCIe 桥时沿实际路径查找最近槽位，直接上报的槽位优先', () => {
  const result = parseHostInventory([
    'SLOT\t0000:00:01\tSlot 1', 'SLOT\t0000:01:02\tSlot 5', 'SLOT\t0000:03:00\tSlot 6',
    '2: eth11: <UP> mtu 1500', 'NET\teth11\t/devices/0000:00:01.0/0000:01:02.0/0000:02:00.0\tice\tp0',
    '3: eth12: <UP> mtu 1500', 'NET\teth12\t/devices/0000:00:01.0/0000:01:02.0/0000:03:00.0\tice\tp1',
  ].join('\n'))
  assert.deepEqual(result.interfaces.map(row => [row.bdf, row.slot]), [['0000:02:00.0', 'SLOT 5'], ['0000:03:00.0', 'SLOT 6']])
})
