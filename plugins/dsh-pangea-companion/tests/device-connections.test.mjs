import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import ssh2 from 'ssh2'
import { prepareDeviceConnections } from '../src/execution/device-connections.js'
import { EnvironmentStore, endpointAlias } from '../src/execution/environment.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { SwitchProfileStore } from '../src/execution/switch-profiles.js'
import { LiveVerificationService } from '../src/live-verification.js'

const password = 'private-login-test'
const keyPhrase = 'private-phrase-test'
const account = { ip: '192.0.2.1', username: 'test', password, port: 22 }
const key = { ip: '192.0.2.2', username: 'test', auth_kind: 'key', key_path: '/fixture/key', passphrase: keyPhrase }
const secrets = /private-login-test|private-phrase-test|ciphertext|_encrypted/
const pair = {
  id: 'old', name: '旧双端', notes: '说明', firmware_version: '1.2.3',
  service_topology: '原组合业务', stimulus_playbook: '原组合手册',
  host: { ...account, default_workdir: '/fixture/host',
    protected: { mgmt_nics: ['eno1'], boot_disks: ['sda'], strict_isolation: true },
    test_resources: { data_nics: ['eth1'], allow_reboot: true } },
  array: { ...key, default_process: 'demo', default_log_paths: ['/fixture/log'] },
}
const draft = (kind, endpoint = account) => ({ kind, endpoint, id: (kind === 'switch' ? 'sw-' : 'env-') + randomUUID(),
  name: '新连接', create: true })
const edit = (row, kind, patch = {}) => ({ id: row.id, kind, name: row.name, updated_at: row.updated_at,
  endpoint: { ...row[kind], ...patch }, create: false })

async function setup(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pangea-connections-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const environments = new EnvironmentStore(path.join(dir, 'env.json'), { platform: 'linux' })
  const profiles = new SwitchProfileStore(environments)
  const ssh = new PangeaSshRuntime(environments)
  const live = new LiveVerificationService({ environments, ssh })
  const prepare = (...connectionDrafts) => prepareDeviceConnections({
    connectionDrafts, environments, profiles, ssh, liveVerification: live,
  })
  return { dir, environments, profiles, ssh, live, prepare }
}

