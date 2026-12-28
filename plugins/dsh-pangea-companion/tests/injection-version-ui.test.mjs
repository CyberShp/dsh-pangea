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
          if (selected && query.view === 'activity') return Response.json({ status: 'ok',
            activity: activitySnapshot('injection', state.activity ? state.activity(selected) : selected) })
          if (selected && query.view === 'changes') return Response.json({ status: 'ok', detail: {
            run_id: selected.run_id, task_id: selected.id, point_state: state.detail ? await state.detail(selected) : selected.point_state,
            files: [{ repo_id: 'core', path: 'src/read.c', points: ['read', 'write'] }],
          } })
          if (selected && query.view === 'pipeline' && selected.latest_pushed_build.build_id === query.build_id) {
            return Response.json({ status: 'ok', detail: { ...query, status: 'pushed', package_id: query.build_id + '.tar.gz', ...selected.build } })
          }
          if (selected && query.view === 'pipeline-jobs') return Response.json({ status: 'ok', jobs: [] })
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

const enter = (act, field, value) => act(async () => {
  field.value = value
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
})
const ids = ['read', 'write', 'link']
function pointState(build_id, active = ids, revised = false) {
  return { build_id, supported: true, active_point_ids: active, withdrawn_point_ids: ids.filter(id => !active.includes(id)),
    eligible_case_keys: active.map(id => 'case-' + id), affected_case_keys: ['case-read'], revised,
    requires_rebuild: revised && Boolean(active.length),
    points: ids.map((id, i) => ({ id, name: ['读超时', '写失败', '链路异常'][i], repo_id: 'core', path: 'src/read.c',
      shared: true, active: active.includes(id), case_keys: ['case-' + id] })),
  }
}
const pointPlan = (operation, point_ids, active_point_ids) => ({ plan: {
  ...plan('e'.repeat(64)).plan, operation, point_ids, active_point_ids, shared_files: ['src/common.c'],
  affected_case_keys: point_ids.map(id => 'case-' + id),
} })
const openPoints = async (state, click, points) => {
  state.tasks[0].point_state = points
  await click('', '[aria-label=刷新执行工作台]')
  await click('桩点变更', '[role=tab]')
}

versionTest('同文件桩点单选撤回展示共享与保留范围，回执切换到新版本，重新构建前不允许带旧包核验',
  async ({ state, click, panel, find, tick, button, act }) => {
    const row = state.tasks[0]
    const points = pointState(row.latest_pushed_build.build_id)
    const request = { ...rollback('run-a'), operation: 'withdraw', point_ids: ['read'] }
    const keep = ['write', 'link']
    const progress = { build_id: 'partial', status: 'composing', operation: 'withdraw', point_ids: ['read'] }
    state.post = body => {
      if (!body.confirm_token) return pointPlan('withdraw', ['read'], keep)
      row.latest_rollback = progress
      state.progress = progress
      return { progress }
    }
    await openPoints(state, click, points)
    assert.equal(find('.iw-ownership'), null)
    assert.match(panel(), /读超时.*共享.*写失败.*共享.*链路异常/)
    await click('', '[aria-label="查看原始文件变更 读超时"]')
    assert.match(find('.iw-focus').textContent, /原始补丁.*read\.c/)
    await click('返回桩点')
    await click('', '[aria-label="撤回桩点 读超时"]')
    assert.match(panel(), /确认撤回 1 个桩点.*读超时.*保留桩点.*写失败、链路异常.*共享代码.*common\.c.*case-read.*个人修改/)
    assert.deepEqual(state.posts, [request])
    await click('确认撤回并推送')
    assert.deepEqual(state.posts[1], { ...request, confirm_token: 'e'.repeat(64) })
    assert.match(panel(), /正在重新合成/)
    progress.status = 'pushing'
    await tick()
    assert.match(panel(), /正在推送撤回提交/)
    progress.status = 'pushed'
    row.latest_pushed_build = { build_id: 'partial', status: 'pushed', created_at: '2026-02-02T00:00:00Z' }
    row.point_state = pointState('partial', keep, true)
    await tick()
    assert.match(panel(), /当前 2.*已撤回 1.*待重新构建/)
    assert.equal(find('[aria-label="恢复桩点 读超时"]').disabled, false)
    await click('待重新构建', '.iw-rebuild')
    assert.match(panel(), /需重新构建.*可核验 2.*case-read/)
    await click('构建产物', '.iw-menu button')
    assert.equal(button('选择核验环境'), undefined)
    state.post = body => {
      row.build = body.build
      row.point_state.requires_rebuild = false
      return { task: row }
    }
    assert.equal(find('.iw-register button').disabled, true)
    await enter(act, find('.iw-register input'), '  io-read-off.tgz  ')
    await click('登记新包', '.iw-register button')
    assert.deepEqual(state.posts.at(-1), { ...scope, run_id: row.run_id, task_id: row.id, action: 'verify', build_id: 'partial',
      build: { build_id: 'partial', package_id: 'io-read-off.tgz', package_sha256: '' } })
    assert.equal(find('.iw-register'), null)
    assert.match(panel(), /人工登记.*io-read-off.tgz/)
    await click('选择核验环境')
    assert.equal(state.live[0].taskBuildId, 'partial')
    assert.equal(state.live[0].caseKeys, undefined)
    assert.equal(state.live[0].faultInjectionBuildId, undefined)
  })

