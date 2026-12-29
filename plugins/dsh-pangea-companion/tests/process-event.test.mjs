import { test } from 'node:test'
import assert from 'node:assert/strict'
import { processEvent } from '../src/process-event.js'

test('analysis event rows use structured status and timings, never technical ids or output', () => {
  const original = Object.freeze({ stage:'source_first_host_call', phase:'adapter/settle',
    status:'ok', duration_ms:1259, session_id:'hidden', output:'raw' })
  assert.deepEqual(processEvent(original), {title:'核对本次交付', tone:'ok', note:'完成', duration:'1.26 秒'})
  assert.equal(processEvent({...original, duration_ms:0}).duration, '0 ms')
  assert.equal(processEvent({...original, duration_ms:-1}).duration, '')
  assert.equal(processEvent({...original, status:'error'}).note, '失败')
  assert.equal(processEvent({...original, status:'start'}).note, '开始')
})

test('unknown stages and informational events make no claims about success', () => {
  assert.deepEqual(processEvent({stage:'constructor', status:'complete'}), {
    title:'运行事件', tone:'info', note:'', duration:'',
  })
  assert.equal(processEvent({stage:'acp_job_settled'}).note, '')
  assert.equal(processEvent({stage:'source_first_host_call', phase:'__proto__'}).title, '执行分析步骤')
  assert.equal(processEvent({stage:'source_first_worker_paused'}).title, '单元已暂停')
})
