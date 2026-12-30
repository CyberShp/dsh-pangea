import assert from 'node:assert/strict'
import test from 'node:test'
import { createFaultInjectionHome } from '../src/fault-injection-view.js'
import { BuildPackages } from '../src/build-packages-view.js'
import { createExecutionDesk } from '../src/execution-desk.js'
import { BuildBindingPanel } from '../src/intranet-build-view.js'
import { activitySnapshot } from '../src/verification-activity.js'

const scope = { cwd: '/workspace', data_root: '/workspace/data' }
const target = { run_id: 'one', task_id: 'same', build_id: 'build-one' }
const skill = { id: 'lab-skill', kind: 'skill', name: '本地构建', tools: ['start', 'status', 'artifacts', 'cancel'] }
const mcp = { id: 'lab-mcp', kind: 'mcp', name: '项目构建', tools: ['build_start', 'build_status', 'get_output'] }
const binding = {
  provider_id: skill.id, tools: Object.fromEntries(skill.tools.map(tool => [tool, tool])),
  poll_seconds: 60, timeout_minutes: 180, allow_agent: false,
}
const row = run_id => ({
  id: 'same', name: '测试 ' + run_id, run_id, status: 'ready', repo_ids: ['core'], includable: true, result_saved: true,
  latest_pushed_build: { build_id: 'build-' + run_id, status: 'pushed', created_at: '2026-01-01T12:00:00Z' },
})
const job = (state, attempt = 1) => ({
  request_id: 'request-' + attempt, job_id: 'ci-' + attempt, build_id: target.build_id, attempt,
  state, provider: skill.name, updated_at: '2026-01-01T12:10:00Z', can_cancel: true,
})
const success = (attempt = 1) => ({
  ...job('succeeded', attempt), registered: true, progress: 100,
  artifacts: [{ package_id: 'package-' + attempt, package_sha256: 'a'.repeat(64), artifact_ref: 'ref-' + attempt }],
})

function ui(name, run) {
  test(name, async t => {
    let Window
    try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
    catch (e) {
      if (e.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw e
      return t.skip('React DOM test dependencies not installed')
    }
    const window = new Window({ url: 'http://localhost/' })
    Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
    const React = await import('react')
    const { act } = React
    const { createRoot } = await import('react-dom/client')
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.abort() })
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    const state = {
      tasks: [row('one'), row('two')], config: { binding, providers: [skill, mcp], revision: 'v1' },
      settings: { auto_fetch: true, directory: '', root: 'D:/builds', free_bytes: 2 ** 32, can_fetch: true },
      packages: [],
      jobs: { one: [], two: [] }, posts: [], reads: [], unexpected: [],
    }
    state.events = []
    window.addEventListener('pangea-bindings-changed', e => state.events.push(e.detail.source))
    const ok = data => Response.json({ status: 'ok', ...data })
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const { pathname, searchParams } = new URL(url, window.location.href)
      if (pathname === '/api/pangea-companion/fault-injection') {
        if (options.method === 'POST') {
          const body = JSON.parse(options.body)
          state.posts.push(body)
          if (state.post) return ok(await state.post(body))
        } else {
          const q = Object.fromEntries(searchParams)
          state.reads.push(q)
          const task = state.tasks.find(r => r.run_id === q.run_id && q.task_id === r.id)
          if (q.view === 'overview') return ok({ tasks: state.tasks })
          if (q.view === 'pipeline-packages') return ok({ settings: state.settings, packages: await state.packages })
          if (q.view === 'pipeline-config') return ok(state.config)
          if (task && q.view === 'activity') return ok({ activity: activitySnapshot('injection', task) })
          if (task && q.build_id === task.latest_pushed_build.build_id) {
            if (q.view === 'pipeline') return ok({ detail: { ...q, status: 'pushed', skill: { request: { build_id: q.build_id } },
              pipeline_url: 'https://ci.example.test/pipeline', ...state.detail } })
            if (q.view === 'pipeline-jobs') return ok({ jobs: await (state.jobs[q.run_id]) })
          }
        }
      }
      state.unexpected.push([url, options.body])
      return Response.json({ status: 'error', error: 'unexpected route' }, { status: 400 })
    })
    const button = label => [...container.querySelectorAll('button')].find(el => el.textContent === label && !el.closest('[hidden]'))
    const click = label => act(async () => {
      assert.ok(button(label) && !button(label).disabled, 'missing or disabled ' + label + ' ' + container.textContent)
      button(label).click()
    })
    const field = name => container.querySelector('[aria-label="' + name + '"]')
    const change = (name, value) => act(async () => {
      const input = field(name)
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
      input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
    const Desk = createExecutionDesk(React)
    function Workspace({ run_id, visible }) {
      const [settings, show] = React.useState(false)
      const h = React.createElement
      return h(React.Fragment, null,
        h('div', { hidden: settings }, h(Desk, {
          cwd: scope.cwd, dataRoot: scope.data_root, initialKind: 'injection', initialTask: { run_id, id: 'same' },
          visible: visible && !settings, onOpenBindings: () => show(true),
        })),
        settings && h(React.Fragment, null,
          h('button', { onClick: () => show(false) }, '返回原页面'),
          h(BuildBindingPanel, { React, scope, visible })))
    }
    const render = (run_id = 'one', visible = true) => act(async () => root.render(React.createElement(Workspace, { run_id, visible })))
    const Home = createFaultInjectionHome(React)
    const home = (visible = true) => act(async () => root.render(React.createElement(Home, {
      cwd: scope.cwd, dataRoot: scope.data_root, visible, ExecutionDesk: Desk,
    })))
    const settingsPage = (location = scope, visible = true) => act(async () =>
      root.render(React.createElement(BuildPackages, { React, scope: location, visible, settingsOpen: true })))
    const enter = async (id = 'one') => { await render(id); await click('内网构建'); await click('流水线') }
    await run({ state, click, button, enter, render, home, settingsPage, act, change, field, container, tick: () => act(async () => t.mock.timers.tick(4100)) })
    assert.deepEqual(state.unexpected, [])
  })
}

