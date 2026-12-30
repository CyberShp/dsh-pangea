import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { liveVerificationRouteHandler, LiveVerificationService } from '../src/index.js'
import { truncateOutput } from '../src/live-verification.js'
import { OutputArchive } from '../src/execution/output-archive.js'
import { livePreview, maskedCaseText } from '../src/verification-output-reader.js'

async function fixture(t) {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'output-test-'))
  const id = 'lv-a'
  const service = new LiveVerificationService()
  await service.saveRecord(dataRoot, { id, status: 'running', run_id: 'run-a' })
  const transcript = service.getTranscriptPath(dataRoot, id)
  const dir = path.dirname(transcript)
  const store = new OutputArchive(transcript)
  t.after(async () => {
    await store.close()
    await rm(dataRoot, { recursive: true, force: true })
  })
  const append = row => appendFile(transcript, JSON.stringify({ kind: 'exec', phase: 'worker', ...row }) + '\n')
  async function request(query, site = 'same-origin') {
    const req = { method: 'GET', url: '/api/pangea-companion/live-verification?view=output&' + query,
      headers: { 'sec-fetch-site': site } }
    const res = { writeHead(code, headers) { this.code = code; this.headers = headers }, end(raw) { this.body = JSON.parse(raw) } }
    await liveVerificationRouteHandler(req, res, service, null, {}, { resolveRoot: async () => dataRoot })
    return res
  }
  const get = async (key, more = '') => {
    const response = await request('verify_id=' + id + '&command_id=' + key + more)
    assert.equal(response.code, 200, JSON.stringify(response.body).slice(0, 300))
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.body.id, id)
    assert.equal(response.body.command_id, key)
    assert.equal(response.body.run_id, 'run-a')
    return response.body
  }
  const full = async (key, field) => {
    let next = 0
    const parts = []
    do {
      const result = await get(key, '&field=' + field + '&offset=' + next)
      assert.equal(result.field, field)
      assert.ok(result.next === null || result.next > next)
      assert.ok(Buffer.byteLength(result.text) <= 65536)
      parts.push(result.text)
      next = result.next
    } while (next !== null)
    return parts.join('')
  }
  return { dataRoot, dir, transcript, append, request, get, full, store }
}

test('单条回执预览只返回请求的字段，保留首尾五行与原始格式，读取不改变任务状态', async t => {
  const { append, get, full, request, dir } = await fixture(t)
  const lines = Array.from({ length: 12 }, (_, i) => 'line ' + i + '\t测试')
  const stdout = lines.join('\r\n') + '\r\n'
  const command = 'printf "%s" \\\r\n' + '中文'.repeat(800) + '\n'
  await append({ command_id: 'cmd-1', command, stdout, stderr: 'warning', prompt: 'private-context' })
  await append({ command_id: 'cmd-2', stdout: 'unrelated' })
  const result = await get('cmd-1')
  assert.deepEqual(result.more, { command: true, stdout: true, stderr: false, body: false })
  assert.equal(result.partial, false)
  assert.equal(result.stdout, [...lines.slice(0, 5), '…', ...lines.slice(-5)].join('\n'))
  assert.equal(result.stderr, 'warning')
  assert.equal(result.body, '')
  assert.ok(result.command.length <= 721)
  assert.doesNotMatch(JSON.stringify(result), /private-context|unrelated/)
  assert.equal(await full('cmd-1', 'command'), command)
  assert.equal(await full('cmd-1', 'stdout'), stdout)
  assert.equal(JSON.parse(await readFile(path.join(dir, 'record.json'))).status, 'running')
  assert.equal((await request('verify_id=lv-a&command_id=cmd-1&field=command&offset=999999999')).code, 400)
})

