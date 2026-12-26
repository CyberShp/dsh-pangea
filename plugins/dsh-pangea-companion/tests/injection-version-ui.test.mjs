import assert from 'node:assert/strict'
import test from 'node:test'
import { createExecutionDesk } from '../src/execution-desk.js'
import { activitySnapshot } from '../src/verification-activity.js'

const scope = { cwd: '/project', data_root: '/project/data' }
const task = run_id => ({
  run_id, id: 'same-id', name: run_id === 'run-a' ? '读取超时' : '写入重试',
  status: 'ready', repo_ids: ['core', 'tools'], includable: true, result_saved: true,
  latest_pushed_build: { build_id: 'build-' + run_id, status: 'pushed', created_at: '2026-01-01T12:00:00Z' },
})
const rollback = run_id => ({ ...scope, action: 'rollback', run_id, task_id: 'same-id' })
const plan = (token, file = 'src/read.c') => ({ plan: {
  confirm_token: token, repositories: [
    { repo_id: 'core', branch: 'qa/person', head: 'c'.repeat(40), files: [file] },
    { repo_id: 'tools', branch: 'qa/person', head: 'e'.repeat(40), files: ['switch.h'] },
  ], preserved: [{ run_id: 'run-x', task_id: 'other', name: '保留的队列桩' }],
} })

// Drive the same task picker, activity subscription and version controls as the
// host. The transport alone is replaced, including delayed and partial replies.
function versionTest(name, run) {
  test(name, async t => {
    let Window
    try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
    catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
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
    const tasks = [task('run-a'), task('run-b')]
    const posts = [], polls = [], unexpected = []
    const state = { tasks, posts, polls, live: [] }
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      const { pathname, searchParams } = new URL(url, window.location.href)
      if (pathname === '/api/pangea-companion/fault-injection') {
        if (options?.method === 'POST') {
          const body = JSON.parse(options.body)
          posts.push(body)
          if (state.post) {
            const result = await state.post(body)
            if (result) return Response.json({ status: 'ok', ...result }, { status: result.progress ? 202 : 200 })
          }
        } else {
          const query = Object.fromEntries(searchParams)
          if (query.view === 'overview') return Response.json({ tasks })
          const selected = tasks.find(row => row.run_id === query.run_id && row.id === query.task_id)
          if (selected && query.view === 'activity') return Response.json({ status: 'ok', activity: activitySnapshot('injection', selected) })
          if (selected && query.view === 'pipeline' && selected.latest_pushed_build.build_id === query.build_id) {
            return Response.json({ status: 'ok', detail: { ...query, status: 'pushed', package_id: query.build_id + '.tar.gz' } })
          }
          if (selected && query.view === 'rollback-status' && state.progress) {
            polls.push(query)
            return Response.json({ status: 'ok', progress: state.progress })
          }
        }
      }
      unexpected.push([url, options?.body])
      return Response.json({ status: 'error', error: 'unexpected operation' }, { status: 400 })
    })
    const find = selector => container.querySelector(selector)
    const button = (label, selector = 'button') =>
      [...container.querySelectorAll(selector)].find(node => node.textContent.includes(label))
    const click = (label, selector) => act(async () => {
      const target = button(label, selector)
      assert.ok(target && !target.disabled, 'missing or disabled ' + label + ': ' + find('.ed-inner').textContent)
      target.click()
    })
    await act(async () => root.render(React.createElement(createExecutionDesk(React), {
      initialKind: 'injection', cwd: scope.cwd, dataRoot: scope.data_root, onOpenLiveVerification: input => state.live.push(input),
    })))
    await click('版本管理', '[role=tab]')
    await run({ state, act, find, button, click, panel: () => find('.iw-panel').textContent,
      tick: () => act(async () => t.mock.timers.tick(1100)) })
    assert.deepEqual(unexpected, [])
    assert.equal(find('[role=alert]')?.textContent, undefined)
  })
}

