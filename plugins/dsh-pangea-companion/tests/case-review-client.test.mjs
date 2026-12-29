import { panelSlot } from './panel-slots.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { filterTestCases } from '../src/case-review-projection.js'
import { sourceFirstProjection } from '../src/source-first-projection.js'

const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree && typeof tree === 'object' ? [tree, ...(tree.children || []).flatMap(nodes)] : []
async function fixture(items, { reviews, filters, exportScope, fetch, onEffect, requestLiveVerification, requestFaultInjection } = {}) {
  const current = { run_id: 'run-a', data_root: '/data', workflow_version: 'source-first-v1', terminal: true, lifecycle_status: 'complete', details: { test_cases: items } }
  const task = { task_id: 'task-a', run_id: 'run-a', title: 'TLS', data_root: '/data', status: 'completed' }
  const states = { 0: { current, data_root: '/data' }, 1: { tasks: { items: [task] } }, 4: 'run-a', 5: 'task-a', 16: { type: 'cases' }, ...(filters ? { [panelSlot.caseFilters]: filters } : {}), ...(reviews ? { [panelSlot.caseReview]: { ...reviews, scope: '/workspace\u0000/data\u0000run-a' } } : {}), ...(exportScope ? { [panelSlot.caseExportScope]: exportScope } : {}) }
  const refs = []
  let cursor = 0, refIndex = 0, client, copied = ''
  const react = { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: props || {}, children }), useEffect(fn, deps) { onEffect?.(fn, deps) }, useMemo: fn => fn(), useCallback: fn => fn, useRef: value => refs[refIndex++] ??= { current: value }, useState(initial) { const key = cursor++; if (!(key in states)) states[key] = initial; return [states[key], value => { states[key] = typeof value === 'function' ? value(states[key]) : value }] } }
  vm.runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), { URLSearchParams, AbortController, console, fetch, navigator: { clipboard: { async writeText(value) { copied = value } } }, window: { __ModuleLoader__: { load: spec => { client = spec.factory(name => name === 'react' ? react : {}) } } } })
  const ctx = { pangea: { registerPage() {}, requestLiveVerification, requestFaultInjection }, effect: fn => fn() }
  const render = (visible = true, cwd = '/workspace') => { cursor = 0; refIndex = 0; return nodes(client.PangeaPanel({ ctx, scope: { cwd }, visible })) }
  return { states, render, copied: () => copied }
}

test('duplicate stable IDs remain separately readable without selection or verification', async () => {
  const items = [{ test_case_id: 'duplicate', display_id: 'TC-01', title: 'First source case' }, { test_case_id: 'duplicate', display_id: 'TC-01', title: 'Second source case' }]
  const app = await fixture(items, { reviews: { cases: [], counts: {} } })
  const rows = app.render(), links = rows.filter(node => node.type === 'button' && node.children[0] === '查看 ›')
  assert.equal(links.length, 2)
  assert.ok(rows.filter(node => node.type === 'input' && node.props.type === 'checkbox').every(node => node.props.disabled))
  links[0].props.onClick(); assert.ok(app.render().some(node => node.type === 'h2' && node.children.includes('First source case')))
  app.states[16] = { type: 'cases' }; app.render().filter(node => node.type === 'button' && node.children[0] === '查看 ›')[1].props.onClick()
  const detail = app.render(); assert.ok(detail.some(node => node.type === 'h2' && node.children.includes('Second source case')))
  assert.equal(detail.some(node => node.type === 'button' && node.children.includes('采纳此用例')), false)
  assert.equal(detail.some(node => node.type?.name === 'CaseVerificationPanel'), false)
})

