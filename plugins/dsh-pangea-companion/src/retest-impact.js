import { checkedFileStatus } from './risk-and-incremental-insights.js'
import { sourceFirstProjection } from './source-first-projection.js'

function fileKey(repo, path) {
  if (typeof repo !== 'string' || !repo || typeof path !== 'string') return null
  const file = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '')
  if (!file || /^(\/|[a-z]:)/i.test(file) || file.split('/').includes('..')) return null
  return JSON.stringify([repo, file])
}

function evidenceKey(location) {
  const match = /^([^:]+):(.+?)\s*(?:(?::|#)L?\d+(?:-L?\d+)?)?$/.exec(String(location).trim())
  return match && fileKey(match[1], match[2])
}

function frozenProjection(text, parentId) {
  const actions = text.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const item = JSON.parse(line)
    if (!parentId || item.parent_run_id !== parentId || item.reference_only !== true ||
        !item.unit_id || !Array.isArray(item.records)) throw new Error('invalid parent record')
    return { stage: 'unit_analysis', task: { unit_id: item.unit_id }, records: item.records, action_id: item.action_id }
  })
  if (!actions.length) throw new Error('empty parent records')
  return sourceFirstProjection(actions)
}

// A location is a lead for manual retesting. Parent IDs are local to their
// original Run and never participate in the current Run's links or totals.
export function retestImpact(projection, parentId, parentText, changes) {
  const warnings = []
  const files = []
  const index = new Map()
  for (const file of Array.isArray(changes?.changed_files) ? changes.changed_files : []) {
    const { repo_id, path } = file ?? {}
    const key = fileKey(repo_id, path)
    const status = checkedFileStatus(file)
    if (key && status === 'unchanged') continue
    const row = { file: [repo_id, path].filter(Boolean).join(':'), matches: [], review: [] }
    files.push(row)
    if (!key || status !== 'modified') {
      row.review.push(status === 'deleted' ? '文件已删除' : '基线缺失或摘要无法核对')
      continue
    }
    if (!index.has(key)) index.set(key, [])
    index.get(key).push(row)
  }
  if (!changes?.changed_files?.length) warnings.push('缺少文件变更记录，请人工复核')
  function collect({ risks, test_cases }, source) {
    const cases = new Map(test_cases.map(item => [item.test_case_id, item]))
    for (const [kind, records] of [['risk', risks], ['case', test_cases]]) {
      for (const item of records) {
        for (const location of new Set(item.evidence.map(ref => ref.location).filter(Boolean))) {
          for (const row of index.get(evidenceKey(location)) ?? []) {
            const add = (record, type, via = '') => {
              row.matches.push({ source, kind: type, id: record.projection_id, title: record.title, location, via })
            }
            add(item, kind)
            if (kind !== 'risk') continue
            const linked = item.linked_test_case_ids.map(id => cases.get(id)).filter(Boolean)
            if (!linked.length) row.review.push('风险 ' + item.risk_id + ' 缺少关联用例')
            for (const test of linked) add(test, 'case', item.risk_id)
          }
        }
      }
    }
  }
  if (index.size) {
    collect(projection, 'current')
    try { collect(frozenProjection(parentText, parentId), 'parent') }
    catch { warnings.push('来源记录缺失、损坏或与来源分析不符，请人工复核') }
  }
  for (const row of files) {
    if (!row.matches.length && !row.review.length) row.review.push('未直接命中源码证据')
    row.review = [...new Set(row.review)]
  }
  return { warnings, files }
}
