// Routes stay inside the current Desktop project tab. No server redirects or changes
// to the enclosing application's path, query, or hash.
export const spaces = ['特性知识','硬件与组网','测试工具','公共操作']
export const categoryOf = row => row?.category || spaces[0]
export const route = (...parts) => '/' + parts.filter(x=>x!==undefined && x!=='').map(encodeURIComponent).join('/')
export const parseRoute = path => {
  try { return path.split('/').slice(1).map(decodeURIComponent) }
  catch { return ['home'] }
}
// Directory order follows first publication. Updating an article must not rearrange the reading sequence.
export const inDirectoryOrder = rows => [...new Map(rows.map(r=>[r.scope,r])).values()]
export const newest = rows => inDirectoryOrder(rows).sort((a,b)=>b.published.localeCompare(a.published))
// Compile the query once per list. Directory snapshots are immutable between syncs.
const searchLabels=new WeakMap()
export function byWords(query=''){
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if(!terms.length)return ()=>true
  return row=>{
    let label=searchLabels.get(row)
    if(!label){
      label=[categoryOf(row),row.topic,row.deployment||'通用',row.title,row.model,row.version,row.submittedBy].join(' ').toLowerCase()
      searchLabels.set(row,label)
    }
    return terms.every(t=>label.includes(t))
  }
}
export const matches=(row,query)=>byWords(query)(row)
export const subjectKey = row=>route('topics',categoryOf(row),row.topic.toLowerCase())
export function groupTopics(rows) {
  const items=new Map()
  for(const row of rows) {
    const key=subjectKey(row)
    if(!items.has(key))items.set(key,{key,topic:row.topic,category:categoryOf(row),rows:[]})
    items.get(key).rows.push(row)
  }
  return Array.from(items.values())
}

export function directoryIndex(releases,revoked){
  const byScope=new Map(),byDigest=new Map()
  const stopped=new Map(revoked.map(r=>[r.digest,r]))
  for(const r of releases){
    byScope.set(r.scope,r)
    byDigest.set(r.digest,r)
  }
  const latest=[...byScope.values()]
  const active=latest.filter(r=>!stopped.has(r.digest))
  const topics=groupTopics(active).sort((a,b)=>b.rows.length-a.rows.length)
  const byTopic=new Map(topics.map(t=>[t.key,t]))
  const updated=active.slice().sort((a,b)=>b.published.localeCompare(a.published))
  return {byScope,byDigest,stopped,active,latest,topics,byTopic,updated}
}

// A newer revision keeps the reviewed base intact. Never point a pending review
// at a different body or silently transplant an executable to another version.
export function newerVersion(index,row){
  if(!row?.base||row.status&&row.status!=='pending')return null
  const base=index.byDigest.get(row.base)
  const latest=base&&index.byScope.get(base.scope)
  return latest&&latest.digest!==row.base?latest:null
}

export function pageSlice(rows,requested,size=15){
  const count=rows.length
  const pages=Math.max(1,Math.ceil(count/size))
  const page=Number.isSafeInteger(requested)?Math.min(pages,Math.max(1,requested)):1
  const offset=(page-1)*size
  return {rows:rows.slice(offset,offset+size),page,pages,count,start:count?offset+1:0,end:Math.min(count,offset+size)}
}

export function loadLocal(key,fallback,session=false){
  try { return JSON.parse((session?window.sessionStorage:window.localStorage).getItem(key)) ?? fallback }
  catch {return fallback}
}
export function saveLocal(key,value,session=false){
  try {(session?window.sessionStorage:window.localStorage).setItem(key,JSON.stringify(value))}catch{}
}

