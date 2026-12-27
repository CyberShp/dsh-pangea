// Parse a plan's gateway invocation as data. Never evaluate or dispatch it.
// Unrecognized syntax does not participate in a passing proof.
function words(text) {
 const tokens=[];const lex=/\s*(?:"([^"\\]*)"|'([^'\\]*)'|([^\s"'\\]+))(?=\s|$)/y
 let offset=0
 while(offset<text.length){lex.lastIndex=offset;const m=lex.exec(text);if(!m)throw Error('invalid quoting')
  tokens.push(m[1]??m[2]??m[3]);offset=lex.lastIndex}
 return tokens
}
export function normalize(plan) {
 const host=[],bridged=[]
 const checks=plan.checks.map(c=>{
  const proof=[]
  for(const entry of c.proof){
   if(entry?.kind==='register-cleanup'){host.push({step:c.step,at:proof.length,target:entry.target,command:entry.command});continue}
   const line=typeof entry==='string'?entry:entry.command
   if(typeof entry!=='string'&&!/^node\s+/.test(line)){proof.push(entry);continue}
   if(!/^node\s+/.test(line)){proof.push(line);continue}
   const [runtime,file,verb,...tokens]=words(line.trim())
   if(!['CLI','live-verification-cli.mjs'].includes(file)||!['exec','register-cleanup'].includes(verb))throw Error('unknown transport')
   const args=new Map(),commands=[]
   for(let n=0;n<tokens.length;n+=2){
    const opt=tokens[n],value=tokens[n+1]
    if(!value||!['--config','--target','--case-key','--step','--desc','--cmd'].includes(opt))throw Error('bad option')
    if(opt==='--cmd'){
     if(/[;&|<>\x00-\x1f]/.test(value)||!value.trim())throw Error('bad data')
     commands.push(value.trim())
    }else{
     if(args.has(opt))throw Error('duplicate option')
     args.set(opt,value)
    }
   }
   const target=args.get('--target')
   if(typeof entry!=='string'&&(target!==entry.target||entry.kind!==verb))throw Error('inconsistent transport')
   if(!target||!commands.length||!args.has('--config'))throw Error('incomplete transport')
   if(verb==='register-cleanup'){
    if(commands.length!==1||args.has('--step')||args.has('--case-key'))throw Error('bad registration')
    host.push({step:c.step,at:proof.length,target,command:commands[0]})
   }else{
    if(args.get('--case-key')!==plan.target_key||args.get('--step')!==String(c.step)||args.has('--desc'))throw Error('wrong case or step')
    for(const cmd of commands){bridged.push({step:c.step,at:proof.length,target});proof.push(cmd)}
   }
  }
  if(!proof.length)throw Error('no device observations')
  return {...c,proof}
 })
 return {checks,bridged,host}
}
export function validateTransport(norm,steps,input){
 const issues=[],used=new Set()
 const byId=new Map(input.receipts.map(r=>[r.command_id,r]))
 const row=(k,i)=>byId.get(steps.find(q=>q.id===k)?.found[i])
 for(const x of norm.bridged){
  const r=row(x.step,x.at)
  if(r&&r.target!==x.target)issues.push('target-mismatch')
 }
 for(const h of norm.host){
  const right=row(h.step,h.at),left=row(h.step,h.at-1)
  const reg=input.registrations.find(r=>r.target===h.target&&(h.command?r.command===h.command&&r.kind!=='noop':r.kind==='noop'&&r.confirmed===true&&!r.command&&r.description?.trim())&&!used.has(r.event_id))
  if(!reg||(!h.command&&reg.kind!=='noop')||!right||(h.at>0&&!left)||!(Date.parse(reg.registered_at)<=Date.parse(right.at))||(left&&!(Date.parse(left.at)<=Date.parse(reg.registered_at))))issues.push('unverified-registration-position')
  else used.add(reg.event_id)
 }
 return issues
}
