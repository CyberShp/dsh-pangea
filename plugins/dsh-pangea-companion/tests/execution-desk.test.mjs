import assert from 'node:assert/strict'
import test from 'node:test'
import { createExecutionDesk } from '../src/execution-desk.js'
import { activitySnapshot, verificationReceipts } from '../src/verification-activity.js'

const at = n => new Date(Date.UTC(2026, 11, 25, 9, 0, n)).toISOString()
const receipt = (n, command, extra) => ({
  session_id: 'lv-one', phase: 'worker', kind: 'exec', target: 'host', command_id: 'cmd-' + n,
  at: at(n), command, success: true, exit_code: 0, duration_ms: 9, ...extra,
})
const patch = (id, path, run_id = 'run-one') => ({
  id, run_id, name: '重试分支', repo_ids: ['storage'], status: 'generating', result_saved: true,
  activity: [{ phase: 'validating', repo_id: 'storage', path, message: '写入补丁', at: at(1), state: 'running' }],
})

// Summary and overview never contain the actual operation records. Only the
// corresponding activity request can populate the timeline and the inspector.
function summary({ activity, transcript, latest_attempt, ...task }) {
  if (latest_attempt) task.latest_attempt = summary(latest_attempt)
  return task
}

function deskTest(name, run) {
  test(name, async t => {
    let Window
    try {
      ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
    } catch (error) {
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
    const Desk = createExecutionDesk(React)
    const data = { live: [], injection: [] }
    const pending = new Map()
    const requests = []
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      requests.push({ url, method: options?.method || 'GET' })
      const { pathname, searchParams } = new URL(url, window.location.href)
      const { view, verify_id, run_id, task_id } = Object.fromEntries(searchParams)
      const kind = pathname.endsWith('/live-verification') ? 'live' : 'injection'
      if (view === (kind === 'live' ? 'summary' : 'overview')) return Response.json({ tasks: data[kind].map(summary) })
      const task = data[kind].find(row => kind === 'live' ? row.id === verify_id : row.id === task_id && row.run_id === run_id)
      if (view === 'output' && task && kind === 'live') {
        const row = task.transcript.find(item => item.command_id === searchParams.get('command_id'))
        assert.ok(row)
        return Response.json({ status: 'ok', id: task.id, run_id: task.run_id, command_id: row.command_id,
          command: row.command || '', stdout: row.stdout || '', stderr: row.stderr || '', body: '', more: {} })
      }
      if (view === 'receipts' && task && kind === 'live') return Response.json({
        status: 'ok', id: task.id, run_id: task.run_id, receipts: verificationReceipts(task, task.transcript),
      })
      if (view !== 'activity' || !task) throw new Error('Unexpected request ' + url)
      const activity = activitySnapshot(kind, task, task.transcript)
      await pending.get(task)?.()
      return Response.json({ status: 'ok', activity })
    })
    const find = selector => container.querySelector(selector)
    const click = (selector, label = '') => act(async () => {
      const button = [...container.querySelectorAll(selector)].find(el => el.textContent.includes(label))
      assert.ok(button, 'missing button ' + selector + ' ' + label)
      button.click()
    })
    await run({
      data, pending, act, find, click, requests, advance: n => act(async () => t.mock.timers.tick(n)), output: () => find('.ed-output').textContent,
      tick: () => act(async () => t.mock.timers.tick(1500)),
      mount: props => act(async () => root.render(React.createElement(Desk, { initialKind: 'live', ...props }))),
    })
    assert.equal(find('[role=alert]')?.textContent, undefined)
  })
}

