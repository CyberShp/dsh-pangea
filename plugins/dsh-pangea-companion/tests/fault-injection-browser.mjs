// Real React + HTTP + Git round trip. The external model is a deterministic
// fixture; no product hardware, credentials or CI pipeline are used.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'
import { FaultInjectionService, injectionGit } from '../src/fault-injection.js'
import { acpSettingsRouteHandler, faultInjectionRouteHandler, repositoryRouteHandler } from '../src/index.js'
import { requireAgentModel } from '../src/agent-models.js'

const require = createRequire(import.meta.url)
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-fi-browser-'))
const dataRoot = path.join(root, 'data'), source = path.join(dataRoot, 'repositories', 'target'), remote = path.join(root, 'target.git')
await mkdir(source, { recursive: true })
await injectionGit(source, ['init', '-b', 'main'])
await injectionGit(source, ['config', 'user.name', 'Fixture'])
await injectionGit(source, ['config', 'user.email', 'fixture@example.test'])
await writeFile(path.join(source, 'target.c'), 'int allocate(void) { return 0; }\n')
await injectionGit(source, ['add', 'target.c'])
await injectionGit(source, ['commit', '-m', 'baseline'])
const base = await injectionGit(source, ['rev-parse', 'HEAD'])
await injectionGit(source, ['branch', 'personal'])
await injectionGit(root, ['init', '--bare', remote])
await injectionGit(source, ['remote', 'add', 'origin', remote])
await injectionGit(source, ['push', 'origin', 'main', 'personal'])
await mkdir(path.join(dataRoot, '.pangea', 'repository-settings'), { recursive: true })
await writeFile(path.join(dataRoot, '.pangea', 'repository-settings', 'target.json'), JSON.stringify({ personal_branch: 'personal', remote: 'origin' }))
const run = { run_id: 'browser-run', source_snapshot: { repositories: [{ repo_id: 'target', git: { commit: base } }] },
  details: { test_cases: [{ projection_id: 'unit/allocation', title: '队列资源申请失败后的恢复', instrumentation: { points: [{ id: 'queue-fail', trigger_scope: { current_input: 'fixture operation argument', excluded_inputs: ['previous operations'] }, repo_id: 'target', path: 'target.c', action: '资源申请失败' }] } }] } }
