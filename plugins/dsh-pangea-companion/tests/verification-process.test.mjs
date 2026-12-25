import assert from 'node:assert/strict'
import test from 'node:test'
import { buildProcess, injectionProcess, liveIssue, liveProcess, unmetCases } from '../src/verification-process.js'

test('核验按上报阶段推进，只有当前用例的有效步数可以展示', () => {
  const task = { mode: 'case', status: 'running', progress: { stage: 'running', step_index: 2, step_count: 5 } }
  const running = liveProcess(task)
  assert.deepEqual(running.states, ['done', 'done', 'running', 'idle', 'idle'])
  assert.deepEqual(running.step, [2, 5])
  assert.equal(liveIssue(task), false)
  for (const [step_index, step_count] of [[0, 5], [6, 5], [1.5, 5], [1, undefined]]) {
    assert.equal(liveProcess({ ...task, progress: { stage: 'running', step_index, step_count } }).step, null)
  }
  assert.equal(liveProcess({ ...task, mode: 'direct_risk' }).step, null)
  assert.equal(liveProcess({ ...task, status: 'preflight' }).cursor, 0)
  assert.equal(liveProcess({ ...task, progress: { stage: 'learning' } }).cursor, 1)
  assert.equal(liveProcess({ ...task, execution_stage: 'cleanup' }).step, null)
})

test('清理进行中、成功和再次失败都保留最早的执行失败', () => {
  const task = {
    mode: 'case', execution_stage: 'cleanup', failure_stage: 'running', error: '业务请求失败',
    progress: { step_index: 2, step_count: 5 },
  }
  const cleaning = liveProcess({ ...task, status: 'running' })
  assert.deepEqual(cleaning.states, ['done', 'done', 'failed', 'running', 'idle'])
  assert.equal(cleaning.cursor, 3)
  assert.match(cleaning.message, /业务请求失败/)
  assert.match(cleaning.message, /最后上报.*2.*5/)
  for (const status of ['ok', 'failed']) {
    const result = liveProcess({ ...task, status: 'failed', cleanup: { status } })
    assert.equal(result.cursor, 2)
    assert.equal(result.states[2], 'failed')
    assert.equal(result.states[3], status === 'ok' ? 'done' : 'failed')
    assert.match(result.message, /业务请求失败/)
  }
})

test('已保存的业务异常和恢复异常仍需处理，摘要与详情判断一致', () => {
  const saved = { status: 'completed', mode: 'case', cleanup: { status: 'ok' } }
  const summary = { ...saved, not_met_count: 1 }
  const detail = { ...saved, case_results: [{ business_outcome: 'met' }, { business_outcome: 'not_met' }] }
  assert.equal(unmetCases(detail), 1)
  assert.equal(liveIssue(summary), true)
  assert.deepEqual(liveProcess(summary), liveProcess(detail))
  assert.deepEqual(liveProcess(summary).states, ['done', 'done', 'issue', 'done', 'done'])
  for (const post_check of [{ process_alive: false }, { pid_changed: true }]) {
    const task = { ...saved, cleanup: { status: 'ok', post_check } }
    assert.equal(liveIssue(task), true)
    assert.equal(liveProcess(task).states[3], 'failed')
  }
  assert.deepEqual(liveProcess(saved).states, Array(5).fill('done'))
  assert.equal(liveProcess({ ...saved, mode: 'direct_risk' }).states[4], 'next')
  assert.equal(liveProcess({ ...saved, mode: 'direct_risk', status: 'confirmed' }).states[4], 'done')
})

test('历史记录缺少阶段时不猜失败位置，也不将缺失的清理记录标为成功', () => {
  const old = { status: 'failed', error: '历史错误' }
  for (const result of [liveProcess(old), injectionProcess(old), buildProcess(old), injectionProcess({ status: 'ready' }, old)]) {
    assert.equal(result.cursor, -1)
    assert.ok(!result.states.includes('failed'))
    assert.match(result.message, /阶段未记录/)
  }
  const legacy = liveProcess({ status: 'failed', outcome_summary: '连接异常' })
  assert.match(legacy.message, /阶段未记录.*连接异常/)
  assert.equal(liveProcess({ status: 'confirmed' }).states[3], 'unknown')
  assert.equal(liveProcess({ status: 'blocked', preflight: { ok: false } }).states[0], 'failed')
  assert.equal(liveProcess({ status: 'interrupted', failure_stage: 'preparing' }).states[1], 'stopped')
})

