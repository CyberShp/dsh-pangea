import assert from 'node:assert/strict'
import test from 'node:test'
import { VerificationTimeline, replayDelay } from '../src/verification-timeline.js'
import { verificationReceipts } from '../src/verification-activity.js'

const start = Date.UTC(2026, 11, 26, 8)
const at = ms => new Date(start + ms).toISOString()
const receipt = (id, ms, duration_ms, detail = {}) => ({
  key: 'k' + id, command_id: 'cmd-' + id, state: 'done', target: 'host', message: '读取设备',
  at: at(ms), duration_ms, ...detail,
})

test('时序播放以回执落盘间隔为准，同刻可读、长等待压缩，缺失或逆序时不倒放', () => {
  const records = [receipt(1, 0, 20), receipt(2, 0, 100), receipt(3, 1400, 10), receipt(4, 90100, 40),
    receipt(5, 30, 0), { at: 'unknown' }, {}]
  assert.equal(replayDelay(records, 0, 1), 650)
  assert.equal(replayDelay(records, 1, 2), 700)
  assert.equal(replayDelay(records, 2, 0.5), 8000)
  assert.equal(replayDelay(records, 3, 1), 1600)
  assert.equal(replayDelay(records, 4, 5), 320)
  assert.equal(replayDelay(records, 5, 0), 1600)
  assert.equal(replayDelay(records, 6, 1), 0)
  assert.equal(replayDelay([], 0, 1), 0)
})

function timelineTest(name, run) {
  test(name, async t => {
    let Window
    try {
      ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
      return t.skip('React DOM test dependencies not installed')
    }
    const window = new Window({ url: 'http://localhost/' })
    Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.abort() })
    t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: start + 5000 })
    const picks = []
    const view = { React, records: [], onSelect: row => { picks.push(row); render({ selected: row }) } }
    const render = patch => root.render(React.createElement(VerificationTimeline, Object.assign(view, patch)))
    const find = name => container.querySelector(name)
    await run({
      picks, find, all: name => [...container.querySelectorAll(name)],
      click: name => React.act(async () => find(name).click()),
      show: (records, extra = {}) => React.act(async () => render({ records, ...extra })),
      advance: n => React.act(async () => t.mock.timers.tick(n)),
    })
  })
}

timelineTest('回执以完成时刻向前量取时长，实际重叠分轨，同端点交接、零时长和无时长不计并发', async ({ show, find, all }) => {
  const entries = [receipt(1, 3000, 2000), receipt(2, 2000, 2000), receipt(3, 4000, 1000),
    receipt(4, 1500, 0), receipt(5, 1500, undefined)]
  const records = verificationReceipts({}, entries.map(item => ({ ...item, phase: 'worker', kind: 'exec', success: true })))
  await show(records, { selected: records[0] })
  assert.equal(all('.vt-lane').length, 1)
  assert.equal(all('.vt-track').length, 2)
  assert.match(find('.vt-top').textContent, /峰值并发 2/)
  const active = find('.vt-hit[aria-pressed=true]')
  assert.equal(active.style.left, '25%')
  assert.equal(active.style.width, '50%')
  assert.equal(find('.vt-cursor').style.left, '75%')
  assert.deepEqual(records.map(r => r.command_id), entries.map(e => e.command_id))
  await show([records[0], ...records.slice(2)])
  assert.equal(all('.vt-track').length, 1)
  assert.doesNotMatch(find('.vt-top').textContent, /并发/)
})

timelineTest('区分主机、阵列和已知控制器，不从命令推断控制器，异常入口定位原始对象', async ({ show, click, find, all, picks }) => {
  const rows = [receipt(1, 2321, 1000), ...['A', 'B', undefined].map((controller, i) =>
    receipt(i + 2, 2500, 1000, { target: 'array', controller, subject: 'anytest show port C.IOM0.P0',
      state: i === 1 ? 'issue' : 'done' }))]
  await show(rows, { compact: true })
  assert.deepEqual(all('.vt-label').map(n => n.textContent), ['主机', '阵列', '阵列 A', '阵列 B'])
  assert.match(find('.vt-top').textContent, /峰值并发 4/)
  await click('.vt-alert')
  assert.equal(picks[0], rows[2])
  assert.match(find('.vt-hit[aria-pressed=true]').title, /阵列 B.*cmd-3/)
  await click('.vt-hit')
  assert.equal(picks[1], rows[0])
})

