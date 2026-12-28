// Run after building the client with the same Playwright setup as fault-injection-browser.mjs.
// Render the installed plugin entry points without starting a host, then measure in Chromium.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { injectionStyle } from '../src/injection-style.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const pages = new Map()
const ctx = {
  effect: register => register(),
  pangea: { registerPage: page => pages.set(page.id, page.component) },
}
const loader = { load: spec => spec.factory(() => React).apply(ctx) }
const client = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
runInNewContext(client, { window: { __ModuleLoader__: loader }, URL, URLSearchParams, TextEncoder, TextDecoder })

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true })
try {
  const page = await browser.newPage()
  const shell = '<style>*{box-sizing:border-box}html,body,main{margin:0;height:100%}main{overflow:auto}</style>'
  for (const [id, selector, limit] of [
    ['workbench', '.pangea-content', 1800],
    ['analysis', '.pangea-content', 1800],
    ['injection', '.ed-inner', 1500],
    ['execution', '.ed-inner', Infinity],
    ['knowledge', '.kl-page', 1680],
  ]) {
    const html = renderToStaticMarkup(React.createElement(pages.get(id), { scope: { cwd: '/demo' }, visible: true }))
    await page.setContent(shell + '<main>' + html + '</main>')
    // React 18 server rendering escapes CSS nesting selectors in style text.
    if (React.version.startsWith('18.')) await page.evaluate(() => {
      const decoder = document.createElement('textarea')
      for (const style of document.querySelectorAll('style')) {
        decoder.innerHTML = style.textContent
        style.textContent = decoder.value
      }
    })
    const target = page.locator(selector)
    for (const [width, rail] of [[2560, 210], [1920, 210], [1920, 64], [1320, 210], [1024, 210], [2560, 210]]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.locator('main').evaluate((node, px) => { node.style.marginLeft = px + 'px' }, rail)
      const check = async () => {
        const metrics = await target.evaluate(node => {
          const parent = node.parentElement
          const style = getComputedStyle(node)
          return {
            available: parent.clientWidth, width: node.offsetWidth,
            overflow: parent.scrollWidth - parent.clientWidth,
            padding: [style.paddingLeft, style.paddingRight],
            centered: Math.abs(node.getBoundingClientRect().left - parent.getBoundingClientRect().left
              - (parent.clientWidth - node.offsetWidth) / 2) <= 1,
          }
        })
        const label = id + ' at ' + width + ' with ' + rail + 'px navigation'
        assert.equal(metrics.width, Math.min(limit, metrics.available), label)
        assert.ok(metrics.centered && metrics.overflow <= 1, label)
        if (metrics.available >= 1200) assert.deepEqual(metrics.padding, ['24px', '24px'], label)
      }
      await check()
      if (id === 'injection') {
        // Task-specific styles mount only after the first activity arrives.
        const style = await page.addStyleTag({ content: injectionStyle })
        await check()
        await style.evaluate(node => node.remove())
      }
    }
  }
} finally {
  await browser.close()
}
