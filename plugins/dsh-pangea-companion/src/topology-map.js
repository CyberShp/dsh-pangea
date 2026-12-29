import { endpointIndex, wireLabels } from './topology-evidence.js'
import { genericRack, rackFace, rackWidth } from './rack-face.js'
import { fullPortName, slotBanks } from './manual-slots.js'
import { arrayDisplayDevice, observedState, pendingArrayPorts } from './dorado-discovery.js'
import { displayPortLink, portStatusText } from './dorado-editor.js'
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
  return { device, banks, layout: groups }
}

// Preserve the saved line index even when the UI groups endpoints by controller
// or the wire was originally entered in the opposite direction.
export function topologyRows(devices, links, statuses = [], included) {
  let tiers = ['host', 'switch', 'array'].map(kind => devices.filter(d => d.kind === kind)).filter(row => row.length)
  if (tiers.length === 1 && devices.length > 1) {
    const split = Math.ceil(devices.length / 2)
    tiers = [devices.slice(0, split), devices.slice(split)]
  }
  const sockets = endpointIndex(devices)
  const rows = tiers.map(tier => tier.map(device => shelf(device, sockets)))
  let order = 0
  rows.forEach((row, rank) => row.forEach(unit => unit.banks.forEach(b => Object.assign(b, { rank, order: order++ }))))
  const bundles = new Map()
  const missing = []
  // Keep the original wire numbers and reserve jacks used outside a local view.
  const outside = new Map()
  links.forEach(({ a, b }, index) => {
    if (included && !included.has(index)) {
      for (const end of [a, b]) if (sockets.has(socketKey(end))) outside.set(socketKey(end), index)
      return
    }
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
    if (included && !included.has(item.index)) continue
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
  for (const row of rows) for (const { banks } of row) for (const bank of banks) {
    bank.loose = bank.loose.filter(x => !x.wired && !x.anchored).map(({ key, port, link, label, missingPeer, slot }) =>
      ({ key, port, link, label, missingPeer, slot }))
  }
  const direct = [...bundles.values(), ...overlays].filter(g => g.across > 1)
    .reduce((n, g) => n + g.lines.length, 0)
  return { rows, bundles: [...bundles.values()], missing, overlays, direct, outside }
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
    const chassis = anchor.closest('.tm-unit').getBoundingClientRect()
    const module = anchor.closest('.hp-bay,.tm-card,.tm-fixed,.swp-bank')?.getBoundingClientRect()
    const jack = anchor.querySelector('.tm-jack').getBoundingClientRect()
    // Take the cable from the physical jack to the edge of its chassis
    // through the module gutters. Only the free span intercepts clicks.
    points.set(anchor.dataset.tmPort, top => {
      const x = value => (value - bounds.left) * scale
      const y = value => (value - bounds.top) * scale
      const edge = rect => top ? rect.top : rect.bottom
      if (!chassis.height || !jack.height || !module) {
        return { x: x(box.left + box.width / 2), y: y(edge(box)), top }
      }
      const jx = x(jack.left + jack.width / 2), jy = y(jack.top + jack.height / 2)
      const side = jack.left + jack.width / 2 < module.left + module.width / 2 ? -1 : 1
      const exit = x(side < 0 ? box.left : box.right) + side
      const outer = y(edge(chassis))
      const bend = y(edge(module)) + (top ? -2 : 2)
      const deep = Math.abs(bend - outer) > 46 && !anchor.closest('.swp-bank')
      // Adjacent cable runs fan into separate lanes in the same gutter.
      const distance = Math.floor(Math.abs(jx - x(side < 0 ? module.left : module.right)) / (box.width * scale))
      const lane = deep ? x(side < 0 ? module.left : module.right) + side * (1.5 + 3 * (distance % 2)) : exit
      const lead = 'M' + jx + ' ' + jy + ' H' + exit + ' V' + bend + ' H' + lane + ' V' + outer
      return { x: lane, y: outer, top, lead }
    })
  }
  const width = bounds.width * scale
  const routes = [...model.bundles, ...model.overlays].flatMap((bundle, lane) =>
    bundle.lines.flatMap(({ left, right, index, observed }, j) => {
      const a = points.get(left.key)?.(!bundle.across && !!left.bank.rank)
      const b = points.get(right.key)?.(!!bundle.across || !!right.bank.rank)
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
    return { ...line, ...route, leads: [a.lead, b.lead].filter(Boolean).join(' ') }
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
    const half = (item.index >= 99 ? 5 : 0) + (item.observed || item.state === 'diff' || item.state === 'down' ? 35 : 20)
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

export function rackSignals(device) {
  const failed = device.hostDiscovery?.failedAt || device.discovery?.failedAt || device.switchDiscovery?.failedAt
  const awaiting = failed ? 0 : pendingArrayPorts(device).filter(p => observedState(p.linkStatus) === 'down').length
  return { failed, down: awaiting + device.ports.filter(p => displayPortLink(device, p) === 'down').length }
}

export function useTopologyPan(React) {
  const drag = React.useRef(null)
  return {
    onPointerDown(e) {
      if (e.button || e.target.closest?.('button,.bo-hit,.tm-hit,.tm-zone,input,select,a') || e.pointerType === 'touch') return
      const el = e.currentTarget
      drag.current = { x: el.scrollLeft + e.clientX, y: el.scrollTop + e.clientY }
      el.setPointerCapture(e.pointerId)
      e.preventDefault()
    },
    onPointerMove(e) {
      if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      e.currentTarget.scrollLeft = drag.current.x - e.clientX
      e.currentTarget.scrollTop = drag.current.y - e.clientY
    },
    onLostPointerCapture() { drag.current = null },
  }
}

export function createTopologyMap(React) {
  const h = React.createElement
  return function TopologyMap({ devices, links, statuses = emptyStates, focus = -1, traced = -1, onTrace, filter = '', visible, onSelect, onDevice, onEditDevice, source, onConnect, busy, included }) {
    const pan = useTopologyPan(React)
    const scene = React.useRef(null)
    const [geometry, setGeometry] = React.useState([])
    const [localHover, setLocalHover] = React.useState(-1)
    const hover = onTrace ? traced : localHover
    const setHover = onTrace || setLocalHover
    const [zoom, setZoom] = React.useState(null)
    const [fit, setFit] = React.useState(1)
    const [readable, setReadable] = React.useState(1)
    // Keep labels legible when the workspace is short. Explicit fit still
    // shows the entire drawing, even for a large inventory.
    const scale = zoom === 'fit' ? fit : zoom ?? Math.max(readable, fit)
    const model = React.useMemo(() => topologyRows(devices, links, statuses, included), [devices, links, statuses, included])
    React.useLayoutEffect(() => {
      const node = scene.current
      if (!node) return
      const viewport = node.parentElement
      const measure = () => {
        if (!node.offsetWidth && !node.getBoundingClientRect().width) return
        if (viewport.clientWidth && node.offsetWidth) {
          const widthRatio = viewport.clientWidth / node.offsetWidth
          const ratio = Math.min(1, widthRatio, viewport.clientHeight / node.offsetHeight)
          setFit(Math.max(.25, Math.floor(ratio * 100) / 100))
          // Keep a short three-tier rack together when it can fit above
          // the minimum readable scale. Larger inventories remain pannable.
          const nearFit = ratio >= .70 && viewport.clientHeight < 540
          setReadable(nearFit ? .70 : Math.min(.82, Math.max(.68, Math.floor(100 * widthRatio) / 100)))
        }
        setGeometry(measureScene(node, model))
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      observer.observe(viewport)
      for (const row of node.querySelectorAll('.tm-row,.tm-unit')) observer.observe(row)
      return () => observer.disconnect()
    }, [model, scale])
    const tone = i => statuses[i]?.state || 'wait'
    const number = i => '#' + (statuses[i]?.number || wireNumber(i))
    const active = !source && !busy && links[hover] && (!visible || visible.has(hover)) ? hover : links[focus] ? focus : -1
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
        order.map(({ id, index, label, path, leads, state, observed, dim }) => h('g', {
          key: id, 'data-state': observed ? 'seen' : state,
          className: dim ? 'tm-fade' : index === active ? 'tm-highlight' : '', 'data-trace': index === active && !dim,
        }, leads && h('path', { d: leads, className: 'tm-lead' }), h('path', { d: path, className: 'tm-halo' }), h('path', { d: path, className: 'tm-thread' }),
        !busy && !dim && h('path', {
          'data-tm-wire': index, 'data-observed': !!observed, d: path, className: 'tm-hit', ...events(index),
        }, h('title', null, caption(index, label) + (observed ? ' · 实测' : ''))))))
    }
    // Keep the inventory in chassis order, independently of wire order.
    // An observed mismatch may share a jack with its registered connection.
    const attached = new Map()
    for (const bundle of [...model.bundles, ...model.overlays]) for (const line of bundle.lines) {
      for (const end of [line.left, line.right]) if (!attached.has(end.key)) attached.set(end.key, line)
    }
    function unit({ device, banks, layout }) {
      const array = device.kind === 'array'
      const pending = pendingPortLabels(device)
      const free = new Map()
      for (const bank of banks) for (const item of bank.loose) free.set(item.key, { ...item, controller: bank.controller })
      const ends = banks.flatMap(bank => [...bank.top, ...bank.bottom].flatMap(g => g.lines))
      const chosen = ends.some(l => l.index === active)
      const faded = (visible || filter) && !ends.some(l => !dim(l.index))
      function contact(port, shortLabel) {
        const key = socketKey({ deviceId: device.id, portId: port.id })
        const wire = attached.get(key)
        const item = wire ? (wire.left.key === key ? wire.left : wire.right) : free.get(key)
        const name = socketName({ device, port, slot: item?.slot })
        const link = displayPortLink(device, port)
        const status = portStatusText(device, port)
        const outside = model.outside.get(key)
        if (outside !== undefined && !wire) {
          const other = statuses[outside]
          const label = caption(outside, [other?.left?.label, other?.right?.label].filter(Boolean).join(' ↔ ')) + ' · 其他接线'
          return h('button', { key, type: 'button', className: 'tm-other', 'data-tm-port': key, 'data-signal': link,
            title: label, 'aria-label': label, disabled: busy || !!source, onClick: () => onSelect(outside) },
          h('i', { className: 'tm-jack', 'data-link': link }), h('b', null, shortLabel || name),
          h('small', null, number(outside), link === 'down' && h('span', null, 'DOWN')))
        }
        const selected = !!source && socketKey(source.end) === key
        const canWire = outside === undefined && onConnect && (!wire || (source && wire.observed)) && !port.displayOnly && !item?.missingPeer
        const target = source && canWire && source.device.id !== device.id
        const detail = item?.missingPeer ? '对端缺失' : '未登记'
        const action = selected ? '取消接线' : target ? '接到此端口' : canWire ? '从此端口接线' : '查看端口'
        const i = wire?.index
        const label = wire && !canWire ? (wire.observed ? '实测对端 · ' : '') + caption(i, wire.left.label + ' ↔ ' + wire.right.label)
          + ' · 本端 ' + (link === 'unknown' ? status : lights[link])
          : [item?.label || name, status, detail, action].join(' · ')
        const state = wire ? wire.observed ? 'seen' : tone(i) : undefined
        return h('button', {
          key, type: 'button', className: wire ? 'tm-plug' : 'tm-open', 'data-tm-port': key, 'data-signal': link,
          'data-state': state, 'data-muted': wire && dim(i), 'data-ready': selected ? 'start' : target ? 'end' : undefined,
          'aria-label': label, title: label, disabled: busy || !!source && !selected && !target,
          'aria-pressed': wire ? i === active : selected, 'data-unread': port.displayOnly,
          ...(wire && !canWire ? { ...events(i), onFocus: () => setHover(i), onBlur: () => setHover(-1) } : {
            onClick: () => canWire ? onConnect(key) : onDevice(device, item?.controller, port.id),
          }),
        }, h('i', { className: 'tm-jack', 'data-link': link }),
        shortLabel && shortLabel !== name && (device.kind === 'host'
          ? h('span', { className: 'tm-position' }, shortLabel) : h('span', { className: 'tm-sr' }, name)),
        h('b', null, device.kind === 'host' ? name : shortLabel || name),
        h('small', null, wire && number(i),
          h('span', { className: wire && link !== 'down' ? 'tm-sr' : undefined }, wire?.observed ? '实测' : status),
          !wire && h('span', { className: 'tm-sr' }, ' · ' + detail)))
      }
      const { failed, down } = rackSignals(device)
      const modelName = device.model && device.model !== 'auto' ? device.model : device.hostDiscovery?.system?.product
      return h('div', { key: device.id, 'data-tm-device': device.id, 'data-dense': ends.length > 3,
        className: 'tm-unit' + (chosen ? ' tm-picked' : faded ? ' tm-muted' : ''),
        'data-state': chosen ? tone(active) : undefined, style: { minWidth: rackWidth(device, layout) } },
        h('button', { type: 'button', className: 'tm-face', disabled: busy, onClick: () => onDevice(device),
          'aria-label': '查看' + device.name + (array ? '槽位' : '端口'), title: [device.name, modelName].filter(Boolean).join(' · ') },
        h('span', { className: 'tm-type' }, kindLabel[device.kind]), h('strong', null, device.name),
        modelName && h('span', { className: 'tm-model' }, modelName),
        genericRack(device) && h('span', null, '通用示意'),
        h('span', { className: 'tm-count' }, failed ? '采集失败 · 状态未知' : device.ports.length + ' 口' + (pending.length ? ' · 待定位 ' + pending.length : '')),
        !!down && h('span', { className: 'tm-down' }, 'LINK_DOWN ' + down), h('span', null, '查看端口 ›')),
        rackFace(h, device, layout, contact, controller => onDevice(device, controller)),
        !!pending.length && h('div', { className: 'tm-pending' }, '待定位 · ' + pending.join('、'),
          onEditDevice ? h('button', { type: 'button', disabled: busy, onClick: () => onEditDevice(device) }, '确认槽位')
            : ' · 请在设备管理中确认槽位'))
    }
    const key = (tone, text) => h('span', { 'data-state': tone }, h('i', null), text)
    const resize = (name, label, delta) => h('button', {
      type: 'button', 'aria-label': label, title: label, onClick: () => setZoom(delta ?
        Math.min(2, Math.max(.25, Math.round((scale + delta) * 100) / 100)) : 'fit'),
    }, deskIcon(h, name, 15), !delta && label)
    const reserve = model.direct ? Math.max(42, Math.ceil(model.direct / 2) * 15 + 12) : 0
    return h('div', { className: 'tm-map', 'data-testid': 'topology-map' },
      h('style', null, mapStyle),
      h('div', { className: 'tm-scroll', ...pan }, h('div', { className: 'tm-scene', ref: scene, style: { zoom: scale, '--tm-clear': reserve + 'px' } },
        layer(),
        model.rows.map((row, i) => h('div', { className: 'tm-row tm-' + row[0].device.kind, key: i }, row.map(unit))),
        badges(sorted).map(({ id, index, observed, state, label, x, y }) => h('button', {
          key: id, type: 'button', className: 'tm-number', style: { left: x, top: y },
          'data-state': observed ? 'seen' : state, 'aria-pressed': index === active,
          'aria-label': caption(index, label) + (observed ? ' 实测' : ''), title: caption(index, label), disabled: busy, ...events(index),
          onFocus:()=>setHover(index), onBlur:()=>setHover(-1),
        }, number(index) + (observed ? ' 实测' : state === 'diff' && statuses[index]?.actual ? ' 登记' : state === 'down' ? ' Down' : ''))))),
      h('div', { className: 'tm-legend' },
        !devices.length ? '暂未选择设备' : !links.length ? '尚未接线' :
          h('div', { className: 'tm-key' }, key('ok', '已核对'), key('diff', '异常接线'),
            key('seen', '实测对端'), key('wait', '待核对'), key('manual', '手动登记')),
        !!model.missing.length && h('span', { role: 'alert' }, model.missing.length + ' 条接线缺少端口，请查看线表'),
        h('div', { className: 'tm-zoom' },
          onConnect && h('span', { className: 'tm-help' }, source ? '点选另一台设备的空闲口' : '点选两个空闲口接线'),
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
  .tm-map .tm-scroll { cursor:grab; overflow:auto; flex:1; min-height:0; container:tm-viewport / size; background-color:#f8fafd; scrollbar-width:thin; background-image:radial-gradient(#93aebe40 .8px,transparent .8px); background-size:14px 14px }
  .tm-map .tm-scene { box-sizing:border-box; width:100cqw; min-height:100cqh; min-width:min-content; margin:auto;
    padding:clamp(12px,3cqh,25px) 14px; position:relative; isolation:isolate; display:flex; flex-direction:column; justify-content:space-evenly }
  .tm-map .tm-row { display:flex; justify-content:center; gap:clamp(10px,1.8cqw,26px); position:relative; pointer-events:none; flex:none }
  .tm-map .tm-row + .tm-row { margin-top:clamp(52px,8cqh,92px) }
  .tm-map .tm-row.tm-switch { gap:clamp(18px,4cqw,74px); padding-inline:var(--tm-clear) }
  .tm-map .tm-unit { box-sizing:border-box; flex:1 1 0; max-width:1080px; display:flex; flex-direction:column;
    background:var(--tm-card); border:1px solid #bdccdb; border-radius:9px; padding:0 6px 6px; pointer-events:auto;
    box-shadow:0 2px 5px #2e445414; transition:box-shadow .18s }
  .tm-map .tm-picked { border-color:var(--tm-wire); box-shadow:0 0 0 2px color-mix(in srgb,var(--tm-wire) 16%,transparent) }
  .tm-map .tm-muted { opacity:.67 }
  .tm-map .tm-scene button { cursor:pointer; appearance:none; display:flex; align-items:center; justify-content:center; text-align:left;
    background:transparent; color:var(--tm-ink); border:none; padding:0; margin:0; min-width:0; min-height:0; font:inherit; border-radius:4px }
  .tm-map .tm-scene button:focus-visible { outline:2px solid var(--tm-accent); outline-offset:1px }
  .tm-map .tm-scene button:disabled { cursor:default; opacity:.63 }
  .tm-map .tm-scene button.tm-face { width:100%; padding:5px 3px; justify-content:flex-start; gap:9px; font-size:12px; line-height:18px; flex-wrap:wrap; row-gap:2px; color:var(--tm-sub) }
  .tm-map .tm-face:hover:enabled { background:var(--tm-active) }
  .tm-map .tm-face>* { position:relative; z-index:3; background:var(--tm-card) }
  .tm-map .tm-face strong { font-size:14px; color:var(--tm-ink); overflow-wrap:anywhere }
  .tm-map .tm-model { color:var(--tm-sub); overflow-wrap:anywhere }
  .tm-map .tm-face span:last-child,.tm-map .tm-help { color:var(--tm-accent) }
  .tm-map .tm-type { color:#315477; font-weight:600; background:#edf3f9; border-radius:4px; padding:1px 6px }
  .tm-map .tm-count { margin-left:auto }
  .tm-map .tm-down { color:#ae2132; font:bold 11px/17px ui-monospace,monospace; background:#fff0ee; padding:0 5px; border-radius:3px }
  .tm-map .tm-pending { padding:5px 10px; color:#905318; background:#fff7e7; font-size:12px; overflow-wrap:anywhere }
  .tm-map .tm-pending button { display:inline-flex; margin-left:6px; color:var(--tm-accent); font-size:12px; text-decoration:underline }
  .tm-map .tm-sr { position:absolute; overflow:hidden; clip-path:inset(50%); width:1px; height:1px; white-space:nowrap }
  .tm-map .tm-scene button[data-tm-port] { position:relative; display:flex; flex-direction:column; justify-content:center; gap:1px; flex:1 1 29px;
    color:#253d4d; padding:3px 0 2px; text-align:center; background:#f8fafc; border-radius:3px; box-shadow:0 0 0 1px #a6b4c0; white-space:normal; overflow-wrap:anywhere;
    font:600 11px/1.08 "Segoe UI","Microsoft YaHei UI",sans-serif; font-variant-numeric:tabular-nums }
  .tm-map .tm-scene button[data-tm-port] b { color:inherit; font:inherit; max-width:100% }
  .tm-map .tm-scene button[data-tm-port] small { font:600 11px/1.16 "Segoe UI","Microsoft YaHei UI",sans-serif; color:#486174; max-width:100% }
  .tm-map .tm-scene button.tm-plug { background:color-mix(in srgb,var(--tm-wire) 9%,white); box-shadow:0 0 0 1px var(--tm-wire) }
  .tm-map .tm-scene button.tm-plug small { color:var(--tm-wire) }
  .tm-map .tm-scene button:is([data-muted=true],[data-unread=true]) { opacity:.7 }
  .tm-map .tm-scene button[data-signal=down] { background:#fff0ee; color:#a62632; box-shadow:0 0 0 1px #de8a8e }
  .tm-map .tm-scene button[data-signal=down] small { color:#ae1f2e; font-size:9px; letter-spacing:-.2px }
  .tm-map .tm-scene button[data-signal=down] small span { display:block }
  .tm-map .tm-scene button.tm-other { opacity:.64; border:1px dashed #8699ae; box-shadow:none }
  .tm-map .tm-scene button.tm-other:hover:enabled { opacity:1 }
  .tm-map .tm-scene button[data-tm-port][aria-pressed=true] { box-shadow:0 0 0 2px var(--tm-wire) }
  .tm-map .tm-scene button[data-ready=end] { box-shadow:0 0 0 1.5px #0586ec }
  .tm-map .tm-scene button[data-tm-port]:hover:enabled,.tm-map .tm-scene button[data-ready=start] { color:#064fbb; box-shadow:0 0 0 2px var(--tm-accent); background:#deeeff; opacity:1; z-index:1 }
  .tm-map .tm-scene button[data-ready=start]::before { content:""; position:absolute; top:-4px; right:-4px; width:9px; height:9px; border-radius:50%; background:var(--tm-accent); border:2px solid white }
  .tm-map .tm-contacts,.tm-map .hp-panel .mt-face.hp-face { display:flex; flex-wrap:wrap; min-width:0; margin:0; gap:4px; padding:2px 1px; justify-content:center }
  .tm-map .hp-panel .mt-face.hp-face button { flex-basis:var(--hp-port-width,38px) }
  .tm-map .hp-panel .mt-face.hp-face button b { font-size:11px; letter-spacing:-.25px }
  .tm-map .hp-panel .mt-face.hp-face .tm-position { font-size:11px }
  .tm-map .hp-panel .hp-frame { min-width:0; padding:6px; gap:4px 9px }
  .tm-map .hp-panel .hp-bay { padding:2px 4px }
  .tm-map .hp-panel .hp-bay[data-known=false] { min-height:19px }
  .tm-map .hp-panel .hp-guide { font-size:11px; padding:0; line-height:15px; margin:2px 0 0; color:var(--tm-sub) }
  .tm-map .hp-panel .hp-label,.tm-map .tm-module { font-size:11px; line-height:13px }
  .tm-map .hp-panel .hp-label i { height:9px }
  .tm-map .hp-panel .hp-groups { min-width:0 }
  .tm-map .swp-panel { --swp-width:28px; --swp-gap:4px; padding-block:4px 6px }
  .tm-map .swp-ports button[data-tm-port] { padding:2px 0; gap:1px; line-height:1 }
  .tm-map .tm-enclosure { container:tm-chassis / inline-size; width:100% }
  .tm-map .tm-enclosure .dp-scroll { min-width:0; overflow:visible; padding:0; container-type:normal }
  .tm-map .tm-enclosure .dp-rack { min-width:0; padding:6px }
  .tm-map .tm-enclosure .dp-pan { display:none }
  .tm-map .tm-enclosure .dp-label { width:24px; padding:3px 0; font-size:15px }
  .tm-map .tm-enclosure .dp-label button.tm-face { padding:4px; color:#183f65; font-size:15px; font-weight:700 }
  .tm-map .tm-enclosure .dp-fixed { width:15%; padding:2px 3px; font-size:11px; min-width:70px; gap:3px }
  .tm-map .tm-enclosure .dp-matrix .dp-fixed { width:38px; min-width:38px }
  .tm-map .tm-enclosure .dp-power { width:8%; gap:4px; padding:3px }
  .tm-map .tm-enclosure .dp-fan { max-width:37px }
  /* Use spare horizontal space in empty I/O bays, without reordering a port or moving a fitted module. */
  @container tm-chassis (min-width:484px) {
    .tm-map .tm-enclosure .dp-rack:not(.dp-matrix):not(:has(.tm-card[data-populated=true])) {
      & .dp-fixed:has(.tm-fixed) { width:min(51%,274px); max-width:none }
      & .tm-fixed { display:flex; align-items:flex-start; gap:6px }
      & .tm-fixed>div { min-width:0; flex:var(--tm-port-count,1) 1 0 }
      & .tm-fixed .tm-contacts button { min-height:37px }
      & .tm-fixed .tm-contacts button[data-tm-port] b { font-size:11px }
    }
  }
  .tm-map .tm-enclosure .dp-rack { background:linear-gradient(140deg,#b1c8df,#e9f3fd 65%,#bfd2e6);
    border-color:#84a3c5; border-radius:7px; box-shadow:inset 0 0 0 2px #f4fbff,inset 0 0 0 4px #9ebad5 }
  .tm-map .tm-enclosure .dp-tier+.dp-tier { border-color:#96afca }
  .tm-map .tm-enclosure :is(.dp-label,.dp-fixed,.dp-power) { background:linear-gradient(120deg,#e2edfa,#f9fcff 50%,#dbe9f7);
    border-color:#92aecb; border-radius:5px; color:#264564; box-shadow:inset 0 1px white,0 1px #668ab739 }
  .tm-map .tm-extra,.tm-map .tm-fixed { width:100%; font-size:11px; text-align:center; color:#344859 }
  .tm-map .tm-custom { display:flex; gap:8px }
  .tm-map .tm-custom>section { flex:1; min-width:0 }
  .tm-map .tm-cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(144px,100%),1fr)); gap:6px }
  .tm-map .tm-card { min-width:0; display:flex; flex-direction:column; justify-content:center; gap:1px; padding:2px 4px; color:#25343e;
    background:linear-gradient(#fafafa,#e2e5e6); border:1px solid #707578; border-radius:3px; box-shadow:inset 0 1px white,inset 0 -2px #c5c7c9 }
  .tm-map .tm-module { display:flex; align-items:center; gap:6px; justify-content:space-between }
  .tm-map .tm-module span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .tm-map .tm-card[data-populated=false] { background:linear-gradient(158deg,#e8f1fa,#d1e3f5); border-color:#9ab5d1; box-shadow:inset 0 1px white; color:#3a5c7e }
  .tm-map .tm-card[data-populated=false] .tm-module:after { content:""; flex:1; height:10px; background:radial-gradient(#64707a 1px,transparent 1.3px) center / 5px 5px }
  .tm-map .tm-lead { stroke:var(--tm-wire); stroke-width:1.8; opacity:.82 }
  .tm-map .tm-highlight .tm-lead { stroke-width:2.8; opacity:1 }
  .tm-map .tm-help { margin-right:7px }

  .tm-map .tm-jack { position:relative; display:inline-block; width:14px; height:10px; box-sizing:border-box; border:1px solid #75818a; border-radius:2px;
    background:linear-gradient(#274560 65%,#51748f 65%); box-shadow:inset 0 0 0 1px #234869 }
  .tm-map .tm-jack:before { content:''; position:absolute; left:2px; right:2px; bottom:1px; height:2px;
    background:repeating-linear-gradient(90deg,#cfb376 0 1px,transparent 1px 2px) }
  .tm-map .tm-jack:after { content:''; position:absolute; right:1px; top:1px; width:3px; height:3px; border-radius:50%; background:#a1a9b0 }
  .tm-map .tm-jack[data-link=down]:after { height:3px; width:5px; border-radius:1px; background:#ef6464 }
  .tm-map .tm-jack[data-link=unknown]:after { background:none; border:1px solid #ccd4da }
  .tm-map .tm-jack[data-link=up]:after { background:#58e5aa; box-shadow:0 0 3px #62e7a8 }
  .tm-map .tm-plug[aria-pressed=true] .tm-jack { outline:2px solid var(--tm-wire); outline-offset:1px }
  .tm-map .tm-cables { z-index:2; display:block; position:absolute; inset:0; width:100%; height:100%; pointer-events:none }
  .tm-map .tm-cables path { fill:none; stroke-linecap:round; stroke-linejoin:round }
  .tm-map .tm-cables g { transition:opacity .2s }
  .tm-map .tm-cables:has(.tm-highlight) g:not(.tm-highlight,.tm-fade) { opacity:.64 }
  .tm-map .tm-fade { opacity:.15 }
  .tm-map .tm-halo { stroke:var(--tm-canvas); stroke-width:4.5 }
  .tm-map .tm-thread { stroke:var(--tm-wire); stroke-width:1.9 }
  .tm-map .tm-highlight .tm-thread { stroke-width:3 }
  .tm-map :is([data-state=down],[data-state=diff],[data-state=conflict]) .tm-thread { stroke-dasharray:9 5 }
  .tm-map [data-state=wait] .tm-thread { stroke-dasharray:4 5 }
  .tm-map [data-state=manual] .tm-thread { stroke-dasharray:2 4 }
  .tm-map :is(.tm-hit,.tm-zone) { stroke:transparent; stroke-width:3; cursor:pointer; pointer-events:stroke }
  .tm-map .tm-zone { stroke-width:11 }
  .tm-map .tm-scene button.tm-number { position:absolute; transform:translate(-50%,-50%); white-space:nowrap; z-index:3; border-radius:6px; padding:2px 6px; background:var(--tm-card);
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
  @container tm-viewport (max-height:620px) {
    .tm-map .tm-scene { padding-block:9px }
    .tm-map .tm-row + .tm-row { margin-top:47px }
    .tm-map .tm-scene button.tm-face { padding-block:3px }
    .tm-map .hp-panel .hp-frame { padding:5px; row-gap:3px }
    .tm-map .hp-panel .hp-bay[data-known=false] { padding-block:0; min-height:17px }
    .tm-map .tm-scene button[data-tm-port] { padding-block:2px; gap:0 }
    .tm-map .swp-panel { gap:4px; padding-block:3px 5px }
    .tm-map .tm-enclosure .dp-rack { gap:3px; padding-block:5px }
    .tm-map .tm-enclosure .dp-tier+.dp-tier { padding-top:3px }
    .tm-map .tm-card[data-populated=false] { padding-block:1px }
  }
  @container tm-viewport (max-height:510px) {
    .tm-map .tm-scene { padding-block:6px }
    .tm-map .tm-row + .tm-row { margin-top:40px }
    .tm-map .tm-scene button.tm-face { padding-block:2px }
    .tm-map .tm-enclosure .dp-rack { padding-block:4px }
    .tm-map .tm-enclosure .dp-tier+.dp-tier { padding-top:1px }
    .tm-map .tm-enclosure .dp-power { gap:2px }
    .tm-map .tm-scene button[data-tm-port] small { font-size:11px }
  }
  @container topo-map (max-width:780px) {
    .tm-map .tm-row { gap:10px }
    .tm-map .tm-row.tm-switch { gap:20px }
    .tm-map .tm-scene button.tm-face { gap:5px }
    .tm-map .tm-scene strong { font-size:12px }
    .tm-map .tm-legend { gap:6px; padding:5px 8px }
    .tm-map .tm-key { gap:7px }
    .tm-map .tm-key i { width:12px }
  }
  @media (prefers-reduced-motion:reduce) {
    .tm-map .tm-cables g,.tm-map .tm-unit { transition:none }
  }
`
