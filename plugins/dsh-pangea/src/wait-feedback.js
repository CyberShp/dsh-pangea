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
