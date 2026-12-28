import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceConnection } from '../src/device-connection.js'

const existing = {
  id: 'shared', name: '实验室', updated_at: '2026-12-26T20:00:00Z', firmware_version: '1.0',
  host: { ip: '192.0.2.10', username: 'runner', port: 22, auth_kind: 'password', has_password: true,
    default_workdir: '/sandbox', protected: { mgmt_ips: ['192.0.2.10'], mgmt_nics: ['eth0'], boot_disks: ['/dev/sda'], strict_isolation: true },
    test_resources: { port_slots: ['SLOT 2'], data_nics: ['eth1'], data_ips: [], paths: ['/sandbox'], block_devices: ['/dev/sdb'], processes: [], allow_reboot: false } },
  array: { ip: '192.0.2.20', username: 'array-user', port: 2022, auth_kind: 'key', key_path: '/key',
    has_passphrase: true, default_process: 'process', default_log_paths: ['/log'] },
}
const success = { status: 'ok', result: { connected: true } }

async function mount(t, props, reply = () => success) {
  let Window
  try { ({ Window } = await import(process.env.HAPPY_DOM_MODULE || 'happy-dom')) }
  catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND' || process.env.PANGEA_REQUIRE_DOM_TESTS === '1' || process.env.CI) throw e
    t.skip('React DOM test dependencies not installed')
    return
  }
  const window = new Window({ url: 'http://localhost/' })
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const calls = []
  const connection = createDeviceConnection(React, async (url, options) => {
    const input = options.body && JSON.parse(options.body)
    calls.push({ url, input, signal: options.signal })
    if (input) return reply(input)
    if (url.endsWith('?switch_profiles=1')) return { profiles: [{ id: 'sw-old', name: '交换机', switch: existing.host }] }
    return { environments: [existing, { id: 'host-only', name: '单端', host: { ...existing.host, username: 'operator' } }] }
  })
  let value
  const render = patch => React.act(async () => {
    Object.assign(props, patch)
    root.render(React.createElement(connection, { ...props, value, onChange: next => { value = next } }))
  })
  const field = label => document.querySelector('[aria-label="' + label + '"]')
  const click = label => React.act(async () => {
    assert.equal(field(label)?.disabled, false, label)
    field(label).click()
  })
  const set = (label, value) => React.act(async () => {
    const el = field(label)
    assert.equal(el?.disabled, false, label)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
    el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  t.after(async () => { await React.act(async () => root.unmount()); await window.happyDOM.close() })
  await render()
  return { field, render, click, set, calls, get value() { return value } }
}

test('手动建档和隐藏页不读取 SSH 列表，测试新建连接不写库，切回手动清空敏感草稿', async t => {
  const device = { id: 'h', kind: 'host', name: '实验主机', address: '' }
  const ui = await mount(t, { device })
  if (!ui) return
  const { calls, click, field, set } = ui
  assert.equal(calls.length, 0)
  assert.equal(ui.value.mode, 'manual')
  await click('SSH 自动采集')
  assert.equal(calls.length, 1)
  assert.equal(field('测试连接').disabled, true)
  await set('管理地址', '192.0.2.13')
  await set('用户名', 'user')
  await set('SSH 密码', '  spaced  ')
  await set('默认工作目录', '/run/test')
  await set('受保护管理网口', 'eth0， eth1')
  await set('系统盘', '/dev/vda')
  await set('测试网口', 'eth3')
  await click('严格隔离，仅允许使用指定的测试资源')
  assert.equal(ui.value.error, '')
  const [draft] = ui.value.connectionDrafts
  assert.match(draft.id, /^env-/)
  assert.equal(draft.name, '192.0.2.13')
  assert.equal(draft.create, true)
  assert.deepEqual(ui.value.profiles, [{ id: draft.id, ip: draft.endpoint.ip, name: draft.name }])
  assert.deepEqual(draft.endpoint.protected, { mgmt_nics: ['eth0', 'eth1'], mgmt_ips: [], boot_disks: ['/dev/vda'], strict_isolation: true })
  assert.deepEqual(draft.endpoint.test_resources.data_nics, ['eth3'])
  assert.equal(draft.endpoint.test_resources.allow_reboot, false)
  assert.equal(draft.endpoint.password, '  spaced  ')
  assert.equal(draft.endpoint.default_workdir, '/run/test')
  assert.equal(draft.endpoint.port, 22)
  await click('测试连接')
  assert.match(document.body.textContent, /SSH 连接成功/)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].input, { action: 'test_device_connection', id: draft.id, kind: 'host', connectionDrafts: [draft] })
  await set('SSH 端口', '65536')
  assert.match(ui.value.error, /SSH 端口/)
  assert.doesNotMatch(document.body.textContent, /SSH 连接成功/)
  await click('手动建档')
  assert.equal(ui.value.error, '')
  assert.deepEqual(ui.value.connectionDrafts, [])
  assert.deepEqual(ui.value.connectionIds, [])
  assert.deepEqual(ui.value.profiles, [])
  assert.equal(field('SSH 密码'), null)
  assert.equal(calls.length, 2)
  assert.deepEqual(device, { id: 'h', kind: 'host', name: '实验主机', address: '' })
})

