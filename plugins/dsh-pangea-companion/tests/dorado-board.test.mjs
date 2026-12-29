import assert from 'node:assert/strict'
import test from 'node:test'
import { doradoDevice, doradoModel, doradoModels, doradoSetCard } from '../src/dorado-catalog.js'
import { createManualBoard } from '../src/manual-board.js'
import { createPortLocator } from '../src/host-locate.js'
import { createDoradoEditor, fitDorado } from '../src/dorado-editor.js'

function arrayWithCards(modelId, positions) {
  let n = 0
  const nextId = () => 'jack-' + ++n
  let array = { id: 'a', kind: 'array', name: '阵列', ...doradoDevice(modelId, nextId) }
  for (const slot of positions) array = doradoSetCard(array, slot, { label: '25G', count: 4 }, nextId)
  return array
}

async function mount(t, array, hostOverrides, request) {
  let Window
  try {
    ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
    t.skip('React DOM test dependencies not installed')
    return
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.close() })
  const Board = createManualBoard(React)
  const host = { kind: 'host', name: '主机', id: 'h', ports: Array.from({ length: 4 },
    (_, i) => ({ id: 'h' + i, name: 'eth' + i, link: 'unknown' })), ...hostOverrides }
  const state = { devices: [array, host], links: [], visible: true, onChange: links => {
    state.links = links
    render()
  } }
  const useLights = createPortLocator(React, request)
  function Wiring(props) {
    const { renderLocate } = useLights(props.visible)
    return React.createElement(Board, { ...props, renderLocate })
  }
  const render = () => root.render(React.createElement(Wiring, state))
  await React.act(async () => render())
  const find = selector => document.querySelector(selector)
  const click = selector => React.act(async () => {
    const button = find(selector)
    assert.ok(button, selector)
    button.click()
  })
  const show = device => React.act(async () => { state.devices = [device, host]; render() })
  const editor = () => React.act(async () => root.render(React.createElement(createDoradoEditor(React), {
    draft: array, model: doradoModel(array.model), reserved: new Set(), setError: () => {},
  })))
  return { state, find, click, show, editor, port: name => click('[data-name="' + name + '"]') }
}

test('主机面板沿用网口身份，插口有槽位、接口名和主动闪灯入口，选口或改接不自动发送命令', async t => {
  const collectedAt = '2026-12-26T02:00:00Z', ip = '192.0.2.10'
  const host = { model: '2288H-V6', address: ip, hostDiscovery: { profile: { ip, id: 'lab' }, collectedAt },
    ports: [{ id: 'stable', name: 'eth0', link: 'up', hostObserved: { name: 'ens4f0', slot: 'SLOT 4',
      portName: 'P0', kind: 'physical', collectedAt, link: 'up', ips: [] } }] }
  const calls = []
  const ui = await mount(t, arrayWithCards('5000-v6-nvme', ['B.IOM1']), host, async (_, options) => {
    calls.push(JSON.parse(options.body))
    return { simulated: true }
  })
  if (!ui) return
  const { find, state, port, click } = ui
  const jack = find('.mt-top .mt-host [data-bay="SLOT 4"] [data-name=eth0]')
  assert.equal(jack.querySelector('.mt-socket').dataset.socket, 'h/stable')
  assert.match(jack.title, /SLOT 4.*ens4f0/)
  assert.equal(find('[data-testid=host-locate]'), null)
  await port('eth0')
  assert.ok(find('.mt-dock [data-testid=host-locate]'))
  await port('B.IOM1.P0')
  assert.equal(state.links[0].a.portId, 'stable')
  await port('B.IOM1.P0')
  assert.equal(calls.length, 0)
  await click('.mt-dock [data-testid=host-locate]')
  assert.deepEqual(calls.map(c => [c.action, c.nic]), [['identify_host_port', 'ens4f0']])
  await click('[aria-label="改接 阵列 · B.IOM1.P0"]')
  await port('B.IOM1.P1')
  assert.equal(calls.length, 1)
  assert.equal(state.links[0].a.portId, 'stable')
})

