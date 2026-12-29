import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import test from 'node:test'
import { environmentRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { endpointAlias } from '../src/execution/environment.js'
import { WireHistory } from '../src/execution/wire-history.js'
import { wireHistoryKey } from '../src/manual-wiring.js'
import { arrayNicsCommand } from '../src/execution/array-nics.js'
import { counterCommand } from '../src/execution/port-counters.js'
import { sendCommand } from '../src/execution/direct-probe.js'
import { managementCommand, probePolicy } from '../src/execution/direct-probe-policy.js'

const collectedAt = '2026-12-26T06:00:00.000Z'
const input = { action: 'probe_direct', revision: 8, deviceIds: ['h', 'd'], hostId: 'h', portIds: ['p0', 'p1'] }
const profiles = ['H', 'A', 'B'].map((id, i) => ({ id, ip: '192.0.2.' + (i + 1) }))
const nics = [0, 1].map(i => ({
  name: 'ens2f' + i, bdf: '0000:03:00.' + i, kind: 'physical', link: 'up', collectedAt,
}))
const host = {
  id: 'h', name: 'Linux', kind: 'host', hostDiscovery: { collectedAt, profile: profiles[0] },
  ports: nics.map((hostObserved, i) => ({ id: 'p' + i, name: hostObserved.name, hostObserved, link: 'up' })),
}
// Identical PortIds and NIC names on two controllers cannot be merged.
const array = {
  id: 'd', name: 'Dorado', kind: 'array',
  discovery: { collectedAt, profiles: profiles.slice(1).map(p => ({ ...p, controller: p.id })) },
  ports: ['A', 'B'].map(ctrl => ({ id: 'port' + ctrl, name: ctrl + '.IOM0.P1', link: 'up',
    observed: { slotPort: ctrl + '0-1', portId: '0x88', nic: 'eth5', linkStatus: 'LINK_UP', collectedAt } })),
}
const snapshot = { revision: 8, devices: [host, array, { id: 's', kind: 'switch' }], networks: [] }
const reply = stdout => ({ success: true, stdout })
const stats = (nic, dir, n) => reply('PORT_COUNTERS\t' + nic + '\n' + dir + '_broadcast_phy: ' + n + '\nPORT_COUNTERS_END\n')

async function lab(t, configure, receiverNic = 'eth5') {
  const endpoints = profiles.map(({ id, ip }) => ({ id, name: id,
    [id === 'H' ? 'host' : 'array']: { ip, port: 22, username: 'lab' } }))
  const environments = { list: async () => endpoints }
  const topology = { read: async () => structuredClone(snapshot) }
  const state = { channels: new Map(), uploaded: [], cleaned: [], fault: '', opened: [], closed: [], sends: [], checks: [] }
  const count = { A: 89, B: 7, ens2f0: 5, ens2f1: 41 }
  const alias = id => endpointAlias(id, id === 'H' ? 'host' : 'array')
  const ssh = {
    async resolve(name) {
      const { id, ip } = profiles.find(p => alias(p.id) === name)
      return { id, host: ip, port: 22, user: 'lab' }
    },
    createSession({ id, host }) {
      assert.ok(live.getLocks()[host])
      state.opened.push(id)
      const client = Object.assign(new EventEmitter(), { id })
      client.exec = (command, open) => {
        assert.ok(command.endsWith("'" + receiverNic + "'"))
        const channel = new EventEmitter()
        state.channels.set(id, channel)
        channel.write = bytes => {
          state.uploaded.push([id, bytes.readUInt16LE(18)])
          if (state.fault === 'disconnect' && id === 'B') return client.emit('close')
          channel.emit('data', 'UPLOADED\n')
          if (state.fault === 'denied' && id === 'B') return channel.emit('data', 'ERROR ' + receiverNic + '\n')
          channel.emit('data', 'READY ' + receiverNic.slice(0, -1))
          channel.emit('data', receiverNic.slice(-1) + '\n')
        }
        channel.end = input => {
          const clean = !(id === 'A' && state.fault === 'residue')
          if (clean) state.cleaned.push(id)
          channel.emit('data', 'END ' + receiverNic + '\n' + (clean ? 'CLEAN\n' : ''))
          channel.emit('close', clean && input === 'FINISH\n' ? 0 : 54)
        }
        open(null, channel)
        channel.emit('data', 'UPLOAD\n')
      }
      return { getClient: async () => client, close: () => state.closed.push(id) }
    },
    // Interpret only fixture commands. Never execute shell or Python.
    async exec(name, command, timeout, opts) {
      const client = await opts.session.getClient()
      const id = client.id
      assert.equal(await opts.session.getClient(), client)
      assert.equal(name, alias(id))
      assert.equal(opts.guard, true)
      if (command === managementCommand) {
        const route = state.management?.[id] || 'mgmt0'
        const ports = id === 'H' ? ['ens2f0', 'ens2f1', 'ens2f2'] : [receiverNic]
        return reply(['PROBE_ROUTE 192.0.2.200 dev ' + route, 'PROBE_SSH ' + profiles.find(p => p.id === id).ip,
          ...ports.map((name, i) => 'PROBE_PHY ' + name + ' 02:00:00:00:00:0' + i), 'PROBE_END'].join('\n'))
      }
      if (id === 'H') {
        for (const [i, nic] of nics.entries()) {
          const tag = /bytes[.]fromhex\('([0-9a-f]{32})'\)/.exec(command)?.[1]
          if (tag && command === sendCommand(nic, 3, tag)) {
            assert.equal(state.channels.size, state.receivers || 2)
            assert.equal(tag.slice(-8), i === 0 ? '00000001' : '00000002')
            state.sends.push([nic.name, tag])
            await state.onSend?.(opts.signal)
            if (state.fault === 'send') return { success: false, exit_code: 46 }
            if (state.fault === 'timeout') return { timed_out: true }
            const payload = ('HIT ' + receiverNic + ' ' + tag + '\n').repeat(3)
            if (state.fault !== 'nohit') state.channels.get(state.hit || (i ? 'A' : 'B'))?.emit('data', payload)
            if (state.fault === 'ambiguous') state.channels.get(i ? 'B' : 'A').emit('data', payload)
            return reply('PANGEA_SENT 3')
          }
          if (command === counterCommand([nic.name])) return stats(nic.name, 'tx', count[nic.name])
          for (const n of [7, 13]) if (command === sendCommand(nic, n)) {
            assert.equal(Object.keys(live.getLocks()).length, 3)
            assert.match(command, new RegExp("python3 - '" + nic.name + "' '' '" + nic.bdf + "' " + n + " <<"))
            if (state.fault === 'management' && i === 0) return { success: false, exit_code: 44 }
            state.sends.push([nic.name, n])
            if (state.fault === 'send') return { success: false, exit_code: 46 }
            count[nic.name] += n
            count[i ? 'A' : 'B'] += n
            return reply('PANGEA_SENT ' + n)
          }
        }
      } else {
        if (command === 'uname -sm') {
          return reply(id === 'A' ? 'Linux x86_64' : state.fault === 'arch' ? 'Linux i686' : 'Linux aarch64')
        }
        if (command === 'head -n 16 /proc/osp/bsp') {
          state.checks.push(id + '-controller')
          return reply('Slot ID is ' + (id === 'A' || state.fault === 'owner' ? 0 : 1))
        }
        if (command === 'anytest sysshowport') {
          state.checks.push(id + '-port')
          return reply('PortId    Slot-Port    link_status\n0x88    ' + id + '0-1    LINK_UP')
        }
        if (command === arrayNicsCommand) {
          state.checks.push(id + '-nic')
          const nic = id === 'B' && state.fault === 'mapping' ? 'eth6' : receiverNic
          return reply(id + '.IOM0.P1 nic=' + nic + '\nARRAY_NETDEV_LIST\nARRAY_NETDEV\t' + nic + '\t-\t-')
        }
        if (command === counterCommand([receiverNic])) {
          if (state.fault === 'timeout' && id === 'B') return { timed_out: true, success: false }
          return stats(receiverNic, 'rx', count[id])
        }
      }
      assert.fail('Unexpected fixture request ' + name + ' ' + command.slice(0, 64))
    },
  }
  const switchProfiles = configure?.({ topology, ssh, state, endpoints })
  const live = new LiveVerificationService({ environments, topology, ssh })
  const api = createServer((req, res) => environmentRouteHandler(req, res, environments, ssh, live, switchProfiles))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => new Promise(resolve => { api.close(resolve); api.closeAllConnections() }))
  const origin = 'http://127.0.0.1:' + api.address().port
  async function post(extra = {}, status = 200) {
    const response = await fetch(origin + '/api/pangea-companion/environments', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ ...input, ...extra }),
    })
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    assert.deepEqual(live.getLocks(), {})
    assert.deepEqual([...state.opened].sort(), [...state.closed].sort())
    return data
  }
  return { state, post, origin, live, endpoints }
}

