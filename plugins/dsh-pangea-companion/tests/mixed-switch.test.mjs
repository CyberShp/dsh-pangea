import assert from 'node:assert/strict'
import test from 'node:test'
import { reconcileMixed } from '../src/execution/direct-probe.js'
import { evaluateSwitchEvidence, readSwitchEvidence } from '../src/execution/mixed-switch.js'

const collectedAt = '2026-12-26T06:00:00.000Z'
const source = '02:00:00:00:00:01'
const target = '02:00:00:00:00:02'
const other = '02:00:00:00:00:03'
const header = 'MAC Address    VLAN/VSI    Learned-From    Type'
const table = (...rows) => [header, ...rows, 'Total items displayed = ' + rows.length].join('\r\n')
const row = (mac, name = '25GE1/0/1') => mac + ' 300/- ' + name + ' dynamic'
const neighbor = (system, port, jack = '25GE1/0/1', chassis = 'box') =>
  jack + ' has 1 neighbor(s):\nNeighbor index : 1\nChassis ID : ' + chassis + '\nPort ID : ' + port + '\nSystem name : ' + system

// Exercise the production collector and its parsers. Only the SSH transport
// returns local fixture output. A new session is required for every sample.
function lab(count = 1) {
  const host = { id: 'h', kind: 'host', name: 'Linux', hostDiscovery: { collectedAt, system: { hostname: 'node' } },
    ports: [{ id: 'p', name: 'old-label', link: 'up', hostObserved: {
      name: 'eth0', kind: 'physical', link: 'up', currentMac: source, collectedAt,
    } }] }
  const array = { id: 'a', kind: 'array', name: 'Dorado', discovery: { collectedAt },
    ports: [{ id: 'b', name: 'A.IOM0.P0', link: 'up', observed: {
      mac: target, slotPort: 'A0-0', portId: '0x1', linkStatus: 'LINK_UP', nic: 'eth5', collectedAt,
    } }] }
  const switches = [], outputs = new Map(), records = new Map()
  for (let i = 0; i < count; i++) {
    const id = 'sw' + i, ip = '192.0.2.' + (i + 10)
    const ports = ['25GE1/0/1', '25GE1/0/2'].map((name, j) => ({ id: 's' + j, name, link: 'up',
      switchObserved: { name, link: 'up', collectedAt, neighbors: [], macs: [] } }))
    switches.push({ id, name: id, kind: 'switch', address: ip, ports,
      switchDiscovery: { collectedAt, profile: { id, ip }, local: { systemName: id } } })
    records.set(id, { id, switch: { ip, username: 'operator', password: 'ssh-secret', port: 22 } })
    outputs.set(ip, {
      'display interface brief': ports.map(p => p.name + ' up up').join('\n'),
      'display lldp neighbor': 'No LLDP neighbor',
      'display mac-address dynamic': table(),
      'display lldp local': 'System name : ' + id,
    })
  }
  const history = [], events = [], controller = new AbortController()
  const ctx = {
    devices: [host, array, ...switches], signal: controller.signal, progress: (...args) => events.push(args),
    profiles: { get: async id => records.get(id) },
    ssh: {
      createSession({ host }) {
        history.push('open')
        return { getClient: async () => ({ host }), close: () => history.push('close') }
      },
      async exec(alias, cmd, timeout, { session }) {
        const { host } = await session.getClient()
        history.push(cmd)
        const stdout = outputs.get(host)[cmd]
        return { success: !!stdout, stdout }
      },
    },
  }
  const read = phase => readSwitchEvidence(ctx, phase)
  const check = (a, b) => evaluateSwitchEvidence(a, b, host, host.ports[0], array, array.ports[0])
  const preflight = before => evaluateSwitchEvidence(before, before, host, host.ports[0])
  const reply = (cmd, value, i = 0) => { outputs.get(switches[i].address)[cmd] = value }
  const fdb = (value, i) => reply('display mac-address dynamic', value, i)
  const lldp = value => reply('display lldp neighbor', value)
  return { ctx, read, check, preflight, reply, fdb, lldp, host, array, switches, records, history, events, controller }
}