deskTest('核验不混入打桩，查看历史时保留所选操作，返回当前后跟随回执，清理期间保留原始错误',
  async ({ data, mount, find, click, tick, output }) => {
    const task = {
      id: 'lv-one', run_id: 'run-one', name: '副本核验', mode: 'case', status: 'running', execution_stage: 'running',
      progress: { stage: 'running', step_index: 2, step_count: 4 }, transcript: [receipt(1, 'df -k .', { phase: 'preflight' })],
      activity: [{ phase: 'running', target: 'array', message: '检查阵列端口', command: 'anytest show port',
        command_id: 'cmd-2', state: 'running', at: at(2) }],
    }
    data.live.push(task)
    data.injection.push(patch('fi-one', 'src/io/retry.c'))
    const actions = []
    await mount({ onManage: row => actions.push(['live', row.id]) })
    const live = '[data-kind=live] .ed-task'
    const injection = '[data-kind=injection] .ed-task'
    assert.match(find(live).textContent, /检查阵列端口/)
    assert.equal(find(injection), null)
    assert.match(find('.ed-step').textContent, /2\s*\/\s*4/)
    assert.match(output(), /等待回执/)
    assert.match(output(), /anytest show port/)
    await click('.ed-stage', '环境预检')
    const pinned = find('.ed-log[aria-pressed=true]')
    assert.match(output(), /主机/)
    assert.match(output(), /退出码 0/)
    await click('[role=tab]', '命令记录')
    assert.match(output(), /cmd-1/)
    task.transcript.push(receipt(2, 'anytest show port', { target: 'array' }))
    task.activity = [{ phase: 'running', target: 'array', command_id: 'cmd-3', message: '查看文件状态',
      command: 'stat', state: 'running', at: at(3) }]
    await tick()
    assert.match(find(live).textContent, /查看文件状态/)
    await click('[role=tab]', '执行现场')
    assert.match(output(), /cmd-1/)
    assert.match(find('.ed-follow').textContent, /回到当前/)
    const selected = find('.ed-log[aria-pressed=true]')
    assert.equal(selected.title, pinned.title)
    task.transcript.push(receipt(3, 'stat replica.ready', {
      target: 'array', success: false, exit_code: 1, stderr: 'stat: replica.ready: No such file or directory',
    }))
    Object.assign(task, {
      execution_stage: 'cleanup', failure_stage: 'running', error: '找不到就绪标记',
      activity: [{ phase: 'cleanup', target: 'host', message: '执行已登记的恢复操作', state: 'running', at: at(4) }],
    })
    await tick()
    assert.ok(find('.ed-log[aria-pressed=true]') === selected)
    assert.match(output(), /cmd-1/)
    assert.match(find('.ed-attention').textContent, /异常/)
    assert.equal(find('[data-kind=live] [title=执行用例]').dataset.state, 'failed')
    assert.equal(find('[data-kind=live] [title=清理环境]').dataset.state, 'running')
    await click('.ed-follow')
    assert.match(output(), /阵列/)
    assert.match(output(), /replica\.ready: No such file or directory/)
    assert.match(output(), /退出码 1/)
    await click('.ed-stage', '清理环境')
    assert.match(output(), /主机/)
    assert.doesNotMatch(output(), /replica\.ready/)
    await click('.ed-follow')
    assert.match(output(), /cmd-3/)
    await click('.ed-manage')
    assert.deepEqual(actions, [['live', 'lv-one']])
  })

