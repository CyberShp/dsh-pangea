#!/usr/bin/env node
import {initializeTeam,inspectTeam,copyTeam,prepareConnections} from '../src/knowledge-administration.js'

process.umask(0o077)
const [action,...args]=process.argv.slice(2)
try{
  let result
  if(action==='serve'&&args.length===1){
    const {startKnowledgeService}=await import('../src/knowledge-service.js')
    const server=await startKnowledgeService(args[0])
    result={started:true,team:server.team,port:server.port}
    let closing=false
    const shutdown=async()=>{if(!closing){closing=true;await server.close()}}
    process.on('SIGTERM',shutdown)
    process.on('SIGINT',shutdown)
  }else if(action==='connect'&&args.length===1){
    const {teamConnection}=await import('../src/knowledge-connection.js')
    const conn=teamConnection(args[0])
    try{
      const {team,index,sequence}=await conn.call('catalog',{summary:true})
      const current=sequence??index?.sequence
      if(!Number.isSafeInteger(current)||current<0)throw Error('团队目录状态不可用')
      result={team,member:conn.member,role:conn.role,sequence:current}
    }finally{conn.close()}
  }else if(action==='provision'&&args.length===2)result=await prepareConnections(...args)
  else if(action==='init'&&args.length===2)result=await initializeTeam(...args)
  else if(action==='migrate'&&args.length===3)result=await copyTeam(args[0],args[1],undefined,args[2])
  else if(action==='check'&&args.length===1)result=await inspectTeam(...args)
  else if(action==='backup'&&args.length===2)result=await copyTeam(...args)
  else if(action==='restore'&&args.length===3)result=await copyTeam(...args)
  else throw Error('team-library.mjs serve <服务配置> | connect <个人配置> | provision <成员清单> <新目录> | init <空目录> <团队名称> | migrate <旧目录> <新目录> <团队名称> | check <团队目录> | backup <团队目录> <新备份路径> | restore <备份目录> <新恢复路径> <校验值>')
  console.log(JSON.stringify(result,null,2))
  if(result.locked)process.exitCode=2
}catch(e){
  console.error(e.message)
  process.exitCode=1
}
