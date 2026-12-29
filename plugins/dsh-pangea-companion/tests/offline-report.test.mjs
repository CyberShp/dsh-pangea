import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { Readable } from 'node:stream'
import { buildModuleOverview } from '../src/module-overview.js'
import { buildOfflineReport, reportContentHash } from '../src/offline-report.js'
import { buildTestCaseCsvBundle, buildTestCaseXlsx } from '../src/export.js'
import { exportRouteHandler } from '../src/index.js'
import { CaseReviewStore } from '../src/case-review-store.js'
import { writeArchitectureRun } from './architecture-source-first-fixture.mjs'

const authored = JSON.parse(await readFile(new URL('./fixtures/native-flow.json', import.meta.url), 'utf8'))
const entries = bytes => {
  const data = Buffer.from(bytes), files = new Map()
  for (let offset = 0; offset + 30 <= data.length && data.readUInt32LE(offset) === 0x04034b50;) {
    const size = data.readUInt32LE(offset + 18), length = data.readUInt16LE(offset + 26), extra = data.readUInt16LE(offset + 28)
    const name = data.subarray(offset + 30, offset + 30 + length).toString(), start = offset + 30 + length + extra
    files.set(name, data.subarray(start, start + size).toString()); offset = start + size
  }
  return files
}
const flow = (unit, id, props = {}) => ({ ...structuredClone(authored), unit_id: unit, flow_id: `${unit}/${id}`, display_id: id, ...props })

