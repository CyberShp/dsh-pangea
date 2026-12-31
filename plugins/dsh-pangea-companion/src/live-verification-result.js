import { readFile } from 'node:fs/promises'

const posixPath = value => String(value ?? '').replaceAll('\\', '/')

export const LIVE_VERDICT_VALUES = Object.freeze(['confirmed', 'excluded', 'not_triggered', 'blocked'])

export const CASE_RESULT_SCHEMA = 'live-case-result-v1'
export const CASE_RESULT_SCHEMA_EXAMPLE = JSON.stringify({
  schema_version: CASE_RESULT_SCHEMA,
  summary: '总体核验摘要',
  items: [{
    target_key: '<输入中的target_key>', business_outcome: 'met|not_met|inconclusive|not_run',
    observed_behavior: '本次对象与实际结果',
    steps: [{ step_index: 1, observation: '对应原步骤的实际观察', evidence_command_ids: ['cmd-0001'] }],
    coverage: { outcome: 'unverified', observation: '缺少目标分支的独立证据', evidence_command_ids: [] },
    cleanup_verified: false, notes: '未决原因或补充说明',
  }],
})
export const CASE_RESULT_INSTRUCTIONS = [
  '每个 target_key 各提交一项业务结果，不填风险 verdict。按原用例判断 met（满足，包括符合预期的拒绝）、not_met（不满足）、inconclusive（已尝试但触发或证据不足）、not_run（未执行）。',
  '满足或不满足都要记录实际观察并引用本次目标的业务回执，不能仅引用预检、拦截、超时或清理。不同目标不得共用业务证据。未决或未执行可无回执，写明原因。',
  '逐步引用与 case_key 和 step 对应的命令。命令未找到或仅启动后台任务时不能判断业务结果。预期拒绝请引用产品实际回执。复合回执跨步使用时，设备输出需有 steps 数组，每项含 step_index 和对应 observation 原文。',
  'met 需要覆盖全部步骤。回执已证明原步骤不满足预期时判 not_met，即使依赖步骤无法继续。steps 只填实际执行的原用例步骤（step_index 从 1 到原步骤总数），保留原编号、观察和真实回执，跳过原因写在 notes，不得把清理动作写成额外 step_index；主动清理与恢复回读的 command_id 填入该项顶层 evidence_command_ids，并在 notes 和 cleanup_verified 中说明。每个变体单独执行、观察和清理。cleanup_verified 仅在回读核实后填 true。',
  '逐步引用每个对象各时点的回执，宿主自动汇总步骤中的 command_id，无需在顶层重复。设备 JSON 对象或 data 对象中的数值、布尔值和短文本由界面按回执顺序展示。文字简述对象、各阶段增减和判断依据，不重复抄表。非结构化或未展示的关键值仍须写明。',
  '无独立覆盖实录时省略 coverage，有覆盖要求默认未证实（unverified），否则不要求（not_required）。只有独立采集回执逐行给出全部目标的「覆盖编号=次数」时才逐行原样摘录到 coverage.observation，单列其 evidence_command_ids。全部正数才报 hit，可靠观测下全部为零才报 not_hit。不能复用业务回执或自行构造计数。',
].join('\n')

const text = value => typeof value === 'string' ? value.trim() : ''
const evidenceIdsOf = obj => Array.isArray(obj?.evidence_command_ids)
  ? [...new Set(obj.evidence_command_ids.map(text).filter(Boolean))]
  : []

// Worker turns first validate against the gateway's live ID set. CLI submission
// and final acceptance also check the actual receipts from this verification.
function caseReceipts(transcript, verifyId) {
  if (!Array.isArray(transcript)) return null
  const receipts = new Map()
  for (const row of transcript) {
    const id = text(row?.command_id)
    if (!id || (verifyId && row.session_id != null && row.session_id !== verifyId)) continue
    receipts.set(id, receipts.has(id) ? null : row)
  }
  return receipts
}

