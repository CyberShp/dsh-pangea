import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { verificationNetworks, resolveVerificationNetwork } from '../src/execution/verification-networks.js'
import { networkRecovery, verificationWiring, wireHandoff } from '../src/verification-networks-view.js'
import { createVerificationMap } from '../src/verification-map.js'
import { resolveWiringPaths } from '../src/verification-paths.js'
import { wiringImage } from '../src/network-review.js'
import { buildStage0ProbeCommand, parseStage0Snapshot, resolvePortSlotSpecs } from '../src/live-verification.js'
import { compareNetwork, networkScope } from '../src/live-network-check.js'

const profiles = [{ id: 'ssh', host: { ip: '192.0.2.1' }, array: { ip: '192.0.2.2' } }]
const collectedAt = '2026-12-29T01:00:00.000Z'
const selection = { revision: 5, host: 'h:ssh', array: 'a:ssh' }
const wire = (first, second) => {
  const ref = ([deviceId, portId]) => ({ deviceId, portId })
  return { a: ref(first), b: ref(second) }
}
function fixture() {
  const host = { id: 'h', name: '负载机', kind: 'host', address: profiles[0].host.ip, hostDiscovery: { collectedAt },
    ports: ['ens2f0', 'ens2f1', 'ens2f2'].map(name => ({ name, id: name, link: 'up',
      hostObserved: { collectedAt, name, kind: 'physical', link: 'up' } })) }
  const array = { id: 'a', name: 'Dorado', kind: 'array', address: profiles[0].array.ip, discovery: { collectedAt },
    ports: [0, 1, 2].map(i => ({ id: 'p' + i, name: 'A.IOM1.P' + i, link: 'up',
      observed: { collectedAt, slotPort: 'A1-' + i, linkStatus: 'LINK_UP', nic: 'eth-s' + (4 + i), vrf: 'vrf-srv' } })) }
  const sw = { id: 's', name: '交换机', kind: 'switch', switchDiscovery: { collectedAt },
    ports: ['in', 'out'].map((id, i) => ({ id, name: 'GE1/0/' + (i + 1), link: 'up',
      switchObserved: { collectedAt, link: 'up', neighbors: [{ systemName: i ? 'Dorado' : '负载机', portId: i ? 'A1-0' : 'ens2f1' }] } })) }
  return { revision: 5, devices: [host, array, sw], networks: [{ id: 'lab', name: '差异组网', deviceIds: ['h', 'a', 's'],
    links: [wire(['h', 'ens2f0'], ['s', 'in']), wire(['s', 'out'], ['a', 'p0']), wire(['h', 'ens2f2'], ['a', 'p2'])] }] }
}
const launch = (snapshot, paths) => resolveVerificationNetwork({ read: async () => snapshot }, { list: async () => profiles },
  'network:lab', { ...selection, paths })
const text = (type, props, ...children) => children.flat(Infinity).join(' ')

test('接线方向不影响错线结论，清单、图上选路、导出与启动均排除错线，其他手动线可选', async () => {
  const snapshot = fixture()
  const { links } = snapshot.networks[0]
  for (const reverse of [false, true]) {
    if (reverse) links[0] = { a: links[0].b, b: links[0].a }
    const [view] = verificationNetworks(snapshot, profiles)
    assert.match(view.links[0].peer_conflict, /登记 .*ens2f0，实测 .*ens2f1/)
    assert.equal(view.links[0].a.link_status, 'LINK_UP')
    assert.equal(view.links[0].b.link_status, 'LINK_UP')
    assert.ok(wireHandoff(view, { id: view.id, revision: view.revision, key: view.link_keys[0] }).stale)
    const selected = { host: view.targets.host[0], array: view.targets.array[0] }
    const blocked = { target: [0, 1] }
    assert.match(resolveWiringPaths(view.links, blocked, selected).issue, /接线不符.*ens2f0.*ens2f1/)
    delete view.links[0].peer_conflict
    await assert.rejects(launch(snapshot, blocked), { statusCode: 409, message: /目标路径.*接线不符.*ens2f0.*ens2f1/ })
    await assert.rejects(launch(snapshot, { target: [2], control: [0, 1] }), /对照路径.*接线不符/)
    const { network } = await launch(snapshot, { target: [2] })
    assert.equal(network.paths.target.host_nic, 'ens2f2')
    assert.match(network.links[0].peer_conflict, /ens2f1/)
    const svg = wiringImage('差异组网', snapshot.devices, links)
    assert.match(svg, /01 号线 · 接线不符/)
    assert.match(svg, /登记 .*ens2f0.*实测 .*ens2f1/)
    assert.doesNotMatch(svg, /192\.0\.2\./)
    const buttons = []
    const h = (tag, props, ...children) => {
      if (tag === 'button') buttons.push(props)
      return text(tag, props, ...children)
    }
    const picker = { selected, picked: {}, interfaces: {}, busy: false }
    const list = verificationWiring(h, network, picker)
    assert.match(list, /登记 .*ens2f0.*实测 .*ens2f1/)
    assert.match(list, /采集 Up/)
    const cable = buttons.filter(b => b['aria-label']?.startsWith('接线 '))
    assert.deepEqual(cable.map(b => b.disabled), [true, true, false, false, false, false])
    buttons.length = 0
    const MapView = createVerificationMap({ createElement: h, useState: x => [x], useRef: () => ({}), useMemo: fn => fn() })
    const map = MapView({ links: network.links, picker, labels: { target: '目标', control: '对照' }, roleColors: {},
      statuses: network.links.map(l => ({ state: l.peer_conflict ? 'diff' : 'up' })), linkText: () => 'Up' })
    assert.match(map, /接线不符.*ens2f1/)
    assert.equal(buttons.filter(b => b['data-cable-state'] === 'diff' && b.disabled).length, 2)
  }
})

