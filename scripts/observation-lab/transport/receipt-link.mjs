// Isolated review transport. Send copies of the recorded gateway messages, never commands.
import dgram from 'node:dgram'
import fs from 'node:fs'
import {once} from 'node:events'
import {performance} from 'node:perf_hooks'
import {setTimeout as sleep} from 'node:timers/promises'
import {createHash} from 'node:crypto'
const hash=r=>createHash('sha256').update(JSON.stringify(r)).digest('hex')
export function candidatePair(rows){
 const i=rows.findIndex((r,k)=>r.kind==='bg-read'&&r.exit_code===0&&rows[k+1]?.kind==='bg-read'&&rows[k+1]?.exit_code===0&&rows[k+1]?.target!==r.target)
 if(i>=0)return i
 const j=rows.findIndex((r,k)=>r.phase==='worker'&&r.target!==rows[k+1]?.target&&r.kind==='interactive'&&rows[k+1]?.phase==='worker')
 if(j>=0)return j
 const pair=rows.findIndex((r,k)=>r.phase==='worker'&&rows[k+1]?.phase==='worker'&&r.target!==rows[k+1]?.target)
 return pair>=0?pair:rows.findIndex((r,k)=>r.phase==='worker'&&rows[k+1]?.phase==='worker')
}
export async function sendForAudit(all,root=process.cwd()){
 const config=JSON.parse(fs.readFileSync(root+'/spec-local.json','utf8'))
 const records=all.filter(r=>r.phase!=='preflight')
 const i=config.reorder?candidatePair(records):-1
 const ip='127.0.0.1',a=dgram.createSocket('udp4'),b=dgram.createSocket('udp4')
 const times=[],arrivals=[],timers=[]
 const start=performance.now(),ms=()=>+(performance.now()-start).toFixed(2)
 try{
  for(const s of [a,b]){s.bind(0,ip);await once(s,'listening')}
  const incoming=new Promise((resolve,reject)=>{
   a.on('error',reject);b.on('error',reject)
   b.on('message',(buf,peer)=>{
    if(peer.address!==ip||peer.port!==a.address().port)return
    try{
     const r=JSON.parse(buf.toString())
     times.push({kind:'arrive',id:r.command_id,seq:r.seq,time:ms()});arrivals.push(r)
     if(arrivals.length===records.length)resolve()
    }catch(e){reject(e)}
   })
   // Sender emits in seq order. A simulated path can hold one complete envelope across its successor.
   records.forEach((r,n)=>{
    const payload=Buffer.from(JSON.stringify(r))
    times.push({kind:'enqueue',id:r.command_id,seq:r.seq,time:ms()})
    timers.push(setTimeout(()=>a.send(payload,b.address().port,ip,err=>{if(err)reject(err)}),20*n+(n===i?31:2)))
   })
   timers.push(setTimeout(resolve,20*records.length+1200))
  })
  await incoming
  const audit={strategy:config.strategy,original:records.map(x=>x.seq),arrival:arrivals.map(x=>x.seq),events:times}
  let out=arrivals
  if(config.strategy==='buffer'){
   const {reassemble}=await import('./buffer.mjs')
   out=reassemble(records.map(r=>({seq:r.seq,session:r.session_id,id:r.command_id,sha:hash(r)})),arrivals)
  }
  audit.received=out.map(x=>x.seq)
  fs.writeFileSync(root+'/audit/delivery.json',JSON.stringify(audit,null,2))
  return out
 }finally{for(const t of timers)clearTimeout(t);a.close();b.close()}
}
