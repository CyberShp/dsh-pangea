// Real browser entry + deterministic HTTP replies. Requires the built client,
// PLAYWRIGHT_MODULE and, optionally, CHROME_BIN. No external backend or profile.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
const require=createRequire(import.meta.url)
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN})
const errors=[]
try {
  const page=await browser.newPage({viewport:{width:1220,height:810}})
  page.setDefaultTimeout(3400)
  page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)})
  const flow=JSON.parse(await readFile(new URL('./fixtures/native-flow.json',import.meta.url),'utf8'))
  flow.branches=flow.edges.map((edge,i)=>({branch_id:'br'+i,edge_index:i,from_step_id:edge.source_step_key,to_step_id:edge.target_step_key,condition:edge.condition||''}))
  const start=Date.now()-50000
  const lane={session_id:'session',title:'核验返回',history_status:'recorded',events:[],segments:[]}
  const add=seq=>lane.events.push({
    seq,at_ms:start+1000*seq,kind:'prompt',label:'工具调用 '+seq,action_id:'check',execution_id:'exe'
  })
  for(let i=1;i<=35;i++) add(i)
  const run={run_id:'case-run',attempt_id:'first',terminal:false,workflow_version:'source-first-v1',status:'running',lifecycle_status:'running',
    workflow:{steps:[{step:1,stage:'planning',status:'completed'},{step:2,stage:'analyzing',status:'running'},{step:3,stage:'reporting',status:'pending'}],
      actions:[{action_id:'check',stage:'unit_analysis',task_id:'analyser'}],units:[]},
    details:{risks:[{risk_id:'risk1',title:'请求未校验',source_record:{execution_id:'exe',action_id:'check',record_id:'one'},linked_branch_ids:['br2']}],business_flows:[flow]},
    execution_timeline:{is_live:true,start_at_ms:start,end_at_ms:start+35000,projected_at_ms:Date.now(),lanes:[lane]}}
  let reads=0
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<html lang="zh"><style>body{margin:0;font:14px sans-serif}*{box-sizing:border-box}main{height:100vh;overflow:auto}</style><main></main></html>'})
    if(url.pathname.endsWith('/state')) { reads++;return route.fulfill({json:{status:'ok',current:run,data_root:'/demo',runs:[]}}) }
    return route.fulfill({json:{status:'ok',tasks:{items:[]},data_root:'/demo'}})
  })
  await page.goto('http://localhost/')
  for (const lib of ['react','react-dom']) await page.addScriptTag({path:path.join(path.dirname(require.resolve(lib+'/package.json')),'umd',lib+'.production.min.js')})
  await page.evaluate(()=>{
    window.__PANGEA_WORKBENCH__=true
    window.__ModuleLoader__={load:spec=>{window.client=spec.factory(()=>window.React)}}
  })
  await page.addScriptTag({path:new URL('../lib/client.js',import.meta.url).pathname})
  await page.evaluate(()=>{
    const root=window.ReactDOM.createRoot(document.querySelector('main'))
    root.render(window.React.createElement(window.client.PangeaPanel,{ctx:{pangea:{}},scope:{cwd:'/demo'},visible:true,initialScreen:'workflow'}))
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const logs=page.locator('.pg-log-list')
  const entry=logs.locator('.pg-log-entry').filter({hasText:'工具调用 21'})
  try {
    await entry.click()
    await page.mouse.move(4,4)
    const saved=await logs.evaluate(el=>el.scrollTop)
    assert(saved>0)
    await button('放大协作图').click()
    await button('放大协作图比例').click()
    const map=page.locator('.pg-map-scroll')
    await map.evaluate(el=>el.scrollLeft=88)
    const geometry=()=>map.evaluate(el=>[el.scrollLeft,el.scrollTop,el.scrollWidth,el.clientHeight])
    const camera=await geometry()
    assert(camera[0]>0)
    await button('收起协作图工具').click()
    assert.deepEqual(await geometry(),camera)
    const before=await logs.evaluate(el=>el.scrollTop)
    const panel=page.locator('.pangea-companion')
    await page.locator('.pg-linked-risks button').scrollIntoViewIfNeeded()
    const mainBefore=await panel.evaluate(el=>el.scrollTop)
    assert(mainBefore>0)
    await page.locator('.pg-linked-risks button').click()
    await page.locator('.pg-review-context button').filter({hasText:'追踪分支'}).click()
    await page.locator('.pg-trace-summary').waitFor()
    assert.deepEqual(await page.locator('[data-edge-id][data-highlighted=true]').evaluateAll(els=>els.map(el=>el.dataset.edge)),['check->reject'])
    await button('放大流程图').click()
    const scale=await page.locator('[aria-label="流程图缩放比例"]').innerText()
    await button('收起流程图工具').click()
    for(let i=36;i<=47;i++)add(i)
    run.execution_timeline.end_at_ms=start+47000
    run.execution_timeline.projected_at_ms=Date.now()
    await button('返回风险详情').click()
    await button('返回固定事件').click()
    await page.mouse.move(4,4)
    await page.getByText('新增 12 条',{exact:false}).waitFor()
    assert.equal(await entry.getAttribute('aria-pressed'),'true')
    assert.equal(await logs.evaluate(el=>el.scrollTop),before)
    assert.equal(await panel.evaluate(el=>el.scrollTop),mainBefore)
    assert.deepEqual(await geometry(),camera)
    await page.locator('[data-pg-follow]').click()
    await page.mouse.move(4,4)
    assert.match(await logs.locator('[data-current=true]').innerText(),/工具调用 47/)
    console.log('PASS: pinned event, folded agent tools, exact branch, two returns, twelve arrivals, restored viewport and live follow',reads)
    // Read above the tail. New records must not pull the list through a
    // 36-row boundary; manual follow is also honored after a remount.
    const refresh=async()=>{
      run.execution_timeline.projected_at_ms=Date.now()
      const next=page.waitForResponse(r=>r.url().includes('/state?'))
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
      await next
    }
    const follow=page.locator('[data-pg-follow]')
    await logs.hover()
    await page.mouse.wheel(0,-100)
    await page.mouse.move(4,4)
    await logs.locator('[aria-pressed=true]').waitFor()
    const paused=await logs.evaluate(el=>el.scrollTop)
    add(48)
    await refresh()
    await page.getByText('新增 1 条',{exact:false}).waitFor()
    assert.equal(await logs.evaluate(el=>el.scrollTop),paused)
    await follow.click()
    await page.evaluate(()=>{document.documentElement.dataset.pangeaFollow='manual'})
    await logs.locator('[aria-pressed=true]').waitFor()
    add(49)
    await refresh()
    await page.getByText('新增 1 条',{exact:false}).waitFor()
    await follow.click()
    add(50)
    await refresh()
    await logs.locator('[data-current=true]').filter({hasText:'工具调用 50'}).waitFor()
    await page.evaluate(()=>{document.documentElement.dataset.pangeaFollow='auto'})
    await button('还原协作图').click()
    await page.locator('.task-tabs button').filter({hasText:'业务流程'}).click()
    await button('展开流程图工具').click()
    assert.equal(await page.locator('[aria-label="流程图缩放比例"]').innerText(),scale)
    await button('返回运行过程').click()
    await logs.locator('button').filter({hasText:'工具调用 48'}).click()
    await page.locator('.pg-linked-risks button').click()
    run.attempt_id='retry'
    await refresh()
    await page.getByText('运行轮次或风险记录已更新',{exact:false}).waitFor()
    await button('查看当前运行').click()
    assert.equal(await logs.locator('[aria-pressed=true]').count(),0)
    await page.mouse.move(3,3)
    assert.equal(await follow.isDisabled(),true)
    console.log('PASS: scroll freeze, manual/auto and retry isolation')
    await page.locator('.task-tabs button').filter({hasText:'业务流程'}).click()
    await button('绘制本页分支').click()
    await page.locator('.pg-trace-summary').waitFor()
    assert.equal(await page.locator('[data-edge-id][data-highlighted=true]').count(),flow.branches.length)
    await button('流程阅读视图').click()
    await button('查看分支 br2').click()
    await button('查看业务流程图').click()
    assert.deepEqual(await page.locator('[data-edge-id][data-highlighted=true]').evaluateAll(els=>els.map(el=>el.dataset.edge)),['check->reject'])
    await button('返回分支详情').click()
    await button('查看业务流程图').waitFor()
    await button('返回分支列表').click()
    await button('查看分支 br2').waitFor()
    console.log('PASS: page highlight → exact branch → branch detail → list')
    assert.deepEqual(errors,[])
  } catch(error) {
    console.log((await page.locator('body').innerText()).slice(0,800))
    console.log((await page.locator('button').evaluateAll(buttons=>buttons.map(el=>el.getAttribute('aria-label')).filter(Boolean))).slice(0,22))
    throw error
  }
} finally {
  await browser.close()
}