// Infrastructure errors are independent of the product's own validation or
// rejection codes. A running job still needs a later observation of its work.
function missingObservation(row) {
  if (row.kind === 'bg-start') return '只有后台启动回执，请读取实际业务结果'
  if ((row.kind === 'bg-read' || row.kind === 'bg-stop') &&
      row.exit_code == null && !text(row.stdout) && !text(row.stderr)) return '未取得后台任务的业务回显'
  if ([126, 127].includes(row.exit_code) && (!text(row.stdout) ||
      /(?:command not found|not found|permission denied|cannot execute|找不到命令|未找到命令|无法执行)/i.test(text(row.stderr)))) {
    return '命令不存在或无法执行，请核对执行环境'
  }
  return ''
}

export function isBusinessReceipt(row) {
  if (row.blocked || row.timed_out || row.error || row.source_phase === 'cleanup' || (row.phase && row.phase !== 'worker')) return false
  if (missingObservation(row)) return false
  // A product rejection may be the expected response. Transport failure alone
  // cannot demonstrate a product result.
  return row.success === true || (Number.isInteger(row.exit_code) && row.exit_code >= 0) || row.status_code > 0
    || (row.kind === 'bg-read' && Boolean(text(row.stdout)))
}

// Reusing one receipt needs separate, explicitly numbered observations in
// the device output. A worker's step labels alone cannot establish provenance.
function coversSteps(row, steps) {
  for (const raw of [row.stdout, row.body]) {
    if (!raw) continue
    try {
      const values = (typeof raw === 'string' ? JSON.parse(raw) : raw)?.steps
      if (!Array.isArray(values)) continue
      const byIndex = new Map(values.map(v => [v?.step_index, text(v?.observation)]))
      if (byIndex.size === values.length && steps.every(step => byIndex.get(step.step_index) === step.observation)) return true
    } catch { /* Plain output has no explicit multi-step mapping. */ }
  }
  return false
}

function hasCoverageEvidence(coverage, receipts, businessIds, refs) {
  // Worker drafts only have IDs. Validate counters when the host supplies the transcript.
  if (!receipts) return true
  if (!Array.isArray(refs) || !refs.length) return false
  const pending = new Set(refs.map(ref => text(typeof ref === 'string' ? ref : ref?.coverage_id)))
  const counters = new Map()
  for (const id of coverage.evidence_command_ids) {
    const row = receipts.get(id)
    if (businessIds.includes(id) || !isBusinessReceipt(row) || row.success === false
        || (row.exit_code != null && row.exit_code !== 0) || row.status_code >= 400) return false
    for (const value of [row.stdout, row.stderr, row.body]) {
      for (const line of text(value).split(/\r?\n/)) {
        const counter = /^([^=]+)=(\d+)$/.exec(line.trim())
        if (!counter || !pending.has(counter[1])) continue
        // A selected excerpt cannot override contradictory counters in the cited receipts.
        if ((Number(counter[2]) > 0) !== (coverage.outcome === 'hit')) return false
        counters.set(counter[0], counter[1])
      }
    }
  }
  for (const line of coverage.observation.split(/\r?\n/)) {
    if (!pending.delete(counters.get(line))) return false
  }
  return pending.size === 0
}

