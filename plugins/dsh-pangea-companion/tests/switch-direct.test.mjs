import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { parseHostInventory } from '../src/execution/host-collect.js'
import { mergeHost } from '../src/host-discovery.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { mergeSwitch } from '../src/switch-discovery.js'
import { findDirectPeers, findSwitchPeers, findTopologyPeers } from '../src/switch-peers.js'
import { selectedWires } from '../src/switch-peer-view.js'
import { socketKey } from '../src/manual-wiring.js'
import { displayPortLink } from '../src/dorado-editor.js'
import { createManualTopology } from '../src/manual-topology-view.js'

const collectedAt = '2026-12-26T01:00:00.000Z'
const failedAt = '2026-12-26T01:30:00.000Z'
const mac = i => '02:aa:bb:cc:dd:0' + i
const peer = i => ({ chassisId: '02:02:03:04:05:06', systemName: 'Dorado', portId: 'A0-' + i })
function crossed() {
  const ports = [0, 1].map(i => ({ portId: '0xA' + i, index: i, slotPort: 'A0-' + i,
    controller: 'A', boardId: 0, linkStatus: 'LINK_UP', mac: mac(i) }))
  const boards = [{ boardId: 0, model: '25G RoCE', runningState: 'RUNNING', healthState: 'NORMAL' }]
  let id = 0
  const array = mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', name: 'Dorado', id: 'd' },
    { collectedAt, reports: [{ controller: 'A', profileId: 'd1', boards, ports }] },
    [{ id: 'd1', ip: '192.0.2.1' }], () => 'd' + id++).device
  const stdout = [0, 1].flatMap(i => [
    (i+1) + ': ens2f' + i + ': <BROADCAST,UP,LOWER_UP> mtu 9000 state UP',
    'NIC ens2f' + i + ' physical 25000 1',
    'NEIGH dev ens2f' + i + ' lladdr ' + mac(1-i) + ' REACHABLE',
  ]).join('\n')
  const host = mergeHost({ id: 'h', kind: 'host', name: 'H', ports: [] },
    { collectedAt, ...parseHostInventory(stdout) }, { id: 'h1', ip: '192.0.2.2' }, () => 'p'+id++).device
  return [host, array]
}
const all = rows => selectedWires(rows, new Set(rows.map(r => socketKey(r.a))), [])

async function topology(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-direct-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return new ManualTopologyStore(path.join(dir, 'devices.json'))
}

test('无交换机和 LLDP，按各物理口的已有邻居列出交叉接线候选，保存后保持一一对应', async t => {
  const db = await topology(t)
  const data = await db.save({ devices: crossed(), networks: [], revision: 0 })
  const links = findDirectPeers(data.devices)
  assert.deepEqual(links.map(r => r.status), ['candidate', 'candidate'])
  assert.ok(links.every(row => row.canProbe))
  assert.deepEqual(selectedWires(links, new Set(), []), [])
  assert.deepEqual(links.map(r => r.b.portId), data.devices[1].ports.map(p => p.id).reverse())
  const plan = { id: 'direct', name: '交叉', deviceIds: ['h', 'd'], links: all(links) }
  const saved = await db.save({ ...data, networks: [plan] })
  assert.deepEqual(findDirectPeers(saved.devices, plan.links).map(r => r.status), ['existing', 'existing'])
  saved.devices[1].discovery.failedAt = failedAt
  const failed = await db.save(saved)
  assert.equal(failed.devices[1].discovery.failedAt, failedAt)
  assert.equal(displayPortLink(failed.devices[1], failed.devices[1].ports[0]), 'unknown')
  assert.deepEqual(all(findDirectPeers(failed.devices)), [])
  assert.deepEqual(failed.networks[0].links, plan.links)
})

