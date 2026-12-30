import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ssh2 from 'ssh2'
import { EnvironmentStore } from '../src/execution/environment.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { liveVerificationRouteHandler } from '../src/index.js'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'

const { Server: SshServer } = ssh2

async function startMockSsh() {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  })
  const server = new SshServer({ hostKeys: [privateKey] }, client => {
    client.on('error', () => {})
    client.on('authentication', ctx => ctx.accept())
    client.on('ready', () => {
      client.on('session', accept => {
        const session = accept()
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec()
          if (info.command.includes('PANGEA_PREFLIGHT_OK')) stream.write('PANGEA_PREFLIGHT_OK\n')
          else stream.write(`ok:${info.command}\n`)
          stream.exit(0)
          stream.end()
        })
      })
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    port: server.address().port,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

test('unified gateway enforces network protection without any knowledge pack or trainer endpoints', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'companion-gateway-'))
  const sshSrv = await startMockSsh()
  try {
    const dataRoot = path.join(tempDir, 'pangea-data')
    const envStore = new EnvironmentStore(path.join(tempDir, 'environments.json'), { platform: 'linux' })
    const env = await envStore.save({
      name: 'Dual-NIC Host',
      host: {
        ip: '127.0.0.1',
        port: sshSrv.port,
        username: 'root',
        auth_kind: 'password',
        password: 'pw',
        protected: { mgmt_nics: ['eth0'] },
        test_resources: { data_nics: ['ens2f0'] },
      },
    })
    const sshRuntime = new PangeaSshRuntime(envStore)
    const service = new LiveVerificationService({
      environments: envStore,
      ssh: sshRuntime,
      runWorker: async ({ gatewayUrl, gatewayToken, inputPath, prompt }) => {
        const input = JSON.parse(await readFile(inputPath, 'utf8'))
        assert.equal(input.knowledge_catalog, undefined)
        assert.ok(input.domain_presets.length > 0)
        assert.doesNotMatch(prompt, /knowledge_catalog|card_feedback|obsolete-override/)
        const post = async (route, body) => {
          const r = await fetch(`${gatewayUrl}${route}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gatewayToken}` },
            body: JSON.stringify(body),
          })
          return { status: r.status, body: await r.json() }
        }
        // Locked in PROBE_READONLY before register-cleanup
        const beforeArm = await post('/exec', { target: 'host', command: 'ip link set ens2f0 down' })
        assert.equal(beforeArm.status, 403)
        assert.equal(beforeArm.body.code, 'PHASE_READONLY_LOCKED')

        // Unlock ARMED
        const reg = await post('/register-cleanup', { target: 'host', command: 'ip link set ens2f0 up', description: 'restore ens2f0' })
        assert.equal(reg.status, 200)
        assert.equal(reg.body.phase, 'armed')

        // Protected mgmt NIC still blocked in ARMED
        const mgmtBlocked = await post('/exec', { target: 'host', command: 'ip link set eth0 down' })
        assert.equal(mgmtBlocked.status, 403)
        assert.equal(mgmtBlocked.body.code, 'PROTECTED_MGMT_NIC')

        // Whitelisted data NIC allowed in ARMED
        const dataAllowed = await post('/exec', { target: 'host', command: 'ip link set ens2f0 down' })
        assert.equal(dataAllowed.status, 200)

        return {
          summary: '统一网关验证通过',
          card_feedback: [{ card_id: 'obsolete' }],
          items: [{
            target_key: 'CASE-NIC-1',
            verdict: 'excluded',
            hits: '',
            evidence_command_ids: [dataAllowed.body.command_id],
            observed_behavior: 'ens2f0 闪断白名单放行，eth0 管理口拦截',
            cleanup_verified: true,
          }],
        }
      },
    })

    const started = await service.start({
      dataRoot,
      mode: 'direct_risk',
      knowledge_pack_dir: path.join(tempDir, 'obsolete-override'),
      environment_id: env.id,
      targets: [{ target_key: 'CASE-NIC-1', title: '网卡白名单', kind: 'case' }],
    })
    const active = [...service.active.values()][0]
    if (active) await active.done
    const done = await service.readRecord(dataRoot, started.id)
    assert.equal(done.status, 'completed', done.error)
    assert.equal(Object.hasOwn(done, 'knowledge_pack_dir'), false)
    assert.equal(Object.hasOwn(done, 'recorded_card_feedback'), false)

    const invokeRoute = async (method, body, runtime = null) => {
      let payload = null
      let statusCode = 0
      const req = {
        method,
        url: '/api/pangea-companion/live-verification',
        headers: { host: 'localhost', origin: 'http://localhost' },
        async *[Symbol.asyncIterator]() {
          if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
        },
      }
      const res = {
        writeHead(code) { statusCode = code },
        end(raw) { payload = JSON.parse(raw) },
      }
      await liveVerificationRouteHandler(req, res, service, null, runtime, { resolveRoot: async () => dataRoot })
      return { statusCode, payload }
    }

    for (const action of ['save-settings', 'sync-official-pack', 'resolve-conflict', 'export-local-bundle',
      'extract-card', 'preview-card', 'open-trainer', 'trainer-history', 'trainer-prompt', 'trainer-cancel', 'trainer-handoff']) {
      const result = await invokeRoute('POST', { action })
      assert.equal(result.statusCode, 400, action)
      assert.match(result.payload.error, /unknown live-verification action/)
    }
  } finally {
    await sshSrv.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('device SSH and verification use the same user key and report a missing local key without disclosing its path', async t => {
  const { mkdir } = await import('node:fs/promises')
  const { installDesktopUserProfile } = await import('../src/desktop-user.js')
  const { environmentToVerifyTopology } = await import('../src/pangea-verify-bridge.js')
  const { endpointHost } = await import('../src/execution/ssh.js')
  const home = await mkdtemp(path.join(tmpdir(),'device-key-home-'))
  t.after(() => rm(home, {force:true,recursive:true}))
  t.after(installDesktopUserProfile({USERPROFILE:home,HOME:path.join(home,'other-home')}))
  const file = path.join(home,'.ssh','lab')
  await mkdir(path.dirname(file))
  const { privateKey } = generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs1', format:'pem'}})
  await writeFile(file,privateKey,{mode:0o600})
  const server = await startMockSsh()
  t.after(() => server.close())
  const {mod} = await loadPangeaVerify()
  const ssh = new PangeaSshRuntime()
  const endpoint = {ip:'127.0.0.1',port:server.port,username:'fixture',auth_kind:'key',key_path:'~/.ssh/lab'}
  const topology = ep => environmentToVerifyTopology({host:ep,array:ep}, {host:endpointHost(ep),array:endpointHost(ep)})
  for (const key_path of ['~/.ssh/lab', file]) {
    const host = {...endpoint,key_path}
    assert.equal((await ssh.test(host)).connected,true)
    const topo = topology(host)
    assert.equal(topo.nodes.host.ssh.key_path,file)
    assert.equal(topo.nodes.array.ssh.key_path,file)
    const client = await new mod.SshTransport(topo).openNodeClient('host')
    client.end()
  }
  const missing = {...endpoint,key_path:'~/.ssh/private-missing-name'}
  const unreadable = err => err.code === 'LOCAL_SSH_KEY_UNREADABLE' && !err.message.includes('private-missing-name')
  await assert.rejects(ssh.test(missing),unreadable)
  await assert.rejects(new mod.SshTransport(topology(missing)).openNodeClient('host'),unreadable)
  assert.equal((await ssh.test({...missing,auth_kind:'password',password:'fixture'})).connected,true)
})

test('management NIC statistics and driver queries agree across both checks, writes stay blocked', async () => {
  const { checkRuntimeNetworkIsolation } = await import('../src/live-verification.js')
  const {mod} = await loadPangeaVerify()
  const node = {protected:{mgmt_nics:['eth0']},test_resources:{data_nics:['eth1']}}
  for (const [command,blocked] of [
    ['ethtool -S eth0',false], ['sudo ethtool -i eth0',false], ['ethtool -S eth1',false],
    ['ethtool -s eth0 speed 100',true], ['ethtool --change eth0 speed 100',true],
    ['sudo ethtool -r eth0',true], ['ethtool --reset eth0 flags all',true], ['ethtool -K eth0 tso off',true],
  ]) {
    for (const result of [checkRuntimeNetworkIsolation(command,node),mod.evaluateCommandSafety(command,{node,phase:'probe_readonly'})]) {
      assert.equal(result.blocked,blocked,command)
      if (blocked) assert.equal(result.code,'PROTECTED_MGMT_NIC',command)
    }
  }
})