test('未采集主机隐藏 auto 标记并保留旧自定义槽位', async t => {
  const ui = await mount(t, arrayWithCards('5000-v6-nvme', ['A.IOM0']), { model: 'auto',
    slots: [{ name: 'My NIC', type: '25GE', portIds: ['h0', 'h1', 'h2', 'h3'] }] })
  if (!ui) return
  assert.match(ui.find('.mt-top .mt-caption').textContent, /通用 Linux 主机/)
  assert.equal(ui.find('[data-bay="My NIC"] [data-name="eth2"] .mt-socket').dataset.socket, 'h/h2')
})

test('所有机型满配时，每个物理口和板载业务口都在接线画布上出现且仅出现一次', async t => {
  const ui = await mount(t, arrayWithCards('5000-v6-nvme', []))
  if (!ui) return
  for (const model of doradoModels) {
    const positions = model.rows.flat().filter(Boolean)
    const array = arrayWithCards(model.id, positions)
    await ui.show(array)
    const rack = ui.find('.mt-dorado')
    const names = [...rack.querySelectorAll('[data-name]')].map(e => e.dataset.name)
    assert.deepEqual(names.sort(), array.ports.map(p => p.name).sort(), model.id)
    const anchors = [...rack.querySelectorAll('.mt-port .mt-socket[data-socket]')].map(e => e.dataset.socket)
    assert.deepEqual(anchors.sort(), array.ports.map(p => array.id + '/' + p.id).sort(), model.id)
    assert.equal(rack.querySelectorAll('[data-socket]').length, anchors.length)
    assert.deepEqual([...rack.querySelectorAll('[data-bay]')].map(e => e.dataset.bay), positions, model.id)
  }
})

test('双控实物顺序独立于录入顺序，空槽保持占位，同号端口可区分、改接且不点亮链路', async t => {
  const array = arrayWithCards('5000-v6-nvme', ['B.IOM5', 'A.IOM5'])
  array.slots.reverse()
  const ui = await mount(t, array)
  if (!ui) return
  const { find, state, port, click } = ui
  const node = find('.mt-dorado')
  assert.deepEqual([...node.querySelectorAll('[data-bay]')].map(b => b.dataset.bay),
    ['A', 'B'].flatMap(c => Array.from({ length: 6 }, (_, i) => c + '.IOM' + i)))
  assert.equal(node.querySelectorAll('[data-empty=true]').length, 10)
  assert.equal(node.querySelectorAll('[data-empty=true] button').length, 0)
  const jack = name => array.ports.find(p => p.name === name).id
  await port('eth0')
  await port('A.IOM5.P2')
  await port('eth1')
  await port('B.IOM5.P2')
  assert.deepEqual(state.links.map(l => l.b.portId), [jack('A.IOM5.P2'), jack('B.IOM5.P2')])
  for (const slot of ['A.IOM5', 'B.IOM5']) {
    const anchor = find('[data-bay="' + slot + '"] [data-used=true] .mt-socket')
    assert.equal(anchor.dataset.socket, 'a/' + jack(slot + '.P2'))
  }
  assert.equal(node.querySelectorAll('[data-used=true] [data-link=unknown]').length, 2)
  await click('[aria-label="接线清单"]')
  await click('.mt-lines button[data-wire="02"]')
  await click('[aria-label="定位 阵列 · B.IOM5.P2"]')
  await click('[aria-label="改接 阵列 · B.IOM5.P2"]')
  await port('B.IOM5.P1')
  assert.deepEqual(state.links.map(l => l.b.portId), [jack('A.IOM5.P2'), jack('B.IOM5.P1')])
})

test('高端框按 H/L 实物顺序保留所有槽位，末卡末口的接线锚点跟随插口', async t => {
  const positions = doradoModel('8000-v6').rows.flat()
  const array = arrayWithCards('8000-v6', [positions.at(-1), positions[0]])
  const ui = await mount(t, array)
  if (!ui) return
  const { find, state, port } = ui
  const rack = find('[data-layout=matrix]')
  assert.equal(rack.querySelectorAll('.dp-tier').length, 2)
  assert.equal(positions.length, 28)
  assert.deepEqual([...rack.querySelectorAll('[data-bay]')].map(b => b.dataset.bay), positions)
  const last = positions.at(-1) + '.P3'
  await port(last)
  await port('eth0')
  assert.equal(state.links[0].a.portId, array.ports.find(p => p.name === last).id)
  assert.equal(rack.querySelectorAll('[data-name]').length, array.ports.length)
  assert.equal(rack.querySelectorAll('.dp-scroll [data-socket]').length, array.ports.length)
  assert.equal(rack.querySelector('[data-name="' + last + '"] .mt-socket').dataset.socket, 'a/' + state.links[0].a.portId)
})

