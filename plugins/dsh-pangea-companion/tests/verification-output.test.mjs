import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { VerificationOutput, outputStyle } from '../src/verification-output.js'
import { readVerificationOutput } from '../src/verification-output-reader.js'

const task = { id: 'lv-test', run_id: 'run' }
const row = { command_id: 'cmd-0002', state: 'done', subject: 'lsblk' }
const response = { status: 'ok', id: task.id, run_id: task.run_id, command_id: row.command_id }
const sample = { ...response, command: 'lsblk -o NAME,SIZE', stdout: 'NAME    SIZE\nsda     100G\n', stderr: '', body: '', more: {} }

function domTest(name, run) {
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
    const { act } = React
    const { createRoot } = await import('react-dom/client')
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.abort() })
    const requests = [], copies = []
    let inspections = 0
    t.mock.getter(globalThis, 'navigator', () => ({ clipboard: { writeText: text => copies.push(text) } }))
    const responder = t.mock.method(globalThis, 'fetch', async () => Response.json(sample))
    function answer(fn) {
      responder.mock.mockImplementation(async (url, { signal, method = 'GET' }) => {
        const address = new URL(url, window.location.href)
        const query = Object.fromEntries(address.searchParams)
        requests.push({ query, signal, method, path: address.pathname })
        return Response.json(await fn(query))
      })
    }
    answer(() => sample)
    const render = (props = {}) => act(async () => root.render(React.createElement(VerificationOutput, {
      React, row, task, scope: 'cwd=%2Fdemo&data_root=D%3A%5Ctool&', onInspect: () => inspections++, ...props,
    })))
    const click = text => act(async () => {
      const button = [...container.querySelectorAll('button')].find(b => b.textContent === text)
      assert.ok(button, text + ' in ' + container.textContent)
      button.click()
    })
    const field = key => container.querySelector('[data-field="' + key + '"] pre')
    await run({ container, act, answer, render, click, requests, copies, field, inspected: () => inspections }, t)
    for (const request of requests) {
      assert.equal(request.path, '/api/pangea-companion/live-verification')
      assert.equal(request.method, 'GET')
      assert.equal(request.query.view, 'output')
    }
  })
}

domTest('可见且已完成的回执才请求预览，轮询中保留原始格式、复制与展开状态', async ui => {
  const { render, requests, copies, field, click, act, inspected } = ui
  const observers = new Set()
  globalThis.IntersectionObserver = class {
    constructor(notify) { this.notify = notify }
    observe() { observers.add(this) }
    disconnect() { observers.delete(this) }
  }
  try {
    const command = 'for i in 1 2 3; do\r\n  echo "$i"\r\n  lsblk\r\ndone\r\n'
    ui.answer(() => ({ ...sample, command }))
    await render({ active: false })
    await render({ row: { ...row, state: 'running' } })
    assert.equal(observers.size, 0)
    await render()
    assert.equal(observers.size, 1)
    const [observer] = observers
    await act(async () => observer.notify([{ isIntersecting: false }]))
    assert.equal(requests.length, 0)
    await act(async () => observer.notify([{ isIntersecting: true }]))
    assert.equal(observers.size, 0)
    assert.deepEqual(requests[0].query, {
      cwd: '/demo', data_root: 'D:\\tool', view: 'output', verify_id: task.id, command_id: row.command_id, run_id: task.run_id,
    })
    assert.equal(field('command').dataset.folded, 'true')
    await click('展开完整命令')
    await render({ row: { ...row }, task: { ...task } })
    assert.equal(field('command').dataset.folded, 'false')
    assert.equal(field('stdout').textContent, sample.stdout)
    await click('复制命令')
    await click('复制回显')
    assert.deepEqual(copies, [command, sample.stdout])
    assert.equal(inspected(), 3)
    await click('收起命令')
    assert.equal(requests.length, 1)
  } finally { delete globalThis.IntersectionObserver }
})

domTest('长命令复制、回显分页按服务端游标读取，不拼入预览省略号，不解释设备返回的 HTML', async ui => {
  const { click, copies, answer, render, field, requests } = ui
  const first = '甲\n'.repeat(9500)
  const tail = '<img src="invalid" onerror="alert(1)">\n终\n'
  const command = 'echo ' + 'X'.repeat(3000)
  answer(({ field, offset }) => {
    if (!field) return { ...sample, command: 'echo X', stdout: '甲…终', more: { command: true, stdout: true } }
    if (field === 'command') return { ...response, field, text: command, next: null }
    return offset === '0' ? { ...response, field, text: first, next: Buffer.byteLength(first) }
      : { ...response, field, text: tail, next: null }
  })
  await render()
  assert.equal(requests.length, 1)
  await click('复制命令')
  assert.deepEqual(copies, [command])
  await click('展开完整回显')
  assert.equal(field('stdout').textContent, first + tail)
  assert.equal(ui.container.querySelector('img'), null)
  await click('收起回显')
  assert.equal(field('stdout').textContent, '甲…终')
  await click('复制回显')
  assert.equal(copies[1], first + tail)
  assert.deepEqual(requests.slice(1).map(r => r.query.offset), ['0', '0', String(Buffer.byteLength(first))])
})

