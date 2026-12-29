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

// The 16-byte payload carries a random 96-bit marker and the source index.
// In mixed mode the top byte of the index distinguishes the three copies.
function markerFilter(marker) {
  return marker.match(/.{8}/g).map((part, i) => 'ether[' + (14 + i * 4) + ':4] = 0x' + part).join(' and ')
}

function receiverCommand(script, bundle, marker, targets, nearMarker) {
  const nics = targets.map(t => t.nic)
  if (!nics.length || new Set(nics).size !== nics.length ||
      nics.some(n => typeof n !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/.test(n))) {
    throw fail('阵列物理网卡名无效或不唯一，请重新采集。', 409)
  }
  // tcpdump -x strips the Ethernet header. Bind each destination to its own
  // marker in the filter, while both values are still available together.
  const filter = nearMarker
    ? 'ether proto 0x88b5 and ((ether broadcast and ' + markerFilter(marker) +
      ') or (ether dst 01:80:c2:00:00:0e and ' + markerFilter(nearMarker) + '))'
    : 'ether broadcast and ether proto 0x88b5 and ' + markerFilter(marker)
  const args = [script, 'pangea-link', bundle.bytes.length, bundle.sha, marker, filter,
    ...(nearMarker ? ['--mixed', nearMarker] : []), ...nics]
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
function openReceiver({ client, label, targets, cmd, bundle, controller, details, nearMarker }, marker, slots, abort, report) {
  const ready = Promise.withResolvers()
  const closed = Promise.withResolvers()
  const ports = new Map(targets.map(t => [t.nic, t]))
  const listening = new Set(), ended = new Set()
  const hits = new Map(), sourceCounts = new Map()
  let stream, stopping = false, finished = false, verified = false, uploading = false
  let pending = '', error, uploaded = false
  const uploadedAck = () => {
    if (!uploaded) report?.('uploaded', controller, details)
    uploaded = true
  }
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
      report?.('uploading', controller, details)
      try { stream.write(bundle.bytes) } catch { fault('临时工具上传通道异常。') }
      return
    }
    if (row === 'UPLOADED' && uploading && !uploaded) return uploadedAck()
    if (stopping && !uploading) return
    const [op, nic, payload, extra] = row.split(' ')
    if (!ports.has(nic)) return fault('监听响应无法识别。')
    if (op === 'ERROR') return fault('监听失败，请检查阵列执行权限、抓包权限和物理口。')
    if (op === 'READY' && uploading && !listening.has(nic)) {
      // Older receivers first acknowledge successful upload via READY.
      uploadedAck()
      listening.add(nic)
      report?.('listening', controller, { ...details, portIndex: ports.get(nic).portIndex })
      if (listening.size === ports.size) ready.resolve()
    } else if (op === 'END' && stopping && !ended.has(nic)) {
      ended.add(nic)
    } else if (op === 'HIT' && listening.has(nic) && !ended.has(nic) && extra === undefined &&
        /^[0-9a-f]{32}$/.test(payload)) {
      const near = nearMarker && payload.startsWith(nearMarker)
      if (!near && !payload.startsWith(marker)) return fault('监听标记与本轮不符。')
      const index = parseInt(payload.slice(nearMarker ? 26 : 24), 16)
      const seq = nearMarker ? parseInt(payload.slice(24, 26), 16) : 0
      if (index < 1 || index > slots || seq > 2) return fault('标记帧序号无效。')
      if (!hits.has(index)) hits.set(index, new Map())
      const peers = hits.get(index)
      const target = ports.get(nic)
      if (!peers.has(target)) {
        peers.set(target, { count: 0, mask: 0, nearCount: 0, nearMask: 0 })
        // Even one frame from another source contradicts a dedicated cable.
        // Keep this evidence before dropping incomplete measurements.
        sourceCounts.set(target, (sourceCounts.get(target) || 0) + 1)
      }
      const receipt = peers.get(target)
      if (!(near ? receipt.nearCount : receipt.count)) report?.('hit', controller, { ...details, portIndex: target.portIndex }, index, near)
      if (near) {
        receipt.nearCount++
        receipt.nearMask |= 1 << seq
      } else {
        receipt.count++
        receipt.mask |= 1 << seq
      }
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
    ready: ready.promise, hits, sourceCounts, label, controller, details,
    get verified() { return verified && finished },
    get error() { return error },
    async stop(commit) {
      stopping = true
      if (finished) return
      // Do not inherit the caller's aborted signal here. Drain the last hits
      // and wait for process reaping and the directory removal acknowledgement.
      const timer = setTimeout(() => {
        fault('清理回读超时。', 504)
        try { stream?.close() } catch { /* unconfirmed */ }
        settle()
      }, 6000)
      try {
        try { stream?.end(commit ? 'FINISH\n' : undefined) } catch { lost() }
        await closed.promise
      } finally { clearTimeout(timer) }
    },
  }
}

