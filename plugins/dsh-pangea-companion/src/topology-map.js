import { endpointIndex, wireLabels } from './topology-evidence.js'
import { manualDeviceImage } from './manual-devices.js'
import { fullPortName, slotBanks } from './manual-slots.js'
import { arrayDisplayDevice } from './dorado-discovery.js'
import { portStatusText } from './dorado-editor.js'
import { pendingPortLabels, socketKey, wireNumber } from './manual-wiring.js'
import { deskIcon } from './verification-workspace-ui.js'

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
  return groups.reduce((n, group) => n + group.lines.length, 0) > 3 ? 38 : 98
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
export function topologyRows(devices, links) {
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
  const width = groups => groups.reduce((sum, group) => sum + 10 + group.lines.length * plugWidth(groups), 0)
  for (const row of rows) for (const { banks } of row) for (const bank of banks) {
    bank.loose = bank.loose.filter(x => !x.wired).map(({ key, port, link, label, missingPeer, slot }) =>
      ({ key, port, link, label, missingPeer, slot }))
    for (const side of [bank.top, bank.bottom]) side.sort((a, b) => a.from + a.to - b.from - b.to)
    bank.min = Math.max(bank.loose.length ? 150 : 118, width(bank.top) + 10, width(bank.bottom) + 10)
  }
  return { rows, bundles: [...bundles.values()], missing }
}

