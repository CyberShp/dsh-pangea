import { manualDeviceImage } from './manual-devices.js'
import { socketKey } from './manual-wiring.js'

// The two sides of a switch are independent segments. The MAC table does
// not establish which ingress and egress ports forward to one another.
export function discoveryLanes(devices, rows) {
  const byId = new Map(devices.map(d => [d.id, d]))
  const switches = new Map(devices.filter(d => d.kind === 'switch')
    .map(device => [device.id, { device, hosts: [], arrays: [], unknown: [] }]))
  const direct = [], pending = []
  for (const row of rows) {
    const sw = switches.get(row.a.deviceId)
    const peer = byId.get(row.b?.deviceId)
    if (sw) {
      if (!peer) sw.unknown.push(row)
      else if (peer.kind === 'array') sw.arrays.push(row)
      else sw.hosts.push(row)
    } else if (peer) direct.push(row)
    else pending.push(row)
  }
  return { direct, pending, switches: [...switches.values()] }
}

export function createDiscoveryGraph(React) {
  const h = React.createElement
  return function DiscoveryGraph({ devices, rows, busy, log, display, rowLabel, name, toggle, selected, empty }) {
    const [focus, setFocus] = React.useState('')
    const lane = discoveryLanes(devices, rows)
    const hosts = devices.filter(d => d.kind === 'host')
    const arrays = devices.filter(d => d.kind === 'array')
    const sockets = React.useMemo(() => {
      const ports = new Map()
      for (const d of devices) for (const p of d.ports) {
        ports.set(socketKey({ deviceId: d.id, portId: p.id }), { d, p })
      }
      return ports
    }, [devices])
    const event = log?.active && log.events.at(-1)
    const live = event?.socket
    const highlighted = rows.find(r => socketKey(r.a) === live) || rows.find(r => socketKey(r.a) === focus)
      || rows.find(r => r.status === 'conflict') || rows[0]
    const current = React.useRef(null)
    const panel = React.useRef(null)
    React.useLayoutEffect(() => {
      if (!busy && panel.current) panel.current.scrollTop = 0
    }, [busy])
    React.useLayoutEffect(() => {
      if (live && current.current?.scrollIntoView) current.current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }, [live])
    function deviceTitle(list, label) {
      const d = list[0]
      const scanning = list.some(item => item.id === log?.deviceId) && log?.active && !log.phase
      const failed = list.some(item => (item.hostDiscovery || item.switchDiscovery || item.discovery)?.failedAt)
      return h('div', { className: 'dg-box', 'data-active': !!scanning, 'data-error': failed,
        title: list.map(item => item.name).join('、') + (failed ? ' · 采集失败' : '') },
        list.length === 1 && manualDeviceImage(h, d),
        h('strong', null, list.length === 1 ? d.name : list.length + ' 台' + label),
        h('small', null, failed ? '采集失败' : scanning ? '采集中' : label))
    }
    function pin(ref, left) {
      if (!ref) return h('span', { className: 'dg-unknown' }, '？')
      const { d, p } = sockets.get(socketKey(ref))
      const separate = d.kind === 'host' && hosts.length > 1 || d.kind === 'array' && arrays.length > 1
      const ctrl = p.observed?.slotPort?.match(/^([A-Z])\d+-\d+$/)?.[1]
      const label = p.hostObserved?.name || p.name
      return h('span', { className: 'dg-pin', 'data-side': left ? 'left' : 'right',
        'data-kind': d.kind, title: name(ref) },
        h('span', null, separate && h('small', null, d.name),
          h('b', null, ctrl && !label.startsWith(ctrl + '.') && h('i', null, ctrl + '控'), label)))
    }
    function cable(row, kind) {
      const key = socketKey(row.a)
      const state = display(row)
      const active = live === key
      const chosen = selected.has(key)
      const inspecting = row === highlighted
      const reverse = kind === 'hosts' || kind === 'unknown'
      const [start, end] = reverse ? [row.b, row.a] : [row.a, row.b]
      const text = rowLabel(row)
      const caption = kind === 'direct' ? state === 'candidate' || state === 'conflict' || row.directInferred ? text : '直连'
        : kind === 'pending' ? active ? '探测中' : text : state === 'conflict' ? '冲突' : ''
      const alt = name(start) + ' ↔ ' + name(end) + ' · ' + text
      return h('button', { key, className: 'dg-link dg-' + kind, type: 'button', title: alt,
        'data-socket': key, 'data-state': state, 'aria-label': alt, 'aria-pressed': inspecting,
        'data-active': active, 'data-chosen': chosen, ref: active ? current : undefined, onClick: () => setFocus(key) },
        pin(start, true),
        h('span', { className: 'dg-span' }, h('span', { className: 'dg-line' }),
          (caption || chosen) && h('span', { className: 'dg-caption' }, chosen ? '✓ ' : '', caption)),
        pin(end, false))
    }
    function bank({ device, hosts, arrays, unknown }) {
      return h('div', { className: 'dg-bank', key: device.id },
        deviceTitle([device], '交换机'),
        h('div', { className: 'dg-legs' },
          h('div', null, hosts.map(row => cable(row, 'hosts')), unknown.map(row => cable(row, 'unknown'))),
          h('div', null, arrays.map(row => cable(row, 'arrays')))),
        !hosts.length && !unknown.length && !arrays.length && h('small', { className: 'dg-none' }, '未定位交换机口'))
    }
    function inspector(row) {
      const selectable = row.b && ['matched', 'candidate'].includes(row.status)
      const key = socketKey(row.a)
      return h('div', { className: 'sp-inspect', 'data-state': display(row) },
        h('div', null,
          h('strong', null, name(row.a), ' ↔ ', name(row.b)), h('em', null, live === key ? '探测中' : rowLabel(row)),
          h('small', null, live === key ? event.message : row.evidence + ' · ' + row.reason)),
        selectable && h('label', null, h('input', { type: 'checkbox', disabled: busy, checked: selected.has(key),
          'aria-label': name(row.a) + ' 接至 ' + name(row.b), onChange: () => toggle(row) }), '选入草稿'))
    }
    const hubs = lane.switches.filter(s => s.hosts.length || s.arrays.length || s.unknown.length)
    return h(React.Fragment, null,
      h('div', { className: 'sp-graph', ref: panel, role: 'group', 'aria-label': '自动发现接线图' },
        !rows.length ? h('div', { className: 'sp-empty' }, empty) :
        h('div', { className: 'dg-canvas' },
          h('header', null, deviceTitle(hosts, '主机'),
            h('div', { className: 'dg-legend' }, h('span', null, '已识别'), h('span', null, '候选'), h('span', null, '未定位')),
            deviceTitle(arrays, '阵列')),
          lane.direct.map(row => cable(row, 'direct')),
          (hubs.length || !lane.pending.length ? hubs : lane.switches).map(bank),
          lane.pending.map(row => cable(row, 'pending')))),
      highlighted && inspector(highlighted))
  }
}
