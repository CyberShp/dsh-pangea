import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { activeDiagramDiagnostics, diagramDiagnostics } from '../src/diagram-contract.js'
import { layoutFlow } from '../src/flow-graph/layout.js'
import { sourceFirstProjection } from '../src/source-first-projection.js'
import { summarizeRun } from '../src/reader.js'
import { writeArchitectureRun } from './architecture-source-first-fixture.mjs'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/diagram-contract-v1.json', import.meta.url), 'utf8'))
const candidate = scenario => {
  const body = structuredClone(fixture.base)
  for (const [path, value] of scenario.patch) {
    const keys = path.split('.')
    let row = body
    for (const key of keys.slice(0, -1)) row = row[key]
    row[keys.at(-1)] = structuredClone(value)
  }
  return body
}

for (const row of fixture.cases) test(`shared contract fixture: ${row.name}`, () => {
  const input = candidate(row), before = structuredClone(input)
  const diagnostics = diagramDiagnostics(input, { strict: row.strict, contract: fixture.contract })
  assert.deepEqual(diagnostics.map(item => ['diagram', 'field', 'code', 'classification'].map(key => item[key])), row.expected)
  assert.deepEqual(input, before)
})

test('flow-only diagnostics never request extra diagrams and still check the authored flow', () => {
  const { sequence, call_graph, ...flow } = structuredClone(fixture.base)
  assert.deepEqual(diagramDiagnostics(flow, { strict: true }), [])
  assert.deepEqual(diagramDiagnostics({ ...flow, sequence: false, call_graph: 'obsolete' }), [])
  delete flow.title
  flow.paths[0].node_ids[1] = 'missing'
  const warnings = diagramDiagnostics(flow, { contract: 'flow-only-v1', strict: true })
  assert.deepEqual(warnings.map(item => [item.contract_version, item.diagram, item.field, item.code]), [
    ['flow-only-v1', 'flow', 'title', 'missing_field'],
    ['flow-only-v1', 'flow', 'paths[0].node_ids[1]', 'unknown_reference'],
  ])
})

for (const scenario of ['branch-analysis', 'coverage-analysis', 'risk-analysis', 'module-analysis']) {
  test(scenario + ' projects only flow diagnostics on new runs and keeps raw authored facts', () => {
    const { sequence, call_graph, ...body } = structuredClone(fixture.base)
    const malformed = { ...body, sequence: false, call_graph: 'old', edges: [{ source_step_key: 'send', target_step_key: 'missing' }] }
    const stale = { kind: 'diagram_format_diagnostic', diagram: 'sequence', field: 'sequence', code: 'missing_diagram',
      record_id: 'current', record_revision: 1 }
    const hint = { kind: 'flow_path_hint', record_id: 'current', message: 'path' }
    const view = sourceFirstProjection([{ action_id: 'a', stage: 'unit_analysis', status: 'accepted',
      task: { scenario, unit_id: 'u', record_contracts: { diagram: 'flow-only-v1' } },
      diagram_diagnostics: [stale], current_warnings: [stale, hint],
      records: [
        { record_id: 'current', kind: 'flow', created_revision: 1, body },
        { record_id: 'broken', kind: 'flow', created_revision: 1, body: malformed },
      ] }])
    const [flow, broken] = view.business_flows
    assert.deepEqual(flow.diagram_diagnostics, [])
    assert.deepEqual(flow.record_warnings, [hint])
    assert.deepEqual(flow.source_record.body, body)
    assert.deepEqual(broken.diagram_diagnostics.map(d => [d.diagram, d.field, d.code]), [
      ['flow', 'edges[0].target_step_key', 'unknown_reference'],
    ])
    assert.deepEqual(broken.source_record.body, malformed)
  })
}

