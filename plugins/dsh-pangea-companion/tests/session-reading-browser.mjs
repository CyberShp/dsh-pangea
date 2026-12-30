// Exercise the two compiled entry points together, including the real session
// reader, React updates, CSS Highlight ranges and scroll anchoring in Chromium.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import path from 'node:path'
const require=createRequire(import.meta.url)
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN})
const errors=[]
try {
  const page=await browser.newPage({viewport:{width:1140,height:760}})
  page.setDefaultTimeout(4100)
  page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)})
  await page.route('**/*',r=>r.abort())
  await page.setContent('<!doctype html><html lang="zh"><style>*{box-sizing:border-box}body{font:14px sans-serif}</style><body><div id="app"></div></body></html>')
  for (const lib of ['react','react-dom']) await page.addScriptTag({path:path.join(path.dirname(require.resolve(lib+'/package.json')),'umd',lib+'.production.min.js')})
  await page.evaluate(()=>{
    window.__PANGEA_WORKBENCH__=true
    window.__ModuleLoader__={load:spec=>{window[window.product?'client':'product']=spec.factory(name=>name==='react-dom'?ReactDOM:React)}}
  })
  const src=await readFile(new URL('../../dsh-pangea/lib/client.js',import.meta.url),'utf8')
  await page.addScriptTag({content:src.replace('exports.inject = inject','exports.style=installProductStyles;exports.store=motionStore;exports.inject=inject')})
  await page.addScriptTag({path:new URL('../lib/client.js',import.meta.url).pathname})
  await page.evaluate(()=>{
    window.dispose=product.style()
    window.root=ReactDOM.createRoot(document.getElementById('app'))
    const items=['a','b'].map(session_id=>({session_id,attempt_id:'attempt',status:'running',role:'work',provider:'pangea-opencode',history_status:'recorded'}))
    const host=seq=>({seq,type:'host_event',message:'已保存的操作 '+seq})
    const rows=Array.from({length:32},(_,i)=>host(i+5))
    window.append=(text,extra={})=>rows.push({seq:rows.at(-1).seq+1,type:'session_update',execution_id:'exe',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}},...extra})
    append('现有正文。')
    const request=async({view,sessionId,cursor})=>{
      if(view==='agent-sessions')return {run_id:'sample',items}
      const history=String(cursor).startsWith('before:')
      const session=items.find(item=>item.session_id===sessionId)
      return {run_id:'sample',session,events:history?[host(3),host(4)]:
        sessionId==='b'?[host(2)]:rows.filter(row=>cursor==='latest'||row.seq>cursor),
        has_history:!history,history_cursor:history?3:5,next_cursor:rows.at(-1).seq}
    }
    const onClose=()=>{}
    window.show=(live=true,currentAttemptId='attempt')=>ReactDOM.flushSync(()=>root.render(React.createElement(client.AgentSessionsDialog,
      {cwd:'/test',dataRoot:'/test',runId:'sample',initialSessionId:'a',live,currentAttemptId,request,onClose})))
    window.highlights=()=>Array.from(CSS.highlights).filter(([name])=>name.startsWith('pg-new-')).flatMap(([,h])=>Array.from(h,r=>r.toString())).join('')
    show()
  })
  const frame=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const box=page.locator('.agent-session-main')
  const badge=page.locator('.pg-session-follow')
  const live=page.locator('.agent-event [data-pangea-live-prose]')
  const refresh=async()=>{await page.getByRole('button',{name:'刷新记录',exact:true}).click();await frame()}
  const top=()=>box.evaluate(el=>el.scrollTop)
  await live.waitFor()
  assert.equal(await page.evaluate(()=>highlights()),'')
  assert.equal(await page.locator('.agent-event').first().locator('[data-pangea-live-prose]').count(),1)
  await page.evaluate(()=>append('第一段新增。'))
  await refresh()
  assert.equal(await page.evaluate(()=>highlights()),'第一段新增。')
  await page.waitForFunction(()=>!highlights())
  await box.evaluate(el=>el.scrollTop=853)
  await badge.waitFor()
  await frame()
  const position=()=>box.evaluate(el=>{
    const r=el.getBoundingClientRect()
    const row=document.elementFromPoint(r.left+r.width/2,r.top+30).closest('.agent-event')
    return [row?.querySelector('pre')?.textContent,row?.getBoundingClientRect().top-r.top]
  })
  const before=await position(),start=await top()
  assert.ok(before[0])
  const checkAnchor=async()=>{
    const after=await position()
    assert.equal(after[0],before[0])
    assert.ok(Math.abs(after[1]-before[1])<=.51,JSON.stringify({before,after}))
  }
  await page.evaluate(()=>{append('另一组内容。',{execution_id:'separate'});append('更多内容。'.repeat(35),{execution_id:'separate'})})
  await refresh()
  const held=await top()
  assert.ok(held>start)
  await checkAnchor()
  assert.match(await badge.innerText(),/新增 2 条/)
  await page.evaluate(()=>append('恢复历史。',{replay:true}))
  await refresh()
  assert.equal(await live.count(),0)
  assert.equal(await page.evaluate(()=>highlights()),'')
  assert.match(await badge.innerText(),/新增 2 条/)
  await checkAnchor()
  await page.getByRole('button',{name:'加载更早会话事件'}).evaluate(el=>el.click())
  await frame()
  assert.match(await badge.innerText(),/新增 2 条/)
  await checkAnchor()
  for(let i=0;i<20;i++){
    await page.evaluate(n=>append('后续记录。',{execution_id:'unit-'+n}),i)
    await refresh()
    await checkAnchor()
  }
  assert.match(await badge.innerText(),/新增 22 条/)
  await badge.click()
  await frame()
  assert.equal(await top(),0)
  assert.equal(await badge.count(),0)
  await page.evaluate(()=>append('实时更新。'))
  await refresh()
  assert.equal(await live.count(),1)
  await page.evaluate(()=>show(false))
  assert.equal(await live.count(),0)
  await page.evaluate(()=>show(true,'new-attempt'))
  assert.equal(await live.count(),0)
  await page.evaluate(()=>show())
  assert.equal(await live.count(),1)
  await box.evaluate(el=>el.scrollTop=742)
  await badge.waitFor()
  await page.locator('.agent-session-option[aria-pressed=false]').first().click()
  await frame()
  assert.equal(await top(),0)
  assert.equal(await badge.count(),0)
  const paged=type=>page.evaluate(type=>{
    const session={session_id:'paged',attempt_id:'a',status:'running',role:'work',history_status:'recorded'}
    const request=async({view,cursor})=>{
      if(view==='agent-sessions')return {items:[session]}
      const history=String(cursor).startsWith('before:')
      const length=type==='text'?100:history?1:2
      const events=history||cursor==='latest'?Array.from({length},(_,i)=>{
        const seq=(history?151-length:151)+i
        return {seq,type:'session_update',execution_id:'long',update:type==='text'
          ?{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'片段 '+seq+' 在此进行详细校验。\n\n'}}
          :{sessionUpdate:history?'tool_call':'tool_call_update',toolCallId:'read',status:'in_progress'}}
      }):[]
      return {session,events,next_cursor:250,history_cursor:history?151-length:151,has_history:true}
    }
    ReactDOM.flushSync(()=>root.render(React.createElement(client.AgentSessionsDialog,{key:type,cwd:'/test',dataRoot:'/test',
      runId:'pages',request,initialSessionId:'paged',live:true,currentAttemptId:'a',onClose:()=>{}})))
  },type)
  const more=page.getByRole('button',{name:'加载更早会话事件'})
  await paged('text')
  await more.waitFor()
  await box.evaluate(el=>el.scrollTop=el.scrollHeight)
  await badge.waitFor()
  await frame()
  const sentenceTop=()=>box.evaluate(el=>{
    const iter=document.createTreeWalker(el.querySelector('.agent-agent'),NodeFilter.SHOW_TEXT)
    for(let node;node=iter.nextNode();){
      const i=node.data.indexOf('片段 246 ')
      if(i<0)continue
      const range=new Range()
      range.setStart(node,i);range.setEnd(node,i+6)
      return range.getBoundingClientRect().top-el.getBoundingClientRect().top
    }
    throw Error('missing original sentence')
  })
  const original=await sentenceTop()
  assert.ok(original>0&&original<await box.evaluate(el=>el.clientHeight))
  await more.click()
  await page.waitForFunction(()=>document.querySelector('.agent-agent')?.innerText.includes('片段 51 '))
  await frame()
  const pagedTop=await sentenceTop()
  await paged('tool')
  const disclosure=page.locator('.agent-tool summary').filter({hasText:'状态与更新记录'})
  await disclosure.click()
  await more.click()
  await page.waitForFunction(()=>document.querySelectorAll('.agent-tool-update').length===3)
  await frame()
  const open=await disclosure.evaluate(el=>el.parentElement.open)
  console.log(JSON.stringify({original,pagedTop,open}))
  assert.ok(Math.abs(pagedTop-original)<1)
  assert.equal(open,true)
  await page.evaluate(()=>{root.unmount();dispose()})
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({before,start,held,firstUnchanged:true,replayIgnored:true,historyIgnored:true,returnsToTop:true,stopped:true,switch:true}))
} finally { await browser.close() }
