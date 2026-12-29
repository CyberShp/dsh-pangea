import assert from 'node:assert/strict'
import test from 'node:test'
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
    const enter = async (id = 'one') => { await render(id); await click('内网构建'); await click('流水线') }
    await run({ state, click, button, enter, render, act, change, field, container, tick: () => act(async () => t.mock.timers.tick(4100)) })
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