test('original cases carry only selected stable keys and revisions into the inline verification panel', async () => {
  const items = [
    { projection_id: 'unit/a', test_case_id: 'short-a', title: 'A', display_id: 'TC-A', steps: ['view A'] },
    { projection_id: 'unit/b', title: 'B', display_id: 'TC-B', execution_readiness: 'needs_instrumentation', steps: ['view B'] },
    { projection_id: 'unit/c', title: 'C', display_id: 'TC-C', steps: ['view C'] },
    { projection_id: 'unit/d', title: 'D', display_id: 'TC-D' },
  ]
  const reviews = { cases: items.map(item => ({ case_key: item.projection_id, content_hash: 'hash-' + item.title })), counts: {} }
  const app = await fixture(items, { reviews })
  const panel = nodes => nodes.find(node => node.type?.name === 'CaseVerificationPanel')?.props
  assert.equal(panel(app.render()), undefined)
  for (const id of ['A', 'B', 'D']) app.render().find(node => node.props['aria-label'] === '选择 TC-' + id).props.onChange()
  const selected = app.render()
  const options = panel(selected)
  assert.equal(options.selectionCount, 3)
  const jump = selected.find(node => node.type === 'button' && node.children.includes('查看核验面板'))
  const calls = []
  const anchor = { focus: () => calls.push('focus'), scrollIntoView: () => calls.push('scroll') }
  jump.props.onClick({ currentTarget: { closest: selector => selector === '.pangea-case-workspace' && {
    querySelector: key => key === '.pangea-selected-verification' && anchor,
  } } })
  assert.deepEqual(calls, ['focus', 'scroll'])
  assert.deepEqual([options.cwd, options.dataRoot, options.runId], ['/workspace', '/data', 'run-a'])
  assert.deepEqual(Array.from(options.cases, row => [row.target_key, row.hash]), [['unit/a', 'hash-A']])
  assert.ok(selected.some(node => String(node.children[0]).includes('需使用对应打桩构建复测')))
  assert.ok(selected.some(node => String(node.children[0]).includes('缺少原始步骤')))
  app.states[16] = { type: 'case', id: 'unit/b' }
  assert.equal(panel(app.render()), undefined)
  app.states[16] = { type: 'case', id: 'unit/c' }
  assert.equal(panel(app.render()).cases[0].target_key, 'unit/c')
  assert.equal(panel(app.render(false)), undefined)
  app.states[16].verification = { task_id: 'task-a', run_id: 'run-a', case_key: 'unit/c', build_id: 'build' }
  assert.equal(panel(app.render()), undefined)
})
test('returning to a variant remembers only the same workspace, Run, key and content', async () => {
  const items = ['A', 'B'].map(title => ({ title, test_case_id: title, steps: ['view'], variants: [{ variant_id: 'v1' }] }))
  const reviews = { cases: items.map(item => ({ case_key: item.title, content_hash: 'revision' })), counts: {} }
  const app = await fixture(items, { reviews })
  const show = (id, cwd = '/workspace', run = 'run-a') => {
    app.states[0].current.run_id = app.states[4] = app.states[1].tasks.items[0].run_id = run
    app.states[panelSlot.caseReview].scope = [cwd, '/data', run].join('\0')
    app.states[16] = { type: 'case', id }
    return app.render(true, cwd).find(node => node.type?.name === 'CaseVerificationPanel').props
  }
  show('A').onVariant(0)
  assert.equal(show('B').initialVariant, null)
  assert.equal(show('A').initialVariant, 0)
  assert.equal(show('A', '/project2').initialVariant, null)
  assert.equal(show('A', '/workspace', 'run-b').initialVariant, null)
  assert.equal(show('A').initialVariant, 0)
  reviews.cases[0].content_hash = 'changed'
  assert.equal(show('A').initialVariant, null)
})

test('unknown execution conditions belong to the unclassified filter and retired review filters cannot hide cases', () => {
  const items = [{ projection_id: 'unit/a', display_id: 'TC-01', readiness: 'unknown' }, { projection_id: 'unit/b', display_id: 'TC-01', readiness: 'ready' }]
  assert.deepEqual(filterTestCases(items, { readiness: 'unclassified' }), [items[0]])
  assert.deepEqual(filterTestCases(items, { review: 'adopted' }), items)
})

