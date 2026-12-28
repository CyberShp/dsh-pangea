import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { writeArchitectureRun } from './architecture-source-first-fixture.mjs'
import { summarizeRun } from '../src/reader.js'
import { normalizeFlow } from '../src/flow-normalize.js'
import { layoutFlow } from '../src/flow-graph/layout.js'
import { renderFlowTree, toSvgString } from '../src/flow-graph/render.js'

const historical = JSON.parse(await readFile(new URL('./fixtures/native-flow.json', import.meta.url), 'utf8'))

const authored = structuredClone(historical)
delete authored.sequence
delete authored.call_graph

async function fixture(t, body) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-flow-diagrams-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const f = await writeArchitectureRun(root)
  if (body) {
    const result = JSON.parse(await readFile(f.resultPath, 'utf8'))
    result.records.find(row => row.record_id === 'flow').body = body
    await writeFile(f.resultPath, JSON.stringify(result))
  }
  return f
}

test('one accepted Agent flow delivers a flowchart without a derived job or evidence loss', async t => {
  const f = await fixture(t, authored)
  const before = await readFile(f.resultPath, 'utf8')
  const summary = await summarizeRun(f.task.data_root, f.task.run_id, { includeDetails: true })
  const flow = summary.details.business_flows.find(row => row.flow_id === f.flowId)
  assert.equal(flow.sequence, undefined)
  assert.equal(flow.call_graph, undefined)
  assert.deepEqual(flow.nodes[0].source_evidence, authored.nodes[0].source_evidence)
  assert.deepEqual(flow.source_record.body, authored)
  const svg = toSvgString(renderFlowTree(layoutFlow(flow)))
  assert.match(svg, /<svg\b/)
  assert.doesNotMatch(svg, /(?:NaN|Infinity|<script\b)/)
  assert.equal(await readFile(f.resultPath, 'utf8'), before)
  await assert.rejects(access(path.join(f.run, '派生视图')), { code: 'ENOENT' })
})

test('legacy flow stays readable without inventing sequence messages or function calls', async t => {
  const f = await fixture(t)
  const summary = await summarizeRun(f.task.data_root, f.task.run_id, { includeDetails: true })
  const flow = summary.details.business_flows.find(row => row.flow_id === f.flowId)
  assert.equal(flow.sequence, undefined)
  assert.equal(flow.call_graph, undefined)
  assert.equal(flow.nodes.length, 4)
  await assert.rejects(access(path.join(f.run, '派生视图')), { code: 'ENOENT' })
})

test('malformed historical attachments do not erase the flowchart or the original evidence', async t => {
  const raw = { ...historical, sequence: { ...historical.sequence, messages: [{ id: 'unknown', from: 'missing', to: 'receiver', label: '待核对的原始记录' }] },
    call_graph: { ...historical.call_graph, calls: [{ from: 'missing', to: 'check', args: [], returns: '' }] } }
  const f = await fixture(t, raw)
  const summary = await summarizeRun(f.task.data_root, f.task.run_id, { includeDetails: true })
  const flow = summary.details.business_flows.find(row => row.flow_id === f.flowId)
  assert.equal(flow.nodes.length, authored.nodes.length)
  assert.deepEqual(flow.source_record.body, raw)
  const svg = toSvgString(renderFlowTree(layoutFlow(flow)))
  assert.match(svg, /接收请求/)
  assert.doesNotMatch(svg, /待核对的原始记录/)
  assert.deepEqual(normalizeFlow(raw).source_evidence, raw.source_evidence)
  assert.equal(summary.lifecycle_status, 'complete')
})

test('all seven main and sub flows retain their nodes, edges and paths without requiring extra diagrams', async t => {
  const f = await fixture(t, authored)
  const result = JSON.parse(await readFile(f.resultPath, 'utf8'))
  result.records = Array.from({ length: 7 }, (_, index) => ({
    record_id: `flow-${index}`, kind: 'flow', evidence: ['repo:receive.c:10-50'],
    body: { ...structuredClone(authored), flow_id: `flow-${index}`, role: index === 0 ? 'main' : 'sub',
      title: `流程 ${index + 1}` },
  }))
  await writeFile(f.resultPath, JSON.stringify(result))
  const before = await readFile(f.resultPath, 'utf8')
  const summary = await summarizeRun(f.task.data_root, f.task.run_id, { includeDetails: true })
  const flows = summary.details.business_flows
  assert.equal(flows.length, 7)
  for (const record of result.records) {
    const flow = flows.find(row => row.source_record?.record_id === record.record_id)
    assert.ok(flow, record.record_id)
    assert.equal(flow.sequence, undefined)
    assert.equal(flow.call_graph, undefined)
    assert.deepEqual(flow.source_record.body, record.body)
    const layout = layoutFlow(flow)
    assert.equal(layout.nodes.length, record.body.nodes.length)
    assert.equal(layout.edges.length, record.body.edges.length)
    assert.equal(flow.paths[0].path_id, 'normal')
  }
  assert.equal(await readFile(f.resultPath, 'utf8'), before)
  assert.equal(summary.lifecycle_status, 'complete')
})
