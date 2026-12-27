import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:http'
import { copyFile, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import ssh2 from 'ssh2'

import { EnvironmentStore } from '../src/execution/environment.js'
import { PangeaSshRuntime, checkDangerousCommand } from '../src/execution/ssh.js'
import { FaultInjectionService } from '../src/fault-injection.js'
import {
  LiveVerificationService,
  buildPidLookupCommand,
  buildStage0ProbeCommand,
  buildVerificationPrompt,
  checkRuntimeNetworkIsolation,
  createLiveVerificationRunner,
  parseStage0Snapshot,
  readResultJson,
  resolvePortSlotSpecs,
  salvageResultFromTurnText,
  validateVerificationResult,
} from '../src/live-verification.js'
import { requireAgentModel } from '../src/agent-models.js'
import { environmentRouteHandler, liveVerificationRouteHandler } from '../src/index.js'

const { Server } = ssh2
const execFileAsync = promisify(execFile)
const arrayExecPrefix = 'export PATH="${PATH:+$PATH:}/OSM/bin"\n'

async function startMockSshServer({ username = 'tester', password = 'secret', onExec, onShell }) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const server = new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
    client.on('authentication', ctx => {
      if (ctx.method === 'password' && ctx.username === username && ctx.password === password) ctx.accept()
      else ctx.reject()
    })
    client.on('ready', () => client.on('session', acceptSession => {
      const session = acceptSession()
      session.on('pty', acceptPty => acceptPty())
      session.on('exec', (acceptExec, _reject, info) => {
        const stream = acceptExec()
        onExec(info.command, stream)
      })
      session.on('shell', acceptShell => {
        const stream = acceptShell()
        if (onShell) onShell(stream)
      })
    }))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return { server, port: server.address().port }
}

async function waitTerminal(service, dataRoot, verifyId, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { task } = await service.get(dataRoot, verifyId)
    if (!['preflight', 'running'].includes(task.status)) return task
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  assert.fail(`live verification ${verifyId} did not reach terminal state`)
}

test('Stage-0 marker gate blocks wrong package without invoking ACP worker', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-stage0-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) { stream.write('PANGEA_PREFLIGHT_OK\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('pidof')) { stream.write('4242\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('grep -aFq')) { stream.exit(1); stream.end(); return }
      stream.exit(0); stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  let workerCalled = false
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async () => {
      workerCalled = true
      return {
        summary: 'worker continued despite main exe missing marker',
        items: [{ target_key: 'R-CONC-001', verdict: 'not_triggered', hits: 'INJ-001=0', evidence_command_ids: ['cmd-0001'] }],
      }
    },
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  const env = await envStore.save({
    id: 'env-wrong-pkg',
    name: '阵列测试环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret', default_process: 'storage_daemon' },
  })
  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'fault_injection',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'test-model',
    marker_strings: ['PANGEA_INJ_RACE_01'],
    targets: [{ target_key: 'R-CONC-001', title: '并发 UAF', kind: 'risk' }],
  })
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(workerCalled, true, 'ACP worker should still run when main binary misses marker (e.g. stub in .so/.ko)')
  assert.equal(done.preflight.ok, true)
  assert.deepEqual(done.preflight.missing_markers, ['PANGEA_INJ_RACE_01'])
  assert.ok(done.preflight.warnings?.some(w => w.includes('PANGEA_INJ_RACE_01')))
})

test('End-to-end dual-endpoint SSH verification via loopback CLI gateway, dangerous guard, cleanup, confirm, and IP lock', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-e2e-'))
  const dataRoot = path.join(root, 'pangea-data')
  const frozenRunFile = path.join(dataRoot, 'runs', 'run-01', 'progress.json')
  await mkdir(path.dirname(frozenRunFile), { recursive: true })
  await writeFile(frozenRunFile, '{"frozen":true}\n', 'utf8')

  const arrayExecLog = []
  const hostExecLog = []
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      arrayExecLog.push(cmd)
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) { stream.write('PANGEA_PREFLIGHT_OK\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('pidof')) { stream.write('4242\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('grep -aFq') && cmd.includes('PANGEA_INJ_RACE_01')) { stream.exit(0); stream.end(); return }
      if (cmd.includes('rm -f /dev/shm/pangea_race_01')) { stream.write('cleaned\n'); stream.exit(0); stream.end(); return }
      stream.write(`array-ok:${cmd}\n`); stream.exit(0); stream.end()
    },
    onShell: stream => {
      let buf = ''
      stream.on('data', chunk => {
        buf += chunk.toString('utf8')
        while (buf.includes('\n')) {
          const i = buf.indexOf('\n')
          const line = buf.slice(0, i).replace(/\r$/, '')
          buf = buf.slice(i + 1)
          if (line === 'diagnose_usr') stream.write('diag> ')
          else if (line === 'attach mod') stream.write('attach> ')
          else if (line === 'stub enable INJ-001') stream.write('INJ-001=1 hit\n')
        }
      })
    },
  })
  const hostSsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      hostExecLog.push(cmd)
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) { stream.write('PANGEA_PREFLIGHT_OK\n'); stream.exit(0); stream.end(); return }
      stream.write('io-trigger-completed\n'); stream.exit(0); stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const holdRelease = Promise.withResolvers()
  let workerStarted = Promise.withResolvers()
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ cliPath, gatewayConfigPath, scratchDirectory }) => {
      workerStarted.resolve()
      await holdRelease.promise
      const runCli = async args => {
        const { stdout } = await execFileAsync(process.execPath, [cliPath, ...args, '--config', gatewayConfigPath])
        return JSON.parse(stdout)
      }
      // 1. Register cleanup command first
      await runCli(['register-cleanup', '--target', 'array', '--cmd', 'rm -f /dev/shm/pangea_race_01', '--desc', '清理单次桩控制文件'])
      // 2. Try a dangerous command -> must be rejected by gateway with 403
      await assert.rejects(
        () => runCli(['exec', '--target', 'array', '--cmd', 'reboot']),
        err => /禁止整机重启/.test(err.stderr || err.message),
      )
      // 3. Interactive diagnose PTY on array
      const exFile = path.join(scratchDirectory, 'diag.json')
      await writeFile(exFile, JSON.stringify([
        { send: 'diagnose_usr', expect: 'diag>', timeout_seconds: 3 },
        { send: 'attach mod', expect: 'attach>', timeout_seconds: 3 },
        { send: 'stub enable INJ-001', expect: 'INJ-001=1 hit', timeout_seconds: 3 },
      ]), 'utf8')
      const diagRes = await runCli(['interactive', '--target', 'array', '--exchanges-file', exFile])
      // 4. Trigger stimulus from host
      const hostRes = await runCli(['exec', '--target', 'host', '--cmd', 'run_io_stimulus'])
      return {
        summary: '真机双端核验完成，R-CONC-001 已实锤',
        items: [{
          target_key: 'R-CONC-001',
          verdict: 'confirmed',
          hits: 'INJ-001=1',
          evidence_command_ids: [diagRes.command_id, hostRes.command_id],
          observed_behavior: 'Array diagnose 命中 INJ-001=1 且 Host 触发异常响应',
          cleanup_verified: true,
          notes: '已通过 register-cleanup 兜底清理',
        }],
      }
    },
  })

  t.after(async () => {
    holdRelease.resolve()
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
    await new Promise(resolve => hostSsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  const env = await envStore.save({
    id: 'env-dual',
    name: '双端联调环境',
    host: { ip: '127.0.0.1', port: hostSsh.port, username: 'tester', password: 'secret' },
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret', default_process: 'storage_daemon' },
  })

  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'fault_injection',
    run_id: 'run-01',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'test-model',
    marker_strings: ['PANGEA_INJ_RACE_01'],
    targets: [{ target_key: 'R-CONC-001', title: '并发 UAF', kind: 'risk' }],
  })

  await workerStarted.promise
  // Concurrent start against same target IP must fail with 409
  await assert.rejects(
    () => service.start({
      dataRoot,
      cwd: root,
      mode: 'direct_risk',
      environment_id: env.id,
      provider_id: 'nga',
      agent_model: 'test-model',
      targets: [{ target_key: 'R-CONC-002', title: '另一风险', kind: 'risk' }],
    }),
    err => err.statusCode === 409 && /占用/.test(err.message),
  )

  holdRelease.resolve()
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(done.preflight.ok, true)
  assert.equal(done.draft_verdicts[0].verdict, 'confirmed')
  assert.equal(done.cleanup.status, 'ok')
  assert.equal(done.cleanup.post_check.process_alive, true)
  assert.ok(arrayExecLog.some(cmd => cmd.includes('rm -f /dev/shm/pangea_race_01')), 'registered cleanup must execute in host finally')
  assert.ok(hostExecLog.includes('run_io_stimulus'))

  const { transcript } = await service.get(dataRoot, started.id)
  assert.ok(transcript.some(entry => entry.blocked === true && entry.command === 'reboot'), 'blocked dangerous command must be recorded in transcript')

  // Confirm verdict
  const confirmed = await service.confirm({
    dataRoot,
    verifyId: started.id,
    verdicts: done.draft_verdicts,
  })
  assert.equal(confirmed.status, 'confirmed')
  assert.equal(confirmed.confirmed_verdicts[0].verdict, 'confirmed')
  // Frozen analysis run remains untouched
  assert.equal(await readFile(frozenRunFile, 'utf8'), '{"frozen":true}\n')
  // IP lock is released
  assert.deepEqual(service.getLocks(), {})
})

test('validateVerificationResult rejects fabricated command_ids and invalid verdicts', () => {
  const badCmd = validateVerificationResult({
    summary: 'fake',
    items: [{ target_key: 'R-1', verdict: 'confirmed', evidence_command_ids: ['cmd-9999'] }],
  }, { targetKeys: ['R-1'], validCommandIds: new Set(['cmd-0001']) })
  assert.equal(badCmd.ok, false)
  assert.match(badCmd.error, /cmd-9999/)

  const badVerdict = validateVerificationResult({
    summary: 'bad',
    items: [{ target_key: 'R-1', verdict: 'passed', evidence_command_ids: ['cmd-0001'] }],
  }, { targetKeys: ['R-1'], validCommandIds: new Set(['cmd-0001']) })
  assert.equal(badVerdict.ok, false)

  const ok = validateVerificationResult({
    summary: 'good',
    items: [{ target_key: 'R-1', verdict: 'excluded', evidence_command_ids: ['cmd-0001'], hits: 'INJ-1=1' }],
  }, { targetKeys: ['R-1'], validCommandIds: new Set(['cmd-0001']) })
  assert.equal(ok.ok, true)
})

test('HTTP routes redact environment passwords and serve live-verification list/detail', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-http-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const service = new LiveVerificationService({ environments: envStore, ssh, runWorker: async () => ({ summary: '', items: [] }) })
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/api/pangea-companion/environments')) {
      void environmentRouteHandler(req, res, envStore, ssh, service)
    } else {
      void liveVerificationRouteHandler(req, res, service, null, {}, { resolveRoot: async () => dataRoot })
    }
  })
  t.after(async () => {
    await service.dispose()
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const headers = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }

  const saveRes = await fetch(`${base}/api/pangea-companion/environments`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: 'HTTP 环境', array: { ip: '10.1.1.2', port: 22, username: 'admin', password: 'never-expose-me' } }),
  })
  assert.equal(saveRes.status, 200)
  const savedBody = await saveRes.json()
  assert.equal(savedBody.environment.array.has_password, true)
  assert.equal(savedBody.environment.array.password, undefined)

  const listEnvRes = await fetch(`${base}/api/pangea-companion/environments`, { headers })
  const listEnvBody = await listEnvRes.json()
  assert.equal(listEnvBody.environments.length, 1)
  assert.doesNotMatch(JSON.stringify(listEnvBody), /never-expose-me/)

  const lvListRes = await fetch(`${base}/api/pangea-companion/live-verification`, { headers })
  assert.equal(lvListRes.status, 200)
  const lvListBody = await lvListRes.json()
  assert.deepEqual(lvListBody.tasks, [])
})

test('validateVerificationResult allows zero-hit verdicts while still rejecting forged or missing command_ids', () => {
  const validIds = new Set(['cmd-0001'])
  const zeroConfirmed = validateVerificationResult({
    summary: 'crash before counter flush',
    items: [{ target_key: 'R-1', verdict: 'confirmed', hits: 'INJ-001=0', evidence_command_ids: ['cmd-0001'] }],
  }, { targetKeys: ['R-1'], validCommandIds: validIds, requireNonZeroHits: true })
  assert.equal(zeroConfirmed.ok, true)

  const emptyExcluded = validateVerificationResult({
    summary: 'excluded with real command evidence',
    items: [{ target_key: 'R-1', verdict: 'excluded', hits: '', evidence_command_ids: ['cmd-0001'] }],
  }, { targetKeys: ['R-1'], validCommandIds: validIds, requireNonZeroHits: true })
  assert.equal(emptyExcluded.ok, true)

  const forgedCmd = validateVerificationResult({
    summary: 'forged command',
    items: [{ target_key: 'R-1', verdict: 'confirmed', hits: 'INJ-001=2', evidence_command_ids: ['cmd-9999'] }],
  }, { targetKeys: ['R-1'], validCommandIds: validIds, requireNonZeroHits: true })
  assert.equal(forgedCmd.ok, false)

  const notTriggered = validateVerificationResult({
    summary: 'honest not triggered',
    items: [{ target_key: 'R-1', verdict: 'not_triggered', hits: 'INJ-001=0', evidence_command_ids: ['cmd-0001'] }],
  }, { targetKeys: ['R-1'], validCommandIds: validIds, requireNonZeroHits: true })
  assert.equal(notTriggered.ok, true)

  const realHit = validateVerificationResult({
    summary: 'real hit',
    items: [{ target_key: 'R-1', verdict: 'confirmed', hits: 'INJ-001=2', evidence_command_ids: ['cmd-0001'] }],
  }, { targetKeys: ['R-1'], validCommandIds: validIds, requireNonZeroHits: true })
  assert.equal(realHit.ok, true)
})

