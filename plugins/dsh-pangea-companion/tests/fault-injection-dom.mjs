// React DOM integration using the Desktop's existing happy-dom dependency.
// Unlike the browser script this runs without a native browser process.
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { FaultInjectionService, injectionGit } from '../src/fault-injection.js'
import { requireAgentModel } from '../src/agent-models.js'
import { acpSettingsRouteHandler, faultInjectionRouteHandler } from '../src/index.js'
import { createFaultInjectionBuild, createFaultInjectionHome, createFaultInjectionPanel, createFaultInjectionTaskDetail } from '../src/fault-injection-view.js'

const { Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const window = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Event', 'MouseEvent']) Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react'), { createRoot } = await import('react-dom/client'), { act } = React
const root = await mkdtemp(path.join(os.tmpdir(), 'fi-dom-')), dataRoot = path.join(root, 'data'), source = path.join(dataRoot, 'repositories', 'target'), remote = path.join(root, 'remote.git')
await mkdir(source, { recursive: true })
await injectionGit(source, ['init', '-b', 'main'])
await injectionGit(source, ['config', 'user.name', 'Fixture']); await injectionGit(source, ['config', 'user.email', 'fixture@example.test'])
await writeFile(path.join(source, 'target.c'), 'int operation(void) { return 0; }\n')
await injectionGit(source, ['add', 'target.c']); await injectionGit(source, ['commit', '-m', 'baseline'])
const base = await injectionGit(source, ['rev-parse', 'HEAD'])
await injectionGit(source, ['branch', 'personal'])
await injectionGit(root, ['init', '--bare', remote]); await injectionGit(source, ['remote', 'add', 'origin', remote])
await injectionGit(source, ['push', 'origin', 'main', 'personal'])
await mkdir(path.join(dataRoot, '.pangea', 'repository-settings'), { recursive: true })
await writeFile(path.join(dataRoot, '.pangea', 'repository-settings', 'target.json'), JSON.stringify({ personal_branch: 'personal', remote: 'origin', sync_branch: 'main' }))
const cases = [{ projection_id: 'unit/A', title: '资源申请失败后的恢复', instrumentation: { points: [{ id: 'A', action: '模拟资源不足' }] } }]
cases.push({ projection_id: 'unit/B', title: '第二个故障场景' })
const run = { run_id: 'dom-run', source_snapshot: { repositories: [{ repo_id: 'target', git: { commit: base } }] }, details: { test_cases: cases } }
await mkdir(path.join(dataRoot, 'runs', run.run_id), { recursive: true })
await writeFile(path.join(dataRoot, 'runs', run.run_id, 'progress.json'), JSON.stringify({ model_settings: { provider: 'pangea-nga' }, model_id: 'fixture-model' }))
await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# fixture')
const provider = { discoverModels: async () => ({ current_model: 'fixture-model', models: [{ id: 'fixture-model' }] }) }
const runtime = { pangeaAcp: { getProvider: () => provider } }
let holdPush = true
const service = new FaultInjectionService({ validateModel: options => requireAgentModel(runtime, options), git: async (cwd, args, signal) => {
  if (args[0] === 'push' && holdPush) await new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason)
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  return injectionGit(cwd, args, signal)
}, generate: async ({ record }) => ({
  summary: '工程测试夹具',
  delivery: {
    mode: record.delivery_mode || 'product_package',
    build_requirement: '标准产品配置即可编入，运行期默认关闭',
    replace_files: [{ artifact: 'libtarget.a', kind: 'static_lib', source_files: ['target.c'], build_evidence: 'CMakeLists.txt:1', post_replace_action: '替换静态库并重链宿主进程' }],
    marker_strings: ['return -1;'],
    artifact_verify: ['grep -aFq "return -1;" libtarget.a'],
  },
  points: [{ id: 'A', trigger_scope: { current_input: 'fixture operation argument', excluded_inputs: ['previous operations'] }, repo_id: 'target', path: 'target.c', action: '模拟故障', enable: 'fixture enable', disable: 'fixture disable', observe: 'hit:A' }],
  profiles: record.case_keys.map(case_key => ({ case_key, point_ids: ['A'], safety: { setup: [':'], negative_steps: [':'], negative_point_ids: ['A'], cleanup: [':'], cleanup_verify: [':'] }, steps: ['开启 A', '执行业务', '关闭 A 并恢复'] })),
  edits: [{ repo_id: 'target', path: 'target.c', before: 'return 0;', after: 'return -1;' }],
}) })
const calls = []
let runReadable = true
const staleContext = Promise.withResolvers()
let delayed = false
globalThis.fetch = async (url, options = {}) => {
  const parsed = new URL(url, 'http://localhost')
  const req = Readable.from(options.body ? [Buffer.from(options.body)] : [])
  req.url = url; req.method = options.method || 'GET'; req.headers = { 'sec-fetch-site': 'same-origin' }
  let status, response
  if (parsed.pathname.endsWith('/acp-settings')) {
    await acpSettingsRouteHandler(req, { on() {}, once() {}, off() {}, removeListener() {}, writeHead(code) { status = code }, end(body) { response = body } }, {}, runtime)
    return new Response(response, { status, headers: { 'content-type': 'application/json' } })
  }
  if (options.body) calls.push(JSON.parse(options.body))
  await faultInjectionRouteHandler(req, { writeHead(code) { status = code }, end(body) { response = body } }, service, runtime, { resolveRoot: async () => dataRoot, readRun: async () => { if (!runReadable) throw new Error('fixture Run read failure'); return run } })
  if (!delayed && parsed.searchParams.get('view') === 'build-context' && JSON.parse(response).builds?.some(item => item.status === 'pushed')) {
    delayed = true
    await staleContext.promise
  }
  return new Response(response, { status, headers: { 'content-type': 'application/json' } })
}
const container = document.createElement('div'); document.body.append(container)
let renderer = createRoot(container)
const openedPipelines = []
const Panel = createFaultInjectionPanel(React), Detail = createFaultInjectionTaskDetail(React), Home = createFaultInjectionHome(React), Build = createFaultInjectionBuild(React)
const Harness = () => {
  const [view, setView] = React.useState({ mode: 'panel' })
  if (view.mode === 'build') {
    return React.createElement(Build, {
      dataRoot,
      cwd: root,
      initialItems: view.initialItems,
      onOpenPipeline: url => openedPipelines.push(url),
      onOpenTask: task => setView({ mode: 'detail', task }),
    })
  }
  if (view.mode === 'detail') {
    return React.createElement(Detail, {
      key: view.task.id,
      runId: view.task.run_id || run.run_id,
      taskId: view.task.id,
      dataRoot,
      cwd: root,
      onSwitch: task => setView({ mode: 'detail', task }),
      onOpenBuild: item => setView({ mode: 'build', initialItems: [item] }),
    })
  }
  return React.createElement(Panel, { runId: run.run_id, dataRoot, cwd: root, cases, onCreated: task => setView({ mode: 'detail', task }) })
}
const render = async () => act(async () => { renderer.render(React.createElement(Harness)) })
const button = label => [...container.querySelectorAll('button')].find(node => node.textContent === label)
const enabled = label => { const node = button(label); return Boolean(node && !node.disabled) }
const click = async label => { const node = button(label); assert.ok(node, label); assert.equal(node.disabled, false); await act(async () => { node.click() }) }
const until = async predicate => {
  for (let count = 0; count < 160; count++) {
    if (predicate()) return
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
  }
  assert.ok(predicate(), container.textContent)
}
const change = async (label, value) => {
  const element = container.querySelector(`[aria-label="${label}"]`); assert.ok(element, label)
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set
  await act(async () => { setter.call(element, value); element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })
}
try {
  await render(); await click('打开打桩工作区')
  await until(() => enabled('生成打桩修改（2 条用例）'))
  assert.equal(container.querySelector('[aria-label="交付形态"]').value, 'product_package')
  assert.equal(container.querySelector('[aria-label="目标部署变体"]').value, 'debug')
  await click('生成打桩修改（2 条用例）')
  await until(() => enabled('加入出包 / 推送个人分支'))
  const replaceSection = container.querySelector('[data-testid="fault-injection-replace-files"]')
  assert.ok(replaceSection, 'dedicated replace-files section must be visible on task detail')
  assert.match(replaceSection.textContent, /应单独替换的文件与部署核验/)
  assert.match(replaceSection.textContent, /旧补丁复用，不控制流水线编译/)
  assert.match(replaceSection.textContent, /libtarget\.a/)
  assert.match(replaceSection.textContent, /正常 debug/)
  await change('切换目标部署变体', 'hitest')
  await until(() => container.querySelector('[data-testid="fault-injection-replace-files"]')?.textContent.includes('当前变体：hitest 精准'))
  assert.match(container.textContent, /逐用例执行说明/)
  assert.equal(calls[0].cwd, root)
  assert.deepEqual(calls[0].case_keys, ['unit/A', 'unit/B'])
  await click('加入出包 / 推送个人分支')
  await until(() => button('合成并推送到个人分支（1 个任务）'))
  const buildReplaceSection = container.querySelector('[data-testid="fault-injection-build-replace-files"]')
  assert.ok(buildReplaceSection, 'build page must show aggregated replace-files list')
  assert.match(buildReplaceSection.textContent, /libtarget\.a/)
  assert.equal(button('合成并推送到个人分支（1 个任务）').disabled, true)
  await change('问题单号', 'DTS2026111111059')
  await change('修改人', 'h00600350')
  await change('审核人', 'h00600350')
  await until(() => enabled('合成并推送到个人分支（1 个任务）'))
  await change('构建流水线 URL', 'https://ci.example.test/pipeline')
  assert.equal(button('在系统浏览器打开构建流水线'), undefined)
  await click('合成并推送到个人分支（1 个任务）')
  await until(() => enabled('停止本次出包'))
  await click('停止本次出包')
  await until(() => enabled('重试本次出包'))
  holdPush = false
  await click('重试本次出包')
  await until(() => container.textContent.includes('个人分支已推送') && enabled('在系统浏览器打开构建流水线'))
  await click('在系统浏览器打开构建流水线')
  assert.deepEqual(openedPipelines, ['https://ci.example.test/pipeline'])
  await change('构建流水线 URL', 'https://ci.example.test/updated')
  assert.equal(button('在系统浏览器打开构建流水线').disabled, true)
  await until(() => delayed)
  await click('保存流水线地址')
  await until(() => enabled('在系统浏览器打开构建流水线'))
  await act(async () => { staleContext.resolve() })
  await click('在系统浏览器打开构建流水线')
  assert.equal(openedPipelines.at(-1), 'https://ci.example.test/updated')
  await click('资源申请失败后的恢复')
  await until(() => container.querySelector('[aria-label="构建链接"]'))
  await change('构建链接', 'https://ci.example.test/1')
  await change('个人包名称或版本', 'personal-001.zip')
  await change('实际结果', 'passed')
  await change('桩点实际命中', 'A=1')
  await change('验证现象与记录', '撤桩后恢复正常')
  await change('验证用例', 'unit/B')
  assert.equal(container.querySelector('[aria-label="实际结果"]').value, 'not_run')
  assert.equal(container.querySelector('[aria-label="验证现象与记录"]').value, '')
  await change('验证现象与记录', 'B 的独立草稿')
  await change('验证用例', 'unit/A')
  assert.equal(container.querySelector('[aria-label="实际结果"]').value, 'passed')
  assert.equal(container.querySelector('[aria-label="验证现象与记录"]').value, '撤桩后恢复正常')
  await click('保存构建与验证记录')
  await until(() => container.textContent.includes('通过 · A=1'))
  // The panel continues to refresh after its first receipt becomes visible.
  let task, builds
  await act(async () => {
    task = (await service.list(dataRoot, run.run_id))[0]
    builds = await service.listBuilds(dataRoot)
    assert.equal(task.verification[0].result, 'passed')
    assert.equal(task.build.package_id, 'personal-001.zip')
    assert.equal(task.verification[0].hits, 'A=1')
    assert.equal(task.verification[0].build.build_id, builds[0].id)
    assert.equal(task.verification[0].build.commits[0].commit, builds[0].repositories[0].commit)
    assert.equal(await injectionGit(remote, ['rev-parse', 'refs/heads/personal']), builds[0].repositories[0].commit)
    assert.match(await injectionGit(remote, ['log', '-1', '--format=%B', 'refs/heads/personal']), /【问题单号\/AR\/STORY\/CR】：DTS2026111111059\n【修改人】：h00600350\n【审核人】：h00600350\n【修改说明】：合成打桩：/)
    assert.equal(await injectionGit(source, ['rev-parse', 'HEAD']), base)
  })
  // Reopen from the global list while Run reads fail: list and detail only read task.json and build.json.
  runReadable = false
  await act(async () => renderer.unmount()); renderer = createRoot(container)
  const Reopen = () => {
    const [opened, setOpened] = React.useState(null)
    return opened
      ? React.createElement(Detail, { runId: opened.run_id, taskId: opened.id, dataRoot, cwd: root, onSwitch: setOpened })
      : React.createElement(Home, { dataRoot, cwd: root, analysisLabel: id => `label:${id}`, onOpen: setOpened, onCreate: () => {} })
  }
  await act(async () => { renderer.render(React.createElement(Reopen)) })
  await until(() => button(task.name || '资源申请失败后的恢复'))
  assert.match(container.textContent, /label:dom-run/)
  assert.match(container.textContent, /1\/2 通过/)
  assert.match(container.textContent, /已推送/)
  await click(task.name || '资源申请失败后的恢复')
  await until(() => container.querySelector('[aria-label="个人包名称或版本"]'))
  assert.equal(container.querySelector('[aria-label="新建打桩步骤"]'), null)
  assert.match(container.textContent, /撤桩后恢复正常/)
  assert.equal(container.querySelector('[aria-label="个人包名称或版本"]').value, 'personal-001.zip')
  assert.ok(![...container.querySelectorAll('button')].some(node => node.textContent.includes('导出')))
  // Simulate another push containing the same task. Remount to exercise the real
  // list → detail API and ensure even unsaved edits stay with the selected build.
  const nextId = 'another-build'
  await service.saveBuild(await service.buildDirectory(dataRoot, nextId), {
    ...builds[0], id: nextId, created_at: new Date(Date.parse(builds[0].created_at) + 1000).toISOString(),
  })
  await act(async () => { renderer.render(React.createElement(Reopen, { key: nextId })) })
  await until(() => button(task.name || '资源申请失败后的恢复'))
  assert.doesNotMatch(container.textContent, /1\/2 通过/)
  await click(task.name || '资源申请失败后的恢复')
  const valueOf = label => container.querySelector(`[aria-label="${label}"]`)?.value
  await until(() => valueOf('验证对应构建') === nextId)
  assert.equal(valueOf('个人包名称或版本'), '')
  assert.equal(valueOf('实际结果'), 'not_run')
  assert.equal(valueOf('桩点实际命中'), '')
  await change('个人包名称或版本', 'next.zip')
  await change('实际结果', 'infra_error')
  await change('验证现象与记录', '仅新包环境异常')
  await change('执行日志内容', 'next build log')
  await change('验证对应构建', builds[0].id)
  assert.equal(valueOf('个人包名称或版本'), 'personal-001.zip')
  assert.equal(valueOf('实际结果'), 'passed')
  assert.equal(valueOf('桩点实际命中'), 'A=1')
  assert.equal(valueOf('执行日志内容'), '')
  await change('验证对应构建', nextId)
  assert.equal(valueOf('个人包名称或版本'), 'next.zip')
  assert.equal(valueOf('实际结果'), 'infra_error')
  assert.equal(valueOf('执行日志内容'), 'next build log')
  await click('保存构建与验证记录')
  await until(() => container.textContent.includes('已保存'))
  await act(async () => {
    const saved = (await service.read(dataRoot, run.run_id, task.id)).verification.at(-1)
    assert.equal(saved.build.build_id, nextId)
    assert.equal(saved.build.package_id, 'next.zip')
    assert.equal(saved.execution_status, 'infra_error')
    assert.equal(saved.risk_verdict, 'unknown')
    assert.equal(saved.notes, '仅新包环境异常')
    assert.equal((await service.listAll(dataRoot))[0].verified_count, 0)
  })
  console.log('PASS: React DOM → real route → generate → task detail → synthesis build stop/retry/push → saved build/verification → reopened from the global list with Run reads failing. External model is a fixture; native browser not used.')
} finally {
  await act(async () => renderer.unmount()); await service.dispose(); await window.happyDOM.abort(); await rm(root, { recursive: true, force: true })
}
