import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import ssh2 from 'ssh2'
import { collectSwitch } from '../src/execution/switch-collect.js'
import { attachSwitchEvidence, attachSwitchLocal, switchInterfaces } from '../src/execution/switch-output.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'

const commands = ['display interface brief', 'display lldp neighbor', 'display mac-address dynamic', 'display lldp local']
const interfaces = [
  'PHY: Physical',
  'Interface                  PHY     Protocol    InUti OutUti inErrors outErrors',
  'Eth-Trunk1                 up      up          1%    0%     0        0',
  '  25GE1/0/1                up      down        0%    0%     0        0',
  'GE1/0/2                    *down   down',
  'MEth0/0/0                  up      up',
  'LoopBack0                  up      up',
  'Vlanif12                   up      up',
  '10GE1/0/3:1                up      up',
  '10GE1/0/3:1.14             up      up',
  'GigabitEthernet2/0/4       ^down   down',
  '100GE2/0/5                 --      up',
  'GE2/0/6                    down    down',
].join('\r\n')
const lldp = [
  '25GE1/0/1 has 1 neighbor(s):',
  'Neighbor index      : 1',
  'Chassis type        : MAC Address',
  'Chassis ID          : 0200-0000-0001',
  'Port ID subtype     : Interface Name',
  'Port ID             : ens2f0',
  'Port description    : net : storage',
  'System name         : io-host',
  'System description  : internal banner',
  'XGE1/0/3:1 has 2 neighbor(s):',
  'Neighbor index :1',
  'Chassis ID :02:00:00:00:00:02',
  'Port ID :A.IOM0.P0',
  'Neighbor index :2',
  'Chassis ID :02:00:00:00:00:02',
  'Port ID :A.IOM0.P1',
  'Eth-Trunk1 has 1 neighbor(s):',
  'Neighbor index :1',
  'Chassis ID :02:00:00:00:00:03',
  'Port ID :eth0',
].join('\r\n')
const fdb = [
  'MAC Address        VLAN/VSI      Learned-From                Type',
  '0200-0000-0001     300/-         25GE1/0/1                   dynamic',
  '0200-0000-0001     301/-         25GE1/0/1                   dynamic',
  '0200-0000-0002     300/-         XGigabitEthernet1/0/3:1    dynamic',
  '0200-0000-0003     300/-         10GE1/0/3:1                 dynamic',
  '0200-0000-0004     300/-         Eth-Trunk1                  dynamic',
  '0200-0000-0005     300/-         25GE1/0/1                   static',
  '0200-0000-0006     300/-         MEth0/0/0                   dynamic',
].join('\r\n')
const local = [
  'System information',
  'Chassis type : MAC address',
  'Chassis ID : 0200-0000-00ff',
  'System name : CE-lab',
  'LLDP Status : enabled (default is disabled)',
  'Port information:',
  'Interface 25GE1/0/1:',
  'LLDP Enable Status : enabled (default is disabled)',
  'Port ID subtype : Interface name',
  'Port ID : 25GE1/0/1',
  'Port description : GE2/0/6',
  'Interface XGigabitEthernet1/0/3:1:',
  'Port ID subtype : locally assigned',
  'Port ID : Lab-A-1',
  'Interface Eth-Trunk1:',
  'Port ID : bundle',
].join('\r\n')
const outputs = [interfaces, lldp, fdb, local]
const secret = 'test-switch-secret'

function options(port = 2222) {
  const profile = { id: 'sw-1', ip: '127.0.0.1' }
  const endpoint = { ip: profile.ip, port, username: 'switch-reader', password: secret }
  const profiles = { get: async id => id === profile.id ? { id, name: 'test', switch: endpoint } : undefined }
  return { profile, profiles, ssh: new PangeaSshRuntime() }
}

test('交换机 PHY 与 Protocol 分开读取，保留成员口和拆分口，排除逻辑口与管理口', () => {
  const ports = switchInterfaces(interfaces)
  assert.deepEqual(ports.map(p => [p.name, p.link]), [
    ['25GE1/0/1', 'up'], ['GE1/0/2', 'down'], ['10GE1/0/3:1', 'up'],
    ['GigabitEthernet2/0/4', 'down'], ['100GE2/0/5', 'unknown'], ['GE2/0/6', 'down'],
  ])
  assert.deepEqual(attachSwitchEvidence(ports, lldp, fdb), [])
  assert.deepEqual(ports[0].neighbors, [{ systemName: 'io-host', chassisId: '0200-0000-0001',
    portId: 'ens2f0', portDescription: 'net : storage' }])
  assert.deepEqual(ports[0].macs, ['02:00:00:00:00:01'])
  assert.deepEqual(ports[2].neighbors.map(n => n.portId), ['A.IOM0.P0', 'A.IOM0.P1'])
  assert.deepEqual(ports[2].macs, ['02:00:00:00:00:02', '02:00:00:00:00:03'])
  assert.equal(ports.flatMap(p => p.neighbors).length, 3)
  assert.equal(ports.flatMap(p => p.macs).length, 3)
})