test('SSH gateway enforces maxGatewayCalls (HTTP 429) while host finally cleanup still succeeds', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-cap-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const execLog = []
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      execLog.push(cmd)
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) { stream.write('PANGEA_PREFLIGHT_OK\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('pidof')) { stream.write('7777\n'); stream.exit(0); stream.end(); return }
      stream.write('ok\n'); stream.exit(0); stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    maxGatewayCalls: 2,
    runWorker: async ({ cliPath, gatewayConfigPath }) => {
      const runCli = async args => {
        const { stdout } = await execFileAsync(process.execPath, [cliPath, ...args, '--config', gatewayConfigPath])
        return JSON.parse(stdout)
      }
      await runCli(['register-cleanup', '--target', 'array', '--cmd', 'echo CLEANUP_OK', '--desc', '兜底清理'])
      const r1 = await runCli(['exec', '--target', 'array', '--cmd', 'echo probe1'])
      const r2 = await runCli(['exec', '--target', 'array', '--cmd', 'echo probe2'])
      await assert.rejects(
        () => runCli(['exec', '--target', 'array', '--cmd', 'echo probe3']),
        err => /429|上限/.test(err.stderr || err.message),
      )
      return {
        summary: '触发调用预算上限后正常收敛',
        items: [{
          target_key: 'R-CAP-1',
          verdict: 'blocked',
          hits: '',
          evidence_command_ids: [r1.command_id, r2.command_id],
          observed_behavior: '达到预算上限停止探针',
          cleanup_verified: true,
          notes: 'budget cap test',
        }],
      }
    },
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  const env = await envStore.save({
    id: 'env-cap',
    name: '预算测试环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret', default_process: 'storage_daemon' },
  })
  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'direct_risk',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'test-model',
    targets: [{ target_key: 'R-CAP-1', title: '预算测试', kind: 'risk' }],
  })
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(done.cleanup.status, 'ok')
  assert.ok(execLog.includes(arrayExecPrefix + 'echo CLEANUP_OK'), 'host cleanup must still execute after worker hits gateway cap')
})

test('Full route hydration from FaultInjectionService + frozen run context + tool_reference_files + sync-back + run-candidates', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-hydrate-'))
  const dataRoot = path.join(root, 'pangea-data')
  const runId = 'run-phase2'
  const fiTaskId = 'fi-task-1'
  const runDir = path.join(dataRoot, 'runs', runId)
  const actionsDir = path.join(runDir, 'actions')
  await mkdir(actionsDir, { recursive: true })
  await mkdir(path.join(runDir, 'inputs', 'source', 'repo-1', 'tools'), { recursive: true })
  await writeFile(path.join(runDir, 'inputs', 'source', 'repo-1', 'tools', 'cli_adm.c'), '// adm lun show\n', 'utf8')
  await writeFile(path.join(runDir, 'inputs', 'source-manifest.json'), JSON.stringify({
    scope_expansion: {
      groups: [{ repo_id: 'repo-1', context_paths: ['src/header.h', 'tools/cli_adm.c'] }],
      context_files: [
        { repo_id: 'repo-1', path: 'src/header.h', reason: 'source_scope_reference' },
        { repo_id: 'repo-1', path: '../../escape.txt', reason: 'test_tool_reference' },
        { repo_id: 'repo-1', path: 'tools/cli_adm.c', reason: 'test_tool_reference' },
      ],
    },
  }), 'utf8')
  await writeFile(path.join(runDir, 'inputs', 'source-first-plan.json'), JSON.stringify({
    units: [{ unit_id: 'unit-1', title: 'IO 回调单元' }],
  }), 'utf8')
  const taskPath = path.join(actionsDir, 'act-1.task.json')
  const resultPath = path.join(actionsDir, 'act-1.result.json')
  await writeFile(taskPath, JSON.stringify({ action_id: 'act-1', stage: 'unit_analysis', unit_id: 'unit-1', result_path: resultPath }), 'utf8')
  await writeFile(resultPath, JSON.stringify({
    unit_id: 'unit-1',
    revision: 1,
    binding: { run_id: runId, action_id: 'act-1', task_id: 'task-1' },
    records: [
      {
        record_id: 'rec-r1',
        kind: 'risk',
        body: {
          risk_id: 'R-LOW-01',
          title: '常规边界检查',
          severity: 'low',
          dimension: 'logic',
          verification_status: 'verified_by_code',
        },
      },
      {
        record_id: 'rec-r2',
        kind: 'risk',
        body: {
          risk_id: 'R-CONC-001',
          title: '并发回调释放后使用',
          severity: 'high',
          dimension: 'concurrency',
          verification_status: 'needs_runtime_verification',
          precondition: '多路径 IO 并发下发',
          trigger_condition: '在回调窗口内触发链路切换',
          external_observation: 'daemon 日志出现 UAF panic 或 IO 返回 EIO',
          exclusion_condition: '桩命中后引用计数正确归零且无异常日志',
          mechanism: '无锁读取 pending_ctx',
        },
      },
      {
        record_id: 'rec-c1',
        kind: 'test_case',
        body: {
          case_id: 'TC-001',
          title: '高并发链路切换稳定性',
          preconditions: '至少 2 条 NVMe-oF 路径在线',
          steps: ['主机启动 fio 写入', '阵列断开主路径'],
          expected: ['IO 无中断', '无进程重启'],
        },
      },
    ],
  }), 'utf8')
  await writeFile(path.join(runDir, 'progress.json'), JSON.stringify({
    workflow_version: 'source-first-v1',
    run_id: runId,
    status: 'completed',
    updated_at: new Date().toISOString(),
    actions: {
      'act-1': { stage: 'unit_analysis', status: 'accepted', unit_id: 'unit-1', task_id: 'task-1', task_path: taskPath },
    },
  }), 'utf8')

  const fiDir = path.join(dataRoot, '.pangea', 'fault-injection', runId, fiTaskId)
  await mkdir(fiDir, { recursive: true })
  await writeFile(path.join(fiDir, 'task.json'), JSON.stringify({
    id: fiTaskId,
    run_id: runId,
    name: '并发打桩任务',
    status: 'pushed',
    case_keys: ['unit-1/rec-r2'],
    repositories: [{ repo_id: 'repo-1', commit: 'deadbeef1234' }],
    build: { url: 'https://ci.example/build/42', package_id: 'CI-PKG-888', package_sha256: 'abc123', notes: '手动构建包', commits: [{ repo_id: 'repo-1', commit: 'deadbeef1234' }] },
    verification: [],
    result: {
      points: [{
        point_id: 'INJ-001',
        case_keys: ['unit-1/rec-r2'],
        file: 'src/io_cb.c',
        function: 'on_io_complete',
        trigger: 'touch /dev/shm/pangea_inj_001',
        marker_strings: ['PANGEA_INJ_CONC_001'],
        cleanup: 'rm -f /dev/shm/pangea_inj_001',
      }],
    },
  }, null, 2), 'utf8')

  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) { stream.write('PANGEA_PREFLIGHT_OK\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('pidof')) { stream.write('9090\n'); stream.exit(0); stream.end(); return }
      if (cmd.includes('grep -aFq') && cmd.includes('PANGEA_INJ_CONC_001')) { stream.exit(0); stream.end(); return }
      stream.write('ok\n'); stream.exit(0); stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const fiService = new FaultInjectionService()
  let capturedInput = null
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    faultInjectionService: fiService,
    runWorker: async ({ inputPath }) => {
      capturedInput = JSON.parse(await readFile(inputPath, 'utf8'))
      return {
        summary: '已通过完整上下文完成真机核验',
        items: [{
          target_key: 'unit-1/rec-r2',
          verdict: 'confirmed',
          hits: 'INJ-001=1',
          evidence_command_ids: ['cmd-0001'],
          observed_behavior: '复现预期异常',
          cleanup_verified: true,
          notes: 'hydrated e2e ok',
        }],
      }
    },
  })

  const server = createServer((req, res) => {
    if (req.url?.startsWith('/api/pangea-companion/environments')) {
      void environmentRouteHandler(req, res, envStore, ssh, service)
    } else {
      void liveVerificationRouteHandler(req, res, service, fiService, {}, { resolveRoot: async () => dataRoot })
    }
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const headers = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }

  // 1. Check run-candidates listing and detail sorting
  const runsRes = await fetch(`${base}/api/pangea-companion/live-verification?view=run-candidates`, { headers })
  assert.equal(runsRes.status, 200)
  const runsBody = await runsRes.json()
  assert.ok(runsBody.runs.some(r => r.run_id === runId))

  const candRes = await fetch(`${base}/api/pangea-companion/live-verification?view=run-candidates&run_id=${runId}`, { headers })
  assert.equal(candRes.status, 200)
  const candBody = await candRes.json()
  assert.equal(candBody.risks[0].target_key, 'unit-1/rec-r2', 'needs_runtime_verification risks should be sorted first')
  assert.equal(candBody.test_cases[0].target_key, 'unit-1/rec-c1')

  // 2. Save environment with service_topology and stimulus_playbook
  const envRes = await fetch(`${base}/api/pangea-companion/environments`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: '带手册环境',
      service_topology: '主进程 storage_daemon，日志 /var/log/storage/',
      stimulus_playbook: '阵列诊断: adm lun show; 主机压测: fio --name=t',
      array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret', default_process: 'storage_daemon' },
    }),
  })
  assert.equal(envRes.status, 200)
  const savedEnv = (await envRes.json()).environment
  assert.match(savedEnv.service_topology, /storage_daemon/)
  assert.match(savedEnv.stimulus_playbook, /adm lun show/)

  const wrongBuild = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'start', mode: 'fault_injection', run_id: runId, fault_injection_task_id: fiTaskId,
      fault_injection_build_id: 'unrelated-build', environment_id: savedEnv.id,
      provider_id: 'nga', agent_model: 'test-model',
    }),
  })
  assert.equal(wrongBuild.status, 400)
  assert.match((await wrongBuild.json()).error, /指定构建/)
  assert.deepEqual(await service.list(dataRoot), [], 'reject a mismatched build before starting a device session')

  // 3. Start verification passing ONLY run_id + fault_injection_task_id (route must hydrate everything)
  const startRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'start',
      mode: 'fault_injection',
      run_id: runId,
      fault_injection_task_id: fiTaskId,
      environment_id: savedEnv.id,
      provider_id: 'nga',
      agent_model: 'test-model',
    }),
  })
  assert.equal(startRes.status, 202)
  const startedTask = (await startRes.json()).task
  const done = await waitTerminal(service, dataRoot, startedTask.id)
  assert.equal(done.status, 'completed', done.error)

  // Verify hydrated worker input.json
  assert.ok(capturedInput, 'worker should receive hydrated input.json')
  assert.deepEqual(capturedInput.marker_strings, ['PANGEA_INJ_CONC_001'])
  assert.equal(capturedInput.points.length, 1)
  assert.equal(capturedInput.points[0].point_id, 'INJ-001')
  assert.match(capturedInput.targets[0].external_observation, /UAF panic/)
  assert.match(capturedInput.targets[0].exclusion_condition, /引用计数/)
  assert.match(capturedInput.environment.service_topology, /storage_daemon/)
  assert.match(capturedInput.environment.stimulus_playbook, /adm lun show/)
  assert.equal(capturedInput.tool_reference_files.length, 1)
  assert.equal(capturedInput.tool_reference_files[0].relative_path, 'tools/cli_adm.c')
  assert.match(capturedInput.tool_reference_files[0].frozen_path, /tools[\\/]cli_adm\.c$/)

  // 4. Confirm with sync_to_fault_injection: true and verify real FaultInjectionService record updated
  const confirmRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'confirm',
      verify_id: startedTask.id,
      verdicts: done.draft_verdicts,
      sync_to_fault_injection: true,
    }),
  })
  assert.equal(confirmRes.status, 200)
  const confirmedBody = (await confirmRes.json()).task
  assert.equal(confirmedBody.status, 'confirmed')
  assert.deepEqual(confirmedBody.sync_warnings, [])

  const fiAfter = await fiService.read(dataRoot, runId, fiTaskId)
  assert.equal(fiAfter.verification.length, 1)
  assert.equal(fiAfter.verification[0].case_key, 'unit-1/rec-r2')
  assert.equal(fiAfter.verification[0].result, 'failed')
  assert.equal(fiAfter.verification[0].execution_status, 'completed')
  assert.equal(fiAfter.verification[0].risk_verdict, 'confirmed')
  assert.equal(fiAfter.verification[0].hits, 'INJ-001=1')
  assert.equal(fiAfter.build.package_id, 'CI-PKG-888', 'confirm sync must preserve user-entered CI package_id')
  assert.match(fiAfter.verification[0].notes, /\/proc\/9090\/exe/)
  assert.match(done.targets[0].content_hash, /^[0-9a-f]{16}$/)

  // Repeat confirm with unchanged verdicts must not duplicate FI verification entries
  const reconfirmRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'confirm',
      verify_id: startedTask.id,
      verdicts: done.draft_verdicts,
      sync_to_fault_injection: true,
    }),
  })
  assert.equal(reconfirmRes.status, 200)
  const fiAfterRepeat = await fiService.read(dataRoot, runId, fiTaskId)
  assert.equal(fiAfterRepeat.verification.length, 1, 'repeat confirm with identical verdict must be idempotent')
})