deskTest('自动跟随时按实际操作和回执切换，不重复展示同一条命令',
  async ({ data, mount, click, find, output, tick }) => {
    const task = {
      id: 'lv-one', run_id: 'run-one', name: '挂载核验', mode: 'case', status: 'running', execution_stage: 'running',
      progress: { stage: 'running', step_index: 1, step_count: 2 }, transcript: [],
      activity: [{ phase: 'running', target: 'host', command_id: 'cmd-1', command: 'findmnt',
        message: '查看挂载点', state: 'running', at: at(1) }],
    }
    data.live.push(task)
    await mount()
    assert.match(output(), /查看挂载点/)
    assert.match(output(), /等待回执/)
    await click('.ed-follow')
    task.transcript.push(receipt(1, 'findmnt'))
    task.activity.push({ phase: 'running', target: 'array', command_id: 'cmd-2', command: 'pidof',
      message: '查询进程标识', state: 'running', at: at(2) })
    task.progress.step_index++
    await tick()
    assert.match(output(), /查看挂载点/)
    assert.match(output(), /历史快照/)
    assert.doesNotMatch(output(), /等待回执/)
    await click('.ed-follow')
    assert.match(find('.ed-step').textContent, /2\s*\/\s*2/)
    assert.match(output(), /查询进程标识/)
    assert.match(output(), /等待回执/)
    task.transcript.push(receipt(2, 'pidof replica', { target: 'array' }))
    await tick()
    assert.equal(find('.ed-stages').querySelectorAll('.ed-stage').length, 5)
    await click('[role=tab]', '命令记录')
    assert.equal(find('.vr-list').querySelectorAll('.ed-log').length, 2)
    await click('[role=tab]', '执行现场')
    assert.match(output(), /阵列/)
    assert.match(output(), /cmd-2.*退出码 0/)
    assert.doesNotMatch(output(), /等待回执/)
    task.execution_stage = 'cleanup'
    task.activity.push({ phase: 'cleanup', target: 'host', state: 'running', at: at(3), message: '卸载文件系统' })
    await tick()
    assert.match(output(), /卸载文件系统/)
    assert.match(output(), /主机/)
    assert.equal(find('.ed-step'), null)
  })

deskTest('合成冲突定位到文件和行，点开历史文件查看实际差异，再返回冲突',
  async ({ data, mount, click, find, output, tick }) => {
    const task = patch('fi-one', 'src/io/retry.c')
    const file = task.activity[0]
    file.state = 'done'
    file.preview = { mode: 'write', line: 19, before: ['int result = 0;'], after: ['int result = inject ? -1 : 0;'] }
    task.activity.push({ ...file, at: at(2), path: 'src/io/queue.c', state: 'running', preview: undefined })
    data.injection.push(task)
    await mount({ initialKind: 'injection' })
    assert.match(output(), /queue\.c/)
    await click('.ed-log', 'retry.c')
    assert.match(output(), /已写入隔离副本.*19 行/)
    assert.match(find('code[data-sign="−"]').textContent, /int result = 0;/)
    assert.match(find('code[data-sign="+"]').textContent, /int result = inject \? -1 : 0;/)
    task.status = 'ready'
    task.activity[1].state = 'done'
    task.latest_attempt = {
      build_id: 'build-one', status: 'failed', failure_phase: 'composing', failure_repository: 'storage',
      failure_reason: '补丁合成失败', activity: [{ phase: 'composing', repo_id: 'storage', path: 'src/io/queue.c',
        message: '合并文件修改', state: 'failed', conflict_line: 32, error: '无法合并文件修改', at: at(3) }],
    }
    await tick()
    assert.match(output(), /src\/io\/queue\.c/)
    assert.match(output(), /第 32 行发生冲突/)
    assert.match(output(), /无法合并文件修改/)
    assert.equal(find('.vm-diff'), null)
    await click('.ed-log', 'retry.c')
    assert.match(output(), /int result = inject/)
    assert.doesNotMatch(output(), /发生冲突/)
    await click('.ed-follow')
    assert.match(output(), /第 32 行发生冲突/)
  })

