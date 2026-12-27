// Runs the actual Cordis Jobs registry and the standalone ACP plugin in a
// disposable process so integration tests can crash the host without mocks.
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createSourceFirstAcpRun, inspectSourceFirstAcpRecovery } from '../../src/source-first-acp.js'
import { createAcpService } from 'dsh-pangea-acp'
import { runPangea } from '../../src/pangea-api.js'

const configPath = process.argv[2]
const config = JSON.parse(await readFile(configPath, 'utf8'))
const peerFixture = fileURLToPath(new URL('./recovery-acp-peer.mjs', import.meta.url))
if (process.platform === 'win32' && config.failure === 'host-after-save') {
  // Keep this owned peer in a separate Windows process group so it survives
  // the deliberate host crash and exercises live-orphan recovery.
  const spawn = childProcess.spawn
  childProcess.spawn = (command, args, options) => spawn(command, args,
    command === process.execPath && Array.isArray(args) && args.length === 1 && args[0] === peerFixture
      ? { ...options, detached: true, windowsHide: true } : options)
  syncBuiltinESMExports()
}
const fromApp = relative => import(pathToFileURL(path.join(process.env.PANGEA_TEST_APP_ROOT, 'node_modules', relative)).href)
const [{ Context }, { LocalJobRegistry }] = await Promise.all([
  fromApp('@deepseek-ai/cordis/lib/index.js'), fromApp('@deepseek-ai/dsh-jobs-local/lib/index.js'),
])
const audit = event => appendFile(config.auditPath, `${JSON.stringify({ ...event, pid: process.pid, at: Date.now() })}\n`)
const binding = { dataRoot: config.dataRoot, runId: config.runId }
if (process.argv.includes('--resume')) {
  const inspection = await inspectSourceFirstAcpRecovery(binding)
  await audit({ event: 'recovery_inspection', ...inspection })
  if (!inspection.can_resume) { process.stdout.write(JSON.stringify(inspection)); process.exit(3) }
  await runPangea({ cwd: config.cwd, args: ['runs', 'resume', '--data-root', config.dataRoot, '--run-id', config.runId, '--host-quiescent'] })
}

const context = new Context()
const owner = { id: randomUUID(), ctx: context, session: { header: { cwd: config.cwd } } }
context.provide('agents', { get: id => id === owner.id ? owner : undefined })
const pangeaAcp = createAcpService({ providers: [{
  providerName: 'pangea-recovery-fixture', command: process.execPath,
  args: [peerFixture], cwd: config.cwd,
  env: { PANGEA_TEST_APP_ROOT: process.env.PANGEA_TEST_APP_ROOT, PANGEA_RECOVERY_FIXTURE_CONFIG: configPath,
    PANGEA_PYTHON: process.env.PANGEA_PYTHON, PYTHONPATH: process.env.PYTHONPATH ?? '' },
  disposeEofGraceMs: 100, disposeGraceMs: 100,
}] })
const jobs = new LocalJobRegistry(context, LocalJobRegistry.Config({ maxConcurrentJobsPerOwner: 10 }))
const detach = jobs.attachController('recovery-integration')
const controller = new AbortController()
let run
const options = { ...binding, cwd: config.cwd, providerId: 'pangea-recovery-fixture', parent: owner,
  pangeaAcp, signal: controller.signal, runner: runPangea, attemptId: owner.id,
  onEvent: event => audit({ event: 'host_event', ...event }) }
try {
  const jobId = jobs.start({
    owner: owner.id, kind: 'subagent', label: 'Owned recovery fixture',
    output: [{ read(fromByte) {
      const text = run?.readOutput() ?? ''
      return { text, nextOffset: fromByte + Buffer.byteLength(text), lossy: false }
    } }],
    run: () => {
      run = createSourceFirstAcpRun(options)
      assert.throws(() => createSourceFirstAcpRun(options), /当前 Run 已由宿主执行/)
      return { cancel: reason => controller.abort(reason), done: run.result.then(result => ({
        status: result.attentionRequired ? 'failed' : 'completed', output: result.output,
        ...(result.attentionRequired ? { detail: JSON.stringify(result) } : {}),
      }), error => ({ status: 'failed', detail: error.stack ?? String(error) })) }
    },
  })
  await audit({ event: 'host_started', jobId, ownerSessionId: owner.id })
  const snapshot = await jobs.wait(jobId, 180_000, owner.id)
  await audit({ event: 'job_settled', snapshot })
  process.stdout.write(`${JSON.stringify(snapshot)}\n`)
  if (snapshot.status !== 'completed') process.exitCode = 1
} finally {
  controller.abort()
  await run?.dispose()
  await jobs.disposeAll()
  detach()
  await pangeaAcp.dispose()
  await context.fiber.dispose()
}
