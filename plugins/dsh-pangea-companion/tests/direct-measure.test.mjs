import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { measurePort, sendCommand } from '../src/execution/direct-probe.js'
import { checkDangerousCommand } from '../src/execution/ssh.js'

// The two array controllers deliberately have the same local NIC name.
// Quantities are increments from a snapshot above Number.MAX_SAFE_INTEGER.
const base = 9007199254740992n
function snapshot(tx, first, second) {
  const reading = (dir, n) => n == null ? undefined : {
    [dir]: { field: dir + '_broadcast_phy', value: base + BigInt(n) },
  }
  return {
    tx: reading('tx', tx),
    rx: [first, second].map((n, i) => ({
      nic: 'eth0', b: { deviceId: 'array', portId: i ? 'B.IOM0.P0' : 'A.IOM0.P0' }, reading: reading('rx', n),
    })),
  }
}

function fixture(...snapshots) {
  const sent = [], waits = [], controller = new AbortController()
  let reads = 0
  const api = {
    signal: controller.signal,
    send: async n => { sent.push(n) },
    read: async () => snapshots[Math.min(reads++, snapshots.length - 1)],
    pause: async (ms, _, { signal }) => {
      assert.equal(signal, controller.signal)
      signal.throwIfAborted()
      waits.push(ms)
    },
  }
  return { run: () => measurePort(api), api, controller, waits, sent, reads: () => reads }
}

test('7 帧和 13 帧在同一阵列物理口逐轮命中，按控制器区分同名网口', async () => {
  const env = fixture(snapshot(0, 0, 0), snapshot(7, 0, 7), snapshot(20, 0, 20))
  assert.deepEqual(await env.run(), { b: { deviceId: 'array', portId: 'B.IOM0.P0' }, rounds: [7, 13] })
  assert.deepEqual(env.sent, [7, 13])
  assert.equal(env.reads(), 3)
})

test('主机和阵列统计异步刷新，只重读迟到的计数，不补发也不累计前一轮的帧', async () => {
  const env = fixture(snapshot(0, 0, 0), snapshot(0, 7, 0), snapshot(7, 7, 0),
    snapshot(20, 7, 0), snapshot(20, 15, 0), snapshot(20, 20, 0))
  assert.deepEqual(await env.run(), { b: { deviceId: 'array', portId: 'A.IOM0.P0' }, rounds: [7, 13] })
  assert.deepEqual(env.sent, [7, 13])
  assert.equal(env.waits.length, 5)
  assert.equal(env.reads(), 6)
})

test('任一轮出现多口命中、收发不符或两轮落在不同物理口，均不确认接线', async () => {
  const start = snapshot(0, 0, 0), one = snapshot(7, 7, 0)
  for (const [pattern, ...samples] of [
    [/多个阵列口/, snapshot(7, 7, 7)],
    [/多个阵列口/, snapshot(7, 8, 7)],
    [/主机实发计数/, snapshot(8, 7, 0)],
    [/主机实发计数/, snapshot(6, 7, 0)],
    [/没有阵列口匹配/, snapshot(7, 0, 6)],
    [/没有阵列口匹配/, snapshot(7, 8, 0)],
    [/两轮计数指向不同/, one, snapshot(20, 7, 13)],
    [/多个阵列口/, one, snapshot(20, 20, 13)],
    [/没有阵列口匹配/, one, snapshot(20, 13, 0)],
  ]) {
    const env = fixture(start, ...samples)
    const result = await env.run()
    assert.match(result.reason, pattern)
    assert.equal(result.b, undefined)
    assert.deepEqual(env.sent, samples.length === 1 ? [7] : [7, 13])
  }
})

test('基线缺失时不发包，过程中缺失、统计字段切换或计数回退时立即结束', async () => {
  for (const input of [snapshot(null, 0, 0), snapshot(0, 0, null), { ...snapshot(0, 0, 0), rx: [] }]) {
    const env = fixture(input)
    assert.match((await env.run()).reason, /计数/)
    assert.deepEqual(env.sent, [])
  }
  const changed = snapshot(7, 7, 0)
  changed.rx[0].reading.rx.field = 'rx_packets_phy'
  for (const after of [changed, snapshot(7, 7, null), snapshot(null, 7, 0), snapshot(7, 7, -1), snapshot(-1, 7, 0)]) {
    const env = fixture(snapshot(0, 0, 0), after)
    assert.match((await env.run()).reason, /变化|缺失|重置/)
    assert.deepEqual(env.sent, [7])
    assert.equal(env.reads(), 2)
  }
})

test('起始即取消或第一轮读完时取消均不再发下一轮，发送失败也不重试', async () => {
  const cancelled = fixture(snapshot(0, 0, 0))
  cancelled.controller.abort()
  await assert.rejects(cancelled.run(), { name: 'AbortError' })
  assert.deepEqual(cancelled.sent, [])
  const env = fixture(snapshot(0, 0, 0), snapshot(7, 0, 7))
  const { read } = env.api
  env.api.read = async () => {
    const stats = await read()
    if (env.sent.length) env.controller.abort()
    return stats
  }
  await assert.rejects(env.run(), { name: 'AbortError' })
  assert.deepEqual(env.sent, [7])
  const fail = fixture(snapshot(0, 0, 0))
  fail.api.send = async n => { fail.sent.push(n); throw new Error('offline rejection') }
  await assert.rejects(fail.run(), /offline rejection/)
  assert.deepEqual(fail.sent, [7])
  assert.equal(fail.reads(), 1)
})

