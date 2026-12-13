import { normalizeFlow } from './flow-normalize.js'
import { layoutFlow, layoutCallGraph } from './flow-graph/layout.js'
import { renderFlowTree, renderCallGraphTree, toSvgString } from './flow-graph/render.js'
import { normalizeSequence, layoutSequence, renderSequenceTree } from './sequence-diagram.js'
import { validateCallGraph } from './call-graph.js'
import { buildModuleOverview } from './module-overview.js'
import { zipStore } from './export.js'
import { diagramDiagnostics } from './diagram-contract.js'
import { createHash } from 'node:crypto'
import path from 'node:path'

export const OFFLINE_RENDERER_VERSION = 'pangea-native-diagrams-v1/offline-3'
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const json = value => JSON.stringify(value, null, 2)
export const reportContentHash = value => createHash('sha256').update(value).digest('hex')
export function reportSnapshotHash(run) {
  return reportContentHash(JSON.stringify({ run_id: run.run_id, publication: run.publication, lifecycle_status: run.lifecycle_status, review_policy: run.review_policy, semantic_review: run.semantic_review,
    report_available: run.report_available, supplemental_files: run.source_snapshot?.supplemental_files, units: run.workflow?.units, actions: run.workflow?.actions, details: run.details,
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
    if (!/^##[ \t]+三图格式诊断[ \t]*$/m.test(section)) return section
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
  const entries = []
  const exportedFacts = json(snapshot)
  const manifest = { run_id: snapshot.run_id, publication: snapshot.publication ?? null,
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
    diagnostics.push(...contractDiagnostics.map(item => ({ ...item, unit_id: flow.unit_id, flow_id: flow.flow_id })))
    const figures = [['flow', '流程图'], ['sequence', '时序图'], ['call', '函数调用图']].map(([kind, title]) => {
      let tree, errors = []
      try {
        if (kind === 'flow') {
          const graph = normalizeFlow(flow)
          errors = [...(graph.structure_errors ?? []), ...(graph.projection_warnings ?? [])]
          if (!graph.nodes?.length) errors.push('没有可绘制节点；原始文字与记录完整保留。')
          tree = renderFlowTree(layoutFlow(graph))
        } else if (kind === 'sequence') {
          if (flow.sequence == null) errors.push('当前记录未提供 sequence；无法绘制时序图。')
          else { const result = normalizeSequence(flow.sequence); errors = result.errors ?? []; tree = renderSequenceTree(layoutSequence(result.graph)) }
        } else {
          if (flow.call_graph == null) errors.push('当前记录未提供 call_graph；无法绘制函数调用图。')
          else { const result = validateCallGraph(flow.call_graph); errors = result.errors ?? []; tree = renderCallGraphTree(layoutCallGraph(result.graph)) }
        }
        const svg = tree ? toSvgString(tree) : ''
        errors.forEach(message => diagnostics.push({ unit_id: flow.unit_id, flow_id: flow.flow_id, diagram: kind, message }))
        const filename = `diagrams/flow-${index + 1}-${kind}.svg`
        if (svg) entries.push([filename, svg])
        // Image documents isolate repeated marker/node ids across units and
        // prevent authored data from becoming active HTML.
        return `<figure><figcaption>${title}</figcaption>${errors.length ? `<pre class="diagnostic">${escape(errors.join('\n'))}</pre>` : ''}${svg ? `<img alt="${escape(title)}" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}">` : '<p>图未生成；请查看下方原始记录。</p>'}</figure>`
      } catch (error) {
        diagnostics.push({ unit_id: flow.unit_id, flow_id: flow.flow_id, diagram: kind, message: error.message })
        return `<figure><figcaption>${title}</figcaption><pre class="diagnostic">绘图失败：${escape(error.message)}。原始记录完整保留。</pre></figure>`
      }
    }).join('')
    return `<section id="flow-${index + 1}"><h2>${escape(flow.unit_id)} / ${escape(flow.title || flow.flow_id)}</h2><p>${escape(row.category)} · ${escape(row.relationship)}</p>${figures}<details><summary>完整流程事实与证据</summary><pre>${escape(json(flow))}</pre></details></section>`
  }).join('')
  const markdown = offlineMarkdown(text, overview.flows, entries, diagnostics)
  // Never attach an unsanitized copy or silently relabel edited text as original.
  const attachOriginal = !textChanged && markdown !== originalText
  if (textChanged) diagnostics.push({ kind: 'portable_text',
    message: '旧报告的三图诊断已隐藏本机路径。清单保留原文哈希，原文仅在完整导出中提供。' })
  if (attachOriginal) diagnostics.push({ kind: 'original_text', message: '原始 Markdown 已另存为 original-report.md。' })
  manifest.portable_report_sha256 = reportContentHash(markdown)
  const moduleSummary = overview.units.map(unit => `<li>${escape(unit.title || unit.unit_id)}${unit.flows.length ? `<ul>${unit.flows.map(row => `<li><a href="#flow-${row.index + 1}">${escape(row.flow.title || row.flow.flow_id)}</a> · ${escape(row.category)} · ${escape(row.relationship)}</li>`).join('')}</ul>` : '<p>当前没有已发布流程，入口及关系未知。</p>'}</li>`).join('')
  const runSummary = `<div id="run-summary"><p>Run：${escape(snapshot.run_id)}</p><p>运行状态：${escape(snapshot.lifecycle_status ?? '未记录')} · 质量状态：${escape(snapshot.review_policy === 'disabled' || snapshot.semantic_review?.method === 'disabled' ? '未进行模型审核' : snapshot.quality_status ?? '未记录')}</p><p>用例：${escape(snapshot.counts?.test_cases ?? '未记录')} · 流程：${escape(snapshot.counts?.business_flows ?? '未记录')} · 风险：${escape(snapshot.counts?.risks ?? '未记录')}</p></div>`
  // Full facts remain in the bundle, outside the report's initial DOM.
  const sourceLinks = supplementalSources.map((item, index) => {
    const name = `sources/source-${index + 1}`
    const title = `${item.repo_id}:${project({ path: item.path }).path}`
    const lines = item.content.split(/\r?\n/).map((line, i) => `<span id="L${i + 1}">${i + 1}: ${escape(line)}</span>`).join('\n')
    entries.push([`${name}.txt`, item.content], [`${name}.html`, `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(title)}</title><h1>${escape(title)}</h1><pre>${lines}</pre>`])
    return `<li><a href="${name}.html">${escape(title)}</a> · <a href="${name}.txt">原文</a></li>`
  }).join('')
  manifest.supplemental_sources = supplementalSources.map(({ content, ...metadata }) => project(metadata))
  const sourceSection = sourceLinks ? `<h2>补充调查源码</h2><p>以下内容来自本次分析保存的代码，无需访问原仓库。</p><ul>${sourceLinks}</ul>` : ''
  const factsLink = portablePaths
    ? '<h2>便携快照</h2><p><a href="facts.json" target="_blank" rel="noopener">打开快照（facts.json）</a></p><p>已隐藏快照和三图诊断中的本机路径。正文和源码证据仍需在分享前核对。</p>'
    : '<h2>完整冻结快照</h2><p><a href="facts.json" target="_blank" rel="noopener">打开完整快照（facts.json）</a></p><p>完整文件已保存在报告包内，解压后可直接在本地打开，也可在浏览器中另存为。对应 Run、发布版本与快照指纹见“版本与校验信息”。</p>'
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>PANGEA ${escape(snapshot.run_id)} 离线报告</title><style>body{font:15px/1.65 system-ui,sans-serif;color:#17212e;margin:32px auto;padding:0 24px;max-width:1200px}a{color:#175c9f}section,figure{border-top:1px solid #d5dce4;margin:28px 0;padding-top:16px}figure{margin-left:0;margin-right:0;overflow:auto}img{display:block;max-width:none}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f6f8;padding:16px}.diagnostic{color:#884b12;background:#fff4df}summary{cursor:pointer}figcaption{font-weight:700}</style></head><body><h1>PANGEA 离线图文报告</h1>${runSummary}<details><summary>版本与校验信息</summary><pre>${escape(json(manifest))}</pre></details><h2>模块总览</h2><p>${escape(overview.note)}</p><ul>${moduleSummary}</ul><details><summary>${textChanged ? '文字报告（诊断路径已隐藏）' : '原文字报告'}</summary>${originalTextDiagnostic ? `<p class="diagnostic">${escape(originalTextDiagnostic)}</p>` : ''}<pre>${escape(text || '当前 Run 未提供文字报告。')}</pre></details>${sections}${sourceSection}<h2>绘图与读取诊断</h2><pre>${escape(json(diagnostics))}</pre>${factsLink}</body></html>`
  entries.unshift(['report.html', html], ['report.md', markdown], ...(attachOriginal ? [['original-report.md', originalText]] : []),
    ['facts.json', exportedFacts], ['manifest.json', json(manifest)], ['diagnostics.json', json(diagnostics)])
  return { html, diagnostics, manifest, entries, bytes: zipStore(entries) }
}