test('板载接口在对应控制器中可接线，自定义独立口只出现一次，不挤占真实槽位', async t => {
  const array = arrayWithCards('3000-v6-nvme', ['B.IOM2'])
  array.ports.push({ id: 'aux', name: '调试接口', link: 'unknown' })
  const ui = await mount(t, array)
  if (!ui) return
  const { find, state, port } = ui
  const rack = find('.mt-dorado')
  const controller = rack.querySelector('[data-controller=B]')
  assert.equal(controller.querySelectorAll('[data-bay]').length, 3)
  assert.ok(controller.querySelector('.dp-fixed [data-name="B.GE.P0"]'))
  assert.ok(controller.querySelector('.dp-grid [data-name="B.10GE.P4"]'))
  assert.equal(rack.querySelectorAll('[data-name]').length, array.ports.length)
  assert.ok(rack.querySelector('.mt-extra [data-name="调试接口"]'))
  await port('eth0')
  await port('B.10GE.P4')
  await port('eth1')
  await port('调试接口')
  assert.deepEqual(state.links.map(l => l.b.portId), [array.ports.find(p => p.name === 'B.10GE.P4').id, 'aux'])
  assert.equal(controller.querySelector('.dp-grid [data-used=true] .mt-socket').dataset.socket, 'a/' + state.links[0].b.portId)
  assert.equal(rack.querySelector('.mt-extra [data-used=true] .mt-socket').dataset.socket, 'a/aux')
})

test('同名历史阵列未完整映射时保留通用面板，不推造空槽', async t => {
  const array = arrayWithCards('5000-v6-nvme', ['B.IOM3'])
  array.slots = array.slots.filter(s => s.portIds.length)
  const ui = await mount(t, array)
  if (!ui) return
  assert.equal(ui.find('.mt-dorado'), null)
  assert.ok(ui.find('[data-bay="B.IOM3"] [data-name="B.IOM3.P2"]'))
  assert.equal(ui.find('[data-bay="A.IOM3"]'), null)
})

// Synthetic observations. Only controller B responded during the latest refresh.
function discoveredArray() {
  const array = arrayWithCards('5000-v6-nvme', ['A.IOM0', 'A.IOM1', 'B.IOM0', 'B.IOM2'])
  const collectedAt = '2026-12-26T01:30:00.000Z'
  array.discovery = { collectedAt, controllers: ['B'], profiles: [] }
  for (const controller of ['A', 'B']) {
    const time = controller === 'B' ? collectedAt : '2026-12-26T01:20:00.000Z'
    const slot = array.slots.find(s => s.name === controller + '.IOM0')
    slot.type = '25G RoCE'
    slot.observed = { controller, boardId: 0, model: slot.type, runningState: 'RUNNING',
      healthState: 'NORMAL', collectedAt: time }
    for (const [i, id] of slot.portIds.entries()) {
      const p = array.ports.find(p => p.id === id)
      p.link = ['up', 'down', 'unknown', 'unknown'][i]
      p.observed = { slotPort: controller + '0-' + i, linkStatus: ['LINK_UP', 'LINK_DOWN', 'TESTING', ''][i],
        portId: '0x200' + i, collectedAt: time }
    }
  }
  const noPorts = array.slots.find(s => s.name === 'B.IOM1')
  noPorts.type = '100G TOE'
  noPorts.observed = { controller: 'B', boardId: 1, model: noPorts.type, runningState: 'OFFLINE',
    healthState: 'FAULT', collectedAt }
  array.ports.find(p => p.name === 'B.IOM2.P0').link = 'up'
  return array
}

