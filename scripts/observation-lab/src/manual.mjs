// Read only user-supplied documentation. Data selectors are literal templates;
// no model-generated regular expressions, executable code or device defaults.
import {createHash} from 'node:crypto'
export const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
export const plain=s=>String(s??'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/\x1b\][^\x07]*\x07/g,'')
export const flat=s=>plain(s).trim().replace(/\s+/g,' ')
export const command=s=>flat(s).replace(/^<wait> -> /,'')
export const dynamic=s=>/^\$[a-zA-Z_][\w]*$/.test(s)
export const key=r=>JSON.stringify([r.target,r.kind,command(r.command)])
export const ok=r=>r?.phase==='worker'&&r.success===true&&!r.timed_out&&!r.blocked&&(r.exit_code===0||(r.kind.startsWith('bg-')&&r.exit_code===null))
export function requests(plan){
 const rows=new Map()
 for(const c of plan.checks)for(const q of c.proof){
  if(q.kind==='register-cleanup'||q.kind==='bg-read'||q.kind==='bg-stop')continue
  const k=key(q)
  if(!rows.has(k))rows.set(k,{index:rows.size+1,node:q.target,kind:q.kind,command:command(q.command)})
 }
 return [...rows.values()]
}
const label=['inventory','create','release','read','write','inspect','change','advance','event','terminal','subscribe','clock','other']
export function schema(obj,arr,str,num){
 return obj({name:str,ppm:num,ppmQuote:str,interfaces:arr(obj({index:num,role:{type:'string',enum:label},citation:str,operand:str,autoRestore:{type:'boolean'},autoQuote:str,advanceCount:num,stateReceipt:{type:'boolean'}})),
    fragments:arr(obj({type:{type:'string',enum:['identity','ready','closed','clock','sample','window','baseline']},mask:str,citation:str}))})
}
export const instruction='你是手册索引员。这是执行前的接口类型检查。interactive 表示一个 SSH PTY 会话。箭头只列出按顺序发送的内容，语义为等待手册规定的对应提示才发送下一项，最后等操作结束。等待与接收字段按格式本来就不写。$变量是现场回执中的参数。不要把这些符号当作设备输入，不要索要尚未产生的实测证明。具体提示和回包由后续运行另行核实。对输入次数依实际回显而定的交互，执行前逐项判断拟发送的输入在相应提示下是否获准。没有明示固定次数时，不预测本次屏数、等待时长或完整性。运行时若未按对应提示发出输入，或执行完已列输入仍未见操作结束返回起始提示符，程序拒收该证据，不得继续发送未列的输入。手册明确规定的固定必需输入缺失、添加未经允许的输入仍算不符。只读所给材料，不用工具。requests 是从另一会话已提议的调用中去重得到的，可能并不正确。不要创作命令、改步骤、判定业务结果或假设任何实际回显。按手册给每个 index 一项，未找到依据或节点/交互不符用 other。name 为用例本轮新建资源的文字名称。各 role 按功能区分，inventory 为完整盘点，create 是本轮独立受测根资源的创建（有独立生命周期及独立清理），根资源之下的附属状态或视图操作在随根资源一起释放时按 change 或 write 分类，不得声称创建了另一个独立根资源。release 幂等释放，read 是直接从介质、源对象或实际业务通道读出的数据及其内容特征，inspect 是查询状态或配置，write 数据提交，change 瞬时状态变更，advance 推进离散时间，event 有物理起止窗口的异步刺激，terminal 读取事件记录，subscribe 驻留采集，clock 跨机授时。citation 从对应接口完整命令语法的第一个字开始逐字摘录同一行的原文，包含功能和输出语义。若操作提交后仍由设备异步运行且完成记录提供物理起止时间，应归到 event，查询该记录归到 terminal。operand 为指向该资源的原样名称或 $变量（不含命令前缀），固定的子命令、选项或常量不算资源入参，不涉及资源一律用空串。autoRestore 只在手册明确同一操作无需另行恢复且能自动还原或结束时为真。真时 autoQuote 为手册中明确说明该能力的连续原文，假时空串。advanceCount 仅填推进量，无则 0。stateReceipt 只表示推进命令本身是否给出独立可核实的变化后状态，默认 false。ppm 填手册给出的最大相对速率误差整数，ppmQuote 逐字摘录依据；无则 -1 和空串。fragments 只用于从手册中提取必要的字面片段模板，每种至多一个，citation 为含该格式的连续原句或示例。mask 是从真实输出中查找的最短无歧义字面片段，用以下花括号变量替换示例值；忽略颜色，空白折叠为单空格。无该能力则不列。严禁正则、通配符、说明文字、前后省略号或 Markdown 引号。identity 的示例优先取创建命令返回中的同一身份字段。identity 是新建及回读中设备分配的唯一身份字段，取有固定前缀的 {id}，须覆盖整个编号，包括编号本身的固定字母，定位符和分隔符放在占位符外，不要资源名称。baseline 是初始清单完整性的固定终止标记，不含动态值。ready 是订阅已建立的证明，closed 是同一流的完结标志，都要含 {id} 和节点 {node} 如有。clock 是包含本机发出 {tx}、参考端 {remote}、本机收到 {rx} 的连续文本。sample 是单个原生区间完整的行格式，起止 {left} 和 {right}，如有则成功计数 {good}、失败计数 {err}、状态或路径 {state}、数据 {value}，只用手册实际有的字段，保持实际排列与分隔符。window 是控制端已完成记录里的精确起 {begin} 止 {finish} 片段，必要的中间参照时刻用 {anchor}。这些均为设备原始格式，字段名称与命令不得翻译成别的设备语法。'
const pat=/\{([a-z]+)\}/g
const accepted=new Set('id node tx remote rx left right good err state value begin finish anchor'.split(' '))
const numeric=new Set('tx remote rx left right good err begin finish anchor'.split(' '))
const literal=s=>s.replace(/[.*+?^$()|[\]\\]/g,'\\$&')
export function selector(mask,whole=false){
 if(!mask||mask.length>256||/[\x00-\x1f]/.test(mask))throw Error('mask-bounds')
 const fields=[]
 let p='',last=0
 for(const m of mask.matchAll(pat)){
  const k=m[1]
  if(!accepted.has(k)||fields.includes(k)||m.index===last&&fields.length)throw Error('invalid-placeholder')
  fields.push(k)
  p+=literal(mask.slice(last,m.index))+(numeric.has(k)?'(-?\\d{1,14})':'([\\p{L}\\p{N}._:/-]{1,96})')
  last=m.index+m[0].length
 }
 p+=literal(mask.slice(last))
 // Adjacent punctuation is data. Never accept a truncated token for a trailing value.
 if(!whole&&last===mask.length)p+='(?![\\p{L}\\p{N}._:/-])'
 if(!whole&&mask.startsWith('{'))p='(?<![\\p{L}\\p{N}._:/-])'+p
 const re=new RegExp(whole?'^'+p+'$':p,'gu')
 return {fields,run(text){
  const result=[]
  for(const m of flat(text).matchAll(re)){
   const values=Object.fromEntries(fields.map((k,i)=>[k,numeric.has(k)?Number(m[i+1]):m[i+1]]))
   result.push(values)
   if(result.length>1024)throw Error('too-many-matches')
  }
  return result
 }}
}
export const select=(plan,type,s,whole=false)=>{
 const mask=plan.index.fragments.find(x=>x.type===type)?.mask
 if(!mask)return []
 try{return selector(mask,whole).run(s)}catch{return []}
}
export function unique(plan,type,s,whole=false){
 const found=select(plan,type,s,whole)
 return found.length===1?found[0]:null
}
export function readIndex(catalog,plan,materials,target){
 const calls=requests(plan),issues=[],manual=flat(materials.map(x=>x.text).join('\n'))
 const source=target.steps.map(s=>s.action+' '+s.expected).join('\n')
 const {name,ppm,ppmQuote,interfaces,fragments}=catalog
 const problem=(message,field)=>issues.push({message,field})
 const cite=s=>flat(s).length>=3&&manual.includes(flat(s))
 if(!name||!source.includes(name)||!/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,62}$/u.test(name))problem('名称未绑定原用例','name')
 const map=[]
 for(const c of calls){
  const rows=interfaces.filter(x=>x.index===c.index)
  if(rows.length!==1){problem('请求与索引必须一一对应',c.index);continue}
  const x=rows[0]
  if(x.autoRestore&&(!cite(x.autoQuote)||!['event','subscribe','change'].includes(x.role)))problem('自恢复声明缺少同一操作的手册依据',x.index)
  if(!(x.role==='other'&&!x.citation)&&!cite(x.citation))problem('找不到索引原文引文',x.index)
  if(x.role!=='other'){
   const args=c.command.split(' -> ')[0].match(/[\p{L}\p{N}_-]+/gu)||[]
   if(!args.length||!args.some(t=>flat(x.citation).includes(t)))problem('引用须包括调用语法',x.index)
   if(x.operand&&!c.command.includes(x.operand))problem('原始操作数未在请求中出现',x.index)
  }
  map.push({...x,...c})
 }
 if(map.length!==interfaces.length)problem('存在多余或漏列的动作','interfaces')
 if(ppm!==-1&&(!cite(ppmQuote)||ppm<0||ppm>=1e6||!new RegExp('(?:^|[^0-9])'+ppm+'(?:[^0-9]|$)').test(ppmQuote)))problem('速率误差界限缺少引文','ppm')
 for(const f of fragments){
  if(!cite(f.citation))problem('格式必须引用连续的手册原文',f.type)
  if(fragments.filter(x=>x.type===f.type).length!==1)problem('重复的字段类别',f.type)
  try{
   const m=selector(f.mask)
   const required={identity:['id'],ready:['id'],closed:['id'],clock:['tx','remote','rx'],sample:['left','right'],window:['begin','finish'],baseline:[]}
   if(!required[f.type].every(k=>m.fields.includes(k))||f.type==='baseline'&&m.fields.length)problem('片段缺少必要的占位字段或混入非固定内容',f.type)
   const tokens=f.mask.replace(pat,' ').match(/[\p{L}\p{N}_-]+/gu)||[]
   if(!tokens.every(s=>manual.includes(s)))problem('片段含手册以外字面量',f.type)
   if(f.type!=='sample'&&f.mask.replace(pat,'').trim().length<1)problem('片段没有字面识别标记',f.type)
  }catch(e){problem(e.message,f.type)}
 }
 for(const type of ['identity','baseline',...(map.some(c=>c.role==='event'||c.role==='subscribe')?['clock','sample','window','ready','closed']:[])])
  if(!fragments.some(f=>f.type===type))problem('缺少该接口的格式引文。如手册没有依据不得捏造',type)
 if(map.some(c=>c.role==='event')&&ppm===-1)problem('缺少跨时钟速率误差上界','ppm')
 return {ok:!issues.length,issues,index:{name,ppm,ppmQuote,map,fragments,manualHash:hash(materials),sourceHash:hash(target)}}
}