await mkdir(path.join(dataRoot, 'runs', run.run_id), { recursive: true })
await writeFile(path.join(dataRoot, 'runs', run.run_id, 'progress.json'), JSON.stringify({ model_settings: { provider: 'pangea-nga' }, model_id: 'fixture-model' }))
await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# fixture')
const provider = { discoverModels: async () => ({ current_model: 'fixture-model', models: [{ id: 'fixture-model' }] }) }
const runtime = { pangeaAcp: { getProvider: () => provider } }
const service = new FaultInjectionService({ validateModel: options => requireAgentModel(runtime, options), generate: async ({ record }) => ({
  summary: '为所选队列增加一次性资源申请失败注入。',
  delivery: {
    mode: record.delivery_mode || 'product_package',
    build_requirement: '测试夹具静态库',
    replace_files: [{ artifact: 'libtarget.a', kind: 'static_lib', source_files: ['target.c'], build_evidence: 'CMakeLists.txt:1', post_replace_action: '重链测试夹具' }],
    marker_strings: ['browser fixture'],
    artifact_verify: ['grep -aFq "browser fixture" libtarget.a'],
  },
  points: [{ id: 'queue-fail', case_keys: record.case_keys, repo_id: 'target', path: 'target.c', action: '模拟一次资源申请失败', trigger: '创建测试队列时', times: 1,
    enable: '测试夹具开启 queue-fail', disable: '测试夹具关闭 queue-fail', observe: '检查 queue-fail 命中次数', cleanup: '重新建立测试队列', depends_on: [], exclusive_with: [] }],
  profiles: record.case_keys.map(case_key => ({ case_key, point_ids: ['queue-fail'], safety: { setup: [':'], negative_steps: [':'], negative_point_ids: ['queue-fail'], cleanup: [':'], cleanup_verify: [':'] }, steps: ['开启目标桩', '创建测试队列并检查失败上报', '撤桩后重新创建队列'] })),
  edits: [{ repo_id: 'target', path: 'target.c', before: 'return 0;', after: 'return -1;' }], limitations: ['此处为浏览器工程测试夹具，不用于产品验证。'],
}) })
const assets = {
  '/react.js': path.join(path.dirname(require.resolve('react/package.json')), 'umd', 'react.development.js'),
  '/react-dom.js': path.join(path.dirname(require.resolve('react-dom/package.json')), 'umd', 'react-dom.development.js'),
  '/verification-evidence.js': new URL('../src/verification-evidence.js', import.meta.url),
  '/agent-discovery.js': new URL('../src/agent-discovery.js', import.meta.url),
  '/agent-model-selection.js': new URL('../src/agent-model-selection.js', import.meta.url),
  '/verification-operations.js': new URL('../src/verification-operations.js', import.meta.url),
  '/verification-activity.js': new URL('../src/verification-activity.js', import.meta.url),
  '/verification-motion.js': new URL('../src/verification-motion.js', import.meta.url),
  '/verification-process.js': new URL('../src/verification-process.js', import.meta.url),
  '/verification-workspace-ui.js': new URL('../src/verification-workspace-ui.js', import.meta.url),
  '/injection-request.js': new URL('../src/injection-request.js', import.meta.url),
  '/build-packages-view.js': new URL('../src/build-packages-view.js', import.meta.url),
  '/panel.js': new URL('../src/fault-injection-view.js', import.meta.url),
  '/repository-settings-view.js': new URL('../src/repository-settings-view.js', import.meta.url),
  '/fault-injection-candidates.js': new URL('../src/fault-injection-candidates.js', import.meta.url),
  '/case-review-projection.js': new URL('../src/case-review-projection.js', import.meta.url),
}
const server = createServer(async (req, res) => {
  try {
    if (assets[req.url]) { res.writeHead(200, { 'content-type': 'text/javascript;charset=utf-8' }); res.end(await readFile(assets[req.url])); return }
    if (req.url === '/api/pangea-companion/acp-settings') return await acpSettingsRouteHandler(req, res, {}, runtime)
    if (req.url.startsWith('/api/pangea-companion/repositories?')) return await repositoryRouteHandler(req, res)
    if (req.url.startsWith('/api/')) {
      await faultInjectionRouteHandler(req, res, service, runtime, { resolveRoot: async () => dataRoot, readRun: async () => run }); return
    }
    if (req.url !== '/') { res.writeHead(404); res.end('Not found'); return }
    res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' })
    res.end(`<!doctype html><html lang="zh"><meta charset="utf-8"><title>用例打桩工作区</title><style>body{font:15px system-ui;background:#f5f7fb;color:#19243b;margin:32px}main{max-width:1040px;margin:auto}.b05-card{padding:24px;border:1px solid #e2e7ef;border-radius:16px;background:white}.b05-head-actions{display:flex;gap:12px;align-items:center}.b05-subtle{color:#66758b}button,input,textarea,select{font:inherit;padding:9px;border:1px solid #cfd7e5;border-radius:7px}button{cursor:pointer;background:white}.primary{background:#3157d5;color:white}dt{font-weight:600}dd{margin:4px 0 12px}summary{cursor:pointer;padding:12px 0}label select{display:block;width:100%;margin-top:6px}pre{white-space:pre-wrap}</style><main><h1>队列资源申请失败后的恢复</h1><div id="app"></div></main><script src="/react.js"></script><script src="/react-dom.js"></script><script type="module">import {createFaultInjectionBuild,createFaultInjectionHome,createFaultInjectionPanel,createFaultInjectionTaskDetail} from '/panel.js'; const Home=createFaultInjectionHome(React),Panel=createFaultInjectionPanel(React),Detail=createFaultInjectionTaskDetail(React),Build=createFaultInjectionBuild(React),props=${JSON.stringify({ runId: run.run_id, cwd: root, dataRoot, cases: run.details.test_cases })}; const App=()=>{const [view,setView]=React.useState({mode:location.hash==='#home'?'home':'create'}); return view.mode==='home'?React.createElement(Home,{cwd:props.cwd,dataRoot:props.dataRoot,analysisLabel:id=>id,onOpen:t=>setView({mode:'detail',task:t}),onCreate:()=>setView({mode:'create'}),onOpenBuild:()=>setView({mode:'build',initialItems:null})}):view.mode==='build'?React.createElement(Build,{dataRoot:props.dataRoot,initialItems:view.initialItems,onOpenTask:t=>setView({mode:'detail',task:t}),onBack:()=>setView({mode:'home'})}):view.mode==='detail'?React.createElement(Detail,{runId:view.task.run_id,taskId:view.task.id,dataRoot:props.dataRoot,onSwitch:t=>setView({mode:'detail',task:t}),onOpenBuild:item=>setView({mode:'build',initialItems:[item]})}):React.createElement(Panel,{...props,onCreated:t=>setView({mode:'detail',task:t})});}; ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));</script></html>`)
  } catch (error) { res.writeHead(500); res.end(error.message) }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await playwright.chromium.launch({ headless: true, ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) })
  const page = await browser.newPage({ viewport: { width: 1365, height: 1000 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.address().port}/#home`)
  await page.getByRole('button', { name: '代码同步' }).click()
  const branch = page.getByLabel('同步来源分支 target')
  assert.equal(await branch.inputValue(), 'master')
  await page.getByRole('button', { name: '刷新分支 target' }).click()
  await branch.selectOption('main')
  await page.getByText('同步配置已保存', { exact: true }).waitFor()
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.reload()
  await page.getByRole('button', { name: '打开打桩工作区' }).click()
  await page.getByLabel('打桩模型').waitFor()
  await page.getByRole('button', { name: '立即同步 target' }).click()
  await page.getByText('副本已同步', { exact: true }).waitFor()
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), base)
  await page.getByRole('button', { name: '生成打桩修改（1 条用例）' }).click()
  await page.getByRole('button', { name: '加入出包 / 推送个人分支', exact: true }).waitFor({ timeout: 20000 })
  const cursor = page.locator('.vd-process [aria-current=step]')
  assert.equal(await cursor.textContent(), '合成补丁')
  assert.equal(await cursor.getAttribute('data-state'), 'next')
  assert.match(await page.locator('[data-testid="fault-injection-task"]').innerText(), /逐用例执行说明/)
  await page.getByRole('button', { name: '加入出包 / 推送个人分支', exact: true }).click()
  await page.getByLabel('问题单号', { exact: true }).fill('DTS2026111111059')
  await page.getByLabel('修改人', { exact: true }).fill('h00600350')
  await page.getByLabel('审核人', { exact: true }).fill('h00600350')
  await page.getByRole('button', { name: '合成并推送到个人分支（1 个任务）', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '个人分支已推送' }).waitFor()
  assert.equal(await cursor.textContent(), '推送分支')
  assert.equal(await cursor.getAttribute('data-state'), 'done')
  await page.getByRole('button', { name: '队列资源申请失败后的恢复' }).click()
  await page.getByText('构建包与验证记录', { exact: true }).click()
  await page.getByLabel('构建链接', { exact: true }).fill('https://ci.example.test/build/001')
  await page.getByLabel('个人包名称或版本').fill('personal-001.zip')
  await page.getByLabel('实际结果').selectOption('passed')
  await page.getByLabel('桩点实际命中').fill('queue-fail=1')
  await page.getByLabel('验证现象与记录').fill('失败上报正确，撤桩后队列重建成功。')
  await page.getByRole('button', { name: '保存构建与验证记录' }).click()
  await page.getByText(/通过 · queue-fail=1/).waitFor()
  const stored = (await service.list(dataRoot, run.run_id))[0]
  const builds = await service.listBuilds(dataRoot)
  assert.equal(stored.verification[0].result, 'passed')
  assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), builds[0].repositories[0].commit)
  await page.goto(`http://127.0.0.1:${server.address().port}/#home`)
  // Navigating only the fragment keeps the current React root. Reopen the saved task from a fresh list.
  await page.reload()
  const home = page.getByTestId('fault-injection-home')
  await home.getByRole('button', { name: '代码同步' }).click()
  const sync = page.getByRole('region', { name: '代码同步' })
  assert.equal(await branch.inputValue(), 'main')
  await sync.getByRole('button', { name: '检查全部更新' }).click()
  await sync.getByText('个人分支已包含来源提交', { exact: true }).waitFor()
  await page.setViewportSize({ width: 460, height: 920 })
  assert.equal(await sync.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true)
  await page.setViewportSize({ width: 1365, height: 1000 })
  await sync.getByRole('button', { name: '返回打桩任务列表' }).click()
  const preview = home.getByLabel('打桩任务概览')
  await home.getByRole('button', { name: '预览 ' + (stored.name || '队列资源申请失败后的恢复'), exact: true }).click()
  assert.equal(await cursor.textContent(), '真机核验')
  assert.equal(await preview.locator('.vd-process li[data-state=done]').count(), 5)
  await preview.locator('.vd-process > li').nth(1).getByRole('button').click()
  const write = preview.locator('.vp-events > li[data-state=done]').filter({ hasText: '写入补丁' }).first()
  await write.waitFor()
  assert.equal(await write.locator('code').innerText(), 'target.c')
  const diff = preview.locator('.vm-diff[data-mode=write]')
  assert.match(await diff.locator('[data-sign="−"]').innerText(), /return 0;/)
  assert.match(await diff.locator('[data-sign="+"]').innerText(), /return -1;/)
  await preview.getByRole('button', { name: '关闭执行明细' }).click()
  await home.getByRole('button', { name: '构建', exact: true }).click()
  assert.ok((await preview.innerText()).includes(builds[0].id))
  await home.getByRole('button', { name: '核验', exact: true }).click()
  assert.match(await preview.innerText(), /1\/1 通过/)
  await preview.getByRole('button', { name: '任务详情', exact: true }).click()
  await page.getByText('构建包与验证记录', { exact: true }).click()
  await page.getByText(/通过 · queue-fail=1/).waitFor()
  assert.equal(await page.getByLabel('个人包名称或版本').inputValue(), 'personal-001.zip')
  assert.equal(await page.getByRole('button', { name: /导出/ }).count(), 0)
  await page.screenshot({ path: process.env.INJECTION_SCREENSHOT || path.join(root, 'injection.png'), fullPage: true })
  assert.deepEqual(errors, [])
  console.log('PASS: real browser selected case → generated diff → synthesized and pushed personal Git branch → recorded build and result → reopened persisted task; no export control or browser errors.')
} finally {
  await browser?.close(); await service.dispose(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true })
}
