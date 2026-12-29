import assert from 'node:assert/strict'
import test from 'node:test'
import { findTopologyPeers, isInferredDirect } from '../src/switch-peers.js'
import { assessWires, endpointIndex } from '../src/topology-evidence.js'
import { selectedWires } from '../src/switch-peer-view.js'
import { socketKey, sameSocket } from '../src/manual-wiring.js'
import { createManualTopology } from '../src/manual-topology-view.js'

const collectedAt = '2026-12-26T06:00:00.000Z'
const endpoint = (deviceId, portId) => ({ deviceId, portId })
const a = endpoint('h', 'h0'), b = endpoint('d', 'A')
const second = endpoint('h', 'h1'), other = endpoint('d', 'B')
const sw1 = endpoint('sw', 's1'), sw2 = endpoint('sw', 's2')
const capture = { a, b, method: 'tcpdump', hits: 3, nearHits: 3, switchChecked: true, directCandidate: true }
const inferred = { ...capture, directInferred: true }
const learned = { a, method: 'tcpdump', reason: '交换机在探测后新学到主机 MAC，仅作交换机口候选。', observedSwitch: sw1 }
const mac = i => '02:00:00:00:00:0' + i
const from = (rows, source) => rows.find(row => sameSocket(row.a, source))
const selectAll = rows => selectedWires(rows, new Set(rows.map(row => socketKey(row.a))), [])
const peer = (systemName, portId) => ({ systemName, portId, chassisId: 'chassis-' + systemName })

function lab() {
  const host = { id: 'h', name: 'Linux', kind: 'host',
    hostDiscovery: { collectedAt, profile: { id: 'H', ip: '192.0.2.1' }, logical: [] },
    ports: [0, 1].map(i => ({ id: 'h' + i, name: 'eth' + i, link: 'up',
      hostObserved: { name: 'eth' + i, kind: 'physical', currentMac: mac(i + 1), link: 'up', collectedAt, ips: [] } })) }
  // The two controllers use the same Linux name. Only the physical port ID
  // selects the cable end, even in an otherwise unambiguous measurement.
  const array = { id: 'd', name: 'Dorado', kind: 'array', discovery: { collectedAt, controllers: ['A', 'B'], unplaced: [],
    profiles: ['A', 'B'].map((controller, i) => ({ id: controller, ip: '192.0.2.' + (5 + i), controller })) },
    slots: ['A', 'B'].map(id => ({ name: id + '.IOM0', type: '25GE', portIds: [id] })),
    ports: ['A', 'B'].map((id, i) => ({ id, name: id + '.IOM0.P0', link: 'up',
      observed: { slotPort: id + '0-0', nic: 'eth5', mac: mac(i + 3), linkStatus: 'LINK_UP', collectedAt } })) }
  const sw = { id: 'sw', kind: 'switch', name: 'CE', address: '192.0.2.9',
    switchDiscovery: { collectedAt, profile: { id: 'S', ip: '192.0.2.9' } },
    ports: [1, 2].map(i => ({ id: 's' + i, name: '25GE1/0/' + i, link: 'up',
      switchObserved: { name: '25GE1/0/' + i, macs: [], neighbors: [], link: 'up', collectedAt } })) }
  const devices = [host, array, sw]
  const discover = (samples = [], links = []) => findTopologyPeers(devices, links, samples)
  const assess = (links, samples = []) => assessWires(links, endpointIndex(devices), discover(samples))
  return { host, array, sw, devices, discover, assess }
}

test('主机无邻居时交换机 LLDP 仍可指出错接的网卡，调换录入顺序不改变替换方向', () => {
  const { sw, assess } = lab()
  sw.ports[0].switchObserved.neighbors = [peer('Linux', 'eth1')]
  for (const links of [[{ a, b: sw1 }], [{ a: sw1, b: a }]]) {
    const [line] = assess(links)
    assert.equal(line.state, 'diff')
    assert.equal(line.physicalConflict, true)
    assert.deepEqual([line.left.end, line.right.end, line.actual.end], [sw1, a, second])
  }
})

