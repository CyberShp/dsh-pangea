// The host owns the renderer. Feature plugins publish presentation states only.
// A disconnected route owns neither a timer nor a reference to its old task.
const waitShapes = { rose: '玫瑰线', moon: '月相', ripple: '涟漪', orbit: '星轨' }
const waitStyleKey = 'pangea:wait-shape'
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
  let shape = savedWaitShape()
  const live = new Set()
  const media = win.matchMedia?.('(prefers-reduced-motion: reduce)')
  const quiet = () => !!media?.matches || win.document.documentElement.dataset.pangeaMotion === 'quiet'
  const sync = () => { for (const item of live) item.sync() }
  const observer = new win.MutationObserver(sync)
  const update = e => {
    if (Object.hasOwn(waitShapes,e.detail)) { shape=e.detail; sync() }
  }
  function track(item) {
    if (!live.size) {
      observer.observe(win.document.documentElement, {attributes:true, attributeFilter:['data-pangea-motion']})
      media?.addEventListener('change',sync)
    }
    live.add(item)
  }
  // Custom elements outlive a plugin reload, so register this once per window.
  win.addEventListener('pangea:wait-style', update)
  win.customElements.define('pangea-wait', class extends win.HTMLElement {
    static get observedAttributes() {return ['mode','kind','shape','pattern']}
    connectedCallback() {
      if (this.art || this.getAttribute('kind') === 'skeleton') return
      // A cached result did not wait. Don't play a reveal on first paint.
      if (['field','reveal'].includes(this.getAttribute('kind')) &&
          ['success','error','idle'].includes(this.getAttribute('mode'))) return
      if (!win.ResizeObserver || !win.IntersectionObserver || !win.requestAnimationFrame || !win.CanvasRenderingContext2D) return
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
    attributeChangedCallback(key,prev,next) {
      if (prev === next) return
      if (!this.art) { if (this.isConnected) this.connectedCallback(); return }
      if (key === 'kind') {
        this.disconnectedCallback()
        if (this.isConnected) this.connectedCallback()
      } else this.sync()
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
      const shapeName = this.getAttribute('shape') || shape
      const reduced = quiet()
      if (this.reduced !== reduced) this.art.setReduced(reduced)
      this.reduced = reduced
      this.art.setShape?.(shapeName)
      this.art.setPattern?.(this.getAttribute('pattern') || 'cloud')
      if (this.previous === mode) return
      this.art.setSpeed(mode === 'queued' ? .56 : mode === 'stopping' ? .72 : 1)
      this.art.setState?.(this.glyphMode())
      if (this.art.reveal) {
        const terminal = ['success','error','idle']
        if (terminal.includes(mode)) void this.art.reveal()
        else if (terminal.includes(this.previous)) this.art.restart()
      }
      this.previous = mode
    }
    disconnectedCallback() {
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
  })
}

function waitMark(mode,kind='inline') {
  return h('pangea-wait', {kind,mode,'aria-hidden':'true'})
}

function WaitStylePicker() {
  const [value,choose] = React.useState(savedWaitShape)
  const [temporary,setTemporary] = React.useState(false)
  function select(key) {
    choose(key)
    try {window.localStorage.setItem(waitStyleKey,key);setTemporary(false)}
    catch {setTemporary(true)}
    window.dispatchEvent(new CustomEvent('pangea:wait-style',{detail:key}))
  }
  return h('div',{className:'pg-wait-picker'},
    h('strong',null,'等待动效'),
    h('div',{role:'group','aria-label':'等待动效样式'},
      ...Object.entries(waitShapes).map(([key,label])=>h('button',{
        key, type:'button', 'aria-pressed':key===value, onClick:()=>select(key)
      },h('pangea-wait',{shape:key,kind:'model',mode:key===value?'working':'idle','aria-hidden':'true'}),label))),
    h('small',null,temporary?'当前选择仅对本窗口生效。':'应用于模型读取和执行过程。可在顶栏减弱动效。'))
}
