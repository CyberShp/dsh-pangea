// Parse the host's original rows. An excerpt is a locator, never the entire
// proof: a short selection can omit an identifier or reverse the meaning.
import { isDeepStrictEqual } from 'node:util'
import { hitCounts } from './verification-evidence.js'

const present = v => v != null && (typeof v !== 'string' || !['', '{}', '[]'].includes(v.trim()))
  && (typeof v !== 'object' || Object.keys(v).length > 0)
const scalar = v => typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v))
const requestPattern = /请求(?:编号|号|ID)?[ \t]*[:：#=]?[ \t]*([a-zA-Z0-9_][\w.-]*)/gi
const invalidId = '请求编号为空、无效或有歧义，请提供同一笔请求的完整实录。'

function parseObject(text) {
  if (!text.startsWith('{')) return null
  try {
    const parsed = JSON.parse(text, (key, value, context) => {
      // JSON numbers outside the safe range can alias different request IDs.
      if (typeof value !== 'number' || !Number.isInteger(value) || Number.isSafeInteger(value)) return value
      if (context?.source && /^-?\d+$/.test(context.source)) return context.source
      throw new Error('unsafe integer')
    })
    // JSON.parse retains only the last duplicate. Scan the already valid
    // object tokens so that two contradictory IDs cannot become one ID.
    const keys = []
    for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}]/g)) {
      if (token === '{') keys.push(new Set())
      else if (token === '}') keys.pop()
      else if (token.endsWith(':')) {
        const key = JSON.parse(token.slice(0, -1))
        if (keys.at(-1).has(key)) return null
        keys.at(-1).add(key)
      }
    }
    return parsed
  } catch { return null }
}

// Apply an explicit example heading or disclaimer to the whole paragraph,
// even if the reviewer selects just one line. Preserve separate log streams
// and keep metadata on a numbered record local to that record.
const disclaimer = /示例|样例|未执行|未实测/
function evidenceBlocks(text) {
  if (typeof text !== 'string' || !text.trim()) return []
  if (!disclaimer.test(text)) return [text]
  return text.split(/\r?\n[ \t]*\r?\n/).filter(block =>
    !block.split(/\r?\n/).some(line => disclaimer.test(line) && !readRow(line).id))
}

function streams(receipt) {
  return [receipt.stdout, receipt.stderr, receipt.body].map(source =>
    evidenceBlocks(source).flatMap(block =>
      parseObject(block.trim()) ? [block.trim()] : block.split(/\r?\n/).filter(Boolean)))
}

export function linesOf(receipt) {
  return streams(receipt).flat()
}

function labelledExample(fields) {
  return (fields.example != null && ![false, 'false', 0, '0'].includes(fields.example))
    || (typeof fields.note === 'string' && disclaimer.test(fields.note))
}

export function locate(receipt, quote) {
  const selections = new Set()
  if (!quote) return null
  for (const text of [receipt.stdout, receipt.stderr, receipt.body].flatMap(evidenceBlocks)) {
    let offset = text.indexOf(quote)
    if (offset < 0) continue
    if (parseObject(text.trim())) {
      selections.add(text.trim())
      continue
    }
    while (offset >= 0) {
      const first = text.lastIndexOf('\n', offset) + 1
      const end = text.indexOf('\n', offset + quote.length)
      selections.add(text.slice(first, end < 0 ? undefined : end).trim())
      if (end < 0 || selections.size > 1) break
      offset = text.indexOf(quote, end + 1)
    }
  }
  if (selections.size !== 1) return null
  const [excerpt] = selections
  if (excerpt.includes('输出过长，中间已省略')) return null
  return parseObject(excerpt) ? [excerpt] : excerpt.split(/\r?\n/).filter(Boolean)
}

