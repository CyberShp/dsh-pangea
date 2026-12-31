import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFile, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { promisify } from 'node:util'
import { buildVerificationPrompt, CLI_PATH, gatewayCliHelp } from '../src/live-execution-prompt.js'
import { publishWorkPlan, readWorkPlan } from '../src/live-work-plan.js'

const key = 'run/C-1#variant-1'
const other = 'run/C-1#variant-2'
const step = { step: 2, title: '检查业务', commands: ['inspect'], parameters: ['从第一步取得编号'], sources: ['doc.md#L18'], excerpt: '查询任务完成数', criteria: '回读当前任务' }
const plan = { case_key: key, kind: 'plan', summary: '检查当前任务', business: [{ name: '示例', mode: '只读', objects: ['主机', '任务'] }], steps: [step] }

async function setup(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'work plan '))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const scratch = path.join(dir, 'scratch')
  await mkdir(scratch)
  const targets = [key, other].map(target_key => ({ target_key, steps: ['准备', '检查业务'] }))
  const id = path.basename(dir)
  await writeFile(path.join(scratch, 'input.json'), JSON.stringify({ mode: 'case', verify_id: id, targets }))
  const config = path.join(scratch, '.gateway.json')
  const journal = path.join(scratch, 'work-plan.jsonl')
  const transcript = path.join(dir, 'ssh-transcript.jsonl')
  const cfg = { work_plan: true, session_id: id, token: 'DO-NOT-LEAK', url: 'http://127.0.0.1:1' }
  await writeFile(config, JSON.stringify(cfg))
  return { config, scratch, transcript, journal, targets, id, cfg }
}

test('plan, scoped retry, actual evidence and blockage survive worker exit without a result', async t => {
  const { config, targets, journal, transcript, id } = await setup(t)
  const post = e => publishWorkPlan(e, config)
  assert.deepEqual(await readWorkPlan(config, targets), [])
  await post(plan)
  const rows = [127, 0, 0, 0].map((exit_code, i) => ({
    session_id: id, phase: 'worker', seq: i + 1, step: 2,
    command_id: 'c' + (i + 1), case_key: i === 3 ? other : key, exit_code,
  }))
  await writeFile(transcript, rows.map(r => JSON.stringify(r) + '\n').join(''))
  const retry = { kind: 'retry', case_key: key, step: 2, command_ids: ['c1', 'c2'], reason: '原工具不可用，回读未生效，按用例允许的方式替换', steps: [{ ...step, commands: ['alternate'] }] }
  await post(retry)
  await post({ kind: 'evidence', case_key: key, step: 2, command_ids: ['c3'], reason: '业务已运行' })
  await post({ kind: 'blocked', case_key: other, step: 1, reason: '未提供本版本资料' })
  await assert.rejects(post({ ...plan, case_key: 'run/C-1' }), /target_key/)
  await assert.rejects(post({ ...plan, steps: [{ ...step, step: 3 }] }), /step/)
  for (const command_ids of [['c1'], ['c1', 'c1'], ['c1', 'missing'], ['c2', 'c1'], ['c1', 'c4']]) {
    await assert.rejects(post({ ...retry, command_ids }), /回执/)
  }
  await assert.rejects(post({ ...retry, step: 1 }), /当前步骤/)
  await assert.rejects(post({ kind: 'evidence', case_key: key, step: 1, command_ids: ['c3'], reason: '错引其他步骤' }), /回执/)
  await rm(config)
  await appendFile(journal, '{"broken":')
  const events = await readWorkPlan(config, targets, rows)
  assert.deepEqual(events.map(({ at, ...entry }) => entry), [plan, retry,
    { kind: 'evidence', case_key: key, step: 2, command_ids: ['c3'], reason: '业务已运行' },
    { kind: 'blocked', case_key: other, step: 1, reason: '未提供本版本资料' }])
  assert.deepEqual((await readWorkPlan(config, targets, [])).map(row => row.kind), ['plan', 'blocked'])
  assert.deepEqual((await readWorkPlan(config, [targets[1]], rows)).map(row => row.case_key), [other])
})

