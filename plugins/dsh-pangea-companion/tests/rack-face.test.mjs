import assert from 'node:assert/strict'
import test from 'node:test'
import { doradoDevice, doradoModels, doradoSetCard } from '../src/dorado-catalog.js'
import { hostModelOptions, hostProfile } from '../src/host-panel.js'
import { genericRack, rackFace } from '../src/rack-face.js'
import { inspectionBanks } from '../src/topology-map.js'

function render(device) {
  const h = (type, attrs, ...children) => ({ type, ...attrs, children: children.flat(Infinity).filter(Boolean) })
  const tree = rackFace(h, device, inspectionBanks(device), (port, label) => h('button', { port, label }))
  const modules = [], sockets = []
  function visit(node, bay) {
    if (node['data-bay']) {
      bay = node['data-bay']
      modules.push(bay)
    }
    if (node.port) sockets.push({ bay, name: node.port.name, id: node.port.id, label: node.label })
    for (const child of node.children || []) visit(child, bay)
  }
  visit(tree)
  assert.deepEqual(sockets.map(x => x.id).sort(), device.ports.map(p => p.id).sort(), device.model)
  return { modules, sockets }
}

test('全部 Dorado 机型保持物理机框顺序，板载口和卡口不漏不重，H/L 不因归控而换位', () => {
  let id = 0
  const makeId = () => 'p' + ++id
  for (const model of doradoModels) {
    let device = { kind: 'array', ...doradoDevice(model.id, makeId) }
    for (const slot of device.slots) device = doradoSetCard(device, slot.name, '25g-eth', makeId)
    device.slots.reverse()
    device.ports.reverse()
    if (model.layout === 'matrix') device.slots[0].observed = { controller: 'A' }
    const { modules, sockets } = render(device)
    assert.equal(genericRack(device), false)
    assert.deepEqual(modules, model.rows.flat().filter(Boolean))
    for (const p of sockets) {
      if (p.bay) assert.equal(p.bay + '.' + p.label, p.name)
      else assert.ok(model.onboardPorts.includes(p.name))
    }
  }
})

test('每款服务器面板按模板放置同号端口，未识别的 PCI 地址另列并保留接口名', () => {
  for (const model of Object.keys(hostModelOptions)) {
    const { slots } = hostProfile({ model })
    if (!slots.length) continue
    const ports = [...slots].reverse().map((slot, i) => ({
      id: 'p' + i, name: 'eth' + i, hostPlacement: { slot, portName: 'P0' },
    }))
    ports.push({ id: 'x', name: 'enp3s0', hostObserved: { bdf: '0000:03:00.0' } })
    const device = { kind: 'host', model, ports }
    const { modules, sockets } = render(device)
    assert.deepEqual(modules, [...slots, 'PCI 0000:03:00'])
    for (const p of sockets) assert.equal(p.bay, ports.find(x => x.id === p.id).hostPlacement?.slot ?? 'PCI 0000:03:00')
    assert.equal(sockets.at(-1).label, 'enp3s0')
  }
  assert.ok(genericRack({ kind: 'host', model: 'unknown' }))
  assert.ok(genericRack({ kind: 'array', model: 'unknown' }))
})
