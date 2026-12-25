import assert from 'node:assert/strict'
import test from 'node:test'
import { activitySnapshot } from '../src/verification-activity.js'
import { buildProcess, injectionProcess, liveIssue, liveProcess, processTrack } from '../src/verification-process.js'

test('退出码为 0 时仍显示环境阻断和恢复异常，用户停止与命令失败分开', () => {
  const task = { id: 'live', status: 'blocked', failure_stage: 'running', error: '环境阻断',
    environment_block: { command_id: '2', reason: '目标进程已离线' },
    cleanup: { status: 'failed', steps: [{ command_id: '3', ok: false, error: '恢复检查未通过' }] } }
  const { groups } = activitySnapshot('live', task, ['1', '2', '3'].map(command_id => ({
    command_id, target: 'array', phase: command_id === '3' ? 'cleanup' : 'worker',
    exit_code: 0, success: true, stdout: 'not-for-display',
  })))
  assert.deepEqual(groups[2].map(r => r.state), ['failed', 'done'])
  assert.equal(groups[2][0].error, '目标进程已离线')
  assert.equal(groups[3][0].state, 'failed')
  assert.equal(groups[3][0].error, '恢复检查未通过')
  assert.doesNotMatch(JSON.stringify(groups), /not-for-display/)
  const stopping = { id: 't', status: 'running', cancelling: true, execution_stage: 'cleanup', failure_stage: 'running' }
  assert.deepEqual(liveProcess(stopping).states.slice(2, 4), ['stopped', 'running'])
  assert.match(liveProcess(stopping).message, /已停止/)
  assert.equal(liveIssue(stopping), false)
  assert.equal(liveIssue({ status: 'cancelled', failure_stage: 'running' }), false)
  assert.equal(liveIssue({ status: 'cancelled', failure_stage: 'running', cleanup: { status: 'failed' } }), true)
  assert.equal(activitySnapshot('live', stopping).groups[2][0].state, 'stopped')
  assert.equal(liveProcess({ ...stopping, status: 'cancelled', cancelling: false }).states[2], 'stopped')
})

test('预览必须有合法文件和有界的差异，行号只与对应文件关联', () => {
  const project = (preview, path = 'src/m.c') => activitySnapshot('injection', {
    activity: [{ phase: 'validating', message: '写入补丁', path, preview, state: 'done' }],
  }).groups[1][0].preview
  const valid = { line: 7, mode: 'write', before: [], after: ['return 1;'], extra: 'not-for-display' }
  assert.equal(project(valid).line, 7)
  assert.equal(project(valid).extra, undefined)
  assert.equal(project(valid, '../m.c'), undefined)
  for (const patch of [{ line: 0 }, { mode: 'future' }, { after: ['token = 1;'] }, { before: Array(4).fill('x') }]) {
    assert.equal(project({ ...valid, ...patch }), undefined)
  }
  const failed = { state: 'failed', phase: 'composing', message: '合并文件修改', conflict_line: 46 }
  const build = activitySnapshot('build', { activity: [failed, { ...failed, path: 'src/entry.c' }] })
  assert.deepEqual(build.groups[0].map(r => r.conflict_line), [46, undefined])
})

