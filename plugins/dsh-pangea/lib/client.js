// Native DSH panel. Cordis owns UI placement and session selection.
// Feature plugins register business pages and route handoffs through ctx.pangea.
window.__ModuleLoader__.load({
  id: 'dsh-pangea',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    function createProductUi(React) {
  const h = React.createElement
  function PageHeader({ title, onBack, backLabel = '返回', infoAction, actions }) {
    return h('header', { className: 'pangea-page-header' },
      h('div', { className: 'pangea-page-heading-row' },
        onBack ? h('button', { type: 'button', className: 'pangea-back-button', onClick: onBack, 'aria-label': backLabel, title: backLabel }, '←') : null,
        h('h1', { title }, title)),
      h('div', { className: 'pangea-page-actions' }, infoAction, actions))
  }
  function PageTabs({ items, active, onChange, label = '页面导航' }) {
    return h('nav', { className: 'pangea-page-tabs', 'aria-label': label }, items.map(item => h('button', {
      key: item.id, type: 'button', 'aria-current': active === item.id ? 'page' : undefined,
      disabled: item.disabled, onClick: () => onChange(item.id),
    }, item.label, item.count != null ? h('span', null, item.count) : null)))
  }
  function StatusBadge({ label, tone = 'neutral' }) {
    return h('span', { className: `pangea-status pangea-status-${tone}` }, label)
  }
  function EmptyState({ title, description, action, error = false }) {
    return h('section', { className: 'pangea-empty-state', role: error ? 'alert' : 'status' },
      h('h2', null, title), description ? h('p', null, description) : null, action)
  }
  return Object.freeze({ PageHeader, PageTabs, StatusBadge, EmptyState })
}

    const productUi = createProductUi(React)

    const inject = ['slots', 'layout', 'remoteAccess', 'uiWorkspace', 'uiSession', 'workspaces', 'sessions', 'sidebarRight', 'sidebarRightTabs']
    const PANEL_ID = 'pangea'
    const PAGE_PREFIX = 'dsh-pangea:'
    const PRODUCT_STYLE_ID = 'dsh-pangea-product-shell'
    const DEFAULT_PRODUCT_STATE = Object.freeze({
      systemState: Object.freeze({ state: 'checking', label: '系统检查中' }),
    })
    const productStateByWorkspace = new Map()
    // DSH retains the column, drawer, shortcuts and active main-panel state.
// This occupant is the only PANGEA navigation for business pages and chat.
const managementPages = new Set(['sessions', 'workspaces', 'mcp', 'skills'])
const pageLabels = {
  workbench:'工作台', analysis:'PANGEA 分析', injection:'代码打桩', execution:'真机核验',
  environments:'环境管理', knowledge:'团队知识库', assets:'测试资产', workspaces:'工作区', sessions:'会话',
  mcp:'MCP', skills:'Skills', settings:'设置',
}
const navPaths = {
  collapse:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 4v16',
  menu:'M4 6h16M4 12h16M4 18h16',
  plus:'M12 5v14M5 12h14',
  workspaces:'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v2M3 7v12a1 1 0 0 0 1 1h15l3-10H6L3 19',
  sessions:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5',
  mcp:'M14 6l3-3m1 7 3-3m-9-3 8 8m-6-6-4 4a4 4 0 0 0 4 4l4-4M3 21l4-4m-2-6 8 8m-6-6-2 2a4 4 0 0 0 4 4l2-2',
  skills:'M10.5 3 8.4 9.1 2 11.5l6.4 2.3 2.1 6.2 2.3-6.2 6.2-2.3-6.2-2.4L10.5 3ZM19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5',
}
function navIcon(kind) {
  return navPaths[kind] ? lineIcon([h('path', {key:kind,d:navPaths[kind]})],20,1.7) : productIcon(kind,20)
}

function ProductNavigation({ctx, service, drawer, collapsed, useRemoteAccess}) {
  const { key:sessionId } = useSource(ctx.uiSession.adapter.current)
  const sessions = useSource(ctx.sessions.list)
  const workspaces = useSource(ctx.workspaces.list)
  const {activePanelId} = useSource(ctx.layout.panelInfo)
  const {pages} = useSource(service)
  const scope = productScope(sessionId, sessions, workspaces)
  const currentId = activePanelId === PANEL_ID ? service.activePage(scope)?.id
    : activePanelId === null ? 'sessions' : null
  const canStart = useRemoteAccess('session/create')
  const rail = collapsed && !drawer
  const closeDrawer = () => { if (drawer && !collapsed) ctx.layout.toggleSidebar() }
  const select = id => {
    if (service.openPage(scope, id)) closeDrawer()
  }
  const link = (id, label, action, disabled=false, icon=id) => {
    const active = currentId === id
    return h('button', {
      type:'button', key:id, 'data-pangea-nav-button':'', 'data-destination':id,
      'aria-label':label, 'aria-current':active ? 'page' : undefined, 'data-active':String(active),
      title:rail ? label : undefined, disabled, onClick:action,
    }, h('span', {'data-pangea-nav-icon':''},navIcon(icon)), h('span',{'data-pangea-nav-label':''},label))
  }
  const pageLink = id => {
    const page = pages.find(item=>item.id===id)
    if (!page) return null
    const label = pageLabels[id] ?? (typeof page.title === 'function' ? page.title() : page.title)
    return link(id,label,()=>select(id), !scope && !managementPages.has(id))
  }
  const group = (label,links) => h('nav', {'data-pangea-nav-list':'','aria-label':label},
    h('div',{'data-pangea-nav-heading':'','aria-hidden':true},label),links)
  const business = pages.filter(item=>item.id!=='settings' && !managementPages.has(item.id)
      && showProductPageInNavigation(item,scope)).map(item=>item.id)
  const toggleTitle = rail ? '展开导航' : '收起导航'
  const tool = (type,label,icon) => link(type,label,()=>{
    if (service.openTool(scope,type)) closeDrawer()
  }, !scope || !service.toolAvailable(type), icon)
  return h('aside', {'data-pangea-product-nav':'','data-pangea-nav-collapsed':String(rail),
    'data-drawer':String(!!drawer),'aria-label':'PANGEA 产品导航'},
    h('div',{'data-pangea-nav-brand':''},
      h('button',{type:'button','aria-label':'PANGEA',title:'返回工作台',onClick:()=>select(scope?'workbench':'workspaces')},
        h(ProductMark),h('span',{'data-pangea-nav-label':''},'PANGEA')),
      h('button',{type:'button','data-pangea-nav-toggle':'','aria-label':toggleTitle,title:toggleTitle,
        'aria-expanded':!rail,onClick:()=>ctx.layout.toggleSidebar()},navIcon('collapse'))),
    h('div',{'data-pangea-nav-scroll':''},
      h('button',{type:'button','aria-label':'新建会话','data-pangea-new-session':'',disabled:!canStart,title:'新建会话',
        onClick:()=>{
          if(!workspaces.items.length) return select('workspaces')
          ctx.uiWorkspace.startSession(scope?.workspaceId)
          closeDrawer()
        }},navIcon('plus'),h('span',{'data-pangea-nav-label':''},'新建会话')),
      group('工作空间',[pageLink('workbench'),pageLink('sessions'),pageLink('workspaces')]),
      group('测试与分析',business.filter(id=>id!=='workbench').map(pageLink)),
      group('扩展',[pageLink('mcp'),pageLink('skills')]),
      h('nav',{'aria-label':'工具','data-pangea-tool-list':''},
        tool('editor','文件','file'),tool('terminal','终端','terminal'),tool('browser','浏览器','browser'))),
    h('div',{'data-pangea-nav-footer':''},pageLink('settings')))
}

function registerNavigation(ctx, service) {
  const occupy = (name, component, options={}) => ctx.slots.inject(name,()=>ctx.slots.register({
    name,priority:-100,...options,
  },component))
  occupy('sidebar',props=>h(ProductNavigation,{...props,ctx,service}))
  occupy('shell.leading',()=>h('button',{
    type:'button','data-pangea-leading':'','aria-label':'展开导航',title:'展开导航',
    onClick:()=>ctx.layout.toggleSidebar(),
  },navIcon('menu')))
  occupy('conversation.hero.brand.mark',()=>h('span',{'data-pangea-hero':''},h(ProductMark),'PANGEA'))
  // This preview note belongs to the stock product. Keep authorization and
  // connection prompts under their native owners and never write an acknowledgement.
  occupy('settings.onboarding',function ProductWelcome({complete}){
    React.useEffect(()=>{complete()},[complete])
    return null
  },{id:'welcome-notice',order:-100})
}

    // PANGEA publishes this view inside its own shell. Membership, titles, pins,
// archives and conversation ownership stay in the native client controllers.
function nativeSpaceRows(workspaces, sessions, current) {
  const archived = new Set(workspaces.archivedSessionIds)
  const pinned = new Set(workspaces.pinnedSessionIds)
  const account = new Map()
  for (const space of workspaces.items) {
    for (const id of space.sessionIds) if (!account.has(id)) account.set(id, space)
  }
  const rows = []
  for (const id of sessions.ids) {
    const item = sessions.byId[id]
    if (!item || item.origin === 'side' || item.origin === 'subagent') continue
    // Keep named blanks and archives reachable even after the user moves on.
    if (item.blank && !item.title?.trim() && id !== current && !archived.has(id) && !pinned.has(id)) continue
    rows.push({
      id, title: item.title?.trim() || (item.blank ? '新会话' : item.displayTitle || '未命名会话'),
      cwd: item.cwd, updatedAt: item.updatedAt, running: item.running, space: account.get(id),
      current: current === id, archived: archived.has(id), pinned: pinned.has(id),
    })
  }
  return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
}

function nativeSpaceCommands(ctx) {
  return {
    async add() {
      const picker = globalThis.__DSH_DIRECTORY_PICKER__
      const path = picker ? await picker.pick() : await ctx.uiWorkspace.pickDirectory()
      if (!path) return null
      return ctx.workspaces.create({ path })
    },
    open(space) {
      const sessions = ctx.sessions.list.getSnapshot()
      const workspaces = ctx.workspaces.list.getSnapshot()
      const current = ctx.uiSession.adapter.current.getSnapshot().key
      const members = nativeSpaceRows(workspaces, sessions, current)
        .filter(row => !row.archived && row.space?.workspaceId === space.workspaceId)
      const target = members.find(row => row.current) ?? members.sort((a, b) => b.updatedAt - a.updatedAt)[0]
      return target ? ctx.uiWorkspace.openSession(target.id) : ctx.uiWorkspace.openWorkspace(space.workspaceId)
    },
    async restore(id) {
      const item = ctx.sessions.list.getSnapshot().byId[id]
      await ctx.uiWorkspace.unarchiveSession(id)
      // Restored anonymous blanks are hidden in the recent list unless open.
      if (!ctx.uiSession.adapter.current.getSnapshot().key || (item?.blank && !item.title?.trim())) {
        await ctx.uiWorkspace.openSession(id)
      }
    },
    async rename(id, title) {
      const result = await ctx.sessions.using(id, { source: 'workspaceOperation' }, ref => ref.binding.session.rename(title))
      if (!result.ok) throw new Error(result.error.message)
    },
  }
}

function spaceGlyph(kind, size = 18) {
  const paths = {
    chat: 'M21 11.5c0 4.8-4 8.5-9 8.5a10 10 0 0 1-4.4-1L3 20.5l1.4-4.3A8.3 8.3 0 0 1 3 11.5C3 6.8 7 3 12 3s9 3.8 9 8.5ZM8 10h8m-8 4h5',
    plus: 'M12 5v14M5 12h14',
    search: 'M19 10.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM17 17l4 4',
    pin: 'M13 4l7 7-4 1-3 4v4l-9-9h4l4-3ZM8.5 15.5 3 21',
    folder: 'M3 5a1 1 0 0 1 1-1h5l2.5 3H20a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM9 13h6m-3-3v6',
  }
  return lineIcon([h('path', { d: paths[kind], key: kind })], size, 1.75)
}

function SpaceAction({ action, label, onClick, disabled, variant, icon, title }) {
  return h('button', {
    type: 'button', className: 'pg-space-btn ' + (variant || ''), disabled, title,
    'data-space-action': action, onClick,
  }, icon && spaceGlyph(icon), label)
}

function SpaceRow({ row, managing, ctx, dispatch, commands, pending, editing, edit, cancel }) {
  const { id, title, current, archived, pinned } = row
  const kind = managing ? 'workspace' : 'session'
  const permitted = action => useSource(ctx.remoteAccess.source(kind, id, action))
  const canRename = permitted(kind + '/rename')
  const canManage = permitted(managing ? 'workspace/delete' : archived ? 'workspace/unarchiveSession' : 'workspace/archiveSession')
  const canExtra = permitted(managing ? 'session/create' : pinned ? 'workspace/unpinSession' : 'workspace/pinSession')
  const [draft, setDraft] = React.useState('')
  const beginRename = () => {
    setDraft(title)
    edit(id, 'rename')
  }
  const button = (action, label, onClick, variant, disabled = false) => h(SpaceAction, {
    key: action, label, action, variant, onClick, disabled: pending || disabled,
  })
  const open = () => dispatch(() => managing ? commands.open(row.space) : ctx.uiWorkspace.openSession(id))
  const save = () => {
    const value = draft.trim()
    if (pending || !canRename || !value) return
    return dispatch(() => managing ? ctx.workspaces.rename(id, value) : commands.rename(id, value))
  }
  const primary = managing ? '移除' : '归档'
  const restore = () => dispatch(() => commands.restore(id))
  const archive = () => dispatch(() => managing ? ctx.workspaces.delete(id) : ctx.uiWorkspace.archiveSession(id))
  const togglePin = () => dispatch(() => pinned ? ctx.uiWorkspace.unpinSession(id) : ctx.uiWorkspace.pinSession(id))
  const stamp = row.updatedAt ? new Date(row.updatedAt).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }) : ''
  const modifier = editing?.id === id && editing.kind
  return h('li', {
    className: 'pg-space-row', 'data-current': current ? 'true' : 'false',
    [managing ? 'data-workspace-id' : 'data-session-id']: id,
  },
  h('div', { className: 'pg-space-main' },
    h('span', { className: 'pg-space-symbol' }, managing ? productIcon('workspace', 22) : spaceGlyph('chat', 22)),
    h('div', { className: 'pg-space-details' },
      h('div', { className: 'pg-space-label' },
        !archived && pinned && h('span', { className: 'pg-space-pin', title: '已置顶' }, spaceGlyph('pin', 15)),
        archived ? h('strong', null, title) : h('button', {
          type: 'button', className: 'pg-space-name', title, onClick: open, disabled: pending,
          'data-space-action': 'open',
        }, title),
        current && h('span', { className: 'pg-space-current' }, '当前'),
        row.running && h('span', { className: 'pg-space-running' }, '运行中')),
      h('div', { className: 'pg-space-caption' },
        h('span', { title: row.space?.path || row.cwd }, managing ? row.space.path : row.space?.title || row.cwd || '未分组'),
        managing ? h('span', null, row.count + ' 个会话') : stamp && h('span', null, stamp)),
      row.snippet && h('p', { className: 'pg-space-snippet' }, row.snippet))),
  !modifier && h('div', { className: 'pg-space-actions' },
    !archived && managing && canExtra && button('create', '新建会话', () => dispatch(() => ctx.uiWorkspace.openWorkspace(id)), 'accent'),
    !archived && !managing && canExtra && button(pinned ? 'unpin' : 'pin', pinned ? '取消置顶' : '置顶', togglePin),
    canRename && button('rename', '重命名', beginRename),
    canManage && (archived ? button('restore', '恢复', restore, 'accent') : button(managing ? 'remove' : 'archive', primary, () => edit(id, 'confirm')))),
  modifier === 'rename' && h('form', {
    className: 'pg-space-editor', onSubmit: event => { event.preventDefault(); save() },
  }, h('input', {
    autoFocus: true, value: draft, 'aria-label': managing ? '工作区名称' : '会话名称',
    onFocus: event => event.target.select(), onChange: event => setDraft(event.target.value),
    onKeyDown: event => { if (event.key === 'Escape' && !pending && !event.nativeEvent.isComposing) cancel() },
  }), button('cancel', '取消', cancel), button('save', '保存', save, 'primary', !canRename || !draft.trim())),
  modifier === 'confirm' && h('div', { className: 'pg-space-editor' },
    h('span', null, managing ? '从工作区列表移除？磁盘文件和会话都会保留。' : '归档此会话？可从“已归档”恢复。'),
    button('cancel', '取消', cancel), button('confirm', '确认' + primary, archive, 'danger', !canManage)))
}

// A global capability accessor is supplied by DSH's main slot. Outside a slot,
// subscribe to the native access service for the same grant lifecycle.
function useSpaceGrant(ctx, useRemoteAccess, action) {
  const [allowed, setAllowed] = React.useState(false)
  React.useEffect(() => {
    if (useRemoteAccess) return
    return ctx.remoteAccess.whenAccess(action, () => {
      setAllowed(true)
      return () => setAllowed(false)
    })
  }, [ctx, useRemoteAccess, action])
  return useRemoteAccess ? useRemoteAccess(action) : allowed
}

