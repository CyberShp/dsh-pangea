import {promises,resolve,matchesBaseline} from './warranty.mjs'
// A field can be attached only to a proposed, documented observation at
// the right step. All claim ids and request slots are local plan positions.
// They are never printed or injected into a device's terminal or sample.
import {flat,hash,decode,command,plain,identity} from './manual.mjs'
import {verifyRules,ruleSchema,guidance} from './interval-facts.mjs'
import {lastCheck} from './post.mjs'
export const streamGuide=guidance
export const method='原始断言请区分下列类型。身份归属通过同一条命令实际收到的标识核对，手册关于整体身份的说明可以支持此检查，必须有本步骤同一节点的实测。单条说明没有列举全部回包格式时，field 可摘本命令具有所需功能的原文，不得借用其他命令声明。若是现场才可判清的前提，先用本计划中已授权的操作实测，缺少证据时不得通过。若使用 offers 的保证，在 invariants 绑定对应的每个原句，框架在登记及创建前强制执行首个清单只含被保证单个对象和读数的前提，检查不过则不允许继续。不必为并不在清单中的假想对象索取读数，仍须核对保证是否确实覆盖该原有对象的相关改变。没有普遍保证时仍须原始要求的实测。'+'输出要紧凑，同一断言内每个 slot 只出现一次，多个字段共用同一来源时只摘一句并合并 required。只有在证明既有资源未改动且需要引用单向变化保证时才填 invariants，clause 取原句编号，quote 从首个清单的 offers 中逐字复制整条 scope。offers 为检索候选，可能不适用，需根据原始手册独立核实覆盖范围和因果关系。运行时将强制核对唯一原有对象和读数、前后清单与宿主复查。适用此项时程序会自动关联三个时间点，无须为这个证明再索要中途清单，不要将末步的 slot 写进其他步骤。若原文只要求前后状态相同，可直接比较，不必推定全程。无可靠依据不得填写。这些保证不能推断本轮业务的内容或连续性。'+ 'slots 中 stage=registration 指执行前宿主登记，cleanup 是执行者退出后的宿主回收，post_check 是宿主完成后实际再取一次清单。这些全由运行时自动取证，不缺执行者的 proof，也不得让执行者代做。基线比较可结合前后查询，选本步骤有的观测位置，跨步骤核查不必复制其他步骤的命令。每个命令的示例表示能输出该字段，必须现场取值，不能假定实际值等同示例。材料未规定的缺测条件不要扩展。'+'逐项审查资料、计划与原始预期的对应关系。clauses 是按原文编号的断言。slots 为已提议的请求或宿主检查及其手册声明。对每个 clause 给一条记录。sources 列出该断言所需的本步骤实际取证位置 slot，多个节点和不同字段需分别引用。field 从此 slot 的 declaration 中逐字摘录有关输出含义或功能的短语，禁止从其他命令借字段。已在原步骤中提到的基线可用于比较，但必须列出这个步骤重新获取的证据。不要把命令参数、历史帧和输入当测量值。required 仅填该 slot 实际回显按预期应逐字含有的独立字母数字值，必须是该 clause 原文中的正向明确常量，不填时间阈值、例值、字段名、推断、否定词、参数或文字描述，不确定或不适用则用空数组。宿主兜底与清单复查由宿主在执行者交卷之后完成。faults 报告计划缺少原文要求的直接证据或额外要求接口未提供的字段，逐条列原步骤 step、冲突的计划原文 excerpt 和原因 reason。仅在原句真的要求该来源时才判冲突。多命令联合取证是允许的。执行前不需要现场观测值。不要给出通过或失败结论。'
export const schema=(obj,arr,str,num,timed=false)=>obj({
 ...(timed?{intervalRules:ruleSchema(obj,arr,str,num)}:{}),
 invariants:arr(obj({clause:num,quote:str})),
 bindings:arr(obj({clause:num,sources:arr(obj({slot:num,field:str,required:arr(str)}))})),
 faults:arr(obj({step:num,excerpt:str,reason:str}))
})
// A declaration begins with a literal command signature. Resolve its
// whole syntax, never a similar substring, description or another row.
const wild=/^([\p{L}\p{N}._:/-]*=?)(?:\[[^\[\]]+\]|\{[^{}]+\}|<[^<>]+>|\([^()]+\))$/u
const split=s=>s.trim().split(/\s+/)
const tokens=s=>flat(s).split(/[^a-zA-Z0-9_.-]+/u).filter(Boolean)
const tok=(s,w)=>tokens(s).includes(w)
function match(sig,call){
 const a=split(sig),b=split(call)
 return a.length===b.length&&a.every((word,i)=>{
  const p=word.match(wild)
  return p? i>0&&b[i].startsWith(p[1])&&/^(?:[\p{L}\p{N}_.:+/-]+|\$[\w]+)$/u.test(b[i].slice(p[1].length)):word===b[i]
 })
}
export function declaration(materials,q){
 if(!q?.command)return null
 const base=command(q.command).split(' -> ')[0],hits=[]
 for(const [i,x] of materials.entries()){
  for(let [k,row] of x.text.split(/\r?\n/).entries()){
   const text=row.trim().replace(/^[-*•]\s+/u,'').replaceAll(String.fromCharCode(96),'')
   if(!text.startsWith(split(base)[0]+' '))continue
   const parts=split(text),n=split(base).length,sig=parts.slice(0,n).join(' ')
   if(!match(sig,base)||parts.length===n)continue
   const rest=flat(text).slice(sig.length).trimStart()
   if(!/^(?:[\p{Script=Han}—：]|[a-zA-Z]+)/u.test(rest)||/^[-<({\[]/u.test(rest))continue
   // Fixed parameters written after the object are not optional.
   const syntax=text.split(/\s{2,}|[：—]/u)[0]
   if(syntax!==text&&flat(syntax)!==sig&&!/[\p{Script=Han}]/u.test(flat(syntax).slice(sig.length)))continue
   hits.push({doc:i+1,line:k+1,syntax:sig,declaration:rest})
  }
 }
 return hits.length===1?hits[0]:null
}
function statements(target){
 const out=[]
 for(const [i,step] of target.steps.entries()){
  for(const s of step.expected.match(/[^。；;\n]+[。；;]?/gu)||[]){
   const text=s.trim()
   if(text)out.push({clause:out.length+1,step:i+1,text})
  }
 }
 return out
}
export function layout(target,plan,materials){
 const slots=[],clauses=statements(target),issues=[]
 const ref=(q,s)=>s?declaration(materials,s):declaration(materials,q)
 let cut=false
 const track=new Map()
 for(const c of plan.checks){
  for(const [pos,q] of c.proof.entries()){
   const x=decode(plan,q)
   if(q.kind==='bg-start')track.set(q.target,q)
   if((q.kind==='register-cleanup'&&!q.command)||q.kind==='bg-stop'||q.kind==='bg-start')continue
   if(x?.role==='event')cut=true
   const link=ref(q,q.kind==='bg-read'?track.get(q.target):null)
   if(!link){issues.push({step:c.step,code:'declaration',node:q.target,message:'未找到同一条完整语法声明。请核对原请求 '+q.command+'、调用节点和参数个数。'});continue}
   const stage=q.kind==='register-cleanup'?'registration':q.kind==='bg-read'?(cut?'complete':'ready'):'worker'
   const row={slot:slots.length+1,step:c.step,pos:pos+1,target:q.target,kind:q.kind,command:q.command,stage,role:x?.role||'other',...link}
   if(!x)issues.push({step:c.step,code:'unbound-source',node:q.target,message:'必须能从单一请求追溯到已核实的命令。'})
   if(row.role==='inventory'&&/(?:删除|重置|清空|下发|释放|写入|覆盖|移除|启动|修改|解除|创建|\b(?:delete|update|drop|write|destroy|remove|reset)\b)/iu.test(row.declaration))
    issues.push({step:c.step,node:q.target,code:'inventory-effect',message:'完整清单原文可能有副作用，禁止重复执行。'})
   if(stage==='registration')row.declaration+=' 宿主在创建前登记此命令、目标和时间，保留登记至履约。'
   slots.push(row)
  }
 }
 const q=lastCheck(plan)
 if(q){
  const end=slots.at(-1)
  const active=slots.findLast(x=>x.role==='release')
  if(q.embedded)slots.pop()
  if(active)slots.push({...active,slot:slots.length+1,pos:0,stage:'cleanup',declaration:active.declaration+' 宿主在执行者退出后按登记实际重复执行，提供回执和退出码。'})
  slots.push({...end,slot:slots.length+1,step:q.step,stage:'post_check',pos:0})
 }
 if(!q)issues.push({step:target.steps.length,code:'post-source',node:'',message:'回收后必须能核实完整清单。最后一步需先主动回收，再执行与基线相同的只读清单。不另列宿主回收命令。'})
 if(slots[0]?.role==='inventory')slots[0].offers=promises(materials,slots[0])
 return {clauses,slots,issues}
}
function fingerprint(target,plan){
 return hash({target,checks:plan.checks,terms:plan.terms,attestation:plan.index.attestation,fragments:plan.index.fragments})
}
export function bindSources(target,plan,materials,answer){
 const {clauses,slots,issues}=layout(target,plan,materials),malformed=[]
 const rows=[],faults=answer.faults||[]
 const bad=(clause,slot,why)=>malformed.push({clause,slot,why})
 for(const u of clauses){
  const refs=answer.bindings?.filter(x=>x.clause===u.clause)
  if(refs?.length!==1||!refs[0].sources?.length){
   if(!faults.some(f=>f.step===u.step))bad(u.clause,0,'每个原始断言需要一组非空的对应来源。')
   continue
  }
  for(const r of refs[0].sources){
   const s=slots.find(q=>q.slot===r.slot)
   if(!s||s.step!==u.step){bad(u.clause,r.slot,'须来自本步骤。引用基线时列本阶段重查的命令。');continue}
   if(!flat(r.field)||!s.declaration.includes(flat(r.field))){bad(u.clause,r.slot,'字段或功能短语必须逐字来自当前 slot 的 declaration，不能拼接。');continue}
   if(!Array.isArray(r.required)||r.required.some(t=>!t||!tok(u.text,t)||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(t))){
    bad(u.clause,r.slot,'required 可为空，只可填写断言原文的独立字母数字常量。');continue
   }
   rows.push({clause:u.clause,slot:s.slot,step:s.step,field:flat(r.field),required:[...new Set(r.required)]})
  }
 }
 if(answer.bindings?.some(x=>!clauses.some(u=>u.clause===x.clause)))bad(0,0,'存在多余断言。')
 for(const f of faults){
  const check=plan.checks.find(c=>c.step===f.step)
  if(!check||!f.reason?.trim()||!f.excerpt?.trim()||![check.subject,check.method,check.decide,...check.proof.map(p=>p.command),target.steps[f.step-1].expected,target.steps[f.step-1].action].some(t=>flat(t).includes(flat(f.excerpt)))){
   bad(0,0,'faults 必须有原步骤号，excerpt 连续摘录该步 method、decide、command 或原要求，reason 描述具体冲突。');continue
  }
  issues.push({step:f.step,code:'unsupported-field',node:'',message:f.excerpt+' — '+f.reason})
 }
 const invariants=[]
 for(const inv of answer.invariants||[]){
  const c=clauses.find(r=>r.clause===inv.clause)
  const base=slots.find(s=>s.role==='inventory')
  const final=slots.find(s=>s.stage==='post_check')
  const s=flat(inv.quote)
  const ref=resolve(base?.offers||[],c,s)
  if(!c||!base||!final||!ref||base.command!==final.command||base.target!==final.target||base.line!==final.line||base.doc!==final.doc||
     !slots.some(x=>x.stage==='worker'&&x.role==='inventory'&&x.step===final.step&&x.command===base.command&&x.target===base.target)){
    bad(inv.clause,base?.slot||0,'只有已核实的既有资源不变性可使用首个清单 offers 中完整适用的因果引文，其他原句用实际同阶段证据。');continue
  }
  invariants.push({step:c.step,clause:inv.clause,quote:s,before:base.slot,after:final.slot,ref})
 }
 const intervalRules=answer.intervalRules||[]
 verifyRules(plan,target,intervalRules,(s,w)=>bad(0,s,w))
 const contents={invariants,intervalRules,source:fingerprint(target,plan),manual:hash(materials),answer:hash(answer),clauses,slots,rows,issues,malformed}
 return {...contents,stamp:hash(contents)}
}
export function verifyMatrix(target,plan,issue){
 const m=plan.matrix
 const fail=(s,w)=>issue('mapping','field-source',s,w)
 if(!m){fail(1,'声明未核实。');return}
 const {stamp,...o}=m
 if(hash(o)!==stamp||o.manual!==plan.index.manualHash||o.source!==fingerprint(target,plan)||hash(statements(target))!==hash(o.clauses)){
  fail(1,'字段清单或原目标已经变化。');return
 }
 for(const r of m.issues)issue('mapping',r.code,r.step,r.message,r.node)
 if(m.issues.some(u=>['post-source','declaration','unbound-source'].includes(u.code)))return
 verifyRules(plan,target,m.intervalRules,fail)
 if(m.malformed.length&&!m.issues.length)fail(1,'字段引文或断言映射不合规。')
 for(const v of m.invariants){
  const q=m.clauses.find(x=>x.clause===v.clause)
  const cert=resolve(m.slots[0].offers||[],q,v.quote)
  if(!q||!cert||hash(cert)!==hash(v.ref)||v.step!==q.step||m.slots[0].slot!==v.before||m.slots.at(-1).slot!==v.after)
   fail(v.step,'原文、范围或首末清单映射有误。')
 }
 const ids=new Set(m.rows.map(r=>r.clause))
 for(const r of m.clauses)if(!ids.has(r.clause))fail(r.step,'未找到字段来源。')
 for(const row of m.rows){
  const s=m.slots.find(x=>x.slot===row.slot)
  if(!s||!row.field||!s.declaration.includes(row.field)||s.step!==row.step||m.clauses.find(x=>x.clause===row.clause)?.step!==s.step)
    fail(row.step,'断言、请求和字段未绑定在同一步。')
 }
 if(m.slots.filter(x=>x.stage==='post_check').length!==1)fail(target.steps.length,'宿主回收后的独立基线未锁定。')
 // A calibration before the end page could still be in the observation
 // interval. Require one per observed clock after the completed event.
 for(const s of m.slots.filter(x=>x.role==='terminal')){
  for(const node of new Set(m.slots.filter(x=>x.stage==='complete').map(x=>x.target))){
   if(!m.slots.some(t=>t.role==='clock'&&t.target===node&&t.slot>s.slot))
    issue('window','clock-after-terminal',s.step,'该端缺少完成页之后的校准，不能在事件尚未结束时把授时当作终态。',node)
  }
 }
}


// Read the reply after the last input. Do not use preceding pages,
// animated progress, the input echo or the returned prompt as field values.
export function observation(r,source){
 if(!r)return ''
 if(r.kind!=='interactive')return String(r.stdout||'').split(/\r?\n/).map(flat).filter(Boolean).join('\n')
 const parts=source.terminalSource?.find(f=>f.command_id===r.command_id)?.chunks||[]
 const pos=parts.findLastIndex(f=>f.direction==='send')
 if(pos<0)return ''
 const unpack=a=>plain(Buffer.concat(a.map(q=>Buffer.from(q.bytes,'base64'))).toString())
 const start=unpack(parts.slice(0,parts.findIndex(x=>x.direction==='send'))).split(/[\r\n]/).at(-1).trim()
 const send=flat(unpack([parts[pos]]))
 const visible=unpack(parts.slice(pos+1)).split(/\r?\n/).map(t=>flat(t.split('\r').at(-1))).filter(Boolean)
 if(!start||visible.pop()!==start)return ''
 if(visible[0]===send)visible.shift()
 return visible.join('\n')
}
const usable=r=>r&&r.success===true&&!r.timed_out&&!r.blocked&&(r.exit_code===0||r.kind==='bg-read'&&r.exit_code==null)
function hasValue(text,required){
 const q=required.replace(/[.*+?^$()|[\]\\]/g,'\\$&')
 return new RegExp('(^|[^a-zA-Z0-9_.-])'+q+'($|[^a-zA-Z0-9_.-])','u').test(text)
}
export function observeMatrix(plan,input,z){
 const proof=plan.matrix
 if(!proof)return {ok:false,rows:[],missing:[{step:1,reason:'no-claims'}]}
 const byId=new Map(input.receipts.map(x=>[x.command_id,x]))
 const used=new Set(),missing=[],rows=[],mapped=[]
 const event=input.receipts.find(x=>decode(plan,x)?.role==='event')?.seq
 for(const s of proof.slots){
  const step=z.steps.find(u=>u.id===s.step)
  const original=plan.checks.find(x=>x.step===s.step)?.proof[s.pos-1]
  if(s.stage==='registration'){
   const matches=input.registrations.filter(r=>r.command===s.command&&r.target===s.target&&r.executed_as===z.post?.cleanup)
   if(matches.length===1&&!z.ops.length&&z.post?.ok){
    const r=matches[0]
    mapped.push({slot:s.slot,id:r.event_id,body:[r.target,r.command,r.registered_at,r.executed_as].join(' ')})
   }else missing.push({step:s.step,slot:s.slot,reason:'no-registration'})
   continue
  }
  const allowed=s.stage==='cleanup'&&z.post?.ok?[z.post.cleanup]:step?.found||[]
  const candidates=allowed.map(id=>byId.get(id)).filter(r=>{
   if(!usable(r)||r.session_id!==input.session||used.has(r.command_id)||r.kind!==s.kind||r.target!==s.target)return false
   if(s.stage==='cleanup')return r.phase==='cleanup'&&z.post?.ok&&z.post.cleanup===r.command_id&&r.command===s.command
   if(s.stage==='post_check')return r.phase==='post_check'&&z.post?.ok&&z.post.receipt===r.command_id
   if(r.phase!=='worker')return false
   if(s.stage==='ready')return r.seq<event&&r.exit_code===null
   if(s.stage==='complete')return r.seq>event&&r.exit_code===0
   const want=decode(plan,original),got=decode(plan,r)
   return want?.indexKey&&got?.indexKey===want.indexKey&&(!want.uid||got.uid===z.scope.uid)
  })
  let row=s.role==='terminal'?candidates.at(-1):candidates[0]
  if(!row){missing.push({step:s.step,slot:s.slot,reason:'receipt'});continue}
  const body=observation(row,input)
  if(!body){missing.push({step:s.step,slot:s.slot,reason:'no-final-body'});continue}
  if(['read','inspect','terminal'].includes(s.role)&&(!z.scope.uid||identity(plan,{stdout:body})!==z.scope.uid))missing.push({step:s.step,slot:s.slot,reason:'final-identity'})
  used.add(row.command_id)
  mapped.push({slot:s.slot,id:row.command_id,body})
 }
 for(const r of proof.rows){
  const data=mapped.find(q=>q.slot===r.slot)
  const exists=data&&r.required.every(w=>hasValue(data.body,w))
  if(!exists)missing.push({step:r.step,clause:r.clause,slot:r.slot,reason:data?'positive-literal-unseen':'unavailable',wanted:r.required})
  rows.push({...r,receipt:data?.id||'',observed:!!exists})
 }
 const invariants=(proof.invariants||[]).map(v=>{
  const a=mapped.find(x=>x.slot===v.before),b=mapped.find(x=>x.slot===v.after)
  const active=mapped.find(x=>x.id===z.post?.active)
  const footer=plan.index.fragments.find(x=>x.type==='baseline')?.mask
  const ok=!!(a&&b&&active&&z.post?.ok&&a.id===z.post.baseline&&b.id===z.post.receipt&&
    matchesBaseline(v.ref,[a,active,b].map(s=>input.receipts.find(r=>r.command_id===s.id)?.stdout),footer,proof.slots[0].declaration))
  if(!ok)missing.push({step:v.step,reason:'baseline-invariant'})
  return {...v,first:a?.id,active:active?.id,last:b?.id,ok}
 })
 return {ok:missing.length===0,mapped,rows,invariants,missing}
}
// Only a fully attested positive can pass. A missing literal alone does not
// demonstrate a business failure. The independent audit must decide that.
export function confirmFields(plan,input,decision,audit){
 const probe=observeMatrix(plan,input,decision.structure)
 const missing=[...probe.missing]
 for(const r of probe.rows){
  const claim=audit.checks.find(x=>x.id===r.step)
  const stage=plan.matrix.slots.find(s=>s.slot===r.slot)?.stage
  if(!r.receipt||stage!=='registration'&&!claim?.receipts.includes(r.receipt))missing.push({step:r.step,clause:r.clause,slot:r.slot,reason:'audit-reference',receipt:r.receipt})
 }
 const post=decision.structure.post,review=audit.checks.find(x=>x.id===plan.checks.length)
 if(!post?.ok||![post.active,post.cleanup,post.receipt].every(id=>review?.receipts.includes(id)))missing.push({step:plan.checks.length,reason:'lifecycle'})
 return {ok:missing.length===0,rows:probe.rows,invariants:probe.invariants,missing}
}
