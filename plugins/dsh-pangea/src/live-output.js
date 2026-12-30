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
