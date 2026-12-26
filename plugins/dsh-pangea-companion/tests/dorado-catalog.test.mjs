import test from 'node:test'
import assert from 'node:assert/strict'
import { doradoModels, doradoCards, doradoDevice, doradoModel, doradoProfile, doradoSetCard } from '../src/dorado-catalog.js'

let nextId = 0
const id = () => 'port-' + nextId++
const device = model => ({ kind: 'array', ...doradoDevice(model, id) })

test('每个模板的槽位、板载口、预设卡型都可独立保存和回读', () => {
  assert.equal(new Set(doradoCards.map(card => card.id)).size, doradoCards.length)
  for (const model of doradoModels) {
    const initial = device(model.id)
    const names = initial.slots.map(slot => slot.name)
    assert.equal(new Set(names).size, names.length)
    assert.equal(doradoModel(model.label), model)
    assert.equal(doradoModel(model.id), model)
    assert.equal(doradoProfile(JSON.parse(JSON.stringify(initial))), model)
    assert.ok(initial.slots.every(s => !s.type && !s.portIds.length))
    assert.deepEqual(initial.ports.map(p => p.name), model.onboardPorts)
    assert.ok(initial.ports.every(p => p.link === 'unknown'))
    assert.equal(new Set(model.onboardPorts).size, initial.ports.length)
    for (const [i, row] of model.rows.entries()) {
      if (model.onboardRows[i].length) assert.ok(row.includes(''))
    }
    const loaded = initial.slots.reduce((d, slot) => doradoSetCard(d, slot.name, '25g-toe', id), initial)
    assert.equal(loaded.ports.length, initial.ports.length + 4 * names.length)
    assert.equal(new Set(loaded.ports.map(port => port.name)).size, loaded.ports.length)
    assert.equal(new Set(loaded.ports.map(port => port.id)).size, loaded.ports.length)
    assert.equal(doradoProfile(loaded), model)
    assert.equal(loaded.slots.flatMap(s => s.portIds).length, 4 * names.length)
  }
})

test('5000/5500/5600/6000 接口面双控同向，SAS 和 NVMe 盘位独立', () => {
  const rows = [
    ['A.IOM0', 'A.IOM1', 'A.IOM2'], ['A.IOM3', 'A.IOM4', 'A.IOM5'],
    ['B.IOM0', 'B.IOM1', 'B.IOM2'], ['B.IOM3', 'B.IOM4', 'B.IOM5'],
  ]
  for (const model of ['5000', '5500', '5600', '6000']) {
    for (const [media, disks] of [['sas', 25], ['nvme', 36]]) {
      const profile = doradoModel(model + '-v6-' + media)
      assert.deepEqual(profile.rows, rows)
      assert.equal(profile.frontSlots, disks)
      assert.deepEqual(device(profile.id).ports, [])
    }
  }
  assert.deepEqual(doradoModel('5600k-nvme').rows, rows)
})

test('3000/5300 左下固定口不分配卡槽，2000/2100 每控两槽', () => {
  for (const model of ['3000-v6-nvme', '5300-v6-nvme', '3000-v6-sas', '5300-v6-sas']) {
    const d = device(model)
    const profile = doradoProfile(d)
    assert.deepEqual(profile.rows, [['A.IOM0', 'A.IOM1'], ['', 'A.IOM2'], ['B.IOM0', 'B.IOM1'], ['', 'B.IOM2']])
    assert.equal(d.slots.length, 6)
    assert.equal(d.ports.length, 16)
    assert.equal(profile.frontSlots, 25)
    assert.deepEqual(profile.onboardRows[3], model.endsWith('nvme')
      ? ['B.10GE.P4', 'B.10GE.P5', 'B.10GE.P6', 'B.10GE.P7'] : [])
    assert.throws(() => doradoSetCard(d, '', '25g-toe', id), /槽位/)
    assert.throws(() => doradoSetCard(d, 'A.GE.P0', '25g-toe', id), /槽位/)
  }
  for (const model of ['2000-sas', '2100-sas']) {
    const d = device(model)
    assert.deepEqual(doradoProfile(d).rows, [['A.IOM0', 'A.IOM1'], ['B.IOM0', 'B.IOM1']])
    assert.equal(d.ports.length, 12)
  }
})