function measurement(a, index, receivers, mixed) {
  const matches = receivers.flatMap(r => [...(r.hits.get(index) || [])])
  const row = { a, method: 'tcpdump' }
  if (!matches.length) return { ...row, reason: '阵列未收到本轮标记帧。' }
  if (matches.length > 1) return { ...row, conflict: true, reason: mixed
    ? '两类标记涉及多个阵列口，无法确认直连。' : '多个阵列口收到同一标记，请核对是否直连。' }
  const [[target, { count: hits, mask, nearCount: nearHits, nearMask }]] = matches
  if (hits > 3 || nearHits > 3) return { ...row, reason: '收到重复标记帧，请检查网络。' }
  if (mixed) {
    if (!nearHits) return { ...row, reason: '仅收到广播，最近桥组播可能被过滤，无法确认直连。' }
    if (!hits) return { ...row, reason: '仅收到最近桥组播，缺少广播，无法确认直连。' }
    // Both sequences must include frame numbers 0, 1 and 2 exactly once.
    if (mask !== 7 || nearMask !== 7) return { ...row, reason: '标记帧丢失或重复，无法确认直连。' }
  }
  if (receivers.some(r => r.sourceCounts.get(target) > 1)) {
    return { ...row, conflict: true, reason: '同一阵列口收到多个主机口的标记，无法确认直连。' }
  }
  return { ...row, b: target.b, hits, ...(mixed && { nearHits }) }
}