test('实际 SSH 连接测试及采集预览不落盘，取消后不留临时账号或密钥文件', async t => {
  const { prepare, dir, live, environments, profiles } = await setup(t)
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const server = new ssh2.Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, c => {
    c.on('error', () => {})
    c.on('authentication', ctx => ctx.method === 'password' && ctx.password === password ? ctx.accept() : ctx.reject())
    c.on('ready', () => c.on('session', accept => accept().on('exec', accepted => {
      const stream = accepted()
      stream.write('fixture')
      stream.exit(0)
      stream.end()
    })))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const endpoint = { ...account, ip: '127.0.0.1', port: server.address().port }
  const h = draft('host', endpoint), a = draft('array', key), s = draft('switch', endpoint)
  const view = await prepare(h, a, s)
  assert.deepEqual(await view.test('host', h.id), { connected: true })
  assert.deepEqual(await view.test('switch', s.id), { connected: true })
  assert.deepEqual(live.getLocks(), {})
  assert.equal((await view.environments.list()).length, 2)
  assert.equal((await view.profiles.list()).length, 1)
  assert.doesNotMatch(JSON.stringify([await view.environments.list(), await view.profiles.list()]), secrets)
  assert.equal((await view.profiles.get(s.id)).switch.password, password)
  assert.equal(await view.environments.get(s.id), undefined)
  assert.equal((await view.ssh.resolve(endpointAlias(a.id, 'array'))).auth.passphrase, keyPhrase)
  assert.equal((await view.ssh.exec(endpointAlias(h.id, 'host'), 'echo fixture')).stdout, 'fixture')
  assert.deepEqual(await environments.list(), [])
  assert.deepEqual(await profiles.list(), [])
  assert.deepEqual(await readdir(dir), [])
})

test('已有双端分别更新，凭据原样加密保留，业务参数、权限和另一端的默认信息不丢失', async t => {
  const { prepare, environments, live } = await setup(t)
  const old = await environments.save(pair)
  const [before] = await environments.readRaw()
  const view = await prepare(edit(old, 'host', { default_workdir: '/new' }), { ...edit(old, 'array'), firmware_version: '1.2.4' })
  assert.doesNotMatch(JSON.stringify(await view.environments.get(old.id)), secrets)
  assert.equal((await view.environments.getResolved(old.id)).array.passphrase, keyPhrase)
  assert.equal((await environments.get(old.id)).host.default_workdir, '/fixture/host')
  const result = await view.commit(async () => {
    assert.ok(live.getEnvironmentLock(old.id))
    assert.equal((await environments.get(old.id)).host.default_workdir, '/new')
    return { revision: 4 }
  })
  assert.deepEqual(result, { revision: 4 })
  const [after] = await environments.readRaw()
  assert.deepEqual(after.array, before.array)
  assert.deepEqual(after.host, { ...before.host, default_workdir: '/new' })
  assert.equal(after.firmware_version, '1.2.4')
  assert.equal(after.service_topology, pair.service_topology)
  assert.equal(after.stimulus_playbook, pair.stimulus_playbook)
  assert.notEqual(after.updated_at, before.updated_at)
  assert.deepEqual(live.getLocks(), {})
  await assert.rejects(prepare(edit(old, 'host')), { statusCode: 409 })
  await assert.rejects(view.commit(assert.fail), { statusCode: 409 })
})

test('修改地址或身份不借用密码、私钥口令或其他目标的测试资源，仍能显式使用私钥路径', async t => {
  const { prepare, environments } = await setup(t)
  const old = await environments.save(pair)
  for (const change of [{ ip: '192.0.2.44' }, { username: 'test2' }, { port: 2222 }]) {
    await assert.rejects(prepare(edit(old, 'host', change)), { statusCode: 400 })
    const test = await prepare(edit(old, 'array', change))
    const auth = (await test.ssh.resolve(endpointAlias(old.id, 'array'))).auth
    assert.deepEqual(auth, { kind: 'key', keyPath: key.key_path })
  }
  const move = await prepare(edit(old, 'host', { ip: '192.0.2.44', password: 'changed' }))
  await move.commit(async () => true)
  const final = await environments.getResolved(old.id)
  assert.equal(final.host.password, 'changed')
  assert.equal(final.host.protected.strict_isolation, true)
  assert.equal(final.array.protected.strict_isolation, true)
  assert.equal(final.array.test_resources, undefined)
  assert.equal(final.host.test_resources, undefined)
  assert.equal(final.host.default_workdir, undefined)
  assert.equal(final.array.default_process, 'demo')
  assert.equal(final.array.passphrase, keyPhrase)
  assert.equal(final.service_topology, undefined)
  assert.equal(final.stimulus_playbook, undefined)
})

test('保存设备或交换机文件失败恢复先前密文，不留新增连接，不重复覆盖并发写入', async t => {
  const { prepare, environments, profiles, live, dir } = await setup(t)
  const old = await environments.save(pair)
  const before = await readFile(environments.file)
  const h = draft('host'), s = draft('switch')
  const view = await prepare(edit(old, 'host', { password: 'changed' }), h, s)
  await assert.rejects(view.commit(async () => {
    assert.equal((await environments.getResolved(old.id)).host.password, 'changed')
    assert.ok(await profiles.get(s.id))
    await assert.rejects(new EnvironmentStore(environments.file).remove(old.id), { statusCode: 409 })
    await assert.rejects(new SwitchProfileStore(environments).save({ name: '同时保存', switch: account }), { statusCode: 409 })
    throw Object.assign(new Error('拓扑版本冲突'), { statusCode: 409 })
  }), /拓扑版本冲突/)
  assert.deepEqual(await readFile(environments.file), before)
  assert.deepEqual(await profiles.list(), [])
  assert.deepEqual(live.getLocks(), {})
  const original = profiles.write
  profiles.write = async () => { throw new Error('写入失败') }
  await assert.rejects(view.commit(assert.fail), /写入失败/)
  profiles.write = original
  assert.deepEqual(await readFile(environments.file), before)
  assert.deepEqual((await readdir(dir)).sort(), ['.env-secret.key', 'env.json'])
  await view.commit(async () => true)
  assert.ok(await profiles.get(s.id))
  assert.equal((await environments.getResolved(h.id)).host.password, password)
  assert.doesNotMatch(await readFile(profiles.file, 'utf8'), /private-login-test/)
})

test('不同连接并发修改可保留，同一连接冲突拒绝提交，活跃核验与 SSH 测试占用互斥', async t => {
  const { prepare, environments, profiles, live, ssh } = await setup(t)
  const old = await environments.save(pair)
  const first = await prepare(edit(old, 'host', { password: 'first' }))
  const late = await prepare(edit(old, 'host', { password: 'late' }))
  const other = await environments.save({ name: '另一台', host: { ...account, ip: '192.0.2.47' } })
  const owner = 'active-verification'
  const locks = live.acquireLocks({ id: 'other', host: old.host }, owner)
  await assert.rejects(first.test('host', old.id), { statusCode: 409 })
  await assert.rejects(first.commit(assert.fail), { statusCode: 409 })
  assert.ok(live.getEnvironmentLock('other'))
  live.releaseLocks(locks, owner)
  await first.commit(async () => true)
  await assert.rejects(late.commit(assert.fail), { statusCode: 409 })
  assert.equal((await environments.getResolved(old.id)).host.password, 'first')
  assert.ok(await environments.get(other.id))
  const saved = await profiles.save({ name: '交换机', switch: account })
  const stale = await prepare(edit(saved, 'switch'))
  await profiles.save({ ...saved, name: '交换机2', switch: { ...account, password: 'second' } })
  await assert.rejects(stale.commit(assert.fail), { statusCode: 409 })
  assert.equal((await profiles.get(saved.id)).switch.password, 'second')
  let seen
  ssh.test = async (endpoint, signal) => {
    seen = { signal, password: endpoint.password, occupied: !!live.getEnvironmentLock(old.id) }
    throw new Error('private-login-test')
  }
  const current = await prepare()
  const controller = new AbortController()
  await assert.rejects(current.test('host', old.id, controller.signal), err => err.statusCode === 502 && !secrets.test(err.message))
  assert.deepEqual(seen, { signal: controller.signal, password: 'first', occupied: true })
  controller.abort()
  seen = null
  await assert.rejects(current.test('host', old.id, controller.signal))
  assert.equal(seen, null)
  assert.deepEqual(live.getLocks(), {})
})

test('拒绝密文、别名、越角色编辑、伪造创建和重复草稿，未采集的交换机绑定也禁止旧入口移除', async t => {
  const { prepare, environments, profiles } = await setup(t)
  const added = await environments.save({ name: '单端', host: account })
  for (const property of ['legacy_alias', 'password_encrypted', 'passphrase_encrypted', 'environment_id']) {
    await assert.rejects(prepare(draft('host', { ...account, [property]: 'private-login-test' })), { statusCode: 400 })
  }
  const h = draft('host')
  await assert.rejects(prepare(h, h), { statusCode: 400 })
  await assert.rejects(prepare({ ...h, id: 'env-invalid' }), { statusCode: 400 })
  await assert.rejects(prepare({ ...h, id: added.id }), { statusCode: 409 })
  await assert.rejects(prepare({ ...edit(added, 'host'), kind: 'array' }), { statusCode: 409 })
  const sw = await profiles.save({ name: '交换机', switch: account })
  const topology = { read: async () => ({ devices: [{ name: 'CE', kind: 'switch', connectionIds: [sw.id] }] }) }
  await assert.rejects(profiles.remove(sw.id, topology), { statusCode: 409 })
})

test('旧格式连接没有时间戳也可预览并迁移，失败时精确还原原文件', async t => {
  const { prepare, dir, environments } = await setup(t)
  const raw = JSON.stringify({ version: 2, environments: [{ id: 'legacy', name: '旧连接', host: account }] })
  await writeFile(environments.file, raw)
  const change = { id: 'legacy', create: false, name: '已编辑', kind: 'host',
    endpoint: { ip: account.ip, username: account.username } }
  const view = await prepare(change)
  assert.equal((await view.environments.getResolved('legacy')).host.password, password)
  assert.deepEqual(await readdir(dir), ['env.json'])
  await assert.rejects(view.commit(async () => { throw new Error('取消') }), /取消/)
  assert.equal(await readFile(environments.file, 'utf8'), raw)
  await view.commit(async () => true)
  assert.doesNotMatch(await readFile(environments.file, 'utf8'), /private-login-test/)
  assert.equal((await environments.getResolved('legacy')).host.password, password)
})
