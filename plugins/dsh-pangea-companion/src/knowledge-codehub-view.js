import { pageSlice, route } from './knowledge-navigation.js'

const defaults = {url:'',branch:'master',directory:'knowledge',webUrl:'',apiUrl:'',project:'',intervalMinutes:15}
const sourceKey = value => value?.enabled && JSON.stringify([value.url,value.branch,value.directory,value.apiUrl,value.project])
let generation = 0
const listeners = new Set()
// Hidden Desktop tabs may keep their React state. Do not reuse cursors, drafts
// or open review dialogs across a switch to another repository.
export const sourceGeneration = () => generation
export function subscribeSource(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function configured(before,after) {
  if(sourceKey(before)===sourceKey(after))return
  generation++
  for(const listener of listeners)listener()
}

const settingsStyle = `
.kb-settings {display:grid;gap:18px;font-size:14px;overflow-wrap:anywhere}
.kb-settings .panel {padding:clamp(16px,2vw,24px);display:grid;gap:16px;min-width:0}
.kb-settings .settings-section-head {margin-bottom:0;flex-wrap:wrap}
.kb-settings h2,.kb-settings h3,.kb-settings p {margin:0}
.kb-settings :is(p,small) {color:var(--muted);font-size:13px;line-height:1.65;font-weight:400}
.kb-settings .kb-grid {display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr))}
.kb-settings label {min-width:0;display:grid;align-content:start;gap:7px;font-weight:550}
.kb-settings input {display:block;width:100%;box-sizing:border-box;min-width:0;padding:9px 12px;border:1px solid var(--line);border-radius:9px;color:var(--text);background:var(--panel);font:400 14px/1.45 var(--pangea-font,system-ui)}
.kb-settings .kb-status,.kb-settings footer {display:flex;align-items:center;gap:10px 18px;flex-wrap:wrap}
.kb-settings .kb-status {padding:12px 16px;background:var(--pangea-blue-soft,#eff6ff);border-radius:10px}
.kb-settings .kb-status strong {font-weight:600}
.kb-settings footer,.kb-settings details {padding-top:16px;border-top:1px solid var(--pangea-hairline,#dbe4f0)}
.kb-settings footer {justify-content:flex-end;position:sticky;bottom:0;background:var(--panel,#fff);padding:12px 0}
.kb-settings input,.kb-settings summary {scroll-margin-bottom:100px}
.kb-settings footer [role=alert] {flex:1 1 200px}
.kb-settings footer .btn:first-child:not(:only-child) {margin-right:auto}
.kb-settings summary {cursor:pointer;font-weight:550}
.kb-settings details>*+* {margin-top:12px}
.kb-settings [role=alert] {color:var(--red,#af343e)}
.kb-settings [role=status] {color:var(--green,#13725e)}
`

function signalIcon(h,mode){
  return h('pangea-wait',{mode,kind:'inline','aria-hidden':'true'})
}

export function createCodeHubSettings(React,request,stamp) {
  const h=React.createElement
  return function KnowledgeSettings({visible=true}) {
    const [saved,setSaved]=React.useState(null)
    const [form,setForm]=React.useState(defaults)
    const [busy,setBusy]=React.useState('')
    const [reading,setReading]=React.useState(false)
    const [error,setError]=React.useState('')
    const [notice,setNotice]=React.useState('')
    const [retry,setRetry]=React.useState(0)
    const edited=React.useRef(false)
    const refresh=React.useRef(null)
    const accept=value=>{
      edited.current=false
      setSaved(value)
      setForm(Object.fromEntries(Object.entries(defaults).map(([k,fallback])=>[k,value[k]??fallback])))
    }
    React.useEffect(()=>{
      if(!visible||busy)return
      const controller=new AbortController()
      refresh.current=controller
      setReading(true)
      setError('');setNotice('')
      request('codehub-settings',{},controller.signal).then(value=>{
        if(controller.signal.aborted)return
        if(edited.current)setSaved(value)
        else accept(value)
      }).catch(e=>{if(!controller.signal.aborted)setError(e.message)})
        .finally(()=>{if(!controller.signal.aborted)setReading(false)})
      return ()=>controller.abort()
    },[visible,retry])
    const action=(label,onClick,primary=false,disabled=false)=>h('button',{type:'button',className:'btn'+(primary?' primary':''),
      onClick,disabled:!!busy||disabled},label)
    if(!saved)return h('section',{className:'panel kb-settings'},h('h3',null,'CodeHub 团队知识库'),
      error?h('p',{role:'alert'},error,action('重试',()=>setRetry(n=>n+1))):h('p',{role:'status'},signalIcon(h,'working'),'正在读取知识源…'))
    const field=(key,label,placeholder,hint='')=>{
      const number=key==='intervalMinutes'
      return h('label',null,label,h('input',{'aria-label':label,placeholder,value:form[key],disabled:!!busy,
        type:number?'number':'text',...(number?{min:0,max:1440,step:1}:{}),spellCheck:false,autoComplete:'off',
        onChange:e=>{edited.current=true;setForm({...form,[key]:e.target.value});setNotice('');setError('')}}),
        hint&&h('small',null,hint))
    }
    async function update(kind) {
      if(busy)return
      refresh.current?.abort();setReading(false)
      setBusy(kind);setError('');setNotice('')
      try{
        if(kind==='sync'){
          const value=await request('codehub-sync',{})
          setSaved(value)
          if(!value.warning)setNotice('已同步当前知识源。')
          return
        }
        const enabled=kind==='save'
        const config=enabled?{enabled,...Object.fromEntries(Object.entries(form).map(([k,v])=>[k,String(v).trim()])),
          intervalMinutes:Number(form.intervalMinutes)}:{enabled}
        const value=await request('codehub-configure',{config})
        configured(saved,value)
        accept(value)
        if(!value.warning)setNotice(enabled?'已保存 CodeHub 配置。':'已恢复原知识源。')
      }catch(e){setError(e.message)}
      finally{setBusy('')}
    }
    const interval=Number(form.intervalMinutes)
    const complete=form.url.trim()&&form.intervalMinutes!==''&&Number.isInteger(interval)&&interval>=0&&interval<=1440
    return h('section',{className:'kb-settings','aria-label':'团队知识库设置'},
      h('style',null,settingsStyle),
      h('div',{className:'settings-section-head'},h('div',null,
        h('h2',null,'CodeHub 团队知识库'),
        h('p',null,'复用本机 Git 和 SSH 配置。贡献内容通过合并请求（MR）进入团队分支。')),
        saved.enabled&&action(busy==='sync'?'同步中…':'立即同步',()=>update('sync'))),
      h('div',{className:'panel'},
        h('div',{className:'kb-status'},
          h('strong',null,
            signalIcon(h,busy||reading?'working':saved.warning?'error':!saved.enabled?'idle':saved.lastSync?'success':'queued'),
            busy==='save'?'正在保存并同步':busy==='sync'?'正在获取变更':busy==='disable'?'正在恢复':reading?'正在读取知识源…':
              !saved.enabled?'未启用 CodeHub':saved.warning?'同步异常':saved.lastSync?'已同步':'等待首次同步'),
          saved.enabled?h(React.Fragment,null,
            h('span',null,saved.branch+' · '+saved.directory),
            saved.commit&&h('code',{title:saved.commit},saved.commit.slice(0,12)),
            h('small',null,'上次同步 '+stamp(saved.lastSync)),
            h('small',null,saved.intervalMinutes?'每 '+saved.intervalMinutes+' 分钟自动同步':'手动同步'),
            saved.lastSync&&Number.isInteger(saved.changed)&&h('small',null,'本次变更 '+saved.changed+' 项')):
            h('small',null,'当前沿用原知识源。')),
        !error&&saved.warning&&h('p',{role:'alert'},saved.warning),
        field('url','Git 仓库地址','git@codehub.example.com:team/knowledge.git','SSH 和 HTTPS 克隆地址可带普通用户名。密码或令牌请交给本机 Git 凭据管理器。'),
        h('div',{className:'kb-grid'},
          field('branch','团队分支','master'),
          field('directory','知识目录','knowledge','相对于仓库根目录。'),
          field('intervalMinutes','自动同步间隔（分钟）','15','可填 0 至 1440，0 表示仅手动同步。')),
        field('webUrl','项目网页地址（选填）','https://codehub.example.com/team/knowledge','留空时从仓库地址推导，用于打开 MR 页面。'),
        h('details',{open:!!saved.apiUrl||undefined},
          h('summary',null,'在 PANGEA 内审核 MR（选填）'),
          h('p',null,'不填 API 地址时，在 CodeHub 网页创建和审核 MR。启用后从环境变量 PANGEA_CODEHUB_TOKEN 读取令牌，权限由仓库决定。'),
          h('div',{className:'kb-grid'},
            field('apiUrl','MR API 地址','https://codehub.example.com/api/v4','GitLab 兼容接口使用 /api/v4，CodeArts 使用 /v4。'),
            field('project','项目路径或仓库 ID','team/knowledge','CodeArts 请填数字仓库 ID。'))),
        h('p',null,'切换知识源前请保存正在编辑的草稿。切回原知识源后可继续查看已保存的草稿。'),
        h('footer',null,(saved.enabled||saved.warning)&&action('恢复原知识源',()=>update('disable')),
          error&&h('p',{role:'alert'},error),
          notice&&h('p',{role:'status'},notice),
          busy&&h('small',{role:'status'},busy==='save'?'正在保存并同步…':busy==='disable'?'正在恢复…':'正在获取变更…'),
          action(saved.enabled?'保存并同步':'连接并同步',()=>update('save'),true,!complete))))
  }
}

export function webLink(value) {
  if(typeof value!=='string'||!/^https?:\/\/[^/\\]/i.test(value)||/[\x00-\x1f\x7f\\]/.test(value))return ''
  try{
    const url=new URL(value)
    return url.hostname&&!url.username&&!url.password?url.href:''
  }catch{return ''}
}

export function mergeStatus(mr) {
  return ({opened:mr.review==='approve'?'已批准，待合并':'待审核',merged:'已合并',closed:'已关闭',
    manual:'待网页创建 MR',error:'待重试'})[mr.state]||'待同步'
}

export function createCodeHubReview(React,{request,box,button,tag,note,empty,pageBar,pageTitle}) {
  const h=React.createElement
  function WebLink({url,label='在 CodeHub 打开'}) {
    const href=webLink(url)
    const [message,setMessage]=React.useState('')
    if(!href)return null
    async function open() {
      setMessage('')
      try{
        const desktop=window.__PANGEA_BUILD_LINK__
        if(desktop){
          if(await desktop.open(href)!=='opened')throw Error()
        }else window.open(href,'_blank','noopener,noreferrer')
      }catch{setMessage('无法打开浏览器，请复制链接。')}
    }
    async function copy(){
      try{await navigator.clipboard.writeText(href);setMessage('链接已复制')}
      catch{setMessage('请手动复制链接。')}
    }
    return box('kl-actions',button(label,open,'link','arrow',{title:href}),button('复制链接',copy,'link'),
      message&&h('small',{role:'status'},message),
      message&&message!=='链接已复制'&&h('code',null,href))
  }
  const status=mr=>tag(mergeStatus(mr),mr.state==='merged'?'green':mr.state==='error'?'red':mr.state==='closed'?'':'blue')
  function Diff({text}) {
    // Keep large diffs as one text node without truncating any changes.
    const parts=text.length<120000?text.split('\n'):null
    return h('pre',{className:'kl-mr-diff',tabIndex:0,'aria-label':'MR 变更内容'},
      parts&&parts.length<2000?parts.map((line,i)=>h('span',{key:i,className:
        /^(?:--- |\+\+\+ |@@)/.test(line)?'file':line[0]==='+'?'added':line[0]==='-'?'removed':''},
        line+(i<parts.length-1?'\n':''))):text)
  }
  function Contribution({row,hub,go,run,blocked,reload}) {
    const mr=row.mr
    return box('kl-mr-receipt',
      box('kl-rowTitle',box('kl-actions',mr.iid&&h('strong',null,'MR !'+mr.iid),row.unconfirmed?tag('待核对','red'):status(mr),
        mr.branch&&h('code',null,mr.branch+' → '+hub.branch)),
        box('kl-actions',
          mr.iid&&hub.apiUrl&&button('查看差异',()=>go(route('review',mr.iid))),
          (mr.state==='error'||(mr.state==='manual'&&hub.apiUrl))&&button('重试创建 MR',()=>run('正在重试',async()=>{
            await request('codehub-retry',{id:row.id})
            await reload()
          }),'',null,{disabled:blocked}),
          h(WebLink,{url:mr.url||hub.webUrl||hub.derivedWebUrl,label:mr.state==='manual'&&mr.url?'前往创建 MR':'在 CodeHub 打开'}))),
      mr.state==='merged'&&row.status!=='published'?note(h(React.Fragment,null,signalIcon(h,'queued'),'已合并，等待同步到本机目录。')):
        mr.state!=='merged'&&mr.warning&&note(mr.warning,true))
  }
  function Review({hub,iid,visible,go,decide,blocked}) {
    const [result,setResult]=React.useState(null)
    const [error,setError]=React.useState('')
    const [attempt,retry]=React.useState(0)
    const [query,search]=React.useState('')
    const [page,setPage]=React.useState(1)
    const refresh=()=>{setResult(null);setError('');retry(value=>value+1)}
    React.useEffect(()=>{
      if(!visible||!hub.apiUrl)return
      const controller=new AbortController()
      setResult(null);setError('')
      request(iid?'codehub-diff':'codehub-list',iid?{iid:Number(iid)}:{},controller.signal)
        .then(value=>{if(!controller.signal.aborted)setResult(value)})
        .catch(e=>{if(!controller.signal.aborted)setError(e.message)})
      return ()=>controller.abort()
    },[visible,iid,hub.apiUrl,attempt])
    const heading=pageTitle(iid?'MR !'+iid:'待我审核',hub.branch+' · '+hub.directory,
      box('kl-actions',iid&&button('返回列表',()=>go('/manage')),hub.apiUrl&&button('刷新',refresh,'','refresh',{disabled:blocked})))
    if(!hub.apiUrl)return box('kl-card',heading,
      note('当前通过 CodeHub 网页审核。合并到团队分支后，点击同步或等待自动同步。'),
      h(WebLink,{url:hub.webUrl||hub.derivedWebUrl,label:'打开 CodeHub 仓库'}))
    if(!result)return box('kl-card',heading,error?note(error,true):h('p',{role:'status'},signalIcon(h,'working'),iid?'正在读取差异…':'正在读取合并请求…'),
      h(WebLink,{url:hub.webUrl||hub.derivedWebUrl,label:'打开 CodeHub 仓库'}))
    if(!iid){
      const rows=result.filter(mr=>[mr.title,mr.branch,'!'+mr.iid].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
      const part=pageSlice(rows,page)
      return box('kl-card',heading,
        box('kl-filter',h('label',{className:'kl-search'},h('input',{type:'search','aria-label':'搜索 MR',value:query,
          placeholder:'搜索标题、分支或 MR 编号',onChange:e=>{search(e.target.value);setPage(1)}})),tag(rows.length+' 条')),
        rows.length?box('kl-list',...part.rows.map(mr=>button([box('kl-stack',h('strong',null,'!'+mr.iid+' · '+mr.title),
          h('small',null,[mr.author,mr.branch+' → '+hub.branch].filter(Boolean).join(' · '))),status(mr)],()=>go(route('review',mr.iid)),'flat'))):
          empty(query?'没有匹配的 MR':'暂无待审 MR'),
        pageBar(part,setPage,'bottom'),h(WebLink,{url:hub.webUrl||hub.derivedWebUrl,label:'打开 CodeHub 仓库'}))
    }
    const {mr,diff}=result
    const ready=mr.state==='opened'&&mr.sha&&String(mr.iid)===String(iid)
    return box('kl-column',box('kl-card',heading,
      box('kl-rowTitle',h('h2',null,mr.title),status(mr)),
      box('kl-rowTitle',h('code',null,mr.branch+' → '+hub.branch+' · '+(mr.sha||'').slice(0,12)),h(WebLink,{url:mr.url})),
      mr.warning&&note(mr.warning,true),
      diff?h(Diff,{text:diff}):note('未收到差异内容，请前往 CodeHub 核对。',true),
      ready&&box('kl-end',...['reject','approve','merge'].map((action,i)=>button(
        ['退回 MR','批准 MR','合并 MR'][i],()=>decide(mr,action),['danger','','primary'][i],null,
        {disabled:blocked||(action!=='reject'&&!diff)||(action==='approve'&&mr.review==='approve')})))))
  }
  return {WebLink,Contribution,Review}
}