deskTest('同名任务按 Run 和任务编号选择，切换后丢弃旧的固定记录与迟到回包',
  async ({ data, mount, click, tick, output, find, pending, act }) => {
    const a = patch('fi-one', 'src/alpha.c')
    const b = patch('fi-two', 'src/beta.c')
    const c = patch('fi-two', 'src/gamma.c', 'run-two')
    data.injection.push(c, b, a)
    await mount({ initialKind: 'injection', initialTask: { id: a.id, run_id: a.run_id } })
    assert.match(output(), /alpha\.c/)
    await click('.ed-log', 'alpha.c')
    const delayed = Promise.withResolvers()
    let requested = false
    pending.set(a, () => { requested = true; return delayed.promise })
    await tick()
    assert.ok(requested)
    await click('.ed-pick')
    await click('.ed-menu button', 'run-one · fi-two')
    assert.match(output(), /beta\.c/)
    assert.equal(find('.ed-follow').getAttribute('aria-pressed'), 'true')
    await act(async () => delayed.resolve())
    assert.match(output(), /beta\.c/)
    assert.doesNotMatch(find('.ed-inspect').textContent, /alpha\.c/)
    await click('.ed-pick')
    await click('.ed-menu button', 'run-two · fi-two')
    assert.match(output(), /gamma\.c/)
    assert.doesNotMatch(find('.ed-inspect').textContent, /beta\.c/)
  })

deskTest('并行任务继续执行时不移走当前任务的首条失败，清理和首错分别标示',
  async ({ data, mount, tick, find, output, click }) => {
    const task = {
      id: 'lv-one', run_id: 'run-one', name: '主备核验', status: 'running', execution_stage: 'running',
      transcript: [], activity: [{ phase: 'running', target: 'array', command_id: 'cmd-1',
        message: '查看文件状态', state: 'running', at: at(1) }],
    }
    const other = { ...task, id: 'lv-two', name: '并行核验', activity: [] }
    data.live.push(task, other)
    await mount()
    assert.match(output(), /等待回执/)
    task.transcript.push(
      receipt(1, 'stat replica.ready', { target: 'array', success: false, exit_code: 1, stderr: 'first failure' }),
      receipt(2, 'df', { success: false, exit_code: 1, stderr: 'second failure' }))
    task.execution_stage = 'cleanup'
    task.failure_stage = 'running'
    data.live.reverse()
    await tick()
    const row = () => find('.ed-task').textContent
    assert.match(row(), /阵列.*查看文件状态失败.*清理环境/)
    assert.match(output(), /first failure/)
    Object.assign(task, { status: 'failed', cleanup: { status: 'ok' } })
    await tick()
    assert.match(row(), /主备核验/)
    assert.match(output(), /first failure/)
    await click('.ed-pick')
    await click('.ed-menu button', '并行核验')
    assert.match(row(), /并行核验/)
    assert.doesNotMatch(output(), /first failure/)
  })

deskTest('等待新动作时显示本步说明，阶段变化后旧命令停止计时',
  async ({ data, mount, tick, find, output }) => {
    const task = {
      id: 'lv-one', run_id: 'run-one', name: '主备核验', status: 'running', execution_stage: 'running', mode: 'case',
      progress: { stage: 'running', target_key: 'unit', step_index: 2, step_count: 2 },
      targets: [{ target_key: 'unit', steps: ['检查空间', '检查标记'] }],
      transcript: [receipt(1, 'df')], activity: [],
    }
    data.live.push(task)
    await mount()
    assert.match(output(), /第 2 步.*检查标记/)
    assert.doesNotMatch(output(), /cmd-1/)
    task.activity.push({ phase: 'running', state: 'running', target: 'array', message: '查询文件', at: at(2) })
    await tick()
    assert.match(output(), /等待回执/)
    assert.match(find('.ed-purpose').textContent, /第 2 步.*检查标记/)
    task.execution_stage = 'cleanup'
    await tick()
    assert.doesNotMatch(output(), /等待回执|检查标记|查询文件/)
    assert.equal(find('.vm-elapsed'), null)
    assert.match(find('.ed-stage[data-state=running]').textContent, /清理环境/)
    assert.equal(find('.ed-stage[data-state=running]').disabled, true)
  })