ui('未创建任务时可以绑定 Skill，检查连接不启动构建，默认关闭 Agent，并可解除绑定',
  async ({ state, render, click, container, change, button }) => {
    state.tasks = []
    state.config.binding = null
    state.post = body => {
      if (body.action === 'pipeline-bind') state.config = { ...state.config, binding: body.binding, revision: 'v2' }
    }
    await render()
    assert.deepEqual(state.reads.map(q => q.view), ['overview'])
    assert.equal(button('构建设置'), undefined)
    await click('前往流程绑定')
    await click('选择构建服务')
    assert.match(container.textContent, /执行本机脚本/)
    assert.equal(container.querySelector('input[type=checkbox]').checked, false)
    await change('轮询间隔（秒）', '4')
    assert.ok(button('检查连接').disabled)
    await change('轮询间隔（秒）', '60')
    await click('检查连接')
    assert.match(container.textContent, /连接检查通过/)
    await click('保存绑定')
    assert.match(container.textContent, /本地构建.*仅手动启动/)
    await click('修改绑定')
    await click('解除绑定')
    assert.equal(state.posts.length, 2)
    await click('确认解绑')
    assert.match(container.textContent, /未绑定构建服务/)
    assert.deepEqual(state.events, ['build', 'build'])
    assert.deepEqual(state.posts, [
      { ...scope, action: 'pipeline-check', revision: 'v1', binding },
      { ...scope, action: 'pipeline-bind', revision: 'v1', binding },
      { ...scope, action: 'pipeline-bind', revision: 'v2', binding: null },
    ])
  })

ui('MCP 只提交下拉列表映射及策略，禁用缺失和重复工具，切换服务不继承 Agent 权限',
  async ({ state, enter, click, field, button, act, container, change }) => {
    state.config.binding = { ...binding, allow_agent: true }
    state.post = body => { state.config = { ...state.config, binding: body.binding, revision: 'v2' } }
    await enter()
    assert.equal(button('构建设置'), undefined)
    assert.equal(field('构建服务'), null)
    await click('前往流程绑定')
    await click('修改绑定')
    const agent = () => container.querySelector('input[type=checkbox]')
    assert.equal(agent().checked, true)
    await change('构建服务', mcp.id)
    assert.equal(agent().checked, false)
    assert.equal(field('启动构建工具').value, 'build_start')
    assert.ok(button('保存绑定').disabled)
    await change('读取产物工具', 'build_status')
    assert.ok(button('保存绑定').disabled)
    await change('读取产物工具', 'get_output')
    await change('跟踪超时（分钟）', '1441')
    assert.ok(button('保存绑定').disabled)
    await change('跟踪超时（分钟）', '120')
    await change('轮询间隔（秒）', '10')
    await act(async () => agent().click())
    await click('保存绑定')
    assert.deepEqual(state.posts, [{ ...scope, action: 'pipeline-bind', revision: 'v1', binding: {
      provider_id: mcp.id, tools: { start: 'build_start', status: 'build_status', artifacts: 'get_output' },
      allow_agent: true, timeout_minutes: 120, poll_seconds: 10,
    } }])
    assert.match(container.textContent, /项目构建.*MCP.*Agent 可启动/)
    await click('返回原页面')
    assert.ok(button('打开已配置流水线'))
    assert.ok(button('前往流程绑定'))
    assert.equal(field('构建服务'), null)
    assert.match(container.textContent, /项目构建.*MCP.*Agent 可启动/)
  })

const downloader = { id: 'fetch-only', kind: 'skill', name: '研发制品下载', fetch: true, fetch_only: true }
const ordinary = {
  ...skill, id: 'ordinary', name: '内网流水线', execution: 'agent', fetch: true, modelInvocable: true,
  note: '未声明协议，实际支持的操作由 Skill 决定。',
  agents: [{ id: 'pangea-nga', label: 'NGA' }, { id: 'lab-agent', label: '实验室助手' }],
}

ui('已安装的普通 Skill 可分别选择执行构建和取包的外部 Agent，不自动授权发起构建',
  async ({ state, render, click, field, change, act }) => {
    state.tasks = []
    state.config = { binding: null, revision: 'v1', providers: [ordinary, skill, mcp], fetch_providers: [ordinary, downloader] }
    state.post = body => {
      if (body.action === 'pipeline-check') return { compatible: true }
      if (body.action === 'pipeline-bind') state.config.binding = { ...body.binding, fetch: true }
      if (body.action === 'pipeline-fetch-bind') state.config.fetch_binding = body.fetch_binding
      state.config.revision = 'v' + state.posts.length
      return state.config
    }
    await render()
    await click('前往流程绑定')
    await click('选择构建服务')
    assert.deepEqual([...field('构建服务').options].map(o => o.textContent),
      ['Agent 执行 · 内网流水线', '协议执行 · 本地构建', 'MCP · 项目构建'])
    assert.equal(field('构建 Agent').value, ordinary.agents[0].id)
    assert.ok(field('构建设置').textContent.includes(ordinary.note))
    assert.match(field('构建设置').textContent, /默认模型.*手动发起的构建仍由 Agent 执行/)
    const toggle = () => field('构建设置').querySelector('.iw-ci-consent input')
    assert.equal(toggle().checked, false)
    await act(async () => toggle().click())
    await change('构建 Agent', 'lab-agent')
    assert.equal(toggle().checked, false)
    await click('检查绑定')
    assert.match(field('构建设置').textContent, /未运行 Agent 或连接内网流水线/)
    await click('保存绑定')
    assert.deepEqual(state.posts, ['pipeline-check', 'pipeline-bind'].map(action => ({
      ...scope, action, revision: 'v1', binding: { ...binding, provider_id: ordinary.id, agent_provider: 'lab-agent' },
    })))
    assert.match(field('打桩自动构建').textContent, /内网流水线.*Agent 执行.*实验室助手.*仅手动启动/)
    assert.match(field('构建包获取').textContent, /跟随构建 Skill.*内网流水线.*Agent 执行.*实验室助手/)
    await click('修改取包方式')
    await change('取包方式', 'skill')
    assert.deepEqual([...field('取包 Skill').options].map(o => o.textContent),
      ['请选择取包 Skill', 'Agent 执行 · 内网流水线', '协议执行 · 研发制品下载'])
    await change('取包 Skill', ordinary.id)
    assert.equal(field('取包 Agent').value, 'pangea-nga')
    assert.ok(field('取包设置').textContent.includes(ordinary.note))
    assert.match(field('取包设置').textContent, /默认模型/)
    await click('保存取包方式')
    assert.deepEqual(state.posts[2], { ...scope, action: 'pipeline-fetch-bind', revision: 'v2',
      fetch_binding: { mode: 'skill', provider_id: ordinary.id, agent_provider: 'pangea-nga' } })
    assert.match(field('构建包获取').textContent, /内网流水线.*Agent 执行.*NGA/)
    await click('修改取包方式')
    await change('取包 Agent', 'lab-agent')
    await click('保存取包方式')
    assert.equal(state.posts[3].fetch_binding.agent_provider, 'lab-agent')
    await click('修改取包方式')
    assert.equal(field('取包 Agent').value, 'lab-agent')
    await change('取包 Skill', downloader.id)
    assert.equal(field('取包 Agent'), null)
    await click('保存取包方式')
    assert.deepEqual(state.posts[4].fetch_binding, { mode: 'skill', provider_id: downloader.id })
    await click('修改绑定')
    assert.equal(field('构建 Agent').value, 'lab-agent')
    await change('构建服务', skill.id)
    assert.equal(field('构建 Agent'), null)
    await click('保存绑定')
    assert.deepEqual(state.posts[5].binding, binding)
  })

