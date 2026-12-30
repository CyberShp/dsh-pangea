// Transcripts are newest-first. Preserve the visible article across inserts,
// grouped tool updates and history paging. Session / attempt / query changes
// start a new reading position. No transcript body is stored in the marker.
export function useSessionReading(React, key, events) {
  const box=React.useRef(null)
  const memory=React.useRef({})
  const [badge,setBadge]=React.useState(-1)
  const latest=events.at(-1)?.seq
  const capture=()=>{
    const el=box.current
    if (!el) return
    const mark=memory.current
    const rect=el.getBoundingClientRect()
    const doc=el.ownerDocument
    let anchor
    for(const dy of [12,38,82,140,212,298,rect.height-12]) {
      if(dy>=rect.height)break
      const row=doc.elementFromPoint?.(rect.left+rect.width*.5,rect.top+dy)?.closest('.agent-event')
      if(row && el.contains(row)){anchor=row;break}
    }
    mark.article=anchor
    const bounds=anchor?.getBoundingClientRect()
    mark.offset=bounds ? bounds.top-rect.top : null
    mark.first=Number(anchor?.dataset.pgFirstSeq)
    mark.height=bounds?.height
    mark.top=el.scrollTop
  }
  const update=()=>{
    const mark=memory.current
    const next=mark.hold ? mark.count : -1
    if(next!==mark.badge) { mark.badge=next; setBadge(next) }
  }
  const hold=()=>{
    const mark=memory.current
    if(mark.key!==key)return
    mark.hold=true
    capture()
    update()
  }
  const follow=()=>{
    const mark=memory.current
    mark.hold=false
    mark.count=0
    if(box.current)box.current.scrollTop=0
    mark.article=undefined
    update()
  }
  const onScroll=()=>{
    const el=box.current,mark=memory.current
    if(!el || mark.key!==key)return
    // Keep the fractional part of the anchor position after a browser-rounded
    // scroll. Re-capturing it after every insert accumulates visible drift.
    const projected=mark.projected
    mark.projected=undefined
    if(el.scrollTop===projected)return
    if(el.scrollTop>3)hold()
    else if(!mark.manual && !mark.count && mark.hold)follow()
    else if(mark.hold)capture()
  }
  React.useLayoutEffect(()=>{
    const el=box.current
    if (!el) return
    const manual=el.ownerDocument.documentElement.dataset.pangeaFollow==='manual'
    memory.current={key,manual,hold:manual,count:0,latest}
    el.scrollTop=0
    if(manual)capture()
    update()
    const win=el.ownerDocument.defaultView
    const sync=()=>{
      const next=el.ownerDocument.documentElement.dataset.pangeaFollow==='manual'
      if(next && !memory.current.manual)hold()
      memory.current.manual=next
    }
    win?.addEventListener('pangea:motion-change',sync)
    return ()=>win?.removeEventListener('pangea:motion-change',sync)
  },[key])
  React.useLayoutEffect(()=>{
    const el=box.current,mark=memory.current
    if(!el || mark.key!==key || !el.getClientRects().length)return
    if(mark.hold){
      const article=mark.article
      if(article && el.contains(article)) {
        const bounds=article.getBoundingClientRect()
        const first=Number(article.dataset.pgFirstSeq)
        // When an older page extends the very same reply above the viewport,
        // compensate for prepended lines only. Live appends stay below the reader.
        if(first<mark.first)mark.offset-=bounds.height-mark.height
        mark.height=bounds.height
        mark.first=first
        const delta=bounds.top-el.getBoundingClientRect().top-mark.offset
        if(Math.abs(delta)>.5) {
          el.scrollTop+=delta
          mark.projected=el.scrollTop
          mark.top=el.scrollTop
        }
      } else {
        if(typeof mark.top==='number')el.scrollTop=mark.top
        capture()
      }
      if(Number.isSafeInteger(mark.latest) && latest>mark.latest) {
        for(let i=events.length-1;i>=0 && events[i].seq>mark.latest;i--){
          if(!events[i].replay)mark.count++
        }
      }
    }
    mark.latest=latest
    update()
  },[key,events])
  return {badge,follow,props:{ref:box,onScroll,
    onWheel:event=>{if(event.deltaY>0 && event.currentTarget.scrollHeight>event.currentTarget.clientHeight)hold()},
    onKeyDown:event=>{if(['ArrowDown','PageDown','End'].includes(event.key) && event.currentTarget.scrollHeight>event.currentTarget.clientHeight)hold()},
    onMouseUp:event=>{if(event.currentTarget.ownerDocument.getSelection()?.isCollapsed===false)hold()},
    onClick:event=>{if(event.target.closest?.('summary'))hold()},
  }}
}
