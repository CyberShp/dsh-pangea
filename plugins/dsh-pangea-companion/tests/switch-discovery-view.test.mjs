import assert from 'node:assert/strict'
import test from 'node:test'
import { createManualDevices } from '../src/manual-devices.js'

const ip = '192.0.2.80'
const saved = {
  id: 'A', name: '交换机 A',
  switch: { ip, username: 'test', port: 22, auth_kind: 'password', has_password: true },
}
const report = {
  collectedAt: '2026-12-26T10:00:00Z',
  ports: [
    { name: '25GE1/0/1', link: 'up', neighbors: [{ systemName: 'Linux-01', portId: 'ens2f0', chassisId: 'chassis-a' }],
      macs: ['02:00:00:00:00:81'] },
    { name: '25GE1/0/2', link: 'down', neighbors: [], macs: [] },
  ],
}

function deviceTest(name, run) {
  test(name, async t => {
    let Window
    try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw error
      return t.skip('React DOM test dependencies not installed')
    }
    const window = new Window({ url: 'http://localhost/' })
    Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const container = document.body.appendChild(document.createElement('div'))
    const root = createRoot(container)
    t.after(async () => { await act(async () => root.unmount()); await window.happyDOM.close() })
    const calls = []
    const state = { profiles: [], environments: [], saved: [], devices: [] }
    const request = async (path, options) => {
      const input = options.body ? JSON.parse(options.body) : null
      calls.push({ path, input })
      if (!input) return { profiles: state.profiles, environments: state.environments }
      if (input.action === 'test_device_connection') return { status: 'ok', result: { connected: true } }
      if (state.fail) throw new Error('连接未成功')
      if (input.action === 'collect_switch') return state.report || report
      if (input.action === 'lookup_switch_mac') return state.lookup(input,options.signal)
      if (input.action === 'collect_dorado' || input.action === 'collect_host') return state.collect(input)
      throw new Error('unexpected request')
    }
    const Panel = createManualDevices(React, request)
    const props = {
      active: true,
      onSave(devices, drafts) {
        if (state.saveFail) throw new Error('保存冲突')
        state.saved.push({ devices, drafts })
        state.devices = devices
        render()
      },
    }
    const render = () => root.render(h(Panel, { ...props, devices: state.devices }))
    const mount = patch => act(async () => { Object.assign(props, patch); render() })
    const find = selector => container.querySelector(selector)
    const field = label => find('[aria-label="' + label + '"]')
    const input = (label, value) => act(async () => {
      const el = field(label)
      assert.equal(el?.disabled, false, label)
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
      el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
    const click = text => act(async () => {
      const button = [...container.querySelectorAll('button')].find(el => el.textContent.trim() === text)
      assert.equal(button?.disabled, false, text)
      button.click()
    })
    await run({ mount, find, calls, state, field, input, click })
  })
}

deviceTest('已保存的手动交换机可切换到已有 SSH 连接，筛选所有物理口，转回手动保留接线身份',
  async ({ mount, find, calls, state, input, click }) => {
    const second = { id: 'B', name: '交换机 B', switch: { ...saved.switch, ip: '192.0.2.81' } }
    state.profiles = [second, saved]
    state.devices = [{ id: 'ce1', kind: 'switch', name: '业务交换机', model: '', address: ip,
      ports: [{ id: 'wired', name: '25GE1/0/1', link: 'down' }, { id: 'old', name: '25GE1/0/3', link: 'up' }] }]
    await mount()
    await click('编辑')
    assert.equal(calls.length, 0)
    await click('SSH 自动采集')
    assert.ok(calls[0].path.endsWith('?switch_profiles=1'))
    await input('选择连接', 'B')
    await click('采集端口')
    assert.deepEqual(calls[1].input, { action: 'collect_switch', profile: { id: 'B', ip: second.switch.ip } })
    assert.match(find('.sw-list').textContent, /Linux-01.*ens2f0.*动态 MAC.*02:00:00:00:00:81/)
    assert.match(find('.sw-list').textContent, /本次未采到/)
    assert.match(find('[data-state=down]').textContent, /Down/)
    assert.match(find('.sw-slot').textContent, /25GE1\/0/)
    for (const search of ['LINUX-01', 'ens2f0', '00:81', 'chassis-a', 'Up']) {
      await input('筛选交换机端口', search)
      assert.match(find('.sw-list').textContent, /25GE1\/0\/1/)
      assert.doesNotMatch(find('.sw-list').textContent, /25GE1\/0\/2/)
    }
    await input('筛选交换机端口', 'nonexistent')
    assert.match(find('.sw-list').textContent, /没有匹配/)
    await input('筛选交换机端口', '')
    await click('保存设备')
    const first = state.devices[0]
    assert.deepEqual(first.connectionIds, ['B'])
    assert.equal(first.ports[0].id, 'wired')
    assert.equal(first.ports[2].id, 'old')
    assert.equal(first.ports[2].link, 'unknown')
    assert.equal(first.address, second.switch.ip)
    await click('编辑')
    state.fail = true
    await click('重新采集端口')
    assert.match(find('[role=alert]').textContent, /连接未成功/)
    assert.equal(find('[data-state=up]'), null)
    assert.equal(find('.sw-list').querySelectorAll('[data-state=unknown]').length, 3)
    assert.doesNotMatch(find('.sw-list').textContent, /Linux-01/)
    state.fail = false
    await click('重新采集端口')
    assert.ok(find('[data-state=up]'))
    await click('手动建档')
    assert.equal(find('.sw-list'), null)
    await click('保存设备')
    const manual = state.devices[0]
    assert.deepEqual(manual.connectionIds, [])
    assert.equal(manual.switchDiscovery, undefined)
    assert.deepEqual(manual.ports.map(p => p.id), first.ports.map(p => p.id))
    assert.ok(manual.ports.every(p => p.link === 'unknown' && !p.switchObserved))
  })

deviceTest('展示聚合与计数，在线反查 MAC 不改写接线，筛选改变后丢弃过期结果',
  async ({ mount, state, field, click, input, calls, find }) => {
    state.report = structuredClone(report)
    const mac = '02:00:00:00:00:09'
    Object.assign(state.report.ports[0], {
      trunk:'Eth-Trunk9', trunkState:'Selected', trunkMacs:[mac],
      vlan:{type:'trunk', pvid:205, allowed:'205 300 to 310'},
      lacp:{actorSystem:mac, actorPort:7, partnerSystem:'02:00:00:00:00:02', partnerPort:1},
      stats:{speedMbps:25000, duplex:'FULL', flowControl:'ON', rxBytes:'9801259547777777555', txErrors:0, crc:4},
    })
    await mount({initialKind:'switch'})
    await click('SSH 自动采集')
    await input('连接名称','CE-A')
    await input('管理地址',ip)
    await input('用户名','operator')
    await input('SSH 密码','sample-secret')
    await click('采集端口')
    const scan = calls.at(-1).input
    const detail = find('.sw-facts')
    assert.match(detail.querySelector('summary').textContent,/Eth-Trunk9 Selected.*PVID 205.*25 Gbit.*CRC 4/)
    assert.match(detail.textContent,/02:00:00:00:00:02 \/ 1.*205 300 to 310.*9801259547777777555.*发送错包0/)
    assert.equal(detail.querySelector('[data-error=true]').textContent,'4')
    for (const term of ['Eth-Trunk9','205','0200-0000-0009']) {
      await input('筛选交换机端口',term)
      assert.equal(find('.sw-list').querySelectorAll('.sw-record:not(.sw-head)').length,1)
    }
    assert.equal(calls.at(-1).input,scan)
    state.lookup = () => ({mac,entries:[{port:'Eth-Trunk9',vlan:'205/-/-',type:'dynamic',aggregate:true}]})
    await click('在线查 MAC')
    assert.deepEqual(calls.at(-1).input,{...scan, action:'lookup_switch_mac', mac})
    assert.match(find('.sw-answer').textContent,/Eth-Trunk9.*205.*仅定位到聚合组/)
    state.lookup = () => ({mac,entries:[]})
    await click('在线查 MAC')
    assert.match(find('.sw-answer').textContent,/未查到/)
    let signal, finish
    state.lookup = (_,s) => { signal=s; return new Promise(resolve=>{finish=resolve}) }
    await click('在线查 MAC')
    await input('筛选交换机端口','')
    assert.equal(signal.aborted,true)
    finish({mac,entries:[]})
    await input('筛选交换机端口','25GE')
    assert.equal(find('.sw-answer'),null)
    assert.ok(field('筛选交换机端口'))
    await click('保存设备')
    assert.deepEqual(state.devices[0].ports[0].switchObserved.macs, report.ports[0].macs)
    assert.ok(!JSON.stringify(state.devices).includes('sample-secret'))
  })

deviceTest('交换机在设备页测试、采集、取消均不提前创建连接，密码和私钥口令只进入临时请求',
  async ({ mount, state, field, click, input, calls, find }) => {
    await mount({ initialKind: 'switch', active: false })
    await click('SSH 自动采集')
    assert.equal(calls.length, 0)
    await mount({ active: true })
    assert.ok(find('[data-testid=mt-device-save]').disabled)
    await input('设备名称', '业务交换机')
    await input('连接名称', ' CE-A ')
    await input('管理地址', ip)
    await input('用户名', 'operator')
    await input('SSH 端口', '2022')
    assert.equal(field('SSH 密码').type, 'password')
    await input('SSH 密码', 'sample-secret')
    await click('测试连接')
    const { id, connectionDrafts } = calls[1].input
    assert.match(id, /^sw-[a-f0-9-]+$/)
    assert.deepEqual(connectionDrafts, [{ kind: 'switch', create: true, id, name: 'CE-A',
      endpoint: { ip, port: 2022, username: 'operator', auth_kind: 'password', password: 'sample-secret' } }])
    assert.match(find('.dc-editor').textContent, /SSH 连接成功/)
    await click('采集端口')
    assert.deepEqual(calls[2].input, { action: 'collect_switch', profile: { id, ip }, connectionDrafts })
    await input('认证方式', 'key')
    await input('私钥路径', '/mock/key')
    await input('私钥口令', 'sample-phrase')
    assert.ok(find('[data-testid=mt-device-save]').disabled)
    await click('重新采集端口')
    const draft = calls[3].input.connectionDrafts[0]
    assert.deepEqual(draft.endpoint, { ip, port: 2022, username: 'operator', auth_kind: 'key',
      key_path: '/mock/key', passphrase: 'sample-phrase' })
    await click('取消')
    assert.equal(state.saved.length, 0)
    assert.equal(calls.length, 4)
    assert.equal(field('私钥口令'), null)
    assert.equal(find('.md-grid'), null)
  })

deviceTest('主机可先建档再采集，保存冲突不丢草稿或生成另一条连接，改绑需更新观测',
  async ({ mount, state, field, click, input, calls, find }) => {
    await mount({ initialKind: 'host' })
    await input('设备名称', '主机甲')
    await click('SSH 自动采集')
    await input('管理地址', ip)
    await input('用户名', 'reader')
    await input('SSH 密码', 'sample-secret')
    state.saveFail = true
    await click('保存设备')
    assert.match(find('[role=alert]').textContent, /保存冲突/)
    assert.equal(field('SSH 密码').value, 'sample-secret')
    state.saveFail = false
    await click('保存设备')
    const { devices: [host], drafts: [draft] } = state.saved[0]
    assert.equal(calls.length, 1)
    assert.match(draft.id, /^env-[a-f0-9-]+$/)
    assert.equal(draft.endpoint.password, 'sample-secret')
    assert.deepEqual(host.connectionIds, [draft.id])
    assert.deepEqual(host.ports, [])
    assert.match(find('.md-readout').textContent, /尚未采集/)
    assert.doesNotMatch(JSON.stringify(host), /username|sample-secret|password|reader/)
    state.environments = [{ id: draft.id, name: '主机甲', host: { ip, username: 'reader', has_password: true, port: 22 } }]
    state.collect = () => ({ collectedAt: report.collectedAt,
      interfaces: [{ kind: 'physical', name: 'eth7', link: 'down', ips: [] }] })
    await click('编辑')
    assert.equal(field('SSH 密码').value, '')
    await click('采集主机信息')
    assert.deepEqual(calls.at(-1).input, { action: 'collect_host', profile: { id: draft.id, ip } })
    await input('SSH 密码', 'changed-secret')
    assert.ok(find('[data-testid=mt-device-save]').disabled)
    await click('重新采集主机信息')
    await click('保存设备')
    assert.equal(state.saved[1].drafts[0].create, false)
    assert.equal(state.saved[1].drafts[0].endpoint.password, 'changed-secret')
    assert.doesNotMatch(JSON.stringify(state.devices), /changed-secret|sample-secret|password|reader/)
    assert.equal(state.devices[0].ports[0].name, 'eth7')
  })

deviceTest('四控预览只绑定实际登录控，部分失败保留未确认的连接和其他控制器的采集结果',
  async ({ mount, state, click, input, calls, find }) => {
    await mount({ initialKind: 'array' })
    await input('设备名称', '阵列甲')
    await input('阵列机型', '5000-v6-nvme')
    await click('SSH 自动采集')
    for (let i = 1; i <= 4; i++) {
      if (i > 1) await click('添加控制器连接')
      await input('管理地址 ' + i, '192.0.2.' + i)
      await input('用户名 ' + i, 'reader')
      await input('SSH 密码 ' + i, 'sample-secret-' + i)
    }
    state.collect = ({ profiles }) => ({ collectedAt: report.collectedAt,
      warnings: ['连接 2 失败'], reports: ['B', null, 'A', 'D'].flatMap((controller, i) => controller ? [{
        profileId: profiles[i].id, controller, ports: [{ controller, boardId: 0, slotPort: controller + '0-0',
          linkStatus: 'LINK_UP', portId: '0x' + i, nic: 'eth0', nicMapping: 'explicit' }],
      }] : []) })
    await click('采集卡件和端口')
    const { profiles, connectionDrafts } = calls.at(-1).input
    assert.deepEqual(profiles, connectionDrafts.map(d => ({ id: d.id, ip: d.endpoint.ip })))
    assert.match(find('.md-scan').textContent, /登录控 A\/B\/D.*连接 1 → B 控.*连接 2 → 登录控未确认.*连接 3 → A 控.*连接 2 失败/)
    assert.equal(state.saved.length, 0)
    await click('保存设备')
    const { devices: [array], drafts } = state.saved[0]
    assert.deepEqual(drafts, connectionDrafts)
    assert.deepEqual(array.connectionIds, profiles.map(p => p.id))
    assert.deepEqual(array.discovery.profiles.map(p => p.controller), ['B', undefined, 'A', 'D'])
    assert.doesNotMatch(JSON.stringify(array), /sample-secret|password|username|reader/)
  })
