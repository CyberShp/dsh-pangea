import { createHash } from 'node:crypto'

// Only the host supplies settings. Source adapters return data, never a
// workspace path, a model selection, an SSH endpoint or a gateway config.
const externalFields = new Set([
  'target_key', 'title', 'domain', 'test_level', 'preconditions', 'steps', 'expected_results',
  'observability', 'constraints', 'cleanup', 'variants', 'verification_goal', 'execution_readiness',
])
const invalid = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode })
const text = value => typeof value === 'string' && value.trim().length > 0 && !value.includes('\0')
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')

// An optional, fully typed, unconditional read. Do not silently drop a
// constraint, arbitrary prose, or a second step in order to use this format.
function observationCase(row, key) {
  const value = row.observation
  if (Object.keys(row).some(k => !['target_key', 'domain', 'observation'].includes(k)) ||
      !text(row.domain) || !/^[\p{L}][\p{L}\p{N}_-]{0,63}$/u.test(row.domain) ||
      !value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !['object', 'field', 'equals'].includes(k)) ||
      !text(value.object) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value.object) ||
      !text(value.field) || !/^[\p{L}][\p{L}\p{N}_-]{0,63}$/u.test(value.field) ||
      !Number.isFinite(value.equals) || Math.abs(value.equals) > Number.MAX_SAFE_INTEGER) {
    throw invalid('结构化观察仅支持业务域、对象、字段和预期数值。有附加条件请使用完整用例')
  }
  const { object, field, equals } = value
  const target = {
    domain: row.domain, target_key: key, case_key: key, kind: 'case', observation: value,
    title: object + ' · ' + field,
    steps: [{ action: '读取 ' + object + ' 的 ' + field, expected: field + ' 等于 ' + equals }],
    constraints: ['仅限 host，仅读指定对象，字段缺失或回显无效则注明证据不足，不重试。'],
    cleanup: ['只读，无变更。'],
  }
  return { ...target, case_hash: digest(target) }
}

// Do not treat an arbitrary observation property in a legacy host request
// as a validated structured input. Reconstruct and compare the whole target.
export function isTypedObservation(target) {
  const { domain, target_key, observation, content_hash, severity, trigger, external_observation, ...rest } = target
  if (severity || trigger || external_observation) return false
  try {
    const expected = observationCase({ domain, target_key, observation }, target_key)
    const actual = { domain, target_key, observation, ...rest }
    return Object.keys(actual).length === Object.keys(expected).length &&
      Object.entries(expected).every(([key, value]) => JSON.stringify(value) === JSON.stringify(actual[key]))
  } catch { return false }
}

function externalCase(row, key, workbook) {
  if (Object.keys(row).some(k => !externalFields.has(k) && !(workbook && k === 'coverage_refs'))) {
    throw invalid('外部用例含未识别的字段，请先转换为核验用例格式')
  }
  if (/[\x00-\x1F\x7F]/.test(row.target_key) || key.length > 256) throw invalid('外部用例标识无效')
  const validStep = step => text(step) || (text(step?.action) && text(step?.expected) &&
    Object.keys(step).every(k => k === 'action' || k === 'expected'))
  if (!text(row.title) || !Array.from(row.steps).every(validStep)) throw invalid('外部用例需要标题及有效的操作步骤')
  for (const field of ['domain', 'test_level', 'verification_goal', 'execution_readiness']) {
    if (row[field] != null && !text(row[field])) throw invalid('用例属性必须是文本')
  }
  for (const field of ['preconditions', 'expected_results', 'observability', 'constraints', 'cleanup']) {
    const value = row[field]
    if (value != null && !text(value) && !(Array.isArray(value) && Array.from(value).every(text))) {
      throw invalid('用例条件必须是文本或文本列表')
    }
  }
  if (row.steps.some(text) && !row.expected_results?.length) throw invalid('外部用例缺少明确的预期结果')
  const pair = value => workbook && value && typeof value === 'object' &&
    Object.keys(value).every(k => ['input', 'expected', 'variant_id'].includes(k)) &&
    (value.variant_id === undefined || text(value.variant_id)) && text(value.input) && text(value.expected)
  if (row.variants != null && !(Array.isArray(row.variants) && Array.from(row.variants).every(v => text(v) || pair(v)))) {
    throw invalid('外部用例变体须为文本列表或工作簿中的完整输入和预期')
  }
  if (row.coverage_refs != null && !(Array.isArray(row.coverage_refs) && Array.from(row.coverage_refs).every(text))) {
    throw invalid('外部覆盖点必须是编号列表')
  }
  const target = { ...row, target_key: key, case_key: key, kind: 'case' }
  if (row.coverage_refs?.length) target.coverage_unlinked = true
  return { ...target, case_hash: digest(target) }
}

// Analysis targets must already have been resolved from a checked Run by the
// host. The other sources are snapshots and do not borrow any Run or its files.
export function caseExecutionRequest({ source, cases } = {}, settings = {}, workbook = false) {
  const { kind, id } = source || {}
  const analysis = kind === 'analysis'
  if (!['analysis', 'import', 'paste', 'api'].includes(kind) || !text(id) || id.length > 200 ||
      /[\r\n]/.test(id) || (analysis && (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) || id !== settings.run_id))) {
    throw invalid('核验用例来源无效')
  }
  if (!Array.isArray(cases) || !cases.length) throw invalid('请选择至少一条用例')
  const keys = new Set()
  const targets = Array.from(structuredClone(cases), row => {
    if (!text(row?.target_key)) throw invalid('缺少用例标识')
    const key = row.target_key.trim()
    if (keys.has(key)) throw invalid('同批用例的标识不能重复')
    keys.add(key)
    if (!analysis && Object.hasOwn(row, 'observation')) {
      if (/[\x00-\x1F\x7F]/.test(row.target_key) || key.length > 256) throw invalid('外部用例标识无效')
      return observationCase(row, key)
    }
    if (row.execution_readiness === 'needs_instrumentation') {
      throw invalid(`「${row.title}」需要打桩，请使用对应构建复测`, 409)
    }
    if (!Array.isArray(row.steps) || !row.steps.length) throw invalid(`「${row.title}」缺少原始用例步骤`, 409)
    if (!analysis) return externalCase(row, key, kind === 'import' && workbook)
    if (row.source_run_id !== id || !row.case_hash || row.kind !== 'case') throw invalid('分析用例来源不匹配', 409)
    return row
  })
  const { dataRoot, cwd, environment_id, network_selection, provider_id, agent_model,
    learning_model, execution_effort, instructions, task_hints } = settings
  return {
    mode: 'case', dataRoot, cwd, environment_id, network_selection, provider_id, agent_model,
    execution_effort, instructions, task_hints, targets,
    name: targets.length === 1 ? '核验 · ' + targets[0].title : '批量核验 · ' + targets.length + ' 条用例',
    case_source: { kind, id, revision: digest(targets) },
    ...(settings.skill_library_id ? { skill_library_id: settings.skill_library_id, learning_model } : {}),
    ...(analysis ? {
      run_id: id, learning_model, analysis_context: settings.analysis_context,
      tool_reference_files: settings.tool_reference_files, reference_items: settings.reference_items,
    } : {}),
  }
}