versionTest('批量选择只允许同状态桩点，取消不会推送，恢复使用所选编号',
  async ({ state, click, act, panel, find }) => {
    const points = pointState('build-run-a', ['read', 'link'], true)
    state.post = body => body.confirm_token ? { progress: state.progress = {
      status: 'failed', build_id: 'rejected', operation: 'restore', point_ids: ['write'], error: '个人修改冲突',
    } } : pointPlan(body.operation, body.point_ids, body.operation === 'withdraw' ? [] : ids)
    await openPoints(state, click, points)
    const check = name => find('[aria-label="选择桩点 ' + name + '"]')
    await act(async () => check('读超时').click())
    assert.equal(check('写失败').disabled, true)
    assert.equal(find('[aria-label="撤回桩点 链路异常"]').disabled, true)
    await act(async () => check('链路异常').click())
    await click('预览撤回 · 2')
    assert.match(panel(), /确认撤回 2 个桩点.*保留 0 个桩点/)
    assert.deepEqual(state.posts, [{ ...rollback('run-a'), operation: 'withdraw', point_ids: ['read', 'link'] }])
    await click('取消')
    await click('取消选择')
    await click('', '[aria-label="恢复桩点 写失败"]')
    assert.match(panel(), /确认恢复 1 个桩点.*写失败.*保留 3 个桩点/)
    await click('确认恢复并推送')
    assert.match(panel(), /恢复未完成.*个人修改冲突/)
    assert.deepEqual(state.posts[2], { ...rollback('run-a'), operation: 'restore', point_ids: ['write'], confirm_token: 'e'.repeat(64) })
    await click('返回桩点')
    assert.match(panel(), /当前 2.*已撤回 1/)
  })

versionTest('全部撤回后保留批量恢复入口，预览与选择不符时不允许确认',
  async ({ state, click, act, panel, find, button }) => {
    state.tasks[0].latest_rollback = state.progress = { build_id: 'fully-removed', status: 'pushed', created_at: '2026-02-02T00:00:00Z' }
    await openPoints(state, click, pointState('fully-removed', [], true))
    assert.match(panel(), /当前 0.*已撤回 3/)
    state.post = () => plan('f'.repeat(64))
    await click('', '[aria-label="恢复桩点 写失败"]')
    assert.match(panel(), /范围与预览不一致/)
    assert.equal(button('确认恢复并推送'), undefined)
    state.post = body => pointPlan(body.operation, body.point_ids, body.point_ids)
    for (const name of ['读超时', '写失败']) await act(async () => find('[aria-label="选择桩点 ' + name + '"]').click())
    await click('预览恢复 · 2')
    assert.match(panel(), /确认恢复 2 个桩点.*读超时、写失败/)
    assert.deepEqual(state.posts[1], { ...rollback('run-a'), operation: 'restore', point_ids: ['read', 'write'] })
  })

const historical = {
  ...pointState('build-run-a'), supported: false, reason: '仅支持整任务撤回',
}
const recognized = {
  ...pointState('build-run-a'),
  recognition: { status: 'verified', confirmed: 3, total: 3, cached: false,
    evidence: ids.map(id => ({ id, basis: '原始修改和桩点标记一致', shared: true })) },
}

