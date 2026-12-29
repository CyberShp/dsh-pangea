import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sendCommand } from '../src/execution/link-frame.js'
import { checkDangerousCommand } from '../src/execution/ssh.js'
import { captureLinks } from '../src/execution/tcpdump-probe.js'

const tag = '0123456789abcdefabbaface00000001'
const near = 'fedcba98765432100123456700000001'
const nic = { name: 'ens3', currentMac: '02:11:22:33:44:55' }
const serial = (payload, seq) => payload.slice(0, 24) + '0' + seq + payload.slice(26)

test('混合发包只允许同一口、两种不同标记、各三帧', () => {
  for (const args of [[7, tag, near], [3, undefined, near], [3, tag, tag], [3, tag, near + "'"],
    [3, tag, near.slice(0, -1) + '2'], [3, serial(tag, 1), serial(near, 1)], [3, tag, null]]) {
    assert.throws(() => sendCommand(nic, ...args), { statusCode: 400 })
  }
  const cmd = sendCommand(nic, 3, tag, near)
  assert.equal(checkDangerousCommand(cmd).blocked, false)
  assert.doesNotMatch(cmd, /ip link|\.recv|\.listen|ethtool/)
})

// Execute only the generated Python body with fake imports, no host access.
test('混合模式从同一个物理口依次发送两类带序号的帧，MAC 缺失或变化、管理口和无权限都不发包', t => {
  const script = currentMac => sendCommand({ ...nic, currentMac }, 3, tag, near)
    .split("<<'PANGEA_FRAME'\n")[1].split('\nPANGEA_FRAME')[0]
  const input = JSON.stringify([script(nic.currentMac), script(undefined), script('01:00:00:00:00:02')])
  const python = `
import sys, json
from pathlib import PurePosixPath
from types import SimpleNamespace as Obj
scripts = json.loads(sys.stdin.read())
class Path(PurePosixPath):
    def exists(self): return self.name == 'device'
    def is_symlink(self): return False
    def read_text(self): return {'carrier': '1', 'address': mac}[self.name]
    def glob(self, pat): return [Path("lower_ens3")] if self.name == 'vlan8' else []
class Socket:
    def __init__(self, *args):
        assert args == ('packet', 'raw', 0)
        if status == 46: raise PermissionError
        assert status == 0
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def bind(self, endpoint): assert endpoint == ('ens3', 0)
    def send(self, data):
        assert len(data) == 60
        frames.append(data[:30].hex())
        return len(data)
def load(name, *args): return modules[name]
safe = {k: vars(sys.modules["builtins"])[k] for k in
    ["bytes", "any", "len", "int", "set", "range", "print", "PermissionError", "OSError", "ValueError"]}
safe["__import__"] = load
normal = '02:11:22:33:44:55'
for idx, mac, dev, status in [(0, normal, 'eth0', 0), (0, normal, 'vlan8', 44), (0, normal, 'eth0', 46),
        (0, '02:11:22:33:44:66', 'eth0', 42), (0, 'invalid', 'eth0', 42), (1, normal, 'eth0', 42), (2, normal, 'eth0', 42)]:
    frames = []
    modules = {
        'os': Obj(environ={'SSH_CONNECTION': '192.0.2.5 12 192.0.2.1 22'}),
        'subprocess': Obj(check_output=lambda args: ('dev ' + dev).encode()),
        'pathlib': Obj(Path=Path), 'socket': Obj(socket=Socket, AF_PACKET='packet', SOCK_RAW='raw'),
        'sys': Obj(exit=sys.exit, argv=['-', 'ens3', '', '', '3']),
    }
    try: exec(scripts[idx], {'__builtins__': safe})
    except SystemExit as e: assert e.code == status and not frames
    else:
        assert not status
        print(json.dumps(frames))
`
  const run = spawnSync('python3', ['-I', '-S', '-c', python], { input, encoding: 'utf8' })
  if (run.error?.code === 'ENOENT') return t.skip('本机没有 Python 3')
  assert.equal(run.status, 0, run.stderr)
  const [ack, actual] = run.stdout.trim().split(/\r?\n/)
  assert.equal(ack, 'PANGEA_SENT 3')
  const expected = [['ffffffffffff', tag], ['0180c200000e', near]].flatMap(([dest, marker]) =>
    [0, 1, 2].map(seq => dest + '02112233445588b5' + serial(marker, seq)))
  assert.deepEqual(JSON.parse(actual), expected)
})