test('4U 使用 H、L 两排物理槽号，不推断归属控制器', () => {
  for (const model of ['6800-v6', '8000-v6', '18000-v6', '18500-v6', '18800-v6', '18800k']) {
    const d = device(model)
    const profile = doradoProfile(d)
    assert.equal(profile.layout, 'matrix')
    assert.equal(profile.frontSlots, 0)
    assert.equal(d.slots.length, 28)
    assert.deepEqual(d.slots.filter((_, i) => [0, 13, 14, 27].includes(i)).map(s => s.name),
      ['IOM.H0', 'IOM.H13', 'IOM.L0', 'IOM.L13'])
    assert.deepEqual(doradoSetCard(d, 'IOM.L13', '100g-roce', id).ports.map(p => p.name), ['IOM.L13.P0', 'IOM.L13.P1'])
  }
})

test('未改端点保留标识与状态，换卡重置灯态，拔卡只影响当前槽', () => {
  const base = device('3000-v6-nvme')
  const withA = doradoSetCard(base, 'A.IOM0', '25g-roce', id)
  const withB = doradoSetCard(withA, 'B.IOM0', { label: '测试板 X', count: 3 }, id)
  const a = withB.ports.find(p => p.name === 'A.IOM0.P0')
  a.link = 'up'
  const saved = structuredClone(withB)
  const reselected = doradoSetCard(withB, 'A.IOM0', '25g-roce', id)
  assert.deepEqual(reselected, saved)
  const replaced = doradoSetCard(reselected, 'A.IOM0', '100g-eth', id)
  assert.equal(replaced.ports.find(p => p.id === a.id).link, 'unknown')
  assert.deepEqual(replaced.slots[0].portIds, withB.slots[0].portIds.slice(0, 2))
  assert.deepEqual(withB, saved)
  const clear = doradoSetCard(replaced, 'A.IOM0', null, id)
  assert.deepEqual(clear.slots[0], base.slots[0])
  assert.deepEqual(clear.ports, withB.ports.filter(p => !p.name.startsWith('A.IOM0.')))
  assert.deepEqual(clear.slots[3], withB.slots[3])
  assert.deepEqual(doradoSetCard(clear, 'B.IOM0', null, id), base)
})

test('同一槽位可选任意预设或自定义卡，重选已迁移卡件不改旧端口名', () => {
  const d = device('5000-v6-nvme')
  for (const card of doradoCards) {
    const next = doradoSetCard(d, 'A.IOM1', card.id, id)
    assert.equal(next.slots[1].type, card.label)
    assert.equal(next.ports.length, card.count)
    assert.deepEqual(next.slots[1].portIds, next.ports.map(p => p.id))
    assert.ok(next.ports.every((p, i) => p.name === 'A.IOM1.P' + i && p.link === 'unknown'))
  }
  const custom = { label: '新板件', count: 8 }
  const migrated = doradoSetCard(d, 'A.IOM1', custom, id)
  migrated.ports[0].name = '旧端口 1'
  const snapshot = structuredClone(migrated)
  assert.deepEqual(doradoSetCard(migrated, 'A.IOM1', custom, id), snapshot)
})

test('只认完整槽位集合，不抢占同名自定义设备，不改写不合法的输入', () => {
  const d = device('5000-v6-sas')
  const rows = d.slots
  assert.equal(doradoProfile({ ...d, slots: rows.toReversed() }), doradoModel(d.model))
  for (const change of [{ kind: 'host' }, { model: 'OceanStor' }, { slots: null }, { slots: rows.slice(1) },
    { slots: [...rows, rows[0]] }, { slots: [...rows.slice(1), rows[1]] }]) {
    assert.equal(doradoProfile({ ...d, ...change }), null)
  }
  assert.throws(() => doradoDevice('unknown', id), /机型/)
  for (const count of [0, -1, 257, 1.5, NaN, Infinity]) {
    assert.throws(() => doradoSetCard(d, 'A.IOM0', { label: '任意型号', count }, id), /端口数/)
  }
  assert.throws(() => doradoSetCard(d, 'A.IOM0', { label: ' ', count: 2 }, id), /卡件型号/)
  assert.deepEqual(d.ports, [])
})