test('混合组网里两侧 LLDP 互相矛盾，保留硬冲突且不给出任意改接端', () => {
  const { sw, host, assess } = lab()
  sw.switchDiscovery.local = { systemName: 'CE' }
  sw.ports[0].switchObserved.neighbors = [peer('Linux', 'eth1')]
  host.ports[0].hostObserved.lldpNeighbor = peer('CE', sw.ports[0].name)
  for (const links of [[{ a, b: sw1 }], [{ a: sw1, b: a }]]) {
    const [line] = assess(links)
    assert.equal(line.state, 'conflict')
    assert.equal(line.physicalConflict, true)
    assert.equal(line.actual, null)
  }
})

test('两端强证据分别指向不同物理线时不靠返回顺序改接，双向一致则正常核对', () => {
  const { devices } = lab()
  const endpoints = endpointIndex(devices)
  const first = { a, b, status: 'matched', evidence: 'LLDP' }
  const reverse = { a: b, b: a, status: 'matched', evidence: 'LACP' }
  for (const link of [{ a, b }, { a: b, b: a }]) {
    assert.equal(assessWires([link], endpoints, [first, reverse])[0].state, 'ok')
    for (const p of [first, { ...first, b: other }]) {
      const q = { ...reverse, b: second }
      for (const rows of [[p, q], [q, p]]) {
        const [line] = assessWires([link], endpoints, rows)
        assert.equal(line.state, 'conflict')
        assert.equal(line.physicalConflict, true)
        assert.equal(line.actual, null)
        assert.match(line.evidence, /LLDP/)
        assert.match(line.evidence, /LACP/)
      }
    }
  }
})

test('同批 LLDP 可核对交换机接线，未核验 MAC 的旧双标记仅列候选，登记后仍待确认', () => {
  const { sw, discover, assess } = lab()
  sw.ports[1].switchObserved.neighbors = [peer('Linux', 'eth1')]
  const rows = discover([capture])
  assert.equal(rows.length, 2)
  assert.equal(from(rows, sw2).status, 'matched')
  assert.deepEqual(from(rows, sw2).b, second)
  assert.equal(from(rows, a).status, 'candidate')
  assert.deepEqual(from(rows, a).b, b)
  assert.equal(from(rows, second), undefined)
  assert.match(from(rows, a).evidence, /广播.*3.*最近桥.*3/)
  const links = [{ a: b, b: a }, { a: second, b: sw2 }]
  const saved = discover([capture], links)
  assert.equal(from(saved, a).status, 'existing')
  assert.equal(from(saved, a).confirmed, false)
  assert.equal(from(saved, sw2).status, 'existing')
  assert.equal(from(saved, sw2).confirmed, true)
  assert.deepEqual(selectAll(saved), [])
  const checked = assess(links, [capture])
  assert.deepEqual(checked.map(row => row.state), ['wait', 'ok'])
  assert.ok(!checked[0].actual)
})

test('强回执推定直连，已登记同一接线保留识别结果，冲突或弱回执绝不标绿', () => {
  const { sw, discover, assess } = lab()
  assert.equal(isInferredDirect(inferred), true)
  assert.equal(isInferredDirect(inferred, { expected: 2, listening: 1, complete: true }), false)
  for (const changes of [{ directInferred: undefined }, { directInferred: 1 }, { incomplete: true },
    { coverage: { complete: false, listening: 1, expected: 2 } }, { cleanup: 'unconfirmed' },
    { nearHits: 2 }, { switchChecked: false }, { directCandidate: false }, { observedSwitch: sw1 }]) {
    const sample = { ...inferred, ...changes }
    assert.equal(isInferredDirect(sample), false)
    assert.notEqual(from(discover([sample]), a).status, 'matched')
  }
  const row = from(discover([inferred]), a)
  assert.equal(row.status, 'matched')
  assert.equal(row.source, 'dual_marker')
  assert.equal(row.directInferred, true)
  assert.match(row.reason, /双端 MAC 唯一.*透明转发/)
  const links = [{ a, b }]
  assert.deepEqual(selectAll(discover([inferred])), links)
  const registered = from(discover([inferred], links), a)
  assert.equal(registered.status, 'existing')
  assert.equal(registered.directInferred, true)
  assert.equal(registered.confirmed, true)
  assert.deepEqual(selectAll([registered]), [])
  assert.equal(assess(links, [inferred])[0].state, 'ok')
  assert.equal(assess([{ a, b: other }], [inferred])[0].state, 'diff')
  const mismatch = from(discover([inferred], [{ a, b: other }]), a)
  assert.equal(mismatch.status, 'conflict')
  assert.equal(mismatch.directInferred, undefined)
  assert.deepEqual(discover([inferred, { ...inferred, a: second }]).map(row => row.status), ['conflict', 'conflict'])
  sw.ports[0].switchObserved.macs = [mac(3)]
  assert.equal(from(discover([inferred]), a).status, 'conflict')
})

