import { reportStyle, sourceStyle } from './offline-report-style.js'
import { normalizeFlow } from './flow-normalize.js'
import { layoutFlow } from './flow-graph/layout.js'
import { renderFlowTree, toSvgString } from './flow-graph/render.js'
import { buildModuleOverview } from './module-overview.js'
import { zipStore } from './export.js'
import { diagramDiagnostics } from './diagram-contract.js'
import { createHash } from 'node:crypto'
import path from 'node:path'

export const OFFLINE_RENDERER_VERSION = 'pangea-native-diagrams-v1/offline-5'
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const json = value => JSON.stringify(value, null, 2)
export const reportContentHash = value => createHash('sha256').update(value).digest('hex')
export function reportSnapshotHash(run) {
  return reportContentHash(JSON.stringify({ run_id: run.run_id, publication: run.publication, lifecycle_status: run.lifecycle_status, review_policy: run.review_policy, semantic_review: run.semantic_review,
    report_available: run.report_available, counts: run.counts, delivery_integrity: run.delivery_integrity, collection_status: run.reader_health?.collection_status,
    supplemental_files: run.source_snapshot?.supplemental_files, units: run.workflow?.units, actions: run.workflow?.actions, details: run.details,
    report_md: run.artifacts?.report_md, report_complete: run.artifacts?.report_complete }))
}

// Only machine location fields are projected. Free text and supplemental
// source evidence remain verbatim, so this is not a general redaction tool.
const pathFields = new Set([
  'request', 'state', 'run_directory', 'report_md', 'report_html', 'report_complete',
  'source_snapshot_manifest', 'source_index', 'source_root', 'path', 'workspace',
  'data_root', 'cwd', 'formal_outputs', 'live_documents', 'artifacts',
])

function portablePath(value, root) {
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i
  const paths = windows.test(value) ? path.win32 : path.posix
  if (!paths.isAbsolute(value)) return value
  const omitted = '[absolute path omitted]'
  if (typeof root !== 'string' || !paths.isAbsolute(root) || windows.test(root) !== windows.test(value)) return omitted
  const relative = paths.relative(root, value)
  if (relative === '..' || relative.startsWith('..' + paths.sep) || paths.isAbsolute(relative)) return omitted
  return 'run-relative:' + (relative || '.').split(paths.sep).join('/')
}

function portableMetadata(value, root, key = '') {
  if (typeof value === 'string' && (pathFields.has(key) || key.endsWith('_path'))) return portablePath(value, root)
  if (Array.isArray(value)) return value.map(item => portableMetadata(item, root, key))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, portableMetadata(item, root, field)]))
  }
  return value
}

// Older publishers embedded JSON diagnostics in the Markdown. Project only
// the generated path field in that section, leaving examples and code alone.
function portableReportText(text, root) {
  return text.split(/(?=^##[ \t])/m).map(section => {
    if (!/^##[ \t]+(?:三图|流程图)格式诊断[ \t]*$/m.test(section)) return section
    return section.replace(/("result_path"[ \t]*:[ \t]*)("(?:[^"\\\r\n]|\\.)*")/g, (field, key, encoded) => {
      let value
      try { value = JSON.parse(encoded) } catch { return key + '"[absolute path omitted]"' }
      const projected = portablePath(value, root)
      return projected === value ? field : key + JSON.stringify(projected)
    })
  }).join('')
}