test('多页回显按字节读取，UTF-8 不拆分，展开可还原超过传输上限的原文，预览有界', async t => {
  const { append, get, full, store } = await fixture(t)
  const stdout = '开头' + 'x'.repeat(65529) + '🧪' + '业务通过☑'.repeat(190000) + '尾部'
  const stderr = '问题\n'.repeat(5100) + '错误码'
  const result = { stdout, stderr }
  const row = { session_id: 'lv-a', command_id: 'cmd-7', stdout: truncateOutput(stdout.slice(-2000000)), stderr: truncateOutput(stderr) }
  const sink = store.capture()
  const buf = Buffer.from(stdout)
  sink('stdout', buf.subarray(0, 65536))
  sink('stdout', buf.subarray(65536))
  sink('stderr', Buffer.from(stderr))
  await store.save(row, result, sink)
  await append(row)
  const preview = await get('cmd-7')
  assert.equal(preview.partial, false)
  assert.equal(preview.more.stdout, true)
  assert.equal(preview.more.stderr, true)
  assert.match(preview.stdout, /^开头.*\n…\n.*尾部$/)
  assert.ok(preview.stdout.length <= 1203)
  assert.equal(await full('cmd-7', 'stdout'), stdout)
  assert.equal(await full('cmd-7', 'stderr'), stderr)
  const body = 'line\n'.repeat(6600) + 'HTTP 层'
  const http = { command_id: 'cmd-8', kind: 'http', path: '/private-url', body: truncateOutput(body) }
  await store.save(http, { body })
  await append(http)
  assert.doesNotMatch(JSON.stringify(await get('cmd-8')), /private-url/)
  assert.equal(await full('cmd-8', 'body'), body)
})

test('旧实录已截断、写入失败与长文件丢失均标注不完整，绝不读取未登记的文件', async t => {
  const { append, dir, get } = await fixture(t)
  await append({ command_id: 'cmd-1', stdout: truncateOutput('a'.repeat(20000)) })
  await append({ command_id: 'cmd-2', stdout: 'snapshot', full_output: { stdout: { state: 'unavailable', bytes: 99 } } })
  await append({ command_id: 'cmd-3', stdout: 'snapshot', full_output: { stdout: { state: 'stored', bytes: 99 } } })
  for (const key of ['cmd-1', 'cmd-2', 'cmd-3']) {
    const preview = await get(key)
    assert.equal(preview.partial, true)
    assert.match(preview.notice, /摘要/)
    assert.equal((await get(key, '&field=stdout')).partial, true)
  }
  await mkdir(path.join(dir, 'output'))
  await writeFile(path.join(dir, 'output/cmd-4.stdout.txt'), 'unregistered')
  await append({ command_id: 'cmd-4', stdout: 'original' })
  assert.equal((await get('cmd-4')).stdout, 'original')
  await append({ command_id: 'cmd-5', stdout: truncateOutput('start'.repeat(2700) + '\ntoken=' + 'sensitive-tail'.repeat(1100) + '\nend') })
  assert.doesNotMatch(JSON.stringify(await get('cmd-5')), /sensitive-tail/)
  assert.doesNotMatch((await get('cmd-5', '&field=stdout')).text, /sensitive-tail/)
})