test('同一组网可同时用 LLDP 确认主机直连 A 控和经交换机接入 B 控的三段接线', () => {
  const { host, sw, discover, assess } = lab()
  host.ports[0].hostObserved.lldpNeighbor = peer('Dorado', 'A0-0')
  sw.ports[0].switchObserved.neighbors = [peer('Linux', 'eth1')]
  sw.ports[1].switchObserved.neighbors = [peer('Dorado', 'B0-0')]
  const rows = discover()
  const links = [{ a, b }, { a: sw1, b: second }, { a: sw2, b: other }]
  assert.equal(rows.length, links.length)
  for (const link of links) {
    const row = from(rows, link.a)
    assert.equal(row.status, 'matched')
    assert.deepEqual(row.b, link.b)
    assert.match(row.evidence, /LLDP/)
    assert.ok(!row.canProbe)
  }
  assert.deepEqual(assess(links).map(row => row.state), ['ok', 'ok', 'ok'])
  assert.ok(discover([], links).every(row => row.status === 'existing' && row.confirmed))
})

test('前端拒绝计数、旧版单标记、不完整或互相矛盾的混合回执', () => {
  const { discover, assess } = lab()
  for (const change of [
    { method: 'counter', rounds: [7, 13] }, { method: undefined }, { switchChecked: undefined },
    { switchChecked: 'true' }, { directCandidate: undefined }, { directCandidate: false }, { directCandidate: 1 },
    { hits: 2 }, { hits: '3' }, { nearHits: undefined }, { nearHits: 2 }, { nearHits: 4 },
    { reason: '清理待确认' }, { observedSwitch: sw1 }, { b: second }, { b: endpoint('d', 'missing') },
  ]) {
    const samples = [{ ...capture, ...change }]
    const row = from(discover(samples), a)
    assert.equal(row.status, 'unresolved', JSON.stringify(change))
    assert.ok(!row.b)
    assert.deepEqual(selectAll(discover(samples)), [])
    assert.equal(assess([{ a, b }], samples)[0].state, 'wait')
  }
})

test('混合组网下 ARP 只说明二层可达，纯直连也只列可复测的候选', () => {
  const { host, array, discover, assess } = lab()
  host.ports[0].hostObserved.neighborMac = array.ports[0].observed.mac
  const row = from(discover(), a)
  assert.equal(row.status, 'unresolved')
  assert.equal(row.canProbe, true)
  assert.match(row.evidence, /ARP/)
  assert.equal(assess([{ a, b }])[0].state, 'wait')
  const hint = from(findTopologyPeers([host, array]), a)
  assert.equal(hint.status, 'candidate')
  assert.equal(hint.canProbe, true)
  delete host.ports[0].hostObserved.neighborMac
  assert.equal(from(findTopologyPeers([host, array], [], [{ a, b, method: 'tcpdump', hits: 3 }]), a).status, 'matched')
})

test('新学 MAC 只提示交换机口候选，已占用、下线或多源争用时不抢占', () => {
  const { discover, assess, sw } = lab()
  const rows = discover([learned])
  assert.equal(from(rows, a), undefined)
  assert.equal(from(rows, sw1).status, 'candidate')
  assert.deepEqual(from(rows, sw1).b, a)
  assert.equal(assess([{ a, b: sw1 }], [learned])[0].state, 'wait')
  assert.equal(from(discover([learned], [{ a, b: sw1 }]), sw1).confirmed, false)
  assert.equal(from(discover([learned], [{ a, b }]), sw1).status, 'conflict')
  assert.deepEqual(selectAll(discover([learned, { ...learned, a: second }])), [])
  sw.ports[0].link = 'down'
  assert.deepEqual(selectAll(discover([learned])), [])
  sw.ports[0].link = 'up'
  sw.ports[0].switchObserved.neighbors = [peer('Linux', 'eth1')]
  assert.deepEqual(selectAll(discover([learned])), [{ a: sw1, b: second }])
})