test('直连 LLDP 需对准阵列物理口，未知交换机、Down 口和原有接线冲突时不套用 MAC', () => {
  const [h, d] = crossed()
  h.ports[0].hostObserved.lldpNeighbor = peer(1)
  h.ports[1].hostObserved.lldpNeighbor = { ...peer(0), systemName: 'other', portId: '100GE1/0/1' }
  const rows = () => findDirectPeers([h, d])
  assert.deepEqual(rows().map(r => r.status), ['matched', 'unresolved'])
  assert.equal(rows()[0].b.portId, d.ports[1].id)
  assert.equal(all(findDirectPeers([h, d], [{ a: rows()[0].a, b: { deviceId: 'd', portId: d.ports[0].id } }])).length, 0)
  d.ports[1].link = 'down'
  assert.equal(rows()[0].status, 'conflict')
  assert.deepEqual(all(rows()), [])
  assert.deepEqual(findDirectPeers([h, d, { kind: 'switch' }]), [])
})

test('只有 UP、共用 MAC、bond、两个主机口争同一个阵列口时不猜线', () => {
  for (const change of [
    h => h.ports.forEach(p => delete p.hostObserved.neighborMac),
    (h, d) => { d.ports[1].observed.mac = mac(0) },
    h => h.ports.forEach(p => { p.hostObserved.bond = 'bond0' }),
    h => { h.ports[1].hostObserved.neighborMac = mac(1) },
    h => { h.hostDiscovery.failedAt = failedAt },
    h => { h.hostDiscovery.collectedAt = failedAt },
    (h, d) => { d.discovery.collectedAt = failedAt },
  ]) {
    const devices = crossed()
    change(...devices)
    assert.deepEqual(all(findDirectPeers(devices)), [])
  }
})

function bonded() {
  const [host, array] = crossed()
  // Member numbers and NIC names intentionally differ from panel indices.
  // Each bond shares one MAC and the two systems use different bond names.
  for (const i of [0, 1]) {
    const nic = host.ports[i].hostObserved
    nic.currentMac = mac(7)
    nic.bond = 'bond0'
    nic.lacp = { bond: nic.bond, actorSystem: mac(7), actorPort: 21 + i, partnerSystem: mac(8), partnerPort: 62 - i }
    const port = array.ports[i].observed
    port.nic = 'eth' + (5 + i)
    port.mac = mac(8)
    port.bond = 'bond3'
    port.lacp = { bond: port.bond, actorSystem: mac(8), actorPort: 61 + i, partnerSystem: mac(7), partnerPort: 22 - i }
  }
  return [host, array]
}

test('单一 LLDP 缺端口时仍核对双向 LACP，不采用冲突或多个邻居', async t => {
  const db = await topology(t)
  const devices = bonded()
  const nic = devices[0].ports[0].hostObserved
  nic.lldpIssue = 'incomplete'
  nic.lldpChassis = { systemName:'Dorado', chassisId:mac(8) }
  const saved = await db.save({ devices, networks: [], revision: 0 })
  const [member] = findDirectPeers(saved.devices)
  assert.equal(member.source, 'lacp')
  assert.equal(member.status, 'matched')
  assert.match(member.evidence, /LACP.*LLDP/)
  assert.ok(!member.canProbe)
  const obs = saved.devices[0].ports[0].hostObserved
  for (const local of [{ chassisId: mac(8) }, { systemName:'Dorado' }]) {
    const sw = { id:'s', kind:'switch', name:'CE', switchDiscovery:{ collectedAt, local }, ports:[] }
    const [row] = findTopologyPeers([...saved.devices, sw])
    assert.equal(row.status, 'conflict')
    assert.ok(!row.canProbe)
  }
  obs.lldpChassis.systemName = 'H'
  assert.equal(findDirectPeers(saved.devices)[0].status, 'conflict')
  obs.lldpIssue = 'multiple'
  assert.equal(findDirectPeers(saved.devices)[0].status, 'conflict')
})

