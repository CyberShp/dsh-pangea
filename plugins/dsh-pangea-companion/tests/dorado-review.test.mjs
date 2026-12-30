import assert from 'node:assert/strict'
import test from 'node:test'
import { doradoDevice, doradoProfile } from '../src/dorado-catalog.js'
import { mergeDorado, pendingArrayPorts } from '../src/dorado-discovery.js'
import { arrayInventory, arrayScanIssues, doradoPreview, scanSummary } from '../src/dorado-discovery-view.js'
import { parseBoards, parsePorts } from '../src/execution/dorado-output.js'
import { topologySnapshot } from '../src/execution/manual-topology.js'
import { portIdentity } from '../src/manual-slots.js'
import { pendingPortLabels } from '../src/manual-wiring.js'
import { probeInventory } from '../src/probe-inventory.js'
import { rackSignals } from '../src/topology-map.js'

const base = () => ({ ...doradoDevice('5000-v6-nvme'), name: 'Dorado', id: 'd', kind: 'array' })
const profiles = [{ id: 'a', ip: '192.0.2.21' }]
const rows = [0, 1, 2, 3].map(i => ['0x10' + i, 'NIC', 'A1-' + i, 'eth-s' + (i + 4),
  i ? 'LINK_DOWN' : 'LINK_UP\t25G'].join('\t'))
const fromWire = obj => JSON.parse(JSON.stringify(obj))
const saved = d => topologySnapshot({ revision: 0, devices: [fromWire(d)], networks: [] }).devices[0]
const slot = d => d.slots.find(s => s.name === 'A.IOM1')
const read = (d, lines = rows, minute = 0, board = true) => {
  const ports = parsePorts(['PortId\tCARD\tSlot-Port\tName\tLink_Status\tSpeed', ...lines].join('\n'))
  const report = { controller: 'A', profileId: 'a', ports, portDiagnostics: ports.diagnostics,
    boards: board ? parseBoards('BoardID: 1\nModel: 4×25G') : [] }
  return mergeDorado(d, { collectedAt: '2026-12-29T02:0' + minute + ':00.000Z', reports: [report] }, profiles)
}
function conflict() {
  const d = base()
  d.ports.push({ id: 'old', name: 'A.IOM1.P1', link: 'unknown' }, { id: 'other', name: 'P1', link: 'unknown' })
  slot(d).portIds.push('old', 'other')
  return saved(d)
}
const text = d => doradoPreview((_, __, ...children) => children.flat().filter(Boolean).join(' '), d, doradoProfile(d))
const online = rows.map(row => row.replace('DOWN', 'UP\t25G'))

test('全 UP、漏采、无端口、冲突、状态未知和历史未刷新均不显示误导性的零值', () => {
  const complete = saved(read(base(), online).device)
  assert.match(text(complete), /4 亮.*LINK_DOWN 本次未发现/)
  const check = (device, reason) => {
    const preview = text(device)
    assert.match(preview, /断链未确认.*A 控 · LINK_DOWN 未确认/)
    assert.doesNotMatch(preview, /0 灭|LINK_DOWN 0/)
    assert.match(preview, reason)
  }
  check(saved(read(base(), [online[0]]).device), /另有 3 口未采集/)
  check(saved(read(complete, [online[0]], 1).device), /3 个历史端口未确认/)
  check(saved(read(base(), [...online.slice(0, 3), online[3].replace('LINK_UP', 'UNSPECIFIED')]).device), /1 个端口链路状态未知/)
  for (const [patch, reason] of [[{ invalid: 1 }, /1 条记录未识别/], [{ conflicts: 1 }, /1 处端口回显冲突/]]) {
    const d = structuredClone(complete)
    Object.assign(d.discovery.portReports[0], { read: 5, ...patch })
    check(saved(d), reason)
  }
  check(saved({ ...base(), discovery: { ...complete.discovery, portReports: [], portCoverageIncomplete: true } }), /A 控未采到完整端口记录/)
})

test('未确认的断链位置按所属控制器去重，只提示待核对，不计入实测；失败后不展示旧提示', () => {
  const d = read(base(), online).device
  d.discovery.controllers.push('B')
  d.discovery.profiles.push({ id: 'b', ip: '192.0.2.22', controller: 'B' })
  d.discovery.portReports[0].unparsedDownSlots = ['B1-1', 'B1-2']
  d.discovery.portReports.push({ controller: 'B', read: 1, parsed: 0, invalid: 1, conflicts: 0, unparsedDownSlots: ['B1-2'] })
  const reopened = saved(d)
  assert.match(text(reopened), /2 个位置的断链标记未确认.*A 控 · LINK_DOWN 本次未发现.*B 控 · LINK_DOWN 未确认.*待核对.*B1-1、B1-2/)
  assert.deepEqual(arrayInventory(reopened).totals, { up: 4, down: 0, empty: 0, unknown: 0, placed: 4 })
  assert.equal(reopened.ports.length, 4)
  assert.equal(rackSignals(reopened).down, 0)
  reopened.discovery.failedAt = '2026-12-29T02:02:00.000Z'
  assert.match(text(reopened), /采集失败.*断链数未确认/)
  assert.doesNotMatch(text(reopened), /B1-1|B1-2|LINK_DOWN 0|0 灭/)
})