// Restrict normalization to log labels and explicit keys. Do not assign an
// ID from a command name, a machine address or the first number in prose.
export function readRow(line) {
  const raw = line.trim().replace(/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)\s+/, '').replace(/^(?:(?:\[[^\]\n=]+\]|INFO|DEBUG|TRACE)[ \t]+)+/, '')
    .replace(/^\[(request_id\s*=[^\]]+)\]/, '$1 ')
  let fields = parseObject(raw)
  if (!fields && raw.startsWith('{')) return { error: '无法读取完整的 JSON 回执。' }
  if (!fields) {
    fields = Object.create(null)
    let end = 0, mixed = false
    for (const pair of raw.matchAll(/(?:^|[\s,;，；])([\w.-]+)[ \t]*=[ \t]*([^\s,;，；]*)/g)) {
      const [, key, value] = pair
      if (pair.index > end && /[^\s,;，；]/.test(raw.slice(end, pair.index))) mixed = true
      end = pair.index + pair[0].length
      if (Object.hasOwn(fields, key) && fields[key] !== value) return { error: '同一行的实测字段互相矛盾。', ambiguous: true }
      fields[key] = value
    }
    if (fields.request_id !== undefined && (mixed || /[^\s,;，；]/.test(raw.slice(end)))) {
      return { error: '带请求编号的键值记录混有其他描述，无法确认是否为实测结果。' }
    }
  }
  if (Object.hasOwn(fields, 'request_id') && (!scalar(fields.request_id) || !present(fields.request_id))) return { error: invalidId }
  const mentions = raw.startsWith('{') ? [] : [...raw.matchAll(requestPattern)]
  const id = fields.request_id == null ? mentions[0]?.[1] : String(fields.request_id)
  if (fields.request_id != null && mentions.some(m => m[1] !== id)) return { error: invalidId }
  return { raw, fields, id, mentions }
}

function deniesHit(row, point) {
  if (point == null) return false
  if (row.fields.point === point && (row.fields.event === 'skipped' || [false, 'false', 0, '0'].includes(row.fields.hit))) return true
  return row.raw.replace(/\s+/g, '').includes('未进入' + point + '分支')
}

export function readEvent(line, point, trace) {
  const row = readRow(line)
  if (row.error) return row
  const { raw, id, fields, mentions } = row
  if (mentions.some(m => m[1] !== id)) return { error: invalidId }
  if (labelledExample(fields)) return { error: '示例记录不能证明桩点已进入。' }
  if (fields.point != null && fields.point !== point) return { error: '轨迹属于其他桩点。' }
  // hit is an event flag. hits is a cumulative count that may still be zero.
  if (deniesHit(row, point) || (Object.hasOwn(fields, 'hit') && ![true, 'true', '1', 1].includes(fields.hit))) {
    return { error: '实录显示目标桩点未进入或命中标志无效，请核对完整轨迹。' }
  }
  if (trace) {
    const flag = fields.hit === true || fields.hit === 'true'
    const event = ['entered', 'hit', 'triggered'].includes(fields.event)
    // Match the whole predicate in its original clause. An unrelated
    // "not rejected" or an unflushed counter does not negate an entry.
    const clauses = raw.replace(requestPattern, '').split(/[，,。；;]/).map(v => v.replace(/\s+/g, ''))
    const entered = clauses.some(c => c.replace(/^已经进入/, '已进入') === '已进入' + point + '分支' || c === '进入桩点' + point + '执行分支'
      || c === '的' + point + '分支执行轨迹已落盘' || c === point + '分支执行轨迹已落盘')
    if (fields.point != null ? !(flag || event) : !entered) {
      return { error: '轨迹未证实该桩点实际进入。请引用包含 point 和 hit=true 或明确进入事件的原文。' }
    }
  }
  return { ...row, point }
}