test('legacy case decisions cannot restrict exports or reintroduce review controls on incremental runs', async () => {
  const items = ['A', 'B'].map(id => ({ projection_id: 'unit/' + id, title: 'Case ' + id, display_id: 'TC-' + id, unit_id: id, steps: ['read'] }))
  const reviews = { revision: 3, case_set_revision: 'set-3', counts: { adopted: 1, excluded: 1 },
    cases: items.map((item, i) => ({ case_key: item.projection_id, content_hash: 'hash-' + i,
      review_status: i ? 'excluded' : 'adopted', decision: i ? 'excluded' : 'adopted' })),
    injection_by_case: { 'unit/A': { result: 'passed', build_id: 'build-1' } } }
  const requests = []
  const app = await fixture(items, { reviews, async fetch(url, init) {
    requests.push({ url, body: JSON.parse(init.body) })
    return { ok: false, status: 503, json: async () => ({ error: 'export unavailable' }) }
  } })
  app.states[0].current.incremental_summary = { parent_run_id: 'parent' }
  const button = name => app.render().find(n => n.type === 'button' && n.children.includes(name))
  const noReview = rows => {
    const content = rows.flatMap(n => [n.props['aria-label'], ...n.children].filter(v => typeof v === 'string')).join(' ')
    assert.doesNotMatch(content, /采纳|撤销决定|继承来源评审|评审状态|用例评审|未评审|需重新评审|已评 [0-9]/)
  }
  noReview(app.render())
  assert.ok(app.render().some(n => n.children.includes('打桩已通过')))
  button('查看 ›').props.onClick()
  noReview(app.render())
  assert.equal(button('上一条').props.disabled, true)
  button('下一条').props.onClick()
  noReview(app.render())
  assert.equal(button('下一条').props.disabled, true)
  assert.equal(app.render().find(n => n.type?.name === 'CaseVerificationPanel').props.cases[0].hash, 'hash-1')
  button('上一条').props.onClick()
  assert.ok(app.render().some(n => n.type === 'h2' && n.children.includes('Case A')))
  app.states[16] = { type: 'cases' }
  app.render().find(n => n.props['aria-label'] === '选择 TC-B').props.onChange()
  app.render().find(n => n.props['aria-label'] === '分析单元').props.onChange({ target: { value: 'A' } })
  button('导出所选').props.onClick()
  const scopes = () => app.render().filter(n => n.props.name === 'case-export-scope')
  assert.deepEqual(scopes().map(n => n.props.value), ['all', 'filtered', 'selected'])
  assert.equal(scopes().find(n => n.props.checked).props.value, 'selected')
  await button('导出 1 条').props.onClick()
  app.render().find(n => n.props['aria-label'] === '关闭导出窗口').props.onClick()
  button('导出用例').props.onClick()
  noReview(app.render())
  assert.equal(scopes().find(n => n.props.checked).props.value, 'all')
  await button('导出 2 条').props.onClick()
  scopes().find(n => n.props.value === 'filtered').props.onChange()
  await button('导出 1 条').props.onClick()
  assert.deepEqual(requests.map(({ body }) => [body.scope, body.case_keys]), [
    ['selected', ['unit/B']], ['all', undefined], ['filtered', ['unit/A']],
  ])
  for (const { url, body } of requests) {
    assert.match(url, /companion\/export\?/)
    assert.equal(body.case_set_revision, 'set-3')
    assert.equal(Object.hasOwn(body, 'review_revision'), false)
  }
})

test('selected export stays blocked while review scope is unavailable instead of falling back to all', async () => {
  const app = await fixture([{ test_case_id: 'u/a', title: 'Case A' }, { test_case_id: 'u/b', title: 'Case B' }])
  app.render().find(node => node.type === 'input' && node.props['aria-label'] === '选择 u/a').props.onChange()
  app.render().find(node => node.type === 'button' && node.children.includes('导出所选')).props.onClick()
  const nodes = app.render(), confirm = nodes.find(node => node.type === 'button' && node.children.includes('导出 1 条'))
  assert.ok(confirm); assert.equal(confirm.props.disabled, true)
  assert.equal(nodes.find(node => node.type === 'input' && node.props.value === 'selected').props.checked, true)
})

