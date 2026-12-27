import test from 'node:test'
import assert from 'node:assert/strict'
import { parseController, parseBoards, parsePorts } from '../src/execution/dorado-output.js'

// Synthetic command output. Field meanings come from the test lab, not a
// captured device session. Exercise different layouts without assuming offsets.
test('BSP 的 Slot ID 0 到 3 对应 A 到 D，缺失、异常或歧义时不能默认 A 控', () => {
  for (const [n, controller] of [...'ABCD'].entries()) {
    assert.equal(parseController('BSP information\r\n Slot ID is ' + n + '\r\nBoardId: 42'), controller)
  }
  assert.equal(parseController('slot id IS 1\nSlot ID: 1'), 'B')
  for (const text of ['', 'BoardId: 1', 'PCI SlotId: 2', 'Slot ID is 12', 'Slot ID is 0\nSlot ID is 1', 'Slot ID is 0x3']) {
    assert.throws(() => parseController(text), /无法.*Slot ID/)
  }
})

test('本控板卡按 No 分块，物理位置只读 BoardID，支持 0、十六进制和多词型号', () => {
  const rows = parseBoards([
    'anytest intfboardallinfo ------- ok',
    'No021  BoardID: 0',
    'No021  Name: mocked',
    'No021  Model:  4x25G RoCE Rev.2',
    'No021  RunningState: RUNNING',
    'No021  HealthState: NORMAL',
    'No022  Model: 100G TOE',
    'No022  BoardId = 0x0A',
    'No022  RunningState STOPPED',
    'No022  HealthState: FAULT',
    '---------------',
    'No023  Model: No matching slot',
  ].join('\r\n'))
  assert.deepEqual(rows, [
    { boardId: 0, model: '4x25G RoCE Rev.2', runningState: 'RUNNING', healthState: 'NORMAL' },
    { boardId: 10, model: '100G TOE', runningState: 'STOPPED', healthState: 'FAULT' },
  ])
  assert.equal(rows.warnings.length, 1)
  assert.ok(!Object.keys(rows).includes('warnings'))
})

test('卡件兼容无前缀分块、单行多字段及对齐表格，未知型号不凭端口数补齐', () => {
  const expected = [
    { boardId: 2, model: '25G TOE', runningState: 'RUNNING', healthState: 'NORMAL' },
    { boardId: 0, model: 'New SKU', runningState: 'RUNNING', healthState: 'NORMAL' },
  ]
  const labelled = parseBoards('BoardId: 2\nModel: 25G TOE\nRunningState: RUNNING\nHealthState: NORMAL\n------\n' +
    'BoardId=0, Model=New SKU, RunningState=RUNNING, HealthState=NORMAL')
  assert.deepEqual(labelled, expected)
  assert.deepEqual(parseBoards('No  HealthState  BoardID  Model  RunningState\n' +
    '--- --------- -------- ------ ------------\n' +
    '01  NORMAL  2  25G TOE  RUNNING\n02  NORMAL  0  New SKU  RUNNING'), expected)
  assert.deepEqual(parseBoards('BoardID: 0'), [{ boardId: 0, model: '', runningState: '', healthState: '' }])
})

test('sysshowport 按列名解析同槽异控，保留端口 ID 字面值和未知状态', () => {
  const ports = parsePorts([
    'sys> anytest sysshowport',
    'No.    portid    speed    slot-port   link_status    health',
    '--------------------------------------------------------------',
    '1      0x0012AB  100G     B0-0        LINK_UP        NORMAL',
    '2 000124 25G A0-0 LINK_DOWN NORMAL',
    '3      0X22      10G      d12-10      NEGOTIATING    NORMAL',
    '4      0x0D      25G      C3-9        UP             NORMAL',
  ].join('\n'))
  assert.deepEqual(ports, [
    { portId: '0x0012AB', slotPort: 'B0-0', controller: 'B', boardId: 0, index: 0, link: 'up', linkStatus: 'LINK_UP' },
    { portId: '000124', slotPort: 'A0-0', controller: 'A', boardId: 0, index: 0, link: 'down', linkStatus: 'LINK_DOWN' },
    { portId: '0X22', slotPort: 'D12-10', controller: 'D', boardId: 12, index: 10, link: 'unknown', linkStatus: 'NEGOTIATING' },
    { portId: '0x0D', slotPort: 'C3-9', controller: 'C', boardId: 3, index: 9, link: 'unknown', linkStatus: 'UP' },
  ])
  assert.equal(ports.warnings.length, 1)
})

