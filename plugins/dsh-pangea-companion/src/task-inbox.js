// Global notifications use the same, workspace-scoped task index as the home
// screen. No persisted copies of task names, prompts, or error messages.
const pathKey = value => {
  if (typeof value !== 'string') return ''
  const normalized = value.replace(/[\\/]+$/, '')
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(value) ? normalized.replace(/\\/g, '/').toLowerCase() : normalized || value
}

function taskNotice(task) {
  if (['completed', 'cancelled', 'stopped'].includes(task.status)) return null
  if (task.execution_status === 'stopping' && ['blocked','interrupted'].includes(task.stop_operation?.status)) return '停止待确认'
  if (task.reader_error) return task.status === 'needs_attention' ? '状态待读取' : null
  if (task.runtime_issue) return '执行待核实'
  if (task.execution_status === 'interrupted') return '执行中断'
  if (task.status === 'failed' || task.execution_status === 'failed') return '分析失败'
  if (task.status === 'needs_attention') return '待处理'
  return null
}

export function collectTaskNotices(cwd, body) {
  const tasks = body?.tasks
  if (!cwd || !body?.data_root || (body.status && body.status !== 'ok') || !Array.isArray(tasks?.items) ||
    (Number.isFinite(tasks.total) && tasks.total > tasks.items.length)) return null
  const latest = new Map()
  for (const task of tasks.items) {
    if (typeof task?.task_id !== 'string' || !task.task_id.trim()) continue
    // A session may start inside a subdirectory. The backend resolves the
    // workspace marker upwards before returning its project-owned records.
    const owner = pathKey(task.workspace)
    if (owner && owner !== pathKey(cwd) && !pathKey(cwd).startsWith(owner + '/')) continue
    if (task.data_root && pathKey(task.data_root) !== pathKey(body.data_root)) continue
    latest.set(task.task_id,task)
  }
  const rows = []
  for (const task of latest.values()) {
    const state = taskNotice(task)
    if (!state) continue
    const id = JSON.stringify([cwd,body.data_root,task.task_id,task.run_id ?? null,task.attempt_id ?? null])
    rows.push({id, state, task})
  }
  return rows
}

// Device and injection readers already own polling and worker recovery. Only
// observe accepted receipts. Never replay a request or retain raw diagnostics,
// network addresses, console output, build URLs or tool arguments here.
const operationListeners = new Set()
export function publishOperations(kind, cwd, dataRoot, rows, partial = false) {
  if (!cwd || !Array.isArray(rows) || !operationListeners.size) return
  for (const receive of operationListeners) receive({kind,cwd,dataRoot,rows,partial})
}

function operationStatus(kind, row) {
  if (kind === 'pipeline') {
    if (row.state === 'failed') return '构建失败'
    if (row.state === 'mismatch') return '回执不匹配'
    if (row.state === 'paused') return '跟踪已暂停'
    return
  }
  if (row.status === 'failed') return '执行失败'
  if (row.status === 'interrupted') return '执行中断'
  if (kind === 'live') {
    if (row.status === 'blocked') return '环境阻断'
    if (row.status === 'completed' && row.mode !== 'case') return '待确认归档'
    if (row.status === 'confirmed' && row.pending_sync_count > 0) return '待同步'
  }
}

export function applyOperationRows(previous, {kind, dataRoot, rows, partial}) {
  if (!['live','injection','pipeline'].includes(kind)) return previous
  const next = new Map(previous.filter(row => partial || row.kind !== kind).map(row=>[row.id,row]))
  for (const row of rows) {
    const taskId = row?.id, runId = row?.run_id ?? null
    const buildId = kind === 'pipeline' ? row?.build_id : null
    if (typeof taskId !== 'string' || !taskId || (kind !== 'live' && (typeof runId !== 'string' || !runId)) ||
      (kind === 'pipeline' && (typeof buildId !== 'string' || !buildId))) continue
    const id = JSON.stringify([kind,runId,taskId,buildId])
    const state = operationStatus(kind,row)
    if (!state) { next.delete(id); continue }
    next.set(id,{id, kind, taskId, runId, buildId, state, dataRoot})
  }
  const result = [...next.values()]
  return JSON.stringify(previous) === JSON.stringify(result) ? previous : result
}

