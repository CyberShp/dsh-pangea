import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'
import { activateQuickMenu, installQuickHints, quickAiming, quickLayout } from '../src/quick-actions.js'

test('only diagonal movement toward the open submenu protects the previously selected row', () => {
  for (const side of [1, -1]) {
    const anchor = {x:280, y:42, time:50}
    const child = {left:side === 1 ? 360 : 40, right:side === 1 ? 520 : 200, top:20, bottom:162}
    const p = {x:280 + 44 * side, y:89, time:180}
    assert.equal(quickAiming(anchor, anchor, p, child, side), true)
    assert.equal(quickAiming(anchor, anchor, {...p, x:280}, child, side), false)
    assert.equal(quickAiming(anchor, anchor, {...p, y:160}, child, side), false)
    assert.equal(quickAiming(anchor, {...p, x:p.x+8*side}, p, child, side), false)
    assert.equal(quickAiming(anchor, anchor, {...p, time:1600}, child, side), false)
  }
})

test('menus flip near the right edge, stay above the bottom edge and stack on narrow screens', () => {
  for (const width of [320, 371, 372, 390, 880, 1330]) {
    for (const left of [10, width/2, width-40]) {
      const pos = quickLayout({left, top:418, bottom:448}, width, 460,
        {width:162,height:126}, {width:188,height:202}, 76)
      assert.equal(pos.compact, width < 372)
      assert.ok(pos.x >= 8 && pos.x+162 <= width-8)
      assert.ok(pos.childX >= 8 && pos.childX+188 <= width-8)
      assert.ok(pos.y >= 8 && pos.y+126 <= 418)
      assert.ok(pos.childY >= 8 && pos.childY+202 <= 452)
      if (!pos.compact) {
        assert.ok(pos.childX >= pos.x+162+6 || pos.x >= pos.childX+188+6)
        if (left === 10) assert.equal(pos.side, 1)
        if (left === width-40) assert.equal(pos.side, -1)
      }
    }
  }
})

async function makeWindow(t) {
  let Window
  try {
    const dom = process.env.HAPPY_DOM_MODULE || createRequire(import.meta.url).resolve('happy-dom')
    ;({ Window } = await import(isAbsolute(dom) ? pathToFileURL(dom).href : dom))
  } catch (error) {
    if (!['MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND'].includes(error.code) || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    t.skip('Optional browser DOM harness unavailable')
    return
  }
  const win = new Window()
  t.after(() => win.close())
  return win
}

test('focus can cross from the primary menu to its children, external clicks are not consumed, teardown removes listeners', async t => {
  const win = await makeWindow(t)
  if (!win) return
  const doc = win.document
  doc.body.innerHTML = '<button>快捷操作</button><div><div><button data-group>项目工具</button><button data-group>测试资源</button></div>' +
    '<div><button data-back>返回</button><button>文件</button></div><div><button data-back>返回</button><button>测试资产</button></div></div><button>其他</button>'
  const [trigger,popup,other] = doc.body.children
  const closed = []
  const stop = activateQuickMenu(trigger,popup,false,restore => closed.push(restore !== false))
  const press = key => doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
  assert.equal(doc.activeElement.textContent, '项目工具')
  press('ArrowDown')
  press('ArrowRight')
  assert.equal(doc.activeElement.textContent, '测试资产')
  assert.deepEqual(closed, [])
  press('ArrowLeft')
  assert.equal(doc.activeElement.textContent, '测试资源')
  press('Escape')
  assert.deepEqual(closed,[true])
  assert.ok(other.dispatchEvent(new win.PointerEvent('pointerdown',{bubbles:true,cancelable:true})))
  assert.deepEqual(closed,[true,false])
  stop()
  other.focus()
  assert.deepEqual(closed,[true,false])
})

test('a deliberate first hover warms adjacent hints, while fast passes, touch and opt-out stay silent', async t => {
  const win = await makeWindow(t)
  if (!win) return
  const doc = win.document
  doc.body.innerHTML = '<header data-pangea-topbar><button data-pangea-hint="文件"></button><button data-pangea-hint="终端"></button></header>'
  const [file, terminal] = doc.querySelectorAll('button')
  for (const node of [file,terminal]) node.getClientRects = () => [node.getBoundingClientRect()]
  const show = (node, pointerType = 'mouse') => node.dispatchEvent(new win.PointerEvent('pointerover',{pointerType,bubbles:true}))
  const hide = node => node.dispatchEvent(new win.PointerEvent('pointerout',{bubbles:true}))
  const label = () => doc.querySelector('[data-pangea-quick-hint]')?.textContent
  const stop = installQuickHints(doc)
  show(file)
  hide(file)
  show(terminal)
  assert.equal(label(),undefined)
  await new Promise(resolve => setTimeout(resolve,400))
  assert.equal(label(),'终端')
  hide(terminal)
  show(file)
  assert.equal(label(),'文件')
  hide(file)
  show(file,'touch')
  assert.equal(label(),undefined)
  doc.documentElement.dataset.pangeaHover='off'
  show(terminal)
  assert.equal(label(),undefined)
  stop()
})
