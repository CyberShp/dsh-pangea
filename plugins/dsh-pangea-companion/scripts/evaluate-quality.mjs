// Offline review of saved Runs. No generator, automatic verdicts, or writes.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { summarizeRun } from '../src/reader.js'
import { caseIdentity } from '../src/case-review-projection.js'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ratio = (n, d) => d ? n / d : null
const factors = ['executor', 'model', 'rules', 'knowledge']
const requireValid = (condition, message) => { if (!condition) throw new Error(message) }
const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)
function unique(values, label, valid = id) {
  requireValid(Array.isArray(values) && values.every(valid) && new Set(values).size === values.length, label + ' 缺失、无效或重复')
  return values
}

// Hash the frozen input files, never a working checkout or a path supplied by a review.
export async function sourceDigest(root, supplemental = []) {
  const files = []
  async function visit(dir, prefix) {
    requireValid((await lstat(dir)).isDirectory(), '冻结源码目录无效')
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name), key = prefix + entry.name
      if (entry.isDirectory()) await visit(file, key + '/')
      else {
        requireValid(entry.isFile(), '冻结源码包含非普通文件')
        const hash = createHash('sha256')
        for await (const chunk of createReadStream(file)) hash.update(chunk)
        files.push([key, hash.digest('hex')])
      }
    }
  }
  await visit(root, '')
  requireValid(files.length, '冻结源码为空')
  const actual = new Map(files)
  for (const item of supplemental) {
    const file = item.repo_id + '/' + item.path.replaceAll('\\', '/')
    requireValid(actual.has(file) && actual.get(file) === item.sha256, '补充源码与冻结摘要不一致')
  }
  return digest(files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
}

export async function prepare(directory) {
  const root = path.resolve(directory), runId = path.basename(root), parent = path.dirname(root)
  requireValid(path.basename(parent) === 'runs' && id(runId), '需要指向数据目录下的 runs/<Run ID>')
  const run = await summarizeRun(path.dirname(parent), runId, { includeDetails: true })
  requireValid(run.run_id === runId && run.lifecycle_status === 'complete' && !run.partial_delivery &&
    run.publication?.state === 'final' && run.report_available && run.source_snapshot?.status === 'manifest_verified',
  '仅评测已正式交付、冻结源码可读取的完整 Run')
  const health = run.reader_health
  for (const field of ['risks', 'test_cases']) {
    requireValid(health?.collection_status?.[field] === 'readable' ||
      (field === 'risks' && health?.collection_status?.risks === 'not_applicable'), field + ' 不可读取')
    requireValid(health.count_checks?.[field]?.status !== 'mismatch', field + ' 与报告数量不一致')
  }
  const { risks, test_cases: cases } = run.details
  const recordId = value => typeof value === 'string' && value.trim().length > 0
  const riskIds = unique(risks.map(item => item.projection_id || item.risk_id), '风险编号', recordId)
  const caseIds = unique(cases.map(caseIdentity), '用例编号', recordId)
  return {
    schema: 'pangea-review-v1', run_id: runId,
    source_sha256: await sourceDigest(path.join(root, 'inputs', 'source'), run.source_snapshot.supplemental_files),
    task_sha256: digest([run.analysis_settings, run.target, run.repository, run.source_snapshot.requested_scope]),
    records_sha256: digest([run.accepted_revisions, risks, cases]),
    risk_applicable: health.collection_status.risks === 'readable',
    reviewer: null, configuration: { executor: null, model: null, rules: null, knowledge: null },
    risks: riskIds.map(id => ({ id, verdict: 'unreviewed', issue_id: null })),
    cases: caseIds.map(id => ({ id, execution: 'unreviewed', adoption: 'unreviewed', multi_object: 'unreviewed', branches: [] })),
    usage: { model_calls: null, retries: null, elapsed_ms: null, bill: null },
  }
}

function checkedUsage(usage) {
  const { model_calls, retries, elapsed_ms, bill } = usage ?? {}
  for (const count of [model_calls, retries, elapsed_ms]) {
    requireValid(count === null || (Number.isSafeInteger(count) && count >= 0), '调用数、重试和毫秒耗时必须是非负整数或 null')
  }
  requireValid(bill === null || (Number.isFinite(bill?.amount) && bill.amount >= 0 &&
    typeof bill.currency === 'string' && /^[A-Z]{3}$/.test(bill.currency)), '账单必须包含非负金额和三位币种，缺少账单请填 null')
  return { model_calls, retries, elapsed_ms, bill: bill && { currency: bill.currency, amount: bill.amount } }
}

function checkedRows(rows, expected, field) {
  const expectedIds = new Set(expected.map(item => item.id))
  requireValid(Array.isArray(rows) && rows.length === expectedIds.size, field + ' 标注数量不匹配')
  unique(rows.map(row => row?.id), field + ' 标注编号', value => expectedIds.has(value))
  return rows
}