versionTest('首次打开历史任务，现场显示识别结果，进入详情时以当前补丁核对结果为准',
  async ({ state, click, panel, find }) => {
    const b = state.tasks[1]
    b.point_state = { ...historical, build_id: 'build-run-b' }
    state.activity = row => ({ ...row, point_state: recognized })
    state.detail = () => ({ ...b.point_state, recognition: { status: 'blocked', reason: '补丁已变化', total: 3, confirmed: 0 } })
    await click('', '.ed-pick')
    await click('写入重试', '.ed-menu button')
    await click('已识别历史桩点归属', '.iw-origin')
    assert.match(panel(), /暂不能按桩点操作.*补丁已变化/)
    assert.ok(find('[aria-label="撤回桩点 读超时"]').disabled)
    await click('执行现场', '[role=tab]')
    assert.equal(find('.iw-origin').textContent, '历史桩点归属未确认')
    assert.deepEqual(state.posts, [])
  })

versionTest('历史归属按详情自动识别，依据默认折叠，单点撤回、恢复均需核对范围后确认',
  async ({ state, click, find, panel, act }) => {
    const delayed = Promise.withResolvers()
    state.detail = () => delayed.promise
    state.tasks[0].point_state = historical
    await click('', '[aria-label=刷新执行工作台]')
    await click('查看桩点归属')
    assert.match(panel(), /正在核对原始补丁和桩点归属/)
    assert.equal(find('.iw-point-action'), null)
    await act(async () => delayed.resolve(recognized))
    assert.match(find('.iw-ownership summary').textContent, /已识别历史桩点归属.*已确认 3 \/ 3.*识别依据/)
    assert.doesNotMatch(panel(), /仅支持整任务撤回/)
    assert.equal(find('.iw-ownership details').open, false)
    await click('识别依据', 'summary')
    assert.equal(find('.iw-ownership details').open, true)
    assert.match(find('.iw-basis').textContent, /读超时.*原始修改和桩点标记一致.*共享代码.*写失败.*链路异常/)
    assert.deepEqual(state.posts, [])
    state.post = body => pointPlan(body.operation, body.point_ids, body.operation === 'restore' ? ids : ['write', 'link'])
    await click('', '[aria-label="撤回桩点 读超时"]')
    assert.match(panel(), /确认撤回 1 个桩点.*保留桩点.*写失败、链路异常.*共享代码.*个人修改/)
    await click('取消')
    state.detail = () => ({ ...pointState('build-run-a', ['write', 'link'], true),
      recognition: { ...recognized.recognition, cached: true } })
    await click('执行现场', '[role=tab]')
    await click('桩点变更', '[role=tab]')
    assert.match(find('.iw-basis').textContent, /沿用历史补丁的识别记录/)
    await click('', '[aria-label="恢复桩点 读超时"]')
    assert.match(panel(), /确认恢复 1 个桩点.*读超时.*保留 3 个桩点/)
    assert.deepEqual(state.posts, ['withdraw', 'restore'].map(operation =>
      ({ ...rollback('run-a'), operation, point_ids: ['read'] })))
  })

versionTest('历史补丁无法确认归属时禁用单点和批量操作，仍可查看原始补丁和预览整任务撤回',
  async ({ state, click, find, panel }) => {
    state.detail = () => ({ ...historical, recognition: { status: 'blocked', confirmed: 1, total: 3,
      reason: '共享修改缺少明确归属', evidence: [{ id: 'read', basis: '桩点标记', shared: true }] } })
    await openPoints(state, click, recognized)
    assert.match(panel(), /暂不能按桩点操作.*已确认 1 \/ 3.*共享修改缺少明确归属/)
    assert.doesNotMatch(panel(), /已识别历史桩点归属/)
    assert.ok(find('[aria-label="撤回桩点 读超时"]').disabled)
    assert.ok(find('[aria-label="选择桩点 写失败"]').disabled)
    await click('查看原始补丁')
    assert.match(find('.iw-focus').textContent, /原始补丁.*read\.c/)
    await click('返回桩点')
    await click('查看整任务撤回')
    assert.deepEqual(state.posts, [])
    state.post = () => plan('b'.repeat(64))
    await click('预览撤回范围')
    assert.deepEqual(state.posts, [rollback('run-a')])
  })

versionTest('历史记录缺失桩点清单时显示原因，保留文件入口，不伪造识别依据',
  async ({ state, click, find, panel }) => {
    state.detail = () => ({ supported: false, recognition: { status: 'blocked', total: 0, confirmed: 0,
      reason: '缺少历史桩点清单', evidence: [] } })
    await click('桩点变更', '[role=tab]')
    assert.match(panel(), /暂不能按桩点操作.*缺少历史桩点清单/)
    assert.equal(find('.iw-ownership summary'), null)
    assert.equal(find('.iw-point-action'), null)
    await click('查看原始补丁')
    await click('返回桩点')
    assert.deepEqual(state.posts, [])
  })

