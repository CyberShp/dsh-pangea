import test from 'node:test'
import assert from 'node:assert/strict'
import { doradoDevice, doradoSetCard, doradoProfile } from '../src/dorado-catalog.js'
import { arrayDisplayDevice, cardPortCount, mergeDorado, placeDoradoGroup } from '../src/dorado-discovery.js'
import { createDoradoEditor, portStatusText, portObservationText } from '../src/dorado-editor.js'
import { scanSummary } from '../src/dorado-discovery-view.js'
import { probeInventory } from '../src/probe-inventory.js'
import { pendingPortLabels } from '../src/manual-wiring.js'
import { probeDiagnostics } from '../src/probe-diagnostics.js'
import { parseBoards, parsePorts } from '../src/execution/dorado-output.js'
import { arrayNicInventory } from '../src/execution/array-nics.js'
import { topologySnapshot } from '../src/execution/manual-topology.js'

const base = (model = '5000-v6-nvme') => ({ ...doradoDevice(model), name: 'Dorado', id: 'd', kind: 'array' })
const profiles = [{ id: 'a', ip: '192.0.2.21' }]
const one = '0x100 NIC A1-0 eth-s4 LINK_UP'
const names = [0, 1, 2, 3].map(n => 'A.IOM1.P' + n)
const scan = (d, rows = one, board = 'Model: 4×25G RoCE', minute = 0) => mergeDorado(d, {
  collectedAt: '2026-12-28T02:0' + minute + ':00.000Z',
  reports: [{ controller: 'A', profileId: 'a', boards: parseBoards('BoardID: 1\n' + board),
    ports: rows ? parsePorts('PortId CARD Slot-Port Name Link_Status\n' + rows) : null }],
}, profiles).device
const saved = d => topologySnapshot({ revision: 0, devices: [d], networks: [] }).devices[0]

test('卡件端口数只取明确规格，速率、模糊型号、组合卡和相互矛盾的数量均不推测', () => {
  for (const model of ['4x25G RoCE Rev.2', '4×25GE', 'NIC 4 * 25 Gbps', '4X25G TOE']) {
    assert.equal(cardPortCount({ model }), 4, model)
  }
  for (const model of ['25G TOE', 'UnknownModel', '4x25G + 2x100G', '999x25G', 'x4 PCIe']) {
    assert.equal(cardPortCount({ model }), 0, model)
  }
  assert.equal(cardPortCount({ model: '4x25G RoCE', portCount: 2 }), 0)
  for (const fields of ['PortCount: 4', 'Port Num = 4', 'Port_Number: 4']) {
    const d = saved(scan(base(), one, 'Model: Board Z\n' + fields))
    assert.equal(d.slots.find(s => s.name === 'A.IOM1').observed.portCount, 4)
    assert.deepEqual(arrayDisplayDevice(d).ports.map(p => p.name), names)
  }
  assert.equal(parseBoards('BoardID  Model  Port Count\n1  Board Z  4')[0].portCount, 4)
  assert.equal(parseBoards('BoardID: 1 Model: Z PortCount: 0')[0].portCount, undefined)
  assert.equal(arrayDisplayDevice(scan(base(), one, 'Model: 25G RoCE')).ports.length, 1)
  assert.equal(arrayDisplayDevice(scan(base(), one.replace('A1-0', 'A1-4'))).ports.length, 1)
})

test('四口卡只有 P0 时仍展示全部位置，规格补位不改存档，不进入接线或探测', () => {
  const d = saved(scan(base()))
  const before = structuredClone(d)
  const view = arrayDisplayDevice(d)
  assert.deepEqual(d, before)
  assert.equal(d.ports.length, 1)
  assert.deepEqual(view.ports.map(p => p.name), names)
  assert.equal(view.ports[0].id, d.ports[0].id)
  assert.deepEqual(view.ports.map(p => portStatusText(d, p)), ['UP', '未采集', '未采集', '未采集'])
  assert.equal(arrayDisplayDevice(view), view)
  assert.match(scanSummary(d), /另有 3 口未采集/)
  assert.throws(() => saved(view), /标识无效/)
  const rows = probeInventory([d], [], [{ a: { deviceId: 'h', portId: 'x' }, b: { deviceId: 'd', portId: d.ports[0].id } }])
  assert.deepEqual(rows.map(p => p.label), names)
  assert.equal(rows[0].number, 0)
  for (const p of rows.slice(1)) {
    assert.equal(p.a, undefined)
    assert.equal(p.canListen || p.canSend, false)
    assert.equal(p.reasonCode, 'unreported')
  }
  const cardOnly = saved(scan(base(), ''))
  assert.equal(cardOnly.ports.length, 0)
  assert.deepEqual(arrayDisplayDevice(cardOnly).ports.map(p => p.name), names)
})