timelineTest('快速回执聚合保留组内异常，选中后可逐条定位，后续批次不抢走阅读位置', async ({ show, click, find, all, picks }) => {
  const rows = Array.from({ length: 11 }, (_, i) => receipt(i + 1, i * 2, 1, { state: i === 5 ? 'failed' : 'done' }))
  const distant = receipt(12, 30000, 5000)
  await show([...rows, distant])
  assert.equal(all('.vt-hit').length, 2)
  assert.match(find('.vt-hit').title, /11 条命令.*含异常/)
  await click('.vt-hit[data-group=true]')
  assert.equal(picks[0], rows[5])
  assert.equal(find('.vt-picks button[aria-pressed=true]').textContent, 'cmd-6')
  await click('.vt-picks button[aria-label="上一组命令"]')
  for (const [i, row] of rows.entries()) {
    if (i && i % 4 === 0) await click('.vt-picks button[aria-label="下一组命令"]')
    await click('.vt-picks button[aria-label*="' + row.command_id + ' ·"]')
    assert.equal(picks.at(-1), row)
  }
  await show([...rows, receipt(13, 24, 1), distant])
  assert.equal(find('.vt-picks strong').textContent, '11 / 11')
  await click('.vt-picks button[aria-label="收起逐条查看"]')
  assert.equal(find('.vt-picks'), null)
  const burst = Array.from({ length: 250 }, (_, i) => receipt(i + 1, i * 20, 1))
  await show(burst)
  const groups = all('.vt-hit[data-group=true]')
  assert.ok(groups.length > 1 && groups.length < burst.length)
  assert.equal(groups.reduce((sum, button) => sum + Number(button.textContent), 0), burst.length)
})

timelineTest('旧记录无时间可逐条点选，异常时间不制造区间，空集合不显示空壳', async ({ show, find, click, picks }) => {
  await show([])
  assert.equal(find('.vt-flow'), null)
  const bad = [{ ...receipt(1, 0, 1500), at: '' }, { ...receipt(2, 0, 1000), at: 'not a date' }]
  await show(bad)
  assert.equal(find('.vt-axis'), null)
  await click('.vt-picks button[aria-label*="cmd-2"]')
  assert.equal(picks.at(-1), bad[1])
  await show([...bad, receipt(3, 1000, -100), receipt(4, 1000, 200, { started_at: at(1200) })])
  assert.match(find('.vt-top').textContent, /2 条无时间/)
  assert.doesNotMatch(find('.vt-top').textContent, /并发/)
  assert.equal(find('.vt-cursor'), null)
  await click('.vt-top button')
  assert.ok(find('.vt-picks'))
})

timelineTest('只有带开始时间的在途操作推进时间轴，断流冻结，结束后停止计时', async ({ show, advance, find }) => {
  const rows = [receipt(1, 1000, 1000), receipt(2, 3000, undefined, { state: 'running', started_at: at(3000) })]
  await show(rows, { running: true })
  assert.equal(find('.vt-total').textContent, '5 s')
  assert.ok(find('.vt-hit[data-live=true]'))
  await advance(1000)
  assert.equal(find('.vt-total').textContent, '6 s')
  await show(rows, { stale: true })
  const position = find('.vt-hit').style.width
  await advance(5000)
  assert.equal(find('.vt-hit').style.width, position)
  assert.equal(find('.vt-hit[data-live=true]'), null)
  await show([rows[0], receipt(2, 6200, 3200)], { running: false, stale: false })
  await advance(1000)
  assert.equal(find('.vt-total').textContent, '6.2 s')
})
