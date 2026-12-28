import test from 'node:test'
import assert from 'node:assert/strict'
import { sessionControllers } from './fixtures/native-session-controllers.mjs'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ssh2 from 'ssh2'
import { EnvironmentStore } from '../src/execution/environment.js'
import { PangeaSshRuntime } from '../src/execution/ssh.js'
import { LiveVerificationService } from '../src/live-verification.js'
import { liveVerificationRouteHandler } from '../src/index.js'
import {
  getPangeaVerifyBridgeStatus,
  inspectGitRepoStatus,
  loadPangeaVerify,
  validateKnowledgePackGitUrl,
} from '../src/pangea-verify-bridge.js'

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

test('Companion thin bridge injects read-only pangea-verify Knowledge Pack into LiveVerificationService and records Gate-4 feedback', async () => {
  const loaded = await loadPangeaVerify()
  assert.ok(loaded?.mod, 'expected sibling pangea-verify engine to be discoverable')

  const tempDir = await mkdtemp(path.join(tmpdir(), 'companion-pv-bridge-'))
  const sshSrv = await startMockSsh()
  try {
    const packDir = path.join(tempDir, 'intranet-kp')
    const dataRoot = path.join(tempDir, 'pangea-data')
    const pack = new loaded.mod.KnowledgePack(packDir)

    // Seed 1 formal attested card + 1 isolated draft card + 1 white-box CLI map
    await pack.saveDraft({
      id: 'raid.state.check',
      title: 'RAID 状态只读检查',
      domain: 'raid',
      intent: '检查阵列当前重构与降级状态',
      source_modules: ['src/raid'],
      required_roles: ['controller'],
      side_effect: 'readonly',
      execute: 'raid_cli show status',
      verify_effect: 'grep -q state',
    })
    await pack.attestCard({
      cardId: 'raid.state.check',
      attestedBy: 'qa-lead',
      reason: '只读查询命令已在实验室手册核对',
    })

    await pack.saveDraft({
      id: 'raid.unverified.draft',
      title: '未验证草稿命令',
      domain: 'raid',
      intent: '尚未实测的草稿命令不应进入无人值守跑批',
      source_modules: ['src/raid'],
      required_roles: ['controller'],
      side_effect: 'readonly',
      execute: 'raid_cli experimental',
      verify_effect: 'echo ok',
    })

    await loaded.mod.saveCodeMap(packDir, 'storage-core', {
      schema_version: 1,
      modules: {
        'src/raid': [{ kind: 'c_cli_macro', command: 'raid show rebuild', file: 'src/raid/cli.c', line: 12 }],
      },
    })

    // Verify bridge status endpoint reports engine availability & MCP command hint
    const bridgeStatus = await getPangeaVerifyBridgeStatus({ packDir })
    assert.equal(bridgeStatus.available, true)
    assert.equal(bridgeStatus.verified_card_count, 1)
    assert.match(bridgeStatus.mcp_command_hint, /\bmcp\b/)

    const envStore = new EnvironmentStore(path.join(tempDir, 'environments.json'), { platform: 'linux' })
    const env = await envStore.save({
      name: 'Lab Array',
      array: { ip: '127.0.0.1', port: sshSrv.port, username: 'root', auth_kind: 'password', password: 'pw' },
    })
    const sshRuntime = new PangeaSshRuntime(envStore)

    let capturedInput = null
    let capturedPrompt = ''
    const service = new LiveVerificationService({
      environments: envStore,
      ssh: sshRuntime,
      runWorker: async ({ inputPath, prompt, gatewayUrl, gatewayToken }) => {
        capturedInput = JSON.parse(await readFile(inputPath, 'utf8'))
        capturedPrompt = prompt
        const execResp = await fetch(`${gatewayUrl}/exec`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gatewayToken}` },
          body: JSON.stringify({ target: 'array', command: 'raid_cli show status' }),
        })
        const execData = await execResp.json()
        return {
          summary: '已通过知识包复用卡片完成核验',
          items: [{
            target_key: 'RISK-RAID-01',
            verdict: 'excluded',
            hits: '',
            evidence_command_ids: [execData.command_id],
            observed_behavior: '状态正常',
            cleanup_verified: true,
          }],
          card_feedback: [{
            card_id: 'raid.state.check',
            command_id: execData.command_id,
            error_summary: 'V7 firmware renamed output key state -> health_state',
            firmware_hint: 'V7.1',
          }],
        }
      },
    })

    // Check GET route includes verify_engine metadata
    let routePayload = null
    const mockReq = { method: 'GET', url: '/api/pangea-companion/live-verification', headers: { host: 'localhost', origin: 'http://localhost' } }
    const mockRes = {
      statusCode: 0,
      headers: {},
      writeHead(code, headers) { this.statusCode = code; this.headers = headers },
      end(body) { routePayload = JSON.parse(body) },
    }
    await liveVerificationRouteHandler(mockReq, mockRes, service, null, null, { resolveRoot: async () => dataRoot })
    assert.equal(mockRes.statusCode, 200)
    assert.equal(routePayload.verify_engine.available, true)

    const attestedBefore = await readFile(pack.cardPath('attested', 'raid.state.check'), 'utf8')
    const started = await service.start({
      dataRoot,
      mode: 'direct_risk',
      environment_id: env.id,
      knowledge_pack_dir: packDir,
      targets: [{
        target_key: 'RISK-RAID-01',
        title: 'RAID 状态切换风险',
        kind: 'risk',
        source_evidence: ['repo:src/raid/rebuild.c:88'],
      }],
    })

    // Wait for background run completion
    const active = [...service.active.values()][0]
    if (active) await active.done
    const finalRecord = await service.readRecord(dataRoot, started.id)

    assert.equal(finalRecord.status, 'completed')
    assert.equal(finalRecord.knowledge_pack_dir, packDir)
    assert.equal(capturedInput.knowledge_catalog.cards.length, 1)
    assert.equal(capturedInput.knowledge_catalog.cards[0].id, 'raid.state.check')
    assert.equal(capturedInput.knowledge_catalog.code_cli_hints.length, 1)
    assert.equal(capturedInput.knowledge_catalog.code_cli_hints[0].command, 'raid show rebuild')
    assert.match(capturedPrompt, /Knowledge Pack/)

    // Gate 4: feedback logged without modifying formal card
    assert.equal(finalRecord.recorded_card_feedback.length, 1)
    const attestedAfter = await readFile(pack.cardPath('attested', 'raid.state.check'), 'utf8')
    assert.equal(attestedAfter, attestedBefore)
    const fb = await pack.readFeedback('raid.state.check')
    assert.equal(fb.length, 1)
    assert.match(fb[0].error_summary, /health_state/)
  } finally {
    await sshSrv.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('WP1/WP3/WP4: report-policy guards Knowledge Pack writes, unified gateway enforces probe_readonly + data_nics whitelist, and open-trainer creates pre-bound DSH session', async () => {
  const {
    clearProtectedKnowledgePackRoots,
    knowledgePackMutationError,
    registerProtectedKnowledgePackRoot,
  } = await import('../src/report-policy.js')

  const tempDir = await mkdtemp(path.join(tmpdir(), 'companion-wp4-'))
  const sshSrv = await startMockSsh()
  try {
    const dataRoot = path.join(tempDir, 'pangea-data')
    const customPack = path.join(tempDir, 'team-knowledge-pack')

    // 1. WP1: DSH report-policy guard blocks direct write/edit/bash into Knowledge Pack, allows cli.mjs & git
    clearProtectedKnowledgePackRoots()
    registerProtectedKnowledgePackRoot(customPack)
    assert.ok(knowledgePackMutationError({
      name: 'write',
      arguments: { file_path: path.join(customPack, 'cards', 'verified', 'fake.json') },
    }), 'must block direct write into protected Knowledge Pack')
    assert.ok(knowledgePackMutationError({
      name: 'bash',
      arguments: { command: `echo '{}' > "${customPack}/rogue.json"` },
    }), 'must block shell redirect into protected Knowledge Pack')
    assert.equal(knowledgePackMutationError({
      name: 'bash',
      arguments: { command: `node /app/pangea-verify/bin/cli.mjs kp-draft --pack "${customPack}" --card-file /tmp/c.json` },
    }), undefined, 'must allow pangea-verify CLI')
    assert.equal(knowledgePackMutationError({
      name: 'bash',
      arguments: { command: `git -C "${customPack}" status` },
    }), undefined, 'must allow git commands')

    // 2. WP3: Unified gateway enforces probe_readonly -> register-cleanup -> armed data_nics whitelist & mgmt_nics block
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
      runWorker: async ({ gatewayUrl, gatewayToken }) => {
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
      environment_id: env.id,
      targets: [{ target_key: 'CASE-NIC-1', title: '网卡白名单', kind: 'case' }],
    })
    const active = [...service.active.values()][0]
    if (active) await active.done
    const done = await service.readRecord(dataRoot, started.id)
    assert.equal(done.status, 'completed', done.error)
    assert.equal(done.knowledge_pack_dir, path.join(dataRoot, 'knowledge-pack'))

    // 3. WP4: save-settings & open-trainer routes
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

    const savedSettings = await invokeRoute('POST', { action: 'save-settings', knowledge_pack_dir: customPack })
    assert.equal(savedSettings.statusCode, 200)
    assert.equal(savedSettings.payload.verify_settings.knowledge_pack_dir, customPack)
    assert.equal(savedSettings.payload.verify_engine.pack_dir, customPack)

    let createdTitle = ''
    let queuedPrompt = ''
    const mockRuntime = sessionControllers(tempDir, () => 'sess-trainer-01', {
      async rename({ sessionId, title }) {
        assert.equal(sessionId, 'sess-trainer-01')
        createdTitle = title
      },
      async prompt({ sessionId, requestId, content }, signal) {
        signal.throwIfAborted()
        assert.equal(sessionId, 'sess-trainer-01')
        assert.ok(requestId)
        queuedPrompt = content[0].text
        return { accepted: true }
      },
    })
    const trainerRes = await invokeRoute('POST', { action: 'open-trainer', cwd: tempDir }, mockRuntime)
    assert.equal(trainerRes.statusCode, 200, JSON.stringify(trainerRes.payload))
    assert.equal(trainerRes.payload.session_id, 'sess-trainer-01')
    assert.equal(trainerRes.payload.synced_environments, 1)
    assert.match(createdTitle, /真机知识专家/)
    assert.match(queuedPrompt, /live-test-expert\/SKILL\.md/)
    assert.match(queuedPrompt, /Dual-NIC Host/)
    assert.ok(Array.isArray(trainerRes.payload.trainer_sessions) && trainerRes.payload.trainer_sessions.length === 1)
  } finally {
    await sshSrv.close()
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('Dual-layer official Git sync, conflict resolution, local contribution export, and isolated trainer long-context warning + handoff', async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdir } = await import('node:fs/promises')
  const tempDir = await mkdtemp(path.join(tmpdir(), 'pangea-dual-layer-'))
  try {
    const dataRoot = path.join(tempDir, 'pangea-data')
    const remoteRepo = path.join(tempDir, 'official-remote.git')
    const seedWork = path.join(tempDir, 'seed-work')
    await mkdir(dataRoot, { recursive: true })
    await mkdir(seedWork, { recursive: true })

    // Create a real local bare Git repo simulating intranet official knowledge pack
    execFileSync('git', ['init', '--bare', remoteRepo], { stdio: 'ignore' })
    execFileSync('git', ['init'], { cwd: seedWork, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'qa@example.local'], { cwd: seedWork, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'QA Steward'], { cwd: seedWork, stdio: 'ignore' })

    const loaded = await loadPangeaVerify()
    const seedPack = new loaded.mod.KnowledgePack(seedWork)
    const offCard = await seedPack.saveDraft({
      id: 'setup.nas.auto_share',
      title: '官方版按卡槽自动建共享',
      domain: 'nas',
      intent: '按指定卡槽自动建共享并在测后拆除',
      required_roles: ['controller'],
      side_effect: 'mutating',
      precheck: ['anytest show port'],
      execute: ['anytest create fs pangea_lv_fs1 ${resource.port_slot}'],
      verify_effect: ['anytest show fs pangea_lv_fs1'],
      cleanup: ['anytest delete fs pangea_lv_fs1'],
    })
    await seedPack.attestCard({ cardId: offCard.id, attestedBy: 'qa-lead', reason: 'official baseline' })
    execFileSync('git', ['add', '.'], { cwd: seedWork, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init official pack'], { cwd: seedWork, stdio: 'ignore' })
    execFileSync('git', ['remote', 'add', 'origin', remoteRepo], { cwd: seedWork, stdio: 'ignore' })
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: seedWork, encoding: 'utf8' }).trim()
    execFileSync('git', ['push', '-u', 'origin', branch], { cwd: seedWork, stdio: 'ignore' })

    const envStore = new EnvironmentStore(path.join(tempDir, 'envs.json'))
    const sshRuntime = new PangeaSshRuntime({ store: envStore })
    const service = new LiveVerificationService({ environments: envStore, ssh: sshRuntime, runWorker: async () => ({}) })

    let sessionSeq = 0
    const mockHistoryMessages = Array.from({ length: 26 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `第 ${i + 1} 轮测试消息内容`.repeat(40),
    }))
    const mockRuntime = sessionControllers(tempDir, () => `sess-iso-${++sessionSeq}`, {
      async page({ address }) {
        assert.deepEqual(address, { kind: 'session', sessionId: 'sess-iso-1' })
        const records = mockHistoryMessages.flatMap(({ role, content }) => {
          const text = [{ type: 'text', text: content }]
          return role === 'user'
            ? [{ type: 'user/message', data: { source: { kind: 'user' }, content: text } }]
            : [{ type: 'assistant/message', data: { message: { content: text } } }, { type: 'turn/end' }]
        })
        return { records, hasMore: false }
      },
    })

    const invoke = async (method, body) => {
      let statusCode = 0
      let payload = null
      const req = {
        method,
        url: '/api/pangea-companion/live-verification',
        headers: { 'sec-fetch-site': 'same-origin' },
        async *[Symbol.asyncIterator]() {
          if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
        },
      }
      const res = {
        writeHead(code) { statusCode = code },
        end(raw) { payload = JSON.parse(raw) },
      }
      await liveVerificationRouteHandler(req, res, service, null, mockRuntime, { resolveRoot: async () => dataRoot })
      return { statusCode, payload }
    }

    // 1. Sync official repo (clone)
    const synced = await invoke('POST', { action: 'sync-official-pack', official_git_url: remoteRepo, official_git_branch: branch })
    assert.equal(synced.statusCode, 200, JSON.stringify(synced.payload))
    assert.equal(synced.payload.sync.action, 'cloned')
    assert.equal(synced.payload.verify_engine.official_card_count, 1)

    // 2. Create conflicting local card + local-only card in local layer
    const localPack = new loaded.mod.KnowledgePack(synced.payload.verify_engine.pack_dir)
    const locConflict = await localPack.saveDraft({
      id: 'setup.nas.auto_share',
      title: '本地改版自动建共享',
      domain: 'nas',
      intent: '本地自定义版',
      required_roles: ['controller'],
      side_effect: 'mutating',
      precheck: ['anytest show port'],
      execute: ['anytest create fs pangea_lv_local ${resource.port_slot}'],
      verify_effect: ['anytest show fs pangea_lv_local'],
      cleanup: ['anytest delete fs pangea_lv_local'],
    })
    await localPack.attestCard({ cardId: locConflict.id, attestedBy: 'me', reason: 'local tweak' })

    // 3. Re-pull official repo (must succeed cleanly with zero git conflict) and surface layer conflict
    const pulled = await invoke('POST', { action: 'sync-official-pack' })
    assert.equal(pulled.statusCode, 200, JSON.stringify(pulled.payload))
    assert.equal(pulled.payload.sync.action, 'pulled')
    assert.equal(pulled.payload.verify_engine.conflicts.length, 1)
    assert.equal(pulled.payload.verify_engine.conflicts[0].card_id, 'setup.nas.auto_share')

    // 4. Resolve conflict in favor of local & export contribution bundle
    const resolved = await invoke('POST', { action: 'resolve-conflict', card_id: 'setup.nas.auto_share', choice: 'local' })
    assert.equal(resolved.statusCode, 200)
    assert.equal(resolved.payload.verify_engine.conflicts.length, 0)

    const exported = await invoke('POST', { action: 'export-local-bundle' })
    assert.equal(exported.statusCode, 200)
    assert.equal(exported.payload.bundle.counts.cards, 1)

    // 5. Isolated trainer session + long-context critical warning + 1-click handoff
    const opened = await invoke('POST', { action: 'open-trainer', cwd: tempDir })
    assert.equal(opened.statusCode, 200)
    assert.equal(opened.payload.session_id, 'sess-iso-1')

    const hist = await invoke('POST', { action: 'trainer-history', session_id: 'sess-iso-1' })
    assert.equal(hist.statusCode, 200)
    assert.equal(hist.payload.messages.length, 26)
    assert.deepEqual(hist.payload.messages.map(({ role, text }) => ({ role, content: text })), mockHistoryMessages)
    assert.equal(hist.payload.context_metrics.turn_count, 13)

    const handoff = await invoke('POST', {
      action: 'trainer-handoff',
      cwd: tempDir,
      from_session_id: 'sess-iso-1',
      last_goal: '继续实测 NFS 卡',
    })
    assert.equal(handoff.statusCode, 200)
    assert.equal(handoff.payload.session_id, 'sess-iso-2')
    assert.match(handoff.payload.bootstrap_prompt, /继续实测 NFS 卡/)
    assert.equal(handoff.payload.trainer_sessions.length, 2)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('Official Knowledge Pack Git URL hardening, local directory mount, and dual-directory isolation', async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdir } = await import('node:fs/promises')
  const tempDir = await mkdtemp(path.join(tmpdir(), 'pangea-official-mount-'))
  try {
    const dataRoot = path.join(tempDir, 'pangea-data')
    const localOfficialDir = path.join(tempDir, 'local-official-pack')
    const localGitNoOriginDir = path.join(tempDir, 'local-official-git-no-origin')
    const localPersonalDir = path.join(dataRoot, 'knowledge-pack')
    await mkdir(dataRoot, { recursive: true })
    await mkdir(localOfficialDir, { recursive: true })
    await mkdir(localGitNoOriginDir, { recursive: true })

    // Unit checks on validateKnowledgePackGitUrl
    assert.equal(validateKnowledgePackGitUrl(''), '')
    assert.equal(validateKnowledgePackGitUrl('https://git.local/qa/kp.git'), 'https://git.local/qa/kp.git')
    assert.equal(validateKnowledgePackGitUrl('ssh://git@git.local/qa/kp.git'), 'ssh://git@git.local/qa/kp.git')
    assert.equal(validateKnowledgePackGitUrl('git@git.local:qa/kp.git'), 'git@git.local:qa/kp.git')
    assert.equal(validateKnowledgePackGitUrl(localOfficialDir), localOfficialDir)
    assert.throws(
      () => validateKnowledgePackGitUrl('http://user:secret@git.local/qa/kp.git'),
      /明文账号密码/,
    )
    assert.throws(
      () => validateKnowledgePackGitUrl('--upload-pack=bad'),
      /格式无效/,
    )

    // Seed official plain directory (no .git) with 1 attested card
    const loaded = await loadPangeaVerify()
    assert.ok(loaded?.mod)
    const offPack = new loaded.mod.KnowledgePack(localOfficialDir)
    const offCard = await offPack.saveDraft({
      id: 'raid.local_mount.check',
      title: '本地挂载官方卡',
      domain: 'raid',
      intent: '验证无 .git 官方目录挂载与卡片合并',
      required_roles: ['controller'],
      side_effect: 'readonly',
      execute: 'raid_cli show info',
      verify_effect: 'grep -q ok',
    })
    await offPack.attestCard({ cardId: offCard.id, attestedBy: 'qa-lead', reason: 'local mount baseline' })

    const envStore = new EnvironmentStore(path.join(tempDir, 'envs.json'))
    const sshRuntime = new PangeaSshRuntime({ store: envStore })
    const service = new LiveVerificationService({ environments: envStore, ssh: sshRuntime, runWorker: async () => ({}) })

    const invoke = async (method, body) => {
      let statusCode = 0
      let payload = null
      const req = {
        method,
        url: '/api/pangea-companion/live-verification',
        headers: { 'sec-fetch-site': 'same-origin' },
        async *[Symbol.asyncIterator]() {
          if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8')
        },
      }
      const res = {
        writeHead(code) { statusCode = code },
        end(raw) { payload = JSON.parse(raw) },
      }
      await liveVerificationRouteHandler(req, res, service, null, null, { resolveRoot: async () => dataRoot })
      return { statusCode, payload }
    }

    // 1. save-settings & sync-official-pack reject plaintext credentials in HTTP/HTTPS URL
    const badSave = await invoke('POST', {
      action: 'save-settings',
      official_git_url: 'http://user:secret@git.local/qa/kp.git',
    })
    assert.equal(badSave.statusCode, 400)
    assert.match(badSave.payload.error, /明文账号密码/)

    const badSync = await invoke('POST', {
      action: 'sync-official-pack',
      official_git_url: 'https://user:secret@git.local/qa/kp.git',
    })
    assert.equal(badSync.statusCode, 400)
    assert.match(badSync.payload.error, /明文账号密码/)

    // 2. Reject setting official_knowledge_pack_dir to the same path as local personal layer
    const sameDirSave = await invoke('POST', {
      action: 'save-settings',
      knowledge_pack_dir: localPersonalDir,
      official_knowledge_pack_dir: localPersonalDir,
    })
    assert.equal(sameDirSave.statusCode, 400)
    assert.match(sameDirSave.payload.error, /物理隔离/)

    // 3. Mount existing plain folder as official_knowledge_pack_dir (no Git URL)
    const mounted = await invoke('POST', {
      action: 'sync-official-pack',
      official_knowledge_pack_dir: localOfficialDir,
    })
    assert.equal(mounted.statusCode, 200, JSON.stringify(mounted.payload))
    assert.equal(mounted.payload.sync.action, 'linked')
    assert.equal(mounted.payload.sync.git, null)
    assert.equal(mounted.payload.verify_engine.official_pack_dir, localOfficialDir)
    assert.equal(mounted.payload.verify_engine.official_mounted, true)
    assert.equal(mounted.payload.verify_engine.official_git, null)
    assert.equal(mounted.payload.verify_engine.official_card_count, 1)
    assert.equal(mounted.payload.verify_engine.verified_card_count, 1)

    // 4. Local .git repo without origin remote skips pull and links cleanly, and inspectGitRepoStatus redacts credentials
    execFileSync('git', ['init'], { cwd: localGitNoOriginDir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'qa@example.local'], { cwd: localGitNoOriginDir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'QA'], { cwd: localGitNoOriginDir, stdio: 'ignore' })
    await writeFile(path.join(localGitNoOriginDir, 'README.md'), '# local official git\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: localGitNoOriginDir, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: localGitNoOriginDir, stdio: 'ignore' })

    const linkedGit = await invoke('POST', {
      action: 'sync-official-pack',
      official_knowledge_pack_dir: localGitNoOriginDir,
    })
    assert.equal(linkedGit.statusCode, 200, JSON.stringify(linkedGit.payload))
    assert.equal(linkedGit.payload.sync.action, 'linked')
    assert.equal(linkedGit.payload.sync.git?.is_git_repo, true)
    assert.equal(linkedGit.payload.verify_engine.official_mounted, true)

    // Verify inspectGitRepoStatus redacts http://user:secret@ in origin remote_url
    execFileSync('git', ['remote', 'add', 'origin', 'http://user:secret@git.local/qa/kp.git'], { cwd: localGitNoOriginDir, stdio: 'ignore' })
    const redactedStatus = await inspectGitRepoStatus(localGitNoOriginDir)
    assert.equal(redactedStatus?.remote_url, 'http://***@git.local/qa/kp.git')
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})


test('official pack honors per-user project Git configuration on clone and pull, rejects divergent updates', async t => {
  const { execFileSync } = await import('node:child_process')
  const { mkdir } = await import('node:fs/promises')
  const { pathToFileURL } = await import('node:url')
  const { installProjectGitProfile } = await import('../src/repositories/project-git.js')
  const { syncOfficialKnowledgePack } = await import('../src/pangea-verify-bridge.js')
  const home = await mkdtemp(path.join(tmpdir(),'pack-git-home-'))
  t.after(() => rm(home, {force:true, recursive:true}))
  const remote = path.join(home,'remote')
  const data = path.join(home,'data')
  await mkdir(remote)
  const git = (cwd,...args) => execFileSync('git',['-c','user.name=Fixture','-c','user.email=qa@example.test',...args],{cwd,encoding:'utf8'})
  git(remote,'init','-b','main')
  const commit = async (cwd,text) => {
    await writeFile(path.join(cwd,'card'),text)
    git(cwd,'add','card')
    git(cwd,'commit','-m',text)
  }
  await commit(remote,'v1')
  const gitUrl = 'ssh://git@127.0.0.1:1/pack'
  const key = 'url.'+pathToFileURL(remote).href+'.insteadOf'
  git(home,'config','--file',path.join(home,'.gitconfig'),key,gitUrl)
  t.after(installProjectGitProfile({HOME:home,USERPROFILE:home,PATH:process.env.PATH,GIT_SSH_COMMAND:'false',GIT_CONFIG_NOSYSTEM:'1'}))
  const first = await syncOfficialKnowledgePack(data,{gitUrl})
  assert.equal(first.action,'cloned')
  await commit(remote,'v2')
  assert.equal((await syncOfficialKnowledgePack(data)).action,'pulled')
  assert.equal(await readFile(path.join(first.dir,'card'),'utf8'),'v2')
  await commit(first.dir,'local')
  await commit(remote,'v3')
  await assert.rejects(syncOfficialKnowledgePack(data))
  assert.equal(await readFile(path.join(first.dir,'card'),'utf8'),'local')
  assert.throws(() => validateKnowledgePackGitUrl('ssh://user:secret@127.0.0.1/repo'), /明文/)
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