test('real malformed TC-007 restores readable fields and keeps its parsing warning and raw source when copied', async () => {
  const original = JSON.parse(await readFile(new URL('./fixtures/nvme-auth-rec-000011.json', import.meta.url), 'utf8'))
  const before = JSON.stringify(original)
  const projected = sourceFirstProjection([{ stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'unit-0001' }, records: [original] }]).test_cases
  const item = projected[0]
  assert.equal(item.display_id, 'TC-007')
  assert.equal(item.record_parse.status, 'recovered')
  const app = await fixture(projected)
  const list = app.render()
  assert.ok(list.some(node => node.type === 'button' && node.children.includes(item.title)))
  assert.ok(list.some(node => node.type === 'small' && node.children.includes('原文格式异常 · 已恢复读取')))
  assert.ok(!list.some(node => node.type === 'button' && node.children.includes('用例记录（标题待核对）')))
  list.find(node => node.type === 'button' && node.children.includes('查看 ›')).props.onClick()
  const detail = app.render()
  assert.ok(detail.some(node => node.type === 'h2' && node.children.includes(item.title)))
  assert.ok(detail.some(node => node.props['aria-label'] === '原始用例记录格式说明'))
  for (const step of item.step_pairs) {
    assert.ok(detail.some(node => node.type === 'td' && node.children.includes(step.action)))
    assert.ok(detail.some(node => node.type === 'td' && node.children.includes(step.expected)))
  }
  assert.ok(detail.some(node => node.type === 'summary' && node.children.includes('查看本轮原始用例记录')))
  detail.find(node => node.type === 'button' && node.children.includes('复制用例')).props.onClick()
  await Promise.resolve()
  assert.ok(app.copied().startsWith(`TC-007 · ${item.title}`))
  assert.ok(app.copied().includes(original.body))
  assert.match(app.copied(), /记录解析：.*原始记录保持不变/)
  assert.equal(JSON.stringify(original), before)
  assert.equal(item.test_case_id, 'unit-0001/rec-000011')
  assert.equal(item.execution_status, 'not_run')
})

