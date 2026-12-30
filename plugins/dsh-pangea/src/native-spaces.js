// PANGEA publishes this view inside its own shell. Membership, titles, pins,
// archives and conversation ownership stay in the native client controllers.
export function nativeSpaceRows(workspaces, sessions, current) {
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

export function nativeSpaceCommands(ctx) {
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

export function NativeSpaces({ ctx, scope, view, useRemoteAccess }) {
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
  const [searchState,setSearchState] = React.useState(null)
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
    if (!canSearch || managing || !filter) {setSearchState(null);return}
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        setSearchState({query:filter,pending:true})
        const result = await ctx.sessions.search(filter, controller.signal)
        if (controller.signal.aborted) return
        setSearchState(result.ok ? null : {query:filter,failed:true})
        if (result.ok) {
          setMatches({ query: filter, snippets: new Map(result.value.items.map(item => [item.sessionId, item.snippet])) })
        }
      } catch {
        if (!controller.signal.aborted) setSearchState({query:filter,failed:true})
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [ctx, managing, filter, canSearch, sessions])
  const search = !managing && canSearch && searchState?.query === filter ? searchState : null
  const snippets = !search?.failed && canSearch && matches?.query === filter ? matches.snippets : undefined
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
      (loading || pending || search) && h('div',{role:'status',className:'pg-wait-line'},
        waitMark(pending || loading ? 'working' : search?.failed ? 'error' : 'thinking'),
        pending ? '正在保存更改…' : loading ? '正在读取工作区与会话…' :
          search?.failed ? '未能搜索会话内容，仅显示本地匹配。' : '正在搜索会话内容…'),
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