test('实时、预览、报告和分页保留普通诊断与错误码，同一记录的凭据仍隐藏', async t => {
  const { append, get, full, store } = await fixture(t)
  const diagnostic = 'CHAP 密码校验失败，错误码 17'
  for (const [n, command] of ['journalctl -u iscsid', 'ss -u -a', 'sudo /usr/bin/journalctl -p err -u iscsid.service'].entries()) {
    const stream = livePreview(command)
    stream.append('stdout', 'CHAP 密码')
    stream.append('stdout', '校验失败，错误码 17\npassword=PRIVATE\n')
    assert.equal(stream.read().command, command)
    assert.match(stream.read().stdout, /密码校验失败，错误码 17/)
    assert.doesNotMatch(stream.read().stdout, /PRIVATE/)
    assert.equal(maskedCaseText(command), command)
    assert.equal(maskedCaseText(diagnostic), diagnostic)
    const key = 'diag-' + n
    // Split 密, the first character of the credential label, across two archive pages.
    const stdout = diagnostic + '\n' + 'x'.repeat(65536 - Buffer.byteLength(diagnostic) - 3) + '\n密码：PRIVATE\n' + diagnostic
    const row = { command_id:key, command, stdout:truncateOutput(stdout) }
    await store.save(row, {stdout})
    await append(row)
    const preview = await get(key)
    assert.equal(preview.command, command)
    assert.match(preview.stdout, /错误码 17/)
    assert.doesNotMatch(JSON.stringify(preview), /PRIVATE/)
    assert.equal(await full(key, 'command'), command)
    const all = await full(key, 'stdout')
    assert.doesNotMatch(all, /PRIVATE/)
    assert.ok(all.startsWith(diagnostic) && all.endsWith(diagnostic))
  }
  const prefix = 'x'.repeat(65535 - Buffer.byteLength('CHAP 密码')) + '\n'
  const stdout = prefix + diagnostic + '\n密码：PRIVATE'
  const row = {command_id:'diag-split',command:'ss -u -a',stdout:truncateOutput(stdout)}
  await store.save(row, {stdout})
  await append(row)
  const joined = await full('diag-split','stdout')
  assert.ok(joined.includes(diagnostic))
  assert.doesNotMatch(joined, /PRIVATE/)
  for (const line of ['curl -u user:PRIVATE', 'journalctl -u iscsid; curl -u user:PRIVATE', 'ss -u -a | tool -p PRIVATE',
    diagnostic + '，密码：PRIVATE', 'CHAP 密码校验失败，Authorization: Bearer PRIVATE', '--password authentication failed PRIVATE']) {
    assert.doesNotMatch(maskedCaseText(line), /PRIVATE/)
    assert.doesNotMatch(livePreview(line).read().command, /PRIVATE/)
  }
})

test('预览和所有分页均脱敏，跨页凭据、私钥、交互输入不会出现在响应中', async t => {
  const { append, get, full, store } = await fixture(t)
  const stdout = 'line\n' + 'x'.repeat(65527) + '\npassword=private-value\n' +
    '-----BEGIN OPENSSH PRIVATE KEY-----\n' + 'private-key-text\n'.repeat(7000) + '-----END OPENSSH PRIVATE KEY-----\n' +
    'Authorization: Bearer private-auth\n192.0.2.1 UP\n'
  const row = { command_id: 'cmd-1', command: 'curl -u user:private-login https://example.test', stdout: truncateOutput(stdout) }
  await store.save(row, { stdout })
  await append(row)
  const preview = await get('cmd-1')
  assert.equal(preview.redacted, true)
  assert.doesNotMatch(JSON.stringify(preview), /private-/)
  const text = await full('cmd-1', 'stdout')
  assert.doesNotMatch(text, /private-/)
  assert.match(text, /192\.0\.2\.1 UP/)
  assert.doesNotMatch(await full('cmd-1', 'command'), /private-/)
  await append({ kind: 'interactive', command_id: 'cmd-2', command: 'private-guess', stdout: 'Password:\nprivate-guess\nOK' })
  assert.doesNotMatch(JSON.stringify(await get('cmd-2')), /private-/)
  assert.doesNotMatch(await full('cmd-2', 'stdout'), /private-/)
})

