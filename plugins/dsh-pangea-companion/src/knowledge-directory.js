// An incremental response belongs to the exact catalogue used to request it.
// A late full refresh must never be followed by a suffix for an older prefix.
export function mergeDirectory(previous, reply, requested) {
  if(!reply.delta) return reply
  if(!requested || previous?.cursor!==requested || !reply.cursor ||
      !Array.isArray(reply.releases) || !Array.isArray(reply.revoked) ||
      previous.sequence+reply.releases.length+reply.revoked.length!==reply.sequence) {
    throw Error('目录版本已变，需重新同步完整目录')
  }
  const append=(before,rows)=>rows.length?before.concat(rows):before
  return {...reply,releases:append(previous.releases,reply.releases),revoked:append(previous.revoked,reply.revoked)}
}
export function directorySync(fetchPage,display){
  let version=0, cached
  const reset=()=>{version++}
  const refresh=async(poll=false)=>{
    const current=++version
    if(!cached){
      // Display the local index while the shared folder is being reached.
      // A damaged cache must not prevent an independent attempt to sync.
      const local=await fetchPage('?cached=1').catch(()=>null)
      if(current!==version)return
      if(local?.synced&&local.cursor){
        cached=local
        display({...local,checking:true})
      }
    }
    const cursor=cached?.cursor
    try{
      const reply=await fetchPage(cursor?'?cursor='+encodeURIComponent(cursor)+(poll===true?'&poll=1':''):'')
      if(current!==version)return
      let next
      try{next=mergeDirectory(cached,reply,cursor)}catch{
        next=mergeDirectory(null,await fetchPage(''))
      }
      if(current!==version)return
      cached=next
      display(next)
      return next
    }catch(e){
      if(current!==version)return
      if(!cached)throw e
      const offline={...cached,proposals:[],partialWarning:false,warning:'连接中断，显示本机缓存。'+e.message}
      display(offline)
      return offline
    }
  }
  return {refresh,reset}
}

// Ranking is limited to metadata. Never retrieve private bodies to improve a match.
export const hasOperation=row=>Boolean(row.operation_digest&&row.quality_digest)
export function searchRank(rows,text){
  const query=text.trim().toLowerCase()
  if(!query)return rows
  const buckets=Array.from({length:5},()=>[])
  for(const row of rows){
    const t=row.title.toLowerCase(),s=row.topic.toLowerCase()
    buckets[t===query?0:s===query?1:t.startsWith(query)?2:s.startsWith(query)?3:4].push(row)
  }
  return buckets.flat()
}

// Compute one exact changed range, not an approximate edit distance. Linear
// work even for an article made of thousands of identical short lines.
export function changedRange(before='',after=''){
  if(before===after)return null
  const old=before?before.split('\n'):[],next=after?after.split('\n'):[]
  let start=0,a=old.length,b=next.length
  while(start<a&&start<b&&old[start]===next[start])start++
  while(a>start&&b>start&&old[a-1]===next[b-1]){a--;b--}
  return {line:start+1,old:old.slice(start,a),next:next.slice(start,b)}
}
export function compareArticle(a,b,sections){
  const left=sections(a.body||''),right=sections(b.body||'')
  const blocks=[
    ['标题',a.title,b.title],['专题',a.topic,b.topic],['知识空间',a.category,b.category],
    ['部署形态',a.deployment,b.deployment],['硬件型号',a.model,b.model],['固件版本',a.version,b.version],
    ['操作说明',left.overview,right.overview],['输入参数',left.inputs,right.inputs],['命令与回显',left.commands,right.commands],
    ['独立操作摘要',a.operation_digest,b.operation_digest],['质量报告摘要',a.quality_digest,b.quality_digest]]
  const rows=blocks.flatMap(([title,old,next])=>{
    const span=changedRange(old||'',next||'')
    return span?[{title,...span}]:[]
  })
  if(a.body!==b.body&&!rows.some(r=>['操作说明','输入参数','命令与回显'].includes(r.title)))
    rows.push({title:'正文格式',...changedRange(a.body,b.body)})
  return rows
}