test('an offline reader can fit, inspect and print each flow without scripting or external resources', () => {
  const run = { run_id:'sample', workflow:{ units:[{unit_id:'module'}] },
    details:{ business_flows:[flow('module','first'),flow('module','second')] } }
  const { html } = buildOfflineReport(run)
  assert.equal((html.match(/<label><input type="checkbox">原始尺寸<\/label>/g) ?? []).length, 2)
  assert.equal((html.match(/<img alt="流程图" src="data:image\/svg\+xml/g) ?? []).length, 2)
  assert.match(html, /default-src 'none'; img-src data:; style-src 'unsafe-inline'/)
  assert.doesNotMatch(html, /<script\b|<iframe\b|<link\b|<svg\b|onchange=/)
  for (const [,id] of html.matchAll(/<a href="#([^"]+)"/g)) {
    assert.equal(html.split('id="'+id+'"').length, 2)
  }
  assert.match(html, /@media print[\s\S]*\.diagram img[^}]*max-width:100%/)
  assert.match(html, /@media\(prefers-reduced-motion:no-preference\)/)
})

test('overview resolves only explicit unambiguous relationships and keeps frozen units with no publication', () => {
  const a = flow('a', 'main'), b = flow('b', 'main')
  const run = { workflow: { units: [{ unit_id: 'a' }, { unit_id: 'b' }, { unit_id: 'empty' }] }, details: { business_flows: [a, b,
    flow('a', 'sub', { role: 'sub', attach_to: { flow_id: 'main', node_id: 'check' } }),
    flow('c', 'unbound', { role: 'sub', attach_to: { flow_id: 'main' } }),
    flow('c', 'explicit', { role: 'sub', attach_to: { flow_id: 'b/main' } })] } }
  const before = JSON.stringify(run), view = buildModuleOverview(run)
  assert.equal(view.units.find(unit => unit.unit_id === 'empty').flows.length, 0)
  assert.equal(view.flows[2].parent_key, view.flows[0].key)
  assert.equal(view.flows[3].parent_key, null)
  assert.match(view.flows[3].relationship, /不唯一/)
  assert.equal(view.flows[4].parent_key, view.flows[1].key)
  assert.equal(JSON.stringify(run), before)
  const duplicates = buildModuleOverview({ details: { business_flows: [a, { ...a }, flow('a', 's', { role: 'sub', attach_to: { flow_id: 'main' } })] } })
  assert.equal(duplicates.flows[2].parent_key, null)
  assert.match(duplicates.flows[2].relationship, /不唯一/)
  const bareExplicit = buildModuleOverview({ details: { business_flows: [a, flow('c', 's', { role: 'sub', attach_to: { flow_id: 'main' } })] } })
  assert.equal(bareExplicit.flows[1].parent_key, bareExplicit.flows[0].key, 'explicit unique id does not require a slash')
  assert.deepEqual(view.flows[0].main_paths, [], 'an arbitrary declared path is not a declared main path')
  const declared = buildModuleOverview({ details: { business_flows: [{ ...a, main_path_ids: ['normal'] }] } })
  assert.deepEqual(declared.flows[0].main_paths.map(path => path.path_id), ['normal'])
})

test('offline report renders only flow diagrams and preserves historical facts and original text', () => {
  const bad = flow('b', 'bad'); bad.sequence.messages.push({ id: 'lost', from: 'missing', to: 'receiver', label: '完整保留消息' })
  const run = { run_id: 'run', publication: { state: 'final', revision: 4 }, workflow: { actions: [{ action_id: 'a', accepted_revision: 3, revision: 4 }] }, details: { business_flows: [flow('a', 'same'), bad, { unit_id: 'c', flow_id: 'same', title: '</pre><script>alert(1)</script>' }] } }
  const before = JSON.stringify(run), report = buildOfflineReport(run, { originalText: '# 原文字报告\n<script>bad</script>' })
  const files = entries(report.bytes)
  assert.equal(JSON.stringify(run), before)
  assert.deepEqual(JSON.parse(files.get('facts.json')), run)
  assert.equal(files.get('report.md'), '# 原文字报告\n<script>bad</script>')
  assert.equal(report.manifest.publication.revision, 4)
  assert.equal(report.manifest.published_versions[0].accepted_revision, 3)
  assert.ok(report.diagnostics.some(item => item.diagram === 'flow' && item.unit_id === 'c'))
  assert.ok(report.diagnostics.every(item => !item.diagram || item.diagram === 'flow'))
  assert.match(report.html, /完整保留消息/)
  assert.doesNotMatch(report.html, /<script\b|<iframe\b|<link\b|<svg\b/)
  assert.match(report.html, /&lt;script&gt;alert/)
  assert.deepEqual([...files.keys()].filter(name => name.endsWith('.svg')), ['diagrams/flow-1-flow.svg', 'diagrams/flow-2-flow.svg'])
  assert.match(files.get('diagrams/flow-1-flow.svg'), /<svg\b/)
  assert.doesNotMatch(report.html, /<figcaption>(?:时序图|函数调用图)|无法绘制(?:时序图|函数调用图)/)
  assert.match(report.html, /Content-Security-Policy/)
})

test('offline report uses current persisted contract diagnostics, including strict missing fields and an empty active list', () => {
  const persisted = { kind: 'diagram_format_diagnostic', classification: 'missing', diagram: 'flow', field: 'nodes[1].label', message: '流程缺少 label', record_id: 'flow', record_revision: 7 }
  const report = buildOfflineReport({ run_id: 'run', details: { business_flows: [flow('a', 'active', { diagram_diagnostics: [persisted, { ...persisted, diagram: 'sequence', field: 'sequence.messages' }, { ...persisted, diagram: 'call_graph', field: 'call_graph.functions' }] }), flow('b', 'clean', { diagram_diagnostics: [] })] } })
  const contract = report.diagnostics.filter(item => item.kind === 'diagram_format_diagnostic')
  assert.deepEqual(contract, [{ ...persisted, unit_id: 'a', flow_id: 'a/active' }])
  assert.match(report.html, /流程缺少 label/)
})

test('new flow-only reports export one SVG per flow with no missing diagram diagnostics', () => {
  const { sequence, call_graph, ...body } = flow('a', 'main')
  for (const scenario of ['branch-analysis', 'coverage-analysis', 'risk-analysis']) {
    const run = { run_id: 'run', scenario, details: { business_flows: [body] } }
    const report = buildOfflineReport(run)
    const files = entries(report.bytes)
    assert.deepEqual([...files.keys()].filter(name => name.endsWith('.svg')), ['diagrams/flow-1-flow.svg'])
    assert.deepEqual(report.diagnostics, [])
    assert.match(report.html, /<figcaption>流程图<\/figcaption>/)
    assert.doesNotMatch(report.html, /时序图|函数调用图|三图诊断|call_graph|未提供 sequence/)
    assert.deepEqual(JSON.parse(files.get('facts.json')), run)
  }
})

test('large offline facts stay complete in the ZIP while the HTML links locally and opens with a compact summary', () => {
  const payload = 'snapshot-only-audit-marker <raw & "原始事实"> '.repeat(2048)
  const records = Array.from({ length: 9 }, (_, index) => ({ action_id: `analysis-${index}`, unit_id: `unit-${index}`,
    revision: 7, records: Array.from({ length: 8 }, (_, row) => ({ record_id: `rec-${row}`, kind: 'note', body: { content: payload } })) }))
  const run = { run_id: 'large<&>', lifecycle_status: 'complete', quality_status: 'UNRESOLVED',
    counts: { test_cases: 103, business_flows: 20, risks: 0 }, publication: { state: 'final', revision: 8 },
    source_first_records: records, workflow: { actions: records.map(({ action_id, revision }) => ({ action_id, accepted_revision: revision, revision })) },
    details: { source_first_records: records, business_flows: Array.from({ length: 20 }, (_, index) => flow(`unit-${index % 9}`, `flow-${index}`)) } }
  const originalText = '# 完整原文字报告\n正文原样保留 <details>'
  const report = buildOfflineReport(run, { originalText }), files = entries(report.bytes)
  assert.deepEqual(JSON.parse(files.get('facts.json')), run)
  assert.equal(files.get('report.md'), originalText)
  assert.equal(files.get('report.html'), report.html)
  assert.deepEqual(JSON.parse(files.get('manifest.json')), report.manifest)
  assert.equal(report.manifest.run_id, run.run_id)
  assert.equal(report.manifest.publication.revision, 8)
  assert.equal(report.manifest.published_versions.length, 9)
  assert.equal(report.manifest.records.length, 20)
  assert.equal([...files.keys()].filter(name => name.endsWith('.svg')).length, 20)
  assert.equal((report.html.match(/<img\b/g) ?? []).length, 20)
  assert.match(report.html, /href="facts\.json" target="_blank" rel="noopener"/)
  assert.match(report.html, /打开完整快照（facts\.json）/)
  assert.match(report.html, /浏览器中另存为/)
  assert.doesNotMatch(report.html, /snapshot-only-audit-marker|<script\b|fetch\(/)
  assert.ok(Buffer.byteLength(report.html) < Buffer.byteLength(files.get('facts.json')) / 2)
  assert.ok(report.html.indexOf('id="run-summary"') < report.html.indexOf('<summary>版本与校验信息</summary>'))
  assert.match(report.html, /Run：large&lt;&amp;&gt;/)
  assert.match(report.html, /title="运行状态：complete · 质量状态：UNRESOLVED"/)
  assert.match(report.html, />运行状态：已完成 · 质量状态：未判定<\//)
  assert.match(report.html, /用例：103 · 流程：20 · 风险：0/)
  assert.match(report.html, /<details><summary>版本与校验信息<\/summary><pre>/)
  assert.match(report.html, /<details><summary>原文字报告<\/summary><pre># 完整原文字报告/)
  assert.equal((report.html.match(/<details><summary>完整流程事实与证据<\/summary>/g) ?? []).length, 20)
  assert.doesNotMatch(report.html, /<details\s+open\b/)
  const missing = buildOfflineReport({ run_id: 'missing', details: { business_flows: [] } })
  assert.match(missing.html, /运行状态：未记录 · 质量状态：未记录/)
  assert.match(missing.html, /用例：未记录 · 流程：未记录 · 风险：未记录/)
})

test('CSV bundle and XLSX append execution evidence without changing the eight-column main table or selected identities', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'offline-export-')); t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const items = [0, 1, 2].map(index => ({ projection_id: `u${index}/same`, unit_id: `u${index}`, display_id: 'same', title: `case${index}`, execution_readiness: 'needs_instrumentation', readiness_reason: '需要抓包', test_level: 'interface_contract', purpose: '验证边界', source_evidence: ['repo:a.c:12'], entry: '网络入口', expected_oracle: '响应长度' }))
  const store = new CaseReviewStore({ dataRoot, runId: 'run' }), revision = await store.project(items)
  const req = Readable.from([Buffer.from(JSON.stringify({ run_id: 'run', format: 'csv-bundle', scope: 'selected', case_keys: ['u2/same', 'u0/same'], case_set_revision: revision.case_set_revision }))])
  req.method = 'POST'; req.url = '/export'; req.headers = { 'sec-fetch-site': 'same-origin' }
  let output, status
  await exportRouteHandler(req, { writeHead(value) { status = value }, end(value) { output = value } }, { resolveRoot: async () => dataRoot, readRun: async () => ({ run_id: 'run', details: { test_cases: items } }) })
  assert.equal(status, 200)
  const files = entries(output), evidence = files.get('case-evidence.csv')
  assert.equal(files.get('cases.csv').split('\r\n')[0].replace(/^\uFEFF/, '').split(',').length, 8)
  assert.deepEqual(JSON.parse(files.get('manifest.json')).case_order, ['u0/same', 'u2/same'])
  assert.ok(evidence.indexOf('u0/same') < evidence.indexOf('u2/same'))
  for (const value of ['needs_instrumentation', '需要抓包', 'interface_contract', '验证边界', 'repo:a.c:12', '网络入口', '响应长度']) assert.ok(evidence.includes(value), value)
  const sheets = entries(buildTestCaseXlsx({ details: { test_cases: items } }))
  assert.match(sheets.get('xl/workbook.xml'), /执行条件与依据/)
  assert.match(sheets.get('[Content_Types].xml'), /sheet2.xml/)
  assert.match(sheets.get('xl/_rels/workbook.xml.rels'), /sheet2.xml/)
  assert.match(sheets.get('xl/worksheets/sheet2.xml'), /响应长度/)
})

test('report bundle refuses to read report files outside the exact Run boundary while retaining facts', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'report-boundary-')); t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const { mkdir } = await import('node:fs/promises'); await mkdir(path.join(dataRoot, 'runs', 'run'), { recursive: true })
  const outside = path.join(dataRoot, 'secret.md'); await writeFile(outside, 'secret-content')
  const req = { method: 'GET', url: '/export?run_id=run&format=report-bundle', headers: { 'sec-fetch-site': 'same-origin' } }
  let output, status
  await exportRouteHandler(req, { writeHead(value) { status = value }, end(value) { output = value } }, { resolveRoot: async () => dataRoot, readRun: async () => ({ run_id: 'run', artifacts: { report_md: outside }, details: { business_flows: [flow('a', 'one')] } }) })
  assert.equal(status, 200)
  const files = entries(output)
  assert.equal(files.get('report.md'), '')
  assert.match(files.get('diagnostics.json'), /路径越出当前 Run/)
  assert.doesNotMatch(files.get('report.html'), /secret-content/)
})

