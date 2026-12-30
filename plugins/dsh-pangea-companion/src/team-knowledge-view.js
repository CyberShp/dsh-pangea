import { importGuideFolder } from './knowledge-import.js'
import { createCodeHubReview, createCodeHubSettings, sourceGeneration, subscribeSource } from './knowledge-codehub-view.js'
import {groupChecks,progressStep} from './knowledge-diagnosis.js'
import {studioStyle} from './knowledge-studio-style.js'
import { createRehearsal } from './knowledge-rehearsal.js'
import { compareArticle, directorySync, hasOperation, searchRank } from './knowledge-directory.js'
import { deskIcon } from './verification-workspace-ui.js'
import { requestAgentModels } from './agent-model-selection.js'
import { spaces, categoryOf, route, parseRoute, directoryIndex, newerVersion, byWords, pageSlice, subjectKey, groupTopics, useKnowledgeRoutes } from './knowledge-navigation.js'
import { knowledgeSections, renderKnowledge, renderCommands, commandRows } from './knowledge-reading.js'
import { libraryStyle, bookArt, bookCover, bookPages, bookRibbon } from './knowledge-style.js'

const endpoint = '/api/pangea-companion/knowledge'
const initial = {releases:[],revoked:[],proposals:[],drafts:[],providers:[],contributions:[]}
const labels = {reader:'阅读者',contributor:'贡献者',maintainer:'维护者'}
const groupIcons=['layers','network','tool','workflow']
const stamp = value => value ? new Date(value).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '尚未同步'
const scopeLabel = row => [row?.deployment||'通用',row?.model,row?.version].filter(Boolean).join(' · ')
const categoryPath = category=>route('space',category)
const formModes=['write','precision','learn']
const studioModes=['studio','drafts','draft','tasks','task','contributions',...formModes]
const manageModes=['manage','review','releases','sources']
const zoneFor = mode => mode==='home'?'home':studioModes.includes(mode)?'studio':manageModes.includes(mode)?'manage':'space'
const blank = {extraGoals:'',intent:'',topic:'',deployment:'',title:'',body:'',model:'',version:'',base:'',category:spaces[0],entry:'',boundary:''}
const icons={
  home:'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  layers:'M2 7l10-5 10 5-10 5Z M2 12l10 5 10-5 M2 17l10 5 10-5',
  network:'M9 3h6v5H9zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
  tool:'M21 6a6 6 0 0 1-7.7 7.6l-6.8 6.8a2.3 2.3 0 1 1-3.2-3.2l6.8-6.8A6 6 0 0 1 18 3l-4 4 3 3z',
  workflow:'M3 4h7v6H3zM14 14h7v6h-7zM6.5 10v5q0 2 2 2H14M14 7h6M17 4l3 3-3 3',
  folders:'M2.5 6Q2.5 4 4 4H10L12 6H20Q22 6 22 8V18Q22 20 20 20H4Q2 20 2 18Z M3 10h18',
  paper:'M5 2.5h9l5 5v14H5zM14 3v5h5M8 12h8M8 16h6',
  edit:'M15 5l4 4M4 20l4-1L21 6l-4-4L4 15zM11 20h10',
  bookmark:'M5 3h14v18l-7-4-7 4z',
  check:'M4 12l5 5L20 6',
  review:'M9 5H5v16h14V5h-4M9 3h6v5H9zM8 14l3 3 5-6',
  source:'M3 6c0-5 18-5 18 0s-18 5-18 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  flag:'M5 21V4q4-2 8 0t7 0v10q-3 2-7 0t-8 0',
  list:'M4 5h.5M4 12h.5M4 19h.5M9 5h12M9 12h12M9 19h12',
  close:'M6 6l12 12M18 6 6 18',down:'m6 9 6 6 6-6',left:'m15 6-6 6 6 6',
  split:'M3 4h18v16H3zM10 4v16', person:'M8 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21a8 7 0 0 1 16 0',
  alert:'M12 3 1 21h22ZM12 10v4m0 3v.3', info:'M12 11v6M12 7v.2M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0',
  download:'M12 3v12m-5-5 5 5 5-5M3 15v6h18v-6',
}
async function sendKnowledge(transport,action,args,signal,suffix='') {
  const response = await transport(endpoint+suffix,action
    ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...args,action}),signal}
    : {signal,cache:'no-store'})
  const data=await response.json()
  if(!response.ok||data.status!=='ok') throw Object.assign(new Error(data.error||'知识库未就绪'), {
    retrySelection: action==='precision' && data.retrySelection===true,
  })
  return action?data.data:data
}

export function createKnowledgeSettings(React,{transport=(...args)=>fetch(...args)}={}){
  return createCodeHubSettings(React,(...args)=>sendKnowledge(transport,...args),stamp)
}