test('Bond4 使用双端系统和成员端口号，保存重读后同 MAC 的成员依旧按交叉关系识别', async t => {
  const db = await topology(t)
  const devices = bonded()
  await db.save({ devices, networks: [], revision: 0 })
  const saved = await db.read()
  const [host, array] = saved.devices
  assert.equal(host.ports[0].hostObserved.neighborMac, undefined)
  for (const i of [0, 1]) {
    assert.deepEqual(host.ports[i].hostObserved.lacp, devices[0].ports[i].hostObserved.lacp)
    assert.deepEqual(array.ports[i].observed.lacp, devices[1].ports[i].observed.lacp)
    assert.equal(array.ports[i].observed.nic, 'eth' + (5 + i))
  }
  const rows = findDirectPeers([array, host])
  assert.deepEqual(rows.map(r => r.status), ['matched', 'matched'])
  assert.ok(rows.every(r => r.evidence.includes('LACP') && !r.canProbe))
  assert.deepEqual(rows.map(r => r.b.portId), [array.ports[1].id, array.ports[0].id])
  const plan = { id: 'direct', name: 'Bond4', deviceIds: ['h', 'd'], links: all(rows) }
  await db.save({ ...saved, networks: [plan] })
  const read = await db.read()
  assert.deepEqual(findDirectPeers(read.devices, read.networks[0].links).map(r => r.status), ['existing', 'existing'])
})

test('LACP 反向成员号、系统 MAC 或 LLDP 矛盾只阻断异常线，成员标识重复时不抢占端口', () => {
  for (const change of [
    (h, d) => { d.ports[1].observed.lacp.partnerPort = 51 },
    (h, d) => { d.ports[1].observed.lacp.partnerSystem = mac(9) },
    h => { h.ports[0].hostObserved.lldpNeighbor = peer(0) },
  ]) {
    const devices = bonded()
    change(...devices)
    const rows = findDirectPeers(devices)
    assert.deepEqual(rows.map(r => r.status), ['conflict', 'matched'])
    assert.equal(all(rows).length, 1)
    assert.equal(all(rows)[0].b.portId, devices[1].ports[0].id)
  }
  const [host, array] = bonded()
  array.ports[0].observed.lacp.actorPort = array.ports[1].observed.lacp.actorPort
  assert.deepEqual(all(findDirectPeers([host, array])), [])
})

test('主机 LACP 成员标识重复，即便阵列两个不同端口分别反查命中，也不确认任一成员', () => {
  const [host, array] = bonded()
  const member = host.ports[0].hostObserved.lacp.actorPort
  host.ports[1].hostObserved.lacp.actorPort = member
  array.ports[0].observed.lacp.partnerPort = member
  const rows = findDirectPeers([host, array])
  assert.deepEqual(rows.map(row => row.status), ['conflict', 'conflict'])
  assert.deepEqual(all(rows), [])
})

test('直连唯一 MAC 和交换机动态学习仅作候选，阵列聚合成员即使 MAC 独有也不单凭 MAC 确认', () => {
  const [host, array] = crossed()
  assert.deepEqual(findDirectPeers([host, array]).map(r => r.status), ['candidate', 'candidate'])
  const sw = {
    id: 's', kind: 'switch', name: 'CE', switchDiscovery: { collectedAt },
    ports: [{ id: 'sw1', name: '25GE1/0/1', link: 'up', switchObserved: { collectedAt, link: 'up', macs: [mac(1)] } }],
  }
  assert.deepEqual(findDirectPeers([sw, host, array]), [])
  const [row] = findSwitchPeers([sw, host, array])
  assert.equal(row.status, 'candidate')
  assert.equal(row.b.portId, array.ports[1].id)
  array.ports[1].observed.bond = 'bond3'
  assert.deepEqual(findDirectPeers([host, array]).map(r => r.status), ['unresolved', 'candidate'])
})