deskTest('核验单独订阅，长列表按需读，跳转异常并只读回放，返回现场后保留任务',
  async ({ data, requests, click, find, output, mount, advance }) => {
    const task = {
      id: 'lv-one', run_id: 'run-one', mode: 'case', name: '预检', status: 'completed',
      transcript: Array.from({ length: 61 }, (_, i) => receipt(i + 1, 'df', i !== 1 ? {} : {
        success: false, exit_code: 2, stderr: 'failure from the first batch', target: 'array',
      })),
    }
    data.live.push(task)
    data.injection.push(patch('fi-one', 'src/io/queue.c'))
    await mount()
    assert.equal(find('[role=tablist]').querySelectorAll('[role=tab]').length, 4)
    assert.equal(find('[role=tab][aria-selected=true]').textContent, '执行现场')
    assert.ok(requests.every(r => !r.url.includes('fault-injection') && !r.url.includes('receipts')))
    await click('[role=tab]', '命令记录')
    assert.match(find('.vr-tools').textContent, /61 条回执/)
    assert.equal(find('.vr-list').querySelectorAll('button').length, 50)
    assert.match(output(), /cmd-61/)
    await click('.vr-pages button', '下一页')
    assert.doesNotMatch(output(), /cmd-61/)
    await click('[role=tab]', '异常定位')
    assert.match(output(), /first batch/)
    await click('.vr-link')
    assert.equal(find('[role=tab][aria-selected=true]').textContent, '命令回放')
    assert.equal(find('[aria-label=回放位置]').value, '2')
    await click('.vr-transport button', '上一条')
    assert.match(output(), /cmd-1 /)
    await click('.vr-play')
    await advance(1800)
    assert.equal(find('.vr-play').textContent, '播放')
    assert.match(output(), /first batch/)
    await advance(3500)
    assert.match(output(), /first batch/)
    await click('.vr-play')
    await click('[role=tab]', '命令记录')
    await advance(5000)
    await click('[role=tab]', '命令回放')
    assert.match(output(), /first batch/)
    await click('.vr-link')
    assert.equal(find('[role=tab][aria-selected=true]').textContent, '执行现场')
    assert.equal(find('[data-kind=injection]'), null)
    assert.ok(requests.every(r => !r.url.includes('fault-injection') && r.method === 'GET'))
    await mount({ initialKind: 'injection' })
    assert.equal(find('[data-kind=live]'), null)
    assert.equal(find('.vr-tabs'), null)
    assert.match(output(), /queue\.c/)
  })

deskTest('SSH 全部成功仍能区分两条业务异常，定位第二个用例的证据和回放', async ({ data, mount, find, click, output }) => {
  data.live.push({ id: 'lv-one', run_id: 'run-one', mode: 'case', name: '案例核验', status: 'completed', not_met_count: 2,
    transcript: [receipt(1, 'ls'), receipt(2, 'df')],
    case_results: [1, 2].map(n => ({ target_key: 'tc' + n, business_outcome: 'not_met', observed_behavior: 'err' + n,
      evidence_command_ids: ['cmd-' + n] })) })
  await mount()
  await click('[role=tab]', '异常定位')
  assert.equal(find('.vr-list').querySelectorAll('button').length, 2)
  await click('.vr-list button', 'tc2')
  assert.match(find('.vs-observed').textContent, /tc2.*err2.*cmd-2/)
  assert.doesNotMatch(find('.vs-observed').textContent, /err1|cmd-1/)
  await click('.vs-refs button', 'cmd-2')
  assert.match(output(), /cmd-2/)
  await click('.vr-link')
  assert.equal(find('[aria-label=回放位置]').value, '2')
  assert.match(output(), /退出码 0/)
})