function validateCaseItem(item, target, { receipts, validCommandIds, owners, batch }) {
  const key = text(item.target_key)
  const error = message => ({ ok: false, error: `items[${key}] ${message}` })
  let outcome = text(item.business_outcome)
  if (!['met', 'not_met', 'inconclusive', 'not_run'].includes(outcome)) return error('business_outcome 无效')
  const decisive = outcome === 'met' || outcome === 'not_met'
  const observed = text(item.observed_behavior)
  let notes = text(item.notes)
  const steps = []
  if (item.steps != null && !Array.isArray(item.steps)) return error('steps 必须是数组')
  const stepCount = target?.steps?.length || target?.step_pairs?.length
  const seenSteps = new Set()
  for (const step of item.steps ?? []) {
    const index = step?.step_index
    if (!Number.isInteger(index) || index < 1 || (stepCount && index > stepCount) || seenSteps.has(index)) {
      return error(stepCount
        ? `step_index 必须对应原用例步骤（1..${stepCount}）且不能重复；清理步骤不能作为独立 step_index，请将清理回执填入顶层 evidence_command_ids`
        : 'step_index 必须对应原用例的步骤，从 1 开始且不能重复；清理步骤不能作为独立 step_index，请将清理回执填入顶层 evidence_command_ids')
    }
    seenSteps.add(index)
    const observation = text(step.observation)
    const evidence = evidenceIdsOf(step)
    if (!observation || !evidence.length) return error(`步骤 ${index} 需提供 observation 和 evidence_command_ids`)
    steps.push({ step_index: index, observation, evidence_command_ids: evidence })
  }

  const ids = [...new Set([...evidenceIdsOf(item), ...steps.flatMap(step => step.evidence_command_ids)])]
  const required = Boolean(target?.coverage_refs?.length)
  const unlinked = required && target.coverage_unlinked === true
  if (item.coverage != null && (typeof item.coverage !== 'object' || Array.isArray(item.coverage))) {
    return error('coverage 必须是对象')
  }
  const coverage = {
    outcome: item.coverage?.outcome ?? (required ? 'unverified' : 'not_required'),
    observation: text(item.coverage?.observation),
    evidence_command_ids: evidenceIdsOf(item.coverage),
  }
  if (unlinked) {
    coverage.outcome = 'unverified'
    coverage.observation = '外部覆盖点未关联原分析任务，请从原任务执行并核对当次覆盖计数'
    coverage.evidence_command_ids = []
  }
  if (!['hit', 'not_hit', 'unverified', 'not_required'].includes(coverage.outcome)
      || (required && coverage.outcome === 'not_required')) return error('coverage.outcome 与用例覆盖要求不符')
  const measured = ['hit', 'not_hit'].includes(coverage.outcome)
  for (const id of new Set([...ids, ...coverage.evidence_command_ids])) {
    const row = receipts?.get(id)
    if (row === null) return error(`实录中 command_id「${id}」重复`)
    if ((receipts && !row) || (validCommandIds && !validCommandIds.has(id)) || (!receipts && !validCommandIds)) {
      return error(`本次核验不存在 command_id「${id}」`)
    }
    if ((row?.case_key && row.case_key !== key) || (row?.target_key && row.target_key !== key)) {
      return error(`回执「${id}」属于其他目标`)
    }
    if ((!decisive && !measured) || (row && !isBusinessReceipt(row))) continue
    if (owners.has(id)) return error(`不能与「${owners.get(id)}」共用业务回执「${id}」`)
    owners.set(id, key)
  }
  const hasReceipt = list => list.length && (!receipts || list.some(id => isBusinessReceipt(receipts.get(id))))
  if (decisive && receipts) {
    const claims = new Map()
    for (const step of steps) for (const id of step.evidence_command_ids) {
      if (!claims.has(id)) claims.set(id, [])
      claims.get(id).push(step)
    }
    for (const [id, cited] of claims) {
      const row = receipts.get(id)
      const index = row.step ?? row.step_index
      if ((cited.length > 1 || (index != null && index !== cited[0].step_index)) && !coversSteps(row, cited)) {
        return error(`回执「${id}」与引用的步骤不符，请按原步骤引用独立回执`)
      }
    }
    const insufficient = [ids, ...steps.map(step => step.evidence_command_ids)]
      .find(list => list.length && !hasReceipt(list) && list.some(id => missingObservation(receipts.get(id))))
    if (insufficient) {
      outcome = 'inconclusive'
      const id = insufficient.find(id => missingObservation(receipts.get(id)))
      notes = [notes, id + ' · ' + missingObservation(receipts.get(id))].filter(Boolean).join('。')
    } else if (ids.some(id => {
      const row = receipts.get(id)
      return (batch && !row.case_key && !row.target_key) ||
        (stepCount > 1 && claims.has(id) && row.step == null && row.step_index == null && claims.get(id).length === 1)
    })) {
      const hint = '部分回执缺少用例或步骤标记，归属待核实'
      if (!notes.includes(hint)) notes = [notes, hint].filter(Boolean).join('。')
    }
  }
  if (decisive && outcome !== 'inconclusive' && (!hasReceipt(ids) || (!observed && !steps.length))) {
    return error('确认业务结果需提供实际观察和有效业务回执 evidence_command_ids')
  }
  if (outcome === 'met' && stepCount && seenSteps.size !== stepCount) {
    return error('未提供原用例全部步骤的回执，不能确认满足预期')
  }
  if (outcome === 'met' && steps.some(step => !hasReceipt(step.evidence_command_ids))) {
    return error('步骤证据中缺少有效业务回执，不能确认满足预期')
  }
  if (!decisive && !observed && !notes) return error('未决或未执行需在 observed_behavior 或 notes 中说明原因')
  if (measured && !hasCoverageEvidence(coverage, receipts, ids, target?.coverage_refs)) {
    coverage.outcome = 'unverified'
    coverage.observation = '缺少能证实全部目标覆盖结论的独立计数回执'
    coverage.evidence_command_ids = []
  }

  return { ok: true, value: {
    target_key: key, business_outcome: outcome, observed_behavior: observed, evidence_command_ids: ids,
    steps, coverage, cleanup_verified: item.cleanup_verified === true, notes,
  } }
}