versionTest('同名跨 Run 切换后，迟到的历史识别结果不能解锁当前任务',
  async ({ state, click, find, panel, act }) => {
    const delayed = Promise.withResolvers()
    state.detail = row => row.run_id === 'run-a' ? delayed.promise : { ...pointState('build-run-b'), supported: false,
      recognition: { status: 'blocked', reason: '文件记录无法核实', total: 3, confirmed: 0 } }
    await openPoints(state, click, historical)
    await click('', '.ed-pick')
    await click('写入重试', '.ed-menu button')
    await click('桩点变更', '[role=tab]')
    await act(async () => delayed.resolve(recognized))
    assert.match(panel(), /文件记录无法核实/)
    assert.ok(find('[aria-label="撤回桩点 读超时"]').disabled)
    assert.deepEqual(state.posts, [])
  })

versionTest('旧任务缺少归属时禁用单点和批量操作，始终保留整任务撤回',
  async ({ state, click, find, panel }) => {
    await openPoints(state, click, { ...pointState('build-run-a'), supported: false, reason: '仅支持整任务撤回' })
    assert.match(panel(), /仅支持整任务撤回/)
    assert.ok(find('[aria-label="撤回桩点 读超时"]').disabled)
    assert.ok(find('[aria-label="选择桩点 读超时"]').disabled)
    state.post = () => plan('b'.repeat(64))
    await click('版本管理', '[role=tab]')
    await click('预览撤回范围')
    assert.deepEqual(state.posts, [rollback('run-a')])
  })

versionTest('跨 Run 切换时丢弃迟到的桩点预览，整任务撤回后可直接切至桩点恢复',
  async ({ state, click, act, panel, button }) => {
    const delayed = Promise.withResolvers()
    const b = state.tasks[1]
    b.latest_rollback = state.progress = { build_id: 'removed-b', status: 'pushed', created_at: '2026-02-02T00:00:00Z' }
    b.point_state = pointState('removed-b', [], true)
    state.post = body => body.run_id === 'run-a' ? delayed.promise : pointPlan('restore', ['link'], ['link'])
    await openPoints(state, click, pointState('build-run-a'))
    await click('', '[aria-label="撤回桩点 读超时"]')
    await click('', '.ed-pick')
    await click('写入重试', '.ed-menu button')
    await click('版本管理', '[role=tab]')
    await click('选择桩点恢复')
    await click('', '[aria-label="恢复桩点 链路异常"]')
    await act(async () => delayed.resolve(pointPlan('withdraw', ['read'], ['write', 'link'])))
    assert.match(panel(), /确认恢复 1 个桩点.*链路异常/)
    assert.equal(button('确认撤回并推送'), undefined)
    assert.deepEqual(state.posts, [
      { ...rollback('run-a'), operation: 'withdraw', point_ids: ['read'] },
      { ...rollback('run-b'), operation: 'restore', point_ids: ['link'] },
    ])
  })

versionTest('登记新包仅绑定当前桩点版本，拒绝无效校验值，支持只填 SHA-256 且不写入核验结果',
  async ({ state, click, act, panel, find, button }) => {
    const row = state.tasks[0]
    row.point_state = pointState('unrelated', ['read'], true)
    await click('', '[aria-label=刷新执行工作台]')
    await click('内网构建', '[role=tab]')
    await click('构建产物', '.iw-menu button')
    assert.equal(button('登记新包'), undefined)
    assert.equal(button('选择核验环境'), undefined)
    row.point_state.build_id = row.latest_pushed_build.build_id
    await click('', '[aria-label=刷新执行工作台]')
    await enter(act, find('.iw-register label:last-of-type input'), 'ABC')
    assert.equal(find('.iw-register button').disabled, true)
    assert.match(panel(), /64 位十六进制/)
    await enter(act, find('.iw-register label:last-of-type input'), 'F'.repeat(64))
    assert.deepEqual(state.posts, [])
    state.post = body => {
      row.point_state.requires_rebuild = false
      row.build = body.build
      return { task: row }
    }
    await click('登记新包', '.iw-register button')
    assert.deepEqual(state.posts, [{ ...scope, action: 'verify', run_id: 'run-a', task_id: row.id, build_id: 'build-run-a',
      build: { build_id: 'build-run-a', package_id: '', package_sha256: 'f'.repeat(64) } }])
    assert.match(panel(), /人工登记.*f{64}/)
    assert.ok(button('选择核验环境'))
    assert.equal(button('登记新包'), undefined)
  })