test('sysshowport 单行多字段、键值块、列顺序变化及缺少 link_status', () => {
  const expected = { portId: '0x00A2', slotPort: 'B0-0', controller: 'B', boardId: 0, index: 0, link: 'up', linkStatus: 'LINK_UP' }
  for (const sample of [
    'PortId: 0x00A2, slot-port: B0-0, link_status: LINK_UP',
    'No001 PortID=0x00A2\nNo001 Slot-Port = B0-0\nNo001 link_status=LINK_UP',
    'PortId 0x00A2   slot-port B0-0   link_status LINK_UP',
    '| slot-port | link_status | PortID |\n| B0-0 | LINK_UP | 0x00A2 |',
    'PortId\tSlot-Port\tLINK_STATUS\n0x00A2\tB00-00\t\x1b[32mLINK_UP\x1b[0m',
  ]) assert.deepEqual(parsePorts(sample), [expected])
  for (const sample of [
    'slot-port   MAC                portID    link_status\nB0-0        00:0a:12:34:56:78  0x00A2    LINK_UP',
    'PortId: 0x00A2, slot-port: B0-0, link_status: LINK_UP, MAC Address: 000a-1234-5678',
  ]) assert.deepEqual(parsePorts(sample), [{ ...expected, mac: '00:0a:12:34:56:78' }])
  const rows = parsePorts('PortID: 1\nslot-port: A0-0\nRunningState: LINK_UP\nPortID: 2\nslot-port: A0-1\nlink_status=LINK_DOWN')
  assert.deepEqual(rows.map(p => p.link), ['unknown', 'down'])
  assert.equal(rows.warnings.length, 1)
  assert.equal(parsePorts('portid  slot-port  link_status\n0x1   A3-0   ')[0].link, 'unknown')
  const reordered = parsePorts('slot-port: A0-0 portid: 0x1 link_status: LINK_UP\nslot-port: A2-0 portid: 0x2 link_status: LINK_DOWN')
  assert.deepEqual(reordered.map(p => [p.slotPort, p.link]), [['A0-0', 'up'], ['A2-0', 'down']])
})

test('sysshowport 的 Name 仅提供候选网卡名，保留大小写、连字符和原始物理位置', () => {
  for (const sample of [
    'PortId CARD Slot-Port Name Link_Status\n1 PCIE A1-0 eth9 LINK_UP\n1 NIC A1-0 eth-s4 LINK_UP',
    '| NAME | Slot-Port | PortId | link_status |\n| eth-s4 | A1-0 | 1 | LINK_UP |',
    'PortId=1 Name=eth-s4 Slot-Port=A1-0 link_status=LINK_UP',
    'No001 PortId: 1\nNo001 Slot-Port: A1-0\nNo001 Name: eth-s4\nNo001 link_status: LINK_UP',
    'PortId 1  Slot-Port A1-0  Name eth-s4  link_status LINK_UP',
    'PortId 1 Slot-Port A1-0 BoardID 1 Name eth-s4 Link_Status LINK_UP RunningState RUNNING',
  ]) {
    const ports = parsePorts(sample)
    assert.equal(ports.length, 1)
    const [p] = ports
    assert.deepEqual([p.slotPort, p.nicCandidate, p.link], ['A1-0', 'eth-s4', 'up'], sample)
    assert.equal(p.nic, undefined)
  }
  const one = name => parsePorts('PortId Slot-Port Name Link_Status\n1 A1-0 ' + name + ' LINK_DOWN')[0]
  assert.equal(one('ETH-s4').nicCandidate, 'ETH-s4')
  for (const sample of [
    'PortId Slot-Port Name Link_Status\n1 A1-0     LINK_UP',
    'PortId Slot-Port Link_Status Name\n1 A1-0 LINK_UP    ',
    'PortId\tSlot-Port\tName\tLink_Status\tHealth\n1\tA1-0\t\tLINK_UP\tNORMAL',
  ]) {
    const [port] = parsePorts(sample)
    assert.deepEqual([port.nicCandidate, port.link], [undefined, 'up'])
  }
  for (const name of ['-', 'NULL', 'unknown', 'eth-s4.10', 'eth-s4@bond1', 'bond0', 'lo', 'veth2', 'eth/1', 'a'.repeat(16)]) {
    const p = one(name)
    assert.deepEqual([p.nicCandidate, p.link], [undefined, 'down'], name)
  }
})