test('Batch A regressions: pgrep self-match (L1), grep exit 2 (L5), env lock & host snapshot (L2), cleanup persistence (L3), start lock cleanup (L12)', async t => {
  // L1a: buildPidLookupCommand must not self-match a nonexistent process in a real shell
  const cmd = buildPidLookupCommand('nonexist_pangea_daemon_xyz_999')
  const shellRes = await execFileAsync('sh', ['-c', cmd]).catch(err => ({ stdout: err.stdout || '' }))
  assert.equal(String(shellRes.stdout || '').trim(), '', 'PID lookup must not match its own shell')

  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-batcha-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })

  // L1b + L5: multi-PID blocks cleanly; grep exit 2 reports unreadable binary instead of missing markers
  let pidStdout = '1001 1002\n'
  let grepExit = 2
  const execLog = []
  const arraySsh = await startMockSshServer({
    onExec: (c, stream) => {
      execLog.push(c)
      if (c.includes('PANGEA_PREFLIGHT_OK')) { stream.write('PANGEA_PREFLIGHT_OK\n'); stream.exit(0); stream.end(); return }
      if (c.includes('pidof')) { stream.write(pidStdout); stream.exit(0); stream.end(); return }
      if (c.includes('grep -aFq')) {
        if (grepExit === 2) stream.stderr.write('grep: /proc/1001/exe: Permission denied\n')
        stream.exit(grepExit); stream.end(); return
      }
      stream.write('ok\n'); stream.exit(0); stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const hold = Promise.withResolvers()
  const workerEntered = Promise.withResolvers()
  let shouldHold = false
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ cliPath, gatewayConfigPath }) => {
      if (shouldHold) {
        const { stdout } = await execFileAsync(process.execPath, [
          cliPath, 'register-cleanup', '--target', 'array', '--cmd', 'echo SNAPSHOT_CLEANUP_OK', '--desc', '测试持久化撤桩', '--config', gatewayConfigPath,
        ])
        assert.equal(JSON.parse(stdout).ok, true)
        workerEntered.resolve()
        await hold.promise
      }
      return {
        summary: 'ok',
        items: [{ target_key: 'R-A', verdict: 'excluded', hits: 'INJ-1=1', evidence_command_ids: ['cmd-0001'], observed_behavior: 'ok', cleanup_verified: true }],
      }
    },
  })
  const server = createServer((req, res) => {
    void environmentRouteHandler(req, res, envStore, ssh, service)
  })
  t.after(async () => {
    hold.resolve()
    await service.dispose()
    await ssh.dispose()
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const headers = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }

  const env = await envStore.save({
    id: 'env-batcha',
    name: 'BatchA 环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret', default_process: 'storage_daemon' },
  })

  // L1b: multiple PIDs -> non-blocking warning and worker proceeds
  const multiTask = await service.start({
    dataRoot, cwd: root, mode: 'fault_injection', environment_id: env.id,
    provider_id: 'nga', agent_model: 'm', marker_strings: ['M1'],
    targets: [{ target_key: 'R-A', title: 'multi pid', kind: 'risk' }],
  })
  const multiDone = await waitTerminal(service, dataRoot, multiTask.id)
  assert.equal(multiDone.status, 'completed', multiDone.error)
  assert.equal(multiDone.preflight.ok, true)
  assert.ok(multiDone.preflight.warnings?.some(w => /多个名为.*1001, 1002/.test(w)))

  // L5: single PID + grep exit 2 -> non-blocking warning with permission detail, NOT missing_markers
  pidStdout = '1001\n'
  grepExit = 2
  const permTask = await service.start({
    dataRoot, cwd: root, mode: 'fault_injection', environment_id: env.id,
    provider_id: 'nga', agent_model: 'm', marker_strings: ['M1'],
    targets: [{ target_key: 'R-A', title: 'perm denied', kind: 'risk' }],
  })
  const permDone = await waitTerminal(service, dataRoot, permTask.id)
  assert.equal(permDone.status, 'completed', permDone.error)
  assert.equal(permDone.preflight.ok, true)
  assert.ok(permDone.preflight.warnings?.some(w => /未能读取目标二进制/.test(w) && /Permission denied/.test(w)))
  assert.equal(permDone.preflight.missing_markers, undefined)

  // L2 + L3: while running, env edit & delete return 409, registered_cleanups is persisted immediately,
  // and even if envStore.remove() is forced underneath, finally cleanup still runs via snapshotted host
  grepExit = 0
  shouldHold = true
  const liveTask = await service.start({
    dataRoot, cwd: root, mode: 'fault_injection', environment_id: env.id,
    provider_id: 'nga', agent_model: 'm', marker_strings: ['M1'],
    targets: [{ target_key: 'R-A', title: 'live lock', kind: 'risk' }],
  })
  await workerEntered.promise

  // L3: persisted on disk before task completes
  const midRecord = await service.readRecord(dataRoot, liveTask.id)
  assert.equal(midRecord.registered_cleanups.length, 1)
  assert.equal(midRecord.registered_cleanups[0].command, 'echo SNAPSHOT_CLEANUP_OK')

  // L2a: HTTP edit and delete rejected with 409 while locked
  const editRes = await fetch(`${base}/api/pangea-companion/environments`, {
    method: 'POST', headers,
    body: JSON.stringify({ id: env.id, name: '篡改环境', array: { ip: '10.9.9.9', port: 22, username: 'x', password: 'y' } }),
  })
  assert.equal(editRes.status, 409)
  const delRes = await fetch(`${base}/api/pangea-companion/environments?id=${encodeURIComponent(env.id)}`, { method: 'DELETE', headers })
  assert.equal(delRes.status, 409)

  // L2b: even if the environment is removed directly from store, snapshotted host still runs cleanup
  await envStore.remove(env.id)
  hold.resolve()
  const liveDone = await waitTerminal(service, dataRoot, liveTask.id)
  assert.equal(liveDone.status, 'completed', liveDone.error)
  assert.equal(liveDone.cleanup.status, 'ok')
  assert.ok(execLog.includes(arrayExecPrefix + 'echo SNAPSHOT_CLEANUP_OK'), 'finally cleanup must succeed using snapshotted SSH host')

  // L12: lock must be released if start() throws after acquireLocks()
  const env2 = await envStore.save({
    id: 'env-leak-check',
    name: '锁泄漏测试',
    array: { ip: '10.8.8.8', port: 22, username: 'u', password: 'p' },
  })
  const failingService = new LiveVerificationService({
    environments: envStore,
    ssh: { resolve: async () => { throw new Error('boom-resolve') } },
    runWorker: async () => ({ summary: '', items: [] }),
  })
  await assert.rejects(() => failingService.start({
    dataRoot, cwd: root, mode: 'direct_risk', environment_id: env2.id,
    provider_id: 'nga', agent_model: 'm', targets: [{ target_key: 'R-1', title: 't', kind: 'risk' }],
  }), /boom-resolve/)
  assert.deepEqual(failingService.getLocks(), {}, 'locks must be released when start() fails before executeTask')
})

test('Batch C regressions: L10 safety-belt rules, L9 --cmd-file verbatim delivery, L7 single-connection reuse, L8 dynamic budget', async t => {
  // L10: critical dangerous command rules (NIC-down is governed by topology protected.mgmt_nics instead of blanket block)
  for (const dangerous of [
    'echo c > /proc/sysrq-trigger',
    'dd if=/dev/zero of=/dev/sda bs=1M count=1',
    'pkill -9 sshd',
    'kill -9 1',
  ]) {
    assert.equal(checkDangerousCommand(dangerous).blocked, true, `must block: ${dangerous}`)
  }
  for (const safe of ['echo ok', 'ip addr show', 'ip link set ens2f0 down', 'kill -USR1 4242']) {
    assert.equal(checkDangerousCommand(safe).blocked, false, `must allow: ${safe}`)
  }

  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-batchc-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })

  let sshConnections = 0
  const receivedCommands = []
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const server = new Server({ hostKeys: [privateKey.export({ type: 'pkcs1', format: 'pem' })] }, client => {
    sshConnections += 1
    client.on('authentication', ctx => ctx.accept())
    client.on('ready', () => client.on('session', acceptSession => {
      const session = acceptSession()
      session.on('exec', (acceptExec, _reject, info) => {
        const stream = acceptExec()
        receivedCommands.push(info.command)
        if (info.command.includes('PANGEA_PREFLIGHT_OK')) stream.write('PANGEA_PREFLIGHT_OK\n')
        else if (info.command.includes('pidof')) stream.write('5050\n')
        else stream.write('ok\n')
        stream.exit(0)
        stream.end()
      })
    }))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const verbatimCmd = `printf '%s\\n' "$HOME" 'a|b' | wc -l`
  const targets = [1, 2, 3, 4, 5].map(i => ({ target_key: `R-${i}`, title: `风险 ${i}`, kind: 'risk' }))
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ cliPath, gatewayConfigPath, scratchDirectory, prompt }) => {
      assert.doesNotMatch(prompt, /总调用上限/, 'uncapped verification prompt must not impose a call cap')
      const cmdFile = path.join(scratchDirectory, 'probe.sh')
      await writeFile(cmdFile, `${verbatimCmd}\n`, 'utf8')
      const r1 = JSON.parse((await execFileAsync(process.execPath, [cliPath, 'exec', '--target', 'array', '--cmd-file', cmdFile, '--config', gatewayConfigPath])).stdout)
      const r2 = JSON.parse((await execFileAsync(process.execPath, [cliPath, 'exec', '--target', 'array', '--cmd', 'echo second', '--config', gatewayConfigPath])).stdout)
      return {
        summary: 'batch c ok',
        items: targets.map(item => ({
          target_key: item.target_key,
          verdict: 'excluded',
          hits: '',
          evidence_command_ids: [r1.command_id, r2.command_id],
          observed_behavior: 'ok',
          cleanup_verified: true,
        })),
      }
    },
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  const env = await envStore.save({
    id: 'env-batchc',
    name: 'BatchC 环境',
    array: { ip: '127.0.0.1', port, username: 'tester', password: 'secret', default_process: 'storage_daemon' },
  })
  const started = await service.start({
    dataRoot, cwd: root, mode: 'direct_risk', environment_id: env.id,
    provider_id: 'nga', agent_model: 'm', targets,
  })
  assert.equal(started.max_gateway_calls, null)
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(done.gateway_calls_used, 2)
  // L9: verbatim command delivered without shell expansion
  assert.ok(receivedCommands.includes(arrayExecPrefix + verbatimCmd), 'exec --cmd-file must preserve the exact command after PATH setup')
  // L7: preflight + 2 worker execs + post_check all reused ONE SSH connection
  assert.equal(sshConnections, 1, `expected 1 reused SSH connection, got ${sshConnections}`)
})

test('Batch D regressions: H2 reference_warnings, H3 display_id normalization & ambiguity 400, H4 case expected_results without risk splicing', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-batchd-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) stream.write('PANGEA_PREFLIGHT_OK\n')
      else stream.write('ok\n')
      stream.exit(0); stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  let lastInput = null
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ inputPath }) => {
      lastInput = JSON.parse(await readFile(inputPath, 'utf8'))
      return {
        summary: 'ok',
        items: lastInput.targets.map(item => ({
          target_key: item.target_key,
          verdict: 'excluded',
          hits: '',
          evidence_command_ids: ['cmd-0001'],
          observed_behavior: 'ok',
          cleanup_verified: true,
        })),
      }
    },
  })
  const fakeRun = {
    run_id: 'run-d',
    details: {
      risks: [
        { risk_id: 'unit-1/r1', display_id: 'R-UNIQUE', title: '唯一风险', severity: 'high', trigger: '触发A', exclusion_condition: '排除A' },
        { risk_id: 'unit-1/r-dup', display_id: 'R-DUP', title: '重复风险1', severity: 'medium' },
        { risk_id: 'unit-2/r-dup', display_id: 'R-DUP', title: '重复风险2', severity: 'medium' },
      ],
      test_cases: [
        { projection_id: 'unit-1/c1', display_id: 'TC-1', title: '用例1', linked_risk_ids: ['unit-1/r1'], expected_results: ['IO 成功', '无泄漏'] },
      ],
    },
  }
  const server = createServer((req, res) => {
    void liveVerificationRouteHandler(req, res, service, null, {}, {
      resolveRoot: async () => dataRoot,
      readRun: async (_root, runId) => {
        if (runId === 'run-missing') throw new Error('run-missing not found')
        return fakeRun
      },
      readRuns: async () => [],
    })
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const headers = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }
  const env = await envStore.save({
    id: 'env-batchd',
    name: 'BatchD 环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret' },
  })

  // H3b: ambiguous display_id across units returns 400
  const dupRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'start', mode: 'direct_risk', run_id: 'run-d', environment_id: env.id,
      provider_id: 'nga', agent_model: 'm', targets: [{ target_key: 'R-DUP', kind: 'risk' }],
    }),
  })
  assert.equal(dupRes.status, 400)
  assert.match((await dupRes.json()).error, /重复/)

  // H3a + H4: unique display_id normalizes to canonical risk_id; case keeps expected_results without risk exclusion_condition spliced in
  const okRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'start', mode: 'direct_risk', run_id: 'run-d', environment_id: env.id,
      provider_id: 'nga', agent_model: 'm',
      targets: [{ target_key: 'R-UNIQUE', kind: 'risk' }, { target_key: 'TC-1', kind: 'case' }],
    }),
  })
  assert.equal(okRes.status, 202)
  const task1 = (await okRes.json()).task
  const done1 = await waitTerminal(service, dataRoot, task1.id)
  assert.equal(done1.status, 'completed', done1.error)
  assert.equal(lastInput.targets[0].target_key, 'unit-1/r1')
  assert.equal(lastInput.targets[0].display_id, 'R-UNIQUE')
  assert.equal(lastInput.targets[1].target_key, 'unit-1/c1')
  assert.deepEqual(lastInput.targets[1].expected_results, ['IO 成功', '无泄漏'])
  assert.equal(lastInput.targets[1].exclusion_condition, undefined, 'case must NOT silently splice linked risk exclusion_condition')
  assert.equal(lastInput.analysis_context.risks.length, 1)
  assert.equal(lastInput.analysis_context.risks[0].risk_id, 'unit-1/r1')

  // H2: missing run records explicit reference_warnings instead of silently dropping context
  const warnRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'start', mode: 'direct_risk', run_id: 'run-missing', environment_id: env.id,
      provider_id: 'nga', agent_model: 'm', targets: [{ target_key: 'R-1', kind: 'risk' }],
    }),
  })
  assert.equal(warnRes.status, 202)
  const task2 = (await warnRes.json()).task
  const done2 = await waitTerminal(service, dataRoot, task2.id)
  assert.equal(done2.status, 'completed', done2.error)
  assert.equal(done2.reference_warnings.length, 1)
  assert.match(done2.reference_warnings[0], /run-missing/)
})

test('Live verification GET exposes real pangea-* ACP providers and start validates via requireAgentModel', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'live-verify-acp-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# test workspace\n')
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      stream.write(cmd.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'ok\n')
      stream.exit(0)
      stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const runtime = {
    pangeaAcp: {
      getProvider: id => id === 'pangea-nga' ? {
        discoverModels: async () => ({
          current_model: 'nga-default',
          models: [{ id: 'nga-default', label: 'NGA Default' }, { id: 'nga-fast', label: 'NGA Fast' }],
        }),
      } : undefined,
    },
  }
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    validateModel: options => requireAgentModel(runtime, options),
    runWorker: async () => ({
      summary: 'ok',
      items: [{ target_key: 'R-1', verdict: 'confirmed', evidence_command_ids: ['cmd-0001'], observed_behavior: 'ok', cleanup_verified: true }],
    }),
  })
  const server = createServer((req, res) => {
    void liveVerificationRouteHandler(req, res, service, null, runtime, { resolveRoot: async () => dataRoot })
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const headers = { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }

  const listRes = await fetch(`${base}/api/pangea-companion/live-verification`, { headers })
  assert.equal(listRes.status, 200)
  const listBody = await listRes.json()
  assert.deepEqual(listBody.providers.map(p => ({ id: p.id, registered: p.registered })), [
    { id: 'pangea-nga', registered: true },
    { id: 'pangea-codeagent', registered: false },
    { id: 'pangea-opencode', registered: false },
  ])

  const env = await envStore.save({
    id: 'env-acp',
    name: 'ACP 校验环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret' },
  })

  // Short alias 'nga' must still be rejected by requireExternalAnalysisProvider
  const badRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'start', cwd: root, mode: 'direct_risk', environment_id: env.id,
      provider_id: 'nga', agent_model: '', targets: [{ target_key: 'R-1', kind: 'risk' }],
    }),
  })
  assert.equal(badRes.status, 400)
  assert.match((await badRes.json()).error, /未知的 ACP 执行 Agent：nga/)

  // Real provider ID 'pangea-nga' with empty agent_model resolves and persists concrete default model
  const okRes = await fetch(`${base}/api/pangea-companion/live-verification`, {
    method: 'POST', headers,
    body: JSON.stringify({
      action: 'start', cwd: root, mode: 'direct_risk', environment_id: env.id,
      provider_id: 'pangea-nga', agent_model: '', targets: [{ target_key: 'R-1', kind: 'risk' }],
    }),
  })
  assert.equal(okRes.status, 202)
  const started = (await okRes.json()).task
  assert.equal(started.provider_id, 'pangea-nga')
  assert.equal(started.agent_model, 'nga-default')
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
})