const port = { name: 'ens2f0', bond: 'bond0', bdf: '0000:05:00.1' }
test('发送命令限定物理口、聚合名称、PCI 地址和两种固定帧数，无抓包或设备修改', () => {
  assert.throws(() => sendCommand(null, 7), { statusCode: 400 })
  for (const bad of [{ name: undefined }, { name: 1 }, { name: ['eth0'] }, { bond: null }, { bdf: 0 },
    { name: 'x;cmd' }, { name: 'eth0\nexit' }, { name: 'a'.repeat(16) },
    { name: '../x' }, { bond: "bond0'" }, { bdf: '0000:05:00.9' }]) {
    assert.throws(() => sendCommand({ ...port, ...bad }, 7), { statusCode: 400 })
  }
  for (const count of [0, -1, 1, 20, 7.1, '7']) assert.throws(() => sendCommand(port, count), { statusCode: 400 })
  for (const count of [7, 13]) {
    const text = sendCommand(port, count)
    assert.equal(checkDangerousCommand(text).blocked, false)
    assert.ok(text.includes("python3 - 'ens2f0' 'bond0' '0000:05:00.1' " + count + ' <<'))
    assert.doesNotMatch(text, /tcpdump|\.recv|\.listen|ethtool|ip link set/)
  }
})

// Never run the shell command. Compile its Python body in isolation and
// allow imports only from the in-memory fakes below, including sysfs.
const offline = `
import sys
from pathlib import PurePosixPath
from types import SimpleNamespace as Obj
script = compile(sys.stdin.read(), "offline", "exec")
class Path(PurePosixPath):
    def exists(self): return self.name == "device"
    def is_symlink(self): return self.name == "master"
    def resolve(self): return Path("0000:05:00.1" if self.name == "device" else "bond0")
    def read_text(self):
        if self.name == "carrier" and status == 42: raise OSError(22, "Invalid argument")
        return {"carrier": "1", "mode": mode, "address": "02:11:22:33:44:55"}[self.name]
    def glob(self, pattern):
        assert pattern == "lower_*"
        return {"vlan8": [Path("lower_bond0")], "bond0": [Path("lower_ens2f0")]}.get(self.name, [])
class Socket:
    def __init__(self, *args):
        assert args == ("packet", "raw", 0)
        assert status == 0
    def __enter__(self): return self
    def __exit__(self, *args): pass
    def bind(self, endpoint): self.endpoint = endpoint
    def send(self, data):
        assert self.endpoint == ("ens2f0", 0)
        assert len(data) == 60 and data[:14].hex() == "ffffffffffff02112233445588b5"
        frames.append(data)
        return len(data)
def route(cmd):
    assert cmd == ["ip", "-o", "route", "get", "192.0.2.5"]
    return ("192.0.2.5 dev " + management).encode()
def stop(code): raise SystemExit(code)
def fake_import(name, *args): return modules[name]
safe = {k: vars(sys.modules["builtins"])[k] for k in
    ["bytes", "any", "len", "int", "set", "range", "print", "PermissionError", "OSError"]}
safe["__import__"] = fake_import
for count, mode, management, status in [(7, "802.3ad 4", "eth0", 0), (13, "802.3ad 4", "eth0", 0),
        (7, "802.3ad 4", "eth0", 42), (7, "active-backup 1", "eth0", 43), (7, "802.3ad 4", "vlan8", 44), (7, "802.3ad 4", "ens2f0", 44)]:
    frames = []
    modules = {
        "socket": Obj(socket=Socket, AF_PACKET="packet", SOCK_RAW="raw"),
        "subprocess": Obj(check_output=route), "pathlib": Obj(Path=Path),
        "sys": Obj(argv=["-", "ens2f0", "bond0", "0000:05:00.1", str(count)], exit=stop),
        "os": Obj(environ={"SSH_CONNECTION": "192.0.2.5 3000 192.0.2.6 22"}),
    }
    try:
        exec(script, {"__builtins__": safe})
    except SystemExit as e:
        assert e.code == status and not frames
    else:
        assert status == 0 and len(frames) == count
`

test('离线校验脚本只选指定 Bond4 成员，SSH 所在物理口及其上层 VLAN 均跳过', t => {
  const source = sendCommand(port, 7).split("<<'PANGEA_FRAME'\n")[1].split('\nPANGEA_FRAME')[0]
  const result = spawnSync('python3', ['-I', '-S', '-c', offline], { input: source, encoding: 'utf8' })
  if (result.error?.code === 'ENOENT') return t.skip('本机没有 Python 3')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), ['PANGEA_SENT 7', 'PANGEA_SENT 13'])
})