test('二层探测只补充无被动证据的端口，必须两轮命中同一有效阵列网口，不覆盖原有接线', () => {
  const devices = bonded()
  const [host, array] = devices
  const a = { deviceId: host.id, portId: host.ports[0].id }
  const b = { deviceId: array.id, portId: array.ports[1].id }
  const rows = (rounds, links = []) => findDirectPeers(devices, links, [{ a, b, rounds }])
  assert.match(rows([7, 13])[0].evidence, /LACP/)
  delete host.ports[0].hostObserved.lacp
  assert.ok(!rows([7, 13])[0].canProbe, '聚合成员不单独发包')
  delete host.ports[0].hostObserved.bond
  delete host.ports[0].hostObserved.neighborMac
  delete array.ports[1].observed.bond
  delete array.ports[1].observed.lacp
  const missing = rows([7])[0]
  assert.equal(missing.canProbe, true)
  assert.equal(missing.status, 'unresolved')
  assert.equal(rows([7, 12])[0].status, 'unresolved')
  const sampled = rows([7, 13])[0]
  assert.equal(sampled.status, 'matched')
  assert.deepEqual(sampled.b, b)
  assert.equal(rows([7, 13], [{ a, b }])[0].canProbe, undefined)
  const profile = host.hostDiscovery.profile
  delete host.hostDiscovery.profile
  assert.equal(rows([7, 13])[0].canProbe, undefined)
  assert.equal(rows([7, 13])[0].status, 'unresolved')
  host.hostDiscovery.profile = profile
  delete array.ports[1].observed.nic
  assert.equal(rows([7, 13])[0].status, 'unresolved')
})

test('标记帧只接受有效命中，不用计数结果代替，不覆盖已接线或矛盾记录', () => {
  const devices = bonded()
  const [host, array] = devices
  for (const port of host.ports) {
    delete port.hostObserved.lacp
    delete port.hostObserved.bond
    delete port.hostObserved.neighborMac
  }
  delete array.ports[1].observed.bond
  delete array.ports[1].observed.lacp
  const a = { deviceId: host.id, portId: host.ports[0].id }
  const b = { deviceId: array.id, portId: array.ports[1].id }
  const sample = { a, b, method: 'tcpdump', hits: 1 }
  const rows = (patch, links = []) => findDirectPeers(devices, links, [{ ...sample, ...patch }])
  assert.equal(rows()[0].status, 'matched')
  for (const patch of [{ incomplete: true }, { coverage: { expected: 2, listening: 1, complete: true } }]) {
    const partial = rows(patch)[0]
    assert.equal(partial.status, 'candidate')
    assert.equal(partial.incomplete, true)
    assert.match(partial.reason, /监听范围不完整/)
  }
  assert.equal(rows({ cleanup: 'unconfirmed' })[0].status, 'unresolved')
  assert.match(rows({ hits: 3 })[0].evidence, /tcpdump.*3 个标记帧/)
  for (const hits of [undefined, 0, -1, 1.5, 4, '3']) {
    assert.equal(rows({ hits, rounds: [7, 13] })[0].status, 'unresolved')
  }
  assert.equal(rows({ method: 'counter' })[0].status, 'unresolved')
  assert.equal(rows({ reason: '多个端口命中' })[0].status, 'unresolved')
  assert.equal(rows({}, [{ a, b }])[0].status, 'existing')
  const other = { ...a, portId: host.ports[1].id }
  assert.equal(rows({}, [{ a: other, b }])[0].status, 'conflict')
  assert.deepEqual(all(findDirectPeers(devices, [], [sample, { ...sample, a: other }])), [])
  array.ports[1].link = 'down'
  assert.equal(rows()[0].status, 'conflict')
})

test('ARP 唯一命中后仍允许复测，标记帧优先，零命中时不复用旧邻居建议', () => {
  const devices = crossed()
  const [host, array] = devices
  const [hint] = findDirectPeers(devices)
  assert.equal(hint.status, 'candidate')
  assert.equal(hint.canProbe, true)
  const [saved] = findDirectPeers(devices, [{ a: hint.a, b: hint.b }])
  assert.equal(saved.status, 'existing')
  assert.equal(saved.confirmed, false)
  for (const p of array.ports) p.observed.nic = p.name
  const sample = { a: hint.a, b: hint.b, method: 'tcpdump', hits: 3 }
  const [verified] = findDirectPeers(devices, [], [sample])
  assert.equal(verified.status, 'matched')
  assert.equal(verified.source, 'tcpdump')
  const [empty] = findDirectPeers(devices, [], [{ ...sample, hits: 0, reason: '本轮零命中' }])
  assert.equal(empty.status, 'unresolved')
  assert.equal(empty.b, undefined)
  assert.equal(empty.reason, '本轮零命中')
  host.ports[0].hostObserved.lldpNeighbor = { systemName: 'Dorado', portId: 'other' }
  const [unknown] = findDirectPeers(devices, [], [sample])
  assert.equal(unknown.status, 'unresolved')
  assert.match(unknown.reason, /已收到 LLDP，未定位/)
  assert.ok(!unknown.canProbe)
})