test('supersession clears exactly the repaired current record and retains unrelated diagnostics', () => {
  const binding = { run_id: 'run', action_id: 'run:closure:mq', task_id: 'original-worker' }
  const warning = (recordId, recordRevision, changes = {}) => ({ kind: 'diagram_format_diagnostic', ...binding,
    record_id: recordId, record_revision: recordRevision, ...changes })
  const result = { binding, records: [
    { record_id: 'one', created_revision: 1 }, { record_id: 'two', created_revision: 1 },
    { record_id: 'fixed', created_revision: 3, supersedes: ['one'] },
  ], warnings: [warning('one', 1), warning('two', 1), warning('fixed', 2), warning('fixed', 3, { task_id: 'other' })] }
  assert.deepEqual(activeDiagramDiagnostics(result), [result.warnings[1]])
})

test('declared main paths without a layout version never fall back to paths array order', () => {
  const input = structuredClone(fixture.base)
  input.main_path_ids = []
  assert.deepEqual(layoutFlow(input).main_path, [])
  input.main_path_ids = ['success']
  assert.deepEqual(layoutFlow(input).main_path, ['send', 'done'])
})

test('reader exposes frozen strict current diagnostics per flow and clears only retired revisions', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'diagram-reader-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const run = await writeArchitectureRun(root)
  const taskPath = path.join(run.run, 'agent-tasks', 'analysis.json')
  const task = JSON.parse(await readFile(taskPath, 'utf8'))
  task.record_contracts = { diagram: 'diagram-contract-v1' }
  await writeFile(taskPath, JSON.stringify(task))
  const result = JSON.parse(await readFile(run.resultPath, 'utf8'))
  const broken = structuredClone(fixture.base)
  broken.sequence.title = null
  broken.call_graph.variables[0].writes = ['result']
  result.records = [
    { record_id: 'retired', kind: 'flow', body: broken, created_revision: 1 },
    { record_id: 'fixed', kind: 'flow', body: structuredClone(fixture.base), created_revision: 2, supersedes: ['retired'] },
    { record_id: 'current', kind: 'flow', body: broken, created_revision: 2 },
  ]
  result.warnings = ['retired', 'current'].map(recordId => ({ ...result.binding, kind: 'diagram_format_diagnostic',
    record_id: recordId, record_revision: recordId === 'retired' ? 1 : 2, diagram: 'sequence',
    field: 'sequence.title', code: 'missing_field', classification: 'missing', message: 'persisted diagnostic marker' }))
  await writeFile(run.resultPath, JSON.stringify(result))
  const view = await summarizeRun(root, run.task.run_id, { includeDetails: true })
  assert.equal(view.details.business_flows.length, 2)
  const fixed = view.details.business_flows.find(flow => flow.source_record.record_id === 'fixed')
  const current = view.details.business_flows.find(flow => flow.source_record.record_id === 'current')
  assert.deepEqual(fixed.diagram_diagnostics, [])
  assert.equal(current.record_contracts.diagram, 'diagram-contract-v1')
  assert.ok(current.diagram_diagnostics.some(item => item.message === 'persisted diagnostic marker'))
  assert.ok(current.diagram_diagnostics.some(item => item.field === 'call_graph.variables[0].writes' && item.classification === 'invalid'))
  assert.ok(current.diagram_diagnostics.every(item => item.record_id === 'current' && item.record_revision === 2))
  assert.deepEqual(current.source_record.body, broken)
  assert.ok(view.source_first_records[0].diagram_diagnostics.every(item => item.record_id === 'current'))
})

test('old flow projection retains the tolerant presentation fallback without new strict requirements', () => {
  const body = structuredClone(fixture.base)
  delete body.sequence
  body.call_graph.variables[0].writes = ['result']
  const view = sourceFirstProjection([{ action_id: 'a', stage: 'unit_analysis', status: 'accepted', task: { unit_id: 'u' },
    records: [{ record_id: 'flow', kind: 'flow', created_revision: 1, body }] }])
  assert.equal(Object.hasOwn(view.business_flows[0], 'diagram_diagnostics'), false)
  assert.deepEqual(view.business_flows[0].source_record.body, body)
})