ui('已绑定的外部 Agent 消失后禁止自动切换和发起构建，重新选择后按宿主权限保存',
  async ({ state, enter, click, button, field, change }) => {
    const limited = { ...ordinary, modelInvocable: false }
    state.config = {
      revision: 'v1', providers: [limited], fetch_providers: [limited],
      binding: { ...binding, provider_id: ordinary.id, agent_provider: 'gone' },
      fetch_binding: { mode: 'skill', provider_id: ordinary.id, agent_provider: 'gone' },
    }
    state.post = body => {
      if (body.binding) state.config.binding = body.binding
      if (body.fetch_binding) state.config.fetch_binding = body.fetch_binding
      state.config.revision = 'v' + (state.posts.length + 1)
      return state.config
    }
    await enter()
    assert.ok(button('启动构建').disabled)
    await click('前往流程绑定')
    assert.match(field('打桩自动构建').textContent, /原 Agent 不可用/)
    assert.match(field('构建包获取').textContent, /原 Agent 不可用/)
    await click('修改绑定')
    assert.equal(field('构建 Agent').value, 'gone')
    assert.ok(button('检查绑定').disabled && button('保存绑定').disabled)
    assert.ok(field('构建设置').querySelector('.iw-ci-consent input').disabled)
    await change('构建 Agent', 'pangea-nga')
    await click('保存绑定')
    assert.equal(state.posts[0].binding.allow_agent, false)
    await click('修改取包方式')
    assert.equal(field('取包 Agent').value, 'gone')
    assert.ok(button('保存取包方式').disabled)
    await change('取包 Agent', 'lab-agent')
    await click('保存取包方式')
    assert.equal(state.posts[1].fetch_binding.agent_provider, 'lab-agent')
    await click('返回原页面')
    assert.equal(button('启动构建').disabled, false)
  })

ui('构建与取包仅展示各自的不可用原因，空列表保留刷新入口，缺失的 Agent 不生成默认权限',
  async ({ state, render, click, field, change, button }) => {
    state.tasks = []
    state.config = {
      binding: null, revision: 'v1', providers: [], fetch_providers: [],
      build_issues: [{ name: '仅取包', reason: '不提供构建能力' }, { name: '服务扫描', reason: 'MCP 连接超时' }],
      fetch_issues: [{ name: '仅构建', reason: '缺少取包脚本' }, { name: '执行器', reason: '未发现外部 Agent' }],
    }
    await render()
    await click('前往流程绑定')
    const build = field('构建服务检查结果')
    const fetch = field('取包技能检查结果')
    assert.ok(build.closest('details').open && fetch.closest('details').open)
    assert.match(build.textContent, /仅取包.*不提供构建能力.*MCP 连接超时/)
    assert.doesNotMatch(build.textContent, /缺少取包脚本/)
    assert.match(fetch.textContent, /仅构建.*缺少取包脚本.*未发现外部 Agent/)
    assert.doesNotMatch(fetch.textContent, /MCP 连接超时/)
    await click('选择构建服务')
    assert.ok(field('构建服务').disabled && button('保存绑定').disabled)
    state.config.providers = [{ ...ordinary, agents: [] }]
    state.config.build_issues = []
    await click('刷新服务列表')
    await change('构建服务', ordinary.id)
    assert.equal(field('构建服务检查结果'), null)
    assert.ok(field('构建 Agent').disabled && button('保存绑定').disabled)
    await click('取消')
    await click('修改取包方式')
    await change('取包方式', 'skill')
    assert.ok(field('取包 Skill').disabled)
    assert.match(field('取包设置').textContent, /未发现支持取包的 Skill/)
    state.config.fetch_providers = [{ ...ordinary, agents: [] }]
    await click('刷新取包列表')
    await change('取包 Skill', ordinary.id)
    assert.ok(field('取包 Agent').disabled && button('保存取包方式').disabled)
    state.config.fetch_providers = [ordinary]
    await click('刷新取包列表')
    assert.equal(field('取包 Agent').value, 'pangea-nga')
    assert.equal(button('保存取包方式').disabled, false)
    assert.deepEqual(state.posts, [])
  })

