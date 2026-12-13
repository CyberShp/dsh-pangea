import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, readFile, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { diagnosticBundleRouteHandler } from '../src/index.js'

function unzipStored(buffer) {
  const files = new Map()
  let offset = 0
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18)
    const nameLength = buffer.readUInt16LE(offset + 26)
    const extraLength = buffer.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const name = buffer.toString('utf8', nameStart, nameStart + nameLength)
    const start = nameStart + nameLength + extraLength
    files.set(name, buffer.subarray(start, start + size).toString('utf8'))
    offset = start + size
  }
  return files
}

async function callRoute({ root, runId, readRun }) {
  const req = { method: 'GET', url: `/api/pangea-companion/diagnostic-bundle?run_id=${runId}`, headers: { 'sec-fetch-site': 'same-origin' } }
  let status, headers, body
  const res = { writeHead(code, value) { status = code; headers = value }, end(value) { body = value } }
  await diagnosticBundleRouteHandler(req, res, { resolveRoot: async () => root, readRun })
  return { status, headers, body }
}

test('diagnostic route ZIP uses plugin version, canonical run states, and redacted safe projection', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-diagnostic-route-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

  for (const scenario of [
    { id: 'normal-run', lifecycle_status: 'complete', quality_status: 'PASS', health: 'ok', summary: true },
    { id: 'branch-run', lifecycle_status: 'failed', quality_status: 'UNRESOLVED', health: 'warning', summary: true },
    { id: 'legacy-run', lifecycle_status: 'stopped', quality_status: 'PENDING', health: 'pending', summary: true, legacy: true },
    { id: 'summary-run', lifecycle_status: 'stopped', quality_status: 'PENDING', health: null, summary: false },
  ]) {
    await mkdir(path.join(root, 'runs', scenario.id), { recursive: true })
    await writeFile(path.join(root, 'runs', scenario.id, 'progress.json'), JSON.stringify({
      schema_version: '3.1', run_id: scenario.id, workflow_version: 'source-first-v1',
      lifecycle_status: scenario.lifecycle_status, quality_status: scenario.quality_status, partial_delivery: 'yes',
      stage: scenario.lifecycle_status === 'complete' ? 'complete' : 'planning',
      actions: {
        'action-1': { action_id: 'action-1', role: 'analysis', stage: 'unit_analysis', status: 'accepted', worker_turns: 3 },
        '/Users/alice/private/repo': {
          action_id: '/Users/alice/private/repo', role: 'analysis', stage: 'unit_analysis', status: { private: '/Users/alice/private/repo' }, worker_turns: '4',
          error: 'failed at /Users/alice/private/repo and C:\\Users\\bob\\private\\repo with Bearer secret-canary https://ci_user:ci_pass@git.local/repo',
        },
        '\\\\server\\share\\folder with space': { action_id: 'D:\\dev\\My Workspace\\repo', role: 'analysis', stage: '\\\\server\\share', status: 'accepted' },
      },
      errors: scenario.legacy ? undefined : ['source canary: int private_code = 1; /Users/alice/private/repo'],
      degradations: scenario.legacy ? { private: '/Users/alice/private/repo' } : [],
    }))
    const readRun = scenario.summary ? async () => ({
      run_id: scenario.id,
      ...(scenario.legacy ? { status: scenario.lifecycle_status, semantic_review: { verdict: scenario.quality_status } }
        : { lifecycle_status: scenario.lifecycle_status, quality_status: scenario.quality_status }),
      scenario: scenario.legacy ? 'D:\\dev\\My Workspaces\\private repo' : 'branch-analysis',
      counts: { risks: 0, test_cases: 3, evidence: null, business_flows: { hidden: '/Users/alice/private/count' }, review_issues: 7, nested: { secret: 'do-not-export' } },
      case_readiness: { ready: 2, needs_setup: '1', unclassified: 0, needs_instrumentation: 1, unknown: { private: 9 }, arbitrary: 9 },
      reader_health: { status: scenario.health, issues: ['/Volumes/Media/private-path'] },
    }) : async () => { throw new Error('summary unavailable') }
    const response = await callRoute({ root, runId: scenario.id, readRun })
    assert.equal(response.status, 200)
    assert.match(response.headers['Content-Disposition'], new RegExp(`pangea-diagnostic-${scenario.id}\\.zip`))
    const files = unzipStored(response.body)
    const manifest = JSON.parse(files.get('manifest.json'))
    assert.equal(manifest.plugin_version, pkg.version)
    assert.equal(manifest.run_summary.lifecycle_status, scenario.lifecycle_status)
    assert.equal(manifest.run_summary.status, scenario.lifecycle_status)
    assert.equal(manifest.run_summary.quality_status, scenario.quality_status)
    assert.equal(manifest.run_summary.reader_health?.status ?? null, scenario.health)
    assert.equal(manifest.run_summary.scenario, scenario.summary && !scenario.legacy ? 'branch-analysis' : null)
    assert.deepEqual(manifest.run_summary.counts, scenario.summary
      ? { risks: 0, test_cases: 3, evidence: null, business_flows: null, review_issues: 7 }
      : { risks: null, test_cases: null, evidence: null, business_flows: null, review_issues: null })
    assert.deepEqual(manifest.run_summary.case_readiness, scenario.summary
      ? { ready: 2, needs_setup: null, unclassified: 0, needs_instrumentation: 1, unknown: null }
      : { ready: null, needs_setup: null, unclassified: null, needs_instrumentation: null, unknown: null })
    assert.ok(files.has('progress.json'))
    const progress = JSON.parse(files.get('progress.json'))
    assert.equal(progress.partial_delivery, false)
    assert.equal(progress.errors_count, scenario.legacy ? null : 1)
    assert.equal(progress.degradations_count, scenario.legacy ? null : 0)
    assert.equal(progress.actions['action-1'].worker_turns, 3)
    assert.equal(progress.actions['action-1'].validation_failures, null)
    assert.equal(progress.actions['/Users/alice/private/repo'], undefined)
    assert.deepEqual(progress.actions['\\\\server\\share\\folder with space'], undefined)
    const contents = [...files.values()].join('\n')
    for (const secret of ['alice', 'bob', 'private/repo', 'secret-canary', 'ci_user', 'ci_pass', 'private_code', '/Volumes/Media', 'My Workspaces', 'server\\share']) {
      assert.doesNotMatch(contents, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    }
  }
})

