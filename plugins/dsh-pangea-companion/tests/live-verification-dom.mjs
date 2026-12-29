// Real React DOM, environment & live-verification routes, and local ssh2.Server.
import assert from 'node:assert/strict'
import { sessionControllers } from './fixtures/native-session-controllers.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import ssh2 from 'ssh2'
import { ManualTopologyStore } from '../src/execution/manual-topology.js'
import { EnvironmentStore } from '../src/execution/environment.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { requireAgentModel } from '../src/agent-models.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { FaultInjectionService } from '../src/fault-injection.js'
import { acpSettingsRouteHandler, environmentRouteHandler, manualTopologyRouteHandler, liveVerificationRouteHandler } from '../src/index.js'
import { createLiveVerificationWorkspace } from '../src/live-verification-view.js'

const { Server } = ssh2
const { Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const window = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Event']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = React

const root = await mkdtemp(path.join(os.tmpdir(), 'live-verify-dom-'))
const dataRoot = path.join(root, 'pangea-data')
await mkdir(dataRoot, { recursive: true })
await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# test workspace\n')

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const firstCommand = Promise.withResolvers()
const sshServer = new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
  client.on('authentication', ctx => {
    if (ctx.method === 'password' && ctx.username === 'admin' && ctx.password === 'dom-secret') ctx.accept()
    else ctx.reject()
  })
  client.on('ready', () => client.on('session', acceptSession => {
    const session = acceptSession()
    session.on('exec', async (acceptExec, _reject, info) => {
      const stream = acceptExec()
      if (info.command.includes('multipath -ll dom-vol')) await firstCommand.promise
      if (info.command.includes('PANGEA_PREFLIGHT_OK')) stream.write('PANGEA_PREFLIGHT_OK\n')
      else if (info.command.includes('pidof')) stream.write('5150\n')
      else stream.write('ok\n')
      stream.exit(0)
      stream.end()
    })
  }))
})
await new Promise((resolve, reject) => { sshServer.once('error', reject); sshServer.listen(0, '127.0.0.1', resolve) })
const sshPort = sshServer.address().port

let failModelProbe = false
const runtime = {
  ...sessionControllers(root, () => 'trainer-dom-session-1'),
  pangeaAcp: {
    getProvider: id => {
      if (id === 'pangea-nga') {
        return {
          discoverModels: async () => {
            if (failModelProbe) throw new Error('模拟探活失败')
            return {
              current_model: 'nga/default',
              models: [{ id: 'nga/default', label: 'NGA Default' }, { id: 'nga/fast', label: 'NGA Fast' }],
            }
          },
        }
      }
      if (id === 'pangea-codeagent') {
        return {
          discoverModels: async () => ({
            current_model: 'ca/default',
            models: [{ id: 'ca/default', label: 'CA Default' }],
          }),
        }
      }
      return undefined
    },
  },
}

const envFile = path.join(root, 'environments.json')
const envStore = new EnvironmentStore(envFile)
const topology = new ManualTopologyStore(path.join(root, 'devices.json'))
const ssh = new PangeaSshRuntime(envStore)
let startedRecord = null
let directReceipt
const realFetch = globalThis.fetch.bind(globalThis)
const service = new LiveVerificationService({
  environments: envStore, topology,
  ssh,
  validateModel: options => requireAgentModel(runtime, options),
  runWorker: async ({ record, gatewayUrl, gatewayToken, cliPath, gatewayConfigPath }) => {
    startedRecord = record
    const callGw = async (endpoint, payload) => {
      const r = await realFetch(`${gatewayUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gatewayToken}` },
        body: JSON.stringify(payload),
      })
      return await r.json()
    }
    await callGw('/register-cleanup', { target: 'array', command: 'echo DOM_CLEANUP_OK', description: 'DOM 清理' })
    const business = await promisify(execFile)(process.execPath, [cliPath, 'exec', '--config', gatewayConfigPath, '--target', 'array', '--cmd', 'multipath -ll dom-vol'])
    directReceipt = JSON.parse(business.stdout).command_id
    for (let i = 2; i <= 21; i += 1) {
      await callGw('/exec', { target: 'array', command: `echo probe-step-${i}` })
    }
    return {
      summary: 'DOM 端到端真机核验完成',
      items: [{
        target_key: 'R-CONC-001',
        verdict: 'confirmed',
        hits: 'INJ-001=1',
        evidence_command_ids: ['cmd-0001'],
        observed_behavior: '阵列真机复现并发异常',
        cleanup_verified: true,
        notes: 'DOM 验证通过',
      }],
    }
  },
})

