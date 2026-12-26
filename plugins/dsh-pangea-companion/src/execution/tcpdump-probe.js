import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { checkDangerousCommand } from './ssh.js'

const root = new URL('../../vendor/tcpdump/', import.meta.url)
const fail = (message, statusCode = 502) => Object.assign(new Error(message), { statusCode })
const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'"

// Never accept an executable, path, filter or architecture from the browser.
export async function bundledTcpdump(platform) {
  const arch = { 'Linux x86_64': 'x64', 'Linux amd64': 'x64', 'Linux aarch64': 'arm64', 'Linux arm64': 'arm64' }[platform.trim()]
  if (!arch || typeof arch !== 'string') throw fail('阵列需要 Linux x86_64 或 ARM64。')
  const manifest = JSON.parse(await readFile(new URL('sha256.json', root), 'utf8'))
  const bytes = await readFile(new URL('linux-' + arch + '/tcpdump', root))
  const sha = createHash('sha256').update(bytes).digest('hex')
  if (sha !== manifest[arch] || bytes.subarray(0, 6).toString('hex') !== '7f454c460201' ||
      bytes.readUInt16LE(18) !== (arch === 'x64' ? 62 : 183)) throw fail('内置 tcpdump 校验失败。')
  return { sha, bytes }
}

// Ethernet payload = 96 random bits for this request + 32-bit physical port index.
// Read only those 16 bytes after the Ethernet header. Nothing is saved as a pcap.
function receiverCommand(script, bundle, marker, targets) {
  const nics = targets.map(t => t.nic)
  if (!nics.length || new Set(nics).size !== nics.length ||
      nics.some(n => typeof n !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/.test(n))) {
    throw fail('阵列物理网卡名无效或不唯一，请重新采集。', 409)
  }
  const filter = ['ether broadcast', 'ether proto 0x88b5', ...marker.match(/.{8}/g)
    .map((part, i) => 'ether[' + (14 + i * 4) + ':4] = 0x' + part)].join(' and ')
  const args = [script, 'pangea-link', bundle.bytes.length, bundle.sha, marker, filter, ...nics]
  const cmd = 'timeout -k 6 90 sh -c ' + args.map(quote).join(' ')
  if (checkDangerousCommand(cmd).blocked) throw fail('临时探测命令未通过检查。')
  return cmd
}

const remoteErrors = {
  50: '阵列缺少必要工具或无法创建临时目录。',
  51: '临时上传或远端文件校验失败。',
  52: '监听未正常完成，请检查阵列权限和物理口。',
  53: '阵列未能删除临时工具。',
  54: '探测会话意外中止。',
  124: '设备侧探测超时。',
  127: '阵列缺少 timeout 命令。',
}

// Use the pinned controller transport. A fresh connection through a floating
// address could run cleanup on the wrong controller. EOF also cancels remotely.
function openReceiver({ client, label, targets, cmd, bundle, controller }, marker, slots, abort, report) {
  const ready = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const ports = new Map(targets.map(t => [t.nic, t]))
  const listening = new Set(), ended = new Set()
  const hits = new Map()
  let stream, stopping = false, finished = false, verified = false, uploading = false
  let pending = '', error
  function fault(message, code = 502) {
    if (error) return
    error = fail(label + ' · ' + message, code)
    abort.abort(error)
  }
  function lost() {
    fault('SSH 连接已断开。')
    settle()
  }
  function settle() {
    if (finished) return
    finished = true
    client.removeListener('close', lost)
    closed.resolve()
  }
  function line(row) {
    if (row === 'CLEAN') { verified = true; return }
    if (row === 'UPLOAD' && !uploading && !stopping) {
      uploading = true
      report?.('uploading', controller)
      stream.write(bundle.bytes)
      return
    }
    if (stopping && !uploading) return
    const [op, nic, payload] = row.split(' ')
    if (!ports.has(nic)) return fault('监听响应无法识别。')
    if (op === 'ERROR') return fault('监听失败，请检查阵列执行权限、抓包权限和物理口。')
    if (op === 'READY' && uploading && !listening.has(nic)) {
      // READY is the first proof that the binary arrived and passed its
      // checksum. The earlier UPLOAD token is only a request for bytes.
      if (!listening.size) report?.('uploaded', controller)
      listening.add(nic)
      report?.('listen', controller)
      if (listening.size === ports.size) ready.resolve()
    } else if (op === 'END' && stopping && !ended.has(nic)) {
      ended.add(nic)
    } else if (op === 'HIT' && listening.has(nic) && !ended.has(nic) &&
        /^[0-9a-f]{32}$/.test(payload) && payload.startsWith(marker)) {
      const index = parseInt(payload.slice(24), 16)
      if (index < 1 || index > slots) return fault('标记帧序号无效。')
      if (!hits.has(index)) hits.set(index, new Map())
      const peers = hits.get(index)
      const target = ports.get(nic)
      if (!peers.has(target)) report?.('match', controller, index)
      peers.set(target, (peers.get(target) || 0) + 1)
    } else fault('监听提前结束或结果不完整。')
  }
  function opened(err, channel) {
    if (err) return lost()
    stream = channel
    stream.on('error', () => fault('SSH 通道异常。'))
    stream.stderr?.resume()
    stream.on('data', data => {
      pending += data.toString('utf8')
      const lines = pending.split('\n')
      pending = lines.pop()
      if (pending.length > 256) { pending = ''; fault('监听响应超出限制。') }
      for (const value of lines) line(value.trim())
    })
    stream.on('close', code => {
      if (!stopping || code !== 0 || ended.size !== ports.size || !verified) {
        fault(remoteErrors[code] || '监听或清理回执不完整。', code === 124 ? 504 : 502)
      }
      settle()
    })
    if (stopping || finished) stream.end()
  }
  client.once('close', lost)
  try { client.exec(cmd, opened) } catch { lost() }
  return {
    ready: ready.promise, hits, label, controller,
    get verified() { return verified && finished },
    get error() { return error },
    async stop(commit) {
      stopping = true
      if (finished) return
      // Do not inherit the caller's aborted signal here. Drain the last hits
      // and wait for process reaping and the directory removal acknowledgement.
      const timer = setTimeout(() => {
        fault('清理回读超时。', 504)
        stream?.close()
        settle()
      }, 6000)
      try {
        stream?.end(commit ? 'FINISH\n' : undefined)
        await closed.promise
      } finally { clearTimeout(timer) }
    },
  }
}

