import { caseField } from './case-review-projection.js'
// Project explicit Agent records into the workbench's existing collections.
// Record bodies remain available verbatim; this layer makes no semantic judgments.
import { normalizeFlow, normalizeFlows } from './flow-normalize.js'
import { behaviorCoverageProjection } from './behavior-coverage.js'
import { pathMembers } from './flow-graph/layout.js'
import { activeDiagramDiagnostics, diagramDiagnostics, DIAGRAM_CONTRACT, FLOW_ONLY_CONTRACT } from './diagram-contract.js'
import { parseRecordBody } from './record-body.js'
const list = value => Array.isArray(value) ? value : value == null ? [] : [value]
const plain = value => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2)
const strings = value => list(value).map(plain)
function activeRecords(records) {
  const known = new Set(), retired = new Set()
  for (const record of records) {
    for (const id of list(record.supersedes)) if (known.has(id)) retired.add(id)
    known.add(record.record_id)
  }
  return records.filter(record => !retired.has(record.record_id))
}

export { normalizeFlow }

export function mainlineNodes(flow) {
  const nodes = list(flow.nodes), byId = new Map(nodes.map(node => [node.id, node]))
  if (flow.layout_version === 'stable-v1' || Array.isArray(flow.main_path_ids)) {
    const mainIds = list(flow.main_path_ids)
    // Several main paths are separate alternatives, not a single ordered chain.
    if (mainIds.length !== 1) return []
    const paths = list(flow.paths).filter(item => item.path_id === mainIds[0])
    const ids = paths.length === 1 ? paths[0].node_ids : null
    return Array.isArray(ids) && ids.length && ids.every(id => byId.has(id)) ? ids.map(id => byId.get(id)) : []
  }
  const declared = flow.paths?.[0]?.node_ids
  if (Array.isArray(declared) && declared.length && declared.every(id => byId.has(id))) return declared.map(id => byId.get(id))
  const selected = nodes.filter(node => ['entry', 'main', 'exit'].includes(node.kind))
  const incoming = new Map(selected.map(node => [node.id, 0]))
  const outgoing = new Map(selected.map(node => [node.id, []]))
  for (const edge of list(flow.edges)) {
    const source = edge.source_step_key, target = edge.target_step_key
    if (outgoing.has(source) && incoming.has(target) && source !== target) {
      outgoing.get(source).push(target)
      incoming.set(target, incoming.get(target) + 1)
    }
  }
  const ready = selected.filter(node => incoming.get(node.id) === 0), ordered = []
  for (let index = 0; index < ready.length; index++) {
    const node = ready[index]
    ordered.push(node)
    for (const target of outgoing.get(node.id)) {
      incoming.set(target, incoming.get(target) - 1)
      if (incoming.get(target) === 0) ready.push(byId.get(target))
    }
  }
  if (ordered.length !== selected.length) {
    flow.projection_warnings.push('声明的主线节点包含环，无法完整拓扑排序；环内节点按原记录顺序保留。')
    const visited = new Set(ordered.map(node => node.id))
    ordered.push(...selected.filter(node => !visited.has(node.id)))
  }
  return ordered
}

// Mirror coverage_diagnostics.coverage_target. A local ID alone cannot pick
// between files. Never replace the frozen rows with a deduplicated set.
function coverageTarget(ref, candidates) {
  if (ref && typeof ref === 'object') {
    for (const field of ['asset_id', 'repo_id', 'path', 'line', 'function']) {
      const location = row => {
        const value = field === 'path' ? row.path || row.file_path : row[field]
        return (typeof value === 'string' && value.trim()) || Number.isInteger(value) ? String(value) : null
      }
      const value = location(ref)
      if (value !== null) candidates = candidates.filter(row => location(row) === value)
    }
  }
  return candidates.length === 1 ? candidates[0] : null
}

