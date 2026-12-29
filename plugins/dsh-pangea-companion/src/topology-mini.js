import { contacts, hostPortGroups, hostProfile } from './host-panel.js'
import { switchPanel } from './switch-panel.js'
import { doradoProfile } from './dorado-catalog.js'
import { portState } from './dorado-editor.js'
import { observedState, pendingArrayPorts } from './dorado-discovery.js'
import { inspectionBanks } from './topology-map.js'

// A miniature belongs inside a device button. It has no focusable targets,
// wiring IDs or independent status inference. A blank grille is not a port.
export function miniRack(h, device) {
  const span = (className, ...children) => h('span', { className }, ...children)
  const led = port => h('i', { key: port.id, className: 'bm-port', 'data-signal': portState(device, port) })
  const countDown = ports => ports.filter(p => portState(device, p) === 'down').length
  const down = n => n > 0 && span('bm-down', n + ' DOWN')
  const pending = device.kind === 'array' ? pendingArrayPorts(device) : []
  function note(ports) {
    const n = pending.length + ports.length
    const off = device.discovery?.failedAt ? 0 : pending.filter(p => observedState(p.linkStatus) === 'down').length
    return n > 0 && span('bm-note', n + ' 口待定位', down(off + countDown(ports)))
  }
  function summary(title) {
    const { ports } = device
    const lights = ports.length && ports.length <= 24
    return span('bm-summary',
      span('bm-note', title + ' · ' + ports.length + ' 口', down(countDown(ports))),
      lights ? span('bm-lights', ports.map(led)) : span('bm-vent'), note([]))
  }
  function module(name, label, ports, present, area) {
    const dense = ports.length > 4
    const off = dense && countDown(ports)
    return h('span', { key: name, className: 'bm-slot', 'data-mini-slot': name, style: area && { gridArea: area } },
      h('b', null, label), dense ? span(off ? 'bm-down' : 'bm-count', off ? off + '↓' : '×' + ports.length)
        : ports.length ? span('bm-lights', ports.map(led)) : present ? '?' : span('bm-vent'))
  }
  function host() {
    const { id, slots } = hostProfile(device)
    if (!slots.length) return summary(id === 'virtual' ? '虚拟网口' : '通用示意')
    const groups = hostPortGroups(device)
    const byBay = new Map(groups.map(g => [g.bay, g]))
    const extras = groups.filter(g => !slots.includes(g.bay)).flatMap(g => g.ports)
    const count = slots.length - 2
    return span('bm-machine', h('span', { className: 'bm-host', 'data-slim': count === 3 },
      slots.map((name, i) => {
        const bay = byBay.get(name)
        const ports = bay?.ports || []
        const label = name.replace('SLOT ', 'S').replace('FlexIO ', 'F').replace('OCP ', 'O')
        return module(name, label, ports.length > 4 ? ports : contacts(ports, false).map(x => x.port),
          bay && !bay.empty, i < count ? 's' + (i + 1) : 'nic' + (i - count + 1))
      }),
      count !== 3 && span('bm-vent'), span('bm-admin'), span('bm-psu', h('i'), h('i'))), note(extras))
  }
  function array() {
    const profile = doradoProfile(device)
    if (!profile) return summary('通用示意')
    const slots = inspectionBanks(device).flatMap(b => b.cards)
    const byName = new Map(slots.map(card => [card.name, card]))
    const loose = slots.filter(card => !card.name).flatMap(card => card.ports)
    const byPort = new Map(loose.map(port => [port.name, port]))
    const onboard = names => names.map(name => byPort.get(name)).filter(Boolean)
    const matrix = profile.layout === 'matrix'
    const half = profile.rows.length / 2
    const tiers = [0, 1].map(i => {
      const ctrl = matrix ? '' : i ? 'B' : 'A'
      const rows = profile.rows.slice(i * half, (i + 1) * half)
      const fixed = onboard(profile.onboardSidePorts.filter(name => name.startsWith(ctrl + '.')))
      return h('span', { key: i, className: 'bm-tier', 'data-matrix': matrix },
        ctrl && span('bm-letter', ctrl),
        ctrl && span('bm-fixed', fixed.length ? fixed.map(led) : '管理'),
        h('span', { className: 'bm-bays', style: { gridTemplateColumns: 'repeat(' + rows[0].length + ', minmax(0,1fr))' } },
          rows.map((row, j) => row.map(name => {
            if (!name) return module('fixed', '板载', onboard(profile.onboardRows[i * half + j]), false)
            const card = byName.get(name)
            return module(name, name.split('.').at(-1), card.ports, card.observed)
          }))),
        span('bm-psu', h('i')))
    })
    return span('bm-array', tiers, note(loose.filter(port => !profile.onboardPorts.includes(port.name))))
  }
  function leaf() {
    if (!device.ports.length || device.ports.length > 64) return summary('端口汇总')
    let banks = 0
    const panel = switchPanel((tag, attrs, ...kids) => {
      if (attrs?.className === 'swp-bank') banks++
      if (attrs?.className === 'swp-trim') kids = [kids[0]]
      if (attrs?.className === 'swp-label') kids[0] = kids[0].replace(/^100GE /, '')
      return h(tag === 'div' ? 'span' : tag, attrs, ...kids)
    }, device, led)
    return banks > 6 ? summary('端口汇总') : panel
  }
  return h('span', { className: 'bo-mini', 'data-kind': device.kind, 'aria-hidden': true },
    device.kind === 'host' ? host() : device.kind === 'array' ? array() : leaf())
}

