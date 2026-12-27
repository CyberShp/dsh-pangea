// Validate a critic's declarations against the original language before use.
// No device names, verbs, sample rates, event labels or scenario IDs are baked in.
const canon=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
export function limits(s){
 return [...canon(s).matchAll(/(\d+(?:\.\d+)?)(毫秒|ms|秒|s)/g)].map(m=>Number(m[1])*(m[2]==='秒'||m[2]==='s'?1000:1))
}
export function anchored(text,quote,n,exact=false){
 const q=canon(quote)
 if(!q||!canon(text).includes(q)||!Number.isSafeInteger(n)||n<0)return false
 const a=limits(q)
 return a.includes(n)||(exact&&n===0&&!a.length)
}
export function compileTerms(steps,declared){
 return declared.map(rule=>({...rule,expected:steps[rule.step-1]?.expected||'',
  offsets:[...rule.offsets.map(x=>({...x,kind:'absolute'})),
    ...rule.boundaries.map(x=>({...x,kind:'boundary',max_abs_ms:0}))]}))
}
export function assessTerms(terms,observed){
 const rules=terms.filter(x=>x.step===observed.step)
 const issues=[],decisions=[]
 const inconclusive=issue=>{issues.push(issue)}
 if(rules.length!==1)return {issues:['time-contract-not-unique'],decisions,status:'unknown'}
 const {nodes,max_interval_ms,interval_quote,offsets,expected}=rules[0]
 if(!expected||!nodes.length||new Set(nodes).size!==nodes.length||
    [...nodes].sort().join(',')!==[...observed.planned].sort().join(','))inconclusive('time-scope-unbound')
 const used=[]
 if(max_interval_ms!==-1){
  if(!anchored(expected,interval_quote,max_interval_ms))inconclusive('interval-unbound')
  else{
   used.push(max_interval_ms)
   for(const n of nodes){
    const u=observed.nodes[n]
    if(!u){inconclusive('missing-interval-source');continue}
    const exceeding=u.rows.filter(r=>r.overlaps&&r.right-r.left>max_interval_ms)
    const status=exceeding.some(x=>x.certainOverlap)?'violated':exceeding.length?'uncertain':'within'
    if(status==='uncertain')inconclusive('span-straddles-window')
    decisions.push({kind:'span',node:n,limit:max_interval_ms,max:u.maxSpanMs,status})
   }
  }
 }
 for(const c of offsets){
  const {node,field,to,anchor,max_abs_ms,quote}=c
  if(c.kind==='boundary'&&(!c.from||c.from===to||!canon(quote).includes(canon(c.from))||!canon(quote).includes(canon(to))||limits(quote).length)){
    inconclusive('boundary-unbound');continue
  }
  if(!nodes.includes(node)||!to||!field||!anchor||!anchored(expected,quote,max_abs_ms,c.kind==='boundary')){
   inconclusive('offset-unbound');continue
  }
  used.push(max_abs_ms)
  const u=observed.nodes[node]
  const hits=(u?.changes||[]).filter(x=>canon(x.field)===canon(field)&&x.after===to&&(c.kind!=='boundary'||x.before===c.from))
  if(hits.length!==1){inconclusive('change-not-unique');continue}
  const hit=hits[0],key=Object.keys(hit.delta).find(k=>canon(k)===canon(anchor))
  if(!key||!hit.inside||!hit.adjacent){inconclusive('change-unlocated');continue}
  const [low,high]=hit.delta[key]
  const status=low>max_abs_ms||high< -max_abs_ms?'violated':
   low>=-max_abs_ms&&high<=max_abs_ms?'within':'uncertain'
  if(status==='uncertain')inconclusive('offset-crosses-limit')
  decisions.push({kind:c.kind,node,field:hit.field,to,anchor:key,limit:max_abs_ms,range:[low,high],status})
 }
 // Quoted numbers cannot be silently omitted or replaced by a looser number.
 for(const n of limits(expected)){
  const k=used.indexOf(n)
  if(k<0)inconclusive('numeric-limit-unbound')
  else used.splice(k,1)
 }
 if(observed.anchorRequired&&!offsets.length)inconclusive('reference-comparison-missing')
 return {issues:[...new Set(issues)],decisions,status:issues.length?'unknown':
    decisions.some(x=>x.status==='violated')?'violated':'within'}
}
