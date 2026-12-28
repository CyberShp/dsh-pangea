import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import { createCaseSemantics } from 'dsh-pangea-companion/case-semantics'
import { parseCaseBatch } from 'dsh-pangea-companion/case-parser'
import { LiveVerificationService } from 'dsh-pangea-companion/verification'
import { configuredCaseSemantics } from '../src/live-semantic-provider.js'

const row = {
  target_key:'opaque-fixture', kind:'case', title:'采样', domain:'climate',
  steps:['麻烦把探头 KZ-12 的当前湿度查一遍，留下读数。'], expected_results:['湿度在范围内'],
  constraints:['只读'], cleanup:['无变更'],
}
const valid = JSON.stringify({object:'KZ-12', fields:['湿度']})
const sample = {source:{id:'other-identifier',kind:'paste'},text:'标题：采样\n业务域：climate\n步骤：麻烦把探头 KZ-12 的当前湿度查一遍，留下读数。\n预期：湿度在范围内\n约束：只读\n清理：无变更'}
async function context(t) {
  const root = await mkdtemp(path.join(os.tmpdir(),'semantic-case-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const options = {dataRoot:path.join(root,'project')}
  const calls = []
  const engine = (patch={}) => createCaseSemantics({
    cacheRoot:path.join(root,'private'),identity:'offline/v1',
    infer:async ({prompt})=>{ calls.push(prompt); return valid }, ...patch,
  })
  return {options,calls,engine}
}

test('preview stores only grounded intent, independent of identifiers, and recomputes on changes', async t => {
  const {options,calls,engine}=await context(t)
  const prepared=await parseCaseBatch(sample,{...options,caseSemantics:engine()})
  assert.equal(prepared.semantic[0].status,'miss')
  assert.equal(prepared.semantic[0].route,'model')
  const result=await engine().parse(row,options)
  assert.equal(result.metrics.status,'hit')
  assert.equal(result.metrics.inference_ms,0)
  assert.equal(result.plan.target_key,row.target_key)
  assert.deepEqual(result.plan.first_read,{status:'candidate',step:1,object:'KZ-12',fields:['湿度']})
  const [start,end]=result.plan.steps[0].evidence_range
  assert.match(row.steps[0].slice(start,end),/KZ-12.*湿度.*查/)
  assert.equal(calls.length,1)
  assert.doesNotMatch(calls[0],/other-identifier|opaque-fixture|case-1|private|project/)
  for (const patch of [{title:'另一标题'}, {domain:'sensors'}, {expected_results:['温度稳定']},
    {constraints:['仅读']}, {cleanup:['无']}, {steps:[...row.steps,'核实回执']}]) {
    assert.equal((await engine().parse({...row,...patch},options)).metrics.status,'miss')
  }
  assert.equal((await engine({identity:'offline/v2'}).parse(row,options)).metrics.status,'miss')
  assert.equal((await engine().parse(row,{dataRoot:options.dataRoot+'2'})).metrics.status,'miss')
})

test('a host veto is effective even if the model always wants to read', async t => {
  const {options,calls,engine}=await context(t)
  for (const patch of [
    {constraints:['需要等待批准']}, {constraints:['本次禁止访问设备']},
    {preconditions:['仅有离线副本']}, {steps:['先计算本日上限，再查询 KZ-12 的湿度']},
    {steps:['请取得管理员许可，查看 KZ-12 的湿度']}, {steps:['把 KZ-12 或 KZ-13 的湿度查一下']},
    {steps:['查询 KZ-12 的湿度，以本地缓存为依据']}, {title:'尚未放行'},
    {steps:['检查 KZ-12 的湿度；发送指令']}, {variants:['替代方案']},
  ]) assert.equal((await engine().parse({...row,...patch},options)).plan.first_read.status,'review')
  assert.equal(calls.length,0)
})

test('reject instructions, guesses, partial IDs and fields absent from the original action', async t => {
  const {options,engine}=await context(t)
  for(const output of [
    {object:'KZ-1',fields:['湿度']},{object:'KZ-12',fields:['风速']},{object:'KZ-12',fields:[]},
    {object:'KZ-12',fields:['湿度'],command:'do something'}, {object:'KZ-12; echo',fields:['湿度']},
    {decision:'read',object:'KZ-12',fields:['湿度'],evidence:'查 KZ-12 的湿度'},
    {decision:'read',object:'KZ-12',fields:['湿度'],evidence:'KZ-12'},
    {decision:'review',extra:true}, null, 'bad',
  ]) {
    const res=await engine({infer:async()=>JSON.stringify(output)}).parse(row,options)
    assert.equal(res.metrics.status,'fallback',JSON.stringify(output))
    assert.equal(res.plan.first_read.status,'review')
  }
  const good=await engine().parse(row,options)
  assert.equal(good.metrics.status,'miss')
  assert.equal(good.plan.first_read.status,'candidate')
})

test('model review is a cacheable negative result, a timeout is not', async t => {
  const {options,engine,calls}=await context(t)
  const slow=engine({timeoutMs:15,infer:async ({signal})=>{await delay(160,null,{signal});return valid}})
  const guard=setTimeout(()=>{},300)
  try {
    assert.equal((await slow.parse(row,options)).metrics.status,'fallback')
  } finally { clearTimeout(guard) }
  const checked=await engine({infer:async()=>'{"decision":"review"}'}).parse(row,options)
  assert.equal(checked.metrics.status,'miss')
  const warm=await engine().parse(row,options)
  assert.equal(warm.metrics.status,'hit')
  assert.equal(warm.plan.first_read.status,'review')
  assert.equal(calls.length,0)
})

test('semantic preparation deduplicates work, does not start a device, and supports disposal', async t => {
  const {options,engine}=await context(t)
  const gate=Promise.withResolvers(), started=Promise.withResolvers()
  let n=0
  const caseSemantics=engine({infer:async()=>{ n++;started.resolve();return gate.promise }})
  const service=new LiveVerificationService({caseSemantics})
  const first=service.prepareCases(sample,options)
  await started.promise
  const second=service.prepareCases(sample,options)
  assert.equal(service.busy(),true)
  assert.deepEqual(service.getLocks(),{})
  await delay(20)
  gate.resolve(valid)
  const a=await Promise.all([first,second])
  assert.equal(n,1)
  assert.deepEqual(a.map(x=>x.semantic[0].status),['miss','shared'])
  assert.equal(service.busy(),false)
  await service.dispose()
  await assert.rejects(service.prepareCases(sample,options),/关闭/)
  const active=Promise.withResolvers()
  const next=new LiveVerificationService({caseSemantics:engine({identity:'cancel',
    infer:async ({signal})=>{active.resolve();await delay(2500,null,{signal});return valid}})})
  const rejected=assert.rejects(next.prepareCases(sample,options),/关闭/)
  await active.promise
  await next.dispose()
  await rejected
  assert.equal(next.busy(),false)
})

test('desktop provider requires an explicit absolute executable and valid host model', async t => {
  const {options}=await context(t)
  assert.equal(configuredCaseSemantics({}), undefined)
  assert.equal(configuredCaseSemantics({PANGEA_CASE_SEMANTIC_CLI:'codex',PANGEA_CASE_SEMANTIC_MODEL:'model'}), undefined)
  const configured = configuredCaseSemantics({PANGEA_CASE_SEMANTIC_CLI:path.join(options.dataRoot,'missing-file'),
    PANGEA_CASE_SEMANTIC_MODEL:'fixture',PANGEA_CASE_SEMANTIC_CACHE:options.dataRoot+'-cache'})
  const result=await configured.parse(row,options)
  assert.equal(result.metrics.status,'fallback')
  assert.equal(result.plan.first_read.status,'review')
})

test('a configured local CLI pre-reads a case in its own directory without inheriting device settings', {
  skip:process.platform === 'win32',
}, async t=>{
  const {options}=await context(t)
  const binary=options.dataRoot+'-mock'
  const code = [
    '#!/bin/sh',
    'test -z "$PANGEA_VERIFY_KNOWLEDGE_PACK" || exit 4',
    'test "$1" = exec || exit 5',
    'cat >/dev/null',
    "echo '"+JSON.stringify({type:'item.completed',item:{type:'agent_message',text:valid}})+"'",
    "echo '"+JSON.stringify({type:'turn.completed'})+"'",
  ].join('\n')
  await writeFile(binary,code,{mode:0o700})
  const env={PANGEA_CASE_SEMANTIC_CLI:binary,PANGEA_CASE_SEMANTIC_MODEL:'fixture',
    PANGEA_CASE_SEMANTIC_CACHE:options.dataRoot+'-cache', PANGEA_VERIFY_KNOWLEDGE_PACK:'private'}
  const result=await configuredCaseSemantics(env).parse(row,options)
  assert.equal(result.metrics.route,'model')
  assert.equal(result.metrics.status,'miss')
  assert.equal((await configuredCaseSemantics(env).parse(row,options)).metrics.status,'hit')
})
