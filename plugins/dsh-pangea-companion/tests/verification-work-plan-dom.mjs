import assert from 'node:assert/strict'
import { VerificationWorkPlan } from '../src/verification-work-plan.js'

const { Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const window = new Window({ url: 'http://localhost/' })
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Event']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const container = document.body.appendChild(document.createElement('div'))
const root = createRoot(container)
const get = query => container.querySelector(query)
const click = query => act(async () => get(query).click())
const queries = []
globalThis.fetch = async url => {
  const query = new URL(url, window.location.href).searchParams
  queries.push(Object.fromEntries(query))
  return { ok: true, json: async () => ({ status: 'ok', id: 'try-1', run_id: 'run-1',
    command_id: query.get('command_id'), command: 'read-check diskA', stdout: 'completion 18', stderr: '', body: '' }) }
}

const target = { target_key: 'foo', title: '核验业务', steps: [{ action: '检查连接' }, { action: '读盘' }],
  domain: '块存储', verification_goal: '确认读业务持续完成' }
const work_targets = [0, 1].map(i => ({ ...target, variant_index: i, target_key: 'foo#' + (i + 1), original_key: 'foo' }))
const case_key = work_targets[0].target_key
const task = { id: 'try-1', run_id: 'run-1', mode: 'case', status: 'running', targets: [target], work_targets,
  progress: { execution_target_key: case_key, step_index: 2, stage: 'running', message: '执行器响应' },
  study_summary: { summary: '已匹配两条资料', sources: [
    { case_key, name: '操作手册', location: 'manual.txt', line: 6, excerpt: '<img src=a>从连接表核对卷号' },
    { case_key: 'foo#2', name: '脚本', excerpt: '另一条专属资料' },
  ] } }
const rows = [{ case_key, step: 2, phase: 'worker', command_id: 'A1', state: 'failed', note: 'exit 2' },
  { case_key, step: 2, phase: 'worker', command_id: 'A2', state: 'done', note: 'exit 0' },
  { case_key: 'foo#2', step: 2, phase: 'worker', command_id: 'B1', state: 'done' }]
let focus
const draw = async () => act(async () => root.render(h(VerificationWorkPlan, {
  React, task, rows, scope: 'project=sample&', onReceipt: id => { focus = id },
})))

await draw()
assert.match(get('.vwp-root').textContent, /用例领域 · 块存储/)
assert.equal(get('.vwp-summary').textContent, '已匹配两条资料')
assert.equal(get('.vwp-open'), null)
await click('.vwp-controls button')
assert.match(get('.vwp-study').textContent, /确认读业务持续完成/)
assert.match(get('.vwp-todos').textContent, /原用例步骤/)
assert.match(get('.vwp-sources').textContent, /manual.txt.*第 6 行.*核对卷号/)
assert.doesNotMatch(get('.vwp-sources').textContent, /另一条专属资料/)
assert.equal(get('img'), null)

task.work_plan = [
  { kind: 'plan', case_key, summary: '核对业务盘并检查完成量',
    business: [{ name: 'NOF', mode: 'NVMe/TCP', objects: ['客户端', '目标端口', '卷 1'] }],
    steps: [{ step: 2, title: '读取业务盘', commands: ['first-tool diskA'] }] },
  { kind: 'retry', case_key, step: 2, reason: '原工具不可用，复查确认未启动', command_ids: ['A1', 'A2'],
    steps: [{ step: 2, title: '改用备用工具', commands: ['read-check diskA'], parameters: ['diskA 来自连接表'],
      sources: ['manual.txt#6'], criteria: '完成量持续增加' }] },
]
await draw()
assert.equal(get('.vwp-summary').textContent, task.work_plan[0].summary)
await click('.vwp-controls button')
assert.equal(get('.vwp-preview code').textContent, 'read-check diskA')
await click('.vwp-controls button')
assert.match(get('.vwp-business').textContent, /NOF.*NVMe\/TCP/)
assert.deepEqual([...container.querySelectorAll('.vwp-node')].map(n => n.textContent), ['客户端', '目标端口', '卷 1'])
assert.match(get('.vwp-prior').textContent, /first-tool diskA/)
assert.match(get('.vwp-signal').textContent, /复查确认未启动.*A1、A2/)
assert.match(get('.vwp-detail').textContent, /read-check diskA.*diskA 来自连接表.*完成量持续增加.*manual.txt#6/)
assert.doesNotMatch(get('.vwp-detail').textContent, /B1/)
assert.equal(queries.length, 0)
await click('.vwp-receipt button:last-child')
assert.equal(focus, 'A2')
await click('.vwp-read')
assert.deepEqual(queries, [{ project: 'sample', view: 'output', verify_id: 'try-1', command_id: 'A2', run_id: 'run-1' }])
assert.match(get('.vwp-terminal').textContent, /completion 18/)

await act(async () => {
  const picker = get('.vwp-picker select')
  picker.value = 'foo#2'
  picker.dispatchEvent(new Event('change', { bubbles: true }))
})
assert.doesNotMatch(get('.vwp-open').textContent, /diskA|completion 18|连接表/)
assert.match(get('.vwp-sources').textContent, /另一条专属资料/)
assert.match(get('.vwp-detail').textContent, /B1/)
assert.equal(queries.length, 1)
await act(async () => root.unmount())
await window.happyDOM.close()