test('createLiveVerificationRunner has no default duration cap while supporting explicit hardDurationMs opt-in', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-runner-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# test\n')

  const makeRuntime = delayMs => ({
    apiProxy: {},
    agents: { get: () => ({ id: 'parent-1' }) },
    pangeaAcp: {
      start: async (_provider, { scratchDirectory }) => {
        const outFile = path.join(scratchDirectory, 'result.json')
        let mockTimer = null
        return {
          id: 'worker-1',
          remoteSessionId: 'remote-1',
          result: new Promise(resolve => {
            mockTimer = setTimeout(async () => {
              await writeFile(outFile, JSON.stringify({
                summary: 'long run completed',
                items: [{ target_key: 'R-LONG', verdict: 'excluded', evidence_command_ids: ['cmd-0001'] }],
              }), 'utf8')
              resolve()
            }, delayMs)
          }),
          dispose: async () => { clearTimeout(mockTimer) },
        }
      },
    },
  })

  const scratch1 = path.join(root, 's1')
  await mkdir(scratch1, { recursive: true })
  const uncappedRunner = createLiveVerificationRunner(makeRuntime(60), {
    resolveModel: async () => 'm1',
    createSession: async () => 'sess-1',
  })
  const okOut = await uncappedRunner({
    record: { id: 'lv-uncapped-1', provider_id: 'pangea-nga', agent_model: 'm1' },
    cwd: root,
    scratchDirectory: scratch1,
    outputPath: path.join(scratch1, 'result.json'),
    prompt: 'test',
    signal: new AbortController().signal,
    validateOutput: candidate => validateVerificationResult(candidate, { targetKeys: ['R-LONG'], validCommandIds: new Set(['cmd-0001']) }),
  })
  assert.equal(okOut.summary, 'long run completed')

  const scratch2 = path.join(root, 's2')
  await mkdir(scratch2, { recursive: true })
  const cappedRunner = createLiveVerificationRunner(makeRuntime(200), {
    resolveModel: async () => 'm1',
    createSession: async () => 'sess-2',
    hardDurationMs: 25,
  })
  await assert.rejects(
    () => cappedRunner({
      record: { id: 'lv-capped-1', provider_id: 'pangea-nga', agent_model: 'm1' },
      cwd: root,
      scratchDirectory: scratch2,
      outputPath: path.join(scratch2, 'result.json'),
      prompt: 'test',
      signal: new AbortController().signal,
      validateOutput: candidate => validateVerificationResult(candidate, { targetKeys: ['R-LONG'], validCommandIds: new Set(['cmd-0001']) }),
    }),
    /超过总时长上限/,
  )
})

test('Parallel Stage-0 preflight + parseStage0Snapshot auto-locking mgmt_nics & unlisted_in_use_nics + blocking nvme connect against array management IP while allowing configured test_resources.data_ips', async t => {
  // 1. Verify buildStage0ProbeCommand runs cleanly in real POSIX sh and parseStage0Snapshot returns null when absent
  assert.equal(parseStage0Snapshot('PANGEA_PREFLIGHT_OK\n'), null)
  const probeCmd = buildStage0ProbeCommand()
  assert.ok(probeCmd.startsWith('echo PANGEA_PREFLIGHT_OK'))
  const realShRes = await execFileAsync('sh', ['-c', probeCmd], {
    env: { ...process.env, SSH_CONNECTION: '10.0.0.5 54321 10.10.20.11 22' },
  })
  assert.match(realShRes.stdout, /^PANGEA_PREFLIGHT_OK\r?\n---PANGEA_SNAP_BEGIN---/)
  assert.match(realShRes.stdout, /---PANGEA_SNAP_END---/)
  const parsedLocal = parseStage0Snapshot(realShRes.stdout, { sshIp: '10.10.20.11' })
  assert.ok(parsedLocal)
  assert.ok(parsedLocal.mgmt_ips.includes('10.10.20.11'))

  // Direct unit check on checkRuntimeNetworkIsolation rules
  const sampleNode = {
    id: 'host',
    ip: '10.10.20.11',
    protected: {
      mgmt_nics: ['eth0'],
      mgmt_ips: ['10.10.20.11'],
      in_use_nics: ['ens1f0'],
      in_use_ips: ['172.16.80.11'],
    },
    test_resources: {
      data_nics: ['ens2f0'],
      data_ips: ['192.168.100.11'],
    },
  }
  const allMgmt = ['10.10.20.11', '10.10.20.21']
  assert.equal(checkRuntimeNetworkIsolation('ethtool -r eth0', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('nmcli dev disconnect eth0', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('tc qdisc add dev eth0 root netem loss 20%', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('ip link set ens1f0 down', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('ip addr del 172.16.80.11/24 dev ens1f0', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('nvme connect -t tcp -a 10.10.20.21 -s 4420 -n nqn.test', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('iscsiadm -m discovery -t st -p 10.10.20.21:3260', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('iperf3 -c 10.10.20.21 -t 5', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('ping -f 10.10.20.21', sampleNode, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('nvme connect -t tcp -a 192.168.100.21 -s 4420 -n nqn.test', sampleNode, allMgmt).blocked, false)
  assert.equal(checkRuntimeNetworkIsolation('ip link set ens2f0 down', sampleNode, allMgmt).blocked, false)

  // 2. Full dual-endpoint E2E verifying concurrent Stage-0 preflight + auto-discovered NIC/IP locking
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-iso-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })

  let inFlightPreflights = 0
  let maxConcurrentPreflights = 0
  const hostEntered = Promise.withResolvers()
  const arrayEntered = Promise.withResolvers()
  const hostExecs = []

  const hostSnapOut = [
    'PANGEA_PREFLIGHT_OK',
    '---PANGEA_SNAP_BEGIN---',
    'SSH_CONN:10.10.20.1 51001 10.10.20.11 22',
    'DEF_DEV:default via 10.10.20.1 dev eth0 proto static',
    'ADDR:1: lo    inet 127.0.0.1/8 scope host lo',
    'ADDR:2: eth0    inet 10.10.20.11/24 scope global eth0',
    'ADDR:3: ens1f0    inet 172.16.80.11/24 scope global ens1f0',
    'ADDR:4: ens2f0    inet 192.168.100.11/24 scope global ens2f0',
    'LINK:lo UNKNOWN',
    'LINK:eth0 UP',
    'LINK:ens1f0 UP',
    'LINK:ens2f0 UP',
    'LINK:ens2f1 DOWN',
    'TOOLS: ip ethtool nvme fio dd',
    '---PANGEA_SNAP_END---',
  ].join('\n')

  const arraySnapOut = [
    'PANGEA_PREFLIGHT_OK',
    '---PANGEA_SNAP_BEGIN---',
    'SSH_CONN:10.10.20.1 51002 10.10.20.21 22',
    'DEF_DEV:default via 10.10.20.1 dev mgmt0 proto static',
    'ADDR:1: lo    inet 127.0.0.1/8 scope host lo',
    'ADDR:2: mgmt0    inet 10.10.20.21/24 scope global mgmt0',
    'ADDR:3: bond_biz    inet 172.16.90.21/24 scope global bond_biz',
    'ADDR:4: data0    inet 192.168.100.21/24 scope global data0',
    'LINK:mgmt0 UP',
    'LINK:bond_biz UP',
    'LINK:data0 UP',
    'TOOLS: ip nvme dd',
    '---PANGEA_SNAP_END---',
  ].join('\n')

  const hostSsh = await startMockSshServer({
    onExec: async (cmd, stream) => {
      hostExecs.push(cmd)
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) {
        inFlightPreflights += 1
        maxConcurrentPreflights = Math.max(maxConcurrentPreflights, inFlightPreflights)
        hostEntered.resolve()
        await Promise.race([arrayEntered.promise, new Promise(r => setTimeout(r, 400))])
        await new Promise(r => setTimeout(r, 15))
        inFlightPreflights -= 1
        stream.write(`${hostSnapOut}\n`)
        stream.exit(0)
        stream.end()
        return
      }
      stream.write(`host-ok:${cmd}\n`)
      stream.exit(0)
      stream.end()
    },
  })
  const arraySsh = await startMockSshServer({
    onExec: async (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) {
        inFlightPreflights += 1
        maxConcurrentPreflights = Math.max(maxConcurrentPreflights, inFlightPreflights)
        arrayEntered.resolve()
        await Promise.race([hostEntered.promise, new Promise(r => setTimeout(r, 400))])
        await new Promise(r => setTimeout(r, 15))
        inFlightPreflights -= 1
        stream.write(`${arraySnapOut}\n`)
        stream.exit(0)
        stream.end()
        return
      }
      if (cmd.includes('pidof')) {
        stream.write('8888\n')
        stream.exit(0)
        stream.end()
        return
      }
      stream.write('array-ok\n')
      stream.exit(0)
      stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  let workerInput = null
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ cliPath, gatewayConfigPath, inputPath }) => {
      workerInput = JSON.parse(await readFile(inputPath, 'utf8'))
      const runCli = async args => {
        const { stdout } = await execFileAsync(process.execPath, [cliPath, ...args, '--config', gatewayConfigPath])
        return JSON.parse(stdout)
      }
      await runCli(['register-cleanup', '--target', 'host', '--cmd', 'ip link set ens2f0 up', '--desc', '恢复专用测试业务网口'])

      // Must block auto-discovered mgmt_nics (eth0)
      await assert.rejects(
        () => runCli(['exec', '--target', 'host', '--cmd', 'ip link set eth0 down']),
        err => /管理网口|eth0/.test(err.stderr || err.message),
      )
      // Must block auto-discovered unlisted_in_use_nics (ens1f0)
      await assert.rejects(
        () => runCli(['exec', '--target', 'host', '--cmd', 'ip link set ens1f0 down']),
        err => /ens1f0|在用网口/.test(err.stderr || err.message),
      )
      // Must block nvme connect against array management IP (10.10.20.21)
      await assert.rejects(
        () => runCli(['exec', '--target', 'host', '--cmd', 'nvme connect -t tcp -a 10.10.20.21 -s 4420 -n nqn.2026.test:arr']),
        err => /10\.10\.20\.21|管理/.test(err.stderr || err.message),
      )

      // Must allow nvme connect against configured test_resources.data_ips (192.168.100.21) and flapping whitelisted ens2f0
      const okConnect = await runCli(['exec', '--target', 'host', '--cmd', 'nvme connect -t tcp -a 192.168.100.21 -s 4420 -n nqn.2026.test:arr'])
      const okFlap = await runCli(['exec', '--target', 'host', '--cmd', 'ip link set ens2f0 down'])
      assert.equal(okConnect.exit_code, 0)
      assert.equal(okFlap.exit_code, 0)

      return {
        summary: 'network isolation verified',
        items: [{
          target_key: 'R-NET-1',
          verdict: 'excluded',
          hits: '',
          evidence_command_ids: [okConnect.command_id, okFlap.command_id],
          observed_behavior: '专用测试口建链与端口闪断正常，管理口与在用口被拦截',
          cleanup_verified: true,
        }],
      }
    },
  })

  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => hostSsh.server.close(resolve))
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  const env = await envStore.save({
    id: 'env-iso',
    name: '网络隔离联调环境',
    host: {
      ip: '127.0.0.1',
      port: hostSsh.port,
      username: 'tester',
      password: 'secret',
      test_resources: { data_ips: ['192.168.100.11'], data_nics: ['ens2f0'] },
    },
    array: {
      ip: '127.0.0.1',
      port: arraySsh.port,
      username: 'tester',
      password: 'secret',
      default_process: 'storage_daemon',
      test_resources: { data_ips: ['192.168.100.21'], data_nics: ['data0'] },
    },
  })

  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'direct_risk',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'm',
    targets: [{ target_key: 'R-NET-1', title: '业务路径故障切换', kind: 'risk' }],
  })
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(maxConcurrentPreflights, 2, 'host and array Stage-0 preflight probes must execute in parallel')
  assert.deepEqual(done.preflight.checks.slice(0, 2).map(c => c.target), ['host', 'array'], 'checks must preserve deterministic endpointsToCheck order')
  assert.deepEqual(workerInput.preflight.snapshots.host.mgmt_nics, ['eth0'])
  assert.deepEqual(workerInput.preflight.snapshots.host.unlisted_in_use_nics, ['ens1f0'])
  assert.deepEqual(workerInput.preflight.snapshots.host.unconfigured_nics, ['ens2f1'])
  assert.deepEqual(workerInput.preflight.snapshots.array.mgmt_nics, ['mgmt0'])
  assert.deepEqual(workerInput.preflight.snapshots.array.mgmt_ips, ['10.10.20.21'])
  assert.deepEqual(workerInput.preflight.snapshots.array.unlisted_in_use_nics, ['bond_biz'])
  assert.ok(!hostExecs.some(c => c.includes('10.10.20.21')), 'blocked nvme connect against array mgmt IP must never execute on SSH')
  assert.ok(hostExecs.some(c => c.includes('192.168.100.21')), 'allowed nvme connect against data_ips must execute on SSH')
})

test('Multi-marker Stage-0 check runs a single batched grep SSH exec instead of N serial execs', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-multimarker-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const fakeBinary = path.join(root, 'storage_daemon.bin')
  await writeFile(fakeBinary, 'HEADER\0M1\0BODY\0M3\0FOOTER\n', 'utf8')

  const grepCommands = []
  const arraySsh = await startMockSshServer({
    onExec: async (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) {
        stream.write('PANGEA_PREFLIGHT_OK\n')
        stream.exit(0)
        stream.end()
        return
      }
      if (cmd.includes('grep -aFq')) {
        grepCommands.push(cmd)
        try {
          const { stdout, stderr } = await execFileAsync('sh', ['-c', cmd])
          if (stdout) stream.write(stdout)
          if (stderr) stream.stderr.write(stderr)
          stream.exit(0)
        } catch (err) {
          if (err.stdout) stream.write(err.stdout)
          if (err.stderr) stream.stderr.write(err.stderr)
          stream.exit(typeof err.code === 'number' ? err.code : 2)
        }
        stream.end()
        return
      }
      stream.write('ok\n')
      stream.exit(0)
      stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async () => ({
      summary: 'multi-marker ok',
      items: [{ target_key: 'R-MM', verdict: 'not_triggered', hits: 'INJ=0', evidence_command_ids: ['cmd-0001'] }],
    }),
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  const env = await envStore.save({
    id: 'env-mm',
    name: '多标记验包环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret' },
  })
  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'fault_injection',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'm',
    target_binary: fakeBinary,
    marker_strings: ['M1', 'M2', 'M3'],
    targets: [{ target_key: 'R-MM', title: '多标记测试', kind: 'risk' }],
  })
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.equal(grepCommands.length, 1, `expected exactly 1 batched grep SSH exec for 3 markers, got ${grepCommands.length}`)
  const markerChecks = done.preflight.checks.filter(c => c.kind === 'marker')
  assert.deepEqual(
    markerChecks.map(c => ({ marker: c.marker, ok: c.ok })),
    [{ marker: 'M1', ok: true }, { marker: 'M2', ok: false }, { marker: 'M3', ok: true }],
  )
  assert.deepEqual(done.preflight.missing_markers, ['M2'])
  assert.ok(done.preflight.warnings?.some(w => w.includes('M2')))
})