function NativeSpaces({ ctx, scope, view, useRemoteAccess }) {
  const managing = view === 'workspaces'
  const workspaces = useSource(ctx.workspaces.list)
  const sessions = useSource(ctx.sessions.list)
  const current = useSource(ctx.uiSession.adapter.current).key
  const [query, setQuery] = React.useState('')
  const [section, setSection] = React.useState('live')
  const [workspace, setWorkspace] = React.useState('')
  const [editing, setEditing] = React.useState(null)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState('')
  const [matches, setMatches] = React.useState(null)
  const lock = React.useRef(false)
  const title = managing ? '工作区' : '会话'
  const filter = query.trim().toLowerCase()
  const spaces = workspaces.items
  const canAdd = useSpaceGrant(ctx, useRemoteAccess, 'workspace/create')
  const canPick = useSpaceGrant(ctx, useRemoteAccess, 'directoryPicker/pick')
  const canSearch = useSpaceGrant(ctx, useRemoteAccess, 'session/search')
  const active = spaces.find(item => item.workspaceId === scope?.workspaceId || item.sessionIds.includes(current))
  const selected = spaces.find(item => item.workspaceId === workspace)
  const target = selected || active || spaces[0]
  const canCreate = useSource(React.useMemo(() => target
    ? ctx.remoteAccess.source('workspace', target.workspaceId, 'session/create')
    : { getSnapshot: () => false, subscribe: () => () => {} }, [ctx, target?.workspaceId]))
  const commands = nativeSpaceCommands(ctx)
  const records = React.useMemo(() => nativeSpaceRows(workspaces, sessions, current), [workspaces, sessions, current])
  React.useEffect(() => {
    if (!canSearch || managing || !filter) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const result = await ctx.sessions.search(filter, controller.signal)
        if (!controller.signal.aborted && result.ok) {
          setMatches({ query: filter, snippets: new Map(result.value.items.map(item => [item.sessionId, item.snippet])) })
        }
      } catch { /* The local title and workspace search remains available. */ }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [ctx, managing, filter, canSearch, sessions])
  const snippets = canSearch && matches?.query === filter ? matches.snippets : undefined
  const all = selected ? records.filter(row => row.space?.workspaceId === selected.workspaceId) : records
  const live = all.filter(row => !row.archived)
  const archived = all.filter(row => row.archived)
  const bucket = section === 'archive' ? archived : live
  const items = managing ? spaces.map(space => ({
    id: space.workspaceId, title: space.title, space, current: space.workspaceId === active?.workspaceId,
    count: records.filter(row => row.space?.workspaceId === space.workspaceId && !row.archived).length,
  })) : bucket
  const filtered = filter ? items.filter(row => [row.title, row.space?.title, row.space?.path, row.cwd]
    .some(value => value?.toLowerCase().includes(filter)) || snippets?.has(row.id)) : items
  const cancel = () => setEditing(null)
  const dispatch = async operation => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      await operation()
      cancel()
    } catch (failure) {
      const remote = failure?.rpcError
      setError(remote?.code === 'workspace/session-active'
        ? '会话仍有任务在运行，请等待任务结束后再归档。'
        : remote?.message || failure?.message || '操作未完成，请重试。')
    } finally {
      setPending(false)
      lock.current = false
    }
  }
  const action = managing || !target
    ? (canAdd && canPick && h(SpaceAction, {
        action: 'add', label: '添加工作区', icon: 'folder', variant: 'primary', disabled: pending,
        onClick: () => dispatch(async () => {
          const result = await commands.add()
          if (result) await commands.open(result)
        }),
      }))
    : canCreate && h(SpaceAction, {
        action: 'create', label: '新建会话', icon: 'plus', variant: 'primary', disabled: pending,
        onClick: () => dispatch(() => ctx.uiWorkspace.openWorkspace(target.workspaceId)), title: target.title,
      })
  const tabs = [['live', '最近会话', live.length], ['archive', '已归档', archived.length]]
  const loading = workspaces.phase === 'pending' || sessions.phase === 'pending'
  return h('section', { 'data-pangea-spaces': view, 'aria-label': title },
    h('div', { className: 'pg-space-inner' },
      h('header', { className: 'pg-space-heading' },
        h('div', null, h('h1', null, title), h('p', null, managing
          ? '打开本地目录，继续该工作区的会话。' : '选择会话继续对话，或在指定工作区新建会话。')),
        action),
      h('div', { className: 'pg-space-toolbar' },
        !managing && h('div', { className: 'pg-space-tabs', 'aria-label': '会话状态' },
          tabs.map(([id, label, amount]) => h('button', {
            key: id, type: 'button', 'aria-label': label, 'aria-pressed': section === id, 'data-space-section': id,
            onClick: () => { setSection(id); cancel() },
          }, label, h('span', null, amount)))),
        h('div', { className: 'pg-space-controls' },
          !managing && h('select', {
            'aria-label': '按工作区筛选', value: selected?.workspaceId || '',
            onChange: event => { setWorkspace(event.target.value); cancel() },
          }, h('option', { value: '' }, '全部工作区'), ...spaces.map(space =>
            h('option', { key: space.workspaceId, value: space.workspaceId }, space.title))),
          h('label', { className: 'pg-space-search' }, spaceGlyph('search', 16), h('input', {
            type: 'search', value: query, 'aria-label': '搜索' + title, onChange: event => { setQuery(event.target.value); cancel() },
            placeholder: managing ? '搜索名称或路径' : canSearch ? '搜索会话或内容' : '搜索会话名称',
          })))),
      (error || workspaces.error) && h('div', { role: 'alert', className: 'pg-space-error' }, error || workspaces.error.message),
      filtered.length ? h('ul', { className: 'pg-space-list' }, filtered.map(row => h(SpaceRow, {
        key: row.id, row: snippets?.has(row.id) ? { ...row, snippet: snippets.get(row.id) } : row,
        ctx, commands, pending, dispatch, editing, edit: (id, kind) => { setError(''); setEditing({ id, kind }) }, cancel, managing,
      }))) : h('div', { className: 'pg-space-empty', role: 'status' },
        managing ? productIcon('workspace', 28) : spaceGlyph('chat', 28),
        h('strong', null, loading ? '正在读取…' : filter ? '没有匹配的' + title : managing ? '暂无工作区' :
          section === 'archive' ? '暂无已归档会话' : '暂无会话'),
        filter && h(SpaceAction, { action: 'clear', label: '清空搜索', onClick: () => setQuery('') }))))
}

    function installProductStyles() {
      if (typeof document === 'undefined') return () => {}
      if (document.getElementById(PRODUCT_STYLE_ID)) return () => {}
      const style = document.createElement('style')
      style.id = PRODUCT_STYLE_ID
      style.dataset.plugin = 'dsh-pangea'
      style.textContent = `
        :root {
          --pangea-ai-width: clamp(380px, 27vw, 452px);
          --pangea-topbar-height: 53px;
          --pangea-sidebar: clamp(176px, 14.6vw, 210px);
          --pangea-blue: #0079f8;
          --pangea-blue-hover: #006cde;
          --pangea-link: #0065ce;
          --pangea-blue-soft: #e9f3ff;
          --pangea-surface: #fff;
          --pangea-canvas: #f3f4f7;
          --pangea-hairline: #151f3717;
          --pangea-ink: #1d1d20;
          --pangea-muted: #626771;
          --pangea-line: #e1e4ea;
          --pangea-red: #bc2937;
          --pangea-red-hover: #981f2b;
          --pangea-red-soft: #fceff1;
          --pangea-success: #167247;
          --pangea-warning: #8c5a12;
          --pangea-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
          --pangea-subtle: #f0f2f6;
          --pangea-card-shadow: 0 1px 3px #19243b0a;
          --pangea-panel: var(--pangea-surface);
          --pangea-bg: var(--pangea-canvas);
        }

        [data-pangea-shell] {
          color-scheme: light !important;
          background: var(--pangea-canvas) !important;
          font: 14px/1.6 var(--pangea-font);
          --dsw-alias-bg-base: var(--pangea-canvas);
          --dsw-alias-bg-layer-1: #ffffff;
          --dsw-alias-bg-layer-2: #f8f9fa;
          --dsw-alias-bg-layer-3: #eef1f4;
          --dsw-alias-label-primary: var(--pangea-ink);
          --dsw-alias-label-secondary: #4d5560;
          --dsw-alias-label-tertiary: #7a828d;
          --dsw-alias-label-on-primary: #ffffff;
          --dsw-alias-border-l1: rgba(23,25,29,.08);
          --dsw-alias-border-l2: #dfe3e8;
          --dsw-alias-interactive-bg-hover: #f0f2f4;
          --dsw-alias-state-business-primary: var(--pangea-blue);
          --dsw-alias-state-business-secondary: var(--pangea-link);
          --dsw-alias-state-business-tertiary: var(--pangea-blue-soft);
        }

        [data-pangea-shell] {
          width: 100%; height: 100%; min-width: 0; min-height: 0;
          display: grid; grid-template: var(--pangea-topbar-height) minmax(0, 1fr) / minmax(0, 1fr);
          color: var(--pangea-ink); background: var(--pangea-canvas);
          font-family: var(--pangea-font);
          font-synthesis: none;
          -webkit-font-smoothing: antialiased;
          text-rendering: optimizeLegibility;
        }
        [data-pangea-topbar] {
          grid-column: 1 / -1; min-width: 0; overflow: hidden; box-sizing: border-box;
          width: 100%;
          height: var(--pangea-topbar-height); display: flex; align-items: center;

        }
        [data-pangea-topbar] button, [data-pangea-topbar] [role="button"] { -webkit-app-region: no-drag; }
        [data-pangea-system-state] {
          display: inline-flex; align-items: center; gap: 10px; height: 36px; padding: 0 10px;
          color: #25292f; font-size: 14px; font-weight: 570; white-space: nowrap;
        }
        [data-pangea-system-dot] {
          width: 18px; height: 18px; display: grid; place-items: center; border-radius: 50%;
          color: #fff; background: #2da44e; font-size:12px; font-weight: 800;
        }
        [data-pangea-system-state][data-state="warning"] [data-pangea-system-dot] { background: #e58a00; }
        [data-pangea-system-state][data-state="error"] [data-pangea-system-dot] { background: var(--pangea-red); }
        [data-pangea-system-state][data-state="checking"] [data-pangea-system-dot] { color: transparent; background: #a8afb9; }
        [data-pangea-product-nav] {
          box-sizing: border-box; min-width: 0; min-height: 0; display: flex; flex-direction: column;
          overflow-y: auto; scrollbar-width: thin;
        }
        [data-pangea-nav-label] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        [data-pangea-shell] :is(button,select):focus-visible,
        [data-pangea-assistant-head] :is(button,select):focus-visible {
          outline: 2px solid var(--pangea-blue); outline-offset: 3px;
        }
        [data-pangea-page] { position: relative; min-width: 0; min-height: 0; display: flex; overflow: hidden; background: var(--pangea-canvas); }
        [data-pangea-page] > * { flex: 1; min-width: 0; min-height: 0; }

        [data-pangea-product-content] { height: 100%; }
        [data-pangea-native-models] { padding: 20px; background: var(--dsw-alias-bg-layer-1, white); }
        [data-pangea-topbar] [data-pangea-assistant-narrow-toggle] {
          display: block; padding: 6px 10px; border: 0; border-radius: 8px;
          background: var(--pangea-blue-soft); color: var(--pangea-link); cursor: pointer;
        }
      `
      style.textContent += '\n' + ".pangea-ui {\n  --bg:var(--pangea-canvas);--panel:var(--pangea-surface);--rail:#f6f7fa;--text:var(--pangea-ink);--muted:var(--pangea-muted);\n  --line:var(--pangea-line);--soft:var(--pangea-subtle);--red:var(--pangea-red);--red-soft:var(--pangea-red-soft);\n  --green:var(--pangea-success);--green-soft:#eaf5ee;--amber:var(--pangea-warning);--amber-soft:#fbf4e6;\n  --blue:var(--pangea-link);--blue-soft:var(--pangea-blue-soft);\n  font-family:var(--pangea-font);color:var(--text);background:var(--bg);font-size:14px;font-synthesis:none\n}\n.pangea-ui .row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}\n.pangea-ui .between{justify-content:space-between}\n.pangea-ui .stack{display:flex;flex-direction:column;gap:18px}\n.pangea-ui .grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}\n.pangea-ui .muted{color:var(--muted)}\n.pangea-ui .small{font-size:12px}\n.pangea-ui .tiny{font-size:12px}\n.pangea-ui .mono{font-family:Consolas,monospace;font-variant-numeric:tabular-nums}\n.pangea-ui .divider{border-top:1px solid var(--line);margin:18px 0}\n.pangea-ui .callout{background:var(--soft);padding:16px;border-radius:7px}\n.pangea-ui .breadcrumb{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:12px;margin-bottom:17px}\n.pangea-ui .breadcrumb svg.lucide{width:12px;height:12px}\n.pangea-ui .page-head{display:flex;gap:20px;align-items:center;justify-content:space-between;margin-bottom:22px;flex-wrap:wrap}\n.pangea-run-workspace .page-head>div:first-child{min-width:0;max-width:100%;overflow-wrap:anywhere}\n.pangea-run-workspace .breadcrumb>span{min-width:0;overflow-wrap:anywhere}\n.pangea-run-workspace .breadcrumb>button,.pangea-run-workspace .breadcrumb>svg{flex-shrink:0}\n.pangea-ui .page-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.pangea-ui .task-tabs{display:flex;gap:28px;border-bottom:1px solid var(--line);margin:7px 0 25px;flex-wrap:wrap}\n.pangea-ui .task-tabs button{border:0;border-bottom:2px solid transparent;padding:9px 0 13px;background:transparent;color:var(--muted);font-size:13px}\n.pangea-ui .task-tabs button.active{color:var(--text);border-bottom-color:var(--pangea-blue);font-weight:600}\n.pangea-ui .task-tabs small{font-size:12px;margin-left:5px;color:var(--muted)}\n.pangea-ui .btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:7px 13px;font-size:12px;white-space:nowrap}\n.pangea-ui .btn svg{width:15px;height:15px}\n.pangea-ui .btn:hover{background:var(--soft)}\n.pangea-ui .btn.danger{color:var(--red)}\n.pangea-ui .btn.ghost{background:transparent;border-color:transparent}\n.pangea-ui .link{border:0;background:transparent;padding:0;color:var(--blue);display:inline-flex;align-items:center;gap:5px;font-size:12px}\n.pangea-ui .badge{display:inline-flex;align-items:center;gap:5px;border-radius:8px;padding:3px 8px;font-size:12px;line-height:1.5;background:var(--soft);color:var(--muted);white-space:nowrap}\n.pangea-ui .badge.good{background:var(--green-soft);color:var(--green)}\n.pangea-ui .badge.warn{background:var(--amber-soft);color:var(--amber)}\n.pangea-ui .badge.blue{background:var(--blue-soft);color:var(--blue)}\n.pangea-ui .badge.danger{background:var(--red-soft);color:var(--red)}\n.pangea-ui .panel{background:var(--panel);border:1px solid var(--pangea-hairline);border-radius:16px;padding:22px;min-width:0}\n.pangea-ui .section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:15px}\n.pangea-ui .section-head h2{font-size:14px;font-weight:600}\n.pangea-ui .section-head+.panel{margin-top:0}\n.pangea-ui .list-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 0;border-bottom:1px solid var(--line)}\n.pangea-ui .list-row:last-child{border-bottom:0}\n.pangea-ui .meta{font-size:12px;color:var(--muted);line-height:1.8}\n.pangea-ui .notice{padding:15px 17px;border-radius:7px;display:flex;align-items:flex-start;justify-content:space-between;gap:20px;background:var(--blue-soft);color:var(--blue)}\n.pangea-ui .notice .notice-main{display:flex;gap:10px}\n.pangea-ui .notice svg{margin-top:2px}\n.pangea-ui .notice strong{font-size:13px;line-height:1.7}\n.pangea-ui .notice p{font-size:12px;margin-top:4px;line-height:1.8}\n.pangea-ui .notice.warn{background:var(--amber-soft);color:var(--amber)}\n.pangea-ui .notice.danger{background:var(--red-soft);color:var(--red)}\n.pangea-ui .notice.good{background:var(--green-soft);color:var(--green)}\n.pangea-ui .tabs-mini{display:flex;gap:23px;border-bottom:1px solid var(--line);margin-bottom:19px}\n.pangea-ui .tabs-mini button{border:0;border-bottom:2px solid transparent;background:transparent;font-size:13px;padding:10px 0;color:var(--muted)}\n.pangea-ui .tabs-mini button.active{color:var(--text);font-weight:600;border-color:var(--text)}\n.pangea-ui td .btn{min-height:29px;padding:4px 9px}\n.pangea-ui td .link{text-align:left;line-height:1.7}\n.pangea-ui .key-value{display:grid;grid-template-columns:105px minmax(0,1fr);gap:14px 17px;margin:0;font-size:13px;line-height:1.8}\n.pangea-ui .key-value dt{color:var(--muted)}\n.pangea-ui .key-value dd{margin:0;overflow-wrap:anywhere}\n.pangea-ui .stat{border-left:1px solid var(--line);padding-left:25px;min-width:110px}\n.pangea-ui .stat:first-child{border-left:0;padding-left:0}\n.pangea-ui .stat label{display:block;font-size:12px;color:var(--muted);font-weight:400}\n.pangea-ui .stat strong{font-size:27px;line-height:1.5;font-weight:500;font-variant-numeric:tabular-nums;letter-spacing:-.7px}\n.pangea-ui .stat p{font-size:12px;color:var(--muted);margin-top:2px}\n.pangea-ui .metrics{display:flex;gap:32px;align-items:center}\n.pangea-ui .file-row{display:flex;gap:12px;align-items:center;padding:15px 0;border-bottom:1px solid var(--line)}\n.pangea-ui .file-row:last-child{border-bottom:0}\n.pangea-ui .file-row>svg{width:22px;height:22px;color:var(--muted)}\n.pangea-ui .file-row>div{flex:1;min-width:0}\n.pangea-ui .timeline{padding-left:8px}\n.pangea-ui .event{position:relative;padding:0 0 21px 24px}\n.pangea-ui .event:before{content:\"\";position:absolute;left:3px;top:7px;width:7px;height:7px;background:var(--green);border-radius:50%}\n.pangea-ui .event:after{content:\"\";position:absolute;left:6px;top:21px;bottom:0;width:1px;background:var(--line)}\n.pangea-ui .event:last-child:after{display:none}\n.pangea-ui .event.pending:before{background:var(--blue)}\n.pangea-ui .event p{font-size:12px;color:var(--muted);margin-top:5px;line-height:1.8}\n.pangea-ui .event time{font:11px Consolas;color:var(--muted);float:right;margin-left:12px}\n.pangea-ui .modal{width:680px;max-width:100%;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 20px 80px #00000024;padding:28px}\n.pangea-ui .modal-head{display:flex;justify-content:space-between;gap:18px;align-items:center;margin-bottom:21px}\n.pangea-ui .modal-footer{display:flex;justify-content:flex-end;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:18px;margin-top:22px}\n.pangea-ui .close{display:grid;place-items:center;padding:6px;border:0;background:var(--soft);border-radius:5px;width:30px;height:30px}\n.pangea-ui .modal p{font-size:13px;color:var(--muted);line-height:1.8}\n.pangea-ui .hero-band{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:6px 0 23px;border-bottom:1px solid var(--line);margin-bottom:26px}\n.pangea-ui .hero-band h2{font-size:23px;line-height:1.5}\n.pangea-ui .hero-band p{font-size:13px;color:var(--muted);margin-top:6px}\n.pangea-ui .run-layout{display:grid;grid-template-columns:205px minmax(0,1fr) 235px;gap:25px;align-items:start}\n.pangea-ui .stage{display:flex;gap:11px;align-items:flex-start;padding:13px 10px;border:1px solid transparent;border-radius:8px;font-size:13px;margin-bottom:4px;width:100%;text-align:left;background:transparent}\n.pangea-ui .stage b{font:11px/24px Consolas;width:24px;height:24px;border:1px solid var(--line);border-radius:50%;text-align:center;flex-shrink:0;color:var(--muted)}\n.pangea-ui .stage.done b{background:var(--green-soft);color:var(--green);border-color:transparent}\n.pangea-ui .stage.current{background:white;border-color:var(--line)}\n.pangea-ui .stage.current b{background:var(--pangea-blue);border-color:var(--pangea-blue);color:white}\n.pangea-ui .stage p{font-size:12px;color:var(--muted);margin-top:4px}\n.pangea-ui .run-focus{padding:0;overflow:hidden}\n.pangea-ui .run-focus .pad{padding:22px}\n.pangea-ui .run-focus .tabs-mini{padding:0 22px;margin:0}\n.pangea-ui .run-focus .activity{padding:21px 24px;min-height:min(300px,60vh);max-height:min(560px,60vh);overflow:auto;overscroll-behavior-y:contain;scrollbar-gutter:stable}\n.pangea-ui .run-focus .activity:focus-visible{outline:2px solid var(--blue);outline-offset:-3px}\n.pangea-ui .run-foot{padding:12px 22px;border-top:1px solid var(--line);color:var(--muted);font-size:12px;display:flex;justify-content:space-between;gap:12px}\n.pangea-ui .eyebrow{font-size:12px;color:var(--pangea-blue);letter-spacing:1.4px;font-weight:600;margin-bottom:10px}\n.pangea-ui .aside-note{font-size:12px;color:var(--muted);line-height:1.8;margin-top:13px}\n.pangea-ui .segment{display:flex;gap:5px;width:148px}\n.pangea-ui .segment span{height:5px;flex:1;background:var(--line);border-radius:2px}\n.pangea-ui .segment span.good{background:var(--green)}\n.pangea-ui .segment span.active{background:var(--blue)}\n.pangea-ui .skeleton{background:#eeefec;border-radius:5px;height:13px;margin-bottom:15px}\n.pangea-ui .skeleton.large{height:38px;width:55%}\n.pangea-ui{font:14px/1.5 \"Segoe UI\",\"Microsoft YaHei\",sans-serif;color:var(--text);background:var(--bg);padding:25px 31px 27px;min-width:0}\n.pangea-ui *{box-sizing:border-box}.pangea-ui h1,.pangea-ui h2,.pangea-ui p{margin:0}.pangea-ui h1{font-size:27px;font-weight:650;line-height:1.4}.pangea-ui h2{font-size:20px;font-weight:600}.pangea-ui button{font-family:inherit;color:inherit;cursor:pointer}.pangea-ui button:disabled{opacity:.5;cursor:default}.pangea-ui button:focus-visible{outline:2px solid var(--blue);outline-offset:3px}.pangea-ui .run-information{margin-top:20px;font-size:12px;color:var(--muted)}.pangea-ui .run-information .key-value{margin-top:15px;font-size:12px;grid-template-columns:85px 1fr}.pangea-ui .activity{overflow-wrap:anywhere}.pangea-ui .run-overlay{position:fixed;inset:53px 0 0;z-index:100;background:#111b2847;display:flex;align-items:flex-start;justify-content:center;padding:72px 24px 28px;backdrop-filter:blur(2px);overflow:auto}\n@media(max-width:1250px){.pangea-ui{padding:23px}.pangea-ui .run-layout{grid-template-columns:170px minmax(0,1fr) 200px;gap:18px}.pangea-ui .metrics{gap:22px}}@media(max-width:900px){.pangea-ui .run-layout{grid-template-columns:1fr}.pangea-ui .hero-band{flex-wrap:wrap}.pangea-ui .run-stages{display:grid;grid-template-columns:repeat(3,1fr)}}\n/* Desktop shell and workbench navigation. Keep the same divider at the top and down the rail. */\n[data-pangea-shell] { --pangea-nav-width:var(--pangea-sidebar); --pangea-panel-gap:16px }\n[data-pangea-shell][data-pangea-nav-collapsed=\"true\"] { --pangea-nav-width:64px }\n[data-pangea-topbar] {\n  color:var(--pangea-ink); padding-right:24px; background:#fbfbfd;\n  box-shadow:inset 0 -1px var(--pangea-hairline)\n}\n[data-pangea-topbar-brand] {\n  box-sizing:border-box; display:flex; align-items:center; flex:none; gap:10px;\n  width:var(--pangea-nav-width); height:100%; padding:0 20px;\n  background:linear-gradient(120deg,#f2f9ff,#e7f2ff); border-right:1px solid var(--pangea-hairline);\n  color:#182131; font-size:16px; font-weight:690; letter-spacing:.55px\n}\n[data-pangea-mark] {\n  --mark-size:32px; width:var(--mark-size); height:var(--mark-size); flex:none; position:relative;\n  display:grid; place-items:center; border-radius:28%;\n  background:linear-gradient(130deg,#4bd6ff 1%,#1385ff 44%,#1435b6);\n  box-shadow:inset 0 1px 1px #fff8,inset 0 -1px 1px #0041b943,0 .5px 1px #00287160,0 3px 6px #0450ae26\n}\n[data-pangea-mark] i {\n  box-sizing:border-box; width:46%; height:46%; position:absolute; border:1px solid #e2fbff; border-radius:22%;\n  transform:rotateX(56deg) rotateZ(45deg); background:linear-gradient(135deg,#f2ffff,#83dfff91);\n  box-shadow:3px 3px 5px #1236b768\n}\n[data-pangea-mark] i:first-child { top:41%; opacity:.75 }\n[data-pangea-mark] i:nth-child(2) { top:25%; opacity:.85 }\n[data-pangea-mark] i:last-child { top:9%; background:linear-gradient(115deg,#fff,#ceeeff) }\n[data-pangea-topbar-title] { padding:0 20px; white-space:nowrap; font-size:14px; font-weight:570 }\n[data-pangea-project] {\n  display:flex; align-items:center; gap:7px; min-width:0; max-width:min(300px,35vw);\n  padding:5px 11px; border-radius:9px; background:#15203b0d; color:#505765; font-size:12px\n}\n[data-pangea-project] svg { width:15px; height:15px; flex:none }\n[data-pangea-project] span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }\n[data-pangea-platform] { margin-left:14px; font-size:10.5px; font-weight:600; letter-spacing:.8px; color:var(--pangea-muted) }\n[data-pangea-topbar-spacer] { flex:1; min-width:12px }\n[data-pangea-product-nav] {\n  position:relative; padding:16px 11px; border-right:1px solid var(--pangea-hairline);\n  background:radial-gradient(ellipse 120% 60% at 0 52%,#e3f5ff 0%,transparent 85%),linear-gradient(145deg,#f2f9ff 0%,#d1e4fb 30%,#ddecff 64%,#cbdcf9)\n}\n[data-pangea-nav-heading] { padding:6px 11px 10px; font-size:12px; color:#53647e; font-weight:550 }\n[data-pangea-nav-list], [data-pangea-tool-list] { display:grid; gap:3px; flex-shrink:0 }\n[data-pangea-nav-button], [data-pangea-tool-button], [data-pangea-nav-toggle] {\n  box-sizing:border-box; display:flex; align-items:center; gap:10px; min-height:37px;\n  padding:7px 11px; border:0; border-radius:10px; color:#172235; background:transparent;\n  text-align:left; font:400 14px/1.5 var(--pangea-font); cursor:pointer\n}\n[data-pangea-nav-toggle] {\n  position:absolute; right:12px; top:14px; width:32px; min-height:32px; padding:0;\n  justify-content:center; color:#475773\n}\n[data-pangea-nav-icon] { display:grid; place-items:center; flex:none; width:20px; height:20px; color:#066edf }\n[data-pangea-nav-icon] svg { width:19px; height:19px }\n[data-pangea-nav-button]:hover,[data-pangea-tool-button]:hover,[data-pangea-nav-toggle]:hover { background:#182e5d0d }\n[data-pangea-nav-button][data-active=\"true\"],[data-pangea-tool-button][data-active=\"true\"] {\n  color:#0b1526; background:#ffffffab; font-weight:570;\n  box-shadow:0 1px 2px #12357c0d,inset 0 .5px 1px #ffffffcf\n}\n[data-pangea-nav-divider] { margin:14px 10px; height:1px; background:var(--pangea-hairline) }\n[data-pangea-tool-list] { margin-top:auto; padding-top:16px }\n[data-pangea-local-label] { border-top:1px solid var(--pangea-hairline); margin:16px 10px 0; padding:14px 0 2px; font-size:12px; color:#465877 }\n[data-pangea-local-label]>span { display:inline-block; width:7px; height:7px; margin-right:7px; background:#29985e; border-radius:50% }\n[data-pangea-nav-collapsed=\"true\"] [data-pangea-topbar-brand] { justify-content:center; padding-inline:0 }\n[data-pangea-nav-collapsed=\"true\"] [data-pangea-topbar-brand]>span:last-child,\n[data-pangea-nav-collapsed=\"true\"] :is([data-pangea-nav-label],[data-pangea-nav-heading],[data-pangea-local-label]) { display:none }\n[data-pangea-nav-collapsed=\"true\"] [data-pangea-nav-toggle] { position:static; align-self:center; margin-bottom:9px; flex:none }\n[data-pangea-nav-collapsed=\"true\"] :is([data-pangea-nav-button],[data-pangea-tool-button]) { justify-content:center; padding-inline:6px }\n[data-pangea-product-content] { overflow:auto; overscroll-behavior-y:contain; scrollbar-width:thin }\n[data-pangea-task-assistant-open] [data-pangea-assistant-narrow-toggle] { display:inline-flex }\n@media(max-height:670px){\n  [data-pangea-product-nav]{padding-block:10px}\n  [data-pangea-nav-toggle]{top:8px}\n  [data-pangea-nav-button],[data-pangea-tool-button]{min-height:32px;padding-block:5px}\n  [data-pangea-tool-list]{padding-top:0}\n}\n@media(max-width:760px){[data-pangea-platform]{display:none}}\n@media(prefers-reduced-motion:no-preference){\n  [data-pangea-nav-button],[data-pangea-tool-button],[data-pangea-nav-toggle]{transition:background-color .12s,color .12s}\n}\n[data-pangea-utility-host] [data-pangea-utility-head],\n[data-pangea-terminal-dock] [data-pangea-utility-head]{background:#fbfbfd;border-color:var(--pangea-hairline)}\n[data-pangea-terminal-dock], [data-pangea-terminal-dock]:has([data-pangea-tool-unavailable]){\n  border-color:var(--pangea-hairline);border-radius:16px;box-shadow:var(--pangea-card-shadow)\n}\n[data-pangea-utility-host][data-utility] [data-pangea-utility-close],\n[data-pangea-terminal-dock] [data-pangea-utility-close]{\n  width:31px; height:31px; border:0; border-radius:50%; background:#eaeaf0; font-size:17px; font-weight:400\n}\n[data-pangea-utility-head] [data-pangea-utility-close]:hover,\n[data-pangea-utility-head] [data-pangea-terminal-fold]:hover {background:#e0e3eb}\n[data-pangea-utility-body][data-pangea-tool-unavailable] { background:var(--pangea-canvas); color:var(--pangea-ink) }\n[data-pangea-tool-unavailable] [data-pangea-tool-unavailable-icon] { color:var(--pangea-link) }\n[data-pangea-tool-unavailable] p { color:var(--pangea-muted); font-size:14px }\n[data-pangea-tool-unavailable] button { background:var(--pangea-blue); color:#fff; border-radius:10px; font-size:14px }\n\n/* Scope host controls to their own tools so web content, code and terminal themes stay intact. */\n[data-pangea-utility-host] :is([class$=\"_browserInput\"], [class$=\"_editorPathInput\"], [class$=\"_editorSearchInput\"]){\n  border:1px solid var(--pangea-hairline);border-radius:9px;background:var(--pangea-canvas);color:var(--pangea-ink);font-size:13px\n}\n[data-pangea-utility-host] :is([class$=\"_browserInput\"], [class$=\"_editorPathInput\"], [class$=\"_editorSearchInput\"]):focus{\n  border-color:var(--pangea-blue);box-shadow:0 0 0 2px #0079f822;background:var(--pangea-surface)\n}\n[data-pangea-utility-host] :is([class$=\"_editorEmptyState\"], [class$=\"_browser\"], [class$=\"_browserStart\"]){background:var(--pangea-canvas)}\n[data-pangea-utility-host] :is([class$=\"_editorEmptyState\"], [class$=\"_browserStart\"])>svg{color:var(--pangea-blue)}\n[data-pangea-utility-host] :is([class$=\"_editorEmptyState\"], [class$=\"_browserStart\"]) p{color:var(--pangea-muted);font-size:13px}\n[data-pangea-utility-host] [class$=\"_browserGoButton\"]{\n  border:0;border-radius:9px;padding-inline:15px;color:#fff;background:var(--pangea-blue);font-size:13px\n}\n[data-pangea-utility-host] [class$=\"_browserGoButton\"]:enabled:hover{background:var(--pangea-blue-hover)}\n[data-pangea-utility-host] [class$=\"_browserStartAction\"]{\n  border:1px solid var(--pangea-hairline);border-radius:9px;background:var(--pangea-surface);box-shadow:var(--pangea-card-shadow);color:var(--pangea-link);font-size:13px\n}\n[data-pangea-utility-host] [class$=\"_sandboxStatusOn\"]{background:#edf8f2;color:var(--pangea-success);border-color:#16724722;font-size:12px}\n[data-pangea-utility-host] [class$=\"_sandboxStatusOn\"] [class$=\"_sandboxAction\"]{color:inherit}\n[data-pangea-utility-host] [class$=\"_editorTreePanel\"]{background:var(--pangea-surface)}\n[data-pangea-utility-host] :is([class$=\"_editorTreeHeader\"], [class$=\"_editorTreeToolButton\"], [class$=\"_editorHeader\"]){\n  border-color:var(--pangea-hairline);background:var(--pangea-surface);color:var(--pangea-ink)\n}\n[data-pangea-utility-host] [class$=\"_editorSearchInput\"]{max-width:100%}\n[data-pangea-utility-host] :is([class$=\"_editorTreeToolButton\"], [class$=\"_browserStartAction\"], [class*=\"_explorerRow\"]):hover,\n[data-pangea-utility-host] [class$=\"_editorTreeToggleActive\"]{background:var(--pangea-blue-soft);color:var(--pangea-link);border-color:#0079f822}\n\n.pangea-ui .run-overlay{inset:0}\n.pangea-ui .run-information{overflow-x:auto}\n.pangea-ui p{line-height:1.8}\n.pangea-ui{line-height:normal}\n.pangea-ui button{line-height:normal}\n.pangea-ui .subtitle{color:var(--muted);font-size:12px;margin-top:9px;line-height:1.8}\n.pangea-ui svg.lucide{width:17px;height:17px;stroke-width:1.65;flex-shrink:0}\n.pangea-ui .btn svg{width:15px;height:15px}\n.pangea-ui .run-aside .key-value{grid-template-columns:75px minmax(0,1fr)}\n.pangea-ui .run-aside .key-value dd:last-child{font-family:Consolas,monospace}\n.pangea-ui h1{letter-spacing:-.5px}\n.pangea-ui .run-focus h2{font-size:19px}\n.pangea-ui .status-dot{width:6px;height:6px;border-radius:50%;background:var(--green);display:inline-block;margin-right:6px}\nbody:has(:is(.pangea-run-workspace,.pangea-create-workspace,.pangea-settings-workspace)) .nArs4W_bottomPanelHidden{display:none!important}\n\n\n\n.pangea-ui .file-row>svg.lucide{width:22px;height:22px}\n.pangea-ui .run-focus .section-head h2{font-size:14px}\n.pangea-ui .run-information summary{line-height:normal;cursor:pointer}\n.pangea-ui .stage-artifact-list{display:grid;gap:8px;margin:0;padding:0;list-style:none}\n.pangea-ui .stage-artifact-list>li{min-width:0}\n.pangea-ui .stage-artifact-link{display:grid;grid-template-columns:17px minmax(0,1fr) auto;align-items:center;gap:12px;width:100%;min-width:0;padding:12px;border:1px solid var(--line);border-radius:6px;background:var(--panel);text-align:left;font-size:12px;line-height:1.6}\n.pangea-ui .stage-artifact-link:hover{background:var(--soft)}\n.pangea-ui .stage-artifact-copy{min-width:0;overflow-wrap:anywhere;white-space:normal}\n.pangea-ui .stage-artifact-title,.pangea-ui .stage-artifact-name{display:block}\n.pangea-ui .stage-artifact-title{color:var(--text);font-weight:500}\n.pangea-ui .stage-artifact-name{margin-top:3px;color:var(--muted);font-size:12px}\n.pangea-ui .stage-artifact-open{color:var(--blue);white-space:nowrap}\n\n\n/* B02: approved prototype values, scoped to the real creation view. */\n.pangea-create-workspace{padding:25px 31px 27px;min-height:100%;box-sizing:border-box;position:relative}\n.pangea-create-workspace .cols{display:grid;grid-template-columns:minmax(0,1fr) 310px;gap:24px;align-items:start}\n.pangea-create-workspace .field{display:flex;flex-direction:column;gap:8px;min-width:0}\n.pangea-create-workspace .field>label,.pangea-create-workspace .field>span:first-child{font-size:13px;font-weight:600}\n.pangea-create-workspace .field .hint{font-size:12px;line-height:1.7;color:var(--muted);font-weight:400}\n.pangea-create-workspace .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]),.pangea-create-workspace select,.pangea-create-workspace textarea{width:100%;min-width:0;border:1px solid #dce0dd;border-radius:6px;background:var(--panel);padding:9px 12px;font-size:14px;line-height:1.5;min-height:40px}\n.pangea-create-workspace textarea{min-height:82px;resize:vertical}\n.pangea-create-workspace input[type=checkbox],.pangea-create-workspace input[type=radio]{accent-color:var(--pangea-blue);width:15px;height:15px;margin:0;flex-shrink:0}\n.pangea-create-workspace .choice-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}\n.pangea-create-workspace .choice{border:1px solid var(--line);border-radius:8px;padding:17px;background:var(--panel);text-align:left}\n.pangea-create-workspace .choice.selected{border-color:#d8a1a7;background:var(--pangea-blue-soft)}\n.pangea-create-workspace .choice strong{display:block;font-size:14px;font-weight:600;margin-bottom:6px}\n.pangea-create-workspace .choice p{color:var(--muted);font-size:12px;line-height:1.8}\n.pangea-create-workspace .wizard{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin:4px 0 27px}\n.pangea-create-workspace .wizard-step{display:flex;align-items:center;gap:10px;border:0;background:transparent;text-align:left;padding:0 0 15px;border-bottom:2px solid var(--line);font-size:13px;color:var(--muted)}\n.pangea-create-workspace .wizard-step b{font:12px Consolas,monospace;width:26px;height:26px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;border-radius:50%;background:var(--panel)}\n.pangea-create-workspace .wizard-step.active{color:var(--text);border-bottom-color:var(--pangea-blue);font-weight:600}\n.pangea-create-workspace .wizard-step.active b{background:var(--pangea-blue);border-color:var(--pangea-blue);color:white}\n.pangea-create-workspace .wizard-step.done b{background:var(--green-soft);border-color:transparent;color:var(--green)}\n.pangea-create-workspace .wizard-footer{display:flex;align-items:center;justify-content:space-between;gap:15px;border-top:1px solid var(--line);padding-top:19px;margin-top:24px}\n.pangea-create-workspace .toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:18px}\n.pangea-create-workspace .toolbar .search{width:270px;font-size:13px}\n.pangea-create-workspace .toolbar select{width:auto;min-width:130px;font-size:13px}\n.pangea-create-workspace .key-value{display:grid;grid-template-columns:105px minmax(0,1fr);gap:14px 17px;margin:0;font-size:13px;line-height:1.8}\n.pangea-create-workspace .key-value dt{color:var(--muted)}\n.pangea-create-workspace .key-value dd{margin:0;overflow-wrap:anywhere}\n.pangea-create-workspace .overlay{position:absolute;z-index:8;inset:0;background:#111b2847;display:flex;align-items:flex-start;justify-content:center;padding:72px 24px 28px;backdrop-filter:blur(2px)}\n.pangea-create-workspace .modal{width:680px;max-width:100%;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 20px 80px #00000024;padding:28px}\n.pangea-create-workspace .modal.wide{width:940px}\n.pangea-create-workspace .modal-head{display:flex;justify-content:space-between;gap:18px;align-items:center;margin-bottom:21px}\n.pangea-create-workspace .modal-head h2,.pangea-create-workspace .overlay-title{font-size:20px}\n.pangea-create-workspace .modal-footer{display:flex;justify-content:flex-end;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:18px;margin-top:22px}\n.pangea-create-workspace .modal p{font-size:13px;color:var(--muted);line-height:1.8}\n.pangea-create-workspace .search-empty{display:none}\n.pangea-create-workspace .create-frame{max-width:1260px;margin:auto}\n.pangea-create-workspace .create-frame .panel{padding:22px}\n.pangea-create-workspace .create-target-panel .create-subhead{margin:18px 0 10px}\n.pangea-create-workspace .create-target-panel .choice{padding:14px}\n.pangea-create-workspace .create-target-panel .field .hint{font-size:12px;line-height:1.65}\n.pangea-create-workspace .create-target-panel .create-copy{margin-bottom:16px}\n.pangea-create-workspace .create-coverage-panel .form-grid{gap:14px 22px}\n.pangea-create-workspace .create-coverage-panel .create-coverage-methods{margin-top:12px}\n.pangea-create-workspace .create-coverage-panel .callout{padding:14px}\n.pangea-create-workspace .create-result .create-result-metric{padding:12px 17px}\n.pangea-create-workspace .create-result .create-coverage-result-metrics{margin:12px 0}\n.pangea-create-workspace .create-result .create-result-metric strong{font-size:19px;margin-top:5px}\n.pangea-create-workspace .create-result .create-subhead{margin:15px 0 8px}\n.pangea-create-workspace .create-result .create-asset{padding:11px 16px}\n.pangea-create-workspace .create-result th,.pangea-create-workspace .create-result td{padding:9px 12px;font-size:12px}\n.pangea-create-workspace .create-result .wizard-footer{margin-top:17px;padding-top:15px}\n.pangea-create-workspace .create-result .notice{padding:12px 15px}\n.pangea-create-workspace .create-heading{font-size:19px;font-weight:650;margin:0 0 7px}\n.pangea-create-workspace .create-copy{color:#777e85;font-size:12px;line-height:1.75;margin:0 0 20px}\n.pangea-create-workspace .create-side-title{font-size:12px;font-weight:600;letter-spacing:.04em;color:#92989d;margin-bottom:16px}\n.pangea-create-workspace .create-context-title{font-size:20px;line-height:1.45;margin:12px 0}\n.pangea-create-workspace .create-side .key-value{grid-template-columns:80px 1fr;row-gap:16px;font-size:12px;line-height:1.6}\n.pangea-create-workspace .create-side dd{margin:0}\n.pangea-create-workspace .create-side dt{color:#7b8288}\n.pangea-create-workspace .create-side-note{font-size:12px;color:#858b91;line-height:1.8;margin:20px 0 0}\n.pangea-create-workspace .create-subhead{font-size:13px;font-weight:650;margin:22px 0 12px}\n.pangea-create-workspace .create-option{display:flex;gap:12px;align-items:flex-start}\n.pangea-create-workspace .create-option i{color:var(--pangea-link);flex:none;margin-top:2px}\n.pangea-create-workspace .create-option strong{font-size:14px}\n.pangea-create-workspace .create-option p{margin:7px 0 0;font-size:12px;line-height:1.75;color:#7a8086}\n.pangea-create-workspace .create-file-chip{display:inline-flex;align-items:center;gap:7px;background:#f6f7f5;border:1px solid #e7e8e5;border-radius:6px;padding:7px 10px;font-size:12px}\n.pangea-create-workspace .create-scope textarea{min-height:82px}\n.pangea-create-workspace .create-form-label{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:13px;font-weight:600}\n.pangea-create-workspace .create-asset{display:flex;align-items:center;gap:14px;border:1px solid #e6e8e4;border-radius:8px;padding:16px}\n.pangea-create-workspace .create-asset-icon{width:38px;height:42px;border-radius:6px;background:#f3f4f1;display:flex;align-items:center;justify-content:center;color:#777f86}\n.pangea-create-workspace .create-asset-main{flex:1}\n.pangea-create-workspace .create-asset strong{display:block;font-size:13px;margin-bottom:6px}\n.pangea-create-workspace .create-asset small{color:#8a9095;font-size:12px}\n.pangea-create-workspace .create-asset .btn{padding:5px}\n.pangea-create-workspace .create-upload{border:1px dashed #d4d8d2;border-radius:8px;padding:20px;display:flex;align-items:center;gap:16px;background:#fcfcfb}\n.pangea-create-workspace .create-upload i{color:#89938d}\n.pangea-create-workspace .create-upload p{margin:5px 0 0;font-size:12px;color:#7a8086}\n.pangea-create-workspace .create-review-row{padding:18px 0;border-bottom:1px solid #eceeea;display:grid;grid-template-columns:126px 1fr auto;gap:20px;align-items:start}\n.pangea-create-workspace .create-review-row:first-child{padding-top:4px}\n.pangea-create-workspace .create-review-row:last-child{border-bottom:0}\n.pangea-create-workspace .create-review-label{color:#80878b;font-size:12px}\n.pangea-create-workspace .create-review-row strong{font-size:14px}\n.pangea-create-workspace .create-review-row p{font-size:12px;line-height:1.7;color:#81888d;margin:7px 0 0}\n.pangea-create-workspace .create-radio-tabs{position:relative;display:flex;gap:10px;flex-wrap:wrap}\n.pangea-create-workspace .create-radio-tabs>input{position:absolute;opacity:0;pointer-events:none;width:1px;height:1px}\n.pangea-create-workspace .create-radio-tabs>label{width:calc(50% - 5px);border:1px solid #e0e3de;border-radius:8px;padding:19px;cursor:pointer;box-sizing:border-box;font-weight:600;font-size:14px;background:white}\n.pangea-create-workspace .create-radio-tabs>label>span{display:block;font-weight:400;color:#858a90;font-size:12px;line-height:1.7;margin-top:7px}\n.pangea-create-workspace .create-radio-tabs>input:checked+label{border-color:var(--pangea-link);background:var(--pangea-blue-soft);color:var(--pangea-link)}\n.pangea-create-workspace .create-radio-tabs>input:disabled+label{opacity:.55;cursor:not-allowed}\n.pangea-create-workspace .create-radio-tabs>input:focus-visible+label{outline:3px solid #0079f840;outline-offset:3px}\n.pangea-create-workspace .create-execution-panel{display:none;width:100%;padding-top:12px}\n.pangea-create-workspace .create-radio-tabs:has(#create-builtin:checked) .create-builtin-panel,.pangea-create-workspace .create-radio-tabs:has(#create-external:checked) .create-external-panel{display:block}\n.pangea-create-workspace .create-coverage-tabs{display:flex;gap:5px;padding:4px;background:#f1f3ef;border-radius:7px;margin-bottom:20px}\n.pangea-create-workspace .create-coverage-tabs button{border:0;background:transparent;color:#7a8286;border-radius:5px;padding:10px 15px;font-size:12px;cursor:pointer}\n.pangea-create-workspace .create-coverage-tabs button.active{color:#30383b;background:white;box-shadow:0 1px 4px #0000000a}\n.pangea-create-workspace .create-import-shell{max-width:1040px;margin:20px auto}\n.pangea-create-workspace .create-import-hero{display:flex;gap:18px;align-items:center;margin:0 0 28px}\n.pangea-create-workspace .create-import-symbol{width:56px;height:56px;border:1px solid #e7dedc;border-radius:13px;background:var(--pangea-blue-soft);color:var(--pangea-link);display:flex;align-items:center;justify-content:center}\n.pangea-create-workspace .create-import-path{padding:17px;background:#f6f7f4;border:1px solid #e7e9e2;border-radius:7px;font-size:12px;color:#59646b;line-height:1.9}\n.pangea-create-workspace .create-import-phase{display:flex;gap:16px;padding:20px 0;align-items:flex-start}\n.pangea-create-workspace .create-import-phase+.create-import-phase{border-top:1px solid #e9ece5}\n.pangea-create-workspace .create-import-phase>span{background:#eef4ef;color:#41886a;border-radius:50%;width:28px;height:28px;display:flex;align-items:center;justify-content:center;flex:none;font-size:12px}\n.pangea-create-workspace .create-import-phase.active>span{background:#edf3fa;color:#3b75aa}\n.pangea-create-workspace .create-import-phase.pending>span{background:#f2f3f1;color:#8e9599}\n.pangea-create-workspace .create-import-phase strong{font-size:13px}\n.pangea-create-workspace .create-import-phase p{font-size:12px;color:#81898d;margin:7px 0 0;line-height:1.7}\n.pangea-create-workspace .create-progress{height:5px;border-radius:5px;background:#edf0f2;overflow:hidden;margin:20px 0 13px}\n.pangea-create-workspace .create-progress>span{display:block;width:38%;height:100%;background:#4c83af;border-radius:5px;margin-left:26%}\n.pangea-create-workspace .create-error-input{border-color:#d78084!important;background:#fffcfc}\n.pangea-create-workspace .create-disabled{background:#e6e6e3;border:1px solid #e6e6e3;color:#9a9f9c;cursor:not-allowed;border-radius:6px;padding:10px 17px;font-size:13px}\n.pangea-create-workspace .create-source-status{display:flex;align-items:center;gap:8px;font-size:12px;color:#6b7d71;padding:12px 0 0}\n.pangea-create-workspace .create-check-item{display:flex;gap:10px;align-items:flex-start;padding:9px 0;font-size:12px;line-height:1.65;color:#6f7b74}\n.pangea-create-workspace .create-check-item i{width:15px;color:#4d926f;flex:none}\n.pangea-create-workspace .create-close{border:0;background:none;color:#8b9295;cursor:pointer;padding:5px}\n.pangea-create-workspace .create-asset-picker input[type=checkbox]{width:16px;height:16px;accent-color:var(--pangea-link)}\n.pangea-create-workspace .create-asset-picker table td{padding-top:17px;padding-bottom:17px}\n.pangea-create-workspace .create-footer-note{color:#889087;font-size:12px;display:flex;align-items:center;gap:8px}\n.pangea-create-workspace .create-summary-number{font-size:30px;font-weight:650;letter-spacing:-1px;margin:8px 0 0}\n.pangea-create-workspace .create-summary-unit{font-size:12px;letter-spacing:0;font-weight:400;color:#8c9395;margin-left:5px}\n.pangea-create-workspace .create-assist-link{display:flex;align-items:center;gap:8px;color:#8b9295;font-size:12px;margin-top:20px}\n.pangea-create-workspace .create-slim-notice{margin-top:18px}\n.pangea-create-workspace .create-coverage-file{margin-top:18px}\n.pangea-create-workspace .create-coverage-methods{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}\n.pangea-create-workspace .create-coverage-result-metrics{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;margin:20px 0}\n.pangea-create-workspace .create-result-metric{padding:17px;background:#f7f8f5;border-radius:7px}\n.pangea-create-workspace .create-result-metric strong{display:block;margin-top:8px;font-size:22px}\n.pangea-create-workspace .create-result-metric span{font-size:12px;color:#7d8589}\n.pangea-create-workspace .create-focus-label{color:var(--pangea-link);font-size:12px;letter-spacing:.06em;text-transform:uppercase}\n.pangea-create-workspace .create-plan-list{margin:0;padding-left:19px;font-size:12px;line-height:2.1;color:#77817d}\n.pangea-create-workspace .create-asset-picker .search-empty{display:none}\n.pangea-create-workspace .create-review-assets>span{display:block}\n.pangea-create-workspace .create-scenes .create-option{position:relative;min-height:86px;padding:12px 13px;gap:10px}\n.pangea-create-workspace .create-scenes .create-option strong{margin-bottom:4px}\n.pangea-create-workspace .create-scenes .create-option p{font-size:12px;line-height:1.65;margin:0;padding-right:13px}\n.pangea-create-workspace .create-scenes .create-option>svg{color:var(--pangea-link);margin-top:1px}\n.pangea-create-workspace .create-scenes .create-scene-check{position:absolute;right:11px;top:12px;color:var(--pangea-link);display:none}\n.pangea-create-workspace .create-scenes .selected .create-scene-check{display:block}\n.pangea-create-workspace .create-scenes .create-option strong{padding-right:21px}\n.pangea-create-workspace .create-target-panel .create-scope textarea{height:72px;min-height:72px}\n.pangea-create-workspace .create-scene-focus{padding:14px;background:#f6f7f4;border-radius:7px;margin-top:18px}\n.pangea-create-workspace .create-scene-focus strong{font-size:12px}\n.pangea-create-workspace .create-scene-focus p{font-size:12px;line-height:1.8;color:#7b8287;margin:7px 0 11px}\n.pangea-create-workspace .create-return-link{margin-bottom:14px}\n.pangea-create-workspace .create-return-link .btn{padding-left:0}\n.pangea-create-workspace .create-coverage-panel .create-return-link{margin-top:-5px}\n.pangea-create-workspace .create-asset-context{font-size:12px;color:#8a918e;margin-top:8px}\n.pangea-create-workspace .overlay{position:fixed;inset:0;overflow:auto;z-index:100}\n\n.pangea-create-workspace .create-side>.create-copy{min-height:42px}\n\n.pangea-create-workspace table{width:100%;border-collapse:collapse;text-align:left;font-size:13px}\n.pangea-create-workspace thead{background:var(--soft);color:var(--muted)}\n.pangea-create-workspace td,.pangea-create-workspace th{padding:14px 13px;border-bottom:1px solid var(--line);vertical-align:top;line-height:1.8}\n.pangea-create-workspace tbody tr:last-child td{border-bottom:0}\n.pangea-create-workspace .create-asset-picker table td{padding-top:17px;padding-bottom:17px}\n\n.pangea-create-workspace th{font-weight:500;font-size:12px}\n.pangea-create-workspace input,.pangea-create-workspace select,.pangea-create-workspace textarea{font-family:inherit}\n.pangea-create-workspace h3{font-weight:600}\n\n/* Settings use an independent category rail and a scrollable reading pane. */\n.pangea-settings-workspace.pangea-ui {\n  height:100%; display:grid; overflow:hidden; padding:0; box-sizing:border-box;\n  grid-template-columns:clamp(182px,17vw,260px) minmax(0,1fr); grid-template-rows:auto minmax(0,1fr)\n}\n.pangea-settings-workspace>.pangea-page-header{\n  grid-column:1; grid-row:1; padding:17px 12px; margin:0; background:#fdfdfe;\n  border-right:1px solid var(--pangea-hairline)\n}\n.pangea-settings-workspace .settings-layout {display:contents}\n.pangea-settings-workspace .settings-nav {\n  grid-column:1; grid-row:2; padding:0 11px 18px; overflow-y:auto; min-height:0;\n  border-right:1px solid var(--pangea-hairline); background:#fdfdfe\n}\n.pangea-settings-workspace .settings-nav button {\n  display:flex; align-items:center; gap:10px; width:100%; min-height:40px;\n  padding:8px 12px; margin-bottom:3px; background:none; color:var(--text);\n  border:0; border-radius:10px; text-align:left; font-size:14px\n}\n.pangea-settings-workspace .settings-nav button:hover { background:var(--soft) }\n.pangea-settings-workspace .settings-nav button.active {\n  background:linear-gradient(130deg,#158aff,#0473ed); color:#fff; font-weight:560;\n  box-shadow:0 2px 4px #1878d314\n}\n.pangea-settings-workspace .settings-nav svg {width:18px;height:18px}\n.pangea-settings-workspace .settings-content {\n  grid-column:2; grid-row:1/-1; min-width:0; min-height:0;\n  overflow:auto; padding:clamp(20px,2.7vw,40px) clamp(18px,3.1vw,55px) 32px;\n  background:var(--pangea-canvas); scrollbar-width:thin; overscroll-behavior-y:contain\n}\n.pangea-settings-workspace .settings-content>* { max-width:1080px; margin-inline:auto }\n.pangea-settings-workspace .settings-section-head {\n  display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:20px\n}\n.pangea-settings-workspace .settings-section-head h2 { margin:0; font-size:25px; line-height:1.35; font-weight:650; letter-spacing:-.5px }\n.pangea-settings-workspace .settings-section-head p { margin:6px 0 0; font-size:13px; color:var(--muted); line-height:1.65 }\n.pangea-settings-workspace .settings-section-head>.btn { flex:none }\n.pangea-settings-workspace [data-pangea-update-network-settings]{flex-shrink:0}\n.pangea-settings-workspace [data-pangea-update-network-settings]:disabled{cursor:not-allowed;opacity:.55}\nbody:has([data-pangea-model-settings-overlay]) .pangea-settings-workspace .settings-content > p[role=\"alert\"]{display:none}\n.pangea-settings-workspace .settings-main-cols {display:grid;grid-template-columns:minmax(0,1fr) 224px;gap:16px;align-items:start}\n.pangea-settings-workspace .settings-help h3 {font-size:14px;margin-bottom:8px}\n.pangea-settings-workspace .settings-help p {font-size:13px;color:var(--muted);line-height:1.75;margin:0 0 14px}\n.pangea-settings-workspace .settings-help p:last-child {margin-bottom:0}\n.pangea-settings-workspace .settings-help .divider {margin:17px 0}\n.pangea-settings-workspace .settings-groups {display:grid;grid-template-columns:minmax(0,1fr);gap:16px}\n.pangea-settings-workspace .settings-groups .settings-help {padding:16px 23px}\n.pangea-settings-workspace .settings-groups .settings-help .panel-title {font-size:14px;margin-bottom:8px}\n.pangea-settings-workspace .panel.settings-group {padding:0 clamp(17px,2.1vw,26px)}\n.pangea-settings-workspace .settings-brand-icon {\n  height:35px; width:35px; flex:none; border-radius:10px; background:linear-gradient(155deg,#46baff,#026bf2);\n  box-shadow:inset 0 1px 1px #fff7,0 1px 3px #172a541a;\n  display:grid; place-items:center; color:#fff; font-size:17px; font-weight:600\n}\n.pangea-settings-workspace [data-icon=Cpu] .settings-brand-icon {background:linear-gradient(145deg,#a78bfa,#6d4ad6)}\n.pangea-settings-workspace [data-icon=Plug] .settings-brand-icon {background:linear-gradient(145deg,#46d7c2,#07999a)}\n.pangea-settings-workspace [data-icon=BookOpen] .settings-brand-icon {background:linear-gradient(145deg,#ffbc56,#f5820e)}\n.pangea-settings-workspace [data-icon=PackageCheck] .settings-brand-icon {background:linear-gradient(145deg,#9aa9bf,#59677d)}\n.pangea-settings-workspace .settings-brand-icon svg {width:20px;height:20px}\n.pangea-settings-workspace .settings-overview-card {padding:18px 0}\n.pangea-settings-workspace .settings-overview-card+.settings-overview-card {border-top:1px solid var(--pangea-hairline)}\n.pangea-settings-workspace h3 {font-weight:600;margin:0}\n.pangea-settings-workspace .settings-overview-card h3 {font-size:16px}\n.pangea-settings-workspace .settings-overview-card p {font-size:13px;color:var(--muted);line-height:1.6;margin:3px 0 0}\n.pangea-settings-workspace .settings-overview-head {display:flex;align-items:center;gap:14px}\n.pangea-settings-workspace .settings-overview-copy {flex:1;min-width:0}\n.pangea-settings-workspace .settings-overview-title {display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.pangea-settings-workspace .settings-overview-foot {margin:7px 0 0 49px}\n.pangea-settings-workspace .settings-overview-metrics {\n  display:flex;align-items:baseline;gap:5px 22px;margin:8px 0 0 49px;flex-wrap:wrap;overflow-wrap:anywhere\n}\n.pangea-settings-workspace .settings-overview-metrics strong {font-size:13px;font-weight:560;margin-left:7px}\n.pangea-settings-workspace .settings-overview-metrics span {font-size:12px;color:var(--muted)}\n.pangea-settings-workspace .settings-form-note {font-size:12px;color:var(--muted);line-height:1.65}\n.pangea-settings-workspace .panel-title {font-size:16px;margin-bottom:14px}\n.pangea-settings-workspace .settings-overview-head>.btn {flex-shrink:0}\n.pangea-settings-workspace .settings-model-list {max-height:360px;overflow:auto;scrollbar-gutter:stable}\n.pangea-settings-workspace .settings-model-list th {position:sticky;top:0;background:var(--panel);z-index:1}\n@container (max-width:980px) {\n  .pangea-settings-workspace .settings-main-cols {grid-template-columns:minmax(0,1fr)}\n  .pangea-settings-workspace .settings-content {padding:20px}\n  .pangea-settings-workspace .settings-section-head h2 {font-size:22px}\n}\n@container (max-width:770px) {\n  .pangea-settings-workspace>.pangea-page-header {grid-row:1;min-width:0;padding:10px;grid-column:1/-1;border:0}\n  .pangea-settings-workspace .settings-layout {\n    display:flex; flex-direction:column; min-width:0; min-height:0; grid-column:1/-1; grid-row:2\n  }\n  .pangea-settings-workspace .settings-nav {\n    display:flex; gap:6px; padding:0 11px 9px; overflow:auto; border:0; border-bottom:1px solid var(--line); flex:none\n  }\n  .pangea-settings-workspace .settings-nav button {width:auto; white-space:nowrap; margin:0;min-height:34px}\n  .pangea-settings-workspace .settings-content {flex:1}\n  .pangea-settings-workspace .settings-section-head {flex-wrap:wrap}\n}\n@container (max-width:565px) {\n  .pangea-settings-workspace .settings-overview-head {flex-wrap:wrap;gap:9px}\n  .pangea-settings-workspace .settings-overview-copy {flex-basis:calc(100% - 45px)}\n  .pangea-settings-workspace .settings-overview-metrics,.pangea-settings-workspace .settings-overview-foot {margin-left:0}\n}\n\n\n.pangea-settings-workspace .settings-model-status{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid var(--line);padding:0 0 14px;margin-bottom:16px;flex-wrap:wrap}\n.pangea-settings-workspace .settings-model-status h3{font-size:15px}\n.pangea-settings-workspace .settings-model-status p{font-size:12px;color:var(--muted);margin-top:6px}\n.pangea-settings-workspace .settings-savebar{border-top:1px solid var(--line);margin-top:23px;padding-top:18px;display:flex;align-items:center;justify-content:space-between;gap:15px}\n.pangea-settings-workspace .settings-empty{padding:28px 20px;text-align:center}\n.pangea-settings-workspace .settings-empty h3{font-size:19px;margin:19px 0 10px}\n.pangea-settings-workspace .settings-empty p{font-size:12px;max-width:460px;margin:0 auto 23px;color:var(--muted);line-height:1.9}\n\n/* MCP and Skills share the same independent scope controls. */\n.pangea-settings-workspace .ext-settings{container:extensions / inline-size;overflow-wrap:anywhere}\n.ext-settings .settings-section-head{flex-wrap:wrap;gap:12px}\n.ext-settings .settings-section-head>div:first-child{flex:1 1 330px}\n.ext-settings .ext-actions,.ext-settings .ext-heading,.ext-settings .ext-scopes,.ext-settings .ext-tool-list{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.ext-settings .ext-list.panel{padding:0 20px}\n.ext-settings .ext-item{padding:19px 0}\n.ext-settings .ext-item+.ext-item{border-top:1px solid var(--line)}\n.ext-settings .ext-main,.ext-settings .ext-confirm,.ext-settings .ext-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}\n.ext-settings .ext-copy{min-width:0;flex:1 1 190px}\n.ext-settings .ext-heading h3{font-size:15px}\n.ext-settings .ext-copy p{margin-top:5px}\n.ext-settings .ext-item .btn{padding:6px 9px;min-height:32px}\n.ext-settings .ext-item .btn.ghost:hover{background:var(--soft)}\n.ext-settings .ext-item .btn.danger:hover{background:var(--red-soft)}\n.ext-settings .ext-scopes{gap:16px;margin-right:10px}\n.ext-settings .ext-switch{padding:6px 0;display:inline-flex;align-items:center;gap:7px;background:transparent;border:0;font-size:12px;min-height:32px}\n.ext-settings .ext-track{display:flex;width:34px;height:20px;border-radius:12px;background:#848992;padding:3px}\n.ext-settings .ext-track:before{content:\"\";border-radius:50%;width:14px;height:14px;background:white;box-shadow:0 1px 3px #25314944}\n.ext-settings .ext-switch[aria-checked=true] .ext-track{background:#28b75f;justify-content:flex-end}\n.ext-settings .ext-switch:hover .ext-track{box-shadow:0 0 0 3px var(--soft)}\n.ext-settings .ext-error,.ext-settings .ext-confirm{background:var(--red-soft);color:var(--red);margin:12px 0 0;border-radius:6px;padding:10px 13px;font-size:13px}\n.ext-settings>.ext-error{margin:0 0 12px}\n.ext-settings .ext-confirm .btn:not(.danger){color:var(--text)}\n.ext-settings .ext-preview,.ext-settings .ext-tools{padding:13px 16px;margin:14px 0 0;border-radius:10px;background:var(--soft)}\n.ext-settings .ext-preview pre{line-height:1.7;font-size:13px;white-space:pre-wrap;max-height:340px;overflow:auto;margin:10px 0 0}\n.ext-settings .ext-tools summary{cursor:pointer;color:var(--green);font-size:13px;font-weight:500}\n.ext-settings .ext-tool-list{max-height:210px;overflow:auto}\n.ext-settings .ext-tool-list:not(:empty){margin-top:10px}\n.ext-settings .ext-tool-list code{padding:3px 6px;background:var(--panel);border-radius:4px;border:1px solid var(--line);font-size:12px}\n.ext-settings>.settings-form-note{margin-top:10px}\n.ext-settings .ext-readonly{margin-top:24px}\n.ext-settings .ext-readonly>p{margin:6px 0 12px}\n.ext-settings .settings-empty .settings-brand-icon{width:48px;height:48px;margin:auto}\n.ext-settings .settings-empty .settings-brand-icon svg{width:23px;height:23px}\n.ext-settings .ext-editor{display:grid;gap:17px}\n.ext-settings .ext-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start;gap:16px}\n.ext-settings .ext-field{display:grid;gap:6px;min-width:0;font-size:13px;font-weight:500}\n.ext-settings .ext-field .settings-form-note{font-weight:400}\n.ext-settings .ext-field :is(input,select,textarea){width:100%;min-width:0;padding:8px 10px;min-height:36px;border:1px solid #ced3d2;background:var(--panel);color:var(--text);font:inherit;font-weight:400;border-radius:10px}\n.ext-settings .ext-field textarea{font-family:Consolas,monospace;resize:vertical;line-height:1.5}\n.ext-settings .ext-field :is(input,select,textarea):focus-visible{outline:2px solid var(--blue);outline-offset:1px}\n.ext-settings .ext-footer{border-top:1px solid var(--line);padding-top:15px}\n.ext-settings .ext-footer p{flex:1 1 220px}\n@container extensions (max-width:680px){\n  .ext-settings .ext-main:has(.ext-scopes) .ext-copy{flex-basis:100%}\n  .ext-settings .ext-scopes{margin-right:0}\n}\n@container(max-width:620px){\n  .pangea-settings-workspace .settings-nav{flex-wrap:wrap}\n  .pangea-settings-workspace .settings-nav button{gap:6px;padding:6px 8px}\n}\n@container extensions (max-width:490px){\n  .ext-settings .ext-list.panel,.ext-settings .ext-editor{padding-inline:14px}\n  .ext-settings .ext-fields{grid-template-columns:minmax(0,1fr)}\n  .ext-settings .ext-field :is(input,select,textarea){font-size:12px}\n}\n\n/* Version and upgrade page: status content is driven by the Desktop update bridge. */\n.pangea-settings-workspace .settings-update-card{min-width:0;padding:22px}\n.pangea-settings-workspace .settings-version-hero{display:flex;align-items:center;gap:12px;margin-bottom:16px}\n.pangea-settings-workspace .settings-version-hero h3{font-size:22px}\n.pangea-settings-workspace .settings-version-hero p{font-size:12px;color:var(--muted);margin-top:7px}\n.pangea-settings-workspace .settings-update-title{font-size:18px;line-height:1.5;margin:6px 0 8px;letter-spacing:0}\n.pangea-settings-workspace .settings-update-description{font-size:13px;color:var(--muted);line-height:1.85;margin:0}\n.pangea-settings-workspace .settings-update-file{display:flex;align-items:center;gap:14px;min-width:0;padding:18px;border:1px solid var(--line);border-radius:8px;background:var(--soft);margin:22px 0}\n.pangea-settings-workspace .settings-update-file>svg{width:21px;height:21px;flex:none;color:var(--muted)}\n.pangea-settings-workspace .settings-update-file>div{flex:1;min-width:0}\n.pangea-settings-workspace .settings-update-file strong{font-size:13px}\n.pangea-settings-workspace .settings-update-file p{font-size:12px;color:var(--muted);margin-top:6px}\n.pangea-settings-workspace .settings-update-progress{height:5px;border-radius:3px;background:var(--line);overflow:hidden;margin:24px 0 10px}\n.pangea-settings-workspace .settings-update-progress>span{display:block;height:100%;min-width:2px;border-radius:3px;background:var(--blue);transition:width .18s ease}\n.pangea-settings-workspace .settings-update-progress.indeterminate>span{width:34%;margin-left:24%;animation:pangeaUpdateProgress 1.2s ease-in-out infinite alternate}\n.pangea-settings-workspace .settings-update-progress-label{display:flex;justify-content:space-between;gap:16px;font-size:12px;color:var(--muted)}\n.pangea-settings-workspace .settings-update-progress-label strong{color:var(--text);font-size:12px}\n.pangea-settings-workspace .settings-update-check{display:flex;align-items:flex-start;gap:9px;font-size:12px;color:var(--muted);padding:9px 0;line-height:1.7}\n.pangea-settings-workspace .settings-update-check svg{color:var(--green);width:15px;height:15px;flex:none;margin-top:2px}\n.pangea-settings-workspace .settings-update-check.warning svg{color:var(--red)}\n.pangea-settings-workspace .settings-update-route{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:22px;background:var(--soft);border:1px solid var(--line);border-radius:8px;margin:20px 0}\n.pangea-settings-workspace .settings-update-route>div{min-width:0}\n.pangea-settings-workspace .settings-update-route strong{display:block;font-size:23px;font-weight:600;overflow-wrap:anywhere}\n.pangea-settings-workspace .settings-update-route p{font-size:12px;color:var(--muted);margin:0 0 8px}\n.pangea-settings-workspace .settings-update-route>svg{color:var(--muted);width:18px;height:18px;flex:none}\n.pangea-settings-workspace .settings-update-base{display:block;margin-top:5px;font-size:12px;color:var(--muted)}\n.pangea-settings-workspace .settings-update-notice{display:grid;gap:4px;position:relative;border-radius:6px;padding:14px 16px 14px 44px;margin:18px 0;background:#fbf3e4;color:#80500a}\n.pangea-settings-workspace .settings-update-notice:before{content:\"\";position:absolute;left:16px;top:18px;width:16px;height:16px;background:center/16px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a26813' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 10v6m0-9v1'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .settings-update-notice strong{font-size:13px;font-weight:600;line-height:1.7}\n.pangea-settings-workspace .settings-update-notice p{margin:0;color:var(--muted);font-size:12px;line-height:1.8;overflow-wrap:anywhere}\n.pangea-settings-workspace .settings-update-notice.danger{background:#fff0ef;color:#9a3036}\n.pangea-settings-workspace .settings-update-notice.danger:before{background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23ca343a' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 7v6m0 3v1'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .settings-update-notice.info{background:#eef4fb;color:#365a7d}\n.pangea-settings-workspace .settings-update-notice.info:before{background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23365a7d' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 10v6m0-9v1'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .settings-update-actions{display:flex;align-items:center;gap:11px;margin-top:22px;flex-wrap:wrap}\n.pangea-settings-workspace .settings-update-return{border:0;background:transparent;color:var(--text);font-size:12px;cursor:pointer;padding:8px 12px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"install-error\"] .settings-update-notice,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"unsupported\"] .settings-update-notice,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"status-error\"] .settings-update-notice{margin-top:23px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"install-error\"] .settings-update-actions,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"unsupported\"] .settings-update-actions,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"status-error\"] .settings-update-actions,.pangea-settings-workspace .settings-update-card:has(.settings-update-route) .settings-update-actions{margin-top:33px}\n.pangea-settings-workspace .settings-update-card:has(.settings-update-notice) .settings-update-idle{margin-top:30px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"idle\"] .settings-update-idle{margin-top:24px}\n.pangea-settings-workspace .settings-update-card:has(.settings-update-notice) .settings-update-idle + .settings-update-actions{margin-top:25px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"downloaded\"]:has(.settings-update-notice) .settings-update-notice{margin-top:22px}\n.pangea-settings-workspace .settings-update-card:has(.settings-update-notice) .settings-update-idle{margin-top:17px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"install-error\"] .settings-update-actions{margin-top:25px}\n.pangea-settings-workspace .settings-update-actions .btn:disabled{cursor:not-allowed;opacity:.55}\n.pangea-settings-workspace .settings-help h3{font-size:13px;margin:0 0 8px}\n.pangea-settings-workspace .settings-help p{font-size:12px;color:var(--muted);line-height:1.9;margin:0 0 15px}\n@keyframes pangeaUpdateProgress{from{transform:translateX(-35%)}to{transform:translateX(145%)}}\n@media(max-width:980px){.pangea-settings-workspace .settings-main-cols{grid-template-columns:minmax(0,1fr);gap:16px}.pangea-settings-workspace .settings-help{order:2}}\n@media(max-width:600px){.pangea-settings-workspace .settings-section-head:has([data-pangea-update-network-settings]){flex-wrap:wrap}}\n@media(prefers-reduced-motion:reduce){.pangea-settings-workspace .settings-update-progress>span{transition:none}.pangea-settings-workspace .settings-update-progress.indeterminate>span{animation:none}}\n/* The host welcome and the product onboarding dialog mount outside the workspace. */\n[data-pangea-model-onboarding] {\n  position:fixed; inset:0; z-index:11000; display:grid; place-items:center;\n  padding:24px; background:#12233838\n}\n[data-pangea-model-onboarding] [role=dialog], :is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) {\n  box-sizing:border-box; width:min(496px,calc(100vw - 48px)); max-height:calc(100vh - 48px); overflow:auto;\n  color:var(--pangea-ink); font:14px/1.6 var(--pangea-font); background:var(--pangea-surface);\n  border:1px solid #ffffffcf; border-radius:23px; text-align:center;\n  box-shadow:0 0 0 1px var(--pangea-hairline),0 20px 80px #171b3440\n}\n[data-pangea-model-onboarding] [role=dialog] {padding:30px}\n[data-pangea-model-onboarding] [data-pangea-mark] {--mark-size:54px;margin:0 auto 16px}\n[data-pangea-model-onboarding] h2, :is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) h2 {margin:0;font-size:22px;line-height:1.4;font-weight:650;letter-spacing:-.35px}\n[data-pangea-model-onboarding] p {margin:8px 0 24px;color:var(--pangea-muted);font-size:14px;line-height:1.6}\n[data-pangea-model-onboarding] button, :is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button {\n  display:block; width:100%; min-height:39px; padding:0 15px; font:500 14px/1.5 var(--pangea-font);\n  border:0; border-radius:11px; color:var(--pangea-link); background:transparent; cursor:pointer\n}\n[data-pangea-model-onboarding] button:first-of-type,:is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button {background:var(--pangea-blue);color:#fff}\n[data-pangea-model-onboarding] button:first-of-type:hover,:is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button:not(:disabled):hover {background:var(--pangea-blue-hover)}\n[data-pangea-model-onboarding] button:last-of-type {margin-top:6px}\n[data-pangea-model-onboarding] button:last-of-type:hover {background:var(--pangea-blue-soft)}\n[data-pangea-model-onboarding] button:focus-visible,:is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button:focus-visible {outline:3px solid #198aff50;outline-offset:2px}\n:is(dialog,[role=dialog]):has([data-pangea-welcome-copy])::backdrop {background:#12233838}\n[data-pangea-welcome-copy] {text-align:left;line-height:1.7;color:var(--pangea-muted)}\n\n/* Let the empty provider list size itself to its content. Long lists scroll inside the dialog. */\n[data-pangea-model-settings-overlay]>[role=dialog]:has(.pangea-model-overlay-body [class$=\"_addActions\"]):not(:has(.pangea-model-overlay-state)){\n  width:min(760px,calc(100vw - 48px))!important;height:auto!important;max-height:calc(100vh - 48px)!important;\n  border-radius:18px!important;border-color:var(--pangea-hairline)!important;box-shadow:0 20px 80px #17203b24!important\n}\n.pangea-model-overlay-body>[class$=\"_section\"]{width:100%;max-width:none;box-sizing:border-box}\n.pangea-model-overlay-body [class$=\"_addButton\"]{\n  border:1px solid var(--pangea-hairline);border-radius:11px;background:var(--pangea-surface);color:var(--pangea-link);\n  box-shadow:var(--pangea-card-shadow);font-size:14px;font-weight:500\n}\n.pangea-model-overlay-body [class$=\"_addButton\"]:enabled:hover{background:var(--pangea-blue-soft);border-color:#0079f83d}\n.pangea-model-overlay-body [class$=\"_addButton\"]:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n.pangea-model-overlay-body>[class$=\"_section\"]:has(.pangea-model-create){gap:0}\n.pangea-model-overlay-body>[class$=\"_section\"]:has(.pangea-model-create)>:is([class$=\"_title\"],[class$=\"_intro\"]),\n.pangea-model-overlay-body [class$=\"_rows\"]:empty{display:none}\n.pangea-model-overlay-body [class$=\"_addCard\"]:has(.pangea-model-create){\n  border:1px solid var(--pangea-hairline);border-radius:16px;background:var(--pangea-canvas);padding:20px\n}\n\n/* Model settings loading and adapter failures use the same product dialog frame. */\n[data-pangea-model-settings-overlay]:has(.pangea-model-overlay-state){align-items:start!important;padding:72px 24px 28px!important;overflow:auto}\n[data-pangea-model-settings-overlay]:has(.pangea-model-overlay-state)>[role=presentation]{background:#111b2847!important;backdrop-filter:blur(2px)!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state){width:min(940px,calc(100vw - 48px))!important;height:auto!important;max-height:none!important;display:block!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#25292e;box-shadow:0 20px 80px #00000024!important;font-family:var(--pangea-font);font-synthesis:none}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header{padding:28px 28px 0!important;border:0!important;background:#fff!important;height:60px;box-sizing:border-box;position:relative;align-items:flex-start!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header strong{font-size:20px!important;font-weight:600;line-height:normal}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header:after{content:\"内部模型设置 · 本地自定义模型接口\";position:absolute;left:28px;top:63px;font-size:13px;color:var(--pangea-muted);line-height:1.8}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>div{padding:47.390625px 28px 28px!important;overflow:visible!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header>button{position:absolute;right:28px;top:42.1875px;width:30px!important;height:30px!important;line-height:30px!important;background:var(--pangea-subtle)!important;border-radius:5px!important;padding:6px!important;font-size:0!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header>button:before{content:\"\";display:block;width:18px;height:18px;background:center/18px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='m18 6-12 12M6 6l12 12'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-state{display:flex;flex-direction:column;min-height:0;color:#25292e;font-size:13px;line-height:1.8}\n.pangea-model-overlay-loading-label{display:flex;align-items:center;gap:12px;margin:0 0 22px;color:var(--pangea-muted);font-size:13px}\n.pangea-model-overlay-spinner{width:15px;height:15px;flex:none;border:1.5px solid #d8dcda;border-top-color:#25292e;border-radius:50%;animation:pangeaModelSpin .8s linear infinite}\n.pangea-model-overlay-skeleton{height:12px;border-radius:9px;background:#f1f2f0;margin-bottom:17px;animation:pangeaModelPulse 1s ease-in-out infinite alternate}\n.pangea-model-overlay-skeleton-large{height:40px;margin-top:6px}\n.pangea-model-overlay-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:auto;padding-top:18px;border-top:1px solid var(--pangea-line)}\n.pangea-model-overlay-actions button{min-height:36px;border:1px solid transparent;border-radius:9px;padding:7px 13px;background:transparent;color:#25292e;font:inherit;font-size:12px;cursor:pointer}\n.pangea-model-overlay-actions button.pangea-model-overlay-primary{border-color:var(--pangea-blue);background:var(--pangea-blue);color:#fff}\n.pangea-model-overlay-actions button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n.pangea-model-overlay-notice{display:grid;gap:4px;border-radius:9px;padding:13px 16px;background:#fbf3e4;color:#80500a}\n.pangea-model-overlay-notice strong{font-size:13px;font-weight:600}\n.pangea-model-overlay-notice p{margin:0;color:var(--pangea-muted);font-size:12px;line-height:1.8}\n.pangea-model-overlay-error{gap:0}\n.pangea-model-overlay-error .pangea-model-overlay-notice{position:relative;min-height:80px;box-sizing:border-box;padding-left:44px}\n.pangea-model-overlay-error .pangea-model-overlay-notice:before{content:\"\";position:absolute;left:16px;top:17px;width:16px;height:16px;background:center/16px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a26813' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 10v6m0-9v1'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-error .pangea-model-overlay-primary{display:inline-flex;align-items:center;gap:7px}\n.pangea-model-overlay-error .pangea-model-overlay-primary:before{content:\"\";width:15px;height:15px;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 11a8 8 0 1 0-2.5 6M20 4v7h-7'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-error .pangea-model-overlay-actions{margin-top:22px}\n.pangea-model-overlay-unavailable{min-height:365px;align-items:center;justify-content:center;text-align:center}\n.pangea-model-overlay-unavailable-icon{display:grid;width:52px;height:52px;place-items:center;border:1px solid var(--pangea-line);border-radius:14px;color:transparent;font-size:0;background:center/22px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2370767d' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 10 6 5h12l2 5v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8Z'/%3E%3Cpath d='M4 12h5l1.5 2h3L15 12h5'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-unavailable-icon,.pangea-model-overlay-unavailable h2,.pangea-model-overlay-unavailable>p{transform:translateY(67px)}\n.pangea-model-overlay-unavailable h2{margin:17px 0 8px;font-size:20px;line-height:1.5}\n.pangea-model-overlay-unavailable>p{margin:0;color:var(--pangea-muted);font-size:13px;line-height:1.8}\n.pangea-model-overlay-unavailable .pangea-model-overlay-actions{width:100%;margin-top:auto}\n.pangea-model-conflict-message{display:grid;gap:8px;color:#25292e;font-size:13px;line-height:1.7}\n.pangea-model-conflict-message strong{font-size:14px;font-weight:600}\n.pangea-model-conflict-message p{margin:0;color:var(--pangea-muted)}\n.pangea-model-conflict-state{gap:18px}\n.pangea-model-conflict-state .pangea-model-conflict-notice{min-height:80px;box-sizing:border-box}\n.pangea-model-conflict-state .pangea-model-provider-summary{margin:0}\n.pangea-model-conflict-state .pangea-model-overlay-actions{margin-top:4px}\n.pangea-model-readonly-view{gap:18px}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view){display:flex;flex-direction:column}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-readonly-view{display:contents}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-readonly-notice{order:-1;margin-bottom:18px}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-provider-summary{margin-bottom:26px}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-overlay-actions{margin-top:28px}\n.pangea-model-readonly-notice{background:#edf4fa;color:#315d87}\n.pangea-model-readonly-notice p{color:#697783}\n.pangea-model-readonly-fields{display:grid;grid-template-columns:122px minmax(0,1fr);row-gap:11px;margin:2px 0 0;font-size:13px;line-height:1.8}\n.pangea-model-readonly-fields dt{color:var(--pangea-muted)}\n.pangea-model-readonly-fields dd{margin:0;color:#25292e;white-space:pre-line;overflow-wrap:anywhere}\n.pangea-model-readonly-view .pangea-model-overlay-actions{margin-top:auto}\n.pangea-model-key-locked-view{gap:0}\n.pangea-model-key-locked-field{display:grid;gap:6px}\n.pangea-model-key-locked-field label{font-weight:600}\n.pangea-model-key-locked-field input{box-sizing:border-box;width:100%;height:41px;border:1px solid #dce0dd;border-radius:9px;background:#fff;padding:9px 12px;color:var(--pangea-muted);font:13px var(--pangea-font)}\n.pangea-model-key-locked-field small{color:var(--pangea-muted);font-size:12px}\n.pangea-model-key-locked-copy{margin:14px 0 18px;color:var(--pangea-muted)}\n.pangea-model-key-locked-action{border-top:1px solid var(--pangea-line);border-bottom:1px solid var(--pangea-line);padding:18px 0}\n.pangea-model-key-locked-action button{min-height:36px;border:1px solid #dce0dd;border-radius:9px;background:#fff;padding:7px 13px;color:#25292e;font:12px var(--pangea-font);cursor:pointer}\n.pangea-model-key-locked-action button:before{content:\"☷\";margin-right:8px}\n.pangea-model-key-locked-view .pangea-model-overlay-actions{margin-top:0}\n@keyframes pangeaModelSpin{to{transform:rotate(360deg)}}\n@keyframes pangeaModelPulse{to{opacity:.45}}\n@media(prefers-reduced-motion:reduce){.pangea-model-overlay-spinner,.pangea-model-overlay-skeleton{animation:none}}\n\n/* ProviderEditor reached from “编辑模型目录” uses the approved model-access frame. */\n.pangea-model-provider-edit{gap:0!important;color:#25292e;font-size:13px;line-height:1.8}\n.pangea-model-provider-summary{display:flex;align-items:center;justify-content:space-between;gap:20px;border:1px solid var(--pangea-line);border-radius:8px;background:var(--pangea-subtle);padding:17px 19px;margin:0 0 20px}\n.pangea-model-provider-identity{display:flex;align-items:center;gap:12px;min-width:0}\n.pangea-model-provider-mark{display:grid;place-items:center;flex:none;width:42px;height:42px;border:1px solid var(--pangea-line);border-radius:11px;background:var(--pangea-subtle);color:var(--pangea-muted);font-size:18px;font-weight:650}\n.pangea-model-provider-identity strong{display:block;font-size:15px;font-weight:600;line-height:normal}\n.pangea-model-provider-identity p{margin:6px 0 0;color:var(--pangea-muted);font:11px/1.8 Consolas,monospace}\n.pangea-model-provider-status{flex:none;border-radius:4px;padding:3px 8px;background:var(--pangea-subtle);color:var(--pangea-muted);font-size:12px;line-height:1.5}\n.pangea-model-provider-status.is-configured{background:#eaf5ee;color:#20765a}\n.pangea-model-provider-edit>div[class*=\"_editor\"]{gap:0!important;padding:0!important;border-radius:0!important;background:transparent!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorHeader\"]{display:none!important}\n.pangea-model-provider-edit div[class*=\"_field\"]{gap:6px!important}\n.pangea-model-provider-edit span[class*=\"_fieldLabel\"]{color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:1.6!important}\n.pangea-model-provider-edit input[type=\"password\"]{box-sizing:border-box!important;width:100%!important;height:41px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#25292e!important;padding:9px 12px!important;font:14px/21px var(--pangea-font)!important;opacity:1!important}\n.pangea-model-provider-edit input[type=\"password\"]::placeholder{color:var(--pangea-muted)!important;opacity:1!important}\n.pangea-model-provider-edit input[type=\"password\"]:focus{border-color:var(--pangea-blue)!important;box-shadow:0 0 0 2px #0079f822!important;outline:0!important}\n.pangea-model-key-hint{margin:2px 0 0;color:var(--pangea-muted);font-size:12px;line-height:1.75}\n.pangea-model-key-status{display:flex;align-items:center;gap:7px;margin-top:2px;color:#2e7b5e;font-size:12px;line-height:1.7}\n.pangea-model-key-status:before{content:\"✓\";font-size:14px}\n.pangea-model-provider-edit details[class*=\"_customized\"]{border-top:1px solid var(--pangea-line)!important;border-bottom:1px solid var(--pangea-line)!important;margin-top:18px!important;padding:18px 0!important}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]{display:flex!important;align-items:center!important;gap:12px!important;width:100%!important;margin:0!important;padding:0!important;color:#25292e!important;font-size:13px!important;line-height:1.6!important}\n.pangea-model-provider-edit .pangea-model-customized-copy{display:flex;flex:1;flex-direction:column;gap:10px;min-width:0}\n.pangea-model-provider-edit .pangea-model-customized-copy strong{font-size:12px;font-weight:700;line-height:normal}\n.pangea-model-provider-edit .pangea-model-customized-copy small{color:var(--pangea-muted);font-size:13px;line-height:1.8}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]:after{content:\"展开\";display:inline-flex;align-items:center;justify-content:center;min-width:43px;height:36px;border:1px solid var(--pangea-line);border-radius:9px;background:#fff;padding:0 11px;color:#25292e;font-size:12px;line-height:normal}\n.pangea-model-provider-edit details[open]>summary[class*=\"_customizedSummary\"]:after{content:\"收起\"}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"]{min-height:55px;align-items:center!important;gap:10px!important;border-top:1px solid var(--pangea-line)!important;margin-top:18px!important;padding-top:18px!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button{min-height:36px!important;border-radius:9px!important;padding:7px 13px!important;font:12px/normal var(--pangea-font)!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:first-child{border-color:transparent!important;background:transparent!important;color:#25292e!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:last-child{border-color:var(--pangea-blue)!important;background:var(--pangea-blue)!important;color:#fff!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:focus-visible{outline:2px solid var(--pangea-blue)!important;outline-offset:2px!important}\n.pangea-model-provider-edit .pangea-model-key-status{gap:8px!important;margin:4px 0 0!important;color:#20765a!important;line-height:normal!important}\n.pangea-model-provider-edit .pangea-model-key-status:before{content:\"\";display:block;flex:none;width:17px;height:17px;background:center/17px 17px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2320765a' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z'/%3E%3Cpath d='m9 12 2 2 4-4'/%3E%3C/svg%3E\")}\n.pangea-model-provider-edit details[class*=\"_customized\"]{padding:18px 0 21px!important}\n.pangea-model-provider-edit details:not([open])[class*=\"_customized\"]{position:relative!important;border-bottom:1px solid transparent!important}\n.pangea-model-provider-edit details:not([open])[class*=\"_customized\"]:after{content:\"\";position:absolute;left:0;right:0;bottom:-2px;height:1px;background:var(--pangea-line);pointer-events:none}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]:before{display:none!important}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]:after{content:\"展开\";background:#fff url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\") no-repeat 13px center;background-size:15px 15px;padding:0 11px 0 33px;width:74px;height:36px;min-width:74px;flex:none;box-sizing:border-box}\n.pangea-model-provider-edit details[open]>summary[class*=\"_customizedSummary\"]:after{content:\"收起\";background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m18 15-6-6-6 6'/%3E%3C/svg%3E\")}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"]{min-height:36px!important;border-top:0!important;margin-top:0!important;padding-top:19px!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:last-child{min-width:74px!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:7px!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:last-child:before{content:\"\";display:block;flex:none;width:15px;height:15px;background:center/15px 15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23fff' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E\")}\n\n.pangea-settings-workspace .table-wrap{overflow:auto;border-radius:10px}\n.pangea-settings-workspace table{width:100%;border-collapse:collapse;text-align:left;font-size:13px}\n.pangea-settings-workspace thead{background:var(--soft);color:var(--muted)}\n.pangea-settings-workspace th{font-size:12px;font-weight:500}\n.pangea-settings-workspace td,.pangea-settings-workspace th{padding:14px 13px;border-bottom:1px solid var(--line);vertical-align:top;line-height:1.8}\n.pangea-settings-workspace tbody tr:last-child td{border-bottom:0}\n.pangea-settings-workspace td .btn{min-height:29px;padding:4px 9px}\n.pangea-settings-workspace td .link{text-align:left;line-height:1.7}\n\n/* Nested native model dialogs must remain above their product host. */\nbody:has([data-pangea-model-settings-overlay]) > [role=\"presentation\"]:has(> [role=\"dialog\"]){z-index:20001}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]>[role=\"presentation\"]{background:transparent!important;backdrop-filter:none!important}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]{place-items:start center!important;padding:72px 24px 28px!important;overflow:auto}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]>[role=\"dialog\"]{width:min(940px,calc(100vw - 48px))!important;height:min(800px,calc(100vh - 48px))!important}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]>[role=\"dialog\"][aria-hidden=\"true\"]{visibility:hidden!important;pointer-events:none!important}\n\n[data-pangea-model-settings-overlay]:has(.pangea-model-create){position:fixed!important;inset:0!important;display:block!important;box-sizing:border-box!important;width:auto!important;height:auto!important;padding:24px!important;overflow:auto!important}\n[data-pangea-model-settings-overlay]:has(.pangea-model-create)>[role=presentation]{position:fixed!important;inset:0!important;background:#111b2847!important;backdrop-filter:blur(2px)!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create){margin-inline:auto;width:min(940px,calc(100vw - 48px))!important;height:auto!important;max-height:none!important;display:block!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#25292e;box-shadow:0 20px 80px #00000024!important;font-family:var(--pangea-font);font-synthesis:none}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header{padding:28px 28px 0!important;border:0!important;background:white!important;height:60px;box-sizing:border-box;position:relative;align-items:flex-start!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header strong{font-size:20px!important;font-weight:600;line-height:normal}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header:after{content:\"内部模型设置 · 本地自定义模型接口\";position:absolute;left:28px;top:63px;font-size:13px;color:var(--pangea-muted);line-height:1.8}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>div{padding:47.390625px 28px 28px!important;overflow:visible!important}\n.pangea-model-create{font-size:13px;line-height:1.7}.pangea-model-create *{box-sizing:border-box}.pangea-model-create p{margin:0}\n.pangea-model-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start}\n.pangea-model-field{display:flex;flex-direction:column;gap:8px;min-width:0;font-size:13px;font-weight:600;line-height:normal}\n.pangea-model-field input,.pangea-model-field select{font:inherit;font-size:14px;line-height:21px;font-weight:400;background:#fff;color:#25292e;border:1px solid var(--pangea-line);border-radius:9px;padding:9px 12px;width:100%;height:41px;outline:none}\n.pangea-model-field input:focus,.pangea-model-field select:focus{border-color:var(--pangea-blue);box-shadow:0 0 0 2px #0079f822}\n.pangea-model-field input[aria-invalid=true]{border-color:#d5898b;background:#fffafa}\n.pangea-model-field small{font-size:12px;line-height:1.75;font-weight:400;color:var(--pangea-muted);margin-top:0}\n.pangea-model-validation-alert{display:flex;align-items:flex-start;gap:10px;margin:18px 0!important;padding:15px 17px;border-radius:10px;background:var(--pangea-red-soft,#fbefef);color:var(--pangea-red,#b62836)}\n.pangea-model-validation-icon{display:grid;place-items:center;flex:none;width:16px;height:16px;margin-top:2px;border:1.5px solid currentColor;border-radius:50%;font-size:12px;font-weight:650;line-height:1}\n.pangea-model-validation-copy strong{font-size:13px;line-height:1.7}\n.pangea-model-validation-copy p{margin:4px 0 0;font-size:12px;line-height:1.8;color:var(--pangea-muted)}\n.pangea-model-key{margin-top:20px}.pangea-model-catalog{position:relative;margin-top:18px;padding-top:18px;border-top:1px solid var(--pangea-line)}\n.pangea-model-add{position:absolute;right:0;top:18px;background:transparent;border:0;padding:9px 12px;font:inherit;font-size:12px;color:inherit;cursor:pointer}\n.pangea-model-note{font-size:13px;color:var(--pangea-muted);line-height:1.8;margin-top:12px!important}\n.pangea-model-error{color:#ad4649;font-size:12px;margin-top:12px!important}\n.pangea-model-footer{margin-top:22px;padding-top:18px;border-top:1px solid var(--pangea-line);display:flex;justify-content:flex-end}\n.pangea-model-footer button{font:inherit;font-size:12px;border-radius:9px;padding:9px 14px;min-height:36px;cursor:pointer}\n.pangea-model-footer button:last-child{background:var(--pangea-blue);color:white;border:1px solid var(--pangea-blue)}\n.pangea-model-create button:disabled,.pangea-model-create input:disabled,.pangea-model-create select:disabled{opacity:.5;cursor:default}\n.pangea-model-key-retry{font-size:13px;line-height:1.7}\n.pangea-model-key-warning{display:flex;align-items:flex-start;gap:11px;min-height:80px;box-sizing:border-box;margin:0 0 18px;padding:16px 17px;border-radius:10px;background:#fcf5e8;color:#95610c}\n.pangea-model-key-warning .pangea-model-validation-icon{margin-top:1px}\n.pangea-model-key-warning strong{font-size:13px;line-height:1.7}\n.pangea-model-key-warning p{margin:3px 0 0;font-size:12px;line-height:1.8;color:#72767a}\n.pangea-model-key-retry .pangea-model-grid{gap:18px}\n.pangea-model-key-retry .pangea-model-field input:disabled{opacity:1;color:#25292e;background:#fff;cursor:default}\n.pangea-model-key-retry .pangea-model-key{margin-top:20px}\n.pangea-model-key-retry .pangea-model-footer{margin-top:22px;padding-top:18px}\n.pangea-model-key-retry .pangea-model-footer button{min-height:36px}\n.pangea-model-catalog>section{border:0!important;padding:0!important;margin:0!important;gap:0!important}\n.pangea-model-catalog>section>div:first-child{display:flex;justify-content:space-between;align-items:center;height:36px;margin-bottom:15px;padding-right:calc(50% - 40px)}\n.pangea-model-catalog>section>div:first-child>div>span:first-child{font-size:13px;font-weight:600;color:#25292e}\n.pangea-model-catalog>section>div:first-child>button{border:1px solid var(--pangea-line)!important;border-radius:9px;padding:9px 14px!important;height:36px;white-space:nowrap;font-size:12px;color:#25292e;background:#fff}\n.pangea-model-catalog>section>label:has(input[type=search]){display:none}\n.pangea-model-table-head{display:grid;grid-template-columns:calc(35.2838% + 7.05676px) calc(35.2838% + 7.05676px) minmax(0,1fr);background:var(--pangea-subtle);border-radius:10px 7px 0 0;padding:11px 10px;font-size:12px;font-weight:500;line-height:21.6px;color:var(--pangea-muted);border-bottom:.5px solid var(--pangea-line)}\n.pangea-model-entry{border-bottom:1px solid var(--pangea-line);margin:0}.pangea-model-entry:last-of-type{border-bottom:0}\n.pangea-model-row{display:grid;grid-template-columns:minmax(0,calc(35.2838% - 12.94324px)) minmax(0,calc(35.2838% - 12.94324px)) minmax(0,calc(14.6294% - 17.07412px)) minmax(0,1fr);gap:20px;align-items:start;padding:11px 10px}\n.pangea-model-row>input{height:41px!important;min-height:41px!important;border:1px solid var(--pangea-line)!important;border-radius:9px!important;padding:9px 12px!important;font-family:inherit!important;font-size:14px!important;line-height:21px!important;color:#25292e!important;background:#fff!important}\n.pangea-model-input-type{font-size:13px;color:#25292e;white-space:nowrap}\n.pangea-model-row>button{display:flex;gap:8px;align-items:center;width:auto!important;height:36px!important;min-width:0!important;font-size:12px;color:#25292e!important;border:0;background:none;white-space:nowrap}\n.pangea-model-row>button>svg{width:15px;height:15px}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header>button{position:absolute;right:28px;top:42.1875px;width:30px!important;height:30px!important;line-height:30px!important;background:var(--pangea-subtle)!important;border-radius:5px!important;padding:6px!important;font-size:0!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header>button:before{content:\"\";display:block;width:18px;height:18px;background:center/18px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='m18 6-12 12M6 6l12 12'/%3E%3C/svg%3E\")}\n.pangea-model-catalog>section>div:first-child>button{display:flex;align-items:center;gap:7px;width:122px;line-height:normal!important;padding:7px 13px!important}\n.pangea-model-catalog>section>div:first-child>button:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='8'/%3E%3Cpath d='m21 21-4.3-4.3'/%3E%3C/svg%3E\")}\n.pangea-model-catalog>section>div:first-child>div>span:first-child{font-size:14px}\n.pangea-model-add{width:98px;height:36px;padding:7px 13px;font-size:12px;line-height:normal}\n.pangea-model-add{display:flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap}\n.pangea-model-add:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='M12 5v14M5 12h14'/%3E%3C/svg%3E\")}\n.pangea-model-row>button{height:31.6px!important;padding:4px 9px;font-size:12px;line-height:21.6px;gap:7px;width:66px!important}\n.pangea-model-row>button>svg{display:none}\n.pangea-model-row>button:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4'/%3E%3C/svg%3E\")}\n.pangea-model-footer>div{gap:10px!important}\n.pangea-model-footer button{padding:7px 13px;line-height:normal;font-weight:400!important;height:36px}\n.pangea-model-footer button:first-child{width:52px;background:transparent;border:1px solid transparent}\n.pangea-model-footer button:last-child{width:98px;display:flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap}\n.pangea-model-footer button:last-child:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='M12 5v14M5 12h14'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .empty{text-align:center;padding:67px 28px}\n.pangea-settings-workspace .empty .empty-icon{width:52px;height:52px;border:1px solid var(--line);border-radius:14px;display:grid;place-items:center;background:var(--panel);color:var(--muted);margin:0 auto 20px}\n.pangea-settings-workspace .empty .empty-icon svg{width:24px;height:24px}\n.pangea-settings-workspace .empty h2{font-size:20px;line-height:normal}\n.pangea-settings-workspace .empty p{font-size:13px;line-height:1.9;color:var(--muted);max-width:450px;margin:12px auto 21px}\n\n/* The expanded provider editor follows the fixed advanced-settings frame. */\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay{display:block!important;box-sizing:border-box!important;overflow:auto!important;padding:72px 24px 28px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=presentation]{background:#111b2847!important;backdrop-filter:blur(2px)!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog{display:flex!important;flex-direction:column!important;box-sizing:border-box!important;width:min(940px,calc(100vw - 48px))!important;height:min(800px,calc(100vh - 100px))!important;max-height:none!important;margin:0 auto!important;overflow:hidden!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#25292e!important;box-shadow:0 20px 80px #00000024!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header{position:relative!important;display:block!important;flex:0 0 104px!important;height:104px!important;box-sizing:border-box!important;padding:28px!important;border:0!important;background:#fff!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header strong{font-size:20px!important;font-weight:600!important;line-height:28px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header:after{content:\"内部模型设置 · 本地自定义模型接口\";position:absolute;left:28px;top:63px;color:var(--pangea-muted);font-size:13px;line-height:20px}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;padding:6px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#25292e!important;font-size:0!important;line-height:30px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header>button:before{content:\"\";display:block;width:18px;height:18px;background:center/18px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='m18 6-12 12M6 6l12 12'/%3E%3C/svg%3E\")}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>.pangea-model-advanced-content{display:flex!important;flex:1 1 auto!important;flex-direction:column!important;min-height:0!important;overflow:auto!important;box-sizing:border-box!important;padding:5px 28px 0!important;background:#fff!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-provider-summary{display:none!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-provider-edit{display:flex!important;flex:1 1 auto!important;flex-direction:column!important;min-height:0!important;margin:0!important;padding:0!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded{display:grid!important;flex:1 1 auto!important;grid-template-columns:minmax(0,1fr)!important;grid-template-rows:minmax(0,1fr) 83px!important;grid-template-areas:\"details\" \"footer\"!important;align-content:stretch!important;align-items:stretch!important;box-sizing:border-box!important;width:100%!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:#fff!important;color:#25292e!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_editorHeader{display:none!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_customized{display:block!important;grid-area:details!important;min-width:0!important;min-height:0!important;height:100%!important;margin:0!important;border:0!important;padding:0!important;overflow:hidden!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_customized>.zGbnIq_customizedSummary{display:none!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_customized>.zGbnIq_customizedBody{display:grid!important;grid-template-columns:minmax(0,1fr) minmax(0,1fr)!important;grid-template-rows:auto auto auto minmax(0,1fr)!important;grid-template-areas:\"provider-id name\" \"endpoint protocol\" \"credential credential\" \"catalog catalog\"!important;align-content:stretch!important;align-items:start!important;column-gap:18px!important;row-gap:18px!important;box-sizing:border-box!important;width:100%!important;height:100%!important;min-height:0!important;padding:0!important;overflow:auto!important}\n.pangea-model-advanced-field{display:flex!important;min-width:0!important;flex-direction:column!important;gap:8px!important;color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-advanced-provider-id{grid-area:provider-id!important}\n.pangea-model-advanced-name{grid-area:name!important}\n.pangea-model-advanced-endpoint{grid-area:endpoint!important}\n.pangea-model-advanced-protocol{grid-area:protocol!important}\n.pangea-model-advanced-field>span{color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-advanced-field>input,.pangea-model-advanced-field>select{width:100%!important;height:41px!important;min-height:41px!important;box-sizing:border-box!important;padding:9px 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#25292e!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:21px!important}\n.pangea-model-advanced-field>select{max-width:none!important}\n.pangea-model-advanced-field>input[readonly]{background:#f7f8f6!important;color:#4d5358!important}\n.pangea-model-advanced-field>small,.dshProviderEditorExpanded>.zGbnIq_field>small{margin:0!important;color:var(--pangea-muted)!important;font-size:12px!important;font-weight:400!important;line-height:19px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field{grid-area:credential!important;min-width:0!important;gap:8px!important;color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field>span{color:#25292e!important;font-size:13px!important;line-height:17px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field input{width:100%!important;height:41px!important;min-height:41px!important;box-sizing:border-box!important;padding:9px 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#25292e!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:21px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field .pangea-model-key-status{display:none!important}\n.pangea-model-advanced-catalog{grid-area:catalog!important;display:flex!important;min-width:0!important;min-height:0!important;flex-direction:column!important;gap:0!important;margin:0!important;padding:18px 0 0!important;border:0!important;border-top:1px solid var(--pangea-line)!important;color:#25292e!important}\n.pangea-model-advanced-list-head{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px;margin-bottom:15px}\n.pangea-model-advanced-list-head:has(.pangea-model-list-actions-menu){margin-bottom:96px}\n.pangea-model-advanced-list-title{display:flex;min-width:0;flex-direction:column;gap:2px}\n.pangea-model-advanced-list-title>span:first-child{color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:19px!important}\n.pangea-model-advanced-list-title>span:nth-child(2){display:none!important}\n.pangea-model-advanced-note{flex:none;margin:12px 0 0!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:20px!important}\n.pangea-model-query-trigger,.pangea-model-add-row{display:flex!important;height:36px!important;min-height:36px!important;align-items:center!important;justify-content:center!important;gap:7px!important;box-sizing:border-box!important;padding:7px 13px!important;border:1px solid var(--pangea-line)!important;border-radius:9px!important;background:#fff!important;color:#25292e!important;font:inherit!important;font-size:12px!important;line-height:normal!important;white-space:nowrap!important;cursor:pointer}\n.pangea-model-query-trigger:hover:not(:disabled),.pangea-model-add-row:hover:not(:disabled){background:#f7f8f6!important}\n.pangea-model-query-trigger svg,.pangea-model-add-row svg{flex:none}\n.pangea-model-add-row{border-color:transparent!important}\n.pangea-model-list-actions{position:absolute;top:2px;left:72px;display:grid;grid-template-columns:minmax(32px,auto);grid-template-rows:36px auto;min-width:32px;align-self:start;justify-items:start}\n.pangea-model-list-actions-trigger{display:grid!important;width:32px!important;height:32px!important;place-items:center!important;padding:0!important;border:0!important;border-radius:5px!important;background:transparent!important;color:var(--pangea-muted)!important;opacity:0;cursor:pointer}\n.pangea-model-list-actions:hover .pangea-model-list-actions-trigger,.pangea-model-list-actions-trigger:focus-visible{opacity:1}\n.pangea-model-list-actions-trigger:focus-visible,.pangea-model-list-actions-menu button:focus-visible{outline:2px solid var(--pangea-blue)!important;outline-offset:2px!important}\n.pangea-model-list-actions-menu{position:relative;z-index:2;grid-column:1;grid-row:2;display:grid;min-width:210px;gap:2px;padding:5px;border:1px solid var(--pangea-line);border-radius:10px;background:#fff;box-shadow:0 8px 22px #00000014}\n.pangea-model-list-actions-menu button{display:flex;min-height:34px;align-items:center;padding:6px 10px;border:0;border-radius:4px;background:transparent;color:#25292e;text-align:left;font:inherit;font-size:12px;cursor:pointer}\n.pangea-model-list-actions-menu button:hover:not(:disabled){background:var(--pangea-subtle)}\n.pangea-model-advanced-catalog>.dshModelCatalogSearch{height:36px;margin:0 0 12px}\n.pangea-model-advanced-catalog .pangea-model-table-head{flex:none}\n.pangea-model-advanced-catalog .pangea-model-entry{flex:none}\n.dshProviderEditorExpanded .pangea-model-advanced-footer{grid-area:footer!important;position:static!important;bottom:auto!important;align-self:stretch!important;box-sizing:border-box!important;width:100%!important;height:83px!important;margin:0!important;padding:18px 0 28px!important;border:0!important;border-top:1px solid var(--pangea-line)!important;background:#fff!important;box-shadow:none!important}\n.dshProviderEditorExpanded .pangea-model-advanced-footer:before{display:none!important}\n.dshProviderEditorExpanded .pangea-model-advanced-footer .zGbnIq_editorActions{display:flex!important;gap:10px!important;margin-left:auto!important}\n.dshProviderEditorExpanded .pangea-model-advanced-footer .zGbnIq_editorActions button{min-width:74px!important;height:36px!important;border-radius:9px!important;font-family:inherit!important;font-size:12px!important}\n@media (hover:none){.pangea-model-list-actions-trigger{opacity:1}}\n@media (max-height:820px){[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog{height:calc(100vh - 100px)!important}.pangea-model-advanced-content{overflow:auto!important}}\n\n/* Per-model capacity editor: native draft controls in the approved product layout. */\n[role=\"dialog\"].pangea-model-capacity-modal{position:fixed!important;left:50%!important;top:72px!important;transform:translateX(-50%)!important;margin:0!important;padding:0!important;width:min(940px,calc(100vw - 48px))!important;height:465px!important;max-width:none!important;max-height:none!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;overflow:visible!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#25292e!important;box-shadow:0 20px 80px #00000024!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]{display:flex!important;flex:1 1 auto!important;min-height:0!important;flex-direction:column!important;width:100%!important;max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]{position:relative!important;display:block!important;flex:0 0 88px!important;height:88px!important;box-sizing:border-box!important;padding:28px 28px 0!important;border:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-capacity-modal h2{margin:0!important;color:#25292e!important;font-size:20px!important;font-weight:600!important;line-height:28px!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]:after{content:\"内部模型设置 · 本地自定义模型接口\";display:block;margin-top:9px;color:var(--pangea-muted);font-size:13px;line-height:20px}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;min-width:30px!important;padding:7px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#25292e!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]>button svg{width:16px!important;height:16px!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_body\"]{display:block!important;flex:1 1 auto!important;min-height:0!important;box-sizing:border-box!important;margin:0!important;overflow:visible!important;padding:19.390625px 28px 0!important;background:transparent!important}\n.pangea-model-capacity-dialog{position:relative;width:100%;height:100%;box-sizing:border-box;color:#25292e;font-size:13px;line-height:1.7}\n.pangea-model-capacity-heading{display:flex;align-items:flex-start;justify-content:space-between;height:48px}\n.pangea-model-capacity-heading>div{display:flex;flex-direction:column;gap:4px;min-width:0}\n.pangea-model-capacity-heading strong{color:#25292e;font-size:16px;font-weight:600;line-height:22px}\n.pangea-model-capacity-heading>div>span{color:var(--pangea-muted);font:12px/18px Consolas,\"Courier New\",monospace}\n.pangea-model-capacity-badge{margin-top:8px;padding:3px 8px;border-radius:4px;background:var(--pangea-subtle);color:var(--pangea-muted);font-size:12px;line-height:18px;white-space:nowrap}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]{position:relative;display:grid!important;grid-template-columns:minmax(0,1fr) minmax(0,1fr)!important;grid-template-areas:\"context max\" \"image image\"!important;align-items:start!important;column-gap:20px!important;row-gap:37px!important;margin:14.390625px 0 0!important;padding:0!important;border:0!important}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]:before{position:absolute;top:111.25px;right:0;left:0;height:1px;background:var(--pangea-line);content:\"\"}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]>label[class*=\"_modelField\"]:has(input[aria-label^=\"上下文窗口\"]){grid-area:context!important}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]>label[class*=\"_modelField\"]:has(input[aria-label^=\"最大输出\"]){grid-area:max!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"]{display:flex!important;min-width:0!important;flex-direction:column!important;gap:8px!important;color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"] .zGbnIq_modelFieldLabel{color:#25292e!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"] input{width:100%!important;height:41px!important;min-height:41px!important;box-sizing:border-box!important;padding:9px 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#25292e!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:21px!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"] input:focus{border-color:var(--pangea-blue)!important;box-shadow:0 0 0 2px #0079f822!important;outline:0!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"]:has(input[aria-label^=\"上下文窗口\"]):after{content:\"支持正整数或 K / M 后缀。\";color:var(--pangea-muted);font-size:12px;font-weight:400;line-height:19.25px}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]>label.dshModelModalityToggle{grid-area:image!important;display:flex!important;align-items:flex-start!important;gap:9px!important;min-height:60px!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;color:#25292e!important;line-height:23.4px!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle input{align-self:flex-start;width:15px!important;height:15px!important;min-width:15px!important;min-height:15px!important;margin:4px 0 0!important;accent-color:var(--pangea-red,#b62836)!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle .dshModelModalityCopy{display:flex!important;flex-direction:column!important;gap:11px!important;color:#25292e!important;font-size:13px!important;line-height:23.4px!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle .dshModelModalityTitle{color:#25292e!important;font-size:13px!important;font-weight:400!important;line-height:23.4px!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle .dshModelModalityHint{margin-left:-24px!important;color:var(--pangea-muted)!important;font-size:12px!important;font-weight:400!important;line-height:23.4px!important}\n.pangea-model-row{position:relative}\n.pangea-model-row>button:not(.pangea-model-remove){justify-self:end}\n.pangea-model-row>button.pangea-model-remove{position:absolute!important;top:13px!important;right:84px!important;display:grid!important;width:28px!important;height:28px!important;min-width:28px!important;place-items:center!important;padding:6px!important;border:1px solid var(--pangea-line)!important;border-radius:5px!important;background:#fff!important;color:var(--pangea-muted)!important;opacity:0;pointer-events:none;transition:opacity .12s ease}\n.pangea-model-row:hover>button.pangea-model-remove,.pangea-model-row:focus-within>button.pangea-model-remove{opacity:1;pointer-events:auto}\n.pangea-model-row>button.pangea-model-remove:focus-visible{outline:2px solid var(--pangea-blue)!important;outline-offset:2px}\n.pangea-model-row>button.pangea-model-remove svg{width:15px;height:15px}\n.pangea-capacity-error{position:absolute;right:0;bottom:2px;left:0;margin:0;color:#ad4649;font-size:12px;line-height:16px}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_footer\"]{position:relative!important;display:flex!important;flex:0 0 85px!important;align-items:flex-end!important;justify-content:flex-end!important;box-sizing:border-box!important;margin:0 28px!important;padding:18px 0 28px!important;border-top:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_footer\"]:before{position:absolute;top:2px;right:0;left:0;height:1px;background:var(--pangea-line);content:\"\"}\n[role=\"dialog\"].pangea-model-capacity-modal .pangea-capacity-done{display:flex!important;width:74px!important;height:36px!important;align-items:center!important;justify-content:center!important;gap:7px!important;box-sizing:border-box!important;padding:7px 12px!important;border:1px solid var(--pangea-blue)!important;border-radius:9px!important;background:var(--pangea-blue)!important;color:#fff!important;font-family:inherit!important;font-size:12px!important;font-weight:400!important;line-height:20px!important;white-space:nowrap!important}\n[role=\"dialog\"].pangea-model-capacity-modal .pangea-capacity-done:before{width:15px;height:15px;flex:none;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 12 4 4L19 6'/%3E%3C/svg%3E\");content:\"\"}\n\n/* Model discovery states stay attached to the current provider draft. */\n.pangea-model-candidate-toolbar{display:grid;gap:8px;margin-bottom:8px}\n.pangea-model-candidate-count{color:var(--pangea-muted);font-size:12px;text-align:right}\n.pangea-model-candidate-status{flex:none;border:1px solid var(--pangea-line);border-radius:4px;padding:1px 6px;color:var(--pangea-muted);font-size:12px;line-height:18px}\n.pangea-model-query-state-dialog{position:fixed!important;left:50%!important;top:72px!important;transform:translateX(-50%)!important;margin:0!important;padding:0!important;width:min(940px,calc(100vw - 48px))!important;height:540px!important;max-width:none!important;max-height:calc(100vh - 96px)!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;overflow:visible!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#25292e!important;box-shadow:0 20px 80px #00000024!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]{position:relative!important;display:flex!important;flex:1 1 auto!important;min-height:0!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;width:100%!important;max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;background:transparent!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]{position:relative!important;display:block!important;flex:0 0 88px!important;height:88px!important;box-sizing:border-box!important;padding:28px 28px 0!important;border:0!important;background:transparent!important}\n.pangea-model-query-state-dialog h2{margin:0!important;color:#25292e!important;font-size:20px!important;font-weight:600!important;line-height:28px!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>p[class*=\"_description\"]{position:absolute!important;top:63px!important;left:28px!important;width:auto!important;height:23.4px!important;box-sizing:border-box!important;margin:0!important;padding:0!important;color:var(--pangea-muted)!important;font-size:13px!important;line-height:23.4px!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;min-width:30px!important;padding:7px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#25292e!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button svg{width:16px!important;height:16px!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_body\"]{display:block!important;flex:1 1 auto!important;min-height:0!important;box-sizing:border-box!important;margin:0!important;overflow:visible!important;padding:0 28px!important;background:transparent!important}\n.pangea-model-query-state-dialog> :is(div,footer)[class*=\"_footer\"]{display:flex!important;flex:0 0 84px!important;align-items:center!important;justify-content:flex-end!important;gap:10px!important;box-sizing:border-box!important;margin:0 28px!important;padding:19px 0 28px!important;border-top:1px solid var(--pangea-line)!important;background:transparent!important}\n.pangea-model-query-empty{display:flex;height:100%;min-height:0;box-sizing:border-box;flex-direction:column;align-items:center;justify-content:center;padding:0 28px;color:#25292e;text-align:center;font-size:13px;line-height:1.9}\n.pangea-model-query-empty-icon{display:grid;width:52px;height:52px;flex:none;place-items:center;margin:0 auto 20px;border:1px solid var(--pangea-line);border-radius:14px;background:#fff;color:var(--pangea-muted)}\n.pangea-model-query-empty-icon svg{width:24px;height:24px}\n.pangea-model-query-empty>strong{color:#25292e;font-size:20px;font-weight:600;line-height:30px}\n.pangea-model-query-empty>p{max-width:450px;margin:8px auto 0;color:var(--pangea-muted);font-size:13px;line-height:24px}\n.pangea-model-query-empty-actions{display:flex;justify-content:center;margin-top:20px}\n.pangea-model-query-empty-actions svg{width:15px;height:15px;flex:none}\n.pangea-model-query-error{display:grid;gap:14px;color:#25292e;font-size:13px;line-height:1.7}\n.pangea-model-query-error>strong{font-size:16px;font-weight:600;line-height:24px}\n.pangea-model-query-error>p{margin:0;color:var(--pangea-muted)}\n.pangea-model-query-error[role=alert]>p:first-of-type{color:#ad4649}\n.pangea-model-query-error dl{display:grid;grid-template-columns:88px minmax(0,1fr);gap:8px 12px;margin:0;padding:12px;background:#f7f8f7;border-radius:8px;font-size:12px}\n.pangea-model-query-error dt{color:var(--pangea-muted)}\n.pangea-model-query-error dd{min-width:0;margin:0;overflow-wrap:anywhere;color:#25292e;font-family:Consolas,\"Courier New\",monospace}\n.pangea-model-query-state-dialog:has(.pangea-model-query-error){height:412px!important}\n.pangea-model-query-error{display:grid;height:100%;grid-template-rows:80px 44px 36px;row-gap:18px;box-sizing:border-box;padding:20px 0 22px;color:#25292e;font-size:13px;line-height:1.8}\n.pangea-model-query-error-notice{display:flex;align-items:flex-start;gap:10px;box-sizing:border-box;height:80px;padding:15px 17px;border-radius:10px;background:#fbf4e6;color:#926316}\n.pangea-model-query-error-notice>svg{width:16px;height:16px;flex:none;margin-top:2px}\n.pangea-model-query-error-copy{min-width:0}\n.pangea-model-query-error-copy>strong{font-size:13px;font-weight:600;line-height:22px}\n.pangea-model-query-error-copy>p{margin:4px 0 0;color:var(--pangea-muted);font-size:12px;line-height:22px}\n.pangea-model-query-error-url{display:flex;align-items:center;min-width:0;height:44px;box-sizing:border-box;overflow:hidden;padding:11px 13px;border:1px solid var(--pangea-line);border-radius:9px;background:var(--pangea-subtle);color:#25292e;font-family:Consolas,\"Courier New\",monospace;font-size:12px;line-height:20px;text-overflow:ellipsis;white-space:nowrap}\n.pangea-model-query-actions{display:flex;flex-wrap:wrap;gap:8px}\n.pangea-model-query-error .pangea-model-query-actions{gap:12px;margin-top:2px}\n.pangea-model-query-error .pangea-model-query-primary,.pangea-model-query-error .pangea-model-query-secondary{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;box-sizing:border-box;border:1px solid var(--pangea-line);border-radius:9px;padding:7px 13px;background:#fff;color:#25292e;font:inherit;font-size:12px;line-height:20px;cursor:pointer}\n.pangea-model-query-error .pangea-model-query-primary:hover,.pangea-model-query-error .pangea-model-query-secondary:hover{background:var(--pangea-subtle)}\n.pangea-model-query-error .pangea-model-query-primary svg,.pangea-model-query-error .pangea-model-query-secondary svg{width:15px;height:15px;flex:none}\n.pangea-model-query-primary,.pangea-model-query-secondary{min-height:36px;border:1px solid var(--pangea-blue);border-radius:9px;padding:7px 13px;font:inherit;font-size:12px;cursor:pointer}\n.pangea-model-query-primary{display:flex;align-items:center;justify-content:center;gap:7px;background:var(--pangea-blue);color:#fff}\n.pangea-model-query-secondary{border-color:transparent;background:transparent;color:#25292e}\n.pangea-model-query-primary:focus-visible,.pangea-model-query-secondary:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n\n/* Model discovery is a single, full-width picker over the settings page. */\nbody:has([role=\"dialog\"].pangea-model-candidate-dialog) [data-pangea-model-settings-overlay]>[role=\"presentation\"]{background:transparent!important;backdrop-filter:none!important}\nbody:has([role=\"dialog\"].pangea-model-candidate-dialog) [data-pangea-model-settings-overlay]{place-items:start center!important;padding:72px 24px 28px!important;overflow:auto}\nbody:has([role=\"dialog\"].pangea-model-candidate-dialog) [data-pangea-model-settings-overlay]>[role=\"dialog\"]{visibility:hidden!important;pointer-events:none!important}\n/* Empty and failed discovery states use the same page-level modal hierarchy. */\nbody:has([role=\"dialog\"].pangea-model-query-state-dialog) [data-pangea-model-settings-overlay]>[role=\"presentation\"]{background:transparent!important;backdrop-filter:none!important}\nbody:has([role=\"dialog\"].pangea-model-query-state-dialog) [data-pangea-model-settings-overlay]{place-items:start center!important;padding:72px 24px 28px!important;overflow:auto}\nbody:has([role=\"dialog\"].pangea-model-query-state-dialog) [data-pangea-model-settings-overlay]>[role=\"dialog\"]{visibility:hidden!important;pointer-events:none!important}\n[role=\"dialog\"].pangea-model-candidate-dialog{position:fixed!important;left:50%!important;top:72px!important;transform:translateX(-50%)!important;margin:0!important;padding:0!important;width:min(940px,calc(100vw - 48px))!important;height:550px!important;max-width:none!important;max-height:calc(100vh - 96px)!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;overflow:visible!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#25292e!important;box-shadow:0 20px 80px #00000024!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]{position:relative!important;display:flex!important;flex:1 1 auto!important;min-height:0!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;width:100%!important;max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]{position:relative!important;display:block!important;flex:0 0 88px!important;height:88px!important;box-sizing:border-box!important;padding:28px 28px 0!important;border:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-candidate-dialog h2{margin:0!important;color:#25292e!important;font-size:20px!important;font-weight:600!important;line-height:28px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>p[class*=\"_description\"]{position:absolute!important;top:63px!important;left:28px!important;width:auto!important;height:23.4px!important;box-sizing:border-box!important;margin:0!important;padding:0!important;color:var(--pangea-muted)!important;font-size:13px!important;line-height:23.4px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;min-width:30px!important;padding:7px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#25292e!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button svg{width:16px!important;height:16px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_body\"]{display:block!important;flex:1 1 auto!important;min-height:0!important;box-sizing:border-box!important;margin:0!important;overflow:visible!important;padding:19px 28px 0!important;background:transparent!important}\n.pangea-model-candidate-toolbar{display:grid!important;gap:10px!important;margin:0 0 16px!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearch{display:flex!important;width:100%!important;height:41px!important;align-items:center!important;gap:0!important;box-sizing:border-box!important;padding:0 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearchIcon{display:none!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearch input{width:100%!important;height:100%!important;padding:0!important;border:0!important;background:transparent!important;color:#25292e!important;font-family:inherit!important;font-size:13px!important;outline:0!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearch input::placeholder{color:#777e84!important;opacity:1!important}\n.pangea-model-candidate-count{color:var(--pangea-muted)!important;font-size:12px!important;line-height:18px!important;text-align:right!important}\n.pangea-model-candidate-table-head,.pangea-model-candidate-item{display:grid!important;grid-template-columns:156px minmax(0,1fr) 265px!important;align-items:center!important;gap:12px!important}\n.pangea-model-candidate-table-head{height:50px!important;box-sizing:border-box!important;padding:0 12px!important;border-radius:10px 7px 0 0!important;background:var(--pangea-subtle)!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:18px!important}\n.pangea-model-candidate-table-head>span:first-child{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:6px!important}\n.pangea-model-candidate-select-all{display:inline-flex!important;align-items:center;flex-shrink:0;white-space:nowrap;min-height:28px;padding:4px 6px;color:var(--pangea-link);background:transparent;border-radius:4px}\n.pangea-model-candidate-select-all:hover{background:#edf3f8}\n.pangea-model-candidate-select-all:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n.pangea-model-candidate-list{max-height:216px!important;margin:0!important;padding:0!important;overflow:auto!important;list-style:none!important}\n.pangea-model-candidate-row{height:53px!important;box-sizing:border-box!important;border-bottom:1px solid var(--pangea-line)!important;border-radius:0!important}\n.pangea-model-candidate-item{height:100%!important;padding:0 12px!important;cursor:pointer!important}\n.pangea-model-candidate-checkbox{width:15px!important;height:15px!important;margin:0 0 0 1px!important;accent-color:#bd2536!important}\n.pangea-model-candidate-id{overflow-wrap:anywhere!important;color:#25292e!important;font-family:Consolas,\"Courier New\",monospace!important;font-size:13px!important}\n.pangea-model-candidate-status{justify-self:start!important;border:0!important;border-radius:4px!important;padding:2px 7px!important;background:var(--pangea-subtle)!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:18px!important}\n.pangea-model-candidate-status.is-existing{grid-column:3!important}\n.pangea-model-candidate-status.is-new{grid-column:3!important;background:#edf3f8!important;color:var(--pangea-link)!important}\n.pangea-model-candidate-note{margin:17px 0 0!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:20px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog> :is(div,footer)[class*=\"_footer\"]{display:grid!important;flex:0 0 84px!important;grid-template-columns:minmax(0,1fr) auto auto!important;align-items:center!important;gap:10px!important;box-sizing:border-box!important;margin:0 28px!important;padding:19px 0 28px!important;border-top:1px solid var(--pangea-line)!important;background:transparent!important}\n.pangea-model-candidate-selected{color:var(--pangea-muted)!important;font-size:12px!important;line-height:20px!important}\n.pangea-model-candidate-cancel,.pangea-model-candidate-apply{height:36px!important;min-height:36px!important;box-sizing:border-box!important;border-radius:9px!important;padding:7px 13px!important;font-family:inherit!important;font-size:12px!important;line-height:20px!important}\n.pangea-model-candidate-cancel{border-color:transparent!important;background:transparent!important;color:#25292e!important}\n.pangea-model-candidate-apply{border-color:var(--pangea-blue)!important;background:var(--pangea-blue)!important;color:#fff!important}\n.pangea-model-candidate-apply:before{content:\"\";display:inline-block;width:14px;height:14px;margin-right:8px;vertical-align:-2px;background:center/14px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 12 4 4L19 6'/%3E%3C/svg%3E\")}\n@media(max-height:680px){[role=\"dialog\"].pangea-model-candidate-dialog{height:calc(100vh - 96px)!important}}\n\n/* All assistant content belongs to the PANGEA panel, never the DSH conversation DOM. */\n[data-pangea-task-panel] { overflow:auto; padding:24px; min-width:0; color:var(--pangea-ink); overflow-wrap:anywhere }\n[data-pangea-task-panel] :is(button,select) {\n  border:1px solid var(--pangea-line,#d8dfe8); border-radius:8px; padding:7px 12px; cursor:pointer;\n  background:white; color:inherit; font:inherit; max-width:100%\n}\n[data-pangea-task-panel] :is(button,select):disabled { cursor:not-allowed; opacity:.55 }\n[data-pangea-task-panel] :is([aria-current=\"page\"],[data-pangea-discussion-open],[data-pangea-assistant-new]) {\n  background:var(--pangea-blue); color:white; border-color:var(--pangea-blue)\n}\n[data-pangea-task-panel] :is(h1,h2,h3,p) { margin:6px 0 12px }\n[data-pangea-task-panel] h1 { font-size:21px }\n[data-pangea-task-panel] :is([data-pangea-assistant-page-title-row],[data-pangea-assistant-task-tabs],\n  [data-pangea-assistant-discussion-top],[data-pangea-assistant-process-head],[data-pangea-assistant-conversations],\n  [data-pangea-assistant-process-footer],[data-pangea-assistant-card]) {\n  display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between\n}\n[data-pangea-task-panel] [data-pangea-assistant-task-tabs] { justify-content:start }\n[data-pangea-task-panel] :is([data-pangea-assistant-head],[data-pangea-assistant-process]) {\n  display:grid; gap:12px; border-radius:14px; background:white; margin-block:18px;\n  padding:18px; border:1px solid var(--pangea-hairline); box-shadow:var(--pangea-card-shadow)\n}\n[data-pangea-task-panel] [data-pangea-assistant-right][data-expanded=\"false\"] { display:none }\n[data-pangea-task-panel] [data-pangea-assistant-process-raw] { min-width:0; overflow:auto }\n[data-pangea-task-panel] [data-pangea-assistant-process-output] { white-space:pre-wrap; font-family:monospace }\n[data-pangea-task-panel] [data-pangea-assistant-process-events] { display:grid; gap:8px; padding-left:18px }\n[data-pangea-task-panel] :is(time,small,[data-pangea-assistant-breadcrumb]) { color:var(--pangea-muted); font-size:12px }\n[data-pangea-task-panel] [role=\"alert\"] { color:var(--pangea-red) }\n\n/* Workbench UI v1: shared values for the shell and every feature plugin. */\n[data-pangea-shell],.pangea-ui,.pangea-companion,.pangea-asset-root{font-family:var(--pangea-font,\"Segoe UI\",\"Microsoft YaHei UI\",sans-serif);color:var(--pangea-ink,#20242b);font-size:14px;line-height:1.6;container-type:inline-size}\n.pangea-page-header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 12px;min-height:36px;flex-wrap:wrap}\n.pangea-page-heading-row{display:flex;align-items:center;gap:12px;min-width:0;flex:1}\n.pangea-page-header h1,.pangea-ui h1,.pangea-companion h1,.pangea-asset-header h1{font:650 25px/34px var(--pangea-font,\"Segoe UI\",\"Microsoft YaHei UI\",sans-serif);letter-spacing:-.4px;margin:0;overflow-wrap:anywhere;min-width:0}\n.pangea-page-header h1{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n.pangea-page-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}\n.pangea-back-button,.pangea-info-button{background:transparent;border:1px solid transparent;color:var(--pangea-muted,#626b78);min-height:36px;border-radius:10px;padding:6px 10px;font:14px/22px var(--pangea-font);cursor:pointer}\n.pangea-back-button{font-size:22px;min-width:36px;padding:4px}\n.pangea-info-button:hover,.pangea-back-button:hover{background:#eef0f4;color:var(--pangea-ink)}\n.pangea-page-tabs{display:flex;gap:2px;width:fit-content;max-width:100%;overflow:auto;background:#e6e8ee;border-radius:12px;margin-bottom:16px;padding:3px;box-sizing:border-box;scrollbar-width:thin}\n.pangea-page-tabs button{border:0;border-radius:9px;background:transparent;flex-shrink:0;padding:5px 13px;min-height:31px;color:var(--pangea-muted);font:inherit;font-size:13px;cursor:pointer}\n.pangea-page-tabs button:hover:not(:disabled){background:#ffffff69}\n.pangea-page-tabs button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:-2px}\n.pangea-page-tabs button[aria-current=page]{background:#fff;color:var(--pangea-ink);font-weight:600;box-shadow:0 1px 3px #14234221,0 0 0 1px #1922350d}\n.pangea-page-tabs button span{margin-left:8px}\n.pangea-ui .task-tabs,.b03-overview-nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin}\n.pangea-ui .task-tabs button,.b03-overview-nav button{flex-shrink:0}\n.pangea-ui .btn,.pangea-ui input,.pangea-ui select{font-family:inherit;font-size:14px;line-height:22px}\n.pangea-ui .btn.primary:not(.danger){color:#fff;background:var(--pangea-blue);border-color:var(--pangea-blue)}\n.pangea-ui .btn.primary:not(.danger):hover:not(:disabled){background:var(--pangea-blue-hover)}\n.pangea-ui .tiny,.pangea-ui .badge,.pangea-ui .eyebrow,.pangea-ui .run-foot{font-size:12px;letter-spacing:0}\n.pangea-ui p,.pangea-companion p{line-height:1.7}\n.pangea-companion td,.pangea-asset-root td{font-size:14px;line-height:1.6}\n.pangea-ui button:focus-visible,.pangea-companion button:focus-visible,.pangea-asset-root button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:3px}\n.pangea-status{display:inline-flex;font-size:12px;line-height:18px;padding:3px 8px;border-radius:4px;background:#edf0f4;color:var(--pangea-muted)}\n.pangea-status-danger,.b03-overview-status-failed{background:#fbeaec;color:#9c2330}\n.pangea-status-warn,.b03-overview-status-attention{background:#fff2db;color:#8c5a12}\n.pangea-status-good,.b03-overview-status-complete{background:#eaf5ee;color:#26744d}\n.b03-overview-status-stopping,.b03-overview-status-unknown{background:#edf0f4;color:#626b78}\n.pangea-info-overlay{position:fixed;inset:0;background:#17212e55;z-index:1300;display:flex;justify-content:flex-end}\n.pangea-info-drawer{width:min(480px,100%);height:100%;overflow:auto;background:var(--pangea-panel,#fff);padding:24px;box-shadow:-8px 0 40px #17212e20;text-align:left}\n.pangea-info-drawer .pangea-page-actions{justify-content:space-between}.pangea-info-drawer h2{font-size:18px}\n.pangea-info-drawer dl{display:grid;grid-template-columns:90px minmax(0,1fr);gap:16px 12px;margin-top:24px;font-size:14px}.pangea-info-drawer dt{color:var(--pangea-muted)}.pangea-info-drawer dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}\n.pangea-run-workspace .run-context-actions{margin:0 0 16px}.pangea-run-workspace .run-execution-details{margin:0 0 24px;border:1px solid var(--pangea-line);border-radius:8px;background:#fff;padding:12px 16px}.pangea-run-workspace .run-execution-details>summary{cursor:pointer;color:var(--pangea-muted)}\n.pangea-run-workspace .run-layout{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:24px}.pangea-run-workspace .run-stages{grid-column:1/-1;display:flex;gap:8px;overflow:auto;align-items:stretch}.pangea-run-workspace .run-stages>.section-head,.pangea-run-workspace .run-stages>.aside-note{display:none}.pangea-run-workspace .run-stages .stage{flex:1;min-width:120px;margin:0;padding:12px;font-size:14px}.pangea-run-workspace .run-stages .stage p{font-size:12px}.pangea-run-workspace .run-aside{min-width:0}.pangea-run-workspace .activity{max-height:none;overflow:visible}.pangea-run-workspace .hero-band .metrics{font-size:14px}.pangea-run-workspace .hero-band .metrics .stat:first-child{display:none}\n/* A stage is a reading surface: one heading, expandable output rows, then context. */\n.pangea-ui.pangea-run-workspace .run-focus{container:run-focus / inline-size}\n.pangea-ui .run-stage-heading{display:flex;align-items:center;gap:14px;padding:20px;background:linear-gradient(115deg,#f8fafc,#fff 70%)}\n.pangea-ui .run-stage-icon{display:grid;place-items:center;flex:0 0 40px;height:40px;border:1px solid #dde5ee;border-radius:10px;background:#edf2f8;color:var(--blue)}\n.pangea-ui .run-stage-icon svg{width:20px;height:20px}\n.pangea-ui .run-stage-copy{min-width:0;flex:1}\n.pangea-ui .run-stage-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}\n.pangea-ui .run-stage-title h2{font-size:18px;line-height:1.5;margin:0}\n.pangea-ui .run-stage-copy .meta{margin:3px 0 0;font-size:12px;color:var(--muted)}\n.pangea-ui .run-stage-progress{flex:0 0 156px;padding-left:20px;border-left:1px solid var(--line)}\n.pangea-ui .run-stage-progress-label{display:flex;align-items:baseline;justify-content:flex-end;gap:5px;white-space:nowrap;font-size:12px;color:var(--muted)}\n.pangea-ui .run-stage-progress-label strong{font-size:24px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums;color:var(--text)}\n.pangea-ui .run-stage-progress .segment{width:100%;margin-top:9px}\n.pangea-ui.pangea-run-workspace .run-focus .tabs-mini{padding:0 20px;gap:22px}\n.pangea-ui.pangea-run-workspace .run-focus .activity{min-height:0;max-height:none;overflow:visible;padding:20px;scrollbar-gutter:auto}\n.pangea-ui .run-insight-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}\n.pangea-ui .run-insight-heading h3{font-size:13px;line-height:1.5;font-weight:600;margin:0;white-space:nowrap}\n.pangea-ui .run-insight-counts{display:flex;gap:8px;flex-wrap:wrap;flex:1;font-size:12px;color:var(--muted)}\n.pangea-ui .run-insight-counts>span{padding:1px 7px;background:#f1f3f6;border-radius:4px}\n.pangea-ui .run-output-list{border:1px solid var(--line);border-radius:8px;overflow:hidden}\n.pangea-ui .run-output-row+.run-output-row{border-top:1px solid var(--line)}\n.pangea-ui .run-output-summary{display:grid;grid-template-columns:32px minmax(0,1fr) auto 16px;align-items:center;gap:12px;padding:14px;list-style:none;cursor:pointer;transition:background .15s}\n.pangea-ui .run-output-summary::-webkit-details-marker,.pangea-ui .run-scope-summary>summary::-webkit-details-marker{display:none}\n.pangea-ui .run-output-summary:hover{background:#f7f9fc}\n.pangea-ui .run-output-summary:focus-visible,.pangea-ui .run-scope-summary>summary:focus-visible{outline:2px solid var(--blue);outline-offset:-3px}\n.pangea-ui .run-output-icon{display:grid;place-items:center;width:32px;height:36px;border-radius:6px;background:#edf2f8;color:var(--blue)}\n.pangea-ui .run-output-icon svg{width:17px;height:17px}\n.pangea-ui .run-output-heading{min-width:0;display:flex;flex-direction:column;gap:3px}\n.pangea-ui .run-output-heading>strong{font-size:14px;font-weight:600;line-height:1.6;overflow-wrap:anywhere}\n.pangea-ui .run-output-meta{font-size:12px;line-height:1.5;color:var(--muted)}\n.pangea-ui .run-disclosure-arrow{display:inline-flex;align-items:center;color:var(--muted);transition:transform .15s}\n.pangea-ui .run-disclosure-arrow svg{width:14px;height:14px}\n.pangea-ui details[open]>.run-output-summary .run-disclosure-arrow,.pangea-ui .run-scope-summary[open]>summary .run-disclosure-arrow{transform:rotate(90deg)}\n.pangea-ui .run-output-row[open]>.run-output-summary{background:#f7f9fc;border-bottom:1px solid var(--line)}\n.pangea-ui .run-output-body{padding:18px 20px;min-width:0}\n.pangea-ui .run-output-provenance{font-size:12px;color:var(--muted);margin:0 0 14px}\n.pangea-ui .run-output-provenance code{font-size:12px;overflow-wrap:anywhere}\n.pangea-ui .run-output-body>.link{margin-bottom:12px}\n.pangea-ui .run-insight-empty{padding:18px;background:#f8f9fb;border:1px dashed var(--line);border-radius:6px;color:var(--muted);font-size:13px}\n.pangea-ui .run-insight-context{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:18px;padding-top:14px;border-top:1px solid var(--line)}\n.pangea-ui .run-scope-summary{min-width:0;max-width:100%}\n.pangea-ui .run-scope-summary>summary{display:flex;align-items:center;gap:8px;list-style:none;cursor:pointer;font-size:12px;color:var(--muted);padding:3px 0}\n.pangea-ui .run-scope-summary>summary>svg{width:15px;height:15px;color:var(--blue)}\n.pangea-ui .run-scope-summary>summary strong{color:var(--text);font-weight:500}\n.pangea-ui .run-scope-summary[open]{flex-basis:100%}\n.pangea-ui .run-scope-units{display:grid;gap:16px;padding:16px 0 6px}\n.pangea-ui .run-scope-units>article{padding-left:14px;border-left:2px solid #dbe5ef}\n.pangea-ui .run-scope-units>article>strong{font-size:13px}\n.pangea-ui .run-no-pending{font-size:12px;color:var(--muted)}\n.pangea-ui.pangea-run-workspace .run-foot{padding:10px 20px;background:#fafbfc;font-size:11px}\n@container run-focus (max-width:560px){.pangea-ui .run-stage-heading{flex-wrap:wrap;gap:12px}.pangea-ui .run-stage-progress{flex-basis:100%;border-left:0;padding:12px 0 0;border-top:1px solid var(--line);display:flex;align-items:center;gap:16px}.pangea-ui .run-stage-progress-label strong{font-size:20px}.pangea-ui .run-stage-progress .segment{flex:1;margin:0}.pangea-ui .run-output-summary{grid-template-columns:minmax(0,1fr) auto 14px;gap:8px;padding:12px}.pangea-ui .run-output-icon{display:none}.pangea-ui .run-output-body{padding:16px}.pangea-ui .run-insight-context{gap:8px}.pangea-ui .run-foot{flex-wrap:wrap}}\n.pangea-empty-state{padding:32px;border:1px solid var(--pangea-line);border-radius:10px;background:#fff}.pangea-empty-state h2{font-size:18px}.pangea-empty-state p{color:var(--pangea-muted)}\n@container (max-width:1000px){.pangea-run-workspace .run-layout,.b03-overview-layout{grid-template-columns:minmax(0,1fr)!important}.pangea-run-workspace .run-aside{border:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}.pangea-run-workspace .run-aside>section{margin-top:0!important}}\n@container (max-width:650px){.pangea-page-header h1{font-size:24px!important;line-height:32px!important}.pangea-run-workspace .run-aside{grid-template-columns:minmax(0,1fr)}.pangea-ui .hero-band{flex-direction:column;align-items:stretch}.pangea-page-actions{width:100%}}\n.pangea-case-filters,.pangea-session-filters{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:16px 0}.pangea-case-filters label{display:flex;align-items:center;gap:8px;color:var(--pangea-muted);font-size:12px}.pangea-case-filters select,.pangea-session-filters select,.pangea-session-filters input{min-height:36px;border:1px solid var(--pangea-line);border-radius:6px;background:#fff;padding:6px 10px;font:14px/22px var(--pangea-font);max-width:240px}.pangea-session-filters{padding:0 24px}.pangea-session-filters span{font-size:12px;color:var(--pangea-muted)}\n.pangea-case-paging{display:flex;justify-content:flex-end;gap:16px;align-items:center;margin:16px 0}.pangea-case-review-shell{display:grid;grid-template-columns:260px minmax(0,1fr);gap:24px;align-items:start}.pangea-case-review-list{position:sticky;top:0;max-height:calc(100vh - 190px);overflow:auto;border:1px solid var(--pangea-line);border-radius:10px;background:#fff}.pangea-case-review-list h3{font-size:14px;font-weight:600;margin:0;padding:16px;border-bottom:1px solid var(--pangea-line)}.pangea-case-review-list button{display:block;text-align:left;width:100%;border:0;border-bottom:1px solid var(--pangea-line);background:#fff;padding:12px 16px;color:var(--pangea-muted);overflow-wrap:anywhere}.pangea-case-review-list button span{display:block;color:var(--pangea-ink);margin-top:4px}.pangea-case-review-list button[aria-current=true]{background:var(--pangea-blue-soft);box-shadow:inset 3px 0 var(--pangea-blue)}.pangea-case-review-detail{min-width:0}.pangea-case-review-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;position:sticky;top:0;background:var(--pangea-bg);padding:10px 0 16px;z-index:2}.pangea-case-review-actions button{min-height:36px;background:#fff;border:1px solid var(--pangea-line);border-radius:6px;padding:6px 10px}.pangea-case-review-actions button:disabled{opacity:.5}.pangea-case-review-actions .pangea-status{margin-left:auto}.b05-case-layout{grid-template-columns:minmax(0,1fr) 240px!important}.b05-selected-bar{position:sticky!important;bottom:0;background:#fff!important;border:1px solid var(--pangea-line)!important;box-shadow:0 -4px 20px #17212e0a;z-index:4;padding:14px 18px!important;color:var(--pangea-ink)!important}.b05-selected-bar button{color:var(--pangea-ink)!important;background:#fff!important;border-color:var(--pangea-line)!important}.b05-table-scroll{max-height:none!important}.pangea-review-error{color:#9c2330}.pangea-export-scope-option{display:flex;align-items:center;gap:10px;padding:8px 0}.b05-export-modal fieldset{border:1px solid var(--pangea-line);border-radius:8px;margin:16px 0;padding:12px 16px}\n.pangea-branch-controls{padding:12px 0 16px;border-bottom:1px solid var(--pangea-line)}.pangea-stage-session{border:0;background:transparent;text-align:left;color:var(--pangea-ink);padding:4px 0;font-size:14px}.b04-flow-tabs{max-height:none!important;display:flex!important;flex-direction:column;overflow:visible!important;align-items:stretch!important}.b04-flow-tab{max-width:none!important;text-align:left}.b04-flow-tab[data-flow-parent]{border-left:2px solid var(--pangea-line)}.pangea-diagram-notes{margin:12px 0;padding:12px 16px;border:1px solid var(--pangea-line);border-radius:6px}.pangea-diagram-notes summary{cursor:pointer;color:var(--pangea-muted)}.agent-sessions-dialog{background:#fff!important;color:var(--pangea-ink)!important;font-family:var(--pangea-font)!important}.agent-session-main,.agent-event{font-size:14px!important}.agent-session-meta>summary{cursor:pointer;padding:8px 0}.agent-session-meta dl{font-size:12px}.pangea-reader code{font:12px/20px Consolas,monospace;background:#f1f3f6;padding:2px 4px;border-radius:3px}.pangea-reader pre{font:12px/20px Consolas,monospace;background:#f5f6f8;padding:12px;border-radius:6px}.pangea-reader h2,.pangea-reader h3,.pangea-reader h4{font-size:16px;margin:16px 0 8px}\nsection:fullscreen{background:var(--pangea-bg,#f5f6f8);padding:24px!important;overflow:auto;box-sizing:border-box;width:100vw;height:100vh;max-width:none;margin:0!important;display:flex;flex-direction:column}section:fullscreen [data-scroll-key],section:fullscreen .b04-graph-canvas{height:calc(100vh - 140px)!important;max-height:none!important}.b04-flow-viewport,.b04-flow-body{max-height:none!important}\n@container (max-width:1119px){.pangea-case-review-shell .b05-case-layout{grid-template-columns:minmax(0,1fr)!important}.pangea-case-review-shell .b05-case-layout>aside{border-top:1px solid var(--pangea-line);padding-top:16px}}\n@container (max-width:849px){.pangea-case-review-shell{grid-template-columns:minmax(0,1fr)}.pangea-case-review-list{display:none}.b05-case-layout{grid-template-columns:minmax(0,1fr)!important}.pangea-case-review-actions{position:static}.pangea-case-filters label{flex:1;min-width:200px}.pangea-case-filters select{max-width:100%;flex:1}}\n\nsection:fullscreen .pangea-graph-canvas{height:auto!important;min-height:320px;max-height:none!important;flex:1 0 320px}section:fullscreen>:not(.pangea-graph-canvas):not(.pangea-graph-body){flex-shrink:0}section:fullscreen>.pangea-graph-body{display:flex;flex:1 1 0;min-height:0;min-width:0;flex-wrap:nowrap!important;align-items:stretch!important;gap:12px}section:fullscreen>.pangea-graph-body>.pangea-graph-canvas{height:100%!important;min-height:0;min-width:0;flex:1 1 320px}section:fullscreen>.pangea-graph-body>aside{overflow:auto;min-height:0;max-height:100%;box-sizing:border-box;flex:0 0 240px;margin:0}.pangea-session-filters{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 24px;border-bottom:1px solid var(--pangea-line)}.pangea-session-filters input,.pangea-session-filters select{min-height:36px;border:1px solid var(--pangea-line);border-radius:6px;background:#fff;padding:6px 10px;font:inherit}.agent-sessions-dialog .agent-session-option[aria-pressed=true]{border-color:var(--pangea-blue);background:var(--pangea-blue-soft)}\n\n.pangea-ui [data-variant=primary]{background:var(--pangea-blue);border-color:var(--pangea-blue);color:#fff}\n.pangea-model-candidate-apply{background:var(--pangea-blue)!important;border-color:var(--pangea-blue)!important;color:#fff!important}\n\n.pangea-case-review-actions button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:3px}\n\n.pangea-content{container-type:inline-size}.b05-detail-label{font-family:var(--pangea-font)!important}.b03-overview-findings th:last-child,.b03-overview-findings td:last-child{white-space:nowrap}\n\n[data-pangea-shell] .pangea-companion{background:var(--pangea-bg)}.pangea-companion .b03-overview-layout{grid-template-columns:minmax(0,1fr) 280px;gap:24px}\n\n/* Results share a heading row, concise metadata, and a separate reading area. */\n.pangea-companion .pangea-section-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 16px}\n.pangea-companion .pangea-section-heading h3{margin:0;font-size:15px;line-height:1.5}\n.pangea-companion .pangea-section-caption{margin-left:auto;color:var(--pangea-muted);font-size:12px}\n.pangea-companion .pangea-section-count{font-size:12px;padding:2px 8px;border-radius:4px;color:var(--pangea-muted);background:#f0f3f6}\n.pangea-companion .pangea-result-status{margin:20px 0 0;padding:0 0 16px;align-items:flex-start;gap:18px}\n.pangea-companion .pangea-result-status>div:first-child{min-width:0;flex:1}\n.pangea-companion .pangea-result-status h2{font-size:18px;line-height:1.5;flex-wrap:wrap}\n.pangea-companion .pangea-result-status p{font-size:13px;margin-top:6px}\n.pangea-companion .pangea-result-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}\n.pangea-companion .pangea-result-execution{margin:0 0 18px;padding:10px 0;border-bottom:1px solid var(--pangea-line);font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-result-execution>summary{cursor:pointer;line-height:22px}\n.pangea-companion .pangea-result-execution[open]{padding-bottom:16px}\n.pangea-companion .pangea-result-execution>summary:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:3px}\n.pangea-companion .pangea-result-summary{padding-bottom:18px}\n.pangea-companion .pangea-result-narrative{margin-top:16px;padding-top:14px;border-top:1px solid var(--pangea-line);font-size:14px;line-height:1.8}\n.pangea-companion .pangea-result-narrative>.pangea-reader:first-child{margin-top:0}\n.pangea-companion .b05-section-head.pangea-detail-head{align-items:flex-start;gap:20px;margin:22px 0 16px}\n.pangea-companion .pangea-detail-head>div:first-child{min-width:0;flex:1}\n.pangea-companion .pangea-detail-head h2.b05-detail-title{font-size:22px;line-height:1.45;font-weight:600;margin:0 0 10px;overflow-wrap:anywhere}\n.pangea-companion .pangea-detail-meta{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-detail-meta code{font:12px/1.6 Consolas,monospace;color:var(--pangea-muted);overflow-wrap:anywhere}\n.pangea-companion .pangea-result-tag{display:inline-flex;align-items:center;padding:2px 8px;border-radius:4px;background:#edf1f5;color:#52677a;font-size:12px;line-height:1.6}\n.pangea-companion .pangea-result-tag[data-tone=warn]{background:#fff3df;color:#8c5a12}\n.pangea-companion .pangea-result-tag[data-tone=danger]{background:#fbeaec;color:#9c2330}\n.pangea-companion .pangea-record-facts{display:flex;flex-wrap:wrap;gap:12px 28px;padding:14px 0;margin:0;border-top:1px solid var(--pangea-line);border-bottom:1px solid var(--pangea-line);font-size:12px}\n.pangea-companion .pangea-record-facts>div{display:flex;gap:10px;min-width:0;max-width:100%}\n.pangea-companion .pangea-record-facts dt{flex-shrink:0;color:var(--pangea-muted)}\n.pangea-companion .pangea-record-facts dd{margin:0;overflow-wrap:anywhere}\n.pangea-companion .b05-detail-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}\n.pangea-companion .pangea-risk-evidence{grid-column:1/-1}\n.pangea-companion .pangea-reading-card>h3{padding-bottom:12px;border-bottom:1px solid var(--pangea-line);margin-bottom:14px}\n.pangea-companion .pangea-reading-card h4{font-size:13px;margin:18px 0 6px}\n.pangea-companion .pangea-reading-fields{display:grid;grid-template-columns:92px minmax(0,1fr);gap:12px 14px;font-size:13px;line-height:1.7;margin:0}\n.pangea-companion .pangea-reading-fields dt{color:var(--pangea-muted)}\n.pangea-companion .pangea-reading-fields dd{margin:0;min-width:0;overflow-wrap:anywhere;white-space:pre-wrap}\n.pangea-companion .pangea-case-goal{display:flex;align-items:baseline;gap:12px;margin-top:14px;font-size:14px;line-height:1.7}\n.pangea-companion .pangea-case-goal>span{font-size:12px;flex-shrink:0;color:var(--pangea-muted)}\n.pangea-companion .pangea-case-review-actions{padding:12px 0;gap:8px;margin-bottom:16px;border-top:1px solid var(--pangea-line);border-bottom:1px solid var(--pangea-line);font-size:12px}\n.pangea-companion .pangea-case-readiness{display:flex;align-items:baseline;gap:12px;padding:12px 16px}\n.pangea-companion .pangea-case-readiness>strong{flex-shrink:0;font-size:12px}\n.pangea-companion .pangea-case-readiness>p{margin:0;line-height:1.7}\n.pangea-companion .pangea-case-readiness[data-ready=true]{background:#f0f7f3;border-color:#d7e7dd;color:#3c6f51}\n.pangea-companion .pangea-case-setup{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}\n.pangea-companion .pangea-case-setup>section+section{padding-left:20px;border-left:1px solid var(--pangea-line)}\n.pangea-companion .pangea-case-setup h3{font-size:13px;margin-bottom:10px}\n.pangea-companion .pangea-case-setup .b05-bullet{margin:8px 0;color:var(--pangea-ink);font-size:13px}\n.pangea-companion .pangea-case-variant{padding:14px 0;border-top:1px solid var(--pangea-line)}\n.pangea-companion .pangea-case-variant>strong{display:block;margin-bottom:10px;font:12px/1.6 Consolas,monospace}\n.pangea-companion .b05-step-table th:first-child,.pangea-companion .b05-step-table td:first-child{width:52px;white-space:nowrap}\n.pangea-companion .b04-modebar.pangea-flow-header{align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:16px}\n.pangea-companion .b04-modebar>.pangea-flow-identity{display:block;min-width:0;flex:1 1 260px}\n.pangea-companion .pangea-flow-title{font-size:20px;line-height:1.5;margin:0 0 8px;overflow-wrap:anywhere}\n.pangea-companion .pangea-flow-meta{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-flow-meta code{font-size:12px;overflow-wrap:anywhere}\n.pangea-companion .pangea-flow-modes{display:flex;flex-wrap:wrap;gap:4px}\n.pangea-companion .pangea-flow-modes button{font-size:12px;padding:7px 9px;white-space:nowrap}\n.pangea-companion .pangea-flow-reader{padding:20px}\n.pangea-companion .pangea-flow-reader>.b04-flow-description{margin:0 0 14px;font-size:14px;line-height:1.8}\n.pangea-companion .pangea-flow-facts,.pangea-companion .pangea-flow-node-fields{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px 12px;font-size:13px;line-height:1.75;margin:0 0 16px}\n.pangea-companion .pangea-flow-facts dt,.pangea-companion .pangea-flow-node-fields dt{color:var(--pangea-muted)}\n.pangea-companion .pangea-flow-facts dd,.pangea-companion .pangea-flow-node-fields dd{margin:0;min-width:0;overflow-wrap:anywhere}\n.pangea-companion .pangea-flow-section-head{display:flex;align-items:baseline;gap:16px;flex-wrap:wrap;margin:20px 0 12px}\n.pangea-companion .pangea-flow-section-head h3{margin:0;font-size:14px;white-space:nowrap}\n.pangea-companion .pangea-flow-section-head>span{font-size:12px;color:var(--pangea-muted);flex:1;min-width:220px}\n.pangea-companion .pangea-flow-reader>.b04-flow-sequence{margin-top:0;padding-top:0;border-top:0}\n.pangea-companion .b04-flow-step.pangea-flow-node{display:block;padding:16px 0;border-top:1px solid var(--pangea-line);border-bottom:0;margin-bottom:0}\n.pangea-companion .pangea-flow-node-head{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;margin-bottom:12px}\n.pangea-companion .pangea-flow-node-head h4{font-size:14px;line-height:1.6;margin:0}\n.pangea-companion .pangea-flow-node-meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-flow-node-meta code{font-size:12px}\n.pangea-companion .pangea-flow-node-source{margin-left:auto;min-width:0}\n.pangea-companion .pangea-flow-node-source button{color:#496988;font-size:12px}\n.pangea-companion .pangea-flow-node-fields{margin:0}\n.pangea-companion .pangea-flow-transitions{margin:0;padding:0;list-style:none}\n.pangea-companion .pangea-flow-transitions>li+li{margin-top:10px}\n.pangea-companion .pangea-flow-transition-head{display:flex;align-items:baseline;gap:12px;justify-content:space-between}\n.pangea-companion .pangea-flow-transition-head>button{flex-shrink:0}\n.pangea-companion .pangea-flow-transitions p{margin:4px 0 0;font-size:12px;color:var(--pangea-muted)}\n@container (max-width:850px){.pangea-companion .b05-detail-grid,.pangea-companion .b05-detail-bottom{grid-template-columns:minmax(0,1fr)}.pangea-companion .pangea-detail-head{flex-wrap:wrap}.pangea-companion .pangea-detail-head>.b05-head-actions{width:100%}.pangea-companion .pangea-result-status{flex-wrap:wrap}.pangea-companion .pangea-case-readiness{flex-wrap:wrap;gap:5px}.pangea-companion .b05-risk-row{grid-template-columns:minmax(0,1fr) 110px 110px 14px;gap:12px;padding:16px}.pangea-companion .b05-risk-meta{flex-wrap:wrap}}\n@container (max-width:560px){.pangea-companion .pangea-case-setup{grid-template-columns:minmax(0,1fr);gap:16px}.pangea-companion .pangea-case-setup>section+section{padding:16px 0 0;border-left:0;border-top:1px solid var(--pangea-line)}.pangea-companion .b05-risk-row{grid-template-columns:minmax(0,1fr) auto}.pangea-companion .b05-risk-row>div:first-child{grid-column:1/-1}.pangea-companion .b05-risk-row>div:nth-child(2),.pangea-companion .b05-risk-row>div:nth-child(3){display:flex;gap:8px;flex-wrap:wrap}.pangea-companion .b05-risk-row>span:last-child{display:none}.pangea-companion .pangea-flow-node-source{margin-left:0}.pangea-companion .pangea-reading-fields{grid-template-columns:76px minmax(0,1fr)}}\n\n/* Keep metrics as aligned summaries: label, value, then the interpretation. */\n.pangea-companion .b05-metrics,.pangea-companion .b03-task-metrics,.pangea-companion .b06-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:stretch;gap:0;padding:18px 0;border:1px solid var(--pangea-line,#e1e5eb);border-radius:8px;background:var(--pangea-panel,#fff);box-shadow:none}\n.pangea-companion .b05-metrics:has(>.b05-metric:nth-child(3):last-child){grid-template-columns:repeat(3,minmax(0,1fr))}\n.pangea-companion .b03-overview-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:0;padding:4px 0;background:transparent;border:0;box-shadow:none}\n.pangea-companion .b05-metrics>.b05-metric,.pangea-companion .b03-task-stat,.pangea-companion .b03-overview-summary>div{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0;padding:0 22px;border:0;border-left:1px solid var(--pangea-line,#e1e5eb);background:transparent;box-shadow:none}\n.pangea-companion .b05-metric:first-child,.pangea-companion .b03-task-stat:first-child,.pangea-companion .b03-overview-summary>div:first-child{border-left:0}\n.pangea-companion .b03-overview-summary>div:first-child{padding-left:0}\n.pangea-companion .b05-metric strong,.pangea-companion .b03-task-stat strong,.pangea-companion .b03-overview-summary strong,.pangea-companion .b06-metric strong{display:block;color:var(--pangea-ink,#20242b);font-size:28px;font-weight:600;line-height:1.3;font-variant-numeric:tabular-nums;letter-spacing:-.5px;margin:0;overflow-wrap:anywhere}\n.pangea-companion .b05-metric>small,.pangea-companion .b03-task-stat>span,.pangea-companion .b03-overview-summary>div>span,.pangea-companion .b06-metric small{display:block;color:var(--pangea-muted,#626b78);font-size:12px;font-weight:500;line-height:1.6}\n.pangea-companion .b05-metric>span,.pangea-companion .b03-overview-summary small{display:block;margin-top:2px;color:var(--pangea-muted,#626b78);font-size:12px;font-weight:400;line-height:1.6;overflow-wrap:anywhere}\n.pangea-companion .b06-metric{display:flex;align-items:center;gap:12px;min-width:0;min-height:68px;padding:0 22px;border:0;border-left:1px solid var(--pangea-line,#e1e5eb);border-radius:0;background:transparent;box-shadow:none}\n.pangea-companion .b06-metric:first-child{border-left:0}\n.pangea-companion .b06-metric>div{min-width:0;display:grid;gap:4px}\n.pangea-companion .b06-icon{width:34px;height:34px;flex:0 0 34px;border-radius:6px}\n@container pangea-panel (max-width:760px){\n  .pangea-companion .b05-metrics,.pangea-companion .b03-task-metrics,.pangea-companion .b06-metrics{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:18px}\n  .pangea-companion .b05-metrics>.b05-metric,.pangea-companion .b03-task-stat,.pangea-companion .b06-metric{padding:0 16px}\n  .pangea-companion .b05-metric:nth-child(odd),.pangea-companion .b03-task-stat:nth-child(odd),.pangea-companion .b06-metric:nth-child(odd){border-left:0}\n  .pangea-companion .b03-overview-summary>div{padding:0 14px}\n}\n@container pangea-panel (max-width:480px){\n  .pangea-companion .b05-metrics:has(>.b05-metric:nth-child(3):last-child),.pangea-companion .b03-overview-summary{grid-template-columns:minmax(0,1fr)!important}\n  .pangea-companion .b05-metrics:has(>.b05-metric:nth-child(3):last-child)>.b05-metric,.pangea-companion .b03-overview-summary>div{border-left:0}\n  .pangea-companion .b03-overview-summary>div{padding:12px 0;border-top:1px solid var(--pangea-line,#e1e5eb)}\n  .pangea-companion .b03-overview-summary>div:first-child{padding-top:0;border-top:0}\n}\n/* Source selection is a file browser, with controls distinct from path text. */\n.pangea-scope-picker{margin:16px 0 0;padding:16px 0 0;border-top:1px solid var(--pangea-line,#e1e5eb)}\n.pangea-scope-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 12px}\n.pangea-scope-picker>.b05-subtle{margin:0;color:var(--pangea-muted,#626b78);font-size:12px;line-height:1.7}\n.pangea-scope-preview{margin-top:16px;padding:14px 16px;background:#f4f7f5;border-left:3px solid var(--pangea-success,#26744d);border-radius:0 6px 6px 0}\n.pangea-scope-preview-summary{display:flex;align-items:center;flex-wrap:wrap;gap:8px;color:var(--pangea-ink,#20242b);font-size:14px;line-height:1.6}\n.pangea-scope-preview details{margin-top:12px}\n.pangea-scope-preview summary{width:fit-content;cursor:pointer;color:#496988;font-size:12px;line-height:1.8;padding:4px 0}\n.pangea-scope-path-list{list-style:none;max-height:260px;overflow:auto;margin:10px 0;padding:0;border:1px solid var(--pangea-line,#e1e5eb);border-radius:6px;background:#fff}\n.pangea-scope-path-list li{padding:7px 10px;border-bottom:1px solid #edf0f2;overflow-wrap:anywhere}\n.pangea-scope-path-list li:last-child{border-bottom:0}\n.pangea-scope-path-list code{font:12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--pangea-ink,#20242b)}\n.pangea-scope-feedback.notice{margin:12px 0 0;font-size:13px;line-height:1.7}\n.pangea-scope-drawer{box-sizing:border-box;display:flex;flex-direction:column;gap:16px;width:min(560px,100%);height:100%;padding:24px;background:#fff}\n.pangea-scope-drawer-head{display:flex;justify-content:space-between;align-items:center;gap:16px;padding-bottom:16px;border-bottom:1px solid var(--pangea-line,#e1e5eb)}\n.pangea-scope-drawer-head h2{margin:0;font-size:18px;font-weight:600;line-height:1.5}\n.pangea-scope-path-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;background:var(--pangea-bg,#f5f6f8);border-radius:6px}\n.pangea-scope-path-bar>p,.pangea-scope-path-bar>code{min-width:0;margin:0;overflow-wrap:anywhere;font:12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace}\n.pangea-scope-path-bar>.btn{flex-shrink:0}\n.pangea-scope-tree{list-style:none;padding:0;margin:0;flex:1;min-height:100px;overflow-y:auto;border-top:1px solid var(--pangea-line,#e1e5eb)}\n.pangea-scope-tree-row{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--pangea-line,#e1e5eb);padding:9px 0}\n.pangea-scope-tree-row:hover{background:#f8f9fa}\n.pangea-scope-tree-name{display:flex;align-items:center;gap:10px;flex:1;min-width:0;overflow-wrap:anywhere;font-size:13px;line-height:1.7;cursor:pointer}\n.pangea-scope-tree-name:has(input:disabled){color:var(--pangea-muted,#626b78);cursor:default}\n.pangea-scope-tree-name input{width:16px;height:16px;margin:0;accent-color:var(--pangea-blue,#0079f8);flex-shrink:0}\n.pangea-scope-tree-name>span{min-width:0;overflow-wrap:anywhere}\n.pangea-scope-tree-row>.btn{min-height:30px;flex-shrink:0;padding:3px 8px;font-size:12px}\n.pangea-scope-pagination{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:12px;color:var(--pangea-muted,#626b78);font-size:12px;line-height:1.6}\n.pangea-scope-drawer>.pangea-scope-pagination{margin-top:0;padding-top:14px;border-top:1px solid var(--pangea-line,#e1e5eb)}\n.pangea-scope-picker .btn:disabled,.pangea-scope-drawer .btn:disabled{opacity:.45;cursor:not-allowed}\n\n.pangea-companion .b05-variant-preview{margin-top:10px;font-size:12px;line-height:1.7}\n.pangea-companion .b05-variant-preview summary{width:fit-content;color:#496988;cursor:pointer;padding:3px 0}\n.pangea-companion .b05-variant-item{margin:8px 0 0;padding:10px 12px;border-left:2px solid var(--pangea-line,#e1e5eb);background:#f7f8fa;overflow-wrap:anywhere}\n.pangea-companion .b05-variant-id{display:block;margin-bottom:6px;color:var(--pangea-ink,#20242b);font:600 12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace}\n.pangea-companion .b05-variant-fields{display:grid;grid-template-columns:34px minmax(0,1fr);gap:6px 10px;margin:0;font-size:12px;line-height:1.7}\n.pangea-companion .b05-variant-fields dt{color:var(--pangea-muted,#626b78)}\n.pangea-companion .b05-variant-fields dd{min-width:0;margin:0}\n.pangea-companion .b05-variant-fields .pangea-reader{font-size:12px}\n.pangea-companion .b05-variant-fields p{margin:0 0 6px}\n.pangea-companion .b05-variant-fields p:last-child{margin-bottom:0}\n.pangea-companion .result-footer-note{margin:18px 0 0;padding-top:12px;border-top:1px solid var(--pangea-line,#e1e5eb);color:var(--pangea-muted,#626b78);font-size:12px;line-height:1.7}\n\n.pangea-case-filters .btn,.pangea-case-paging .btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:6px 12px;border:1px solid var(--pangea-line,#e1e5eb);border-radius:6px;background:var(--pangea-panel,#fff);color:var(--pangea-ink,#20242b);font:13px/22px var(--pangea-font,system-ui,sans-serif);cursor:pointer}\n.pangea-case-filters .btn:hover,.pangea-case-paging .btn:hover{background:#eef0f4}\n.pangea-case-filters .btn:disabled,.pangea-case-paging .btn:disabled{opacity:.45;cursor:not-allowed}\n\n.pangea-scope-path-bar>.btn.ghost,.pangea-scope-tree-row>.btn.ghost{border-color:var(--pangea-line,#e1e5eb);background:#fff;color:#496988}\n.pangea-scope-path-bar>.btn.ghost:hover,.pangea-scope-tree-row>.btn.ghost:hover{background:#edf3f8;border-color:#ccd9e5}\n\n.pangea-scope-preview:has(.notice.warn){background:#fffbf3;border-left-color:var(--pangea-warning,#8c5a12)}\n.pangea-scope-drawer>.pangea-scope-feedback:not(.notice){margin:0;padding:12px;background:var(--pangea-bg,#f5f6f8);border-radius:6px;font-size:12px;line-height:1.7}\n\n.pangea-companion .b03-overview-summary.pangea-result-counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;padding:0}\n.pangea-companion .b03-overview-summary.pangea-result-counts>div{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 12px;padding:0 18px}\n.pangea-companion .b03-overview-summary.pangea-result-counts>div:first-child{padding-left:0}\n.pangea-companion .b03-overview-summary.pangea-result-counts>div:last-child{padding-right:0}\n.pangea-companion .pangea-result-counts strong{font-size:23px;line-height:1.4;letter-spacing:0}\n.pangea-companion .pangea-result-counts small{grid-column:1/-1;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-result-counts>div>span{font-size:13px;color:var(--pangea-ink)}\n.pangea-companion .b04-flow-panel{max-height:none;overflow:visible}\n@container (max-width:950px){.pangea-companion .b04-flow-workspace{grid-template-columns:minmax(0,1fr)}.pangea-companion .b04-flow-directory{padding:12px}.pangea-companion .b04-flow-directory .b04-flow-tabs{max-height:190px!important;overflow-y:auto!important}.pangea-companion .b04-flow-directory .b04-flow-nav-foot{margin-top:10px;padding-top:10px}}\n@container (max-width:600px){.pangea-companion .b03-overview-summary.pangea-result-counts{grid-template-columns:minmax(0,1fr);gap:12px}.pangea-companion .b03-overview-summary.pangea-result-counts>div{padding:12px 0 0;border-left:0;border-top:1px solid var(--pangea-line)}.pangea-companion .b03-overview-summary.pangea-result-counts>div:first-child{padding-top:0;border-top:0}}\n\n\n/* Run progress, Agent sessions and timeline stay visible; supporting details are opt-in. */\n.pangea-run-workspace .run-saved-outputs{margin:0 0 24px;max-width:900px}\n.pangea-run-workspace .run-saved-outputs .file-row{padding:12px 0;border-bottom:1px solid var(--pangea-line,#e1e5eb)}\n.pangea-run-workspace .run-saved-outputs .file-row>div{flex:1}\n.pangea-run-workspace .run-saved-outputs .aside-note{margin-top:12px}\n.pangea-run-workspace .run-detail-disclosure>summary{font-size:14px;font-weight:600;cursor:pointer}\n.pangea-run-workspace .run-detail-disclosure>.metrics{display:flex;gap:32px;margin:24px 0}\n.pangea-run-workspace .run-detail-disclosure>.run-layout{margin-top:24px}\n.pangea-run-workspace .run-progress-summary{white-space:nowrap;align-self:center}\n@container (max-width:700px){.pangea-run-workspace .run-progress-summary{white-space:normal}.pangea-run-workspace .run-detail-disclosure>.metrics{flex-wrap:wrap;gap:16px}}\n\n\n/* Workbench UI v2: unified design tokens, responsive assistant layout, review pills and card elevation. */\n.pangea-ui .panel{border-color:var(--pangea-hairline);box-shadow:var(--pangea-card-shadow)}\n.pangea-ui .btn,.pangea-companion :is(.b03-task-action,.b06-button){transition:background .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease}\n.pangea-companion .pangea-task-row-actions{flex-wrap:nowrap;gap:6px}\n.pangea-companion .pangea-task-delete-btn{margin-left:2px;padding:4px 8px;border:1px solid transparent;border-radius:6px;color:#9c2330!important}\n.pangea-companion .pangea-task-delete-btn:hover:not(:disabled){background:#fbeaec!important;border-color:#f0c4c8!important;text-decoration:none!important}\n.pangea-review-pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:500;line-height:1.5;white-space:nowrap;background:#eef1f5;color:#5e6773}\n.pangea-review-pill[data-status=\"adopted\"]{background:#eaf5ee;color:#20765a;font-weight:600}\n.pangea-review-pill[data-status=\"excluded\"]{background:#f3f4f6;color:#6b7280}\n.pangea-review-pill[data-status=\"danger\"]{background:#fbefef;color:#9c2330;font-weight:600}\n.pangea-review-pill[data-status=\"warn\"]{background:#fbf4e6;color:#8c5a12;font-weight:600}\n.pangea-review-pill[data-status=\"info\"]{background:#edf3f8;color:#365a7d}\n.pangea-case-review-list button .pangea-review-item-top{display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:Consolas,monospace;font-size:12px}\n.pangea-companion .b03-task-stat[role=\"button\"],.pangea-companion .b03-task-stat-btn{cursor:pointer;text-align:left;border-radius:7px;padding:6px 12px;transition:background .15s ease,box-shadow .15s ease}\n.pangea-companion .b03-task-stat-btn:hover{background:#f5f7fa}\n.pangea-companion .b03-task-stat-btn[aria-pressed=\"true\"]{background:var(--pangea-blue-soft,#e9f3ff);box-shadow:inset 0 -2px 0 var(--pangea-blue,#0079f8)}\n.pangea-companion .b03-task-stat-btn[aria-pressed=\"true\"] strong{color:var(--pangea-blue,#0079f8)}\n@media (max-width:1179px){\n  [data-pangea-task-panel] [data-conversation-kind=\"assistant\"] [data-pangea-assistant-right],\n  [data-pangea-task-panel] [data-pangea-assistant-context],\n  [data-pangea-task-panel] [data-pangea-assistant-related]{position:static!important;top:auto!important;right:auto!important;width:100%!important;max-height:none!important}\n  /* Context is a disclosure on compact screens so the conversation always has room. */\n  [data-pangea-assistant-context-toggle]{\n    display:inline-flex;align-items:center;flex:none;margin-left:auto;border:0;background:transparent;color:var(--pangea-link);\n    padding:4px 6px;border-radius:6px;font:500 13px var(--pangea-font);cursor:pointer\n  }\n  [data-pangea-assistant-context-toggle]:hover{background:#0079f812}\n  [data-pangea-assistant-context-toggle]:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n  [data-pangea-task-panel] [data-conversation-kind=\"assistant\"] [data-pangea-assistant-right]{display:none}\n  [data-pangea-task-panel] [data-conversation-kind=\"assistant\"] [data-pangea-assistant-right][data-expanded=true]{\n    display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:14px;\n    max-height:clamp(108px,calc(100vh - 548px),260px)!important;scrollbar-width:thin\n  }\n  [data-pangea-task-panel] [data-pangea-assistant-right] :is([data-pangea-assistant-context],[data-pangea-assistant-related]){\n    padding:14px 16px;gap:6px\n  }\n  [data-pangea-task-panel] [data-pangea-assistant-right] [data-pangea-assistant-context-row]{\n    grid-template-columns:60px minmax(0,1fr);margin-bottom:0\n  }\n  [data-pangea-task-panel] [data-pangea-assistant-right] [data-pangea-assistant-context] h3{margin-bottom:2px}\n  [data-pangea-task-panel] [data-pangea-assistant-right] [data-pangea-assistant-analysis-record]{margin-top:2px;padding-top:8px}\n}\n\n/* Workbench UI v3: crisp visual hierarchy, clear required/input guidance, and non-blocking sync feedback. */\n@keyframes pangeaSyncPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.82)}}\n.pangea-sync-pill{display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border-radius:999px;background:#edf3f8;color:#365a7d;font-size:12px;font-weight:500;line-height:1.4;white-space:nowrap}\n.pangea-sync-pill::before{content:\"\";width:7px;height:7px;border-radius:50%;background:#3b75aa;animation:pangeaSyncPulse 1.3s ease-in-out infinite}\n.pangea-req{display:inline-flex;align-items:center;gap:3px;color:var(--red,#b62836);font-size:12px;font-weight:600;margin-left:5px}\n.pangea-req-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;background:#fbf0f2;color:#b62836;font-size:11px;font-weight:600;margin-left:6px;vertical-align:middle}\n.pangea-opt-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;background:#f1f3f5;color:#68717c;font-size:11px;font-weight:500;margin-left:6px;vertical-align:middle}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]),.pangea-create-workspace select,.pangea-create-workspace textarea{transition:border-color .15s ease,box-shadow .15s ease,background-color .15s ease}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]):hover,.pangea-create-workspace select:hover,.pangea-create-workspace textarea:hover{border-color:#b8c1cb}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]):focus,.pangea-create-workspace select:focus,.pangea-create-workspace textarea:focus{outline:none;border-color:#496988;box-shadow:0 0 0 3px rgba(73,105,136,.14);background:#fff}\n.pangea-create-workspace .field.is-needed>label,.pangea-create-workspace .field.is-needed>span:first-child{color:#1d232a}\n.pangea-create-workspace .field.is-needed input:not([type=checkbox]):not([type=radio]),.pangea-create-workspace .field.is-needed select,.pangea-create-workspace .field.is-needed textarea{border-color:#dfb176;background:#fffdf9}\n.pangea-create-workspace .field.is-needed input:not([type=checkbox]):not([type=radio]):focus,.pangea-create-workspace .field.is-needed select:focus,.pangea-create-workspace .field.is-needed textarea:focus{border-color:var(--pangea-link);box-shadow:0 0 0 3px rgba(0,121,248,.12);background:#fff}\n.pangea-create-workspace .pangea-scope-readonly{background:#f7f8fa!important;border-style:dashed!important;color:#3d4650;cursor:default}\n.pangea-create-workspace .field.is-needed .pangea-scope-readonly{background:#fffdf7!important;border-color:#dfb176!important}\n.pangea-create-workspace .choice{transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease,transform .12s ease}\n.pangea-create-workspace .choice:hover:not(:disabled){border-color:#c6ccd4;background:#fafbfc}\n.pangea-create-workspace .choice.selected{border-color:var(--pangea-blue);background:var(--pangea-blue-soft);box-shadow:0 0 0 1px rgba(0,121,248,.12)}\n.pangea-step-guide{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:11px 15px;border-radius:8px;margin-bottom:18px;font-size:12px;line-height:1.6;border:1px solid #ecdcb9;background:#fdf8ec;color:#7d5313}\n.pangea-step-guide.is-ready{border-color:#cde5d8;background:#eef8f2;color:#1d6b50}\n.pangea-step-guide-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.pangea-step-guide-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap}\n.pangea-step-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:#fff;border:1px solid #e7d1a5;color:#7d5313;font-size:12px;font-weight:500}\n.pangea-step-guide.is-ready .pangea-step-chip{border-color:#b9dec9;color:#1d6b50}\n.pangea-scope-toolbar .btn.is-next-action{background:#25292e;border-color:#25292e;color:#fff}\n.pangea-scope-toolbar .btn.is-next-action:hover:not(:disabled){background:#3b424a}\n.pangea-companion .b03-task-table tbody tr{transition:background-color .12s ease}\n.pangea-companion .b03-task-table tbody tr:hover{background:#fafbfd}\n.pangea-companion .b03-task-metrics,.pangea-asset-root .pangea-asset-metrics{gap:10px}\n.pangea-asset-root .pangea-asset-metric{transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease}\n.pangea-asset-root .pangea-asset-metric:hover{border-color:#c8d0da;background:#fafbfd}\n.pangea-asset-root .pangea-asset-dropzone{transition:border-color .15s ease,background-color .15s ease}\n.pangea-asset-root .pangea-asset-dropzone:hover{border-color:var(--pangea-link);background:var(--pangea-blue-soft)}\n.pangea-asset-root .pangea-asset-import-hint{font-size:12px;color:#8c5a12;display:inline-flex;align-items:center;gap:6px}\n\n\n/* The same source controls are used before onboarding and inside the analysis wizard. */\n.pangea-companion .pangea-repository-source {\n  display:grid; grid-template-columns:repeat(auto-fit,minmax(min(252px,100%),1fr));\n  align-items:end; gap:16px; margin-block:18px; min-width:0\n}\n.pangea-companion .pangea-repository-source .field {\n  display:grid; min-width:0; gap:8px; color:var(--pangea-ink); font:600 12px/1.5 var(--pangea-font)\n}\n.pangea-companion .pangea-repository-source .field :is(input,select) {\n  box-sizing:border-box; min-width:0; width:100%; height:42px; margin:0; padding:0 12px;\n  color:var(--pangea-ink); background:white; border:1px solid var(--pangea-hairline,#dce2ec);\n  border-radius:8px; font:400 13px/1.5 var(--pangea-font)\n}\n.pangea-companion .pangea-repository-source > :is(details,p) { grid-column:1/-1; margin:0; overflow-wrap:anywhere }\n.pangea-companion .pangea-repository-source > button { min-height:42px; align-self:end }\n.pangea-companion .pangea-repository-source [role=\"alert\"] { color:var(--pangea-red) }\n.pangea-companion .pangea-repository-source details .field { margin-block:12px }\n.pangea-companion .pangea-repository-source summary { cursor:pointer }\n[data-pangea-shell] [data-pangea-tool-button]:disabled { opacity:.5; cursor:not-allowed }\n\n/* One product sidebar occupies the native layout column, including in chat. */\n[data-pangea-product-nav] {\n  width:100%; height:100%; padding:0; border:0;\n  color:var(--pangea-ink); font:14px/1.5 var(--pangea-font); color-scheme:light;\n  background:linear-gradient(160deg,#f0f7ff,#e4efff 45%,#dfeeff 80%,#e6effe);\n  box-shadow:inset -1px 0 #1431770c; -webkit-font-smoothing:antialiased\n}\n[data-pangea-product-nav] button { -webkit-app-region:no-drag }\n[data-pangea-product-nav] button:disabled { opacity:.45;cursor:not-allowed }\n[data-pangea-product-nav] button:focus-visible,[data-pangea-leading]:focus-visible { outline:2px solid #2378ee;outline-offset:-2px }\n[data-pangea-nav-brand] {display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:5px;padding:0 16px;height:var(--pangea-topbar-height);box-sizing:border-box;border-bottom:1px solid #23488e0e}\n[data-pangea-nav-brand] button:first-child {display:flex;align-items:center;gap:11px;border:0;cursor:pointer;background:transparent;font:700 17px var(--pangea-font);letter-spacing:.7px;color:#152844;padding:0}\n[data-pangea-nav-brand] [data-pangea-mark] {--mark-size:30px}\n[data-pangea-nav-brand] [data-pangea-nav-toggle] {position:static;margin:0;flex:none;color:#586d8a}\n[data-pangea-nav-scroll] {flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;padding:14px 14px 10px;display:flex;flex-direction:column}\n[data-pangea-new-session] {flex:none;display:flex;align-items:center;justify-content:center;gap:7px;min-height:39px;background:#106fee;border:1px solid #1c71e7;border-radius:10px;box-shadow:0 2px 5px #4263a621;color:white;font:550 14px var(--pangea-font);cursor:pointer}\n[data-pangea-new-session]:hover {background:#065fd9}\n[data-pangea-nav-scroll] [data-pangea-nav-heading] {color:#617795;font-size:12px;font-weight:550;padding:15px 12px 4px}\n[data-pangea-nav-scroll] [data-pangea-nav-button],[data-pangea-nav-footer] [data-pangea-nav-button] {gap:12px;font-size:14px;min-height:37px;padding:7px 12px;border-radius:9px;white-space:nowrap}\n[data-pangea-product-nav] [data-pangea-nav-icon] {color:#355a88}\n[data-pangea-product-nav] [data-active=true] [data-pangea-nav-icon] {color:#096de4}\n[data-pangea-product-nav] [data-active=true] {background:#fff;color:#1054a9;box-shadow:0 1px 4px #33528512}\n[data-pangea-tool-list] {padding-top:12px;display:flex;align-items:center;gap:6px}\n[data-pangea-tool-list] [data-pangea-nav-button] {flex:1;justify-content:center;flex-direction:column;gap:4px;padding:7px 0;font-size:12px;min-width:0;background:#ffffff61}\n[data-pangea-tool-list] [data-pangea-nav-button]:hover {background:#fffe}\n[data-pangea-nav-footer] {flex-shrink:0;margin:0 14px;padding:9px 0 12px;border-top:1px solid #1d396017}\n[data-pangea-nav-footer] button {width:100%}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-brand] {justify-content:center;padding:0 3px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-brand] button:first-child {display:none}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-scroll] {padding:7px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-footer] {margin:0 7px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-list] {margin-top:10px;border-top:1px solid #244f8c1a;padding-top:8px}\n[data-pangea-nav-collapsed=true] [data-pangea-tool-list] {display:grid;align-items:stretch;gap:4px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-button] {width:100%;padding:5px 0}\n[data-pangea-leading] {width:34px;height:34px;display:grid;place-items:center;color:#1e5aa0;background:#e4efff;border:0;border-radius:9px;cursor:pointer}\n[data-pangea-hero] {display:inline-flex;gap:13px;align-items:center;letter-spacing:.6px;font:650 27px var(--pangea-font)}\nspan:has(> [data-pangea-hero]) {width:auto!important;height:auto!important;display:inline-flex;align-items:center}\nspan:has([data-pangea-hero]) + span {display:none!important}\nbutton[data-pangea-project] {cursor:pointer;border:0;font-family:inherit}\nbutton[data-pangea-project]:hover {background:#e3edfd;color:#1756a6}\n[data-pangea-topbar] {padding-left:var(--dsh-frame-leading-clearance,0)}\n@media (max-height:800px) {\n  [data-pangea-nav-scroll] [data-pangea-nav-heading] {padding-top:9px;padding-bottom:2px}\n  [data-pangea-nav-scroll] [data-pangea-nav-button] {min-height:32px;padding-block:5px}\n  [data-pangea-nav-scroll] {padding-block:10px}\n}\n@media (max-width:600px) {\n  [data-pangea-topbar-title] {display:none}\n  button[data-pangea-project] {margin-left:12px}\n  [data-pangea-system-state] {font-size:12px;gap:6px}\n}\n\n[data-pangea-spaces] {\n  height: 100%; width: 100%; overflow: auto; box-sizing: border-box;\n  background: var(--pangea-canvas); color: var(--pangea-ink);\n  font: 14px/1.5 var(--pangea-font); color-scheme: light;\n  container-type: inline-size;\n}\n[data-pangea-spaces] :is(button,input,select) { color: inherit; font: inherit; margin: 0; box-sizing: border-box; }\n[data-pangea-spaces] button { background: transparent; border: 0; cursor: pointer; }\n[data-pangea-spaces] button:disabled { opacity: .5; cursor: default; }\n[data-pangea-spaces] :is(input,button,select):focus-visible { outline: 2px solid var(--pangea-blue); outline-offset: 2px; }\n.pg-space-inner { box-sizing: border-box; width: min(100%,1180px); padding: 26px clamp(20px,3.3cqw,45px) 36px; margin: 0 auto; }\n.pg-space-heading,.pg-space-toolbar,.pg-space-row,.pg-space-main,.pg-space-actions,.pg-space-controls,.pg-space-label,.pg-space-caption,.pg-space-tabs,.pg-space-editor {\n  display: flex; align-items: center; gap: 10px;\n}\n.pg-space-heading,.pg-space-toolbar,.pg-space-row { justify-content: space-between; gap: 16px; flex-wrap: wrap; }\n.pg-space-heading h1 { font: 650 23px/1.35 var(--pangea-font); margin: 0; letter-spacing: -.45px; color: var(--pangea-ink); }\n.pg-space-heading p { margin: 6px 0 0; color: var(--pangea-muted); font-size: 13px; }\n[data-pangea-spaces] .pg-space-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px;\n  border-radius: 8px; min-height: 32px; padding: 6px 10px; white-space: nowrap; font-size: 13px; font-weight: 500; color: #4a5262; }\n[data-pangea-spaces] .pg-space-btn.accent { color: var(--pangea-link); }\n[data-pangea-spaces] .pg-space-btn:not(:disabled):hover { background: var(--pangea-blue-soft); color: var(--pangea-link); }\n[data-pangea-spaces] .pg-space-btn.primary { color: white; font-weight: 550; background: var(--pangea-blue); padding: 8px 14px; min-height: 36px; box-shadow: 0 2px 3px #006fe017; }\n[data-pangea-spaces] .pg-space-btn.primary:not(:disabled):hover { background: var(--pangea-blue-hover); color: #fff; }\n[data-pangea-spaces] .pg-space-btn.danger { background: var(--pangea-red-soft); color: var(--pangea-red); }\n.pg-space-toolbar { margin: 25px 0 14px; }\n.pg-space-tabs { gap: 2px; border-radius: 10px; background: #e8eaf0; padding: 3px; }\n.pg-space-tabs button { display: flex; gap: 6px; align-items: center; white-space: nowrap; padding: 5px 12px; min-height: 31px; font-size: 13px; font-weight: 500; border-radius: 7px; color: var(--pangea-muted); }\n.pg-space-tabs button[aria-pressed=true] { color: var(--pangea-ink); font-weight: 600; background: white; box-shadow: 0 1px 3px #121d3220; }\n.pg-space-tabs button span { font: 12px var(--pangea-font); color: var(--pangea-muted); }\n.pg-space-tabs button[aria-pressed=true] span { color: var(--pangea-link); }\n.pg-space-controls { max-width: 100%; gap: 8px; flex-wrap: wrap; min-width: 0; }\n.pg-space-controls select,.pg-space-search,.pg-space-editor input { border: 1px solid #dde0e8; border-radius: 9px; background: white; min-height: 36px; min-width: 0; font-size: 13px; padding: 6px 10px; }\n.pg-space-controls select { max-width: 175px; cursor: pointer; }\n.pg-space-search { display: flex; align-items: center; gap: 8px; color: var(--pangea-muted); min-height: 22px; width: clamp(176px,22cqw,300px); }\n.pg-space-search:focus-within { border-color: var(--pangea-blue); box-shadow: 0 0 0 2px #0079f818; }\n.pg-space-search input { border: 0; background: transparent; width: 100%; min-width: 0; padding: 0; color: var(--pangea-ink); }\n[data-pangea-spaces] .pg-space-search input:focus-visible { outline: 0; }\n.pg-space-search input::placeholder { color: #858d9b; }\n.pg-space-list,.pg-space-empty { background: white; padding: 0; margin: 0; border: 1px solid var(--pangea-hairline); border-radius: 15px; box-shadow: var(--pangea-card-shadow); overflow: hidden; }\n.pg-space-row { margin: 0; padding: 18px 20px; row-gap: 12px; }\n.pg-space-row + .pg-space-row { border-top: 1px solid var(--pangea-hairline); }\n.pg-space-row:hover { background-color: #fafbfe; }\n.pg-space-main { min-width: 0; flex: 1 1 240px; gap: 14px; }\n.pg-space-symbol { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; color: #52739d; background: #eff4fb; flex: none; }\n.pg-space-row[data-current=true] .pg-space-symbol { color: #0073f1; background: #e6f2ff; }\n.pg-space-details { display: grid; flex: 1; min-width: 0; gap: 4px; }\n.pg-space-label,.pg-space-caption { min-width: 0; gap: 8px; }\n.pg-space-label strong,[data-pangea-spaces] .pg-space-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; font-weight: 600; text-align: left; padding: 0; }\n[data-pangea-spaces] .pg-space-name:not(:disabled):hover { color: var(--pangea-link); }\n.pg-space-pin { display: inline-flex; color: #54789b; }\n.pg-space-current,.pg-space-running { flex: none; font: 500 11px/1.55 var(--pangea-font); color: var(--pangea-link); background: var(--pangea-blue-soft); border-radius: 5px; padding: 1px 6px; }\n.pg-space-running { color: var(--pangea-success); background: #e5f6eb; }\n.pg-space-caption,.pg-space-snippet { color: var(--pangea-muted); font-size: 12px; }\n.pg-space-caption > span:first-child,.pg-space-snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0; }\n.pg-space-caption > span + span { flex: none; padding-left: 8px; border-left: 1px solid var(--pangea-line); }\n.pg-space-actions { margin-left: auto; gap: 1px; flex-wrap: wrap; }\n.pg-space-editor { margin-left: auto; justify-content: end; flex: 0 1 420px; min-width: 0; flex-wrap: wrap; font-size: 13px; }\n.pg-space-editor :is(input,span) { flex: 1 1 145px; }\n.pg-space-empty { display: grid; justify-items: center; gap: 10px; color: var(--pangea-muted); padding: 56px 18px; }\n.pg-space-empty svg { color: #7696bd; }\n.pg-space-error { border-radius: 10px; color: var(--pangea-red); padding: 12px 16px; margin-bottom: 12px; background: var(--pangea-red-soft); overflow-wrap: anywhere; }\n@container (max-width: 720px) {\n  .pg-space-toolbar { gap: 12px; }\n  .pg-space-controls { flex: 1 1 100%; }\n  .pg-space-search { flex: 1 1 130px; }\n  .pg-space-row { padding: 14px; }\n  .pg-space-main { flex-basis: 100%; }\n  .pg-space-actions,.pg-space-editor { margin-left: 42px; }\n}\n@container (max-width: 480px) {\n  .pg-space-inner { padding: 18px 14px; }\n  .pg-space-actions,.pg-space-editor { margin-left: 0; }\n  .pg-space-caption { gap: 5px; flex-wrap: wrap; }\n  .pg-space-caption > span + span { padding-left: 0; border: 0; }\n}\n"
      document.head.appendChild(style)
      return () => style.remove()
    }

    function ProductMark() {
      return h('span', { 'data-pangea-mark': true, 'aria-hidden': true }, h('i'), h('i'), h('i'))
    }

    function lineIcon(paths, size = 24, strokeWidth = 1.8) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, paths)
    }

    // Lucide 1.8.0, ISC; paths from the approved design's icon set.
    const productNavIcons = {"workbench":[["rect",{"width":"7","height":"9","x":"3","y":"3","rx":"1"}],["rect",{"width":"7","height":"5","x":"14","y":"3","rx":"1"}],["rect",{"width":"7","height":"9","x":"14","y":"12","rx":"1"}],["rect",{"width":"7","height":"5","x":"3","y":"16","rx":"1"}]],"analysis":[["path",{"d":"M3 7V5a2 2 0 0 1 2-2h2"}],["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],["path",{"d":"M21 17v2a2 2 0 0 1-2 2h-2"}],["path",{"d":"M7 21H5a2 2 0 0 1-2-2v-2"}],["path",{"d":"M7 12h10"}]],"injection":[["path",{"d":"M6 3v12"}],["circle",{"cx":"18","cy":"6","r":"3"}],["circle",{"cx":"6","cy":"18","r":"3"}],["path",{"d":"M18 9a9 9 0 0 1-9 9"}],["path",{"d":"M15 6h6"}],["path",{"d":"M18 3v6"}]],"execution":[["path",{"d":"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"}],["path",{"d":"m9 12 2 2 4-4"}]],"assets":[["path",{"d":"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"}],["path",{"d":"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"}],["path",{"d":"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"}]],"file":[["path",{"d":"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"}]],"terminal":[["path",{"d":"m7 11 2-2-2-2"}],["path",{"d":"M11 13h4"}],["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2","ry":"2"}]],"browser":[["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"}],["path",{"d":"M2 12h20"}]],"settings":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]],"workspace":[["path",{"d":"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"}]]}
    function productIcon(kind, size = 24) {
      if (kind === 'knowledge') return lineIcon([h('path', {key:'book',d:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14'})], size, 1.65)
      if (productNavIcons[kind]) return lineIcon(productNavIcons[kind].map(([tag, props], key) => h(tag, { ...props, key })), size, 1.65)
      if (kind === 'environments') return lineIcon([
        h('rect', { key: 'top', x: 3, y: 3, width: 18, height: 7, rx: 2 }),
        h('rect', { key: 'bottom', x: 3, y: 14, width: 18, height: 7, rx: 2 }),
        h('path', { key: 'lights', d: 'M7 6.5h.01M7 17.5h.01M14 6.5h3M14 17.5h3' }),
      ], size, 1.65)
      const paths = kind === 'workbench'
        ? [h('path', { key: 'a', d: 'M3.5 10.5 12 3.8l8.5 6.7V20H15v-5.8H9V20H3.5Z' })]
        : kind === 'analysis'
          ? [h('path', { key: 'a', d: 'M4 19V5' }), h('path', { key: 'b', d: 'M4 19h16' }), h('path', { key: 'c', d: 'm7 15 4-5 3 3 5-7' })]
          : kind === 'execution'
            ? [h('path', { key: 'a', d: 'M8.2 3.8h7.6l4.2 6.6-4.2 6.8H8.2L4 10.4Z' }), h('circle', { key: 'b', cx: 12, cy: 10.5, r: 2.6 }), h('path', { key: 'c', d: 'M9.5 20h5' })]
            : kind === 'assets'
              ? [h('path', { key: 'a', d: 'm12 3 8 4-8 4-8-4Z' }), h('path', { key: 'b', d: 'm4 12 8 4 8-4' }), h('path', { key: 'c', d: 'm4 17 8 4 8-4' })]
              : kind === 'agent-runtime'
                ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }), h('path', { key: 'b', d: 'M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5 7 7M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5' })]
              : kind === 'settings'
                ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }), h('path', { key: 'b', d: 'M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06L7.06 3.8l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06-.06A1.7 1.7 0 0 0 19.4 9c.12.39.33.74.6 1 .3.3.68.5 1.1.6h.1v4h-.1a1.7 1.7 0 0 0-1.7.4Z' })]
              : kind === 'terminal'
                ? [h('path', { key: 'a', d: 'm5 7 4 4-4 4' }), h('path', { key: 'b', d: 'M11 16h7' })]
                : kind === 'browser'
                  ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 8 }), h('path', { key: 'b', d: 'M4 12h16M12 4c2.2 2.3 3.2 5 3.2 8s-1 5.7-3.2 8c-2.2-2.3-3.2-5-3.2-8S9.8 6.3 12 4Z' })]
                  : [h('path', { key: 'a', d: 'M5 3.5h9l5 5V20H5Z' }), h('path', { key: 'b', d: 'M14 3.5V9h5' })]
      return lineIcon(paths, size)
    }

    function utilityIcon(kind) {
      return h('span', { 'data-pangea-nav-icon': true }, productIcon(kind, 21))
    }

    function workspaceLabel(scope, workspaceList) {
      const items = Array.isArray(workspaceList?.items) ? workspaceList.items : []
      const workspace = typeof scope?.cwd === 'string'
        ? items.find(item => item.path === scope.cwd)
        : items.find(item => item.workspaceId === workspaceList?.recentWorkspaceId)
      const title = workspace?.title?.trim()
      if (title) return title
      const cwd = typeof scope?.cwd === 'string' ? scope.cwd.replace(/[\\/]+$/, '') : ''
      const name = cwd.split(/[\\/]/).pop()
      return name || '未选择工作区'
    }

    function ProductHeader({ service, scope, workspaceList, systemState, assistantVisible, assistantOpen, onToggleAssistant }) {
      return h('header', { 'data-pangea-topbar': true },
        h('div', { 'data-pangea-topbar-title': true }, h('span', { 'data-pangea-topbar-subtitle': true }, '测试工作台')),
        h('button', { type:'button', onClick:()=>service.openPage(scope,'workspaces'), 'data-pangea-project': true, title: scope?.cwd ?? '', 'aria-label': `当前项目：${workspaceLabel(scope, workspaceList)}` },
          productIcon('workspace', 14), h('span', null, workspaceLabel(scope, workspaceList))),
        globalThis.dshDesktop ? h('span', { 'data-pangea-platform': true }, 'DESKTOP') : null,
        h('span', { 'data-pangea-topbar-spacer': true }),
        assistantVisible ? h('button', {
          type: 'button', 'data-pangea-assistant-narrow-toggle': true,
          'aria-expanded': assistantOpen ? 'true' : 'false', onClick: onToggleAssistant,
        }, assistantOpen ? '返回分析' : 'AI 助手') : null,
        systemState && h('div', { 'data-pangea-system-state': true, 'data-state': systemState.state, role: 'status' },
          h('span', { 'data-pangea-system-dot': true, 'aria-hidden': true }, systemState.state === 'ok' ? '✓' : '!'),
          h('span', null, systemState.label)))
    }

    function updateStatusCopy(status) {
      if (!status) return '正在读取 Desktop 版本信息…'
      if (status.phase === 'up-to-date') return '当前通道已是最新版本。'
      if (status.phase === 'checking') return status.source === 'intranet' ? '正在检查 内网更新…' : '正在读取并校验升级包…'
      if (status.phase === 'downloading' && status.activity === 'download') return `正在下载升级包 ${Math.round(status.percent ?? 0)}%`
      if (status.phase === 'downloading') return `正在校验升级包 ${Math.round(status.percent ?? 0)}%`
      if (status.phase === 'downloaded') return `${status.availableVersion ?? '升级包'} 已就绪`
      if (status.phase === 'install-error') return status.message ?? '升级未完成，当前版本已保留。'
      if (status.phase === 'error') return status.message ?? '升级包校验失败。'
      if (status.phase === 'unsupported') return status.message ?? '当前环境不支持应用内升级。'
      return '当前没有待安装的升级包。'
    }

    const settingsIcons = {"Cpu":[["path",{"d":"M12 20v2"}],["path",{"d":"M12 2v2"}],["path",{"d":"M17 20v2"}],["path",{"d":"M17 2v2"}],["path",{"d":"M2 12h2"}],["path",{"d":"M2 17h2"}],["path",{"d":"M2 7h2"}],["path",{"d":"M20 12h2"}],["path",{"d":"M20 17h2"}],["path",{"d":"M20 7h2"}],["path",{"d":"M7 20v2"}],["path",{"d":"M7 2v2"}],["rect",{"x":"4","y":"4","width":"16","height":"16","rx":"2"}],["rect",{"x":"8","y":"8","width":"8","height":"8","rx":"1"}]],"PackageCheck":[["path",{"d":"M12 22V12"}],["path",{"d":"m16 17 2 2 4-4"}],["path",{"d":"M21 11.127V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.729l7 4a2 2 0 0 0 2 .001l1.32-.753"}],["path",{"d":"M3.29 7 12 12l8.71-5"}],["path",{"d":"m7.5 4.27 8.997 5.148"}]],"SlidersHorizontal":[["path",{"d":"M10 5H3"}],["path",{"d":"M12 19H3"}],["path",{"d":"M14 3v4"}],["path",{"d":"M16 17v4"}],["path",{"d":"M21 12h-9"}],["path",{"d":"M21 19h-5"}],["path",{"d":"M21 5h-7"}],["path",{"d":"M8 10v4"}],["path",{"d":"M8 12H3"}]],"ArrowLeft":[["path",{"d":"m12 19-7-7 7-7"}],["path",{"d":"M19 12H5"}]],"ArrowRight":[["path",{"d":"M5 12h14"}],["path",{"d":"m12 5 7 7-7 7"}]],"ChevronRight":[["path",{"d":"m9 18 6-6-6-6"}]],"Pencil":[["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]],"Plus":[["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]],"Settings2":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]]}
    settingsIcons.Inbox = [["polyline",{"points":"22 12 16 12 14 15 10 15 8 12 2 12"}],["path",{"d":"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"}]]
    settingsIcons.FileArchive = [["path",{"d":"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"}],["path",{"d":"M14 2v6h6"}],["path",{"d":"M10 12h4"}],["path",{"d":"M10 16h4"}],["path",{"d":"M10 8h4"}]]
    settingsIcons.Unplug = [["path",{"d":"m4 16 3-3m7-7 3-3m-5 8 3 3m-1-8 3 3m-3 5-3 3m-4-4-3-3"}],["path",{"d":"M9 6 6 9a4 4 0 0 0 0 6l3 3a4 4 0 0 0 6 0l3-3"}]]
    settingsIcons.FolderOpen = [["path",{"d":"M6 14 7.5 11a2 2 0 0 1 1.8-1H20a2 2 0 0 1 1.9 2.5l-1.5 6A2 2 0 0 1 18.5 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.7.9l.8 1.2A2 2 0 0 0 12 6H18a2 2 0 0 1 2 2v2"}]]
    settingsIcons.Activity = [["path",{"d":"M2 12h4l3-8 4 16 3-8h6"}]]
    settingsIcons.Upload = [["path",{"d":"M12 16V3m-4 4 4-4 4 4"}],["path",{"d":"M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"}]]
    settingsIcons.Plug = [["path",{"d":"M12 22v-5M6 8V3m12 5V3M4 8h16m-2 0v3a6 6 0 0 1-12 0V8"}]]
    settingsIcons.BookOpen = [["path",{"d":"M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"}]]
    function settingsIcon(name) {
      return React.cloneElement(lineIcon(settingsIcons[name].map(([tag, props], key) => h(tag, { ...props, key })), 17, 1.65), { className: 'lucide' })
    }

    function SettingsPage({ scope, service, renderFactorySlot }) {
      const bridge = globalThis.dshDesktop
      const updateAvailable = typeof bridge?.getUpdateStatus === 'function'
        && typeof bridge?.importUpdatePackage === 'function'
        && typeof bridge?.installUpdate === 'function'
      const onlineAvailable = updateAvailable && typeof bridge?.checkForUpdates === 'function'
      const [updateStatus, setUpdateStatus] = React.useState(null)
      const [busyAction, setBusyAction] = React.useState(null)
      const [helperHandoff, setHelperHandoff] = React.useState(false)
      const [actionError, setActionError] = React.useState('')
      const [blockedDismissed, setBlockedDismissed] = React.useState(false)
      const [section, setSection] = React.useState('general')
      React.useEffect(() => {
        if (!updateAvailable) return undefined
        let active = true
        void bridge.getUpdateStatus()
          .then(status => { if (active) setUpdateStatus(status) })
          .catch(() => { if (active) setActionError('版本状态读取失败，请重试。') })
        const subscriptionId = typeof bridge.subscribeUpdateStatus === 'function'
          ? bridge.subscribeUpdateStatus(status => { if (active) setUpdateStatus(status) })
          : undefined
        return () => {
          active = false
          if (typeof subscriptionId === 'number') bridge.unsubscribeUpdateStatus?.(subscriptionId)
        }
      }, [bridge, updateAvailable])

      const openModels = () => setSection('models')
      const openExtensions = id => service.openPage(scope,id)
      const checkOnline = async () => {
        if (!onlineAvailable || busyAction) return
        setBusyAction('check')
        setActionError('')
        try {
          const status = await bridge.checkForUpdates()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const importPackage = async () => {
        if (!updateAvailable || busyAction) return
        setBusyAction('import')
        setActionError('')
        try {
          const status = await bridge.importUpdatePackage()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const installPackage = async () => {
        if (!updateAvailable || busyAction || updateStatus?.phase !== 'downloaded') return
        setBusyAction('install')
        setBlockedDismissed(false)
        setHelperHandoff(false)
        setActionError('')
        try {
          const result = await bridge.installUpdate()
          if (result?.helperLaunched === true) {
            setHelperHandoff(true)
            return
          }
          const status = await bridge.getUpdateStatus()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const refreshUpdateStatus = async () => {
        if (!updateAvailable || busyAction) return
        setBusyAction('refresh')
        setActionError('')
        try {
          const status = await bridge.getUpdateStatus()
          if (status) setUpdateStatus(status)
        } catch {
          setActionError('版本状态读取失败，请重试。')
        } finally {
          setBusyAction(null)
        }
      }
      const updateError = actionError
        || (['error', 'install-error', 'unsupported'].includes(updateStatus?.phase) ? updateStatus?.message : '')

      const node = (tag, className, ...children) => h(tag, { className }, ...children)
      const button = (label, action, primary = false, icon = label === '返回工作台' ? 'ArrowLeft' : 'ArrowRight') => h('button', { type: 'button', className: `btn ${primary ? 'primary' : ''}`, onClick: action }, settingsIcon(icon), label)
      const badge = (label, tone = '') => node('span', `badge ${tone}`, label)
      const updateAction = (label, action, primary = false, icon = 'ArrowRight', disabled = false) => h('button', {
        type: 'button', className: `btn ${primary ? 'primary' : ''}`,
        'data-pangea-update-action': action, disabled,
        onClick: action === 'check' ? checkOnline : action === 'import' ? importPackage : action === 'refresh' ? refreshUpdateStatus : installPackage,
      }, settingsIcon(icon), label)
      const updateNotice = (title, message, tone = 'warn') => h('div', {
        className: `settings-update-notice ${tone}`, role: tone === 'danger' ? 'alert' : 'status',
      }, h('strong', null, title), h('p', null, message))
      const updatePackageFile = status => node('div', 'settings-update-file',
        settingsIcon('FileArchive'),
        h('div', null, h('strong', null, status?.packageName ?? (status?.source === 'intranet' ? '内网更新源' : '本地 ZIP 升级包')), h('p', null, status?.source === 'intranet' ? '签名升级包 · 内网' : status?.packageType === 'patch' ? '增量补丁 · 本地导入' : '完整升级 ZIP · 本地导入')),
        badge(status?.packageName ? '已选择' : '正在读取'))
      const updateRoute = (status, patch = status?.packageType === 'patch', tone = 'good') => node('div', 'settings-update-route',
        node('div', '', h('p', null, tone === 'danger' ? '当前安装' : '当前版本'), h('strong', null, status?.currentVersion ?? '正在读取')),
        settingsIcon(tone === 'danger' ? 'Unplug' : 'ArrowRight'),
        node('div', '', h('p', null, tone === 'danger' ? '补丁要求基线' : patch ? '目标版本 · 基线' : '目标版本'), h('strong', null, tone === 'danger' ? status?.baseVersion ?? '—' : status?.availableVersion ?? '—'), patch && tone !== 'danger' && status?.baseVersion ? h('span', { className: 'settings-update-base' }, `补丁基线 ${status.baseVersion}`) : null),
        badge(patch ? tone === 'danger' ? '不匹配' : '增量补丁' : '完整升级包', tone))
      const updatePanel = () => {
        const online = updateStatus?.source === 'intranet'
        const transferring = updateStatus?.activity === 'download'
        const phase = updateStatus?.phase ?? (actionError ? 'status-error' : updateAvailable ? 'loading' : 'unsupported')
        const unpackagedEnvironment = phase === 'unsupported' && /已打包的 Windows/.test(updateStatus?.message ?? '')
        const baseMismatch = phase === 'error' && updateStatus?.packageType === 'patch' && Boolean(updateStatus.baseVersion) && updateStatus.baseVersion !== updateStatus.currentVersion
        const activeBlocked = phase === 'downloaded' && !blockedDismissed && /分析.*(?:运行|进行)/.test(updateStatus?.message ?? '')
        const phaseTitle = helperHandoff ? '正在准备重启' : activeBlocked ? '先完成正在运行的分析' : phase === 'downloaded' && busyAction === 'install' ? '正在检查安装条件' : ({
          available: '发现新版本', loading: '正在读取版本状态', idle: '当前没有待安装的升级包', checking: online ? '正在检查 内网更新' : '正在读取升级包', 'up-to-date': '已是最新版本',
          downloading: transferring ? '正在下载升级包' : '正在校验升级包', downloaded: '升级已就绪', error: online ? '在线更新未完成' : baseMismatch ? '补丁基线与当前版本不一致' : '这个升级包未通过校验',
          'install-error': '升级未完成，当前版本可继续使用', unsupported: '当前环境不支持应用内升级', 'status-error': '暂时无法读取版本状态',
        }[phase] ?? '版本状态暂不可用')
        const descriptions = {
          available: '查看更新说明，再决定是否下载。',
          loading: '正在读取当前 Desktop 与本地升级包状态。',
          idle: onlineAvailable ? '检查 内网更新，或从本机导入签名升级包。' : '从本机选择完整升级包或增量补丁。',
          'up-to-date': '当前发布通道没有更高版本。',
          checking: online ? '正在查找当前通道的新版本并验证更新清单。' : '正在识别包类型并准备校验。',
          downloading: transferring ? '正在从内网下载已锁定版本的升级包，完成后自动校验。' : '检查包的完整性、签名与版本兼容性。',
          downloaded: '升级包已验证。完成当前工作后，可以安排安装并重启。',
          error: baseMismatch
            ? `请选择以 ${updateStatus.currentVersion} 为基线的补丁，或使用完整升级包。`
            : '当前版本保持不变，尚未准备任何安装操作。',
          'install-error': `目标版本 ${updateStatus?.availableVersion ?? '—'} 未能完成安装，当前可用版本已经恢复启动。`,
          unsupported: updateStatus?.message ?? 'ZIP 升级仅在已打包的 Windows Desktop 中可用。',
          'status-error': '尚未确认是否有准备完成的升级包。',
        }
        const content = []
        const busyImport = (busyAction === 'import' || busyAction === 'check') || phase === 'checking' || phase === 'downloading'
        const busyInstall = busyAction === 'install'
        const hasError = Boolean(updateError)
        if (helperHandoff) {
          content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': '正在重启', 'aria-busy': 'true' }, h('span')))
          content.push(h('p', { className: 'settings-form-note' }, 'Desktop 将退出并重新启动，请等待升级完成。'))
        } else if (activeBlocked) {
          content.push(updateNotice('分析会话正在运行', '升级包已保留。任务结束后，返回版本设置重试安装。'))
          content.push(node('div', 'callout settings-update-idle', node('div', 'row', settingsIcon('Activity'), h('span', { className: 'small' }, '你可以返回任务列表查看运行状态。'))))
        } else if (busyInstall && phase === 'downloaded') {
          content.push(h('div', { className: 'settings-update-progress', role: 'progressbar', 'aria-label': '正在检查安装条件', 'aria-busy': 'true' }, h('span', { style: { width: '34%' } })))
          content.push(h('p', { className: 'settings-form-note' }, '请保持 Desktop 打开，确认安装条件后将开始升级。'))
        } else if (phase === 'checking' || phase === 'downloading') {
          content.push(updatePackageFile(updateStatus))
          if (phase === 'downloading') {
            const percent = Math.round(Math.max(0, Math.min(100, updateStatus?.percent ?? 0)))
            content.push(h('div', { className: 'settings-update-progress', role: 'progressbar', 'aria-label': transferring ? '升级包下载进度' : '升级包校验进度', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent }, h('span', { style: { width: `${percent}%` } })))
            content.push(node('div', 'settings-update-progress-label', h('span', null, transferring ? '下载中' : '校验中'), h('strong', null, `${percent}%`)))
          } else {
            content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': online ? '正在检查在线更新' : '正在读取本地升级包', 'aria-busy': 'true' }, h('span')))
            content.push(h('p', { className: 'settings-form-note' }, '请保持 PANGEA Desktop 打开。'))
          }
        } else if (phase === 'downloaded') {
          content.push(updateRoute(updateStatus))
          content.push(node('div', 'settings-update-check', settingsIcon('PackageCheck'), h('span', null, '签名与文件完整性校验已完成。')))
          if (updateStatus?.packageType === 'patch' && updateStatus.baseVersion) {
            const matches = updateStatus.baseVersion === updateStatus.currentVersion
            content.push(node('div', `settings-update-check ${matches ? '' : 'warning'}`, settingsIcon(matches ? 'PackageCheck' : 'ArrowRight'), h('span', null, `补丁基线 ${updateStatus.baseVersion}${matches ? ' 与当前版本一致。' : ` 与当前版本 ${updateStatus.currentVersion} 不一致，不能安装。`}`)))
          }
          if (updateStatus?.message) content.push(updateNotice('安装暂未开始', updateStatus.message))
          if (busyInstall) content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': '正在准备安全重启', 'aria-busy': 'true' }, h('span')))
        } else if (phase === 'error' || phase === 'install-error' || phase === 'unsupported') {
          if (baseMismatch) content.push(updateRoute(updateStatus, true, 'danger'))
          else if (phase === 'error' && updateStatus?.packageName) content.push(updatePackageFile(updateStatus))
          const signatureFailure = phase === 'error' && /签名/.test(updateStatus?.message ?? '')
          content.push(updateNotice(phase === 'unsupported' ? '升级能力不可用' : phase === 'install-error' ? '安装助手报告升级失败' : baseMismatch ? '不能应用这份补丁' : signatureFailure ? '签名校验失败' : online ? '在线更新失败' : '升级包没有通过校验', unpackagedEnvironment ? '当前运行环境没有提供升级包导入与安装能力。' : baseMismatch ? '增量包仅适用于它声明的原始版本。当前安装尚未发生变更。' : phase === 'install-error' ? updateStatus?.message ?? '安装助手未返回失败详情。' : signatureFailure ? '请选择由 PANGEA Desktop 构建生成的签名完整包或补丁包。' : updateStatus?.message ?? updateError ?? descriptions[phase], phase === 'unsupported' ? 'info' : baseMismatch || phase === 'install-error' ? 'warn' : 'danger'))
        } else if (phase === 'status-error') {
          content.push(updateNotice('状态读取失败', '请重新读取最新版本状态。', 'warn'))
        } else if (phase === 'available') {
          content.push(updateNotice(`发现 v${updateStatus.availableVersion}`, '查看更新日志，了解新增功能、问题修复和升级注意事项。', 'info'))
        } else if (phase === 'idle' || phase === 'up-to-date') {
          content.push(node('div', 'callout settings-update-idle', node('div', 'row', settingsIcon('FolderOpen'), h('span', { className: 'small' }, onlineAvailable ? '启动后自动检查；下载与安装均由你确认。也可导入离线 ZIP。' : '选择原始 ZIP 文件，无需提前解压。'))))
        } else {
          content.push(node('div', 'settings-update-progress indeterminate', h('span')))
        }
        if (actionError && phase !== 'status-error' && updateStatus?.phase !== 'error' && updateStatus?.phase !== 'install-error') {
          content.push(updateNotice('操作未完成', actionError))
        } else if (hasError && phase === 'loading') {
          content.push(updateNotice('状态读取失败', updateError, 'danger'))
        }

        const actions = []
        if (helperHandoff) {
          actions.push(updateAction('正在重启…', 'install', true, 'PackageCheck', true))
        } else if (activeBlocked) {
          actions.push(button('查看分析任务', () => service.openPage(scope, 'analysis'), true))
          actions.push(h('button', { type: 'button', className: 'settings-update-return', onClick: () => setBlockedDismissed(true) }, '返回版本设置'))
        } else if (busyInstall && phase === 'downloaded') {
          actions.push(updateAction('正在检查…', 'install', true, 'PackageCheck', true))
        } else if (phase === 'status-error') {
          actions.push(updateAction(busyAction === 'refresh' ? '正在重新读取…' : '重新读取状态', 'refresh', true, 'PackageCheck', busyAction === 'refresh' || !updateAvailable))
        } else if (phase === 'available' && typeof bridge?.showUpdateNotes === 'function') {
          actions.push(button('查看更新日志', () => { void bridge.showUpdateNotes().catch(() => setActionError('更新说明未能打开，请重试。')) }, true))
        } else if (phase === 'downloaded') {
          const baseMatches = updateStatus?.packageType !== 'patch' || !updateStatus.baseVersion || updateStatus.baseVersion === updateStatus.currentVersion
          actions.push(updateAction(busyInstall ? '正在准备重启…' : updateStatus?.message ? '重试安装' : '安装并重启', 'install', true, 'PackageCheck', busyInstall || busyImport || !baseMatches))
          actions.push(updateAction(busyImport ? '正在读取…' : '重新导入', 'import', false, 'FileArchive', busyImport || busyInstall))
        } else if (phase === 'checking' || phase === 'downloading' || busyInstall) {
          actions.push(updateAction(phase === 'downloading' ? (transferring ? '正在下载…' : '正在校验…') : busyInstall ? '正在准备重启…' : '正在读取…', 'import', true, 'PackageCheck', true))
        } else if (phase !== 'unsupported') {
          if (onlineAvailable) actions.push(updateAction('检查在线更新', 'check', true, 'PackageCheck', phase === 'loading' || busyImport || busyInstall))
          actions.push(updateAction(busyImport ? (phase === 'checking' ? '正在读取…' : '正在打开…') : baseMismatch ? '选择兼容升级包' : phase === 'install-error' ? '重新导入升级包' : phase === 'error' ? '重新选择升级包' : '导入升级包', 'import', true, phase === 'error' || baseMismatch ? 'FolderOpen' : 'Upload', phase === 'loading' || !updateAvailable || busyImport || busyInstall))
          if (phase === 'install-error') actions.push(h('button', { type: 'button', className: 'settings-update-return', onClick: () => service.openPage(scope, 'workbench') }, '返回工作台'))
        } else {
          actions.push(updateAction('导入升级包', 'import', true, 'FileArchive', true))
        }

        return h(React.Fragment, null,
          node('div', 'settings-section-head', node('div', '', h('h2', null, '版本与升级'), h('p', null, onlineAvailable ? '从内网获取更新，或导入签名升级包；校验后选择合适的时间安装。' : '导入签名升级包，校验后选择合适的时间安装。'))),
          node('div', 'settings-main-cols',
            h('section', { className: 'panel settings-update-card', 'data-pangea-update-state': phase },
              node('div', 'settings-version-hero', h(ProductMark), node('div', '', h('h3', null, 'PANGEA Desktop'), h('p', null, '当前版本 ', h('strong', null, updateStatus?.currentVersion ?? (hasError ? '读取失败' : '正在读取')), ' · Windows'))),
              node('div', 'divider'), node('div', 'settings-fine-label', 'DESKTOP UPDATE'),
              h('h3', { className: 'settings-update-title' }, phaseTitle),
              h('p', { className: 'settings-update-description' }, helperHandoff ? '安装助手已经接管接下来的版本替换。' : activeBlocked ? '当前仍有分析会话运行，安装与重启未执行。' : busyInstall && phase === 'downloaded' ? '正在检查运行中的分析并准备已验证升级包。' : descriptions[phase] ?? updateStatusCopy(updateStatus)),
              ...content,
              node('div', 'settings-update-actions', ...actions)),
            h('aside', { className: 'panel settings-help', 'aria-label': '升级前了解' },
              h('h2', { className: 'panel-title' }, updateAvailable && phase !== 'unsupported' ? '升级前了解' : '当前环境'),
              h('p', null, updateAvailable && phase !== 'unsupported' ? '使用 PANGEA Desktop 构建生成的原始签名 ZIP。' : unpackagedEnvironment ? '应用内 ZIP 升级仅由已打包的 Windows Desktop 提供。' : updateStatus?.message ?? '应用内 ZIP 升级仅由已打包的 Windows Desktop 提供。'),
              updateAvailable && phase !== 'unsupported' ? h(React.Fragment, null,
                node('div', 'divider'), h('h3', null, '完整包'), h('p', null, '完整校验后准备替换当前版本。'),
                h('h3', null, '增量补丁'), h('p', null, '只接受与当前版本严格匹配的补丁基线。'),
                node('div', 'divider'), h('p', null, '有分析会话运行时，安装与重启会被阻止。可以先完成当前分析。')) : null)))
      }
      const card = (title, description, icon, state, metrics, note, action) => h('section', { className: 'settings-overview-card', 'data-icon': icon },
        node('div', 'settings-overview-head', node('div', 'settings-brand-icon', settingsIcon(icon)), node('div', 'settings-overview-copy', node('div', 'settings-overview-title', h('h3', null, title), state), h('p', null, description)), action),
        metrics, note && node('div', 'settings-overview-foot', node('span', 'settings-form-note', note)))

      const modelCard = card('讨论助手模型', '管理讨论助手的模型和接口。', 'Cpu', null, null, null, button('打开模型设置', openModels, true))
      const executorCard = card('分析执行器', '新建分析时选择外部 Agent 和模型。', 'Activity', badge('创建时检查'), null, null, button('选择分析执行器', () => service.requestRunCreation(scope)))

      const extensionCard = card('MCP 与 Skills', '管理工具服务器、技能与分析授权。', 'Plug', null, null, null,
        h('div',{style:{display:'flex',gap:8,flexWrap:'wrap'}},
        h('button', { type: 'button', className: 'btn', 'data-pangea-native-extensions': 'mcp', onClick: () => openExtensions('mcp') }, '管理 MCP'),
        h('button', { type:'button', className:'btn', 'data-pangea-native-extensions':'skills', onClick:()=>openExtensions('skills') }, '管理 Skills')))
      const versionCard = card('版本与升级', '导入并校验 PANGEA Desktop 签名升级包。', 'PackageCheck', badge('Windows'),
        node('div', 'settings-overview-metrics', node('div', '', node('span', '', '当前版本'), node('strong', '', updateStatus?.currentVersion ?? (updateAvailable ? '待读取' : '未打包'))), node('div', '', node('span', '', '升级状态'), node('strong', '', !updateAvailable ? '当前环境不支持' : actionError ? '读取失败' : !updateStatus ? '正在读取' : updateStatus.phase === 'idle' ? '暂无待安装包' : updateStatusCopy(updateStatus)))),
        '支持完整包与严格匹配基线的增量补丁', button('管理版本', () => setSection('update')))
      const help = node('aside', 'panel settings-help', h('h2', { className: 'panel-title' }, '设置作用范围'), h('p', null, '分析使用外部 Agent，在新建分析中选择并检查就绪状态；讨论助手使用这里配置的内部模型。两类配置分别生效。'), node('div', 'divider'), h('h3', null, '升级你的 Desktop'), h('p', null, '选择原始签名 ZIP，无需提前解压。完成校验后，再决定何时安装并重启。'))
      return node('section', 'pangea-ui pangea-settings-workspace',
        h(productUi.PageHeader, { title: '设置', onBack: () => service.openPage(scope, 'workbench'), backLabel: '返回工作台' }),
        node('div', 'settings-layout', h('nav', { className: 'settings-nav', 'aria-label': '设置分类' },
          [['general', '概览', 'SlidersHorizontal'], ['models', '讨论助手模型', 'Cpu'], ['update', '版本与升级', 'PackageCheck']].map(([id, title, icon]) => h('button', { key: id, type: 'button', className: section === id ? 'active' : '', 'aria-current': section === id ? 'page' : undefined, onClick: () => setSection(id) }, settingsIcon(icon), title))),
          h('div', { key: section, className: 'settings-content' }, section === 'update' ? updatePanel()

            : section === 'models' ? h('div', { 'data-pangea-native-models': true },
              renderFactorySlot('settings.section.view', { id: 'models', close: () => setSection('general') }))
            : node('div', 'settings-groups',
              h('section', { className: 'panel settings-group', 'aria-label': '执行器和模型' }, executorCard, modelCard),
              h('section', { className: 'panel settings-group', 'aria-label': '工具与技能' }, extensionCard),
              h('section', { className: 'panel settings-group', 'aria-label': '版本' }, versionCard),
              help))))
    }

    function assistantGlyph() {
      return lineIcon([
        h('path', { key: 'a', d: 'M4 16.5 8.5 12l3.2 2.8L19.5 6' }),
        h('path', { key: 'b', d: 'M5 4h14v16H5Z' }),
        h('circle', { key: 'c', cx: 8.5, cy: 12, r: 1 }),
      ], 28, 1.8)
    }

    function chinesePhase(value) {
      return { PREPARING: '准备中', PLANNING: '规划中', ANALYZING: '分析中', REVIEWING: '检查分析结果', REVIEW: '检查分析结果', INDEPENDENT_REVIEW: '独立检查', COMPARISON_REVIEW: '对照检查', TARGETED_CLOSURE: '完善结果', COMPLETED: '已完成', COMPLETE: '已完成', FAILED: '需要处理', STOPPED: '已停止', INTERRUPTED: '已中断', PENDING: '等待开始', QUEUED: '等待处理', RUNNING: '运行中', FINALIZING: '保存结果' }[String(value ?? '').toUpperCase()] ?? value
    }

    function AssistantPageHeader({ context, onClose }) {
      const record = context?.activeConversationKind === 'analysis' || context?.activeConversationKind === 'architecture'
      const tabs = [
        ['overview', '概览'],
        ['flows', '业务流程'],
        ...(context?.riskApplicable === false ? [] : [['risks', '风险']]),
        ['cases', '测试用例'],
        ['workflow', '运行过程'],
      ]
      const tabCounts = context?.tabCounts ?? {}
      const title = context?.taskTitle || context?.title || '当前分析'
      return h('header', { 'data-pangea-assistant-page-head': true },
        h('div', { 'data-pangea-assistant-page-title-row': true },
          h('div', null, h('h1', { title }, title)),
          h('button', { type: 'button', 'data-pangea-assistant-back': true, onClick: onClose }, '← 返回任务')),
        h('nav', { 'data-pangea-assistant-task-tabs': true, 'aria-label': '任务页面' }, tabs.map(([type, label]) =>
          h('button', { key: type, type: 'button', 'aria-current': type === (record ? 'workflow' : 'overview') ? 'page' : undefined,
            onClick: () => { onClose(); context?.onOpenTab?.(type) },
          }, label, Number.isFinite(tabCounts[type]) ? h('small', null, ` ${tabCounts[type]}`) : null))))
    }

    function AssistantHeader({ context }) {
      const [detailsExpanded, setDetailsExpanded] = React.useState(false)
      const [pending, setPending] = React.useState(null)
      const [failure, setFailure] = React.useState(null)
      const operationRef = React.useRef(null)
      const percent = Number.isFinite(context?.percent) ? Math.max(0, Math.min(100, context.percent)) : undefined
      const conversations = Array.isArray(context?.conversations) ? context.conversations : []
      const activeConversation = conversations.find(item => item.conversation_id === context?.activeConversationId)
      const kind = activeConversation?.kind ?? context?.activeConversationKind
      const kindLabel = item => item.kind_label || ({ analysis: '分析记录', architecture: '图表', assistant: '讨论' }[item.kind] ?? '讨论')
      const discussionContext = context?.discussionContext ?? {}
      const focus = discussionContext.focus
      const relatedItems = Array.isArray(discussionContext.relatedItems) ? discussionContext.relatedItems : []
      const relatedCases = relatedItems.filter(item => item.kind === 'case')
      const relatedLinks = relatedCases.length > 1
        ? [{ kind: 'cases', id: '', label: `测试用例（${relatedCases.length}） ↗` }, ...relatedItems.filter(item => item.kind !== 'case')]
        : relatedItems
      const sources = Array.isArray(discussionContext.sources) ? discussionContext.sources : []
      const analysisConversation = conversations.find(item => item.kind === 'analysis' && item.session_id
        && (!context.ownerSessionId || item.session_id === context.ownerSessionId))
      const pendingType = context?.conversationPending || (pending?.taskId === context?.taskId ? pending?.type : '')
      const busy = Boolean(pendingType)
      const error = !busy && context?.taskId && failure?.taskId === context.taskId ? failure.message : ''
      const taskTitle = context?.taskTitle || context?.title || '选择一个分析任务'
      const runAction = async (type, conversationId) => {
        if (!context?.taskId || busy || operationRef.current?.taskId === context.taskId) return
        const callback = type === 'create' ? context.onCreateConversation : context.onSelectConversation
        if (typeof callback !== 'function' || (type === 'select' && conversationId === context.activeConversationId)) return
        const operation = { taskId: context.taskId, type, conversationId }
        operationRef.current = operation
        setPending(operation)
        setFailure(null)
        try {
          await callback(conversationId)
        } catch (reason) {
          if (operationRef.current === operation) setFailure({ taskId: operation.taskId,
            message: `${type === 'create' ? '新建讨论失败' : '切换会话失败'}：${reason?.message || String(reason)}` })
        } finally {
          if (operationRef.current === operation) {
            operationRef.current = null
            setPending(null)
          }
        }
      }
      const feedback = busy ? pendingType === 'create' ? '正在创建讨论会话…' : '正在切换会话…'
        : error || (kind === 'analysis' ? '分析记录只读；可新建讨论，继续提问。'
          : kind === 'architecture' ? '当前图表的生成记录。' : '讨论会话，可以继续提问。')
      const conversationTitle = activeConversation?.display_title || activeConversation?.title || '新讨论'
      if (kind === 'assistant') return h('aside', { 'data-pangea-assistant-head': true, 'data-conversation-kind': kind, 'aria-label': 'AI 助手当前任务' },
        h('div', { 'data-pangea-assistant-discussion-top': true },
          h('div', null,
            h('h2', null, '讨论当前分析'),
            h('p', { title: `${taskTitle} · ${conversationTitle}` }, `${taskTitle} · ${conversationTitle}`)),
          h('div', { 'data-pangea-assistant-discussion-controls': true },
            h('div', { 'data-pangea-assistant-session-badge': true },
              h('span', { 'aria-hidden': 'true' }, '讨论会话'),
              h('select', { 'data-pangea-assistant-select': true, 'aria-label': '切换任务会话',
                disabled: busy || !conversations.length, value: context?.activeConversationId ?? '',
                onChange: event => runAction('select', event.target.value),
              }, conversations.map(item => h('option', { key: item.conversation_id, value: item.conversation_id }, `${kindLabel(item)} · ${item.display_title || item.title}`)))),
            h('div', { 'data-pangea-assistant-discussion-actions': true },
              h('button', { type: 'button', 'data-pangea-assistant-new': true, disabled: busy || !context?.taskId,
                onClick: () => runAction('create') }, pendingType === 'create' ? '创建中…' : '新建讨论')))),
        h('div', { 'data-pangea-assistant-discussion-callout': true },
          lineIcon([h('path', { key: 'link', d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }), h('path', { key: 'chain', d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' })], 16),
          `上下文：当前任务 / ${discussionContext.runId || context?.runId ? `RUN ${String(discussionContext.runId || context.runId).replace(/^run[-_ ]/i, '')}` : '待启动'}${focus ? ` / ${focus.kind === 'risk' ? '风险' : '用例'} ${focus.id}` : ''}`,
          h('button', {
            type: 'button', 'data-pangea-assistant-context-toggle': true, 'aria-expanded': detailsExpanded,
            onClick: () => setDetailsExpanded(!detailsExpanded),
          }, detailsExpanded ? '收起详情' : '查看详情')),
        h('div', { 'data-pangea-assistant-right': true, 'data-expanded': detailsExpanded },
        h('section', { 'data-pangea-assistant-context': true, 'aria-label': '当前分析上下文' },
          h('h3', null, '当前上下文'),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '任务'), h('strong', null, taskTitle)),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '运行'), h('strong', null, discussionContext.runId ? `RUN ${String(discussionContext.runId).replace(/^run[-_ ]/i, '')}` : '待启动')),
          focus ? h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '关注对象'), h('strong', null, `${focus.id} · ${focus.title}`)) : null,
          analysisConversation ? h('button', { type: 'button', 'data-pangea-assistant-analysis-record': true, disabled: busy,
            onClick: () => runAction('select', analysisConversation.conversation_id) }, '查看分析记录 ↗') : null),
        h('section', { 'data-pangea-assistant-related': true, 'aria-label': '相关内容' },
          h('h3', null, '相关内容'),
          focus ? h('button', { type: 'button', onClick: () => context.onNavigateTo?.(focus.kind, focus.id) }, focus.kind === 'risk' ? '风险详情 ↗' : '用例详情 ↗') : null,
          ...relatedLinks.map(item => h('button', { key: `${item.kind}:${item.id}`, type: 'button', onClick: () => context.onNavigateTo?.(item.kind, item.id) }, item.label)),
          ...sources.map((item, index) => h('button', { key: `${item.location}:${index}`, type: 'button', onClick: () => context.onOpenSource?.(item.location), title: item.location }, item.label)))),
        h('p', { 'data-pangea-assistant-discussion-status': true, role: 'status' }, feedback),
        error ? h('p', { role: 'alert', 'data-pangea-assistant-discussion-error': true }, error) : null)
      return h('aside', { 'data-pangea-assistant-head': true, 'data-conversation-kind': kind || 'analysis', 'aria-label': 'AI 助手当前任务' },
        h('div', { 'data-pangea-assistant-title': true }, h('span', null, kind === 'assistant' ? '讨论当前分析' : 'AI 助手')),
        h('div', { 'data-pangea-assistant-card': true },
          h('span', { 'data-pangea-assistant-icon': true }, assistantGlyph()),
          h('span', { style: { minWidth: 0 } },
            h('span', { 'data-pangea-assistant-section-label': true }, '当前任务'),
            h('span', { 'data-pangea-assistant-name': true, style: { display: 'block' }, title: taskTitle }, taskTitle),
            context?.target ? h('span', { 'data-pangea-assistant-meta': true }, [context.repository, context.target].filter(Boolean).join(' · ')) : null)),
        context?.taskId ? h('section', { 'data-pangea-assistant-context': true, 'aria-label': '当前分析上下文' },
          h('div', { 'data-pangea-assistant-context-heading': true }, '当前上下文'),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '运行'), h('strong', null, discussionContext.runId ? `RUN ${discussionContext.runId}` : '待启动')),
          focus ? h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, focus.kind === 'risk' ? '关注风险' : '关注用例'), h('strong', null, `${focus.id} · ${focus.title}`)) : null,
          relatedItems.length ? h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '关联内容'),
            h('div', { 'data-pangea-assistant-context-links': true }, relatedItems.map(item => h('button', {
              key: `${item.kind}:${item.id}`, type: 'button', onClick: () => context.onNavigateTo?.(item.kind, item.id),
            }, item.label)))) : null,
          sources.length ? h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '源码依据'),
            h('div', { 'data-pangea-assistant-context-links': true }, sources.map((item, index) => h('button', {
              key: `${item.location}:${index}`, type: 'button', onClick: () => context.onOpenSource?.(item.location), title: item.location,
            }, item.label)))) : null,
          kind === 'assistant' && analysisConversation ? h('button', {
            type: 'button', 'data-pangea-assistant-analysis-record': true, disabled: busy,
            onClick: () => runAction('select', analysisConversation.conversation_id),
          }, '查看分析记录') : null) : null,
        h('div', { 'data-pangea-assistant-conversations': true, 'aria-busy': busy },
          h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '当前会话'),
            h('div', { 'data-pangea-assistant-actions': true },
              h('select', {
                'data-pangea-assistant-select': true,
                'aria-label': '切换任务会话',
                disabled: busy || !conversations.length,
                value: context?.activeConversationId ?? '',
                onChange: event => runAction('select', event.target.value),
              }, conversations.length
                ? conversations.map(item => h('option', { key: item.conversation_id, value: item.conversation_id }, `${kindLabel(item)} · ${item.display_title || item.title}`))
                : h('option', { value: '' }, '尚未创建会话')),
              h('button', { type: 'button', 'data-pangea-assistant-new': true,
                disabled: busy || !context?.taskId,
                onClick: () => runAction('create'),
              }, lineIcon([
                h('path', { key: 'outline', d: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8A8.5 8.5 0 0 1 12.5 3H13' }),
                h('path', { key: 'horizontal', d: 'M17 3v8' }), h('path', { key: 'vertical', d: 'M13 7h8' }),
              ], 14), pendingType === 'create' ? '创建中…' : '新建讨论'))),
          context?.phase && kind !== 'assistant' ? h('div', { 'data-pangea-assistant-meta': true },
            `${chinesePhase(context.phase)}${kind === 'analysis' && percent !== undefined ? ` · ${percent}%` : ''}`) : null,
          h('p', { 'data-pangea-assistant-feedback': error ? 'error' : 'status', role: error ? 'alert' : 'status', 'aria-live': 'polite' },
            !busy && !error && kind === 'analysis'
              ? [h('strong', { key: 'heading' }, '本次分析记录为只读'), h('span', { key: 'description' }, '这里显示执行阶段的可见记录。继续提问时，新建讨论会话并带入当前上下文。')]
              : feedback)))
    }

    function shouldShowAssistantProcess(context) {
      return Boolean(context?.taskId) && (!context.activeConversationKind && !context.activeConversationId && !context.activeConversationSessionId
        || context.activeConversationKind === 'analysis'
        || context.activeConversationKind === 'architecture'
        || (!context.activeConversationKind && context.activeConversationSessionId === context.ownerSessionId))
    }

    function AssistantProcess({ context }) {
      if (!shouldShowAssistantProcess(context)) return null
      const process = context.process ?? {}
      const lastActivity = process.last_activity_at ? new Date(process.last_activity_at).getTime() : NaN
      const activityAge = Number.isFinite(lastActivity) ? Math.max(0, Date.now() - lastActivity) : NaN
      const activityLabel = !Number.isFinite(activityAge) ? '' : activityAge < 60000
        ? `${Math.max(1, Math.round(activityAge / 1000))} 秒前`
        : activityAge < 3600000 ? `${Math.round(activityAge / 60000)} 分钟前`
          : activityAge < 86400000 ? `${Math.round(activityAge / 3600000)} 小时前`
            : new Date(lastActivity).toLocaleString('zh-CN')
      const events = Array.isArray(process.events) ? [...process.events].reverse() : []
      const output = typeof process.output === 'string' && process.output.trim() !== ''
        ? process.output
        : '等待 Agent 产生可显示的过程输出…'
      const status = process.status ?? 'preparing'
      const statusLabel = {
        preparing: '准备中', pending: '等待开始', finalizing: '保存结果', starting: '正在启动', queued: '排队中', running: context.activeConversationKind === 'architecture' ? '生成中' : '运行中', stopping: '正在停止',
        completed: '已完成', failed: '失败', killed: '已停止', stopped: '已停止', interrupted: '已中断',
      }[status] ?? chinesePhase(status)
      return h(React.Fragment, null,
        h('section', { 'data-pangea-assistant-process': true, 'aria-label': '当前任务分析过程' },
        h('div', { 'data-pangea-assistant-process-head': true },
          h('span', null, h('strong', null, context.activeConversationKind === 'architecture' ? '图表生成 · 执行记录' : '源码区域分析 · 执行记录'),
            context.runId ? h('small', { 'data-pangea-assistant-process-run': true }, `RUN ${String(context.runId).replace(/^run[-_ ]/i, '')}${context?.sourceFileCount ? ` · ${context.sourceFileCount} 个文件` : ''}${context?.sourceFrozen ? ' · 冻结源码' : ''}`) : null),
          h('span', { 'data-pangea-assistant-process-status': status }, statusLabel)),
        process.error ? h('div', { 'data-pangea-assistant-process-error': true, role: 'alert' }, process.error) : null,
        events.length ? h('ol', { 'data-pangea-assistant-process-events': true }, events.map((event, index) =>
          h('li', { key: `${event.at ?? index}:${event.stage ?? index}`, 'data-pangea-assistant-process-event': true },
            h('span', { 'data-pangea-assistant-process-dot': true, 'aria-hidden': true }),
            h('div', null,
              h('strong', null, event.label ?? chinesePhase(event.stage) ?? '运行事件'),
              event.summary ? h('div', { 'data-pangea-assistant-process-summary': true }, event.summary) : null,
              event.source ? h('code', null, event.source) : null,
              event.flowId && context.onNavigateTo ? h('button', { type: 'button', 'data-pangea-assistant-process-flow': true,
                onClick: () => context.onNavigateTo('flow', event.flowId) }, '查看对应流程 ↗') : null),
            event.at ? h('time', { dateTime: String(event.at) }, new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false })) : null))) : null,
        h('details', { 'data-pangea-assistant-process-raw': true, open: !events.length },
          h('summary', null, '打开原始记录'),
          h('div', { 'data-pangea-assistant-process-output': true }, context.renderProcessOutput ? context.renderProcessOutput(output) : output))),
        h('footer', { 'data-pangea-assistant-process-footer': true },
          h('span', null, activityLabel ? `最近活动 · ${activityLabel}` : ''),
          h('button', { type: 'button', onClick: () => context.onOpenTab?.('workflow') }, '← 返回运行过程')))
    }

    function assistantSessionId(context) {
      if (!context?.taskId || !context.activeConversationSessionId) return null
      const conversation = context.conversations?.find(item => item.conversation_id === context.activeConversationId)
      if (!conversation || conversation.session_id !== context.activeConversationSessionId) return null
      // A retry can still list the previous analysis conversation before its
      // new owner session has been bound. Do not reopen that old attempt.
      if (conversation.kind === 'analysis' && context.attemptId && conversation.session_id !== context.ownerSessionId) return null
      return conversation.session_id
    }

    // Analysis records remain read-only. Only discussion sessions route to
    // the native composer. The business process view never edits DSH DOM.
    function TaskAssistant({ context, service, onClose }) {
      const sessionId = assistantSessionId(context)
      const routed = {
        ...context,
        onOpenTab: type => { onClose(); context.onOpenTab?.(type) },
        onNavigateTo: (type, id) => { onClose(); context.onNavigateTo?.(type, id) },
      }
      return h('section', { 'data-pangea-task-panel': true, 'aria-label': '任务助手' },
        h(AssistantPageHeader, { context: routed, onClose }),
        h(AssistantHeader, { context: routed }),
        shouldShowAssistantProcess(routed)
          ? h(AssistantProcess, { context: routed })
          : sessionId && context.activeConversationKind === 'assistant' ? h('button', {
            type: 'button', 'data-pangea-discussion-open': true, onClick: () => service.openSession(sessionId),
          }, '在会话中继续讨论') : null)
    }

    function ProductShell({ service, workspaces, page, scope, children }) {
      const selectedTaskId = React.useSyncExternalStore(service.subscribeTaskSelection, service.getSelectedTaskId, service.getSelectedTaskId)
      const workspaceList = React.useSyncExternalStore(
        React.useCallback(listener => workspaces?.list?.subscribe(listener) ?? (() => {}), [workspaces]),
        React.useCallback(() => workspaces?.list?.getSnapshot() ?? null, [workspaces]),
      )
      const productStateKey = scope.cwd
      const initialProductState = productStateByWorkspace.get(productStateKey) ?? DEFAULT_PRODUCT_STATE
      const [systemState, setSystemState] = React.useState(initialProductState.systemState)
      const [cachedAssistantContext, setAssistantContext] = React.useState(null)
      const assistantContext = cachedAssistantContext
        && (!selectedTaskId || cachedAssistantContext.taskId === selectedTaskId)
        && (!scope?.cwd || cachedAssistantContext.workspaceKey === scope.cwd)
        ? cachedAssistantContext : null

      const [assistantOpen, setAssistantOpen] = React.useState(false)
      const assistantVisible = page.id === 'analysis' && Boolean(assistantContext?.taskId)
      React.useEffect(() => { setAssistantOpen(false) }, [page.id, assistantContext?.taskId])
      React.useEffect(() => {
        const open = () => setAssistantOpen(true)
        window.addEventListener('pangea:open-assistant', open)
        return () => window.removeEventListener('pangea:open-assistant', open)
      }, [])
      React.useLayoutEffect(() => {
        const cached = productStateByWorkspace.get(productStateKey)
        if (cached) {
          setSystemState(cached.systemState)
        }
        const remember = patch => {
          const next = { ...(productStateByWorkspace.get(productStateKey) ?? DEFAULT_PRODUCT_STATE), ...patch }
          productStateByWorkspace.set(productStateKey, next)
          return next
        }
        const onSystemState = event => {
          const next = event.detail ?? DEFAULT_PRODUCT_STATE.systemState
          remember({ systemState: next })
          setSystemState(next)
        }
        const onRunContext = event => {
          const next = event.detail ?? null
          setAssistantContext(next)
        }
        window.addEventListener('pangea:system-state', onSystemState)
        window.addEventListener('pangea:run-context', onRunContext)
        return () => {
          window.removeEventListener('pangea:system-state', onSystemState)
          window.removeEventListener('pangea:run-context', onRunContext)
        }
      }, [productStateKey])
      return h('div', { 'data-pangea-shell': true },
        h(ProductHeader, { service, scope, workspaceList, systemState: managementPages.has(page.id) ? null : systemState, assistantVisible, assistantOpen,
          onToggleAssistant: () => setAssistantOpen(open => !open),
        }),
        h('main', { 'data-pangea-page': page.id },
          h('div', { 'data-pangea-product-content': true, hidden: assistantVisible && assistantOpen }, children),
          assistantVisible && assistantOpen ? h(TaskAssistant, {
            context: assistantContext, service, onClose: () => setAssistantOpen(false),
          }) : null))
    }

    function nativePageId(pageId) {
      return `${PAGE_PREFIX}${pageId}`
    }

    function pageIsAvailable(page, scope) {
      return typeof page?.available !== 'function' || page.available(undefined, scope) !== false
    }

    function showProductPageInNavigation(page, scope) {
      return ['workbench', 'analysis', 'assets'].includes(page?.id) || pageIsAvailable(page, scope)
    }

    // Equivalent to the DSH session file grammar. The native file service resolves
    // relative paths against the target session on the host.
    function sessionFileAddress(sessionId, path) {
      const encode = value => encodeURIComponent(value).replace(/%3A/gi, ':')
      const segments = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').split('/').map(encode)
      return 'dsh-resource://file/session/' + encode(sessionId) + '/' + segments.join('/')
    }

    function productScope(sessionId, sessions, workspaces) {
      if (!sessionId) return null
      const visited = new Set()
      let cursor = sessionId
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor)
        const row = sessions.byId[cursor]
        const workspace = workspaces.items.find(item => item.sessionIds.includes(cursor))
        const cwd = row?.cwd || workspace?.path
        if (cwd) return { sessionId, cwd, workspaceId: workspace?.workspaceId }
        cursor = row?.parentId
      }
      return null
    }

    function createPangeaService(ctx) {
      const pages = new Map()
      const listeners = new Set()
      const runDraftListeners = new Set()
      const injectionDraftListeners = new Set()
      const liveVerificationDraftListeners = new Set()
      const taskSelectionListeners = new Set()
      let sequence = 0
      let revision = 0
      let defaultPageId
      let snapshot = Object.freeze({ revision, pages: Object.freeze([]) })
      let runDraft = Object.freeze({ revision: 0, requestId: 0, intent: 'create', runId: null, assetIds: Object.freeze([]) })
      let injectionDraft = Object.freeze({ revision: 0, requestId: 0, runId: null, taskId: null, caseKeys: Object.freeze([]) })
      let liveVerificationDraft = Object.freeze({ revision: 0, requestId: 0, mode: 'fault_injection', runId: null, faultInjectionTaskId: null, faultInjectionBuildId: null, targets: Object.freeze([]) })
      let nextHandoff = 0
      let selectedTaskId
      const lastPageBySession = new Map()
      let noSessionPage = 'workspaces'

      // Drafts and task IDs belong to one working directory. Moving to a
      // different DSH workspace must not open the previous project's task.
      const empty = { runDraft, injectionDraft, liveVerificationDraft }
      const workspaceState = new Map()
      let currentWorkspace
      function syncWorkspace() {
        const scope = productScope(current.getSnapshot().key, ctx.sessions.list.getSnapshot(), ctx.workspaces.list.getSnapshot())
        if (!scope || scope.cwd === currentWorkspace) return
        if (currentWorkspace) workspaceState.set(currentWorkspace, {
          runDraft, injectionDraft, liveVerificationDraft, selectedTaskId,
        })
        currentWorkspace = scope.cwd
        const saved = workspaceState.get(scope.cwd) ?? empty
        runDraft = saved.runDraft
        injectionDraft = saved.injectionDraft
        liveVerificationDraft = saved.liveVerificationDraft
        selectedTaskId = saved.selectedTaskId
        for (const group of [runDraftListeners, injectionDraftListeners, liveVerificationDraftListeners, taskSelectionListeners]) {
          for (const listener of [...group]) listener()
        }
        rebuild()
      }

      const tools = { editor: 'files', terminal: 'terminal', browser: 'browser' }
      const current = ctx.uiSession.adapter.current
      const openSession = id => ctx.uiWorkspace.openSession(id)
      const toolAvailable = type => Boolean(tools[type] && ctx.sidebarRightTabs.get(tools[type]))

      function registerProductSession(sessionId, pageId) {
        if (typeof sessionId !== 'string' || !sessionId.trim()) return false
        if (pages.has(pageId)) lastPageBySession.set(sessionId, pageId)
        return true
      }

      function activePage(scope) {
        if (!scope?.sessionId) return pages.get(noSessionPage)
        const page = pages.get(lastPageBySession.get(scope.sessionId))
        return page && pageIsAvailable(page, scope) ? page : pages.get(defaultPageId)
      }

      function rebuild() {
        revision += 1
        const ordered = [...pages.values()].sort((left, right) =>
          (left.order ?? 100) - (right.order ?? 100)
          || left.sequence - right.sequence
          || left.id.localeCompare(right.id))
        snapshot = Object.freeze({ revision, pages: Object.freeze(ordered) })
        for (const listener of [...listeners]) listener()
      }

      function registerPage(descriptor) {
        if (!descriptor || typeof descriptor.id !== 'string' || descriptor.id.trim() === '') {
          throw new TypeError('PANGEA page id must be a non-empty string')
        }
        if ((typeof descriptor.title !== 'string' && typeof descriptor.title !== 'function') || typeof descriptor.component !== 'function') {
          throw new TypeError(`PANGEA page "${descriptor.id}" requires title and component`)
        }
        const id = descriptor.id.trim()
        if (pages.has(id)) throw new Error(`PANGEA page id already registered: ${id}`)
        if (descriptor.default === true && defaultPageId && defaultPageId !== id) {
          throw new Error(`PANGEA default page already registered: ${defaultPageId}`)
        }
        const nativeId = nativePageId(id)
        const page = Object.freeze({ ...descriptor, id, nativeId, sequence: sequence++ })
        pages.set(id, page)

        if (descriptor.default === true) defaultPageId = id
        rebuild()
        let disposed = false
        return () => {
          if (disposed) return
          disposed = true
          if (pages.get(id) !== page) return

          for (const [sessionId, activeId] of lastPageBySession) {
            if (activeId === id) lastPageBySession.delete(sessionId)
          }
          pages.delete(id)
          if (defaultPageId === id) defaultPageId = undefined
          rebuild()
        }
      }

      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      function getSnapshot() { return snapshot }
      function getPages() { return snapshot.pages }

      function getRunDraft() { return runDraft }

      function updateRunDraft(patch = {}) {
        const assetIds = Array.isArray(patch.assetIds)
          ? [...new Set(patch.assetIds.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
          : [...runDraft.assetIds]
        runDraft = Object.freeze({
          ...runDraft,
          ...patch,
          revision: runDraft.revision + 1,
          assetIds: Object.freeze(assetIds),
        })
        for (const listener of [...runDraftListeners]) listener()
        return runDraft
      }

      function subscribeRunDraft(listener) {
        runDraftListeners.add(listener)
        return () => runDraftListeners.delete(listener)
      }

      function selectTask(taskId) {
        const next = typeof taskId === 'string' && taskId.trim() !== '' ? taskId.trim() : undefined
        if (next === selectedTaskId) return selectedTaskId
        selectedTaskId = next
        for (const listener of [...taskSelectionListeners]) listener()
        return selectedTaskId
      }

      function getSelectedTaskId() { return selectedTaskId }

      function subscribeTaskSelection(listener) {
        taskSelectionListeners.add(listener)
        return () => taskSelectionListeners.delete(listener)
      }

      function openPage(scope, pageId) {
        const page = pages.get(pageId)
        if (!page || !pageIsAvailable(page, scope)) return false
        const sessionId = scope?.sessionId ?? current.getSnapshot().key
        if (!sessionId) {
          if (!managementPages.has(page.id)) return false
          noSessionPage = page.id
        } else {
          if (!registerProductSession(sessionId, page.id)) return false
          if (current.getSnapshot().key !== sessionId) openSession(sessionId)
        }
        if (ctx.layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) ctx.layout.selectPanel(PANEL_ID)
        rebuild()
        return true
      }

      function openTool(scope, type, { path } = {}) {
        if (!scope?.sessionId || !toolAvailable(type)) return false
        const id = scope.sessionId
        // The right column belongs to the selected conversation. Switch the
        // central view first, then let its native tab store mount before opening.
        if (current.getSnapshot().key !== id) openSession(id)
        else ctx.layout.selectPanel(null)
        requestAnimationFrame(() => {
          if (ctx.sidebarRight.mounted.getSnapshot() !== id) return
          if (type === 'editor' && path) ctx.sidebarRight.openResource(sessionFileAddress(id, path))
          else ctx.sidebarRight.openTab(tools[type])
        })
        return true
      }

      function openFile(scope, path) {
        return typeof path === 'string' && Boolean(path.trim()) && openTool(scope, 'editor', { path })
      }

      function requestRunCreation(scope, patch = {}) {
        updateRunDraft({ ...patch, intent: 'create', runId: null, requestId: runDraft.requestId + 1 })
        return openPage(scope, 'analysis')
      }

      function requestRunSelection(scope, runId) {
        const value = typeof runId === 'string' ? runId.trim() : ''
        if (!value) return false
        updateRunDraft({ intent: 'select-run', runId: value, requestId: runDraft.requestId + 1 })
        return openPage(scope, 'analysis')
      }

      function getInjectionDraft() { return injectionDraft }
      function updateInjectionDraft(patch = {}) {
        const caseKeys = Array.isArray(patch.caseKeys)
          ? [...new Set(patch.caseKeys.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean))]
          : [...injectionDraft.caseKeys]
        injectionDraft = Object.freeze({ ...injectionDraft, ...patch, revision: injectionDraft.revision + 1, caseKeys: Object.freeze(caseKeys) })
        for (const listener of [...injectionDraftListeners]) listener()
        return injectionDraft
      }
      function subscribeInjectionDraft(listener) { injectionDraftListeners.add(listener); return () => injectionDraftListeners.delete(listener) }
      function requestFaultInjection(scope, patch = {}) {
        if (!pages.has('injection')) return false
        updateInjectionDraft({
          runId: null, taskId: null, reuseTaskId: null, openTaskId: null, buildId: null, caseKeys: [],
          ...patch, workspace: scope?.cwd, requestId: ++nextHandoff,
        })
        return openPage(scope, 'injection')
      }
      // A later tab mount must not replay a navigation. The current panel keeps
      // its own immutable copy for the lifetime of the selection or draft.
      function consumeInjectionDraft(requestId) {
        if (requestId && requestId === injectionDraft.requestId) {
          injectionDraft = Object.freeze({ revision: injectionDraft.revision, requestId: 0, caseKeys: Object.freeze([]) })
        }
      }

      function getLiveVerificationDraft() { return liveVerificationDraft }
      function publishLiveVerificationDraft(draft) {
        liveVerificationDraft = Object.freeze(draft)
        for (const listener of [...liveVerificationDraftListeners]) listener()
        return liveVerificationDraft
      }
      function updateLiveVerificationDraft(patch = {}) {
        const targets = Array.isArray(patch.targets) ? Object.freeze([...patch.targets]) : liveVerificationDraft.targets
        return publishLiveVerificationDraft({ ...liveVerificationDraft, ...patch, revision: liveVerificationDraft.revision + 1, targets })
      }
      function subscribeLiveVerificationDraft(listener) { liveVerificationDraftListeners.add(listener); return () => liveVerificationDraftListeners.delete(listener) }
      function requestLiveVerification(scope, patch = {}) {
        // Older companions can configure an environment inside verification,
        // but interpret an unknown view_environment request as a new task.
        const viewEnvironment = patch.mode === 'view_environment'
        if (viewEnvironment && (typeof patch.environmentId !== 'string' || !patch.environmentId.trim())) return false
        const pageId = viewEnvironment || (patch.mode === 'configure_environment' && pages.has('environments'))
          ? 'environments' : 'execution'
        if (!pages.has(pageId)) return false
        updateLiveVerificationDraft({
          mode: 'fault_injection', name: '', runId: null, verifyId: null, environmentId: null, faultInjectionTaskId: null,
          faultInjectionBuildId: null, taskBuildId: null, targets: [], caseKeys: [],
          ...patch, workspace: scope?.cwd, requestId: ++nextHandoff,
        })
        return openPage(scope, pageId)
      }
      function consumeLiveVerificationDraft(requestId) {
        if (requestId && requestId === liveVerificationDraft.requestId) {
          // Both native pages may stay mounted. Clear the pending request in both.
          publishLiveVerificationDraft({ revision: liveVerificationDraft.revision, requestId: 0, targets: Object.freeze([]) })
        }
      }

      return Object.freeze({
        activePage, openSession, toolAvailable, refreshTools: rebuild, syncWorkspace,
        ui: productUi,
        registerPage,
        openPage,
        openTool,
        openFile,
        getPages,
        subscribe,
        getRunDraft,
        updateRunDraft,
        subscribeRunDraft,
        requestRunCreation,
        requestRunSelection,
        getInjectionDraft,
        updateInjectionDraft,
        subscribeInjectionDraft,
        requestFaultInjection,
        consumeInjectionDraft,
        getLiveVerificationDraft,
        updateLiveVerificationDraft,
        subscribeLiveVerificationDraft,
        requestLiveVerification,
        consumeLiveVerificationDraft,
        registerProductSession,
        selectTask,
        getSelectedTaskId,
        subscribeTaskSelection,
        getSnapshot,

      })
    }

    function useSource(source) {
      return React.useSyncExternalStore(
        React.useCallback(subscribe => source.subscribe(subscribe), [source]),
        React.useCallback(() => source.getSnapshot(), [source]),
      )
    }

    function PageStack({ page, service, scope, renderFactorySlot, useRemoteAccess }) {
      // Keep the user's unsaved form fields when switching business pages.
      // React disconnects effects for hidden pages, including polling requests.
      const [visited, setVisited] = React.useState([page.id])
      const ids = visited.includes(page.id) ? visited : [...visited, page.id]
      React.useLayoutEffect(() => {
        if (!visited.includes(page.id)) setVisited(previous => [...new Set([...previous, page.id])])
      }, [page.id, visited])
      return service.getPages().filter(item => ids.includes(item.id)).map(item => {
        const visible = item.id === page.id
        return h(React.Activity, { key: item.id, mode: visible ? 'visible' : 'hidden' },
          h(item.component, { visible, scope, service, renderFactorySlot, useRemoteAccess }))
      })
    }

    function NativePanel({ ctx, service, renderFactorySlot, useRemoteAccess }) {
      const { key: sessionId } = useSource(ctx.uiSession.adapter.current)
      const sessions = useSource(ctx.sessions.list)
      const workspaces = useSource(ctx.workspaces.list)
      useSource(service)
      const scope = React.useMemo(() => productScope(sessionId, sessions, workspaces), [sessionId, sessions, workspaces])
      const page = service.activePage(scope)
      if (!page) {
        return h('section', { role: 'status', style: { padding: 28 } },
          h('h2', null, 'PANGEA'),
          h('p', null, '正在加载工作台…'))
      }
      const binding = scope ?? {sessionId:null, cwd:'', workspaceId:null}
      return h(ProductShell, { key: binding.cwd, service, workspaces: ctx.workspaces, page, scope:binding },
        h(PageStack, { page, scope:binding, service, renderFactorySlot, useRemoteAccess }))
    }

    // Wait for DSH's initial navigation to commit. A crash handoff only
    // selects an existing conversation; it never creates or resumes a job.
    function initialNavigation(ctx, service) {
      const current = ctx.uiSession.adapter.current
      const panel = ctx.layout.panelInfo
      let initial, committing, stopped = false
      const cleanup = []
      const stop = () => {
        stopped = true
        for (const dispose of cleanup.splice(0)) dispose()
      }
      const unchanged = () => !stopped && current.getSnapshot().key === initial && panel.getSnapshot().activePanelId === null
      const workbench = () => {
        const show = unchanged()
        stop()
        if (show) ctx.layout.selectPanel(PANEL_ID)
      }
      const bridge = globalThis.__PANGEA_INITIAL_CHAT__
      if (bridge?.take) {
        // Input while the native workspace is still being restored also wins.
        for (const event of ['pointerdown', 'keydown']) {
          globalThis.addEventListener?.(event, stop, true)
          cleanup.push(() => globalThis.removeEventListener?.(event, stop, true))
        }
      }
      async function restore() {
        if (!unchanged()) return stop()
        if (!bridge?.take) return workbench()
        // Neither a missing IPC reply nor a stale catalog can block startup.
        let timeout = setTimeout(workbench, 2000)
        cleanup.push(() => clearTimeout(timeout), panel.subscribe(() => { if (!unchanged()) stop() }))
        let target
        try { target = await bridge.take() } catch { return workbench() }
        if (!unchanged()) return stop()
        const { workspaceId, sessionId, taskId } = target ?? {}
        if (![workspaceId, sessionId, taskId].every(id => typeof id === 'string' && id.trim())) return workbench()
        // IPC and the native catalogs become ready independently. Do not spend
        // the catalog budget waiting for the one-shot desktop reply.
        clearTimeout(timeout)
        timeout = setTimeout(workbench, 12000)
        const tryOpen = () => {
          if (!unchanged()) return stop()
          const spaces = ctx.workspaces.list.getSnapshot()
          const sessions = ctx.sessions.list.getSnapshot()
          if (spaces.phase !== 'ready' || sessions.phase !== 'ready') return
          const space = spaces.items.find(item => item.workspaceId === workspaceId)
          if (!space || spaces.archivedSessionIds.includes(sessionId)) return workbench()
          // byId also contains retained subagents. Only ids is the Host list.
          if (!space.sessionIds.includes(initial) || !space.sessionIds.includes(sessionId) || !sessions.ids.includes(sessionId)) return
          const row = sessions.byId[sessionId]
          if (row?.id !== sessionId || row.origin === 'side' || row.origin === 'subagent' ||
              (row.cwd && row.cwd !== space.path)) return workbench()
          stop()
          try {
            ctx.uiWorkspace.openSession(sessionId)
          } catch {
            if (current.getSnapshot().key === initial && panel.getSnapshot().activePanelId === null) ctx.layout.selectPanel(PANEL_ID)
            return
          }
          if (current.getSnapshot().key === sessionId) service.selectTask(taskId)
        }
        cleanup.push(ctx.sessions.list.subscribe(tryOpen), ctx.workspaces.list.subscribe(tryOpen))
        tryOpen()
      }
      const onCurrent = () => {
        const key = current.getSnapshot().key
        if (stopped || committing === key) return
        if (initial || (committing && key)) return stop()
        // A transient retain may disappear before replaceMain commits. Only
        // the first stable native selection is eligible for a startup handoff.
        committing = key
        if (!key) return
        queueMicrotask(() => {
          if (stopped || initial || committing !== key || current.getSnapshot().key !== key) return
          initial = key
          void restore()
        })
      }
      cleanup.push(current.subscribe(onCurrent))
      onCurrent()
      return stop
    }

    function apply(ctx) {
      ctx.effect(installProductStyles, 'dsh-pangea: product shell styles')
      const service = createPangeaService(ctx)
      ctx.effect(() => {
        const sources = [ctx.uiSession.adapter.current, ctx.sessions.list, ctx.workspaces.list]
        const dispose = sources.map(source => source.subscribe(service.syncWorkspace))
        service.syncWorkspace()
        return () => dispose.forEach(stop => stop())
      }, 'dsh-pangea: workspace scope')
      ctx.effect(() => ctx.sidebarRightTabs.subscribe(service.refreshTools), 'dsh-pangea: native tool availability')
      ctx.effect(() => service.registerPage({ id: 'settings', title: '设置', order: 1000, component: SettingsPage }),
        'dsh-pangea: settings')
      ctx.provide('pangea', service)
      for(const view of ['sessions','workspaces']) {
        ctx.effect(()=>service.registerPage({
          id:view, order:view==='sessions'?710:720, title:pageLabels[view],
          component:props=>h(NativeSpaces, {...props,ctx,view}),
        }), 'pangea: '+view)
      }
      registerNavigation(ctx, service)
      ctx.slots.inject('main', function* () {
        yield ctx.slots.register({ name: 'main', key: PANEL_ID },
          props => h(NativePanel, { ...props, ctx, service }))
        yield initialNavigation(ctx, service)
      })
    }

    exports.inject = inject
    exports.nativePageId = nativePageId
    exports.pageIsAvailable = pageIsAvailable
    exports.sessionFileAddress = sessionFileAddress
    exports.productScope = productScope
    exports.createPangeaService = createPangeaService
    exports.TaskAssistant = TaskAssistant
    exports.AssistantPageHeader = AssistantPageHeader
    exports.AssistantHeader = AssistantHeader
    exports.AssistantProcess = AssistantProcess
    exports.shouldShowAssistantProcess = shouldShowAssistantProcess
    exports.assistantSessionId = assistantSessionId
    exports.apply = apply
    return module.exports
  },
})
