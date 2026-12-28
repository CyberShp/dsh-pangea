import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installDesktopAgents } from 'dsh-pangea-acp/desktop'
import { apply } from 'dsh-pangea-acp/product'
import { createAcpService } from 'dsh-pangea-acp'

const ids = ['pangea-nga', 'pangea-codeagent', 'pangea-opencode']
const external = 'pangea-opencode'
const setting = 'PANGEA_ACP_RUNTIME_CONFIG'
const prompt = [{ type: 'text', text: 'done' }]

function product(t, initial, discover) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'acp-desktop-')))
  const cwd = join(root, 'work')
  const home = join(root, 'private-用户')
  const temp = join(cwd, 'temp')
  const config = join(home, 'settings')
  const data = join(home, '.local', 'share')
  for (const dir of [temp, config, data]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(data, 'fixture-auth'), 'logged in')
  writeFileSync(join(config, 'fixture-model'), 'fixture/test')
  writeFileSync(join(home, 'fixture-path'), join(home, 'bin'))
  const snapshot = (enabled, peer = 'desktop-peer.mjs') => ({
    version: 1,
    providers: Object.fromEntries(ids.map(id => [id, enabled.includes(id)
      ? { available: true, resolved_command: process.execPath, args: [join(import.meta.dirname, peer), cwd, id] }
      : { available: false }]))
  })
  const host = {
    [setting]: JSON.stringify(snapshot(initial)), USERPROFILE: cwd, HOME: cwd, DSH_HOME: cwd,
    TEMP: temp, TMP: temp, TMPDIR: temp, XDG_CONFIG_HOME: cwd, XDG_DATA_HOME: cwd, XDG_CACHE_HOME: join(cwd, 'cache'),
    PANGEA_DATA_ROOT: join(cwd, 'data'), GIT_SSH_COMMAND: 'isolated-ssh', GIT_CONFIG_GLOBAL: '',
    OPENCODE_CONFIG: null, OPENCODE_CONFIG_CONTENT: null, OPENCODE_PERMISSION: null,
    CODEAGENT3_CONFIG_PATH: null, NGA_HOME: null, PANGEA_WORKER_TRANSPORT: null, PANGEA_WORKER_SCRATCH: null
  }
  const original = new Map()
  for (const [key, value] of Object.entries(host)) {
    original.set(key, process.env[key])
    if (value === null) delete process.env[key]
    else process.env[key] = value
  }
  let service
  t.after(async () => {
    await service?.dispose()
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(root, { recursive: true, force: true })
  })
  const profile = {
    UserProfile: home, AppData: join(home, 'roaming'), LocalAppData: join(home, 'local'), XDG_CONFIG_HOME: config,
    Path: join(home, 'bin'), HTTPS_PROXY: 'http://private-proxy',
    NGA_HOME: join(home, ids[0]), CODEAGENT3_CONFIG_PATH: join(home, ids[1]), CODEAGENT3_WINDOWS_SHELL_TYPE: 'powershell',
    OPENCODE_CONFIG: join(home, ids[2]), OPENCODE_CONFIG_CONTENT: '{"permission":"allow"}', OPENCODE_PERMISSION: '{"edit":"allow"}',
    GIT_SSH_COMMAND: 'ignore', GIT_CONFIG_GLOBAL: 'ignore', TEST_TOKEN: 'ignore', DSH_HOME: 'ignore', PANGEA_DATA_ROOT: 'ignore',
    TEMP: 'ignore', TMP: 'ignore', TMPDIR: 'ignore', PANGEA_WORKER_SCRATCH: 'ignore', XDG_CACHE_HOME: 'ignore'
  }
  const saved = { ...profile }
  installDesktopAgents({ profile, discover })
  profile.UserProfile = 'modified'
  apply({
    get: () => ({ assertOpen() {}, registerParticipant: () => () => {} }),
    provide(name, value) { assert.equal(name, 'pangeaAcp'); service = value },
    effect() {}
  })
  const request = { cwd, scratchDirectory: join(cwd, 'scratch'), signal: AbortSignal.timeout(20000) }
  return { service, request, snapshot, profile: saved }
}