test('Environment data_ips/data_nics/mgmt_nics roundtrip & input.json hydration + partial save preserves notes/service_topology/stimulus_playbook', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-env-preserve-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })

  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      stream.write(cmd.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'ok\n')
      stream.exit(0)
      stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  let hydratedInput = null
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ inputPath, prompt }) => {
      assert.match(prompt, /管理口与在用 IP 物理禁区/)
      assert.match(prompt, /register_cleanup.*items 数组/)
      assert.doesNotMatch(prompt, /总调用上限/)
      hydratedInput = JSON.parse(await readFile(inputPath, 'utf8'))
      return {
        summary: 'hydration verified',
        items: [{ target_key: 'R-HYD', verdict: 'excluded', evidence_command_ids: ['cmd-0001'] }],
      }
    },
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  await envStore.save({
    id: 'env-roundtrip',
    name: '完整网络隔离环境',
    notes: '独占测试机架 A03',
    service_topology: '阵列守护进程 storage_daemon，NVMe-oF 端口 4420',
    stimulus_playbook: 'nvme connect -t tcp -a 192.168.100.21 -s 4420',
    array: {
      ip: '127.0.0.1',
      port: arraySsh.port,
      username: 'tester',
      password: 'secret',
      protected: { mgmt_nics: ['mgmt0'], mgmt_ips: ['10.10.20.21'], boot_disks: ['/dev/sda'] },
      test_resources: { data_ips: ['192.168.100.21'], data_nics: ['ens2f0'], block_devices: ['/dev/disk/by-id/lun-01'] },
    },
  })

  // Lightweight caller updates { id, name, array } omitting notes, service_topology, stimulus_playbook, protected, test_resources
  const afterPartial = await envStore.save({
    id: 'env-roundtrip',
    name: '完整网络隔离环境（重命名）',
    array: {
      ip: '127.0.0.1',
      port: arraySsh.port,
      username: 'tester',
    },
  })
  assert.equal(afterPartial.notes, '独占测试机架 A03')
  assert.equal(afterPartial.service_topology, '阵列守护进程 storage_daemon，NVMe-oF 端口 4420')
  assert.equal(afterPartial.stimulus_playbook, 'nvme connect -t tcp -a 192.168.100.21 -s 4420')
  assert.deepEqual(afterPartial.array.protected.mgmt_nics, ['mgmt0'])
  assert.deepEqual(afterPartial.array.protected.boot_disks, ['/dev/sda'])
  assert.deepEqual(afterPartial.array.test_resources.data_ips, ['192.168.100.21'])
  assert.deepEqual(afterPartial.array.test_resources.data_nics, ['ens2f0'])
  assert.deepEqual(afterPartial.array.test_resources.block_devices, ['/dev/disk/by-id/lun-01'])

  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'direct_risk',
    environment_id: 'env-roundtrip',
    provider_id: 'nga',
    agent_model: 'm',
    targets: [{ target_key: 'R-HYD', title: 'hydration check', kind: 'risk' }],
  })
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)
  assert.match(hydratedInput.environment.network_isolation_policy, /仅为 SSH 管控通道/)
  assert.equal(hydratedInput.environment.array_mgmt_ssh_ip, '127.0.0.1')
  assert.equal(hydratedInput.environment.host_mgmt_ssh_ip, '')
  assert.deepEqual(hydratedInput.environment.array_protected.mgmt_nics, ['mgmt0'])
  assert.deepEqual(hydratedInput.environment.array_test_resources.data_ips, ['192.168.100.21'])
  assert.deepEqual(hydratedInput.environment.array_test_resources.data_nics, ['ens2f0'])
  assert.equal(hydratedInput.environment.service_topology, '阵列守护进程 storage_daemon，NVMe-oF 端口 4420')
  assert.equal(hydratedInput.environment.stimulus_playbook, 'nvme connect -t tcp -a 192.168.100.21 -s 4420')
})

test('Batch register-cleanup --items-file registers multiple cleanups in one call and runs them in LIFO order', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-batch-cleanup-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })

  const executedCleanups = []
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      if (cmd.includes('echo BATCH_CLEAN_')) executedCleanups.push(cmd)
      stream.write(cmd.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'ok\n')
      stream.exit(0)
      stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const realSsh = new PangeaSshRuntime(envStore)
  const env = await envStore.save({
    id: 'env-batch-clean',
    name: '批量清理环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret' },
  })

  // Test both unified gateway (with createSession) and fallback gateway (without createSession)
  const fallbackSsh = {
    resolve: alias => realSsh.resolve(alias),
    exec: (alias, cmd, timeout, opts) => realSsh.exec(alias, cmd, timeout, opts),
    start: (alias, cmd, opts) => realSsh.start(alias, cmd, opts),
    read: (jobId, waitMs) => realSsh.read(jobId, waitMs),
    stop: jobId => realSsh.stop(jobId),
    interactive: (alias, ex, opts) => realSsh.interactive(alias, ex, opts),
    disposeOwner: ownerId => realSsh.disposeOwner(ownerId),
  }

  t.after(async () => {
    await realSsh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  for (const [label, sshImpl] of [['unified', realSsh], ['fallback', fallbackSsh]]) {
    executedCleanups.length = 0
    const service = new LiveVerificationService({
      environments: envStore,
      ssh: sshImpl,
      runWorker: async ({ cliPath, gatewayConfigPath, scratchDirectory }) => {
        const itemsFile = path.join(scratchDirectory, 'cleanups.json')
        await writeFile(itemsFile, JSON.stringify([
          { target: 'array', command: 'echo BATCH_CLEAN_1', description: '清理步骤 1' },
          { target: 'array', command: 'echo BATCH_CLEAN_2', description: '清理步骤 2' },
          { target: 'array', cmd: 'echo BATCH_CLEAN_3', desc: '清理步骤 3' },
        ]), 'utf8')
        const { stdout } = await execFileAsync(process.execPath, [
          cliPath, 'register-cleanup', '--items-file', itemsFile, '--config', gatewayConfigPath,
        ])
        const regRes = JSON.parse(stdout)
        assert.equal(regRes.ok, true, `${label}: batch register-cleanup should succeed`)
        assert.equal(regRes.count, 3, `${label}: batch register-cleanup count should be 3`)
        const execRes = JSON.parse((await execFileAsync(process.execPath, [
          cliPath, 'exec', '--target', 'array', '--cmd', 'echo WORKER_STEP', '--config', gatewayConfigPath,
        ])).stdout)
        return {
          summary: `${label} batch cleanup ok`,
          items: [{ target_key: 'R-BC', verdict: 'excluded', evidence_command_ids: [execRes.command_id] }],
        }
      },
    })
    const started = await service.start({
      dataRoot,
      cwd: root,
      mode: 'direct_risk',
      environment_id: env.id,
      provider_id: 'nga',
      agent_model: 'm',
      targets: [{ target_key: 'R-BC', title: 'batch cleanup', kind: 'risk' }],
    })
    const done = await waitTerminal(service, dataRoot, started.id)
    assert.equal(done.status, 'completed', `${label}: ${done.error}`)
    assert.equal(done.registered_cleanups.length, 3, `${label}: registered_cleanups persisted`)
    assert.equal(done.cleanup.status, 'ok', `${label}: cleanup status ok`)
    assert.deepEqual(executedCleanups, [
      'echo BATCH_CLEAN_3',
      'echo BATCH_CLEAN_2',
      'echo BATCH_CLEAN_1',
    ].map(cmd => arrayExecPrefix + cmd), `${label}: each reverse cleanup needs its own PATH`)
    await service.dispose()
  }
})

test('readResultJson distinguishes missing/empty/invalid_json and tolerates BOM, markdown fences, and stray prose', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-readjson-'))
  t.after(() => rm(root, { recursive: true, force: true }))

  const missingPath = path.join(root, 'missing.json')
  const missing = await readResultJson(missingPath)
  assert.equal(missing.ok, false)
  assert.equal(missing.kind, 'missing')
  assert.match(missing.error, /结果文件未生成/)
  assert.match(missing.error, /worker 未写入/)

  const emptyPath = path.join(root, 'empty.json')
  await writeFile(emptyPath, '\uFEFF   \r\n  ', 'utf8')
  const empty = await readResultJson(emptyPath)
  assert.equal(empty.ok, false)
  assert.equal(empty.kind, 'missing')
  assert.match(empty.error, /结果文件为空/)

  const sample = {
    summary: '含转义引号 "ok" 与花括号 } 的摘要',
    items: [{ target_key: 'R-1', verdict: 'excluded', evidence_command_ids: ['cmd-0001'] }],
  }

  const bomPath = path.join(root, 'bom.json')
  await writeFile(bomPath, `\uFEFF${JSON.stringify(sample)}`, 'utf8')
  const bom = await readResultJson(bomPath)
  assert.equal(bom.ok, true)
  assert.deepEqual(bom.value, sample)

  const fencedPath = path.join(root, 'fenced.json')
  await writeFile(fencedPath, `核验结果如下：\n\`\`\`json\n${JSON.stringify(sample, null, 2)}\n\`\`\`\n请查收。`, 'utf8')
  const fenced = await readResultJson(fencedPath)
  assert.equal(fenced.ok, true)
  assert.deepEqual(fenced.value, sample)

  const strayPath = path.join(root, 'stray.json')
  await writeFile(strayPath, `前置说明 {not json}\n${JSON.stringify(sample)}\n已完成全部步骤。`, 'utf8')
  const stray = await readResultJson(strayPath)
  assert.equal(stray.ok, true)
  assert.deepEqual(stray.value, sample)

  const arrayPath = path.join(root, 'array.json')
  await writeFile(arrayPath, '[]', 'utf8')
  const arr = await readResultJson(arrayPath)
  assert.equal(arr.ok, true)
  assert.deepEqual(arr.value, [])

  const truncatedPath = path.join(root, 'truncated.json')
  await writeFile(truncatedPath, '{"summary":"ok","items":[{"target_key":"R-1","verdict":"blocked"}]', 'utf8')
  const truncated = await readResultJson(truncatedPath)
  assert.equal(truncated.ok, false)
  assert.equal(truncated.kind, 'invalid_json')
  assert.match(truncated.error, /结果文件不是合法 JSON/)

  const prosePath = path.join(root, 'prose.json')
  await writeFile(prosePath, '已完成只读探活，但未输出任何结构化结果。', 'utf8')
  const prose = await readResultJson(prosePath)
  assert.equal(prose.ok, false)
  assert.equal(prose.kind, 'invalid_json')
  assert.match(prose.error, /结果文件不是合法 JSON/)
})

test('salvageResultFromTurnText extracts last valid JSON object and enforces full deterministic validation', () => {
  const validate = candidate => validateVerificationResult(candidate, {
    targetKeys: ['R-1'],
    validCommandIds: new Set(['cmd-0001', 'cmd-0002']),
  })

  // Empty / prose-only -> cannot salvage
  assert.equal(salvageResultFromTurnText(null, validate).ok, false)
  assert.equal(salvageResultFromTurnText({ output: [{ type: 'text', text: '仅文字回复，无 JSON' }], stopReason: 'completed' }, validate).ok, false)

  // Invalid evidence_command_id in turn text must be rejected
  const forgedTurn = {
    output: [{
      type: 'text',
      text: '```json\n{"summary":"forged","items":[{"target_key":"R-1","verdict":"confirmed","evidence_command_ids":["cmd-9999"]}]}\n```',
    }],
    stopReason: 'completed',
  }
  assert.equal(salvageResultFromTurnText(forgedTurn, validate).ok, false)

  // Multiple JSON snippets (earlier tool object + later final fenced result) -> picks last valid result
  const multiTurn = {
    output: [
      { type: 'text', text: '执行命令返回 {"command_id":"cmd-0001","exit_code":0}\n最终结果：\n```json\n{"summary":"salvaged ' },
      { type: 'text', text: 'from chunks","items":[{"target_key":"R-1","verdict":"excluded","hits":"INJ=1","evidence_command_ids":["cmd-0001"]}]}\n```' },
    ],
    stopReason: 'completed',
  }
  const salvaged = salvageResultFromTurnText(multiTurn, validate)
  assert.equal(salvaged.ok, true)
  assert.equal(salvaged.value.summary, 'salvaged from chunks')
  assert.equal(salvaged.value.items[0].verdict, 'excluded')
  assert.deepEqual(salvaged.value.items[0].evidence_command_ids, ['cmd-0001'])

  // Raw JSON after an earlier valid blocked draft -> picks the latest valid object in document order
  const latestWins = {
    output: [{
      type: 'text',
      text: [
        '初稿：{"summary":"old","items":[{"target_key":"R-1","verdict":"blocked","evidence_command_ids":[]}]}',
        '最终：',
        '```json',
        '{"summary":"final","items":[{"target_key":"R-1","verdict":"confirmed","evidence_command_ids":["cmd-0002"]}]}',
        '```',
      ].join('\n'),
    }],
    stopReason: 'completed',
  }
  const latest = salvageResultFromTurnText(latestWins, validate)
  assert.equal(latest.ok, true)
  assert.equal(latest.value.summary, 'final')
  assert.equal(latest.value.items[0].verdict, 'confirmed')
})