test('diagnostic ZIP marks verification counts unknown when source has an incomplete warning', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-diagnostic-warning-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, '.pangea', 'fault-injection-builds', 'broken'), { recursive: true })
  await writeFile(path.join(root, '.pangea', 'fault-injection-builds', 'broken', 'build.json'), '{broken')
  const response = await callRoute({ root, runId: 'warning-run', readRun: async () => ({ run_id: 'warning-run', lifecycle_status: 'complete' }) })
  assert.equal(response.status, 200)
  const files = unzipStored(response.body)
  const result = JSON.parse(files.get('fault-injection-summary.json'))
  assert.equal(result.injection_warning, true)
  assert.deepEqual(result.injection_counts, { instrumented: null, verified: null, passed: null, failed: null, not_triggered: null, infra_error: null })
})

test('diagnostic ZIP omits progress redirected to another run and ignores a mismatched run identity', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pangea-diagnostic-cross-run-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const runs = path.join(root, 'runs')
  await mkdir(path.join(runs, 'requested'), { recursive: true })
  await mkdir(path.join(runs, 'other'), { recursive: true })
  await writeFile(path.join(runs, 'requested', 'progress.json'), JSON.stringify({ run_id: 'other', lifecycle_status: 'complete', quality_status: 'PASS' }))
  await writeFile(path.join(runs, 'other', 'progress.json'), JSON.stringify({ run_id: 'other', lifecycle_status: 'complete', quality_status: 'PASS' }))
  const mismatched = await callRoute({ root, runId: 'requested', readRun: async () => ({ run_id: 'other', lifecycle_status: 'complete' }) })
  const mismatchedFiles = unzipStored(mismatched.body)
  assert.equal(mismatchedFiles.has('progress.json'), false)
  assert.equal(JSON.parse(mismatchedFiles.get('manifest.json')).run_summary, null)

  await rm(path.join(runs, 'requested'), { recursive: true })
  await symlink(path.join(runs, 'other'), path.join(runs, 'requested'), process.platform === 'win32' ? 'junction' : 'dir')
  const redirected = await callRoute({ root, runId: 'requested', readRun: async () => { throw new Error('not readable') } })
  assert.equal(unzipStored(redirected.body).has('progress.json'), false)
})