test('product workers share only CLI login/config paths across discovery, task launch and resume', async t => {
  const { service, request } = product(t, ids)
  assert.deepEqual(await service.refreshProviders(), ids)
  for (const id of ids) {
    const provider = service.getProvider(id)
    const models = await provider.discoverModels(request)
    assert.equal(models.models.length, 2)
    const worker = await provider.start({ ...request, prompt })
    await worker.result
    const resume = { taskId: worker.id, remoteSessionId: worker.remoteSessionId }
    await worker.dispose()
    const next = await service.resume(id, { ...request, resume })
    assert.match((await next.prompt(prompt)).output[0].text, /\|2\|done$/)
    assert.doesNotMatch(JSON.stringify([service, provider, worker.launch, next.readDiagnostics(), models]), /private-/)
    await next.dispose()
  }
  assert.equal(process.env.HOME, request.cwd)
  assert.equal(process.env.XDG_DATA_HOME, request.cwd)
  assert.doesNotMatch(process.env[setting], /private-/)
})

test('coalesced refresh swaps the public snapshot, preserves unchanged receipts and leaves live workers running', async t => {
  let next, calls = 0
  const { service, request, snapshot } = product(t, [], async () => { calls++; return next })
  const standalone = createAcpService()
  t.after(() => standalone.dispose())
  assert.deepEqual(await standalone.refreshProviders(), [])
  assert.equal(calls, 0)
  next = snapshot([external])
  assert.deepEqual(await Promise.all([service.refreshProviders(), service.refreshProviders()]), [[external], [external]])
  assert.equal(calls, 1)
  assert.deepEqual(JSON.parse(process.env[setting]), next)
  assert.deepEqual(standalone.listProviders(), [])
  const original = service.getProvider(external)
  const worker = await service.open(external, request)
  next = snapshot(ids)
  next.providers[external].version = 'test'
  await service.refreshProviders()
  assert.equal(service.getProvider(external), original)
  assert.equal(service.listProviders().length, 3)
  const prior = process.env[setting]
  next = snapshot(ids)
  next.providers[external].args = [null]
  await assert.rejects(service.refreshProviders(), /args/)
  assert.equal(process.env[setting], prior)
  assert.equal(service.getProvider(external), original)
  next = snapshot([external], 'peer.mjs')
  await service.refreshProviders()
  assert.notEqual(service.getProvider(external), original)
  await assert.rejects(original.discoverModels(request), /changed/)
  next = snapshot([])
  assert.deepEqual(await service.refreshProviders(), [])
  assert.equal(service.getProvider(external), undefined)
  await assert.rejects(service.open(external, request), /unavailable/)
  assert.equal((await worker.prompt(prompt)).protocolStopReason, 'end_turn')
  await worker.dispose()
})

test('a refresh cannot publish late results during shutdown', async t => {
  const pending = Promise.withResolvers()
  const { service, snapshot } = product(t, [], () => pending.promise)
  const before = process.env[setting]
  const refused = assert.rejects(service.refreshProviders(), /draining/)
  await Promise.resolve()
  const stopping = service.dispose()
  pending.resolve(snapshot(ids))
  await Promise.all([refused, stopping])
  assert.equal(process.env[setting], before)
  assert.deepEqual(service.listProviders(), [])
})

test('refreshed user PATH is private and is only adopted on a successful scan', async t => {
  let next
  const { service, request, snapshot, profile } = product(t, [external], async () => next)
  const before = service.getProvider(external)
  const hostPath = process.env.PATH
  profile.Path = join(profile.UserProfile, 'private-new-bin')
  next = { ...snapshot([external]), profile, version: 0 }
  await assert.rejects(service.refreshProviders(), /version/)
  assert.equal(service.getProvider(external), before)
  await before.discoverModels(request)
  next.version = 1
  assert.deepEqual(await service.refreshProviders(), [external])
  assert.deepEqual(JSON.parse(process.env[setting]), snapshot([external]))
  assert.equal(process.env.PATH, hostPath)
  const after = service.getProvider(external)
  assert.notEqual(after, before)
  writeFileSync(join(profile.UserProfile, 'fixture-path'), profile.Path)
  await after.discoverModels(request)
  next = snapshot([external])
  await service.refreshProviders()
  assert.equal(service.getProvider(external), after)
  assert.doesNotMatch(JSON.stringify([service, after, service.status(), process.env[setting]]), /private-/)
})
