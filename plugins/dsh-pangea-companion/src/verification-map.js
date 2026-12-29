import { createWireLayer } from './manual-board.js'
import { cableStates, deviceRows, socketKey, wireRecord } from './manual-wiring.js'

// Build only the connected ports from the exact same snapshot as the list.
// Switch ports are separate choices. No implicit pairing across a switch.
export function diagram(links) {
  const nodes = new Map()
  function add(end, i, side) {
    const node = nodes.get(end.device) || { name: end.device, kind: end.role, ports: [] }
    nodes.set(end.device, node)
    const socket = { deviceId: end.role, portId: i + side }
    node.ports.push({ i, socket, end })
    return socket
  }
  const wires = links.map(({ a, b }, i) => ({ a: add(a, i, 'a'), b: add(b, i, 'b') }))
  const rows = deviceRows([...nodes.values()])
  // Group switch jacks by the opposite device in the simplified picker.
  // Preserve the original cable index when the stored list alternates peers.
  const order = new Map(rows.flat().map((node, i) => [node.name, i]))
  for (const node of nodes.values()) {
    const peer = ({ i, end }) => order.get((links[i].a === end ? links[i].b : links[i].a).device)
    node.ports.sort((a, b) => peer(a) - peer(b))
  }
  return { wires, rows }
}

const css = `
  .vn-map { container: wiring / inline-size; background:#f6f9fb; border:1px solid #d6e3ee; border-radius:8px; overflow:auto; max-height:clamp(315px,68vh,580px); margin:6px 0; --paper:#f6f9fb }
  .vn-map .vn-scene { position:relative; isolation:isolate; min-width:100%; width:max-content; padding:14px 12px }
  .vn-map .vn-row { display:flex; justify-content:space-evenly; gap:16px; align-items:flex-start }
  .vn-map .vn-top { align-items:flex-end }
  .vn-map .mt-node { display:flex; flex-direction:column-reverse; align-items:center; border:1px solid #d1dee7; border-radius:8px; background:white; padding:6px; min-width:128px; gap:7px }
  .vn-map .vn-top .mt-node { flex-direction:column }
  .vn-map .mt-node strong { font-size:13px; color:#284154; max-width:230px; text-align:center; overflow-wrap:anywhere }
  .vn-map .mt-jacks { display:flex; gap:6px }
  .vn-map .mt-jacks button { position:relative; padding:5px 6px; min-height:30px; min-width:58px; max-width:150px; border-radius:5px; font-family:inherit; font-weight:500; font-size:12px; line-height:1.4; white-space:normal; overflow-wrap:anywhere; cursor:pointer; background:#f4f7fa; color:#415669; border:1px solid #d8e3eb }
  .vn-map .mt-jacks button small { display:block; font-size:11px; line-height:1.4; color:inherit }
  .vn-map .mt-jacks button:disabled { opacity:.5; cursor:default }
  .vn-map .mt-jacks button:hover:enabled, .vn-map .mt-jacks button:focus-visible { outline:2px solid #53819a }
  .vn-map [data-socket] { position:absolute; width:1px; height:1px; top:-6px; left:50% }
  .vn-map .vn-top [data-socket] { top:auto; bottom:-6px }
  .vn-map .mt-cables { position:absolute; inset:0; width:100%; height:100%; pointer-events:none }
  .vn-map .mt-line { fill:none; stroke-linecap:round }
  .vn-map .mt-actual { stroke:currentColor; stroke-width:3 }
  .vn-map .mt-hot .mt-actual { stroke-width:5 }
  .vn-map .mt-faint { opacity:.45 }
  .vn-map .mt-rim { stroke:var(--paper); stroke-width:7 }
  .vn-map .mt-hit { stroke:transparent; pointer-events:stroke; stroke-width:16; cursor:pointer }
  .vn-map .vn-scene[data-dense=true] { width:fit-content }
  .vn-map [data-dense=true] .mt-node { min-width:min-content }
  .vn-map [data-dense=true] .mt-jacks { width:100%; justify-content:center; gap:4px }
  .vn-map [data-dense=true] .mt-jacks button { padding-inline:3px; min-width:68px; max-width:90px }
  @container wiring (max-width: 380px) {
    .vn-map .vn-scene { padding-inline:5px }
    .vn-map .vn-row { gap:6px }
    .vn-map .mt-node { min-width:90px; padding:4px }
    .vn-map .mt-jacks { gap:4px }
    .vn-map .mt-jacks button { min-width:40px; padding-inline:4px; font-size:11px }
  }
`