const css = `
[data-pangea-topbar] .pg-inbox-toggle {
  display:grid; place-items:center; position:relative; flex:0 0 32px; height:32px; padding:0;
  color:#3f6085; border:1px solid transparent; border-radius:7px; background:transparent; cursor:pointer;
}
[data-pangea-topbar] .pg-inbox-toggle:is(:hover,[aria-expanded=true]) { background:#e9f2ff; color:#095fcf; border-color:#cfdef3 }
.pg-inbox-toggle b {
  position:absolute; right:-2px; top:-1px; min-width:15px; padding:0 3px; border-radius:10px; color:white;
  background:#0864d8; box-shadow:0 0 0 1.5px #fafcff; font:600 10px/15px system-ui; box-sizing:border-box;
}
.pg-inbox-toggle b[data-stale] { background:#a96106 }
dialog.pg-inbox {
  position:fixed; inset:0 0 0 auto; width:min(390px,100vw); max-width:none; height:100%; max-height:100%;
  margin:0; border:0; padding:0; box-sizing:border-box; background:#fff; color:#183253;
  box-shadow:-12px 0 40px #17478217; font:inherit; font-size:14px; overflow:hidden; text-align:left;
}
dialog.pg-inbox[open] { display:flex; flex-direction:column }
dialog.pg-inbox::backdrop { background:rgb(46 81 125 / .18) }
.pg-inbox .pg-inbox-bar { display:flex; align-items:center; gap:6px; padding:14px 18px 13px 20px; border-bottom:1px solid #dfe9f6 }
.pg-inbox-bar h2 { font-weight:600; line-height:1.6; font-family:inherit; font-size:16px; color:#173455; margin:0 auto 0 0 }
.pg-inbox button {
  display:inline-flex; align-items:center; justify-content:center; gap:4px; padding:6px; background:transparent; color:#45688e;
  font:inherit; font-size:13px; border:0; border-radius:7px; cursor:pointer;
}
.pg-inbox button:hover:enabled { color:#075ec9; background:#eaf3ff }
.pg-inbox button:disabled { opacity:.68; cursor:default }
.pg-inbox .pg-inbox-list { padding:16px 20px; overflow:auto; overscroll-behavior:contain; min-height:0 }
.pg-inbox p { color:#587392; font-size:13px; line-height:1.55; white-space:normal; margin:0 }
.pg-inbox .pg-inbox-state { color:#a4560a; margin:0 0 12px }
.pg-inbox .pg-inbox-item {
  padding:14px 16px 11px; margin:10px 0 0; border-radius:11px; border:1px solid #dce8f8;
  background:linear-gradient(120deg,#f4f9ff,#fbfdff 80%)
}
.pg-inbox .pg-inbox-item p { overflow-wrap:anywhere; font-size:12px; line-height:1.55; font-variant-numeric:tabular-nums }
.pg-inbox .pg-inbox-item h3 { font-size:14px; line-height:1.5; white-space:normal; overflow-wrap:anywhere; margin:8px 0 4px; color:#17385f }
.pg-inbox .pg-inbox-row { display:flex; align-items:center; justify-content:space-between; gap:8px }
.pg-inbox .pg-inbox-row strong { color:#2c5f9a; font-weight:540; font-size:13px; display:flex; align-items:center; gap:6px }
.pg-inbox .pg-inbox-row svg { flex:none; width:16px; height:16px }
.pg-inbox .pg-inbox-tag { font-size:12px; font-weight:550; border-radius:6px; padding:3px 8px; color:#995305; background:#fff4dd }
.pg-inbox .pg-inbox-row button { flex:none; color:#0864d8; padding-inline:6px 2px }
@media (prefers-reduced-motion:no-preference) {
  :root:not([data-pangea-motion=quiet],[data-pangea-transition=off]) dialog.pg-inbox[open] { animation:pg-inbox-enter var(--pangea-motion-normal,220ms) cubic-bezier(.22,.78,.24,1) }
  :root[data-pangea-transition=fade]:not([data-pangea-motion=quiet]) dialog.pg-inbox[open] { animation-name:pg-inbox-fade }
}
@keyframes pg-inbox-enter { from { transform:translateX(100%) } to { transform:none } }
@keyframes pg-inbox-fade { from { opacity:0 } }
`