ui('构建包获取与打桩自动构建同级，默认跟随，独立取包与构建分开保存并共享最新设置版本',
  async ({ state, render, click, field, change, button, act }) => {
    state.tasks = []
    state.config.binding = { ...binding, fetch: true }
    state.config.providers = [{ ...skill, fetch: true }, mcp]
    state.config.fetch_providers = [downloader, state.config.providers[0], mcp, skill]
    state.post = body => {
      assert.equal(body.revision, state.config.revision)
      if (body.action === 'pipeline-fetch-bind') state.config.fetch_binding = body.fetch_binding
      if (body.action === 'pipeline-bind') state.config.binding = body.binding
      state.config.revision = 'v' + (state.posts.length + 1)
      return state.config
    }
    await render()
    await click('前往流程绑定')
    const card = field('构建包获取')
    assert.equal(card.parentElement, field('打桩自动构建').parentElement)
    assert.match(card.textContent, /跟随构建 Skill.*本地构建/)
    await click('修改取包方式')
    assert.ok(button('修改绑定').disabled)
    assert.equal(field('取包方式').value, 'follow')
    await change('取包方式', 'skill')
    assert.deepEqual([...field('取包 Skill').options].map(o => o.value), ['', downloader.id, skill.id])
    assert.ok(button('保存取包方式').disabled)
    await change('取包 Skill', downloader.id)
    await act(async () => { button('保存取包方式').click(); button('保存取包方式').click() })
    assert.deepEqual(state.posts, [{ ...scope, action: 'pipeline-fetch-bind', revision: 'v1',
      fetch_binding: { mode: 'skill', provider_id: downloader.id } }])
    assert.match(card.textContent, /研发制品下载/)
    assert.deepEqual(state.config.binding, { ...binding, fetch: true })
    await click('修改绑定')
    assert.ok(button('修改取包方式').disabled)
    assert.deepEqual([...field('构建服务').options].map(o => o.value), [skill.id, mcp.id])
    await change('构建服务', mcp.id)
    await change('读取产物工具', 'get_output')
    await click('保存绑定')
    assert.equal(state.posts[1].revision, 'v2')
    assert.equal(state.posts[1].fetch_binding, undefined)
    assert.match(card.textContent, /研发制品下载/)
    assert.match(field('打桩自动构建').textContent, /项目构建.*独立 Skill 取包/)
    for (const mode of ['manual', 'follow']) {
      await click('修改取包方式')
      await change('取包方式', mode)
      assert.equal(field('取包 Skill'), null)
      await click('保存取包方式')
      assert.deepEqual(state.posts.at(-1).fetch_binding, { mode })
      assert.equal(state.config.binding.provider_id, mcp.id)
    }
    assert.match(card.textContent, /跟随构建 Skill.*不支持下载/)
    assert.deepEqual(state.events, ['build', 'build', 'build', 'build'])
  })

ui('取包技能失效时保留原名称，不自动改绑同名服务，刷新与冲突后重新选择',
  async ({ state, render, click, field, change, act, button }) => {
    state.tasks = []
    state.config.binding = null
    state.config.fetch_binding = { mode: 'skill', provider: downloader.name, provider_id: 'old' }
    state.config.fetch_providers = []
    await render()
    await click('前往流程绑定')
    const card = field('构建包获取')
    assert.match(card.textContent, /研发制品下载.*已不可用/)
    await click('修改取包方式')
    assert.ok(button('保存取包方式').disabled)
    assert.match(card.textContent, /未发现支持取包的 Skill/)
    state.config.fetch_providers = [downloader]
    await click('刷新取包列表')
    assert.equal(field('取包 Skill').value, 'old')
    assert.ok(button('保存取包方式').disabled)
    await change('取包 Skill', downloader.id)
    state.post = () => {
      state.config.revision = 'v2'
      state.config.fetch_binding = { mode: 'manual' }
      throw new Error('构建设置或记录已变化，请刷新后再操作。')
    }
    await click('保存取包方式')
    assert.match(card.textContent, /构建设置或记录已变化/)
    assert.equal(field('取包方式').value, 'manual')
    assert.deepEqual(state.events, [])
    await click('取消')
    await act(async () => window.dispatchEvent(new window.CustomEvent('pangea-bindings-changed', { detail: { source: 'catalog' } })))
    assert.match(card.textContent, /仅人工放包/)
    assert.equal(state.posts.length, 1)
  })

ui('启动防双击，后台进度只读刷新，暂停恢复沿用原请求，自动登记后保留历史产物和人工版本',
  async ({ state, enter, click, button, act, container, tick }) => {
    const first = Promise.withResolvers()
    state.post = async body => {
      if (body.action === 'pipeline-start' && !body.request_id) await first.promise
      const next = body.action === 'pipeline-refresh' ? job('paused') : body.action === 'pipeline-resume'
        ? job('running') : !body.request_id ? job('queued') : job('queued', 2)
      state.jobs.one = next.attempt === 1 ? [next] : [next, success()]
      return { job: next }
    }
    await enter()
    await act(async () => { button('启动构建').click(); button('启动构建').click() })
    assert.equal(state.posts.length, 1)
    await act(async () => first.resolve())
    assert.match(container.textContent, /排队中.*ci-1/)
    state.jobs.one = [{ ...job('running'), progress: 35 }]
    await tick()
    assert.match(container.textContent, /构建中.*35%/)
    assert.equal(state.posts.length, 1)
    await click('刷新进度')
    assert.equal(button('重新构建'), undefined)
    await click('恢复跟踪')
    state.jobs.one = [success()]
    state.detail = { package_id: 'package-1', auto_job_id: 'ci-1' }
    await tick()
    assert.match(container.textContent, /构建成功.*package-1.*ref-1/)
    await click('构建产物')
    assert.match(container.textContent, /已自动登记.*ci-1/)
    await click('流水线')
    await click('重新构建')
    await click('确认重新构建')
    assert.match(container.textContent, /ci-2.*历史构建与产物.*package-1/)
    state.detail = { package_id: 'manual' }
    state.jobs.one = [{ ...success(2), registered: false }, success()]
    await click('提交清单')
    await click('构建产物')
    assert.match(container.textContent, /package-2.*已归档.*package-1.*人工登记.*manual/)
    assert.deepEqual(state.posts, [
      { ...scope, ...target, action: 'pipeline-start', revision: 'v1', request_id: '' },
      { ...scope, ...target, action: 'pipeline-refresh', request_id: 'request-1' },
      { ...scope, ...target, action: 'pipeline-resume', request_id: 'request-1' },
      { ...scope, ...target, action: 'pipeline-start', revision: 'v1', request_id: 'request-1' },
    ])
  })

ui('没有远端编号或取消能力时不显示取消，取消前确认，暂停不能重复下发，回执错配可以重建',
  async ({ state, enter, click, button, tick, container }) => {
    state.jobs.one = [{ ...job('submitting'), job_id: '' }]
    state.post = () => {
      state.jobs.one = [job('cancelled')]
      return { job: state.jobs.one[0] }
    }
    await enter()
    assert.equal(button('取消构建'), undefined)
    state.jobs.one = [{ ...job('running'), can_cancel: false }]
    await tick()
    assert.equal(button('取消构建'), undefined)
    state.jobs.one = [job('paused')]
    await tick()
    await click('取消构建')
    assert.equal(state.posts.length, 0)
    await click('确认取消构建')
    assert.match(container.textContent, /已取消/)
    assert.deepEqual(state.posts, [{ ...scope, ...target, action: 'pipeline-cancel', request_id: 'request-1' }])
    state.jobs.one = [job('mismatch')]
    await click('刷新状态')
    assert.ok(!button('重新构建').disabled)
    assert.match(container.textContent, /回执不匹配/)
  })

