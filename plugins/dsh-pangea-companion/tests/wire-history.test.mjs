import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { mergeHost } from '../src/host-discovery.js'
import { mergeSwitch } from '../src/switch-discovery.js'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { guardNetworkEdit, resolveVerificationNetwork, verificationNetworks } from '../src/execution/verification-networks.js'
import { environmentRouteHandler } from '../src/index.js'
import { wireHistoryKey, wireRecord } from '../src/manual-wiring.js'
import { assessWires, endpointIndex, withSavedProbes } from '../src/topology-evidence.js'
import { findTopologyPeers } from '../src/switch-peers.js'
import { useVerificationNetwork, verificationWiring } from '../src/verification-networks-view.js'

const collectedAt = '2026-01-02T03:04:05.000Z'
const host = { id: 'H', ip: '192.0.2.1' }
const array = { id: 'A', ip: '192.0.2.2' }
const sw = { id: 'S', ip: '192.0.2.3' }
const profiles = [{ id: 'H', host }, { id: 'A', array }]
const end = (deviceId, portId) => ({ deviceId, portId })
const wire = (a, b) => ({ a, b })
const wires = [wire(end('h', 'h0'), end('d', 'd0')), wire(end('s', 's0'), end('h', 'h1')),
  wire(end('s', 's1'), end('d', 'd1'))]
const network = { id: 'n', name: '实验组网', deviceIds: ['h', 's', 'd'], links: wires }
const inventory = snapshot => verificationNetworks(snapshot, profiles)[0].links.map(line => line.evidence)
const manual = { source: 'manual', strength: 'manual', stale: false }
const observed = { source: 'lldp', strength: 'observed', checked_at: collectedAt, revision: 1, stale: false }
const capture = { ...wires[0], method: 'tcpdump', switchChecked: true, directCandidate: true, hits: 3, nearHits: 3 }
const idFactory = prefix => {
  let next = 0
  return () => prefix + next++
}