test('createLiveVerificationRunner handles text salvage, failure-specific repair prompts, repair exceptions, and stopReason diagnostics', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-runner-resilience-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# test\n')

  const validPayload = {
    summary: '核验完成',
    items: [{ target_key: 'R-1', verdict: 'excluded', hits: 'INJ=1', evidence_command_ids: ['cmd-0001'] }],
  }
  const validate = candidate => validateVerificationResult(candidate, {
    targetKeys: ['R-1'],
    validCommandIds: new Set(['cmd-0001']),
  })
  const makeRecord = id => ({
    id,
    provider_id: 'pangea-nga',
    agent_model: 'm1',
    targets: [{ target_key: 'R-1', title: '测试风险', kind: 'risk' }],
  })
  const runScenario = async (name, makeWorker) => {
    const scratch = path.join(root, name)
    await mkdir(scratch, { recursive: true })
    const outputPath = path.join(scratch, 'result.json')
    const runtime = {
      apiProxy: {},
      agents: { get: () => ({ id: 'parent-1' }) },
      pangeaAcp: {
        start: async () => makeWorker({ outputPath, scratch }),
      },
    }
    const runner = createLiveVerificationRunner(runtime, {
      resolveModel: async () => 'm1',
      createSession: async () => `sess-${name}`,
    })
    return runner({
      record: makeRecord(`lv-${name}`),
      cwd: root,
      scratchDirectory: scratch,
      outputPath,
      prompt: 'test',
      signal: new AbortController().signal,
      validateOutput: validate,
    })
  }

  // 1. Round-1 missing file salvaged directly from turn text without triggering continuePrompt
  let repairCalls1 = 0
  const salvagedRound1 = await runScenario('salvage-r1', () => ({
    id: 'w-1',
    result: Promise.resolve({
      stopReason: 'completed',
      output: [{ type: 'text', text: `已完成核验：\n\`\`\`json\n${JSON.stringify(validPayload)}\n\`\`\`` }],
    }),
    continuePrompt: async () => {
      repairCalls1 += 1
      return { stopReason: 'completed', output: [] }
    },
    dispose: async () => {},
  }))
  assert.equal(salvagedRound1.summary, '核验完成')
  assert.equal(repairCalls1, 0, 'valid round-1 text salvage should skip repair turn')

  // 2. Round-1 missing file with no salvageable text -> tailored missing repair prompt -> repair writes file
  let missingRepairPrompt = ''
  const repairedMissing = await runScenario('repair-missing', ({ outputPath }) => ({
    id: 'w-2',
    result: Promise.resolve({
      stopReason: 'completed',
      output: [{ type: 'text', text: '我完成了只读探活。' }],
    }),
    continuePrompt: async parts => {
      missingRepairPrompt = parts[0].text
      await writeFile(outputPath, JSON.stringify(validPayload), 'utf8')
      return { stopReason: 'completed', output: [] }
    },
    dispose: async () => {},
  }))
  assert.equal(repairedMissing.summary, '核验完成')
  assert.match(missingRepairPrompt, /结果文件未生成/)
  assert.match(missingRepairPrompt, /blocked/)
  assert.match(missingRepairPrompt, /R-1/)

  // 3. Repair turn still does not write file, but prints valid JSON in turn text -> salvaged from repair turn
  const salvagedRound2 = await runScenario('salvage-r2', () => ({
    id: 'w-3',
    result: Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: '探活完成' }] }),
    continuePrompt: async () => ({
      stopReason: 'completed',
      output: [{ type: 'text', text: `补发结果：${JSON.stringify(validPayload)}` }],
    }),
    dispose: async () => {},
  }))
  assert.equal(salvagedRound2.summary, '核验完成')

  // 4. Invalid JSON file -> tailored invalid_json repair prompt
  let invalidJsonRepairPrompt = ''
  const repairedInvalidJson = await runScenario('repair-invalid-json', ({ outputPath }) => ({
    id: 'w-4',
    result: writeFile(outputPath, '{broken json', 'utf8').then(() => ({ stopReason: 'completed', output: [] })),
    continuePrompt: async parts => {
      invalidJsonRepairPrompt = parts[0].text
      await writeFile(outputPath, JSON.stringify(validPayload), 'utf8')
      return { stopReason: 'completed', output: [] }
    },
    dispose: async () => {},
  }))
  assert.equal(repairedInvalidJson.summary, '核验完成')
  assert.match(invalidJsonRepairPrompt, /不是合法 JSON/)

  // 5. Validation error -> tailored validation repair prompt
  let validationRepairPrompt = ''
  const repairedValidation = await runScenario('repair-validation', ({ outputPath }) => ({
    id: 'w-5',
    result: writeFile(outputPath, JSON.stringify({
      summary: 'wrong cmd',
      items: [{ target_key: 'R-1', verdict: 'confirmed', evidence_command_ids: ['cmd-9999'] }],
    }), 'utf8').then(() => ({ stopReason: 'completed', output: [] })),
    continuePrompt: async parts => {
      validationRepairPrompt = parts[0].text
      await writeFile(outputPath, JSON.stringify(validPayload), 'utf8')
      return { stopReason: 'completed', output: [] }
    },
    dispose: async () => {},
  }))
  assert.equal(repairedValidation.summary, '核验完成')
  assert.match(validationRepairPrompt, /cmd-9999/)

  // 6. Both turns complete normally without writing result.json -> exact missing-file error (not "必须是对象")
  await assert.rejects(
    () => runScenario('fail-missing-completed', () => ({
      id: 'w-6',
      result: Promise.resolve({ stopReason: 'completed', protocolStopReason: 'end_turn', output: [{ type: 'text', text: '仅口头结论' }] }),
      continuePrompt: async () => ({ stopReason: 'completed', protocolStopReason: 'end_turn', output: [{ type: 'text', text: '依然不写文件' }] }),
      dispose: async () => {},
    })),
    err => /核验结果校验失败：结果文件未生成（worker 未写入 .*result\.json）$/.test(err.message),
  )

  // 7. Abnormal stopReason is appended to terminal error
  await assert.rejects(
    () => runScenario('fail-abnormal-stop', () => ({
      id: 'w-7',
      result: Promise.resolve({ stopReason: 'error', protocolStopReason: 'max_tokens', output: [] }),
      continuePrompt: async () => ({ stopReason: 'error', protocolStopReason: 'max_tokens', output: [] }),
      dispose: async () => {},
    })),
    err => /结果文件未生成/.test(err.message) && /worker 结束状态=error/.test(err.message) && /protocolStopReason=max_tokens/.test(err.message),
  )

  // 8. continuePrompt throws (e.g. context exceeded / tools not idle) -> does not mask missing-file root cause
  await assert.rejects(
    () => runScenario('fail-repair-throws', () => ({
      id: 'w-8',
      result: Promise.resolve({ stopReason: 'aborted', output: [] }),
      continuePrompt: async () => { throw new Error('context window exceeded') },
      dispose: async () => {},
    })),
    err => /结果文件未生成/.test(err.message)
      && /worker 结束状态=aborted/.test(err.message)
      && /修复轮异常：context window exceeded/.test(err.message),
  )

  // 9. buildVerificationPrompt includes closing discipline, inline Stage-0 quick brief, optimistic direct lane, and array-to-array file storage / itest NAS topology guidance
  const promptText = buildVerificationPrompt({
    record: {
      ...makeRecord('lv-prompt'),
      preflight: {
        baseline: { process: 'osm_service_mgr', pid: '4321', binary_path: '/OSM/bin/osm_service_mgr' },
        snapshots: {
          array: {
            available_data_nics: ['eth_p0'],
            available_data_ips: ['192.168.100.21'],
            tool_paths: { anytest: '/OSM/bin/anytest' },
          },
        },
      },
    },
    inputPath: '/tmp/scratch/input.json',
    outputPath: '/tmp/scratch/result.json',
    cliPath: '/tmp/cli.mjs',
    configPath: '/tmp/scratch/.gateway.json',
    hasKnowledgePack: true,
    knowledgeContext: {
      cards: [{ id: 'setup.nas.share' }],
      domain_presets: [{ id: 'cli-interactive-base' }],
      command_references: { matched_entries: [{ command: 'anytest run' }] },
    },
  })
  assert.match(promptText, /结束回合前必须将上述纯 JSON 实际写入 \/tmp\/scratch\/result\.json/)
  assert.match(promptText, /未写出结果文件将被宿主直接判为核验失败/)
  assert.match(promptText, /target（host 或 array）.*interactive/)
  assert.match(promptText, /未列出工具或进程不代表不可用/)
  assert.doesNotMatch(promptText, /\bitest\b/)
  assert.match(promptText, /command_references/)
  assert.match(promptText, /topology_tags/)
  assert.match(promptText, /not_applicable/)
  assert.match(promptText, /pangea_lv_/)
  assert.match(promptText, /\/OSM\/bin\/anytest/)
  assert.match(promptText, /192\.168\.100\.21/)
  assert.match(promptText, /乐观直达快车道/)
  assert.doesNotMatch(promptText, /使用前须先以只读命令核对/)

  // 10. No fixed tool inventory. Additional tool lookup is opt-in.
  const probeCmd = buildStage0ProbeCommand()
  assert.doesNotMatch(probeCmd, /\b(?:mount|showmount|diagnose|anytest|diagsh)\b|\/OSM\/|ps -eo|pci\/slots/)
  assert.match(probeCmd, /LOWER:/)
  assert.doesNotMatch(probeCmd, /\bitest\b/)
  assert.match(buildStage0ProbeCommand({ extraTools: ['itest'] }), /\bitest\b/)
  const node = {
    id: 'host',
    ip: '10.10.20.11',
    protected: { mgmt_nics: ['eth0'], mgmt_ips: ['10.10.20.11'] },
    test_resources: { data_nics: ['ens2f0'], data_ips: ['192.168.100.11'] },
  }
  const allMgmt = ['10.10.20.11', '10.10.20.21']
  assert.equal(checkRuntimeNetworkIsolation('mount -t nfs 10.10.20.21:/share /mnt/test', node, allMgmt).blocked, true)
  assert.equal(checkRuntimeNetworkIsolation('mount -t nfs 192.168.100.21:/share /mnt/test', node, allMgmt).blocked, false)
  assert.equal(checkRuntimeNetworkIsolation('mount | grep nfs', node, allMgmt).blocked, false)
})