test('完整空表只放行发包和双标记复核，不把同一次采集复用为探测后证据', async () => {
  const { read, check, preflight, host, array, reply, history, events } = lab()
  delete array.ports[0].observed.mac
  const before = await read('before')
  assert.deepEqual(preflight(before), { clear: true })
  assert.match(check(before, before).reason, /发生变化/)
  reply('display interface brief', '25GE1/0/2 up up\n25GE1/0/1 up up')
  const after = await read('after')
  assert.deepEqual(check(before, after), { clear: true })
  assert.match(evaluateSwitchEvidence(before, after, host, host.ports[0]).reason, /阵列/)
  assert.deepEqual(history, Array(2).fill(['open', 'display interface brief', 'display lldp neighbor',
    'display mac-address dynamic', 'display lldp local', 'close']).flat())
  for (const phase of ['探测前', '探测后']) {
    const reads = events.filter(([, title, , total]) => title.startsWith(phase) && total === 4)
    assert.deepEqual(reads.map(([, , done]) => done), [0, 1, 2, 3])
    assert.match(reads[0][1], /交换机 1\/1 · 读取物理端口状态/)
  }
  assert.doesNotMatch(JSON.stringify(events), /display |192\.0|ssh-secret|operator|02:00/)
})

test('多台交换机逐台核对，只给探测后新学到的唯一干净物理口候选', async () => {
  const { read, check, fdb, switches } = lab(2)
  const before = await read('before')
  fdb(table(row('0200-0000-0001')), 1)
  const after = await read('after')
  assert.deepEqual(check(before, after), { reason: '交换机在探测后新学到主机 MAC，仅作交换机口候选。',
    observedSwitch: { deviceId: 'sw1', portId: 's0' } })
  assert.deepEqual(switches[1].ports[0].switchObserved.macs, [])
  fdb(table(row(source)), 0)
  const moved = check(before, await read('after'))
  assert.match(moved.reason, /漂移/)
  assert.equal(moved.conflict, true)
  assert.equal(moved.observedSwitch, undefined)
})

test('已有、消失、漂移、共享和上联口 MAC 都不能确认直连', async () => {
  const { read, check, preflight, fdb, lldp } = lab()
  fdb(table(row(source)))
  const before = await read('before')
  assert.match(preflight(before).reason, /探测前已学到/)
  assert.match(check(before, await read('after')).reason, /探测前已学到/)
  fdb(table())
  assert.match(check(before, await read('after')).reason, /记录消失/)
  fdb(table(row(source, '25GE1/0/2')))
  assert.match(check(before, await read('after')).reason, /漂移/)
  fdb(table(row(source), row(other)))
  assert.match(check(before, await read('after')).reason, /不能确定唯一/)
  fdb(table(row(source)))
  lldp(neighbor('unrelated', 'eth0'))
  assert.match(check(before, await read('after')).reason, /不能确定唯一/)
  const priorUplink = await read('before')
  lldp('No LLDP neighbor')
  assert.match(check(priorUplink, await read('after')).reason, /不能确定唯一/)
  fdb(table(row(other)))
  const priorStation = await read('before')
  fdb(table(row(source)))
  assert.match(check(priorStation, await read('after')).reason, /不能确定唯一/)
})

test('聚合口或无法定位的 MAC 只阻断相关端口，阵列端证据也有否决权', async () => {
  const { read, check, fdb } = lab()
  fdb(table(row(other, 'Eth-Trunk1')))
  const before = await read('before')
  assert.deepEqual(check(before, await read('after')), { clear: true })
  fdb(table(row(source, 'Eth-Trunk1'), row(source)))
  assert.match(check(before, await read('after')).reason, /聚合或未定位/)
  for (const jack of ['25GE1/0/1', 'Eth-Trunk1', '25GE1/9/9']) {
    fdb(table(row(target, jack)))
    assert.match(check(before, await read('after')).reason, /交换机记录了阵列 MAC/)
  }
  const previous = await read('before')
  fdb(table())
  assert.match(check(previous, await read('after')).reason, /交换机记录了阵列 MAC/)
})

test('主机反向 LLDP、交换机物理口和逻辑口邻居均可阻断，机箱 ID 单独不指明端口', async () => {
  const { read, check, lldp, host } = lab()
  const before = await read('before')
  lldp(neighbor('node', 'eth1', '25GE1/0/1', source))
  assert.deepEqual(check(before, await read('after')), { clear: true })
  for (const output of [neighbor('node', 'eth0'), neighbor('box', source), neighbor('Linux', 'eth0', 'Eth-Trunk1')]) {
    lldp(output)
    assert.match(check(before, await read('after')).reason, /主机端口有 LLDP/)
  }
  lldp(neighbor('Dorado', 'A0-0'))
  assert.match(check(before, await read('after')).reason, /LLDP 邻居指向阵列/)
  host.ports[0].hostObserved.lldpNeighbor = { chassisId: 'unknown', portId: 'GE0/0/9' }
  assert.match(check(before, await read('after')).reason, /主机端口有 LLDP/)
})

