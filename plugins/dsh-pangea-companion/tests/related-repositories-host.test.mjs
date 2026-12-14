import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { discoverAgentModels } from '../src/agent-models.js'
import { FaultInjectionService } from '../src/fault-injection.js'
import { buildOfflineReport } from '../src/offline-report.js'
import { workbenchRouteHandler } from '../src/index.js'
import { createRun } from '../src/pangea-api.js'
import { summarizeRun } from '../src/reader.js'
import { readSavedSupplementalSources, readSourceFirstSnippet } from '../src/source.js'
import { createTaskStore } from '../src/task-store.js'
import { deriveAnalysisInput, homeSnapshot, normalizeRunInput } from '../src/workbench-api.js'

const capabilities = {
  repositories: ['main', 'logs', 'agent'],
  source_first: {
    version: 'source-first-v1',
    contract_fields: ['analysis_profile', 'analysis_settings', 'asset_revisions', 'incremental_request', 'source_investigation_policy', 'related_repositories'],
    analysis_options_by_profile: { 'behavior-test-v2': { scenarios: ['module-analysis'], modes: ['depth'] } },
  },
}
const input = {
  repository: 'main', target: '卡件下电日志', source_scope: ['power'], related_repositories: ['logs', 'agent'],
  source_investigation_policy: 'repository-local-v1', analysis_profile: 'behavior-test-v2',
}
const old = structuredClone(capabilities)
old.source_first.contract_fields.pop()

async function fixture(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'pangea-related-host-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(path.join(cwd, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents/pangea/dsh.md'), '# workspace')
  const dataRoot = path.join(cwd, 'pangea-data')
  for (const dir of ['main/power', 'logs/tools', 'agent']) await mkdir(path.join(dataRoot, 'repositories', dir), { recursive: true })
  const run = path.join(dataRoot, 'runs/run')
  await mkdir(path.join(run, 'inputs'), { recursive: true })
  const save = (file, data) => writeFile(path.join(run, file), JSON.stringify(data))
  return { cwd, dataRoot, run, save }
}

test('related repositories require explicit registered names, current policy and engine support', async t => {
  const { cwd } = await fixture(t)
  for (const value of [null, 'logs', [3], [''], [' logs'], ['../logs'], ['.'], ['C:logs'], ['main'], ['logs', 'logs'], ['unregistered']]) {
    assert.throws(() => normalizeRunInput({ ...input, related_repositories: value }, capabilities), /关联源码仓/)
  }
  for (const field of ['source_investigation_policy', 'analysis_profile']) {
    assert.throws(() => normalizeRunInput({ ...input, [field]: undefined }, capabilities), /关联源码仓/)
  }
  assert.throws(() => normalizeRunInput(input, old), /不支持关联源码仓/)
  assert.equal(Object.hasOwn(normalizeRunInput({ ...input, related_repositories: [] }, old), 'related_repositories'), false)
  await assert.rejects(createRun(cwd, input, async () => old), /不支持关联源码仓/)
  await assert.rejects(createRun(cwd, input, async () => ({})), /不支持关联源码仓/)
  const tool = { repo_id: 'logs', paths: ['tools'] }
  const normalized = normalizeRunInput({ ...input, test_tool_sources: [tool] }, capabilities)
  const frozen = await createRun(cwd, normalized, async ({ args }) => args[0] === 'system' ? capabilities : JSON.parse(await readFile(args.at(-1), 'utf8')))
  assert.deepEqual(frozen.related_repositories, input.related_repositories)
  assert.deepEqual(frozen.source_scope, ['power'])
  assert.deepEqual(frozen.test_tool_sources, [tool])
  assert.equal(Object.hasOwn(frozen, 'repositories'), false)
})

