import assert from 'node:assert/strict'
import test from 'node:test'
import { collectTaskNotices, createTaskInbox, publishOperations, applyOperationRows } from '../src/task-inbox.js'
import { reconcileRemovals, restoreSelection, useInputRecovery } from '../src/input-recovery.js'

const cwd = '/test/work'
const task = {workspace:cwd,data_root:'/test/data',task_id:'t',run_id:'r',title:'TLS',status:'needs_attention'}
const index = (...items) => ({status:'ok',data_root:'/test/data',tasks:{items,total:items.length}})
const files = ['a','b','c','d'].map(asset_id=>({asset_id,title:asset_id,status:'available',input_revision:'v1',asset_type:'reference'}))
const ids = files.map(item=>item.asset_id)

test('the current workspace index owns notices, not raw errors, past attempts or partial lists', () => {
  const entries = collectTaskNotices(cwd,index(task,task,
    {...task,task_id:'other',workspace:cwd+'2'}, {...task,task_id:'otherData',data_root:'/test/other'},
    {...task,task_id:'past',status:'completed',execution_status:'interrupted'},
    {...task,task_id:'running',status:'running',launch_error:'old'},
    {...task,task_id:'interrupted',execution_status:'interrupted'},
    {...task,task_id:'stopped',status:'stopped'},
    {...task,task_id:'stop',status:'running',execution_status:'stopping',stop_operation:{status:'blocked'}},
    {...task,task_id:'failed',status:'failed'}))
  assert.deepEqual(entries.map(item=>item.state),['待处理','执行中断','停止待确认','分析失败'])
  assert.deepEqual(collectTaskNotices(cwd,index(task,{...task,status:'completed'})),[])
  assert.equal(collectTaskNotices(cwd + '/source',index(task)).length,1)
  assert.notEqual(collectTaskNotices(cwd,index({...task,attempt_id:'retry'}))[0].id,entries[0].id)
  assert.equal(collectTaskNotices(cwd,{...index(),tasks:{items:[],total:1}}),null)
  assert.equal(collectTaskNotices(cwd,{}),null)
})

test('removals in any order can be undone individually without adopting stale versions', () => {
  const first = reconcileRemovals({records:[],order:[]},files,['a','c','d'])
  const all = reconcileRemovals(first,[files[0],files[2],files[3]],['d'])
  const get = id => all.records.find(row=>row.id===id)
  assert.deepEqual(restoreSelection(all,get('c'),files[2],['d']).ids,['c','d'])
  assert.deepEqual(restoreSelection(all,get('a'),files[0],['c','d']).ids,['a','c','d'])
  assert.deepEqual(restoreSelection(all,get('b'),files[1],['a','c','d','new']).ids,[...ids,'new'])
  for (const patch of [{input_revision:'v2'},{result_stale:true},{status:'archived'},{asset_id:'other'},{input_revision:undefined}]) {
    assert.ok(restoreSelection(all,get('b'),{...files[1],...patch},['d']).error)
  }
  assert.ok(restoreSelection(first,get('a'),files[0],['d']).error)
  assert.ok(restoreSelection(first,get('b'),files[1],ids).error)
})

test('operations distinguish task, run and build; completed cases do not require archiving', () => {
  const apply = (kind,rows,partial=false,old=[])=>applyOperationRows(old,{kind,rows,partial})
  const live = apply('live',[
    {id:'a',mode:'case',status:'completed'}, {id:'b',mode:'fault_injection',status:'completed'},
    {id:'c',status:'confirmed',pending_sync_count:1}, {id:'d',status:'blocked'}, {id:'e',status:'cancelled'},
  ])
  assert.deepEqual(live.map(item=>item.state),['待确认归档','待同步','环境阻断'])
  const item = {id:'a',run_id:'r1',status:'interrupted'}
  const rows = apply('injection',[item,item,{...item,run_id:'r2'},{id:'unknown',status:'failed'}])
  assert.equal(rows.length,2)
  assert.equal(apply('injection',[{...item,status:'ready'}],true,rows)[0].runId,'r2')
  const job = {id:'t1',run_id:'r',build_id:'x',state:'paused',url:'https://private.example/'}
  const jobs = apply('pipeline',[job,{...job,build_id:'y',state:'mismatch'}],true)
  assert.deepEqual(jobs.map(row=>row.state),['跟踪已暂停','回执不匹配'])
  assert.ok(!JSON.stringify(jobs).includes('private'))
  assert.deepEqual(apply('pipeline',[{...job,state:'succeeded'}],true,jobs).map(row=>row.buildId),['y'])
})

