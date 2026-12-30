import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePorts } from '../src/execution/dorado-output.js'

const header = ['PortId', 'CARD', 'Slot-Port', 'Name', 'Link_Status']
const row = i => ['0x10' + (i + 1), 'NIC', 'A1-' + i, 'eth-s' + (i + 4), i ? 'LINK_DOWN' : 'LINK_UP']
const expected = [0, 1, 2, 3].map(i => [row(i)[0], row(i)[2], row(i)[3], row(i)[4]])
const identity = ports => ports.map(p => [p.portId, p.slotPort, p.nicCandidate, p.linkStatus])
const table = (data, sep, frame = '') => data.map(cells => frame + cells.join(sep) + frame).join('\r\n')

test('四口均有独立 PortId 和 Name，断链口省略尾部 Speed 或 MAC 时按原位置保留四口', () => {
  for (const [sep, frame] of [['\t', ''], [' | ', ''], ['|', '|'], [' ', ''], ['    ', '']]) {
    for (const tail of [['Speed'], ['MAC'], ['Speed', 'MAC'], ['MAC', 'Speed']]) {
      const text = table([[...header, ...tail],
        [...row(0), ...tail.map(k => k === 'Speed' ? '25G' : '02:00:00:00:00:04')],
        row(1), row(2), row(3)], sep, frame)
      const ports = parsePorts(text)
      assert.deepEqual(identity(ports), expected, text)
      assert.equal(ports.incomplete, false)
      assert.deepEqual(ports.diagnostics, { read: 4, parsed: 4, invalid: 0, conflicts: 0 })
      assert.deepEqual(ports.warnings, [])
    }
  }
})

test('独立的十进制 PortId 不受末尾未填写的附加列影响，速率列带单位也能保留断链口', () => {
  for (const sep of ['\t', '|', ' ']) {
    const data = ['202', ...row(1).slice(1)]
    const [p] = parsePorts(table([[...header, 'Speed(Mbps)', 'Health'], data], sep))
    assert.deepEqual(identity([p]), [['202', 'A1-1', 'eth-s5', 'LINK_DOWN']])
    const [q] = parsePorts(table([header.toSpliced(3, 0, 'Speed(Mbps)'), data], sep))
    assert.deepEqual(identity([q]), identity([p]))
  }
})

test('中间 Speed 留空或省略，保留明确的网卡名；不把速率、序号或空格误当身份', () => {
  for (const sep of ['\t', '|', '   ', ' ']) {
    const insert = (cols, i, ...extra) => cols.toSpliced(i, 0, ...extra)
    for (const i of [3, 4]) {
      const text = table([insert(header, i, 'Speed'), insert(row(0), i, '25G'),
        insert(row(1), i, ''), row(2), insert(row(3), i, '-')], sep)
      assert.deepEqual(identity(parsePorts(text)), expected, text)
    }
    const text = table([insert(header, 4, 'Speed', 'MAC'), insert(row(0), 4, '25G', '02:00:00:00:00:04'),
      insert(row(1), 4, '02:00:00:00:00:05'), row(2), row(3)], sep)
    const ports = parsePorts(text)
    assert.deepEqual(identity(ports), expected, text)
    assert.equal(ports[1].mac, '02:00:00:00:00:05')
  }
  const [bare] = parsePorts('No. PortId CARD Slot-Port Name Speed Link_Status\n1 NIC A1-1 AUTO LINK_DOWN')
  assert.equal(bare.positionOnly, true)
  assert.equal(bare.nicCandidate, undefined)
})

test('列顺序改变及 TSV 整体缩进时，缺少速率或 MAC 的行不改变身份', () => {
  const tail = [['PortId', 'CARD', 'Slot-Port', 'Link_Status', 'Name', 'Speed', 'MAC'],
    ['0x101', 'NIC', 'A1-0', 'LINK_UP', 'eth-s4', '25G', '02:00:00:00:00:04'],
    ['0x102', 'NIC', 'A1-1', 'LINK_DOWN', 'eth-s5', '25G'],
    ['0x103', 'NIC', 'A1-2', 'LINK_DOWN', 'eth-s6'],
    ['0x104', 'NIC', 'A1-3', 'LINK_DOWN', 'eth-s7', '02:00:00:00:00:07']]
  for (const sep of ['\t', '|', ' ']) {
    const text = table(tail, sep)
    assert.deepEqual(identity(parsePorts(text)), expected)
    if (sep === '\t') assert.deepEqual(identity(parsePorts(text.replace(/^/gm, '\t'))), expected)
  }
})

test('空 ID 哨兵只给明确的断链或空口保留位置，真实 PortId 重复仍排除两个位置', () => {
  for (const value of ['4294967295', 'FFFFFFFF', '0xFFFFFFFF', '-1', 'unknown']) {
    const ports = parsePorts(table([header, row(0), ...[1, 2, 3].map(i => [value, ...row(i).slice(1)])], '\t'))
    assert.equal(ports.length, 4)
    assert.ok(ports.slice(1).every(p => p.positionOnly && !p.portId && !p.nicCandidate && p.link === 'down'))
    assert.equal(ports.incomplete, false)
  }
  const ports = parsePorts(table([header, row(0), row(1), ['0x102', ...row(2).slice(1)]], ' '))
  assert.deepEqual(identity(ports), expected.slice(0, 1))
  assert.equal(ports.incomplete, false)
  assert.deepEqual(ports.diagnostics, { read: 3, parsed: 1, invalid: 0, conflicts: 2 })
})

