import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { arrayNicsCommand, arrayNicInventory, mapArrayNics } from '../src/execution/array-nics.js'
import { managementCommand } from '../src/execution/direct-probe-policy.js'
import { parsePorts } from '../src/execution/dorado-output.js'
import { parseStage0Snapshot } from '../src/live-verification.js'
import { doradoDevice } from '../src/dorado-catalog.js'
import { arrayMappingText, mergeDorado } from '../src/dorado-discovery.js'

const addr = '02:00:00:00:00:01'
const output = ['PortID Slot-Port Link_Status', '0x01 A0-0 LINK_UP', '0x02 A0-1 LINK_UP', '0x01 B0-0 LINK_UP'].join('\n')
const ports = parsePorts(output)
const map = (...lines) => [...mapArrayNics('A', ports, lines.join('\n'))]

test('网卡来源与缺失原因仅基于本控证据，查询失败和回显未识别分开显示', () => {
  const info = (...lines) => arrayNicInventory('A', [{ ...ports[0], mac: addr }, ...ports.slice(1)], lines.join('\n'))
  const row = 'ARRAY_NETDEV\teth1\t' + addr + '\t-'
  const reason = (...lines) => info(...lines).mapping.get('A0-0')
  assert.equal(reason('A0-0 nic=eth1', row), 'explicit')
  assert.equal(reason(row), 'mac')
  assert.equal(reason(row, row.replace('eth1', 'eth2')), 'duplicate')
  assert.equal(reason(row, 'LACP\tbond0\tSlave Interface: eth1'), 'bond')
  assert.equal(reason('A0-0 nic=eth1', 'A0-1 nic=eth1'), 'ambiguous')
  assert.equal(reason('A0-0 nic=eth1', 'A0-0 nic=eth2'), 'conflict')
  assert.equal(reason('A0-0 nic=eth1', 'ARRAY_NETDEV_LIST'), 'missing')
  assert.equal(reason('ARRAY_PORT_ERROR\t127'), 'unsupported')
  assert.equal(reason('ARRAY_PORT_ERROR\t1'), 'failed')
  assert.equal(reason('unknown column layout'), 'format')
  assert.equal(reason(''), 'unknown')
  assert.equal(info(row).mapping.has('B0-0'), false)
  assert.match(arrayMappingText(), /原因未确认/)
  assert.match(arrayMappingText({}, { nicMapping: '__proto__' }), /原因未确认/)
  assert.match(arrayMappingText({ discovery: { controllers: ['A'] } }, { slotPort: 'B0-0' }), /未登录 B 控/)
})

test('真机核验与阵列网卡使用同一物理位置解析，复用同名网卡时按控隔离', () => {
  for (const row of ['CTE0.IOM0.P0 nic=eth0', 'A.IOM0.P0 dev=eth0', '0x01 A0-0 LINK_UP eth0',
    'ctrl=0 slot=0 port=0 nic=eth0', 'CTE0.A.IOM0.P0 eth0', 'ctrl=A;slot=0;port=0;nic=eth0;state=up']) {
    const snap = parseStage0Snapshot(['PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---',
      'ARRAY_PORT:' + row, '---PANGEA_SNAP_END---'].join('\n'))
    const p = snap.port_map.find(item => item.kind === 'array_port')
    assert.equal(p?.controller, '0', row)
    assert.equal(p?.nic, 'eth0', row)
    assert.deepEqual(map('B0-0 nic=eth0', row, row), [['A0-0', p.nic]], row)
  }
  assert.deepEqual(map('port_id=0x02 ctrl=A nic=ens4f0'), [['A0-1', 'ens4f0']])
  assert.deepEqual(map('port_id=A.IOM0.P1 nic=eth2'), [['A0-1', 'eth2']])
  assert.deepEqual(map('A0-0 nic=eth0', 'A0-1 nic=eth10'), [['A0-0', 'eth0'], ['A0-1', 'eth10']])
})

test('不按端口顺序猜测，不把逻辑口、跨控、重复、前缀近似或不存在的 NIC 当作计数来源', () => {
  for (const line of ['IOM0.P0 nic=eth1', 'B0-0 nic=eth1', 'id=eth1 A0-0', 'A0-0', 'A0-0 eth0.101',
    'A0-0 nic=eth0@bond0', 'A0-0 nic=bond0', 'A0-0 dev=vlan100', 'A0-0 nic=eth1 dev=eth2',
    'A0-0 nic=eth0 nic=eth1', 'A0-0 eth0 eth1', 'A0-0 nic=eth1/bad', 'A0-01junk nic=eth1',
    'A0-0 ctrl=B nic=eth1', 'A0-0 portid=0x02 nic=eth1', 'A0-0 port=1 nic=eth1', 'A0-0 nic=eth0.200',
    'A0-0 B0-0 nic=eth0', 'A.IOM0.P0 B0-0 nic=eth0']) {
    assert.deepEqual(map(line), [], line)
  }
  assert.deepEqual(map('A0-0 nic=eth0', 'A0-1 nic=eth0'), [])
  assert.deepEqual(map('A0-0 nic=eth1', 'A0-0 nic=eth0'), [])
  assert.deepEqual(map('A0-0 nic=eth1', 'ARRAY_NETDEV_LIST', 'ARRAY_NETDEV\teth10\t' + addr + '\t-'), [])
})

