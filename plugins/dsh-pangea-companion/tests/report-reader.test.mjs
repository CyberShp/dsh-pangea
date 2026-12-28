import test from 'node:test'
import assert from 'node:assert/strict'
import { renderReportDocument } from '../src/report-reader.js'

test('saved reports retain text, tables and local navigation without running source markup', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
  catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    return t.skip('DOM dependency unavailable')
  }
  const window = new Window({ url: 'http://localhost/' })
  t.after(() => window.close())
  const root = window.document.createElement('section')
  window.document.body.append(root)
  renderReportDocument(root, `<!doctype html><html><head><style>p{display:none}</style></head>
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
  assert.throws(() => renderReportDocument(root, '<html><body></body></html>'), /没有可显示的报告正文/)
})