export function createTaskInbox(React, { read, displayName, openTask, openOperation, icon }) {
  const h = React.createElement
  const listeners = new Set()
  function publish(cwd, body) {
    for (const accept of listeners) accept(cwd, body)
  }

  function TaskInbox({scope,taskRoot}) {
    // Desktop keeps business data in the managed work directory even when
    // a different chat folder is selected. Navigation still checks the session.
    const cwd = taskRoot || scope.cwd
    const [rows, setRows] = React.useState(null)
    const [operations,setOperations] = React.useState([])
    const root = React.useRef('')
    const [warning, setWarning] = React.useState('')
    const [stale, setStale] = React.useState(false)
    const [pending, setPending] = React.useState('')
    const [open, setOpen] = React.useState(false)
    const dialog = React.useRef(null)
    const exit = React.useRef(null)
    const trigger = React.useRef(null)
    const sync = React.useRef(null)
    React.useLayoutEffect(() => {
      setOpen(false)
      setPending('')
      let timer, controller, locating = false
      const receive = snapshot => {
        if (snapshot.cwd !== cwd || (snapshot.dataRoot && root.current && pathKey(snapshot.dataRoot) !== root.current)) return
        // Reduce before queuing a React update so task details never enter state.
        const {kind,dataRoot,partial} = snapshot
        const slim = snapshot.rows.map(item => item && ({
          id:item.id,run_id:item.run_id,build_id:item.build_id,status:item.status,mode:item.mode,
          state:item.state,pending_sync_count:item.pending_sync_count,
        }))
        setOperations(previous=>applyOperationRows(previous,{kind,dataRoot,partial,rows:slim}))
      }
      const schedule = delay => {
        clearTimeout(timer)
        if (!document.hidden) timer = setTimeout(() => refresh(), delay)
      }
      const update = body => {
        const next = collectTaskNotices(cwd, body)
        if (!next) return null
        const dataRoot = pathKey(body.data_root)
        if (root.current && root.current !== dataRoot) setOperations([])
        else if (!root.current) setOperations(prev=>prev.filter(row=>!row.dataRoot || pathKey(row.dataRoot) === dataRoot))
        root.current = dataRoot
        setRows(next)
        setStale(false)
        setWarning('')
        schedule(body.tasks.items.some(task => ['running','starting','stopping'].includes(task.execution_status)) ? 30000 : 75000)
        return next
      }
      // Reuse foreground snapshots. The fallback is strictly the read-only
      // home projection, never the endpoint that reconciles or resumes jobs.
      const accept = (workspace, body) => {
        if (workspace !== cwd || locating || !update(body)) return
        controller?.abort()
        setPending('')
      }
      async function refresh(row) {
        if (locating) return
        clearTimeout(timer)
        controller?.abort()
        controller = new AbortController()
        const { signal } = controller
        locating = !!row
        setPending(row?.id || 'refresh')
        try {
          const body = await read({ cwd, view:'home', limit:1, signal })
          if (signal.aborted) return
          const fresh = update(body)
          if (!fresh) throw new Error('incomplete index')
          if (row) {
            const found = fresh.find(entry => entry.id === row.id)
            if (!found) {
              setWarning('任务状态已变化，已更新待处理列表。')
            } else if (openTask(scope,found.task)) {
              setOpen(false)
            } else setWarning('当前无法打开此任务，请检查所在项目。')
          }
        } catch {
          if (!signal.aborted) {
            setStale(true)
            setWarning('暂时无法同步，请刷新后核对任务状态。')
            schedule(30000)
          }
        } finally {
          if (!signal.aborted) { locating = false; setPending('') }
        }
      }
      const cancel = () => {
        controller?.abort()
        locating = false
        setPending('')
        schedule(30000)
      }
      const visibility = () => document.hidden ? cancel() : schedule(500)
      sync.current = { refresh, cancel }
      listeners.add(accept)
      operationListeners.add(receive)
      document.addEventListener('visibilitychange',visibility)
      schedule(1800)
      return () => {
        clearTimeout(timer)
        controller?.abort()
        listeners.delete(accept)
        operationListeners.delete(receive)
        document.removeEventListener('visibilitychange',visibility)
        sync.current = null
      }
    },[cwd,scope.sessionId,scope.cwd])

    React.useLayoutEffect(() => {
      if (!open) return
      const panel = dialog.current
      const previous = trigger.current
      if (panel.showModal) panel.showModal()
      else panel.setAttribute('open','')
      panel.querySelector('[aria-label="关闭通知"]')?.focus()
      return () => {
        if (exit.current?.playState === 'running') exit.current.cancel()
        exit.current = null
        panel.close?.()
        previous?.focus({preventScroll:true})
      }
    },[open])
    const close = () => { sync.current?.cancel(); setOpen(false) }
    const dismiss = () => {
      if (exit.current) return
      const panel = dialog.current
      const transition=document.documentElement.dataset.pangeaTransition
      if (!panel?.animate || transition==='off' || document.documentElement.dataset.pangeaMotion === 'quiet' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return close()
      sync.current?.cancel()
      const speed = window.getComputedStyle(panel).getPropertyValue('--pangea-motion-fast').trim()
      const duration = parseFloat(speed) * (speed.endsWith('ms') ? 1 : 1000) || 150
      panel.inert = true
      const end=transition==='fade'?{opacity:0}:{transform:'translateX(100%)'}
      const animation = panel.animate([end], {id:'pangea-inbox-dismiss',duration,easing:'ease-in',fill:'forwards'})
      exit.current = animation
      const done = () => { if (exit.current === animation) setOpen(false) }
      animation.finished.then(done,done)
    }
    const count = (rows?.length || 0) + operations.length
    const title = count ? `任务通知，${count} 项待处理` : '任务通知'
    const entry = row => {
      const analysis = !row.kind
      const source = {injection:['GitBranch','代码打桩'],live:['Cpu','真机核验'],pipeline:['SquareTerminal','内网构建']}[row.kind] || ['FileText','PANGEA 分析']
      const name = analysis ? displayName(row.task) : row.buildId || row.taskId
      const run = analysis ? row.task.run_id : row.runId
      const repo = typeof row.task?.repository === 'string' && row.task.repository.split(/[\\/]/).filter(Boolean).at(-1)
      const detail = [repo,run ? `Run ${run}` : row.task?.task_id].filter(Boolean).join(' · ')
      const label = analysis ? '查看任务' : '查看所属任务'
      const visit = () => {
        if (analysis) return sync.current?.refresh(row)
        if (openOperation?.(scope,row)) close()
        else setWarning('当前无法打开此任务，请检查所在项目。')
      }
      return h('article',{className:'pg-inbox-item',key:row.id},
        h('div',{className:'pg-inbox-row'},
          h('strong',null,icon(source[0]),source[1]),h('span',{className:'pg-inbox-tag'},row.state)),
        h('h3',null,name),
        h('div',{className:'pg-inbox-row'},h('p',null,detail),
          h('button',{type:'button',disabled:!!pending && (analysis || pending !== 'refresh'),
            'aria-label':`${label} ${name} ${detail}`.trim(),onClick:visit},
          pending === row.id ? '核对中' : label,icon('ArrowRight'))))
    }
    return h(React.Fragment, null, h('style',null,css),
      h('button',{type:'button',ref:trigger,className:'pg-inbox-toggle','aria-label':stale ? title + '，请刷新' : title,
        'aria-haspopup':'dialog','aria-expanded':open, 'data-pangea-hint':open ? undefined : title, onClick:() => { setOpen(true); sync.current?.refresh() }},
        h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.8,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
          h('path',{d:'M18.5 9a6.5 6.5 0 0 0-13 0c0 6-2.5 6-2.5 8h18c0-2-2.5-2-2.5-8M10 20a2.5 2.5 0 0 0 4 0'})),
        stale || count ? h('b',{'aria-hidden':true,'data-stale':stale ? '' : undefined},stale && !count ? '!' : count > 99 ? '99+' : count) : null),
      open && h('dialog',{ref:dialog,className:'pg-inbox','aria-label':'任务通知',
        onCancel:event=>{event.preventDefault();dismiss()},onClick:event=>{ if (event.target === dialog.current && event.clientX < dialog.current.getBoundingClientRect().left) dismiss() }},
        h('div',{className:'pg-inbox-bar'},h('h2',null,'任务通知'),
          h('button',{type:'button',onClick:()=>sync.current?.refresh(),disabled:!!pending},icon('RefreshCw'), pending === 'refresh' ? '同步中' : '刷新分析'),
          h('button',{type:'button',onClick:dismiss,'aria-label':'关闭通知'},icon('X'))),
        h('div',{className:'pg-inbox-list','aria-busy':!!pending},
          warning && h('p',{className:'pg-inbox-state',role:'status'},warning),
          operations.length > 0 && h(React.Fragment,null,
            h('p',null,'执行与构建 · 上次同步结果，打开原任务核对最新状态'),
            operations.map(entry),
            h('div',{style:{height:16}})),
          h('p',{role:'status'},!rows ? (pending ? '正在同步分析任务…' : '尚未读取任务状态。')
            : stale ? (rows.length ? `上次同步时有 ${rows.length} 个分析任务需要处理。` : '上次同步时没有待处理的分析任务。')
            : rows.length ? `当前项目有 ${rows.length} 个分析任务需要处理` : '当前项目暂无待处理的分析任务。'),
          rows?.map(entry))))
  }
  return { TaskInbox, publish }
}