test('直连路由按控制器复核网卡，以两轮计数核对跨控制器交叉接线，释放三个会话及锁', async t => {
  const { state, post } = await lab(t)
  const { measurements } = await post()
  assert.deepEqual(state.checks, ['A-controller', 'A-port', 'A-nic', 'B-controller', 'B-port', 'B-nic'])
  assert.deepEqual(state.opened.sort(), ['A', 'B', 'H'])
  assert.deepEqual(state.sends, [['ens2f0', 7], ['ens2f0', 13], ['ens2f1', 7], ['ens2f1', 13]])
  assert.deepEqual(measurements, ['B', 'A'].map((ctrl, i) => ({
    a: { deviceId: 'h', portId: 'p' + i }, b: { deviceId: 'd', portId: 'port' + ctrl }, rounds: [7, 13],
  })))
})

// Both controllers use the same kernel name. Only sysshowport identifies its
// slot, and only the controller-local sysfs inventory supplies the MAC.
function nameOnlyLab(t, duplicateHint = false) {
  const nic = 'eth-s4'
  const mac = { A: '02:00:00:00:0a:04', B: '02:00:00:00:0b:04' }
  return lab(t, ({ topology, ssh, state }) => {
    const data = structuredClone(snapshot)
    for (const port of data.devices[1].ports) {
      const id = port.observed.slotPort[0]
      port.name = id + '.IOM1.P0'
      Object.assign(port.observed, { slotPort: id + '1-0', nic, mac: mac[id], nicMapping: 'sysshowport' })
    }
    data.devices[0].ports[0].hostObserved.neighborMac = mac.B
    data.devices[0].ports[1].hostObserved.neighborMac = duplicateHint ? mac.B : mac.A
    topology.read = async () => structuredClone(data)
    const { exec } = ssh
    ssh.exec = async (name, command, timeout, opts) => {
      const { id } = await opts.session.getClient()
      if (id !== 'H') {
        const live = id === 'A' ? state.liveA || {} : {}
        const address = live.mac || mac[id]
        if (command === 'anytest sysshowport') {
          return reply('PortId CARD Slot-Port Name link_status\n0x88 NIC ' + id + '1-0 ' + (live.name || nic) + ' LINK_UP')
        }
        if (command === arrayNicsCommand) {
          return reply([live.show || 'ARRAY_PORT_ERROR\t127', 'ARRAY_NETDEV_LIST', 'ARRAY_NETDEV\t' + nic + '\t' + address + '\t-',
            'ARRAY_NETDEV\teth6\t02:00:00:00:00:06\t-'].join('\n'))
        }
        if (command === managementCommand) {
          return reply(['PROBE_ROUTE 192.0.2.200 dev mgmt0', 'PROBE_SSH ' + profiles.find(p => p.id === id).ip,
            'PROBE_PHY ' + nic + ' ' + address, 'PROBE_END'].join('\n'))
        }
      }
      return exec(name, command, timeout, opts)
    }
  }, nic)
}

