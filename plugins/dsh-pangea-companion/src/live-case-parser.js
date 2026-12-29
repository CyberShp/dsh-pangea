import { caseExecutionRequest } from './live-case-request.js'
import { planCase } from './live-case-plan.js'
import { variantSections } from './export.js'

const fail = message => { throw Object.assign(new Error(message), { statusCode: 400 }) }
const textLimit = 8 * 1024 * 1024
const checkSize = value => {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > textLimit || value.includes('\0')) {
    fail('用例输入须为非空文本，最大 8 MiB')
  }
}
const headings = {
  target_key: ['用例编号', '用例标识', '用例ID', '编号', 'ID', 'case_id', 'case_key', 'test_case_id', 'projection_id'],
  title: ['用例名称', '名称', '标题', '用例标题', 'name', 'case_name'],
  domain: ['业务域', '领域', '模块', '业务模块', 'module'],
  steps: ['步骤', '操作', '操作步骤', '测试步骤', 'step_pairs', 'actions', 'step', 'action'],
  expected_results: ['结果预期', '预期', '预期结果', '期望值', '期望', '期望结果', 'expected', 'expected_result'],
  preconditions: ['前提', '前提条件', '前置', '前置条件', 'precondition'],
  constraints: ['约束', '约束条件', '限制', '注意事项', '执行约束', 'restrictions'],
  cleanup: ['恢复', '清理', '清理动作', '清理动作（环境恢复）', '环境恢复', '恢复步骤', '后置条件', 'teardown'],
  observability: ['观察点', '可观测性', '观察', 'external_observations'],
  verification_goal: ['验证目的', '核验目标', '验证目标', '目的'],
  variants: ['参数组合', '变体'], execution_readiness: ['执行条件', '执行就绪度'],
  test_level: ['类型', '用例类型', 'case_type'],
}
const aliases = new Map()
const fold = name => name.trim().replace(/[\s_-]/g, '').toLowerCase()
for (const [name, names] of Object.entries(headings)) for (const label of [name, ...names]) aliases.set(fold(label), name)

function lines(value, ordered = false) {
  if (Array.isArray(value)) return value
  if (typeof value !== 'string') fail('用例步骤和条件须为文本或列表')
  const items = value.trim().split(/\r?\n/).map(x => x.trim()).filter(Boolean)
  if (!ordered) return items
  const output = []
  const numeric = /^(\d{1,4})(?:\.(?!\d)|[、)）])\s*/
  const numbered = items.some(x => numeric.test(x))
  for (const line of items) {
    const tag = line.match(numeric)
    if (tag) {
      if (Number(tag[1]) !== output.length + 1) fail('步骤编号缺失、重复或乱序')
      output.push(line.slice(tag[0].length))
    } else if (numbered && output.length) output[output.length - 1] += '\n' + line
    else if (numbered) fail('编号步骤前有未归属的内容，请拆分为单独的前置条件')
    else output.push(line.replace(/^[-*]\s+/, ''))
  }
  return output
}

// Decode the labelled sections written by the Companion spreadsheet export.
// A variant or an operation note belongs to the case, never to its last step.
function parseSection(text, name) {
  try { return JSON.parse(text) } catch { fail('附表' + name + '格式错误，请核对原文') }
}

function coverageRefs(text) {
  const refs = text.startsWith('[') ? parseSection(text, '覆盖点') :
    text.split('；').map(part => part.trim().startsWith('{') ? parseSection(part, '覆盖点') : part)
  if (!Array.isArray(refs)) fail('附表覆盖点格式错误')
  return refs.map(ref => {
    const id = typeof ref === 'string' ? ref : ref?.coverage_id
    if (typeof id !== 'string' || !id.trim()) fail('附表覆盖点缺少有效编号')
    return id.trim()
  })
}

// Old workbooks had only the two labelled sections. Pair by label and
// reject ambiguous lines instead of turning each section into a target.
function legacyVariants(inputs, results) {
  function labelled(text) {
    const map = new Map()
    for (const line of text.split(/\r?\n/)) {
      const match = /^([^\s]+)\.\s+(.+)$/.exec(line)
      if (!match || map.has(match[1])) fail('旧表参数组合编号重复或不明确，请核对原文')
      map.set(match[1], match[2])
    }
    return map
  }
  const left = labelled(inputs), right = labelled(results)
  if (left.size !== right.size || [...left.keys()].some(id => !right.has(id))) fail('参数组合与预期编号不符，请核对原文')
  return [...left].map(([id, input]) => ({ ...(!/^\d+$/.test(id) && { variant_id: id }), input, expected: right.get(id) }))
}

