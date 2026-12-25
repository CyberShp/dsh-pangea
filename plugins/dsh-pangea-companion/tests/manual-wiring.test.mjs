import assert from 'node:assert/strict'
import test from 'node:test'
import { cableRoutes, deviceRows, missingConnections, socketKey, visibleBank, wireIndex } from '../src/manual-wiring.js'

const end = (deviceId, portId) => ({ deviceId, portId })
const wire = (a, b) => ({ a, b })

test('large banks always expose wired and selected ports without inventing hardware', () => {
  const device = { id: 'a', kind: 'switch', ports: Array.from({ length: 48 }, (_, i) => ({ id: String(i) })) }
  const index = wireIndex([wire(end('h', '46'), end('a', '47'))])
  const { slots, overflow } = visibleBank(device, index, end('a', '45'))
  assert.deepEqual(slots.map(p => p.id), ['0', '1', '2', '3', '4', '5', '45', '47'])
  assert.equal(overflow.length, 40)
  assert.equal(new Set([...slots, ...overflow]).size, 48)
  assert.equal(index.has(socketKey(end('a', '46'))), false)
})

test('multiple connected islands still require a bridge, independent of link order', () => {
  const devices = ['a', 'b', 'c', 'd'].map(id => ({ id, kind: 'host' }))
  const links = [wire(end('c', '0'), end('d', '0')), wire(end('a', '0'), end('b', '0'))]
  assert.match(missingConnections(devices, links), /同一网络/)
  assert.equal(missingConnections(devices, [...links, wire(end('b', '1'), end('c', '1'))]), '')
  assert.deepEqual(deviceRows(devices.slice(0, 2)).map(row => row.length), [0, 2])
})

test('cables use the measured port centres and stay in order when a narrow layout makes the inner path longer', () => {
  const outer = wire(end('s', '1'), end('h', '0'))
  const inner = wire(end('h', '1'), end('s', '2'))
  const positions = new Map([
    ['s/1', { x: 559, y: 319, top: true }], ['s/2', { x: 615, y: 319, top: true }],
    ['h/0', { x: 470, y: 474, top: false }], ['h/1', { x: 525, y: 474, top: false }],
  ])
  const [a, b] = cableRoutes([outer, inner], positions, { top: 340, bottom: 452 })
  assert.match(a.path, /^M 559 319 .* 559 368 .* V 474$/)
  assert.match(b.path, /^M 525 474 .* 525 424 .* V 319$/)
  assert.match(a.hit, /^M 559 340 .* V 452$/)
  assert.deepEqual(cableRoutes([inner, outer], positions, { top: 340, bottom: 452 }), [b, a])
})