// Evaluate only the reviewer's explicit verdicts. Execution can require unrelated edits.
function objectCounts() {
  return { correct: 0, incorrect: 0, unknown: 0, not_applicable: 0, unreviewed: 0 }
}

function objectSummary(counts) {
  const { correct, incorrect, unknown, unreviewed } = counts
  return { ...counts, correct_rate: unknown || unreviewed ? null : ratio(correct, correct + incorrect) }
}

function pooledObjects(scores) {
  const counts = objectCounts()
  for (const { cases } of scores) {
    if (!cases.multi_object) return null // Legacy scores have no verdicts.
    let total = 0
    for (const key of Object.keys(counts)) {
      const n = cases.multi_object[key]
      requireValid(Number.isSafeInteger(n) && n >= 0, '多对象预期计数无效')
      counts[key] += n
      total += n
    }
    requireValid(total === cases.total, '多对象预期标注数量不匹配')
  }
  return objectSummary(counts)
}

export function score(template, sample, review) {
  for (const key of ['schema', 'run_id', 'source_sha256', 'task_sha256', 'records_sha256', 'risk_applicable']) {
    requireValid(review[key] === template[key], '标注与当前 Run 不匹配：' + key)
  }
  requireValid(id(sample.id) && sample.source_sha256 === template.source_sha256, '样本编号或冻结源码不匹配')
  requireValid(['fixture', 'human', 'model'].includes(review.reviewer), '请标明评价来源 fixture、human 或 model')
  const configuration = Object.fromEntries(factors.map(key => [key, review.configuration?.[key]]))
  requireValid(Object.values(configuration).every(id), '请填入执行器、模型、规则和知识库的版本标识')
  const issues = unique(sample.issues, '已知问题'), branches = unique(sample.branches, '业务分支')
  requireValid(!issues.length || template.risk_applicable, '本次分析未启用风险识别')
  const risks = checkedRows(review.risks, template.risks, '风险')
  const cases = checkedRows(review.cases, template.cases, '用例')
  const found = new Set(), covered = new Set(), original = new Set()
  let confirmed = 0, falsePositives = 0, pending = 0
  for (const row of risks) {
    requireValid(['confirmed', 'false_positive', 'unreviewed'].includes(row.verdict), '风险标注意见无效')
    if (row.verdict === 'confirmed') {
      requireValid(issues.includes(row.issue_id) || (id(row.issue_id) && row.issue_id.startsWith('new:') && row.issue_id.length > 4),
        '已确认问题须关联样本编号或独立的新问题 new:<编号>')
      confirmed++
      found.add(row.issue_id)
    } else {
      requireValid(row.issue_id === null, '非确认记录不得关联问题')
      if (row.verdict === 'false_positive') falsePositives++
      else pending++
    }
  }
  const execution = { as_is: 0, edited: 0, blocked: 0, unreviewed: 0 }
  const adoption = { accepted: 0, rejected: 0, unreviewed: 0 }
  const objects = objectCounts()
  for (const row of cases) {
    const { multi_object: verdict = 'unreviewed' } = row
    requireValid(typeof verdict === 'string' && Object.hasOwn(objects, verdict), '多对象预期标注无效')
    requireValid(verdict !== 'incorrect' || row.execution !== 'as_is', '多对象预期错误的用例不能原样通过')
    objects[verdict]++
    requireValid(typeof row.execution === 'string' && Object.hasOwn(execution, row.execution)
      && typeof row.adoption === 'string' && Object.hasOwn(adoption, row.adoption), '用例标注意见无效')
    execution[row.execution]++
    adoption[row.adoption]++
    unique(row.branches, '分支标注', value => branches.includes(value))
    requireValid(!row.branches.length || ['as_is', 'edited'].includes(row.execution), '待评或受阻用例不能计入有效分支')
    for (const branch of row.branches) {
      covered.add(branch)
      if (row.execution === 'as_is') original.add(branch)
    }
  }
  const usage = checkedUsage(review.usage)
  const hits = issues.filter(key => found.has(key))
  return {
    schema: 'pangea-score-v1', run_id: template.run_id, sample_id: sample.id,
    sample_sha256: digest([sample.id, sample.source_sha256, [...issues].sort(), [...branches].sort()]),
    task_sha256: template.task_sha256, records_sha256: template.records_sha256, reviewer: review.reviewer, configuration,
    risks: { applicable: template.risk_applicable, known: issues.length, found: hits, missed: pending ? null : issues.filter(key => !found.has(key)),
      recall: pending ? null : ratio(hits.length, issues.length), unique_confirmed: found.size, duplicates: confirmed - found.size,
      false_positives: falsePositives, reviewed_false_share: ratio(falsePositives, confirmed + falsePositives), unreviewed: pending },
    cases: { total: cases.length, execution, adoption, multi_object: objectSummary(objects),
      as_is_rate: ratio(execution.as_is, cases.length - execution.unreviewed),
      as_is_covered: [...original].sort(), as_is_missing: execution.unreviewed ? null : branches.filter(key => !original.has(key)),
      as_is_branch_rate: execution.unreviewed ? null : ratio(original.size, branches.length),
      edited_only: execution.unreviewed ? null : [...covered].filter(key => !original.has(key)).sort(),
      covered: [...covered].sort(), missing: execution.unreviewed ? null : branches.filter(key => !covered.has(key)),
      branch_rate: execution.unreviewed ? null : ratio(covered.size, branches.length) },
    usage: { ...usage, cost_per_confirmed: !pending && usage.bill ? ratio(usage.bill.amount, found.size) : null },
  }
}

