// Real React DOM, environment & live-verification routes, and local ssh2.Server.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import ssh2 from 'ssh2'
import { EnvironmentStore } from '../src/execution/environment.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { requireAgentModel } from '../src/agent-models.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { acpSettingsRouteHandler, environmentRouteHandler, liveVerificationRouteHandler } from '../src/index.js'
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
const sshServer = new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
  client.on('authentication', ctx => {
    if (ctx.method === 'password' && ctx.username === 'admin' && ctx.password === 'dom-secret') ctx.accept()
    else ctx.reject()
  })
  client.on('ready', () => client.on('session', acceptSession => {
    const session = acceptSession()
    session.on('exec', (acceptExec, _reject, info) => {
      const stream = acceptExec()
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
  apiProxy: {
    sessions: {
      create: async () => ({ result: { ok: true, value: { sessionId: 'trainer-dom-session-1' } } }),
      rename: async () => ({ result: { ok: true, value: {} } }),
      prompt: async () => ({ result: { ok: true, value: {} } }),
      history: async () => ({ result: { ok: true, value: { messages: [] } } }),
    },
  },
  subagents: {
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
const ssh = new PangeaSshRuntime(envStore)
let startedRecord = null
const realFetch = globalThis.fetch.bind(globalThis)
const service = new LiveVerificationService({
  environments: envStore,
  ssh,
  validateModel: options => requireAgentModel(runtime, options),
  runWorker: async ({ record, gatewayUrl, gatewayToken }) => {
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
    for (let i = 1; i <= 21; i += 1) {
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
  } else if (urlStr.startsWith('/api/pangea-companion/live-verification')) {
    if (req.method === 'POST' && options.body) {
      const parsed = JSON.parse(options.body)
      if (parsed.action === 'start') startPostPayload = parsed
    }
    await liveVerificationRouteHandler(req, res, service, null, runtime, { resolveRoot: async () => dataRoot })
    if (req.method === 'GET' && !urlStr.includes('view=') && !urlStr.includes('verify_id=')) {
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
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
    control.dispatchEvent(new window.Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}

try {
  // Mount without defaultProviderId (matches real Desktop execution page where workbench is not loaded)
  await act(async () => renderer.render(React.createElement(Workspace, {
    cwd: root,
    dataRoot,
  })))

  // 1. Switch to Environment Management tab, open drawer, and create encrypted direct SSH environment
  await clickButton('环境管理')
  await clickButton('新增直连环境')
  await until(() => container.textContent.includes('存储阵列（Array'))
  await setInputByLabel('环境名称', '实验室真机 01')
  // Array card is first in the drawer (index 0)
  await setInputByLabel('直连 IP', '127.0.0.1', 0)
  await setInputByLabel('SSH 端口', String(sshPort), 0)
  await setInputByLabel('用户名', 'admin', 0)
  await setInputByLabel('SSH 密码', 'dom-secret', 0)
  await setInputByLabel('默认目标守护进程名', 'storage_daemon')
  await setInputByLabel('专用测试业务 IP', '192.168.100.21', 0)
  await setInputByLabel('专用测试业务网口', 'ens2f0', 0)
  await setInputByLabel('受保护管理网口', 'mgmt0', 0)
  await clickButton('加密保存环境')
  await until(() => container.textContent.includes('实验室真机 01') && container.textContent.includes('业务口: 192.168.100.21, ens2f0') && container.textContent.includes('空闲'))
  const rawEnvDisk = await readFile(envFile, 'utf8')
  assert.doesNotMatch(rawEnvDisk, /dom-secret/, 'disk must not store plaintext password')
  const parsedEnvDisk = JSON.parse(rawEnvDisk)
  assert.deepEqual(parsedEnvDisk.environments[0].array.test_resources.data_ips, ['192.168.100.21'])
  assert.deepEqual(parsedEnvDisk.environments[0].array.test_resources.data_nics, ['ens2f0'])
  assert.deepEqual(parsedEnvDisk.environments[0].array.protected.mgmt_nics, ['mgmt0'])

  // 2. Switch to Tasks tab, open create view, verify real ACP providers & model dropdown + error/refresh recovery
  await clickButton('核验任务')
  assert.ok(container.querySelector('[data-testid="lv-open-trainer-btn"]'), 'trainer button must be visible')
  assert.ok(container.querySelector('[data-testid="lv-knowledge-strip"]'), 'dual-layer knowledge pack strip must be visible')
  assert.match(container.textContent, /真机知识专家|双层知识包/)
  await clickButton('真机知识专家')
  await until(() => container.querySelector('[data-testid="lv-trainer-drawer"]') && container.querySelector('[data-testid="lv-trainer-context-pill"]'))
  assert.equal(container.querySelector('[role="alert"]'), null, 'opening trainer drawer must not produce error banner')
  const trainerDrawer = container.querySelector('[data-testid="lv-trainer-drawer"]')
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
  await setInputByLabel('核验来源模式', 'direct_risk')
  await until(() => container.textContent.includes('待核验风险编号'))
  await setInputByLabel('待核验风险编号', 'R-CONC-001')
  await setInputByLabel('风险标题', '并发回调 UAF')
  const savedEnvs = await envStore.list()
  await setInputByLabel('目标真机环境', savedEnvs[0].id)
  await clickButton('启动真机核验')

  // 3. Wait for detail view to complete Stage-0 + worker + cleanup, verify pagination + newest-first + cross-page cmd jump, then confirm archive
  await until(() => container.textContent.includes('待确认归档') && container.textContent.includes('风险实锤'))
  assert.equal(startedRecord?.provider_id, 'pangea-nga')
  assert.equal(startedRecord?.agent_model, 'nga/fast')
  assert.equal(startedRecord?.max_gateway_calls, null)
  assert.equal(startPostPayload?.knowledge_pack_dir, '')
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
  await until(() => container.textContent.includes('已确认归档'))
  console.log('PASS: LiveVerificationWorkspace React DOM → real ACP provider/model discovery → encrypted env → real ssh2 preflight/worker/cleanup → newest-first paginated transcript → confirm archive')
} finally {
  await act(async () => renderer.unmount())
  await service.dispose()
  await ssh.dispose()
  await new Promise(resolve => sshServer.close(resolve))
  window.happyDOM.abort()
  await rm(root, { recursive: true, force: true })
}