deskTest('选中时间轴的物理端口，接线、预检回执与环境管理始终指向原任务', async ({ data, mount, find, click, output }) => {
  const env = { id: 'network:link24', network: { host: { name: 'h' }, array: { name: 'a' }, revision: 2,
    paths: { target: { host_nic: 'eth0', link_indices: [0], controller: 'B', array_port: 'B.IOM0.P0' } },
    links: [{ a: { role: 'host', device: 'h', port: 'eth0' }, b: { role: 'array', device: 'a', port: 'B.IOM0.P0' },
      evidence: { source: 'mac', strength: 'candidate', stale: true } }] } }
  data.live.push({ id: 'lv-one', mode: 'case', status: 'completed', environment: env,
    transcript: [receipt(1, 'ls', { phase: 'preflight' }), receipt(2, 'ip link show dev eth0')],
    cleanup: { status: 'ok', network_check: { status: 'unknown', before_command_ids: ['cmd-1'],
      rows: [{ target: 'host', port: 'eth0', field: 'link', roles: ['target'], before: 'UP', status: 'unknown' }] } } })
  let opened
  await mount({ onEnvironment: id => { opened = id } })
  await click('.vt-hit[aria-label*="cmd-2"]')
  assert.equal(find('.vs-line').dataset.focus, 'true')
  assert.match(output(), /eth0/)
  await click('.vs-replay-at')
  assert.equal(find('[aria-label=回放位置]').value, '2')
  assert.match(output(), /cmd-2/)
  await click('.vr-link', '回到现场')
  await click('.vs-line')
  assert.match(find('.vs-details').textContent, /候选.*需重查/)
  await click('.vs-open')
  assert.equal(opened, 'network:link24')
  await click('.vs-details button', '预检')
  assert.match(output(), /cmd-1/)
  assert.equal(find('[role=tab][aria-selected=true]').textContent, '命令记录')
})

deskTest('同一毫秒读取两个端口，回执先后到达不会把已固定的端口换成另一个', async ({ data, mount, find, click, tick, output }) => {
  const active = role => ({ at: at(1), phase: 'running', target: 'host', message: '查询接口', state: 'running',
    query_path: role, command: 'ip link show' })
  const env = { id: 'network:link24', network: { host: { name: 'h' }, array: { name: 'a' }, revision: 2,
    paths: { target: { host_nic: 'eth0', link_indices: [0] }, control: { host_nic: 'eth1', link_indices: [1] } },
    links: [0, 1].map(i => ({ a: { role: 'host', device: 'h', port: 'eth' + i }, b: { role: 'array', device: 'a', port: 'P' + i } })) } }
  const task = { id: 'lv-one', mode: 'case', status: 'running', execution_stage: 'running',
    environment: env, activity: [active('target'), active('control')] }
  data.live.push(task)
  await mount()
  await click('.vt-hit')
  assert.match(output(), /eth0/)
  task.activity = [active('control')]
  await tick()
  assert.match(output(), /eth0.*历史快照/)
  await click('.ed-follow')
  assert.match(output(), /eth1.*等待回执/)
  assert.equal(find('.vs-line[data-focus=true]').dataset.role, 'control')
})

deskTest('预检展示实际检查项，进入执行后保留原始回显并区分等待与本步回执',
  async ({ data, mount, tick, find, output }) => {
    const command = 'echo PANGEA_PREFLIGHT_OK; ip -o route show default; ip -br link show'
    const task = {
      id: 'lv-one', run_id: 'run-one', mode: 'case', status: 'preflight', execution_stage: 'preflight',
      transcript: [receipt(1, command, { phase: 'preflight', stdout: 'eth0 UP\neth1 DOWN' })],
    }
    data.live.push(task)
    await mount()
    assert.match(output(), /检查项.*SSH 连通性、路由、网卡状态/)
    assert.doesNotMatch(output(), /槽位映射/)
    assert.equal(find('pre[aria-label=命令]').textContent, command)
    assert.equal(find('pre[aria-label=回显]').textContent, 'eth0 UP\neth1 DOWN')
    Object.assign(task, { status: 'running', execution_stage: 'running', progress: { stage: 'running' } })
    await tick()
    assert.match(find('.vc-wait').textContent, /尚未收到业务命令回执/)
    assert.equal(find('[data-receipt=cmd-1] pre[aria-label=回显]').textContent, 'eth0 UP\neth1 DOWN')
    task.transcript.push(receipt(2, 'nvme list-subsys', { stdout: 'nvme0 live' }))
    await tick()
    assert.equal(find('[data-receipt=cmd-2] pre[aria-label=回显]').textContent, 'nvme0 live')
    assert.match(find('.vc-wait').textContent, /下一项操作/)
  })