// Mirror pangea_agent.report.flow_section._slug and the projection's #N
// suffix for multiple diagrams in a single record. Never guess by title or
// copy a file from a path supplied by the Markdown.
function offlineMarkdown(text, flows, entries, diagnostics) {
  const files = new Set(entries.map(([name]) => name))
  const links = new Map()
  for (const { flow, index } of flows) {
    const unit = flow.unit_id, record = flow.source_record?.record_id
    if (!unit || !record) continue
    const prefix = unit + '/' + record + '#'
    const ordinal = typeof flow.projection_id === 'string' && flow.projection_id.startsWith(prefix) ? flow.projection_id.slice(prefix.length) : ''
    const suffix = /^\d+$/.test(ordinal) ? '-' + ordinal : ''
    const slug = (unit + '-' + record + suffix).replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '') || 'flow'
    const asset = 'report-assets/' + slug + '.svg'
    const target = 'diagrams/flow-' + (index + 1) + '-flow.svg'
    // Different record ids may collapse to one slug. An ambiguous image is
    // worse than an explicit missing diagram.
    links.set(asset, links.has(asset) || !files.has(target) ? null : target)
  }
  let linked = 0
  const missing = new Set()
  const markdown = text.replace(/(!\[[^\r\n]*?\]\()(?:\.\/)?(report-assets\/[A-Za-z0-9_.-]+\.svg)\)/g, (_, prefix, asset) => {
    const target = links.get(asset)
    if (!target) {
      missing.add(asset)
      return '（流程图不可用，请查看 diagnostics.json）'
    }
    linked++
    return prefix + target + ')'
  })
  if (linked) diagnostics.push({ kind: 'markdown_diagram', count: linked,
    message: '主文档使用本次快照重绘的流程图。' })
  if (missing.size) diagnostics.push({ kind: 'markdown_diagram_missing', paths: [...missing],
    message: '部分流程图未生成或无法唯一匹配，主文档已标注。' })
  return markdown
}

const lifeLabels = new Map([
  ['complete', '已完成'], ['running', '进行中'], ['paused', '已暂停'], ['failed', '已失败'],
  ['stopped', '已停止'], ['incomplete', '未完成'], ['attention_required', '需要处理'],
])
const qualityLabels = new Map([['PASS', '通过'], ['REWORK', '需要返工'], ['UNRESOLVED', '未判定']])

function statusSummary(snapshot) {
  const lifecycle = snapshot.lifecycle_status ?? '未记录'
  const noReview = snapshot.review_policy === 'disabled' || snapshot.semantic_review?.method === 'disabled'
  const quality = noReview ? '未进行模型审核' : snapshot.quality_status ?? '未记录'
  const line = (state, result) => `运行状态：${escape(state)} · 质量状态：${escape(result)}`
  const raw = line(lifecycle, quality)
  const label = line(lifeLabels.get(lifecycle) ?? lifecycle, qualityLabels.get(quality) ?? quality)
  return label === raw ? `<p>${label}</p>` : `<p title="${raw}">${label}</p>`
}

function flowFigure(flow, index, entries, diagnostics) {
  const warn = message => diagnostics.push({ unit_id: flow.unit_id, flow_id: flow.flow_id, diagram: 'flow', message })
  try {
    const graph = normalizeFlow(flow)
    const errors = [...(graph.structure_errors ?? []), ...(graph.projection_warnings ?? [])]
    if (!graph.nodes?.length) errors.push('没有可绘制节点，原始文字与记录完整保留。')
    errors.forEach(warn)
    const svg = graph.nodes?.length ? toSvgString(renderFlowTree(layoutFlow(graph))) : ''
    if (svg) entries.push([`diagrams/flow-${index + 1}-flow.svg`, svg])
    // An image document isolates marker IDs and avoids executing authored markup.
    const image = svg
      ? `<label><input type="checkbox">原始尺寸</label><div class="diagram" tabindex="0" role="region" aria-label="流程图"><img alt="流程图" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}"></div>`
      : '<p>图未生成，请查看下方原始记录。</p>'
    const warnings = errors.length ? `<pre class="diagnostic">${escape(errors.join('\n'))}</pre>` : ''
    return `<figure><figcaption>流程图</figcaption>${image}${warnings}</figure>`
  } catch (error) {
    warn(error.message)
    return `<figure><figcaption>流程图</figcaption><pre class="diagnostic">绘图失败：${escape(error.message)}。原始记录完整保留。</pre></figure>`
  }
}