test('两口 ARP 指向同一阵列口仍可独立复测，在线管理口照常跳过', async t => {
  const { state, post } = await nameOnlyLab(t, true)
  state.management = { H: 'ens2f1' }
  const { measurements } = await post({ method: 'tcpdump' })
  assert.match(measurements[1].reason, /管理/)
  assert.equal(measurements[0].b.portId, 'portB')
  assert.deepEqual(state.sends.map(([nic]) => nic), ['ens2f0'])
})

test('多邻居和残缺邻居不会被当作无 LLDP，服务端拒绝发包', async t => {
  const data = structuredClone(snapshot)
  const { state, post } = await lab(t, ({ topology }) => {
    topology.read = async () => structuredClone(data)
  })
  for (const issue of ['multiple', 'incomplete']) {
    data.devices[0].ports[0].hostObserved.lldpIssue = issue
    const result = await post({ method: 'tcpdump', portIds: ['p0'] }, 409)
    assert.match(result.error, /LLDP/)
  }
  assert.deepEqual(state.opened, [])
})

test('show port 不支持时按本控 sysshowport Name 复核，逐口探测唯一命中双控同名网卡', async t => {
  const { state, post } = await nameOnlyLab(t)
  for (const method of ['tcpdump', 'counter']) {
    const { measurements, coverage, cleanup } = await post({ method })
    assert.deepEqual(coverage, { expected: 2, listening: 2, complete: true })
    assert.deepEqual(measurements, ['B', 'A'].map((ctrl, i) => ({
      a: { deviceId: 'h', portId: 'p' + i }, b: { deviceId: 'd', portId: 'port' + ctrl },
      ...(method === 'tcpdump' ? { method, hits: 3 } : { rounds: [7, 13] }),
    })))
    if (method === 'tcpdump') assert.equal(cleanup, 'verified')
  }
  assert.deepEqual(state.sends.slice(2), [['ens2f0', 7], ['ens2f0', 13], ['ens2f1', 7], ['ens2f1', 13]])
  assert.deepEqual(state.cleaned, ['A', 'B'])
})

