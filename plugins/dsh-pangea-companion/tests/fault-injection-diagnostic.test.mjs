import test from 'node:test'
import assert from 'node:assert/strict'
import { createInjectionDiagnostics, sanitizeInjectionError } from '../src/fault-injection-diagnostic.js'

test('session.error survives a false end_turn and retains the nested provider cause', () => {
  const d = createInjectionDiagnostics()
  d.observeEvent({ type: 'prompt', request_id: 'one' })
  d.observeEvent({ type: 'session_update', request_id: 'one', update: {
    sessionUpdate: 'session.error', properties: { error: { code: -32000, data: { message: 'Unable to connect: ConnectionRefused' } } },
  } })
  d.observeEvent({ type: 'turn_end', request_id: 'one', stop_reason: 'completed', protocol_stop_reason: 'end_turn' })
  const result = d.snapshot({ stopReason: 'completed' })
  assert.equal(result.kind, 'connection')
  assert.equal(result.error_code, '-32000')
  assert.match(result.message, /连接失败.*Unable to connect: ConnectionRefused/)
})

test('retains adapter, CLI, diagnostic and outcome session errors without searching turn content', () => {
  for (const inject of [
    d => d.observeEvent({ type: 'error', error: { message: 'rejected' } }),
    d => d.observeEvent({ type: 'session.error', properties: { error: 'rejected' } }),
    d => d.observeDiagnostics({ session: { error: { message: 'rejected' } } }),
    d => d.observeDiagnostics({ errorSummary: 'rejected' }),
    d => d.snapshot({ stopReason: 'completed', session: { error: 'rejected' } }),
  ]) {
    const d = createInjectionDiagnostics()
    inject(d)
    const result = d.snapshot()
    assert.equal(result.kind, 'session_error')
    assert.match(result.message, /rejected/)
  }
  const d = createInjectionDiagnostics()
  d.observeDiagnostics({ errorSummary: 'secondary failure' })
  assert.equal(d.snapshot({ diagnostic: 'primary failure' }).message, 'primary failure')
})

test('captures abnormal process exit, signal and a bounded stderr tail including distinct crash and connection evidence', () => {
  const d = createInjectionDiagnostics()
  d.observeEvent({ type: 'process_exit', exit_code: 2, exit_signal: 'SIGABRT' })
  d.observeDiagnostics({ stderrSummary: 'x'.repeat(6000) + '\nuncaughtException: spawn clangd.exe ENOENT\nConnectionRefused\n', stderrTruncated: true })
  const result = d.snapshot({ stopReason: 'error' })
  assert.equal(result.kind, 'process_exit')
  assert.equal(result.exit_code, 2)
  assert.equal(result.exit_signal, 'SIGABRT')
  assert.match(result.message, /exitCode=2.*SIGABRT.*spawn clangd.exe ENOENT.*ConnectionRefused/)
  assert.ok(result.stderr_tail.length <= 2048)
  assert.equal(result.stderr_truncated, true)
  assert.ok(result.stderr_tail.endsWith('ConnectionRefused'))
})

test('startup errors carry diagnostics, while unqualified host errors remain the caller’s responsibility', () => {
  const d = createInjectionDiagnostics()
  assert.equal(d.snapshot(null, new Error('host validation failed')), null)
  const error = Object.assign(new Error('spawn my-cli ENOENT'), {
    launchStage: 'spawn_process', code: 'ENOENT', stderrSummary: 'api_key="private-value"',
    diagnostics: { processExited: true, exitCode: 1, toolOutput: 'private-code' },
  })
  const result = d.snapshot(null, error)
  assert.equal(result.kind, 'process_exit')
  assert.match(result.message, /exitCode=1.*spawn my-cli ENOENT/)
  assert.equal(result.error_code, 'ENOENT')
  assert.doesNotMatch(JSON.stringify(result), /private-/)
})

