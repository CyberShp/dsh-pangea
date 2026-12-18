import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from 'node:fs/promises'
import { buildLiveSkillContext, saveLiveSkillLearning } from '../src/live-skill-context.js'

const target = {
  target_key: 'unit/C1', source_run_id: 'run-a', title: '原任务自动恢复',
  steps: [{ action: '启动 NAS 模拟业务', expected: '观察本任务实际完成情况' }],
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

test('empty knowledge pack supplies NAS guidance for a matching case only, with a task-local snapshot', async t => {
  const { dataRoot, options } = await setup(t)
  const other = { target_key: 'other', title: '导出报告' }
  const built = await buildLiveSkillContext({ ...options, targets: [target, other] })
  assert.equal(built.targets.length, 1)
  assert.deepEqual(built.targets[0].skills, ['nas', 'diagnose'])
  assert.match(built.prompt, /没有独立 itest/)
  assert.match(built.prompt, /原任务/)
  assert.match(built.prompt, /不能从内置指引猜测/)
  assert.doesNotMatch(built.prompt, /other/)
  assert.deepEqual(JSON.parse(await readFile(path.join(dataRoot, '.pangea/live-verification/v1/skill-context.json'))).targets, built.targets)
  assert.equal(await buildLiveSkillContext({ ...options, targets: [other], environment: { notes: 'itest NAS' } }), null)
})

test('explicit real client trumps environment hints, notes select simulated NAS for otherwise ambiguous cases', async t => {
  const { options } = await setup(t)
  const environment = { notes: '模拟 NAS 的 itest' }
  const real = await buildLiveSkillContext({ ...options, environment, targets: [{ ...target, constraints: ['必须运行在真实客户端'] }] })
  assert.deepEqual(real.targets[0].skills, ['nas'])
  assert.match(real.prompt, /禁用模拟替代/)
  assert.doesNotMatch(real.prompt, /用首次下发回执反查/)
  const noted = await buildLiveSkillContext({ ...options, verifyId: 'v2', targets: [{ target_key: 'C2', tool_notes: [{ content: 'diagnose 内的 itest' }] }] })
  assert.deepEqual(noted.targets[0].skills, ['nas', 'diagnose'])
  const vague = await buildLiveSkillContext({ ...options, verifyId: 'v3', environment, targets: [{ target_key: 'C3', title: '业务自动恢复' }] })
  assert.match(vague.prompt, /只有环境线索/)
  assert.doesNotMatch(vague.prompt, /用首次下发回执反查/)
})

test('ordinary Markdown and the linked itest page are read, later changes do not mutate the completed snapshot', async t => {
  const { options, dataRoot, put } = await setup(t)
  await put('skills/nas/SKILL.md', '---\nname: nas\ndescription: sample\n---\n业务资料内容')
  await put('personal/diagnose/SKILL.md', '# diagnose\n## itest\n[资料](references/itest.md#结果)\n## 无关\n[其他](other.md)')
  await put('personal/diagnose/other.md', '无关资料内容')
  await put('personal/diagnose/references/itest.md', '# 结果\n示例说明甲')
  const result = await buildLiveSkillContext(options)
  assert.match(result.prompt, /业务资料内容/)
  assert.match(result.prompt, /示例说明甲/)
  assert.doesNotMatch(result.prompt, /无关资料内容/)
  await put('personal/diagnose/references/itest.md', '# 结果\n示例说明乙')
  const updated = await buildLiveSkillContext({ ...options, verifyId: 'v2' })
  assert.match(updated.prompt, /示例说明乙/)
  assert.notEqual(result.targets[0].scope.fingerprint, updated.targets[0].scope.fingerprint)
  assert.match(await readFile(path.join(dataRoot, '.pangea/live-verification/v1/skill-context.json'), 'utf8'), /示例说明甲/)
})

test('duplicate skills, missing pages and links outside the skill never silently win', async t => {
  const { dataRoot, put, options } = await setup(t)
  await put('skills/nas/SKILL.md', '禁止带入甲')
  await put('personal/nas/SKILL.md', '禁止带入乙')
  const outside = await put('private.md', '禁止带入丙')
  await put('skills/diagnose/SKILL.md', '[A](../../private.md) [B](missing.md) [C](ref/secret.md) [D](%2e%2e/private.md)')
  await mkdir(path.join(dataRoot, 'skills/diagnose/ref'), { recursive: true })
  if (process.platform !== 'win32') await symlink(outside, path.join(dataRoot, 'skills/diagnose/ref/secret.md'))
  const built = await buildLiveSkillContext(options)
  assert.match(built.prompt, /同名来源冲突/)
  assert.match(built.prompt, /关联资料不可读/)
  assert.doesNotMatch(built.prompt, /禁止带入/)
})

test('selects frozen manual and automation evidence beyond file forty, excludes other runs, never runs the script', async t => {
  const { options, reference, put } = await setup(t)
  const refs = []
  for (let n = 1; n <= 40; n++) refs.push(await reference('a' + n + '.txt', '无关资料'))
  refs.push(await reference('z.md', '前言\n'.repeat(1350) + 'itest 业务手册。应核实是否真正完成。\npassword = not-for-prompt'))
  refs.push(await reference('z.py', '# NAS 自动化断言示例\nraise RuntimeError("must not execute")'))
  refs.push(await reference('itest.md', '不属于这个 Run', 'run-b'))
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
  const refs = [await reference('nas-guide.md', '核验目标自身的记录。')]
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
  const changed = await buildLiveSkillContext({ ...options, verifyId: 'v4', toolReferenceFiles: [await reference('nas-guide.md', '资料已修订')] })
  assert.deepEqual(changed.targets[0].previous, [])
})

test('NAS guidance can point to the tool, and shared pages are printed once for a batch', async t => {
  const { options, put } = await setup(t)
  await put('skills/nas/SKILL.md', '需要模拟时见 diagnose 的 itest。')
  await put('skills/diagnose/SKILL.md', '此工具正文只出现一次')
  const cases = ['A', 'B'].map(target_key => ({ target_key, verification_goal: '核实 NAS 数据活动' }))
  const result = await buildLiveSkillContext({ ...options, targets: cases })
  assert.deepEqual(result.targets.map(row => row.skills), [['nas', 'diagnose'], ['nas', 'diagnose']])
  assert.equal(result.prompt.split('此工具正文只出现一次').length, 2)
})

test('an explicitly cited source outranks broad matches and no unrelated case inherits a draft', async t => {
  const { options, dataRoot, reference } = await setup(t)
  const refs = await Promise.all(Array.from({ length: 8 }, (_, i) => reference('nas-' + i + '.md', 'NAS 提示 ' + i)))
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