export function createVerificationMap(React) {
  const h = React.createElement
  const WireLayer = createWireLayer(React)
  return function VerificationMap({ links, picker, labels, roleColors, statuses, linkText }) {
    const [role, setRole] = React.useState('target')
    const [hover, setHover] = React.useState(null)
    const gap = React.useRef(null)
    const { rows, wires } = React.useMemo(() => diagram(links), [links])
    const assigned = links.map((_, i) => Object.keys(labels).find(key => picker.picked[key]?.includes(i)))
    const enabled = links.map(({ a, b, peer_conflict }) => !peer_conflict && !picker.busy && [a, b].every(end =>
      end.role === 'switch' || picker.selected[end.role]?.name === end.device))
    const pick = i => { if (enabled[i]) picker.toggle(i, role) }
    const paint = key => key ? { color: 'white', background: roleColors[key], borderColor: roleColors[key] } : {}
    const row = (nodes, top) => h('div', { className: 'vn-row' + (top ? ' vn-top' : '') },
      nodes.map(device => h('div', { key: device.name, className: 'mt-node' },
        h('strong', null, device.name),
        h('div', { className: 'mt-jacks' }, device.ports.map(({ i, socket, end }) => {
          const title = [device.name, end.port, links[i].label, assigned[i] && labels[assigned[i]] + '路径'].filter(Boolean).join(' · ')
          const record = wireRecord(links[i].evidence)
          const detail = [linkText(end), statuses[i].label, links[i].peer_conflict, record.label, record.detail].filter(Boolean).join(' · ')
          return h('button', { key: i, type: 'button', disabled: !enabled[i], title: title + ' · ' + detail, 'aria-label': title,
            'aria-description': detail, 'data-cable-state': statuses[i].state,
            'aria-pressed': assigned[i] === role, style: paint(assigned[i]), onClick: () => pick(i),
            onMouseEnter: () => setHover(i), onMouseLeave: () => setHover(null),
            onFocus: () => setHover(i), onBlur: () => setHover(null) },
          end.port, h('small', null, assigned[i] && labels[assigned[i]] + ' · ', linkText(end)),
          h('small', null, links[i].peer_conflict ? statuses[i].label : record.label),
          h('i', { 'data-socket': socketKey(socket) }))
        })))))
    return h('div', null,
      h('style', null, css),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
        Object.entries(labels).map(([key, title]) => h('button', { type: 'button', key, className: 'lv-btn',
          'aria-pressed': key === role, style: { ...paint(key === role ? key : ''), minHeight: 27, padding: '3px 9px' },
          disabled: picker.busy, onClick: () => setRole(key) }, title + '路径')),
        h('small', { style: { color: '#52647a' } }, '点击连线或端口，经过交换机时逐段选择。'),
        Object.values(cableStates).map(status =>
          h('small', { key: status.state, style: { display: 'inline-flex', alignItems: 'center', gap: 4, color: '#52647a' } },
            h('svg', { width: 24, height: 8, 'aria-hidden': true },
              h('path', { d: 'M1.5 4H22.5', strokeWidth: 3, strokeLinecap: 'round', stroke: status.color, strokeDasharray: status.dash })),
            status.label))),
      links.map((link, i) => link.peer_conflict && h('div', { key: i, style: { fontSize: 13, color: '#ad292b' } },
        '#' + String(i + 1).padStart(2, '0') + ' 接线不符 · ' + link.peer_conflict)),
      h('div', { className: 'vn-map', role: 'group', 'aria-label': '组网选线图' },
        h('div', { className: 'vn-scene', 'data-dense': links.length >= 10 },
          row(rows[0], true),
          h('div', { ref: gap, className: 'mt-gap', style: { height: Math.max(76, 34 + 20 * links.length) } }),
          row(rows[1], false),
          h(WireLayer, { gap, rows, links: wires, focus: hover, onPick: pick, onHover: setHover, busy: picker.busy, statuses }))))
  }
}
