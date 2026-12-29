import assert from 'node:assert/strict'
import test from 'node:test'
import { doradoDevice } from '../src/dorado-catalog.js'
import { arrayDisplayDevice, mergeDorado } from '../src/dorado-discovery.js'
import { portStatusText } from '../src/dorado-editor.js'
import { arrayNicsCommand } from '../src/execution/array-nics.js'
import { collectDorado } from '../src/execution/dorado-collect.js'
import { parsePorts } from '../src/execution/dorado-output.js'
import { topologySnapshot } from '../src/execution/manual-topology.js'
import { probeInventory } from '../src/probe-inventory.js'

const header = 'PortId CARD Slot-Port Name Link_Status'
const up = '0x101 NIC A1-0 eth-s4 LINK_UP'
const parse = (...rows) => parsePorts([header, up, ...rows].join('\n'))
const summary = rows => rows.map(p => [p.slotPort, p.link, p.portId])

test('sysshowport 断链口的空白 PortId、Name 和尾部 MAC 不吞掉插口，也不借用序号或邻列', () => {
  const ports = parsePorts([
    'No.  PortId   CARD  Name     Slot-Port  Speed  Link_Status  Health  MAC',
    '0    0x101    NIC   eth-s4   A1-0       25G    LINK_UP      NORMAL  02:10:00:00:00:04',
    '1             NIC            A1-1              LINK_DOWN    NORMAL',
    '2    0x103    NIC            A1-2              LINK_DOWN    NORMAL',
    '3    0x104    NIC   eth-s7   A1-3       25G    LINK_DOWN    NORMAL',
  ].join('\n'))
  assert.deepEqual(summary(ports), [
    ['A1-0', 'up', '0x101'], ['A1-1', 'down', undefined], ['A1-2', 'down', '0x103'], ['A1-3', 'down', '0x104'],
  ])
  assert.equal(ports[1].positionOnly, true)
  assert.equal(ports[2].nicCandidate, undefined)
  assert.equal(ports[3].nicCandidate, 'eth-s7')
  assert.equal(ports.incomplete, false)
  assert.deepEqual(ports.warnings, [])
  const simple = parse('     NIC A1-1 eth-s5 LINK_DOWN', '     NIC A1-2     LINK_DOWN')
  assert.deepEqual(simple.slice(1).map(p => [p.positionOnly, p.nicCandidate]), [[true, undefined], [true, undefined]])
})

test('不分配 PortId 的明确断链记录支持带编号分块、按字段分行、无 PortId 列和混合顺序', () => {
  for (const input of [
    'No001 PortId: 1 Slot-Port: A1-0 Link_Status: LINK_UP\n' +
      'No002 CARD: NIC\nNo002 Slot-Port: A1-1\nNo002 Link_Status: LINK_DOWN\n' +
      'No003 PortId: 2 Slot-Port: A1-2 Link_Status: LINK_UP',
    'PortId: 1 Slot-Port: A1-0 Link_Status: LINK_UP\nCARD: NIC Slot-Port: A1-1 Link_Status: LINK_DOWN\n' +
      'PortId: 2 Slot-Port: A1-2 Link_Status: LINK_UP',
    'PortId: 1\nSlot-Port: A1-0\nLink_Status: LINK_UP\nSlot-Port: A1-1\nLink_Status: LINK_DOWN\n' +
      'PortId: 2\nSlot-Port: A1-2\nLink_Status: LINK_UP',
  ]) {
    assert.deepEqual(summary(parsePorts(input)), [
      ['A1-0', 'up', '1'], ['A1-1', 'down', undefined], ['A1-2', 'up', '2'],
    ])
  }
  const rows = parsePorts('CARD Slot-Port Link_Status\nNIC A1-1 LINK_DOWN\nNIC A1-2 LINK_UP\nPCIE A1-3 LINK_DOWN')
  assert.deepEqual(summary(rows), [['A1-1', 'down', undefined]])
  assert.equal(rows.incomplete, true)
})

test('位置在前的分行回显，UP 与 DOWN 的尾部 PortId 都归当前行，缺号的断链口不借号', () => {
  for (const states of [['UP', 'DOWN', 'UP'], ['DOWN', 'DOWN', 'UP']]) {
    for (const missing of [true, false]) {
      const rows = parsePorts(states.map((state, i) => 'Slot-Port: A1-' + i + '\nLink_Status: LINK_' + state +
        (missing && i === 1 ? '' : '\nPortId: ' + (i + 1))).join('\n'))
      assert.deepEqual(summary(rows), [
        ['A1-0', states[0].toLowerCase(), '1'], ['A1-1', 'down', missing ? undefined : '2'], ['A1-2', 'up', '3'],
      ])
      assert.equal(!!rows[1].positionOnly, missing)
      assert.deepEqual(rows.warnings, [])
      assert.equal(rows.incomplete, false)
    }
  }
})

