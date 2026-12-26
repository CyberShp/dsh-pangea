import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { environmentRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { endpointAlias } from '../src/execution/environment.js'
import { arrayNicsCommand } from '../src/execution/array-nics.js'
import { counterCommand } from '../src/execution/port-counters.js'
import { sendCommand } from '../src/execution/direct-probe.js'

const collectedAt = '2026-12-26T06:00:00.000Z'
const input = { action: 'probe_direct', revision: 8, deviceIds: ['h', 'd'], hostId: 'h', portIds: ['p0', 'p1'] }
const profiles = ['H', 'A', 'B'].map((id, i) => ({ id, ip: '192.0.2.' + (i + 1) }))
const nics = [0, 1].map(i => ({
  name: 'ens2f' + i, bdf: '0000:03:00.' + i, kind: 'physical', link: 'up', collectedAt, bond: 'bond4',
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

async function lab(t) {
  const endpoints = profiles.map(({ id, ip }) => ({ id, name: id,
    [id === 'H' ? 'host' : 'array']: { ip, port: 22, username: 'lab' } }))
  const environments = { list: async () => endpoints }
  const topology = { read: async () => structuredClone(snapshot) }
  const state = { fault: '', opened: [], closed: [], sends: [], checks: [] }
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
      return { getClient: async () => ({ id }), close: () => state.closed.push(id) }
    },
    // Interpret only fixture commands. Never execute shell or Python.
    async exec(name, command, timeout, opts) {
      const client = await opts.session.getClient()
      const id = client.id
      assert.equal(await opts.session.getClient(), client)
      assert.equal(name, alias(id))
      assert.equal(opts.guard, true)
      if (id === 'H') {
        for (const [i, nic] of nics.entries()) {
          if (command === counterCommand([nic.name])) return stats(nic.name, 'tx', count[nic.name])
          for (const n of [7, 13]) if (command === sendCommand(nic, n)) {
            assert.equal(Object.keys(live.getLocks()).length, 3)
            assert.match(command, new RegExp("python3 - '" + nic.name + "' 'bond4' '" + nic.bdf + "' " + n + " <<"))
            if (state.fault === 'management' && i === 0) return { success: false, exit_code: 44 }
            state.sends.push([nic.name, n])
            if (state.fault === 'send') return { success: false, exit_code: 46 }
            count[nic.name] += n
            count[i ? 'A' : 'B'] += n
            return reply('PANGEA_SENT ' + n)
          }
        }
      } else {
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
          const nic = id === 'B' && state.fault === 'mapping' ? 'eth6' : 'eth5'
          return reply(id + '.IOM0.P1 nic=' + nic + '\nARRAY_NETDEV_LIST\nARRAY_NETDEV\t' + nic + '\t-\t-')
        }
        if (command === counterCommand(['eth5'])) {
          if (state.fault === 'timeout' && id === 'B') return { timed_out: true, success: false }
          return stats('eth5', 'rx', count[id])
        }
      }
      assert.fail('Unexpected fixture request ' + name + ' ' + command.slice(0, 64))
    },
  }
  const live = new LiveVerificationService({ environments, topology, ssh })
  const api = createServer((req, res) => environmentRouteHandler(req, res, environments, ssh, live))
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => new Promise(resolve => api.close(resolve)))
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
  return { state, post }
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

test('拒绝透传命令、自选网卡和发包数、旧版本、含交换机或未采集的口，拒绝前不连接设备', async t => {
  const { state, post } = await lab(t)
  for (const extra of [{ command: 'other' }, { nic: 'eth99' }, { count: 8 }, { portIds: ['p0', 'p0'] },
    { deviceIds: ['h', 's', 'd'] }]) await post(extra, 400)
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