test('跟随执行事件更新路径、文件和代码，重复快照不重播，恢复时保留失败现场', async t => {
  let Window
  try {
    ;({ Window } = await import('happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    return t.skip('React DOM dependencies unavailable')
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.abort() })
  const render = (kind, task, options = {}) => React.act(async () => {
    const model = { live: liveProcess, injection: injectionProcess, build: buildProcess }[kind](task)
    root.render(processTrack(React, model, { monitor: true, kind, task, ...options }))
  })
  const find = selector => document.querySelector(selector)
  const click = selector => React.act(async () => find(selector).click())
  const time = new Date().toISOString()
  const live = { id: 'live', status: 'running', execution_stage: 'running' }
  const host = { target: 'host', command: 'df', state: 'running', at: time, phase: 'running', message: '检查磁盘空间' }
  await render('live', { ...live, activity: [host] })
  assert.ok(find('.vm-end[data-device=host][data-state=running]'))
  assert.ok(find('.vm-elapsed'))
  await click('[aria-current=step] button')
  assert.ok(find('[aria-current=step] [aria-expanded=true]'))
  const array = { ...host, command: 'stat', target: 'array', message: '查看文件状态' }
  const first = { ...host, phase: 'worker', kind: 'exec', command_id: '1', exit_code: 0 }
  const second = { ...live, activity: [array] }
  await render('live', second, { transcript: [first] })
  assert.ok(find('[data-path=host] [data-way=in]'))
  assert.ok(find('[data-path=array] [data-way=out]'))
  const previous = find('.vp-events [data-state=done]')
  await render('live', structuredClone(second), { transcript: [first] })
  assert.equal(find('.vm-wire i'), null)
  assert.equal(find('.vp-events [data-state=done]'), previous)
  await render('live', second, { stale: true, transcript: [first] })
  assert.equal(find('.vm-elapsed'), null)
  assert.match(find('.vp-inspect').textContent, /同步中断/)
  const failure = { ...first, command_id: '2', target: 'array', command: 'stat', exit_code: 1, stderr: 'replica missing' }
  await render('live', { ...live, execution_stage: 'cleanup', failure_stage: 'running' }, { transcript: [first, failure] })
  assert.equal(find('[aria-current=step]').textContent, '清理环境')
  assert.ok(find('.vm-end[data-device=array][data-state=failed]'))
  assert.match(find('.vp-events li').textContent, /replica missing/)
  assert.equal(find('.vp-events [data-state=done]'), previous)

  await render('live', { ...live, status: 'failed', failure_stage: 'running', error: '未报告目标设备' }, { transcript: [first] })
  assert.equal(find('.vm-map'), null)
  assert.match(find('.vp-events li').textContent, /未报告目标设备/)

  const task = { id: 'fi', run_id: 'r', status: 'generating' }
  const read = { at: time, phase: 'generating', path: 'a/index.c', repo_id: 'one', state: 'done', message: '读取源码' }
  const check = { ...read, path: 'b/index.c', repo_id: 'two', message: '核对补丁原文', state: 'running',
    preview: { line: 6, mode: 'preflight', before: ['return 0;'], after: ['return -1;'] } }
  await render('injection', { ...task, activity: [read, check] })
  assert.equal(find('.vm-map'), null)
  assert.match(find('.vm-diff').textContent, /试应用.*第 6 行/)
  const marker = find('.vm-marker')
  const line = find('[data-sign="+"]')
  await render('injection', { ...task, activity: [read, { ...check, state: 'done', message: '写入补丁',
    preview: { ...check.preview, mode: 'write' } }] })
  assert.equal(find('[data-sign="+"]'), line)
  assert.match(find('.vm-diff').textContent, /已写入隔离副本/)
  await click('.vm-files button')
  assert.match(find('.vm-source').textContent, /a\/index.c/)
  assert.equal(find('.vm-diff'), null)
  assert.equal(find('.vm-marker'), marker)
  await render('injection', { ...task, activity: [check] }, { stale: true })
  assert.equal(find('.vm-elapsed'), null)
  assert.doesNotMatch(find('.vm-source').textContent, /正在写入|执行中/)

  const merge = { id: 'merge', status: 'composing', activity: [] }
  await render('build', merge)
  await render('build', { ...merge, status: 'failed', failure_phase: 'composing', activity: [
    { phase: 'composing', state: 'failed', repo_id: 'two', path: 'b/file.c', message: '合并文件修改', conflict_line: 32 },
  ] })
  assert.match(find('.vm-source').textContent, /b\/file.c.*第 32 行发生冲突/)

  const push = { id: 'build', status: 'pushing', activity: [{ phase: 'pushing', repo_id: 'one', message: '推送个人分支', state: 'running' }] }
  await render('build', push)
  assert.match(find('.vm-repos').textContent, /推送个人分支.*进行中/)
  await render('build', { ...push, status: 'pushed', activity: [{ ...push.activity[0], state: 'done' }] })
  assert.ok(find('.vm-repos [data-state=done]'))
})
