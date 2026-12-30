import { createDialogLifecycle } from './result-drawers.js'

export function isSubdirectoryPath(value) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) return false
  const path = value.trim().replaceAll('\\', '/')
  const parts = path.split('/').filter(part => part && part !== '.')
  return !path.startsWith('/') && !/^[A-Za-z]:/.test(path) && parts.length > 0 && !parts.includes('..')
}

export function createSourceScopePicker(React) {
  const h = React.createElement
  const useDialogLifecycle = createDialogLifecycle(React)

  return function SourceScopePicker({ cwd, dataRoot, repository, value, preview, onChange, onPreview, renderIcon: icon = () => null, selectionOnly = false }) {
    const [open, setOpen] = React.useState(false)
    const [tree, setTree] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')
    const [treeError, setTreeError] = React.useState('')
    const [draft, setDraft] = React.useState('')
    const [filter, setFilter] = React.useState('')
    const [showSelection, setShowSelection] = React.useState(false)
    const [filesOpen, setFilesOpen] = React.useState(false)
    const root = React.useRef(null), trigger = React.useRef(null), sequence = React.useRef(0)
    const previewTrigger = React.useRef(null), directoryLocation = React.useRef(null)
    const activeRequest = React.useRef(null), focusAfterRequest = React.useRef(null)
    const debounce = React.useRef(null), pendingPreview = React.useRef(null)
    const split = text => String(text || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean)
    const saved = split(value)
    const scope = open ? split(draft) : saved
    const valid = saved.length > 0 && saved.every(isSubdirectoryPath)
    const here = tree?.path || '.'
    const segments = here === '.' ? [] : here.split('/')
    const parent = segments.slice(0, -1).join('/') || '.'
    const title = selectionOnly ? '选择测试工具目录' : '选择源码范围'

    const cancelRequest = () => {
      if (debounce.current) { clearTimeout(debounce.current); debounce.current = null }
      sequence.current++
      activeRequest.current = null
      focusAfterRequest.current = null
      setBusy(false)
    }
    const close = () => {
      cancelRequest()
      setOpen(false)
      setTreeError('')
    }
    React.useEffect(() => {
      const dialog = root.current
      if (open && dialog && !dialog.open) dialog.showModal?.()
    }, [open])
    useDialogLifecycle({ root, open, onClose: close, returnFocus: trigger })
    React.useEffect(() => {
      const crumbs = directoryLocation.current
      if (open && crumbs) crumbs.scrollLeft = crumbs.scrollWidth
    }, [open, here])
    React.useEffect(() => {
      cancelRequest()
      pendingPreview.current = null
      setTree(null); setOpen(false); setError(''); setFilesOpen(false)
      return () => {
        sequence.current++
        activeRequest.current = null
        if (debounce.current) clearTimeout(debounce.current)
      }
    }, [cwd, dataRoot, repository])
    // Wait for the new range to reach the form before previewing it. The
    // parent's receipt is keyed by repository AND the committed range.
    React.useEffect(() => {
      cancelRequest()
      setError(''); setFilesOpen(false)
      const confirmed = pendingPreview.current
      pendingPreview.current = null
      if (confirmed && confirmed === value && valid) void request({})
    }, [value])
    React.useEffect(() => {
      if (busy || !focusAfterRequest.current) return
      const origin = focusAfterRequest.current
      focusAfterRequest.current = null
      const doc = origin.element?.ownerDocument
      if (origin.token !== sequence.current || !doc || (doc.activeElement !== doc.body && doc.activeElement !== origin.element)) return
      const usable = element => element?.isConnected && !element.disabled && element.getClientRects?.().length
      const target = usable(origin.element) ? origin.element : origin.treeQuery ? directoryLocation.current : previewTrigger.current
      if (usable(target)) target.focus?.({ preventScroll: true })
    }, [busy, tree, preview, error])

    async function request(input, treeQuery = false) {
      if (activeRequest.current !== null) return
      if (!treeQuery && !valid) { onPreview?.(null); setError('请选择真实存在的非根下级目录'); return }
      const token = ++sequence.current
      activeRequest.current = token
      focusAfterRequest.current = { token, treeQuery, element: typeof document === 'undefined' ? null : document.activeElement }
      if (!treeQuery && !input.preview_id) onPreview(null)
      const report = treeQuery ? setTreeError : setError
      setBusy(true); report('')
      try {
        const query = new URLSearchParams({ cwd, ...(dataRoot ? { data_root: dataRoot } : {}), ...(treeQuery ? { view: 'tree', repository, ...input } : {}) })
        const options = treeQuery ? {} : {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'preview-scope', cwd, data_root: dataRoot, repository, source_scope: saved, ...input }),
        }
        const response = await fetch(`/api/pangea-companion/repositories?${query}`, { cache: 'no-store', ...options })
        const result = await response.json()
        if (!response.ok || result.status !== 'ok') throw new Error(result.error || `HTTP ${response.status}`)
        if (sequence.current !== token) return
        if (treeQuery) setTree(result)
        else onPreview(result)
      } catch (reason) {
        if (sequence.current === token) report(reason.message)
      } finally {
        if (activeRequest.current === token) activeRequest.current = null
        if (sequence.current === token) setBusy(false)
      }
    }

    function browse(path, search = '', cursor = 0, delay = 0) {
      cancelRequest()
      setFilter(search)
      setTreeError('')
      setTree({ path, cursor, entries: [] })
      const read = () => {
        debounce.current = null
        void request({ path, cursor, ...(search.trim() ? { filter: search.trim() } : {}) }, true)
      }
      if (delay) { setBusy(true); debounce.current = setTimeout(read, delay) }
      else read()
    }
    function start() {
      if (busy || !repository) return
      setDraft(value || '')
      setShowSelection(false)
      setOpen(true)
      browse('.')
    }
    const remove = path => setDraft(scope.filter(item => item !== path).join('\n'))
    const toggle = path => {
      if (!isSubdirectoryPath(path)) return
      if (scope.includes(path)) remove(path)
      else setDraft([...scope.filter(item => item !== '.'), path].join('\n'))
    }
    const blocked = busy || !scope.every(isSubdirectoryPath) || (!scope.length && !saved.length)
    function commit() {
      if (blocked) return
      close()
      const next = scope.join('\n')
      if (next !== (value || '')) {
        onPreview?.(null)
        if (!selectionOnly) pendingPreview.current = next
        onChange(next)
      } else if (!selectionOnly && valid && !preview?.matched_file_count) {
        void request({})
      }
    }

    const button = (label, onClick, className, props = {}) =>
      h('button', { type: 'button', className, onClick, ...props }, label)
    const folder = () => h('span', { className: 'scope-folder', 'aria-hidden': true })
    const navigation = () => h('div', { className: 'scope-browser-bar' },
      button(icon('ArrowLeft'), () => browse(parent), 'scope-icon', { 'aria-label': '上一级', disabled: here === '.', title: '上一级' }),
      h('nav', { className: 'scope-crumbs', ref: directoryLocation, tabIndex: -1, 'aria-label': '当前目录' },
        button([h('span', { key: 'icon' }, icon('FolderGit2')), repository], () => browse('.'), '', { title: repository, 'aria-current': here === '.' ? 'location' : undefined }),
        segments.map((name, i) => {
          const path = segments.slice(0, i + 1).join('/')
          return h('span', { key: path }, icon('ChevronRight'), button(name, () => browse(path), '', { title: path, 'aria-current': path === here ? 'location' : undefined }))
        })),
      h('label', { className: 'scope-search' }, icon('Search'), h('input', {
        type: 'search', 'aria-label': '筛选当前目录', placeholder: '筛选当前目录', value: filter,
        onChange: e => browse(here, e.target.value, 0, 160),
        onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); browse(here, filter) } },
      })))
    const directoryRow = item => {
      const dir = item.kind === 'directory'
      const enabled = dir && item.selectable && isSubdirectoryPath(item.path)
      const selected = scope.includes(item.path)
      return h('li', { key: item.path, className: 'pangea-scope-tree-row', 'data-picked': selected, 'data-kind': item.kind },
        dir ? h('input', { type: 'checkbox', 'aria-label': `选择 ${item.name}`, checked: selected, disabled: !enabled,
          onChange: () => { if (enabled) toggle(item.path) } }) : null,
        dir ? button(h(React.Fragment, null, folder(), h('span', { className: 'scope-name' }, item.name), icon('ChevronRight')),
          () => browse(item.path), 'scope-enter', { disabled: !enabled, title: enabled ? item.path : '此目录不可用', 'aria-label': `打开 ${item.name}` })
          : h('span', { className: 'scope-file', title: item.path }, icon('FileText'), h('span', { className: 'scope-name' }, item.name)))
    }
    const browser = () => h('section', { className: 'scope-browser', 'aria-label': '浏览仓库目录' },
      navigation(),
      h('ul', { className: 'scope-entries', key: JSON.stringify([here, filter, tree?.cursor]), 'aria-busy': busy },
        (tree?.entries || []).map(directoryRow)),
      busy ? h('p', { className: 'scope-placeholder', role: 'status' }, h('pangea-wait',{mode:'working',kind:'inline','aria-hidden':'true'}), '正在读取目录…')
        : treeError ? h('div', { role: 'alert', className: 'scope-placeholder' }, treeError, button('重试', () => browse(here, filter, tree?.cursor), 'btn'))
        : !tree?.entries?.length && h('p', { className: 'scope-placeholder', role: 'status' }, filter ? '当前目录没有匹配项' : '当前目录为空'),
      tree && (tree.cursor > 0 || tree.has_more) ? h('div', { className: 'scope-pager' },
        button('上一页', () => browse(here, filter, Math.max(0, tree.cursor - 100)), 'btn', { disabled: !tree.cursor || busy }),
        h('span', null, `${tree.cursor + 1}–${tree.next_cursor} / ${tree.total_entries}`),
        button('下一页', () => browse(here, filter, tree.next_cursor), 'btn', { disabled: !tree.has_more || busy })) : null)
    const chosen = () => h('aside', { className: 'scope-selected', 'aria-label': '当前已选范围' },
      h('div', { className: 'scope-browser-bar' }, h('strong', null, '已选目录'), h('span', { className: 'studio-count', 'aria-live': 'polite' }, scope.length),
        scope.length > 0 && button('清空', () => setDraft(''), 'link')),
      scope.length ? h('ul', null, scope.map(path => h('li', { key: path }, folder(),
        h('div', null, h('strong', null, path.split('/').at(-1)), h('code', null, path)),
        button(icon('X'), () => remove(path), 'scope-icon', { 'aria-label': `移除已选范围 ${path}`, title: '移除' }))))
        : h('p', { className: 'scope-empty' }, '勾选的目录会显示在这里'))
    const picker = () => h('dialog', { className: 'pangea-ui scope-dialog', ref: root, role: 'dialog', 'aria-modal': true, 'aria-label': title,
      onCancel: e => { e.preventDefault(); close() } },
      h('header', null, icon('FolderOpen'), h('div', null, h('h2', null, title),
        h('p', null, selectionOnly ? '仅用于编写操作说明，不会运行工具。' : '勾选下级目录，确认后预览命中的源码文件。')),
        button(icon('X'), close, 'scope-icon', { 'aria-label': '关闭' })),
      h('div', { className: 'scope-switch', role: 'group', 'aria-label': '目录视图' },
        button('浏览', () => setShowSelection(false), '', { 'aria-pressed': !showSelection }),
        button(`已选（${scope.length}）`, () => setShowSelection(true), '', { 'aria-pressed': showSelection })),
      h('div', { className: 'scope-panes', 'data-show-selected': showSelection }, browser(), chosen()),
      h('footer', null, h('span', null, icon('Info'), '文件仅供查看'),
        button('取消', close, 'btn'),
        button(!scope.length && saved.length ? '清空选择' : selectionOnly ? '完成选择' : '确认并预览', commit, 'btn primary', { disabled: blocked })))

    const ready = preview?.matched_file_count > 0
    const details = preview?.scope_details || []
    const excluded = { protected: '元数据或运行目录', unsupported: '不支持的文件类型', link: '链接目录' }
    const exclusion = ([reason, count]) => (excluded[reason] || '自动跳过 ' + reason.replace(/^ignored:/, '')) + ' × ' + count
    const partial = details.some(item => !item.matched_file_count)
    const pathText = saved.slice(0, 2).join('   ·   ') + (saved.length > 2 ? `   等 ${saved.length} 项` : '')
    const summary = h('div', { className: 'scope-summary' }, folder(),
      h('div', { className: 'scope-summary-text' },
        h('div', { role: 'status' }, h('strong', null, saved.length ? `${saved.length} 个目录` : '选择起始目录'),
          ready && h('span', null, icon('CircleCheck'), `命中 ${preview.matched_file_count} 个源码文件`)),
        saved.length ? h('code', { title: saved.join('\n') }, pathText)
          : h('p', null, '从主仓的下级目录开始，可按需追查相关实现。')),
      h('div', { className: 'scope-actions' },
        valid && !selectionOnly && busy && !open && h('pangea-wait',{mode:'working',kind:'inline','aria-hidden':'true'}),
        valid && !selectionOnly && button(ready ? '查看文件' : busy && !open ? '正在读取范围…' : '预览起始文件',
          () => { if (ready) setFilesOpen(!filesOpen); else void request({}) },
          ready ? 'link' : 'btn', { ref: previewTrigger, disabled: !valid, 'aria-busy': busy && !open, 'aria-disabled': busy, 'aria-expanded': ready ? filesOpen : undefined }),
        button(saved.length ? '更改目录' : '选择下级目录', start, 'btn', { ref: trigger, disabled: !repository, 'aria-disabled': busy })))
    return h('section', { className: 'pangea-scope-picker', 'aria-label': selectionOnly ? '工具参考目录' : '源码范围选择与预览' },
      selectionOnly ? button('选择下级目录', start, 'btn', { ref: trigger, disabled: !repository }) : summary,
      !open && error ? h('p', { role: 'alert', className: 'notice danger' }, `范围预览失败：${error}`) : null,
      !selectionOnly && preview?.matched_file_count === 0 && h('p', { className: 'notice warn', role: 'status' }, '没有匹配源码，请调整范围后重试。'),
      !selectionOnly && details.length > 0 && h('details', { open: partial || undefined },
        h('summary', null, partial ? '有目录未命中源码，查看各目录范围' : '各目录命中与排除明细'),
        h('ul', { className: 'pangea-scope-path-list' }, details.map(item => {
          const reasons = Object.entries(item.excluded || {}).map(exclusion)
          return h('li', { key: item.directory }, h('code', null, item.directory), ' · 命中 ' + item.matched_file_count + ' 个文件',
            reasons.length ? ' · ' + reasons.join('、') : !item.matched_file_count ? ' · 空目录' : '')
        }))),
      ready && filesOpen && h('div', { className: 'scope-files' },
        h('ul', { className: 'pangea-scope-path-list', key: preview.next_cursor }, preview.files.map(item => h('li', { key: item.relative_path }, h('code', null, item.relative_path)))),
        h('div', { className: 'scope-pager' },
          button('上一页', () => void request({ preview_id: preview.preview_id, cursor: Math.max(0, Number(preview.next_cursor) - 100) }), 'btn',
            { 'aria-disabled': busy, disabled: Number(preview.next_cursor) <= 50 }),
          button(busy ? '正在读取范围…' : '重新预览', () => void request({}), 'link', { 'aria-disabled': busy }),
          button('下一页', () => void request({ preview_id: preview.preview_id, cursor: preview.next_cursor }), 'btn', { 'aria-disabled': busy, disabled: !preview.has_more }))),
      open ? picker() : null)
  }
}
