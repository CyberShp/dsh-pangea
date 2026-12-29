// Product-owned interactions only. Moving a pointer never updates React state.
const motionKey = 'pangea:reduce-motion'
const allowedMotion = () => !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  && globalThis.document?.documentElement?.dataset?.pangeaMotion !== 'quiet'

function MotionControl() {
  const media = React.useMemo(() => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)'), [])
  const [system, setSystem] = React.useState(!!media?.matches)
  const [quiet, setQuiet] = React.useState(() => {
    const initial = globalThis.__PANGEA_DISPLAY__?.reduced === true
    try {
      const value = globalThis.localStorage?.getItem(motionKey)
      return value == null ? initial : value === '1'
    } catch { return initial }
  })
  React.useEffect(() => {
    const sync = () => setSystem(media.matches)
    media?.addEventListener('change', sync)
    return () => media?.removeEventListener('change', sync)
  }, [media])
  const reduced = system || quiet
  React.useLayoutEffect(() => {
    const root = globalThis.document?.documentElement
    if (!root) return
    root.dataset.pangeaMotion = reduced ? 'quiet' : 'full'
    if (reduced) {
      releaseLight()
      for (const animation of root.getAnimations?.({subtree:true}) ?? []) {
        if (animation.id?.startsWith('pangea-')) animation.cancel()
      }
    }
    return () => { releaseLight(); delete root.dataset.pangeaMotion }
  }, [reduced])
  const [temporary, setTemporary] = React.useState(false)
  const changes = React.useRef(0)
  const toggle = () => {
    if (system) return
    setQuiet(!quiet)
    const display = globalThis.__PANGEA_DISPLAY__
    const revision = ++changes.current
    try { globalThis.localStorage?.setItem(motionKey, quiet ? '0' : '1') } catch { if (!display) setTemporary(true) }
    display?.reduceMotion(!quiet).catch(()=>false).then(saved=>{
      if (changes.current === revision) setTemporary(!saved)
    })
  }
  return h('button', {
    type:'button', 'data-pangea-motion-control':'', 'aria-label':'减少动效', 'aria-pressed':reduced,
    disabled:system, title:system ? '已跟随系统减少动效' : temporary ? '当前动效设置仅本次有效' : reduced ? '启用标准动效' : '减少动效', onClick:toggle,
  }, lineIcon([
    h('path', {key:'body', d:'M4 18a9 9 0 1 1 16 0M5.5 10l2 1M12 6v2M18.5 10l-2 1'}),
    h('path', {key:'needle', d:'M12 15l4-5'}),
    h('circle', {key:'pin', cx:12, cy:15, r:1.25}),
  ],17,1.75), h('span',null,reduced ? '减少动效' : '标准动效'))
}

// Background glides independently of labels. Each group owns its previous
// selection so rapid keyboard changes never animate a stale text snapshot.
const selectionBounds = new WeakMap()
function selectionRef(button) {
  if (!button?.getBoundingClientRect) return
  const group = button.closest('[data-pangea-product-nav]') || button.parentElement
  const previous = selectionBounds.get(group)
  if (button === previous?.button) return
  selectionBounds.set(group, {button})
  if (!allowedMotion() || !previous?.button.isConnected || !button.animate) return
  const from = previous.button.getBoundingClientRect(), to = button.getBoundingClientRect()
  if (!from.width || !to.width || !to.height) return
  previous.animation?.cancel()
  const dx = from.x - to.x, dy = from.y - to.y
  if (Math.abs(dy) > 480 || Math.abs(dx) > 600) return
  const animation = button.animate([
    {transform:`translate(${dx}px,${dy}px) scale(${from.width/to.width},${from.height/to.height})`, opacity:0.6},
    {transform:'translate(0,0) scale(1)', opacity:1},
  ], {id:'pangea-selection', duration:280, easing:'cubic-bezier(.2,.82,.25,1)', pseudoElement:'::before'})
  selectionBounds.set(group, {button, animation})
}

const focusButtons = [
  '[data-pangea-new-session]', '[data-pangea-nav-button]', '.b06-button', '.b03-task-action',
  '.btn.primary', '.pg-primary', '.pg-action', '.pg-shortcut', '.pg-space-action',
  '[data-pangea-assistant-new]', '[data-pangea-discussion-open]', '.ext-action[data-ext-action=install]',
].join(',')
let focusedButton, lightFrame
function releaseLight() {
  if (lightFrame) cancelAnimationFrame(lightFrame)
  lightFrame = null
  if (!focusedButton) return
  focusedButton.style.removeProperty('--pg-light-x')
  focusedButton.style.removeProperty('--pg-light-y')
  focusedButton = null
}
function moveLight(event) {
  if (event.pointerType === 'touch' || !allowedMotion()) return releaseLight()
  const target = event.target.closest?.(focusButtons)
  if (target !== focusedButton) releaseLight()
  if (!target || target.disabled || event.buttons) return
  focusedButton = target
  if (lightFrame) cancelAnimationFrame(lightFrame)
  const {clientX, clientY} = event
  lightFrame = requestAnimationFrame(() => {
    lightFrame = null
    if (!target.isConnected || target.disabled || !allowedMotion()) return releaseLight()
    const box = target.getBoundingClientRect()
    target.style.setProperty('--pg-light-x', Math.round(clientX - box.left) + 'px')
    target.style.setProperty('--pg-light-y', Math.round(clientY - box.top) + 'px')
  })
}
const lightEvents = {onPointerMove:moveLight, onPointerLeave:releaseLight, onPointerCancel:releaseLight}