test('HTTP task admission, restart and derivation preserve only the selected repositories', async t => {
  const { cwd, dataRoot, save } = await fixture(t)
  const storePath = path.join(cwd, 'tasks.json')
  const tasks = createTaskStore({ storePath })
  const provider = { async discoverModels() { return { current_model: 'one', models: [{ id: 'one' }] } } }
  const runtime = { subagents: { getProvider: () => provider } }
  const catalog = await discoverAgentModels(runtime, { providerId: 'pangea-nga', cwd })
  const post = (related, engine) => request({ action: 'task-create', input: { ...input, related_repositories: related,
    provider_id: 'pangea-nga', agent_catalog_id: catalog.catalog_id } }, engine)
  async function request(body, engine = capabilities) {
    const req = Readable.from([JSON.stringify(body)])
    Object.assign(req, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, url: '/?' + new URLSearchParams({ cwd }) })
    const res = { writeHead(code) { this.code = code }, end(text) { this.body = JSON.parse(text) } }
    await workbenchRouteHandler(req, res, {}, tasks, new Set(), null, runtime, {}, async () => engine)
    return res
  }
  assert.match((await post(['main'])).body.error, /主仓/)
  assert.match((await post(['logs'], old)).body.error, /不支持关联源码仓/)
  await symlink(path.join(dataRoot, 'repositories/main'), path.join(dataRoot, 'repositories/alias'), 'junction')
  assert.match((await post(['alias'], { ...capabilities, repositories: ['main', 'alias'] })).body.error, /重叠/)
  const result = await post(input.related_repositories)
  assert.equal(result.code, 200, result.body.error)
  const id = result.body.task.task_id
  const other = await request({ action: 'task-start', task_id: id, data_root: cwd })
  assert.match(other.body.error, /选择关联源码仓时的数据目录/)
  await tasks.bindRun(id, 'run', 'source-first-v1')
  const parent = await createTaskStore({ storePath }).get(id)
  assert.deepEqual(parent.related_repositories, input.related_repositories)
  await save('progress.json', { run_id: 'run', workflow_version: 'source-first-v1', lifecycle_status: 'running' })
  await save('inputs/task-contract.json', input)
  const home = await homeSnapshot({ cwd, dataRoot, tasks: [parent] })
  for (const value of [home.runs.items[0], home.tasks.items[0]]) assert.deepEqual(value.related_repositories, input.related_repositories)
  const options = { can_derive: true, parent_run_id: 'run', related_repositories: input.related_repositories }
  const child = deriveAnalysisInput(parent, { mode: 'supplement', instruction: '追查日志', related_repositories: ['other'] }, options)
  const removed = { ...capabilities, repositories: ['main'] }
  assert.deepEqual(normalizeRunInput(child, removed).related_repositories, input.related_repositories)
  const changes = { mode: 'changed-files', changed_paths: ['power/a.c'] }
  const changed = deriveAnalysisInput(parent, changes, options)
  assert.throws(() => normalizeRunInput(changed, removed), /未登记/)
  assert.throws(() => deriveAnalysisInput(parent, { ...changes, changed_paths: ['logs:a.c'] }, options), /仅支持主仓/)
  assert.throws(() => deriveAnalysisInput(parent, changes, { ...options, related_repositories: ['agent'] }), /不一致/)
  const legacy = deriveAnalysisInput({ ...parent, related_repositories: undefined }, { ...changes, related_repositories: ['logs'] }, { ...options, related_repositories: undefined })
  assert.equal(Object.hasOwn(legacy, 'related_repositories'), false)
})