function groupSummary(scores) {
  const mean = get => {
    const values = scores.map(get)
    return values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
  // Older score files combine original and edited cases. Do not infer original hits from them.
  let originalRounds = null, editedOnlyRounds = null
  if (scores.every(s => Array.isArray(s.cases.as_is_covered) && Array.isArray(s.cases.as_is_missing))) {
    const first = scores[0].cases
    const counts = new Map([...first.as_is_covered, ...first.as_is_missing].map(branch => [branch, 0]))
    const editedCounts = new Map(counts)
    for (const { cases } of scores) {
      const original = new Set(cases.as_is_covered)
      for (const branch of original) counts.set(branch, counts.get(branch) + 1)
      // Also support scores written before edited_only was added.
      for (const branch of new Set(cases.covered)) {
        if (!original.has(branch)) editedCounts.set(branch, editedCounts.get(branch) + 1)
      }
    }
    originalRounds = Object.fromEntries(counts)
    editedOnlyRounds = Object.fromEntries(editedCounts)
  }
  return {
    as_is_branch_rate: mean(s => s.cases.as_is_branch_rate), as_is_branch_rounds: originalRounds,
    edited_only_rounds: editedOnlyRounds, multi_object: pooledObjects(scores),
    rounds: scores.length, recall: mean(s => s.risks.recall), reviewed_false_share: mean(s => s.risks.reviewed_false_share),
    as_is_rate: mean(s => s.cases.as_is_rate), branch_rate: mean(s => s.cases.branch_rate),
    edited: mean(s => s.cases.execution.edited), accepted: mean(s => s.cases.adoption.accepted),
    model_calls: mean(s => s.usage.model_calls), retries: mean(s => s.usage.retries), elapsed_ms: mean(s => s.usage.elapsed_ms),
    amount: mean(s => s.usage.bill?.amount), cost_per_confirmed: mean(s => s.usage.cost_per_confirmed),
  }
}

export function compare(before, after) {
  requireValid(before.length >= 3 && before.length === after.length, '对照组与实验组各需至少三轮，轮数相同')
  const all = [...before, ...after], first = all[0]
  unique(all.map(s => s.run_id), '独立 Run')
  for (const s of all) {
    requireValid(s.schema === 'pangea-score-v1' && s.sample_sha256 === first.sample_sha256 &&
      s.task_sha256 === first.task_sha256 && s.reviewer === first.reviewer, '评测样本、任务或评价来源不一致')
    requireValid(s.risks.unreviewed === 0 && s.cases.execution.unreviewed === 0, '存在未评审的风险或用例')
  }
  const changed = factors.filter(key => first.configuration[key] !== after[0].configuration[key])
  requireValid(changed.length === 1, '一次对照须仅改变一个因素')
  for (const group of [before, after]) {
    requireValid(group.every(s => factors.every(key => s.configuration[key] === group[0].configuration[key])), '同组配置不一致')
  }
  const currencies = new Set(all.map(s => s.usage.bill?.currency).filter(Boolean))
  requireValid(currencies.size <= 1, '账单币种不一致')
  const distinct = (a, b) => a[0].cases.covered.filter(key => a.every(s => s.cases.covered.includes(key))
    && b.every(s => !s.cases.covered.includes(key)))
  return { sample_id: first.sample_id, reviewer: first.reviewer, factor: changed[0], from: first.configuration[changed[0]],
    to: after[0].configuration[changed[0]], currency: currencies.values().next().value ?? null,
    before: groupSummary(before), after: groupSummary(after), gained: distinct(after, before), lost: distinct(before, after) }
}

async function main([mode, ...args]) {
  const read = async file => JSON.parse(await readFile(file, 'utf8'))
  if (mode === 'prepare' && args.length === 1) return prepare(args[0])
  if (mode === 'score' && args.length === 3) return score(await prepare(args[0]), await read(args[1]), await read(args[2]))
  if (mode === 'compare' && args.includes('--')) {
    const sep = args.indexOf('--')
    return compare(await Promise.all(args.slice(0, sep).map(read)), await Promise.all(args.slice(sep + 1).map(read)))
  }
  throw new Error('prepare RUN_DIR | score RUN_DIR SAMPLE.json REVIEW.json | compare A1 A2 A3 -- B1 B2 B3')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