// Counters are snapshots, unlike execution events. Only the last sample
// for each (point, request) within one ordered stream can prove a count.
// Different commands and stdout/stderr have no implicit order.
export function matchCounter(receipts, claimed, options) {
  const names = [...claimed.keys()]
  const named = names.every(Boolean)
  const snapshots = new Map()
  for (const receipt of receipts) {
    for (const lines of streams(receipt)) {
      const latest = new Map()
      for (const line of lines) {
        // JSON may spell a key with an escape.
        if (named && !line.trimStart().startsWith('{') && !names.some(name => line.includes(name))) continue
        const observed = hitCounts(line, options)
        for (const [name, count] of claimed) {
          const point = name == null && !observed.has(null) && options.pointIds?.length === 1 ? options.pointIds[0] : name
          if (!observed.has(point)) continue
          const row = readEvent(line, point, false)
          if (row.error) return row
          const key = JSON.stringify([point, row.id])
          latest.set(key, { row, command: receipt.command_id, observed: observed.get(point), count })
        }
      }
      for (const [key, snapshot] of latest) {
        const previous = snapshots.get(key)
        if (previous && previous.observed !== snapshot.observed) return { error: '不同回执的同一桩点计数不一致。' }
        snapshots.set(key, snapshot)
      }
    }
  }
  const matching = [...snapshots.values()].filter(s => s.observed === s.count)
  if (!matching.length) return { error: '已引用的实测回执中找不到对应的桩点与次数。请核对计数或提供独立命中轨迹。' }
  const [hit] = matching
  if (matching.some(s => s.row.id !== hit.row.id || !same(s.row.fields.expected, hit.row.fields.expected))) {
    return { error: '命中计数对应多笔请求，请引用携带唯一请求编号的独立命中轨迹。' }
  }
  return hit
}

function same(a, b) {
  if (scalar(a) && scalar(b)) return String(a) === String(b)
  return isDeepStrictEqual(a, b)
}