test('邻居记录不完整时不把第一条当唯一对端，动态表独立保留', () => {
  const ports = switchInterfaces(interfaces)
  const warnings = attachSwitchEvidence(ports, lldp.split('Neighbor index :2')[0], fdb)
  assert.match(warnings.join(), /LLDP/)
  assert.deepEqual(ports.flatMap(p => p.neighbors), [])
  assert.equal(ports[2].macs.length, 2)
  assert.equal(ports[0].link, 'up')
})

test('多邻居和大量动态 MAC 不折叠为唯一匹配', () => {
  const ports = switchInterfaces(interfaces)
  const neighbors = Array.from({ length: 17 }, (_, i) =>
    'Neighbor index :' + i + '\nChassis ID :0200-0000-0001\nPort ID :eth' + i).join('\n')
  const addresses = Array.from({ length: 66 }, (_, i) =>
    '0200-0000-' + String(i).padStart(4, '0') + ' 300/- 25GE1/0/1 dynamic').join('\n')
  const warnings = attachSwitchEvidence(ports, '25GE1/0/1 has 17 neighbor(s):\n' + neighbors, addresses)
  assert.match(warnings.join(), /16.*64/)
  assert.equal(ports[0].neighbors.length, 16)
  assert.equal(ports[0].macs.length, 64)
})

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = privateKey.export({ type: 'pkcs1', format: 'pem' })

async function switchServer(t, shell) {
  const writes = []
  let connections = 0
  const listener = new ssh2.Server({ hostKeys: [key] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => {
      if (ctx.method === 'password' && ctx.username === 'switch-reader' && ctx.password === secret) ctx.accept()
      else ctx.reject()
    })
    client.on('ready', () => {
      connections++
      client.on('session', accept => {
        const session = accept()
        session.on('pty', (yes, no) => shell ? yes() : no())
        if (shell) session.on('shell', open => {
          const channel = open()
          const prompt = '\r\n<CE-lab>'
          const page = lldp.indexOf('XGE1/0/3:1')
          channel.write('Welcome' + prompt)
          channel.on('data', chunk => {
            const line = chunk.toString('utf8')
            writes.push(line)
            const command = line.trim()
            if (line === ' ') return channel.write('\x08\x08\r   \r' + lldp.slice(page) + prompt)
            if (command === commands[1]) {
              channel.write(line + lldp.slice(0, page) + '\x1b[7m  ---- Mo')
              return setImmediate(() => channel.write('re ----\x1b[0m'))
            }
            channel.write(line + outputs[commands.indexOf(command)] + prompt)
          })
        })
        else session.on('exec', (open, _reject, info) => {
          const channel = open()
          writes.push(info.command)
          if (info.command === commands[1]) channel.stderr.write(secret)
          else channel.write(outputs[commands.indexOf(info.command)])
          channel.exit(info.command === commands[1] ? 1 : 0)
          channel.end()
        })
      })
    })
  })
  await new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => new Promise(resolve => listener.close(resolve)))
  return { port: listener.address().port, writes, connections: () => connections }
}

test('本地 SSH2 交换机交互式终端自动翻页，单次登录只读四条命令', async t => {
  const server = await switchServer(t, true)
  const messages = []
  const result = await collectSwitch({ ...options(server.port), progress: (_, text) => messages.push(text) })
  assert.deepEqual(messages.filter(text => text.startsWith('display ')), commands)
  assert.doesNotMatch(messages.join(), /internal banner|test-switch-secret|switch-reader|Welcome|CE-lab/)
  assert.equal(server.connections(), 1)
  assert.deepEqual(server.writes, [commands[0] + '\n', commands[1] + '\n', ' ', commands[2] + '\n', commands[3] + '\n'])
  assert.deepEqual(result.warnings, [])
  assert.ok(Number.isFinite(Date.parse(result.collectedAt)))
  assert.deepEqual(result.local, { chassisId: '0200-0000-00ff', systemName: 'CE-lab' })
  assert.deepEqual(result.ports.filter(p => p.localPortId).map(p => [p.name, p.localPortId]), [
    ['25GE1/0/1', '25GE1/0/1'], ['10GE1/0/3:1', 'Lab-A-1'],
  ])
  assert.equal(result.ports[0].neighbors[0].portId, 'ens2f0')
  assert.equal(result.ports[2].neighbors[1].portId, 'A.IOM0.P1')
  assert.equal(result.ports[2].macs.length, 2)
  assert.doesNotMatch(JSON.stringify(result), /internal banner|test-switch-secret|switch-reader|Welcome/)
})

