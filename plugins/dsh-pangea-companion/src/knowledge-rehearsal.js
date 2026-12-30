// Build a starting shape from published field paths. No expert inputs,
// example acknowledgements or device inventory leave the author workstation.
export function startingInputs(desc) {
  const model = {topo:{deployment:desc.deployment}, request:{}}
  let advanced = false
  const assign = (path,value) => {
    let node=model
    for (let i=0;i<path.length;i++) {
      let part=path[i]
      const next=path[i+1]
      if (Array.isArray(part)) {
        advanced=true
        if (part[0]==='find') {
          if(['__proto__','constructor','prototype'].includes(part[1]))throw Error('字段名不可用')
          assign(part[2],'sample')
          node[0]??={}
          node[0][part[1]]='sample'
          part=0
        } else {assign(part,'sample');part='sample'}
      }
      if (typeof part==='number' && part>64 || typeof part==='string' && /^\d+$/.test(part) && Number(part)>64) {advanced=true;return}
      if (['__proto__','prototype','constructor'].includes(part)) throw Error('字段名不可用')
      if (typeof node!=='object'||node===null) {advanced=true;return}
      if (i===path.length-1) {
        if (value!==undefined) node[part]=value
        return
      }
      if (!Object.hasOwn(node,part)) node[part]=Number.isInteger(next)||next?.[0]==='find'?[]:{}
      node=node[part]
    }
  }
  for (const field of desc.fields) {
    if (field.name==='topo.deployment') continue
    if (field.path.length!==2||typeof field.path[1]!=='string') advanced=true
    if(field.type==='spread')advanced=true
    assign(field.path,field.type==='spread'?[]:field.target?'demo-node':field.type==='list'?[field.values[0]]:
      field.type==='enum'?field.values[0]:field.type==='uint'?field.min??0:'')
  }
  return {model,advanced}
}

const labels={send:'调用',change:'变更',observe:'失败观察',cleanup:'恢复'}
const pretty=value=>JSON.stringify(value,null,2)
const reasons={recovery:'模拟恢复失败',condition:'业务条件未满足',unresolved:'资源归属不明',worker:'隔离模块未完成',
  transport:'模拟调用失败',parse:'回显解析失败',policy:'调用受到限制',invalid:'请核对输入和运行环境'}

