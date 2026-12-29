// The home reader does not fetch run details. It may know a stage without
// knowing the duration, the total number of steps or the result.
const activeStates = new Set(['preparing','starting','running','stopping'])
export function homeState(task) {
  if (['failed','needs_attention','completed','stopped'].includes(task.status)) return task.status
  return activeStates.has(task.execution_status) ? task.execution_status : task.status
}
export function homeGroup(status) {
  if (activeStates.has(status)) return 'running'
  if (['needs_attention','failed'].includes(status)) return 'attention'
  return status || 'unknown'
}
export function taskTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value !== 'string' || !value.trim()) return 0
  return Date.parse(value) || 0
}
export function taskGroup(task) {
  return homeGroup(homeState(task))
}
// Error details may be a CLI envelope on older tasks. Leave raw diagnostics in
// the task inspector. The dashboard needs a short, readable next action.
export function taskIssue(task) {
  if (task.reader_error) return '暂时无法读取运行状态，请刷新后重试。'
  let issue = task.needs_user_reason
  if (typeof issue === 'string' && issue.trim().startsWith('{')) {
    try { issue = JSON.parse(issue) } catch { return '' }
  }
  const message = typeof issue === 'string' ? issue : issue?.message
  if (typeof message !== 'string') return ''
  const line = message.trim().split(/\r?\n/, 1)[0]
  return line.length > 100 ? line.slice(0, 99) + '…' : line
}

// Decorative cues shared by both lists. They do not determine status, scope,
// filters or routing. A new run must not recolor the same saved task.
const topicIcons = [
  [/\b(?:tls|ssl|oauth2?|https|auth|certificate|token)\b|鉴权|认证|证书|加密|密钥|权限/i, 'LockKeyhole', 'azure'],
  [/\b(?:snapshot|backup|restore|clone)\b|快照|备份|克隆|回滚/i, 'Copy', 'sky'],
  [/\b(?:sync|replication|mirror)\b|同步|复制|镜像/i, 'Exchange', 'sun'],
  [/\b(?:session|connection|socket|tcp|http)\b|会话|连接|通信|网络/i, 'Network', 'sky'],
  [/\b(?:event|queue|message|notification)\b|消息|事件|通知|队列|告警/i, 'Messages', 'coral'],
  [/\b(?:db|database|volume|disk|cache|storage)\b|数据库|磁盘|存储|缓存|容量|硬盘/i, 'Database', 'sea'],
]
export function taskMark(task, name, group = taskGroup(task)) {
  if (group === 'attention') return { symbol:'CircleAlert', accent:'sun' }
  if (group === 'running') return { symbol:'ScanLine', accent:'azure' }
  if (task.scenario === 'coverage-analysis') return { symbol:'ChartNoAxesCombined', accent:'sea' }
  if (task.scenario === 'risk-analysis') return { symbol:'ShieldAlert', accent:'coral' }
  const topic = topicIcons.find(([pattern]) => pattern.test(name ?? ''))
  if (topic) return { symbol:topic[1], accent:topic[2] }
  const key = task.task_id || task.run_id || task.repository || ''
  let sum = 0
  for (const ch of key) sum = (31 * sum + ch.charCodeAt(0)) % 65536
  return {
    symbol:task.scenario === 'branch-analysis' ? 'GitBranch' : 'Workflow',
    accent:['azure','sea','sun','sky','coral'][sum % 5],
  }
}
export function recentTasks(tasks, runs, labels) {
  const byId = new Map(runs.map(run => [run.run_id,run]))
  return tasks.map(task => {
    const run = task.run_id ? byId.get(task.run_id) : null
    const status = homeState(task), updated = task.updated_at ?? run?.updated_at ?? run?.completed_at
    const name = labels.name(task, run), scope = labels.scope(task, run)
    const repository = task.repository || run?.repository || '未记录仓库'
    const group = homeGroup(status)
    return {
      task, run, status, name, scope, repository, group, id:task.task_id,
      issue:taskIssue(task), ...taskMark(task, name, group),
      label:labels.status(status), scenario:labels.scenario(task, run),
      when:labels.time(updated), updated, sort:taskTime(updated),
      record:task.run_id ? labels.record(task.run_id) : '',
      search:[name,scope,repository,task.target,task.run_id,task.task_id].filter(Boolean).join(' ').toLowerCase(),
    }
  }).sort((a,b)=>b.sort-a.sort)
}
export function filterRecent(rows,query,group,favorites) {
  const match = query.trim().toLowerCase()
  return rows.filter(row => (!match || row.search.includes(match))
    && (group === 'all' || (group === 'star' ? favorites.has(row.id) : row.group === group)))
}
export function readStars(storage,key) {
  try {
    const saved = JSON.parse(storage.getItem(key))
    if (Array.isArray(saved)) return new Set(saved.filter(item=>typeof item === 'string'))
  } catch { /* An inaccessible preference should not block opening a task. */ }
  return new Set()
}