test('仅支持 exec 的 SSH2，LLDP 权限不足时保留接口状态与 MAC', async t => {
  const server = await switchServer(t, false)
  const messages = []
  const result = await collectSwitch({ ...options(server.port), progress: (_, text) => messages.push(text) })
  assert.deepEqual(messages.filter(text => text.startsWith('display ')), commands)
  assert.doesNotMatch(messages.join(), /test-switch-secret|switch-reader/)
  assert.equal(server.connections(), 1)
  assert.deepEqual(server.writes, commands)
  assert.equal(result.ports[0].link, 'up')
  assert.equal(result.ports[0].macs.length, 1)
  assert.deepEqual(result.ports[0].neighbors, [])
  assert.match(result.warnings.join(), /LLDP/)
  assert.doesNotMatch(JSON.stringify(result), /test-switch-secret|switch-reader/)
})

test('采集只使用已保存连接，地址变更、未登记或夹带字段时不登录', async () => {
  const opts = options()
  let calls = 0
  opts.ssh = { createSession() { calls++ } }
  for (const [extra, statusCode] of [[{ ip: '192.0.2.1' }, 409], [{ id: 'deleted' }, 409], [{ password: secret }, 400], [{ command: 'other' }, 400]]) {
    await assert.rejects(collectSwitch({ ...opts, profile: { ...opts.profile, ...extra } }), { statusCode })
  }
  assert.equal(calls, 0)
})

test('取消交互采集时关闭 PTY 和 SSH，第一条命令无有效物理端口时返回错误', async () => {
  const controller = new AbortController()
  const channel = new EventEmitter()
  const closed = []
  channel.write = () => controller.abort()
  channel.close = () => closed.push('pty')
  const client = { shell: (_, ready) => { ready(null, channel); channel.emit('data', '<CE-test>') } }
  const ssh = { createSession: () => ({ getClient: async () => client, close: () => closed.push('ssh') }) }
  await assert.rejects(collectSwitch({ ...options(), ssh, signal: controller.signal }), { name: 'AbortError' })
  assert.deepEqual(closed, ['pty', 'ssh'])
  channel.write = () => channel.emit('close')
  await assert.rejects(collectSwitch({ ...options(), ssh }), { statusCode: 502 })
})

test('基础采集超时报 504，辅助表截断时不会读出部分邻居', async () => {
  const ssh = {
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    exec: async () => ({ timed_out: true }),
  }
  await assert.rejects(collectSwitch({ ...options(), ssh }), { statusCode: 504 })
  ssh.exec = async (_, command) => ({ success: true, stdout: {
    [commands[0]]: interfaces,
    [commands[1]]: lldp + '\n    ---- More ----',
    [commands[2]]: fdb.padEnd(2 * 1024 * 1024),
  }[command] })
  const result = await collectSwitch({ ...options(), ssh })
  assert.equal(result.ports[0].link, 'up')
  assert.deepEqual(result.ports.flatMap(p => [...p.macs, ...p.neighbors]), [])
  assert.equal(result.warnings.length, 2)
})

test('交换机返回空表时，提示中区分无记录与未获取', () => {
  const ports = switchInterfaces(interfaces)
  const empty = attachSwitchEvidence(ports, 'No LLDP neighbor exists.', 'Total items displayed = 0')
  assert.deepEqual(empty, [])
  assert.deepEqual(ports.flatMap(p => [...p.macs, ...p.neighbors]), [])
  const denied = attachSwitchEvidence(ports, 'Error: Permission denied.', 'Error: Permission denied.')
  assert.equal(denied.length, 2)
})

test('本地 LLDP 过滤同名端口、禁用接口和不明确的本机身份', () => {
  const ports = switchInterfaces(interfaces)
  assert.equal(attachSwitchLocal(ports, lldp), undefined)
  assert.equal(attachSwitchLocal(ports, 'Error: LLDP is not enabled.'), undefined)
  assert.equal(attachSwitchLocal(ports, 'Chassis ID : first\nChassis ID : second\n' + local), undefined)
  const withDuplicates = local + '\nInterface GE2/0/6:\nPort ID: lab-a-1\n' +
    'Interface GigabitEthernet1/0/2:\nLLDP Enable Status: disabled\nPort ID: GE1/0/2'
  const identity = attachSwitchLocal(ports, withDuplicates)
  assert.equal(identity.systemName, 'CE-lab')
  assert.deepEqual(ports.filter(p => p.localPortId).map(p => p.name), ['25GE1/0/1'])
})

test('交换机未支持本地 LLDP 时短时结束，保留邻居和物理口状态', async () => {
  const calls = []
  const ssh = {
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    exec: async (_, command, timeout) => {
      calls.push({ command, timeout })
      if (command === 'display lldp local') return { timed_out: true }
      return { success: true, stdout: outputs[commands.indexOf(command)] }
    },
  }
  const result = await collectSwitch({ ...options(), ssh })
  assert.equal(result.local, undefined)
  assert.equal(result.ports[0].neighbors[0].systemName, 'io-host')
  assert.equal(result.ports[0].link, 'up')
  assert.equal(calls.at(-1).timeout, 3000)
})
