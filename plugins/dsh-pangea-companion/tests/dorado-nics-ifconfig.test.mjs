import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { arrayNicsCommand, arrayNicInventory } from '../src/execution/array-nics.js'
import { parsePorts } from '../src/execution/dorado-output.js'

const ports = parsePorts([
  'PortId CARD Slot-Port Name Link_Status',
  '0x101 NIC A1-0 eth-s4 LINK_UP',
  '0x102 NIC A1-1 eth-s5 LINK_DOWN',
  '0x103 NIC A1-2 eth-s6 LINK_DOWN',
  '0x104 NIC A1-3 eth-s7 LINK_DOWN',
  '0x102 NIC B1-1 eth-s5 LINK_DOWN',
].join('\n'))
const mac = '02:00:00:00:ab:05'
const other = '02:00:00:00:ab:06'
const netdev = 'ARRAY_NETDEV\teth-s5\t-\t-\tnone'
const fallback = 'ARRAY_IFCONFIG\teth-s5\t' + mac
const read = (...lines) => arrayNicInventory('A', ports, lines.join('\n'))

test('ifconfig -a 一次提取旧版 HWaddr 和新版 ether，保留无 IP 的 DOWN 口，sysfs 地址优先', {
  skip: process.platform === 'win32',
}, t => {
  const root = mkdtempSync(path.join(tmpdir(), 'array-ifconfig-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (let n = 4; n <= 7; n++) mkdirSync(path.join(root, 'eth-s' + n, 'device'), { recursive: true })
  writeFileSync(path.join(root, 'eth-s4', 'address'), '02:00:00:00:ab:04\n')
  writeFileSync(path.join(root, 'eth-s6', 'address'), '00:00:00:00:00:00\n')
  const script = [
    'anytest() { return 127; }',
    'ifconfig() {',
    '  [ "$*" = "-a" ] || return 1',
    '  echo invoked >> "$FIXTURE/count"',
    '  cat <<EOF',
    'eth-s4  Link encap:Ethernet  HWaddr 02:00:00:00:ab:99',
    'eth-s5  Link encap:Ethernet  HWaddr 02:00:00:00:AB:05',
    '        inet addr:192.0.2.8  Mask:255.255.255.0',
    'eth-s6: flags=4098<BROADCAST,MULTICAST>  mtu 1500',
    '        ether 02:00:00:00:ab:06  txqueuelen 1000  (Ethernet)',
    'eth-s7.100: flags=4098<BROADCAST,MULTICAST>  mtu 1500',
    '        ether 02:00:00:00:ab:07  txqueuelen 1000  (Ethernet)',
    'eth-s7:1  Link encap:Ethernet  HWaddr 02:00:00:00:ab:08',
    'EOF',
    '  return "$STATUS"',
    '}',
    arrayNicsCommand.replaceAll('/sys/class/net', '"$FIXTURE"'),
    'test "$(wc -l < "$FIXTURE/count")" -eq 1',
  ].join('\n')
  for (const status of ['0', '127']) {
    writeFileSync(path.join(root, 'count'), '')
    const run = spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, FIXTURE: root, STATUS: status } })
    assert.equal(run.status, 0, run.stderr)
    assert.doesNotMatch(run.stdout, /192\.0\.2|Mask|txqueuelen|eth-s7[.:]|ab:07|ab:08/)
    const result = read(run.stdout)
    assert.equal(result.nics.size, 4)
    assert.equal(result.physical.get('eth-s4'), '02:00:00:00:ab:04')
    assert.equal(result.physical.get('eth-s7'), '')
    assert.deepEqual([...result.ifconfigMacs], status === '0' ? [['A1-1', mac], ['A1-2', other]] : [])
    assert.equal(result.physical.get('eth-s5'), status === '0' ? mac : '')
    assert.equal(result.physical.get('eth-s6'), status === '0' ? other : '')
  }
})

test('仅有 ifconfig 时按本控 Name 精确匹配，未获确认的地址仅供查看，不作为物理接线证据', () => {
  for (const header of ['', 'ARRAY_NETDEV_LIST']) {
    const result = read(header, fallback)
    assert.deepEqual([...result.ifconfigMacs], [['A1-1', mac]])
    assert.equal(result.nics.size, 0)
    assert.equal(result.physical.size, 0)
    for (const name of ['eth-s50', 'ETH-S5', 'eth-s5.2', 'eth-s5@bond0', 'bond0', 'vrf-srv']) {
      assert.equal(read(header, fallback.replace('eth-s5', name)).ifconfigMacs.size, 0)
    }
  }
  const duplicated = [...ports, { ...ports[1], slotPort: 'A1-8', portId: '0x888' }]
  assert.equal(arrayNicInventory('A', duplicated, fallback).ifconfigMacs.size, 0)
  assert.equal(read('A1-1 nic=eth-s6', fallback, fallback.replace('eth-s5', 'eth-s6').replace(mac, other)).ifconfigMacs.size, 0)
})

test('补齐 VRF 口但不借用聚合、共享、冲突及另一物理口的地址', () => {
  const vrf = read(fallback, 'ARRAY_NETDEV\teth-s5\t-\tvrf-srv\tvrf')
  assert.equal(vrf.vrfs.get('eth-s5'), 'vrf-srv')
  assert.equal(vrf.physical.get('eth-s5'), mac)
  for (const lines of [
    ['ARRAY_NETDEV\teth-s5\t-\tbond0\tbond'],
    ['ARRAY_NETDEV\teth-s5\t-\tbr0\tunknown'],
    [netdev, 'LACP\tbond0\tSlave Interface: eth-s5'],
    [netdev, fallback.replace('eth-s5', 'bond0')],
    [netdev, fallback.replace('eth-s5', 'eth-s6')],
    [netdev, fallback.replace(mac, other)],
    [netdev, 'ARRAY_NETDEV\teth-s6\t' + mac + '\t-\tnone'],
  ]) {
    const result = read(fallback, ...lines)
    assert.equal(result.ifconfigMacs.size, 0, lines.join(','))
    assert.equal(result.physical.get('eth-s5'), '')
  }
})