test('offline ZIP distinguishes missing and corrupt accepted results from a genuine empty run, then recovers', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'report-accepted-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { task, run, resultPath, actionId } = await writeArchitectureRun(root)
  const original = await readFile(resultPath, 'utf8')
  await writeFile(path.join(run, 'report-complete.json'), JSON.stringify({ run_id: task.run_id, accepted_revisions: { [actionId]: 3 } }))
  const bundle = async () => {
    let status, output
    await exportRouteHandler({ method: 'GET', url: '/export?run_id=' + task.run_id + '&format=report-bundle&portable_paths=1',
      headers: { 'sec-fetch-site': 'same-origin' } }, {
      writeHead(code) { status = code }, end(value) { output = value },
    }, { resolveRoot: async () => root })
    assert.equal(status, 200)
    return entries(output)
  }
  const baseline = await bundle()
  assert.match(baseline.get('report.html'), /用例：2 · 流程：2/)
  await rm(resultPath)
  for (const reason of ['结果文件缺失', '结果文件损坏']) {
    if (reason.includes('损坏')) await writeFile(resultPath, '{broken')
    const files = await bundle()
    assert.match(files.get('report.html'), /用例：未读取 · 流程：未读取/)
    assert.equal(JSON.parse(files.get('manifest.json')).delivery_integrity.status, 'unavailable')
    for (const name of ['report.html', 'report.md', 'diagnostics.json']) {
      assert.ok(files.get(name).includes(actionId) && files.get(name).includes(reason), name)
    }
  }
  await writeFile(resultPath, JSON.stringify({ ...JSON.parse(original), records: [] }))
  assert.match((await bundle()).get('report.html'), /用例：0 · 流程：0/)
  await writeFile(resultPath, original)
  const recovered = await bundle()
  assert.match(recovered.get('report.html'), /用例：2 · 流程：2/)
  assert.equal(JSON.parse(recovered.get('manifest.json')).delivery_integrity.status, 'complete')
  assert.doesNotMatch(recovered.get('report.html'), /部分结果未读取/)
})

