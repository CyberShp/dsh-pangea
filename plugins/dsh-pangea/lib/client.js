// Native DSH panel. Cordis owns UI placement and session selection.
// Feature plugins register business pages and route handoffs through ctx.pangea.
window.__ModuleLoader__.load({
  id: 'dsh-pangea',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    function createProductUi(React, selectionRef) {
  const h = React.createElement
  function PageHeader({ title, onBack, backLabel = '返回', infoAction, actions }) {
    return h('header', { className: 'pangea-page-header' },
      h('div', { className: 'pangea-page-heading-row' },
        onBack ? h('button', { type: 'button', className: 'pangea-back-button', onClick: onBack, 'aria-label': backLabel, title: backLabel }, '←') : null,
        h('h1', { title }, title)),
      h('div', { className: 'pangea-page-actions' }, infoAction, actions))
  }
  function PageTabs({ items, active, onChange, label = '页面导航' }) {
    return h('nav', { className: 'pangea-page-tabs', 'aria-label': label }, items.map(item => h('button', {
      key: item.id, type: 'button', ref:active === item.id ? selectionRef : null, 'aria-current': active === item.id ? 'page' : undefined,
      disabled: item.disabled, onClick: () => onChange(item.id),
    }, item.label, item.count != null ? h('span', null, item.count) : null)))
  }
  function StatusBadge({ label, tone = 'neutral' }) {
    return h('span', { className: `pangea-status pangea-status-${tone}` }, label)
  }
  function EmptyState({ title, description, action, error = false }) {
    return h('section', { className: 'pangea-empty-state', role: error ? 'alert' : 'status' },
      h('h2', null, title), description ? h('p', null, description) : null, action)
  }
  function MaterialIllustration({ chart = false }) {
    const uid = 'pg-illustration-' + (React.useId?.() ?? 'base').replace(/[^\w-]/g, '')
    const paint = name => `url(#${uid}-${name})`
    const gradient = (name, colors, x2 = '.44', y2 = '1') =>
      h('linearGradient', { id:`${uid}-${name}`, x1:0, y1:0, x2, y2 },
        colors.map((stopColor,index) => h('stop', {key:index,stopColor,offset:index/(colors.length-1)})))
    const path = (d, fill, extra) => h('path', { d, fill, ...extra })
    const ink = (d, stroke, strokeWidth = 3) => path(d, 'none', {stroke,strokeWidth,strokeLinecap:'round',strokeLinejoin:'round'})
    const paper = h('g', {className:'pg-paper'},
      path('M47 10H98L113 25V86Q113 92 107 92H47Q41 92 41 86V16Q41 10 47 10Z',paint('paper'),{stroke:'#a4cfff',strokeWidth:1.4}),
      path('M97 10V21Q97 26 102 26H113Z',paint('fold')),
      ink('M53 24H77','#478ef6',4),ink('M53 33H88','#a2caff',3),
      chart
        ? [27,40,22,49].map((height,i) => h('rect',{key:i,x:52+i*14,y:82-height*.8,width:9,height:height*.8,rx:3,fill:paint(i===2?'sea':'front'),className:'pg-bar',style:{'--pg-index':i}}))
        : h('g',null,ink('M53 42H67M79 42H98M53 51H75','#c1dfff'),ink('M93 32H100','#00b7a3')))
    return h('span', {className:`studio-art ${chart ? 'chart' : 'folder'}`, 'aria-hidden':true},
      h('svg', {viewBox:'0 0 148 118', fill:'none', focusable:'false'},
        h('defs',null,gradient('back',['#5cb9ff','#1268ea','#1148bd']),
          gradient('paper',['#fff','#f6fbff','#dcecff']),gradient('fold',['#c1e4ff','#70b5ff']),
          gradient('front',['#88dcff','#379cff','#0968f5','#1255d9'],'.68'),
          gradient('edge',['#eaffff','#abdfff','#56b8ff'],'1','.12'),
          gradient('sea',['#66f4d3','#00aa9c']),
          h('radialGradient',{id:`${uid}-shadow`},h('stop',{stopColor:'#126af1',stopOpacity:.23}),h('stop',{offset:1,stopColor:'#126af1',stopOpacity:0}))),
        h('ellipse',{cx:75,cy:103,rx:69,ry:12,fill:paint('shadow')}),
        chart ? h('g',{transform:'rotate(-6 74 65)'},
          h('rect',{x:29,y:18,width:76,height:83,rx:10,fill:paint('back')}),paper,
          h('path',{className:'pg-chart-path',d:'M49 68L70 52L83 60L107 38',stroke:'#13b39b',strokeWidth:3,strokeLinecap:'round',strokeLinejoin:'round'}),
          h('circle',{cx:107,cy:38,r:4,stroke:'#fff',strokeWidth:2,fill:'#10b69a'}))
        : h('g',{transform:'rotate(-6 74 64)'},
          path('M15 37Q15 28 24 28H49L59 37H115Q123 37 123 45V92Q123 101 114 101H29Q20 101 20 93Z',paint('back'),{stroke:'#70bcff',strokeWidth:1.3}),
          path('M18 37Q18 32 24 32H47L58 41H116Q120 41 120 46V91H24Z','#1054c9',{opacity:.64}),
          h('g',{className:'pg-sheet'},h('rect',{x:30,y:18,width:70,height:67,rx:7,fill:paint('sea'),stroke:'#a1f5ed',strokeWidth:1.3}),
            ink('M40 27H65M40 35H80','#f3ffff',2.5)),
          paper,
          h('g',{className:'pg-folder-lip'},
            path('M21 90L29 57Q31 49 39 49H127Q136 49 134 59L124 94Q122 102 114 102H31Q19 102 21 90Z',paint('front'),{stroke:'#4398fc',strokeWidth:1.4}),
            path('M22 89L30 57Q32 50 39 50H127Q135 50 133 58L124 91Q121 99 114 99H32Q22 99 22 89Z','none',{stroke:paint('edge'),strokeWidth:1.5}),
            path('M39 51H128Q134 51 132 58L130 65Q68 59 24 85L31 57Q33 51 39 51Z','#fff',{opacity:.16}),
            h('g',{className:'pg-folder-code'},ink('M69 66L59 74L67 81M87 66L95 73L85 81M81 63L73 84','#f5fcff',3.6)),
            h('g',{className:'pg-folder-branch',stroke:'#fff',strokeWidth:3},
              path('M68 65V82M89 66Q89 75 78 75H68','none'),[ [68,64],[68,84],[89,64] ].map(([cx,cy],i)=>h('circle',{key:i,cx,cy,r:3.5,fill:'#2082f6'})))))
      ))
  }
  return Object.freeze({ PageHeader, PageTabs, StatusBadge, EmptyState, MaterialIllustration })
}

    // Product-owned interactions only. Moving a pointer never updates React state.
const motionKey = 'pangea:reduce-motion'
const allowedMotion = () => !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  && globalThis.document?.documentElement?.dataset?.pangeaMotion !== 'quiet'

const allowSharedMotion = () => allowedMotion() && (globalThis.document?.documentElement?.dataset?.pangeaTransition || 'shared') === 'shared'
const allowLight = () => allowedMotion() && (globalThis.document?.documentElement?.dataset?.pangeaHover || 'light') === 'light'

function MotionControl() {
  const state = useAppearance()
  const { quiet: reduced, system, temporary } = state
  const label = {standard:'标准动效', full:'精致动效', light:'轻量动效', static:'静态反馈', custom:'自定义动效'}[currentPreset(state)]
  const toggle = () => { if (!system) motionStore.change({},!reduced) }
  return h('button', {
    type:'button', 'data-pangea-motion-control':'', 'aria-label':'减少动效', 'aria-pressed':reduced,
    disabled:system, 'data-pangea-hint':system ? '已跟随系统减少动效' : temporary ? '当前动效设置仅本次有效' : reduced ? '启用已选动效' : '减少动效', onClick:toggle,
  }, lineIcon([
    h('path', {key:'body', d:'M4 18a9 9 0 1 1 16 0M5.5 10l2 1M12 6v2M18.5 10l-2 1'}),
    h('path', {key:'needle', d:'M12 15l4-5'}),
    h('circle', {key:'pin', cx:12, cy:15, r:1.25}),
  ],17,1.75), h('span',null,label))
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
  if (!allowSharedMotion() || !previous?.button.isConnected || !button.animate) return
  const from = previous.button.getBoundingClientRect(), to = button.getBoundingClientRect()
  if (!from.width || !to.width || !to.height) return
  previous.animation?.cancel()
  const dx = from.x - to.x, dy = from.y - to.y
  if (Math.abs(dy) > 480 || Math.abs(dx) > 600) return
  const animation = button.animate([
    {transform:`translate(${dx}px,${dy}px) scale(${from.width/to.width},${from.height/to.height})`, opacity:0.6},
    {transform:'translate(0,0) scale(1)', opacity:1},
  ], {id:'pangea-selection', duration:motionDuration(280), easing:'cubic-bezier(.2,.82,.25,1)', pseudoElement:'::before'})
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
  if (event.pointerType === 'touch' || !allowLight()) return releaseLight()
  const target = event.target.closest?.(focusButtons)
  if (target !== focusedButton) releaseLight()
  if (!target || target.disabled || event.buttons) return
  focusedButton = target
  if (lightFrame) cancelAnimationFrame(lightFrame)
  const {clientX, clientY} = event
  lightFrame = requestAnimationFrame(() => {
    lightFrame = null
    if (!target.isConnected || target.disabled || !allowLight()) return releaseLight()
    const box = target.getBoundingClientRect()
    target.style.setProperty('--pg-light-x', Math.round(clientX - box.left) + 'px')
    target.style.setProperty('--pg-light-y', Math.round(clientY - box.top) + 'px')
  })
}
const lightEvents = {onPointerMove:moveLight, onPointerLeave:releaseLight, onPointerCancel:releaseLight}

function pageArrival(node) {
  if (!node?.animate || !allowedMotion() || node.hidden || node.ownerDocument?.documentElement?.dataset.pangeaTransition === 'off') return
  // Do not transform the scrolling viewport or change the containing block of
  // fixed dialogs. Activity keeps the page's controls and drafts mounted.
  node.getAnimations().filter(a=>a.id === 'pangea-arrival').forEach(a=>a.cancel())
  node.animate([{opacity:.58},{opacity:1}],{id:'pangea-arrival',duration:motionDuration(190),easing:'ease-out'})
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
    if (!visible(title) || !allowSharedMotion()) return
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
    const transition={id:'pangea-task-lift',duration:motionDuration(390),easing:'cubic-bezier(.19,.79,.18,1)'}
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
        if (!visible(after) || !allowSharedMotion()) return
        const to=rect(after)
        if (Math.abs(to.top-from.top)>100) return
        after.animate([
          {transform:`translate(${from.left-to.left}px,${from.top-to.top}px) scale(${from.width/to.width},${from.height/to.height})`},
          {transform:'none'},
        ], {id:'pangea-tab', duration:motionDuration(265), easing:'cubic-bezier(.16,.84,.24,1)', pseudoElement:'::before'})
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
    const currentWorkspace=()=>doc.querySelector('[data-pangea-project]')?.dataset.pangeaWorkspace
    const workspace=currentWorkspace()
    const saved=home && workspace && returnTo?.id===id && returnTo?.workspace===workspace ? returnTo : null
    if (home || returnTo?.workspace!==workspace) returnTo=null
    if (!id || !workspace) return
    if (action.dataset.pgOpen) returnTo={id,workspace,control:action.dataset.pgOpen}
    const title=source.querySelector('h1,[data-pg-title],.b03-task-title .pangea-preview-title')
    const from=allowSharedMotion() && visible(title) ? origin(source,title) : null
    if (!from && !saved) return
    const targets = home ? '.pg-hero, .pg-task-table tr, .pg-preview' : back ? '.pangea-task-row' : '.pangea-task-header'
    function check() {
      if (!pending || frame) return
      frame=win.requestAnimationFrame(()=>{
        frame=0
        if (!pending) return
        if (workspace!==currentWorkspace()) {clear();return}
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

    /* PANGEA • glyphs on a 64-unit drawing plane. No external assets. */
const makeGlyph = (() => {
  'use strict';
  const N = 240, TAU = Math.PI * 2, pi = Math.PI;
  const unit = x => Math.max(0, Math.min(1, x));
  const ease = x => 1 - (1 - unit(x)) ** 3;
  const mix = (a, b, u) => a + (b - a) * u;
  const shapes = ['rose', 'moon', 'ripple', 'orbit'];
  const modes = ['thinking', 'working', 'waiting', 'idle', 'success', 'error'];
  const terminal = s => s === 'success' || s === 'error';
  const curves = new Map();

  // Sample once, then walk equal arc lengths so that the glint doesn't stall
  // near a petal tip. Petals start and finish at the same central crossing.
  function curve(shape, petals) {
    const key = shape + petals;
    if (curves.has(key)) return curves.get(key);
    const M = N * 10, p = [], q = [], d = [0];
    for (let i = 0; i <= M; i++) {
      const t = i / M, a = t * TAU;
      if (shape === 'rose') {
        const j = Math.floor(t * petals), v = (t * petals - j - .5) * pi;
        const r = 27 * Math.cos(v);
        const u = j * TAU / petals + v * 1.28 / petals - pi / 2;
        p.push(r * Math.cos(u)); q.push(r * Math.sin(u));
      } else if (shape === 'ripple') {
        const f = petals === 3 ? 8 : petals === 5 ? 12 : 5;
        const r = 23.8 + 2.85 * Math.sin(f * a);
        p.push(r * Math.sin(a)); q.push(-r * Math.cos(a));
      } else {
        p.push(27 * Math.sin(a)); q.push(-15 * Math.cos(a));
      }
      if (i) d.push(d[i - 1] + Math.hypot(p[i] - p[i - 1], q[i] - q[i - 1]));
    }
    const xy = new Float32Array(N * 2);
    for (let i = 0, j = 1; i < N; i++) {
      const target = i / N * d[M];
      while (d[j] < target) j++;
      const u = (target - d[j - 1]) / (d[j] - d[j - 1] || 1);
      xy[2*i] = mix(p[j - 1], p[j], u);
      xy[2*i + 1] = mix(q[j - 1], q[j], u);
    }
    const item = { xy, length: d[M] };
    curves.set(key, item);
    return item;
  }
  const palette = Array.from({length: 25}, (_, j) =>
    Array.from({length: 49}, (_, i) => {
      const f = i/48, a = j/24;
      return 'rgb(' + Math.round(mix(12 - f*9, 241, a)) + ',' +
        Math.round(mix(95 + f*95, 133 + f*47, a)) + ',' +
        Math.round(mix(252 - f*44, 20 + f*30, a)) + ')';
    }));

  function target(shape, mode) {
    const work = mode === 'working', wait = mode === 'waiting', idle = mode === 'idle';
    const path = curve(shape, work ? 5 : wait ? 4 : 3);
    return {
      xy: path.xy, length: path.length, amber: +wait, still: +idle,
      orbit: +(shape === 'orbit'), ripple: +(shape === 'ripple'), moon: +(shape === 'moon'),
      speed: idle ? 0 : work ? 96 : wait ? 26 : 60,
      rotate: idle ? 0 : work ? .79 : wait ? .04 : .13,
      moonRate: idle || wait ? 0 : work ? 2.88 : 1.56,
    };
  }
  const fields = ['length','amber','still','orbit','ripple','moon','speed','rotate','moonRate'];
  return function makeGlyph(canvas, options={}) {
    const g = canvas.getContext('2d');
    let shape = shapes.includes(options.shape) ? options.shape : 'rose';
    let state = modes.includes(options.state) ? options.state : 'thinking';
    let reduce = !!options.reduced, pause = false, disposed = false;
    let speed = 1, last = 0, raf = 0, angle = 0, head = .235, lunation = 1.27, tick = 0;
    let size, thin, pixel, morph = 1, end = terminal(state) ? 1 : 0, intro = 1;
    let restingPhase = pi/2;
    let to = target(shape, state), from = to;
    const v = {...to, xy:to.xy.slice()};
    const vertex = new Float32Array(2);
    function dot(x, y, r, fill) {
      g.fillStyle = fill;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    function moveToPhase(frac) {
      const a = (frac + 1) % 1 * N;
      const i = Math.floor(a), j = ((i+1) % N)*2;
      vertex[0] = mix(v.xy[i*2], v.xy[j], a - i);
      vertex[1] = mix(v.xy[i*2+1], v.xy[j+1], a - i);
    }

    function tracer(alpha, colors) {
      const xy = v.xy;
      g.save();
      g.rotate(angle - .5*v.orbit);
      if (v.ripple > .001) {
        const r = 15 + 2.6*Math.sin(tick * 2.45);
        g.globalAlpha = alpha * .24 * v.ripple;
        g.strokeStyle = colors[32]; g.lineWidth = thin * .49;
        g.beginPath(); g.arc(0,0,r,0,TAU); g.stroke();
        g.globalAlpha = alpha * .5 * v.ripple;
        dot(0,0,4.1 + 1.2*Math.cos(tick*2.45),colors[40]);
      }
      if (v.orbit > .001) {
        g.globalAlpha = alpha * v.orbit;
        const light = g.createRadialGradient(-3,-5,0,0,0,10);
        light.addColorStop(0,'#edffff'); light.addColorStop(.42,colors[48]); light.addColorStop(1,colors[1]);
        dot(0,0,9.6,light);
        moveToPhase(head+.5);
        dot(vertex[0],vertex[1],2.9,colors[10]);
      }
      g.beginPath(); g.moveTo(xy[0],xy[1]);
      for (let i=2; i<xy.length; i+=2) g.lineTo(xy[i],xy[i+1]);
      g.closePath();
      g.lineWidth = thin + v.still * .55;
      g.strokeStyle = colors[9];
      g.globalAlpha = alpha * (.31 + v.still*.42);
      g.stroke();
      // Use a continuous curve with a variable-width, blue-to-cyan trail.
      const tail = Math.min(.63,109 / v.length);
      const segments = Math.ceil(N*tail);
      moveToPhase(head - tail);
      for (let i=1; i<=segments; i++) {
        const f = i/segments;
        g.beginPath(); g.moveTo(vertex[0],vertex[1]);
        moveToPhase(head - (1-f)*tail);
        g.lineTo(vertex[0],vertex[1]);
        g.lineWidth = thin * (.79 + .9*f);
        g.globalAlpha = alpha * (.04 + .96 * Math.min(1, f*2.4));
        g.strokeStyle = colors[Math.round(48*ease((f-.41)/.78))];
        g.stroke();
      }
      g.globalAlpha = alpha;
      dot(vertex[0],vertex[1],thin*(.99 + .43*v.orbit),colors[48]);
      if (size >= 42) dot(vertex[0]-.5,vertex[1]-.6,1.16,'#ecffff');
      g.restore();
    }

    function moon(alpha, colors) {
      const r = 25.3 + v.amber * Math.cos(tick * 2) * 1.25;
      g.save(); g.globalAlpha = alpha;
      g.rotate(-.39 + Math.sin(lunation)*.15);
      const night = g.createRadialGradient(-12, -14, 1, -3, -5, r + 6);
      night.addColorStop(0,colors[32]); night.addColorStop(.7,colors[3]);
      night.addColorStop(1,v.amber > .5 ? '#d17607' : '#1753c8');
      dot(0,0,r,night);
      // A full or new moon is symmetric at the instant the lit side changes.
      // At rest the terminator gently breathes around the nearest half moon.
      const k = Math.cos(lunation);
      const sunrise = Math.sin(lunation) >= 0;
      if (!sunrise) g.scale(-1,1);
      const day = g.createRadialGradient(sunrise?12:-12,-13,2,sunrise?1:-1,0,r*1.26);
      day.addColorStop(0,'#faffff'); day.addColorStop(.24, v.amber > .5 ? '#ffefad' : '#b7f9ff');
      day.addColorStop(1,colors[48]);
      g.fillStyle=day;
      g.beginPath(); g.arc(0,0,r,-pi/2,pi/2);
      g.ellipse(0,0,Math.max(.002,Math.abs(k)*r),r,0,pi/2,-pi/2,k>0);
      g.closePath(); g.fill();
      g.globalAlpha=alpha*.28; g.strokeStyle=colors[12]; g.lineWidth=1.15;
      g.beginPath(); g.arc(0,0,r,0,TAU); g.stroke();
      g.restore();
    }
    function finish() {
      const bad = state === 'error', u = unit((end - .19)/.42);
      const wiggle = unit((end - .46)/.26);
      g.save();
      g.strokeStyle = bad ? '#e86451' : '#09a180'; g.lineWidth = thin + 2.35;
      if (bad) g.translate(3.5*Math.sin(wiggle*TAU*1.6)*(1-wiggle),0);
      g.globalAlpha = unit(u*6);
      g.beginPath();
      if (bad) {
        const a = ease(u*1.7), b = ease((u-.39)*1.65);
        g.moveTo(-15,-15); g.lineTo(-15+30*a,-15+30*a);
        if (b>0) {g.moveTo(15,-15); g.lineTo(15-30*b,-15+30*b);}
      } else {
        const a = Math.min(1,ease(u)*2.7), b = unit((ease(u)-1/2.7)/(1-1/2.7));
        g.moveTo(-19,-.8); g.lineTo(-19+13*a,-.8+12.8*a);
        if (b>0) g.lineTo(-6+26*b,12-26*b);
      }
      g.stroke(); g.restore();
    }
    function draw() {
      if (disposed || !pixel) return;
      const delta = ease(morph);
      if (reduce) {morph = intro = 1; if (terminal(state)) end=1;}
      const u = reduce ? 1 : delta;
      for (const name of fields) v[name] = mix(from[name],to[name],u);
      for (let i=0;i<N*2;i++) v.xy[i]=mix(from.xy[i],to.xy[i],u);
      g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,canvas.width,canvas.height);
      g.setTransform(pixel,0,0,pixel,canvas.width/2,canvas.height/2);
      g.lineCap='round';g.lineJoin='round';
      const colors = palette[Math.round(v.amber*24)];
      const alpha = (1 - unit(end/.24)) * ease(intro);
      if (alpha>0 && v.moon<1) tracer(alpha*(1-v.moon),colors);
      if (alpha>0 && v.moon>0) moon(alpha*v.moon,colors);
      if (terminal(state) && end>.19) finish();
    }
    function schedule() {
      if (disposed || pause || document.hidden || !pixel || reduce || raf || (terminal(state) ? end>=.72 : state==='idle' && morph>=1 && intro>=1)) return;
      raf = requestAnimationFrame(frame);
    }
    function frame(now) {
      raf = 0;
      const dt = last ? Math.min(.064,(now-last)/1000)*speed : 0;
      last = now;
      morph = Math.min(1,morph+dt/.52);
      intro = Math.min(1,intro+dt/.24);
      if (terminal(state)) end+=dt;
      angle = (angle + v.rotate*dt)%TAU;
      head = (head + v.speed*dt/v.length)%1;
      tick += dt*v.speed/60;
      const desired = restingPhase + .19*Math.sin(tick*2.2);
      const shift = (desired-lunation+3*pi)%TAU-pi;
      lunation = (TAU+lunation + v.moonRate*dt + shift*v.amber*(1-Math.exp(-8*dt)))%TAU;
      draw();schedule();
    }
    function wake() {
      if (raf) cancelAnimationFrame(raf);
      last=raf=0;draw();schedule();
    }
    function change(nextShape,nextState) {
      if (disposed || (state===nextState && shape===nextShape)) return;
      if (terminal(state) && !terminal(nextState)) intro = 0;
      if (state!==nextState) end = 0;
      if (state !== 'waiting' && nextState === 'waiting') restingPhase = lunation < pi ? pi/2 : 1.5*pi;
      state=nextState;shape=nextShape;
      if (!terminal(state)) {
        from={...v,xy:v.xy.slice()};to=target(shape,state);morph=0;
      }
      if (pause) {morph=intro=1; if (terminal(state)) end=1;}
      wake();
    }
    function resize(rect) {
      if (disposed) return;
      const w = rect?.width || canvas.clientWidth || Number(options.size) || 32;
      const h = rect?.height || canvas.clientHeight || Number(options.size) || 32;
      const dpr = Math.min(3, Math.max(2, window.devicePixelRatio||1));
      const width = Math.round(w*dpr), height = Math.round(h*dpr);
      if (canvas.width!==width) canvas.width=width;
      if (canvas.height!==height) canvas.height=height;
      pixel = Math.min(width,height)/64;
      size = Math.min(w,h);
      thin = 3.05 + 1.35*unit((40-size)/21);
      draw();
      schedule();
    }
    const ro = new ResizeObserver(entries => resize(entries[entries.length - 1]?.contentRect));
    ro.observe(canvas);
    document.addEventListener('visibilitychange',wake);
    return {
      setState(s) {if (modes.includes(s)) change(shape,s);},
      setShape(s) {if (shapes.includes(s)) change(s,state);},
      setReduced(flag) {reduce=!!flag;wake();},
      setSpeed(n) {if (Number.isFinite(n)) speed=Math.max(.05,Math.min(12,n));},
      setPaused(flag) {pause=!!flag;wake();},
      destroy() {disposed=true;cancelAnimationFrame(raf);ro.disconnect();document.removeEventListener('visibilitychange',wake);}
    };
  };
})();

const makeReveal = (() => {
  'use strict';
  const names = ['cloud', 'rings', 'helix'];
  const {sin, cos, PI, exp, hypot, abs, max, min, round} = Math;
  const clamp = x => min(1, max(0, x));
  const smooth = x => (x = clamp(x), x*x*(3-2*x));
  const index = name => max(0, names.indexOf(name));

  // Quantize only the ink, not the dot positions. Each bucket is a single fill.
  const palette = Array.from({length: 24 * 14}, (_, k) => {
    const f = (k % 24) / 23, t = Math.floor(k / 24) / 13;
    const r = round(22 - 16 * t + 24 * (1-f));
    const g = round(99 + 92*t + 24*(1-f));
    const b = round(252 - 64*t*t);
    return {ink: 'rgba('+r+','+g+','+b+','+(.09 + .89*f)+')', size: .068 + .224*f};
  });

  return function makeReveal(canvas, {pattern = 'cloud', reduced = false} = {}) {
    const ctx = canvas.getContext('2d', {alpha: true});
    let w = 0, h = 0, pitch = 0, cols = 0, rows = 0, aspect = 1, density = 1;
    let alive = true, paused = false, frame = 0, last = null, speed = 1;
    let time = 0, mixTime = 1, phase = 'waiting', elapsed = 0, pending, settle;
    let goal = index(pattern), weights = names.map((_, i) => +(i === goal)), from = weights.slice();
    const head = new Int32Array(palette.length);
    let points = [], next, X, Y;
    function layout(rect) {
      if (!alive) return;
      const box = rect?.width && rect?.height ? rect : canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const d = min(3, window.devicePixelRatio || 1);
      if (box.width === w && box.height === h && d === density) return;
      w = box.width; h = box.height; density = d; aspect = w / h;
      canvas.width = round(w*d); canvas.height = round(h*d);
      ctx.setTransform(canvas.width/w, 0, 0, canvas.height/h, 0, 0);
      pitch = max(6.1, min(11, h / 41), Math.sqrt(w*h / 7400));
      cols = Math.floor(w/pitch); rows = Math.floor(h/pitch);
      points = []; next = new Int32Array(rows*cols);
      X = new Float32Array(rows*cols); Y = new Float32Array(rows*cols);
      const far = hypot(w,h)*.5;
      for(let i = 0; i < cols; ++i) {
        const px = (i - (cols-1)*.5)*pitch, x = px*2/w, u = x*aspect;
        for(let j = 0; j < rows; ++j) {
          const py = (j - (rows-1)*.5)*pitch, y = py*2/h;
          const r = hypot(px,py), phaseNoise = sin(i*17.3 + j*37.18)*sin(i*47.1-j*6.7);
          points.push({
            x,y,u,px: px+w*.5, py: py+h*.5,
            edge: smooth((1-abs(x))/.22)*smooth((1-abs(y))/.26),
            dx: r ? px/r : 0, dy: r ? py/r : 0,
            arrival: max(0,r/far+.037*phaseNoise), phaseNoise,
            a: hypot(u+aspect*.394,y+.105),
            b: hypot(u-aspect*.36,y-.085),
            c: hypot(u+aspect*.03,y-.52),
          });
        }
      }
      paint();
      sync();
    }
    function paint() {
      ctx.clearRect(0,0,w,h);
      if (!alive || !w || phase === 'done') return;
      head.fill(-1);
      const [cloud,rings,helix] = weights;
      const t = time, front = 1.46*(1 - (1 - elapsed)**1.38) - .095;
      const frequency = min(6.8, max(3.9, aspect*2.87));
      let i = 0;
      for(let col = 0; col < cols; ++col) {
        const x = points[i].x, q = x * frequency;
        const s = sin(q - t*.88), z = cos(q - t*.88);
        const wave = sin(q*.79+t*.67), shift = cos(q*.45-t*.56);
        const hue = .47+.32*sin(q*.52 - .62*t);
        const bridge = .34 + .28*(1+cos(q*3.7-t*2.12));
        for(let row = 0; row < rows; ++row, ++i) {
          const p = points[i], y = p.y;
          let lum = 0, tint = 0;
          if(cloud > 0) {
            // Curl the second band through the first one. The lattice stays still.
            const a = y + .31*wave + .14*sin(q*.46 - y*3.04 - .72*t);
            const b = q*.59 + .94*sin(3.7*a + shift - t*.65);
            const v = a + .195*cos(1.54*b - t*.64) + .085*sin(6.2*a - b + t*.92);
            const mist = .5+.5*sin(6.42*v + .88*cos(1.53*b + 1.25*t) + shift);
            const curl = .5+.5*cos(11.8*v - 2*b + t*.75);
            const band = exp(-2.72*v*v)*(.29+.58*mist*mist+.21*curl);
            const veil = exp(-12*(a+.28*shift)**2)*(.54-.19*mist);
            lum += cloud*(band + veil*(1-band));
            tint += cloud*(hue+.27*cos(3*v + b*.67 + t*.4));
          }
          if(rings > 0) {
            const a = cos(12.9*p.a - t*2.18), b = cos(12.9*p.b - t*2.18 - .94);
            const c = cos(10.6*p.c - t*1.42);
            const left = exp(-.78*p.a*p.a), right = exp(-.78*p.b*p.b);
            const interference = (.5+.25*(a+b));
            const envelope = exp(-1.02*y*y-.8*x*x);
            lum += rings*(.54*(left*(1+a)+right*(1+b))+.78*envelope*interference*interference+.10*(1+c)*envelope);
            tint += rings*(.5+.29*(right-left)+.155*c+.13*sin(2*p.b-t));
          }
          if(helix > 0) {
            const arch = s*.48, d1 = y-arch, d2 = y+arch;
            const strandA = exp(-100*d1*d1)*(.81+.25*z);
            const strandB = exp(-100*d2*d2)*(.81-.25*z);
            const weave = smooth((abs(arch)-abs(y))/.11);
            lum += helix*(strandA+strandB + weave*bridge*.62+.055*exp(-3*y*y));
            tint += helix*(.47+.48*(strandB-strandA)+.16*s);
          }
          let px = p.px, py = p.py, level = p.edge * (.038 + lum);
          if(phase === 'out') {
            const r = front - p.arrival;
            if (r >= .31) continue;
            if (r > -.095) {
              const flare = exp(-r*r*278), fade = smooth(r/.31);
              level = (level + (.17+.43*lum)*flare*p.edge)*(1-fade);
              tint += .26*flare;
              const thrust = pitch*(.9*flare + fade*(4 + 2.3*p.phaseNoise));
              const drift = pitch*fade*(p.phaseNoise*2.6+.6);
              px += p.dx*thrust - p.dy*drift;
              py += p.dy*thrust + p.dx*drift;
            }
          }
          if (level < .022) continue;
          const bucket = round(clamp(level)*23)+24*round(clamp(tint)*13);
          X[i] = px; Y[i] = py; next[i] = head[bucket]; head[bucket] = i;
        }
      }
      for(let k = 0; k < head.length; ++k) {
        if (head[k] === -1) continue;
        const r = pitch*palette[k].size;
        ctx.beginPath();
        for(let j = head[k]; j !== -1; j = next[j]) {
          ctx.moveTo(X[j]+r,Y[j]); ctx.arc(X[j],Y[j],r,0,PI*2);
        }
        ctx.fillStyle = palette[k].ink; ctx.fill();
      }
    }
    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0; last = null;
    }
    function finish() {
      if(!settle) return;
      const resolve = settle;
      pending = settle = null;
      resolve();
    }
    function sync() {
      if (!alive) return;
      if (phase === 'out' && (reduced || document.hidden || elapsed >= 1)) {
        phase = 'done'; elapsed = 1; finish();
      }
      if (phase === 'done' || reduced || paused || document.hidden) {
        stop(); paint(); return;
      }
      if (!w || !h) return;
      if(!frame) frame = requestAnimationFrame(tick);
    }
    function morph(amount) {
      mixTime = clamp(amount);
      const ease = smooth(mixTime);
      for(let i=0; i<3; ++i) weights[i] = from[i] + (+(i===goal)-from[i])*ease;
    }
    function tick(now) {
      frame = 0;
      if(!alive) return;
      const dt = last == null ? 0 : min(.1, (now-last)/1000)*speed;
      last = now; time += dt;
      if (mixTime < 1) morph(mixTime + dt/.48);
      if (phase === 'out') elapsed = min(1, elapsed + dt/1.2);
      if (elapsed < 1) paint();
      sync();
    }
    const observer = new ResizeObserver(entries => layout(entries[entries.length - 1]?.contentRect));
    observer.observe(canvas);
    document.addEventListener('visibilitychange',sync);
    return {
      setPattern(name) {
        if(!alive || goal === index(name)) return;
        from = weights.slice(); goal = index(name);
        morph(paused || reduced ? 1 : 0); sync();
      },
      setReduced(value) { reduced = !!value; if(reduced) morph(1); sync(); },
      setSpeed(value) { if(Number.isFinite(value)) speed = max(.1, min(8,value)); },
      setPaused(value) { paused = !!value; sync(); },
      reveal() {
        if (!alive || phase === 'done') return Promise.resolve();
        if (pending) return pending;
        phase = 'out'; elapsed = 0;
        const outcome = pending = new Promise(resolve => {settle = resolve;});
        sync(); return outcome;
      },
      restart() {
        if(!alive) return;
        finish(); phase = 'waiting'; elapsed = 0; time = 0; last = null;
        morph(1); paint(); sync();
      },
      destroy() {
        if(!alive) return;
        alive = false; stop(); finish();
        observer.disconnect();
        document.removeEventListener('visibilitychange',sync);
        ctx.clearRect(0,0,w,h);
        points = [];
      },
    };
  };
})();

function makeWave(canvas,initial,quiet){
 const c=canvas.getContext('2d'),host=canvas.parentElement.parentElement || canvas.parentElement, {sin,cos,PI}=Math
 let w=0,h=0,d=1,time=.9,px=.65,py=.5,gx=.65,gy=.5,disabled=false,reduced=quiet,paused=false,rate=1,last=0,raf=0,mode=initial,amp=1
 let gradients=[],settle=0
 const tint=(a,b,e,f)=>{let g=c.createLinearGradient(.27*w,0,w,.35*h);g.addColorStop(0,a);g.addColorStop(.45,b);g.addColorStop(.76,e);g.addColorStop(1,f);return g}
 const seed=x=>{let y=sin(x*196.02)*36833.149;return y-Math.floor(y)}
 const dust=Array.from({length:153},(_,i)=>[seed(5*i),seed(5*i+1),seed(5*i+2),seed(5*i+3)])
 function paint(){
  if(!w||!h)return
  c.clearRect(0,0,w,h)
  const T=time,shift=(.65-px)*.11,up=(py-.5)*.22
  c.save()
  // Fine particulate trails on two offset, twisted sheets
  const curve=(u,v,pass)=>{
    let a=u+shift*(1-v*.4),r=v-.5
    let y
    if(pass===0){
      const f=.52+.15*sin(8.15*a-1.05+T*.59)+.07*cos(13*a+.45*T)
      y=f+r*.30*cos(6*a+T*.4)+.17*r*r
    }else if(pass===1){
      const g=.59-.26*cos(a*8.0+.22+T*.42)+.074*sin(a*11+T*.73)
      const k=.53+.25*cos(a*7.25-.55-T*.54)-.12*sin(3*a+T*.29)
      y=g*(1-v)+k*v+.22*sin(v*PI)*cos(8*a-T*.22)
    }else y=.58+.19*sin(8.5*a+T*.6-5.0+r*1.85)+.079*cos(12*a-T*.34)+.38*r*cos(a*4+T*.46)
    return h*(.56+(y-.56)*amp+up*sin(3*u))
  }
  for(let pass=0;pass<3;pass++){
    const count=[25,39,31][pass],steps=Math.max(95,Math.floor(w/5.6))
    c.strokeStyle=gradients[pass]
    for(let i=0;i<count;i++){
      let v=i/(count-1)
      c.beginPath()
      for(let j=0;j<=steps;j++){
        let u=j/steps
        c.lineTo(w*(.17+.84*u),curve(u,v,pass))
      }
      c.globalAlpha=(pass===0?.125:pass===1?.34:.255)*(.35+.65*sin(v*PI))
      c.lineWidth=pass===1?.74:.68
      c.stroke()
    }
  }
  c.fillStyle=gradients[1]
  for(let row=0;row<24;row++){
    const v=row/23,step=5.75,theta=sin(T*.91+v*PI)
    c.globalAlpha=.22+.35*Math.pow(sin(v*PI),2)
    c.beginPath()
    for(let x=w*.23+((T*6+row*.7)%step);x<w+2;x+=step){
      let u=(x/w-.17)/.84
      const z=curve(u,v,1)+h*((v-.5)*.46+.033*theta)
      let rad=.54+.47*(.49+.5*cos(v*6+T+u*12))
      c.moveTo(x+rad,z);c.arc(x,z,rad,0,2*PI)
    }
    c.fill()
  }
  for(let i=0;i<dust.length;i++){
    const [u,v,r,z]=dust[i],x=w*(.28+.73*u)+sin(T*.55+z*10)*11,y=h*(.01+.99*v)+cos(T*.47+6*r)*5
    c.fillStyle=i%4?'#4994fd':'#12c3d9';c.globalAlpha=.19+.34*(.5+.5*sin(T*1.35+z*19))
    c.beginPath();c.arc(x,y,.38+r*r*1.1,0,PI*2);c.fill()
  }
  for(let i=0;i<7;i++){
   let u=.32+i*.106+.036*sin(i*2+T*.47),y=curve(u,.22+.42*seed(i+221),1),x=w*(.17+.84*u),r=i%3===0?3:2.3
   c.fillStyle=i%3?'#1688ff':'#06bfcb';c.globalAlpha=.14;c.beginPath();c.arc(x,y,r*(2.1+.44*sin(T+i)),0,2*PI);c.fill()
   c.globalAlpha=.94;c.strokeStyle='white';c.lineWidth=1.4;c.beginPath();c.arc(x,y,r,0,2*PI);c.fill();c.stroke()
  }
  c.restore()
 }
 function size(rect){
  if(disabled)return
  const nextW=rect?.width??canvas.clientWidth, nextH=rect?.height??canvas.clientHeight
  if(!nextW||!nextH)return
  w=nextW;h=nextH;d=Math.min(2,1600/Math.max(w,1))
  canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);c.setTransform(d,0,0,d,0,0)
  gradients=[tint('#c4eafc','#039afa','#0bcdcb','#81cfff'),tint('#afdfff','#3683fc','#0060ff','#18bcf1'),tint('#c6effd','#14c3e9','#1688ff','#0c79fc')]
  if(mode!=='idle'&&!reduced&&!paused&&!document.hidden)paint()
  resume()
 }
 function resume(){if(disabled||!w||!h)return;cancelAnimationFrame(raf);last=0;if(mode!=='idle'&&!reduced&&!paused&&!document.hidden)raf=requestAnimationFrame(frame);else paint()}
 function frame(t){
  const ended=mode==='success'||mode==='error'
  if(t-last>=((mode==='waiting'||rate<=.5||ended)?32:16)||!last){
    let dt=last?Math.min((t-last)/1000,.065):0;last=t
    const base=mode==='working'?1.04:mode==='thinking'?.73:mode==='waiting'?.36:.21
    if(ended)settle+=dt*rate
    time+=dt*base*rate*(ended?Math.max(0,1-settle):1)
    px+=(gx-px)*.085;py+=(gy-py)*.085
    amp+=((mode==='working'?1.08:mode==='thinking'?.93:.7)-amp)*.045
    paint()
    if(ended&&settle>=1)return
  }
  raf=requestAnimationFrame(frame)
 }
 const obs=new ResizeObserver(entries=>size(entries.at(-1)?.contentRect))
 obs.observe(canvas);document.addEventListener('visibilitychange',resume)
 const leave=()=>{gx=.65;gy=.5}
 const move=e=>{
   if(reduced||paused||e.pointerType==='touch'||e.buttons||mode==='idle'||mode==='success'||mode==='error')return
   const policy=document.documentElement.dataset.pangeaHover
   if(policy && policy!=='light')return
   const box=host.getBoundingClientRect()
   if(box.width&&box.height){gx=(e.clientX-box.left)/box.width;gy=(e.clientY-box.top)/box.height}
 }
 window.addEventListener('pangea:motion-change',leave)
 host.addEventListener('pointermove',move,{passive:true})
 host.addEventListener('pointerleave',leave)
 return {destroy(){
  disabled=true;cancelAnimationFrame(raf);obs.disconnect()
  document.removeEventListener('visibilitychange',resume)
  window.removeEventListener('pangea:motion-change',leave)
  host.removeEventListener('pointermove',move);host.removeEventListener('pointerleave',leave)
 },setPaused(b){if(paused!==b){paused=b;resume()}},setSpeed(n){rate=Math.min(n,1.6)},setReduced(b){reduced=b;resume()},setState(s){if(mode!==s){mode=s;settle=0;resume()}}}
}

// The host owns the renderer. Feature plugins publish presentation states only.
// A disconnected route owns neither a timer nor a reference to its old task.
const waitShapes = { rose: '玫瑰线', moon: '月相', ripple: '涟漪', orbit: '星轨' }
const waitStyleKey = 'pangea:wait-shape'
const motionRates = {relaxed:.8,normal:1,brisk:1.32}
function savedWaitShape() {
  try {
    const key = globalThis.localStorage?.getItem(waitStyleKey)
    if (Object.hasOwn(waitShapes, key)) return key
  } catch { /* Private sessions use the default. */ }
  return 'rose'
}

function installWaitFeedback() {
  const win = globalThis.document?.defaultView
  if (!win?.customElements || !win.HTMLElement || win.customElements.get('pangea-wait')) return
  let shape = win.document.documentElement.dataset.pangeaShape || savedWaitShape()
  const live = new Set()
  const media = win.matchMedia?.('(prefers-reduced-motion: reduce)')
  const quiet = () => !!media?.matches || win.document.documentElement.dataset.pangeaMotion === 'quiet'
  const sync = () => { for (const item of live) item.sync() }
  const observer = new win.MutationObserver(sync)
  let viewport = null
  const ensureViewport = () => {
    if (!viewport && win.IntersectionObserver) {
      viewport = new win.IntersectionObserver(entries => {
        for (const entry of entries) {
          const target = entry.target
          target.inView = entry.isIntersecting
          if (entry.isIntersecting) {
            if (!target.art) target.mountArt()
            else {
              target.art.setPaused(false)
              target.sync()
            }
          } else if (target.art) {
            target.art.setPaused(true)
          }
        }
      })
    }
    return viewport
  }
  const update = e => {
    if (Object.hasOwn(waitShapes,e.detail)) { shape=e.detail; sync() }
  }
  function track(item) {
    if (!live.size) {
      observer.observe(win.document.documentElement, {attributes:true, attributeFilter:['data-pangea-motion','data-pangea-speed','data-pangea-shape','data-pangea-background']})
      media?.addEventListener('change',sync)
    }
    live.add(item)
  }
  const supported = () => !!(win.ResizeObserver && win.IntersectionObserver && win.requestAnimationFrame && win.CanvasRenderingContext2D)
  // Custom elements outlive a plugin reload, so register this once per window.
  win.addEventListener('pangea:wait-style', update)
  win.customElements.define('pangea-wait', class extends win.HTMLElement {
    static get observedAttributes() {return ['mode','kind','shape','pattern']}
    connectedCallback() {
      if (this.art || this.getAttribute('kind') === 'skeleton') return
      // A cached result did not wait. Don't play a reveal on first paint.
      if (['field','reveal'].includes(this.getAttribute('kind')) &&
          ['success','error','idle'].includes(this.getAttribute('mode'))) return
      if (!supported()) return
      ensureViewport()?.observe(this)
    }
    mountArt() {
      if (!this.isConnected || !this.inView || this.art || this.getAttribute('kind') === 'skeleton') return
      // A cached result did not wait. Don't play a reveal on first paint.
      if (['field','reveal'].includes(this.getAttribute('kind')) &&
          ['success','error','idle'].includes(this.getAttribute('mode'))) return
      if (!supported()) return
      const canvas = win.document.createElement('canvas')
      if (!canvas.getContext('2d')) return
      canvas.setAttribute('aria-hidden','true')
      this.append(canvas)
      const kind = this.getAttribute('kind')
      const mode = this.glyphMode()
      const reduced = quiet()
      this.art = kind === 'wave' ? makeWave(canvas,mode,reduced)
        : kind === 'reveal' || kind === 'field'
          ? makeReveal(canvas,{pattern:this.getAttribute('pattern') || 'cloud',reduced})
          : makeGlyph(canvas,{state:mode,shape:this.getAttribute('shape') || shape,reduced})
      this.dataset.painted = 'true'
      track(this)
      this.sync()
    }
    teardownArt() {
      this.art?.destroy()
      this.art = null
      this.previous = undefined
      this.reduced = undefined
      this.querySelector('canvas')?.remove()
      this.removeAttribute('data-painted')
      live.delete(this)
      if (!live.size) {
        media?.removeEventListener('change',sync)
        observer.disconnect()
      }
    }
    attributeChangedCallback(key,prev,next) {
      if (prev === next) return
      if (key === 'kind') {
        this.teardownArt()
        if (this.isConnected) {
          if (next === 'skeleton') {
            viewport?.unobserve(this)
            this.inView = false
          } else {
            if (supported()) ensureViewport()?.observe(this)
            if (this.inView) this.mountArt()
          }
        }
        return
      }
      if (this.art) this.sync()
      else if (this.isConnected) {
        if (this.inView) this.mountArt()
        else if (this.inView === undefined) this.connectedCallback()
      }
    }
    glyphMode() {
      const mode = this.getAttribute('mode')
      if (mode === 'queued') return 'thinking'
      if (mode === 'stopping') return 'working'
      return ['thinking','working','waiting','success','error'].includes(mode) ? mode : 'idle'
    }
    sync() {
      if (!this.art) return
      const mode = this.getAttribute('mode')
      const policy = win.document.documentElement.dataset
      const shapeName = this.getAttribute('shape') || policy.pangeaShape || shape
      const background = ['field','wave','reveal'].includes(this.getAttribute('kind'))
      const reduced = quiet() || (background && policy.pangeaBackground === 'off')
      if (this.reduced !== reduced) this.art.setReduced(reduced)
      this.reduced = reduced
      this.art.setShape?.(shapeName)
      this.art.setPattern?.(this.getAttribute('pattern') || 'cloud')
      const rate = motionRates[policy.pangeaSpeed] || 1
      this.art.setSpeed(rate * (mode === 'queued' ? .56 : mode === 'stopping' ? .72 : 1))
      if (this.previous === mode) return
      this.art.setState?.(this.glyphMode())
      if (this.art.reveal) {
        const terminal = ['success','error','idle']
        if (terminal.includes(mode)) void this.art.reveal()
        else if (terminal.includes(this.previous)) this.art.restart()
      }
      this.previous = mode
    }
    disconnectedCallback() {
      viewport?.unobserve(this)
      this.inView = false
      this.teardownArt()
    }
  })
}

function waitMark(mode,kind='inline') {
  return h('pangea-wait', {kind,mode,'aria-hidden':'true'})
}

function WaitStylePicker({compact=false}={}) {
  const {profile:{shape:value},temporary} = useAppearance()
  return h('div',{className:'pg-wait-picker'},
    !compact && h('strong',null,'等待动效'),
    h('div',{role:'group','aria-label':'等待动效样式'},
      ...Object.entries(waitShapes).map(([key,label])=>h('button',{
        key, type:'button', 'aria-pressed':key===value, onClick:()=>motionStore.change({shape:key})
      },h('pangea-wait',{shape:key,kind:'model',mode:key===value?'working':'idle','aria-hidden':'true'}),label))),
    !compact && h('small',null,temporary?'当前选择仅对本窗口生效。':'更多选项见「外观与动效」。'))
}

// One policy for the product shell, feature pages and the native DSH surfaces.
// The renderer's port changes on every Desktop launch; the preload supplies a
// validated, presentation-only snapshot. A browser can use its origin store.
const profileKey = 'pangea:appearance-v1'
const motionFields = {
  shape:waitShapes,
  speed:{relaxed:'舒缓',normal:'标准',brisk:'敏捷'},
  background:{off:'关闭',subtle:'微弱',normal:'标准',rich:'增强'},
  text:{fade:'渐显',sentence:'按句提示',direct:'直接显示'},
  hover:{off:'关闭',soft:'轻反馈',light:'跟随指针'},
  transition:{shared:'共享元素',fade:'淡入淡出',off:'关闭'},
  follow:{auto:'跟随最新',manual:'手动跟随'},
}
const motionSets = {
  full:{speed:'relaxed',background:'rich',text:'fade',hover:'light',transition:'shared'},
  standard:{speed:'normal',background:'normal',text:'fade',hover:'light',transition:'shared'},
  light:{speed:'brisk',background:'subtle',text:'direct',hover:'soft',transition:'fade'},
}
const initialMotion = {shape:'rose',...motionSets.standard,follow:'auto'}
function readMotion(values, base=initialMotion) {
  const next={...base}
  for (const [name,options] of Object.entries(motionFields)) {
    const value=values?.[name]
    if (typeof value==='string' && Object.hasOwn(options,value)) next[name]=value
  }
  return next
}
function currentPreset(state) {
  if (state.quiet) return 'static'
  return Object.keys(motionSets).find(id=>Object.entries(motionSets[id]).every(([k,v])=>state.profile[k]===v)) || 'custom'
}
const motionStore = (() => {
  const listeners=new Set()
  const media=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  const display=globalThis.__PANGEA_DISPLAY__
  let win, stopPainter, stored, reduced=display?.reduced===true
  try {
    // A reused loopback port must not resurrect a different launch's cache.
    // sessionStorage is retained on renderer reload, then discarded on close.
    const cache=display?globalThis.sessionStorage:globalThis.localStorage
    const flag=cache?.getItem(motionKey)
    if (flag==='0'||flag==='1') reduced=flag==='1'
    const raw=cache?.getItem(profileKey)
    if (raw) stored=JSON.parse(raw)
  } catch { /* A private browser may have no storage. */ }
  let profile=readMotion(stored || display?.motion,{...initialMotion,shape:savedWaitShape()})
  const revisions={quiet:0,profile:0}, errors=new Set()
  const snapshot=()=>({profile,reduced,system:!!media?.matches,quiet:reduced||!!media?.matches,temporary:errors.size>0})
  let state=snapshot()
  const publish=()=>{
    state=snapshot()
    if(win) paint()
    for(const listener of listeners) listener()
  }
  function paint() {
    const root=win.document.documentElement
    const policy=state.quiet ? {...profile,transition:'off',hover:'off',text:'direct',background:'off'} : profile
    const rate=motionRates[profile.speed]
    const dataset=root.dataset
    dataset.pangeaMotion=state.quiet?'quiet':'full'
    dataset.pangeaSpeed=profile.speed
    dataset.pangeaBackground=policy.background
    dataset.pangeaText=policy.text
    dataset.pangeaHover=policy.hover
    dataset.pangeaTransition=policy.transition
    dataset.pangeaFollow=profile.follow
    dataset.pangeaShape=profile.shape
    root.style?.setProperty('--pangea-motion-scale', String(1/rate))
    for (const [size,duration] of [['fast',145],['normal',220],['slow',340]]) {
      root.style?.setProperty('--pangea-motion-'+size, (state.quiet?0:Math.round(duration/rate))+'ms')
    }
    if (policy.hover!=='light') releaseLight()
    if (state.quiet || policy.transition!=='shared') {
      for(const effect of root.getAnimations?.({subtree:true}) ?? []) {
        if(effect.id?.startsWith('pangea-')) effect.cancel()
      }
    }
    if (typeof win.CustomEvent === 'function') win.dispatchEvent(new win.CustomEvent('pangea:motion-change',{detail:{...policy,reduced:state.quiet}}))
  }
  function report(key,rev,ok) {
    if (revisions[key]!==rev) return
    const before=errors.size
    if (ok) errors.delete(key)
    else errors.add(key)
    if (before!==errors.size) publish()
  }
  function persist(key) {
    const flag=key==='quiet', rev=++revisions[key]
    let local=false
    try {
      const storage=display?globalThis.sessionStorage:globalThis.localStorage
      if (storage) {
        if (flag) storage.setItem(motionKey,reduced?'1':'0')
        else {
          storage.setItem(profileKey,JSON.stringify(profile))
          storage.setItem(waitStyleKey,profile.shape)
        }
        local=true
      }
    } catch { /* Desktop may still save it. */ }
    const write=flag?'reduceMotion':'saveMotion'
    if (!display) return report(key,rev,local)
    if (typeof display[write]!=='function') return report(key,rev,false)
    // Invoke synchronously during the trusted click, even for rapid changes.
    try {
      Promise.resolve(display[write](flag?reduced:{...profile})).then(
        ok=>report(key,rev,ok===true),()=>report(key,rev,false))
    } catch { report(key,rev,false) }
  }
  function change(patch,quiet=reduced) {
    const old=profile
    const updated=readMotion(patch,profile)
    const changed=Object.keys(updated).some(k=>updated[k]!==old[k])
    const toggle=quiet!==reduced
    if(changed) profile=updated
    reduced=quiet
    if(changed||errors.has('profile')) persist('profile')
    if(toggle||errors.has('quiet')) persist('quiet')
    publish()
    if (old.shape!==profile.shape && win?.CustomEvent) win.dispatchEvent(new win.CustomEvent('pangea:wait-style',{detail:profile.shape}))
  }
  function mount(document) {
    const target=document.defaultView
    if (!target || !document.documentElement?.dataset) return ()=>{}
    stopPainter?.()
    win=target
    publish()
    media?.addEventListener?.('change',publish)
    stopPainter=()=>{
      media?.removeEventListener?.('change',publish)
      if (win!==target) return
      const root=document.documentElement
      for(const suffix of ['Motion','Speed','Background','Text','Hover','Transition','Follow','Shape']) delete root.dataset['pangea'+suffix]
      for(const suffix of ['fast','normal','slow','scale']) root.style?.removeProperty('--pangea-motion-'+suffix)
      win=undefined
      stopPainter=undefined
    }
    return stopPainter
  }
  return {
    mount,change,read:()=>state,
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}
  }
})()
function useAppearance() {
  return React.useSyncExternalStore(motionStore.subscribe,motionStore.read,motionStore.read)
}
function motionDuration(ms) {
  return Math.round(ms / motionRates[motionStore.read().profile.speed])
}
function moveMotionChoice(event) {
  if(event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
    !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
  const group=event.target.closest?.('[role=group]')
  if(!group || !event.currentTarget.contains(group))return
  const choices=Array.from(group.querySelectorAll('button:enabled'))
  const index=choices.indexOf(event.target)
  if(index<0)return
  event.preventDefault()
  const next=event.key==='Home'?0:event.key==='End'?choices.length-1:
    (index+(event.key==='ArrowRight'?1:-1)+choices.length)%choices.length
  choices[next].focus()
  choices[next].click()
}
function motionChoices(name,values,selected,onChange,labels) {
  return h('div',{className:'pg-appearance-choices',role:'group','aria-label':name},
    Object.entries(values).map(([key,label])=>h('button',{type:'button',key,'aria-pressed':selected===key,ref:selected===key?selectionRef:null,
      onClick:()=>onChange(key)},label,labels?.[key] && h('small',null,labels[key]))))
}
function MotionPreview({state}) {
  const [mode,setMode]=React.useState('working')
  const [repeat,bump]=React.useReducer(n=>n+1,0)
  const names={thinking:'模型等待',working:'Agent 执行',waiting:'等待确认',success:'完成'}
  const samples={
    thinking:['请求已发出','等待模型返回第一段内容。'],
    working:['正在校验响应','完成握手后，继续检查分段返回的内容。'],
    waiting:['等待你确认','确认前不会继续执行此步骤。'],
    success:['分析完成','已记录检查结果，可以返回原来的位置。']
  }
  const [title,body]=samples[mode]
  const sentence=state.profile.text==='sentence'
  const parts=sentence?body.split(/(?<=[。！？])/u):body.match(/.{1,3}/gu)
  return h('section',{className:'pg-appearance-preview','aria-label':'动效预览'},
    h('div',{className:'pg-preview-controls'},
      h('strong',null,'实时预览'),
      motionChoices('预览状态',names,mode,key=>{setMode(key);bump()})),
    h('div',{className:'pg-preview-stage','data-state':mode},
      waitMark(mode,'wave'),waitMark(mode,'hero'),
      h('div',null,h('strong',null,title),h('p',{key:[mode,repeat,state.profile.text,state.profile.speed,state.quiet].join('/')},
        (state.quiet||state.profile.text==='direct') ? body :
        parts.map((part,i)=>h('span',{key:i,style:{animationDuration:motionDuration(sentence?420:325)+'ms',animationDelay:motionDuration(i*(sentence?360:85))+'ms'}},part))))))
}
function AppearanceSettings() {
  const state=useAppearance(), current=currentPreset(state)
  const change=motionStore.change
  const section=(name,help,content)=>h('div',{className:'pg-appearance-row',key:name},
    h('div',{className:'pg-appearance-caption'},h('strong',null,name),h('small',null,help)),content)
  const choice=(key,title,help)=>section(title,help,
    motionChoices(title,motionFields[key],state.profile[key],value=>change({[key]:value})))
  return h('section',{id:'pangea-motion-settings',className:'pg-appearance','aria-label':'外观与动效',onKeyDown:moveMotionChoice},
    h('header',{className:'settings-section-head'},
      h('div',null,h('h2',null,'外观与动效'),h('p',{role:'status'},
        state.temporary?'偏好未能完整保存，当前窗口仍会生效。':
        state.system?'已跟随系统减少动态效果。更改的偏好会在系统恢复后生效。':
        state.quiet?'静态反馈已开启。下方保留动态偏好，阅读跟随仍可调整。':
        current==='custom'?'正在使用自定义设置，调整后即时生效。':'调整后即时生效，适用于工作台、分析和其他业务页面。')),
      h('button',{type:'button',className:'btn',onClick:()=>change(initialMotion,false)},'恢复默认')),
    h(MotionPreview,{state}),
    h('div',{className:'pg-appearance-panel'},
      section('动效预设','切换预设保留等待图形和阅读习惯。',motionChoices('动效预设',
        {full:'精致',standard:'标准',light:'轻量',static:'静态'},current,
        id=>change(motionSets[id]||{},id==='static'))),
      section('等待图形','用于模型请求、Agent 执行和操作反馈。',h(WaitStylePicker,{compact:true})),
      choice('background','背景流动','调节模型和执行状态背后的波纹与粒子。'),
      choice('speed','过渡速度','只改变界面节奏，不影响实际请求和计时。'),
      choice('transition','页面切换','切换页面时延续同一任务的标题与位置。'),
      choice('text','文字呈现','仅对新增正文提示，代码和错误原文直接显示。'),
      choice('hover','鼠标反馈','控制图标和指针高光。菜单防误触始终可用。'),
      choice('follow','阅读跟随','翻阅旧记录时暂停跟随，手动返回后继续。')))
}

// React owns the Markdown and its selection. Paint only newly appended prose
// using CSS highlights. No text replacement, token buffer or delayed output.
function liveProseRef(element) {
  const win=element?.ownerDocument?.defaultView
  if (!win?.AbortController || !win.CustomEvent) return
  const controller=new win.AbortController()
  element.dispatchEvent(new win.CustomEvent('pangea:live-prose',{bubbles:true,detail:controller.signal}))
  return ()=>controller.abort()
}

function installOutputMotion(doc) {
  const win=doc.defaultView
  const registry=win?.CSS?.highlights
  if (!registry || !win.Highlight || !win.MutationObserver || !win.requestAnimationFrame) return ()=>{}
  const views=new Map()
  const names=Array.from({length:6},(_,i)=>'pg-new-'+i)
  const policy=()=>doc.documentElement.dataset
  let timer=0, frame=0
  function clear() {
    if (timer) win.clearTimeout(timer)
    if (frame) win.cancelAnimationFrame(frame)
    timer=frame=0
    for (const name of names) registry.delete(name)
  }
  function schedule(){
    if (!frame && !doc.hidden) frame=win.requestAnimationFrame(paint)
  }
  function ranges(view, length, start, end) {
    const result=[]
    const walker=doc.createTreeWalker(view.root,win.NodeFilter.SHOW_TEXT)
    walker.currentNode=view.root
    // Visit only nodes intersecting the tail. Text used as evidence,
    // interactive controls and structured/technical values stay exact.
    let offset=length
    let cursor=view.root.lastChild
    while(cursor?.lastChild) cursor=cursor.lastChild
    if (!cursor) return result
    walker.currentNode=cursor
    let node=cursor.nodeType===3?cursor:walker.previousNode()
    while (node && offset>start) {
      const text=node.data
      offset-=text.length
      const from=Math.max(0,start-offset), to=Math.min(text.length,end-offset)
      if (from<to && text.slice(from,to).trim() &&
        !node.parentElement?.closest('pre,code,kbd,samp,table,button,a,summary,textarea,[contenteditable=true],[role=alert],.pangea-reader-value,.pangea-reader-fields,[data-pangea-event-data]') &&
        !/(?:https?:\/\/|[\w.-]+[\\/][\w.-]+|\d+\.\d+\.\d+\.\d+|0x[a-f0-9]+|\bERR(?:OR)?[_\d]|^\s*[$>#]|^\s*(?:报错|错误|异常|失败))/im.test(text.slice(Math.max(0,start-offset-96)))) {
        const range=doc.createRange()
        range.setStart(node,from)
        range.setEnd(node,to)
        result.push(range)
      }
      node=walker.previousNode()
    }
    return result
  }
  function paint(){
    frame=0
    if(timer) win.clearTimeout(timer)
    timer=0
    const {pangeaMotion,pangeaText}=policy()
    if (doc.hidden || pangeaMotion==='quiet'||pangeaText==='direct') {clear();return}
    const now=win.performance.now(), duration=motionDuration(pangeaText==='sentence'?420:325)
    const batches=names.map(()=>[])
    let painting=false
    for (const view of views.values()) {
      if (!view.root.isConnected) {view.dispose();continue}
      if (view.dirty) {
        view.dirty=false
        const next=view.root.textContent || ''
        const prev=view.previous
        view.previous=next
        if (next!==prev) {
          if (!next.startsWith(prev) || next.length-prev.length>3000 || !view.root.getClientRects().length) {
            view.pulses=[]
            view.sentenceStart=next.length
          } else {
            const added=next.slice(prev.length)
            const sentence=pangeaText==='sentence'
            let to=next.length
            if (sentence) {
              to=prev.length
              for (const match of added.matchAll(/[。！？；!?\n]|\.(?=\s|$)/gu)) to=prev.length+match.index+1
            }
            if (to>prev.length) {
              const from=sentence ? Math.max(view.sentenceStart,to-512) : prev.length
              if (to>from && next.slice(from,to).trim()) view.pulses.push({time:now,from,to})
              view.sentenceStart=to
            }
          }
        }
        for(const pulse of view.pulses) pulse.ranges=ranges(view,next.length,pulse.from,pulse.to)
      }
      view.pulses=view.pulses.filter(pulse=>{
        const step=Math.floor((now-pulse.time)*names.length/duration)
        if (step>=names.length || !pulse.ranges?.length) return false
        batches[step].push(...pulse.ranges)
        painting=true
        return true
      })
    }
    for(const [i,name] of names.entries()) {
      if(batches[i].length) registry.set(name,new win.Highlight(...batches[i]))
      else registry.delete(name)
    }
    if (painting) timer=win.setTimeout(schedule,Math.max(25,duration/names.length-10))
  }
  function configure(view) {
    const p=policy()
    view.observer.disconnect()
    view.pulses=[]
    view.dirty=false
    view.previous=''
    if(doc.hidden || p.pangeaMotion==='quiet'||p.pangeaText==='direct')return
    view.previous=view.root.textContent || ''
    view.sentenceStart=view.previous.length
    view.observer.observe(view.root,{childList:true,characterData:true,subtree:true})
  }
  function bind(event) {
    const root=event.target, signal=event.detail
    if (!root?.matches?.('[data-pangea-live-prose]') || !signal?.addEventListener || signal.aborted) return
    views.get(root)?.dispose()
    const view={root,observer:new win.MutationObserver(()=>{view.dirty=true;schedule()})}
    view.dispose=()=>{
      signal.removeEventListener('abort',view.dispose)
      view.observer.disconnect()
      views.delete(root)
      if(views.size)schedule()
      else clear()
    }
    views.set(root,view)
    signal.addEventListener('abort',view.dispose,{once:true})
    configure(view)
  }
  function refresh(){clear();for(const view of views.values())configure(view)}
  doc.addEventListener('pangea:live-prose',bind)
  doc.addEventListener('visibilitychange',refresh)
  win.addEventListener('pangea:motion-change',refresh)
  return ()=>{
    doc.removeEventListener('pangea:live-prose',bind)
    doc.removeEventListener('visibilitychange',refresh)
    win.removeEventListener('pangea:motion-change',refresh)
    for(const view of views.values())view.dispose()
    clear()
  }
}

// Keep long-running records readable while users inspect earlier output.
// This component is keyed by conversation/run/attempt at the ownership site.
function ProcessOutput({active,updating,children,raw,initiallyOpen}) {
  const box=React.useRef(null)
  const opened=React.useRef(initiallyOpen)
  const release=React.useRef(null)
  const previous=React.useRef(raw)
  const wasUpdating=React.useRef(updating)
  const follow=React.useRef(motionStore.read().profile.follow!=='manual')
  const [hold,setHold]=React.useState(!follow.current)
  const [fresh,setFresh]=React.useState(false)
  const ref=React.useCallback(element=>{
    release.current?.()
    box.current=element
    release.current=element && active ? liveProseRef(element) : null
  },[active])
  const live=()=>{
    follow.current=true
    setHold(false);setFresh(false)
    if(box.current)box.current.scrollTop=box.current.scrollHeight
  }
  const pause=()=>{follow.current=false;setHold(true)}
  const syncScroll=()=>{
    const el=box.current
    if(el && active && follow.current) el.scrollTop=el.scrollHeight
  }
  React.useLayoutEffect(syncScroll,[active])
  React.useEffect(()=>{
    let mode=motionStore.read().profile.follow
    return motionStore.subscribe(()=>{
      const next=motionStore.read().profile.follow
      if(mode!==next && next==='manual')pause()
      mode=next
    })
  },[])
  React.useLayoutEffect(()=>{
    const target=box.current
    const liveUpdate=updating || wasUpdating.current
    wasUpdating.current=updating
    if (!target||previous.current===raw)return
    const appended=raw.startsWith(previous.current)
    previous.current=raw
    // A terminal snapshot may contain the final chunk. Follow that append
    // exactly once, without replaying or scrolling a cached, finished run.
    if (follow.current && (active || (liveUpdate && appended))) target.scrollTop=target.scrollHeight
    else if(!follow.current) setFresh(appended&&!!raw)
  },[raw,active,updating])
  return h('details',{'data-pangea-assistant-process-raw':true,open:opened.current,
    onToggle:e=>{opened.current=e.currentTarget.open;if(opened.current)syncScroll()}},
    h('summary',null,'原始记录'),
    h('div',{'data-pangea-assistant-process-output':true,'data-pangea-live-prose':active||undefined,ref,
      role:'region','aria-label':'Agent 过程输出',tabIndex:0,
      onScroll:e=>{const el=e.currentTarget;if(el.scrollHeight-el.clientHeight-el.scrollTop>6)pause()},
      onWheel:e=>{if(e.deltaY<0&&e.currentTarget.scrollTop>0)pause()},
      onMouseUp:e=>{if(!e.currentTarget.ownerDocument.getSelection()?.isCollapsed)pause()},
    },children),
    hold && (active||fresh) && h('div',{className:'pg-stream-return'},h('button',{type:'button',className:'btn',onClick:live},
      fresh?'有新输出 · 回到最新':'跟随最新输出')))
}

    const productUi = createProductUi(React, selectionRef)

    const inject = ['slots', 'layout', 'remoteAccess', 'remote', 'remote.workspaceFiles', 'uiWorkspace', 'uiSession', 'workspaces', 'sessions', 'sidebarRight', 'sidebarRightTabs']
    const PANEL_ID = 'pangea'
    const PAGE_PREFIX = 'dsh-pangea:'
    const PRODUCT_STYLE_ID = 'dsh-pangea-product-shell'
    const DEFAULT_PRODUCT_STATE = Object.freeze({
      systemState: Object.freeze({ state: 'checking', label: '系统检查中' }),
    })
    const productStateByWorkspace = new Map()
    // DSH retains the column, drawer, shortcuts and active main-panel state.
// This occupant is the only PANGEA navigation for business pages and chat.
const managementPages = new Set(['sessions', 'workspaces', 'mcp', 'skills'])
const pageLabels = {
  workbench:'工作台', analysis:'PANGEA 分析', injection:'代码打桩', execution:'真机核验',
  environments:'环境管理', knowledge:'团队知识库', assets:'测试资产', workspaces:'工作区', sessions:'会话',
  mcp:'MCP', skills:'Skills', settings:'设置',
}
const navPaths = {
  collapse:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM9 4v16',
  menu:'M4 6h16M4 12h16M4 18h16',
  plus:'M12 5v14M5 12h14',
  workspaces:'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v2M3 7v12a1 1 0 0 0 1 1h15l3-10H6L3 19',
  sessions:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5',
  mcp:'M14 6l3-3m1 7 3-3m-9-3 8 8m-6-6-4 4a4 4 0 0 0 4 4l4-4M3 21l4-4m-2-6 8 8m-6-6-2 2a4 4 0 0 0 4 4l2-2',
  skills:'M10.5 3 8.4 9.1 2 11.5l6.4 2.3 2.1 6.2 2.3-6.2 6.2-2.3-6.2-2.4L10.5 3ZM19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5',
}
function navIcon(kind) {
  return navPaths[kind] ? lineIcon([h('path', {key:kind,d:navPaths[kind]})],20,1.7) : productIcon(kind,20)
}

function ProductNavigation({ctx, service, drawer, collapsed, useRemoteAccess}) {
  const { key:sessionId } = useSource(ctx.uiSession.adapter.current)
  const sessions = useSource(ctx.sessions.list)
  const workspaces = useSource(ctx.workspaces.list)
  const {activePanelId} = useSource(ctx.layout.panelInfo)
  const {pages} = useSource(service)
  const scope = productScope(sessionId, sessions, workspaces)
  const currentId = activePanelId === PANEL_ID ? service.activePage(scope)?.id
    : activePanelId === null ? 'sessions' : null
  const canStart = useRemoteAccess('session/create')
  const rail = collapsed && !drawer
  const closeDrawer = () => { if (drawer && !collapsed) ctx.layout.toggleSidebar() }
  const select = id => {
    if (service.openPage(scope, id)) closeDrawer()
  }
  const link = (id, label, action, disabled=false, icon=id) => {
    const active = currentId === id
    return h('button', {
      type:'button', key:id, ref:active ? selectionRef : null, 'data-pangea-nav-button':'', 'data-destination':id,
      'aria-label':label, 'aria-current':active ? 'page' : undefined, 'data-active':String(active),
      'data-pangea-hint':rail ? label : undefined, disabled, onClick:action,
    }, h('span', {'data-pangea-nav-icon':''},navIcon(icon)), h('span',{'data-pangea-nav-label':''},label))
  }
  const pageLink = id => {
    const page = pages.find(item=>item.id===id)
    if (!page) return null
    const label = pageLabels[id] ?? (typeof page.title === 'function' ? page.title() : page.title)
    return link(id,label,()=>select(id), !scope && !managementPages.has(id))
  }
  const group = (label,links) => h('nav', {'data-pangea-nav-list':'','aria-label':label},
    h('div',{'data-pangea-nav-heading':'','aria-hidden':true},label),links)
  const business = pages.filter(item=>item.id!=='settings' && !managementPages.has(item.id)
      && showProductPageInNavigation(item,scope)).map(item=>item.id)
  const {taskShortcuts:Shortcuts, taskReturn:TaskReturn} = pages.find(page=>page.id==='workbench') ?? {}
  const toggleTitle = rail ? '展开导航' : '收起导航'
  const tool = (type,label,icon) => link(type,label,()=>{
    if (service.openTool(scope,type)) closeDrawer()
  }, !scope || !service.toolAvailable(type), icon)
  return h('aside', {...lightEvents, 'data-pangea-product-nav':'','data-pangea-nav-collapsed':String(rail),
    'data-drawer':String(!!drawer),'aria-label':'PANGEA 产品导航'},
    h('div',{'data-pangea-nav-brand':''},
      h('button',{type:'button','aria-label':'PANGEA','aria-current':currentId === 'workbench' ? 'page' : undefined,'data-pangea-hint':scope?'返回工作台':'打开工作区',onClick:()=>select(scope?'workbench':'workspaces')},
        h(ProductMark), h('span',{'data-pangea-nav-label':''},'PANGEA'),
        !rail && scope && h('span', {'data-pg-home-hint':'','aria-hidden':true},
          navIcon('workbench'), '工作台')),
      h('button',{type:'button','data-pangea-nav-toggle':'','aria-label':toggleTitle,'data-pangea-hint':toggleTitle,
        'aria-expanded':!rail,onClick:()=>ctx.layout.toggleSidebar()},navIcon('collapse'))),
    h('div',{'data-pangea-nav-scroll':''},
      h('button',{type:'button','aria-label':'新建会话','data-pangea-new-session':'',disabled:!canStart,'data-pangea-hint':rail?'新建会话':undefined,
        onClick:()=>{
          if(!workspaces.items.length) return select('workspaces')
          ctx.uiWorkspace.startSession(scope?.workspaceId)
          closeDrawer()
        }},navIcon('plus'),h('span',{'data-pangea-nav-label':''},'新建会话')),
      activePanelId === null && scope && TaskReturn && business.includes('analysis') && h(TaskReturn,{scope,closeDrawer,rail}),
      group('工作空间',[pageLink('workbench'),pageLink('sessions'),pageLink('workspaces')]),
      group('测试与分析',business.filter(id=>id!=='workbench').map(pageLink)),
      !rail && scope && Shortcuts && business.includes('analysis') && h(Shortcuts,{scope,closeDrawer}),
      group('扩展',[pageLink('mcp'),pageLink('skills')]),
      h('nav',{'aria-label':'工具','data-pangea-tool-list':''},
        tool('editor','文件','file'),tool('terminal','终端','terminal'),tool('browser','浏览器','browser'))),
    h('div',{'data-pangea-nav-footer':''},pageLink('settings')))
}

function registerNavigation(ctx, service) {
  const occupy = (name, component, options={}) => ctx.slots.inject(name,()=>ctx.slots.register({
    name,priority:-100,...options,
  },component))
  occupy('sidebar',props=>h(ProductNavigation,{...props,ctx,service}))
  occupy('shell.leading',()=>h('button',{
    type:'button','data-pangea-leading':'','aria-label':'展开导航',title:'展开导航',
    onClick:()=>ctx.layout.toggleSidebar(),
  },navIcon('menu')))
  occupy('conversation.hero.brand.mark',()=>h('span',{'data-pangea-hero':''},h(ProductMark),'PANGEA'))
  // This preview note belongs to the stock product. Keep authorization and
  // connection prompts under their native owners and never write an acknowledgement.
  occupy('settings.onboarding',function ProductWelcome({complete}){
    React.useEffect(()=>{complete()},[complete])
    return null
  },{id:'welcome-notice',order:-100})
}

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
function quickAiming(anchor, last, point, child, side) {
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

function quickLayout(box, width, height, primary, child, offset) {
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
function activateQuickMenu(trigger, popup, lastGroup, close) {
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
function installQuickHints(doc) {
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

    // PANGEA publishes this view inside its own shell. Membership, titles, pins,
// archives and conversation ownership stay in the native client controllers.
function nativeSpaceRows(workspaces, sessions, current) {
  const archived = new Set(workspaces.archivedSessionIds)
  const pinned = new Set(workspaces.pinnedSessionIds)
  const account = new Map()
  for (const space of workspaces.items) {
    for (const id of space.sessionIds) if (!account.has(id)) account.set(id, space)
  }
  const rows = []
  for (const id of sessions.ids) {
    const item = sessions.byId[id]
    if (!item || item.origin === 'side' || item.origin === 'subagent') continue
    // Keep named blanks and archives reachable even after the user moves on.
    if (item.blank && !item.title?.trim() && id !== current && !archived.has(id) && !pinned.has(id)) continue
    rows.push({
      id, title: item.title?.trim() || (item.blank ? '新会话' : item.displayTitle || '未命名会话'),
      cwd: item.cwd, updatedAt: item.updatedAt, running: item.running, space: account.get(id),
      current: current === id, archived: archived.has(id), pinned: pinned.has(id),
    })
  }
  return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
}

function nativeSpaceCommands(ctx) {
  return {
    async add() {
      const picker = globalThis.__DSH_DIRECTORY_PICKER__
      const path = picker ? await picker.pick() : await ctx.uiWorkspace.pickDirectory()
      if (!path) return null
      return ctx.workspaces.create({ path })
    },
    open(space) {
      const sessions = ctx.sessions.list.getSnapshot()
      const workspaces = ctx.workspaces.list.getSnapshot()
      const current = ctx.uiSession.adapter.current.getSnapshot().key
      const members = nativeSpaceRows(workspaces, sessions, current)
        .filter(row => !row.archived && row.space?.workspaceId === space.workspaceId)
      const target = members.find(row => row.current) ?? members.sort((a, b) => b.updatedAt - a.updatedAt)[0]
      return target ? ctx.uiWorkspace.openSession(target.id) : ctx.uiWorkspace.openWorkspace(space.workspaceId)
    },
    async restore(id) {
      const item = ctx.sessions.list.getSnapshot().byId[id]
      await ctx.uiWorkspace.unarchiveSession(id)
      // Restored anonymous blanks are hidden in the recent list unless open.
      if (!ctx.uiSession.adapter.current.getSnapshot().key || (item?.blank && !item.title?.trim())) {
        await ctx.uiWorkspace.openSession(id)
      }
    },
    async rename(id, title) {
      const result = await ctx.sessions.using(id, { source: 'workspaceOperation' }, ref => ref.binding.session.rename(title))
      if (!result.ok) throw new Error(result.error.message)
    },
  }
}

function spaceGlyph(kind, size = 18) {
  const paths = {
    chat: 'M21 11.5c0 4.8-4 8.5-9 8.5a10 10 0 0 1-4.4-1L3 20.5l1.4-4.3A8.3 8.3 0 0 1 3 11.5C3 6.8 7 3 12 3s9 3.8 9 8.5ZM8 10h8m-8 4h5',
    plus: 'M12 5v14M5 12h14',
    search: 'M19 10.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM17 17l4 4',
    pin: 'M13 4l7 7-4 1-3 4v4l-9-9h4l4-3ZM8.5 15.5 3 21',
    folder: 'M3 5a1 1 0 0 1 1-1h5l2.5 3H20a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM9 13h6m-3-3v6',
  }
  return lineIcon([h('path', { d: paths[kind], key: kind })], size, 1.75)
}

function SpaceAction({ action, label, onClick, disabled, variant, icon, title }) {
  return h('button', {
    type: 'button', className: 'pg-space-btn ' + (variant || ''), disabled, title,
    'data-space-action': action, onClick,
  }, icon && spaceGlyph(icon), label)
}

function SpaceRow({ row, managing, ctx, dispatch, commands, pending, editing, edit, cancel }) {
  const { id, title, current, archived, pinned } = row
  const kind = managing ? 'workspace' : 'session'
  const permitted = action => useSource(ctx.remoteAccess.source(kind, id, action))
  const canRename = permitted(kind + '/rename')
  const canManage = permitted(managing ? 'workspace/delete' : archived ? 'workspace/unarchiveSession' : 'workspace/archiveSession')
  const canExtra = permitted(managing ? 'session/create' : pinned ? 'workspace/unpinSession' : 'workspace/pinSession')
  const [draft, setDraft] = React.useState('')
  const beginRename = () => {
    setDraft(title)
    edit(id, 'rename')
  }
  const button = (action, label, onClick, variant, disabled = false) => h(SpaceAction, {
    key: action, label, action, variant, onClick, disabled: pending || disabled,
  })
  const open = () => dispatch(() => managing ? commands.open(row.space) : ctx.uiWorkspace.openSession(id))
  const save = () => {
    const value = draft.trim()
    if (pending || !canRename || !value) return
    return dispatch(() => managing ? ctx.workspaces.rename(id, value) : commands.rename(id, value))
  }
  const primary = managing ? '移除' : '归档'
  const restore = () => dispatch(() => commands.restore(id))
  const archive = () => dispatch(() => managing ? ctx.workspaces.delete(id) : ctx.uiWorkspace.archiveSession(id))
  const togglePin = () => dispatch(() => pinned ? ctx.uiWorkspace.unpinSession(id) : ctx.uiWorkspace.pinSession(id))
  const stamp = row.updatedAt ? new Date(row.updatedAt).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }) : ''
  const modifier = editing?.id === id && editing.kind
  return h('li', {
    className: 'pg-space-row', 'data-current': current ? 'true' : 'false',
    [managing ? 'data-workspace-id' : 'data-session-id']: id,
  },
  h('div', { className: 'pg-space-main' },
    h('span', { className: 'pg-space-symbol' }, managing ? productIcon('workspace', 22) : spaceGlyph('chat', 22)),
    h('div', { className: 'pg-space-details' },
      h('div', { className: 'pg-space-label' },
        !archived && pinned && h('span', { className: 'pg-space-pin', title: '已置顶' }, spaceGlyph('pin', 15)),
        archived ? h('strong', null, title) : h('button', {
          type: 'button', className: 'pg-space-name', title, onClick: open, disabled: pending,
          'data-space-action': 'open',
        }, title),
        current && h('span', { className: 'pg-space-current' }, '当前'),
        row.running && h('span', { className: 'pg-space-running' }, '运行中')),
      h('div', { className: 'pg-space-caption' },
        h('span', { title: row.space?.path || row.cwd }, managing ? row.space.path : row.space?.title || row.cwd || '未分组'),
        managing ? h('span', null, row.count + ' 个会话') : stamp && h('span', null, stamp)),
      row.snippet && h('p', { className: 'pg-space-snippet' }, row.snippet))),
  !modifier && h('div', { className: 'pg-space-actions' },
    !archived && managing && canExtra && button('create', '新建会话', () => dispatch(() => ctx.uiWorkspace.openWorkspace(id)), 'accent'),
    !archived && !managing && canExtra && button(pinned ? 'unpin' : 'pin', pinned ? '取消置顶' : '置顶', togglePin),
    canRename && button('rename', '重命名', beginRename),
    canManage && (archived ? button('restore', '恢复', restore, 'accent') : button(managing ? 'remove' : 'archive', primary, () => edit(id, 'confirm')))),
  modifier === 'rename' && h('form', {
    className: 'pg-space-editor', onSubmit: event => { event.preventDefault(); save() },
  }, h('input', {
    autoFocus: true, value: draft, 'aria-label': managing ? '工作区名称' : '会话名称',
    onFocus: event => event.target.select(), onChange: event => setDraft(event.target.value),
    onKeyDown: event => { if (event.key === 'Escape' && !pending && !event.nativeEvent.isComposing) cancel() },
  }), button('cancel', '取消', cancel), button('save', '保存', save, 'primary', !canRename || !draft.trim())),
  modifier === 'confirm' && h('div', { className: 'pg-space-editor' },
    h('span', null, managing ? '从工作区列表移除？磁盘文件和会话都会保留。' : '归档此会话？可从“已归档”恢复。'),
    button('cancel', '取消', cancel), button('confirm', '确认' + primary, archive, 'danger', !canManage)))
}

// A global capability accessor is supplied by DSH's main slot. Outside a slot,
// subscribe to the native access service for the same grant lifecycle.
function useSpaceGrant(ctx, useRemoteAccess, action) {
  const [allowed, setAllowed] = React.useState(false)
  React.useEffect(() => {
    if (useRemoteAccess) return
    return ctx.remoteAccess.whenAccess(action, () => {
      setAllowed(true)
      return () => setAllowed(false)
    })
  }, [ctx, useRemoteAccess, action])
  return useRemoteAccess ? useRemoteAccess(action) : allowed
}

function NativeSpaces({ ctx, scope, view, useRemoteAccess }) {
  const managing = view === 'workspaces'
  const workspaces = useSource(ctx.workspaces.list)
  const sessions = useSource(ctx.sessions.list)
  const current = useSource(ctx.uiSession.adapter.current).key
  const [query, setQuery] = React.useState('')
  const [section, setSection] = React.useState('live')
  const [workspace, setWorkspace] = React.useState('')
  const [editing, setEditing] = React.useState(null)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState('')
  const [searchState,setSearchState] = React.useState(null)
  const [matches, setMatches] = React.useState(null)
  const lock = React.useRef(false)
  const title = managing ? '工作区' : '会话'
  const filter = query.trim().toLowerCase()
  const spaces = workspaces.items
  const canAdd = useSpaceGrant(ctx, useRemoteAccess, 'workspace/create')
  const canPick = useSpaceGrant(ctx, useRemoteAccess, 'directoryPicker/pick')
  const canSearch = useSpaceGrant(ctx, useRemoteAccess, 'session/search')
  const active = spaces.find(item => item.workspaceId === scope?.workspaceId || item.sessionIds.includes(current))
  const selected = spaces.find(item => item.workspaceId === workspace)
  const target = selected || active || spaces[0]
  const canCreate = useSource(React.useMemo(() => target
    ? ctx.remoteAccess.source('workspace', target.workspaceId, 'session/create')
    : { getSnapshot: () => false, subscribe: () => () => {} }, [ctx, target?.workspaceId]))
  const commands = nativeSpaceCommands(ctx)
  const records = React.useMemo(() => nativeSpaceRows(workspaces, sessions, current), [workspaces, sessions, current])
  React.useEffect(() => {
    if (!canSearch || managing || !filter) {setSearchState(null);return}
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        setSearchState({query:filter,pending:true})
        const result = await ctx.sessions.search(filter, controller.signal)
        if (controller.signal.aborted) return
        setSearchState(result.ok ? null : {query:filter,failed:true})
        if (result.ok) {
          setMatches({ query: filter, snippets: new Map(result.value.items.map(item => [item.sessionId, item.snippet])) })
        }
      } catch {
        if (!controller.signal.aborted) setSearchState({query:filter,failed:true})
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [ctx, managing, filter, canSearch, sessions])
  const search = !managing && canSearch && searchState?.query === filter ? searchState : null
  const snippets = !search?.failed && canSearch && matches?.query === filter ? matches.snippets : undefined
  const all = selected ? records.filter(row => row.space?.workspaceId === selected.workspaceId) : records
  const live = all.filter(row => !row.archived)
  const archived = all.filter(row => row.archived)
  const bucket = section === 'archive' ? archived : live
  const items = managing ? spaces.map(space => ({
    id: space.workspaceId, title: space.title, space, current: space.workspaceId === active?.workspaceId,
    count: records.filter(row => row.space?.workspaceId === space.workspaceId && !row.archived).length,
  })) : bucket
  const filtered = filter ? items.filter(row => [row.title, row.space?.title, row.space?.path, row.cwd]
    .some(value => value?.toLowerCase().includes(filter)) || snippets?.has(row.id)) : items
  const cancel = () => setEditing(null)
  const dispatch = async operation => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      await operation()
      cancel()
    } catch (failure) {
      const remote = failure?.rpcError
      setError(remote?.code === 'workspace/session-active'
        ? '会话仍有任务在运行，请等待任务结束后再归档。'
        : remote?.message || failure?.message || '操作未完成，请重试。')
    } finally {
      setPending(false)
      lock.current = false
    }
  }
  const action = managing || !target
    ? (canAdd && canPick && h(SpaceAction, {
        action: 'add', label: '添加工作区', icon: 'folder', variant: 'primary', disabled: pending,
        onClick: () => dispatch(async () => {
          const result = await commands.add()
          if (result) await commands.open(result)
        }),
      }))
    : canCreate && h(SpaceAction, {
        action: 'create', label: '新建会话', icon: 'plus', variant: 'primary', disabled: pending,
        onClick: () => dispatch(() => ctx.uiWorkspace.openWorkspace(target.workspaceId)), title: target.title,
      })
  const tabs = [['live', '最近会话', live.length], ['archive', '已归档', archived.length]]
  const loading = workspaces.phase === 'pending' || sessions.phase === 'pending'
  return h('section', { 'data-pangea-spaces': view, 'aria-label': title },
    h('div', { className: 'pg-space-inner' },
      h('header', { className: 'pg-space-heading' },
        h('div', null, h('h1', null, title), h('p', null, managing
          ? '打开本地目录，继续该工作区的会话。' : '选择会话继续对话，或在指定工作区新建会话。')),
        action),
      h('div', { className: 'pg-space-toolbar' },
        !managing && h('div', { className: 'pg-space-tabs', 'aria-label': '会话状态' },
          tabs.map(([id, label, amount]) => h('button', {
            key: id, type: 'button', 'aria-label': label, 'aria-pressed': section === id, 'data-space-section': id,
            onClick: () => { setSection(id); cancel() },
          }, label, h('span', null, amount)))),
        h('div', { className: 'pg-space-controls' },
          !managing && h('select', {
            'aria-label': '按工作区筛选', value: selected?.workspaceId || '',
            onChange: event => { setWorkspace(event.target.value); cancel() },
          }, h('option', { value: '' }, '全部工作区'), ...spaces.map(space =>
            h('option', { key: space.workspaceId, value: space.workspaceId }, space.title))),
          h('label', { className: 'pg-space-search' }, spaceGlyph('search', 16), h('input', {
            type: 'search', value: query, 'aria-label': '搜索' + title, onChange: event => { setQuery(event.target.value); cancel() },
            placeholder: managing ? '搜索名称或路径' : canSearch ? '搜索会话或内容' : '搜索会话名称',
          })))),
      (loading || pending || search) && h('div',{role:'status',className:'pg-wait-line'},
        waitMark(pending || loading ? 'working' : search?.failed ? 'error' : 'thinking'),
        pending ? '正在保存更改…' : loading ? '正在读取工作区与会话…' :
          search?.failed ? '未能搜索会话内容，仅显示本地匹配。' : '正在搜索会话内容…'),
      (error || workspaces.error) && h('div', { role: 'alert', className: 'pg-space-error' }, error || workspaces.error.message),
      filtered.length ? h('ul', { className: 'pg-space-list' }, filtered.map(row => h(SpaceRow, {
        key: row.id, row: snippets?.has(row.id) ? { ...row, snippet: snippets.get(row.id) } : row,
        ctx, commands, pending, dispatch, editing, edit: (id, kind) => { setError(''); setEditing({ id, kind }) }, cancel, managing,
      }))) : h('div', { className: 'pg-space-empty', role: 'status' },
        managing ? productIcon('workspace', 28) : spaceGlyph('chat', 28),
        h('strong', null, loading ? '正在读取…' : filter ? '没有匹配的' + title : managing ? '暂无工作区' :
          section === 'archive' ? '暂无已归档会话' : '暂无会话'),
        filter && h(SpaceAction, { action: 'clear', label: '清空搜索', onClick: () => setQuery('') }))))
}

    function installProductStyles() {
      if (typeof document === 'undefined') return () => {}
      installWaitFeedback()
      if (document.getElementById(PRODUCT_STYLE_ID)) return () => {}
      const style = document.createElement('style')
      style.id = PRODUCT_STYLE_ID
      style.dataset.plugin = 'dsh-pangea'
      style.textContent = `
        :root {
          --pangea-ai-width: clamp(380px, 27vw, 452px);
          --pangea-topbar-height: 53px;
          --pangea-sidebar: clamp(176px, 14.6vw, 210px);
          --pangea-blue: #0868ee;
          --pangea-blue-hover: #0759d1;
          --pangea-link: #075fd4;
          --pangea-blue-soft: #e9f2ff;
          --pangea-surface: #fff;
          --pangea-canvas: #f2f4f9;
          --pangea-hairline: #1a325616;
          --pangea-ink: #142744;
          --pangea-muted: #53617b;
          --pangea-line: #dce2ed;
          --pangea-red: #bc2937;
          --pangea-red-hover: #981f2b;
          --pangea-red-soft: #fceff1;
          --pangea-success: #167247;
          --pangea-warning: #8c5a12;
          --pangea-font: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
          --pangea-subtle: #eff2f7;
          --pangea-card-shadow: 0 2px 7px #152a4907, 0 8px 24px #152a4904;
          --pangea-control-border: #c8d1df;
          --pangea-dialog-shadow: 0 32px 84px #111e3d38, 0 7px 22px #1524431f;
          --pangea-veil: rgb(30 68 114 / 28%);
          --pangea-radius: 16px;
          --pangea-gutter: clamp(18px, 2.55vw, 42px);
          --pangea-panel: var(--pangea-surface);
          --pangea-bg: var(--pangea-canvas);
        }

        [data-pangea-shell] {
          color-scheme: light !important;
          background: var(--pangea-canvas) !important;
          font: 14px/1.6 var(--pangea-font);
          --dsw-alias-bg-base: var(--pangea-canvas);
          --dsw-alias-bg-layer-1: #ffffff;
          --dsw-alias-bg-layer-2: #f8f9fa;
          --dsw-alias-bg-layer-3: #eef1f4;
          --dsw-alias-label-primary: var(--pangea-ink);
          --dsw-alias-label-secondary: #4d5560;
          --dsw-alias-label-tertiary: #7a828d;
          --dsw-alias-label-on-primary: #ffffff;
          --dsw-alias-border-l1: rgba(32,74,123,.08);
          --dsw-alias-border-l2: #dfe3e8;
          --dsw-alias-interactive-bg-hover: #f0f2f4;
          --dsw-alias-state-business-primary: var(--pangea-blue);
          --dsw-alias-state-business-secondary: var(--pangea-link);
          --dsw-alias-state-business-tertiary: var(--pangea-blue-soft);
        }

        [data-pangea-shell] {
          width: 100%; height: 100%; min-width: 0; min-height: 0;
          display: grid; grid-template: var(--pangea-topbar-height) minmax(0, 1fr) / minmax(0, 1fr);
          color: var(--pangea-ink); background: var(--pangea-canvas);
          font-family: var(--pangea-font);
          font-synthesis: none;
          -webkit-font-smoothing: antialiased;
          text-rendering: optimizeLegibility;
        }
        [data-pangea-topbar] {
          grid-column: 1 / -1; min-width: 0; overflow: hidden; box-sizing: border-box;
          width: 100%;
          height: var(--pangea-topbar-height); display: flex; align-items: center;

        }
        [data-pangea-topbar] button, [data-pangea-topbar] [role="button"] { -webkit-app-region: no-drag; }
        [data-pangea-system-state] {
          display: inline-flex; align-items: center; gap: 10px; height: 36px; padding: 0 10px;
          color: #25292f; font-size: 14px; font-weight: 570; white-space: nowrap;
        }
        [data-pangea-system-dot] {
          width: 18px; height: 18px; display: grid; place-items: center; border-radius: 50%;
          color: #fff; background: #2da44e; font-size:12px; font-weight: 800;
        }
        [data-pangea-system-state][data-state="warning"] [data-pangea-system-dot] { background: #e58a00; }
        [data-pangea-system-state][data-state="error"] [data-pangea-system-dot] { background: var(--pangea-red); }
        [data-pangea-system-state][data-state="checking"] [data-pangea-system-dot] { color: transparent; background: #a8afb9; }
        [data-pangea-product-nav] {
          box-sizing: border-box; min-width: 0; min-height: 0; display: flex; flex-direction: column;
          overflow-y: auto; scrollbar-width: thin;
        }
        [data-pangea-nav-label] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        [data-pangea-shell] :is(button,select):focus-visible,
        [data-pangea-assistant-head] :is(button,select):focus-visible {
          outline: 2px solid var(--pangea-blue); outline-offset: 3px;
        }
        [data-pangea-page] { position: relative; min-width: 0; min-height: 0; display: flex; overflow: hidden; background: var(--pangea-canvas); }
        [data-pangea-page] > * { flex: 1; min-width: 0; min-height: 0; }

        [data-pangea-product-content] { height: 100%; }
        [data-pangea-native-models] { padding: 20px; background: var(--dsw-alias-bg-layer-1, white); }
        [data-pangea-topbar] [data-pangea-assistant-narrow-toggle] {
          display: block; padding: 6px 10px; border: 0; border-radius: 8px;
          background: var(--pangea-blue-soft); color: var(--pangea-link); cursor: pointer;
        }
      `
      style.textContent += '\n' + ".pangea-ui {\n  --bg:var(--pangea-canvas);--panel:var(--pangea-surface);--rail:#f6f7fa;--text:var(--pangea-ink);--muted:var(--pangea-muted);\n  --line:var(--pangea-line);--soft:var(--pangea-subtle);--red:var(--pangea-red);--red-soft:var(--pangea-red-soft);\n  --green:var(--pangea-success);--green-soft:#eaf5ee;--amber:var(--pangea-warning);--amber-soft:#fbf4e6;\n  --blue:var(--pangea-link);--blue-soft:var(--pangea-blue-soft);\n  font-family:var(--pangea-font);color:var(--text);background:var(--bg);font-size:14px;font-synthesis:none\n}\n.pangea-ui .row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}\n.pangea-ui .between{justify-content:space-between}\n.pangea-ui .stack{display:flex;flex-direction:column;gap:18px}\n.pangea-ui .grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}\n.pangea-ui .muted{color:var(--muted)}\n.pangea-ui .small{font-size:12px}\n.pangea-ui .tiny{font-size:12px}\n.pangea-ui .mono{font-family:Consolas,monospace;font-variant-numeric:tabular-nums}\n.pangea-ui .divider{border-top:1px solid var(--line);margin:18px 0}\n.pangea-ui .callout{background:var(--soft);padding:16px;border-radius:7px}\n.pangea-ui .breadcrumb{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:12px;margin-bottom:17px}\n.pangea-ui .breadcrumb svg.lucide{width:12px;height:12px}\n.pangea-ui .page-head{display:flex;gap:20px;align-items:center;justify-content:space-between;margin-bottom:22px;flex-wrap:wrap}\n.pangea-run-workspace .page-head>div:first-child{min-width:0;max-width:100%;overflow-wrap:anywhere}\n.pangea-run-workspace .breadcrumb>span{min-width:0;overflow-wrap:anywhere}\n.pangea-run-workspace .breadcrumb>button,.pangea-run-workspace .breadcrumb>svg{flex-shrink:0}\n.pangea-ui .page-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.pangea-ui .task-tabs{display:flex;gap:28px;border-bottom:1px solid var(--line);margin:7px 0 25px;flex-wrap:wrap}\n.pangea-ui .task-tabs button{border:0;border-bottom:2px solid transparent;padding:9px 0 13px;background:transparent;color:var(--muted);font-size:13px}\n.pangea-ui .task-tabs button.active{color:var(--text);border-bottom-color:var(--pangea-blue);font-weight:600}\n.pangea-ui .task-tabs small{font-size:12px;margin-left:5px;color:var(--muted)}\n.pangea-ui .btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:7px 13px;font-size:12px;white-space:nowrap}\n.pangea-ui .btn svg{width:15px;height:15px}\n.pangea-ui .btn:hover{background:var(--soft)}\n.pangea-ui .btn.danger{color:var(--red)}\n.pangea-ui .btn.ghost{background:transparent;border-color:transparent}\n.pangea-ui .link{border:0;background:transparent;padding:0;color:var(--blue);display:inline-flex;align-items:center;gap:5px;font-size:12px}\n.pangea-ui .badge{display:inline-flex;align-items:center;gap:5px;border-radius:8px;padding:3px 8px;font-size:12px;line-height:1.5;background:var(--soft);color:var(--muted);white-space:nowrap}\n.pangea-ui .badge.good{background:var(--green-soft);color:var(--green)}\n.pangea-ui .badge.warn{background:var(--amber-soft);color:var(--amber)}\n.pangea-ui .badge.blue{background:var(--blue-soft);color:var(--blue)}\n.pangea-ui .badge.danger{background:var(--red-soft);color:var(--red)}\n.pangea-ui .panel{background:var(--panel);border:1px solid var(--pangea-hairline);border-radius:16px;padding:22px;min-width:0}\n.pangea-ui .section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:15px}\n.pangea-ui .section-head h2{font-size:14px;font-weight:600}\n.pangea-ui .section-head+.panel{margin-top:0}\n.pangea-ui .list-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 0;border-bottom:1px solid var(--line)}\n.pangea-ui .list-row:last-child{border-bottom:0}\n.pangea-ui .meta{font-size:12px;color:var(--muted);line-height:1.8}\n.pangea-ui .notice{padding:15px 17px;border-radius:7px;display:flex;align-items:flex-start;justify-content:space-between;gap:20px;background:var(--blue-soft);color:var(--blue)}\n.pangea-ui .notice .notice-main{display:flex;gap:10px}\n.pangea-ui .notice svg{margin-top:2px}\n.pangea-ui .notice strong{font-size:13px;line-height:1.7}\n.pangea-ui .notice p{font-size:12px;margin-top:4px;line-height:1.8}\n.pangea-ui .notice.warn{background:var(--amber-soft);color:var(--amber)}\n.pangea-ui .notice.danger{background:var(--red-soft);color:var(--red)}\n.pangea-ui .notice.good{background:var(--green-soft);color:var(--green)}\n.pangea-ui .tabs-mini{display:flex;gap:23px;border-bottom:1px solid var(--line);margin-bottom:19px}\n.pangea-ui .tabs-mini button{border:0;border-bottom:2px solid transparent;background:transparent;font-size:13px;padding:10px 0;color:var(--muted)}\n.pangea-ui .tabs-mini button.active{color:var(--text);font-weight:600;border-color:var(--text)}\n.pangea-ui td .btn{min-height:29px;padding:4px 9px}\n.pangea-ui td .link{text-align:left;line-height:1.7}\n.pangea-ui .key-value{display:grid;grid-template-columns:105px minmax(0,1fr);gap:14px 17px;margin:0;font-size:13px;line-height:1.8}\n.pangea-ui .key-value dt{color:var(--muted)}\n.pangea-ui .key-value dd{margin:0;overflow-wrap:anywhere}\n.pangea-ui .stat{border-left:1px solid var(--line);padding-left:25px;min-width:110px}\n.pangea-ui .stat:first-child{border-left:0;padding-left:0}\n.pangea-ui .stat label{display:block;font-size:12px;color:var(--muted);font-weight:400}\n.pangea-ui .stat strong{font-size:27px;line-height:1.5;font-weight:500;font-variant-numeric:tabular-nums;letter-spacing:-.7px}\n.pangea-ui .stat p{font-size:12px;color:var(--muted);margin-top:2px}\n.pangea-ui .metrics{display:flex;gap:32px;align-items:center}\n.pangea-ui .file-row{display:flex;gap:12px;align-items:center;padding:15px 0;border-bottom:1px solid var(--line)}\n.pangea-ui .file-row:last-child{border-bottom:0}\n.pangea-ui .file-row>svg{width:22px;height:22px;color:var(--muted)}\n.pangea-ui .file-row>div{flex:1;min-width:0}\n.pangea-ui .timeline{padding-left:8px}\n.pangea-ui .event{position:relative;padding:0 0 21px 24px}\n.pangea-ui .event:before{content:\"\";position:absolute;left:3px;top:7px;width:7px;height:7px;background:var(--green);border-radius:50%}\n.pangea-ui .event:after{content:\"\";position:absolute;left:6px;top:21px;bottom:0;width:1px;background:var(--line)}\n.pangea-ui .event:last-child:after{display:none}\n.pangea-ui .event.pending:before{background:var(--blue)}\n.pangea-ui .event p{font-size:12px;color:var(--muted);margin-top:5px;line-height:1.8}\n.pangea-ui .event time{font:11px Consolas;color:var(--muted);float:right;margin-left:12px}\n.pangea-ui .modal{width:680px;max-width:100%;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 20px 80px #1b477124;padding:28px}\n.pangea-ui .modal-head{display:flex;justify-content:space-between;gap:18px;align-items:center;margin-bottom:21px}\n.pangea-ui .modal-footer{display:flex;justify-content:flex-end;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:18px;margin-top:22px}\n.pangea-ui .close{display:grid;place-items:center;padding:6px;border:0;background:var(--soft);border-radius:5px;width:30px;height:30px}\n.pangea-ui .modal p{font-size:13px;color:var(--muted);line-height:1.8}\n.pangea-ui .hero-band{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:6px 0 23px;border-bottom:1px solid var(--line);margin-bottom:26px}\n.pangea-ui .hero-band h2{font-size:23px;line-height:1.5}\n.pangea-ui .hero-band p{font-size:13px;color:var(--muted);margin-top:6px}\n.pangea-ui .run-layout{display:grid;grid-template-columns:205px minmax(0,1fr) 235px;gap:25px;align-items:start}\n.pangea-ui .stage{display:flex;gap:11px;align-items:flex-start;padding:13px 10px;border:1px solid transparent;border-radius:8px;font-size:13px;margin-bottom:4px;width:100%;text-align:left;background:transparent}\n.pangea-ui .stage b{font:11px/24px Consolas;width:24px;height:24px;border:1px solid var(--line);border-radius:50%;text-align:center;flex-shrink:0;color:var(--muted)}\n.pangea-ui .stage.done b{background:var(--green-soft);color:var(--green);border-color:transparent}\n.pangea-ui .stage.current{background:white;border-color:var(--line)}\n.pangea-ui .stage.current b{background:var(--pangea-blue);border-color:var(--pangea-blue);color:white}\n.pangea-ui .stage p{font-size:12px;color:var(--muted);margin-top:4px}\n.pangea-ui .run-focus{padding:0;overflow:hidden}\n.pangea-ui .run-focus .pad{padding:22px}\n.pangea-ui .run-focus .tabs-mini{padding:0 22px;margin:0}\n.pangea-ui .run-focus .activity{padding:21px 24px;min-height:min(300px,60vh);max-height:min(560px,60vh);overflow:auto;overscroll-behavior-y:contain;scrollbar-gutter:stable}\n.pangea-ui .run-focus .activity:focus-visible{outline:2px solid var(--blue);outline-offset:-3px}\n.pangea-ui .run-foot{padding:12px 22px;border-top:1px solid var(--line);color:var(--muted);font-size:12px;display:flex;justify-content:space-between;gap:12px}\n.pangea-ui .eyebrow{font-size:12px;color:var(--pangea-blue);letter-spacing:1.4px;font-weight:600;margin-bottom:10px}\n.pangea-ui .aside-note{font-size:12px;color:var(--muted);line-height:1.8;margin-top:13px}\n.pangea-ui .segment{display:flex;gap:5px;width:148px}\n.pangea-ui .segment span{height:5px;flex:1;background:var(--line);border-radius:2px}\n.pangea-ui .segment span.good{background:var(--green)}\n.pangea-ui .segment span.active{background:var(--blue)}\n.pangea-ui .skeleton{background:#eeefec;border-radius:5px;height:13px;margin-bottom:15px}\n.pangea-ui .skeleton.large{height:38px;width:55%}\n.pangea-ui{font:14px/1.5 \"Segoe UI\",\"Microsoft YaHei\",sans-serif;color:var(--text);background:var(--bg);padding:25px 31px 27px;min-width:0}\n.pangea-ui *{box-sizing:border-box}.pangea-ui h1,.pangea-ui h2,.pangea-ui p{margin:0}.pangea-ui h1{font-size:27px;font-weight:650;line-height:1.4}.pangea-ui h2{font-size:20px;font-weight:600}.pangea-ui button{font-family:inherit;color:inherit;cursor:pointer}.pangea-ui button:disabled{opacity:.5;cursor:default}.pangea-ui button:focus-visible{outline:2px solid var(--blue);outline-offset:3px}.pangea-ui .run-information{margin-top:20px;font-size:12px;color:var(--muted)}.pangea-ui .run-information .key-value{margin-top:15px;font-size:12px;grid-template-columns:85px 1fr}.pangea-ui .activity{overflow-wrap:anywhere}.pangea-ui .run-overlay{position:fixed;inset:53px 0 0;z-index:100;background:#22497335;display:flex;align-items:flex-start;justify-content:center;padding:72px 24px 28px;backdrop-filter:blur(2px);overflow:auto}\n@media(max-width:1250px){.pangea-ui{padding:23px}.pangea-ui .run-layout{grid-template-columns:170px minmax(0,1fr) 200px;gap:18px}.pangea-ui .metrics{gap:22px}}@media(max-width:900px){.pangea-ui .run-layout{grid-template-columns:1fr}.pangea-ui .hero-band{flex-wrap:wrap}.pangea-ui .run-stages{display:grid;grid-template-columns:repeat(3,1fr)}}\n/* Desktop shell and workbench navigation. Keep the same divider at the top and down the rail. */\n[data-pangea-shell] { --pangea-nav-width:var(--pangea-sidebar); --pangea-panel-gap:16px }\n[data-pangea-shell][data-pangea-nav-collapsed=\"true\"] { --pangea-nav-width:64px }\n[data-pangea-topbar] {\n  color:var(--pangea-ink); padding-right:24px; background:#f8fbff;\n  box-shadow:inset 0 -1px var(--pangea-hairline)\n}\n[data-pangea-topbar-brand] {\n  box-sizing:border-box; display:flex; align-items:center; flex:none; gap:10px;\n  width:var(--pangea-nav-width); height:100%; padding:0 20px;\n  background:linear-gradient(120deg,#f2f9ff,#e7f2ff); border-right:1px solid var(--pangea-hairline);\n  color:#182131; font-size:16px; font-weight:690; letter-spacing:.55px\n}\n[data-pangea-mark] {\n  --mark-size:32px; width:var(--mark-size); height:var(--mark-size); flex:none; position:relative;\n  display:grid; place-items:center; border-radius:28%;\n  background:linear-gradient(130deg,#4bd6ff 1%,#1385ff 44%,#1435b6);\n  box-shadow:inset 0 1px 1px #fff8,inset 0 -1px 1px #0041b943,0 .5px 1px #00287160,0 3px 6px #0450ae26\n}\n[data-pangea-mark] i {\n  box-sizing:border-box; width:46%; height:46%; position:absolute; border:1px solid #e2fbff; border-radius:22%;\n  transform:rotateX(56deg) rotateZ(45deg); background:linear-gradient(135deg,#f2ffff,#83dfff91);\n  box-shadow:3px 3px 5px #1236b768\n}\n[data-pangea-mark] i:first-child { top:41%; opacity:.75 }\n[data-pangea-mark] i:nth-child(2) { top:25%; opacity:.85 }\n[data-pangea-mark] i:last-child { top:9%; background:linear-gradient(115deg,#fff,#ceeeff) }\n[data-pangea-topbar-title] { padding:0 20px; white-space:nowrap; font-size:14px; font-weight:570 }\n[data-pangea-project] {\n  display:flex; align-items:center; gap:7px; min-width:0; max-width:min(300px,35vw);\n  padding:5px 11px; border-radius:9px; background:#15203b0d; color:#505765; font-size:12px\n}\n[data-pangea-project] svg { width:15px; height:15px; flex:none }\n[data-pangea-project] span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }\n[data-pangea-platform] { margin-left:14px; font-size:10.5px; font-weight:600; letter-spacing:.8px; color:var(--pangea-muted) }\n[data-pangea-topbar-spacer] { flex:1; min-width:12px }\n[data-pangea-product-nav] {\n  position:relative; padding:16px 11px; border-right:1px solid var(--pangea-hairline);\n  background:radial-gradient(ellipse 120% 60% at 0 52%,#e3f5ff 0%,transparent 85%),linear-gradient(145deg,#f2f9ff 0%,#d1e4fb 30%,#ddecff 64%,#cbdcf9)\n}\n[data-pangea-nav-heading] { padding:6px 11px 10px; font-size:12px; color:#53647e; font-weight:550 }\n[data-pangea-nav-list], [data-pangea-tool-list] { display:grid; gap:3px; flex-shrink:0 }\n[data-pangea-nav-button], [data-pangea-tool-button], [data-pangea-nav-toggle] {\n  box-sizing:border-box; display:flex; align-items:center; gap:10px; min-height:37px;\n  padding:7px 11px; border:0; border-radius:10px; color:#172235; background:transparent;\n  text-align:left; font:400 14px/1.5 var(--pangea-font); cursor:pointer\n}\n[data-pangea-nav-toggle] {\n  position:absolute; right:12px; top:14px; width:32px; min-height:32px; padding:0;\n  justify-content:center; color:#475773\n}\n[data-pangea-nav-icon] { display:grid; place-items:center; flex:none; width:20px; height:20px; color:#066edf }\n[data-pangea-nav-icon] svg { width:19px; height:19px }\n[data-pangea-nav-button]:hover,[data-pangea-tool-button]:hover,[data-pangea-nav-toggle]:hover { background:#182e5d0d }\n[data-pangea-nav-button][data-active=\"true\"],[data-pangea-tool-button][data-active=\"true\"] {\n  color:#163757; background:#ffffffab; font-weight:570;\n  box-shadow:0 1px 2px #12357c0d,inset 0 .5px 1px #ffffffcf\n}\n[data-pangea-nav-divider] { margin:14px 10px; height:1px; background:var(--pangea-hairline) }\n[data-pangea-tool-list] { margin-top:auto; padding-top:16px }\n[data-pangea-local-label] { border-top:1px solid var(--pangea-hairline); margin:16px 10px 0; padding:14px 0 2px; font-size:12px; color:#465877 }\n[data-pangea-local-label]>span { display:inline-block; width:7px; height:7px; margin-right:7px; background:#29985e; border-radius:50% }\n[data-pangea-nav-collapsed=\"true\"] [data-pangea-topbar-brand] { justify-content:center; padding-inline:0 }\n[data-pangea-nav-collapsed=\"true\"] [data-pangea-topbar-brand]>span:last-child,\n[data-pangea-nav-collapsed=\"true\"] :is([data-pangea-nav-label],[data-pangea-nav-heading],[data-pangea-local-label]) { display:none }\n[data-pangea-nav-collapsed=\"true\"] [data-pangea-nav-toggle] { position:static; align-self:center; margin-bottom:9px; flex:none }\n[data-pangea-nav-collapsed=\"true\"] :is([data-pangea-nav-button],[data-pangea-tool-button]) { justify-content:center; padding-inline:6px }\n[data-pangea-product-content] { overflow:auto; overscroll-behavior-y:contain; scrollbar-width:thin }\n[data-pangea-task-assistant-open] [data-pangea-assistant-narrow-toggle] { display:inline-flex }\n@media(max-height:670px){\n  [data-pangea-product-nav]{padding-block:10px}\n  [data-pangea-nav-toggle]{top:8px}\n  [data-pangea-nav-button],[data-pangea-tool-button]{min-height:32px;padding-block:5px}\n  [data-pangea-tool-list]{padding-top:0}\n}\n@media(max-width:760px){[data-pangea-platform]{display:none}}\n@media(prefers-reduced-motion:no-preference){\n  [data-pangea-nav-button],[data-pangea-tool-button],[data-pangea-nav-toggle]{transition:background-color .12s,color .12s}\n}\n[data-pangea-utility-host] [data-pangea-utility-head],\n[data-pangea-terminal-dock] [data-pangea-utility-head]{background:#f8fbff;border-color:var(--pangea-hairline)}\n[data-pangea-terminal-dock], [data-pangea-terminal-dock]:has([data-pangea-tool-unavailable]){\n  border-color:var(--pangea-hairline);border-radius:16px;box-shadow:var(--pangea-card-shadow)\n}\n[data-pangea-utility-host][data-utility] [data-pangea-utility-close],\n[data-pangea-terminal-dock] [data-pangea-utility-close]{\n  width:31px; height:31px; border:0; border-radius:50%; background:#eaeaf0; font-size:17px; font-weight:400\n}\n[data-pangea-utility-head] [data-pangea-utility-close]:hover,\n[data-pangea-utility-head] [data-pangea-terminal-fold]:hover {background:#e0e3eb}\n[data-pangea-utility-body][data-pangea-tool-unavailable] { background:var(--pangea-canvas); color:var(--pangea-ink) }\n[data-pangea-tool-unavailable] [data-pangea-tool-unavailable-icon] { color:var(--pangea-link) }\n[data-pangea-tool-unavailable] p { color:var(--pangea-muted); font-size:14px }\n[data-pangea-tool-unavailable] button { background:var(--pangea-blue); color:#fff; border-radius:10px; font-size:14px }\n\n/* Scope host controls to their own tools so web content, code and terminal themes stay intact. */\n[data-pangea-utility-host] :is([class$=\"_browserInput\"], [class$=\"_editorPathInput\"], [class$=\"_editorSearchInput\"]){\n  border:1px solid var(--pangea-hairline);border-radius:9px;background:var(--pangea-canvas);color:var(--pangea-ink);font-size:13px\n}\n[data-pangea-utility-host] :is([class$=\"_browserInput\"], [class$=\"_editorPathInput\"], [class$=\"_editorSearchInput\"]):focus{\n  border-color:var(--pangea-blue);box-shadow:0 0 0 2px #0079f822;background:var(--pangea-surface)\n}\n[data-pangea-utility-host] :is([class$=\"_editorEmptyState\"], [class$=\"_browser\"], [class$=\"_browserStart\"]){background:var(--pangea-canvas)}\n[data-pangea-utility-host] :is([class$=\"_editorEmptyState\"], [class$=\"_browserStart\"])>svg{color:var(--pangea-blue)}\n[data-pangea-utility-host] :is([class$=\"_editorEmptyState\"], [class$=\"_browserStart\"]) p{color:var(--pangea-muted);font-size:13px}\n[data-pangea-utility-host] [class$=\"_browserGoButton\"]{\n  border:0;border-radius:9px;padding-inline:15px;color:#fff;background:var(--pangea-blue);font-size:13px\n}\n[data-pangea-utility-host] [class$=\"_browserGoButton\"]:enabled:hover{background:var(--pangea-blue-hover)}\n[data-pangea-utility-host] [class$=\"_browserStartAction\"]{\n  border:1px solid var(--pangea-hairline);border-radius:9px;background:var(--pangea-surface);box-shadow:var(--pangea-card-shadow);color:var(--pangea-link);font-size:13px\n}\n[data-pangea-utility-host] [class$=\"_sandboxStatusOn\"]{background:#edf8f2;color:var(--pangea-success);border-color:#16724722;font-size:12px}\n[data-pangea-utility-host] [class$=\"_sandboxStatusOn\"] [class$=\"_sandboxAction\"]{color:inherit}\n[data-pangea-utility-host] [class$=\"_editorTreePanel\"]{background:var(--pangea-surface)}\n[data-pangea-utility-host] :is([class$=\"_editorTreeHeader\"], [class$=\"_editorTreeToolButton\"], [class$=\"_editorHeader\"]){\n  border-color:var(--pangea-hairline);background:var(--pangea-surface);color:var(--pangea-ink)\n}\n[data-pangea-utility-host] [class$=\"_editorSearchInput\"]{max-width:100%}\n[data-pangea-utility-host] :is([class$=\"_editorTreeToolButton\"], [class$=\"_browserStartAction\"], [class*=\"_explorerRow\"]):hover,\n[data-pangea-utility-host] [class$=\"_editorTreeToggleActive\"]{background:var(--pangea-blue-soft);color:var(--pangea-link);border-color:#0079f822}\n\n.pangea-ui .run-overlay{inset:0}\n.pangea-ui .run-information{overflow-x:auto}\n.pangea-ui p{line-height:1.8}\n.pangea-ui{line-height:normal}\n.pangea-ui button{line-height:normal}\n.pangea-ui .subtitle{color:var(--muted);font-size:12px;margin-top:9px;line-height:1.8}\n.pangea-ui svg.lucide{width:17px;height:17px;stroke-width:1.65;flex-shrink:0}\n.pangea-ui .btn svg{width:15px;height:15px}\n.pangea-ui .run-aside .key-value{grid-template-columns:75px minmax(0,1fr)}\n.pangea-ui .run-aside .key-value dd:last-child{font-family:Consolas,monospace}\n.pangea-ui h1{letter-spacing:-.5px}\n.pangea-ui .run-focus h2{font-size:19px}\n.pangea-ui .status-dot{width:6px;height:6px;border-radius:50%;background:var(--green);display:inline-block;margin-right:6px}\nbody:has(:is(.pangea-run-workspace,.pangea-create-workspace,.pangea-settings-workspace)) .nArs4W_bottomPanelHidden{display:none!important}\n\n\n\n.pangea-ui .file-row>svg.lucide{width:22px;height:22px}\n.pangea-ui .run-focus .section-head h2{font-size:14px}\n.pangea-ui .run-information summary{line-height:normal;cursor:pointer}\n.pangea-ui .stage-artifact-list{display:grid;gap:8px;margin:0;padding:0;list-style:none}\n.pangea-ui .stage-artifact-list>li{min-width:0}\n.pangea-ui .stage-artifact-link{display:grid;grid-template-columns:17px minmax(0,1fr) auto;align-items:center;gap:12px;width:100%;min-width:0;padding:12px;border:1px solid var(--line);border-radius:6px;background:var(--panel);text-align:left;font-size:12px;line-height:1.6}\n.pangea-ui .stage-artifact-link:hover{background:var(--soft)}\n.pangea-ui .stage-artifact-copy{min-width:0;overflow-wrap:anywhere;white-space:normal}\n.pangea-ui .stage-artifact-title,.pangea-ui .stage-artifact-name{display:block}\n.pangea-ui .stage-artifact-title{color:var(--text);font-weight:500}\n.pangea-ui .stage-artifact-name{margin-top:3px;color:var(--muted);font-size:12px}\n.pangea-ui .stage-artifact-open{color:var(--blue);white-space:nowrap}\n\n\n/* B02: approved prototype values, scoped to the real creation view. */\n.pangea-create-workspace{padding:25px 31px 27px;min-height:100%;box-sizing:border-box;position:relative}\n.pangea-create-workspace .cols{display:grid;grid-template-columns:minmax(0,1fr) 310px;gap:24px;align-items:start}\n.pangea-create-workspace .field{display:flex;flex-direction:column;gap:8px;min-width:0}\n.pangea-create-workspace .field>label,.pangea-create-workspace .field>span:first-child{font-size:13px;font-weight:600}\n.pangea-create-workspace .field .hint{font-size:12px;line-height:1.7;color:var(--muted);font-weight:400}\n.pangea-create-workspace .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]),.pangea-create-workspace select,.pangea-create-workspace textarea{width:100%;min-width:0;border:1px solid #dce0dd;border-radius:6px;background:var(--panel);padding:9px 12px;font-size:14px;line-height:1.5;min-height:40px}\n.pangea-create-workspace textarea{min-height:82px;resize:vertical}\n.pangea-create-workspace input[type=checkbox],.pangea-create-workspace input[type=radio]{accent-color:var(--pangea-blue);width:15px;height:15px;margin:0;flex-shrink:0}\n.pangea-create-workspace .choice-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}\n.pangea-create-workspace .choice{border:1px solid var(--line);border-radius:8px;padding:17px;background:var(--panel);text-align:left}\n.pangea-create-workspace .choice.selected{border-color:#d8a1a7;background:var(--pangea-blue-soft)}\n.pangea-create-workspace .choice strong{display:block;font-size:14px;font-weight:600;margin-bottom:6px}\n.pangea-create-workspace .choice p{color:var(--muted);font-size:12px;line-height:1.8}\n.pangea-create-workspace .wizard-footer{display:flex;align-items:center;justify-content:space-between;gap:15px;border-top:1px solid var(--line);padding-top:19px;margin-top:24px}\n.pangea-create-workspace .toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:18px}\n.pangea-create-workspace .toolbar .search{width:270px;font-size:13px}\n.pangea-create-workspace .toolbar select{width:auto;min-width:130px;font-size:13px}\n.pangea-create-workspace .key-value{display:grid;grid-template-columns:105px minmax(0,1fr);gap:14px 17px;margin:0;font-size:13px;line-height:1.8}\n.pangea-create-workspace .key-value dt{color:var(--muted)}\n.pangea-create-workspace .key-value dd{margin:0;overflow-wrap:anywhere}\n.pangea-create-workspace .overlay{position:absolute;z-index:8;inset:0;background:#22497335;display:flex;align-items:flex-start;justify-content:center;padding:72px 24px 28px;backdrop-filter:blur(2px)}\n.pangea-create-workspace .modal{width:680px;max-width:100%;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 20px 80px #1b477124;padding:28px}\n.pangea-create-workspace .modal.wide{width:940px}\n.pangea-create-workspace .modal-head{display:flex;justify-content:space-between;gap:18px;align-items:center;margin-bottom:21px}\n.pangea-create-workspace .modal-head h2,.pangea-create-workspace .overlay-title{font-size:20px}\n.pangea-create-workspace .modal-footer{display:flex;justify-content:flex-end;align-items:center;gap:10px;flex-wrap:wrap;border-top:1px solid var(--line);padding-top:18px;margin-top:22px}\n.pangea-create-workspace .modal p{font-size:13px;color:var(--muted);line-height:1.8}\n.pangea-create-workspace .search-empty{display:none}\n.pangea-create-workspace .create-frame{max-width:1260px;margin:auto}\n.pangea-create-workspace .create-frame .panel{padding:22px}\n.pangea-create-workspace .create-target-panel .create-subhead{margin:18px 0 10px}\n.pangea-create-workspace .create-target-panel .choice{padding:14px}\n.pangea-create-workspace .create-target-panel .field .hint{font-size:12px;line-height:1.65}\n.pangea-create-workspace .create-target-panel .create-copy{margin-bottom:16px}\n.pangea-create-workspace .create-coverage-panel .form-grid{gap:14px 22px}\n.pangea-create-workspace .create-coverage-panel .create-coverage-methods{margin-top:12px}\n.pangea-create-workspace .create-coverage-panel .callout{padding:14px}\n.pangea-create-workspace .create-result .create-result-metric{padding:12px 17px}\n.pangea-create-workspace .create-result .create-coverage-result-metrics{margin:12px 0}\n.pangea-create-workspace .create-result .create-result-metric strong{font-size:19px;margin-top:5px}\n.pangea-create-workspace .create-result .create-subhead{margin:15px 0 8px}\n.pangea-create-workspace .create-result .create-asset{padding:11px 16px}\n.pangea-create-workspace .create-result th,.pangea-create-workspace .create-result td{padding:9px 12px;font-size:12px}\n.pangea-create-workspace .create-result .wizard-footer{margin-top:17px;padding-top:15px}\n.pangea-create-workspace .create-result .notice{padding:12px 15px}\n.pangea-create-workspace .create-heading{font-size:19px;font-weight:650;margin:0 0 7px}\n.pangea-create-workspace .create-copy{color:#777e85;font-size:12px;line-height:1.75;margin:0 0 20px}\n.pangea-create-workspace .create-side-title{font-size:12px;font-weight:600;letter-spacing:.04em;color:#92989d;margin-bottom:16px}\n.pangea-create-workspace .create-context-title{font-size:20px;line-height:1.45;margin:12px 0}\n.pangea-create-workspace .create-side .key-value{grid-template-columns:80px 1fr;row-gap:16px;font-size:12px;line-height:1.6}\n.pangea-create-workspace .create-side dd{margin:0}\n.pangea-create-workspace .create-side dt{color:#7b8288}\n.pangea-create-workspace .create-side-note{font-size:12px;color:#858b91;line-height:1.8;margin:20px 0 0}\n.pangea-create-workspace .create-subhead{font-size:13px;font-weight:650;margin:22px 0 12px}\n.pangea-create-workspace .create-option{display:flex;gap:12px;align-items:flex-start}\n.pangea-create-workspace .create-option i{color:var(--pangea-link);flex:none;margin-top:2px}\n.pangea-create-workspace .create-option strong{font-size:14px}\n.pangea-create-workspace .create-option p{margin:7px 0 0;font-size:12px;line-height:1.75;color:#7a8086}\n.pangea-create-workspace .create-file-chip{display:inline-flex;align-items:center;gap:7px;background:#f6f7f5;border:1px solid #e7e8e5;border-radius:6px;padding:7px 10px;font-size:12px}\n.pangea-create-workspace .create-scope textarea{min-height:82px}\n.pangea-create-workspace .create-form-label{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:13px;font-weight:600}\n.pangea-create-workspace .create-asset{display:flex;align-items:center;gap:14px;border:1px solid #e6e8e4;border-radius:8px;padding:16px}\n.pangea-create-workspace .create-asset-icon{width:38px;height:42px;border-radius:6px;background:#f3f4f1;display:flex;align-items:center;justify-content:center;color:#777f86}\n.pangea-create-workspace .create-asset-main{flex:1}\n.pangea-create-workspace .create-asset strong{display:block;font-size:13px;margin-bottom:6px}\n.pangea-create-workspace .create-asset small{color:#8a9095;font-size:12px}\n.pangea-create-workspace .create-asset .btn{padding:5px}\n.pangea-create-workspace .create-upload{border:1px dashed #d4d8d2;border-radius:8px;padding:20px;display:flex;align-items:center;gap:16px;background:#fcfcfb}\n.pangea-create-workspace .create-upload i{color:#89938d}\n.pangea-create-workspace .create-upload p{margin:5px 0 0;font-size:12px;color:#7a8086}\n.pangea-create-workspace .create-review-row{padding:18px 0;border-bottom:1px solid var(--line);display:grid;grid-template-columns:160px minmax(0,1fr) auto;gap:20px;align-items:start;overflow-wrap:anywhere}\n.pangea-create-workspace .create-review-row:first-child{padding-top:4px}\n.pangea-create-workspace .create-review-row:last-child{border-bottom:0}\n.pangea-create-workspace .create-review-label{color:var(--muted);font-size:14px;font-weight:500}\n.pangea-create-workspace .create-review-row strong{color:var(--text);font-size:16px;font-weight:600}\n.pangea-create-workspace .create-review-row p{font-size:14px;line-height:1.6;color:var(--muted);margin:5px 0 0}\n.pangea-create-workspace .create-radio-tabs{position:relative;display:flex;gap:10px;flex-wrap:wrap}\n.pangea-create-workspace .create-radio-tabs>input{position:absolute;opacity:0;pointer-events:none;width:1px;height:1px}\n.pangea-create-workspace .create-radio-tabs>label{width:calc(50% - 5px);border:1px solid #e0e3de;border-radius:8px;padding:19px;cursor:pointer;box-sizing:border-box;font-weight:600;font-size:14px;background:white}\n.pangea-create-workspace .create-radio-tabs>label>span{display:block;font-weight:400;color:#858a90;font-size:12px;line-height:1.7;margin-top:7px}\n.pangea-create-workspace .create-radio-tabs>input:checked+label{border-color:var(--pangea-link);background:var(--pangea-blue-soft);color:var(--pangea-link)}\n.pangea-create-workspace .create-radio-tabs>input:disabled+label{opacity:.55;cursor:not-allowed}\n.pangea-create-workspace .create-radio-tabs>input:focus-visible+label{outline:3px solid #0079f840;outline-offset:3px}\n.pangea-create-workspace .create-execution-panel{display:none;width:100%;padding-top:12px}\n.pangea-create-workspace .create-radio-tabs:has(#create-builtin:checked) .create-builtin-panel,.pangea-create-workspace .create-radio-tabs:has(#create-external:checked) .create-external-panel{display:block}\n.pangea-create-workspace .create-coverage-tabs{display:flex;gap:5px;padding:4px;background:#f1f3ef;border-radius:7px;margin-bottom:20px}\n.pangea-create-workspace .create-coverage-tabs button{border:0;background:transparent;color:#7a8286;border-radius:5px;padding:10px 15px;font-size:12px;cursor:pointer}\n.pangea-create-workspace .create-coverage-tabs button.active{color:#365270;background:white;box-shadow:0 1px 4px #2158850f}\n.pangea-create-workspace .create-progress{height:5px;border-radius:5px;background:#edf0f2;overflow:hidden;margin:20px 0 13px}\n.pangea-create-workspace .create-progress>span{display:block;width:38%;height:100%;background:#4c83af;border-radius:5px;margin-left:26%}\n.pangea-create-workspace .create-error-input{border-color:#d78084!important;background:#fffcfc}\n.pangea-create-workspace .create-disabled{background:#e6e6e3;border:1px solid #e6e6e3;color:#9a9f9c;cursor:not-allowed;border-radius:6px;padding:10px 17px;font-size:13px}\n.pangea-create-workspace .create-source-status{display:flex;align-items:center;gap:8px;font-size:12px;color:#6b7d71;padding:12px 0 0}\n.pangea-create-workspace .create-check-item{display:flex;gap:10px;align-items:flex-start;padding:9px 0;font-size:12px;line-height:1.65;color:#6f7b74}\n.pangea-create-workspace .create-check-item i{width:15px;color:#4d926f;flex:none}\n.pangea-create-workspace .create-close{border:0;background:none;color:#8b9295;cursor:pointer;padding:5px}\n.pangea-create-workspace .create-asset-picker input[type=checkbox]{width:16px;height:16px;accent-color:var(--pangea-link)}\n.pangea-create-workspace .create-asset-picker table td{padding-top:17px;padding-bottom:17px}\n.pangea-create-workspace .create-footer-note{color:#536b89;font-size:13px;display:flex;align-items:center;gap:8px}\n.pangea-create-workspace .create-summary-number{font-size:30px;font-weight:650;letter-spacing:-1px;margin:8px 0 0}\n.pangea-create-workspace .create-summary-unit{font-size:12px;letter-spacing:0;font-weight:400;color:#8c9395;margin-left:5px}\n.pangea-create-workspace .create-assist-link{display:flex;align-items:center;gap:8px;color:#8b9295;font-size:12px;margin-top:20px}\n.pangea-create-workspace .create-slim-notice{margin-top:18px}\n.pangea-create-workspace .create-coverage-file{margin-top:18px}\n.pangea-create-workspace .create-coverage-methods{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}\n.pangea-create-workspace .create-coverage-result-metrics{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;margin:20px 0}\n.pangea-create-workspace .create-result-metric{padding:17px;background:#f7f8f5;border-radius:7px}\n.pangea-create-workspace .create-result-metric strong{display:block;margin-top:8px;font-size:22px}\n.pangea-create-workspace .create-result-metric span{font-size:12px;color:#7d8589}\n.pangea-create-workspace .create-focus-label{color:var(--pangea-link);font-size:12px;letter-spacing:.06em;text-transform:uppercase}\n.pangea-create-workspace .create-plan-list{margin:0;padding-left:19px;font-size:12px;line-height:2.1;color:#77817d}\n.pangea-create-workspace .create-asset-picker .search-empty{display:none}\n.pangea-create-workspace .create-review-assets>span{display:block}\n.pangea-create-workspace .create-scene-focus{padding:14px;background:#f6f7f4;border-radius:7px;margin-top:18px}\n.pangea-create-workspace .create-scene-focus strong{font-size:12px}\n.pangea-create-workspace .create-scene-focus p{font-size:12px;line-height:1.8;color:#7b8287;margin:7px 0 11px}\n.pangea-create-workspace .create-return-link{margin-bottom:14px}\n.pangea-create-workspace .create-return-link .btn{padding-left:0}\n.pangea-create-workspace .create-coverage-panel .create-return-link{margin-top:-5px}\n.pangea-create-workspace .create-asset-context{font-size:12px;color:#8a918e;margin-top:8px}\n.pangea-create-workspace .overlay{position:fixed;inset:0;overflow:auto;z-index:100}\n\n.pangea-create-workspace .create-side>.create-copy{min-height:42px}\n\n.pangea-create-workspace table{width:100%;border-collapse:collapse;text-align:left;font-size:13px}\n.pangea-create-workspace thead{background:var(--soft);color:var(--muted)}\n.pangea-create-workspace td,.pangea-create-workspace th{padding:14px 13px;border-bottom:1px solid var(--line);vertical-align:top;line-height:1.8}\n.pangea-create-workspace tbody tr:last-child td{border-bottom:0}\n.pangea-create-workspace .create-asset-picker table td{padding-top:17px;padding-bottom:17px}\n\n.pangea-create-workspace th{font-weight:500;font-size:12px}\n.pangea-create-workspace input,.pangea-create-workspace select,.pangea-create-workspace textarea{font-family:inherit}\n.pangea-create-workspace h3{font-weight:600}\n\n/* Keep the product navigation visible and give provider forms the full reading width. */\n.pangea-settings-workspace.pangea-ui {\n  height:100%; display:flex; flex-direction:column; overflow:hidden; padding:0; box-sizing:border-box;\n  width:100%; color:var(--pangea-ink); background:var(--pangea-canvas); container:settings / inline-size;\n}\n.pangea-settings-workspace>.pangea-page-header{\n  flex:none; width:min(100%,1190px); padding:clamp(18px,3.3vh,35px) var(--pangea-gutter) 16px; margin:0 auto;\n}\n.pangea-settings-workspace .settings-layout {\n  display:flex; flex:1; flex-direction:column; min-width:0; min-height:0; width:min(100%,1190px); margin:0 auto;\n}\n.pangea-settings-workspace .settings-nav {\n  display:flex; gap:2px; padding:4px; flex:none; width:max-content; max-width:calc(100% - 2 * var(--pangea-gutter));\n  overflow:auto; scrollbar-width:thin; margin-inline:var(--pangea-gutter); border-radius:12px; background:#e4eaf3\n}\n.pangea-settings-workspace .settings-nav button {\n  display:flex; align-items:center; gap:8px; min-height:35px; padding:6px 16px; margin:0; flex:none;\n  border:0; border-radius:9px; background:none; color:#344763; font:520 14px/1.5 var(--pangea-font)\n}\n.pangea-settings-workspace .settings-nav button:hover { background:#ffffff90 }\n.pangea-settings-workspace .settings-nav button.active {\n  background:white; color:var(--pangea-ink); font-weight:600; box-shadow:0 1px 4px #1428521a\n}\n.pangea-settings-workspace .settings-nav button.active svg { color:var(--pangea-blue) }\n.pangea-settings-workspace .settings-nav svg { width:17px; height:17px }\n.pangea-settings-workspace .settings-content {\n  flex:1; min-width:0; min-height:0; overflow:auto; padding:20px var(--pangea-gutter) 32px;\n  scrollbar-width:thin; overscroll-behavior-y:contain\n}\n.pangea-settings-workspace .settings-section-head {\n  display:flex; align-items:center; justify-content:space-between; gap:16px; margin-bottom:20px\n}\n.pangea-settings-workspace .settings-section-head h2 { margin:0; font-size:25px; line-height:1.35; font-weight:650; letter-spacing:-.5px }\n.pangea-settings-workspace .settings-section-head p { margin:6px 0 0; font-size:13px; color:var(--muted); line-height:1.65 }\n.pangea-settings-workspace .settings-section-head>.btn { flex:none }\n.pangea-settings-workspace [data-pangea-update-network-settings]{flex-shrink:0}\n.pangea-settings-workspace [data-pangea-update-network-settings]:disabled{cursor:not-allowed;opacity:.55}\nbody:has([data-pangea-model-settings-overlay]) .pangea-settings-workspace .settings-content > p[role=\"alert\"]{display:none}\n.pangea-settings-workspace .settings-main-cols {display:grid;grid-template-columns:minmax(0,1.7fr) minmax(275px,1fr);gap:20px;align-items:start}\n.pangea-settings-workspace .settings-help h3 {font-size:14px;margin-bottom:8px}\n.pangea-settings-workspace .settings-help p {font-size:13px;color:var(--muted);line-height:1.75;margin:0 0 14px}\n.pangea-settings-workspace .settings-help p:last-child {margin-bottom:0}\n.pangea-settings-workspace .settings-help .divider {margin:17px 0}\n.pangea-settings-workspace .settings-groups {display:grid;grid-template-columns:minmax(0,1fr);gap:16px}\n.pangea-settings-workspace .build-bindings {padding:20px clamp(14px,3vw,24px);overflow-wrap:anywhere}\n.build-bindings :is(header,.iw-ci-line,.iw-ci-actions,.iw-ci-status){display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px}\n.build-bindings :is(header,.iw-ci-line){justify-content:space-between}\n.build-bindings header>div{flex:1 1 255px}\n.build-bindings h2{margin:0;font-size:18px;font-weight:600}\n.build-bindings p{margin:5px 0 0;color:var(--muted);font-size:13px;line-height:1.6}\n.build-bindings .iw-ci-line{margin-top:15px;padding-top:15px;border-top:1px solid var(--pangea-hairline)}\n.build-bindings .iw-ci-status span,.build-bindings small{color:var(--muted);font-size:13px}\n.build-bindings .iw-ci-settings{display:grid;gap:16px;grid-template-columns:minmax(0,1fr);margin-top:16px}\n.build-bindings .iw-ci-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,195px),1fr));gap:14px}\n.build-bindings label{display:grid;gap:6px;min-width:0}\n.build-bindings :is(select,textarea,input[type=text],input[type=number]){width:100%;min-width:0;border:1px solid var(--line);border-radius:9px;padding:7px 10px;background:var(--panel);color:var(--text);text-overflow:ellipsis}\n.build-bindings textarea{resize:vertical;font:13px/1.5 Consolas,monospace}\n.build-bindings [aria-invalid=true]{border-color:var(--red)}\n.build-bindings .iw-ci-consent{grid-template-columns:16px minmax(0,1fr);align-items:center}\n.build-bindings input[type=checkbox]{width:16px;height:16px;accent-color:var(--pangea-blue);margin:0}\n.build-bindings .iw-ci-actions{justify-content:flex-end}\n.build-bindings .iw-caution{color:var(--red)}\n.build-bindings [role=status]{font-size:13px;color:var(--green)}\n.pangea-settings-workspace .settings-groups .settings-help {padding:16px 23px}\n.pangea-settings-workspace .settings-groups .settings-help .panel-title {font-size:14px;margin-bottom:8px}\n.pangea-settings-workspace .panel.settings-group {padding:0 clamp(17px,2.1vw,26px)}\n.pangea-settings-workspace .settings-brand-icon {\n  height:42px; width:42px; flex:none; border-radius:12px; background:linear-gradient(155deg,#46baff,#026bf2);\n  box-shadow:inset 0 1px 1px #fff7,0 1px 3px #172a541a;\n  display:grid; place-items:center; color:#fff; font-size:17px; font-weight:600\n}\n.pangea-settings-workspace [data-icon=Cpu] .settings-brand-icon {background:linear-gradient(145deg,#30c4bd,#067c91)}\n.pangea-settings-workspace [data-icon=Plug] .settings-brand-icon {background:linear-gradient(145deg,#46d7c2,#07999a)}\n.pangea-settings-workspace [data-icon=BookOpen] .settings-brand-icon {background:linear-gradient(145deg,#ffbc56,#f5820e)}\n.pangea-settings-workspace [data-icon=PackageCheck] .settings-brand-icon {background:linear-gradient(145deg,#9aa9bf,#59677d)}\n.pangea-settings-workspace .settings-brand-icon svg {width:20px;height:20px}\n.pangea-settings-workspace .settings-overview-card {padding:clamp(17px,2.5vh,25px) 0}\n.pangea-settings-workspace .settings-overview-card+.settings-overview-card {border-top:1px solid var(--pangea-hairline)}\n.pangea-settings-workspace h3 {font-weight:600;margin:0}\n.pangea-settings-workspace .settings-overview-card h3 {font-size:17px}\n.pangea-settings-workspace .settings-overview-card p {font-size:14px;color:var(--muted);line-height:1.6;margin:3px 0 0}\n.pangea-settings-workspace .settings-overview-head {display:flex;align-items:center;gap:16px}\n.pangea-settings-workspace .settings-overview-copy {flex:1;min-width:0}\n.pangea-settings-workspace .settings-overview-title {display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.pangea-settings-workspace .settings-overview-foot {margin:5px 0 0 58px}\n.pangea-settings-workspace .settings-overview-metrics {\n  display:flex;align-items:baseline;gap:5px 22px;margin:8px 0 0 49px;flex-wrap:wrap;overflow-wrap:anywhere\n}\n.pangea-settings-workspace .settings-overview-metrics strong {font-size:13px;font-weight:560;margin-left:7px}\n.pangea-settings-workspace .settings-overview-metrics span {font-size:12px;color:var(--muted)}\n.pangea-settings-workspace .settings-form-note {font-size:12px;color:var(--muted);line-height:1.65}\n.pangea-settings-workspace .panel-title {font-size:16px;margin-bottom:14px}\n.pangea-settings-workspace .settings-overview-head>.btn {flex-shrink:0}\n.pangea-settings-workspace .settings-model-list {max-height:360px;overflow:auto;scrollbar-gutter:stable}\n.pangea-settings-workspace .settings-model-list th {position:sticky;top:0;background:var(--panel);z-index:1}\n@container settings (max-width:875px) {\n  .pangea-settings-workspace .settings-main-cols {grid-template-columns:minmax(0,1fr)}\n  .pangea-settings-workspace .settings-section-head {flex-wrap:wrap}\n  .pangea-settings-workspace .settings-section-head h2 {font-size:22px}\n}\n@container settings (max-width:560px) {\n  .pangea-settings-workspace .settings-nav button {padding-inline:11px}\n  .pangea-settings-workspace .settings-nav svg {display:none}\n}\n@container (max-width:565px) {\n  .pangea-settings-workspace .settings-overview-head {flex-wrap:wrap;gap:9px}\n  .pangea-settings-workspace .settings-overview-copy {flex-basis:calc(100% - 45px)}\n  .pangea-settings-workspace .settings-overview-metrics,.pangea-settings-workspace .settings-overview-foot {margin-left:0}\n}\n\n\n.pangea-settings-workspace .settings-model-status{display:flex;align-items:center;justify-content:space-between;gap:16px;border-bottom:1px solid var(--line);padding:0 0 14px;margin-bottom:16px;flex-wrap:wrap}\n.pangea-settings-workspace .settings-model-status h3{font-size:15px}\n.pangea-settings-workspace .settings-model-status p{font-size:12px;color:var(--muted);margin-top:6px}\n.pangea-settings-workspace .settings-savebar{border-top:1px solid var(--line);margin-top:23px;padding-top:18px;display:flex;align-items:center;justify-content:space-between;gap:15px}\n.pangea-settings-workspace .settings-empty{padding:28px 20px;text-align:center}\n.pangea-settings-workspace .settings-empty h3{font-size:19px;margin:19px 0 10px}\n.pangea-settings-workspace .settings-empty p{font-size:12px;max-width:460px;margin:0 auto 23px;color:var(--muted);line-height:1.9}\n\n/* MCP and Skills share the same independent scope controls. */\n.pangea-settings-workspace .ext-settings{container:extensions / inline-size;overflow-wrap:anywhere}\n.ext-settings .settings-section-head{flex-wrap:wrap;gap:12px}\n.ext-settings .settings-section-head>div:first-child{flex:1 1 330px}\n.ext-settings .ext-actions,.ext-settings .ext-heading,.ext-settings .ext-scopes,.ext-settings .ext-tool-list{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.ext-settings .ext-list.panel{padding:0 20px}\n.ext-settings .ext-item{padding:19px 0}\n.ext-settings .ext-item+.ext-item{border-top:1px solid var(--line)}\n.ext-settings .ext-main,.ext-settings .ext-confirm,.ext-settings .ext-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}\n.ext-settings .ext-copy{min-width:0;flex:1 1 190px}\n.ext-settings .ext-heading h3{font-size:15px}\n.ext-settings .ext-copy p{margin-top:5px}\n.ext-settings .ext-item .btn{padding:6px 9px;min-height:32px}\n.ext-settings .ext-item .btn.ghost:hover{background:var(--soft)}\n.ext-settings .ext-item .btn.danger:hover{background:var(--red-soft)}\n.ext-settings .ext-scopes{gap:16px;margin-right:10px}\n.ext-settings .ext-switch{padding:6px 0;display:inline-flex;align-items:center;gap:7px;background:transparent;border:0;font-size:12px;min-height:32px}\n.ext-settings .ext-track{display:flex;width:34px;height:20px;border-radius:12px;background:#848992;padding:3px}\n.ext-settings .ext-track:before{content:\"\";border-radius:50%;width:14px;height:14px;background:white;box-shadow:0 1px 3px #25314944}\n.ext-settings .ext-switch[aria-checked=true] .ext-track{background:#28b75f;justify-content:flex-end}\n.ext-settings .ext-switch:hover .ext-track{box-shadow:0 0 0 3px var(--soft)}\n.ext-settings .ext-error,.ext-settings .ext-confirm{background:var(--red-soft);color:var(--red);margin:12px 0 0;border-radius:6px;padding:10px 13px;font-size:13px}\n.ext-settings>.ext-error{margin:0 0 12px}\n.ext-settings .ext-confirm .btn:not(.danger){color:var(--text)}\n.ext-settings .ext-preview,.ext-settings .ext-tools{padding:13px 16px;margin:14px 0 0;border-radius:10px;background:var(--soft)}\n.ext-settings .ext-preview pre{line-height:1.7;font-size:13px;white-space:pre-wrap;max-height:340px;overflow:auto;margin:10px 0 0}\n.ext-settings .ext-tools summary{cursor:pointer;color:var(--green);font-size:13px;font-weight:500}\n.ext-settings .ext-tool-list{max-height:210px;overflow:auto}\n.ext-settings .ext-tool-list:not(:empty){margin-top:10px}\n.ext-settings .ext-tool-list code{padding:3px 6px;background:var(--panel);border-radius:4px;border:1px solid var(--line);font-size:12px}\n.ext-settings>.settings-form-note{margin-top:10px}\n.ext-settings .ext-readonly{margin-top:24px}\n.ext-settings .ext-readonly>p{margin:6px 0 12px}\n.ext-settings .settings-empty .settings-brand-icon{width:48px;height:48px;margin:auto}\n.ext-settings .settings-empty .settings-brand-icon svg{width:23px;height:23px}\n.ext-settings .ext-editor{display:grid;gap:17px}\n.ext-settings .ext-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start;gap:16px}\n.ext-settings .ext-field{display:grid;gap:6px;min-width:0;font-size:13px;font-weight:500}\n.ext-settings .ext-field .settings-form-note{font-weight:400}\n.ext-settings .ext-field :is(input,select,textarea){width:100%;min-width:0;padding:8px 10px;min-height:36px;border:1px solid #ced3d2;background:var(--panel);color:var(--text);font:inherit;font-weight:400;border-radius:10px}\n.ext-settings .ext-field textarea{font-family:Consolas,monospace;resize:vertical;line-height:1.5}\n.ext-settings .ext-field :is(input,select,textarea):focus-visible{outline:2px solid var(--blue);outline-offset:1px}\n.ext-settings .ext-footer{border-top:1px solid var(--line);padding-top:15px}\n.ext-settings .ext-footer p{flex:1 1 220px}\n@container extensions (max-width:680px){\n  .ext-settings .ext-main:has(.ext-scopes) .ext-copy{flex-basis:100%}\n  .ext-settings .ext-scopes{margin-right:0}\n}\n@container(max-width:620px){\n  .pangea-settings-workspace .settings-nav{flex-wrap:wrap}\n  .pangea-settings-workspace .settings-nav button{gap:6px;padding:6px 8px}\n}\n@container extensions (max-width:490px){\n  .ext-settings .ext-list.panel,.ext-settings .ext-editor{padding-inline:14px}\n  .ext-settings .ext-fields{grid-template-columns:minmax(0,1fr)}\n  .ext-settings .ext-field :is(input,select,textarea){font-size:12px}\n}\n\n/* Version and upgrade page: status content is driven by the Desktop update bridge. */\n.pangea-settings-workspace .settings-update-card{min-width:0;padding:22px}\n.pangea-settings-workspace .settings-version-hero{display:flex;align-items:center;gap:12px;margin-bottom:16px}\n.pangea-settings-workspace .settings-version-hero h3{font-size:22px}\n.pangea-settings-workspace .settings-version-hero p{font-size:12px;color:var(--muted);margin-top:7px}\n.pangea-settings-workspace .settings-update-title{font-size:18px;line-height:1.5;margin:6px 0 8px;letter-spacing:0}\n.pangea-settings-workspace .settings-update-description{font-size:13px;color:var(--muted);line-height:1.85;margin:0}\n.pangea-settings-workspace .settings-update-file{display:flex;align-items:center;gap:14px;min-width:0;padding:18px;border:1px solid var(--line);border-radius:8px;background:var(--soft);margin:22px 0}\n.pangea-settings-workspace .settings-update-file>svg{width:21px;height:21px;flex:none;color:var(--muted)}\n.pangea-settings-workspace .settings-update-file>div{flex:1;min-width:0}\n.pangea-settings-workspace .settings-update-file strong{font-size:13px}\n.pangea-settings-workspace .settings-update-file p{font-size:12px;color:var(--muted);margin-top:6px}\n.pangea-settings-workspace .settings-update-progress{height:5px;border-radius:3px;background:var(--line);overflow:hidden;margin:24px 0 10px}\n.pangea-settings-workspace .settings-update-progress>span{display:block;height:100%;min-width:2px;border-radius:3px;background:var(--blue);transition:width .18s ease}\n.pangea-settings-workspace .settings-update-progress.indeterminate>span{width:34%;margin-left:24%;animation:pangeaUpdateProgress 1.2s ease-in-out infinite alternate}\n.pangea-settings-workspace .settings-update-progress-label{display:flex;justify-content:space-between;gap:16px;font-size:12px;color:var(--muted)}\n.pangea-settings-workspace .settings-update-progress-label strong{color:var(--text);font-size:12px}\n.pangea-settings-workspace .settings-update-check{display:flex;align-items:flex-start;gap:9px;font-size:12px;color:var(--muted);padding:9px 0;line-height:1.7}\n.pangea-settings-workspace .settings-update-check svg{color:var(--green);width:15px;height:15px;flex:none;margin-top:2px}\n.pangea-settings-workspace .settings-update-check.warning svg{color:var(--red)}\n.pangea-settings-workspace .settings-update-route{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:22px;background:var(--soft);border:1px solid var(--line);border-radius:8px;margin:20px 0}\n.pangea-settings-workspace .settings-update-route>div{min-width:0}\n.pangea-settings-workspace .settings-update-route strong{display:block;font-size:23px;font-weight:600;overflow-wrap:anywhere}\n.pangea-settings-workspace .settings-update-route p{font-size:12px;color:var(--muted);margin:0 0 8px}\n.pangea-settings-workspace .settings-update-route>svg{color:var(--muted);width:18px;height:18px;flex:none}\n.pangea-settings-workspace .settings-update-base{display:block;margin-top:5px;font-size:12px;color:var(--muted)}\n.pangea-settings-workspace .settings-update-notice{display:grid;gap:4px;position:relative;border-radius:6px;padding:14px 16px 14px 44px;margin:18px 0;background:#fbf3e4;color:#80500a}\n.pangea-settings-workspace .settings-update-notice:before{content:\"\";position:absolute;left:16px;top:18px;width:16px;height:16px;background:center/16px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a26813' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 10v6m0-9v1'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .settings-update-notice strong{font-size:13px;font-weight:600;line-height:1.7}\n.pangea-settings-workspace .settings-update-notice p{margin:0;color:var(--muted);font-size:12px;line-height:1.8;overflow-wrap:anywhere}\n.pangea-settings-workspace .settings-update-notice.danger{background:#fff0ef;color:#9a3036}\n.pangea-settings-workspace .settings-update-notice.danger:before{background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23ca343a' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 7v6m0 3v1'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .settings-update-notice.info{background:#eef4fb;color:#365a7d}\n.pangea-settings-workspace .settings-update-notice.info:before{background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23365a7d' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 10v6m0-9v1'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .settings-update-actions{display:flex;align-items:center;gap:11px;margin-top:22px;flex-wrap:wrap}\n.pangea-settings-workspace .settings-update-return{border:0;background:transparent;color:var(--text);font-size:12px;cursor:pointer;padding:8px 12px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"install-error\"] .settings-update-notice,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"unsupported\"] .settings-update-notice,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"status-error\"] .settings-update-notice{margin-top:23px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"install-error\"] .settings-update-actions,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"unsupported\"] .settings-update-actions,.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"status-error\"] .settings-update-actions,.pangea-settings-workspace .settings-update-card:has(.settings-update-route) .settings-update-actions{margin-top:33px}\n.pangea-settings-workspace .settings-update-card:has(.settings-update-notice) .settings-update-idle{margin-top:30px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"idle\"] .settings-update-idle{margin-top:24px}\n.pangea-settings-workspace .settings-update-card:has(.settings-update-notice) .settings-update-idle + .settings-update-actions{margin-top:25px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"downloaded\"]:has(.settings-update-notice) .settings-update-notice{margin-top:22px}\n.pangea-settings-workspace .settings-update-card:has(.settings-update-notice) .settings-update-idle{margin-top:17px}\n.pangea-settings-workspace .settings-update-card[data-pangea-update-state=\"install-error\"] .settings-update-actions{margin-top:25px}\n.pangea-settings-workspace .settings-update-actions .btn:disabled{cursor:not-allowed;opacity:.55}\n.pangea-settings-workspace .settings-help h3{font-size:13px;margin:0 0 8px}\n.pangea-settings-workspace .settings-help p{font-size:12px;color:var(--muted);line-height:1.9;margin:0 0 15px}\n@keyframes pangeaUpdateProgress{from{transform:translateX(-35%)}to{transform:translateX(145%)}}\n@media(max-width:980px){.pangea-settings-workspace .settings-main-cols{grid-template-columns:minmax(0,1fr);gap:16px}.pangea-settings-workspace .settings-help{order:2}}\n@media(max-width:600px){.pangea-settings-workspace .settings-section-head:has([data-pangea-update-network-settings]){flex-wrap:wrap}}\n@media(prefers-reduced-motion:reduce){.pangea-settings-workspace .settings-update-progress>span{transition:none}.pangea-settings-workspace .settings-update-progress.indeterminate>span{animation:none}}\n/* The host welcome and the product onboarding dialog mount outside the workspace. */\n[data-pangea-model-onboarding] {\n  position:fixed; inset:0; z-index:11000; display:grid; place-items:center;\n  padding:24px; background:#12233838\n}\n[data-pangea-model-onboarding] [role=dialog], :is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) {\n  box-sizing:border-box; width:min(496px,calc(100vw - 48px)); max-height:calc(100vh - 48px); overflow:auto;\n  color:var(--pangea-ink); font:14px/1.6 var(--pangea-font); background:var(--pangea-surface);\n  border:1px solid #ffffffcf; border-radius:23px; text-align:center;\n  box-shadow:0 0 0 1px var(--pangea-hairline),0 20px 80px #171b3440\n}\n[data-pangea-model-onboarding] [role=dialog] {padding:30px}\n[data-pangea-model-onboarding] [data-pangea-mark] {--mark-size:54px;margin:0 auto 16px}\n[data-pangea-model-onboarding] h2, :is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) h2 {margin:0;font-size:22px;line-height:1.4;font-weight:650;letter-spacing:-.35px}\n[data-pangea-model-onboarding] p {margin:8px 0 24px;color:var(--pangea-muted);font-size:14px;line-height:1.6}\n[data-pangea-model-onboarding] button, :is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button {\n  display:block; width:100%; min-height:39px; padding:0 15px; font:500 14px/1.5 var(--pangea-font);\n  border:0; border-radius:11px; color:var(--pangea-link); background:transparent; cursor:pointer\n}\n[data-pangea-model-onboarding] button:first-of-type,:is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button {background:var(--pangea-blue);color:#fff}\n[data-pangea-model-onboarding] button:first-of-type:hover,:is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button:not(:disabled):hover {background:var(--pangea-blue-hover)}\n[data-pangea-model-onboarding] button:last-of-type {margin-top:6px}\n[data-pangea-model-onboarding] button:last-of-type:hover {background:var(--pangea-blue-soft)}\n[data-pangea-model-onboarding] button:focus-visible,:is(dialog,[role=dialog]):has([data-pangea-welcome-copy]) button:focus-visible {outline:3px solid #198aff50;outline-offset:2px}\n:is(dialog,[role=dialog]):has([data-pangea-welcome-copy])::backdrop {background:#12233838}\n[data-pangea-welcome-copy] {text-align:left;line-height:1.7;color:var(--pangea-muted)}\n\n/* Let the empty provider list size itself to its content. Long lists scroll inside the dialog. */\n[data-pangea-model-settings-overlay]>[role=dialog]:has(.pangea-model-overlay-body [class$=\"_addActions\"]):not(:has(.pangea-model-overlay-state)){\n  width:min(760px,calc(100vw - 48px))!important;height:auto!important;max-height:calc(100vh - 48px)!important;\n  border-radius:18px!important;border-color:var(--pangea-hairline)!important;box-shadow:0 20px 80px #17203b24!important\n}\n.pangea-model-overlay-body>[class$=\"_section\"]{width:100%;max-width:none;box-sizing:border-box}\n.pangea-model-overlay-body [class$=\"_addButton\"]{\n  border:1px solid var(--pangea-hairline);border-radius:11px;background:var(--pangea-surface);color:var(--pangea-link);\n  box-shadow:var(--pangea-card-shadow);font-size:14px;font-weight:500\n}\n.pangea-model-overlay-body [class$=\"_addButton\"]:enabled:hover{background:var(--pangea-blue-soft);border-color:#0079f83d}\n.pangea-model-overlay-body [class$=\"_addButton\"]:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n.pangea-model-overlay-body>[class$=\"_section\"]:has(.pangea-model-create){gap:0}\n.pangea-model-overlay-body>[class$=\"_section\"]:has(.pangea-model-create)>:is([class$=\"_title\"],[class$=\"_intro\"]),\n.pangea-model-overlay-body [class$=\"_rows\"]:empty{display:none}\n.pangea-model-overlay-body [class$=\"_addCard\"]:has(.pangea-model-create){\n  border:1px solid var(--pangea-hairline);border-radius:16px;background:var(--pangea-canvas);padding:20px\n}\n\n/* Model settings loading and adapter failures use the same product dialog frame. */\n[data-pangea-model-settings-overlay]:has(.pangea-model-overlay-state){align-items:start!important;padding:72px 24px 28px!important;overflow:auto}\n[data-pangea-model-settings-overlay]:has(.pangea-model-overlay-state)>[role=presentation]{background:#22497335!important;backdrop-filter:blur(2px)!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state){width:min(940px,calc(100vw - 48px))!important;height:auto!important;max-height:none!important;display:block!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#1d3555;box-shadow:0 20px 80px #1b477124!important;font-family:var(--pangea-font);font-synthesis:none}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header{padding:28px 28px 0!important;border:0!important;background:#fff!important;height:60px;box-sizing:border-box;position:relative;align-items:flex-start!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header strong{font-size:20px!important;font-weight:600;line-height:normal}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header:after{content:\"内部模型设置 · 本地自定义模型接口\";position:absolute;left:28px;top:63px;font-size:13px;color:var(--pangea-muted);line-height:1.8}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>div{padding:47.390625px 28px 28px!important;overflow:visible!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header>button{position:absolute;right:28px;top:42.1875px;width:30px!important;height:30px!important;line-height:30px!important;background:var(--pangea-subtle)!important;border-radius:5px!important;padding:6px!important;font-size:0!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-overlay-state)>header>button:before{content:\"\";display:block;width:18px;height:18px;background:center/18px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='m18 6-12 12M6 6l12 12'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-state{display:flex;flex-direction:column;min-height:0;color:#1d3555;font-size:13px;line-height:1.8}\n.pangea-model-overlay-loading-label{display:flex;align-items:center;gap:12px;margin:0 0 22px;color:var(--pangea-muted);font-size:13px}\n.pangea-model-overlay-spinner{width:15px;height:15px;flex:none;border:1.5px solid #d8dcda;border-top-color:#1d3555;border-radius:50%;animation:pangeaModelSpin .8s linear infinite}\n.pangea-model-overlay-skeleton{height:12px;border-radius:9px;background:#f1f2f0;margin-bottom:17px;animation:pangeaModelPulse 1s ease-in-out infinite alternate}\n.pangea-model-overlay-skeleton-large{height:40px;margin-top:6px}\n.pangea-model-overlay-actions{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:auto;padding-top:18px;border-top:1px solid var(--pangea-line)}\n.pangea-model-overlay-actions button{min-height:36px;border:1px solid transparent;border-radius:9px;padding:7px 13px;background:transparent;color:#1d3555;font:inherit;font-size:12px;cursor:pointer}\n.pangea-model-overlay-actions button.pangea-model-overlay-primary{border-color:var(--pangea-blue);background:var(--pangea-blue);color:#fff}\n.pangea-model-overlay-actions button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n.pangea-model-overlay-notice{display:grid;gap:4px;border-radius:9px;padding:13px 16px;background:#fbf3e4;color:#80500a}\n.pangea-model-overlay-notice strong{font-size:13px;font-weight:600}\n.pangea-model-overlay-notice p{margin:0;color:var(--pangea-muted);font-size:12px;line-height:1.8}\n.pangea-model-overlay-error{gap:0}\n.pangea-model-overlay-error .pangea-model-overlay-notice{position:relative;min-height:80px;box-sizing:border-box;padding-left:44px}\n.pangea-model-overlay-error .pangea-model-overlay-notice:before{content:\"\";position:absolute;left:16px;top:17px;width:16px;height:16px;background:center/16px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a26813' stroke-width='1.6'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 10v6m0-9v1'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-error .pangea-model-overlay-primary{display:inline-flex;align-items:center;gap:7px}\n.pangea-model-overlay-error .pangea-model-overlay-primary:before{content:\"\";width:15px;height:15px;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 11a8 8 0 1 0-2.5 6M20 4v7h-7'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-error .pangea-model-overlay-actions{margin-top:22px}\n.pangea-model-overlay-unavailable{min-height:365px;align-items:center;justify-content:center;text-align:center}\n.pangea-model-overlay-unavailable-icon{display:grid;width:52px;height:52px;place-items:center;border:1px solid var(--pangea-line);border-radius:14px;color:transparent;font-size:0;background:center/22px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2370767d' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 10 6 5h12l2 5v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8Z'/%3E%3Cpath d='M4 12h5l1.5 2h3L15 12h5'/%3E%3C/svg%3E\")}\n.pangea-model-overlay-unavailable-icon,.pangea-model-overlay-unavailable h2,.pangea-model-overlay-unavailable>p{transform:translateY(67px)}\n.pangea-model-overlay-unavailable h2{margin:17px 0 8px;font-size:20px;line-height:1.5}\n.pangea-model-overlay-unavailable>p{margin:0;color:var(--pangea-muted);font-size:13px;line-height:1.8}\n.pangea-model-overlay-unavailable .pangea-model-overlay-actions{width:100%;margin-top:auto}\n.pangea-model-conflict-message{display:grid;gap:8px;color:#1d3555;font-size:13px;line-height:1.7}\n.pangea-model-conflict-message strong{font-size:14px;font-weight:600}\n.pangea-model-conflict-message p{margin:0;color:var(--pangea-muted)}\n.pangea-model-conflict-state{gap:18px}\n.pangea-model-conflict-state .pangea-model-conflict-notice{min-height:80px;box-sizing:border-box}\n.pangea-model-conflict-state .pangea-model-provider-summary{margin:0}\n.pangea-model-conflict-state .pangea-model-overlay-actions{margin-top:4px}\n.pangea-model-readonly-view{gap:18px}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view){display:flex;flex-direction:column}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-readonly-view{display:contents}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-readonly-notice{order:-1;margin-bottom:18px}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-provider-summary{margin-bottom:26px}\n.pangea-model-provider-edit:has(.pangea-model-readonly-view) .pangea-model-overlay-actions{margin-top:28px}\n.pangea-model-readonly-notice{background:#edf4fa;color:#315d87}\n.pangea-model-readonly-notice p{color:#697783}\n.pangea-model-readonly-fields{display:grid;grid-template-columns:122px minmax(0,1fr);row-gap:11px;margin:2px 0 0;font-size:13px;line-height:1.8}\n.pangea-model-readonly-fields dt{color:var(--pangea-muted)}\n.pangea-model-readonly-fields dd{margin:0;color:#1d3555;white-space:pre-line;overflow-wrap:anywhere}\n.pangea-model-readonly-view .pangea-model-overlay-actions{margin-top:auto}\n.pangea-model-key-locked-view{gap:0}\n.pangea-model-key-locked-field{display:grid;gap:6px}\n.pangea-model-key-locked-field label{font-weight:600}\n.pangea-model-key-locked-field input{box-sizing:border-box;width:100%;height:41px;border:1px solid #dce0dd;border-radius:9px;background:#fff;padding:9px 12px;color:var(--pangea-muted);font:13px var(--pangea-font)}\n.pangea-model-key-locked-field small{color:var(--pangea-muted);font-size:12px}\n.pangea-model-key-locked-copy{margin:14px 0 18px;color:var(--pangea-muted)}\n.pangea-model-key-locked-action{border-top:1px solid var(--pangea-line);border-bottom:1px solid var(--pangea-line);padding:18px 0}\n.pangea-model-key-locked-action button{min-height:36px;border:1px solid #dce0dd;border-radius:9px;background:#fff;padding:7px 13px;color:#1d3555;font:12px var(--pangea-font);cursor:pointer}\n.pangea-model-key-locked-action button:before{content:\"☷\";margin-right:8px}\n.pangea-model-key-locked-view .pangea-model-overlay-actions{margin-top:0}\n@keyframes pangeaModelSpin{to{transform:rotate(360deg)}}\n@keyframes pangeaModelPulse{to{opacity:.45}}\n@media(prefers-reduced-motion:reduce){.pangea-model-overlay-spinner,.pangea-model-overlay-skeleton{animation:none}}\n\n/* ProviderEditor reached from “编辑模型目录” uses the approved model-access frame. */\n.pangea-model-provider-edit{gap:0!important;color:#1d3555;font-size:13px;line-height:1.8}\n.pangea-model-provider-summary{display:flex;align-items:center;justify-content:space-between;gap:20px;border:1px solid var(--pangea-line);border-radius:8px;background:var(--pangea-subtle);padding:17px 19px;margin:0 0 20px}\n.pangea-model-provider-identity{display:flex;align-items:center;gap:12px;min-width:0}\n.pangea-model-provider-mark{display:grid;place-items:center;flex:none;width:42px;height:42px;border:1px solid var(--pangea-line);border-radius:11px;background:var(--pangea-subtle);color:var(--pangea-muted);font-size:18px;font-weight:650}\n.pangea-model-provider-identity strong{display:block;font-size:15px;font-weight:600;line-height:normal}\n.pangea-model-provider-identity p{margin:6px 0 0;color:var(--pangea-muted);font:11px/1.8 Consolas,monospace}\n.pangea-model-provider-status{flex:none;border-radius:4px;padding:3px 8px;background:var(--pangea-subtle);color:var(--pangea-muted);font-size:12px;line-height:1.5}\n.pangea-model-provider-status.is-configured{background:#eaf5ee;color:#20765a}\n.pangea-model-provider-edit>div[class*=\"_editor\"]{gap:0!important;padding:0!important;border-radius:0!important;background:transparent!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorHeader\"]{display:none!important}\n.pangea-model-provider-edit div[class*=\"_field\"]{gap:6px!important}\n.pangea-model-provider-edit span[class*=\"_fieldLabel\"]{color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:1.6!important}\n.pangea-model-provider-edit input[type=\"password\"]{box-sizing:border-box!important;width:100%!important;height:41px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#1d3555!important;padding:9px 12px!important;font:14px/21px var(--pangea-font)!important;opacity:1!important}\n.pangea-model-provider-edit input[type=\"password\"]::placeholder{color:var(--pangea-muted)!important;opacity:1!important}\n.pangea-model-provider-edit input[type=\"password\"]:focus{border-color:var(--pangea-blue)!important;box-shadow:0 0 0 2px #0079f822!important;outline:0!important}\n.pangea-model-key-hint{margin:2px 0 0;color:var(--pangea-muted);font-size:12px;line-height:1.75}\n.pangea-model-key-status{display:flex;align-items:center;gap:7px;margin-top:2px;color:#2e7b5e;font-size:12px;line-height:1.7}\n.pangea-model-key-status:before{content:\"✓\";font-size:14px}\n.pangea-model-provider-edit details[class*=\"_customized\"]{border-top:1px solid var(--pangea-line)!important;border-bottom:1px solid var(--pangea-line)!important;margin-top:18px!important;padding:18px 0!important}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]{display:flex!important;align-items:center!important;gap:12px!important;width:100%!important;margin:0!important;padding:0!important;color:#1d3555!important;font-size:13px!important;line-height:1.6!important}\n.pangea-model-provider-edit .pangea-model-customized-copy{display:flex;flex:1;flex-direction:column;gap:10px;min-width:0}\n.pangea-model-provider-edit .pangea-model-customized-copy strong{font-size:12px;font-weight:700;line-height:normal}\n.pangea-model-provider-edit .pangea-model-customized-copy small{color:var(--pangea-muted);font-size:13px;line-height:1.8}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]:after{content:\"展开\";display:inline-flex;align-items:center;justify-content:center;min-width:43px;height:36px;border:1px solid var(--pangea-line);border-radius:9px;background:#fff;padding:0 11px;color:#1d3555;font-size:12px;line-height:normal}\n.pangea-model-provider-edit details[open]>summary[class*=\"_customizedSummary\"]:after{content:\"收起\"}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"]{min-height:55px;align-items:center!important;gap:10px!important;border-top:1px solid var(--pangea-line)!important;margin-top:18px!important;padding-top:18px!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button{min-height:36px!important;border-radius:9px!important;padding:7px 13px!important;font:12px/normal var(--pangea-font)!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:first-child{border-color:transparent!important;background:transparent!important;color:#1d3555!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:last-child{border-color:var(--pangea-blue)!important;background:var(--pangea-blue)!important;color:#fff!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:focus-visible{outline:2px solid var(--pangea-blue)!important;outline-offset:2px!important}\n.pangea-model-provider-edit .pangea-model-key-status{gap:8px!important;margin:4px 0 0!important;color:#20765a!important;line-height:normal!important}\n.pangea-model-provider-edit .pangea-model-key-status:before{content:\"\";display:block;flex:none;width:17px;height:17px;background:center/17px 17px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2320765a' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z'/%3E%3Cpath d='m9 12 2 2 4-4'/%3E%3C/svg%3E\")}\n.pangea-model-provider-edit details[class*=\"_customized\"]{padding:18px 0 21px!important}\n.pangea-model-provider-edit details:not([open])[class*=\"_customized\"]{position:relative!important;border-bottom:1px solid transparent!important}\n.pangea-model-provider-edit details:not([open])[class*=\"_customized\"]:after{content:\"\";position:absolute;left:0;right:0;bottom:-2px;height:1px;background:var(--pangea-line);pointer-events:none}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]:before{display:none!important}\n.pangea-model-provider-edit summary[class*=\"_customizedSummary\"]:after{content:\"展开\";background:#fff url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\") no-repeat 13px center;background-size:15px 15px;padding:0 11px 0 33px;width:74px;height:36px;min-width:74px;flex:none;box-sizing:border-box}\n.pangea-model-provider-edit details[open]>summary[class*=\"_customizedSummary\"]:after{content:\"收起\";background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m18 15-6-6-6 6'/%3E%3C/svg%3E\")}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"]{min-height:36px!important;border-top:0!important;margin-top:0!important;padding-top:19px!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:last-child{min-width:74px!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:7px!important}\n.pangea-model-provider-edit>div[class*=\"_editor\"]>div[class*=\"_editorActions\"] button:last-child:before{content:\"\";display:block;flex:none;width:15px;height:15px;background:center/15px 15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23fff' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E\")}\n\n.pangea-settings-workspace .table-wrap{overflow:auto;border-radius:10px}\n.pangea-settings-workspace table{width:100%;border-collapse:collapse;text-align:left;font-size:13px}\n.pangea-settings-workspace thead{background:var(--soft);color:var(--muted)}\n.pangea-settings-workspace th{font-size:12px;font-weight:500}\n.pangea-settings-workspace td,.pangea-settings-workspace th{padding:14px 13px;border-bottom:1px solid var(--line);vertical-align:top;line-height:1.8}\n.pangea-settings-workspace tbody tr:last-child td{border-bottom:0}\n.pangea-settings-workspace td .btn{min-height:29px;padding:4px 9px}\n.pangea-settings-workspace td .link{text-align:left;line-height:1.7}\n\n/* Nested native model dialogs must remain above their product host. */\nbody:has([data-pangea-model-settings-overlay]) > [role=\"presentation\"]:has(> [role=\"dialog\"]){z-index:20001}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]>[role=\"presentation\"]{background:transparent!important;backdrop-filter:none!important}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]{place-items:start center!important;padding:72px 24px 28px!important;overflow:auto}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]>[role=\"dialog\"]{width:min(940px,calc(100vw - 48px))!important;height:min(800px,calc(100vh - 48px))!important}\nbody:has(.pangea-model-capacity-modal) [data-pangea-model-settings-overlay]>[role=\"dialog\"][aria-hidden=\"true\"]{visibility:hidden!important;pointer-events:none!important}\n\n[data-pangea-model-settings-overlay]:has(.pangea-model-create){position:fixed!important;inset:0!important;display:block!important;box-sizing:border-box!important;width:auto!important;height:auto!important;padding:24px!important;overflow:auto!important}\n[data-pangea-model-settings-overlay]:has(.pangea-model-create)>[role=presentation]{position:fixed!important;inset:0!important;background:#22497335!important;backdrop-filter:blur(2px)!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create){margin-inline:auto;width:min(940px,calc(100vw - 48px))!important;height:auto!important;max-height:none!important;display:block!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#1d3555;box-shadow:0 20px 80px #1b477124!important;font-family:var(--pangea-font);font-synthesis:none}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header{padding:28px 28px 0!important;border:0!important;background:white!important;height:60px;box-sizing:border-box;position:relative;align-items:flex-start!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header strong{font-size:20px!important;font-weight:600;line-height:normal}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header:after{content:\"内部模型设置 · 本地自定义模型接口\";position:absolute;left:28px;top:63px;font-size:13px;color:var(--pangea-muted);line-height:1.8}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>div{padding:47.390625px 28px 28px!important;overflow:visible!important}\n.pangea-model-create{font-size:13px;line-height:1.7}.pangea-model-create *{box-sizing:border-box}.pangea-model-create p{margin:0}\n.pangea-model-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start}\n.pangea-model-field{display:flex;flex-direction:column;gap:8px;min-width:0;font-size:13px;font-weight:600;line-height:normal}\n.pangea-model-field input,.pangea-model-field select{font:inherit;font-size:14px;line-height:21px;font-weight:400;background:#fff;color:#1d3555;border:1px solid var(--pangea-line);border-radius:9px;padding:9px 12px;width:100%;height:41px;outline:none}\n.pangea-model-field input:focus,.pangea-model-field select:focus{border-color:var(--pangea-blue);box-shadow:0 0 0 2px #0079f822}\n.pangea-model-field input[aria-invalid=true]{border-color:#d5898b;background:#fffafa}\n.pangea-model-field small{font-size:12px;line-height:1.75;font-weight:400;color:var(--pangea-muted);margin-top:0}\n.pangea-model-validation-alert{display:flex;align-items:flex-start;gap:10px;margin:18px 0!important;padding:15px 17px;border-radius:10px;background:var(--pangea-red-soft,#fbefef);color:var(--pangea-red,#b62836)}\n.pangea-model-validation-icon{display:grid;place-items:center;flex:none;width:16px;height:16px;margin-top:2px;border:1.5px solid currentColor;border-radius:50%;font-size:12px;font-weight:650;line-height:1}\n.pangea-model-validation-copy strong{font-size:13px;line-height:1.7}\n.pangea-model-validation-copy p{margin:4px 0 0;font-size:12px;line-height:1.8;color:var(--pangea-muted)}\n.pangea-model-key{margin-top:20px}.pangea-model-catalog{position:relative;margin-top:18px;padding-top:18px;border-top:1px solid var(--pangea-line)}\n.pangea-model-add{position:absolute;right:0;top:18px;background:transparent;border:0;padding:9px 12px;font:inherit;font-size:12px;color:inherit;cursor:pointer}\n.pangea-model-note{font-size:13px;color:var(--pangea-muted);line-height:1.8;margin-top:12px!important}\n.pangea-model-error{color:#ad4649;font-size:12px;margin-top:12px!important}\n.pangea-model-footer{margin-top:22px;padding-top:18px;border-top:1px solid var(--pangea-line);display:flex;justify-content:flex-end}\n.pangea-model-footer button{font:inherit;font-size:12px;border-radius:9px;padding:9px 14px;min-height:36px;cursor:pointer}\n.pangea-model-footer button:last-child{background:var(--pangea-blue);color:white;border:1px solid var(--pangea-blue)}\n.pangea-model-create button:disabled,.pangea-model-create input:disabled,.pangea-model-create select:disabled{opacity:.5;cursor:default}\n.pangea-model-key-retry{font-size:13px;line-height:1.7}\n.pangea-model-key-warning{display:flex;align-items:flex-start;gap:11px;min-height:80px;box-sizing:border-box;margin:0 0 18px;padding:16px 17px;border-radius:10px;background:#fcf5e8;color:#95610c}\n.pangea-model-key-warning .pangea-model-validation-icon{margin-top:1px}\n.pangea-model-key-warning strong{font-size:13px;line-height:1.7}\n.pangea-model-key-warning p{margin:3px 0 0;font-size:12px;line-height:1.8;color:#72767a}\n.pangea-model-key-retry .pangea-model-grid{gap:18px}\n.pangea-model-key-retry .pangea-model-field input:disabled{opacity:1;color:#1d3555;background:#fff;cursor:default}\n.pangea-model-key-retry .pangea-model-key{margin-top:20px}\n.pangea-model-key-retry .pangea-model-footer{margin-top:22px;padding-top:18px}\n.pangea-model-key-retry .pangea-model-footer button{min-height:36px}\n.pangea-model-catalog>section{border:0!important;padding:0!important;margin:0!important;gap:0!important}\n.pangea-model-catalog>section>div:first-child{display:flex;justify-content:space-between;align-items:center;height:36px;margin-bottom:15px;padding-right:calc(50% - 40px)}\n.pangea-model-catalog>section>div:first-child>div>span:first-child{font-size:13px;font-weight:600;color:#1d3555}\n.pangea-model-catalog>section>div:first-child>button{border:1px solid var(--pangea-line)!important;border-radius:9px;padding:9px 14px!important;height:36px;white-space:nowrap;font-size:12px;color:#1d3555;background:#fff}\n.pangea-model-catalog>section>label:has(input[type=search]){display:none}\n.pangea-model-table-head{display:grid;grid-template-columns:calc(35.2838% + 7.05676px) calc(35.2838% + 7.05676px) minmax(0,1fr);background:var(--pangea-subtle);border-radius:10px 7px 0 0;padding:11px 10px;font-size:12px;font-weight:500;line-height:21.6px;color:var(--pangea-muted);border-bottom:.5px solid var(--pangea-line)}\n.pangea-model-entry{border-bottom:1px solid var(--pangea-line);margin:0}.pangea-model-entry:last-of-type{border-bottom:0}\n.pangea-model-row{display:grid;grid-template-columns:minmax(0,calc(35.2838% - 12.94324px)) minmax(0,calc(35.2838% - 12.94324px)) minmax(0,calc(14.6294% - 17.07412px)) minmax(0,1fr);gap:20px;align-items:start;padding:11px 10px}\n.pangea-model-row>input{height:41px!important;min-height:41px!important;border:1px solid var(--pangea-line)!important;border-radius:9px!important;padding:9px 12px!important;font-family:inherit!important;font-size:14px!important;line-height:21px!important;color:#1d3555!important;background:#fff!important}\n.pangea-model-input-type{font-size:13px;color:#1d3555;white-space:nowrap}\n.pangea-model-row>button{display:flex;gap:8px;align-items:center;width:auto!important;height:36px!important;min-width:0!important;font-size:12px;color:#1d3555!important;border:0;background:none;white-space:nowrap}\n.pangea-model-row>button>svg{width:15px;height:15px}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header>button{position:absolute;right:28px;top:42.1875px;width:30px!important;height:30px!important;line-height:30px!important;background:var(--pangea-subtle)!important;border-radius:5px!important;padding:6px!important;font-size:0!important}\n[data-pangea-model-settings-overlay] [role=dialog]:has(.pangea-model-create)>header>button:before{content:\"\";display:block;width:18px;height:18px;background:center/18px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='m18 6-12 12M6 6l12 12'/%3E%3C/svg%3E\")}\n.pangea-model-catalog>section>div:first-child>button{display:flex;align-items:center;gap:7px;width:122px;line-height:normal!important;padding:7px 13px!important}\n.pangea-model-catalog>section>div:first-child>button:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='8'/%3E%3Cpath d='m21 21-4.3-4.3'/%3E%3C/svg%3E\")}\n.pangea-model-catalog>section>div:first-child>div>span:first-child{font-size:14px}\n.pangea-model-add{width:98px;height:36px;padding:7px 13px;font-size:12px;line-height:normal}\n.pangea-model-add{display:flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap}\n.pangea-model-add:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='M12 5v14M5 12h14'/%3E%3C/svg%3E\")}\n.pangea-model-row>button{height:31.6px!important;padding:4px 9px;font-size:12px;line-height:21.6px;gap:7px;width:66px!important}\n.pangea-model-row>button>svg{display:none}\n.pangea-model-row>button:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4'/%3E%3C/svg%3E\")}\n.pangea-model-footer>div{gap:10px!important}\n.pangea-model-footer button{padding:7px 13px;line-height:normal;font-weight:400!important;height:36px}\n.pangea-model-footer button:first-child{width:52px;background:transparent;border:1px solid transparent}\n.pangea-model-footer button:last-child{width:98px;display:flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap}\n.pangea-model-footer button:last-child:before{content:\"\";width:15px;height:15px;flex-shrink:0;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='M12 5v14M5 12h14'/%3E%3C/svg%3E\")}\n.pangea-settings-workspace .empty{text-align:center;padding:67px 28px}\n.pangea-settings-workspace .empty .empty-icon{width:52px;height:52px;border:1px solid var(--line);border-radius:14px;display:grid;place-items:center;background:var(--panel);color:var(--muted);margin:0 auto 20px}\n.pangea-settings-workspace .empty .empty-icon svg{width:24px;height:24px}\n.pangea-settings-workspace .empty h2{font-size:20px;line-height:normal}\n.pangea-settings-workspace .empty p{font-size:13px;line-height:1.9;color:var(--muted);max-width:450px;margin:12px auto 21px}\n\n/* The expanded provider editor follows the fixed advanced-settings frame. */\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay{display:block!important;box-sizing:border-box!important;overflow:auto!important;padding:72px 24px 28px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=presentation]{background:#22497335!important;backdrop-filter:blur(2px)!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog{display:flex!important;flex-direction:column!important;box-sizing:border-box!important;width:min(940px,calc(100vw - 48px))!important;height:min(800px,calc(100vh - 100px))!important;max-height:none!important;margin:0 auto!important;overflow:hidden!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#1d3555!important;box-shadow:0 20px 80px #1b477124!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header{position:relative!important;display:block!important;flex:0 0 104px!important;height:104px!important;box-sizing:border-box!important;padding:28px!important;border:0!important;background:#fff!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header strong{font-size:20px!important;font-weight:600!important;line-height:28px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header:after{content:\"内部模型设置 · 本地自定义模型接口\";position:absolute;left:28px;top:63px;color:var(--pangea-muted);font-size:13px;line-height:20px}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;padding:6px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#1d3555!important;font-size:0!important;line-height:30px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>header>button:before{content:\"\";display:block;width:18px;height:18px;background:center/18px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2325292e' stroke-width='1.65' stroke-linecap='round'%3E%3Cpath d='m18 6-12 12M6 6l12 12'/%3E%3C/svg%3E\")}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog>.pangea-model-advanced-content{display:flex!important;flex:1 1 auto!important;flex-direction:column!important;min-height:0!important;overflow:auto!important;box-sizing:border-box!important;padding:5px 28px 0!important;background:#fff!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-provider-summary{display:none!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-provider-edit{display:flex!important;flex:1 1 auto!important;flex-direction:column!important;min-height:0!important;margin:0!important;padding:0!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded{display:grid!important;flex:1 1 auto!important;grid-template-columns:minmax(0,1fr)!important;grid-template-rows:minmax(0,1fr) 83px!important;grid-template-areas:\"details\" \"footer\"!important;align-content:stretch!important;align-items:stretch!important;box-sizing:border-box!important;width:100%!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:#fff!important;color:#1d3555!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_editorHeader{display:none!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_customized{display:block!important;grid-area:details!important;min-width:0!important;min-height:0!important;height:100%!important;margin:0!important;border:0!important;padding:0!important;overflow:hidden!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_customized>.zGbnIq_customizedSummary{display:none!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .dshProviderEditorExpanded>.zGbnIq_customized>.zGbnIq_customizedBody{display:grid!important;grid-template-columns:minmax(0,1fr) minmax(0,1fr)!important;grid-template-rows:auto auto auto minmax(0,1fr)!important;grid-template-areas:\"provider-id name\" \"endpoint protocol\" \"credential credential\" \"catalog catalog\"!important;align-content:stretch!important;align-items:start!important;column-gap:18px!important;row-gap:18px!important;box-sizing:border-box!important;width:100%!important;height:100%!important;min-height:0!important;padding:0!important;overflow:auto!important}\n.pangea-model-advanced-field{display:flex!important;min-width:0!important;flex-direction:column!important;gap:8px!important;color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-advanced-provider-id{grid-area:provider-id!important}\n.pangea-model-advanced-name{grid-area:name!important}\n.pangea-model-advanced-endpoint{grid-area:endpoint!important}\n.pangea-model-advanced-protocol{grid-area:protocol!important}\n.pangea-model-advanced-field>span{color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-advanced-field>input,.pangea-model-advanced-field>select{width:100%!important;height:41px!important;min-height:41px!important;box-sizing:border-box!important;padding:9px 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#1d3555!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:21px!important}\n.pangea-model-advanced-field>select{max-width:none!important}\n.pangea-model-advanced-field>input[readonly]{background:#f7f8f6!important;color:#4d5358!important}\n.pangea-model-advanced-field>small,.dshProviderEditorExpanded>.zGbnIq_field>small{margin:0!important;color:var(--pangea-muted)!important;font-size:12px!important;font-weight:400!important;line-height:19px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field{grid-area:credential!important;min-width:0!important;gap:8px!important;color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field>span{color:#1d3555!important;font-size:13px!important;line-height:17px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field input{width:100%!important;height:41px!important;min-height:41px!important;box-sizing:border-box!important;padding:9px 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#1d3555!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:21px!important}\n[data-pangea-model-settings-overlay].pangea-model-advanced-overlay .pangea-model-credential-field .pangea-model-key-status{display:none!important}\n.pangea-model-advanced-catalog{grid-area:catalog!important;display:flex!important;min-width:0!important;min-height:0!important;flex-direction:column!important;gap:0!important;margin:0!important;padding:18px 0 0!important;border:0!important;border-top:1px solid var(--pangea-line)!important;color:#1d3555!important}\n.pangea-model-advanced-list-head{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px;margin-bottom:15px}\n.pangea-model-advanced-list-head:has(.pangea-model-list-actions-menu){margin-bottom:96px}\n.pangea-model-advanced-list-title{display:flex;min-width:0;flex-direction:column;gap:2px}\n.pangea-model-advanced-list-title>span:first-child{color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:19px!important}\n.pangea-model-advanced-list-title>span:nth-child(2){display:none!important}\n.pangea-model-advanced-note{flex:none;margin:12px 0 0!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:20px!important}\n.pangea-model-query-trigger,.pangea-model-add-row{display:flex!important;height:36px!important;min-height:36px!important;align-items:center!important;justify-content:center!important;gap:7px!important;box-sizing:border-box!important;padding:7px 13px!important;border:1px solid var(--pangea-line)!important;border-radius:9px!important;background:#fff!important;color:#1d3555!important;font:inherit!important;font-size:12px!important;line-height:normal!important;white-space:nowrap!important;cursor:pointer}\n.pangea-model-query-trigger:hover:not(:disabled),.pangea-model-add-row:hover:not(:disabled){background:#f7f8f6!important}\n.pangea-model-query-trigger svg,.pangea-model-add-row svg{flex:none}\n.pangea-model-add-row{border-color:transparent!important}\n.pangea-model-list-actions{position:absolute;top:2px;left:72px;display:grid;grid-template-columns:minmax(32px,auto);grid-template-rows:36px auto;min-width:32px;align-self:start;justify-items:start}\n.pangea-model-list-actions-trigger{display:grid!important;width:32px!important;height:32px!important;place-items:center!important;padding:0!important;border:0!important;border-radius:5px!important;background:transparent!important;color:var(--pangea-muted)!important;opacity:0;cursor:pointer}\n.pangea-model-list-actions:hover .pangea-model-list-actions-trigger,.pangea-model-list-actions-trigger:focus-visible{opacity:1}\n.pangea-model-list-actions-trigger:focus-visible,.pangea-model-list-actions-menu button:focus-visible{outline:2px solid var(--pangea-blue)!important;outline-offset:2px!important}\n.pangea-model-list-actions-menu{position:relative;z-index:2;grid-column:1;grid-row:2;display:grid;min-width:210px;gap:2px;padding:5px;border:1px solid var(--pangea-line);border-radius:10px;background:#fff;box-shadow:0 8px 22px #174b7720}\n.pangea-model-list-actions-menu button{display:flex;min-height:34px;align-items:center;padding:6px 10px;border:0;border-radius:4px;background:transparent;color:#1d3555;text-align:left;font:inherit;font-size:12px;cursor:pointer}\n.pangea-model-list-actions-menu button:hover:not(:disabled){background:var(--pangea-subtle)}\n.pangea-model-advanced-catalog>.dshModelCatalogSearch{height:36px;margin:0 0 12px}\n.pangea-model-advanced-catalog .pangea-model-table-head{flex:none}\n.pangea-model-advanced-catalog .pangea-model-entry{flex:none}\n.dshProviderEditorExpanded .pangea-model-advanced-footer{grid-area:footer!important;position:static!important;bottom:auto!important;align-self:stretch!important;box-sizing:border-box!important;width:100%!important;height:83px!important;margin:0!important;padding:18px 0 28px!important;border:0!important;border-top:1px solid var(--pangea-line)!important;background:#fff!important;box-shadow:none!important}\n.dshProviderEditorExpanded .pangea-model-advanced-footer:before{display:none!important}\n.dshProviderEditorExpanded .pangea-model-advanced-footer .zGbnIq_editorActions{display:flex!important;gap:10px!important;margin-left:auto!important}\n.dshProviderEditorExpanded .pangea-model-advanced-footer .zGbnIq_editorActions button{min-width:74px!important;height:36px!important;border-radius:9px!important;font-family:inherit!important;font-size:12px!important}\n@media (hover:none){.pangea-model-list-actions-trigger{opacity:1}}\n@media (max-height:820px){[data-pangea-model-settings-overlay].pangea-model-advanced-overlay>[role=dialog].pangea-model-advanced-dialog{height:calc(100vh - 100px)!important}.pangea-model-advanced-content{overflow:auto!important}}\n\n/* Per-model capacity editor: native draft controls in the approved product layout. */\n[role=\"dialog\"].pangea-model-capacity-modal{position:fixed!important;left:50%!important;top:72px!important;transform:translateX(-50%)!important;margin:0!important;padding:0!important;width:min(940px,calc(100vw - 48px))!important;height:465px!important;max-width:none!important;max-height:none!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;overflow:visible!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#1d3555!important;box-shadow:0 20px 80px #1b477124!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]{display:flex!important;flex:1 1 auto!important;min-height:0!important;flex-direction:column!important;width:100%!important;max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]{position:relative!important;display:block!important;flex:0 0 88px!important;height:88px!important;box-sizing:border-box!important;padding:28px 28px 0!important;border:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-capacity-modal h2{margin:0!important;color:#1d3555!important;font-size:20px!important;font-weight:600!important;line-height:28px!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]:after{content:\"内部模型设置 · 本地自定义模型接口\";display:block;margin-top:9px;color:var(--pangea-muted);font-size:13px;line-height:20px}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;min-width:30px!important;padding:7px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#1d3555!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_header\"]>button svg{width:16px!important;height:16px!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_content\"]>div[class*=\"_body\"]{display:block!important;flex:1 1 auto!important;min-height:0!important;box-sizing:border-box!important;margin:0!important;overflow:visible!important;padding:19.390625px 28px 0!important;background:transparent!important}\n.pangea-model-capacity-dialog{position:relative;width:100%;height:100%;box-sizing:border-box;color:#1d3555;font-size:13px;line-height:1.7}\n.pangea-model-capacity-heading{display:flex;align-items:flex-start;justify-content:space-between;height:48px}\n.pangea-model-capacity-heading>div{display:flex;flex-direction:column;gap:4px;min-width:0}\n.pangea-model-capacity-heading strong{color:#1d3555;font-size:16px;font-weight:600;line-height:22px}\n.pangea-model-capacity-heading>div>span{color:var(--pangea-muted);font:12px/18px Consolas,\"Courier New\",monospace}\n.pangea-model-capacity-badge{margin-top:8px;padding:3px 8px;border-radius:4px;background:var(--pangea-subtle);color:var(--pangea-muted);font-size:12px;line-height:18px;white-space:nowrap}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]{position:relative;display:grid!important;grid-template-columns:minmax(0,1fr) minmax(0,1fr)!important;grid-template-areas:\"context max\" \"image image\"!important;align-items:start!important;column-gap:20px!important;row-gap:37px!important;margin:14.390625px 0 0!important;padding:0!important;border:0!important}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]:before{position:absolute;top:111.25px;right:0;left:0;height:1px;background:var(--pangea-line);content:\"\"}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]>label[class*=\"_modelField\"]:has(input[aria-label^=\"上下文窗口\"]){grid-area:context!important}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]>label[class*=\"_modelField\"]:has(input[aria-label^=\"最大输出\"]){grid-area:max!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"]{display:flex!important;min-width:0!important;flex-direction:column!important;gap:8px!important;color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"] .zGbnIq_modelFieldLabel{color:#1d3555!important;font-size:13px!important;font-weight:600!important;line-height:17px!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"] input{width:100%!important;height:41px!important;min-height:41px!important;box-sizing:border-box!important;padding:9px 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important;color:#1d3555!important;font-family:inherit!important;font-size:14px!important;font-weight:400!important;line-height:21px!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"] input:focus{border-color:var(--pangea-blue)!important;box-shadow:0 0 0 2px #0079f822!important;outline:0!important}\n.pangea-model-capacity-dialog label[class*=\"_modelField\"]:has(input[aria-label^=\"上下文窗口\"]):after{content:\"支持正整数或 K / M 后缀。\";color:var(--pangea-muted);font-size:12px;font-weight:400;line-height:19.25px}\n.pangea-model-capacity-dialog>div[class*=\"_modelAdvanced\"]>label.dshModelModalityToggle{grid-area:image!important;display:flex!important;align-items:flex-start!important;gap:9px!important;min-height:60px!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;color:#1d3555!important;line-height:23.4px!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle input{align-self:flex-start;width:15px!important;height:15px!important;min-width:15px!important;min-height:15px!important;margin:4px 0 0!important;accent-color:var(--pangea-red,#b62836)!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle .dshModelModalityCopy{display:flex!important;flex-direction:column!important;gap:11px!important;color:#1d3555!important;font-size:13px!important;line-height:23.4px!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle .dshModelModalityTitle{color:#1d3555!important;font-size:13px!important;font-weight:400!important;line-height:23.4px!important}\n.pangea-model-capacity-dialog label.dshModelModalityToggle .dshModelModalityHint{margin-left:-24px!important;color:var(--pangea-muted)!important;font-size:12px!important;font-weight:400!important;line-height:23.4px!important}\n.pangea-model-row{position:relative}\n.pangea-model-row>button:not(.pangea-model-remove){justify-self:end}\n.pangea-model-row>button.pangea-model-remove{position:absolute!important;top:13px!important;right:84px!important;display:grid!important;width:28px!important;height:28px!important;min-width:28px!important;place-items:center!important;padding:6px!important;border:1px solid var(--pangea-line)!important;border-radius:5px!important;background:#fff!important;color:var(--pangea-muted)!important;opacity:0;pointer-events:none;transition:opacity .12s ease}\n.pangea-model-row:hover>button.pangea-model-remove,.pangea-model-row:focus-within>button.pangea-model-remove{opacity:1;pointer-events:auto}\n.pangea-model-row>button.pangea-model-remove:focus-visible{outline:2px solid var(--pangea-blue)!important;outline-offset:2px}\n.pangea-model-row>button.pangea-model-remove svg{width:15px;height:15px}\n.pangea-capacity-error{position:absolute;right:0;bottom:2px;left:0;margin:0;color:#ad4649;font-size:12px;line-height:16px}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_footer\"]{position:relative!important;display:flex!important;flex:0 0 85px!important;align-items:flex-end!important;justify-content:flex-end!important;box-sizing:border-box!important;margin:0 28px!important;padding:18px 0 28px!important;border-top:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-capacity-modal>div[class*=\"_footer\"]:before{position:absolute;top:2px;right:0;left:0;height:1px;background:var(--pangea-line);content:\"\"}\n[role=\"dialog\"].pangea-model-capacity-modal .pangea-capacity-done{display:flex!important;width:74px!important;height:36px!important;align-items:center!important;justify-content:center!important;gap:7px!important;box-sizing:border-box!important;padding:7px 12px!important;border:1px solid var(--pangea-blue)!important;border-radius:9px!important;background:var(--pangea-blue)!important;color:#fff!important;font-family:inherit!important;font-size:12px!important;font-weight:400!important;line-height:20px!important;white-space:nowrap!important}\n[role=\"dialog\"].pangea-model-capacity-modal .pangea-capacity-done:before{width:15px;height:15px;flex:none;background:center/15px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 12 4 4L19 6'/%3E%3C/svg%3E\");content:\"\"}\n\n/* Model discovery states stay attached to the current provider draft. */\n.pangea-model-candidate-toolbar{display:grid;gap:8px;margin-bottom:8px}\n.pangea-model-candidate-count{color:var(--pangea-muted);font-size:12px;text-align:right}\n.pangea-model-candidate-status{flex:none;border:1px solid var(--pangea-line);border-radius:4px;padding:1px 6px;color:var(--pangea-muted);font-size:12px;line-height:18px}\n.pangea-model-query-state-dialog{position:fixed!important;left:50%!important;top:72px!important;transform:translateX(-50%)!important;margin:0!important;padding:0!important;width:min(940px,calc(100vw - 48px))!important;height:540px!important;max-width:none!important;max-height:calc(100vh - 96px)!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;overflow:visible!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#1d3555!important;box-shadow:0 20px 80px #1b477124!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]{position:relative!important;display:flex!important;flex:1 1 auto!important;min-height:0!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;width:100%!important;max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;background:transparent!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]{position:relative!important;display:block!important;flex:0 0 88px!important;height:88px!important;box-sizing:border-box!important;padding:28px 28px 0!important;border:0!important;background:transparent!important}\n.pangea-model-query-state-dialog h2{margin:0!important;color:#1d3555!important;font-size:20px!important;font-weight:600!important;line-height:28px!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>p[class*=\"_description\"]{position:absolute!important;top:63px!important;left:28px!important;width:auto!important;height:23.4px!important;box-sizing:border-box!important;margin:0!important;padding:0!important;color:var(--pangea-muted)!important;font-size:13px!important;line-height:23.4px!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;min-width:30px!important;padding:7px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#1d3555!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button svg{width:16px!important;height:16px!important}\n.pangea-model-query-state-dialog>div[class*=\"_content\"]>div[class*=\"_body\"]{display:block!important;flex:1 1 auto!important;min-height:0!important;box-sizing:border-box!important;margin:0!important;overflow:visible!important;padding:0 28px!important;background:transparent!important}\n.pangea-model-query-state-dialog> :is(div,footer)[class*=\"_footer\"]{display:flex!important;flex:0 0 84px!important;align-items:center!important;justify-content:flex-end!important;gap:10px!important;box-sizing:border-box!important;margin:0 28px!important;padding:19px 0 28px!important;border-top:1px solid var(--pangea-line)!important;background:transparent!important}\n.pangea-model-query-empty{display:flex;height:100%;min-height:0;box-sizing:border-box;flex-direction:column;align-items:center;justify-content:center;padding:0 28px;color:#1d3555;text-align:center;font-size:13px;line-height:1.9}\n.pangea-model-query-empty-icon{display:grid;width:52px;height:52px;flex:none;place-items:center;margin:0 auto 20px;border:1px solid var(--pangea-line);border-radius:14px;background:#fff;color:var(--pangea-muted)}\n.pangea-model-query-empty-icon svg{width:24px;height:24px}\n.pangea-model-query-empty>strong{color:#1d3555;font-size:20px;font-weight:600;line-height:30px}\n.pangea-model-query-empty>p{max-width:450px;margin:8px auto 0;color:var(--pangea-muted);font-size:13px;line-height:24px}\n.pangea-model-query-empty-actions{display:flex;justify-content:center;margin-top:20px}\n.pangea-model-query-empty-actions svg{width:15px;height:15px;flex:none}\n.pangea-model-query-error{display:grid;gap:14px;color:#1d3555;font-size:13px;line-height:1.7}\n.pangea-model-query-error>strong{font-size:16px;font-weight:600;line-height:24px}\n.pangea-model-query-error>p{margin:0;color:var(--pangea-muted)}\n.pangea-model-query-error[role=alert]>p:first-of-type{color:#ad4649}\n.pangea-model-query-error dl{display:grid;grid-template-columns:88px minmax(0,1fr);gap:8px 12px;margin:0;padding:12px;background:#f7f8f7;border-radius:8px;font-size:12px}\n.pangea-model-query-error dt{color:var(--pangea-muted)}\n.pangea-model-query-error dd{min-width:0;margin:0;overflow-wrap:anywhere;color:#1d3555;font-family:Consolas,\"Courier New\",monospace}\n.pangea-model-query-state-dialog:has(.pangea-model-query-error){height:412px!important}\n.pangea-model-query-error{display:grid;height:100%;grid-template-rows:80px 44px 36px;row-gap:18px;box-sizing:border-box;padding:20px 0 22px;color:#1d3555;font-size:13px;line-height:1.8}\n.pangea-model-query-error-notice{display:flex;align-items:flex-start;gap:10px;box-sizing:border-box;height:80px;padding:15px 17px;border-radius:10px;background:#fbf4e6;color:#926316}\n.pangea-model-query-error-notice>svg{width:16px;height:16px;flex:none;margin-top:2px}\n.pangea-model-query-error-copy{min-width:0}\n.pangea-model-query-error-copy>strong{font-size:13px;font-weight:600;line-height:22px}\n.pangea-model-query-error-copy>p{margin:4px 0 0;color:var(--pangea-muted);font-size:12px;line-height:22px}\n.pangea-model-query-error-url{display:flex;align-items:center;min-width:0;height:44px;box-sizing:border-box;overflow:hidden;padding:11px 13px;border:1px solid var(--pangea-line);border-radius:9px;background:var(--pangea-subtle);color:#1d3555;font-family:Consolas,\"Courier New\",monospace;font-size:12px;line-height:20px;text-overflow:ellipsis;white-space:nowrap}\n.pangea-model-query-actions{display:flex;flex-wrap:wrap;gap:8px}\n.pangea-model-query-error .pangea-model-query-actions{gap:12px;margin-top:2px}\n.pangea-model-query-error .pangea-model-query-primary,.pangea-model-query-error .pangea-model-query-secondary{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;box-sizing:border-box;border:1px solid var(--pangea-line);border-radius:9px;padding:7px 13px;background:#fff;color:#1d3555;font:inherit;font-size:12px;line-height:20px;cursor:pointer}\n.pangea-model-query-error .pangea-model-query-primary:hover,.pangea-model-query-error .pangea-model-query-secondary:hover{background:var(--pangea-subtle)}\n.pangea-model-query-error .pangea-model-query-primary svg,.pangea-model-query-error .pangea-model-query-secondary svg{width:15px;height:15px;flex:none}\n.pangea-model-query-primary,.pangea-model-query-secondary{min-height:36px;border:1px solid var(--pangea-blue);border-radius:9px;padding:7px 13px;font:inherit;font-size:12px;cursor:pointer}\n.pangea-model-query-primary{display:flex;align-items:center;justify-content:center;gap:7px;background:var(--pangea-blue);color:#fff}\n.pangea-model-query-secondary{border-color:transparent;background:transparent;color:#1d3555}\n.pangea-model-query-primary:focus-visible,.pangea-model-query-secondary:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n\n/* Model discovery is a single, full-width picker over the settings page. */\nbody:has([role=\"dialog\"].pangea-model-candidate-dialog) [data-pangea-model-settings-overlay]>[role=\"presentation\"]{background:transparent!important;backdrop-filter:none!important}\nbody:has([role=\"dialog\"].pangea-model-candidate-dialog) [data-pangea-model-settings-overlay]{place-items:start center!important;padding:72px 24px 28px!important;overflow:auto}\nbody:has([role=\"dialog\"].pangea-model-candidate-dialog) [data-pangea-model-settings-overlay]>[role=\"dialog\"]{visibility:hidden!important;pointer-events:none!important}\n/* Empty and failed discovery states use the same page-level modal hierarchy. */\nbody:has([role=\"dialog\"].pangea-model-query-state-dialog) [data-pangea-model-settings-overlay]>[role=\"presentation\"]{background:transparent!important;backdrop-filter:none!important}\nbody:has([role=\"dialog\"].pangea-model-query-state-dialog) [data-pangea-model-settings-overlay]{place-items:start center!important;padding:72px 24px 28px!important;overflow:auto}\nbody:has([role=\"dialog\"].pangea-model-query-state-dialog) [data-pangea-model-settings-overlay]>[role=\"dialog\"]{visibility:hidden!important;pointer-events:none!important}\n[role=\"dialog\"].pangea-model-candidate-dialog{position:fixed!important;left:50%!important;top:72px!important;transform:translateX(-50%)!important;margin:0!important;padding:0!important;width:min(940px,calc(100vw - 48px))!important;height:550px!important;max-width:none!important;max-height:calc(100vh - 96px)!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;overflow:visible!important;border:1px solid var(--pangea-line)!important;border-radius:18px!important;background:#fff!important;color:#1d3555!important;box-shadow:0 20px 80px #1b477124!important;font-family:var(--pangea-font)!important;font-synthesis:none}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]{position:relative!important;display:flex!important;flex:1 1 auto!important;min-height:0!important;flex-direction:column!important;justify-content:flex-start!important;gap:0!important;width:100%!important;max-height:none!important;overflow:visible!important;border:0!important;border-radius:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]{position:relative!important;display:block!important;flex:0 0 88px!important;height:88px!important;box-sizing:border-box!important;padding:28px 28px 0!important;border:0!important;background:transparent!important}\n[role=\"dialog\"].pangea-model-candidate-dialog h2{margin:0!important;color:#1d3555!important;font-size:20px!important;font-weight:600!important;line-height:28px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>p[class*=\"_description\"]{position:absolute!important;top:63px!important;left:28px!important;width:auto!important;height:23.4px!important;box-sizing:border-box!important;margin:0!important;padding:0!important;color:var(--pangea-muted)!important;font-size:13px!important;line-height:23.4px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button{position:absolute!important;right:28px!important;top:42px!important;width:30px!important;height:30px!important;min-width:30px!important;padding:7px!important;border:0!important;border-radius:5px!important;background:var(--pangea-subtle)!important;color:#1d3555!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_header\"]>button svg{width:16px!important;height:16px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog>div[class*=\"_content\"]>div[class*=\"_body\"]{display:block!important;flex:1 1 auto!important;min-height:0!important;box-sizing:border-box!important;margin:0!important;overflow:visible!important;padding:19px 28px 0!important;background:transparent!important}\n.pangea-model-candidate-toolbar{display:grid!important;gap:10px!important;margin:0 0 16px!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearch{display:flex!important;width:100%!important;height:41px!important;align-items:center!important;gap:0!important;box-sizing:border-box!important;padding:0 12px!important;border:1px solid #dce0dd!important;border-radius:9px!important;background:#fff!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearchIcon{display:none!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearch input{width:100%!important;height:100%!important;padding:0!important;border:0!important;background:transparent!important;color:#1d3555!important;font-family:inherit!important;font-size:13px!important;outline:0!important}\n.pangea-model-candidate-toolbar .dshModelCatalogSearch input::placeholder{color:#777e84!important;opacity:1!important}\n.pangea-model-candidate-count{color:var(--pangea-muted)!important;font-size:12px!important;line-height:18px!important;text-align:right!important}\n.pangea-model-candidate-table-head,.pangea-model-candidate-item{display:grid!important;grid-template-columns:156px minmax(0,1fr) 265px!important;align-items:center!important;gap:12px!important}\n.pangea-model-candidate-table-head{height:50px!important;box-sizing:border-box!important;padding:0 12px!important;border-radius:10px 7px 0 0!important;background:var(--pangea-subtle)!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:18px!important}\n.pangea-model-candidate-table-head>span:first-child{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:6px!important}\n.pangea-model-candidate-select-all{display:inline-flex!important;align-items:center;flex-shrink:0;white-space:nowrap;min-height:28px;padding:4px 6px;color:var(--pangea-link);background:transparent;border-radius:4px}\n.pangea-model-candidate-select-all:hover{background:#edf3f8}\n.pangea-model-candidate-select-all:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n.pangea-model-candidate-list{max-height:216px!important;margin:0!important;padding:0!important;overflow:auto!important;list-style:none!important}\n.pangea-model-candidate-row{height:53px!important;box-sizing:border-box!important;border-bottom:1px solid var(--pangea-line)!important;border-radius:0!important}\n.pangea-model-candidate-item{height:100%!important;padding:0 12px!important;cursor:pointer!important}\n.pangea-model-candidate-checkbox{width:15px!important;height:15px!important;margin:0 0 0 1px!important;accent-color:#bd2536!important}\n.pangea-model-candidate-id{overflow-wrap:anywhere!important;color:#1d3555!important;font-family:Consolas,\"Courier New\",monospace!important;font-size:13px!important}\n.pangea-model-candidate-status{justify-self:start!important;border:0!important;border-radius:4px!important;padding:2px 7px!important;background:var(--pangea-subtle)!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:18px!important}\n.pangea-model-candidate-status.is-existing{grid-column:3!important}\n.pangea-model-candidate-status.is-new{grid-column:3!important;background:#edf3f8!important;color:var(--pangea-link)!important}\n.pangea-model-candidate-note{margin:17px 0 0!important;color:var(--pangea-muted)!important;font-size:12px!important;line-height:20px!important}\n[role=\"dialog\"].pangea-model-candidate-dialog> :is(div,footer)[class*=\"_footer\"]{display:grid!important;flex:0 0 84px!important;grid-template-columns:minmax(0,1fr) auto auto!important;align-items:center!important;gap:10px!important;box-sizing:border-box!important;margin:0 28px!important;padding:19px 0 28px!important;border-top:1px solid var(--pangea-line)!important;background:transparent!important}\n.pangea-model-candidate-selected{color:var(--pangea-muted)!important;font-size:12px!important;line-height:20px!important}\n.pangea-model-candidate-cancel,.pangea-model-candidate-apply{height:36px!important;min-height:36px!important;box-sizing:border-box!important;border-radius:9px!important;padding:7px 13px!important;font-family:inherit!important;font-size:12px!important;line-height:20px!important}\n.pangea-model-candidate-cancel{border-color:transparent!important;background:transparent!important;color:#1d3555!important}\n.pangea-model-candidate-apply{border-color:var(--pangea-blue)!important;background:var(--pangea-blue)!important;color:#fff!important}\n.pangea-model-candidate-apply:before{content:\"\";display:inline-block;width:14px;height:14px;margin-right:8px;vertical-align:-2px;background:center/14px no-repeat url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m5 12 4 4L19 6'/%3E%3C/svg%3E\")}\n@media(max-height:680px){[role=\"dialog\"].pangea-model-candidate-dialog{height:calc(100vh - 96px)!important}}\n\n/* All assistant content belongs to the PANGEA panel, never the DSH conversation DOM. */\n[data-pangea-task-panel] {\n  container: task-assistant / inline-size;\n  padding: var(--pangea-gutter); overflow:auto; min-width:0; overflow-wrap:anywhere;\n  font:14px/1.6 var(--pangea-font); color:var(--pangea-ink)\n}\n[data-pangea-task-panel] :is(button,select) {\n  display:inline-flex; gap:7px; align-items:center; justify-content:center; cursor:pointer; font:inherit; font-weight:520;\n  padding:7px 13px; border:1px solid var(--pangea-control-border); border-radius:9px;\n  max-width:100%; background:white; color:var(--pangea-ink)\n}\n[data-pangea-task-panel] :is(button,select):disabled { cursor:not-allowed; opacity:.55 }\n[data-pangea-task-panel] :is(button,select):not(:disabled):hover { border-color:var(--pangea-blue) }\n[data-pangea-task-panel] :is([data-pangea-discussion-open],[data-pangea-assistant-new]) {\n  background:var(--pangea-blue); color:white; border-color:var(--pangea-blue)\n}\n[data-pangea-task-panel] :is([data-pangea-discussion-open],[data-pangea-assistant-new]):hover {background:var(--pangea-blue-hover)}\n[data-pangea-task-panel] :is(h1,h2,h3,p) { margin:0 }\n[data-pangea-task-panel] h1 { font-size:clamp(22px,2.7cqw,28px) }\n[data-pangea-task-panel] :is([data-pangea-assistant-page-title-row],[data-pangea-assistant-task-tabs],\n  [data-pangea-assistant-discussion-top],[data-pangea-assistant-process-head],[data-pangea-assistant-conversations],\n  [data-pangea-assistant-process-footer],[data-pangea-assistant-card],[data-pangea-assistant-discussion-controls],\n  [data-pangea-assistant-actions],[data-pangea-assistant-context-links],[data-pangea-assistant-discussion-callout]) {\n  display:flex; flex-wrap:wrap; gap:10px; align-items:center; justify-content:space-between\n}\n[data-pangea-task-panel] [data-pangea-assistant-task-tabs] {\n  margin-top:18px; justify-content:start; background:#e6ebf4; border-radius:12px; gap:3px; padding:4px; width:fit-content\n}\n[data-pangea-assistant-task-tabs] button { border:0; color:var(--pangea-muted); background:none; padding:6px 14px }\n[data-pangea-assistant-task-tabs] button:hover { background:#ffffff75 }\n[data-pangea-assistant-task-tabs] button[aria-current=\"page\"] { color:var(--pangea-blue); background:white; box-shadow:0 1px 4px #1d396521 }\n[data-pangea-task-panel] :is([data-pangea-assistant-head],[data-pangea-assistant-process]) {\n  display:grid; grid-template-columns:minmax(0,1fr); gap:15px; border-radius:17px; background:white; margin-block:18px;\n  padding:clamp(17px,2.4cqw,27px); border:1px solid var(--pangea-hairline); box-shadow:var(--pangea-card-shadow)\n}\n[data-pangea-task-panel] [data-pangea-assistant-head]:not([data-conversation-kind=\"assistant\"]) {\n  grid-template-columns: minmax(0,.9fr) minmax(0,1.1fr); align-items:start; column-gap:24px\n}\n[data-pangea-assistant-title], [data-pangea-assistant-conversations] { grid-column:1/-1 }\n[data-pangea-assistant-title], [data-pangea-assistant-process-head] strong { font-size:18px; font-weight:640 }\n[data-pangea-task-panel] [data-pangea-assistant-card] {display:grid; grid-template-columns:auto minmax(0,1fr);gap:14px}\n[data-pangea-assistant-icon] {\n  display:grid; place-items:center; width:46px; height:46px; background:var(--pangea-blue-soft); color:var(--pangea-blue); border-radius:13px\n}\n[data-pangea-assistant-name] {font-size:16px; font-weight:620}\n[data-pangea-task-panel] :is(time,small,[data-pangea-assistant-breadcrumb],[data-pangea-assistant-meta],\n  [data-pangea-assistant-context-heading],[data-pangea-assistant-section-label],[data-pangea-assistant-discussion-status],\n  [data-pangea-assistant-discussion-top] p,[data-pangea-assistant-process-footer]) {color:var(--pangea-muted); font-size:13px}\n[data-pangea-assistant-context-row] { display:grid; grid-template-columns:72px minmax(0,1fr); gap:10px; margin-top:6px }\n[data-pangea-assistant-context-row] > span {color:var(--pangea-muted)}\n[data-pangea-task-panel] [data-pangea-assistant-actions] { margin-top:6px; justify-content:flex-start }\n[data-pangea-task-panel] [data-pangea-assistant-conversations] {\n  border-top:1px solid var(--pangea-line); padding-top:13px; align-items:end; justify-content:start; gap:12px 18px\n}\n[data-pangea-assistant-conversations] > div:first-child { max-width:100% }\n[data-pangea-assistant-conversations] [data-pangea-assistant-meta] { padding-block:8px }\n[data-pangea-assistant-feedback], [data-pangea-assistant-discussion-callout] {\n  padding:12px 15px; border-radius:10px; background:#f0f6ff; color:#3f5573; display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 12px; width:100%\n}\n[data-pangea-assistant-feedback] strong { color:#1b477f }\n[data-pangea-assistant-session-badge] > span { color:var(--pangea-muted); margin-right:8px }\n[data-pangea-task-panel] [data-pangea-assistant-discussion-callout] { justify-content:start; width:auto }\n[data-pangea-task-panel] [data-pangea-assistant-context-toggle] { margin-left:auto; color:var(--pangea-link); border:none; background:none }\n[data-pangea-task-panel] [data-pangea-assistant-right] { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr)); gap:16px; overflow:auto }\n[data-pangea-task-panel] [data-pangea-assistant-right][data-expanded=\"false\"] { display:none }\n[data-pangea-assistant-right] > section { background:#f7f9fc; border-radius:12px; padding:16px }\n[data-pangea-assistant-right] button { margin:8px 8px 0 0 }\n[data-pangea-assistant-process-run] {display:block; margin-top:4px}\n[data-pangea-assistant-process-status] {background:var(--pangea-blue-soft); color:#105dcc; font-weight:570; padding:4px 10px; border-radius:8px}\n[data-pangea-assistant-process-status=completed] {background:#e7f7ef; color:#137347}\n[data-pangea-assistant-process-status=failed] {background:var(--pangea-red-soft); color:var(--pangea-red)}\n[data-pangea-assistant-process-events] {list-style:none; padding:0; margin:0; border-top:1px solid var(--pangea-line)}\n[data-pangea-assistant-process-event] {\n  display:grid; grid-template-columns:10px minmax(0,1fr) auto; align-items:start; gap:14px;\n  border-bottom:1px solid var(--pangea-line); padding:14px 4px; color:#344664\n}\n[data-pangea-assistant-process-event] strong { font-weight:510 }\n[data-pangea-assistant-process-event] :is(time,code) {font-variant-numeric:tabular-nums}\n[data-pangea-assistant-process-event] :is(code,[data-pangea-assistant-process-summary]) { display:block; color:var(--pangea-muted); margin-top:4px }\n[data-pangea-assistant-process-dot] { margin-top:8px; width:7px; height:7px; border-radius:50%; background:#7b9dcf }\n[data-pangea-assistant-process-event]:first-child [data-pangea-assistant-process-dot] { background:var(--pangea-blue); box-shadow:0 0 0 4px var(--pangea-blue-soft) }\n[data-pangea-assistant-process-raw] { min-width:0; overflow:auto }\n[data-pangea-assistant-process-raw] summary { color:var(--pangea-link); cursor:pointer; font-weight:540 }\n[data-pangea-assistant-process-output] {\n  white-space:pre-wrap; font:13px/1.7 ui-monospace,monospace; color:#214463; margin-top:14px;\n  padding:16px; background:#f4f8fd; border:1px solid #d9e6f1; border-radius:13px; max-height:55vh; overflow:auto;\n  overscroll-behavior:contain; scrollbar-gutter:stable; overflow-wrap:anywhere\n}\n@container task-assistant (max-width: 710px) {\n  [data-pangea-task-panel] [data-pangea-assistant-head]:not([data-conversation-kind=\"assistant\"]) { grid-template-columns:minmax(0,1fr) }\n  [data-pangea-task-panel] [data-pangea-assistant-task-tabs] button {padding-inline:8px}\n  [data-pangea-assistant-process-event] { grid-template-columns:10px minmax(0,1fr); gap:5px 8px }\n  [data-pangea-assistant-process-event] time { grid-column:2 }\n}\n[data-pangea-task-panel] [role=\"alert\"] { color:var(--pangea-red) }\n\n/* Workbench UI v1: shared values for the shell and every feature plugin. */\n[data-pangea-shell],.pangea-ui,.pangea-companion,.pangea-asset-root{font-family:var(--pangea-font,\"Segoe UI\",\"Microsoft YaHei UI\",sans-serif);color:var(--pangea-ink,#20242b);font-size:14px;line-height:1.6;container-type:inline-size}\n.pangea-page-header{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:0 0 12px;min-height:36px;flex-wrap:wrap}\n.pangea-page-heading-row{display:flex;align-items:center;gap:12px;min-width:0;flex:1}\n.pangea-page-header h1,.pangea-ui h1,.pangea-companion h1,.pangea-asset-header h1{font:650 25px/34px var(--pangea-font,\"Segoe UI\",\"Microsoft YaHei UI\",sans-serif);letter-spacing:-.4px;margin:0;overflow-wrap:anywhere;min-width:0}\n.pangea-page-header h1{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n.pangea-page-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}\n.pangea-back-button,.pangea-info-button{background:transparent;border:1px solid transparent;color:var(--pangea-muted,#626b78);min-height:36px;border-radius:10px;padding:6px 10px;font:14px/22px var(--pangea-font);cursor:pointer}\n.pangea-back-button{font-size:22px;min-width:36px;padding:4px}\n.pangea-info-button:hover,.pangea-back-button:hover{background:#eef0f4;color:var(--pangea-ink)}\n.pangea-page-tabs{display:flex;gap:2px;width:fit-content;max-width:100%;overflow:auto;background:#e6e8ee;border-radius:12px;margin-bottom:16px;padding:3px;box-sizing:border-box;scrollbar-width:thin}\n.pangea-page-tabs button{border:0;border-radius:9px;background:transparent;flex-shrink:0;padding:5px 13px;min-height:31px;color:var(--pangea-muted);font:inherit;font-size:13px;cursor:pointer}\n.pangea-page-tabs button:hover:not(:disabled){background:#ffffff69}\n.pangea-page-tabs button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:-2px}\n.pangea-page-tabs button[aria-current=page]{background:#fff;color:var(--pangea-ink);font-weight:600;box-shadow:0 1px 3px #14234221,0 0 0 1px #1922350d}\n.pangea-page-tabs button span{margin-left:8px}\n.pangea-ui .task-tabs,.b03-overview-nav{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin}\n.pangea-ui .task-tabs button,.b03-overview-nav button{flex-shrink:0}\n.pangea-ui .btn,.pangea-ui input,.pangea-ui select{font-family:inherit;font-size:14px;line-height:22px}\n.pangea-ui .btn.primary:not(.danger){color:#fff;background:var(--pangea-blue);border-color:var(--pangea-blue)}\n.pangea-ui .btn.primary:not(.danger):hover:not(:disabled){background:var(--pangea-blue-hover)}\n.pangea-ui .tiny,.pangea-ui .badge,.pangea-ui .eyebrow,.pangea-ui .run-foot{font-size:12px;letter-spacing:0}\n.pangea-ui p,.pangea-companion p{line-height:1.7}\n.pangea-companion td,.pangea-asset-root td{font-size:14px;line-height:1.6}\n.pangea-ui button:focus-visible,.pangea-companion button:focus-visible,.pangea-asset-root button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:3px}\n.pangea-status{display:inline-flex;font-size:12px;line-height:18px;padding:3px 8px;border-radius:4px;background:#edf0f4;color:var(--pangea-muted)}\n.pangea-status-danger,.b03-overview-status-failed{background:#fbeaec;color:#9c2330}\n.pangea-status-warn,.b03-overview-status-attention{background:#fff2db;color:#8c5a12}\n.pangea-status-good,.b03-overview-status-complete{background:#eaf5ee;color:#26744d}\n.b03-overview-status-stopping,.b03-overview-status-unknown{background:#edf0f4;color:#626b78}\n.pangea-info-overlay{position:fixed;inset:0;background:#17212e55;z-index:1300;display:flex;justify-content:flex-end}\n.pangea-info-drawer{width:min(480px,100%);height:100%;overflow:auto;background:var(--pangea-panel,#fff);padding:24px;box-shadow:-8px 0 40px #17212e20;text-align:left}\n.pangea-info-drawer .pangea-page-actions{justify-content:space-between}.pangea-info-drawer h2{font-size:18px}\n.pangea-info-drawer dl{display:grid;grid-template-columns:90px minmax(0,1fr);gap:16px 12px;margin-top:24px;font-size:14px}.pangea-info-drawer dt{color:var(--pangea-muted)}.pangea-info-drawer dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}\n.pangea-run-workspace .run-context-actions{margin:0 0 16px}.pangea-run-workspace .run-execution-details{margin:0 0 24px;border:1px solid var(--pangea-line);border-radius:8px;background:#fff;padding:12px 16px}.pangea-run-workspace .run-execution-details>summary{cursor:pointer;color:var(--pangea-muted)}\n.pangea-run-workspace .run-layout{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:24px}.pangea-run-workspace .run-stages{grid-column:1/-1;display:flex;gap:8px;overflow:auto;align-items:stretch}.pangea-run-workspace .run-stages>.section-head,.pangea-run-workspace .run-stages>.aside-note{display:none}.pangea-run-workspace .run-stages .stage{flex:1;min-width:120px;margin:0;padding:12px;font-size:14px}.pangea-run-workspace .run-stages .stage p{font-size:12px}.pangea-run-workspace .run-aside{min-width:0}.pangea-run-workspace .activity{max-height:none;overflow:visible}.pangea-run-workspace .hero-band .metrics{font-size:14px}.pangea-run-workspace .hero-band .metrics .stat:first-child{display:none}\n/* A stage is a reading surface: one heading, expandable output rows, then context. */\n.pangea-ui.pangea-run-workspace .run-focus{container:run-focus / inline-size}\n.pangea-ui .run-stage-heading{display:flex;align-items:center;gap:14px;padding:20px;background:linear-gradient(115deg,#f8fafc,#fff 70%)}\n.pangea-ui .run-stage-icon{display:grid;place-items:center;flex:0 0 40px;height:40px;border:1px solid #dde5ee;border-radius:10px;background:#edf2f8;color:var(--blue)}\n.pangea-ui .run-stage-icon svg{width:20px;height:20px}\n.pangea-ui .run-stage-copy{min-width:0;flex:1}\n.pangea-ui .run-stage-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}\n.pangea-ui .run-stage-title h2{font-size:18px;line-height:1.5;margin:0}\n.pangea-ui .run-stage-copy .meta{margin:3px 0 0;font-size:12px;color:var(--muted)}\n.pangea-ui .run-stage-progress{flex:0 0 156px;padding-left:20px;border-left:1px solid var(--line)}\n.pangea-ui .run-stage-progress-label{display:flex;align-items:baseline;justify-content:flex-end;gap:5px;white-space:nowrap;font-size:12px;color:var(--muted)}\n.pangea-ui .run-stage-progress-label strong{font-size:24px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums;color:var(--text)}\n.pangea-ui .run-stage-progress .segment{width:100%;margin-top:9px}\n.pangea-ui.pangea-run-workspace .run-focus .tabs-mini{padding:0 20px;gap:22px}\n.pangea-ui.pangea-run-workspace .run-focus .activity{min-height:0;max-height:none;overflow:visible;padding:20px;scrollbar-gutter:auto}\n.pangea-ui .run-insight-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}\n.pangea-ui .run-insight-heading h3{font-size:13px;line-height:1.5;font-weight:600;margin:0;white-space:nowrap}\n.pangea-ui .run-insight-counts{display:flex;gap:8px;flex-wrap:wrap;flex:1;font-size:12px;color:var(--muted)}\n.pangea-ui .run-insight-counts>span{padding:1px 7px;background:#f1f3f6;border-radius:4px}\n.pangea-ui .run-output-list{border:1px solid var(--line);border-radius:8px;overflow:hidden}\n.pangea-ui .run-output-row+.run-output-row{border-top:1px solid var(--line)}\n.pangea-ui .run-output-summary{display:grid;grid-template-columns:32px minmax(0,1fr) auto 16px;align-items:center;gap:12px;padding:14px;list-style:none;cursor:pointer;transition:background .15s}\n.pangea-ui .run-output-summary::-webkit-details-marker,.pangea-ui .run-scope-summary>summary::-webkit-details-marker{display:none}\n.pangea-ui .run-output-summary:hover{background:#f7f9fc}\n.pangea-ui .run-output-summary:focus-visible,.pangea-ui .run-scope-summary>summary:focus-visible{outline:2px solid var(--blue);outline-offset:-3px}\n.pangea-ui .run-output-icon{display:grid;place-items:center;width:32px;height:36px;border-radius:6px;background:#edf2f8;color:var(--blue)}\n.pangea-ui .run-output-icon svg{width:17px;height:17px}\n.pangea-ui .run-output-heading{min-width:0;display:flex;flex-direction:column;gap:3px}\n.pangea-ui .run-output-heading>strong{font-size:14px;font-weight:600;line-height:1.6;overflow-wrap:anywhere}\n.pangea-ui .run-output-meta{font-size:12px;line-height:1.5;color:var(--muted)}\n.pangea-ui .run-disclosure-arrow{display:inline-flex;align-items:center;color:var(--muted);transition:transform .15s}\n.pangea-ui .run-disclosure-arrow svg{width:14px;height:14px}\n.pangea-ui details[open]>.run-output-summary .run-disclosure-arrow,.pangea-ui .run-scope-summary[open]>summary .run-disclosure-arrow{transform:rotate(90deg)}\n.pangea-ui .run-output-row[open]>.run-output-summary{background:#f7f9fc;border-bottom:1px solid var(--line)}\n.pangea-ui .run-output-body{padding:18px 20px;min-width:0}\n.pangea-ui .run-output-provenance{font-size:12px;color:var(--muted);margin:0 0 14px}\n.pangea-ui .run-output-provenance code{font-size:12px;overflow-wrap:anywhere}\n.pangea-ui .run-output-body>.link{margin-bottom:12px}\n.pangea-ui .run-insight-empty{padding:18px;background:#f8f9fb;border:1px dashed var(--line);border-radius:6px;color:var(--muted);font-size:13px}\n.pangea-ui .run-insight-context{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:18px;padding-top:14px;border-top:1px solid var(--line)}\n.pangea-ui .run-scope-summary{min-width:0;max-width:100%}\n.pangea-ui .run-scope-summary>summary{display:flex;align-items:center;gap:8px;list-style:none;cursor:pointer;font-size:12px;color:var(--muted);padding:3px 0}\n.pangea-ui .run-scope-summary>summary>svg{width:15px;height:15px;color:var(--blue)}\n.pangea-ui .run-scope-summary>summary strong{color:var(--text);font-weight:500}\n.pangea-ui .run-scope-summary[open]{flex-basis:100%}\n.pangea-ui .run-scope-units{display:grid;gap:16px;padding:16px 0 6px}\n.pangea-ui .run-scope-units>article{padding-left:14px;border-left:2px solid #dbe5ef}\n.pangea-ui .run-scope-units>article>strong{font-size:13px}\n.pangea-ui .run-no-pending{font-size:12px;color:var(--muted)}\n.pangea-ui.pangea-run-workspace .run-foot{padding:10px 20px;background:#fafbfc;font-size:11px}\n@container run-focus (max-width:560px){.pangea-ui .run-stage-heading{flex-wrap:wrap;gap:12px}.pangea-ui .run-stage-progress{flex-basis:100%;border-left:0;padding:12px 0 0;border-top:1px solid var(--line);display:flex;align-items:center;gap:16px}.pangea-ui .run-stage-progress-label strong{font-size:20px}.pangea-ui .run-stage-progress .segment{flex:1;margin:0}.pangea-ui .run-output-summary{grid-template-columns:minmax(0,1fr) auto 14px;gap:8px;padding:12px}.pangea-ui .run-output-icon{display:none}.pangea-ui .run-output-body{padding:16px}.pangea-ui .run-insight-context{gap:8px}.pangea-ui .run-foot{flex-wrap:wrap}}\n.pangea-empty-state{padding:32px;border:1px solid var(--pangea-line);border-radius:10px;background:#fff}.pangea-empty-state h2{font-size:18px}.pangea-empty-state p{color:var(--pangea-muted)}\n@container (max-width:1000px){.pangea-run-workspace .run-layout,.b03-overview-layout{grid-template-columns:minmax(0,1fr)!important}.pangea-run-workspace .run-aside{border:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}.pangea-run-workspace .run-aside>section{margin-top:0!important}}\n@container (max-width:650px){.pangea-page-header h1{font-size:24px!important;line-height:32px!important}.pangea-run-workspace .run-aside{grid-template-columns:minmax(0,1fr)}.pangea-ui .hero-band{flex-direction:column;align-items:stretch}.pangea-page-actions{width:100%}}\n.pangea-case-filters,.pangea-session-filters{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:16px 0}.pangea-case-filters label{display:flex;align-items:center;gap:8px;color:var(--pangea-muted);font-size:12px}.pangea-case-filters select,.pangea-session-filters select,.pangea-session-filters input{min-height:36px;border:1px solid var(--pangea-line);border-radius:6px;background:#fff;padding:6px 10px;font:14px/22px var(--pangea-font);max-width:240px}.pangea-session-filters{padding:0 24px}.pangea-session-filters span{font-size:12px;color:var(--pangea-muted)}\n.pangea-case-paging{display:flex;justify-content:flex-end;gap:16px;align-items:center;margin:16px 0}.pangea-case-review-shell{display:grid;grid-template-columns:260px minmax(0,1fr);gap:24px;align-items:start}.pangea-case-review-list{position:sticky;top:0;max-height:calc(100vh - 190px);overflow:auto;border:1px solid var(--pangea-line);border-radius:10px;background:#fff}.pangea-case-review-list h3{font-size:14px;font-weight:600;margin:0;padding:16px;border-bottom:1px solid var(--pangea-line)}.pangea-case-review-list button{display:block;text-align:left;width:100%;border:0;border-bottom:1px solid var(--pangea-line);background:#fff;padding:12px 16px;color:var(--pangea-muted);overflow-wrap:anywhere}.pangea-case-review-list button span{display:block;color:var(--pangea-ink);margin-top:4px}.pangea-case-review-list button[aria-current=true]{background:var(--pangea-blue-soft);box-shadow:inset 3px 0 var(--pangea-blue)}.pangea-case-review-detail{min-width:0}.pangea-case-review-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;position:sticky;top:0;background:var(--pangea-bg);padding:10px 0 16px;z-index:2}.pangea-case-review-actions button{min-height:36px;background:#fff;border:1px solid var(--pangea-line);border-radius:6px;padding:6px 10px}.pangea-case-review-actions button:disabled{opacity:.5}.pangea-case-review-actions .pangea-status{margin-left:auto}.b05-case-layout{grid-template-columns:minmax(0,1fr) 240px!important}.b05-selected-bar{position:sticky!important;bottom:0;background:#fff!important;border:1px solid var(--pangea-line)!important;box-shadow:0 -4px 20px #17212e0a;z-index:4;padding:14px 18px!important;color:var(--pangea-ink)!important}.b05-selected-bar button{color:var(--pangea-ink)!important;background:#fff!important;border-color:var(--pangea-line)!important}.b05-table-scroll{max-height:none!important}.pangea-review-error{color:#9c2330}.pangea-export-scope-option{display:flex;align-items:center;gap:10px;padding:8px 0}.b05-export-modal fieldset{border:1px solid var(--pangea-line);border-radius:8px;margin:16px 0;padding:12px 16px}\n.pangea-branch-controls{padding:12px 0 16px;border-bottom:1px solid var(--pangea-line)}.pangea-stage-session{border:0;background:transparent;text-align:left;color:var(--pangea-ink);padding:4px 0;font-size:14px}.b04-flow-tabs{max-height:none!important;display:flex!important;flex-direction:column;overflow:visible!important;align-items:stretch!important}.b04-flow-tab{max-width:none!important;text-align:left}.b04-flow-tab[data-flow-parent]{border-left:2px solid var(--pangea-line)}.pangea-diagram-notes{margin:12px 0;padding:12px 16px;border:1px solid var(--pangea-line);border-radius:6px}.pangea-diagram-notes summary{cursor:pointer;color:var(--pangea-muted)}.agent-sessions-dialog{background:#fff!important;color:var(--pangea-ink)!important;font-family:var(--pangea-font)!important}.agent-session-main,.agent-event{font-size:14px!important}.agent-session-meta>summary{cursor:pointer;padding:8px 0}.agent-session-meta dl{font-size:12px}.pangea-reader code{font:12px/20px Consolas,monospace;background:#f1f3f6;padding:2px 4px;border-radius:3px}.pangea-reader pre{font:12px/20px Consolas,monospace;background:#f5f6f8;padding:12px;border-radius:6px}.pangea-reader h2,.pangea-reader h3,.pangea-reader h4{font-size:16px;margin:16px 0 8px}\nsection:fullscreen{background:var(--pangea-bg,#f5f6f8);padding:24px!important;overflow:auto;box-sizing:border-box;width:100vw;height:100vh;max-width:none;margin:0!important;display:flex;flex-direction:column}section:fullscreen [data-scroll-key],section:fullscreen .b04-graph-canvas{height:calc(100vh - 140px)!important;max-height:none!important}.b04-flow-viewport,.b04-flow-body{max-height:none!important}\n@container (max-width:1119px){.pangea-case-review-shell .b05-case-layout{grid-template-columns:minmax(0,1fr)!important}.pangea-case-review-shell .b05-case-layout>aside{border-top:1px solid var(--pangea-line);padding-top:16px}}\n@container (max-width:849px){.pangea-case-review-shell{grid-template-columns:minmax(0,1fr)}.pangea-case-review-list{display:none}.b05-case-layout{grid-template-columns:minmax(0,1fr)!important}.pangea-case-review-actions{position:static}.pangea-case-filters label{flex:1;min-width:200px}.pangea-case-filters select{max-width:100%;flex:1}}\n\nsection:fullscreen .pangea-graph-canvas{height:auto!important;min-height:320px;max-height:none!important;flex:1 0 320px}section:fullscreen>:not(.pangea-graph-canvas):not(.pangea-graph-body){flex-shrink:0}section:fullscreen>.pangea-graph-body{display:flex;flex:1 1 0;min-height:0;min-width:0;flex-wrap:nowrap!important;align-items:stretch!important;gap:12px}section:fullscreen>.pangea-graph-body>.pangea-graph-canvas{height:100%!important;min-height:0;min-width:0;flex:1 1 320px}section:fullscreen>.pangea-graph-body>aside{overflow:auto;min-height:0;max-height:100%;box-sizing:border-box;flex:0 0 240px;margin:0}.pangea-session-filters{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 24px;border-bottom:1px solid var(--pangea-line)}.pangea-session-filters input,.pangea-session-filters select{min-height:36px;border:1px solid var(--pangea-line);border-radius:6px;background:#fff;padding:6px 10px;font:inherit}.agent-sessions-dialog .agent-session-option[aria-pressed=true]{border-color:var(--pangea-blue);background:var(--pangea-blue-soft)}\n\n.pangea-ui [data-variant=primary]{background:var(--pangea-blue);border-color:var(--pangea-blue);color:#fff}\n.pangea-model-candidate-apply{background:var(--pangea-blue)!important;border-color:var(--pangea-blue)!important;color:#fff!important}\n\n.pangea-case-review-actions button:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:3px}\n\n.pangea-content{container-type:inline-size}.b05-detail-label{font-family:var(--pangea-font)!important}.b03-overview-findings th:last-child,.b03-overview-findings td:last-child{white-space:nowrap}\n\n[data-pangea-shell] .pangea-companion{background:var(--pangea-bg)}.pangea-companion .b03-overview-layout{grid-template-columns:minmax(0,1fr) 280px;gap:24px}\n\n/* Results share a heading row, concise metadata, and a separate reading area. */\n.pangea-companion .pangea-section-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 16px}\n.pangea-companion .pangea-section-heading h3{margin:0;font-size:15px;line-height:1.5}\n.pangea-companion .pangea-section-caption{margin-left:auto;color:var(--pangea-muted);font-size:12px}\n.pangea-companion .pangea-section-count{font-size:12px;padding:2px 8px;border-radius:4px;color:var(--pangea-muted);background:#f0f3f6}\n.pangea-companion .pangea-result-status{margin:20px 0 0;padding:0 0 16px;align-items:flex-start;gap:18px}\n.pangea-companion .pangea-result-status>div:first-child{min-width:0;flex:1}\n.pangea-companion .pangea-result-status h2{font-size:18px;line-height:1.5;flex-wrap:wrap}\n.pangea-companion .pangea-result-status p{font-size:13px;margin-top:6px}\n.pangea-companion .pangea-result-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}\n.pangea-companion .pangea-result-execution{margin:0 0 18px;padding:10px 0;border-bottom:1px solid var(--pangea-line);font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-result-execution>summary{cursor:pointer;line-height:22px}\n.pangea-companion .pangea-result-execution[open]{padding-bottom:16px}\n.pangea-companion .pangea-result-execution>summary:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:3px}\n.pangea-companion .pangea-result-summary{padding-bottom:18px}\n.pangea-companion .pangea-result-narrative{margin-top:16px;padding-top:14px;border-top:1px solid var(--pangea-line);font-size:14px;line-height:1.8}\n.pangea-companion .pangea-result-narrative>.pangea-reader:first-child{margin-top:0}\n.pangea-companion .b05-section-head.pangea-detail-head{align-items:flex-start;gap:20px;margin:22px 0 16px}\n.pangea-companion .pangea-detail-head>div:first-child{min-width:0;flex:1}\n.pangea-companion .pangea-detail-head h2.b05-detail-title{font-size:22px;line-height:1.45;font-weight:600;margin:0 0 10px;overflow-wrap:anywhere}\n.pangea-companion .pangea-detail-meta{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-detail-meta code{font:12px/1.6 Consolas,monospace;color:var(--pangea-muted);overflow-wrap:anywhere}\n.pangea-companion .pangea-result-tag{display:inline-flex;align-items:center;padding:2px 8px;border-radius:4px;background:#edf1f5;color:#52677a;font-size:12px;line-height:1.6}\n.pangea-companion .pangea-result-tag[data-tone=warn]{background:#fff3df;color:#8c5a12}\n.pangea-companion .pangea-result-tag[data-tone=danger]{background:#fbeaec;color:#9c2330}\n.pangea-companion .pangea-record-facts{display:flex;flex-wrap:wrap;gap:12px 28px;padding:14px 0;margin:0;border-top:1px solid var(--pangea-line);border-bottom:1px solid var(--pangea-line);font-size:12px}\n.pangea-companion .pangea-record-facts>div{display:flex;gap:10px;min-width:0;max-width:100%}\n.pangea-companion .pangea-record-facts dt{flex-shrink:0;color:var(--pangea-muted)}\n.pangea-companion .pangea-record-facts dd{margin:0;overflow-wrap:anywhere}\n.pangea-companion .b05-detail-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}\n.pangea-companion .pangea-risk-evidence{grid-column:1/-1}\n.pangea-companion .pangea-reading-card>h3{padding-bottom:12px;border-bottom:1px solid var(--pangea-line);margin-bottom:14px}\n.pangea-companion .pangea-reading-card h4{font-size:13px;margin:18px 0 6px}\n.pangea-companion .pangea-reading-fields{display:grid;grid-template-columns:92px minmax(0,1fr);gap:12px 14px;font-size:13px;line-height:1.7;margin:0}\n.pangea-companion .pangea-reading-fields dt{color:var(--pangea-muted)}\n.pangea-companion .pangea-reading-fields dd{margin:0;min-width:0;overflow-wrap:anywhere;white-space:pre-wrap}\n.pangea-companion .pangea-case-goal{display:flex;align-items:baseline;gap:12px;margin-top:14px;font-size:14px;line-height:1.7}\n.pangea-companion .pangea-case-goal>span{font-size:12px;flex-shrink:0;color:var(--pangea-muted)}\n.pangea-companion .pangea-case-review-actions{padding:12px 0;gap:8px;margin-bottom:16px;border-top:1px solid var(--pangea-line);border-bottom:1px solid var(--pangea-line);font-size:12px}\n.pangea-companion .pangea-case-readiness{display:flex;align-items:baseline;gap:12px;padding:12px 16px}\n.pangea-companion .pangea-case-readiness>strong{flex-shrink:0;font-size:12px}\n.pangea-companion .pangea-case-readiness>p{margin:0;line-height:1.7}\n.pangea-companion .pangea-case-readiness[data-ready=true]{background:#f0f7f3;border-color:#d7e7dd;color:#3c6f51}\n.pangea-companion .pangea-case-setup{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}\n.pangea-companion .pangea-case-setup>section+section{padding-left:20px;border-left:1px solid var(--pangea-line)}\n.pangea-companion .pangea-case-setup h3{font-size:13px;margin-bottom:10px}\n.pangea-companion .pangea-case-setup .b05-bullet{margin:8px 0;color:var(--pangea-ink);font-size:13px}\n.pangea-companion .pangea-case-variant{padding:14px 0;border-top:1px solid var(--pangea-line)}\n.pangea-companion .pangea-case-variant>strong{display:block;margin-bottom:10px;font:12px/1.6 Consolas,monospace}\n.pangea-companion .b05-step-table th:first-child,.pangea-companion .b05-step-table td:first-child{width:52px;white-space:nowrap}\n.pangea-companion .b04-modebar.pangea-flow-header{align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:16px}\n.pangea-companion .b04-modebar>.pangea-flow-identity{display:block;min-width:0;flex:1 1 260px}\n.pangea-companion .pangea-flow-title{font-size:20px;line-height:1.5;margin:0 0 8px;overflow-wrap:anywhere}\n.pangea-companion .pangea-flow-meta{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-flow-meta code{font-size:12px;overflow-wrap:anywhere}\n.pangea-companion .pangea-flow-modes{display:flex;flex-wrap:wrap;gap:4px}\n.pangea-companion .pangea-flow-modes button{font-size:12px;padding:7px 9px;white-space:nowrap}\n.pangea-companion .pangea-flow-reader{padding:20px}\n.pangea-companion .pangea-flow-reader>.b04-flow-description{margin:0 0 14px;font-size:14px;line-height:1.8}\n.pangea-companion .pangea-flow-facts,.pangea-companion .pangea-flow-node-fields{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px 12px;font-size:13px;line-height:1.75;margin:0 0 16px}\n.pangea-companion .pangea-flow-facts dt,.pangea-companion .pangea-flow-node-fields dt{color:var(--pangea-muted)}\n.pangea-companion .pangea-flow-facts dd,.pangea-companion .pangea-flow-node-fields dd{margin:0;min-width:0;overflow-wrap:anywhere}\n.pangea-companion .pangea-flow-section-head{display:flex;align-items:baseline;gap:16px;flex-wrap:wrap;margin:20px 0 12px}\n.pangea-companion .pangea-flow-section-head h3{margin:0;font-size:14px;white-space:nowrap}\n.pangea-companion .pangea-flow-section-head>span{font-size:12px;color:var(--pangea-muted);flex:1;min-width:220px}\n.pangea-companion .pangea-flow-reader>.b04-flow-sequence{margin-top:0;padding-top:0;border-top:0}\n.pangea-companion .b04-flow-step.pangea-flow-node{display:block;padding:16px 0;border-top:1px solid var(--pangea-line);border-bottom:0;margin-bottom:0}\n.pangea-companion .pangea-flow-node-head{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;margin-bottom:12px}\n.pangea-companion .pangea-flow-node-head h4{font-size:14px;line-height:1.6;margin:0}\n.pangea-companion .pangea-flow-node-meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-flow-node-meta code{font-size:12px}\n.pangea-companion .pangea-flow-node-source{margin-left:auto;min-width:0}\n.pangea-companion .pangea-flow-node-source button{color:#496988;font-size:12px}\n.pangea-companion .pangea-flow-node-fields{margin:0}\n.pangea-companion .pangea-flow-transitions{margin:0;padding:0;list-style:none}\n.pangea-companion .pangea-flow-transitions>li+li{margin-top:10px}\n.pangea-companion .pangea-flow-transition-head{display:flex;align-items:baseline;gap:12px;justify-content:space-between}\n.pangea-companion .pangea-flow-transition-head>button{flex-shrink:0}\n.pangea-companion .pangea-flow-transitions p{margin:4px 0 0;font-size:12px;color:var(--pangea-muted)}\n@container (max-width:850px){.pangea-companion .b05-detail-grid,.pangea-companion .b05-detail-bottom{grid-template-columns:minmax(0,1fr)}.pangea-companion .pangea-detail-head{flex-wrap:wrap}.pangea-companion .pangea-detail-head>.b05-head-actions{width:100%}.pangea-companion .pangea-result-status{flex-wrap:wrap}.pangea-companion .pangea-case-readiness{flex-wrap:wrap;gap:5px}.pangea-companion .b05-risk-row{grid-template-columns:minmax(0,1fr) 110px 110px 14px;gap:12px;padding:16px}.pangea-companion .b05-risk-meta{flex-wrap:wrap}}\n@container (max-width:560px){.pangea-companion .pangea-case-setup{grid-template-columns:minmax(0,1fr);gap:16px}.pangea-companion .pangea-case-setup>section+section{padding:16px 0 0;border-left:0;border-top:1px solid var(--pangea-line)}.pangea-companion .b05-risk-row{grid-template-columns:minmax(0,1fr) auto}.pangea-companion .b05-risk-row>div:first-child{grid-column:1/-1}.pangea-companion .b05-risk-row>div:nth-child(2),.pangea-companion .b05-risk-row>div:nth-child(3){display:flex;gap:8px;flex-wrap:wrap}.pangea-companion .b05-risk-row>span:last-child{display:none}.pangea-companion .pangea-flow-node-source{margin-left:0}.pangea-companion .pangea-reading-fields{grid-template-columns:76px minmax(0,1fr)}}\n\n/* Keep metrics as aligned summaries: label, value, then the interpretation. */\n.pangea-companion .b05-metrics,.pangea-companion .b03-task-metrics,.pangea-companion .b06-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:stretch;gap:0;padding:18px 0;border:1px solid var(--pangea-line,#e1e5eb);border-radius:8px;background:var(--pangea-panel,#fff);box-shadow:none}\n.pangea-companion .b05-metrics:has(>.b05-metric:nth-child(3):last-child){grid-template-columns:repeat(3,minmax(0,1fr))}\n.pangea-companion .b03-overview-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-items:start;gap:0;padding:4px 0;background:transparent;border:0;box-shadow:none}\n.pangea-companion .b05-metrics>.b05-metric,.pangea-companion .b03-task-stat,.pangea-companion .b03-overview-summary>div{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0;padding:0 22px;border:0;border-left:1px solid var(--pangea-line,#e1e5eb);background:transparent;box-shadow:none}\n.pangea-companion .b05-metric:first-child,.pangea-companion .b03-task-stat:first-child,.pangea-companion .b03-overview-summary>div:first-child{border-left:0}\n.pangea-companion .b03-overview-summary>div:first-child{padding-left:0}\n.pangea-companion .b05-metric strong,.pangea-companion .b03-task-stat strong,.pangea-companion .b03-overview-summary strong,.pangea-companion .b06-metric strong{display:block;color:var(--pangea-ink,#20242b);font-size:28px;font-weight:600;line-height:1.3;font-variant-numeric:tabular-nums;letter-spacing:-.5px;margin:0;overflow-wrap:anywhere}\n.pangea-companion .b05-metric>small,.pangea-companion .b03-task-stat>span,.pangea-companion .b03-overview-summary>div>span,.pangea-companion .b06-metric small{display:block;color:var(--pangea-muted,#626b78);font-size:12px;font-weight:500;line-height:1.6}\n.pangea-companion .b05-metric>span,.pangea-companion .b03-overview-summary small{display:block;margin-top:2px;color:var(--pangea-muted,#626b78);font-size:12px;font-weight:400;line-height:1.6;overflow-wrap:anywhere}\n.pangea-companion .b06-metric{display:flex;align-items:center;gap:12px;min-width:0;min-height:68px;padding:0 22px;border:0;border-left:1px solid var(--pangea-line,#e1e5eb);border-radius:0;background:transparent;box-shadow:none}\n.pangea-companion .b06-metric:first-child{border-left:0}\n.pangea-companion .b06-metric>div{min-width:0;display:grid;gap:4px}\n.pangea-companion .b06-icon{width:34px;height:34px;flex:0 0 34px;border-radius:6px}\n@container pangea-panel (max-width:760px){\n  .pangea-companion .b05-metrics,.pangea-companion .b03-task-metrics,.pangea-companion .b06-metrics{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:18px}\n  .pangea-companion .b05-metrics>.b05-metric,.pangea-companion .b03-task-stat,.pangea-companion .b06-metric{padding:0 16px}\n  .pangea-companion .b05-metric:nth-child(odd),.pangea-companion .b03-task-stat:nth-child(odd),.pangea-companion .b06-metric:nth-child(odd){border-left:0}\n  .pangea-companion .b03-overview-summary>div{padding:0 14px}\n}\n@container pangea-panel (max-width:480px){\n  .pangea-companion .b05-metrics:has(>.b05-metric:nth-child(3):last-child),.pangea-companion .b03-overview-summary{grid-template-columns:minmax(0,1fr)!important}\n  .pangea-companion .b05-metrics:has(>.b05-metric:nth-child(3):last-child)>.b05-metric,.pangea-companion .b03-overview-summary>div{border-left:0}\n  .pangea-companion .b03-overview-summary>div{padding:12px 0;border-top:1px solid var(--pangea-line,#e1e5eb)}\n  .pangea-companion .b03-overview-summary>div:first-child{padding-top:0;border-top:0}\n}\n.pangea-companion .b05-variant-preview{margin-top:10px;font-size:12px;line-height:1.7}\n.pangea-companion .b05-variant-preview summary{width:fit-content;color:#496988;cursor:pointer;padding:3px 0}\n.pangea-companion .b05-variant-item{margin:8px 0 0;padding:10px 12px;border-left:2px solid var(--pangea-line,#e1e5eb);background:#f7f8fa;overflow-wrap:anywhere}\n.pangea-companion .b05-variant-id{display:block;margin-bottom:6px;color:var(--pangea-ink,#20242b);font:600 12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace}\n.pangea-companion .b05-variant-fields{display:grid;grid-template-columns:34px minmax(0,1fr);gap:6px 10px;margin:0;font-size:12px;line-height:1.7}\n.pangea-companion .b05-variant-fields dt{color:var(--pangea-muted,#626b78)}\n.pangea-companion .b05-variant-fields dd{min-width:0;margin:0}\n.pangea-companion .b05-variant-fields .pangea-reader{font-size:12px}\n.pangea-companion .b05-variant-fields p{margin:0 0 6px}\n.pangea-companion .b05-variant-fields p:last-child{margin-bottom:0}\n.pangea-companion .result-footer-note{margin:18px 0 0;padding-top:12px;border-top:1px solid var(--pangea-line,#e1e5eb);color:var(--pangea-muted,#626b78);font-size:12px;line-height:1.7}\n\n.pangea-case-filters .btn,.pangea-case-paging .btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:6px 12px;border:1px solid var(--pangea-line,#e1e5eb);border-radius:6px;background:var(--pangea-panel,#fff);color:var(--pangea-ink,#20242b);font:13px/22px var(--pangea-font,system-ui,sans-serif);cursor:pointer}\n.pangea-case-filters .btn:hover,.pangea-case-paging .btn:hover{background:#eef0f4}\n.pangea-case-filters .btn:disabled,.pangea-case-paging .btn:disabled{opacity:.45;cursor:not-allowed}\n\n\n\n.pangea-companion .b03-overview-summary.pangea-result-counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;padding:0}\n.pangea-companion .b03-overview-summary.pangea-result-counts>div{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:4px 12px;padding:0 18px}\n.pangea-companion .b03-overview-summary.pangea-result-counts>div:first-child{padding-left:0}\n.pangea-companion .b03-overview-summary.pangea-result-counts>div:last-child{padding-right:0}\n.pangea-companion .pangea-result-counts strong{font-size:23px;line-height:1.4;letter-spacing:0}\n.pangea-companion .pangea-result-counts small{grid-column:1/-1;font-size:12px;color:var(--pangea-muted)}\n.pangea-companion .pangea-result-counts>div>span{font-size:13px;color:var(--pangea-ink)}\n.pangea-companion .b04-flow-panel{max-height:none;overflow:visible}\n@container (max-width:950px){.pangea-companion .b04-flow-workspace{grid-template-columns:minmax(0,1fr)}.pangea-companion .b04-flow-directory{padding:12px}.pangea-companion .b04-flow-directory .b04-flow-tabs{max-height:190px!important;overflow-y:auto!important}.pangea-companion .b04-flow-directory .b04-flow-nav-foot{margin-top:10px;padding-top:10px}}\n@container (max-width:600px){.pangea-companion .b03-overview-summary.pangea-result-counts{grid-template-columns:minmax(0,1fr);gap:12px}.pangea-companion .b03-overview-summary.pangea-result-counts>div{padding:12px 0 0;border-left:0;border-top:1px solid var(--pangea-line)}.pangea-companion .b03-overview-summary.pangea-result-counts>div:first-child{padding-top:0;border-top:0}}\n\n\n/* Run progress, Agent sessions and timeline stay visible; supporting details are opt-in. */\n.pangea-run-workspace .run-saved-outputs{margin:0 0 24px;max-width:900px}\n.pangea-run-workspace .run-saved-outputs .file-row{padding:12px 0;border-bottom:1px solid var(--pangea-line,#e1e5eb)}\n.pangea-run-workspace .run-saved-outputs .file-row>div{flex:1}\n.pangea-run-workspace .run-saved-outputs .aside-note{margin-top:12px}\n.pangea-run-workspace .run-detail-disclosure>summary{font-size:14px;font-weight:600;cursor:pointer}\n.pangea-run-workspace .run-detail-disclosure>.metrics{display:flex;gap:32px;margin:24px 0}\n.pangea-run-workspace .run-detail-disclosure>.run-layout{margin-top:24px}\n.pangea-run-workspace .run-progress-summary{white-space:nowrap;align-self:center}\n@container (max-width:700px){.pangea-run-workspace .run-progress-summary{white-space:normal}.pangea-run-workspace .run-detail-disclosure>.metrics{flex-wrap:wrap;gap:16px}}\n\n\n/* Workbench UI v2: unified design tokens, responsive assistant layout, review pills and card elevation. */\n.pangea-ui .panel{border-color:var(--pangea-hairline);box-shadow:var(--pangea-card-shadow)}\n.pangea-ui .btn,.pangea-companion :is(.b03-task-action,.b06-button){transition:background .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease}\n.pangea-companion .pangea-task-row-actions{flex-wrap:nowrap;gap:6px}\n.pangea-companion .pangea-task-delete-btn{margin-left:2px;padding:4px 8px;border:1px solid transparent;border-radius:6px;color:#9c2330!important}\n.pangea-companion .pangea-task-delete-btn:hover:not(:disabled){background:#fbeaec!important;border-color:#f0c4c8!important;text-decoration:none!important}\n.pangea-review-pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:500;line-height:1.5;white-space:nowrap;background:#eef1f5;color:#5e6773}\n.pangea-review-pill[data-status=\"adopted\"]{background:#eaf5ee;color:#20765a;font-weight:600}\n.pangea-review-pill[data-status=\"excluded\"]{background:#f3f4f6;color:#6b7280}\n.pangea-review-pill[data-status=\"danger\"]{background:#fbefef;color:#9c2330;font-weight:600}\n.pangea-review-pill[data-status=\"warn\"]{background:#fbf4e6;color:#8c5a12;font-weight:600}\n.pangea-review-pill[data-status=\"info\"]{background:#edf3f8;color:#365a7d}\n.pangea-case-review-list button .pangea-review-item-top{display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:Consolas,monospace;font-size:12px}\n.pangea-companion .b03-task-stat[role=\"button\"],.pangea-companion .b03-task-stat-btn{cursor:pointer;text-align:left;border-radius:7px;padding:6px 12px;transition:background .15s ease,box-shadow .15s ease}\n.pangea-companion .b03-task-stat-btn:hover{background:#f5f7fa}\n.pangea-companion .b03-task-stat-btn[aria-pressed=\"true\"]{background:var(--pangea-blue-soft,#e9f3ff);box-shadow:inset 0 -2px 0 var(--pangea-blue,#0079f8)}\n.pangea-companion .b03-task-stat-btn[aria-pressed=\"true\"] strong{color:var(--pangea-blue,#0079f8)}\n@media (max-width:1179px){\n  [data-pangea-task-panel] [data-conversation-kind=\"assistant\"] [data-pangea-assistant-right],\n  [data-pangea-task-panel] [data-pangea-assistant-context],\n  [data-pangea-task-panel] [data-pangea-assistant-related]{position:static!important;top:auto!important;right:auto!important;width:100%!important;max-height:none!important}\n  /* Context is a disclosure on compact screens so the conversation always has room. */\n  [data-pangea-assistant-context-toggle]{\n    display:inline-flex;align-items:center;flex:none;margin-left:auto;border:0;background:transparent;color:var(--pangea-link);\n    padding:4px 6px;border-radius:6px;font:500 13px var(--pangea-font);cursor:pointer\n  }\n  [data-pangea-assistant-context-toggle]:hover{background:#0079f812}\n  [data-pangea-assistant-context-toggle]:focus-visible{outline:2px solid var(--pangea-blue);outline-offset:2px}\n  [data-pangea-task-panel] [data-conversation-kind=\"assistant\"] [data-pangea-assistant-right]{display:none}\n  [data-pangea-task-panel] [data-conversation-kind=\"assistant\"] [data-pangea-assistant-right][data-expanded=true]{\n    display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:14px;\n    max-height:clamp(108px,calc(100vh - 548px),260px)!important;scrollbar-width:thin\n  }\n  [data-pangea-task-panel] [data-pangea-assistant-right] :is([data-pangea-assistant-context],[data-pangea-assistant-related]){\n    padding:14px 16px;gap:6px\n  }\n  [data-pangea-task-panel] [data-pangea-assistant-right] [data-pangea-assistant-context-row]{\n    grid-template-columns:60px minmax(0,1fr);margin-bottom:0\n  }\n  [data-pangea-task-panel] [data-pangea-assistant-right] [data-pangea-assistant-context] h3{margin-bottom:2px}\n  [data-pangea-task-panel] [data-pangea-assistant-right] [data-pangea-assistant-analysis-record]{margin-top:2px;padding-top:8px}\n}\n\n/* Workbench UI v3: crisp visual hierarchy, clear required/input guidance, and non-blocking sync feedback. */\n@keyframes pangeaSyncPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.82)}}\n.pangea-sync-pill{display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border-radius:999px;background:#edf3f8;color:#365a7d;font-size:12px;font-weight:500;line-height:1.4;white-space:nowrap}\n.pangea-sync-pill::before{content:\"\";width:7px;height:7px;border-radius:50%;background:#3b75aa;animation:pangeaSyncPulse 1.3s ease-in-out infinite}\n.pangea-req{display:inline-flex;align-items:center;gap:3px;color:var(--red,#b62836);font-size:12px;font-weight:600;margin-left:5px}\n.pangea-req-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;background:#fbf0f2;color:#b62836;font-size:11px;font-weight:600;margin-left:6px;vertical-align:middle}\n.pangea-opt-tag{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;background:#f0f4fa;color:#506782;font-size:11px;font-weight:500;margin-left:6px;vertical-align:middle}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]),.pangea-create-workspace select,.pangea-create-workspace textarea{transition:border-color .15s ease,box-shadow .15s ease,background-color .15s ease}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]):hover,.pangea-create-workspace select:hover,.pangea-create-workspace textarea:hover{border-color:#b8c1cb}\n.pangea-create-workspace input:not([type=checkbox]):not([type=radio]):focus,.pangea-create-workspace select:focus,.pangea-create-workspace textarea:focus{outline:none;border-color:#496988;box-shadow:0 0 0 3px rgba(73,105,136,.14);background:#fff}\n.pangea-create-workspace .field.is-needed>label,.pangea-create-workspace .field.is-needed>span:first-child{color:#1d232a}\n.pangea-create-workspace .field.is-needed input:not([type=checkbox]):not([type=radio]),.pangea-create-workspace .field.is-needed select,.pangea-create-workspace .field.is-needed textarea{border-color:#dfb176;background:#fffdf9}\n.pangea-create-workspace .field.is-needed input:not([type=checkbox]):not([type=radio]):focus,.pangea-create-workspace .field.is-needed select:focus,.pangea-create-workspace .field.is-needed textarea:focus{border-color:var(--pangea-link);box-shadow:0 0 0 3px rgba(0,121,248,.12);background:#fff}\n.pangea-create-workspace .choice{transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease,transform .12s ease}\n.pangea-create-workspace .choice:hover:not(:disabled){border-color:#c6ccd4;background:#fafbfc}\n.pangea-create-workspace .choice.selected{border-color:var(--pangea-blue);background:var(--pangea-blue-soft);box-shadow:0 0 0 1px rgba(0,121,248,.12)}\n.pangea-step-guide{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:11px 15px;border-radius:8px;margin-bottom:18px;font-size:12px;line-height:1.6;border:1px solid #ecdcb9;background:#fdf8ec;color:#7d5313}\n.pangea-step-guide.is-ready{border-color:#cde5d8;background:#eef8f2;color:#1d6b50}\n.pangea-step-guide-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.pangea-step-guide-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap}\n.pangea-step-chip{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:#fff;border:1px solid #e7d1a5;color:#7d5313;font-size:12px;font-weight:500}\n.pangea-step-guide.is-ready .pangea-step-chip{border-color:#b9dec9;color:#1d6b50}\n.pangea-scope-toolbar .btn.is-next-action{background:#1d3555;border-color:#1d3555;color:#fff}\n.pangea-scope-toolbar .btn.is-next-action:hover:not(:disabled){background:#3b424a}\n.pangea-companion .b03-task-table tbody tr{transition:background-color .12s ease}\n.pangea-companion .b03-task-table tbody tr:hover{background:#fafbfd}\n.pangea-companion .b03-task-metrics,.pangea-asset-root .pangea-asset-metrics{gap:10px}\n.pangea-asset-root .pangea-asset-metric{transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease}\n.pangea-asset-root .pangea-asset-metric:hover{border-color:#c8d0da;background:#fafbfd}\n.pangea-asset-root .pangea-asset-dropzone{transition:border-color .15s ease,background-color .15s ease}\n.pangea-asset-root .pangea-asset-dropzone:hover{border-color:var(--pangea-link);background:var(--pangea-blue-soft)}\n.pangea-asset-root .pangea-asset-import-hint{font-size:12px;color:#8c5a12;display:inline-flex;align-items:center;gap:6px}\n\n\n/* The same source controls are used before onboarding and inside the analysis wizard. */\n.pangea-companion .pangea-repository-source {\n  display:grid; grid-template-columns:repeat(auto-fit,minmax(min(252px,100%),1fr));\n  align-items:end; gap:16px; margin-block:18px; min-width:0\n}\n.pangea-companion .pangea-repository-source .field {\n  display:grid; min-width:0; gap:8px; color:var(--pangea-ink); font:600 12px/1.5 var(--pangea-font)\n}\n.pangea-companion .pangea-repository-source .field :is(input,select) {\n  box-sizing:border-box; min-width:0; width:100%; height:42px; margin:0; padding:0 12px;\n  color:var(--pangea-ink); background:white; border:1px solid var(--pangea-hairline,#dce2ec);\n  border-radius:8px; font:400 13px/1.5 var(--pangea-font)\n}\n.pangea-companion .pangea-repository-source > :is(details,p) { grid-column:1/-1; margin:0; overflow-wrap:anywhere }\n.pangea-companion .pangea-repository-source > button { min-height:42px; align-self:end }\n.pangea-companion .pangea-repository-source [role=\"alert\"] { color:var(--pangea-red) }\n.pangea-companion .pangea-repository-source details .field { margin-block:12px }\n.pangea-companion .pangea-repository-source summary { cursor:pointer }\n[data-pangea-shell] [data-pangea-tool-button]:disabled { opacity:.5; cursor:not-allowed }\n\n/* One product sidebar occupies the native layout column, including in chat. */\n[data-pangea-product-nav] {\n  width:100%; height:100%; padding:0; border:0;\n  color:var(--pangea-ink); font:14px/1.5 var(--pangea-font); color-scheme:light;\n  background:linear-gradient(160deg,#f0f7ff,#e4efff 45%,#dfeeff 80%,#e6effe);\n  box-shadow:inset -1px 0 #1431770c; -webkit-font-smoothing:antialiased\n}\n[data-pangea-product-nav] button { -webkit-app-region:no-drag }\n[data-pangea-product-nav] button:disabled { opacity:.45;cursor:not-allowed }\n[data-pangea-product-nav] button:focus-visible,[data-pangea-leading]:focus-visible { outline:2px solid #2378ee;outline-offset:-2px }\n[data-pangea-nav-brand] {display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:5px;padding:0 16px;height:var(--pangea-topbar-height);box-sizing:border-box;border-bottom:1px solid #23488e0e}\n[data-pangea-nav-brand] button:first-child {display:flex;align-items:center;gap:11px;border:0;cursor:pointer;background:transparent;font:700 17px var(--pangea-font);letter-spacing:.7px;color:#152844;padding:0}\n[data-pangea-nav-brand] [data-pangea-mark] {--mark-size:30px}\n[data-pangea-nav-brand] [data-pangea-nav-toggle] {position:static;margin:0;flex:none;color:#586d8a}\n[data-pangea-nav-scroll] {flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;padding:14px 14px 10px;display:flex;flex-direction:column}\n[data-pangea-new-session] {flex:none;display:flex;align-items:center;justify-content:center;gap:7px;min-height:39px;background:#106fee;border:1px solid #1c71e7;border-radius:10px;box-shadow:0 2px 5px #4263a621;color:white;font:550 14px var(--pangea-font);cursor:pointer}\n[data-pangea-new-session]:hover {background:#065fd9}\n[data-pangea-nav-scroll] [data-pangea-nav-heading] {color:#617795;font-size:12px;font-weight:550;padding:15px 12px 4px}\n[data-pangea-nav-scroll] [data-pangea-nav-button],[data-pangea-nav-footer] [data-pangea-nav-button] {gap:12px;font-size:14px;min-height:37px;padding:7px 12px;border-radius:9px;white-space:nowrap}\n[data-pangea-product-nav] [data-pangea-nav-icon] {color:#355a88}\n[data-pangea-product-nav] [data-active=true] [data-pangea-nav-icon] {color:#096de4}\n[data-pangea-product-nav] [data-active=true] {background:#fff;color:#1054a9;box-shadow:0 1px 4px #33528512}\n[data-pangea-tool-list] {padding-top:12px;display:flex;align-items:center;gap:6px}\n[data-pangea-tool-list] [data-pangea-nav-button] {flex:1;justify-content:center;flex-direction:column;gap:4px;padding:7px 0;font-size:12px;min-width:0;background:#ffffff61}\n[data-pangea-tool-list] [data-pangea-nav-button]:hover {background:#fffe}\n[data-pangea-nav-footer] {flex-shrink:0;margin:0 14px;padding:9px 0 12px;border-top:1px solid #1d396017}\n[data-pangea-nav-footer] button {width:100%}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-brand] {justify-content:center;padding:0 3px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-brand] button:first-child {display:none}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-scroll] {padding:7px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-footer] {margin:0 7px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-list] {margin-top:10px;border-top:1px solid #244f8c1a;padding-top:8px}\n[data-pangea-nav-collapsed=true] [data-pangea-tool-list] {display:grid;align-items:stretch;gap:4px}\n[data-pangea-nav-collapsed=true] [data-pangea-nav-button] {width:100%;padding:5px 0}\n[data-pangea-leading] {width:34px;height:34px;display:grid;place-items:center;color:#1e5aa0;background:#e4efff;border:0;border-radius:9px;cursor:pointer}\n[data-pangea-hero] {display:inline-flex;gap:13px;align-items:center;letter-spacing:.6px;font:650 27px var(--pangea-font)}\nspan:has(> [data-pangea-hero]) {width:auto!important;height:auto!important;display:inline-flex;align-items:center}\nspan:has([data-pangea-hero]) + span {display:none!important}\nbutton[data-pangea-project] {cursor:pointer;border:0;font-family:inherit}\nbutton[data-pangea-project]:hover {background:#e3edfd;color:#1756a6}\n[data-pangea-topbar] {padding-left:var(--dsh-frame-leading-clearance,0)}\n@media (max-height:800px) {\n  [data-pangea-nav-scroll] [data-pangea-nav-heading] {padding-top:9px;padding-bottom:2px}\n  [data-pangea-nav-scroll] [data-pangea-nav-button] {min-height:32px;padding-block:5px}\n  [data-pangea-nav-scroll] {padding-block:10px}\n}\n@media (max-width:600px) {\n  [data-pangea-topbar-title] {display:none}\n  button[data-pangea-project] {margin-left:12px}\n  [data-pangea-system-state] {font-size:12px;gap:6px}\n}\n\n[data-pangea-spaces] {\n  height: 100%; width: 100%; overflow: auto; box-sizing: border-box;\n  background: var(--pangea-canvas); color: var(--pangea-ink);\n  font: 14px/1.5 var(--pangea-font); color-scheme: light;\n  container-type: inline-size;\n}\n[data-pangea-spaces] :is(button,input,select) { color: inherit; font: inherit; margin: 0; box-sizing: border-box; }\n[data-pangea-spaces] button { background: transparent; border: 0; cursor: pointer; }\n[data-pangea-spaces] button:disabled { opacity: .5; cursor: default; }\n[data-pangea-spaces] :is(input,button,select):focus-visible { outline: 2px solid var(--pangea-blue); outline-offset: 2px; }\n.pg-space-inner { box-sizing: border-box; width: min(100%,1180px); padding: clamp(19px,3.3vh,34px) var(--pangea-gutter) 36px; margin: 0 auto; }\n.pg-space-heading,.pg-space-toolbar,.pg-space-row,.pg-space-main,.pg-space-actions,.pg-space-controls,.pg-space-label,.pg-space-caption,.pg-space-tabs,.pg-space-editor {\n  display: flex; align-items: center; gap: 10px;\n}\n.pg-space-heading,.pg-space-toolbar,.pg-space-row { justify-content: space-between; gap: 16px; flex-wrap: wrap; }\n.pg-space-heading h1 { font: 650 27px/1.35 var(--pangea-font); margin: 0; letter-spacing: -.45px; color: var(--pangea-ink); }\n.pg-space-heading p { margin: 6px 0 0; color: var(--pangea-muted); font-size: 14px; }\n[data-pangea-spaces] .pg-space-btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px;\n  border-radius: 9px; min-height: 35px; padding: 7px 11px; white-space: nowrap; font-size: 14px; font-weight: 500; color: #4a5262; }\n[data-pangea-spaces] .pg-space-btn.accent { color: var(--pangea-link); }\n[data-pangea-spaces] .pg-space-btn:not(:disabled):hover { background: var(--pangea-blue-soft); color: var(--pangea-link); }\n[data-pangea-spaces] .pg-space-btn.primary { color: white; font-weight: 550; background: var(--pangea-blue); padding: 9px 16px; min-height: 39px; box-shadow: 0 2px 3px #006fe017; }\n[data-pangea-spaces] .pg-space-btn.primary:not(:disabled):hover { background: var(--pangea-blue-hover); color: #fff; }\n[data-pangea-spaces] .pg-space-btn.danger { background: var(--pangea-red-soft); color: var(--pangea-red); }\n.pg-space-toolbar { margin: 25px 0 18px; }\n.pg-space-tabs { gap: 2px; border-radius: 10px; background: #e4eaf3; padding: 4px; }\n.pg-space-tabs button { display: flex; gap: 6px; align-items: center; white-space: nowrap; padding: 5px 12px; min-height: 31px; font-size: 13px; font-weight: 500; border-radius: 7px; color: var(--pangea-muted); }\n.pg-space-tabs button[aria-pressed=true] { color: var(--pangea-ink); font-weight: 600; background: white; box-shadow: 0 1px 3px #121d3220; }\n.pg-space-tabs button span { font: 12px var(--pangea-font); color: var(--pangea-muted); }\n.pg-space-tabs button[aria-pressed=true] span { color: var(--pangea-link); }\n.pg-space-controls { max-width: 100%; gap: 8px; flex-wrap: wrap; min-width: 0; }\n.pg-space-controls select,.pg-space-search,.pg-space-editor input { border: 1px solid #dde0e8; border-radius: 9px; background: white; min-height: 36px; min-width: 0; font-size: 13px; padding: 6px 10px; }\n.pg-space-controls select { max-width: 175px; cursor: pointer; }\n.pg-space-search { display: flex; align-items: center; gap: 8px; color: var(--pangea-muted); min-height: 22px; width: clamp(176px,22cqw,300px); }\n.pg-space-search:focus-within { border-color: var(--pangea-blue); box-shadow: 0 0 0 2px #0079f818; }\n.pg-space-search input { border: 0; background: transparent; width: 100%; min-width: 0; padding: 0; color: var(--pangea-ink); }\n[data-pangea-spaces] .pg-space-search input:focus-visible { outline: 0; }\n.pg-space-search input::placeholder { color: #858d9b; }\n.pg-space-list,.pg-space-empty { background: white; padding: 0; margin: 0; border: 1px solid var(--pangea-hairline); border-radius: 15px; box-shadow: var(--pangea-card-shadow); overflow: hidden; }\n.pg-space-row { margin: 0; padding: 22px 24px; row-gap: 12px; }\n.pg-space-row + .pg-space-row { border-top: 1px solid var(--pangea-hairline); }\n.pg-space-row:hover { background-color: #fafbfe; }\n.pg-space-main { min-width: 0; flex: 1 1 240px; gap: 14px; }\n.pg-space-symbol { display: grid; place-items: center; width: 46px; height: 46px; border-radius: 13px; color: #52739d; background: #eff4fb; flex: none; }\n.pg-space-row[data-current=true] .pg-space-symbol { color: var(--pangea-blue); background: linear-gradient(130deg,#d6eaff,#eef6ff); }\n.pg-space-details { display: grid; flex: 1; min-width: 0; gap: 4px; }\n.pg-space-label,.pg-space-caption { min-width: 0; gap: 8px; }\n.pg-space-label strong,[data-pangea-spaces] .pg-space-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 16px; font-weight: 600; text-align: left; padding: 0; }\n[data-pangea-spaces] .pg-space-name:not(:disabled):hover { color: var(--pangea-link); }\n.pg-space-pin { display: inline-flex; color: #54789b; }\n.pg-space-current,.pg-space-running { flex: none; font: 500 11px/1.55 var(--pangea-font); color: var(--pangea-link); background: var(--pangea-blue-soft); border-radius: 5px; padding: 1px 6px; }\n.pg-space-running { color: var(--pangea-success); background: #e5f6eb; }\n.pg-space-caption,.pg-space-snippet { color: var(--pangea-muted); font-size: 13px; }\n.pg-space-caption > span:first-child,.pg-space-snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 0; }\n.pg-space-caption > span + span { flex: none; padding-left: 8px; border-left: 1px solid var(--pangea-line); }\n.pg-space-actions { margin-left: auto; gap: 4px; flex-wrap: wrap; }\n.pg-space-editor { margin-left: auto; justify-content: end; flex: 0 1 420px; min-width: 0; flex-wrap: wrap; font-size: 13px; }\n.pg-space-editor :is(input,span) { flex: 1 1 145px; }\n.pg-space-empty { display: grid; justify-items: center; gap: 10px; color: var(--pangea-muted); padding: 56px 18px; }\n.pg-space-empty svg { color: #7696bd; }\n.pg-space-error { border-radius: 10px; color: var(--pangea-red); padding: 12px 16px; margin-bottom: 12px; background: var(--pangea-red-soft); overflow-wrap: anywhere; }\n[data-pangea-spaces] .pg-space-toolbar .pg-space-btn.accent { padding-inline: 15px; min-height: 39px; border: 1px solid var(--pangea-control-border); background: white }\n[data-pangea-spaces] .pg-space-actions .pg-space-btn.accent { background: var(--pangea-blue-soft) }\n[data-pangea-spaces] .pg-space-actions .pg-space-btn.accent:enabled:hover { background: #dcecff }\n.pg-space-row:has(.pg-space-editor) { background: #f5f9ff; border-radius: 14px }\n.pg-space-editor:has(.danger) { flex-basis: 500px; padding: 12px; border: 1px solid #f3d4d4; border-radius: 12px; background: #fff8f7; color:#832d33 }\n.pg-space-editor input { padding-block: 8px; font-size: 14px; border-color: var(--pangea-control-border) }\n.pg-space-empty { min-height: 260px; align-content: center }\n@container (max-width: 720px) {\n  .pg-space-toolbar { gap: 12px; }\n  .pg-space-controls { flex: 1 1 100%; }\n  .pg-space-search { flex: 1 1 130px; }\n  .pg-space-row { padding: 14px; }\n  .pg-space-main { flex-basis: 100%; }\n  .pg-space-actions,.pg-space-editor { margin-left: 42px; }\n}\n@container (max-width: 480px) {\n  .pg-space-inner { padding: 18px 14px; }\n  .pg-space-actions,.pg-space-editor { margin-left: 0; }\n  .pg-space-caption { gap: 5px; flex-wrap: wrap; }\n  .pg-space-caption > span + span { padding-left: 0; border: 0; }\n}\n\n/* Shared desktop surfaces use the same spacing and emphasis in every plugin. */\n[data-pangea-product-nav] {\n  background: linear-gradient(135deg,#eff7ff 0%,#d6e9ff 32%,#e2f1ff 65%,#cedfff);\n  color: #101b32;\n}\n[data-pangea-product-nav] [data-pangea-nav-brand] { padding-inline: 17px 12px; border-bottom: 0 }\n[data-pangea-nav-brand] button:first-child { font-weight: 710; font-size: 17px; color: #1d3555 }\n[data-pangea-nav-brand] [data-pangea-mark] { --mark-size: 32px }\n[data-pangea-nav-scroll] { padding-inline: 11px }\n[data-pangea-product-nav] [data-pangea-new-session] {\n  border: 1px solid #6297d63b; background: #ffffff57; color: #1459b8; box-shadow: 0 1px 2px #14335e06; font-weight: 570;\n}\n[data-pangea-product-nav] [data-pangea-new-session]:hover { background: #ffffffbe }\n[data-pangea-product-nav] [data-pangea-nav-heading] { color: #526884; letter-spacing: .02em; padding: 17px 10px 6px }\n[data-pangea-product-nav] [data-pangea-nav-button] { min-height: 37px; font-size: 15px; gap: 11px; border-radius: 10px; color: #15203a }\n[data-pangea-product-nav] [data-pangea-nav-icon], [data-pangea-product-nav] [data-active=true] [data-pangea-nav-icon] { color: #0c63d9 }\n[data-pangea-product-nav] [data-pangea-nav-button][data-active=true] {\n  background: linear-gradient(100deg,#ffffffef,#ffffff9c); color: #1d3555; font-weight: 600;\n  box-shadow: inset 0 1px 0 #fff9, 0 1px 3px #34578508;\n}\n[data-pangea-nav-collapsed=false] [data-pangea-tool-list] { margin-top: auto; display: grid; gap: 2px }\n[data-pangea-nav-collapsed=false] [data-pangea-tool-list]::before {\n  content: \"工具\"; color: #526884; font-size: 12px; font-weight: 550; padding: 4px 10px;\n}\n[data-pangea-nav-collapsed=false] [data-pangea-tool-list] [data-pangea-nav-button] { flex-direction: row; justify-content: flex-start; background: transparent; padding: 6px 12px }\n[data-pangea-nav-collapsed=false] [data-pangea-tool-list] [data-pangea-nav-button]:hover { background: #ffffff80 }\n[data-pangea-nav-footer] { border-color: #1938631f; margin-inline: 11px; padding-block: 8px 11px }\n[data-pangea-topbar] { background: #f8f9fc; box-shadow: inset 0 -1px 0 #243f6514 }\n[data-pangea-system-state] { color: #455572; font-size: 13px; font-weight: 510; gap: 8px }\n[data-pangea-system-dot] { width: 9px; height: 9px; corner-shape: round; font-size: 0; background: #18a45b; box-shadow: 0 0 0 3px #1ca66812 }\n[data-pangea-system-state]:not([data-state=ok]) [data-pangea-system-dot] { box-shadow: none }\n[data-pangea-system-state]:is([data-state=warning],[data-state=error]) [data-pangea-system-dot] { width: 16px; height: 16px; font-size: 12px }\n[data-pangea-page], .pangea-ui, .pangea-companion, .pangea-asset-root {\n  font-family: var(--pangea-font); color: var(--pangea-ink); -webkit-font-smoothing: antialiased;\n}\n[data-pangea-page] :where(button, summary, [role=button], select):not(:disabled) { cursor: pointer }\n[data-pangea-page] :where(button:disabled, [aria-disabled=true]) { cursor: default }\n[data-pangea-page] :where(button, input, textarea, select) { font-family: inherit }\n[data-pangea-page] :where(input,textarea,select) { accent-color: var(--pangea-blue) }\n[data-pangea-page] :where(input,textarea)::placeholder { color: #747f93 }\n[data-pangea-page] :is(input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file]),select,textarea):focus-visible {\n  outline: 0; border-color: var(--pangea-blue); box-shadow: 0 0 0 3px #076bff21;\n}\n.pangea-ui .panel { border-radius: var(--pangea-radius); box-shadow: var(--pangea-card-shadow) }\n.pangea-ui :is(.notice,.callout) { border-radius: 11px; overflow-wrap: anywhere }\n.pangea-ui .btn { font-size: 14px; border-color: var(--pangea-control-border); font-weight: 520; min-height: 36px; line-height: 1.4 }\n.pangea-ui .btn:where(:not(.primary,.danger,.link,.ghost)) { color: #24334d }\n.pangea-ui .btn:not(.primary,.danger,.link):enabled:hover { color: var(--blue); border-color: #afc6e5; background: #f7faff }\n.pangea-ui .btn.primary:not(.danger) { background: var(--pangea-blue); box-shadow: inset 0 1px 0 #ffffff0f, 0 1px 2px #125dd418; font-weight: 570 }\n.pangea-ui .btn:disabled { opacity: .52; cursor: default; box-shadow: none }\n.pangea-ui .btn.primary:not(.danger):disabled { color: #76859c; background: #e9edf3; border-color: #e9edf3; opacity: 1; box-shadow: none }\n.pangea-ui .btn.link { background: transparent; color: var(--blue); border-color: transparent }\n.pangea-ui.pangea-create-workspace :is(input:not([type=checkbox],[type=radio]),textarea,select) {\n  color: var(--text); border-color: var(--pangea-control-border); border-radius: 9px; font-family: inherit;\n}\n.pangea-ui .btn svg.lucide { flex: none; width: 16px; height: 16px }\n.pangea-page-header .pangea-back-button { font: 520 23px/1 var(--pangea-font); color: var(--pangea-ink); margin-left: -7px }\n.pangea-page-header .pangea-back-button:hover { background: #dfe6f1 }\n.pangea-page-tabs { border-radius: 11px; background: #e5eaf2 }\n.pangea-page-tabs button { padding-inline: 15px; font-size: 14px }\n.pangea-page-tabs button[aria-current=page] { color: #12243e; box-shadow: 0 1px 4px #18295517,0 0 0 1px #1229560b }\n.pangea-ui :is(.task-tabs,.tabs-mini) button.active { color: var(--blue); border-color: var(--pangea-blue) }\n@media (max-height: 804px) {\n  [data-pangea-product-nav] [data-pangea-nav-button] { min-height: 32px; padding-block: 5px }\n  [data-pangea-product-nav] [data-pangea-nav-heading] { padding-block: 10px 3px }\n  [data-pangea-nav-collapsed=false] [data-pangea-tool-list] { padding-top: 8px }\n}\n@media (max-height: 695px) {\n  [data-pangea-nav-collapsed=false] [data-pangea-tool-list] { display: flex; gap: 5px }\n  [data-pangea-nav-collapsed=false] [data-pangea-tool-list]::before { display: none }\n  [data-pangea-nav-collapsed=false] [data-pangea-tool-list] [data-pangea-nav-button] { flex-direction: column; font-size: 12px; gap: 2px; padding-inline: 3px }\n}\n@media (prefers-reduced-motion:no-preference) {\n  [data-pangea-product-nav] button, [data-pangea-page] :is(.btn,.choice,.pangea-page-tabs button) {\n    transition: background-color .13s, border-color .13s, color .13s, box-shadow .13s;\n  }\n  [data-pangea-page] :is(.btn,.choice):active:enabled { filter: brightness(.97) }\n  .pangea-ui .scope-dialog[open] { animation: pangea-dialog-in .16s cubic-bezier(.2,.7,.3,1) }\n  @keyframes pangea-dialog-in { from { opacity: 0; transform: translateY(7px) scale(.993) } }\n}\n\n/* Shared presentation for the installed model editor, session menus and native tools.\n   The host provides data attributes for these mounts. Selectors only decorate their chrome. */\n.pangea-ui.pangea-settings-workspace .panel.settings-group { border-radius:16px; border-color:var(--pangea-hairline) }\n.pangea-settings-workspace .settings-groups { gap:16px }\n.pangea-settings-workspace .settings-groups .settings-help { border:1px solid #dbe8f9; background:#eaf3ff; box-shadow:none; padding:18px 23px }\n.pangea-settings-workspace .settings-version-hero {\n  padding:20px; background:linear-gradient(110deg,#e3efff,#edf6ff); border:0; border-radius:13px;\n}\n.pangea-settings-workspace .settings-update-card .settings-version-hero [data-pangea-mark] { --mark-size:52px }\n.pangea-settings-workspace .settings-help p { color:var(--pangea-muted); font-size:14px; overflow-wrap:anywhere }\n.pangea-settings-workspace .settings-update-description input[type=url] { font-size:14px; min-height:41px; border:1px solid var(--pangea-control-border); border-radius:10px }\n.pangea-settings-workspace [data-pangea-native-models] {\n  padding:clamp(18px,2.4cqw,32px); background:white; color:var(--pangea-ink); border:1px solid var(--pangea-hairline);\n  border-radius:var(--pangea-radius); box-shadow:var(--pangea-card-shadow); min-width:0;\n  --dsw-alias-label-secondary:var(--pangea-muted); --dsw-alias-border-l2:var(--pangea-hairline);\n  --dsw-alias-button-primary-fill:var(--pangea-blue); --dsw-alias-button-primary-hover:var(--pangea-blue-hover);\n  --dsw-alias-interactive-bg-active:var(--pangea-blue-soft);\n}\n[data-pangea-native-models] [class$=\"_section\"] { width:100%; max-width:none; margin:auto; gap:16px }\n[data-pangea-native-models] [class$=\"_sectionHeader\"] h2 { font:620 21px/1.45 var(--pangea-font); margin:0; color:var(--pangea-ink) }\n[data-pangea-native-models] [class$=\"_sectionHeader\"] p { font-size:14px; color:var(--pangea-muted); margin:0 }\n[data-pangea-native-models] [class$=\"_rows\"]:empty { display:none }\n[data-pangea-native-models] [class$=\"_addBlock\"] button[class$=\"_addButton\"] {\n  min-height:94px; border:1px dashed #a9c8f2; background:#eef6ff; color:var(--pangea-link); font:560 16px/1.5 var(--pangea-font); border-radius:13px;\n}\n[data-pangea-native-models] button[class$=\"_addButton\"]:hover { background:#e0eeff; border-color:var(--pangea-blue) }\n[data-pangea-native-models] [class$=\"_addCard\"] { background:#f6f9fe; border-radius:14px; border:1px solid var(--pangea-hairline); padding:20px; gap:19px }\n[data-pangea-native-models] [class$=\"_addPanel\"] { width:100%; min-width:0 }\n[data-pangea-native-models] [role=tablist] { border-radius:10px; background:#e4ebf5; max-width:100% }\n[data-pangea-native-models] [class$=\"_fieldLabel\"] { color:var(--pangea-ink); font-weight:560; font-size:14px; line-height:1.5 }\n[data-pangea-native-models] :is(input:not([type=checkbox],[type=radio]),select,textarea) {\n  font:420 14px/1.4 var(--pangea-font); min-width:0; min-height:39px; border-radius:9px; border-color:var(--pangea-control-border); background:white; color:var(--pangea-ink);\n}\n[data-pangea-native-models] [class*=\"_editorFooter\"] { margin-inline:0; width:100%; padding-inline:0; background:#f6f9fe; box-sizing:border-box }\n[data-pangea-native-models] :is([class$=\"_primaryButton\"],[class$=\"_secondaryButton\"],[class$=\"_addModelButton\"]) { border-radius:9px; min-height:37px; font:540 14px/1.4 var(--pangea-font) }\n[data-pangea-native-models] button[class$=\"_primaryButton\"] { background:var(--pangea-blue); color:#fff }\n[data-pangea-native-models] button[class$=\"_primaryButton\"]:enabled:hover { background:var(--pangea-blue-hover) }\n[data-pangea-native-models] :is([class$=\"_advancedHint\"],[class$=\"_notice\"],[class$=\"_modelEmpty\"]) { color:#4c6585; line-height:1.65; font-size:13px; overflow-wrap:anywhere }\n[data-pangea-native-models] [class$=\"_notice\"] { color:#914a09 }\n[data-pangea-native-models] button[class$=\"_helpButton\"] { width:24px; height:24px; align-self:center; font-size:13px; color:#475f81 }\n[data-pangea-native-models] [class$=\"_fold\"] { border-color:var(--pangea-hairline) }\n\nbody:has([data-pangea-product-nav]) {\n  & > [role=presentation]:has(> :is([role=dialog],[role=alertdialog])) > [class$=\"_mask\"] {\n    background:var(--pangea-veil); backdrop-filter:blur(3px);\n  }\n  & > [role=presentation] > :is([role=dialog],[role=alertdialog]) {\n    color:var(--pangea-ink); font-family:var(--pangea-font); border-radius:19px; box-shadow:var(--pangea-dialog-shadow);\n    --dsw-alias-button-primary-fill:var(--pangea-blue); --dsw-alias-button-primary-hover:var(--pangea-blue-hover);\n    --dsw-alias-label-secondary:var(--pangea-muted);\n  }\n  & > [role=presentation] > [role=dialog]:has([class$=\"_preview\"] [role=tabpanel]) { width:min(680px,92vw); max-width:92vw }\n  & > [role=presentation] > [role=dialog] [class$=\"_preview\"] [role=tabpanel] { margin:0; padding:8px 0 0; min-width:0; overflow-wrap:anywhere }\n  & > [role=presentation] > [role=dialog] [class$=\"_preview\"] p { background:#f4f7fc; padding:16px; border-radius:11px; color:var(--pangea-muted); font:400 14px/1.65 var(--pangea-font) }\n  & > [role=presentation] > :is([role=dialog],[role=alertdialog]) [class$=\"_header\"] h2 { font-size:20px; font-weight:620 }\n  & > [role=presentation] > :is([role=dialog],[role=alertdialog]) [class$=\"_footer\"] { border-top:1px solid var(--pangea-hairline); padding-top:16px }\n  & > [role=presentation] > :is([role=dialog],[role=alertdialog]) [class$=\"_footer\"] button { min-height:37px; border-radius:9px; padding-inline:17px }\n  & [data-menu-material] { border-radius:13px; font:14px/1.5 var(--pangea-font); color:var(--pangea-ink); box-shadow:0 14px 40px #10234b1c,0 2px 6px #1428510d }\n  & [data-menu-material] > [class$=\"_material\"] { background:#fcfdfffa; border:1px solid var(--pangea-hairline); border-radius:inherit }\n  & [data-menu-material] button[class*=\"_item\"]:enabled:hover { background:var(--pangea-blue-soft); color:var(--pangea-link) }\n}\n\n[data-conversation-content] { --dsw-alias-button-primary-fill:var(--pangea-blue); color:var(--pangea-ink) }\n[data-conversation-content]:has([data-pangea-hero]) { background:linear-gradient(#fff,#f4f8fe 54%,#f2f5fa) }\nheader:has([data-conversation-header-corner]) [data-conversation-header-corner] { margin-right:0 }\n[data-composer-seat] [data-pangea-hero] { color:#15213b; font:670 29px/1.1 var(--pangea-font); letter-spacing:.06em; gap:14px }\n[data-composer-seat] [data-pangea-hero] [data-pangea-mark] { --mark-size:42px }\n[data-composer-seat] [class$=\"_heroWorkspaceRow\"] :is(button[aria-label=\"选择工作区\"],button[class$=\"_seat\"]) { border-radius:8px; color:#2d415e; font-weight:540 }\n[data-composer-seat] [data-composer-card] { border:1px solid #d5deeb; border-radius:19px; box-shadow:0 3px 5px #192f5105,0 12px 30px #192f510b }\n[data-composer-seat] [data-composer-card]:focus-within { border-color:#abcafa; box-shadow:0 0 0 3px #0c73ff0c,0 9px 27px #192f5109 }\n[data-composer-card] [data-composer-placeholder] { color:#76849a }\n[data-composer-card] [data-composer-input] { font-family:var(--pangea-font) }\n[data-sidebar-right-panel] [data-dockkit-strip] { background:#edf2f9; box-shadow:inset 0 -1px 0 var(--pangea-hairline) }\n[data-dockkit-strip] [data-dockkit-tab][aria-selected=true], [data-dockkit-strip] [data-dockkit-tab-active] { background:white; color:var(--pangea-link); border-radius:8px }\n[data-dockkit-pane-body] :is([data-files-page] > :has([data-files-reload]),form:has([class*=\"_addressBox\"])) { background:#f7faff; color:#445570; border-bottom:1px solid var(--pangea-hairline) }\n[data-files-page] [data-files-entry]:hover { background:#eff5ff; border-radius:7px }\n[data-files-page] [data-files-entry][aria-selected=true] { background:#e5f0ff; color:var(--pangea-link) }\n[data-dockkit-pane-body] [class*=\"_addressBox\"] input { border:1px solid var(--pangea-control-border); border-radius:8px; background:#fff }\n[data-sidebar-terminal] { --dsw-alias-label-secondary:var(--pangea-muted); --dsw-alias-interactive-bg-active:var(--pangea-blue-soft) }\n\n/* One question at a time. Keep title, progress and the next step in view. */\n.pangea-ui.pangea-create-workspace[data-step] {\n  --step-gap: clamp(14px, 2.5vh, 27px);\n  --step-pad: clamp(20px, 2.5cqw, 38px);\n  container: analysis-form / inline-size;\n  padding: clamp(15px, 3.4vh, 36px) var(--pangea-gutter);\n  margin-inline: auto; width: 100%; max-width: 1392px;\n  font: 15px/1.5 var(--pangea-font);\n}\n.pangea-create-workspace[data-step] > .pangea-page-header {\n  max-width: 1260px; margin: 0 auto clamp(17px, 3.1vh, 32px);\n  justify-content: space-between; align-items: center;\n}\n.pangea-create-workspace[data-step] .pangea-page-heading-row { gap: 10px }\n.pangea-create-workspace[data-step] .pangea-page-header h1 { font-size: 29px; letter-spacing: .01em }\n.pangea-create-workspace[data-step] .pangea-page-actions { margin-right: 5cqw }\n.studio-progress { display: flex; gap: clamp(8px, 1.6cqw, 24px); align-items: center }\n.pangea-ui .studio-progress button {\n  display: inline-flex; align-items: center; gap: 10px; font: 520 clamp(14px,1.6cqw,18px)/1.5 var(--pangea-font);\n  white-space: nowrap; padding: 0; border: 0; color: #374660; background: transparent; min-height: 36px; border-radius: 7px;\n}\n.pangea-ui .studio-progress button:disabled { opacity: 1; cursor: default; color: #495973 }\n.pangea-ui .studio-progress button + button::before {\n  content: \"\"; display: block; width: clamp(18px, 5.4cqw, 68px); height: 1px; background: #b6c1d3; margin-right: .75cqw;\n}\n.studio-progress b {\n  width: 31px; height: 31px; corner-shape: round; font: 600 15px/1.4 var(--pangea-font); display: grid; place-items: center;\n  border: 1px solid transparent; border-radius: 50%; background: #e1e5ec; color: #45536c;\n}\n.pangea-ui .studio-progress [aria-current], .pangea-ui .studio-progress button:enabled:hover { color: var(--blue) }\n.studio-progress [aria-current] b { background: var(--pangea-blue); color: white; box-shadow: 0 0 0 2px #ffffffab }\n.studio-progress [data-done=true] b { color: var(--pangea-blue); border-color: currentColor; background: #f9fbff }\n.pangea-create-workspace[data-step] .create-frame > .panel {\n  padding: var(--step-gap) var(--step-pad); border-radius: var(--pangea-radius); box-shadow: var(--pangea-card-shadow);\n}\n.pangea-create-workspace[data-step] h2.create-heading { font-size: clamp(21px,2.1cqw,26px); line-height: 1.4; font-weight: 650; margin: 0 0 calc(var(--step-gap) * .75) }\n.pangea-create-workspace .create-target-panel h2:not(:first-child) {\n  margin-top: var(--step-gap); padding-top: calc(var(--step-gap) * .8); border-top: 1px solid var(--line);\n}\n.pangea-create-workspace .create-target-panel .studio-target {\n  grid-template-columns: minmax(225px, 31fr) minmax(0, 66fr); gap: clamp(22px,3.7cqw,46px);\n}\n.pangea-create-workspace .studio-target .field > span:first-child,\n.pangea-create-workspace .studio-objective > span:first-child { font-size: clamp(15px,1.5cqw,18px); font-weight: 540 }\n.studio-repo { display: flex; align-items: center; gap: 12px; position: relative; min-width: 0 }\n.pangea-ui .studio-repo > svg.lucide { position: absolute; left: 15px; pointer-events: none; height: 21px; width: 21px; color: #374762 }\n.pangea-ui .studio-repo .btn { min-width: 42px; min-height: 42px; padding: 7px; border-color: var(--pangea-control-border) }\n.studio-repo .btn svg { height: 20px; width: 20px }\n.pangea-create-workspace .studio-target .field :is(input,select) { font: clamp(15px,1.5cqw,18px)/1.5 var(--pangea-font); padding: 7px 14px; height: 45px }\n.pangea-create-workspace .studio-target .field select { flex: 1; padding-left: 44px }\n.studio-objective { display: flex; align-items: center; gap: 2.7cqw; margin-top: var(--step-gap); flex-wrap: wrap }\n.studio-segment { display: flex; align-items: stretch; background: #edf0f5; padding: 2px; border-radius: 10px }\n.pangea-create-workspace .studio-segment :is(label, button) {\n  position: relative; flex: 1; display: flex; align-items: center; justify-content: center; border: 0; background: none;\n  font: 500 clamp(14px,1.5cqw,18px)/1.45 var(--pangea-font); color: #304057; border-radius: 8px; white-space: nowrap;\n  min-width: clamp(95px,13cqw,150px); min-height: 37px; padding: 4px 12px; cursor: pointer;\n}\n.pangea-create-workspace .studio-segment input[type=radio] { position: absolute; inset: 0; height: 100%; width: 100%; opacity: 0; cursor: inherit }\n.pangea-create-workspace .studio-segment label:has(:disabled) { opacity: .5; cursor: default }\n.pangea-create-workspace .studio-segment :is(label:has(:checked),[aria-pressed=true]) {\n  background: white; box-shadow: 0 1px 5px #15203a1a,0 0 0 1px #15203a12; color: var(--text); font-weight: 620;\n}\n.pangea-create-workspace .studio-segment label:has(:focus-visible) { outline: 2px solid var(--pangea-blue); outline-offset: 2px }\n.studio-note { color: var(--muted); font-size: clamp(14px,1.45cqw,17px); font-weight: 400 }\n.pangea-create-workspace .choice-grid.create-scenes { grid-template-columns: repeat(3,minmax(0,1fr)); gap: 1.6cqw }\n.pangea-create-workspace .create-scenes .create-option {\n  position: relative; min-height: clamp(78px,9.2vh,99px); align-items: center; justify-content: flex-start; gap: 1.85cqw;\n  padding: 12px clamp(12px,2.2cqw,32px); color: var(--text); border-radius: 11px; background: white;\n  border: 1px solid var(--pangea-control-border);\n}\n.pangea-create-workspace .create-scenes .create-option:enabled:hover { border-color: #5898f8; background: #f6f9ff }\n.pangea-create-workspace .create-scenes .create-option.selected {\n  background: linear-gradient(115deg,#ebf3ff,#e5f0ff); border-color: var(--pangea-blue); box-shadow: inset 0 0 0 .5px var(--pangea-blue);\n}\n.pangea-create-workspace .create-scenes .create-option strong { font-size: clamp(16px,1.8cqw,21px); padding-right: 14px; margin: 0 0 4px }\n.pangea-create-workspace .create-scenes .create-option p { color: var(--muted); font-size: clamp(13px,1.38cqw,16px); margin: 0; line-height: 1.5 }\n.pangea-create-workspace .create-scenes .create-option > svg.lucide {\n  flex: none; margin: 0; width: clamp(26px,3.15cqw,38px); height: auto; color: #52627c; stroke-width: 1.9;\n}\n.pangea-create-workspace .create-scenes .create-option.selected > svg { color: var(--pangea-blue) }\n.create-scene-check { display: none; position: absolute; top: 11px; right: 13px; width: 22px; height: 22px; border-radius: 50%; background: var(--pangea-blue); color: white }\n.selected .create-scene-check { display: grid; place-items: center }\n.pangea-ui .create-scene-check svg.lucide { width: 15px; height: 15px; stroke-width: 3 }\n.pangea-create-workspace .pangea-related-repositories { border-top: 1px solid var(--line); margin-top: 7px; padding-top: 3px }\n.pangea-create-workspace .pangea-related-repositories summary { padding: 11px 2px 1px; font-size: clamp(15px,1.5cqw,18px); font-weight: 520; cursor: pointer; line-height: 1.6 }\n.pangea-related-repositories summary::marker { color: var(--muted); font-size: 13px }\n.pangea-related-repositories summary .studio-note { float: right }\n.pangea-related-repositories details[open] summary { margin-bottom: 10px }\n.pangea-related-choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(225px,100%),1fr)); max-height: 220px; overflow: auto; gap: 5px; margin-top: 10px }\n.pangea-related-choices label { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; cursor: pointer; overflow-wrap: anywhere }\n.pangea-related-choices label:hover { background: var(--soft) }\n.pangea-related-choices label:has(:checked) { color: var(--blue); background: var(--blue-soft) }\n.pangea-create-workspace[data-step] .wizard-footer {\n  position: sticky; bottom: 0; z-index: 2; padding: calc(var(--step-gap) * .8) 0 var(--step-gap);\n  background: #fff; margin: var(--step-gap) 0 calc(-1 * var(--step-gap)); flex-wrap: wrap;\n}\n.pangea-create-workspace[data-step] .wizard-footer .btn { min-height: clamp(42px,5vh,50px); padding-inline: 20px; font-size: clamp(15px,1.55cqw,18px); gap: 11px; font-weight: 540 }\n.pangea-create-workspace[data-step] .wizard-footer .btn.ghost { color: #364661; margin-left: -10px; padding-inline: 10px; border-color: transparent }\n.pangea-create-workspace[data-step] .wizard-footer .btn.primary { padding-inline: clamp(15px, 2.6cqw, 34px); margin-left: auto }\n.pangea-ui .wizard-footer .btn svg.lucide { width: 19px; height: 19px }\n.pangea-ui .wizard-footer .create-footer-note { color: var(--muted); font-size: 14px; margin-left: auto }\n.pangea-create-workspace .create-footer-note + .btn.primary { margin-left: 0 }\n.studio-context, .studio-context > div {\n  display: flex; justify-content: space-between; gap: 17px; align-items: center; min-width: 0; color: var(--muted); font-size: clamp(15px,1.5cqw,18px);\n}\n.studio-context { padding: calc(var(--step-gap) * 1.1) 1.2cqw var(--step-gap) }\n.studio-context > div { justify-content: flex-start }\n.studio-context > div > :is(span,strong) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500 }\n.studio-context > div > span:first-of-type { max-width: 34cqw; flex: none }\n.studio-context > div svg { color: #354560 }\n.studio-context > span { flex: none; white-space: nowrap }\n.pangea-create-workspace[data-step] .create-frame > .studio-materials {\n  --step-pad: clamp(24px, 3.75cqw, 50px);\n  padding-block: clamp(22px,3.4vh,40px) clamp(22px,4vh,42px);\n}\n.pangea-create-workspace[data-step] .studio-materials h2 { font-size: clamp(23px,2.6cqw,32px); margin-bottom: 10px }\n.pangea-ui .studio-caption { color: var(--muted); font-size: clamp(15px,1.55cqw,18px); margin: 0 0 clamp(18px,2.85vh,34px) }\n.studio-lead {\n  display: flex; align-items: center; gap: clamp(14px,2.4cqw,32px); min-height: clamp(106px,15.8vh,157px);\n  border-radius: 15px; background: linear-gradient(112deg,#e9f3ff, #e6f0fe); padding: 14px clamp(14px, 2.6cqw,35px);\n  margin: 0 0 var(--step-gap);\n}\n.studio-lead > div { flex: 1; min-width: 0 }\n.studio-lead strong { display: flex; align-items: center; gap: 13px; font-size: clamp(18px,2cqw,23px); font-weight: 630 }\n.pangea-ui .studio-lead p { color: var(--muted); margin: 4px 0 0; font-size: clamp(14px,1.5cqw,18px) }\n.pangea-ui .studio-lead .btn { min-height: clamp(40px,5.2vh,50px); font-size: clamp(15px,1.5cqw,18px); padding-inline: 24px; color: var(--blue); font-weight: 560; gap: 9px; border-color: #bdcbdb }\n.pangea-ui .studio-lead .btn svg { width: 19px; height: 19px }\n.pangea-ui .studio-lead .btn.primary { color: white }\n.pangea-create-workspace .studio-lead .pangea-req-tag { margin: 0; color: #9e3e00; background: #ffead5; font-weight: 520; font-size: 13px; border-radius: 6px; padding: 2px 8px }\n.pangea-create-workspace .studio-option { width: 100%; color: var(--text); background: none; border: 0; border-bottom: 1px solid var(--line); padding: 0; text-align: left }\n.pangea-create-workspace button.studio-option, .studio-option > summary {\n  display: grid; grid-template-columns: 42px minmax(126px,23%) minmax(0,1fr) 20px; align-items: center;\n  gap: 1.6cqw; min-height: clamp(52px,7.5vh,77px); padding: 10px 5px; font: 16px/1.45 var(--pangea-font); cursor: pointer; list-style: none;\n}\n.studio-option:not(:has(~ .studio-option)) { border-bottom-color: transparent }\n.studio-option > summary::-webkit-details-marker { display: none }\n.pangea-ui .studio-option svg.lucide:first-child { height: 25px; width: 25px; stroke-width: 1.65 }\n.pangea-ui .studio-option svg.lucide:last-child { height: 20px; width: 20px; color: var(--muted); transition: transform .16s ease }\n.studio-option[open] > summary > svg:last-child { transform: rotate(90deg) }\n.studio-option > summary strong, button.studio-option strong { font-size: clamp(16px,1.75cqw,21px); font-weight: 590 }\n.studio-option .studio-note { font-size: clamp(14px,1.5cqw,18px); overflow-wrap: anywhere }\n.pangea-ui :is(.studio-option > summary,button.studio-option):hover { color: var(--blue); background: #f7faff }\n.studio-option[open] > :not(summary) { margin-bottom: 22px; padding: 18px; background: #f7f9fd; border-radius: 12px }\n.pangea-ui .studio-materials .wizard-footer { padding-top: calc(var(--step-gap) * 1.12) }\n.pangea-ui .studio-tools .scope-summary { background: white; border-radius: 10px; margin-top: 12px; padding: 14px }\n.studio-tool-list { list-style: none; padding-left: 0 }\n.studio-tool-list li { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; overflow-wrap: anywhere }\n.studio-tool-list li button { margin-left: auto }\n.studio-file-group { margin-top: var(--step-gap); padding-bottom: 8px; border-bottom: 1px solid var(--line) }\n.studio-file-group > header, .studio-file, .studio-file summary { display: flex; align-items: center; gap: 12px; min-width: 0; padding-block: 10px }\n.pangea-ui .studio-file-group h3 { margin: 0; font-size: clamp(16px,1.8cqw,22px) }\n.pangea-ui .studio-file-group header .btn.link { margin-left: auto; background: none; border: 0; font-size: clamp(14px,1.5cqw,18px); padding: 0 4px; color: var(--blue) }\n.studio-count { font-size: 13px; color: #364765; padding: 2px 9px; border-radius: 7px; background: #e6eaf1; corner-shape: round; border-radius: 20px }\n.studio-file { padding-block: 0 }\n.studio-file + .studio-file { border-top: 1px solid #2031580f }\n.studio-file > details { flex: 1; min-width: 0 }\n.studio-file summary { cursor: pointer; list-style: none; font-size: clamp(14px,1.5cqw,18px); color: var(--muted); gap: 2cqw }\n.studio-file summary > strong { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); font-weight: 540; font-size: clamp(15px,1.5cqw,18px) }\n.studio-file summary > span:nth-child(3) { width: 13cqw }\n.studio-file summary > span:last-child { width: 19cqw; text-overflow: ellipsis; white-space: nowrap; overflow: hidden }\n.studio-doc { flex: none; width: 31px; height: 35px; border-radius: 6px; color: #196ee1; background: var(--blue-soft); display: grid; place-items: center }\n.studio-doc[data-type=coverage] { background: var(--green-soft); color: var(--green) }\n.studio-file .create-close { color: var(--muted); border-radius: 7px }\n.studio-file .create-close:hover { background: var(--soft); color: var(--red) }\n.studio-methods { width: fit-content; max-width: 100%; margin-bottom: var(--step-gap) }\n.studio-query, .studio-coverage-methods { min-width: 0 }\n.studio-plan { margin-top: var(--step-gap); color: var(--muted) }\n.studio-plan summary { cursor: pointer; font-weight: 540; margin-bottom: 10px }\n.pangea-ui .studio-execution .callout { border-radius: 12px }\n\n/* Vector illustrations retain their own coordinate system at each density. */\n.studio-art {\n  display:block; flex:none; position:relative; width:1.255em; height:1em;\n  font-size:clamp(70px,8.2cqw,98px); margin:0 5px;\n}\n.studio-art > svg { display:block; width:100%; height:100%; overflow:visible }\n.studio-art .pg-folder-lip { transform-origin:74px 101px }\n.studio-art .pg-sheet, .studio-art .pg-paper { transform-origin:72px 95px }\n.studio-art .pg-bar { transform-origin:70px 82px }\n.studio-art :is(.pg-folder-code,.pg-folder-branch) { transform-origin:77px 74px }\n.studio-art .pg-folder-branch, .studio-repository[data-source=git] .pg-folder-code { opacity:0; scale:.64 }\n.studio-repository[data-source=git] .pg-folder-branch { opacity:1; scale:1 }\n\n@media (max-height: 814px) {\n  .pangea-ui.pangea-create-workspace[data-step] { --step-gap: 13px; padding-block: 15px }\n  .pangea-create-workspace[data-step] > .pangea-page-header { margin-bottom: 14px }\n  .pangea-create-workspace[data-step] h2.create-heading { font-size: 20px; margin-bottom: 10px }\n  .pangea-create-workspace .create-scenes .create-option { min-height: 70px; padding-block: 9px }\n  .pangea-create-workspace[data-step] .wizard-footer .btn { min-height: 38px }\n  .studio-context { padding-block: 0 15px }\n}\n@container analysis-form (max-width: 930px) {\n  .pangea-create-workspace[data-step] .pangea-page-actions { margin: 0 }\n  .studio-progress { gap: 7px }\n  .pangea-ui .studio-progress button { font-size: 14px; gap: 6px }\n  .pangea-ui .studio-progress button + button::before { width: 3cqw; margin-right: 1cqw }\n  .studio-progress b { width: 25px; height: 25px; font-size: 13px }\n  .pangea-create-workspace .create-scenes .create-option { padding-inline: 12px; gap: 10px }\n  .pangea-create-workspace .create-scenes .create-option p { font-size: 12px }\n  .pangea-create-workspace .create-scenes .create-option > svg.lucide { width: 24px }\n  .create-scene-check { width: 17px; height: 17px; top: 8px; right: 9px }\n  .pangea-ui .studio-lead .btn, .studio-option .studio-note, .studio-lead p, .studio-context, .studio-context > div { font-size: 14px }\n  .pangea-ui .studio-lead .btn { padding-inline: 13px }\n  .studio-option strong { font-size: 16px }\n}\n@container analysis-form (max-width: 700px) {\n  .pangea-create-workspace[data-step] .create-review-row { grid-template-columns: minmax(0,1fr) auto; gap: 6px 12px }\n  .pangea-create-workspace[data-step] .create-review-row > div:nth-child(2) { grid-column: 1 / -1 }\n  .pangea-create-workspace[data-step] .create-review-row > button { grid-column: 2; grid-row: 1 }\n  .pangea-create-workspace[data-step] .pangea-page-header { gap: 10px }\n  .pangea-create-workspace[data-step] .pangea-page-actions, .studio-progress { width: 100%; justify-content: space-between }\n  .studio-progress button + button::before { display: none }\n  .pangea-create-workspace .create-target-panel .studio-target, .pangea-create-workspace .choice-grid.create-scenes { grid-template-columns: minmax(0,1fr); gap: 10px }\n  .pangea-create-workspace .create-scenes .create-option { min-height: 56px; padding: 9px 16px }\n  .pangea-create-workspace .create-scenes .create-option > div { display: flex; align-items: center; gap: 3px 12px; flex-wrap: wrap; padding-right: 15px }\n  .pangea-create-workspace .create-scenes .create-option strong { margin: 0; padding-right: 0 }\n  .pangea-create-workspace[data-step] .create-frame > .panel { --step-pad: 16px; --step-gap: 14px }\n  .pangea-ui .wizard-footer .create-footer-note { order: -1; width: 100%; margin: 0 }\n  .studio-context, .studio-lead { flex-wrap: wrap; gap: 8px }\n  .studio-lead strong { font-size: 18px }\n  .studio-lead .studio-art { font-size: 57px }\n  .studio-lead .btn { margin-left: auto }\n  .pangea-create-workspace button.studio-option, .studio-option > summary { grid-template-columns: 32px minmax(0,1fr) 20px; gap: 3px 7px }\n  .studio-option .studio-note { grid-column: 2; font-size: 13px }\n  .studio-option svg:last-child { grid-area: 1 / 3 / 3 / 4 }\n  .pangea-ui .scope-summary { flex-wrap: wrap; gap: 12px }\n  .scope-summary .scope-summary-text { min-width: 52% }\n  .scope-summary .scope-actions { margin-left: auto }\n  .pangea-ui .studio-file summary { flex-wrap: wrap }\n  .studio-file summary > span:nth-child(3) { display: none }\n  .pangea-create-workspace[data-step] .wizard-footer .btn { font-size: 14px; padding-inline: 10px; gap: 6px }\n  .pangea-create-workspace .studio-segment :is(label,button) { font-size: 14px; min-width: 0; padding-inline: 12px }\n}\n@container analysis-form (max-width: 440px) {\n  .pangea-ui .studio-progress button { flex-direction: column; gap: 3px; font-size: 12px }\n  .studio-lead .btn { width: 100%; margin-top: 8px }\n  .studio-lead .studio-art { font-size: 45px }\n  .pangea-create-workspace[data-step] .wizard-footer { gap: 6px }\n  .pangea-create-workspace[data-step] .wizard-footer .btn > svg { display: none }\n  .pangea-create-workspace[data-step] .wizard-footer .btn.ghost { padding: 6px }\n  .pangea-create-workspace[data-step] .wizard-footer .btn.primary { margin-left: auto }\n}\n\n\n/* The same import surface is used before and after the first analysis. */\n.pangea-ui.studio-repository {\n  --step-gap: clamp(16px, 2.8vh, 30px);\n  width: 100%; max-width: 1170px; margin: 0 auto; font: 15px/1.5 var(--pangea-font);\n  padding: clamp(15px,3.4vh,36px) var(--pangea-gutter); container: repository-form / inline-size;\n}\n.studio-repository .pangea-page-header { margin-bottom: var(--step-gap) }\n.studio-repository .create-import-shell {\n  padding: clamp(21px,3.6cqw,36px); display: grid; gap: var(--step-gap);\n}\n.studio-repository .studio-lead { margin: 0; min-height: clamp(98px,14vh,142px) }\n.studio-repository .studio-lead p { font-size: clamp(14px,1.65cqw,16px); line-height: 1.65 }\n.pangea-ui.studio-repository .pangea-repository-source { margin: 0; column-gap: 23px }\n.pangea-ui.studio-repository .create-import-shell .field { display: grid; margin: 0; min-width: 0; gap: 8px; font: 560 15px/1.45 var(--pangea-font); color: var(--text) }\n.studio-repository .field small { font-size: 13px; margin-left: 8px; font-weight: 400 }\n.pangea-ui.studio-repository .field :is(input,select) { height: 44px; margin: 0; font: 420 15px/1.45 var(--pangea-font); width: 100%; min-width: 0 }\n.studio-folder-input { display: flex; align-items: stretch; gap: 12px }\n.studio-folder-input .btn { min-width: max-content; color: var(--blue) }\n.studio-location { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 16px; background: #f5f8fc; border-radius: 11px; color: var(--muted); font-size: 14px }\n.studio-location span:last-child { margin-left: auto; font-size: 13px }\n.studio-location code, .studio-import-status code { background: none; font-size: 13px; overflow-wrap: anywhere; color: #26456e; padding: 0 }\n.pangea-ui.studio-repository .wizard-footer { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin: 0; padding-top: var(--step-gap); border-top: 1px solid var(--line) }\n.studio-repository .wizard-footer .btn { min-height: 44px; font-size: 16px; padding-inline: 20px }\n.studio-repository .studio-import-status { padding: 20px 0 }\n.studio-import-status code { margin-inline-start: 12px }\n@container repository-form (max-width: 660px) {\n  .studio-repository .studio-lead { flex-wrap: wrap; gap: 10px }\n  .studio-repository .studio-art { font-size: 52px }\n  .studio-repository .studio-location span:last-child { width: 100%; margin: 0 }\n}\n@container repository-form (max-width: 440px) {\n  .studio-folder-input { flex-wrap: wrap }\n  .studio-folder-input .btn { width: 100% }\n  .studio-repository .wizard-footer { flex-wrap: wrap }\n  .studio-repository .wizard-footer .btn.primary { margin-left: auto }\n}\n\n\n/* Keep the source paired with its path, then the name paired with the optional pipeline. */\n.studio-repository .studio-destination, .pangea-ui.studio-repository .pangea-repository-source {\n  display:grid; grid-template-columns:minmax(0,1fr); gap:14px 20px;\n}\n.studio-repository .studio-lead strong { overflow-wrap:anywhere }\n.studio-repository .studio-location code { min-width:0; flex:1 1 12em }\n.studio-repository .wizard-footer .studio-note { font-size:14px; line-height:1.5 }\n.studio-repository .wizard-footer .btn { flex:none }\n.studio-repository .pangea-repository-source p { color:#486387; font-size:14px }\n.studio-repository .pangea-repository-source [role=alert] { color:#b02b3c }\n.studio-repository .pangea-repository-source details { font-size:14px; color:var(--text) }\n.studio-repository .pangea-repository-source summary { color:#095fcd; cursor:pointer; width:fit-content }\n.studio-repository .pangea-repository-source details > label:not(.field) { display:flex;align-items:center;gap:8px;margin-top:9px }\n.studio-repository .pangea-repository-source [aria-label=\"打桩前自动同步\"] { width:16px; height:16px; accent-color:#0968ef }\n.studio-repository .b06-copy-progress { background:#e2efff; border-radius:10px; height:6px }\n.studio-repository .b06-copy-progress::before { border-radius:inherit; background:linear-gradient(90deg,#23bcd7,#1471ff 62%,#4a9dff) }\n.studio-repository .studio-import-status { min-width:0; padding:clamp(14px,4vh,48px) 0 }\n.studio-repository .studio-import-status p { margin:0; font-size:14px; color:var(--muted); overflow-wrap:anywhere }\n@container repository-form (min-width: 606px) {\n  .pangea-ui.studio-repository .pangea-repository-source,.studio-repository .studio-destination {\n    grid-template-columns:minmax(164px, .8fr) minmax(145px,1fr) minmax(148px,.56fr);\n  }\n  .studio-repository .pangea-repository-source > .field:nth-child(2),\n  .studio-repository .studio-destination > .field:last-child { grid-column:2 / -1 }\n  .studio-repository .pangea-repository-source .studio-branch { grid-column:1 / 3 }\n}\n@container repository-form (min-width: 606px) and (max-width: 795px) {\n  .studio-repository .studio-folder-input { gap:6px }\n  .studio-repository .studio-folder-input .btn { padding-inline:10px }\n}\n@media (max-height: 814px) {\n  .pangea-ui.studio-repository { --step-gap:15px; padding-block:16px }\n  .pangea-ui.studio-repository .create-import-shell { padding:20px 24px }\n  .pangea-ui.studio-repository .create-import-shell .field { gap:5px; font-size:14px }\n  .pangea-ui.studio-repository .field :is(input,select) { height:41px; font-size:14px }\n  .pangea-ui.studio-repository .pangea-repository-source { row-gap:10px }\n  .studio-repository .studio-lead { padding-block:9px; min-height:94px }\n  .studio-repository .studio-art { font-size:72px }\n  .studio-repository .studio-location { padding:12px 14px }\n}\n.studio-repository [data-mode=git] > p:not([role=alert]) { font-size: 13px; color: var(--muted) }\n.studio-repository [data-mode=git] .b06-button:disabled { color: #73829a; background: #f0f3f9; opacity: 1 }\n\n/* Repository browser. Native dialog places the chooser above the shell, including the navigation rail. */\n.pangea-ui .scope-dialog {\n  --inset: clamp(18px, 2.25vw, 32px);\n  box-sizing: border-box; position: fixed; inset: 0; margin: auto;\n  width: min(1152px,calc(100vw - 64px)); height: min(724px,calc(100dvh - 74px));\n  max-height: none; max-width: none; padding: 0; border: 1px solid #17233c14;\n  border-radius: 19px; color: var(--text); background: #fff;\n  box-shadow: var(--pangea-dialog-shadow);\n  overflow: hidden; text-align: left; color-scheme: light; outline: none;\n}\n.pangea-ui .scope-dialog[open] { display: flex; flex-direction: column }\n.scope-dialog::backdrop { background: var(--pangea-veil); backdrop-filter: blur(3px) }\n.scope-dialog > header, .scope-dialog > footer, .scope-browser-bar, .scope-actions, .scope-pager, .scope-summary,\n.scope-selected li, .scope-dialog .scope-enter, .scope-file, .scope-search, .scope-crumbs, .scope-crumbs span, .scope-crumbs button {\n  display: flex; align-items: center; gap: 12px; min-width: 0;\n}\n.scope-dialog > header, .scope-dialog > footer { flex: none; padding: 20px var(--inset) }\n.scope-dialog > header { align-items: flex-start; border-bottom: 1px solid var(--line); gap: 16px }\n.scope-dialog > header > svg.lucide { color: var(--blue); width: 34px; height: 34px; fill: #007aff0d; margin-top: 1px }\n.pangea-ui .scope-dialog h2 { margin: 0; font-size: clamp(21px,1.75vw,27px); font-weight: 650; line-height: 1.35 }\n.pangea-ui .scope-dialog header p { font-size: clamp(14px,1.15vw,17px); color: var(--muted); margin: 5px 0 0 }\n.scope-dialog > header > button { margin-left: auto }\n.scope-dialog > footer { border-top: 1px solid var(--line); justify-content: flex-end; padding-block: 16px }\n.scope-dialog > footer span { display: flex; align-items: center; gap: 7px; margin-right: auto; color: var(--muted); font-size: clamp(14px,1.15vw,17px) }\n.pangea-ui .scope-dialog > footer .btn { padding: 8px 22px; min-height: clamp(38px,4.7vh,47px); font-size: clamp(14px,1.2vw,18px); font-weight: 550 }\n.pangea-ui .scope-dialog :where(button:not(.btn, .link)) { color: inherit; border: 0; background: none; padding: 0; font: inherit }\n.scope-dialog button:disabled { opacity: .48; cursor: default }\n.pangea-ui .scope-dialog .scope-icon {\n  flex: 0 0 32px; width: 32px; height: 32px; color: #364461; border-radius: 8px; display: grid; place-items: center;\n}\n.pangea-ui .scope-icon svg.lucide { width: 20px; height: 20px }\n.pangea-ui .scope-dialog .scope-icon:hover:enabled, .scope-crumbs button:hover { color: var(--blue); background-color: var(--soft) }\n.scope-panes { flex: 1; display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(260px, 1fr); min-height: 0 }\n.scope-selected, .scope-browser { display: flex; flex-direction: column; min-width: 0; min-height: 0; position: relative; padding-inline: calc(var(--inset) - 9px) }\n.scope-selected { background: #f5f7fc; border-left: 1px solid var(--line) }\n.scope-browser-bar { flex: none; gap: 9px; min-height: clamp(60px,8vh,80px); border-bottom: 1px solid var(--line); padding: 8px 6px }\n.scope-browser-bar > .link { margin-left: auto; font-size: clamp(14px,1.15vw,17px); font-weight: 520 }\n.scope-crumbs { flex: 1; gap: 1px; overflow: auto; scrollbar-width: thin; font-size: clamp(14px,1.15vw,17px); font-weight: 520; white-space: nowrap }\n.scope-crumbs > * { flex: none }\n.scope-crumbs span { gap: 1px }\n.scope-crumbs span > svg.lucide { width: 13px; color: var(--muted) }\n.scope-crumbs button { gap: 6px; border-radius: 5px; padding: 4px 6px !important }\n.scope-crumbs [aria-current] { font-weight: 630; color: var(--text) }\n.pangea-ui .scope-dialog .scope-search {\n  flex: 0 1 216px; min-width: 134px; margin-left: auto; background: #eaeef5; color: #59677f; gap: 8px; border-radius: 9px; padding: 0 11px;\n}\n.pangea-ui .scope-dialog .scope-search input {\n  flex: 1; color: var(--text); appearance: auto; padding: 0; height: 36px; min-width: 0; width: 0; border: 0;\n  background: transparent; box-shadow: none; font-size: clamp(14px,1.15vw,17px); outline: none;\n}\n.scope-search:focus-within { box-shadow: 0 0 0 2px var(--pangea-blue) }\n.scope-search input::placeholder { color: #53607a }\n.pangea-ui .scope-selected ul, .pangea-ui .scope-entries {\n  flex: 1; min-height: 0; padding: 0; margin: 0; list-style: none; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin;\n}\n.scope-dialog .pangea-scope-tree-row { display: flex; align-items: center; gap: 16px; min-height: clamp(48px,5.55vh,57px); padding: 0 10px; border-bottom: 1px solid #182f5814 }\n.scope-dialog .pangea-scope-tree-row:has(button:enabled):hover { background: #f4f7fb; border-radius: 8px }\n.scope-dialog .pangea-scope-tree-row[data-picked=true] { background: #e5efff; color: #063e9f; border-radius: 8px; border-color: transparent; font-weight: 600 }\n.scope-dialog .pangea-scope-tree-row[data-picked=true]:hover { background: #dceaff }\n.pangea-ui .pangea-scope-tree-row input[type=checkbox] { flex: none; height: 18px; width: 18px; margin: 0; accent-color: var(--pangea-blue); cursor: pointer }\n.pangea-ui .scope-dialog .scope-enter, .scope-dialog .scope-file {\n  flex: 1; gap: 15px; padding: 10px 0; min-height: clamp(47px,5.5vh,56px); text-align: left; font-size: clamp(15px,1.25vw,19px); line-height: 1.45;\n}\n.scope-file { color: #66738b; margin-left: 34px }\n.scope-enter .scope-name, .scope-file .scope-name { white-space: nowrap; text-overflow: ellipsis; overflow: hidden; flex: 1 }\n.scope-enter svg { margin-left: auto; color: #69758a; flex: none }\n.pangea-ui .scope-file svg.lucide { height: 22px; width: 26px; color: #7c879b }\n.scope-folder { position: relative; display: inline-block; width: 31px; height: 21px; flex: none; border-radius: 3px; background: #3296ff; box-shadow: 0 1px 2px #1a61ac22 }\n.scope-folder::before, .scope-folder::after { content: \"\"; position: absolute; left: 0 }\n.scope-folder::before { top: -3px; width: 45%; height: 6px; border-radius: 3px 5px 0 0; background: inherit }\n.scope-folder::after { inset: 2px 0 0; border-radius: 3px; background: linear-gradient(#6ec1ff,#2389ff); box-shadow: inset 0 1px 0 #ffffff66 }\n.scope-selected .scope-browser-bar strong { font-size: clamp(16px,1.45vw,22px); font-weight: 640 }\n.scope-selected li { gap: 15px; padding: 15px 6px; border-bottom: 1px solid var(--line); color: #17223b }\n.scope-selected li > div { flex: 1; min-width: 0; overflow-wrap: anywhere }\n.scope-selected li strong { display: block; font-size: clamp(15px,1.25vw,19px); font-weight: 620 }\n.scope-selected li code, .scope-summary code { font: clamp(13px,1vw,16px)/1.5 ui-monospace,SFMono-Regular,Consolas,monospace; color: #515f76; overflow-wrap: anywhere }\n.scope-placeholder, .scope-empty { padding: 26px 10px; color: var(--muted); font-size: clamp(14px,1.15vw,17px); overflow-wrap: anywhere }\n.scope-placeholder { position: absolute; inset: 38% 12px auto; max-height: 58%; overflow: auto; text-align: center }\n.scope-placeholder .btn { margin: 10px auto; display: block }\n.scope-pager { padding: 8px 0; justify-content: space-between; font-size: 13px; color: var(--muted) }\n.scope-switch { display: none }\n.pangea-scope-picker { min-width: 0 }\n.scope-summary { padding-block: 6px 12px; gap: 20px }\n.scope-summary .scope-folder { width: 46px; height: 32px; background: #a9d1ff; margin-left: 4px }\n.scope-summary .scope-folder::after { background: linear-gradient(#c2e2ff,#76b5ff); inset: 5px 0 0; box-shadow: 0 -3px 0 -1px white }\n.scope-summary-text { flex: 1; min-width: 0; color: var(--muted); font-size: clamp(14px,1.15vw,17px) }\n.scope-summary-text > div, .scope-summary-text > div span { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 18px }\n.scope-summary-text > div span { gap: 6px; color: #48566b }\n.scope-summary-text > div span svg { color: var(--pangea-success) }\n.scope-summary-text strong { color: var(--text); font-weight: 610; font-size: clamp(15px,1.25vw,19px) }\n.scope-summary-text code { display: block; margin-top: 5px; overflow: hidden; text-overflow: ellipsis; white-space: pre }\n.scope-summary-text p { margin: 5px 0 0 }\n.scope-actions { gap: 20px }\n.scope-actions .link { font-weight: 550; font-size: clamp(14px,1.2vw,18px) }\n.pangea-scope-path-list { list-style: none; max-height: 238px; overflow: auto; margin: 10px 0; padding: 0; border: 1px solid var(--line); border-radius: 10px }\n.pangea-scope-path-list li { padding: 7px 12px; overflow-wrap: anywhere; font-size: 13px }\n.pangea-scope-path-list li:nth-child(odd) { background: #f6f8fa }\n.pangea-scope-picker .notice { margin-top: 6px }\n@media (max-width: 940px) {\n  .pangea-ui .scope-dialog { width: calc(100vw - 36px); height: calc(100dvh - 40px) }\n  .scope-browser .scope-browser-bar { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 5px }\n  .pangea-ui .scope-dialog .scope-search { width: 100%; grid-column: 1 / -1 }\n}\n@media (max-width: 720px) {\n  .scope-panes { grid-template-columns: minmax(0,1fr) }\n  .scope-panes[data-show-selected=true] .scope-browser, .scope-panes[data-show-selected=false] .scope-selected { display: none }\n  .scope-switch { display: flex; padding: 3px; margin: 9px 12px 0; border-radius: 9px; background: var(--soft) }\n  .scope-switch button { flex: 1; border-radius: 7px; min-height: 32px }\n  .scope-switch button[aria-pressed=true] { background: white; box-shadow: var(--pangea-card-shadow); color: var(--blue) }\n  .pangea-ui .scope-dialog { width: calc(100vw - 16px); height: calc(100dvh - 16px); --inset: 14px }\n  .scope-dialog > footer span { display: none }\n  .scope-dialog > header, .scope-dialog > footer { padding-block: 12px }\n}\n@media (max-height: 530px) {\n  .pangea-ui .scope-dialog { height: calc(100dvh - 16px) }\n  .scope-dialog > header, .scope-dialog > footer { padding-block: 8px }\n  .scope-dialog > header p { display: none }\n  .scope-browser-bar { min-height: 46px; padding-block: 4px }\n}\n\n.pangea-ui .scope-actions .btn { font-size: clamp(14px,1.2vw,18px); padding-inline: 18px; min-height: clamp(38px,4.7vh,46px) }\n.pangea-ui .scope-crumbs > button { max-width: min(32vw,210px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap }\n.scope-dialog .scope-crumbs button svg, .scope-dialog .scope-crumbs button span { flex: none }\n.pangea-ui .scope-crumbs svg.lucide, .pangea-ui .scope-dialog .scope-enter svg.lucide { width: 19px; height: 19px; stroke-width: 1.8 }\n.scope-dialog .scope-selected .studio-count { font-size: 16px; background: #e2e9f4; font-weight: 550 }\n.pangea-ui .scope-selected { background: linear-gradient(165deg,#f7f9fe,#edf2fc) }\n@media (max-height: 760px) {\n  .pangea-ui .scope-dialog > :is(header,footer) { padding-block: 12px }\n  .scope-dialog .pangea-scope-tree-row { min-height: 45px }\n  .pangea-ui .scope-dialog :is(.scope-enter,.scope-file) { min-height: 44px; padding-block: 7px }\n}\n\n\n/* Source and asset selection deliberately share one dialog, including its keyboard layout. */\n.library-dialog .scope-browser-bar .scope-search { flex: 1 1 205px; margin: 0 }\n.pangea-ui .library-dialog select {\n  flex: 0 1 138px; min-width: 0; height: 38px; min-height: 38px; padding: 0 8px;\n  border-color: var(--pangea-control-border); color: var(--text); background-color: #fff; font-size: 14px;\n}\n.library-item {\n  display: flex; align-items: center; gap: 14px; padding: 13px 10px;\n  cursor: pointer; border-bottom: 1px solid var(--line); color: var(--muted); font-size: 14px;\n}\n.library-item:hover { background: #f7faff; border-radius: 9px }\n.library-item:has(:checked) { background: #e6efff; border-radius: 9px; border-bottom-color: transparent }\n.library-item:has(:disabled) { opacity: .62; cursor: default }\n.library-item > div { min-width: 0; flex: 1 }\n.library-item strong, .library-dialog .scope-selected li strong { font-size: 16px; font-weight: 570; color: var(--text); overflow-wrap: anywhere }\n.library-dialog small { display: block; margin-top: 4px; font-size: 13px; color: var(--muted); overflow-wrap: anywhere }\n.pangea-ui .library-item input[type=checkbox] { width: 18px; height: 18px; flex: none }\n.pangea-ui .studio-doc svg.lucide { width: 20px; height: 20px }\n.studio-doc[data-type=design] { color: #e45f38; background: #fff0e9 }\n.studio-doc[data-type=historical_defect] { color: #a33b39; background: var(--red-soft) }\n.library-dialog .scope-placeholder strong { display: block; margin: 8px 0; font-size: 18px; color: var(--text) }\n.library-dialog .scope-placeholder svg.lucide { width: 34px; height: 34px; color: var(--blue) }\n@media (max-width: 940px) {\n  .library-dialog .scope-browser .scope-browser-bar { grid-template-columns: 1fr 1fr }\n  .library-item { gap: 8px }\n  .library-item > span:nth-last-child(2) { display: none }\n}\n@media (max-width: 720px) {\n  .library-dialog .scope-panes { grid-template-rows: minmax(0,1fr) minmax(100px,.55fr) }\n  .library-dialog .scope-selected { border: 0; border-top: 1px solid var(--line) }\n  .library-dialog .scope-selected .scope-browser-bar { min-height: 0 }\n  .library-dialog .scope-selected li { padding-block: 8px }\n}\n\n/* Light, restrained surfaces throughout the workbench and product tools. */\n:root {\n  --pangea-blue: #0968ef;\n  --pangea-blue-hover: #075ad3;\n  --pangea-link: #095fcd;\n  --pangea-blue-soft: #e7f2ff;\n  --pangea-canvas: #f2f5fa;\n  --pangea-ink: #142744;\n  --pangea-muted: #536b89;\n  --pangea-subtle: #f1f5fb;\n  --pangea-line: #dce6f3;\n  --pangea-hairline: #e4ebf5;\n  --pangea-control-border: #c9d8ee;\n  --pangea-card-shadow: 0 3px 13px #21549a06, 0 1px 2px #346ce204;\n  --pangea-radius: 15px;\n  --pg-spring: cubic-bezier(.2,.85,.23,1.16);\n  --pg-settle: cubic-bezier(.2,.82,.25,1);\n}\n/* Resolve the hotspot on the control receiving the pointer, after its local coordinates exist. */\n:where([data-pangea-page],[data-pangea-product-nav]) button,\n:where([data-pangea-assistant-new],[data-pangea-discussion-open],.ext-action) {\n  --pg-glow: radial-gradient(104px 60px at var(--pg-light-x,-180px) var(--pg-light-y,0px), var(--pg-shine,#fffb), transparent);\n}\n[data-pangea-product-nav] {\n  background: radial-gradient(90% 40% at 8% 8%, #ffffff80, transparent),\n    linear-gradient(137deg,#e4f2ff,#dcedff 38%,#e3f2ff 65%,#d5e6ff);\n  border-inline-end: 1px solid #cadff7;\n}\n[data-pangea-nav-brand] { container:pg-brand / inline-size }\n[data-pangea-nav-brand] [data-pg-home-hint] {\n  display:inline-flex; align-items:center; gap:5px; padding-inline-start:11px; border-left:1px solid #b8d4f4;\n  font:530 12px/1.2 var(--pangea-font); color:#42638a; white-space:nowrap; letter-spacing:.012em;\n}\n[data-pangea-nav-brand] [data-pg-home-hint] svg { width:14px; height:14px }\n[data-pangea-nav-brand] button:is(:hover,:focus-visible,[aria-current]) [data-pg-home-hint] { color:#075ed2 }\n@container pg-brand (max-width:228px) { [data-pangea-nav-brand] [data-pg-home-hint] { display:none } }\n[data-pangea-nav-brand] button:first-child { color:var(--pangea-ink); letter-spacing:.065em; font-size:16px }\n[data-pangea-nav-brand] button[aria-current=page] [data-pangea-mark] { box-shadow:0 3px 9px #0b69e52b,inset 0 1px 1px #fff8 }\n[data-pangea-product-nav] [data-pangea-new-session] {\n  font-size:14px; border-radius:10px; background:var(--pg-glow),#ffffff63; border-color:#b7d4fa; color:#075fd6;\n}\n[data-pangea-product-nav] [data-pangea-new-session]:hover:enabled { background:var(--pg-glow), #ffffffac; border-color:#91bdf3 }\n[data-pangea-product-nav] [data-pangea-nav-button] { color:#263f60; font-size:14px; font-weight:480; min-height:39px }\n[data-pangea-product-nav] [data-pangea-nav-icon] { color:#3368a9 }\n[data-pangea-product-nav] [data-pangea-nav-button]:hover:enabled { background:var(--pg-glow),#ffffff70; color:#0f4eac }\n[data-pangea-product-nav] [data-pangea-nav-button]:is(:hover,[data-active=true]) [data-pangea-nav-icon] { color:#076cff }\n[data-pangea-product-nav] [data-pangea-nav-button], .pangea-page-tabs button { position:relative; isolation:isolate }\n[data-pangea-product-nav] [data-pangea-nav-button][data-active=true],\n[data-pangea-page] .pangea-page-tabs button[aria-current=page] {\n  background:transparent; box-shadow:none; color:#123565; font-weight:620;\n}\n[data-pangea-nav-button][data-active=true]::before,.pangea-page-tabs button[aria-current=page]::before {\n  content:\"\"; position:absolute; inset:0; transform-origin:0 0; z-index:-1; border-radius:inherit;\n  background:linear-gradient(102deg,#ffffffeb,#f5fbffdc); box-shadow:inset 0 0 0 1px #fff,0 3px 10px #225fa409;\n  pointer-events:none;\n}\n.pangea-page-tabs button[aria-current=page]::before { background:white; box-shadow:0 1px 4px #174c9121, inset 0 0 0 1px #e1eafa }\n[data-pangea-nav-heading] { font-size:12px; font-weight:570 }\n[data-pangea-topbar] { background:#fafcff; box-shadow:inset 0 -1px 0 #dee8f6; gap:4px }\n[data-pangea-topbar-title] { padding:0 12px 0 20px; color:#213557 }\n[data-pangea-topbar-subtitle] { display:inline-block }\n[data-pangea-project] { background:#edf3fa; color:#466183; border:1px solid transparent; border-radius:7px }\n[data-pangea-project]:hover, [data-pangea-motion-control]:hover:enabled { background:#e9f2ff; color:#095fcf; border-color:#cfdef3 }\n[data-pangea-system-state] { color:#466183; margin-inline-end:8px; font-size:12px }\n[data-pangea-motion-control] {\n  height:30px; display:inline-flex; align-items:center; gap:7px; padding:0 9px; border:1px solid transparent;\n  background:transparent; color:#466183; font:500 12px var(--pangea-font); border-radius:8px; white-space:nowrap; cursor:pointer;\n}\n[data-pangea-motion-control] svg { color:#136ce6 }\n[data-pangea-motion-control] svg path:nth-child(2) { transform-origin:12px 15px; transition:transform .38s var(--pg-spring) }\n[data-pangea-motion-control][aria-pressed=true] svg path:nth-child(2) { transform:rotate(-88deg) }\n[data-pangea-motion-control]:disabled { cursor:default }\n[data-pangea-motion-control]:last-child { margin-right:16px }\n[data-pangea-topbar] button:focus-visible, [data-pangea-product-nav] button:focus-visible,\n[data-pangea-page] :where(button,summary,[tabindex=\"0\"],[role=button]):focus-visible {\n  outline:2px solid #1970de; outline-offset:-2px;\n}\n[data-pangea-page] :is(.btn,.b06-button,.b03-task-action,.pg-action,.pg-primary) {\n  border-radius:9px; font-weight:530; letter-spacing:.004em;\n}\n[data-pangea-page] :is(.btn.primary:not(.danger),.b06-button.primary,.b03-task-action-primary,.pg-primary):enabled {\n  --pg-shine:#99eaff21; color:#fff; background:var(--pg-glow),linear-gradient(180deg,#1170f4,#075dde 84%);\n  border:1px solid #0a6cfc; box-shadow:inset 0 1px 0 #ffffff59,0 2px 5px #0864ee20,0 5px 14px #005bd210;\n  font-weight:570;\n}\n[data-pangea-page] :is(.btn.primary:not(.danger),.b06-button.primary,.b03-task-action-primary,.pg-primary):enabled:hover {\n  background:var(--pg-glow),linear-gradient(180deg,#0868ee,#0758d7);\n  box-shadow:inset 0 1px 0 #ffffff70, 0 4px 11px #0963e538;\n}\n[data-pangea-page] .pangea-page-tabs { color:#435e81; background:#e8eef7; gap:2px; padding:3px }\n[data-pangea-page] .pangea-page-tabs button { font-weight:540; font-size:13px; line-height:1.55; min-height:33px; padding-inline:12px }\n[data-pangea-page] .pangea-page-tabs button span { margin-left:5px; font-variant-numeric:tabular-nums }\n[data-pangea-page] .pangea-page-heading-row h1 { font-size:clamp(21px,1.65vw,25px); letter-spacing:-.02em; color:var(--pangea-ink) }\n[data-pangea-page] .pangea-back-button { color:#496487 }\n@media(max-height:795px) {\n  [data-pangea-product-nav] [data-pangea-nav-button] { min-height:32px; padding-block:5px }\n}\n@media(max-width:980px) {\n  [data-pangea-motion-control] span { display:none }\n  [data-pangea-system-state] { margin:0 }\n  [data-pangea-topbar-title] { padding-inline:13px 6px }\n  [data-pangea-project] { max-width:24vw }\n}\n@media(max-width:660px) {\n  [data-pangea-topbar-title] { display:none }\n  [data-pangea-project] { margin-left:4px }\n  [data-pangea-motion-control] { padding-inline:4px }\n}\n\n@keyframes pg-settle { from { opacity:.2; translate:0 7px } }\n@keyframes pg-tab-in { from { opacity:.3; translate:0 4px } }\n@keyframes pg-panel-in { from { opacity:.2; translate:20px 0 } }\n@keyframes pg-dialog-in { from { opacity:.12; translate:0 8px; scale:.986 } }\n@keyframes pg-draw-check { from { stroke-dasharray:0 36 } to { stroke-dasharray:36 36 } }\n@keyframes pg-scan { 0%,100% { translate:0 0 } 25% { translate:0 -5px } 70% { translate:0 5px } }\n@keyframes pg-snap { 0%,100% { scale:1 } 38% { scale:.8 } 70% { scale:1.13 } }\n@keyframes pg-turn { to { rotate:1turn } }\n@keyframes pg-fold { from { opacity:.36; transform:rotateY(52deg) } }\n@keyframes pg-light { 50% { fill:currentColor; opacity:.36 } }\n@keyframes pg-command { 50% { translate:2.5px 0 } }\n@keyframes pg-blink { 45% { opacity:0 } }\n\n@media (prefers-reduced-motion:no-preference) {\n  :where(:root:not([data-pangea-motion=quiet])) {\n  [data-pangea-topbar-subtitle] { animation:pg-tab-in var(--pangea-motion-normal,220ms) var(--pg-settle) }\n  [data-pangea-product-nav] button, [data-pangea-topbar] button,\n  [data-pangea-page] :is(.btn,.choice,.b06-button,.b03-task-action,.pg-primary,.pg-action,.pangea-page-tabs button,.pangea-back-button,.pg-space-action,.b03-task-icon-action) {\n    transition:background-color var(--pangea-motion-fast,145ms), border-color var(--pangea-motion-fast,145ms), box-shadow var(--pangea-motion-normal,220ms), color var(--pangea-motion-fast,145ms), translate var(--pangea-motion-normal,220ms) var(--pg-settle), scale var(--pangea-motion-normal,220ms) var(--pg-spring);\n  }\n  [data-pangea-page] :is(.btn:not(.link,.ghost),.b06-button,.b03-task-action,.pg-primary,.pg-action):hover:enabled { translate:0 -1px }\n  [data-pangea-page] :is(.btn,.choice,.b06-button,.b03-task-action,.pg-primary,.pg-action,.pg-space-action,.pangea-back-button):active:enabled,\n  [data-pangea-topbar] button:active:enabled, [data-pangea-product-nav] button:active:enabled { scale:.965; translate:0 1px; transition-duration:.07s }\n  [data-pangea-page] .pangea-back-button:hover { translate:-2px 0 }\n  [data-pangea-page] :is(input,textarea,select):not([type=range]) { transition:border-color var(--pangea-motion-fast,145ms), box-shadow var(--pangea-motion-fast,145ms) }\n  [data-pangea-page] :is(.pangea-info-drawer,.pangea-result-drawer,.pangea-assistant) { animation:pg-panel-in var(--pangea-motion-slow,340ms) var(--pg-settle) }\n  [data-pangea-page] :is(dialog[open],[role=dialog]):not(.pangea-info-drawer,.pangea-result-drawer) { animation:pg-dialog-in var(--pangea-motion-normal,220ms) var(--pg-settle) }\n  [data-pangea-page] :is(.pangea-page-header,.b06-banner,.pangea-empty-state) { animation:pg-settle var(--pangea-motion-slow,340ms) var(--pg-settle) }\n  [data-pangea-page] :where(details[open]) > :where(div,section,ul,p):first-of-type { animation:pg-tab-in var(--pangea-motion-normal,220ms) var(--pg-settle) }\n  [data-pangea-page] .pangea-page-tabs button:hover:not([aria-current=page]):enabled { color:#074caa; background:#ffffff8c }\n  [data-pangea-mark] i { transition: translate var(--pangea-motion-slow,340ms) var(--pg-spring) }\n  button:hover [data-pangea-mark] i:first-child { translate:0 3px }\n  button:hover [data-pangea-mark] i:last-child { translate:0 -3px }\n  [data-pangea-nav-button] svg > *, [data-pangea-nav-button] svg, [data-pangea-icon], [data-pangea-new-session] svg,\n  [data-pangea-nav-toggle] svg { transform-origin:center; transition:translate var(--pangea-motion-slow,340ms) var(--pg-spring), rotate .35s var(--pg-spring), scale var(--pangea-motion-slow,340ms) var(--pg-settle) }\n  [data-pangea-nav-button] svg > * { transform-box:fill-box }\n  [data-pangea-nav-button]:is(:hover,:focus-visible) svg { scale:1.075 }\n  [data-pangea-nav-toggle]:hover svg { scale:.9 1.09 }\n  button:hover [data-pangea-icon=Plus], [data-pangea-new-session]:hover svg { rotate:90deg }\n  [data-destination=analysis]:is(:hover,:focus-visible) svg path:last-child,\n  button:hover [data-pangea-icon=ScanLine] path:last-child { animation:pg-scan .72s var(--pg-settle) }\n  [data-destination=injection]:hover circle, [data-destination=mcp]:hover svg { animation:pg-snap .48s ease-out }\n  [data-destination=injection]:hover circle:nth-child(3) { animation-delay:.1s }\n  [data-destination=execution]:hover path:nth-child(2) { animation:pg-draw-check .42s var(--pg-settle) }\n  [data-destination=assets]:hover path:first-child { translate:0 -2.4px }\n  [data-destination=assets]:hover path:last-child { translate:0 2.4px }\n  [data-destination=knowledge]:hover path { animation:pg-fold .46s var(--pg-settle) }\n  [data-destination=environments]:hover rect { animation:pg-light .55s ease-in-out }\n  [data-destination=environments]:hover rect:nth-child(2) { animation-delay:.14s }\n  [data-destination=skills]:hover svg { rotate:20deg }\n  [data-destination=editor]:hover svg, button:hover [data-pangea-icon=FolderPlus] { rotate:-8deg; translate:0 -1px }\n  [data-destination=terminal]:hover path:first-child { animation:pg-command .5s ease-out }\n  [data-destination=terminal]:hover path:nth-child(2) { animation:pg-blink var(--pangea-motion-slow,340ms) 2 }\n  [data-destination=browser]:hover path:nth-child(2) { scale:.4 1 }\n  [data-destination=settings]:hover circle:nth-child(3) { translate:-6px 0 }\n  [data-destination=settings]:hover circle:nth-child(4) { translate:6px 0 }\n  button:hover [data-pangea-icon=RefreshCw] { rotate:.5turn }\n  button[aria-busy=true] [data-pangea-icon=RefreshCw] { animation:pg-turn 1s linear infinite }\n  }\n}\n\n/* The in-product preference can only reduce system motion. Do not suppress\n   animation in user previews, page content rendered in a webview or the OS. */\n:root[data-pangea-motion=quiet] :is([data-pangea-shell],[data-pangea-product-nav],.pangea-ui,.pangea-model-overlay) *,\n:root[data-pangea-motion=quiet] :is([data-pangea-shell],[data-pangea-product-nav],.pangea-ui,.pangea-model-overlay) *::before,\n:root[data-pangea-motion=quiet] :is([data-pangea-shell],[data-pangea-product-nav],.pangea-ui,.pangea-model-overlay) *::after {\n  animation:none !important; transition:none !important;\n}\n\n.pg-moving-title, .pg-moving-surface {\n  position:fixed; transform-origin:top left; z-index:550; pointer-events:none;\n  box-sizing:border-box; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;\n}\n.pg-moving-surface {\n  border:1px solid #bad8fa; background:linear-gradient(105deg,#fafdff,#e1f0fffa);\n  border-radius:15px; box-shadow:0 4px 18px #1e68cb15;\n}\n.pg-moving-title { z-index:551 }\n\n[data-pg-landing=detail] .pangea-task-header h1, [data-pg-landing=title] { visibility:hidden !important }\n\n@keyframes pg-arrive-after-title {\n  0%,38% { opacity:0 }\n  to { opacity:1 }\n}\n[data-pangea-page] .pg-reading-task {\n  padding:26px; background:white; border:1px solid var(--pangea-hairline); color:#4c6383;\n  border-radius:15px; font:500 14px/1.55 var(--pangea-font); text-align:left;\n}\n[data-pangea-page] .b03-task-panel .pg-reading-task { border:0 }\n[data-pangea-page] .pg-reading-lines { display:grid; gap:14px; margin-top:22px; width:min(100%,720px) }\n[data-pangea-page] .pg-reading-lines i { height:10px; width:86%; border-radius:6px; background:#e9f1fd }\n[data-pangea-page] .pg-reading-lines i:nth-child(2) { width:68% }\n[data-pangea-page] .pg-reading-lines i:last-child { width:45% }\n@keyframes pg-read-pending { from { opacity:0 } to { opacity:1 } }\n@keyframes pg-reading-pulse { 50% { opacity:.35 } }\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) {\n    & [data-pg-landing=detail] :is(.pangea-task-context,.pangea-task-header + nav) {\n      animation:pg-arrive-after-title var(--pangea-motion-slow,340ms) ease-out both;\n    }\n    & [data-pangea-page] .pg-reading-task { animation:pg-read-pending var(--pangea-motion-fast,145ms) ease-out .1s backwards }\n    & [data-pangea-page] .pg-reading-lines i { animation:pg-reading-pulse 1.65s ease-in-out infinite }\n    & [data-pangea-page] .pg-reading-lines i:nth-child(2) { animation-delay:.12s }\n    & [data-pangea-page] .pg-reading-lines i:last-child { animation-delay:.24s }\n    & [data-pg-home-hint] svg { transition:translate var(--pangea-motion-normal,220ms) var(--pg-spring) }\n    & [data-pangea-nav-brand] button:hover [data-pg-home-hint] svg { translate:0 -1.5px }\n  }\n}\n\n/* Bookmarks are workspace scoped. Labels stay still as the icon unfolds. */\n[data-pangea-product-nav] [data-pg-shortcuts] {\n  & [data-pangea-nav-heading] { display:flex; align-items:center; justify-content:space-between }\n  & [data-pangea-nav-heading] svg { width:14px; height:14px; color:#729bd2 }\n  & button { display:flex; align-items:center; width:100%; min-height:35px; gap:12px; padding:6px 12px; border:0;\n    border-radius:9px; background:transparent; text-align:left; font:500 13px/1.45 var(--pangea-font); color:#36547b }\n  & button:is(:hover,:focus-visible) { background:var(--pg-glow),#ffffffa6; color:#0759c7 }\n  & button span { flex:auto; white-space:nowrap; text-overflow:ellipsis; overflow:hidden }\n  & button svg { flex:none; color:#437ccd }\n  & button svg:last-child { width:14px; height:14px; opacity:.36 }\n  & button:is(:hover,:focus-visible) svg:last-child { opacity:1 }\n}\n@media(prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) [data-pg-shortcuts] button {\n    animation:pg-tab-in var(--pangea-motion-slow,340ms) var(--pg-settle);\n    & svg:last-child { transition:opacity var(--pangea-motion-fast,145ms), translate var(--pangea-motion-normal,220ms) var(--pg-spring) }\n    &:is(:hover,:focus-visible) svg:last-child { translate:1px -1px }\n  }\n}\n\n/* Workbench. The panel width changes independently of the window when\n   DSH opens the tool dock, so all breakpoints below belong to this view. */\n.b06-home { container: pg-home / inline-size; min-width:0 }\n.b06-home :is(.pg-hero,.pg-recent) { margin:0 0 17px; box-sizing:border-box; font-family:var(--pangea-font); color:var(--pangea-ink) }\n.b06-home :is(.pg-hero,.pg-recent) * { box-sizing:border-box; min-width:0 }\n.b06-home :is(.pg-hero,.pg-recent) button {\n  font:inherit; line-height:1.4; color:inherit; border:0; background:transparent; padding:0;\n  display:inline-flex; align-items:center; justify-content:center; gap:6px; border-radius:8px;\n}\n.b06-home :is(.pg-hero,.pg-recent) button:disabled { opacity:.58 }\n.b06-home :is(.pg-recent,.pg-hero) svg { flex:none }\n.b06-home :is(.pg-hero,.pg-recent) :is(.pg-action,.pg-primary) {\n  min-height:36px; padding:6px 14px; border-radius:9px; font-size:13px; font-weight:560; gap:8px;\n}\n.b06-home :is(.pg-hero,.pg-recent) .pg-action {\n  background:#ffffffd9; color:#19508b; border:1px solid #b8d6fd; box-shadow:0 2px 5px #3877bf08;\n}\n.b06-home :is(.pg-hero,.pg-recent) .pg-action:hover { background:var(--pg-glow),#ecf6ff; color:#075aca; border-color:#6aa5fd }\n.b06-home .pg-hero {\n  position:relative; isolation:isolate; overflow:hidden; display:grid; grid-template-columns:minmax(0,45fr) minmax(0,55fr);\n  border:1px solid #c6dffd; border-radius:18px; box-shadow:inset 0 1px 0 #fff9,0 4px 15px #2459b105;\n  background:radial-gradient(ellipse 52% 138% at 74% 66%,#acd6ff 0%,transparent 75%),\n    linear-gradient(107deg,#f9fcff,#eaf4ff 40%,#cbe4ff 87%,#d9ecff);\n}\n.b06-home .pg-hero::before {\n  content:\"\"; position:absolute; inset:0; pointer-events:none; z-index:-1;\n  background:radial-gradient(#3482e435 .66px,transparent .87px) 0 0/13px 13px;\n  mask-image:linear-gradient(90deg,transparent 30%,#fff 75%);\n}\n.b06-home .pg-hero-info {\n  display:flex; flex-direction:column; align-items:flex-start; justify-content:center; padding:27px 0 28px 30px;\n  min-height:222px; position:relative; z-index:1;\n}\n.b06-home .pg-hero-info h2 {\n  font:670 clamp(21px,2.4cqi,27px)/1.32 var(--pangea-font); margin:15px 0 10px; color:#132b4b;\n  letter-spacing:-.016em; overflow-wrap:anywhere; max-width:100%;\n  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;\n}\n.b06-home .pg-hero-info p {\n  font-size:13px; line-height:1.65; color:#446385; max-width:100%; margin:0; overflow-wrap:anywhere;\n  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;\n}\n.b06-home .pg-hero-meta,.b06-home .pg-hero-actions { display:flex; align-items:center; gap:12px; max-width:100% }\n.b06-home .pg-hero-meta { color:#45678f; font:500 12px/1.45 var(--pangea-font); font-variant-numeric:tabular-nums }\n.b06-home .pg-hero-meta span:not(.pg-state) { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }\n.b06-home .pg-hero-meta svg { width:15px; height:15px; display:inline; margin-right:5px; vertical-align:-3px }\n.b06-home .pg-hero-actions { margin-top:21px; flex-wrap:wrap; gap:10px }\n.b06-home .pg-hero-actions svg { width:16px; height:16px }\n.b06-home .pg-hero-info:has(.pg-unit-meter) { padding-block:21px }\n.b06-home .pg-hero-info:has(.pg-unit-meter) h2 { margin:11px 0 6px }\n.b06-home .pg-unit-meter + .pg-hero-actions { margin-top:16px }\n.b06-home .pg-unit-meter { display:flex; align-items:center; gap:9px; flex-wrap:wrap; margin-top:9px; max-width:100% }\n.b06-home .pg-unit-meter > small { font-size:12px; color:#3a608f; font-variant-numeric:tabular-nums }\n.b06-home .pg-unit-meter > span { width:100px; max-width:100%; display:flex; gap:3px }\n.b06-home .pg-unit-meter i { position:relative; flex:1; background:#c7dcfc; height:6px; border-radius:2px; overflow:hidden }\n.b06-home .pg-unit-meter i::before { content:\"\"; position:absolute; inset:0; background:#1676ff; transform:scaleX(var(--fraction)); transform-origin:left center }\n.b06-home .pg-preview .pg-unit-meter > span { width:100% }\n.b06-home .pg-hero-actions .pg-primary svg:last-child:not(:first-child) { width:14px }\n.b06-home .pg-state {\n  display:inline-flex; align-items:center; justify-content:center; padding:4px 9px; font:570 12px/1.35 var(--pangea-font);\n  background:#ebf0f6; color:#536781; border-radius:7px; gap:6px; white-space:nowrap; flex:none;\n}\n.b06-home .pg-state i { width:6px; height:6px; border-radius:50%; background:currentColor; flex:none }\n.b06-home .pg-state[data-group=running] { color:#065dd1; background:#deeeff }\n.b06-home .pg-state[data-group=attention] { color:#965605; background:#fff1d8 }\n.b06-home .pg-state[data-status=failed] { color:#b63439; background:#ffebec }\n.b06-home .pg-state[data-group=completed] { color:#087455; background:#dff7ee }\n.b06-home .pg-engine { position:relative; display:grid; place-items:center; min-height:100%; isolation:isolate }\n.b06-home .pg-engine .pg-processor {\n  position:absolute; inset:0; width:100%; height:100%; z-index:0;\n  /* The visible chip is the hit area. The tracks extend to the page edge. */\n  pointer-events:none; cursor:zoom-in;\n}\n.b06-home .pg-engine .pg-processor[aria-pressed=true] { cursor:zoom-out }\n.b06-home .pg-engine .pg-processor:focus-visible:has(.pg-chip-focus) { outline:0 !important }\n.b06-home .pg-chip-focus { visibility:hidden; pointer-events:none; fill:none; stroke:#085ed6; stroke-width:2px; vector-effect:non-scaling-stroke }\n.b06-home .pg-processor:focus-visible .pg-chip-focus { visibility:visible }\n@media (forced-colors:active) { .b06-home .pg-processor .pg-chip-focus { stroke:Highlight } }\n.b06-home .pg-processor svg { height:100%; width:100%; overflow:visible; pointer-events:none }\n.b06-home .pg-engine .pg-processor .pg-chip-stack { pointer-events:visiblePainted }\n.b06-home .pg-engine .pg-processor .pg-chip-stack path { pointer-events:visiblePainted }\n.b06-home .pg-engine .pg-pin {\n  --pin:#1477ef; --aura:#e1efff; position:absolute; z-index:1;\n  background:linear-gradient(115deg,#ffffffeb,#f2f9ffeb); border:1px solid #fff;\n  box-shadow:0 3px 8px #386ab31a,0 1px 1px #4087e62e;\n  color:#244c7b; padding:6px 10px 6px 7px; gap:7px;\n  border-radius:12px; font-size:12px; font-weight:570; white-space:nowrap;\n}\n.b06-home .pg-pin > span { display:grid; place-items:center; color:var(--pin); background:var(--aura); width:24px; height:24px; border-radius:8px }\n.b06-home .pg-pin svg { width:15px; height:15px }\n.b06-home .pg-pin > i { display:block; width:6px; height:6px; margin-left:3px; border-radius:50%; background:var(--pin); box-shadow:0 0 0 4px var(--aura) }\n.b06-home .pin-0 { left:3%; top:17% }\n.b06-home .pg-engine .pin-1 { right:4%; top:27%; --pin:#06998f; --aura:#d1f7f0 }\n.b06-home .pg-engine .pin-2 { left:8%; bottom:13%; --pin:#e88a24; --aura:#fff1dc }\n.pg-processor[aria-pressed=true] .pg-plate.plate-0 { translate:0 14px }\n.pg-processor[aria-pressed=true] .pg-plate.plate-2 { translate:0 -17px }\n.pg-processor[aria-pressed=true] .pg-chip-stack { scale:.95 }\n@keyframes pg-packet { to { stroke-dashoffset:-350 } }\n@keyframes pg-float { 50% { translate:0 -3px } }\n@keyframes pg-heart { 45% { box-shadow:0 0 0 4px #1a79ff23 } }\n@keyframes pg-plate-in { from { opacity:0; translate:0 -20px } }\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) {\n    & .pg-chip-stack, & .pg-circuit, & .pg-satellites { transform-origin:0 0; transition:transform .46s var(--pg-settle), scale .39s var(--pg-settle) }\n    & .pg-circuit { transform:translate(calc(var(--dx,0) * -11px),calc(var(--dy,0) * -9px)) }\n    & .pg-satellites { transform:translate(calc(var(--dx,0) * -21px),calc(var(--dy,0) * -16px)) }\n    & .pg-chip-stack { transform:translate(calc(var(--dx,0) * 23px),calc(var(--dy,0) * 16px)) rotate(calc(var(--dx,0) * 4deg)) }\n    & .pg-plate { transition:translate .48s var(--pg-spring); animation:pg-plate-in .52s var(--pg-settle) backwards }\n    & .pg-plate.plate-1 { animation-delay:.06s }\n    & .pg-plate.plate-2 { animation-delay:.12s }\n    & .pg-processor:not([aria-pressed=true]):hover .plate-2 { translate:0 -5px }\n    & .pg-processor:not([aria-pressed=true]):hover .plate-0 { translate:0 4px }\n    & .pg-hero:is([data-running=true],:hover,:focus-within) .pg-packet { animation:pg-packet 3.5s linear infinite }\n    & .pg-hero[data-running=true] .pg-chip-stack { animation:pg-float 4.6s ease-in-out infinite }\n    & .pg-state[data-group=running] i { animation:pg-heart 2.4s ease-in-out infinite }\n    & .pg-pin { transition:translate .35s var(--pg-spring), box-shadow .25s,scale .27s var(--pg-spring); animation:pg-settle .44s .14s var(--pg-settle) backwards }\n    & .pin-1 { animation-delay:.21s }\n    & .pin-2 { animation-delay:.28s }\n    & .pg-pin:is(:hover,:focus-visible) { translate:0 -3px; box-shadow:0 8px 19px #0c5bb42d,inset 0 0 0 1px #ffffff9c }\n    & .pg-pin:active { scale:.96 }\n    & .pg-hero-info > * { animation:pg-settle .38s var(--pg-settle) backwards }\n    & .pg-hero-info h2 { animation-delay:.04s }\n    & .pg-hero-info p { animation-delay:.08s }\n    & .pg-hero-actions { animation-delay:.12s }\n    & .pg-hero-actions .pg-primary svg:last-child { transition:translate .28s var(--pg-spring) }\n    & .pg-hero-actions .pg-primary:hover svg:last-child:not(:first-child) { translate:2px 0 }\n  }\n}\n\n.b06-home .pg-recent {\n  border:1px solid #dfe9f7; border-radius:var(--pangea-radius); background:white;\n  box-shadow:var(--pangea-card-shadow); padding:17px 21px 13px; font-size:13px;\n}\n.pg-recent-heading,.pg-recent-toolbar,.pg-pagination,.pg-row-actions { display:flex; align-items:center; gap:9px }\n.b06-home .pg-recent h2 { font:640 17px/1.45 var(--pangea-font); color:var(--pangea-ink); margin:0 auto 0 0 }\n.b06-home .pg-search { display:flex; align-items:center; gap:7px; padding:0 11px; background:#f4f7fc; border:1px solid #e5ecf6; border-radius:9px; color:#748cad }\n.b06-home .pg-search svg { width:15px; height:15px }\n.b06-home .pg-search:focus-within { border-color:#78adf9; background:white; box-shadow:0 0 0 3px #0f74ff12 }\n.b06-home .pg-search input[type=search] {\n  margin:0; width:clamp(13ch,17cqi,25ch); background:none; height:31px; outline:0; padding:0; border:0;\n  color:var(--pangea-ink); font:13px var(--pangea-font); box-shadow:none;\n}\n.b06-home .pg-search input::placeholder { color:#6c829f }\n.b06-home .pg-recent .pg-sort,.b06-home .pg-row-actions button,.b06-home .pg-preview div button {\n  color:#6984a7; width:30px; height:30px; flex:none;\n}\n.b06-home .pg-recent .pg-sort[aria-pressed=true] svg { transform:scaleY(-1) }\n.b06-home .pg-recent .pg-all,.b06-home .pg-pagination button,.b06-home .pg-no-match button { color:var(--pangea-link); font-size:13px; padding:6px 8px }\n.b06-home .pg-recent .pg-all:hover,.b06-home .pg-recent .pg-sort:hover,.b06-home .pg-row-actions button:is(:hover,[aria-expanded=true]),\n.b06-home .pg-pagination button:hover:enabled,.b06-home .pg-preview div button:hover { color:#0868ea; background:#edf5ff }\n.b06-home .pg-recent-toolbar { justify-content:space-between; gap:12px; margin:13px 0; flex-wrap:wrap }\n.b06-home .pg-recent-toolbar > span { color:var(--pangea-muted); font-size:12px; font-variant-numeric:tabular-nums }\n.b06-home .pg-filters { display:flex; padding:3px; border-radius:10px; background:#f0f4fa; gap:2px; max-width:100%; overflow-x:auto; scrollbar-width:thin }\n.b06-home .pg-filters button { padding:6px clamp(8px,1.1cqi,15px); font:540 12px/1.45 var(--pangea-font); color:#4f6481; flex:none; gap:4px; white-space:nowrap }\n.b06-home .pg-filters button svg { width:14px; height:14px }\n.b06-home .pg-filters button:hover { background:#ffffff91; color:#1856a7 }\n.b06-home .pg-filters [aria-pressed=true] { background:white; color:#065dd1; box-shadow:0 1px 4px #14457f20 }\n/* Keep the text at its final measure throughout the reveal. A collapsing\n   grid track must not reflow a preview into a stack of single characters. */\n.pg-recent-body { display:grid; grid-template-columns:minmax(0,1fr) 0px; align-items:start; container:pg-split / inline-size }\n.pg-recent-body[data-open=true] { grid-template-columns:minmax(0,1fr) clamp(234px,30.6%,352px) }\n.pg-list-pane { container:pg-table / inline-size }\n.b06-home .pg-task-table { width:100%; table-layout:fixed; border-collapse:separate; border-spacing:0; font-size:13px; text-align:left; margin:0; border:none }\n.b06-home .pg-task-table :is(th,td) { text-align:left; padding:9px 10px; height:54px; color:#213d61; vertical-align:middle; background:none; border:0; overflow-wrap:anywhere }\n.b06-home .pg-task-table th { font:540 12px/1.4 var(--pangea-font); color:#546b8c; background:#f4f7fb; height:34px; padding-block:7px; white-space:nowrap }\n.pg-task-table th:nth-child(1) { width:30% }\n.pg-task-table th:nth-child(2) { width:19% }\n.pg-task-table th:nth-child(3) { width:14% }\n.pg-task-table th:nth-child(4) { width:14% }\n.pg-task-table th:nth-child(5) { width:13% }\n.pg-task-table th:nth-child(6) { width:10% }\n.b06-home .pg-task-table :is(th,td):last-child { text-align:center; width:max(84px,9%) }\n.b06-home .pg-task-table :is(td,th):first-child { border-radius:8px 0 0 8px; padding-left:14px }\n.b06-home .pg-task-table :is(td,th):last-child { border-radius:0 8px 8px 0 }\n.b06-home .pg-task-table tr + tr td { border-top:1px solid #e8eef8 }\n.b06-home .pg-task-table tbody tr:is(:hover,:focus-within,[data-preview=true]) td { background:#f1f7ff }\n.pg-task-table :is(.pg-scope,.pg-repo,.pg-when,.pg-task-name > span:last-child) { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }\n.b06-home .pg-task-table .pg-task-name { font-weight:590; color:var(--pangea-ink); gap:11px; max-width:100%; text-align:left }\n.b06-home .pg-task-table .pg-task-name:hover:enabled { color:#075fcf }\n.b06-home .pg-recent .pg-glyph { flex:none; width:33px; height:33px; border-radius:10px; display:grid; place-items:center }\n/* A task keeps its accent across Recent tasks, Preview and the full catalog. */\n[data-pangea-page] :is(.pg-recent .pg-glyph,.pangea-task-row .b03-task-icon)[data-accent] {\n  color:#1265ce; background:#e9f3ff;\n  &[data-accent=sea] { color:#007f77; background:#e0f7f4 }\n  &[data-accent=sun] { color:#a95d08; background:#fff2dc }\n  &[data-accent=sky] { color:#087da3; background:#e0f6ff }\n  &[data-accent=coral] { color:#b14d3b; background:#ffede8 }\n}\n.b06-home .pg-task-table .pg-record { min-height:29px; color:#095fcd; font-size:12px; font-weight:580; gap:3px; max-width:100%; text-align:left; overflow-wrap:anywhere }\n.pg-task-table .pg-record svg { width:14px; height:14px }\n.pg-repo { font-weight:530 }\n.pg-scope,.pg-when { color:#586e8e; font:12px/1.55 var(--pangea-font); font-variant-numeric:tabular-nums }\n.pg-row-actions { justify-content:center; gap:3px }\n.b06-home .pg-row-actions .pg-star:is([aria-pressed=true],:hover) { color:#e8980d }\n.b06-home .pg-recent .pg-no-match { display:flex; align-items:center; justify-content:center; min-height:92px; color:var(--pangea-muted); flex-wrap:wrap }\n.pg-recent .pg-pagination { justify-content:flex-end; border-top:1px solid var(--pangea-hairline); padding-top:8px; color:var(--pangea-muted); font-variant-numeric:tabular-nums }\n.pg-preview-slot { overflow:clip; min-width:0 }\n.pg-row-actions button { scroll-margin-block:12px }\n.pg-preview {\n  /* Even with a long repository path and a diagnostic, the task switcher\n     and navigation actions remain available within the workspace. */\n  display:grid; grid-template-rows:auto minmax(0,1fr) auto auto;\n  max-height:max(286px,calc(100dvh - 138px));\n  width:calc(clamp(234px,30.6cqi,352px) - 15px); margin-left:15px; padding:12px 16px 15px; border:1px solid #cfe3fe;\n  border-radius:13px; background:linear-gradient(135deg,#f7fbff,#eef6ff); overflow-wrap:anywhere;\n}\n.pg-preview:focus-visible { outline:2px solid #78afff; outline-offset:-2px }\n.pg-preview-head,.pg-preview-meta { display:flex; align-items:center; margin-bottom:9px; flex-wrap:wrap }\n.pg-preview-head { border-bottom:1px solid var(--pangea-line); padding-bottom:7px; color:#456180 }\n.pg-preview-head b { color:var(--pangea-ink); font-size:14px; margin-right:auto }\n.pg-preview-head small { font-variant-numeric:tabular-nums; font-size:12px }\n.pg-preview-meta { justify-content:space-between; gap:6px; margin-top:13px }\n.b06-home .pg-preview-head button[disabled] { opacity:.42 }\n.b06-home .pg-preview .pg-preview-issue { padding:6px 8px; background:#fff5e5; color:#90501c; border-radius:7px }\n.pg-preview-main {\n  min-height:0; padding-bottom:4px; overflow-y:auto; scrollbar-width:thin;\n  scrollbar-color:#84addd transparent;\n}\n.pg-preview-main:focus-visible { outline:2px solid #216edf; outline-offset:-2px; border-radius:6px }\n.pg-preview strong { font-size:15px; line-height:1.55 }\n.b06-home .pg-preview p { font-size:12px; line-height:1.5; color:#4f6683; margin:4px 0 }\n.pg-preview > button { margin-top:9px; width:100% }\n.pangea-companion .b06-home .b06-metric[data-glyph=ScanLine] .b06-icon { background:#ddf5fc; color:#147397 }\n.pangea-companion .b06-home .b06-metrics { margin-bottom:17px; border:1px solid var(--pangea-hairline); box-shadow:var(--pangea-card-shadow) }\n.pangea-companion .b06-home .b06-metric { min-height:47px; gap:10px; padding-inline:clamp(10px,2cqi,24px) }\n.pangea-companion .b06-home .b06-metric strong { font-size:20px; line-height:1.25; color:var(--pangea-ink); font-variant-numeric:tabular-nums }\n.pangea-companion .b06-home .b06-metric > div { gap:1px }\n.pangea-companion .b06-home .b06-panel { border-color:var(--pangea-hairline); box-shadow:var(--pangea-card-shadow); border-radius:var(--pangea-radius) }\n.pangea-companion .b06-home .b06-panel:is(button):hover { border-color:#b6d6ff; background:#fafdff }\n.pangea-companion .b06-home .b06-attention p { color:#4e6686; line-height:1.65; font-size:13px }\n.pangea-companion .b06-home .b06-attention .b06-row .b06-badge { color:#8a4a08; background:#fff2d9 }\n.pangea-companion .b06-home .b06-section-head small { font-size:12px; color:#506986 }\n.pangea-companion .b06-home .b06-section-head h2 { color:var(--pangea-ink); font-size:16px }\n/* Carry the two report rows and the source summary side by side on a quiet workbench. */\n.b06-home .b06-home-grid .b06-stack { min-width:0; gap:16px }\n.pangea-companion .b06-home .b06-home-grid { gap:16px }\n.pangea-companion .b06-home .b06-home-grid .b06-panel { padding:19px 21px; min-width:0 }\n.b06-home .b06-home-grid .b06-section-head { cursor:pointer; gap:14px; min-width:0 }\n.b06-home .b06-home-grid .b06-section-head h2 { flex:none; margin:0; gap:7px }\n.b06-home .b06-home-grid .b06-section-head small { margin-inline-start:auto; text-align:right }\n.b06-home .b06-home-grid .b06-panel[open] > summary { border-bottom-color:#e3ebf6; padding-bottom:12px; margin-bottom:4px }\n.pangea-companion .b06-home .b06-report { align-items:center; border-radius:8px; padding:12px 5px; gap:11px }\n.pangea-companion .b06-home .b06-report > span:first-child { width:36px; height:36px; background:#e9f4ff; color:#096be9; border-radius:10px }\n.pangea-companion .b06-home .b06-report > svg { width:15px; height:15px; color:#406da0 }\n.pangea-companion .b06-home .b06-report .b06-meta { margin-top:3px }\n.pangea-companion .b06-home .b06-report:is(:hover,:focus-visible) { background:#f2f8ff }\n.b06-home .pg-other-reports > summary {\n  color:#095fcd; border-radius:8px; list-style:none; display:flex; align-items:center;\n  gap:6px; cursor:pointer; font:540 13px/1.5 var(--pangea-font); padding:8px 4px;\n}\n.b06-home .pg-other-reports > summary svg { width:15px; height:15px }\n.b06-home .pg-other-reports[open] > summary svg { rotate:90deg }\n.b06-home .pg-other-reports > summary:hover { background:#f2f8ff }\n.b06-home .pg-other-reports > div { max-height:clamp(225px,40vh,420px); overflow-y:auto; overscroll-behavior:contain; padding:0 5px 4px; scrollbar-width:thin }\n.pangea-companion .b06-home .b06-repo { background:#f3f7fd; border-radius:10px; margin-top:13px; border:1px solid #e2ecfa }\n.pangea-companion .b06-home .b06-repo .b06-row { overflow-wrap:anywhere; color:#274766 }\n.pangea-companion .b06-home .b06-repo .b06-row svg { color:#0d6df1; flex:none }\n.pangea-companion .b06-home .b06-repo-note { font-size:13px; color:#506784; line-height:1.65; margin-block:10px }\n.pangea-companion .b06-home .b06-shortcuts .b06-panel { padding:15px 16px; gap:11px; border-radius:14px }\n.pangea-companion .b06-home .b06-shortcuts .b06-panel:last-child .b06-icon { color:#05786d; background:#dff6f3 }\n@container pg-home (min-width:765px) {\n  .pangea-companion .b06-home .b06-home-grid[data-balanced=true] { grid-template-columns: minmax(0,1fr) minmax(0,1.07fr) }\n}\n@container pg-home (max-width:900px) {\n  .pangea-companion .b06-home .b06-home-grid .b06-panel { padding:15px 16px }\n  .b06-home .b06-section-head { flex-wrap:wrap }\n  .b06-home .b06-home-grid .b06-section-head small { margin-left:0; text-align:left }\n  .pangea-companion .b06-home .b06-home-grid .b06-shortcuts { grid-template-columns:1fr }\n  .pangea-companion .b06-home .b06-home-grid .b06-shortcuts .b06-panel { padding:12px 14px }\n}\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) .b06-home .b06-home-grid {\n    & .b06-report { transition:background-color .17s }\n    & .b06-report > svg, & .b06-shortcut .b06-icon, & summary svg { transition:translate .28s var(--pg-spring),rotate .32s var(--pg-settle),transform .32s var(--pg-settle) }\n    & .b06-report:is(:hover,:focus-visible) > svg { translate:2px 0 }\n    & .b06-shortcut:is(:hover,:focus-visible) .b06-icon { translate:0 -2px; rotate:-4deg }\n    @supports (interpolate-size:allow-keywords) {\n      & details::details-content {\n        interpolate-size:allow-keywords; overflow:clip; block-size:0; opacity:0;\n        transition:block-size .3s var(--pg-settle), opacity .18s, content-visibility .3s allow-discrete;\n      }\n      & details[open]::details-content { block-size:auto; opacity:1 }\n    }\n  }\n}\n@container pg-table (max-width:790px) {\n  .pg-task-table :is(th,td):nth-child(5) { display:none }\n  .pg-task-table th:nth-child(3),.pg-task-table th:nth-child(4) { width:16% }\n  .b06-home .pg-task-table :is(td,th) { padding-inline:7px }\n}\n@container pg-table (max-width:615px) {\n  .pg-task-table :is(th,td):nth-child(2) { display:none }\n  .pg-task-table th:nth-child(3),.pg-task-table th:nth-child(4) { width:23% }\n  .pg-task-table th:nth-child(1) { width:36% }\n  .b06-home .pg-task-table .pg-glyph { display:none }\n}\n@container pg-table (max-width:430px) {\n  .pg-task-table :is(th,td):nth-child(4) { display:none }\n  .b06-home .pg-task-table :is(td,th):first-child { padding-left:5px }\n}\n@container pg-home (max-width:960px) {\n  .b06-home .pg-engine .pg-pin { padding:5px 7px; font-size:11px; gap:4px }\n  .b06-home .pg-pin i { display:none }\n  .b06-home .pg-engine .pin-2 { left:4% }\n  .b06-home .pg-hero-info { min-height:202px; padding:23px 0 23px 22px }\n  .b06-home .pg-hero-meta { gap:8px }\n  .b06-home .pg-hero-actions button { padding-inline:10px }\n}\n@container pg-home (max-width:810px) {\n  .b06-home .pg-engine .pg-pin { font-size:12px; padding:4px 7px 4px 5px; gap:5px; border-radius:10px }\n  .b06-home .pg-engine .pg-pin span { width:19px; height:21px; border-radius:6px }\n  .b06-home .pg-engine .pg-pin svg { width:13px; height:13px }\n  .b06-home .pg-engine .pin-0 { left:0; top:12% }\n  .b06-home .pg-engine .pin-1 { right:3%; top:19% }\n  .b06-home .pg-engine .pin-2 { left:2%; bottom:12% }\n  .b06-home .pg-hero { grid-template-columns:minmax(0,49fr) minmax(0,51fr) }\n  .b06-home .pg-recent { padding:14px }\n  .b06-home .pg-recent-toolbar > span { display:none }\n  .pg-preview { padding:11px 12px 13px }\n}\n@container pg-home (max-width:661px) {\n  .pg-recent-body,.pg-recent-body[data-open=true] { grid-template-columns:minmax(0,1fr) }\n  .pg-preview { width:auto; margin:10px 0 0 }\n}\n@container pg-home (max-width:590px) {\n  .b06-home .pg-hero { grid-template-columns:minmax(0,1fr) }\n  .b06-home .pg-hero-info { padding:19px; min-height:0 }\n  .b06-home .pg-engine { display:flex; gap:6px; padding:0 16px 16px; flex-wrap:wrap; min-height:0 }\n  .b06-home .pg-engine .pg-processor { display:none }\n  .b06-home .pg-engine .pg-pin { position:relative; inset:auto; justify-content:flex-start; min-height:33px }\n  .b06-home .pg-recent-heading { flex-wrap:wrap }\n  .b06-home .pg-search { order:4; width:100% }\n  .b06-home .pg-search input[type=search] { width:100% }\n  .b06-home .pg-hero-actions { gap:6px }\n  .b06-home .pg-hero-actions .pg-primary svg:last-child:not(:first-child) { display:none }\n}\n@container pg-home (min-width:430px) and (max-width:590px) {\n  .b06-home .pg-hero-info { padding-right:32% }\n  .b06-home .pg-engine { position:static; z-index:2 }\n  .b06-home .pg-engine .pg-processor {\n    display:block; position:absolute; inset:8px 0 auto auto; width:32%; height:calc(100% - 63px);\n  }\n  /* The circuit still spans 60% of the hero. Keep the focus box and hit\n     target inside the last 32%, centered on the processor itself. */\n  .b06-home .pg-engine .pg-processor svg {\n    position:absolute; top:0; width:187.5%; left:-43.75%;\n    mask-image:linear-gradient(90deg,transparent,#fff 31%);\n  }\n}\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) {\n    & .pg-recent-body { transition:grid-template-columns .34s var(--pg-settle) }\n    & .pg-preview { animation:pg-panel-in .3s var(--pg-settle) }\n    & .pg-preview-main { animation:pg-tab-in .26s var(--pg-settle) }\n    & .pg-unit-meter i::before { transition:transform .28s var(--pg-settle) }\n    & .pg-recent :is(button,td), & .b06-home .b06-shortcut { transition:background-color .16s,border-color .16s,color .16s,translate .27s var(--pg-settle),scale .25s var(--pg-spring) }\n    & .pg-recent :is(.pg-glyph,.pg-record svg,.pg-sort svg) { transition:transform .31s var(--pg-spring),translate .22s var(--pg-settle) }\n    & .pg-task-name:hover .pg-glyph { transform:scale(1.06) rotate(-6deg) }\n    & :is(.pg-task-name,.b03-task-icon) svg > * {\n      transition:translate .27s var(--pg-spring),scale .27s var(--pg-spring),rotate .27s var(--pg-settle);\n      transform-box:fill-box; transform-origin:center;\n    }\n    & :is(.pg-task-name,.pangea-task-row):is(:hover,:focus-within) {\n      & [data-pangea-icon=Exchange] path:first-child { translate:1.7px 0 }\n      & [data-pangea-icon=Exchange] path:last-child { translate:-1.7px 0 }\n      & [data-pangea-icon=Messages] path:last-child { translate:1px -1px; scale:1.12 }\n      & [data-pangea-icon=Database] ellipse { translate:0 -1.6px }\n      & [data-pangea-icon=Network] rect:nth-child(2) { translate:0 -1.5px }\n      & [data-pangea-icon=Network] rect:last-child { translate:1px 0 }\n      & [data-pangea-icon=Network] rect:nth-last-child(2) { translate:-1px 0 }\n      & [data-pangea-icon=LockKeyhole] circle { scale:1.6 }\n      & [data-pangea-icon=Copy] path { translate:-1px -1px }\n      & [data-pangea-icon=Copy] rect { translate:1px 1px }\n    }\n    & .pg-record:hover svg { translate:2px -2px }\n    & .pg-star[aria-pressed=true] svg { animation:pg-snap .36s ease-out }\n    & .pg-recent button:active:enabled { scale:.96 }\n    & .b06-home .b06-shortcut:hover { translate:0 -2px }\n    & .pg-recent,.b06-home .b06-metrics { animation:pg-settle .35s .08s var(--pg-settle) backwards }\n  }\n}\n\n/* Page-specific refinements within the existing DSH panels. */\n\n/* Shared selectors span the two task navigators, which intentionally have\n   separate lifecycles for running and completed analyses. */\n[data-pangea-page] :is(.kl-nav nav,.b03-overview-nav,.task-tabs,nav[aria-label=\"PANGEA 分析页面\"],.pangea-asset-tabs,.pangea-asset-detail-subtabs,.b03-task-filters,.pg-filters) {\n  & > button { isolation:isolate; position:relative; border-radius:8px }\n  & > button:is([aria-current=page],[aria-pressed=true],[aria-selected=true]) {\n    background:transparent !important; box-shadow:none !important;\n    color:var(--pangea-ink) !important; border-color:transparent !important;\n  }\n  & > button:is([aria-current=page],[aria-pressed=true],[aria-selected=true])::before {\n    content:\"\"; position:absolute; z-index:-1; inset:0; transform-origin:0 0; background:white;\n    border-radius:inherit; box-shadow:0 1px 4px #15498221, inset 0 0 0 1px #e0eafa; pointer-events:none;\n  }\n}\n[data-pangea-page] :is(.pg-filters,.b03-task-filters) > button[aria-pressed=true] { color:#0861d1 !important }\n[data-pangea-page=analysis] .pangea-companion[data-workflow] {\n  & .pangea-task-header { margin-bottom:12px }\n  & .pangea-task-header .pangea-page-header { margin-bottom:5px; align-items:flex-start }\n  & .pangea-task-header h1 { font-size:clamp(21px,1.6vw,24px); letter-spacing:-.02em; line-height:1.45; text-wrap:pretty }\n  & .pangea-task-context { font-size:12px; margin-left:40px; color:#587296 }\n  & .pangea-task-header .pangea-page-actions { gap:7px }\n  & .pangea-task-header button:not(.pangea-back-button) { font-size:13px }\n  & .pangea-task-header .pangea-info-button { color:#476185; border-radius:8px }\n  & .pangea-task-header .pangea-info-button:hover { background:#e7effb; color:#1464cd }\n  & :is(.task-tabs,.b03-overview-nav,nav[aria-label=\"PANGEA 分析页面\"]) {\n    background:#e7eef8 !important; padding:3px !important; border:none !important; gap:2px !important; display:flex; align-items:center;\n    width:fit-content; overflow-x:auto; scrollbar-width:thin; flex-wrap:nowrap; max-width:100%; border-radius:11px;\n  }\n  & :is(.task-tabs,.b03-overview-nav,nav[aria-label=\"PANGEA 分析页面\"]) > button {\n    padding:6px 12px !important; min-height:33px; border:0 !important; border-radius:8px; font-size:13px !important;\n    line-height:1.45 !important; white-space:nowrap; flex:none; gap:5px; font-weight:540;\n  }\n  & :is(.task-tabs,.b03-overview-nav,nav[aria-label=\"PANGEA 分析页面\"]) > button:not([aria-current=page]) { color:#495f7e !important }\n  & :is(.task-tabs,.b03-overview-nav,nav[aria-label=\"PANGEA 分析页面\"]) > button:not([aria-current=page]):hover { background:#ffffffa8 !important; color:#1258b5 !important }\n  & .pangea-task-row td { border-color:var(--pangea-hairline) }\n  & .pangea-task-row:is(:hover,:focus-within) td { background:#f3f8ff }\n  & .b03-task-repository small.pangea-preview-title { font-size:12px; color:#506986; line-height:1.45 }\n  & .b03-task-stat[aria-pressed=true] { color:var(--pangea-link) }\n  & .b03-task-controls .b03-task-filters { background:#eef3fb }\n  & .b03-task-panel, & .b03-overview-card { border-color:var(--pangea-hairline); border-radius:var(--pangea-radius) }\n  & .b03-task-first-use-steps > div { position:relative; padding-left:43px }\n  & .b03-task-first-use-steps > div > span { position:absolute; left:0; top:1px; width:33px; height:33px; background:#e7f2ff; color:#135bb8; display:grid; place-items:center; border-radius:10px; font-weight:600 }\n  & .b03-task-first-use-steps > div:nth-child(2)>span { color:#087367; background:#e5f7f2 }\n  & .b03-task-first-use-steps > div:nth-child(3)>span { color:#955411; background:#fff3df }\n  & .b03-overview-summary strong { color:var(--pangea-ink); font-variant-numeric:tabular-nums }\n  & .b03-overview-summary > div { position:relative }\n  & .b03-overview-summary > div:nth-child(2) { border-color:var(--pangea-line) }\n  & .b03-overview-summary > div small { color:var(--pangea-muted) }\n}\n@container pangea-panel (max-width:710px) {\n  [data-pangea-page=analysis] .pangea-companion[data-workflow] {\n    & .pangea-task-header .pangea-page-header { display:grid; grid-template-columns:minmax(0,1fr); gap:7px }\n    & .pangea-task-header .pangea-page-actions { flex-wrap:wrap }\n    & .pangea-task-context { margin-left:0 }\n    & .b03-task-first-use-steps > div { padding-left:0 }\n    & .b03-task-first-use-steps > div > span { position:static; margin-bottom:7px }\n  }\n}\n[data-pangea-page] .pangea-ui.pangea-create-workspace {\n  & .studio-progress button + button::before {\n    height:2px; border-radius:2px;\n    background:linear-gradient(90deg,#70b8ff,#1575fb) left center/0 100% no-repeat,#d6e2f2;\n  }\n  & .studio-progress button:is([data-done=true],[aria-current=step])::before { background-size:100% 100% }\n  & .studio-progress b { font-size:14px; color:#47688b; background:#e2ebf8 }\n  & .studio-progress [aria-current=step] b { color:white; background:linear-gradient(145deg,#0c70f6,#075cdb); box-shadow:0 3px 8px #1974ed2b }\n  & .studio-progress [data-done=true] b { color:var(--pangea-link); background:white; border-color:#97c4fb }\n  & .create-frame { --pg-enter:15px }\n  &[data-direction=back] .create-frame { --pg-enter:-15px }\n  & .create-frame > .panel { border:1px solid var(--pangea-hairline) }\n  & .create-scenes .create-option { border-radius:13px; background:#fbfdff; border-color:#d7e4f5 }\n  & .create-scenes .create-option:enabled:hover { border-color:#81b8fb; background:#f6faff }\n  & .create-scenes .create-option.selected {\n    border-color:#1d7bf6; background:linear-gradient(110deg,#f3f9ff,#e0efff);\n    box-shadow:inset 0 0 0 1px #1d7bf6,0 3px 10px #3489ff0c;\n  }\n  & .studio-segment { background:#edf2f9 }\n  & .studio-segment label:has(:focus-visible) { outline:2px solid #1d7bf6; outline-offset:-2px }\n  & .studio-lead {\n    border:1px solid #d2e6ff; background:radial-gradient(160px 90% at 8% 2%,#fff9,transparent),\n      linear-gradient(113deg,#edf7ff,#dfedff 54%,#e1f5ff);\n    position:relative; isolation:isolate;\n  }\n  & .studio-lead::after {\n    content:\"\"; position:absolute; inset:0 0 0 62%; pointer-events:none; z-index:-1; border-radius:inherit;\n    background:radial-gradient(circle,#2895e840 .9px,transparent 1.3px) right center / 13px 13px;\n    mask-image:linear-gradient(105deg,transparent, #fff);\n  }\n  & .studio-location { background:#f3f8ff; border:1px solid #e0ebfb }\n  & .studio-context { color:var(--pangea-muted) }\n  & .wizard-footer { border-color:var(--pangea-hairline) }\n}\n@keyframes pg-bar-rise { from { scale:1 .22 } }\n@keyframes pg-plot { from { stroke-dasharray:88; stroke-dashoffset:88 } to { stroke-dasharray:88; stroke-dashoffset:0 } }\n@keyframes pg-file-slide {\n  0%,100% { translate:0 2px; rotate:0deg }\n  25% { translate:4px -9px; rotate:5deg }\n  62% { translate:0 6px; rotate:-2deg }\n}\n@keyframes pg-stage-in { from { opacity:.38; translate:var(--pg-enter,12px) 0 } }\n@keyframes pg-stage-dot { from { scale:.77 } 65% { scale:1.08 } }\n@keyframes pg-book-open { 0% { transform:rotateY(34deg) } 100% { transform:rotateY(0deg) } }\n@media(prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) [data-pangea-page] {\n    & :is(.task-tabs,.b03-overview-nav,.pangea-asset-tabs,.pangea-asset-detail-subtabs,.b03-task-filters,.pg-filters) button {\n      transition:color .16s, background-color .16s, box-shadow .22s;\n    }\n    & .pangea-task-row :is(.b03-task-icon,td,.b03-task-title) { transition:background-color .16s, color .16s, translate .28s var(--pg-settle), rotate .32s var(--pg-spring) }\n    & .pangea-task-row:hover .b03-task-icon { rotate:-6deg; translate:0 -1px }\n    & .b03-task-title:hover { color:var(--pangea-link); translate:2px 0 }\n    & .b03-task-first-use-steps > div, & .b03-overview-card, & .b03-task-panel, & .b05-card { animation:pg-settle .32s var(--pg-settle) backwards }\n    & :is(.b03-task-first-use-steps>div,.b03-overview-card,.b05-card):nth-child(2) { animation-delay:.045s }\n    & .b03-task-first-use-steps>div:nth-child(3) { animation-delay:.09s }\n    & .pangea-create-workspace .create-frame > .panel { animation:pg-stage-in .32s var(--pg-settle) }\n    & .studio-progress button::before { transition:background-size .32s var(--pg-settle) }\n    & .studio-progress button[aria-current] b { animation:pg-stage-dot .36s var(--pg-settle) }\n    & .studio-progress button[data-done=true] svg path { animation:pg-draw-check .38s var(--pg-settle) }\n    & .studio-progress b { transition:color .15s,background-color .22s,box-shadow .24s }\n    & .studio-segment label, & .create-scenes .create-option { transition:border-color .17s,box-shadow .22s,background-color .18s,translate .24s var(--pg-settle) }\n    & .create-scenes .create-option:hover:enabled { translate:0 -2px }\n    & .create-scenes .create-option:active:enabled { translate:0 0 }\n    & .create-option svg { transition:scale .3s var(--pg-spring),rotate .31s var(--pg-spring) }\n    & .create-option[aria-pressed=true] > svg:first-child { scale:1.04 }\n    & .create-option:hover [data-pangea-icon=GitBranch] { rotate:-9deg }\n    & .create-option:hover [data-pangea-icon=ShieldAlert] path:first-child { animation:pg-draw-check .33s ease-out }\n    & .create-option:hover [data-pangea-icon=ChartNoAxesCombined] path { animation:pg-draw-check .4s ease-out }\n    & .wizard-footer .btn:hover svg:last-child { translate:2px 0 }\n    & .wizard-footer .btn.ghost:hover svg:first-child { translate:-2px 0 }\n    & .studio-art :is(.pg-sheet,.pg-paper,.pg-folder-lip,.pg-folder-code,.pg-folder-branch) {\n      transition:translate .42s var(--pg-settle),rotate .48s var(--pg-spring),scale .36s var(--pg-spring),opacity .18s;\n    }\n    & :is(.studio-lead:hover,.b03-task-first-use-content:hover,.create-import-shell:focus-within) .studio-art {\n      & .pg-sheet { translate:-3px -6px; rotate:-6deg }\n      &.folder .pg-paper { translate:3px -7px; rotate:4deg }\n      & .pg-folder-lip { scale:1.015 .93 }\n    }\n    & :is(.studio-lead:hover,.b03-task-first-use-content:hover,.studio-execution:focus-within) .studio-art.chart {\n      & .pg-bar { animation:pg-bar-rise .41s calc(48ms * var(--pg-index)) var(--pg-spring) backwards }\n      & .pg-chart-path { animation:pg-plot .46s .14s var(--pg-settle) backwards }\n    }\n    & .studio-repository[data-copying=true] .studio-art .pg-paper { animation:pg-file-slide 1.7s ease-in-out infinite }\n    & .studio-repository[data-copying=true] .studio-art .pg-folder-lip { scale:1.02 .92 }\n  }\n}\n\n/* Settings and the read-only assistant use the same controls as the business pages. */\n.pangea-ui.pangea-settings-workspace {\n  & > .pangea-page-header { padding-block:clamp(18px,2.5vh,29px) 13px }\n  & .settings-nav { border-radius:11px; background:#e7eef8; padding:3px; gap:2px }\n  & .settings-nav button { padding:6px clamp(8px,1.3cqw,16px); isolation:isolate; position:relative; font-size:13px; gap:7px }\n  & .settings-nav button.active { background:transparent; box-shadow:none }\n  & .settings-nav button.active::before {\n    content:\"\"; position:absolute; z-index:-1; inset:0; background:white; border-radius:inherit; pointer-events:none;\n    transform-origin:0 0; box-shadow:0 1px 4px #15498221,inset 0 0 0 1px #e0eafa;\n  }\n  & .settings-content { padding-block:16px 26px }\n  & .settings-shortcuts { display:flex; gap:8px; align-items:center; flex-wrap:wrap }\n  & .settings-groups { gap:13px }\n  & .settings-group { padding-inline:clamp(17px,2.2cqw,26px); overflow-wrap:anywhere }\n  & .settings-overview-card { padding-block:clamp(15px,2.1vh,21px) }\n  & .settings-overview-head { gap:14px }\n  & .settings-overview-card h3 { font-size:16px; letter-spacing:-.012em }\n  & .settings-overview-card :is(p,.settings-form-note) { font-size:13px; color:var(--pangea-muted); line-height:1.65 }\n  & .settings-overview-card .settings-overview-foot { margin-top:2px; margin-left:56px }\n  & .settings-brand-icon { width:42px; height:42px; border-radius:13px; color:#0c68de; background:linear-gradient(135deg,#e7f5ff,#dbeaff); box-shadow:inset 0 0 0 1px #197ddb0b }\n  & .settings-brand-icon svg { width:22px; height:22px }\n  & [data-icon=Cpu] .settings-brand-icon { color:#027f80; background:linear-gradient(135deg,#e7f9f8,#cef6f1) }\n  & [data-icon=Plug] .settings-brand-icon { color:#1279b2; background:linear-gradient(135deg,#edfbff,#d7f1ff) }\n  & [data-icon=BookOpen] .settings-brand-icon { color:#b96614; background:linear-gradient(135deg,#fff7e7,#ffebcc) }\n  & [data-icon=PackageCheck] .settings-brand-icon { color:#476ca5; background:linear-gradient(135deg,#eef6fe,#e1ebfb) }\n  & .settings-group .btn { min-height:36px; white-space:nowrap; font-size:13px; border-radius:9px }\n  & .settings-group:hover, & .settings-group:focus-within { border-color:#c7ddfa; box-shadow:0 4px 14px #1758ae08 }\n  & .settings-help { line-height:1.6 }\n  & .settings-help p { font-size:13px; line-height:1.65; margin:5px 0 }\n  & .settings-section-head h2 { font-size:20px }\n  & .settings-update-card .settings-version-hero {\n    padding:20px; background:radial-gradient(ellipse at 100% 10%,#cbe7ff,transparent 65%),linear-gradient(102deg,#f1f9ff,#e2f1ff);\n    border:1px solid #d7e7fc;\n  }\n  & [data-pangea-component-versions] { font:12px/1.9 ui-monospace,Consolas,monospace; font-variant-numeric:tabular-nums }\n  & [data-pangea-native-models] button:focus-visible { outline:2px solid var(--pangea-blue); outline-offset:2px }\n}\n@container settings (min-width:810px) {\n  .pangea-ui.pangea-settings-workspace .settings-group:has([data-icon=Activity]) {\n    display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:0; padding-block:20px;\n    & .settings-overview-head { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:start; gap:13px 15px }\n    & .settings-overview-head .btn { grid-column:2; justify-self:start; align-self:end }\n    & .settings-overview-card { padding:0 1.7cqw 0 0; display:grid }\n    & .settings-overview-card + .settings-overview-card { padding:0 0 0 2.2cqw; border-top:0; border-left:1px solid var(--pangea-line) }\n  }\n}\n@container settings (max-width:845px) {\n  .pangea-ui.pangea-settings-workspace {\n    & .settings-nav button { padding-inline:10px }\n    & .settings-nav svg { display:none }\n    & [data-icon=Plug] .settings-overview-head { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px 14px }\n    & .settings-shortcuts { grid-column:2 }\n  }\n}\n@container settings (max-width:580px) {\n  .pangea-ui.pangea-settings-workspace {\n    & .settings-group .settings-overview-head { display:grid; grid-template-columns:auto minmax(0,1fr); gap:10px }\n    & .settings-overview-head > .btn { justify-self:start; grid-column:2 }\n    & .settings-overview-card .settings-overview-foot { margin-left:52px }\n    & .settings-nav { max-height:108px; overflow:auto }\n  }\n}\n[data-pangea-task-panel] {\n  & h1 { font-size:clamp(21px,2.3cqw,24px); line-height:1.45; letter-spacing:-.02em }\n  & [data-pangea-assistant-task-tabs] { margin-top:12px; padding:3px; gap:2px; border-radius:11px; background:#e7eef8 }\n  & [data-pangea-assistant-task-tabs] button {\n    background:none; border:0; color:var(--pangea-muted); padding:6px 12px; font-size:13px; gap:5px; min-height:33px;\n  }\n  & [data-pangea-assistant-task-tabs] button:hover { color:var(--pangea-link); background:#ffffff70 }\n  & [data-pangea-assistant-task-tabs] button[aria-current=page] { background:white; color:var(--pangea-ink); box-shadow:0 1px 4px #15498221; font-weight:630 }\n  & [data-pangea-assistant-task-tabs] small { font-weight:600; font-size:12px }\n  & [data-pangea-assistant-back] { font-size:13px; color:var(--pangea-link); border-color:#d2e2f7; white-space:nowrap }\n  & :is([data-pangea-assistant-head],[data-pangea-assistant-process]) {\n    border-radius:16px; padding:clamp(16px,2cqw,23px); margin-block:14px; row-gap:12px;\n  }\n  & [data-pangea-assistant-head] {\n    background:radial-gradient(ellipse 420px 130px at 93% -18%,#e0f1ff,transparent),white;\n  }\n  & [data-pangea-assistant-card] [data-pangea-assistant-icon] { background:linear-gradient(140deg,#edfbff,#deecff) }\n  & [data-pangea-assistant-title], & [data-pangea-assistant-process-head] strong { font-size:16px }\n  & [data-pangea-assistant-conversations] { padding-top:11px; gap:10px 16px }\n  & [data-pangea-assistant-session-badge], & [data-pangea-assistant-discussion-controls] { max-width:100%; min-width:0 }\n  & [data-pangea-assistant-select] { max-width:min(100%,430px); min-width:0; text-overflow:ellipsis }\n  & [data-pangea-assistant-feedback] { background:#f2f7ff; padding:9px 13px; gap:4px 8px; font-size:13px }\n  & [data-pangea-assistant-feedback=error], & [data-pangea-assistant-process-error] { background:#fff3ef; color:#ad3134; padding:12px; border-radius:10px }\n  & :is([data-pangea-assistant-new],[data-pangea-discussion-open]) {\n    --pg-shine:#99eaff21; background:var(--pg-glow),linear-gradient(#1170f4,#075dde); box-shadow:0 3px 8px #1057d21f; border-color:#166aee;\n  }\n  & [data-pangea-assistant-process-status]:is([data-pangea-assistant-process-status=stopped],[data-pangea-assistant-process-status=interrupted],[data-pangea-assistant-process-status=killed]) {\n    background:#fff3df; color:#92510e;\n  }\n  & [data-pangea-assistant-process-event] {\n    padding:10px 8px; gap:10px; align-items:start; font-size:14px; border-color:#e9eff8; color:#234566;\n    --event-ink:#456892; --event-light:#eff5fb; --event-dot:#96b5da;\n  }\n  & [data-pangea-assistant-process-event=ok] { --event-ink:#097460; --event-light:#e7f8f2; --event-dot:#18a88b }\n  & [data-pangea-assistant-process-event=start] { --event-ink:#135fcb; --event-light:#ebf4ff; --event-dot:#448af6 }\n  & [data-pangea-assistant-process-event=error] { --event-ink:#ad363e; --event-light:#fff0eb; --event-dot:#dc575f }\n  & [data-pangea-assistant-process-event] [data-pangea-assistant-process-dot] { background:var(--event-dot); box-shadow:0 0 0 4px var(--event-light); margin-top:9px }\n  & [data-pangea-assistant-process-event]:is(:hover,:focus-within) { background:#f7fbff }\n  & [data-pangea-assistant-process-event] time { line-height:25px; font-size:12px; color:#517299; white-space:nowrap }\n  & [data-pangea-event-data] summary { display:flex; flex-wrap:wrap; align-items:center; gap:5px 10px; min-height:25px; cursor:pointer; border-radius:5px; list-style:none }\n  & [data-pangea-event-data] summary svg { color:#6787af; margin-left:auto }\n  & [data-pangea-event-data][open] summary svg { rotate:180deg; color:var(--pangea-link) }\n  & [data-pangea-event-data] summary:hover strong { color:var(--pangea-link) }\n  & [data-pangea-event-data] > div { white-space:pre-wrap; padding:12px 14px; margin:8px 0 3px; background:#eef5fc; border-radius:9px; font:12px/1.75 ui-monospace,Consolas,monospace }\n  & [data-pangea-event-note] { font-size:12px; font-weight:540; color:var(--event-ink); background:var(--event-light); border-radius:6px; padding:1px 7px }\n  & [data-pangea-event-duration] { font-variant-numeric:tabular-nums; font-size:12px; color:var(--pangea-muted) }\n}\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) {\n    & [data-pangea-task-panel] :is([data-pangea-assistant-head],[data-pangea-assistant-process],[data-pangea-event-data][open] > div) { animation:pg-settle .3s var(--pg-settle) backwards }\n    & [data-pangea-assistant-process] { animation-delay:45ms }\n    & [data-pangea-task-panel] :is(button,[data-pangea-event-data] summary svg) {\n      transition:color .15s,background-color .16s,rotate .3s var(--pg-settle),scale .24s var(--pg-settle),box-shadow .25s;\n    }\n    & [data-pangea-task-panel] button:active:enabled { scale:.975 }\n    & [data-pangea-assistant-back] svg { transition:translate .27s var(--pg-spring) }\n    & [data-pangea-assistant-back]:hover svg { translate:-3px 0 }\n    & [data-pangea-assistant-new]:hover path:not(:first-child) { transform-origin:17px 7px; rotate:90deg; transition:rotate .4s var(--pg-spring) }\n    & .pangea-settings-workspace {\n      & .settings-group { transition:border-color .22s,box-shadow .25s }\n      & .settings-brand-icon { transition:translate .3s var(--pg-settle),rotate .42s var(--pg-spring),box-shadow .22s }\n      & .settings-overview-card:is(:hover,:focus-within) .settings-brand-icon { translate:0 -2px; rotate:-5deg; box-shadow:0 4px 11px #1769dd13 }\n      & .settings-overview-card[data-icon=Activity]:is(:hover,:focus-within) svg path { animation:pg-draw-check .48s var(--pg-settle) }\n      & .settings-overview-card[data-icon=BookOpen]:is(:hover,:focus-within) .settings-brand-icon path { animation:pg-fold .46s var(--pg-settle) }\n      & .settings-content > :is(.settings-main-cols,.settings-groups,[data-pangea-native-models]) { animation:pg-settle .26s var(--pg-settle) }\n    }\n  }\n}\n\n[data-pangea-product-nav] [data-pg-return-task] {\n  display:flex; flex:none; align-items:center; gap:10px; text-align:left; padding:9px 12px;\n  width:100%; min-width:0; margin-top:8px; border-radius:11px; border:1px solid #c9dff9; cursor:pointer;\n  background:linear-gradient(109deg,#f8fcff,#edfbff); color:#1963c5;\n  & svg { flex:none; height:19px; width:19px }\n  & > span { display:grid; gap:3px; min-width:0 }\n  & small { font:530 12px/1.4 var(--pangea-font) }\n  & strong { font:610 13px/1.45 var(--pangea-font); color:#23456c; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }\n  &:hover { background:white; border-color:#96bff1 }\n}\n[data-pangea-nav-collapsed=true] [data-pg-return-task] { justify-content:center; padding:8px 0 }\n[data-pangea-spaces] {\n  & .pg-space-row { padding-block:clamp(16px,2.1vh,21px) }\n  & .pg-space-row:is(:hover,:focus-within) { background:#f5faff }\n  & .pg-space-row[data-current=true] .pg-space-name { color:#095bb7 }\n  & .pg-space-btn.primary { background:linear-gradient(#1c7aff,#0969ee); box-shadow:0 3px 8px #1063cc1c }\n  & .pg-space-btn:focus-visible { outline:2px solid var(--pangea-blue); outline-offset:2px }\n}\n[data-composer-seat] {\n  & [data-pangea-hero] { color:var(--pangea-ink); font-weight:685 }\n  & [data-composer-card] { border-color:#cfdef4; border-radius:18px; box-shadow:0 3px 6px #0d499108,0 12px 34px #1d62b30d }\n  & [data-composer-card]:focus-within { border-color:#8ab9fb; box-shadow:0 0 0 3px #127dff10,0 10px 32px #1559ad10 }\n  & [data-composer-card] [data-composer-placeholder] { color:#647b9a }\n  & [data-composer-card] button[aria-label=发送消息]:enabled { background:linear-gradient(#248bff,#0566ec); color:white; box-shadow:0 2px 7px #1876da25 }\n  & [data-composer-card] button[aria-label=发送消息]:disabled { background:#c5d9f7 }\n}\n[data-sidebar-right-panel] [data-dockkit-strip] { background:linear-gradient(100deg,#edf5ff,#f3f8ff) }\n[data-dockkit-strip] [data-dockkit-tab] { color:#4a6383 }\n[data-dockkit-pane-body] [data-files-page] [class$=\"_directory\"] { color:#526989 }\n[data-dockkit-pane-body] [data-files-page] [data-files-entry]:hover { background:#ecf5ff; color:#124990 }\n@keyframes pg-tool-appear { from { opacity:.5; translate:7px 0 } }\n@keyframes pg-mark-rise { 0% { opacity:.18; translate:0 5px } 60% { translate:0 -1px } }\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) {\n    & [data-pg-return-task] { animation:pg-settle .3s var(--pg-settle) }\n    & [data-pg-return-task] svg { transition:translate .26s var(--pg-spring) }\n    & [data-pg-return-task]:hover svg { translate:-3px 0 }\n    & [data-pangea-spaces] {\n      & .pg-space-heading { animation:pg-settle .24s var(--pg-settle) }\n      & .pg-space-symbol { transition:rotate .37s var(--pg-spring),translate .3s var(--pg-settle) }\n      & .pg-space-row:is(:hover,:focus-within) .pg-space-symbol { rotate:-6deg; translate:0 -1px }\n      & :is(.pg-space-row,.pg-space-btn) { transition:background-color .16s,color .16s,scale .2s var(--pg-settle) }\n      & .pg-space-btn:active:enabled { scale:.97 }\n    }\n    & [data-composer-seat] {\n      & [data-pangea-hero] { animation:pg-settle .42s var(--pg-settle) }\n      & [data-pangea-hero] [data-pangea-mark] i { animation:pg-mark-rise .42s var(--pg-settle) backwards }\n      & [data-pangea-hero] [data-pangea-mark] i:nth-child(2) { animation-delay:65ms }\n      & [data-pangea-hero] [data-pangea-mark] i:last-child { animation-delay:115ms }\n      & [data-pangea-hero]:hover [data-pangea-mark] i:first-child { translate:0 4px }\n      & [data-pangea-hero]:hover [data-pangea-mark] i:last-child { translate:0 -4px }\n      & [data-composer-card] { transition:box-shadow .3s,border-color .22s }\n      & [data-composer-card] button { transition:background-color .17s,box-shadow .21s,scale .25s var(--pg-settle) }\n      & [data-composer-card] button:active:enabled { scale:.955 }\n      & [data-composer-card] button[aria-label=发送消息] svg { transition:translate .28s var(--pg-spring) }\n      & [data-composer-card] button[aria-label=发送消息]:hover:enabled svg { translate:0 -2px }\n    }\n    & [data-dockkit-strip] :is(button,[data-dockkit-tab]), & [data-files-page] [data-files-entry] { transition:color .18s,background-color .16s }\n    & [data-dockkit-strip] [data-dockkit-tab-active] { animation:pg-tool-appear .24s var(--pg-settle) }\n  }\n}\n\n/* Feedback is decorative. The owning surface keeps the status text, focus,\n   admission rules and any real progress value. Never intercept a click. */\npangea-wait {\n  --pg-wait-size: 18px;\n  display:inline-grid; place-items:center; position:relative; isolation:isolate;\n  width:var(--pg-wait-size); height:var(--pg-wait-size); flex:none; vertical-align:middle;\n  pointer-events:none; user-select:none; line-height:1; color:#1379fc;\n}\npangea-wait[kind=model] { --pg-wait-size:32px }\npangea-wait[kind=hero] { --pg-wait-size:clamp(45px,4.4vw,58px); filter:drop-shadow(0 3px 9px #007ee81a) }\npangea-wait[mode=waiting]{color:#bc6907}\npangea-wait[mode=error]{color:#d04346}\npangea-wait[mode=success]{color:#008273}\npangea-wait > canvas { display:block;position:absolute;inset:0;width:100%;height:100%;pointer-events:none }\npangea-wait:is([kind=field],[kind=wave],[kind=reveal]) {\n  display:block;position:absolute;inset:0;width:100%;height:100%;z-index:-1;\n  border-radius:inherit;overflow:hidden;contain:strict;opacity:.56;\n}\npangea-wait[kind=wave] { mask-image:linear-gradient(100deg,transparent 24%,#000 72%);opacity:.78 }\npangea-wait[kind=field] { mask-image:linear-gradient(96deg,transparent 19%,#000 94%);opacity:.46 }\npangea-wait[kind=reveal] { mask-image:linear-gradient(to right,#000,transparent 42% 58%,#000) }\npangea-wait[kind=skeleton] {\n  display:block;width:100%;height:68px;overflow:hidden;border-radius:5px;\n  background:linear-gradient(#e8f1ff 0 0) 0 2px/82% 11px,linear-gradient(#edf5ff 0 0) 0 27px/66% 11px,linear-gradient(#e8f1ff 0 0) 0 52px/48% 11px;\n  background-repeat:no-repeat;\n}\npangea-wait[kind=skeleton]::before {\n  content:\"\";position:absolute;inset:0;transform:translateX(-100%);\n  background:linear-gradient(105deg,transparent 12%,#fff9 39%,transparent 61%);\n  animation:pg-wait-shine calc(1.7s * var(--pangea-motion-scale,1)) cubic-bezier(.31,.25,.56,.86) infinite;\n}\npangea-wait:not([data-painted],[kind=skeleton],[kind=field],[kind=wave],[kind=reveal])::after {\n  content:\"\";width:70%;height:70%;border:2px solid currentColor;border-right-color:transparent;\n  border-radius:50%;box-sizing:border-box;animation:pg-wait-spin calc(.97s * var(--pangea-motion-scale,1)) linear infinite;\n}\npangea-wait:is([mode=success],[mode=error],[mode=idle])::after { animation:none!important;border-color:currentColor!important }\n@keyframes pg-wait-spin{to{transform:rotate(360deg)}}\n@keyframes pg-wait-shine{to{transform:translateX(90%)}}\n:root[data-pangea-motion=quiet] pangea-wait::before,:root[data-pangea-motion=quiet] pangea-wait::after {animation:none!important}\n@media (prefers-reduced-motion:reduce){pangea-wait::before,pangea-wait::after{animation:none!important}}\n.pg-wait-picker{border-top:1px solid var(--pangea-line);padding-top:16px;margin-top:16px;color:var(--pangea-ink)}\n.pg-wait-picker > div {display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:8px;margin:10px 0}\n.pg-wait-picker button {display:flex;align-items:center;flex-direction:column;gap:4px;padding:9px;background:#f6faff;color:#38597b;border:1px solid #dce9fb;border-radius:12px;cursor:pointer}\n.pg-wait-picker button:is(:hover,[aria-pressed=true]) {background:#eaf4ff;color:#065aca;border-color:#91bff8}\n.pg-wait-picker small {color:var(--pangea-muted);font-size:12px}\n.pg-wait-line {display:flex;gap:8px;align-items:center;font-size:13px;line-height:1.5;color:var(--pangea-muted)}\n.pg-wait-welcome {display:grid;gap:14px;align-content:center;justify-items:center;margin:auto;width:min(90%,440px);padding:30px}\n.pg-wait-restore {position:fixed;left:50%;top:12px;translate:-50% 0;z-index:30;background:#f7fbff;border:1px solid #dbeafb;box-shadow:0 6px 24px #17489b18;border-radius:14px;padding:10px 16px;pointer-events:none}\n[data-pangea-assistant-process-status] pangea-wait, .settings-update-title pangea-wait {margin-inline-end:5px}\n[data-pangea-assistant-process-head] {position:relative;isolation:isolate;overflow:hidden}\n[data-pangea-assistant-process-head] pangea-wait[kind=wave] {opacity:.24}\n\n/* Analysis surfaces share the same status glyph. The visible copy remains\n   available when canvas is unavailable or the user requests quiet motion. */\n.pangea-companion .pg-probe,\n.pangea-run-workspace .hero-band:has(.pg-run-words),\n.pangea-companion .b03-overview-hero.pangea-result-status:has(.pg-run-words),\n.pangea-companion .b04-flow-detail:has(> pangea-wait[mode=working]) .b04-empty-content {\n  position:relative;\n  isolation:isolate;\n  overflow:hidden;\n  background:linear-gradient(112deg,#fff,#f7fbff 54%,#ebf5ff);\n  border:1px solid #d6e7fc;\n  border-radius:16px;\n}\n.pangea-run-workspace .hero-band:has(.pg-run-words),\n.pangea-companion .b03-overview-hero.pangea-result-status:has(.pg-run-words) {\n  padding:20px clamp(16px,2vw,26px);\n  gap:16px;\n  align-items:center;\n  margin-bottom:16px;\n}\n.pangea-companion .pg-probe {\n  margin-top:10px;\n  display:flex;\n  flex-wrap:wrap;\n  align-items:center;\n  gap:12px;\n  padding:14px;\n  border-radius:12px;\n}\n.pangea-companion .pg-probe-words { flex:1 1 125px; min-width:0; overflow-wrap:anywhere; color:#506987; font-size:12px; line-height:1.6 }\n.pangea-companion .pg-probe-words strong { display:block; font-size:14px; color:#123d74 }\n.pangea-companion .pg-probe-time { font-size:12px; color:#1165cc; font-variant-numeric:tabular-nums }\n.pangea-companion .pg-probe[data-mode=error] { background:#fff8f6; border-color:#f6d4c9 }\n.pangea-companion .pg-probe[data-mode=waiting] { background:#fffcf4; border-color:#f0e2be }\n.pangea-companion .pg-probe[data-mode=success] { background:#f4fdfa; border-color:#c4ebdf }\n.pangea-companion .pg-probe pangea-wait[kind=field] {\n  opacity:.5;height:calc(100% - 43px);mask-image:linear-gradient(98deg,transparent 19%,#000 66%,#0006 100%);\n}\n.pangea-companion .pg-starting-banner {position:relative;isolation:isolate}\n.pangea-companion .pg-starting-banner > pangea-wait[kind=wave] {opacity:.38}\n.pangea-companion .pg-probe-field .pg-probe {margin-bottom:18px}\n.pangea-companion .pg-probe-stages {\n  display:flex; align-items:center; flex:1 0 100%; flex-wrap:wrap; gap:8px 20px;\n  padding-top:11px;border-top:1px solid #d9e9f9;font-size:12px;line-height:1.35;\n}\n.pg-probe-stages > span {display:inline-flex;align-items:center;gap:6px;color:#7087a2}\n.pg-probe-stages > span::before {\n  display:inline-grid;place-items:center;content:\"\";width:13px;height:13px;border-radius:50%;\n  border:1px solid currentColor;font-size:10px;font-weight:600;line-height:1;\n}\n.pg-probe-stages > span[data-stage=done] {color:#047765}\n.pg-probe-stages > span[data-stage=done]::before {content:\"✓\"}\n.pg-probe-stages > span[data-stage=error] {color:#b13b30}\n.pg-probe-stages > span[data-stage=error]::before {content:\"!\"}\n.pg-probe-stages > span[data-stage=active] {color:#065ccc}\n.pg-probe-stages > span[data-stage=waiting] {color:#9c5d05}\n.pg-probe-stages > span:is([data-stage=waiting],[data-stage=active])::before {content:\"•\"}\n.pg-probe-stages small {margin-left:auto;font-size:12px;color:#506a8b}\n.pangea-companion .b04-flow-detail {position:relative;isolation:isolate}\n.pangea-companion .b04-flow-detail > pangea-wait[kind=reveal] {z-index:1;opacity:.53;max-height:440px}\n.pangea-companion .b04-flow-detail > pangea-wait[kind=reveal][mode=success] {opacity:.30}\n@container (max-width:520px) {\n  .pangea-companion .pg-probe-stages { gap:6px 12px }\n  .pg-probe-stages small { width:100% }\n}\n.pg-run-words { position:relative; padding-left:76px; min-width:0; flex:1; overflow-wrap:anywhere }\n.pg-run-words > pangea-wait[kind=hero] { position:absolute; top:50%; translate:0 -50%; left:0 }\n.pg-run-activity { font-size:13px; font-weight:600; color:#0761d4; margin-bottom:3px; font-variant-numeric:tabular-nums }\n.pg-run-activity[data-mode=success], .pg-probe[data-mode=success] strong { color:#087f6c }\n.pg-run-activity[data-mode=waiting], .pg-probe[data-mode=waiting] strong { color:#936007 }\n.pg-run-activity[data-mode=error], .pg-probe[data-mode=error] strong { color:#af3c30 }\n.pg-run-activity[data-mode=idle] { color:#60718c }\n.pangea-companion .b04-empty-content pangea-wait[kind=reveal] { opacity:.29; mask-image:linear-gradient(135deg,#000,transparent 38%,transparent 58%,#000) }\n.pangea-companion .pg-review-pending { display:flex; align-items:center; gap:6px; color:#526d8f; font-size:13px; min-height:32px }\n.pangea-companion :is(p,button,span,strong,div)>pangea-wait[kind=inline] { margin-inline-end:5px; vertical-align:middle }\n.pangea-run-workspace .hero-band pangea-wait[kind=wave], .pangea-companion .pangea-result-status pangea-wait[kind=wave] { opacity:.48; mask-image:linear-gradient(105deg,transparent 18%,#000 68%,#0003 100%) }\n.pangea-run-workspace .hero-band .run-progress-summary { background:#ffffffdd; border-radius:10px; padding:8px 12px; margin:0 }\n.pangea-run-workspace .pg-step[data-mode=live] .pg-step-icon { position:relative }\n.pangea-run-workspace .pg-step[data-mode=live] .pg-step-icon::after { content:''; position:absolute; inset:0; border-radius:inherit; box-shadow:0 0 0 1px #057aff88; pointer-events:none }\n@media (prefers-reduced-motion:no-preference){\n  html:not([data-pangea-motion=quiet]) .pangea-run-workspace .pg-step[data-mode=live] .pg-step-icon::after { animation:pg-agent-signal calc(2.3s * var(--pangea-motion-scale,1)) cubic-bezier(.26,.62,.35,1) infinite }\n}\n@keyframes pg-agent-signal { from { scale:.9; opacity:.9 } 74%,to { scale:1.36; opacity:0 } }\n@container (max-width:670px) {\n  .pangea-run-workspace .hero-band:has(.pg-run-words),\n  .pangea-companion .b03-overview-hero.pangea-result-status:has(.pg-run-words) { flex-wrap:wrap; padding:14px }\n  .pg-run-words { flex-basis:100%; min-height:54px; padding-left:66px }\n  .pangea-companion .pg-probe { padding:10px; gap:8px }\n}\n.pangea-companion .form-grid>.pg-probe-field { display:contents }\n.pangea-companion .form-grid .pg-probe { grid-column:1/-1; margin-top:0; gap:16px; padding:18px 20px }\n.pangea-companion .form-grid .pg-probe-words { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap }\n.pangea-companion .form-grid .pg-probe-words strong { font-size:16px }\n.pangea-companion .form-grid .pg-probe pangea-wait[kind=model] { --pg-wait-size:46px }\n.pangea-companion .pg-agent-event { display:inline-flex; color:#1165cc; font-weight:500; align-items:center }\n.pangea-companion .b06-skeleton:has(pangea-wait) { display:block; animation:none; background:none }\n.pangea-companion .b06-skeleton>pangea-wait[kind=skeleton] { margin-block:8px }\n\n/* Preserve control labels and reserve the same footprint across model transitions. */\n.pg-model-feedback, .pg-operation-band {\n  display:flex; position:relative; isolation:isolate; min-width:0; align-items:center;\n  gap:9px; border-radius:10px; overflow-wrap:anywhere; color:var(--pangea-muted,#53617b)\n}\n.pg-model-feedback {\n  flex:1 1 168px; padding:6px 10px; line-height:1.52; font-size:12px;\n  min-height:44px; background:var(--pangea-blue-soft,#e9f2ff)\n}\n.pg-model-feedback[data-mode=error] { color:#a22c36; background:#fff2f2 }\n.pg-model-feedback[data-mode=waiting] { color:#895208; background:#fff8eb }\n.pg-model-feedback[data-mode=success] { color:#126949; background:#edf9f6 }\n.pg-model-feedback > pangea-wait[kind=field] { opacity:.34; mask-image:linear-gradient(110deg,transparent 25%,#fff) }\n.pg-operation-band { padding:8px 12px; background:linear-gradient(103deg,#f6faff,#e9f4ff); font-size:13px }\n.pg-operation-band > pangea-wait[kind=wave], .vp-detail > div > pangea-wait[kind=wave], .cv-progress > pangea-wait[kind=wave] {\n  opacity:.58; mask-image:linear-gradient(90deg,transparent 38%,#fff)\n}\n.pg-operation-band > span { overflow-wrap:anywhere }\n.pg-operation-band > pangea-wait[kind=model], .pg-model-feedback > pangea-wait[kind=model] { flex:none }\n.vp-detail > div:has(> pangea-wait[kind=wave]), .cv-progress:has(> pangea-wait[kind=wave]) {\n  position:relative; isolation:isolate; align-items:center; border-radius:10px\n}\n.cv-progress:has(> pangea-wait[kind=wave]) { padding:8px 12px; background:#f3f8ff }\n.cv-panel .cv-state:has(> pangea-wait):before { display:none }\n.vc-content .vc-wait:has(> pangea-wait):before { display:none }\n.ed-main .ed-now:has(> pangea-wait) { position:relative; isolation:isolate }\n.ed-main .ed-now > pangea-wait[kind=wave] { opacity:.5; mask-image:linear-gradient(90deg,transparent 60%,#fff) }\n\n/* Only the local task or form owns a backdrop. Existing layouts remain usable when motion is off. */\n.kl .kl-learning, .pangea-asset-root .pangea-asset-process-hero,\n.pangea-asset-root .pangea-asset-readiness[data-model-state] {\n  position:relative; isolation:isolate;\n}\n.kl .kl-wait-line, .pangea-asset-root .pg-asset-feedback, .pangea-asset-root .pg-asset-model-actions {\n  display:flex;align-items:center;gap:9px;min-width:0;overflow-wrap:anywhere;\n}\n.kl .kl-learning.kl-wait-line {\n  padding:10px 14px;flex-wrap:wrap;background:linear-gradient(105deg,#f5fbff,#edf6ff);\n  border-radius:13px;border:1px solid #d7e8ff;font-size:14px;\n}\n.kl .kl-learning.kl-wait-line > strong {flex:1 1 125px}\n.kl .kl-learning > pangea-wait[kind=wave], .pangea-asset-root .pangea-asset-process-hero > pangea-wait[kind=wave] {\n  opacity:.35;mask-image:linear-gradient(107deg,transparent 40%,#000 98%);\n}\n.kl .kl-learning > pangea-wait[kind=field], .pangea-asset-root .pangea-asset-readiness > pangea-wait[kind=field] {opacity:.3}\n.kl :is(.kl-toast,.kl-synced,.kl-capacity,.kl-note) pangea-wait[kind=inline],\n.kb-settings pangea-wait[kind=inline], .pangea-asset-root :is(.pangea-asset-row-badge,.pg-asset-wait,.pangea-b08-badge,li) pangea-wait[kind=inline] {\n  margin-inline-end:6px;vertical-align:-.3em;\n}\n.pangea-asset-root .pangea-asset-row-badge pangea-wait {--pg-wait-size:15px}\n.pangea-asset-root .pg-asset-model-actions {justify-content:flex-end;margin:6px 0}\n.pangea-asset-root .pangea-asset-readiness[data-model-state] p {margin-inline-start:41px}\n.pangea-asset-root .pangea-asset-readiness[data-model-state=working] {\n  background:#eff7ff;border:1px solid #cce2ff;color:#15569c;\n}\n.pangea-asset-root .pg-asset-feedback {\n  padding-block:8px;font-size:13px;line-height:1.55;flex-wrap:wrap;color:#245483;\n}\n.pangea-asset-root .pg-asset-feedback[role=alert] {color:#bc3535}\n.pangea-asset-root .pg-asset-progress {width:100%;height:8px;display:block;margin:12px 0;accent-color:#0874ef}\n.kl .kl-synced:has(pangea-wait)::before {display:none}\n\n[data-pangea-topbar] [data-pangea-quick] {\n  flex:none; width:30px; height:30px; display:grid; place-items:center; padding:0;\n  color:#41648e; background:transparent; border:1px solid transparent; border-radius:8px; cursor:pointer\n}\n[data-pangea-quick][aria-expanded=true],\n:root:not([data-pangea-hover=off]) [data-pangea-quick]:hover {\n  color:#0a60d9; background:#eaf3ff; border-color:#cfdef3\n}\n[data-pangea-quick-popup] {\n  position:fixed; inset:0; pointer-events:none; z-index:115; color:var(--pangea-ink);\n  font:500 13px/1.4 var(--pangea-font); text-align:left; -webkit-app-region:no-drag\n}\n[data-pangea-quick-popup] [hidden],\n[data-pangea-quick-popup][data-narrow=false] [data-back] {display:none!important}\n[data-pangea-quick-popup] [role=menu] {\n  position:absolute; box-sizing:border-box; pointer-events:auto; overflow:auto; overscroll-behavior:contain;\n  width:min(162px,calc(100vw - 16px)); max-height:calc(100dvh - 16px); padding:5px; scrollbar-width:thin;\n  border:1px solid #d0e0f5; border-radius:13px; background:#fff; box-shadow:0 12px 32px #315d9720,0 2px 6px #3961950d\n}\n[data-pangea-quick-popup] [role=menu]:not(:first-child) {width:min(188px,calc(100vw - 16px))}\n[data-pangea-quick-popup] [role=menuitem] {\n  display:flex; align-items:center; justify-content:flex-start; gap:10px; min-width:0; width:100%; height:38px;\n  padding:0 10px; margin:0; box-sizing:border-box; border:0; border-radius:8px; font:inherit;\n  color:inherit; cursor:pointer; white-space:nowrap; background:transparent; touch-action:manipulation\n}\n[data-pangea-quick-popup] button svg {width:17px;height:17px; flex:none; color:#5275a2; pointer-events:none}\n[data-pangea-quick-popup] [data-group] svg:last-child {width:14px; height:14px; margin-left:auto}\n[data-pangea-quick-popup][data-left=true] [data-group] svg:last-child {order:-1; margin-left:0; transform:rotate(180deg)}\n[data-pangea-quick-popup] [data-back] svg {transform:rotate(180deg)}\n[data-pangea-quick-popup] [data-back] {color:var(--pangea-muted); border-bottom:1px solid #e5edf8}\n[data-pangea-quick-popup] [data-group][aria-expanded=true],\n[data-pangea-quick-popup] button:focus-visible,\n[data-pangea-quick-popup] [role=menu]:not(:first-child) button:hover,\n[data-pangea-quick-popup][data-narrow=true] [data-group]:hover {\n  background:#eaf3ff; color:#065ecc\n}\n[data-pangea-quick-popup] [aria-expanded=true] svg, [data-pangea-quick-popup] button:focus-visible svg {color:inherit}\n[data-pangea-quick-popup] [role=menuitem]:focus-visible {outline:2px solid #5496f1; outline-offset:-2px}\n[data-pangea-quick-note], [data-pangea-quick-hint] {\n  position:fixed; z-index:116; pointer-events:none; max-width:min(340px,calc(100vw - 16px));\n  padding:6px 9px; box-sizing:border-box; border:1px solid #cfdef3; border-radius:8px; background:white;\n  color:#254369; font:500 12px/1.5 var(--pangea-font); box-shadow:0 4px 16px #2346711a;\n  white-space:normal; overflow-wrap:anywhere; max-height:calc(100dvh - 16px); overflow:hidden\n}\n[data-pangea-quick-note] {top:60px; left:50%; transform:translateX(-50%); color:var(--pangea-warning)}\n[data-pangea-hover=off] [data-pangea-quick-hint=hover] {display:none}\n@media (pointer:coarse) {\n  [data-pangea-quick-popup] [role=menuitem] {height:44px}\n}\n[data-pangea-topbar] [data-pangea-assistant-narrow-toggle] {white-space:nowrap; flex:none}\n/* A tool pane can make the available shell much narrower than the viewport. */\n@container (max-width:820px) {\n  [data-pangea-topbar] [data-pangea-platform] {display:none}\n}\n@container (max-width:670px) {\n  [data-pangea-topbar] [data-pangea-motion-control] span {display:none}\n  [data-pangea-topbar] {padding-right:8px}\n  [data-pangea-topbar] [data-pangea-system-state] {padding:0 3px; min-width:16px; gap:4px; flex-shrink:0; max-width:32cqw}\n  [data-pangea-system-state] span:last-child {overflow:hidden; text-overflow:ellipsis}\n  [data-pangea-topbar] [data-pangea-system-dot] {flex:none}\n  [data-pangea-topbar] [data-pangea-assistant-narrow-toggle] {padding-inline:6px}\n}\n@container (max-width:510px) {\n  [data-pangea-topbar] [data-pangea-topbar-title] {display:none}\n  [data-pangea-topbar] [data-pangea-project] {margin-left:5px; max-width:25cqw; padding-inline:6px}\n  [data-pangea-topbar] [data-pangea-motion-control] {padding-inline:4px}\n}\n@container (max-width:355px) {\n  [data-pangea-topbar] [data-pangea-project] span {display:none}\n  [data-pangea-topbar] [data-pangea-topbar-spacer] {min-width:0}\n}\n@media (prefers-reduced-motion:no-preference) {\n  :root:not([data-pangea-motion=quiet]) [data-pangea-quick-popup] [role=menu],\n  :root:not([data-pangea-motion=quiet]) [data-pangea-quick-hint] {\n    animation:pg-quick-in var(--pangea-motion-fast,130ms) ease-out\n  }\n}\n@keyframes pg-quick-in {from {opacity:0} to {opacity:1}}\n\n/* Controls are local to Settings. The policy selectors below target product\n   surfaces, never editor text, native browser contents or the whole document. */\n.pg-appearance { container:appearance / inline-size; color:var(--pangea-ink); margin-inline:auto; max-width:1100px; }\n.pg-appearance .settings-section-head { gap:16px; margin-bottom:16px }\n.pg-appearance .settings-section-head p {font-size:13px; color:var(--pangea-muted)}\n.pg-appearance-preview,.pg-appearance-panel {\n  background:white; border:1px solid var(--pangea-line); border-radius:14px;\n  box-shadow:0 2px 6px #133c7205;overflow:hidden\n}\n.pg-appearance-preview {margin-bottom:16px;border-color:#cadff9}\n@media (min-height:690px) and (min-width:970px) {\n  .pg-appearance-preview {position:sticky;top:0;z-index:2;box-shadow:0 5px 14px #1452a511,0 -12px 0 9px var(--pangea-canvas,#f2f6fb)}\n  .settings-content[data-settings-section=motion]{scroll-padding-block:184px 12px}\n}\n.pg-preview-controls,.pg-appearance-row,.pg-preview-stage {display:flex;align-items:center;justify-content:space-between;gap:16px}\n.pg-preview-controls {padding:12px 20px;border-bottom:1px solid #e1ecfa}\n.pg-preview-stage {position:relative;isolation:isolate;min-height:94px;padding:14px 20px;justify-content:flex-start;background:linear-gradient(100deg,#fbfdff 30%,#eff7ff)}\n.pg-preview-stage pangea-wait[kind=hero]{--pg-wait-size:54px}\n.pg-preview-stage pangea-wait[kind=wave]{mask-image:linear-gradient(100deg,transparent 20%,#0005 46%,#000 80%)}\n.pg-preview-stage strong{font-weight:640;font-size:16px}\n.pg-preview-stage p{font-size:13px;color:#39557b;margin:4px 0 0}\n.pg-preview-stage[data-state=waiting] strong{color:#a2540c}\n.pg-preview-stage[data-state=success] strong{color:#057571}\n.pg-appearance-panel{padding-inline:20px}\n.pg-appearance-row{padding:16px 0;min-width:0}\n.pg-appearance-row+.pg-appearance-row{border-top:1px solid #e6eef8}\n.pg-appearance-caption{display:grid;gap:3px;min-width:0}\n.pg-appearance-row strong,.pg-preview-controls strong{font-size:14px;font-weight:610}\n.pg-appearance-row small{font-size:12px;color:var(--pangea-muted);line-height:1.55}\n.pg-appearance-choices{display:inline-flex;gap:3px;border-radius:10px;padding:3px;background:#eef4fb;flex:none;max-width:100%;flex-wrap:wrap}\n.pg-appearance-choices button{font:530 13px/1.5 var(--pangea-font);padding:5px 15px;border-radius:7px;background:transparent;color:#425d7d;border:1px solid transparent;cursor:pointer;white-space:nowrap;transition:background-color var(--pangea-motion-fast,145ms), color var(--pangea-motion-fast,145ms)}\n.pg-appearance-choices button:hover{color:var(--pangea-blue);background:#ffffff96}\n.pg-appearance-choices button[aria-pressed=true]{position:relative;isolation:isolate;background:transparent;color:#075dd1}\n.pg-appearance-choices button[aria-pressed=true]::before{content:\"\";pointer-events:none;position:absolute;inset:-1px;z-index:-1;transform-origin:0 0;border-radius:inherit;background:white;box-shadow:0 1px 5px #173f7617,inset 0 0 0 1px #d8e8fc}\n.pg-appearance .pg-wait-picker{padding:0;margin:0;border:none;min-width:0}\n.pg-appearance .pg-wait-picker>div{grid-template-columns:repeat(4, minmax(74px,1fr));gap:7px;margin:0}\n.pg-appearance .pg-wait-picker button{font-size:12px;padding:7px 10px;line-height:1.4;border-radius:10px;transition:background var(--pangea-motion-fast,145ms),border-color var(--pangea-motion-fast,145ms)}\n.pg-appearance .pg-wait-picker button[aria-pressed=true]{border-color:#5e9ff9;box-shadow:inset 0 0 0 1px #8ebefe44;background:#edf6ff}\n.pg-appearance .pg-wait-picker pangea-wait{--pg-wait-size:31px}\n.pg-appearance :is(button,select):focus-visible{outline-offset:-2px}\n@container appearance (min-width:856px){\n  .pg-appearance-panel{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:40px}\n  .pg-appearance-row:nth-child(-n+2){grid-column:1/-1;padding-block:14px}\n  .pg-appearance-row:nth-child(n+3){display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 10px;padding-block:11px 14px}\n  .pg-appearance-row:nth-child(n+3) .pg-appearance-caption{display:contents}\n  .pg-appearance-row:nth-child(n+3) small{grid-area:2/1/3/3;margin-top:1px}\n  .pg-appearance-row:nth-child(n+3) .pg-appearance-choices{grid-area:1/2/2/3}\n  .pg-appearance-row:nth-child(2n+4){position:relative}\n  .pg-appearance-row:nth-child(2n+4)::before{content:\"\";position:absolute;left:-20px;inset-block:15px;width:1px;background:#e6eef8}\n}\n@container appearance (max-width:665px){\n  .pg-appearance-row,.pg-preview-controls{align-items:flex-start;flex-direction:column;gap:10px}\n  .pg-appearance-choices{box-sizing:border-box;width:100%}\n  .pg-appearance-choices button{flex:1;padding-inline:8px}\n  .pg-appearance .pg-wait-picker{width:100%}\n  .pg-appearance .pg-wait-picker>div{grid-template-columns:repeat(4,minmax(0,1fr))}\n  .pg-appearance .pg-wait-picker button{padding-inline:3px}\n  .pg-preview-stage{padding:14px;gap:10px}\n  .pg-preview-stage pangea-wait[kind=hero]{--pg-wait-size:42px}\n  .pg-appearance .settings-section-head{align-items:flex-start;flex-wrap:wrap;gap:8px}\n}\n:root[data-pangea-background=off] pangea-wait:is([kind=wave],[kind=field],[kind=reveal]){display:none!important}\n:root[data-pangea-background=subtle] pangea-wait:is([kind=wave],[kind=field],[kind=reveal]){opacity:.22}\n:root[data-pangea-background=rich] pangea-wait:is([kind=wave],[kind=field],[kind=reveal]) canvas{filter:saturate(1.14)}\n:root[data-pangea-background=rich] pangea-wait[kind=wave]{opacity:.94}\n:root[data-pangea-background=rich] pangea-wait[kind=field]{opacity:.66}\n:root[data-pangea-background=rich] [data-pangea-assistant-process-head] pangea-wait[kind=wave]{opacity:.35}\n:root[data-pangea-hover=off] :is([data-pangea-product-nav],[data-pangea-topbar],[data-pangea-page]) button:is(:hover,:focus-visible):not(:active) :is(svg,svg>*,[data-pangea-mark] i,[data-pangea-icon]){\n  animation:none!important;rotate:none!important;translate:none!important;scale:none!important\n}\n:root[data-pangea-hover=off] [data-pangea-page] :is(.btn,.b06-button,.b03-task-action,.pg-primary,.pg-action,.pangea-back-button):hover:enabled:not(:active){translate:none}\n:root[data-pangea-hover=off] .pangea-companion .pangea-execution-timeline .pg-step:hover:not(:active){translate:none}\n:root[data-pangea-hover=off] .pangea-companion .pangea-execution-timeline .pangea-timeline-event:hover:not(:focus-visible) i{scale:1}\n:root[data-pangea-transition=off] :is([data-pangea-topbar-subtitle],[data-pangea-page] :is(.pangea-page-header,.b06-banner,.pangea-empty-state,.pangea-info-drawer,.pangea-result-drawer,.pangea-assistant,[role=dialog],dialog[open],details[open] > :first-of-type)) {animation:none!important}\n:root[data-pangea-transition=fade] :is([data-pangea-topbar-subtitle],[data-pangea-page] :is(.pangea-page-header,.b06-banner,.pangea-empty-state,.pangea-info-drawer,.pangea-result-drawer,.pangea-assistant,[role=dialog],dialog[open])) {animation:pg-appearance-in var(--pangea-motion-normal) ease-out}\n@keyframes pg-appearance-in{from{opacity:.48}}\n@keyframes pg-new-prose{0%{color:#007c99}18%{color:#00749d}36%{color:#07699d}54%{color:#12609a}72%{color:#1a5683}90%{color:#214769}100%{color:inherit}}\n:root:not([data-pangea-motion=quiet]) .pg-preview-stage p span{animation:pg-new-prose var(--pangea-motion-slow,340ms) linear}\n:root[data-pangea-motion=quiet] :is(.pg-appearance,pangea-wait,.pangea-companion,.pangea-asset-root,[data-pangea-task-panel]) *,\n:root[data-pangea-motion=quiet] :is(pangea-wait,.pangea-companion *,.pangea-asset-root *)::before,\n:root[data-pangea-motion=quiet] :is(pangea-wait,.pangea-companion *,.pangea-asset-root *)::after {\n  animation:none!important;transition:none!important;scroll-behavior:auto!important\n}\n\n/* The live transcript remains ordinary selectable Markdown. */\n::highlight(pg-new-0){color:#007c99}\n::highlight(pg-new-1){color:#00749d}\n::highlight(pg-new-2){color:#07699d}\n::highlight(pg-new-3){color:#12609a}\n::highlight(pg-new-4){color:#1a5683}\n::highlight(pg-new-5){color:#214769}\n.pg-stream-return{display:flex;justify-content:flex-end;margin-top:8px}\n.pg-stream-return button{color:var(--pangea-link,#155da6);font-size:12px}\n@media (forced-colors: active) {\n  ::highlight(pg-new-0),::highlight(pg-new-1),::highlight(pg-new-2),\n  ::highlight(pg-new-3),::highlight(pg-new-4),::highlight(pg-new-5){color:CanvasText}\n}\n"
      document.head.appendChild(style)
      const stopPolicy = motionStore.mount(document)
      const stopOutput = installOutputMotion(document)
      const stopMotion = installTaskTransitions(document)
      const stopHints = installQuickHints(document)
      return () => { stopHints(); stopOutput(); stopMotion(); stopPolicy(); releaseLight(); style.remove() }
    }

    function ProductMark() {
      return h('span', { 'data-pangea-mark': true, 'aria-hidden': true }, h('i'), h('i'), h('i'))
    }

    function lineIcon(paths, size = 24, strokeWidth = 1.8) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, paths)
    }

    // Lucide 1.8.0, ISC; paths from the approved design's icon set.
    const productNavIcons = {"workbench":[["rect",{"width":"7","height":"9","x":"3","y":"3","rx":"1"}],["rect",{"width":"7","height":"5","x":"14","y":"3","rx":"1"}],["rect",{"width":"7","height":"9","x":"14","y":"12","rx":"1"}],["rect",{"width":"7","height":"5","x":"3","y":"16","rx":"1"}]],"analysis":[["path",{"d":"M3 7V5a2 2 0 0 1 2-2h2"}],["path",{"d":"M17 3h2a2 2 0 0 1 2 2v2"}],["path",{"d":"M21 17v2a2 2 0 0 1-2 2h-2"}],["path",{"d":"M7 21H5a2 2 0 0 1-2-2v-2"}],["path",{"d":"M7 12h10"}]],"injection":[["path",{"d":"M6 3v12"}],["circle",{"cx":"18","cy":"6","r":"3"}],["circle",{"cx":"6","cy":"18","r":"3"}],["path",{"d":"M18 9a9 9 0 0 1-9 9"}],["path",{"d":"M15 6h6"}],["path",{"d":"M18 3v6"}]],"execution":[["path",{"d":"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"}],["path",{"d":"m9 12 2 2 4-4"}]],"assets":[["path",{"d":"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"}],["path",{"d":"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"}],["path",{"d":"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"}]],"file":[["path",{"d":"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"}]],"terminal":[["path",{"d":"m7 11 2-2-2-2"}],["path",{"d":"M11 13h4"}],["rect",{"width":"18","height":"18","x":"3","y":"3","rx":"2","ry":"2"}]],"browser":[["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"}],["path",{"d":"M2 12h20"}]],"settings":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]],"workspace":[["path",{"d":"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"}]]}
    function productIcon(kind, size = 24) {
      if (kind === 'knowledge') return lineIcon([h('path', {key:'book',d:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14'})], size, 1.65)
      if (productNavIcons[kind]) return lineIcon(productNavIcons[kind].map(([tag, props], key) => h(tag, { ...props, key })), size, 1.65)
      if (kind === 'environments') return lineIcon([
        h('rect', { key: 'top', x: 3, y: 3, width: 18, height: 7, rx: 2 }),
        h('rect', { key: 'bottom', x: 3, y: 14, width: 18, height: 7, rx: 2 }),
        h('path', { key: 'lights', d: 'M7 6.5h.01M7 17.5h.01M14 6.5h3M14 17.5h3' }),
      ], size, 1.65)
      const paths = kind === 'workbench'
        ? [h('path', { key: 'a', d: 'M3.5 10.5 12 3.8l8.5 6.7V20H15v-5.8H9V20H3.5Z' })]
        : kind === 'analysis'
          ? [h('path', { key: 'a', d: 'M4 19V5' }), h('path', { key: 'b', d: 'M4 19h16' }), h('path', { key: 'c', d: 'm7 15 4-5 3 3 5-7' })]
          : kind === 'execution'
            ? [h('path', { key: 'a', d: 'M8.2 3.8h7.6l4.2 6.6-4.2 6.8H8.2L4 10.4Z' }), h('circle', { key: 'b', cx: 12, cy: 10.5, r: 2.6 }), h('path', { key: 'c', d: 'M9.5 20h5' })]
            : kind === 'assets'
              ? [h('path', { key: 'a', d: 'm12 3 8 4-8 4-8-4Z' }), h('path', { key: 'b', d: 'm4 12 8 4 8-4' }), h('path', { key: 'c', d: 'm4 17 8 4 8-4' })]
              : kind === 'agent-runtime'
                ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }), h('path', { key: 'b', d: 'M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5 7 7M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5' })]
              : kind === 'settings'
                ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }), h('path', { key: 'b', d: 'M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06L7.06 3.8l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06-.06A1.7 1.7 0 0 0 19.4 9c.12.39.33.74.6 1 .3.3.68.5 1.1.6h.1v4h-.1a1.7 1.7 0 0 0-1.7.4Z' })]
              : kind === 'terminal'
                ? [h('path', { key: 'a', d: 'm5 7 4 4-4 4' }), h('path', { key: 'b', d: 'M11 16h7' })]
                : kind === 'browser'
                  ? [h('circle', { key: 'a', cx: 12, cy: 12, r: 8 }), h('path', { key: 'b', d: 'M4 12h16M12 4c2.2 2.3 3.2 5 3.2 8s-1 5.7-3.2 8c-2.2-2.3-3.2-5-3.2-8S9.8 6.3 12 4Z' })]
                  : [h('path', { key: 'a', d: 'M5 3.5h9l5 5V20H5Z' }), h('path', { key: 'b', d: 'M14 3.5V9h5' })]
      return lineIcon(paths, size)
    }

    function utilityIcon(kind) {
      return h('span', { 'data-pangea-nav-icon': true }, productIcon(kind, 21))
    }

    function workspaceLabel(scope, workspaceList) {
      const items = Array.isArray(workspaceList?.items) ? workspaceList.items : []
      const workspace = typeof scope?.cwd === 'string'
        ? items.find(item => item.path === scope.cwd)
        : items.find(item => item.workspaceId === workspaceList?.recentWorkspaceId)
      const title = workspace?.title?.trim()
      if (title) return title
      const cwd = typeof scope?.cwd === 'string' ? scope.cwd.replace(/[\\/]+$/, '') : ''
      const name = cwd.split(/[\\/]/).pop()
      return name || '未选择工作区'
    }

    function ProductHeader({ service, scope, taskRoot, pageId, workspaceList, systemState, assistantVisible, assistantOpen, onToggleAssistant }) {
      const TaskInbox = scope?.cwd && service?.getPages?.().find(page => page.id === 'workbench')?.taskInbox
      return h('header', { 'data-pangea-topbar': true },
        h('div', { 'data-pangea-topbar-title': true }, h('span', { key:pageId, 'data-pangea-topbar-subtitle': true }, pageId === 'workbench' ? '测试工作台' : pageLabels[pageId] || 'PANGEA')),
        h('button', { type:'button', onClick:()=>service.openPage(scope,'workspaces'), 'data-pangea-project': true,
          'data-pangea-workspace': scope?.cwd || undefined, 'data-pangea-hint': scope?.cwd || undefined, 'aria-label': `当前项目：${workspaceLabel(scope, workspaceList)}` },
          productIcon('workspace', 14), h('span', null, workspaceLabel(scope, workspaceList))),
        scope?.sessionId && h(QuickActions, { key:JSON.stringify([scope.sessionId, pageId]), service, scope, pageId }),
        globalThis.dshDesktop ? h('span', { 'data-pangea-platform': true }, 'DESKTOP') : null,
        h('span', { 'data-pangea-topbar-spacer': true }),
        TaskInbox ? h(TaskInbox, { key:JSON.stringify([scope.cwd,taskRoot]), scope, taskRoot }) : null,
        h(MotionControl),
        assistantVisible ? h('button', {
          type: 'button', 'data-pangea-assistant-narrow-toggle': true,
          'aria-expanded': assistantOpen ? 'true' : 'false', onClick: onToggleAssistant,
        }, assistantOpen ? '返回分析' : 'AI 助手') : null,
        systemState && h('div', { 'data-pangea-system-state': true, 'data-state': systemState.state, role: 'status' },
          systemState.state === 'checking' ? waitMark('working') : h('span', { 'data-pangea-system-dot': true, 'aria-hidden': true }, systemState.state === 'ok' ? '✓' : '!'),
          h('span', null, systemState.label)))
    }

    function updateStatusCopy(status) {
      if (!status) return '正在读取 Desktop 版本信息…'
      if (status.phase === 'up-to-date') return '当前通道已是最新版本。'
      if (status.phase === 'checking') return status.source === 'intranet' ? '正在检查 内网更新…' : '正在读取并校验升级包…'
      if (status.phase === 'downloading' && status.activity === 'download') return `正在下载升级包 ${Math.round(status.percent ?? 0)}%`
      if (status.phase === 'downloading') return `正在校验升级包 ${Math.round(status.percent ?? 0)}%`
      if (status.phase === 'downloaded') return `${status.availableVersion ?? '升级包'} 已就绪`
      if (status.phase === 'install-error') return status.message ?? '升级未完成，当前版本已保留。'
      if (status.phase === 'error') return status.message ?? '升级包校验失败。'
      if (status.phase === 'unsupported') return status.message ?? '当前环境不支持应用内升级。'
      return '当前没有待安装的升级包。'
    }

    const settingsIcons = {"Cpu":[["path",{"d":"M12 20v2"}],["path",{"d":"M12 2v2"}],["path",{"d":"M17 20v2"}],["path",{"d":"M17 2v2"}],["path",{"d":"M2 12h2"}],["path",{"d":"M2 17h2"}],["path",{"d":"M2 7h2"}],["path",{"d":"M20 12h2"}],["path",{"d":"M20 17h2"}],["path",{"d":"M20 7h2"}],["path",{"d":"M7 20v2"}],["path",{"d":"M7 2v2"}],["rect",{"x":"4","y":"4","width":"16","height":"16","rx":"2"}],["rect",{"x":"8","y":"8","width":"8","height":"8","rx":"1"}]],"PackageCheck":[["path",{"d":"M12 22V12"}],["path",{"d":"m16 17 2 2 4-4"}],["path",{"d":"M21 11.127V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.729l7 4a2 2 0 0 0 2 .001l1.32-.753"}],["path",{"d":"M3.29 7 12 12l8.71-5"}],["path",{"d":"m7.5 4.27 8.997 5.148"}]],"SlidersHorizontal":[["path",{"d":"M10 5H3"}],["path",{"d":"M12 19H3"}],["path",{"d":"M14 3v4"}],["path",{"d":"M16 17v4"}],["path",{"d":"M21 12h-9"}],["path",{"d":"M21 19h-5"}],["path",{"d":"M21 5h-7"}],["path",{"d":"M8 10v4"}],["path",{"d":"M8 12H3"}]],"ArrowLeft":[["path",{"d":"m12 19-7-7 7-7"}],["path",{"d":"M19 12H5"}]],"ArrowRight":[["path",{"d":"M5 12h14"}],["path",{"d":"m12 5 7 7-7 7"}]],"ChevronRight":[["path",{"d":"m9 18 6-6-6-6"}]],"Pencil":[["path",{"d":"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"}],["path",{"d":"m15 5 4 4"}]],"Plus":[["path",{"d":"M5 12h14"}],["path",{"d":"M12 5v14"}]],"Settings2":[["path",{"d":"M14 17H5"}],["path",{"d":"M19 7h-9"}],["circle",{"cx":"17","cy":"17","r":"3"}],["circle",{"cx":"7","cy":"7","r":"3"}]]}
    settingsIcons.Inbox = [["polyline",{"points":"22 12 16 12 14 15 10 15 8 12 2 12"}],["path",{"d":"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"}]]
    settingsIcons.FileArchive = [["path",{"d":"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"}],["path",{"d":"M14 2v6h6"}],["path",{"d":"M10 12h4"}],["path",{"d":"M10 16h4"}],["path",{"d":"M10 8h4"}]]
    settingsIcons.Unplug = [["path",{"d":"m4 16 3-3m7-7 3-3m-5 8 3 3m-1-8 3 3m-3 5-3 3m-4-4-3-3"}],["path",{"d":"M9 6 6 9a4 4 0 0 0 0 6l3 3a4 4 0 0 0 6 0l3-3"}]]
    settingsIcons.FolderOpen = [["path",{"d":"M6 14 7.5 11a2 2 0 0 1 1.8-1H20a2 2 0 0 1 1.9 2.5l-1.5 6A2 2 0 0 1 18.5 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.7.9l.8 1.2A2 2 0 0 0 12 6H18a2 2 0 0 1 2 2v2"}]]
    settingsIcons.Activity = [["path",{"d":"M2 12h4l3-8 4 16 3-8h6"}]]
    settingsIcons.Upload = [["path",{"d":"M12 16V3m-4 4 4-4 4 4"}],["path",{"d":"M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"}]]
    settingsIcons.Plug = [["path",{"d":"M12 22v-5M6 8V3m12 5V3M4 8h16m-2 0v3a6 6 0 0 1-12 0V8"}]]
    settingsIcons.BookOpen = [["path",{"d":"M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"}]]
    function settingsIcon(name) {
      return React.cloneElement(lineIcon(settingsIcons[name].map(([tag, props], key) => h(tag, { ...props, key })), 17, 1.65), { className: 'lucide' })
    }

    function SettingsPage({ scope, visible = true, service, renderFactorySlot }) {
      const packageSettings = service.getPages?.().find(p => p.id === 'injection')?.packageSettings
      const knowledgeSettings = service.getPages?.().find(p => p.id === 'knowledge')?.knowledgeSettings
      const bridge = globalThis.dshDesktop
      const updateAvailable = typeof bridge?.getUpdateStatus === 'function'
        && typeof bridge?.importUpdatePackage === 'function'
        && typeof bridge?.installUpdate === 'function'
      const onlineAvailable = updateAvailable && typeof bridge?.checkForUpdates === 'function'
      const [updateStatus, setUpdateStatus] = React.useState(null)
      const [busyAction, setBusyAction] = React.useState(null)
      const [helperHandoff, setHelperHandoff] = React.useState(false)
      const [actionError, setActionError] = React.useState('')
      const [blockedDismissed, setBlockedDismissed] = React.useState(false)
      const [selectedSection, selectSection] = React.useState('general')
      const destination = service.getBindingTarget(scope)
      const section = destination?.panel === 'motion' ? 'motion' : destination ? 'bindings' : selectedSection
      const setSection = id => {
        if (destination) service.clearBindingTarget()
        selectSection(id)
      }
      const bindingPanels = () => node('div', 'settings-groups',
        ['extensions', 'build'].map(id => {
          const Panel = service.getBindingPanel(id)
          return h('div', { key: id, 'data-binding-panel': id,
            ref: visible && destination?.panel === id ? destination.focus : undefined },
          Panel ? h(Panel, { scope, visible, service, renderFactorySlot })
            : h('p', { className: 'panel settings-form-note', role: 'status' },
                (id === 'build' ? '自动构建' : '工具与技能') + '暂不可用，请检查对应插件是否已加载。'))
        }))
      React.useEffect(() => {
        if (!updateAvailable) return undefined
        let active = true
        void bridge.getUpdateStatus()
          .then(status => { if (active) setUpdateStatus(status) })
          .catch(() => { if (active) setActionError('版本状态读取失败，请重试。') })
        const subscriptionId = typeof bridge.subscribeUpdateStatus === 'function'
          ? bridge.subscribeUpdateStatus(status => { if (active) setUpdateStatus(status) })
          : undefined
        return () => {
          active = false
          if (typeof subscriptionId === 'number') bridge.unsubscribeUpdateStatus?.(subscriptionId)
        }
      }, [bridge, updateAvailable])

      const openModels = () => setSection('models')
      const openExtensions = id => service.openPage(scope,id)
      const checkOnline = async () => {
        if (!onlineAvailable || busyAction) return
        setBusyAction('check')
        setActionError('')
        try {
          const status = await bridge.checkForUpdates()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const importPackage = async () => {
        if (!updateAvailable || busyAction) return
        setBusyAction('import')
        setActionError('')
        try {
          const status = await bridge.importUpdatePackage()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const installPackage = async () => {
        if (!updateAvailable || busyAction || updateStatus?.phase !== 'downloaded') return
        setBusyAction('install')
        setBlockedDismissed(false)
        setHelperHandoff(false)
        setActionError('')
        try {
          const result = await bridge.installUpdate()
          if (result?.helperLaunched === true) {
            setHelperHandoff(true)
            return
          }
          const status = await bridge.getUpdateStatus()
          if (status) setUpdateStatus(status)
        } catch (error) {
          setActionError(error instanceof Error ? error.message : String(error))
        } finally {
          setBusyAction(null)
        }
      }
      const refreshUpdateStatus = async () => {
        if (!updateAvailable || busyAction) return
        setBusyAction('refresh')
        setActionError('')
        try {
          const status = await bridge.getUpdateStatus()
          if (status) setUpdateStatus(status)
        } catch {
          setActionError('版本状态读取失败，请重试。')
        } finally {
          setBusyAction(null)
        }
      }
      const updateError = actionError
        || (['error', 'install-error', 'unsupported'].includes(updateStatus?.phase) ? updateStatus?.message : '')

      const node = (tag, className, ...children) => h(tag, { className }, ...children)
      const button = (label, action, primary = false, icon = label === '返回工作台' ? 'ArrowLeft' : 'ArrowRight') => h('button', { type: 'button', className: `btn ${primary ? 'primary' : ''}`, onClick: action }, settingsIcon(icon), label)
      const badge = (label, tone = '') => node('span', `badge ${tone}`, label)
      const updateAction = (label, action, primary = false, icon = 'ArrowRight', disabled = false) => h('button', {
        type: 'button', className: `btn ${primary ? 'primary' : ''}`,
        'data-pangea-update-action': action, disabled,
        onClick: action === 'check' ? checkOnline : action === 'import' ? importPackage : action === 'refresh' ? refreshUpdateStatus : installPackage,
      }, settingsIcon(icon), label)
      const updateNotice = (title, message, tone = 'warn') => h('div', {
        className: `settings-update-notice ${tone}`, role: tone === 'danger' ? 'alert' : 'status',
      }, h('strong', null, title), h('p', null, message))
      const updatePackageFile = status => node('div', 'settings-update-file',
        settingsIcon('FileArchive'),
        h('div', null, h('strong', null, status?.packageName ?? (status?.source === 'intranet' ? '内网更新源' : '本地 ZIP 升级包')), h('p', null, status?.source === 'intranet' ? '签名升级包 · 内网' : status?.packageType === 'patch' ? '增量补丁 · 本地导入' : '完整升级 ZIP · 本地导入')),
        badge(status?.packageName ? '已选择' : '正在读取'))
      const updateRoute = (status, patch = status?.packageType === 'patch', tone = 'good') => node('div', 'settings-update-route',
        node('div', '', h('p', null, tone === 'danger' ? '当前安装' : '当前版本'), h('strong', null, status?.currentVersion ?? '正在读取')),
        settingsIcon(tone === 'danger' ? 'Unplug' : 'ArrowRight'),
        node('div', '', h('p', null, tone === 'danger' ? '补丁要求基线' : patch ? '目标版本 · 基线' : '目标版本'), h('strong', null, tone === 'danger' ? status?.baseVersion ?? '—' : status?.availableVersion ?? '—'), patch && tone !== 'danger' && status?.baseVersion ? h('span', { className: 'settings-update-base' }, `补丁基线 ${status.baseVersion}`) : null),
        badge(patch ? tone === 'danger' ? '不匹配' : '增量补丁' : '完整升级包', tone))
      const updatePanel = () => {
        const online = updateStatus?.source === 'intranet'
        const transferring = updateStatus?.activity === 'download'
        const phase = updateStatus?.phase ?? (actionError ? 'status-error' : updateAvailable ? 'loading' : 'unsupported')
        const unpackagedEnvironment = phase === 'unsupported' && /已打包的 Windows/.test(updateStatus?.message ?? '')
        const baseMismatch = phase === 'error' && updateStatus?.packageType === 'patch' && Boolean(updateStatus.baseVersion) && updateStatus.baseVersion !== updateStatus.currentVersion
        const activeBlocked = phase === 'downloaded' && !blockedDismissed && /分析.*(?:运行|进行)/.test(updateStatus?.message ?? '')
        const phaseTitle = helperHandoff ? '正在准备重启' : activeBlocked ? '先完成正在运行的分析' : phase === 'downloaded' && busyAction === 'install' ? '正在检查安装条件' : ({
          available: '发现新版本', loading: '正在读取版本状态', idle: '当前没有待安装的升级包', checking: online ? '正在检查 内网更新' : '正在读取升级包', 'up-to-date': '已是最新版本',
          downloading: transferring ? '正在下载升级包' : '正在校验升级包', downloaded: '升级已就绪', error: online ? '在线更新未完成' : baseMismatch ? '补丁基线与当前版本不一致' : '这个升级包未通过校验',
          'install-error': '升级未完成，当前版本可继续使用', unsupported: '当前环境不支持应用内升级', 'status-error': '暂时无法读取版本状态',
        }[phase] ?? '版本状态暂不可用')
        const descriptions = {
          available: '查看更新说明，再决定是否下载。',
          loading: '正在读取当前 Desktop 与本地升级包状态。',
          idle: onlineAvailable ? '检查 内网更新，或从本机导入签名升级包。' : '从本机选择完整升级包或增量补丁。',
          'up-to-date': '当前发布通道没有更高版本。',
          checking: online ? '正在查找当前通道的新版本并验证更新清单。' : '正在识别包类型并准备校验。',
          downloading: transferring ? '正在从内网下载已锁定版本的升级包，完成后自动校验。' : '检查包的完整性、签名与版本兼容性。',
          downloaded: '升级包已验证。完成当前工作后，可以安排安装并重启。',
          error: baseMismatch
            ? `请选择以 ${updateStatus.currentVersion} 为基线的补丁，或使用完整升级包。`
            : '当前版本保持不变，尚未准备任何安装操作。',
          'install-error': `目标版本 ${updateStatus?.availableVersion ?? '—'} 未能完成安装，当前可用版本已经恢复启动。`,
          unsupported: updateStatus?.message ?? 'ZIP 升级仅在已打包的 Windows Desktop 中可用。',
          'status-error': '尚未确认是否有准备完成的升级包。',
        }
        const content = []
        const busyImport = (busyAction === 'import' || busyAction === 'check') || phase === 'checking' || phase === 'downloading'
        const busyInstall = busyAction === 'install'
        const hasError = Boolean(updateError)
        if (helperHandoff) {
          content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': '正在重启', 'aria-busy': 'true' }, h('span')))
          content.push(h('p', { className: 'settings-form-note' }, 'Desktop 将退出并重新启动，请等待升级完成。'))
        } else if (activeBlocked) {
          content.push(updateNotice('分析会话正在运行', '升级包已保留。任务结束后，返回版本设置重试安装。'))
          content.push(node('div', 'callout settings-update-idle', node('div', 'row', settingsIcon('Activity'), h('span', { className: 'small' }, '你可以返回任务列表查看运行状态。'))))
        } else if (busyInstall && phase === 'downloaded') {
          content.push(h('div', { className: 'settings-update-progress', role: 'progressbar', 'aria-label': '正在检查安装条件', 'aria-busy': 'true' }, h('span', { style: { width: '34%' } })))
          content.push(h('p', { className: 'settings-form-note' }, '请保持 Desktop 打开，确认安装条件后将开始升级。'))
        } else if (phase === 'checking' || phase === 'downloading') {
          content.push(updatePackageFile(updateStatus))
          if (phase === 'downloading') {
            const percent = Math.round(Math.max(0, Math.min(100, updateStatus?.percent ?? 0)))
            content.push(h('div', { className: 'settings-update-progress', role: 'progressbar', 'aria-label': transferring ? '升级包下载进度' : '升级包校验进度', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent }, h('span', { style: { width: `${percent}%` } })))
            content.push(node('div', 'settings-update-progress-label', h('span', null, transferring ? '下载中' : '校验中'), h('strong', null, `${percent}%`)))
          } else {
            content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': online ? '正在检查在线更新' : '正在读取本地升级包', 'aria-busy': 'true' }, h('span')))
            content.push(h('p', { className: 'settings-form-note' }, '请保持 PANGEA Desktop 打开。'))
          }
        } else if (phase === 'downloaded') {
          content.push(updateRoute(updateStatus))
          content.push(node('div', 'settings-update-check', settingsIcon('PackageCheck'), h('span', null, '签名与文件完整性校验已完成。')))
          if (updateStatus?.packageType === 'patch' && updateStatus.baseVersion) {
            const matches = updateStatus.baseVersion === updateStatus.currentVersion
            content.push(node('div', `settings-update-check ${matches ? '' : 'warning'}`, settingsIcon(matches ? 'PackageCheck' : 'ArrowRight'), h('span', null, `补丁基线 ${updateStatus.baseVersion}${matches ? ' 与当前版本一致。' : ` 与当前版本 ${updateStatus.currentVersion} 不一致，不能安装。`}`)))
          }
          if (updateStatus?.message) content.push(updateNotice('安装暂未开始', updateStatus.message))
          if (busyInstall) content.push(h('div', { className: 'settings-update-progress indeterminate', role: 'progressbar', 'aria-label': '正在准备安全重启', 'aria-busy': 'true' }, h('span')))
        } else if (phase === 'error' || phase === 'install-error' || phase === 'unsupported') {
          if (baseMismatch) content.push(updateRoute(updateStatus, true, 'danger'))
          else if (phase === 'error' && updateStatus?.packageName) content.push(updatePackageFile(updateStatus))
          const signatureFailure = phase === 'error' && /签名/.test(updateStatus?.message ?? '')
          content.push(updateNotice(phase === 'unsupported' ? '升级能力不可用' : phase === 'install-error' ? '安装助手报告升级失败' : baseMismatch ? '不能应用这份补丁' : signatureFailure ? '签名校验失败' : online ? '在线更新失败' : '升级包没有通过校验', unpackagedEnvironment ? '当前运行环境没有提供升级包导入与安装能力。' : baseMismatch ? '增量包仅适用于它声明的原始版本。当前安装尚未发生变更。' : phase === 'install-error' ? updateStatus?.message ?? '安装助手未返回失败详情。' : signatureFailure ? '请选择由 PANGEA Desktop 构建生成的签名完整包或补丁包。' : updateStatus?.message ?? updateError ?? descriptions[phase], phase === 'unsupported' ? 'info' : baseMismatch || phase === 'install-error' ? 'warn' : 'danger'))
        } else if (phase === 'status-error') {
          content.push(updateNotice('状态读取失败', '请重新读取最新版本状态。', 'warn'))
        } else if (phase === 'available') {
          content.push(updateNotice(`发现 v${updateStatus.availableVersion}`, '查看更新日志，了解新增功能、问题修复和升级注意事项。', 'info'))
        } else if (phase === 'idle' || phase === 'up-to-date') {
          content.push(node('div', 'callout settings-update-idle', node('div', 'row', settingsIcon('FolderOpen'), h('span', { className: 'small' }, onlineAvailable ? '启动后自动检查；下载与安装均由你确认。也可导入离线 ZIP。' : '选择原始 ZIP 文件，无需提前解压。'))))
        } else {
          content.push(node('div', 'settings-update-progress indeterminate', h('span')))
        }
        if (actionError && phase !== 'status-error' && updateStatus?.phase !== 'error' && updateStatus?.phase !== 'install-error') {
          content.push(updateNotice('操作未完成', actionError))
        } else if (hasError && phase === 'loading') {
          content.push(updateNotice('状态读取失败', updateError, 'danger'))
        }

        const actions = []
        if (helperHandoff) {
          actions.push(updateAction('正在重启…', 'install', true, 'PackageCheck', true))
        } else if (activeBlocked) {
          actions.push(button('查看分析任务', () => service.openPage(scope, 'analysis'), true))
          actions.push(h('button', { type: 'button', className: 'settings-update-return', onClick: () => setBlockedDismissed(true) }, '返回版本设置'))
        } else if (busyInstall && phase === 'downloaded') {
          actions.push(updateAction('正在检查…', 'install', true, 'PackageCheck', true))
        } else if (phase === 'status-error') {
          actions.push(updateAction(busyAction === 'refresh' ? '正在重新读取…' : '重新读取状态', 'refresh', true, 'PackageCheck', busyAction === 'refresh' || !updateAvailable))
        } else if (phase === 'available' && typeof bridge?.showUpdateNotes === 'function') {
          actions.push(button('查看更新日志', () => { void bridge.showUpdateNotes().catch(() => setActionError('更新说明未能打开，请重试。')) }, true))
        } else if (phase === 'downloaded') {
          const baseMatches = updateStatus?.packageType !== 'patch' || !updateStatus.baseVersion || updateStatus.baseVersion === updateStatus.currentVersion
          actions.push(updateAction(busyInstall ? '正在准备重启…' : updateStatus?.message ? '重试安装' : '安装并重启', 'install', true, 'PackageCheck', busyInstall || busyImport || !baseMatches))
          actions.push(updateAction(busyImport ? '正在读取…' : '重新导入', 'import', false, 'FileArchive', busyImport || busyInstall))
        } else if (phase === 'checking' || phase === 'downloading' || busyInstall) {
          actions.push(updateAction(phase === 'downloading' ? (transferring ? '正在下载…' : '正在校验…') : busyInstall ? '正在准备重启…' : '正在读取…', 'import', true, 'PackageCheck', true))
        } else if (phase !== 'unsupported') {
          if (onlineAvailable) actions.push(updateAction('检查在线更新', 'check', true, 'PackageCheck', phase === 'loading' || busyImport || busyInstall))
          actions.push(updateAction(busyImport ? (phase === 'checking' ? '正在读取…' : '正在打开…') : baseMismatch ? '选择兼容升级包' : phase === 'install-error' ? '重新导入升级包' : phase === 'error' ? '重新选择升级包' : '导入升级包', 'import', true, phase === 'error' || baseMismatch ? 'FolderOpen' : 'Upload', phase === 'loading' || !updateAvailable || busyImport || busyInstall))
          if (phase === 'install-error') actions.push(h('button', { type: 'button', className: 'settings-update-return', onClick: () => service.openPage(scope, 'workbench') }, '返回工作台'))
        } else {
          actions.push(updateAction('导入升级包', 'import', true, 'FileArchive', true))
        }

        return h(React.Fragment, null,
          node('div', 'settings-section-head', node('div', '', h('h2', null, '版本与升级'), h('p', null, onlineAvailable ? '从内网获取更新，或导入签名升级包；校验后选择合适的时间安装。' : '导入签名升级包，校验后选择合适的时间安装。'))),
          node('div', 'settings-main-cols',
            h('section', { className: 'panel settings-update-card', 'data-pangea-update-state': phase },
              node('div', 'settings-version-hero', h(ProductMark), node('div', '', h('h3', null, 'PANGEA Desktop'), h('p', null, '当前版本 ', h('strong', null, updateStatus?.currentVersion ?? (hasError ? '读取失败' : '正在读取')), ' · Windows'))),
              node('div', 'divider'), node('div', 'settings-fine-label', 'DESKTOP UPDATE'),
              h('h3', { className: 'settings-update-title' },
                activeBlocked ? waitMark('waiting') : helperHandoff || busyInstall || busyImport || phase === 'loading' ? waitMark('working') : null,
                phaseTitle),
              h('p', { className: 'settings-update-description' }, helperHandoff ? '安装助手已经接管接下来的版本替换。' : activeBlocked ? '当前仍有分析会话运行，安装与重启未执行。' : busyInstall && phase === 'downloaded' ? '正在检查运行中的分析并准备已验证升级包。' : descriptions[phase] ?? updateStatusCopy(updateStatus)),
              ...content,
              node('div', 'settings-update-actions', ...actions)),
            h('aside', { className: 'panel settings-help', 'aria-label': '升级前了解' },
              h('h2', { className: 'panel-title' }, updateAvailable && phase !== 'unsupported' ? '升级前了解' : '当前环境'),
              h('p', null, updateAvailable && phase !== 'unsupported' ? '使用 PANGEA Desktop 构建生成的原始签名 ZIP。' : unpackagedEnvironment ? '应用内 ZIP 升级仅由已打包的 Windows Desktop 提供。' : updateStatus?.message ?? '应用内 ZIP 升级仅由已打包的 Windows Desktop 提供。'),
              updateAvailable && phase !== 'unsupported' ? h(React.Fragment, null,
                node('div', 'divider'), h('h3', null, '完整包'), h('p', null, '完整校验后准备替换当前版本。'),
                h('h3', null, '增量补丁'), h('p', null, '只接受与当前版本严格匹配的补丁基线。'),
                node('div', 'divider'), h('p', null, '有分析会话运行时，安装与重启会被阻止。可以先完成当前分析。')) : null)))
      }
      const card = (title, description, icon, state, metrics, note, action) => h('section', { className: 'settings-overview-card', 'data-icon': icon },
        node('div', 'settings-overview-head', node('div', 'settings-brand-icon', settingsIcon(icon)), node('div', 'settings-overview-copy', node('div', 'settings-overview-title', h('h3', null, title), state), h('p', null, description)), action),
        metrics, note && node('div', 'settings-overview-foot', node('span', 'settings-form-note', note)))

      const modelCard = card('讨论助手模型', '管理讨论时使用的模型和接口。', 'Cpu', null, null, null, button('打开模型设置', openModels, true))
      const executorCard = card('分析执行器', '在新建分析时选择外部 Agent 和模型。', 'Activity', badge('创建时检查'), null, null, button('选择分析执行器', () => service.requestRunCreation(scope)))

      const extensionCard = card('MCP 与 Skills', '安装技能，管理服务，按流程选择可用的工具。', 'Plug', null, null, null,
        h('div',{className:'settings-shortcuts'},
        button('打开流程绑定', () => setSection('bindings'), true),
        h('button', { type: 'button', className: 'btn', 'data-pangea-native-extensions': 'mcp', onClick: () => openExtensions('mcp') }, '管理 MCP'),
        h('button', { type:'button', className:'btn', 'data-pangea-native-extensions':'skills', onClick:()=>openExtensions('skills') }, '管理 Skills')))
      const versionCard = card('版本与升级', '导入并校验 PANGEA Desktop 签名升级包。', 'PackageCheck', badge('Windows'),
        node('div', 'settings-overview-metrics', node('div', '', node('span', '', '当前版本'), node('strong', '', updateStatus?.currentVersion ?? (updateAvailable ? '待读取' : '未打包'))), node('div', '', node('span', '', '升级状态'), node('strong', '', !updateAvailable ? '当前环境不支持' : actionError ? '读取失败' : !updateStatus ? '正在读取' : updateStatus.phase === 'idle' ? '暂无待安装包' : updateStatusCopy(updateStatus)))),
        '支持完整包与严格匹配基线的增量补丁', button('管理版本', () => setSection('update')))
      const help = node('aside', 'panel settings-help', h('h2', { className: 'panel-title' }, '设置作用范围'), h('p', null, '分析使用外部 Agent，在新建分析中选择并检查就绪状态；讨论助手使用这里配置的内部模型。两类配置分别生效。'), node('div', 'divider'), h('h3', null, '升级你的 Desktop'), h('p', null, '选择原始签名 ZIP，无需提前解压。完成校验后，再决定何时安装并重启。'), h(WaitStylePicker))
      return node('section', 'pangea-ui pangea-settings-workspace',
        h(productUi.PageHeader, { title: '设置', onBack: () => service.openPage(scope, destination?.source || 'workbench'), backLabel: destination ? '返回原页面' : '返回工作台' }),
        node('div', 'settings-layout', h('nav', { className: 'settings-nav', 'aria-label': '设置分类' },
          [['general', '概览', 'SlidersHorizontal'], ['motion', '外观与动效', 'Activity'], ['models', '讨论助手模型', 'Cpu'], ['bindings', '流程绑定', 'Plug'],
            ...(knowledgeSettings ? [['knowledge', '团队知识库', 'BookOpen']] : []),
            ...(packageSettings ? [['build-packages', '构建包管理', 'PackageCheck']] : []),
            ['update', '版本与升级', 'PackageCheck']].map(([id, title, icon]) => h('button', { key: id, type: 'button', ref: section === id ? selectionRef : null, className: section === id ? 'active' : '', 'aria-current': section === id ? 'page' : undefined, onClick: () => setSection(id) }, settingsIcon(icon), title))),
          h('div', { key: section, className: 'settings-content', 'data-settings-section': section }, section === 'update' ? updatePanel()
            : section === 'motion' ? h(AppearanceSettings)
            : section === 'bindings' ? bindingPanels()
            : section === 'knowledge' && knowledgeSettings ? h(knowledgeSettings, { scope, visible })
            : section === 'build-packages' && packageSettings ? h(packageSettings, { scope, visible })
            : section === 'models' ? h('div', { 'data-pangea-native-models': true },
              renderFactorySlot('settings.section.view', { id: 'models', close: () => setSection('general') }))
            : node('div', 'settings-groups',
              h('section', { className: 'panel settings-group', 'aria-label': '执行器和模型' }, executorCard, modelCard),
              h('section', { className: 'panel settings-group', 'aria-label': '工具与技能' }, extensionCard),
              knowledgeSettings && h('section', { className: 'panel settings-group', 'aria-label': '团队知识库' },
                card('团队知识库', '连接 CodeHub，设置自动同步和合并请求审核。', 'BookOpen', null, null, null,
                  button('配置知识源', () => setSection('knowledge')))),
              h('section', { className: 'panel settings-group', 'aria-label': '版本' }, versionCard),
              help))))
    }

    function assistantGlyph() {
      return lineIcon([
        h('path', { key: 'a', d: 'M4 16.5 8.5 12l3.2 2.8L19.5 6' }),
        h('path', { key: 'b', d: 'M5 4h14v16H5Z' }),
        h('circle', { key: 'c', cx: 8.5, cy: 12, r: 1 }),
      ], 28, 1.8)
    }

    function chinesePhase(value) {
      return { PREPARING: '准备中', PLANNING: '规划中', ANALYZING: '分析中', REVIEWING: '检查分析结果', REVIEW: '检查分析结果', INDEPENDENT_REVIEW: '独立检查', COMPARISON_REVIEW: '对照检查', TARGETED_CLOSURE: '完善结果', COMPLETED: '已完成', COMPLETE: '已完成', FAILED: '需要处理', STOPPED: '已停止', INTERRUPTED: '已中断', PENDING: '等待开始', QUEUED: '等待处理', RUNNING: '运行中', FINALIZING: '保存结果' }[String(value ?? '').toUpperCase()] ?? value
    }

    function AssistantPageHeader({ context, onClose }) {
      const record = context?.activeConversationKind === 'analysis' || context?.activeConversationKind === 'architecture'
      const tabs = [
        ['overview', '概览'],
        ['flows', '业务流程'],
        ...(context?.riskApplicable === false ? [] : [['risks', '风险']]),
        ['cases', '测试用例'],
        ['workflow', '运行过程'],
      ]
      const tabCounts = context?.tabCounts ?? {}
      const title = context?.taskTitle || context?.title || '当前分析'
      return h('header', { 'data-pangea-assistant-page-head': true },
        h('div', { 'data-pangea-assistant-page-title-row': true },
          h('div', null, h('h1', { title }, title)),
          h('button', { type: 'button', 'data-pangea-assistant-back': true, onClick: onClose }, lineIcon([h('path', { key:'back', d:'M20 12H4m7-7-7 7 7 7' })],16), '返回任务')),
        h('nav', { 'data-pangea-assistant-task-tabs': true, 'aria-label': '任务页面' }, tabs.map(([type, label]) =>
          h('button', { key: type, type: 'button', 'aria-current': type === (record ? 'workflow' : 'overview') ? 'page' : undefined,
            onClick: () => { onClose(); context?.onOpenTab?.(type) },
          }, label, Number.isFinite(tabCounts[type]) ? h('small', null, ` ${tabCounts[type]}`) : null))))
    }

    function AssistantHeader({ context }) {
      const [detailsExpanded, setDetailsExpanded] = React.useState(false)
      const [pending, setPending] = React.useState(null)
      const [failure, setFailure] = React.useState(null)
      const operationRef = React.useRef(null)
      const percent = Number.isFinite(context?.percent) ? Math.max(0, Math.min(100, context.percent)) : undefined
      const conversations = Array.isArray(context?.conversations) ? context.conversations : []
      const activeConversation = conversations.find(item => item.conversation_id === context?.activeConversationId)
      const kind = activeConversation?.kind ?? context?.activeConversationKind
      const kindLabel = item => item.kind_label || ({ analysis: '分析记录', architecture: '图表', assistant: '讨论' }[item.kind] ?? '讨论')
      const discussionContext = context?.discussionContext ?? {}
      const focus = discussionContext.focus
      const relatedItems = Array.isArray(discussionContext.relatedItems) ? discussionContext.relatedItems : []
      const relatedCases = relatedItems.filter(item => item.kind === 'case')
      const relatedLinks = relatedCases.length > 1
        ? [{ kind: 'cases', id: '', label: `测试用例（${relatedCases.length}） ↗` }, ...relatedItems.filter(item => item.kind !== 'case')]
        : relatedItems
      const sources = Array.isArray(discussionContext.sources) ? discussionContext.sources : []
      const analysisConversation = conversations.find(item => item.kind === 'analysis' && item.session_id
        && (!context.ownerSessionId || item.session_id === context.ownerSessionId))
      const pendingType = context?.conversationPending || (pending?.taskId === context?.taskId ? pending?.type : '')
      const busy = Boolean(pendingType)
      const error = !busy && context?.taskId && failure?.taskId === context.taskId ? failure.message : ''
      const taskTitle = context?.taskTitle || context?.title || '选择一个分析任务'
      const runAction = async (type, conversationId) => {
        if (!context?.taskId || busy || operationRef.current?.taskId === context.taskId) return
        const callback = type === 'create' ? context.onCreateConversation : context.onSelectConversation
        if (typeof callback !== 'function' || (type === 'select' && conversationId === context.activeConversationId)) return
        const operation = { taskId: context.taskId, type, conversationId }
        operationRef.current = operation
        setPending(operation)
        setFailure(null)
        try {
          await callback(conversationId)
        } catch (reason) {
          if (operationRef.current === operation) setFailure({ taskId: operation.taskId,
            message: `${type === 'create' ? '新建讨论失败' : '切换会话失败'}：${reason?.message || String(reason)}` })
        } finally {
          if (operationRef.current === operation) {
            operationRef.current = null
            setPending(null)
          }
        }
      }
      const feedback = busy ? pendingType === 'create' ? '正在创建讨论会话…' : '正在切换会话…'
        : error || (kind === 'analysis' ? '分析记录只读；可新建讨论，继续提问。'
          : kind === 'architecture' ? '当前图表的生成记录。' : '讨论会话，可以继续提问。')
      const conversationTitle = activeConversation?.display_title || activeConversation?.title || '新讨论'
      if (kind === 'assistant') return h('aside', { 'data-pangea-assistant-head': true, 'data-conversation-kind': kind, 'aria-label': 'AI 助手当前任务' },
        h('div', { 'data-pangea-assistant-discussion-top': true },
          h('div', null,
            h('h2', null, '讨论当前分析'),
            h('p', { title: `${taskTitle} · ${conversationTitle}` }, `${taskTitle} · ${conversationTitle}`)),
          h('div', { 'data-pangea-assistant-discussion-controls': true },
            h('div', { 'data-pangea-assistant-session-badge': true },
              h('span', { 'aria-hidden': 'true' }, '讨论会话'),
              h('select', { 'data-pangea-assistant-select': true, 'aria-label': '切换任务会话',
                disabled: busy || !conversations.length, value: context?.activeConversationId ?? '',
                onChange: event => runAction('select', event.target.value),
              }, conversations.map(item => h('option', { key: item.conversation_id, value: item.conversation_id }, `${kindLabel(item)} · ${item.display_title || item.title}`)))),
            h('div', { 'data-pangea-assistant-discussion-actions': true },
              h('button', { type: 'button', 'data-pangea-assistant-new': true, disabled: busy || !context?.taskId,
                onClick: () => runAction('create') }, pendingType === 'create' ? '创建中…' : '新建讨论')))),
        h('div', { 'data-pangea-assistant-discussion-callout': true },
          lineIcon([h('path', { key: 'link', d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' }), h('path', { key: 'chain', d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' })], 16),
          `上下文：当前任务 / ${discussionContext.runId || context?.runId ? `RUN ${String(discussionContext.runId || context.runId).replace(/^run[-_ ]/i, '')}` : '待启动'}${focus ? ` / ${focus.kind === 'risk' ? '风险' : '用例'} ${focus.id}` : ''}`,
          h('button', {
            type: 'button', 'data-pangea-assistant-context-toggle': true, 'aria-expanded': detailsExpanded,
            onClick: () => setDetailsExpanded(!detailsExpanded),
          }, detailsExpanded ? '收起详情' : '查看详情')),
        h('div', { 'data-pangea-assistant-right': true, 'data-expanded': detailsExpanded },
        h('section', { 'data-pangea-assistant-context': true, 'aria-label': '当前分析上下文' },
          h('h3', null, '当前上下文'),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '任务'), h('strong', null, taskTitle)),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '运行'), h('strong', null, discussionContext.runId ? `RUN ${String(discussionContext.runId).replace(/^run[-_ ]/i, '')}` : '待启动')),
          focus ? h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '关注对象'), h('strong', null, `${focus.id} · ${focus.title}`)) : null,
          analysisConversation ? h('button', { type: 'button', 'data-pangea-assistant-analysis-record': true, disabled: busy,
            onClick: () => runAction('select', analysisConversation.conversation_id) }, '查看分析记录 ↗') : null),
        h('section', { 'data-pangea-assistant-related': true, 'aria-label': '相关内容' },
          h('h3', null, '相关内容'),
          focus ? h('button', { type: 'button', onClick: () => context.onNavigateTo?.(focus.kind, focus.id) }, focus.kind === 'risk' ? '风险详情 ↗' : '用例详情 ↗') : null,
          ...relatedLinks.map(item => h('button', { key: `${item.kind}:${item.id}`, type: 'button', onClick: () => context.onNavigateTo?.(item.kind, item.id) }, item.label)),
          ...sources.map((item, index) => h('button', { key: `${item.location}:${index}`, type: 'button', onClick: () => context.onOpenSource?.(item.location), title: item.location }, item.label)))),
        h('p', { 'data-pangea-assistant-discussion-status': true, role: 'status' }, busy && waitMark('working'), feedback),
        error ? h('p', { role: 'alert', 'data-pangea-assistant-discussion-error': true }, error) : null)
      return h('aside', { 'data-pangea-assistant-head': true, 'data-conversation-kind': kind || 'analysis', 'aria-label': 'AI 助手当前任务' },
        h('div', { 'data-pangea-assistant-title': true }, h('span', null, kind === 'assistant' ? '讨论当前分析' : 'AI 助手')),
        h('div', { 'data-pangea-assistant-card': true },
          h('span', { 'data-pangea-assistant-icon': true }, assistantGlyph()),
          h('span', { style: { minWidth: 0 } },
            h('span', { 'data-pangea-assistant-section-label': true }, '当前任务'),
            h('span', { 'data-pangea-assistant-name': true, style: { display: 'block' }, title: taskTitle }, taskTitle),
            (context?.repository || (context?.target && context.target !== taskTitle)) ? h('span', { 'data-pangea-assistant-meta': true }, [context.repository, context.target !== taskTitle && context.target].filter(Boolean).join(' · ')) : null)),
        context?.taskId ? h('section', { 'data-pangea-assistant-context': true, 'aria-label': '当前分析上下文' },
          h('div', { 'data-pangea-assistant-context-heading': true }, '当前上下文'),
          h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, '运行'), h('strong', null, discussionContext.runId ? `RUN ${discussionContext.runId}` : '待启动')),
          focus ? h('div', { 'data-pangea-assistant-context-row': true }, h('span', null, focus.kind === 'risk' ? '关注风险' : '关注用例'), h('strong', null, `${focus.id} · ${focus.title}`)) : null,
          relatedItems.length ? h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '关联内容'),
            h('div', { 'data-pangea-assistant-context-links': true }, relatedItems.map(item => h('button', {
              key: `${item.kind}:${item.id}`, type: 'button', onClick: () => context.onNavigateTo?.(item.kind, item.id),
            }, item.label)))) : null,
          sources.length ? h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '源码依据'),
            h('div', { 'data-pangea-assistant-context-links': true }, sources.map((item, index) => h('button', {
              key: `${item.location}:${index}`, type: 'button', onClick: () => context.onOpenSource?.(item.location), title: item.location,
            }, item.label)))) : null,
          kind === 'assistant' && analysisConversation ? h('button', {
            type: 'button', 'data-pangea-assistant-analysis-record': true, disabled: busy,
            onClick: () => runAction('select', analysisConversation.conversation_id),
          }, '查看分析记录') : null) : null,
        h('div', { 'data-pangea-assistant-conversations': true, 'aria-busy': busy },
          h('div', null,
            h('span', { 'data-pangea-assistant-section-label': true }, '当前会话'),
            h('div', { 'data-pangea-assistant-actions': true },
              h('select', {
                'data-pangea-assistant-select': true,
                'aria-label': '切换任务会话',
                disabled: busy || !conversations.length,
                value: context?.activeConversationId ?? '',
                onChange: event => runAction('select', event.target.value),
              }, conversations.length
                ? conversations.map(item => h('option', { key: item.conversation_id, value: item.conversation_id }, `${kindLabel(item)} · ${item.display_title || item.title}`))
                : h('option', { value: '' }, '尚未创建会话')),
              h('button', { type: 'button', 'data-pangea-assistant-new': true,
                disabled: busy || !context?.taskId,
                onClick: () => runAction('create'),
              }, lineIcon([
                h('path', { key: 'outline', d: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8A8.5 8.5 0 0 1 12.5 3H13' }),
                h('path', { key: 'horizontal', d: 'M17 3v8' }), h('path', { key: 'vertical', d: 'M13 7h8' }),
              ], 14), pendingType === 'create' ? '创建中…' : '新建讨论'))),
          context?.phase && kind !== 'assistant' ? h('div', { 'data-pangea-assistant-meta': true },
            `${chinesePhase(context.phase)}${kind === 'analysis' && percent !== undefined ? ` · ${percent}%` : ''}`) : null,
          h('p', { 'data-pangea-assistant-feedback': error ? 'error' : 'status', role: error ? 'alert' : 'status', 'aria-live': 'polite' },
            !busy && !error && kind === 'analysis'
              ? [h('strong', { key: 'heading' }, '本次分析记录为只读'), h('span', { key: 'description' }, '新建讨论会自动带入当前分析的上下文。')]
              : h(React.Fragment,null,busy && waitMark('working'),feedback))))
    }

    function shouldShowAssistantProcess(context) {
      return Boolean(context?.taskId) && (!context.activeConversationKind && !context.activeConversationId && !context.activeConversationSessionId
        || context.activeConversationKind === 'analysis'
        || context.activeConversationKind === 'architecture'
        || (!context.activeConversationKind && context.activeConversationSessionId === context.ownerSessionId))
    }

    function AssistantProcess({ context }) {
      if (!shouldShowAssistantProcess(context)) return null
      const process = context.process ?? {}
      const lastActivity = process.last_activity_at ? new Date(process.last_activity_at).getTime() : NaN
      const activityAge = Number.isFinite(lastActivity) ? Math.max(0, Date.now() - lastActivity) : NaN
      const activityLabel = !Number.isFinite(activityAge) ? '' : activityAge < 60000
        ? `${Math.max(1, Math.round(activityAge / 1000))} 秒前`
        : activityAge < 3600000 ? `${Math.round(activityAge / 60000)} 分钟前`
          : activityAge < 86400000 ? `${Math.round(activityAge / 3600000)} 小时前`
            : new Date(lastActivity).toLocaleString('zh-CN')
      const events = Array.isArray(process.events) ? [...process.events].reverse() : []
      const output = typeof process.output === 'string' && process.output.trim() !== ''
        ? process.output
        : ['stopped','failed','interrupted','killed','completed'].includes(process.status) ? '本次执行没有记录文本输出。' : '等待 Agent 产生可显示的过程输出…'
      const status = process.status ?? 'preparing'
      const feedbackMode = ({
        preparing:'working', pending:'queued', queued:'queued', starting:'working', finalizing:'working',
        running:events.length || process.output ? 'working' : 'thinking', stopping:'stopping',
        completed:'success', failed:'error', interrupted:'error', stopped:'idle', killed:'idle',
        waiting_for_input:'waiting', awaiting_confirmation:'waiting',
      })[status]
      const statusLabel = {
        waiting_for_input: '等待输入', awaiting_confirmation: '等待确认',
        preparing: '准备中', pending: '等待开始', finalizing: '保存结果', starting: '正在启动', queued: '排队中', running: context.activeConversationKind === 'architecture' ? '生成中' : '运行中', stopping: '正在停止',
        completed: '已完成', failed: '失败', killed: '已停止', stopped: '已停止', interrupted: '已中断',
      }[status] ?? chinesePhase(status)
      return h(React.Fragment, null,
        h('section', { 'data-pangea-assistant-process': true, 'aria-label': '当前任务分析过程' },
        h('div', { 'data-pangea-assistant-process-head': true },
          status === 'running' && waitMark(feedbackMode,'wave'),
          h('span', null, h('strong', null, context.activeConversationKind === 'architecture' ? '图表生成 · 执行记录' : '源码区域分析 · 执行记录'),
            context.runId ? h('small', { 'data-pangea-assistant-process-run': true }, `RUN ${String(context.runId).replace(/^run[-_ ]/i, '')}${context?.sourceFileCount ? ` · ${context.sourceFileCount} 个文件` : ''}${context?.sourceFrozen ? ' · 冻结源码' : ''}`) : null),
          h('span', { 'data-pangea-assistant-process-status': status }, feedbackMode && waitMark(feedbackMode), statusLabel)),
        process.error ? h('div', { 'data-pangea-assistant-process-error': true, role: 'alert' }, process.error) : null,
        events.length ? h('ol', { 'data-pangea-assistant-process-events': true, 'aria-label': '最近的执行步骤，按时间倒序' }, events.map((event, index) => {
          const date = event.at != null && event.at !== '' ? new Date(event.at) : null
          const timed = date && Number.isFinite(date.getTime())
          const title = event.title || event.label || chinesePhase(event.stage) || '运行事件'
          const hasDiagnostic = event.label && event.label !== title
          const headline = h(React.Fragment, null, h('strong', null, title),
            event.note ? h('small', { 'data-pangea-event-note': true }, event.note) : null,
            event.duration ? h('small', { 'data-pangea-event-duration': true }, event.duration) : null)
          return h('li', {
            key:`${context.runId || context.taskId}:${event.at ?? index}:${event.stage ?? ''}:${event.tone ?? ''}:${event.ordinal ?? index}`,
            'data-pangea-assistant-process-event': event.tone || 'info',
          },
            h('span', { 'data-pangea-assistant-process-dot': true, 'aria-hidden': true }),
            h('div', null,
              hasDiagnostic ? h('details', { 'data-pangea-event-data': true },
                h('summary', { title:'展开或收起执行详情' }, headline, lineIcon([h('path', { key:'more', d:'m6 9 6 6 6-6' })], 16)),
                h('div', null, event.label)) : headline,
              event.summary ? h('div', { 'data-pangea-assistant-process-summary': true }, event.summary) : null,
              event.source ? h('code', null, event.source) : null,
              event.flowId && context.onNavigateTo ? h('button', { type: 'button', 'data-pangea-assistant-process-flow': true,
                onClick: () => context.onNavigateTo('flow', event.flowId) }, '查看对应流程 ↗') : null),
            timed ? h('time', { dateTime: date.toISOString(), title: date.toLocaleString('zh-CN') },
              date.toLocaleTimeString('zh-CN', { hour12:false })) : null)
        })) : null,
        h(ProcessOutput, { key:JSON.stringify([context.taskId,context.runId,context.attemptId,context.activeConversationId]),
          initiallyOpen:!events.length, active:status==='running' && !!process.output,
          updating:['preparing','pending','queued','starting','running','finalizing','stopping'].includes(status),
          raw:typeof process.output==='string'?process.output:'' },
          context.renderProcessOutput ? context.renderProcessOutput(output) : output)),
        h('footer', { 'data-pangea-assistant-process-footer': true },
          h('span', null, activityLabel ? `最近活动 · ${activityLabel}` : ''),
          h('button', { type: 'button', onClick: () => context.onOpenTab?.('workflow') }, '← 返回运行过程')))
    }

    function assistantSessionId(context) {
      if (!context?.taskId || !context.activeConversationSessionId) return null
      const conversation = context.conversations?.find(item => item.conversation_id === context.activeConversationId)
      if (!conversation || conversation.session_id !== context.activeConversationSessionId) return null
      // A retry can still list the previous analysis conversation before its
      // new owner session has been bound. Do not reopen that old attempt.
      if (conversation.kind === 'analysis' && context.attemptId && conversation.session_id !== context.ownerSessionId) return null
      return conversation.session_id
    }

    // Analysis records remain read-only. Only discussion sessions route to
    // the native composer. The business process view never edits DSH DOM.
    function TaskAssistant({ context, service, onClose }) {
      const sessionId = assistantSessionId(context)
      const routed = {
        ...context,
        onOpenTab: type => { onClose(); context.onOpenTab?.(type) },
        onNavigateTo: (type, id) => { onClose(); context.onNavigateTo?.(type, id) },
      }
      return h('section', { 'data-pangea-task-panel': true, 'aria-label': '任务助手' },
        h(AssistantPageHeader, { context, onClose }),
        h(AssistantHeader, { context: routed }),
        shouldShowAssistantProcess(routed)
          ? h(AssistantProcess, { context: routed })
          : sessionId && context.activeConversationKind === 'assistant' ? h('button', {
            type: 'button', 'data-pangea-discussion-open': true, onClick: () => service.openSession(sessionId),
          }, '在会话中继续讨论') : null)
    }

    function ProductShell({ service, workspaces, page, scope, children }) {
      const selectedTaskId = React.useSyncExternalStore(service.subscribeTaskSelection, service.getSelectedTaskId, service.getSelectedTaskId)
      const workspaceList = React.useSyncExternalStore(
        React.useCallback(listener => workspaces?.list?.subscribe(listener) ?? (() => {}), [workspaces]),
        React.useCallback(() => workspaces?.list?.getSnapshot() ?? null, [workspaces]),
      )
      const productStateKey = scope.cwd
      const initialProductState = productStateByWorkspace.get(productStateKey) ?? DEFAULT_PRODUCT_STATE
      const [systemState, setSystemState] = React.useState(initialProductState.systemState)
      const [cachedAssistantContext, setAssistantContext] = React.useState(null)
      const assistantContext = cachedAssistantContext
        && (!selectedTaskId || cachedAssistantContext.taskId === selectedTaskId)
        && (!scope?.cwd || cachedAssistantContext.workspaceKey === scope.cwd)
        ? cachedAssistantContext : null

      const [assistantOpen, setAssistantOpen] = React.useState(false)
      const assistantVisible = page.id === 'analysis' && Boolean(assistantContext?.taskId)
      React.useEffect(() => { setAssistantOpen(false) }, [page.id, assistantContext?.taskId])
      React.useEffect(() => {
        const open = () => setAssistantOpen(true)
        window.addEventListener('pangea:open-assistant', open)
        return () => window.removeEventListener('pangea:open-assistant', open)
      }, [])
      React.useLayoutEffect(() => {
        const cached = productStateByWorkspace.get(productStateKey)
        if (cached) {
          setSystemState(cached.systemState)
        }
        const remember = patch => {
          const next = { ...(productStateByWorkspace.get(productStateKey) ?? DEFAULT_PRODUCT_STATE), ...patch }
          productStateByWorkspace.set(productStateKey, next)
          return next
        }
        const onSystemState = event => {
          const next = event.detail ?? DEFAULT_PRODUCT_STATE.systemState
          remember({ systemState: next })
          setSystemState(next)
        }
        const onRunContext = event => {
          const next = event.detail ?? null
          setAssistantContext(next)
        }
        window.addEventListener('pangea:system-state', onSystemState)
        window.addEventListener('pangea:run-context', onRunContext)
        return () => {
          window.removeEventListener('pangea:system-state', onSystemState)
          window.removeEventListener('pangea:run-context', onRunContext)
        }
      }, [productStateKey])
      const positions = React.useRef(new Map())
      const mountContent = React.useCallback(node => {
        if (!node) return
        const offset = positions.current.get(page.id)
        node.scrollTop = offset?.top || 0
        node.scrollLeft = offset?.left || 0
        pageArrival(node)
      }, [page.id])
      const rememberScroll = event => {
        const node = event.currentTarget
        if (!node.hidden) positions.current.set(page.id, { top:node.scrollTop, left:node.scrollLeft })
      }
      return h('div', { 'data-pangea-shell': true, ...lightEvents },
        h(ProductHeader, { service, scope, taskRoot:productStateKey, pageId:page.id, workspaceList, systemState: managementPages.has(page.id) ? null : systemState, assistantVisible, assistantOpen,
          onToggleAssistant: () => setAssistantOpen(open => !open),
        }),
        h('main', { 'data-pangea-page': page.id },
          h('div', { 'data-pangea-product-content': true, ref:mountContent, onScroll:rememberScroll, hidden: assistantVisible && assistantOpen }, children),
          assistantVisible && assistantOpen ? h(TaskAssistant, {
            context: assistantContext, service, onClose: () => setAssistantOpen(false),
          }) : null))
    }

    function nativePageId(pageId) {
      return `${PAGE_PREFIX}${pageId}`
    }

    function pageIsAvailable(page, scope) {
      return typeof page?.available !== 'function' || page.available(undefined, scope) !== false
    }

    function showProductPageInNavigation(page, scope) {
      return ['workbench', 'analysis', 'assets'].includes(page?.id) || pageIsAvailable(page, scope)
    }

    // Equivalent to the DSH session file grammar. The native file service resolves
    // relative paths against the target session on the host.
    function sessionFileAddress(sessionId, path) {
      const encode = value => encodeURIComponent(value).replace(/%3A/gi, ':')
      const segments = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').split('/').map(encode)
      return 'dsh-resource://file/session/' + encode(sessionId) + '/' + segments.join('/')
    }

    function productScope(sessionId, sessions, workspaces) {
      if (!sessionId) return null
      const visited = new Set()
      let cursor = sessionId
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor)
        const row = sessions.byId[cursor]
        const workspace = workspaces.items.find(item => item.sessionIds.includes(cursor))
        const cwd = row?.cwd || workspace?.path
        if (cwd) return { sessionId, cwd, workspaceId: workspace?.workspaceId }
        cursor = row?.parentId
      }
      return null
    }

    function createPangeaService(ctx) {
      const pages = new Map()
      const bindingPanels = new Map()
      let bindingTarget
      const listeners = new Set()
      const runDraftListeners = new Set()
      const injectionDraftListeners = new Set()
      const liveVerificationDraftListeners = new Set()
      const taskSelectionListeners = new Set()
      let sequence = 0
      let revision = 0
      let defaultPageId
      let snapshot = Object.freeze({ revision, pages: Object.freeze([]) })
      let runDraft = Object.freeze({ revision: 0, requestId: 0, intent: 'create', runId: null, assetIds: Object.freeze([]) })
      let injectionDraft = Object.freeze({ revision: 0, requestId: 0, runId: null, taskId: null, caseKeys: Object.freeze([]) })
      let liveVerificationDraft = Object.freeze({ revision: 0, requestId: 0, mode: 'fault_injection', runId: null, faultInjectionTaskId: null, faultInjectionBuildId: null, targets: Object.freeze([]) })
      let nextHandoff = 0
      let selectedTaskId
      const lastPageBySession = new Map()
      let noSessionPage = 'workspaces'

      // Drafts and task IDs belong to one working directory. Moving to a
      // different DSH workspace must not open the previous project's task.
      const empty = { runDraft, injectionDraft, liveVerificationDraft }
      const workspaceState = new Map()
      let currentWorkspace
      function syncWorkspace() {
        const scope = productScope(current.getSnapshot().key, ctx.sessions.list.getSnapshot(), ctx.workspaces.list.getSnapshot())
        if (!scope || scope.cwd === currentWorkspace) return
        if (currentWorkspace) workspaceState.set(currentWorkspace, {
          runDraft, injectionDraft, liveVerificationDraft, selectedTaskId,
        })
        currentWorkspace = scope.cwd
        const saved = workspaceState.get(scope.cwd) ?? empty
        runDraft = saved.runDraft
        injectionDraft = saved.injectionDraft
        liveVerificationDraft = saved.liveVerificationDraft
        selectedTaskId = saved.selectedTaskId
        for (const group of [runDraftListeners, injectionDraftListeners, liveVerificationDraftListeners, taskSelectionListeners]) {
          for (const listener of [...group]) listener()
        }
        rebuild()
      }

      const tools = { editor: 'files', terminal: 'terminal', browser: 'browser' }
      const current = ctx.uiSession.adapter.current
      const openSession = id => ctx.uiWorkspace.openSession(id)
      const toolAvailable = type => Boolean(tools[type] && ctx.sidebarRightTabs.get(tools[type]))

      function registerProductSession(sessionId, pageId) {
        if (typeof sessionId !== 'string' || !sessionId.trim()) return false
        if (pages.has(pageId)) lastPageBySession.set(sessionId, pageId)
        return true
      }

      function activePage(scope) {
        if (!scope?.sessionId) return pages.get(noSessionPage)
        const page = pages.get(lastPageBySession.get(scope.sessionId))
        return page && pageIsAvailable(page, scope) ? page : pages.get(defaultPageId)
      }

      function rebuild() {
        revision += 1
        const ordered = [...pages.values()].sort((left, right) =>
          (left.order ?? 100) - (right.order ?? 100)
          || left.sequence - right.sequence
          || left.id.localeCompare(right.id))
        snapshot = Object.freeze({ revision, pages: Object.freeze(ordered) })
        for (const listener of [...listeners]) listener()
      }

      function registerBindingPanel(id, component) {
        if (!['extensions', 'build'].includes(id) || typeof component !== 'function') {
          throw new TypeError('Invalid PANGEA binding panel')
        }
        if (bindingPanels.has(id)) throw new Error('PANGEA binding panel already registered: ' + id)
        bindingPanels.set(id, component)
        rebuild()
        return () => {
          if (bindingPanels.get(id) !== component) return
          bindingPanels.delete(id)
          rebuild()
        }
      }

      function registerPage(descriptor) {
        if (!descriptor || typeof descriptor.id !== 'string' || descriptor.id.trim() === '') {
          throw new TypeError('PANGEA page id must be a non-empty string')
        }
        if ((typeof descriptor.title !== 'string' && typeof descriptor.title !== 'function') || typeof descriptor.component !== 'function') {
          throw new TypeError(`PANGEA page "${descriptor.id}" requires title and component`)
        }
        const id = descriptor.id.trim()
        if (pages.has(id)) throw new Error(`PANGEA page id already registered: ${id}`)
        if (descriptor.default === true && defaultPageId && defaultPageId !== id) {
          throw new Error(`PANGEA default page already registered: ${defaultPageId}`)
        }
        const nativeId = nativePageId(id)
        const page = Object.freeze({ ...descriptor, id, nativeId, sequence: sequence++ })
        pages.set(id, page)

        if (descriptor.default === true) defaultPageId = id
        rebuild()
        let disposed = false
        return () => {
          if (disposed) return
          disposed = true
          if (pages.get(id) !== page) return

          for (const [sessionId, activeId] of lastPageBySession) {
            if (activeId === id) lastPageBySession.delete(sessionId)
          }
          pages.delete(id)
          if (defaultPageId === id) defaultPageId = undefined
          rebuild()
        }
      }

      function subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      }

      function getSnapshot() { return snapshot }
      function getPages() { return snapshot.pages }

      function getRunDraft() { return runDraft }

      function updateRunDraft(patch = {}) {
        const assetIds = Array.isArray(patch.assetIds)
          ? [...new Set(patch.assetIds.map(value => typeof value === 'string' ? value.trim() : '').filter(Boolean))]
          : [...runDraft.assetIds]
        runDraft = Object.freeze({
          ...runDraft,
          ...patch,
          revision: runDraft.revision + 1,
          assetIds: Object.freeze(assetIds),
        })
        for (const listener of [...runDraftListeners]) listener()
        return runDraft
      }

      function subscribeRunDraft(listener) {
        runDraftListeners.add(listener)
        return () => runDraftListeners.delete(listener)
      }

      function selectTask(taskId) {
        const next = typeof taskId === 'string' && taskId.trim() !== '' ? taskId.trim() : undefined
        if (next === selectedTaskId) return selectedTaskId
        selectedTaskId = next
        for (const listener of [...taskSelectionListeners]) listener()
        return selectedTaskId
      }

      function getSelectedTaskId() { return selectedTaskId }

      function subscribeTaskSelection(listener) {
        taskSelectionListeners.add(listener)
        return () => taskSelectionListeners.delete(listener)
      }

      // Activity keeps the settings page mounted. Include the destination in
      // the same navigation update so a previous tab cannot swallow a jump.
      function openBindings(scope, panel = 'extensions') {
        return openPage(scope, 'settings', {
          panel, source: activePage(scope)?.id,
          sessionId: scope?.sessionId, cwd: scope?.cwd,
          focus: element => { element?.scrollIntoView?.({ block: 'start' }) },
        })
      }

      function openPage(scope, pageId, destination) {
        const page = pages.get(pageId)
        if (!page || !pageIsAvailable(page, scope)) return false
        const sessionId = scope?.sessionId ?? current.getSnapshot().key
        if (!sessionId) {
          if (!managementPages.has(page.id)) return false
          noSessionPage = page.id
        } else {
          if (!registerProductSession(sessionId, page.id)) return false
          if (current.getSnapshot().key !== sessionId) openSession(sessionId)
        }
        bindingTarget = page.id === 'settings' ? destination : undefined
        if (ctx.layout.panelInfo.getSnapshot().activePanelId !== PANEL_ID) ctx.layout.selectPanel(PANEL_ID)
        rebuild()
        return true
      }

      function openTool(scope, type, { path } = {}) {
        const id = scope?.sessionId
        if (!id || current.getSnapshot().key !== id || !toolAvailable(type)) return false
        const { layout, sidebarRight } = ctx
        let panel = layout.panelInfo.getSnapshot().activePanelId
        if (panel !== null && panel !== PANEL_ID) return false
        const page = panel === PANEL_ID ? activePage(scope) : undefined
        if (panel === PANEL_ID) {
          if (typeof sidebarRight.showForPangea === 'function') {
            try {
              if (!sidebarRight.showForPangea(id)) return false
            } catch (error) {
              console.warn('PANGEA: unable to show the tool sidebar', error)
              return false
            }
          } else if (sidebarRight.mounted.getSnapshot() !== id) {
            // Legacy standalone Web DSH only mounts tools in the conversation.
            // A missing Desktop adapter must never route the user into chat.
            if (globalThis.__PANGEA_INITIAL_CHAT__ || globalThis.__PANGEA_WORKBENCH__ ||
                globalThis.__PANGEA_SETUP__ || globalThis.dshDesktop) return false
            layout.selectPanel(null)
            panel = null
          }
        }
        // The native tab store commits with the next render. A later navigation
        // must win even when the previous session's sidebar is still mounted.
        requestAnimationFrame(() => {
          if (current.getSnapshot().key !== id || layout.panelInfo.getSnapshot().activePanelId !== panel ||
              (panel === PANEL_ID && activePage(scope) !== page) || sidebarRight.mounted.getSnapshot() !== id ||
              !toolAvailable(type)) return
          try {
            if (type === 'editor' && path) sidebarRight.openResource(sessionFileAddress(id, path))
            else sidebarRight.openTab(tools[type])
          } catch (error) {
            console.warn('PANGEA: unable to open the selected tool', error)
          }
        })
        return true
      }

      function openFile(scope, path) {
        return typeof path === 'string' && Boolean(path.trim()) && openTool(scope, 'editor', { path })
      }

      // Use the same session-bound file service as the native viewer. Its HTML
      // frame needs scripts that Desktop blocks, so reports are read as data.
      async function readReport(scope, path, signal) {
        const id = scope?.sessionId
        if (!id || id !== current.getSnapshot().key || !/(?:^|[\\/])report\.html$/i.test(path)) throw Error('当前会话无法读取此报告。')
        const decoder = new TextDecoder('utf-8', { fatal: true })
        const chunks = []
        let offset = 0, version
        for (;;) {
          signal.throwIfAborted()
          const result = await ctx.remote.workspaceFiles.readBytes(id, path, { range: { offset } }, signal)
          signal.throwIfAborted()
          if (!result.ok) throw Error(result.error?.message || '无法读取报告，请检查文件是否仍在当前项目中。')
          const page = result.value
          if (id !== current.getSnapshot().key || page.offset !== offset || (offset && version !== page.version)) {
            throw Error('项目或报告已变化，请重新打开。')
          }
          const size = page.data.byteLength
          if ((page.bytes ?? 0) > 16 * 1024 * 1024 || offset + size > 16 * 1024 * 1024) throw Error('报告超过 16 MB，请打开文字版或导出离线报告。')
          if (!page.eof && !size) throw Error('报告内容不完整，请重新打开。')
          chunks.push(decoder.decode(page.data, { stream: !page.eof }))
          if (page.eof) return chunks.join('')
          offset += size
          version = page.version
        }
      }

      function requestRunCreation(scope, patch = {}) {
        updateRunDraft({ ...patch, intent: 'create', runId: null, requestId: runDraft.requestId + 1 })
        return openPage(scope, 'analysis')
      }

      function requestRunSelection(scope, runId, destination) {
        const value = typeof runId === 'string' ? runId.trim() : ''
        if (!value) return false
        updateRunDraft({ intent: 'select-run', runId: value, destination: destination === 'report' ? 'report' : undefined, requestId: runDraft.requestId + 1 })
        return openPage(scope, 'analysis')
      }

      function getInjectionDraft() { return injectionDraft }
      function updateInjectionDraft(patch = {}) {
        const caseKeys = Array.isArray(patch.caseKeys)
          ? [...new Set(patch.caseKeys.map(v => typeof v === 'string' ? v.trim() : '').filter(Boolean))]
          : [...injectionDraft.caseKeys]
        injectionDraft = Object.freeze({ ...injectionDraft, ...patch, revision: injectionDraft.revision + 1, caseKeys: Object.freeze(caseKeys) })
        for (const listener of [...injectionDraftListeners]) listener()
        return injectionDraft
      }
      function subscribeInjectionDraft(listener) { injectionDraftListeners.add(listener); return () => injectionDraftListeners.delete(listener) }
      function requestFaultInjection(scope, patch = {}) {
        if (!pages.has('injection')) return false
        updateInjectionDraft({
          runId: null, taskId: null, reuseTaskId: null, openTaskId: null, buildId: null, caseKeys: [],
          ...patch, workspace: scope?.cwd, requestId: ++nextHandoff,
        })
        return openPage(scope, 'injection')
      }
      // A later tab mount must not replay a navigation. The current panel keeps
      // its own immutable copy for the lifetime of the selection or draft.
      function consumeInjectionDraft(requestId) {
        if (requestId && requestId === injectionDraft.requestId) {
          injectionDraft = Object.freeze({ revision: injectionDraft.revision, requestId: 0, caseKeys: Object.freeze([]) })
        }
      }

      function getLiveVerificationDraft() { return liveVerificationDraft }
      function publishLiveVerificationDraft(draft) {
        liveVerificationDraft = Object.freeze(draft)
        for (const listener of [...liveVerificationDraftListeners]) listener()
        return liveVerificationDraft
      }
      function updateLiveVerificationDraft(patch = {}) {
        const targets = Array.isArray(patch.targets) ? Object.freeze([...patch.targets]) : liveVerificationDraft.targets
        return publishLiveVerificationDraft({ ...liveVerificationDraft, ...patch, revision: liveVerificationDraft.revision + 1, targets })
      }
      function subscribeLiveVerificationDraft(listener) { liveVerificationDraftListeners.add(listener); return () => liveVerificationDraftListeners.delete(listener) }
      function requestLiveVerification(scope, patch = {}) {
        // Older companions can configure an environment inside verification,
        // but interpret an unknown view_environment request as a new task.
        const viewEnvironment = patch.mode === 'view_environment'
        if (viewEnvironment && (typeof patch.environmentId !== 'string' || !patch.environmentId.trim())) return false
        const pageId = viewEnvironment || (patch.mode === 'configure_environment' && pages.has('environments'))
          ? 'environments' : 'execution'
        if (!pages.has(pageId)) return false
        updateLiveVerificationDraft({
          mode: 'fault_injection', name: '', runId: null, verifyId: null, environmentId: null, faultInjectionTaskId: null,
          faultInjectionBuildId: null, taskBuildId: null, targets: [], caseKeys: [],
          ...patch, workspace: scope?.cwd, requestId: ++nextHandoff,
        })
        return openPage(scope, pageId)
      }
      function consumeLiveVerificationDraft(requestId) {
        if (requestId && requestId === liveVerificationDraft.requestId) {
          // Both native pages may stay mounted. Clear the pending request in both.
          publishLiveVerificationDraft({ revision: liveVerificationDraft.revision, requestId: 0, targets: Object.freeze([]) })
        }
      }

      return Object.freeze({
        activePage, openSession, toolAvailable, refreshTools: rebuild, syncWorkspace,
        isCurrentScope: scope => Boolean(scope?.cwd && scope.cwd === currentWorkspace &&
          scope.sessionId && scope.sessionId === current.getSnapshot().key),
        ui: productUi,
        registerPage,
        registerBindingPanel,
        getBindingPanel: id => bindingPanels.get(id),
        getBindingTarget: scope => bindingTarget?.sessionId === scope?.sessionId && bindingTarget?.cwd === scope?.cwd ? bindingTarget : undefined,
        clearBindingTarget: () => { bindingTarget = undefined; rebuild() },
        openBindings,
        openPage,
        openTool,
        openFile,
        readReport,
        getPages,
        subscribe,
        getRunDraft,
        updateRunDraft,
        subscribeRunDraft,
        requestRunCreation,
        requestRunSelection,
        getInjectionDraft,
        updateInjectionDraft,
        subscribeInjectionDraft,
        requestFaultInjection,
        consumeInjectionDraft,
        getLiveVerificationDraft,
        updateLiveVerificationDraft,
        subscribeLiveVerificationDraft,
        requestLiveVerification,
        consumeLiveVerificationDraft,
        registerProductSession,
        selectTask,
        getSelectedTaskId,
        subscribeTaskSelection,
        getSnapshot,

      })
    }

    function useSource(source) {
      return React.useSyncExternalStore(
        React.useCallback(subscribe => source.subscribe(subscribe), [source]),
        React.useCallback(() => source.getSnapshot(), [source]),
      )
    }

    function PageStack({ page, service, scope, renderFactorySlot, useRemoteAccess }) {
      // Keep the user's unsaved form fields when switching business pages.
      // React disconnects effects for hidden pages, including polling requests.
      const visitedRef = React.useRef ? React.useRef([page.id]) : { current: [page.id] }
      if (!visitedRef.current.includes(page.id)) visitedRef.current = [...visitedRef.current, page.id]
      const ids = visitedRef.current
      return service.getPages().filter(item => ids.includes(item.id)).map(item => {
        const visible = item.id === page.id
        return h(React.Activity, { key: item.id, mode: visible ? 'visible' : 'hidden' },
          h(item.component, { visible, scope, service, renderFactorySlot, useRemoteAccess }))
      })
    }

    function NativePanel({ ctx, service, renderFactorySlot, useRemoteAccess }) {
      const { key: sessionId } = useSource(ctx.uiSession.adapter.current)
      const sessions = useSource(ctx.sessions.list)
      const workspaces = useSource(ctx.workspaces.list)
      useSource(service)
      const scope = React.useMemo(() => productScope(sessionId, sessions, workspaces), [sessionId, sessions, workspaces])
      const page = service.activePage(scope)
      if (!page) {
        return h('section', { role: 'status', className:'pg-wait-welcome', 'aria-busy': true },
          waitMark('working','hero'), h('h2', null, 'PANGEA'),
          h('p', null, '正在加载工作台…'),waitMark('working','skeleton'))
      }
      const binding = scope ?? {sessionId:null, cwd:'', workspaceId:null}
      return h(ProductShell, { key: binding.cwd, service, workspaces: ctx.workspaces, page, scope:binding },
        h(PageStack, { page, scope:binding, service, renderFactorySlot, useRemoteAccess }))
    }

    // Wait for DSH's initial navigation to commit. A crash handoff only
    // selects an existing conversation; it never creates or resumes a job.
    function initialNavigation(ctx, service) {
      const current = ctx.uiSession.adapter.current
      const panel = ctx.layout.panelInfo
      let initial, committing, stopped = false
      const cleanup = []
      const stop = () => {
        stopped = true
        for (const dispose of cleanup.splice(0)) dispose()
      }
      const unchanged = () => !stopped && current.getSnapshot().key === initial && panel.getSnapshot().activePanelId === null
      const workbench = () => {
        const show = unchanged()
        stop()
        if (show) ctx.layout.selectPanel(PANEL_ID)
      }
      const bridge = globalThis.__PANGEA_INITIAL_CHAT__
      if (bridge?.take) {
        // Input while the native workspace is still being restored also wins.
        for (const event of ['pointerdown', 'keydown']) {
          globalThis.addEventListener?.(event, stop, true)
          cleanup.push(() => globalThis.removeEventListener?.(event, stop, true))
        }
      }
      async function restore() {
        if (!unchanged()) return stop()
        if (!bridge?.take) return workbench()
        // Neither a missing IPC reply nor a stale catalog can block startup.
        let timeout = setTimeout(workbench, 2000)
        cleanup.push(() => clearTimeout(timeout), panel.subscribe(() => { if (!unchanged()) stop() }))
        let target
        try { target = await bridge.take() } catch { return workbench() }
        if (!unchanged()) return stop()
        const { workspaceId, sessionId, taskId } = target ?? {}
        if (![workspaceId, sessionId, taskId].every(id => typeof id === 'string' && id.trim())) return workbench()
        // Only a validated crash handoff may show this message. Do not delay navigation.
        const display = setTimeout(() => {
          const doc = globalThis.document
          if (!unchanged() || !doc?.body?.append || !doc.createElement) return
          const card = doc.createElement('div')
          card.className = 'pg-wait-line pg-wait-restore'
          card.setAttribute('role','status')
          const glyph = doc.createElement('pangea-wait')
          glyph.setAttribute('mode','queued')
          glyph.setAttribute('aria-hidden','true')
          card.append(glyph,'正在恢复上次会话…')
          doc.body.append(card)
          cleanup.push(() => card.remove())
        },180)
        cleanup.push(() => clearTimeout(display))
        // IPC and the native catalogs become ready independently. Do not spend
        // the catalog budget waiting for the one-shot desktop reply.
        clearTimeout(timeout)
        timeout = setTimeout(workbench, 12000)
        const tryOpen = () => {
          if (!unchanged()) return stop()
          const spaces = ctx.workspaces.list.getSnapshot()
          const sessions = ctx.sessions.list.getSnapshot()
          if (spaces.phase !== 'ready' || sessions.phase !== 'ready') return
          const space = spaces.items.find(item => item.workspaceId === workspaceId)
          if (!space || spaces.archivedSessionIds.includes(sessionId)) return workbench()
          // byId also contains retained subagents. Only ids is the Host list.
          if (!space.sessionIds.includes(initial) || !space.sessionIds.includes(sessionId) || !sessions.ids.includes(sessionId)) return
          const row = sessions.byId[sessionId]
          if (row?.id !== sessionId || row.origin === 'side' || row.origin === 'subagent' ||
              (row.cwd && row.cwd !== space.path)) return workbench()
          stop()
          try {
            ctx.uiWorkspace.openSession(sessionId)
          } catch {
            if (current.getSnapshot().key === initial && panel.getSnapshot().activePanelId === null) ctx.layout.selectPanel(PANEL_ID)
            return
          }
          if (current.getSnapshot().key === sessionId) service.selectTask(taskId)
        }
        cleanup.push(ctx.sessions.list.subscribe(tryOpen), ctx.workspaces.list.subscribe(tryOpen))
        tryOpen()
      }
      const onCurrent = () => {
        const key = current.getSnapshot().key
        if (stopped || committing === key) return
        if (initial || (committing && key)) return stop()
        // A transient retain may disappear before replaceMain commits. Only
        // the first stable native selection is eligible for a startup handoff.
        committing = key
        if (!key) return
        queueMicrotask(() => {
          if (stopped || initial || committing !== key || current.getSnapshot().key !== key) return
          initial = key
          void restore()
        })
      }
      cleanup.push(current.subscribe(onCurrent))
      onCurrent()
      return stop
    }

    function apply(ctx) {
      ctx.effect(installProductStyles, 'dsh-pangea: product shell styles')
      const service = createPangeaService(ctx)
      ctx.effect(() => {
        const sources = [ctx.uiSession.adapter.current, ctx.sessions.list, ctx.workspaces.list]
        const dispose = sources.map(source => source.subscribe(service.syncWorkspace))
        service.syncWorkspace()
        return () => dispose.forEach(stop => stop())
      }, 'dsh-pangea: workspace scope')
      ctx.effect(() => ctx.sidebarRightTabs.subscribe(service.refreshTools), 'dsh-pangea: native tool availability')
      ctx.effect(() => service.registerPage({ id: 'settings', title: '设置', order: 1000, component: SettingsPage }),
        'dsh-pangea: settings')
      ctx.provide('pangea', service)
      for(const view of ['sessions','workspaces']) {
        ctx.effect(()=>service.registerPage({
          id:view, order:view==='sessions'?710:720, title:pageLabels[view],
          component:props=>h(NativeSpaces, {...props,ctx,view}),
        }), 'pangea: '+view)
      }
      registerNavigation(ctx, service)
      ctx.slots.inject('main', function* () {
        yield ctx.slots.register({ name: 'main', key: PANEL_ID },
          props => h(NativePanel, { ...props, ctx, service }))
        yield initialNavigation(ctx, service)
      })
    }

    exports.inject = inject
    exports.nativePageId = nativePageId
    exports.pageIsAvailable = pageIsAvailable
    exports.sessionFileAddress = sessionFileAddress
    exports.productScope = productScope
    exports.createPangeaService = createPangeaService
    exports.TaskAssistant = TaskAssistant
    exports.AssistantPageHeader = AssistantPageHeader
    exports.AssistantHeader = AssistantHeader
    exports.AssistantProcess = AssistantProcess
    exports.shouldShowAssistantProcess = shouldShowAssistantProcess
    exports.assistantSessionId = assistantSessionId
    exports.apply = apply
    return module.exports
  },
})
