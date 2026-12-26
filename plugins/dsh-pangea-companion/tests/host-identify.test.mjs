import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { generateKeyPairSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import ssh2 from 'ssh2'
import { environmentRouteHandler, manualTopologyRouteHandler } from '../src/index.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { canIdentify } from '../src/host-locate.js'

const profile = { id: 'lab', ip: '127.0.0.1' }
const svc = '/api/pangea-companion/environments'
const input = { action: 'identify_host_port', profile, nic: 'ens5f0', bdf: '0000:04:00.0', seconds: 0 }

test('只为当前采集的物理网口提供闪灯，跳过 VM、逻辑接口、FC、旧网口和地址变更', () => {
  const host = { kind: 'host', address: profile.ip, hostDiscovery: { profile, collectedAt: 'now' } }
  const p = { name: 'old', hostObserved: { name: 'new', kind: 'physical', collectedAt: 'now' } }
  assert.ok(canIdentify(host, p))
  for (const patch of [{ kind: 'virtual' }, { kind: 'bond' }, { kind: 'vlan' }, { wwpn: 'fc' }, { collectedAt: 'old' }]) {
    assert.equal(canIdentify(host, { hostObserved: { ...p.hostObserved, ...patch } }), false)
  }
  assert.equal(canIdentify(host, {}), false)
  assert.equal(canIdentify({ ...host, address: '127.0.0.2' }, p), false)
  assert.equal(canIdentify({ ...host, hostDiscovery: { ...host.hostDiscovery, system: { virtual: true } } }, p), false)
})

async function fixture(t) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const commands = [], channels = []
  const server = new ssh2.Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => ctx.accept())
    client.on('ready', () => client.on('session', accept => {
      const session = accept()
      session.on('pty', accept => accept())
      session.on('exec', (accept, _, info) => {
        commands.push(info.command)
        const stream = accept()
        channels.push(stream)
        stream.on('error', () => {})
        let closed = false
        function finish(code, message) {
          if (closed) return
          closed = true
          if (message) stream.write(message)
          stream.exit(code)
          stream.end()
        }
        if (info.command.includes("'noled'")) return finish(1, 'Operation not supported')
        if (info.command.includes("'denied'")) return finish(1, 'Operation not permitted')
        if (info.command.includes("'gone'")) return finish(42)
        if (info.command.includes("'missing'")) return finish(127)
        stream.on('data', chunk => { if (chunk.includes(3)) finish(130) })
        session.on('signal', () => finish(130))
      })
    }))
  })
  server.listen(0, profile.ip)
  await once(server, 'listening')
  const env = { id: profile.id, name: '主机', host: { ip: profile.ip, port: server.address().port, username: 'mock' } }
  const environments = { list: async () => [env] }
  const ssh = new PangeaSshRuntime(environments)
  ssh.resolve = async () => ({ host: profile.ip, port: env.host.port, user: 'mock', auth: { kind: 'password', password: 'test' } })
  const live = new LiveVerificationService({ environments, ssh })
  const topology = { read: async () => ({ revision: 0, devices: [], networks: [] }) }
  const api = createServer((req, res) => req.url === '/manual-topology'
    ? manualTopologyRouteHandler(req, res, topology, live)
    : environmentRouteHandler(req, res, environments, ssh, live))
  api.listen(0, profile.ip)
  await once(api, 'listening')
  t.after(async () => {
    await ssh.dispose()
    await new Promise(resolve => api.close(resolve))
    await new Promise(resolve => server.close(resolve))
  })
  const origin = 'http://' + profile.ip + ':' + api.address().port
  async function request(body, url = svc) {
    const r = await fetch(origin + url, { method: body ? 'POST' : 'GET', headers: { origin, 'content-type': 'application/json' },
      body: body && JSON.stringify(body) })
    return { code: r.status, ...await r.json() }
  }
  const read = () => request(null, svc + '?host_lights=1')
  return { request, read, commands, channels, live, ssh }
}

test('持续闪灯的终端跨页面存活，支持恢复和手动停止，互不干扰其他 SSH 作业', { timeout: 15000 }, async t => {
  const { request, read, commands, live, ssh } = await fixture(t)
  const start = await request(input)
  assert.equal(start.code, 200, JSON.stringify(start))
  assert.equal(start.lights.length, 1)
  const [row] = start.lights
  assert.equal(row.seconds, 0)
  assert.match(commands[0], /exec ethtool -p 'ens5f0' 0$/)
  if (process.platform !== 'win32') assert.equal(spawnSync('sh', ['-n', '-c', commands[0]]).status, 0)
  assert.deepEqual(live.getLocks(), {})
  assert.deepEqual((await request(null, '/manual-topology')).lights, [row])
  assert.deepEqual((await request(input)).lights, [row])
  assert.equal((await request({ ...input, nic: 'ens5f1' })).code, 409)
  assert.equal(commands.length, 1)
  assert.deepEqual((await request({ action: 'stop_host_light', id: 'unrelated' })).lights, [row])
  const result = await request({ action: 'stop_host_light', id: row.id })
  assert.deepEqual(result.lights, [])
  assert.match(result.ended[0].message, /停止/)
  assert.equal(ssh.jobs.size, 0)
  assert.deepEqual((await read()).lights, [])
})

test('定时闪灯、远端退出与桌面退出均回收终端', { timeout: 15000 }, async t => {
  const { request, read, commands, channels, ssh } = await fixture(t)
  for (const seconds of [15, 300, 900, 0]) {
    const result = await request({ ...input, seconds })
    assert.equal(result.lights[0].seconds, seconds)
    assert.ok(commands.at(-1).endsWith("' " + seconds))
    const channel = channels.at(-1)
    const job = ssh.jobs.get(result.lights[0].id)
    if (seconds === 300) await ssh.dispose()
    else if (!seconds) channel.close()
    else { channel.exit(0); channel.end() }
    await job.done
    const status = await read()
    assert.deepEqual(status.lights, [])
    assert.match(status.ended[0].message, seconds === 300 ? /停止/ : seconds ? /定时闪灯结束/ : /中断/)
  }
})

test('闪灯失败给出具体原因，非法参数不下发到 SSH', { timeout: 15000 }, async t => {
  const { request, read, commands, live } = await fixture(t)
  for (const changes of [{ nic: '-p' }, { nic: 'e;echo' }, { bdf: 'invalid' }, { seconds: -1 }, { command: 'custom' }]) {
    assert.equal((await request({ ...input, ...changes })).code, 400)
  }
  assert.equal(commands.length, 0)
  for (const [nic, reason] of [['missing', /未找到 ethtool/], ['gone', /重新采集/], ['denied', /权限/], ['noled', /不支持/]]) {
    assert.match((await request({ ...input, nic })).error, reason)
    assert.deepEqual(live.getLocks(), {})
    assert.deepEqual((await read()).lights, [])
  }
})