test('普通诊断选项和 CHAP 错误码保留在计划中，凭据实值仍隐藏', async t => {
  const {config, targets} = await setup(t)
  const commands = ['journalctl -u iscsid', 'ss -u -a']
  const summary = 'CHAP 密码校验失败，错误码 17'
  await publishWorkPlan({ ...plan, summary, steps:[{...step, commands:[...commands,'curl -u user:PRIVATE']}] }, config)
  const [saved] = await readWorkPlan(config, targets, [])
  assert.equal(saved.summary, summary)
  assert.deepEqual(saved.steps[0].commands.slice(0, 2), commands)
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE/)
})

test('plans have bounded whitelisted fields, redact before saving and ignore redirected records', async t => {
  const { config, targets, journal, scratch, cfg } = await setup(t)
  const payload = { ...plan, private_field: 'NOT_ALLOWED', summary: cfg.token, steps: [{ ...step, commands: ['tool --password TOPSECRET', 'abc'.repeat(2000)], excerpt: '-----BEGIN OPENSSH PRIVATE KEY-----\nTOPSECRET' }] }
  await publishWorkPlan(payload, config)
  const text = await readFile(journal, 'utf8')
  assert.doesNotMatch(text, /DO-NOT-LEAK|TOPSECRET|NOT_ALLOWED/)
  assert.match(text, /敏感内容已隐藏/)
  assert.ok(JSON.parse(text).steps[0].commands[1].length < 5000)
  await appendFile(journal, JSON.stringify({ ...plan, at: new Date().toISOString(), summary: 'Bearer HIDEME' }) + '\n')
  assert.doesNotMatch(JSON.stringify(await readWorkPlan(config, targets)), /HIDEME/)
  await assert.rejects(publishWorkPlan({ ...plan, summary: 'X'.repeat(100000) }, config), /缩短/)
  await rm(journal)
  await link(path.join(scratch, 'input.json'), journal)
  await assert.rejects(publishWorkPlan(plan, config), /路径/)
  assert.deepEqual(await readWorkPlan(config, targets), [])
})