deskTest('现场初始展示最近 50 项，滚动暂停跟随，分批补历史并回到最新',
  async ({ data, mount, tick, find, click, act, requests }) => {
    const task = {
      id: 'lv-one', run_id: 'run-one', mode: 'case', status: 'running', execution_stage: 'running',
      transcript: Array.from({ length: 238 }, (_, i) => receipt(i + 1, 'df', { stdout: 'output ' + (i + 1) })),
    }
    data.live.push(task)
    await mount()
    const count = () => find('.vc-content').querySelectorAll('[data-receipt]').length
    const reads = () => requests.filter(r => r.url.includes('view=receipts')).length
    assert.equal(count(), 50)
    assert.equal(find('[data-receipt]').dataset.receipt, 'cmd-189')
    assert.equal(reads(), 0)
    await act(async () => find('.vc-scroll').dispatchEvent(new window.WheelEvent('wheel', { deltaY: -120, bubbles: true })))
    task.transcript.push(receipt(239, 'lsblk', { stdout: 'new result' }))
    await tick()
    assert.equal(find('[data-receipt=cmd-239]'), null)
    assert.match(find('.ed-follow').textContent, /1 条新记录/)
    for (const n of [100, 150, 200, 238]) {
      await click('.vc-scroll .vc-more')
      assert.equal(count(), n)
      assert.equal(reads(), n > 200 ? 1 : 0)
    }
    assert.equal(find('.vc-scroll .vc-more'), null)
    assert.equal(find('[data-receipt]').dataset.receipt, 'cmd-1')
    await click('.vc-list button', '检查磁盘空间')
    assert.match(find('.ed-output').textContent, /output 1\D/)
    await click('.ed-follow')
    assert.equal(count(), 50)
    assert.equal(find('[data-receipt=cmd-239] pre[aria-label=回显]').textContent, 'new result')
    await click('.vc-expand')
    assert.equal(find('.vc-console').dataset.wide, 'true')
    await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' })))
    assert.equal(find('.vc-console').dataset.wide, 'false')
  })

deskTest('回放只追加已播放的回执，向上滚动暂停，回退不预取后面的回显',
  async ({ data, mount, find, click, act, requests, advance }) => {
    data.live.push({
      id: 'lv-one', run_id: 'run-one', mode: 'case', status: 'completed',
      transcript: [receipt(1, 'df'), receipt(2, 'stat', { stdout: 'second result' }), receipt(3, 'lsblk')],
    })
    await mount()
    const before = requests.length
    await click('[role=tab]', '命令回放')
    assert.equal(find('[data-receipt=cmd-2]'), null)
    assert.ok(!requests.slice(before).some(r => r.url.includes('command_id=cmd-2')))
    await click('.vr-transport button', '下一条')
    assert.ok(find('[data-receipt=cmd-1]'))
    assert.match(find('[data-receipt=cmd-2]').textContent, /second result/)
    await click('.vr-play')
    await act(async () => find('.vc-scroll').dispatchEvent(new window.WheelEvent('wheel', { deltaY: -100, bubbles: true })))
    await advance(5000)
    assert.equal(find('.vr-play').textContent, '播放')
    assert.equal(find('[data-receipt=cmd-3]'), null)
    await click('.vr-transport button', '上一条')
    assert.equal(find('[data-receipt=cmd-2]'), null)
    assert.equal(find('.vc-scroll').querySelectorAll('article').length, 1)
    assert.ok(requests.every(r => r.method === 'GET'))
  })

