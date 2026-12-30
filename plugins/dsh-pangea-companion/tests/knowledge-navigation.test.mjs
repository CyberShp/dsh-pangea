import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  byWords, categoryOf, directoryIndex, newerVersion, groupTopics, inDirectoryOrder, loadLocal, matches, newest,
  pageSlice, parseRoute, route, saveLocal, spaces, subjectKey, useKnowledgeRoutes,
} from '../src/knowledge-navigation.js'

test('each topic and deployment is one route segment even with URL punctuation', () => {
  const parts = ['topics', '硬件与组网', 'Xnet/a #1?%2F', '集中式']
  const path = route(...parts)
  assert.equal(path.split('/').length, parts.length + 1)
  assert.deepEqual(parseRoute(path), parts)
  assert.equal(route('space', '', undefined), '/space')
  assert.deepEqual(parseRoute('/guide/%zz'), ['home'])
})

test('a revision replaces only its own guide, including after a rename or category change', () => {
  const first = { scope: 'switch', topic: 'Xnet', deployment: '集中式', title: '修改前', published: '2026-01-01' }
  const second = { ...first, scope: 'observe', title: '观测', published: '2026-01-04' }
  const other = { ...second, scope: 'other', topic: 'xNET', deployment: '分布式', published: '2026-01-02' }
  const revised = { ...first, category: '硬件与组网', title: '交换机配置', published: '2026-01-03' }
  const catalog = [first, second, other, revised]
  const latest = newest(catalog)
  assert.deepEqual(latest, [second, revised, other])
  assert.deepEqual(catalog, [first, second, other, revised])
  assert.equal(categoryOf(second), '特性知识')
  assert.deepEqual(groupTopics(latest), [
    { key: route('topics', '特性知识', 'xnet'), category: spaces[0], topic: 'Xnet', rows: [second, other] },
    { key: subjectKey(revised), category: '硬件与组网', topic: 'Xnet', rows: [revised] },
  ])
  assert.notEqual(subjectKey(first), subjectKey(revised))
})

test('search combines words across title, category, deployment, hardware and firmware', () => {
  const row = { topic: 'Xnet', title: '检查端口', model: 'Example-20', version: 'V3.1', category: '公共操作' }
  assert.equal(matches(row, '  端口   通用 XNET\t公共  example-20  v3.1 '), true)
  assert.equal(matches(row, 'xnet 分布式'), false)
  assert.equal(matches({ ...row, deployment: '分布式' }, 'xnet 分布式'), true)
  assert.equal(matches({ ...row, deployment: '分布式' }, '通用'), false)
  assert.equal(matches(row, ' '), true)
})

test('5,000 guides are searchable across every page, including identical titles on distinct models', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({
    scope: 'guide-' + i, digest: 'digest-' + i, published: String(i).padStart(4, '0'),
    topic: i < 4980 ? '专题' + Math.floor(i / 20) : 'Xnet',
    title: i < 4998 ? '端口检查' : '双端口切换复核',
    deployment: '集中式', model: i % 2 ? 'C2' : 'C1', version: 'V3.1',
  }))
  const { active, topics, byTopic, updated } = directoryIndex(rows, [])
  assert.equal(active.length, 5000)
  assert.equal(topics.length, 250)
  assert.equal(byTopic.get(route('topics', '特性知识', 'xnet')).rows.length, 20)
  assert.equal(updated[0], rows[4999])
  assert.deepEqual(pageSlice(active, 334), {
    rows: rows.slice(4995), page: 334, pages: 334, count: 5000, start: 4996, end: 5000,
  })
  assert.deepEqual(pageSlice(topics, 21, 12), {
    rows: topics.slice(240), page: 21, pages: 21, count: 250, start: 241, end: 250,
  })
  const search = byWords('  xNeT  集中式\t双端口  v3.1 ')
  assert.deepEqual(pageSlice(active, 1).rows.filter(search), [])
  assert.deepEqual(active.filter(search), rows.slice(-2))
  assert.deepEqual(active.filter(byWords('Xnet 切换复核 c2')), [rows[4999]])
  assert.equal(active.filter(byWords('Xnet 分布式')).length, 0)
})

