// Exercise the settings and reader with the actual React views. The host
// boundary is mocked, so no platform connection or credentials are needed.
import assert from 'node:assert/strict'
import { createKnowledgeSettings, createTeamKnowledgeView } from '../src/team-knowledge-view.js'
import { webLink } from '../src/knowledge-codehub-view.js'

const {Window}=await import(process.env.HAPPY_DOM_MODULE||'happy-dom')
const window=new Window({url:'http://localhost/'})
for(const key of ['window','document','navigator','HTMLElement','Event']){
  Object.defineProperty(globalThis,key,{value:key==='window'?window:window[key],configurable:true})
}
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React=await import('react')
const {act,createElement:h}=React
const {createRoot}=await import('react-dom/client')
const container=document.body.appendChild(document.createElement('div'))
const root=createRoot(container)
const text=()=>container.textContent
const button=label=>[...container.querySelectorAll('button')].find(b=>b.textContent===label||b.getAttribute('aria-label')===label)
const click=async label=>{
  const b=button(label)
  assert.ok(b,'Missing '+label)
  assert.equal(b.disabled,false,label)
  await act(async()=>b.click())
}
const input=label=>container.querySelector('[aria-label="'+label+'"]')
async function change(field,value) {
  await act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value)
    field.dispatchEvent(new window.Event('input',{bubbles:true}))
  })
}
const web='https://codehub.example.test/team/docs'
const url='git@codehub.example.test:team/docs.git'
const apiUrl='https://codehub.example.test/api/v4'
const lastSync='2026-12-20T01:00:00Z'
const draft={title:'端口初始化',topic:'Xnet',id:'d1',etag:'v1',version:'1.2.3.4',
  body:'\r\n读取状态。\r\n192.0.2.45 密码=example42 token=sampleKey\r\n\r\n\tssh user@lab  \r\n',updated:lastSync}