async function lab(t) {
  const root = await mkdtemp(join(tmpdir(), 'wire-history-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new ManualTopologyStore(join(root, 'topology.json'))
  const tx = { collectedAt, interfaces: [0, 1].map(i => ({ name: 'eth' + i, kind: 'physical', speedMbps: 25000,
    currentMac: '02:10:00:00:00:0' + i, ips: [], link: 'up' })) }
  const rx = { collectedAt, reports: [{ controller: 'A', profileId: 'A', boards: [], ports: [0, 1].map(i => ({
    index: i, slotPort: 'A0-' + i, controller: 'A', boardId: 0, portId: '0x' + i,
    mac: '02:20:00:00:00:0' + i, linkStatus: 'LINK_UP', nic: 'eth' + (5 + i),
  })) }] }
  const results = {
    'display interface brief': '25GE1/0/1 up up\n25GE1/0/2 up up',
    'display lldp neighbor': '25GE1/0/1 has 1 neighbor(s):\nChassis ID : test\nPort ID : eth1\nSystem name : Linux',
    'display mac-address dynamic': 'MAC Address  VLAN/VSI  Learned-From  Type\n0220-0000-0001  300/-  25GE1/0/2 dynamic\nTotal items displayed = 1',
    'display lldp local': 'System name : CE',
  }
  const ssh = {
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    exec: async (_, cmd) => ({ success: true, stdout: results[cmd] }),
  }
  const req = Object.assign(Readable.from([JSON.stringify({ action: 'collect_switch', profile: sw })]), {
    method: 'POST', url: '/api/pangea-companion/environments', headers: { 'sec-fetch-site': 'same-origin' },
  })
  const res = { writeHead(code) { this.code = code }, end(body) { this.body = JSON.parse(body) } }
  await environmentRouteHandler(req, res, {}, ssh, { topology: store }, {
    get: async () => ({ id: sw.id, switch: { ip: sw.ip, username: 'reader', password: 'secret' } }),
  })
  assert.equal(res.code, 200)
  function devices() {
    store.recordObservation({ action: 'collect_host', profile: host }, tx)
    store.recordObservation({ action: 'collect_dorado', profiles: [array] }, rx)
    return [
      mergeHost({ kind: 'host', name: 'Linux', id: 'h', ports: [] }, tx, host, idFactory('h')).device,
      mergeDorado({ ...doradoDevice('5000-v6-nvme'), kind: 'array', name: 'Dorado', id: 'd' },
        rx, [array], idFactory('d')).device,
      mergeSwitch({ kind: 'switch', name: 'CE', id: 's', ports: [] }, res.body, sw, idFactory('s')).device,
    ]
  }
  const probe = (revision, row, patch = {}) => store.recordObservation(
    { action: 'probe_direct', deviceIds: network.deviceIds, revision, mixed: true, ...patch },
    { cleanup: 'verified', measurements: [row] })
  return { store, devices, tx, rx, probe }
}

test('真实交换机采集路由与端口映射一致时才记来源，手动线和伪造证据均不获确认', async t => {
  const { store, devices } = await lab(t)
  const input = { revision: 0, devices: devices(), networks: [structuredClone(network)],
    wire_history: { [wireHistoryKey('n', wires[0])]: observed } }
  input.networks[0].links[0].evidence = { ...observed, verified: true, password: 'secret' }
  const saved = await store.save(input)
  const swAt = saved.devices[2].switchDiscovery.collectedAt
  assert.deepEqual(inventory(saved), [manual, { ...observed, checked_at: swAt },
    { ...observed, source: 'mac', strength: 'candidate', checked_at: swAt }])
  assert.deepEqual(saved.networks, [network])
  assert.doesNotMatch(JSON.stringify(verificationNetworks(saved, profiles)), /secret|02:20:|02:10:|0220-0000/)
  assert.deepEqual(await new ManualTopologyStore(store.file).read(), saved)
})

test('修改采集结果、重贴来源和客户端伪造已核对不能提升接线强度', async t => {
  const { store, devices } = await lab(t)
  const edited = devices()
  edited[2].ports[0].switchObserved.neighbors[0].portDescription = 'fake'
  const saved = await store.save({ revision: 0, devices: edited, networks: [network] })
  assert.deepEqual(inventory(saved), [manual, manual, manual])
  const injected = structuredClone(saved)
  injected.wire_history = { [wireHistoryKey('n', wires[0])]: observed }
  const updated = await store.save(injected)
  assert.deepEqual(inventory(updated), [manual, manual, manual])
})

test('双标记候选持久化，核验按稳定标识重取历史；改版后不提升，改接后不挪用', async t => {
  const { store, devices, probe } = await lab(t)
  const first = await store.save({ revision: 0, devices: devices(), networks: [] })
  probe(first.revision, capture)
  const saved = await store.save({ ...first, networks: [network] })
  const record = inventory(saved)[0]
  assert.equal(record.source, 'dual_marker')
  assert.equal(record.strength, 'candidate')
  assert.equal(record.stale, false)
  assert.ok(Date.parse(record.checked_at))
  const reopened = new ManualTopologyStore(store.file)
  const selection = { revision: 2, host: 'h:H', array: 'd:A', paths: { target: [0], control: [1, 2] },
    evidence: { strength: 'observed' } }
  const result = await resolveVerificationNetwork(reopened, { list: async () => profiles }, 'network:n', selection)
  assert.deepEqual(result.network.links.map(line => line.evidence), inventory(saved))
  const reordered = structuredClone(saved)
  reordered.networks[0].links.reverse()
  reordered.networks[0].links[2] = wire(wires[0].b, wires[0].a)
  const next = await reopened.save(reordered)
  assert.deepEqual(inventory(next)[2], { ...record, stale: true })
  assert.deepEqual(result.network.links[0].evidence, record)
  await assert.rejects(resolveVerificationNetwork(reopened, { list: async () => profiles }, 'network:n', selection), { statusCode: 409 })
  const changed = structuredClone(next)
  const [one, , three] = changed.networks[0].links
  const oldPort = one.b
  one.b = three.a
  three.a = oldPort
  assert.deepEqual(inventory(await reopened.save(changed))[2], manual)
})

const coverage = { expected: 2, listening: 2, complete: true }
function replay(snapshot, samples, excluded, draft = snapshot.networks[0]) {
  const devices = snapshot.devices.filter(d => draft.deviceIds.includes(d.id))
  const endpoints = endpointIndex(devices)
  const rows = withSavedProbes(findTopologyPeers(devices, [], samples), endpoints, draft, snapshot, excluded)
  return assessWires(draft.links, endpoints, rows)[0]
}

test('抓包改为唯一命中 P1，重读和保存重启均保留 P0 与 P1 差异，主动改接前不能按旧口选路', async t => {
  const { store, devices } = await lab(t)
  const plan = structuredClone({ ...network, deviceIds: ['h', 'd'], links: [wires[0]] })
  const first = await store.save({ revision: 0, devices: devices(), networks: [plan] })
  const input = { action: 'probe_direct', revision: first.revision, deviceIds: plan.deviceIds }
  const initial = { ...wires[0], method: 'tcpdump', hits: 3 }
  store.recordObservation(input, { cleanup: 'verified', coverage, measurements: [initial] })
  const good = await store.save(first)
  const moved = { ...initial, b: end('d', 'd1') }
  store.recordObservation({ ...input, revision: good.revision }, { cleanup: 'verified', coverage, measurements: [moved] })
  const read = await store.read()
  assert.equal(inventory(read)[0].strength, 'candidate')
  assert.equal(replay(read).state, 'diff')
  assert.deepEqual(replay(read).actual.end, moved.b)
  assert.notEqual(replay(read, [], [moved.a]).state, 'diff')
  assert.notEqual(replay(read, [{ a: moved.a, reason: '未命中' }]).state, 'diff')
  const verify = (topology, snapshot) => resolveVerificationNetwork(topology, { list: async () => profiles }, 'network:n',
    { revision: snapshot.revision, host: 'h:H', array: 'd:A', paths: { target: [0] } })
  await assert.rejects(verify(store, read), /接线不符.*P0.*P1/)
  await store.save(read)
  const reopened = new ManualTopologyStore(store.file)
  const saved = await reopened.read()
  assert.deepEqual(saved.networks[0].links, [wires[0]])
  assert.equal(replay(saved).state, 'diff')
  await assert.rejects(verify(reopened, saved), /接线不符.*P0.*P1/)
  saved.networks[0].links = [{ a: moved.b, b: moved.a }]
  const corrected = await reopened.save(saved)
  assert.equal(corrected.wire_peers, undefined)
  assert.equal(replay(corrected).state, 'ok')
  assert.equal((await verify(reopened, corrected)).network.paths.target.array_port, 'A.IOM0.P1')
})

for (const changeHost of [false, true]) test('已核对后只改登记' + (changeHost ? '主机口' : '阵列口') +
  '，草稿、重启及刷新时间后均保留原实测差异，直到收到新的复测结果', async t => {
  const { store, devices } = await lab(t)
  const plan = structuredClone({ ...network, deviceIds: ['h', 'd'], links: [wires[0]] })
  const first = await store.save({ revision: 0, devices: devices(), networks: [plan] })
  const input = { action: 'probe_direct', revision: first.revision, deviceIds: plan.deviceIds }
  const row = { ...wires[0], method: 'tcpdump', hits: 3 }
  store.recordObservation(input, { cleanup: 'verified', coverage, measurements: [row] })
  await store.save(first)
  const reopened = new ManualTopologyStore(store.file)
  const snap = await reopened.read()
  const checkedAt = inventory(snap)[0].checked_at
  const draft = structuredClone(snap.networks[0])
  draft.links = [changeHost ? wire(row.b, end('h', 'h1')) : wire(end('d', 'd1'), row.a)]
  assert.equal(replay(snap, [], [], draft).state, 'diff')
  assert.deepEqual(replay(snap, [], [], draft).actual.end, changeHost ? row.a : row.b)
  await reopened.save({ ...snap, networks: [draft] })
  const restarted = new ManualTopologyStore(store.file)
  const wrong = await restarted.read()
  assert.equal(replay(wrong).state, 'diff')
  assert.deepEqual(inventory(wrong)[0], manual)
  const at = wrong.devices[0].hostDiscovery.collectedAt = '2026-01-02T03:04:10.000Z'
  for (const port of wrong.devices[0].ports) port.hostObserved.collectedAt = at
  const refreshed = await restarted.save(wrong)
  assert.equal(refreshed.wire_peers['n:h/h0'].checked_at, checkedAt)
  assert.equal(replay(refreshed).state, 'diff')
  await assert.rejects(resolveVerificationNetwork(restarted, { list: async () => profiles }, 'network:n',
    { revision: refreshed.revision, host: 'h:H', array: 'd:A', paths: { target: [0] } }), /接线不符/)
  restarted.recordObservation({ ...input, revision: refreshed.revision }, {
    cleanup: 'verified', coverage, measurements: [{ a: row.a, method: 'tcpdump', reason: '未命中' }],
  })
  assert.equal((await restarted.read()).wire_peers, undefined)
})

test('抓包错口重读后仍优先于同一轮清单里的 ARP 提示，失败复测立即失效', async t => {
  const { store, devices, tx, rx } = await lab(t)
  const plan = structuredClone({ ...network, deviceIds: ['h', 'd'], links: [wires[0]] })
  tx.interfaces[0].neighborMac = rx.reports[0].ports[0].mac
  const first = await store.save({ revision: 0, devices: devices(), networks: [plan] })
  const moved = { a: wires[0].a, b: end('d', 'd1'), method: 'tcpdump', hits: 3 }
  const input = { action: 'probe_direct', deviceIds: plan.deviceIds, revision: first.revision }
  store.recordObservation(input, { cleanup: 'verified', coverage, measurements: [moved] })
  const saved = await store.save(first)
  const reopened = new ManualTopologyStore(store.file)
  assert.equal(replay(await reopened.read()).state, 'diff')
  reopened.recordObservation({ ...input, revision: saved.revision }, { cleanup: 'unconfirmed', coverage, measurements: [moved] })
  assert.equal((await reopened.read()).wire_peers, undefined)
  await reopened.save(saved)
  assert.equal((await new ManualTopologyStore(store.file).read()).wire_peers, undefined)
})

test('抓包差异只采信当前版本的完整回执，失败复测和更换设备后不得复活，POST 不能伪造', async t => {
  const { store, devices } = await lab(t)
  const plan = structuredClone({ ...network, deviceIds: ['h', 'd'], links: [wires[0]] })
  const moved = { a: wires[0].a, b: end('d', 'd1'), method: 'tcpdump', hits: 3 }
  const forged = { 'n:h/h0': { ...observed, source: 'tcpdump', target: moved.b } }
  const first = await store.save({ revision: 0, devices: devices(), networks: [plan], wire_peers: forged })
  assert.equal(first.wire_peers, undefined)
  const observe = (patch = {}, revision = first.revision) => store.recordObservation(
    { action: 'probe_direct', revision, deviceIds: plan.deviceIds }, { cleanup: 'verified', coverage, measurements: [moved], ...patch })
  observe({}, 0)
  assert.equal((await store.read()).wire_peers, undefined)
  for (const patch of [{ cleanup: 'unconfirmed' }, { coverage: undefined }, { coverage: { ...coverage, listening: 1 } },
    { measurements: [moved, { ...moved, b: wires[0].b }] },
    { measurements: [{ a: moved.a, method: 'tcpdump', reason: '本轮未命中' }] }]) {
    observe()
    assert.equal(replay(await store.read()).state, 'diff')
    observe(patch)
    assert.equal((await store.read()).wire_peers, undefined)
  }
  observe({ measurements: [moved, { ...moved, a: end('h', 'h1') }] })
  assert.equal((await store.read()).wire_peers, undefined)
  observe({ measurements: [{ a: end('h', 'h1'), method: 'tcpdump', reason: '本轮未命中' }] })
  observe()
  const live = await store.read()
  assert.equal(replay(live).state, 'diff')
  live.devices[0].ports[0].hostObserved.currentMac = '02:10:00:00:01:77'
  assert.equal((await store.save(live)).wire_peers, undefined)
})

for (const mixed of [false, true]) test((mixed ? '混合推定直连' : '纯直连') + '保存后重开仍已核对，改备注保留，复测失败和换卡不复用', async t => {
  const { store, devices } = await lab(t)
  const plan = structuredClone(mixed ? network : { ...network, deviceIds: ['h', 'd'], links: [wires[0]] })
  const first = await store.save({ revision: 0, devices: devices(), networks: [plan] })
  const row = mixed ? { ...capture, directInferred: true } : { ...wires[0], method: 'tcpdump', hits: 2 }
  const input = { action: 'probe_direct', revision: first.revision, deviceIds: plan.deviceIds, mixed }
  store.recordObservation(input, { cleanup: 'verified', coverage, measurements: [row] })
  await store.save(first)
  const reopened = new ManualTopologyStore(store.file)
  const snap = await reopened.read()
  const [proof] = inventory(snap)
  assert.equal(proof.strength, 'observed')
  assert.equal(proof.source, mixed ? 'dual_marker' : 'tcpdump')
  assert.equal(Boolean(proof.directInferred), mixed)
  assert.equal(wireRecord(proof).review, false)
  assert.equal(replay(snap).state, 'ok')
  assert.match(replay(snap).evidence, /组网 v2/)
  if (mixed) assert.match(replay(snap).label, /推定直连/)
  const missed = { a: row.a, reason: '本轮未命中', method: 'tcpdump' }
  assert.equal(replay(snap, [missed]).state, 'wait')
  assert.equal(replay(snap, [], [row.a]).state, 'wait')
  assert.notEqual(replay(snap, [{ ...row, incomplete: true }]).state, 'ok')
  const offline = structuredClone(snap)
  offline.devices[1].discovery.failedAt = collectedAt
  assert.equal(replay(offline).state, 'wait')
  const replaced = structuredClone(snap)
  replaced.devices[0].ports[0].hostObserved.currentMac = '02:10:00:00:01:77'
  const changed = await reopened.save(replaced)
  assert.equal(inventory(changed)[0].stale, true)
  assert.notEqual(replay(changed).state, 'ok')
  reopened.recordObservation({ ...input, revision: changed.revision }, { cleanup: 'verified', coverage, measurements: [row] })
  const refreshed = await reopened.save(changed)
  const [a] = inventory(refreshed)
  refreshed.networks[0].links[0] = { a: row.b, b: row.a, note: '只改备注和方向' }
  const kept = await reopened.save(refreshed)
  assert.equal(inventory(kept)[0].checked_at, a.checked_at)
  assert.equal(replay(kept).state, 'ok')
  const host = kept.devices[0]
  const at = host.hostDiscovery.collectedAt = '2026-01-02T03:04:10.000Z'
  for (const port of host.ports) port.hostObserved.collectedAt = at
  const scanned = await reopened.save(kept)
  assert.equal(inventory(scanned)[0].checked_at, a.checked_at)
  assert.equal(replay(scanned).state, 'ok')
  reopened.recordObservation({ ...input, revision: scanned.revision }, { cleanup: 'verified', coverage, measurements: [missed] })
  await reopened.save(scanned)
  const afterMiss = await new ManualTopologyStore(store.file).read()
  assert.equal(inventory(afterMiss)[0].strength, 'candidate')
  assert.notEqual(replay(afterMiss).state, 'ok')
})

test('丢失监听覆盖、旧双标记和不同发送口争用同一接收口都不能产生绿色历史', async t => {
  for (const change of ['no-coverage', 'partial', 'old', 'collision']) {
    const { store, devices } = await lab(t)
    const first = await store.save({ revision: 0, devices: devices(), networks: [network] })
    const input = { action: 'probe_direct', revision: first.revision, deviceIds: network.deviceIds, mixed: true }
    const row = { ...capture, directInferred: change !== 'old' }
    store.recordObservation(input, { cleanup: 'verified', measurements: [row],
      coverage: change === 'no-coverage' ? undefined : change === 'partial' ? { ...coverage, listening: 1 } : coverage })
    if (change === 'collision') store.recordObservation(input, { cleanup: 'verified', coverage,
      measurements: [{ ...row, a: end('other', 'eth0') }] })
    const snap = await store.save(first)
    assert.notEqual(inventory(snap)[0].strength, 'observed', change)
    assert.notEqual(replay(snap).state, 'ok', change)
  }
})

test('限定探测版本、组网成员和物理端口；换卡不能沿用回执，组网锁仍保护业务接线', async t => {
  const { store, devices, probe } = await lab(t)
  const first = await store.save({ revision: 0, devices: devices(), networks: [] })
  probe(0, capture)
  probe(1, capture, { deviceIds: ['h', 'd'] })
  assert.deepEqual(inventory(await store.save({ ...first, networks: [network] }))[0], manual)
  const snapshot = await store.read()
  probe(2, capture)
  const withReceipt = await store.read()
  const locks = { qa: { environment_id: 'network:n' } }
  await guardNetworkEdit(store, snapshot, locks)
  const edited = structuredClone(withReceipt)
  edited.networks[0].links[0].note = 'changed'
  await assert.rejects(guardNetworkEdit(store, edited, locks), { statusCode: 409 })
  snapshot.devices[0].ports[0].hostObserved.currentMac = '02:10:00:00:01:77'
  const changed = await store.save(snapshot)
  assert.equal(inventory(changed)[0].stale, true)
})

test('核验选线显示候选和旧版提示，交换机接线不声明转发连通', async t => {
  const { store, devices, probe } = await lab(t)
  const first = await store.save({ revision: 0, devices: devices(), networks: [] })
  probe(1, capture)
  const saved = await store.save({ ...first, networks: [network] })
  const [n] = verificationNetworks(await store.save(saved), profiles)
  n.paths = { target: { link_indices: [0] }, control: { link_indices: [1, 2] } }
  const h = (tag, props, ...children) => children.flat(Infinity).join(' ')
  const text = verificationWiring(h, n)
  assert.match(text, /双标记候选.*旧版/)
  assert.match(text, /建议执行前复核/)
  assert.match(text, /交换机转发待验证/)
  assert.match(text, /LLDP 记录/)
  assert.match(text, /MAC候选|MAC 候选/)
})

test('纯直连保留 LACP 成员证据和 ARP 提示，阵列失联后标为旧版', async t => {
  const { tx, rx, store, devices } = await lab(t)
  const direct = { ...network, deviceIds: ['h', 'd'], links: [wires[0], wire(end('h', 'h1'), end('d', 'd1'))] }
  const hostMac = tx.interfaces[0].currentMac, arrayMac = rx.reports[0].ports[0].mac
  tx.interfaces[0].bond = 'bond0'
  tx.interfaces[0].lacp = { bond: 'bond0', actorSystem: hostMac, actorPort: 1, partnerSystem: arrayMac, partnerPort: 5 }
  rx.reports[0].ports[0].bond = 'bond1'
  rx.reports[0].ports[0].lacp = { bond: 'bond1', actorSystem: arrayMac, actorPort: 5, partnerSystem: hostMac, partnerPort: 1 }
  tx.interfaces[1].neighborMac = rx.reports[0].ports[1].mac
  const saved = await store.save({ revision: 0, devices: devices(), networks: [direct] })
  assert.deepEqual(inventory(saved), [{ ...observed, source: 'lacp' }, { ...observed, source: 'arp', strength: 'candidate' }])
  saved.devices[1].discovery.failedAt = collectedAt
  assert.ok(inventory(await store.save(saved)).every(record => record.stale))
})

test('现有线收到探测后可查看快照，再保存保留原始时间', async t => {
  const { store, devices, probe } = await lab(t)
  const saved = await store.save({ revision: 0, devices: devices(), networks: [network] })
  probe(1, capture)
  const first = inventory(await store.read())[0]
  assert.equal(first.strength, 'candidate')
  assert.equal(first.source, 'dual_marker')
  assert.deepEqual(inventory(await store.save(saved))[0], { ...first, revision: 2 })
  const next = await new ManualTopologyStore(store.file).read()
  assert.deepEqual(inventory(next)[0], { ...first, revision: 2 })
})

test('纯直连计数和抓包保留不同来源，清理未确认和矛盾回执一律不记', async t => {
  for (const [row, cleanup, expected] of [
    [{ ...wires[0], rounds: [7, 13] }, undefined, 'counter'],
    [{ ...wires[0], rounds: [7] }, undefined, 'manual'],
    [{ ...wires[0], method: 'tcpdump', hits: 3 }, 'verified', 'tcpdump'],
    [{ ...wires[0], method: 'tcpdump', hits: 3 }, 'unconfirmed', 'manual'],
    [{ ...wires[0], method: 'tcpdump', hits: 3, cleanup: 'unconfirmed' }, 'verified', 'manual'],
    [{ ...wires[0], method: 'tcpdump', hits: 3, reason: '不唯一' }, 'verified', 'manual'],
  ]) {
    const { store, devices } = await lab(t)
    const direct = { ...network, deviceIds: ['h', 'd'], links: [wires[0]] }
    const saved = await store.save({ revision: 0, devices: devices(), networks: [] })
    store.recordObservation({ action: 'probe_direct', revision: saved.revision, deviceIds: direct.deviceIds },
      { cleanup, measurements: [row] })
    assert.equal(inventory(await store.save({ ...saved, networks: [direct] }))[0].source, expected)
  }
})

test('未覆盖所有接收口的唯一标记命中只记录为候选，不能随保存升级', async t => {
  for (const incomplete of [false, true]) {
    const { store, devices } = await lab(t)
    const direct = { ...network, deviceIds: ['h', 'd'], links: [wires[0]] }
    const saved = await store.save({ revision: 0, devices: devices(), networks: [] })
    store.recordObservation({ action: 'probe_direct', revision: saved.revision, deviceIds: direct.deviceIds }, {
      cleanup: 'verified', measurements: [{ ...wires[0], method: 'tcpdump', hits: 3, incomplete }],
      ...(!incomplete && { coverage: { complete: false, expected: 2, listening: 1 } }),
    })
    const [record] = inventory(await store.save({ ...saved, networks: [direct] }))
    assert.equal(record.source, 'tcpdump')
    assert.equal(record.strength, 'candidate')
  }
})

test('候选在清单和图中显示同样的来源，选中后只提交版本、端点和路径引用', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS) throw error
    return t.skip('缺少 DOM 依赖')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => {
    await act(async () => root.unmount())
    await window.happyDOM.close()
  })
  const { store, devices, probe } = await lab(t)
  const first = await store.save({ revision: 0, devices: devices(), networks: [] })
  probe(1, capture)
  const [snapshot] = verificationNetworks(await store.save({ ...first, networks: [network] }), profiles)
  let form
  function View() {
    form = useVerificationNetwork(React, { network: snapshot, environments: profiles })
    return form.fields
  }
  await act(async () => root.render(h(View)))
  const find = selector => document.querySelector(selector)
  assert.match(find('[data-wire-source=dual_marker]').textContent, /双标记候选.*组网 v2/)
  const toggle = [...document.querySelectorAll('button')].find(b => b.textContent === '图上选线')
  await act(async () => toggle.click())
  const source = find('.vn-map button[aria-label="Linux · eth0"]')
  assert.match(source.getAttribute('aria-description'), /双标记候选.*组网 v2/)
  await act(async () => source.click())
  assert.match(find('[data-testid=wiring-evidence-target]').textContent, /双标记候选.*执行前复核/)
  assert.deepEqual(form.payload, { network_selection: { revision: 2, host: 'h:H', array: 'd:A', paths: { target: [0] } } })
  assert.equal(form.issue, '')
})