test('partial exports retain readable flow diagrams beside the collection warning', () => {
  const report = buildOfflineReport({ run_id: 'partial', counts: { test_cases: 1, business_flows: 1 },
    details: { business_flows: [flow('a', 'one')] },
    reader_health: { collection_status: { test_cases: 'unavailable', business_flows: 'unavailable' } },
    delivery_integrity: { status: 'unavailable', missing_actions: [{ action_id: 'run:analysis:b', unit_id: 'b', reason: '结果文件缺失' }] } })
  assert.match(report.html, /单元 b（run:analysis:b）：结果文件缺失/)
  assert.match(report.html, /用例：未读取 · 流程：未读取/)
  assert.equal(report.manifest.records.length, 1)
  assert.match(report.html, /<img\b/)
})

test('report export detects a changing publication instead of mixing versions', async () => {
  const req = { method: 'GET', url: '/export?run_id=run&format=report-bundle', headers: { 'sec-fetch-site': 'same-origin' } }
  let reads = 0, status, output
  await exportRouteHandler(req, { writeHead(value) { status = value }, end(value) { output = value } }, { resolveRoot: async () => os.tmpdir(), readRun: async () => ({ run_id: 'run', publication: { revision: ++reads }, details: { business_flows: [] } }) })
  assert.equal(status, 409)
  assert.equal(JSON.parse(output).code, 'publication_changed')
})