test('编号前后的记录相互独立，尾部 PortId、CARD 不串给另一位置', () => {
  const rows = parsePorts([
    'PortId: 1', 'Slot-Port: A1-0', 'Link_Status: LINK_UP',
    'CARD: PCIE', 'Slot-Port: A1-1', 'Link_Status: LINK_DOWN',
    'No003 CARD: NIC', 'No003 Slot-Port: A1-2', 'No003 Link_Status: LINK_DOWN',
    'Slot-Port: A1-3', 'Link_Status: LINK_DOWN', 'PortId: 4',
    '-----', 'Slot-Port: A1-4', 'Link_Status: LINK_DOWN', 'CARD: PCIE',
    'Slot-Port: A1-5', 'Link_Status: LINK_DOWN', 'CARD: NIC',
  ].join('\n'))
  assert.deepEqual(summary(rows), [
    ['A1-0', 'up', '1'], ['A1-2', 'down', undefined], ['A1-3', 'down', '4'], ['A1-5', 'down', undefined],
  ])
  assert.deepEqual(rows.warnings, [])
  assert.equal(rows.incomplete, false)
})

test('同控多个离线哨兵不冲掉有效 UP；真实 PortId 争用、同位置状态冲突仍不采信', () => {
  for (const id of ['0xffffffff', '0XFFFFFFFF', '0x0', '0x00000000', '0']) {
    const rows = parse(id + ' NIC A1-1 eth-s5 LINK_DOWN', id + ' NIC A1-2 eth-s6 LINK_DOWN',
      id + ' NIC A1-3 eth-s7 EMPTY_PORT')
    assert.deepEqual(summary(rows), [
      ['A1-0', 'up', '0x101'], ['A1-1', 'down', undefined], ['A1-2', 'down', undefined], ['A1-3', 'unknown', undefined],
    ])
    assert.ok(rows.slice(1).every(r => r.positionOnly && !r.nicCandidate && !r.mac))
    assert.equal(rows.incomplete, false)
  }
  for (const rows of [
    parse('2 NIC A1-1 eth-s5 LINK_UP', '2 NIC A1-2 eth-s6 LINK_DOWN'),
    parse('2 NIC A1-1 eth-s5 LINK_UP', '    NIC A1-1        LINK_DOWN'),
    parse('    NIC A1-1        LINK_UP'),
  ]) {
    assert.deepEqual(summary(rows), [['A1-0', 'up', '0x101']])
    assert.equal(rows.incomplete, true)
  }
})

test('不将无表头、其他卡、重复位置或含糊的状态列恢复成 NIC 断链口', () => {
  for (const text of [
    'NIC A1-1 LINK_DOWN',
    'PortId CARD Slot-Port Name Link_Status\n     PCIE A1-1        LINK_DOWN',
    'PortId CARD Slot-Port Name Link_Status\n    A1-1        LINK_DOWN',
    'PortId CARD Slot-Port Name Link_Status MAC\nNIC A1-1 A1-2 LINK_DOWN',
    'PortId CARD Slot-Port Name Link_Status MAC\nNIC A1-1 LINK_UP LINK_DOWN',
    'PortId CARD Slot-Port Name Link_Status MAC\nNIC LINK_DOWN A1-1',
    'PortId CARD Slot-Port Name RunningState\nNIC A1-1 LINK_DOWN',
    'No001 CARD: PCIE Slot-Port: A1-1 Link_Status: LINK_DOWN',
    'Slot-Port: A1-1\nSlot-Port: A1-2\nLink_Status: LINK_DOWN',
  ]) assert.throws(() => parsePorts(text), /未能解析/, text)
})

test('采集回显经 JSON、组网存档和重开，P1/P2 有 LINK_DOWN，无 PortId 的位置不进入监听', async () => {
  const ip = '192.0.2.21'
  const profiles = [{ id: 'array', ip }]
  const data = {
    'head -n 16 /proc/osp/bsp': 'Slot ID is 0',
    'anytest intfboardallinfo': 'BoardID: 1\nModel: 4x25G',
    'anytest sysshowport': [header, up, '     NIC A1-1     LINK_DOWN', '0xffffffff NIC A1-2 eth-s6 LINK_DOWN'].join('\n'),
  }
  const ssh = {
    resolve: async () => ({ host: ip, user: 'fixture', port: 22 }),
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    async exec(_alias, command) {
      const stdout = command.startsWith(arrayNicsCommand)
        ? 'ARRAY_NETDEV_LIST\nARRAY_NETDEV\teth-s4\t02:00:00:00:11:00\t-\nARRAY_NETDEV\teth-s6\t02:00:00:00:11:01\t-'
        : data[command]
      return { success: !!stdout, stdout }
    },
  }
  const response = await collectDorado({ profiles, ssh,
    environments: { list: async () => [{ id: 'array', array: { ip, username: 'fixture', port: 22 } }] },
    liveVerification: { acquireLocks: () => [], releaseLocks() {} } })
  const model = { ...doradoDevice('5000-v6-nvme'), kind: 'array', name: 'Dorado', id: 'd' }
  const { device } = mergeDorado(model, JSON.parse(JSON.stringify(response)), profiles)
  const snapshot = topologySnapshot({ revision: 0, devices: [device], networks: [] })
  const [saved] = topologySnapshot(JSON.parse(JSON.stringify(snapshot))).devices
  assert.deepEqual(arrayDisplayDevice(saved).ports.map(p => portStatusText(saved, p)), ['UP', 'DOWN', 'DOWN', '未采集'])
  assert.deepEqual(saved.ports.map(p => p.observed.nic), ['eth-s4', undefined, undefined])
  const inventory = probeInventory([saved], [])
  assert.deepEqual(inventory.map(p => p.reasonCode), ['listen', 'down', 'down', 'unreported'])
  assert.equal(inventory.filter(p => p.canListen).length, 1)
})