test('诊断只计候选端口，去重、非 NIC、错列、短在线行及冲突分开处理', () => {
  const text = table([[...header, 'Speed', 'MAC'], [...row(0), '25G', '-'], [...row(0), '25G', '-'],
    ['0x102', 'PCIE', 'A1-1', 'eth-s5', 'LINK_DOWN'],
    ['0x102', 'FC', 'A1-1', 'eth-s5', 'LINK_UP', '25G', '-'],
    ['0x103', 'NIC', 'LINK_DOWN', 'eth-s6', 'A1-2'],
    ['0x104', 'NIC', 'A1-3', 'eth-s7', 'LINK_UP'],
    row(1), ['0x111', ...row(1).slice(1)]], '\t')
  const ports = parsePorts(text)
  assert.deepEqual(identity(ports), expected.slice(0, 1))
  assert.equal(ports.incomplete, true)
  assert.deepEqual(ports.diagnostics, { read: 6, parsed: 1, invalid: 2, conflicts: 1 })
  assert.equal(Object.keys(ports).includes('diagnostics'), false)
  assert.doesNotMatch(JSON.stringify(ports), /diagnostics/)
})

test('整批无有效记录时错误只携带汇总计数，不携带原始回显', () => {
  const text = table([header, row(1), ['0x102', ...row(2).slice(1)],
    ['0x104', 'NIC', 'private-value', 'eth-s7', 'LINK_DOWN']], '|')
  for (const [value, read, invalid, conflicts] of [[text, 3, 1, 2], ['', 0, 0, 0]]) {
    assert.throws(() => parsePorts(value), error => {
      assert.deepEqual(error.diagnostics, { read, parsed: 0, invalid, conflicts })
      assert.doesNotMatch(error.message, /private-value/)
      return true
    })
  }
})

test('断链口的额外制表符、尾部多词描述不能吞掉三个已有 PortId 和 Name 的端口', () => {
  for (const sep of ['\t', '|', ' ']) {
    const text = table([[...header, 'Speed'], [...row(0), '25G'],
      [...row(1), '', ''], [...row(2).toSpliced(3, 0, ''), '-'],
      [...row(3), 'Not Available']], sep)
    const ports = parsePorts(text)
    assert.deepEqual(identity(ports), expected, text)
    assert.deepEqual(ports.diagnostics, { read: 4, parsed: 4, invalid: 0, conflicts: 0 })
  }
  const shifted = table([[...header, 'Speed'], [...row(0), '25G'],
    ...[1, 2, 3].map(i => row(i).toSpliced(4, 0, ''))], '\t')
  assert.deepEqual(identity(parsePorts(shifted)), expected)
})

test('空格表中多词断链状态仍归属于 Link_Status，保留原文和网卡名', () => {
  const status = ['LINK_UP', 'LINK DOWN', 'LINK_DOWN (0)', 'DOWN (0x01)']
  for (const sep of [' ', '   ', '\t']) {
    const text = table([[...header, 'Speed'], ...status.map((s, i) => [...row(i).with(4, s), i ? 'Not Available' : '25G'])], sep)
    const ports = parsePorts(text)
    assert.deepEqual(identity(ports), expected.map((r, i) => r.with(3, status[i])), text)
    assert.deepEqual(ports.map(p => p.link), ['up', 'down', 'down', 'down'])
  }
})

test('多词速率位于槽位、状态、Name 或 MAC 之前时，按表头读出完整的四口身份', () => {
  const mac = i => '02:00:00:00:00:0' + (i + 4)
  for (const speed of ['SPEED', 'Link_Speed', 'PortSpeed(Mbps)']) {
    for (const index of [2, 3, 4, 5]) for (const omitNote of [false, true]) {
      const labels = ['CARD', 'PortId', 'Slot-Port', 'Link_Status', 'Name', 'MAC', 'Note'].toSpliced(index, 0, speed)
      const rows = [0, 1, 2, 3].map(i => {
        const [id, card, slot, nic, state] = row(i)
        const data = [card, id, slot, state, nic, mac(i)].toSpliced(index, 0, i ? 'Unknown Speed' : '100G')
        if (!i || !omitNote) data.push('OK')
        return data
      })
      const text = table([labels, ...rows], '  ').replace('CARD  PortId', 'CARD PortId')
      const ports = parsePorts(text)
      assert.deepEqual(identity(ports), expected, text)
      assert.deepEqual(ports.map(p => p.mac), [0, 1, 2, 3].map(mac), text)
      assert.deepEqual(ports.diagnostics, { read: 4, parsed: 4, invalid: 0, conflicts: 0 })
      assert.deepEqual(ports.warnings, [])
    }
  }
})