// Draft validation deliberately retains zero counters. The confirmation step
// checks the saved transcript and the operator’s review before any pass.
export function validateVerificationResult(result, options = {}) {
  const { mode, targets = [], targetKeys = targets.map(t => t.target_key), validCommandIds = new Set() } = options
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return { ok: false, error: '结果 JSON 必须是对象' }
  }
  if (!Array.isArray(result.items) || result.items.length === 0) {
    return { ok: false, error: '结果 JSON 必须包含非空 items 数组' }
  }
  const isCase = mode === 'case'
  if (isCase && !targetKeys.length) return { ok: false, error: '缺少本次业务核验目标' }
  if (isCase && result.schema_version != null && result.schema_version !== CASE_RESULT_SCHEMA) {
    return { ok: false, error: '不支持的业务核验结果版本' }
  }
  const caseContext = isCase ? {
    batch: targetKeys.length > 1,
    receipts: caseReceipts(options.transcript, options.verifyId),
    validCommandIds: options.validCommandIds,
    owners: new Map(),
  } : null
  const expectedSet = new Set(targetKeys)
  const seen = new Set()
  const normalizedItems = []
  for (const item of result.items) {
    if (!item || typeof item !== 'object') return { ok: false, error: 'items 元素必须是对象' }
    const targetKey = typeof item.target_key === 'string' ? item.target_key.trim() : ''
    if (!targetKey) return { ok: false, error: 'items[].target_key 不能为空' }
    if (expectedSet.size > 0 && !expectedSet.has(targetKey)) {
      return { ok: false, error: `items[].target_key「${targetKey}」不在本次核验目标列表中` }
    }
    if (seen.has(targetKey)) return { ok: false, error: `items[].target_key「${targetKey}」重复` }
    seen.add(targetKey)
    if (isCase) {
      const checked = validateCaseItem(item, targets.find(t => t.target_key === targetKey), caseContext)
      if (!checked.ok) return checked
      normalizedItems.push(checked.value)
      continue
    }
    const verdict = typeof item.verdict === 'string' ? item.verdict.trim() : ''
    if (!LIVE_VERDICT_VALUES.includes(verdict)) {
      return { ok: false, error: `items[${targetKey}].verdict 无效（须为 ${LIVE_VERDICT_VALUES.join(' / ')}）` }
    }
    const hits = typeof item.hits === 'string' ? item.hits.trim() : ''
    const evidenceIds = evidenceIdsOf(item)
    if (verdict !== 'blocked' && evidenceIds.length === 0) {
      return { ok: false, error: `items[${targetKey}] 给出 ${verdict} 结论时必须提供至少一条真实 evidence_command_ids` }
    }
    for (const cmdId of evidenceIds) {
      if (!validCommandIds.has(cmdId)) {
        return { ok: false, error: `items[${targetKey}] 引用了不存在的 command_id「${cmdId}」（必须引用宿主 SSH 网关实际返回的 command_id）` }
      }
    }
    normalizedItems.push({
      target_key: targetKey,
      verdict,
      hits,
      evidence_command_ids: evidenceIds,
      observed_behavior: typeof item.observed_behavior === 'string' ? item.observed_behavior.trim() : '',
      cleanup_verified: item.cleanup_verified === true,
      notes: typeof item.notes === 'string' ? item.notes.trim() : '',
    })
  }
  for (const key of expectedSet) {
    if (!seen.has(key)) return { ok: false, error: `缺少目标「${key}」的核验结论` }
  }
  if (isCase && options.firstObservation?.status === 'applied') {
    const { target_key, command_id } = options.firstObservation
    const step = normalizedItems.find(r => r.target_key === target_key)?.steps.find(s => s.step_index === 1)
    if (!step?.evidence_command_ids.includes(command_id) || normalizedItems.some(r =>
      (r.target_key !== target_key && r.evidence_command_ids.includes(command_id)) ||
      r.steps.some(s => s !== step && s.evidence_command_ids.includes(command_id)) ||
      r.coverage.evidence_command_ids.includes(command_id))) {
      return { ok: false, error: '首读回执 ' + command_id + ' 必须且只能用于首个目标的第 1 步' }
    }
  }
  return {
    ok: true,
    value: {
      ...(isCase ? { schema_version: CASE_RESULT_SCHEMA } : {}),
      summary: typeof result.summary === 'string' ? result.summary.trim() : '',
      items: normalizedItems,
    },
  }
}

