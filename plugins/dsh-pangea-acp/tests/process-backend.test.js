import assert from 'node:assert/strict'
import { once } from 'node:events'
import { dirname, basename, resolve } from 'node:path'
import { text } from 'node:stream/consumers'
import { it } from 'node:test'
import { createAcpProcessBackend } from '../src/process/index.js'
import { childEnvironment, windowsBatchArguments } from '../src/process/launch.js'

function backend(t) {
  const runtime = createAcpProcessBackend()
  t.after(() => runtime.dispose())
  return runtime
}

const windows = process.platform === 'win32'
const spec = script => ({
  argv: [process.execPath, '-e', script], cwd: process.cwd(), graceMs: 60, recoveryFence: true,
  stdio: { stdin: 'pipe', stdout: 'pipe', stderr: { maxBytes: 8192 } },
})

it('filters inherited credentials and host identities, then overlays explicit entries without mutating either source', () => {
  const parent = { Path: 'before', DSH_HOST: 'bad', dsh_lower: 'bad', MY_KEY: 'bad', Password: 'bad',
    X_TOKEN: 'bad', SECRET: 'bad', PANGEA_ACP_RUNTIME_CONFIG: 'bad', OPENCODE_CONFIG_CONTENT: 'bad', HOME: 'ok', OTHER: 'remove' }
  const entries = { PATH: 'after', MY_KEY: 'explicit', OTHER: undefined, OPENCODE_CONFIG_CONTENT: 'scoped' }
  assert.deepEqual(childEnvironment(entries, parent, true), { PATH: 'after', HOME: 'ok', MY_KEY: 'explicit', OPENCODE_CONFIG_CONTENT: 'scoped' })
  assert.equal(entries.PATH, 'after')
  assert.equal(parent.Path, 'before')
})

it('resolves executable names and absolute paths; rejects bad paths, missing programs, and aborted searches', async t => {
  const runtime = backend(t)
  const env = { PATH: dirname(process.execPath) }
  assert.equal(await runtime.resolveExecutable(basename(process.execPath), env), process.execPath)
  assert.equal(await runtime.resolveExecutable(process.execPath), process.execPath)
  await assert.rejects(runtime.resolveExecutable('./relative', env), /absolute/)
  await assert.rejects(runtime.resolveExecutable('missing-12345678', env), { code: 'ENOENT' })
  await assert.rejects(runtime.resolveExecutable('node', env, AbortSignal.abort()), { name: 'AbortError' })
  assert.throws(() => runtime.spawn({ ...spec(''), signal: AbortSignal.abort() }), { name: 'AbortError' })
})

it('preserves protocol pipes and argv, keeps only the requested stderr tail and reuses byte offsets', async t => {
  const runtime = backend(t)
  const args = ['中文 目录', 'A&B', "x'y", 'x|y', 'bang!', 'C:\\tail\\', '']
  const options = spec('process.stderr.write("0123456789abcdef");process.stdin.on("data",data=>process.stdout.write(JSON.stringify([process.argv.slice(1),data.toString()])))')
  options.argv.push(...args)
  options.stdio.stderr.maxBytes = 6
  const child = runtime.spawn(options)
  child.stdin.end('ACP stream')
  assert.deepEqual(JSON.parse(await text(child.stdout)), [args, 'ACP stream'])
  assert.deepEqual(await child.done, { exitCode: 0, signal: null })
  assert.deepEqual(child.collected.stderr.readFrom(0), { text: 'abcdef', nextOffset: 16, lossy: true })
  assert.deepEqual(child.collected.stderr.readFrom(12), { text: 'cdef', nextOffset: 16, lossy: false })
  assert.equal(await child.waitForExit(), true)
})

it('a spawn failure rejects done and never publishes a recovery proof', async t => {
  const runtime = backend(t)
  const child = runtime.spawn({ ...spec(''), argv: [resolve('nonexistent-12345678.exe')] })
  await assert.rejects(child.done, { code: 'ENOENT' })
  assert.equal((await child.quiesceForRecovery()).confirmed, false)
  assert.equal(await child.waitForExit(), true)
})

it('keeps ordinary cleanup separate from recovery proof during discovery', async t => {
  const runtime = backend(t)
  const child = runtime.spawn({ ...spec('process.stdin.resume()'), recoveryFence: false })
  assert.equal((await child.quiesceForRecovery()).confirmed, false)
  assert.equal(child.recoveryFenceStatus.supported, false)
  child.stdin.end()
  await child.done
})

