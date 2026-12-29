import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

import { LiveVerificationService } from '../src/live-verification.js'
import { loadPangeaVerify } from '../src/pangea-verify-bridge.js'

const run = promisify(execFile)
const engine = await loadPangeaVerify()
const skip = !engine && !process.env.PANGEA_VERIFY_ROOT && 'Set PANGEA_VERIFY_ROOT to the pinned pangea-verify checkout'
const target = {
  target_key: 'U1/C1', title: 'NAS 模拟业务', source_run_id: 'run-a',
  steps: [{ action: '检查本次业务完成记录', expected: '本次业务完成' }],
  coverage_refs: ['B1'],
}
const snapshot = [
  'PANGEA_PREFLIGHT_OK',
  '---PANGEA_SNAP_BEGIN---',
  'SSH_CONN:192.0.2.1 51001 192.0.2.8 22',
  'ADDR:2: mockmgmt0    inet 192.0.2.8/24 scope global mockmgmt0',
  'LINK:mockmgmt0 UP',
  '---PANGEA_SNAP_END---',
].join('\n')
const work = 'echo CASE_READY'
const cleanup = 'echo CASE_RELEASE'
const wrongInterface = 'ip link set dev mockmgmt0 up'

test('loopback CLI and host bind each observation to its case and step, keeping missing commands inconclusive', { skip }, async t => {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'case-evidence-'))
  const env = { id: 'test', name: 'fixture', host: { ip: '192.0.2.8', username: 'fixture' } }
  t.mock.method(engine.mod.SshTransport.prototype, 'openNodeClient', () => assert.fail('unexpected network access'))
  t.mock.method(engine.mod.SshTransport.prototype, 'exec', async (_, command) => command === 'echo MISSING'
    ? { success: false, exit_code: 127, stdout: '', stderr: 'command not found' }
    : { success: true, exit_code: 0, stdout: command.includes('PANGEA_PREFLIGHT_OK') ? snapshot : 'ready' })
  const targets = [{ ...target, target_key: 'A', steps: [...target.steps, ...target.steps] }, { ...target, target_key: 'B' }]
  const service = new LiveVerificationService({
    environments: { get: async () => env }, ssh: { createSession: () => assert.fail('expected unified gateway') },
    runWorker: async ({ cliPath, gatewayConfigPath, outputPath }) => {
      const cli = (...args) => run(process.execPath, [cliPath, ...args, '--config', gatewayConfigPath])
      const execute = async (key, step, command) => {
        const { stdout } = await cli('exec', '--target', 'host', '--cmd', command, '--case-key', key, '--step', step)
        return JSON.parse(stdout).command_id
      }
      const a1 = await execute('A', '1', 'echo A1')
      const b = await execute('B', '1', 'echo MISSING')
      const claim = (target_key, ...ids) => ({ target_key, business_outcome: 'met', observed_behavior: 'ready',
        steps: ids.map((id, i) => ({ step_index: i + 1, observation: 'ready', evidence_command_ids: [id] })) })
      const submit = (...items) => cli('submit-result', '--json', JSON.stringify({ items }))
      await assert.rejects(submit(claim('A', a1, a1), claim('B', b)), e => e.stderr.includes('步骤不符'))
      const a2 = await execute('A', '2', 'echo A2')
      await assert.rejects(submit(claim('A', b, a2), claim('B', a1)), e => e.stderr.includes('其他目标'))
      await submit(claim('A', a1, a2), claim('B', b))
      return JSON.parse(await readFile(outputPath, 'utf8'))
    },
  })
  t.after(async () => { await service.dispose(); await rm(dataRoot, { recursive: true, force: true }) })
  const started = await service.start({ dataRoot, mode: 'case', environment_id: env.id, targets })
  await Promise.all([...service.active.values()].map(item => item.done))
  const { task, transcript } = await service.get(dataRoot, started.id)
  assert.equal(task.status, 'completed', task.error)
  assert.deepEqual(transcript.filter(row => row.phase === 'worker').map(row => [row.case_key, row.step]),
    [['A', 1], ['B', 1], ['A', 2]])
  assert.deepEqual(task.case_results.map(row => row.business_outcome), ['met', 'inconclusive'])
})

