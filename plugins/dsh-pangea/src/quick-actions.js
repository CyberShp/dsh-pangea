// Commands use the same session, page availability and tool services as the product rail.
// Only expose navigation here. Commands never execute an Agent action or grant approval.
function quickGroups(service, scope, pageId) {
  if (!scope?.sessionId) return []
  const { pages } = service.getSnapshot()
  const available = id => pages.some(page => page.id === id && pageIsAvailable(page, scope))
  const pagesFor = ids => ids.filter(id => id !== pageId && available(id))
    .map(id => [id, pageLabels[id], () => service.openPage(scope, id)])
  const tools = [['editor','文件','file'], ['terminal','终端','terminal'], ['browser','浏览器','browser']]
    .filter(([id]) => service.toolAvailable(id))
    .map(([id, label, icon]) => [icon, label, () => service.openTool(scope, id)])
  const settings = []
  if (available('settings')) {
    settings.push(['settings', '外观与动效', () => service.openPage(scope, 'settings', {
      panel:'motion', source:pageId === 'settings' ? 'workbench' : pageId,
      sessionId:scope.sessionId, cwd:scope.cwd,
    })])
    for (const [panel, label, icon] of [['extensions','工具与技能绑定','mcp'], ['build','自动构建绑定','injection']]) {
      if (pageId !== 'settings' && service.getBindingPanel(panel)) {
        settings.push([icon, label, () => service.openBindings(scope, panel)])
      }
    }
  }
  return [
    ['file', '项目工具', tools],
    ['assets', '测试资源', pagesFor(['environments', 'knowledge', 'assets'])],
    ['settings', '设置与扩展', settings.concat(pagesFor(['mcp', 'skills']))],
  ].filter(group => group[2].length)
}

// Clip the eligible pointer path to the triangle ending at the child's near edge.
// A reversal or vertical move outside the triangle switches rows immediately.
export function quickAiming(anchor, last, point, child, side) {
  if (!anchor || point.time - anchor.time > 650) return false
  const dx = (side > 0 ? child.left : child.right) - anchor.x
  if (side * dx < 1 || (last && side * (point.x - last.x) < -1)) return false
  const ratio = (point.x - anchor.x) / dx
  return ratio > 0 && ratio <= 1 &&
    point.y >= anchor.y + ratio * (child.top - 8 - anchor.y) - 3 &&
    point.y <= anchor.y + ratio * (child.bottom + 8 - anchor.y) + 3
}

const quickClamp = (n, max) => Math.max(8, Math.min(n, max - 8))
function quickVertical(box, size, height) {
  const below = box.bottom + 6
  const above = box.top - size - 6
  return quickClamp(below + size <= height - 8 || box.top <= height - box.bottom ? below : above, height - size)
}

export function quickLayout(box, width, height, primary, child, offset) {
  const compact = width < primary.width + child.width + 22
  const left = quickClamp(box.left, width - primary.width)
  const side = width - left - primary.width >= Math.min(child.width + 14, left) ? 1 : -1
  const x = compact ? left : side > 0 ? Math.min(left, width - primary.width - child.width - 14)
    : Math.max(left, 14 + child.width)
  const y = quickVertical(box, primary.height, height)
  const childX = compact ? quickClamp(box.left, width - child.width)
    : side > 0 ? x + primary.width + 6 : x - child.width - 6
  const childY = compact ? quickVertical(box, child.height, height)
    : quickClamp(y + offset, height - child.height)
  return { x, y, childX, childY, compact, side }
}

