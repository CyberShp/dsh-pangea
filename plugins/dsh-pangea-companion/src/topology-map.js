import { endpointIndex, wireLabels } from './topology-evidence.js'
import { manualDeviceImage } from './manual-devices.js'
import { fullPortName, slotBanks } from './manual-slots.js'
import { arrayDisplayDevice } from './dorado-discovery.js'
import { portStatusText } from './dorado-editor.js'
import { pendingPortLabels, socketKey, wireNumber } from './manual-wiring.js'
import { deskIcon } from './verification-workspace-ui.js'

const emptyStates = []
const lights = { up: 'Link Up', down: 'Link Down', unknown: 'Link 未知' }
const kindLabel = { host: '主机', switch: '交换机', array: '阵列' }

// Share one projection between the overview and the slot inspector. H/L
// positions have no implicit controller. Use only unambiguous observations,
// and keep unidentified cards and custom ports in a single separate bank.
export function inspectionBanks(device) {
  const banks = slotBanks(arrayDisplayDevice(device))
  if (device.kind !== 'array') return banks
  const controllers = new Map()
  function add(name, card) {
    if (!controllers.has(name)) controllers.set(name, [])
    controllers.get(name).push(card)
  }
  const loose = []
  for (const bank of banks) for (const card of bank.cards) {
    if (!card.name) {
      loose.push(...card.ports)
      continue
    }
    const owners = new Set([bank.name, card.observed?.controller,
      ...card.ports.map(port => port.observed?.slotPort?.match(/^([A-D])\d+-\d+$/)?.[1])].filter(Boolean))
    add(owners.size === 1 ? [...owners][0] : '', card)
  }
  if (!banks.length) loose.push(...device.ports)
  const extras = new Map()
  for (const port of loose) {
    const match = /^([A-Z])\.(10GE|GE)\.P\d+$/i.exec(port.name)
    const name = match ? match[1].toUpperCase() : ''
    const label = match ? '板载 ' + match[2].toUpperCase() : '未分槽'
    const key = name + ':' + label
    if (!extras.has(key)) {
      const card = { name: '', label, type: '', ports: [] }
      extras.set(key, card)
      add(name, card)
    }
    extras.get(key).ports.push(port)
  }
  return [...controllers].sort(([a], [b]) => !a ? 1 : !b ? -1 : a.localeCompare(b))
    .map(([name, cards]) => ({ name, cards }))
}

function socketName({ device, port, slot }) {
  if (device.kind !== 'array') return port.hostObserved?.name || port.name
  if (slot && /^P\d+$/i.test(port.name)) return slot + '.' + port.name
  return fullPortName(port.name, slot)
}

// Keep labels at their cable anchors, including on densely populated switches.
function plugWidth(groups) {
  const count = groups.reduce((n, group) => n + group.lines.length, 0)
  return count > 3 ? 47 : count > 2 ? 82 : 89
}

function shelf(device, sockets) {
  const groups = device.kind === 'array' ? inspectionBanks(device) : []
  if (!groups.length) groups.push({ name: '', cards: [{ name: '', ports: device.ports }] })
  const banks = groups.map(({ name, cards }) => {
    const slots = cards.filter(card => card.name)
    const bank = { controller: name, slots: slots.length, cards: slots.filter(s => s.observed || s.ports.length).length,
      ports: 0, top: [], bottom: [], loose: [] }
    for (const card of cards) for (const port of card.ports) {
      bank.ports++
      const key = socketKey({ deviceId: device.id, portId: port.id })
      // A layout position belongs to the panel only, never the wire index.
      const item = port.displayOnly
        ? { device, port, slot: card.name, key, label: device.name + ' · ' + port.name, link: 'unknown' }
        : Object.assign(sockets.get(key), { bank, key })
      bank.loose.push(item)
    }
    return bank
  })
  return { device, banks }
}