// Only read explicit request/value assertions in the frozen plan. Instructions,
// failure examples and unrelated numbers are not expected return values.
function planValues(target, instructions) {
  const values = new Map()
  const add = (id, expected) => {
    if (scalar(id) && present(id) && present(expected)) {
      const key = String(id)
      values.set(key, values.has(key) && !same(values.get(key), expected) ? null : expected)
    }
  }
  const collect = value => {
    if (Array.isArray(value)) return value.forEach(collect)
    if (value && typeof value === 'object') return add(value.request_id, value.expected)
    if (typeof value !== 'string') return
    for (const line of evidenceBlocks(value).flatMap(block => block.split(/\r?\n/))) {
      if (disclaimer.test(line)) continue
      const row = readRow(line)
      if (row.fields && (line.trim().startsWith('{') || /^(?:request_id|expected)\s*=/.test(line.trim()))) {
        add(row.fields.request_id, row.fields.expected)
      }
      for (const m of line.matchAll(/(?:^|[，,。；;])\s*(?:下一笔)?请求\s*([\w.-]+)\s*应返回\s*([\w.-]+)(?=\s*(?:[，,。；;]|$))/g)) add(m[1], m[2])
    }
  }
  const steps = target?.step_pairs?.length ? target.step_pairs : target?.steps
  const pairs = Array.isArray(steps) ? steps : []
  const assertions = pairs.filter(s => s && Object.hasOwn(s, 'request_returns'))
  let declaredCount = 0
  if (assertions.length) {
    // A structured case names its own requests. Do not mine prose (including
    // examples from other steps or retries) for more candidate values.
    const literal = v => typeof v === 'string' && present(v) && v === v.trim()
    for (const step of assertions) {
      const rows = step.request_returns
      if (!Array.isArray(rows) || !rows.length) return { error: '步骤中的逐笔返回为空或格式不明，请核对用例。' }
      for (const row of rows) {
        const { request_id, expected, wrong_examples = [] } = row ?? {}
        if (!literal(request_id) || !literal(expected) || !Array.isArray(wrong_examples)
            || !wrong_examples.every(literal) || wrong_examples.includes(expected)) {
          return { error: '逐笔预期缺失或与错误示例冲突，请核对用例。' }
        }
        add(request_id, expected)
      }
    }
    declaredCount = values.size
    // Only a separately declared whole reference can contradict the plan.
    // Ignore prose and multiline examples in the overall description.
    for (const ref of [target?.expected_results].flat()) {
      if (typeof ref !== 'string') collect(ref)
      else {
        const row = readRow(ref)
        if (row.fields && (ref.trim().startsWith('{') || /^(?:request_id|expected)=/.test(ref.trim()))) {
          add(row.fields.request_id, row.fields.expected)
        }
      }
    }
  } else {
    collect(target?.expected_results)
    for (const step of pairs) collect(step?.expected)
  }
  // When the author explicitly left the basis unresolved, an operator
  // entry can contradict a preset, but cannot establish it on its own.
  const unresolved = target?.execution_readiness === 'unknown'
  const registrationOnly = new Set()
  // An optional, single-target pre-run reference uses its own entire line.
  // Do not extract values out of free-form operating instructions.
  for (const line of evidenceBlocks(instructions).flatMap(block => block.split(/\r?\n/))) {
    const pair = /^\s*request_id=(\S+)\s+expected=(\S+)\s*$/.exec(line)
    if (!pair) continue
    if (unresolved && !values.has(pair[1])) registrationOnly.add(pair[1])
    add(pair[1], pair[2])
  }
  if (declaredCount && values.size !== declaredCount) {
    return { error: '核验前登记的编号超出用例逐笔预期，请核对原始请求范围。' }
  }
  if (assertions.length && [...values.values()].includes(null)) {
    return { error: '同一请求的逐笔预期与其他步骤或核验前登记的值冲突。' }
  }
  const structured = assertions.length > 0
  const hasAssertions = structured || unresolved || pairs.some(s => present(s?.expected)) || present(target?.expected_results)
  const explicitStates = pairs.some(step => step && Object.hasOwn(step, 'request_states'))
  const timing = explicitStates ? checkpoints(pairs) : {}
  if (timing.error) return timing
  if (explicitStates && !structured) return { error: '只声明了等待或取消状态，缺少可核对的逐笔完成预期。' }
  return { values, structured, hasAssertions, registrationOnly, pairs, ...timing }
}

// A terminal value alone cannot establish *when* a request finished. Only
// explicit checkpoints opt in. Never infer temporal constraints from prose.
function checkpoints(steps) {
  const schedule = new Map()
  const add = (id, step, status) => {
    if (!schedule.has(id)) schedule.set(id, [])
    schedule.get(id).push({ step, status })
  }
  for (const [i, step] of steps.entries()) {
    if (step && Object.hasOwn(step, 'request_states')) {
      if (!Array.isArray(step.request_states) || !step.request_states.length) return { error: '逐笔状态为空或格式不明。' }
      for (const row of step.request_states) {
        const { request_id: id, status } = row || {}
        if (typeof id !== 'string' || !present(id) || id !== id.trim() || !['pending', 'cancelled'].includes(status)) {
          return { error: '等待或取消状态需写明有效请求编号和状态。' }
        }
        add(id, i + 1, status)
      }
    }
    for (const row of step?.request_returns || []) add(row.request_id, i + 1, 'completed')
  }
  return { schedule }
}