test('task and material DOM handle late replies, visibility, real receipt changes and draft isolation',async t=>{
  let Window
  try { ({Window} = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
  catch(err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS) throw err
    t.skip('缺少 DOM 依赖')
    return
  }
  const browser = new Window({url:'http://localhost/'})
  for (const key of ['window','document','navigator','HTMLElement','Event']) {
    Object.defineProperty(globalThis,key,{value:key === 'window'?browser:browser[key],configurable:true})
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  document.documentElement.dataset.pangeaMotion = 'quiet'
  const React = await import('react')
  const {createRoot} = await import('react-dom/client')
  const {act,createElement:h} = React
  const host = document.body.appendChild(document.createElement('main'))
  const root = createRoot(host)
  const q = selector=>host.querySelector(selector)
  const click = async selector=>{
    const button = q(selector)
    assert.ok(button && !button.disabled,selector)
    await act(async()=>button.click())
  }
  const opened = [],requests = [],operations = []
  const timers = new Set()
  const later = globalThis.setTimeout, clear = globalThis.clearTimeout
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if (![1800,30000,75000].includes(ms)) return later(fn,ms,...args)
    const handle = {go:()=>{timers.delete(handle);return fn()}}
    timers.add(handle)
    return handle
  })
  t.mock.method(globalThis,'clearTimeout',handle=>{ if (!timers.delete(handle)) clear(handle) })
  let latest = index(task)
  const {TaskInbox,publish} = createTaskInbox(React,{
    read:async request=>{ requests.push(request); if (latest === null) throw Error('offline'); return latest },
    openOperation:(scope,item)=>{operations.push([scope.cwd,item.kind,item.taskId]);return true},
    displayName:item=>item.title, icon:()=>null,openTask:(scope,item)=>{opened.push([scope.cwd,item.task_id,item.run_id]);return true},
  })
  const render = element=>act(async()=>root.render(element))
  try {
    await render(h(TaskInbox,{scope:{cwd,sessionId:'s'}}))
    await act(async()=>{publish(cwd,index(task,task));publish('/other',index())})
    assert.equal(q('.pg-inbox-toggle b').textContent,'1')
    await click('.pg-inbox-toggle')
    assert.equal(host.querySelectorAll('article').length,1)
    assert.equal(requests[0].view,'home')
    assert.equal(requests[0].cwd,cwd)
    latest = index({...task,run_id:'another'})
    await click('article button')
    assert.deepEqual(opened,[])
    assert.match(q('dialog').textContent,/状态已变化/)
    await click('article button')
    assert.deepEqual(opened,[[cwd,'t','another']])
    assert.equal(q('dialog'),null)
    assert.equal(q('.pg-inbox-toggle b').textContent,'1')
    latest = index({...task,status:'completed'})
    await act(async()=>publish(cwd,latest))
    assert.equal(q('.pg-inbox-toggle b'),null)
    latest = index(task)
    await click('.pg-inbox-toggle')
    let late
    latest = new Promise(resolve=>{late=resolve})
    await click('article button')
    await click('[aria-label="关闭通知"]')
    assert.equal(requests.at(-1).signal.aborted,true)
    await act(async()=>late(index(task)))
    assert.equal(opened.length,1)
    assert.equal(timers.size,1)
    latest = null
    await click('.pg-inbox-toggle')
    assert.match(q('dialog').textContent,/暂时无法同步/)
    assert.match(q('dialog').textContent,/上次同步时有 1 个分析任务需要处理/)
    assert.equal(q('.pg-inbox-toggle b').textContent,'1')
    latest = index()
    await click('.pg-inbox-bar button')
    assert.equal(q('.pg-inbox-toggle b'),null)
    latest = null
    await click('.pg-inbox-bar button')
    assert.match(q('dialog').textContent,/上次同步时没有待处理的分析任务/)
    assert.doesNotMatch(q('dialog').textContent,/当前项目暂无/)
    latest = index()
    await click('.pg-inbox-bar button')
    const device = {id:'v1',status:'blocked',environment:{host_ip:'private'}}
    const before = requests.length
    await act(async()=>{
      publishOperations('live','/foreign',undefined,[device])
      publishOperations('injection',cwd,'/other',[{id:'t1',run_id:'r',status:'failed'}])
      publishOperations('live',cwd,'/test/data',[device])
      publishOperations('live',cwd,'/test/data',[device])
    })
    assert.equal(q('.pg-inbox-toggle b').textContent,'1')
    assert.ok(!q('dialog').textContent.includes('private'))
    await click('article button')
    assert.equal(requests.length,before)
    assert.deepEqual(operations,[[cwd,'live','v1']])
    await act(async()=>publishOperations('live',cwd,'/test/data',[{...device,status:'confirmed'}],true))
    assert.equal(q('.pg-inbox-toggle b'),null)
    assert.equal(timers.size,1)
    latest = new Promise(resolve=>{late=resolve})
    await act(async()=>{[...timers][0].go()})
    assert.equal(timers.size,0)
    const background = requests.at(-1)
    await render(h(TaskInbox,{scope:{cwd,sessionId:'new'}}))
    assert.ok(background.signal.aborted)
    await act(async()=>late(index(task)))
    assert.equal(q('.pg-inbox-toggle b'),null)
    assert.equal(timers.size,1)

    // The selected chat and the product work directory can differ on Desktop.
    latest=index(task)
    await render(h(TaskInbox,{taskRoot:cwd,scope:{cwd:'/chat/external',sessionId:'other'}}))
    await click('.pg-inbox-toggle')
    assert.equal(requests.at(-1).cwd,cwd)
    assert.equal(q('.pg-inbox-toggle b').textContent,'1')
    await click('article button')
    assert.deepEqual(opened.at(-1),['/chat/external','t',task.run_id])

    const reads = []
    function Draft({scope,active=true}) {
      const [selection,setSelection] = React.useState(ids)
      const panel = React.useRef(null)
      const recovery = useInputRecovery(React,{scope,active,cwd,panel,icon:()=>null,ids:selection,
        read:request=>new Promise(resolve=>reads.push({...request,resolve})),
        onRestore:(_,next)=>setSelection(next)})
      return h('div',{ref:panel},
        selection.map(id=>h('button',{key:id,'data-file':id,'data-pg-material':id,onClick:()=>{
          const next=selection.filter(v=>v!==id)
          recovery.record(files.filter(item=>selection.includes(item.asset_id)),next)
          setSelection(next)
        }},id)),recovery.content)
    }
    const selection = ()=>[...host.querySelectorAll('[data-file]')].map(button=>button.dataset.file)
    await render(h(Draft,{scope:'draft1'}))
    assert.equal(timers.size,0)
    await click('[data-file=b]')
    await click('[data-file=c]')
    const undo = '[aria-label="撤销移除 b"]'
    await click(undo)
    assert.equal(q(undo).disabled,false)
    assert.equal(q(undo).getAttribute('aria-disabled'),'true')
    assert.equal(q(undo).getAttribute('aria-busy'),'true')
    await click(undo)
    assert.equal(reads.length,1)
    await act(async()=>reads[0].resolve({...files[1],input_revision:'old'}))
    assert.match(q('[role=alert]').textContent,/版本/)
    assert.deepEqual(selection(),['a','d'])
    await click(undo)
    await act(async()=>reads[1].resolve(files[1]))
    assert.deepEqual(selection(),['a','b','d'])
    await click('[aria-label="撤销移除 c"]')
    await render(h(Draft,{scope:'draft1',active:false}))
    assert.ok(reads[2].signal.aborted)
    await act(async()=>reads[2].resolve(files[2]))
    await render(h(Draft,{scope:'draft1'}))
    await click('[aria-label="撤销移除 c"]')
    await render(h(Draft,{scope:'draft2'}))
    await act(async()=>reads[3].resolve(files[2]))
    assert.ok(reads[3].signal.aborted)
    assert.deepEqual(selection(),['a','b','d'])
    assert.equal(q('.pg-recovery'),null)
  } finally {
    await act(async()=>root.unmount())
    await browser.happyDOM.close()
  }
})
