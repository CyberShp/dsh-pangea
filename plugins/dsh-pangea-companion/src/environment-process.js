import { waitMark } from './verification-motion.js'
const endpoint = '/api/pangea-companion/environments'
const actions = { collect_host: '读取主机网卡', collect_dorado: '读取阵列卡件和端口',
  collect_switch: '读取交换机物理口和邻居', probe_direct: '核对直连端口' }
function key() {
  // Plain HTTP on an intranet may not expose randomUUID.
  const crypto = globalThis.crypto
  if (crypto?.randomUUID) return crypto.randomUUID()
  if (crypto?.getRandomValues) {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
  }
}
const time = () => new Date().toISOString()
const receipts = {
  verified: '收到全部清理回执，临时工具已清理。本轮结果未采用。',
  'not-started': '已确认未上传工具。本轮结果未采用。',
  unconfirmed: '远端清理待确认，本轮结果未采用。',
}

// The operation response is authoritative. A slow or failed progress read
// must never fail a scan or turn a missing cleanup receipt into success.
export async function observeOperation(request, url, options, emit) {
  const input = typeof options?.body === 'string' && url === endpoint && JSON.parse(options.body)
  if (!Object.hasOwn(actions, input?.action)) return request(url, options)
  const progressId = key()
  if (!progressId) return request(url, options)
  options.signal?.throwIfAborted()
  let cursor = 0, timer, polling, recoveryTimer, interrupted = false, cleanupSeen = false
  const stopPoll = () => {
    clearTimeout(timer)
    polling?.abort()
    polling = null
  }
  const receipt = cleanup => {
    stopPoll()
    clearTimeout(recoveryTimer)
    if (!Object.hasOwn(receipts, cleanup)) cleanup = 'unconfirmed'
    emit({ at: time(), stage: 'receipt', cleanup, message: receipts[cleanup] })
  }
  const deliver = progress => {
    if (!Array.isArray(progress?.events)) return
    for (const event of progress.events) {
      if (event.seq > cursor) {
        cursor = event.seq
        if (event.cleanup) cleanupSeen = true
        emit(event)
      }
    }
  }
  const poll = async () => {
    const control = new AbortController()
    polling = control
    const limit = setTimeout(() => control.abort(), 2500)
    try {
      const progress = await request(endpoint, { method: 'POST', signal: control.signal,
        body: JSON.stringify({ action: 'progress', progressId }) })
      if (control !== polling || control.signal.aborted) return
      deliver(progress)
      if (interrupted && ['done', 'error', 'cancelled'].includes(progress?.state)) receipt(progress.cleanup)
    } catch { /* a later poll or the final response carries the same events */ }
    finally {
      clearTimeout(limit)
      if (polling === control) timer = setTimeout(poll, 450)
    }
  }
  emit({ at: time(), stage: 'request', ...(input.action === 'probe_direct' && { method: input.method, mixed: !!input.mixed }),
    message: input.mixed ? '按物理口核对直连与交换机路径' : actions[input.action] })
  timer = setTimeout(poll, 350)
  try {
    const result = await request(url, { ...options, body: JSON.stringify({ ...input, progressId }) })
    deliver(result.progress)
    if (input.action === 'probe_direct' && !cleanupSeen && Object.hasOwn(receipts, result.cleanup)) {
      const cleanup = result.cleanup
      emit({ at: time(), stage: 'cleanup', cleanup, message: cleanup === 'verified' ? '清理已确认'
        : cleanup === 'not-started' ? '本轮未上传工具' : receipts.unconfirmed })
    }
    return result
  } catch (error) {
    deliver(error?.progress)
    if (input.action === 'probe_direct' && input.method === 'tcpdump' && !error?.progress) {
      interrupted = true
      // The capture may still be completing on the remote side after the
      // original HTTP channel is closed. Never reuse its measurements.
      emit({ at: time(), stage: 'interrupted', message: '连接中止，等待远端清理回执。' })
    }
    throw error
  } finally {
    stopPoll()
    if (interrupted) {
      // Do not block cancellation, re-run a probe or inherit the aborted
      // signal. Only poll this operation's ticket for a bounded interval.
      timer = setTimeout(poll, 250)
      recoveryTimer = setTimeout(() => receipt('unconfirmed'), 9000)
    }
  }
}

function advice(event) {
  if (event.code === 'unconfirmed' || event.cleanup === 'unconfirmed') return '请核对该控临时进程和工具是否清除，本轮结果不采用。'
  if (event.code === 'skipped' && event.arrayIndex) return '请核对该控物理口映射和监听条件后复测。'
  if (event.code === 'skipped') return '请核对该口的管理路径和测试范围后复测。'
  if (event.code === 'coverage' && (event.listening < event.expected || event.expected === 0)) return '请检查未覆盖的控制器、端口和网卡名。'
  if (event.code === 'zero') return '请检查接线和监听范围后复测。'
  if (event.code === 'multiple') return '请检查聚合或转发路径，缩小范围后逐口复测。'
  return ''
}