test('复用双端记录只提交当前角色，保留资源和加密凭据，换账号不能复用密码', async t => {
  const ui = await mount(t, { active: false, device: { kind: 'host', hostDiscovery: { profile: { id: 'shared' } } } })
  if (!ui) return
  const { render, calls, click, set, field } = ui
  assert.equal(calls.length, 0)
  await render({ active: true })
  assert.deepEqual(ui.value.connectionIds, ['shared'])
  assert.equal(field('连接名称').disabled, true)
  assert.equal(field('SSH 密码').value, '')
  assert.match(field('SSH 密码').placeholder, /保留/)
  assert.deepEqual(ui.value.connectionDrafts, [])
  await click('测试连接')
  assert.deepEqual(calls.at(-1).input.connectionDrafts, [])
  await set('默认工作目录', '/tmp/desk')
  const [draft] = ui.value.connectionDrafts
  assert.equal(draft.create, false)
  assert.equal(draft.kind, 'host')
  assert.equal(draft.updated_at, existing.updated_at)
  assert.deepEqual(draft.endpoint.protected, existing.host.protected)
  assert.deepEqual(draft.endpoint.test_resources, existing.host.test_resources)
  assert.equal(Object.hasOwn(draft.endpoint, 'password'), false)
  assert.equal(Object.hasOwn(draft.endpoint, 'has_password'), false)
  assert.equal(Object.hasOwn(draft, 'firmware_version'), false)
  assert.doesNotMatch(JSON.stringify(draft), /array-user/)
  await set('用户名', 'new-user')
  assert.match(ui.value.error, /密码/)
  await set('SSH 密码', 'other')
  assert.equal(ui.value.error, '')
  await click('撤销修改')
  assert.deepEqual(ui.value.connectionDrafts, [])
  assert.equal(field('用户名').value, 'runner')
  assert.equal(field('SSH 密码').value, '')
  await set('选择连接', 'host-only')
  assert.deepEqual(ui.value.connectionIds, ['host-only'])
  assert.deepEqual(ui.value.connectionDrafts, [])
  assert.equal(field('用户名').value, 'operator')
})