function exportedSections(row, info) {
  if (typeof row.steps !== 'string') return
  const conditions = row.constraints ? lines(row.constraints) : []
  const entry = /^(操作入口：[^\n]+)\r?\n\r?\n/.exec(row.steps)
  if (entry) {
    conditions.push(entry[1])
    row.steps = row.steps.slice(entry[0].length)
  }
  const inputs = row.steps.split(/\r?\n\r?\n参数组合：\r?\n/)
  const results = typeof row.expected_results === 'string' ? row.expected_results.split(/\r?\n\r?\n参数组合预期：\r?\n/) : []
  const pairs = info.variants_json && parseSection(info.variants_json, '参数组合')
  if (info.variants_json && (!Array.isArray(pairs) || pairs.some(item =>
    typeof item?.input !== 'string' || typeof item?.expected !== 'string' ||
    (item.variant_id != null && typeof item.variant_id !== 'string')))) fail('附表参数组合格式错误')
  if (inputs.length > 1 || results.length > 1 || pairs?.length) {
    if (row.variants || inputs.length !== 2 || results.length !== 2 || !inputs[1].trim() || !results[1].trim()) fail('参数组合与预期不完整')
    row.steps = inputs[0]
    row.expected_results = results[0]
    if (pairs) {
      const text = variantSections(pairs)
      const equal = (a, b) => a.trim().replaceAll('\r\n', '\n') === b.trim().replaceAll('\r\n', '\n')
      if (!equal(text.inputs, inputs[1]) || !equal(text.results, results[1])) fail('主表和附表参数组合不一致，请核对原文')
      row.variants = pairs
    } else row.variants = legacyVariants(inputs[1], results[1])
  }
  const note = /\r?\n\r?\n(关联操作说明（详见「共用操作说明」）：[^\n]+)$/.exec(row.steps)
  if (note) {
    conditions.push(note[1])
    row.steps = row.steps.slice(0, note.index)
  }
  if (conditions.length) row.constraints = conditions
}

function normalizeRow(raw, index, domain, appendix) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('用例须为对象')
  const row = Object.create(null)
  for (const [key, value] of Object.entries(raw)) {
    const name = aliases.get(fold(key)) || (key === 'observation' ? key : null)
    if (!name) fail('外部用例含未识别的字段，请检查列名和接口字段')
    if (Object.hasOwn(row, name)) fail('重复的用例字段 ' + name)
    if (typeof value === 'string' && !value.trim()) continue
    row[name] = typeof value === 'string' ? value.trim() : value
  }
  if (row.target_key === undefined) row.target_key = 'case-' + (index + 1)
  if (Number.isSafeInteger(row.target_key)) row.target_key = String(row.target_key)
  if (!row.domain && domain) row.domain = domain
  if (Object.hasOwn(row, 'observation')) return row
  if (appendix) exportedSections(row, appendix)
  if (row.steps != null) row.steps = lines(row.steps, true)
  if (row.expected_results != null) {
    const value = row.expected_results
    // An overall expectation may accompany numbered pairs. Do not turn it
    // into another operation or attach it to the last step alone.
    if (typeof value === 'string' && /\n整体预期[：:]/.test(value)) {
      const [paired, ...overall] = value.split(/\n整体预期[：:]/)
      const expected = lines(paired, true)
      if (expected.length !== row.steps?.length || overall.length !== 1 || !overall[0].trim()) fail('整体预期与步骤预期无法对应')
      row.steps = row.steps.map((action, i) => ({ action, expected: expected[i] }))
      row.expected_results = lines(overall[0])
    } else if (appendix && typeof value === 'string' && /^1\. /.test(value)) {
      const expected = lines(value, true)
      if (expected.length !== row.steps?.length) fail('逐步预期与操作数量不同')
      row.steps = row.steps.map((action, i) => ({ action, expected: expected[i] }))
      delete row.expected_results
    } else row.expected_results = lines(value, true)
  }
  for (const name of ['constraints', 'preconditions', 'cleanup', 'observability', 'variants']) {
    if (row[name] != null) row[name] = lines(row[name])
  }
  if (row.steps?.length && row.title == null) {
    const first = row.steps[0]
    row.title = typeof first === 'string' ? first : first?.action
  }
  return row
}

