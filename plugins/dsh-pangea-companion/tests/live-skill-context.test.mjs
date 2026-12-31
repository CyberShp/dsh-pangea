import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises'
import { bindLiveSkillGrants, directorySkills, liveSkillKey, buildLiveSkillContext, needsSkillLearning, saveLiveSkillLearning, skillDomain } from '../src/live-skill-context.js'
import { studySummary } from '../src/live-case-journal.js'

const target = {
  target_key: 'unit/C1', source_run_id: 'run-a', domain: 'Violet', title: '原任务自动恢复',
  steps: [{ action: '启动业务', expected: '观察本任务实际完成情况' }],
}
async function setup(t) {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'lv-skills-'))
  const previous = process.env.PANGEA_LOCAL_SKILLS_ROOT
  process.env.PANGEA_LOCAL_SKILLS_ROOT = path.join(dataRoot, 'personal')
  t.after(async () => {
    if (previous === undefined) delete process.env.PANGEA_LOCAL_SKILLS_ROOT
    else process.env.PANGEA_LOCAL_SKILLS_ROOT = previous
    await rm(dataRoot, { recursive: true, force: true })
  })
  async function put(rel, body) {
    const file = path.join(dataRoot, rel)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, body)
    return file
  }
  async function reference(relative_path, body, run = 'run-a') {
    const frozen_path = await put(`runs/${run}/inputs/source/project/${relative_path}`, body)
    return { source_run_id: run, repo_id: 'project', relative_path, frozen_path }
  }
  const options = { dataRoot, targets: [target], verifyId: 'v1', environment: { id: 'E1', version: '1' } }
  return { dataRoot, options, put, reference }
}

test('no default tool, workflow or built-in pages even when the environment gives hints', async t => {
  const { dataRoot, options } = await setup(t)
  const other = { target_key: 'other', domain: 'Canvas', title: '导出报告' }
  const built = await buildLiveSkillContext({ ...options, targets: [target, other], environment: { notes: '试用 ferry-tool' } })
  assert.deepEqual(built.targets.map(row => row.skills), [[], []])
  assert.doesNotMatch(built.prompt, /ferry-tool|NAS|itest|diagnose|iSCSI|RAID|内置|读写方向|有限上限/i)
  assert.match(built.prompt, /首次回执.*逐项核对.*缺项.*同一对象只读补证/)
  assert.match(built.prompt, /短期观察.*明确冲突.*not_met.*跳过依赖步骤.*明确允许纠正.*限定条件和次数内重试/)
  assert.deepEqual(JSON.parse(await readFile(path.join(dataRoot, '.pangea/live-verification/v1/skill-context.json'))).targets, built.targets)
  assert.equal(await buildLiveSkillContext({ ...options, ordinary: false }), null)
  assert.equal(await needsSkillLearning(dataRoot, [target]), true)
  assert.equal(await needsSkillLearning(dataRoot, [target, { ...other, domain: 'violet' }]), true)
  assert.equal(await needsSkillLearning(dataRoot, [target, other]), false)
})

test('match an explicit domain before an incidental title, constraint or opaque key', async t => {
  const { dataRoot, options, put } = await setup(t)
  await put('personal/canvas/SKILL.md', '# 只适用于画布')
  await put('personal/内容校验/SKILL.md', '# 仅用于校验内容')
  await put('skills/flower/SKILL.md', '---\nname: flower\ndescription: 验证 Violet\n---\n花卉核对')
  await put('skills/violetx/SKILL.md', '不能按前缀混用')
  const plain = { target_key: 'canvas', title: 'canvas', constraints: ['禁止 Violet'] }
  assert.equal(skillDomain(plain), '')
  assert.equal(skillDomain({ ...plain, verification_goal: '校验保存' }), '校验保存')
  assert.equal(await needsSkillLearning(dataRoot, [plain]), false)
  assert.equal(await needsSkillLearning(dataRoot, [target]), false)
  const cases = [{ ...target, title: '避开 Canvas' }, plain, { target_key: 'c3', title: 'Canvas 导出' }, { target_key: 'c4', title: '内容校验失败' }]
  const result = await buildLiveSkillContext({ ...options, targets: cases })
  assert.deepEqual(result.targets.map(t => t.skills), [['flower'], [], ['canvas'], ['内容校验']])
  assert.match(result.prompt, /花卉核对/)
  assert.doesNotMatch(result.prompt, /不能按前缀混用/)
})

