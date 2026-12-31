import test from 'node:test'
import assert from 'node:assert/strict'
import { createCaseVerificationPanel, createLiveVerificationWorkspace } from '../src/live-verification-view.js'

test('execution settings isolate learning and verification and only display observed timings', async t => {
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
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const panel = createCaseVerificationPanel(React)
  const workspace = createLiveVerificationWorkspace(React)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
  const select = label => container.querySelector('select[aria-label="' + label + '"]')
  const choose = async (label, value) => act(async () => {
    const element = select(label)
    assert.equal(element?.disabled, false, label)
    element.value = value
    element.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  const click = title => act(async () => {
    const button = [...container.querySelectorAll('button')].find(el => el.textContent.trim() === title)
    assert.equal(button?.disabled, false, title)
    button.click()
  })
  const env = { id: 'lab', name: '实验室', host: { ip: '192.0.2.4' } }
  const providers = ['fast', 'other'].map(id => ({ id, available: true, registered: true }))
  const responses = []
  let task
  const response = values => Response.json({ status: 'ok', ...values })
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost/')
    const body = options.body && JSON.parse(options.body)
    if (pathname.endsWith('/environments')) return response({ environments: [env], locks: {} })
    if (pathname.endsWith('/acp-settings') && searchParams.get('view') === 'providers') return response({ providers })
    if (pathname.endsWith('/acp-settings')) return response({ provider_id: body.provider_id,
      current_model: 'default', catalog_id: 'cat', models: [{ id: 'default' }, { id: 'learn' }, { id: 'exec' }] })
    if (body?.action === 'start_case' || body?.action === 'start') {
      responses.push(body)
      const ordinary = body.action === 'start_case'
      task = {
        ...body, status: 'completed', id: 'attempt', mode: ordinary ? 'case' : 'direct_risk', environment: env,
        targets: ordinary ? [{ target_key: 'a', case_hash: 'version' }] : body.targets,
        execution_metrics: { offsets_ms: { preflight_done: 100, worker_start: 200, ...(ordinary ? { prompt_sent: 400 } : {}),
          first_request: 1400, first_receipt: 1430, finished: 2100,
          ...(ordinary ? { input_read_start: 450, input_read_end: 480, last_turn_end: 1510, process_exit: 1700,
            dispose_start: 1560, dispose_end: 1710, cleanup_start: 1750, cleanup_end: 1970 } : {}) } },
        worker_diagnostics: {
          verification_effort_status: ordinary ? 'applied' : 'unsupported',
          verification_effort_actual: ordinary ? 'low' : 'medium',
        },
      }
      return response({ task })
    }
    if (searchParams.get('action') === 'case_status') return response({ task, case_hash: 'version', providers })
    if (searchParams.get('verify_id')) return response({ task, transcript: [] })
    return response({ tasks: [], providers, locks: {}, runs: [], builds: [] })
  })
  const scope = { cwd: '/project', dataRoot: '/data', runId: 'run', defaultProviderId: 'fast' }
  await act(async () => root.render(h(panel, { ...scope, cases: [{ target_key: 'a', hash: 'version' }] })))
  await click('执行设置')
  assert.equal(select('执行推理强度').value, 'low')
  await choose('Skill 学习模型', 'learn')
  await choose('执行推理强度', 'high')
  await choose('用例执行器', 'other')
  assert.equal(select('Skill 学习模型').value, '')
  assert.equal(select('执行推理强度').value, 'low')
  await choose('Skill 学习模型', 'learn')
  await choose('用例执行模型', 'exec')
  await click('开始核验')
  assert.equal(responses[0].learning_model, 'learn')
  assert.equal(responses[0].agent_model, 'exec')
  assert.equal(responses[0].execution_effort, 'low')
  const details = () => container.querySelector('[data-testid="lv-execution-details"]')
  assert.equal(details().open, false)
  assert.match(details().textContent, /低 · 已生效/)
  assert.match(details().textContent, /发出提示至首条业务请求 · 1.00 秒/)
  assert.match(details().textContent, /首次读取输入资料 · 30 毫秒/)
  assert.match(details().textContent, /读取结束至首条业务请求 · 920 毫秒/)
  assert.doesNotMatch(details().textContent, /Skill 准备/)
  assert.match(details().textContent, /末轮结束至进程退出 · 190 毫秒/)
  assert.match(details().textContent, /会话释放 · 150 毫秒/)
  assert.match(details().textContent, /环境清理与复查 · 220 毫秒/)

  await click('执行设置')
  await choose('执行推理强度', '')
  assert.equal(select('执行推理强度').value, '')
  await click('再次核验')
  assert.equal(Object.hasOwn(responses[1], 'execution_effort'), false)
  await click('执行设置')
  assert.equal(select('执行推理强度').value, '')
  await choose('执行推理强度', 'medium')
  await click('再次核验')
  assert.equal(responses[2].execution_effort, 'medium')

  await act(async () => root.render(h(panel, { key: 'no-default-provider', cwd: '/project', dataRoot: '/data', runId: 'run',
    cases: [{ target_key: 'a', hash: 'version' }] })))
  await click('执行设置')
  assert.equal(select('执行推理强度').value, 'low')
  await choose('执行推理强度', '')
  assert.equal(select('执行推理强度').value, '')
  await click('再次核验')
  assert.equal(Object.hasOwn(responses[3], 'execution_effort'), false)

  await act(async () => root.render(h(workspace, { ...scope,
    draft: { mode: 'direct_risk', requestId: 'one', targets: [{ target_key: 'R1', title: '检查' }] },
  })))
  assert.equal(select('Skill 学习模型'), null)
  assert.equal(select('执行推理强度').value, 'low')
  await choose('执行推理强度', 'high')
  await choose('核验执行 Agent', 'other')
  assert.equal(select('执行推理强度').value, 'low')
  await choose('目标真机环境', 'lab')
  await click('启动真机核验')
  assert.equal(responses[4].execution_effort, 'low')
  assert.equal(responses[4].learning_model, undefined)

  await act(async () => root.render(h(workspace, { ...scope,
    draft: { mode: 'direct_risk', requestId: 'two', targets: [{ target_key: 'R1', title: '检查' }] },
  })))
  await choose('执行推理强度', '')
  await click('启动真机核验')
  assert.equal(Object.hasOwn(responses[5], 'execution_effort'), false)

  await act(async () => root.render(h(workspace, { ...scope,
    draft: { mode: 'direct_risk', requestId: 'three', targets: [{ target_key: 'R1', title: '检查' }] },
  })))
  assert.equal(select('执行推理强度').value, '')
  await choose('执行推理强度', 'high')
  await click('启动真机核验')
  assert.equal(responses[6].execution_effort, 'high')
  assert.equal(responses[6].learning_model, undefined)
  assert.match(details().textContent, /沿用默认.*实际为中/)
  assert.match(details().textContent, /执行器启动至首条业务请求.*1.20 秒/)
  assert.doesNotMatch(details().textContent, /首次读取输入资料|读取结束|已生效|进程退出|会话释放|环境清理与复查/)
})
