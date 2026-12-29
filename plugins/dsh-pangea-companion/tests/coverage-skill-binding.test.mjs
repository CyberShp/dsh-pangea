import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { bindCoverageSkillResolver, directorySkills } from 'dsh-pangea-companion/skill-library'
import { queryCoverageAsset, workbenchSnapshot } from '../src/workbench-api.js'

async function fixture(t) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'coverage-binding-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  await mkdir(path.join(cwd, '.agents/pangea'), { recursive: true })
  await writeFile(path.join(cwd, '.agents/pangea/dsh.md'), '# DSH')
  return { cwd, dataRoot: path.join(cwd, 'test-data') }
}

test('coverage catalog accepts renamed external packages without relaxing ordinary skills', async t => {
  const { dataRoot } = await fixture(t)
  for (const name of ['团队查询 (新)', 'renamed', 'unrelated']) {
    const root = path.join(dataRoot, 'skills', name)
    await mkdir(path.join(root, 'scripts'), { recursive: true })
    await writeFile(path.join(root, 'SKILL.md'), '---\nname: original\n---\nDemo')
    if (name !== 'unrelated') await writeFile(path.join(root, 'scripts/coverage_query.py'), '# fixture')
  }
  const rows = (await directorySkills(dataRoot)).filter(row => row.prefix === '项目')
  for (const name of ['团队查询 (新)', 'renamed']) {
    const row = rows.find(item => item.name === name)
    assert.equal(row.coverageOnly, true)
    assert.equal(row.warning, undefined)
  }
  assert.match(rows.find(row => row.name === 'unrelated').warning, /文件名和声明不一致/)
})

test('the same host selection governs readiness and execution, never arguments supplied by the renderer', async t => {
  const { cwd, dataRoot } = await fixture(t)
  const original = { root: path.join(cwd, 'team A'), name: '团队 A' }
  let choice = original
  const unbind = bindCoverageSkillResolver(async current => {
    assert.equal(current, dataRoot)
    return choice
  })
  t.after(unbind)
  const calls = []
  const runner = async ({ args }) => {
    if (args[0] === 'runs') return { items: [] }
    calls.push(args)
    return args[0] === 'system' ? { coverage_query_skill: { available: true } } : { status: 'no_data' }
  }
  const query = { product: '--coverage-skill-root=bad', c_version: '--version', scope: '-2',
    source: '--coverage-skill-root', b_version: '-1', skill_root: '/bad', coverageSkill: { root: '/bad' } }
  const snapshot = async () => (await workbenchSnapshot({ cwd, dataRoot, runner })).capabilities.coverage_query_skill
  const execute = () => queryCoverageAsset({ cwd, dataRoot, runner, query })
  assert.deepEqual(await snapshot(), { available: true, name: original.name })
  await execute()
  assert.deepEqual(calls[0].slice(-2), ['--coverage-skill-root', original.root])
  assert.deepEqual(calls[1].slice(4), ['--product=--coverage-skill-root=bad', '--version=--version', '--scope=-2',
    '--source=--coverage-skill-root', '--b-version=-1', '--coverage-skill-root', original.root])
  choice = { root: '', name: original.name, reason: '技能已停用' }
  const off = await snapshot()
  assert.equal(off.available, false)
  assert.equal(off.reason, choice.reason)
  await assert.rejects(execute(), /技能已停用/)
  choice = { root: 'relative' }
  await assert.rejects(execute(), /不可用/)
  assert.equal(calls.length, 3)
  unbind()
  await execute()
  assert.equal(calls[3].includes('--coverage-skill-root'), false)
})

test('a warm CLI capabilities cache observes switching, disabling and removing a resolver', {
  skip: !process.env.PANGEA_PYTHON && 'Set PANGEA_PYTHON for the CLI cache integration test.',
}, async t => {
  const { cwd, dataRoot } = await fixture(t)
  const pkg = path.join(cwd, 'src/pangea_agent/cli')
  await mkdir(pkg, { recursive: true })
  await writeFile(path.join(pkg, '../__init__.py'), '')
  await writeFile(path.join(pkg, '__init__.py'), '')
  await writeFile(path.join(pkg, 'main.py'), [
    'import json, sys',
    'root = sys.argv[sys.argv.index("--coverage-skill-root")+1] if "--coverage-skill-root" in sys.argv else "legacy"',
    'result = {"coverage_query_skill":{"available":bool(root),"root_path":root}} if sys.argv[1]=="system" else {"items":[]}',
    'print(json.dumps({"api_version":"1.0", "ok":True, "result":result}))',
  ].join('\n'))
  const read = async () => (await workbenchSnapshot({ cwd, dataRoot })).capabilities.coverage_query_skill
  let choice = { name: 'A', root: path.join(cwd, 'A') }
  const unbind = bindCoverageSkillResolver(() => choice)
  t.after(unbind)
  assert.equal((await read()).root_path, choice.root)
  choice = { name: 'B', root: path.join(cwd, 'B') }
  assert.equal((await read()).root_path, choice.root)
  choice = { name: 'B', root: '', reason: 'disabled' }
  assert.equal((await read()).available, false)
  unbind()
  assert.equal((await read()).root_path, 'legacy')
})
