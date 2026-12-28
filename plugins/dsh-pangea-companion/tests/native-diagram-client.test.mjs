import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

async function harness() {
  let cursor = 0, client
  const hooks = [], requests = [], downloads = []
  const react = {
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    Fragment: Symbol('Fragment'), useEffect() {}, useCallback(fn) { return fn },
    useState(initial) {
      const key = cursor++
      if (!(key in hooks)) hooks[key] = typeof initial === 'function' ? initial() : initial
      return [hooks[key], value => { hooks[key] = typeof value === 'function' ? value(hooks[key]) : value }]
    },
    useRef(initial) { const key = cursor++; return hooks[key] ??= { current: initial } },
  }
  vm.runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    console, URLSearchParams, AbortController, Blob, setTimeout: fn => fn(),
    URL: { createObjectURL(blob) { downloads.push(blob); return 'blob:local' }, revokeObjectURL() {} },
    document: { createElement() { return { click() {} } } },
    fetch(...args) { requests.push(args); throw new Error('native view must not request an Agent') },
    window: { __ModuleLoader__: { load(spec) { client = spec.factory(name => name === 'react' ? react : {}) } } },
  })
  return { client, requests, downloads, render(name, props) { cursor = 0; return client[name](props) } }
}
function nodes(tree) {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  return tree && typeof tree === 'object' ? [tree, ...(tree.children ?? []).flatMap(nodes)] : []
}
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(' ')
  return tree && typeof tree === 'object' ? (tree.children ?? []).map(text).join(' ') : tree == null ? '' : String(tree)
}
const find = (tree, name, value) => nodes(tree).find(node => node.props[name] === value)
const button = (tree, label) => nodes(tree).find(node => node.type === 'button' && text(node) === label)
const historical = JSON.parse(await readFile(new URL('./fixtures/native-flow.json', import.meta.url), 'utf8'))

test('built client keeps native flowchart controls, evidence and selection without other renderers', async () => {
  const app = await harness()
  for (const name of ['SequenceGraphView', 'FunctionVariablesView', 'CallGraphView']) {
    assert.equal(app.client[name], undefined)
  }
  const flow = structuredClone(historical)
  const render = () => app.render('FlowGraphView', { flow })
  const tree = render()
  assert.ok(find(tree, 'aria-label', '适应流程图画布'))
  assert.ok(button(tree, '导出 PNG'))
  assert.ok(button(tree, '导出 SVG'))
  assert.equal(button(tree, '导出 HTML'), undefined)
  assert.equal(find(tree, 'aria-label', '时序图'), undefined)
  assert.equal(find(tree, 'aria-label', '函数调用图'), undefined)
  find(tree, 'data-node-id', 'receive').props.onKeyDown({ key: 'Enter', preventDefault() {} })
  assert.match(text(find(render(), 'aria-label', '节点详情')), /接收请求.*repo:receive.c:10/)
  flow.revision = 2
  assert.equal(find(render(), 'aria-label', '节点详情'), undefined)
  assert.deepEqual(app.requests, [])
})

test('interactive SVG export includes flow data only and escapes authored content', async () => {
  const app = await harness()
  const flow = structuredClone(historical)
  flow.nodes[0].label = '<script>untrusted()</script>'
  flow.sequence.title = 'private-sequence-title'
  flow.call_graph.title = 'private-graph-title'
  const original = JSON.stringify(flow)
  const tree = app.render('FlowGraphView', { flow })
  button(tree, '导出 SVG').props.onClick()
  assert.equal(app.downloads.length, 1)
  const svg = await app.downloads[0].text()
  assert.match(svg, /data-interactive-flow="v1"/)
  assert.match(svg, /&lt;script&gt;untrusted/)
  assert.doesNotMatch(svg, /<script>untrusted|private-sequence-title|private-graph-title|data-message-id/)
  assert.equal(JSON.stringify(flow), original)
  assert.deepEqual(app.requests, [])
})