test('交换机已占用主机口或阵列口时，双标记不能覆盖独立邻居证据', () => {
  const { sw, discover, assess } = lab()
  const reading = sw.ports[0].switchObserved
  reading.macs = [mac(1)]
  assert.equal(from(discover([capture]), a), undefined)
  assert.equal(from(discover([capture]), sw1).status, 'candidate')
  reading.macs = [mac(3)]
  assert.equal(from(discover([capture]), a).status, 'conflict')
  assert.equal(assess([{ a, b }], [capture])[0].state, 'conflict')
  reading.macs = []
  reading.neighbors = [peer('Dorado', 'A0-0')]
  const rows = discover([capture])
  assert.equal(from(rows, sw1).status, 'matched')
  assert.equal(from(rows, a).status, 'conflict')
  const [mismatch] = assess([{ a, b }], [capture])
  assert.equal(mismatch.state, 'diff')
  assert.deepEqual(mismatch.actual.end, sw1)
})

test('多口命中、共享源 MAC 显示冲突，无法据此改线', () => {
  const { host, discover, assess } = lab()
  const samples = [{ a, method: 'tcpdump', reason: '多个阵列口收到同一标记', conflict: true }]
  const row = from(discover(samples), a)
  assert.equal(row.status, 'conflict')
  assert.equal(row.canProbe, true)
  assert.equal(assess([{ a, b }], samples)[0].label, '有冲突')
  assert.deepEqual(selectAll(discover(samples)), [])
  host.ports[1].hostObserved.currentMac = mac(1)
  assert.equal(from(discover([inferred]), a).status, 'conflict')
  assert.equal(assess([{ a, b }], [inferred])[0].state, 'conflict')
})

test('多主机口争同一阵列口不依赖返回顺序，候选与已登记位置不符也不改线', () => {
  const { discover, assess } = lab()
  const competing = { ...capture, a: second }
  for (const samples of [[capture, competing], [competing, capture]]) {
    const rows = discover(samples)
    assert.deepEqual(rows.map(row => row.status), ['conflict', 'conflict'])
    assert.deepEqual(selectAll(rows), [])
  }
  const links = [{ a, b: other, label: 'B 控' }]
  const saved = structuredClone(links)
  assert.equal(from(discover([capture], links), a).status, 'conflict')
  assert.equal(assess(links, [capture])[0].state, 'wait')
  assert.deepEqual(links, saved)
})

test('过期或缺失的采集、共享地址、聚合口不因旧回执复活候选', () => {
  for (const change of [
    ({ sw }) => { sw.switchDiscovery.failedAt = collectedAt },
    ({ sw }) => { delete sw.switchDiscovery.profile },
    ({ host }) => { host.hostDiscovery.failedAt = collectedAt },
    ({ host }) => { host.ports[0].hostObserved.collectedAt = 'old' },
    ({ host }) => { host.ports[0].hostObserved.bond = 'bond0' },
    ({ host }) => { host.ports[1].hostObserved.currentMac = mac(1) },
    ({ host }) => { delete host.ports[0].hostObserved.currentMac },
    ({ array }) => { array.ports[0].observed.collectedAt = 'old' },
    ({ array }) => { array.ports[0].observed.bond = 'bond1' },
    ({ array }) => { array.ports[0].observed.linkStatus = 'LINK_DOWN' },
  ]) {
    const fixture = lab()
    change(fixture)
    assert.deepEqual(selectAll(fixture.discover([capture])), [])
    assert.notEqual(fixture.assess([{ a, b }], [capture])[0].state, 'ok')
  }
})

