import assert from 'node:assert/strict'
import test from 'node:test'
import { doradoDevice } from '../src/dorado-catalog.js'
import { rackSignals } from '../src/topology-map.js'
import { miniRack } from '../src/topology-mini.js'

function render(device) {
  const h = (tag, props, ...kids) => {
    assert.ok(tag === 'span' || tag === 'i' || tag === 'b')
    assert.ok(!props?.onClick && !props?.['data-socket'] && !props?.['data-tm-port'])
    return { ...props, kids: kids.flat(Infinity).filter(Boolean) }
  }
  const root = miniRack(h, device)
  assert.equal(root['aria-hidden'], true)
  const flatten = el => [el, ...(el.kids || []).flatMap(flatten)]
  const rows = flatten(root)
  return {
    signals: rows.map(el => el['data-signal']).filter(Boolean),
    slots: rows.map(el => el['data-mini-slot']).filter(Boolean),
    profile: rows.find(el => el['data-profile'])?.['data-profile'],
    text: rows.filter(el => typeof el === 'string').join(' '),
  }
}

test('miniature uses confirmed slot and physical connector order, never a host interface name', () => {
  const device = { kind: 'host', model: '2288H-V6', ports: [
    { id: 'a', name: 'eth0', link: 'down', hostPlacement: { slot: 'SLOT 3', portName: 'P2' } },
    { id: 'b', name: 'eth1', link: 'up', hostPlacement: { slot: 'SLOT 3', portName: 'P1' } },
    { id: 'c', name: 'SLOT4.P0', link: 'down' },
  ] }
  const mini = render(device)
  assert.equal(mini.slots.length, 10)
  assert.deepEqual(mini.signals, ['up', 'down'])
  assert.match(mini.text, /1 口待定位 1 DOWN/)
  assert.match(render({ ...device, model: 'auto' }).text, /通用示意/)
})

test('matrix shows actual LINK_DOWN and missing positions without lighting stale or failed records', () => {
  const device = { kind: 'array', ...doradoDevice('8000-v6'), discovery: { collectedAt: 'new' } }
  Object.assign(device.slots[0], { observed: { model: '4×25G' }, portIds: ['p1', 'p3'] })
  device.ports = [1, 3].map(n => ({ id: 'p' + n, name: 'P' + n, observed: {
    slotPort: 'A0-' + n, collectedAt: n === 1 ? 'new' : 'old', linkStatus: 'LINK_DOWN',
  } }))
  device.discovery.unplaced = [{ ports: [{ slotPort: 'B8-0', linkStatus: 'LINK_DOWN' }] }]
  assert.equal(rackSignals(device).down, 2)
  const mini = render(device)
  assert.deepEqual(mini.slots, device.slots.map(s => s.name))
  assert.deepEqual(mini.signals, ['unreported', 'down', 'unreported', 'stale'])
  assert.match(mini.text, /1 口待定位 1 DOWN/)
  device.discovery.failedAt = 'later'
  assert.equal(rackSignals(device).down, 0)
  assert.deepEqual(render(device).signals, ['unreported', 'unknown', 'unreported', 'unknown'])
  assert.doesNotMatch(render(device).text, /DOWN/)
  assert.equal(device.ports.length, 2)
})

test('switch uses full model only for complete banks and collapses oversized inventories', () => {
  const bank = (type, n) => Array.from({ length: n }, (_, i) => ({
    id: type + i, name: type + '1/0/' + (i + 1), link: i === 0 ? 'down' : 'up',
  }))
  const device = { kind: 'switch', model: 'CE6865-48S8CQ-EI', ports: [...bank('25GE', 48), ...bank('100GE', 8)] }
  const full = render(device)
  assert.equal(full.profile, device.model)
  assert.equal(full.signals.length, 56)
  assert.equal(render({ ...device, ports: device.ports.slice(1) }).profile, 'generic')
  const large = render({ ...device, ports: bank('GE', 1024) })
  assert.equal(large.signals.length, 0)
  assert.match(large.text, /端口汇总 · 1024 口 1 DOWN/)
})