export function coverageProjection(cases, gaps) {
  const readable = Array.isArray(gaps) && gaps.every(row => typeof row?.coverage_id === 'string' && row.coverage_id.trim())
  const index = new Map(), valid = new Set(), links = new Map(), unverified = new Set()
  if (readable) for (const gap of gaps) {
    if (!index.has(gap.coverage_id)) index.set(gap.coverage_id, [])
    index.get(gap.coverage_id).push(gap)
  }
  for (const rows of index.values()) if (rows.length === 1) valid.add(rows[0])
  let linked = 0, linkedCoverage = 0
  for (const row of cases) {
    let found = false
    for (const ref of list(row.coverage_refs)) {
      const id = typeof ref === 'string' ? ref : ref?.coverage_id
      if (typeof id !== 'string' || !id.trim()) continue
      const target = coverageTarget(ref, index.get(id) ?? [])
      if (!target) { unverified.add(id); continue }
      valid.add(target)
      if (!links.has(target)) links.set(target, new Set())
      if (row.test_case_id) links.get(target).add(row.test_case_id)
      found = true
    }
    if (found) {
      linked++
      if (row.purpose === 'coverage') linkedCoverage++
    }
  }
  const summary = { valid_gaps: readable ? valid.size : null, coverage_cases: cases.filter(row => row.purpose === 'coverage').length,
    linked_cases: readable ? linked : null, linked_coverage_cases: readable ? linkedCoverage : null,
    linked_valid_gaps: readable ? links.size : null, unverified_refs: unverified.size }
  const details = Array.isArray(gaps) ? gaps.map(gap => ({
    ...gap, coverage_id_ambiguous: (index.get(gap?.coverage_id)?.length ?? 0) > 1,
    linked_test_case_ids: [...(links.get(gap) ?? [])],
  })) : null
  return { summary, details }
}

export function coverageSummary(cases, gaps) {
  return coverageProjection(cases, gaps).summary
}

export function caseQualitySummary(cases, scene) {
  const level = row => row.format_version === 'behavior-test-case-v1' ? row.test_level : null
  const count = (value, ready = false) => cases.filter(row => level(row) === value && (!ready || row.execution_readiness === 'ready')).length
  const readyBlackbox = count('business_blackbox', true), readyGraybox = count('developer_assisted', true)
  const hasLegacyGroups = cases.some(row => row.source_record?.kind === 'test_case_group')
  const target = scene?.presentation?.blackbox_target !== false
  return { blackbox_target: target, blackbox_target_reason: target ? 'product-behavior' : scene?.id === 'risk-analysis' ? 'risk-scene' : 'interface-contract',
    total_cases: cases.length, business_blackbox: count('business_blackbox'), developer_assisted: count('developer_assisted'),
    ready_blackbox: readyBlackbox, ready_graybox: readyGraybox, ready_cases: readyBlackbox + readyGraybox,
    has_legacy_groups: hasLegacyGroups, ready_ratio: cases.length && !hasLegacyGroups ? (readyBlackbox + readyGraybox) / cases.length : null }
}