test('report export rejects dot identities before resolving or reading a data root', async () => {
  for (const runId of ['.', '..']) {
    let status
    await exportRouteHandler({ method: 'GET', url: `/export?run_id=${runId}&format=report-bundle`, headers: { 'sec-fetch-site': 'same-origin' } },
      { writeHead(value) { status = value }, end() {} }, { resolveRoot: async () => assert.fail('invalid identity must not reach filesystem'), readRun: async () => assert.fail('invalid identity must not read a Run') })
    assert.equal(status, 400, runId)
  }
})

for (const broken of ['report-directory', 'marker-directory', 'marker-corrupt', 'report-unreadable-on-recheck']) {
  test(`report export degrades ${broken} to a diagnostic and retains complete facts`, async t => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'report-degraded-')); t.after(() => rm(dataRoot, { recursive: true, force: true }))
    const root = path.join(dataRoot, 'runs', 'run'); await mkdir(root, { recursive: true })
    const report = path.join(root, 'report.md'), marker = path.join(root, 'report-complete.json')
    if (broken === 'report-directory') await mkdir(report)
    else await writeFile(report, '# 已保存的原文字报告')
    if (broken === 'marker-directory') await mkdir(marker)
    else await writeFile(marker, broken === 'marker-corrupt' ? '{broken' : JSON.stringify({ run_id: 'run', accepted_revisions: {} }))
    const snapshot = { run_id: 'run', artifacts: { report_md: report, report_complete: marker }, details: { business_flows: [flow('unit', 'fact')] } }
    let status, output, reads = 0
    await exportRouteHandler({ method: 'GET', url: '/export?run_id=run&format=report-bundle', headers: { 'sec-fetch-site': 'same-origin' } },
      { writeHead(value) { status = value }, end(value) { output = value } }, { resolveRoot: async () => dataRoot, readRun: async () => {
        if (++reads === 2 && broken === 'report-unreadable-on-recheck') { await rm(report); await mkdir(report) }
        return snapshot
      } })
    assert.equal(status, 200, String(output))
    const files = entries(output)
    assert.deepEqual(JSON.parse(files.get('facts.json')), snapshot)
    assert.equal(files.get('report.md'), broken === 'report-directory' ? '' : '# 已保存的原文字报告')
    assert.match(files.get('diagnostics.json'), broken.startsWith('marker') ? /发布记录.*不可读取|发布记录.*不可解析/ : /原文字报告.*不可读取/)
    if (broken === 'report-unreadable-on-recheck') assert.equal(JSON.parse(files.get('manifest.json')).consistency.artifact_window, 'unverified')
  })
}