test('reviewed bundles use arbitrary names and only general rules after the final page', async t => {
  const { options, put } = await setup(t)
  await put('skills/unrelated/SKILL.md', '无关材料')
  const generated = { pages: { solstice: '业务说明', 'tool-j': '命令说明' } }
  const built = await buildLiveSkillContext({ ...options, generated })
  assert.deepEqual(built.targets[0].skills, ['solstice', 'tool-j'])
  assert.match(built.prompt, /业务说明[\s\S]*命令说明[\s\S]*只读采集基线/)
  assert.doesNotMatch(built.prompt, /无关材料|NAS|itest|diagnose/i)
})

test('the live team guide is verbatim while frozen references and diagnostic copies stay separate', async t => {
  const { options, dataRoot, reference } = await setup(t)
  const title = 'Violet 1.2.3.4 登录示例'
  const body = '  账号：demo\r\n\t密码：demo_pass\r\n凭据：demo_credential\r\nToken=demo_token\r\n' +
    'ssh://demo:demo_pass@192.0.2.10:22\r\n[2001:db8::42] /home/demo C:\\Users\\demo  \r\n'
  const teamDocument = { topic: 'Violet', revision: 3, digest: 'a'.repeat(64), title, body }
  const toolReferenceFiles = [await reference('Violet.md', '普通参考资料\npassword=frozen_secret\n192.0.2.11')]
  const context = await buildLiveSkillContext({ ...options, teamDocument, toolReferenceFiles })
  const [guide, other] = context.targets[0].sources
  assert.equal(guide.text, body)
  assert.equal(guide.sha256, createHash('sha256').update(body).digest('hex'))
  assert.ok(context.prompt.includes(title + '\n' + body))
  assert.match(context.prompt, /普通参考资料/)
  assert.doesNotMatch(context.prompt, /frozen_secret|192\.0\.2\.11/)
  const snapshot = JSON.parse(await readFile(path.join(dataRoot, '.pangea/live-verification/v1/skill-context.json'), 'utf8'))
  const [pin, frozen] = snapshot.targets[0].sources
  assert.equal(pin.sha256, guide.sha256)
  assert.equal(pin.location, guide.location)
  assert.ok(!Object.hasOwn(pin, 'text'))
  assert.deepEqual(frozen, other)
  const report = studySummary({}, context)
  assert.doesNotMatch(JSON.stringify([snapshot, report]), /demo_pass|demo_credential|demo_token|frozen_secret/)
})

test('ordinary Markdown and linked tool references remain frozen in the completed snapshot', async t => {
  const { options, dataRoot, put } = await setup(t)
  await put('skills/violet/SKILL.md', '---\nname: violet\ndescription: sample\n---\n业务资料内容，详见 ferry-tool')
  await put('personal/ferry-tool/SKILL.md', '# 工具使用\n[资料](references/commands.md#结果)')
  await put('personal/ferry-tool/other.md', '无关资料内容')
  await put('personal/ferry-tool/references/commands.md', '# 结果\n示例说明甲')
  const result = await buildLiveSkillContext(options)
  assert.match(result.prompt, /业务资料内容/)
  assert.match(result.prompt, /示例说明甲/)
  assert.doesNotMatch(result.prompt, /无关资料内容/)
  await put('personal/ferry-tool/references/commands.md', '# 结果\n示例说明乙')
  const updated = await buildLiveSkillContext({ ...options, verifyId: 'v2' })
  assert.match(updated.prompt, /示例说明乙/)
  assert.notEqual(result.targets[0].scope.fingerprint, updated.targets[0].scope.fingerprint)
  assert.match(await readFile(path.join(dataRoot, '.pangea/live-verification/v1/skill-context.json'), 'utf8'), /示例说明甲/)
})

