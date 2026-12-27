import net from 'node:net'
import dgram from 'node:dgram'
import { once } from 'node:events'
import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const ip = '127.0.0.1'
const targets = ['host','host2','array']
export async function startLink(root, ports, spec = {}) {
  const {delay_ms=8,jitter_ms=5,loss_pct=8,rto_ms=46} = spec.link || {}
  if (!path.isAbsolute(root) || !targets.every(k=>Number.isInteger(ports[k]) && ports[k]>0 && ports[k]<=65535)
      || ![delay_ms,jitter_ms,loss_pct,rto_ms].every(x=>Number.isFinite(x)&&x>=0)
      || loss_pct>100 || rto_ms<=0 || rto_ms>60000 || delay_ms+jitter_ms>60000) throw Error('Invalid loopback link configuration')
  mkdirSync(path.join(root,'audit'),{recursive:true})
  const log = path.join(root,'audit','net.jsonl')
  const listeners=[], sockets=[], active=new Map(), first=new Set(), local={}
  let serial=0, closing
  const tx=dgram.createSocket('udp4'), rx=dgram.createSocket('udp4')
  const close=()=>closing ||= (async()=>{
    const waits=listeners.map(s=>new Promise(resolve=>s.close(resolve)))
    for (const c of active.values()) c.stop()
    for (const s of sockets) waits.push(new Promise(resolve=>s.close(resolve)))
    await Promise.all(waits)
  })()
  function connect(node,client) {
    const conn=++serial
    const upstream=net.createConnection({host:ip,port:ports[node],allowHalfOpen:true})
    client.setNoDelay(true)
    upstream.setNoDelay(true)
    let seed=0x811c9dc5
    for(const ch of String(spec.seed)+':'+node+':'+conn) seed=Math.imul(seed^ch.charCodeAt(0),16777619)
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
    const stats={frames:0,dropped:0,retransmitted:0,reordered:0,delivered:0,delivered_bytes:0}
    const emit=(event,fields={})=>appendFileSync(log,JSON.stringify({
      event,node,conn,at_ms:Date.now(),mono_ms:Number(process.hrtime.bigint())/1e6,...fields,
    })+'\n',{mode:0o600})
    const pending=new Map()
    let ended=false,stopped=false,blocked=false
    function stop() {
      if(stopped)return
      stopped=true
      active.delete(conn)
      for(const f of pending.values()){clearTimeout(f.timer);clearTimeout(f.alarm)}
      pending.clear()
      client.destroy()
      upstream.destroy()
      emit('summary',stats)
    }
    function drain() {
      while(!blocked && pending.get(stats.delivered)?.ready) {
        const f=pending.get(stats.delivered)
        pending.delete(stats.delivered++)
        stats.delivered_bytes+=f.ready.length
        blocked=!client.write(f.ready)
        emit('deliver',f.meta)
      }
      if(!ended && !blocked && pending.size<48) upstream.resume()
      if(ended && !pending.size && !client.writableEnded)client.end()
    }
    function receive(seq,attempt,payload) {
      const f=pending.get(seq)
      if(!f || f.ready || attempt!==f.meta.attempt)return
      if(f.drop && attempt===1) {
        stats.dropped++
        emit('drop',f.meta)
        return
      }
      clearTimeout(f.alarm)
      f.ready=payload
      if(seq>stats.delivered){stats.reordered++;emit('reorder',f.meta)}
      drain()
    }
    function send(f) {
      if(stopped || f.ready)return
      const attempt=++f.meta.attempt
      if(attempt>4)return stop()
      if(attempt>1){stats.retransmitted++;emit('retransmit',f.meta)}
      const wait=Math.max(0,Math.round(delay_ms+(random()*2-1)*jitter_ms))
      const packet=Buffer.allocUnsafe(9+f.data.length)
      packet.writeUInt32BE(conn,0)
      packet.writeUInt32BE(f.meta.seq,4)
      packet[8]=attempt
      f.data.copy(packet,9)
      f.timer=setTimeout(()=>{
        if(!stopped)tx.send(packet,rx.address().port,ip,err=>{if(err)stop()})
      },wait)
      // Reception in this same process acknowledges delivery by cancelling the timer.
      f.alarm=setTimeout(()=>send(f),Math.max(rto_ms,wait+5))
    }
    active.set(conn,{stop,receive})
    emit('open')
    client.once('error',stop).once('close',stop)
    client.on('drain',()=>{blocked=false;drain()})
    upstream.once('error',stop)
    upstream.on('end',()=>{ended=true;drain()})
    upstream.on('data',data=>{
      const force=!first.has(node) && loss_pct>0 && data.length>=2
      if(force)first.add(node)
      for(let pos=0;pos<data.length;) {
        const head=force && pos===0
        const len=Math.min(1152,head?Math.ceil(data.length/2):data.length-pos)
        const seq=stats.frames++
        const drop=head || (!(force && pos === Math.min(1152,Math.ceil(data.length/2))) && random()*100<loss_pct)
        const frame={data:data.subarray(pos,pos+len),drop,meta:{seq,bytes:len,attempt:0}}
        pending.set(seq,frame)
        emit('frame',{seq,bytes:len,forced:head})
        send(frame)
        pos+=len
      }
      if(blocked || pending.size>=96)upstream.pause()
    })
    client.pipe(upstream)
  }
  try {
    for(const socket of [tx,rx]) {
      socket.bind(0,ip)
      await once(socket,'listening')
      sockets.push(socket)
      socket.on('error',()=>{for(const c of active.values())c.stop()})
    }
    rx.on('message',(packet,peer)=>{
      if(closing || peer.address!==ip || peer.port!==tx.address().port || packet.length<=9)return
      active.get(packet.readUInt32BE(0))?.receive(packet.readUInt32BE(4),packet[8],packet.subarray(9))
    })
    for(const node of targets) {
      const s=net.createServer({allowHalfOpen:true},client=>connect(node,client))
      s.listen(0,ip)
      await once(s,'listening')
      listeners.push(s)
      local[node]=s.address().port
    }
    return {ports:local,close}
  } catch(e) { await close(); throw e }
}