deskTest('操作详情展示大类微徽章与步骤意图，支持按大类筛选并采用中性灰滚动条',
  async ({ data, mount, find, click }) => {
    data.live.push({
      id: 'lv-one', run_id: 'run-one', mode: 'case', name: '故障切换核验', status: 'completed',
      targets: [{ target_key: 'tc-1', steps: [{ action: '断开业务网口验证切换' }, { action: '发起 FIO 业务验证' }] }],
      transcript: [
        receipt(1, 'echo PANGEA_PREFLIGHT_OK; ip -br link show', { phase: 'preflight' }),
        receipt(2, 'ip link set dev eth1 down', { gate_phase: 'armed', case_key: 'tc-1', step: 1 }),
        receipt(3, 'fio --name=io --rw=read', { gate_phase: 'armed', case_key: 'tc-1', step: 2 }),
        receipt(4, '/opt/bin/custom_diag --check', { gate_phase: 'armed' }),
        receipt(5, 'ip link set dev eth1 up', { phase: 'cleanup' }),
      ],
    })
    await mount()
    assert.ok(find('.vc-filters'))
    assert.match(find('.vc-list').textContent, /故障注入/)
    assert.match(find('.vc-list').textContent, /断开网口链路/)
    assert.match(find('.vc-list').textContent, /第 1 步 · 断开业务网口验证切换/)
    assert.match(find('.vc-list').textContent, /运行 custom_diag/)
    await click('.vc-filters button', '故障注入')
    assert.equal(find('.vc-list').querySelectorAll('button:not(.vc-more)').length, 1)
    assert.match(find('.vc-list').textContent, /断开网口链路/)
    await click('.vc-filters button', '其他操作')
    assert.equal(find('.vc-list').querySelectorAll('button:not(.vc-more)').length, 1)
    assert.match(find('.vc-list').textContent, /运行 custom_diag/)
    await click('.vc-filters button', '全部')
    assert.equal(find('.vc-list').querySelectorAll('button:not(.vc-more)').length, 6)
    const styles = [...document.querySelectorAll('style')].map(el => el.textContent).join('\n')
    assert.doesNotMatch(styles, /scrollbar-color:#91b7f0|scrollbar-color:#96b6e2/)
    assert.match(styles, /scrollbar-color:#cbd5e1 transparent/)
  })

deskTest('从执行现场切到命令回放再切回执行现场，已读取回显命中缓存不重复请求且无报错',
  async ({ data, mount, find, click, requests }) => {
    data.live.push({
      id: 'lv-one', run_id: 'run-one', mode: 'case', name: '缓存核验', status: 'completed',
      transcript: [
        receipt(1, 'df -h', { stdout: 'cached stdout one' }),
        receipt(2, 'lsblk', { stdout: 'cached stdout two' }),
      ],
    })
    await mount()
    assert.equal(find('[data-receipt=cmd-1] pre[aria-label=回显]').textContent, 'cached stdout one')
    assert.equal(find('[data-receipt=cmd-2] pre[aria-label=回显]').textContent, 'cached stdout two')
    const outputReads = () => requests.filter(r => r.url.includes('view=output')).length
    const initialOutputReads = outputReads()
    assert.equal(initialOutputReads, 2)
    await click('[role=tab]', '命令回放')
    assert.equal(find('[role=tab][aria-selected=true]').textContent, '命令回放')
    assert.equal(find('[data-receipt=cmd-1] pre[aria-label=回显]').textContent, 'cached stdout one')
    assert.equal(outputReads(), initialOutputReads)
    await click('[role=tab]', '执行现场')
    assert.equal(find('[role=tab][aria-selected=true]').textContent, '执行现场')
    assert.equal(find('[data-receipt=cmd-1] pre[aria-label=回显]').textContent, 'cached stdout one')
    assert.equal(find('[data-receipt=cmd-2] pre[aria-label=回显]').textContent, 'cached stdout two')
    assert.equal(outputReads(), initialOutputReads)
    assert.equal(find('[role=alert]'), null)
  })
