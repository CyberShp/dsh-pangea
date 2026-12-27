import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// Historical fixture only. The shipped rc.4 client has no extension store. Nothing
// here reads user settings, imports a real folder, or starts an MCP process.
async function renderSettings(t, fetch) {
  let Window, React, createRoot
  try {
    // Reuse pre-existing isolated React 18 DOM test dependencies, never add
    // them to DSH's React 19 browser distribution.
    const require = createRequire(import.meta.url)
    const resolve = name => pathToFileURL(require.resolve(name, {
      paths: [import.meta.dirname, new URL('../../../../dsh-pangea/', import.meta.url).pathname],
    })).href
    ;({ Window } = await import(resolve('happy-dom')))
    const win = new Window({ url: 'http://localhost/' })
    Object.assign(globalThis, { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true })
    React = await import(resolve('react'))
    ;({ createRoot } = await import(resolve('react-dom/client')))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1') throw error
    return t.skip('Desktop React DOM test dependencies not installed')
  }
  const { act } = React
  const snapshot = {
    revision: '0', servers: [],
    skills: [{ source: 'builtin', name: 'example', path: '/app/example/SKILL.md', description: '产品技能' }],
  }
  const actions = []
  let failTest = false, failChange = false
  const bridge = {
    async listExtensions() { return structuredClone(snapshot) },
    async testExtensionServer(name) {
      assert.equal(name, 'docs')
      if (failTest) throw new Error('测试失败')
      return { tools: ['docs_search', 'docs_list'] }
    },
    async readExtensionSkill(path) {
      return '技能正文\n<img src="offline">\n' + path
    },
    async changeExtensions(action) {
      assert.equal(action.revision, snapshot.revision)
      if (failChange) throw new Error("Error invoking remote method 'extensions:change': Error: 配置已变化，请刷新。")
      actions.push(structuredClone(action))
      switch (action.type) {
        case 'saveServer':
          snapshot.servers = [action.server]
          break
        case 'setSshEnvironment':
          snapshot.ssh = {
            environmentId: action.environmentId, environmentUpdatedAt: action.environmentUpdatedAt, analysis: false, assistant: false,
          }
          break
        case 'setScope':
          if (action.kind === 'ssh') snapshot.ssh[action.scope] = action.enabled
          else snapshot[action.kind === 'server' ? 'servers' : 'skills'].find(item => item.name === action.name)[action.scope] = action.enabled
          break
        case 'importSkill':
          snapshot.skills.push({ source: 'managed', name: 'review', path: '/private/review/SKILL.md', description: '代码检查', analysis: false, assistant: false })
          break
        case 'removeSkill':
          snapshot.skills = snapshot.skills.filter(item => item.name !== action.name)
          break
        case 'removeServer':
          snapshot.servers = snapshot.servers.filter(item => item.name !== action.name)
          break
        default: assert.fail(action.type)
      }
      snapshot.revision = String(actions.length)
      return structuredClone(snapshot)
    },
  }

  const source = await readFile(new URL('../src/extension-settings.js', import.meta.url), 'utf8')
  const ExtensionSettings = vm.runInNewContext(source.replace(/^export /gm, '') + '\ncreateExtensionSettings', {
    window, console, CustomEvent: window.CustomEvent, fetch, AbortSignal, URLSearchParams,
  })(React, () => null)
  const h = React.createElement
  function LegacySettings() {
    const [section,setSection] = React.useState(null)
    return h(React.Fragment, null,
      h('button', { onClick: () => setSection('mcp') }, '管理 MCP 服务'),
      h('button', { onClick: () => setSection('mcp') }, 'MCP 服务'),
      h('button', { onClick: () => setSection('skills') }, 'Skills 管理'),
      section && h(ExtensionSettings, { key:section, section, bridge }))
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  t.after(async () => {
    await act(async () => root.unmount())
    await window.happyDOM.abort()
  })
  await act(async () => root.render(h(LegacySettings)))
  const click = async (label, parent = container) => {
    const button = [...parent.querySelectorAll('button')].find(btn => btn.textContent === label)
    assert.ok(button && !button.disabled, label + ' unavailable in ' + parent.textContent)
    await act(async () => button.click())
  }
  const change = async (label, value) => {
    const input = container.querySelector(`[aria-label="${label}"]`)
    assert.ok(input, label)
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
      input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
  }
  const states = () => [...container.querySelectorAll('[role="switch"]')].map(el => el.getAttribute('aria-checked') === 'true')
  const checkScopes = async () => {
    assert.deepEqual(states(), [false, false])
    await click('分析执行器')
    assert.deepEqual(states(), [true, false])
    await click('讨论助手')
    assert.deepEqual(states(), [true, true])
    await click('分析执行器')
    assert.deepEqual(states(), [false, true])
    failChange = true
    await click('讨论助手')
    assert.deepEqual(states(), [false, true])
    assert.equal(container.querySelector('[role=alert]').textContent, '配置已变化，请刷新。')
    failChange = false
  }
  return { click, change, states, checkScopes, container, snapshot, actions, failTest: () => { failTest = true } }
}

test('legacy fixture: Desktop settings routes, editing, independent scopes, and safe previews', async t => {
  const app = await renderSettings(t)
  if (!app) return
  const { click, change, states, checkScopes, container, snapshot, actions } = app
  await click('管理 MCP 服务')
  assert.doesNotMatch(container.textContent, /SSH MCP/)
  await click('添加服务')
  await change('服务名称', 'docs')
  await change('启动命令', 'node')
  await change('启动参数', 'C:\\Work Space\\docs.js\n--trace')
  await change('环境变量', 'TOKEN=raw')
  await click('保存服务')
  assert.equal(actions.length, 0)
  assert.match(container.querySelector('[role=alert]').textContent, /仅支持/)
  await change('环境变量', 'TOKEN=${DOCS_TOKEN}')
  await click('保存服务')
  assert.deepEqual(actions[0].server, {
    name: 'docs', command: 'node', transport: 'stdio', args: ['C:\\Work Space\\docs.js', '--trace'],
    env: { TOKEN: '${DOCS_TOKEN}' }, analysis: false, assistant: false,
  })
  await checkScopes()
  await click('测试连接')
  assert.match(container.textContent, /docs_search/)
  app.failTest()
  await click('测试连接')
  assert.doesNotMatch(container.textContent, /docs_search/)
  assert.match(container.textContent, /测试失败/)
  await click('编辑')
  await change('连接方式', 'streamable-http')
  await change('服务地址', 'https://example.com/mcp')
  await change('请求头', 'Authorization=Bearer ${DOCS_TOKEN}')
  await click('保存服务')
  assert.equal(actions.at(-1).previousName, 'docs')
  assert.deepEqual(actions.at(-1).server, {
    name: 'docs', url: 'https://example.com/mcp', transport: 'streamable-http',
    headers: { Authorization: 'Bearer ${DOCS_TOKEN}' }, analysis: false, assistant: true,
  })

  await click('Skills 管理')
  assert.deepEqual(states(), [])
  await click('查看内容')
  assert.match(container.querySelector('pre').textContent, /<img/)
  assert.equal(container.querySelector('pre img'), null)
  await click('导入技能')
  assert.deepEqual(actions.at(-1), { type: 'importSkill', revision: String(actions.length - 1) })
  await checkScopes()
  await click('移除')
  await click('取消')
  assert.equal(snapshot.skills.length, 2)
  await click('移除')
  await click('确认移除')
  assert.deepEqual(snapshot.skills.map(skill => skill.name), ['example'])
  await click('MCP 服务')
  assert.deepEqual(states(), [false, true])
  await click('移除')
  await click('确认移除')
  assert.equal(snapshot.servers.length, 0)
})

test('legacy fixture: built-in SSH uses saved direct endpoints only and keeps verification independent', async t => {
  const requests = []
  let environments = []
  const app = await renderSettings(t, async (path, { body, redirect }) => {
    const request = body && JSON.parse(body)
    requests.push({ path, request, redirect })
    if (!environments || request?.endpoint.kind === 'array') throw new Error('sensitive-ssh-error')
    return { ok: true, json: async () => request ? { result: { connected: true } } : { environments } }
  })
  if (!app) return
  const { click, change, states, container, snapshot, actions } = app
  snapshot.ssh = { environmentId: '', environmentUpdatedAt: '', analysis: false, assistant: false }
  const switches = () => [...container.querySelectorAll('[role="switch"]')].map(el => el.disabled)
  const card = () => container.querySelector('article[aria-label="SSH MCP"]')
  await click('Skills 管理')
  assert.equal(requests.length, 0)
  await click('MCP 服务')
  assert.match(card().textContent, /内置.*liveverify/)
  assert.doesNotMatch(card().textContent, /编辑|移除/)
  assert.match(card().textContent, /请先在「环境管理」中添加/)
  assert.deepEqual(switches(), [true, true])
  assert.equal(actions.length, 0)
  environments = [
    { id: 'legacy', name: '别名环境', host: { legacy_alias: 'old' } },
    { id: 'lab', name: '双端', updated_at: '2026-12-21T00:00:00.000Z', host: { ip: '192.0.2.1', key_path: 'sensitive-key' }, array: { ip: '192.0.2.2' } },
    { id: 'host', name: '单主机', updated_at: '2026-12-22T00:00:00.000Z', host: { ip: '192.0.2.3' } },
  ]
  await click('刷新')
  assert.doesNotMatch(card().textContent, /别名环境|sensitive|192\.0\.2\./)
  assert.match(card().textContent, /双端 · 测试主机、存储阵列/)
  await change('SSH 环境', 'lab')
  assert.deepEqual(actions.at(-1), { type: 'setSshEnvironment', environmentId: 'lab', environmentUpdatedAt: '2026-12-21T00:00:00.000Z', revision: '0' })
  assert.deepEqual(states(), [false, false])
  await click('分析执行器')
  assert.deepEqual(actions.at(-1), { type: 'setScope', kind: 'ssh', name: 'liveverify', scope: 'analysis', enabled: true, revision: '1' })
  assert.deepEqual(states(), [true, false])
  await click('讨论助手')
  assert.deepEqual(states(), [true, true])
  assert.equal(requests.length, 2)
  await click('测试 SSH 连接')
  assert.deepEqual(requests.slice(-2), ['host', 'array'].map(kind => ({
    path: '/api/pangea-companion/environments', request: { action: 'test', endpoint: { environment_id: 'lab', kind } }, redirect: 'error',
  })))
  assert.match(card().textContent, /测试主机已连接.*存储阵列连接失败/)
  assert.doesNotMatch(card().textContent, /sensitive/)
  await change('SSH 环境', 'host')
  assert.doesNotMatch(card().textContent, /已连接|连接失败/)
  assert.deepEqual(states(), [false, false])
  await click('讨论助手')
  await click('测试 SSH 连接')
  assert.equal(requests.length, 5)
  assert.equal(requests.at(-1).request.endpoint.environment_id, 'host')
  environments[2].updated_at = '2026-12-23T00:00:00.000Z'
  await click('刷新')
  assert.match(card().textContent, /配置已更新/)
  assert.deepEqual(switches(), [true, false])
  await change('SSH 环境', 'host')
  assert.equal(actions.at(-1).environmentUpdatedAt, '2026-12-23T00:00:00.000Z')
  assert.deepEqual(states(), [false, false])
  await click('分析执行器')
  environments = null
  await click('刷新')
  assert.match(card().textContent, /刷新重试/)
  assert.doesNotMatch(card().textContent, /sensitive/)
  assert.deepEqual(switches(), [false, true])
  environments = []
  await click('刷新')
  assert.match(card().textContent, /原环境已删除/)
  await click('分析执行器')
  assert.deepEqual(states(), [false, false])
  await change('SSH 环境', '')
  assert.equal(actions.at(-1).environmentId, '')
  assert.equal(actions.at(-1).environmentUpdatedAt, '')
})

test('SSH 设备选择仅试连所选角色，改选双端必须分别重新启用，改绑后禁止沿用旧授权', async t => {
  const requests = []
  const updatedAt = '2026-12-27T02:00:00.000Z'
  const choices = [
    { id: 'ssh-v2.host.123', name: '主机一', updatedAt, targets: ['host'] },
    { id: 'ssh-v2.array.456', name: '阵列一 · A 控', updatedAt, targets: ['array'] },
    { id: 'ssh-v2.host-array.789', name: '原组合', updatedAt, targets: ['host', 'array'] },
    { id: 'invalid', name: '交换机', updatedAt, targets: ['switch'] },
  ]
  const app = await renderSettings(t, async (url, { body }) => {
    if (!body) assert.equal(url, '/api/pangea-companion/environments?ssh_targets=1')
    else requests.push(JSON.parse(body))
    return { ok: true, json: async () => body ? { result: { connected: true } } : { ssh_targets: choices } }
  })
  if (!app) return
  const { snapshot, click, change, states, container, actions } = app
  snapshot.ssh = { environmentId: '', environmentUpdatedAt: '', analysis: false, assistant: false }
  await click('MCP 服务')
  assert.match(container.textContent, /阵列一 · A 控/)
  assert.doesNotMatch(container.textContent, /交换机/)
  await change('SSH 环境', choices[1].id)
  assert.deepEqual(actions.at(-1), { type: 'setSshEnvironment', environmentId: choices[1].id, environmentUpdatedAt: updatedAt, revision: '0' })
  await click('分析执行器')
  assert.deepEqual(states(), [true, false])
  await click('测试 SSH 连接')
  assert.deepEqual(requests, [{ action: 'test_ssh_target', environmentId: choices[1].id, environmentUpdatedAt: updatedAt, kind: 'array' }])
  await change('SSH 环境', choices[2].id)
  assert.deepEqual(states(), [false, false])
  await click('讨论助手')
  await click('测试 SSH 连接')
  assert.deepEqual(requests.slice(1).map(item => item.kind), ['host', 'array'])
  assert.deepEqual(states(), [false, true])
  choices[2].id = 'ssh-v2.host-array.987'
  await click('刷新')
  assert.match(container.textContent, /设备绑定已变更/)
  assert.deepEqual([...container.querySelectorAll('[role=switch]')].map(el => el.disabled), [true, false])
  await click('讨论助手')
  assert.deepEqual(states(), [false, false])
})
