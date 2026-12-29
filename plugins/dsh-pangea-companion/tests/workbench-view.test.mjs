import test from 'node:test'
import assert from 'node:assert/strict'
import { createDiscussionLinks, createTaskShortcuts, createWorkbenchViews, homeState, taskGroup, recentTasks, filterRecent, readStars, taskIssue, taskMark } from '../src/workbench-view.js'

const labels = {
  name: task => task.title, scope: task => task.scope,
  scenario: () => '模块分析', status: status => status, record: id => id, time: time => time,
}
test('task icons persist through reruns, give status priority and do not change filter or sort keys', () => {
  const task={ task_id:'keep', scenario:'branch-analysis', status:'completed', title:'内部脚本' }
  const row=recentTasks([task],[],labels)[0]
  assert.equal(row.symbol,'GitBranch')
  assert.equal(taskMark({ ...task, run_id:'another' },task.title).accent,row.accent)
  assert.equal(taskMark(task,'网络会话').symbol,'Network')
  assert.equal(taskMark(task,'会话认证').symbol,'LockKeyhole')
  assert.equal(taskMark({ ...task, status:'needs_attention' },'TLS').symbol,'CircleAlert')
  assert.equal(taskMark({ ...task, status:'running' },'存储卷').symbol,'ScanLine')
  assert.equal(taskMark({ ...task, scenario:'risk-analysis' },'同步').symbol,'ShieldAlert')
  assert.equal(filterRecent([row],'GitBranch','all',new Set()).length,0)
})

test('terminal tasks do not return to an active counter when an old execution is still running', () => {
  for (const state of ['stopped', 'completed', 'needs_attention', 'failed']) {
    const task = { status: state, execution_status: 'running' }
    assert.equal(homeState(task), state)
    assert.notEqual(taskGroup(task), 'running')
  }
  assert.equal(taskGroup({ status:'preparing' }), 'running')
  assert.equal(taskGroup({ status:'running', execution_status:'stopping' }), 'running')
  assert.equal(taskGroup({ status:'failed' }), 'attention')
  assert.equal(taskGroup({}), 'unknown')
})

test('dashboard orders mixed wall clock and epoch timestamps without mutating input or matching by title', () => {
  const records = [
    { task_id:'a', title:'重试', status:'completed', updated_at:1718091000000 },
    { task_id:'b', title:'重试', status:'stopped', run_id:'saved' },
    { task_id:'c', title:'重试', status:'running', updated_at:'2023-01-01T00:00:00Z' },
    { task_id:'d', title:'重试', status:'failed', updated_at:'invalid' },
  ]
  const rows = recentTasks(records,[{run_id:'saved',repository:'Shared',completed_at:'2025-01-05T02:00:00Z'}],labels)
  assert.deepEqual(records.map(task=>task.task_id), ['a','b','c','d'])
  assert.deepEqual(rows.map(item=>item.id), ['b','a','c','d'])
  assert.equal(rows[1].record, '')
  assert.equal(rows[0].record, 'saved')
  const stars = new Set(['a','b'])
  assert.deepEqual(filterRecent(rows,' sHaREd ','star',stars).map(item=>item.id), ['b'])
  assert.equal(filterRecent(rows,'','attention',stars)[0].id,'d')
  assert.equal(filterRecent(rows,'','running',stars)[0].id,'c')
  assert.deepEqual(filterRecent(rows,'未知关键词','all',stars), [])
})

test('invalid local preference and structured errors do not leak raw diagnostics into the hero', () => {
  assert.deepEqual([...readStars({ getItem:()=>'[1,"a","a",false]' },'workspace')],['a'])
  assert.equal(readStars({ getItem:()=>'malformed' },'workspace').size,0)
  assert.equal(readStars(null,'scope').size,0)
  assert.equal(taskIssue({ needs_user_reason:JSON.stringify({ code:'RUNTIME', message:'连接已断开\nmore details' }) }), '连接已断开')
  assert.equal(taskIssue({ needs_user_reason:{ message:'可查看报告' } }), '可查看报告')
  assert.equal(taskIssue({ needs_user_reason:'{malformed' }), '')
  assert.equal(taskIssue({ needs_user_reason:{ stale:true } }), '')
  assert.doesNotMatch(taskIssue({ reader_error:'/tmp/unavailable' }),/tmp/)
})

test('the navigation only shows favorites from the visible workspace and removes deleted entries', () => {
  const store = createTaskShortcuts()
  let notifications = 0
  const unsubscribe = store.subscribe(()=>notifications++)
  const sessions = [{conversation_id:'other',session_id:'not-selected'},{conversation_id:'active',session_id:'selected'}]
  const rows = recentTasks(['a','b','c'].map(id=>({task_id:id,title:id,workspace:id==='c'?'foreign':'local',
    conversations:sessions,active_conversation_id:'active',target:'private description'})),[],labels)
  const react = { createElement:(type,props,...children)=>({type,props,children}),useSyncExternalStore:(_,read)=>read() }
  const { Shortcuts } = createWorkbenchViews(react,()=>null)
  const render = cwd=>Shortcuts({scope:{cwd},store})
  store.update('local',rows,new Set(['a','b','c']))
  assert.equal(render('foreign'),null)
  assert.equal(render('local').type,'nav')
  assert.deepEqual(store.getSnapshot().items.map(row=>row.id),['a','b'])
  assert.equal(store.getSnapshot().items[0].sessionId,'selected')
  assert.doesNotMatch(JSON.stringify(store.getSnapshot()),/not-selected|private description/)
  store.update('local',rows,new Set(['a','b','c']))
  store.discard('foreign','a')
  assert.equal(notifications,1)
  store.discard('local','a')
  assert.deepEqual(store.getSnapshot().items.map(row=>row.id),['b'])
  unsubscribe()
  store.update('foreign',rows,new Set(['c']))
  assert.equal(render('local'),null)
  assert.equal(notifications,2)
})


test('return from a task discussion requires the exact workspace and session and drops deleted tasks', () => {
  const store = createDiscussionLinks()
  let updates = 0
  const off = store.subscribe(()=>updates++)
  const scope = {cwd:'local',sessionId:'cc'}
  const task = {task_id:'t', run_id:'r', workspace:'local', output:'do not retain'}
  store.remember('other',task,'cc','Title')
  assert.equal(updates,0)
  store.remember('local',task,'cc','Title')
  const link = store.get(scope)
  assert.deepEqual(link,{...scope,id:'t',name:'Title',runId:'r'})
  assert.equal(store.get({cwd:'other',sessionId:'cc'}),undefined)
  assert.equal(store.get({cwd:'local',sessionId:'new'}),undefined)
  store.remember('local',task,'cc','Title')
  assert.equal(store.get(scope),link)
  store.discard('other','t')
  assert.equal(updates,1)
  store.discard('local','t')
  assert.equal(store.get(scope),undefined)
  assert.equal(updates,2)
  off()
  store.remember('local',task,'cc','Again')
  assert.equal(updates,2)
})