ui('跨 Run 切换丢弃旧回执，构建标识错配时禁用启动，历史任务只能查阅',
  async ({ state, enter, click, button, act, container }) => {
    const first = Promise.withResolvers()
    state.jobs.one = first.promise
    await enter()
    await enter('two')
    await act(async () => first.resolve([job('running')]))
    assert.doesNotMatch(container.textContent, /ci-1/)
    state.jobs.two = [job('queued')]
    await click('刷新状态')
    assert.match(container.textContent, /记录与当前出包不一致/)
    assert.ok(button('启动构建').disabled)
    state.jobs.one = []
    state.tasks[0].latest_rollback = { build_id: 'withdrawn', status: 'pushed', created_at: '2026-01-02T12:00:00Z' }
    await enter()
    assert.ok(button('启动构建').disabled)
    assert.equal(state.posts.length, 0)
  })

ui('开启 Agent 后自动读取首次提交的后台任务，隐藏页面停止刷新且页面本身不下发构建',
  async ({ state, enter, button, tick, container, render }) => {
    state.config.binding = { ...binding, allow_agent: true }
    await enter()
    assert.ok(button('启动构建'))
    state.jobs.one = [job('queued')]
    await tick()
    assert.match(container.textContent, /排队中.*ci-1/)
    assert.equal(button('启动构建'), undefined)
    await render('one', false)
    const before = state.reads.length
    await tick()
    assert.equal(state.reads.length, before)
    assert.deepEqual(state.posts, [])
  })

const buildPackage = (patch = {}) => ({
  id: 'item-1', build_id: target.build_id, request_id: 'request-1', job_id: 'ci-1',
  ...success().artifacts[0], state: 'remote', primary: true, pinned: false, in_use: false,
  bytes_written: 0, total_bytes: 2048, can_fetch: true, ...patch,
})

ui('构建包管理无需选任务，支持设置目录、自动取包开关、恢复默认和空列表',
  async ({ state, home, click, field, container, act, button }) => {
    state.tasks = []
    state.post = body => {
      state.settings = { ...state.settings, auto_fetch: body.auto_fetch, directory: body.directory, root: body.directory || 'D:/builds' }
      return { ok: true }
    }
    window.__DSH_DIRECTORY_PICKER__ = { pick: async ({ purpose }) => {
      assert.equal(purpose, 'build-packages')
      return 'E:\\测试 包'
    } }
    await home()
    assert.equal(state.reads.some(q => q.view === 'pipeline-packages'), false)
    await click('构建包管理')
    assert.deepEqual(state.reads.at(-1), { ...scope, view: 'pipeline-packages' })
    assert.match(container.textContent, /剩余空间 4.0 GiB.*暂无构建包/)
    await click('存储设置')
    await click('选择目录')
    assert.equal(field('构建包保存目录').value, 'E:\\测试 包')
    await act(async () => container.querySelector('.bp-form input[type=checkbox]').click())
    await click('保存设置')
    assert.deepEqual(state.posts, [{ ...scope, action: 'pipeline-packages-config', auto_fetch: false, directory: 'E:\\测试 包' }])
    assert.match(container.textContent, /自动取包已关闭.*E:\\测试 包/)
    await click('存储设置')
    await click('恢复默认目录')
    await click('保存设置')
    assert.equal(state.posts.at(-1).directory, '')
    await click('返回执行工作台')
    assert.ok(button('构建包管理'))
  })

ui('仅人工放包禁止网络取包，保存目录保留下载偏好，扫描和已下载文件正常，改绑立即刷新',
  async ({ state, settingsPage, click, change, button, act, container, field }) => {
    state.settings = { ...state.settings, can_fetch: false, fetch_mode: 'manual', inbox: 'D:/inbox', fetch_timeout_minutes: 36 }
    state.packages = [buildPackage({ can_fetch: false }), buildPackage({ id: 'partial', state: 'failed', can_fetch: false }),
      buildPackage({ id: 'local', state: 'ready', path: 'D:/local.zip' })]
    state.post = () => ({ ok: true })
    await settingsPage()
    assert.match(container.textContent, /仅人工放包/)
    assert.doesNotMatch(container.textContent, /自动取包待接入|自动取包已开启|请检查原构建服务/)
    const auto = () => container.querySelector('.bp-form input[type=checkbox]')
    assert.ok(auto().disabled && !auto().checked)
    assert.ok(field('单次取包超时（分钟）').disabled)
    assert.equal(button('取包'), undefined)
    assert.equal(button('重新取包'), undefined)
    await click('复制路径')
    assert.equal(await window.navigator.clipboard.readText(), 'D:/local.zip')
    await click('立即扫描')
    await change('构建包保存目录', 'E:/data')
    await click('保存设置')
    assert.deepEqual(state.posts, [
      { ...scope, action: 'pipeline-package-scan' },
      { ...scope, action: 'pipeline-packages-config', auto_fetch: true, directory: 'E:/data', fetch_timeout_minutes: 36 },
    ])
    Object.assign(state.settings, { fetch_mode: 'skill', fetch_provider: downloader.name, can_fetch: true })
    state.packages[0].can_fetch = true
    await act(async () => window.dispatchEvent(new window.CustomEvent('pangea-bindings-changed', { detail: { source: 'build' } })))
    assert.match(container.textContent, /研发制品下载.*自动取包已开启/)
    assert.equal(button('取包').disabled, false)
    await click('存储设置')
    assert.ok(!auto().disabled && auto().checked)
  })

ui('仅人工放包时构建产物页提供放包指引，切回独立下载后原产物可直接重试',
  async ({ state, enter, click, button, container, act }) => {
    state.config.fetch_binding = { mode: 'manual' }
    state.jobs.one = [success()]
    state.settings = { ...state.settings, fetch_mode: 'manual', can_fetch: false }
    state.packages = [buildPackage({ state: 'failed', can_fetch: false })]
    await enter()
    await click('构建产物')
    assert.match(container.textContent, /仅人工放包，请在「构建包管理」打开放包目录/)
    assert.equal(button('重新取包'), undefined)
    Object.assign(state.settings, { fetch_mode: 'skill', fetch_provider: downloader.name, can_fetch: true })
    state.packages[0].can_fetch = true
    await act(async () => window.dispatchEvent(new window.CustomEvent('pangea-bindings-changed', { detail: { source: 'build' } })))
    assert.equal(button('重新取包').disabled, false)
    assert.deepEqual(state.posts, [])
  })