for (const offlineAt of ['worker', 'cleanup']) {
  test('unified array reports offline at ' + offlineAt + ' despite exit 0', { skip, timeout: 10000 }, async t => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'pangea-array-down-'))
    const env = { id: 'test', name: 'fixture', array: { ip: '192.0.2.8', username: 'fixture' } }
    const seen = []
    const command = "diagsh '--attach=*12' --cmd='inspect fixture'"
    const release = "diagsh '--attach=*12' --cmd='restore fixture'"
    t.mock.method(engine.mod.SshTransport.prototype, 'exec', async (_, line) => {
      const probe = line.includes('PANGEA_PREFLIGHT_OK')
      seen.push(probe ? 'probe' : line)
      const offline = line === (offlineAt === 'worker' ? command : release)
      return { success: true, exit_code: 0, stdout: probe ? snapshot : offline ? 'Error: process 12 is not running' : 'OK' }
    })
    const service = new LiveVerificationService({
      environments: { get: async () => env },
      ssh: { createSession: () => assert.fail('expected unified gateway') },
      runWorker: async ({ signal, cliPath, gatewayConfigPath }) => {
        const cli = (op, ...args) => run(process.execPath, [cliPath, op, '--config', gatewayConfigPath, '--target', 'array', ...args])
        await cli('register-cleanup', '--cmd', release, '--desc', 'restore fixture')
        if (offlineAt === 'worker') {
          await assert.rejects(cli('exec', '--cmd', command, '--cmd', 'never'))
          if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
          throw signal.reason
        }
        const row = JSON.parse((await cli('exec', '--cmd', command)).stdout)
        return { items: [{
          target_key: target.target_key, business_outcome: 'met', observed_behavior: 'OK',
          steps: [{ step_index: 1, observation: 'OK', evidence_command_ids: [row.command_id] }],
          cleanup_verified: true,
        }] }
      },
    })
    t.after(async () => {
      await service.dispose()
      await rm(dataRoot, { recursive: true, force: true })
    })
    const started = await service.start({ dataRoot, mode: 'case', environment_id: env.id, targets: [target] })
    await Promise.all([...service.active.values()].map(item => item.done))
    const { task } = await service.get(dataRoot, started.id)
    assert.equal(task.status, offlineAt === 'worker' ? 'blocked' : 'completed', task.error)
    assert.equal(task.failure_stage, offlineAt === 'worker' ? 'running' : 'cleanup')
    assert.equal(task.cancelling, undefined)
    assert.deepEqual(seen, ['probe', command, release])
    assert.equal(task.cleanup.status, offlineAt === 'worker' ? 'ok' : 'failed')
    assert.equal(task.case_results[0].cleanup_verified, false)
    assert.equal(task.skill_learning, undefined)
    assert.deepEqual(service.getLocks(), {})
  })
}