function progressLocation(event) {
  if (event.receiver) return event.socket ? [event.device, event.receiver].filter(Boolean).join(' → ') : event.receiver
  if (!event.arrayIndex && !event.controller) return event.device
  return [event.arrayIndex && '阵列 ' + event.arrayIndex, event.controller && event.controller + ' 控',
    event.portIndex && '端口 ' + event.portIndex].filter(Boolean).join(' · ')
}

function probePhases(log) {
  if (log.label === '收发计数') return [['send', '发包回执'], ['match', '计数核对']]
  const mixed = log.phase === '双标记探测' || log.label === '混合探测'
  if (!mixed && log.phase !== '直连探测' && log.label !== '直连探测') return []
  return [...(mixed ? [['baseline', '交换表初查']] : []),
    ['upload', '上传工具'], ['listen', '监听就绪'], ['send', '发包回执'], ['match', '命中核对'],
    ['cleanup', '清理回执'], ...(mixed ? [['verify', '交叉核对']] : [])]
}

// Match counters on live tcpdump events count sources seen so far, not
// packets sent or completed decisions. A zero-hit result is a reply too.
function phaseStatus(stage, slice, active) {
  const events = slice.filter(e => e.stage === stage)
  const counter = events.findLast(e => e.total > 0)
  let complete = counter && counter.done === counter.total
  let text = counter ? ' ' + counter.done + '/' + counter.total : ''
  const cleanup = slice.findLast(e => e.cleanup)?.cleanup
  if (stage === 'send') {
    const sent = slice.filter(e => e.code === 'sent')
    const skipped = slice.filter(e => e.code === 'skipped' && e.sourceIndex)
    if (sent.length || skipped.length) {
      const frames = sent.reduce((n, e) => n + (e.frames || 0), 0)
      const total = sent.at(-1)?.total
      const confirmed = new Set(sent.map(e => e.sourceIndex)).size
      complete = sent.length && (!total || confirmed === total)
      text = frames ? ' 已发 ' + frames + ' 帧' : sent.length ? ' 已发包' : ''
      if (skipped.length) text += ' · 未发包 ' + skipped.length + ' 口'
      return { state: complete ? 'done' : 'seen', text }
    }
  }
  if (stage === 'match' && events.some(e => e.code && e.code !== 'sent')) {
    const final = events.filter(e => ['unique', 'zero', 'multiple'].includes(e.code))
    const total = counter?.total
    complete = final.length > 0 && (!total || final.length === total)
    text = total ? ' ' + final.length + '/' + total : ''
  }
  if (stage === 'listen') {
    const coverage = events.findLast(e => e.code === 'coverage')
    if (coverage && coverage.listening < coverage.expected) {
      return { state: 'seen', text: ' ' + coverage.listening + '/' + coverage.expected + ' · 范围不完整' }
    }
  }
  if (stage === 'cleanup') complete = cleanup === 'verified'
  const skipped = stage === 'upload' && cleanup === 'not-started'
  const state = complete ? 'done' : events.length ? 'seen' : 'pending'
  return { state, text: text + (skipped ? ' · 未上传' : !active && !complete ? ' · 未确认' : '') }
}