// Preserve the saved line index even when the UI groups endpoints by controller
// or the wire was originally entered in the opposite direction.
export function topologyRows(devices, links, statuses = []) {
  let tiers = ['host', 'switch', 'array'].map(kind => devices.filter(d => d.kind === kind)).filter(row => row.length)
  if (tiers.length === 1 && devices.length > 1) {
    const split = Math.ceil(devices.length / 2)
    tiers = [devices.slice(0, split), devices.slice(split)]
  }
  const sockets = endpointIndex(devices)
  const rows = tiers.map(tier => tier.map(device => shelf(device, sockets)))
  let order = 0
  rows.forEach((row, rank) => row.forEach(unit => unit.banks.forEach(b => Object.assign(b, { rank, order: order++, column: (row.indexOf(unit) + .5) / row.length }))))
  const bundles = new Map()
  const missing = []
  links.forEach(({ a, b }, index) => {
    let left = sockets.get(socketKey(a)), right = sockets.get(socketKey(b))
    if (!left || !right) {
      missing.push(index)
      const found = left || right
      if (found) found.missingPeer = true
      return
    }
    left.wired = right.wired = true
    if (left.bank.order > right.bank.order) [left, right] = [right, left]
    const from = left.bank, to = right.bank
    const key = from.order + ':' + to.order
    if (!bundles.has(key)) {
      const across = to.rank - from.rank
      const bundle = { across, lines: [], from: from.order, to: to.order }
      // Same-tier wires turn in the space above or below that row.
      from[across || !from.rank ? 'bottom' : 'top'].push(bundle)
      to[!across && !from.rank ? 'bottom' : 'top'].push(bundle)
      bundles.set(key, bundle)
    }
    bundles.get(key).lines.push({ left, right, index })
  })
  // Observations add a second route for the SAME line number. Never add
  // them to links, count them as a cable, or steal a socket from another wire.
  const overlays = []
  for (const item of statuses) {
    if (!item.actual || !item.left || socketKey(item.actual.end) === socketKey(item.right.end)) continue
    const anchor = sockets.get(socketKey(item.left.end))
    const seen = sockets.get(socketKey(item.actual.end))
    if (!anchor?.bank || !seen?.bank || anchor.bank === seen.bank) continue
    const [left, right] = anchor.bank.order < seen.bank.order ? [anchor, seen] : [seen, anchor]
    const across = right.bank.rank - left.bank.rank
    const overlay = { across, from: left.bank.order, to: right.bank.order,
      lines: [{ left, right, index: item.index, observed: true }] }
    overlays.push(overlay)
    if (!seen.wired && !seen.anchored) {
      seen.anchored = true
      const onTop = across ? seen === right : !!seen.bank.rank
      seen.bank[onTop ? 'top' : 'bottom'].push(overlay)
    }
  }
  const width = groups => groups.reduce((sum, group) => sum + group.lines.length * plugWidth(groups), 0)
  const position = group => {
    const { left, right } = group.lines[0]
    if (group.across > 1) return left.bank.column + right.bank.column <= 1 ? -1 : Infinity
    return group.from + group.to
  }
  for (const row of rows) for (const { banks } of row) for (const bank of banks) {
    bank.loose = bank.loose.filter(x => !x.wired && !x.anchored).map(({ key, port, link, label, missingPeer, slot }) =>
      ({ key, port, link, label, missingPeer, slot }))
    for (const side of [bank.top, bank.bottom]) side.sort((a, b) => position(a) - position(b))
    bank.min = Math.max(126, width(bank.top) + 2, width(bank.bottom) + 2)
  }
  const direct = [...bundles.values(), ...overlays].filter(g => g.across > 1)
    .reduce((n, g) => n + g.lines.length, 0)
  return { rows, bundles: [...bundles.values()], missing, overlays, direct }
}

// The same physical socket is the hit target and cable anchor. Leave the
// intermediate row clear when direct and switched connections coexist.
export function topologyPath(a, b, across, width, lane = 0, offset = 0, track, adjust = 0) {
  const p = (x, y) => x + ' ' + y
  const start = 'M' + p(a.x, a.y)
  const end = p(b.x, b.y)
  if (!across) {
    const lift = (a.top ? -1 : 1) * (33 + lane % 4 * 5)
    return { path: start + ' C' + p(a.x, a.y + lift) + ' ' + p(b.x, b.y + lift) + ' ' + end,
      tags: [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + lift * .75 }] }
  }
  if (across > 1) {
    const gap = 7 + lane * 13
    const x = track ?? (a.x + b.x < width ? gap : width - gap)
    return { path: start + ' C' + p(a.x, a.y + 33) + ' ' + p(x, a.y + 18) + ' ' + p(x, a.y + 52) +
      ' L' + p(x, b.y - 52) + ' C' + p(x, b.y - 18) + ' ' + p(b.x, b.y - 33) + ' ' + end,
      tags: [{ x, y: (a.y + b.y) / 2 }, ...[.3, .7, .4, .6].map(t => ({ x, y: a.y + (b.y - a.y) * t }))] }
  }
  // Bundle the strands without letting adjacent sockets cross.
  // Bias the bend on long diagonals so the lines stay visually separate.
  const x = a.x - offset * 8, u = b.x - offset * 8
  const y = a.y + 10, v = b.y - 10
  const h = (v - y) * .52
  // Stagger long diagonals by direction, then by strand. This keeps the
  // center of a fan-out from collapsing into a single clickable crossing.
  const bend = Math.max(-1, Math.min(1, (x - u) / (width * .32)))
  const shift = h * Math.max(-.85, Math.min(.85, bend * (.48 + Math.max(-.19, Math.min(.19, offset * .38))) + adjust))
  const path = start + ' C' + p(a.x, a.y + 6) + ' ' + p(x, y - 5) + ' ' + p(x, y) +
    ' C' + p(x, y + h + shift) + ' ' + p(u, v - h + shift) + ' ' + p(u, v) +
    ' C' + p(u, v + 5) + ' ' + p(b.x, b.y - 6) + ' ' + end
  // Evaluate the same cubic at both ends for a label that sits on the wire.
  const tags = [.5, .17, .83].map(t => {
    const ease = t * t * (3 - 2 * t)
    return { x: x + (u - x) * ease, y: y + (v - y) * ease + 3 * t * (1 - t) * (h * (1 - 2 * t) + shift) }
  })
  return { path, tags }
}