function readTable({ headers, rows, supplementary = [] }, domain) {
  if (!headers?.length || !rows?.length) fail('缺少表头或数据行')
  const columns = headers.map(name => aliases.get(fold(name)))
  if (columns.some(key => !key) || new Set(columns).size !== columns.length) fail('表头存在未知列、空列或重复列')
  const attachments = supplementary.find(s => s.headers.includes('用例身份'))
  if (supplementary.filter(s => s.headers.includes('用例身份')).length > 1) fail('执行条件附表重复')
  if (!attachments && supplementary.length) fail('附表缺少关联用例身份，无法确认操作条件')
  const byLabel = new Map()
  if (attachments) {
    if (attachments.rows.length !== rows.length || new Set(attachments.headers).size !== attachments.headers.length) fail('执行条件附表与用例数量或字段不符')
    for (const values of attachments.rows) {
      const info = Object.fromEntries(attachments.headers.map((h, j) => [h, values[j]?.trim() || '']))
      const label = info['用例ID']
      if (!label || byLabel.has(label)) fail('附表用例编号缺失或重复，无法唯一匹配，请核对后重新导出')
      byLabel.set(label, info)
    }
  }
  const notes = supplementary.find(s => s.headers.includes('操作说明正文'))
  return rows.map((values, index) => {
    if (values.length > headers.length) fail('第 ' + (index + 2) + ' 行超过表头列数')
    const raw = Object.fromEntries(values.map((value, i) => [columns[i], value]))
    const label = raw.target_key?.trim()
    const info = byLabel.get(label)
    if (attachments && !info) fail('执行条件附表与用例标识不符或编号重复')
    byLabel.delete(label)
    const row = normalizeRow(raw, index, domain, info)
    if (info) {
      if (info.coverage_refs) row.coverage_refs = coverageRefs(info.coverage_refs)
      if (info.instrumentation_points || info.record_parse || info.source_record) fail('打桩或待恢复记录请从原分析任务发起')
      if (info['用例身份']) row.target_key = info['用例身份']
      if (info.domain) {
        if (row.domain && row.domain !== info.domain) fail('附表业务域冲突')
        row.domain = info.domain
      }
      if (info.test_level) row.test_level = info.test_level
      if (info.constraints) row.constraints = [...row.constraints || [], info.constraints]
      if ([row.execution_readiness, info.execution_readiness, info.readiness].includes('needs_instrumentation')) {
        fail('需要打桩的用例请从原分析任务发起')
      }
      if (row.execution_readiness && info.execution_readiness && row.execution_readiness !== info.execution_readiness) fail('附表执行条件冲突')
      if (info.execution_readiness || info.readiness) row.execution_readiness = info.execution_readiness || info.readiness
      if (notes && !info.linked_operation_notes && row.constraints?.some(s => /共用操作说明/.test(s))) fail('缺少本用例关联操作说明')
      const carried = Object.entries(info).filter(([key, value]) => value && !['序号', '用例身份', '用例ID', '单元ID',
        'test_level', 'domain', 'constraints', 'execution_readiness', 'readiness', 'variants_json', 'coverage_refs'].includes(key))
      if (carried.length) row.constraints = [...row.constraints || [], ...carried.map(([k, v]) => k + ' · ' + v)]
    }
    return row
  })
}

function delimited(text, delimiter) {
  const table = []
  let row = [], cell = '', quoted = false, closed = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') { cell += '"'; i++ }
      else { quoted = false; closed = true }
      continue
    }
    if (closed && ![delimiter, '\n', '\r'].includes(c)) fail('表格引号位置不正确')
    if (c === '"' && !cell) quoted = true
    else if (c === delimiter || c === '\n' || c === '\r') {
      row.push(cell)
      cell = ''
      closed = false
      if (row.length > 256) fail('表格列数过多')
      if (c !== delimiter) {
        if (row.some(x => x.trim())) table.push(row)
        if (table.length > 10001) fail('用例过多')
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
      }
    } else cell += c
  }
  if (quoted) fail('表格缺少结束引号')
  if (row.length || cell) table.push([...row, cell])
  return { headers: table.shift(), rows: table }
}

