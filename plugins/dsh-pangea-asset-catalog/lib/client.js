window.__ModuleLoader__.load({
  id: 'dsh-pangea-asset-catalog',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    // Render the supported document notation as React nodes. Source HTML and
// unsupported notation remain text; no source value becomes an HTML attribute.
function createAssetContentRenderer(h) {
  function inline(text) {
    const nodes = []
    let plain = ''
    const flush = () => { if (plain) { nodes.push(plain); plain = '' } }
    for (let index = 0; index < text.length;) {
      if (text[index] === '\\' && /[\\`*_\[\]|]/.test(text[index + 1] ?? '')) {
        plain += text[index + 1]; index += 2; continue
      }
      const marker = text[index] === '`' ? text.slice(index).match(/^`+/)[0]
        : text.startsWith('**', index) ? '**' : text.startsWith('__', index) ? '__' : null
      if (marker) {
        const end = text.indexOf(marker, index + marker.length)
        if (end > index + marker.length) {
          flush()
          const value = text.slice(index + marker.length, end)
          nodes.push(h(marker[0] === '`' ? 'code' : 'strong', { key: nodes.length }, marker[0] === '`' ? value : inline(value)))
          index = end + marker.length; continue
        }
      }
      plain += text[index++]
    }
    flush()
    return nodes
  }

  function tableCells(line) {
    let text = line.trim()
    if (text.startsWith('|')) text = text.slice(1)
    if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1)
    const cells = []
    let cell = '', code = ''
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index]
      if (char === '\\' && index + 1 < text.length) { cell += char + text[++index]; continue }
      if (char === '`') {
        const run = text.slice(index).match(/^`+/)[0]
        if (!code) code = run
        else if (code === run) code = ''
        cell += run; index += run.length - 1; continue
      }
      if (char === '|' && !code) { cells.push(cell.trim()); cell = '' }
      else cell += char
    }
    cells.push(cell.trim())
    return cells
  }

  const listMatch = line => line.match(/^(\s*)([-+*]|\d+[.)])\s+(.+)$/)
  function blocks(lines) {
    const result = []
    let index = 0
    const isTable = at => Boolean(lines[at]?.includes('|') && lines[at + 1]?.includes('|')
      && tableCells(lines[at + 1]).every(cell => /^:?-{3,}:?$/.test(cell))
      && tableCells(lines[at]).length === tableCells(lines[at + 1]).length)
    const isBlock = at => /^(?:\s*(`{3,}|~{3,})|#{1,6}\s+| {0,3}>)/.test(lines[at] ?? '') || Boolean(listMatch(lines[at] ?? '')) || isTable(at)
    while (index < lines.length) {
      const line = lines[index]
      if (!line.trim()) { index += 1; continue }
      const key = result.length
      const fence = line.match(/^\s*(`{3,}|~{3,})(.*)$/)
      if (fence) {
        const content = []
        index += 1
        const closing = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`)
        while (index < lines.length && !closing.test(lines[index])) content.push(lines[index++])
        if (index < lines.length) index += 1
        result.push(h('pre', { key }, h('code', null, content.join('\n'))))
        continue
      }
      const heading = line.match(/^(#{1,6})\s+(.+)$/)
      if (heading) {
        result.push(h(`h${Math.min(6, heading[1].length + 2)}`, { key }, inline(heading[2])))
        index += 1; continue
      }
      if (/^ {0,3}>/.test(line)) {
        const quote = []
        while (index < lines.length && /^ {0,3}>/.test(lines[index])) quote.push(lines[index++].replace(/^ {0,3}> ?/, ''))
        result.push(h('blockquote', { key }, blocks(quote)))
        continue
      }
      if (isTable(index)) {
        const header = tableCells(line), rows = []
        index += 2
        while (index < lines.length && lines[index].trim() && lines[index].includes('|')) rows.push(tableCells(lines[index++]))
        const width = Math.max(header.length, ...rows.map(row => row.length))
        result.push(h('div', { key, className: 'pangea-asset-rich-table' }, h('table', null,
          h('thead', null, h('tr', null, Array.from({ length: width }, (_, cell) => h('th', { key: cell, scope: 'col' }, inline(header[cell] ?? ''))))),
          h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: rowIndex }, Array.from({ length: width }, (_, cell) => h('td', { key: cell }, inline(row[cell] ?? '')))))))))
        continue
      }
      const first = listMatch(line)
      if (first) {
        const ordered = /^\d/.test(first[2]), indent = first[1].length, items = []
        while (index < lines.length) {
          const match = listMatch(lines[index])
          if (!match || match[1].length !== indent || /^\d/.test(match[2]) !== ordered) break
          const content = [match[3]]
          index += 1
          while (index < lines.length && lines[index].trim() && /^\s+/.test(lines[index]) && (lines[index].match(/^\s*/)[0].length > indent)) {
            content.push(lines[index].slice(Math.min(lines[index].match(/^\s*/)[0].length, indent + 2)))
            index += 1
          }
          items.push(h('li', { key: items.length, ...(ordered ? { value: Number.parseInt(match[2], 10) } : {}) }, blocks(content)))
        }
        result.push(h(ordered ? 'ol' : 'ul', { key, ...(ordered ? { start: Number.parseInt(first[2], 10) } : {}) }, items))
        continue
      }
      const paragraph = [line]
      index += 1
      while (index < lines.length && lines[index].trim() && !isBlock(index)) paragraph.push(lines[index++])
      result.push(h('p', { key }, inline(paragraph.join('\n'))))
    }
    return result
  }

  function body(text) {
    return h('div', { className: 'pangea-asset-rich-text' }, blocks(String(text ?? '').split(/\r?\n/)))
  }

  const literalFields = new Set(['path', 'file_path', 'source_path', 'source_name', 'location', 'url', 'uri', 'code', 'id', 'item_id', 'asset_id'])
  const fields = { path:'文件路径', file_path:'文件路径', source_path:'来源路径', source_name:'原文件名', location:'所在位置', quote:'原文', page:'页码' }
  function value(input, { literal = false, source = false } = {}) {
    if (Array.isArray(input)) return input.length
      ? h('ul', { className: 'pangea-asset-value-list' }, input.map((entry, index) => h('li', { key: index }, value(entry, { literal, source })))) : '[]'
    if (input && typeof input === 'object') return Object.keys(input).length
      ? h('dl', { className: 'pangea-asset-value-fields' }, Object.entries(input).map(([key, entry]) => h('div', { key }, h('dt', source ? {title:key} : null, source && Object.hasOwn(fields,key) ? fields[key] : key), h('dd', null, value(entry, { literal: literal || literalFields.has(key), source }))))) : '{}'
    if (literal) return h('span', { className: 'pangea-asset-literal-value' }, input === null ? 'null' : String(input ?? ''))
    return body(input === null ? 'null' : String(input ?? ''))
  }
  return { body, value }
}

const assetContentStyles = `
.pangea-asset-rich-text{font:inherit;line-height:1.75;white-space:normal;overflow-wrap:anywhere;min-width:0}
.pangea-asset-rich-text p{margin:0 0 .8em;white-space:pre-wrap;font-size:inherit;line-height:inherit}
.pangea-asset-rich-text :is(h3,h4,h5,h6){font-weight:650;line-height:1.45;margin:1.35em 0 .65em;font-size:1em}
.pangea-asset-rich-text h3{font-size:1.2em}.pangea-asset-rich-text h4{font-size:1.08em}
.pangea-asset-rich-text :is(ol,ul),.pangea-asset-value-list{margin:.5em 0 .9em;padding-left:1.6em}
.pangea-asset-rich-text ul,.pangea-asset-value-list{list-style:disc outside}.pangea-asset-rich-text ol{list-style:decimal outside}
.pangea-asset-rich-text li,.pangea-asset-value-list>li{margin:.3em 0;padding-left:.15em}
.pangea-asset-rich-text li>p{margin:0}.pangea-asset-rich-text li>:is(ol,ul){margin:.35em 0}
.pangea-asset-rich-text code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.92em;background:#eef0ed;border-radius:3px;padding:.12em .3em;color:inherit}
.pangea-asset-rich-text pre{margin:.9em 0;padding:14px 16px;background:#f4f5f2;border:1px solid #e1e5df;border-radius:6px;overflow-x:auto;white-space:pre;line-height:1.6}
.pangea-asset-rich-text pre code{padding:0;background:none;border-radius:0;white-space:pre}
.pangea-asset-rich-text blockquote{margin:.9em 0;padding:.2em 0 .2em 1em;border-left:3px solid #c9d3c3;color:#637384}
.pangea-asset-rich-table{overflow-x:auto;margin:.9em 0}.pangea-asset-rich-table table{border-collapse:collapse;width:100%;font-size:inherit;line-height:1.6}
.pangea-asset-rich-table :is(th,td){text-align:left;padding:9px 12px;border:1px solid #dfe4dc;vertical-align:top;min-width:90px;white-space:pre-wrap}.pangea-asset-rich-table th{background:#f3f5f0;font-weight:600}
.pangea-asset-rich-text>:first-child{margin-top:0}.pangea-asset-rich-text>:last-child{margin-bottom:0}
.pangea-asset-value-fields{display:grid;gap:6px;margin:0}.pangea-asset-value-fields>div{display:grid;grid-template-columns:minmax(0,112px) minmax(0,1fr);align-items:baseline;gap:4px 12px;min-width:0}.pangea-asset-value-fields dt{font-size:.88em;color:#637384;overflow-wrap:anywhere;min-width:0}.pangea-asset-value-fields dd{margin:0;min-width:0;overflow-wrap:anywhere}
.pangea-asset-value-list{margin-top:0;margin-bottom:0}.pangea-asset-detail-source-note>.pangea-asset-value-list,.pangea-asset-detail-source-note>.pangea-asset-value-fields{margin-top:8px}
.pangea-asset-literal-value{white-space:pre-wrap;overflow-wrap:anywhere}
`

    // Provider availability is independent of model discovery, task lists and Run history.
const agentReady = provider => provider?.registered === true && provider.available !== false
const noAgents = '未检测到可用的外部 Agent。请确认当前用户可在终端运行 nga、codeagent 或 opencode，然后重新检测。'
const endpoint = '/api/pangea-companion/acp-settings'
const empty = []

// Read the registered providers on entry when the page has no authoritative
// snapshot of its own. Only an explicit retry asks Desktop to rescan local CLIs.
function useAgentDiscovery(React, scope, { initial, auto = false, onResult } = {}) {
  const [state, setState] = React.useState({})
  const request = React.useRef(null)
  const read = async rediscover => {
    if (!scope) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setState({ scope, loading: true })
    const clock = typeof setTimeout === 'function' ? globalThis : window
    const timer = clock.setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setState({ scope, error: '读取外部 Agent 超时，请重新检测。' })
    }, 20000)
    controller.signal.addEventListener('abort', () => clock.clearTimeout(timer), { once: true })
    try {
      const response = await fetch(rediscover ? endpoint : endpoint + '?view=providers', {
        cache: 'no-store', signal: controller.signal,
        ...(rediscover && { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'rediscover' }) }),
      })
      const result = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok || result.status !== 'ok' || !Array.isArray(result.providers)) {
        throw new Error(result.error || '外部 Agent 列表读取失败，请重新检测。')
      }
      setState(onResult ? {} : { scope, providers: result.providers })
      onResult?.(result.providers)
    } catch (reason) {
      if (!controller.signal.aborted) setState({ scope, error: reason.message || '外部 Agent 列表读取失败，请重新检测。' })
    } finally {
      clock.clearTimeout(timer)
    }
  }
  React.useEffect(() => {
    if (scope && auto) void read(false)
    else setState(previous => previous.scope ? {} : previous)
    return () => request.current?.abort()
  }, [scope, auto])
  const current = state.scope === scope ? state : { loading: Boolean(scope && auto) }
  const providers = current.loading || current.error ? empty : current.providers ?? initial ?? empty
  const available = providers.some(agentReady)
  const invalid = providers.filter(p => p.resolution_status === 'invalid_provider')
  const unavailable = providers.some(p => p.resolution_status === 'invalid_settings')
    ? '无法读取 acp-runtime-v1.json，已停用外部 Agent。请检查文件及路径后重新检测。'
    : invalid.length ? invalid.map(p => p.label).join('、') + ' 配置无效，请检查 acp-runtime-v1.json 后重新检测。' : noAgents
  const message = current.loading ? '正在读取外部 Agent…' : current.error || (available ? '' : unavailable)
  return { providers, available, message, error: current.error, loading: Boolean(current.loading), refresh: () => read(true) }
}

    const { body: renderBody, value: renderValue } = createAssetContentRenderer(h)
    const inject = ['pangea', 'sessions', 'uiWorkspace']
    const API_PATH = '/api/pangea-asset-catalog/state'
    const ACP_SETTINGS_API_PATH = '/api/pangea-companion/acp-settings'
    const TYPES = [
      ['', '全部'], ['requirement', '需求'], ['design', '设计'],
      ['historical_defect', '历史缺陷'], ['reference', '参考资料'], ['coverage', '覆盖率'],
      ['test_case_example', '示例用例'],
    ]
    const EXAMPLE_SCRIPT_EXTENSIONS = new Set(['.py', '.sh', '.bash'])
    const MERGEABLE_EXAMPLE_EXTENSIONS = new Set(['.md', '.txt', '.py', '.sh', '.bash'])
    const MAX_IMPORT_BYTES = 24 * 1024 * 1024
    function fileExtension(name) {
      if (typeof name !== 'string') return ''
      const dot = name.lastIndexOf('.')
      return dot > 0 ? name.slice(dot).toLowerCase() : ''
    }
    function formatBytes(bytes) {
      return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${(bytes / 1024).toFixed(1)} KB`
    }
    const STATUS = {
      imported: '等待处理', extracting: '提取中', awaiting_review: '待人工审核',
      available: '可用于分析', no_items: '未提取到可用内容', rejected: '已拒绝',
      failed: '失败', archived: '已归档',
    }
    const ACTIVE_JOB_STATUSES = new Set(['waiting', 'preparing', 'queued', 'running', 'repairing', 'finalizing', 'stopping'])
    function isExtracting(asset) {
      if (!asset || asset.status === 'archived') return false
      return asset.extraction_job?.status ? ACTIVE_JOB_STATUSES.has(asset.extraction_job.status) : asset.status === 'extracting'
    }
    function elapsedTime(start, end = Date.now()) {
      const seconds = Math.max(0, Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 1000))
      if (!Number.isFinite(seconds)) return '未记录'
      return seconds < 60 ? `${seconds} 秒` : seconds < 3600 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`
    }
    const STATUS_FILTERS = [
      ['', '全部状态'], ['imported', '等待处理'], ['extracting', '提取中'], ['awaiting_review', '待人工审核'],
      ['available', '可用于分析'], ['no_items', '无结构化条目'], ['rejected', '已拒绝'],
      ['failed', '失败'], ['archived', '已删除 / 已归档'],
    ]
    const METHODOLOGY_STATUS = { candidate: '待启用', enabled: '已启用', disabled: '已停用' }
    const assetTime = value => value ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '未记录'
    function emptyIcon(kind = 'inbox') {
      return h('svg', { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', focusable: false },
        kind === 'search'
          ? h(React.Fragment, null, h('circle', { cx: 11, cy: 11, r: 8 }), h('path', { d: 'm21 21-4.35-4.35' }))
          : h(React.Fragment, null, h('path', { d: 'M22 12h-6l-2 3h-4l-2-3H2' }), h('path', { d: 'm5.45 5.11-3.4 6.8v6.07A2.02 2.02 0 0 0 4.07 20h15.86A2.02 2.02 0 0 0 22 17.98v-6.07l-3.45-6.8A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z' })))
    }
    function plusIcon() {
      return h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', focusable: false, 'aria-hidden': true }, h('path', { d: 'M12 5v14M5 12h14' }))
    }
    function assetFileIcon(assetType) {
      return h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', focusable: false },
        h('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }), h('path', { d: 'M14 2v6h6' }),
        assetType === 'coverage' ? h(React.Fragment, null, h('path', { d: 'M8 13h2M14 13h2M8 17h2M14 17h2' })) : h(React.Fragment, null, h('path', { d: 'M8 13h8M8 17h8' })))
    }

    function listSearch({ cwd, page = 1, pageSize = 20, type = '', status = '', kind = '', query = '', repositoryId = '', moduleTag = '', assetId }) {
      return new URLSearchParams({
        cwd, page: String(page), page_size: String(pageSize),
        ...(type ? { type } : {}), ...(status ? { status } : {}),
        ...(kind ? { kind } : {}),
        ...(repositoryId ? { repository_id: repositoryId } : {}),
        ...(moduleTag ? { module_tag: moduleTag } : {}),
        ...(query ? { q: query } : {}), ...(assetId ? { asset_id: assetId } : {}),
      }).toString()
    }

    async function requestState({ cwd, page = 1, pageSize = 20, type = '', status = '', kind = '', query = '', repositoryId = '', moduleTag = '', signal, fetcher = fetch }) {
      const response = await fetcher(`${API_PATH}?${listSearch({ cwd, page, pageSize, type, status, kind, query, repositoryId, moduleTag })}`, { cache: 'no-store', signal })
      const body = await response.json()
      if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? `HTTP ${response.status}`)
      return body
    }

    async function requestAssetDetail({ cwd, assetId, signal, fetcher = fetch }) {
      const response = await fetcher(`${API_PATH}?${listSearch({ cwd, assetId })}`, { cache: 'no-store', signal })
      const body = await response.json()
      if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? `HTTP ${response.status}`)
      return body
    }

    async function requestJobs({ cwd, assetIds, signal, fetcher = fetch }) {
      const params = new URLSearchParams({ cwd, jobs_only: '1' })
      assetIds.forEach(assetId => params.append('asset_id', assetId))
      const response = await fetcher(`${API_PATH}?${params}`, { cache: 'no-store', signal })
      const body = await response.json()
      if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? `HTTP ${response.status}`)
      return body.jobs ?? {}
    }

    async function requestMethodologyDetail({ cwd, methodologyId, signal, fetcher = fetch }) {
      const response = await fetcher(`${API_PATH}?${listSearch({ cwd })}&methodology_id=${encodeURIComponent(methodologyId)}`, { cache: 'no-store', signal })
      const body = await response.json()
      if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? `HTTP ${response.status}`)
      return body
    }

    async function requestCapabilityDetail({ cwd, capabilityId, signal, fetcher = fetch }) {
      const response = await fetcher(`${API_PATH}?${listSearch({ cwd })}&capability_id=${encodeURIComponent(capabilityId)}`, { cache: 'no-store', signal })
      const body = await response.json()
      if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? `HTTP ${response.status}`)
      return body
    }

    async function requestCommandReferenceDetail({ cwd, referenceId, signal, fetcher = fetch }) {
      const response = await fetcher(`${API_PATH}?${listSearch({ cwd })}&reference_id=${encodeURIComponent(referenceId)}`, { cache: 'no-store', signal })
      const body = await response.json()
      if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? `HTTP ${response.status}`)
      return body
    }

    async function requestAction({ cwd, action, payload = {}, page = 1, pageSize = 20, type = '', status = '', kind = '', query = '', fetcher = fetch }) {
      const response = await fetcher(`${API_PATH}?${listSearch({ cwd, page, pageSize, type, status, kind, query })}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...payload }),
      })
      const raw = typeof response.text === 'function' ? await response.text() : ''
      let body = null
      if (raw) {
        try { body = JSON.parse(raw) } catch { body = null }
      } else if (typeof response.json === 'function') {
        try { body = await response.json() } catch { body = null }
      }
      if (!response.ok || body?.status !== 'ok') {
        throw new Error(body?.error ?? (raw ? `HTTP ${response.status}: ${raw.slice(0, 200)}` : `HTTP ${response.status}`))
      }
      return body
    }

    async function openAnalysisSession({ sessions, uiWorkspace }, sessionId, timeoutMs = 5000) {
      if (!sessionId) throw new Error('没有可打开的提取会话。')
      const available = () => Boolean(sessions.list.getSnapshot().byId?.[sessionId])
      if (!available()) {
        await new Promise((resolve, reject) => {
          let unsubscribe = () => {}
          const timer = setTimeout(() => { unsubscribe(); reject(new Error('提取会话尚未同步，请稍后重试。')) }, timeoutMs)
          const check = () => {
            if (!available()) return
            clearTimeout(timer); unsubscribe(); resolve()
          }
          unsubscribe = sessions.list.subscribe(check)
          check()
        })
      }
      uiWorkspace.openSession(sessionId)
    }

    function resolveWorkspaceCwd(scope, sessions) {
      if (typeof scope?.cwd === 'string' && scope.cwd.trim() !== '') return scope.cwd
      const snapshot = sessions?.list?.getSnapshot?.()
      let sessionId = scope?.sessionId ?? snapshot?.current
      const visited = new Set()
      while (sessionId && !visited.has(sessionId)) {
        visited.add(sessionId)
        const session = snapshot?.byId?.[sessionId]
        if (typeof session?.cwd === 'string' && session.cwd.trim() !== '') return session.cwd
        sessionId = session?.parentId
      }
      return ''
    }

    const styles = {
      root: {
        height: '100%', overflow: 'auto', color: 'var(--pangea-ink, #1d3555)', background: 'var(--pangea-canvas, #f3f4f7)',
        fontFamily: 'var(--pangea-font, "Segoe UI", "Microsoft YaHei UI", sans-serif)', scrollbarWidth: 'thin',
        fontSize: 14,
      },
      header: { position: 'sticky', top: 0, zIndex: 3, padding: 'clamp(20px,3.3vh,34px) var(--asset-gutter) 0', background: 'var(--asset-base)' },
      content: { padding: '12px var(--asset-gutter) 28px' },
      row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
      wrap: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
      title: { fontSize: 24, fontWeight: 600, margin: 0, lineHeight: '32px' }, itemTitle: { fontSize: 16, fontWeight: 680, overflowWrap: 'anywhere', lineHeight: 1.5 },
      meta: { color: 'var(--dsw-alias-label-secondary, #69717d)', fontSize: 14, lineHeight: 1.5, marginTop: 5, overflowWrap: 'anywhere' },
      card: { border: '1px solid var(--dsw-alias-border-l2, #e6e8ec)', borderRadius: 16, padding: 22, marginBottom: 18, background: 'var(--asset-paper)', boxShadow: 'var(--asset-card)' },
      notice: { borderColor: '#c1dcfa' },
      error: { borderColor: 'var(--dsw-alias-state-error-secondary, #e66767)', color: 'var(--dsw-alias-state-error-primary, #e66767)' },
      button: { border: '1px solid var(--dsw-alias-border-l2, #d8dde3)', background: 'var(--dsw-alias-bg-layer-1, #fff)', color: 'inherit', borderRadius: 10, padding: '6px 13px', minHeight: 36, cursor: 'pointer', fontSize: 14, fontFamily: 'inherit', lineHeight: 1.4 },
      primary: { background: 'var(--pangea-blue, #0079f8)', borderColor: 'var(--pangea-blue, #0079f8)', color: '#fff', fontWeight: 650 },
      active: { background: '#e7f2ff', borderColor: '#c3ddfa', color: 'var(--pangea-blue, #0079f8)', fontWeight: 600 },
      input: { boxSizing: 'border-box', maxWidth: '100%', minHeight: 38, border: '1px solid var(--dsw-alias-border-l2, #d8dde3)', borderRadius: 10, background: 'var(--dsw-alias-bg-layer-1, #fff)', color: 'inherit', padding: '8px 12px', fontSize: 14, fontFamily: 'inherit' },
      field: { display: 'grid', gap: 6, minWidth: 0 },
      label: { fontSize: 12, fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #69717d)' },
      grow: { flex: '1 1 180px', minWidth: 0 },
      chip: { borderRadius: 5, padding: '4px 8px', background: 'var(--dsw-alias-bg-layer-3, #f1f3f4)', fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere' },
      pre: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 360, overflow: 'auto', fontSize: 14, lineHeight: 1.55 },
      resultGrid: { display: 'grid', gap: 7 },
      resultItem: { borderLeft: '2px solid var(--pangea-blue, #0079f8)', paddingLeft: 12 },
      methodologyGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 12, marginTop: 16 },
      methodologyCard: { border: '1px solid var(--dsw-alias-border-l2, #e6e8ec)', borderRadius: 9, padding: 12, background: 'var(--dsw-alias-bg-layer-1, #fff)' },
      sourceList: { margin: '7px 0 0', paddingLeft: 17, fontSize: 16, lineHeight: 1.55 },
      summaryGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8, marginBottom: 10 },
      summaryValue: { fontSize: 22, fontWeight: 750, marginTop: 5 },
    }

    function structuredItems(result) {
      if (!result || typeof result !== 'object') return []
      for (const key of ['items', 'records', 'requirements', 'designs', 'defects', 'references', 'coverage']) {
        if (Array.isArray(result[key])) return result[key]
      }
      return []
    }

    const fieldLabels = { inputs: '输入', outputs: '输出', constraints: '适用条件与约束', acceptance_criteria: '验收标准', modules: '适用模块', interfaces: '接口', states: '状态', main_flows: '主要场景', branch_flows: '分支场景', error_flows: '异常场景', recovery_flows: '恢复场景', symptom: '问题表现', trigger: '触发条件', root_cause: '问题原因', propagation: '影响过程', defect_mechanism: '问题机理', exclusion_conditions: '排除条件', applicable_modules: '适用模块', key_facts: '关键事实', preconditions: '适用条件', steps: '操作步骤', expected_results: '预期结果', related_problems: '相关问题', source_references: '原文出处' }
    function readable(value) {
      if (Array.isArray(value)) return value.map(readable).join('\n')
      if (value && typeof value === 'object') return value.path && value.location ? `${value.path} · ${value.location}` : JSON.stringify(value, null, 2)
      return String(value ?? '')
    }
    function sourceReferences(value) {
      return value ? h('div', { className: 'pangea-asset-detail-source-note' }, h('strong', null, '原文出处'), renderValue(value, { literal: true, source:true })) : null
    }
    function renderStructuredResult(result) {
      const items = structuredItems(result)
      if (items.length && items.every(item => item.coverage_type)) return h('section', { 'aria-label': '提取内容' },
        h('div', { style: styles.row }, h('h2', { style: styles.itemTitle }, '覆盖率记录'), h('span', { style: styles.chip }, `${items.length} 条`)),
        h('p', { style: styles.meta }, '查看函数、代码行与分支的执行次数。'),
        h('div', { style: { overflowX: 'auto' } }, h('table', { className: 'pangea-asset-table', 'aria-label': '覆盖率记录' },
          h('thead', null, h('tr', null, ['类型', '源码位置', '函数 / 分支', '执行次数'].map(label => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, items.map((item, index) => h('tr', { key: index },
            h('td', null, ({ function: '函数', line: '代码行', branch: '分支' })[item.coverage_type] ?? item.coverage_type),
            h('td', null, `${item.path || item.file_path || '未提供路径'}${item.line ? `:${item.line}` : ''}`),
            h('td', null, item.function || item.condition || (item.branch != null ? `块 ${item.block ?? '—'} · 分支 ${item.branch}` : '—')),
            h('td', null, item.true_count != null || item.false_count != null ? `真 ${item.true_count ?? '—'} / 假 ${item.false_count ?? '—'}` : item.count ?? '—')))))),
        result.warnings?.length ? h('div', { style: styles.meta }, renderValue(result.warnings)) : null,
        h('details', { style: { marginTop: 20 } }, h('summary', { style: styles.meta }, '完整提取记录'), h('pre', { style: styles.pre }, JSON.stringify(result, null, 2))))
      return h('section', { 'aria-label': '提取内容' },
        h('h2', { style: styles.title }, '提取内容'),
        result.summary ? renderBody(result.summary) : null,
        items.map((item, index) => h('details', { key: item.item_id ?? index, style: styles.card, open: items.length === 1 },
          h('summary', { style: { ...styles.itemTitle, cursor: 'pointer' } }, item.title ?? item.topic ?? item.name ?? `条目 ${index + 1}`),
          h('dl', { className: 'pangea-asset-fields', style: { display: 'grid', gridTemplateColumns: 'minmax(100px, 140px) minmax(0, 1fr)', gap: '16px 20px', lineHeight: 1.7 } },
            Object.entries(fieldLabels).filter(([key]) => readable(item[key]).trim()).map(([key, label]) => h(React.Fragment, { key },
              h('dt', { style: { fontWeight: 650 } }, label), h('dd', { style: { margin: 0, overflowWrap: 'anywhere' } }, renderValue(item[key]))))),
          !['constraints', 'trigger', 'preconditions', 'applicable_modules', 'modules'].some(key => readable(item[key]).trim()) ? h('p', { style: styles.meta }, '适用条件：原文未明确，待确认。') : null)),
        result.warnings?.length ? h('section', { style: styles.card }, h('h3', null, '待确认事项'), renderValue(result.warnings)) : null,
        h('details', null, h('summary', { style: styles.meta }, '完整提取记录'), h('pre', { style: styles.pre }, JSON.stringify(result, null, 2))))
    }

    function assetCacheKey(cwd, page, pageSize, type, status, kind, query) {
      return JSON.stringify([cwd ?? '', page, pageSize, type, status, kind, query])
    }

    function clearAssetCacheForCwd(cache, cwd) {
      if (!cache) return
      const prefix = JSON.stringify([cwd ?? '']).slice(0, -1)
      for (const key of cache.keys()) {
        if (key.startsWith(prefix)) cache.delete(key)
      }
    }

    function AssetPanel({ ctx, scope, visible, assetCache }) {
      const cwd = resolveWorkspaceCwd(scope, ctx.sessions)
      const [state, setState] = React.useState(() => assetCache?.get(assetCacheKey(cwd, 1, 20, '', '', '', '')) ?? null)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const importPending = React.useRef(false)
      const detailPending = React.useRef('')
      const [detailLoading, setDetailLoading] = React.useState(false)
      const [page, setPage] = React.useState(1)
      const [pageSize, setPageSize] = React.useState(20)
      const [type, setType] = React.useState('')
      const [status, setStatus] = React.useState('')
      const [kind, setKind] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [queryDraft, setQueryDraft] = React.useState('')
      // Keep the current catalog visible while it refreshes in place. A tab
      // switch must not use another collection's count or empty result.
      const listKey = assetCacheKey(cwd, page, pageSize, type, status, kind, query)
      const [received, setReceived] = React.useState({ key:listKey, cwd, section:'library' })
      const [activeAsset, setActiveAsset] = React.useState(null)
      const navigation = React.useRef({ cwd, version: 0, assetId: '' })
      const loadSequence = React.useRef(0)
      if (navigation.current.cwd !== cwd) navigation.current = { cwd, version: navigation.current.version + 1, assetId: '' }
      function selectAsset(asset) {
        navigation.current = { cwd, version: navigation.current.version + 1, assetId: asset?.asset_id ?? '' }
        detailPending.current = ''
        setDetailLoading(false)
        setActiveAsset(asset)
      }
      function currentView(view) {
        return navigation.current.cwd === view.cwd && navigation.current.version === view.version
      }
      React.useEffect(() => {
        const cached = assetCache?.get(assetCacheKey(cwd, 1, 20, '', '', '', '')) ?? null
        setReceived({ key:assetCacheKey(cwd, 1, 20, '', '', '', ''), cwd, section:'library' })
        setState(cached); setActiveAsset(null); setDetails({}); setSelectedAssets({}); setImportBatch([]); setImportOpen(false); setImportFile(null); setImportPath(''); setImportTitle(''); setMergeImportFiles(true); setError(''); setNotice('')
      }, [cwd])
      const [detailTab, setDetailTab] = React.useState('content')
      const [details, setDetails] = React.useState({})
      const [reviewDrafts, setReviewDrafts] = React.useState({})
      const [importPath, setImportPath] = React.useState('')
      const [importFiles, setImportFiles] = React.useState([])
      const importFile = importFiles[0] ?? null
      function setImportFile(file) { setImportFiles(file ? [file] : []) }
      const [importBatch, setImportBatch] = React.useState([])
      const importFileInput = React.useRef(null)
      const [importOpen, setImportOpen] = React.useState(false)
      const [importType, setImportType] = React.useState('design')
      const [importTitle, setImportTitle] = React.useState('')
      const [mergeImportFiles, setMergeImportFiles] = React.useState(true)
      const [selectedAssets, setSelectedAssets] = React.useState({})
      const [editingAssetId, setEditingAssetId] = React.useState('')
      const editDialogRef = React.useRef(null)
      const editReturnFocus = React.useRef(null)
      const [archiveTarget, setArchiveTarget] = React.useState(null)
      const archiveDialog = React.useRef(null)
      React.useEffect(() => {
        if (!archiveTarget) return
        if (!currentView(archiveTarget.view) || visible === false) { setArchiveTarget(null); return }
        const dialog = archiveDialog.current
        if (!dialog?.open) dialog?.showModal?.()
        return () => dialog?.close?.()
      }, [archiveTarget, visible, cwd])
      function requestArchive(asset) {
        if (state?.features?.restore === false) {
          setArchiveTarget({ asset, view: navigation.current })
          return
        }
        void act('archive', { asset_id: asset.asset_id })
      }
      function closeArchive(confirmed = false) {
        const target = archiveTarget
        archiveDialog.current?.close?.()
        setArchiveTarget(null)
        if (confirmed && target && currentView(target.view) && !busy) void act('archive', { asset_id: target.asset.asset_id })
      }
      const [editTitle, setEditTitle] = React.useState('')
      const [editType, setEditType] = React.useState('')
      const [editRepositories, setEditRepositories] = React.useState('')
      const [editModules, setEditModules] = React.useState('')
      const [editLanguages, setEditLanguages] = React.useState('')
      const [expandedMethodology, setExpandedMethodology] = React.useState('')
      const [methodologyDetails, setMethodologyDetails] = React.useState({})
      const [methodologySources, setMethodologySources] = React.useState({})
      const [section, setSection] = React.useState('library')
      const [loading, setLoading] = React.useState(false)
      let savedExecution = {}
      try { savedExecution = JSON.parse(window.localStorage?.getItem(`pangea-execution:${cwd}`) ?? '{}') } catch {}
      const [executor, setExecutor] = React.useState(savedExecution.provider_id ?? '')
      const discovery = useAgentDiscovery(React, visible !== false && cwd, { auto: true })
      const executorOptions = discovery.providers
      const executorReady = !executor || executorOptions.some(item => item.id === executor && agentReady(item))
      const [modelOptions, setModelOptions] = React.useState([])
      const [selectedModel, setSelectedModel] = React.useState(savedExecution.provider_id ? savedExecution.agent_model ?? '' : savedExecution.model_route ? JSON.stringify(savedExecution.model_route) : '')
      const [modelLoading, setModelLoading] = React.useState(false)
      const [modelError, setModelError] = React.useState('')
      const [capFormOpen, setCapFormOpen] = React.useState(false)
      const [capManifestText, setCapManifestText] = React.useState('')
      const [capAttestNow, setCapAttestNow] = React.useState(true)
      const [capAttestedBy, setCapAttestedBy] = React.useState('')
      const [capAttestReason, setCapAttestReason] = React.useState('')
      const [expandedCapability, setExpandedCapability] = React.useState('')
      const [capabilityDetails, setCapabilityDetails] = React.useState({})
      const [capSearch, setCapSearch] = React.useState('')
      const [sheetImportOpen, setSheetImportOpen] = React.useState(false)
      const [sheetImportMode, setSheetImportMode] = React.useState('reference')
      const [sheetFile, setSheetFile] = React.useState(null)
      const [sheetPasteText, setSheetPasteText] = React.useState('')
      const [sheetTitle, setSheetTitle] = React.useState('')
      const [sheetTopologyTags, setSheetTopologyTags] = React.useState('')
      const [sheetEnvironmentScope, setSheetEnvironmentScope] = React.useState('')
      const [sheetSanitizeIps, setSheetSanitizeIps] = React.useState(false)
      const [sheetImportProgress, setSheetImportProgress] = React.useState(null)
      const [expandedReference, setExpandedReference] = React.useState('')
      const [referenceDetails, setReferenceDetails] = React.useState({})
      const [gitPackOpen, setGitPackOpen] = React.useState(false)
      const [officialGitUrl, setOfficialGitUrl] = React.useState('')
      const [officialGitBranch, setOfficialGitBranch] = React.useState('')
      const [officialPackDir, setOfficialPackDir] = React.useState('')
      const sheetFileInput = React.useRef(null)
      const selectedAssetIds = Object.keys(selectedAssets)

      React.useEffect(() => {
        if (!cwd || !selectedModel) return
        const choice = { provider_id: executor, ...(executor ? { agent_model: selectedModel } : { model_route: JSON.parse(selectedModel) }) }
        window.localStorage?.setItem(`pangea-execution:${cwd}`, JSON.stringify(choice))
      }, [cwd, executor, selectedModel])

      React.useEffect(() => {
        if (!cwd || visible === false) return undefined
        if (!executorReady) {
          setModelOptions([])
          setModelLoading(false)
          setModelError('')
          return undefined
        }
        const controller = new AbortController()
        setModelLoading(true); setModelOptions([]); setModelError('')
        const url = executor ? ACP_SETTINGS_API_PATH : `${API_PATH}?cwd=${encodeURIComponent(cwd)}&execution_options=1`
        void fetch(url, { signal: controller.signal, ...(executor ? { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'models', provider_id: executor, cwd }) } : {}) }).then(async response => {
          const body = await response.json()
          if (!response.ok || body.status !== 'ok') throw new Error(body.error ?? '模型列表读取失败')
          if (controller.signal.aborted) return
          if (executor && body.provider_id !== executor) throw new Error('返回的模型与所选 Agent 不一致，请重新检测。')
          const options = executor ? (body.models ?? []).map(item => ({ value: item.id, label: item.label ?? item.id }))
            : (body.models ?? []).filter(item => item.credential_configured).map(item => ({ value: JSON.stringify({ provider: item.provider, model: item.model }), label: item.label || `${item.provider} / ${item.model}` }))
          setModelOptions(options)
          setSelectedModel(current => options.some(item => item.value === current) ? current
            : executor && options.some(item => item.value === body.current_model) ? body.current_model
              : options.length === 1 ? options[0].value : '')
        }).catch(error => { if (!controller.signal.aborted) setModelError(error.message) })
          .finally(() => { if (!controller.signal.aborted) setModelLoading(false) })
        return () => controller.abort()
      }, [cwd, visible, executor, executorReady, executor && executorOptions])

      React.useEffect(() => {
        if (visible === false) return undefined
        document.body.setAttribute('data-pangea-product-mode', 'assets')
        return () => {
          if (document.body.getAttribute('data-pangea-product-mode') === 'assets') document.body.removeAttribute('data-pangea-product-mode')
        }
      }, [visible])

      React.useEffect(() => {
        if (!editingAssetId) return undefined
        const dialog = editDialogRef.current
        const focusable = () => Array.from(dialog?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex]:not([tabindex="-1"])') ?? [])
        focusable()[0]?.focus()
        const onKeyDown = event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            setEditingAssetId('')
            editReturnFocus.current?.focus?.()
            return
          }
          if (event.key !== 'Tab') return
          const targets = focusable()
          if (!targets.length) { event.preventDefault(); return }
          const first = targets[0], last = targets[targets.length - 1]
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [editingAssetId])

      const load = React.useCallback(async signal => {
        if (!cwd) return
        const view = navigation.current
        const sequence = ++loadSequence.current
        const isCurrent = () => !signal?.aborted && currentView(view) && sequence === loadSequence.current
        setLoading(true)
        try {
          let value = await requestState({ cwd, page, pageSize, type, status, kind, query, signal })
          if (isCurrent() && value.queue_recovery_pending) {
            value = await requestAction({ cwd, action: 'resume-queue', page, pageSize, type, status, kind, query })
          }
          if (!isCurrent()) return
          assetCache?.set(assetCacheKey(cwd, page, pageSize, type, status, kind, query), value)
          setError(''); setReceived({ key:listKey, cwd, section }); setState(value)
          if (view.assetId && detailPending.current !== view.assetId) {
            const fresh = await requestAssetDetail({ cwd, assetId: view.assetId, signal })
            if (isCurrent()) {
              setDetails(current => ({ ...current, [view.assetId]: fresh }))
              setActiveAsset(current => current?.asset_id === view.assetId ? fresh.asset : current)
            }
          }
        } catch (value) {
          if (isCurrent() && value?.name !== 'AbortError') setError(value instanceof Error ? value.message : String(value))
        } finally { if (sequence === loadSequence.current && !signal?.aborted) setLoading(false) }
      }, [cwd, page, pageSize, type, status, kind, query, activeAsset?.asset_id, section])

      React.useEffect(() => {
        if (visible === false || !cwd) return undefined
        const controller = new AbortController()
        void load(controller.signal)
        return () => controller.abort()
      }, [visible, cwd, load])

      const active = Boolean(
        state?.assets?.some(isExtracting) || isExtracting(activeAsset)
        || ['queued', 'running', 'finalizing'].includes(state?.methodologies?.generation_job?.status)
      )
      const pollingAssetIds = [...new Set([...(isExtracting(activeAsset) ? [activeAsset.asset_id] : []), ...assetsForPolling(state)])].slice(0, 100).sort().join('|')
      function assetsForPolling(value) { return (value?.assets ?? []).filter(isExtracting).map(asset => asset.asset_id) }
      React.useEffect(() => {
        if (!active || visible === false) return undefined
        const controller = new AbortController()
        let pending = false
        const poll = async () => {
          if (pending) return
          pending = true
          const view = navigation.current
          const sequence = loadSequence.current
          try {
            const assetIds = pollingAssetIds.split('|').filter(Boolean)
            if (!assetIds.length) { await load(controller.signal); return }
            const jobs = await requestJobs({ cwd, assetIds, signal: controller.signal })
            if (controller.signal.aborted || !currentView(view) || sequence !== loadSequence.current) return
            const merge = asset => Object.hasOwn(jobs, asset.asset_id) ? { ...asset, extraction_job: jobs[asset.asset_id] } : asset
            setState(current => current ? { ...current, assets: (current.assets ?? []).map(merge) } : current)
            setActiveAsset(current => current?.asset_id === view.assetId ? merge(current) : current)
            if (assetIds.some(assetId => !jobs[assetId] || !ACTIVE_JOB_STATUSES.has(jobs[assetId].status))
              || ['queued', 'running', 'finalizing'].includes(state?.methodologies?.generation_job?.status)) await load()
          } catch (value) {
            if (!controller.signal.aborted && currentView(view)) setError(value instanceof Error ? value.message : String(value))
          } finally { pending = false }
        }
        const timer = setInterval(() => { void poll() }, 1500)
        return () => { controller.abort(); clearInterval(timer) }
      }, [active, visible, load, pollingAssetIds])

      const sourceIds = section === 'methodologies'
        ? (state?.methodologies?.generation_job?.source_asset_ids ?? methodologyDetails[expandedMethodology]?.source_asset_ids ?? state?.methodologies?.items?.find(item => item.methodology_id === expandedMethodology)?.source_asset_ids ?? [])
        : []
      React.useEffect(() => {
        if (!cwd || !sourceIds.length) return undefined
        const controller = new AbortController()
        for (const assetId of sourceIds) {
          if (methodologySources[assetId]) continue
          void requestAssetDetail({ cwd, assetId, signal: controller.signal })
            .then(value => { if (!controller.signal.aborted) setMethodologySources(current => ({ ...current, [assetId]: value })) })
            .catch(value => { if (value?.name !== 'AbortError') setError(value instanceof Error ? value.message : String(value)) })
        }
        return () => controller.abort()
      }, [cwd, sourceIds.join('|')])

      async function act(action, payload = {}) {
        const view = navigation.current
        setBusy(true); setError(''); setNotice('')
        try {
          if (action === 'extract' || action === 'import') {
            const asset = (state?.assets ?? []).find(item => item.asset_id === payload.asset_id)
            if ((asset?.asset_type ?? payload.asset_type) !== 'coverage' && payload.provider_id === undefined) {
              if (!executorReady) throw new Error(discovery.message || '原执行器不可用，请重新选择。')
              if (modelLoading || modelError) throw new Error(modelError || '正在读取可用模型，请稍候')
              if (!selectedModel && (!executor || modelOptions.length)) throw new Error('请在 AI 助手中选择模型')
              payload = { ...payload, provider_id: executor,
                ...(executor ? { agent_model: selectedModel || undefined } : { model_route: JSON.parse(selectedModel) }) }
            }
          }
          const value = await requestAction({ cwd, action, payload, page, pageSize, type, status, kind, query })
          clearAssetCacheForCwd(assetCache, cwd)
          if (!currentView(view)) return false
          ++loadSequence.current
          if (action === 'stop') {
            const merge = asset => asset.asset_id === payload.asset_id ? { ...asset, extraction_job: value.job } : asset
            setState(current => current ? { ...current, assets: (current.assets ?? []).map(merge) } : current)
            setActiveAsset(current => current ? merge(current) : current)
            await load()
            if (!currentView(view)) return false
          } else {
            setReceived({ key:listKey, cwd, section })
            setState(value)
          }
          if (value.imported_asset_id) {
            const detail = await requestAssetDetail({ cwd, assetId: value.imported_asset_id })
            if (!currentView(view)) return false
            setDetails(current => ({ ...current, [value.imported_asset_id]: detail })); selectAsset(detail.asset)
          }
          if (action === 'archive' && payload.asset_id) setSelectedAssets(values => {
            const next = { ...values }; delete next[payload.asset_id]; return next
          })
          if (payload.asset_id && action !== 'stop') setDetails(current => {
            const next = { ...current }; delete next[payload.asset_id]; return next
          })
          if (action === 'archive' || action === 'restore') { selectAsset(null); setEditingAssetId('') }
          if (!['archive', 'restore', 'stop'].includes(action) && payload.asset_id && activeAsset?.asset_id === payload.asset_id) {
            try {
              const detail = await requestAssetDetail({ cwd, assetId: payload.asset_id })
              if (!currentView(view)) return false
              setDetails(current => ({ ...current, [payload.asset_id]: detail }))
              setActiveAsset(current => current?.asset_id === payload.asset_id ? detail.asset : current)
              setSelectedAssets(current => {
                if (!current[payload.asset_id]) return current
                const next = { ...current }
                if (detail.asset.status === 'available') next[payload.asset_id] = detail.asset
                else delete next[payload.asset_id]
                return next
              })
            } catch (error) { if (currentView(view)) setError(`操作已保存，但详情刷新失败：${error instanceof Error ? error.message : String(error)}`) }
          }
          if (action === 'generate_methodology' && value.methodologies?.generation_job?.session_id) {
            setSection('methodologies')
            setNotice('方法论候选会话已启动。候选提交后会进入待启用状态。')
            await openAnalysisSession(ctx, value.methodologies.generation_job.session_id)
          } else {
            setNotice(action === 'import' ? '文件已导入，可在详情中查看处理记录和提取内容。'
              : action === 'extract' ? '提取请求已处理，请查看资产状态；结构化提取完成后即可审核或选用。'
                : action === 'stop' ? value.completed === true || value.job?.status === 'completed' ? '提取已完成，结果已保存。' : '提取已停止，原始材料和已有结果已保留。可稍后重新处理。'
                  : action === 'review' || action === 'review_items' ? '审核结果已保存。'
                  : action === 'enable_methodology' ? '方法论已启用，后续新 Run 可以冻结引用。'
                    : action === 'disable_methodology' ? '方法论已停用，后续新 Run 不再引用。'
                      : action === 'restore' ? '资产已恢复。'
                        : action === 'update_metadata' ? '资产信息已更新；修改分类后请重新解析原文件。'
                          : state?.features?.restore === false ? '资产已归档。' : '资产已移出资产库，可在“已删除 / 已归档”中恢复。')
          }
          return true
        } catch (value) { if (currentView(view)) setError(value instanceof Error ? value.message : String(value)); return false }
        finally { setBusy(false) }
      }

      function fileAsBase64(file) {
        return new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error ?? new Error('无法读取所选文件'))
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
          reader.readAsDataURL(file)
        })
      }

      async function importSourcePayload(file = importFile) {
        const payload = { asset_type: importType, title: importFiles.length > 1 ? '' : importTitle.trim() }
        if (file) {
          if (file.size === 0) throw new Error('所选文件为空，请选择有内容的文件。')
          if (file.size > MAX_IMPORT_BYTES) throw new Error('导入文件超过 24 MiB 限制，请选择较小的文件。')
          payload.file_name = file.name
          payload.file_data = await fileAsBase64(file)
        } else {
          payload.path = importPath.trim()
        }
        return payload
      }

      async function submitImport() {
        if (importPending.current || busy || (!importFile && !importPath.trim()) || importFileIssue || !importEnvironmentReady) return
        importPending.current = true
        const view = navigation.current
        setBusy(true); setError(''); setNotice('')
        try {
          if (mergeActive) {
            const encodedFiles = []
            for (const file of importFiles) {
              if (!currentView(view)) return
              encodedFiles.push({ file_name: file.name, file_data: await fileAsBase64(file) })
            }
            if (!currentView(view)) return
            const payload = {
              asset_type: importType,
              title: importTitle.trim(),
              merge: true,
              files: encodedFiles,
            }
            const saved = await act('import', payload)
            if (!saved) return
            setSection('library'); setPage(1); setType(''); setStatus(''); setKind(''); setQuery(''); setQueryDraft('')
            setImportPath(''); setImportFile(null); setImportTitle(''); setImportOpen(false)
            return
          }
          if (importFiles.length > 1) {
            const files = [...importFiles]
            let results = files.map(file => ({ name: file.name, status: 'pending' }))
            const update = (index, value) => {
              results = results.map((result, current) => current === index ? { ...result, ...value } : result)
              if (currentView(view)) setImportBatch(results)
            }
            setImportBatch(results)
            const execution = importType === 'coverage' ? {} : { provider_id: executor,
              ...(executor ? { agent_model: selectedModel || undefined } : { model_route: JSON.parse(selectedModel) }) }
            for (let index = 0; index < files.length; index++) {
              if (!currentView(view)) break
              update(index, { status: 'uploading' })
              try {
                const payload = { ...await importSourcePayload(files[index]), ...execution, batch: true }
                if (!currentView(view)) break
                const value = await requestAction({ cwd, action: 'import', payload })
                clearAssetCacheForCwd(assetCache, cwd)
                update(index, { status: 'submitted', asset_id: value.imported_asset_id })
              } catch (value) { update(index, { status: 'failed', error: value instanceof Error ? value.message : String(value) }) }
            }
            if (!currentView(view)) return
            const submitted = results.filter(result => result.status === 'submitted').length
            const failed = results.filter(result => result.status === 'failed').length
            setNotice(`已提交 ${submitted} / ${files.length} 个文件${failed ? `，${failed} 个导入失败，可查看下方原因并重新选择文件` : ''}。提取在后台排队执行，可继续使用资产库。`)
            setSection('library'); setPage(1); setType(''); setStatus(''); setKind(''); setQuery(''); setQueryDraft('')
            setImportPath(''); setImportFile(null); setImportTitle(''); setImportOpen(false)
            await load()
            return
          }
          const payload = await importSourcePayload()
          if (!currentView(view)) return
          const saved = await act('import', payload)
          if (!saved) return
          setSection('library'); setPage(1); setType(''); setStatus(''); setKind(''); setQuery(''); setQueryDraft('')
          setImportPath(''); setImportFile(null); setImportTitle(''); setImportOpen(false)
        } catch (value) { if (currentView(view)) setError(value instanceof Error ? value.message : String(value)) }
        finally { importPending.current = false; setBusy(false) }
      }

      function startEdit(asset, event) {
        editReturnFocus.current = event?.currentTarget ?? (typeof document !== 'undefined' ? document.activeElement : null)
        setEditingAssetId(asset.asset_id)
        setEditTitle(asset.title)
        setEditType(asset.asset_type)
        setEditRepositories((asset.repository_ids ?? []).join(', '))
        setEditModules((asset.module_tags ?? []).join(', '))
        setEditLanguages((asset.language_tags ?? []).join(', '))
      }

      function valuesFromText(value) {
        return value.split(',').map(item => item.trim()).filter(Boolean)
      }

      async function saveEdit(assetId) {
        const saved = await act('update_metadata', {
          asset_id: assetId,
          title: editTitle.trim(),
          asset_type: editType,
          repository_ids: valuesFromText(editRepositories),
          module_tags: valuesFromText(editModules),
          language_tags: valuesFromText(editLanguages),
        })
        if (saved) setEditingAssetId('')
      }

      function downloadFailureRecord(detail) {
        if (!detail?.failure_record) return
        const blob = new Blob([`${JSON.stringify(detail.failure_record, null, 2)}\n`], { type: 'application/json' })
        const href = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = href
        anchor.download = `${detail.failure_record.asset_id}-failure.json`
        anchor.click()
        URL.revokeObjectURL(href)
      }

      function toggleSelectedAsset(assetId) {
        setSelectedAssets(values => {
          const next = { ...values }
          if (next[assetId]) delete next[assetId]
          else next[assetId] = assets.find(item => item.asset_id === assetId) ?? activeAsset
          return next
        })
      }

      function createRunFromSelection() {
        if (!ctx.pangea?.requestRunCreation || selectedAssetIds.length === 0) return
        ctx.pangea.requestRunCreation(scope, { assetIds: selectedAssetIds })
        setNotice(`已把 ${selectedAssetIds.length} 个资产加入新分析。`)
      }

      async function toggle(assetId, refresh = false) {
        if (detailPending.current === assetId) return
        setError('')
        selectAsset(details[assetId]?.asset ?? assets.find(item => item.asset_id === assetId) ?? { asset_id: assetId, title: '正在加载资产…' })
        const view = navigation.current
        if (!refresh) setDetailTab('content')
        setEditingAssetId('')
        if (details[assetId] && !refresh) return
        detailPending.current = assetId
        setDetailLoading(true)
        try {
          const value = await requestAssetDetail({ cwd, assetId })
          if (!currentView(view)) return
          setDetails(current => ({ ...current, [assetId]: value }))
          setActiveAsset(current => current?.asset_id === assetId ? value.asset : current)
        } catch (value) { if (currentView(view)) setError(value instanceof Error ? value.message : String(value)) }
        finally { if (currentView(view) && detailPending.current === assetId) { detailPending.current = ''; setDetailLoading(false) } }
      }

      function reviewItemsFor(assetId, detail) {
        const sourceItems = Array.isArray(detail?.result?.items) ? detail.result.items : []
        const saved = new Map((detail?.review?.items ?? []).map(item => [item.item_id, item]))
        const drafts = reviewDrafts[assetId] ?? {}
        return sourceItems.map(item => {
          const current = drafts[item.item_id] ?? saved.get(item.item_id) ?? { decision: 'pending', note: '' }
          return { ...item, decision: current.decision ?? 'pending', note: current.note ?? '' }
        })
      }

      function updateReviewDraft(assetId, itemId, field, value) {
        setReviewDrafts(current => ({
          ...current,
          [assetId]: {
            ...(current[assetId] ?? {}),
            [itemId]: { ...(details[assetId]?.review?.items ?? []).find(item => item.item_id === itemId), ...(current[assetId]?.[itemId] ?? {}), [field]: value },
          },
        }))
      }

      async function saveReviewItems(assetId, detail) {
        const items = reviewItemsFor(assetId, detail)
        const saved = await act('review_items', {
          asset_id: assetId,
          revision: detail.asset.revision,
          result_sha256: detail.review.result_sha256,
          decisions: items.map(item => ({ item_id: item.item_id, decision: item.decision, note: item.note })),
        })
        if (saved) setReviewDrafts(current => { const next = { ...current }; delete next[assetId]; return next })
      }

      async function toggleMethodology(methodologyId) {
        if (expandedMethodology === methodologyId) { setExpandedMethodology(''); return }
        setExpandedMethodology(methodologyId)
        if (methodologyDetails[methodologyId]) return
        try {
          const value = await requestMethodologyDetail({ cwd, methodologyId })
          setMethodologyDetails(current => ({ ...current, [methodologyId]: value.methodology }))
        } catch (value) { setError(value instanceof Error ? value.message : String(value)) }
      }

      async function toggleCapability(capabilityId) {
        if (expandedCapability === capabilityId) { setExpandedCapability(''); return }
        setExpandedCapability(capabilityId)
        if (capabilityDetails[capabilityId]) return
        try {
          const value = await requestCapabilityDetail({ cwd, capabilityId })
          setCapabilityDetails(current => ({ ...current, [capabilityId]: value.capability }))
        } catch (value) { setError(value instanceof Error ? value.message : String(value)) }
      }

      async function toggleReference(referenceId) {
        if (expandedReference === referenceId) { setExpandedReference(''); return }
        setExpandedReference(referenceId)
        if (referenceDetails[referenceId]) return
        try {
          const value = await requestCommandReferenceDetail({ cwd, referenceId })
          setReferenceDetails(current => ({ ...current, [referenceId]: value.reference }))
        } catch (value) { setError(value instanceof Error ? value.message : String(value)) }
      }

      async function runCapabilityAction(action, payload, successMessage) {
        const view = navigation.current
        setBusy(true); setError(''); setNotice('')
        try {
          const value = await requestAction({ cwd, action, payload })
          clearAssetCacheForCwd(assetCache, cwd)
          if (!currentView(view)) return null
          setState(current => current ? { ...current, test_capabilities: value.test_capabilities } : { status: 'ok', assets: [], test_capabilities: value.test_capabilities })
          if (value.saved_capability?.id) {
            setCapabilityDetails(current => ({ ...current, [value.saved_capability.id]: value.saved_capability }))
          }
          if (value.saved_reference?.id) {
            setReferenceDetails(current => ({ ...current, [value.saved_reference.id]: value.saved_reference }))
          }
          if (value.deleted_id) {
            setCapabilityDetails(current => { const next = { ...current }; delete next[value.deleted_id]; return next })
            if (expandedCapability === value.deleted_id) setExpandedCapability('')
          }
          if (value.deleted_reference_id) {
            setReferenceDetails(current => { const next = { ...current }; delete next[value.deleted_reference_id]; return next })
            if (expandedReference === value.deleted_reference_id) setExpandedReference('')
          }
          if (value.resolution?.card_id) {
            setCapabilityDetails(current => { const next = { ...current }; delete next[value.resolution.card_id]; return next })
          }
          if (action === 'sync_official_knowledge_pack') {
            setCapabilityDetails({})
            setReferenceDetails({})
          }
          if (typeof successMessage === 'function') setNotice(successMessage(value))
          else if (successMessage) setNotice(successMessage)
          return value
        } catch (value) {
          if (currentView(view)) setError(value instanceof Error ? value.message : String(value))
          return null
        } finally { setBusy(false) }
      }

      async function submitSpreadsheetImport() {
        if (busy) return
        setError('')
        setNotice('')
        let fileBase64 = ''
        if (sheetFile) {
          if (sheetFile.size === 0) {
            const msg = '所选文件为空，请重新选择有内容的 Excel 或 CSV 文件。'
            setSheetImportProgress({ phase: 'error', message: msg })
            setError(msg)
            return
          }
          if (sheetFile.size > 24 * 1024 * 1024) {
            const msg = '表格文件超过 24 MiB 限制，请拆分或导出为更小的 .xlsx / .csv 后再导入。'
            setSheetImportProgress({ phase: 'error', message: msg })
            setError(msg)
            return
          }
          setBusy(true)
          setSheetImportProgress({
            phase: 'reading',
            message: `步骤 1/2：正在读取本地文件「${sheetFile.name}」（${Math.max(1, Math.round(sheetFile.size / 1024))} KB）…`,
          })
          try {
            fileBase64 = await fileAsBase64(sheetFile)
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err)
            const msg = `读取本地文件失败（${detail}）。如果该 Excel 正在被 WPS/Excel 占用，请先关闭文件或直接复制单元格内容粘贴导入。`
            setSheetImportProgress({ phase: 'error', message: msg })
            setError(msg)
            setBusy(false)
            return
          }
        }
        const payload = {
          file_name: sheetFile?.name ?? '',
          file_content_base64: fileBase64,
          raw_text: sheetFile ? '' : sheetPasteText,
          topology_tags: sheetTopologyTags.trim(),
          environment_scope: sheetEnvironmentScope.trim(),
        }
        setSheetImportProgress({
          phase: 'uploading',
          message: sheetFile
            ? `步骤 2/2：正在本机解析「${sheetFile.name}」并写入本地知识包（同步处理，完成后立即展示）…`
            : '正在本机解析粘贴表格并写入本地知识包（同步处理，完成后立即展示）…',
        })
        if (sheetImportMode === 'reference') {
          const value = await runCapabilityAction(
            'import_command_reference',
            {
              ...payload,
              title: sheetTitle.trim(),
              sanitize_ips: sheetSanitizeIps,
            },
            res => {
              const ref = res.saved_reference ?? {}
              const sheetCount = Array.isArray(ref.sheets) && ref.sheets.length ? `${ref.sheets.length} 个工作表、` : ''
              const warnNote = ref.warnings?.length ? `（${ref.warnings.length} 条提示）` : ''
              return `已导入操作命令参考表「${ref.title || ref.id}」（共 ${sheetCount}${ref.entry_count ?? 0} 条记录${warnNote}），已立即可供真机核验按适用组网查阅。`
            },
          )
          if (value) {
            setSheetImportProgress(null)
            if (value.saved_reference?.id) setExpandedReference(value.saved_reference.id)
            setSheetFile(null)
            setSheetPasteText('')
            setSheetTitle('')
            setSheetImportOpen(false)
            if (sheetFileInput.current) sheetFileInput.current.value = ''
          } else {
            setSheetImportProgress(prev => prev?.phase === 'error' ? prev : { phase: 'error', message: '导入未成功，请查看上方或下方报错详情。' })
          }
          return
        }
        const value = await runCapabilityAction(
          'import_capabilities_spreadsheet',
          {
            ...payload,
            attest: capAttestNow,
            attested_by: capAttestedBy.trim(),
            reason: capAttestReason.trim(),
          },
          res => {
            const batch = res.batch_result ?? {}
            const failNote = batch.failed_count ? `；${batch.failed_count} 条校验未通过：${(batch.errors ?? []).map(e => `${e.label}（${e.error}）`).join('；')}` : ''
            return `已从表格导入 ${batch.saved_count ?? 0} 条${capAttestNow ? '已背书正式' : '草稿'}手段${failNote}。`
          },
        )
        if (value && !(value.batch_result?.failed_count > 0)) {
          setSheetImportProgress(null)
          setSheetFile(null)
          setSheetPasteText('')
          setSheetImportOpen(false)
          if (sheetFileInput.current) sheetFileInput.current.value = ''
        } else if (!value) {
          setSheetImportProgress(prev => prev?.phase === 'error' ? prev : { phase: 'error', message: '导入未成功，请查看上方报错详情。' })
        } else {
          setSheetImportProgress(null)
        }
      }

      async function submitCapabilityBatch() {
        const value = await runCapabilityAction(
          'import_capabilities_batch',
          {
            manifest_text: capManifestText,
            attest: capAttestNow,
            attested_by: capAttestedBy.trim(),
            reason: capAttestReason.trim(),
          },
          res => {
            const batch = res.batch_result ?? {}
            const failNote = batch.failed_count ? `；${batch.failed_count} 条校验未通过：${(batch.errors ?? []).map(e => `${e.label}（${e.error}）`).join('；')}` : ''
            return `已入库 ${batch.saved_count ?? 0} 条${capAttestNow ? '已背书正式' : '草稿'}手段${failNote}。新创建的代码分析与真机核验可按需选用。`
          },
        )
        if (value && !(value.batch_result?.failed_count > 0)) {
          setCapManifestText('')
          setCapFormOpen(false)
        }
      }

      const pendingList = cwd !== received.cwd || (listKey !== received.key && (section !== 'library' || received.section !== 'library'))
      const pagination = (!pendingList && state?.pagination) || { page, page_size: pageSize, total: 0, total_pages: 1 }
      const assets = pendingList ? [] : state?.assets ?? []
      const summary = state?.summary ?? {}
      const methodologies = state?.methodologies?.items ?? []
      const testCapabilitiesState = state?.test_capabilities ?? { available: true, items: [], counts: { total: 0, formal: 0, verified: 0, attested: 0, draft: 0 } }
      const selectedHistoricalIds = selectedAssetIds.filter(assetId => {
        const asset = selectedAssets[assetId]
        return asset?.asset_type === 'historical_defect' && asset?.status === 'available'
      })
      const b08Mode = section !== 'library' && !importOpen
      const showLibrary = section === 'library' && !importOpen
      const displayAssets = activeAsset ? [activeAsset] : assets
      const hasAppliedFilters = Boolean(type || kind || query || (section === 'library' && status))
      const searchEmptyState = showLibrary && !activeAsset && state && !pendingList && !loading && !error && hasAppliedFilters && pagination.total === 0
      const searchFilterLabel = [
        type ? TYPES.find(([value]) => value === type)?.[1] : '',
        status ? STATUS_FILTERS.find(([value]) => value === status)?.[1] : '',
      ].filter(Boolean).join(' / ')
      const hasFilters = hasAppliedFilters || Boolean(queryDraft)
      const waitingForAssets = (!state || (showLibrary && pendingList)) && !error
      const emptyCatalogError = Boolean(error && showLibrary && !activeAsset && !displayAssets.length)
      function clearFilters() {
        setPage(1); setType(''); setKind(''); setQuery(''); setQueryDraft('')
        setStatus(section === 'review' ? 'awaiting_review' : section === 'archived' ? 'archived' : '')
      }
      function navigate(value) {
        setSection(value)
        selectAsset(null)
        setImportOpen(false); setCapFormOpen(false); setSheetImportOpen(false); setGitPackOpen(false); setEditingAssetId('')
        setPage(1); setQuery(''); setQueryDraft(''); setType(''); setKind('')
        setStatus(value === 'review' ? 'awaiting_review' : value === 'archived' ? 'archived' : '')
        setError(''); setNotice('')
      }
      const assistantAsset = importOpen ? null : activeAsset
      const job = assistantAsset?.extraction_job
      const jobLabel = { waiting: '等待空闲执行位', preparing: '准备中', queued: '排队中', running: '正在提取', finalizing: '保存结果', repairing: '修正类型', stopping: '正在停止', needs_attention: '需要处理', completed: '已完成', failed: '处理失败', interrupted: '已停止 / 中断', stopped: '已停止' }
      const modelLabel = job?.model ? typeof job.model === 'string' ? job.model : `${job.model.provider} / ${job.model.model}` : ''
      function jobProgress(value, { showStatus = true } = {}) {
        if (!value) return null
        const active = ACTIVE_JOB_STATUSES.has(value.status)
        const elapsed = Number.isFinite(value.elapsed_ms) ? elapsedTime(0, value.elapsed_ms) : value.started_at || value.queued_at ? elapsedTime(value.started_at || value.queued_at, value.completed_at || Date.now()) : ''
        const activity = value.last_activity_at || value.events?.at(-1)?.at
        const idle = Number.isFinite(value.idle_ms) ? elapsedTime(0, value.idle_ms) : activity ? elapsedTime(activity, value.completed_at || Date.now()) : ''
        const phase = showStatus ? value.phase_label || jobLabel[value.status] || '等待处理' : value.phase_label !== jobLabel[value.status] ? value.phase_label : ''
        const summary = [phase, value.queue_position ? `队列第 ${value.queue_position} 个` : '', elapsed ? `已用时 ${elapsed}` : ''].filter(Boolean).join(' · ')
        if (!summary && !(active && idle) && !value.warning) return null
        return h('div', { 'aria-label': '提取进度', style: { ...styles.meta, marginBottom: 12 } },
          summary ? h('div', null, summary) : null,
          active && idle ? h('div', null, `最近活动距今 ${idle}${value.diagnostics?.toolCalls ? ` · 已调用工具 ${value.diagnostics.toolCalls} 次` : ''}`) : null,
          value.warning ? h('p', { role: 'status', style: { color: '#875400' } }, value.warning) : null)
      }
      function jobEmptyText(value) {
        if (value.status === 'completed') return '处理结果已保存，可在资产详情中查看。'
        if (['stopped', 'interrupted'].includes(value.status)) return '提取已停止，原始材料和已有结果已保留。'
        if (value.status === 'failed') return '本次提取未完成，请查看错误信息后重新处理。'
        if (value.status === 'needs_attention') return '提取结果需要处理，可继续修正或重新提取。'
        if (['waiting', 'queued'].includes(value.status)) return '任务已进入队列，轮到后会自动开始；可以返回资产库继续导入。'
        return '尚未收到文字处理记录。阶段与最近活动时间会持续更新，可以返回资产库或手动停止。'
      }
      const renderJob = value => detailLog(value)

      const coverageOnly = (importOpen ? importType : activeAsset?.asset_type) === 'coverage'
      const isExampleType = importOpen && importType === 'test_case_example'
      const canMergeImport = isExampleType && importFiles.length > 1
      const mergeActive = canMergeImport && mergeImportFiles
      const acceptFormats = coverageOnly
        ? '.xlsx,.json'
        : isExampleType
          ? '.md,.txt,.pdf,.docx,.xlsx,.py,.sh,.bash'
          : '.md,.txt,.pdf,.docx,.xlsx'
      const totalImportBytes = importFiles.reduce((sum, file) => sum + (file?.size ?? 0), 0)
      const importTypes = TYPES.filter(([value]) => value && (!state?.asset_types?.length || state.asset_types.includes(value)))
      const generalImportTypes = importTypes.filter(([value]) => value !== 'coverage')
      const defaultGeneralType = generalImportTypes.find(([value]) => value === 'design')?.[0] ?? generalImportTypes[0]?.[0] ?? ''
      let importFileIssue = ''
      let importFileIssueTitle = ''
      if (mergeActive) {
        const emptyFiles = importFiles.filter(file => file?.size === 0)
        const nonMergeable = importFiles.filter(file => !MERGEABLE_EXAMPLE_EXTENSIONS.has(fileExtension(file?.name)))
        if (emptyFiles.length) {
          importFileIssueTitle = '文件内容为空'
          importFileIssue = `以下所选文件为空，请移除后重试：${emptyFiles.map(file => file.name).join('、')}。`
        } else if (nonMergeable.length) {
          importFileIssueTitle = '包含不支持合并的文件类型'
          importFileIssue = `资产合一仅支持脚本与纯文本文件（.py、.sh、.bash、.md、.txt）；包含 ${nonMergeable.map(file => file.name).join('、')}，请取消勾选“合并为单个资产”后分别导入。`
        } else if (totalImportBytes > MAX_IMPORT_BYTES) {
          importFileIssueTitle = '合并文件超过上传限制'
          importFileIssue = `当前所选 ${importFiles.length} 个文件总计 ${formatBytes(totalImportBytes)}，超过 24 MiB 限制；请拆分为多个合集或取消合并。`
        }
      } else if (importFiles.length === 1 && importFile) {
        if (importFile.size === 0) {
          importFileIssueTitle = '文件内容为空'
          importFileIssue = '所选文件为空，请选择有内容的文件。'
        } else if (importFile.size > MAX_IMPORT_BYTES) {
          importFileIssueTitle = '文件超过上传限制'
          importFileIssue = `当前文件为 ${(importFile.size / (1024 * 1024)).toFixed(1)} MiB；请选择不超过 24 MiB 的文件。`
        } else if (!coverageOnly && !isExampleType && EXAMPLE_SCRIPT_EXTENSIONS.has(fileExtension(importFile.name))) {
          importFileIssueTitle = '文件类型与资料分类不匹配'
          importFileIssue = 'Python / Shell 脚本仅支持作为「示例用例」导入，请将资料类型切换为「示例用例」或重新选择文件。'
        }
      } else if (importFiles.length > 1 && !coverageOnly && !isExampleType) {
        const scriptFiles = importFiles.filter(file => EXAMPLE_SCRIPT_EXTENSIONS.has(fileExtension(file?.name)))
        if (scriptFiles.length) {
          importFileIssueTitle = '文件类型与资料分类不匹配'
          importFileIssue = `Python / Shell 脚本（${scriptFiles.map(file => file.name).join('、')}）仅支持作为「示例用例」导入。`
        }
      }
      const importMergeHint = mergeActive && !importFileIssue && (importFiles.length > 20 || totalImportBytes > 200 * 1024)
        ? `当前合并了 ${importFiles.length} 个文件（共 ${formatBytes(totalImportBytes)}），体积较大时建议按模块拆分为若干合集，以提升单次结构化提取的完整度。`
        : ''
      const importEnvironmentReady = coverageOnly || (!modelLoading && !modelError
        && executorReady
        && (executor ? !modelOptions.length || Boolean(selectedModel) : Boolean(selectedModel)))
      function openImport() {
        selectAsset(null); setImportOpen(true); setImportBatch([]); setNotice(''); setError('')
        setImportType(current => importTypes.some(([value]) => value === current) ? current : defaultGeneralType || importTypes[0]?.[0] || '')
      }
      function closeImport() {
        selectAsset(null); setImportOpen(false); setEditingAssetId(''); setError(''); setNotice('')
      }
      const materialIcon = (chart = false) => ctx?.pangea?.ui?.MaterialIllustration
        ? h(ctx.pangea.ui.MaterialIllustration, { chart })
        : h('span', { className: 'pangea-asset-empty-icon', 'aria-hidden': true }, emptyIcon())
      const designedDetail = activeAsset && ['design', 'requirement', 'reference', 'test_case_example', 'coverage'].includes(activeAsset.asset_type)
      const detailHeaderActions = designedDetail && activeAsset.asset_type === 'design' && activeAsset.status === 'available' && !activeAsset.result_stale && (!activeAsset.extraction_job || activeAsset.extraction_job.status === 'completed')
      const showAssistant = importOpen || Boolean(activeAsset && !designedDetail && !b08Mode)
      const processingSettings = h('div', null,
        h('p', { style: styles.meta }, importOpen ? '用于这次提取。原始材料与处理结果分别保留。' : '用于下一次处理；切换配置不会影响已有结果。'),
        h('label', { style: { display: 'block', marginTop: importOpen ? 10 : 20 } }, 'Agent',
          h('select', { 'aria-label': '资产解析执行器', style: { ...styles.input, width: '100%', marginTop: 8 }, value: executor, disabled: busy, onChange: event => { setExecutor(event.target.value); setSelectedModel('') } },
            h('option', { value: '' }, '内置 API'),
            executor && !executorOptions.some(item => item.id === executor) && h('option', { value: executor, disabled: true },
              discovery.loading ? '正在读取外部 Agent…' : '原执行器不可用'),
            executorOptions.map(item => h('option', { key: item.id, value: item.id, disabled: !agentReady(item) },
              agentReady(item) ? item.label : `${item.label}（未就绪）`)))),
        h('div', { style: styles.meta },
          (discovery.error || (executor && !executorReady)) && h('span', { role: 'status' }, discovery.message || '原执行器不可用，请重新选择。'),
          h('button', { type: 'button', style: styles.button, disabled: busy || discovery.loading, onClick: discovery.refresh },
            discovery.loading ? '检测中…' : '重新检测外部 Agent')),
        h('label', { style: { display: 'block', marginTop: importOpen ? 4 : 16 } }, '模型',
          h('select', { 'aria-label': '资产解析模型', style: { ...styles.input, width: '100%', marginTop: 8 }, value: selectedModel, disabled: busy || modelLoading || !executorReady, onChange: event => setSelectedModel(event.target.value) },
            h('option', { value: '' }, !executorReady ? '请先选择可用执行器' : modelLoading ? '读取模型中…' : executor && !modelOptions.length ? '执行器默认模型' : !modelOptions.length ? '尚未配置可用模型' : '选择模型'), modelOptions.map(item => h('option', { key: item.value, value: item.value }, item.label)))),
        modelError ? h('p', { role: 'alert', style: styles.error }, modelError) : null,
        !importOpen && !modelLoading && !modelError && !executor && !modelOptions.length ? h('p', { style: styles.meta }, '当前没有已配置的 API 模型。可选择可用 Agent，或前往设置配置模型。') : null,
        importOpen ? h('div', { className: `pangea-asset-readiness${importEnvironmentReady ? ' is-ready' : ' is-blocked'}`, role: modelError ? 'alert' : 'status' },
          h('div', { className: 'pangea-asset-readiness-title' }, h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, 'aria-hidden': true }, h('circle', { cx: 12, cy: 12, r: 9 }), importEnvironmentReady ? h('path', { d: 'm8 12 2.5 2.5L16 9' }) : h('path', { d: 'M12 7v6m0 4h.01' })),
            h('strong', null, importEnvironmentReady ? '处理环境已就绪' : modelLoading ? '正在检查处理环境' : modelError ? '无法读取处理环境' : '尚未配置可用模型')),
          h('p', null, importEnvironmentReady ? '提取完成后可在详情中核对结果。' : modelLoading ? '正在读取可用模型，请稍候。' : modelError ? modelError : '请配置内置模型，或选择已加载的外部 Agent。'),
          !executor && !importEnvironmentReady && !modelLoading ? h('button', { type: 'button', className: 'pangea-asset-open-settings', onClick: () => window.dispatchEvent(new CustomEvent('pangea:open-model-settings', { detail: { mode: 'internal' } })) }, '打开设置') : null) : null,
        importOpen ? h('p', { style: { ...styles.meta, fontSize: 12, marginTop: 16 } }, '设置变化用于后续处理，不影响已有结果。') : null)
      const assistant = showAssistant ? h('aside', { className: 'pangea-asset-assistant', 'aria-label': '资产 AI 助手' },
        h('h2', { style: { ...styles.itemTitle, margin: 0 } }, importOpen ? coverageOnly ? '覆盖率资料' : '处理设置' : '处理记录'),
        coverageOnly && importOpen ? h('div', { className: 'pangea-asset-coverage-info' },
          h('span', { className: 'pangea-asset-coverage-icon', 'aria-hidden': true }, assetFileIcon('coverage')),
          h('h3', null, '保留执行记录', h('br'), '再核对源码范围'),
          h('p', null, '文件由本机直接解析。导入后，可浏览函数、代码行或分支记录。'),
          h('hr'),
          h('p', null, '是否适用于某次分析，需核对文件路径、版本与源码匹配。'))
        : coverageOnly ? h('p', { style: styles.meta }, '覆盖率文件由本机直接解析，无需选择 Agent 或模型。')
          : importOpen ? processingSettings : h('details', { style: { marginTop: 16 } }, h('summary', null, '重新处理设置'), processingSettings),
        !importOpen ? h('h3', { style: { ...styles.meta, marginTop: 24 } }, assistantAsset?.title) : null,
        job ? h(React.Fragment, null,
          h('p', { style: { fontWeight: 650 } }, jobLabel[job.status] ?? '等待处理'),
          h('p', { style: styles.meta }, `${job.provider_id ? executorOptions.find(item => item.id === job.provider_id)?.label ?? job.provider_id : modelLabel ? '内置 API' : '文件解析'}${modelLabel ? ` · ${modelLabel}` : ''}`),
          renderJob(job),
          job.status === 'needs_attention' ? h('button', { type: 'button', style: styles.button, disabled: busy, onClick: () => { void act('extract', { asset_id: assistantAsset.asset_id, provider_id: job.provider_id, ...(job.provider_id ? { agent_model: job.model } : { model_route: job.model }) }) } }, '原会话继续修正') : null,
          ['failed', 'interrupted', 'stopped', 'needs_attention'].includes(job.status) ? h('button', { type: 'button', style: { ...styles.button, ...styles.primary }, disabled: busy, onClick: () => { void act('extract', { asset_id: assistantAsset.asset_id, restart: true }) } }, '重新处理资产') : null,
          (job.history ?? []).map((past, index) => h('details', { key: index, open: past.status !== 'completed' || Boolean(past.error || past.warning), style: { marginTop: 20 } }, h('summary', { style: styles.itemTitle }, `${assetTime(past.started_at)} · ${jobLabel[past.status] ?? past.status}`), detailLog(past, { collapsible: false }))))
          : !importOpen ? h('p', { style: { ...styles.meta, marginTop: 20 } }, '处理结果保存在左侧详情中。') : null) : null
      function detailPairs(rows) {
        return h('dl', { className: 'pangea-asset-detail-kv' }, rows.map(([label, value, literal = false]) => h(React.Fragment, { key: label }, h('dt', null, label), h('dd', null, !literal && Array.isArray(value) && !value.length
          ? h('span',{className:'pg-asset-unspecified',title:'原始值 []'},'未列出') : renderValue(value ?? '未提供', { literal })))))
      }
      function detailLog(record, { showProgress = true, collapsible = true } = {}) {
        const events = record?.events ?? []
        const content = h('div', { className: 'pangea-asset-record-body' },
          events.length ? h('ol', { className: 'pangea-asset-detail-log' }, events.map((event, index) => h('li', { key: index },
            event.at || event.timestamp ? h('time', null, assetTime(event.at ?? event.timestamp)) : null,
            event.label ?? event.message ?? '处理事件'))) : null,
          record?.output ? renderBody(record.output) : h('p', { style: styles.meta }, record ? jobEmptyText(record) : '尚无处理事件。'))
        return h(React.Fragment, null,
          showProgress ? jobProgress(record, { showStatus: false }) : null,
          record?.error ? h('p', { role: 'alert', style: styles.error }, record.error) : null,
          collapsible && record?.status === 'completed' && !record.error && !record.warning
            ? h('details', { className: 'pangea-asset-log-disclosure' }, h('summary', null, '查看处理记录'), content) : content)
      }
      function detailItems(result) {
        const items = structuredItems(result)
        return h(React.Fragment, null, items.map((item, index) => h('details', { key: item.item_id ?? index, className: 'pangea-asset-detail-item', open: index === 0 },
          h('summary', null, `${item.item_id ?? `条目 ${index + 1}`} · ${item.title ?? item.topic ?? item.name ?? '未命名内容'}`),
          detailPairs(Object.entries(fieldLabels).filter(([key]) => readable(item[key]).trim() && key !== 'source_references').map(([key, label]) => [label, item[key]])),
          sourceReferences(item.source_references))),
          h('details', { style: { marginTop: 20 } }, h('summary', { style: styles.meta }, '完整提取记录'), h('pre', { style: styles.pre }, JSON.stringify(result, null, 2))))
      }
      function detailCoverageTable(result) {
        return h('div', { className: 'pangea-asset-detail-table-wrap' }, h('table', { className: 'pangea-asset-table', 'aria-label': '覆盖率记录' },
          h('thead', null, h('tr', null, ['类型', '源码位置', '函数 / 分支', '执行次数'].map(label => h('th', { key: label, scope: 'col' }, label)))),
          h('tbody', null, structuredItems(result).map((item, index) => h('tr', { key: index },
            h('td', null, ({ function: '函数', line: '代码行', branch: '分支' })[item.coverage_type] ?? item.coverage_type),
            h('td', null, `${item.path || item.file_path || '未提供路径'}${item.line != null ? `:${item.line}` : ''}`),
            h('td', null, item.function || item.condition || (item.branch != null ? `块 ${item.block ?? '—'} · 分支 ${item.branch}` : '未提供')),
            h('td', null, item.true_count != null || item.false_count != null ? `真 ${item.true_count ?? '未提供'} / 假 ${item.false_count ?? '未提供'}` : item.count ?? '未提供'))))))
      }
      function normalizedSource(text) {
        return h('article', { className: 'pangea-asset-normalized-source' }, renderBody(text))
      }
      function detailEditDialog(asset) {
        if (editingAssetId !== asset.asset_id) return null
        return h('div', { className: 'pangea-asset-modal-scrim' }, h('section', { ref: editDialogRef, className: 'pangea-asset-edit-dialog pangea-asset-designed-edit', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'pangea-asset-edit-title' },
          h('div', { style: styles.row }, h('div', null, h('div', { style: styles.meta }, asset.title), h('h2', { id: 'pangea-asset-edit-title', style: { ...styles.itemTitle, margin: 0 } }, '编辑资产信息')),
            h('button', { type: 'button', 'aria-label': '关闭', style: styles.button, onClick: () => { setEditingAssetId(''); editReturnFocus.current?.focus?.() } }, '×')),
          h('label', { style: { ...styles.field, marginTop: 19 } }, h('span', { style: styles.label }, '资产标题'), h('input', { 'aria-label': '编辑资产标题', style: { ...styles.input, width: '100%' }, value: editTitle, onChange: event => setEditTitle(event.target.value) })),
          h('div', { className: 'pangea-asset-edit-fields' },
            h('label', { style: styles.field }, h('span', { style: styles.label }, '资料分类'), h('select', { 'aria-label': '编辑资产分类', style: styles.input, value: editType, onChange: event => setEditType(event.target.value) }, TYPES.filter(([value]) => value && (!state?.asset_types?.length || state.asset_types.includes(value))).map(([value, label]) => h('option', { key: value, value }, label)))),
            [['关联仓库', editRepositories, setEditRepositories], ['模块标签', editModules, setEditModules], ['语言标签', editLanguages, setEditLanguages]].map(([label, value, setter]) => h('label', { key: label, style: styles.field }, h('span', { style: styles.label }, label), h('input', { 'aria-label': label, style: styles.input, value, onChange: event => setter(event.target.value) }), label === '关联仓库' ? h('span', { className: 'pangea-asset-edit-hint' }, '多个仓库以逗号分隔') : null))),
          h('p', { className: 'pangea-asset-edit-warning' }, '更改资料分类后，需要重新处理原文件，使提取内容与新分类一致。'),
          h('div', { className: 'pangea-asset-edit-actions' }, h('button', { type: 'button', style: styles.button, onClick: () => { setEditingAssetId(''); editReturnFocus.current?.focus?.() } }, '取消'),
            h('button', { type: 'button', disabled: busy || !editTitle.trim(), style: { ...styles.button, ...styles.primary }, onClick: () => { void saveEdit(asset.asset_id) } }, '保存信息'))))
      }
      function detailView(asset, detail) {
        const assetJob = asset.extraction_job
        const stale = Boolean(asset.result_stale)
        const processing = isExtracting(asset)
        const attention = assetJob?.status === 'needs_attention'
        const failed = asset.status === 'failed' || ['failed', 'interrupted', 'stopped'].includes(assetJob?.status)
        const noItems = asset.status === 'no_items'
        const processState = processing || attention || failed || noItems
        const items = structuredItems(detail?.result)
        const filename = asset.source_name || asset.source_path?.split(/[\\/]/).pop() || '未提供文件名'
        const assetTypeLabel = TYPES.find(([value]) => value === asset.asset_type)?.[1] ?? asset.asset_type
        const usable = asset.status === 'available' && !stale && Boolean(detail?.asset?.input_revision)
        const assetId = asset.asset_id
        const restart = () => { void act('extract', { asset_id: assetId, restart: true }) }
        const side = (title, content, status) => h('section', { className: 'pangea-asset-detail-panel' },
          status ? h('div', { className: 'pangea-asset-record-heading' }, h('h3', null, title), h('span', { style: styles.meta }, status)) : h('h3', null, title), content)
        const sourceAndRevision = side('原始材料与修订', detailPairs([['文件', filename], ['当前修订', `r${asset.revision ?? 1}`], ['关联仓库', (asset.repository_ids ?? []).join('、') || '未设置'], ['模块', (asset.module_tags ?? []).join('、') || '未设置']]))
        const processingSide = h('aside', { className: 'pangea-asset-detail-side' },
          side('本次资料', detailPairs([['文件', filename], ['资料分类', assetTypeLabel], ['当前修订', `r${asset.revision ?? 1}`], ['原始材料', asset.source_path ? '已保存' : '未提供']])),
          failed ? side('处理修订', h(React.Fragment, null,
            h('p', { style: styles.meta }, `最近尝试 · ${assetTime(assetJob?.started_at)}`),
            items.length ? h('details', { style: { marginTop: 16 } }, h('summary', null, `前次成果 · ${items.length} 条，只读`), detailItems(detail.result)) : null))
            : side('如何使用处理结果', h(React.Fragment, null,
              h('p', { style: styles.meta }, noItems ? '当前分类未提取出可用内容。核对原文与资料分类后可重新处理。' : '提取成功后，可在详情中核对内容。历史缺陷经审核后才能进入新分析。'),
              noItems && state?.features?.metadata !== false ? h('button', { type: 'button', style: styles.button, onClick: event => startEdit(asset, event) }, '编辑资料分类') : null)))
        const processCopy = failed ? '本次提取未能完整保存结果。可以查看失败记录，调整处理设置后重新尝试。' : attention ? '提取内容与资料分类尚未一致。可在原会话继续修正，或发起新的处理。' : noItems ? '核对原文与资料分类后，可以调整信息并重新处理；原始材料仍然保留。' : '原始材料已经保存。提取将在后台继续，可返回资产库导入其他文件；也可以手动停止。'
        const processMain = h('div', null,
          h('section', { className: 'pangea-asset-process-hero' },
            h('div', { className: 'pangea-asset-process-heading' },
              h('span', { className: 'pangea-asset-process-symbol', 'aria-hidden': true }, assetFileIcon(failed ? 'failed' : attention ? 'design' : noItems ? 'requirement' : asset.asset_type)),
              h('h2', null, asset.title),
              h('span', { className: 'pangea-asset-detail-badges' }, h('span', { className: failed ? 'is-error' : attention || noItems ? 'is-warn' : '' }, noItems ? '无可用内容' : jobLabel[assetJob?.status] ?? STATUS[asset.status] ?? asset.status))),
            h('p', null, processCopy), jobProgress(assetJob, { showStatus: false }),
            h('div', { style: styles.wrap },
              attention ? h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...styles.primary }, onClick: () => { void act('extract', { asset_id: assetId, provider_id: assetJob.provider_id, ...(assetJob.provider_id ? { agent_model: assetJob.model } : { model_route: assetJob.model }) }) } }, '原会话继续修正') : null,
              failed || attention || noItems ? h('button', { type: 'button', disabled: busy, style: failed ? { ...styles.button, ...styles.primary } : styles.button, onClick: restart }, '重新处理资产') : h('button', { type: 'button', disabled: detailLoading, style: styles.button, onClick: () => { void toggle(assetId, true) } }, '刷新状态'),
              failed && detail?.failure_record ? h('button', { type: 'button', style: styles.button, onClick: () => downloadFailureRecord(detail) }, '下载失败记录') : null)),
          failed && items.length ? h('div', { className: 'pangea-asset-detail-callout is-blue', style: { marginTop: 18 } }, h('div', null, h('strong', null, '已有结果可继续查阅'), h('p', null, '上一次保存的内容仍保留；本次失败记录与新的尝试分别显示。'))) : null,
          noItems ? h('section', { className: 'pangea-asset-detail-panel', style: { marginTop: 18 } }, h('h3', null, '处理结论与原文'), h('p', null, '当前分类未提取出可用条目。这不代表原始材料没有参考价值。'), detail?.normalized_preview ? h('details', { open: true }, h('summary', null, '原文件内容'), h('div', { className: 'pangea-asset-detail-source-note' }, detail.normalized_preview)) : null)
            : h('section', { className: 'pangea-asset-detail-panel', style: { marginTop: 18 } }, h('h3', null, failed ? '失败记录' : '当前处理记录'),
              failed && asset.last_error && asset.last_error !== assetJob?.error ? h('p', { role: 'alert', style: styles.error }, asset.last_error) : null,
              detailLog(assetJob, { showProgress: false, collapsible: false })))
        const historyView = h('div', { className: 'pangea-asset-detail-grid' }, side('处理记录', h(React.Fragment, null,
          h('div', { className: 'pangea-asset-record-heading' }, h('strong', null, '最近处理'), h('time', { style: styles.meta }, assetTime(assetJob?.started_at)), h('span', { style: styles.meta }, jobLabel[assetJob?.status] ?? '暂无记录')), detailLog(assetJob),
          (assetJob?.history ?? []).map((record, index) => h('details', { key: index, className: 'pangea-asset-history-entry', open: record.status !== 'completed' || Boolean(record.error || record.warning) },
            h('summary', null, h('span', { className: 'pangea-asset-history-summary' }, h('time', null, assetTime(record.started_at)), h('span', null, jobLabel[record.status] ?? record.status))),
            h('div', { className: 'pangea-asset-history-record' }, detailLog(record, { collapsible: false })))))),
          h('aside', { className: 'pangea-asset-detail-side' }, side('记录与修订', h(React.Fragment, null, h('p', { style: styles.meta }, '这里展示每次提取的处理记录。当前可用内容以最新结果为准。'), h('button', { type: 'button', style: styles.button, onClick: () => setDetailTab('content') }, '查看当前提取内容')))))
        if (!processState && !stale && detailTab === 'content' && ['requirement', 'reference', 'test_case_example'].includes(asset.asset_type)) {
          const sourceNote = item => sourceReferences(item.source_references)
          const facts = item => renderValue(item.key_facts ?? item.summary ?? '原文未提供关键事实。')
          const requirement = item => h(React.Fragment, null, detailPairs([['输入', item.inputs ?? '待确认'], ['输出', item.outputs ?? '待确认'], ['约束', item.constraints ?? '待确认'], ['验收条件', item.acceptance_criteria ?? '待确认']]), sourceNote(item))
          const example = item => {
            const steps = Array.isArray(item.steps) ? item.steps : item.steps ? [item.steps] : []
            const results = Array.isArray(item.expected_results) ? item.expected_results : item.expected_results ? [item.expected_results] : []
            return h(React.Fragment, null,
              detailPairs([['前置条件', item.preconditions ?? '待确认'], ['关联问题', item.related_problems ?? '未提供']]),
              h('div', { className: 'pangea-b07-example-table' }, h('table', null,
                h('thead', null, h('tr', null, ['步骤', '操作', '预期结果'].map(label => h('th', { key: label }, label)))),
                h('tbody', null, Array.from({ length: Math.max(steps.length, results.length) }, (_, index) => h('tr', { key: index },
                  h('td', null, String(index + 1).padStart(2, '0')),
                  h('td', null, renderValue(steps[index] ?? '待确认')),
                  h('td', null, renderValue(results[index] ?? '待确认'))))))), sourceNote(item))
          }
          const content = asset.asset_type === 'reference'
            ? h('section', { className: 'pangea-asset-detail-panel pangea-b07-reference' }, h('h3', null, '提取的关键事实'), items.map(item => h('div', { key: item.item_id, className: 'pangea-b07-fact' }, h('h4', null, `${item.item_id ?? '条目'} · ${item.title ?? '未命名事实'}`), facts(item), sourceNote(item))))
            : h(React.Fragment, null, items.map((item, index) => index === 0
              ? h('section', { key: item.item_id ?? index, className: 'pangea-asset-detail-panel pangea-b07-structured' }, h('div', { className: 'pangea-b07-structured-title' }, h('h3', null, `${item.item_id ?? '条目'} · ${item.title ?? '未命名内容'}`), asset.asset_type === 'test_case_example' ? h('span', { className: 'pangea-b08-badge' }, '示例用例') : null), asset.asset_type === 'requirement' ? requirement(item) : example(item))
              : h('details', { key: item.item_id ?? index, className: 'pangea-b07-structured-collapsed' }, h('summary', null, `${item.item_id ?? `条目 ${index + 1}`} · ${item.title ?? '未命名内容'}`), asset.asset_type === 'requirement' ? requirement(item) : example(item))),
              asset.asset_type === 'test_case_example' ? h('div', { className: 'pangea-asset-detail-callout is-blue pangea-b07-example-note' }, h('div', null, h('strong', null, '保留示例中的测试表达'), h('p', null, '这些条目来自导入的用例资料，可为新分析提供步骤与预期结果参考。'))) : null)
          return h('section', { className: 'pangea-asset-detail', 'aria-label': '资产详情' },
            h('div', { className: 'pangea-asset-detail-top' }, h('div', null,
              h('div', { className: 'pangea-asset-detail-heading' }, h('h2', null, asset.title), h('div', { className: 'pangea-asset-detail-badges' }, h('span', null, assetTypeLabel), h('span', { className: 'is-good' }, '可用于分析'), h('span', null, `${items.length} 条提取内容`))),
              h('div', { style: styles.meta }, `${filename} · 修订 r${asset.revision ?? 1} · ${(asset.repository_ids ?? []).join('、') || '未限定仓库'} / ${(asset.module_tags ?? []).join('、') || '未限定模块'}`)),
              usable ? h('button', { type: 'button', style: styles.button, onClick: () => ctx.pangea?.requestRunCreation?.(scope, { assetIds: [assetId] }) }, '用于新分析') : null),
            h('div', { className: 'pangea-asset-detail-grid' }, h('div', { className: 'pangea-b07-structured-stack' }, content),
              h('aside', { className: 'pangea-asset-detail-side' }, side('原始材料与来源', h(React.Fragment, null, h('strong', null, filename), h('p', { style: styles.meta }, `当前修订 r${asset.revision ?? 1}`), h('details', { open: true, className: 'pangea-b07-source-preview' }, h('summary', null, '原文件内容'), detail?.normalized_preview ? normalizedSource(detail.normalized_preview) : h('p', null, '当前修订没有可显示的规范化原文。')), h('hr'), detailPairs([['关联仓库', (asset.repository_ids ?? []).join('、') || '未设置'], ['模块', (asset.module_tags ?? []).join('、') || '未设置'], ['语言', (asset.language_tags ?? []).join('、') || '未设置']]))))), detailEditDialog(asset))
        }
        return h('section', { className: 'pangea-asset-detail', 'aria-label': '资产详情' },
          !processState ? h('div', { className: 'pangea-asset-detail-top' }, h('div', null,
            h('div', { className: 'pangea-asset-detail-heading' }, h('h2', null, asset.title), h('div', { className: 'pangea-asset-detail-badges' }, h('span', null, assetTypeLabel), h('span', { className: stale ? 'is-warn' : asset.status === 'available' ? 'is-good' : '' }, stale ? '需要重新处理' : STATUS[asset.status] ?? asset.status))),
            h('div', { style: styles.meta }, `${filename} · 修订 r${asset.revision ?? 1} · ${(asset.repository_ids ?? []).join('、') || '未限定仓库'} / ${(asset.module_tags ?? []).join('、') || '未限定模块'} · ${assetTime(asset.updated_at)} 更新`)),
            usable ? h('button', { type: 'button', style: styles.button, onClick: () => ctx.pangea?.requestRunCreation?.(scope, { assetIds: [assetId] }) }, '用于新分析') : null) : null,
          stale ? h('div', { className: 'pangea-asset-detail-callout' }, h('div', null, h('strong', null, '提取内容需要更新'), h('p', null, '资料分类已变化。原提取内容保留供查阅，重新处理后才能作为新的分析输入。')),
            h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...styles.primary }, onClick: restart }, '重新处理')) : null,
          detailTab === 'history' ? historyView : processState ? h('div', { className: 'pangea-asset-detail-grid' }, processMain, processingSide) : h('div', { className: 'pangea-asset-detail-grid' },
            h('div', { className: 'pangea-asset-detail-panel' },
              !stale && asset.asset_type !== 'coverage' ? h('nav', { className: 'pangea-asset-detail-subtabs', 'aria-label': '资产详情视图' }, [['content', `提取内容 · ${items.length}`], ['source', '原始材料'], ['version', '文件与修订']].map(([value, label]) => h('button', { key: value, type: 'button', 'aria-current': detailTab === value ? 'page' : undefined, onClick: () => setDetailTab(value) }, label))) : null,
              detailTab === 'source' ? h(React.Fragment, null,
                  h('div', { style: styles.row }, h('span', { style: styles.meta }, filename), h('span', { className: 'pangea-asset-detail-badges' }, h('span', null, '已规范化文本'))),
                  detail?.normalized_preview ? h(React.Fragment, null, normalizedSource(detail.normalized_preview), h('div', { className: 'pangea-asset-detail-source-note' }, `原始材料的规范化内容，与当前修订 r${asset.revision ?? 1} 的提取结果对应。`)) : h('p', { role: 'status' }, '当前修订没有可显示的规范化原文。'))
                : detailTab === 'version' ? h(React.Fragment, null, h('h3', null, '当前材料与内容版本'), detailPairs([['资产编号', assetId, true], ['当前修订', `r${asset.revision ?? 1} · 分析输入版本 ${detail?.asset?.input_revision ?? '未提供'}`], ['原始文件', filename, true], ['资料位置', asset.source_path, true], ['关联仓库', (asset.repository_ids ?? []).join('、') || '未设置'], ['模块标签', (asset.module_tags ?? []).join('、') || '未设置'], ['语言标签', (asset.language_tags ?? []).join('、') || '未设置'], ['最后更新', assetTime(asset.updated_at)]]), h('div', { className: 'pangea-asset-detail-callout is-blue', style: { marginTop: 24 } }, h('div', null, h('strong', null, '在创建分析时绑定版本'), h('p', null, '新分析冻结当前资产输入版本。已有 Run 按各自冻结输入查看。'))))
                  : asset.asset_type === 'coverage' ? h(React.Fragment, null, h('div', { style: styles.row }, h('h3', null, '覆盖率记录'), h('span', { style: styles.meta }, '导入文件中的执行次数')), detailCoverageTable(detail?.result ?? {}), h('div', { className: 'pangea-asset-detail-callout is-blue', style: { marginTop: 18 } }, h('div', null, h('strong', null, '数值来自所导入的覆盖率资料'), h('p', null, '0 次执行保留为有效记录；与特定 Run 的版本是否适配，需要在分析时核对。'))))
                    : h(React.Fragment, null, stale ? h('div', { className: 'pangea-asset-stale-content-heading' }, h('h3', null, '上一次提取内容'), h('span', { className: 'pangea-asset-detail-badges' }, h('span', null, '旧成果 · 只读'))) : null, !items.length && detail?.result?.summary ? h('p', null, detail.result.summary) : null, detail?.result ? detailItems(detail.result) : h('p', { role: 'status' }, detailLoading ? '正在加载资产详情…' : '尚无提取内容。'))),
            h('aside', { className: 'pangea-asset-detail-side' }, detailTab === 'source' ? side('从原文到分析输入', h(React.Fragment, null,
                h('ol', { className: 'pangea-asset-detail-log' }, [['原始材料', filename], ['当前资产修订', `r${asset.revision ?? 1} · ${assetTime(asset.updated_at)}`]].map(([label, value]) => h('li', { key: label }, h('time', null, label), value))),
                h('button', { type: 'button', style: { ...styles.button, marginTop: 18 }, onClick: () => setDetailTab('content') }, '返回提取内容')))
              : detailTab === 'version' ? side('材料与提取结果', h(React.Fragment, null,
                  h('div', { style: { display: 'grid', placeItems: 'center', width: 34, height: 38, margin: '13px 0 17px', border: '1px solid #dce6d3', borderRadius: 7, color: '#82966e' } }, assetFileIcon(asset.asset_type)),
                  h('h3', { style: { marginBottom: 10 } }, '一个可追溯的来源'),
                  h('p', { style: { ...styles.meta, lineHeight: 1.8 } }, '资产保存原始材料、资料信息与提取结果。沿着原文出处，可以回到当前修订的资料。'),
                  h('hr', { style: { border: 0, borderTop: '1px solid #e5e7e4', margin: '17px 0' } }),
                  h('button', { type: 'button', style: styles.button, onClick: () => setDetailTab('source') }, '查看原始材料')))
                : stale ? side('当前资料信息', detailPairs([['资料分类', assetTypeLabel], ['内容状态', '等待重新处理'], ['上次结果', `${items.length} 条内容`]]))
                  : asset.asset_type === 'coverage' ? h(React.Fragment, null, sourceAndRevision, side('处理记录', h(React.Fragment, null, detailLog(assetJob), detail?.normalization ? h('details', null, h('summary', null, '解析信息与字段映射'), h('pre', { style: styles.pre }, JSON.stringify(detail.normalization, null, 2))) : null), jobLabel[assetJob?.status] ?? '暂无处理记录'))
                    : h(React.Fragment, null, side('处理记录', h(React.Fragment, null, detailLog(assetJob), h('button', { type: 'button', style: styles.button, onClick: () => setDetailTab('history') }, '查看处理历史'), h('details', { style: { marginTop: 16 } }, h('summary', null, '重新处理设置'), processingSettings), h('button', { type: 'button', disabled: busy, style: { ...styles.button, marginTop: 12 }, onClick: restart }, '重新处理')), jobLabel[assetJob?.status] ?? '暂无处理记录'), side('资产关联', detailPairs([['仓库', (asset.repository_ids ?? []).join('、') || '未设置'], ['模块', (asset.module_tags ?? []).join('、') || '未设置'], ['语言', (asset.language_tags ?? []).join('、') || '未设置'], ['当前修订', `r${asset.revision ?? 1}`]]))))),
          detailEditDialog(asset))
      }
      function b08View() {
        const badge = (label, tone = '') => h('span', { className: `pangea-b08-badge ${tone}` }, label)
        const intro = (title, copy, trailing) => h('div', { className: 'pangea-b08-intro' }, h('div', null, h('h2', null, title), h('p', null, copy)), trailing)
        const empty = (title, copy, label, action) => h('div', { className: 'pangea-b08-empty' }, h('span', { className: 'pangea-asset-empty-icon', 'aria-hidden': true }, emptyIcon()), h('h2', null, title), h('p', null, copy), h('button', { type: 'button', className: 'pangea-b08-primary', onClick: action }, label))
        const asset = activeAsset
        const detail = asset ? details[asset.asset_id] : null
        const waiting = !asset && (pendingList || !state)
        const waitForList = () => error ? null : h('div', { className:'pg-asset-wait', role:'status', 'aria-busy':true },
            h('span',null,section==='review' ? '正在读取待审核资料…' : '正在读取归档资料…'),
            [0,1,2].map(i=>h('i',{key:i,'aria-hidden':true})))
        if (section === 'review') {
          if (waiting) return waitForList()
          const reviewAssets = assets.filter(item => item.asset_type === 'historical_defect' && item.status === 'awaiting_review')
          if (!asset) return reviewAssets.length ? h(React.Fragment, null,
            intro('核对历史缺陷，再用于分析', '保留原文与提取依据，让通过审核的内容成为可用资产。', badge(`${pagination.total} 份资料待审核`, 'warn')),
            reviewAssets.map(item => h('article', { key: item.asset_id, className: 'pangea-b08-review-row' },
              h('div', { className: 'pangea-b08-row-top' }, h('span', { className: 'pangea-asset-filemark', 'aria-hidden': true }, assetFileIcon(item.asset_type)),
                h('div', { className: 'pangea-b08-row-title' }, h('h3', null, item.title), h('p', null, `${item.source_name || '未提供文件名'} · ${(item.repository_ids ?? []).join('、') || '未限定仓库'} / ${(item.module_tags ?? []).join('、') || '未限定模块'} · 修订 r${item.revision ?? 1}`)),
                h('button', { type: 'button', className: 'pangea-b08-primary', onClick: () => { void toggle(item.asset_id) } }, '查看并审核')),
              h('div', { className: 'pangea-b08-stats' }, [['提取条目', item.structured_item_count ?? 0, '等待人工确认'], ['原始材料', item.source_path ? '1 份' : '未提供', item.source_path ? '文件已保存' : '未记录文件'], ['当前用途', '待审核', '暂不作为新分析输入']].map(([label, value, hint]) => h('div', { key: label }, h('span', null, label), h('strong', null, value), h('small', null, hint)))))))
            : empty('当前没有待审核资产', '历史缺陷提取完成后会进入这里。已审核通过的资料可在资产库中选用。', '浏览资产库', () => navigate('library'))
          const reviewed = reviewItemsFor(asset.asset_id, detail)
          const approved = asset.status === 'available' && !asset.result_stale
          const rejected = asset.status === 'rejected'
          const pending = asset.status === 'awaiting_review'
          return h(React.Fragment, null,
            h('div', { className: 'pangea-b08-detail-top' }, h('div', null,
              h('div', { className: 'pangea-b08-badges' }, badge('历史缺陷'), badge(approved ? '可用于分析' : rejected ? '已拒绝' : '待人工审核', approved ? 'good' : pending ? 'warn' : ''), h('span', null, `r${asset.revision ?? 1}`)),
              h('h2', null, asset.title), h('p', null, `${asset.source_name || '未提供文件名'} · ${structuredItems(detail?.result).length} 条提取内容 · 已保留原文出处`)),
              approved ? h('div', { style: styles.wrap },
                h('button', { type: 'button', style: styles.button, disabled: !detail?.asset?.input_revision || !ctx.pangea?.requestRunCreation, onClick: () => ctx.pangea.requestRunCreation(scope, { assetIds: [asset.asset_id] }) }, '用于新分析'),
                h('button', { type: 'button', className: 'pangea-b08-primary', disabled: busy, onClick: () => { void act('generate_methodology', { asset_ids: [asset.asset_id] }) } }, '生成方法论候选'))
                : rejected ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void act('extract', { asset_id: asset.asset_id, restart: true }) } }, '重新处理') : null),
            rejected ? h('div', { className: 'pangea-asset-detail-callout' }, h('div', null, h('strong', null, '本次提取内容已拒绝'), h('p', null, '内容仍可查阅；核对原文件或调整分类后，可以重新处理。'))) : null,
            approved ? h('div', { className: 'pangea-asset-detail-callout is-blue' }, h('div', null, h('strong', null, '审核结果已保存'), h('p', null, '接受的内容可用于新分析，也可继续整理为方法论检查项。'))) : null,
            h('div', { className: 'pangea-asset-detail-grid' }, h('div', null,
              reviewed.map(item => h('section', { key: item.item_id, className: 'pangea-b08-review-item' },
                h('div', { className: 'pangea-b08-row-top' }, h('h3', null, `${item.item_id} · ${item.title ?? '未命名缺陷'}`), badge(item.decision === 'accepted' ? '已接受' : item.decision === 'rejected' ? '已拒绝' : '待定', item.decision === 'accepted' ? 'good' : item.decision === 'pending' ? 'warn' : '')),
                detailPairs([['问题表现', item.symptom ?? '未提供'], ['问题机理', item.defect_mechanism ?? '未提供']]),
                sourceReferences(item.source_references),
                pending && state?.features?.item_review !== false ? h('div', { className: 'pangea-b08-review-fields' },
                  h('label', null, '审核结论', h('select', { 'aria-label': `审核状态 ${item.item_id}`, value: item.decision, onChange: event => updateReviewDraft(asset.asset_id, item.item_id, 'decision', event.target.value) }, [['pending', '待定'], ['accepted', '接受'], ['rejected', '拒绝']].map(([value, label]) => h('option', { key: value, value }, label)))),
                  h('label', null, '审核备注 · 可选', h('input', { 'aria-label': `审核备注 ${item.item_id}`, value: item.note ?? '', placeholder: '接受、拒绝或保留疑问的原因', onChange: event => updateReviewDraft(asset.asset_id, item.item_id, 'note', event.target.value) }))) : null)),
              pending && state?.features?.item_review !== false ? h('div', { className: 'pangea-b08-review-foot' }, h('span', null, `待审核 ${reviewed.filter(item => item.decision === 'pending').length} · 已接受 ${reviewed.filter(item => item.decision === 'accepted').length} · 已拒绝 ${reviewed.filter(item => item.decision === 'rejected').length}`), h('button', { type: 'button', disabled: busy || !detail?.review, style: styles.button, onClick: () => { void saveReviewItems(asset.asset_id, detail) } }, '保存逐条审核')) : null),
              h('aside', { className: 'pangea-asset-detail-side' },
                h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '审核依据'), h('strong', null, asset.source_name || '原始材料'), detail?.normalized_preview ? h('div', { className: 'pangea-b08-source-preview' }, renderBody(detail.normalized_preview.length > 400 ? detail.normalized_preview.slice(0, 400) + '…' : detail.normalized_preview)) : h('p', null, '未提供原文预览。'), h('details', null, h('summary', null, '展开原文件内容'), detail?.normalized_preview ? normalizedSource(detail.normalized_preview) : null)),
                pending ? h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '整份资料审核'), h('p', null, '整份提取结果已核对时，可直接通过或拒绝本次内容。'), h('div', { style: styles.wrap }, h('button', { type: 'button', disabled: busy, className: 'pangea-b08-primary', onClick: () => { void act('review', { asset_id: asset.asset_id, decision: 'approve' }) } }, '审核通过'), h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void act('review', { asset_id: asset.asset_id, decision: 'reject' }) } }, '拒绝')))
                  : h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '资料状态'), detailPairs([['已核对修订', `r${asset.revision ?? 1}`], ['审核结果', approved ? '已通过' : '已拒绝'], ['新分析选用', approved && detail?.asset?.input_revision ? '可以选用' : '暂不可选用']])))))
        }
        if (section === 'archived') {
          const archivedAssets = assets.filter(item => item.status === 'archived')
          const canRestore = state?.features?.restore !== false
          const readOnlyNotice = '可查看已保存的资料。当前版本不支持恢复，无法用于新分析。'
          if (!asset) return h(React.Fragment, null,
            intro('已归档资料', canRestore ? '归档资料仍可查阅，恢复后按原有处理状态重新进入资产库。' : readOnlyNotice, waiting ? null : badge(`${pagination.total} 个已归档`)),
            h('div', { className: 'pangea-b08-archive-toolbar' }, h('form', { onSubmit: event => { event.preventDefault(); setPage(1); setQuery(queryDraft.trim()) } }, h('input', { type: 'search', 'aria-label': '搜索已归档资产', placeholder: '搜索归档资料…', value: queryDraft, onChange: event => setQueryDraft(event.target.value) })), h('span', null, '按最近更新时间排列')),
            waiting ? waitForList() : archivedAssets.length ? h('div', { className: 'pangea-b08-archive-table' }, h('table', { 'aria-label': '已归档资产' },
              h('thead', null, h('tr', null, ['资产与原始材料', '类型', '归档前状态', '当前修订', '操作'].map(label => h('th', { key: label, scope: 'col' }, label)))),
              h('tbody', null, archivedAssets.map(item => {
                const typeLabel = TYPES.find(([value]) => value === item.asset_type)?.[1] ?? item.asset_type
                const previous = STATUS[item.previous_status] ?? item.previous_status ?? '未提供'
                const open = () => { void toggle(item.asset_id) }
                return h('tr', { key: item.asset_id },
                  h('td', null, h('div', { className: 'pangea-asset-file-cell' },
                    h('span', { className: 'pangea-asset-filemark', 'aria-hidden': true }, assetFileIcon(item.asset_type)),
                    h('div', { className: 'pangea-asset-filemeta' },
                      h('button', { type: 'button', className: 'pangea-asset-filetitle', onClick: open }, item.title),
                      h('div', { className: 'pangea-asset-filepath' }, `${item.source_name || '未提供文件名'} · ${(item.repository_ids ?? []).join('、') || '未限定仓库'}`),
                      h('div', { className: 'pangea-b08-archive-meta' }, `${typeLabel} · 归档前：${previous} · r${item.revision ?? 1}`)))),
                  h('td', null, typeLabel), h('td', null, previous), h('td', null, `r${item.revision ?? 1}`),
                  h('td', null, h('button', { type: 'button', style: styles.button, onClick: open }, canRestore ? '查看与恢复' : '查看资料')))
              })))) : h('p', { role: 'status' }, query ? '没有符合条件的归档资料。' : '没有已归档资产。'),
            h('p', { className: 'pangea-b08-note' }, '原始材料、已保存内容与引用关系随资产保留。'))
          return h(React.Fragment, null,
            h('div', { className: 'pangea-b08-detail-top' }, h('div', null, h('div', { className: 'pangea-b08-badges' }, badge(TYPES.find(([value]) => value === asset.asset_type)?.[1] ?? asset.asset_type), badge('已归档'), h('span', null, `r${asset.revision ?? 1}`)), h('h2', null, asset.title), h('p', null, `${asset.source_name || '未提供文件名'} · ${(asset.repository_ids ?? []).join('、') || '未限定仓库'}`))),
            h('div', { className: 'pangea-asset-detail-callout is-blue' },
              h('div', null, h('strong', null, '这份资料已归档'),
                h('p', null, canRestore ? '恢复后会重新出现在资产库，可按原有状态继续使用。' : readOnlyNotice)),
              canRestore && h('button', { type: 'button', disabled: busy, className: 'pangea-b08-primary',
                onClick: () => { void act('restore', { asset_id: asset.asset_id }) } }, '恢复资产')),
            h('div', { className: 'pangea-asset-detail-grid' }, h('div', { className: 'pangea-asset-detail-panel' }, h('div', { className: 'pangea-b08-row-top' }, h('h3', null, '归档前保存的内容'), badge(`${structuredItems(detail?.result).length} 条内容`)), detail?.result ? detailItems(detail.result) : h('p', null, '尚无保存的内容。')),
              h('aside', { className: 'pangea-asset-detail-side' }, h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '保留的资料关系'), detailPairs([['原始材料', asset.source_name || '未提供'], ['当前修订', `r${asset.revision ?? 1}`], ['归档前状态', STATUS[asset.previous_status] ?? asset.previous_status ?? '未提供'], ['关联仓库', (asset.repository_ids ?? []).join('、') || '未设置'], ['模块', (asset.module_tags ?? []).join('、') || '未设置']])))))
        }
        if (section === 'capabilities') {
          const capItems = Array.isArray(testCapabilitiesState.items) ? testCapabilitiesState.items : []
          const refItems = Array.isArray(testCapabilitiesState.command_references) ? testCapabilitiesState.command_references : []
          const capCounts = testCapabilitiesState.counts ?? { total: capItems.length, formal: 0, verified: 0, attested: 0, draft: 0, references: refItems.length }
          const kw = capSearch.trim().toLowerCase()
          const filteredCaps = capItems.filter(item => !kw || [item.id, item.title, item.domain, item.intent, item.environment_scope, ...(item.topology_tags ?? []), ...(item.source_modules ?? [])].join(' ').toLowerCase().includes(kw))
          const filteredRefs = refItems.filter(item => !kw || [item.id, item.title, item.source_filename, item.environment_scope, ...(item.topology_tags ?? []), ...(item.sheets ?? [])].join(' ').toLowerCase().includes(kw))
          const capStatusLabel = { verified: '真机已验证', human_attested: '人工已背书', draft: '草稿 · 待背书或实测' }
          const sampleManifest = [
            '## net.port.link_flap: 业务网口链路闪断与恢复',
            '- 领域: network',
            '- 适用场景: 验证业务承载口瞬断后的连接保持、路径切换或自动重连恢复',
            '- 适用组网: host-block, array-to-array-file',
            '- 关联模块: conn_mgr, net_link',
            '- 节点角色: host',
            '- 类型: mutating',
            '- 参数: ${resource.data_nic}',
            '- 前置检查: ip -br link show ${resource.data_nic}',
            '- 执行动作: ip link set ${resource.data_nic} down && sleep 2 && ip link set ${resource.data_nic} up',
            '- 效果验证: ip -br link show ${resource.data_nic}',
            '- 清理恢复: ip link set ${resource.data_nic} up',
            '',
            '## proc.daemon.restart_check: 服务进程重启与队列状态巡检',
            '- 领域: process',
            '- 适用场景: 验证守护进程异常退出拉起后连接与队列恢复正常、无残留异常状态',
            '- 节点角色: host',
            '- 类型: mutating',
            '- 参数: ${resource.service_name}',
            '- 前置检查: systemctl is-active ${resource.service_name}',
            '- 执行动作: systemctl restart ${resource.service_name}',
            '- 效果验证: systemctl is-active ${resource.service_name}',
            '- 清理恢复: systemctl start ${resource.service_name}',
          ].join('\n')
          const formatSlotList = slot => {
            const arr = Array.isArray(slot) ? slot : slot ? [slot] : []
            if (!arr.length) return h('p', { style: styles.meta }, '未配置')
            return h('ol', { style: { margin: '4px 0 0', paddingLeft: 20, fontSize: 13, lineHeight: 1.7 } }, arr.map((step, i) => {
              const stepText = typeof step === 'string' ? step : `[${step.target || 'host'}] ${step.command || step.path || ''}${step.expect ? ` → 期望: ${step.expect}` : ''}`
              return h('li', { key: i, style: { fontFamily: 'Consolas, monospace', overflowWrap: 'anywhere' } }, stepText)
            }))
          }
          const layerBadge = layer => layer === 'official'
            ? badge('官方只读', 'blue')
            : layer === 'local_override'
              ? badge('本地修改版', 'warn')
              : layer === 'local'
                ? badge('本地个人')
                : null
          const sheetReady = Boolean(sheetFile || sheetPasteText.trim())
            && (sheetImportMode === 'reference' || !capAttestNow || (capAttestedBy.trim() && capAttestReason.trim()))
          return h(React.Fragment, null,
            intro(
              '外置测试与故障手段库',
              '支持导入操作命令 Excel/CSV 参考表（适配特定组网与自由格式记录，免强迫先真机实测）以及四段式测试/故障能力卡。按适用组网按需供代码分析与真机核验消费。',
              h('div', { style: styles.wrap },
                h('button', { type: 'button', disabled: busy, className: 'pangea-b08-primary', onClick: () => { setSheetImportOpen(v => !v); setCapFormOpen(false); setGitPackOpen(false); setSheetImportProgress(null); setError('') } }, sheetImportOpen ? '收起表格导入' : '导入 Excel / CSV 命令表'),
                h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { setCapFormOpen(v => !v); setSheetImportOpen(false); setGitPackOpen(false); setError('') } }, capFormOpen ? '收起录入面板' : '批量导入 / 录入手段'),
                h('button', {
                  type: 'button',
                  disabled: busy,
                  style: styles.button,
                  onClick: () => {
                    setGitPackOpen(v => {
                      const next = !v
                      if (next) {
                        setOfficialGitUrl(testCapabilitiesState.official_git_url || '')
                        setOfficialGitBranch(testCapabilitiesState.official_git_branch || '')
                        setOfficialPackDir(testCapabilitiesState.official_pack_dir || '')
                      }
                      return next
                    })
                    setSheetImportOpen(false)
                    setCapFormOpen(false)
                    setSheetImportProgress(null)
                    setError('')
                  },
                }, gitPackOpen ? '收起官方库配置' : 'Git 导入 / 绑定官方库'),
                (testCapabilitiesState.official_git_url || testCapabilitiesState.official_git)
                  ? h('button', {
                      type: 'button',
                      disabled: busy,
                      style: styles.button,
                      onClick: () => {
                        void runCapabilityAction('sync_official_knowledge_pack', { sync: true }, '已同步官方知识包最新内容。')
                      },
                    }, '同步官方更新')
                  : null),
            ),
            notice ? h('div', { className: 'pangea-asset-detail-callout is-blue', role: 'status', style: { marginBottom: 14 } }, h('div', null, h('strong', null, '操作完成'), h('p', null, notice))) : null,
            error && !sheetImportOpen ? h('div', { className: 'pangea-asset-callout is-error', role: 'alert', style: { marginBottom: 14 } }, h('strong', null, '操作失败'), h('p', null, error)) : null,
            gitPackOpen ? h('section', { className: 'pangea-asset-detail-panel', 'aria-label': 'Git 导入或绑定官方只读知识包', style: { marginBottom: 16 } },
              h('div', { style: styles.row },
                h('div', null,
                  h('h3', { style: { margin: 0, fontSize: 16 } }, '绑定 / 同步官方只读知识包'),
                  h('p', { style: styles.meta }, '官方知识包作为只读基准层与本地个人层合并消费。支持：① 填写内网官方 Git 仓库地址与分支拉取到只读层；② 或直接填写本机已 clone 好的官方知识包文件夹路径免凭据挂载。')),
                testCapabilitiesState.official_git
                  ? badge(`已连 Git: ${testCapabilitiesState.official_git.branch || 'default'}${testCapabilitiesState.official_git.head_sha ? `@${testCapabilitiesState.official_git.head_sha}` : ''}`, 'blue')
                  : testCapabilitiesState.official_mounted
                    ? badge('已挂载本机目录', 'blue')
                    : null),
              h('div', { className: 'pangea-asset-edit-fields', style: { marginTop: 12 } },
                h('label', { style: styles.field },
                  h('span', { style: styles.label }, '① 内网官方 Git 仓库地址（方式一）'),
                  h('input', {
                    'aria-label': '官方 Git 仓库地址',
                    disabled: busy,
                    placeholder: '如：ssh://git@intranet.example/pangea-official-pack.git 或 https://...',
                    style: styles.input,
                    value: officialGitUrl,
                    onChange: event => setOfficialGitUrl(event.target.value),
                  })),
                h('label', { style: styles.field },
                  h('span', { style: styles.label }, 'Git 分支（可选，默认仓库主分支）'),
                  h('input', {
                    'aria-label': '官方 Git 分支',
                    disabled: busy,
                    placeholder: '如：main 或 release/v2',
                    style: styles.input,
                    value: officialGitBranch,
                    onChange: event => setOfficialGitBranch(event.target.value),
                  })),
                h('label', { style: { ...styles.field, gridColumn: '1 / -1' } },
                  h('span', { style: styles.label }, '② 本机官方知识包文件夹路径（方式二 · 已手工 clone 时可免凭据直接挂载，或指定 Git 克隆落盘目录）'),
                  h('input', {
                    'aria-label': '本机官方知识包目录路径',
                    disabled: busy,
                    placeholder: '如：/data/pangea-official-knowledge-pack 或 D:\\knowledge\\official-pack',
                    style: styles.input,
                    value: officialPackDir,
                    onChange: event => setOfficialPackDir(event.target.value),
                  }))),
              h('div', { style: { ...styles.wrap, justifyContent: 'flex-end', marginTop: 14 } },
                h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => setGitPackOpen(false) }, '取消'),
                h('button', {
                  type: 'button',
                  disabled: busy || (!officialGitUrl.trim() && !officialPackDir.trim()),
                  style: styles.button,
                  onClick: async () => {
                    const res = await runCapabilityAction(
                      'sync_official_knowledge_pack',
                      {
                        official_git_url: officialGitUrl.trim(),
                        official_git_branch: officialGitBranch.trim(),
                        official_knowledge_pack_dir: officialPackDir.trim(),
                        sync: false,
                      },
                      value => value?.sync_result?.message || '已保存官方知识包配置。',
                    )
                    if (res) setGitPackOpen(false)
                  },
                }, '仅保存路径配置'),
                h('button', {
                  type: 'button',
                  disabled: busy || (!officialGitUrl.trim() && !officialPackDir.trim()),
                  style: { ...styles.button, ...styles.primary },
                  onClick: async () => {
                    const res = await runCapabilityAction(
                      'sync_official_knowledge_pack',
                      {
                        official_git_url: officialGitUrl.trim(),
                        official_git_branch: officialGitBranch.trim(),
                        official_knowledge_pack_dir: officialPackDir.trim(),
                        sync: true,
                      },
                      value => value?.sync_result?.message || '已同步官方知识包最新内容。',
                    )
                    if (res) setGitPackOpen(false)
                  },
                }, '保存并同步官方库'))) : null,
            sheetImportOpen ? h('section', { className: 'pangea-asset-detail-panel', 'aria-label': '导入 Excel / CSV 操作命令表', 'aria-busy': busy, style: { marginBottom: 16 } },
              h('div', { style: styles.row },
                h('div', null,
                  h('h3', { style: { margin: 0, fontSize: 16 } }, '导入 Excel（.xlsx）/ CSV / Markdown / 文本命令文件或直接粘贴'),
                  h('p', { style: styles.meta }, '无需遵循固定表头模板：自动识别「命令字 / 参数 / 示例」、顶部标题横幅、合并单元格、无表头表格及自由格式文本命令，按适用组网与中英文语义自动供真机核验检索。'))),
              h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 12 } },
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, fontWeight: 600 } },
                  h('input', { type: 'radio', name: 'sheet-import-mode', checked: sheetImportMode === 'reference', onChange: () => { setSheetImportMode('reference'); setSheetImportProgress(null); setError('') } }),
                  '操作命令参考表（推荐 · 自动识别命令字与自由格式文件，不要求四段强校验）'),
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13, fontWeight: 600 } },
                  h('input', { type: 'radio', name: 'sheet-import-mode', checked: sheetImportMode === 'cards', onChange: () => { setSheetImportMode('cards'); setSheetImportProgress(null); setError('') } }),
                  '结构化能力卡（表格含 ID/名称/执行动作/清理等列）')),
              h('div', { className: 'pangea-asset-edit-fields', style: { marginTop: 12 } },
                h('label', { style: styles.field },
                  h('span', { style: styles.label }, '选择命令文件（.xlsx / .csv / .tsv / .md / .txt / .sh）'),
                  h('input', {
                    ref: sheetFileInput,
                    type: 'file',
                    'aria-label': '选择 Excel 或 CSV 命令表文件',
                    accept: '.xlsx,.csv,.tsv,.md,.markdown,.txt,.log,.sh',
                    disabled: busy,
                    style: styles.input,
                    onChange: event => {
                      const picked = event.target.files?.[0] ?? null
                      setSheetFile(picked)
                      setSheetImportProgress(null)
                      setError('')
                      if (picked && !sheetTitle.trim()) setSheetTitle(picked.name.replace(/\.(?:xlsx|csv|tsv|md|markdown|txt|log|sh)$/i, ''))
                    },
                  })),
                sheetImportMode === 'reference' ? h('label', { style: styles.field },
                  h('span', { style: styles.label }, '参考表名称（可选，默认取文件名）'),
                  h('input', { 'aria-label': '参考表名称', disabled: busy, placeholder: '如：pgd / diagnose_usr 常用诊断命令字典', style: styles.input, value: sheetTitle, onChange: event => setSheetTitle(event.target.value) })) : null,
                h('label', { style: styles.field },
                  h('span', { style: styles.label }, '适用组网标签（可选，逗号分隔）'),
                  h('input', { 'aria-label': '适用组网标签', disabled: busy, placeholder: '如：阵列间文件存储, itest-nas, 主机+块存储', style: styles.input, value: sheetTopologyTags, onChange: event => setSheetTopologyTags(event.target.value) })),
                h('label', { style: styles.field },
                  h('span', { style: styles.label }, '适用环境前提说明（可选）'),
                  h('input', { 'aria-label': '适用环境前提说明', disabled: busy, placeholder: '如：仅适用于双阵列文件存储且对端部署 itest 模拟 NAS 组网', style: styles.input, value: sheetEnvironmentScope, onChange: event => setSheetEnvironmentScope(event.target.value) }))),
              !sheetFile ? h('label', { style: { ...styles.field, marginTop: 10 } },
                h('span', { style: styles.label }, '或直接粘贴 Excel 单元格 / Markdown 表格 / 自由格式命令行'),
                h('textarea', {
                  'aria-label': '粘贴 Excel 或 CSV 表格内容',
                  rows: 6,
                  disabled: busy,
                  placeholder: '可直接从 Excel Ctrl+C / Ctrl+V 粘贴任意列（如 命令字 / 参数 / 示例），或直接粘贴命令行记录…',
                  style: { ...styles.input, width: '100%', fontFamily: 'Consolas, monospace', fontSize: 13, lineHeight: 1.6, resize: 'vertical' },
                  value: sheetPasteText,
                  onChange: event => { setSheetPasteText(event.target.value); setSheetImportProgress(null); setError('') },
                })) : h('p', { style: { ...styles.meta, marginTop: 8 } }, `已选择文件：${sheetFile.name}（${Math.max(1, Math.round(sheetFile.size / 1024))} KB）`,
                  h('button', { type: 'button', disabled: busy, style: { ...styles.button, marginLeft: 8, padding: '2px 8px', fontSize: 12 }, onClick: () => { setSheetFile(null); setSheetImportProgress(null); setError(''); if (sheetFileInput.current) sheetFileInput.current.value = '' } }, '清除文件')),
              sheetImportMode === 'reference'
                ? h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, marginTop: 10 } },
                    h('input', { type: 'checkbox', 'aria-label': '自动脱敏表格中的字面 IPv4', checked: sheetSanitizeIps, onChange: event => setSheetSanitizeIps(event.target.checked) }),
                    '将表格中的字面 IPv4 替换为 <IP_PLACEHOLDER>（可选；不勾选则原样入库，支持内部测试命令保留认证参数）')
                : h('div', { style: { marginTop: 12, padding: 12, borderRadius: 7, background: '#f8faf8', border: '1px solid #e2e8e2' } },
                    h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600 } },
                      h('input', { type: 'checkbox', checked: capAttestNow, onChange: event => setCapAttestNow(event.target.checked) }),
                      '导入后人工签字背书生效（适用于特定组网暂不具备真机实测条件的正式手段）'),
                    capAttestNow ? h('div', { className: 'pangea-asset-edit-fields', style: { marginTop: 10 } },
                      h('label', { style: styles.field }, h('span', { style: styles.label }, '背书人 *'),
                        h('input', { disabled: busy, placeholder: '如：测试负责人姓名', style: styles.input, value: capAttestedBy, onChange: event => setCapAttestedBy(event.target.value) })),
                      h('label', { style: styles.field }, h('span', { style: styles.label }, '背书依据 *'),
                        h('input', { disabled: busy, placeholder: '如：特定组网操作规程 v1', style: styles.input, value: capAttestReason, onChange: event => setCapAttestReason(event.target.value) }))) : null),
              (sheetImportProgress?.phase === 'reading' || sheetImportProgress?.phase === 'uploading')
                ? h('div', { className: 'pangea-asset-detail-callout is-blue', role: 'status', style: { marginTop: 12 } },
                    h('div', null, h('strong', null, '正在导入'), h('p', null, sheetImportProgress.message)))
                : (error || sheetImportProgress?.phase === 'error')
                  ? h('div', { className: 'pangea-asset-callout is-error', role: 'alert', style: { marginTop: 12 } },
                      h('strong', null, '导入失败'),
                      h('p', null, error || sheetImportProgress?.message))
                  : null,
              h('div', { style: { ...styles.wrap, justifyContent: 'flex-end', alignItems: 'center', marginTop: 14 } },
                !sheetReady && !busy ? h('span', { style: { ...styles.meta, marginRight: 'auto' } },
                  !(sheetFile || sheetPasteText.trim()) ? '请先选择 .xlsx / .csv 文件（或 .md / .txt 命令文件），或在上方直接粘贴内容' : '勾选签字背书时，请先填写背书人与背书依据') : null,
                h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { setSheetImportOpen(false); setSheetImportProgress(null) } }, '取消'),
                h('button', {
                  type: 'button',
                  disabled: busy || !sheetReady,
                  style: { ...styles.button, ...styles.primary },
                  onClick: () => { void submitSpreadsheetImport() },
                }, busy ? (sheetImportProgress?.phase === 'reading' ? '正在读取文件…' : '正在解析入库…') : sheetImportMode === 'reference' ? '导入为操作命令参考表' : '导入为能力卡'))) : null,
            capFormOpen ? h('section', { className: 'pangea-asset-detail-panel', 'aria-label': '录入测试与故障手段', style: { marginBottom: 16 } },
              h('div', { style: styles.row },
                h('div', null,
                  h('h3', { style: { margin: 0, fontSize: 16 } }, '批量粘贴《测试与故障手段清单》（Markdown / Excel 表格 / JSON）'),
                  h('p', { style: styles.meta }, '支持 Markdown 二级标题清单、Markdown 表格、Excel 直接粘贴表格或 JSON 数组；可选填「适用组网」避免跨组网误用。严禁写入真实环境 IP、账号密码或 /dev/sda 系统首盘。')),
                h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => setCapManifestText(sampleManifest) }, '填入参数化模板示例')),
              h('textarea', {
                'aria-label': '测试与故障手段清单',
                rows: 10,
                disabled: busy,
                placeholder: '粘贴 Markdown 二级标题清单（## id: 名称）、Markdown 表格、Excel 表格或 JSON 数组…',
                style: { ...styles.input, width: '100%', marginTop: 12, fontFamily: 'Consolas, monospace', fontSize: 13, lineHeight: 1.6, resize: 'vertical' },
                value: capManifestText,
                onChange: event => setCapManifestText(event.target.value),
              }),
              h('div', { style: { marginTop: 12, padding: 12, borderRadius: 7, background: '#f8faf8', border: '1px solid #e2e8e2' } },
                h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, fontWeight: 600 } },
                  h('input', { type: 'checkbox', 'aria-label': '导入后直接人工背书生效', checked: capAttestNow, onChange: event => setCapAttestNow(event.target.checked) }),
                  '人工签字背书并立即作为正式手段生效（代码分析与真机核验均可消费）'),
                capAttestNow ? h('div', { className: 'pangea-asset-edit-fields', style: { marginTop: 10 } },
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '背书人 *'),
                    h('input', { 'aria-label': '背书人', disabled: busy, placeholder: '如：测试负责人姓名 / 团队代号', style: styles.input, value: capAttestedBy, onChange: event => setCapAttestedBy(event.target.value) })),
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '背书依据 *'),
                    h('input', { 'aria-label': '背书依据', disabled: busy, placeholder: '如：实验室标准故障注入与对偶恢复规程 v1', style: styles.input, value: capAttestReason, onChange: event => setCapAttestReason(event.target.value) }))) : h('p', { style: { ...styles.meta, fontSize: 12, marginTop: 6 } }, '不勾选时将存为草稿（draft）；草稿需经真机实测转正或后续人工背书后才会进入分析冻结输入。')),
              h('div', { style: { ...styles.wrap, justifyContent: 'flex-end', marginTop: 14 } },
                h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => setCapFormOpen(false) }, '取消'),
                h('button', {
                  type: 'button',
                  disabled: busy || !capManifestText.trim() || (capAttestNow && (!capAttestedBy.trim() || !capAttestReason.trim())),
                  style: { ...styles.button, ...styles.primary },
                  onClick: () => { void submitCapabilityBatch() },
                }, busy ? '正在校验入库…' : capAttestNow ? '校验并背书入库' : '保存为草稿'))) : null,
            Array.isArray(testCapabilitiesState.conflicts) && testCapabilitiesState.conflicts.length > 0
              ? h('section', {
                  className: 'pangea-asset-detail-callout',
                  role: 'region',
                  'aria-label': '双层知识冲突提示',
                  style: { marginBottom: 14, flexDirection: 'column', alignItems: 'stretch', gap: 10 },
                },
                  h('strong', null, `检测到 ${testCapabilitiesState.conflicts.length} 张能力卡在官方只读层与本地个人层同时存在修改（当前默认优先展示官方新版，本地版本已保留）：`),
                  testCapabilitiesState.conflicts.map(c => h('div', {
                    key: c.card_id,
                    style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', paddingTop: 8, borderTop: '1px solid rgba(32,74,123,0.08)' },
                  },
                    h('div', { style: styles.wrap },
                      h('strong', null, c.title || c.card_id),
                      h('code', { style: { fontSize: 12, padding: '2px 6px', borderRadius: 4, background: 'rgba(255,255,255,0.7)' } }, c.card_id),
                      c.official_status ? badge(`官方: ${c.official_status}`, 'blue') : null,
                      c.local_status ? badge(`本地: ${c.local_status}`, 'warn') : null),
                    h('div', { style: styles.wrap },
                      h('button', {
                        type: 'button',
                        disabled: busy,
                        style: styles.button,
                        onClick: () => {
                          void runCapabilityAction(
                            'resolve_capability_conflict',
                            { capability_id: c.card_id, choice: 'official' },
                            `已为「${c.card_id}」采纳官方新版。`,
                          )
                        },
                      }, '用官方新版'),
                      h('button', {
                        type: 'button',
                        disabled: busy,
                        style: { ...styles.button, ...styles.primary },
                        onClick: () => {
                          void runCapabilityAction(
                            'resolve_capability_conflict',
                            { capability_id: c.card_id, choice: 'local' },
                            `已为「${c.card_id}」保留本地版。`,
                          )
                        },
                      }, '保留本地版')))))
              : null,
            h('div', { className: 'pangea-asset-metrics pangea-asset-capability-counts', 'aria-label': '测试手段统计' },
              [['正式可用手段', capCounts.formal ?? 0], ['真机实测转正', capCounts.verified ?? 0], ['人工背书生效', capCounts.attested ?? 0], ['待转正草稿', capCounts.draft ?? 0], ['操作命令参考表', capCounts.references ?? refItems.length]].map(([label, count]) =>
                h('div', { key: label, className: 'pangea-asset-metric', style: { cursor: 'default' } },
                  h('span', { className: 'pangea-asset-metric-label' }, label),
                  h('strong', { className: 'pangea-asset-metric-value' }, count)))),
            (capItems.length || refItems.length) ? h(React.Fragment, null,
              h('div', { style: { ...styles.row, marginBottom: 12 } },
                h('input', { type: 'search', 'aria-label': '搜索测试与故障手段', placeholder: '按手段/参考表名称、ID、适用组网、场景或模块筛选…', style: { ...styles.input, flex: '1 1 280px' }, value: capSearch, onChange: event => setCapSearch(event.target.value) }),
                (testCapabilitiesState.pack_dir || testCapabilitiesState.official_pack_dir)
                  ? h('span', { style: { ...styles.meta, fontSize: 12, marginTop: 0 } }, [
                      testCapabilitiesState.pack_dir ? `知识包目录：${testCapabilitiesState.pack_dir}` : '',
                      testCapabilitiesState.official_mounted ? `官方只读：${testCapabilitiesState.official_pack_dir}${testCapabilitiesState.official_git ? ` (${testCapabilitiesState.official_git.branch || 'default'}@${testCapabilitiesState.official_git.head_sha || ''})` : ''}` : '',
                    ].filter(Boolean).join(' · '))
                  : null),
              filteredRefs.length ? h('section', { 'aria-label': '操作命令参考表', style: { marginBottom: 16, display: 'grid', gap: 10 } },
                h('h3', { style: { margin: '4px 0 0', fontSize: 14, color: '#394150' } }, `操作命令参考表（${filteredRefs.length} · 真机核验按适用组网按需查阅）`),
                filteredRefs.map(ref => {
                  const expanded = expandedReference === ref.id
                  const full = referenceDetails[ref.id] ?? ref
                  const entries = Array.isArray(full.entries) ? full.entries : []
                  return h('article', { key: ref.id, className: 'pangea-asset-detail-panel', 'aria-label': `操作命令参考表 ${ref.title}` },
                    h('div', { style: styles.row },
                      h('div', { style: { minWidth: 0 } },
                        h('div', { style: styles.wrap },
                          h('strong', { style: styles.itemTitle }, ref.title),
                          h('code', { style: { fontSize: 12, padding: '2px 6px', borderRadius: 4, background: '#f1f3f5' } }, ref.id),
                          layerBadge(ref.layer),
                          badge('操作参考 · reference', 'blue'),
                          badge(`${ref.entry_count ?? entries.length} 条记录`),
                          ...(ref.topology_tags ?? []).map(tag => badge(`组网: ${tag}`))),
                        ref.environment_scope ? h('p', { style: { ...styles.meta, marginTop: 6 } }, `适用前提：${ref.environment_scope}`) : null,
                        h('div', { style: { ...styles.meta, fontSize: 12 } },
                          `${ref.source_filename ? `来源文件：${ref.source_filename} · ` : ''}工作表：${(ref.sheets ?? []).join('、') || 'Sheet1'}${ref.warning_count ? ` · ${ref.warning_count} 条脱敏提示` : ''}`)),
                      h('div', { style: styles.wrap },
                        ref.layer !== 'official'
                          ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void runCapabilityAction('delete_command_reference', { reference_id: ref.id }, `已移除操作命令参考表「${ref.title}」。`) } }, '删除')
                          : null,
                        h('button', { type: 'button', style: styles.button, onClick: () => { void toggleReference(ref.id) } }, expanded ? '收起命令条目' : '查看命令条目'))),
                    expanded ? h('div', { style: { marginTop: 12, paddingTop: 12, borderTop: '1px solid #e5e8ec' } },
                      entries.length
                        ? h('div', { style: { overflowX: 'auto' } },
                            h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
                              h('thead', null, h('tr', { style: { textAlign: 'left', borderBottom: '1px solid #e5e8ec' } },
                                ...['Sheet/行', '场景/操作', '命令', '节点', '适用组网/备注'].map(col => h('th', { key: col, style: { padding: '6px 8px' } }, col)))),
                              h('tbody', null, entries.slice(0, 50).map((row, idx) => h('tr', { key: idx, style: { borderBottom: '1px solid #f0f2f5' } },
                                h('td', { style: { padding: '6px 8px', whiteSpace: 'nowrap', color: '#596273' } }, `${row.sheet || 'Sheet1'}#${row.row_index ?? idx + 1}`),
                                h('td', { style: { padding: '6px 8px' } }, row.scenario || '—'),
                                h('td', { style: { padding: '6px 8px', fontFamily: 'Consolas, monospace', overflowWrap: 'anywhere' } }, row.command || '—'),
                                h('td', { style: { padding: '6px 8px', whiteSpace: 'nowrap' } }, row.target_hint || '—'),
                                h('td', { style: { padding: '6px 8px', color: '#596273' } }, [
                                  ...(row.topology_tags ?? []),
                                  row.expected ? `预期: ${row.expected}` : '',
                                  row.notes || '',
                                  ...(row.extra ? Object.entries(row.extra).map(([k, v]) => `${k}: ${v}`) : []),
                                ].filter(Boolean).join(' · ') || '—'))))))
                        : h('p', { style: styles.meta }, '正在加载命令条目…'),
                      entries.length > 50 ? h('p', { style: { ...styles.meta, fontSize: 12, marginTop: 8 } }, `仅预览前 50 条（共 ${entries.length} 条，全部已落盘供真机核验按需检索）。`) : null) : null)
                })) : null,
              filteredCaps.length ? h('div', { style: { display: 'grid', gap: 12 } }, filteredCaps.map(item => {
                const expanded = expandedCapability === item.id
                const full = capabilityDetails[item.id] ?? item
                const tone = item.status === 'verified' ? 'good' : item.status === 'human_attested' ? 'blue' : 'warn'
                return h('article', { key: item.id, className: 'pangea-asset-detail-panel', 'aria-label': `测试手段 ${item.title}` },
                  h('div', { style: styles.row },
                    h('div', { style: { minWidth: 0 } },
                      h('div', { style: styles.wrap },
                        h('strong', { style: styles.itemTitle }, item.title),
                        h('code', { style: { fontSize: 12, padding: '2px 6px', borderRadius: 4, background: '#f1f3f5' } }, item.id),
                        layerBadge(item.layer),
                        badge(capStatusLabel[item.status] ?? item.status, tone),
                        badge(item.side_effect === 'readonly' ? '只读巡检' : '变更/故障注入 · 含对偶恢复'),
                        ...(item.topology_tags ?? []).map(tag => badge(`组网: ${tag}`))),
                      h('p', { style: { ...styles.meta, marginTop: 6 } }, `${item.domain ? `[${item.domain}] ` : ''}${item.intent || '未填写适用场景'}`),
                      item.environment_scope ? h('div', { style: { ...styles.meta, fontSize: 12 } }, `适用环境前提：${item.environment_scope}`) : null,
                      (item.source_modules?.length || item.required_roles?.length) ? h('div', { style: { ...styles.meta, fontSize: 12 } },
                        `节点角色：${(item.required_roles ?? []).join('、') || 'host'} · 关联源码模块：${(item.source_modules ?? []).join('、') || '通用（按源码语义匹配）'}`) : null),
                    h('div', { style: styles.wrap },
                      item.status === 'draft' ? h('button', {
                        type: 'button',
                        disabled: busy,
                        style: { ...styles.button, ...styles.primary },
                        onClick: () => {
                          const by = capAttestedBy.trim() || '测试工程师'
                          const reason = capAttestReason.trim() || '人工核验满足脱敏与对偶恢复门禁'
                          void runCapabilityAction('attest_capability', { capability_id: item.id, attested_by: by, reason }, `手段「${item.title}」已背书转正。`)
                        },
                      }, '签字背书转正') : null,
                      item.status === 'draft' ? h('button', {
                        type: 'button',
                        disabled: busy,
                        style: styles.button,
                        onClick: () => { void runCapabilityAction('delete_capability_draft', { capability_id: item.id }, `已移除草稿「${item.id}」。`) },
                      }, '删除草稿') : null,
                      h('button', { type: 'button', style: styles.button, onClick: () => { void toggleCapability(item.id) } }, expanded ? '收起四步规程' : '查看四步规程'))),
                  expanded ? h('div', { style: { marginTop: 14, paddingTop: 14, borderTop: '1px solid #e5e8ec', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 } },
                    h('div', null, h('strong', { style: { fontSize: 13 } }, '① 前置探活 (precheck)'), formatSlotList(full.precheck)),
                    h('div', null, h('strong', { style: { fontSize: 13 } }, '② 执行/注入动作 (execute)'), formatSlotList(full.execute)),
                    h('div', null, h('strong', { style: { fontSize: 13 } }, '③ 效果观测判据 (verify_effect)'), formatSlotList(full.verify_effect)),
                    h('div', null, h('strong', { style: { fontSize: 13 } }, '④ 对偶恢复清理 (cleanup)'), formatSlotList(full.cleanup)),
                    full.notes ? h('div', { style: { gridColumn: '1 / -1', fontSize: 13, color: '#596273' } }, `补充说明：${full.notes}`) : null,
                    full.attestation ? h('div', { style: { gridColumn: '1 / -1', fontSize: 12, color: '#69717d' } }, `背书记录：${full.attestation.attested_by} · ${full.attestation.reason}`) : null,
                    full.proof ? h('div', { style: { gridColumn: '1 / -1', fontSize: 12, color: '#20765a' } }, `实测凭据：关联 ${full.proof.command_ids?.length ?? 0} 条网关成功命令 · 指纹 ${String(full.proof.transcript_sha256 ?? '').slice(0, 16)}…`) : null) : null)
              })) : (!filteredRefs.length ? h('p', { role: 'status', style: styles.meta }, '没有匹配当前关键词的测试手段或操作命令参考表。') : null))
              : (!capFormOpen && !sheetImportOpen && !gitPackOpen) ? empty(
                  '尚未录入外置测试与故障手段',
                  '可直接上传操作命令 Excel / CSV 参考表（适配特定组网与自由格式记录），或批量录入四段式故障注入与巡检能力卡。',
                  '导入 Excel / CSV 命令表',
                  () => setSheetImportOpen(true),
                ) : null)
        }
        const generation = state?.methodologies?.generation_job
        const method = methodologies.find(item => item.methodology_id === expandedMethodology)
        const methodDetail = method ? { ...method, ...(methodologyDetails[method.methodology_id] ?? {}), status: method.status } : null
        const sourceSummary = ids => (ids ?? []).map(id => {
          const source = methodologySources[id]
          return source?.asset ? `${source.asset.title}${source.asset.source_name ? ` · ${source.asset.source_name}` : ''}` : id
        }).join('、') || '未提供来源资产'
        const sourceItems = ids => (ids ?? []).map((id, index) => {
          const item = Object.values(methodologySources).flatMap(source => structuredItems(source.result)).find(entry => entry.item_id === id)
          return [id, item?.title ? `${item.title}${item.symptom ? ` · ${item.symptom}` : ''}` : id]
        })
        const chooseDefect = () => { navigate('library'); setType('historical_defect'); setStatus('available') }
        if (generation && ['queued', 'running', 'finalizing'].includes(generation.status)) return h('div', { className: 'pangea-asset-detail-grid' },
          h('section', { className: 'pangea-asset-process-hero' }, h('div', { className: 'pangea-b08-process-top' }, h('span', { className: 'pangea-asset-process-symbol' }, '✧'), badge(jobLabel[generation.status] ?? generation.status, 'blue')), h('h2', null, '把已确认的历史问题整理为检查项'), h('p', null, '正在核对适用条件、检查内容与来源条目。完成后会形成方法论候选，供你确认并启用。'), h('div', { className: 'pangea-asset-process-steps' }, h('div', { className: 'done' }, '01 · 已审核输入', h('small', null, `${(generation.source_item_ids ?? []).length || (generation.source_asset_ids ?? []).length} 个来源条目`)), h('div', { className: 'active' }, '02 · 整理检查内容', h('small', null, '当前进行中')), h('div', null, '03 · 确认启用', h('small', null, '等待内容完成'))), h('div', { style: styles.wrap }, generation.session_id ? h('button', { type: 'button', style: styles.button, onClick: () => { void openAnalysisSession(ctx, generation.session_id) } }, '打开处理会话') : null, h('button', { type: 'button', disabled: loading, style: styles.button, onClick: () => { void load() } }, '刷新状态'))),
          h('aside', { className: 'pangea-asset-detail-side' }, h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '本次来源'), h('p', null, sourceSummary(generation.source_asset_ids)), detailPairs([...sourceItems(generation.source_item_ids), ['审核状态', '已通过'], ['处理状态', jobLabel[generation.status] ?? generation.status]])), h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '已有方法论'), h('p', null, '生成过程独立记录，已启用的内容继续用于后续分析。'))))
        if (method) return h(React.Fragment, null,
          h('div', { className: 'pangea-b08-detail-top' }, h('div', null, h('div', { className: 'pangea-b08-badges' }, badge('用户方法论'), badge(METHODOLOGY_STATUS[method.status] ?? method.status, method.status === 'enabled' ? 'good' : method.status === 'candidate' ? 'warn' : '')), h('h2', null, method.title), h('p', null, `${(methodDetail.checks ?? []).length} 项检查 · ${(methodDetail.source_item_ids ?? []).length} 个来源条目`)), h('button', { type: 'button', disabled: busy, className: method.status === 'enabled' ? '' : 'pangea-b08-primary', style: method.status === 'enabled' ? styles.button : undefined, onClick: () => { void act(method.status === 'enabled' ? 'disable_methodology' : 'enable_methodology', { methodology_id: method.methodology_id }) } }, method.status === 'enabled' ? '停用方法论' : '启用方法论')),
          h('div', { className: `pangea-asset-detail-callout ${method.status === 'candidate' ? 'is-warn' : 'is-blue'}` }, h('div', null, h('strong', null, method.status === 'enabled' ? '已用于后续新分析' : method.status === 'disabled' ? '已停止用于后续新分析' : '先核对检查内容，再确认启用'), h('p', null, method.status === 'enabled' ? '适用条件匹配时，这组检查项会作为新的分析输入。已有 Run 保留其冻结版本。' : method.status === 'disabled' ? '内容与来源仍可查看。需要继续使用时，可重新启用。' : '确认适用条件与来源记录后，将这组检查项加入后续分析。'))),
          h('div', { className: 'pangea-asset-detail-grid' }, h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '适用条件'), (methodDetail.applicable_when ?? []).length ? h('ul', null, methodDetail.applicable_when.map((item, index) => h('li', { key: index }, item))) : h('p', null, '未提供适用条件。'), h('hr'), h('h3', null, '检查项'), h('ol', { className: 'pangea-b08-checklist' }, (methodDetail.checks ?? []).map((item, index) => h('li', { key: index }, h('strong', null, String(index + 1).padStart(2, '0')), h('span', null, typeof item === 'string' ? item : h(React.Fragment, null, item.title ? h('strong', { className: 'pangea-b08-check-title' }, item.title) : null, h('span', null, item.description ?? item.text ?? item.content ?? '未提供检查说明'))))))),
            h('aside', { className: 'pangea-asset-detail-side' }, h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '来源与依据'), h('p', null, sourceSummary(methodDetail.source_asset_ids)), h('p', { className: 'pangea-b08-source-status' }, '已审核来源'), detailPairs(sourceItems(methodDetail.source_item_ids))), h('section', { className: 'pangea-asset-detail-panel' }, h('h3', null, '版本如何使用'), h('p', null, '启用状态影响后续分析。内容变化后需要重新确认，已有 Run 继续展示其当时冻结的版本。')))))
        if (!methodologies.length) return h(React.Fragment, null, empty('从历史问题中积累检查经验', '选择已审核通过的历史缺陷，整理适用条件与检查项，再确认启用。', '选择历史缺陷', chooseDefect), h('div', { className: 'pangea-b08-empty-steps' }, [['清晰的适用条件', '说明在哪类代码与场景中使用。'], ['可核对的检查项', '将历史经验转成具体检查内容。'], ['保留来源关系', '每组检查项可回到原始缺陷记录。']].map(([heading, text]) => h('section', { key: heading, className: 'pangea-asset-detail-panel' }, h('h3', null, heading), h('p', null, text)))))
        return h(React.Fragment, null,
          intro('把已确认的问题，变成下一次检查', '从已审核的历史缺陷整理检查项，确认启用后用于新的分析。', h('button', { type: 'button', style: styles.button, onClick: chooseDefect }, '选择历史缺陷')),
          h('div', { className: 'pangea-b08-method-grid' }, methodologies.map(item => h('article', { key: item.methodology_id, className: 'pangea-b08-method-card' }, h('div', { className: 'pangea-b08-row-top' }, h('span', { className: 'pangea-asset-filemark' }, '☷'), badge(METHODOLOGY_STATUS[item.status] ?? item.status, item.status === 'enabled' ? 'good' : item.status === 'candidate' ? 'warn' : '')), h('h3', null, item.title), h('p', null, item.summary ?? item.description ?? '核对适用条件、检查项与来源。'), h('hr'), h('p', null, `${(item.source_item_ids ?? []).length} 个来源条目 · ${(item.checks ?? []).length} 项检查`), h('div', { style: styles.wrap }, h('button', { type: 'button', style: styles.button, onClick: () => { void toggleMethodology(item.methodology_id) } }, '查看详情'), h('button', { type: 'button', disabled: busy, className: item.status === 'candidate' ? 'pangea-b08-primary' : '', style: item.status === 'candidate' ? undefined : styles.button, onClick: () => { void act(item.status === 'enabled' ? 'disable_methodology' : 'enable_methodology', { methodology_id: item.methodology_id }) } }, item.status === 'enabled' ? '停用' : '启用'))))),
          h('div', { className: 'pangea-asset-detail-callout is-blue' }, h('div', null, h('strong', null, '内容与启用状态分别确认'), h('p', null, '方法论内容更新后会回到待启用状态；已有分析保留其冻结版本。'))))
      }
      const firstAsset = !waitingForAssets && !error && !assets.length && !hasAppliedFilters && section === 'library'
      return h('div', { className: 'pangea-asset-root', style: styles.root, role: 'region', 'aria-label': 'PANGEA 资产管理' },
        h('style', null, `
          ${assetContentStyles}
          .pangea-asset-root{container-type:inline-size;container-name:pangea-assets}
          .pangea-asset-root *{box-sizing:border-box}
          .pangea-asset-root dialog.pangea-asset-archive {
            position:fixed;inset:0;margin:auto;width:min(440px,calc(100vw - 40px));max-height:90vh;padding:24px;
            color:var(--pangea-ink);background:white;border:1px solid var(--pangea-hairline);border-radius:20px;
            overflow-wrap:anywhere;box-shadow:var(--pangea-dialog-shadow)
          }
          .pangea-asset-archive::backdrop{background:var(--pangea-veil,#172c537a);backdrop-filter:blur(4px)}
          .pangea-asset-archive h2{font-size:20px;margin:0 0 16px}
          .pangea-asset-archive p{font-size:14px;line-height:1.7;color:var(--pangea-muted);margin:8px 0 22px}
          .pangea-asset-archive footer{display:flex;gap:10px;justify-content:flex-end}
          .pangea-asset-root dialog.pangea-asset-archive .is-confirm{background:var(--pangea-red,#bf3139);color:#fff;border:0;border-radius:10px;font-size:14px;padding:6px 14px;min-height:36px}
          .pangea-asset-root dialog.pangea-asset-archive .is-confirm:hover{background:#a5232b}
          .pangea-asset-layout{
            --asset-main-column:minmax(0,1800px);
            display:grid;grid-template-columns:var(--asset-main-column);justify-content:center;min-height:100%
          }
          .pangea-asset-layout.has-assistant{grid-template-columns:var(--asset-main-column) 304px;column-gap:16px;align-items:start;align-content:start}
          .pangea-asset-layout.has-assistant>main{display:contents}
          .pangea-asset-layout.has-assistant .pangea-asset-header{grid-column:1/-1}
          .pangea-asset-layout.has-assistant .pangea-asset-content{grid-column:1;padding-right:0!important}
          .pangea-asset-layout.is-importing{margin-right:0}
          .pangea-asset-layout.is-importing .pangea-asset-header{width:100%}
          .pangea-asset-layout.is-importing .pangea-asset-assistant{margin:16px 24px 24px 0;padding:18px;border:1px solid #e1e5eb;border-radius:8px;background:#fff;top:116px;max-height:calc(100vh - 148px)}
          .pangea-asset-content{width:100%;min-width:0}
          .pangea-asset-assistant{padding:24px;border-left:1px solid var(--dsw-alias-border-l2,#dce1e7);position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;background:var(--dsw-alias-bg-layer-1,#fff)}
          .pangea-asset-detail{margin-right:1px}
          .pangea-asset-detail-top{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px;flex-wrap:wrap}
          .pangea-asset-detail-top h2{font-size:20px;line-height:1.5;margin:0;color:#24282d;overflow-wrap:anywhere}
          .pangea-asset-detail-heading{display:flex;align-items:center;flex-wrap:wrap;gap:10px 16px;margin-bottom:8px}
          .pangea-asset-detail-grid{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:16px;align-items:start}
          .pangea-asset-detail-panel{min-width:0;padding:18px;border:1px solid #e1e5eb;border-radius:8px;background:#fff}
          .pangea-asset-detail-side{display:grid;gap:18px}
          .pangea-asset-detail-side>.pangea-asset-detail-panel{padding:16px}
          .pangea-asset-detail-panel h3{font-size:16px;margin:0 0 12px}
          .pangea-asset-detail-badges{display:flex;align-items:center;gap:8px;font-size:12px;color:#4b617a}
          .pangea-asset-detail-badges span{padding:5px 8px;border-radius:4px;background:#f1f3f1}
          .pangea-asset-detail-badges .is-good{color:#23724b;background:#e9f4ee}
          .pangea-asset-detail-badges .is-warn{color:#925306;background:#fcf3e3}
          .pangea-asset-detail-badges .is-error{color:#a33b3b;background:#faebeb}
          .pangea-asset-detail-subtabs{display:flex;gap:20px;border-bottom:1px solid #e1e5eb;margin-bottom:16px;overflow:auto}
          .pangea-asset-detail-subtabs button{border:0;background:none;padding:3px 0 13px;color:#67717c;font:inherit;font-size:14px;cursor:pointer}
          .pangea-asset-detail-subtabs button[aria-current=page]{border-bottom:2px solid var(--asset-blue);color:#0068d6;font-weight:650}
          .pangea-asset-detail-kv{display:grid;grid-template-columns:100px minmax(0,1fr);gap:10px 14px;margin:0;font-size:14px;line-height:1.65}
          .pangea-asset-detail-kv dt{color:#71808d}.pangea-asset-detail-kv dd{margin:0;overflow-wrap:anywhere}
          .pangea-asset-detail-item{border:0;border-top:1px solid #e1e5eb;margin-top:0;padding:14px 0;background:#fff}
          .pangea-asset-detail-item summary{cursor:pointer;font-size:14px;font-weight:650}
          .pangea-asset-detail-item .pangea-asset-detail-kv{margin-top:21px;grid-template-columns:112px minmax(0,1fr)}
          .pangea-asset-detail-source-note{margin-top:18px;padding:14px 16px;border-left:2px solid #bed1b0;background:#f7f8f5;color:#637384;font-size:12px;overflow-wrap:anywhere}
          .pangea-asset-normalized-source{font-size:14px;line-height:1.9;white-space:pre-wrap;overflow-wrap:anywhere}
          .pangea-asset-normalized-source h3{font-size:17px;margin:28px 0 17px}
          .pangea-asset-normalized-source h4{font-size:14px;margin:27px 0 12px}
          .pangea-asset-normalized-source p{margin:0 0 19px}
          .pangea-asset-detail-callout{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:17px 18px;margin:0 0 18px;border-radius:6px;background:#fcf3e4;color:#9f620e;font-size:14px}
          .pangea-asset-detail-callout.is-blue{background:#edf4f9;color:#486d92}
          .pangea-asset-detail-callout strong{display:block;margin-bottom:5px}
          .pangea-asset-detail-callout p{margin:0;line-height:1.7}
          .pangea-asset-detail-log{display:grid;gap:19px;margin:0;padding:0 0 0 25px;border-left:1px solid #d8dfd3;list-style:none}
          .pangea-asset-detail-log li{position:relative;font-size:12px;line-height:1.7}
          .pangea-asset-detail-log li:before{content:'';position:absolute;left:-29px;top:5px;width:6px;height:6px;border-radius:50%;background:#829a78}
          .pangea-asset-detail-log time{display:block;color:#8e999c;font-size:12px}
          .pangea-asset-process-hero{padding:30px;border:1px solid #e1e5df;border-radius:10px;background:#fff}
          .pangea-asset-process-heading{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
          .pangea-asset-process-symbol{display:grid;place-items:center;width:50px;height:50px;border:1px solid #dce6d3;border-radius:11px;background:#f7faf4;color:#82966e}
          .pangea-asset-process-symbol svg{width:22px;height:22px}
          .pangea-asset-process-hero h2{font-size:21px;margin:0;flex:1;min-width:160px;overflow-wrap:anywhere}
          .pangea-asset-process-hero p{font-size:14px;line-height:1.7;color:#667383}
          .pangea-asset-process-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:31px 0 20px}
          .pangea-asset-process-steps div{border-top:2px solid #e2e6e0;padding-top:11px;font-size:12px;color:#6b747e}
          .pangea-asset-process-steps div.done{border-color:#4f8b6b;color:#36775a}.pangea-asset-process-steps div.active{border-color:#c7152a;color:#c7152a}
          .pangea-asset-process-steps small{display:block;margin-top:5px;color:#7a858d}
          .pangea-asset-detail-table-wrap{overflow-x:auto}
          .pangea-asset-detail-table-wrap .pangea-asset-table{min-width:0;width:100%;table-layout:fixed;font-size:12px}
          .pangea-asset-detail-table-wrap .pangea-asset-table :is(th,td){padding:13px 10px;min-width:0;overflow-wrap:anywhere;white-space:normal}
          .pangea-asset-detail-table-wrap .pangea-asset-table :is(th,td):nth-child(1){width:14%}
          .pangea-asset-detail-table-wrap .pangea-asset-table :is(th,td):nth-child(2){width:28%}
          .pangea-asset-detail-table-wrap .pangea-asset-table :is(th,td):nth-child(3){width:32%}
          .pangea-asset-detail-table-wrap .pangea-asset-table :is(th,td):nth-child(4){width:26%}
          .pangea-asset-modal-scrim:has(.pangea-asset-designed-edit){backdrop-filter:blur(2px)}
          .pangea-asset-designed-edit{padding:28px}
          .pangea-asset-designed-edit .pangea-asset-edit-fields{align-items:start;margin-top:20px;gap:18px}
          .pangea-asset-edit-hint{font-size:12px;line-height:1.7;color:#4f6682;font-weight:400}
          .pangea-asset-stale-content-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:20px}
          .pangea-asset-stale-content-heading h3{margin:0}
          .pangea-asset-history-record{margin-top:14px;padding:16px;border-radius:7px;background:#f2f3f1;font-size:12px}
          .pangea-asset-history-record .pangea-asset-detail-badges{margin-left:auto}
          .pangea-asset-history-record p{margin:11px 0 0;color:#4f6682;line-height:1.8}
          .pangea-asset-record-heading{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px;margin-bottom:14px}
          .pangea-asset-record-heading h3{margin:0}.pangea-asset-record-heading>span:last-child{margin-left:auto}
          .pangea-asset-log-disclosure{margin:12px 0 16px}.pangea-asset-log-disclosure summary{cursor:pointer;font-size:13px;color:#637384}
          .pangea-asset-log-disclosure[open]>.pangea-asset-record-body{margin-top:14px}
          .pangea-asset-record-body>.pangea-asset-detail-log{margin-bottom:18px}
          .pangea-asset-history-entry{margin-top:18px;border-top:1px solid #e5e7e4;padding-top:16px}.pangea-asset-history-entry>summary{cursor:pointer}
          .pangea-asset-history-summary{display:inline-flex;align-items:center;flex-wrap:wrap;gap:12px;font-size:13px}.pangea-asset-history-summary>span{color:#637384}
          .pangea-b08-intro,.pangea-b08-detail-top,.pangea-b08-row-top{display:flex;align-items:center;justify-content:space-between;gap:18px}
          .pangea-b08-intro{margin:1px 0 23px}.pangea-b08-intro h2,.pangea-b08-detail-top h2{font-size:20px;margin:0}.pangea-b08-intro p,.pangea-b08-detail-top p{font-size:12px;color:#4f6682;margin:9px 0 0}
          .pangea-b08-badges{display:flex;align-items:center;gap:8px;margin-bottom:13px;color:#4f6682;font-size:12px}.pangea-b08-badge{display:inline-flex;padding:5px 8px;border-radius:4px;background:#f1f3f1;font-size:12px;color:#4b617a}.pangea-b08-badge.warn{background:#fcf3e3;color:#925306}.pangea-b08-badge.good{background:#e9f4ee;color:#23724b}.pangea-b08-badge.blue{background:#edf3f8;color:#496988}
          .pangea-b08-primary{background:var(--asset-blue)!important;border:1px solid var(--asset-blue)!important;border-radius:6px;color:#fff!important;padding:9px 13px;font-size:12px;min-height:36px;cursor:pointer}.pangea-b08-primary:disabled{opacity:.5;cursor:not-allowed}
          .pangea-b08-review-row,.pangea-b08-review-item,.pangea-b08-method-card{background:#fff;border:1px solid #e2e4e2;border-radius:9px;padding:22px}.pangea-b08-review-row{margin-bottom:18px}.pangea-b08-row-title{flex:1}.pangea-b08-row-title h3,.pangea-b08-review-item h3,.pangea-b08-method-card h3{font-size:15px;margin:0}.pangea-b08-row-title p{color:#4f6682;font-size:12px;margin:7px 0 0}
          .pangea-b08-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;border-top:1px solid #e5e7e4;margin-top:20px;padding-top:18px}.pangea-b08-stats>div{padding-left:24px;border-left:1px solid #e5e7e4}.pangea-b08-stats>div:first-child{padding-left:0;border:0}.pangea-b08-stats span,.pangea-b08-stats small{display:block;color:#4f6682;font-size:12px}.pangea-b08-stats strong{display:block;font-size:23px;font-weight:500;margin:5px 0}
          .pangea-b08-detail-top{margin:0 0 24px}.pangea-b08-review-item{margin-bottom:16px}.pangea-b08-review-item .pangea-asset-detail-kv{margin-top:19px}.pangea-b08-review-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px;margin-top:20px}.pangea-b08-review-fields label{display:grid;gap:8px;font-size:12px;font-weight:600}.pangea-b08-review-fields :is(input,select){min-height:39px;width:100%;padding:8px 12px;border:1px solid #dfe1df;border-radius:6px;background:#fff;font-size:14px}.pangea-b08-review-foot{display:flex;align-items:center;justify-content:space-between;color:#4f6682;font-size:12px;margin:20px 0}.pangea-b08-source-preview{font-size:13px;color:#555e6c;line-height:1.7;margin:12px 0;max-height:150px;overflow:auto}.pangea-b08-source-preview:has(+ details[open]){display:none}
          .pangea-b08-empty{display:flex;min-height:410px;align-items:center;justify-content:center;flex-direction:column;text-align:center;border:1px solid #e2e4e2;border-radius:9px;background:#fff;padding:32px}.pangea-b08-empty h2{font-size:20px;margin:0}.pangea-b08-empty p{font-size:12px;color:#4f6682;line-height:1.8;margin:14px 0 20px}.pangea-b08-empty-steps,.pangea-b08-method-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:24px}
          .pangea-b08-archive-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:15px;color:#4f6682;font-size:12px}.pangea-b08-archive-toolbar form{flex:1}.pangea-b08-archive-toolbar input{width:100%;height:40px;padding:8px 12px;border:1px solid #dfe1df;border-radius:6px}.pangea-b08-archive-table{overflow-x:auto;border:1px solid #e2e4e2;border-radius:8px;background:#fff}.pangea-b08-archive-table table{width:100%;border-collapse:collapse;font-size:12px}.pangea-b08-archive-table th{text-align:left;background:#f2f3f1;color:#4f6682;font-weight:400;padding:14px}.pangea-b08-archive-table td{padding:16px 14px;border-top:1px solid #e5e7e4}.pangea-b08-note{font-size:12px;color:#4f6682;margin-top:19px}
          .pangea-b08-method-card{min-height:275px}.pangea-b08-method-card h3{margin:22px 0 12px}.pangea-b08-method-card p{font-size:12px;color:#4f6682;line-height:1.7}.pangea-b08-method-card hr,.pangea-asset-detail-panel hr{border:0;border-top:1px solid #e5e7e4;margin:20px 0}.pangea-b08-checklist{list-style:none;padding:0}.pangea-b08-checklist li{display:flex;gap:20px;padding:18px 0;border-top:1px solid #e5e7e4;font-size:14px}.pangea-b08-checklist strong{color:#b62836}
          .pangea-b08-archive-table :is(th,td):not(:first-child){width:1%;white-space:nowrap}
          .pangea-b08-archive-table th{background:#f8fbff;color:#666f7c;font-weight:500}
          .pangea-b08-archive-meta{display:none;color:#4f6682;font-size:12px;margin-top:5px}
          .pangea-b08-checklist li>span{display:grid;gap:6px}.pangea-b08-checklist .pangea-b08-check-title{color:#1d3555;font-size:14px}.pangea-b08-checklist li>span>span{color:#68727b;line-height:1.6}.pangea-b08-source-status{color:#23724b!important;font-size:12px!important;margin:10px 0!important}.pangea-b08-process-top{display:flex;align-items:flex-start;justify-content:space-between}
          .pangea-b07-structured-stack{display:grid;gap:20px;align-content:start}.pangea-b07-structured h3,.pangea-b07-reference h3{margin:0 0 22px}.pangea-b07-structured-title{display:flex;align-items:center;justify-content:space-between}.pangea-b07-structured .pangea-asset-detail-kv{margin:0 0 20px}.pangea-b07-structured-collapsed{border:1px solid #e1e4df;border-radius:7px;background:#fff;padding:17px 20px;font-size:12px}.pangea-b07-structured-collapsed summary{font-weight:650;cursor:pointer}.pangea-b07-structured-collapsed[open] .pangea-asset-detail-kv{margin:22px 0}.pangea-b07-reference{padding:29px 26px}.pangea-b07-fact{margin-top:22px}.pangea-b07-fact h4{margin:0 0 10px;font-size:14px}.pangea-b07-fact p{font-size:12px;line-height:1.8}.pangea-b07-fact .pangea-asset-detail-source-note{margin-top:20px}.pangea-b07-example-table{overflow-x:auto;margin:20px 0}.pangea-b07-example-table table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px;min-width:580px}.pangea-b07-example-table th{text-align:left;background:#f2f3f1;font-weight:400;color:#4f6682}.pangea-b07-example-table :is(th,td){padding:15px 13px;border-bottom:1px solid #e5e7e4;vertical-align:top}.pangea-b07-example-table :is(th,td):first-child{width:90px}.pangea-b07-example-table :is(th,td):nth-child(2){width:34%}.pangea-b07-source-preview{margin:20px 0;font-size:12px}.pangea-b07-source-preview summary{cursor:pointer}.pangea-b07-source-preview .pangea-asset-normalized-source{margin-top:12px}.pangea-b07-example-note{margin:0}
          @container pangea-assets (max-width:850px){.pangea-b08-method-grid,.pangea-b08-empty-steps{grid-template-columns:1fr}.pangea-b08-review-fields{grid-template-columns:1fr}.pangea-b08-intro,.pangea-b08-detail-top{align-items:flex-start;flex-direction:column}}
          .pangea-asset-edit-warning{padding:18px;margin:20px 0 0;border:1px solid #f0d7a9;border-radius:7px;background:#fcf4e5;color:#9c641b;font-size:12px;line-height:1.7}
          @container pangea-assets (max-width:1050px){.pangea-asset-detail-grid{grid-template-columns:minmax(0,1fr)}.pangea-asset-detail-side{grid-template-columns:repeat(2,minmax(0,1fr))}}
          .pangea-asset-breadcrumb{display:flex;align-items:center;gap:9px;color:#4f6682;font-size:12px;margin-bottom:17px}
          .pangea-asset-breadcrumb span:last-child{color:#323841}
          .pangea-asset-header-actions{align-self:center;padding-bottom:0}
          .pangea-asset-tabs{display:flex;gap:20px;overflow-x:auto;margin-top:12px;scrollbar-width:thin}
          .pangea-asset-tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;padding:10px 0;white-space:nowrap;color:#788087;font-size:14px}
          .pangea-asset-tabs button[aria-current=page]{border-bottom-color:var(--asset-blue);color:#1d3555;font-weight:650}
          .pangea-asset-header-subtitle{color:#4f6682!important;font-size:12px!important;line-height:1.8!important;margin-top:9px!important}
          .pangea-asset-form-grid{display:grid;grid-template-columns:minmax(150px,1fr) minmax(0,2fr);gap:20px;margin-top:24px}
          .pangea-asset-file{padding:22px;border:1px dashed #bac4d1;border-radius:10px;background:#fafbfc;margin-top:20px}
          .pangea-asset-file input{width:100%;border:0;background:transparent;padding:8px 0}
          .pangea-asset-file input::file-selector-button{padding:10px 16px;border:1px solid #dce1e7;border-radius:8px;background:white;font:inherit;margin-right:14px;cursor:pointer}
          .pangea-asset-import-card{padding:24px!important}
          .pangea-asset-import-intro{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
          .pangea-asset-import-intro p{margin:5px 0 0}
          .pangea-asset-import-modes{display:flex;gap:8px;margin:16px 0;padding-bottom:0;border-bottom:0}
          .pangea-asset-import-modes button{display:inline-flex;align-items:center;gap:7px;min-height:34px;border:1px solid #dfe3dc;border-radius:6px;background:#fff;padding:6px 12px;color:#555f58;font:inherit;font-size:12px;cursor:pointer}
          .pangea-asset-import-modes button[aria-pressed=true]{border-color:#1d3555;color:#fff;background:#1d3555}
          .pangea-asset-import-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
          .pangea-asset-import-fields label>span{display:flex;align-items:center;gap:6px}
          .pangea-asset-import-fields label>span small{color:#536b89;font-size:12px;font-weight:400}
          .pangea-asset-dropzone{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:148px;margin:16px 0;padding:18px;border:1px dashed #cdd3c8;border-radius:10px;background:#fafbf8;text-align:center;transition:background .15s,border-color .15s}
          .pangea-asset-dropzone.is-dragging{border-color:#82966e;background:#f3f7ee}
          .pangea-asset-dropzone h3{margin:12px 0 5px;font-size:15px;font-weight:600}
          .pangea-asset-dropzone p{margin:0 0 15px;color:#828a89;font-size:12px;line-height:1.7}
          .pangea-asset-dropzone-icon{color:#788a6d}
          .pangea-asset-file-selected{display:flex;align-items:center;gap:13px;min-height:94px;margin:21px 0 16px;padding:15px 18px;border:1px solid #dde3d6;border-radius:9px;background:#fbfcf8}
          .pangea-asset-import-card.has-file .pangea-asset-file-selected{margin:25px 0 23px}
          .pangea-asset-file-selected>div{min-width:0;flex:1}
          .pangea-asset-file-selected strong{display:block;overflow-wrap:anywhere;font-size:14px}
          .pangea-asset-file-selected p{margin:4px 0 0;color:#808b81;font-size:12px}
          .pangea-asset-file-mark{display:grid;place-items:center;width:36px;height:40px;flex:0 0 36px;border:1px solid #e2e6de;border-radius:6px;background:#f8faf5;color:#7f8c7b}
          .pangea-asset-local-path{margin:16px 0 0}
          .pangea-asset-local-path summary{color:#4b617a;font-size:12px}
          .pangea-asset-callout{margin-top:21px;padding:16px;border-radius:7px;background:#f3f4f2;color:#1d3555;font-size:12px;line-height:1.8}
          .pangea-asset-import-card.has-file .pangea-asset-callout{margin-top:23px}
          .pangea-asset-callout.is-coverage{background:#edf3f8;color:#496988;min-height:77px}
          .pangea-asset-callout.is-coverage p{margin:2px 0 0 26px}
          .pangea-asset-callout.is-error{background:#fbefef;color:#b62836}
          .pangea-asset-callout.is-error p{margin:5px 0 0 26px}
          .pangea-asset-import-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:22px;padding-top:18px;border-top:1px solid #e5e9e2}
          .pangea-asset-import-card.has-file .pangea-asset-import-footer{margin-top:24px}
          .pangea-asset-layout.is-importing .pangea-asset-return,.pangea-asset-import-footer .pangea-asset-cancel{border-color:transparent!important;background:transparent!important}
          .pangea-asset-readiness{margin-top:20px;padding:13px 14px;border:1px solid #eadfc6;border-radius:7px;background:#fbf8ef;color:#806c40}
          .pangea-asset-readiness.is-blocked{position:relative;padding:12px}
          .pangea-asset-readiness.is-ready{border-color:transparent;background:#eaf5ee;color:#20765a}
          .pangea-asset-readiness-title{display:flex;align-items:center;gap:9px}
          .pangea-asset-readiness strong{font-size:14px}
          .pangea-asset-readiness p{margin:5px 0 0 26px;font-size:12px;line-height:1.7}
          .pangea-asset-open-settings{display:inline-flex;margin:10px 0 0 26px;border:1px solid #e6d9be;border-radius:5px;background:#fff;padding:5px 10px;color:#926316;font:inherit;font-size:12px;cursor:pointer}
          .pangea-asset-coverage-info{font-size:12px;color:#4f6682;line-height:1.9}
          .pangea-asset-coverage-icon{display:grid;place-items:center;width:50px;height:50px;margin:17px 0 21px;border:1px solid #dce6d3;border-radius:12px;background:#f8faf5;color:#82966e}
          .pangea-asset-coverage-info h3{margin:0 0 13px;color:#1d3555;font-size:18px;line-height:1.4}
          .pangea-asset-coverage-info p{margin:0}
          .pangea-asset-coverage-info hr{border:0;border-top:1px solid #e5e7e4;margin:17px 0}
          .pangea-asset-table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.6}
          .pangea-asset-table th,.pangea-asset-table td{text-align:left;padding:14px 12px;border-bottom:1px solid #e5e9ef;overflow-wrap:anywhere}
          .pangea-asset-table th{background:#f7f8fa;color:#596273;font-weight:600;white-space:nowrap}
          .pangea-asset-table td:nth-child(2){min-width:180px}
          .pangea-asset-metrics{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}
          .pangea-asset-metric{display:inline-flex;align-items:baseline;gap:10px;min-height:36px;padding:6px 12px;min-width:0;border:1px solid #e1e5eb;border-radius:6px;background:#fff;font:inherit;cursor:pointer}
          .pangea-asset-metric[aria-pressed=true]{border-color:#c3ddfa;background:#e7f2ff}
          .pangea-asset-metric-label{font-size:12px;color:#4b617a}
          .pangea-asset-metric-value{font-size:18px;font-weight:600;line-height:1.4;font-variant-numeric:tabular-nums;margin:0}
          .pangea-asset-metric-value+.pangea-asset-metric-label{font-size:12px;line-height:1.8;margin-top:2px}
          .pangea-asset-filters{display:flex;align-items:center;gap:12px;margin-bottom:12px;flex-wrap:wrap}
          .pangea-asset-search-summary{display:flex;align-items:center;gap:16px;margin-bottom:14px;min-height:40px}
          .pangea-asset-search-summary-form{flex:1 1 auto;min-width:0}
          .pangea-asset-search-summary-form input{width:100%;height:40px;min-height:40px}
          .pangea-asset-search-summary-chip{flex:0 0 auto;border:0;background:transparent;padding:8px 0;color:#71809a;font:inherit;font-size:12px;line-height:1.4;white-space:nowrap;cursor:pointer}
          .pangea-asset-filter-search{flex:1 1 260px;min-width:180px}
          .pangea-asset-filter-search form{width:100%;align-items:center!important}
          .pangea-asset-filter-search input{width:100%;height:40px;min-height:40px;transform:translateY(-1px)}
          .pangea-asset-filter-options{position:relative;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
          .pangea-asset-more-filters>summary{height:30px;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;border:1px solid #e5e7e4;border-radius:5px;background:#fff;padding:0 11px;color:#1d3555;font:inherit;font-size:12px;line-height:1.7;cursor:pointer}
          .pangea-asset-more-filters{position:relative;flex:0 0 auto}
          .pangea-asset-more-filters>summary{position:relative;gap:6px;padding:0 10px;list-style:none}
          .pangea-asset-more-filters:hover>summary,.pangea-asset-more-filters:focus-within>summary,.pangea-asset-more-filters[open]>summary,.pangea-asset-more-filters>summary[aria-label*="已应用筛选"]{opacity:1}
          .pangea-asset-more-filters>summary::-webkit-details-marker{display:none}
          .pangea-asset-filter-popover{position:absolute;z-index:8;top:calc(100% + 8px);right:0;width:min(280px,calc(100vw - 48px));padding:14px;border:1px solid #e1e4e2;border-radius:9px;background:#fff;box-shadow:0 12px 32px #18212a24}
          .pangea-asset-filter-popover label{display:block;margin-bottom:12px}
          .pangea-asset-filter-popover select{width:100%;height:36px}
          .pangea-asset-filter-popover>button{width:100%}
          .pangea-asset-list{width:100%;border:1px solid #e5e7e4;border-radius:9px;overflow:hidden;background:#fff}
          .pangea-asset-list table{width:100%;border-collapse:collapse;text-align:left;font-size:14px}
          .pangea-asset-list-head{background:#f3f4f2;color:#4f6682}
          .pangea-asset-list-head th{white-space:nowrap;padding:11px 14px;font-size:12px;font-weight:500;line-height:1.8;border-bottom:1px solid #e5e7e4}
          .pangea-asset-list-row td{padding:12px 14px;vertical-align:middle;font-size:12px;line-height:1.8;border-bottom:1px solid #e5e7e4}
          .pangea-asset-list input[type=checkbox]{width:15px;height:15px;margin:0;flex-shrink:0}
          .pangea-asset-list-row:last-child td{border-bottom:0}
          .pangea-asset-list-row:hover{background:#fbfcfb}
          .pangea-asset-file-cell{display:flex;align-items:center;gap:12px;min-width:0}
          .pangea-asset-filemark{width:34px;height:38px;flex:0 0 34px;display:grid;place-items:center;border:1px solid #e2e6de;border-radius:6px;background:#f8faf5;color:#7f8c7b;font-size:9px;font-weight:650}
          .pangea-asset-filemeta{min-width:0}
          .pangea-asset-filetitle{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:0;border:0;background:transparent;color:#496988;text-align:left;font:inherit;font-size:12px;line-height:1.7;cursor:pointer;overflow-wrap:anywhere}
          .pangea-asset-filetitle svg{width:17px;height:17px;flex:0 0 17px;stroke-width:1.65}
          .pangea-asset-filetitle:hover{text-decoration:underline}
          .pangea-asset-filepath{color:#4f6682;font-size:12px;line-height:1.8;margin-top:4px;overflow-wrap:anywhere}
          .pangea-asset-row-badge{display:inline-block;border-radius:6px;padding:3px 8px;background:#f3f4f2;color:#4f6682;font-size:12px;line-height:1.5;white-space:nowrap}
          .pangea-asset-row-badge.is-available{background:#eaf5ee;color:#20765a}
          .pangea-asset-row-badge.is-pending{background:#fbf4e6;color:#926316}
          .pangea-asset-row-badge.is-processing{background:#edf3f8;color:#496988}
          .pangea-asset-row-badge.is-error{background:#fbefef;color:#b62836}
          .pangea-asset-row-revision{color:#1d3555;white-space:nowrap}
          .pangea-asset-revision-code{font-family:Consolas,monospace;font-variant-numeric:tabular-nums}
          .pangea-asset-row-count{color:#4f6682;font-size:12px;line-height:1.8;margin-top:4px}
          .pangea-asset-row-action{white-space:nowrap}
          .pangea-asset-row-action button{display:inline-flex;align-items:center;gap:7px;min-height:29px;border:1px solid transparent;background:transparent;color:#1d3555;padding:4px 9px;font:inherit;line-height:1.8;cursor:pointer}
          .pangea-asset-row-action button svg{width:17px;height:17px;flex:0 0 17px}
          .pangea-asset-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
          .pangea-asset-selection{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 18px;margin-top:16px;border-radius:12px;background:#e3f0ff;color:#234e84}
          .pangea-asset-selection-title{font-size:14px;line-height:1.5}
          .pangea-asset-selection.is-empty{background:transparent;color:#626b78;border:0;box-shadow:none;padding:0;margin-top:12px}.pangea-asset-selection.is-empty .pangea-asset-selection-title{display:none}
          .pangea-asset-selection .pangea-asset-meta{color:inherit}
          .pangea-asset-selection:not(.is-empty) .pangea-asset-meta{display:none}
          .pangea-asset-modal-scrim{position:fixed;inset:0;z-index:20;display:grid;place-items:center;padding:24px;background:#17202c66}
          .pangea-asset-edit-dialog{width:min(100%,680px);max-height:min(86vh,760px);overflow:auto;border:1px solid #dfe2df;border-radius:12px;background:#fff;padding:24px;box-shadow:0 20px 64px #22497335}
          .pangea-asset-edit-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:22px}
          .pangea-asset-edit-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px;padding-top:16px;border-top:1px solid #e5e8e5}
          .pangea-asset-root :is(button,input,select,summary):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#c7000b);outline-offset:3px}
          .pangea-asset-root button:disabled{opacity:.5;cursor:not-allowed}
          .pangea-asset-root button:not(:disabled):hover{filter:brightness(.96)}
          .pangea-asset-root input[type=checkbox]{width:18px;height:18px;margin:4px 0;flex-shrink:0;accent-color:var(--pangea-blue, #0079f8)}
          .pangea-asset-root .pangea-asset-list input[type=checkbox]{width:15px;height:15px;margin:0}
          .pangea-asset-root summary{cursor:pointer}
          @container pangea-assets (max-width:960px){.pangea-asset-layout.has-assistant{grid-template-columns:minmax(0,1fr)}.pangea-asset-layout.is-importing{margin-right:0}.pangea-asset-layout.is-importing .pangea-asset-header{width:100%}.pangea-asset-layout.has-assistant .pangea-asset-content{padding-right:24px!important}.pangea-asset-assistant{position:static;border-left:0;border-top:1px solid var(--dsw-alias-border-l2,#dce1e7);max-height:none}.pangea-asset-layout.is-importing .pangea-asset-assistant{grid-column:1;margin:0 24px 24px;max-height:none}}
          @container pangea-assets (max-width:760px){.pangea-asset-list-head th:first-child,.pangea-asset-list-row td:first-child{width:44px}.pangea-asset-list-head th:nth-child(3),.pangea-asset-list-row td:nth-child(3){width:88px}.pangea-asset-list-head th:nth-child(4),.pangea-asset-list-row td:nth-child(4){width:128px}.pangea-asset-list-head th:nth-child(n+5),.pangea-asset-list-row td:nth-child(n+5){display:none}}
          .pangea-asset-empty{min-height:280px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;border:1px solid #e2e4e2;border-radius:10px;background:#fff;padding:32px}
          .pangea-asset-empty.is-compact{min-height:240px}
          .pangea-asset-empty.is-first-use{justify-content:center;width:100%;padding:28px}
          .pangea-asset-empty.is-first-use .pangea-asset-empty-steps{position:static;width:100%;margin:20px 0 0}
          .pangea-asset-empty-icon{width:52px;height:52px;display:grid;place-items:center;margin-bottom:20px;border:1px solid #e1e4e1;border-radius:14px;color:#747e89}
          .pangea-asset-empty-copy{max-width:440px;margin:9px auto 0;color:#4f6682;font-size:14px;line-height:1.7}
          .pangea-asset-empty.is-first-use .pangea-asset-empty-title{font-size:20px!important;font-weight:600!important;line-height:normal!important}
          .pangea-asset-empty.is-first-use .pangea-asset-empty-copy{max-width:450px;margin:12px auto 21px;line-height:1.9}
          .pangea-asset-empty-steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:24px}
          .pangea-asset-empty-step{border-top:1px solid #e1e5eb;padding:14px 0 0;text-align:left}
          .pangea-asset-empty-step strong{display:block;font-size:15px;font-weight:600}
          .pangea-asset-empty-step span{display:block;margin-top:8px;color:#506986;font-size:12px;line-height:1.8}
          .pangea-asset-loading-state{display:block}
          .pangea-asset-loading-note{display:flex;align-items:flex-start;gap:10px;padding:15px 17px;margin-bottom:22px;border-radius:7px;background:#edf3f8;color:#496988}
          .pangea-asset-loading-note svg{margin-top:2px;flex:0 0 16px}
          .pangea-asset-loading-note strong{font-size:14px;line-height:1.7}
          .pangea-asset-loading-note p{font-size:12px;margin:4px 0 0;line-height:1.8}
          .pangea-asset-skeletons{display:grid;gap:0;border:1px solid #e2e4e2;border-radius:10px;background:#fff;padding:22px}
          .pangea-asset-skeleton-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 0;border-bottom:1px solid #e5e7e4}
          .pangea-asset-skeleton-row:last-child{border-bottom:0}
          .pangea-asset-skeleton-main{width:62%;min-width:0}
          .pangea-asset-skeleton-line{width:80%;height:13px;margin-bottom:15px;border-radius:5px;background:#eeefec}
          .pangea-asset-skeleton-line.is-short{width:45%;height:8px;margin:0}
          .pangea-asset-skeleton-line.is-tag{width:70px;height:20px;flex:0 0 70px;margin:0}
          @container pangea-assets (max-width:600px){.pangea-asset-root .pangea-asset-header,.pangea-asset-root .pangea-asset-content,.pangea-asset-assistant{padding:16px!important}.pangea-asset-root .pangea-asset-fields,.pangea-asset-form-grid,.pangea-asset-import-fields{grid-template-columns:minmax(0,1fr)!important;gap:12px!important}.pangea-asset-fields dd{margin-bottom:12px!important}.pangea-asset-tabs{gap:18px}.pangea-asset-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.pangea-asset-list-head,.pangea-asset-list-row{grid-template-columns:28px minmax(140px,1fr) minmax(72px,.5fr)}.pangea-asset-list-head th:nth-child(3),.pangea-asset-list-row td:nth-child(3){display:none}.pangea-asset-filter-search{flex:1 1 160px;min-width:0}.pangea-asset-empty-steps{grid-template-columns:minmax(0,1fr)}.pangea-asset-import-intro{align-items:flex-start}.pangea-asset-import-modes{flex-wrap:wrap}.pangea-asset-import-footer{align-items:stretch}.pangea-asset-import-footer button{flex:1}}
          .pangea-asset-root{
            --asset-blue:var(--pangea-blue,#0079f8);--asset-line:var(--pangea-hairline,#151f3717);
            --asset-card:var(--pangea-card-shadow,0 1px 4px #19243b0f);--asset-gutter:var(--pangea-gutter,24px);
            --asset-paper:var(--pangea-surface,#fff);--asset-base:var(--pangea-canvas,#f3f4f7);
            --dsw-alias-bg-layer-1:var(--asset-paper);--dsw-alias-border-l2:#18263c1f;
            --dsw-alias-label-secondary:var(--pangea-muted,#53617b);--dsw-alias-state-business-primary:var(--asset-blue);
          }
          .pangea-asset-header .pangea-asset-tabs{display:flex;gap:2px;padding:3px;width:fit-content;max-width:100%;background:#e3e9f2;border-radius:11px;margin:16px 0 8px}
          .pangea-asset-header .pangea-asset-tabs button{border:0;border-radius:8px;padding:5px 16px;min-height:32px;font-size:14px;color:#3e5068;line-height:1.6}
          .pangea-asset-header .pangea-asset-tabs button[aria-current=page]{background:#fff;color:#1d3555;font-weight:560;box-shadow:0 1px 3px #13183329}
          .pangea-asset-root :is(.pangea-asset-list,.pangea-asset-skeletons,.pangea-asset-detail-panel,.pangea-asset-process-hero,.pangea-b08-review-row,.pangea-b08-review-item,.pangea-b08-archive-table,.pangea-b08-method-card,.pangea-asset-empty,.pangea-b08-empty,.pangea-asset-assistant,.pangea-asset-metrics){
            background:var(--asset-paper);border-radius:16px;border-color:transparent;box-shadow:var(--asset-card)
          }
          .pangea-asset-layout.is-importing .pangea-asset-assistant{border-radius:16px;top:86px;max-height:calc(100vh - 120px);margin:12px var(--asset-gutter) 24px 0}
          .pangea-asset-layout.is-importing .pangea-asset-import-card{min-width:0}
          .pangea-asset-root .pangea-asset-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px;padding:6px}
          .pangea-asset-root .pangea-asset-capability-counts{grid-template-columns:repeat(5,minmax(0,1fr));gap:0;padding:14px 0}
          .pangea-asset-capability-counts .pangea-asset-metric{gap:4px;padding:0 14px;border:none;border-radius:0;display:grid;align-content:start;overflow-wrap:anywhere}
          .pangea-asset-capability-counts .pangea-asset-metric+.pangea-asset-metric{border-inline-start:1px solid var(--asset-line)}
          .pangea-asset-root button.pangea-asset-metric{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:12px 16px;border-radius:12px;border:0;min-height:52px;font-weight:500;background:transparent}
          .pangea-asset-root button.pangea-asset-metric:hover{background:#f4f6fa}
          .pangea-asset-root button.pangea-asset-metric[aria-pressed=true]{background:#e7f2ff;color:#0068d6}
          .pangea-asset-metric[aria-pressed=true] .pangea-asset-metric-label{color:inherit}
          .pangea-asset-root .pangea-asset-metric-value{font-size:20px;font-weight:620;letter-spacing:-.03em}
          .pangea-asset-root .pangea-asset-metric-label{font-size:13px}
          .pangea-asset-root .pangea-asset-list{overflow:auto}
          .pangea-asset-list-head th:not(:nth-child(2)){width:1%}
          .pangea-asset-list-row td:nth-child(4):has([aria-label="提取进度"]){width:20%}
          .pangea-asset-list-head{background:#f8fbff;color:#666f7c}
          .pangea-asset-list-row td,.pangea-asset-list-head th{border-color:var(--asset-line)}
          .pangea-asset-list-row:hover{background:#f8f9fc}
          .pangea-asset-list-row:has(input:checked){background:#eaf4ff}
          .pangea-asset-filemeta .pangea-asset-filetitle{font-weight:560;color:#20232b}
          .pangea-asset-filemeta .pangea-asset-filetitle:hover,.pangea-asset-root .pangea-asset-row-action{color:#066fdd}
          .pangea-asset-root .pangea-asset-filemark,.pangea-asset-empty .pangea-asset-empty-icon,.pangea-asset-root .pangea-asset-dropzone-icon{border:0;border-radius:12px;background:linear-gradient(145deg,#edf6ff,#dcecff);color:#0676ec}
          .pangea-asset-root .pangea-asset-empty-steps,.pangea-asset-root .pangea-b08-empty-steps{background:#f5f6f9;border-radius:13px;padding:17px;gap:14px}
          .pangea-asset-empty-steps .pangea-asset-empty-step{padding:3px 12px;border:0}
          .pangea-asset-empty-step+.pangea-asset-empty-step{border-left:1px solid var(--asset-line)}
          .pangea-asset-root .pangea-asset-filter-popover,.pangea-asset-root .pangea-asset-edit-dialog{padding:20px;border-radius:17px;border:1px solid var(--asset-line);background:#fff;box-shadow:0 12px 42px #10192f26}
          .pangea-asset-root .pangea-asset-modal-scrim{background:var(--pangea-veil,#18284480);backdrop-filter:blur(3px)}
          .pangea-asset-root .pangea-asset-edit-dialog{padding:24px;border-radius:21px}
          .pangea-asset-root .pangea-asset-edit-fields,.pangea-asset-root .pangea-asset-import-fields{padding:16px;background:#f4f5f8;border-radius:13px}
          .pangea-asset-root .pangea-asset-import-modes button[aria-pressed=true]{background:#e7f2ff;border-color:#b3d7ff;color:#0068d6}
          .pangea-asset-root .pangea-asset-dropzone{background:#f8fbff;border-color:#b9cde9;border-radius:14px}
          .pangea-asset-root .pangea-asset-dropzone:hover{background:#edf6ff;border-color:var(--asset-blue)}
          .pangea-asset-root :is(.pangea-asset-process-heading,.pangea-asset-detail-heading,.pangea-asset-import-intro){padding-bottom:14px;border-bottom:1px solid var(--asset-line)}
          .pangea-asset-root :is(.pangea-asset-history-record,.pangea-asset-detail-item,.pangea-asset-detail-callout,.pangea-asset-loading-note,.pangea-asset-edit-warning){border-radius:12px}
          .pangea-asset-root .pangea-asset-history-record{background:#f5f6f9}
          .pangea-asset-root .pangea-b08-primary{border-radius:10px}
          .pangea-asset-root .pangea-asset-detail-grid{gap:18px}
          .pangea-asset-root .pangea-asset-detail-kv{row-gap:13px}
          @container pangea-assets (max-width:960px){
            .pangea-asset-layout.is-importing .pangea-asset-assistant{position:static;max-height:none;margin:0 20px 20px}
            .pangea-asset-root button.pangea-asset-metric{padding:11px}
            .pangea-asset-header .pangea-asset-tabs button{padding:4px 11px}
            .pangea-asset-list :is(th,td),.pangea-b08-archive-table :is(th,td){padding-inline:9px}
          }
          @container pangea-assets (max-width:720px){
            .pangea-asset-root .pangea-asset-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
            .pangea-asset-root .pangea-asset-capability-counts{grid-template-columns:1fr;padding:4px 14px}
            .pangea-asset-capability-counts .pangea-asset-metric{display:flex;justify-content:space-between;align-items:center;padding:6px 0}
            .pangea-asset-capability-counts .pangea-asset-metric+.pangea-asset-metric{border-inline-start:none;border-top:1px solid var(--asset-line)}
            .pangea-asset-root .pangea-asset-empty-steps{grid-template-columns:1fr}
            .pangea-asset-empty-step+.pangea-asset-empty-step{border:0;border-top:1px solid var(--asset-line);padding-top:10px}
            .pangea-asset-root .pangea-asset-edit-fields{grid-template-columns:1fr}
            .pangea-b08-archive-table :is(th,td):nth-child(n+2):nth-child(-n+4){display:none}
            .pangea-b08-archive-meta{display:block}
            .pangea-asset-header .pangea-page-actions{width:auto}
            .pangea-asset-header .pangea-page-heading-row{min-width:105px}
            .pangea-asset-modal-scrim:has(.pangea-asset-designed-edit){padding:12px}
            .pangea-asset-root .pangea-asset-designed-edit{max-height:calc(100vh - 24px);padding:14px;scroll-padding-bottom:66px}
            .pangea-asset-designed-edit .pangea-asset-edit-warning{margin-top:10px;line-height:1.5;padding:8px 12px}
            .pangea-asset-designed-edit .pangea-asset-edit-fields{gap:6px;margin-top:10px;padding:10px}
            .pangea-asset-designed-edit .pangea-asset-edit-actions{position:sticky;bottom:-14px;margin:10px -14px -14px;padding:10px 14px;background:var(--asset-paper)}
          }
          /* Keep imports focused on the file and its processing requirements. */
          .pangea-asset-root {
            & .pangea-asset-tabs {max-width:100%;overflow:auto;scrollbar-width:thin}
            & .pangea-asset-tabs button[aria-current=page] {box-shadow:0 1px 4px #1428521a;color:var(--pangea-ink)}
            & .pangea-asset-layout.is-importing {--asset-main-column:minmax(0,985px);column-gap:20px}
            & .is-importing .pangea-asset-header {padding-bottom:10px!important}
            & .pangea-asset-assistant {border-color:var(--asset-line);border-radius:16px;box-shadow:var(--asset-card)}
            & .pangea-asset-empty.is-first-use {padding:clamp(42px,8vh,86px) 24px 25px}
            & .pangea-asset-empty .studio-art {font-size:85px;margin-bottom:24px}
            & .pangea-asset-empty.is-first-use .pangea-asset-empty-copy {max-width:35em;text-wrap:balance;color:var(--pangea-muted);font-size:15px}
            & .pangea-asset-empty.is-first-use .pangea-asset-empty-steps {margin-top:clamp(30px,6.4vh,72px);padding:21px 24px;background:#f4f8fe}
            & .pangea-asset-empty.is-first-use > button {min-height:41px!important;padding-inline:20px!important;font-weight:550!important}
            & .pangea-asset-edit-dialog {box-shadow:var(--pangea-dialog-shadow)}
            & .pangea-asset-import-intro h2 {margin:0;font-size:21px;font-weight:620}
            & .pangea-asset-import-intro {border:0;padding:0}
            & .pangea-asset-import-modes {padding:4px;background:#e9eef5;width:fit-content;border-radius:11px;gap:2px;margin-block:20px}
            & .pangea-asset-import-modes button {border-radius:8px;background:none;color:var(--pangea-muted);border:0;padding-inline:15px;font-weight:520}
            & .pangea-asset-import-modes button[aria-pressed=true] {background:white;box-shadow:0 1px 4px #10285318;color:var(--pangea-link)}
            & .pangea-asset-import-fields {background:none;padding:0;margin-bottom:22px}
            & .pangea-asset-import-fields label>span {font-size:14px!important;color:var(--pangea-ink)!important;font-weight:560!important}
            & :is(.pangea-asset-import-fields,.pangea-asset-edit-fields) :is(input,select) {min-height:42px!important;border-color:var(--pangea-control-border)!important}
            & .pangea-asset-dropzone {background:linear-gradient(115deg,#e9f3ff,#e2efff);border:1px dashed #b0cdf7;display:flex;flex-direction:row;align-items:center;gap:clamp(14px,2.2cqw,28px);text-align:left;padding:20px 24px}
            & .pangea-asset-dropzone:hover {background:#e0edff;border-color:var(--asset-blue)}
            & .pangea-asset-dropzone .studio-art {font-size:clamp(50px,6.5cqw,76px)}
            & .asset-drop-copy {flex:1;min-width:0}
            & .asset-drop-copy h3 {font-size:17px;margin:0 0 6px}
            & .asset-drop-copy p {margin:0;color:var(--pangea-muted);font-size:13px}
            & .pangea-asset-file-selected {border-color:#bfd9ff;border-radius:14px;background:var(--pangea-blue-soft)}
            & .pangea-asset-dropzone button, & .pangea-asset-import-footer button {padding-inline:18px!important;min-height:41px!important;font-size:15px!important}
            & .pangea-asset-import-footer {flex-wrap:wrap;gap:8px}
            & .pangea-asset-import-hint {color:var(--pangea-muted);font-size:13px}
            & .pangea-asset-import-footer button:disabled {opacity:1!important;background:#e9edf3!important;border-color:transparent!important;color:#738199!important}
            & :is(.pangea-asset-coverage-icon,.pangea-asset-file-mark,.pangea-b08-empty .pangea-asset-empty-icon) {border:0;background:#eaf3ff;color:var(--pangea-link);border-radius:12px}
            & .pangea-b08-intro {flex-wrap:wrap;align-items:flex-start;gap:14px;margin:0 0 18px}
            & .pangea-b08-intro>div:first-child {flex:1 1 100%;min-width:0}
            & .pangea-b08-intro p {max-width:79ch;line-height:1.65;color:var(--pangea-muted)}
            & .pangea-b08-primary {padding:8px 16px;font-size:14px}
            & .pangea-b08-empty {min-height:clamp(265px,38vh,444px);border-radius:16px;border-color:var(--asset-line)}
            & .pangea-asset-capability-counts, & .pangea-asset-metrics {border-radius:15px;border-color:var(--asset-line)}
            & .pangea-asset-detail-grid .pangea-asset-detail-panel {border-radius:15px}
            & .pangea-asset-table th {color:#465974;background:#f3f7fd}
            & .pangea-asset-table tbody tr:hover, & .pangea-asset-list-row:hover {background:#f7faff}
            & .pangea-asset-detail-log {color:var(--pangea-muted);line-height:1.65}
            & button:not(:disabled):hover {filter:brightness(.975)}
            & input[type=file]::file-selector-button {background:white;padding:7px 13px;border-radius:8px;border:1px solid var(--pangea-control-border);color:var(--pangea-link);cursor:pointer;margin-right:10px}
          }
          @container pangea-assets (max-width:960px){
            .pangea-asset-root .pangea-asset-layout.is-importing .pangea-asset-assistant{margin:0 var(--asset-gutter) 25px;max-height:none}
            .pangea-asset-root .pangea-asset-layout.has-assistant .pangea-asset-content{padding-right:var(--asset-gutter)!important}
          }
          @container pangea-assets (max-width:680px){
            .pangea-asset-root .pangea-asset-dropzone{flex-wrap:wrap;padding:15px}
            .pangea-asset-root .pangea-asset-dropzone button{width:100%}
            .pangea-asset-root .pangea-asset-import-intro h2{font-size:18px}
            .pangea-asset-root .pangea-asset-import-modes button{padding-inline:11px}
            .pangea-asset-root .pangea-asset-import-footer .pangea-asset-import-hint{order:-1;width:100%}
          }
          @container pangea-assets (max-width:600px){
            .pangea-asset-detail-side{grid-template-columns:minmax(0,1fr)}
          }
          @container pangea-assets (max-width:500px){
            .pangea-asset-header .pangea-asset-tabs button{padding-inline:6px;font-size:12px}
            .pangea-asset-root .pangea-asset-header .pangea-asset-tabs{margin-bottom:0}
            .pangea-b08-archive-toolbar{flex-wrap:wrap;gap:8px}
            .pangea-asset-file-cell{gap:8px}
          }
          /* Local to the catalog. The shell supplies typography, surface and motion tokens. */
.pangea-asset-root {
  --asset-ease:var(--pg-settle,cubic-bezier(.2,.82,.25,1));
  --asset-line:var(--pangea-line,#dce7f5);
  --asset-copy:var(--pangea-ink,#162f50);
  --asset-muted:var(--pangea-muted,#526d8b);
  --asset-accent:var(--pangea-link,#0a63cf);
  color:var(--asset-copy);
  & .pangea-asset-header .pangea-asset-tabs { gap:2px; background:#e8eef8; border-radius:11px; scrollbar-width:thin }
  & .pangea-asset-tabs button { font-size:13px; white-space:nowrap; color:#425e7d; border-radius:8px }
  & .pangea-asset-tabs button:not([aria-current=page]):hover { color:var(--asset-accent); background:#f5faff }
  & .pangea-asset-content :is(.pangea-asset-list,.pangea-asset-detail-panel,.pangea-b08-review-row,.pangea-asset-metrics) {
    border-color:var(--asset-line); background:#fff; box-shadow:var(--pangea-card-shadow); border-radius:15px;
  }
  & .pangea-asset-metrics .pangea-asset-metric { border-radius:10px; padding:8px 15px; align-items:center }
  & .pangea-asset-metric:not([aria-pressed=true]):hover { background:#f4f9ff }
  & .pangea-asset-metric .pangea-asset-metric-value { font-size:20px; color:var(--asset-copy) }
  & .pangea-asset-metric .pangea-asset-metric-label { color:var(--asset-muted); font-size:13px }
  & .pangea-asset-metric[aria-pressed=true] :is(.pangea-asset-metric-label,.pangea-asset-metric-value) { color:var(--asset-accent) }
  & .pangea-asset-content .pangea-asset-list-head th { color:#516c8d; background:#f6f9fd; font-size:12px; font-weight:550 }
  & .pangea-asset-content .pangea-asset-list-row td { color:var(--asset-copy); border-color:#ebf0f8; font-size:13px }
  & .pangea-asset-list .pangea-asset-list-row:is(:hover,:focus-within) { background:#f5f9ff }
  & .pangea-asset-list .pangea-asset-list-row:has(input:checked) { background:#e9f4ff; box-shadow:inset 3px 0 #1a77fc }
  & input[type=checkbox] { accent-color:#0968ef }
  & .pangea-asset-file-cell .pangea-asset-filemark { border-radius:10px; background:#e6f2ff; color:#146bdd }
  & .pangea-asset-file-cell .pangea-asset-filemark[data-kind=design] { color:#067a73; background:#e2f8f4 }
  & .pangea-asset-file-cell .pangea-asset-filemark[data-kind=coverage] { color:#087c9b; background:#ddf6fe }
  & .pangea-asset-file-cell .pangea-asset-filemark[data-kind=historical_defect] { color:#b15d15; background:#fff1dd }
  & .pangea-asset-file-cell .pangea-asset-filetitle { color:var(--asset-copy); font-size:14px; font-weight:590 }
  & .pangea-asset-file-cell .pangea-asset-filetitle:hover { color:var(--asset-accent) }
  & .pangea-asset-row-action button:enabled { color:var(--asset-accent); border-radius:8px; min-height:32px }
  & .pangea-asset-row-action button:enabled:hover { background:#e2efff }
  & .pangea-asset-row-action button[aria-label^="归档"]:enabled { color:var(--asset-muted) }
  & .pangea-asset-row-action button[aria-label^="归档"]:enabled:hover { color:#a84235; background:#fff0ec }
  & .pangea-asset-content .pangea-asset-selection:not(.is-empty) {
    position:sticky; bottom:12px; z-index:3; background:linear-gradient(112deg,#e1f0ff,#f4fbff); color:#164c8e;
    border:1px solid #b5d7fd; border-radius:13px; box-shadow:0 5px 19px #296abd14,inset 0 1px white;
  }
  & .pangea-asset-selection strong { color:#095ed4; font-size:16px; font-variant-numeric:tabular-nums }
  & .pangea-asset-selection button:enabled { border-radius:9px !important; color:#23548c !important; background:white !important; border-color:#c1d7f3 !important }
  & .pangea-asset-selection button.pg-asset-start:enabled { background:linear-gradient(#1c81ff,#075fea) !important; color:white !important; border-color:#0665ed !important; box-shadow:0 3px 8px #1672ef27 }
  & .pangea-asset-content .pangea-asset-filter-popover { border-color:var(--asset-line); border-radius:14px; box-shadow:0 8px 30px #2758981c }
  & :is(.pangea-asset-header,.pangea-asset-content) :is(input:not([type=checkbox],[type=radio],[type=file]),select,textarea) {
    color:var(--asset-copy) !important; background-color:#fff !important; border-color:#cedeef !important; border-radius:9px !important;
  }
  & .pangea-asset-content :is(input,select,textarea):focus { outline:2px solid #2885fc; outline-offset:1px }
  & .pangea-asset-content :is(input,select,textarea):disabled { color:#5d7594 !important; background-color:#f4f7fb !important }
  & .pangea-asset-detail-heading h2, & .pangea-b08-detail-top h2 { color:var(--asset-copy); font-weight:640; font-size:20px; overflow-wrap:anywhere }
  & .pangea-asset-detail-kv { gap:10px 15px }
  & .pangea-asset-detail-kv dt { color:var(--asset-muted) }
  & .pg-asset-unspecified { font-size:13px; color:#536b89 }
  & .pangea-asset-detail-panel .pangea-asset-detail-source-note {
    background:#f2f7ff; border:1px solid #deebfc; border-radius:11px; color:#486483; padding:13px 16px;
  }
  & .pangea-asset-detail-source-note .pangea-asset-value-fields > div { align-items:baseline; gap:12px }
  & .pangea-asset-detail-source-note dt { color:var(--asset-muted); font-size:12px }
  & .pangea-asset-detail-source-note .pangea-asset-value-list { list-style:none; padding:0; margin:0 }
  & .pangea-asset-content .pangea-asset-dropzone { background:linear-gradient(120deg,#f1f8ff,#e6f2ff); border-radius:14px; border-color:#91bffd }
  & .pangea-asset-dropzone:is(:hover,:focus-within) { border-color:#2878ea; box-shadow:0 4px 14px #206aca10 }
  & .pangea-asset-archive::backdrop { background:#23466d38; backdrop-filter:blur(3px) }
  & .pg-asset-wait { background:white; padding:22px; border:1px solid var(--asset-line); border-radius:15px; color:var(--asset-muted); display:grid; gap:13px }
  & .pg-asset-wait i { display:block; height:12px; width:80%; border-radius:5px; background:#ecf4ff }
  & .pg-asset-wait i:nth-child(odd) { width:57% }
}
@keyframes pg-asset-open { from { opacity:0; translate:0 6px } }
@keyframes pg-asset-select { from { opacity:.4; translate:0 7px; scale:.992 } }
@keyframes pg-asset-wait { from { opacity:.55 } to { opacity:1 } }
@media(prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet]) .pangea-asset-root {
    & :is(.pangea-asset-list-row,.pangea-asset-filemark,.pangea-asset-dropzone,.pangea-asset-dropzone-icon,button,button svg) {
      transition:background-color .17s,box-shadow .22s,color .16s,border-color .18s,translate .32s var(--asset-ease),rotate .33s var(--asset-ease),scale .24s var(--asset-ease);
    }
    & .pangea-asset-list-row:is(:hover,:focus-within) .pangea-asset-filemark { translate:0 -2px; rotate:-5deg }
    & .pangea-asset-list-row .pangea-asset-filetitle:hover svg, & .pg-asset-start:hover svg { translate:1px -1px }
    & .pangea-asset-metric:hover .pangea-asset-metric-value { color:var(--asset-accent) }
    & .pangea-asset-dropzone:hover .pangea-asset-dropzone-icon { translate:0 -4px; rotate:-4deg }
    & button:active:enabled { scale:.977 }
    & :is(.pangea-b08-intro,.pangea-b08-empty,.pangea-asset-detail-heading,.pangea-asset-list,.pangea-asset-detail-panel,.pangea-asset-import-card,.pangea-b08-review-row,.pangea-asset-filter-popover,.pangea-asset-archive[open]) { animation:pg-asset-open .29s var(--asset-ease) backwards }
    & .pangea-asset-selection:not(.is-empty) { animation:pg-asset-select .3s var(--asset-ease) backwards }
    & .pg-asset-wait { animation:pg-asset-open .23s ease-out .1s backwards }
    & .pg-asset-wait i { animation:pg-asset-wait .8s ease-in-out infinite alternate }
  }
}
@container pangea-assets (max-width:700px) {
  .pangea-asset-root .pangea-asset-content .pangea-asset-selection:not(.is-empty) { flex-wrap:wrap; padding:10px }
  .pangea-asset-root .pangea-asset-metrics .pangea-asset-metric { padding:7px 10px }
}

        `),
        archiveTarget && currentView(archiveTarget.view) && visible !== false && h('dialog', {
          ref: archiveDialog, className: 'pangea-asset-archive', 'aria-labelledby': 'asset-archive-heading',
          'aria-describedby': 'asset-archive-summary', onCancel: event => { event.preventDefault(); closeArchive() },
        },
          h('h2', { id: 'asset-archive-heading' }, '归档这份资料？'),
          h('strong', null, archiveTarget.asset.title),
          h('p', { id: 'asset-archive-summary' },
            isExtracting(archiveTarget.asset) && '正在进行的提取会停止。',
            '原始材料与已有结果会保留。归档后，新分析将无法选择这份资料，当前版本不支持恢复。'),
          h('footer', null,
            h('button', { type: 'button', style: styles.button, onClick: () => closeArchive() }, '取消归档'),
            h('button', { type: 'button', className: 'is-confirm', disabled: busy, onClick: () => closeArchive(true) }, '确认归档'))),
          h('div', { className: `pangea-asset-layout${showAssistant ? ' has-assistant' : ''}${importOpen ? ' is-importing' : ''}` }, h('main', { style: { minWidth: 0 } },
        h('div', { className: 'pangea-asset-header', style: styles.header },
            (ctx?.pangea?.ui?.PageHeader ? h(ctx.pangea.ui.PageHeader, { title: importOpen ? '导入资产' : '测试资产', actions: h('div', { className: 'pangea-asset-header-actions', style: styles.wrap },
                importOpen ? h('button', { type: 'button', className: 'pangea-asset-return', disabled: busy, style: { ...styles.button, display: 'inline-flex', alignItems: 'center', gap: 7 }, onClick: section === 'library' ? closeImport : () => navigate('library') }, h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'm14 18-6-6 6-6M8 12h13' })), '返回资产库')
                : activeAsset ? h('div', { style: styles.wrap },
                    h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { selectAsset(null); setEditingAssetId(''); setError(''); setNotice('') } }, '返回资产库'),
                    designedDetail && (error || detailLoading) ? h('button', { type: 'button', disabled: detailLoading, style: styles.button, onClick: () => { void toggle(activeAsset.asset_id, true) } }, detailLoading ? '刷新中…' : '刷新') : null,
                    detailHeaderActions && detailTab !== 'source' && detailTab !== 'history' && state?.features?.metadata !== false ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: event => startEdit(activeAsset, event) }, '编辑信息') : null,
                    isExtracting(activeAsset) ? h('button', { type: 'button', disabled: busy || activeAsset.extraction_job?.status === 'stopping' && !activeAsset.extraction_job?.error && !activeAsset.extraction_job?.stop_error, style: styles.button, onClick: () => { void act('stop', { asset_id: activeAsset.asset_id }) } }, activeAsset.extraction_job?.status === 'stopping' ? activeAsset.extraction_job.error || activeAsset.extraction_job.stop_error ? '重试停止' : '正在停止…' : '停止提取') : null,
                    activeAsset.status !== 'archived' ? h('button', { type: 'button', disabled: busy, title: state?.features?.restore === false ? '停止提取后归档，原始材料与已有结果保留' : isExtracting(activeAsset) ? '停止提取后移入已删除 / 已归档，原始材料与已有结果可恢复' : '移入已删除 / 已归档，可恢复', style: styles.button, onClick: () => requestArchive(activeAsset) }, state?.features?.restore === false ? '归档' : '删除（可恢复）') : null)
                : waitingForAssets ? h('span', { role: 'status', style: styles.meta }, '刷新中') : loading ? h('span', { role: 'status', className: 'pangea-sync-pill' }, '同步中') : null,
              !firstAsset && !importOpen && !activeAsset && !waitingForAssets ? h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...(showLibrary && assets.length ? styles.primary : {}), display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 400, lineHeight: 'normal' }, onClick: openImport }, plusIcon(), '导入资产') : null) }) : h('header', { className: 'pangea-page-header' }, h('h1', { style: styles.title }, importOpen ? '导入资产' : '测试资产'), h('div', { className: 'pangea-asset-header-actions', style: styles.wrap },
                importOpen ? h('button', { type: 'button', className: 'pangea-asset-return', disabled: busy, style: { ...styles.button, display: 'inline-flex', alignItems: 'center', gap: 7 }, onClick: section === 'library' ? closeImport : () => navigate('library') }, h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'm14 18-6-6 6-6M8 12h13' })), '返回资产库')
                : activeAsset ? h('div', { style: styles.wrap },
                    h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { selectAsset(null); setEditingAssetId(''); setError(''); setNotice('') } }, '返回资产库'),
                    designedDetail && (error || detailLoading) ? h('button', { type: 'button', disabled: detailLoading, style: styles.button, onClick: () => { void toggle(activeAsset.asset_id, true) } }, detailLoading ? '刷新中…' : '刷新') : null,
                    detailHeaderActions && detailTab !== 'source' && detailTab !== 'history' && state?.features?.metadata !== false ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: event => startEdit(activeAsset, event) }, '编辑信息') : null,
                    isExtracting(activeAsset) ? h('button', { type: 'button', disabled: busy || activeAsset.extraction_job?.status === 'stopping' && !activeAsset.extraction_job?.error && !activeAsset.extraction_job?.stop_error, style: styles.button, onClick: () => { void act('stop', { asset_id: activeAsset.asset_id }) } }, activeAsset.extraction_job?.status === 'stopping' ? activeAsset.extraction_job.error || activeAsset.extraction_job.stop_error ? '重试停止' : '正在停止…' : '停止提取') : null,
                    activeAsset.status !== 'archived' ? h('button', { type: 'button', disabled: busy, title: state?.features?.restore === false ? '停止提取后归档，原始材料与已有结果保留' : isExtracting(activeAsset) ? '停止提取后移入已删除 / 已归档，原始材料与已有结果可恢复' : '移入已删除 / 已归档，可恢复', style: styles.button, onClick: () => requestArchive(activeAsset) }, state?.features?.restore === false ? '归档' : '删除（可恢复）') : null)
                : waitingForAssets ? h('span', { role: 'status', style: styles.meta }, '刷新中') : loading ? h('span', { role: 'status', className: 'pangea-sync-pill' }, '同步中') : null,
              !firstAsset && !importOpen && !activeAsset && !waitingForAssets ? h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...(showLibrary && assets.length ? styles.primary : {}), display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 400, lineHeight: 'normal' }, onClick: openImport }, plusIcon(), '导入资产') : null))),
          !importOpen && h('nav', { className: 'pangea-asset-tabs', 'aria-label': '资产管理导航' },
            [['library', '资产库'], ['review', '待审核'], ['methodologies', '方法论'], ['capabilities', '测试与故障手段'], ['archived', '已删除 / 已归档']].map(([value, label]) =>
              h('button', { key: value, type: 'button', disabled: busy, 'aria-current': section === value ? 'page' : undefined,
                style: { fontFamily: 'inherit', cursor: 'pointer' }, onClick: () => navigate(value) }, label)))),
        h('div', { className: 'pangea-asset-content', style: styles.content },
          b08Mode ? b08View() : null,
          activeAsset && !importOpen && !designedDetail && !b08Mode ? h('button', { type: 'button', disabled: busy, style: { ...styles.button, marginBottom: 12 }, onClick: () => { selectAsset(null); setImportOpen(false); setEditingAssetId(''); setError(''); setNotice('') } }, '返回列表') : null,
          designedDetail && !importOpen && !b08Mode ? detailView(activeAsset, details[activeAsset.asset_id]) : null,
          showLibrary && !activeAsset && state && assets.length ? h('div', { className: 'pangea-asset-metrics', 'aria-label': '资产统计' },
            [['全部资料', summary.total ?? pagination.total, '', '材料与提取内容'], ['可用于分析', summary.available ?? 0, 'available', '已完成处理'], ['待人工审核', summary.review ?? 0, 'awaiting_review', '历史缺陷资料'], ['处理失败', summary.failed ?? 0, 'failed', '查看失败记录']].map(([label, count, filter, hint]) =>
              h('button', { key: label, type: 'button', className: 'pangea-asset-metric', 'aria-pressed': status === filter, title: hint, onClick: () => { setPage(1); setStatus(filter) } }, h('span', { className: 'pangea-asset-metric-label' }, label), h('strong', { className: 'pangea-asset-metric-value' }, count)))) : null,
          importOpen ? h('section', { className: `pangea-asset-import-card${importFile ? ' has-file' : ''}`, style: styles.card, 'aria-label': '导入新资产', 'aria-busy': busy },
            h('div', { className: 'pangea-asset-import-intro' },
              h('div', null, h('h2', null, '导入新的分析材料'), h('p', { style: styles.meta }, coverageOnly ? '用本机解析覆盖率记录，导入后可核对函数、代码行和分支。' : isExampleType ? '支持导入 Python / Shell 测试脚本与文档；多选脚本可合并为单个示例用例资产，便于分析时一次选用。' : '可一次选择多个同类文件，提交后自动排队提取，无需逐个等待。'))),
            h('div', { className: 'pangea-asset-import-modes', role: 'group', 'aria-label': '导入资料类别' },
              h('button', { type: 'button', disabled: busy || !generalImportTypes.length, 'aria-pressed': !coverageOnly, onClick: () => { setImportFile(null); setImportPath(''); setError(''); setImportType(defaultGeneralType) } }, assetFileIcon('design'), '一般资料'),
              h('button', { type: 'button', disabled: busy || !importTypes.some(([value]) => value === 'coverage'), 'aria-pressed': coverageOnly, onClick: () => { setImportFile(null); setImportPath(''); setError(''); setImportType('coverage') } }, assetFileIcon('coverage'), '覆盖率文件')),
            h('div', { className: 'pangea-asset-import-fields' },
              h('label', { style: styles.field }, h('span', { style: styles.label }, '资料类型', h('span', { className: 'pangea-req', 'aria-hidden': true }, '*')),
                h('select', {
                  'aria-label': '资产类型', disabled: busy, style: { ...styles.input, width: '100%' }, value: importType,
                  onChange: event => {
                    const nextType = event.target.value
                    if ((nextType === 'coverage') !== coverageOnly) {
                      setImportFile(null); setImportPath('')
                    } else if (nextType !== 'test_case_example' && importFiles.some(file => EXAMPLE_SCRIPT_EXTENSIONS.has(fileExtension(file?.name)))) {
                      setImportFile(null); setImportPath(''); setError('')
                    }
                    setImportType(nextType)
                  },
                },
                  (coverageOnly ? importTypes.filter(([value]) => value === 'coverage') : generalImportTypes).map(([value, label]) => h('option', { key: value, value }, label)))),
              h('label', { style: styles.field }, h('span', { style: styles.label }, '资产标题', h('small', null, '可选')),
                h('input', {
                  'aria-label': '资产标题',
                  disabled: busy || (importFiles.length > 1 && !mergeActive),
                  placeholder: mergeActive ? '留空时自动命名为「首文件名 等 N 个示例文件」' : importFiles.length > 1 ? '批量导入使用各文件名' : '留空时使用文件名',
                  style: styles.input,
                  value: importTitle,
                  onChange: event => setImportTitle(event.target.value),
                }))),
            importFile ? h('div', { className: 'pangea-asset-file-selected', role: 'status' },
              h('span', { className: 'pangea-asset-file-mark' }, assetFileIcon(importType)),
              h('div', null,
                h('strong', null, importFiles.length > 1 ? `已选择 ${importFiles.length} 个文件` : importFile.name),
                h('p', null, `${formatBytes(importFiles.length > 1 ? totalImportBytes : importFile.size)}${mergeActive ? ' · 合并为 1 个示例用例资产，保留全部脚本原文' : importFiles.length > 1 ? ' · 逐个上传，后台提取' : importFileIssue ? ' · 文件不可导入' : ''}`)),
              h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => importFileInput.current?.click() }, '重新选择'))
              : h('div', { className: 'pangea-asset-dropzone', onDragOver: event => event.preventDefault(), onDrop: event => { event.preventDefault(); const files = Array.from(event.dataTransfer?.files ?? []); if (!busy && files.length) { setImportFiles(files); setImportPath(''); setError('') } } },
                ctx?.pangea?.ui?.MaterialIllustration ? materialIcon(coverageOnly) : h('svg', { className: 'pangea-asset-dropzone-icon', width: 28, height: 28, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M12 16V4m0 0L7 9m5-5 5 5M4 16v4h16v-4' })),
                h('div', { className: 'asset-drop-copy' }, h('h3', null, '选择要加入资产库的文件', h('span', { className: 'pangea-req', 'aria-hidden': true }, '*')),
                h('p', null, coverageOnly ? 'Excel 工作簿或覆盖率 combined JSON' : isExampleType ? 'Python (.py)、Shell (.sh / .bash)、Markdown、TXT、PDF、Word、Excel' : 'Markdown、TXT、PDF、Word、Excel', h('br'), isExampleType ? '支持多选脚本并合并为单个资产，单次上限 24 MiB' : '支持多选，单文件最大 24 MiB')),
                h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...styles.primary }, onClick: () => importFileInput.current?.click() }, '选择文件')),
            h('input', { ref: importFileInput, className: 'pangea-asset-sr-only', type: 'file', 'aria-label': '选择资产文件', multiple: true, disabled: busy, accept: acceptFormats, onChange: event => { setImportFiles(Array.from(event.target.files ?? [])); setImportBatch([]); setImportPath(''); setError('') } }),
            canMergeImport ? h('label', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', marginBottom: 12, borderRadius: 7, border: '1px solid #dde3d6', background: '#f7faf4', cursor: busy ? 'not-allowed' : 'pointer', fontSize: 13 } },
              h('input', { type: 'checkbox', 'aria-label': '合并为单个示例用例资产', checked: mergeImportFiles, disabled: busy, onChange: event => setMergeImportFiles(event.target.checked) }),
              h('span', null, h('strong', { style: { display: 'inline', marginRight: 6 } }, '合并为单个资产（推荐）'), h('span', { style: { color: '#69717d' } }, '把本次多选的脚本/文本合为 1 条示例用例资产，保留全部原文件边界，分析时只需勾选一次。'))) : null,
            importFiles.length > 1 && !importBatch.length ? h('div', { style: { maxHeight: 220, overflow: 'auto', marginBottom: 14 }, 'aria-label': '待导入文件' },
              importFiles.map((file, index) => h('div', { key: index, style: styles.meta }, `${index + 1}. ${file.name} · ${(file.size / 1024).toFixed(1)} KB${file.size === 0 ? (mergeActive ? ' · 空文件' : ' · 空文件，将跳过') : file.size > MAX_IMPORT_BYTES ? (mergeActive ? ' · 超过 24 MiB' : ' · 超过 24 MiB，将跳过') : ''}`))) : null,
            h('details', { className: 'pangea-asset-local-path', open: Boolean(importPath) }, h('summary', null, '使用本机文件路径'),
              h('input', { 'aria-label': '资产文件路径', disabled: busy, placeholder: '文件完整路径', style: { ...styles.input, width: '100%', minHeight: importFile ? 40 : 38, marginTop: importFile ? 13 : 10 }, value: importPath, onChange: event => { setImportPath(event.target.value); setError(''); if (event.target.value) setImportFile(null) } })),
            importFileIssue || error ? h('div', { className: 'pangea-asset-callout is-error', role: 'alert' },
              h('strong', null, importFileIssue ? (importFileIssueTitle || '文件不可导入') : '导入失败'),
              h('p', null, importFileIssue || error))
              : importMergeHint ? h('div', { className: 'pangea-asset-callout', role: 'status' }, importMergeHint)
              : h('div', { className: `pangea-asset-callout${coverageOnly ? ' is-coverage' : ''}` }, coverageOnly
                ? h(React.Fragment, null, h('strong', null, 'ⓘ  本机解析覆盖记录'), h('p', null, '支持 XLSX 与覆盖率 combined JSON。解析完成后查看源码位置与执行次数。'))
                : importType === 'historical_defect' ? '历史缺陷提取后需人工审核，通过后才可用于分析。'
                : isExampleType ? '示例用例支持 Python (.py)、Shell (.sh/.bash) 及常见文档；多选脚本默认合并为单个资产，提取后可直接用于新分析。'
                : '需求、设计、参考资料与用例示例会形成可核对的内容条目。历史缺陷提取后需人工审核。'),
            h('div', { className: 'pangea-asset-import-footer' },
              h('button', { type: 'button', className: 'pangea-asset-cancel', disabled: busy, style: styles.button, onClick: closeImport }, '取消'),
              !importFile && !importPath.trim() ? h('span', { className: 'pangea-asset-import-hint' }, '请先选择文件或填写本机路径') : null,
              h('button', { type: 'button', disabled: busy || (!importFile && !importPath.trim()) || Boolean(importFileIssue) || !importEnvironmentReady, style: { ...styles.button, ...styles.primary }, onClick: () => { void submitImport() } }, busy ? (mergeActive ? '正在合并导入…' : importFiles.length > 1 ? '正在逐个提交…' : '正在导入…') : mergeActive ? `合并导入 ${importFiles.length} 个文件为 1 个资产` : importFiles.length > 1 ? `导入并处理 ${importFiles.length} 个文件` : '导入并处理'))) : null,
          importBatch.length && !activeAsset ? h('section', { 'aria-label': '批量导入进度', style: styles.card },
            h('div', { style: styles.row }, h('h2', { style: styles.itemTitle }, `批量提交 · ${importBatch.filter(item => ['submitted', 'failed'].includes(item.status)).length} / ${importBatch.length}`),
              !busy ? h('button', { type: 'button', style: styles.button, onClick: () => setImportBatch([]) }, '收起记录') : null),
            h('p', { style: styles.meta }, '这里记录文件提交结果；提取状态和停止操作在下方资产列表中更新。'),
            h('ol', { style: { maxHeight: 260, overflow: 'auto', paddingLeft: 22, lineHeight: 1.8 } }, importBatch.map((item, index) => h('li', { key: index }, `${item.name} · ${{ pending: '待提交', uploading: '正在导入', submitted: '已提交处理', failed: '导入失败' }[item.status]}`, item.error ? h('span', { style: styles.error }, `：${item.error}`) : null)))) : null,
          notice && section !== 'capabilities' ? h('div', { style: { ...styles.card, ...styles.notice }, role: 'status' }, notice) : null,
          error && section !== 'capabilities' && !importOpen && !emptyCatalogError && (state || activeAsset) ? h('div', { style: { ...styles.card, ...styles.error }, role: 'alert' },
            h('div', null, error), h('button', { type: 'button', disabled: busy || loading, style: { ...styles.button, marginTop: 12 }, onClick: () => { void load() } }, '刷新数据')) : null,
          section === 'methodologies' && !importOpen && !b08Mode ? h('section', { style: { ...styles.card, ...styles.notice } },
            h('div', { style: styles.row },
              h('div', null,
                h('div', { style: styles.title }, '用户方法论'),
              h('div', { style: styles.meta }, '从已审核的历史缺陷中整理可复用的测试检查项。启用后用于新分析；内容更新后状态会自动回到待启用。')),
              h('span', { style: styles.chip }, `${methodologies.length} 个`)),
            state?.methodologies?.generation_job ? h('div', { style: { ...styles.meta, marginTop: 8 } },
              `语义会话：${state.methodologies.generation_job.status}`,
              state.methodologies.generation_job.session_id ? h('button', { type: 'button', style: { ...styles.button, marginLeft: 8 }, onClick: () => { void openAnalysisSession(ctx, state.methodologies.generation_job.session_id) } }, '打开会话') : null) : null,
            methodologies.length ? h('div', { style: styles.methodologyGrid }, methodologies.map(methodology => {
              const detail = methodologyDetails[methodology.methodology_id] ?? methodology
              const expanded = expandedMethodology === methodology.methodology_id
              return h('article', { key: methodology.methodology_id, style: styles.methodologyCard },
                h('div', { style: styles.row },
                  h('div', { style: { minWidth: 0 } },
                    h('div', { style: styles.itemTitle }, methodology.title),
                    h('div', { style: styles.meta }, methodology.methodology_id)),
                  h('span', { style: { ...styles.chip, color: methodology.status === 'candidate' ? '#cf0a2c' : undefined } }, METHODOLOGY_STATUS[methodology.status] ?? methodology.status)),
                methodology.status === 'candidate' ? h('div', { style: styles.meta }, '需要用户确认启用；如果这是内容更新产生的状态，旧 Run 的冻结版本不受影响。') : null,
                h('div', { style: { ...styles.wrap, marginTop: 9 } },
                  methodology.status !== 'enabled' ? h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...styles.primary }, onClick: () => { void act('enable_methodology', { methodology_id: methodology.methodology_id }) } }, '启用') : null,
                  methodology.status !== 'disabled' ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void act('disable_methodology', { methodology_id: methodology.methodology_id }) } }, '停用') : null,
                  h('button', { type: 'button', style: styles.button, onClick: () => { void toggleMethodology(methodology.methodology_id) } }, expanded ? '收起详情' : '查看详情')),
                expanded ? h('div', { style: { marginTop: 10, paddingTop: 9, borderTop: '1px solid var(--dsw-alias-border-l2, #365270)' } },
                  h('div', { style: styles.itemTitle }, '适用条件'), h('ul', { style: styles.sourceList }, (detail.applicable_when ?? []).map(item => h('li', { key: item }, item))),
                  h('div', { style: styles.itemTitle }, '检查项'), h('ol', { style: styles.sourceList }, (detail.checks ?? []).map(item => h('li', { key: item }, item))),
                  h('div', { style: styles.itemTitle }, '来源条目'), h('ul', { style: styles.sourceList }, (detail.source_item_ids ?? []).map(item => h('li', { key: item }, item)))) : null)
            })) : h('div', { style: { marginTop: 20 } }, h('p', { style: styles.meta }, '还没有方法论。选择已审核的历史缺陷，生成第一组检查项。'),
              h('button', { type: 'button', style: styles.button, onClick: () => { navigate('library'); setType('historical_defect'); setStatus('available') } }, '选择历史缺陷'))) : null,
          showLibrary && !activeAsset && searchEmptyState ? h('section', { className: 'pangea-asset-search-summary', 'aria-label': '筛选资产' },
            h('form', { className: 'pangea-asset-search-summary-form', onSubmit: event => { event.preventDefault(); setPage(1); setQuery(queryDraft.trim()) } },
              h('input', { type: 'search', 'aria-label': '搜索测试资产', placeholder: '搜索标题、编号或文件路径…', style: styles.input, value: queryDraft, onChange: event => setQueryDraft(event.target.value) })),
            searchFilterLabel ? h('button', { type: 'button', className: 'pangea-asset-search-summary-chip', 'aria-label': '清除类型和状态筛选', onClick: () => { setPage(1); setType(''); setKind(''); setStatus('') } }, searchFilterLabel) : null)
            : showLibrary && !activeAsset && (pagination.total > 0 || hasAppliedFilters || (state && pendingList)) ? h('section', { className: 'pangea-asset-filters', 'aria-label': '筛选资产' },
            h('form', { role: 'search', 'aria-label': '资产关键词搜索', className: 'pangea-asset-filter-search', onSubmit: event => { event.preventDefault(); setPage(1); setQuery(queryDraft.trim()) } },
              h('input', { type: 'search', 'aria-label': '搜索资产', placeholder: '搜索标题、编号或文件路径…', style: { ...styles.input, border: '1px solid #e0e3df', borderRadius: 6, background: '#fff', color: '#1d3555', padding: '10px 13px' }, value: queryDraft, onChange: event => setQueryDraft(event.target.value) })),
            h('div', { className: 'pangea-asset-filter-options' },
              h('details', { className: 'pangea-asset-more-filters',
                onBlur:event=>{
                  if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open=false
                },
                onKeyDown:event=>{
                  if (event.key!=='Escape' || !event.currentTarget.open) return
                  event.stopPropagation()
                  event.currentTarget.open=false
                  event.currentTarget.querySelector('summary')?.focus()
                } },
                h('summary', { 'aria-label': type || status && !['available', 'awaiting_review', 'failed'].includes(status) ? '更多筛选，已应用筛选' : '更多筛选', title: '更多筛选' },
                  h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: 'M4 6h16M7 12h10M10 18h4' })), '更多筛选'),
                h('div', { className: 'pangea-asset-filter-popover' },
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '资产类型'),
                    h('select', { 'aria-label': '筛选资产类型', style: styles.input, value: type, onChange: event => { setPage(1); setKind(''); setType(event.target.value) } }, TYPES.filter(([value]) => !value || !state?.asset_types?.length || state.asset_types.includes(value)).map(([value, label]) => h('option', { key: value || 'all', value }, value ? label : '全部类型')))),
                  section === 'library' ? h('label', { style: styles.field }, h('span', { style: styles.label }, '处理状态'),
                    h('select', { 'aria-label': '资产状态', style: styles.input, value: status, onChange: event => { setPage(1); setStatus(event.target.value) } }, STATUS_FILTERS.map(([value, label]) => h('option', { key: value || 'all-status', value }, label)))) : null,
                  hasFilters ? h('button', { type: 'button', style: styles.button, onClick: clearFilters }, '清除筛选') : null)))) : null,
          showLibrary && !activeAsset && displayAssets.length ? h('section', { 'aria-label': '资产列表', 'aria-busy': loading || waitingForAssets },
            h('div', { className: 'pangea-asset-list' },
              h('table', { role: 'table', 'aria-label': '测试资产列表' },
                h('thead', { className: 'pangea-asset-list-head' },
                  h('tr', { role: 'row' },
                    h('th', { role: 'columnheader', scope: 'col', 'aria-label': '选择' }), h('th', { role: 'columnheader', scope: 'col' }, '资产与原始材料'), h('th', { role: 'columnheader', scope: 'col' }, '类型'), h('th', { role: 'columnheader', scope: 'col' }, '处理状态'), h('th', { role: 'columnheader', scope: 'col' }, '修订 / 提取结果'), h('th', { role: 'columnheader', scope: 'col', 'aria-label': '操作' }))),
                h('tbody', null, displayAssets.map(asset => {
                const statusClass = ['failed', 'interrupted', 'stopped', 'needs_attention'].includes(asset.extraction_job?.status) || asset.status === 'failed' ? 'is-error'
                  : isExtracting(asset) ? 'is-processing' : asset.status === 'available' ? 'is-available' : asset.status === 'awaiting_review' ? 'is-pending' : ''
                  const statusLabel = asset.status !== 'archived' && asset.extraction_job && asset.extraction_job.status !== 'completed'
                    ? jobLabel[asset.extraction_job.status] ?? STATUS[asset.status] ?? asset.status
                    : asset.status === 'awaiting_review' ? '待审核' : asset.status === 'no_items' ? '无可用内容' : STATUS[asset.status] ?? asset.status
                  const fileName = asset.source_name || asset.source_path?.split(/[\\/]/).pop() || '未提供文件名'
                  const itemCount = Number(asset.structured_item_count ?? 0)
                  const revisionSummary = isExtracting(asset) ? '内容处理中' : asset.status === 'awaiting_review' ? `${itemCount} 条待审核`
                    : ['failed', 'stopped', 'interrupted'].includes(asset.extraction_job?.status) || asset.status === 'failed' ? `保留原有 ${itemCount} 条`
                      : `${itemCount} 条${asset.asset_type === 'coverage' ? '记录' : '内容'}`
                  const actionLabel = asset.status === 'awaiting_review' ? '查看并审核' : '查看详情'
                return h('tr', { key: asset.asset_id, className: 'pangea-asset-list-row', role: 'row' },
                  h('td', { role: 'cell' }, asset.status === 'available' ? h('input', { type: 'checkbox', checked: selectedAssetIds.includes(asset.asset_id), 'aria-label': `选择资产 ${asset.title}`, onChange: () => toggleSelectedAsset(asset.asset_id) }) : null),
                  h('td', { role: 'cell' }, h('div', { className: 'pangea-asset-file-cell' },
                    h('span', { className: 'pangea-asset-filemark', 'data-kind':asset.asset_type, 'aria-hidden': true }, assetFileIcon(asset.asset_type)),
                    h('div', { className: 'pangea-asset-filemeta' },
                      h('button', { type: 'button', className: 'pangea-asset-filetitle', title: asset.title, 'aria-label': asset.title, onClick: () => { void toggle(asset.asset_id) } }, asset.title,
                        h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M7 17 17 7' }), h('path', { d: 'M7 7h10v10' }))),
                      h('div', { className: 'pangea-asset-filepath', title: asset.source_path }, [fileName !== asset.title && fileName, (asset.repository_ids ?? []).join('、') || '未限定仓库'].filter(Boolean).join(' · '))))),
                  h('td', { role: 'cell' }, h('span', { className: 'pangea-asset-row-badge' }, TYPES.find(([value]) => value === asset.asset_type)?.[1] ?? asset.asset_type)),
                  h('td', { role: 'cell' }, h('span', { className: `pangea-asset-row-badge ${statusClass}` }, statusLabel), isExtracting(asset) ? jobProgress(asset.extraction_job) : null),
                  h('td', { role: 'cell', className: 'pangea-asset-row-revision' }, h('span', { className: 'pangea-asset-revision-code' }, `r${asset.revision ?? 1}`), h('div', { className: 'pangea-asset-row-count' }, revisionSummary)),
                  h('td', { role: 'cell', className: 'pangea-asset-row-action' }, h('button', { type: 'button', 'aria-label': actionLabel, onClick: () => { void toggle(asset.asset_id) } },
                    h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'm9 18 6-6-6-6' })),
                    '查看', h('span', { className: 'pangea-asset-sr-only' }, actionLabel === '查看并审核' ? '并审核' : '详情')),
                    isExtracting(asset) ? h('button', { type: 'button', disabled: busy || asset.extraction_job?.status === 'stopping' && !asset.extraction_job?.error && !asset.extraction_job?.stop_error, 'aria-label': `停止提取 ${asset.title}`, onClick: () => { void act('stop', { asset_id: asset.asset_id }) } }, asset.extraction_job?.status === 'stopping' && (asset.extraction_job.error || asset.extraction_job.stop_error) ? '重试停止' : '停止') : null,
                    asset.status !== 'archived' ? h('button', { type: 'button', disabled: busy, 'aria-label': `${state?.features?.restore === false ? '归档' : '删除'}资产 ${asset.title}`, title: state?.features?.restore === false ? '停止提取并归档，原始材料与已有结果保留' : '停止提取并移入已删除 / 已归档，可恢复', onClick: () => requestArchive(asset) }, state?.features?.restore === false ? '归档' : '删除') : null)
                )}))))) : null,
          showLibrary && (!designedDetail && activeAsset || !displayAssets.length) ? h('section', { 'aria-label': '资产列表', 'aria-busy': loading || waitingForAssets || detailLoading }, displayAssets.length ? displayAssets.map(asset => {
            const detail = details[asset.asset_id]
            const isExpanded = activeAsset?.asset_id === asset.asset_id
            return h('div', { key: asset.asset_id, style: styles.card },
              h('div', { style: styles.row },
                h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 } },
                  asset.status === 'available' ? h('input', { type: 'checkbox', checked: selectedAssetIds.includes(asset.asset_id), 'aria-label': `选择资产 ${asset.title}`, onChange: () => toggleSelectedAsset(asset.asset_id) }) : null,
                  h('div', { style: { minWidth: 0 } }, h('div', { style: styles.itemTitle }, asset.title), h('div', { title: asset.source_path, style: styles.meta }, `${asset.source_name || asset.source_path?.split(/[\\/]/).pop() || '未提供文件名'} · ${(asset.repository_ids ?? []).join('、') || '未限定仓库'}`))),
                h('div', { style: { ...styles.wrap, justifyContent: 'flex-end' } },
                  h('span', { style: styles.chip }, TYPES.find(([value]) => value === asset.asset_type)?.[1] ?? asset.asset_type),
                  h('span', { style: { ...styles.chip, ...(['failed', 'interrupted', 'stopped', 'needs_attention'].includes(asset.extraction_job?.status) || asset.status === 'failed' ? { background: '#fff0f1', color: '#a6000a' } : asset.status === 'available' ? { background: '#edf8f2', color: '#176548' } : ['extracting', 'awaiting_review'].includes(asset.status) ? { background: '#fff7e6', color: '#875400' } : {}) } }, asset.status !== 'archived' && ['failed', 'interrupted', 'stopped', 'needs_attention'].includes(asset.extraction_job?.status) ? jobLabel[asset.extraction_job.status] : STATUS[asset.status] ?? asset.status),
                  !isExpanded ? h('button', { type: 'button', style: styles.button, onClick: () => { void toggle(asset.asset_id) } }, asset.status === 'awaiting_review' ? '查看并审核' : '查看详情') : null)),
              h('div', { style: styles.meta }, `修订 ${asset.revision ?? 1} · ${asset.asset_type === 'coverage' ? `覆盖记录 ${asset.structured_item_count ?? 0}` : `提取条目 ${asset.structured_item_count ?? 0}`} · 更新于 ${assetTime(asset.updated_at)}（UTC+8）`),
              isExpanded ? h('div', { style: { ...styles.wrap, marginTop: 8 } },
                (['imported', 'available', 'no_items', 'rejected', 'failed'].includes(asset.status) || ['failed', 'interrupted', 'stopped', 'needs_attention'].includes(asset.extraction_job?.status))
                  ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void act('extract', { asset_id: asset.asset_id, restart: true }) } }, '重新处理') : null,
                asset.status === 'awaiting_review' ? h(React.Fragment, null,
                  h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...styles.primary }, onClick: () => { void act('review', { asset_id: asset.asset_id, decision: 'approve' }) } }, '审核通过'),
                  h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void act('review', { asset_id: asset.asset_id, decision: 'reject' }) } }, '拒绝')) : null,
                asset.asset_type === 'historical_defect' && asset.status === 'available' ? h('button', { type: 'button', disabled: busy, style: { ...styles.button, ...styles.primary }, onClick: () => { void act('generate_methodology', { asset_ids: [asset.asset_id] }) } }, '开启语义生成会话') : null,
                asset.status !== 'archived' && state?.features?.metadata !== false ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: event => startEdit(asset, event) }, '编辑信息') : null,
                asset.status !== 'archived' ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => requestArchive(asset) }, state?.features?.restore === false ? '归档' : '删除（可恢复）')
                  : h('button', { type: 'button', disabled: busy || state?.features?.restore === false, title: state?.features?.restore === false ? '当前分析引擎尚未提供恢复操作' : undefined, style: { ...styles.button, ...styles.primary }, onClick: () => { void act('restore', { asset_id: asset.asset_id }) } }, '恢复')) : null,
              editingAssetId === asset.asset_id ? h('div', { className: 'pangea-asset-modal-scrim' },
                h('section', { ref: editDialogRef, className: 'pangea-asset-edit-dialog', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'pangea-asset-edit-title' },
                h('div', { style: styles.row }, h('h2', { id: 'pangea-asset-edit-title', style: { ...styles.itemTitle, margin: 0 } }, '编辑资产信息'), h('span', { style: styles.chip }, `修订 r${asset.revision ?? 1}`)),
                h('div', { className: 'pangea-asset-edit-fields' },
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '资产分类'),
                  h('select', { 'aria-label': '编辑资产分类', style: styles.input, value: editType, onChange: event => setEditType(event.target.value) }, TYPES.filter(([value]) => value && (!state?.asset_types?.length || state.asset_types.includes(value))).map(([value, label]) => h('option', { key: value, value }, label))),
                  ),
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '资产标题'),
                  h('input', { 'aria-label': '编辑资产标题', style: { ...styles.input, ...styles.grow }, value: editTitle, onChange: event => setEditTitle(event.target.value) }),
                  ),
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '关联仓库'),
                  h('input', { 'aria-label': '关联仓库', placeholder: '仓库 ID，逗号分隔', style: { ...styles.input, ...styles.grow }, value: editRepositories, onChange: event => setEditRepositories(event.target.value) }),
                  ),
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '模块标签'),
                  h('input', { 'aria-label': '模块标签', placeholder: '模块标签，逗号分隔', style: { ...styles.input, ...styles.grow }, value: editModules, onChange: event => setEditModules(event.target.value) }),
                  ),
                  h('label', { style: styles.field }, h('span', { style: styles.label }, '语言标签'),
                  h('input', { 'aria-label': '语言标签', placeholder: '语言标签，逗号分隔', style: { ...styles.input, ...styles.grow }, value: editLanguages, onChange: event => setEditLanguages(event.target.value) })),
                h('div', { className: 'pangea-asset-edit-actions' },
                  h('button', { type: 'button', disabled: busy || !editTitle.trim(), style: { ...styles.button, ...styles.primary }, onClick: () => { void saveEdit(asset.asset_id) } }, '保存'),
                  h('button', { type: 'button', style: styles.button, onClick: () => setEditingAssetId('') }, '取消'))))) : null,
              isExpanded ? h('div', { style: { marginTop: 9, borderTop: '1px solid var(--dsw-alias-border-l2, #365270)', paddingTop: 9 } },
                h('details', { style: { margin: '12px 0 20px' } }, h('summary', { style: styles.meta }, '文件与版本信息'),
                  h('dl', { className: 'pangea-asset-fields', style: { display: 'grid', gridTemplateColumns: '110px minmax(0,1fr)', gap: 12, fontSize: 14 } },
                    [['资产编号', asset.asset_id], ['文件路径', asset.source_path], ['模块标签', (asset.module_tags ?? []).join('、') || '未设置'], ['语言标签', (asset.language_tags ?? []).join('、') || '未设置']].map(([label, value]) => h(React.Fragment, { key: label }, h('dt', null, label), h('dd', { style: { margin: 0, overflowWrap: 'anywhere' } }, value))))),
                asset.status === 'no_items' ? h('div', { style: styles.meta }, '未提取到可用内容，请检查文件正文或解析提示。') : null,
                asset.last_error ? h('div', { style: styles.error }, `最近解析失败：${asset.last_error}；已有解析结果保留。`) : null,
                asset.result_stale ? h('div', { style: styles.meta }, '原结构化成果已保留；解析内容发生变化，旧成果不作为新任务输入。') : null,
                detail?.normalization ? h('details', null, h('summary', null, '解析信息与字段映射'), h('pre', { style: styles.pre }, JSON.stringify(detail.normalization, null, 2))) : null,
                asset.warnings?.length ? h('div', { style: styles.meta }, `提示：${asset.warnings.join('；')}`) : null,
                detail?.failure_record ? h('div', { style: { ...styles.error, marginTop: 8 } },
                  h('div', null, detail.failure_record.last_error ?? '资产处理失败'),
                  h('button', { type: 'button', style: { ...styles.button, marginTop: 7 }, onClick: () => downloadFailureRecord(detail) }, '下载失败记录')) : null,
                state?.features?.item_review !== false && detail?.asset?.asset_type === 'historical_defect' && !asset.result_stale && detail?.result?.items?.length ? h('div', { style: { ...styles.card, marginTop: 10, marginBottom: 10 } },
                  h('div', { style: styles.row },
                    h('div', { style: styles.itemTitle }, '逐条审核历史缺陷'),
                    detail.review ? h('span', { style: styles.chip }, `待审核 ${detail.review.counts?.pending ?? 0} · 已接受 ${detail.review.counts?.accepted ?? 0} · 已拒绝 ${detail.review.counts?.rejected ?? 0}`) : null),
                  reviewItemsFor(asset.asset_id, detail).map(item => h('div', { key: item.item_id, style: { ...styles.resultItem, marginTop: 9 } },
                    h('div', { style: styles.row },
                      h('div', { style: styles.itemTitle }, `${item.item_id} · ${item.title ?? '未命名缺陷'}`),
                      h('select', { 'aria-label': `审核状态 ${item.item_id}`, style: styles.input, value: item.decision, onChange: event => updateReviewDraft(asset.asset_id, item.item_id, 'decision', event.target.value) },
                        h('option', { value: 'pending' }, '待定'), h('option', { value: 'accepted' }, '接受'), h('option', { value: 'rejected' }, '拒绝'))),
                    item.symptom ? h('div', { style: styles.meta }, `现象：${item.symptom}`) : null,
                    item.defect_mechanism ? h('div', { style: styles.meta }, `机制：${item.defect_mechanism}`) : null,
                    h('input', { 'aria-label': `审核备注 ${item.item_id}`, placeholder: '审核备注（可选）', style: { ...styles.input, ...styles.grow, marginTop: 6 }, value: item.note ?? '', onChange: event => updateReviewDraft(asset.asset_id, item.item_id, 'note', event.target.value) }))),
                  h('button', { type: 'button', disabled: busy || !detail.review, style: { ...styles.button, ...styles.primary, marginTop: 10 }, onClick: () => { void saveReviewItems(asset.asset_id, detail) } }, '保存逐条审核')) : null,
                detail?.result ? renderStructuredResult(detail.result) : h('p', { role: 'status', style: styles.meta }, !detail ? error ? '资产详情暂不可用，请刷新重试。' : '正在加载资产详情…' : '提取内容将在处理完成后显示。'),
                detail?.normalized_preview ? h('details', { style: { marginTop: 24 } }, h('summary', { style: styles.itemTitle }, '原文件内容'), h('pre', { style: styles.pre }, detail.normalized_preview)) : null) : null)
          }) : waitingForAssets ? h('div', { className: 'pangea-asset-loading-state' },
            h('div', { className: 'pangea-asset-loading-note', role: 'status' },
              h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 11v5M12 8h.01' })),
              h('div', null, h('strong', null, '正在读取测试资产'), h('p', null, '正在获取当前工作空间的资料与处理状态。'))),
            h('div', { className: 'pangea-asset-skeletons', 'aria-hidden': true }, Array.from({ length: 5 }, (_, index) => h('div', { key: index, className: 'pangea-asset-skeleton-row' },
              h('div', { className: 'pangea-asset-skeleton-main' }, h('div', { className: 'pangea-asset-skeleton-line' }), h('div', { className: 'pangea-asset-skeleton-line is-short' })),
              h('div', { className: 'pangea-asset-skeleton-line is-tag' })))))
            : h('div', { className: `pangea-asset-empty${hasAppliedFilters || section !== 'library' ? ' is-compact' : ''}${!error && !assets.length && !hasAppliedFilters && section === 'library' ? ' is-first-use' : ''}`, role: error ? 'alert' : undefined },
              error ? h(React.Fragment, null,
                h('div', { className: 'pangea-asset-empty-icon', 'aria-hidden': true }, emptyIcon()),
                h('div', { style: styles.itemTitle }, '暂时无法读取资产库'),
                h('p', { className: 'pangea-asset-empty-copy' }, '当前工作空间的资产数据未能返回。现有文件与记录仍然保留。'),
                h('button', { type: 'button', disabled: loading, style: { ...styles.button, ...styles.primary, marginTop: 18 }, onClick: () => { void load() } }, loading ? '正在重新读取…' : '重新读取'))
              : hasAppliedFilters ? h(React.Fragment, null,
                h('div', { className: 'pangea-asset-empty-icon', 'aria-hidden': true }, emptyIcon('search')),
                h('div', { style: styles.itemTitle }, '没有符合条件的资产'),
                h('p', { className: 'pangea-asset-empty-copy' }, '调整关键词或筛选条件，继续浏览已有资料。'),
                h('button', { type: 'button', style: { ...styles.button, marginTop: 18 }, onClick: clearFilters }, '查看全部结果'))
              : section === 'library' ? h(React.Fragment, null,
                materialIcon(),
                h('div', { className: 'pangea-asset-empty-title', style: styles.itemTitle }, '建立可复用的分析资料库'),
                h('p', { className: 'pangea-asset-empty-copy' }, '加入需求、设计、历史缺陷或覆盖率文件。核对后的内容可以直接带入新分析。'),
                h('button', { type: 'button', style: { ...styles.button, ...styles.primary, marginTop: 0, display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 400, lineHeight: 'normal' }, onClick: openImport }, plusIcon(), '导入资产'))
                : h(React.Fragment, null,
                  h('div', { className: 'pangea-asset-empty-icon', 'aria-hidden': true }, emptyIcon()),
                  h('div', { style: styles.itemTitle }, section === 'review' ? '没有待审核资产' : section === 'archived' ? '没有已归档资产' : '正在加载资产…'),
                  h('p', { className: 'pangea-asset-empty-copy' }, section === 'review' ? '提取完成的资料会出现在这里，审核通过后即可用于分析。' : '已删除或归档的资产会显示在这里。')),
            !waitingForAssets && !error && !hasAppliedFilters && section === 'library' ? h('div', { className: 'pangea-asset-empty-steps' },
              [['01 · 导入原始材料', '保留资料原文与资料类型。'], ['02 · 提取并核对内容', '历史缺陷审核后进入可用状态。'], ['03 · 用于新的分析', '创建分析时冻结所选资产版本。']].map(([heading, hint]) => h('div', { key: heading, className: 'pangea-asset-empty-step' }, h('strong', null, heading), h('span', null, hint)))) : null)) : null,
          !importOpen && !activeAsset && section === 'library' && (selectedAssetIds.length > 0 || (!hasAppliedFilters && Number(summary.total ?? pagination.total) > 0)) ? h('div', { className: `pangea-asset-selection${selectedAssetIds.length ? '' : ' is-empty'}` },
            h('div', null,
              h('div', { className: 'pangea-asset-selection-title' }, selectedAssetIds.length ? h(React.Fragment, null, '已选择 ', h('strong', null, selectedAssetIds.length), ' 个可用资产') : '尚未选择资产'),
              h('div', { className: 'pangea-asset-meta', style: styles.meta }, selectedHistoricalIds.length
                ? `其中 ${selectedHistoricalIds.length} 个已批准历史缺陷可交给语义 Agent 生成方法论候选。`
                : selectedAssetIds.length ? '新建分析时会作为结构化输入提交。' : '选择可用资料后，可将其带入新分析。')),
            h('div', { style: styles.wrap },
              selectedHistoricalIds.length ? h('button', { type: 'button', disabled: busy, style: styles.button, onClick: () => { void act('generate_methodology', { asset_ids: selectedHistoricalIds }) } }, '用 Skill 生成方法论候选') : null,
              h('button', { type: 'button', disabled: busy || selectedAssetIds.length === 0, style: styles.button, onClick: () => setSelectedAssets({}) }, '清空选择'),
              h('button', { type: 'button', disabled: busy || selectedAssetIds.length === 0, className:'pg-asset-start', style: { ...styles.button, ...styles.primary }, onClick: createRunFromSelection },
                h('svg', { width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M7 17 17 7' }), h('path', { d: 'M7 7h10v10' })),
                '用于新分析'))) : null,
          showLibrary && !activeAsset && pagination.total > 0 ? h('nav', { 'aria-label': '资产分页', style: { ...styles.row, marginTop: 17 } },
            h('div', { style: styles.meta }, `共 ${pagination.total} 个资产 · 第 ${pagination.page} / ${pagination.total_pages} 页`),
            h('div', { style: styles.wrap },
              h('select', { 'aria-label': '每页资产数量', disabled: loading, style: styles.input, value: pagination.page_size, onChange: event => { setPage(1); setPageSize(Number(event.target.value)) } }, [20, 50, 100].map(value => h('option', { key: value, value }, `每页 ${value} 个`))),
              h('button', { type: 'button', disabled: loading || pagination.page <= 1, style: styles.button, onClick: () => setPage(pagination.page - 1) }, '上一页'),
              h('button', { type: 'button', disabled: loading || pagination.page >= pagination.total_pages, style: styles.button, onClick: () => setPage(pagination.page + 1) }, '下一页'))) : null)), assistant))
    }

    const icon = h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8 }, h('path', { d: 'M4 5.5h6l2 2H20v11H4z' }), h('path', { d: 'M8 12h8M8 15h6' }))

    function apply(ctx) {
      if (!ctx.pangea) return
      const assetCache = new Map()
      ctx.effect(() => ctx.pangea.registerPage({
        id: 'assets', title: () => '资产管理', icon, order: 30,
        available: (_ctx, scope) => Boolean(scope?.cwd),
        component: props => h(AssetPanel, { ...props, ctx, assetCache }),
      }), 'dsh-pangea-asset-catalog: asset page')
    }

    exports.inject = inject
    exports.requestState = requestState
    exports.requestAssetDetail = requestAssetDetail
    exports.requestJobs = requestJobs
    exports.requestMethodologyDetail = requestMethodologyDetail
    exports.requestCapabilityDetail = requestCapabilityDetail
    exports.requestAction = requestAction
    exports.openAnalysisSession = openAnalysisSession
    exports.resolveWorkspaceCwd = resolveWorkspaceCwd
    exports.apply = apply
    return module.exports
  },
})