test('report content change during a stable-facts export is a version race (409)', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'report-changing-')); t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const root = path.join(dataRoot, 'runs', 'run'); await mkdir(root, { recursive: true })
  const report = path.join(root, 'report.md'); await writeFile(report, 'version-one')
  const snapshot = { run_id: 'run', artifacts: { report_md: report }, details: { business_flows: [] } }
  let reads = 0, status, output
  await exportRouteHandler({ method: 'GET', url: '/export?run_id=run&format=report-bundle', headers: { 'sec-fetch-site': 'same-origin' } },
    { writeHead(value) { status = value }, end(value) { output = value } }, { resolveRoot: async () => dataRoot, readRun: async () => { if (++reads === 2) await writeFile(report, 'version-two'); return snapshot } })
  assert.equal(status, 409)
  assert.equal(JSON.parse(output).code, 'publication_changed')
})

test('appendix supports columns beyond Z and preserves nested entry/oracle values', () => {
  const item = { projection_id: 'unit/case', entry: { channel: 'socket', args: ['a', 'b'] }, oracle: { response: { expected: '<ok>' } },
    ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`oracle_extra_${index}`, { expected: `value-${index}` }])) }
  const files = entries(buildTestCaseXlsx({ details: { test_cases: [item] } }))
  const sheet = files.get('xl/worksheets/sheet2.xml')
  assert.match(sheet, /r="AA2"/)
  assert.match(sheet, /max="33"/)
  assert.match(sheet, /&quot;channel&quot;:&quot;socket&quot;/)
  assert.match(sheet, /&quot;response&quot;:\{&quot;expected&quot;:&quot;&lt;ok&gt;&quot;\}/)
  assert.doesNotMatch(sheet, /\[object Object\]/)
})


test('offline status labels explain known states, preserve raw evidence and escape unknown codes', () => {
  const run = { run_id: 'labels', lifecycle_status: 'running', quality_status: 'REWORK', details: {} }
  const { html, entries: bundle } = buildOfflineReport(run)
  assert.match(html, /title="运行状态：running · 质量状态：REWORK">运行状态：进行中 · 质量状态：需要返工</)
  const facts = JSON.parse(bundle.find(([file]) => file === 'facts.json')[1])
  assert.equal(facts.lifecycle_status, 'running')
  assert.equal(facts.quality_status, 'REWORK')
  const odd = buildOfflineReport({ ...run, lifecycle_status: '"><img>', quality_status: 'constructor' })
  assert.match(odd.html, />运行状态：&quot;&gt;&lt;img&gt; · 质量状态：constructor</)
  assert.doesNotMatch(odd.html, /<img>|native code/)
})

test('offline summary distinguishes no model review from unresolved analysis', () => {
  const report = buildOfflineReport({ run_id: 'no-review', lifecycle_status: 'complete', review_policy: 'disabled', quality_status: 'UNRESOLVED', details: {} })
  assert.match(report.html, /质量状态：未进行模型审核/)
  assert.doesNotMatch(report.html, /质量状态：UNRESOLVED/)
})

test('portable report links a frozen flow and omits machine roots while the default preserves original facts', () => {
  const originalText = '![Flow](report-assets/unit-a-rec-1.svg)'
  for (const root of ['/lab/qa/runs/run', 'C:/lab/qa/runs/run']) {
    const run = { run_id: 'run', artifacts: { run_directory: root, report_md: root + '/report.md' },
      details: { business_flows: [flow('unit-a', 'main', { source_record: { record_id: 'rec-1' } })] } }
    const original = entries(buildOfflineReport(run, { originalText }).bytes)
    assert.deepEqual(JSON.parse(original.get('facts.json')), run)
    const portable = entries(buildOfflineReport(run, { originalText, portablePaths: true }).bytes)
    assert.equal(JSON.parse(portable.get('facts.json')).artifacts.report_md, 'run-relative:report.md')
    assert.equal(portable.get('original-report.md'), originalText)
    assert.equal(portable.get('report.md'), '![Flow](diagrams/flow-1-flow.svg)')
    assert.match(portable.get('diagrams/flow-1-flow.svg'), /<svg/)
    assert.equal(run.artifacts.report_md, root + '/report.md')
  }
})