test('探测复核时 Name 变化、缺失、与 show port 冲突或 MAC 变化均不上传、不发包', async t => {
  const { state, post } = await nameOnlyLab(t)
  for (const live of [
    { name: 'eth6' }, { name: '-' }, { name: 'eth6', show: 'A1-0 nic=eth-s4' }, { mac: '02:00:00:00:0a:05' },
  ]) {
    state.liveA = live
    const { error } = await post({ method: 'tcpdump', portIds: ['p1'] }, 409)
    assert.match(error, /A 控.*端口映射已变化/)
  }
  assert.deepEqual(state.uploaded, [])
  assert.deepEqual(state.sends, [])
})

test('拒绝透传命令、自选网卡和发包数、旧版本、含交换机或未采集的口，拒绝前不连接设备', async t => {
  const { state, post } = await lab(t)
  for (const extra of [{ method: 'shell' }, { path: '/tmp/tool' }, { filter: 'other' }, { command: 'other' }, { nic: 'eth99' }, { count: 8 }, { portIds: ['p0', 'p0'] },
    { deviceIds: ['h', 's', 'd'] }, { method: 'tcpdump', deviceIds: ['h', 's', 'd'] },
    { mixed: true, method: 'counter', deviceIds: ['h', 's', 'd'] },
    { mixed: 'true', method: 'tcpdump', deviceIds: ['h', 's', 'd'] },
    { mixed: true, method: 'tcpdump' }]) await post(extra, 400)
  await post({ revision: 7 }, 409)
  await post({ portIds: ['p9'] }, 409)
  assert.deepEqual(state.opened, [])
})

test('管理口不发包，继续核对同批中的独立测试网口', async t => {
  const { state, post } = await lab(t)
  state.fault = 'management'
  const { measurements } = await post()
  assert.match(measurements[0].reason, /SSH/)
  assert.deepEqual(measurements[1].rounds, [7, 13])
  assert.deepEqual(state.sends, [['ens2f1', 7], ['ens2f1', 13]])
})

test('控制器归属、网卡映射变化或统计读取超时，发包前停止。权限失败不重发', async t => {
  const { state, post } = await lab(t)
  for (const fault of ['owner', 'mapping', 'timeout']) {
    state.fault = fault
    await post({}, fault === 'timeout' ? 504 : 409)
    assert.deepEqual(state.sends, [])
  }
  state.fault = 'send'
  assert.match((await post({}, 502)).error, /CAP_NET_RAW/)
  assert.deepEqual(state.sends, [['ens2f0', 7]])
})

const capture = { method: 'tcpdump' }

