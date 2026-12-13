import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { companionSnapshot } from '../src/reader.js'
import { createTaskStore } from '../src/task-store.js'
import { taskBelongsToWorkspace } from '../src/task-ownership.js'

const updater = path.join(process.env.PANGEA_TEST_APP_ROOT || '', 'build', 'apply-portable-update.ps1')
const skip = process.platform !== 'win32' || !existsSync(updater)
  ? 'Requires Windows and the Desktop portable updater' : false

test('Desktop migration, second installation and rollback preserve Task ownership under a real junction', { skip }, async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'pangea-ownership-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const install = path.join(base, 'installed')
  const launch = path.join(install, 'launch-root')
  const dataRoot = path.join(launch, 'pangea-data')
  await mkdir(path.join(launch, '.agents', 'pangea'), { recursive: true })
  await writeFile(path.join(launch, '.agents', 'pangea', 'dsh.md'), '# Test')
  const report = path.join('runs', 'saved', 'report.md')
  await mkdir(path.dirname(path.join(dataRoot, report)), { recursive: true })
  await writeFile(path.join(dataRoot, report), 'saved report')
  await writeFile(path.join(dataRoot, 'runs', 'saved', 'progress.json'), JSON.stringify({
    workflow_version: 'source-first-v1', run_id: 'saved', lifecycle_status: 'complete', quality_status: 'PASS',
  }))
  const storePath = path.join(base, 'tasks.json')
  const store = createTaskStore({ storePath, idFactory: () => 'saved-task' })
  const task = await store.create({ workspace: launch, dataRoot, input: { repository: 'repo', target: 'test' } })
  await store.bindRun(task.task_id, 'saved', 'source-first-v1')
  // Load only function definitions, just like Desktop's verify-portable-user-data.ps1.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$tokens = $null; $parseErrors = $null',
    '$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:TEST_UPDATER, [ref]$tokens, [ref]$parseErrors)',
    'if ($parseErrors.Count) { throw ($parseErrors | Out-String) }',
    'foreach ($fn in $ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst]}, $true)) { Invoke-Expression $fn.Extent.Text }',
    '$ctx = Get-PortableTransactionContext $env:TEST_INSTALL',
    '$app = $ctx.InstallRoot',
    '$old = "$app.old"',
    'if ($env:TEST_PHASE -eq "first") {',
    '  $null = Initialize-PortableDataMigration $ctx',
    '  Resume-PortableDataMigration $ctx $app',
    '} elseif ($env:TEST_PHASE -eq "second") {',
    '  [IO.Directory]::Move($app, $old)',
    '  $null = [IO.Directory]::CreateDirectory($app)',
    '  Mount-PortableData $ctx $app',
    '} else {',
    '  [IO.Directory]::Move($app, "$app.failed")',
    '  [IO.Directory]::Move($old, $app)',
    '  Mount-PortableData $ctx $app',
    '}',
  ].join('\n')
  for (const phase of ['first', 'second', 'rollback']) {
    await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      env: { ...process.env, TEST_PHASE: phase, TEST_INSTALL: install, TEST_UPDATER: updater }, timeout: 60000,
    })
    const physical = await realpath(launch)
    assert.notEqual(physical.toLowerCase(), launch.toLowerCase())
    const reopened = createTaskStore({ storePath })
    const items = await reopened.list({ workspace: physical })
    assert.equal(items.length, 1, phase)
    const physicalData = path.join(physical, 'pangea-data')
    assert.ok(taskBelongsToWorkspace(items[0], physical, physicalData), phase)
    assert.equal((await reopened.getByRun('saved', { dataRoot: physicalData }))?.task_id, task.task_id)
    assert.equal(await readFile(path.join(physicalData, report), 'utf8'), 'saved report')
    const state = await companionSnapshot({ cwd: launch, dataRoot, runId: 'saved' })
    assert.equal(state.data_root, task.data_root, phase)
    assert.equal(state.current.data_root, task.data_root, phase)
    assert.equal(state.current.run_id, 'saved', phase)
  }
})