test('Markdown links use projection ordinals, preserve original bytes and never guess ambiguous images', () => {
  const image = (unit, record, ordinal = '') => flow(unit, record, {
    projection_id: unit + '/' + record + ordinal, source_record: { record_id: record },
  })
  const run = { run_id: 'r', details: { business_flows: [
    image('u', 'rec', '#2'), image('u', 'rec'), image('a-b', 'c'), image('a', 'b-c'),
  ] } }
  const originalText = [
    '![图 [二]](report-assets/u-rec-2.svg)', '![一](./report-assets/u-rec.svg)',
    '![重名](report-assets/a-b-c.svg)', '![未生成](report-assets/missing.svg)',
  ].join('\r\n')
  const result = buildOfflineReport(run, { originalText })
  const files = entries(result.bytes), text = files.get('report.md')
  assert.match(text, /图 \[二\]\]\(diagrams\/flow-1-flow\.svg\)\r\n!\[一\]\(diagrams\/flow-2-flow\.svg\)/)
  assert.doesNotMatch(text, /report-assets|flow-[34]-flow\.svg/)
  assert.equal(text.match(/流程图不可用/g).length, 2)
  assert.deepEqual(result.diagnostics.find(x => x.kind === 'markdown_diagram_missing').paths,
    ['report-assets/a-b-c.svg', 'report-assets/missing.svg'])
  assert.equal(files.get('original-report.md'), originalText)
  for (const [file, field] of [['original-report.md', 'original_text_sha256'], ['report.md', 'portable_report_sha256'], ['facts.json', 'facts_sha256']]) {
    assert.equal(reportContentHash(files.get(file)), result.manifest[field])
  }
})

test('portable ZIP hides known metadata in all projections and keeps authored evidence unchanged', () => {
  const root = '\\\\server\\share\\private project\\run'
  const run = { run_id: 'r', workflow: { steps: [{ artifacts: [root + '\\inputs\\plan.json'] }] },
    artifacts: { run_directory: root, request: root + '\\request.json',
    formal_outputs: [root + '\\report.html'], state: 'D:\\private project\\state' },
    details: { business_flows: [flow('u', 'r', { source_record: { record_id: 'r', result_path: root + '\\result.json' } })],
      test_cases: [{ path: 'src/x.c', note: 'sample:src/x.c:1' }] } }
  const { bytes } = buildOfflineReport(run, { portablePaths: true, publicationManifest: { manifest_path: root + '\\release.json' } })
  const files = entries(bytes)
  for (const entry of files.values()) assert.doesNotMatch(entry, /private project|server|private%20project/)
  const facts = JSON.parse(files.get('facts.json'))
  assert.deepEqual(facts.details.test_cases, run.details.test_cases)
  assert.equal(facts.artifacts.state, '[absolute path omitted]')
  assert.deepEqual(facts.workflow.steps[0].artifacts, ['run-relative:inputs/plan.json'])
  assert.deepEqual(facts.artifacts.formal_outputs, ['run-relative:report.html'])
  assert.equal(JSON.parse(files.get('manifest.json')).publication_manifest.manifest_path, 'run-relative:release.json')
})

