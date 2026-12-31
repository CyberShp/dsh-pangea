function makeWave(canvas,initial,quiet){
 const c=canvas.getContext('2d'),host=canvas.parentElement.parentElement || canvas.parentElement, {sin,cos,PI}=Math
 let w=0,h=0,d=1,time=.9,px=.65,py=.5,gx=.65,gy=.5,disabled=false,reduced=quiet,paused=false,rate=1,last=0,raf=0,mode=initial,amp=1
 let gradients=[],settle=0
 const tint=(a,b,e,f)=>{let g=c.createLinearGradient(.27*w,0,w,.35*h);g.addColorStop(0,a);g.addColorStop(.45,b);g.addColorStop(.76,e);g.addColorStop(1,f);return g}
 const seed=x=>{let y=sin(x*196.02)*36833.149;return y-Math.floor(y)}
 const dust=Array.from({length:153},(_,i)=>[seed(5*i),seed(5*i+1),seed(5*i+2),seed(5*i+3)])
 function paint(){
  if(!w||!h)return
  c.clearRect(0,0,w,h)
  const T=time,shift=(.65-px)*.11,up=(py-.5)*.22
  c.save()
  // Fine particulate trails on two offset, twisted sheets
  const curve=(u,v,pass)=>{
    let a=u+shift*(1-v*.4),r=v-.5
    let y
    if(pass===0){
      const f=.52+.15*sin(8.15*a-1.05+T*.59)+.07*cos(13*a+.45*T)
      y=f+r*.30*cos(6*a+T*.4)+.17*r*r
    }else if(pass===1){
      const g=.59-.26*cos(a*8.0+.22+T*.42)+.074*sin(a*11+T*.73)
      const k=.53+.25*cos(a*7.25-.55-T*.54)-.12*sin(3*a+T*.29)
      y=g*(1-v)+k*v+.22*sin(v*PI)*cos(8*a-T*.22)
    }else y=.58+.19*sin(8.5*a+T*.6-5.0+r*1.85)+.079*cos(12*a-T*.34)+.38*r*cos(a*4+T*.46)
    return h*(.56+(y-.56)*amp+up*sin(3*u))
  }
  for(let pass=0;pass<3;pass++){
    const count=[25,39,31][pass],steps=Math.max(95,Math.floor(w/5.6))
    c.strokeStyle=gradients[pass]
    for(let i=0;i<count;i++){
      let v=i/(count-1)
      c.beginPath()
      for(let j=0;j<=steps;j++){
        let u=j/steps
        c.lineTo(w*(.17+.84*u),curve(u,v,pass))
      }
      c.globalAlpha=(pass===0?.125:pass===1?.34:.255)*(.35+.65*sin(v*PI))
      c.lineWidth=pass===1?.74:.68
      c.stroke()
    }
  }
  c.fillStyle=gradients[1]
  for(let row=0;row<24;row++){
    const v=row/23,step=5.75,theta=sin(T*.91+v*PI)
    c.globalAlpha=.22+.35*Math.pow(sin(v*PI),2)
    c.beginPath()
    for(let x=w*.23+((T*6+row*.7)%step);x<w+2;x+=step){
      let u=(x/w-.17)/.84
      const z=curve(u,v,1)+h*((v-.5)*.46+.033*theta)
      let rad=.54+.47*(.49+.5*cos(v*6+T+u*12))
      c.moveTo(x+rad,z);c.arc(x,z,rad,0,2*PI)
    }
    c.fill()
  }
  for(let i=0;i<dust.length;i++){
    const [u,v,r,z]=dust[i],x=w*(.28+.73*u)+sin(T*.55+z*10)*11,y=h*(.01+.99*v)+cos(T*.47+6*r)*5
    c.fillStyle=i%4?'#4994fd':'#12c3d9';c.globalAlpha=.19+.34*(.5+.5*sin(T*1.35+z*19))
    c.beginPath();c.arc(x,y,.38+r*r*1.1,0,PI*2);c.fill()
  }
  for(let i=0;i<7;i++){
   let u=.32+i*.106+.036*sin(i*2+T*.47),y=curve(u,.22+.42*seed(i+221),1),x=w*(.17+.84*u),r=i%3===0?3:2.3
   c.fillStyle=i%3?'#1688ff':'#06bfcb';c.globalAlpha=.14;c.beginPath();c.arc(x,y,r*(2.1+.44*sin(T+i)),0,2*PI);c.fill()
   c.globalAlpha=.94;c.strokeStyle='white';c.lineWidth=1.4;c.beginPath();c.arc(x,y,r,0,2*PI);c.fill();c.stroke()
  }
  c.restore()
 }
 function size(rect){
  if(disabled)return
  const nextW=rect?.width??canvas.clientWidth, nextH=rect?.height??canvas.clientHeight
  if(!nextW||!nextH)return
  w=nextW;h=nextH;d=Math.min(2,1600/Math.max(w,1))
  canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);c.setTransform(d,0,0,d,0,0)
  gradients=[tint('#c4eafc','#039afa','#0bcdcb','#81cfff'),tint('#afdfff','#3683fc','#0060ff','#18bcf1'),tint('#c6effd','#14c3e9','#1688ff','#0c79fc')]
  if(mode!=='idle'&&!reduced&&!paused&&!document.hidden)paint()
  resume()
 }
 function resume(){if(disabled||!w||!h)return;cancelAnimationFrame(raf);last=0;if(mode!=='idle'&&!reduced&&!paused&&!document.hidden)raf=requestAnimationFrame(frame);else paint()}
 function frame(t){
  const ended=mode==='success'||mode==='error'
  if(t-last>=((mode==='waiting'||rate<=.5||ended)?32:16)||!last){
    let dt=last?Math.min((t-last)/1000,.065):0;last=t
    const base=mode==='working'?1.04:mode==='thinking'?.73:mode==='waiting'?.36:.21
    if(ended)settle+=dt*rate
    time+=dt*base*rate*(ended?Math.max(0,1-settle):1)
    px+=(gx-px)*.085;py+=(gy-py)*.085
    amp+=((mode==='working'?1.08:mode==='thinking'?.93:.7)-amp)*.045
    paint()
    if(ended&&settle>=1)return
  }
  raf=requestAnimationFrame(frame)
 }
 const obs=new ResizeObserver(entries=>size(entries.at(-1)?.contentRect))
 obs.observe(canvas);document.addEventListener('visibilitychange',resume)
 const leave=()=>{gx=.65;gy=.5}
 const move=e=>{
   if(reduced||paused||e.pointerType==='touch'||e.buttons||mode==='idle'||mode==='success'||mode==='error')return
   const policy=document.documentElement.dataset.pangeaHover
   if(policy && policy!=='light')return
   const box=host.getBoundingClientRect()
   if(box.width&&box.height){gx=(e.clientX-box.left)/box.width;gy=(e.clientY-box.top)/box.height}
 }
 window.addEventListener('pangea:motion-change',leave)
 host.addEventListener('pointermove',move,{passive:true})
 host.addEventListener('pointerleave',leave)
 return {destroy(){
  disabled=true;cancelAnimationFrame(raf);obs.disconnect()
  document.removeEventListener('visibilitychange',resume)
  window.removeEventListener('pangea:motion-change',leave)
  host.removeEventListener('pointermove',move);host.removeEventListener('pointerleave',leave)
 },setPaused(b){if(paused!==b){paused=b;resume()}},setSpeed(n){rate=Math.min(n,1.6)},setReduced(b){reduced=b;resume()},setState(s){if(mode!==s){mode=s;settle=0;resume()}}}
}