versionTest('撤回先核对保留任务、个人修改和跨仓文件，取消后重新预检，确认只使用最新范围并根据回执展示进度',
  async ({ state, click, panel, find, tick }) => {
    const first = 'a'.repeat(64), next = 'b'.repeat(64)
    const progress = { build_id: 'undo-1', status: 'composing', created_at: '2026-01-02T12:00:00Z', groups: [[], []] }
    state.post = body => {
      if (!body.confirm_token) return plan(state.posts.length === 1 ? first : next)
      state.tasks[0].latest_rollback = progress
      state.progress = progress
      return { progress }
    }
    await click('预览撤回范围')
    assert.match(panel(), /读取超时.*core.*qa\/person.*src\/read\.c.*tools.*switch\.h/)
    assert.match(find('.iw-keep').textContent, /保留的队列桩.*个人修改/)
    await click('取消', '.iw-bottom button')
    assert.equal(find('.iw-keep'), null)
    assert.deepEqual(state.posts, [rollback('run-a')])
    await click('预览撤回范围')
    await click('确认撤回并推送')
    assert.deepEqual(state.posts, [rollback('run-a'), rollback('run-a'), { ...rollback('run-a'), confirm_token: next }])
    assert.match(panel(), /正在重新合成/)
    Object.assign(progress, { status: 'pushing', repositories: [
      { repo_id: 'core', branch: 'qa/person', commit: '1'.repeat(40), pushed: true },
      { repo_id: 'tools', branch: 'qa/person', push_result: 'unconfirmed' },
    ] })
    await tick()
    assert.match(panel(), /正在推送撤回提交.*core.*已确认.*tools.*远端待确认/)
    progress.status = 'pushed'
    Object.assign(progress.repositories[1], { pushed: true, commit: '2'.repeat(40), push_result: 'confirmed' })
    await tick()
    assert.match(panel(), /本次打桩已撤回.*1111111111.*2222222222/)
    const query = { ...scope, run_id: 'run-a', task_id: 'same-id', view: 'rollback-status', build_id: 'undo-1' }
    assert.deepEqual(state.polls, [query, query, query])
    await tick()
    assert.equal(state.polls.length, 3)
    await click('执行现场', '[role=tab]')
    assert.match(find('[role=tabpanel]').textContent, /已撤回/)
  })

versionTest('同名任务跨 Run 切换后，迟到的旧撤回范围不能覆盖当前范围，也不能携带旧令牌推送',
  async ({ state, click, panel, act }) => {
    const delayed = Promise.withResolvers()
    const token = '2'.repeat(64)
    state.post = body => {
      if (body.run_id === 'run-a') return delayed.promise
      if (!body.confirm_token) return plan(token, 'src/new.c')
      state.progress = { build_id: 'undo-b', status: 'failed', error: '分支已变化，请重新预览', repositories: [] }
      return { progress: state.progress }
    }
    await click('预览撤回范围')
    assert.deepEqual(state.posts, [rollback('run-a')])
    await click('', '.ed-pick')
    await click('写入重试', '.ed-menu button')
    await click('版本管理', '[role=tab]')
    await click('预览撤回范围')
    await act(async () => delayed.resolve(plan('1'.repeat(64), 'src/old.c')))
    assert.match(panel(), /run-b.*写入重试.*new\.c/)
    assert.doesNotMatch(panel(), /run-a|old\.c/)
    await click('确认撤回并推送')
    assert.deepEqual(state.posts, [rollback('run-a'), rollback('run-b'), { ...rollback('run-b'), confirm_token: token }])
    assert.equal(state.polls[0].run_id, 'run-b')
    assert.match(panel(), /撤回未完成.*分支已变化/)
    await click('预览撤回范围')
    assert.deepEqual(state.posts.at(-1), rollback('run-b'))
  })

