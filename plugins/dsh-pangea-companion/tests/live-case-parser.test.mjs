import assert from 'node:assert/strict'
import test from 'node:test'
import { parseCaseBatch } from 'dsh-pangea-companion/case-parser'
import { prepareCaseInput } from '../src/live-case-parser.js'
import { buildTestCaseXlsx } from '../src/export.js'

const source = kind => ({ kind, id: 'batch-7' })
const row = { target_key: 'sample-2', domain: 'sensors', title: '位置确认',
  steps: ['查看 Gauge-2 的位置'], expected_results: ['北区'], constraints: ['只读'] }
const excel = data => ({ source: source('import'), workbook: buildTestCaseXlsx({ details: { test_cases: [data] } }) })
const paste = text => ({ source: source('paste'), text })
const api = payload => ({ source: source('api'), payload })
const preview = async (...args) => (await parseCaseBatch(...args)).cases[0]

test('four native adapters agree on actions, expectations, scope and first read', async () => {
  const batch = { source: source('analysis'), cases: [{ ...row, kind: 'case', source_run_id: 'batch-7', case_hash: 'existing' }] }
  const results = await Promise.all([
    parseCaseBatch(batch, { run_id: 'batch-7' }),
    parseCaseBatch(excel({ ...row, test_case_id: row.target_key })),
    parseCaseBatch(paste('用例ID：sample-2\n标题：位置确认\n业务域：sensors\n步骤：查看 Gauge-2 的位置\n预期：北区\n约束：只读')),
    parseCaseBatch(api(JSON.stringify({ data: { items: [row], total: 1 } }))),
  ])
  assert.deepEqual(results.map(p => p.source.kind), ['analysis', 'import', 'paste', 'api'])
  assert.equal(results[1].sheet, '测试用例')
  const canonical = ({ source_run_id, case_hash, case_key, ...fields }) => fields
  for (const item of results) {
    assert.ok(item.elapsed_ms >= item.adapter_ms && item.adapter_ms >= 0)
    assert.deepEqual(canonical(item.cases[0]), canonical(results[0].cases[0]))
    assert.deepEqual(item.cases[0].first_read, { status: 'candidate', step: 1, object: 'Gauge-2', fields: ['位置'] })
  }
  await assert.rejects(parseCaseBatch(batch, { run_id: 'fake' }), /来源/)
})

test('spreadsheet restores step-level and overall expectations, notes, variants and prerequisites', async () => {
  const { steps, ...caseRow } = row
  const item = { ...caseRow, display_id: 'public-1', projection_id: 'stable', entry: '工作台',
    step_pairs: [{ action: steps[0], expected: '可见' }, { action: '恢复仪表', expected: '恢复成功' }],
    variants: [{ variant_id: 'fast', input: '刷新', expected: '显示读数' }],
    linked_notes: [{ title: '值守', source_record: { body: { content: '需要人工确认' } } }] }
  const plan = await preview(excel(item))
  assert.equal(plan.target_key, 'stable')
  assert.equal(plan.steps.length, 2)
  assert.equal(plan.steps[1].kind, 'restore')
  assert.equal(plan.steps[1].expected, '恢复成功')
  assert.deepEqual(plan.expected_results, row.expected_results)
  assert.match(plan.constraints.join(), /工作台/)
  assert.match(plan.constraints.join(), /需要人工确认/)
  assert.deepEqual(plan.variants, item.variants)
  assert.equal(plan.first_read.status, 'review')
  const paired = await preview(excel({ test_case_id: 'pair', title: row.title, step_pairs: item.step_pairs }))
  assert.equal(paired.steps[0].expected, '可见')
  await assert.rejects(preview(excel({ ...item, execution_readiness: 'needs_instrumentation' })), /打桩/)
})

test('paste handles CSV quotes, multiline numbered steps, tabs, multiple blocks and decimals', async () => {
  const plan = await preview(paste('\ufeffID,标题,操作,预期\r\nx,"A, ""组""","1. 查询 Z9 的湿度\n2. 记录读数",1.2'))
  assert.equal(plan.title, 'A, "组"')
  assert.equal(plan.steps.length, 2)
  assert.deepEqual(plan.expected_results, ['1.2'])
  const tsv = await preview(paste('编号\t标题\t操作\t预期\t前置\n\t检查\t查询 Z9 的温度\t15\t'))
  assert.equal(tsv.target_key, 'case-1')
  const blocks = await parseCaseBatch(paste('读取 X9 的温度，预期：10\n---\n查询 Y10 的转速，期望 30'), { domain: 'motors' })
  assert.deepEqual(blocks.cases.map(p => [p.first_read.object, p.expected_results]), [['X9', ['10']], ['Y10', ['30']]])
  assert.equal(blocks.cases[1].domain, 'motors')
})

test('API injection is host-owned and cancellation precedes fetch', async () => {
  const batch = { source: source('api') }
  const signal = AbortSignal.abort()
  let calls = 0
  const fetchCases = async args => { calls++; assert.equal(args.id, 'batch-7'); return { cases: [row] } }
  await assert.rejects(preview(batch, { signal, fetchCases }), /abort/i)
  assert.equal(calls, 0)
  const { request } = await prepareCaseInput(batch, { fetchCases, environment_id: 'lab', run_id: 'ignored' })
  assert.equal(request.environment_id, 'lab')
  assert.equal(request.run_id, undefined)
  assert.equal(calls, 1)
  await assert.rejects(preview(api([row]), { fetchCases }), /一种/)
  assert.equal(calls, 1)
})

