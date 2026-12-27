// These constraints can only veto a pass. They cannot manufacture failures
// or turn an unknown time segment into a measured zero.
import {flat,hash} from './manual.mjs'
export const ruleSchema=(obj,arr,str,num)=>arr(obj({step:num,quote:str,field:{type:'string',enum:['good','err','state','value']},operator:{type:'string',enum:['eq','ge','le','gt','lt','order']},values:arr(str)}))
export const guidance='仅在已经声明持续观测的步骤处理 intervalRules。依据原预期，从已给出的原生区间模板中挑出适用字段，按原句逐条列每个区间统一成立的数值或状态要求、以及必须按顺序出现的状态序列。每个规则对步骤中所有观测端相同。quote 只逐字引用原 expected 中含该要求的连续子句，必须包含值。field 按模板花括号变量取名。operator 分别为等于、至少、至多、严格大、严格小、按顺序。values 为数值字符串或字面状态，order 写多个状态，其余一项。中文数字转阿拉伯数字。区间长度、时间对齐、覆盖范围由其他模块核查，不填入本表。不能表达为所有观测端统一条件的内容留给独立审查。'
const numbers='零一二三四五六七八九'
const tokens=s=>s.split(/[^a-zA-Z0-9._-]+/u).filter(Boolean)
export function verifyRules(plan,target,rules,complain){
 const mask=plan.index.fragments.find(x=>x.type==='sample')?.mask||''
 if(!plan.terms?.length&&rules?.length)complain(1,'没有持续观测声明。')
 for(const r of rules||[]){
  const e=target.steps[r.step-1]?.expected||''
  if(!plan.terms.some(t=>t.step===r.step)||!mask.includes('{'+r.field+'}')||!r.quote||!e.includes(r.quote)||!r.values.length||
    r.operator!=='order'&&r.values.length!==1||r.operator==='order'&&r.values.length<2){
    complain(r.step,'核对原文引句、步骤及模板中实际可见的字段。');continue
  }
  const numeric=['good','err'].includes(r.field)
  if(numeric?r.operator==='order':!['eq','order'].includes(r.operator))complain(r.step,'计数和离散状态比较类型不符。')
  let cursor=0
  for(const s of r.values){
   if(numeric){
    if(!/^(0|[1-9]\d{0,8})$/.test(s)||!(tokens(r.quote).includes(s)||s.length===1&&r.quote.includes(numbers[+s])))complain(r.step,'数值应直接来自原句，不能推算。')
   }else{
    const v=tokens(r.quote),i=v.indexOf(s,cursor)
    if(!s||i<0)complain(r.step,'状态字面量或先后顺序没有原文支持。')
    cursor=i+1
   }
  }
 }
}
function compare(x,a,op){
 switch(op){
 case 'eq':return x===a
 case 'ge':return x>=a
 case 'le':return x<=a
 case 'gt':return x>a
 case 'lt':return x<a
 }
 return false
}
export function intervalReview(plan,timeline){
 const out=[],bad=[]
 const rules=plan.matrix?.intervalRules||[]
 for(const r of rules){
  if(!timeline.ok||r.step!==timeline.step||!timeline.planned.length)bad.push({step:r.step,reason:'window-not-verified'})
  for(const node of timeline.planned){
   const section=timeline.nodes[node]
   const seen=section?.rows||[]
   const samples=seen.filter(x=>x.overlaps)
   const get=x=>['good','err'].includes(r.field)?x[r.field]:x.states?.[r.field.toUpperCase()]
   const fail=[],observed=[]
   let count=0
   for(const row of samples){
    const x=get(row)
    if(r.operator==='order'){
     if(row.inside&&x!==observed.at(-1))observed.push(x)
     if(!r.values.includes(x)&&row.inside)fail.push({left:row.left,right:row.right,value:x})
    }else{
     const limit=typeof x==='number'?Number(r.values[0]):r.values[0]
     if(x===undefined||!compare(x,limit,r.operator))fail.push({left:row.left,right:row.right,value:x,certain:row.certainOverlap})
    }
    count++
   }
   const ok=!!count&&!fail.length&&(r.operator!=='order'||hash(observed)===hash(r.values))
   out.push({...r,node,id:section?.evidence,count,fail,observed,ok})
   if(!ok)bad.push({step:r.step,node,field:r.field,reason:'interval-condition',id:section?.evidence})
  }
 }
 return {ok:!bad.length,checked:out,missing:bad}
}