function measureScene(node, model) {
  const bounds = node.getBoundingClientRect()
  if (!bounds.width) return []
  const scale = node.offsetWidth / bounds.width || 1
  const points = new Map()
  for (const anchor of node.querySelectorAll('.tm-plug[data-tm-port]')) {
    const box = anchor.getBoundingClientRect()
    const top = anchor.closest('.tm-top') !== null
    points.set(anchor.dataset.tmPort, {
      x: (box.left + box.width / 2 - bounds.left) * scale,
      y: ((top ? box.top : box.bottom) - bounds.top) * scale, top,
    })
  }
  const width = bounds.width * scale
  const routes = [...model.bundles, ...model.overlays].flatMap((bundle, lane) =>
    bundle.lines.flatMap(({ left, right, index, observed }, j) => {
      const a = points.get(left.key), b = points.get(right.key)
      if (!a || !b) return []
      const label = left.label + ' ↔ ' + right.label
      return [{ a, b, index, observed, label, lane, across: bundle.across, array: right.device.kind === 'array',
        id: index + (observed ? '-observed' : ''), offset: j - (bundle.lines.length - 1) / 2 }]
    }))
  // Allocate independent tracks in the actual gaps beside the middle tier.
  // A bundle-local index repeats as soon as another host has a direct link.
  const skips = routes.filter(r => r.across > 1)
  if (skips.length) {
    const switches = [...node.querySelectorAll('.tm-switch .tm-unit')].map(el => el.getBoundingClientRect())
    const byX = x => (x - bounds.left) * scale
    const left = Math.min(width / 2, ...switches.map(box => byX(box.left)))
    const right = Math.max(width / 2, ...switches.map(box => byX(box.right)))
    skips.sort((p, q) => p.a.x + p.b.x - q.a.x - q.b.x)
    const n = Math.ceil(skips.length / 2)
    const split = skips.length % 2 && skips[n - 1].a.x + skips[n - 1].b.x > width ? n - 1 : n
    skips.forEach((route, i) => {
      const count = i < split ? split : skips.length - split
      const space = i < split ? left : width - right
      const inset = Math.min(38, Math.max(8, (space - (count - 1) * 14) / 2))
      const step = (space - 2 * inset) / Math.max(1, count - 1)
      const start = count === 1 ? space / 2 : inset
      route.track = i < split ? start + step * i : right + start + step * (i - split)
    })
  }
  // Place short links first. When a diagonal would cross a previous
  // selection point, move its bend within the gap, never its anchors.
  const placed = []
  const check = routes.length > 16 && routes.length <= 256 && typeof Path2D === 'function'
    ? node.ownerDocument.createElement('canvas').getContext('2d') : null
  const length = r => Math.abs(r.a.x - r.b.x)
  if (routes.length > 16) routes.sort((a, b) => length(a) - length(b))
  return routes.map(({ a, b, across, offset, track, array, ...line }) => {
    const draw = adjust => topologyPath(a, b, across, width, line.lane, offset, track, adjust)
    let route = draw(0)
    if (across === 1 && check) {
      const path = node.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path')
      const lo = Math.min(a.x, b.x) - 10, hi = Math.max(a.x, b.x) + 10
      const near = placed.filter(p => p.hi >= lo && p.lo <= hi && p.mid.y >= a.y && p.mid.y <= b.y)
      let best = Infinity
      for (const adjust of [0, .15, -.15, .32, -.32, .55, -.55, .8, -.8, 1.2, -1.2]) {
        const shape = draw(adjust)
        path.setAttribute('d', shape.path)
        const mid = path.getPointAtLength(path.getTotalLength() / 2)
        const stroke = new Path2D(shape.path)
        const collides = p => check.isPointInStroke(p.stroke, mid.x, mid.y) || check.isPointInStroke(stroke, p.mid.x, p.mid.y)
        check.lineWidth = 10
        let collisions = near.filter(collides).length
        if (collisions) {
          check.lineWidth = 6
          collisions += near.filter(collides).length * 10
        }
        if (collisions < best) {
          best = collisions
          route = shape
          route.tags[0] = { x: mid.x, y: mid.y }
        }
        if (!best) break
      }
      placed.push({ lo, hi, stroke: new Path2D(route.path), mid: route.tags[0] })
    }
    if (array && across === 1) [route.tags[1], route.tags[2]] = [route.tags[2], route.tags[1]]
    if (across > 1 && line.observed) route.tags.unshift({ x: track, y: a.y + .68 * (b.y - a.y) })
    return { ...line, ...route }
  })
}

function severity(state) {
  return { down: 5, conflict: 4, diff: 3, wait: 2, manual: 1, ok: 0 }[state]
}

