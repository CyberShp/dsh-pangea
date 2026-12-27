import {createHash} from 'node:crypto'
const hash=r=>createHash('sha256').update(JSON.stringify(r)).digest('hex')
// Side experiment for the review ingress. "expected" is committed at the sender,
// independently of the arriving payload. Never use device time to sort records.
export function reassemble(expected,arrivals,maxAhead=4){
 if(!expected.length||expected.length!==arrivals.length)throw Error('incomplete')
 const {seq,session}=expected[0]
 if(!session||!Number.isSafeInteger(seq)||expected.some((m,i)=>m.seq!==seq+i||m.session!==session||!m.id)||new Set(expected.map(x=>x.id)).size!==expected.length)throw Error('manifest')
 const out=[],waiting=new Map()
 for(const row of arrivals){
  const index=row.seq-seq, meta=expected[index]
  if(!meta||!Number.isSafeInteger(row.seq)||meta.session!==row.session_id||meta.id!==row.command_id||meta.sha!==hash(row))throw Error('mismatch')
  if(index<out.length||waiting.has(index))throw Error('duplicate')
  if(index-out.length>maxAhead)throw Error('too-late')
  waiting.set(index,row)
  while(waiting.has(out.length)){const i=out.length;out.push(waiting.get(i));waiting.delete(i)}
 }
 if(out.length!==expected.length)throw Error('gap')
 return out
}