// Focus is local to one history entry, not serialized alongside the URL.
// The same guide can occur in many independent searches and projects.
const routeOrigins = new WeakMap()
const restoredRoutes = new WeakMap()
export function useKnowledgeRoutes(React,cwd,visible,blocked,readiness){
  const key='pangea.knowledge.route.v2:'+cwd
  const home=()=>({path:'/home',filters:{},scroll:0})
  const [nav,setNav]=React.useState(()=>{
    const saved=loadLocal(key,null,true)
    if(!Array.isArray(saved?.pages)||!Number.isInteger(saved.index)||!saved.pages[saved.index]||!saved.pages.every(p=>typeof p?.path==='string'&&p.filters&&typeof p.filters==='object')) return {pages:[home()],index:0}
    return saved
  })
  const current=nav.pages[nav.index]
  const scroller=React.useRef(null)
  const remember=()=>{
    const host=scroller.current
    const saved={...current,scroll:host?.scrollTop||0}
    const active=host?.ownerDocument?.activeElement
    if(active?.dataset?.klVisit && host.contains(active)) {
      routeOrigins.set(saved,{to:active.dataset.klVisit, offset:active.getBoundingClientRect().top-host.getBoundingClientRect().top})
    }
    return saved
  }
  const store=next=>{
    saveLocal(key,next,true)
    setNav(next)
  }
  const navigate=(path,{replace=false,filters={}}={})=>{
    if(path===current.path && !replace)return
    const pages=nav.pages.slice(0,nav.index+1)
    pages[nav.index]=remember()
    if(replace){pages.pop();if(scroller.current)scroller.current.scrollTop=0}
    pages.push({path,filters,scroll:0})
    if(pages.length>60)pages.shift()
    store({pages,index:pages.length-1})
  }
  const move=amount=>{
    const index=nav.index+amount
    if(!nav.pages[index])return
    const pages=[...nav.pages]
    pages[nav.index]=remember()
    store({pages,index})
  }
  const filter=patch=>{
    const pages=[...nav.pages]
    const filters={...current.filters,...patch}
    if(!Object.hasOwn(patch,'page'))delete filters.page
    pages[nav.index]={...current,filters,scroll:0}
    if(scroller.current)scroller.current.scrollTop=0
    store({...nav,pages})
  }
  React.useLayoutEffect(()=>{
    const host=scroller.current
    if(!visible||!host)return
    const previous=restoredRoutes.get(host)
    // A loading placeholder may clamp the offset. Retry only before the reader
    // takes over. A late guide fetch, task sync or tab switch must not rewind.
    if(previous?.entry===current && (previous.done || previous.top!==host.scrollTop))return
    const origin=routeOrigins.get(current)
    const target=origin && [...host.querySelectorAll('[data-kl-visit]')].find(el=>el.dataset.klVisit===origin.to)
    host.scrollTop=current.scroll||0
    if(target){
      for(let el=target.parentElement; el&&el!==host; el=el.parentElement){
        for(const anim of el.getAnimations?.()||[])if(anim.animationName==='kl-arrive')anim.finish()
      }
      host.scrollTop+=target.getBoundingClientRect().top-host.getBoundingClientRect().top-origin.offset
      target.focus({preventScroll:true})
    }
    restoredRoutes.set(host,{entry:current,top:host.scrollTop,done:!!target||(!origin&&host.scrollTop===(current.scroll||0))})
  },[visible,current,readiness])
  React.useEffect(()=>{
    if(!visible)return
    const onKey=e=>{
      if(!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key)||e.defaultPrevented)return
      if(e.target?.isContentEditable || e.target?.closest?.('input, textarea, select, [role=textbox]'))return
      e.preventDefault()
      if(!blocked)move(e.key==='ArrowLeft'?-1:1)
    }
    const persist=()=>{
      const saved=loadLocal(key,null,true)
      if(saved?.pages?.[saved.index]?.path===current.path&&scroller.current){
        saved.pages[saved.index].scroll=scroller.current.scrollTop
        saveLocal(key,saved,true)
      }
    }
    window.addEventListener('keydown',onKey)
    window.addEventListener('pagehide',persist)
    return ()=>{window.removeEventListener('keydown',onKey);window.removeEventListener('pagehide',persist)}
  },[visible,blocked,nav])
  return {current,scroller,filter,navigate,move,back:nav.index>0,forward:nav.index<nav.pages.length-1,
    previous:nav.pages[nav.index-1]?.path}
}