test('混合探测保留原始请求序号，预检跳过、收到双标记、管理路径跳过及复核均不暴露网卡名', async t => {
  const { post, state } = await lab(t, ({ topology, ssh, state }) => {
    const data = structuredClone(snapshot)
    const [server, , sw] = data.devices
    server.ports = [0, 1, 2].map(i => ({ id: 'p' + i, name: 'source-' + i, link: 'up',
      hostObserved: { name: 'ens2f' + i, kind: 'physical', currentMac: '02:00:00:00:00:0' + i, link: 'up', collectedAt } }))
    const profile = { id: 'S', ip: '192.0.2.4' }
    sw.address = profile.ip
    sw.switchDiscovery = { collectedAt, profile, local: { systemName: 'switch-lab' } }
    sw.ports = [{ id: 'j', name: '25GE1/0/1', link: 'up',
      switchObserved: { name: '25GE1/0/1', link: 'up', collectedAt, macs: [], neighbors: [] } }]
    topology.read = async () => structuredClone(data)
    const { createSession, exec } = ssh
    ssh.createSession = (host, signal) => host.host !== profile.ip ? createSession(host, signal)
      : { getClient: async () => ({ id: 'S' }), close() {} }
    ssh.exec = async (name, command, timeout, opts) => {
      const { id } = await opts.session.getClient()
      if (id === 'S') return reply({
        'display interface brief': '25GE1/0/1 up up',
        'display lldp local': 'System name : switch-lab',
        'display lldp neighbor': 'No LLDP neighbor',
        'display mac-address dynamic': '0200-0000-0002 100/- 25GE1/0/1 dynamic\nTotal items displayed = 1',
      }[command])
      if (id !== 'H' && state.withMac) {
        const mac = id === 'A' ? '02:00:00:00:0a:04' : '02:00:00:00:0b:04'
        if (command === arrayNicsCommand) return reply(id + '.IOM0.P1 nic=eth5\nARRAY_NETDEV_LIST\nARRAY_NETDEV\teth5\t' + mac + '\t-')
        if (command === managementCommand) return reply(['PROBE_ROUTE 192.0.2.200 dev mgmt0',
          'PROBE_SSH ' + profiles.find(p => p.id === id).ip, 'PROBE_PHY eth5 ' + mac, 'PROBE_END'].join('\n'))
      }
      if (id !== 'H' || command === managementCommand) return exec(name, command, timeout, opts)
      const tags = [...command.matchAll(/bytes[.]fromhex\('([0-9a-f]{32})'\)/g)].map(match => match[1])
      assert.equal(tags.length, 2)
      if (command === sendCommand(server.ports[0].hostObserved, 3, ...tags)) return { success: false, exit_code: 44 }
      assert.equal(command, sendCommand(server.ports[1].hostObserved, 3, ...tags))
      for (const tag of tags) for (const seq of [0, 1, 2]) {
        state.channels.get('A').emit('data', 'HIT eth5 ' + tag.slice(0, 24) + '0' + seq + tag.slice(26) + '\n')
      }
      return reply('PANGEA_SENT 3')
    }
    return { get: async () => ({ id: profile.id, switch: { ip: profile.ip, username: 'tester' } }) }
  })
  // The requested order differs from the persisted host port order.
  const { progress, measurements } = await post({ ...capture, mixed: true, deviceIds: ['h', 's', 'd'],
    portIds: ['p2', 'p1', 'p0'], progressId: randomUUID() })
  assert.equal(measurements[0].observedSwitch.portId, 'j')
  assert.equal(measurements[1].directCandidate, true)
  assert.equal(measurements[1].directInferred, undefined)
  assert.match(measurements[2].reason, /管理/)
  const indexed = progress.events.filter(e => e.sourceIndex !== undefined)
  assert.deepEqual(indexed.map(e => [e.stage, e.sourceIndex]), [
    ['prepare', 1], ['match', 2], ['match', 2], ['match', 2], ['match', 2],
    ['match', 3], ['match', 3], ['match', 2], ['verify', 2], ['verify', 3],
  ])
  for (const event of indexed) assert.ok(event.message.includes('主机口 ' + event.sourceIndex))
  assert.equal(indexed.at(-1).total, 2)
  assert.doesNotMatch(JSON.stringify(progress), /ens2f|eth5|source-|192\.0\.2|02:00:|switch-lab|25GE1|[a-f0-9]{24}/i)
  // The live receiver check can establish a MAC missing in the saved inventory.
  state.withMac = true
  const verified = await post({ ...capture, mixed: true, deviceIds: ['h', 's', 'd'], portIds: ['p1'], progressId: randomUUID() })
  assert.deepEqual(verified.coverage, { expected: 2, listening: 2, complete: true })
  assert.equal(verified.cleanup, 'verified')
  assert.equal(verified.measurements[0].directInferred, true)
  assert.match(JSON.stringify(verified.progress), /已识别（推定直连）/)
  assert.doesNotMatch(JSON.stringify(verified), /02:00:|ens2f|eth5/)
})