async function review(t, run) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const [host, array] = crossed()
  const hosts = host.ports.map((port, i) => {
    delete port.hostObserved.neighborMac
    array.ports[i].observed.nic = 'eth' + i
    return { ...host, id: 'h' + i, name: '主机' + i, ports: [port] }
  })
  const devices = [...hosts, array]
  const plan = { id: 'plan', name: '直连', deviceIds: devices.map(d => d.id), links: [] }
  const calls = []
  const state = {}
  const View = createManualTopology(React, async (path, options) => {
    if (path.endsWith('/manual-topology') && !options.body) return { revision: 8, devices, networks: [plan] }
    assert.equal(path, '/api/pangea-companion/environments')
    const input = JSON.parse(options.body)
    // A failed request can trigger a late cleanup poll during the next probe.
    if (input.action === 'progress') return { state: 'error', cleanup: 'unconfirmed', events: [] }
    assert.equal(input.action, 'probe_direct')
    calls.push(input)
    const a = { deviceId: input.hostId, portId: input.portIds[0] }
    const b = { deviceId: 'd', portId: array.ports[input.hostId === 'h0' ? 1 : 0].id }
    const result = input.method === 'tcpdump'
      ? { measurements: [{ a, b, method: 'tcpdump', hits: 2 }], cleanup: 'verified',
        coverage: { expected: 2, listening: 2, complete: true } }
      : { measurements: [{ a, b, rounds: [7, 13] }] }
    return state.reply ? state.reply(result, input, options.signal) : result
  })
  const find = selector => container.querySelector(selector)
  const button = text => [...container.querySelectorAll('button')].find(el =>
    el.textContent.trim() === text || el.getAttribute('aria-label') === text)
  const click = value => act(async () => {
    const el = typeof value === 'string' ? button(value) : value
    assert.equal(el?.disabled, false, '无法点击 ' + value)
    el.click()
  })
  const select = index => click(find('.sp-row input[aria-label^="探测 主机' + index + '"]'))
  await act(async () => root.render(React.createElement(View, { pane: 'networks', visible: true })))
  await click('自动发现拓扑')
  await click('逐口探测')
  await run({ click, button, find, state, calls, select })
}

test('逐口探测默认标记帧并等清理确认，复测失败撤销旧匹配，收发计数必须手选', t =>
  review(t, async ({ click, button, find, state, calls, select }) => {
    assert.equal(find('input[value="tcpdump"]').checked, true)
    assert.match(find('.sp-tip').textContent, /临时上传.*不保存报文.*删除工具/)
    assert.equal(button('开始探测').disabled, true)
    await select(0)
    assert.equal(calls.length, 0)
    await click('开始探测')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].action, 'probe_direct')
    assert.equal(calls[0].method, 'tcpdump')
    assert.equal(calls[0].hostId, 'h0')
    assert.match(find('.sp-clean').textContent, /临时工具已清理/)
    assert.match(find('.sp-row[data-state=matched]').textContent, /tcpdump.*标记帧/)
    assert.equal(button('加入组网草稿').disabled, false)
    await click('逐口探测')
    await select(0)
    state.reply = () => { throw new Error('等待超时，临时工具已清理。') }
    await click('开始探测')
    assert.equal(find('.sp-msg').textContent, '等待超时，临时工具已清理。')
    await click('返回')
    assert.equal(find('.sp-row[data-state=matched]'), null)
    assert.equal(button('加入组网草稿').disabled, true)
    assert.deepEqual(calls.map(r => r.method), ['tcpdump', 'tcpdump'])
    await click('逐口探测')
    await select(0)
    await click(find('input[value="counter"]'))
    assert.match(find('.sp-tip').textContent, /不上传工具/)
    state.reply = null
    await click('开始探测')
    assert.equal(calls.at(-1).method, 'counter')
    assert.match(find('.sp-row[data-state=matched]').textContent, /7 \+ 13/)
    assert.equal(find('.sp-clean'), null)
  }))

