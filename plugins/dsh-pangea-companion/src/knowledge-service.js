// Single-writer intranet service. The repository is visible only to its
// administrator. The local Desktop API is deliberately not used as a server.
import {createServer} from 'node:https'
import {directoryTransport} from './knowledge-transport.js'
import {createHash,randomUUID} from 'node:crypto'
import {appendFile,lstat,mkdir,readFile,realpath} from 'node:fs/promises'
import {join,relative,isAbsolute,sep} from 'node:path'
import {TeamKnowledge,teamIdentity} from './team-knowledge.js'
import {connectionSettings,requestLimit,responseLimit,rpcPaths,validMember,validRole} from './knowledge-connection.js'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const permitted={
  reader:['catalog','object','rehearse'],
  contributor:['catalog','object','receipt','submit','rehearse'],
  maintainer:rpcPaths,
}
const writes=new Set(['review','revoke','submit'])
function check(value,description) {
  if(!value)throw Error(description)
}
export async function readMembers(file) {
  const stat=await lstat(file)
  check(stat.isFile()&&stat.size<=2*1024*1024,'成员配置不可用')
  const entries=JSON.parse(await readFile(file,'utf8'))
  check(Array.isArray(entries)&&entries.length<=10000,'成员配置格式错误')
  const members=new Map(),names=new Set()
  for(const {member,role,sha256} of entries) {
    check(validMember(member)&&validRole(role)&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256)&&
      !members.has(sha256)&&!names.has(member),'成员编号或证书重复，或角色和指纹格式无效')
    members.set(sha256,{member,role})
    names.add(member)
  }
  return members
}

function send(res,status,value,limit=4096) {
  if(res.destroyed||res.headersSent)return
  const bytes=Buffer.from(JSON.stringify(value))
  if(bytes.length>limit)return send(res,413,{error:'本次响应过大，请联系维护者处理积压'})
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':bytes.length,
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  res.end(bytes)
}
async function payload(req,action) {
  const length=Number(req.headers['content-length'])
  if(req.headers['content-type']!=='application/json'||!Number.isSafeInteger(length)||length<2||length>requestLimit(action))return null
  const parts=[]
  let bytes=0
  for await(const chunk of req) {
    bytes+=chunk.length
    if(bytes>length)return null
    parts.push(chunk)
  }
  try{
    const data=JSON.parse(Buffer.concat(parts).toString('utf8'))
    if(data?.params&&typeof data.params==='object'&&!Array.isArray(data.params))return data
  }catch{}
  return null
}

// A batch only signals which receipts need a full, verifiable read. Missing,
// damaged and someone else's receipts are indistinguishable to the caller.
async function receiptChanges(hub,member,items,signal) {
  check(Array.isArray(items)&&items.length>0&&items.length<=64,'每次可核对一至六十四份回执')
  const changed=[],unknown=[]
  for(const [at,item] of items.entries()){
    signal?.throwIfAborted()
    check(typeof item?.id==='string'&&typeof item.etag==='string','回执格式无效')
    const doc=await hub.memberReceipt(member,item).catch(()=>null)
    if(!doc)unknown.push(at)
    else if(doc.status==='rejected')changed.push(at)
  }
  return {changed,unknown}
}

function catalogue(hub,team) {
  // Each distinct generation has a digest. Deltas are served only for known
  // prefixes since the last service start, after verifying the durable tip.
  const history=new Map()
  let last,stamp,inFlight
  async function load() {
    const current=await hub.sync()
    if(last!==current) {
      stamp=hash(JSON.stringify(current))
      last=current
      history.set(stamp,[current.releases.length,current.revoked.length])
      if(history.size>64)history.delete(history.keys().next().value)
    }
    return {index:current,stamp}
  }
  const read=async(previous,summary=false)=>{
    // Collapse an overlapping burst, never reuse an expired or timed result.
    inFlight??=load().finally(()=>{inFlight=null})
    const view=await inFlight
    const result={team,stamp:view.stamp}
    // Workstation enrolment and startup verify contact without fetching an
    // unneeded copy of every article. This result cannot be used as a sync.
    if(summary)return {...result,sequence:view.index.sequence}
    if(previous===view.stamp)return result
    const prefix=history.get(previous)
    if(!prefix)return {...result,index:view.index}
    const {releases,revoked}=view.index
    return {...result,delta:true,index:{...view.index,releases:releases.slice(prefix[0]),revoked:revoked.slice(prefix[1])}}
  }
  read.changed=()=>{inFlight=null}
  return read
}

