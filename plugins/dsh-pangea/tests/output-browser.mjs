// Offline regression against the generated UI. The production client keeps
// its internal presentation store private. Expose it only inside this page.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN})
const errors=[]
try {
  const page=await browser.newPage({viewport:{width:860,height:695}})
  page.setDefaultTimeout(4800)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if (m.type()==='error')errors.push(m.text().slice(0,180))})
  await page.route('**/*',r=>r.abort())
  await page.setContent('<!doctype html><html lang="zh"><body><main data-pangea-task-panel></main></body></html>')
  for (const lib of ['react','react-dom']) {
    await page.addScriptTag({path:path.join(path.dirname(require.resolve(lib+'/package.json')),'umd',lib+'.production.min.js')})
  }
  await page.evaluate(()=>{
    window.__ModuleLoader__={load(spec){window.product=spec.factory(name=>name==='react-dom'?ReactDOM:React)}}
  })
  const source = await readFile(new URL('../lib/client.js',import.meta.url),'utf8')
  await page.addScriptTag({content:source.replace('exports.inject = inject','exports.style=installProductStyles;exports.store=motionStore;exports.inject=inject')})
  await page.evaluate(()=>{
    window.dispose=product.style()
    window.root=ReactDOM.createRoot(document.querySelector('main'))
    window.paint=({output,events=[],attemptId='attempt-1',status='running',code=false,inline=false})=>{
      const context={taskId:'test',runId:'run-1',attemptId,activeConversationKind:'analysis',
        process:{output,status,events},renderProcessOutput:text=>inline?[text.slice(0,-4),React.createElement('code',{key:'c'},text.slice(-4))]:code?React.createElement('pre',null,text):text}
      ReactDOM.flushSync(()=>root.render(React.createElement(product.AssistantProcess,{context})))
    }
    window.readHighlights=()=>Array.from(CSS.highlights).filter(([name])=>name.startsWith('pg-new-')).flatMap(([,h])=>Array.from(h,v=>v.toString()))
  })
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const paint=async data=>{await page.evaluate(data=>paint(data),data);await frame()}
  const policy=async (patch,quiet=false)=>{await page.evaluate(([patch,quiet])=>product.store.change(patch,quiet),[patch,quiet]);await frame()}
  const text=()=>page.evaluate(()=>readHighlights().join(''))
  const raw=page.locator('[data-pangea-assistant-process-output]')
  const top=()=>raw.evaluate(e=>e.scrollTop)
  const base=Array.from({length:155},(_,i)=>'第 '+i+' 条已完成的说明。').join('\n')+'\n'
  const event={title:'检验输入',stage:'planning'}
  await paint({output:base})
  assert.equal(await text(),'')
  assert.ok((await top())>1500)
  await raw.evaluate(e=>e.scrollTop=181)
  await frame()
  const held=await top()
  await paint({output:base+'新增说明',events:[event]})
  assert.equal(await text(),'新增说明')
  assert.equal(await raw.textContent(),base+'新增说明')
  assert.equal(await top(),held)
  assert.equal(await raw.isVisible(),true)
  await page.getByRole('button',{name:/回到最新/}).click()
  assert.ok((await top())>1500)
  await page.waitForFunction(()=>readHighlights().length===0)
  await paint({output:base+'新增说明'})
  assert.equal(await text(),'')
  console.log('PASS append, first event while reading, no duplicate playback, return to latest')
  await policy({text:'sentence'})
  await paint({output:base+'新增说明，正在核对'})
  assert.equal(await text(),'')
  await paint({output:base+'新增说明，正在核对结果。下一条'})
  assert.equal(await text(),'，正在核对结果。')
  await policy({text:'direct'})
  await paint({output:'替换快照'})
  assert.equal(await text(),'')
  await policy({text:'fade'})
  await paint({output:'替换快照\n错误：保存失败'})
  assert.equal(await text(),'')
  await paint({output:'替换快照\n错误：保存失败\n原文保留',code:true})
  assert.equal(await text(),'')
  await paint({output:'换轮次',attemptId:'attempt-2'})
  assert.equal(await text(),'')
  await paint({output:'换轮次后有输出',attemptId:'attempt-2'})
  assert.equal(await text(),'后有输出')
  await policy({},true)
  assert.equal(await text(),'')
  await paint({output:'换轮次后有输出。',attemptId:'attempt-2'})
  assert.equal(await text(),'')
  await policy({follow:'manual'})
  await paint({output:base,attemptId:'attempt-3'})
  assert.equal(await top(),0)
  await paint({output:base+'刷新',attemptId:'attempt-3'})
  assert.equal(await top(),0)
  await paint({output:base+'刷新完成',attemptId:'attempt-3',status:'completed'})
  assert.equal(await text(),'')
  assert.equal(await page.locator('[data-pangea-live-prose]').count(),0)
  await paint({output:'读取字段',attemptId:'with-code'})
  await paint({output:'读取字段 flag',attemptId:'with-code',inline:true})
  assert.equal(await text(),'')
  assert.equal(await raw.textContent(),'读取字段 flag')
  console.log('PASS sentence and direct, code and errors, attempt isolation, quiet and terminal cleanup')
  await policy({follow:'auto',text:'fade'})
  const gaps=[]
  for (const status of ['completed','failed','stopped']) {
    const attemptId='end-'+status
    await paint({output:base,attemptId})
    if(status==='stopped')await paint({output:base,attemptId,status:'stopping'})
    await paint({output:base+'末行。\n'.repeat(45),attemptId,status})
    gaps.push(await raw.evaluate(e=>e.scrollHeight-e.clientHeight-e.scrollTop))
    assert.equal(await text(),'')
  }
  await paint({output:base,attemptId:'reading'})
  await raw.evaluate(e=>e.scrollTop=187)
  await frame()
  await paint({output:base+'末行。\n'.repeat(45),attemptId:'reading',status:'completed'})
  assert.equal(await top(),187)
  await paint({output:base,attemptId:'historical',status:'completed'})
  assert.equal(await top(),0)
  await page.evaluate(()=>root.unmount())
  await policy({},true)
  // Use identical task IDs in different workspaces, including a switch while
  // React is still mounting the destination. Focus return also works in quiet mode.
  const destinations=[]
  for(const [start,end,landing] of [['/A','/A','/A'],['/A','/B','/B'],['/A','/A','/B'],['','','']]){
    await page.evaluate(([start,end,landing])=>{
      document.body.innerHTML='<button data-pangea-project></button><div data-pangea-nav-brand><button aria-label="PANGEA">首页</button></div><section data-pangea-product-content></section>'
      const project=document.querySelector('[data-pangea-project]')
      const content=document.querySelector('section')
      const list='<div class="pg-hero" data-pg-task="task"><button data-pg-open="hero"><span data-pg-title>任务</span></button></div>'
      project.dataset.pangeaWorkspace=start
      content.innerHTML=list
      content.querySelector('button').click()
      content.innerHTML='<div class="pangea-task-header" data-pg-task="task"><h1>任务</h1></div>'
      project.dataset.pangeaWorkspace=end
      const home=document.querySelector('[aria-label=PANGEA]')
      home.focus()
      home.click()
      project.dataset.pangeaWorkspace=landing
      content.innerHTML=list
    },[start,end,landing])
    await frame()
    destinations.push(await page.evaluate(()=>document.activeElement.dataset.pgOpen||'home'))
  }
  console.log(JSON.stringify({gaps,destinations}))
  assert.deepEqual(destinations,['hero','home','home','home'])
  assert.ok(gaps.every(gap=>Math.abs(gap)<2))
  await page.evaluate(()=>dispose())
  assert.equal(await text(),'')
  assert.deepEqual(errors,[])
} finally { await browser.close() }
