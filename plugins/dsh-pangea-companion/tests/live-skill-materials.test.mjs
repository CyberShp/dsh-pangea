import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { liveSkillMaterials } from '../src/live-skill-materials.js'

async function fixture(t) {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'lv-materials-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const runId = 'run-a'
  const inputs = path.join(dataRoot, 'runs', runId, 'inputs')
  async function put(relative, content = '冻结文本') {
    const file = path.join(inputs, relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, content)
    return file
  }
  const manifest = assets => put('assets/manifest.json', JSON.stringify({ run_id: runId, assets }))
  const read = toolReferenceFiles => liveSkillMaterials({ dataRoot, runId, toolReferenceFiles })
  return { dataRoot, inputs, put, manifest, read }
}

const tool = relative_path => ({ source_run_id: 'run-a', repo_id: 'tools', relative_path })

test('passes the product root and only listed frozen references, including abbreviations and nested paths', async t => {
  const { inputs, put, manifest, read } = await fixture(t)
  await put('source/product/impl.c')
  await put('source/tools/unselected.py')
  const script = await put('source/tools/old/ax.py', '# ' + '汉'.repeat(2000))
  const manual = await put('assets/M1/guide.md')
  const original = await put('assets/M1/raw.txt')
  await manifest([
    { frozen_normalized_text_path: 'inputs/assets/M1/guide.md', frozen_source_path: original },
    { frozen_source_path: manual },
  ])
  const ref = { ...tool('old\\ax.py'), frozen_path: script }
  assert.deepEqual(await read([ref, ref]), { sourceRoot: path.join(inputs, 'source'), files: [script, manual] })
})

test('a manual alone can be read from the frozen asset tree, falling back to the source if needed', async t => {
  const { put, manifest, read } = await fixture(t)
  const manual = await put('assets/ref/original.md')
  await manifest([{ frozen_normalized_text_path: 'missing.txt', frozen_source_path: manual }])
  assert.deepEqual(await read(), { sourceRoot: '', files: [manual] })
})

test('missing, malformed or summary-only assets and product source alone do not trigger learning', async t => {
  const { dataRoot, put, manifest, read } = await fixture(t)
  assert.equal(await read(), null)
  await put('source/product/impl.c')
  await put('asset-items.json', JSON.stringify({ R1: { item_type: 'reference', key_facts: ['诊断工具'] } }))
  await put('assets/manifest.json', '{')
  assert.equal(await read(), null)
  const file = await put('assets/source.txt')
  await manifest([{ source_path: file }])
  assert.equal(await read(), null)
  assert.equal(await liveSkillMaterials({ dataRoot, runId: '../run-a' }), null)
})

test('ignores cross-run paths, symlinks, directories and binary inputs without losing other valid files', async t => {
  const { inputs, put, manifest, read } = await fixture(t)
  const outside = await put('../../run-b/inputs/assets/outside.txt')
  const good = await put('source/tools/guide.txt')
  await put('source/tools/implicit.py')
  await put('source/tools/empty.md', '')
  await put('source/tools/blob', Buffer.from([0xff, 0xfe, 0xfd]))
  await put('source/tools/raw.dat', 'abc\0xyz')
  await put('source/tools/sub/script.py')
  await put('assets/manual.pdf', '%PDF-1.7')
  await symlink(path.dirname(outside), path.join(inputs, 'source/tools/link'), 'junction')
  await manifest([{ frozen_source_path: outside }, { frozen_source_path: 'manual.pdf' }])
  const files = await read([
    { ...tool('implicit.py'), source_run_id: 'run-b' },
    { ...tool('implicit.py'), frozen_path: outside },
    ...['sub', 'link/outside.txt', 'empty.md', 'blob', 'raw.dat', 'missing.md',
      'sub/../implicit.py', '../../assets/manual.pdf', 'guide.txt'].map(tool),
  ])
  assert.deepEqual(files, { sourceRoot: path.join(inputs, 'source'), files: [good] })
})

test('reviewed automatic learning reuses only the same deployment and frozen material contents', async t => {
  const { prepareLiveSkills, publishLiveSkills } = await import('../src/live-skill-learning.js')
  const { dataRoot, put, manifest } = await fixture(t)
  const file = 'assets/reference.md'
  const text = '文档'.repeat(2000)
  await put(file, text + 'A')
  await manifest([{ frozen_source_path: 'reference.md' }])
  const calls = []
  let count = 0
  const run = async deployment => {
    const record = { id: 'test-' + ++count, run_id: 'run-a', reference_warnings: [] }
    const result = await prepareLiveSkills({
      record, dataRoot, targets:[{ domain: 'iSCSI' }], signal: new AbortController().signal,
      environment:{ id:'lab', firmware_version:'V1', deployment }, save: async () => {},
      learn: async ({ scratchDirectory, prompt, label }) => {
        calls.push(prompt)
        if (label) return writeFile(path.join(scratchDirectory, 'checks.json'), '{"ok":true}')
        await mkdir(path.join(scratchDirectory, 'skills/iscsi'))
        await writeFile(path.join(scratchDirectory, 'skills/iscsi/SKILL.md'), '---\nname: iscsi\ndescription: 操作指南\n---\n本次指南 ' + count)
      },
    })
    if (record.skill_generation?.status === 'candidate') await publishLiveSkills(dataRoot, record.id, result)
    return result
  }
  const first = await run('集中式')
  assert.equal((await run('集中式')).folder, first.folder)
  assert.equal(calls.length, 2)
  const distributed = await run('分布式')
  assert.notEqual(distributed.folder, first.folder)
  assert.ok(calls.slice(-2).every(prompt => prompt.includes('分布式')))
  await put(file, text + 'B')
  const changed = await run('分布式')
  assert.notEqual(changed.folder, distributed.folder)
  assert.notEqual(changed.pages.iscsi, first.pages.iscsi)
  assert.equal((await run('分布式')).folder, changed.folder)
  await put(file, text + 'A')
  assert.equal((await run('集中式')).folder, first.folder)
  assert.equal(calls.length, 6)
  await manifest([])
  assert.equal(await run('集中式'), undefined)
})