// The caller passes one detached Run snapshot. All images, diagnostics and raw
// records below consume that same snapshot; no model or history scan is involved.
export function buildOfflineReport(run, { portablePaths = false, originalText = '', originalTextDiagnostic = '', consistency = { snapshot_window: 'not_verified' }, publicationManifest = null, supplementalSources = [] } = {}) {
  const root = run.artifacts?.run_directory
  const project = value => portablePaths ? portableMetadata(value, root) : value
  const text = portablePaths ? portableReportText(originalText, root) : originalText
  const textChanged = text !== originalText
  const snapshot = project(run)
  const overview = buildModuleOverview(snapshot)
  const diagnostics = []
  const collectionStatus = snapshot.reader_health?.collection_status ?? {}
  const unreadable = Object.values(collectionStatus).includes('unavailable') || snapshot.delivery_integrity?.status === 'unavailable'
  const count = key => collectionStatus[key] === 'unavailable' ? '未读取' : snapshot.counts?.[key] ?? '未记录'
  const missing = unreadable ? snapshot.delivery_integrity?.missing_actions ?? [] : []
  const warning = unreadable ? ['部分结果未读取，以下仅显示可读取的内容。未读取不代表数量为零。'] : []
  for (const { action_id, unit_id, reason } of missing) {
    diagnostics.push({ kind: 'delivery_unavailable', action_id, unit_id, message: reason })
    warning.push(`单元 ${unit_id ?? '未记录'}（${action_id}）：${reason}`)
  }
  if (unreadable && !missing.length) diagnostics.push({ kind: 'delivery_unavailable', message: warning[0] })
  const entries = []
  const exportedFacts = json(snapshot)
  const manifest = { run_id: snapshot.run_id, publication: snapshot.publication ?? null,
    delivery_integrity: snapshot.delivery_integrity ?? null, collection_status: collectionStatus,
    published_versions: snapshot.workflow?.actions?.map(({ action_id, accepted_revision, revision }) => ({ action_id, accepted_revision, revision })) ?? [],
    renderer_version: OFFLINE_RENDERER_VERSION, snapshot_sha256: reportSnapshotHash(run), original_text_sha256: reportContentHash(originalText),
    original_text_included: !textChanged, facts_sha256: reportContentHash(exportedFacts),
    facts_path_policy: portablePaths ? 'known path fields converted to run-relative paths or omitted' : 'original',
    records: overview.flows.map(({ flow }) => ({ unit_id: flow.unit_id, flow_id: flow.flow_id, record_id: flow.source_record?.record_id ?? null,
      revision: flow.source_record?.revision ?? null, sha256: reportContentHash(json(flow.source_record?.body ?? flow)) })), consistency, publication_manifest: project(publicationManifest) }
  if (originalTextDiagnostic) diagnostics.push({ kind: 'text_report', message: originalTextDiagnostic })
  const sections = overview.flows.map((row, index) => {
    const flow = row.flow
    const contractDiagnostics = Array.isArray(flow.diagram_diagnostics) ? flow.diagram_diagnostics : diagramDiagnostics(flow.source_record?.body ?? flow)
    // Keep archived facts in the snapshot. Only the flow is rendered and diagnosed.
    diagnostics.push(...contractDiagnostics.filter(item => item.diagram === 'flow')
      .map(item => ({ ...item, unit_id: flow.unit_id, flow_id: flow.flow_id })))
    const figure = flowFigure(flow, index, entries, diagnostics)
    const next = index + 1 < overview.flows.length ? `<a href="#flow-${index + 2}">下一流程</a>` : ''
    return `<section id="flow-${index + 1}">
      <h2>${escape(flow.unit_id)} / ${escape(flow.title || flow.flow_id)}</h2>
      <p>${escape(row.category)} · ${escape(row.relationship)}</p>
      ${figure}
      <details><summary>完整流程事实与证据</summary><pre>${escape(json(flow))}</pre></details>
      <footer><a href="#modules">返回模块总览</a>${next}</footer>
    </section>`
  }).join('')
  const notice = warning.map(line => `> ${line.replace(/[\r\n]/g, ' ')}`).join('\n')
  const markdown = (notice ? notice + '\n\n' : '') + offlineMarkdown(text, overview.flows, entries, diagnostics)
  // Never attach an unsanitized copy or silently relabel edited text as original.
  const attachOriginal = !textChanged && markdown !== originalText
  if (textChanged) diagnostics.push({ kind: 'portable_text',
    message: '报告中的图形诊断已隐藏本机路径。清单保留原文哈希，原文仅在完整导出中提供。' })
  if (attachOriginal) diagnostics.push({ kind: 'original_text', message: '原始 Markdown 已另存为 original-report.md。' })
  manifest.portable_report_sha256 = reportContentHash(markdown)
  const moduleSummary = overview.units.map(unit => `<li>${escape(unit.title || unit.unit_id)}${unit.flows.length ? `<ul>${unit.flows.map(row => `<li><a href="#flow-${row.index + 1}">${escape(row.flow.title || row.flow.flow_id)}</a> · ${escape(row.category)} · ${escape(row.relationship)}</li>`).join('')}</ul>` : '<p>当前没有已发布流程，入口及关系未知。</p>'}</li>`).join('')
  const warningHtml = warning.length ? `<pre class="diagnostic">${escape(warning.join('\n'))}</pre>` : ''
  const runSummary = `<div id="run-summary"><p>Run：${escape(snapshot.run_id)}</p>${statusSummary(snapshot)}${warningHtml}<p>用例：${escape(count('test_cases'))} · 流程：${escape(count('business_flows'))} · 风险：${escape(count('risks'))}</p></div>`
  // Full facts remain in the bundle, outside the report's initial DOM.
  const sourceLinks = supplementalSources.map((item, index) => {
    const name = `sources/source-${index + 1}`
    const title = `${item.repo_id}:${project({ path: item.path }).path}`
    const lines = item.content.split(/\r?\n/).map((line, i) => `<span id="L${i + 1}">${i + 1}: ${escape(line)}</span>`).join('\n')
    entries.push([`${name}.txt`, item.content], [`${name}.html`, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(title)}</title><style>${sourceStyle}</style><h1>${escape(title)}</h1><pre>${lines}</pre></html>`])
    return `<li><a href="${name}.html">${escape(title)}</a> · <a href="${name}.txt">原文</a></li>`
  }).join('')
  manifest.supplemental_sources = supplementalSources.map(({ content, ...metadata }) => project(metadata))
  const sourceSection = sourceLinks ? `<h2>补充调查源码</h2><p>以下内容来自本次分析保存的代码，无需访问原仓库。</p><ul>${sourceLinks}</ul>` : ''
  const factsLink = portablePaths
    ? '<h2>便携快照</h2><p><a href="facts.json" target="_blank" rel="noopener">打开快照（facts.json）</a></p><p>已隐藏快照和图形诊断中的本机路径。正文和源码证据仍需在分享前核对。</p>'
    : '<h2>完整冻结快照</h2><p><a href="facts.json" target="_blank" rel="noopener">打开完整快照（facts.json）</a></p><p>完整文件已保存在报告包内，解压后可直接在本地打开，也可在浏览器中另存为。对应 Run、发布版本与快照指纹见“版本与校验信息”。</p>'
  const reportKind = portablePaths ? '便携快照' : '完整冻结快照'
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>PANGEA ${escape(snapshot.run_id)} 离线报告</title><style>${reportStyle}</style></head>
<body>
<nav aria-label="报告导航"><strong>PANGEA</strong>
  <a href="#report">概要</a><a href="#modules">模块</a><a href="#checks">诊断</a><a href="#facts">快照</a>
</nav>
<header id="report"><h1>PANGEA 离线图文报告</h1>${runSummary}
  <details><summary>版本与校验信息</summary><pre>${escape(json(manifest))}</pre></details>
</header>
<main>
<div class="paper" id="modules"><h2>模块总览</h2><p>${escape(overview.note)}</p>
  ${moduleSummary ? `<ul>${moduleSummary}</ul>` : '<p>本次快照中没有可展示的模块。</p>'}
  <details><summary>${textChanged ? '文字报告（诊断路径已隐藏）' : '原文字报告'}</summary>${originalTextDiagnostic ? `<p class="diagnostic">${escape(originalTextDiagnostic)}</p>` : ''}<pre>${escape(text || '当前 Run 未提供文字报告。')}</pre></details>
</div>
<div class="paper" id="facts" aria-label="${reportKind}">${factsLink}</div>
${sections}
${sourceSection ? `<div class="paper">${sourceSection}</div>` : ''}
<div class="paper" id="checks"><h2>绘图与读取诊断</h2>${diagnostics.length
  ? `<pre>${escape(json(diagnostics))}</pre>` : '<p>本次导出没有记录绘图或读取异常。</p>'}</div>
</main></body></html>`
  entries.unshift(['report.html', html], ['report.md', markdown], ...(attachOriginal ? [['original-report.md', originalText]] : []),
    ['facts.json', exportedFacts], ['manifest.json', json(manifest)], ['diagnostics.json', json(diagnostics)])
  return { html, diagnostics, manifest, entries, bytes: zipStore(entries) }
}
