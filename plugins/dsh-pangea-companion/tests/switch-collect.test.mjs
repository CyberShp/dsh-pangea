import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import ssh2 from 'ssh2'
import { collectSwitch, lookupSwitchMac } from '../src/execution/switch-collect.js'
import { attachSwitchEvidence, attachSwitchLocal, switchInterfaces } from '../src/execution/switch-output.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'

const commands = ['display interface brief', 'display lldp neighbor', 'display mac-address dynamic', 'display lldp local',
  'display eth-trunk', 'display port vlan', 'display interface']
const actions = ['读取物理端口状态', '读取 LLDP 邻居表', '读取动态 MAC 地址表', '读取本机 LLDP 信息',
  '读取链路聚合信息', '读取端口 VLAN 配置', '读取接口详情和收发统计']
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
const trunk = `Eth-Trunk1's state information is:
Local:
LAG ID: 1 Working Mode: Static
System Priority: 32768 System ID: 0200-0000-00ff
Operating Status: up Number Of Up Ports In Trunk: 1
ActorPortName  Status  PortType PortPri PortNo PortKey PortState Weight
25GE1/0/1 Selected 25GE 32768 45 405 10111100 1
GE1/0/2 Unselect GE 32768 15 401 10110000 1
Partner:
ActorPortName SysPri SystemID PortPri PortNo PortKey PortState
GE1/0/2 32768 0200-0000-0001 32768 7 17 10111100
25GE1/0/1 32768 0200-0000-0001 32768 8 17 10111100`
const vlans = `Port Link Type PVID Trunk VLAN List
Eth-Trunk1 trunk 300 300 301
                    311 to 320
XGE1/0/3:1 access 13 --`
const stats = `25GE1/0/1 current state : UP (ifindex: 12)
Description: hidden-test-account
Speed: 25000, Loopback: NONE
Duplex: FULL, Negotiation: ENABLE
Input Flow-control: ENABLE, Output Flow-control: DISABLE
Input : 9007199254740993 bytes, 999 packets
Output: 3000 bytes, 25 packets
Input:
Total Error: 8
CRC: 6, Giants: 2
Output:
Total Error: 2
Eth-Trunk1 current state : UP
CRC: 67, Giants: 9
XGE1/0/3:1 current state : UP
Speed: 10000, Loopback: NONE
Input Flow-control: DISABLE, Output Flow-control: DISABLE`
const outputs = [interfaces, lldp, fdb, local, trunk, vlans, stats]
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

test('本地 SSH2 交换机交互式终端自动翻页，单次登录只读七张表，不逐口扫描', async t => {
  const server = await switchServer(t, true)
  const messages = []
  const result = await collectSwitch({ ...options(server.port), progress: (_, text) => messages.push(text) })
  assert.deepEqual(messages.slice(1, -1), actions)
  assert.doesNotMatch(messages.join(), /display |internal banner|test-switch-secret|switch-reader|Welcome|CE-lab/)
  assert.equal(server.connections(), 1)
  assert.deepEqual(server.writes, [commands[0] + '\n', commands[1] + '\n', ' ', ...commands.slice(2).map(c => c + '\n')])
  assert.deepEqual(result.warnings, [])
  assert.ok(Number.isFinite(Date.parse(result.collectedAt)))
  assert.deepEqual(result.local, { chassisId: '0200-0000-00ff', systemName: 'CE-lab' })
  assert.deepEqual(result.ports.filter(p => p.localPortId).map(p => [p.name, p.localPortId]), [
    ['25GE1/0/1', '25GE1/0/1'], ['10GE1/0/3:1', 'Lab-A-1'],
  ])
  assert.equal(result.ports[0].neighbors[0].portId, 'ens2f0')
  assert.equal(result.ports[2].neighbors[1].portId, 'A.IOM0.P1')
  assert.equal(result.ports[2].macs.length, 2)
  assert.doesNotMatch(JSON.stringify(result), /internal banner|test-switch-secret|switch-reader|Welcome|hidden-test-account/)
  const [member, standby, breakout] = result.ports
  assert.deepEqual(member.lacp, { bond: 'Eth-Trunk1', actorSystem: '02:00:00:00:00:ff', actorPort: 45,
    partnerSystem: '02:00:00:00:00:01', partnerPort: 8 })
  assert.deepEqual(member.vlan, { type: 'trunk', pvid: 300, allowed: '300 301 311 to 320' })
  assert.deepEqual(member.trunkMacs, ['02:00:00:00:00:04'])
  assert.deepEqual(member.macs, ['02:00:00:00:00:01'])
  assert.deepEqual(member.stats, { speedMbps: 25000, duplex: 'FULL', flowControl: 'RX ENABLE / TX DISABLE',
    rxBytes: '9007199254740993', rxPackets: 999, txBytes: 3000, txPackets: 25, crc: 6, rxErrors: 8, txErrors: 2 })
  assert.equal(standby.lacp, undefined)
  assert.equal(standby.trunkState, 'Unselect')
  assert.deepEqual(breakout.vlan, { type: 'access', pvid: 13, allowed: '--' })
  assert.deepEqual(breakout.stats, { speedMbps: 10000, flowControl: 'DISABLE' })
})

