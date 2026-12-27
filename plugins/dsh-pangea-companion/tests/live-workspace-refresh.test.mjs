import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveVerificationWorkspace } from '../src/live-verification-view.js'

// All requests are in memory. The test holds reads open rather than relying on
// wall-clock thresholds or talking to an actual environment.
test('live workspace isolates slow panes, ignores superseded responses, and follows a selected verification', async t => {
  let Window, React, createRoot
  try {
    ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
    const window = new Window({ url: 'http://localhost/' })
    for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Event']) {
      Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true })
    }
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    React = await import('react')
    ;({ createRoot } = await import('react-dom/client'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    return t.skip('React DOM test dependencies not installed')
  }
  const { act, createElement } = React
  const container = document.body.appendChild(document.createElement('div'))
  const Workspace = createLiveVerificationWorkspace(React)
  const root = createRoot(container)
  const render = props => act(async () => root.render(createElement(Workspace, { cwd: '/demo', ...props })))
  const text = () => container.textContent
  const button = label => [...container.querySelectorAll('button')].find(el => el.textContent.startsWith(label))
  const click = label => act(async () => {
    const target = button(label)
    assert.equal(target?.disabled, false, 'missing or disabled: ' + label)
    target.click()
  })
  const change = (label, value) => act(async () => {
    const control = container.querySelector('[aria-label="' + label + '"]')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
    control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const rows = () => container.querySelectorAll('tbody tr').length
  const requests = []
  const pending = () => Promise.withResolvers()
  const first = pending()
  const expert = pending()
  const delayed = pending()
  const terminal = pending()
  const delayedLocks = pending()
  const environment = { id: 'lab1', name: '实验室甲', host_alias: 'hostA' }
  const envs = [environment, { id: 'lab2', name: '实验室乙' }, { id: 'lab3', name: '实验室丙', array: { ip: '192.0.2.2' } }]
  const inventory = envs.map(({ id, name }, i) => ({
    id, name, kind: i === 2 ? 'array' : 'host', model: '', address: ['192.0.2.1', '', '192.0.2.2'][i],
    ports: [{ id: 'p', name: 'P0', link: 'unknown' }],
  }))
  const network = { id: 'net', name: '实验室组网', deviceIds: ['lab1', 'lab3'],
    links: [{ a: { deviceId: 'lab1', portId: 'p' }, b: { deviceId: 'lab3', portId: 'p' } }] }
  let topology = { revision: 1, devices: inventory, networks: [network] }
  const library = () => [...container.querySelectorAll('.md-item')].map(el => el.dataset.deviceId)
  const live = { id: 'verify-1', run_id: 'run-live', name: '核验甲', mode: 'direct_risk', status: 'running', progress: { stage: 'running', message: '正在核对结果' },
    environment: { id: 'lab1', name: '实验室甲' }, created_at: '2026-02-02T00:00:00Z' }
  const history = { id: 'verify-2', name: '核验乙', mode: 'fault_injection', status: 'confirmed',
    environment_id: 'device:lab2', environment: { name: '实验室甲' },
    fault_injection_build_id: 'build', pending_sync_count: 2,
    targets: ['A', 'B'].map(id => ({ source_fi_task_id: 'task-' + id, source_run_id: 'run-' + id, case_key: 'same', target_key: id + '-same' })),
    confirmed_verdicts: ['A', 'B'].map(id => ({ target_key: id + '-same', verdict: 'blocked' })) }
  const tasks = [live, history, ...Array.from({ length: 21 }, (_, i) => ({ id: 'old-' + i, status: 'failed', error: '读取中断' }))]
  Object.assign(tasks[2], { run_id: 'run-old', environment: { id: 'lab1' }, created_at: '2026-01-01T00:00:00Z' })
  let locks = {
    '192.0.2.1': { activity: 'SSH MCP · 分析执行器', environment_id: 'lab1' },
    '192.0.2.2': { verify_id: live.id, environment_id: 'lab3' },
  }
  let readLocks = () => respond({ locks })
  let summary = () => first.promise
  let detail = () => delayed.promise
  const respond = value => new Response(JSON.stringify(value))
  t.mock.method(globalThis, 'fetch', async (path, opts = {}) => {
    const { searchParams, pathname } = new URL(path, 'http://localhost/')
    const id = searchParams.get('verify_id')
    const key = id || searchParams.get('view') || (searchParams.has('locks') ? 'locks' : pathname.split('/').pop())
    requests.push({ key, signal: opts.signal })
    if (key === 'summary') return summary()
    if (key === 'locks') return readLocks()
    if (key === 'expert') return expert.promise
    if (key === 'environments') return respond({ environments: envs, locks })
    if (key === 'manual-topology') {
      if (opts.method === 'POST') {
        const next = JSON.parse(opts.body)
        assert.equal(next.revision, topology.revision)
        topology = { ...next, revision: next.revision + 1 }
      }
      return respond({ ...topology, locks })
    }
    if (id === live.id) return detail()
    if (id === history.id) return respond({ task: history, transcript: [] })
    if (key === 'all') return respond({ tasks: [], builds: [
      { id: 'restore', status: 'pushed', restore_baseline: true, items: [] },
      { id: 'empty', status: 'ready', items: [] },
      { id: 'current', status: 'pushed', items: [{ task_id: 't' }] },
    ] })
    throw new Error('Unexpected request: ' + path)
  })
  const count = key => requests.filter(r => r.key === key).length
  const polls = new Map(), lockPolls = new Map()
  const { setTimeout: schedule, clearTimeout: cancel } = globalThis
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 1500 && ms !== 3000) return schedule(fn, ms, ...args)
    const timers = ms === 1500 ? polls : lockPolls
    const id = Symbol('poll')
    timers.set(id, () => { timers.delete(id); return fn() })
    return id
  })
  t.mock.method(globalThis, 'clearTimeout', id => polls.delete(id) || lockPolls.delete(id) || cancel(id))
  t.after(async () => {
    await act(async () => root.unmount())
    await window.happyDOM.close()
  })

  await render({})
  assert.match(text(), /正在读取核验任务/)
  assert.doesNotMatch(text(), /暂无真机核验记录/)
  await click('环境管理')
  assert.ok(requests.find(r => r.key === 'summary').signal.aborted, 'a slow queue must not block the inventory')
  assert.equal(count('manual-topology'), 1)
  assert.equal(count('environments'), 1, 'opening the inventory does not refetch SSH connections')
  assert.ok(container.querySelector('[data-testid=topology-map]'))
  assert.equal(container.querySelectorAll('.tm-plug').length, 2)
  await click('设备管理')
  assert.deepEqual(library(), ['lab1', 'lab2', 'lab3'])
  const edit = id => container.querySelector('[data-device-id="' + id + '"] [data-testid=mt-device-edit]')
  assert.match(edit('lab1').closest('.md-item').textContent, /SSH MCP · 分析执行器/)
  assert.equal(edit('lab1').disabled, true)
  assert.equal(edit('lab2').disabled, false)
  assert.equal(edit('lab3').disabled, true)
  assert.equal(lockPolls.size, 1)
  delete locks['192.0.2.1']
  await act(async () => { await [...lockPolls.values()][0]() })
  assert.equal(edit('lab1').disabled, false)
  assert.equal(edit('lab3').disabled, true)
  assert.equal(lockPolls.size, 1, 'a remaining lock still needs refreshing')
  readLocks = () => delayedLocks.promise
  await act(async () => { void [...lockPolls.values()][0]() })
  assert.equal(lockPolls.size, 0, 'do not overlap slow lock reads')
  assert.equal(count('locks'), 2)
  assert.equal(count('manual-topology'), 1, 'devices and wiring share one snapshot')
  assert.equal(count('all') + count('run-candidates'), 0)
  summary = () => new Response(JSON.stringify({ error: '摘要不可读' }), { status: 503 })
  await click('核验任务')
  assert.match(text(), /摘要不可读/)
  assert.ok(requests.filter(r => r.key === 'locks').at(-1).signal.aborted)
  await act(async () => delayedLocks.resolve(respond({ locks: {} })))
  assert.equal(lockPolls.size, 0, 'a late lock response must not restart polling on another pane')
  readLocks = () => respond({ locks })
  summary = () => respond({ tasks, locks })
  await click('重试')
  await act(async () => first.resolve(respond({ tasks: [], locks: {} })))
  assert.equal(rows(), 20, 'a superseded summary cannot clear the retried queue')
  assert.match(container.querySelector('[aria-label=刷新任务]').title, /最近同步/)
  assert.match(text(), /正在核对结果/)
  assert.match(text(), /待回填 2 条/)
  const preview = () => container.querySelector('.lv-inspector')
  const queue = () => container.querySelectorAll('tbody [data-preview]')
  const selected = () => container.querySelector('tbody tr[aria-selected=true] [data-preview]')
  const outcome = () => preview().querySelector('.lv-outcome')
  const devices = () => preview().querySelector('.lv-setup .lv-devices')?.closest('details')
  const records = () => [...preview().querySelectorAll('details > summary')]
    .find(el => el.textContent.includes('关联记录'))?.parentElement
  const folds = () => [devices()?.open, records()?.open]
  const toggle = section => act(async () => section.querySelector('summary').click())
  const beforeSelection = requests.length
  assert.ok(outcome().compareDocumentPosition(preview().querySelector('.lv-setup')) & window.Node.DOCUMENT_POSITION_FOLLOWING,
    'show the result before the equipment')
  assert.match(outcome().textContent, /正在核对结果/)
  const track = () => outcome().querySelector('.vd-process')
  assert.equal(outcome().dataset.tone, 'active')
  assert.equal(track().querySelectorAll('li').length, 5)
  assert.equal(track().querySelector('[aria-current=step]').textContent, '执行核验')
  assert.deepEqual(folds(), [false, false], 'equipment and linked records start collapsed')
  assert.equal(preview().querySelector('[data-kind=host] span').textContent, '未记录')
  assert.equal(preview().querySelector('[data-kind=array] span').textContent, '未记录')
  assert.doesNotMatch(devices().textContent, /hostA/, 'old runs never borrow current connection details')
  await act(async () => queue()[2].click())
  assert.match(outcome().textContent, /读取中断/)
  assert.equal(outcome().dataset.tone, 'danger')
  assert.equal(track().querySelector('[aria-current=step]'), null, 'unknown failures must not inherit an active step')
  assert.match(outcome().textContent, /阶段未记录/)
  const previousTrack = track()
  assert.equal(outcome().closest('details'), null, 'failures must not be hidden behind a disclosure')
  await toggle(devices())
  assert.equal(track(), previousTrack, 'disclosures keep the same track mounted')
  await act(async () => queue()[1].click())
  assert.equal(selected(), queue()[1])
  assert.equal(preview().querySelector('h2').textContent, history.name)
  assert.deepEqual(folds(), [true, false], 'keep the equipment open across task changes')
  assert.match(records().textContent, /build/)
  assert.equal(preview().querySelector('.lv-setup button').textContent, history.environment.name, 'display the name recorded at launch')
  await toggle(devices())
  await toggle(records())
  await act(async () => selected().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  assert.equal(selected(), queue()[0])
  assert.equal(preview().querySelector('h2').textContent, live.name)
  assert.deepEqual(folds(), [false, true], 'keyboard navigation keeps independent disclosure choices')
  assert.match(records().textContent, /run-live/)
  assert.doesNotMatch(records().textContent, /build/, 'replace the previous task’s build when switching rows')
  await toggle(records())
  assert.equal(requests.length, beforeSelection, 'previewing rows must not fetch details')
  await act(async () => queue()[1].click())
  assert.deepEqual(folds(), [false, false])
  assert.equal(preview().querySelector('.lv-setup button').closest('details'), null, 'jump to the environment without expanding equipment')
  await act(async () => preview().querySelector('.lv-setup button').click())
  assert.equal(container.querySelector('[aria-label=设备名称]').value, envs[1].name, 'locate the current device by ID even when the recorded name is stale')
  assert.equal(count('manual-topology'), 2)
  await click('取消')
  await click('环境组网')
  await click('核验任务')
  await click('下一页')
  assert.equal(rows(), 3)
  await change('核验任务状态筛选', 'issues')
  assert.equal(rows(), 20)
  assert.match(outcome().textContent, /执行失败.*读取中断/)
  assert.equal(preview().querySelector('.lv-outcome button').textContent, '查看详情')
  await change('核验任务状态筛选', 'pending')
  assert.equal(rows(), 1)
  assert.equal(preview().querySelector('.lv-outcome button').textContent, '查看回填')
  await change('搜索核验任务', '不匹配')
  assert.equal(rows(), 0)
  assert.equal(preview(), null, 'no stale preview for an empty filter')
  await click('清空筛选')
  await click('环境管理')
  assert.equal(count('manual-topology'), 3)
  assert.equal(container.querySelectorAll('.tm-plug').length, 2)
  await click('核验任务')
  await click('核验甲')
  assert.match(text(), /正在读取核验详情/)
  await click('返回列表')
  await click('核验乙')
  assert.ok(requests.find(item => item.key === live.id).signal.aborted)
  await act(async () => delayed.resolve(respond({ task: live })))
  assert.match(text(), /核验乙/)
  assert.doesNotMatch(text(), /正在核对结果/)

  detail = () => respond({ task: live, locks })
  await click('返回列表')
  await click('核验甲')
  assert.equal(polls.size, 1)
  detail = () => terminal.promise
  await act(async () => { void [...polls.values()][0]() })
  assert.equal(polls.size, 0, 'slow requests must not overlap')
  locks = {}
  await act(async () => terminal.resolve(respond({ task: { ...live, status: 'completed', summary: '核对完成' }, locks })))
  assert.equal(polls.size, 0, 'polling ends after completion')
  await click('返回列表')
  assert.match(text(), /核对完成/)
  await click('环境管理')
  await click('设备管理')
  if (container.querySelector('[aria-label=设备名称]')) await click('取消')
  assert.equal(edit('lab1').disabled, false, 'a fresh inventory releases the completed lock')
  assert.equal(edit('lab3').disabled, false)
  assert.equal(lockPolls.size, 0, 'an unlocked inventory does not poll')
  const start = requests.length
  await act(async () => container.querySelector('[data-device-id=lab2] [data-testid=mt-device-delete]').click())
  await click('确认删除')
  assert.deepEqual(library(), ['lab1', 'lab3'])
  assert.deepEqual(topology.networks, [network])
  assert.deepEqual(requests.slice(start).map(r => r.key), ['manual-topology'])

  const link = { mode: 'view_verification', requestId: 8, verifyId: history.id, runId: 'run-B',
    faultInjectionTaskId: 'task-B', faultInjectionBuildId: 'build', caseKeys: ['same'] }
  const consumed = [], back = []
  await render({ draft: link, onConsumeDraft: id => consumed.push(id), onOpenInjection: value => back.push(value) })
  await click('返回打桩')
  assert.deepEqual(consumed, [8])
  assert.deepEqual(back, [{ runId: 'run-B', openTaskId: 'task-B', buildId: 'build', caseKeys: ['same'] }])
  await render({ draft: { ...link, requestId: 9, runId: 'wrong-run' } })
  assert.match(text(), /来源打桩任务、构建或用例不匹配/)
  assert.doesNotMatch(text(), /核验乙/)
  history.confirmed_verdicts = []
  history.run_id = 'run-A'
  history.status = 'failed'
  await render({ draft: { mode: 'view_verification', requestId: 10, verifyId: history.id }, onOpenInjection: value => back.push(value) })
  assert.equal(button('返回打桩'), undefined)
  await change('返回来源打桩任务', '1')
  assert.deepEqual(back[1], { runId: 'run-B', openTaskId: 'task-B', buildId: 'build', caseKeys: ['same'] })
  await click('返回列表')
  await click('新建真机核验')
  assert.equal(count('all'), 1)
  assert.equal(count('run-candidates'), 0)
  const builds = container.querySelectorAll('[aria-label="选择已打桩任务"] optgroup option')
  assert.equal(builds.length, 1)
  assert.match(builds[0].textContent, /current（1 任务/)
  assert.match(builds[0].textContent, /已推送/)
  const form = container.querySelector('[data-testid=lv-create-form]')
  const optional = form.querySelector('textarea').closest('details')
  assert.equal(optional.open, false)
  assert.match(optional.querySelector('summary').textContent, /任务名称与说明/)
  assert.equal(form.querySelector('[aria-label="执行模型"]').closest('details'), null)
  await render({ visible: false })
  assert.equal(polls.size, 0)
  assert.ok(requests.find(r => r.key === 'expert').signal.aborted)
})