export const miniCss = `
  .bo-mini { box-sizing:border-box; display:flex; flex:none; width:100%; height:84px; padding:4px; overflow:hidden; color:#344a60; background:linear-gradient(#dee5ec,#aebdc9);
    border:1px solid #8d9faa; border-radius:5px; box-shadow:inset 0 1px #fff; font:600 10px/1.1 "Segoe UI","Microsoft YaHei UI",sans-serif; font-variant-numeric:tabular-nums }
  .bo-mini[data-kind=switch] { height:77px }
  .bo-mini[data-kind=array] { height:134px }
  .bo-mini * { box-sizing:border-box; min-width:0; min-height:0 }
  .bo-mini :is(.bm-summary,.bm-array,.bm-machine) { display:flex; flex-direction:column; flex:1; gap:4px }
  .bo-mini :is(.bm-slot,.bm-psu,.bm-letter,.bm-fixed,.bm-summary) { background:linear-gradient(#f6f9fc,#d6dde4); border:1px solid #889eae; border-radius:3px }
  .bo-mini .bm-slot,.bo-mini .bm-psu,.bo-mini .bm-lights,.bo-mini .bm-note { display:flex; align-items:center; justify-content:space-evenly; gap:2px; padding:0 2px }
  .bo-mini .bm-slot b { flex:none; font:inherit }
  .bo-mini .bm-vent { flex:1; height:65%; background:radial-gradient(#637889 .9px,transparent 1px) center / 4px 4px }
  .bo-mini .bm-lights { flex:1; padding:0; width:100% }
  .bo-mini .bm-port { display:block; position:relative; flex:1; width:100%; max-width:25px; height:12px; border:1px solid #899ba9; border-radius:2px;
    background:linear-gradient(#e2c68c,#e2c68c) center bottom 1px / 60% 1.5px no-repeat,#1c3040 }
  .bo-mini .bm-port:is([data-signal=unreported],[data-signal=empty]) { background:#9dadb940; border:1px dashed #8694a4 }
  .bo-mini .bm-port:is([data-signal=up],[data-signal=down])::before { content:""; position:absolute; top:1px; right:10%; width:42%; height:2px; background:#52efbd }
  .bo-mini .bm-port[data-signal=down] { background-color:#862a3c; border-color:#d1223f; box-shadow:0 0 0 1px #ff7f8c }
  .bo-mini .bm-port[data-signal=down]::before { background:#ffacac }
  .bo-mini .bm-down { color:#aa1c33; font-weight:700 }
  .bo-mini .bm-note { padding:1px 6px; justify-content:center; gap:8px; border-radius:3px; color:#574518; background:#fff4d4; line-height:13px }
  .bo-mini .bm-summary { padding:5px; align-items:center }
  .bo-mini .bm-summary .bm-vent { width:100% }
  .bo-mini .bm-summary .bm-lights { display:grid; grid-template-columns:repeat(auto-fit,minmax(8px,1fr)); justify-items:center; gap:3px }
  .bo-mini .bm-host { flex:1; display:grid; gap:2px 3px; grid-template-columns:1fr 6% 1fr 1fr; grid-template-rows:repeat(4,minmax(0,1fr));
    grid-template-areas:"s1 vent s4 s7" "s2 vent s5 s8" "s3 vent s6 psu" "nic1 admin nic2 psu" }
  .bo-mini .bm-host[data-slim=true] { grid-template-columns:repeat(3,1fr) 10%; grid-template-rows:repeat(2,minmax(0,1fr)); grid-template-areas:"s1 s2 s3 psu" "nic1 admin nic2 psu" }
  .bo-mini .bm-host>.bm-vent { grid-area:vent; height:100%; background-color:#b1bdc8 }
  .bo-mini .bm-admin { grid-area:admin; background:repeating-linear-gradient(to right,#385166 0 24%,transparent 24% 37%) center / 97% 55% no-repeat }
  .bo-mini .bm-host .bm-psu { grid-area:psu }
  .bo-mini .bm-host[data-slim=true] .bm-psu { flex-direction:column }
  .bo-mini .bm-host .bm-port { height:10px }
  .bo-mini .bm-psu i { width:24px; max-width:100%; aspect-ratio:1; border-radius:50%; border:1px solid #677989;
    background:radial-gradient(circle,#8aa1b3 0 20%,transparent 21%),repeating-conic-gradient(#c5d2dc 0 7deg,#1c2c3e 9deg 90deg) }
  .bo-mini .bm-tier { display:flex; flex:1; gap:3px }
  .bo-mini .bm-tier+.bm-tier { border-top:1px solid #7d8d99; padding-top:3px }
  .bo-mini .bm-letter { width:5%; display:grid; place-items:center; font-size:14px }
  .bo-mini .bm-fixed { width:14%; display:grid; grid-template-columns:repeat(auto-fit,minmax(8px,1fr)); align-items:center; justify-items:center; gap:3px; padding:3px }
  .bo-mini .bm-tier .bm-psu { width:6% }
  .bo-mini .bm-bays { display:grid; gap:3px; flex:1; grid-auto-rows:minmax(0,1fr) }
  .bo-mini .bm-tier[data-matrix=true] .bm-slot { flex-direction:column; padding:2px 0 }
  .bo-mini .bm-tier[data-matrix=true] :is(.bm-down,.bm-count) { font-size:8px; letter-spacing:-.3px }
  .bo-mini .bm-tier[data-matrix=true] .bm-lights { display:grid; grid-template-columns:repeat(2,1fr); align-content:center; padding:0 1px }
  .bo-mini .bm-tier[data-matrix=true] .bm-vent { width:100% }
  .bo-mini .swp-panel { flex:1; flex-wrap:nowrap; gap:5px; padding:0; border:0; background:none; box-shadow:none }
  .bo-mini .swp-trim { display:none }
  .bo-mini .swp-panel[data-profile=generic] .swp-trim { display:flex; writing-mode:vertical-rl; justify-content:center; flex:0 0 12px; font-size:10px; gap:0; overflow:hidden; white-space:nowrap }
  .bo-mini .swp-trim::before,.bo-mini .swp-trim::after { display:none }
  .bo-mini .swp-panel .swp-bank { min-width:0; flex:var(--swp-cols) 1 0; padding:0; border:0; display:flex; flex-direction:column; overflow:hidden }
  .bo-mini .swp-label { margin:0; padding:2px 0; font-size:10px }
  .bo-mini .swp-ports { flex:1; align-items:center; justify-items:center; padding:2px; gap:2px }
  .bo-mini .swp-ports .bm-port { height:15px }
`