function ordinal(value) {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function checkTimeline(schedule, sources, selected, parse) {
  // stdout, stderr and the body have no common clock. An ordered copy of
  // part of the same log is fine. Never stitch fragments into a new timeline.
  const groups = []
  let rows = []
  for (const lines of sources) {
    const group = []
    for (const line of lines) {
      const row = parse(line)
      if (line.includes('输出过长，中间已省略') || (row.error && /request_id|["']?seq["']?\s*[:=]/.test(line))) {
        return { error: '时序实录被截断或含有无法辨认的请求，请重新采集完整输出。' }
      }
      const f = row.fields
      if (schedule.has(row.id) && (f.status != null || f.state != null || f.actual !== undefined
          || f.has_value !== undefined || f.operation === 'query')) group.push(row)
    }
    groups.push(group)
    if (group.length > rows.length) rows = group
  }
  const positions = new Map(rows.map((row, i) => [row.raw, i]))
  for (const group of [...groups, selected]) {
    let last = -1
    for (const row of group) {
      const index = positions.get(row.raw)
      if (index == null || index <= last) {
        return { error: '请从同一命令的同一输出中按顺序引用逐笔时序实录，不能拼接不同来源或自由文本。' }
      }
      last = index
    }
  }
  let seq = 0, step = 0
  const previous = new Map()
  for (const row of rows) {
    const { fields: f, id } = row
    const status = f.status
    if (ordinal(f.seq) <= seq || !ordinal(f.step) || Number(f.step) < step || f.request_id == null
        || labelledExample(f) || (f.state != null && f.state !== status)
        || !['pending', 'cancelled', 'completed'].includes(status)) {
      return { error: '请提供按实测顺序记录的 seq、步骤号 step、请求编号和状态，不能倒序、重复编号或引用示例。' }
    }
    seq = Number(f.seq)
    step = Number(f.step)
    const done = status === 'completed'
    if (done ? !present(f.actual) || (Object.hasOwn(f, 'has_value') && ![true, 'true'].includes(f.has_value))
      : f.actual != null || ![false, 'false'].includes(f.has_value)) {
      return { error: '请求 ' + id + ' 的状态与返回内容不符。等待或取消需 has_value=false，完成需实际返回。' }
    }
    const pending = schedule.get(id)
    const next = pending[0]
    const last = previous.get(id)
    if ((last && last !== 'pending' && last !== status) || (next && step > next.step)) {
      return { error: '请求 ' + id + ' 缺少中间状态，或已完成、已取消的请求再次改变状态。' }
    }
    if (next && next.step === step && next.status === status) pending.shift()
    else if (status !== last && !(status === 'pending' && next)) {
      return { error: '请求 ' + id + ' 在第 ' + step + ' 步的状态与预期不符，请检查提前完成或取消。' }
    }
    previous.set(id, status)
  }
  for (const [id, [next]] of schedule) {
    if (next) return { error: '缺少请求 ' + id + ' 在第 ' + next.step + ' 步的实测状态 ' + next.status + '。' }
  }
  // Some devices explicitly serialize an empty optional as JSON null.
  // Only rows proven to be no-value observations can use that convention.
  const empty = new Set(rows.filter(row => row.fields.actual === null).map(row => row.raw))
  return { timeline: rows.map(row => row.raw), previous, empty }
}

function observationError(row, rejected) {
  const { fields: f, raw } = row
  if (Number(f.sampled) === 0) return '本次没有有效业务采样。'
  if (Number(f.issued) === 0) return '本次未下发业务。'
  if (!rejected && Number(f.completed) === 0) return '观测窗口没有业务完成。'
  if (Number(f.checksum_errors) > 0) return '业务数据校验出现错误。'
  if (Number(f.recovered) === 0) return '恢复观测与确认结论不符。'
  if (/(?:校验|读数据|内容|结果)(?:不一致|不符|错误|失败)|未与(?:原)?(?:预置(?:结果|内容)|基线)一致|未采集[^，。]*样本|未下发业务|完成\s*0\s*笔/.test(raw)) {
    return '实录中存在业务异常或缺少观测，请核对完整结果。'
  }
  return ''
}

function reportsMatch(text) {
  // A positive comparison is a predicate, not a substring of a negation.
  return text.split(/[，。；,;]/).some(part => {
    const clause = part.trim()
    return /^(?:的?(?:读取?数据|返回(?:结果|内容)|内容)|恢复后|均)?与(?:原)?(?:预置(?:内容|结果)|基线)(?:一致|相同)$/.test(clause)
      || /^(?:内容)?(?:逐块)?校验(?:正确|相同|一致|无误)$/.test(clause)
      || /^(?:readback|checksums?) matched$/i.test(clause)
  })
}

// Consume "expected return" before looking for an actual return. A second
// return for the same request must agree with the first one.
function textResult(id, text, fields) {
  const result = { id, text, expected: fields?.expected, actual: fields?.actual }
  // Account for the whole sentence, including qualifiers before and after a
  // return. Unknown prose can describe a sample or a pending observation.
  let unexplained = false
  for (const part of text.split(/[，,。；;]/)) {
    const clause = part.trim()
    const m = /^(预期(?:返回)?|(?:实际)?返回)\s*[:：]?\s*(?:“([^”]+)”|([\w.-]+))$/.exec(clause)
    if (!m) {
      // A number inside a question, a denial or a prediction isn't an
      // observation. A later unqualified return also cannot be ignored.
      if (/(?:返回|预期)\s*[:：]?\s*[“\w.-]/.test(clause)) result.conflict = true
      if (fields && /^(?:(?:actual|expected|status)=[^\s,;，；]+(?:\s+|$))+$/.test(clause)) continue
      if (clause && !reportsMatch(clause) && !['已完成', '核对结果与预期一致'].includes(clause)) unexplained = true
      continue
    }
    const value = m[2] ?? m[3]
    const key = m[1].startsWith('预期') ? 'expected' : 'actual'
    if (result[key] !== undefined && !same(result[key], value)) result.conflict = true
    result[key] = value
  }
  if (unexplained && result.actual !== undefined) result.conflict = true
  return result
}

function results(row) {
  const { raw, fields, id, mentions } = row
  if (!mentions.length) return [{ id, expected: fields.expected, actual: fields.actual, text: raw }]
  const prefix = raw.slice(0, mentions[0].index).trim()
  return mentions.map((m, i) => {
    let text = raw.slice(m.index + m[0].length, mentions[i + 1]?.index)
    // Adjacent labelled requests can share a line, e.g. "B 请求 …，C 请求 …".
    if (mentions[i + 1]) text = text.replace(/([，,。；;])\s*[A-Z]\s+$/, '$1')
    const result = textResult(m[1], text, mentions.length === 1 ? fields : null)
    if (prefix && !/^[A-Z]$/.test(prefix) && result.actual !== undefined) result.conflict = true
    return result
  })
}

function isAggregate(row) {
  const { completed, checksum_errors } = row.fields
  if (Number(completed) > 0 && Number(checksum_errors) === 0) return true
  return /(?:^|[，,。;；])(?:恢复后)?(?:主机)?完成\s*[1-9]\d*\s*笔读/.test(row.raw) && reportsMatch(row.raw)
}

function compareResult(result, row, plan, trigger, options) {
  const { id, expected, actual, text } = result
  const planned = plan.values.has(id)
  const fromHit = id === trigger.id && trigger.fields.expected !== undefined && trigger.fields.actual === undefined
  if (plan.registrationOnly.has(id) && !fromHit) {
    return { error: '请求 ' + id + ' 的依据待核实。请引用独立的命中预置值，仅凭核验前登记无法确认。' }
  }
  const reference = planned ? plan.values.get(id) : fromHit ? trigger.fields.expected : expected
  const compared = planned || fromHit || expected !== undefined || actual !== undefined
  const checked = reportsMatch(text) || (row.mentions.length > 1 && /均与预置结果一致[。.]?$/.test(row.raw))
  if (result.conflict) return { error: '实测条目含有歧义或相互矛盾的返回记录，请核对完整原文。' }
  if (compared) {
    const { state, status } = row.fields
    if (actual !== undefined && (labelledExample(row.fields) || [status, state].some(value =>
      value != null && (!scalar(value) || !/^(?:completed|success|ok|done|200)$/i.test(String(value)))))) {
      return { error: '回执状态未证实业务已完成，请核对实际返回。' }
    }
    if (!present(actual) || (!present(reference) && (planned || fromHit || expected !== undefined || !checked))) {
      return { error: '请求缺少可核对的预期或实际返回内容。' }
    }
    if (id != null && plan.hasAssertions && !planned && !fromHit) {
      return { error: '步骤预期无法唯一配对。请提供带预置值的命中实录，或在核验前登记请求编号与预期返回。' }
    }
    if ((expected !== undefined && !isDeepStrictEqual(expected, actual))
      || (present(reference) && !same(reference, actual))
      || (fromHit && !same(trigger.fields.expected, actual))) {
      const subject = id == null ? '同一请求的' : '请求 ' + id + ' 的'
      return { error: subject + '实测返回与预期不同，不能排除风险。' }
    }
  } else if (!isAggregate(row) && !checked && !(options.rejected && /按预期拒绝|预期错误码/.test(text))
      && !(options.manual && id == null)) {
    return { error: '缺少可核对的业务结果。请引用实测与预期、校验结论或有效的完成统计。' }
  }
  const fromTarget = planned && !plan.registrationOnly.has(id)
  return { actual, source: fromTarget ? 'target' : fromHit ? 'hit' : expected !== undefined ? 'receipt' : 'observation' }
}

export function checkResults(trigger, selected, all, target, options = {}) {
  const plan = planValues(target, options.instructions || '')
  if (plan.error) return plan
  const bound = trigger.id
  const stateHit = !plan.values.has(bound) && plan.schedule?.get(bound)?.at(-1)?.status === 'cancelled'
  if (plan.values.size && !plan.values.has(bound) && !stateHit) return { error: '命中请求编号与用例预先指定的请求不符。' }
  // Draft and operator fields can contradict a receipt, but cannot supply
  // a missing ID or return. Ignore incidental mentions in unstructured notes.
  if (options.hits && /request_id|请求/.test(options.hits)) {
    const claim = readRow(options.hits)
    if (claim.error || (claim.id != null && claim.id !== bound)) {
      return { error: '所填命中次数的请求编号与命中实录不一致。' }
    }
  }
  const cache = new Map()
  const parse = line => {
    if (!cache.has(line)) cache.set(line, readRow(line))
    return cache.get(line)
  }
  let rows = selected.map(parse)
  const invalid = rows.find(r => r.error)
  if (invalid) return invalid
  let timing = {}
  // A legacy receipt has no clock. If a device supplies an ordered log,
  // honor each explicit return step, including a later recheck of the same ID.
  const sources = plan.structured && options.business ? streams(options.business) : [selected]
  const numbered = line => {
    const { id, fields } = parse(line)
    return plan.values.has(id) && fields.seq != null && fields.step != null && fields.status != null
  }
  if (!plan.schedule && plan.structured && sources.some(lines => lines.some(numbered))) {
    plan.schedule = checkpoints(plan.pairs).schedule
  }
  if (plan.schedule) {
    timing = checkTimeline(plan.schedule, sources, rows, parse)
    if (timing.error) return timing
    rows = rows.filter(row => row.fields.status === 'completed')
  }
  const chosen = rows.flatMap(results)
  const ids = new Set(chosen.map(v => v.id).filter(id => id != null))
  if (plan.structured && [...ids].some(id => !plan.values.has(id))) {
    return { error: '所选回执含有用例未指定的请求编号，请仅引用本例的逐笔返回。' }
  }
  const observations = [...new Set(all)].map(parse)
  const unnumberedCheck = !plan.values.size && chosen.every(v => v.actual === undefined && v.expected === undefined)
  // A count can support a separate aggregate measurement, not a named
  // response. Store the former as an aggregate, never as proof of that ID.
  const aggregate = bound == null && unnumberedCheck && ids.size <= 1
    && rows.every(r => r.fields.request_id == null && isAggregate(r))
  const local = options.sameCommand && unnumberedCheck && ids.size <= 1
    && new Set(observations.flatMap(r => r.error ? [] : results(r).map(v => v.id)).filter(Boolean)).size === 1
  if (!stateHit && !aggregate && !local && (bound == null ? ids.size : !ids.has(bound))) {
    return { error: '命中与业务回执的请求编号不一致或只有一端有编号。请引用同一笔请求。' }
  }
  if (ids.size && chosen.some(v => !v.id)) return { error: invalidId }
  const required = new Set([...plan.values.keys(), ...ids])
  if (bound != null && !stateHit) required.add(bound)
  const comparisons = new Map()
  const evaluate = (row, extra) => {
    const problem = observationError(row, options.rejected)
    for (const item of results(row)) {
      if (extra && (!required.has(item.id) || !comparisons.has(item.id))) continue
      if (problem) return { error: problem }
      if (extra && (item.actual === undefined || timing.empty?.has(row.raw))) {
        if (item.expected !== undefined && comparisons.has(item.id) && !same(item.expected, comparisons.get(item.id).actual)) {
          return { error: '同一请求的预置值与实测内容冲突。' }
        }
        continue
      }
      const result = compareResult(item, row, plan, trigger, options)
      if (result.error) return result
      if (comparisons.has(item.id) && !same(comparisons.get(item.id).actual, result.actual)) {
        return { error: '同一请求有不一致的返回内容。' }
      }
      comparisons.set(item.id ?? (local ? bound : undefined), result)
    }
  }
  for (const row of rows) {
    const problem = evaluate(row, false)
    if (problem) return problem
  }
  // An incidental line in another command is never a selected business
  // result. Check for contradictions before reporting any verified subset.
  const missing = [...required].filter(id => !comparisons.has(id))
  // Within the cited receipts a partial quote cannot hide another return
  // for this request. Unrelated requests and other points are independent.
  for (const row of observations) {
    if (row.ambiguous) return row
    if (row.error) continue
    if (timing.previous?.get(row.id) === 'cancelled' && row.fields.actual != null) {
      return { error: '已取消的请求仍出现业务返回，请核对同一请求的原始实录。' }
    }
    if (row.id === bound && deniesHit(row, trigger.point)) {
      return { error: '同一请求的命中轨迹相互矛盾。' }
    }
    if (!required.size || (row.mentions.length <= 1 && !required.has(row.id))) continue
    const problem = evaluate(row, true)
    if (problem) return problem
  }
  if (options.note && /request_id|请求/.test(options.note)) {
    for (const line of options.note.split(/\r?\n/)) {
      const row = parse(line)
      if (row.error) return row
      if (timing.empty?.has(row.raw)) continue
      for (const claim of results(row)) {
        if (claim.id == null || claim.actual === undefined) continue
        const proof = comparisons.get(claim.id)
        // A copied log may include neighbouring requests alongside the
        // selected one. An isolated claim about a different ID is not a match.
        if (!proof && all.includes(line) && selected.some(s => options.note.includes(s))) continue
        if (!proof || !same(proof.actual, claim.actual) || claim.conflict
            || (claim.expected !== undefined && !same(claim.expected, claim.actual))) {
          return { error: '观察现象中填写的请求或返回内容与所选业务回执不一致。' }
        }
      }
    }
  }
  const checks = [...comparisons].map(([id, { source }]) => ({ request_id: aggregate ? null : id ?? null, source }))
  if (missing.length) {
    const verified = checks.map(c => c.request_id).join('、')
    return { error: '尚有用例预先指定的请求缺少实际返回。缺少 ' + missing.join('、') + (verified ? '，已核对 ' + verified : ''), checks, missing }
  }
  if (stateHit) checks.push({ request_id: bound, source: 'cancelled' })
  return timing.timeline ? { checks, timeline: timing.timeline } : { checks }
}