function pageArrival(node) {
  if (!node?.animate || !allowedMotion() || node.hidden) return
  // Do not transform the scrolling viewport or change the containing block of
  // fixed dialogs. Activity keeps the page's controls and drafts mounted.
  node.getAnimations().filter(a=>a.id === 'pangea-arrival').forEach(a=>a.cancel())
  node.animate([{opacity:.58},{opacity:1}],{id:'pangea-arrival',duration:190,easing:'ease-out'})
}



// A task can be opened by the home page or by the analysis catalog. Their
// components are independent React Activities. Watch only after an explicit
// navigation, until the destination with the same task ID has actually mounted.
function installTaskTransitions(doc) {
  const win = doc.defaultView
  if (!win?.MutationObserver || !win.Element?.prototype.animate) return () => {}
  let pending, teardown, frame, timeout, returnTo
  const visible = el => {
    if (!el?.isConnected || !el.getClientRects().length) return false
    const r=el.getBoundingClientRect()
    return r.width > 1 && r.height > 1 && r.bottom>0 && r.top<win.innerHeight && r.left<win.innerWidth && r.right>0
  }
  const clear = () => {
    pending?.disconnect()
    win.clearTimeout(timeout)
    win.cancelAnimationFrame(frame)
    frame=0
    pending = null
    teardown?.()
    teardown = null
  }
  const rect = el => {
    const {left,top,width,height}=el.getBoundingClientRect()
    return {left,top,width,height}
  }
  const origin = (box,el) => {
    const style = win.getComputedStyle(el)
    return {box:rect(box),title:rect(el),size:parseFloat(style.fontSize),text:el.textContent.trim()}
  }
  function lift(from,box,title) {
    if (!visible(title) || !allowedMotion()) return
    // Do not measure a transient translated position from a page entrance.
    for (const node of [title, title.closest('.pangea-page-header,.pg-recent')]) {
      for (const effect of node?.getAnimations() ?? []) {
        if (effect.animationName === 'pg-settle') effect.finish()
      }
    }
    const to=origin(box,title)
    if (!from.text || !to.text || from.text!==to.text || !to.size || !from.size) return
    const dx=from.title.left-to.title.left, dy=from.title.top-to.title.top
    if (Math.hypot(dx,dy)<8) return
    // The incoming page may narrow the title. Keep the text clipped to the
    // true source line until it is clear of the row actions.
    const scale=from.size/to.size
    const inset=Math.max(0,to.title.width-from.title.width/scale)
    const transition={id:'pangea-task-lift',duration:390,easing:'cubic-bezier(.19,.79,.18,1)'}
    // Text only. Do not duplicate forms, session IDs or hidden controls.
    const caption=doc.createElement('span'), sheet=doc.createElement('div')
    caption.className='pg-moving-title'
    sheet.className='pg-moving-surface'
    for (const el of [sheet,caption]) el.setAttribute('aria-hidden','true')
    caption.textContent=to.text
    const computed=win.getComputedStyle(title)
    Object.assign(caption.style,{left:to.title.left+'px',top:to.title.top+'px',width:to.title.width+'px',
      height:to.title.height+'px',font:computed.font,letterSpacing:computed.letterSpacing,color:computed.color})
    Object.assign(sheet.style,{left:to.box.left+'px',top:to.box.top+'px',width:to.box.width+'px',height:to.box.height+'px'})
    doc.body.append(sheet,caption)
    const lift=caption.animate([
      {transform:`translate(${dx}px, ${dy}px) scale(${scale})`,clipPath:`inset(0 ${inset}px 0 0)`},
      {transform:'translate(0px, 0px) scale(1)',clipPath:'inset(0px)'},
    ],transition)
    const surface=sheet.animate([
      {transform:`translate(${from.box.left-to.box.left}px, ${from.box.top-to.box.top}px) scale(${from.box.width/to.box.width},${from.box.height/to.box.height})`,opacity:.94},
      {opacity:.72,offset:.67},
      {transform:'none',opacity:0},
    ],transition)
    const destination=box.closest('.pangea-task-header') ? box.closest('[data-pangea-product-content]') : title
    destination.dataset.pgLanding=destination===title ? 'title' : 'detail'
    const finish=()=>{
      if (teardown!==finish) return
      teardown=null
      lift.cancel(); surface.cancel()
      delete destination.dataset.pgLanding
      caption.remove(); sheet.remove()
    }
    teardown=finish
    lift.finished.then(finish,finish)
  }
  function capture(event) {
    clear()
    if (event.button!==0) return
    const action=event.target.closest?.('button')
    if (!action || action.disabled) return
    const home=action.matches('[data-pangea-nav-brand] button[aria-label=PANGEA]')
    if (!allowedMotion() && !home && !action.hasAttribute('data-pg-open')) return
    const region=doc.querySelector('[data-pangea-product-content]:not([hidden])')
    if (!region) return
    // These panels replace their navigation element at the React Activity
    // boundary. Animate only the selected surface, never translate its text.
    const groups=['.pg-filters','.vr-tabs','.iw-nav [role=tablist]','.vd-bar .vd-tabs','.kl-nav nav','.pangea-asset-tabs','.pangea-asset-detail-subtabs',
      '.b03-task-filters','.b03-overview-nav,.task-tabs,nav[aria-label="PANGEA 分析页面"]']
    const selector=groups.find(value=>action.closest(value))
    if (selector) {
      const current='button:is([aria-pressed=true],[aria-current=page],[aria-selected=true])'
      const before=action.closest(selector).querySelector(current)
      if (!visible(before) || before===action) return
      const from=rect(before)
      frame=win.requestAnimationFrame(()=>{
        frame=0
        const group=[...region.querySelectorAll(selector)].find(visible)
        const after=group?.querySelector(current)
        if (!visible(after) || !allowedMotion()) return
        const to=rect(after)
        if (Math.abs(to.top-from.top)>100) return
        after.animate([
          {transform:`translate(${from.left-to.left}px,${from.top-to.top}px) scale(${from.width/to.width},${from.height/to.height})`},
          {transform:'none'},
        ], {id:'pangea-tab', duration:265, easing:'cubic-bezier(.16,.84,.24,1)', pseudoElement:'::before'})
      })
      return
    }
    const back=home || action.matches('.pangea-back-button')
    if (!back && !action.matches('[data-pg-open], .b03-task-title, .b03-task-open, .pangea-task-row .b03-task-run')) return
    // The same task can be in the hero, the recent list and its preview.
    // Remember only the originating control in this workspace, not a DOM node.
    const source = home ? [...region.querySelectorAll('.pangea-task-header[data-pg-task]')].find(el=>el.getClientRects().length)
      : action.closest('[data-pg-task]')
    const id=source?.dataset.pgTask
    const workspace=doc.querySelector('[data-pangea-project]')?.title
    const saved=home && returnTo?.id===id && returnTo?.workspace===workspace ? returnTo : null
    if (home) returnTo=null
    if (!id) return
    if (action.dataset.pgOpen) returnTo={id,workspace,control:action.dataset.pgOpen}
    const title=source.querySelector('h1,[data-pg-title],.b03-task-title .pangea-preview-title')
    const from=allowedMotion() && visible(title) ? origin(source,title) : null
    if (!from && !saved) return
    const targets = home ? '.pg-hero, .pg-task-table tr, .pg-preview' : back ? '.pangea-task-row' : '.pangea-task-header'
    function check() {
      if (!pending || frame) return
      frame=win.requestAnimationFrame(()=>{
        frame=0
        if (!pending) return
        const choices=[...region.querySelectorAll(targets)].filter(el=>el.dataset.pgTask===id && visible(el))
        if (!choices.length) return
        const trigger=saved && [...region.querySelectorAll('[data-pg-open]')].find(el=>
          el.dataset.pgOpen===saved.control && el.closest('[data-pg-task]')?.dataset.pgTask===id && visible(el))
        const box=trigger ? trigger.closest('[data-pg-task]') : choices[0]
        const label=box.querySelector('h1,[data-pg-title],.b03-task-title .pangea-preview-title')
        if (!visible(label)) return
        clear()
        // Focus belongs to the return route even with animation disabled.
        const current=doc.activeElement
        if (trigger && (current===action || current===doc.body || current===box || current?.tagName==='H1')) {
          trigger.focus({preventScroll:true})
        }
        if (from && label.textContent.trim()===from.text) lift(from,box,label)
      })
    }
    pending=new win.MutationObserver(check)
    pending.observe(region,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-pg-task','style','hidden']})
    timeout=win.setTimeout(clear,1050)
    frame=0
    check()
  }
  doc.addEventListener('click',capture,true)
  win.addEventListener('resize',clear)
  doc.addEventListener('wheel',clear,{passive:true,capture:true})
  return ()=>{
    clear()
    doc.removeEventListener('click',capture,true)
    win.removeEventListener('resize',clear)
    doc.removeEventListener('wheel',clear,true)
  }
}
