// Real Chromium verification of shipped React components with isolated fixtures.
import { createRequire } from 'node:module'
import { spawn, execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const option = (name, fallback) => { const at = process.argv.indexOf(name); return at < 0 ? fallback : process.argv[at + 1] }
const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const desktop = path.resolve(option('--desktop', path.join(cwd, '../../../pangea-desktop')))
const agent = path.resolve(option('--agent', path.join(desktop, '../pangea-agent')))
const python = option('--python', path.join(agent, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'))
const output = path.resolve(option('--output', path.join(desktop, '.pangea-build/uiux-verification')))
const require = createRequire(path.join(desktop, 'package.json'))
const { chromium } = require(option('--playwright', 'playwright'))
const adapter = option('--chromium-adapter')
const args = adapter ? (await import(pathToFileURL(adapter))).default.args : []
const server = spawn(process.execPath, ['scripts/preview-ui.mjs', '--desktop', desktop, '--agent', agent, ...(option('--tools') ? ['--tools', option('--tools')] : []), ...(option('--python') ? ['--python', option('--python')] : [])], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
let browser, stderr = ''
server.stderr.on('data', chunk => { stderr += chunk })
try {
  const url = await new Promise((resolve, reject) => { let data = ''; server.stdout.on('data', chunk => { data += chunk; for (const line of data.split('\n')) { try { const value = JSON.parse(line); if (value.url) resolve(value.url) } catch {} } }); server.on('exit', code => reject(new Error(`server exited ${code}: ${stderr}`))); setTimeout(() => reject(new Error('preview server did not start')), 15000).unref() })
  browser = await chromium.launch({ headless: true, args, ...(option('--executable') ? { executablePath: option('--executable') } : {}), env: { ...process.env, ...(option('--ldpath') ? { LD_LIBRARY_PATH: option('--ldpath') } : {}) } })
  const page = await browser.newPage({ viewport: { width: 1380, height: 900 } })
  const errors=[];page.on('pageerror', error => {errors.push(error.stack || error.message);console.log('PAGEERROR', error.message)})
  page.on('console', item => { if (item.type() === 'error') console.log('CONSOLE', item.text().slice(0, 250)) })

  const out=output;await mkdir(out,{recursive:true})
  let active='start';const checks=[]
  const snap=async name=>{active=name;await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:`${out}/${name}.png`});checks.push(name);console.log('PASS',name)}
  const ready=async name=>{
    if(name==='environment')await page.getByTestId('live-verification-workspace').getByRole('heading',{name:'真机核验',exact:true}).waitFor()
    else await page.locator('#app h1').first().waitFor()
    await page.waitForTimeout(180)
  }
  const scene=async(value,count=40)=>{await page.request.get(`${url}/fixture?scene=${value}&count=${count}`);await page.goto(url);await ready();await page.locator('.b03-overview-status').waitFor();await page.waitForTimeout(750)}
  const tab=name=>page.getByRole('navigation',{name:'PANGEA 分析页面'}).getByRole('button',{name})
  const filterCases=async(label,value)=>{
    const panel=page.locator('.pangea-case-filter-panel')
    if(!await panel.evaluate(node=>node.open))await panel.locator('summary').click()
    await panel.getByRole('combobox',{name:label,exact:true}).selectOption(value)
  }
  const cases=async()=>{await tab(/^测试用例/).click();await page.locator('.b05-case-table').waitFor()}
  const checkFullscreenBody=async(withDetails=false)=>{
    const bounds=await page.evaluate(()=>{
      const section=document.fullscreenElement,body=section.querySelector(':scope > .pangea-graph-body'),canvas=body.querySelector('.pangea-graph-canvas'),style=getComputedStyle(section)
      const number=value=>parseFloat(value)||0
      const siblings=[...section.children].filter(child=>child!==body).reduce((height,child)=>{const css=getComputedStyle(child);return height+child.getBoundingClientRect().height+number(css.marginTop)+number(css.marginBottom)},0)
      const aside=body.querySelector('aside');if(aside)aside.scrollTop=80
      return {available:section.clientHeight-number(style.paddingTop)-number(style.paddingBottom)-siblings,body:body.getBoundingClientRect().height,canvas:canvas.getBoundingClientRect().height,aside:aside?{height:aside.clientHeight,scrollHeight:aside.scrollHeight,scrollTop:aside.scrollTop}:null}
    })
    assert.ok(Math.abs(bounds.body-bounds.available)<3,`graph body fills remaining fullscreen height: ${JSON.stringify(bounds)}`)
    assert.ok(Math.abs(bounds.canvas-bounds.body)<3,`canvas fills graph body: ${JSON.stringify(bounds)}`)
    if(withDetails){assert.ok(bounds.aside.scrollHeight>bounds.aside.height);assert.ok(bounds.aside.scrollTop>0);assert.ok(bounds.aside.height<=bounds.body)}
  }
  try {
    await scene('complete');assert.equal(await page.locator('#app h1').count(),1)
    assert.match(await page.locator('.b03-overview-status').innerText(),/已完成/)
    const headings=page.locator('.b03-overview-main > section > .pangea-section-heading > h3')
    assert.deepEqual((await headings.allTextContents()).slice(0,2),['结果摘要','分析发现与验证缺口'])
    await snap('overview-complete-1380')
    const info=page.getByRole('button',{name:'任务信息',exact:true});await info.click()
    await page.getByRole('dialog',{name:'任务信息'}).waitFor();await page.keyboard.press('Escape');await page.waitForTimeout(80)
    assert.equal(await info.evaluate(el=>el===document.activeElement),true)
    await cases();await snap('cases-40-1380')
    await page.getByRole('checkbox',{name:'选择 TC-001',exact:true}).check()
    await page.locator('.b05-case-table tbody tr').first().getByRole('button',{name:'查看 ›',exact:true}).click()
    assert.equal(await page.getByRole('button',{name:/采纳|撤销决定/}).count(),0)
    assert.match(await page.locator('.pangea-case-review-actions').innerText(),/1 \/ 40/);await snap('case-detail-1380')
    await page.getByRole('button',{name:'下一条',exact:true}).click();assert.match(await page.locator('.pangea-case-review-actions').innerText(),/2 \/ 40/)
    await page.getByRole('button',{name:'上一条',exact:true}).click();await tab(/^测试用例/).click()
    assert.equal(await page.getByRole('checkbox',{name:'选择 TC-001',exact:true}).isChecked(),true)
    await filterCases('分析单元','unit-cleanup')
    assert.match(await page.locator('.b05-selected-bar').innerText(),/含 1 条筛选外选择/)
    await page.getByRole('button',{name:'导出所选',exact:true}).click()
    const modal=page.getByRole('dialog',{name:'导出测试用例'});assert.equal(await modal.getByRole('radio',{name:/已勾选/}).isChecked(),true)
    await modal.getByRole('combobox',{name:'文件格式'}).selectOption('csv-bundle');await snap('export-selected-1380')
    const downloadPromise=page.waitForEvent('download');await modal.getByRole('button',{name:'导出 1 条',exact:true}).click()
    const download=await downloadPromise;await download.saveAs(`${out}/selected-case.zip`)
    const csv=execFileSync(python,['-c','import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("cases.csv"))',`${out}/selected-case.zip`],{encoding:'utf8'})
    assert.match(csv,/TC-001/);assert.doesNotMatch(csv,/TC-002/)
    await page.reload();await ready();await cases()
    assert.equal(await page.locator('.pangea-case-filter-panel [aria-label="评审状态"]').count(),0)
    await page.getByRole('button',{name:'导出用例',exact:true}).click()
    assert.equal(await modal.getByRole('radio').count(),3)
    assert.equal(await modal.getByRole('radio',{name:/全部用例/}).isChecked(),true)
    await snap('export-all-1380');await modal.getByRole('button',{name:'取消',exact:true}).click()
    await scene('complete',120);await cases();assert.equal(await page.locator('.b05-case-table tbody tr').count(),50)
    await page.getByRole('button',{name:'下一页',exact:true}).click();assert.equal(await page.locator('.b05-case-table tbody tr').count(),50)
    await page.getByRole('button',{name:'下一页',exact:true}).click();assert.equal(await page.locator('.b05-case-table tbody tr').count(),20);await snap('cases-120-page3')
    await tab(/^业务流程/).click();await page.getByRole('textbox',{name:'搜索分支',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:/^查看分支 /}).count(),20)
    await page.getByRole('button',{name:'下一页分支',exact:true}).click();assert.equal(await page.getByRole('button',{name:/^查看分支 /}).count(),7);await snap('flow-branches-page2')
    const modes=page.getByRole('group',{name:'流程展示方式',exact:true}).getByRole('button')
    assert.deepEqual(await modes.allTextContents(),['文字流程','流程图'])
    assert.equal(await modes.first().getAttribute('aria-pressed'),'true')
    await page.getByRole('button',{name:/^查看分支 /}).first().click()
    await page.getByRole('button',{name:'查看业务流程图',exact:true}).click()
    assert.equal(await modes.last().getAttribute('aria-pressed'),'true')
    await modes.first().click()
    await page.getByRole('button',{name:'流程图视图',exact:true}).click();await page.locator('.pangea-graph-canvas').first().waitFor();await snap('flow-graph-1380')
    for(const format of ['SVG','PNG']){
      const pending=page.waitForEvent('download')
      await page.getByRole('button',{name:'导出 '+format,exact:true}).click()
      const file=await pending
      const filename=path.join(out,'flow.'+format.toLowerCase())
      await file.saveAs(filename)
      const bytes=await readFile(filename)
      if(format==='SVG')assert.match(bytes.toString('utf8'),/data-interactive-flow="v1"/)
      else assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    }
    const canvas=page.locator('.pangea-graph-canvas').first();const transform=()=>canvas.locator('svg > g').first().getAttribute('transform')
    await canvas.hover();const initialTransform=await transform();await page.mouse.wheel(0,120);await page.waitForTimeout(120);assert.equal(await transform(),initialTransform)
    await canvas.hover();await page.keyboard.down('Control');await page.mouse.wheel(0,-120);await page.keyboard.up('Control');await page.waitForTimeout(120);assert.notEqual(await transform(),initialTransform)
    await page.getByRole('combobox',{name:'高亮路径',exact:true}).selectOption('normal');await page.getByRole('button',{name:'聚焦所选路径',exact:true}).click()
    const enterFullscreen=()=>page.getByRole('button',{name:'全屏阅读流程图',exact:true})
    const exitFullscreen=()=>page.getByRole('button',{name:'退出流程图全屏',exact:true})
    await enterFullscreen().click();await page.waitForFunction(()=>document.fullscreenElement);await exitFullscreen().waitFor()
    assert.equal(await exitFullscreen().getAttribute('aria-pressed'),'true')
    const fullscreenBounds=await page.evaluate(()=>{const bounds=document.fullscreenElement.getBoundingClientRect();return {x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height,viewportWidth:innerWidth,viewportHeight:innerHeight}})
    assert.deepEqual(fullscreenBounds,{x:0,y:0,width:fullscreenBounds.viewportWidth,height:fullscreenBounds.viewportHeight,viewportWidth:fullscreenBounds.viewportWidth,viewportHeight:fullscreenBounds.viewportHeight})
    await checkFullscreenBody();await snap('flow-fullscreen')
    await canvas.locator('[data-node-id="start"]').click();await page.getByRole('complementary',{name:'节点详情'}).waitFor();await checkFullscreenBody(true);await snap('flow-fullscreen-details')
    await exitFullscreen().click();await enterFullscreen().waitFor();await page.setViewportSize({width:2560,height:1440})
    await enterFullscreen().click();await exitFullscreen().waitFor();await checkFullscreenBody(true);await snap('flow-fullscreen-2560')
    await exitFullscreen().click();await enterFullscreen().waitFor();assert.equal(await page.evaluate(()=>document.fullscreenElement),null);await page.setViewportSize({width:1380,height:900})
    await enterFullscreen().click();await exitFullscreen().waitFor();await page.keyboard.press('Escape');await enterFullscreen().waitFor();await page.waitForFunction(()=>!document.fullscreenElement)
    assert.equal(await page.getByRole('combobox',{name:'高亮路径',exact:true}).inputValue(),'normal')
    await page.evaluate(()=>{window.previewRequestFullscreen=Element.prototype.requestFullscreen;Element.prototype.requestFullscreen=()=>Promise.reject(new Error('fullscreen denied for regression test'))})
    await enterFullscreen().click();await page.getByRole('alert').filter({hasText:'全屏阅读未能开启'}).waitFor();await snap('flow-fullscreen-denied')
    await page.evaluate(()=>{Element.prototype.requestFullscreen=window.previewRequestFullscreen;delete window.previewRequestFullscreen})
    await enterFullscreen().click();await exitFullscreen().waitFor();assert.equal(await page.locator('.pangea-fullscreen-error').count(),0);await exitFullscreen().click();await enterFullscreen().waitFor()
    for(const value of ['running','failed','stopping','partial']){await scene(value);const badge=await page.locator('.b03-overview-status').innerText();if(['failed','stopping'].includes(value))assert.doesNotMatch(badge,/已完成/);await tab('运行过程').click();await page.locator('.pangea-run-workspace').waitFor();await snap(`run-${value}-1380`)}
    await page.getByRole('button',{name:'Agent 会话管理',exact:true}).click()
    await page.getByRole('dialog',{name:'Agent 会话管理'}).waitFor();await page.locator('.agent-session-transcript').waitFor()
    assert.match(await page.locator('.agent-session-transcript').innerText(),/模拟读取错误/)
    assert.equal(await page.locator('.agent-tool details[open]').count(),0);await snap('session-markdown-error');await page.keyboard.press('Escape')
    for(const viewport of [{width:1280,height:720},{width:1920,height:1080},{width:900,height:640}]){
      await page.setViewportSize(viewport);await scene('complete');await cases()
      for(const assistant of [false,true]){await page.evaluate(value=>document.body.classList.toggle('preview-assistant',value),assistant);await snap(`cases-${viewport.width}-${assistant?'assistant':'plain'}`);assert.equal(await page.locator('#app').evaluate(el=>el.scrollWidth>el.clientWidth+2),false,`${viewport.width}: horizontal overflow`)}
    }
    await page.evaluate(()=>document.body.classList.remove('preview-assistant'));await page.setViewportSize({width:1380,height:900})
    for(const name of ['home','tasks','create','assets','settings','environment']){await page.evaluate(name=>window.previewMount(name,name==='home'?'home':name==='environment'?'execution':'analysis'),name);await ready(name);if(name==='tasks'){await page.waitForTimeout(800);await page.getByRole('button',{name:'返回任务列表',exact:true}).click();await page.locator('.b03-task-screen').waitFor()}await snap(`${name}-1380`)
      if(name==='create'){
        assert.equal(await page.getByRole('textbox',{name:'参考源码范围',exact:true}).count(),0)
        assert.equal(await page.getByRole('combobox',{name:'流程基线',exact:true}).count(),0)
        await page.getByRole('combobox',{name:'源码仓库',exact:true}).selectOption('storage')
        await page.getByRole('textbox',{name:'分析目标',exact:true}).fill('TLS fixture')
        for(const scenario of ['branch-analysis','coverage-analysis','risk-analysis']){
          const choice=page.locator(`button[data-scenario="${scenario}"]`)
          assert.equal(await choice.isEnabled(),true)
          await choice.click()
          assert.equal(await choice.getAttribute('aria-pressed'),'true')
        }
        const scope=page.getByRole('region',{name:'源码范围选择与预览',exact:true})
        assert.equal(await scope.getByRole('button',{name:'选择整个仓库'}).count(),0)
        await scope.getByRole('button',{name:'选择下级目录'}).click()
        const picker=page.getByRole('dialog',{name:'选择源码范围'})
        const confirm=picker.getByRole('button',{name:'确认并预览'})
        assert.equal(await confirm.isDisabled(),true)
        await picker.getByRole('checkbox',{name:'选择 tls',exact:true}).check()
        await confirm.click()
        await scope.getByText('命中 42 个源码文件',{exact:true}).waitFor({timeout:15000})
        await scope.getByRole('button',{name:'查看文件'}).click()
        assert.equal(await scope.locator('.pangea-scope-path-list li').count(),42)
        await snap('scope-preview-42')
        await scope.getByRole('button',{name:'更改目录'}).click()
        await picker.getByRole('button',{name:'清空',exact:true}).click()
        await picker.getByRole('button',{name:'清空选择'}).click()
        assert.equal(await scope.locator('.pangea-scope-path-list').count(),0)
        await snap('scope-preview-cleared')
      }}
    assert.deepEqual(errors,[]);await Promise.all(['failure.txt','failure.png'].map(file=>rm(path.join(out,file),{force:true})));await writeFile(`${out}/verification.json`,JSON.stringify({browser:await browser.version(),checks,windowsNative:'not-tested'},null,2));console.log('COMPLETE',checks.length)
  } catch(error){await page.screenshot({path:`${out}/failure.png`});await writeFile(`${out}/failure.txt`,`step=${active}\n${error.stack}\n${await page.locator('body').innerText()}`);throw error}
} finally { await browser?.close(); server.kill('SIGTERM') }
