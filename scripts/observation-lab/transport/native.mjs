// Isolated observation experiment using the PANGEA case path and a loopback simulator.
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const root=process.cwd()
assert(process.env.OBS_LAB_MODEL && process.env.OBS_LAB === root, 'Use the isolated runner')
const [suite,phase]=process.argv.slice(2)
assert(/^[a-z0-9-]+$/.test(suite) && ['cold','warm'].includes(phase))
const name=suite+'-'+phase
const cold=phase==='cold'
const exam=path.join(root,'exams',cold?'cold':name)
const project=path.join(root,'work',suite)
const dataRoot=path.join(project,'pangea-data')
const runId='isolated-'+name
const output=path.join(root,'audit',name)
const save=(file,data)=>fs.writeFileSync(path.join(output,file),JSON.stringify(data,null,2)+'\n')
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const spec=read(path.join(exam,'spec.json'))
const meta=read(path.join(root,'meta.json'))
const item=read(path.join(exam,'case.json'))
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const shaText=t=>createHash('sha256').update(t).digest('hex')
const src=process.env.LAB_PLUGIN_SRC; assert(src)
const names=['nas','diagnose']
const allFiles=p=>fs.existsSync(p)?fs.readdirSync(p,{recursive:true}).filter(f=>fs.statSync(path.join(p,f)).isFile()).sort():[]
const learnedDir=path.join(dataRoot,'.pangea/live-skill-learning')
const archive=()=>Object.fromEntries(allFiles(learnedDir).filter(f=>f.endsWith('/SKILL.md')).map(f=>[f,sha(path.join(learnedDir,f))]))
const orig=path.join(root,'audit',suite+'-cold')
assert.equal(fs.existsSync(project),!cold)
assert(!fs.existsSync(output))
fs.mkdirSync(output)
if(cold){
  fs.mkdirSync(path.join(project,'.agents','pangea'),{recursive:true})
  fs.writeFileSync(path.join(project,'.agents/pangea/dsh.md'),'# Isolated offline verification\n')
} else {
  assert.deepEqual(read(path.join(orig,'archive-after.json')),archive())
}
const inputDirectory=path.join(dataRoot,'runs',runId,'inputs')
assert(!fs.existsSync(inputDirectory))
fs.mkdirSync(path.join(inputDirectory,'source'),{recursive:true})
if(cold) {
  const copies=path.join(inputDirectory,'source','wa5')
  const materials=path.join(root,'learner','materials')
  for(const part of ['product','automation']){
    fs.cpSync(path.join(materials,part),path.join(copies,part),{recursive:true})
  }
  const files=allFiles(copies).filter(f=>f.startsWith('automation/'))
  assert.equal(files.length,6)
  const assets=path.join(inputDirectory,'assets')
  fs.cpSync(path.join(materials,'manual'),path.join(assets,'manual'),{recursive:true})
  const manuals=allFiles(assets)
  assert.equal(manuals.length,1)
  fs.writeFileSync(path.join(assets,'manifest.json'),JSON.stringify({
    run_id:runId,assets:manuals.map(file=>({frozen_normalized_text_path:'inputs/assets/'+file}))
  }))
  fs.writeFileSync(path.join(inputDirectory,'source-manifest.json'),JSON.stringify({
    scope_expansion:{context_files:files.map(file=>({repo_id:'wa5',path:file,reason:'test_tool_reference'}))}
  }))
}
save('archive-before.json',archive())
save('input-files.json',allFiles(inputDirectory))
assert(!fs.existsSync(path.join(dataRoot,'skills')))
assert(!cold||!Object.keys(archive()).length)
const sources=Object.fromEntries(allFiles(src).filter(f=>/^(live-.*\.(?:js|mjs)|index\.js|pangea-verify-bridge\.js)$/.test(f)).map(f=>[f,sha(path.join(src,f))]))
save('plugin-source-hashes.json',sources)
process.env.PANGEA_LOCAL_SKILLS_ROOT=path.join(root,'existing-skills')
assert(process.env.PANGEA_VERIFY_ROOT)
delete process.env.PANGEA_VERIFY_KNOWLEDGE_PACK
delete process.env.PANGEA_VERIFY_OFFICIAL_KNOWLEDGE_PACK
const {LiveVerificationService,createLiveVerificationRunner,createLiveSkillLearner}=await import(path.join(src,'live-verification.js'))
const {liveVerificationRouteHandler}=await import(path.join(src,'index.js'))
const {loadPangeaVerify}=await import(path.join(src,'pangea-verify-bridge.js'))
const {mod}=await loadPangeaVerify()
assert(mod.startGatewaySession)
const {observe}=await import(path.join(src,'term-proof.mjs'))
observe(mod.SshTransport)
import {startServers} from './ssh-lab.mjs'
import { startLink } from './loss-link.mjs'
const servers=await startServers(root)
const chaos=read(path.join(root,'spec-local.json'))
const link=await startLink(root,servers.ports,chaos)
const baseRead=mod.SshTransport.prototype.readBackground
mod.SshTransport.prototype.readBackground=async function(jobId,waitMs){
 const start=Date.now(),result=await baseRead.call(this,jobId,waitMs),ready=Date.now()
 if(result.exit_code===0)await delay(result.target===chaos.late?420:5)
 fs.appendFileSync('audit/reads.jsonl',JSON.stringify({jobId,node:result.target,start,ready,returned:Date.now(),exit:result.exit_code})+'\n')
 return result
}
for(const [n,v] of Object.entries(link.ports))process.env['LAB_'+n.toUpperCase()+'_PORT']=String(v)
process.env.LAB_SSH_PASSWORD=servers.password
const device=spawn('python3',['-B','sim/device.py'],{cwd:root,stdio:'inherit'})
const stopped=once(device,'exit')
try{
for(let i=0;i<200&&!fs.existsSync('audit/device.json');i++)await delay(40)
save('initial.json',read('audit/device.json'))
const starts=[]
const sessionLabels=[]
const runtime={agents:{get:id=>({id})},subagents:{
  async start(provider,{label,prompt,scratchDirectory,signal,agentOptions,parent}){
    assert.equal(provider,'codex-exec')
    assert.equal(agentOptions.model,process.env.OBS_LAB_MODEL)
    const isLearning=label.startsWith('Skill 学习')
    const role=isLearning?'learn':'verify'
    const invocation=name+'-'+role
    const actual=prompt.map(x=>x.text).join('\n')
    const workerId=randomUUID()
    const start={role,invocation,provider,label,scratchDirectory,workerId,parentId:parent.id,prompt_sha256:shaText(actual),started:Date.now()}
    console.log(new Date().toISOString(),role,label)
    assert(!starts.some(e=>e.role===role))
    starts.push(start)
    save('model-starts.json',starts)
    save('session-labels.json',sessionLabels)
    fs.writeFileSync(path.join(output,role+'-prompt.md'),actual)
    save(role+'-initial-files.json',allFiles(scratchDirectory))
    if(isLearning){
      assert(!fs.existsSync(path.join(scratchDirectory,'.gateway.json')))
      assert(!fs.existsSync(path.join(scratchDirectory,'skills/nas/SKILL.md')))
      assert(!fs.existsSync(path.join(scratchDirectory,'skills/diagnose/SKILL.md')))
      save('learning-boundary.json',{target_key_visible:actual.includes(item.projection_id),title_visible:actual.includes(item.title),tag_visible:actual.includes(spec.tag),actions_visible:item.step_pairs.filter(p=>actual.includes(p.action)).length})
    } else {
      const config=read(path.join(scratchDirectory,'.gateway.json'))
      assert.equal(new URL(config.url).hostname,'127.0.0.1')
      const input=read(path.join(scratchDirectory,'input.json'))
      assert.equal(input.mode,'case')
      assert.equal(input.targets.length,1)
      assert(!input.knowledge_catalog?.cards?.length)
      if(!cold)assert(!input.tool_reference_files?.length)
      save('loaded.json',input.skill_context?.[0]?.sources||[])
      save('verification-boundary.json',{tool_reference_count:input.tool_reference_files?.length||0,sourceFiles:allFiles(path.join(inputDirectory,'source')),previous_run_path:!cold&&actual.includes(path.join(dataRoot,'runs','isolated-'+suite+'-cold')),gateway_host:new URL(config.url).hostname})
    }
    const args=[path.join(root,'enter_model.py'),scratchDirectory,invocation]
    if(!isLearning)args.push('loopback')
    const child=spawn('python3',args,{cwd:root,signal,stdio:['pipe','inherit','inherit']})
    child.stdin.end(actual)
    return {id:workerId,result:once(child,'exit').then(([code])=>{
      if(code!==0) throw Error('codex exec failed '+code)
      const logRoot=path.join(root,'logs',invocation)
      const metadata=read(logRoot+'.run.json')
      const evts=fs.readFileSync(logRoot+'.jsonl','utf8').trim().split('\n').map(s=>JSON.parse(s))
      start.exit=metadata.exit
      start.thread_id=evts.find(e=>e.type==='thread.started')?.thread_id
      start.completed=evts.some(e=>e.type==='turn.completed')
      start.ended=Date.now()
      save('model-starts.json',starts)
      assert.equal(sha(logRoot+'.prompt.md'),start.prompt_sha256)
      if(isLearning){
        const sketch={}
        for(const skill of names){
          const dst=path.join(output,'generated',skill)
          const file=path.join(scratchDirectory,'skills',skill,'SKILL.md')
          if(!fs.existsSync(file)){sketch[skill]=null;continue}
          fs.mkdirSync(dst,{recursive:true})
          fs.copyFileSync(file,path.join(dst,'SKILL.md'))
          sketch[skill]=sha(file)
        }
        save('skill-hashes.json',sketch)
      }
      return fs.readFileSync(logRoot+'.txt','utf8')
    })}
  }
}}
const injection={resolveModel:async (_,v)=>v.model,createSession:async (_,dir,label)=>{
  const id=randomUUID()
  sessionLabels.push({dir,label,id})
  return id
}}
const runner=createLiveVerificationRunner(runtime,injection)
const learner=createLiveSkillLearner(runtime,injection)
const env={id:'offline',name:meta.vendor+' '+meta.version+' 模拟环境',firmware_version:meta.version,service_topology:'array 为模拟控制器，host、host2 为可用的独立模拟客户端。设备接口限所附手册，均与 SSH 管理网络隔离。',host:{ip:'192.0.2.8',username:'simulator'},array:{ip:'192.0.2.7',username:'simulator'}}
const service=new LiveVerificationService({
  environments:{get:async k=>k===env.id?env:null},ssh:{createSession:()=>{throw Error('Expected pangea-verify gateway')}},
  runWorker:runner,learnSkills:learner,
})
const run={run_id:runId,details:{test_cases:[item],risks:[]},input_materials:[]}
const req=Object.assign(Readable.from([JSON.stringify({action:'start_case',cwd:project,run_id:runId,target_key:item.projection_id,environment_id:env.id,provider_id:'codex-exec',agent_model:process.env.OBS_LAB_MODEL})]),{method:'POST',url:'/',headers:{'sec-fetch-site':'same-origin'}})
let status,response
const res={writeHead(code){status=code},end(text){response=JSON.parse(text)}}
await liveVerificationRouteHandler(req,res,service,null,runtime,{resolveRoot:async()=>dataRoot,readRun:async()=>run})
assert.equal(status,202,JSON.stringify(response))
const id=response.task.id
console.log('verify_id='+id)
let step=''
while(service.busy()){
  const {task}=await service.get(dataRoot,id)
  const p=task.progress?.step_index??task.progress?.stage
  if(p!==step){console.log(new Date().toISOString(),p); step=p; fs.appendFileSync(path.join(output,'stages.jsonl'),JSON.stringify({time:Date.now(),stage:p,message:task.progress?.message})+'\n')}
  await delay(500)
}
const {task,transcript}=await service.get(dataRoot,id)
save('record.json',task);save('gateway.json',transcript)
save('archive-after.json',archive())
await service.dispose()
console.log(JSON.stringify({task:task.status,error:task.error,typed:task.case_results?.[0]?.business_outcome,cleanup:task.cleanup?.status,total:transcript.length,starts:starts.map(s=>s.role)}))
if(task.status!=='completed') process.exitCode=1
}finally{
 delete process.env.LAB_SSH_PASSWORD
 await link.close()
 await servers.close()
 fs.writeFileSync('audit/shutdown','')
 await stopped
 save('final.json',read('audit/device.json'))
}