function lab(count, options = {}) {
  const commands = [], ends = [], channels = [], progress = []
  const sources = Array.from({ length: count }, (_, i) => ({ a: { deviceId: 'host', portId: '' + i }, nic: { name: 'ens' + i } }))
  const groups = (options.controllers || ['A', 'B']).map((controller, i) => {
    const client = new EventEmitter()
    client.exec = (command, open) => {
      commands.push(command)
      const channel = channels[i] = new EventEmitter()
      channel.write = () => channel.emit('data', 'READY eth5\n')
      channel.end = line => {
        ends.push(line)
        channel.emit('data', 'END eth5\n' + (i === 0 && options.residue ? '' : 'CLEAN\n'))
        channel.emit('close', line === 'FINISH\n' ? 0 : 54)
      }
      open(null, channel)
      channel.emit('data', 'UPLOAD\n')
    }
    return { controller, label: controller, client, exec: async () => i ? 'Linux x86_64' : 'Linux aarch64',
      targets: [{ nic: 'eth5', b: { deviceId: 'array', portId: controller + '.p5' } }] }
  })
  function hit(i, marker, seqs = [0, 1, 2]) {
    for (const seq of seqs) channels[i].emit('data', 'HIT eth5 ' + serial(marker, seq) + '\n')
  }
  const run = send => captureLinks({ groups, sources, signal: new AbortController().signal, send,
    mixed: true, progress: (...args) => progress.push(args) })
  return { commands, ends, sources, progress, run, hit }
}

test('多控同名口独立核对，两类序列都收到且仅命中同一口才确认，不能用重复帧补缺', async () => {
  const { run, hit, sources, commands, ends, progress } = lab(10, { controllers: ['A', 'B', 'C'] })
  const { measurements, cleanup } = await run(async (source, bc, signal, mc) => {
    signal.throwIfAborted()
    const i = Number(source.name.slice(3))
    if (i === 0) {
      hit(2, bc, [2, 0, 1])
      hit(2, mc, [1, 0, 2])
      return
    }
    if (i !== 2 && i !== 8) hit(0, bc, i === 4 ? [0, 1, 1] : [2, 0, 1])
    if (i !== 1 && i !== 8) hit(i === 3 ? 1 : 0, mc, i === 5 ? [0, 1] : [1, 0, 2])
    if (i === 6) hit(1, bc, [2])
    if (i === 7) hit(0, mc, [1])
    if (i === 9) throw Object.assign(new Error('管理路径'), { skipPort: true })
  })
  assert.equal(cleanup, 'verified')
  assert.deepEqual(ends, ['FINISH\n', 'FINISH\n', 'FINISH\n'])
  assert.deepEqual(measurements[0], { a: sources[0].a, method: 'tcpdump',
    b: { deviceId: 'array', portId: 'C.p5' }, hits: 3, nearHits: 3 })
  const reasons = [/仅收到广播/, /缺少广播/, /多个阵列口/, /重复/, /丢失/, /多个阵列口/, /重复/, /未收到/, /管理路径/]
  measurements.slice(1).forEach((row, i) => {
    assert.match(row.reason, reasons[i])
    assert.deepEqual(row, { a: sources[i + 1].a, method: 'tcpdump', reason: row.reason,
      ...([3, 6].includes(i + 1) && { conflict: true }) })
  })
  assert.ok(progress.some(([stage, detail]) => stage === 'match' && detail.includes('最近桥组播标记')))
  assert.ok(commands.every(c => !checkDangerousCommand(c).blocked))
})

test('阵列口收到其他源的单帧或整组标记时，完整双标记也不能证明独占直连', async () => {
  const { run, hit } = lab(4)
  const { measurements } = await run(async (source, bc, signal, mc) => {
    const i = Number(source.name.slice(3))
    hit(i % 2, bc, i === 2 ? [0] : [0, 1, 2])
    if (i !== 2) hit(i % 2, mc)
  })
  measurements.forEach((row, i) => {
    assert.equal(row.b, undefined)
    assert.match(row.reason, i === 2 ? /仅收到广播/ : /多个主机口/)
    assert.equal(!!row.conflict, i !== 2)
  })
})

test('未知帧序号或清理回执缺失必须拒绝整轮结果', async () => {
  const invalid = lab(1)
  await assert.rejects(invalid.run(async (_, bc) => invalid.hit(0, bc, [3])), /序号无效/)
  assert.equal(invalid.ends.length, 2)
  const residue = lab(1, { residue: true })
  await assert.rejects(residue.run(async (_, bc, signal, mc) => {
    residue.hit(0, bc)
    residue.hit(0, mc)
  }), /清理待确认/)
})