test('直连双端 Up 但对端为另一物理口，改接后仅按新口选路', async () => {
  const snapshot = fixture()
  snapshot.networks[0].deviceIds = ['h', 'a']
  snapshot.networks[0].links = [wire(['h', 'ens2f0'], ['a', 'p0'])]
  snapshot.devices[0].ports[0].hostObserved.lldpNeighbor = { systemName: 'Dorado', portId: 'A1-1' }
  const paths = { target: [0] }
  await assert.rejects(launch(snapshot, paths), /登记 .*A\.IOM1\.P0，实测 .*A\.IOM1\.P1/)
  snapshot.networks[0].links[0].b.portId = 'p1'
  const { network } = await launch(snapshot, paths)
  assert.equal(network.paths.target.array_port, 'A.IOM1.P1')
  assert.equal(network.links[0].peer_conflict, undefined)
})

const snap = (...rows) => parseStage0Snapshot(['---PANGEA_SNAP_BEGIN---', ...rows, '---PANGEA_SNAP_END---'].join('\n'),
  { strictIsolation: true })
const scope = { array: { dorado: true, ports: ['A.IOM1.P0'], roles: { 'A.IOM1.P0': ['target'] } } }
const compare = (start, end, target = scope) => compareNetwork(target, { array: start }, { array: end }, resolvePortSlotSpecs)

test('show port 不可用时，复查按本控 Slot ID、sysshowport Name 和 sysfs 关联 VRF 物理口并检出 IP 改变', { skip: process.platform === 'win32' }, t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dorado-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const net = path.join(dir, 'net')
  mkdirSync(path.join(net, 'eth-s4', 'device'), { recursive: true })
  mkdirSync(path.join(net, 'vrf-srv'))
  symlinkSync('../vrf-srv', path.join(net, 'eth-s4', 'master'))
  writeFileSync(path.join(net, 'eth-s4', 'address'), '02:00:00:00:01:04\n')
  const slot = path.join(dir, 'bsp')
  writeFileSync(slot, 'Slot ID is 0\n')
  const read = (ip, after) => {
    const command = buildStage0ProbeCommand({ networkOnly: after, probeArrayPorts: !after, probeDoradoLinks: true })
      .replaceAll('/sys/class/net', net).replaceAll('/proc/osp/bsp', slot)
    const sh = [
      'ip() { case "$1 $2" in "-o addr") echo "2: eth-s4 inet ' + ip + '/24" ;; "-br link") echo "eth-s4 UP" ;; "-d link") echo "9: vrf-srv:"; echo "  vrf table 101";; esac; }',
      'anytest() { [ "$1" = sysshowport ] || return 127; echo "PortId Slot-Port Name Link_Status"; echo "1 A1-0 eth-s4 LINK_UP"; echo "1 B1-0 eth-s4 LINK_UP"; }',
      'timeout() { shift; "$@"; }', command,
    ].join('\n')
    return parseStage0Snapshot(execFileSync('sh', ['-c', sh], { encoding: 'utf8' }), { strictIsolation: true, requestedPort: 'A1-0' })
  }
  const start = read('198.51.100.1', false)
  const end = read('198.51.100.2', true)
  assert.deepEqual(start.dorado_nics, { 'A1-0': 'eth-s4', 'B1-0': null })
  assert.deepEqual(start.whitelisted_data_nics, [])
  assert.deepEqual(start.whitelisted_data_ips, [])
  assert.deepEqual(start.available_data_ips, [])
  const result = compare(start, end)
  assert.equal(result.status, 'changed')
  assert.equal(result.checked, 2)
  assert.deepEqual(result.changes, [{ target: 'array', port: 'A.IOM1.P0', field: 'ips',
    before: '198.51.100.1', after: '198.51.100.2', unknown: false }])
})

test('未读全、同控重名、控制器切换、丢失映射均未核对，确认无地址与未采集分开', async () => {
  const observation = (id = '0', extra = '', ok = true) => snap('DORADO_OWNER:Slot ID is ' + id,
    'DORADO_NET:ARRAY_NETDEV_LIST', 'DORADO_NET:ARRAY_NETDEV\teth-s4\t02:00:00:00:01:04\tvrf-srv\tvrf',
    'DORADO:PortId Slot-Port Name Link_Status', 'DORADO:1 A1-0 eth-s4 LINK_UP', extra, 'LINK:eth-s4 UP',
    ok ? 'ADDR:PANGEA_ADDR_OK' : 'ADDR:2: eth-s4 inet 198.51.100.1/24')
  const none = observation()
  assert.equal(compare(none, none).rows[1].before, '无')
  for (const bad of [observation('1'), observation('0', 'DORADO:2 A1-1 eth-s4 LINK_UP'), observation('0', '', false),
    observation('0', 'ARRAY_PORT:A1-0 nic=eth7'), observation('0', 'DORADO_OWNER:Slot ID is 1')]) {
    const result = compare(bad, bad)
    assert.equal(result.status, 'unknown')
    assert.equal(result.checked, 1)
    assert.equal(result.unknown, 1)
    assert.match(networkRecovery(text, result), /未核对 · (未能唯一关联本控物理网卡|地址采集不完整)/)
  }
  const snapshot = fixture()
  const { network } = await launch(snapshot, { target: [2] })
  const { array } = networkScope(network)
  const missing = snap('DORADO:PortId Slot-Port Link_Status', 'DORADO:3 A1-2 LINK_UP')
  const result = compare(missing, missing, { array })
  assert.equal(result.status, 'unknown')
  assert.equal(result.changes[0].field, 'ips')
  assert.match(result.changes[0].reason, /缺少本轮端口映射/)
})