test('仅用本控独立口唯一 MAC 补足网口，聚合成员、重复 MAC、冲突回显不回退', () => {
  const source = structuredClone(ports)
  source[0].mac = addr
  const sys = (...lines) => [...mapArrayNics('A', source, ['ARRAY_NETDEV_LIST', ...lines].join('\n'))]
  const one = 'ARRAY_NETDEV\teth1\t' + addr + '\t-'
  assert.deepEqual(sys(one), [['A0-0', 'eth1']])
  assert.deepEqual(sys(one, 'ARRAY_NETDEV\teth2\t' + addr + '\t-'), [])
  assert.deepEqual(sys(one, 'A0-0 nic=eth1', 'A0-0 nic=eth2'), [])
  assert.deepEqual(sys(one, 'ARRAY_NETDEV\teth2\t02:00:00:00:00:02\t-', 'A0-0 nic=eth2'), [])
  assert.deepEqual(sys('ARRAY_NETDEV\teth1\t' + addr + '\tbond0\tbond'), [])
  assert.deepEqual(sys(one, 'LACP\tbond1\tSlave Interface: eth1'), [])
  source[1].mac = addr
  assert.deepEqual(sys(one), [])
})

test('Name 必须精确匹配本控物理网卡；保留旧来源，冲突和同控重复归属均不猜测', () => {
  const table = 'PortId Slot-Port Name Link_Status\n1 A1-0 eth-s4 LINK_UP\n1 B1-0 eth-s4 LINK_UP'
  const [local, remote] = parsePorts(table)
  const other = '02:00:00:00:00:02'
  const sys = ['ARRAY_NETDEV_LIST', 'ARRAY_NETDEV\teth-s4\t' + addr + '\t-', 'ARRAY_NETDEV\teth5\t' + other + '\t-']
  const info = (rows, ...lines) => arrayNicInventory('A', rows, lines.join('\n'))
  const source = (p, ...lines) => info([p, remote], ...lines).mapping.get('A1-0')
  assert.equal(source(local, 'ARRAY_PORT_ERROR\t127'), 'unsupported')
  assert.equal(source(local, 'ARRAY_NETDEV_LIST', 'ARRAY_NETDEV\teth-s40\t' + addr + '\t-'), 'missing')
  assert.equal(source(local, ...sys), 'sysshowport')
  assert.equal(source(local, 'A1-0 nic=eth-s4', ...sys), 'explicit')
  assert.equal(source({ ...local, nicCandidate: 'P0', mac: addr }, ...sys), 'mac')
  assert.equal(source(local, 'A1-0 nic=eth5', ...sys), 'conflict')
  assert.equal(source({ ...local, mac: other }, ...sys), 'conflict')
  assert.equal(source({ ...local, mac: other }, ...sys.slice(0, 2)), 'conflict')
  const dup = info(parsePorts(table + '\n2 A1-1 eth-s4 LINK_DOWN'), ...sys)
  assert.deepEqual([...dup.nics], [])
  assert.deepEqual([...dup.mapping.values()], ['ambiguous', 'ambiguous'])
  assert.match(arrayMappingText({}, { nic: 'eth-s4', nicMapping: 'sysshowport' }), /sysshowport.*Name/)
})

test('show port 返回 127 时继续读 sysfs，只有本控完全同名的物理口可用', { skip: process.platform === 'win32' }, t => {
  const root = mkdtempSync(path.join(tmpdir(), 'array-name-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'eth-s4/device'), { recursive: true })
  writeFileSync(path.join(root, 'eth-s4/address'), addr + '\n')
  mkdirSync(path.join(root, 'eth-s5/device/physfn'), { recursive: true })
  const script = 'anytest() { echo "unsupported command" >&2; return 127; }\n' +
    arrayNicsCommand.replaceAll('/sys/class/net', '"$FIXTURE"')
  const run = spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, FIXTURE: root } })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /ARRAY_PORT_ERROR\t127/)
  const rows = parsePorts('PortId Slot-Port Name Link_Status\n1 A1-0 eth-s4 LINK_UP\n2 A1-1 eth-s5 LINK_UP\n1 B1-0 eth-s4 LINK_UP')
  const inv = arrayNicInventory('A', rows, run.stdout)
  assert.deepEqual([...inv.nics], [['A1-0', 'eth-s4']])
  assert.equal(inv.physical.get('eth-s4'), addr)
  assert.equal(inv.mapping.get('A1-1'), 'missing')
})