let startPostPayload = null
const fi = new FaultInjectionService()
const confirmationStatuses = []
let detailRead
globalThis.fetch = async (url, options = {}) => {
  const urlStr = String(url)
  if (urlStr.startsWith('/api/pangea-companion/fault-injection')) {
    return new Response(JSON.stringify({ status: 'ok', tasks: [], builds: [] }), { status: 200 })
  }
  const req = Readable.from(options.body ? [options.body] : [])
  req.url = urlStr
  req.method = options.method || 'GET'
  req.headers = { 'sec-fetch-site': 'same-origin' }
  let status = 200
  let body = ''
  const res = {
    writableEnded: false,
    on() {},
    removeListener() {},
    writeHead(code) { status = code },
    end(value) { this.writableEnded = true; body = value },
  }
  if (urlStr.startsWith('/api/pangea-companion/acp-settings')) {
    await acpSettingsRouteHandler(req, res, { read: async () => ({ version: 1, providers: {} }), save: async v => v }, runtime)
  } else if (urlStr.startsWith('/api/pangea-companion/environments')) {
    await environmentRouteHandler(req, res, envStore, ssh, service)
  } else if (urlStr.startsWith('/api/pangea-companion/manual-topology')) {
    await manualTopologyRouteHandler(req, res, topology, service)
  } else if (urlStr.startsWith('/api/pangea-companion/live-verification')) {
    const parsed = req.method === 'POST' && options.body ? JSON.parse(options.body) : null
    if (parsed?.action === 'start') startPostPayload = parsed
    const response = liveVerificationRouteHandler(req, res, service, fi, runtime, { resolveRoot: async () => dataRoot })
    if (req.method === 'GET' && new URL(urlStr, 'http://localhost').searchParams.has('verify_id')) detailRead = response
    await response
    if (parsed?.action === 'confirm') confirmationStatuses.push(status)
    if (req.method === 'GET' && new URL(urlStr, 'http://localhost').searchParams.get('view') === 'expert') {
      const payload = JSON.parse(body)
      payload.verify_engine = {
        ...(payload.verify_engine || {}),
        available: true,
        pack_dir: path.join(dataRoot, 'knowledge-pack'),
        default_knowledge_pack_dir: path.join(dataRoot, 'knowledge-pack'),
        verified_card_count: 3,
        draft_count: 1,
        mismatch_count: 1,
        mcp_command_hint: 'node cli.mjs mcp',
      }
      body = JSON.stringify(payload)
    }
  } else {
    status = 404; body = JSON.stringify({ error: `unexpected url: ${urlStr}` })
  }
  return new Response(body, { status })
}

const container = document.createElement('div')
document.body.append(container)
const renderer = createRoot(container)
const Workspace = createLiveVerificationWorkspace(React)