test('invalid or ambiguous batches are rejected before starting any verification', async () => {
  for (const value of [
    api({ total: 3, items: [row] }), api({ cases: [row], next: 'page' }),
    api([row, row]), api([{ ...row, environment_id: 'outside' }]),
    api([{ ...row, expected_results: undefined }]), api([{ ...row, observation: { object: 'X' } }]),
    { ...paste('读取 Y，预期通过'), constraints: ['不要查'] },
    { ...paste('读取 Y，预期通过'), payload: [row] }, { source: source('analysis'), payload: [row] },
    paste('步骤\t预期\t期望\n查询\t可用\t正常'), paste('步骤：1. 查询\n3. 删除\n预期：可见'),
    paste('读取 Y，预期通过\n读取 X，预期通过'), paste('先随便看看'), paste('步骤,预期\n"漏引号,停'),
  ]) await assert.rejects(parseCaseBatch(value), e => e.statusCode === 400 || e.statusCode === 409)
})

test('first read uses the first action only and conservatively defers conditional or ambiguous access', async () => {
  for (const changes of [
    { steps: ['更新 D9 的位置', ...row.steps] }, { steps: ['查看 D9 或 K7 的状态'] },
    { constraints: ['只使用离线记录'] }, { preconditions: ['等到窗口开放'] }, { title: '本次禁查' },
    { steps: [row.steps[0] + '，以本地缓存为唯一来源'] }, { steps: [row.steps[0] + '，以负责人同意为前提'] },
    { steps: [row.steps[0] + '，仅当备份状态为成功时才发请求'] }, { cleanup: ['等待许可'] },
    { title: '勿接触主机' }, { steps: ['参见文档'], expected_results: ['查询 Z5 的值'] },
  ]) assert.equal((await preview(api({ ...row, ...changes }))).first_read.status, 'review', JSON.stringify(changes))
  const ordered = await preview(api({ ...row, steps: ['依次查看 D9 和 K7 的状态'] }))
  assert.equal(ordered.first_read.object, 'D9')
  assert.deepEqual(ordered.steps[0].objects, ['D9', 'K7'])
})

test('workbook preserves 0-3 parameter pairs, stable variant IDs and coverage requirements only', async () => {
  for (const count of [0,1,2,3]) {
    const variants = Array.from({length:count}, (_, i) =>
      ({variant_id:'v.'+i, input:'参数 '+i+'\n补充', expected:'结果 '+i}))
    const coverage_refs = count ? ['U1/R1', { coverage_id:'U2/R2', outcome:'hit' }] : []
    const { request } = await prepareCaseInput(excel({ ...row, projection_id:'stable', display_id:'TC-1', variants, coverage_refs }))
    const target = request.targets[0]
    assert.deepEqual(target.variants || [], variants)
    assert.deepEqual(target.coverage_refs || [], count ? ['U1/R1','U2/R2'] : [])
    assert.equal(Boolean(target.coverage_unlinked), count > 0)
    assert.equal(target.source_run_id, undefined)
  }
})

test('duplicate display IDs survive sorting either sheet and single-sheet deletions fail closed', async () => {
  const { readCaseWorkbook } = await import('../src/live-case-xlsx.js')
  const items = ['A','B'].map((name,i) => ({...row, title:name, display_id:'TC-01',
    projection_id:'u'+i+'/c', steps:['查询 '+name], constraints:['端口 '+name]}))
  const original = buildTestCaseXlsx({details:{test_cases:items}})
  const table = readCaseWorkbook(original)
  const [info] = table.supplementary
  const { zipStore } = await import('../src/export.js')
  const rearrange = (main, appendix) => {
    const entries = []
    for (let pos=0;original.readUInt32LE(pos)===0x04034b50;) {
      const size = original.readUInt32LE(pos+18), start = pos+30+original.readUInt16LE(pos+26)
      const name = original.subarray(pos+30,start).toString()
      let content = original.subarray(start,start+size).toString()
      const rows = name.endsWith('/sheet1.xml') ? [table.headers,...main] :
        name.endsWith('/sheet2.xml') ? [info.headers,...appendix] : null
      if (rows) {
        const xml = rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map(value =>
          '<c t="inlineStr"><is><t>'+value+'</t></is></c>').join('')+'</row>').join('')
        content=content.replace(/<sheetData>[\s\S]*?<\/sheetData>/,'<sheetData>'+xml+'</sheetData>')
      }
      entries.push([name,content])
      pos=start+size
    }
    return prepareCaseInput({source:source('import'),workbook:zipStore(entries)})
  }
  for (const [main, extra] of [[true,false],[false,true],[true,true]]) {
    const {request}=await rearrange(main ? table.rows.toReversed() : table.rows, extra ? info.rows.toReversed() : info.rows)
    for (const target of request.targets) {
      const item=items.find(i => i.projection_id===target.target_key)
      assert.deepEqual(target.steps,item.steps)
      assert.deepEqual(target.constraints,item.constraints)
    }
  }
  await assert.rejects(rearrange(table.rows.slice(1),info.rows), /附表/)
  const legacyMain = table.rows.map(r => ['TC-01',...r.slice(1)])
  const legacyInfo = info.rows.map(r => [...r.slice(0,3),'TC-01',...r.slice(4)])
  await assert.rejects(rearrange(legacyMain,legacyInfo), /重复|无法唯一/)
})