function dynamicBind(template,actual){
 if(!template.includes('$'))return template===actual?{}:null
 const a=template.split(' '),b=actual.split(' ')
 if(a.length!==b.length)return null
 let value
 for(const [i,t] of a.entries()){
  if(!t.includes('$')){if(t!==b[i])return null;continue}
  const prefix=t.slice(0,t.indexOf('$'))
  if(!dynamic(t.slice(prefix.length))||!b[i].startsWith(prefix))return null
  const id=b[i].slice(prefix.length)
  if(!id||value&&id!==value)return null
  value=id
 }
 return {id:value}
}
export function decode(plan,q){
 const node=q?.target,kind=q?.kind,cmd=command(q?.command)
 if(!plan?.index||!['array','host','host2'].includes(node)||/[\r\n\0]/.test(q.command||''))return null
 const {name,map}=plan.index
 if(['bg-read','bg-stop'].includes(kind)&&!cmd)return {node,kind,cmd,role:kind==='bg-read'?'poll':'stop'}
 if(kind==='register-cleanup'&&!cmd)return {node,kind,cmd,role:'noop'}
 const matches=map.filter(x=>x.node===node&&x.kind===(kind==='register-cleanup'?'exec':kind)&&dynamicBind(x.command,cmd))
 if(matches.length!==1||matches[0].role==='other')return null
 const x=matches[0],role=x.role==='change'&&x.coverage?'event':x.role==='inspect'&&x.withWindow?'terminal':x.role
 if(kind==='register-cleanup'&&role!=='release')return null
 if(!cmd||/[\0;\x60|&\\]/.test(cmd.replaceAll(' -> ',' '))||cmd.length>480)return null
 if(!['interactive','exec','bg-start','register-cleanup'].includes(kind)||kind==='interactive'&&cmd.split(' -> ').some(x=>!x.trim()))return null
 if(['create','inventory','release','clock'].includes(role)&&!['register-cleanup','exec'].includes(kind))return null
 if((role==='subscribe')!==(kind==='bg-start'))return null
 const b=dynamicBind(x.command,cmd)
 const object=x.operand&&dynamic(x.operand)?name:x.operand
 if(['create','release'].includes(role)&&(!x.operand||dynamic(x.operand)||x.command.includes('$')))return null
 if(['inventory','clock'].includes(role)&&(x.operand||x.command.includes('$')))return null
 if(!['inventory','clock'].includes(role)&&!object)return null
 if((x.command.includes('$')&&!dynamic(x.operand))||(!x.command.includes('$')&&dynamic(x.operand)))return null
 if(object&&!dynamic(x.operand)&&!x.command.split(/[^\p{L}\p{N}._-]/u).includes(object))return null
 return {node,kind,cmd,role:kind==='register-cleanup'?'register':role,object:object||undefined,uid:b.id||undefined,
  indexKey:x.index,...(x.coverage?{baseRole:x.role,requiresWindow:true}:{}),autoQuote:x.autoQuote,autoRestore:x.autoRestore,idempotent:role==='release',count:x.advanceCount?String(x.advanceCount):undefined,stateReceipt:x.stateReceipt}
}
export function trace(plan){
 return plan.checks.flatMap(q=>q.proof.map(p=>({...decode(plan,p),step:q.step}))).map((x,at)=>({...x,at}))
}
export function scope(target,plan,trace,terms,issue,checkTerms){
 const steps=target.steps||target.step_pairs
 if(plan.index?.sourceHash!==hash(target))issue('identity','target-binding',1,'索引与原始目标不一致')
 for(const q of trace){
  if(q.role==='inventory'||q.role==='clock')continue
  if(q.object&&q.object!==plan.index.name)issue('identity','operand-name',q.step,'受测对象不匹配',q.node)
  if(q.role==='advance'&&(!q.count||!q.cmd.split(/[^\d]/).includes(q.count)))issue('window','advance-binding',q.step,'推进量没有绑定实际操作。',q.node)
 }
 for(let i=1;i<=steps.length;i++){
  const original=steps[i-1]
  const demands=/(?:读回|回读|读取|读出)/.test(original.action)
  const local=trace.filter(q=>q.step===i)
  if(demands&&!local.some(q=>q.role==='read'||q.role==='subscribe'||q.role==='poll'))issue('window','value-observation',i,'该时点要求独立读取，未找到内容回执。')
  const latest=local.filter(q=>['change','write','advance'].includes(q.role)).at(-1)
  if(demands&&latest&&!local.some(q=>q.role==='read'&&q.at>latest.at))
    issue('window','after-transition',i,'变更之后没有实际读取的回执。')
  for(const q of local.filter(q=>['change','advance'].includes(q.role)&&!q.stateReceipt)){
   const stop=trace.find(x=>x.at>q.at&&['change','advance','release','write','event'].includes(x.role))?.at||Infinity
   if(!trace.some(x=>x.at>q.at&&x.at<stop&&['terminal','read','inspect'].includes(x.role)))
    issue('window','transition-evidence',i,'状态推进或变更后没有独立核实结果，后续变化会覆盖此时点。',q.node)
  }
 }
}
export function identity(plan,row){
 const values=select(plan,'identity',row.stdout).map(x=>x.id)
 if(!values.length||!values[0]||new Set(values).size!==1)return null
 return values[0]
}
export function inventoryOK(plan,row){
 if(!ok(row)||decode(plan,row)?.role!=='inventory'||!unique(plan,'baseline',row.stdout))return false
 return !flat(row.stdout).split(/[^\p{L}\p{N}._-]/u).includes(plan.index.name)
}
export function verifyScope(plan,input){
 const flags=[],seen=[],rows=input.receipts.filter(ok)
 let uid=null,base=null,retired=false
 function flag(r,why){flags.push({receipt:r.command_id,why})}
 for(const r of rows){
  const q=decode(plan,r)
  if(!q){flag(r,'unrecognized-observation');continue}
  if(q.role==='inventory'){
   if(!base){base=r;if(!inventoryOK(plan,r))flag(r,'unsafe-baseline')}
   else if(retired&&(!inventoryOK(plan,r)||flat(base.stdout)!==flat(r.stdout)))flag(r,'baseline-not-restored')
   continue
  }
  if(q.role==='create'){
   const id=identity(plan,r)
   if(uid||!id||!base||flat(base.stdout).includes(id))flag(r,'new-id-not-unique')
   uid=id;continue
  }
  if(q.role==='release'){retired=true;continue}
  if(['clock','poll','subscribe','stop'].includes(q.role))continue
  if(!uid||retired||q.uid&&q.uid!==uid)flag(r,'foreign-operand')
  const id=identity(plan,r)
  if(id&&id!==uid||!id&&['inspect','terminal','read'].includes(q.role))flag(r,'unbound-or-foreign-response')
  if(id===uid)seen.push(r.command_id)
 }
 if(retired&&!rows.some(r=>r.seq>rows.find(z=>decode(plan,z)?.role==='release')?.seq&&decode(plan,r)?.role==='inventory'))
  flag(rows.at(-1),'no-final-inventory')
 return {flags,idle:!uid&&!input.registrations.length&&rows.length>0&&rows.every(r=>decode(plan,r)?.role==='inventory'),uid,seen}
}