function pasted(text, domain) {
  checkSize(text)
  const source = text.replace(/^\uFEFF/, '').replace(/^[\r\n]+/, '')
  if (/^[[{]/.test(source.trimStart())) return jsonCases(source, domain)
  const first = source.split(/\r?\n/, 1)[0]
  if (first.includes('\t') || (first.includes(',') && aliases.has(fold(first.split(',')[0].replaceAll('"', ''))))) {
    return readTable(delimited(source, first.includes('\t') ? '\t' : ','), domain)
  }
  const blocks = source.split(/^[ \t]*---+[ \t]*\r?$/m)
  if (blocks.length > 10000) fail('用例过多')
  return blocks.map((block, index) => {
    const raw = Object.create(null)
    let current, shorthand = false
    for (const line of block.trim().split(/\r?\n/).map(v => v.trim()).filter(Boolean)) {
      const heading = /^([^:：]{1,32})[：:]\s*(.*)$/.exec(line)
      const brief = /^(.+?)[，,。；;]\s*(?:预期|期望|expected\b)\s*[：:]?\s*(.+)$/i.exec(line)
      if (shorthand) fail('多条简写用例请用单独一行 --- 分隔')
      if (!current && brief && !/[:：]/.test(brief[1])) {
        raw.steps = brief[1]
        raw.expected_results = brief[2]
        shorthand = true
      } else if (heading) {
        current = aliases.get(fold(heading[1]))
        if (!current || Object.hasOwn(raw, current)) fail('粘贴内容中存在未知或重复的栏目')
        raw[current] = heading[2]
      } else if (current) raw[current] += '\n' + line
      else fail('无法区分操作和预期，请使用步骤和预期栏目')
    }
    return normalizeRow(raw, index, domain)
  })
}

function jsonCases(value, domain) {
  if (typeof value === 'string') {
    checkSize(value)
    try { value = JSON.parse(value.replace(/^\uFEFF/, '')) } catch { fail('用例 JSON 无效') }
  }
  for (let i = 0; i < 2 && value && !Array.isArray(value); i++) {
    const container = ['cases', 'test_cases', 'data', 'items'].find(key => Object.hasOwn(value, key))
    if (!container) break
    if (Object.keys(value).some(k => k !== container && !['total', 'count'].includes(k))) fail('接口包含其他条件或分页，请先取得完整的用例集')
    const rows = value[container]
    if (['total', 'count'].some(key => value[key] != null && value[key] !== rows?.length)) fail('接口返回的用例数量不完整')
    value = rows
  }
  const rows = Array.isArray(value) ? value : [value]
  if (rows.length > 10000) fail('用例过多')
  return rows.map((row, i) => normalizeRow(row, i, domain))
}

export async function prepareCaseInput(batch = {}, settings = {}) {
  const started = performance.now()
  if (!batch || Object.keys(batch).some(k => !['source', 'cases', 'text', 'workbook', 'payload'].includes(k))) fail('输入含未识别的批次字段')
  const { source, cases, text, workbook, payload } = batch
  if (!source || Object.keys(source).some(k => !['kind', 'id'].includes(k))) fail('来源只能包含类型和标识')
  const { kind, id } = source || {}
  const pull = kind === 'api' && typeof settings.fetchCases === 'function'
  if ([cases, text, workbook, payload, pull ? true : undefined].filter(v => v !== undefined).length !== 1) fail('只能选择一种用例内容来源')
  let rows, sheet
  if (cases !== undefined) rows = cases
  else if (kind === 'import' && workbook !== undefined) {
    const { readCaseWorkbook } = await import('./live-case-xlsx.js')
    const table = readCaseWorkbook(workbook, { sheet: settings.sheet })
    sheet = table.sheet
    rows = readTable(table, settings.domain)
  } else if (kind === 'paste' && text !== undefined) rows = pasted(text, settings.domain)
  else if (kind === 'api' && (payload !== undefined || pull)) {
    if (pull && (typeof id !== 'string' || !id.trim() || id.length > 200 || /[\x00-\x1f\x7f]/.test(id))) fail('接口来源标识无效')
    settings.signal?.throwIfAborted()
    const data = pull ? await settings.fetchCases({ id, signal: settings.signal }) : payload
    settings.signal?.throwIfAborted()
    rows = jsonCases(data, settings.domain)
  } else fail('用例内容与来源不匹配')
  if (!Array.isArray(rows) || rows.length > 10000 || Buffer.byteLength(JSON.stringify(rows)) > textLimit) fail('用例集无效或过大')
  const request = caseExecutionRequest({ source, cases: rows }, settings, Boolean(sheet))
  return { request, sheet, adapter_ms: performance.now() - started }
}

// Expose a preview independent of any execution service, credentials or device.
export async function parseCaseBatch(batch, settings) {
  const started = performance.now()
  const { request, sheet, adapter_ms } = await prepareCaseInput(batch, settings)
  const cases = request.targets.map(planCase)
  const semantic = []
  if (settings?.caseSemantics) {
    // Preparation has no device or Skill dependency. Bound parallel inference
    // and retain original order even when receipts arrive out of order.
    let next = 0
    const worker = async () => {
      while (next < cases.length) {
        const i = next++
        const parsed = await settings.caseSemantics.parse(request.targets[i], {
          dataRoot: settings.dataRoot, signal: settings.signal, plan: cases[i],
        })
        cases[i] = parsed.plan
        semantic[i] = parsed.metrics
      }
    }
    await Promise.all(Array.from({ length: Math.min(cases.length, 2) }, worker))
  }
  return { ...(semantic.length ? { semantic } : {}), schema_version: 1, source: request.case_source, sheet, cases,
    elapsed_ms: performance.now() - started, adapter_ms }
}