test('浏览器能在发包期间读取真实的上传和就绪状态，取消后继续查询清理结果', { timeout: 6000 }, async t => {
  const observations = []
  const { state, origin, live } = await lab(t, ({ topology }) => {
    topology.recordObservation = (_, result) => observations.push(result)
  })
  const progressId = randomUUID()
  async function request(body, signal) {
    const res = await fetch(origin + '/api/pangea-companion/environments', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const ready = Promise.withResolvers()
  state.onSend = async signal => {
    ready.resolve()
    await once(signal, 'abort')
    signal.throwIfAborted()
  }
  const stop = new AbortController()
  t.after(() => stop.abort())
  const flight = assert.rejects(request({ ...input, ...capture, progressId }, stop.signal), { name: 'AbortError' })
  const poll = () => request({ action: 'progress', progressId })
  await ready.promise
  const liveRead = await poll()
  assert.equal(liveRead.state, 'running')
  assert.equal(liveRead.cleanup, undefined)
  assert.ok(liveRead.events.some(e => e.stage === 'upload' && e.message.includes('A 控')))
  assert.deepEqual(liveRead.events.filter(e => e.stage === 'upload').map(e => e.done), [0, 1, 1, 2])
  assert.ok(liveRead.events.some(e => e.stage === 'listen' && e.done === 2 && e.total === 2))
  assert.equal(liveRead.events.at(-1).stage, 'match')
  assert.equal(liveRead.events.at(-1).sourceIndex, 1)
  assert.equal(state.cleaned.length, 0)
  stop.abort()
  await flight
  let receipt = await poll()
  for (let i = 0; i < 40 && receipt.state === 'running'; i++) {
    await wait(10)
    receipt = await poll()
  }
  assert.equal(receipt.state, 'cancelled')
  assert.deepEqual(observations, [{ pending: true }])
  assert.equal(receipt.cleanup, 'verified')
  assert.equal(receipt.events.at(-1).stage, 'cancelled')
  assert.equal(receipt.events.at(-2).done, 2)
  assert.equal(receipt.events.at(-2).cleanup, 'verified')
  assert.deepEqual(state.cleaned, ['A', 'B'])
  assert.deepEqual(live.getLocks(), {})
  assert.equal(state.sends.length, 1)
  assert.ok(!JSON.stringify(receipt).includes(state.sends[0][1]))
})

test('计数复核只记录实际发送的轮次，不产生工具上传或清理步骤', async t => {
  const { post } = await lab(t)
  const { progress } = await post({ progressId: randomUUID() })
  assert.equal(progress.state, 'done')
  assert.deepEqual(progress.events.filter(e => e.message.includes('已发送')).map(e => e.message.match(/发送 (\d+)/)[1]), ['7', '13', '7', '13'])
  assert.deepEqual(progress.events.filter(e => e.message.includes('已发送')).map(e => e.sourceIndex), [1, 1, 2, 2])
  assert.ok(!progress.events.some(e => ['upload', 'listen', 'cleanup'].includes(e.stage)))
  assert.equal(progress.cleanup, undefined)
})

test('标记帧探测给两控各上传对应架构一次，按物理口匹配，清理后才响应，重试换标记', async t => {
  const { state, post } = await lab(t)
  for (let i = 0; i < 2; i++) {
    const { measurements, cleanup, progress } = await post(i ? { ...capture, progressId: randomUUID() } : capture)
    if (i) {
      assert.equal(progress.state, 'done')
      assert.equal(progress.cleanup, 'verified')
      assert.equal(progress.events.at(-2).stage, 'cleanup')
      assert.equal(progress.events.at(-1).stage, 'done')
      assert.deepEqual(progress.events.filter(e => e.message.includes('待核对')).map(e => e.done), [1, 2])
    } else assert.equal(progress, undefined)
    assert.equal(cleanup, 'verified')
    assert.deepEqual(state.uploaded.slice(i * 2), [['A', 62], ['B', 183]])
    assert.deepEqual(state.cleaned.slice(i * 2), ['A', 'B'])
    assert.deepEqual(measurements, ['B', 'A'].map((ctrl, j) => ({
      a: { deviceId: 'h', portId: 'p' + j }, b: { deviceId: 'd', portId: 'port' + ctrl }, method: 'tcpdump', hits: 3,
    })))
  }
  const keys = state.sends.map(([, tag]) => tag.slice(0, 24))
  assert.equal(keys[0], keys[1])
  assert.notEqual(keys[0], keys[2])
})

test('架构和映射预检失败时所有控制器都不上传，任何监听启动失败都不发送', async t => {
  const { state, post } = await lab(t)
  for (const fault of ['mapping', 'arch']) {
    state.fault = fault
    const { error, progress } = await post({ ...capture, progressId: randomUUID() }, fault === 'mapping' ? 409 : 502)
    assert.match(error, /未上传工具/)
    assert.equal(progress.cleanup, 'not-started')
    assert.equal(progress.state, 'error')
    assert.ok(!progress.events.some(e => e.stage === 'upload'))
    assert.deepEqual(state.uploaded, [])
  }
  state.fault = 'denied'
  const denied = await post({ ...capture, progressId: randomUUID() }, 502)
  assert.match(denied.error, /监听失败.*已清理/)
  assert.equal(denied.progress.events.filter(e => e.stage === 'listen').at(-1).done, 1)
  assert.ok(!denied.progress.events.some(e => e.stage === 'match'))
  assert.deepEqual(state.sends, [])
  assert.deepEqual(state.cleaned, ['A', 'B'])
})

test('发包失败后只有本次复测口失效，预检拒绝不能影响历史', async t => {
  const history = new WireHistory()
  const links = ['B', 'A'].map((ctl, i) => ({ a: { deviceId: 'h', portId: 'p' + i }, b: { deviceId: 'd', portId: 'port' + ctl } }))
  const data = { ...snapshot, networks: [{ id: 'n', deviceIds: input.deviceIds, links }] }
  history.record(input, { cleanup: 'verified', coverage: { expected: 2, listening: 2, complete: true },
    measurements: links.map(w => ({ ...w, method: 'tcpdump', hits: 3 })) })
  const read = () => history.project(structuredClone(data), data)
  const { state, post } = await lab(t, ({ topology }) => {
    topology.read = async () => read()
    topology.recordObservation = (request, result) => history.record(request, result)
  })
  const strengths = () => links.map(w => read().wire_history?.[wireHistoryKey('n', w)]?.strength)
  await post({ ...capture, policyRevisions: { 'h/p0': 'old', 'h/p1': 'old' } }, 409)
  assert.deepEqual(strengths(), ['observed', 'observed'])
  state.fault = 'send'
  await post({ ...capture, portIds: ['p0'] }, 502)
  assert.deepEqual(strengths(), [undefined, 'observed'])
})

test('主机拒绝发包或超时仍清理两个控制器，断线或缺回执时不采纳任何接线', async t => {
  for (const fault of ['send', 'timeout', 'disconnect', 'residue']) {
    const { state, post } = await lab(t)
    state.fault = fault
    const response = await post({ ...capture, progressId: randomUUID() }, fault === 'timeout' ? 504 : 502)
    assert.equal(response.progress.state, 'error')
    assert.equal(response.measurements, undefined)
    if (fault === 'disconnect' || fault === 'residue') {
      assert.equal(response.progress.cleanup, 'unconfirmed')
      assert.equal(response.progress.events.at(-2).done, 1)
      assert.equal(response.progress.events.at(-2).total, 2)
      assert.match(response.error, fault === 'disconnect' ? /待确认.*B 控/ : /待确认.*A 控/)
      assert.deepEqual(state.cleaned, [fault === 'disconnect' ? 'A' : 'B'])
    } else {
      assert.match(response.error, fault === 'timeout' ? /超时.*已清理/ : /CAP_NET_RAW.*已清理/)
      assert.equal(response.progress.cleanup, 'verified')
      assert.deepEqual(state.cleaned, ['A', 'B'])
    }
  }
})

test('无标记、同一标记命中多控都不产生接线建议', async t => {
  const { state, post } = await lab(t)
  for (const fault of ['nohit', 'ambiguous']) {
    state.fault = fault
    const { measurements, cleanup } = await post(capture)
    assert.equal(cleanup, 'verified')
    assert.equal(measurements.length, 2)
    for (const m of measurements) {
      assert.equal(m.b, undefined)
      assert.match(m.reason, fault === 'nohit' ? /未收到/ : /多个阵列口/)
      assert.equal(!!m.conflict, fault === 'ambiguous')
    }
  }
})

function automatic(data, endpoints, portIds = ['p0']) {
  const policy = probePolicy(data, endpoints)
  return { method: 'tcpdump', automatic: true, portIds, progressId: randomUUID(),
    policyRevisions: Object.fromEntries(portIds.map(id => ['h/' + id, policy['h/' + id].revision])) }
}

test('自动模式仅按指定主机口和本轮许可发三帧，不需要业务 IP，回执独立确认每控和实际口', async t => {
  const { state, post, endpoints } = await lab(t)
  endpoints[0].host.test_resources = { data_nics: ['ens2f0'] }
  const selected = automatic(snapshot, endpoints)
  for (const override of [
    { automatic: 'true' }, { automatic: false }, { method: 'counter' },
    { policyRevisions: undefined }, { policyRevisions: { ...selected.policyRevisions, 'h/p1': 'extra' } },
    { portIds: [] }, { portIds: ['p0', 'p1'] },
  ]) await post({ ...selected, ...override, progressId: randomUUID() }, 400)
  await post({ ...selected, progressId: randomUUID(), policyRevisions: { 'h/p0': 'old' } }, 409)
  await post(automatic(snapshot, endpoints, ['p1']), 409)
  assert.equal(state.opened.length, 0)
  const { measurements, coverage, progress } = await post(selected)
  assert.deepEqual(coverage, { expected: 2, listening: 2, complete: true })
  assert.deepEqual(state.sends.map(([name]) => name), ['ens2f0'])
  assert.equal(measurements.length, 1)
  assert.equal(measurements[0].hits, 3)
  const receipts = code => progress.events.filter(e => e.code === code)
  for (const code of ['uploading', 'uploaded', 'listening', 'cleaned']) {
    assert.deepEqual(receipts(code).map(e => e.controller).sort(), ['A', 'B'])
  }
  assert.deepEqual(receipts('listening').map(e => e.portIndex), [1, 2])
  assert.deepEqual(receipts('sent').map(e => [e.sourceIndex, e.frames]), [[1, 3]])
  assert.deepEqual(receipts('hit').map(e => [e.arrayIndex, e.controller, e.portIndex, e.sourceIndex]), [[1, 'B', 2, 1]])
  assert.equal(receipts('unique')[0].hitPorts, 1)
  assert.ok(progress.events.every(e => Number.isInteger(e.elapsedMs) && e.elapsedMs >= 0))
  assert.doesNotMatch(JSON.stringify(progress), /ens2f|eth5|192\.0|02:00:|UPLOADED|[a-f0-9]{24}/)
})

test('缺少所属控制器网卡名按部分覆盖处理，唯一可见命中不能自动确认，计数模式同样保留覆盖信息', async t => {
  const data = structuredClone(snapshot)
  delete data.devices[1].ports[0].observed.nic
  const { state, post, endpoints } = await lab(t, ({ topology }) => {
    topology.read = async () => structuredClone(data)
  })
  state.receivers = 1
  const response = await post(automatic(data, endpoints))
  assert.deepEqual(state.uploaded, [['B', 183]])
  assert.deepEqual(response.coverage, { expected: 2, listening: 1, complete: false })
  assert.equal(response.measurements[0].b.portId, 'portB')
  assert.equal(response.measurements[0].incomplete, true)
  assert.deepEqual(state.cleaned, ['B'])
  data.devices[1].ports[0].observed.nic = 'eth5'
  data.devices[1].discovery.unplaced = [{ ports: [{ slotPort: 'B2-1', linkStatus: 'LINK_UP' }] }]
  const counters = await post({ method: 'counter', portIds: ['p0'] })
  assert.deepEqual(counters.coverage, { expected: 3, listening: 2, complete: false })
  assert.equal(counters.measurements[0].incomplete, true)
  assert.deepEqual(counters.measurements[0].rounds, [7, 13])
})

test('阵列无法监听、管理路径不可区分或设备绑定失效时不上传工具，不自动改用计数', async t => {
  const data = structuredClone(snapshot)
  const { state, post, endpoints } = await lab(t, ({ topology }) => {
    topology.read = async () => structuredClone(data)
  })
  for (const env of endpoints.slice(1)) env.array.protected = { mgmt_nics: ['eth5'] }
  const none = await post(automatic(data, endpoints), 409)
  assert.equal(none.progress.cleanup, 'not-started')
  assert.ok(none.progress.events.some(e => e.code === 'coverage' && e.listening === 0))
  assert.deepEqual(state.opened, [])
  for (const env of endpoints.slice(1)) delete env.array.protected
  data.devices[1].connectionIds = []
  await post(automatic(data, endpoints), 409)
  delete data.devices[1].connectionIds
  state.management = { A: 'eth5', B: 'eth5' }
  await post(automatic(data, endpoints), 409)
  state.management = { H: 'ens2f0' }
  const skipped = await post(automatic(data, endpoints))
  assert.equal(skipped.cleanup, 'not-started')
  assert.match(skipped.measurements[0].reason, /管理/)
  assert.ok(skipped.progress.events.some(e => e.sourceIndex === 1 && e.code === 'skipped'))
  assert.deepEqual(state.uploaded, [])
  assert.deepEqual(state.sends, [])
})

test('探测建立后若策略或设备版本变化，禁止继续发包，仍回收所有已启动的监听', async t => {
  for (const what of ['protected', 'revision']) {
    const data = structuredClone(snapshot)
    const { post, state, endpoints } = await lab(t, ({ topology, ssh, state, endpoints }) => {
      topology.read = async () => structuredClone(data)
      const exec = ssh.exec
      ssh.exec = async (...args) => {
        const result = await exec(...args)
        if (args[1] === 'uname -sm' && what === 'protected') endpoints[0].host.protected = { mgmt_nics: ['ens2f0'] }
        return result
      }
      state.onSend = () => data.revision++
    })
    const result = await post(automatic(data, endpoints, ['p0', 'p1']), 409)
    assert.equal(result.measurements, undefined)
    assert.equal(state.sends.length, what === 'protected' ? 0 : 1)
    assert.deepEqual(state.cleaned, what === 'protected' ? [] : ['A', 'B'])
    assert.equal(result.progress.cleanup, what === 'protected' ? 'not-started' : 'verified')
  }
})