test('LLDP 可用同一台设备其他网口的 MAC 作为机箱 ID，仍须指明待核对的端口', async () => {
  const { read, check, lldp, host } = lab()
  const mgmt = '02:00:00:00:00:07'
  host.ports.push({ id: 'mgmt', hostObserved: { name: 'eth7', permanentMac: mgmt, currentMac: mgmt } })
  const before = await read('before')
  lldp('25GE1/0/1 has 1 neighbor(s):\nChassis ID : 0200-0000-0007\nPort ID : eth7')
  assert.deepEqual(check(before, await read('after')), { clear: true })
  lldp('25GE1/0/1 has 1 neighbor(s):\nChassis ID : 0200-0000-0007\nPort ID : eth0')
  assert.match(check(before, await read('after')).reason, /主机端口有 LLDP/)
})

test('主机必须具有唯一的当前源 MAC，永久地址只用来排除冲突', async () => {
  const { read, preflight, host, fdb } = lab()
  const nic = host.ports[0].hostObserved
  nic.permanentMac = other
  fdb(table(row(other)))
  assert.match(preflight(await read('before')).reason, /不能确定唯一/)
  fdb(table())
  for (const currentMac of ['', '00:00:00:00:00:00', '01:00:00:00:00:01']) {
    nic.currentMac = currentMac
    assert.match(preflight(await read('before')).reason, /无法唯一确认/)
  }
  nic.currentMac = source
  host.ports.push({ id: 'p2', peerMac: source })
  assert.match(preflight(await read('before')).reason, /无法唯一确认/)
})

test('失效采集、非物理口、Bond 成员或采集状态不一致时不确认直连', async () => {
  const { read, check, host, array } = lab()
  const before = await read('before')
  const after = await read('after')
  for (const [object, name, value] of [
    [host.hostDiscovery, 'failedAt', collectedAt], [host.ports[0].hostObserved, 'kind', 'virtual'],
    [host.ports[0].hostObserved, 'bond', 'bond0'], [array.ports[0].observed, 'bond', 'bond1'],
    [array.discovery, 'failedAt', collectedAt], [array.ports[0].observed, 'collectedAt', 'old'],
    [array.ports[0].observed, 'linkStatus', 'LINK_DOWN'], [array.ports[0].observed, 'nic', ''],
  ]) {
    const saved = object[name]
    object[name] = value
    assert.ok(check(before, after).reason)
    object[name] = saved
  }
})

test('两控的网卡名可能相同，共用阵列 MAC 时不能据此定位物理成员口', async () => {
  const { read, check, array } = lab()
  const second = structuredClone(array.ports[0])
  second.id = 'second'
  second.name = 'B.IOM0.P0'
  second.observed.slotPort = 'B0-0'
  array.ports.push(second)
  const result = check(await read('before'), await read('after'))
  assert.match(result.reason, /阵列 MAC 不唯一/)
  assert.equal(result.conflict, true)
})

test('连接缺失、失效、复用、采集不全或机箱与物理口身份改变时拒绝本轮', async () => {
  for (const change of [
    lab => { lab.switches[0].switchDiscovery.failedAt = collectedAt },
    lab => { delete lab.switches[0].switchDiscovery.profile },
    lab => { lab.records.get('sw0').switch.ip = '192.0.2.99' },
    lab => {
      lab.switches[1].address = lab.switches[0].address
      lab.switches[1].switchDiscovery.profile = lab.switches[0].switchDiscovery.profile
    },
    lab => lab.reply('display lldp local', 'System name : another-switch'),
    lab => lab.reply('display interface brief', '25GE1/0/1 up up'),
    lab => { lab.switches[0].ports[0].switchObserved.localPortId = 'old' },
  ]) {
    const fixture = lab(2)
    change(fixture)
    await assert.rejects(fixture.read('before'), { statusCode: 409 })
  }
  const { reply, read, check } = lab()
  const before = await read('before')
  reply('display interface brief', '25GE1/0/1 up up\n25GE1/0/2 down down')
  assert.match(check(before, await read('after')).reason, /发生变化/)
})

