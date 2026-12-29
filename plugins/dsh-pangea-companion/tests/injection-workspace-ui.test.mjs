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
      const props = { queueRef, cwd: '/one', onOpen: row => details.push(row.run_id), onCreate: () => {}, onOpenBuild: () => {} }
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
      // Leaving from the toolbar must save the current task, not the last detail opened.
      await act(async () => picks()[0].click())
      await click('概览')
      await click('新建打桩任务')
      await render(Home, { ...props, key: 'from-create' })
      assert.equal(picks()[0].getAttribute('aria-pressed'), 'true')
      assert.match(field(label).textContent, /打桩流程.*old/)
      await act(async () => picks()[1].click())
      await click('构建')
      await act(async () => [...container.querySelectorAll('button')].find(b => b.textContent.startsWith('合成出包')).click())
      await render(Home, { ...props, key: 'from-build' })
      assert.equal(picks()[1].getAttribute('aria-pressed'), 'true')
      assert.match(field(label).textContent, /构建信息.*new/)
      assert.equal(field('搜索打桩任务').value, task.name)
      await render(Home, { ...props, cwd: '/other', key: 'other' })
      assert.equal(field('搜索打桩任务').value, '')
      assert.equal(picks()[0].getAttribute('aria-pressed'), 'true')
      assert.match(field(label).textContent, /打桩流程.*old/)
      await change('搜索打桩任务', '没有匹配的任务')
      assert.equal(field(label), null)
      assert.match(container.textContent, /没有符合筛选/)
    })

    await t.test('概览只突出当前结论，展开状态按任务保存，刷新、切页和返回不会打断查看', async () => {
      const queueRef = { current: null }
      const props = { key: 'preview', queueRef, onOpen: row => opened.push(row.run_id) }
      const items = [
        { ...task, run_id: 'first', latest_pushed_build: modern, latest_attempt: modern, verified_count: 1, infra_error_count: 1 },
        { ...task, run_id: 'second', latest_pushed_build: older, latest_attempt: older },
      ]
      answer = () => response({ tasks: [...items, ...rows] })
      await render(Home, props)
      const preview = () => field('打桩任务概览')
      const controls = () => [...preview().querySelectorAll('button.fi-toggle[aria-expanded]')]
      const picks = () => [...field('打桩任务列表').querySelectorAll('[aria-pressed]')]
      const expanded = () => controls().map(control => {
        assert.equal(control.nextElementSibling.hidden, control.getAttribute('aria-expanded') === 'false')
        assert.equal(control.nextElementSibling.hasAttribute('inert'), control.nextElementSibling.hidden,
          'content losing focusability must not wait for the closing transition')
        return control.getAttribute('aria-expanded') === 'true'
      })
      const arrow = (index, key) => act(async () => {
        picks()[index].dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }))
      })
      assert.deepEqual(expanded(), [false, false])
      const next = preview().querySelector('.fi-next')
      assert.match(next.textContent, /核验需处理.*0\/2 通过.*环境异常 1 条/)
      assert.equal(next.querySelector('button:only-of-type').textContent, '查看原因')
      assert.equal(preview().querySelector('.fi-title button'), null, 'the primary action already opens the task')
      assert.match(preview().querySelector('.fi-title').textContent, /repo1.*new/)
      const count = requests.length
      await act(async () => controls()[0].click())
      await act(async () => controls()[1].click())
      await arrow(0, 'ArrowDown')
      assert.equal(document.activeElement, picks()[1])
      assert.deepEqual(expanded(), [false, false])
      await arrow(1, 'ArrowUp')
      assert.equal(document.activeElement, picks()[0])
      assert.deepEqual(expanded(), [true, true])
      await click('下一页')
      assert.deepEqual(expanded(), [false, false])
      await click('上一页')
      const track = () => preview().querySelector('.vd-process')
      const original = track()
      assert.equal(original.querySelectorAll('li').length, 5)
      assert.equal(original.querySelector('[aria-current=step][data-state=issue]').textContent, '真机核验')
      await click('构建')
      assert.equal(track(), original, 'changing tabs preserves the execution track')
      assert.deepEqual(expanded(), [true])
      await click('概览')
      assert.equal(requests.length, count)
      await render(Home, { ...props, reload: 1 })
      assert.equal(track(), original, 'refresh updates steps in place')
      assert.deepEqual(expanded(), [true, true])
      await act(async () => controls()[1].click())
      await act(async () => preview().querySelector('.fi-next button').click())
      assert.equal(opened.pop(), 'first')
      await render(Home, { ...props, key: 'preview-return' })
      assert.deepEqual(expanded(), [true, false])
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
      assert.match(field('打桩任务概览').querySelector('.fi-next').textContent, /出包失败.*上次已推送构建 new.*2\/2 通过/)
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

    await t.test('重试较早的构建成功后，其他构建的通过数仍不属于本次推送', async () => {
      answer = () => response({ tasks: [{ ...task, latest_attempt: older, latest_pushed_build: modern, passed_count: 2, verified_count: 2 }] })
      await render(Home, { key: 'other-push' })
      const preview = field('打桩任务概览').querySelector('.fi-next')
      assert.equal(preview.querySelector('h4').textContent, '个人分支已推送')
      assert.equal(preview.querySelector('[aria-current=step]').textContent, '推送分支')
      assert.equal(preview.querySelector('li:last-child').dataset.state, 'unknown')
      assert.ok(!button('全部通过1'))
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
      assert.match(field('打桩任务列表').textContent, /待出包/)
      assert.match(field('打桩任务概览').textContent, /未出包/)
    })

    await t.test('活动任务慢响应期间不重复发请求，回到终态停止轮询', async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] })
      const tick = ms => act(async () => t.mock.timers.tick(ms))
      const activity = () => response({ activity: { id: task.id, run_id: task.run_id, groups: [[], [], [], [], []] } })
      answer = ({ view }) => view === 'activity' ? activity() : response({ tasks: [{ ...task, status: 'generating' }] })
      await render(Home, { key: 'watch' })
      const offset = requests.length
      const pending = Promise.withResolvers()
      const waiting = Promise.withResolvers()
      let terminal = false
      answer = ({ view }) => view === 'overview' ? pending.promise : terminal ? activity() : waiting.promise
      await tick(1500)
      await tick(6000)
      assert.deepEqual(requests.slice(offset).map(r => r.view).sort(), ['activity', 'overview'])
      const inflight = requests.slice(offset).find(r => r.view === 'activity')
      assert.equal(inflight.task_id, task.id)
      terminal = true
      await act(async () => pending.resolve(response({ tasks: [task] })))
      assert.equal(inflight.signal.aborted, true)
      assert.ok(button('待出包1'))
      await act(async () => waiting.resolve(activity()))
      await tick(6000)
      // One final snapshot supersedes the interrupted read, then both polls stop.
      assert.deepEqual(requests.slice(offset).map(r => r.view).sort(), ['activity', 'activity', 'overview'])
    })

    await t.test('旧任务详情直接进入同一 Run 的桩点变更，识别失败仍可查看原因', async () => {
      const selected = []
      for (const status of ['verified', 'blocked']) {
        const recognition = { status, confirmed: status === 'verified' ? 1 : 0, total: 1 }
        answer = () => response({ task: { ...task, case_keys: ['c1'], cases: [{ case_key: 'c1', title: 'A' }], repositories: [],
          pushed_builds: [modern], latest_pushed_build: modern, point_state: { recognition } } })
        await render(Detail, { key: status, taskId: task.id, runId: task.run_id, onOpenPoints: row => selected.push([row.run_id, row.id]) })
        await click(status === 'verified' ? '桩点变更 · 已识别 1/1' : '查看未确认的桩点归属')
        assert.deepEqual(selected.pop(), ['r', 't'])
      }
    })

    await t.test('任务本身已就绪时，详情仍自动跟随出包、推送和失败', async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] })
      let attempt = { build_id: 'retry', status: 'composing' }
      answer = () => response({ task: { ...task, result_saved: true, case_keys: ['c1'], cases: [{ case_key: 'c1', title: 'A' }], repositories: [],
        pushed_builds: [modern], latest_pushed_build: modern, latest_attempt: attempt } })
      await render(Detail, { key: 'active-build', taskId: 't', runId: 'r' })
      const track = () => field('执行过程')
      assert.equal(track().querySelector('[aria-current=step]').textContent, '合成补丁')
      attempt = { ...attempt, status: 'pushing', current_repository: 'api', pushed_count: 1, repository_count: 2 }
      await act(async () => t.mock.timers.tick(1000))
      assert.equal(track().querySelector('[aria-current=step]').textContent, '推送分支')
      assert.match(field('执行进度').textContent, /api.*已推送 1\/2/)
      attempt = { ...attempt, status: 'failed', failure_repository: 'api', failure_phase: 'pushing', failure_reason: '推送结果待确认' }
      await act(async () => t.mock.timers.tick(1000))
      assert.equal(track().querySelector('[data-state=failed]').textContent, '推送分支')
      assert.match(field('执行进度').textContent, /api.*推送结果待确认/)
      const offset = requests.length
      await act(async () => t.mock.timers.tick(6000))
      assert.equal(requests.length, offset)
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
      const issues = () => field('当前构建异常用例')
      assert.match(issues().textContent, /风险已复现 · old.*c2 · B.*历史记录/)
      assert.equal(issues().closest('details'), null)
      assert.equal(issues().querySelectorAll('button').length, 1)
      await click('打开核验详情')
      assert.deepEqual(opened.pop(), { mode: 'view_verification', verifyId: 'v', runId: 'r', faultInjectionTaskId: 't', faultInjectionBuildId: 'old', caseKeys: ['c2'] })
      assert.equal([...container.querySelectorAll('button')].filter(el => el.textContent === '查看来源核验').length, 1)
      await click('查看来源核验')
      assert.deepEqual(opened.pop(), { mode: 'view_verification', verifyId: 'v', runId: 'r', faultInjectionTaskId: 't', faultInjectionBuildId: 'old', caseKeys: ['c2'] })
      await change('个人包名称或版本', 'draft')
      await render(Detail, { ...props, reload: 1 })
      assert.equal(field('个人包名称或版本').value, 'draft')
      await change('验证对应构建', 'new')
      assert.equal(field('实际结果').value, 'not_run')
      assert.equal(issues(), null, 'the previously selected build cannot explain this build')
      await render(Detail, { ...props, initialBuildId: 'gone', initialCaseKey: 'unknown' })
      assert.equal(field('验证对应构建').value, '')
      assert.equal(field('验证用例').value, '')
      assert.equal(button('保存构建与验证记录').disabled, true)
    })

    await t.test('同一次推送换包或改摘要会清空所有用例的旧结果及日志，新包可单独录入并保存', async () => {
      const build = { ...modern, package_id: 'A.zip', package_revision: 1, package_sha256: 'a'.repeat(64) }
      const saved = { case_key: 'c1', result: 'passed', execution_status: 'completed', risk_verdict: 'excluded',
        notes: 'IOPS 1500 业务验证通过', hits: 'A=1', source_verify_id: 'v', build }
      const detail = { ...task, case_keys: ['c1', 'c2'], cases: [{ case_key: 'c1', title: 'A' }, { case_key: 'c2', title: 'B' }],
        repositories: [], pushed_builds: [modern, older], latest_pushed_build: modern,
        build_metadata: { new: build }, verification: [saved] }
      const posts = []
      answer = (_, body) => {
        if (body) posts.push(body)
        return response({ task: detail })
      }
      await render(Detail, { runId: 'r', taskId: 't', key: 'replace-package' })
      await change('构建链接', 'https://build.example/test')
      assert.equal(field('实际结果').value, 'passed')
      assert.equal(field('包 SHA256（可选）').value, build.package_sha256)
      await change('验证用例', 'c2')
      await change('验证现象与记录', '旧草稿')
      await change('验证用例', 'c1')
      await change('执行日志内容', 'A=1')
      const delayed = Promise.withResolvers()
      const upload = field('选择执行日志文件')
      Object.defineProperty(upload, 'files', { value: [{ text: () => delayed.promise }] })
      await act(async () => upload.dispatchEvent(new window.Event('change', { bubbles: true })))
      await change('个人包名称或版本', 'B.zip')
      await act(async () => delayed.resolve('A=3'))
      assert.equal(field('包 SHA256（可选）').value, '')
      assert.equal(field('执行日志内容').value, '')
      assert.equal(field('实际结果').value, 'not_run')
      assert.equal(field('桩点实际命中').value, '')
      assert.equal(field('验证现象与记录').value, '')
      assert.match(field('验证历史').textContent, /A.zip/)
      await change('验证用例', 'c2')
      assert.equal(field('验证现象与记录').value, '')
      await change('验证用例', 'c1')
      await change('包 SHA256（可选）', 'b'.repeat(64))
      await change('实际结果', 'failed')
      await change('包 SHA256（可选）', 'c'.repeat(64))
      assert.equal(field('实际结果').value, 'not_run')
      await change('实际结果', 'passed')
      await change('桩点实际命中', 'A=2')
      await change('验证现象与记录', 'IOPS 1800 业务验证通过')
      await click('保存构建与验证记录')
      assert.equal(posts.length, 1)
      assert.equal(posts[0].build.package_id, 'B.zip')
      assert.equal(posts[0].build.package_sha256, 'c'.repeat(64))
      assert.deepEqual(posts[0].verification, { case_key: 'c1', result: 'passed', execution_status: 'completed',
        risk_verdict: 'excluded', notes: 'IOPS 1800 业务验证通过', hits: 'A=2' })
      await change('验证现象与记录', '旧版本临时记录')
      detail.build_metadata.new = { ...build, package_revision: 3 }
      await render(Detail, { runId: 'r', taskId: 't', key: 'replace-package', reload: 1 })
      assert.equal(field('实际结果').value, 'not_run')
      assert.equal(field('验证现象与记录').value, '')
    })

    await t.test('最新构建不可读时不默认回退，历史构建可按原规则手动选择', async () => {
      const unavailable = { ...task, build_unavailable: true, unavailable_build_id: 'broken-id', latest_pushed_build: null,
        latest_attempt: older, case_keys: ['c1'], cases: [{ case_key: 'c1', title: 'A' }], repositories: [], pushed_builds: [older],
        verification: [{ case_key: 'c1', result: 'failed', notes: '历史现象', build: older }] }
      answer = () => response({ tasks: [unavailable], unreadable_build_count: 1, task: unavailable })
      await render(Home, { key: 'unavailable' })
      assert.match(field('打桩任务列表').textContent, /构建待核对/)
      assert.ok(button('需处理1'))
      assert.ok(!button('去核验'))
      await render(Detail, { runId: 'r', taskId: 't', key: 'unavailable' })
      assert.match(container.querySelector('[role=alert]').textContent, /构建待核对.*broken-id/)
      assert.equal(field('验证对应构建').value, '')
      assert.equal(field('实际结果').value, 'not_run')
      assert.equal(field('实际结果').disabled, true)
      assert.equal(button('保存构建与验证记录').disabled, true)
      await change('验证对应构建', 'old')
      assert.equal(field('实际结果').value, 'failed')
      assert.equal(button('保存构建与验证记录').disabled, false)
      assert.match(container.querySelector('.fi-form-heading').textContent, /历史构建/)
      await click('只复测这一条')
      assert.equal(opened.pop().taskBuildId, 'old')
      unavailable.unavailable_build_id = ''
      unavailable.pushed_builds = []
      unavailable.result_saved = true
      await render(Detail, { runId: 'r', taskId: 't', key: 'unknown-build' })
      assert.match(container.querySelector('[role=alert]').textContent, /构建待核对/)
      assert.equal(button('保存构建与验证记录').disabled, true)
      assert.ok(!button('烧包后去真机核验') || button('烧包后去真机核验').disabled)
    })

    await t.test('多条异常区分环境异常和未触发，只展示当前构建每个用例的最新回执', async () => {
      const receipt = { case_key: 'a', result: 'failed', build: modern, source_verify_id: 'v1', at: '2026-01-01' }
      answer = () => response({ task: { ...task, case_keys: ['a', 'b', 'c'], cases: ['a', 'b', 'c'].map(case_key => ({ case_key })),
        repositories: [], pushed_builds: [modern, older], verification: [
          { ...receipt, notes: '已过时' },
          { ...receipt, at: '2026-01-02', execution_status: 'infra_error', notes: '清理异常' },
          { ...receipt, case_key: 'b', source_verify_id: 'v2', result: 'not_triggered' },
          { ...receipt, case_key: 'c', at: '2026-01-03', build: older, notes: '其他构建' },
        ] } })
      await render(Detail, { runId: 'r', taskId: 't', key: 'multiple' })
      const issues = field('当前构建异常用例')
      assert.match(issues.textContent, /执行或清理异常，结论待定.*另有 1 条异常用例.*目标故障未触发/)
      assert.doesNotMatch(issues.textContent, /已过时|其他构建|风险已复现|用例未通过/)
      assert.equal(issues.querySelector('details').open, false)
      await act(async () => issues.querySelector('summary').click())
      await act(async () => issues.querySelector('details button').click())
      assert.deepEqual(opened.pop(), { mode: 'view_verification', verifyId: 'v2', runId: 'r', faultInjectionTaskId: 't', faultInjectionBuildId: 'new', caseKeys: ['b'] })
    })

    await t.test('重复跳回同一核验时重选构建和用例，刷新和新增构建不覆盖独立草稿', async () => {
      const builds = [modern, older]
      const receipt = { case_key: 'c2', result: 'failed', hits: '', notes: '初始记录', build: older }
      answer = () => response({ task: { ...task, case_keys: ['c1', 'c2'], cases: [{ case_key: 'c1', title: 'A' }, { case_key: 'c2', title: 'B' }],
        repositories: [], pushed_builds: builds, latest_pushed_build: builds[0], verification: [receipt] } })
      const props = { runId: 'r', taskId: 't', initialBuildId: 'old', initialCaseKey: 'c2', handoffId: 1 }
      await render(Detail, props)
      await change('构建链接', 'https://build.example/old-draft')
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
      assert.equal(field('构建链接').value, 'https://build.example/old-draft')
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