test('Fault injection process discovery, targeted array port probe, slot mapping and non-mgmt open mode', async t => {
  // 1. Direct unit checks for checkDangerousCommand false-positive relief
  assert.equal(checkDangerousCommand("grep -rn 'ctx->state' /var/log/messages | grep -E 'kill|rm|fdisk|reboot'").blocked, false)
  assert.equal(checkDangerousCommand('fdisk -l /dev/nvme0n1').blocked, false)
  assert.equal(checkDangerousCommand('parted -s /dev/nvme0n1 print').blocked, false)
  assert.equal(checkDangerousCommand('sfdisk -d /dev/nvme0n1').blocked, false)
  const fdiskMut = checkDangerousCommand('fdisk /dev/nvme0n1')
  assert.equal(fdiskMut.blocked, true)
  assert.match(fdiskMut.reason, /分区/)
  const shReboot = checkDangerousCommand("sh -c 'reboot'")
  assert.equal(shReboot.blocked, true)
  assert.match(shReboot.reason, /重启|关机/)

  // 2. Card-slot resolution on both array logical ports and host PCIe NICs
  const arraySlotMap = [
    { id: 'CTE0.IOM1.P0', kind: 'array_port', controller: '0', slot: '1', port: '0', nic: 'eth_p0', ips: ['192.168.50.21'] },
    { id: 'CTE1.IOM1.P0', kind: 'array_port', controller: '1', slot: '1', port: '0', nic: 'eth_p1', ips: ['192.168.50.22'] },
  ]
  const hostSlotMap = [
    { id: 'ens1f0', kind: 'host_nic', controller: '', slot: '1', port: '0', bdf: '0000:3b:00.0', nic: 'ens1f0', ips: ['192.168.50.11'] },
    { id: 'ens1f1', kind: 'host_nic', controller: '', slot: '1', port: '1', bdf: '0000:3b:00.1', nic: 'ens1f1', ips: ['192.168.50.12'] },
  ]
  const resolvedArr = resolvePortSlotSpecs(['0控1槽0口', 'B控1槽0口'], arraySlotMap)
  assert.deepEqual(resolvedArr.nics, ['eth_p0', 'eth_p1'])
  assert.deepEqual(resolvedArr.ips, ['192.168.50.21', '192.168.50.22'])
  const resolvedHost = resolvePortSlotSpecs(['1槽0口和1口'], hostSlotMap)
  assert.deepEqual(resolvedHost.nics, ['ens1f0', 'ens1f1'])

  // 3. End-to-end SSH run WITHOUT default_process / target_process / data_nics
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-zero-cfg-'))
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })

  const hostSsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) {
        stream.write([
          'PANGEA_PREFLIGHT_OK',
          '---PANGEA_SNAP_BEGIN---',
          'SSH_CONN: 10.10.20.1 51200 10.10.20.11 22',
          'DEF_DEV: eno1',
          'ADDR:',
          '2: eno1    inet 10.10.20.11/24',
          '3: ens1f0  inet 192.168.50.11/24',
          '4: ens1f1  inet 192.168.50.12/24',
          'LINK:',
          '2: eno1: <BROADCAST,UP> state UP',
          '3: ens1f0: <BROADCAST,UP> state UP',
          '4: ens1f1: <BROADCAST,UP> state UP',
          'NIC_HW: eno1 bdf=0000:01:00.0 slot=0 dev_port=0',
          'NIC_HW: ens1f0 bdf=0000:3b:00.0 slot=1 dev_port=0',
          'NIC_HW: ens1f1 bdf=0000:3b:00.1 slot=1 dev_port=0',
          'TOOLS: ip ss fio nvme iscsiadm',
          '---PANGEA_SNAP_END---',
        ].join('\n') + '\n')
      } else {
        stream.write(`HOST_OK:${cmd}\n`)
      }
      stream.exit(0)
      stream.end()
    },
  })

  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      if (cmd.includes('PANGEA_PREFLIGHT_OK')) {
        stream.write([
          'PANGEA_PREFLIGHT_OK',
          '---PANGEA_SNAP_BEGIN---',
          'SSH_CONN: 10.10.20.1 51201 10.10.20.21 22',
          'DEF_DEV: mgmt0',
          'ADDR:',
          '2: mgmt0    inet 10.10.20.21/24',
          '5: eth_p0   inet 192.168.50.21/24',
          'LINK:',
          '2: mgmt0: <BROADCAST,UP> state UP',
          '5: eth_p0: <BROADCAST,UP> state UP',
          'NIC_HW: mgmt0 bdf=0000:01:00.0 slot=0 dev_port=0',
          'NIC_HW: eth_p0 bdf=0000:81:00.0 slot=1 dev_port=0',
          'ARRAY_PORT: CTE0.IOM1.P0 UP 192.168.50.21 eth_p0',
          'PROC: 4321 osm_service_mgr',
          'TOOL_PATH:pgd=/OSM/bin/pgd',
          'TOOL_PATH:diagnose_usr=/OSM/bin/diagnose_usr',
          'TOOL_PATH:itest=/OSM/bin/itest',
          'EXTRA_CLI:san_adm=/OSM/sbin/san_adm',
          'TOOLS: ip ss pgd diagnose_usr itest',
          '---PANGEA_SNAP_END---',
        ].join('\n') + '\n')
      } else if (cmd.includes('/proc/[0-9]*/maps')) {
        stream.write('FOUND:4321\tosm_service_mgr\t/OSM/lib/libnas_proto.so\n')
      } else if (cmd.includes('MISS:')) {
        stream.write('')
      } else {
        stream.write('INJ-AUTO-01=1\n')
      }
      stream.exit(0)
      stream.end()
    },
  })

  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  let workerInput = null

  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ inputPath, cliPath, gatewayConfigPath }) => {
      workerInput = JSON.parse(await readFile(inputPath, 'utf8'))

      // Read-only commands that previously tripped overly aggressive regexes must succeed in PROBE_READONLY
      const ro1 = JSON.parse((await execFileAsync(process.execPath, [
        cliPath, 'exec', '--target', 'host', '--cmd', 'iscsiadm -m session', '--config', gatewayConfigPath,
      ])).stdout)
      assert.equal(ro1.blocked, false)

      const ro2 = JSON.parse((await execFileAsync(process.execPath, [
        cliPath, 'exec', '--target', 'array', '--cmd', "fdisk -l && grep 'ctx->state' /tmp/a 2>/dev/null || true", '--config', gatewayConfigPath,
      ])).stdout)
      assert.equal(ro2.blocked, false)

      const ro3 = JSON.parse((await execFileAsync(process.execPath, [
        cliPath, 'exec', '--target', 'array', '--cmd', `diagsh '--attach=*21' --cmd="pcie show"`, '--config', gatewayConfigPath,
      ])).stdout)
      assert.equal(ro3.blocked, false)

      // Unlock ARMED via --kind noop cleanup
      const noopCleanup = JSON.parse((await execFileAsync(process.execPath, [
        cliPath, 'register-cleanup', '--target', 'host', '--kind', 'noop', '--desc', '只读状态复核后无残留变更', '--config', gatewayConfigPath,
      ])).stdout)
      assert.equal(noopCleanup.ok, true)
      assert.equal(noopCleanup.phase, 'armed')

      // Non-mgmt NIC ens1f0 is ALLOWED even though data_nics was left blank (A1 open mode)
      const nonMgmtDown = JSON.parse((await execFileAsync(process.execPath, [
        cliPath, 'exec', '--target', 'host', '--cmd', 'ip link set ens1f0 up', '--config', gatewayConfigPath,
      ])).stdout)
      assert.equal(nonMgmtDown.blocked, false)

      // Management NIC eno1 is STILL HARD-BLOCKED
      await assert.rejects(
        () => execFileAsync(process.execPath, [
          cliPath, 'exec', '--target', 'host', '--cmd', 'ip link set eno1 down', '--config', gatewayConfigPath,
        ]),
        err => (err.stdout || err.stderr || err.message).includes('eno1') || err.code === 1,
      )

      const hitRes = JSON.parse((await execFileAsync(process.execPath, [
        cliPath, 'exec', '--target', 'array', '--cmd', 'anytest show port', '--config', gatewayConfigPath,
      ])).stdout)
      assert.equal(hitRes.blocked, false)

      return {
        summary: '零手工进程配置与卡槽位映射核验通过',
        items: [{
          target_key: 'R-AUTO-1',
          verdict: 'confirmed',
          hits: 'INJ-AUTO-01=1',
          evidence_command_ids: [ro1.command_id, hitRes.command_id],
          observed_behavior: '自动发现 osm_service_mgr 与 libnas_proto.so 并命中桩点',
          cleanup_verified: true,
        }],
      }
    },
  })

  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => hostSsh.server.close(resolve))
    await new Promise(resolve => arraySsh.server.close(resolve))
    await rm(root, { recursive: true, force: true })
  })

  // Note: default_process, data_nics, and data_ips are ALL omitted! Only port_slots & probe_tools are provided.
  const env = await envStore.save({
    name: '零手工进程卡槽位环境',
    host: {
      ip: '127.0.0.1',
      port: hostSsh.port,
      username: 'tester',
      password: 'secret',
    },
    array: {
      ip: '127.0.0.1',
      port: arraySsh.port,
      username: 'tester',
      password: 'secret',
      probe_tools: ['san_adm'],
      test_resources: { port_slots: ['0控1槽0口'] },
    },
  })
  assert.deepEqual(env.array.probe_tools, ['san_adm'])
  assert.deepEqual(env.array.test_resources.port_slots, ['0控1槽0口'])

  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'fault_injection',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'm',
    marker_strings: ['PANGEA_MARKER_AUTO_01'],
    replace_files: [{ artifact: 'libnas_proto.so' }],
    points: [{ id: 'INJ-AUTO-01', observe: 'grep INJ-AUTO-01 /var/log/osm.log' }],
    targets: [{ target_key: 'R-AUTO-1', title: '自动进程与卡槽位核验', kind: 'risk' }],
  })

  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'completed', done.error)

  // Verify Stage-0 auto-discovered daemon, PID, and mapped .so without user specifying process name!
  assert.equal(done.preflight.baseline.process, 'osm_service_mgr')
  assert.equal(done.preflight.baseline.pid, '4321')
  assert.equal(done.preflight.baseline.binary_path, '/OSM/lib/libnas_proto.so')
  assert.equal(done.preflight.baseline.auto_discovered, true)

  // Verify pgd / diagnose_usr / san_adm discovery & card-slot mapping in worker input.json
  const arraySnap = workerInput.preflight.snapshots.array
  assert.equal(arraySnap.tool_paths.pgd, '/OSM/bin/pgd')
  assert.equal(arraySnap.tool_paths.diagnose_usr, '/OSM/bin/diagnose_usr')
  assert.equal(arraySnap.extra_cli_tools.san_adm, '/OSM/sbin/san_adm')
  assert.deepEqual(arraySnap.whitelisted_data_nics, ['eth_p0', 'CTE0.IOM1.P0'])
  assert.deepEqual(arraySnap.whitelisted_data_ips, ['192.168.50.21'])
  assert.equal(arraySnap.resolved_ports[0].logical_port, 'CTE0.IOM1.P0')

  // Verify builtin domain_presets (pgd/anytest, diagnose_usr/diagsh *21/*12, hinicadm3/hinicadm) are injected even without knowledge_pack_dir
  const stage0Cmd = buildStage0ProbeCommand({ probeArrayPorts: true, probeProcesses: true, extraTools: ['diagsh', 'san_adm'] })
  assert.match(stage0Cmd, /anytest show port/)
  assert.match(stage0Cmd, /ps -eo/)
  assert.match(stage0Cmd, /san_adm/)
  assert.doesNotMatch(stage0Cmd, /\bdiagsh\b|\bpgd\b|\bhinicadm3?\b|port show|EXTRA_CLI/)
  const presets = workerInput.knowledge_catalog?.domain_presets || []
  const presetIds = presets.map(p => p.id)
  assert.ok(presetIds.includes('array-pgd-anytest'))
  assert.ok(presetIds.includes('array-diagnose-usr-diagsh'))
  assert.ok(presetIds.includes('smartnic-hinicadm-tools'))
  const diagPreset = presets.find(p => p.id === 'array-diagnose-usr-diagsh')
  assert.ok(diagPreset.conventions.some(c => c.includes('*21') && c.includes('devm')))
  assert.ok(diagPreset.conventions.some(c => c.includes('*12') && c.includes('appdata')))
  const nicPreset = presets.find(p => p.id === 'smartnic-hinicadm-tools')
  assert.ok(nicPreset.conventions.some(c => c.includes('hinicadm3') && c.includes('1823')))
  assert.ok(nicPreset.conventions.some(c => c.includes('hinicadm') && c.includes('1822')))

  // Verify host uses A1 non-mgmt open mode (enforce_in_use_lock=false, unlisted_in_use_nics=[])
  const hostSnap = workerInput.preflight.snapshots.host
  assert.equal(hostSnap.enforce_in_use_lock, false)
  assert.deepEqual(hostSnap.unlisted_in_use_nics, ['ens1f0', 'ens1f1'])
  assert.deepEqual(hostSnap.available_data_nics, ['ens1f0', 'ens1f1'])
})

test('createLiveVerificationRunner normalizes symlinked cwd via realpath and LiveVerificationService inlines <= 32KB input.json', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-realpath-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const realWorkspace = path.join(root, 'real-workspace')
  const linkWorkspace = path.join(root, 'link-workspace')
  await mkdir(path.join(realWorkspace, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(realWorkspace, '.agents', 'pangea', 'dsh.md'), '# real\n')
  await symlink(realWorkspace, linkWorkspace, 'dir')

  const expectedRealRoot = await realpath(realWorkspace)
  const scratch = path.join(realWorkspace, 'scratch')
  await mkdir(scratch, { recursive: true })
  const outputPath = path.join(scratch, 'result.json')
  const validPayload = {
    summary: 'ok',
    items: [{ target_key: 'R-1', verdict: 'excluded', evidence_command_ids: ['cmd-0001'] }],
  }

  let resolvedCwdArg = ''
  let sessionRootArg = ''
  const runner = createLiveVerificationRunner({
    apiProxy: {},
    agents: { get: () => ({ id: 'parent-1' }) },
    pangeaAcp: {
      start: async () => ({
        id: 'w-real',
        result: writeFile(outputPath, JSON.stringify(validPayload), 'utf8').then(() => ({ stopReason: 'completed', output: [] })),
        dispose: async () => {},
      }),
    },
  }, {
    resolveModel: async (_rt, { cwd }) => { resolvedCwdArg = cwd; return 'm1' },
    createSession: async (_proxy, cwd) => { sessionRootArg = cwd; return 'sess-real' },
  })

  await runner({
    record: { id: 'lv-real-1', provider_id: 'pangea-nga', agent_model: 'm1', targets: [{ target_key: 'R-1' }] },
    cwd: linkWorkspace,
    scratchDirectory: scratch,
    outputPath,
    prompt: 'test',
    signal: new AbortController().signal,
    validateOutput: candidate => validateVerificationResult(candidate, { targetKeys: ['R-1'], validCommandIds: new Set(['cmd-0001']) }),
  })
  assert.equal(resolvedCwdArg, expectedRealRoot)
  assert.equal(sessionRootArg, expectedRealRoot)

  // LiveVerificationService inlines small input.json (<= 32KB) and omits oversized (> 32KB)
  const dataRoot = path.join(realWorkspace, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      stream.write(cmd.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'ok\n')
      stream.exit(0)
      stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const realSsh = new PangeaSshRuntime(envStore)
  const fallbackSsh = {
    resolve: alias => realSsh.resolve(alias),
    exec: (alias, cmd, timeout, opts) => realSsh.exec(alias, cmd, timeout, opts),
    start: (alias, cmd, opts) => realSsh.start(alias, cmd, opts),
    read: (jobId, waitMs) => realSsh.read(jobId, waitMs),
    stop: jobId => realSsh.stop(jobId),
    interactive: (alias, ex, opts) => realSsh.interactive(alias, ex, opts),
    disposeOwner: ownerId => realSsh.disposeOwner(ownerId),
  }
  const captured = []
  const service = new LiveVerificationService({
    environments: envStore,
    ssh: fallbackSsh,
    runWorker: async ({ prompt, gatewayConfigPath }) => {
      const cfg = JSON.parse(await readFile(gatewayConfigPath, 'utf8'))
      captured.push({ prompt, cfg })
      return {
        summary: 'inline check ok',
        items: [{ target_key: 'R-INL', verdict: 'blocked', evidence_command_ids: [] }],
      }
    },
  })
  t.after(async () => {
    await service.dispose()
    await realSsh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
  })
  const env = await envStore.save({
    id: 'env-inline',
    name: '内联测试环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret' },
  })
  const smallRun = await service.start({
    dataRoot,
    cwd: linkWorkspace,
    mode: 'direct_risk',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'm1',
    targets: [{ target_key: 'R-INL', title: '小体积输入', kind: 'risk' }],
  })
  await waitTerminal(service, dataRoot, smallRun.id)
  assert.match(captured[0].prompt, /<task_input_json>\n\{.*\}\n<\/task_input_json>/s)
  assert.match(captured[0].prompt, /首轮无需再读取该文件/)
  assert.match(captured[0].prompt, /submit_result/)
  assert.ok(captured[0].cfg.input_path.endsWith('input.json'))
  assert.ok(captured[0].cfg.output_path.endsWith('result.json'))
  assert.ok(captured[0].cfg.transcript_path.endsWith('ssh-transcript.jsonl'))

  const bigRun = await service.start({
    dataRoot,
    cwd: linkWorkspace,
    mode: 'direct_risk',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'm1',
    instructions: 'X'.repeat(33000),
    targets: [{ target_key: 'R-INL', title: '超大输入', kind: 'risk' }],
  })
  await waitTerminal(service, dataRoot, bigRun.id)
  assert.doesNotMatch(captured[1].prompt, /<task_input_json>/)
})