export async function startKnowledgeService(file) {
  const {config,resolvePath,tls}=connectionSettings(file)
  const source=resolvePath(config.source),home=resolvePath(config.state),roster=resolvePath(config.members)
  const {teamId,port,listen='127.0.0.1'}=config
  check(typeof listen==='string'&&listen.length&&Number.isInteger(port)&&port>=0&&port<=65535,'服务地址或端口错误')
  const team=await teamIdentity(source)
  check(team?.id===teamId,'知识库与服务的团队编号不匹配')
  await readMembers(roster)
  await mkdir(home,{recursive:true,mode:0o700})
  const inside=relative(await realpath(source),await realpath(home))
  check((isAbsolute(inside)||inside==='..'||inside.startsWith('..'+sep))&&(await lstat(home)).isDirectory(),
    '运行记录需要单独的本机目录')
  const hub=new TeamKnowledge({home,source,teamId,role:'maintainer',requireTerminal:true,requireVerifiedGuides:true})
  const offer=config.allowIsolatedRehearsal===true
  const transmitDirectory=directoryTransport()
  check(config.separateReview===undefined||typeof config.separateReview==='boolean','分人审核配置必须为布尔值')
  const separateReview=config.separateReview===true
  const getCatalog=catalogue(hub,{...team,offerRehearsal:offer,receiptBatch:1,...(separateReview?{separateReview:true}:{})})
  const slots=offer?Array.from({length:3},()=>new TeamKnowledge({home,source,teamId,role:'reader',
    requireTerminal:true,requireVerifiedGuides:true})):[]
  await getCatalog()
  const audit=(event,state)=>appendFile(join(home,'operations.jsonl'),
    JSON.stringify({...event,state,at:new Date().toISOString()})+'\n',{mode:0o600,flush:true})
  const act=async(member,action,args,signal)=>{
    switch(action){
      case 'catalog':return getCatalog(args.stamp,args.summary===true)
      case 'object':return hub.releaseObject(args.digest)
      case 'inbox':return hub.pendingQueue()
      case 'proposal':return hub.act({action:'manuscript',folder:'inbox',id:args.id,etag:args.etag})
      case 'receipt':return Object.hasOwn(args,'items')?receiptChanges(hub,member,args.items,signal):hub.memberReceipt(member,args)
      case 'submit':return hub.acceptMemberSubmission(member,args.proposal)
      case 'review':
        if(separateReview&&args.decision==='publish'){
          // The stored manuscript, including its author, is covered by the exact
          // fingerprint rechecked under the publication lock. Ignore claims in args.
          const doc=await hub.act({action:'manuscript',folder:'inbox',id:args.proposalId,etag:args.etag})
          check(validMember(doc.submittedBy),'旧稿件缺少提交人，需退回后通过团队服务重新提交')
          check(member!==doc.submittedBy,'本团队要求由另一位维护者发布')
        }
        return hub.review(args)
      case 'revoke':return hub.revoke(args)
      case 'rehearse':{
        check(offer,'管理员未启用隔离复演')
        check(Object.keys(args).every(k=>['digest','topo','request','answers'].includes(k)),
          '只能提供已发布版本和模拟数据')
        const slot=slots.pop()
        check(slot,'隔离复演繁忙，请稍后重试')
        try {
          return await slot.serviceRehearsal(args,signal)
        } finally {slots.push(slot)}
      }
      default:throw Error('知识服务不支持此操作')
    }
  }
  let active=0
  async function respond(req,res) {
    const path=req.url??''
    const action=path.slice(4)
    if(req.method!=='POST'||!path.startsWith('/v1/')||!rpcPaths.includes(action)||req.headers.origin||
      req.headers['sec-fetch-site']||!req.socket.authorized)
      return send(res,403,{error:'只接受受管 Desktop 的知识请求'})
    const key=hash(req.socket.getPeerCertificate().raw)
    const data=await payload(req,action)
    if(!data)return send(res,400,{error:'无效的请求或稿件过大'})
    // Recheck the roster for every request, even on a reused TLS connection.
    const identity=(await readMembers(roster)).get(key)
    if(!identity||data.teamId!==teamId||identity.member!==data.member||identity.role!==data.role||
      !permitted[identity.role].includes(action))
      return send(res,403,{error:'团队、账号或权限不匹配，请联系管理员',code:'TEAM_ACCESS_DENIED'})
    const change=writes.has(action)
    const params=data.params
    const target=params.proposal?.id??params.proposalId??params.digest
    const event={id:randomUUID(),...identity,action,target:typeof target==='string'&&/^[a-f0-9-]{36,64}$/.test(target)?target:''}
    if(change)await audit(event,'requested')
    let result
    try{
      const aborter=new AbortController()
      res.once('close',()=>aborter.abort())
      if(res.destroyed)aborter.abort()
      result=await act(identity.member,action,params,aborter.signal)
    }catch(error){
      if(change)await audit(event,'refused')
      const msg=String(error.message)
      const safe=!error.code&&/^[\u3400-\u9fff]/.test(msg)&&!/[\\/\n\r]/.test(msg)&&msg.length<=160
      return send(res,409,{error:safe?msg:'知识服务无法完成请求，请同步后核对或联系维护者'})
    }
    if(change){getCatalog.changed();await audit(event,'completed')}
    const recipient={team,...identity}
    const limit=responseLimit(action)
    if (action==='catalog' && await transmitDirectory(res,recipient,result,req.headers['accept-encoding']==='gzip',limit))return
    send(res,200,{...recipient,data:result??null},limit)
  }

  const server=createServer({...tls,requestCert:true,handshakeTimeout:10000,headersTimeout:15000,requestTimeout:30000},
    (req,res)=>{
      if(active>=160){
        req.resume()
        return send(res,503,{error:'知识服务繁忙，请稍后同步'})
      }
      active++
      respond(req,res).catch(()=>send(res,503,{error:'知识服务暂不可用，请同步后核对或联系管理员'}))
        .finally(()=>{active--})
    })
  server.maxConnections=512
  server.keepAliveTimeout=10000
  server.setTimeout(45000,socket=>socket.destroy())
  await new Promise((yes,no)=>{
    server.once('error',no)
    server.listen(port,listen,()=>{server.off('error',no);yes()})
  })
  return {port:server.address().port,team,close:()=>new Promise((yes,no)=>{
    server.close(err=>err?no(err):yes())
    server.closeIdleConnections()
  })}
}