export function createRehearsal(React,{box,button,tag,note,request}) {
  const h=React.createElement
  const operation=(mode,text)=>h('div',{className:'kl-wait-line',role:'status'},
    h('pangea-wait',{mode,kind:'inline','aria-hidden':'true'}),text)
  return function Rehearsal({digest,offline}) {
    const [description,describe]=React.useState(null)
    const [inputs,edit]=React.useState('')
    const [advanced,toggle]=React.useState(false)
    const [reply,change]=React.useState({stdout:'',stderr:'',exit_code:0})
    const [answers,remember]=React.useState([])
    const [result,show]=React.useState(null)
    const [error,warn]=React.useState('')
    const [busy,wait]=React.useState(false)
    const [service,useService]=React.useState(false)
    const [generation,retry]=React.useState(0)
    const pending=result?.pending
    const current=React.useRef()
    const prompt=React.useRef()
    React.useEffect(()=>{
      const controller=new AbortController()
      current.current=controller
      if(!offline&&!description)request('rehearsal-fields',{digest},controller.signal).then(data=>{
        if(controller.signal.aborted)return
        if(data.runtime?.available===false&&!data.serviceEnabled){describe(data);return}
        const initial=startingInputs(data)
        describe({...data,complex:initial.advanced})
        edit(pretty(initial.model))
        toggle(initial.advanced)
        warn('')
      }).catch(e=>{if(!controller.signal.aborted)warn(e.message)})
      return ()=>controller.abort()
    },[digest,offline,generation])
    React.useEffect(()=>{if(result)prompt.current?.focus({preventScroll:true})},[result])
    if(offline)return note('需要在线核对版本。重新同步后可以继续，未连接任何设备。',true)
    if(!description)return error?box('kl-column',note(error,true),button('重试',()=>retry(n=>n+1))):operation('working','核对发布版本和输入字段…')
    const localUnavailable=description.runtime?.available===false
    const switcher=description.serviceEnabled&&!result&&box('kl-column',
      note('选择内网复演后，开始时会向团队服务发送模拟 Topo、参数和回显。请勿填写真实数据。'),
      box('kl-actions',!service?button('使用内网隔离复演',()=>useService(true),'plain',null,{disabled:busy}):
        !localUnavailable&&button('切换为本机复演',()=>useService(false),'plain',null,{disabled:busy})))
    if(localUnavailable&&!service)return box('kl-column',note(description.runtime.reason,true),h('code',null,description.runtime.abi),switcher)
    const advance=async next=>{
      const controller=current.current
      if(busy||!controller||controller.signal.aborted)return
      wait(true);warn('')
      try {
        const data=JSON.parse(inputs)
        if(!data?.topo||!data.request)throw Error('请保留 topo 和 request 两组字段')
        const out=await request('rehearse',{digest,topo:data.topo,request:data.request,answers:next,...(service?{location:'service'}:{})},controller.signal)
        if(controller.signal.aborted)return
        const previous=answers.length>next.length?answers[next.length]:null
        remember(next);show(out)
        change(previous?.token===out.pending?.token&&previous?previous.reply:{stdout:'',stderr:'',exit_code:0})
      }catch(e){if(!controller.signal.aborted)warn(e instanceof SyntaxError?'请输入有效的 JSON 数据':e.message)}
      finally{wait(false)}
    }
    const params=()=>{
      const fields=description.fields.filter(f=>f.name!=='topo.deployment')
      let model
      try{model=JSON.parse(inputs)}catch{}
      const changeField=(f,v)=>{
        model[f.path[0]][f.path[1]]=f.type==='uint'&&v!==''?Number(v):f.type==='list'?v.split(',').map(t=>t.trim()):v
        edit(pretty(model))
      }
      return box('kl-column',
        box('kl-head',h('strong',null,'输入模拟数据'),
          !description.complex&&button(advanced?'返回表单':'编辑 JSON',()=>toggle(!advanced),'plain',null,
            {disabled:busy||['topo','request'].some(k=>!model?.[k]||typeof model[k]!=='object'||Array.isArray(model[k]))})),
        advanced?box('kl-column',
          box('kl-inputs',...fields.map(f=>h('code',{key:f.name},f.name))),
          h('label',{className:'kl-field'},'Topo 与业务参数',h('textarea',{className:'kl-trial-json',value:inputs,spellCheck:false,
            disabled:busy,maxLength:65536,onChange:e=>edit(e.target.value)}))):
          box('kl-trial-fields',...fields.map(f=>{
            const value=model?.[f.path[0]]?.[f.path[1]]??''
            const props={disabled:busy,value:Array.isArray(value)?value.join(','):String(value),
              onChange:e=>changeField(f,e.target.value),'aria-label':f.name}
            return h('label',{className:'kl-field',key:f.name},(f.target?'模拟目标':f.path[0]==='topo'?'拓扑字段':'业务参数')+' · '+f.name,
              f.type==='enum'?h('select',props,...f.values.map(v=>h('option',{key:v},v))):
                h('input',{...props,type:f.type==='uint'?'number':'text',min:f.min,max:f.max,maxLength:512,autoComplete:'off',
                  placeholder:f.type==='list'?'多项用英文逗号分隔':'请填写模拟值'}))
          })),
        box('kl-actions',button(busy?'正在生成…':'生成第一条命令',()=>advance([]),'primary','workflow',{disabled:busy})))
    }
    const processData=frame=>{
      if(!frame)return null
      const {argv,input,record}=frame
      const streams={inherit:'继承',pipe:'管道',null:'丢弃',stdout:'合并到标准输出'}
      return h('details',{className:'kl-process-record'},
        h('summary',null,'查看原始参数与输入输出 · '+argv.length+' 个字段'),
        h('dl',null,...[['工作目录',record.cwd==='.'?'工程根目录':record.cwd],
          ['标准输入',streams[record.stdin]],['标准输出',streams[record.stdout]],['标准错误',streams[record.stderr]],
          ...(input===null?[]:[['输入内容',JSON.stringify(input)]])].flatMap(([name,value])=>
            [h('dt',{key:name},name),h('dd',{key:'v'+name},value)])),
        h('pre',{'aria-label':'原始参数数组'},pretty(argv)))
    }
    const status=()=>pending?box('kl-column',
      box('kl-head',h('strong',null,'第 '+(pending.index+1)+' 步 · 模拟'+labels[pending.phase]),tag(pending.target,'blue')),
      h('pre',{className:'kl-trial-wire'},pending.command),processData(pending.process),
      h('label',{className:'kl-field'},'模拟标准输出',h('textarea',{ref:prompt,disabled:busy,value:reply.stdout,maxLength:8192,spellCheck:false,
        placeholder:'填写该命令的模拟回显，可以留空',onChange:e=>change({...reply,stdout:e.target.value})})),
      box('kl-trial-fields reply',
        h('label',{className:'kl-field'},'退出码',h('input',{type:'number',min:0,max:255,disabled:busy,value:reply.exit_code,
          onChange:e=>change({...reply,exit_code:e.target.value===''?'':Number(e.target.value)})})),
        h('label',{className:'kl-field'},'模拟标准错误',h('textarea',{value:reply.stderr,disabled:busy,maxLength:8192,
          placeholder:'可选',onChange:e=>change({...reply,stderr:e.target.value})}))),
      box('kl-actions',button(busy?'核对中…':'提交模拟回显',()=>advance([...answers,{token:pending.token,reply}]),'primary','arrow',
        {disabled:busy||!Number.isInteger(reply.exit_code)||reply.exit_code<0||reply.exit_code>255}),
        answers.length>0&&button('上一步',()=>advance(answers.slice(0,-1)),'plain',null,{disabled:busy}))):
      result.status==='completed'?box('kl-column',box('kl-head',h('strong',null,'解析结果'),tag('隔离复演完成','green')),
        h('pre',{className:'kl-trial-wire'},pretty(result.result))):
        box('kl-column',h('strong',null,reasons[result.outcome]||'复演中止'),note(result.message,true),
          answers.length>0&&button('修改最后一条回显',()=>advance(answers.slice(0,-1)),'plain',null,{disabled:busy}))
    return box('kl-trial kl-column',
      box('kl-head',box('kl-actions',tag(description.recordOnly?'仅数据复演':'仅模拟','blue'),h('strong',null,description.deployment)),
        result&&button('重新填写参数',()=>{show(null);remember([]);warn('');change({stdout:'',stderr:'',exit_code:0})},'plain','refresh',{disabled:busy})),
      description.recordOnly?note((service?'内网服务':'本机')+'只处理模拟参数和回显。所示进程不会启动，也不会发送给网关。请勿输入真实资料。'):
      service?note('内网隔离复演 · 团队服务仅用模拟数据处理本次请求，不连接设备。结果不能证明现场效果。'):
        note('只在本机生成命令和解析模拟回显。不会连接设备，结果不能证明现场生效或恢复。请勿输入真实账号、IP 或密码。'),
      description.recordOnly&&description.workspace?.length>0&&h('details',{className:'kl-process-record'},
        h('summary',null,'原工程初始化记录 · '+description.workspace.length+' 项'),
        note('只展示学习时观察到的创建动作。复演不会创建这些文件或目录。'),
        h('dl',null,...description.workspace.flatMap(({kind,path,after},i)=>[
          h('dt',{key:'k'+i},(after?'第 '+after+' 条命令后':'首条命令前')+' · '+(kind==='file'?'空文件':'目录')),
          h('dd',{key:'p'+i},path)]))),
      switcher,
      error&&note(error,true),
      busy?operation('working',result?'正在核对模拟回显并计算下一步':'正在生成第一条命令'):
        pending&&operation('waiting','等待填写模拟回显'),
      result?status():params(),
      result?.trace.length>0&&h('details',{className:'kl-trial-history'},h('summary',null,'已复演 '+result.trace.length+' 步'),
        ...result.trace.map((row,i)=>h('div',{key:i},
          box('kl-head',h('strong',null,(i+1)+' · '+labels[row.phase]+' · '+row.target),tag('退出码 '+row.exit_code,row.exit_code||row.accepted===false?'red':'green')),
          h('pre',null,row.command),processData(row.process),h('pre',null,pretty(answers[i].reply)),
          row.skipped&&note('该退出码按原操作规则跳过模拟恢复。'),
          row.accepted===false&&note('模拟恢复回显不符合预期。',true),
          button('从这步重试',()=>advance(answers.slice(0,i)),'plain',null,{disabled:busy}))))
    )
  }
}
