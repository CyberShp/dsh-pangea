import { stripVTControlCharacters } from 'node:util'
import { diagnosticText } from './launch-log.js'

const CONNECTION = /Connection\s*Refused|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|unable to connect|failed to connect|连接被拒绝/i
const FATAL = /uncaughtException|uncaught exception|fatal error|spawn .+? ENOENT/i
const STDERR_LIMIT = 2048

// Redact before truncating. Cutting a key/value pair first can expose its value.
function redact(text) {
  if (typeof text !== 'string') return ''
  const clean = stripVTControlCharacters(text)
    .replace(/\b(?:authorization|cookie)[ \t]*:[^\r\n]*/gi, '[redacted]')
    .replace(/((?:authorization|api[_-]?key|(?:access[_-]?|refresh[_-]?)?token|password|secret|cookie)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;]+)/gi, '$1[redacted]')
    .replace(/\bsk-[a-zA-Z0-9_-]{12,}/g, '[redacted]')
  return diagnosticText(clean, Infinity).trim()
}

export function sanitizeInjectionError(text) {
  const clean = redact(text)
  return clean.length > 4096 ? clean.slice(0, 2047) + '…' + clean.slice(-2048) : clean
}

function errorText(value) {
  if (typeof value === 'string') return sanitizeInjectionError(value)
  const message = sanitizeInjectionError(value?.message)
  const nested = sanitizeInjectionError(value?.data?.message)
  if (message && nested && !message.includes(nested)) return sanitizeInjectionError(message + '；' + nested)
  return message || nested || sanitizeInjectionError(value?.name)
}

function excerpt(line, pattern) {
  const match = line.search(pattern)
  if (match < 0) return null
  const start = Math.max(0, match - 128)
  return line.slice(start, start + 512)
}

// Each worker retains a cumulative stderr ring across prompts. Keep the byte
// offset at the turn boundary so a previous failure cannot poison a repair.
export function createInjectionDiagnostics() {
  let evidence = {}, requestId, previousRequestId
  let stderrOffset = 0, stderrEnd = 0
  let stderrErrors = {}

  function resetTurn({ newWorker = false } = {}) {
    previousRequestId = requestId
    requestId = undefined
    evidence = {}
    stderrErrors = {}
    if (newWorker) stderrEnd = 0
    stderrOffset = stderrEnd
  }

  function collect(source, failure) {
    if (!source || source.replay) return
    const code = source.exitCode ?? source.exit_code
    const signal = source.exitSignal ?? source.exit_signal
    if (Number.isInteger(code)) evidence.exit_code = code
    if (signal) evidence.exit_signal = sanitizeInjectionError(signal).slice(0, 64)
    if (source.processExited || source.type === 'process_exit') evidence.process_exited = true

    const sessionError = source.session?.error ?? source.sessionError ?? source['session.error']
    const cause = sessionError ?? failure ?? source.error
    const detail = errorText(cause) || errorText(source.errorSummary)
    if (detail && (cause || !evidence.session_error)) evidence.session_error = detail
    if (source.launchStage) evidence.launch_stage = sanitizeInjectionError(source.launchStage).slice(0, 64)
    const errorCode = cause?.code ?? source.errorCode
    if (typeof errorCode === 'string' || Number.isInteger(errorCode)) evidence.error_code = sanitizeInjectionError(String(errorCode)).slice(0, 128)

    if (typeof source.stderrSummary !== 'string' || !source.stderrSummary) return
    const bytes = Buffer.from(source.stderrSummary)
    stderrEnd = Number.isSafeInteger(source.stderrBytes) ? source.stderrBytes : bytes.length
    const start = stderrEnd >= stderrOffset ? Math.max(0, bytes.length - (stderrEnd - stderrOffset)) : 0
    const tail = redact(bytes.subarray(start).toString('utf8').split(/\r?\n/)
      .filter(line => !/agent_(?:thought|message)_chunk|tool_call(?:_update)?|toolOutput|rawInput|rawOutput/i.test(line))
      .join('\n'))
    if (tail) {
      // Keep a short cause even if a stack trace later pushes it out of the tail.
      for (const line of tail.split('\n')) {
        stderrErrors.fatal = excerpt(line, FATAL) ?? stderrErrors.fatal
        stderrErrors.connection = excerpt(line, CONNECTION) ?? stderrErrors.connection
        stderrErrors.session = excerpt(line, /session\.error/i) ?? stderrErrors.session
      }
      evidence.stderr_tail = tail.slice(-STDERR_LIMIT)
      evidence.stderr_truncated = Boolean(source.stderrTruncated || tail.length > STDERR_LIMIT)
    }
  }

  function observeEvent(event) {
    if (!event || event.replay) return
    if (event.type === 'prompt' || event.type === 'turn_start') {
      if (event.request_id) requestId = event.request_id
      return
    }
    if (event.request_id && (event.request_id === previousRequestId || (requestId && event.request_id !== requestId))) return
    // Only protocol envelopes are evidence. Never search model text, tool
    // arguments, failed shell commands or replayed history for error strings.
    const envelope = event.type === 'session_update' ? event.update : event
    const type = envelope?.sessionUpdate ?? envelope?.type
    if (type === 'process_exit' || type === 'turn_end') collect(envelope)
    if (type === 'error' || type === 'session.error' || type === 'session_error') {
      collect(envelope, envelope.error ?? envelope.properties?.error ?? envelope)
    }
  }

  function snapshot(outcome, error) {
    collect(outcome?.diagnostics)
    if (typeof outcome?.diagnostic === 'object') collect(outcome.diagnostic)
    collect(outcome)
    collect(error?.diagnostics)
    collect(error, error?.launchStage ? error : undefined)
    const primary = errorText(outcome?.diagnostic)
    const { exit_code: exit, exit_signal: signal, stderr_tail: stderr = '' } = evidence
    const cause = primary || evidence.session_error || evidence.error_code
    const { fatal, connection, session } = stderrErrors
    const details = [...new Set([cause, fatal, connection, session].filter(Boolean))]
    const result = (kind, title) => ({
      ...evidence, kind, message: sanitizeInjectionError([title, ...details].filter(Boolean).join('；')),
    })
    if (signal || (exit != null && exit !== 0) || (evidence.process_exited && exit == null)) {
      const status = [exit != null && `exitCode=${exit}`, signal && `signal=${signal}`].filter(Boolean).join(', ')
      return result('process_exit', '执行器进程已退出' + (status ? `（${status}）` : ''))
    }
    if (evidence.launch_stage === 'spawn_process') return result('process_error', '执行器进程启动失败')
    if (fatal || FATAL.test(cause)) return result('process_error', '执行器进程异常')
    if (connection || CONNECTION.test(cause) || CONNECTION.test(evidence.error_code)) return result('connection', '执行器连接失败')
    if (primary) return result('session_error', '')
    if (cause || session) return result('session_error', '执行器会话异常')
    // Informational stderr alone is not proof of an execution failure.
    return stderr ? result('stderr', '执行器有标准错误输出') : null
  }

  return { observeEvent, observeDiagnostics: collect, snapshot, resetTurn }
}
