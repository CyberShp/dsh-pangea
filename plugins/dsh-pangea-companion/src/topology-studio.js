import { createTopologyMap, inspectionBanks } from './topology-map.js'
import { wireLabels } from './topology-evidence.js'
import { portObservationText, portStatusText } from './dorado-editor.js'
import { jackRows, sameSocket, socketKey, wireIndex } from './manual-wiring.js'
import { deskIcon } from './verification-workspace-ui.js'

export function createTopologyStudio(React) {
  const h = React.createElement
  const MapView = createTopologyMap(React)
  const icon = name => deskIcon(h, name, 15)
  const state = item => h('span', { className: 'ts-state', 'data-tone': item.state }, item.label)
  const led = x => h('span', { className: 'ts-led', 'data-link': x.link, title: 'Link ' + x.link, 'aria-label': 'Link ' + x.link })
  function address(x) {
    return h('div', { className: 'ts-endpoint' }, led(x), h('b', null, x.label))
  }

  return function Studio({ devices, links, statuses, endpoints, busy, initialDevice, onReview, onVerify, onRewire, onDeleteWire, onEditDevice, onDeleteDevice, renderLocate, changes }) {
    const [view, setView] = React.useState('map')
    const [focus, setFocus] = React.useState(-1)
    const [filter, setFilter] = React.useState('')
    const [query, setQuery] = React.useState('')
    const [inspector, setInspector] = React.useState(initialDevice ? { id: initialDevice } : null)
    const [replacement, setReplacement] = React.useState(null)
    const dock = React.useRef(null)
    const canvas = React.useRef(null)
    const active = statuses[focus]
    const index = React.useMemo(() => wireIndex(links), [links])
    const detail = devices.find(d => d.id === inspector?.id)
    const lookup = end => endpoints.get(socketKey(end))
    const btn = (label, onClick, attrs = {}) => h('button', { type: 'button', onClick, disabled: busy, ...attrs }, label)
    const wanted = query.trim().toLowerCase()
    const text = item => [item.number, item.left.label, item.right.label, item.actual?.label,
      links[item.index].label, links[item.index].note].filter(Boolean).join(' ').toLowerCase()
    const shown = statuses.filter(s => (!filter || s.state === filter) && (!wanted || text(s).includes(wanted)))
    const first = shown.find(s => s.state === 'diff') || shown.find(s => s.state === 'conflict') || shown.find(s => s.state === 'down') ||
      shown.find(s => s.state === 'wait') || shown.find(s => s.state === 'manual')
    function reset() { setFocus(-1); setInspector(null); setReplacement(null) }
    // Keep the line list and search when editing a draft, but discard old line numbers.
    const previousLinks = React.useRef(links)
    React.useLayoutEffect(() => {
      if (previousLinks.current !== links) {
        previousLinks.current = links
        reset()
      }
    }, [links])
    function select(i) {
      if (busy) return
      reset()
      setFocus(i)
      if (filter && statuses[i]?.state !== filter) setFilter('')
      setView('map')
      setQuery('')
    }
    function inspect(device, controller, editing = false, suggested = null, portId) {
      if (busy) return
      setInspector({ id: device.id, controller, editing, portId })
      setReplacement(suggested)
    }
    function locate(x, editing = false) {
      const bank = inspectionBanks(x.device).find(b => b.cards.some(card => card.ports.includes(x.port)))
      inspect(x.device, bank?.name, editing, editing && active?.state === 'diff' && x.link === 'up' && !index.has(socketKey(x.end)) ? x.end : null, editing ? undefined : x.port.id)
    }
    function changeFilter(key) {
      reset()
      const next = filter === key ? '' : key
      setFilter(next)
      if (next && view === 'map') setFocus(statuses.findIndex(s => s.state === next))
    }
    React.useEffect(() => {
      if (dock.current) dock.current.scrollTop = 0
      dock.current?.querySelector('[data-mark=located]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      const area = canvas.current
      if (!area) return
      const lower = detail?.kind === 'array' || active && [active.left, active.right].some(x => x.device.kind === 'array')
      area.scrollTop = lower ? area.scrollHeight : 0
      const selected = area.querySelector('.tm-picked')
      if (selected && area.querySelector('.tm-scroll')?.scrollWidth > area.clientWidth) {
        selected.scrollIntoView?.({ block: 'nearest', inline: 'center' })
      }
    }, [detail, focus, inspector?.portId, inspector?.controller, inspector?.editing, view])

    const tools = h('div', { className: 'ts-tools' },
      h('div', { className: 'ts-seg' },
        [['map', '拓扑', 'topology'], ['list', '线表', 'cable'], ...(changes.length ? [['changes', '变化 ' + changes.length, 'branch']] : [])].map(([key, label, glyph]) =>
          btn([h('span', { key: 'i' }, icon(glyph)), label], () => { reset(); setQuery(''); setView(key) },
            { key, 'aria-pressed': view === key, 'aria-label': label }))),
      view !== 'changes' && h('div', { className: 'ts-counts' },
        ['down', 'conflict', 'diff', 'wait', 'manual', 'ok'].map(key => {
          const count = statuses.filter(s => s.state === key).length
          return count ? btn([wireLabels[key], h('b', { key }, count)], () => changeFilter(key), {
            key, 'aria-pressed': filter === key, 'data-tone': key, 'aria-label': wireLabels[key] + ' ' + count }) : null
        }), filter && btn('全部', () => changeFilter(filter), { className: 'ts-ghost' })))

    const remove = item => onDeleteWire && btn('删除接线', () => onDeleteWire(links[item.index]), {
      className: 'mt-danger mt-delete-wire', title: '仅从草稿中删除该接线，可撤销',
      'aria-label': '删除接线 #' + item.number + ' ' + item.left.label + ' ↔ ' + item.right.label,
    })
    const table = items => h('div', { className: 'ts-list' },
      items.map(item => h('div', { className: 'mt-wire-row', key: socketKey(item.left.end) },
        btn([h('b', { key: 1 }, '#' + item.number),
          h('span', { key: 2 }, item.left.label), h('span', { key: 3 }, '↔'),
          h('span', { key: 4 }, item.right.label), h('span', { key: 5 }, state(item))],
        () => select(item.index), { 'data-wire': item.number, title: links[item.index].label || undefined }),
        remove(item))),
      !items.length && h('p', null, '没有符合条件的接线'))
    const endColumn = (x, label) => h('div', { className: 'ts-end' },
      h('small', null, label, ' · ', x.link === 'unknown' ? 'Link 未知' : 'Link ' + x.link.toUpperCase()),
      address(x), x.collectedAt && h('small', null, x.failedAt ? '采集失败 · ' : '采集于 ',
        new Date(x.failedAt || x.collectedAt).toLocaleString('zh-CN', { hour12: false })))
    const close = btn('收起', reset, { className: 'ts-ghost' })
    const summary = first ? h('div', { className: 'ts-row' }, state(first), h('span', null, '#' + first.number),
      h('b', { className: 'ts-fill' }, first.left.label + ' → ' + first.right.label),
      btn(first.state === 'diff' ? '查看差异' : '定位接线', () => select(first.index))) :
      h('div', { className: 'ts-row' }, h('small', null, shown.length ? '所选接线均已核对' : '没有符合条件的接线'))

    function line(item) {
      const { left, right, actual, number } = item
      const group = statuses.filter(s => [s.left, s.right].some(x => x.device === left.device) &&
        [s.left, s.right].some(x => x.device === right.device))
      const pos = group.indexOf(item)
      const jump = offset => () => select(group[(pos + offset + group.length) % group.length].index)
      const location = actual || right
      const annotation = [links[focus].label, links[focus].note].filter(Boolean).join(' · ')
      const locatable = [left, right].find(x => x.device.kind === 'host')
      return h(React.Fragment, null,
        h('div', { className: 'ts-row' },
          h('b', null, '#' + number), state(item),
          group.length > 1 && h('div', { className: 'ts-seg' },
            btn('‹', jump(-1), { 'aria-label': '同设备上一条线' }),
            h('small', null, (pos + 1) + ' / ' + group.length),
            btn('›', jump(1), { 'aria-label': '同设备下一条线' })),
          h('small', { className: 'ts-fill' }, annotation), remove(item), close),
        h('div', { className: 'ts-route' }, endColumn(left, '本端'), endColumn(right, '登记对端'),
          actual && actual !== right && endColumn(actual, '识别对端')),
        h('div', { className: 'ts-row' },
          h('span', { className: 'ts-fill' }, [item.evidence, item.reason].filter(Boolean).join(' · ')),
          locatable && renderLocate(locatable.device, locatable.port),
          btn('定位槽位', () => locate(left.device.kind === 'array' && (!actual || actual === right) ? left : location)),
          onReview && btn('重新复核', () => onReview(item)),
          item.state === 'ok' && onVerify && btn('带入真机核验', () => onVerify(focus), { className: 'mt-primary' }),
          btn(item.state === 'diff' ? '预览改接' : '编辑对端', () => locate(location, true),
            { className: item.state === 'diff' ? 'mt-primary' : '' })))
    }

    function slots(device) {
      const banks = inspectionBanks(device)
      const editing = inspector.editing && active
      const bank = banks.find(b => b.name === inspector.controller) || banks[0]
      const groups = bank?.cards || (device.kind === 'switch'
        ? jackRows(device).map(({ slot, ports }) => ({ label: slot || '物理口', ports }))
        : [{ label: '物理口', ports: device.ports }])
      const position = port => {
        const end = { deviceId: device.id, portId: port.id }
        return port.displayOnly ? { device, port, end, label: device.name + ' · ' + port.name, link: 'unknown' } : lookup(end)
      }
      const target = inspector.portId && groups.flatMap(g => g.ports).find(p => p.id === inspector.portId)
      const located = target && position(target)
      const search = inspector.search?.trim().toLowerCase()
      const filtered = !search ? groups : groups.map(group => ({
        ...group, ports: group.ports.filter(port => {
          const x = position(port)
          return [x.label, port.observed?.slotPort, port.observed?.nic, x.link,
            portStatusText(device, port), !index.has(socketKey(x.end)) && '未登记']
            .filter(Boolean).join(' ').toLowerCase().includes(search)
        }),
      })).filter(group => group.ports.length)
      const to = replacement && lookup(replacement)
      const free = to && !index.has(socketKey(to.end)) && to.device !== active?.left.device
      const peerTaken = active?.actual && active.actual !== active.right && index.has(socketKey(active.actual.end))
      function portButton(port) {
        const x = position(port)
        const i = index.get(socketKey(x.end))
        const recorded = x === active?.right
        const seen = x === active?.actual
        const chosen = sameSocket(x.end, replacement)
        const disabled = editing && (port.displayOnly || i !== undefined || x.device === active.left.device)
        const status = portStatusText(device, port)
        const hint = (i !== undefined ? '接线 #' + statuses[i].number : '未登记') + ' · ' + status
        const name = port.hostObserved?.name || (bank ? port.name.replace(/^.*[./:]([Pp][0-9]+)$/, '$1') : port.name)
        return btn([h('span', { key: 0 }, led(x)), h('b', { key: 1 }, name),
          h('small', { key: 2 }, status), h('small', { key: 3 }, i !== undefined ? '#' + statuses[i].number : seen ? '识别' : '未登记')],
        () => {
          if (editing && port.displayOnly) return
          if (editing) setReplacement(x.end)
          else if (i !== undefined) select(i)
          else setInspector({ ...inspector, portId: port.id })
        }, { key: port.id, title: x.label + ' · ' + hint, 'aria-label': x.label + ' · ' + hint,
          disabled: busy || disabled, 'aria-pressed': chosen, 'data-mark': port.id === inspector.portId ? 'located' : seen ? 'seen' : recorded ? 'recorded' : undefined })
      }
      return h(React.Fragment, null,
        h('div', { className: 'ts-row' }, h('b', null, device.name),
          banks.length > 1 && h('div', { className: 'ts-seg' }, banks.map((b, i) => btn(b.name ? b.name + ' 控' : '其他',
            () => inspect(device, b.name, !!editing), { key: i, 'aria-pressed': bank === b }))),
          h('small', { className: 'ts-fill' }, active && '#' + active.number + ' · ' + active.left.label + ' → ' + active.right.label),
          onEditDevice && !editing && btn('编辑设备', () => onEditDevice(device), { className: 'ts-ghost' }),
          onDeleteDevice && !editing && btn('删除设备', () => onDeleteDevice(device), { className: 'ts-ghost ts-danger', 'aria-label': '删除设备 ' + device.name }),
          active && btn('返回接线', () => select(focus), { className: 'ts-ghost' }), close),
        groups.reduce((n, group) => n + group.ports.length, 0) > 12 && h('div', { className: 'ts-search' },
          h('input', { type: 'search', value: inspector.search || '', 'aria-label': '搜索当前面板端口', placeholder: '搜索当前面板端口、网卡名或 Link 状态',
            onChange: e => setInspector({ ...inspector, search: e.target.value, portId: undefined }) })),
        located && h('div', { className: 'ts-row' }, h('b', null, located.label),
          h('small', null, portObservationText(device, located.port)),
          located.collectedAt && h('small', null, '最近成功采集 · ' + new Date(located.collectedAt).toLocaleString('zh-CN', { hour12: false }))),
        search && !filtered.length && h('small', null, '当前面板没有匹配的端口'),
        h('div', { className: 'ts-slots' }, filtered.map(({ ports, ...group }, i) => {
          const empty = group.observed ? '未采到端口' : '未配置卡件'
          return h('div', { key: i, 'data-empty': !ports.length, 'data-bank': !!bank },
            h('div', { className: 'ts-row' }, h('b', null, group.label),
              h('small', null, [group.type, !ports.length && empty].filter(Boolean).join(' · '))),
            h('div', { className: 'ts-ports' }, ports.map(portButton)))
        })),
        editing && h('div', { className: 'ts-row' },
          h('span', { className: 'ts-fill' }, to ? '拟改接到 ' + to.label : peerTaken ? '识别到的端口已占用，请先在编辑接线中核对。' : '请选择未占用的物理口'),
          btn('取消', () => select(focus)), btn('应用到草稿', () => onRewire(focus, active.left.end, to.end), {
            disabled: busy || !free, className: 'mt-primary' })))
    }
    const showChanges = view === 'changes' && changes.length
    return h('section', { className: 'ts-page', 'aria-label': '组网总览' }, tools,
      h('div', { className: 'ts-scroll', ref: canvas },
        showChanges ? h('div', { className: 'ts-change' }, changes.map((row, i) => {
          const device = devices.find(d => d.id === row.deviceId)
          const n = index.get(socketKey(row))
          return btn(device.name + ' · ' + row.name + '　' + row.field + '　' + row.before + ' → ' + row.after,
            () => { setView('map'); n === undefined ? inspect(device) : select(n) }, { key: i })
        })) : view === 'list' ? h(React.Fragment, null,
          h('div', { className: 'ts-search' }, h('input', { type: 'search', placeholder: '搜索线号、设备、槽位或端口', 'aria-label': '搜索接线', value: query, onChange: e => setQuery(e.target.value) }),
            h('small', null, shown.length + ' 条接线')), table(shown))
          : h('div', { className: 'ts-canvas' },
            h(MapView, { devices, links, statuses, focus, filter, onSelect: select, onEditDevice, onDevice: (device, owner, portId) => { reset(); inspect(device, owner, false, null, portId) }, busy }))),
      view !== 'list' && !showChanges && h('div', { ref: dock, className: 'ts-dock', 'aria-label': '当前选择' },
        detail ? slots(detail) : active ? line(active) : summary))
  }
}
