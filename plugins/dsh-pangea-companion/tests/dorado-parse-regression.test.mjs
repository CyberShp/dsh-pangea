import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBoards, parsePorts } from '../src/execution/dorado-output.js'

const header = 'PortId CARD Slot-Port Name Link_Status'
const sample = rows => parsePorts([header, '1 NIC A1-0 eth0 LINK_UP', ...rows].join('\n'))

test('空白分列表中 Name 留空时，所有空口别名都落入链路状态列', () => {
  const states = ['EMPTY_PORT', '空口', 'port_empty', 'LINK_EMPTY', 'EMPTY']
  const rows = sample(states.map((state, i) => '- NIC A1-' + (i + 1) + '    ' + state))
  assert.deepEqual(rows.slice(1).map(p => [p.slotPort, p.linkStatus, p.positionOnly, p.nicCandidate]),
    states.map((state, i) => ['A1-' + (i + 1), state, true, undefined]))
  const [named] = parsePorts(header + '\n1 NIC A1-0   EMPTY_PORT')
  assert.deepEqual([named.linkStatus, named.nicCandidate], ['EMPTY_PORT', undefined])
  assert.deepEqual(rows.warnings, [])
})

test('TSV 首列 PortId、内部 Name 和末列同时留空不改变列位置', () => {
  const ports = parsePorts([
    'PortId\tCARD\tSlot-Port\tName\tLink_Status\tHealth',
    '1\tNIC\tA1-0\teth0\tLINK_UP\tNORMAL',
    '\tNIC\tA1-1\t-\tLINK_DOWN\tNORMAL',
    '\tNIC\tA1-2\t\tEMPTY_PORT\t',
    '4\tNIC\tA1-3\t\tNEGOTIATING\tNORMAL',
  ].join('\r\n'))
  assert.deepEqual(ports.map(p => [p.slotPort, p.linkStatus, p.positionOnly, p.nicCandidate]), [
    ['A1-0', 'LINK_UP', undefined, 'eth0'], ['A1-1', 'LINK_DOWN', true, undefined],
    ['A1-2', 'EMPTY_PORT', true, undefined], ['A1-3', 'NEGOTIATING', undefined, undefined],
  ])
  assert.equal(ports.warnings.length, 1)
  assert.match(ports.warnings[0], /未知/)
  const [indented] = parsePorts(header + '\n\t1 NIC A1-0 eth0 LINK_UP')
  assert.equal(indented.nicCandidate, 'eth0')
  for (const frame of ['', '|']) {
    const [empty] = parsePorts(frame + 'PortId|CARD|Slot-Port|Name|Link_Status' + frame + '\n' +
      frame + '|NIC|A1-1||EMPTY_PORT' + frame)
    assert.deepEqual([empty.slotPort, empty.positionOnly], ['A1-1', true])
  }
})

test('带制表符缩进的表格保留真正的空首列，分行的位置优先记录不会串口', () => {
  const table = 'PortId\tCARD\tSlot-Port\tName\tLink_Status\n1\tNIC\tA1-0\teth0\tLINK_UP\n\tNIC\tA1-1\t\tEMPTY_PORT'
  const blocks = 'Slot-Port: A1-0\nPortId: 1\nName: eth0\nLink_Status: LINK_UP\n' +
    'Slot-Port: A1-1\nPortId: -\nName:\nLink_Status: EMPTY_PORT'
  for (const data of [table, table.replace(/^/gm, '\t'), blocks]) {
    const ports = parsePorts(data)
    assert.deepEqual(ports.map(p => [p.slotPort, p.portId, p.linkStatus]), [
      ['A1-0', '1', 'LINK_UP'], ['A1-1', undefined, 'EMPTY_PORT'],
    ])
    assert.equal(ports.incomplete, false)
  }
})

test('TSV 末列 Link_Status 省略分隔符时保留已知位置，状态仍为未知', () => {
  const [port] = parsePorts('PortId\tSlot-Port\tName\tLink_Status\n1\tA1-0\teth0')
  assert.deepEqual([port.slotPort, port.nicCandidate, port.link], ['A1-0', 'eth0', 'unknown'])
})

test('TSV 端口列乱序、PortId 在中间且为空时，不能丢失位置或给在线口补造 ID', () => {
  const ports = parsePorts('Slot-Port\tPortId\tName\tLink_Status\nA1-0\t1\teth0\tLINK_UP\n' +
    'A1-1\t\t\t空口\nA1-2\t\teth2\tLINK_UP')
  assert.deepEqual(ports.map(p => p.slotPort), ['A1-0', 'A1-1'])
  assert.equal(ports[1].positionOnly, true)
  assert.equal(ports.incomplete, true)
})

