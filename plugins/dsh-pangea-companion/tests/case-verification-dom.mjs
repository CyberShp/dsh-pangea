// Exercise real React and the live-verification API contract without a device or model.
import assert from 'node:assert/strict'
import { createCaseVerificationPanel, createLiveVerificationWorkspace } from '../src/live-verification-view.js'

const { Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const window = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Event']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const CasePanel = createCaseVerificationPanel(React)
const Workspace = createLiveVerificationWorkspace(React)
const container = document.body.appendChild(document.createElement('div'))
const root = createRoot(container)
const button = title => [...container.querySelectorAll('button')].find(b => b.textContent === title)
const panel = () => container.querySelector('[data-testid="case-verification"].cv-panel')
const visible = el => el && !el.closest('[hidden],details:not([open])')
const primary = title => {
  const actions = [...panel().querySelectorAll('button.cv-primary')].filter(visible)
  assert.deepEqual(actions.map(b => b.textContent.trim()), [title], 'only the next action is prominent')
  assert.equal(actions[0].disabled, false, title)
  return actions[0]
}
const fold = title => {
  const trigger = [...panel().querySelectorAll('button[aria-expanded]')].find(b => b.textContent.trim().startsWith(title))
  assert.ok(visible(trigger), title)
  const content = document.getElementById(trigger.getAttribute('aria-controls'))
  assert.ok(content && panel().contains(content), title + ' must identify its panel')
  const expanded = trigger.getAttribute('aria-expanded') === 'true'
  assert.equal(visible(content), expanded, title + ' must reflect its panel visibility')
  return { trigger, content, expanded }
}
const toggle = async (title, open) => {
  const { trigger, expanded } = fold(title)
  if (expanded !== open) await act(async () => trigger.click())
  const after = fold(title)
  assert.equal(after.expanded, open, title)
  return after.content
}
const alerts = () => [...panel().querySelectorAll('[role="alert"]')].filter(visible).map(el => el.textContent).join(' ')
const select = async (label, value) => act(async () => {
  const el = container.querySelector('select[aria-label="' + label + '"]')
  assert.ok(visible(el), label)
  el.value = value
  el.dispatchEvent(new Event('change', { bubbles: true }))
})
const click = async title => act(async () => {
  assert.equal(button(title)?.disabled, false, title)
  button(title).click()
})
const hints = () => container.querySelector('[data-testid="task-hints"]')
const hint = label => hints()?.querySelector('[aria-label="' + label + '"]')
const fillHint = async (label, value) => {
  await toggle('核验条件', true)
  const el = hint(label)
  assert.ok(visible(el), label)
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const env = { id: 'lab-a', name: '测试一', host: { ip: '192.0.2.17' } }
const env2 = { id: 'lab-b', name: '测试二', array: { ip: '192.0.2.18' } }
const scope = { cwd: '/project', data_root: '/data', run_id: 'run-a' }
const first = { target_key: 'unit/a', hash: 'case-a', variants: [{ variant_id: 'one' }, { variant_id: 'two' }] }
const second = { target_key: 'unit/b', hash: 'case-b' }
const providers = [{ id: 'agent-a', label: 'Agent A', available: true, registered: true }]
const target = { target_key: first.target_key, case_hash: first.hash, title: '检查列表', steps: [{ action: '打开列表' }] }
const attempt = {
  id: 'try-1', name: '第一次核验', run_id: scope.run_id, mode: 'case', status: 'running', environment: env,
  targets: [target], progress: { message: '等待列表加载', step_index: 1 },
}
const result = {
  target_key: first.target_key, business_outcome: 'met', observed_behavior: '列表已显示', cleanup_verified: true,
  coverage: { outcome: 'unverified', observation: '未记录覆盖' },
  steps: [{ step_index: 1, observation: '表头已出现', evidence_command_ids: ['cl-1'] }],
}
const done = { ...attempt, status: 'completed', cleanup: { status: 'ok' }, case_results: [result] }
let environments = [env], locks = {}, current = null, history = [], caseHash = first.hash, opened = 0, refreshed = 0
let lateReply = false, enablePreparation = false, offerLearningModel = true
let directoryReads = 0, automaticGuides
const guide = {
  articleId:'11111111-1111-4111-a111-111111111111', digest:'a'.repeat(64), scope:'s1', topic:'NAS', title:'核对业务回执',
  deployment:'集中式', model:'C1', version:'6.2', revision:2,
}
const directory = { local:false, warning:'', revoked:[{digest:'c'.repeat(64)}], releases:[
  { ...guide, digest:'b'.repeat(64), revision:1, title:'过期稿' },
  guide,
  { ...guide, scope:'s2', digest:'c'.repeat(64), title:'停用稿' },
  { ...guide, scope:'legacy', digest:'f'.repeat(64), title:'旧操作', operation_digest:'a'.repeat(64) },
  { ...guide, scope:'preview', digest:'0'.repeat(64), title:'阅读稿', quality_digest:'a'.repeat(64) },
  { ...guide, scope:'s3', digest:'d'.repeat(64), topic:'Xnet', title:'其他领域' },
  { ...guide, scope:'s4', digest:'e'.repeat(64), articleId:'22222222-2222-4222-a222-222222222222', title:'核对端口' },
] }
const posts = [], reads = []
const response = payload => ({ ok: true, json: async () => ({ status: 'ok', ...payload }) })
const transcript = [
  { command_id: 'cl-1', session_id: 'try-1', phase: 'worker', command: 'raw-record', stdout: 'sample data' },
  { command_id: 'cl-clean', session_id: 'try-1', phase: 'cleanup', stdout: 'state recovered' },
  { command_id: 'cl-v0', target_key: 'v0', phase: 'worker', stdout: 'variant zero receipt' },
  { command_id: 'cl-v1', target_key: 'v1', phase: 'worker', stdout: 'variant one receipt' },
]
globalThis.fetch = async (path, options = {}) => {
  const { pathname, searchParams } = new URL(path, 'http://localhost/')
  if (pathname.endsWith('/manual-topology')) return response({ revision: 0, devices: [], networks: [] })
  if (pathname.endsWith('/environments')) return response({ environments, locks })
  if (pathname.endsWith('/knowledge')) {
    assert.equal(options.method || 'GET', 'GET')
    assert.equal(searchParams.toString(), 'directory=1')
    directoryReads++
    return response(directory)
  }
  if (pathname.endsWith('/fault-injection')) return response({ tasks: [], builds: [] })
  if (pathname.endsWith('/acp-settings')) {
    const body = JSON.parse(options.body)
    posts.push(body)
    return response({ provider_id: body.provider_id, catalog_id: 'cat', current_model: 'default',
      models: [{ id: 'default' }, { id: 'model-a' }, ...(offerLearningModel ? [{ id: 'learn' }] : [])] })
  }
  assert.equal(pathname, '/api/pangea-companion/live-verification')
  if (options.method === 'POST') {
    const body = JSON.parse(options.body)
    posts.push(body)
    if (body.action === 'prepare_case' && enablePreparation) {
      return response({case_hash:caseHash,semantic:{status:'hit',route:'model'},elapsed_ms:7})
    }
    if (body.action === 'start_case') {
      current = { ...attempt, targets: body.target_keys ? [target, { target_key: second.target_key, case_hash: second.hash }]
        : [{ ...target, variant_index: body.variant_index }] }
      if (body.task_hints?.team_digest === guide.digest) current.team_knowledge = guide
      if (body.task_hints?.team_guides) {
        current.team_knowledge_selected = true
        current.team_knowledge_list = body.task_hints.team_guides.map(item =>
          directory.releases.find(row => row.articleId === item.articleId && row.digest === item.digest))
        current.team_knowledge = current.team_knowledge_list[0]
      } else if (automaticGuides) current.team_knowledge_list = automaticGuides
      if (lateReply) throw new Error('启动应答中断')
    } else if (body.action === 'cancel') current = {
      ...current, status: 'cancelled', reference_warnings: ['资料只覆盖部分步骤'],
      skill_generation: { status: 'reused' },
      skill_context: [{ target_key: first.target_key, skills: ['demo'], sources: [
        { kind: '说明', location: 'README.md', line: 26, sha256: 'abc123' },
      ] }, { target_key: 'other', skills: ['extra-demo'], sources: [] }],
      cleanup: { status: 'ok', steps: [{ ok: true, description: '恢复原始状态', command_id: 'cl-clean' }] },
    }
    else throw new Error('unexpected write')
    return response({ task: current })
  }
  if (searchParams.get('action') === 'case_status') {
    reads.push(Object.fromEntries(searchParams))
    return response({ semantic_preparation:enablePreparation, semantic_mode: enablePreparation ? 'enabled' : 'not_granted',
      case_hash: caseHash, locks, providers, task: current, history, transcript })
  }
  if (searchParams.get('view') === 'output') {
    const id = searchParams.get('verify_id')
    const command_id = searchParams.get('command_id')
    const receipt = transcript.find(r => r.command_id === command_id)
    return response({ id, run_id: scope.run_id, command_id, command:receipt.command || '', stdout:receipt.stdout,
      stderr:'', body:'', more:{} })
  }
  if (searchParams.get('verify_id')) {
    const task = [current, ...history].find(t => t.id === searchParams.get('verify_id'))
    return response({ task, transcript })
  }
  return response({ tasks: current ? [current] : [], runs: [], providers, locks })
}

let mount = 0
const render = async (props = {}) => act(async () => root.render(h(CasePanel, {
  key: ++mount, cwd: scope.cwd, dataRoot: scope.data_root, runId: scope.run_id, cases: [first],
  defaultProviderId: 'agent-a', defaultAgentModel: 'model-a', onEnvironment: () => opened++, onReload: () => refreshed++,
  ...props,
})))

try {
  await render()
  assert.deepEqual(reads[0], { ...scope, action: 'case_status', target_key: first.target_key })
  assert.equal(posts.length, 0, 'viewing a case performs no writes or model probes')
  primary('开始核验')
  const parseMode = panel().querySelector('[data-testid="case-parse-mode"]')
  assert.match(parseMode.textContent, /当前业务域未配置语义预读/)
  assert.equal(visible(parseMode), false, 'the parser explanation is secondary')
  assert.equal(fold('执行设置').expanded, false)
  assert.equal(fold('核验条件').expanded, false)
  assert.match(panel().textContent, /测试一/)
  assert.match(panel().querySelector('.cv-endpoints').textContent, /192\.0\.2\.17/)
  assert.equal(visible(hints()), false)
  assert.match((await toggle('核验条件', true)).textContent, /按需探测/)
  assert.equal(hint('阵列业务 IP'), null)
  assert.ok(visible(hint('主机业务 IP')))
  await toggle('核验条件', false)
  await act(async () => { const start = primary('开始核验'); start.click(); start.click() })
  assert.deepEqual(posts, [{ ...scope, action: 'start_case', environment_id: env.id, provider_id: 'agent-a',
    agent_model: 'model-a', execution_effort: 'low', target_key: first.target_key, expected_content_hash: first.hash }])
  primary('停止并清理')
  assert.match(panel().textContent, /第 1 步.*等待列表加载.*打开列表/)
  assert.equal(fold('命令回放').expanded, false)
  const liveCommands = panel().querySelector('[aria-label="实时命令与回显"]')
  assert.ok(visible(liveCommands))
  assert.match(liveCommands.textContent, /raw-record/)
  assert.match(liveCommands.textContent, /sample data/)
  await toggle('操作详情', true)
  const playback = await toggle('命令回放', true)
  assert.equal(fold('操作详情').expanded, false)
  assert.match(playback.textContent, /cl-1|raw-record/)
  await toggle('命令回放', false)
  const saved = current
  current = { ...current, status:'failed', error:'执行器退出', diagnostic: {
    position:'最后一条业务回执之后', worker_count:1, preflight_count:0, cleanup_count:1,
    result_file:'missing', report_file:'verification-report.json', last_command_id:'cl-1' },
    study_summary: { summary:'保留的学习结果' } }
  await render()
  assert.equal(panel().querySelector('[aria-label="实时命令与回显"]'), null)
  assert.match(panel().querySelector('.vwp-root').textContent, /保留的学习结果/)
  assert.match(panel().querySelector('.cv-diag').textContent, /未写入 result.json/)
  const postCount = posts.length
  await act(async () => button('查看最后业务回执 · cl-1').click())
  assert.match(fold('命令回放').content.textContent, /sample data/)
  await act(async () => button('下一条').click())
  assert.match(fold('命令回放').content.textContent, /state recovered/)
  await act(async () => button('上一条').click())
  assert.match(fold('命令回放').content.textContent, /sample data/)
  assert.equal(posts.length, postCount, 'playback cannot execute commands')
  current = { ...saved, cancelling: true, execution_stage: 'cleanup' }
  await render()
  assert.ok(button('正在停止并清理…').disabled)
  assert.equal(button('停止并清理'), undefined)
  current = attempt
  await act(async () => root.render(null))
  await render()
  assert.equal(posts.length, 1, 'leaving and returning only resumes the status read')
  await click('停止并清理')
  assert.deepEqual(posts.at(-1), { action: 'cancel', verify_id: 'try-1', cwd: scope.cwd, data_root: scope.data_root })
  assert.match(container.textContent, /已停止/)
  assert.match(container.textContent, /环境恢复未确认/)
  const diagnostics = container.querySelector('[data-testid="case-diagnostics"]')
  assert.match(diagnostics.querySelector('[data-testid="case-skill-learning"]').textContent, /复用.*项目 Skill/)
  assert.equal(diagnostics.open, false)
  assert.match(diagnostics.textContent, /资料只覆盖部分步骤/)
  assert.match(diagnostics.textContent, /unit\/a · demo/)
  assert.match(diagnostics.textContent, /说明 · README.md · 第 26 行/)
  assert.match(diagnostics.textContent, /SHA-256 abc123/)
  assert.doesNotMatch(diagnostics.textContent, /extra-demo/)
  assert.match(diagnostics.textContent, /恢复原始状态/)
  assert.match(diagnostics.textContent, /state recovered/)
  assert.equal(diagnostics.querySelector('details').open, false)

  current = null
  environments = [{ ...env2, array_model:'C1', firmware_version:'6.2' }]
  const nas = { ...first, domain:'NAS' }
  await render({ cases:[nas] })
  assert.equal(directoryReads, 0, 'opening the case does not load the knowledge library')
  assert.equal(hint('团队指南').value, '')
  await toggle('核验条件', true)
  assert.equal(directoryReads, 1)
  assert.equal(hint('团队指南').options.length, 3)
  assert.match(hint('核验指南').textContent, /自动匹配时优先使用本地 Skill/)
  assert.match(hint('核验指南').textContent, /所选 Agent 将收到引用的指南原文/)
  assert.match(hint('团队指南').textContent, /自动匹配.*核对业务回执.*集中式.*C1.*6.2.*R2.*核对端口/)
  assert.doesNotMatch(hint('团队指南').textContent, /过期稿|停用稿|其他领域|旧操作|阅读稿/)
  assert.equal(hint('团队指南').options[1].disabled, true)
  await select('部署形态', '集中式')
  assert.equal(hint('团队指南').options[1].disabled, false)
  await select('团队指南', guide.digest)
  await fillHint('阵列固件版本', '6.3')
  assert.equal(button('开始核验').disabled, true, 'invalidated selection must not silently become automatic')
  await toggle('核验条件', false)
  assert.match(alerts(), /指南/, 'a collapsed condition must not hide the blocking issue')
  assert.equal(button('开始核验').disabled, true)
  await fillHint('阵列固件版本', '')
  assert.equal(hint('团队指南').value, guide.digest)
  const readsAfterGuide = directoryReads
  await click('开始核验')
  assert.deepEqual(posts.at(-1).task_hints, { deployment:'集中式', team_article_id:guide.articleId, team_digest:guide.digest })
  assert.match(container.textContent, /本次绑定的团队指南.*核对业务回执.*R2/)
  current = null
  await render({ cases:[nas, { ...second, domain:'Xnet' }] })
  assert.equal(hint('团队指南'), null)
  assert.equal(directoryReads, readsAfterGuide, 'a mixed-domain batch does not reload the guide directory')

  const pin = ({ articleId, digest }) => ({ articleId, digest })
  const tool = { scope: 'fio', articleId: '33333333-3333-4333-a333-333333333333', digest: '3'.repeat(64),
    topic: 'FIO', title: '准备读写负载', category: '测试工具', revision: 3 }
  const common = { ...tool, scope: 'path', articleId: '44444444-4444-4444-a444-444444444444', digest: '4'.repeat(64),
    topic: '多路径', title: '恢复主路径', category: '公共操作' }
  const ports = { ...tool, scope: 'ports', articleId: '55555555-5555-4555-a555-555555555555', digest: '5'.repeat(64),
    topic: '接口卡', title: '核对链路', category: '硬件与组网' }
  directory.releases.push(tool, common, ports,
    { ...tool, scope: 'restricted', operation_access: 'host-required', title: '仅在专用宿主执行' },
    { ...tool, scope: 'feature', category: '特性知识', title: '跨领域专属操作' })
  await render({ cases: [nas] })
  await toggle('核验条件', true)
  await select('部署形态', '集中式')
  assert.match(hint('团队指南').textContent, /准备读写负载.*恢复主路径.*核对链路/)
  assert.doesNotMatch(hint('团队指南').textContent, /专用宿主|跨领域专属操作/)
  await select('团队指南', tool.digest)
  await select('团队指南', guide.digest)
  assert.equal(hint('已选指南').childElementCount, 2)
  assert.match(hint('核验指南').textContent, /本次优先使用手选指南/)
  assert.match(hint('核验指南').textContent, /所选 Agent 将收到引用的指南原文/)
  assert.ok([...hint('团队指南').options].find(o => o.value === tool.digest).disabled)
  await fillHint('阵列固件版本', '6.3')
  assert.match(hint('已选指南').textContent, /核对业务回执.*不满足本次条件/)
  assert.ok(button('开始核验').disabled)
  await act(async () => hint('移除 核对业务回执 · R2').click())
  assert.equal(hint('已选指南').childElementCount, 1)
  primary('开始核验')
  await fillHint('阵列固件版本', '')
  await select('团队指南', guide.digest)
  await click('开始核验')
  assert.deepEqual(posts.at(-1).task_hints, { deployment: '集中式', team_guides: [pin(tool), pin(guide)] })
  const bound = () => panel().querySelector('[data-testid="case-bound-guides"]')
  assert.match(bound().textContent, /手动选择.*准备读写负载.*R3.*核对业务回执.*R2/)
  assert.equal(bound().querySelectorAll('li').length, 2, 'do not duplicate a legacy first binding')

  current = null
  const batchCases = [nas, { ...second, domain: 'NAS' }]
  await render({ cases: batchCases })
  await toggle('核验条件', true)
  await select('团队指南', tool.digest)
  await select('团队指南', common.digest)
  await toggle('核验条件', false)
  const newer = { ...tool, revision: 4, digest: '6'.repeat(64) }
  directory.releases.push(newer)
  await toggle('核验条件', true)
  assert.match(hint('已选指南').textContent, /准备读写负载.*R3.*所选版本已不可用/)
  assert.ok(button('核验所选 2 条').disabled, 'a superseded pin needs an explicit decision')
  await act(async () => hint('移除 准备读写负载 · R3').click())
  await select('团队指南', newer.digest)
  await click('核验所选 2 条')
  assert.deepEqual(posts.at(-1).task_hints, { team_guides: [pin(common), pin(newer)] })
  assert.deepEqual(posts.at(-1).target_keys, batchCases.map(row => row.target_key))
  assert.match(bound().textContent, /手动选择.*恢复主路径.*准备读写负载.*R4/)

  current = null
  await render({ cases: batchCases })
  await toggle('核验条件', true)
  await select('团队指南', ports.digest)
  await select('团队指南', common.digest)
  await click('清空并恢复自动匹配')
  assert.equal(hint('已选指南'), null)
  assert.match(hint('核验指南').textContent, /自动匹配时优先使用本地 Skill/)
  automaticGuides = [ports, newer]
  await click('核验所选 2 条')
  assert.equal(posts.at(-1).task_hints, undefined, 'automatic mode leaves all selection to the host')
  assert.match(bound().textContent, /自动组合.*核对链路.*准备读写负载.*R4/)
  automaticGuides = undefined

  current = null
  const more = Array.from({ length: 13 }, (_, i) => ({ ...tool, scope: 'more-' + i,
    articleId: '90909090-9090-4090-a090-' + String(i).padStart(12, '0'), digest: String(i + 70).padStart(64, '0'),
    title: '测试工具样本 ' + i }))
  directory.releases.push(...more)
  await render({ cases: [nas] })
  await toggle('核验条件', true)
  await fillHint('筛选团队指南', 'FIO 样本 12')
  assert.equal(hint('团队指南').options.length, 2)
  await select('团队指南', more[12].digest)
  assert.equal(hint('筛选团队指南').value, '')
  for (const item of more.slice(0, 11)) await select('团队指南', item.digest)
  assert.equal(hint('已选指南').childElementCount, 12)
  assert.ok(hint('团队指南').disabled)
  await click('清空并恢复自动匹配')
  assert.ok(!hint('团队指南').disabled)

  environments = [env, env2]
  current = null
  await render()
  assert.ok(button('开始核验').disabled)
  assert.match(panel().textContent, /请选择测试环境/)
  assert.equal(hints(), null, 'select an environment before entering task-specific values')
  await select('本次核验环境', env.id)
  await fillHint('主机业务 IP', '192.0.2.33')
  await fillHint('已有业务资源', 'previous resource')
  await select('本次核验环境', env2.id)
  assert.equal(hint('主机业务 IP'), null)
  assert.equal(hint('已有业务资源').value, '')
  await select('本次核验环境', env.id)
  assert.equal(hint('主机业务 IP').value, '', 'returning to a previous environment must not restore its old values')
  await select('本次核验环境', env2.id)
  await fillHint('阵列业务端口', 'previous port')
  await select('核验参数变体', '0')
  assert.equal(reads.at(-1).variant_index, '0')
  assert.equal(container.querySelector('[aria-label="本次核验环境"]').value, env2.id)
  assert.equal(hint('阵列业务端口').value, '', 'hints do not cross variant boundaries')
  const priorWrites = posts.length
  await fillHint('阵列型号', '  fixture  ')
  await fillHint('阵列固件版本', '3.7')
  await fillHint('目标控制器', '0')
  await fillHint('阵列业务端口', '0控1槽0口')
  await fillHint('阵列业务 IP', '2001:db8::5')
  await fillHint('已有业务资源', '   ')
  await fillHint('其他环境信息', '已挂载')
  assert.match(panel().textContent, /已填 6 项/)
  assert.equal(posts.length, priorWrites, 'editing task hints does not trigger model discovery or save an environment')
  await click('开始核验')
  assert.equal(posts.at(-1).environment_id, env2.id)
  assert.equal(posts.at(-1).variant_index, 0)
  assert.deepEqual(posts.at(-1).task_hints, {
    array_model: 'fixture', firmware_version: '3.7', controller: '0', array_port: '0控1槽0口', array_ip: '2001:db8::5', notes: '已挂载',
  })
  assert.equal(hints(), null)
  assert.ok(button('停止并清理'))

  environments = []
  current = null
  await render()
  primary('配置测试环境')
  await select('核验参数变体', '1')
  assert.equal(reads.at(-1).variant_index, '1', 'past attempts remain accessible without a configured device')
  await click('配置测试环境')
  assert.equal(opened, 1)
  environments = [env]
  locks = { [env.host.ip]: { id: 'other' } }
  await click('重新读取状态')
  assert.ok(button('开始核验').disabled)
  locks = {}
  caseHash = 'newer-case'
  await render()
  assert.ok(button('开始核验').disabled)
  assert.equal(refreshed, 1, 'a changed source automatically reloads the original case')
  await click('刷新原用例')
  assert.equal(refreshed, 2)
  caseHash = first.hash
  current = { ...done, run_id: 'wrong-run' }
  await render()
  assert.match(container.textContent, /核验记录与当前用例不一致/)
  assert.ok(visible(panel().querySelector('[aria-label="核验参数变体"]')))
  assert.doesNotMatch(container.textContent, /列表已显示/)
  current = { ...done, targets: [{ ...target, variant_index: 1 }] }
  await render()
  assert.ok(button('开始核验').disabled)
  assert.doesNotMatch(container.textContent, /列表已显示/)

  current = null
  await render({ defaultAgentModel: 'removed-model' })
  await toggle('执行设置', true)
  await toggle('历史记录', true)
  assert.ok(button('开始核验').disabled)
  assert.match(alerts(), /模型已不在当前列表/)
  await click('选择模型')
  await select('用例执行模型', 'model-a')
  primary('开始核验')

  current = done
  environments = [env, env2]
  await render()
  await select('本次核验环境', env2.id)
  primary('确认本次目标')
  const beforeRestore = posts.length
  await click('恢复原选择')
  assert.equal(panel().querySelector('[aria-label="本次核验环境"]').value, env.id)
  assert.equal(posts.length, beforeRestore)
  primary('再次核验')
  environments = [env]
  current = { ...done, environment: { id: env.id, name: '上次实验室', host_ip: '192.0.2.91' } }
  await render()
  assert.match(alerts(), /上次使用的管理地址已变更.*192\.0\.2\.91/)
  assert.match(panel().querySelector('.cv-endpoints').textContent, /192\.0\.2\.17/)
  primary('确认本次目标')
  assert.ok(!visible(button('再次核验')))
  const launches = posts.filter(p => p.action === 'start_case').length
  await toggle('执行设置', true)
  await select('Skill 学习模型', 'learn')
  await toggle('执行设置', false)
  primary('确认本次目标')
  assert.ok(!visible(button('再次核验')), 'model selection does not confirm the changed target')
  offerLearningModel = false
  await toggle('执行设置', true)
  assert.match(container.textContent, /原模型不可用/)
  await click('确认本次目标')
  assert.equal(posts.filter(p => p.action === 'start_case').length, launches, 'confirming the target never starts execution')
  await toggle('执行设置', false)
  assert.match(alerts(), /模型/, 'an unavailable learning model remains visible with settings collapsed')
  assert.ok(button('再次核验').disabled, 'confirming the target cannot bypass an unavailable learning model')
  await toggle('执行设置', true)
  await select('Skill 学习模型', '')
  primary('再次核验')
  await act(async () => button('再次核验').dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 2 })))
  assert.equal(posts.filter(p => p.action === 'start_case').length, launches, 'second click cannot submit a confirmed target')
  assert.match(panel().querySelector('.cv-last').textContent, /上次实验室/)

  current = { ...attempt, status: 'blocked', preflight: { ok: true }, error: '业务进程不可用' }
  await render()
  assert.match(container.textContent, /环境阻断.*业务进程不可用/)
  assert.doesNotMatch(container.textContent, /预检阻断|预检未通过/)

  current = done
  history = [{ ...done, id: 'try-0', case_results: [{ ...result, business_outcome: 'not_met', observed_behavior: '上次未出现' }],
    cleanup: { status: 'failed' } }, { ...done, id: 'wrong-version', targets: [{ ...target, case_hash: 'old' }] }]
  await render()
  assert.match(panel().querySelector('.cv-results').textContent, /业务结果满足预期.*覆盖未证实.*环境恢复已核实.*风险未作判定/)
  assert.equal(fold('核验依据').expanded, false)
  assert.match((await toggle('核验依据', true)).textContent, /表头已出现/)
  assert.match(container.textContent, /业务 · 满足预期/)
  assert.match(container.textContent, /覆盖 · 未证实/)
  assert.match(container.textContent, /环境恢复 · 已核实/)
  assert.match(container.textContent, /风险 · 未作判定/)
  assert.match(container.textContent, /表头已出现/)
  assert.equal(container.querySelector('pre')?.closest('details')?.open, false)
  assert.doesNotMatch([...container.querySelectorAll('summary')].map(s => s.textContent).join(''), /raw-record/)
  assert.equal(fold('历史记录').expanded, false)
  const historyPanel = await toggle('历史记录', true)
  assert.equal(fold('核验依据').expanded, false)
  assert.doesNotMatch(historyPanel.textContent, /wrong-version/)
  assert.ok(visible(button('测试一 · try-0')))
  await click('测试一 · try-0')
  assert.ok(visible(fold('历史记录').content.querySelector('.cv-reason')))
  assert.match(fold('历史记录').content.textContent, /上次未出现/)
  assert.match(container.textContent, /业务 · 不满足预期/)
  assert.match(container.textContent, /环境恢复 · 失败/)
  assert.equal((container.textContent.match(/sample data/g) || []).length, 1, 'receipts never cross sessions')
  assert.equal(container.querySelector('[data-testid="step-readings"]'), null)

  const reading = (command_id, data, overrides) => ({
    command_id, phase: 'worker', session_id: done.id, target_key: 'v0', variant_index: 0,
    exit_code: 0, success: true, stdout: JSON.stringify(data), ...overrides,
  })
  const samples = [
    reading('start', { rc: 'OK', data: { pin: 'J-A', phase: 'LIVE', veil: true, done: 6, good: 6, bad: 0 } }),
    reading('advance', { data: { tick: 5 } }),
    reading('state', { data: { placement: 'remote', healthy: false } }),
    reading('end', { data: { pin: 'J-A', done: 15, good: 6, bad: 9 } }),
    reading('count', { queue_id: 'q1', requests: 17 }),
    reading('foreign', { count: 99 }, { session_id: 'other' }),
    reading('wrong-target', { count: 99 }, { target_key: 'v1' }),
    reading('wrong-variant', { count: 99 }, { variant_index: 1 }),
    reading('cleanup', { count: 99 }, { phase: 'cleanup' }),
    reading('failed', { count: 99 }, { exit_code: 1 }),
    reading('blocked', { count: 99 }, { blocked: true }),
    reading('uncited', { count: 99 }),
  ]
  transcript.push(...samples)
  const expanded = {
    ...done, targets: [{ ...target, variants: first.variants }], case_results: [
      { ...result, variant_index: 0, execution_target_key: 'v0', evidence_command_ids: ['cl-v0', 'cl-v1'],
        steps: [{ step_index: 1, observation: '模型误写 bad=88',
          evidence_command_ids: samples.slice(0, -1).map(r => r.command_id).reverse() }] },
      { ...result, variant_index: 1, execution_target_key: 'v1', steps: [], evidence_command_ids: ['cl-v1'], business_outcome: 'not_met' },
    ],
  }
  current = expanded
  history = []
  await render()
  const variants = [...container.querySelectorAll('[aria-label^="业务核验结果"]')]
  assert.equal(variants.length, 2)
  assert.match(variants[0].textContent, /变体 1 · one/)
  assert.match(variants[0].textContent, /满足预期/)
  assert.match(variants[0].textContent, /variant zero receipt/)
  assert.doesNotMatch(variants[0].textContent, /variant one receipt/)
  const readings = variants[0].querySelector('[data-testid="step-readings"]')
  assert.deepEqual([...readings.querySelectorAll('div')].map(el => el.textContent), [
    'start · pin=J-A phase=LIVE veil=true done=6 good=6 bad=0',
    'advance · tick=5',
    'state · placement=remote healthy=false',
    'end · pin=J-A done=15 good=6 bad=9',
    'count · queue_id=q1 requests=17',
  ])
  assert.match(variants[0].textContent, /模型误写 bad=88/, 'original observation is preserved')
  assert.equal(variants[1].querySelector('[data-testid="step-readings"]'), null)
  assert.match(variants[1].textContent, /变体 2 · two/)
  assert.match(variants[1].textContent, /不满足预期/)
  assert.match(variants[1].textContent, /variant one receipt/)
  current = { ...attempt, targets: expanded.targets, progress: { ...attempt.progress, variant_index: 1 } }
  await render()
  assert.match(container.textContent, /变体 2 · two · 第 1 步/)

  for (const [status, expected] of [['unknown', '未确认'], ['changed', '网络仍有变化'], ['unchanged', '已核实']]) {
    current = { ...done, cleanup: { status: 'ok', network_check: { status } } }
    history = []
    await render()
    const summary = panel().querySelector('.cv-results').textContent
    assert.ok(summary.includes('业务结果满足预期'))
    assert.ok(summary.includes('环境恢复' + expected), summary)
  }
  current = { ...done, cleanup: { status: 'ok', post_check: { pid_changed: true } } }
  history = []
  await render()
  assert.match(container.textContent, /恢复检查发现进程已变化/)
  assert.match(container.textContent, /环境恢复 · 未确认/)
  await render({ cases: [first, second] })
  assert.doesNotMatch(container.textContent, /列表已显示/, 'one previous case is not a batch result')
  primary('核验所选 2 条')
  assert.equal(fold('核验条件').expanded, false)
  assert.equal(fold('执行设置').expanded, false)
  assert.equal(container.querySelector('[aria-label="核验参数变体"]'), null)
  await fillHint('主机业务 IP', '192.0.2.42')
  await fillHint('主机业务网口', 'ens3')
  await fillHint('已有业务资源', 'vol1')
  lateReply = true
  await click('核验所选 2 条')
  assert.deepEqual(posts.at(-1).task_hints, { host_ip: '192.0.2.42', host_nic: 'ens3', resources: 'vol1' })
  assert.deepEqual(posts.at(-1).target_keys, [first.target_key, second.target_key])
  assert.deepEqual(posts.at(-1).expected_content_hashes, { [first.target_key]: first.hash, [second.target_key]: second.hash })
  assert.ok(button('停止整批并清理（2 条）'), 'a lost launch response is reconciled before offering another start')
  primary('停止整批并清理（2 条）')
  await click('停止整批并清理（2 条）')
  assert.deepEqual(posts.at(-1), { action: 'cancel', verify_id: 'try-1', cwd: scope.cwd, data_root: scope.data_root })
  assert.match(panel().textContent, /已停止/)

  current = { ...done, targets: [target, { target_key: second.target_key, case_hash: second.hash, title: '检查路径' }],
    case_results: [result, { ...result, target_key: second.target_key, business_outcome: 'not_met',
      observed_behavior: '路径 A 未恢复流量', cleanup_verified: false }] }
  await render({ cases: [first, second] })
  const summary = panel().querySelector('.cv-summary')
  assert.equal(summary.querySelector('[data-tone="ok"]').textContent, '1 项满足预期')
  assert.equal(summary.querySelector('[data-tone="error"]').textContent, '1 项不满足预期')
  assert.match(summary.textContent, /环境恢复未确认/)
  assert.match(summary.textContent, /检查路径 · 路径 A 未恢复流量/)
  assert.equal(fold('核验依据').expanded, false)
  const batchRun = current
  current = { ...done, id:'later-single', targets:[target] }
  history = [current, batchRun]
  await render({ cases: [first, second] })
  assert.match(panel().querySelector('.cv-summary').textContent, /检查路径 · 路径 A 未恢复流量/)
  current = batchRun
  history = []
  current.case_results = [result]
  await render({ cases: [first, second] })
  assert.match(alerts(), /1 条用例未取得结果/)
  current = null
  await render({ cases: [first], selectionCount: 3 })
  primary('核验所选 1 条')

  current = { ...done, cleanup: { status: 'ok', network_check: { status: 'unknown' } } }
  await act(async () => root.render(h(Workspace, { cwd: scope.cwd, dataRoot: scope.data_root })))
  assert.match(container.textContent, /用例核验/)
  assert.match(container.textContent, /结果已保存/)
  await select('核验任务状态筛选', 'issues')
  assert.match(container.textContent, /网络复查未采全/)
  await select('核验任务状态筛选', 'recovery')
  await click('第一次核验')
  assert.ok(button('用例结果'))
  assert.equal(button('确认归档'), undefined)
  assert.match(container.textContent, /业务 · 满足预期/)
  assert.match(container.textContent, /环境恢复：待核实/)
  await click('查看恢复依据')
  assert.match(container.querySelector('[data-testid="network-recovery"]').textContent, /信息不全/)
  await act(async () => root.render(h(Workspace, { cwd: scope.cwd, dataRoot: scope.data_root,
    draft: { requestId: 1, mode: 'configure_environment' } })))
  assert.ok(container.querySelector('[aria-label="设备名称"]'))
  assert.ok(button('SSH 自动采集'))

  // Preparation is host opt-in. No environment, instructions or client
  // supplied actions should go to this route.
  current = null
  enablePreparation = true
  caseHash = first.hash
  const previous = posts.length
  await render()
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)) })
  assert.deepEqual(posts.slice(previous), [{action:'prepare_case', ...scope, target_key:first.target_key, expected_content_hash:first.hash}])
  assert.match(container.querySelector('[data-testid="case-preparation"]').textContent, /语义模型.*缓存命中.*7 毫秒/)
} finally {
  await act(async () => root.unmount())
  await window.happyDOM.close()
}