for (const strong of [false, true]) test('工作台拒绝不完整回执，重试后' +
  (strong ? '绿色推定直连自动勾选' : '弱回执保留候选且需手动勾选'), async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS) throw err
    return t.skip('缺少 DOM 依赖')
  }
  const window = new Window({ url: 'http://localhost' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => {
    await act(async () => root.unmount())
    await window.happyDOM.close()
  })
  const { devices, sw } = lab()
  sw.ports[0].switchObserved.neighbors = [peer('Dorado', 'B0-0')]
  sw.ports[1].switchObserved.neighbors = [peer('Linux', 'eth1')]
  const network = { id: 'n', name: '双控混合', deviceIds: devices.map(d => d.id),
    links: [{ a: sw1, b: other }, { a: sw2, b: second }] }
  const requests = [], writes = []
  const Component = createManualTopology(React, async (url, options) => {
    const data = options.body && JSON.parse(options.body)
    if (url.endsWith('/manual-topology')) {
      if (data) writes.push(data)
      return structuredClone({ revision: 7, devices, networks: [network] })
    }
    requests.push(data)
    const sample = { ...(strong ? inferred : capture) }
    if (requests.length === 1) delete sample.directCandidate
    return { cleanup: 'verified', measurements: [sample], coverage: { expected: 2, listening: 2, complete: true } }
  })
  const button = name => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === name)
  const click = name => act(async () => {
    const el = button(name)
    assert.equal(el?.disabled, false, name)
    el.click()
  })
  const inspect = async end => {
    const line = document.querySelector('.sp-graph button[data-socket="' + socketKey(end) + '"]')
    assert.ok(line, '缺少端口 ' + socketKey(end))
    await act(async () => line.click())
    return document.querySelector('.sp-inspect')
  }
  await act(async () => root.render(React.createElement(Component, { pane: 'networks', visible: true })))
  await click('自动发现拓扑')
  const ready = await inspect(a)
  assert.match(ready.textContent, /eth0/)
  assert.equal(ready.querySelector('input:enabled'), null)
  await click('逐口探测')
  assert.equal(document.querySelector('.sp-graph'), null)
  const probe = document.querySelector('.sp-items .sp-row[data-state=checking] input')
  assert.equal(probe.checked, false)
  await act(async () => probe.click())
  await click('开始探测')
  assert.equal(requests[0].action, 'probe_direct')
  assert.equal(requests[0].mixed, true)
  assert.deepEqual(requests[0].portIds, ['h0'])
  assert.match(document.querySelector('.sp-msg').textContent, /未采用本轮结果/)
  assert.equal(document.querySelector('.sp-row[data-state=candidate]'), null)
  await click('开始探测')
  assert.equal(requests.length, 2)
  const line = document.querySelector('.sp-graph button[data-socket="h/h0"]')
  const state = strong ? 'matched' : 'candidate'
  const label = strong ? '已识别（推定直连）' : '直连候选'
  assert.equal(line.dataset.state, state)
  assert.ok(line.textContent.includes(label))
  const existing = await inspect(sw1)
  assert.match(existing.textContent, /B\.IOM0\.P0/)
  assert.equal(existing.querySelector('input:enabled'), null)
  const current = await inspect(a)
  assert.match(current.textContent, /eth0/)
  assert.match(current.textContent, /A\.IOM0\.P0/)
  assert.doesNotMatch(current.textContent, /B\.IOM0\.P0/)
  const choice = current.querySelector('input')
  assert.equal(current.querySelector('em').textContent, label)
  assert.equal(choice.checked, strong)
  assert.equal(button('加入组网草稿').disabled, !strong)
  if (!strong) await act(async () => choice.click())
  await inspect(sw1)
  assert.equal((await inspect(a)).querySelector('input').checked, true)
  await click('明细表')
  const entry = document.querySelector('.sp-row[data-state=' + state + ']')
  assert.equal(entry.querySelector('em').textContent, label)
  assert.equal(entry.querySelector('input').checked, true)
  await click('接线图')
  await click('加入组网草稿')
  assert.equal(button('保存组网').disabled, false)
  await click('自动发现拓扑')
  const registered = await inspect(a)
  assert.equal(registered.dataset.state, state)
  assert.equal(registered.querySelector('em').textContent, label)
  assert.equal(registered.querySelector('input'), null)
  assert.equal(button('加入组网草稿').disabled, true)
  assert.deepEqual(writes, [])
})