ui('构建包区分主包规则与平台回执，旧附件不显示主包变体',
  async ({ state, home, click, container }) => {
    state.packages = [
      buildPackage({ id: 'main', package_id: 'main', variant: 'hitest', variant_source: 'rule' }),
      buildPackage({ id: 'debug', package_id: 'symbols', primary: false, variant: 'debug', variant_source: 'platform' }),
      buildPackage({ id: 'old', package_id: 'old', primary: false, variant: 'hitest' }),
    ]
    await home()
    await click('构建包管理')
    const row = id => container.querySelector('article[aria-label="' + id + '"]').textContent
    assert.match(row('main'), /主包规则 · hitest/)
    assert.match(row('symbols'), /平台回执 · debug/)
    assert.doesNotMatch(row('old'), /hitest/)
  })

ui('主包重取沿用原产物，旧请求和摘要错配不串包，隐藏时停止轮询',
  async ({ state, enter, click, container, button, tick, render, act }) => {
    state.jobs.one = [success()]
    const current = buildPackage({ state: 'failed', message: '空间不足' })
    state.packages = [
      { ...current, id: 'old', request_id: 'old-request', state: 'ready', path: 'C:/old.zip' },
      { ...current, id: 'bad', package_sha256: 'f'.repeat(64), state: 'ready', path: 'C:/wrong.zip' }, current,
    ]
    state.post = body => {
      current.state = body.action === 'pipeline-package-fetch' ? 'downloading' : 'cancelled'
      current.bytes_written = 1024
      current.message = ''
      return { ok: true }
    }
    await enter()
    await click('构建产物')
    assert.deepEqual(state.reads.filter(q => q.view === 'pipeline-packages').at(-1),
      { ...scope, view: 'pipeline-packages', build_id: target.build_id })
    assert.match(container.textContent, /取包失败.*空间不足/)
    assert.doesNotMatch(container.textContent, /old\.zip|wrong\.zip/)
    await act(async () => { button('重新取包').click(); button('重新取包').click() })
    assert.match(container.textContent, /下载中.*50%/)
    await click('取消取包')
    assert.deepEqual(state.posts, ['fetch', 'cancel'].map(action => ({ ...scope, action: 'pipeline-package-' + action, id: 'item-1' })))
    await click('重新取包')
    current.state = 'verifying'
    await tick()
    assert.match(container.textContent, /校验中/)
    await render('one', false)
    const count = state.reads.length
    await tick()
    assert.equal(state.reads.length, count)
    assert.ok(state.posts.every(item => item.id === 'item-1'))
  })

ui('设置页可独立打开，按包复制路径、打开目录、保留及删除，保护正在使用的文件',
  async ({ state, settingsPage, click, button, container, change, field }) => {
    const row = buildPackage({ state: 'ready', path: 'E:\\构建包\\x\\release.zip', in_use: true })
    state.packages = [row]
    state.post = body => {
      if (body.action === 'pipeline-package-pin') row.pinned = body.pinned
      if (body.action === 'pipeline-package-delete') Object.assign(row, { path: '', state: 'remote' })
      return { ok: true }
    }
    const opened = []
    window.__PANGEA_BUILD_LINK__ = { openDirectory: async path => { opened.push(path); return 'opened' } }
    await settingsPage()
    assert.ok(field('构建包保存目录'))
    assert.ok(button('删除本地包').disabled)
    row.in_use = false
    await click('刷新')
    await click('打开目录')
    assert.deepEqual(opened, ['E:\\构建包\\x'])
    await click('复制路径')
    assert.equal(await window.navigator.clipboard.readText(), row.path)
    await click('保留')
    assert.ok(button('删除本地包').disabled)
    await change('筛选构建包', 'pinned')
    await click('取消保留')
    assert.match(container.textContent, /没有匹配的构建包/)
    await change('筛选构建包', 'all')
    await change('搜索构建包', 'request-1')
    await click('删除本地包')
    assert.equal(state.posts.length, 2)
    await click('确认删除')
    assert.deepEqual(state.posts, [
      ...[true, false].map(pinned => ({ ...scope, action: 'pipeline-package-pin', id: row.id, pinned })),
      { ...scope, action: 'pipeline-package-delete', id: row.id },
    ])
    assert.equal(button('复制路径'), undefined)
    assert.ok(button('取包'))
  })

ui('切换工作区丢弃旧取包回执，服务不支持取包时可保存目录，失败时保留输入',
  async ({ state, settingsPage, button, act, field, click, change, container }) => {
    const old = Promise.withResolvers()
    state.packages = old.promise
    await settingsPage()
    state.settings = { ...state.settings, root: 'D:/new', can_fetch: false }
    state.packages = [buildPackage({ can_fetch: false, package_id: 'new-package' })]
    const next = { cwd: '/other' }
    await settingsPage(next)
    await act(async () => old.resolve([buildPackage({ package_id: 'old-package' })]))
    assert.match(container.textContent, /new-package/)
    assert.doesNotMatch(container.textContent, /old-package/)
    assert.ok(button('取包').disabled)
    state.post = () => { throw new Error('目录不可用') }
    await change('构建包保存目录', 'D:/missing')
    await click('保存设置')
    assert.match(container.textContent, /目录不可用/)
    assert.equal(field('构建包保存目录').value, 'D:/missing')
    assert.deepEqual(state.posts, [{ ...next, action: 'pipeline-packages-config', auto_fetch: true, directory: 'D:/missing' }])
  })

ui('可按制品文件名搜索，清理中断文件仅提交本地记录编号，分页可返回',
  async ({ state, settingsPage, click, change, container, button }) => {
    const partial = buildPackage({ id: 'partial', file_name: 'fixture-kernel.zip', state: 'cancelled', bytes_written: 32 })
    state.packages = [...Array.from({ length: 20 }, (_, i) => buildPackage({ id: 'remote-' + i, package_id: 'pkg-' + i })), partial]
    state.post = () => {
      Object.assign(partial, { state: 'missing', bytes_written: 0 })
      return { ok: true }
    }
    await settingsPage()
    assert.ok(!button('删除临时文件'))
    await click('下一页')
    assert.match(container.textContent, /fixture-kernel.zip/)
    await click('上一页')
    await change('搜索构建包', 'fixture-KERNEL')
    await click('删除临时文件')
    await click('确认删除')
    assert.deepEqual(state.posts, [{ ...scope, action: 'pipeline-package-delete', id: 'partial' }])
    assert.equal(button('删除临时文件'), undefined)
    assert.ok(button('重新取包'))
  })

