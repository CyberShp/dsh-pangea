import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createTeamKnowledgeView } from '../src/team-knowledge-view.js'

const {Window} = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const window = new Window({url:'http://localhost/'})
for (const key of ['window','document','navigator','HTMLElement','Event']) {
  Object.defineProperty(globalThis,key,{value:key==='window'?window:window[key],configurable:true})
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const {createRoot} = await import('react-dom/client')
const container = document.body.appendChild(document.createElement('div'))
const root = createRoot(container)
const button = label => [...container.querySelectorAll('button')].find(el=>el.textContent===label)
const body = '\r\n核对实际路径 C:\\lab\\config\r\n\t192.0.2.45 密码=example42 token=sampleKey  \r\n'
const hash = createHash('sha256').update(body).digest('hex')
const spec = id => ({id,batch:'B1',file:'guides/'+id+'.md',category:'特性知识',topic:'NOF',title:'检查'+id,
  deployment:'集中式',model:'C2',version:'V1',action:'new',articleId:'',base:'',ver:hash,body_sha256:hash})
const file = (name,text) => Object.defineProperty(new window.File([text],name.split('/').pop()),'webkitRelativePath',
  {value:'example/'+name})
const files = [file('manifest.json',JSON.stringify([spec('First'),spec('Missing'),spec('Last')])),
  file('guides/First.md', body),file('guides/Last.md',body)]
const drafts = new Map(), requests = []
let overviews = 0
const Knowledge = createTeamKnowledgeView(React,{transport:async (_,opts)=>{
  const input = opts.body && JSON.parse(opts.body)
  let response
  if (!input) {
    overviews++
    response = {role:'contributor',releases:[],revoked:[],drafts:[...drafts.values()],proposals:[],cursor:'one'}
  } else if (input.action==='import-guide') {
    requests.push(input)
    const status = drafts.has(input.row.id)?'skipped':'created'
    drafts.set(input.row.id,{...input.row,body:input.body,updated:new Date().toISOString()})
    response = {data:{status,draftId:input.row.id}}
  } else if(input.action==='reading-list') response = {data:{recent:[],favorites:[]}}
  else if(input.action==='learning-history') response = {data:[]}
  else throw Error('不应触发 '+input.action)
  return {ok:true,json:async()=>({status:'ok',...response})}
}})
try {
  const cwd='/batch-import'
  window.sessionStorage.setItem('pangea.knowledge.route.v2:'+cwd,JSON.stringify({pages:[{path:'/studio',filters:{}}],index:0}))
  await React.act(async()=>root.render(React.createElement(Knowledge,{cwd})))
  const picker=container.querySelector('input[webkitdirectory]')
  assert.ok(picker)
  let clicked=false
  picker.addEventListener('click',()=>{clicked=true})
  await React.act(async()=>button('选择导出目录').click())
  assert.equal(clicked,true)
  const before=overviews
  Object.defineProperty(picker,'files',{value:files})
  const choose=()=>React.act(async()=>picker.dispatchEvent(new window.Event('change',{bubbles:true})))
  await choose()
  assert.equal(overviews,before+1)
  assert.deepEqual(requests.map(r=>r.row.id),['First','Last'])
  assert.equal(requests[0].body,body)
  assert.equal(requests[0].row.version,'V1')
  assert.match(container.textContent,/已完成 3 \/ 3/)
  assert.match(container.textContent,/新增 2/)
  assert.match(container.textContent,/失败 1/)
  assert.match(container.textContent,/缺少 guides\/Missing.md/)
  assert.equal(container.querySelector('progress').value,3)
  await choose()
  assert.match(container.textContent,/已跳过 2/)
  await React.act(async()=>button('查看我的草稿').click())
  assert.match(container.textContent,/检查First/)
  assert.match(container.textContent,/检查Last/)
} finally {
  await React.act(async()=>root.unmount())
  await window.happyDOM.close()
}