domTest('旧版截断明确提醒，错误优先展示且只自动读取一页，后续可继续读取', async ui => {
  ui.answer(({ field, offset }) => !field ? {
    ...sample, partial: true, notice: '旧记录缺少中间内容', redacted: true, stderr: '错误…', more: { stderr: true },
  } : { ...response, field, partial: true, text: offset === '0' ? '错误 A' : '错误 B', next: offset === '0' ? 8 : null })
  await ui.render({ row: { ...row, state: 'failed' } })
  assert.match(ui.container.textContent, /旧记录缺少中间内容.*敏感内容已隐藏/s)
  assert.equal(ui.requests.length, 2)
  assert.equal(ui.inspected(), 0)
  assert.equal(ui.field('stderr').textContent, '错误 A')
  assert.deepEqual([...ui.container.querySelectorAll('.vo-field')].map(node => node.dataset.field), ['command', 'stderr', 'stdout'])
  await ui.click('继续加载错误输出')
  await ui.click('复制已存错误输出')
  assert.deepEqual(ui.copies, ['错误 A错误 B'])
})

domTest('工作区切换中取消长命令读取，迟到回复不得进入新任务或剪贴板', async ui => {
  const gate = Promise.withResolvers()
  ui.answer(({ field }) => !field ? { ...sample, more: { command: true } } : gate.promise)
  await ui.render()
  await ui.click('复制命令')
  const pending = ui.requests[1]
  assert.equal(pending.signal.aborted, false)
  ui.answer(() => ({ ...sample, id: 'other', command: '新任务', stdout: '' }))
  await ui.render({ task: { ...task, id: 'other' } })
  assert.equal(pending.signal.aborted, true)
  await ui.act(async () => gate.resolve({ ...response, field: 'command', text: '旧任务', next: null }))
  assert.deepEqual(ui.copies, [])
  assert.equal(ui.field('command').textContent, '新任务')
  assert.match(ui.container.textContent, /无回显/)
})

domTest('拒绝串会话、无效页和错误回执，允许重试但不复制半条数据', async ui => {
  ui.answer(() => ({ ...sample, run_id: 'another-run', stdout: '其他数据' }))
  await ui.render()
  assert.match(ui.container.textContent, /读取失败/)
  assert.doesNotMatch(ui.container.textContent, /其他数据/)
  ui.answer(({ field }) => field ? { ...response, field, text: '片段', next: 0 } : { ...sample, more: { stdout: true } })
  await ui.click('重试')
  await ui.click('复制回显')
  assert.match(ui.container.textContent, /读取失败，请重试/)
  assert.deepEqual(ui.copies, [])
  ui.answer(({ field }) => ({ ...response, field, text: '全部内容', next: null }))
  await ui.click('复制回显')
  assert.deepEqual(ui.copies, ['全部内容'])
})

domTest('真回执文件到详情和剪贴板：按需读回首尾之间的长内容，超长输出分批展开', async (ui, t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'lv-output-view-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const directory = path.join(root, '.pangea', 'live-verification', task.id)
  await mkdir(path.join(directory, 'output'), { recursive: true })
  const line = '设备读取\t' + '主机 01    '.repeat(5) + '\r\n'
  const output = '首行\n' + line.repeat(2900) + '中段｜原始计数\n' + line.repeat(2900) + '尾行\n'
  const receipt = { command_id: row.command_id, session_id: task.id, kind: 'exec', command: sample.command,
    stdout: '有界摘要', full_output: { stdout: { bytes: Buffer.byteLength(output), state: 'stored' } } }
  await writeFile(path.join(directory, 'record.json'), JSON.stringify(task))
  await writeFile(path.join(directory, 'ssh-transcript.jsonl'), JSON.stringify(receipt) + '\n')
  await writeFile(path.join(directory, 'output', row.command_id + '.stdout.txt'), output)
  const reads = []
  ui.answer(query => {
    const request = readVerificationOutput(root, new URLSearchParams(query))
    reads.push(request)
    return request
  })
  const settle = () => ui.act(async () => {
    while (reads.length) {
      await reads.shift()
      await new Promise(resolve => setImmediate(resolve))
    }
  })
  await ui.render()
  await settle()
  assert.equal(ui.requests.length, 1)
  const preview = ui.field('stdout').textContent
  assert.match(preview, /^首行.*….*尾行$/s)
  assert.doesNotMatch(preview, /中段|有界摘要/)
  await ui.click('展开完整回显')
  await settle()
  const opened = ui.field('stdout').textContent
  assert.ok(output.startsWith(opened) && opened.length < output.length)
  assert.match(opened, /中段｜原始计数/)
  await ui.click('继续加载回显')
  await settle()
  assert.equal(ui.field('stdout').textContent, output)
  const before = ui.requests.length
  await ui.click('复制回显')
  assert.equal(ui.requests.length, before)
  assert.deepEqual(ui.copies, [output])
})

