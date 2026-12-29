import { hostPanel, hostProfile } from './host-panel.js'
import { doradoProfile } from './dorado-catalog.js'
import { doradoPanel } from './dorado-panel.js'
import { switchPanel } from './switch-panel.js'
import { cardObservation } from './dorado-editor.js'

export function genericRack(device) {
  if (device.kind === 'array') return !doradoProfile(device)
  return device.kind === 'host' && hostProfile(device).id === 'generic'
}

// The inspection view groups by owner. Rear-panel positions instead come
// from the chassis drawing. An H/L module must never move when its owner
// becomes known. The renderer receives the original sockets, not new IDs.
export function rackFace(h, device, banks, contact, inspect) {
  if (device.kind === 'switch') return switchPanel(h, device, contact)
  if (device.kind === 'host') return hostPanel(h, device, contact)

  const profile = doradoProfile(device)
  const cards = banks.flatMap(b => b.cards)
  const bySlot = new Map(cards.filter(c => c.name).map(c => [c.name, c]))
  const loose = cards.filter(c => !c.name).flatMap(c => c.ports)
  const face = ports => h('div', { className: 'tm-contacts' }, ports.map(p => contact(p,
    p.name.match(/(?:^|[./:])(P\d+)$/i)?.[1] || p.name)))
  function slot(card, label) {
    const info = cardObservation(device, card)
    return h('section', { key: card.name || card.label, className: 'tm-card', 'data-bay': card.name || card.label,
      'data-populated': info.present, title: info.detail, 'aria-label': card.name || card.label },
      h('div', { className: 'tm-module' }, h('b', null, label || card.label), info.present && h('span', null, info.label)),
      card.ports.length ? face(card.ports) : info.present && h('small', null, '未采到端口'))
  }
  if (!profile) return h('div', { className: 'tm-custom' }, banks.map(bank =>
    h('section', { key: bank.name, 'data-tm-controller': bank.name || undefined },
      bank.name && h('button', { type: 'button', className: 'tm-face', onClick: () => inspect(bank.name) }, bank.name + ' 控制器'),
      h('div', { className: 'tm-cards' }, bank.cards.map(c => slot(c))))))
  const onboard = (controller, names) => {
    const ports = names.map(name => loose.find(p => p.name === name)).filter(Boolean)
    if (!ports.length) return null
    return h('div', { className: 'tm-fixed' }, ['GE', '10GE'].map(key => {
      const entries = ports.filter(p => p.name.startsWith(controller + '.' + key + '.'))
      return entries.length ? h('div', { key, style:{'--tm-port-count':entries.length} }, key, face(entries)) : null
    }))
  }
  const other = loose.filter(p => !profile.onboardPorts.includes(p.name))
  return h('div', { className: 'tm-enclosure' },
    doradoPanel(h, profile, name => slot(bySlot.get(name), name.split('.').at(-1)), onboard, controller =>
      h('div', { 'data-tm-controller': controller },
        h('button', { type: 'button', className: 'tm-face', onClick: () => inspect(controller),
          'aria-label': '查看' + device.name + ' 的 ' + controller + ' 控槽位' }, controller))),
    other.length > 0 && h('div', { className: 'tm-extra' }, '独立端口', face(other)))
}

export function rackWidth(device, banks) {
  const widest = Math.max(0, ...banks.flatMap(b => b.cards.map(c => c.ports.length)))
  if (device.kind === 'array') {
    const profile = doradoProfile(device)
    if (profile?.layout === 'matrix') return 1080
    if (profile) return Math.max(590, Math.min(8, widest) * 112 + 150)
    return Math.min(960, Math.max(226, banks.length * 190, Math.min(8, widest) * 52 + 42))
  }
  if (device.kind === 'switch') return Math.min(1080, Math.max(230, Math.ceil(device.ports.length / 2) * 34 + 60))
  if (hostProfile(device).slots.length) return 586
  return Math.min(680, Math.max(224, device.ports.length * 72 + 18))
}