test('卡件数量字段互相矛盾时显式保留冲突，不丢掉板卡或退回型号推断', () => {
  for (const text of [
    'BoardID: 1\nModel: 4x25G\nPortCount: 4\nPort Num: 2',
    'BoardID: 1 Model: 4x25G PortCount: 2 Port_Count: 4',
    'BoardID\tModel\tPortCount\tPort_Number\n1\t4x25G\t2\t4',
    '|BoardID|Model|PortCount|Port Count|\n|1|4x25G|2|4|',
  ]) {
    const [card] = parseBoards(text)
    assert.deepEqual([card.boardId, card.model, card.portCount, card.portCountConflict], [1, '4x25G', undefined, true], text)
  }
  const [card] = parseBoards('BoardID: 1 Model: 4x25G PortCount: 4 Port Num: 04')
  assert.equal(card.portCount, 4)
  assert.equal(card.portCountConflict, undefined)
})

test('端口或 PortId 冲突丢弃在线或未知位置时，保留有效端口并标记覆盖缺口', () => {
  for (const rows of [
    ['2 NIC A1-1 eth1 LINK_UP', '3 NIC A1-1 eth2 LINK_DOWN'],
    ['2 NIC A1-1 eth1 LINK_DOWN', '3 NIC A1-1 eth2 LINK_UP'],
    ['2 NIC A1-1 eth1 NEGOTIATING', '2 NIC A1-2 eth2 EMPTY'],
    ['2 NIC A1-1 eth1 LINK_DOWN', '2 NIC A1-2 eth2 LINK_UP'],
    ['- NIC A1-1 eth1 LINK_UP'],
    ['2 NIC bad-location eth1 LINK_UP'],
    ['2 NIC A1-1 eth1 LINK_UP EXTRA'],
    ['NIC A1-1 eth1 LINK_UP'],
    ['2 NIC A1-1 eth1 LINK_UP', '3 NIC A1-1 eth2 LINK_UP'],
  ]) {
    const ports = sample(rows)
    assert.deepEqual(ports.map(p => p.slotPort), ['A1-0'])
    assert.equal(ports.incomplete, true, rows.join('; '))
    assert.equal(Object.keys(ports).includes('incomplete'), false)
  }
})

test('非 NIC、明确离线或空口的冲突、重复有效记录与保留的未知状态不新增覆盖缺口', () => {
  for (const rows of [
    ['2 PCIE A1-1 pcie1 LINK_UP'],
    ['2 NIC A1-1 eth1 LINK_DOWN', '3 NIC A1-1 - EMPTY_PORT'],
    ['2 NIC A1-1 eth1 LINK_DOWN', '2 NIC A1-2 - 空口'],
    ['2 NIC bad-location - EMPTY', '3 NIC bad-location - link_down'],
    ['1 NIC A1-0 eth0 LINK_UP'],
    ['2 NIC A1-1 eth1 NEGOTIATING'],
  ]) assert.equal(sample(rows).incomplete, false, rows.join('; '))
})

test('明确分列但 CARD 缺失、同一记录链路值冲突时不能误报覆盖完整', () => {
  const prefix = 'No001 PortId: 1 Slot-Port: A1-0 Link_Status: LINK_UP\n'
  assert.equal(parsePorts(prefix + 'No002 PortId: 2 Slot-Port: A1-1 Link_Status: LINK_UP Link_Status: LINK_DOWN').incomplete, true)
  assert.equal(parsePorts(prefix + 'No002 PortId: 2 Slot-Port: A1-1 Link_Status: EMPTY Link_Status: LINK_DOWN').incomplete, false)
  const table = 'PortId\tCARD\tSlot-Port\tName\tLink_Status\n1\tNIC\tA1-0\teth0\tLINK_UP\n2\t\tA1-1\teth1\tLINK_UP'
  const ports = parsePorts(table)
  assert.deepEqual(ports.map(p => p.slotPort), ['A1-0'])
  assert.equal(ports.incomplete, true)
  const numbered = parsePorts('No001 PortId:\nNo001 CARD: NIC\nNo001 Slot-Port: A1-1\nNo001 Name:\n' +
    'No001 Link_Status: EMPTY_PORT\nNo002 PortId: 3\nNo002 Slot-Port: A1-2\nNo002 Link_Status: LINK_UP')
  assert.equal(numbered[0].positionOnly, true)
  assert.equal(numbered[1].portId, '3')
  assert.equal(numbered.incomplete, false)
})
