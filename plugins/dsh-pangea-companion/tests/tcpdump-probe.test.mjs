import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sendCommand } from '../src/execution/direct-probe.js'
import { bundledTcpdump } from '../src/execution/tcpdump-probe.js'

test('双架构工具实际存在，摘要、ELF 架构和静态链接可核查', async () => {
  for (const [arch, machine] of [['x86_64', 62], ['aarch64', 183]]) {
    const { bytes, sha } = await bundledTcpdump('Linux ' + arch + '\n')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha)
    assert.equal(bytes.readUInt16LE(18), machine)
    const offset = Number(bytes.readBigUInt64LE(32))
    const size = bytes.readUInt16LE(54), count = bytes.readUInt16LE(56)
    assert.ok(offset >= 64 && count > 0 && size >= 56)
    for (let i = 0; i < count; i++) {
      const type = bytes.readUInt32LE(offset + i * size)
      assert.ok(type !== 2 && type !== 3, 'tool must not require a dynamic loader')
    }
  }
  for (const platform of ['Linux i686', 'Linux armv7l', 'Darwin arm64', 'Linux ../../x64', 'constructor']) {
    await assert.rejects(bundledTcpdump(platform), /x86_64/)
  }
})

const tag = '0a1b2c3d4e5f60718293a4b5'
test('标记帧模式固定发三帧，不能通过标记指定命令或修改计数', () => {
  const nic = { name: 'ens0' }
  for (const bad of [tag, tag + '0000000;', tag + "0000000'", tag + '0000000\n', [tag + '00000001']]) {
    assert.throws(() => sendCommand(nic, 3, bad))
  }
  assert.throws(() => sendCommand(nic, 7, tag + '00000001'))
  const cmd = sendCommand(nic, 3, tag + '00000001')
  assert.ok(cmd.includes("bytes.fromhex('" + tag + "00000001')"))
  assert.match(cmd, /SSH_CONNECTION/)
})

// Run the actual receiver with an isolated stub instead of capturing test-host
// traffic. The two Linux executables are tested separately in isolated guests.
const stub = `#!/bin/sh
trap 'echo "0 packets captured" >&2; echo "0 packets dropped by kernel" >&2; exit 0' TERM
echo "tcpdump: listening on eth0, link-type EN10MB (Ethernet)" >&2
while :; do sleep 0.05; done
`
const tools = 'for cmd in timeout sha256sum mkfifo head; do command -v "$cmd" || exit 1; done'
const skip = process.platform === 'win32' || spawnSync('sh', ['-c', tools]).status !== 0
test('实际接收脚本每次退出都回收进程和临时文件', { skip, timeout: 20000 }, async t => {
  const source = await readFile(new URL('../src/execution/tcpdump-receiver.sh', import.meta.url), 'utf8')
  const script = source.replaceAll('\r\n', '\n').replace('dir=/tmp/', 'dir=./')
  assert.ok(script.includes('dir=./pangea-link-'))
  const hash = createHash('sha256').update(stub).digest('hex')
  for (const mode of ['complete', 'bad-digest', 'interrupted-upload', 'early-eof', 'disconnect', 'timeout', 'repeat-term']) {
    await t.test(mode, async t => {
      const cwd = await mkdtemp(join(tmpdir(), 'pangea-receiver-'))
      t.after(() => rm(cwd, { recursive: true, force: true }))
      const limit = mode === 'timeout' ? '2' : '6'
      // Reproduce the second TERM at the exact point where the receiver
      // used to abandon its cleanup. No timing race or external processes.
      const receiver = mode === 'repeat-term' ? script.replace('    rc=$?', '    rc=$?\n    kill -TERM "$$"') : script
      if (mode === 'repeat-term') assert.notEqual(receiver, script)
      const child = spawn('timeout', ['-k', '2', limit, 'sh', '-c', receiver, 'receiver',
        String(stub.length), hash, tag, 'test-only', 'eth0'], { cwd })
      const closed = once(child, 'close')
      let out = '', err = ''
      child.stderr.on('data', b => { err += b })
      child.stdin.on('error', e => assert.equal(e.code, 'EPIPE'))
      child.stdout.on('data', chunk => {
        out += chunk
        if (chunk.toString().includes('UPLOAD\n')) {
          if (mode === 'interrupted-upload') child.stdin.end(stub.slice(0, 32))
          else if (mode === 'early-eof') child.stdin.end(stub)
          else child.stdin.write(mode === 'bad-digest' ? stub.replace('echo', 'ecHo') : stub)
        }
        if (chunk.toString().includes('READY')) {
          if (mode === 'complete') child.stdin.end('FINISH\n')
          if (mode === 'disconnect') child.stdin.end()
          if (mode === 'repeat-term') child.kill('SIGTERM')
        }
      })
      const [code] = await closed
      assert.equal(code === 0, mode === 'complete', mode + ' ' + out + err)
      if (['timeout', 'disconnect', 'complete', 'repeat-term'].includes(mode)) assert.match(out, /READY eth0/)
      if (mode === 'complete') assert.match(out, /UPLOADED\nREADY eth0\nEND eth0/)
      assert.match(out, /CLEAN/, err)
      assert.deepEqual(await readdir(cwd), [])
    })
  }
})