const until = async predicate => {
  for (let i = 0; i < 360; i += 1) {
    if (predicate()) return
    await act(async () => new Promise(resolve => setTimeout(resolve, 30)))
  }
  assert.ok(predicate(), `timeout waiting for DOM condition:\n${container.textContent}`)
}
const clickButton = async label => {
  const btn = [...container.querySelectorAll('button')].find(node => node.textContent?.includes(label))
  assert.ok(btn, `button not found: ${label}`)
  assert.equal(btn.disabled, false, `button disabled: ${label}`)
  await act(async () => btn.click())
}
const setInputByLabel = async (labelText, value, index = 0) => {
  const labels = [...container.querySelectorAll('label')].filter(l => (l.querySelector('span')?.textContent ?? l.textContent ?? '').includes(labelText))
  const label = labels[index]
  assert.ok(label, `label not found: ${labelText} [${index}]`)
  const control = label.querySelector('input, select, textarea')
  assert.ok(control, `control not found in label: ${labelText}`)
  await setControl(control, value)
}
const setControl = async (control, value) => {
  await act(async () => {
    if (control.type === 'checkbox') {
      if (control.checked !== value) control.click()
      return
    }
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
    control.dispatchEvent(new window.Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
const field = name => container.querySelector(`[aria-label="${name}"]`)
const confirmButton = () => [...container.querySelectorAll('button')].find(b => b.textContent === '确认归档')
const verifyId = 'lv-dom-review'
const business = '读取完成 3 笔，返回内容与基线一致'
const trace = '进入桩点 READ_A 执行分支'
async function seedReview() {
  await fi.save(await fi.directory(dataRoot, 'run', 'fi'), {
    id: 'fi', run_id: 'run', status: 'ready', verification: [], repositories: [],
    case_keys: ['read-A', 'read-B'], result: { profiles: [
      { case_key: 'read-A', point_ids: ['READ_A'] }, { case_key: 'read-B', point_ids: ['READ_B'] },
    ] },
  })
  await service.saveRecord(dataRoot, {
    id: verifyId, name: '核对打桩业务实录', status: 'completed', mode: 'fault_injection',
    run_id: 'run', fault_injection_task_id: 'fi', preflight: { ok: true }, cleanup: { status: 'ok', steps: [] },
    targets: [{ target_key: 'read-A', point_ids: ['READ_A'] }, { target_key: 'read-B', point_ids: ['READ_B'] }],
    draft_verdicts: [
      { target_key: 'read-A', verdict: 'excluded', hits: 'READ_A=0', evidence_command_ids: ['business', 'trace'],
        observed_behavior: '读取符合预期', cleanup_verified: false },
      { target_key: 'read-B', verdict: 'confirmed', hits: 'READ_B=0', evidence_command_ids: ['failure'],
        observed_behavior: '写入计数前进程退出', cleanup_verified: false },
    ],
  })
  const entries = [['business', 'read-A', business], ['trace', 'read-A', trace], ['failure', 'read-B', '进程退出']]
  await writeFile(service.getTranscriptPath(dataRoot, verifyId), entries.map(([command_id, target_key, stdout]) =>
    JSON.stringify({ command_id, session_id: verifyId, target_key, stdout, phase: 'worker', success: true, exit_code: 0 })).join('\n'))
}

try {
  await seedReview()
  // 1. Create an encrypted environment on its own page and test its saved connection.
  await act(async () => renderer.render(React.createElement(Workspace, {
    cwd: root,
    dataRoot,
    standaloneEnvironments: true,
  })))
  assert.ok(container.querySelector('[data-testid="environment-management-workspace"]'))
  assert.equal(container.querySelector('[role=tablist]'), null)
  assert.doesNotMatch(container.textContent, /直连配置|新增直连环境/)
  await clickButton('设备管理')
  const tap = async id => {
    const el = container.querySelector('[data-testid="mt-device-' + id + '"]')
    assert.equal(el?.disabled, false, id)
    await act(async () => el.click())
  }
  await until(() => container.querySelector('[data-testid=mt-device-add]'))
  await tap('add')
  await setControl(field('设备类型'), 'array')
  await setControl(field('设备名称'), '实验室真机 01')
  await clickButton('SSH 自动采集')
  for (const [name, value] of Object.entries({
    '管理地址': '127.0.0.1', 'SSH 端口': String(sshPort), '用户名': 'admin', 'SSH 密码': 'dom-secret',
    '设备系列': 'OceanStor', '阵列固件版本': '3.7.2', '默认进程': 'storage_daemon',
    '测试业务 IP': '192.168.100.21', '测试网口': 'ens2f0', '受保护管理网口': 'mgmt0',
  })) await setControl(field(name + ' 1'), value)
  await tap('save')
  await until(() => container.querySelector('[data-testid=mt-device-edit]'))
  await tap('edit')
  await until(() => field('SSH 密码 1'))
  assert.equal(field('SSH 密码 1').value, '')
  await clickButton('测试连接')
  await until(() => container.textContent.includes('SSH 连接成功'))
  await tap('cancel')
  const rawEnvDisk = await readFile(envFile, 'utf8')
  assert.doesNotMatch(rawEnvDisk, /dom-secret/, 'disk must not store plaintext password')
  const parsedEnvDisk = JSON.parse(rawEnvDisk)
  assert.equal(parsedEnvDisk.environments[0].firmware_version, '3.7.2')
  assert.equal(parsedEnvDisk.environments[0].array.device_series, 'OceanStor')
  assert.deepEqual(parsedEnvDisk.environments[0].array.test_resources.data_ips, ['192.168.100.21'])
  assert.deepEqual(parsedEnvDisk.environments[0].array.test_resources.data_nics, ['ens2f0'])
  assert.deepEqual(parsedEnvDisk.environments[0].array.protected.mgmt_nics, ['mgmt0'])

  // 2. Mount verification without a preset provider, as on Desktop before workbench discovery.
  await act(async () => renderer.render(React.createElement(Workspace, {
    cwd: root, dataRoot, onOpenEnvironment: () => assert.fail('unexpected navigation'),
  })))
  await until(() => container.querySelector('[data-testid="lv-open-trainer-btn"]'))
  assert.doesNotMatch(container.querySelector('.vd-bar').textContent, /环境管理/)
  assert.ok(container.querySelector('[data-testid="lv-open-trainer-btn"]'), 'trainer button must be visible')
  assert.ok(container.querySelector('[data-testid="lv-knowledge-strip"]'), 'dual-layer knowledge pack strip must be visible')
  assert.match(container.textContent, /真机知识专家|双层知识包/)
  await clickButton('真机知识专家')
  await until(() => container.querySelector('[data-testid="lv-trainer-drawer"]') && container.querySelector('[data-testid="lv-trainer-context-pill"]'))
  assert.equal(container.querySelector('[role="alert"]'), null, 'opening trainer drawer must not produce error banner')
  const trainerDrawer = container.querySelector('[data-testid="lv-trainer-drawer"]')
  assert.equal(trainerDrawer.tagName, 'DIALOG')
  assert.equal(trainerDrawer.getAttribute('aria-label'), '真机知识专家')
  const trainerPanel = trainerDrawer.querySelector('.pangea-lv-drawer.pangea-lv-trainer-panel')
  assert.ok(trainerPanel, 'trainer drawer panel must include pangea-lv-trainer-panel')
  const styleText = container.querySelector('style')?.textContent || ''
  assert.match(styleText, /\.pangea-lv-drawer\.pangea-lv-trainer-panel\s*\{\s*width:\s*min\(960px,\s*95vw\);?\s*\}/)
  const trainerFoot = trainerDrawer.querySelector('[data-testid="lv-trainer-foot"]')
  assert.ok(trainerFoot, 'trainer drawer footer must exist')
  const footStyle = window.getComputedStyle(trainerFoot)
  assert.equal(footStyle.display, 'grid')
  assert.match(footStyle.gridTemplateColumns, /minmax\(\s*0\s*,\s*1fr\s*\)/)
  assert.equal(footStyle.justifyContent, 'stretch')
  assert.notEqual(footStyle.justifyContent, 'flex-end')
  const trainerTextarea = trainerFoot.querySelector('textarea')
  assert.ok(trainerTextarea, 'trainer textarea must exist')
  assert.equal(Number(trainerTextarea.rows), 4)
  assert.equal(window.getComputedStyle(trainerTextarea).width, '100%')
  const closeTrainerBtn = [...trainerDrawer.querySelectorAll('button')].find(b => b.textContent?.includes('关闭'))
  assert.ok(closeTrainerBtn, 'trainer close button must exist')
  await act(async () => closeTrainerBtn.click())
  await until(() => !container.querySelector('[data-testid="lv-trainer-drawer"]'))
  await clickButton('新建真机核验')
  await until(() => container.textContent.includes('已确认模型：nga/default'))
  const providerSelect = container.querySelector('[aria-label="核验执行 Agent"]')
  assert.equal(providerSelect.value, 'pangea-nga')
  const openCodeOpt = [...providerSelect.options].find(o => o.value === 'pangea-opencode')
  assert.equal(openCodeOpt?.disabled, true, 'unregistered ACP provider should be disabled')
  const modelSelect = container.querySelector('[aria-label="执行模型"]')
  assert.equal(modelSelect.disabled, false)
  assert.ok([...modelSelect.options].some(o => o.value === 'nga/fast'), 'model dropdown should list discovered models')

  // Verify probe error surfaces alert and disables submit, then refresh recovers
  failModelProbe = true
  await clickButton('刷新模型')
  await until(() => container.textContent.includes('模拟探活失败'))
  assert.equal([...container.querySelectorAll('button')].find(b => b.textContent?.includes('启动真机核验')).disabled, true)
  failModelProbe = false
  await clickButton('刷新模型')
  await until(() => container.textContent.includes('已确认模型：nga/default'))

  // Select a non-default model explicitly and launch against real ssh2.Server + real requireAgentModel
  await setInputByLabel('执行模型', 'nga/fast')
  await until(() => container.textContent.includes('已确认模型：nga/fast'))
  assert.equal(container.querySelector('[data-testid="task-hints"]'), null)
  const [device] = (await topology.read()).devices
  const targetId = 'device:' + device.id
  await until(() => [...field('目标真机环境').options].some(option => option.value === targetId))
  await setInputByLabel('目标真机环境', targetId)
  await setInputByLabel('已有业务资源', 'previous task')
  await setInputByLabel('核验来源模式', 'direct_risk')
  await until(() => container.textContent.includes('待核验风险编号'))
  assert.equal(field('已有业务资源').value, '', 'changing verification source clears the draft conditions')
  await setInputByLabel('待核验风险编号', 'R-CONC-001')
  await setInputByLabel('风险标题', '并发回调 UAF')
  await setInputByLabel('阵列型号', 'previous array')
  await setInputByLabel('目标真机环境', '')
  assert.equal(container.querySelector('[data-testid="task-hints"]'), null)
  await setInputByLabel('目标真机环境', targetId)
  assert.equal(field('阵列型号').value, '')
  await setInputByLabel('阵列固件版本', ' 3.7.3 ')
  await setInputByLabel('已有业务资源', 'vol1')
  await clickButton('启动真机核验')

  // Keep the local SSH operation open until the actual workspace poll shows it.
  const current = () => container.querySelector('.vd-process > [aria-current="step"] button')
  await until(() => current()?.textContent === '执行核验')
  await act(async () => current().click())
  const running = '.vp-inspect .vp-events > [data-state="running"]'
  await until(() => container.querySelector(running)?.textContent.includes('检查多路径状态'))
  assert.equal(container.querySelector(running + ' code').textContent, 'multipath -ll')
  firstCommand.resolve()
  await until(() => [...container.querySelectorAll('.vp-events > [data-state="done"] code')]
    .some(node => node.textContent === 'multipath -ll dom-vol'))
  await clickButton('执行核验')
  assert.equal(container.querySelector('.vp-inspect'), null)

  // 3. Wait for detail view to complete Stage-0 + worker + cleanup, verify pagination + newest-first + cross-page cmd jump, then confirm archive
  await until(() => container.textContent.includes('待确认归档') && container.textContent.includes('风险实锤'))
  assert.equal(startedRecord?.environment.device_selection.array.device_id, device.id)
  assert.equal(startedRecord?.provider_id, 'pangea-nga')
  assert.equal(startedRecord?.agent_model, 'nga/fast')
  assert.equal(startedRecord?.max_gateway_calls, null)
  assert.equal(startPostPayload?.knowledge_pack_dir, '')
  assert.deepEqual(startPostPayload.task_hints, { firmware_version: '3.7.3', resources: 'vol1' })
  assert.deepEqual(startedRecord.task_hints, startPostPayload.task_hints)
  assert.equal((await envStore.list())[0].firmware_version, '3.7.2', 'a per-task version must not overwrite the saved environment')
  assert.match(container.textContent, /Stage-0 在位预检：通过/)
  assert.match(container.textContent, /宿主兜底清理与进程对账：正常/)
  assert.match(container.textContent, /网关调用：21 次/)

  // Open SSH transcript tab directly: Page 1 must show at most 20 items with newest command at top
  await clickButton('SSH 命令实录（25）')
  await until(() => container.textContent.includes('最新命令置顶 · 共 25 条 · 第 1 / 2 页'))
  const page1Details = [...container.querySelectorAll('[data-testid="lv-transcript-list"] details')]
  assert.equal(page1Details.length, 20, 'page 1 must paginate at 20 commands instead of stretching page')
  assert.match(page1Details[0].textContent, /cmd-0025/, 'newest command must appear at the very top of page 1')
  assert.doesNotMatch(container.querySelector('[data-testid="lv-transcript-list"]').textContent, /cmd-0001/, 'oldest command must be on page 2')

  await clickButton('下一页')
  await until(() => container.textContent.includes('第 2 / 2 页'))
  const page2Details = [...container.querySelectorAll('[data-testid="lv-transcript-list"] details')]
  assert.equal(page2Details.length, 5)
  assert.match(page2Details[4].textContent, /cmd-0001/, 'oldest command must be at the bottom of the last page')

  await clickButton('首页')
  await until(() => container.textContent.includes('第 1 / 2 页'))

  // Switch back to verdicts and verify clicking cmd-0001 chip jumps directly to page 2 and opens cmd-0001
  await clickButton('核验结论（1）')
  await clickButton('cmd-0001')
  await until(() => container.textContent.includes('第 2 / 2 页') && container.textContent.includes('PANGEA_PREFLIGHT_OK'))
  await clickButton('核验结论（1）')
  await clickButton('确认归档')
  await until(() => container.textContent.includes('已确认归档') && container.textContent.includes('更新归档结论'))
  await setInputByLabel('四态核验结论', 'excluded')
  assert.equal(field('业务结果回执'), null, 'direct risk verification does not require injection evidence')
  assert.ok(![...field('直测业务回执').options].some(option => option.value === 'cmd-0001'))
  await setControl(field('直测业务回执'), directReceipt)
  await clickButton('更新归档结论')
  await until(() => [...container.querySelectorAll('button')].some(b => b.textContent === '更新归档结论' && !b.disabled))
  // Confirming a verdict re-enables the detail read. Wait for that response
  // before examining files so the resulting React updates stay inside act.
  await act(async () => { await detailRead })
  const [direct] = (await service.readRecord(dataRoot, startedRecord.id)).confirmed_verdicts
  assert.equal(direct.verdict, 'excluded')
  assert.equal(direct.business_command_id, directReceipt)
  console.log('PASS: LiveVerificationWorkspace React DOM → real ACP provider/model discovery → encrypted env → real ssh2 preflight/worker/cleanup → newest-first paginated transcript → confirm archive')

  // 4. Exercise review with a saved local fixture and the real confirm and write-back services.
  await clickButton('返回列表')
  await clickButton('核对打桩业务实录')
  await until(() => container.textContent.includes('核验结论（2）'))
  const before = confirmationStatuses.length
  assert.ok(field('业务结果回执'))
  assert.deepEqual([...field('业务结果回执').options].map(option => option.value).filter(Boolean).sort(), ['business', 'trace'])
  assert.equal(confirmButton().disabled, true)
  await clickButton('read-B')
  assert.equal(field('业务结果回执'), null, 'a reproduced failure can precede the counter flush')
  assert.equal(confirmButton().disabled, true, 'an incomplete exclusion on another target blocks the batch')
  await clickButton('read-A')
  await setControl(field('独立命中轨迹'), true)
  await setControl(field('命中轨迹回执'), 'trace')
  await setControl(field('命中桩点'), 'READ_A')
  await setControl(field('命中轨迹原文'), trace)
  assert.equal(confirmButton().disabled, true, 'a hit alone does not prove the business result')
  await setControl(field('业务结果回执'), 'business')
  await setControl(field('业务结果原文'), business)
  await setControl(field('业务核对结果'), 'met')
  assert.equal(confirmButton().disabled, true, 'recovery is still unverified')
  await setControl(field('恢复已核对'), true)
  assert.equal(confirmButton().disabled, false)
  await setControl(field('业务结果回执'), 'trace')
  assert.equal(field('业务结果原文').value, '')
  assert.equal(field('业务核对结果').value, '', 'changing the receipt invalidates the previous assessment')
  await setControl(field('业务结果回执'), 'business')
  await setControl(field('业务结果原文'), business)
  assert.equal(confirmButton().disabled, true, 'the reviewer must classify the observed result')
  for (const outcome of ['missing_sample', 'no_completion', 'no_load', 'mismatch']) {
    await setControl(field('业务核对结果'), outcome)
    assert.equal(confirmButton().disabled, true, outcome + ' must not confirm an exclusion')
  }
  await setControl(field('业务核对结果'), 'met')
  await setControl(field('业务结果原文'), '与实际回执不符')
  assert.equal(confirmationStatuses.length, before)
  await clickButton('确认归档')
  await until(() => container.querySelector('[role="alert"]'))
  await act(async () => { await detailRead })
  assert.match(container.querySelector('[role="alert"]').textContent, /read-A.*业务/)
  assert.deepEqual(confirmationStatuses.slice(before), [400], 'the API rejected the mismatched quote')
  assert.equal((await service.readRecord(dataRoot, verifyId)).status, 'completed')
  assert.deepEqual((await fi.read(dataRoot, 'run', 'fi')).verification, [])
  await setControl(field('业务结果原文'), business)
  await clickButton('确认归档')
  await until(() => container.textContent.includes('更新归档结论'))
  await act(async () => { await detailRead })
  assert.deepEqual(confirmationStatuses.slice(before), [400, 200])
  const archived = await service.readRecord(dataRoot, verifyId)
  assert.deepEqual(archived.pending_sync_targets, [])
  const [verdict, failure] = archived.confirmed_verdicts
  assert.equal(verdict.business_command_id, 'business')
  assert.equal(verdict.business_quote, business)
  assert.equal(verdict.request_binding.business_command_id, 'business')
  assert.equal(verdict.request_binding.hit_command_id, 'trace')
  assert.deepEqual(verdict.request_binding.checks, [{ request_id: null, source: 'observation' }])
  assert.deepEqual((await fi.read(dataRoot, 'run', 'fi')).verification[0].request_binding, verdict.request_binding)
  assert.match(container.textContent, /命中回执 trace.*业务回执 business.*整批/)
  assert.equal(verdict.business_outcome, 'met')
  assert.equal(verdict.cleanup_verified, true)
  assert.deepEqual(verdict.hit_trace, { command_id: 'trace', point_id: 'READ_A', quote: trace })
  assert.equal(failure.verdict, 'confirmed')
  assert.equal(failure.hit_trace, undefined)
  assert.deepEqual((await fi.read(dataRoot, 'run', 'fi')).verification.map(row => row.result), ['passed', 'failed'])
  console.log('PASS: React DOM → mixed verdicts → missing evidence held → mismatched quote rejected → alternate hit trace archived and synchronized')
} finally {
  firstCommand.resolve()
  await act(async () => renderer.unmount())
  await service.dispose()
  await fi.dispose()
  await ssh.dispose()
  await new Promise(resolve => sshServer.close(resolve))
  window.happyDOM.abort()
  await rm(root, { recursive: true, force: true })
}
