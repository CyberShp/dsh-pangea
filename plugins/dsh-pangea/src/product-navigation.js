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
      type:'button', key:id, ref:active ? selectionRef : null, 'data-pangea-nav-button':'', 'data-destination':id,
      'aria-label':label, 'aria-current':active ? 'page' : undefined, 'data-active':String(active),
      'data-pangea-hint':rail ? label : undefined, disabled, onClick:action,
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
  const {taskShortcuts:Shortcuts, taskReturn:TaskReturn} = pages.find(page=>page.id==='workbench') ?? {}
  const toggleTitle = rail ? '展开导航' : '收起导航'
  const tool = (type,label,icon) => link(type,label,()=>{
    if (service.openTool(scope,type)) closeDrawer()
  }, !scope || !service.toolAvailable(type), icon)
  return h('aside', {...lightEvents, 'data-pangea-product-nav':'','data-pangea-nav-collapsed':String(rail),
    'data-drawer':String(!!drawer),'aria-label':'PANGEA 产品导航'},
    h('div',{'data-pangea-nav-brand':''},
      h('button',{type:'button','aria-label':'PANGEA','aria-current':currentId === 'workbench' ? 'page' : undefined,'data-pangea-hint':scope?'返回工作台':'打开工作区',onClick:()=>select(scope?'workbench':'workspaces')},
        h(ProductMark), h('span',{'data-pangea-nav-label':''},'PANGEA'),
        !rail && scope && h('span', {'data-pg-home-hint':'','aria-hidden':true},
          navIcon('workbench'), '工作台')),
      h('button',{type:'button','data-pangea-nav-toggle':'','aria-label':toggleTitle,'data-pangea-hint':toggleTitle,
        'aria-expanded':!rail,onClick:()=>ctx.layout.toggleSidebar()},navIcon('collapse'))),
    h('div',{'data-pangea-nav-scroll':''},
      h('button',{type:'button','aria-label':'新建会话','data-pangea-new-session':'',disabled:!canStart,'data-pangea-hint':rail?'新建会话':undefined,
        onClick:()=>{
          if(!workspaces.items.length) return select('workspaces')
          ctx.uiWorkspace.startSession(scope?.workspaceId)
          closeDrawer()
        }},navIcon('plus'),h('span',{'data-pangea-nav-label':''},'新建会话')),
      activePanelId === null && scope && TaskReturn && business.includes('analysis') && h(TaskReturn,{scope,closeDrawer,rail}),
      group('工作空间',[pageLink('workbench'),pageLink('sessions'),pageLink('workspaces')]),
      group('测试与分析',business.filter(id=>id!=='workbench').map(pageLink)),
      !rail && scope && Shortcuts && business.includes('analysis') && h(Shortcuts,{scope,closeDrawer}),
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