test('明确零条才可视为空表，分页、计数冲突、残缺行、截断和缺少 LLDP 一律中止', async () => {
  const { read, fdb, lldp, history } = lab()
  const crowded = Array.from({ length: 65 }, (_, i) => row('0200-0000-' + String(i).padStart(4, '0')))
  for (const bad of [null, header, header + '\n---- More ----', table(row(other)) + '\n' + row(source),
    header + '\n' + row(other), header + '\n' + row(other) + '\n0200-0000-00',
    table(row(other)) + '\n0200-0000-00', table(row(other), '0200-0000-00'),
    table('0200-0000-0003 300/- 25GE1/0/1'), table('0200-0000-0003 300/- dynamic'),
    table('unparseable 300/- 25GE1/0/1 dynamic'), table(...crowded), 'Error: no permission\n' + table()]) {
    fdb(bad)
    await assert.rejects(read('before'), { statusCode: 502 })
    assert.equal(history.at(-1), 'close')
  }
  fdb(table())
  lldp('25GE1/0/1 has 1 neighbor(s):\nChassis ID : missing-port')
  await assert.rejects(read('after'), { statusCode: 502 })
})

test('连接异常脱敏，取消采集时关闭会话并停止后续设备', async () => {
  const { read, ctx, controller, history } = lab(2)
  ctx.ssh.createSession = () => ({ getClient: async () => { throw new Error('ssh-secret') }, close: () => history.push('closed') })
  await assert.rejects(read('before'), err => err.statusCode === 502 && !err.message.includes('ssh-secret'))
  assert.deepEqual(history, ['closed'])
  ctx.ssh.createSession = () => ({ getClient: async () => { controller.abort() }, close: () => history.push('closed') })
  await assert.rejects(read('before'), { name: 'AbortError' })
  assert.deepEqual(history, ['closed', 'closed'])
})

test('只有两端 MAC 唯一、双标记完整、监听完整、清理成功且前后交换机无冲突才推定直连', async () => {
  const { ctx, read, fdb } = lab(2)
  const before = await read('before')
  const hit = { a: { deviceId: 'h', portId: 'p' }, b: { deviceId: 'a', portId: 'b' },
    method: 'tcpdump', hits: 3, nearHits: 3 }
  const receipt = { cleanup: 'verified', coverage: { complete: true, listening: 1, expected: 1 } }
  const result = async (sample = hit, status = receipt) => reconcileMixed(ctx.devices, before, await read('after'),
    [sample], undefined, undefined, status)[0]
  const candidate = { ...hit, switchChecked: true, directCandidate: true }
  assert.deepEqual(await result(), { ...candidate, directInferred: true })
  for (const status of [{}, { cleanup: 'verified' }, { ...receipt, cleanup: 'unconfirmed' },
    { ...receipt, coverage: { ...receipt.coverage, complete: false } },
    { ...receipt, coverage: { ...receipt.coverage, expected: 2 } }]) {
    assert.deepEqual(await result(hit, status), candidate)
  }
  assert.equal((await result({ ...hit, incomplete: true })).directInferred, undefined)
  for (const partial of [{ hits: 2 }, { nearHits: 0 }, { method: 'counter' }, { reason: '接收冲突' }]) {
    const row = await result({ ...hit, ...partial })
    assert.ok(row.reason)
    assert.equal(row.b, undefined)
    assert.equal(row.directCandidate, undefined)
  }
  fdb(table(row(source)), 1)
  const relay = await result()
  assert.equal(relay.b, undefined)
  assert.equal(relay.directCandidate, undefined)
  assert.deepEqual(relay.observedSwitch, { deviceId: 'sw1', portId: 's0' })
  fdb(table(row(target)), 1)
  const arraySeen = await result()
  assert.equal(arraySeen.b, undefined)
  assert.equal(arraySeen.observedSwitch, undefined)
  assert.match(arraySeen.reason, /阵列 MAC/)
})

test('混合组网没有实测阵列 MAC 时，手填 MAC 也不能把唯一命中提升为推定直连', async () => {
  const { ctx, read, array } = lab()
  delete array.ports[0].observed.mac
  const sample = { a: { deviceId: 'h', portId: 'p' }, b: { deviceId: 'a', portId: 'b' },
    method: 'tcpdump', hits: 3, nearHits: 3 }
  for (const mac of [undefined, target]) {
    array.ports[0].peerMac = mac
    const [result] = reconcileMixed(ctx.devices, await read('before'), await read('after'), [sample],
      undefined, undefined, { cleanup: 'verified', coverage: { complete: true, expected: 1, listening: 1 } })
    assert.equal(result.directCandidate, true)
    assert.equal(result.directInferred, undefined)
  }
})