test('拒绝非法参数、跨任务和重复编号，索引覆盖并发读取、追加及历史无换行结尾的实录', async t => {
  const { get, append, request, transcript } = await fixture(t)
  const query = 'verify_id=lv-a&command_id=cmd-1'
  for (const args of ['verify_id=..&command_id=cmd-1', 'verify_id=lv-a&command_id=..%2Ffile',
    'command_id=cmd-1', query + '&field=path', query + '&field=stdout&offset=-1', query + '&verify_id=lv-b']) {
    assert.equal((await request(args)).code, 400)
  }
  assert.equal((await request(query, 'cross-site')).code, 403)
  assert.equal((await request(query + '&run_id=another')).code, 409)
  await append({ session_id: 'another', command_id: 'cmd-1', stdout: 'other session' })
  assert.equal((await request(query)).code, 404)
  await append({ command_id: 'cmd-1', stdout: 'right' })
  await appendFile(transcript, JSON.stringify({ command_id: 'cmd-2', stdout: 'end' }))
  const responses = await Promise.all(['cmd-1', 'cmd-2', 'cmd-1', 'cmd-2'].map(key => get(key)))
  assert.deepEqual(responses.map(r => r.stdout), ['right', 'end', 'right', 'end'])
  await appendFile(transcript, '\n')
  await append({ command_id: 'cmd-3', stdout: 'new' })
  assert.equal((await get('cmd-3')).stdout, 'new')
  await append({ command_id: 'cmd-1', stdout: 'duplicate' })
  assert.equal((await request(query)).code, 409)
  await writeFile(transcript, JSON.stringify({ command_id: 'cmd-1', stdout: 'rewritten' }))
  assert.equal((await get('cmd-1')).stdout, 'rewritten')
})

test('拒绝重定向的会话、实录、回显文件与目录，拒绝存储长度与回执不一致', async t => {
  const { dir, request, append, transcript } = await fixture(t)
  const endpoint = 'verify_id=lv-a&command_id=cmd-1'
  await append({ command_id: 'cmd-1', stdout: 'snapshot', full_output: { stdout: { state: 'stored', bytes: 10 } } })
  const output = path.join(dir, 'output')
  const file = path.join(output, 'cmd-1.stdout.txt')
  await mkdir(output)
  await writeFile(file, 'private-outside-file')
  assert.equal((await request(endpoint)).code, 409)
  for (const [name, type] of [[output, 'junction'], [dir, 'junction'], [file, 'file'], [transcript, 'file']]) {
    if (type === 'file' && process.platform === 'win32') continue
    await rename(name, name + '-other')
    await symlink(name + '-other', name, type)
    const response = await request(endpoint)
    assert.equal(response.code, 403)
    assert.doesNotMatch(JSON.stringify(response), /private-outside-file/)
    await rm(name, { recursive: true })
    await rename(name + '-other', name)
  }
})

test('跨窗口敏感标识长行不泄漏尾部，后台读取和交互输出不伪造命令', async t => {
  const { append, get, full, store } = await fixture(t)
  for (const [i, captured] of [
    'token=' + 'never-echo'.repeat(11000),
    '密码：' + 'never-echo'.repeat(11000),
    '-----BEGIN PRIVATE KEY-----\n' + 'never-echo\n'.repeat(9000) + '-----END PRIVATE KEY-----',
  ].entries()) {
    const stdout = 'normal\n'.repeat(1500) + captured + '\neth2 UP'
    const command_id = 'cmd-hidden-' + i
    const row = { command_id, kind: 'bg-read', stdout: truncateOutput(stdout) }
    await store.save(row, { stdout })
    await append(row)
    const preview = await get(command_id)
    assert.equal(preview.command, '')
    assert.equal(preview.redacted, true)
    assert.doesNotMatch(preview.stdout, /never-echo/)
    assert.match(preview.stdout, /eth2 UP/)
    const complete = await full(command_id, 'stdout')
    assert.doesNotMatch(complete, /never-echo/)
    assert.match(complete, /eth2 UP$/)
  }
  await append({ command_id: 'cmd-bg', kind: 'bg-start', command: 'iostat -dx 1 3' })
  await append({ command_id: 'cmd-stop', kind: 'bg-stop', stderr: 'ended' })
  assert.equal((await get('cmd-bg')).command, 'iostat -dx 1 3')
  assert.equal((await get('cmd-stop')).stderr, 'ended')
})
