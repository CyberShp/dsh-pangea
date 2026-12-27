// A single equivalence: the two adjacent passive subscriptions have disjoint
// remote nodes and jobs. Requests, readiness and final reads must all belong
// to the same session, object and worker references. No reorder across writes.
export function independentPair({plan,work,cursor,a,b,ref,item,ok,role,owner,ready}){
 if(a?.kind!=='bg-start'||b?.kind!=='bg-start'||a.target===b.target||!a.command||a.command!==b.command||a.command.includes('$'))return false
 const pair=work.slice(cursor,cursor+2)
 if(pair.length!==2||pair[0].target!==b.target||pair[1].target!==a.target)return false
 const session=pair[0].session_id
 if(!session||pair[0].job_id===pair[1].job_id||pair[0].seq+1!==pair[1].seq)return false
 const t=work.filter(x=>role(x)==='event'),src=work.filter(x=>role(x)==='create')
 if(t.length!==1||src.length!==1||!(src[0].seq<pair[0].seq&&pair[1].seq<t[0].seq)||!ok(src[0])||!ok(t[0]))return false
 const id=owner(src[0])
 if(!id||work.some(x=>x.session_id!==session))return false
 for(const r of pair){
  if(!ok(r)||!r.job_id||r.kind!=='bg-start'||r.command!==a.command||role(r)!=='subscribe'||r.exit_code!==null)return false
  if(item&&!ref.includes(r.command_id))return false
  if(work.filter(x=>x.kind==='bg-start'&&(x.job_id===r.job_id||x.target===r.target)).length!==1)return false
  const stream=work.filter(x=>x.job_id===r.job_id&&x!==r)
  if(stream.some(x=>x.target!==r.target||x.kind!=='bg-read'||x.seq<=r.seq||!ok(x)))return false
  const warm=stream.filter(x=>x.seq<t[0].seq).at(-1)
  const end=stream.filter(x=>x.seq>t[0].seq&&x.exit_code===0).at(-1)
  if(!warm||warm.exit_code!==null||!end||!warm.stdout||end.stdout===warm.stdout||!end.stdout.startsWith(warm.stdout))return false
  if(!ready(warm,id))return false
 }
 return true
}
