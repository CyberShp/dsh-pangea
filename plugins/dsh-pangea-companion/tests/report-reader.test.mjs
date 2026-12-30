import test from 'node:test'
import assert from 'node:assert/strict'
import { renderReportDocument, reportReadingKey, saveReportPlace, resumeReportPlace } from '../src/report-reader.js'

async function createReaderWindow(t) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    return t.skip('DOM dependency unavailable')
  }
  const window = new Window({ url: 'http://localhost/' })
  t.after(() => window.close())
  return window
}

test('saved reports retain text, tables and local navigation without running source markup', async t => {
  const window = await createReaderWindow(t)
  if (!window) return
  const root = window.document.createElement('section')
  window.document.body.append(root)
  const disconnect = renderReportDocument(root, `<!doctype html><html><head><style>p{display:none}</style></head>
    <body><nav><a href="#target">用例总览</a></nav><main id="main" onclick="unused()">
    <h1 style="color:red">已保存的报告</h1><details><summary>详情</summary>
    <h2 id="target">第 1 项</h2><table><tbody><tr><td colspan="2">连接成功</td></tr></tbody></table>
    <pre>&lt;code&gt;</pre></details><a href="https://example.invalid/">原始链接</a>
    <script>window.unwanted=true</script><iframe></iframe><img alt="test">
    </main></body></html>`)
  assert.equal(root.querySelector('h1').textContent, '已保存的报告')
  assert.equal(root.querySelector('td').colSpan, 2)
  assert.equal(root.querySelector('pre').textContent, '<code>')
  assert.equal(root.querySelector('iframe,script,img,style,a,[href],[onclick],[style],[id]'), null)
  assert.equal(window.unwanted, undefined)
  assert.match(root.textContent, /原始链接/)
  let scrolled = false
  root.querySelector('h2').scrollIntoView = () => { scrolled = true }
  assert.equal(root.querySelector('details').open, false)
  root.querySelector('nav button').click()
  assert.equal(root.querySelector('details').open, true)
  assert.equal(scrolled, true)
  assert.equal(root.querySelector('nav button').getAttribute('aria-current'), 'location')
  assert.equal(root.ownerDocument.activeElement, root.querySelector('h2'))
  disconnect()
  assert.throws(() => renderReportDocument(root, '<html><body></body></html>'), /没有可显示的报告正文/)
})

test('analysis report fields are localized only in recognized sections, with original state codes intact', async t => {
  const window = await createReaderWindow(t)
  if (!window) return
  const root = window.document.createElement('article')
  window.document.body.append(root)
  const html = `<div><nav>目录</nav><main><h1>PANGEA 模块分析报告</h1><p>分析说明</p>
    <ul><li>Run: <code>tls-01</code></li><li>分析语言：C/C++</li>
    <li>Analysis profile: <code>behavior-test-v2</code></li>
    <li>Lifecycle: <code>complete</code></li><li>Quality: <code>UNRESOLVED</code></li><li>质量范围：用例</li></ul>
    <h2>覆盖数据来源与匹配诊断</h2><ul><li>输入来源：0；位置匹配：0</li></ul><p>[]</p>
    <h2>风险依据</h2><details><summary><code>例一</code></summary><div><ul>
    <li><strong>trigger</strong>：异步通知</li><li><strong>custom</strong>：自定义字段</li></ul><p>[]</p>
    <pre>trigger：[] &lt;img&gt;</pre></div></details></main></div>`
  renderReportDocument(root, html)
  const fields=root.querySelector('.pg-report-fields')
  assert.match(fields.textContent,/运行编号tls-01/)
  assert.match(fields.textContent,/分析语言C\/C\+\+/)
  assert.match(fields.textContent,/未判定\s+UNRESOLVED/)
  assert.equal(root.querySelector('.pg-report-empty').title,'[]')
  assert.equal(root.querySelector('details p').textContent,'[]')
  assert.equal(root.querySelector('pre').textContent,'trigger：[] <img>')
  assert.match(root.querySelector('details').textContent,/触发条件：异步通知custom：自定义字段/)
  assert.equal(root.querySelector('strong').title,'trigger')
  renderReportDocument(root,html.replace('Analysis profile:', 'Alternate profile:'))
  assert.equal(root.querySelector('.pg-report-fields'),null)
  assert.match(root.textContent,/Quality: UNRESOLVED/)
  assert.match(root.textContent,/trigger：异步通知/)
})

test('opening a report row at the bottom reveals its content and cleanup cancels pending scroll', async t => {
  const view = await createReaderWindow(t)
  if (!view) return
  const root = view.document.createElement('article')
  view.document.body.append(root)
  const close=renderReportDocument(root,'<details><summary>风险依据</summary><p>记录</p></details>')
  const item=root.querySelector('details')
  root.getBoundingClientRect=()=>({top:30,bottom:600})
  item.getBoundingClientRect=()=>({top:528,bottom:758,height:230})
  const scrolls=[]
  item.scrollIntoView=opts=>scrolls.push(opts.block)
  let frame
  view.requestAnimationFrame=fn=>{frame=fn;return 8}
  view.cancelAnimationFrame=id=>{if(id===8)frame=null}
  const activate=()=>{
    item.open=false
    item.querySelector('summary').dispatchEvent(new view.MouseEvent('click',{bubbles:true}))
    item.open=true
  }
  activate()
  frame()
  assert.deepEqual(scrolls,['nearest'])
  item.getBoundingClientRect=()=>({top:168,bottom:1128,height:960})
  activate()
  frame()
  assert.deepEqual(scrolls,['nearest','start'])
  activate()
  close()
  assert.equal(frame,null)
})

test('only the exact saved report revision and task may restore expanded findings, scroll and focus', async t => {
  const window = await createReaderWindow(t)
  if (!window) return
  const html='<nav>章节</nav><details><summary>风险说明</summary>原文</details>'
  const key=await reportReadingKey('run-a','session','report.html',html)
  assert.ok(key)
  const make=()=>{
    const host=window.document.createElement('article')
    host.innerHTML=html
    window.document.body.append(host)
    return host
  }
  const old=make()
  old.querySelector('details').open=true
  old.querySelector('summary').focus()
  old.scrollTop=672
  old.querySelector('nav').scrollLeft=47
  const place=saveReportPlace(old,key)
  assert.doesNotMatch(JSON.stringify(place),/风险说明|原文/)
  old.remove()
  const host=make()
  for(const changed of [
    await reportReadingKey('run-b','session','report.html',html),
    await reportReadingKey('run-a','session','report.html',html.replace('原文','修订')),
    await reportReadingKey('run-a','other','report.html',html),
  ]){
    resumeReportPlace(host,changed,place,true)
    assert.equal(host.scrollTop,0)
    assert.equal(host.querySelector('details').open,false)
  }
  resumeReportPlace(host,key,place,true)
  assert.equal(host.querySelector('details').open,true)
  assert.equal(host.scrollTop,672)
  assert.equal(host.querySelector('nav').scrollLeft,47)
  assert.equal(window.document.activeElement,host.querySelector('summary'))
})