function QuickActions({ service, scope, pageId }) {
  const trigger = React.useRef(null)
  const popup = React.useRef(null)
  const id = React.useId()
  const [opened, setOpened] = React.useState(null)
  const [failure, setFailure] = React.useState('')
  const groups = quickGroups(service, scope, pageId)
  const signature = JSON.stringify(groups.map(([icon,, actions]) => [icon, actions.map(([key]) => key)]))
  const expanded = opened?.signature === signature && groups.length > 0
  const open = (last = false) => {
    setFailure('')
    setOpened({ signature, last })
  }
  const close = (restore = true) => {
    setOpened(null)
    if (restore) trigger.current?.focus({preventScroll:true})
  }
  React.useLayoutEffect(() => {
    if (!expanded) {
      if (opened) setOpened(null)
      return
    }
    return activateQuickMenu(trigger.current, popup.current, opened.last, close)
  }, [expanded, opened])
  React.useEffect(() => {
    if (!failure) return
    const timer = setTimeout(() => setFailure(''), 3200)
    return () => clearTimeout(timer)
  }, [failure])
  if (!groups.length) return null
  const arrow = () => lineIcon([h('path',{key:'turn',d:'m9 6 6 6-6 6'})],14)
  const item = {type:'button', role:'menuitem', tabIndex:-1}
  return h(React.Fragment, null,
    h('button', {
      type:'button', ref:trigger, 'data-pangea-quick':'', 'aria-label':'快捷操作',
      'data-pangea-hint':expanded ? undefined : '快捷操作', 'aria-haspopup':'menu',
      'aria-expanded':expanded, 'aria-controls':expanded ? id : undefined,
      onClick:() => expanded ? close() : open(),
      onKeyDown:event => {
        if (!expanded && ['ArrowUp','ArrowDown'].includes(event.key)) {
          event.preventDefault()
          open(event.key === 'ArrowUp')
        }
      },
    }, lineIcon([h('path',{key:'command',d:'M9 9h6v6H9ZM9 9H6a3 3 0 1 1 3-3Zm6 0V6a3 3 0 1 1 3 3ZM9 15v3a3 3 0 1 1-3-3Zm6 0h3a3 3 0 1 1-3 3Z'})],17)),
    failure && h('span', {role:'status', 'data-pangea-quick-note':''}, failure),
    expanded && h('div', {ref:popup, 'data-pangea-quick-popup':''},
      h('div', {id, role:'menu','aria-label':'快捷操作'},
        groups.map(([icon,label], i) => h('button', {
          ...item, key:icon, 'data-group':i, 'aria-haspopup':'menu', 'aria-controls':id+'-'+i,
        }, navIcon(icon), h('span', null, label), arrow()))),
      groups.map(([icon,label,actions], i) => h('div', {
        key:icon, id:id+'-'+i, role:'menu', 'aria-label':label,
      },
      h('button',{...item,'data-back':'','aria-label':'返回快捷操作'},arrow(), label),
      actions.map(([key,name,run]) => h('button', {
        ...item, key:name, onClick:() => {
          close()
          if (run() === false) setFailure(name+'暂不可用，请检查当前会话')
        },
      }, navIcon(key), name))))))
}