test('report route defaults to full fidelity, honors the portable option and rejects invalid policy values', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'report-private-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const dir = path.join(dataRoot, 'runs', 'run')
  await mkdir(dir, { recursive: true })
  const run = { run_id: 'run', details: {}, artifacts: { run_directory: dir, report_md: path.join(dir, 'missing.md') } }
  for (const [query, expected] of [['', 200], ['&portable_paths=1', 200], ['&portable_paths=true', 400]]) {
    let status, headers, body
    await exportRouteHandler({ method: 'GET', url: '/export?run_id=run&format=report-bundle' + query,
      headers: { 'sec-fetch-site': 'same-origin' } }, {
      writeHead(code, fields) { status = code; headers = fields }, end(value) { body = value },
    }, { resolveRoot: async () => dataRoot, readRun: async () => run })
    assert.equal(status, expected)
    if (status !== 200) continue
    const files = entries(body)
    if (query) {
      assert.match(headers['content-disposition'], /-portable\.zip/)
      for (const value of files.values()) assert.doesNotMatch(value, /report-private-/)
      assert.match(files.get('diagnostics.json'), /原文字报告不可读取/)
    } else assert.deepEqual(JSON.parse(files.get('facts.json')), run)
  }
})

test('portable exports of legacy diagram diagnostics do not reattach local paths', () => {
  for (const [root, source] of [
    ['/private/sandbox', '/private/sandbox/agent-results/analyse.json'],
    ['C:\\private\\sandbox', 'C:\\private\\sandbox\\agent-results\\analyse.json'],
    ['\\\\nas\\shared\\sandbox', '\\\\nas\\shared\\sandbox\\agent-results\\analyse.json'],
  ]) {
    const diagnostic = result_path => JSON.stringify({ result_path, field: 'sequence.status', message: '未提供完整时序' }, null, 2)
    const run = { run_id: 'run', artifacts: { run_directory: root },
      details: { business_flows: [flow('unit-a', 'main', { source_record: { record_id: 'rec-1' } })] } }
    const prose = '## 模块流程说明\n示例 {"result_path":"/example/project"}'
    const originalText = ['# 分析报告', '## 三图格式诊断', '### 记录 1', diagnostic(source),
      '### 记录 2', diagnostic('/external-machine/tmp/a'), prose, '![Flow](report-assets/unit-a-rec-1.svg)'].join('\n').replaceAll('\n', '\r\n')
    const safe = entries(buildOfflineReport(run, { originalText, portablePaths: true }).bytes)
    for (const [file, contents] of safe) assert.doesNotMatch(contents, /sandbox|external-machine|\\\\nas/, file)
    assert.ok(!safe.has('original-report.md'))
    assert.ok(safe.get('report.md').includes(prose.replace('\n', '\r\n')))
    for (const file of ['report.md', 'report.html']) {
      assert.match(safe.get(file), /run-relative:agent-results\/analyse\.json/)
      assert.match(safe.get(file), /未提供完整时序/)
    }
    assert.match(safe.get('report.md'), /diagrams\/flow-1-flow.svg/)
    assert.doesNotMatch(safe.get('diagnostics.json'), /original-report\.md/)
    const manifest = JSON.parse(safe.get('manifest.json'))
    assert.equal(manifest.original_text_included, false)
    assert.equal(manifest.original_text_sha256, reportContentHash(originalText))
    assert.equal(manifest.portable_report_sha256, reportContentHash(safe.get('report.md')))
    const full = entries(buildOfflineReport(run, { originalText }).bytes)
    assert.equal(full.get('original-report.md'), originalText)
    assert.match(full.get('report.html'), /sandbox/)
  }
})

test('portable diagnostics without images preserve relative fields and never leak a removed path', () => {
  const run = { run_id: 'legacy', details: {} }
  const originalText = '## 三图格式诊断\n{"result_path":"/old-machine/run/file.json","record_id":"r"}\n'
  const report = buildOfflineReport(run, { originalText, portablePaths: true })
  for (const contents of entries(report.bytes).values()) assert.doesNotMatch(contents, /old-machine/)
  const currentText = originalText.replace('三图格式诊断', '流程图格式诊断')
  const current = buildOfflineReport(run, { originalText: currentText, portablePaths: true })
  for (const contents of entries(current.bytes).values()) assert.doesNotMatch(contents, /old-machine/)
  const relative = originalText.replace('/old-machine/run/file.json', 'agent-results/file.json')
  const preserved = buildOfflineReport(run, { originalText: relative, portablePaths: true })
  assert.equal(entries(preserved.bytes).get('report.md'), relative)
  assert.equal(preserved.manifest.original_text_included, true)
})
