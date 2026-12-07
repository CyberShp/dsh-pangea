import { readFile } from 'node:fs/promises'

const posixPath = value => String(value ?? '').replaceAll('\\', '/')

export const LIVE_VERDICT_VALUES = Object.freeze(['confirmed', 'excluded', 'not_triggered', 'blocked'])

const NON_HIT_METADATA_KEYS = new Set([
  'retry', 'retries', 'attempt', 'attempts', 'duration', 'duration_ms', 'elapsed', 'elapsed_ms',
  'timeout', 'timeout_ms', 'exit', 'exit_code', 'status', 'status_code', 'code', 'pid', 'port',
  'ms', 'sec', 'secs', 'seconds', 'rc', 'errno',
])

export function hasPositiveHitCount(hits, { pointIds = [] } = {}) {
  const text = String(hits ?? '').trim()
  if (!text) return false
  const allowedIds = new Set(
    (Array.isArray(pointIds) ? pointIds : [])
      .map(v => String(v || '').trim().toLowerCase())
      .filter(Boolean),
  )
  const kvRegex = /([A-Za-z0-9._-]+)\s*[:=]\s*(\d+)/g
  let matchedAnyKv = false
  let match
  while ((match = kvRegex.exec(text)) !== null) {
    matchedAnyKv = true
    const key = match[1].toLowerCase()
    const count = Number(match[2])
    if (NON_HIT_METADATA_KEYS.has(key)) continue
    if (allowedIds.size > 0 && !allowedIds.has(key) && key !== 'hit' && key !== 'hits') continue
    if (count > 0) return true
  }
  if (matchedAnyKv) return false
  return /^\d+$/.test(text) && Number(text) > 0
}

export function validateVerificationResult(result, { targetKeys = [], validCommandIds = new Set(), requireNonZeroHits = false, pointIdsByTarget = null } = {}) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return { ok: false, error: '结果 JSON 必须是对象' }
  }
  if (!Array.isArray(result.items) || result.items.length === 0) {
    return { ok: false, error: '结果 JSON 必须包含非空 items 数组' }
  }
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
    const verdict = typeof item.verdict === 'string' ? item.verdict.trim() : ''
    if (!LIVE_VERDICT_VALUES.includes(verdict)) {
      return { ok: false, error: `items[${targetKey}].verdict 无效（须为 ${LIVE_VERDICT_VALUES.join(' / ')}）` }
    }
    const hits = typeof item.hits === 'string' ? item.hits.trim() : ''
    const evidenceIds = Array.isArray(item.evidence_command_ids)
      ? [...new Set(item.evidence_command_ids.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean))]
      : []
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
  return {
    ok: true,
    value: {
      summary: typeof result.summary === 'string' ? result.summary.trim() : '',
      items: normalizedItems,
      ...(Array.isArray(result.card_feedback) && result.card_feedback.length ? { card_feedback: result.card_feedback } : {}),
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