function sliceBalancedJsonObject(text, start, budget) {
  let depth = 0
  let inString = false
  let escaped = false
  const limit = Math.min(text.length, start + Math.max(0, budget))
  for (let i = start; i < limit; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      depth += 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 0) return { raw: text.slice(start, i + 1), end: i, steps: i - start + 1 }
    }
  }
  return { raw: null, end: start, steps: limit - start }
}

export function collectJsonCandidates(rawText) {
  const cleaned = String(rawText ?? '').replace(/^\uFEFF/, '').trim()
  if (!cleaned) return { cleaned: '', directError: null, candidates: [] }

  try {
    return {
      cleaned,
      directError: null,
      candidates: [{ value: JSON.parse(cleaned), source: 'direct', index: 0 }],
    }
  } catch (err) {
    const directError = err instanceof Error ? err.message : String(err)
    const byRaw = new Map()
    const pushIfValid = (text, source, index) => {
      const trimmed = String(text ?? '').replace(/^\uFEFF/, '').trim()
      if (!trimmed) return false
      const prev = byRaw.get(trimmed)
      if (prev) {
        if (index > prev.index) prev.index = index
        if (source === 'fence') prev.source = 'fence'
        return true
      }
      try {
        const value = JSON.parse(trimmed)
        byRaw.set(trimmed, { value, source, index })
        return true
      } catch {
        return false
      }
    }

    const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi
    let match
    while ((match = fenceRe.exec(cleaned)) !== null) {
      pushIfValid(match[1], 'fence', match.index)
    }

    let workBudget = 2_000_000
    let pos = 0
    while (pos < cleaned.length && workBudget > 0) {
      const start = cleaned.indexOf('{', pos)
      if (start < 0) break
      const sliced = sliceBalancedJsonObject(cleaned, start, workBudget)
      workBudget -= sliced.steps
      if (sliced.raw && pushIfValid(sliced.raw, 'balanced', start)) {
        pos = sliced.end + 1
      } else {
        pos = start + 1
      }
    }

    const candidates = [...byRaw.values()].sort((a, b) => a.index - b.index)
    return { cleaned, directError, candidates }
  }
}

