import { buildBundles } from './topology-bundles.js'
import { createBundleOverview, groupName, overviewModel } from './topology-overview.js'
import { createTopologyMap, inspectionBanks } from './topology-map.js'
import { renderTopologyPorts } from './topology-ports.js'
import { wireLabels } from './topology-evidence.js'
import { sameSocket, socketKey, wireIndex, connectionError } from './manual-wiring.js'
import { deskIcon } from './verification-workspace-ui.js'

const states = ['diff', 'conflict', 'down', 'wait', 'manual', 'ok']

export function matchesWire(item, link, query) {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return true
  if (/^#?\d+$/.test(wanted)) return Number(item.number) === Number(wanted.replace('#', ''))
  const terms = [item.left, item.right, item.actual].flatMap(end =>
    [end?.label, end?.port?.observed?.slotPort, end?.port?.observed?.nic, end?.port?.observed?.reportedName, end?.port?.hostObserved?.name])
  return [...terms, (item.state === 'down' || item.left?.link === 'down' || item.right?.link === 'down') && 'LINK_DOWN', '#' + item.number, link.label, link.note, item.evidence].filter(Boolean)
    .join(' ').toLowerCase().includes(wanted)
}

export function createTopologyStudio(React) {
  const h = React.createElement
  const MapView = createTopologyMap(React)
  const Overview = createBundleOverview(React)
  const icon = name => deskIcon(h, name, 15)
  const state = item => h('span', { className: 'ts-state', 'data-tone': item.state }, item.label)

  return function Studio({ devices, links, statuses, endpoints, busy, initialDevice, onReview, onVerify, onRewire,
    onDeleteWire, onConnect, onEditDevice, onDeleteDevice, renderLocate, changes = [] }) {
    const [start, setStart] = React.useState(null)
    // Previewing a cable always leaves selection, wiring and the viewport alone.
    const [trace, setTrace] = React.useState(null)
    const onTrace = index => setTrace(links[index] ? {index,wire:links[index]} : null)
    const [mode, setMode] = React.useState('auto')
    const [scope, setScope] = React.useState({})
    const [lens, setLens] = React.useState(null)
    const grouped = mode === 'groups' || mode === 'auto' && devices.length >= 4
    const bundles = React.useMemo(() => grouped ? buildBundles(devices, links, statuses) : null, [devices, links, statuses, grouped])
    const group = bundles && lens?.key && bundles.groups.find(g => g.key === lens.key)
    const local = React.useMemo(() => {
      if (!grouped || !lens) return null
      const pair = lens.ids.map(id => devices.find(d => d.id === id)).filter(Boolean)
      if (lens.missing) return bundles.missing.length ? { devices: pair, included: new Set(bundles.missing), name: '端口缺失' } : null
      if (pair.length !== 2 || lens.key && !group) return null
      const included = group ? group.lines.map(l => l.index)
        : links.flatMap(({ a, b }, i) => lens.ids.includes(a.deviceId) && lens.ids.includes(b.deviceId) ? [i] : [])
      return { devices: pair, included: new Set(included), name: group ? groupName(group) : pair.map(d => d.name).join(' ↔ ') }
    }, [grouped, lens, devices, links, bundles, group])
    const [requestedView, setView] = React.useState(initialDevice ? 'ports' : 'map')
    const [focus, setFocus] = React.useState(() => statuses.findIndex(item => item.state === 'diff'))
    const [filter, setFilter] = React.useState('')
    const [query, setQuery] = React.useState('')
    const [inspector, setInspector] = React.useState(initialDevice ? { id: initialDevice } : null)
    const detail = devices.find(d => d.id === inspector?.id)
    const view = (requestedView === 'ports' && !detail || requestedView === 'changes' && !changes.length)
      ? 'map' : requestedView
    React.useLayoutEffect(() => {
      if (requestedView !== view) setView(view)
    }, [requestedView, view])
    const [replacement, setReplacement] = React.useState(null)
    const camera = React.useRef({})
    const page = React.useRef(null)
    const list = React.useRef(null)
    const listPosition = React.useRef(0)
    const index = React.useMemo(() => wireIndex(links), [links])
    const source = start && !index.has(start) ? endpoints.get(start) : null
    React.useEffect(() => {
      if (busy || view !== 'map' || !source && !local) return
      const cancel = e => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.target?.matches?.('input, select, textarea')) return
        if (source) setStart(null)
        else enter(null)
      }
      window.addEventListener('keydown', cancel)
      return () => window.removeEventListener('keydown', cancel)
    }, [source, local, busy, view])
    const matches = statuses.filter(s => matchesWire(s, links[s.index], query))
    const results = filter ? matches.filter(s => s.state === filter) : matches
    const shown = local && view === 'map' ? results.filter(s => local.included.has(s.index)) : results
    const visible = new Set(shown.map(s => s.index))
    const traced = trace && !source && !busy && visible.has(trace.index) && links[trace.index]===trace.wire ? trace.index : -1
    const active = visible.has(focus) ? statuses[focus] : null
    const first = states.slice(0, -1).map(key => shown.find(s => s.state === key)).find(Boolean)
    const btn = (label, onClick, attrs = {}) => h('button', { type: 'button', onClick, disabled: busy, ...attrs }, label)
    const action = (name, glyph) => [h('span', { key: glyph }, icon(glyph)), name]
    const previousLinks = React.useRef(links)
    const added = React.useRef(null)
    React.useLayoutEffect(() => {
      if (previousLinks.current === links) return
      previousLinks.current = links
      const pair = added.current
      added.current = null
      const newIndex = pair ? links.findIndex(link =>
        sameSocket(link.a, pair.a) && sameSocket(link.b, pair.b) || sameSocket(link.a, pair.b) && sameSocket(link.b, pair.a)) : -1
      setStart(null)
      setFocus(newIndex)
      if (newIndex >= 0) {
        setFilter(''); setQuery('')
        if (grouped && !local?.included.has(newIndex)) setLens(lensFor(newIndex))
      }
      setReplacement(null)
      if (view === 'ports') setView('map')
      if (view === 'map' && query && !matches.length) setQuery('')
      if (filter && !statuses.some(s => s.state === filter)) setFilter('')
    }, [links, statuses, view, filter])
    React.useLayoutEffect(() => {
      if (view === 'list' && list.current) list.current.scrollTop = listPosition.current
      if (view === 'ports') page.current?.querySelector('[data-mark=located],.ts-ports [aria-pressed=true]')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      if (view === 'map') {
        const body = page.current?.querySelector('.ts-body')
        if (body) body.scrollTop = 0
      }
    }, [view, focus, inspector, replacement, start])
    function connect(key) {
      const point = endpoints.get(key)
      if (busy || !point || index.has(key) || local && !local.devices.includes(point.device)) return
      if (!source || key === start) {
        setStart(key === start ? null : key)
        setFocus(-1)
        return
      }
      if (connectionError(source.end, point.end, index)) return
      added.current = { a: source.end, b: point.end }
      setStart(null)
      onConnect(source.end, point.end)
    }
    function groupLens(g) {
      return { key: g.key, ids: [g.from.id, g.to.id] }
    }
    function lensFor(i) {
      const target = bundles.groups.find(g => g.lines.some(l => l.index === i))
      if (target) return groupLens(target)
      const wire = links[i]
      return wire ? { missing: true, ids: [wire.a.deviceId, wire.b.deviceId] } : null
    }
    function enter(next) {
      setTrace(null)
      setStart(null); setReplacement(null); setFocus(-1); setLens(next)
      setView('map')
    }
    function select(i) {
      if (busy) return
      setTrace(null)
      setStart(null)
      if (!results.some(s => s.index === i)) { setFilter(''); setQuery('') }
      if (grouped && (lens?.missing || !local?.included.has(i))) setLens(lensFor(i))
      setFocus(i)
      setView('map')
      setReplacement(null)
    }
    function inspect(device, controller, portId, editing = false) {
      if (!device || busy) return
      setStart(null)
      setTrace(null)
      setInspector({ id: device.id, controller, portId, editing })
      setView('ports')
      setReplacement(null)
    }
    function locate(x, editing = false) {
      if (!x || x.missing) return
      const bank = inspectionBanks(x.device).find(b => b.cards.some(card => card.ports.some(p => p.id === x.port.id)))
      inspect(x.device, bank?.name, x.port.id, editing)
    }
    function preview(i) {
      const item = statuses[i]
      if (!item || item.missing || busy) return
      if (!visible.has(i)) { setFilter(''); setQuery('') }
      if (grouped && !local?.included.has(i)) setLens(lensFor(i))
      setFocus(i)
      const to = item.state === 'diff' && item.actual || item.right
      locate(to, true)
      if (item.state === 'diff' && to.link === 'up' && !index.has(socketKey(to.end)) &&
          to.device.id !== item.left.device.id) setReplacement(to.end)
    }
    function changeView(key) {
      setTrace(null)
      setStart(null)
      if (key === 'ports') {
        const x = active?.actual || (active?.right.missing ? active.left : active?.right)
        if (x && !x.missing) return locate(x)
        return inspect(detail || devices.find(d => d.kind === 'switch') || devices[0])
      }
      setReplacement(null)
      setView(key)
    }
    function filterRows(key, term) {
      setStart(null)
      listPosition.current = 0
      if (list.current) list.current.scrollTop = 0
      setQuery(term)
      setFilter(key)
      if (grouped) { setLens(null); setScope({}) }
      const next = statuses.find(s => (!key || s.state === key) && matchesWire(s, links[s.index], term))
      setFocus((key || term.trim()) && next ? next.index : -1)
    }
    const ports = view === 'ports' && detail
    const showChanges = view === 'changes' && changes.length > 0
    const tabs = [['map', '拓扑', 'topology'], ['list', '线表', 'cable'], ['ports', '端口面板', 'switch']]
    if (changes.length) tabs.push(['changes', '变化 ' + changes.length, 'branch'])
    const tools = h('div', { className: 'ts-tools' },
      h('div', { className: 'ts-seg' }, tabs.map(([key, label, glyph]) =>
        btn(action(label, glyph), () => changeView(key), { key, 'aria-pressed': view === key,
          disabled: busy || key === 'ports' && !devices.length, 'aria-label': label }))),
      view === 'map' && devices.length > 1 && h('select', { className: 'ts-mode', 'aria-label': '拓扑展示', value: mode, disabled: busy,
        onChange: e => { setMode(e.target.value); setScope(e.target.value === 'groups' ? { zone: 'all' } : {}); enter(null) } },
        h('option', { value: 'auto' }, '自动 · ' + (devices.length > 8 ? '分区' : devices.length >= 4 ? '线束' : '逐线')),
        h('option', { value: 'groups' }, '线束总览'), h('option', { value: 'wires' }, '逐线展示')),
      ports ? h(React.Fragment, null, btn(action('返回拓扑', 'back'), () => changeView('map'), { className: 'ts-ghost' }),
        h('label', { className: 'ts-device-select' }, '查看设备',
          h('select', { value: detail.id, disabled: busy, 'aria-label': '查看设备',
            onChange: e => inspect(devices.find(d => d.id === e.target.value)) },
          devices.map(d => h('option', { key: d.id, value: d.id }, d.name))))) :
        !showChanges && h(React.Fragment, null,
          h('label', { className: 'ts-search' }, icon('search'),
            h('input', { type: 'search', placeholder: '搜索线号、设备或端口', 'aria-label': '搜索接线', value: query,
              onKeyDown: e => { if (e.key === 'Enter' && results.length && !e.nativeEvent.isComposing) select(results[0].index) },
              onChange: e => filterRows(filter, e.target.value) })),
          h('div', { className: 'ts-counts' },
            (filter || query) && btn('全部', () => filterRows('', ''), { className: 'ts-ghost' }),
            states.map(key => {
              const count = matches.filter(s => s.state === key).length
              return count || filter === key ? btn([wireLabels[key], h('b', { key }, count)],
                () => filterRows(filter === key ? '' : key, query), { key, 'aria-pressed': filter === key, 'data-tone': key,
                  'aria-label': wireLabels[key] + ' ' + count }) : null
            }))))
    const remove = item => onDeleteWire && btn(action('删除接线', 'trash'), () => onDeleteWire(links[item.index]), {
      className: 'mt-danger mt-delete-wire', title: '仅从草稿中删除该接线，可撤销',
      'aria-label': '删除接线 #' + item.number + ' ' + item.left.label + ' ↔ ' + item.right.label,
    })
    function lineList() {
      return h('div', { className: 'ts-list', ref: list, onScroll: e => { listPosition.current = e.currentTarget.scrollTop } },
        h('div', { className: 'ts-columns' }, ['线号', '本端', '登记对端', '实测对端', '核对状态'].map(x => h('b', { key: x }, x))),
        shown.map(item => h('div', { className: 'mt-wire-row', key: socketKey(item.left.end) },
          btn([h('b', { key: 1 }, '#' + item.number), h('span', { key: 2 }, item.left.label),
            h('span', { key: 3, 'data-tone': item.state === 'diff' ? 'diff' : undefined }, item.right.label),
            h('span', { key: 4, 'data-tone': item.state === 'diff' ? 'seen' : undefined }, item.actual?.label || '—'),
            h('span', { key: 5 }, state(item))], () => select(item.index),
          { 'data-wire': item.number, title: [links[item.index].label, links[item.index].note, item.evidence].filter(Boolean).join(' · ') }),
          remove(item))),
        !shown.length && h('p', null, '没有符合条件的接线'))
    }
    function endpoint(x, tag, tone) {
      if (x.missing) return h('div', { className: 'ts-warning', role: 'status' }, tag + ' · ' + x.label)
      const data = x.port.observed
      const more = [data?.slotPort, data?.nic || (data?.reportedName && 'Name ' + data.reportedName), data?.vrf].filter(Boolean).join('　·　')
      const name = x.label.startsWith(x.device.name + ' · ') ? x.label.slice(x.device.name.length + 3) : x.label
      const flash = x.device.kind === 'host' && renderLocate?.(x.device, x.port)
      const card = btn(h(React.Fragment, null,
        h('span', null, h('small', null, tag + ' · ' + x.device.name),
          h('span', { className: 'ts-light', 'data-link': x.link },
            h('i', { className: 'ts-led', 'data-link': x.link }), x.link === 'unknown' ? '未知' : x.link.toUpperCase())),
        h('span', null, h('b', null, name), icon('next')), more && h('small', null, more)),
      () => locate(x), { className: 'ts-end', 'data-tone': tone, title: x.label + ' · 查看端口' })
      return flash ? h('div', { className: 'ts-host-tools' }, card, flash) : card
    }
    function line(item) {
      const { left, right, actual, number } = item
      const mismatch = actual && !sameSocket(actual.end, right.end)
      const pos = shown.indexOf(item)
      const jump = offset => () => select(shown[(pos + offset + shown.length) % shown.length].index)
      const location = mismatch ? actual : right.missing || left.device.kind === 'array' ? left : right
      const annotation = [links[focus].label, links[focus].note].filter(Boolean).join(' · ')
      const times = [left, right, ...(mismatch ? [actual] : [])].map(x => x.failedAt || x.collectedAt).filter(Boolean)
      const verify = !item.missing && onVerify && (item.state === 'ok' || item.state === 'manual' && left.link === 'up' && right.link === 'up')
      return h(React.Fragment, null,
        h('div', { className: 'ts-detail-head' }, h('strong', null, '接线详情'),
          btn('‹', jump(-1), { 'aria-label': '上一条接线', disabled: busy || shown.length < 2 }),
          h('small', null, (pos + 1) + ' / ' + shown.length),
          btn('›', jump(1), { 'aria-label': '下一条接线', disabled: busy || shown.length < 2 }),
          btn('×', () => setFocus(-1), { 'aria-label': '收起' })),
        h('div', { className: 'ts-body' },
          h('div', { className: 'ts-line' }, h('b', null, '#' + number), state(item)),
          h('p', null, item.reason), annotation && h('small', null, annotation),
          endpoint(left, '本端'), endpoint(right, '登记对端', mismatch ? 'diff' : undefined),
          mismatch && endpoint(actual, '实测对端', 'seen'),
          h('div', { className: 'ts-wire-tools' },
            !location.missing && btn(action(location.device.kind === 'array' ? '定位槽位' : '定位端口', 'cursor'),
              () => locate(location), { className: 'ts-ghost' }), remove(item)),
          h('div', { className: 'ts-evidence' }, h('strong', null, '核对依据'),
            h('p', null, item.evidence || '暂无独立对端记录'),
            times.length > 0 && h('small', null, '端口采集　', [...new Set(times)].map(x => new Date(x).toLocaleString('zh-CN', { hour12: false })).join(' / ')),
            mismatch && h('p', { className: 'ts-warning' }, '实测与登记不符，核验不会自动选用登记口。'))),
        !item.missing && h('div', { className: 'ts-foot' },
          onReview && btn(action('重新复核', 'refresh'), () => onReview(item)),
          onRewire && btn(action(item.state === 'diff' ? '预览改接' : '编辑对端', 'pen'),
            () => preview(focus), { className: verify ? '' : 'mt-primary' }),
          verify && btn('带入真机核验', () => onVerify(focus), { className: 'mt-primary ts-verify' })))
    }
    function wiring() {
      const available = [...endpoints.values()].filter(x => (!local || local.devices.includes(x.device)) &&
        !connectionError(source.end, x.end, index))
      return h(React.Fragment, null, h('div', { className: 'ts-detail-head' }, h('strong', null, '新增接线')),
        h('div', { className: 'ts-body', role: 'status' }, endpoint(source, '起点'),
          h('p', null, available.length ? '点选另一台设备的可用端口，接线将加入草稿。' : '其他设备没有未登记的端口。'),
          source.link === 'down' && h('p', { 'data-tone': 'down' }, '起点为 DOWN，登记接线不会改变链路状态。')),
        h('div', { className: 'ts-foot' }, btn('取消接线', () => setStart(null))))
    }
    function summary() {
      return h(React.Fragment, null, h('div', { className: 'ts-detail-head' },
        h('strong', null, query ? '搜索结果' : filter ? wireLabels[filter] : local ? '组内接线' : '接线总览'), h('small', null, shown.length + ' 条')),
      h('div', { className: 'ts-body' },
        first ? btn(first.state === 'diff' ? '查看差异' : '定位接线', () => select(first.index), { className: 'mt-primary' }) :
          h('p', null, shown.length ? '所选接线均已核对' : local ? '可点选两台设备的空闲口接线。' : '没有符合条件的接线'),
        shown.map(item => btn(h(React.Fragment, null,
          h('span', { className: 'ts-line' }, h('b', null, '#' + item.number), state(item)),
          h('small', null, item.left.label), h('small', null, '→ ' + item.right.label)),
        () => select(item.index), { key:item.index, className:'ts-entry', 'data-trace':traced===item.index,
          onMouseEnter:()=>onTrace(item.index), onMouseLeave:()=>onTrace(-1),
          onFocus:()=>onTrace(item.index), onBlur:()=>onTrace(-1) }))))
    }
    const overview = grouped && view === 'map' && overviewModel(devices, bundles, scope,
      filter || query ? new Set(results.map(s => s.index)) : null)
    const nextGroups = overview?.navigation
    const localBar = view === 'map' && local && h('div', { className: 'bo-tools bo-local' },
      btn(action('返回总览', 'back'), () => enter(null), { 'aria-label': '返回线束总览' }),
      h('b', { title: local.name }, local.name),
      h('span', { className: 'bo-count' }, local.included.size + ' 根' + (local.included.size !== shown.length ? ' · 匹配 ' + shown.length : '')),
      group && btn('下一组 ›', () => {
        const next = nextGroups[(nextGroups.indexOf(group) + 1) % nextGroups.length]
        setFilter(''); setQuery(''); enter(groupLens(next))
      }, { disabled: busy || nextGroups.length < 2 }))
    return h('section', { className: 'ts-page', 'aria-label': '组网总览', ref: page }, tools, localBar,
      showChanges ? h('div', { className: 'ts-change' }, changes.map((row, i) => {
        const device = devices.find(d => d.id === row.deviceId)
        const n = index.get(socketKey(row))
        return btn(device.name + ' · ' + row.name + '　' + row.field + '　' + row.before + ' → ' + row.after,
          () => n === undefined ? inspect(device, undefined, row.portId) : select(n), { key: i })
      })) : ports ? renderTopologyPorts(h, { device: detail, devices, statuses, endpoints, inspector, setInspector,
        active, busy, replacement, setReplacement, onSelect: select, onBack: () => changeView('map'), onEditWire: preview,
        onRewire: onRewire && ((i, a, b) => {
          added.current = { a, b }
          onRewire(i, a, b)
        }), onEditDevice, onDeleteDevice, renderLocate }) :
        view === 'list' ? lineList() : grouped && !local ? h(Overview, {
          devices, model: overview, scope, update: setScope, filter: filter || query, busy, camera,
          onGroup: g => enter(groupLens(g)), onMissing: select, onDevice: inspect,
          onPair: pair => { setFilter(''); setQuery(''); enter({ ids: pair.map(d => d.id) }) },
        }) : h('div', { className: 'ts-layout' },
          h(MapView, { traced, onTrace, devices: local?.devices || devices, included: local?.included, links, statuses, source, onConnect: onConnect && !lens?.missing && connect, focus: active?.index ?? -1, filter, visible: filter || query ? visible : null,
            onSelect: select, onEditDevice, onDevice: inspect, busy }),
          h('aside', { className: 'ts-dock', 'aria-label': '当前选择' }, source ? wiring() : active ? line(active) : summary())))
  }
}
