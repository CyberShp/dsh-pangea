// Defer only the HTTP boundary, leaving the reader, editor and their effects intact.
import assert from 'node:assert/strict'
import { createTeamKnowledgeView } from '../src/team-knowledge-view.js'
const { Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')
const browser = new Window({ url: 'http://localhost/' })
for (const key of ['window','document','navigator','HTMLElement','Event']) {
  Object.defineProperty(globalThis, key, { value: key === 'window' ? browser : browser[key], configurable:true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const {createRoot} = await import('react-dom/client')
const {act, createElement:h} = React
const host = document.body.appendChild(document.createElement('main'))
const root = createRoot(host)
const query = css => host.querySelector(css)
const click = async label => {
  const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent.startsWith(label))
  assert.ok(button && !button.disabled, label)
  await act(async () => button.click())
}
async function input(element, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value').set.call(element,value)
    element.dispatchEvent(new browser.Event(element.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true}))
  })
}
const models = [], learns = []
const reply = data => ({ok:true, json: async () => ({status:'ok', ...data})})
globalThis.fetch = async (url, options) => {
  const body = options.body ? JSON.parse(options.body) : {}
  const signal = options.signal
  if (body.action === 'models') return new Promise(resolve => models.push({
    provider: body.provider_id, signal, deliver: value => resolve(reply(value)),
  }))
  if (body.action === 'learn') return new Promise((resolve,reject) => {
    learns.push({body,signal})
    signal.addEventListener('abort', () => reject(signal.reason))
  })
  if (!body.action) return reply({role:'maintainer',providers:[{id:'A'},{id:'B'}]})
  return reply({data:body.action === 'reading-list' ? {recent:[],favorites:[]} : []})
}
const cwd = '/knowledge-motion-fixture'
browser.sessionStorage.setItem('pangea.knowledge.route.v2:'+cwd, JSON.stringify({pages:[{path:'/studio', filters:{}}],index:0}))
const Knowledge = createTeamKnowledgeView(React)
const mode = () => query('.kl-learning pangea-wait[kind=model]')?.getAttribute('mode')
try {
  await act(async () => root.render(h(Knowledge,{cwd})))
  await click('从资料学习')
  const agent = query('.kl-editor select:has(option[value=A])')
  await input(agent, 'A')
  assert.equal(mode(), 'working')
  await input(agent, 'B')
  assert.equal(models[0].signal.aborted, true)
  await act(async () => models[1].deliver({provider_id:'B',catalog_id:'current',models:[{id:'B1'}]}))
  await act(async () => models[0].deliver({provider_id:'A',models:[{id:'A1'}]}))
  assert.equal(mode(), 'success')
  assert.match(host.textContent, /已选择 B1/)
  assert.doesNotMatch(host.textContent, /A1/)
  await click('刷新模型')
  await act(async () => models[2].deliver({provider_id:'A',models:[{id:'wrong'}]}))
  assert.equal(mode(), 'error')
  await click('刷新模型')
  await act(async () => models[3].deliver({provider_id:'B',catalog_id:'catalog',models:[{id:'B2'}]}))
  await input(query('[placeholder="例如 Xnet"]'),'网络')
  await input(query('[placeholder="例如 交换机配置"]'),'基本配置')
  await input(query('textarea'),'测试资料')
  await click('开始学习')
  assert.equal(mode(), 'thinking')
  assert.equal(learns[0].body.agent_model,'B2')
  await click('停止学习')
  assert.ok(learns[0].signal.aborted)
  assert.match(host.textContent,/学习已中止/)
  assert.equal(query('pangea-wait[mode=thinking]'),null)
} finally {
  await act(async () => root.unmount())
  await browser.happyDOM.close()
}