function badges(lines) {
  const out = []
  const dense = lines.length > 16
  for (const item of lines) {
    if (item.dim) continue
    const half = item.observed || item.state === 'diff' || item.state === 'down' ? 35 : 20
    for (const { x, y } of item.tags) {
      // Leave another cable's selection point clear, even if it has no
      // space for its own badge. Its number is also shown at both ends.
      if (dense && lines.some(other => item.index !== other.index && !other.dim &&
          Math.abs(other.tags[0].x - x) < half + 5 && Math.abs(other.tags[0].y - y) < 15)) continue
      if (out.some(other => Math.abs(other.x - x) < half + other.half + 4 && Math.abs(other.y - y) < 24)) continue
      out.push({ ...item, x, y, half })
      break
    }
  }
  return out
}

export function createTopologyMap(React) {
  const h = React.createElement
  return function TopologyMap({ devices, links, statuses = emptyStates, focus = -1, filter = '', visible, onSelect, onDevice, onEditDevice, busy }) {
    const scene = React.useRef(null)
    const [geometry, setGeometry] = React.useState([])
    const [hover, setHover] = React.useState(-1)
    const [expanded, setExpanded] = React.useState(false)
    const [zoom, setZoom] = React.useState(null)
    const [fit, setFit] = React.useState(1)
    const scale = zoom ?? fit
    const model = React.useMemo(() => topologyRows(devices, links, statuses), [devices, links, statuses])
    React.useLayoutEffect(() => {
      const node = scene.current
      if (!node) return
      const viewport = node.parentElement
      const measure = () => {
        if (!node.offsetWidth && !node.getBoundingClientRect().width) return
        if (viewport.clientWidth && node.offsetWidth) {
          const ratio = Math.min(1, viewport.clientWidth / node.offsetWidth, viewport.clientHeight / node.offsetHeight)
          setFit(Math.max(.25, Math.floor(ratio * 100) / 100))
        }
        setGeometry(measureScene(node, model))
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      observer.observe(viewport)
      for (const row of node.querySelectorAll('.tm-row,.tm-bank')) observer.observe(row)
      return () => observer.disconnect()
    }, [model, scale, expanded])
    const tone = i => statuses[i]?.state || 'wait'
    const number = i => '#' + (statuses[i]?.number || wireNumber(i))
    const active = !busy && links[hover] && (!visible || visible.has(hover)) ? hover : links[focus] ? focus : -1
    const dim = i => visible ? !visible.has(i) : !!filter && tone(i) !== filter
    const caption = (i, label) => [number(i), label, statuses[i]?.label || wireLabels[tone(i)]].join(' · ')
    const events = i => busy ? {} : {
      onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(-1),
      onClick: () => onSelect(i),
    }
    const cables = geometry.map(line => ({ ...line, state: tone(line.index), dim: dim(line.index) }))
    const priority = line => line.dim ? -1 : line.index === active ? 10 : severity(line.state)
    const sorted = [...cables].sort((a, b) => priority(b) - priority(a))
    function layer() {
      const order = [...sorted].reverse()
      return h('svg', { className: 'tm-cables', 'aria-hidden': true },
        !busy && order.map(({ id, index, dim, path, label }) => !dim && h('path', {
          key: 'zone' + id, d: path, className: 'tm-zone', ...events(index),
        }, h('title', null, caption(index, label)))),
        order.map(({ id, index, label, path, state, observed, dim }) => h('g', {
          key: id, 'data-state': observed ? 'seen' : state,
          className: dim ? 'tm-fade' : index === active ? 'tm-highlight' : '',
        }, h('path', { d: path, className: 'tm-halo' }), h('path', { d: path, className: 'tm-thread' }),
        !busy && !dim && h('path', {
          'data-tm-wire': index, 'data-observed': !!observed, d: path, className: 'tm-hit', ...events(index),
        }, h('title', null, caption(index, label) + (observed ? ' · 实测' : ''))))))
    }
    function connectors(bank, side) {
      if (!bank[side].length) return null
      const width = plugWidth(bank[side])
      return h('div', { className: 'tm-bank tm-' + side, 'data-dense': width < 50 }, bank[side].map(bundle =>
        h('span', { key: bundle.lines[0].index + (bundle.lines[0].observed ? '-observed' : ''), className: 'tm-set', style: { flexGrow: bundle.lines.length } },
          bundle.lines.map(({ index, left, right, observed }) => {
            const item = left.bank === bank ? left : right
            const { key, link, port, device } = item
            const state = portStatusText(device, port)
            const label = (observed ? '实测对端 · ' : '') + caption(index, left.label + ' ↔ ' + right.label) + ' · 本端 ' + (link === 'unknown' ? state : lights[link])
            return h('button', {
              key, type: 'button', className: 'tm-plug', 'data-tm-port': key, 'data-state': observed ? 'seen' : tone(index), 'data-muted': dim(index),
              'aria-label': label, title: label, disabled: busy, 'aria-pressed': index === active,
              ...events(index), onFocus: () => setHover(index), onBlur: () => setHover(-1),
            }, h('i', { className: 'tm-jack', 'data-link': link }),
            h('b', null, socketName(item)), h('small', null, number(index), h('span', null, observed ? '实测' : state)))
          }))))
    }
    function unit({ device, banks }) {
      const array = device.kind === 'array'
      const pending = pendingPortLabels(device)
      function loosePorts(bank) {
        if (!bank.loose.length) return null
        return h('div', { className: 'tm-loose', hidden: !!links.length && !expanded }, bank.loose.map(({ key, port, link, label, missingPeer, slot }) => {
          const status = portStatusText(device, port)
          const detail = missingPeer ? '对端缺失' : '未登记'
          const title = [label, status, detail].join(' · ')
          return h('button', {
            key, type: 'button', 'data-tm-port': key, 'aria-label': title, title, disabled: busy,
            onClick: () => onDevice(device, bank.controller, port.id),
          }, h('i', { className: 'tm-jack', 'data-link': link }),
          h('span', null, socketName({ device, port, slot })), h('small', null, status + ' · ' + detail))
        }))
      }
      const failed = device.hostDiscovery?.failedAt || device.discovery?.failedAt || device.switchDiscovery?.failedAt
      const deviceButton = (controller, content, className = 'tm-face') => h('button', {
        type: 'button', className, disabled: busy, onClick: () => onDevice(device, controller),
        'aria-label': '查看' + device.name + (controller ? ' 的 ' + controller + ' 控' : '') + (array ? '槽位' : '端口'),
        title: device.name + (device.model && device.model !== 'auto' ? ' · ' + device.model : ''),
      }, content)
      return h('div', { className: 'tm-unit' + (array && banks.some(b => b.bottom.length) ? ' tm-reverse' : ''), key: device.id, 'data-tm-device': device.id,
        style: { flexGrow: banks.length, minWidth: banks.reduce((n, bank) => n + bank.min, 2) } },
        h('div', { className: 'tm-panels' }, banks.map(bank => {
          const ends = [...bank.top, ...bank.bottom].flatMap(g => g.lines)
          const chosen = ends.some(l => l.index === active)
          const faded = (visible || filter) && !ends.some(l => !dim(l.index))
          const title = array ? bank.controller ? '控制器' : banks.length > 1 ? '未分控' : '阵列接口' : device.name
          const sub = array && bank.slots ? bank.cards + ' 张接口卡 · ' + bank.slots + ' 个槽位' :
            [device.model && device.model !== 'auto' ? device.model : kindLabel[device.kind], bank.ports + ' 口'].join(' · ')
          return h('div', {
            key: bank.controller, 'data-tm-controller': bank.controller || undefined, style: { minWidth: bank.min },
            className: 'tm-node' + (chosen ? ' tm-picked' : faded ? ' tm-muted' : ''), 'data-state': chosen ? tone(active) : undefined,
          }, connectors(bank, 'top'),
          deviceButton(bank.controller, h(React.Fragment, null,
            array ? bank.controller && h('b', { className: 'tm-letter' }, bank.controller) : manualDeviceImage(h, device),
            h('span', { className: 'tm-name' }, h('strong', null, title),
              h('small', null, failed ? '采集失败 · 状态未知' : sub)),
            device.kind === 'switch' && h('em', null, '查看 ' + bank.ports + ' 口 ›'))),
          loosePorts(bank), connectors(bank, 'bottom'))
        })),
        !!pending.length && h('div', { className: 'tm-pending' }, '待定位 · ' + pending.join('、'),
          onEditDevice ? h('button', { type: 'button', disabled: busy, onClick: () => onEditDevice(device) }, '确认槽位')
            : ' · 请在设备管理中确认槽位'),
        array && deviceButton(undefined, h(React.Fragment, null, manualDeviceImage(h, device),
          h('strong', null, device.name), h('small', null, device.model),
          h('span', null, deskIcon(h, 'server', 14), '查看槽位')), 'tm-array'))
    }
    const key = (tone, text) => h('span', { 'data-state': tone }, h('i', null), text)
    const resize = (name, label, delta) => h('button', {
      type: 'button', 'aria-label': label, title: label, onClick: () => setZoom(delta ?
        Math.min(2, Math.max(.25, Math.round((scale + delta) * 100) / 100)) : null),
    }, deskIcon(h, name, 15), !delta && label)
    const reserve = model.direct ? Math.max(42, Math.ceil(model.direct / 2) * 15 + 12) : 0
    return h('div', { className: 'tm-map', 'data-testid': 'topology-map' },
      h('style', null, mapStyle),
      h('div', { className: 'tm-scroll' }, h('div', { className: 'tm-scene', ref: scene, style: { zoom: scale, '--tm-clear': reserve + 'px' } },
        layer(),
        model.rows.map((row, i) => h('div', { className: 'tm-row tm-' + row[0].device.kind, key: i }, row.map(unit))),
        badges(sorted).map(({ id, index, observed, state, label, x, y }) => h('button', {
          key: id, type: 'button', className: 'tm-number', style: { left: x, top: y },
          'data-state': observed ? 'seen' : state, 'aria-pressed': index === active,
          'aria-label': caption(index, label) + (observed ? ' 实测' : ''), title: caption(index, label), disabled: busy, ...events(index),
        }, number(index) + (observed ? ' 实测' : state === 'diff' && statuses[index]?.actual ? ' 登记' : state === 'down' ? ' Down' : ''))))),
      h('div', { className: 'tm-legend' },
        !devices.length ? '暂未选择设备' : !links.length ? '尚未接线' :
          h('div', { className: 'tm-key' }, key('ok', '已核对'), key('diff', '异常接线'),
            key('seen', '实测对端'), key('wait', '待核对'), key('manual', '手动登记')),
        !!model.missing.length && h('span', { role: 'alert' }, model.missing.length + ' 条接线缺少端口，请查看线表'),
        h('div', { className: 'tm-zoom' },
          !!links.length && model.rows.some(row => row.some(unit => unit.banks.some(b => b.loose.length))) &&
            h('button', { type: 'button', 'aria-pressed': expanded, onClick: () => setExpanded(!expanded) },
              expanded ? '收起未登记口' : '未登记口'),
          resize('minus', '缩小', -.1),
          h('button', { type: 'button', onClick: () => setZoom(1), title: '还原至 100%' }, Math.round(scale * 100) + '%'),
          resize('add', '放大', .1), resize('fit', '适应画布', 0))))
  }
}

const mapStyle = `
  .tm-map { --tm-card:#fff; --tm-canvas:var(--paper,#f3f6fa); --tm-edge:#cedae3; --tm-ink:#1b3141;
    --tm-sub:#576c7b; --tm-wire:#879bab; --tm-accent:var(--teal,var(--pangea-blue,#0868ee)); --tm-active:var(--pangea-blue-soft,#e9f2ff);
    color:var(--tm-ink); display:flex; flex:1; flex-direction:column; min-width:0; container:topo-map / inline-size }
  .tm-map [data-state=down] { --tm-wire:#c33842 }
  .tm-map [data-state=seen] { --tm-wire:#0868ee }
  .tm-map [data-state=diff], .tm-map [data-state=conflict] { --tm-wire:#c33842 }
  .tm-map [data-state=wait] { --tm-wire:#b6740a }
  .tm-map [data-state=manual] { --tm-wire:#758599 }
  .tm-map [data-state=ok] { --tm-wire:#128153 }
  .tm-map .tm-scroll { overflow:auto; flex:1; min-height:0; container:tm-viewport / size; background-color:#f8fafd; scrollbar-width:thin; background-image:radial-gradient(#93aebe40 .8px,transparent .8px); background-size:14px 14px }
  .tm-map .tm-scene { box-sizing:border-box; width:100cqw; min-height:100cqh; min-width:min-content; margin:auto;
    padding:clamp(12px,3cqh,25px) clamp(12px,1.9cqw,25px); position:relative; isolation:isolate; display:flex; flex-direction:column; justify-content:space-evenly }
  .tm-map .tm-row { display:flex; justify-content:center; gap:clamp(10px,1.8cqw,26px); position:relative; pointer-events:none; flex:none }
  .tm-map .tm-row + .tm-row { margin-top:clamp(52px,calc(26cqh - 72px),116px) }
  .tm-map .tm-row.tm-switch { gap:clamp(18px,4cqw,74px); padding-inline:var(--tm-clear) }
  .tm-map .tm-unit { box-sizing:border-box; flex:1 1 0; display:flex; flex-direction:column; border-radius:12px; background:var(--tm-card);
    border:1px solid var(--tm-edge); box-shadow:0 2px 4px #1939450a,0 8px 18px #19394505; pointer-events:auto }
  .tm-map .tm-host .tm-unit { max-width:480px }
  .tm-map .tm-switch .tm-unit { max-width:39% }
  .tm-map .tm-panels { display:flex; flex:1 }
  .tm-map .tm-node { position:relative; flex:1 1 0; display:flex; flex-direction:column; border-radius:10px; transition:box-shadow .2s,opacity .2s }
  .tm-map .tm-node+.tm-node:after { content:''; position:absolute; left:0; top:10px; bottom:10px; border-left:1px solid var(--tm-edge) }
  .tm-map .tm-node.tm-picked { z-index:1 }
  .tm-map .tm-node.tm-muted:not(:hover,:focus-within) { opacity:.52 }
  .tm-map .tm-scene button { cursor:pointer; appearance:none; display:flex; align-items:center; justify-content:center; text-align:left;
    margin:0; border:0; background:transparent; color:var(--tm-ink); min-height:0; min-width:0; box-shadow:none; padding:0; border-radius:7px }
  .tm-map .tm-scene button:disabled { opacity:1; cursor:default }
  .tm-map .tm-scene button:hover:enabled { color:var(--tm-accent); background:var(--tm-active) }
  .tm-map .tm-scene button.tm-face { flex:1; width:100%; padding:8px 6px; gap:9px; min-height:57px; flex-wrap:nowrap }
  .tm-map .tm-scene button.tm-face em { font:500 12px/1.35 var(--pangea-font, sans-serif); color:var(--tm-accent); white-space:nowrap }
  .tm-map .tm-array .tm-node button.tm-face { min-height:36px; padding:5px; border-top:1px solid var(--tm-edge); border-radius:0 }
  .tm-map .tm-array .tm-node .tm-name { display:flex; align-items:center; gap:8px }
  .tm-map .tm-scene .mt-device-image { flex:none; width:clamp(43px,7cqw,82px); height:32px; object-fit:contain }
  .tm-map .tm-scene .tm-letter { display:grid; place-items:center; width:26px; height:26px; border:1px solid var(--tm-edge);
    border-radius:6px; font-size:14px; background:var(--tm-canvas) }
  .tm-map .tm-scene .tm-name { min-width:0; max-width:100% }
  .tm-map .tm-scene :is(strong,small) { display:block; line-height:1.45; white-space:nowrap; text-overflow:ellipsis; overflow:hidden }
  .tm-map .tm-scene strong { font-weight:600; font-size:14px }
  .tm-map .tm-scene small { color:var(--tm-sub); font-size:11.5px; margin-top:2px }
  .tm-map .tm-scene button.tm-array { width:100%; padding:11px 15px; display:flex; gap:12px; border-top:1px solid var(--tm-edge); border-radius:0 0 11px 11px }
  .tm-map .tm-reverse button.tm-array { order:-1; border-top:0; border-bottom:1px solid var(--tm-edge) }
  .tm-map button.tm-array span { display:flex; gap:5px; align-items:center; flex-shrink:0; margin-left:auto; font-size:12px; color:var(--tm-accent) }
  .tm-map button.tm-array .mt-device-image { height:35px; width:100px }
  .tm-map .tm-bank { display:flex; align-items:stretch; justify-content:space-evenly }
  .tm-map .tm-bank.tm-bottom { border-top:1px solid var(--tm-edge) }
  .tm-map .tm-bank.tm-top { border-bottom:1px solid var(--tm-edge) }
  .tm-map .tm-loose[hidden] { display:none }
  .tm-map .tm-loose { display:grid; grid-template-columns:repeat(auto-fit,minmax(122px,1fr)); padding:4px 7px 7px;
    gap:4px; grid-auto-rows:minmax(50px,auto); max-height:176px; overflow:auto; scrollbar-width:thin; border-top:1px solid var(--tm-edge) }
  .tm-map .tm-loose button { display:grid; grid-template-columns:auto minmax(0,1fr); padding:4px 6px; gap:0 5px;
    justify-items:start; background:var(--tm-canvas); font-size:12px; overflow-wrap:anywhere }
  .tm-map .tm-loose small { grid-column:1/-1; font-size:11px }
  .tm-map .tm-pending { padding:5px 10px; color:#905318; background:#fff7e7; font-size:12px; overflow-wrap:anywhere }
  .tm-map .tm-pending button { display:inline-flex; margin-left:6px; color:var(--tm-accent); font-size:12px; text-decoration:underline }
  .tm-map .tm-reverse .tm-pending { order:-1 }
  .tm-map .tm-set { display:flex; flex-basis:0; min-width:0 }
  .tm-map .tm-scene button.tm-plug { box-sizing:border-box; flex:1; min-width:0; padding:5px 3px; position:relative; gap:1px;
    flex-direction:column; text-align:center; color:#344962; border-radius:0; min-height:46px }
  .tm-map .tm-plug b { font:600 12px/1.3 ui-monospace,monospace; max-width:100%; overflow-wrap:anywhere }
  .tm-map .tm-scene .tm-plug small { margin:0; font-size:10.5px; color:var(--tm-wire); max-width:100% }
  .tm-map .tm-scene button.tm-plug:is([aria-pressed=true],[data-state=down],[data-state=diff],[data-state=seen],[data-state=conflict]) {
    color:var(--tm-wire); background:color-mix(in srgb,var(--tm-wire) 8%,white) }
  .tm-map .tm-scene button.tm-plug[data-muted=true] { opacity:.48 }
  .tm-map .tm-set+.tm-set,.tm-map .tm-plug+.tm-plug { border-left:1px solid #e4ebf5 }
  .tm-map .tm-scene .tm-plug .tm-jack { position:absolute; left:50%; transform:translateX(-50%); z-index:1 }
  .tm-map .tm-top .tm-jack { top:-5px }
  .tm-map .tm-bottom .tm-jack { bottom:-5px }
  .tm-map .tm-scene .tm-bank .tm-plug b { white-space:normal; word-break:normal; overflow-wrap:anywhere }
  .tm-map .tm-scene .tm-plug small span:before { content:' · ' }
  .tm-map .tm-scene .tm-bank[data-dense=true] button.tm-plug { padding:6px 2px; justify-content:center; container:tm-plug / inline-size }
  .tm-map .tm-scene .tm-bank[data-dense=true] .tm-plug b { font-size:11px; text-wrap:balance; line-height:1.2 }
  .tm-map .tm-scene .tm-bank[data-dense=true] .tm-plug small { font-size:10px; line-height:1.25 }
  @container tm-plug (max-width:60px) {
    .tm-map .tm-scene .tm-bank .tm-plug small span { display:block }
    .tm-map .tm-scene .tm-plug small span:before { content:none }
  }
  .tm-map .tm-jack { position:relative; display:inline-block; width:14px; height:10px; box-sizing:border-box; border:1px solid #75818a; border-radius:2px;
    background:linear-gradient(#14252f 65%,#334550 65%); box-shadow:inset 0 0 0 1px #09121c }
  .tm-map .tm-jack:before { content:''; position:absolute; left:2px; right:2px; bottom:1px; height:2px;
    background:repeating-linear-gradient(90deg,#cfb376 0 1px,transparent 1px 2px) }
  .tm-map .tm-jack:after { content:''; position:absolute; right:1px; top:1px; width:3px; height:3px; border-radius:50%; background:#a1a9b0 }
  .tm-map .tm-jack[data-link=down]:after { height:3px; width:5px; border-radius:1px; background:#ef6464 }
  .tm-map .tm-jack[data-link=unknown]:after { background:none; border:1px solid #ccd4da }
  .tm-map .tm-jack[data-link=up]:after { background:#58e5aa; box-shadow:0 0 3px #62e7a8 }
  .tm-map .tm-plug[aria-pressed=true] .tm-jack { outline:2px solid var(--tm-wire); outline-offset:1px }
  .tm-map .tm-cables { display:block; position:absolute; inset:0; width:100%; height:100%; pointer-events:none }
  .tm-map .tm-cables path { fill:none; stroke-linecap:round; stroke-linejoin:round }
  .tm-map .tm-cables g { transition:opacity .2s }
  .tm-map .tm-fade { opacity:.15 }
  .tm-map .tm-halo { stroke:var(--tm-canvas); stroke-width:4.5 }
  .tm-map .tm-thread { stroke:var(--tm-wire); stroke-width:1.9 }
  .tm-map .tm-highlight .tm-thread { stroke-width:3 }
  .tm-map :is([data-state=down],[data-state=diff],[data-state=conflict]) .tm-thread { stroke-dasharray:9 5 }
  .tm-map [data-state=wait] .tm-thread { stroke-dasharray:4 5 }
  .tm-map [data-state=manual] .tm-thread { stroke-dasharray:2 4 }
  .tm-map :is(.tm-hit,.tm-zone) { stroke:transparent; stroke-width:3; cursor:pointer; pointer-events:stroke }
  .tm-map .tm-zone { stroke-width:11 }
  .tm-map .tm-scene button.tm-number { position:absolute; transform:translate(-50%,-50%); white-space:nowrap; z-index:2; border-radius:6px; padding:2px 6px; background:var(--tm-card);
    line-height:15px; color:var(--tm-wire); border:1px solid var(--tm-wire); font-size:11px; font-weight:650 }
  .tm-map .tm-scene button.tm-number:hover:enabled { color:var(--tm-wire); background:var(--tm-card); box-shadow:0 0 0 3px color-mix(in srgb,var(--tm-wire) 15%,transparent) }
  .tm-map .tm-scene button.tm-number[aria-pressed=true] { color:white; background:var(--tm-wire) }
  .tm-map .tm-legend,.tm-map .tm-key,.tm-map .tm-zoom,.tm-map .tm-key span { display:flex; align-items:center; flex-wrap:wrap; gap:10px }
  .tm-map .tm-legend { justify-content:space-between; font-size:12px; color:var(--tm-sub); border-top:1px solid var(--tm-edge); padding:8px 13px; flex:none }
  .tm-map .tm-key span { gap:5px }
  .tm-map .tm-key i { width:18px; border-top:2px dashed var(--tm-wire) }
  .tm-map .tm-key :is([data-state=ok],[data-state=seen]) i { border-top-style:solid }
  .tm-map .tm-legend [role=alert] { color:#a0461d }
  .tm-map .tm-zoom { gap:3px; margin-left:auto }
  .tm-map .tm-zoom button { display:flex; align-items:center; justify-content:center; gap:5px; color:#365577; border:none; padding:3px 6px; font-size:12px; min-height:26px }
  .tm-map .tm-zoom [aria-pressed=true] { background:var(--tm-active); color:var(--tm-accent) }
  @container tm-viewport (max-height:535px) {
    .tm-map .tm-scene { padding-block:10px }
    .tm-map .tm-scene button.tm-face { padding-block:4px; min-height:43px }
    .tm-map .tm-scene button.tm-array { padding-block:5px }
    .tm-map .tm-scene button.tm-plug { min-height:40px; padding-block:4px }
  }
  @container topo-map (max-width:780px) {
    .tm-map .tm-row { gap:10px }
    .tm-map .tm-row.tm-switch { gap:20px }
    .tm-map .tm-scene button.tm-face { gap:5px }
    .tm-map .tm-scene button.tm-array small,.tm-map .tm-scene button.tm-face em { display:none }
    .tm-map .tm-scene strong { font-size:12px }
    .tm-map .tm-legend { gap:6px; padding:5px 8px }
    .tm-map .tm-key { gap:7px }
    .tm-map .tm-key i { width:12px }
  }
  @media (prefers-reduced-motion:reduce) {
    .tm-map .tm-cables g,.tm-map .tm-node { transition:none }
  }
`