// The same physical socket is the hit target and cable anchor. Leave the
// intermediate row clear when direct and switched connections coexist.
export function topologyPath(a, b, across, width, lane = 0, offset = 0) {
  const p = (x, y) => x + ' ' + y
  const start = 'M' + p(a.x, a.y)
  const end = p(b.x, b.y)
  if (!across) {
    const lift = (a.top ? -1 : 1) * (33 + lane % 4 * 5)
    return { path: start + ' C' + p(a.x, a.y + lift) + ' ' + p(b.x, b.y + lift) + ' ' + end,
      tags: [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + lift * .75 }] }
  }
  if (across > 1) {
    const gap = 7 + lane % 3 * 4
    const x = a.x + b.x < width ? gap : width - gap
    return { path: start + ' C' + p(a.x, a.y + 33) + ' ' + p(x, a.y + 18) + ' ' + p(x, a.y + 52) +
      ' L' + p(x, b.y - 52) + ' C' + p(x, b.y - 18) + ' ' + p(b.x, b.y - 33) + ' ' + end,
      tags: [{ x: a.x * .784 + x * .216, y: a.y + 19 }, { x: b.x * .784 + x * .216, y: b.y - 19 }] }
  }
  // Bundle the strands without letting adjacent sockets cross.
  // Bias the bend on long diagonals so the lines stay visually separate.
  const x = a.x - offset * 14, u = b.x - offset * 14
  const y = a.y + 10, v = b.y - 10
  const shift = Math.max(-10, Math.min(10, (x - u) / 25 * offset))
  const h = (v - y) * .52
  const path = start + ' C' + p(a.x, a.y + 6) + ' ' + p(x, y - 5) + ' ' + p(x, y) +
    ' C' + p(x, y + h + shift) + ' ' + p(u, v - h + shift) + ' ' + p(u, v) +
    ' C' + p(u, v + 5) + ' ' + p(b.x, b.y - 6) + ' ' + end
  // Evaluate the same cubic at both ends for a label that sits on the wire.
  const tags = [.17, .83].map(t => {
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
  return model.bundles.flatMap((bundle, lane) => bundle.lines.flatMap(({ left, right, index }, j) => {
    const a = points.get(left.key), b = points.get(right.key)
    if (!a || !b) return []
    const label = left.label + ' ↔ ' + right.label
    const offset = j - (bundle.lines.length - 1) / 2
    const route = topologyPath(a, b, bundle.across, bounds.width * scale, lane + j, offset)
    if (bundle.across && right.device.kind === 'array') route.tags.reverse()
    return [{ index, label, lane, ...route }]
  }))
}

function severity(state) {
  return { down: 5, conflict: 4, diff: 3, wait: 2, manual: 1, ok: 0 }[state]
}

function badges(lines, active) {
  const out = []
  const used = new Set()
  // Prefer the outer edges of the diagram. Skip colliding badges, never the
  // wire itself. Keyboard focus and selection always get first choice.
  for (const item of lines) {
    const { index, lane, tags, state } = item
    if (used.has(lane) || item.dim || (index !== active && (state === 'ok' || out.length >= 8))) continue
    for (const { x, y } of tags) {
      if (out.some(other => Math.abs(other.x - x) < 52 && Math.abs(other.y - y) < 25)) continue
      out.push({ ...item, x, y })
      used.add(lane)
      break
    }
  }
  return out
}

export function createTopologyMap(React) {
  const h = React.createElement
  return function TopologyMap({ devices, links, statuses = [], focus = -1, filter = '', onSelect, onDevice, onEditDevice, busy }) {
    const scene = React.useRef(null)
    const [geometry, setGeometry] = React.useState([])
    const [hover, setHover] = React.useState(-1)
    const model = React.useMemo(() => topologyRows(devices, links), [devices, links])
    React.useLayoutEffect(() => {
      const node = scene.current
      if (!node) return
      const measure = () => setGeometry(measureScene(node, model))
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      for (const row of node.querySelectorAll('.tm-row,.tm-bank')) observer.observe(row)
      return () => observer.disconnect()
    }, [model])
    const tone = i => statuses[i]?.state || 'wait'
    const number = i => '#' + (statuses[i]?.number || wireNumber(i))
    const active = links[focus] ? focus : !busy && links[hover] ? hover : -1
    const dim = i => active >= 0 ? active !== i : !!filter && tone(i) !== filter
    const caption = (i, label) => [number(i), label, statuses[i]?.label || wireLabels[tone(i)]].join(' · ')
    const events = i => busy ? {} : {
      onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(-1),
      onClick: () => onSelect(i),
    }
    const cables = geometry.map(line => ({ ...line, state: tone(line.index), dim: dim(line.index) }))
    const priority = line => line.index === active ? 5 : line.dim ? -1 : severity(line.state)
    const sorted = [...cables].sort((a, b) => priority(b) - priority(a))
    function layer() {
      return h('svg', { className: 'tm-cables', 'aria-hidden': true },
        [...sorted].reverse().map(({ index, path, state, dim }) => h('g', {
          key: index, 'data-state': state, className: dim ? 'tm-fade' : index === active ? 'tm-highlight' : '',
        }, h('path', { d: path, className: 'tm-halo' }), h('path', { d: path, className: 'tm-thread' }))),
        !busy && cables.map(({ index, path, label }) => h('path', {
          key: 'hit' + index, 'data-tm-wire': index, d: path, className: 'tm-hit', ...events(index),
        }, h('title', null, caption(index, label)))))
    }
    function connectors(bank, side) {
      if (!bank[side].length) return null
      const width = plugWidth(bank[side])
      return h('div', { className: 'tm-bank tm-' + side, 'data-dense': width < 50, style: { '--tm-plug': width + 'px' } }, bank[side].map(bundle =>
        h('span', { key: bundle.from + ':' + bundle.to, className: 'tm-set' },
          bundle.lines.map(({ index, left, right }) => {
            const item = left.bank === bank ? left : right
            const { key, link, port, device } = item
            const state = portStatusText(device, port)
            const label = caption(index, left.label + ' ↔ ' + right.label) + ' · 本端 ' + (link === 'unknown' ? state : lights[link])
            return h('button', {
              key, type: 'button', className: 'tm-plug', 'data-tm-port': key, 'data-state': tone(index),
              'aria-label': label, title: label, disabled: busy, 'aria-pressed': index === active,
              ...events(index), onFocus: () => setHover(index), onBlur: () => setHover(-1),
            }, h('i', { className: 'tm-jack', 'data-link': link }),
            h('b', null, socketName(item)), h('small', null, number(index) + ' · ' + state))
          }))))
    }
    function unit({ device, banks }) {
      const array = device.kind === 'array'
      const pending = pendingPortLabels(device)
      function loosePorts(bank) {
        if (!bank.loose.length) return null
        return h('div', { className: 'tm-loose' }, bank.loose.map(({ key, port, link, label, missingPeer, slot }) => {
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
          const faded = (active >= 0 || filter) && !ends.some(l => !dim(l.index))
          const title = array ? bank.controller ? '控制器' : banks.length > 1 ? '未分控' : '阵列接口' : device.name
          const sub = array && bank.slots ? bank.cards + ' 卡 · ' + bank.slots + ' 槽' : kindLabel[device.kind] + ' · ' + bank.ports + ' 口'
          return h('div', {
            key: bank.controller, 'data-tm-controller': bank.controller || undefined, style: { minWidth: bank.min },
            className: 'tm-node' + (chosen ? ' tm-picked' : faded ? ' tm-muted' : ''), 'data-state': chosen ? tone(active) : undefined,
          }, connectors(bank, 'top'),
          deviceButton(bank.controller, h(React.Fragment, null,
            array ? bank.controller && h('b', { className: 'tm-letter' }, bank.controller) : manualDeviceImage(h, device),
            h('span', { className: 'tm-name' }, h('strong', null, title),
              h('small', null, failed ? '采集失败 · 状态未知' : sub)))),
          loosePorts(bank), connectors(bank, 'bottom'))
        })),
        !!pending.length && h('div', { className: 'tm-pending' }, '待定位 · ' + pending.join('、'),
          onEditDevice ? h('button', { type: 'button', disabled: busy, onClick: () => onEditDevice(device) }, '确认槽位')
            : ' · 请在设备管理中确认槽位'),
        array && deviceButton(undefined, h(React.Fragment, null, manualDeviceImage(h, device),
          h('strong', null, device.name), h('small', null, device.model),
          h('span', null, deskIcon(h, 'server', 14), '查看槽位')), 'tm-array'))
    }
    const bundled = model.bundles.some(group => group.lines.length > 1)
    return h('div', { className: 'tm-map', 'data-testid': 'topology-map' },
      h('style', null, mapStyle),
      h('div', { className: 'tm-scroll' }, h('div', { className: 'tm-scene', ref: scene },
        layer(),
        model.rows.map((row, i) => h('div', { className: 'tm-row tm-' + row[0].device.kind, key: i }, row.map(unit))),
        badges(sorted, active).map(({ index, state, label, x, y }) => h('button', {
          key: index, type: 'button', className: 'tm-number', style: { left: x, top: y }, 'data-state': state,
          'aria-label': caption(index, label), title: caption(index, label), disabled: busy, ...events(index),
        }, number(index))))),
      h('div', { className: 'tm-legend' },
        !devices.length ? '暂未选择设备' : !links.length ? '尚未接线' :
          h('span', null, deskIcon(h, 'cable', 14), links.length + ' 条物理线' + (bundled ? ' · ' + model.bundles.length + ' 束' : '')),
        !!model.missing.length && h('span', { role: 'alert' }, model.missing.length + ' 条接线缺少端口，请查看线表'),
        h('span', null, h('i', { className: 'tm-jack', 'data-link': 'up' }), '亮灯仅表示 Link Up')))
  }
}

const mapStyle = `
  .tm-map { --tm-card:#fff; --tm-canvas:var(--paper,#f3f6fa); --tm-edge:#cedae3; --tm-ink:#1b3141;
    --tm-sub:#576c7b; --tm-wire:#879bab; --tm-accent:var(--teal,var(--pangea-blue,#0868ee)); --tm-active:var(--pangea-blue-soft,#e9f2ff);
    color:var(--tm-ink); background:var(--tm-canvas); min-width:0; container:topo-map / inline-size }
  .tm-map [data-state=down] { --tm-wire:#c33842 }
  .tm-map [data-state=diff], .tm-map [data-state=conflict] { --tm-wire:#c33842 }
  .tm-map [data-state=wait] { --tm-wire:#b6740a }
  .tm-map [data-state=manual] { --tm-wire:#758599 }
  .tm-map [data-state=ok] { --tm-wire:#128153 }
  .tm-map .tm-scroll { overflow-x:auto; scrollbar-width:thin; background-image:radial-gradient(#93aebe40 .8px,transparent .8px); background-size:14px 14px }
  .tm-map .tm-scene { box-sizing:border-box; min-width:min-content; padding:17px clamp(22px,3cqw,44px) 8px; position:relative; isolation:isolate }
  .tm-map .tm-row { display:flex; justify-content:center; gap:clamp(12px,3cqw,38px); position:relative; pointer-events:none }
  .tm-map .tm-row + .tm-row { margin-top:clamp(62px,7.6cqw,88px) }
  .tm-map .tm-row.tm-switch { gap:clamp(18px,9cqw,130px) }
  .tm-map .tm-unit { box-sizing:border-box; flex:1 1 0; display:flex; flex-direction:column; border-radius:12px; background:var(--tm-card);
    border:1px solid var(--tm-edge); box-shadow:0 2px 4px #1939450a,0 8px 18px #19394505; pointer-events:auto }
  .tm-map .tm-host .tm-unit { max-width:350px }
  .tm-map .tm-switch .tm-unit { max-width:39% }
  .tm-map .tm-panels { display:flex; flex:1 }
  .tm-map .tm-node { position:relative; flex:1 1 0; display:flex; flex-direction:column; border-radius:10px; transition:box-shadow .2s,opacity .2s }
  .tm-map .tm-node+.tm-node:after { content:''; position:absolute; left:0; top:10px; bottom:10px; border-left:1px solid var(--tm-edge) }
  .tm-map .tm-node.tm-picked { box-shadow:0 0 0 1.5px var(--tm-wire),0 0 0 5px color-mix(in srgb,var(--tm-wire) 9%,transparent); z-index:1 }
  .tm-map .tm-node.tm-muted:not(:hover,:focus-within) { opacity:.52 }
  .tm-map .tm-scene button { cursor:pointer; appearance:none; display:flex; align-items:center; justify-content:center; text-align:left;
    margin:0; border:0; background:transparent; color:var(--tm-ink); min-height:0; min-width:0; box-shadow:none; padding:0; border-radius:7px }
  .tm-map .tm-scene button:disabled { opacity:1; cursor:default }
  .tm-map .tm-scene button:hover:enabled { color:var(--tm-accent); background:var(--tm-active) }
  .tm-map .tm-scene button.tm-face { flex:1; width:100%; padding:9px 6px; gap:9px; min-height:53px; flex-wrap:wrap }
  .tm-map .tm-scene .mt-device-image { flex:none; width:clamp(43px,6cqw,75px); height:25px; object-fit:contain }
  .tm-map .tm-scene .tm-letter { display:grid; place-items:center; width:26px; height:26px; border:1px solid var(--tm-edge);
    border-radius:6px; font-size:14px; background:var(--tm-canvas) }
  .tm-map .tm-scene .tm-name { min-width:0; max-width:100% }
  .tm-map .tm-scene :is(strong,small) { display:block; line-height:1.45; white-space:nowrap; text-overflow:ellipsis; overflow:hidden }
  .tm-map .tm-scene strong { font-weight:600; font-size:13px }
  .tm-map .tm-scene small { color:var(--tm-sub); font-size:11.5px; margin-top:2px }
  .tm-map .tm-scene button.tm-array { width:100%; padding:8px 14px; display:flex; gap:9px; border-top:1px solid var(--tm-edge); border-radius:0 0 11px 11px }
  .tm-map .tm-reverse button.tm-array { order:-1; border-top:0; border-bottom:1px solid var(--tm-edge) }
  .tm-map button.tm-array span { display:flex; gap:5px; align-items:center; flex-shrink:0; margin-left:auto; font-size:12px; color:var(--tm-accent) }
  .tm-map button.tm-array .mt-device-image { height:22px }
  .tm-map .tm-bank { display:flex; justify-content:space-evenly; gap:4px; padding-inline:4px }
  .tm-map .tm-loose { display:grid; grid-template-columns:repeat(auto-fit,minmax(122px,1fr)); padding:4px 7px 7px;
    gap:4px; max-height:176px; overflow:auto; scrollbar-width:thin; border-top:1px solid var(--tm-edge) }
  .tm-map .tm-loose button { display:grid; grid-template-columns:auto minmax(0,1fr); padding:4px 6px; gap:0 5px;
    justify-items:start; background:var(--tm-canvas); font-size:12px; overflow-wrap:anywhere }
  .tm-map .tm-loose small { grid-column:1/-1; font-size:11px }
  .tm-map .tm-pending { padding:5px 10px; color:#905318; background:#fff7e7; font-size:12px; overflow-wrap:anywhere }
  .tm-map .tm-pending button { display:inline-flex; margin-left:6px; color:var(--tm-accent); font-size:12px; text-decoration:underline }
  .tm-map .tm-reverse .tm-pending { order:-1 }
  .tm-map .tm-set { display:flex; background:var(--tm-canvas); padding-inline:2px; border:1px solid var(--tm-edge); border-bottom:0; border-radius:6px 6px 0 0 }
  .tm-map .tm-top .tm-set { border-top:0; border-bottom:1px solid var(--tm-edge); border-radius:0 0 6px 6px }
  .tm-map .tm-scene button.tm-plug { box-sizing:border-box; width:var(--tm-plug); flex:none; padding:4px 2px;
    flex-direction:column; justify-content:flex-start; gap:3px; text-align:center }
  .tm-map .tm-scene .tm-bottom button.tm-plug { flex-direction:column-reverse }
  .tm-map .tm-plug b { font:600 12px/1.25 ui-monospace,monospace; overflow-wrap:anywhere; max-width:100% }
  .tm-map .tm-scene .tm-plug small { margin:0; font-size:11px; color:var(--tm-wire) }
  .tm-map .tm-scene button.tm-plug[aria-pressed=true] { color:var(--tm-wire); background:var(--tm-active) }
  .tm-map .tm-bank[data-dense=true] .tm-plug b { writing-mode:vertical-rl; max-height:165px; white-space:normal }
  .tm-map .tm-bank[data-dense=true] .tm-plug small { white-space:normal; overflow-wrap:anywhere; max-width:100% }
  .tm-map .tm-jack { position:relative; display:inline-block; width:14px; height:10px; box-sizing:border-box; border:1px solid #75818a; border-radius:2px;
    background:linear-gradient(#14252f 65%,#334550 65%); box-shadow:inset 0 0 0 1px #09121c }
  .tm-map .tm-jack:before { content:''; position:absolute; left:2px; right:2px; bottom:1px; height:2px;
    background:repeating-linear-gradient(90deg,#cfb376 0 1px,transparent 1px 2px) }
  .tm-map .tm-jack:after { content:''; position:absolute; right:1px; top:1px; width:3px; height:3px; border-radius:50%; background:#a1a9b0 }
  .tm-map .tm-jack[data-link=down]:after { height:2px; width:5px; border-radius:0 }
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
  .tm-map [data-state=down] .tm-thread { stroke-dasharray:9 5 }
  .tm-map [data-state=wait] .tm-thread { stroke-dasharray:4 5 }
  .tm-map [data-state=manual] .tm-thread { stroke-dasharray:2 4 }
  .tm-map .tm-hit { stroke:transparent; stroke-width:6; cursor:pointer; pointer-events:stroke }
  .tm-map .tm-scene button.tm-number { position:absolute; transform:translate(-50%,-50%); border-radius:6px; padding:2px 6px; background:var(--tm-card);
    line-height:15px; color:var(--tm-wire); border:1px solid var(--tm-wire); font-size:11px; font-weight:650 }
  .tm-map .tm-scene button.tm-number:hover:enabled { color:var(--tm-wire); background:var(--tm-card); box-shadow:0 0 0 3px color-mix(in srgb,var(--tm-wire) 15%,transparent) }
  .tm-map .tm-legend { display:flex; align-items:center; justify-content:space-between; gap:9px; flex-wrap:wrap; color:var(--tm-sub); font-size:12px; padding:8px 16px }
  .tm-map .tm-legend span { display:flex; gap:6px; align-items:center }
  .tm-map .tm-legend [role=alert] { color:#a0461d }
  @container topo-map (max-width:740px) {
    .tm-map .tm-row { gap:10px }
    .tm-map .tm-row.tm-switch { gap:20px }
    .tm-map .tm-scene button.tm-face { gap:5px }
    .tm-map .tm-scene button.tm-array small { display:none }
    .tm-map .tm-scene strong { font-size:12px }
  }
  @media (prefers-reduced-motion:reduce) {
    .tm-map .tm-cables g,.tm-map .tm-node { transition:none }
  }
`