versionTest('Rebase 预检结果绑定仓库，阻断结果没有确认入口，确认后展示隔离分支和提交',
  async ({ state, click, find, panel, act, button }) => {
    const token = 'c'.repeat(64)
    const info = { branch: 'qa/person', sync_branch: 'main', head: 'b'.repeat(40), source_head: 'a'.repeat(40), commits: 3, published: 2 }
    state.post = body => ({ rebase: { ...info, ...(body.repo_id === 'core' ?
      { status: 'blocked', message: '待重放历史包含打桩交付记录' } : body.confirm_token ?
        { status: 'completed', result_ref: 'refs/heads/pangea/rebase/123', result_repo: '/private/objects.git', result_commit: '9'.repeat(40) } :
        { status: 'preview', confirm_token: token, message: '仅重放已提交的修改' }) } })
    await click('Rebase', '.iw-menu button')
    await click('预检 Rebase')
    assert.match(panel(), /待重放历史包含打桩交付记录/)
    assert.equal(button('确认在隔离分支 Rebase'), undefined)
    const picker = find('select[aria-label=版本操作仓库]')
    await act(async () => { picker.value = 'tools'; picker.dispatchEvent(new window.Event('change', { bubbles: true })) })
    assert.doesNotMatch(panel(), /待重放历史包含打桩交付记录/)
    await click('预检 Rebase')
    assert.match(panel(), /qa\/person.*main.*3 \/ 2.*仅重放已提交/)
    await click('确认在隔离分支 Rebase')
    assert.match(panel(), /refs\/heads\/pangea\/rebase\/123.*objects\.git.*9999999999/)
    const action = { ...scope, action: 'rebase', repo_id: 'tools' }
    assert.deepEqual(state.posts, [{ ...action, repo_id: 'core' }, action, { ...action, confirm_token: token }])
  })

versionTest('同步检查和同步到隔离副本分两步请求，不经过撤回或 Rebase 确认',
  async ({ state, click, panel, button }) => {
    state.post = body => ({ sync: { remote_branch: 'qa/person', sync_branch: 'main', behind: 4,
      ...(body.action === 'sync-check' ? { status: 'behind' } : { status: 'ready', base_commit: 'd'.repeat(40) }) } })
    await click('同步基线', '.iw-menu button')
    await click('检查更新')
    assert.match(panel(), /4 条待同步提交/)
    await click('同步到隔离副本')
    assert.match(panel(), /dddddddddd.*隔离副本已同步/)
    assert.equal(button('同步到隔离副本'), undefined)
    assert.deepEqual(state.posts, ['sync-check', 'sync-prepare'].map(action => ({ ...scope, action, repo_id: 'core' })))
  })

versionTest('撤回后只可查看历史产物，重新出包后才允许使用新版本进入真机核验',
  async ({ state, click, panel, button, find }) => {
    const row = state.tasks[0]
    row.latest_rollback = { build_id: 'undo-a', status: 'pushed', created_at: '2026-01-02T12:00:00Z' }
    await click('执行现场', '[role=tab]')
    await click('', '[aria-label=刷新执行工作台]')
    await click('内网构建', '[role=tab]')
    await click('构建产物', '.iw-menu button')
    assert.match(panel(), /已撤回.*历史出包记录.*build-run-a\.tar\.gz/)
    assert.equal(button('选择核验环境'), undefined)
    row.latest_pushed_build = { build_id: 'new-build', status: 'pushed', created_at: '2026-01-03T12:00:00Z' }
    await click('', '[aria-label=刷新执行工作台]')
    assert.equal(find('.iw-notice'), null)
    await click('构建产物', '.iw-menu button')
    assert.match(panel(), /new-build\.tar\.gz/)
    assert.doesNotMatch(panel(), /已撤回|build-run-a/)
    await click('选择核验环境')
    assert.equal(state.live.length, 1)
    assert.equal(state.live[0].taskBuildId, 'new-build')
    assert.equal(state.live[0].faultInjectionBuildId, undefined, '进入本任务核验，不能切成整包核验')
    assert.equal(state.live[0].runId, row.run_id)
    assert.equal(state.live[0].faultInjectionTaskId, row.id)
    assert.deepEqual(state.posts, [])
  })