test('同一控制器的同一 PortID 指向多个位置时不采信，其他控制器保留', () => {
  const ports = parsePorts('PortId Slot-Port Link_Status\n0x3A A0-0 LINK_UP\n0x3a A1-0 LINK_UP\n0x3A B1-0 LINK_DOWN')
  assert.deepEqual(ports.map(p => p.slotPort), ['B1-0'])
  assert.match(ports.warnings.join(''), /冲突/)
})

test('重复相同回显只记一次，冲突及无效位置不覆盖其他有效记录', () => {
  const cards = parseBoards('No001 BoardID: 0 Model: ETH\nNo002 BoardID: 0 Model: FC\nNo003 BoardID: 1 Model: ETH\nNo004 BoardID: 1 Model: ETH')
  assert.deepEqual(cards.map(c => c.boardId), [1])
  assert.match(cards.warnings.join(''), /冲突/)
  const ports = parsePorts('portid slot-port link_status\n1 A0-0 LINK_UP\n2 A0-0 LINK_DOWN\n' +
    '3 B0-0 LINK_UP\n3 B0-0 LINK_UP\n4 A2- LINK_UP\n5 A2-1trailing LINK_UP')
  assert.deepEqual(ports.map(p => p.slotPort), ['B0-0'])
  assert.match(ports.warnings.join(''), /冲突/)
  assert.match(ports.warnings.join(''), /无法识别/)
})

test('回显异常不泄露原文，不把未知格式、光模块或其他命令的状态当作采集结果', () => {
  const privateValue = 'demo-private-value'
  const invalid = e => !e.message.includes(privateValue) && /无法|未能/.test(e.message)
  for (const parse of [parseBoards, parsePorts, parseController]) {
    assert.throws(() => parse(privateValue), invalid)
    assert.throws(() => parse(''), invalid)
  }
  assert.throws(() => parseBoards('No001 Model: ETH\nNo001 BoardId: ' + privateValue), invalid)
  assert.throws(() => parseBoards('BoardId: -1'), invalid)
  assert.throws(() => parsePorts('PortId: 0x1\nparentID: 1\nName: P0\nRunningState: LINK_UP'), invalid)
  assert.throws(() => parsePorts('PortId slot-port link_status\n0x1 B0-0 LINK_UP\n0x1 B0-0 LINK_DOWN'), invalid)
  assert.throws(() => parsePorts('0x1 B0-0 LINK_UP'), invalid)
  const some = parsePorts('portid slot-port link_status\n1 A0-0 LINK_UP\n2 ' + privateValue + ' LINK_UP')
  assert.doesNotMatch(some.warnings.join(''), /demo-private-value/)
  assert.throws(() => parsePorts('portid card slot-port link_status\n1 PCIE A0-0 LINK_UP\n2 ' + privateValue + ' A0-1 LINK_DOWN'), invalid)
})

test('sysshowport 含 CARD 列时只取 NIC，忽略同位置 PCIE 记录且保留 LINK_DOWN 端口', () => {
  const ports = parsePorts([
    'No.  PortId   CARD   Speed   Slot-Port   link_status   health',
    '-------------------------------------------------------------',
    '0    0x0100   PCIE   64G     A0-0        LINK_UP       NORMAL',
    '1    0x0100   NIC    25G     A0-0        LINK_DOWN     NORMAL',
    '2    0x0101   NIC    25G     A0-1        LINK_DOWN     NORMAL',
    '3    0x0102   nic    25G     A0-2        LINK_UP       NORMAL',
    '4    0x0103   NIC    25G     A0-3        LINK_DOWN     NORMAL',
  ].join('\n'))
  assert.deepEqual(ports.map(p => [p.portId, p.slotPort, p.link, p.linkStatus]), [
    ['0x0100', 'A0-0', 'down', 'LINK_DOWN'],
    ['0x0101', 'A0-1', 'down', 'LINK_DOWN'],
    ['0x0102', 'A0-2', 'up', 'LINK_UP'],
    ['0x0103', 'A0-3', 'down', 'LINK_DOWN'],
  ])
  assert.deepEqual(ports.warnings, [])

  const blocks = parsePorts([
    'No000 PortId: 0x10, CARD: PCIE, Slot-Port: A0-0, link_status: LINK_UP',
    'No001 PortId: 0x20, CARD: NIC, Slot-Port: A0-0, link_status: LINK_DOWN',
  ].join('\n'))
  assert.deepEqual(blocks.map(p => [p.portId, p.slotPort, p.link]), [['0x20', 'A0-0', 'down']])
  assert.deepEqual(blocks.warnings, [])
})