test('直连抓包唯一命中加入草稿后，明细仍为绿色已核对且不会重复添加', t =>
  review(t, async ({ click, button, find, select }) => {
    await select(0)
    await click('开始探测')
    assert.equal(find('.sp-row[data-state=matched] input').checked, true)
    await click('加入组网草稿')
    await click('自动发现拓扑')
    assert.equal(find('.sp-row[data-state=matched] em').textContent, '已核对')
    assert.equal(find('.sp-row[data-state=matched] input'), null)
    assert.equal(button('加入组网草稿').disabled, true)
  }))

test('多主机不采纳缺少清理回执的部分结果，断线和取消不宣称已清理', t =>
  review(t, async ({ click, button, find, state, calls, select }) => {
    await select(0)
    await select(1)
    state.reply = (reply, input) => input.hostId === 'h1' ? { measurements: reply.measurements } : reply
    await click('开始探测')
    assert.deepEqual(calls.map(r => r.hostId), ['h0', 'h1'])
    assert.match(find('.sp-msg').textContent, /远端清理待确认/)
    await click('返回')
    assert.equal(find('.sp-row[data-state=matched]'), null)
    assert.equal(button('加入组网草稿').disabled, true)
    await click('逐口探测')
    await select(0)
    state.reply = () => { throw new Error('连接已断开') }
    await click('开始探测')
    assert.match(find('.sp-msg').textContent, /连接已断开.*远端清理待确认/)
    state.reply = (reply, input, signal) => new Promise(resolve =>
      signal.addEventListener('abort', () => resolve(reply), { once: true }))
    await click('开始探测')
    assert.equal(find('input[value="counter"]').disabled, true)
    await click('停止探测')
    assert.match(find('.sp-msg').textContent, /已请求停止.*待确认/)
    assert.equal(find('.sp-clean'), null)
    assert.equal(button('加入组网草稿').disabled, true)
  }))

test('工具未上传、返回错误主机或模式与未命中标记帧分别展示，不自动应用接线', t =>
  review(t, async ({ click, button, find, state, select }) => {
    await select(0)
    state.reply = () => { throw new Error('架构不支持。未上传工具') }
    await click('开始探测')
    assert.equal(find('.sp-msg').textContent, '架构不支持。未上传工具')
    for (const change of [{ method: 'counter', rounds: [7, 13] }, { a: { deviceId: 'h1', portId: 'p1' } }]) {
      state.reply = result => ({ ...result, measurements: [{ ...result.measurements[0], ...change }] })
      await click('开始探测')
      assert.match(find('.sp-msg').textContent, /探测方式不符.*临时工具已清理/)
    }
    state.reply = ({ measurements: [{ a, method }] }) => ({ cleanup: 'verified',
      measurements: [{ a, method, reason: '阵列未收到本轮标记帧。' }] })
    await click('开始探测')
    assert.match(find('.sp-clean').textContent, /临时工具已清理/)
    assert.match(find('.sp-row[data-state=unresolved]').textContent, /阵列未收到本轮标记帧/)
    assert.equal(button('加入组网草稿').disabled, true)
  }))

