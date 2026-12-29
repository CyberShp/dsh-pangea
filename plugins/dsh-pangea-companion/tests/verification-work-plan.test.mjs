import test from 'node:test'
import assert from 'node:assert/strict'
import { workPlanView } from '../src/verification-work-plan.js'

const target = { target_key: 'cases/a', title: '校验原对象', steps: ['确认路径', { action: '读任务', expected: '观察到新完成量' }] }
const makeTask = overrides => ({ id: 'v1', status: 'running', mode: 'case', targets: [target], ...overrides })
const plan = { kind: 'plan', case_key: target.target_key, summary: '先核实对象', business: [{name:'读业务', objects:['主机','磁盘']}],
  steps: [{ step: 2, title: '读取业务盘', commands: ['read-tool'], criteria: '同一任务有新完成量' }] }
const row = (id, step, state = 'done') => ({ command_id: id, case_key: target.target_key, step, state, stage: 2 })

test('learning summary and original steps remain visible before a plan or the first business receipt', () => {
  const task = makeTask({ progress: { stage: 'running', message: '已收到执行器响应，等待首条业务请求' },
    study_summary: { status: 'reviewed', summary: '已复核材料', sources: [{ name: '资料', excerpt: '操作原文', case_key: target.target_key }] } })
  const view = workPlanView(task, [{ ...row('pre', 1), stage: 0 }])
  assert.equal(view.summary.summary, '已复核材料')
  assert.equal(view.sources[0].excerpt, '操作原文')
  assert.equal(view.plan, undefined)
  assert.deepEqual(view.steps.map(r => [r.title, r.status]), [['确认路径','待执行'],['读任务','待执行']])
})

test('preserves failed attempts and readbacks with the revised plan, never credits shell success alone', () => {
  const retry = { case_key: target.target_key, kind: 'retry', step: 2, reason: '目标未变化，允许替代一次', command_ids: ['fail','read'],
    steps: [{ step: 2, title: '换用备用入口', commands: ['another-tool'] }] }
  const rows = [row('fail', 2, 'failed'), row('read', 2), row('attempt', 2)]
  const task = makeTask({ work_plan: [plan, retry] })
  const view = workPlanView(task, rows)
  assert.equal(view.plan.summary, plan.summary)
  assert.equal(view.changes, 1)
  assert.equal(view.focus.index, 2)
  assert.deepEqual(view.focus.revisions.map(rev => rev.spec.commands), [['read-tool'], ['another-tool']])
  assert.equal(view.focus.spec.commands[0], 'another-tool')
  assert.equal(view.focus.status, '调整方案')
  assert.deepEqual(view.focus.receipts.map(r => r.command_id), ['fail','read','attempt'])
  task.work_plan.push({ case_key: target.target_key, kind: 'blocked', reason: '状态不明', step: 2 })
  assert.equal(workPlanView(task, rows).focus.status, '受阻')
})

test('batch variants retain separate plans, source excerpts and receipt identities through completion', () => {
  const split = [0,1].map(i => ({ ...target, target_key: 'expanded-' + i, original_key: target.target_key, variant_index: i }))
  const other = { ...target, target_key: 'cases/b' }
  const task = makeTask({
    targets: [target, other], work_targets: [...split,other],
    work_plan: split.map(t => ({ ...plan, case_key: t.target_key, summary: t.target_key })),
    study_summary: { sources: split.map(t => ({ case_key: t.target_key, excerpt: t.target_key })) },
    progress: { target_key: target.target_key, execution_target_key: 'expanded-1', step_index: 2, variant_index: 1 },
    case_results: [{ target_key: target.target_key, execution_target_key: 'expanded-0', variant_index: 0, business_outcome: 'met',
      steps: [{ step_index: 2, observation: '同一任务增加', evidence_command_ids: ['real','legacy'] }] }],
  })
  const rows = [
    { ...row('real', 2), case_key: 'expanded-0' },
    { ...row('legacy', 2), case_key: undefined },
    { ...row('hidden', 2), case_key: 'expanded-1', session_id: 'other-session' },
    { ...row('never', 2), case_key: 'expanded-1', stage: 0 },
    { case_key: 'expanded-1', step: 2, state: 'running', stream_id: 'pending' },
  ]
  const current = workPlanView(task, rows)
  assert.equal(current.key, 'expanded-1')
  assert.equal(current.focus.status, '待回执')
  assert.deepEqual(current.focus.receipts.map(r => r.stream_id), ['pending'])
  assert.deepEqual(current.sources.map(s => s.excerpt), ['expanded-1'])
  const previous = workPlanView(task, rows, 'expanded-0', [target.target_key])
  assert.equal(previous.targets.length, 2)
  assert.equal(previous.focus.status, '已完成')
  assert.deepEqual(previous.focus.receipts.map(r => r.command_id), ['real','legacy'])
  assert.equal(previous.plan.summary, 'expanded-0')
  assert.equal(workPlanView(task, rows, 'expanded-1', ['cases/b']).key, 'cases/b')
  assert.equal(workPlanView(task, rows, '', ['unknown']), null)
})

test('no receipt does not imply no command if the executor disconnected after dispatch', () => {
  const task = makeTask({status:'failed', diagnostic:{worker_count:0, position:'已收到业务请求，未取得回执'}})
  assert.equal(workPlanView(task, []).steps[0].status, '未确认')
  task.diagnostic.position = '首条业务请求前'
  assert.equal(workPlanView(task, []).steps[0].status, '未执行')
})

test('cross-step evidence may cite an earlier verified receipt but never one from another case', () => {
  const task = makeTask({ status: 'completed', case_results: [{ target_key: target.target_key,
    business_outcome: 'not_met', steps: [{ step_index: 2, observation: '未新增完成量',
      evidence_command_ids: ['baseline', 'baseline', 'foreign', 'check'] }] }] })
  const rows = [row('baseline', 1), { ...row('foreign', 2), case_key: 'cases/b' }, row('check', 2)]
  const { steps } = workPlanView(task, rows)
  assert.deepEqual(steps[0].receipts.map(r => r.command_id), ['baseline'])
  assert.deepEqual(steps[1].receipts.map(r => r.command_id), ['baseline', 'check'])
  assert.equal(steps[1].result.observation, '未新增完成量')
  assert.equal(steps[1].status, '已记录')
})