// All pointer and keyboard handling is confined to the open menu. Outside clicks
// keep their native target and focus; the rest of the document is never covered.
export function activateQuickMenu(trigger, popup, lastGroup, close) {
  const doc = trigger.ownerDocument
  const win = doc.defaultView
  const [list, ...panels] = popup.children
  const rows = [...list.children]
  let selected = lastGroup ? rows.length - 1 : 0
  let side, compact, showing = false, timer, anchor, last
  const focus = node => node?.focus({preventScroll:true})
  const cancel = () => win.clearTimeout(timer)
  const place = (node, x, y) => Object.assign(node.style, {left:x+'px', top:y+'px'})
  const layout = () => {
    const panel = panels[selected]
    const row = rows[selected]
    list.hidden = false
    panels.forEach((el, index) => { el.hidden = index !== selected })
    const width = doc.documentElement.clientWidth
    const height = win.innerHeight
    const narrow = width < list.offsetWidth + panel.offsetWidth + 22
    popup.dataset.narrow = String(narrow)
    if (compact !== narrow) showing = panel.contains(doc.activeElement)
    const pos = quickLayout(trigger.getBoundingClientRect(), width, height,
      {width:list.offsetWidth, height:list.offsetHeight}, {width:panel.offsetWidth, height:panel.offsetHeight},
      row.offsetTop - list.scrollTop - 6)
    side = pos.side
    compact = pos.compact
    popup.dataset.left = String(!compact && side < 0)
    list.hidden = compact && showing
    panel.hidden = compact && !showing
    rows.forEach((node, index) => node.setAttribute('aria-expanded', String(index === selected && !panel.hidden)))
    place(list, pos.x, pos.y)
    place(panel, pos.childX, pos.childY)
  }
  const choose = (i, enter = false) => {
    cancel()
    anchor = last = null
    selected = i
    showing = enter
    layout()
    focus(enter ? panels[i].children[1] : rows[i])
  }
  const click = e => {
    const row = rows.indexOf(e.target.closest('[data-group]'))
    if (row !== -1) choose(row, true)
    else if (e.target.closest('[data-back]')) choose(selected)
  }
  const track = e => {
    if (compact || e.pointerType === 'touch' || e.buttons) return
    cancel()
    const row = e.target.closest('[data-group]')
    const i = rows.indexOf(row)
    const point = {x:e.clientX, y:e.clientY, time:e.timeStamp}
    if (i < 0) anchor = null
    else if (i === selected) anchor = point
    else if (quickAiming(anchor, last, point, panels[selected].getBoundingClientRect(), side)) {
      timer = win.setTimeout(() => choose(i), 285)
    } else {
      choose(i)
      anchor = point
    }
    last = point
  }
  const key = event => {
    const child = panels[selected].contains(event.target)
    const choices = child ? [...panels[selected].children].slice(compact ? 0 : 1) : rows
    const i = choices.indexOf(event.target)
    const move = {ArrowUp:i-1, ArrowDown:i+1, Home:0, End:choices.length-1}
    if (event.key === 'Tab') { close(); return }
    if (event.key === 'Escape') close()
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') choose(selected, !child)
    else if (Object.hasOwn(move, event.key)) {
      const next = (move[event.key]+choices.length)%choices.length
      if (child) focus(choices[next])
      else choose(next)
      choices[next].scrollIntoView({block:'nearest'})
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  const outside = e => {
    if (!trigger.contains(e.target) && !popup.contains(e.target)) close(false)
  }
  const dismiss = event => { if (event.target === win) close(false) }
  const listeners = [
    [doc,'pointerdown',outside], [doc,'focusin',outside], [win,'blur',dismiss], [win,'resize',layout],
    [list,'scroll',layout], [list,'pointermove',track], [list,'pointerleave',cancel],
    [popup,'keydown',key], [popup,'click',click],
  ]
  choose(selected)
  for (const [node, type, fn] of listeners) node.addEventListener(type, fn, true)
  return () => {
    cancel()
    for (const [node, type, fn] of listeners) node.removeEventListener(type, fn, true)
  }
}

// Opt-in only. The first icon needs a deliberate hover; siblings in the same
// toolbar share a short warm period. Keyboard focus is immediate, touch is silent.
export function installQuickHints(doc) {
  const win = doc.defaultView
  if (!win || !doc.addEventListener) return () => {}
  let source, timer, tip, warmGroup, warmTimer, warmUntil = 0
  const owner = target => target?.closest?.('[data-pangea-hint]')
  const group = node => node.closest('[data-pangea-topbar],[data-pangea-product-nav]') || node.parentElement
  const hide = () => {
    win.clearTimeout(timer)
    if (tip) {
      warmUntil = Date.now() + 400
      warmGroup = group(source)
      win.clearTimeout(warmTimer)
      warmTimer = win.setTimeout(() => { warmGroup = null }, 400)
      tip.remove()
    }
    source = tip = null
  }
  const enter = e => {
    const node = owner(e.target)
    if (!node || node === owner(e.relatedTarget) || e.pointerType === 'touch') return
    const keyboard = e.type === 'focusin'
    if (keyboard && !node.matches(':focus-visible')) return
    hide()
    const blocked = () => !keyboard && doc.documentElement.dataset.pangeaHover === 'off'
    if (blocked()) return
    source = node
    const show = () => {
      const label = node.dataset.pangeaHint
      if (!label || source !== node || blocked() || !node.isConnected || !node.getClientRects().length) return
      tip = doc.createElement('span')
      tip.textContent = label
      tip.dataset.pangeaQuickHint = keyboard ? 'focus' : 'hover'
      tip.setAttribute('aria-hidden','true')
      doc.body.append(tip)
      const box = node.getBoundingClientRect()
      const width = doc.documentElement.clientWidth, height = win.innerHeight
      const w = tip.offsetWidth, h = tip.offsetHeight
      const rail = node.closest('[data-pangea-product-nav]')
      const right = rail && box.right + w + 15 <= width
      const x = right ? box.right + 7 : quickClamp(box.left + (box.width - w)/2, width - w)
      const y = right ? quickClamp(box.top + (box.height - h)/2, height - h) : quickVertical(box, h, height)
      Object.assign(tip.style, {left:x+'px', top:y+'px'})
    }
    if (keyboard || (warmGroup === group(node) && Date.now() < warmUntil)) show()
    else timer = win.setTimeout(show, 350)
  }
  const leave = e => {
    if (source && owner(e.target) === source && owner(e.relatedTarget) !== source) hide()
  }
  const escape = event => { if (event.key === 'Escape' && source) hide() }
  const dismiss = () => { if (source) hide() }
  const listeners = [
    [doc,'pointerover',enter], [doc,'pointerout',leave], [doc,'focusin',enter], [doc,'focusout',leave],
    [doc,'pointerdown',dismiss], [doc,'keydown',escape], [doc,'scroll',dismiss],
    [win,'blur',dismiss], [win,'resize',dismiss],
  ]
  for (const [node,type,fn] of listeners) node.addEventListener(type,fn,true)
  return () => {
    hide()
    win.clearTimeout(warmTimer)
    for (const [node,type,fn] of listeners) node.removeEventListener(type,fn,true)
  }
}