test('打桩区分源码准备、生成、结果验收和待出包', () => {
  assert.deepEqual(injectionProcess({ status: 'preparing' }).states, ['running', 'idle', 'idle', 'idle', 'idle'])
  const generating = injectionProcess({ status: 'generating' })
  assert.equal(generating.states[1], 'running')
  const validating = injectionProcess({ status: 'generating', result_saved: true })
  assert.notEqual(validating.labels[1], generating.labels[1])
  assert.equal(validating.states[1], 'running')
  const failed = injectionProcess({ status: 'failed', failure_phase: 'validating', failure_reason: '补丁不匹配' })
  assert.equal(failed.labels[1], validating.labels[1])
  assert.deepEqual(failed.states, ['done', 'failed', 'idle', 'idle', 'idle'])
  assert.match(failed.message, /补丁不匹配/)
  const ready = { status: 'ready', result_saved: true }
  assert.deepEqual(injectionProcess(ready).states, ['done', 'done', 'next', 'idle', 'idle'])
  assert.equal(injectionProcess({ ...ready, generation_complete: false }).cursor, -1)
})

test('部分推送保留实际仓库数，停止、拒绝和推送结果待确认都不标为成功', () => {
  const counts = { repository_count: 3, pushed_count: 1 }
  const pushing = buildProcess({ status: 'pushing', ...counts })
  assert.deepEqual(pushing.states, ['done', 'running'])
  assert.match(pushing.message, /1\/3/)
  assert.deepEqual(buildProcess({ status: 'pushing', repositories: [{ pushed: true }, {}, {}] }), pushing)
  assert.doesNotMatch(buildProcess({ status: 'pushing', ...counts, pushed_count: 4 }).message, /4\/3/)
  for (const [status, failure_reason] of [['cancelled', '推送结果待确认'], ['failed', '远端拒绝了本次推送']]) {
    const result = buildProcess({ status, failure_phase: 'pushing', failure_reason, ...counts })
    assert.deepEqual(result.states, ['done', status === 'failed' ? 'failed' : 'stopped'])
    assert.ok(result.message.includes(failure_reason))
    assert.match(result.message, /1\/3/)
  }
  assert.deepEqual(buildProcess({ status: 'pushed' }).states, ['done', 'done'])
})

const pushed = { status: 'pushed', build_id: 'delivered' }
const passed = { status: 'ready', latest_pushed_build: pushed, case_count: 2, verified_count: 2, passed_count: 2 }

test('再次合成、推送和失败时不借用旧构建的核验结果，即使重试沿用构建编号', () => {
  for (const build_id of ['retry', pushed.build_id]) {
    const process = (status, failure_phase) => injectionProcess(passed, { build_id, status, failure_phase })
    assert.deepEqual(process('composing').states, ['done', 'done', 'running', 'idle', 'idle'])
    assert.deepEqual(process('pushing').states, ['done', 'done', 'done', 'running', 'idle'])
    assert.deepEqual(process('failed', 'composing').states, ['done', 'done', 'failed', 'idle', 'idle'])
    assert.deepEqual(process('interrupted', 'pushing').states, ['done', 'done', 'done', 'stopped', 'idle'])
  }
  assert.notEqual(injectionProcess(passed, { status: 'pushed', build_id: 'different' }).states[4], 'done')
})

test('推送后待核验，只有当前构建全部用例实测通过才完成', () => {
  const verification = overrides => injectionProcess({ ...passed, ...overrides }, pushed).states[4]
  assert.equal(verification({ verified_count: 0, passed_count: 0 }), 'next')
  assert.equal(verification({ verified_count: 1, passed_count: 1 }), 'next')
  assert.equal(verification({ case_count: 0, verified_count: 0, passed_count: 0 }), 'next')
  assert.equal(verification({ passed_count: 1 }), 'issue')
  assert.equal(verification({ infra_error_count: 1 }), 'issue')
  assert.deepEqual(injectionProcess(passed, pushed).states, Array(5).fill('done'))
})
