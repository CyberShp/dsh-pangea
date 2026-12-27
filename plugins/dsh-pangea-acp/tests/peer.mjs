// Deterministic ACP wire peer. No external CLI, model or network.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
const [directory, provider, mode='normal'] = process.argv.slice(2)
let id, turn=0, pending, model='fixture/default', effort='medium'
const path = () => join(directory, provider + '-' + id + '.json')
const save = () => writeFileSync(path(), JSON.stringify({id, turn, model}))
const options = () => [{ id:'llm', category:'model', type:'select', name:'Model', currentValue:model,
  options:['fixture/default','fixture/test'].map(value => ({ value, name:value })) },
  ...(mode.startsWith('verify-') && model==='fixture/test' ? [{
    id:'effort', category:'thought_level', type:'select', name:'Effort', currentValue:effort,
    options:['low','medium'].map(value => ({value,name:value}))
  }] : [])]
const send = value => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n')
const event = update => send({method:'session/update',params:{sessionId:id,update}})
for await (const line of createInterface({input:process.stdin})) {
  const {id:rpc,method,params}=JSON.parse(line)
  appendFileSync(join(directory,provider+'.jsonl'), JSON.stringify({method,id:params?.sessionId,turn,provider,child:process.pid,
    configId:params?.configId, value:params?.value,
    marker:process.env.PANGEA_WORKER_TRANSPORT, mcp:params?.mcpServers?.map(s=>s.name)})+'\n')
  const reply = result => send({id:rpc,result})
  const error = message => send({id:rpc,error:{code:-32602,message}})
  if(method==='initialize') {
    if(mode==='hang') continue
    if (['locked', 'busy', 'closed'].includes(mode)) {
      const reason = { locked:'database is locked', busy:'SQLITE_BUSY', closed:'unrelated startup failure' }[mode]
      process.stderr.write(reason+'\n', () => process.exit(1))
      break
    }
    reply({protocolVersion:1, agentCapabilities:{loadSession:mode!=='no-load', mcpCapabilities:{http:true}}})
  } else if(method==='session/new') {
    if (mode==='verify-legacy-mcp' && params.mcpServers?.length) {error('Unsupported MCP servers');continue}
    id = mode==='duplicate' ? 'identical-id' : randomUUID()
    save()
    if (mode==='verify-legacy-model') {
      reply({sessionId:id,models:{currentModelId:model,availableModels:[{modelId:'fixture/test',name:'Test'}]},
        configOptions:[{id:'old-effort',category:'thought_level',type:'select',name:'Effort',currentValue:'medium',
          options:['low','medium'].map(value=>({value,name:value}))}]})
    } else reply({sessionId:id,configOptions:options()})
  } else if(method==='session/set_model') {
    model=params.modelId; save(); reply({})
  } else if(method==='session/load') {
    id=params.sessionId
    if(mode==='hold-load') while(existsSync(join(directory,'hold-'+id))) await wait(10)
    if(mode==='busy-after-init') {
      process.stderr.write('SQLITE_BUSY\n', () => process.exit(1))
      break
    }
    try {
      const state=JSON.parse(readFileSync(path(),'utf8'))
      turn=state.turn
      model=state.model
      reply({sessionId: mode==='wrong' ? 'other' : id,configOptions:options()})
    } catch { error('Unknown session') }
  } else if(method==='session/set_config_option') {
    if (params.configId==='effort') {
      if (mode!=='verify-ignore') effort=params.value
      if (mode==='verify-switch') model='fixture/default'
    } else model=params.value
    save(); reply({configOptions:options()})
  } else if(method==='session/prompt') {
    turn++
    save()
    const text=params.prompt[0]?.text
    if(text==='hold') {pending=rpc; continue}
    if(text==='metadata') {
      const usage=used=>event({sessionUpdate:'usage_update',used,size:65536})
      const config=()=>event({sessionUpdate:'config_option_update',configOptions:options()})
      usage(300); config(); usage(300); config()
      usage(100)
      for(let i=0;i<2;i++) event({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'same'}})
      reply({stopReason:'end_turn'})
      continue
    }
    if(text==='dangling') event({sessionUpdate:'tool_call',toolCallId:'open',title:'read',kind:'read',status:'in_progress'})
    if(text==='done') {
      event({sessionUpdate:'tool_call',toolCallId:'a',title:'read',kind:'read',status:'pending'})
      event({sessionUpdate:'tool_call_update',toolCallId:'a',status:'completed'})
    }
    event({sessionUpdate:'agent_message_chunk',content:{type:'text',text:[provider, model, turn, text].join('|')}})
    reply({stopReason:'end_turn'})
  } else if(method==='session/cancel' && pending) {
    send({id:pending,result:{stopReason:'cancelled'}})
    pending=undefined
  }
}