test('待定位的矩阵空口在清单和接线面板中一致，失败后不显示旧空口', () => {
  const d = { ...base(), discovery: { collectedAt: '2026-12-28T02:00:00.000Z',
    unplaced: [{ source: 'A1', ports: [{ slotPort: 'A1-0', linkStatus: 'EMPTY_PORT' }] }] } }
  for (const [failed, expected] of [[false, '空口'], [true, '未知']]) {
    if (failed) d.discovery.failedAt = '2026-12-28T02:01:00.000Z'
    assert.deepEqual(pendingPortLabels(d), ['A1-0 ' + expected])
    const [item] = probeInventory([d], [])
    assert.deepEqual([item.status, item.link, item.canListen], [expected, 'unknown', false])
    const [pending] = JSON.parse(probeDiagnostics({ devices: [d] })).devices[0].ports
    assert.deepEqual([pending.state, pending.link], [failed ? 'unknown' : 'empty', 'unknown'])
  }
})

test('明确空口、DOWN、未采集分开显示，缺失 PortId 的离线位置不能补造 MAC 或进入监听', () => {
  const text = [one, '- NIC A1-1 - LINK_DOWN', '- NIC A1-2 - EMPTY'].join('\n')
  const d = saved(scan(base(), text))
  const view = arrayDisplayDevice(d)
  assert.deepEqual(view.ports.map(p => portStatusText(d, p)), ['UP', 'DOWN', '空口', '未采集'])
  assert.match(portObservationText(d, view.ports[1]), /未分配 PortId/)
  assert.deepEqual(probeInventory([d], []).map(p => p.reasonCode), ['mapping', 'down', 'empty', 'unreported'])
  const ports = parsePorts('PortId CARD Slot-Port Name Link_Status\n' + text)
  const inventory = arrayNicInventory('A', ports, 'A1-1 nic=eth-s5\nA1-2 nic=eth-s6')
  assert.equal(inventory.nics.size, 0)
  assert.throws(() => parsePorts('PortId CARD Slot-Port Name Link_Status\n- NIC A1-1 eth-s5 LINK_UP'))
  const missingId = d.ports[1].observed
  assert.equal(missingId.portId, undefined)
  missingId.linkStatus = 'LINK_UP'
  assert.throws(() => saved(d), /PortId/)
})

test('重采复用已登记口，历史状态变未知，双控和手动放置的矩阵卡互不串槽', () => {
  const d = scan(base())
  const next = saved(scan(d, one + '\n0x103 NIC A1-3 - LINK_DOWN', 'Model: 4x25G', 1))
  const again = saved(scan(next, one, 'Model: 4x25G', 2))
  const view = arrayDisplayDevice(again)
  assert.deepEqual(view.ports.map(p => p.name), names)
  assert.equal(view.ports[0].id, d.ports[0].id)
  assert.equal(view.ports[3].id, next.ports[1].id)
  assert.equal(portStatusText(again, view.ports[3]), '本次未采到')
  assert.equal(view.ports[3].link, 'unknown')
  const manual = doradoSetCard(base(), 'A.IOM1', '25g-roce')
  assert.deepEqual(arrayDisplayDevice(scan(manual)).ports.map(p => p.id), manual.ports.map(p => p.id))
  const dual = mergeDorado(d, {
    collectedAt: '2026-12-28T02:03:00.000Z',
    reports: [{ controller: 'B', profileId: 'a', boards: parseBoards('BoardID: 1 Model: 2x100G'),
      ports: parsePorts('PortId Slot-Port Link_Status\n1 B1-1 LINK_UP') }],
  }, profiles).device
  const visible = arrayDisplayDevice(dual)
  assert.deepEqual(visible.ports.map(p => p.name), [...names, 'B.IOM1.P0', 'B.IOM1.P1'])
  assert.equal(visible.ports[0].id, d.ports[0].id)
  assert.equal(portStatusText(dual, visible.ports[0]), '本次未采到')
  const matrix = scan(base('18000-v6'))
  assert.equal(arrayDisplayDevice(matrix).ports.length, 0)
  const placed = saved(placeDoradoGroup(matrix, 'A1', 'IOM.H2'))
  assert.deepEqual(arrayDisplayDevice(placed).ports.map(p => p.name), names.map(n => n.replace('A.IOM1', 'IOM.H2')))
})

test('采集卡件的机框和下方端口详情显示相同的 P0 至 P3，只有 P0 有接线', () => {
  const d = saved(scan(base()))
  const nodes = []
  const React = {
    Fragment: 'fragment',
    createElement(tag, props, ...children) {
      const node = { tag, props: props || {}, children: children.flat(Infinity) }
      nodes.push(node)
      return node
    },
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect() {},
  }
  const text = node => node?.children ? node.children.map(text).join('') : typeof node === 'string' ? node : ''
  createDoradoEditor(React)({ model: doradoProfile(d), draft: d, reserved: new Set([d.ports[0].id]) })
  assert.match(text(nodes.find(n => n.props['data-slot'] === 'A.IOM1')), /P0P1P2P3/)
  const chips = nodes.filter(n => n.props.className === 'md-port-chip')
  assert.equal(chips.length, 4)
  assert.match(text(chips[0]), /A\.IOM1\.P0.*已接线.*UP/)
  for (const [i, chip] of chips.slice(1).entries()) {
    assert.ok(text(chip).includes(names[i + 1]))
    assert.match(text(chip), /未登记.*未采集/)
  }
  assert.equal(d.ports.length, 1)
})