const release={...draft,digest:'published',scope:'ports',revision:1,published:lastSync}
const mr={title:'新增指南 · 端口初始化',state:'opened',iid:21,url:web+'/-/merge_requests/21',branch:'pangea/knowledge/a1',sha:'a'.repeat(40)}
const diff='--- knowledge/ports.md\n+++ knowledge/ports.md\n-old\n+<script>untrusted</script>'
let settings={enabled:false},contributions=[],failure='',current=mr,opened,clip
let host={role:'maintainer',local:true}
const requests=[]
const receipt=(row=mr)=>({...draft,id:'a1',draftId:draft.id,status:'pending',mr:row})
window.__PANGEA_BUILD_LINK__={async open(value){opened=value;return 'opened'}}
Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){clip=value}},configurable:true})
const transport=async (path,options)=>{
  assert.ok(path.startsWith('/api/pangea-companion/knowledge'))
  const input=options.body&&JSON.parse(options.body)
  const response=body=>({ok:body.status==='ok',json:async()=>body})
  if(!input)return response({status:'ok',...host,codehub:settings.enabled?settings:undefined,
    local:!settings.enabled&&host.local,releases:[release],drafts:[draft],revoked:[],proposals:[],contributions,cursor:'c1',synced:lastSync})
  requests.push(input)
  if(failure===input.action)return response({status:'error',error:'远端不可用'})
  let data
  switch(input.action){
    case 'codehub-settings':data=settings;break
    case 'codehub-configure':
      settings=input.config.enabled?{...input.config,lastSync,commit:'c'.repeat(40),changed:4,derivedWebUrl:web}:input.config
      data=settings;break
    case 'codehub-sync':data=settings={...settings,changed:0};break
    case 'codehub-list':data=[current];break
    case 'codehub-diff':data={mr:current,diff};break
    case 'codehub-review':data={...current,state:input.decision==='merge'?'merged':input.decision==='reject'?'closed':'opened',review:input.decision};break
    case 'codehub-retry':data=mr;contributions=[receipt()];break
    case 'save':data=draft;break
    case 'submit':data='a1';contributions=[receipt()];break
    case 'revoke':data='a1';contributions=[receipt({...mr,title:'申请停用'})];break
    case 'reading-list':data={recent:[],favorites:[]};break
    case 'read':data=release;break
    default:throw Error('Unexpected request '+input.action)
  }
  return response({status:'ok',data})
}
const Panel=createKnowledgeSettings(React,{transport})
const Knowledge=createTeamKnowledgeView(React,{transport})
let sequence=0
async function show(path){
  const cwd='/codehub/'+(++sequence)
  window.sessionStorage.setItem('pangea.knowledge.route.v2:'+cwd,JSON.stringify({pages:[{path,filters:{}}],index:0}))
  await act(async()=>root.render(h(Knowledge,{cwd,key:cwd})))
}
const last=action=>requests.findLast(row=>row.action===action)
async function checkSubmission(destination){
  assert.match(text(),/192\.0\.2\.45 密码=example42 token=sampleKey/)
  await click('提交审阅')
  const prompt=container.querySelector('dialog').textContent
  assert.ok(prompt.includes('标题、正文和适用范围将原样提交到'+destination))
  assert.match(prompt,/密码、令牌和 IP.*团队共享.*所选 Agent 将收到指南原文/)
  assert.doesNotMatch(prompt,/隐去|阻止提交|192\.0\.2\.45|example42|sampleKey/)
  assert.equal(button('确认提交').disabled,false)
}
try{
  for(const unsafe of ['javascript:alert(1)','file:///local','http://user:secret@repo/','https://a\\b/','https:///host/x'])assert.equal(webLink(unsafe),'')
  assert.equal(webLink(mr.url),mr.url)
  await act(async()=>root.render(h(Panel)))
  assert.equal(button('连接并同步').disabled,true)
  assert.match(text(),/SSH 和 HTTPS 克隆地址可带普通用户名/)
  assert.equal(input('团队分支').value,'master')
  assert.equal(input('知识目录').value,'knowledge')
  assert.equal(input('自动同步间隔（分钟）').value,'15')
  await change(input('Git 仓库地址'),url)
  await change(input('自动同步间隔（分钟）'),'1441')
  assert.equal(button('连接并同步').disabled,true)
  await change(input('自动同步间隔（分钟）'),'0')
  await change(input('MR API 地址'),apiUrl)
  failure='codehub-configure'
  await click('连接并同步')
  assert.match(text(),/远端不可用/)
  assert.equal(input('Git 仓库地址').value,url)
  failure=''
  await click('连接并同步')
  assert.deepEqual(last('codehub-configure').config,{enabled:true,url,branch:'master',directory:'knowledge',intervalMinutes:0,apiUrl,webUrl:'',project:''})
  assert.match(text(),/本次变更 4 项/)
  await click('立即同步')
  assert.match(text(),/本次变更 0 项/)
  await change(input('团队分支'),'edited')
  await act(async()=>root.render(h(Panel,{visible:false})))
  settings={...settings,changed:7}
  await act(async()=>root.render(h(Panel,{visible:true})))
  assert.match(text(),/本次变更 7 项/)
  assert.equal(input('团队分支').value,'edited')

  await show('/draft/d1')
  await click('CodeHub · 知识库连接信息')
  assert.match(text(),/仅手动/)
  await click('打开仓库')
  assert.equal(opened,web)
  await click('同步目录')
  await checkSubmission('CodeHub 贡献分支')
  assert.match(text(),/提交到 CodeHub/)
  assert.match(text(),/系统会尝试创建 MR/)
  await click('确认提交')
  assert.deepEqual(last('submit'),{action:'submit',draftId:'d1',etag:'v1'})
  assert.equal(container.querySelector('.kl').dataset.route,'/contributions')
  assert.match(text(),/MR !21/)
  await click('在 CodeHub 打开')
  assert.equal(opened,mr.url)
  await click('复制链接')
  assert.equal(clip,mr.url)
  await click('查看差异')
  assert.equal(last('codehub-diff').iid,21)
  assert.equal(container.querySelector('.kl-mr-diff').textContent,diff)
  assert.equal(container.querySelector('.kl-mr-diff script'),null)
  await click('批准 MR')
  await click('确认批准')
  assert.deepEqual(last('codehub-review'),{action:'codehub-review',iid:21,sha:mr.sha,decision:'approve',reason:''})
  assert.ok(last('codehub-list'))
  await show('/review/21')
  await click('退回 MR')
  assert.equal(button('确认退回').disabled,true)
  await change(container.querySelector('dialog textarea'),'补充恢复步骤')
  await click('确认退回')
  assert.equal(last('codehub-review').reason,'补充恢复步骤')
  assert.equal(last('codehub-review').decision,'reject')
  await show('/review/21')
  await click('合并 MR')
  await click('确认合并')
  assert.equal(last('codehub-review').decision,'merge')
  assert.ok(requests.indexOf(last('codehub-sync'))>requests.indexOf(last('codehub-review')))
  assert.match(text(),/MR 已合并，知识库已同步/)
  current={...mr,state:'closed'}
  await show('/review/21')
  assert.equal(button('合并 MR'),undefined)
  await show('/guide/published')
  await click('详情与操作')
  assert.equal(button('停用版本'),undefined)
  await click('申请停用')
  await change(container.querySelector('dialog textarea'),'旧版本失效')
  await click('提交停用申请')
  assert.deepEqual(last('revoke'),{action:'revoke',digest:'published',reason:'旧版本失效'})
  assert.match(text(),/已推送停用申请/)
  assert.doesNotMatch(text(),/已停用 R1/)
  contributions=[receipt({state:'error',branch:mr.branch,warning:'创建失败'})]
  await show('/contributions')
  assert.match(text(),/创建失败/)
  await click('重试创建 MR')
  assert.deepEqual(last('codehub-retry'),{action:'codehub-retry',id:'a1'})
  assert.match(text(),/MR !21/)

  settings={...settings,apiUrl:''}
  await show('/draft/d1')
  await checkSubmission('CodeHub 贡献分支')
  assert.match(text(),/推送后请在 CodeHub 网页创建 MR/)
  const submitted=last('submit')
  await click('取消')
  assert.equal(last('submit'),submitted)
  contributions=[receipt({state:'manual',branch:mr.branch,url:web+'/new'})]
  await show('/contributions')
  await click('前往创建 MR')
  assert.equal(opened,web+'/new')
  const count=requests.length
  await show('/manage')
  assert.equal(requests.slice(count).some(r=>r.action==='codehub-list'),false)
  await click('打开 CodeHub 仓库')
  assert.equal(opened,web)
  assert.equal(button('合并 MR'),undefined)
  await act(async()=>root.render(h(React.Fragment,null,h(Panel),h(Knowledge,{cwd:'/test'}))))
  assert.ok(button('CodeHub · 知识库连接信息'))
  await click('恢复原知识源')
  assert.deepEqual(last('codehub-configure').config,{enabled:false})
  assert.ok(button('本机个人库 · 知识库连接信息'))
  await show('/draft/d1')
  await click('提交审阅')
  assert.match(container.querySelector('dialog').textContent,/本机演练不会同步给团队/)
  await click('取消')
  await click('编辑草稿')
  assert.equal(input('知识正文').value,draft.body)
  assert.doesNotMatch(text(),/检查后的副本/)
  await click('预览正文')
  assert.match(text(),/192\.0\.2\.45 密码=example42 token=sampleKey/)
  await click('继续编辑')
  await click('保存草稿')
  assert.equal(last('save').body,draft.body)
  assert.equal(last('save').version,draft.version)
  for(const service of [false,true]){
    host={role:'contributor',local:false,service}
    await show('/draft/d1')
    await checkSubmission('团队知识库')
    const before=last('submit')
    await click('确认提交')
    assert.notEqual(last('submit'),before)
    assert.deepEqual(last('submit'),{action:'submit',draftId:'d1',etag:'v1'})
  }
}finally{
  await act(async()=>root.unmount())
  await window.happyDOM.close()
}