test('归属冲突时保留实测 DOWN 和旧端点，保存重开后仍可查看，取消冲突再采只认一次', () => {
  const before = conflict()
  const { device, warnings } = read(before)
  const d = saved(device)
  assert.match(warnings.join(' '), /A.IOM1.P1.*待核对/)
  assert.deepEqual(d.ports.filter(p => ['old', 'other'].includes(p.id)), before.ports)
  assert.deepEqual(pendingPortLabels(d), ['A1-1 DOWN · 待核对'])
  assert.equal(pendingArrayPorts(d)[0].portId, '0x101')
  assert.equal(rackSignals(d).down, 3)
  assert.deepEqual(arrayInventory(d).totals, { up: 1, down: 3, empty: 0, unknown: 0, placed: 3 })
  assert.match(text(d), /回显 4 条，解析 4 条.*合并后 4 个物理口.*LINK_DOWN 3 口.*待核对.*eth-s5.*0x101/)
  const review = probeInventory([d], []).find(row => row.reasonCode === 'pending')
  assert.match(review.reason, /归属冲突/)
  assert.equal(review.canListen || review.canSend, false)
  d.ports = d.ports.filter(p => p.id !== 'other')
  slot(d).portIds = slot(d).portIds.filter(id => id !== 'other')
  const after = saved(read(d, rows, 1).device)
  assert.deepEqual(pendingArrayPorts(after), [])
  assert.equal(after.ports.length, 4)
  assert.equal(after.ports.find(p => p.id === 'old').observed.portId, '0x101')
  assert.equal(arrayScanIssues(after.discovery), '')
  assert.equal(rackSignals(after).down, 3)
})

test('卡件查询失败且唯一端口有归属冲突，标准槽位仍能保存，拒绝重复、虚假位置和身份', () => {
  const d = saved(read(conflict(), [rows[1]], 0, false).device)
  assert.equal(pendingArrayPorts(d).length, 1)
  assert.equal(d.discovery.portCoverageIncomplete, undefined)
  const up = saved(read(conflict(), [rows[1].replace('DOWN', 'UP') + '\t25G'], 0, false).device)
  assert.equal(up.discovery.portCoverageIncomplete, true)
  const [p] = d.discovery.unresolvedPorts
  for (const bad of [{ slotPort: 'A99-1' }, { reportedName: 'x;id' }, { ifconfigMac: 'invalid' }, { positionOnly: true }]) {
    const copy = structuredClone(d)
    Object.assign(copy.discovery.unresolvedPorts[0], bad)
    assert.throws(() => saved(copy), /位置|回显|MAC|PortId/)
  }
  d.discovery.unresolvedPorts.push(p)
  assert.throws(() => saved(d), /位置重复/)
})

test('异常短行诊断持久化，漏报和旧记录不计为 LINK_DOWN，采集失败不沿用旧统计', () => {
  const initial = saved(read(base()).device)
  const corrupt = rows[2].replace('A1-2', 'bad')
  const d = saved(read(initial, [rows[0], rows[1], corrupt], 1).device)
  assert.deepEqual(d.discovery.portReports, [{ controller: 'A', read: 3, parsed: 2, invalid: 1, conflicts: 0 }])
  assert.match(scanSummary(d), /1 亮 \/ 1 灭.*1 条记录未识别/)
  assert.match(text(d), /回显 3 条，解析 2 条.*合并后 2 个物理口/)
  assert.equal(rackSignals(d).down, 1)
  d.discovery.failedAt = '2026-12-29T02:02:00.000Z'
  assert.doesNotMatch(text(saved(d)), /回显 3 条|LINK_DOWN/)
  d.discovery.portReports[0].parsed++
  assert.throws(() => saved(d), /统计不一致/)
})

test('旧端口仅在名称和本次实测槽位完全相符时补归属，不放开改名、移槽或旧记录', () => {
  const d = base()
  d.ports.push({ id: 'old', name: 'a.iom1.p1', link: 'unknown' })
  const previous = portIdentity(d)
  const next = saved(read(d).device)
  assert.equal(portIdentity(next, previous).get('old'), previous.get('old'))
  const changed = mutate => {
    const copy = structuredClone(next)
    mutate(copy, copy.ports.find(p => p.id === 'old'))
    assert.notEqual(portIdentity(copy, previous).get('old'), previous.get('old'))
  }
  changed((_, p) => { p.name = 'A.IOM1.P1' })
  changed((_, p) => { p.observed.slotPort = 'B1-1' })
  changed(copy => { slot(copy).name = 'A.IOM2' })
  changed(copy => { copy.discovery.collectedAt = '2026-12-29T02:02:00.000Z' })
  changed(copy => { copy.discovery.failedAt = '2026-12-29T02:02:00.000Z' })
})