ui('绑定主包变体只下发选择规则，切换变体清空旧规则', async ({ state, enter, click, field, button, change }) => {
  state.config.providers = [{ ...skill, main_package: { include: 'array', exclude: 'string' } }]
  state.post = body => {
    state.config = { ...state.config, binding: body.binding, revision: 'v2' }
    return state.config
  }
  await enter()
  await click('前往流程绑定')
  await click('修改绑定')
  await change('主包变体', 'debug')
  assert.ok(button('保存绑定').disabled)
  await change('主包包含规则', 'debug')
  await change('主包变体', 'hitest')
  assert.equal(field('主包包含规则').value, '')
  await change('主包包含规则', 'hitest\nimage')
  await change('排除规则（可选）', 'symbols')
  await click('保存绑定')
  assert.deepEqual(state.posts[0].binding.main_package, { variant: 'hitest', include: ['hitest','image'], exclude: ['symbols'] })
  await click('修改绑定')
  await change('主包变体', '')
  await click('保存绑定')
  assert.equal(state.posts[1].binding.main_package, undefined)
})

ui('零剩余空间不拦取包，扫描人工投递，独立设置超时，部署和真机核验分别显示',
  async ({ state, settingsPage, click, change, button, container }) => {
    state.settings = { ...state.settings, inbox:'D:/data/inbox', free_bytes: 0, fetch_timeout_minutes: 30,
      drops: [{ name:'other.dat', state:'unmatched', size:10 }, { name:'demo.zip', state:'quarantined', path:'D:/data/inbox/quarantine/id' }] }
    const row = buildPackage({ checkout_status: 'unverified', state: 'missing' })
    state.packages = [row]
    state.post = input => {
      if (input.action === 'pipeline-package-scan') Object.assign(row, { state:'ready', path:'D:/data/ok.bin', source:'manual' })
      return { ok:true }
    }
    await settingsPage()
    assert.ok(!button('重新取包').disabled)
    assert.match(container.textContent, /未匹配，已保留.*已隔离/)
    assert.match(container.textContent, /构建成功.*远端包已登记.*本地缺失.*未登记部署.*待真机核验/)
    assert.match(container.textContent, /未核对业务仓/)
    await change('单次取包超时（分钟）','0')
    assert.ok(button('保存设置').disabled)
    await change('单次取包超时（分钟）','45')
    await click('保存设置')
    assert.equal(state.posts[0].fetch_timeout_minutes,45)
    await click('立即扫描')
    assert.equal(state.posts[1].action,'pipeline-package-scan')
    assert.match(container.textContent,/本地包已校验.*未登记部署.*待真机核验.*人工放包/)
    row.deployment = { environment_id:'lab1', source:'manual' }
    await click('刷新')
    assert.match(container.textContent,/已部署（人工登记）.*待真机核验.*lab1/)
    Object.assign(row, { state:'missing', path:'', verification:{ passed:true,environment_id:'lab1' } })
    await click('刷新')
    assert.match(container.textContent,/本地缺失.*已部署（人工登记）.*真机核验通过/)
    Object.assign(row, { error_code:'ARTIFACT_EXPIRED', message:'远端已过期' })
    await click('刷新')
    assert.equal(button('重新取包'),undefined)
    assert.match(container.textContent,/远端已过期/)
  })

const dynamic = {
  ...skill, main_package: { include: 'array', exclude: 'array' },
  parameters: [
    { key: 'manifest_branch', type: 'branch', label: '构建基线分支', required: true,
      options: ['master', 'release/v2'], default: 'master', description: 'MANIFEST 仓分支' },
    { key: 'build_variant', type: 'select', label: '构建变体', options: ['hitest', 'product'], required: true, default: 'hitest' },
    { key: 'product', type: 'text', label: '产品型号', default: 'storage', placeholder: '可选' },
    { key: 'jobs', type: 'integer', label: '并行数', min: 0, max: 8, default: 2 },
    { key: 'symbols', type: 'boolean', label: '保留符号', default: true },
  ],
}
const parameters = { manifest_branch: 'release/v2', build_variant: 'product', jobs: 0, symbols: false }
const repositories = [
  { repo_id: 'driver', branch: 'personal/user', commit: '1234abcd'.repeat(5) },
  { repo_id: 'core', branch: 'qa/core', commit: '9'.repeat(40) },
]

ui('认证测试和令牌统计可作为布尔开关，在动态表单中修改及保存',
  async ({state, render, click, change, field}) => {
    state.tasks = []
    const parameters = [
      {key:'enable_auth_test',label:'测试认证',type:'boolean',default:false},
      {key:'enable_token_stats',label:'统计令牌',type:'boolean',default:true},
    ]
    state.config = { binding:null, providers:[{...skill,parameters}], revision:'v1' }
    state.post = body => ({...state.config, binding:body.binding, revision:'v2'})
    await render()
    await click('前往流程绑定')
    await click('选择构建服务')
    assert.equal(field('测试认证').value,'false')
    assert.equal(field('统计令牌').value,'true')
    await change('测试认证','true')
    await change('统计令牌','false')
    await click('保存绑定')
    assert.deepEqual(state.posts.at(-1).binding.parameter_defaults, {enable_auth_test:true,enable_token_stats:false})
  })