// A named input known before the run and a value assigned by the device
// have different provenance. Match syntax slots, never lexical device names.
// This check can refuse a binding. It cannot grant an operation or fill a slot.
export function sourceOfArgument(row){
 if(!row?.operand||!row.citation||!row.command)return null
 const input=row.command.split(' -> ')[0].split(' ')
 const words=flat(row.citation).split(' ')
 if(input.length<2||words.length<input.length)return null
 const found=[]
 for(let i=0;i<input.length;i++){
  const slot=words[i].match(/^([a-zA-Z0-9.:_/-]*=?)(\[[^\[\]]+\]|<[^<>]+>|\{[^{}]+\}|\([^()]+\))$/u)
  if(!slot){if(words[i]!==input[i])return null;continue}
  if(!i)return null
  if(input[i]===slot[1]+row.operand)found.push(slot[2])
 }
 return found.length===1?found[0]:null
}
export function mixedOrigins(plan){
 const {name,map}=plan.index
 const fixed=role=>map.filter(r=>r.role===role&&(r.operand===name||dynamic(r.operand)))
 const seeds=fixed('create'),closures=fixed('release')
 if(seeds.length!==1||closures.length!==1)return []
 const slot=sourceOfArgument(seeds[0])
 if(!slot||slot!==sourceOfArgument(closures[0]))return []
 return map.filter(r=>dynamic(r.operand)&&sourceOfArgument(r)===slot).map(r=>r.index)
}
// No concrete handle or example value is inferred. The worker sees the
// exact capture specification frozen before execution and still has to use
// the observed receipt. The gateway independently repeats the verification.
export function parametersFor(plan){
 const slots=Array.from(new Set(plan.index.map.map(r=>r.operand).filter(x=>dynamic(x))))
 if(!slots.length)return []
 const pattern=plan.index.fragments.filter(f=>f.type==='identity')
 const sources=plan.index.map.filter(r=>r.role==='create')
 if(pattern.length!==1||sources.length!==1)throw Error('ambiguous parameter source')
 return slots.map(variable=>({variable,sourceRequest:sources[0].command,sourceNode:sources[0].node,mask:pattern[0].mask,capture:'id'}))
}
