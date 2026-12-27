// A connection is provisioned on the workstation. No request from a web
// page may choose an origin, a client identity, a file, or a trust anchor.
import {Agent,request} from 'node:https'
import {decodeResponse} from './knowledge-transport.js'
import {lstatSync,readFileSync} from 'node:fs'
import {isAbsolute,dirname,resolve} from 'node:path'
import {knowledgeFileLimit} from './knowledge-scale.js'

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export const validTeamId=id=>typeof id==='string'&&uuid.test(id)
export const validMember=name=>typeof name==='string'&&/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)
export const validRole=role=>['reader','contributor','maintainer'].includes(role)
export const rpcPaths=['catalog','object','inbox','proposal','receipt','submit','review','revoke','rehearse']
const maxSmall=65536
const maxDoc=knowledgeFileLimit('object')
export const requestLimit=action=>action==='submit'?maxDoc+4096:action==='rehearse'?800*1024:maxSmall
export function responseLimit(action) {
  if(action==='catalog')return knowledgeFileLimit('index.json')+4096
  if(action==='inbox')return 16*1024*1024
  return maxDoc+4096
}
function configFile(file) {
  const st=lstatSync(file)
  if(!st.isFile()||st.size>2*1024*1024)throw Error('无效的团队配置文件')
  return readFileSync(file)
}

export function connectionSettings(file) {
  if(!isAbsolute(file))throw Error('知识服务配置必须使用绝对路径')
  const config=JSON.parse(configFile(file).toString('utf8'))
  if(config.schema!==1||!validTeamId(config.teamId))throw Error('团队配置需要有效的编号')
  const resolvePath=name=>{
    if(typeof name!=='string'||!name.trim())throw Error('缺少知识服务配置项')
    return resolve(dirname(file),name)
  }
  return {config,resolvePath,tls:{
    ca:configFile(resolvePath(config.ca)),cert:configFile(resolvePath(config.cert)),key:configFile(resolvePath(config.key)),
    minVersion:'TLSv1.2',rejectUnauthorized:true,
  }}
}

export function teamConnection(file) {
  const {config,tls}=connectionSettings(file)
  const {member,role,teamId,origin}=config
  if(!validMember(member)||!validRole(role))throw Error('知识服务用户配置无效')
  const url=new URL(origin)
  if(url.protocol!=='https:'||url.origin!==origin)throw Error('仅支持 HTTPS 知识服务源地址')
  const agent=new Agent({...tls,maxSockets:6,maxFreeSockets:2,keepAlive:true,maxCachedSessions:0,timeout:20000})
  const unavailable=()=>Error('团队服务不可用，请核对网络、服务地址与个人证书')
  async function call(action,params={},signal) {
    signal?.throwIfAborted()
    if(!rpcPaths.includes(action))throw Error('未知知识请求')
    const payload=Buffer.from(JSON.stringify({teamId,member,role,params}))
    if(payload.length>requestLimit(action))throw Error('请求超过知识服务容量')
    return new Promise((yes,no)=>{
      let settled=false
      const done=(err,value)=>{
        if(settled)return
        settled=true
        clearTimeout(timer)
        if(err)no(err)
        else yes(value)
      }
      const timer=setTimeout(()=>{
        done(Error('团队服务响应超时，请同步后核对处理结果'))
        req?.destroy()
      },30000)
      timer.unref()
      let req
      try {
        req=request(new URL('/v1/'+action,url),{
          agent,signal,method:'POST',headers:{'content-type':'application/json','content-length':payload.length,
            ...(action==='catalog'?{'accept-encoding':'gzip'}:{})}
        },res=>{
          const chunks=[]
          let bytes=0
          res.on('data',b=>{
            bytes+=b.length
            if(bytes>responseLimit(action)){
              done(Error('团队响应超过容量限制'))
              res.destroy()
            }else chunks.push(b)
          })
          res.on('error',()=>done(unavailable()))
          res.on('end',async()=>{
            if(settled)return
            try {
              const data=await decodeResponse(Buffer.concat(chunks),res.headers['content-encoding'],responseLimit(action),action==='catalog')
              if(settled)return
              const reply=JSON.parse(data.toString('utf8'))
              if(res.statusCode!==200) {
                const problem=new Error(reply.error||'知识服务拒绝请求')
                problem.code=reply.code
                return done(problem)
              }
              if(reply.team?.id!==teamId||reply.member!==member||reply.role!==role)throw Error()
              done(null,reply.data)
            }catch{done(unavailable())}
          })
        })
        req.once('error',()=>done(unavailable()))
        req.end(payload)
      }catch{done(unavailable())}
    })
  }
  return Object.freeze({member,role,teamId,origin,call,offerRehearsal:config.offerRehearsal===true,close:()=>agent.destroy()})
}