test('CLI and MCP post to the same journal without gateway I/O, commands send step identity', async t => {
  const { config, cfg, targets } = await setup(t)
  const sent = []
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    sent.push({ route: req.url, ...JSON.parse(data) })
    res.end(JSON.stringify({ command_id: 'd1', running: true, success: true, exit_code: 0 }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  await writeFile(config, JSON.stringify({ ...cfg, url: 'http://127.0.0.1:' + server.address().port }))
  const cli = (...args) => promisify(execFile)(process.execPath, [CLI_PATH, ...args, '--config', config])
  await cli('work-plan', '--json', JSON.stringify(plan))
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../src/live-verification-mcp.mjs'), '--config', config], { timeout: 15000 })
  const exit = once(child, 'close')
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  const invoke = async (name, args) => {
    const packet = name ? { method: 'tools/call', params: { name, arguments: args } } : { method: 'tools/list' }
    child.stdin.write(JSON.stringify({ ...packet, id: ++id, jsonrpc: '2.0' }) + '\n')
    const result = JSON.parse((await lines.next()).value).result
    assert.ok(!result.isError, JSON.stringify(result))
    return result
  }
  assert.ok((await invoke()).tools.find(t => t.name === 'work_plan'))
  await invoke('work_plan', { ...plan, case_key: other, business: [], steps: [
    { step: 1, title: '核对配置', commands: [], sources: [], gap: '缺少本版本资料' },
  ] })
  await invoke('work_plan', { kind: 'blocked', case_key: other, step: 1, command_ids: [], reason: '未下发' })
  assert.equal(sent.length, 0)
  assert.deepEqual((await readWorkPlan(config, targets)).map(row => row.case_key), [key, other, other])
  await invoke('exec', { target: 'host', commands: ['inspect'], case_key: key, step: 2 })
  await invoke('bg_start', { target: 'host', command: 'observe', case_key: key, step: 2 })
  await invoke('bg_read', { job_id: 'bg1', case_key: key, step: 2 })
  await cli('bg-stop', '--job-id', 'bg1', '--case-key', key, '--step', '2')
  await invoke('interactive', { target: 'host', exchanges: [{ expect: 'ready' }], case_key: key, step: 2 })
  assert.deepEqual(sent.map(row => row.route), ['/exec', '/bg-start', '/bg-read', '/bg-stop', '/interactive'])
  assert.ok(sent.every(row => row.case_key === key && row.step === 2))
  child.stdin.end()
  assert.deepEqual(await exit, [0, null])
})

test('only ordinary verification asks the executor for case-local business evidence and conditional retries', () => {
  const prompt = mode => buildVerificationPrompt({ record: { mode }, inputPath: 'input.json', outputPath: 'result.json' })
  assert.match(prompt('case'), /首次调用设备前调用 work_plan.*summary.*business.*sources.*criteria/)
  assert.match(prompt('case'), /用例明确允许纠正.*无在途.*kind="retry".*成功复查/)
  assert.doesNotMatch(prompt('case'), /不单独输出计划/)
  assert.doesNotMatch(prompt('fault_injection'), /work_plan/)
  assert.match(gatewayCliHelp({ configPath: '.gateway.json', ordinary: true }), /work-plan .*--stdin/)
})

test('work_plan checkStep reports valid step range and MCP strips empty optional fields with exact path errors', async t => {
  const { config, targets } = await setup(t)
  await assert.rejects(
    publishWorkPlan({ ...plan, steps: [{ ...step, step: 3 }] }, config),
    /step 必须是当前目标的原步骤序号（1\.\.2）/,
  )
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../src/live-verification-mcp.mjs'), '--config', config], { timeout: 15000 })
  const exit = once(child, 'close')
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  const sendReq = async (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    return JSON.parse((await lines.next()).value).result
  }
  const { tools } = await sendReq('tools/list')
  const wpTool = tools.find(tool => tool.name === 'work_plan')
  assert.ok(wpTool)
  assert.match(wpTool.description, /"kind":"plan"/)
  assert.match(wpTool.description, /gap.*省略|省略.*gap/)

  // Optional null and blank string properties are stripped and accepted
  const okRes = await sendReq('tools/call', {
    name: 'work_plan',
    arguments: {
      case_key: key,
      kind: 'plan',
      summary: '检查当前任务',
      reason: '',
      step: null,
      business: [{ name: '示例', mode: '   ', objects: null }],
      steps: [{ step: 1, title: '核对配置', target: '', excerpt: null, criteria: '  ', gap: '' }],
    },
  })
  assert.equal(okRes.isError, false, okRes.content[0].text)
  const [saved] = await readWorkPlan(config, targets)
  assert.equal(saved.steps[0].gap, undefined)
  assert.equal(saved.steps[0].excerpt, undefined)
  assert.equal(saved.business[0].mode, undefined)

  // Exact field path & concrete reason errors; required fields and array items are NOT stripped
  const callErr = async args => {
    const res = await sendReq('tools/call', { name: 'work_plan', arguments: args })
    assert.equal(res.isError, true)
    return JSON.parse(res.content[0].text).error
  }
  assert.equal(await callErr({ kind: 'plan' }), '参数无效 work_plan：缺少必填字段 case_key')
  assert.equal(await callErr({ case_key: '', kind: 'plan' }), '参数无效 work_plan.case_key：须为非空字符串')
  assert.equal(await callErr({ case_key: key, kind: 'bad' }), '参数无效 work_plan.kind：须为 plan / retry / evidence / blocked')
  assert.equal(await callErr({ case_key: key, kind: 'plan', foo: 1 }), '参数无效 work_plan：未知字段 foo')
  assert.equal(
    await callErr({ case_key: key, kind: 'plan', summary: 'ok', steps: [{ step: 0, title: 't' }] }),
    '参数无效 work_plan.steps[0].step：须为 >= 1 的整数',
  )
  assert.equal(
    await callErr({ case_key: key, kind: 'plan', summary: 'ok', steps: [{ step: 1, title: 't', commands: ['ok', ''] }] }),
    '参数无效 work_plan.steps[0].commands[1]：须为非空字符串',
  )

  child.stdin.end()
  assert.deepEqual(await exit, [0, null])
})

