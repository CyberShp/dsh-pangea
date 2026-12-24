import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFaultInjectionHome, createFaultInjectionTaskDetail, createFaultInjectionBuild } from '../src/fault-injection-view.js'

test('打桩总览、核验来源及出包查询', async t => {
  let Window, React, createRoot
  try {
    ;({ Window } = await import('happy-dom'))
    const window = new Window({ url: 'http://localhost/' })
    t.after(() => window.happyDOM.abort())
    Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
    React = await import('react')
    ;({ createRoot } = await import('react-dom/client'))
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw err
    return t.skip('React DOM dependencies unavailable')
  }
  const { act, createElement: h } = React
  const Home = createFaultInjectionHome(React)
  const Detail = createFaultInjectionTaskDetail(React)
  const Build = createFaultInjectionBuild(React)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const opened = []
  const render = (component, props = {}) => act(async () => {
    root.render(h(component, { onOpenLiveVerification: data => opened.push(data), ...props }))
  })
  const button = text => [...container.querySelectorAll('button')].find(el => el.textContent === text)
  const click = text => act(async () => { assert.ok(button(text), text); button(text).click() })
  const field = name => container.querySelector('[aria-label="' + name + '"]')
  const change = (name, value) => act(async () => {
    const input = field(name)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
    input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const requests = []
  const response = value => Response.json({ status: 'ok', ...value })
  let answer
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const params = Object.fromEntries(new URL(url, window.location.href).searchParams)
    requests.push({ ...params, signal: options.signal })
    return answer(params, options?.body ? JSON.parse(options.body) : null)
  })
  const task = { id: 't', run_id: 'r', name: '数据校验', status: 'ready', includable: true, case_count: 2, point_count: 1,
    repo_ids: ['repo1'], verified_count: 0, passed_count: 0, infra_error_count: 0 }
  const pushed = build_id => ({ build_id, pushed: true, status: 'pushed', commits: [] })
  const modern = pushed('new')
  const older = pushed('old')
  const rows = Array.from({ length: 27 }, (_, i) => ({ ...task, id: 't' + i, name: '记录' + i }))
  try {
    await t.test('隐藏页面不发请求，过期响应不能覆盖新任务，分页与搜索可定位构建', async () => {
      const slow = Promise.withResolvers()
      answer = () => slow.promise
      await render(Home, { visible: false })
      assert.equal(requests.length, 0)
      await render(Home)
      assert.equal(requests[0].view, 'overview')
      assert.doesNotMatch(container.textContent, /暂无打桩任务/)
      answer = () => response({ tasks: [...rows, { ...task, latest_pushed_build: modern, latest_attempt: modern }] })
      await render(Home, { reload: 1 })
      assert.equal(requests[0].signal.aborted, true)
      await act(async () => slow.resolve(response({ tasks: [] })))
      assert.equal(field('打桩任务列表').querySelectorAll('tbody tr').length, 25)
      await click('下一页')
      assert.equal(field('打桩任务列表').querySelectorAll('tbody tr').length, 3)
      await change('搜索打桩任务', 'new')
      assert.equal(field('打桩任务列表').querySelectorAll('tbody tr').length, 1)
      await click('去核验')
      assert.deepEqual(opened.pop(), { mode: 'fault_injection', runId: 'r', faultInjectionTaskId: 't', taskBuildId: 'new', name: '核验 · 数据校验' })
      await click('清除筛选')
      await click('待核验1')
      assert.equal(field('打桩任务列表').querySelectorAll('tbody tr').length, 1)
    })

    await t.test('代码同步按需加载，多仓排队、排除未关联仓，冲突与重试分别反馈', async () => {
      const repos = ['alpha', 'beta', 'gamma'].map(repo_id => ({
        repo_id, personal_branch: 'alice', remote: 'origin', remote_branch: 'users/alice',
        source: { kind: 'git', commit: '1'.repeat(40) },
      }))
      repos.push({ repo_id: 'plain', source: { kind: 'folder' } })
      const history = []
      const first = Promise.withResolvers()
      let conflict = true
      answer = async ({ view }, body) => {
        if (view === 'overview') return response({ tasks: [] })
        if (view === 'sync-context') return response({ repositories: repos })
        history.push(body)
        if (body.action === 'repository-branches') return response({
          source_branches: [{ name: 'alice' }, { name: 'users/alice' }, { name: 'release/2026' }],
          remote_branches: [{ name: 'users/alice' }, { name: 'push-only' }],
        })
        if (body.action === 'configure-repository') return response({})
        if (body.action === 'sync-check') return response({ sync: { status: 'behind', behind: 7 } })
        if (body.repo_id === 'alpha') return first.promise
        if (body.repo_id === 'beta' && conflict) return response({ sync: { status: 'conflict', conflicts: ['src/updated.c'] } })
        return response({ sync: { status: 'ready', base_commit: 'd'.repeat(40) } })
      }
      await render(Home, { key: 'sync', dataRoot: '/work/data', cwd: '/work' })
      assert.equal(requests.at(-1).view, 'overview')
      await click('代码同步')
      assert.equal(requests.at(-1).view, 'sync-context')
      assert.deepEqual(history, [])
      const select = () => field('同步来源分支 alpha')
      assert.equal(select().value, 'master')
      await act(async () => field('刷新分支 alpha').click())
      assert.deepEqual([...select().querySelectorAll('option')].map(el => el.value), ['master', 'release/2026'])
      await change('同步来源分支 alpha', 'release/2026')
      assert.deepEqual(history.at(-1), { action: 'configure-repository', repository_name: 'alpha', sync_branch: 'release/2026' })
      await act(async () => field('打桩前自动同步 alpha').click())
      assert.deepEqual(history.at(-1), { action: 'configure-repository', repository_name: 'alpha', auto_sync: false })
      assert.equal(select().value, 'release/2026')
      await act(async () => field('检查更新 beta').click())
      assert.match(container.textContent, /落后 7 个提交/)
      await click('同步全部仓库')
      assert.equal(button('同步全部仓库').disabled, true)
      assert.deepEqual(history.filter(row => row.action === 'sync-prepare').map(row => row.repo_id), ['alpha'])
      await act(async () => first.resolve(Response.json({ status: 'error', error: '无法连接来源仓库' }, { status: 409 })))
      assert.deepEqual(history.filter(row => row.action === 'sync-prepare').map(row => row.repo_id), ['alpha', 'beta', 'gamma'])
      assert.match(container.textContent, /无法连接来源仓库/)
      assert.match(container.textContent, /src\/updated\.c/)
      assert.match(container.textContent, /副本已同步/)
      conflict = false
      await click('重新同步')
      assert.equal(history.at(-1).repo_id, 'beta')
      assert.equal(history.at(-1).data_root, '/work/data')
      assert.doesNotMatch(container.textContent, /src\/updated\.c/)
      await click('返回打桩任务列表')
      assert.ok(button('代码同步'))
    })

    await t.test('队列切换与摘要页签不发请求，同名任务按 Run 区分，返回保留检索和选中位置', async () => {
      const queueRef = { current: null }
      const details = []
      const props = { queueRef, cwd: '/one', onOpen: row => details.push(row.run_id) }
      answer = () => response({ tasks: [
        { ...task, run_id: 'alpha', latest_pushed_build: older, latest_attempt: older },
        { ...task, run_id: 'beta', latest_pushed_build: modern, latest_attempt: modern },
        { ...task, run_id: 'gamma', name: '其他用例' },
      ] })
      const label = '打桩任务概览'
      await render(Home, { ...props, key: 'queue' })
      const offset = requests.length
      await change('搜索打桩任务', task.name)
      const picks = () => [...field('打桩任务列表').querySelectorAll('[aria-pressed]')]
      assert.equal(picks().length, 2)
      assert.match(field(label).textContent, /old/)
      await act(async () => picks()[1].click())
      assert.equal(picks()[1].getAttribute('aria-pressed'), 'true')
      assert.match(field(label).textContent, /new/)
      assert.doesNotMatch(field(label).textContent, /old|全部通过/)
      await click('构建')
      assert.match(field(label).textContent, /构建信息.*new/)
      await click('核验')
      assert.match(field(label).textContent, /核验记录.*new/)
      assert.equal(requests.length, offset)
      await click('任务详情')
      assert.deepEqual(details, ['beta'])
      await render(Home, { ...props, key: 'return' })
      assert.equal(field('搜索打桩任务').value, task.name)
      assert.equal(picks()[1].getAttribute('aria-pressed'), 'true')
      assert.match(field(label).textContent, /核验记录.*new/)
      await render(Home, { ...props, cwd: '/other', key: 'other' })
      assert.equal(field('搜索打桩任务').value, '')
      assert.equal(picks()[0].getAttribute('aria-pressed'), 'true')
      assert.match(field(label).textContent, /打桩流程.*old/)
      await change('搜索打桩任务', '没有匹配的任务')
      assert.equal(field(label), null)
      assert.match(container.textContent, /没有符合筛选/)
    })

    await t.test('不可读任务仍能定位，不展示前一条的构建或核验操作', async () => {
      answer = () => response({ tasks: [task, { id: 'bad', run_id: 'broken', status: 'unreadable', error: '任务记录损坏' }] })
      await render(Home, { key: 'unreadable-task', onOpen: () => assert.fail('不应跳转') })
      await act(async () => field('预览 bad').click())
      assert.match(field('打桩任务概览').textContent, /任务记录损坏/)
      assert.equal(button('构建').disabled, true)
      assert.equal(button('核验').disabled, true)
      assert.doesNotMatch(field('打桩任务概览').textContent, /查看详情|去核验|选入出包/)
      await act(async () => field('预览 ' + task.name).click())
      assert.match(field('打桩任务概览').textContent, /未出包/)
      assert.equal(button('构建').disabled, false)
    })

    await t.test('最近一次失败与上次通过分开显示，失败重试保留已加载记录', async () => {
      answer = () => response({ tasks: [{ ...task, latest_attempt: { build_id: 'newer', status: 'failed' },
        latest_pushed_build: modern, passed_count: 2, verified_count: 2 }] })
      await render(Home, { key: 'failed' })
      assert.ok(button('需处理1'))
      assert.match(container.textContent, /出包失败/)
      assert.match(container.textContent, /上次已推送构建 new/)
      assert.ok(!button('去核验'))
      answer = () => { throw new Error('暂时不可用') }
      await render(Home, { key: 'failed', reload: 2 })
      assert.match(container.textContent, /保留上次结果/)
      assert.ok(button(task.name))
      answer = () => response({ tasks: [task] })
      await click('重试读取')
      assert.ok(button('待出包1'))
      assert.ok(!button('重试读取'))
    })

    await t.test('重试旧构建期间显示进度，不对上次推送的构建提供快捷核验', async () => {
      answer = () => response({ tasks: [{ ...task, latest_attempt: { ...older, status: 'pushing' },
        latest_build: modern, latest_pushed_build: modern }] })
      await render(Home, { key: 'retry-old' })
      assert.ok(button('进行中1'))
      assert.ok(button('查看进度'))
      assert.match(field('打桩任务列表').textContent, /推送个人分支中/)
      assert.ok(!button('去核验'))
    })

    await t.test('不可读出包记录明确计数，不能据此断言从未出包', async () => {
      answer = () => response({ tasks: [task], unreadable_build_count: 2 })
      await render(Home, { key: 'unreadable' })
      assert.match(container.textContent, /部分出包记录不可读，以下按可读记录显示（2 条不可读）/)
      assert.doesNotMatch(container.textContent, /未出包|待出包/)
      assert.match(field('打桩任务列表').textContent, /无匹配的可读记录/)
      answer = () => response({ tasks: [task], unreadable_build_count: 0 })
      await render(Home, { key: 'unreadable', reload: 1 })
      assert.doesNotMatch(container.textContent, /部分出包记录不可读/)
      assert.match(field('打桩任务列表').textContent, /未出包/)
    })

    await t.test('活动任务慢响应期间不重复发请求，回到终态停止轮询', async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] })
      const tick = ms => act(async () => t.mock.timers.tick(ms))
      answer = () => response({ tasks: [{ ...task, status: 'generating' }] })
      await render(Home, { key: 'watch' })
      const offset = requests.length
      const pending = Promise.withResolvers()
      answer = () => pending.promise
      await tick(1500)
      await tick(6000)
      assert.equal(requests.length, offset + 1)
      await act(async () => pending.resolve(response({ tasks: [task] })))
      assert.ok(button('待出包1'))
      await tick(6000)
      assert.equal(requests.length, offset + 1)
    })

    await t.test('精确返回来源构建与用例，手动刷新保留草稿，无匹配记录时禁止误用新构建', async () => {
      const receipt = { case_key: 'c2', result: 'failed', execution_status: 'completed', risk_verdict: 'confirmed', hits: '', notes: '历史记录', build: older, source_verify_id: 'v' }
      answer = () => response({ task: { ...task, case_keys: ['c1', 'c2'], cases: [{ case_key: 'c1', title: 'A' }, { case_key: 'c2', title: 'B' }],
        repositories: [], pushed_builds: [modern, older], latest_pushed_build: modern,
        verification: [receipt, { ...receipt, build: {}, source_verify_id: 'unbound' },
          { ...receipt, case_key: 'foreign', source_verify_id: 'unrelated' }] } })
      const props = { runId: 'r', taskId: 't', initialBuildId: 'old', initialCaseKey: 'c2' }
      await render(Detail, props)
      assert.equal(field('验证对应构建').value, 'old')
      assert.equal(field('验证用例').value, 'c2')
      assert.equal(field('实际结果').value, 'failed')
      assert.equal([...container.querySelectorAll('button')].filter(el => el.textContent === '查看来源核验').length, 1)
      await click('查看来源核验')
      assert.deepEqual(opened.pop(), { mode: 'view_verification', verifyId: 'v', runId: 'r', faultInjectionTaskId: 't', faultInjectionBuildId: 'old', caseKeys: ['c2'] })
      await change('个人包名称或版本', 'draft')
      await render(Detail, { ...props, reload: 1 })
      assert.equal(field('个人包名称或版本').value, 'draft')
      await change('验证对应构建', 'new')
      assert.equal(field('实际结果').value, 'not_run')
      await render(Detail, { ...props, initialBuildId: 'gone', initialCaseKey: 'unknown' })
      assert.equal(field('验证对应构建').value, '')
      assert.equal(field('验证用例').value, '')
      assert.equal(button('保存构建与验证记录').disabled, true)
    })

    await t.test('重复跳回同一核验时重选构建和用例，刷新和新增构建不覆盖独立草稿', async () => {
      const builds = [modern, older]
      const receipt = { case_key: 'c2', result: 'failed', hits: '', notes: '初始记录', build: older }
      answer = () => response({ task: { ...task, case_keys: ['c1', 'c2'], cases: [{ case_key: 'c1', title: 'A' }, { case_key: 'c2', title: 'B' }],
        repositories: [], pushed_builds: builds, latest_pushed_build: builds[0], verification: [receipt] } })
      const props = { runId: 'r', taskId: 't', initialBuildId: 'old', initialCaseKey: 'c2', handoffId: 1 }
      await render(Detail, props)
      await change('个人包名称或版本', 'old-draft')
      await change('验证对应构建', 'new')
      await change('验证用例', 'c1')
      await change('个人包名称或版本', 'new-draft')
      await change('验证现象与记录', 'new-case-1')
      await change('执行日志内容', 'local-log')
      builds.unshift(pushed('third'))
      await render(Detail, { ...props, reload: 1 })
      assert.equal(field('验证对应构建').value, 'new')
      assert.equal(field('验证用例').value, 'c1')
      assert.equal(field('验证现象与记录').value, 'new-case-1')
      receipt.notes = '最新回填'
      await render(Detail, { ...props, handoffId: 2, reload: 1 })
      assert.equal(field('验证对应构建').value, 'old')
      assert.equal(field('验证用例').value, 'c2')
      assert.equal(field('个人包名称或版本').value, 'old-draft')
      assert.equal(field('执行日志内容').value, '')
      assert.equal(field('验证现象与记录').value, '最新回填')
      await click('只复测这一条')
      assert.deepEqual(opened.pop(), { mode: 'fault_injection', runId: 'r', faultInjectionTaskId: 't', taskBuildId: 'old', caseKeys: ['c2'], name: '复测 · c2' })
      await change('验证对应构建', 'third')
      assert.equal(field('个人包名称或版本').value, '')
      await change('验证对应构建', 'new')
      assert.equal(field('验证现象与记录').value, '')
      await change('验证用例', 'c1')
      assert.equal(field('个人包名称或版本').value, 'new-draft')
      assert.equal(field('执行日志内容').value, 'local-log')
      assert.equal(field('验证现象与记录').value, 'new-case-1')
    })

    await t.test('后台读取出包列表中止，重试读取后可翻页，过时响应不会重置选择', async () => {
      const slow = Promise.withResolvers()
      answer = () => slow.promise
      await render(Build)
      const from = requests.at(-1)
      assert.equal(from.view, 'build-context')
      await render(Build, { visible: false })
      assert.ok(from.signal.aborted)
      answer = () => { throw new Error('暂时不可用') }
      await render(Build)
      answer = () => response({ tasks: rows, builds: [], repositories: [] })
      await click('重试读取')
      await act(async () => slow.resolve(response({ tasks: [], builds: [] })))
      assert.equal(field('可出包打桩任务列表').querySelectorAll('tbody tr').length, 25)
      await click('下一页')
      assert.equal(field('可出包打桩任务列表').querySelectorAll('tbody tr').length, 2)
    })
  } finally { await act(async () => root.unmount()) }
})