test('the directory keeps history accessible without resurfacing older versions of a revoked guide', () => {
  const first = { scope: 'a', digest: 'a1', topic: 'Xnet', published: '01' }
  const second = { scope: 'b', digest: 'b1', topic: '存储', published: '02' }
  const third = { scope: 'c', digest: 'c1', topic: 'xnet', published: '03' }
  const fourth = { scope: 'd', digest: 'd1', topic: 'Xnet', published: '04' }
  const revised = { ...first, digest: 'a2', topic: '交换机', published: '05' }
  const revoked = { digest: 'a2' }
  const index = directoryIndex([first, second, third, fourth, revised], [revoked])
  assert.equal(index.byDigest.get('a1'), first)
  assert.equal(index.byScope.get('a'), revised)
  assert.equal(index.stopped.get('a2'), revoked)
  assert.deepEqual(index.latest, [revised, second, third, fourth])
  assert.deepEqual(index.active, [second, third, fourth])
  assert.deepEqual(index.updated, [fourth, third, second])
  assert.deepEqual(index.topics.map(t => t.rows), [[third, fourth], [second]])
  assert.equal(index.byTopic.has(subjectKey(revised)), false)
})

test('pages clamp when a sync shrinks the directory and an empty result has no phantom first row', () => {
  const rows = ['a', 'b', 'c', 'd']
  assert.deepEqual(pageSlice(rows, 3, 2), { rows: ['c', 'd'], page: 2, pages: 2, count: 4, start: 3, end: 4 })
  for (const page of [undefined, 0, -1, 1.5, NaN, Infinity]) {
    assert.deepEqual(pageSlice(rows, page, 2).rows, ['a', 'b'])
  }
  assert.deepEqual(pageSlice([], 334), { rows: [], page: 1, pages: 1, count: 0, start: 0, end: 0 })
})

function browser(t) {
  const previous = globalThis.window
  const storage = () => {
    const values = new Map()
    return { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }
  }
  globalThis.window = Object.assign(new EventTarget(), { localStorage: storage(), sessionStorage: storage() })
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous })
}

test('a broken or unavailable storage entry does not prevent browsing', t => {
  browser(t)
  const fallback = { favorites: [] }
  window.localStorage.setItem('user', '{')
  assert.deepEqual(loadLocal('user', fallback), fallback)
  saveLocal('user', { favorites: ['switch'] })
  assert.deepEqual(loadLocal('user', fallback), { favorites: ['switch'] })
  assert.deepEqual(loadLocal('user', fallback, true), fallback)
  Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('denied') } })
  saveLocal('route', {}, true)
  assert.equal(loadLocal('route', null, true), null)
})

// Drive the hook directly without depending on the Desktop renderer or a DOM package.
function mount(cwd = 'project-a') {
  let state, cleanup, deps
  const scroller = { current: { scrollTop: 0 } }
  const React = {
    useRef: () => scroller,
    useState(initial) { return [state ??= initial(), next => { state = next }] },
    useLayoutEffect(fn, next) {
      if (!deps || next.some((v, i) => v !== deps[i])) fn()
      deps = next
    },
    useEffect(fn) { cleanup?.(); cleanup = fn() },
  }
  return {
    render: (visible = true, blocked = false, readiness) => useKnowledgeRoutes(React, cwd, visible, blocked, readiness),
    unmount: () => cleanup?.(),
  }
}

test('back and forward restore independent filters and scroll; a new branch drops forward history', t => {
  browser(t)
  const { render, unmount } = mount()
  const topic = route('topics', '特性知识', 'xnet', '集中式')
  const guide = route('guide', 'switch')
  assert.equal(render().back, false)
  render().navigate(topic)
  render().filter({ query: '交换机' })
  render().filter({ list: 'guides' })
  render().scroller.current.scrollTop = 345
  render().navigate(guide)
  const article = render()
  assert.equal(article.previous, topic)
  assert.deepEqual(article.current.filters, {})
  assert.equal(article.scroller.current.scrollTop, 0)
  article.scroller.current.scrollTop = 99
  article.move(-1)
  const restored = render()
  assert.equal(restored.current.path, topic)
  assert.deepEqual(restored.current.filters, { query: '交换机', list: 'guides' })
  assert.equal(restored.scroller.current.scrollTop, 345)
  restored.move(1)
  assert.equal(render().scroller.current.scrollTop, 99)
  render().move(-1)
  render().navigate('/search', { filters: { query: '交换机' } })
  assert.equal(render().forward, false)
  render().navigate('/search', { replace: true, filters: { query: '端口' } })
  assert.equal(render().previous, topic)
  assert.deepEqual(render().current.filters, { query: '端口' })
  unmount()
})

test('back to a long guide restores the offset after the asynchronous body mounts', t => {
  browser(t)
  const { render, unmount } = mount()
  const guide = route('guide', 'switch')
  const { scroller } = render()
  let offset = 0, maxScroll = 1000
  scroller.current = {
    get scrollTop() { return offset },
    set scrollTop(v) { offset = Math.min(v, maxScroll) },
  }
  render().navigate(guide)
  const article = render(true, false, 'switch')
  scroller.current.scrollTop = 750
  article.navigate(route('guide', 'observe'))
  render(true, false, 'observe').move(-1)
  maxScroll = 0
  const loading = render(true, false, 'loading')
  assert.equal(loading.current.path, guide)
  assert.equal(loading.current.scroll, 750)
  assert.equal(offset, 0)
  maxScroll = 1000
  render(true, false, 'switch')
  assert.equal(offset, 750)
  scroller.current.scrollTop = 850
  render(true, false, 'switch')
  assert.equal(offset, 850)
  unmount()
})