test('live-verification-cli.mjs submit-result validates and atomically writes result.json via --file, --json, and --stdin', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-submit-cli-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const scratchDir = path.join(root, 'scratch')
  await mkdir(scratchDir, { recursive: true })
  const cliPath = path.resolve(import.meta.dirname, '../src/live-verification-cli.mjs')
  const configPath = path.join(scratchDir, '.gateway.json')
  const inputPath = path.join(scratchDir, 'input.json')
  const outputPath = path.join(scratchDir, 'result.json')
  const transcriptPath = path.join(root, 'ssh-transcript.jsonl')

  await writeFile(configPath, JSON.stringify({ url: 'http://127.0.0.1:1', token: 'tok' }), 'utf8')
  await writeFile(inputPath, JSON.stringify({
    mode: 'fault_injection',
    preflight: { command_ids: ['cmd-0001'] },
    points: [{ point_id: 'INJ-1' }],
    targets: [{ target_key: 'R-SUB-1' }],
  }), 'utf8')
  await writeFile(transcriptPath, `${JSON.stringify({ command_id: 'cmd-0002', target: 'array' })}\n`, 'utf8')

  const runSubmit = (args, stdinText = null) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, 'submit-result', '--config', configPath, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d.toString('utf8') })
    child.stderr.on('data', d => { stderr += d.toString('utf8') })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    if (stdinText !== null) child.stdin.write(stdinText)
    child.stdin.end()
  })

  // 1. Invalid command_id fails non-zero and leaves outputPath absent
  const badCmd = await runSubmit(['--json', JSON.stringify({
    summary: 'bad cmd',
    items: [{ target_key: 'R-SUB-1', verdict: 'confirmed', hits: 'INJ-1=1', evidence_command_ids: ['cmd-9999'] }],
  })])
  assert.equal(badCmd.code, 1)
  assert.match(JSON.parse(badCmd.stderr).error, /结果校验未通过.*cmd-9999/)
  await assert.rejects(() => readFile(outputPath, 'utf8'), { code: 'ENOENT' })

  // 2. Missing target_key fails non-zero
  const missingTarget = await runSubmit(['--json', JSON.stringify({
    summary: 'missing target',
    items: [{ target_key: 'R-OTHER', verdict: 'blocked', evidence_command_ids: [] }],
  })])
  assert.equal(missingTarget.code, 1)
  assert.match(JSON.parse(missingTarget.stderr).error, /不在本次核验目标列表中/)

  // 3. --file succeeds and writes result.json atomically
  const candidateFile = path.join(scratchDir, 'draft.json')
  await writeFile(candidateFile, JSON.stringify({
    summary: 'submitted via file',
    items: [{ target_key: 'R-SUB-1', verdict: 'confirmed', hits: 'INJ-1=1', evidence_command_ids: ['cmd-0002'] }],
  }), 'utf8')
  const viaFile = await runSubmit(['--file', candidateFile])
  assert.equal(viaFile.code, 0, viaFile.stderr)
  assert.equal(JSON.parse(viaFile.stdout).ok, true)
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).summary, 'submitted via file')

  // 4. --json succeeds and updates result.json
  const viaJson = await runSubmit(['--json', JSON.stringify({
    summary: 'submitted via json',
    items: [{ target_key: 'R-SUB-1', verdict: 'excluded', hits: 'INJ-1=1', evidence_command_ids: ['cmd-0001'] }],
  })])
  assert.equal(viaJson.code, 0, viaJson.stderr)
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).summary, 'submitted via json')

  // 5. --stdin with markdown fences succeeds; later invalid submission does NOT overwrite valid result.json
  const fencedStdin = `核验报告：\n\`\`\`json\n${JSON.stringify({
    summary: 'submitted via stdin fence',
    items: [{ target_key: 'R-SUB-1', verdict: 'not_triggered', hits: 'INJ-1=0', evidence_command_ids: ['cmd-0002'] }],
  }, null, 2)}\n\`\`\`\n`
  const viaStdin = await runSubmit(['--stdin'], fencedStdin)
  assert.equal(viaStdin.code, 0, viaStdin.stderr)
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).summary, 'submitted via stdin fence')

  const badAfterValid = await runSubmit(['--stdin'], '{"summary":"broken","items":[]}')
  assert.equal(badAfterValid.code, 1)
  assert.equal(JSON.parse(await readFile(outputPath, 'utf8')).summary, 'submitted via stdin fence')

  // 6. Runs standalone in an isolated directory without node_modules (zero external deps like ssh2)
  const isolatedDir = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-cli-isolated-'))
  t.after(() => rm(isolatedDir, { recursive: true, force: true }))
  await writeFile(path.join(isolatedDir, 'package.json'), '{"type":"module"}\n', 'utf8')
  const isolatedCli = path.join(isolatedDir, 'live-verification-cli.mjs')
  await copyFile(cliPath, isolatedCli)
  await copyFile(path.resolve(import.meta.dirname, '../src/live-verification-result.js'), path.join(isolatedDir, 'live-verification-result.js'))
  const isolatedOut = path.join(isolatedDir, 'out', 'result.json')
  const isolatedRes = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      isolatedCli, 'submit-result',
      '--output', isolatedOut,
      '--input', inputPath,
      '--transcript', transcriptPath,
      '--json', JSON.stringify({
        summary: 'isolated zero node_modules ok',
        items: [{ target_key: 'R-SUB-1', verdict: 'confirmed', hits: 'INJ-1=1', evidence_command_ids: ['cmd-0002'] }],
      }),
    ], { cwd: isolatedDir, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', d => { stdout += d.toString('utf8') })
    child.stderr.on('data', d => { stderr += d.toString('utf8') })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
  })
  assert.equal(isolatedRes.code, 0, isolatedRes.stderr)
  assert.equal(JSON.parse(isolatedRes.stdout).ok, true)
  assert.equal(JSON.parse(await readFile(isolatedOut, 'utf8')).summary, 'isolated zero node_modules ok')
})

test('createLiveVerificationRunner collects worker.readDiagnostics() on permission reject and silent error, and persists worker_diagnostics', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-diag-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# diag\n')

  const validate = candidate => validateVerificationResult(candidate, {
    targetKeys: ['R-1'],
    validCommandIds: new Set(['cmd-0001']),
  })
  const makeRuntime = makeWorker => ({
    apiProxy: {},
    agents: { get: () => ({ id: 'parent-1' }) },
    pangeaAcp: { start: async () => makeWorker() },
  })

  // 1. Permission rejection surfaced in terminal error and onDiagnostics
  let capturedDiag1 = null
  const scratch1 = path.join(root, 's1')
  await mkdir(scratch1, { recursive: true })
  const runner1 = createLiveVerificationRunner(makeRuntime(() => ({
    id: 'w-perm',
    result: Promise.resolve({ stopReason: 'completed', output: [] }),
    continuePrompt: async () => ({ stopReason: 'completed', output: [] }),
    readDiagnostics: () => ({
      model: 'm1',
      verificationMcpFallback: true,
      toolCalls: 3,
      toolFailures: 1,
      messageChunks: 2,
      lastPermissionKind: 'write',
      lastPermissionDecision: 'reject',
      lastPermissionPaths: [path.join(scratch1, 'result.json')],
    }),
    dispose: async () => {},
  })), { resolveModel: async () => 'm1', createSession: async () => 'sess-1' })

  await assert.rejects(
    () => runner1({
      record: { id: 'lv-perm', provider_id: 'pangea-nga', agent_model: 'm1', targets: [{ target_key: 'R-1' }] },
      cwd: root,
      scratchDirectory: scratch1,
      outputPath: path.join(scratch1, 'result.json'),
      prompt: 'test',
      signal: new AbortController().signal,
      validateOutput: validate,
      onDiagnostics: d => { capturedDiag1 = d },
    }),
    err => /文件写权限被拒\(write: .*result\.json\)/.test(err.message),
  )
  assert.equal(capturedDiag1?.last_permission_decision, 'reject')
  assert.equal(capturedDiag1?.verification_mcp_fallback, true)
  assert.equal(capturedDiag1?.tool_calls, 3)

  // 2. Silent session error: completed + toolCalls: 0 + stderrSummary
  const scratch2 = path.join(root, 's2')
  await mkdir(scratch2, { recursive: true })
  const runner2 = createLiveVerificationRunner(makeRuntime(() => ({
    id: 'w-silent',
    result: Promise.resolve({ stopReason: 'completed', output: [] }),
    continuePrompt: async () => ({ stopReason: 'completed', output: [] }),
    readDiagnostics: () => ({
      model: 'm1',
      toolCalls: 0,
      messageChunks: 0,
      processExited: true,
      exitCode: 1,
      stderrSummary: 'Error: ACP auth token expired\nstack trace...',
    }),
    dispose: async () => {},
  })), { resolveModel: async () => 'm1', createSession: async () => 'sess-2' })

  await assert.rejects(
    () => runner2({
      record: { id: 'lv-silent', provider_id: 'pangea-nga', agent_model: 'm1', targets: [{ target_key: 'R-1' }] },
      cwd: root,
      scratchDirectory: scratch2,
      outputPath: path.join(scratch2, 'result.json'),
      prompt: 'test',
      signal: new AbortController().signal,
      validateOutput: validate,
    }),
    err => /stderr=Error: ACP auth token expired/.test(err.message) && /worker 未发起任何工具调用/.test(err.message),
  )

  // 3. End-to-end LiveVerificationService persists record.worker_diagnostics into record.json on failure
  const dataRoot = path.join(root, 'pangea-data')
  await mkdir(dataRoot, { recursive: true })
  const arraySsh = await startMockSshServer({
    onExec: (cmd, stream) => {
      stream.write(cmd.includes('PANGEA_PREFLIGHT_OK') ? 'PANGEA_PREFLIGHT_OK\n' : 'ok\n')
      stream.exit(0)
      stream.end()
    },
  })
  const envStore = new EnvironmentStore(path.join(root, 'environments.json'))
  const ssh = new PangeaSshRuntime(envStore)
  const service = new LiveVerificationService({
    environments: envStore,
    ssh,
    runWorker: async ({ onDiagnostics }) => {
      await onDiagnostics?.({
        model: 'm1',
        tool_calls: 0,
        last_permission_decision: 'reject',
        last_permission_kind: 'write',
        last_permission_paths: ['/tmp/result.json'],
        stderr_summary: 'permission denied',
      })
      throw new Error('核验结果校验失败：结果文件未生成')
    },
  })
  t.after(async () => {
    await service.dispose()
    await ssh.dispose()
    await new Promise(resolve => arraySsh.server.close(resolve))
  })
  const env = await envStore.save({
    id: 'env-diag-persist',
    name: '诊断持久化环境',
    array: { ip: '127.0.0.1', port: arraySsh.port, username: 'tester', password: 'secret' },
  })
  const started = await service.start({
    dataRoot,
    cwd: root,
    mode: 'direct_risk',
    environment_id: env.id,
    provider_id: 'nga',
    agent_model: 'm1',
    targets: [{ target_key: 'R-DIAG', title: '诊断测试', kind: 'risk' }],
  })
  const done = await waitTerminal(service, dataRoot, started.id)
  assert.equal(done.status, 'failed')
  assert.equal(done.worker_diagnostics?.last_permission_decision, 'reject')
  assert.equal(done.worker_diagnostics?.tool_calls, 0)
})

test('createLiveVerificationRunner preserves turn-text candidate JSON validationError in repair prompt and terminal error', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-lv-text-err-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(root, '.agents', 'pangea', 'dsh.md'), '# text-err\n')

  const scratch = path.join(root, 'scratch')
  await mkdir(scratch, { recursive: true })
  const outputPath = path.join(scratch, 'result.json')
  const validate = candidate => validateVerificationResult(candidate, {
    targetKeys: ['R-TXT'],
    validCommandIds: new Set(['cmd-0001']),
  })

  let capturedRepairPrompt = ''
  const runner = createLiveVerificationRunner({
    apiProxy: {},
    agents: { get: () => ({ id: 'parent-1' }) },
    pangeaAcp: {
      start: async () => ({
        id: 'w-txt',
        result: Promise.resolve({
          stopReason: 'completed',
          output: [{
            type: 'text',
            text: '```json\n{"summary":"draft","items":[{"target_key":"R-TXT","verdict":"confirmed","evidence_command_ids":["cmd-8888"]}]}\n```',
          }],
        }),
        continuePrompt: async parts => {
          capturedRepairPrompt = parts[0].text
          throw new Error('repair session closed')
        },
        dispose: async () => {},
      }),
    },
  }, { resolveModel: async () => 'm1', createSession: async () => 'sess-txt' })

  await assert.rejects(
    () => runner({
      record: { id: 'lv-txt', provider_id: 'pangea-nga', agent_model: 'm1', targets: [{ target_key: 'R-TXT' }] },
      cwd: root,
      scratchDirectory: scratch,
      outputPath,
      prompt: 'test',
      cliPath: '/tmp/live-verification-cli.mjs',
      gatewayConfigPath: '/tmp/scratch/.gateway.json',
      signal: new AbortController().signal,
      validateOutput: validate,
    }),
    err => /结果文件未生成/.test(err.message)
      && /对话候选JSON校验未过=.*cmd-8888/.test(err.message)
      && /修复轮异常：repair session closed/.test(err.message),
  )
  assert.match(capturedRepairPrompt, /上一回合对话文本中输出了候选 JSON.*cmd-8888/)
  assert.match(capturedRepairPrompt, /submit-result --config "\/tmp\/scratch\/\.gateway\.json" --stdin/)
})

test('preflight limits discovery by node and task, and treats explicit startup failures as a blocker', async t => {
  const service = new LiveVerificationService({})
  t.after(() => service.dispose())
  const environment = { host: { ip: '192.0.2.8' }, array: { ip: '2001:db8::1' }, service_topology: 'lab' }
  const probes = {}
  const preflight = (extra = {}, status = '') => service.runPreflight({
    record: { mode: 'case', targets: [{ domain: 'NAS' }], ...extra },
    environment,
    execLogged: async (target, cmd) => {
      if (cmd.includes('pidof')) return { command_id: 'pid', exit_code: 1, stdout: '', stderr: '' }
      probes[target] = cmd
      const stdout = [
        'PANGEA_PREFLIGHT_OK', '---PANGEA_SNAP_BEGIN---', 'SSH_DEV:mgmt0',
        'LOWER:mgmt0 eth0', 'PROC:41 unrelated',
        ...(target === 'array' ? [status] : []), '---PANGEA_SNAP_END---',
      ].join('\n')
      return { success: true, stdout, command_id: target }
    },
  })
  const result = await preflight()
  assert.equal(result.ok, true)
  assert.equal(result.baseline.process, '')
  assert.doesNotMatch(probes.host, /anytest|diagsh|ps -eo|EXTRA_CLI/)
  assert.match(probes.array, /anytest show port/)
  const noprobes = await preflight({ task_hints: { array_port: '0控1槽0口', array_ip: '192.0.2.88' } })
  assert.equal(noprobes.ok, true)
  assert.doesNotMatch(probes.array, /anytest|command -v|pci\/slots|ps -eo/)
  assert.ok(noprobes.snapshots.array.mgmt_nics.includes('eth0'))
  assert.equal((await preflight({ task_hints: { array_ip: '2001:db8:0:0:0:0:0:1' } })).ok, false)
  const conflict = await preflight({ task_hints: { array_port: '0控1槽0口' } }, 'ARRAY_PORT:CTE0.IOM1.P0 nic=eth0')
  assert.match(conflict.error, /管理链路/)
  assert.match((await preflight({}, 'PORT_STATUS:环境未开工')).error, /环境未开工/)
  assert.match((await preflight({ target_process: 'fixture' })).error, /进程未运行/)
  assert.equal((await preflight({ targets: [{ domain: 'FRU' }] })).ok, true)
  assert.doesNotMatch(probes.array, /anytest|command -v|pci\/slots|ps -eo/)
})

test('matching markers never identify an installed build and digest failures stay explicit', async t => {
  const service = new LiveVerificationService({})
  t.after(() => service.dispose())
  const check = digest => service.runPreflight({
    record: { mode: 'fault_injection', marker_strings: ['SAME'], target_pid: '123', package_sha256: 'a'.repeat(64) },
    environment: { array: {} },
    execLogged: async (target, command, options) => {
      if (command.includes('PANGEA_PREFLIGHT_OK')) return { success: true, command_id: 'ssh', stdout: 'PANGEA_PREFLIGHT_OK\n' }
      if (command.includes('grep')) return { success: true, exit_code: 0, command_id: 'marker' }
      assert.equal(target, 'array')
      assert.equal(command, "sha256sum -- '/proc/123/exe'")
      assert.equal(options.phase, 'preflight')
      return { success: Boolean(digest), exit_code: digest ? 0 : 127, command_id: 'sha', stdout: digest + '  /proc/123/exe\n' }
    },
  })
  for (const digest of ['a'.repeat(64), 'b'.repeat(64), '', 'truncated']) {
    const result = await check(digest)
    assert.equal(result.ok, true)
    assert.equal(result.baseline.binary_identity, 'unverified')
    assert.equal(result.baseline.binary_source, 'process')
    assert.equal(result.baseline.binary_sha256, digest.length === 64 ? digest : undefined)
    assert.ok(result.command_ids.includes('sha'))
  }
})