test('速率不决定链路状态，unknown 和 speed 位于两个独立字段时不能跨列合并', () => {
  for (const sep of [' ', '\t', '|']) {
    const text = table([header.toSpliced(3, 0, 'SPEED'), row(0).toSpliced(3, 0, 'unknown speed'),
      row(1).toSpliced(3, 1, 'unknown', 'speed'), row(2).toSpliced(3, 1, 'unknown speed', 'eth-s6').with(5, 'N/A')], sep)
    const ports = parsePorts(text)
    assert.deepEqual(identity(ports), [expected[0], expected[1].with(2, 'speed'), expected[2].with(3, 'N/A')])
    assert.deepEqual(ports.map(p => p.link), ['up', 'down', 'unknown'])
  }
})

test('等宽行只修复错位的速率，不能把备注里的 DOWN 当链路状态，也不能因末尾缺 MAC 丢失网卡名', () => {
  const labels = 'CARD PortId  Slot-Port  SPEED  Name  Link_Status'
  const [up] = parsePorts(labels + '  Note\nNIC 0x101 A1-0 unknown speed LINK_UP DOWN')
  assert.deepEqual(identity([up]), [expected[0].with(2, 'speed')])
  const [down] = parsePorts(labels + '  MAC\nNIC 0x102 A1-1 unknown speed eth-s5 LINK_DOWN')
  assert.deepEqual(identity([down]), [expected[1]])
  assert.equal(down.mac, undefined)
})

test('四口重采的 576 种组合：分隔符、卡类型、速率、断链标记和对齐空位同时变化', () => {
  for (const sep of [' ', '   ', '\t', '|']) for (const card of ['NIC', '', '-', 'ETH']) {
    for (const speed of ['', '25G', 'Not Available']) for (const gap of [-1, 4, 6]) {
      for (const state of ['LINK_DOWN', 'LINK DOWN', 'DOWN', 'LINK_DOWN (0x1)']) {
        const rows = [1, 2, 3].map(i => {
          const fields = [String(101 + i), card, 'A1-' + i, 'eth-s' + (4 + i), state, speed]
          if (gap >= 0) fields.splice(gap, 0, '')
          return fields
        })
        const text = table([[...header, 'Speed'], [...row(0), '25G'], ...rows], sep)
        const ports = parsePorts(text)
        assert.deepEqual(ports.map(p => p.link), ['up', 'down', 'down', 'down'], text)
        assert.deepEqual(identity(ports), expected.map((r, i) => i ? [String(101 + i), r[1], r[2], state] : r), text)
      }
    }
  }
})

test('以太网别名、CARD 空白或未上报时，仍按明确的物理位置、独立 ID、网卡名和断链状态登记', () => {
  for (const sep of [' ', '\t', '|']) {
    for (const card of ['ETH', 'Ethernet', '以太网卡', '', '-', 'N/A', 'UNKNOWN']) {
      const text = table([header, row(0), ...[1, 2, 3].map(i => row(i).with(1, card))], sep)
      assert.deepEqual(identity(parsePorts(text)), expected, text)
    }
  }
  const missing = table([header, row(0), ...[1, 2, 3].map(i => row(i).toSpliced(1, 1))], '\t')
  assert.deepEqual(identity(parsePorts(missing)), expected)
  const [port] = parsePorts('PortId: 0x102 CARD: - Slot-Port: A1-1 Name: eth-s5 Link_Status: LINK_DOWN')
  assert.deepEqual(identity([port]), [expected[1]])
})

test('不把错列、重复位置或状态、备注的 DOWN 当作断链，不静默忽略未知卡型的可疑记录', () => {
  const data = [[...header, 'Note'], [...row(0), 'OK'], ...['PCIE', 'FC', 'SAS'].map(card => [...row(1).with(1, card), '-']),
    [...row(1).with(1, 'UNKNOWN').with(3, '-'), '-'], [...row(1).with(1, 'UNLISTED').with(3, 'port1'), '-'],
    [...row(1).with(1, '').with(0, '-'), '-'], [...row(1), 'A1-2'], [...row(1), 'LINK_UP', 'extra'],
    ['0x102', 'NIC', 'LINK_DOWN', 'eth-s5', 'A1-1', '-']]
  const ports = parsePorts(table(data, '\t'))
  assert.deepEqual(identity(ports), expected.slice(0, 1))
  assert.deepEqual(ports.diagnostics, { read: 7, parsed: 1, invalid: 6, conflicts: 0 })
  for (const label of ['RunningState', 'Note']) {
    const [p] = parsePorts(table([[...header, label], [...row(1).with(4, ''), 'DOWN']], '\t'))
    assert.equal(p.link, 'unknown')
    for (const sep of [' ', '\t', '|']) {
      const rows = [0, 1, 2, 3].map(i => [...row(i), i === 2 ? 'LINK_DOWN' : 'DOWN'])
      assert.deepEqual(identity(parsePorts(table([[...header, label], ...rows], sep))), expected)
    }
  }
})