it('handles cancellation, concurrent joins, and repeated teardown without keeping Host exit listeners', async t => {
  const before = process.listenerCount('exit')
  const runtime = backend(t)
  const controller = new AbortController()
  const source = "process.on('SIGTERM',()=>{});setTimeout(()=>process.exit(1),10000);process.stdout.write('ready')"
  const children = [runtime.spawn({ ...spec(source), signal: controller.signal }), runtime.spawn(spec(source))]
  await Promise.all(children.map(child => once(child.stdout, 'data')))
  assert.equal(process.listenerCount('exit'), before + 1)
  assert.equal(await children[0].waitForExit(AbortSignal.timeout(15)), false)
  assert.equal(await children[0].waitForExit(AbortSignal.abort()), false)
  controller.abort()
  const stopped = runtime.dispose()
  assert.equal(runtime.dispose(), stopped)
  await stopped
  const outcomes = await Promise.all(children.map(child => child.done))
  if (!windows) assert.deepEqual(outcomes.map(item => item.signal), ['SIGKILL', 'SIGKILL'])
  assert.equal(process.listenerCount('exit'), before)
  assert.throws(() => runtime.spawn(spec('')), /closed/)
})

// This uses real processes on each platform. Windows deliberately starts a
// detached descendant to exercise Job accounting independently of stdio.
it('never infers whole-tree quiescence from root exit, and joins a surviving grandchild', { timeout: 20000 }, async t => {
  const runtime = backend(t)
  const script = [
    "const {spawn} = require('node:child_process')",
    "const worker = spawn(process.execPath, ['-e','setTimeout(()=>{},12000)'], {stdio:'ignore', detached:process.platform==='win32'})",
    "worker.unref()",
    "process.stdout.write(String(worker.pid))",
    "process.stdin.resume()",
    "process.stdin.on('end',()=>process.exit(0))",
  ].join(';')
  const child = runtime.spawn(spec(script))
  const [bytes] = await once(child.stdout, 'data')
  const pid = Number(bytes)
  assert.ok(Number.isInteger(pid) && pid > 0)
  child.stdin.end()
  await child.done
  assert.doesNotThrow(() => process.kill(pid, 0))
  assert.equal(await child.waitForExit(AbortSignal.timeout(15)), false)
  assert.deepEqual(await child.quiesceForRecovery(), {
    confirmed: true, processTreeStopped: true, method: windows ? 'windows-job' : 'process-group',
  })
  assert.equal(await child.waitForExit(), true)
  if (process.platform !== 'linux') assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

it('preserves batch raw option syntax but rejects escaping, expansion and unsafe characters before launch', () => {
  const file = 'C:\\测试 目录\\agent.cmd'
  const result = windowsBatchArguments([file, 'acp', '--skip-safe-check', '', 'A&B', 'bang!', 'C:\\tail\\'])
  assert.deepEqual(result.slice(0, 5), ['/d', '/q', '/v:off', '/s', '/c'])
  assert.equal(result[5], '""C:\\测试 目录\\agent.cmd" "acp" --skip-safe-check "" "A&B" "bang!" "C:\\tail\\\\""')
  for (const arg of ['caret^', '"invalid', '%PATH%', 'a\nb', 'a\rb', 'a\0b']) {
    assert.throws(() => windowsBatchArguments([file, arg]), /argv\[1\]/)
  }
  assert.throws(() => windowsBatchArguments(['C:\\unsafe^.cmd']), /argv\[0\]/)
  assert.throws(() => windowsBatchArguments(['relative.cmd']), /absolute/)
  assert.throws(() => windowsBatchArguments(['C:\\bin.exe']), /absolute/)
})

it('collects byte-limited stdout for version probes without exposing a second reader', async t => {
  const runtime = backend(t)
  const child = runtime.spawn({
    ...spec("process.stdout.write('a-very-long-version');process.stderr.write('warn')"),
    stdio: { stdin: 'ignore', stdout: { maxBytes: 7 }, stderr: { maxBytes: 8 } },
  })
  await child.done
  assert.equal(child.stdout, undefined)
  assert.deepEqual(child.collected.stdout.readFrom(0), { text: 'version', nextOffset: 19, lossy: true })
  assert.equal(child.collected.stderr.readFrom(0).text, 'warn')
})

it('publishes process exit diagnostics before the caller completes a join', async t => {
  const runtime = backend(t)
  const child = runtime.spawn(spec('process.stdin.resume()'))
  const seen = []
  child.done.then(() => seen.push('process_exited'))
  child.stdin.end()
  assert.equal(await child.waitForExit(), true)
  seen.push('cleanup')
  assert.deepEqual(seen, ['process_exited', 'cleanup'])
})
