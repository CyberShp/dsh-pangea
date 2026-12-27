// Host-side capture at the SSH channel. No server logs, access to the simulated
// state, device-specific prompts, output translation or synthetic terminal echo.
import {createHash} from 'node:crypto'
const digest=v=>createHash('sha256').update(v).digest('hex')
import {decode,plain,hash} from './manual.mjs'
const records=[]
let active=null
// One process, one target, one frozen program. Never trust the worker's expect
// regex as evidence that a page or other interactive question really appeared.
export function arm(plan,sha){
 if(active||hash(plan)!==sha)throw Error('unexpected-terminal-plan')
 active={plan:structuredClone(plan),sha}
}
function promptsFor(plan,row){
 const parsed=decode(plan,row)
 if(!parsed)throw Error('unbound-interactive')
 if(!['read','inspect','terminal'].includes(parsed.role))return null
 const entry=plan.index.map.find(x=>x.index===parsed.indexKey)
 const p=entry.prompts||[]
 if(entry.command.split(' -> ').length!==p.length+1)throw Error('missing-prompt-proof')
 return p
}
export function beforeSend(chunks,prompts){
 if(!prompts)return null
 let prev=-1,n=0
 for(const [i,c] of chunks.entries())if(c.direction==='send'){prev=i;n++}
 if(!n)return null
 if(n>prompts.length)throw Error('unexpected-reply')
 const buffer=Buffer.concat(chunks.slice(prev+1).map(c=>Buffer.from(c.bytes,'base64')))
 const text=plain(new TextDecoder('utf-8',{fatal:true}).decode(buffer))
 const last=text.split(/[\r\n]/).at(-1).trim()
 if(!last||last!==prompts[n-1])throw Error('wait-prompt-missing')
 return {reply:n,literal:last,afterFrame:prev,throughFrame:chunks.length-1,received:digest(buffer)}
}
// A status page is not necessarily the last page. For a paged query, take
// the initial PTY prompt from this session only, and require it to return
// after actual content, in receipts following the LAST transmitted token.
export function completion(chunks,prompts){
 if(!prompts?.length)return null
 const positions=chunks.map((x,i)=>x.direction==='send'?i:-1).filter(i=>i>=0)
 if(positions.length!==prompts.length+1)throw Error('page-count')
 const text=parts=>plain(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts.map(c=>Buffer.from(c.bytes,'base64')))))
 const start=text(chunks.slice(0,positions[0])).split(/[\r\n]/).at(-1).trim()
 const last=positions.at(-1),reply=text(chunks.slice(last+1))
 const lines=reply.split(/[\r\n]/)
 const back=lines.pop().trim()
 const sent=Buffer.from(chunks[last].bytes,'base64').toString().trim()
 if(!start||start.length>96||back!==start||prompts.includes(start))throw Error('incomplete-page')
 const content=lines.map(x=>x.trim()).filter(t=>t&&t!==sent&&t!==start&&!prompts.includes(t))
 if(!content.length)throw Error('empty-last-page')
 return {prompt:start,lastSend:last,receivedAfter:chunks.length-1-last,returned:digest(reply)}
}
export function observe(Transport){
 const original=Transport.prototype.interactive
 Transport.prototype.interactive=async function(node,exchanges,opts){
  // The isolated gateway serializes requests. Restore the instance before return.
  if(!active||hash(active.plan)!==active.sha)throw Error('unarmed-terminal')
  const cmd=exchanges.filter(e=>e.send!=null).map(e=>e.send).join(' -> ')
  const prompts=promptsFor(active.plan,{target:node,kind:'interactive',command:cmd})
  const client=await this.getSession(node).getClient()
  const open=client.shell,had=Object.hasOwn(client,'shell')
  const chunks=[]
  const emit=(direction,buf)=>chunks.push({direction,i:chunks.length,t:String(process.hrtime.bigint()),bytes:Buffer.from(buf).toString('base64')})
  client.shell=function(options,cb){
   return open.call(this,options,(err,channel)=>{
    if(channel&&!err){
     const write=channel.write
     channel.write=function(chunk,...options){
      beforeSend(chunks,prompts)
      const k=chunks.length
      emit('send',chunk)
      try{return write.call(this,chunk,...options)}
      catch(e){chunks[k].error=true;throw e}
     }
     channel.on('data',b=>emit('receive',b))
    }
    return cb(err,channel)
   })
  }
  try{
   let r=await original.call(this,node,exchanges,opts)
   if(r.success){
    try{completion(chunks,prompts)}
    catch(e){r={...r,success:false,exit_code:null,error:e.message}}
   }
   records.push({node,chunks:structuredClone(chunks),success:r.success,exit:r.exit_code,body:digest(r.stdout)})
   return r
  }finally{if(had)client.shell=open;else delete client.shell}
 }
}
export function terminalSource(session,receipts){
 const terminals=receipts.filter(r=>r.kind==='interactive'&&r.phase==='worker'&&!r.blocked)
 return records.map((row,i)=>({...row,session,command_id:terminals[i]?.command_id}))
}
export function terminalCheck(input,plan){
 const frames=input.terminalSource??[],rows=input.receipts.filter(r=>r.kind==='interactive'&&r.phase==='worker'&&!r.blocked)
 const matches=[],issues=[]
 if(frames.length!==rows.length)return {matches,issues:['channel-cardinality']}
 for(const [i,r] of rows.entries()){
  const f=frames[i],id=r.command_id
  try{
   if(f.session!==input.session||r.session_id!==input.session||r.target!==f.node||f.command_id!==id||
     r.success!==true||f.success!==true||f.exit!==0||r.exit_code!==0||r.timed_out)throw Error('channel-session')
   const lines=r.command.split(' -> ').map(x=>x.trim()).filter(x=>x!=='<wait>')
   const sends=[],chunks=[],waits=[]
   const prompts=promptsFor(plan,r)
   let ts=0n,n=0,need=false,bytes=0
   for(const e of f.chunks){
    if(e.i!==n++||e.error||BigInt(e.t)<ts)throw Error('channel-order')
    ts=BigInt(e.t)
    const raw=Buffer.from(e.bytes,'base64')
    if(!raw.length||raw.toString('base64')!==e.bytes)throw Error('bad-frame')
    if(e.direction==='send'){
     if(need||!lines[sends.length]||!raw.equals(Buffer.from(lines[sends.length]+'\n')))throw Error('transmit-mismatch')
     const proof=beforeSend(f.chunks.slice(0,e.i),prompts)
     if(proof)waits.push(proof)
     need=true;sends.push(digest(raw))
    }else if(e.direction==='receive'){
     need=false;chunks.push(raw);bytes+=raw.length
    }else throw Error('channel-direction')
   }
   if(!sends.length||need||sends.length!==lines.length||f.body!==digest(r.stdout)||!Buffer.concat(chunks).equals(Buffer.from(r.stdout)))throw Error('channel-output')
   matches.push({id,sends,waits,completion:completion(f.chunks,prompts),read:chunks.length,bytes,sha:f.body})
  }catch(e){issues.push(id+':'+e.message)}
 }
 return {matches,issues}
}
