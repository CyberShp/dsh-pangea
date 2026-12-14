import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createRun } from '../src/pangea-api.js'
import { confirmScope, previewScope } from '../src/repositories/scope.js'
import { readSavedSupplementalSources, readSourceFirstSnippet } from '../src/source.js'
import { normalizeRunInput } from '../src/workbench-api.js'

const python = process.env.PANGEA_TEST_PYTHON, agent = process.env.PANGEA_AGENT_ROOT
const execute = promisify(execFile)
const json = async file => JSON.parse(await readFile(file, 'utf8'))

test('host and engine keep A/power as the only owned scope and trace B/log only when selected', { skip: !python || !agent }, async t => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'related-engine-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const dataRoot = path.join(cwd, 'pangea-data')
  await mkdir(path.join(cwd, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents/pangea/dsh.md'), '# test workspace')
  const primary = path.join(dataRoot, 'repositories/A/power/main.c')
  const worker = path.join(dataRoot, 'repositories/B/log/worker.c')
  await mkdir(path.dirname(primary), { recursive: true })
  await mkdir(path.dirname(worker), { recursive: true })
  await writeFile(primary, 'void power_off(int slot) { emit(SLOT_REMOVED, slot); }\n')
  const original = 'void collect(int slot) { subscribe(SLOT_REMOVED, slot); archive_card(slot); }\n'
  await writeFile(worker, original)

  async function cli(...args) {
    const { stdout } = await execute(python, ['-m', 'pangea_agent.cli.main', ...args], {
      cwd: agent, env: { ...process.env, PYTHONUTF8: '1' }, maxBuffer: 8 * 1024 * 1024,
    })
    const value = JSON.parse(stdout)
    assert.equal(value.ok, true, JSON.stringify(value.error))
    return value.result
  }
  const runner = ({ args }) => cli(...args)
  const capabilities = await cli('system', 'capabilities', '--data-root', dataRoot)
  assert.ok(capabilities.source_first.contract_fields.includes('related_repositories'))
  const scope = { cwd, dataRoot, repository: 'A', source_scope: ['power'] }
  const preview = await previewScope(scope, runner)
  assert.deepEqual(preview.files.map(file => file.relative_path), ['power/main.c'])
  const receipt = { scope_preview_id: preview.preview_id, expected_scope_revision: preview.scope_revision }
  await confirmScope({ ...scope, ...receipt, related_repositories: ['B'] }, runner)

  async function start(selection) {
    const input = normalizeRunInput({ ...scope, ...receipt, ...selection, target: '卡件下电日志',
      analysis_profile: 'behavior-test-v2', scenario: 'module-analysis', mode: 'speed',
      source_investigation_policy: 'repository-local-v1' }, capabilities)
    const created = await createRun(cwd, { ...input, data_root: dataRoot }, runner)
    const directory = path.join(dataRoot, 'runs', created.run_id)
    const contract = await json(path.join(directory, 'inputs/task-contract.json'))
    assert.equal(contract.repository, 'A')
    assert.deepEqual(contract.source_scope, ['power'])
    assert.equal(contract.expected_scope_revision, preview.scope_revision)
    assert.deepEqual(contract.related_repositories ?? [], selection.related_repositories ?? [])
    const action = created.agent_actions[0]
    const task = await json(action.task_path)
    assert.deepEqual(task.owned_scope_paths, [{ repo_id: 'A', path: 'power/main.c' }])
    assert.deepEqual(await readSavedSupplementalSources(directory), [])
    await assert.rejects(stat(path.join(directory, 'inputs/source/B/log/worker.c')), { code: 'ENOENT' })
    const binding = ['--data-root', dataRoot, '--run-id', created.run_id, '--action-id', action.action_id, '--task-id', 'fixture-planner']
    await cli('adapter', 'bind', ...binding)
    return { directory, binding }
  }
  const search = binding => cli('source-search', ...binding, '--query', 'SLOT_REMOVED')
  const readWorker = binding => cli('source-read', ...binding, '--repo-id', 'B', '--path', 'log/worker.c')
  const single = await start({})
  assert.deepEqual((await search(single.binding)).hits.map(hit => hit.repo_id), ['A'])
  await assert.rejects(readWorker(single.binding), error => {
    const failure = JSON.parse(error.stdout).error
    assert.equal(failure.code, 'SourceAccessError')
    assert.match(failure.message, /仓库不在本次选择范围：B/)
    return true
  })

  const { directory, binding } = await start({ related_repositories: ['B'] })
  const { task } = await cli('task-open', ...binding)
  assert.equal(task.primary_repository, 'A')
  assert.deepEqual(task.related_repositories, ['B'])
  const result = await search(binding)
  assert.equal(result.scan_complete, true)
  assert.deepEqual(result.hits.map(hit => hit.evidence_handle).sort(), ['A:power/main.c:1-1', 'B:log/worker.c:1-1'])
  await writeFile(worker, 'void replaced(void) {}\n')
  const evidence = await readWorker(binding)
  assert.equal(evidence.evidence_handle, 'B:log/worker.c:1-1')
  assert.match(evidence.text, /archive_card/)
  const manifest = await json(path.join(directory, 'inputs/source-manifest.json'))
  const snippet = await readSourceFirstSnippet(directory, manifest, { location: evidence.evidence_handle })
  assert.equal(snippet.lines[0].text, original.trim())
  const saved = await readSavedSupplementalSources(directory)
  assert.deepEqual(saved.map(file => [file.repo_id, file.path, file.content]), [['B', 'log/worker.c', original]])
})
