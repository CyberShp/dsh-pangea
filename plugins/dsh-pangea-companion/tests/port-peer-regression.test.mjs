import test from 'node:test'
import assert from 'node:assert/strict'
import { doradoDevice } from '../src/dorado-catalog.js'
import { mergeDorado } from '../src/dorado-discovery.js'
import { arrayNicsCommand } from '../src/execution/array-nics.js'
import { collectDorado } from '../src/execution/dorado-collect.js'
import { probePolicy } from '../src/execution/direct-probe-policy.js'
import { topologySnapshot } from '../src/execution/manual-topology.js'
import { probeInventory } from '../src/probe-inventory.js'
import { mergeSwitch } from '../src/switch-discovery.js'
import { createPeerReview, selectedWires } from '../src/switch-peer-view.js'
import { findTopologyPeers } from '../src/switch-peers.js'

const ip = '192.0.2.21'
const profiles = [{ id: 'array', ip }]
const records = [{ id: 'array', array: { ip, port: 22, username: 'fixture' } }]
const current = '02:00:00:00:00:11'
const previous = '02:00:00:00:00:12'
const neighbor = { systemName: 'Dorado', portId: 'A1-2' }

async function collect(row, master = 'blue\tvrf', previousDevice) {
  const ssh = {
    resolve: async () => ({ host: ip, port: 22, user: 'fixture' }),
    createSession: () => ({ getClient: async () => ({}), close() {} }),
    async exec(_alias, command) {
      if (command.startsWith(arrayNicsCommand)) return { success: true, stdout:
        'A1-2 nic=eth2\nARRAY_NETDEV_LIST\nARRAY_NETDEV\teth2\t' + current + '\t' + master }
      const stdout = {
        'head -n 16 /proc/osp/bsp': 'Slot ID is 0',
        'anytest intfboardallinfo': 'BoardID: 1\nModel: 25G RoCE',
        'anytest sysshowport': 'PortId CARD Slot-Port Name Link_Status MAC\n' + row,
      }[command]
      return { success: Boolean(stdout), stdout }
    },
  }
  const result = await collectDorado({ profiles, ssh, environments: { list: async () => records },
    liveVerification: { acquireLocks: () => [], releaseLocks() {} } })
  assert.equal(result.reports[0].ports.length, 1)
  assert.notEqual(result.reports[0].ports[0].nicMapping, 'failed')
  const draft = previousDevice || { ...doradoDevice('5000-v6-nvme'), kind: 'array', name: 'Dorado', id: 'd' }
  const { device } = mergeDorado(draft, result, profiles)
  return topologySnapshot({ revision: 1, devices: [device], networks: [] }).devices[0]
}

function switchWith(neighbor) {
  return mergeSwitch({ id: 's', kind: 'switch', name: 'Switch', ports: [] }, {
    collectedAt: '2026-12-26T01:00:00Z',
    ports: [{ name: 'GE1/0/1', link: 'up', neighbors: [neighbor] }],
  }, { id: 'sw', ip: '192.0.2.22' }, () => 'p').device
}

test('阵列由在线变空口后，交换机旧 LLDP 不再预选，原接线保留并提示冲突', async () => {
  const sw = switchWith(neighbor)
  const online = await collect('1 NIC A1-2 - LINK_UP ' + current)
  const before = findTopologyPeers([sw, online])
  assert.equal(before[0].status, 'matched')
  const chosen = new Set(['s/p'])
  const links = selectedWires(before, chosen, [])
  assert.equal(links.length, 1)
  for (const row of ['- NIC A1-2 - EMPTY -', '1 NIC A1-2 - LINK_EMPTY -']) {
    const device = await collect(row, undefined, online)
    assert.equal(device.ports[0].id, links[0].b.portId)
    const rows = findTopologyPeers([sw, device])
    assert.equal(rows[0].status, 'conflict')
    assert.match(rows[0].reason, /空口/)
    assert.deepEqual(selectedWires(rows, chosen, []), [])
    assert.equal(findTopologyPeers([sw, device], links)[0].status, 'conflict')
    const policy = probePolicy({ devices: [device] }, records)
    const [item] = probeInventory([device], rows, links, false, policy)
    assert.deepEqual([policy[item.key].reasonCode, item.reasonCode, item.canListen], ['empty', 'empty', false])
  }
})

test('主机直连遇到阵列空口时不建议接线，手动标识仍可与交换机邻居匹配', async () => {
  const device = await collect('- NIC A1-2 - PORT_EMPTY -')
  const collectedAt = device.discovery.collectedAt
  const host = { kind: 'host', id: 'h', name: 'Linux', hostDiscovery: { collectedAt },
    ports: [{ id: 'p', name: 'eth0', link: 'up', hostObserved: {
      name: 'eth0', kind: 'physical', link: 'up', collectedAt, lldpNeighbor: neighbor } }] }
  const rows = findTopologyPeers([host, device])
  assert.equal(rows[0].status, 'conflict')
  assert.match(rows[0].reason, /空口/)
  assert.deepEqual(selectedWires(rows, new Set(['h/p']), []), [])
  const manual = { kind: 'array', id: 'a', name: 'Dorado', ports: [
    { id: 'm', name: 'P2', peerPortId: 'A1-2', link: 'unknown' },
  ] }
  assert.equal(findTopologyPeers([switchWith(neighbor), manual])[0].status, 'matched')
})

