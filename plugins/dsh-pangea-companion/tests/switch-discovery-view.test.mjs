import assert from 'node:assert/strict'
import test from 'node:test'
import { createSwitchDiscovery } from '../src/switch-discovery-view.js'

const url = '/api/pangea-companion/environments'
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

function switchTest(name, run) {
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
    const state = { scans: 0, profiles: [], device: { id: 'ce1', kind: 'switch', name: '业务交换机', model: '', address: ip,
      ports: [{ id: 'wired', name: '25GE1/0/1', link: 'down' }, { id: 'old', name: '25GE1/0/3', link: 'up' }] } }
    const request = async (path, options) => {
      const input = options.body ? JSON.parse(options.body) : null
      calls.push({ path, input })
      if (!input) return { profiles: state.profiles }
      if (input.action === 'save_switch_profile') {
        const { ip, username, port, auth_kind, key_path } = input.switch
        return { profile: { id: input.id || 'new', name: input.name, switch: { ip, username, port, auth_kind, key_path } } }
      }
      if (input.action === 'delete_switch_profile') return { removed: true }
      if (input.action === 'collect_switch') {
        if (state.fail) throw new Error('交换机连接未成功')
        return report
      }
      throw new Error('unexpected request')
    }
    const Panel = createSwitchDiscovery(React, request)
    const props = {
      active: true, locked: false,
      onScan() { state.scans++ },
      onMode(pending) { state.pending = pending },
      manual: () => h('div', { className: 'manual' }, state.device.ports.map(p => p.name).join(' ')),
      change(patch) { state.device = { ...state.device, ...patch }; render() },
      setCollecting(value) { props.locked = value; render() },
    }
    const render = () => root.render(h(Panel, { ...props, device: state.device }))
    const mount = patch => act(async () => { Object.assign(props, patch); render() })
    const find = selector => container.querySelector(selector)
    const field = label => find('[aria-label="' + label + '"]')
    const input = (label, value) => act(async () => {
      const el = label === '认证方式' ? find('.sw-form select') : field(label)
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

switchTest('手动不请求，选择已有交换机采集并筛选 LLDP / MAC，转回手动保留布线端口且清空采集状态',
  async ({ mount, find, calls, state, field, input, click }) => {
    const second = { id: 'B', name: '交换机 B', switch: { ...saved.switch, ip: '192.0.2.81' } }
    state.profiles = [second, saved]
    await mount()
    await click('手动维护')
    assert.match(find('.manual').textContent, /25GE1\/0\/1/)
    assert.deepEqual(calls, [])
    await click('SSH 自动采集')
    assert.equal(find('.manual'), null)
    assert.deepEqual(calls, [{ path: url + '?switch_profiles=1', input: null }])
    assert.equal(state.pending, true)
    assert.equal(field('交换机 SSH 连接').value, saved.id)
    await input('交换机 SSH 连接', 'B')
    await click('采集端口')
    const profile = { id: 'B', ip: second.switch.ip }
    assert.deepEqual(calls[1], { path: url, input: { action: 'collect_switch', profile } })
    assert.equal(state.scans, 1)
    assert.equal(state.pending, false)
    assert.deepEqual(state.device.switchDiscovery.profile, profile)
    assert.equal(state.device.address, profile.ip)
    assert.equal(state.device.ports[0].id, 'wired')
    assert.equal(state.device.ports[2].id, 'old')
    assert.equal(state.device.ports[2].link, 'unknown')
    assert.match(find('.sw-list').textContent, /Linux-01.*ens2f0.*动态 MAC.*02:00:00:00:00:81/)
    assert.match(find('[data-state=down]').textContent, /Down/)
    assert.match(find('.sw-list').textContent, /本次未采到/)
    for (const search of ['LINUX-01', 'ens2f0', '00:81', 'chassis-a', 'Up']) {
      await input('筛选交换机端口', search)
      assert.match(find('.sw-list').textContent, /25GE1\/0\/1/)
      assert.doesNotMatch(find('.sw-list').textContent, /25GE1\/0\/2/)
    }
    await input('筛选交换机端口', 'nonexistent')
    assert.match(find('.sw-list').textContent, /没有匹配/)
    const previous = state.device.ports.map(({ name, id }) => [name, id])
    await click('重新采集')
    assert.equal(state.scans, 2)
    await click('手动维护')
    assert.equal(find('.sw-list'), null)
    assert.ok(find('.manual'))
    assert.equal(state.device.switchDiscovery, undefined)
    assert.deepEqual(state.device.ports.map(({ name, id }) => [name, id]), previous)
    assert.ok(state.device.ports.every(p => p.link === 'unknown' && !p.switchObserved))
    assert.equal(calls.length, 3)
  })

switchTest('创建、编辑及删除 SSH 连接，密码和私钥口令只提交给保存接口', async ({ mount, state, field, click, input, calls, find }) => {
  await mount({ discardDefaults: true })
  await click('SSH 自动采集')
  await click('新增连接')
  await click('保存连接')
  assert.match(find('[role=alert]').textContent, /用户名/)
  assert.equal(calls.length, 1)
  await input('连接名称', ' CE-A ')
  await input('SSH 用户名', 'operator')
  await input('SSH 端口', '2022')
  assert.equal(field('SSH 密码').type, 'password')
  await input('SSH 密码', 'sample-secret')
  await click('保存连接')
  assert.deepEqual(calls[1], { path: url, input: { action: 'save_switch_profile', name: 'CE-A',
    switch: { ip, port: 2022, username: 'operator', auth_kind: 'password', password: 'sample-secret' } } })
  assert.equal(field('交换机 SSH 连接').value, 'new')
  assert.equal(state.pending, true)
  await click('编辑连接')
  assert.equal(field('SSH 密码').value, '')
  await input('认证方式', 'key')
  await input('私钥文件路径', '/mock/key')
  await input('私钥口令', 'sample-phrase')
  await click('保存连接')
  assert.deepEqual(calls[2], { path: url, input: { action: 'save_switch_profile', id: 'new', name: 'CE-A',
    switch: { ip, port: 2022, username: 'operator', auth_kind: 'key', key_path: '/mock/key', passphrase: 'sample-phrase' } } })
  assert.equal(field('交换机 SSH 连接').options.length, 2)
  await click('采集端口')
  assert.deepEqual(calls[3], { path: url, input: { action: 'collect_switch', profile: { id: 'new', ip } } })
  assert.deepEqual(state.device.ports.map(p => p.name), ['25GE1/0/1', '25GE1/0/2'])
  assert.ok(state.device.ports.every(p => p.switchObserved))
  assert.doesNotMatch(JSON.stringify(state.device), /sample-secret|sample-phrase|username|operator|key_path/)
  await click('手动维护')
  await click('SSH 自动采集')
  await click('删除连接')
  await click('取消删除')
  assert.equal(calls.length, 4)
  await click('删除连接')
  await click('确认删除连接')
  assert.deepEqual(calls[4], { path: url, input: { action: 'delete_switch_profile', id: 'new' } })
  assert.equal(field('交换机 SSH 连接').options.length, 1)
  assert.equal(state.pending, true)
})

switchTest('隐藏页不读连接，采集失败保留原端口和草稿，可直接重试', async ({ mount, find, state, calls, click }) => {
  state.profiles = [saved]
  state.fail = true
  const initial = structuredClone(state.device)
  await mount({ active: false })
  await click('SSH 自动采集')
  assert.equal(calls.length, 0)
  await mount({ active: true })
  await click('采集端口')
  assert.match(find('[role=alert]').textContent, /连接未成功/)
  assert.deepEqual(state.device, initial)
  assert.equal(state.pending, true)
  assert.equal(state.scans, 0)
  state.fail = false
  await click('采集端口')
  assert.equal(state.scans, 1)
  assert.equal(state.pending, false)
  assert.equal(find('[role=alert]'), null)
  assert.match(find('.sw-slot').textContent, /25GE1\/0/)
  state.fail = true
  await click('重新采集')
  assert.ok(state.device.switchDiscovery.failedAt)
  assert.equal(find('[data-state=up]'), null)
  assert.equal(find('[data-state=down]'), null)
  assert.equal(find('.sw-list').querySelectorAll('[data-state=unknown]').length, 3)
  assert.equal(find('.sw-list').textContent.includes('Linux-01'), false)
})
