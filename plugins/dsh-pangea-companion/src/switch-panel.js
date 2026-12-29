import { switchPortKey } from './switch-discovery.js'

const order = new Intl.Collator('en', { numeric: true })

function portGroups(ports) {
  const groups = new Map()
  for (const port of ports) {
    // Keep stack member, slot and subcard in the bank label. LLDP localPortId
    // and the discovery spelling are not the identity of an existing jack.
    const match = switchPortKey(port.name).match(/^((?:\d+(?:\.\d+)?)?GE|ETH|MULTIGE)?(\d+(?:\/\d+){0,2}\/)(\d+)(:\d+)?$/)
    const [, rate = '', slot = '', number, lane = ''] = match || []
    const prefix = rate + slot + (lane ? ' 拆分' : '')
    if (!groups.has(prefix)) groups.set(prefix, { prefix, rate, slot, ports: [] })
    groups.get(prefix).ports.push({ port, label: match ? number + lane : port.name })
  }
  for (const group of groups.values()) group.ports.sort((a, b) => order.compare(a.label, b.label))
  return [...groups.values()].sort((a, b) => Number(a.rate === '100GE') - Number(b.rate === '100GE') ||
    order.compare(a.prefix, b.prefix))
}

// Only use a specific front panel for an explicit model with both complete
// numbered banks. Partial inventories and stacks must never gain extra jacks.
function switchModel(model, groups) {
  const id = model?.trim().toUpperCase()
  if (!['CE6865-48S8CQ-EI', 'CE6865E-48S8CQ'].includes(id) || groups.length !== 2) return ''
  const complete = (group, rate, count) => group.rate === rate && group.ports.length === count &&
    group.ports.every(({ label }, i) => label === String(i + 1))
  const [access, uplink] = groups
  return complete(access, '25GE', 48) && complete(uplink, '100GE', 8) && access.slot === uplink.slot ? id : ''
}

export function switchPanel(h, device, renderPort) {
  const groups = portGroups(device.ports)
  const model = switchModel(device.model, groups)
  const banks = []
  for (const { prefix, rate, ports } of groups) {
    const highSpeed = rate === '100GE'
    const size = model ? (highSpeed ? 4 : 24) : 12
    for (let i = 0; i < ports.length; i += size) {
      const items = ports.slice(i, i + size)
      const first = items[0].label
      const contiguous = rate && items.length >= 4 && items.every(({ label }, j) => label === String(Number(first) + j))
      const label = contiguous ? (model && highSpeed ? '100GE ' : prefix) + first + '–' + items.at(-1).label :
        (prefix || '独立端口')
      const key = prefix + '#' + i
      const width = Math.max(...items.map(item => item.label.length))
      banks.push(h('div', { className: 'swp-bank', key, 'data-bay': key, 'data-rate': rate,
        style: { '--swp-cols': Math.ceil(items.length / 2), '--swp-rows': Math.min(items.length, 2), '--swp-extra': Math.max(0, Math.min(width, 12) - 2) + 'ch' } },
      h('div', { className: 'swp-label', title: prefix || label }, label),
      h('div', { className: 'swp-ports' }, items.map(({ port, label }) => renderPort(port, label)))))
    }
  }
  return h('div', { className: 'swp-panel', role: 'group', 'aria-label': device.name + ' 端口', 'data-profile': model || 'generic' },
    h('div', { className: 'swp-trim' }, model || '通用示意', h('i', { 'aria-hidden': true }),
      model ? '48 × 25GE　8 × 100GE 上联' : device.ports.length + ' 口'),
    banks)
}

export const switchPanelCss = `
  .swp-panel { display:flex; flex-wrap:wrap; gap:5px; padding:4px 7px 7px; border:1px solid #647c8c; border-radius:5px; background:linear-gradient(115deg,#9bacb9,#d7e3eb 42%,#91a5b5); box-shadow:inset 0 0 0 1px #e5edf3,inset 0 -3px #738897; color:#203949; font:600 11px/1.3 system-ui,sans-serif; font-variant-numeric:tabular-nums }
  .swp-trim { flex-basis:100%; display:flex; align-items:center; gap:7px; padding:0 1px }
  .swp-trim:before,.swp-trim:after { content:""; width:7px; height:7px; border-radius:50%; background:linear-gradient(135deg,#e3ebef 39%,#596e7b 40% 60%,#cad8e2 61%); box-shadow:0 0 0 1px #647681 }
  .swp-trim i { flex:1; height:10px; background:radial-gradient(circle,#394f60 1.3px,transparent 1.6px) center / 5px 5px; opacity:.8 }
  .swp-bank { flex:var(--swp-cols) 1 calc(var(--swp-cols) * (var(--swp-width,22px) + var(--swp-gap,2px) + var(--swp-extra)) + 6px); min-width:0; padding:0 3px 4px; background:#dbe5eb; border:1px solid #708492; border-radius:3px; box-shadow:inset 0 0 3px #52687980 }
  .swp-panel[data-profile="generic"] .swp-bank { min-width:86px }
  .swp-label { margin:0 -3px 3px; padding:1px 3px; background:#d6eaff; color:#204e7f; font-size:11px; text-align:center; overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
  .swp-bank[data-rate="100GE"] { border-color:#307790; background:#cae3eb }
  .swp-bank[data-rate="100GE"] .swp-label { background:#cfefe8; color:#116259 }
  .swp-ports { display:grid; grid-template-rows:repeat(var(--swp-rows),auto); grid-template-columns:repeat(var(--swp-cols),minmax(0,1fr)); grid-auto-flow:column; gap:var(--swp-gap,2px) }
`