export function createEnvironmentProcess(React, request) {
  const h = React.createElement
  function useProcess() {
    const [log, setLog] = React.useState(null)
    const current = React.useRef(null)
    function begin(label, total) {
      const run = { label, total, index: 0, active: true, events: [], failures: 0 }
      current.current = run
      const update = patch => {
        if (current.current !== run) return
        Object.assign(run, patch)
        setLog({ ...run })
      }
      const append = event => update({
        ...(event.stage === 'interrupted' && { awaitingCleanup: true }),
        ...(event.stage === 'receipt' && { receipt: event, message: event.message, awaitingCleanup: false }),
        events: [...run.events.slice(-299), { at: time(), device: run.device, ...event }],
      })
      update({})
      return {
        phase: (phase, total) => update({ phase, total, index: 0 }),
        step: (index, device, deviceId) => update({ index, device, deviceId }),
        append,
        fail: message => { update({ failures: run.failures + 1 }); append({ stage: 'error', message }) },
        finish: (message, stopped = false) => update({ active: false, message, stopped }),
        request: (url, options) => observeOperation(request, url, options, append),
      }
    }
    const formRequest = React.useCallback(async (url, options) => {
      const data = url === endpoint && typeof options?.body === 'string' && JSON.parse(options.body)
      if (!Object.hasOwn(actions, data?.action)) return request(url, options)
      const run = begin(actions[data.action], 1)
      run.step(1, '')
      try {
        const result = await run.request(url, options)
        run.finish('采集请求已完成')
        return result
      } catch (e) {
        if (!options.signal?.aborted) run.fail(e.message)
        run.finish(options.signal?.aborted ? '采集已停止' : '采集失败', options.signal?.aborted)
        throw e
      }
    }, [])
    return { log, begin, formRequest, dismiss: () => { current.current = null; setLog(null) } }
  }

  function Process({ log, onDismiss, onStop }) {
    const [open, setOpen] = React.useState(false)
    const list = React.useRef(null)
    const follow = React.useRef(true)
    React.useLayoutEffect(() => {
      if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight
    }, [log, open])
    if (!log) return null
    const phases = probePhases(log)
    const slice = log.events.slice(Math.max(0, log.events.findLastIndex(e => e.stage === 'request')))
    const latest = log.events.at(-1)
    const mode = log.awaitingCleanup ? 'stopping' : log.active ? 'working'
      : log.receipt?.cleanup === 'unconfirmed' ? 'waiting' : null
    const badge = log.awaitingCleanup ? '等待远端清理回执…' : log.active ? (log.phase || log.label) + (log.total > 1 ? ' ' + log.index + '/' + log.total : '') : log.message
    return h('div', { className: 'ep-log', 'data-error': !!(log.failures || log.stopped), 'data-busy': log.active || Boolean(log.awaitingCleanup) },
      h('div', { className: 'ep-bar' },
        h('b', { role: 'status' }, waitMark(h, mode), badge),
        h('span', null, log.active ? [log.device, latest?.message].filter(Boolean).join(' · ') :
          log.failures && !log.receipt ? log.events.findLast(r => r.stage === 'error')?.message : ''),
        h('button', { type: 'button', onClick: () => { follow.current = true; setOpen(v => !v) }, 'aria-expanded': open }, open ? '收起过程' : '执行明细'),
        log.active ? onStop && h('button', { type: 'button', onClick: onStop }, log.label === '自动发现' ? '停止发现' : '停止采集')
          : h('button', { type: 'button', onClick: onDismiss, 'aria-label': '关闭执行记录' }, '×')),
      phases.length > 0 && h('div', { className: 'ep-stages' }, phases.map(([stage, label]) => {
        const { state, text } = phaseStatus(stage, slice, log.active)
        return h('span', { key: stage, 'data-status': state, 'data-phase': stage }, label, text)
      })),
      open && h('div', { className: 'ep-list', 'aria-label': '执行明细', ref: list,
        onScroll: e => { const el = e.currentTarget; follow.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 8 } },
        log.events.map((e, i) => {
          const next = advice(e)
          return h('div', { key: i, 'data-stage': e.stage, 'data-code': e.code },
            h('time', { dateTime: e.at }, new Date(e.at).toLocaleTimeString('zh-CN', { hour12: false }),
              Number.isSafeInteger(e.elapsedMs) && h('small', null, '+' + (e.elapsedMs / 1000).toFixed(2) + ' 秒')),
            h('span', null, progressLocation(e)),
            h('span', null, e.message, next && h('small', null, next)))
        })))
  }
  return { useProcess, Process }
}

export const processCss = `
.mt-shell .ep-log { background:#f0f8f7; color:#1c504f; font-size:12px; border-bottom:1px solid #cee7e3; flex:none; min-width:0 }
.mt-shell .ep-log[data-error=true] { color:#924127; background:#fff6ee; border-color:#efdece }
.mt-shell .ep-bar { display:flex; align-items:center; gap:9px; padding:7px 16px; flex-wrap:wrap }
.mt-shell .ep-bar>span { flex:1; min-width:10ch; overflow-wrap:anywhere; max-height:4.5em; overflow:auto }
.mt-shell .ep-log .ep-bar button { padding:4px 7px; min-height:28px; background:transparent; color:inherit; font-size:12px; border:1px solid #859da950; border-radius:6px; cursor:pointer }
.mt-shell .ep-stages { display:flex; flex-wrap:wrap; padding:0 16px 10px; gap:6px }
.mt-shell .ep-stages span { flex:1 1 96px; font-variant-numeric:tabular-nums; border-top:3px solid #c5d6de; padding-top:4px; color:#51677a }
.mt-shell .ep-stages [data-status=seen] { border-color:#bf772e; color:#8f4815 }
.mt-shell .ep-stages [data-status=done] { border-color:#15917c; color:#066454 }
.mt-shell .ep-list { max-height:min(28vh,215px); overflow:auto; overscroll-behavior:contain; background:white; color:#31495f }
.mt-shell .ep-list>div { display:grid; grid-template-columns:62px minmax(64px,17%) 1fr; padding:6px 16px; gap:8px; overflow-wrap:anywhere; border-top:1px solid #e5ebee }
.mt-shell .ep-list time { color:#596f80; font-variant-numeric:tabular-nums }
.mt-shell .ep-list small { display:block; color:#705022; font-size:11px; margin-top:2px }
.mt-shell .ep-list time small { color:#637688 }
.mt-shell .ep-list [data-stage=error] { color:#ad3828 }
`