test('物理口与 master 采集只读本地模拟 sysfs，忽略 VLAN 和 VF，不依赖已配置 IP', { skip: process.platform === 'win32' }, t => {
  const root = mkdtempSync(path.join(tmpdir(), 'array-nics-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const name of ['eth0', 'eth1', 'eth2']) {
    mkdirSync(path.join(root, name, 'device'), { recursive: true })
    writeFileSync(path.join(root, name, 'address'), addr + '\n')
  }
  mkdirSync(path.join(root, 'eth2/device/physfn'))
  mkdirSync(path.join(root, 'eth0.42'))
  mkdirSync(path.join(root, 'bond4/bonding'), { recursive: true })
  symlinkSync('../bond4', path.join(root, 'eth1/master'))
  for (const [nic, master] of [['eth-s4', 'red'], ['eth-s5', 'vrf-unknown'], ['eth-s6', 'br0']]) {
    mkdirSync(path.join(root, nic, 'device'), { recursive: true })
    writeFileSync(path.join(root, nic, 'address'), addr + '\n')
    writeFileSync(path.join(root, nic, 'carrier'), '1\n')
    if (master !== 'vrf-unknown') mkdirSync(path.join(root, master))
    symlinkSync('../' + master, path.join(root, nic, 'master'))
  }
  const helpers = [
    'ip() { case "$*" in',
    '  "-d link show type vrf") printf "6: red: <MASTER,UP> mtu 1500\\n    vrf table 10\\n" ;;',
    '  "-o route get 192.0.2.99") echo "192.0.2.99 dev mgmt0" ;;',
    '  "-o addr show") return 0 ;;',
    '  *) return 1 ;; esac; }',
    'SSH_CONNECTION="192.0.2.99 40000 192.0.2.21 22"',
  ].join('\n') + '\n'
  const script = helpers + 'anytest() { echo "A0-0 nic=eth0"; echo "A0-1 nic=eth1"; }\n' +
    arrayNicsCommand.replaceAll('/sys/class/net', '"$FIXTURE"')
  const run = spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, FIXTURE: root } })
  assert.equal(run.status, 0, run.stderr)
  assert.doesNotMatch(run.stdout, /eth2|eth0\.42/)
  const inv = arrayNicInventory('A', ports, run.stdout)
  assert.deepEqual([...inv.nics], [['A0-0', 'eth0'], ['A0-1', 'eth1']])
  assert.deepEqual([...inv.masters], [['eth1', 'bond4']])
  assert.equal(inv.physical.get('eth0'), addr)
  assert.deepEqual([...inv.vrfs], [['eth-s4', 'red']])
  assert.match(run.stdout, /eth-s5\t\S+\tvrf-unknown\tunknown/)
  assert.match(run.stdout, /eth-s6\t\S+\tbr0\tunknown/)
  const probe = spawnSync('sh', ['-c', helpers + managementCommand.replaceAll('/sys/class/net', '"$FIXTURE"')],
    { encoding: 'utf8', env: { PATH: process.env.PATH, FIXTURE: root } })
  assert.equal(probe.status, 0, probe.stderr)
  assert.match(probe.stdout, /PROBE_VRF eth-s4 \S+ red/)
  assert.doesNotMatch(probe.stdout, /PROBE_(PHY|VRF) (eth-s5|eth-s6|eth1) /)
})

test('Dorado 重采只保留本控当前网口证据，跨控带回的名称不覆盖，断开后不沿用历史成员', () => {
  const d = { ...doradoDevice('5000-v6-nvme'), name: 'Dorado', id: 'd', kind: 'array' }
  const profile = { id: 'a', ip: '192.0.2.40' }
  const merge = (device, data, stamp) => mergeDorado(device, {
    collectedAt: stamp, reports: [{ controller: 'A', profileId: 'a', ports: data }],
  }, [profile]).device
  const lacp = { bond: 'bond2', actorSystem: addr, actorPort: 2, partnerSystem: '02:00:00:00:00:02', partnerPort: 8 }
  const first = merge(d, ports.map(p => ({ ...p, nic: 'eth' + p.index, nicMapping: 'explicit', bond: 'bond2', lacp })), '2026-12-26T06:00:00Z')
  const local = first.ports.find(p => p.name === 'A.IOM0.P0')
  assert.deepEqual(local.observed.lacp, lacp)
  assert.equal(local.observed.nic, 'eth0')
  assert.equal(local.observed.nicMapping, 'explicit')
  assert.equal(first.ports.find(p => p.name === 'B.IOM0.P0').observed.nicMapping, undefined)
  assert.equal(first.ports.find(p => p.name === 'B.IOM0.P0').observed.nic, undefined)
  const again = merge(first, ports, '2026-12-26T06:01:00Z')
  const fresh = again.ports.find(p => p.id === local.id).observed
  for (const field of ['nic', 'nicMapping', 'lacp', 'bond']) assert.equal(fresh[field], undefined)
})