// Only the IDs of stars persist in the local display preferences. Share a short list of
// already-visible names in memory with the navigation for this workspace.
export function createTaskShortcuts() {
  const listeners = new Set()
  let snapshot = { cwd:null, items:[] }
  function publish(cwd,items) {
    if (snapshot.cwd===cwd && JSON.stringify(snapshot.items)===JSON.stringify(items)) return
    snapshot = {cwd,items}
    for (const change of [...listeners]) change()
  }
  return {
    subscribe(change) { listeners.add(change); return ()=>listeners.delete(change) },
    getSnapshot() { return snapshot },
    update(cwd,rows,stars) {
      if (!cwd) return
      const items = []
      for (const row of rows) {
        if (!stars.has(row.id)) continue
        const task = row.task
        if (task.workspace && task.workspace!==cwd) continue
        const conversation = task.conversations?.find(entry=>entry.conversation_id===task.active_conversation_id) ?? task.conversations?.[0]
        items.push({id:row.id,name:row.name,runId:task.run_id,sessionId:conversation?.session_id})
        if (items.length===4) break
      }
      publish(cwd,items)
    },
    discard(cwd,id) {
      if (cwd===snapshot.cwd) publish(cwd,snapshot.items.filter(item=>item.id!==id))
    },
  }
}

// An in-memory route back from a native discussion. Only a confirmed handoff
// creates a link. Never infer a task from a similar title or the last selection.
export function createDiscussionLinks() {
  let entries = []
  const listeners = new Set()
  const change = next => {
    entries = next
    for (const notify of [...listeners]) notify()
  }
  const get = scope => scope?.cwd && scope.sessionId
    ? entries.find(item => item.cwd === scope.cwd && item.sessionId === scope.sessionId) : undefined
  return {
    get,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    remember(cwd, task, sessionId, name) {
      if (!cwd || !task?.task_id || !sessionId || !name || (task.workspace && task.workspace !== cwd)) return
      const current = get({cwd,sessionId})
      if (current && current.id === task.task_id && current.runId === task.run_id && current.name === name) return
      const item = {cwd, sessionId, name, id:task.task_id, runId:task.run_id}
      change([item, ...entries.filter(entry => entry !== current)].slice(0,32))
    },
    discard(cwd,id) {
      const next = entries.filter(entry => entry.cwd !== cwd || entry.id !== id)
      if (next.length !== entries.length) change(next)
    },
  }
}

// Let the preview move only its own list viewport. Keep normal scrolling
// intact while polling, changing windows or returning from another page.
function revealPreview(panel, anchor, previous) {
  const slot = panel?.parentElement
  const doc = panel?.ownerDocument
  const view = doc?.defaultView
  if (!slot || !view?.getComputedStyle) return
  let scroller = slot.parentElement
  while (scroller && !['auto','scroll'].includes(view.getComputedStyle(scroller).overflowY)) scroller=scroller.parentElement
  if (!scroller?.scrollTo || !scroller.contains(anchor)) return
  if (previous.current?.scroller!==scroller) previous.current={scroller, top:scroller.scrollTop, anchor}
  const bounds = scroller.getBoundingClientRect()
  const rect = slot.getBoundingClientRect()
  const top = bounds.top+12, bottom = bounds.bottom-12
  const delta = rect.top < top || rect.height > bottom-top ? rect.top-top : Math.max(0,rect.bottom-bottom)
  if (Math.abs(delta) > 1) scroller.scrollTo({top:scroller.scrollTop+delta,behavior:previewScroll(doc)})
}