domTest('只有一行但视觉超过三行的命令可展开，改变宽度后可以收起', async ui => {
  let measure
  globalThis.ResizeObserver = class {
    constructor(fn) { measure = fn }
    observe() {}
    disconnect() {}
  }
  try {
    await ui.render()
    const pre = ui.field('command')
    Object.defineProperties(pre, { clientHeight: { value: 60 }, scrollHeight: { value: 120 } })
    await ui.act(async () => measure())
    await ui.click('展开完整命令')
    assert.equal(pre.dataset.folded, 'false')
    await ui.click('收起命令')
    assert.equal(pre.dataset.folded, 'true')
    assert.match(outputStyle, /white-space:pre-wrap; overflow-wrap:anywhere/)
    assert.match(outputStyle, /overflow-x:auto/)
  } finally { delete globalThis.ResizeObserver }
})

domTest('实时回显只轮询当前任务，隐藏后停止，正式回执替换临时预览', async ui => {
  const stream_id = 'live-' + '7'.repeat(32)
  const pending = { state: 'running', stream_id }
  const { requests, field, act, render } = ui
  let stdout = '进度 1%'
  ui.answer(({ command_id }) => command_id === stream_id ? { ...sample, command_id, stdout, streaming: true } : sample)
  await render({ row: pending })
  assert.equal(field('stdout').textContent, stdout)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].query.command_id, stream_id)
  assert.equal(requests[0].query.run_id, task.run_id)
  assert.equal(ui.container.querySelectorAll('button').length, 0)
  stdout = '进度 2%'
  await act(async () => new Promise(resolve => setTimeout(resolve, 750)))
  assert.equal(field('stdout').textContent, stdout)
  assert.ok(requests.length > 1)
  await render({ row: pending, active: false })
  assert.ok(requests.at(-1).signal.aborted)
  await render()
  assert.equal(requests.at(-1).query.command_id, sample.command_id)
  assert.equal(field('stdout').textContent, sample.stdout)
  assert.doesNotMatch(ui.container.textContent, /进度 2%|实时回显/)
})

domTest('离屏未缓存回执不挂载等待标识，进视口加载后同窗口重挂载直出缓存且不串任务', async ui => {
  const { container, render, requests, field, act } = ui
  const observers = new Set()
  globalThis.IntersectionObserver = class {
    constructor(notify) { this.notify = notify }
    observe() { observers.add(this) }
    disconnect() { observers.delete(this) }
  }
  try {
    let gate = Promise.withResolvers()
    ui.answer(({ verify_id, run_id }) => {
      if (verify_id === task.id && run_id === task.run_id) return gate.promise
      return { ...sample, id: verify_id, run_id, stdout: `out:${verify_id}:${run_id}` }
    })
    await render()
    assert.equal(requests.length, 0)
    assert.equal(container.querySelector('pangea-wait'), null)
    assert.match(container.textContent, /待读取回显/)
    const [firstObserver] = observers
    assert.ok(firstObserver)
    await act(async () => firstObserver.notify([{ isIntersecting: false }]))
    assert.equal(requests.length, 0)
    assert.equal(container.querySelector('pangea-wait'), null)

    await act(async () => firstObserver.notify([{ isIntersecting: true }]))
    assert.equal(requests.length, 1)
    assert.ok(container.querySelector('pangea-wait'))
    assert.match(container.textContent, /正在读取回显/)

    await act(async () => {
      gate.resolve(sample)
      await gate.promise
    })
    assert.equal(field('stdout').textContent, sample.stdout)
    assert.equal(container.querySelector('pangea-wait'), null)

    // Unmount and remount within the same window: hits cache on first frame without refetching
    await render({ task: null })
    assert.equal(container.textContent, '')
    await render()
    assert.equal(requests.length, 1)
    assert.equal(observers.size, 0)
    assert.equal(container.querySelector('pangea-wait'), null)
    assert.equal(field('stdout').textContent, sample.stdout)

    // Different task.id must not hit old task cache
    await render({ task: { ...task, id: 'lv-other' } })
    assert.equal(field('stdout'), null)
    assert.equal(requests.length, 1)
    assert.equal(observers.size, 1)
    const [otherTaskObserver] = observers
    await act(async () => otherTaskObserver.notify([{ isIntersecting: true }]))
    assert.equal(requests.length, 2)
    assert.equal(field('stdout').textContent, 'out:lv-other:run')

    // Different run_id must not hit old run cache
    await render({ task: { ...task, run_id: 'run-other' } })
    assert.equal(field('stdout'), null)
    assert.equal(requests.length, 2)
    assert.equal(observers.size, 1)
    const [otherRunObserver] = observers
    await act(async () => otherRunObserver.notify([{ isIntersecting: true }]))
    assert.equal(requests.length, 3)
    assert.equal(field('stdout').textContent, 'out:lv-test:run-other')
  } finally { delete globalThis.IntersectionObserver }
})

