import assert from 'node:assert/strict'
import test from 'node:test'
import { createManualDevices } from '../src/manual-devices.js'

function deviceTest(name, run) {
  test(name, async t => {
    let Window
    try {
      ;({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom'))
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
      return t.skip('React DOM test dependencies not installed')
    }
    const window = new Window({ url: 'http://localhost/' })
    Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
    const React = await import('react')
    const { act } = React
    const { createRoot } = await import('react-dom/client')
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
    const Devices = createManualDevices(React)
    const actions = { devices: [], networks: [], built: [], saves: [] }
    const args = { onBuild: id => actions.built.push(id), onSave: async devices => {
      if (actions.fail) throw new Error('请先刷新')
      actions.saves.push(devices)
      actions.devices = devices
      render()
    } }
    const render = () => root.render(React.createElement(Devices, { devices: actions.devices, networks: actions.networks, ...args }))
    const mount = patch => act(async () => { Object.assign(args, patch); render() })
    const find = selector => container.querySelector(selector)
    const field = label => find('[aria-label="' + label + '"]')
    const input = (label, value) => act(async () => {
      const el = field(label)
      assert.equal(el?.disabled, false, '无法编辑 ' + label)
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
      el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
    const click = text => act(async () => {
      const button = [...container.querySelectorAll('button')].find(el => el.textContent.trim() === text || el.getAttribute('aria-label') === text)
      assert.equal(button?.disabled, false, '无法点击 ' + text)
      button.click()
    })
    await run({ mount, find, actions, field, input, click })
  })
}

deviceTest('独立录入主机、阵列和交换机，切换类型不覆盖自定义端口，设备图和手动标记对应',
  async ({ mount, find, actions, field, input, click }) => {
    await mount()
    assert.match(find('.md-empty').textContent, /添加第一台设备/)
    for (const [kind, name, expected] of [['host', '计算一', 'eth0'], ['array', '阵列二', 'A.IOM0.P0'], ['switch', '叶交换机', '01']]) {
      await click('添加设备')
      await input('设备名称', ' ' + name + ' ')
      await input('设备类型', kind)
      if (kind === 'array') await input('阵列机型', 'manual')
      assert.equal(field('端口 1 名称').value, expected)
      assert.equal(field('端口 1 Link').value, 'unknown')
      if (kind === 'array') await input('设备型号', 'OceanStor Dorado 6000')
      if (kind === 'switch') {
        await input('端口 1 名称', '25GE1/0/1')
        await input('端口 1 Link', 'up')
        await input('设备类型', 'host')
        assert.equal(field('端口 1 名称').value, '25GE1/0/1')
        await input('设备类型', 'switch')
      }
      await click('保存设备')
      const item = actions.devices.at(-1)
      assert.equal(item.kind, kind)
      assert.equal(item.name, name)
      assert.equal(item.ports.length, 4)
      assert.equal(item.ports[0].link, kind === 'switch' ? 'up' : 'unknown')
      assert.equal(new Set(item.ports.map(p => p.id)).size, 4)
    }
    assert.match(find('.md-grid').textContent, /通用主机/)
    assert.doesNotMatch(find('.md-grid').textContent, /FusionServer Pro/)
    assert.match(find('.md-grid').textContent, /OceanStor Dorado 6000/)
    assert.match(find('.md-grid').textContent, /UP 1 · DOWN 0 · 未知 \d+手动标记 · 未采集/)
    await click('加入组网')
    assert.deepEqual(actions.built, [actions.devices[0].id])
    await click('删除')
    assert.equal(actions.devices.length, 3)
    await click('确认删除')
    assert.deepEqual(actions.devices.map(d => d.kind), ['array', 'switch'])
  })

deviceTest('批量编号保留前导零，重复端口和地址含账号会阻止提交，失败保留输入',
  async ({ mount, actions, click, input, field, find }) => {
    await mount({ initialKind: 'switch' })
    await input('设备名称', 'Core-1')
    await click('批量添加')
    await input('起始编号', '01')
    await click('添加')
    assert.match(find('[role=alert]').textContent, /已存在/)
    await input('起始编号', '05')
    await input('数量', '8')
    await click('添加')
    assert.equal(field('端口 5 名称').value, '05')
    assert.equal(field('端口 12 名称').value, '12')
    await click('添加端口')
    assert.equal(field('端口 13 名称').value, '13')
    await click('移除端口 13')
    await input('端口 2 名称', ' NET1 ')
    await input('端口 1 名称', 'net1')
    await click('保存设备')
    assert.match(find('[role=alert]').textContent, /重复/)
    await input('端口 1 名称', '01')
    await input('管理地址', 'user@192.0.2.1')
    await click('保存设备')
    assert.match(find('[role=alert]').textContent, /账号/)
    await input('管理地址', '192.0.2.1')
    actions.fail = true
    await click('保存设备')
    assert.match(find('[role=alert]').textContent, /刷新/)
    assert.equal(field('端口 12 名称').value, '12')
    assert.equal(actions.saves.length, 0)
    actions.fail = false
    await click('保存设备')
    assert.equal(actions.devices[0].ports[1].name, 'NET1')
    assert.equal(actions.devices[0].ports.length, 12)
    await click('添加设备')
    await input('设备名称', ' core-1 ')
    await click('保存设备')
    assert.match(find('[role=alert]').textContent, /名称已存在/)
    assert.equal(actions.devices.length, 1)
  })

deviceTest('组网引用保护设备和已占用端口，更新 Link 时保留原端点 ID，重复添加请求保留编辑草稿',
  async ({ mount, actions, click, input, field, find }) => {
    const a = { deviceId: 'a', portId: 'p0' }
    const b = { deviceId: 'b', portId: 'p1' }
    const original = { id: 'a', kind: 'host', name: '主机一', model: 'DP', address: '', ports: [
      { id: 'p0', link: 'up', name: 'eth0' }, { id: 'p2', link: 'unknown', name: 'eth2' },
    ] }
    actions.devices = [original, { id: 'b', kind: 'array', name: '阵列一', model: 'OceanStor', address: '',
      ports: [{ id: 'p1', link: 'up', name: 'P0' }] }]
    actions.networks = [{ id: 'n', name: '测试', deviceIds: ['a', 'b'], links: [{ a, b }] }]
    await mount()
    assert.equal(find('[data-testid=mt-device-delete]').disabled, true)
    await click('编辑')
    assert.equal(field('设备类型').disabled, true)
    assert.equal(field('移除端口 1').disabled, true)
    assert.equal(field('端口 1 名称').disabled, true)
    await input('端口 1 Link', 'down')
    await click('移除端口 2')
    await mount({ addRequest: 1 })
    assert.equal(field('设备名称').value, '主机一')
    await click('保存设备')
    assert.equal(original.ports[0].link, 'up')
    assert.deepEqual(actions.devices[0].ports, [{ id: 'p0', link: 'down', name: 'eth0' }])
    assert.equal(actions.devices[0].id, a.deviceId)
    await mount({ addRequest: 2 })
    assert.equal(field('设备名称').value, '')
    await click('取消')
    assert.equal(field('设备名称'), null)
  })

deviceTest('同一阵列可录入多卡和空槽，仅为已插卡的槽生成端口，填槽和拔卡维护端口引用',
  async ({ mount, actions, click, input, field, find }) => {
    await mount({ initialKind: 'array' })
    await input('设备名称', '实验阵列')
    await input('阵列机型', 'manual')
    await input('已选卡件型号', '25GbE')
    await input('端口 1 Link', 'up')
    await click('添加卡件')
    assert.equal(field('槽位名称').value, 'A.IOM1')
    await input('槽位名称', ' a.iom0 ')
    await click('插入卡件')
    assert.match(find('[role=alert]').textContent, /重复添加槽位/)
    await input('槽位名称', 'B.IOM2')
    await input('卡件型号', ' FC ')
    await input('卡件端口数', '0')
    await click('插入卡件')
    assert.match(find('[role=alert]').textContent, /端口数/)
    await input('卡件端口数', '2')
    await click('插入卡件')
    assert.equal(field('端口 5 名称').value, 'B.IOM2.P0')
    assert.equal(field('端口 6 名称').value, 'B.IOM2.P1')
    assert.equal(field('端口 5 Link').value, 'unknown')
    await click('添加端口')
    assert.equal(field('端口 7 名称').value, 'B.IOM2.P2')
    await click('移除端口 6')
    await click('添加空槽')
    assert.equal(field('卡件端口数'), null)
    await click('创建空槽')
    assert.ok(find('[data-slot="A.IOM1"] [data-testid=mt-slot-fill]'))
    assert.equal(find('.md-port'), null)
    await click('保存设备')
    const before = actions.devices[0]
    assert.equal(before.ports.length, 6)
    assert.deepEqual(before.slots, [
      { name: 'A.IOM0', type: '25GbE', portIds: before.ports.slice(0, 4).map(p => p.id) },
      { name: 'B.IOM2', type: 'FC', portIds: before.ports.slice(4).map(p => p.id) },
      { name: 'A.IOM1', type: '', portIds: [] },
    ])
    await click('编辑')
    await click('插卡')
    assert.equal(field('槽位名称').readOnly, true)
    await input('卡件端口数', '1')
    await click('插入卡件')
    assert.equal(field('端口 7 名称').value, 'A.IOM1.P0')
    await click('B.IOM2 · 2 口')
    await click('拔出卡件')
    await click('删除空槽')
    await click('保存设备')
    assert.deepEqual(actions.devices[0].ports.slice(0, 4), before.ports.slice(0, 4))
    assert.equal(actions.devices[0].ports.length, 5)
    assert.deepEqual(actions.devices[0].slots.map(s => s.name), ['A.IOM0', 'A.IOM1'])
    assert.deepEqual(actions.devices[0].slots[1].portIds, [actions.devices[0].ports[4].id])
  })

deviceTest('旧端口按名称兼容分槽，保留自定义独立端口和已接端口 ID，已接卡不可拔出',
  async ({ mount, actions, click, input, field, find }) => {
    const ports = [{ id: 'm1', name: '管理口', link: 'unknown' }, { id: 'p1', name: 'B.IOM0.P0', link: 'up' }]
    actions.devices = [{ id: 'a', name: '旧阵列', address: '', kind: 'array', model: 'OceanStor', ports },
      { id: 'b', name: '旧主机', address: '', kind: 'host', model: 'TaiShan', ports: [{ id: 'e1', name: 'eth0', link: 'up' }] }]
    actions.networks = [{ id: 'network', name: '环境', deviceIds: ['a', 'b'],
      links: [{ a: { deviceId: 'a', portId: 'p1' }, b: { deviceId: 'b', portId: 'e1' } }] }]
    await mount()
    await click('编辑')
    assert.equal(find('[data-testid=mt-slot-remove]').disabled, true)
    assert.equal(field('移除端口 2').disabled, true)
    await input('端口 2 Link', 'down')
    await click('独立端口 · 1')
    assert.equal(field('端口 1 名称').value, '管理口')
    await click('保存设备')
    assert.deepEqual(actions.devices[0].slots, [{ name: 'B.IOM0', type: '', portIds: ['p1'] }])
    assert.deepEqual(actions.devices[0].ports, [ports[0], { ...ports[1], link: 'down' }])
  })

deviceTest('主机可添加自定义卡件和独立端口，切换设备类型不重建槽位，也不补造卡件',
  async ({ mount, actions, click, input, field }) => {
    await mount({ initialKind: 'host' })
    await input('设备名称', '主机')
    await click('添加卡件')
    await input('槽位名称', 'PCIe-8')
    await input('卡件端口数', '2')
    await click('插入卡件')
    await input('端口 5 名称', 'ens5f0')
    await input('设备类型', 'array')
    await input('设备类型', 'host')
    assert.equal(field('端口 5 名称').value, 'ens5f0')
    await click('独立端口 · 4')
    await click('添加端口')
    assert.equal(field('端口 7 名称').value, 'eth4')
    await click('保存设备')
    const d = actions.devices[0]
    assert.deepEqual(d.slots, [{ name: 'PCIe-8', type: '', portIds: [d.ports[4].id, d.ports[5].id] }])
    assert.equal(d.ports.length, 7)
  })

deviceTest('新增阵列按机型展示空面板，四口换双口、对称装配、翻面及重开均保留实际端点',
  async ({ mount, actions, field, find, input, click }) => {
    await mount({ initialKind: 'array' })
    await input('设备名称', 'Dorado 01')
    assert.equal(field('端口 1 名称'), null)
    assert.ok(find('[data-testid=mt-device-save]').disabled)
    await input('阵列机型', '5000-v6-nvme')
    assert.equal(find('.dp-rack').querySelectorAll('button[data-slot]').length, 12)
    assert.equal(find('.dp-rack').querySelectorAll('[data-filled=true]').length, 0)
    await click('选择 A.IOM5')
    await input('卡件型号', '25g-toe')
    assert.equal(find('.md-port-tags').children.length, 4)
    assert.match(find('.md-port-tags').textContent, /A.IOM5.P3Link 未知/)
    await click('同卡装入 B.IOM5')
    await input('卡件型号', '100g-roce')
    assert.equal(find('.md-port-tags').children.length, 2)
    await click('硬盘面 · 前')
    assert.equal(find('.md-drive-face').children.length, 36)
    assert.equal(find('.md-drive-face').lastElementChild.textContent, '35')
    await click('接口面 · 后')
    await click('保存设备')
    const original = actions.devices[0]
    assert.equal(original.ports.length, 6)
    assert.ok(original.ports.every(p => p.link === 'unknown'))
    assert.equal(original.slots[11].type, '25G TOE')
    await click('编辑')
    assert.equal(field('阵列机型').value, '5000-v6-nvme')
    await click('选择 B.IOM5')
    assert.equal(field('卡件型号').value, '25g-toe')
    await input('阵列机型', '2000-sas')
    assert.match(find('[role=alert]').textContent, /A.IOM5/)
    assert.equal(field('阵列机型').value, '5000-v6-nvme')
    await click('拔出卡件')
    await click('保存设备')
    assert.deepEqual(actions.devices[0].ports, original.ports.filter(p => p.name.startsWith('A.')))
    assert.equal(actions.devices[0].slots[11].portIds.length, 0)
  })

deviceTest('高端 H/L 槽位支持未收录卡件，切换机型时不误删板载口接线',
  async ({ mount, actions, field, find, input, click }) => {
    await mount({ initialKind: 'array' })
    await input('设备名称', '四控')
    await input('阵列机型', '8000-v6')
    assert.equal(find('.dp-matrix').querySelectorAll('button[data-slot]').length, 28)
    await click('选择 IOM.L13')
    await input('卡件型号', 'custom')
    assert.ok(find('[data-testid=mt-device-save]').disabled)
    await input('其他卡件型号', '实验板 Rev.2')
    await input('端口数', '3')
    await click('选择 IOM.H0')
    assert.match(find('[role=alert]').textContent, /应用或取消/)
    assert.equal(field('其他卡件型号').value, '实验板 Rev.2')
    await click('应用卡件')
    await click('保存设备')
    assert.equal(actions.devices[0].slots.at(-1).type, '实验板 Rev.2')
    assert.deepEqual(actions.devices[0].ports.map(p => p.name), ['IOM.L13.P0', 'IOM.L13.P1', 'IOM.L13.P2'])
    await click('编辑')
    await click('选择 IOM.L13')
    await click('拔出卡件')
    await input('阵列机型', '3000-v6-sas')
    assert.equal(find('.dp-grid').querySelectorAll('button[data-slot]').length, 3)
    await click('保存设备')
    const [device] = actions.devices
    actions.networks = [{ id: 'n', name: '组网', deviceIds: [device.id, 'host'],
      links: [{ a: { deviceId: device.id, portId: device.ports[0].id }, b: { deviceId: 'host', portId: 'eth1' } }] }]
    await mount({})
    await click('编辑')
    await input('阵列机型', '5000-v6-sas')
    assert.match(find('[role=alert]').textContent, /已接线的板载口/)
    assert.equal(field('阵列机型').value, '3000-v6-sas')
  })

deviceTest('旧阵列选机型补齐空槽，已接端口的名称、ID 和状态均保留，可选择同名口换卡',
  async ({ mount, actions, field, find, input, click }) => {
    const ports = [{ id: 'p', name: 'B.IOM1.P0', link: 'down' }]
    actions.devices = [{ id: 'a', kind: 'array', name: '旧设备', address: '', model: 'OceanStor', ports }]
    actions.networks = [{ id: 'n', name: '组网', deviceIds: ['a', 'h'],
      links: [{ a: { deviceId: 'a', portId: 'p' }, b: { deviceId: 'h', portId: 'eth0' } }] }]
    await mount()
    await click('编辑')
    await input('阵列机型', '5000-v6-nvme')
    await click('选择 B.IOM1')
    assert.equal(field('卡件型号').disabled, false)
    assert.match(find('.md-port-tags').textContent, /已接线/)
    await click('保存设备')
    assert.deepEqual(actions.devices[0].ports, ports)
    assert.equal(actions.devices[0].slots.length, 12)
    assert.deepEqual(actions.devices[0].slots[7].portIds, ['p'])
  })

deviceTest('已接线四口卡可换双口卡，复用 P0 与 P1；占用 P3 时指出具体组网和对端',
  async ({ mount, actions, field, find, input, click }) => {
    const { doradoDevice, doradoSetCard } = await import('../src/dorado-catalog.js')
    const array = doradoSetCard({ id: 'd', name: '双控阵列', kind: 'array', address: '',
      ...doradoDevice('5000-v6-nvme') }, 'B.IOM1', '25g-toe')
    const host = { id: 'h', name: '测试主机', kind: 'host', address: '', model: '',
      ports: [0, 1].map(i => ({ id: 'e' + i, name: 'ens2f' + i, link: 'unknown' })) }
    const wire = (p, i) => ({ a: { deviceId: 'h', portId: host.ports[i].id },
      b: { deviceId: 'd', portId: array.ports[p].id } })
    const group = (name, p) => ({ id: 'n' + p, name, deviceIds: ['h', 'd'], links: [wire(0, 0), wire(p, 1)] })
    actions.devices = [array, host]
    actions.networks = [group('正常组网', 1), group('另一套组网', 3)]
    await mount()
    await click('编辑')
    await click('选择 B.IOM1')
    await input('卡件型号', '100g-eth')
    assert.match(find('.md-alert').textContent, /另一套组网.*B.IOM1.P3.*测试主机 ens2f1/)
    assert.equal(field('卡件型号').value, '25g-toe')
    await click('取消')
    actions.networks.pop()
    await mount()
    await click('编辑')
    await click('选择 B.IOM1')
    await input('卡件型号', '100g-eth')
    await click('保存设备')
    assert.deepEqual(actions.devices[0].ports.map(p => p.id), array.ports.slice(0, 2).map(p => p.id))
    assert.equal(actions.devices[0].slots.find(s => s.name === 'B.IOM1').type, '100G ETH')
  })