export function createTeamKnowledgeView(React,{station=false,transport=(...args)=>fetch(...args)}={}){
  const request=(...args)=>sendKnowledge(transport,...args)
  const studioName=station?'我的工作台':'学习工作台'
  const h=React.createElement
  const icon=(name,n=17)=>icons[name]?h('svg',{'aria-hidden':true,width:n,height:n,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round'},h('path',{d:icons[name]})):deskIcon(h,name,n)
  function bookPointer(event) {
    if (event.pointerType==='touch' || event.buttons || document.documentElement.dataset.pangeaMotion==='quiet'
      || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const book=event.currentTarget
    const {left,top,width,height}=book.getBoundingClientRect()
    if (!width || !height) return
    book.style.setProperty('--kl-x', ((event.clientX-left)/width-.5)*12+'px')
    book.style.setProperty('--kl-y', ((event.clientY-top)/height-.5)*8+'px')
  }
  function resetBook(event) {
    event.currentTarget.style.removeProperty('--kl-x')
    event.currentTarget.style.removeProperty('--kl-y')
  }
  const box=(className,...kids)=>h('div',{className},...kids)
  const wait=(mode,kind='inline')=>h('pangea-wait',{mode,kind,'aria-hidden':'true'})
  const pending=(label,kind='inline')=>h('div',{className:'kl-wait-line',role:'status'},wait('working',kind),label)
  const tag=(label,color='')=>h('span',{className:'kl-tag '+color},label)
  const note=(content,warn=false)=>box('kl-note'+(warn?' warn':''),icon(warn?'alert':'info'),h('span',null,content))
  const button=(label,onClick,kind='',sym,props={})=>h('button',{type:'button',onClick,className:'kl-btn '+kind,...props},sym&&icon(sym,16),...(Array.isArray(label)?label:[label]))
  const tiny=(label,sym,onClick,extra={})=>button(null,onClick,'tiny',sym,{'aria-label':label,title:label,...extra})
  const empty=(head,body,action)=>box('kl-empty',icon('folders',30),h('strong',null,head),body&&h('p',null,body),action)
  const badge=(sym,color)=>box('kl-badge tone'+color,icon(sym,22))
  const listHead=(title,extra)=>box('kl-head',h('h2',null,title),extra)
  const inputSelect=(label,value,options,change,disabled=false)=>h('label',{className:'kl-field'},label,
    h('select',{value,disabled,onChange:e=>change(e.target.value)},...options.map(([id,text])=>h('option',{value:id,key:id},text))))
  const searchBox=(term,change,submit,placeholder='搜索专题、指南、型号或固件',large=false)=>
    h('form',{role:'search',className:'kl-search'+(large?' large':''),onSubmit:e=>{e.preventDefault();submit()}},
      icon('search',large?21:17),h('input',{type:'search','aria-label':placeholder,value:term,placeholder,onChange:e=>change(e.target.value)}),
      large?h('button',{type:'submit'},'搜索'):null)
  const formatCount=n=>n.toLocaleString('zh-CN')
  const Rehearsal=createRehearsal(React,{box,button,tag,note,request})
  function pageBar(part,change,kind='top'){
    if(part.pages<2)return null
    const {page,pages,count,start,end}=part
    const compact=kind==='tree'
    const commit=e=>{
      const value=e.target.valueAsNumber
      const next=Number.isInteger(value)?Math.max(1,Math.min(value,pages)):page
      e.target.value=String(next)
      if(next!==page)change(next)
    }
    return h('nav',{className:'kl-pager '+kind,'aria-label':compact?'目录翻页':kind==='top'?'列表翻页':'列表底部翻页'},
      !compact&&h('span',{className:'kl-range'},formatCount(start)+' – '+formatCount(end)+' / '+formatCount(count)+' 条'),
      box('kl-pager-actions',
        tiny('上一页','left',()=>change(page-1),{disabled:page===1}),
        h('input',{key:page,type:'number',min:1,max:pages,defaultValue:page,'aria-label':'跳到页码',title:'输入页码后按回车',
          onFocus:e=>e.target.select(),onKeyDown:e=>{if(e.key==='Enter'){e.preventDefault();commit(e)}else if(e.key==='Escape')e.target.value=String(page)},
          onBlur:commit}),
        h('span',null,'/ '+formatCount(pages)),
        tiny('下一页','next',()=>change(page+1),{disabled:page===pages})))
  }
  function BatchImport({blocked,run,reload,go}){
    const picker=React.useRef(null)
    const current=React.useRef(null)
    const [report,setReport]=React.useState(null)
    const [issuePage,setIssuePage]=React.useState(1)
    React.useEffect(()=>()=>current.current?.abort(),[])
    function choose(event){
      const files=Array.from(event.target.files)
      event.target.value=''
      if(!files.length||blocked||current.current)return
      run('正在导入草稿',async()=>{
        const controller=new AbortController()
        current.current=controller
        setReport(null)
        setIssuePage(1)
        try{
          await importGuideFolder(files,request,setReport,controller.signal)
          await reload()
        }finally{current.current=null}
      })
    }
    const active=!!current.current
    const issues=report&&pageSlice(report.issues,issuePage,8)
    return box('kl-card kl-capacity',
      listHead('批量导入指南',box('kl-actions',
        h('input',{type:'file',hidden:true,multiple:true,webkitdirectory:'',ref:picker,disabled:blocked,
          'aria-label':'选择知识导出目录',onChange:choose}),
        active?button('停止导入',()=>current.current?.abort()):button(report?'重新选择目录':'选择导出目录',
          ()=>picker.current?.click(),'primary','folders',{disabled:blocked}))),
      h('p',null,'选择含 manifest.json 或 fields.csv 和 guides 的批次目录。自动填写适用条件并保存为个人草稿，不会提交审阅。'),
      report&&h(React.Fragment,null,
        box('kl-rule'),
        box('kl-head',h('strong',{role:'status'},wait(report.stopped?'idle':report.done<report.total?'working':report.failed?'error':'success'),(report.stopped?'已停止':report.done===report.total?'已完成':'正在处理')+
          ' '+formatCount(report.done)+' / '+formatCount(report.total)),
          box('kl-actions',tag('新增 '+report.created,'green'),tag('已跳过 '+report.skipped),
            tag('冲突 '+report.conflict,report.conflict?'red':''),tag('失败 '+report.failed,report.failed?'red':''))),
        h('progress',{'aria-label':'知识导入进度',value:report.done,max:report.total}),
        (report.stopped||report.failed>0)&&h('p',null,'修正后可重选同一目录继续。相同草稿会跳过，已修改的草稿不会被覆盖。'),
        issues.count>0&&box('kl-list',...issues.rows.map(({label,message,draftId},i)=>
          h('div',{className:'kl-rowTitle',key:i},box('kl-stack',h('strong',null,label),h('small',null,message)),
            draftId&&button('对照原稿',()=>go(route('draft',draftId)),'link',null,{disabled:blocked})))),
        pageBar(issues,setIssuePage,'bottom'),
        !active&&button('查看我的草稿',()=>go('/drafts'),'link','next',{disabled:blocked})))
  }
  function DirectoryLinks({rows,selected,render}){
    const [q,setQuery]=React.useState('')
    const [target,setTarget]=React.useState(null)
    const long=rows.length>10
    const list=long&&q?rows.filter(byWords(q)):rows
    const here=list.findIndex(r=>r.scope===selected)
    const part=pageSlice(list,target??(Math.floor(Math.max(0,here)/10)+1),10)
    const listRef=React.useRef(null)
    React.useLayoutEffect(()=>{
      const el=listRef.current
      if(!el)return
      // Keep the document in place. Only scroll the list inside the sidebar or dialog.
      const reveal=()=>{
        const item=el.querySelector('[aria-current]')
        el.scrollTop=item?Math.max(0,item.offsetTop-(el.clientHeight-item.offsetHeight)/2):0
      }
      reveal()
      if(typeof ResizeObserver==='undefined')return
      const observer=new ResizeObserver(reveal)
      observer.observe(el)
      return ()=>observer.disconnect()
    },[part.page,q,selected])
    return box('kl-leaves',
      long&&searchBox(q,value=>{setQuery(value);setTarget(1)},()=>{},'筛选当前目录'),
      pageBar(part,setTarget,'tree'),
      h('div',{className:'kl-leafList',ref:listRef},...part.rows.map(render)),
      !part.count&&box('kl-muted','没有匹配的指南'))
  }
  function Commands({text}){
    const [kind,filter]=React.useState('')
    const rows=commandRows(text)
    const kinds=[['','全部'],['send','设备下发'],['parse','解析'],['check','核对'],['cleanup','恢复'],['output','输出'],['other','原文']]
    return h(React.Fragment,null,
      box('kl-kinds',...kinds.map(([key,label])=>{
        const count=key?rows.filter(r=>r.kind===key).length:rows.length
        return count>0&&button(label+' '+count,()=>filter(key),'kind',null,{'aria-pressed':kind===key})
      })),
      renderCommands(h,text,kind))
  }
  const pageTitle=(title,kicker,action)=>box('kl-title',box('kl-label',h('h1',null,title),kicker&&h('p',null,kicker)),action)
  const {WebLink,Contribution,Review}=createCodeHubReview(React,{request,box,button,tag,note,empty,pageBar,pageTitle})
  return function KnowledgeWorkspace(props){
    const key=React.useSyncExternalStore(subscribeSource,sourceGeneration)
    return h(Knowledge,{...props,key})
  }
  function Knowledge({cwd,visible=true}){
    const [data,setData]=React.useState(initial)
    const [busy,setBusy]=React.useState('')
    const [notice,setNotice]=React.useState('')
    const [failure,setFailure]=React.useState('')
    const [dialog,setDialog]=React.useState(null)
    const [term,setTerm]=React.useState('')
    const [dirty,setDirty]=React.useState(false)
    const [form,edit]=React.useState(blank)
    const [picked,setPicked]=React.useState(null)
    const [phase,setPhase]=React.useState(0)
    const [files,setFiles]=React.useState(null)
    const [source,setSource]=React.useState('')
    const [results,setResults]=React.useState([])
    const extraGoals=(form.extraGoals||'').split(/\r?\n/).map(title=>title.trim()).filter(Boolean)
    const [trace,setTrace]=React.useState([])
    const [traceStale,setTraceStale]=React.useState(false)
    const [checking,markChecking]=React.useState(false)
    const checkSequence=React.useRef(0)
    const modelQuery=React.useRef()
    const [modelStatus,setModelStatus]=React.useState('')
    const [modelFault,setModelFault]=React.useState('')
    const [provider,chooseProvider]=React.useState('')
    const [models,setModels]=React.useState(null)
    const [model,chooseModel]=React.useState('')
    const [tasks,setTasks]=React.useState(null)
    const [reason,setReason]=React.useState('')
    const [page,setPage]=React.useState(null)
    const [readError,setReadError]=React.useState('')
    const [retryRead,setRetryRead]=React.useState(0)
    const [preview,setPreview]=React.useState(false)
    const learning=React.useRef()
    const syncer=React.useMemo(()=>directorySync(suffix=>request(null,null,null,suffix+(suffix?'&':'?')+'compact=1'),result=>setData({...initial,...result})),[])
    const nav=useKnowledgeRoutes(React,cwd,visible,dirty||!!busy||!!dialog,[!!data.role,page?.digest,!!tasks].join('/'))
    const {path,filters}=nav.current
    const [mode,arg,sub,shape]=parseRoute(path)
    const zone=zoneFor(mode)
    const [saved,persist]=React.useState({recent:[],favorites:[]})
    const readingQueue=React.useRef(Promise.resolve())
    // Serialize views and clicks so a delayed response cannot undo a newer bookmark.
    const readingList=React.useCallback(patch=>{
      readingQueue.current=readingQueue.current.then(()=>request('reading-list',patch))
        .then(persist).catch(error=>setFailure('本机阅读记录未更新。'+error.message))
    },[])
    React.useEffect(()=>{if(visible&&data.role)readingList({})},[visible,data.role,readingList])
    const isAdmin=data.role==='maintainer'
    const reader=data.role==='reader'
    const hub=data.codehub?.enabled?data.codehub:null
    const warning=data.warning||hub?.warning
    const offline=!!warning&&!data.partialWarning
    // Directory refresh does not prove CodeHub fetched a new commit.
    const syncTime=hub?hub.lastSync:data.synced
    const identity=hub?'CodeHub':data.local?'本机个人库':labels[data.role]||'连接中'
    const [reviewVersion,setReviewVersion]=React.useState(0)
    const editable=formModes.includes(mode)
    const index=React.useMemo(()=>directoryIndex(data.releases,data.revoked),[data.releases,data.revoked])
    const {active,topics}=index
    const retired=r=>r&&index.stopped.get(r.digest)
    const release=id=>index.byDigest.get(id)
    const published=mode==='guide'?release(arg):null
    const summary=mode==='review'&&isAdmin&&!hub?data.proposals.find(r=>r.id===arg):
      mode==='draft'?data.drafts.find(r=>r.id===arg):null
    const [manuscript,receive]=React.useState(null)
    const [loadingError,setLoadingError]=React.useState('')
    React.useEffect(()=>{
      if(!visible||!summary?.summaryOnly)return
      const controller=new AbortController()
      setLoadingError('')
      request('manuscript',{folder:mode==='draft'?'drafts':'inbox',id:summary.id,etag:summary.etag},controller.signal)
        .then(item=>{if(!controller.signal.aborted)receive(item)})
        .catch(e=>{if(!controller.signal.aborted)setLoadingError(e.message)})
      return ()=>controller.abort()
    },[mode,summary?.id,summary?.etag,visible,retryRead])
    const selected=summary?.summaryOnly?
      (summary.id===manuscript?.id&&summary.etag===manuscript.etag?manuscript:null):summary
    const proposal=mode==='review'&&isAdmin?selected:null
    const draft=mode==='draft'?selected:null
    const digest=published?.digest||(mode==='review'?summary?.base:null)
    const revoked=retired(release(digest))
    const doc=page?.digest===digest&&!revoked?page:null
    const terminalDenied=r=>data.terminalRequired&&r?.operation_digest&&
      !(r.quality?.proof==='external/2'&&r.quality?.assurance==='os-process-attempt')
    const reload=React.useCallback(async poll=>{
      const sequence=++checkSequence.current
      markChecking(true)
      try{return await syncer.refresh(poll)}
      finally{if(sequence===checkSequence.current)markChecking(false)}
    },[syncer])
    React.useEffect(()=>{
      if(!visible)return
      const refresh=()=>reload().catch(e=>setFailure(e.message))
      refresh()
      const interval=setInterval(()=>{
        if(!document.hidden)reload(true).catch(e=>setFailure(e.message))
      },55000+Math.floor(Math.random()*10000))
      const resume=()=>{if(!document.hidden)refresh()}
      document.addEventListener('visibilitychange',resume)
      window.addEventListener('online',refresh)
      return ()=>{syncer.reset();clearInterval(interval);document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',refresh)}
    },[visible,reload])
    React.useEffect(()=>{
      if(station||!visible||!['tasks','task','studio'].includes(mode))return
      let active=true
      request('learning-history',{}).then(rows=>{if(active)setTasks(rows)})
        .catch(e=>{if(active){setFailure(e.message);setTasks([])}})
      return ()=>{active=false}
    },[visible,mode,data.synced])
    React.useEffect(()=>{
      if(!digest||!visible||revoked)return
      setReadError('')
      const controller=new AbortController()
      request('read',{digest},controller.signal).then(result=>{
        if(controller.signal.aborted)return
        setPage(result)
        if(mode==='guide')readingList({digest})
      }).catch(e=>{if(!controller.signal.aborted)setReadError(e.message)})
      return ()=>controller.abort()
    },[digest,!!revoked,visible,retryRead])
    React.useEffect(()=>{
      setPreview(false);setFailure('');setDialog(null);setFiles(null)
      setTerm(mode==='search'?filters.query||'':'')
      const host=nav.scroller.current
      if(mode==='search'&&!host?.ownerDocument?.activeElement?.dataset?.klVisit)host?.querySelector('.kl-title input[type=search]')?.focus({preventScroll:true})
    },[path])
    React.useEffect(()=>()=>{
      learning.current?.abort()
    },[])
    React.useEffect(()=>{
      if(busy!=='学习中'||mode!=='precision'||!visible)return
      const controller=new AbortController()
      let pending=false
      const timer=setInterval(async()=>{
        if(pending||controller.signal.aborted)return
        pending=true
        try{
          const rows=await request('precision-progress',{},controller.signal)
          if(!controller.signal.aborted){setTrace(rows);setTraceStale(false)}
        }catch{if(!controller.signal.aborted)setTraceStale(true)}
        finally{pending=false}
      },1200)
      return ()=>{controller.abort();clearInterval(timer)}
    },[busy,mode,visible])
    React.useEffect(()=>{
      setModels(null);chooseModel('');chooseProvider('');setModelStatus('')
      return ()=>modelQuery.current?.abort()
    },[cwd])
    function resetModels(){
      modelQuery.current?.abort()
      chooseProvider('');chooseModel('');setModels(null);setModelStatus('')
    }
    function run(label,work){
      if(busy)return
      setBusy(label);setFailure('');setNotice('');setDialog(null)
      return Promise.resolve().then(work).catch(e=>setFailure(e.name==='AbortError'?'学习已中止':e.message)).finally(()=>setBusy(''))
    }
    function clearEditor(){
      edit(blank);setResults([]);setPicked(null);setSource('');setTrace([]);setDirty(false)
      resetModels();setPreview(false)
    }
    function leave(action){
      if(busy)return
      const proceed=()=>{if(editable)clearEditor();setNotice('');setFailure('');setDialog(null);action()}
      if(dirty)setDialog({title:'放弃未保存的更改？',body:'离开后将丢失本次填写的内容。',confirm:'放弃并离开',action:proceed,danger:true})
      else proceed()
    }
    const go=(to,options)=>leave(()=>nav.navigate(to,options))
    const link=(text,to,kind='link',sym,extra={})=>button(text,()=>go(to),kind,sym,{'data-kl-visit':to,...extra})
    const onward=(text,to)=>button([text,icon('next',14)],()=>go(to),'link')
    const jump=row=>route('guide',row.digest)
    const focusSearch=()=>go('/search',{replace:mode==='search',filters:{...(mode==='search'?filters:{}),page:1,query:term.trim()}})
    const back=()=>leave(()=>nav.back?nav.move(-1):nav.navigate('/home'))
    const goAfter=(to,message)=>{
      clearEditor();nav.navigate(to,{replace:true});setNotice(message)
    }
    const sync=()=>run('同步中',async()=>{
      if(hub)await request('codehub-sync',{})
      const result=await reload()
      if(result&&!result.warning&&!result.codehub?.warning)setNotice('目录已同步')
    })
    const blocked=!!busy
    const personal=(title,text)=>box('kl-mini-head',h('h3',null,title),text)
    const panels=(left,content,cls='')=>box('kl-panels '+(left?'has-menu ':'')+cls,
      left&&h('aside',{className:'kl-menu'},left),h('section',{className:'kl-content'},content))
    const missing=()=>empty('找不到此内容','内容可能已更新，或当前身份没有访问权限。',link('返回知识首页','/home'))
    const pendingBody=()=>!summary?missing():loadingError?
      empty('未能读取稿件',loadingError,button('重试',()=>setRetryRead(n=>n+1))):pending('正在核对所选稿件…')
    const latestOf=row=>index.byScope.get(row.scope)
    const savedScopes=React.useMemo(()=>new Set(saved.favorites),[saved.favorites])
    const favorite=r=>savedScopes.has(r.scope)
    const star=r=>tiny(favorite(r)?'取消收藏':'收藏指南','bookmark',()=>readingList({digest:r.digest,favorite:!favorite(r)}),
      {'aria-pressed':favorite(r)})
    const favoriteRows=React.useMemo(()=>saved.favorites.map(k=>index.byScope.get(k)).filter(Boolean),[index,saved.favorites])
    const recentRows=saved.recent.map(release).filter(Boolean)
    const currentMeta=row=>retired(row)?tag('已停用','red'):latestOf(row)?.digest!==row.digest?tag('历史版本'):row.operation_digest&&row.quality_digest?tag(row.operation_access==='replay-only'?'仅隔离复演':row.operation_access==='host-required'?'需宿主授权':'含操作','blue'):row.operation_digest||row.quality_digest?tag('仅供阅读'):null
    function paged(rows,render,size){
      const part=pageSlice(rows,filters.page,size)
      const change=page=>nav.filter({page})
      return h(React.Fragment,null,pageBar(part,change),render(part.rows),pageBar(part,change,'bottom'))
    }
    function guideList(rows,{topic=true,limit=rows.length,all=false}={}){
      return box('kl-list',...rows.slice(0,limit).map(row=>box('kl-row',
        h('button',{type:'button',className:'kl-mainLink','data-kl-visit':jump(row),onClick:()=>go(jump(row))},
          icon(row.operation_digest?'workflow':'paper',18),
          box('kl-stack',h('strong',null,row.title),topic?h('small',null,row.topic+' · '+scopeLabel(row)):
            (row.model||row.version)&&h('small',null,[row.model,row.version].filter(Boolean).join(' · '))),
          currentMeta(row),all&&tag('R'+row.revision),h('time',null,stamp(row.published))),star(row))))
    }
    function homeView(){
      const mine=filters.mine||''
      const current=mine==='favorites'?favoriteRows:mine==='recent'?recentRows:index.updated
      const modes=[['','最近更新'],['recent','最近浏览'],['favorites','我的收藏']]
      const shortcuts=topics.slice(0,3)
      return box('kl-home',
        h('div',{className:'kl-hero',onPointerMove:bookPointer,onPointerLeave:resetBook,onPointerCancel:resetBook},
          h('div',{className:'kl-book','aria-hidden':true},
            [bookArt,bookCover,bookPages,bookRibbon].map((src,i)=>h('img',{key:i,src,alt:'',draggable:false}))),
          box('kl-heroText',box('kl-library-title',h('h1',null,'团队知识库'),
            h('span',null,formatCount(topics.length)+' 个专题 · '+formatCount(active.length)+' 篇指南')),
            searchBox(term,setTerm,focusSearch,'搜索专题、操作指南、型号或固件版本',true),
            shortcuts.length>0&&box('kl-topics',h('span',null,'直达专题'),
              ...shortcuts.map(t=>button(t.topic,()=>go(t.key),'flat',null,{title:t.category+' / '+t.topic}))))),
        box('kl-spaces',listHead('知识空间',onward('全部专题','/space')),
          box('kl-categories',...spaces.map((name,i)=>{
            const group=topics.filter(t=>t.category===name)
            const count=group.reduce((n,t)=>n+t.rows.length,0)
            return button([badge(groupIcons[i],i),box('kl-stack',h('strong',null,name),
              h('small',null,formatCount(group.length)+' 专题 · '+formatCount(count)+' 篇'))],
              ()=>go(categoryPath(name)),'category')
          }))),
        box('kl-feed',
          box('kl-rowTitle',box('kl-tabs',...modes.map(([id,title])=>button(title,()=>nav.filter({mine:id}),'tab',null,{'aria-pressed':mine===id}))),
            mine?onward('查看全部',route(mine)):button(['全部指南',icon('next',14)],()=>go('/space',{filters:{list:'guides'}}),'link')),
          current.length?guideList(current,{limit:5}):mine?empty(mine==='recent'?'没有浏览记录':'还没有收藏',
            mine==='favorites'?'在指南旁点击书签即可收藏。':'',link('浏览知识空间','/space')):
            empty('当前没有专题',reader?'同步团队目录后查看。':'发布首篇指南后，将自动按专题归档。',
              reader?button('同步目录',sync):link('去'+studioName,'/studio'))))
    }
    const topicPath=(t,group)=>route('topics',t.category,t.topic.toLowerCase(),group)
    const groupOf=r=>r.deployment||'通用'
    const groups=t=>['通用','集中式','分布式'].filter(g=>t.rows.some(r=>groupOf(r)===g))
    const menuLink=(label,to,sym,selected,count,level='',detail='')=>button(
      [box('kl-menuText',h('span',{className:'kl-truncate'},label),detail&&h('small',null,detail)),count!==undefined&&h('small',null,count)],
      ()=>go(to),'menuLine '+level,sym,{'aria-current':selected?'page':undefined,title:[label,detail].filter(Boolean).join(' · ')})
    function libraryMenu(category,topic,row){
      if(!topic)return h(React.Fragment,null,personal('知识空间'),
        box('kl-tree',menuLink('全部专题','/space','folders',mode==='space'&&!category,topics.length),
          ...spaces.map((c,i)=>menuLink(c,categoryPath(c),groupIcons[i],category===c,topics.filter(t=>t.category===c).length)),
          box('kl-rule'),menuLink('我的收藏','/favorites','bookmark',mode==='favorites',favoriteRows.length),
          menuLink('最近浏览','/recent','time',mode==='recent',recentRows.length)))
      const group=groupOf(row)
      return box('kl-tree',
        menuLink(topic.topic,topic.key,'layers',false,topic.rows.length,'root'),
        ...groups(topic).map(g=>{
          const rows=topic.rows.filter(r=>groupOf(r)===g)
          return box('kl-group',
            menuLink(g,topicPath(topic,g),group===g?'down':'next',false,rows.length),
            group===g&&h(DirectoryLinks,{rows,selected:row.scope,key:row.scope,render:r=>
              menuLink(r.title,jump(r),'',row.scope===r.scope,retired(r)?'停用':undefined,'leaf',[r.model,r.version].filter(Boolean).join(' · '))}))
        }))
    }
    const localSearch=(placeholder='在当前范围查找')=>searchBox(filters.query||'',v=>nav.filter({query:v}),()=>{},placeholder)
    function topicList(rows){
      return box('kl-topicList',
        box('kl-topicLine kl-tableHead',...['专题名称','知识空间','适用形态','指南数'].map(label=>h('span',null,label))),
        ...rows.map(t=>button([
          box('kl-folder',badge('folders',spaces.indexOf(t.category)),h('strong',null,t.topic)),
          h('small',null,t.category),h('small',null,groups(t).join(' / ')),
          h('span',null,formatCount(t.rows.length)),icon('next',15)],
          ()=>go(topicPath(t,filters.deployment)),'kl-topicLine topicBlock')))
    }
    function browse(){
      const match=byWords(filters.query)
      if(['favorites','recent'].includes(mode)){
        const rows=(mode==='favorites'?favoriteRows:recentRows).filter(match)
        return panels(libraryMenu(),box('kl-card',pageTitle(mode==='favorites'?'我的收藏':'最近浏览',formatCount(rows.length)+' 篇指南',localSearch()),
          rows.length?paged(rows,part=>guideList(part,{all:true})):empty('暂无匹配的指南','',link('浏览专题','/space'))))
      }
      const category=mode==='space'?arg:filters.category
      const narrowed=category||filters.query||filters.deployment||filters.actionable
      const list=narrowed?active.filter(r=>(!category||categoryOf(r)===category)&&
        (!filters.deployment||groupOf(r)===filters.deployment)&&(!filters.actionable||hasOperation(r))&&match(r)):active
      const catalog=narrowed?groupTopics(list).sort((a,b)=>b.rows.length-a.rows.length):topics
      const all=mode==='search'||filters.list==='guides'
      const result=mode==='search'?'搜索结果':category||(all?'全部指南':'全部专题')
      const changeSort=v=>nav.filter({order:v})
      const sorted=all
        ?filters.order==='updated'?list.slice().sort((a,b)=>b.published.localeCompare(a.published)):searchRank(list,filters.query||'')
        :filters.order==='name'?catalog.slice().sort((a,b)=>a.topic.localeCompare(b.topic,'zh-CN')):catalog
      return panels(libraryMenu(mode==='space'?category:null),box('kl-card kl-catalog',
        pageTitle(result,formatCount(catalog.length)+' 个专题 · '+formatCount(list.length)+' 篇指南',mode==='space'?localSearch('查找专题、指南或型号'):searchBox(term,setTerm,focusSearch)),
        box('kl-filter',
          mode==='search'?inputSelect('空间',category||'',[['','全部空间'],...spaces.map(n=>[n,n])],v=>nav.filter({category:v})):
            box('kl-tabs',button('按专题',()=>nav.filter({list:'',order:''}),'tab',null,{'aria-pressed':!all}),
              button('按指南',()=>nav.filter({list:'guides',order:''}),'tab',null,{'aria-pressed':all})),
          box('kl-actions',
            button('含操作',()=>nav.filter({actionable:!filters.actionable}),'kind','workflow',{'aria-pressed':!!filters.actionable,title:'只显示带独立操作的指南'}),
            inputSelect('形态',filters.deployment||'',[['','全部形态'],['通用','通用'],['集中式','集中式'],['分布式','分布式']],v=>nav.filter({deployment:v})),
            inputSelect('排序',filters.order||'',all?[['',filters.query?'相关度':'目录顺序'],['updated','最近更新']]:[['','指南数量'],['name','专题名称']],changeSort))),
        !list.length?empty('没有匹配的内容','试试其他关键词或切换部署形态。',button('清空条件',()=>{nav.filter({category:'',query:'',deployment:'',actionable:false});setTerm('')})):
          all?paged(sorted,rows=>guideList(rows,{all:true})):paged(sorted,topicList,12)))
    }
    const currentTopic=published
      ?(retired(latestOf(published))
        ?groupTopics([...active,latestOf(published)]).find(t=>t.key===subjectKey(latestOf(published)))
        :index.byTopic.get(subjectKey(latestOf(published))))
      :index.byTopic.get(route('topics',arg,sub))
    function topicView(t){
      if(!t)return missing()
      const selected=t.rows.filter(r=>!shape||groupOf(r)===shape)
      const rows=selected.filter(byWords(filters.query))
      const overview=!shape&&!filters.query
      function overviewSections(){
        const section=g=>{
          const items=rows.filter(r=>groupOf(r)===g)
          const limit=items.length>8?4:items.length
          const kind=g==='集中式'?'central':g==='分布式'?'distributed':'common'
          const symbol={central:'layers',distributed:'network',common:'book'}[kind]
          return box('kl-section '+kind+(kind==='common'&&items.length===1?' single':''),
            box('kl-mini-head',h('h2',null,icon(symbol,19),g+'指南'),
              items.length>limit&&onward('全部 '+formatCount(items.length)+' 篇',topicPath(t,g))),
            guideList(items,{topic:false,limit}))
        }
        const available=groups(t)
        const shapes=available.filter(g=>g!=='通用')
        return h(React.Fragment,null,available.includes('通用')&&section('通用'),
          shapes.length===2?box('kl-byShape',...shapes.map(section)):shapes.map(section))
      }
      return box('kl-topic',
        box('kl-topic-head',pageTitle(t.topic,formatCount(t.rows.length)+' 篇指南',
          !reader&&button('新增指南',()=>start('write',{category:t.category,topic:t.topic,deployment:shape==='通用'?'':shape||''}),'','add')),
          box('kl-rowTitle',
            box('kl-tabs',...['',...groups(t)].map(g=>button([g||'专题概览',g&&h('small',null,formatCount(t.rows.filter(r=>groupOf(r)===g).length))],
              ()=>go(topicPath(t,g),{filters:{query:filters.query||''}}),'tab',null,{'aria-label':g||'专题概览','aria-pressed':g===(shape||'')}))),
            localSearch('查找操作、型号或固件'))),
        !rows.length?empty('暂无匹配的指南','请检查查询条件。',button('清空条件',()=>nav.filter({query:''}))):
          overview?overviewSections():box('kl-section',paged(rows,part=>guideList(part,{topic:!shape}))))
    }
    function readBody(record,tab='overview',selectTab,prefix='doc',compare){
      const value=knowledgeSections(record.body||'')
      const sections=[['overview','操作说明'],...(value.inputs?[['inputs','输入参数']]:[]),
        ...(value.commands?[['commands','命令与回显']]:[]),...(record.digest&&hasOperation(record)&&!retired(record)&&!data.local&&!terminalDenied(record)&&record.digest===latestOf(record)?.digest?
          [['rehearsal','隔离试用']]:[]),...(record.digest?[['versions','版本记录']]:[])]
      const active=sections.some(([key])=>key===tab)?tab:'overview'
      const history=active==='versions'?data.releases.filter(r=>r.scope===record.scope).reverse():[]
      return h(React.Fragment,null,
        sections.length>1&&box('kl-tabs',...sections.map(([key,label])=>button(label,()=>selectTab(key),'tab',null,{'aria-pressed':active===key}))),
        active==='inputs'?box('kl-inputs',...value.inputs.split(/[、\n]/).filter(Boolean).map(x=>h('code',null,x))):
        active==='commands'?h(Commands,{text:value.commands,key:record.digest||record.id}):
        active==='rehearsal'?h(Rehearsal,{digest:record.digest,key:record.digest,offline:offline||!!data.checking}):
        active==='versions'?paged(history,part=>box('kl-list',...part.map(r=>button([
          tag('R'+r.revision,'blue'),box('kl-stack',h('strong',null,r.title),h('small',null,stamp(r.published))),
          retired(r)?tag('已停用','red'):r.digest===latestOf(r)?.digest?tag('当前版','green'):tag('历史版本'),icon('next',16)],
          ()=>go(jump(r)),'flat')))):renderKnowledge(h,value.overview,prefix,compare&&knowledgeSections(compare).overview))
    }
    function meta(rows){
      return h('dl',{className:'kl-meta'},...rows.map(([key,value])=>h('div',{key},h('dt',null,key),h('dd',null,value))))
    }
    const download=r=>run('导出中',async()=>{
      const plan=await request('export-operation',{digest:r.digest})
      const url=URL.createObjectURL(new Blob([JSON.stringify(plan,null,2)],{type:'application/json'}))
      const a=window.document.createElement('a')
      a.href=url
      a.download='operation-'+r.operation_digest.slice(0,12)+'.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
      setNotice('已请求导出独立副本。离线副本不会接收停用通知，使用前请重新核对版本。')
    })
    const showPanel=(panel,title)=>setDialog({panel,title})
    const hubMeta=()=>meta([['知识源','CodeHub'],['仓库',hub.url],['分支',hub.branch],['目录',hub.directory],
      ['审核方式',hub.apiUrl?'PANGEA 内审核 · 仓库权限':'CodeHub 网页'],
      ['自动同步',hub.intervalMinutes?'每 '+hub.intervalMinutes+' 分钟':'仅手动'],
      ['上次同步',stamp(syncTime)],['当前提交',hub.commit?.slice(0,12)||'尚未同步'],
      ['本次变更',hub.lastSync&&Number.isInteger(hub.changed)?hub.changed+' 项':'—'],
      ['可用指南',active.length],['停用版本',data.revoked.length]])
    const headings=published&&doc&&(!sub||sub==='overview')?knowledgeSections(doc.body).headings:[]
    function connectionPanel(){
      if(hub)return box('kl-details',hubMeta(),warning&&note(warning,true),
        note('可在「设置 → 团队知识库」修改仓库和同步间隔。'),
        box('kl-actions',button('同步目录',()=>{setDialog(null);sync()},'primary','refresh',{disabled:blocked}),
          h(WebLink,{url:hub.webUrl||hub.derivedWebUrl,label:'打开仓库'})))
      return box('kl-details',
        meta([['当前知识源',data.local?'本机个人库':data.team?.name||'团队共享目录'],
          ['团队编号',data.team?.id|| (data.local?'未接入团队':'旧库未绑定编号')],
          ['接入方式',data.service?'内网服务 · 双向证书':data.local?'本机':'共享目录'],
          ...(data.service?[[ '当前成员',data.member ],['发布审核',data.team?.separateReview?'须由其他维护者发布':'维护者审核']]:[]),
          ['当前身份',labels[data.role]],['连接状态',offline?'仅有缓存':data.checking?'正在核对':data.local?'本地可用':'已连接'],
          ['上次完整核对',stamp(data.synced)],['目录序号',data.sequence],
          ['版本数',data.releases.length],['已停用',data.revoked.length]]),
        data.warning&&note(data.warning,true),
        note(data.local?'本机演练内容不向团队同步。接入团队时，管理员可下发个人连接配置或指定共享目录、团队编号和身份。':
          '用户资料、草稿与原工程对照记录保留在本机。点同步可完整核对团队目录。'),
        box('kl-actions',button('同步目录',()=>{setDialog(null);sync()},'primary','refresh',{disabled:blocked})))
    }
    function guidePanel(r){
      if(!r)return missing()
      if(dialog.panel==='tree')return libraryMenu(categoryOf(r),currentTopic,r)
      if(dialog.panel==='outline')return box('kl-anchor',...headings.map((heading,i)=>
        button(heading,()=>{
          setDialog(null)
          requestAnimationFrame(()=>nav.scroller.current?.querySelector('#doc-'+i)?.scrollIntoView({block:'start'}))
        },'link')))
      const current=r.digest===latestOf(r)?.digest
      const recordOnly=doc?.quality?.checks?.some(c=>c.name==='进程记录差分')
      return box('kl-details',h('strong',null,r.title),
        meta([['部署形态',groupOf(r)],['硬件型号',r.model||'不限'],['固件版本',r.version||'不限'],
          ['版本','R'+r.revision],['发布时间',stamp(r.published)],['内容',recordOnly?'模拟进程记录':r.operation_digest&&r.quality_digest?'含独立操作':'阅读指南'],
          ...(hub&&r.git_commit?[['来源提交',r.git_commit.slice(0,12)],['仓库文件',hub.directory+'/'+r.git_path]]:[])]),
        r.operation_digest&&h('details',null,h('summary',null,'操作摘要'),h('code',null,r.operation_digest)),
        doc&&qualityView(doc),
        box('kl-actions',
          current&&!reader&&button(revoked?'起草替代版':'提出修订',()=>start('write',{...r,base:r.digest,body:revoked?'':doc.body}),'','edit',{disabled:!revoked&&!doc}),
          current&&r.operation_digest&&r.quality_digest&&!revoked&&!data.local&&
            button(recordOnly?'导出复演记录':'导出独立操作',()=>setDialog({title:'导出离线副本？',body:recordOnly?
              '此副本只能用配套版本复演模拟数据，不能发送到网关。离线副本无法接收停用通知。':'离线副本无法接收停用通知。请核对拓扑选择、目标与恢复范围。离线对照不能证明适用于真实设备。',confirm:'确认导出',action:()=>download(r)}),
              'primary','download',{disabled:!doc||offline||data.checking||!!terminalDenied(doc)||blocked})),
        isAdmin&&!revoked&&button(hub?'申请停用':'停用版本',()=>{setReason('');setDialog({title:(hub?'申请停用 R':'停用 R')+r.revision+'？',body:hub?
          '将推送停用申请。MR 合并并同步后此版本才会停用。':'停用将在成员下次同步时生效，已有的离线副本不受影响。',
          needReason:true,danger:true,confirm:hub?'提交停用申请':'确认停用',action:reason=>run(hub?'正在提交停用申请':'停用中',async()=>{
          await request('revoke',{digest:r.digest,reason});await reload()
          if(hub)goAfter('/contributions','已推送停用申请，请查看 MR 状态。合并并同步后生效。')
          else setNotice('已停用 R'+r.revision)
        })})},'danger'))
    }
    function guideView(r){
      if(!r)return missing()
      const current=latestOf(r)
      const older=r.digest!==current.digest
      const history=()=>go(route('guide',r.digest,'versions'))
      return panels(libraryMenu(categoryOf(current),currentTopic,r),
        box('kl-paper',
          box('kl-doc-title',h('h1',null,r.title),
            box('kl-actions',star(r),headings.length>0&&tiny('本页目录','list',()=>showPanel('outline','本页目录')),
              button('详情与操作',()=>showPanel('info','指南详情与操作'),'plain','down'))),
          box('kl-doc-meta',h('span',null,scopeLabel(r)),h('span',null,'R'+r.revision),
            revoked?tag('已停用','red'):older?tag('历史版本'):h('time',null,stamp(r.published)),
            (r.operation_digest||r.quality_digest)&&h('span',{className:'kl-warnText'},r.operation_digest&&r.quality_digest?'仅离线对照，未验证真机':'仅供阅读')),
          older&&box('kl-inline',note('当前为旧版本。'),link('查看当前版',jump(current))),
          revoked&&note('此版本已停用。'+revoked.reason,true),
          revoked&&sub!=='versions'?button('查看版本记录',history,'','time'):
          doc||revoked?readBody(doc||r,sub,tab=>go(route('guide',r.digest,tab))):
            readError?box('kl-column',note(readError,true),button('重新读取正文',()=>setRetryRead(n=>n+1),'','refresh')):pending('正在读取正文…')),
        'reading')
    }
    const studioMenu=()=>h(React.Fragment,null,personal(studioName),
      menuLink('工作台概览','/studio','home',mode==='studio'),
      !station&&menuLink('学习任务','/tasks','list',['tasks','task'].includes(mode),tasks?.length),
      menuLink('我的草稿','/drafts','edit',['draft','drafts'].includes(mode),data.drafts.length),
      !reader&&menuLink('我的贡献','/contributions','branch',mode==='contributions',data.contributions.length))
    const manageMenu=()=>h(React.Fragment,null,personal('知识管理'),
      menuLink('待我审核','/manage','review',['manage','review'].includes(mode),hub?undefined:data.proposals.length),
      menuLink('发布记录','/releases','time',mode==='releases',data.releases.length),
      menuLink('知识源','/sources','source',mode==='sources'))
    const start=(to,base={})=>leave(()=>{
      const next={...blank,...Object.fromEntries(Object.entries(base).filter(([k])=>Object.hasOwn(blank,k)||['id','articleId','etag'].includes(k)))}
      if(!base.base&&!base.id)next.articleId=window.crypto.randomUUID()
      if(!next.category)next.category=spaces[0]
      edit(next);setResults([]);setPhase(0)
      setSource('');resetModels();setPicked(null);setTrace([]);setPreview(false)
      nav.navigate(route(to,base.id||base.base||next.articleId),{replace:editable})
    })
    const selectDraft=row=>route('draft',row.id)
    const taskState=row=>row.status==='completed'?(row.quality?.approved?tag('离线对照通过','green'):tag('仅供阅读')):row.status==='failed'?tag('已拦截','red'):tag('未完成')
    const taskName=t=>t.entry||t.attemptedEntry||'学习任务 '+t.id.slice(0,8)
    const taskRows=rows=>box('kl-list',...rows.map(row=>button([icon('expert'),
        box('kl-stack',h('strong',null,taskName(row)),
          h('small',null,[!row.entry&&row.attemptedEntry&&'尝试入口',row.diagnosis?.title,row.deployment,row.model,stamp(row.started)].filter(Boolean).join(' · '))),
        tag(row.rounds+' 轮'),taskState(row),icon('next',15)],()=>go(route('task',row.id)),'flat')))
    const taskList=limit=>!tasks?pending('正在读取本机任务…'):tasks.length?
      limit?taskRows(tasks.slice(0,limit)):paged(tasks,taskRows):
      empty('暂无精准学习记录','完成一次精准学习后，可在这里回看本机的探索与对照记录。',button('精准学习',()=>start('precision'),'','expert'))
    const reviewAuthor=row=>data.service&&(mode==='manage'||mode==='review')&&row.submittedBy?' · 提交人 '+row.submittedBy:''
    const newer=row=>newerVersion(index,row)
    const conflictMessage=(r,latest)=>'已有 R'+latest.revision+(retired(latest)?'，该版已停用，请从该版起草替代版。':
      r.operation_digest||latest.operation_digest?'，请从最新版重新修订。如需更换操作，请重新精准学习。':'，请打开最新版，合并修改后重新提交。')
    const conflictNote=(r,latest,mine=false)=>latest&&box('kl-rowTitle',
      note(conflictMessage(r,latest)+(mine?' 原草稿保留在本机。':' 下面展示的是提案原稿与当时的版本。'),true),
      link('查看 R'+latest.revision,jump(latest)))
    const submissions=rows=>box('kl-list',...rows.map(row=>{
      const jumpTo=mode==='manage'?route('review',row.id):mode==='contributions'?(row.digest?route('guide',row.digest):
        row.draftId&&data.drafts.some(d=>d.id===row.draftId)?route('draft',row.draftId):''):selectDraft(row)
      const conflict=newer(row)
      const mr=hub&&mode==='contributions'&&row.mr
      const info=row.unconfirmed?'待核对':conflict?'待合并':mode==='contributions'?({pending:'审核中',rejected:'已退回',published:'已发布'})[row.status]:mode==='manage'?(row.base?'修订':'新增'):row.base?'修订草稿':'本地草稿'
      const contents=[icon(mode==='manage'?'review':'paper'),box('kl-stack',h('strong',null,row.title),h('small',null,row.topic+' · '+scopeLabel(row)+reviewAuthor(row)),row.reason&&h('small',{title:row.reason},'退回原因 · '+row.reason)),
        (!mr||row.status==='published')&&tag(info||'待同步',conflict||row.unconfirmed?'red':row.status==='published'?'green':row.status==='rejected'?'red':'blue'),
        h('time',null,stamp(row.updated)),jumpTo&&icon('next',15)]
      const entry=jumpTo?button(contents,()=>go(jumpTo),'flat'):box('kl-btn flat static',...contents)
      return mr?h('div',{key:row.id},entry,h(Contribution,{row,hub,go,run,blocked,reload})):entry
    }))
    function studioView(){
      if(station)return panels(studioMenu(),box('kl-column',
        box('kl-card',pageTitle('本机草稿',reader?'个人笔记保留在这台电脑，当前身份只能阅读团队内容。':'手动编写或导入 Markdown 文档。自动学习工程请使用完整 Desktop。',
          button('新建草稿',()=>start('write'),'primary','add'))),
        box('kl-card',listHead('最近草稿',onward('全部草稿','/drafts')),
          data.drafts.length?submissions(data.drafts.slice(0,5)):empty('还没有草稿','在这里保存个人笔记或操作说明。'))))
      const methods=[['precision','精准学习','选择自动化工程、用例和 Topo。让 OpenCode 找到实际调用和回显解析，完成原脚本对照后生成本机草稿。','expert'],
        ['learn','从资料学习','从脚本、工具手册等文本资料提炼知识。','book'],['write','新建草稿','手工编写或导入 Markdown 文档。','edit']]
      return panels(studioMenu(),box('kl-column',
        box('kl-card kl-create',pageTitle('新建学习','学习材料与原脚本对照记录保留在本机。'),
          box('kl-methods',...methods.map(([to,title,desc,sym],i)=>button([
            badge(sym,i),box('kl-stack',h('strong',null,title),h('p',null,desc)),i===0&&h('span',{className:'kl-begin'},'开始学习',icon('arrow',15)),i!==0&&icon('arrow',16)],()=>start(to),'method')))),
        h(BatchImport,{blocked,run,reload,go}),
        box('kl-card',listHead('最近学习任务',onward('全部任务','/tasks')),taskList(3))))
    }
    function tasksView(){
      if(mode==='tasks'){
        const subset=(tasks||[]).filter(t=>(filters.state==='approved'?t.quality?.approved:filters.state==='blocked'?t.status==='failed':true)&&
          [taskName(t),t.model,t.deployment,t.diagnosis?.title,...t.events.map(e=>e.entry)].join(' ').toLowerCase().includes((filters.query||'').trim().toLowerCase()))
        return panels(studioMenu(),box('kl-card',pageTitle('学习任务','最近 50 次本机 OpenCode 精准学习',button('新建学习',()=>start('precision'),'primary','add')),
          box('kl-filter',localSearch('搜索入口、模型或失败原因'),
            inputSelect('状态',filters.state||'',[['','全部任务'],['blocked','已拦截'],['approved','离线对照通过']],state=>nav.filter({state}))),
          tasks?.length?subset.length?paged(subset,taskRows):empty('没有符合条件的任务','',button('清空条件',()=>nav.filter({state:'',query:''}))):taskList()))
      }
      const t=tasks?.find(r=>r.id===arg)
      if(!tasks)return pending('正在读取任务…')
      if(!t)return missing()
      return panels(studioMenu(),box('kl-column',box('kl-card',
        pageTitle('精准学习记录',(t.status==='completed'?'':'尝试入口 · ')+taskName(t),taskState(t)),
        meta([['开始时间',stamp(t.started)],['使用模型',t.model||'默认模型'],['部署形态',t.deployment||'未确定'],['累计读取',t.read+' 个文件'],['原脚本对照',t.compared?t.compared+' 组一致':t.events.some(e=>e.compared)?'已对照，未通过全部检查':'暂无通过记录']])),
        t.diagnosis&&box('kl-card kl-resolution',
          listHead(t.diagnosis.title,button('重新学习',()=>start('precision'),'','expert')),
          h('p',null,t.diagnosis.help)),
        t.quality&&qualityView(t,true),
        box('kl-card',listHead('本机读取记录',button(files?'收起文件':'查看文件',()=>files?setFiles(null):run('读取文件清单',async()=>{
          const paths=await request('learning-files',{id:t.id})
          setFiles(paths)
        }),'','folders')),
        files&&box('kl-files',...files.map(name=>h('code',{key:name},name))),
        h('p',null,files&&!files.length?'没有可显示的相对文件名。':'仅本机显示最近任务读取的前 60 个文件名，团队成员看不到这份清单。')),
        box('kl-card',listHead('探索与对照',tag(t.rounds+' 轮')),
          box('kl-timeline',...t.events.map(e=>box('kl-event',
            h('strong',null,'第 '+e.round+' 轮'),box('kl-stack',
              h('strong',null,({probe:'探测原脚本',observe:'复演状态查询',resource:'读取工程资料',submit:'提交候选',blocked:'报告阻塞'})[e.action]||'分析源码'),
              e.entry&&h('small',null,e.entry),h('small',null,'读取 '+e.read+' 个文件'+(e.compared?' · 对照 '+e.compared+' 组':'')),e.error&&h('p',{className:'kl-warnText'},e.error))))),
          note('仅展示本机摘要。原工程、样本与会话内容不会随指南发布。'))))
    }
    function itemsView(){
      const reviewing=mode==='manage', mine=mode==='contributions'
      const pool=reviewing?data.proposals:mine?data.contributions:data.drafts
      const filtered=pool.filter(byWords(filters.query))
      const conflicts=reviewing||mine?filtered.filter(newer):[]
      const rows=(reviewing||mine)&&filters.conflict?conflicts:filtered
      if(reviewing&&filters.order==='oldest')rows.sort((a,b)=>String(a.updated).localeCompare(String(b.updated)))
      return panels(reviewing?manageMenu():studioMenu(),box('kl-card',
        pageTitle(reviewing?'待我审核':mine?'我的贡献':'我的草稿',reviewing?'先核对适用范围、正文差异与操作风险，再决定是否发布。':
          mine?(hub?'显示本机推送的贡献。MR 合并并同步后生效。':'仅显示本机留有提交回执的提案。'):
            hub?'草稿保存在本机，提交后通过 CodeHub MR 审核。':'草稿保存在本机，提交后由维护者决定是否发布。',
          mode==='drafts'&&button('新建草稿',()=>start('write'),'primary','add')),
        box('kl-filter',localSearch(reviewing&&data.service?'查找专题、标题或提交人':undefined),
          reviewing&&inputSelect('队列顺序',filters.order||'',[['','最新优先'],['oldest','最早优先']],order=>nav.filter({order})),
          (reviewing||mine)&&(filters.conflict||conflicts.length>0)?button(filters.conflict?'查看全部 '+filtered.length+' 条':'待合并 '+conflicts.length+' 条',
            ()=>nav.filter({conflict:filters.conflict?'':'1'}),'link'):tag(rows.length+' 条')),
        rows.length?paged(rows,submissions):empty(filters.query||filters.conflict?'没有匹配结果':reviewing?'暂无待审提案':mine?'暂无提交记录':'还没有草稿',
          reviewing||reader?'':'可在工作台新建或导入资料。')))
    }
    function capacity({bytes,limit,maxLimit}){
      limit=maxLimit??limit
      const percent=Math.floor(1000*bytes/limit)/10
      const size=bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(1)+' KiB':(bytes/1048576).toFixed(2)+' MiB'
      const near=bytes>=limit*.85
      return box('kl-card kl-capacity',
        listHead('本机目录索引',h('span',{title:formatCount(bytes)+' 字节'},size+' / '+limit/1048576+' MiB · '+percent+'%')),
        h('progress',{'aria-label':'本机目录索引占用',value:bytes,max:limit}),
        h('p',null,formatCount(topics.length)+' 个专题，'+formatCount(active.length)+' 篇可用指南。历史版本和停用记录也占用索引，正文和操作文件另存。'),
        near&&note('目录接近单文件上限，后续发布与同步可能失败。请联系维护人员安排扩容，保留历史版本。',true))
    }
    function reviewChanges(before,after){
      const changes=compareArticle(before,after,knowledgeSections)
      return box('kl-diff',
        listHead('本次改动',tag(changes.length+' 项')),
        changes.length?changes.map(({title,line,old,next})=>
          h('details',{key:title,open:changes.length===1&&old.length+next.length<=5},
            h('summary',null,h('strong',null,title),h('small',null,'从第 '+line+' 行起 · 原 '+old.length+' 行，现 '+next.length+' 行')),
            old.length>0&&h('pre',{className:'old'},h('b',null,'原文'),old.join('\n')),
            next.length>0&&h('pre',{className:'new'},h('b',null,'提议'),next.join('\n')))):
          h('p',null,'内容与当前版本相同。'))
    }
    function decideMR(mr,decision){
      const reject=decision==='reject',merge=decision==='merge'
      const label=reject?'退回':merge?'合并':'批准'
      setReason('')
      setDialog({title:label+' MR !'+mr.iid+'？',body:mr.title+' · '+mr.sha.slice(0,12)+'。'+
        (merge?'将合并到 '+hub.branch+' 并同步团队知识库。':reject?'退回意见会提交到 CodeHub。':'批准后仍需合并。'),
        confirm:'确认'+label,danger:reject,mrFeedback:reject,action:reason=>run('正在'+label+' MR',async()=>{
          const result=await request('codehub-review',{iid:mr.iid,sha:mr.sha,decision,reason:reason.trim()})
          setReviewVersion(n=>n+1)
          if(result.state==='merged'){
            setBusy('MR 已合并，正在同步知识库。')
            goAfter('/manage','')
            try{
              const synced=await request('codehub-sync',{})
              await reload()
              setNotice(synced.warning?'MR 已合并，请重新同步。':'MR 已合并，知识库已同步。')
            }catch(e){throw Error('MR 已合并，知识库同步失败。'+e.message)}
          }else if(merge)goAfter('/manage','已提交合并请求，等待 CodeHub 完成合并。')
          else goAfter('/manage',reject?'已提交退回意见。':'MR 已批准，尚未合并。')
        })})
    }
    function manageView(){
      if(!isAdmin)return missing()
      if(hub&&['manage','review'].includes(mode))return panels(manageMenu(),
        h(Review,{key:path+'/'+reviewVersion,hub,iid:mode==='review'?arg:null,visible,go,decide:decideMR,blocked}))
      if(hub&&mode==='sources')return panels(manageMenu(),box('kl-column',
        box('kl-card',pageTitle('知识源','在「设置 → 团队知识库」中调整连接。',button('同步目录',sync,'','refresh',{disabled:blocked})),
          hubMeta(),h(WebLink,{url:hub.webUrl||hub.derivedWebUrl,label:'打开仓库'})),data.usage&&capacity(data.usage)))
      if(mode==='manage')return itemsView()
      if(mode==='sources')return panels(manageMenu(),box('kl-column',
        box('kl-card',
          pageTitle('知识源','共享目录由 Desktop 宿主配置。',button('同步目录',sync,'','refresh',{disabled:blocked})),
          meta([['知识源类型',data.local?'本机个人库':'团队共享目录'],['当前身份',labels[data.role]],['同步状态',offline?'正在使用缓存':data.local?'本地可用':'已连接'],
            ['上次同步',stamp(data.synced)],['目录序号',data.sequence],['已发布版本',data.releases.length],['已停用版本',data.revoked.length]]),
          note('正文和操作按需下载。原始资料、对照记录、草稿和学习会话留在专家本机。')),
        data.usage&&capacity(data.usage)))
      if(mode==='releases'){
        const match=byWords(filters.query)
        const rows=[...data.releases].reverse().filter(r=>match(r)&&(!filters.status||(filters.status==='revoked'?retired(r):!retired(r)&&r.digest===latestOf(r)?.digest)))
        return panels(manageMenu(),box('kl-card',pageTitle('发布记录','按发布时间查看每条指南的独立版本。'),
          box('kl-filter',localSearch(),inputSelect('发布状态',filters.status||'',[['','全部版本'],['current','当前版'],['revoked','已停用']],value=>nav.filter({status:value}))),
          rows.length?paged(rows,part=>guideList(part,{all:true})):empty('没有匹配的版本')))
      }
      if(!proposal)return pendingBody()
      const r=proposal,latest=newer(r)
      const needsReviewer=data.service&&data.team?.separateReview&&(!r.submittedBy||r.submittedBy===data.member)
      function decide(decision){
        const accept=decision==='publish'
        setReason(!accept&&latest?conflictMessage(r,latest):'')
        setDialog({title:accept?'确认发布此版本？':'退回这条提案？',body:r.topic+' / '+r.title+' · '+scopeLabel(r),
          confirm:accept?'确认发布':'确认退回',danger:!accept,feedback:!accept,action:message=>run('处理提案中',async()=>{
            const result=await request('review',{proposalId:r.id,etag:r.etag,decision,...(!accept?{reason:message}:{})})
            await reload()
            goAfter(result?jump(result):'/manage',result?'已发布 '+result.title+' R'+result.revision:'提案已退回，原版保持不变。')
          })})
      }
      return box('kl-column',box('kl-card',pageTitle(r.title,r.topic+' · '+scopeLabel(r)+reviewAuthor(r)+' · '+stamp(r.updated),
        box('kl-actions',button('退回提案',()=>decide('reject'),'danger'),button('采纳并发布',()=>decide('publish'),'primary','check',{disabled:offline||!!latest||!!needsReviewer||!!data.checking||!!terminalDenied(r)||!!(r.base&&!doc&&!revoked)||!!(r.operation_digest&&!r.quality_digest)}))),
        conflictNote(r,latest),
        needsReviewer?note(r.submittedBy?'这是你提交的提案。按团队设置，需由另一位维护者发布。':'旧稿件缺少提交人，请退回后通过团队服务重新提交。',true):
          note('核对适用范围、操作目标、失败后的清理顺序和敏感信息。发布后团队成员能读取本版本。',!!r.operation_digest),
        r.base&&doc&&reviewChanges(doc,r),
        qualityView(r),
        r.operation_digest&&h('details',null,h('summary',null,'独立操作摘要'),h('code',null,r.operation_digest))),
        box('kl-compare'+(r.base?' pair':''),
          r.base&&box('kl-card',listHead(latest?'提案基于的版本':'当前版本',doc&&tag('R'+doc.revision)),
            revoked?note('原版已停用',true):doc?readBody({...doc,digest:null},filters.old,t=>nav.filter({old:t,next:t}),'before',r.body):readError?note(readError,true):pending('正在读取原版…')),
          box('kl-card',listHead(r.base?'建议修改为':'新增内容',tag('待审核','blue')),readBody(r,filters.next,t=>nav.filter({old:t,next:t}),'after',doc?.body))))
    }
    function qualityView(r,history=false){
      const q=r.quality
      if(!q)return r.operation_digest?note('缺少独立验证报告，仅供阅读。请重新精准学习。',true):null
      const approved=q.approved===true&&(history||r.operation_digest&&r.quality_digest)
      return box('kl-quality',
        tag(approved?'离线对照通过':'仅供阅读',approved?'green':'red'),
        h('strong',null,String(q.summary||'迁移质量报告')),
        q.migration&&box('kl-boundary',icon('workflow'),
          q.checks?.some(c=>c.name==='进程记录差分')?'仅限数据复演，不能连接网关。':q.migration.access==='replay-only'?'仅限隔离复演，禁止真机执行。':'尚未授予真机权限。每次执行都需要宿主核对目标和授权。',
          q.migration.effects==='unknown'?'外部工具的完整影响尚未确认。':''),
        q.proof&&box('kl-boundary',icon('workflow'),q.assurance==='os-process-attempt'?'已核对进程启动参数及输入。未运行真实设备命令。':q.assurance==='callback-handoff'?'已核对外部回调的完整入参。回调以后的执行过程无法确认。':'历史取证记录，未区分进程与回调。'),
        terminalDenied(r)&&note('本机要求进程交接凭据。当前操作只能阅读，不能发布或导出。',true),
        Array.isArray(q.checks)&&q.checks.length>0&&box('kl-checkGroups',...groupChecks(q.checks).map(([title,rows])=>
          h('details',{key:title,open:rows.some(c=>c.passed!==c.total)||q.checks.length<7},
            h('summary',null,title+' · '+rows.filter(c=>c.total===c.passed).length+'/'+rows.length+' 项通过'),
            box('kl-checks',...rows.map((c,i)=>h('span',{key:i,className:c.passed===c.total?'':'kl-warnText'},String(c.name)+' '+c.passed+'/'+c.total)))))),
        Array.isArray(q.gaps)&&q.gaps.length>0&&h('p',{className:'kl-warnText'},'覆盖缺口 · '+q.gaps.join('、')),
        h('p',null,approved?'请核对变量、下发目标和恢复顺序。':'阅读稿不能用于任务。请补齐缺口后重新学习。'))
    }
    function draftView(){
      if(!draft)return pendingBody()
      const r=draft,latest=newer(r)
      const destination=hub?'CodeHub 贡献分支':data.local?'本机个人库':'团队知识库'
      const submit=()=>setDialog({title:hub?'提交到 CodeHub？':data.local?'在本机提交审阅？':'提交团队审阅？',
        body:'标题、正文和适用范围将原样提交到'+destination+'。'+
          (data.local?'本机演练不会同步给团队。':'请确认账号、密码、令牌和 IP 等信息可与团队共享。真机核验引用时，所选 Agent 将收到指南原文。')+
          (r.operation_digest||r.quality_digest?'操作附件和质量报告仍需通过检查。':'')+
          (hub?(hub.apiUrl?'系统会尝试创建 MR。':'推送后请在 CodeHub 网页创建 MR。'):''),
        confirm:'确认提交',
        action:()=>run('提交中',async()=>{
          const key=await request('submit',{draftId:r.id,etag:r.etag})
          await reload()
          if(hub)goAfter('/contributions','已推送贡献分支，请查看 MR 状态。合并并同步后生效。')
          else goAfter(isAdmin?route('review',key):'/contributions','已提交审核，尚未发布。')
        })})
      return panels(studioMenu(),box('kl-card kl-paper',
        pageTitle(r.title,r.topic+' · '+scopeLabel(r)+' · 仅自己可见',box('kl-actions',
          button('编辑草稿',()=>start('write',r),'','edit'),!reader&&button('提交审阅',submit,'primary',null,{disabled:offline||!!latest}))),
        conflictNote(r,latest,true),
        qualityView(r),
        readBody(r,filters.tab,t=>nav.filter({tab:t}))))
    }
    const patchForm=patch=>{edit({...form,...patch});setDirty(true)}
    const field=(name,label,placeholder,maxLength=100)=>h('label',{className:'kl-field'},label,h('input',{
      value:form[name],placeholder,maxLength,disabled:blocked||!!form.base&&name!=='title',onChange:e=>patchForm({[name]:e.target.value})}))
    const chooseInputs=()=>run('选择资料',async()=>{
      if(!window.dshDesktopDirectoryPicker?.precision)throw new Error('请在配套的 Desktop 中选择工程')
      const next=await window.dshDesktopDirectoryPicker.precision()
      if(next){setPicked(next);setDirty(true);setTrace([])}
    })
    async function fetchModels(p){
      resetModels()
      if(!p)return
      chooseProvider(p)
      const controller=new AbortController()
      modelQuery.current=controller
      setModelStatus('loading')
      try{
        const list=await requestAgentModels({providerId:p,cwd,signal:controller.signal})
        if(controller.signal.aborted)return
        if(list.provider_id!==p)throw new Error('返回的模型与所选 Agent 不一致，请重新读取。')
        const selected=list.models?.find(item=>item.id===list.current_model)??list.models?.[0]
        if(!selected?.id)throw new Error('Agent 未返回可用模型，请检查配置。')
        if(!list.catalog_id)throw new Error('模型目录缺少标识，请重新读取。')
        setModels(list);chooseModel(selected.id);setModelStatus('ready')
      }catch(error){
        if(!controller.signal.aborted){setModelStatus('error');setModelFault(error.message||'模型读取失败')}
      }
    }
    function loadFiles(event){
      const files=Array.from(event.target.files)
      event.target.value=''
      if(!files.length)return
      run('读取资料',async()=>{
        const manual=mode==='write'
        if(files.reduce((n,f)=>n+f.size,0)>(manual?80000:640000))throw new Error('请分批选择较小的文本资料')
        const text=(await Promise.all(files.map(async f=>{
          if(manual)return f.text()
          try{return '## '+f.name+'\n'+new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())}
          catch{throw new Error('普通学习需使用 UTF-8 文本。工程资料可从精准学习入口选择。')}
        }))).join('\n\n')
        if(text.includes('\0')||text.length>(manual?20000:160000))throw new Error('资料过长或包含非文本数据')
        if(manual)patchForm({body:text})
        else {setSource(text);setDirty(true)}
      })
    }
    function submitEditor(){
      run(mode==='write'?'保存中':'学习中',async()=>{
        let result,message
        if(mode==='write'){
          result=await request('save',form)
          message='已保存到我的草稿，其他成员不可见。'
        }else{
          learning.current=new AbortController()
          const {signal}=learning.current
          if(mode==='learn'){
            result=await request('learn',{...form,source,cwd,provider_id:provider,agent_model:model,catalog_id:models.catalog_id},signal)
            signal.throwIfAborted()
            setBusy('正在更新草稿目录')
            message='已生成本地草稿。请核对来源、适用条件和敏感信息。'
          }else{
            setTrace([]);setTraceStale(false)
            let retry=false
            try{result=await request('precision',{...form,ticket:picked.ticket,
              capabilities:extraGoals.map(title=>({title}))},signal)}
            catch(error){retry=error.retrySelection===true;throw error}
            finally{if(!retry){setPicked(null);setPhase(1)}}
            signal.throwIfAborted()
            setBusy('正在更新草稿目录')
            if(result.items){
              setResults(result.items)
              setDirty(false)
              await reload()
              return
            }
            message='OpenCode '+result.rounds+' 轮 · 阅读 '+result.read+' 个文件 · '+result.calls+' 条请求 · '+
              (result.executable?result.compared+' 组原脚本对照一致，未验证真实设备。':'未通过独立对照，仅生成阅读稿。')
          }
        }
        await reload()
        goAfter(selectDraft(result),message)
      })
    }
    function precisionView(action){
      const ready=form.title.trim()&&form.topic.trim()
      const working=busy==='学习中'||busy==='正在停止学习'
      const steps=['目标与范围','本机资料','确认学习']
      const jumpPhase=n=>{setPhase(n);if(nav.scroller.current)nav.scroller.current.scrollTop=0}
      const compare=picked?.trustedComparison&&!picked?.validation
      const stage=trace.reduce((level,message)=>/^OpenCode 第/.test(message)?0:Math.max(level,progressStep(message)),0)
      const phases=['读取工程与封装','捕获实际调用','核对回显与恢复','独立复核','检查错误变体']
      const selected=picked&&meta([['工程',picked.project],['用例目录',picked.scripts],['Topo',picked.topo],
        ['对照方式',picked.validation?'历史对照 · '+picked.validation:compare?'执行可信原脚本':'仅生成阅读稿']])
      const safety='工程原文、Topo 和诊断会交给所选模型。请确认使用有权读取资料的内网模型。'
      if(results.length&&!working)return box('kl-card kl-editor',
        pageTitle('分项学习结果',results.filter(row=>row.executable).length+' / '+results.length+' 项通过原工程对照，未验证真实设备。'),
        ...results.map(row=>listHead(row.title,row.id?
          link(row.executable?'查看操作草稿':'查看阅读稿',selectDraft(row)):
          tag(row.status==='blocked'?'已拦截':'学习失败'))),
        note('每项单独审核。没有生成草稿的项目可到学习任务中查看本机诊断。'),
        box('kl-end',button('返回',back),button('新建学习',()=>start('precision'),'primary')))
      if(working)return box('kl-column kl-precision',
        box('kl-card kl-learning',wait('working','wave'),
          pageTitle(form.title,[form.topic,data.precisionModel].filter(Boolean).join(' · '),tag(busy,'blue')),
          h('ol',{className:'kl-progress'},...phases.map((name,i)=>h('li',{key:name,'aria-current':!traceStale&&trace.length>0&&stage===i?'step':undefined},name))),
          h('div',{role:'status',className:'kl-activeStep kl-wait-line'},
            wait(busy==='正在停止学习'?'stopping':traceStale?'queued':trace.length?'working':'thinking','model'),
            traceStale?'活动更新失败，正在重试。下方为上次读取的记录。':trace.length?phases[stage]+' · '+trace.at(-1):'正在等待第一条活动')),
        box('kl-card',listHead('本机活动',tag('最近 8 条')),trace.length?box('kl-trace',...trace.slice(-8).map(line=>h('code',null,line))):h('p',null,'等待 OpenCode 返回第一条记录。')))
      return box('kl-precision',
        box('kl-card kl-editor',
          pageTitle('精准学习',form.topic||'从自动化工程学习一项操作'),
          h('ol',{className:'kl-steps','aria-label':'精准学习步骤'},...steps.map((s,n)=>
            h('li',{key:s},button([h('b',null,n+1),s],()=>jumpPhase(n),'plain',null,{
              'aria-current':n===phase?'step':undefined,disabled:blocked||(n>0&&!ready)||(n===2&&!picked)})))),
          h('section',{className:'kl-stepBody',key:phase},
            phase===0&&h(React.Fragment,null,
              listHead('要学哪项操作？'),
              box('kl-grid',inputSelect('所属空间',form.category,spaces.map(k=>[k,k]),category=>patchForm({category}),blocked),
                field('topic','专题','填写特性或工具名称',64),field('title','操作名称','写清希望复用的操作')),
              field('intent','业务意图（选填）','例如，临时创建一个资源，读取状态并在结束后释放',320),
              h('details',null,h('summary',null,'同时学习其他独立操作'),
                h('label',{className:'kl-field'},'每行一个操作，最多再加 7 项。每项独立运行和审核，入口提示仅用于主操作。',
                  h('textarea',{rows:3,maxLength:707,placeholder:'例如，查询资源状态',value:form.extraGoals||'',
                    disabled:blocked,onChange:e=>patchForm({extraGoals:e.target.value})}))),
              h('details',null,h('summary',null,'限定型号与固件版本'),box('kl-grid',field('model','适用型号','不限型号',80),field('version','固件版本','不限版本',48)))),
            phase===1&&h(React.Fragment,null,
              listHead('本机资料',picked&&button('重新选择',chooseInputs,'','folders',{disabled:blocked})),
              picked?selected:box('kl-local',badge('folders',0),h('strong',null,'选择自动化工程和对应的拓扑'),
                h('p',null,'依次选择工程根目录、用例目录和 Topo。部署形态从 Topo 读取。'),
                button('选择工程与 Topo',chooseInputs,'primary','folders',{disabled:blocked})),
              h('details',null,h('summary',null,'高级选项 · 存在多个入口时指定'),
                box('kl-grid',field('entry','用例入口','模块.类.方法',200),field('boundary','发送边界','默认由宿主取证',200)))),
            phase===2&&h(React.Fragment,null,
              listHead('核对学习范围',tag(compare?'独立对照':'仅生成阅读稿',compare?'blue':'')),
              meta([['所属空间',form.category],['专题',form.topic],['操作名称',form.title],
                ['适用范围',[form.model||'不限型号',form.version||'不限版本'].join(' · ')],
                ...extraGoals.map((name,i)=>['独立操作 '+(i+1),name]),
                ...(form.intent?[['业务意图',form.intent]]:[])]),
              box('kl-rule'),selected,
              note(compare?'将在隔离环境中运行授权的原脚本。证据不足时拦截发布。':'没有可信的原脚本对照时，无法导出独立操作。'))),
          box('kl-end',button(phase?'上一步':'返回',phase?()=>jumpPhase(phase-1):back,'',null,{disabled:blocked}),
            phase===2?action:button('下一步',()=>jumpPhase(phase+1),'primary',null,{disabled:blocked||!ready||(phase===1&&!picked)}))),
        h('aside',{className:'kl-card kl-context'},
          listHead('本次学习'),h('strong',null,'OpenCode'),h('p',null,data.precisionModel||'本机默认模型'),
          box('kl-rule'),h('h3',null,'资料范围'),h('p',null,safety),
          box('kl-rule'),h('h3',null,'对照方式'),h('p',null,'不限制工程文件类型。要生成独立操作，请跳过历史记录并授权运行可信原脚本。'),
          trace.length>0&&h('details',null,h('summary',null,'上次活动'),box('kl-files',...trace.map(line=>h('code',null,line))))))
    }
    function editorView(){
      const precise=mode==='precision',manual=mode==='write'
      const label=precise?'精准学习':!manual?'从资料学习':form.id?'编辑草稿':form.base?'提出修订':'新建草稿'
      if(!arg||![form.articleId,form.id,form.base].includes(arg)){
        const existing=data.drafts.find(d=>d.id===arg)
        return panels(null,empty('上次编辑已结束','未保存的正文不会写入导航记录。',existing?
          button('重新编辑',()=>existing.summaryOnly?go(selectDraft(existing)):start('write',existing)):release(arg)?link('回到原文',route('guide',arg)):button('重新开始',()=>start(mode))))
      }
      const disabled=blocked||!form.topic.trim()||!form.title.trim()||(precise?!picked:manual?!form.body.trim():!source.trim()||!model)
      const action=button(manual?'保存草稿':precise?'开始精准学习':'开始学习',submitEditor,'primary',manual?'check':'expert',{disabled})
      if(precise)return precisionView(action)
      return box('kl-card kl-editor',
          pageTitle(label,form.base?'此修订将沿用原条目的适用范围。':'草稿保存在本机。提交审阅时会保留标题、正文和适用范围的原文。'),
          h('h2',null,'归档位置'),
          box('kl-grid',
            inputSelect('所属空间',form.category,spaces.map(k=>[k,k]),v=>patchForm({category:v}),blocked),
            field('topic','专题','例如 Xnet',64),
            field('title','指南标题','例如 交换机配置'),
            inputSelect('部署形态',form.deployment,[['','通用'],['集中式','集中式'],['分布式','分布式']],v=>patchForm({deployment:v}),blocked||!!form.base)),
          h('details',{className:'kl-limits'},
            h('summary',null,'适用型号与固件版本',h('span',null,[form.model||'不限型号',form.version||'不限版本'].join(' · '))),
            box('kl-grid',field('model','适用型号（选填）','不限型号',80),field('version','固件版本（选填）','不限版本',48))),
            h(React.Fragment,null,box('kl-rule'),
              listHead(manual?'知识正文':'学习材料',manual&&button(preview?'继续编辑':'预览正文',()=>setPreview(!preview),'','book')),
              manual&&preview?renderKnowledge(h,form.body):
                h('textarea',{'aria-label':manual?'知识正文':'本次学习材料',value:manual?form.body:source,disabled:blocked,
                  maxLength:manual?20000:160000,placeholder:manual?'支持 Markdown 标题、表格、列表与代码块。':'粘贴脚本、工具手册或操作说明原文。',
                  onChange:e=>{if(manual)patchForm({body:e.target.value});else{setSource(e.target.value);setDirty(true)}}}),
              h('label',{className:'kl-file'},manual?'导入 Markdown':'选择文本资料',
                h('input',{type:'file',multiple:!manual,disabled:blocked,onChange:loadFiles,accept:manual?'.md,.txt':undefined})),
              !manual&&box('kl-grid',inputSelect('学习 Agent',provider,[['',data.providers.length?'选择 Agent':'暂无可用 Agent'],...data.providers.map(p=>[p.id,p.label||p.id])],fetchModels,blocked),
                inputSelect('模型',model,models?.models?.map(m=>[m.id,m.label||m.id])||[['',modelStatus==='loading'?'正在读取模型…':provider?'模型不可用':'请先选择 Agent']],chooseModel,!models||blocked)),
              !manual&&provider&&h('div',{className:'kl-learning kl-wait-line',role:'status'},
                (modelStatus==='loading'||busy==='学习中')&&wait('thinking','field'),
                wait(busy==='学习中'?'thinking':busy==='正在停止学习'?'stopping':modelStatus==='loading'?'working':models?'success':'error','model'),
                h('strong',null,busy==='学习中'?'正在学习资料 · '+model:busy==='正在停止学习'?busy:modelStatus==='loading'?'正在读取模型目录':models?'已选择 '+model:modelFault),
                button('刷新模型',()=>fetchModels(provider),'plain','refresh',{disabled:blocked||modelStatus==='loading'})),
              !manual&&note('UTF-8 文本不限文件后缀。所选模型会看到资料原文，请确认它是有权读取资料的内网模型。',true)),
          box('kl-end',button(dirty?'放弃本次编辑':'返回',back,'',null,{disabled:blocked}),action))
    }
    const crumbs=[]
    const crumb=(name,to)=>crumbs.push([name,to])
    const displayTopic=currentTopic
    if(zone==='space'){
      crumb('知识空间','/space')
      if(mode==='search')crumb('搜索结果')
      if(mode==='recent'||mode==='favorites')crumb(mode==='recent'?'最近浏览':'我的收藏')
      if(mode==='space'&&arg)crumb(arg)
      if(displayTopic){
        crumb(displayTopic.category,categoryPath(displayTopic.category))
        crumb(displayTopic.topic,displayTopic.key)
        const group=published?groupOf(published):shape
        if(group)crumb(group,topicPath(displayTopic,group))
        if(published)crumb(published.title)
      }
    }
    if(zone==='studio'){
      crumb(studioName,'/studio')
      if(mode==='draft'||mode==='drafts')crumb('我的草稿','/drafts')
      if(mode==='tasks'||mode==='task')crumb('学习任务','/tasks')
      if(mode==='draft'&&draft)crumb(draft.title)
      if(mode==='task')crumb('任务详情')
      if(mode==='contributions')crumb('我的贡献')
      if(editable)crumb(mode==='precision'?'精准学习':mode==='learn'?'从资料学习':form.id?'编辑草稿':form.base?'提出修订':'新建草稿')
    }
    if(zone==='manage'){
      crumb('知识管理','/manage')
      crumb(({manage:'待我审核',review:hub?'MR 变更':'提案对比',releases:'发布记录',sources:'知识源'})[mode])
    }
    function renderPage(){
      if(!data.role)return failure?empty('无法加载知识库','',button('重试',sync)):
        box('kl-card',pending('正在从本机读取目录…'),wait('working','skeleton'))
      if(station&&['tasks','task','precision','learn'].includes(mode))return studioView()
      if(zone==='manage')return manageView()
      if(editable)return editorView()
      if(mode==='home')return homeView()
      if(mode==='studio')return studioView()
      if(mode==='tasks'||mode==='task')return tasksView()
      if(mode==='guide')return guideView(published)
      if(mode==='draft')return draftView()
      if(mode==='drafts'||mode==='contributions')return itemsView()
      if(mode==='topics')return topicView(displayTopic)
      return browse()
    }
    const topLinks=[['home','知识首页','home'],['space','知识空间','layers'],['studio',studioName,'expert']]
    if(isAdmin)topLinks.push(['manage','知识管理','review'])
    const modalRef=React.useRef()
    React.useEffect(()=>{
      if(!dialog)return
      const node=modalRef.current
      if(node&&!node.open)node.showModal?.()
      return ()=>node?.close?.()
    },[dialog])
    const historyControls=box('kl-history',
      tiny('返回上页','left',back,{disabled:blocked||(!nav.back&&mode==='home')}),
      tiny('前进','next',()=>leave(()=>nav.move(1)),{disabled:!nav.forward||blocked}))
    const parents=crumbs.slice(0,-1)
    const trail=parents.length>0&&box('kl-trail',historyControls,
      h('nav',{'aria-label':'上级页面',className:'kl-crumbs'},...parents.map(([name,to],i)=>
        h('span',{key:i},i>0&&icon('next',13),link(name,to)))),
      published&&button('专题目录',()=>showPanel('tree','专题目录'),'plain tree-toggle','list'))
    return h('section',{className:'kl','data-testid':'knowledge-workspace','data-route':path,'data-view':mode,'aria-label':'团队知识库'},
      h('style',null,libraryStyle+studioStyle),
      box('kl-nav',
        h('nav',{'aria-label':'知识库分区'},...topLinks.map(([id,name,sym])=>link(name,'/'+id,'nav',sym,{'aria-current':zone===id?'page':undefined}))),
        box('kl-actions kl-sync',
          !trail&&(nav.back||nav.forward)&&historyControls,
          mode!=='home'&&mode!=='search'&&tiny('搜索知识库','search',()=>go('/search')),
          data.role&&h('span',{className:'kl-synced'+(warning?' warning':''),title:warning||(hub?'CodeHub 上次同步 '+stamp(syncTime)+' · ':'')+'目录上次核对 '+stamp(data.synced)},
            !busy&&(checking||data.checking?wait('working'):hub&&!syncTime&&!offline&&wait(hub.intervalMinutes?'queued':'idle')),
            offline?'离线缓存':data.checking?'核对更新中':syncTime?h(React.Fragment,null,'已同步',h('time',null,stamp(syncTime))):
              hub&&!hub.intervalMinutes?'需手动同步':'等待首次同步'),
          h('button',{className:'kl-role',type:'button','aria-label':identity+' · 知识库连接信息',title:'查看知识库连接信息',onClick:()=>showPanel('connection','知识库连接信息')},
            icon(hub?'branch':'person',16),h('span',null,identity)),
          tiny('同步','refresh',sync,{title:'同步 · 上次同步 '+stamp(syncTime),disabled:blocked}))),
      (failure||warning||busy||notice)&&box('kl-toast'+(failure||warning?' error':''),
        h('span',{role:failure||warning?'alert':'status'},
          wait(failure?'error':busy==='正在停止学习'?'stopping':busy==='学习中'?'thinking':busy?'working':warning?'error':'success'),
          failure||busy||warning||notice),
        busy==='学习中'?button('停止学习',()=>{if(learning.current){setBusy('正在停止学习');learning.current.abort()}}):!busy&&warning&&!failure?button('重新同步',sync):!busy&&tiny('关闭消息','close',()=>{setNotice('');setFailure('')})),
      box('kl-wrapper',h('div',{className:'kl-scroll',ref:nav.scroller},box('kl-page',trail,renderPage()))),
      dialog&&h('dialog',{className:'kl-dialog',ref:modalRef,'aria-labelledby':'kl-confirm',onCancel:()=>setDialog(null)},
        box('kl-head',h('h2',{id:'kl-confirm'},dialog.title),dialog.panel&&tiny('关闭','close',()=>setDialog(null))),
        dialog.panel==='connection'?connectionPanel():dialog.panel?guidePanel(published):h('p',null,dialog.body),
        dialog.feedback&&h('label',{className:'kl-field'},'退回原因（选填）',h('textarea',{value:reason,maxLength:240,placeholder:'告诉贡献者需要补充什么。请勿填写账号、设备地址等敏感信息。',onChange:e=>setReason(e.target.value)})),
        dialog.mrFeedback&&h('label',{className:'kl-field'},'退回意见',h('textarea',{value:reason,maxLength:240,placeholder:'请说明需要修改的内容。',onChange:e=>setReason(e.target.value)})),
        dialog.needReason&&h('label',{className:'kl-field'},'停用原因',h('textarea',{value:reason,maxLength:160,onChange:e=>setReason(e.target.value)})),
        !dialog.panel&&box('kl-end',button('取消',()=>setDialog(null)),button(dialog.confirm,()=>dialog.action(reason),dialog.danger?'danger':'primary',null,{disabled:(dialog.needReason||dialog.mrFeedback)&&!reason.trim()}))))
  }
}
