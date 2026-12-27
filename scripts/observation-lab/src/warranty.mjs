import {fitsRecord} from './row-shape.mjs'
// Read-only, untrusted handbook input. A promise is useful only for an
// unchanged existing object. Never use it to infer a value in a run, or
// to fill a hole in observation. One unambiguous fixed record is supported.
import {flat} from './manual.mjs'
const anchor=/(?:常驻|既有|固有|永久|原有|基线|resident|permanent|baseline)/iu
const neg=/(?:可能|有时|只在|仅当|部分|或许|不保证|不一定|未必|永不|并非|并不|未保证|可以不|不一定|不递减|不增|否认|除非|不会|不增加|不递增|不发生|有可能|偶尔|例外|除外|除非|有条件|通常|示例|可选|假设|如果|有机会|可重置|可回退|回绕|不总|may\b|might\b|can\b|except\b|sometimes\b|example\b|only if\b)/iu
const universal=/(?:所有|任一|任何|每次|只要|一旦|都会|必然|总会|其他(?:变化|变更|修改|更改|改动)会|every\b|each\b|any\b|always\b)/iu
const change=/(?:变化|变更|更改|改变|改动|修改|更新|写入|change|modif|update|write)/iu
const mono=/(?:递增|递减|加一|增加|减一|只增|只减|increment|advance|increase|monotonic)/iu
const guarantee=t=>!neg.test(t)&&universal.test(t)&&change.test(t)&&mono.test(t)&&t.search(change)<t.search(mono)
const sentences=text=>(flat(text).match(/[^。；;!?！？\n]+[。；;!?！？]?/gu)||[]).map(s=>s.trim()).filter(Boolean)
const terms=x=>x.match(/[\p{Script=Han}]{2,}/gu)?.flatMap(w=>Array.from(w.slice(1),(_,i)=>w.slice(i,i+2)))||[]
const counter=(t,decl)=>{
 const ascii=Array.from(t.matchAll(/(?:^|[^\w.-])([A-Za-z][\w.-]{1,60})(?![\w.-])/gu),x=>x[1])
 const numbers=t.match(/(?<![\w.])\d+(?![\w.])/gu)||[]
 if(!ascii[0]||numbers.length!==1||t.indexOf(ascii[0])>=t.indexOf(numbers[0],t.indexOf(ascii[0])+ascii[0].length))return null
 const descriptor=t.slice(t.indexOf(ascii[0])+ascii[0].length,t.lastIndexOf(numbers[0]))
 const word=terms(descriptor.replace(/^[，、的：: ]+/u,'').replace(/(?:是|为|等于|为值|[，：: ])+$/u,'')).find(s=>decl.includes(s))
 if(!word)return null
 return {object:ascii[0],literal:numbers[0],metric:word}
}
export function promises(materials,base){
 if(!base||base.role!=='inventory'||base.slot!==1)return []
 const doc=materials[base.doc-1]?.text
 if(!doc)return []
 const out=[],lines=doc.split(/\r?\n/u)
 const inspect=(text,line,header)=>{
  const list=sentences(text)
  if(neg.test(text)&&header)return
  for(let k=0;k<list.length;k++){
   const sentence=list[k]
   if(!guarantee(sentence))continue
   const head=anchor.test(sentence)?sentence:list[k-1]
   if(!head||!anchor.test(head)||neg.test(head))continue
   if(header&&!/(?:只有|仅有|唯一|仅含|仅包括|only\b|sole\b)/iu.test(head))continue
   const ref=counter(head,base.declaration)
   if(!ref)continue
   const scope=head===sentence?sentence:head+sentence
   const effect=sentence.slice(sentence.search(change))
   if(/[a-zA-Z][a-zA-Z0-9_.-]+/u.test(effect)&&!effect.includes(ref.object))continue
   if(!effect.includes(ref.metric)&&!/(?:号|其|该|它|此)/u.test(effect))continue
   if(header&&(!sentence.includes(ref.metric)||!/(?:该|其|它)/u.test(sentence)&&!sentence.includes(ref.object)))continue
   if(!flat(text).includes(scope))continue
   const rest=list.slice(k+1).join('')
   if(neg.test(rest)||/(?:但是|不过|重置|回退|清零|溢出|回绕|wrap|reset)/iu.test(scope+rest))continue
   out.push({doc:base.doc,line,header,scope,sentence,...ref})
  }
 }
 inspect(base.declaration,base.line,false)
 // Only front matter before the first command section. A sentence in
 // any other command's declaration cannot furnish a global warranty.
 for(let i=0;i<base.line-1;i++){
  const t=lines[i]?.trim()
  if(!t||/^(?:---|#|name:|description:)/u.test(t))continue
  if(/(?:\b(?:SSH|exec|PTY|API)\b|^[a-zA-Z][\w.-]*[\t ]+\S+|\S[ \t]{2,}\S)/u.test(t))break
  if(/^\p{Script=Han}/u.test(t)&&anchor.test(t))inspect(t,i+1,true)
 }
 return out.length===1?out:[]
}
export function resolve(offers,clause,quote){
 const s=flat(quote)
 if(!clause||!/(?:不变|未变|不受影响|不影响|无变|未改|没有发生变化|没有变化|保持|不受改动|未受|未发生变化|无改动|一致|相同|未改变|没有改变|原样|不被|unchanged|unaffected)/iu.test(clause.text)||!s||!guarantee(s))return null
 const hits=offers.filter(x=>x.scope.includes(s)&&s.replace(/[。；;]$/u,'').includes(x.sentence.replace(/[。；;]$/u,'')))
 if(hits.length!==1)return null
 const subject=anchor.test(clause.text)||/(?:其他|原有|目录|清单|原先|既存|原来|旧有|原条目|现有)/u.test(clause.text)||clause.text.includes(hits[0].object)
 return subject?hits[0]:null
}
// Program checks ONE observed list before any registration or mutation.
// No readings or identifiers are synthesized. A subsequent host check
// still requires distinct new receipts and exact agreement of all three.
export function matchesInitial(offer,body,footer,declaration=''){
 return fitsRecord(offer,declaration,body,footer)
}
export function matchesBaseline(offer,bodies,footer,declaration=''){
 return bodies.length===3&&new Set(bodies).size===1&&matchesInitial(offer,bodies[0],footer,declaration)
}
export function verifyInitial(plan,rows){
 const certs=plan?.matrix?.invariants||[]
 if(!certs.length)return {ok:true,required:false}
 const list=plan.matrix.slots?.[0]
 const footer=plan.index.fragments.find(x=>x.type==='baseline')?.mask
 if(!rows.length||!list||list.role!=='inventory'||list.stage!=='worker'||list.slot!==1)return {ok:false,required:true}
 for(const v of certs){
  const claim=plan.matrix.clauses?.find(x=>x.clause===v.clause)
  const offer=resolve(list.offers||[],claim,v.quote)
  if(!offer||v.before!==list.slot||claim.step!==v.step||JSON.stringify(offer)!==JSON.stringify(v.ref))return {ok:false,required:true}
  for(const r of rows){
   if(!r||r.target!==list.target||r.command!==list.command||r.kind!=='exec'||r.phase!=='worker'||
    r.success!==true||r.blocked||r.timed_out||r.exit_code!==0||!r.command_id||!matchesInitial(offer,r.stdout,footer,list.declaration))
    return {ok:false,required:true}
  }
 }
 return {ok:true,required:true,clauses:[...new Set(certs.map(c=>c.clause))],receipts:rows.map(r=>r.command_id)}
}