test('reports stderr-only session failures without treating ordinary logging as a crash', () => {
  const d = createInjectionDiagnostics()
  d.observeDiagnostics({ processExited: true, exitCode: 0 })
  assert.equal(d.snapshot({ stopReason: 'completed' }), null)
  d.observeDiagnostics({ stderrSummary: 'starting language server' })
  assert.equal(d.snapshot().kind, 'stderr')
  d.observeDiagnostics({ stderrSummary: 'session.error ConnectionRefused' })
  const result = d.snapshot({ stopReason: 'completed' })
  assert.equal(result.kind, 'connection')
  assert.match(result.message, /session.error ConnectionRefused/)
})

test('preserves a fatal line even after the error scrolls out of the tail and excludes echoed ACP payloads', () => {
  const d = createInjectionDiagnostics()
  d.observeDiagnostics({ stderrSummary: 'uncaughtException: spawn clangd.exe ENOENT\n' + 'trace\n'.repeat(800) })
  d.observeDiagnostics({ stderrSummary: 'agent_thought_chunk private-reasoning\ntool_call_update private-code\nprocess terminated', stderrTruncated: true })
  const result = d.snapshot()
  assert.equal(result.kind, 'process_error')
  assert.match(result.message, /spawn clangd.exe ENOENT/)
  assert.equal(result.stderr_tail, 'process terminated')
  assert.doesNotMatch(JSON.stringify(result), /private-/)
})

test('keeps a specific request failure when the worker reports only a generic error', () => {
  const d = createInjectionDiagnostics()
  d.observeEvent({ type: 'error', error: { message: 'Request failed', data: { message: 'ECONNREFUSED' } } })
  d.observeDiagnostics({ errorSummary: 'RPC failed' })
  const result = d.snapshot({ stopReason: 'error' })
  assert.equal(result.kind, 'connection')
  assert.match(result.message, /Request failed.*ECONNREFUSED/)
})

test('ignores replay, unrelated requests, thought text, tools and old cumulative stderr across continuations', () => {
  const d = createInjectionDiagnostics()
  const first = '上一轮 session.error ConnectionRefused\n'
  d.observeEvent({ type: 'prompt', request_id: 'one' })
  d.observeDiagnostics({ stderrSummary: first, stderrBytes: Buffer.byteLength(first) })
  assert.equal(d.snapshot().kind, 'connection')
  d.resetTurn()
  d.observeEvent({ type: 'error', request_id: 'one', error: 'late' })
  d.observeEvent({ type: 'prompt', request_id: 'two' })
  d.observeEvent({ type: 'session.error', replay: true, error: 'history' })
  d.observeEvent({ type: 'error', request_id: 'other', error: 'ignored' })
  for (const sessionUpdate of ['agent_thought_chunk', 'agent_message_chunk', 'tool_call_update']) {
    d.observeEvent({ type: 'session_update', update: { sessionUpdate, content: 'session.error ECONNREFUSED', error: 'private' } })
  }
  d.observeDiagnostics({ stderrSummary: first, stderrBytes: Buffer.byteLength(first), toolOutput: 'private' })
  assert.equal(d.snapshot({ output: 'private' }), null)
  const next = '正常提示'
  d.observeDiagnostics({ stderrSummary: first + next, stderrBytes: Buffer.byteLength(first + next) })
  assert.equal(d.snapshot().stderr_tail, next)
  d.resetTurn({ newWorker: true })
  d.observeDiagnostics({ stderrSummary: first })
  assert.equal(d.snapshot().kind, 'connection')
})

test('redacts secrets and terminal escape sequences before clipping any field', () => {
  const secret = '\x1b[31mAuthorization: Bearer private-auth\x1b[0m\napi_key="private-key" password=private-password access_token=private-token https://user:private-url@server/path?token=private-query\nCookie: id=private-id; session=private-session\nAuthorization: Custom private-custom'
  const d = createInjectionDiagnostics()
  d.observeDiagnostics({ stderrSummary: secret, errorSummary: secret, errorCode: secret })
  assert.doesNotMatch(JSON.stringify(d.snapshot({ diagnostic: secret })), /private-|\\u001b/)
  const text = sanitizeInjectionError('error token=' + 'private-'.repeat(2000) + ' ' + 'x'.repeat(6000) + ' tail')
  assert.ok(text.length <= 4096)
  assert.ok(text.endsWith('tail'))
  assert.doesNotMatch(text, /private-/)
})
