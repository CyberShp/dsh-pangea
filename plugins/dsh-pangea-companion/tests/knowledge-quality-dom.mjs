// Same React and happy-dom environment as the task picker DOM checks.
import assert from 'node:assert/strict'
import { createTeamKnowledgeView } from '../src/team-knowledge-view.js'

const { Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const window = new Window({url:'http://localhost/'})
for(const key of ['window','document','navigator','HTMLElement','Event']) {
  Object.defineProperty(globalThis,key,{value:key==='window'?window:window[key],configurable:true})
}
globalThis.IS_REACT_ACT_ENVIRONMENT=true
const React = await import('react')
const {createRoot} = await import('react-dom/client')
const Knowledge=createTeamKnowledgeView(React)
const container=document.body.appendChild(document.createElement('div'))
const root=createRoot(container)
const button=text=>[...container.querySelectorAll('button')].find(el=>el.textContent===text)
const row={id:'case',topic:'状态',title:'读回',body:'读取状态。',scope:'one',digest:'case',
  published:new Date().toISOString(),revision:1}
const report={schema:2,approved:false,summary:'覆盖不足',checks:[{name:'回显扰动',passed:1,total:2}],gaps:['缺少失败回显']}
async function show(mode,fields){
  const item={...row,...fields}
  globalThis.fetch=async(_,opts)=>({ok:true,json:async()=>{
    const action=opts.body&&JSON.parse(opts.body).action
    if(!action)return {status:'ok',role:'maintainer',drafts:[item],proposals:[item],releases:[item]}
    return {status:'ok',data:action==='read'?item:{recent:[],favorites:[]}}
  }})
  const cwd='/'+mode+'/'+fields.quality_digest
  window.sessionStorage.setItem('pangea.knowledge.route.v2:'+cwd,
    JSON.stringify({pages:[{path:'/'+mode+'/case',filters:{}}],index:0}))
  await React.act(async()=>root.render(React.createElement(Knowledge,{cwd,key:cwd})))
  if(mode==='guide')await React.act(async()=>button('详情与操作').click())
}
try{
  for(const mode of ['draft','review','guide']){
    await show(mode,{quality_digest:'a',quality:report})
    const text=container.querySelector('.kl-quality')?.textContent
    assert.match(text,/仅供阅读/)
    assert.match(text,/回显扰动 1\/2/)
    assert.match(text,/缺少失败回显/)
    assert.equal(button('导出独立操作'),undefined)
  }
  await show('review',{operation_digest:'legacy'})
  assert.equal(button('采纳并发布').disabled,true)
  await show('guide',{operation_digest:'legacy'})
  assert.equal(button('导出独立操作'),undefined)
  await show('guide',{operation_digest:'op',quality_digest:'q',
    quality:{...report,approved:true,summary:'核对完成',checks:[{name:'回显扰动',passed:2,total:2}],gaps:[]}})
  assert.match(container.querySelector('.kl-quality').textContent,/离线对照通过/)
  assert.equal(button('导出独立操作').disabled,false)
  await show('studio',{})
  const method=title=>[...container.querySelectorAll('button')].find(el=>el.textContent.startsWith(title))
  await React.act(async()=>method('精准学习').click())
  assert.match(container.textContent,/工程原文、Topo.*内网/)
  assert.doesNotMatch(container.textContent,/脱敏资料/)
  await show('studio',{quality_digest:'other'})
  await React.act(async()=>method('从资料学习').click())
  const picker=container.querySelector('input[type=file]')
  assert.equal(picker.hasAttribute('accept'),false)
  assert.match(container.textContent,/内网模型/)
  const raw='username=sample-only password=fake-value 203.0.113.5'
  Object.defineProperty(picker,'files',{value:[new window.File([raw],'credentials.fixture')]})
  await React.act(async()=>picker.dispatchEvent(new window.Event('change',{bubbles:true})))
  assert.equal(container.querySelector('textarea').value,'## credentials.fixture\n'+raw)
}finally{
  await React.act(async()=>root.unmount())
  await window.happyDOM.close()
}