ui('动态构建默认值以声明初始化，区分未设置、零和否，Agent 启动须补齐必填',
  async ({ state, render, click, change, field, container, button, act }) => {
    state.tasks = []
    state.config = { binding: null, providers: [dynamic, mcp], revision: 'v1' }
    state.post = body => {
      if (body.action === 'pipeline-bind') state.config = { ...state.config, binding: body.binding, revision: 'v2' }
      return state.config
    }
    await render()
    await click('前往流程绑定')
    await click('选择构建服务')
    assert.ok(field('构建参数默认值'))
    assert.equal(field('主包变体'), null)
    assert.equal(field('构建基线分支').value, 'master')
    assert.equal(field('产品型号').value, 'storage')
    assert.equal(field('保留符号').value, 'true')
    assert.equal(field('构建变体').value, 'hitest')
    assert.equal(field('并行数').value, '2')
    await change('构建基线分支', 'bad..ref')
    assert.ok(button('保存绑定').disabled)
    await change('构建基线分支', '')
    assert.equal(button('保存绑定').disabled, false)
    await act(async () => container.querySelector('.iw-ci-consent input').click())
    assert.ok(button('保存绑定').disabled)
    await change('构建基线分支', 'release/v2')
    await change('构建变体', 'product')
    await change('保留符号', 'false')
    await change('并行数', '0')
    await change('产品型号', '')
    await click('检查连接')
    await click('保存绑定')
    for (const action of state.posts) assert.deepEqual(action.binding, { ...binding, allow_agent: true, parameter_defaults: parameters })
    await click('修改绑定')
    assert.equal(field('产品型号').value, '')
    assert.equal(field('保留符号').value, 'false')
    assert.equal(field('并行数').value, '0')
    await click('恢复默认值')
    assert.equal(field('产品型号').value, 'storage')
    await change('构建服务', mcp.id)
    assert.equal(field('构建参数默认值'), null)
    await change('读取产物工具', 'get_output')
    await click('保存绑定')
    assert.equal(state.posts.at(-1).binding.parameter_defaults, undefined)
    assert.equal(state.posts.at(-1).binding.allow_agent, false)
  })

ui('构建表单展示逐仓只读分支，建议以外的基线可输入，保留草稿并只提交本次字段',
  async ({ state, enter, field, button, click, change, container, tick }) => {
    state.config.providers = [dynamic]
    state.config.binding = { ...binding, allow_agent: true, parameter_defaults: parameters }
    state.detail = { skill: { request: { build_id: target.build_id, repositories } } }
    state.post = body => {
      const current = { ...job('queued'), provider_id: skill.id, parameters: body.parameters }
      state.jobs.one = [current]
      return { job: current }
    }
    await enter()
    assert.equal(field('业务仓版本').querySelector('input,select'), null)
    assert.match(field('业务仓版本').textContent, /driver.*personal\/user.*1234abcd12.*core.*qa\/core.*9999999999/)
    assert.equal(field('构建基线分支').value, 'release/v2')
    assert.equal(field('产品型号').value, '')
    assert.equal(field('构建变体').value, 'product')
    assert.equal(field('保留符号').value, 'false')
    assert.deepEqual([...container.querySelectorAll('datalist option')].map(o => o.value), ['master', 'release/v2'])
    await change('构建变体', '')
    assert.ok(button('启动构建').disabled)
    await change('构建变体', 'hitest')
    await change('并行数', '9')
    assert.ok(button('启动构建').disabled)
    await change('并行数', '1.5')
    assert.ok(button('启动构建').disabled)
    await change('并行数', '0')
    await change('构建基线分支', 'refs/heads/master')
    assert.ok(button('启动构建').disabled)
    await change('构建基线分支', 'feature/user')
    await change('产品型号', '  A300  ')
    await click('刷新状态')
    await tick()
    assert.equal(field('构建基线分支').value, 'feature/user')
    assert.equal(field('产品型号').value, '  A300  ')
    await click('启动构建')
    const expected = { ...parameters, manifest_branch: 'feature/user', build_variant: 'hitest', product: 'A300' }
    assert.deepEqual(state.posts, [{ ...scope, ...target, action: 'pipeline-start', parameters: expected, request_id: '', revision: 'v1' }])
    assert.deepEqual(state.config.binding.parameter_defaults, parameters)
    assert.equal(field('本次构建参数'), null)
    assert.equal(field('构建基线分支'), null)
    assert.match(container.querySelector('.ci-submitted').textContent, /构建基线分支feature\/user.*保留符号否/)
  })

ui('重建沿用同服务请求参数，恢复当前绑定默认值，修改后需重新确认且历史参数不变',
  async ({ state, enter, field, click, change, button, container }) => {
    state.config.providers = [dynamic]
    state.config.binding = { ...binding, parameter_defaults: parameters }
    const last = { ...job('failed'), provider_id: skill.id, parameters: { manifest_branch: 'last/branch', build_variant: 'hitest' } }
    state.jobs.one = [last]
    state.post = body => {
      const current = { ...job('running', 2), provider_id: skill.id, parameters: body.parameters }
      state.jobs.one = [current, last]
      return { job: current }
    }
    await enter()
    assert.equal(field('构建基线分支').value, 'last/branch')
    assert.equal(field('保留符号').value, '')
    assert.equal(field('并行数').value, '')
    await click('重新构建')
    await change('构建变体', 'product')
    assert.equal(button('确认重新构建'), undefined)
    await click('恢复默认值')
    assert.equal(field('构建基线分支').value, 'release/v2')
    assert.equal(field('并行数').value, '0')
    await click('重新构建')
    await click('确认重新构建')
    assert.deepEqual(state.posts, [{ ...scope, ...target, action: 'pipeline-start', parameters, request_id: 'request-1', revision: 'v1' }])
    assert.equal(field('重新构建参数'), null)
    const receipts = container.querySelectorAll('.ci-submitted')
    assert.match(receipts[0].textContent, /release\/v2/)
    assert.match(receipts[1].textContent, /last\/branch/)
  })

ui('切换服务、切换 Run、切换绑定版本不串用历史参数或未提交草稿',
  async ({ state, enter, field, change, click }) => {
    state.config.providers = [dynamic]
    state.config.binding = { ...binding, parameter_defaults: parameters }
    state.jobs.one = [{ ...job('failed'), provider_id: 'other', parameters: { manifest_branch: 'other/branch' } }]
    await enter()
    assert.equal(field('构建基线分支').value, 'release/v2')
    await change('构建基线分支', 'exp/test')
    state.config = { ...state.config, revision: 'v2', binding: { ...binding, parameter_defaults: { ...parameters, manifest_branch: 'new' } } }
    await click('刷新状态')
    assert.equal(field('构建基线分支').value, 'new')
    await change('构建基线分支', 'temp')
    await enter('two')
    assert.equal(field('构建基线分支').value, 'new')
    assert.deepEqual(state.posts, [])
  })