function switchedBonds() {
  const [host, array] = bonded()
  const ports = []
  for (const [i, device] of [host, array].entries()) {
    for (const port of device.ports.slice(0, 2).reverse()) {
      const obs = port.hostObserved || port.observed
      const local = obs.lacp
      local.partnerSystem = mac(9)
      local.partnerPort = 10 + ports.length
      const trunk = 'Eth-Trunk' + (i + 1)
      ports.push({ name: '25GE1/0/' + (ports.length + 1), link: 'up', trunk, trunkState: 'Selected',
        trunkMacs: [local.actorSystem], stats: { speedMbps: 25000, crc: 0, rxBytes: '9100000000000000' },
        vlan: { type: 'trunk', pvid: 11, allowed: '11 to 18' },
        lacp: { bond: trunk, actorSystem: local.partnerSystem, actorPort: local.partnerPort,
          partnerSystem: local.actorSystem, partnerPort: local.actorPort } })
    }
  }
  let i = 0
  const sw = mergeSwitch({ kind: 'switch', name: 'CE', id: 's', ports: [] }, { collectedAt, ports },
    { id: 'ce', ip: '192.0.2.5' }, () => 'sw' + i++).device
  return [host, array, sw]
}

test('交换机双向 LACP 对准主机与阵列各自的物理成员，组 MAC 不落到单口，保存重读仍可复核', async t => {
  const db = await topology(t)
  const devices = switchedBonds()
  const [host, array, sw] = devices
  const obs = sw.ports[0].switchObserved
  const expected = structuredClone(obs)
  obs.stats.secret = 'do not save'
  obs.vlan.raw = 'do not save'
  obs.lacp.credentials = 'do not save'
  await db.save({ devices, networks: [], revision: 0 })
  const saved = await db.read()
  assert.deepEqual(saved.devices[2].ports[0].switchObserved, expected)
  const rows = findTopologyPeers(saved.devices)
  assert.deepEqual(rows.map(row => [row.status, row.source]), Array(4).fill(['matched', 'lacp']))
  assert.deepEqual(rows.map(row => row.b.portId), [host.ports[1].id, host.ports[0].id, array.ports[1].id, array.ports[0].id])
  const plan = { id: 'bond', name: 'Bond4', deviceIds: ['h', 'd', 's'], links: all(rows) }
  assert.equal(plan.links.length, 4)
  await db.save({ ...saved, networks: [plan] })
  const read = await db.read()
  assert.deepEqual(findTopologyPeers(read.devices, read.networks[0].links).map(r => [r.status, r.confirmed]), Array(4).fill(['existing', true]))
})

test('聚合缺少成员记录或回显过期时不靠组 MAC 认线，LLDP 或反向记录冲突时只拦截异常线', () => {
  for (const change of [
    (h, a, s) => { delete s.ports[0].switchObserved.lacp },
    (h, a, s) => { s.ports[0].switchObserved.trunkState = 'Unselect' },
    (h, a, s) => { delete h.ports[1].hostObserved.lacp },
    (h, a, s) => { h.ports[1].hostObserved.collectedAt = failedAt },
  ]) {
    const devices = switchedBonds()
    change(...devices)
    const rows = findSwitchPeers(devices)
    assert.deepEqual(rows.map(r => r.status), ['unresolved', 'matched', 'matched', 'matched'])
    assert.equal(all(rows).length, 3)
  }
  for (const change of [
    (h, a, s) => { h.ports[1].hostObserved.lacp.partnerPort = 42 },
    (h, a, s) => { s.ports[0].switchObserved.neighbors = [peer(0)] },
    (h, a, s) => { s.ports[0].switchObserved.neighbors = [peer(0), peer(1)] },
  ]) {
    const devices = switchedBonds()
    change(...devices)
    const rows = findSwitchPeers(devices)
    assert.equal(rows[0].status, 'conflict')
    assert.equal(rows[0].physicalConflict, true)
    assert.ok(all(rows).every(row => row.a.portId !== 'sw0'))
  }
})

test('交换机多成员重复同一 LACP 标识，不按列表顺序选择一条线', () => {
  for (const key of ['actorPort', 'partnerPort']) {
    const devices = switchedBonds()
    const ports = devices[2].ports
    ports[1].switchObserved.lacp[key] = ports[0].switchObserved.lacp[key]
    const rows = findSwitchPeers(devices)
    assert.deepEqual(rows.map(r => r.status), ['conflict', 'conflict', 'matched', 'matched'])
  }
})