test('多控阵列仅测试当前连接、不可复选、上限四条，保留固件和日志设置', async t => {
  const ui = await mount(t, { device: { kind: 'array' }, initialProfileId: 'shared' })
  if (!ui) return
  const { calls, click, set, field } = ui
  assert.equal(field('私钥路径 1').value, '/key')
  assert.equal(field('私钥口令 1').value, '')
  assert.match(field('私钥口令 1').placeholder, /保留/)
  assert.equal(field('选择连接 1').querySelector('option[value=host-only]'), null)
  await set('阵列固件版本 1', '2.0')
  assert.equal(ui.value.connectionDrafts[0].firmware_version, '2.0')
  assert.deepEqual(ui.value.connectionDrafts[0].endpoint.default_log_paths, ['/log'])
  assert.equal(ui.value.connectionDrafts[0].endpoint.default_process, 'process')
  await click('添加控制器连接')
  assert.equal(field('选择连接 2').querySelector('option[value=shared]').disabled, true)
  await set('管理地址 2', '192.0.2.21')
  await set('用户名 2', 'other')
  await set('认证方式 2', 'key')
  await set('私钥路径 2', '/new-key')
  await set('私钥口令 2', 'different')
  await click('测试连接 1')
  const [first, second] = ui.value.connectionDrafts
  assert.deepEqual(calls.at(-1).input.connectionDrafts, [first])
  assert.doesNotMatch(JSON.stringify(calls.at(-1).input), /different/)
  await click('测试连接 2')
  assert.deepEqual(calls.at(-1).input.connectionDrafts, [second])
  assert.equal(second.endpoint.passphrase, 'different')
  assert.equal(Object.hasOwn(second.endpoint, 'password'), false)
  await click('添加控制器连接')
  await click('添加控制器连接')
  assert.equal(field('添加控制器连接').disabled, true)
  assert.equal(ui.value.connectionIds.length, 4)
  await click('移除连接 2')
  assert.equal(ui.value.connectionIds.length, 3)
  assert.doesNotMatch(JSON.stringify(ui.value), /different/)
  await set('管理地址 1', '192.0.2.100')
  const [moved] = ui.value.connectionDrafts
  assert.equal(Object.hasOwn(moved, 'firmware_version'), false)
  assert.equal(Object.hasOwn(moved.endpoint, 'default_log_paths'), false)
  assert.equal(moved.endpoint.keep_passphrase, false)
  assert.match(document.body.textContent, /清除原目标的核验设置/)
})

test('交换机连接独立加载，密码与私钥互斥，不回显服务端异常中的敏感信息', async t => {
  const ui = await mount(t, { device: { kind: 'switch' } }, input => {
    if (input.connectionDrafts[0].endpoint.auth_kind === 'key') throw new Error('无法读取本机 SSH 私钥，请检查路径和文件权限')
    throw new Error('secret-echo')
  })
  if (!ui) return
  const { calls, click, set, field } = ui
  await click('SSH 自动采集')
  assert.match(calls[0].url, /switch_profiles=1$/)
  assert.equal(field('选择连接').querySelector('option[value=shared]'), null)
  assert.ok(field('选择连接').querySelector('option[value=sw-old]'))
  await set('管理地址', '192.0.2.12')
  await set('用户名', 'operator')
  await set('SSH 密码', 'secret-echo')
  const [draft] = ui.value.connectionDrafts
  assert.match(draft.id, /^sw-/)
  assert.equal(draft.kind, 'switch')
  assert.equal(Object.hasOwn(draft.endpoint, 'probe_tools'), false)
  await click('测试连接')
  assert.match(document.body.textContent, /连接失败/)
  assert.doesNotMatch(document.body.textContent, /secret-echo/)
  await set('认证方式', 'key')
  assert.match(ui.value.error, /私钥路径/)
  await set('私钥路径', '/auth/key')
  assert.equal(ui.value.error, '')
  assert.equal(field('SSH 密码'), null)
  await click('测试连接')
  assert.match(document.body.textContent, /无法读取本机 SSH 私钥/)
  assert.doesNotMatch(JSON.stringify(ui.value), /secret-echo/)
  await set('选择连接', 'sw-old')
  assert.deepEqual(ui.value.connectionDrafts, [])
})

test('取消连接测试会中止请求，迟到的成功回执不恢复绿灯', async t => {
  let finish
  const ui = await mount(t, { device: { kind: 'host', connectionIds: ['shared'] } }, () => new Promise(resolve => { finish = resolve }))
  if (!ui) return
  await ui.click('测试连接')
  assert.equal(ui.value.testing, true)
  await ui.click('停止测试')
  assert.equal(ui.calls.at(-1).signal.aborted, true)
  assert.equal(ui.value.testing, false)
  finish(success)
  await ui.render({})
  assert.doesNotMatch(document.body.textContent, /SSH 连接成功/)
})