for (const scenario of ['success', 'protected interface', 'cleanup failure', 'cancel', 'dispose', 'dispose during cleanup']) {
  test(`case start and CLI through the unified gateway: ${scenario}`, { skip }, async t => {
    const blocked = scenario === 'protected interface'
    const shutdown = scenario === 'dispose'
    const cleanupFailure = scenario === 'cleanup failure' || shutdown
    const stop = scenario === 'cancel' || shutdown
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'pangea-unified-case-'))
    const env = { id: 'test', name: '模拟主机', host: { ip: '192.0.2.8', username: 'fixture' } }
    const previous = {}
    for (const name of ['PANGEA_LOCAL_SKILLS_ROOT', 'PANGEA_VERIFY_KNOWLEDGE_PACK', 'PANGEA_VERIFY_OFFICIAL_KNOWLEDGE_PACK']) {
      previous[name] = process.env[name]
      process.env[name] = path.join(dataRoot, name)
    }
    let service
    t.after(async () => {
      await service?.dispose()
      for (const [name, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      await rm(dataRoot, { recursive: true, force: true })
    })

    // Use the engine's real session, policy, transcript and cleanup. No SSH client or shell.
    const { SshTransport, startGatewaySession } = engine.mod
    assert.equal(typeof startGatewaySession, 'function')
    const commands = []
    let cleaning
    const open = t.mock.method(SshTransport.prototype, 'openNodeClient', () => assert.fail('unexpected network access'))
    t.mock.method(SshTransport.prototype, 'exec', async (node, command) => {
      assert.equal(node, 'host')
      const probe = command.includes('PANGEA_PREFLIGHT_OK')
      commands.push(probe ? 'probe' : command)
      if (command === cleanup) {
        if (scenario === 'dispose during cleanup') void service.dispose()
        ;[cleaning] = await service.listSummaries(dataRoot)
      }
      const success = probe || command === work || (command === cleanup && !cleanupFailure)
      return {
        success, exit_code: success ? 0 : 1,
        stdout: probe ? snapshot : command === work ? 'CASE_READY' : '',
        stderr: success ? '' : 'fixture failed',
      }
    })
    service = new LiveVerificationService({
      environments: { get: async () => env },
      ssh: { createSession: () => assert.fail('compatibility gateway selected') },
      runWorker: async ({ record, inputPath, outputPath, cliPath, gatewayConfigPath, signal }) => {
        const input = JSON.parse(await readFile(inputPath, 'utf8'))
        assert.equal(input.mode, 'case')
        assert.ok(input.preflight.snapshots.host.mgmt_nics.includes('mockmgmt0'))
        assert.deepEqual(input.skill_context[0].skills, [])
        assert.equal(input.knowledge_catalog, undefined)
        const gateway = JSON.parse(await readFile(gatewayConfigPath, 'utf8'))
        assert.equal(new URL(gateway.url).hostname, '127.0.0.1')
        const cli = async (...args) => {
          const { stdout } = await run(process.execPath, [cliPath, ...args, '--config', gatewayConfigPath], { timeout: 15_000 })
          return JSON.parse(stdout)
        }
        const register = cmd => cli('register-cleanup', '--target', 'host', '--cmd', cmd, '--desc', '释放模拟资源')
        if (blocked) {
          await assert.rejects(register(wrongInterface), error => error.code === 1 && JSON.parse(error.stderr).details.code === 'PROTECTED_MGMT_NIC')
        }
        const reg = await register(cleanup)
        assert.equal(reg.count, 1)
        assert.equal(reg.phase, 'armed')
        const execute = cmd => cli('exec', '--target', 'host', '--cmd', cmd, '--case-key', target.target_key, '--step', '1')
        const submit = item => cli('submit-result', '--json', JSON.stringify({ items: [{ target_key: target.target_key, ...item }] }))
        const met = id => ({
          business_outcome: 'met', observed_behavior: '本次业务已完成',
          steps: [{ step_index: 1, observation: 'CASE_READY', evidence_command_ids: [id] }],
          cleanup_verified: true, notes: '经验建议：核实同一对象的有效完成记录',
        })
        if (blocked) {
          let rejected
          await assert.rejects(execute(wrongInterface), error => {
            rejected = JSON.parse(error.stderr).details
            return error.code === 1 && rejected.code === 'PROTECTED_MGMT_NIC' && rejected.blocked
          })
          assert.ok(rejected.command_id)
          await assert.rejects(submit(met(rejected.command_id)), error => error.code === 1 && /有效业务回执|evidence_command_ids/.test(error.stderr))
          await submit({ business_outcome: 'not_run', observed_behavior: '误选管理口，网关已阻止' })
        } else {
          const row = await execute(work)
          assert.equal(row.session_id, record.id)
          assert.equal(row.stdout, 'CASE_READY')
          const { task } = await service.get(dataRoot, record.id)
          assert.equal(task.progress.target_key, target.target_key)
          assert.equal(task.progress.step_index, 1)
          if (stop) {
            const stopped = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
            if (shutdown) void service.dispose()
            else void service.cancel({ dataRoot, verifyId: record.id })
            await stopped
            return
          }
          await submit(met(row.command_id))
        }
        return JSON.parse(await readFile(outputPath, 'utf8'))
      },
    })
    const started = await service.start({
      dataRoot, cwd: dataRoot, mode: 'case', run_id: 'run-a', environment_id: env.id, targets: [target],
    })
    const deadline = Date.now() + 60_000
    while (service.busy() && Date.now() < deadline) await delay(20)
    assert.equal(service.busy(), false)
    assert.equal(service.getEnvironmentLock(env.id), null)
    const { task, transcript } = await service.get(dataRoot, started.id)
    assert.equal(task.status, shutdown ? 'interrupted' : stop ? 'cancelled' : 'completed', task.error)
    assert.equal(cleaning.status, 'running')
    assert.equal(cleaning.execution_stage, 'cleanup')
    assert.equal(cleaning.cancelling, stop ? true : undefined)
    assert.equal(cleaning.error, task.error)
    assert.equal(open.mock.callCount(), 0)
    assert.deepEqual(commands, blocked ? ['probe', cleanup] : ['probe', work, cleanup])
    assert.deepEqual(transcript.map(row => row.phase), ['preflight', 'worker', 'cleanup'])
    assert.ok(transcript.every(row => row.session_id === started.id))
    const [, receipt, release] = transcript
    assert.equal(receipt.blocked, blocked)
    assert.equal(task.cleanup.status, cleanupFailure ? 'failed' : 'ok')
    assert.equal(task.cleanup.steps[0].command_id, release.command_id)
    assert.deepEqual(service.getLocks(), {})
    if (stop) {
      const [summary] = await service.listSummaries(dataRoot)
      for (const item of [task, summary]) {
        assert.equal(item.status, task.status)
        assert.equal(item.error, shutdown ? '宿主关闭，真机核验已中断' : '用户已停止本次真机核验')
        assert.equal(item.failure_stage, 'running')
        assert.equal(item.execution_stage, 'cleanup')
        assert.equal(item.cancelling, undefined)
        assert.equal(item.progress.step_index, 1)
      }
      assert.deepEqual(task.case_results, [])
      assert.equal(task.skill_learning, undefined)
      const report = await service.getCaseReport(dataRoot, task.id)
      assert.equal(report.status, task.status)
      assert.equal(report.diagnostic.reason, task.error)
      assert.equal(report.diagnostic.last_command_id, receipt.command_id)
      assert.equal(report.cleanup.status, task.cleanup.status)
      assert.equal(report.cleanup.steps[0].command_id, release.command_id)
      return
    }
    assert.equal(task.case_results.length, 1)
    assert.equal((await service.getCaseReport(dataRoot, task.id)).status, 'completed')
    const [result] = task.case_results
    assert.equal(result.business_outcome, blocked ? 'not_run' : 'met')
    assert.equal(result.coverage.outcome, 'unverified')
    assert.equal(result.cleanup_verified, !blocked && !cleanupFailure)
    assert.deepEqual(result.evidence_command_ids, blocked ? [] : [receipt.command_id])
    assert.equal(task.skill_learning?.length ?? 0, blocked || cleanupFailure ? 0 : 1)
  })
}
