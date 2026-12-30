// One policy for the product shell, feature pages and the native DSH surfaces.
// The renderer's port changes on every Desktop launch; the preload supplies a
// validated, presentation-only snapshot. A browser can use its origin store.
const profileKey = 'pangea:appearance-v1'
const motionFields = {
  shape:waitShapes,
  speed:{relaxed:'舒缓',normal:'标准',brisk:'敏捷'},
  background:{off:'关闭',subtle:'微弱',normal:'标准',rich:'增强'},
  text:{fade:'渐显',sentence:'按句提示',direct:'直接显示'},
  hover:{off:'关闭',soft:'轻反馈',light:'跟随指针'},
  transition:{shared:'共享元素',fade:'淡入淡出',off:'关闭'},
  follow:{auto:'跟随最新',manual:'手动跟随'},
}
const motionSets = {
  full:{speed:'relaxed',background:'rich',text:'fade',hover:'light',transition:'shared'},
  standard:{speed:'normal',background:'normal',text:'fade',hover:'light',transition:'shared'},
  light:{speed:'brisk',background:'subtle',text:'direct',hover:'soft',transition:'fade'},
}
const initialMotion = {shape:'rose',...motionSets.standard,follow:'auto'}
function readMotion(values, base=initialMotion) {
  const next={...base}
  for (const [name,options] of Object.entries(motionFields)) {
    const value=values?.[name]
    if (typeof value==='string' && Object.hasOwn(options,value)) next[name]=value
  }
  return next
}
function currentPreset(state) {
  if (state.quiet) return 'static'
  return Object.keys(motionSets).find(id=>Object.entries(motionSets[id]).every(([k,v])=>state.profile[k]===v)) || 'custom'
}
const motionStore = (() => {
  const listeners=new Set()
  const media=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
  const display=globalThis.__PANGEA_DISPLAY__
  let win, stopPainter, stored, reduced=display?.reduced===true
  try {
    // A reused loopback port must not resurrect a different launch's cache.
    // sessionStorage is retained on renderer reload, then discarded on close.
    const cache=display?globalThis.sessionStorage:globalThis.localStorage
    const flag=cache?.getItem(motionKey)
    if (flag==='0'||flag==='1') reduced=flag==='1'
    const raw=cache?.getItem(profileKey)
    if (raw) stored=JSON.parse(raw)
  } catch { /* A private browser may have no storage. */ }
  let profile=readMotion(stored || display?.motion,{...initialMotion,shape:savedWaitShape()})
  const revisions={quiet:0,profile:0}, errors=new Set()
  const snapshot=()=>({profile,reduced,system:!!media?.matches,quiet:reduced||!!media?.matches,temporary:errors.size>0})
  let state=snapshot()
  const publish=()=>{
    state=snapshot()
    if(win) paint()
    for(const listener of listeners) listener()
  }
  function paint() {
    const root=win.document.documentElement
    const policy=state.quiet ? {...profile,transition:'off',hover:'off',text:'direct',background:'off'} : profile
    const rate=motionRates[profile.speed]
    const dataset=root.dataset
    dataset.pangeaMotion=state.quiet?'quiet':'full'
    dataset.pangeaSpeed=profile.speed
    dataset.pangeaBackground=policy.background
    dataset.pangeaText=policy.text
    dataset.pangeaHover=policy.hover
    dataset.pangeaTransition=policy.transition
    dataset.pangeaFollow=profile.follow
    dataset.pangeaShape=profile.shape
    root.style?.setProperty('--pangea-motion-scale', String(1/rate))
    for (const [size,duration] of [['fast',145],['normal',220],['slow',340]]) {
      root.style?.setProperty('--pangea-motion-'+size, (state.quiet?0:Math.round(duration/rate))+'ms')
    }
    if (policy.hover!=='light') releaseLight()
    if (state.quiet || policy.transition!=='shared') {
      for(const effect of root.getAnimations?.({subtree:true}) ?? []) {
        if(effect.id?.startsWith('pangea-')) effect.cancel()
      }
    }
    if (typeof win.CustomEvent === 'function') win.dispatchEvent(new win.CustomEvent('pangea:motion-change',{detail:{...policy,reduced:state.quiet}}))
  }
  function report(key,rev,ok) {
    if (revisions[key]!==rev) return
    const before=errors.size
    if (ok) errors.delete(key)
    else errors.add(key)
    if (before!==errors.size) publish()
  }
  function persist(key) {
    const flag=key==='quiet', rev=++revisions[key]
    let local=false
    try {
      const storage=display?globalThis.sessionStorage:globalThis.localStorage
      if (storage) {
        if (flag) storage.setItem(motionKey,reduced?'1':'0')
        else {
          storage.setItem(profileKey,JSON.stringify(profile))
          storage.setItem(waitStyleKey,profile.shape)
        }
        local=true
      }
    } catch { /* Desktop may still save it. */ }
    const write=flag?'reduceMotion':'saveMotion'
    if (!display) return report(key,rev,local)
    if (typeof display[write]!=='function') return report(key,rev,false)
    // Invoke synchronously during the trusted click, even for rapid changes.
    try {
      Promise.resolve(display[write](flag?reduced:{...profile})).then(
        ok=>report(key,rev,ok===true),()=>report(key,rev,false))
    } catch { report(key,rev,false) }
  }
  function change(patch,quiet=reduced) {
    const old=profile
    const updated=readMotion(patch,profile)
    const changed=Object.keys(updated).some(k=>updated[k]!==old[k])
    const toggle=quiet!==reduced
    if(changed) profile=updated
    reduced=quiet
    if(changed||errors.has('profile')) persist('profile')
    if(toggle||errors.has('quiet')) persist('quiet')
    publish()
    if (old.shape!==profile.shape && win?.CustomEvent) win.dispatchEvent(new win.CustomEvent('pangea:wait-style',{detail:profile.shape}))
  }
  function mount(document) {
    const target=document.defaultView
    if (!target || !document.documentElement?.dataset) return ()=>{}
    stopPainter?.()
    win=target
    publish()
    media?.addEventListener?.('change',publish)
    stopPainter=()=>{
      media?.removeEventListener?.('change',publish)
      if (win!==target) return
      const root=document.documentElement
      for(const suffix of ['Motion','Speed','Background','Text','Hover','Transition','Follow','Shape']) delete root.dataset['pangea'+suffix]
      for(const suffix of ['fast','normal','slow','scale']) root.style?.removeProperty('--pangea-motion-'+suffix)
      win=undefined
      stopPainter=undefined
    }
    return stopPainter
  }
  return {
    mount,change,read:()=>state,
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}
  }
})()
function useAppearance() {
  return React.useSyncExternalStore(motionStore.subscribe,motionStore.read,motionStore.read)
}
function motionDuration(ms) {
  return Math.round(ms / motionRates[motionStore.read().profile.speed])
}
function moveMotionChoice(event) {
  if(event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
    !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
  const group=event.target.closest?.('[role=group]')
  if(!group || !event.currentTarget.contains(group))return
  const choices=Array.from(group.querySelectorAll('button:enabled'))
  const index=choices.indexOf(event.target)
  if(index<0)return
  event.preventDefault()
  const next=event.key==='Home'?0:event.key==='End'?choices.length-1:
    (index+(event.key==='ArrowRight'?1:-1)+choices.length)%choices.length
  choices[next].focus()
  choices[next].click()
}
function motionChoices(name,values,selected,onChange,labels) {
  return h('div',{className:'pg-appearance-choices',role:'group','aria-label':name},
    Object.entries(values).map(([key,label])=>h('button',{type:'button',key,'aria-pressed':selected===key,ref:selected===key?selectionRef:null,
      onClick:()=>onChange(key)},label,labels?.[key] && h('small',null,labels[key]))))
}
function MotionPreview({state}) {
  const [mode,setMode]=React.useState('working')
  const [repeat,bump]=React.useReducer(n=>n+1,0)
  const names={thinking:'模型等待',working:'Agent 执行',waiting:'等待确认',success:'完成'}
  const samples={
    thinking:['请求已发出','等待模型返回第一段内容。'],
    working:['正在校验响应','完成握手后，继续检查分段返回的内容。'],
    waiting:['等待你确认','确认前不会继续执行此步骤。'],
    success:['分析完成','已记录检查结果，可以返回原来的位置。']
  }
  const [title,body]=samples[mode]
  const sentence=state.profile.text==='sentence'
  const parts=sentence?body.split(/(?<=[。！？])/u):body.match(/.{1,3}/gu)
  return h('section',{className:'pg-appearance-preview','aria-label':'动效预览'},
    h('div',{className:'pg-preview-controls'},
      h('strong',null,'实时预览'),
      motionChoices('预览状态',names,mode,key=>{setMode(key);bump()})),
    h('div',{className:'pg-preview-stage','data-state':mode},
      waitMark(mode,'wave'),waitMark(mode,'hero'),
      h('div',null,h('strong',null,title),h('p',{key:[mode,repeat,state.profile.text,state.profile.speed,state.quiet].join('/')},
        (state.quiet||state.profile.text==='direct') ? body :
        parts.map((part,i)=>h('span',{key:i,style:{animationDuration:motionDuration(sentence?420:325)+'ms',animationDelay:motionDuration(i*(sentence?360:85))+'ms'}},part))))))
}
function AppearanceSettings() {
  const state=useAppearance(), current=currentPreset(state)
  const change=motionStore.change
  const section=(name,help,content)=>h('div',{className:'pg-appearance-row',key:name},
    h('div',{className:'pg-appearance-caption'},h('strong',null,name),h('small',null,help)),content)
  const choice=(key,title,help)=>section(title,help,
    motionChoices(title,motionFields[key],state.profile[key],value=>change({[key]:value})))
  return h('section',{id:'pangea-motion-settings',className:'pg-appearance','aria-label':'外观与动效',onKeyDown:moveMotionChoice},
    h('header',{className:'settings-section-head'},
      h('div',null,h('h2',null,'外观与动效'),h('p',{role:'status'},
        state.temporary?'偏好未能完整保存，当前窗口仍会生效。':
        state.system?'已跟随系统减少动态效果。更改的偏好会在系统恢复后生效。':
        state.quiet?'静态反馈已开启。下方保留动态偏好，阅读跟随仍可调整。':
        current==='custom'?'正在使用自定义设置，调整后即时生效。':'调整后即时生效，适用于工作台、分析和其他业务页面。')),
      h('button',{type:'button',className:'btn',onClick:()=>change(initialMotion,false)},'恢复默认')),
    h(MotionPreview,{state}),
    h('div',{className:'pg-appearance-panel'},
      section('动效预设','切换预设保留等待图形和阅读习惯。',motionChoices('动效预设',
        {full:'精致',standard:'标准',light:'轻量',static:'静态'},current,
        id=>change(motionSets[id]||{},id==='static'))),
      section('等待图形','用于模型请求、Agent 执行和操作反馈。',h(WaitStylePicker,{compact:true})),
      choice('background','背景流动','调节模型和执行状态背后的波纹与粒子。'),
      choice('speed','过渡速度','只改变界面节奏，不影响实际请求和计时。'),
      choice('transition','页面切换','切换页面时延续同一任务的标题与位置。'),
      choice('text','文字呈现','仅对新增正文提示，代码和错误原文直接显示。'),
      choice('hover','鼠标反馈','控制图标和指针高光。菜单防误触始终可用。'),
      choice('follow','阅读跟随','翻阅旧记录时暂停跟随，手动返回后继续。')))
}
