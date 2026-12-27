// Pure arithmetic for independent rounded clocks. No device grammar, case labels,
// filesystem, receipt order or access to the actual oscillator settings.
const U=1000000n
function tick(x){
 if(!Number.isSafeInteger(x)||Math.abs(x)>4400000000000)throw Error('unsafe-time')
 return BigInt(x)
}
const smaller=(a,b)=>a<b?a:b
const larger=(a,b)=>a>b?a:b
const floor=(v,d)=>v/d-(v<0n&&v%d!==0n?1n:0n)
export function makeClock(probes,ppm){
 if(!Number.isInteger(ppm)||ppm<0||ppm>=1e6)throw Error('invalid-rate')
 if(!Array.isArray(probes)||!probes.length||probes.length>512)throw Error('probe-missing')
 const slow=U-BigInt(ppm),fast=U+BigInt(ppm),unit=2n*slow*fast,half=unit/2n
 const edges=[]
 const ns=probes.map(p=>{
  const a=tick(p.tx),b=tick(p.remote),c=tick(p.rx)
  if(a>c)throw Error('probe-reversed')
  // A feasible trajectory touches each rectangle. At the left edge its value
  // cannot exceed rx+0.5, at the right edge it cannot be below tx-0.5.
  edges.push([2n*b-1n,null,(2n*c+1n)*U],[2n*b+1n,(2n*a-1n)*U,null])
  return [a,b,c]
 })
 edges.sort((a,b)=>Number(a[0]-b[0]))
 let prev=edges[0][0],lo=null,hi=null
 for(const [t,l,h] of edges){
  if(lo!==null)lo+=(t-prev)*slow
  if(hi!==null)hi+=(t-prev)*fast
  if(l!==null)lo=lo===null?l:larger(lo,l)
  if(h!==null)hi=hi===null?h:smaller(hi,h)
  if(lo!==null&&hi!==null&&lo>hi)throw Error('clock-conflict')
  prev=t
 }
 function project(local){
  const t=tick(local)
  let min=null,max=null
  for(const [a,b,c] of ns){
   const l=t-c-1n,h=t-a+1n
   const first=b*unit-half+2n*l*U*(l<0n?fast:slow)
   const last=b*unit+half+2n*h*U*(h<0n?slow:fast)
   min=min===null?first:larger(first,min)
   max=max===null?last:smaller(last,max)
  }
  if(min>max)throw Error('empty-clock-range')
  return [min,max]
 }
 const down=v=>Number(floor(v*1000n,unit))/1000
 const up=v=>-down(-v)
 const show=([l,h])=>[down(l),up(h)]
 const anchor=t=>[tick(t)*unit-half,tick(t)*unit+half]
 return {project,show,anchor,down,up,unit}
}
// All comparisons use exact integers. The 0.001 ms figures are for display.
// A change in observed state at a contiguous boundary is bracketed in the
// reference clock, but no claims are made about causation or business policy.
export function assessWindow({probes,ppm,rows,begin,finish,anchors={}}){
 if(!rows?.length||rows.length>10000)throw Error('stream-empty-or-oversize')
 const {project,show,anchor,down}=makeClock(probes,ppm)
 const [b0,b1]=anchor(begin),[e0,e1]=anchor(finish)
 if(b1>=e0)throw Error('window-invalid')
 for(const v of Object.values(anchors))if(tick(v)<tick(begin)||tick(v)>=tick(finish))throw Error('anchor-invalid')
 const cache=new Map(),map=t=>{if(!cache.has(t))cache.set(t,project(t));return cache.get(t)}
 let previous=null
 const gaps=[],changes=[],samples=[]
 let maxSpanMs=0
 for(const r of rows){
  const {left,right}=r
  if(tick(left)>=tick(right))throw Error('invalid-span')
  if(previous&&previous.right>left)throw Error('overlap-or-backwards')
  const l=map(left),h=map(right)
  const possible=l[0]<e1&&h[1]>b0
  if(possible)maxSpanMs=Math.max(maxSpanMs,right-left)
  samples.push({...r,leftBounds:show(l),rightBounds:show(h),inside:l[0]>=b1&&h[1]<=e0,
    overlaps:possible,certainOverlap:l[1]<e0&&h[0]>b1})
  if(previous){
   const leftEnd=map(previous.right)
   if(previous.right<left)gaps.push({from:previous.right,to:left,ms:left-previous.right,
    possible:leftEnd[0]<e1&&l[1]>b0,certain:leftEnd[1]<e0&&l[0]>b1,fromBounds:show(leftEnd),toBounds:show(l)})
   for(const key of Object.keys(r.states||{})){
    if(!Object.hasOwn(previous.states||{},key))throw Error('state-schema-change')
    if(previous.states[key]===r.states[key])continue
    const delta={}
    for(const [k,v] of Object.entries(anchors)){
      const [a0,a1]=anchor(v)
      delta[k]=show([leftEnd[0]-a1,l[1]-a0])
    }
    changes.push({field:key,before:previous.states[key],after:r.states[key],at:[previous.right,left],
     bounds:show([leftEnd[0],l[1]]),inside:leftEnd[0]>b1&&l[1]<e0,delta,adjacent:previous.right===left})
   }
  }
  previous=r
 }
 const first=map(rows[0].left),last=map(rows.at(-1).right)
 const issues=[]
 if(first[1]>b0)issues.push('start-uncertain')
 if(last[0]<e1)issues.push('end-uncertain')
 if(gaps.some(g=>g.possible))issues.push('interior-gap')
 return {firstBounds:show(first),lastBounds:show(last),leftMs:down(b0-first[1]),rightMs:down(last[0]-e1),
   maxSpanMs,gaps,changes,rows:samples,issues,covered:!issues.length}
}