function selectResultCandidate(rawText, { allowAnyDirectJson = false } = {}) {
  const { cleaned, directError, candidates } = collectJsonCandidates(rawText)
  if (!cleaned) return { cleaned: '', directError: null, found: false, value: null }
  if (candidates.length === 1 && candidates[0].source === 'direct') {
    const val = candidates[0].value
    if (allowAnyDirectJson || (val && typeof val === 'object' && !Array.isArray(val))) {
      return { cleaned, directError: null, found: true, value: val }
    }
    return { cleaned, directError, found: false, value: null }
  }
  const usable = candidates.filter(c =>
    c.source === 'fence'
    || (c.value && typeof c.value === 'object' && !Array.isArray(c.value) && (Array.isArray(c.value.items) || c.index === 0)),
  )
  if (usable.length === 0) return { cleaned, directError, found: false, value: null }
  const withItems = usable.filter(c => c.value && typeof c.value === 'object' && !Array.isArray(c.value) && Array.isArray(c.value.items))
  const chosen = withItems.length > 0 ? withItems[withItems.length - 1] : usable[usable.length - 1]
  if (!allowAnyDirectJson && (!chosen.value || typeof chosen.value !== 'object' || Array.isArray(chosen.value))) {
    return { cleaned, directError, found: false, value: null }
  }
  return { cleaned, directError, found: true, value: chosen.value }
}

export function extractResultCandidateObject(rawText) {
  const res = selectResultCandidate(rawText, { allowAnyDirectJson: false })
  return res.found ? res.value : null
}

export async function readResultJson(outputPath) {
  const displayPath = posixPath(outputPath)
  let rawText
  try {
    rawText = await readFile(outputPath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { ok: false, kind: 'missing', error: `结果文件未生成（worker 未写入 ${displayPath}）` }
    }
    return {
      ok: false,
      kind: 'invalid_json',
      error: `无法读取结果文件（${displayPath}）：${error instanceof Error ? error.message : String(error)}`,
    }
  }

  const { cleaned, directError, found, value } = selectResultCandidate(rawText, { allowAnyDirectJson: true })
  if (!cleaned) {
    return { ok: false, kind: 'missing', error: `结果文件为空（worker 未写入有效内容：${displayPath}）` }
  }
  if (found) {
    return { ok: true, kind: 'ok', value }
  }

  return {
    ok: false,
    kind: 'invalid_json',
    error: `结果文件不是合法 JSON（${displayPath}${directError ? `：${directError}` : ''}）`,
  }
}

function extractTurnText(turnOutcome) {
  if (!turnOutcome) return ''
  if (typeof turnOutcome === 'string') return turnOutcome
  if (typeof turnOutcome.output === 'string') return turnOutcome.output
  if (Array.isArray(turnOutcome.output)) {
    return turnOutcome.output
      .map(item => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && typeof item.text === 'string' && (!item.type || item.type === 'text')) {
          return item.text
        }
        return ''
      })
      .join('')
  }
  if (typeof turnOutcome.text === 'string') return turnOutcome.text
  return ''
}

export function salvageResultFromTurnText(turnOutcome, validateOutput) {
  if (typeof validateOutput !== 'function') return { ok: false }
  const text = extractTurnText(turnOutcome)
  if (!text || !text.trim()) return { ok: false }
  const { candidates } = collectJsonCandidates(text)
  let validationError = ''
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const candidate = candidates[i].value
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue
    const checked = validateOutput(candidate)
    if (checked?.ok) return { ok: true, value: checked.value }
    if (!validationError && ('items' in candidate || 'summary' in candidate)) {
      validationError = checked?.error || ''
    }
  }
  return validationError ? { ok: false, validationError } : { ok: false }
}