test('duplicate skills, missing pages and links outside the skill never silently win', async t => {
  const { dataRoot, put, options } = await setup(t)
  await put('skills/violet/SKILL.md', '禁止带入甲')
  await put('personal/violet/SKILL.md', '禁止带入乙')
  const outside = await put('private.md', '禁止带入丙')
  await put('skills/violet-tool/SKILL.md', '[A](../../private.md) [B](missing.md) [C](ref/secret.md) [D](%2e%2e/private.md)')
  await mkdir(path.join(dataRoot, 'skills/violet-tool/ref'), { recursive: true })
  if (process.platform !== 'win32') await symlink(outside, path.join(dataRoot, 'skills/violet-tool/ref/secret.md'))
  const built = await buildLiveSkillContext(options)
  assert.equal(await needsSkillLearning(dataRoot, [target]), false)
  assert.match(built.prompt, /同名来源冲突/)
  assert.match(built.prompt, /关联资料不可读/)
  assert.doesNotMatch(built.prompt, /禁止带入/)
})

test('selects frozen manual and automation evidence beyond file forty, excludes other runs, never runs the script', async t => {
  const { options, reference, put } = await setup(t)
  const refs = []
  for (let n = 1; n <= 40; n++) refs.push(await reference('a' + n + '.txt', '无关资料'))
  refs.push(await reference('z.md', '前言\n'.repeat(1350) + 'Violet 业务手册。应核实是否真正完成。\npassword = not-for-prompt'))
  refs.push(await reference('z.py', '# Violet 自动化断言示例\nraise RuntimeError("must not execute")'))
  refs.push(await reference('Violet.md', '不属于这个 Run', 'run-b'))
  refs.push({ ...refs[40], frozen_path: await put('outside.md', '意外的正文') })
  const built = await buildLiveSkillContext({ ...options, toolReferenceFiles: refs })
  assert.match(built.prompt, /业务手册/)
  assert.match(built.prompt, /自动化断言示例/)
  assert.match(built.prompt, /run-a\/project\/z.md#L13/)
  assert.match(built.prompt, /冻结路径不一致/)
  assert.doesNotMatch(built.prompt, /不属于这个 Run|无关资料|意外的正文|not-for-prompt/)
  assert.ok(built.targets[0].sources.some(s => s.partial))
})

test('learns a scoped Markdown suggestion with real evidence references, never promotes it or copies object IDs', async t => {
  const { options, dataRoot, reference } = await setup(t)
  const refs = [await reference('violet-guide.md', '核验目标自身的记录。')]
  const context = await buildLiveSkillContext({ ...options, toolReferenceFiles: refs })
  const suggestion = '按同一对象区分受理和完成'
  const verdict = { target_key: target.target_key, evidence_command_ids: ['c1'], cleanup_verified: true,
    notes: '现场观察为 W345\n经验建议：' + suggestion, observed_behavior: 'W345' }
  const entry = { session_id: 'v1', target_key: target.target_key, command_id: 'c1', success: true, stdout: 'W345' }
  const input = { ...options, context, verdicts: [verdict], transcript: [entry] }
  assert.deepEqual(await saveLiveSkillLearning({ ...input, transcript: [] }), [])
  for (const alter of [{ blocked: true }, { success: false }, { session_id: 'v2' }, { target_key: 'unit/other' }]) {
    assert.deepEqual(await saveLiveSkillLearning({ ...input, transcript: [{ ...entry, ...alter }] }), [])
  }
  for (const change of [{ notes: '经验建议：使用 W345' }, { notes: '经验建议：密码无效' }, { cleanup_verified: false }]) {
    assert.deepEqual(await saveLiveSkillLearning({ ...input, verdicts: [{ ...verdict, ...change }] }), [])
  }
  const saved = await saveLiveSkillLearning(input)
  assert.equal(saved.length, 1)
  const md = await readFile(path.join(dataRoot, saved[0].file), 'utf8')
  assert.match(md, /仅供参考/)
  assert.match(md, /核验记录 v1.*回执 c1/)
  assert.doesNotMatch(md, /W345/)
  const next = await buildLiveSkillContext({ ...options, verifyId: 'v2', toolReferenceFiles: refs })
  assert.deepEqual(next.targets[0].previous, [suggestion])
  assert.match(next.prompt, /待独立验证/)
  const other = await buildLiveSkillContext({ ...options, verifyId: 'v3', environment: { id: 'E1', version: '2' }, toolReferenceFiles: refs })
  assert.deepEqual(other.targets[0].previous, [])
  const changed = await buildLiveSkillContext({ ...options, verifyId: 'v4', toolReferenceFiles: [await reference('violet-guide.md', '资料已修订')] })
  assert.deepEqual(changed.targets[0].previous, [])
})

test('Violet guidance can point to the tool, and shared pages are printed once for a batch', async t => {
  const { options, put } = await setup(t)
  await put('skills/violet/SKILL.md', '见 ferry-tool。')
  await put('skills/ferry-tool/SKILL.md', '此工具正文只出现一次')
  const cases = ['A', 'B'].map(target_key => ({ target_key, verification_goal: '核实 Violet 数据活动' }))
  const result = await buildLiveSkillContext({ ...options, targets: cases })
  assert.deepEqual(result.targets.map(row => row.skills), [['violet', 'ferry-tool'], ['violet', 'ferry-tool']])
  assert.equal(result.prompt.split('此工具正文只出现一次').length, 2)
})

test('an explicitly cited source outranks broad matches and no unrelated case inherits a draft', async t => {
  const { options, dataRoot, reference } = await setup(t)
  const refs = await Promise.all(Array.from({ length: 8 }, (_, i) => reference('violet-' + i + '.md', 'Violet 提示 ' + i)))
  refs.push(await reference('p7.txt', '逐项确认实例完成时间'))
  const cited = { ...target, source_evidence: [{ path: 'p7.txt' }] }
  const context = await buildLiveSkillContext({ ...options, targets: [cited], toolReferenceFiles: refs })
  assert.match(context.prompt, /逐项确认实例完成时间/)
  const input = { dataRoot, context, verifyId: 'v1',
    verdicts: [{ target_key: target.target_key, notes: '经验建议：核对独立的任务证据', evidence_command_ids: ['ev'], cleanup_verified: true }],
    transcript: [{ command_id: 'ev', success: true, phase: 'cleanup' }] }
  assert.deepEqual(await saveLiveSkillLearning(input), [])
  const saved = await saveLiveSkillLearning({ ...input, transcript: [{ command_id: 'ev', kind: 'exec', exit_code: 0, phase: 'worker' }] })
  assert.equal(saved.length, 1)
  const other = await buildLiveSkillContext({ ...options, verifyId: 'v2', targets: [{ ...cited, title: '原任务自动恢复后验证导出报告' }], toolReferenceFiles: refs })
  assert.deepEqual(other.targets[0].previous, [])
})

test('Desktop resolves enabled skills for each verification and learning decision after install, update or disable', async t => {
  const { dataRoot, options, put } = await setup(t)
  let enabled = true
  t.after(bindLiveSkillGrants(async root => {
    assert.equal(root, dataRoot)
    const rows = await directorySkills(root)
    return enabled ? rows.filter(row => !row.warning).map(row => row.key) : []
  }))
  const build = async () => (await buildLiveSkillContext(options)).prompt
  assert.equal(await needsSkillLearning(dataRoot, options.targets), true)
  const text = '---\nname: project\ndescription: Violet\n---\n'
  const file = await put('skills/project/SKILL.md', text + 'Original marker')
  assert.match(await build(), /Original marker/)
  assert.equal(await needsSkillLearning(dataRoot, options.targets), false)
  await writeFile(file, text + 'Updated marker')
  const updated = await build()
  assert.match(updated, /Updated marker/)
  assert.doesNotMatch(updated, /Original marker/)
  enabled = false
  assert.doesNotMatch(await build(), /Updated marker/)
  assert.equal(await needsSkillLearning(dataRoot, options.targets), true)
})

test('Desktop grants select unchanged package and standalone files independently, without granting sibling references', async t => {
  const { dataRoot, options, put } = await setup(t)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = path.join(dataRoot, 'dsh')
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })
  const text = '---\nname: single\ndescription: Violet\n---\nSingle marker [note](other.md)'
  const file = await put('dsh/skills/single.md', text)
  await put('dsh/skills/other.md', 'secret-sibling')
  await put('skills/project/SKILL.md', '---\nname: project\ndescription: Violet\n---\nProject marker')
  await put('personal/local/SKILL.md', '---\nname: local\ndescription: Violet\n---\nLocal marker')
  const packages = await directorySkills(dataRoot)
  assert.deepEqual(packages.map(p => p.name), ['project','local'])
  const grants = new Set()
  t.after(bindLiveSkillGrants(() => grants))
  const build = async () => (await buildLiveSkillContext(options)).prompt
  assert.doesNotMatch(await build(), /Single marker|Project marker|Local marker/)
  grants.add(liveSkillKey(file, text))
  grants.add(packages[0].key)
  const selected = await build()
  assert.match(selected, /Single marker/)
  assert.match(selected, /Project marker/)
  assert.doesNotMatch(selected, /secret-sibling|Local marker/)
  grants.delete(packages[0].key)
  grants.add(packages[1].key)
  await writeFile(file, text + ' changed')
  const changed = await build()
  assert.doesNotMatch(changed, /Single marker|Project marker/)
  assert.match(changed, /Local marker/)
  grants.clear()
  assert.doesNotMatch(await build(), /Single marker|Project marker|Local marker/)
  assert.match(await readFile(packages[0].file, 'utf8'), /Project marker/)
})

