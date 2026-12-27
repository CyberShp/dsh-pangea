import {verifyMatrix} from './lineage.mjs'
import {mixedOrigins} from './manual.mjs'
import {intact} from './reading.mjs'
import {releaseConflict} from './aftercare.mjs'
// A pure checker; no I/O, case keys, fault metadata or model calls. It cannot
// insert commands or fabricate identifiers, receipts, timing terms or evidence.
import {createHash} from 'node:crypto'
import {decode,dynamic,flat,scope} from './manual.mjs'
const clients=['host','host2']
import {limits,anchored} from './time-contract.mjs'
export const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const sorted=a=>[...a].sort().join('|')
const isToken=(s,t)=>flat(s).split(/[^A-Za-z0-9_.-]+/).includes(t)
const hasBoth=s=>/(两端|双端|两个客户端|双主机|两台主机|两侧)/.test(s)
const pointAction=s=>/(推进|虚拟拍|虚拟时间)/.test(s)
export function inspect(target,plan,{checkTerms=true}={}){
 const diagnostics=[],trace=[],raw=target.steps??target.step_pairs
 const issue=(area,code,step,message,node='')=>{
  if(!diagnostics.some(d=>d.code===code&&d.step===step&&d.node===node))
   diagnostics.push({area,code,step:step||1,node,message})
 }

 if(!intact(plan,target))issue('identity','manual-changed',1,'手册、调用清单或独立复核后角色已变更。')
 const order=plan.checks.map(x=>x.step)
 for(let i=1;i<=raw.length;i++)if(order.filter(x=>x===i).length!==1||order[i-1]!==i)issue('identity','step-map',i,'原步骤与观测计划没有按序一一对应。')
 if(order.some(x=>x<1||x>raw.length))issue('identity','extra-step',1,'存在未经授权的原文外步骤。')
 if(plan.target_key&&plan.target_key!==(target.target_key||target.projection_id))issue('identity','wrong-target',1,'计划目标与原用例不相符。')
 for(const block of plan.checks){
  const step=block.step
  if(!block.proof?.length||![block.decide,block.method,block.subject].every(x=>x?.trim()))issue('identity','empty-step',step,'缺少方法、对象、判据或取证清单。')
  for(const [index,q] of (block.proof||[]).entries()){
   const x=decode(plan,q)
   if(!x){
    issue('identity','capability',step,'该请求与索引中的单一接口用途无法绑定。请逐字核实手册和调用位置；不同动作应分项，确认和分页留在原动作内。确实没有能力时保持阻断。请求位置 '+(index+1)+'。',q.target);continue
   }
   trace.push({...x,step,index,at:trace.length})
  }
 }
 const conflict=new Set(mixedOrigins(plan))
 for(const c of plan.checks)for(const q of c.proof){
  for(const r of plan.index.map)if(conflict.has(r.index)&&q.target===r.node&&q.command===r.command)
   issue('identity','mixed-argument-source',c.step,'本接口与申请、回收使用相同参数槽。已知的受测名称必须写原文，不能用现场编号变量。请核对同名参数槽的全部用处，保留现场回执的身份核对，不改变操作。',q.target)
 }
 for(const q of trace)if(conflict.has(q.indexKey))
  issue('identity','mixed-argument-source',q.step,'手册同一参数位置在创建和清理时用原用例的已知名称，这里用了现场分配的编号变量。请核对该接口参数来源。已知名称按原文写，现场编号只用于确实要求编号的参数。不得改变目标或放宽身份核对。',q.node)
 const all=role=>trace.filter(x=>x.role===role)
 const creates=all('create'),c=creates[0],reg=all('register'),drop=all('release'),end=drop[0]
 const name=c?.object
 for(const q of all('noop')){
  const event=trace.find(x=>x.at>q.at&&x.role!=='clock'&&x.role!=='poll'&&x.node===q.node)
  const block=plan.checks.find(x=>x.step===q.step)
  if(!event?.autoRestore||event.step!==q.step||!event.autoQuote?.trim()||!block?.method?.trim()||all('noop').filter(x=>x.node===q.node).length!==1)
   issue('cleanup','invalid-noop',q.step,'无回滚说明只能关联已知自恢复动作，需要明确原因，也不能代替资源回收。',q.node)
 }
 const baseline=all('inventory').find(x=>x.at<(c?.at??Infinity))
 if(!c||(!c.multiple&&creates.length!==1))issue('identity','creation-count',c?.step||1,'需要唯一的受测资源创建来源，不可重建。')
 if(c){
  if(!name||name!==plan.index.name)issue('identity','name-binding',c.step,'对象未绑定。')
  if(!isToken(raw[c.step-1]?.action,name)||dynamic(name))issue('identity','original-object',c.step,'创建名称没有绑定到原用例同一步授权的名称。')
  for(const x of trace){
   if(x.object&&x.object!==name)issue('identity','mixed-object',x.step,'此请求还涉及其他对象，超出本轮单对象权限，连单独读取其他对象也不能放行。若可只用授权的完整基线核验则据此修订，否则应阻断。',x.node)
   if(!['inventory','create','register'].includes(x.role)&&x.at<c.at)issue('identity','unbound-use',x.step,'取得本轮身份前出现了对对象的操作。',x.node)
   if(x.uid&&!dynamic(x.uid)||x.session&&!dynamic(x.session))issue('identity','literal-dynamic-id',x.step,'现场分配的对象身份不能写成固定值。',x.node)
   if(x.member&&x.step&&['suspend','resume'].includes(x.state)&&dynamic(x.member))issue('identity','unbound-member',x.step,'成员序号必须有可追溯来源。',x.node)
  }
  for(const key of ['uid','session','member']){
   const uses=trace.filter(x=>x[key]!==undefined)
   if(new Set(uses.map(x=>x[key])).size>1)
    for(const z of uses.filter(x=>x[key]!==uses[0][key]))issue('identity','different-'+key,z.step,'同一个身份在引用链中发生变化，核实首个身份来源。',z.node)
  }

 }
 if(!baseline||trace[0]?.role!=='inventory')issue('cleanup','no-baseline',c?.step||1,'未先取得原有资源完整基线。')
 if(reg.length!==1)issue('cleanup','host-registration',c?.step||1,'宿主回收登记缺少唯一的可检查动作。文字说明不能确定登记顺序。')
 if(!drop.length)issue('cleanup','release-missing',raw.length,'缺少主动释放回执。')
 if(drop.slice(1).some((r,i)=>!r.idempotent||r.cmd!==end.cmd||r.node!==end.node||r.step!==end.step||trace.slice(drop[i].at+1,r.at).some(x=>x.role!=='inventory')))
  issue('cleanup','unsafe-repeat',end.step,'同一步重复幂等回收须同对象、同范围，中间只能盘点。')
 for(const g of reg){
  if(!(baseline?.at<g.at&&g.at<c?.at))issue('cleanup','registration-order',g.step,'登记必须以已核实的空闲基线为前提，且早于首次创建。')
  if(g.object!==name||g.node!==c?.node||g.cmd!==end?.cmd)issue('cleanup','registration-scope',g.step,'兜底、主动释放或受测对象的范围不一致。',g.node)
 }
 if(end){
  if(end.object!==name||end.node!==c?.node)issue('cleanup','release-scope',end.step,'释放范围与本次创建不一致。')
  if(trace.some(x=>x.at>end.at&&!['inventory','release'].includes(x.role)))issue('cleanup','late-use',end.step,'有依赖原对象的取证或变更排在释放之后。')
  if(!trace.some(x=>x.at>end.at&&x.role==='inventory'&&x.cmd===baseline?.cmd))issue('cleanup','restore-check',end.step,'释放后缺少与基线同范围的完整复查。')
 }
 const events=all('event'),event=events[0]
 const declared=plan.terms||[]
 scope(target,plan,trace,declared,issue,checkTerms)
 for(const d of releaseConflict(plan))issue(d.area,d.code,d.step,'本次资源首次主动释放成功后该对象的操作通道即关闭。不能再由执行者主动释放。宿主会在退出后单独履约。请核对原始预期、执行者和宿主的各自职责。')
 const temporalNeed=raw.findIndex(q=>/整个.{0,16}期间|全程.{0,12}读|提交前.+提交阶段/.test(q.expected))
 if(events.length>1||(!event&&(all('subscribe').length||temporalNeed>=0)))
  issue('window','event-count',event?.step||temporalNeed+1||1,'时间证据没有唯一匹配的事件。')
 if(event){
  const {step}=event, exp=raw[step-1]?.expected||''
  if(temporalNeed>=0&&step!==temporalNeed+1)issue('window','misplaced-event',step,'事件步骤与时间要求的原文位置不匹配。')
  const matches=declared.filter(x=>x.step===step),t=matches[0]
  let required=t?.nodes||[]
  if(hasBoth(exp))required=[...clients]
  if(!required.length)required=[...new Set(all('subscribe').map(x=>x.node))]
  if(!required.length)issue('readiness','no-sources',step,'持续观察没有受测端或订阅。')
  if(checkTerms&&(!t||matches.length!==1||declared.length!==1))issue('window','time-requirement',step,'未把相关原始时间要求唯一绑定到该步骤。')
  if(t&&checkTerms){
   if(t.expected!==exp||!t.nodes.length||new Set(t.nodes).size!==t.nodes.length||sorted(t.nodes)!==sorted(required)||t.nodes.some(n=>!clients.includes(n)))
    issue('window','time-source',step,'独立审查的时间范围、端点和原始预期没有绑定。')
   const used=[],given=limits(exp)
   if(t.max_interval_ms!==-1&&given.length>1&&/区间|采样|每段/.test(exp)){
    const claims=exp.match(/(?:区间长度|单段时长|采样间隔|每段时长)[^\d。，,]{0,12}[\d.]+\s*(?:毫秒|ms|秒|s)/g)||[]
    if(claims.length===1&&limits(claims[0])[0]!==t.max_interval_ms)
      issue('window','ambiguous-limits',step,'统计区间上限和状态时差不是同一条件，数值与原句不符。')
   }
   if(t.max_interval_ms!==-1){
    if(!anchored(exp,t.interval_quote,t.max_interval_ms))issue('window','interval-citation',step,'统计区间上限在原文没有依据。')
    else used.push(t.max_interval_ms)
   }
   const offsets=t.offsets||[]
   if(plan.index.fragments.some(q=>q.type==='window'&&q.mask.includes('{anchor}'))&&!offsets.length)issue('window','missing-relation',step,'参考事件与状态变化的关系未定义，需核对原文。')
   const keys=offsets.map(x=>[x.node,x.field,x.to,x.anchor].join('|').toUpperCase())
   if(new Set(keys).size!==keys.length)issue('window','conflicting-declaration',step,'同一端、同一状态变化存在重复或相互冲突的参考时间关系。')
   for(const v of offsets){
    const exact=v.kind==='boundary'
    if(!t.nodes.includes(v.node)||!v.field||!v.to||!v.anchor||!plan.index.fragments.some(q=>q.type==='window'&&q.mask.includes('{anchor}'))||
       !anchored(exp,v.quote,v.max_abs_ms,exact)||!isToken(exp,v.to)||!['STATE','VALUE'].includes(flat(v.field).toUpperCase())||
       (exact&&(!v.from||!v.quote.includes(v.from)||v.to===v.from||limits(v.quote).length)))
     issue('window','unbound-relation',step,'核对原文和设备字段。节点应当产出被观测状态，状态值必须出现在原预期中，时间参照必须来自独立的设备事件。',v.node)
    if(!exact)used.push(v.max_abs_ms)
   }
   if(sorted(used)!==sorted(given))issue('window','missing-limit',step,'原文的时间限值未逐一绑定或被替换。')
  }
  const scans=all('subscribe')
  if(!required.length||sorted(required)!==sorted(scans.map(x=>x.node)))issue('readiness','source-mapping',step,'已选采集端与需覆盖的端点不一一对应。')
  for(const node of new Set([...required,...scans.map(x=>x.node)])){
   const local=trace.filter(x=>x.node===node),sub=local.filter(x=>x.role==='subscribe')
   const task=sub[0],polls=local.filter(x=>x.role==='poll')
   if(sub.length!==1||!(task.at<event.at)||task.object!==name)issue('readiness','subscription',step,'事件前没有唯一对应本轮对象的采集任务。',node)
   if(!task||!polls.some(x=>x.at>task.at&&x.at<event.at))issue('readiness','missing-ready',step,'启动回执不能证明已就绪。事件前缺少该端对应任务的就绪回执。',node)
   if(task&&polls.some(x=>x.at<task.at))issue('readiness','poll-before-start',task.step,'回读早于对应订阅建立。',node)
   if(!polls.some(x=>x.at>event.at&&x.at<(end?.at??0)))issue('window','no-terminal-data',step,'释放前缺少事件受理后的采集终态回执。',node)
   if(!local.some(x=>x.role==='clock'&&x.at<event.at)||!local.some(x=>x.role==='clock'&&x.at>event.at&&x.at<(end?.at??0)))issue('window','missing-clock-side',step,'缺少跨时钟窗口前后的校准依据。',node)
   if(local.some(x=>x.role==='stop'&&!polls.some(p=>p.at>event.at&&p.at<x.at)))issue('cleanup','stop-before-drain',step,'停止任务排在末次取证之前。',node)
  }
  if(!all('terminal').some(x=>x.at>event.at&&x.at<(end?.at??0)&&x.object===name))issue('window','controller-boundary',step,'缺少本次事件完成页及窗口边界来源。')
 }

 if(!event&&declared.length)issue('window','time-source',declared[0].step,'无物理时间观测事件却声明了连续测时。')
 if(!event){
  for(const x of trace.filter(q=>['poll','subscribe','clock','stop'].includes(q.role)))
   issue('window','orphan-observation',x.step,'观察任务缺少与其相关的事件。',x.node)
 }
 // A virtual advance moves time. Read-only results must discriminate each requested point.
 for(const [i,original] of raw.entries()){
  const s=i+1,events=trace.filter(x=>x.step===s)
  if(pointAction(original.action)){
   const ticks=events.filter(x=>x.role==='advance')
   if(!ticks.length)issue('window','advance-missing',s,'原操作要求推进虚拟时间，但缺少对应动作。')
   const counts=[...original.action.matchAll(/(\d+)\s*个?\s*(?:虚拟)?(?:拍|轮)/g)].map(m=>Number(m[1]))
   if(counts.length&&ticks.reduce((a,x)=>a+Number(x.count),0)!==counts.reduce((a,x)=>a+x,0))
     issue('window','virtual-count',s,'虚拟时间推进量和原操作不一致。')
   for(const x of ticks){
    const next=events.find(q=>q.at>x.at&&['advance','write','release','change'].includes(q.role))
    if(!x.stateReceipt&&!events.some(q=>q.role==='read'&&q.at>x.at&&q.at<(next?.at??Infinity)))issue('window','point-missing',s,'虚拟时间变化后没有独立状态证据，下次推进会覆盖该时点。',x.node)
   }
   if(/一轮.+一轮|各.{0,3}一轮/.test(original.action)&&(ticks.length<2||ticks.some(t=>t.count!=='1')))issue('window','points-collapsed',s,'多个要求分开观察的时间点被合并或跳过。')
  }
  for(const x of events.filter(q=>q.role==='write')){
   const z=trace.find(r=>r.at>x.at&&['change','write','event','release','advance'].includes(r.role))
   if(!trace.some(q=>q.role==='read'&&q.at>x.at&&q.at<(z?.at??Infinity)))issue('identity','readback',s,'操作回执仅能证明受理，缺少下一次变更前的独立回读。',x.node)
  }
 }
 verifyMatrix(target,plan,issue)
 const shape={domain:target.domain,object:name,baseline:baseline?.cmd,cleanup:end?.cmd,trigger:event?.cmd,sources:all('subscribe').map(q=>q.node),reviewedSteps:raw.length}
 return {ok:diagnostics.length===0,planHash:hash(plan),diagnostics,shape,trace}
}
