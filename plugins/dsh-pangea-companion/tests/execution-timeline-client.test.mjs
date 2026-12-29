import assert from 'node:assert/strict'
import test from 'node:test'
import { createExecutionTimelineView, groupTimelineEvents } from '../src/execution-timeline-view.js'
import { createResultDrawer } from '../src/result-drawers.js'

const react = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }), Fragment: 'fragment', useState: value => [value, () => {}], useMemo: fn => fn(), useEffect() {}, useRef: value => ({ current: value }) }
const walk = node => Array.isArray(node) ? node.flatMap(walk) : node?.children ? [node, ...node.children.flatMap(walk)] : []
const text = node => Array.isArray(node) ? node.map(text).join('') : node?.children ? text(node.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''
const timeline = { start_at_ms: 1000, end_at_ms: 6000, observed_at_ms: 6000, projected_at_ms: 6000, is_live: false, lanes: [
  { session_id: 'session', title: '分析', history_status: 'recorded', segments: [
    { execution_id: 'one', action_id: 'a', start_at_ms: 1000, end_at_ms: 2000, status: 'finished' },
    { execution_id: 'two', action_id: 'a', start_at_ms: 4000, end_at_ms: 5000, status: 'paused' },
    { execution_id: 'old', action_id: 'b', start_at_ms: 5500, end_at_ms: null, status: 'unknown' },
  ], events: [{ seq: 1, execution_id: 'one', action_id: 'a', kind: 'turn_end', label: '回合返回（非进程停止）', at_ms: 1900 }] },
] }

test('timeline draws separate known execution windows and preserves unknown boundaries', () => {
  const View = createExecutionTimelineView(react), selected = []
  const nodes = walk(View({ timeline, onSession: value => selected.push(value) }))
  const bars = nodes.filter(node => node.props.className?.startsWith('pangea-timeline-segment'))
  assert.equal(bars.length, 2)
  assert.deepEqual(bars.map(node => node.props.style), [{ left: '0%', width: '20%' }, { left: '60%', width: '20%' }])
  assert.equal(nodes.some(node => node.props.className === 'pangea-timeline-now'), false)
  assert.match(text(nodes), /结束未知/)
  bars[1].props.onClick()
  assert.deepEqual(selected, [{ initialSessionId: 'session', initialActionId: 'a', initialExecutionId: 'two' }])
  assert.ok(nodes.some(node => node.props['aria-label']?.includes('回合返回（非进程停止）')))
})

test('stale running view stops at the last observed boundary without a live current line', () => {
  const running = { ...timeline, is_live: true, lanes: [{ session_id: 's', segments: [{ execution_id: 'x', start_at_ms: 1000, end_at_ms: null, status: 'running' }] }] }
  const nodes = walk(createExecutionTimelineView(react)({ timeline: running, stale: true }))
  const bar = nodes.find(node => node.props.className?.startsWith('pangea-timeline-segment'))
  assert.equal(bar.props.style.width, '100%')
  assert.match(text(bar), /最后观测执行中/)
  assert.equal(nodes.some(node => node.props.className === 'pangea-timeline-now'), false)
})

test('missing historical timestamps never create a current-time duration', () => {
  const nodes = walk(createExecutionTimelineView(react)({ timeline: { lanes: [{ session_id: null, segments: [{ execution_id: 'legacy', status: 'unknown' }] }] } }))
  assert.equal(nodes.some(node => node.props.className?.startsWith('pangea-timeline-segment')), false)
  assert.match(text(nodes), /起止未知/)
  const unknown = nodes.find(node => node.type === 'button' && text(node).includes('起止未知'))
  assert.equal(unknown.props.disabled, true)
})

test('obscured basis stays mounted and does not handle Escape behind source drawer', () => {
  let closes = 0
  const Drawer = createResultDrawer(react)
  const obscured = Drawer({ title: '拟覆盖依据', obscured: true, onClose: () => closes++, children: '原文' })
  assert.equal(obscured.props['aria-hidden'], 'true')
  assert.equal(obscured.props.inert, '')
  const body = walk(obscured).find(node => node.props.role === 'dialog')
  assert.equal(body.props['aria-modal'], undefined)
  assert.equal(closes, 0)
  assert.match(text(obscured), /原文/)
  const shown = walk(Drawer({ title: '拟覆盖依据', onClose: () => closes++ })).find(node => node.props.role === 'dialog')
  assert.equal(shown.props['aria-modal'], 'true')
  assert.equal(shown.props.tabIndex, -1)
})


test('dense events share a marker without losing their original identities', () => {
  const events = [
    { seq: 1, at_ms: 2000, kind: 'turn_end', execution_id: 'x' },
    { seq: 2, at_ms: 2000, kind: 'process_exit', execution_id: 'x' },
    { seq: 3, at_ms: 2001, kind: 'execution_paused', execution_id: 'x' },
    { seq: 4, at_ms: 5000, kind: 'execution_started', execution_id: 'y' },
    { seq: 5, at_ms: null, kind: 'error' },
  ]
  const groups = groupTimelineEvents(events, 1000, 6000)
  assert.deepEqual(groups.map(group => group.events.map(event => event.seq)), [[1, 2, 3], [4]])
  assert.equal(groups[0].events[0], events[0])
  let selection
  const stateful = { ...react, useState(value) { return [value, value => { selection = value }] } }
  const nodes = walk(createExecutionTimelineView(stateful)({ timeline: { ...timeline, lanes: [{ ...timeline.lanes[0], events }] } }))
  const marker = nodes.find(node => node.props.className === 'pangea-timeline-event cluster')
  assert.ok(marker)
  assert.match(marker.props['aria-label'], /3 条相邻事件/)
  marker.props.onClick()
  assert.deepEqual(selection, { lane: 'session', events: ['1:2000:turn_end', '2:2000:process_exit', '3:2001:execution_paused'] })
})

test('expanded event list opens the exact execution even for simultaneous markers', () => {
  const events = [
    { seq: 1, at_ms: 2000, kind: 'turn_end', label: '回合返回', action_id: 'a', execution_id: 'x' },
    { seq: 2, at_ms: 2000, kind: 'process_exit', label: '进程退出', action_id: 'b', execution_id: 'y' },
  ]
  let state = 0
  const stateful = { ...react, useState(value) { return [state++ === 1 ? { lane: 'session' } : value, () => {}] } }
  const selected = []
  const nodes = walk(createExecutionTimelineView(stateful)({ timeline: { ...timeline, lanes: [{ ...timeline.lanes[0], events }] }, onSession: value => selected.push(value) }))
  const list = nodes.find(node => node.props['aria-label'] === '执行事件明细')
  assert.ok(list)
  const exit = walk(list).find(node => node.type === 'button' && text(node).includes('进程退出'))
  exit.props.onClick()
  assert.deepEqual(selected, [{ initialSessionId: 'session', initialActionId: 'b', initialExecutionId: 'y' }])
})

test('event details retain hours, minutes and seconds when showing milliseconds', () => {
  const at = new Date(2026, 10, 5, 14, 7, 9, 89).getTime()
  const events = [{ seq: 1, at_ms: at, kind: 'turn_end', label: '回合返回' }]
  let state = 0
  const stateful = { ...react, useState(value) { return [state++ === 1 ? { lane: 'session' } : value, () => {}] } }
  const nodes = walk(createExecutionTimelineView(stateful)({ timeline: { ...timeline, start_at_ms: at, end_at_ms: at + 1000, lanes: [{ ...timeline.lanes[0], events }] } }))
  const list = nodes.find(node => node.props['aria-label'] === '执行事件明细')
  assert.equal(text(walk(list).find(node => node.type === 'time')), '14:07:09.089')
})

test('loading timeline avoids premature missing-history claims and differentiates stopped processes without an end boundary', () => {
  const View = createExecutionTimelineView(react), selected = []
  const segment = { ...timeline.lanes[0].segments[2], process_stopped: true }
  const lane = { ...timeline.lanes[0], segments: [segment] }
  const pending = View({ timeline: { ...timeline, projection_read: { pending: true },
    lanes: [{ ...lane, history_status: 'partial', history_pending: true }] } })
  assert.match(text(pending), /正在读取历史记录/)
  assert.doesNotMatch(text(pending), /历史不完整|结束未知|未记录工作流结束时间/)
  const result = View({ timeline: { ...timeline, lanes: [lane] }, onSession: value => selected.push(value) })
  assert.doesNotMatch(text(result), /结束未知|正在读取历史记录/)
  const button = walk(result).find(n => n.type === 'button' && text(n).includes('进程已停止，未记录工作流结束时间'))
  button.props.onClick()
  assert.deepEqual(selected, [{ initialSessionId: 'session', initialActionId: 'b', initialExecutionId: 'old' }])
  assert.equal(walk(result).some(n => n.props.className?.startsWith('pangea-timeline-segment')), false)
})

test('a subsequent recorded execution explains an interrupted segment without inventing its end', () => {
  const View = createExecutionTimelineView(react)
  const segment = { action_id: 'a', execution_id: 'first', start_at_ms: 1300, end_at_ms: null, status: 'unknown' }
  const marker = { kind: 'execution_started', at_ms: 3000, execution_id: 'second', action_id: 'a' }
  const render = (event, history_status = 'recorded') => View({ timeline: { ...timeline, lanes: [
    { ...timeline.lanes[0], history_status, segments: [segment], events: [event] },
  ] } })
  const result = render(marker)
  assert.match(text(result), /同一任务已继续，本段结束时间未记录/)
  assert.equal(walk(result).some(n => n.props.className?.startsWith('pangea-timeline-segment')), false)
  for (const diff of [{ action_id: 'b' }, { execution_id: 'first' }, { kind: 'prompt' }, { at_ms: 1100 }]) {
    assert.match(text(render({ ...marker, ...diff })), /结束未知/)
  }
  assert.match(text(render(marker, 'partial')), /结束未知/)
})

test('a short final interval never extends the scale or replaces its observed time', () => {
  const task = {...timeline,lanes:[{session_id:'ended',segments:[
    {execution_id:'short',action_id:'run',start_at_ms:6000,end_at_ms:6000,status:'finished'},
  ],events:[]}]}
  const nodes = walk(createExecutionTimelineView(react)({timeline:task}))
  const bar = nodes.find(node=>node.props.className?.startsWith('pangea-timeline-segment'))
  assert.equal(bar.props.style.left,'min(100%, 100% - max(4px, 0%))')
  assert.equal(bar.props.style.width,'max(4px, 0%)')
  assert.match(bar.props['aria-label'],/执行结束/)
  assert.equal(nodes.some(node=>node.props.className==='pangea-timeline-now'),false)
})
