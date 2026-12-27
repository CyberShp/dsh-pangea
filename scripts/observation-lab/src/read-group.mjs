// Only called for pairs already classified as independent read-only queries.
export function matchGroup(rules,work,cursor,allowed){
 if(!rules.length)return null
 const streams=new Map()
 for(const rule of rules){
  if(!streams.has(rule.target))streams.set(rule.target,[])
  streams.get(rule.target).push(rule.command)
 }
 // No search ahead. Extra reads, unknown commands, steps and writes are boundaries.
 const block=work.slice(cursor,cursor+rules.length)
 if(block.length!==rules.length)return null
 const ids=new Set()
 for(const r of block){
  if(!allowed(r)||r.kind!=='exec'||r.phase!=='worker'||!r.command_id||
     ids.has(r.command_id)||streams.get(r.target)?.shift()!==r.command)return null
  ids.add(r.command_id)
 }
 return [...ids]
}