function measurement(a, index, receivers) {
  const matches = receivers.flatMap(r => [...(r.hits.get(index) || [])])
  const row = { a, method: 'tcpdump' }
  if (!matches.length) return { ...row, reason: '阵列未收到本轮标记帧。' }
  if (matches.length > 1) return { ...row, reason: '多个阵列口收到同一标记，请核对是否直连。' }
  const [[target, hits]] = matches
  if (hits > 3) return { ...row, reason: '收到重复标记帧，请检查网络。' }
  return { ...row, b: target.b, hits }
}

export async function captureLinks({ groups, sources, signal, send, progress }) {
  const abort = new AbortController()
  const clock = AbortSignal.timeout(75000)
  const active = AbortSignal.any([signal, clock, abort.signal])
  const receivers = []
  const skipped = new Map()
  const observed = new Set()
  const ports = groups.reduce((n, group) => n + group.targets.length, 0)
  let uploads = 0, listening = 0, cleaning = false
  function report(stage, controller, index) {
    if (cleaning) return
    if (stage === 'uploading') progress('upload', controller + ' · 开始上传临时 tcpdump', uploads, groups.length)
    if (stage === 'uploaded') progress('upload', controller + ' · 临时工具已通过校验', ++uploads, groups.length)
    if (stage === 'listen') progress(stage, controller + ' · 物理口监听就绪', ++listening, ports)
    if (stage === 'match') {
      // A single hit is not proof of a unique peer. Use the final measurement
      // only after all channels have drained and acknowledged cleanup.
      observed.add(index)
      progress(stage, controller + ' · 收到主机口 ' + index + ' 的标记，待核对', observed.size, sources.length)
    }
  }
  let error
  try {
    const script = (await readFile(new URL('./tcpdump-receiver.sh', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
    const marker = randomBytes(12).toString('hex')
    const plans = []
    for (const group of groups) {
      progress?.('prepare', group.controller + ' · 核对系统架构和内置工具')
      const platform = await group.exec('uname -sm')
      const bundle = await bundledTcpdump(platform)
      plans.push({ ...group, bundle, cmd: receiverCommand(script, bundle, marker, group.targets) })
    }
    const interrupted = new Promise((_, reject) => {
      active.addEventListener('abort', () => reject(active.reason), { once: true })
    })
    active.throwIfAborted()
    for (const plan of plans) receivers.push(openReceiver(plan, marker, sources.length, abort, progress && report))
    await Promise.race([Promise.all(receivers.map(r => r.ready)), interrupted])
    for (const [i, source] of sources.entries()) {
      active.throwIfAborted()
      try {
        progress?.('match', '主机口 ' + (i + 1) + ' · 核对管理路径并尝试发送标记帧', observed.size, sources.length)
        await send(source.nic, marker + (i + 1).toString(16).padStart(8, '0'), active)
      } catch (e) {
        if (!e.skipPort) throw e
        skipped.set(i, e.message)
        progress?.('match', '主机口 ' + (i + 1) + ' · 跳过发包', observed.size, sources.length)
      }
    }
    await wait(500, undefined, { signal: active })
  } catch (e) {
    error = clock.aborted ? fail('探测超时。', 504) : abort.signal.reason || e
  } finally {
    cleaning = true
    let cleaned = 0
    if (receivers.length) progress?.('cleanup', '停止监听，等待各控删除临时工具', 0, receivers.length)
    await Promise.allSettled(receivers.map(async r => {
      await r.stop(!error)
      if (r.verified) cleaned++
      progress?.('cleanup', r.controller + (r.verified ? ' · 收到清理回执' : ' · 清理待确认'), cleaned, receivers.length)
    }))
  }
  const missing = receivers.filter(r => !r.verified)
  if (!receivers.length) progress?.('cleanup', '未上传临时工具', undefined, undefined, 'not-started')
  else progress?.('cleanup', missing.length ? '远端清理待确认' : '临时工具已清理',
    receivers.length - missing.length, receivers.length, missing.length ? 'unconfirmed' : 'verified')
  error ||= receivers.find(r => r.error)?.error
  if (error || missing.length || signal.aborted) {
    const state = !receivers.length ? '未上传工具' : missing.length
      ? '远端清理待确认（' + missing.map(r => r.label).join('、') + '）' : '临时工具已清理'
    const reason = error?.statusCode ? error.message : signal.aborted ? '探测取消。' : '标记帧探测未完成。'
    throw Object.assign(fail(reason + ' ' + state, error?.statusCode || 502), { probeCleanup: state })
  }
  return { cleanup: 'verified', measurements: sources.map(({ a }, i) => skipped.has(i)
    ? { a, method: 'tcpdump', reason: skipped.get(i) } : measurement(a, i + 1, receivers)) }
}