test('交换机流量计数增长不抹掉同组网的实测直连记录，VLAN 变化仍要求复测', async t => {
  const { store, devices } = await lab(t)
  const list = devices()
  const obs = list[2].ports[0].switchObserved
  obs.stats = { speedMbps: 25000, rxBytes: 100, txPackets: 10, crc: 0 }
  obs.vlan = { type: 'access', pvid: 10, allowed: '--' }
  const first = await store.save({ revision: 0, devices: list, networks: [network] })
  store.recordObservation({ action: 'probe_direct', deviceIds: network.deviceIds, revision: first.revision, mixed: true },
    { cleanup: 'verified', coverage, measurements: [{ ...capture, directInferred: true }] })
  const saved = await store.save(first)
  assert.equal(inventory(saved)[0].strength, 'observed')
  const scan = saved.devices[2]
  scan.switchDiscovery.collectedAt = '2026-12-22T00:01:01.000Z'
  for (const p of scan.ports) p.switchObserved.collectedAt = scan.switchDiscovery.collectedAt
  scan.ports[0].switchObserved.stats.rxBytes += 120
  scan.ports[0].switchObserved.stats.txPackets++
  const refreshed = await store.save(saved)
  assert.equal(inventory(refreshed)[0].stale, false)
  assert.equal(inventory(refreshed)[0].strength, 'observed')
  refreshed.devices[2].ports[0].switchObserved.vlan.pvid = 11
  assert.equal(inventory(await store.save(refreshed))[0].stale, true)
})