test('仅支持 exec 的 SSH2，LLDP 权限不足时保留接口状态与 MAC', async t => {
  const server = await switchServer(t, false)
  const messages = []
  const result = await collectSwitch({ ...options(server.port), progress: (_, text) => messages.push(text) })
  assert.deepEqual(messages.slice(1, -1), actions)
  assert.doesNotMatch([...messages, ...result.warnings].join(), /display |test-switch-secret|switch-reader/)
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
  await assert.rejects(collectSwitch({ ...options(), ssh }), error => {
    assert.match(error.message, /交换机物理端口数据/)
    assert.doesNotMatch(error.message, /display /)
    return error.statusCode === 502
  })
})

test('基础采集超时报 504，辅助表截断时不会读出部分邻居', async () => {
  const ssh = {
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    exec: async () => ({ timed_out: true }),
  }
  const messages = []
  await assert.rejects(collectSwitch({ ...options(), ssh, progress: (_, text) => messages.push(text) }), error => {
    assert.match(error.message, /超时/)
    assert.equal(messages.at(-1), actions[0])
    assert.doesNotMatch([...messages, error.message].join(), /display /)
    return error.statusCode === 504
  })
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

test('未同步、过期、重复行和缺失的对端信息，均不能被当作有效 LACP 成员', async () => {
  for (const value of [
    trunk.replace(/10111100$/, '10111101'), trunk.replace(/10111100$/, '10101100'),
    trunk.replace('Operating Status: up', 'Operating Status: down'),
    trunk.split('Partner:')[0], trunk + '\n' + trunk.split('\n').at(-1), trunk + '\n' + trunk,
  ]) {
    const ssh = {
      createSession: () => ({ getClient: async () => ({}), close() {} }),
      exec: async (_, command) => ({ success: true, stdout: command === commands[4] ? value : outputs[commands.indexOf(command)] }),
    }
    const result = await collectSwitch({ ...options(), ssh })
    assert.equal(result.ports[0].lacp, undefined)
    assert.equal(result.ports[0].neighbors[0].portId, 'ens2f0')
  }
})

test('辅助表无权限、超长或未完整翻页时保留基础采集且不保存残缺的聚合与统计信息', async () => {
  for (const extra of [() => 'Error: Permission denied.', value => value.padEnd(2 * 1024 * 1024), value => value + '\n---- More ----']) {
    const ssh = {
      createSession: () => ({ getClient: async () => ({}), close() {} }),
      exec: async (_, command) => {
        const i = commands.indexOf(command)
        return { success: true, stdout: i >= 4 ? extra(outputs[i]) : outputs[i] }
      },
    }
    const result = await collectSwitch({ ...options(), ssh })
    assert.equal(result.ports[0].lacp, undefined)
    assert.equal(result.ports[0].stats, undefined)
    assert.equal(result.ports[0].vlan, undefined)
    assert.deepEqual(result.ports[0].macs, ['02:00:00:00:00:01'])
    assert.match(result.warnings.join(), /聚合成员.*VLAN.*接口统计/)
  }
})

test('按 MAC 反查仅执行规范化后的单条命令，物理与聚合分别展示，不泄漏 CLI 文本', async () => {
  const writes = []
  let stdout = ['banner-credential', 'MAC Address VLAN/VSI/BD Learned-From Type',
    '0200-0000-0001 21/-/- 25GE1/0/1 dynamic', '0200-0000-0001 22/-/- Eth-Trunk19 static',
    'Total items displayed = 2'].join('\n')
  const ssh = {
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    async exec(_, command) { writes.push(command); return { success: true, stdout } },
  }
  const query = mac => lookupSwitchMac({ ...options(), ssh, mac })
  for (const mac of ['xx', '02:00:00:00:00:01\nother', 'ff:ff:ff:ff:ff:ff', '00:00:00:00:00:00']) {
    await assert.rejects(query(mac), { statusCode: 400 })
  }
  assert.equal(writes.length, 0)
  const result = await query('02:00:00:00:00:01')
  assert.deepEqual(writes, ['display mac-address 0200-0000-0001'])
  assert.equal(result.mac, '02:00:00:00:00:01')
  assert.deepEqual(result.entries, [{ port: '25GE1/0/1', vlan: '21/-/-', type: 'dynamic', aggregate: false },
    { port: 'Eth-Trunk19', vlan: '22/-/-', type: 'static', aggregate: true }])
  assert.doesNotMatch(JSON.stringify(result), /banner/)
  stdout = 'Total items displayed = 0'
  assert.deepEqual((await query('0200.0000.0001')).entries, [])
  for (const bad of ['Error: Permission denied.', '0200-0000-0002 10/- 25GE1/0/1 dynamic',
    '0200-0000-0001 10/- 25GE1/0/1 dynamic\nTotal items displayed = 2', '---- More ----']) {
    stdout = bad
    await assert.rejects(query('020000000001'), { statusCode: 502 })
  }
})