test('history, snippets and offline export separate tool files from verified supplemental paths in the same repo', async t => {
  const { run, save, dataRoot } = await fixture(t)
  const manifest = { workflow_version: 'source-first-v1', repositories: [{ repo_id: 'main' }, { repo_id: 'logs' }],
    scope_expansion: { groups: [{ repo_id: 'main', code_paths: ['power/a.c'] }, { repo_id: 'logs', code_paths: [], context_paths: ['tools/check.py'] }] } }
  await save('progress.json', { run_id: 'run', workflow_version: 'source-first-v1', lifecycle_status: 'running' })
  await save('inputs/task-contract.json', input)
  await save('inputs/source-manifest.json', manifest)
  await save('inputs/source-index.json', { format_version: 'pangea-source-index-v1' })
  await save('inputs/source-investigation.json', { policy: input.source_investigation_policy, primary_repository: 'main',
    related_repositories: input.related_repositories, repositories: capabilities.repositories.map(repo_id => ({ repo_id })) })
  const original = 'void collect(void);'
  const item = { repo_id: 'logs', path: 'a.c', bytes: Buffer.byteLength(original), sha256: createHash('sha256').update(original).digest('hex') }
  await save('inputs/source-supplemental.json', { format_version: 'pangea-source-supplemental-v1', files: [item] })
  const root = path.join(run, 'inputs/source/logs')
  await mkdir(path.join(root, 'tools'), { recursive: true })
  await writeFile(path.join(root, 'tools/check.py'), 'tool')
  await writeFile(path.join(root, 'untracked.c'), 'not selected')
  await writeFile(path.join(root, item.path), original)
  const read = location => readSourceFirstSnippet(run, manifest, { location })
  const detail = await summarizeRun(dataRoot, 'run')
  assert.deepEqual(detail.related_repositories, input.related_repositories)
  assert.equal(detail.source_snapshot.supplemental_file_count, 1)
  assert.equal(detail.source_snapshot.file_count, 2)
  assert.equal((await read('logs:a.c:1')).lines[0].text, original)
  assert.equal((await read('logs:./a.c:1')).lines[0].text, original)
  assert.equal((await read('logs:tools/check.py:1')).lines[0].text, 'tool')
  const supplementalSources = await readSavedSupplementalSources(run, detail)
  const report = buildOfflineReport(detail, { originalText: '日志证据 logs:a.c:1', supplementalSources })
  const entries = new Map(report.entries)
  assert.match(entries.get('report.md'), /logs:a\.c:1/)
  assert.match(report.html, /logs:a\.c/)
  assert.equal(entries.get('sources/source-1.txt'), original)
  assert.equal(report.manifest.supplemental_sources[0].repo_id, 'logs')
  await assert.rejects(read('logs:untracked.c:1'), /冻结源码/)
  await assert.rejects(read('agent:a.c:1'), /冻结源码/)
  await writeFile(path.join(root, item.path), 'edited')
  await assert.rejects(read('logs:a.c:1'), /校验失败/)
  await assert.rejects(readSavedSupplementalSources(run, detail), /校验失败/)
  await save('inputs/task-contract.json', { ...input, related_repositories: [] })
  await assert.rejects(read('logs:a.c:1'), /未选择/)
  assert.equal((await read('logs:tools/check.py:1')).lines[0].text, 'tool')
})

test('legacy single-repository locations normalize dots and separators only after rejecting absolute paths and traversal', async t => {
  const { run } = await fixture(t)
  const root = path.join(run, 'inputs/source/controller')
  await mkdir(path.join(root, 'power'), { recursive: true })
  await writeFile(path.join(root, 'power/main.c'), 'int main(void);')
  const manifest = { repositories: [{ repo_id: 'controller' }],
    scope_expansion: { groups: [{ repo_id: 'controller', code_paths: ['power/main.c'] }] } }
  const read = file => readSourceFirstSnippet(run, manifest, { location: 'controller:' + file + ':1' })
  for (const file of ['./power/main.c', 'power//./main.c', '.\\power\\main.c']) {
    const snippet = await read(file)
    assert.equal(snippet.lines[0].text, 'int main(void);')
    assert.equal(snippet.location, 'controller:' + file + ':1')
  }
  for (const file of ['other/../power/main.c', 'power\\..\\power\\main.c', '/power/main.c', '\\power\\main.c',
    'C:\\power\\main.c', './C:/power/main.c', path.join(root, 'power/main.c')]) {
    await assert.rejects(read(file), /escapes/)
  }
})

test('related investigations permit only the primary injection target, including when a tool repository is independent', async t => {
  const { save, dataRoot } = await fixture(t)
  await save('inputs/task-contract.json', input)
  const repositories = [{ repo_id: 'main' }, { repo_id: 'logs' }, { repo_id: 'separate-tools' }]
  const run = { run_id: 'run', source_snapshot: { repositories } }
  const service = new FaultInjectionService()
  service.inspectRepositoryStatus = async (_root, repo_id) => ({ repo_id })
  assert.deepEqual((await service.defaults(dataRoot, run)).repositories, [{ repo_id: 'main' }])
  for (const repo_id of ['logs', 'separate-tools']) {
    await assert.rejects(service.previewBaseline(dataRoot, run, { repositories: [{ repo_id }] }), /请选择当前分析的源码仓库/)
  }
  await save('inputs/task-contract.json', { repository: 'main' })
  assert.deepEqual((await service.defaults(dataRoot, run)).repositories, repositories)
})
