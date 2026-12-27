import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Writable} from 'node:stream'
import {gzipSync} from 'node:zlib'
import {createHash,randomBytes} from 'node:crypto'
import {directoryTransport,decodeResponse} from '../src/knowledge-transport.js'

const team={id:'test',name:'实验库'}
const owner=member=>({team,member,role:member==='review'?'maintainer':'reader'})
function view(seq,large=true) {
  const index={schema:1,sequence:seq,releases:[
    {title:'metadata',description:large?('公开说明'.repeat(16000)+randomBytes(150000).toString('hex')):'小目录'}],revoked:[]}
  const stamp=createHash('sha256').update(JSON.stringify(index)).digest('hex')
  return {team:{...team,offerRehearsal:false},stamp,index}
}
class Sink extends Writable {
  parts=[]
  writeHead(status,fields){this.status=status;this.fields=fields}
  _write(data,_,done){this.parts.push(data);setImmediate(done)}
}
const max=1024*1024
async function get(send,who,raw,gzip=true,limit=max) {
  const res=new Sink({highWaterMark:1})
  assert(await send(res,owner(who),raw,gzip,limit))
  const wire=Buffer.concat(res.parts)
  assert.equal(res.fields['Content-Length'],wire.length)
  assert.equal(res.status,200)
  assert(res.parts.every(p=>p.length<=64*1024))
  const encoding=res.fields['Content-Encoding']
  const decoded=await decodeResponse(wire,encoding,limit,true)
  const body=JSON.stringify({...owner(who),data:raw})
  assert.equal(decoded.toString(),body)
  return {encoding,size:wire.length}
}
test('compressed and legacy directory responses keep per-request identity and exact bytes across overlapping versions',async()=>{
  const first=view(1),later=view(2),send=directoryTransport()
  const [a,b,c,d]=await Promise.all([get(send,'reader-a',first),get(send,'review',first),
    get(send,'reader-a',later),get(send,'reader-b',first,false)])
  for(const r of [a,b,c]){assert.equal(r.encoding,'gzip');assert(r.size<d.size)}
  assert.equal(d.encoding,undefined)
  assert.equal((await get(send,'z',view(3,false))).encoding,undefined)
  assert.equal(await send(new Sink(),owner('x'),{...first,delta:true},true,max),false)
  assert.equal(await send(new Sink(),owner('y'),{team,stamp:first.stamp},true,max),false)
  await assert.rejects(get(send,'a',first,true,100),/容量/)
})
test('input and inflated bytes are both bounded and only catalogues can use gzip',async()=>{
  const txt=Buffer.alloc(256*1024,42),zip=gzipSync(txt)
  await assert.rejects(decodeResponse(zip,'gzip',5000,true))
  await assert.rejects(decodeResponse(zip,'gzip',max,false))
  await assert.rejects(decodeResponse(zip,'other',max,true))
  await assert.rejects(decodeResponse(zip.subarray(0,zip.length-5),'gzip',max,true))
  await assert.rejects(decodeResponse(txt,undefined,100,true))
  assert.deepEqual(await decodeResponse(zip,'gzip',max,true),txt)
})
test('disconnected reader does not stall other clients or corrupt their version',async()=>{
  const send=directoryTransport(),first=view(3)
  const res=new Sink({highWaterMark:1})
  let writes=0
  res._write=(chunk,_,done)=>{writes++;res.destroy();done()}
  await assert.rejects(send(res,owner('drop'),first,false,max))
  assert.equal(writes,1)
  await get(send,'healthy',first)
})