test('skill learner prompt requires distilled executable skeletons, field-level criteria and explicit deployment CLI gap notes', async t => {
  const { prepareLiveSkills } = await import('../src/live-skill-learning.js')
  const { dataRoot, put } = await setup(t)
  await put('runs/run-a/inputs/assets/manual.md', '操作说明'.repeat(1200))
  await put('runs/run-a/inputs/assets/manifest.json', JSON.stringify({ assets: [{ frozen_source_path: 'manual.md' }] }))
  const prompts = []
  const record = { id: 'learn-1', run_id: 'run-a', reference_warnings: [] }
  await prepareLiveSkills({
    record, dataRoot, targets: [{ domain: 'Violet' }],
    environment: { id: 'E1', firmware_version: '1.0' },
    signal: new AbortController().signal, save: async () => {},
    learn: async ({ scratchDirectory, prompt, label }) => {
      prompts.push({ label, prompt })
      if (label) return writeFile(path.join(scratchDirectory, 'checks.json'), '{"ok":true,"checks":[]}')
      await mkdir(path.join(scratchDirectory, 'skills/violet'), { recursive: true })
      await writeFile(path.join(scratchDirectory, 'skills/violet/SKILL.md'), '---\nname: violet\ndescription: 指引\n---\n完整命令示例')
    },
  })
  const learnerPrompt = prompts.find(p => !p.label)?.prompt || ''
  assert.match(learnerPrompt, /实际命令骨架.*参数取值和来源.*字段级判定标准/)
  assert.match(learnerPrompt, /不要只写源码文件指针/)
  assert.match(learnerPrompt, /需在设备上 1 次只读核对非交互 CLI 入口/)
})