test('unrecoverable structured cases display a parsing failure without inventing steps or a title', async () => {
  const original = { record_id: 'bad', kind: 'test_case', body: '{"title":"Incomplete","steps":[' }
  const projected = sourceFirstProjection([{ stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' }, records: [original] }]).test_cases
  const app = await fixture(projected)
  const list = app.render()
  assert.ok(list.some(node => node.type === 'small' && node.children.includes('原始记录无法解析')))
  assert.ok(!list.some(node => node.type === 'button' && node.children.includes('Incomplete')))
  list.find(node => node.type === 'button' && node.children.includes('查看 ›')).props.onClick()
  const detail = app.render()
  assert.ok(detail.some(node => node.props['aria-label'] === '原始用例记录格式说明'))
  assert.deepEqual(projected[0].step_pairs, [])
  assert.equal(projected[0].source_record.body, original.body)
})

test('mixed selection copies each recovered or invalid source with its diagnostics and leaves normal cases unchanged', async () => {
  const recovered = JSON.parse(await readFile(new URL('./fixtures/nvme-auth-rec-000011.json', import.meta.url), 'utf8'))
  const invalid = { record_id: 'invalid', kind: 'test_case', body: '{"case_id":"TC-broken","title":"Incomplete","steps":[\r\n"原始末段 <&>"' }
  const ordinary = { record_id: 'ordinary', kind: 'test_case', body: { case_id: 'TC-008', title: '正常认证用例',
    steps: [{ action: '连接控制器', expected: '建立会话' }], external_observations: ['会话列表'], execution_status: 'not_run' } }
  const excluded = { record_id: 'excluded', kind: 'test_case', body: { case_id: 'TC-009', title: '未选中的用例' } }
  const records = [recovered, invalid, ordinary, excluded]
  const projected = sourceFirstProjection([{ stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' }, records }]).test_cases
  const before = JSON.stringify({ records, projected })
  const normal = await fixture([projected[2]])
  normal.render().find(node => node.props['aria-label'] === '选择 TC-008').props.onChange()
  normal.render().find(node => node.type === 'button' && node.children.includes('复制选中用例')).props.onClick()
  await Promise.resolve()
  const app = await fixture(projected)
  for (const item of projected.slice(0, 3)) app.render().find(node => node.props['aria-label'] === `选择 ${item.display_id}`).props.onChange()
  app.render().find(node => node.type === 'button' && node.children.includes('复制选中用例')).props.onClick()
  await Promise.resolve()
  const copied = app.copied()
  assert.ok(copied.startsWith(`TC-007 · ${projected[0].title}\n`))
  assert.equal(copied.includes(excluded.body.title), false, 'unselected records never enter the clipboard')
  assert.equal((copied.match(/记录解析：/g) ?? []).length, 2)
  assert.equal((copied.match(/解析说明：/g) ?? []).length, 2)
  assert.equal((copied.match(/原始用例记录：/g) ?? []).length, 2)
  const starts = projected.slice(0, 3).map(item => copied.indexOf(`${item.display_id} · ${item.title}\n`))
  assert.ok(starts[0] === 0 && starts[0] < starts[1] && starts[1] < starts[2], 'copy preserves the selected case order')
  for (const index of [0, 1]) {
    const part = copied.slice(starts[index], starts[index + 1])
    assert.ok(part.includes(JSON.stringify(projected[index].record_parse, null, 2)), 'the diagnostic remains attached to its own case')
    assert.ok(part.includes(records[index].body), 'the original malformed body keeps quotes, CRLF and its final text')
    assert.equal(part.split(records[index].body).length - 1, 1)
  }
  const recoveredCopy = copied.slice(starts[0], starts[1])
  for (const step of projected[0].step_pairs) assert.ok(recoveredCopy.includes(`${step.action} → ${step.expected}`))
  assert.match(recoveredCopy, /原始记录保持不变/)
  assert.match(copied.slice(starts[1], starts[2]), /无法可靠读取结构化字段/)
  assert.equal(copied.slice(starts[2]), normal.copied(), 'ordinary case copy output is unchanged in a mixed selection')
  assert.doesNotMatch(normal.copied(), /记录解析：|解析说明：|原始用例记录：/)
  assert.equal(projected[0].status, 'not_run')
  assert.equal(projected[2].status, 'not_run')
  assert.equal(JSON.stringify({ records, projected }), before, 'copying does not change source records, projections or execution state')
})

test('returning to the same Run refreshes verification badges even with an unchanged review revision', async () => {
  let calls = 0, cursor = 0
  const effects = []
  const app = await fixture([{ test_case_id: 'u/a', title: 'Case A' }], {
    // Only drive review effects in the panel harness. Preserve dependency identity across renders.
    onEffect(fn, deps) {
      if (!deps?.includes('/workspace\u0000/data\u0000run-a')) return
      const index = cursor++, previous = effects[index]
      if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return
      previous?.cleanup?.()
      effects[index] = { deps, cleanup: fn() }
    },
    async fetch(url) {
      assert.match(url, /case-reviews\?/)
      const item = ++calls === 1 ? { result: 'not_run', build_id: 'B' }
        : { result: 'failed', build_id: 'B', execution_status: 'infra_error' }
      return { ok: true, json: async () => ({ status: 'ok', revision: 0, run_id: 'run-a', cases: [], injection_by_case: { 'u/a': item } }) }
    },
  })
  const render = visible => { cursor = 0; return app.render(visible) }
  render(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(render(true).some(node => node.children.includes('已推分支待测')))
  render(false)
  assert.equal(calls, 1)
  render(true)
  await new Promise(resolve => setImmediate(resolve))
  const rows = render(true)
  assert.equal(calls, 2)
  assert.ok(rows.some(node => node.children.includes('环境异常')))
  assert.ok(!rows.some(node => node.children.includes('已推分支待测')))
})

test('risk totals use stable links, separate direct observations and select the exact source for retesting', async () => {
  const drafts = []
  const reuse = []
  const shared = { task_id: 't1', build_id: 'B', result: 'not_run', previous_verification: { build_id: 'A', verified: true, result: 'passed' },
    other_sources: [{ task_id: 't2', build_id: 'B', result: 'passed', verified: true }] }
  const app = await fixture(['x', 'y', 'z', 'w', 'v'].map(id => ({ projection_id: id, display_id: 'TC-1', title: id })), {
    requestFaultInjection: (_scope, patch) => { reuse.push(JSON.parse(JSON.stringify(patch))); return true },
    requestLiveVerification: (_scope, patch) => { drafts.push(JSON.parse(JSON.stringify(patch))); return true },
    reviews: { cases: [], direct_by_risk: { r: { verdict: 'excluded' } }, injection_by_case: {
      x: shared, y: { result: 'failed', execution_status: 'infra_error' },
      z: { result: 'failed', verified: true, hits: '0' }, w: { result: 'not_triggered', verified: true }, v: { result: 'passed', verified: true },
    } },
  })
  app.states[0].current.details.risks = [{ risk_id: 'r', title: 'Risk', linked_test_case_ids: ['x', 'x', 'y', 'z', 'w', 'v', 'missing'] }]
  app.states[16] = { type: 'risks' }
  const text = rows => rows.flatMap(n => n.children.filter(c => typeof c === 'string')).join(' ')
  const list = text(app.render())
  assert.match(list, /风险复现 1 条 · 环境异常 1 条 · 未触发 1 条 · 待测 1 条 · 通过 1 条 · 关联缺失 1 条/)
  assert.match(list, /免打桩核验 · 已排除/)
  app.states[16] = { type: 'risk', id: 'r' }
  const detail = app.render()
  assert.match(text(detail), /历史实测 · A · 通过/)
  assert.equal(drafts.length, 0)
  const reuseButtons = detail.filter(n => n.type === 'button' && n.children.includes('核对打桩复用'))
  assert.equal(reuseButtons.length, 2)
  reuseButtons[1].props.onClick()
  assert.equal(reuse[0].runId, 'run-a')
  assert.equal(reuse[0].reuseTaskId, 't2')
  assert.deepEqual(reuse[0].caseKeys, ['x'])
  const buttons = detail.filter(n => n.type === 'button' && n.children.includes('只复测这一条'))
  assert.equal(buttons.length, 2)
  buttons[1].props.onClick()
  assert.equal(drafts[0].faultInjectionTaskId, 't2')
  assert.equal(drafts[0].taskBuildId, 'B')
  assert.equal(drafts[0].runId, 'run-a')
  assert.deepEqual(drafts[0].caseKeys, ['x'])
  detail.find(n => n.children.includes('免打桩核验此风险')).props.onClick()
  assert.equal(drafts[1].targets[0].target_key, 'r')
  assert.equal(drafts[1].faultInjectionTaskId, null)
  assert.deepEqual(drafts[1].caseKeys, [])
})

test('empty reports never promise coverage and unreadable collections are not interpreted as empty', async () => {
  const app = await fixture([], { reviews: { cases: [], injection_by_case: {} } })
  const run = app.states[0].current
  Object.assign(run, { report_available: true, publication: { state: 'final' }, delivery_integrity: { status: 'complete' },
    artifacts: { report_md: '/report.md' } })
  const text = type => {
    app.states[16] = { type }
    return app.render().flatMap(n => n.children.filter(c => typeof c === 'string')).join(' ')
  }
  assert.match(text('report'), /本次没有可展示的测试用例/)
  assert.doesNotMatch(text('report') + text('overview'), /覆盖主要路径|含边界与异常|0 条用例已设计/)
  run.reader_health = { collection_status: { test_cases: 'unavailable' } }
  assert.match(text('report'), /设计用例：未知.*有当前构建执行证据：未知.*仍需核实：未知/)
  assert.doesNotMatch(text('report'), /本次没有可展示的测试用例/)
  run.reader_health = { count_checks: { test_cases: { status: 'mismatch', report: 3 } } }
  assert.match(text('report'), /设计用例：未知.*有当前构建执行证据：未知.*仍需核实：未知/)
  assert.doesNotMatch(text('report'), /本次没有可展示的测试用例/)
  delete run.reader_health
  run.details.test_cases = [{ test_case_id: 'u/a', title: 'Case A' }]
  assert.match(text('report'), /设计用例：1.*有当前构建执行证据：0.*仍需核实：1.*无结果 1/)
  app.states[panelSlot.caseReview].injection_by_case['u/a'] = { build_id: 'b', verified: true, result: 'not_triggered' }
  assert.match(text('report'), /有当前构建执行证据：1.*仍需核实：1.*未触发 1/)
  app.states[panelSlot.caseReview].injection_by_case['u/a'].result = 'passed'
  assert.match(text('report'), /有当前构建执行证据：1.*仍需核实：0.*通过 1/)
  app.states[panelSlot.caseReview].injection_warning = '部分打桩记录不可读'
  assert.match(text('report'), /设计用例：1.*有当前构建执行证据：未知.*仍需核实：未知/)
  run.publication.state = 'pending'
  run.report_available = false
  assert.match(text('report'), /尚未发布正式报告/)
  assert.doesNotMatch(text('report'), /设计用例：|已覆盖/)
})