function previewScroll(doc) {
  return doc.documentElement?.dataset?.pangeaMotion==='quiet' ||
    doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
}

function returnToRow(button, origin) {
  if (!button?.isConnected) return
  button.focus({preventScroll:true})
  if (!origin?.scroller?.contains(button)) return
  const {scroller,top,anchor}=origin
  const behavior=previewScroll(button.ownerDocument)
  if (button===anchor) scroller.scrollTo({top,behavior})
  else button.scrollIntoView?.({block:'nearest',inline:'nearest',behavior})
}

export function createWorkbenchViews(React, icon) {
  const h = React.createElement
  const status = row => h('span',{className:'pg-state','data-group':row.group,'data-status':row.status},
    h('i',{'aria-hidden':true}),row.label)
  const svg = (path,filled=false) => h('svg',{'aria-hidden':true,viewBox:'0 0 24 24',width:17,height:17,
    fill:filled?'currentColor':'none',stroke:'currentColor',strokeLinecap:'round',strokeLinejoin:'round',strokeWidth:1.65},h('path',{d:path}))
  const star = filled => svg('M12 2.8 15 9l6.8 1-4.9 4.8L18 21.5l-6-3.2-6 3.2 1.1-6.7L2.2 10 9 9Z',filled)


  function chipArt(id) {
    const face = 'M-92 -5 L-10 -48 Q0 -53 10 -48 L92 -5 Q102 0 92 5 L10 48 Q0 53 -10 48 L-92 5 Q-102 0 -92 -5Z'
    const wall = 'M-97 0 L-97 11 Q-97 14 -92 16 L-10 59 Q0 64 10 59 L92 16 Q97 13 97 11 L97 0 Q97 2 92 5 L10 48 Q0 53 -10 48 L-92 5 Q-97 2 -97 0Z'
    const tracks = [-1,1].flatMap(sign=>Array.from({length:9}, (_,n)=>{
      const j=n-4, k=Math.abs(j), a=121+k*11, y=j*10+26
      const d=`M${68-k*6},${y}H${a}l${k*17.05},${j*11}H${212+j%3*13}l60,${j%2?32:-32}h75`
      return h('g',{key:`${sign}:${j}`,transform:`scale(${sign} 1)`,fill:'none'},
        h('path',{d,stroke:j%2?'white':'#7abaff',opacity:j%2 ? .82 : .53,strokeWidth:1.05}),
        h('circle',{cx:a,cy:y,r:2.3,fill:'white',stroke:'#76b1f5'}),
        j%2===0 && h('path',{d,className:'pg-packet',stroke:j%4?'#228eff':'white',strokeDasharray:'20 330',
          strokeWidth:2.4,strokeLinecap:'round',style:{animationDelay:`${n*-.53-sign*.63}s`}}))
    }))
    const ticks = Array.from({length:74},(_,i)=>{
      const a = i*2*Math.PI/74
      return h('circle',{key:i,cx:162*Math.cos(a),cy:63*Math.sin(a)+12,r:i%6?1:2.3,fill:i%6?'#75b6fd':'#3187f5'})
    })
    const logo = h('g',{fill:'none',stroke:'#1677ff',strokeWidth:2.8,strokeLinecap:'round',strokeLinejoin:'round'},
      h('rect',{transform:'matrix(1 .52 -1 .52 0 -3)',x:-24,y:-24,width:48,height:48,rx:11,stroke:'#b8dbff',strokeWidth:1.5,fill:'#ffffffad'}),
      h('path',{d:'M-18 -7 0 -16 18 -7 0 2Z',fill:'#2588ff'}),
      h('path',{d:'M-18 -1 0 8 18 -1 M-18 5 0 14 18 5'}))
    const paint = name=>`url(#${id}-${name})`
    const gradient = (name,x2,y2,stops)=>h('linearGradient',{id:`${id}-${name}`,x2,y2},
      stops.map(([offset,stopColor,stopOpacity=1])=>h('stop',{key:offset,offset,stopColor,stopOpacity})))
    const layers = [0,1,2].map(i=>h('g',{key:i,className:`pg-plate plate-${i}`},
      h('g',{transform:`translate(0 ${(1-i)*29-4})`},
        h('path',{d:face,fill:'#1244bc',transform:'translate(0 19)',opacity:.31,filter:paint('blur')}),
        h('path',{d:wall,fill:paint(i===2?'light':'side'),stroke:'#ffffffaa',strokeWidth:.8}),
        h('path',{d:face,fill:paint(`p${i}`),stroke:'white',strokeWidth:1.6}),
        h('path',{d:face,transform:'scale(.90)',stroke:'white',strokeOpacity:.65,fill:'none'}),
        h('path',{d:'M-86 1 L-5 -42 L75 1 L5 40Z',fill:paint('glint')}),
        h('path',{d:'M-93 9 L-9 53 Q0 57 9 53 L93 9',fill:'none',stroke:i===2?'white':'#5ef4ff',strokeWidth:1.3,opacity:.8}),
        Array.from({length:6},(_,n)=>h('path',{key:n,d:`M${18+n*6} ${49.5-n*3.14}v3`,stroke:'white',strokeWidth:2,strokeLinecap:'round',opacity:.83})),
        i===2 && logo)))
    return h('svg',{viewBox:'0 0 540 236','aria-hidden':true,preserveAspectRatio:'xMidYMid meet'},
      h('defs',null,
        gradient('side',1,0,[[0,'#2164ee'],[.405,'#0543cc'],[.5,'#398eff'],[.6,'#0353e7'],[.94,'#31b7ff'],[1,'#1677ef']]),
        gradient('light',1,0,[[0,'#70beff'],[.4,'#308aff'],[.5,'#9fddff'],[.58,'#1e7bfa'],[1,'#69ddff']]),
        gradient('p0',.8,.7,[[0,'#7eefff'],[1,'#1055ed']]),
        gradient('p1',.8,.85,[[0,'#c9fbff'],[.35,'#6ed3ff'],[1,'#1376ff']]),
        gradient('p2',.72,1,[[0,'#c1edff'],[.42,'white'],[1,'#92cdff']]),
        gradient('glint',1,.25,[[0,'white',.05],[.52,'white',.29],[.53,'white',0]]),
        h('filter',{id:`${id}-blur`,x:'-60%',y:'-90%',width:'220%',height:'320%'},h('feGaussianBlur',{stdDeviation:7}))),
      h('g',{transform:'translate(273 109)'},
        h('g',{className:'pg-circuit'},tracks,
          h('ellipse',{rx:211,ry:86,cy:10,fill:'none',stroke:'white',strokeWidth:1.3}),
          h('ellipse',{rx:133,ry:57,cy:18,fill:'#bbddff66',stroke:'white',strokeWidth:1.6}),ticks,
          h('g',{className:'pg-satellites'},h('circle',{cx:111,cy:-62,r:5.5,fill:'white',stroke:'#85c9ff',strokeWidth:2}),
            h('circle',{cx:-178,cy:56,r:4,fill:'#3789ff',stroke:'white',strokeWidth:1.4}))),
        h('path',{className:'pg-chip-focus',d:'M-109 -43 Q-109 -49 -101 -53 L-13 -99 Q0 -106 13 -99 L101 -53 Q109 -49 109 -43 V45 Q109 51 101 55 L13 101 Q0 108 -13 101 L-101 55 Q-109 51 -109 45Z',fill:'none'}),
        h('g',{className:'pg-chip-stack'},layers)))
  }
  function Processor() {
    const id = 'pg-core-' + React.useId().replace(/[^a-z0-9-]/gi,'')
    const art = React.useMemo(()=>chipArt(id),[id])
    const [split,setSplit] = React.useState(false)
    const pointer = React.useRef(null)
    const leave = () => {
      if (pointer.current) cancelAnimationFrame(pointer.current)
      pointer.current = null
    }
    React.useEffect(()=>leave,[])
    const reset = event => {
      leave()
      event.currentTarget.style.removeProperty('--dx')
      event.currentTarget.style.removeProperty('--dy')
    }
    const lean = event => {
      if (event.pointerType === 'touch' || globalThis.document?.documentElement?.dataset.pangeaMotion === 'quiet') return
      const {clientX,clientY,currentTarget:el} = event
      leave()
      pointer.current = requestAnimationFrame(()=>{
        const box = el.getBoundingClientRect()
        if (!box.width || !box.height) return
        el.style.setProperty('--dx', (clientX-box.x)/box.width-.5)
        el.style.setProperty('--dy', (clientY-box.y)/box.height-.5)
        pointer.current=null
      })
    }
    return h('button',{type:'button',className:'pg-processor','aria-label':'展开晶片层级','aria-pressed':split,
      title:split?'收起晶片':'展开晶片',onClick:()=>setSplit(!split),onPointerMove:lean,onPointerLeave:reset,onPointerCancel:reset},art)
  }


  const stageNames = {
    preparing:'准备分析', source_first_plan:'单元规划', unit_planning:'单元规划', unit_analysis:'单元分析',
    independent_review:'独立复核', comparison_review:'对照复核', targeted_closure:'定向修正',
    risk_analysis:'风险分析', case_design:'设计用例', report:'整理报告', reporting:'整理报告',
    structured_extraction:'资产提取', source_investigation:'追查源码', completed:'已完成',
  }
  function progress(row) {
    const {accepted,total} = row?.run?.unit_progress ?? {}
    if (!Number.isInteger(total) || total < 1 || !Number.isInteger(accepted) || accepted < 0 || accepted > total) return null
    const n = Math.min(12,total)
    return h('div',{className:'pg-unit-meter',role:'progressbar','aria-label':'已接受的分析单元',
      'aria-valuemin':0,'aria-valuemax':total,'aria-valuenow':accepted,'aria-valuetext':`${accepted} / ${total} 个分析单元已接受`},
      h('span',{'aria-hidden':true},Array.from({length:n},(_,i)=>h('i',{key:i,
        style:{'--fraction':Math.min(1,Math.max(0,accepted*n/total-i))}}))),
      h('small',null,`已接受 ${accepted} / ${total} 个单元`))
  }
  function glyph(row) {
    return h('span',{className:'pg-glyph','data-accent':row.accent,'aria-hidden':true},icon(row.symbol))
  }
  function hero({row,repository,create,open,assets,risk}) {
    const active = row?.group === 'running'
    const ready = row?.group === 'completed'
    const stage = active && stageNames[row.run?.stage]
    const note = row?.status === 'failed' ? '打开任务查看失败原因和可用的恢复操作。'
      : row?.group === 'attention' ? row.issue || '有待确认的分析项，请查看处理建议。'
        : row?.status === 'stopped' ? '运行已停止，可在任务中查看保留的结果。'
          : [row?.scenario,row?.scope,stage || (ready && row.run?.report_available ? '报告已生成' : '')].filter(Boolean).join('  ·  ')
    const quick = row?.record
      ? [['GitBranch','业务流程',()=>open(row.task,null,'flows')],['FileText','测试用例',()=>open(row.task,null,'cases')],
        risk ? ['ShieldAlert','风险记录',()=>open(row.task,null,'risks')] : ['ScanLine','分析概览',()=>open(row.task)]]
      : [['ScanLine','新建分析',create],['Library','测试资产',assets]]
    return h('section',{className:'pg-hero','data-running':!!active,'data-pg-task':row?.id,'aria-label':row?'重点任务':'第一次分析'},
      h('div',{className:'pg-hero-info',key:row?.id || 'start'},
        h('div',{className:'pg-hero-meta'},
          row ? status(row) : h('span',{className:'pg-state','data-group':'completed'},h('i'),'仓库已就绪'),
          h('span',{title:row?.repository || repository},icon('FolderGit2'),row?.repository || repository),
          row?.record && h('span',{title:row.task.run_id},row.record)),
        h('h2',{'data-pg-title':'',title:row?.name},row?.name || '开始第一次分析'),
        h('p',{title:row ? note : undefined},row ? note : '选定源码范围，梳理业务流程、风险和测试用例。'),
        progress(row),
        h('div',{className:'pg-hero-actions'},
          row
            ? h('button',{type:'button',className:'pg-primary','data-pg-open':'hero-overview',onClick:()=>open(row.task)},
              icon(ready?'FileText':'ScanLine'),ready ? '查看分析结果' : row.group==='attention' ? '查看处理方式' : '打开任务',icon('ArrowRight'))
            : h('button',{type:'button',className:'pg-primary',onClick:create},icon('Plus'),'新建分析'),
          row?.record ? h('button',{type:'button',className:'pg-action','data-pg-open':'hero-workflow',onClick:()=>open(row.task,null,'workflow')},icon('GitBranch'),'运行过程') : null)),
      h('div',{className:'pg-engine'},h(Processor),quick.map(([glyph,label,action],index)=>
        h('button',{key:label,type:'button',className:`pg-pin pin-${index}`,'aria-label':label,title:label,'data-pg-open':row?.record?'hero-'+glyph:undefined,onClick:action},
          h('span',null,icon(glyph)),label,h('i',{'aria-hidden':true})))))
  }

  function TaskReturn({scope,store,onOpen,rail}) {
    const item = React.useSyncExternalStore(store.subscribe,()=>store.get(scope))
    if (!item) return null
    return h('button',{type:'button','data-pg-return-task':'',title:`返回任务 · ${item.name}`,
      'aria-label':`返回任务 ${item.name}`,onClick:()=>onOpen(item)},
    svg('M5 6v6h6M5 12l5-5a6 6 0 1 1 4 10.5h-2'),
    !rail && h('span',null,h('small',null,'返回任务'),h('strong',null,item.name)))
  }

  function Shortcuts({scope,store,onOpen}) {
    const saved = React.useSyncExternalStore(store.subscribe,store.getSnapshot)
    if (!scope?.cwd || saved.cwd!==scope.cwd || !saved.items.length) return null
    return h('nav',{'aria-label':'收藏任务','data-pangea-nav-list':'','data-pg-shortcuts':''},
      h('div',{'data-pangea-nav-heading':'','aria-hidden':true},'收藏任务',star(false)),
      saved.items.map(item=>h('button',{key:item.id,type:'button',title:item.name,
        'aria-label':'打开收藏任务 '+item.name,onClick:()=>onOpen(item)},
        icon('Workflow'),h('span',null,item.name),icon('ArrowUpRight'))))
  }

  function Recent({rows,cwd,open,children,disabled,shortcuts}) {
    const [query,setQuery] = React.useState('')
    const [filter,setFilter] = React.useState('all')
    const [reverse,setReverse] = React.useState(false)
    const [preview,setPreview] = React.useState(null)
    const [page,setPage] = React.useState(0)
    const key = `pangea:stars:${cwd}`
    const display = globalThis.__PANGEA_DISPLAY__
    const [readingStars,setReadingStars] = React.useState(Boolean(display))
    const [stars,setStars] = React.useState(()=>{
      try { return readStars(window.localStorage,key) } catch { return new Set() }
    })
    const [temporary,setTemporary] = React.useState(false)
    const revision = React.useRef(0)
    React.useEffect(()=>{
      if (!display) return
      let cancelled = false
      const before = revision.current
      display.favorites(cwd).catch(()=>null).then(ids=>{
        if (cancelled || before !== revision.current) return
        if (Array.isArray(ids)) setStars(new Set(ids))
        else setTemporary(true)
        setReadingStars(false)
      })
      return ()=>{cancelled=true}
    },[display,cwd])
    React.useLayoutEffect(()=>{
      shortcuts?.update(cwd,disabled ? [] : rows,stars)
    },[shortcuts,cwd,disabled,rows,stars])
    const focus = React.useRef(null)
    const panel = React.useRef(null)
    const origin = React.useRef(null)
    const reveal = React.useRef(false)
    const previewId = React.useId()
    const toggle = id => {
      const next = new Set(stars)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      setStars(next)
      const change = ++revision.current
      let sessionSaved = false
      try { window.localStorage.setItem(key,JSON.stringify([...next])); sessionSaved=true } catch { /* optional cache */ }
      if (!display) { setTemporary(!sessionSaved); return }
      display.saveFavorites(cwd,[...next]).catch(()=>false).then(saved=>{
        if (revision.current === change) setTemporary(!saved)
      })
    }
    const candidates = filterRecent(rows,query,filter,stars)
    if (reverse) candidates.reverse()
    const pageSize = 6
    const pages = Math.ceil(candidates.length/pageSize)
    const current = Math.min(page,Math.max(0,pages-1))
    const visible = candidates.slice(current*pageSize,(current+1)*pageSize)
    const index = preview ? candidates.findIndex(row=>row.id===preview) : -1
    const selected = index >= 0 ? candidates[index] : null
    const step = delta => {
      const next = candidates[index+delta]
      if (!next) return
      setPage(Math.floor((index+delta)/pageSize))
      reveal.current = true
      setPreview(next.id)
    }
    const dismiss = () => {
      setPreview(null)
      returnToRow(focus.current,origin.current)
    }
    const reset = () => {setQuery('');setFilter('all');setPage(0);setPreview(null)}
    React.useLayoutEffect(()=>{
      if (selected) {
        const page = Math.floor(index/pageSize)
        if (page !== current) setPage(page)
        if (!panel.current?.contains?.(panel.current.ownerDocument?.activeElement)) panel.current?.focus({preventScroll:true})
        const button = panel.current?.closest?.('.pg-recent')?.querySelector?.('.pg-row-actions button[aria-expanded=true]')
        if (button) focus.current = button
        if (reveal.current && button) revealPreview(panel.current,button,origin)
      } else {
        origin.current = null
        if (preview) setPreview(null)
      }
      reveal.current = false
    },[selected?.id,preview,index,current])
    const groups = [['all','全部'],['running','运行中'],['attention','需要处理'],['completed','已完成'],['stopped','已停止'],['star','收藏']]
    const cell = (text,style) => h('span',{className:style,title:text},text)
    const rowView = row => {
      const pinned = stars.has(row.id)
      const show = selected?.id===row.id
      const favorite = (pinned?'取消收藏':'收藏') + ' ' + row.name
      const info = (show?'关闭预览':'快速预览') + ' ' + row.name
      return h('tr',{key:row.id,'data-pg-task':row.id,'data-group':row.group,'data-preview':show},
        h('td',null,h('button',{type:'button',className:'pg-task-name','data-pg-open':'row-overview',disabled,title:row.name,
          onClick:()=>open(row.task)},glyph(row),
          h('span',{'data-pg-title':''},row.name))),
        h('td',null,cell(row.repository,'pg-repo'),cell(row.scope,'pg-scope')),
        h('td',null,status(row)),
        h('td',null,row.record ? h('button',{type:'button',className:'pg-record',disabled,'data-pg-open':'row-workflow',title:row.task.run_id,
          'aria-label':`查看 ${row.name} 的运行过程`,onClick:()=>open(row.task,null,'workflow')},row.record,icon('ArrowUpRight')) : '待生成'),
        h('td',null,cell(row.when,'pg-when')),
        h('td',null,h('div',{className:'pg-row-actions'},
          h('button',{type:'button',title:info,'aria-label':info,'aria-expanded':show,'aria-controls':previewId,
            onClick:event=>{
              focus.current=event.currentTarget
              reveal.current=!show
              setPreview(show?null:row.id)
            }},svg('M3 4h18v16H3ZM15 4v16M7 9h4M7 13h3')),
          h('button',{type:'button',className:'pg-star',disabled:readingStars || disabled,title:favorite,'aria-label':favorite,'aria-pressed':pinned,onClick:()=>toggle(row.id)},star(pinned)))))
    }
    return h('section',{className:'pg-recent','aria-label':'最近任务',onKeyDown:event=>{
      if (event.key==='Escape' && selected) {event.stopPropagation();dismiss()}
    }},
      h('div',{className:'pg-recent-heading'},h('h2',null,'最近任务'),
        h('label',{className:'pg-search'},icon('Search'),h('input',{type:'search',placeholder:'搜索任务或仓库','aria-label':'搜索最近任务',
          value:query,onChange:e=>{setQuery(e.target.value);setPage(0);setPreview(null)}})),
        h('button',{type:'button',className:'pg-sort',title:reverse?'当前最早更新在前，切换为最近更新':'当前最近更新在前，切换为最早更新',
          'aria-label':'最早更新在前','aria-pressed':reverse,onClick:()=>{setReverse(!reverse);setPage(0);setPreview(null)}},
          svg('M8 5h12M8 9h9M8 13h6M4 5v14l-3-3M4 19l3-3')),
        children),
      h('div',{className:'pg-recent-toolbar'},
        h('div',{className:'pg-filters',role:'group','aria-label':'按任务状态筛选'},groups.map(([value,label])=>
          h('button',{type:'button',key:value,'aria-pressed':filter===value,onClick:()=>{setFilter(value);setPage(0);setPreview(null)}},
            value==='star' ? star(false) : null,label,value==='all' ? ` ${rows.length}` : null))),
        h('span',{role:'status'},`共 ${candidates.length} 个任务`)),
      temporary && h('p',{role:'status'},'本机存储不可用，收藏仅在当前页面有效。'),
      h('div',{className:'pg-recent-body','data-open':!!selected},
        h('div',{className:'pg-list-pane'},visible.length
          ? h('table',{className:'pg-task-table','aria-label':'最近分析任务'},
            h('thead',null,h('tr',null,['分析任务','仓库 / 范围','状态','运行过程','更新时间','操作'].map(title=>h('th',{key:title,scope:'col'},title)))),
            h('tbody',null,visible.map(rowView)))
          : h('div',{className:'pg-no-match'},filter==='star'&&!query?'点击任务右侧的星标，即可在这里查看收藏。':'没有符合当前筛选条件的任务。',
            h('button',{type:'button',onClick:reset},'查看全部'))),
        h('div',{className:'pg-preview-slot',id:previewId},selected && h('aside',{className:'pg-preview',ref:panel,tabIndex:-1,'aria-label':'任务预览','data-pg-task':selected.id,
          onKeyDown:event=>{
            if (event.key!=='ArrowUp' && event.key!=='ArrowDown') return
            // When the scrollable text itself has focus, arrows scroll the
            // evidence. The panel and its controls still switch tasks.
            if (event.target?.classList?.contains('pg-preview-main')) return
            event.preventDefault()
            step(event.key==='ArrowUp'?-1:1)
          }},
          h('div',{className:'pg-preview-head'},h('b',null,'任务速览'),
            h('button',{type:'button','aria-label':'预览上一项',disabled:index<1,onClick:()=>step(-1)},svg('M6 15l6-6 6 6')),
            h('small',{'aria-live':'polite'},(index+1)+' / '+candidates.length),
            h('button',{type:'button','aria-label':'预览下一项',disabled:index+1>=candidates.length,onClick:()=>step(1)},svg('M6 9l6 6 6-6')),
            h('button',{type:'button','aria-label':'关闭任务预览',onClick:dismiss},icon('X'))),
          h('section',{className:'pg-preview-main',key:selected.id,'aria-label':'任务详情和分析范围'},
            h('div',{className:'pg-preview-meta'},glyph(selected),status(selected)),
            h('strong',{'data-pg-title':''},selected.name),
            h('p',null,selected.repository,' / ',selected.scope),
            h('p',null,[selected.scenario,selected.when!=='—' && selected.when].filter(Boolean).join(' · ')),
            selected.issue && h('p',{className:'pg-preview-issue'},selected.issue),
            progress(selected)),
          h('button',{type:'button',className:'pg-primary',disabled,'data-pg-open':'preview-overview',onClick:()=>open(selected.task)},'打开任务',icon('ArrowRight')),
          selected.record && h('button',{type:'button',className:'pg-action',disabled,'data-pg-open':'preview-workflow',
            onClick:()=>open(selected.task,null,'workflow')},icon('GitBranch'),selected.record,' · 运行过程')))),
      pages>1 && h('div',{className:'pg-pagination'},
        h('button',{type:'button',disabled:!current,onClick:()=>{setPage(current-1);setPreview(null)}},'上一页'),
        `${current+1} / ${pages}`,
        h('button',{type:'button',disabled:current+1>=pages,onClick:()=>{setPage(current+1);setPreview(null)}},'下一页')))
  }
  return {hero,Recent,Processor,Shortcuts,TaskReturn}

}
