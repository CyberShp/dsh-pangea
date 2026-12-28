import test from 'node:test'
import assert from 'node:assert/strict'
import { workerPrompt, workerContinuationPrompt } from '../src/source-first-acp.js'

const action = { stage:'targeted_closure', role:'closure', action_id:'run:closure:unit-0076', unit_id:'unit-0076' }
const task = { unit_id:action.unit_id, version_set_id:'previous-review',
  record_contracts:{sequence_review:'sequence-path-review-v1'} }
const args = {action, opened:{task},cwd:'/work',dataRoot:'/data',runId:'run',taskId:'original',reviewEnabled:true}
const rejected = {...action,pending_repair:{attempt:1, error:{code:'IncompleteSourceFirstResult',
  message:'unit-0076/rec-new 缺少时序对照依据：paths[1]'}}}

test('closure uses its own action and the latest flow record for evidence on every delivery path',()=>{
  for(const text of [workerPrompt(args),workerContinuationPrompt({...args,sameAction:false}),
    workerContinuationPrompt({...args,sameAction:true}),workerContinuationPrompt({...args,sameAction:true,action:rejected})]) {
    assert.match(text,/"kind":"note"/)
    assert.match(text,/"format_version":"sequence-path-review-v1"/)
    assert.ok(text.includes('"version_set_id":"'+action.action_id+'"'))
    assert.ok(text.includes('"unit_id":"'+action.unit_id+'"'))
    assert.doesNotMatch(text,/"version_set_id":"previous-review"/)
    for(const field of ['record_id', 'base_revision', 'ready', 'paths[0]', 'sequence.fragments[0].operands[0]', 'basis', 'field=sequence']) {
      assert.ok(text.includes(field),field)
    }
  }
})
test('rejected delivery cannot authorize repeating its earlier finish or bypassing the finding',()=>{
  const text=workerContinuationPrompt({...args,action:rejected,sameAction:true})
  assert.ok(text.includes('rec-new 缺少时序对照依据'))
  assert.doesNotMatch(text,/若当前 revision 已有有效 completion 则直接结束/)
  assert.match(text,/新 revision/)
  const normal=workerContinuationPrompt({...args,sameAction:true})
  assert.match(normal,/若当前 revision 已有有效 completion 则直接结束/)
})
test('the new closure memo is gated on both stage and frozen contract',()=>{
  for(const p of [{...args,action:{...action,stage:'unit_analysis'}},{...args,opened:{task:{}}},
    {...args,opened:{task:{record_contracts:{sequence_review:'other'}}}}]){
    assert.doesNotMatch(workerContinuationPrompt(p),/sequence-path-review-v1/)
  }
})
test('flow-only and deferred contracts do not inject legacy review work into initial, resumed or compacted prompts', () => {
  const deferred = { deferred_fields: { record_contracts: { input_id: 'task:record_contracts' } } }
  for (const current of [deferred, { record_contracts: { diagram: 'flow-only-v1' } },
    { record_contracts: { diagram: 'flow-only-v1', sequence_review: 'sequence-path-review-v1' } }]) {
    const context = { ...args, opened: { task: current } }
    for (const prompt of [workerPrompt(context), workerContinuationPrompt({ ...context, sameAction: false }),
      workerContinuationPrompt({ ...context, sameAction: true })]) {
      assert.doesNotMatch(prompt, /sequence-path-review-v1|sequence\.fragments|时序复核|sequence_review/)
      if (current === deferred) assert.match(prompt, /input-read --input-id task:record_contracts/)
    }
  }
})