// A synthetic Ethernet pcap is fed only to the local offline reader (-r).
// It includes each valid marker with the opposite destination and protocol.
test('实际 BPF 同时绑定目的地址、类型和本轮两类标记，互换标记不会被接收', async t => {
  const { run, commands } = lab(1)
  let bc, mc
  await run(async (_, tag, active, nearTag) => { bc = tag; mc = nearTag })
  const filter = /'(ether proto 0x88b5 [^']+)' '--mixed'/.exec(commands[0])[1]
  const header = Buffer.from('d4c3b2a1020004000000000000000000ffff000001000000', 'hex')
  const packet = (dest, marker, type = '88b5') => {
    const record = Buffer.alloc(16 + 60)
    record.writeUInt32LE(60, 8)
    record.writeUInt32LE(60, 12)
    record.write(dest + '021122334455' + type + marker, 16, 'hex')
    return record
  }
  const broadcast = 'ffffffffffff', bridge = '0180c200000e'
  const valid = [packet(broadcast, bc), packet(bridge, mc)]
  const input = Buffer.concat([header, ...valid, packet(bridge, bc), packet(broadcast, mc),
    packet(bridge, mc, '88cc'), packet(broadcast, bc, '0800'), packet(bridge, near), packet(broadcast, tag)])
  // The macOS offline reader requires seekable input.
  const cwd = await mkdtemp(join(tmpdir(), 'pangea-filter-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const file = join(cwd, 'synthetic.pcap')
  await writeFile(file, input)
  const result = spawnSync('tcpdump', ['-nn', '-r', file, '-w', '-', filter])
  if (result.error?.code === 'ENOENT') return t.skip('本机没有 tcpdump 离线读取器')
  assert.equal(result.status, 0, result.stderr.toString())
  assert.deepEqual(result.stdout.subarray(24), Buffer.concat(valid))
})

const tools = 'for cmd in timeout sha256sum mkfifo head; do command -v "$cmd" || exit 1; done'
const skip = process.platform === 'win32' || spawnSync('sh', ['-c', tools]).status !== 0
test('实际接收脚本仅混合模式启用临时混杂接收，仍限定入方向且退出删除工具', { skip, timeout: 12000 }, async t => {
  const source = await readFile(new URL('../src/execution/tcpdump-receiver.sh', import.meta.url), 'utf8')
  const script = source.replaceAll('\r\n', '\n').replace('dir=/tmp/', 'dir=./')
  assert.match(script, /dir=\.\/pangea-link-/)
  const cwd = await mkdtemp(join(tmpdir(), 'pangea-mixed-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  for (const mixed of [false, true]) {
    const args = mixed ? ['--mixed', near.slice(0, 24)] : []
    const messages = (mixed ? [tag, near] : [tag]).map(marker => 'echo "0x0000:  ' + marker + '"').join('\n')
    const stub = `#!/bin/sh
[ "$*" = "${mixed ? '' : '-p '}-Q in -t -nn -l --immediate-mode -s 30 -x -i eth5 test-only" ] || exit 1
trap 'echo "${mixed ? 2 : 1} packets captured"; echo "0 packets dropped by kernel"; exit 0' TERM
echo "tcpdump: listening on eth5, link-type EN10MB"
${messages}
while :; do sleep 0.05; done
`
    const hash = createHash('sha256').update(stub).digest('hex')
    const child = spawn('timeout', ['-k', '1', '4', 'sh', '-c', script, 'receiver',
      String(stub.length), hash, tag.slice(0, 24), 'test-only', ...args, 'eth5'], { cwd })
    const closed = once(child, 'close')
    let out = '', err = ''
    child.stderr.on('data', b => { err += b })
    child.stdout.on('data', chunk => {
      out += chunk
      if (out.includes('HIT eth5 ' + (mixed ? near : tag)) && !child.stdin.writableEnded) child.stdin.end('FINISH\n')
    })
    child.stdin.write(stub)
    const [code] = await closed
    assert.equal(code, 0, out + err)
    assert.ok(out.includes('HIT eth5 ' + tag))
    assert.equal(out.includes('HIT eth5 ' + near), mixed)
    assert.match(out, /END eth5\nCLEAN\n/)
    assert.deepEqual(await readdir(cwd), [])
  }
})