test('采集后同槽按控制器独立显示，未刷新、未知及原手动端口不点亮，接线后可检查原始端口号', async t => {
  const array = discoveredArray()
  const ui = await mount(t, array)
  if (!ui) return
  const { find, port } = ui
  const lamp = name => find('[data-name="' + name + '"] .mt-led').dataset.link
  assert.equal(lamp('A.IOM0.P0'), 'unknown')
  assert.equal(lamp('B.IOM2.P0'), 'unknown')
  assert.deepEqual([0, 1, 2, 3].map(i => lamp('B.IOM0.P' + i)), ['up', 'down', 'unknown', 'unknown'])
  assert.match(find('[data-bay="A.IOM0"]').textContent, /旧记录/)
  assert.match(find('[data-bay="A.IOM2"]').textContent, /未确认/)
  assert.match(find('[data-bay="B.IOM0"]').title, /25G RoCE.*BoardID 0.*RUNNING/)
  const card = find('[data-bay="B.IOM1"]')
  assert.equal(card.dataset.empty, 'false')
  assert.match(card.textContent, /100G TOE.*OFFLINE.*未采到端口/)
  assert.match(find('[data-name="B.IOM0.P2"]').title, /PortId 0x2002.*TESTING/)
  assert.doesNotMatch(find('.mt-legend').textContent, /手动标注/)
  await port('B.IOM0.P1')
  assert.match(find('.mt-dock').textContent, /采集.*B0-1.*0x2001.*LINK_DOWN/)
  await port('eth0')
  assert.equal(lamp('B.IOM0.P1'), 'down')
  await port('eth0')
  assert.match(find('.mt-dock').textContent, /采集.*B0-1.*0x2001.*LINK_DOWN/)
})

test('设备面板展示实测卡状态和原始端口，采到卡但缺端口时不当空槽或覆盖到对端', async t => {
  const array = discoveredArray()
  const ui = await mount(t, array)
  if (!ui) return
  const { find, click, editor } = ui
  await editor()
  assert.match(find('.md-station h4').textContent, /B.IOM0/)
  await click('[data-slot="A.IOM0"]')
  assert.match(find('.md-station').textContent, /旧记录/)
  assert.equal(find('[data-slot="A.IOM0"] i').dataset.link, 'unknown')
  assert.match(find('[data-slot="A.IOM2"]').textContent, /未确认/)
  await click('[data-slot="A.IOM1"]')
  assert.doesNotMatch(find('.md-station').textContent, /同卡装入 B.IOM1/)
  await click('[data-slot="B.IOM0"]')
  assert.match(find('.md-station').textContent, /25G RoCE.*采集.*B 控.*BoardID 0.*RUNNING.*NORMAL/)
  assert.match(find('.md-port-tags').textContent, /B0-0.*0x2000.*LINK_UP.*B0-1.*0x2001.*LINK_DOWN/)
  assert.deepEqual([...find('[data-slot="B.IOM0"]').querySelectorAll('i')].map(el => el.dataset.link),
    ['up', 'down', 'unknown', 'unknown'])
  await click('[data-slot="B.IOM1"]')
  assert.equal(find('[data-slot="B.IOM1"]').dataset.filled, 'true')
  assert.match(find('.md-station').textContent, /OFFLINE.*FAULT.*未采到端口/)
  assert.equal(find('[aria-label="卡件型号"]').value, 'original')
  assert.equal(find('.md-port-tags'), null)
  const filtered = { ...array, slots: array.slots.filter(s => !s.portIds.length), ports: [] }
  assert.throws(() => fitDorado(filtered, '8000-v6'), /B.IOM1/)
})

test('48 口交换机分行展示所有空闲口，可登记末尾 DOWN 口，接线后仍显示其余口', async t => {
  const sw = { kind: 'switch', name: '交换机', id: 's', ports: Array.from({ length: 48 },
    (_, i) => ({ id: 's' + i, name: '10GE1/0/' + i, link: 'down' })) }
  const ui = await mount(t, sw)
  if (!ui) return
  const { find, state, port } = ui
  const rack = find('[data-unit=s]')
  assert.deepEqual([...rack.querySelectorAll('.swp-ports')].map(bank => bank.querySelectorAll('[data-socket]').length),
    [12, 12, 12, 12])
  assert.equal(rack.querySelectorAll('[data-used=false] [data-link=down]').length, 48)
  await port('10GE1/0/47')
  await port('eth0')
  assert.equal(state.links.length, 1)
  assert.deepEqual(state.links[0].a, { deviceId: 's', portId: 's47' })
  assert.equal(rack.querySelectorAll('[data-used=false] [data-link=down]').length, 47)
  assert.equal(rack.querySelectorAll('[data-used=true] [data-link=down]').length, 1)
})
