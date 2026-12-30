import assert from 'node:assert/strict'
import test from 'node:test'
import { parameterSchema, parameterValues } from '../src/build-parameters.js'

const spec = [
  {key:'manifest_branch', label:'构建基线分支', type:'branch', required:true, default:'master', options:['master','release/v2']},
  {key:'build_variant', label:'构建变体', type:'select', options:['debug','hitest','product','asan'], required:true},
  {key:'product', label:'产品', type:'text', placeholder:'输入产品型号', description:'以流水线定义为准'},
  {key:'parallelism', label:'并发数', type:'integer', min:0, max:16, default:0},
  {key:'collect_logs', label:'保留日志', type:'boolean', default:false},
]
const invalid = {code:'INVALID_BUILD_PARAMETERS'}
const identity = {manifest_branch:'feature/多仓', build_variant:'hitest'}

test('parameters are opt-in, stable in field order, and independent of workspace defaults', () => {
  assert.equal(parameterSchema(undefined),undefined)
  const schema = parameterSchema(spec)
  assert.deepEqual(schema,spec)
  const values = parameterValues(schema,{collect_logs:false,parallelism:0,product:'  Z  ',...identity})
  assert.deepEqual(Object.keys(values),spec.map(field=>field.key))
  assert.deepEqual(values,{...identity,product:'Z',parallelism:0,collect_logs:false})
  assert.deepEqual(parameterValues(schema,identity),identity)
  assert.deepEqual(parameterValues(schema,{collect_logs:true},{partial:true}),{collect_logs:true})
  assert.throws(()=>parameterValues(schema,{build_variant:'debug'}),invalid)
  assert.throws(()=>parameterValues(schema,{parallelism:20},{partial:true}),invalid)
  assert.deepEqual(schema,spec)
})

test('parameter declarations reject invalid types, duplicate names, and shape or size violations', () => {
  const fields = Array.from({length:32}, (_,i)=>({key:'p'+i,label:'选项',type:'text'}))
  const options = fields.flatMap(row=>[row.key,row.key+'b'])
  assert.equal(parameterSchema(fields).length,32)
  assert.equal(parameterSchema([{...fields[0],type:'select',options}])[0].options.length,64)
  for (const raw of [[],null,{},[null],[...fields,spec[0]], [spec[0],spec[0]],
    [{...spec[0],type:'text'}], [{...spec[0],options:['valid','bad..ref']}],
    [{...spec[1],default:'other'}], [{...spec[1],options:['other']}], [{...spec[1],required:false}],
    [{...spec[2],label:'x'.repeat(65)}], [{...spec[2],placeholder:'x'.repeat(257)}],
    [{...spec[2],description:'a\nb'}], [{...spec[2],default:''}], [{...spec[2],type:'select'}],
    [{...spec[2],type:'select',options:[...options,'more']}], [{...spec[2],options:['other']}],
    [{...spec[2],type:'select',options:['A',' A ']}], [{...spec[2],type:'script'}],
    [{...spec[2],command:'not supported'}], [{...spec[2],required:1}],
    [{...spec[3],default:17}], [{...spec[3],min:20}], [{...spec[3],min:0.5}],
    [{...spec[4],default:'false'}], [{...spec[4],max:1}]]) assert.throws(()=>parameterSchema(raw),invalid)
})

test('authentication controls validate typed values and still reject actual credential inputs', () => {
  const fields = parameterSchema([
    {key:'enable_auth_test',label:'测试认证',type:'boolean'},
    {key:'enable_token_stats',label:'统计令牌',type:'boolean'},
    {key:'token_count',label:'个数',type:'integer',min:0},
    {key:'auth_mode',label:'模式',type:'select',options:['off','test']},
  ])
  const input = {enable_auth_test:true, enable_token_stats:false, token_count:3, auth_mode:'test'}
  assert.deepEqual(parameterValues(fields,input), input)
  for (const key of Object.keys(input)) assert.throws(() => parameterValues(fields,{[key]:'PRIVATE'}), invalid)
  for (const type of ['text','integer','select','branch']) {
    assert.throws(() => parameterSchema([spec[0],{key:'access_token',label:'PRIVATE',type}]),
      {...invalid, parameterIndex:2, parameterIssue:'credential'})
  }
  assert.throws(() => parameterSchema([{key:'job_id',label:'编号',type:'boolean'}]),
    {...invalid,parameterIndex:1,parameterIssue:'reserved'})
})

test('untrusted keys cannot shadow source, protocol, object or credential fields', () => {
  for (const key of ['build_id','request_id','job_id','repositories','repo_id','branch','commit','version','parameters',
    'constructor','prototype','__proto__','hasOwnProperty','toString','privateKey','api_key','token','access_token',
    'password','clientSecret','credential','authorization','bearer','cookie','nested.key','x'.repeat(65),'0a'])
    assert.throws(()=>parameterSchema([{key,type:'text',label:'字段'}]),invalid)
  const schema=parameterSchema(spec)
  for (const input of [null,[], {...identity,branch:'override'}, {...identity,['__proto__']:'x'}])
    assert.throws(()=>parameterValues(schema,input),invalid)
})

test('parameter values validate short branch names, explicit scalar types and option membership without echoing input', () => {
  const schema = parameterSchema(spec)
  for (const name of ['HEAD','@','refs/heads/x','a/../b','/old','trailing/','x.lock','@{1}','-c','a..b','test x','a:b','a~2',
    'a^','a*','test?','a\\b','main[0]','main.','x/.hidden','x//y','x\0y']) {
    assert.throws(()=>parameterValues(schema,{...identity,manifest_branch:name}),invalid)
  }
  for (const patch of [{build_variant:'unlisted'}, {product:'s'.repeat(257)}, {product:1}, {product:[]}, {product:''},
    {parallelism:-1}, {parallelism:17}, {parallelism:1.5}, {parallelism:'1'}, {parallelism:true}, {collect_logs:'false'}, {collect_logs:0}])
    assert.throws(()=>parameterValues(schema,{...identity,...patch}),invalid)
  assert.throws(()=>parameterValues(schema,{...identity,build_variant:'PRIVATE_SETTING'}),
    error=>error.code===invalid.code && !error.message.includes('PRIVATE_SETTING'))
})