export function recordTitle(record, body, recordParse) {
  if (body === undefined) {
    const parsed = parseRecordBody(record)
    body = parsed.body
    recordParse = parsed.record_parse
  }
  if (record.kind === 'check') return `检查记录 · ${body.check_id ?? record.record_id}`
  if (record.kind === 'flow' && typeof body.title !== 'string' && typeof body['标题'] === 'string') return body['标题']
  if (typeof body.title === 'string' && body.title.trim()) return body.title.trim()
  const structuredCase = record.kind === 'test_case' && recordParse?.status === 'invalid'
  const first = !structuredCase && typeof record.body === 'string' && !Object.keys(body).length ? record.body.trim().split('\n')[0].trim() : ''
  if (first && !/^[\s{}\[\],:|`#*-]+$/.test(first)) return first.replace(/^#{1,6}\s+/, '').slice(0, 120)
  return `${({ unresolved: '待确认事项', summary: '分析总结', note: '分析说明', risk: '风险记录', test_case: '测试用例' })[record.kind] ?? '分析记录'} · ${record.record_id}`
}

export function sourceFirstProjection(artifacts) {
  const result = { risks: [], test_cases: [], evidence: [], business_flows: [], review_issues: [], notes: [], checks: [] }
  const closureUnits = new Set(artifacts.filter(a => a.stage === 'targeted_closure' && (a.status === 'accepted' || a.delivery_revision != null)).map(a => a.task?.unit_id))
  const delivery = artifacts.filter(a => (a.stage === 'targeted_closure' && (a.status === 'accepted' || a.delivery_revision != null)) || (a.stage === 'unit_analysis' && !closureUnits.has(a.task?.unit_id)))
  const rows = delivery.flatMap(action => activeRecords(action.records ?? []).flatMap(record => {
    // One flow record may hold several flows ({flows:[]}); split ids stay stable by position.
    const parsed = record.kind === 'flow' ? null : parseRecordBody(record)
    const bodies = record.kind === 'flow' ? normalizeFlows(record.body) : [parsed.body]
    const unit = action.task?.unit_id ?? action.action_id
    return bodies.map((body, index) => {
      // Parse metadata belongs to this projection, never to authored content.
      // The original field, if present, still survives in source_record.body.
      const { record_parse: authoredParseMetadata, ...fields } = body
      const originalId = record.kind === 'check' ? body.check_id ?? record.record_id : body.risk_id ?? body.case_id ?? body.test_case_id ?? body.flow_id ?? body.coverage_id ?? record.record_id
      const recordContracts = action.task?.record_contracts ?? {}
      const contract = recordContracts.diagram
      const strict = contract === FLOW_ONLY_CONTRACT || contract === DIAGRAM_CONTRACT
      const persisted = action.diagram_diagnostics ?? activeDiagramDiagnostics(action.runtime_result)
      const current = persisted.filter(item => item.record_id === record.record_id && item.record_revision === record.created_revision
        && (contract !== FLOW_ONLY_CONTRACT || item.diagram === 'flow'))
      // Freeze-aware fallback also covers a new-contract Run saved by an older
      // writer. Inspect raw authored facts, never the tolerant normalized view.
      const computed = record.kind === 'flow' && strict
        ? diagramDiagnostics(record.body, { strict, contract }).map(item => ({ ...item,
          record_id: record.record_id, record_revision: record.created_revision, revision: record.created_revision,
          action_id: action.action_id, task_id: action.task_id, result_path: action.result_path })) : []
      const diagnostics = [...current]
      for (const item of computed) if (!diagnostics.some(other => other.field === item.field && other.code === item.code && other.classification === item.classification)) diagnostics.push(item)
      const recordWarnings = Array.isArray(action.current_warnings)
        ? action.current_warnings.filter(warning => {
          if (contract === FLOW_ONLY_CONTRACT && warning?.kind === 'diagram_format_diagnostic' && warning.diagram !== 'flow') return false
          const matchesId = warning?.record_id
            ? warning.record_id === record.record_id
            : Number.isInteger(warning?.record_index) && action.records?.[warning.record_index]?.record_id === record.record_id
          return matchesId && (!Object.hasOwn(warning, 'record_revision') || warning.record_revision === record.created_revision)
        })
        : []
      return {
        ...fields, unit_id: unit, display_id: plain(originalId),
        ...(parsed?.record_parse ? { record_parse: parsed.record_parse } : {}),
        ...(recordWarnings.length ? { record_warnings: recordWarnings } : {}),
        ...(record.kind === 'flow' ? { record_contracts: recordContracts,
          ...(strict || current.length ? { diagram_diagnostics: diagnostics } : {}) } : {}),
        projection_id: `${unit}/${record.record_id}${index ? `#${index + 1}` : ''}`,
        title: recordTitle(record, body.raw_text != null && !body.title ? {} : body, parsed?.record_parse),
        source_record: { ...record, action_id: action.action_id, task_id: action.task_id, revision: action.revision, status: action.status, result_path: action.result_path },
      }
    })
  }))
  const aliases = new Map()
  for (const row of rows) {
    if (row.source_record.kind === 'check') continue
    for (const id of new Set([row.display_id, row.source_record.record_id])) {
      const key = JSON.stringify([row.unit_id, id])
      aliases.set(key, aliases.has(key) ? null : row)
    }
  }
  const resolve = (row, refs, keys, kind) => [...new Set(list(refs).flatMap(ref => {
    const id = typeof ref === 'string' ? ref : [...keys, 'record_id'].map(key => ref?.[key]).find(Boolean)
    const unit = typeof ref === 'object' ? ref?.unit_id ?? row.unit_id : row.unit_id
    const target = aliases.get(JSON.stringify([unit, id])) ?? (typeof id === 'string' && id.includes('/') ? rows.find(candidate => candidate.projection_id === id) : null)
    return target && kind.includes(target.source_record.kind) ? [target.projection_id] : []
  }))]
  for (const row of rows) {
    const kind = row.source_record.kind
    if (kind === 'check') result.checks.push(row)
    else if (kind === 'risk') {
      result.risks.push({ ...row, risk_id: row.projection_id, severity: plain(row.severity) || undefined,
        track: plain(row.track) || undefined,
        verification_status: plain(row.verification_status) || undefined,
        entity_ref: plain(row.entity_ref) || undefined,
        matched_dts_pattern_ids: strings(row.matched_dts_pattern_ids),
        interleaving_or_path: strings(row.interleaving_or_path),
        runtime_uncertainty: plain(row.runtime_uncertainty) || undefined,
        instrumentation: row.instrumentation && typeof row.instrumentation === 'object' ? row.instrumentation : undefined,
        narrative: plain(row.narrative ?? row.description), impact: plain(row.impact), expectation: plain(row.expectation ?? row.correct_expectation), current_behavior: plain(row.current_behavior),
        dfx: strings(row.dfx), trigger: plain(row.trigger), system_result: plain(row.system_result ?? row.result ?? row.behavior),
        external_observation: plain(row.external_observation ?? row.observed ?? row.user_impact), exclusion_condition: plain(row.exclusion_condition),
        linked_test_case_ids: resolve(row, [...list(row.linked_test_case_ids ?? row.test_case_refs), ...list(row.related_case_ids), ...list(row.case_ids), ...list(row.source_record.relates_to)], ['case_id', 'test_case_id'], ['test_case', 'test_case_group']), evidence: [],
      })
    } else if (['test_case', 'test_case_group'].includes(kind)) {
      const pairedSteps = list(row.steps ?? row.test_steps).map(step =>
        step && typeof step === 'object'
          ? { action: plain(step.action ?? step.step), expected: plain(step.expected ?? step.expected_result),
              ...(Object.hasOwn(step, 'request_states') ? { request_states: step.request_states } : {}),
              ...(Object.hasOwn(step, 'request_returns') ? { request_returns: step.request_returns } : {}) }
          : { action: plain(step), expected: '' })
      result.test_cases.push({ ...row, test_case_id: row.projection_id,
        case_type: plain(caseField(row, 'test_level', 'case_type')),
        readiness: row.execution_readiness === 'ready' ? 'ready' : ['needs_instrumentation', 'unknown'].includes(row.execution_readiness) ? 'needs_setup' : 'unclassified',
        missing_execution_conditions: row.execution_readiness === 'ready' ? [] : strings(row.readiness_reason),
        linked_flow_ids: resolve(row, row.flow_refs, ['flow_id'], ['flow']), status: plain(caseField(row, 'execution_status', 'status')) || '未标注',
        preconditions: strings(row.preconditions ?? row.precondition), step_pairs: pairedSteps,
        steps: pairedSteps.map(step => `${step.action || '未提供操作'}${step.expected ? ` → ${step.expected}` : ''}`),
        variants: list(row.variants).map(value => value && typeof value === 'object' ? { ...value, input: plain(value.input), expected: plain(value.expected) } : { input: plain(value), expected: '' }),
        expected_results: strings(row.expected_results), observability: strings(caseField(row, 'external_observations', 'observability')), cleanup: strings(row.cleanup),
        linked_risk_ids: resolve(row, [...list(row.linked_risk_ids), ...list(row.risk_refs), ...list(row.source_record.relates_to)], ['risk_id'], ['risk']), evidence: [],
      })
    } else if (kind === 'flow') {
      const mainline = mainlineNodes(row)
      const associationWarnings = []
      const pathEdges = new Map(list(row.paths).map(path => {
        // Use the same exact-route resolver as the SVG, including missing tail
        // edges, loops, parallel conditions and duplicate declared identities.
        const members = pathMembers(row, path.path_id)
        associationWarnings.push(...(members?.warnings ?? []))
        return [path, members?.edge_indexes ?? new Set()]
      }))
      result.business_flows.push({ ...row, logical_flow_id: row.flow_id ?? row.display_id, text: plain(row.text), flow_id: row.projection_id,
        projection_warnings: [...new Set([...list(row.projection_warnings), ...list(row.normalize_notes), ...associationWarnings])],
        mainline_steps: mainline.map(node => ({ step_id: node.id, title: plain(node.label), processing: plain(node.description), node_kind: node.kind, source_evidence: node.source_evidence })),
        branches: list(row.edges).map((edge, index) => {
          const paths = list(row.paths).filter(path => pathEdges.get(path).has(index))
          // A path is not a decision edge. Never attach its condition to its entry node.
          return { branch_id: `${row.projection_id}:edge-${index + 1}`, edge_index: index, ...(edge.edge_id ? { edge_id: edge.edge_id } : {}),
            from_step_id: edge.source_step_key, to_step_id: edge.target_step_key,
            condition: plain(edge.condition), processing: plain(edge.description ?? edge.explanation),
            path_ids: paths.map(p => p.path_id),
            linked_test_case_ids: resolve(row, edge.case_ids, ['case_id'], ['test_case', 'test_case_group']) }
        }), description: plain(row.description), entry: plain(row.entry ?? row.trigger), steps: strings(row.steps), evidence: [],
        paths: list(row.paths).map(p => ({ ...p, linked_test_case_ids: resolve(row, p.case_ids, ['case_id'], ['test_case', 'test_case_group']) })),
      })
    } else if (!['evidence', 'blackbox_translation'].includes(kind)) result.notes.push(row)
  }
  // Reverse only explicit associations, within the referenced unit.
  for (const risk of result.risks) for (const testCase of result.test_cases) {
    if (risk.linked_test_case_ids.includes(testCase.test_case_id) || testCase.linked_risk_ids.includes(risk.risk_id)) {
      risk.linked_test_case_ids = [...new Set([...risk.linked_test_case_ids, testCase.test_case_id])]
      testCase.linked_risk_ids = [...new Set([...testCase.linked_risk_ids, risk.risk_id])]
    }
  }
  // Operation references must identify actual records, never business display aliases.
  const exactRecord = (owner, ref) => {
    const id = typeof ref === 'string' ? ref : ref?.record_id
    const unit = typeof ref === 'object' ? ref?.unit_id ?? owner.unit_id : owner.unit_id
    const matches = rows.filter(row => row.unit_id === unit && row.source_record.record_id === id)
    return matches.length === 1 ? matches[0] : null
  }
  for (const testCase of result.test_cases) {
    testCase.unresolved_related_refs = list(testCase.source_record.relates_to).filter(ref => (typeof ref === 'string' || ref?.record_id != null) && !exactRecord(testCase, ref) && (typeof ref !== 'string' || !resolve(testCase, [ref], ['risk_id', 'case_id', 'test_case_id', 'flow_id'], ['risk', 'test_case', 'test_case_group', 'flow']).length))
    const noteIds = list(testCase.source_record.relates_to).map(ref => exactRecord(testCase, ref)).filter(row => row?.source_record.kind === 'note').map(row => row.projection_id)
    testCase.linked_notes = result.notes.filter(note => note.source_record.kind === 'note' && (noteIds.includes(note.projection_id) || list(note.source_record.relates_to).some(ref => exactRecord(note, ref)?.projection_id === testCase.projection_id)))
    testCase.unit_notes = result.notes.filter(note => !testCase.linked_notes.includes(note) && note.unit_id === testCase.unit_id && note.source_record.kind === 'note')
    for (const flow of result.business_flows) {
      if (flow.paths.some(path => path.linked_test_case_ids.includes(testCase.test_case_id))) {
        testCase.linked_flow_ids = [...new Set([...testCase.linked_flow_ids, flow.flow_id])]
      }
    }
  }
  for (const row of rows) {
    if (row.source_record.kind === 'check') continue
    const owner = [...result.risks, ...result.test_cases, ...result.business_flows].find(item => item.projection_id === row.projection_id)
    const refs = [...list(row.source_record.evidence), ...list(row.evidence), ...list(row.source_evidence)]
    if (['evidence', 'blackbox_translation'].includes(row.source_record.kind)) refs.unshift({ location: row.location, observation: row.observation ?? plain(row.source_record.body) })
    const seen = new Set()
    for (const ref of refs) {
      const location = typeof ref === 'string' ? ref : plain(ref?.location) || (ref?.repo_id && ref?.path ? `${ref.repo_id}:${ref.path}${ref.line_start ? `:${ref.line_start}${ref.line_end ? `-${ref.line_end}` : ''}` : ''}` : '')
      const observation = typeof ref === 'object' && ref ? plain(ref.observation ?? ref.note) : ''
      const signature = JSON.stringify([location, observation])
      if (seen.has(signature)) continue
      seen.add(signature)
      const item = { ...row, chunk_id: `${row.projection_id}/evidence-${seen.size}`, location, observation: observation || row.title,
        ...(row.source_record.kind === 'risk' ? { quote: list(row.evidence_quotes).filter(q => q?.ref === location && typeof q.snippet === 'string').map(q => q.snippet).join('\n') } : {}),
        risk_ids: owner?.risk_id ? [owner.risk_id] : owner?.linked_risk_ids ?? resolve(row, [...list(row.risk_ids), ...list(row.risk_refs), ...list(row.source_record.relates_to)], ['risk_id'], ['risk']),
      }
      result.evidence.push(item)
      if (owner) owner.evidence.push(item)
      else for (const risk of result.risks) if (item.risk_ids.includes(risk.risk_id)) risk.evidence.push(item)
    }
  }
  result.behavior_coverage = behaviorCoverageProjection(result.notes, result.test_cases)
  return result
}