test('back restores the page and scroll, then changing search, deployment, sorting or list resets both', t => {
  browser(t)
  const { render, unmount } = mount()
  render().navigate('/space', { filters: { list: 'guides', query: 'Xnet' } })
  render().filter({ page: 17 })
  render().scroller.current.scrollTop = 480
  render().navigate(route('guide', 'switch'))
  render().move(-1)
  const restored = render()
  assert.deepEqual(restored.current.filters, { list: 'guides', query: 'Xnet', page: 17 })
  assert.equal(restored.scroller.current.scrollTop, 480)
  for (const patch of [{ query: '端口' }, { deployment: '分布式' }, { order: 'updated' }, { list: '', order: '' }]) {
    const { page, ...filters } = render().current.filters
    assert.equal(page, 17)
    render().filter(patch)
    const filtered = render()
    assert.deepEqual(filtered.current.filters, { ...filters, ...patch })
    assert.equal(filtered.scroller.current.scrollTop, 0)
    filtered.filter({ page: 17 })
    render().scroller.current.scrollTop = 480
  }
  unmount()
})

test('hidden or busy workspaces ignore keyboard history and pagehide saves only this project', t => {
  browser(t)
  const { render, unmount } = mount()
  const key = name => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { altKey: true, key: name }))
  render().navigate('/studio')
  render().navigate('/tasks')
  render(false)
  key('ArrowLeft')
  assert.equal(render(true, true).current.path, '/tasks')
  key('ArrowLeft')
  assert.equal(render().current.path, '/tasks')
  key('ArrowLeft')
  assert.equal(render().current.path, '/studio')
  key('ArrowRight')
  assert.equal(render().current.path, '/tasks')
  render().scroller.current.scrollTop = 60
  window.dispatchEvent(new Event('pagehide'))
  unmount()
  const restored = mount()
  assert.equal(restored.render().current.path, '/tasks')
  assert.equal(restored.render().scroller.current.scrollTop, 60)
  restored.unmount()
  const other = mount('project-b')
  assert.equal(other.render().current.path, '/home')
  other.unmount()
})
test('a new release stays in the original reading order while appearing first in updates', () => {
  const rows=[{scope:'first',published:'01'},{scope:'second',published:'02'},{scope:'last',published:'03'},{scope:'second',published:'04'}]
  assert.deepEqual(inDirectoryOrder(rows),[rows[0],rows[3],rows[2]])
  assert.deepEqual(newest(rows),[rows[3],rows[2],rows[0]])
})

test('unpublished revisions identify a superseded base within the same scope, even after retirement',()=>{
  const a={topic:'T',scope:'a',digest:'a1',published:'1'},b={...a,digest:'a2',published:'2'}
  const c={...b,scope:'c',digest:'c1'}
  const index=directoryIndex([a,b,c],[{digest:b.digest}])
  assert.equal(newerVersion(index,{base:'a1'}),b)
  assert.equal(newerVersion(index,{base:'a1',status:'pending'}),b)
  for(const row of [undefined,{}, {base:'unknown'},{base:'a2'},{base:'c1'},{base:'a1',status:'published'},{base:'a1',status:'rejected'}]){
    assert.equal(newerVersion(index,row),null)
  }
  assert.equal(index.byDigest.get('a1'),a)
})

test('returning to a reordered guide follows its route, then late refresh and tab changes preserve the new reading position', t => {
  browser(t)
  const {render, unmount} = mount()
  const guide = route('guide','a-123')
  render().navigate('/search',{filters:{query:'网络',page:4}})
  const host = render().scroller.current
  let focused
  const button = (to,top) => ({dataset:{klVisit:to},getBoundingClientRect:()=>({top}),focus(){focused=this}})
  const wanted = button(guide,490)
  Object.assign(host, {
    scrollTop:800, contains:()=>true, getBoundingClientRect:()=>({top:70}),
    ownerDocument:{activeElement:button(guide,360)},
    querySelectorAll:()=>[button(route('guide','different'),360),wanted],
  })
  render().navigate(guide)
  host.ownerDocument.activeElement=null
  render().move(-1)
  assert.equal(render().current.filters.page,4)
  assert.equal(host.scrollTop,930)
  assert.equal(focused,wanted)
  host.scrollTop=654
  render(true,false,'data refreshed')
  render(false)
  render(true)
  assert.equal(host.scrollTop,654)
  unmount()
})