export async function captureLinks({ groups, sources, signal, send, progress, mixed = false, coverage, beforeUpload }) {
  if (!groups?.length || groups.some(g => !g.targets?.length) || !sources?.length) throw fail('缺少已确认的发包口或监听口。', 409)
  if (typeof mixed !== 'boolean' || (mixed && sources.length > 0xffffff)) throw fail('混合组网探测参数无效。', 400)
  const abort = new AbortController()
  const clock = AbortSignal.timeout(75000)
  const active = AbortSignal.any([signal, clock, abort.signal])
  const receivers = []
  const skipped = new Map()
  const observed = new Set()
  const ports = groups.reduce((n, group) => n + group.targets.length, 0)
  let uploads = 0, listening = 0, cleaning = false
  // Packet serials are dense even if preflight skipped some requested ports.
  // Expose only the original request position to the progress consumer.
  function match(index, message, info, prefix = '') {
    const sourceIndex = sources[index - 1].sourceIndex ?? index
    progress?.('match', prefix + '主机口 ' + sourceIndex + message, observed.size, sources.length, undefined, sourceIndex, info)
  }
  function report(code, controller, details, index, near) {
    if (cleaning && code !== 'hit') return
    const info = { ...details, code }
    const port = info.portIndex ? ' · 端口 ' + info.portIndex : ''
    if (code === 'uploading') progress('upload', controller + ' · 开始上传临时 tcpdump', uploads, groups.length, undefined, undefined, info)
    if (code === 'uploaded') progress('upload', controller + ' · 临时工具已通过校验', ++uploads, groups.length, undefined, undefined, info)
    if (code === 'listening') progress('listen', controller + port + ' · 物理口监听就绪', ++listening, ports, undefined, undefined, info)
    if (code === 'hit') {
      // A single hit is not proof of a unique peer. Use the final measurement
      // only after all channels have drained and acknowledged cleanup.
      observed.add(index)
      const kind = mixed ? (near ? '最近桥组播' : '广播') : ''
      match(index, ' 的' + kind + '标记，待核对', info, controller + port + ' · 收到')
    }
  }
  let error
  try {
    const script = (await readFile(new URL('./tcpdump-receiver.sh', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
    const marker = randomBytes(12).toString('hex')
    const nearMarker = mixed ? randomBytes(12).toString('hex') : ''
    if (marker === nearMarker) throw fail('两类标记重复，已停止探测。')
    const plans = []
    for (const group of groups) {
      progress?.('prepare', group.controller + ' · 核对系统架构和内置工具')
      const platform = await group.exec('uname -sm')
      const bundle = await bundledTcpdump(platform)
      plans.push({ ...group, bundle, nearMarker, cmd: receiverCommand(script, bundle, marker, group.targets, nearMarker) })
    }
    await beforeUpload?.()
    const interrupted = new Promise((_, reject) => {
      active.addEventListener('abort', () => reject(active.reason), { once: true })
    })
    active.throwIfAborted()
    for (const plan of plans) {
      if (active.aborted) break
      receivers.push(openReceiver(plan, marker, sources.length, abort, progress && report))
    }
    await Promise.race([Promise.all(receivers.map(r => r.ready)), interrupted])
    active.throwIfAborted()
    if (coverage) {
      coverage.listening = ports
      progress?.('listen', '已监听 ' + ports + ' 口' + (coverage.complete ? '' : ' · 范围不完整，仅作候选'),
        ports, ports, undefined, undefined, { code: 'coverage', listening: ports, expected: coverage.expected })
    }
    for (const [i, source] of sources.entries()) {
      active.throwIfAborted()
      try {
        const frames = mixed ? '广播和最近桥组播各 3 帧' : '标记帧'
        match(i + 1, ' · 核对管理路径并尝试发送' + frames, { code: 'sending' })
        const suffix = (i + 1).toString(16).padStart(8, '0')
        if (mixed) await send(source.nic, marker + suffix, active, nearMarker + suffix)
        else await send(source.nic, marker + suffix, active)
        match(i + 1, ' · 已发送' + (mixed ? frames : ' 3 帧'), { code: 'sent', frames: mixed ? 6 : 3 })
      } catch (e) {
        if (!e.skipPort) throw e
        skipped.set(i, e.message)
        match(i + 1, ' · 跳过发包', { code: 'skipped' })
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
      progress?.('cleanup', r.controller + (r.verified ? ' · 收到清理回执' : ' · 清理待确认'), cleaned, receivers.length,
        undefined, undefined, { ...r.details, code: r.verified ? 'cleaned' : 'unconfirmed' })
    }))
  }
  const missing = receivers.filter(r => !r.verified)
  error ||= receivers.find(r => r.error)?.error
  if (!error && !missing.length && !signal.aborted) {
    for (let i = 0; i < sources.length; i++) {
      if (skipped.has(i)) continue
      const hitPorts = receivers.reduce((total, r) => total + (r.hits.get(i + 1)?.size || 0), 0)
      const code = hitPorts === 0 ? 'zero' : hitPorts === 1 ? 'unique' : 'multiple'
      match(i + 1, ' · 当前监听范围内命中 ' + hitPorts + ' 口', { code, hitPorts })
    }
  }
  if (!receivers.length) progress?.('cleanup', '未上传临时工具', undefined, undefined, 'not-started')
  else progress?.('cleanup', missing.length ? '远端清理待确认' : '临时工具已清理',
    receivers.length - missing.length, receivers.length, missing.length ? 'unconfirmed' : 'verified')
  if (error || missing.length || signal.aborted) {
    const state = !receivers.length ? '未上传工具' : missing.length
      ? '远端清理待确认（' + missing.map(r => r.label).join('、') + '）' : '临时工具已清理'
    const reason = error?.statusCode ? error.message : signal.aborted ? '探测取消。' : '标记帧探测未完成。'
    throw Object.assign(fail(reason + ' ' + state, error?.statusCode || 502), { probeCleanup: state })
  }
  return { cleanup: 'verified', measurements: sources.map(({ a }, i) => skipped.has(i)
    ? { a, method: 'tcpdump', reason: skipped.get(i) } : measurement(a, i + 1, receivers, mixed)) }
}