const listeners = device => probeInventory([device], [], [], false,
  probePolicy({ devices: [device] }, records)).filter(row => row.canListen)

test('固件大小写变化不影响链路、预检和接线判断，非协议状态不能当作在线', async () => {
  for (const [status, online] of [['link_up', true], ['Link_Up', true], ['UP', false], ['NEGOTIATING', false]]) {
    const device = await collect('1 NIC A1-2 - ' + status + ' ' + current)
    const [peer] = findTopologyPeers([switchWith(neighbor), device])
    assert.deepEqual([device.ports[0].link, listeners(device).length, peer.status],
      online ? ['up', 1, 'matched'] : ['unknown', 0, 'candidate'], status)
  }
})

test('明确槽位与内核 MAC 冲突时，无 Name 的 VRF 和独立口不能沿用旧 MAC 或列为可监听', async () => {
  for (const master of ['blue\tvrf', '-\tnone']) {
    const device = await collect('1 NIC A1-2 - LINK_UP ' + previous, master)
    const { observed } = device.ports[0]
    assert.equal(observed.nicMapping, 'conflict')
    assert.equal(observed.nic, undefined)
    assert.equal(observed.mac, undefined)
    assert.deepEqual(listeners(device), [])
    assert.equal(findTopologyPeers([switchWith({ portId: previous }), device])[0].status, 'unresolved')
  }
})

test('明确槽位与 MAC 吻合的 VRF 仍可监听，Bond 成员允许借用 MAC 但不独立监听', async () => {
  const vrf = await collect('1 NIC A1-2 P2 LINK_UP ' + current)
  assert.equal(vrf.ports[0].observed.vrf, 'blue')
  assert.deepEqual(listeners(vrf).map(row => row.slotPort), ['A1-2'])
  const bond = await collect('1 NIC A1-2 - LINK_UP ' + previous, 'bond0\tbond')
  assert.equal(bond.ports[0].observed.nicMapping, 'explicit')
  assert.equal(bond.ports[0].observed.bond, 'bond0')
  assert.deepEqual(listeners(bond), [])
})

test('识别接线面板仅预选并导入在线口，刷新为空口后保留原接线并阻止再次导入', async t => {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.CI || process.env.PANGEA_REQUIRE_DOM_TESTS) throw error
    return t.skip('缺少 DOM 依赖')
  }
  const window = new Window({ url: 'http://localhost' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => {
    await React.act(async () => root.unmount())
    await window.happyDOM.close()
  })
  const Review = createPeerReview(React)
  const sw = switchWith(neighbor)
  const online = await collect('1 NIC A1-2 - LINK_UP ' + current)
  const empty = await collect('- NIC A1-2 - EMPTY -', undefined, online)
  const applied = []
  const render = async (array, revision, links = []) => {
    const devices = [sw, array]
    const rows = findTopologyPeers(devices, links)
    await React.act(async () => root.render(React.createElement(Review, {
      devices, rows, links, revision, onApply: wires => applied.push(wires),
    })))
  }
  const add = () => [...document.querySelectorAll('button')].find(b => b.textContent === '加入组网草稿')
  const checkConflict = async () => {
    const row = document.querySelector('.sp-row')
    const checkbox = row.querySelector('input[type=checkbox]')
    assert.equal(checkbox?.checked ?? false, false, '空口与邻居冲突时不能默认勾选')
    assert.equal(row.dataset.state, 'conflict')
    assert.match(row.textContent, /空口/)
    assert.ok(!checkbox || checkbox.disabled)
    assert.match(document.querySelector('.sp-footer').textContent, /已选 0 条/)
    assert.equal(add().disabled, true)
    await React.act(async () => add().click())
  }

  await render(empty, 1)
  await checkConflict()
  assert.deepEqual(applied, [])
  await render(online, 2)
  assert.equal(document.querySelector('.sp-row[data-state=matched] input').checked, true)
  assert.equal(add().disabled, false)
  await React.act(async () => add().click())
  const expected = [{ a: { deviceId: 's', portId: 'p' }, b: { deviceId: 'd', portId: online.ports[0].id } }]
  assert.deepEqual(applied, [expected])
  await render(empty, 3, applied[0])
  await checkConflict()
  assert.match(document.querySelector('.sp-inventory').textContent, /接线 #01.*已登记接线，请检查空口/)
  assert.deepEqual(applied, [expected])
})
