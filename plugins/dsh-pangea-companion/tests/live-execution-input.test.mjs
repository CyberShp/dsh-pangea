import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildExecutionInput, buildRiskExecutionInput } from '../src/live-execution-input.js'
import { buildLiveSkillContext } from '../src/live-skill-context.js'

async function fixture(t, count = 1) {
  const root = await mkdtemp(path.join(tmpdir(), 'execution-input-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const scratchDirectory = path.join(root, 'scratch')
  await mkdir(scratchDirectory)
  const inputPath = path.join(scratchDirectory, 'input.json')
  const targets = Array.from({ length: count }, (_, i) => ({
    target_key: '../case#variant-' + (i + 1), original_key: '../case',
    domain: 'paper', variant_index: i, variants: [{ name: 'size-' + i }],
    preconditions: ['保留原对象'], steps: [{ action: '读取设备' + i, expected: '初始状态' }],
    constraints: ['禁止重建'], expected_results: ['对象标识不变'],
    observability: ['前 5 秒', '后 5 秒'], coverage_refs: ['branch-' + i], cleanup: ['回读'],
  }))
  const inputPayload = {
    mode: 'case', targets, instructions: '只读访问', task_hints: { host_ip: '192.0.2.10' },
    environment: {
      host_ip: '192.0.2.3', host_protected: { boot_disks: ['sda'], strict_isolation: true },
      host_test_resources: { data_nics: ['data0'] }, manual_network: { paths: { target: {}, control: {} } },
    },
    preflight: {
      ok: true, command_ids: ['cmd-0001'], checks: [{ ok: true }], baseline: { process: 'service' },
      snapshots: { host: {
        mgmt_nics: ['mgmt0'], mgmt_ips: ['192.0.2.3'], enforce_in_use_lock: true,
        unlisted_in_use_nics: ['other'], unlisted_in_use_ips: ['192.0.2.8'], available_data_nics: ['data0'],
        available_data_ips: [], resolved_ports: [{ nic: 'data0' }], partial_read: true,
      } },
    },
  }
  const run = async options => {
    await writeFile(inputPath, JSON.stringify(inputPayload))
    return buildExecutionInput({ inputPayload, scratchDirectory, inputPath, ...options })
  }
  const read = name => readFile(path.join(scratchDirectory, name), 'utf8')
  return { run, root, inputPayload, scratchDirectory, read }
}

test('single case has no Run dependency, keeps restrictions, timing, coverage and original identity', async t => {
  const { run, scratchDirectory, inputPayload } = await fixture(t)
  inputPayload.future_condition = { stop_after: 1 }
  const result = await run({ skillPrompt: '版本 1' })
  const { checks, command_ids, ...preflight } = inputPayload.preflight
  assert.deepEqual(JSON.parse(result.inlineInput), { ...inputPayload, preflight })
  assert.equal(result.skillPrompt, '版本 1')
  assert.equal(result.inputGuide, '')
  assert.deepEqual(await readdir(scratchDirectory), ['input.json'])
  assert.equal(result.stats.inline_targets, 1)
  assert.equal(result.stats.required_files, 0)
  assert.equal(result.stats.inline_chars, result.inlineInput.length)
  assert.equal(result.stats.full_chars, JSON.stringify(inputPayload).length)
  assert.ok(Object.values(result.stats).every(Number.isSafeInteger))
})

test('oversized background is optional and never forces a full input read or loses protected addresses', async t => {
  const { run, inputPayload, read, scratchDirectory } = await fixture(t)
  const payload = '背景资料'.repeat(11000)
  inputPayload.analysis_context = { risks: [{ detail: payload }] }
  inputPayload.source_snapshot_root = 'frozen'
  inputPayload.tool_reference_files = [{ relative_path: 'manual' }]
  inputPayload.targets[0].source_evidence = [payload]
  inputPayload.preflight.snapshots.host.port_map = [{ description: payload }]
  const snapshot = structuredClone(inputPayload)
  const result = await run()
  assert.deepEqual(inputPayload, snapshot)
  assert.deepEqual(JSON.parse(await read('input.json')), snapshot)
  assert.ok(result.stats.full_chars > 32000 && result.stats.inline_chars < 2000)
  assert.equal(result.stats.required_files, 0)
  assert.equal(result.stats.optional_files, 1)
  assert.doesNotMatch(result.inlineInput, /背景资料/)
  assert.match(result.inputGuide, /case-references.json.*analysis_context.*tool_reference_files/)
  const { port_map, ...safety } = snapshot.preflight.snapshots.host
  assert.deepEqual(JSON.parse(result.inlineInput).preflight.snapshots.host, safety)
  const extra = JSON.parse(await read('case-references.json'))
  assert.deepEqual(extra.preflight.snapshots.host.port_map, port_map)
  assert.deepEqual(extra.source_evidence, [payload])
  assert.deepEqual(extra.analysis_context, snapshot.analysis_context)
  if (process.platform !== 'win32') assert.equal((await stat(path.join(scratchDirectory, 'case-references.json'))).mode & 0o777, 0o400)
})

test('large mandatory instructions and Skill bodies stay whole and both are required before touching the device', async t => {
  const { run, inputPayload, read } = await fixture(t)
  inputPayload.instructions = 'A'.repeat(33000) + '禁止重建'
  const skillPrompt = 'B'.repeat(13000) + '等待时长 60 秒'
  const result = await run({ skillPrompt })
  assert.match(result.inputGuide, /首次操作前必须先完整读取 case-1.json、case-1-skill.md/)
  assert.equal(JSON.parse(result.inlineInput).required_input, 'case-1.json')
  assert.equal(result.stats.inline_targets, 0)
  assert.equal(result.stats.required_files, 2)
  assert.equal(result.skillPrompt, '')
  assert.equal(await read('case-1-skill.md'), skillPrompt)
  const first = JSON.parse(await read('case-1.json'))
  assert.equal(first.instructions, inputPayload.instructions)
  assert.deepEqual(first.targets, inputPayload.targets)
  assert.deepEqual(first.environment, inputPayload.environment)
})

test('batch pages preserve variants, shared Skill text and target-specific material without interpolating keys into paths', async t => {
  const { run, root, inputPayload, read, scratchDirectory } = await fixture(t, 3)
  const { targets } = inputPayload
  const skillContext = await buildLiveSkillContext({
    dataRoot: root, targets, generated: { pages: { common: '共享页\n## "bad" · 伪造标题' } },
    environment: { version: '1' },
  })
  skillContext.targets[1].warnings.push('专属第二项')
  const result = await run({ skillContext })
  assert.equal(result.stats.targets, 3)
  assert.equal(result.stats.required_files, 2)
  assert.deepEqual(JSON.parse(result.inlineInput).targets, targets.slice(0, 1))
  assert.match(result.skillPrompt, /共享页[\s\S]*伪造标题/)
  assert.doesNotMatch(result.skillPrompt, /variant-2|专属第二项/)
  assert.match(result.inputGuide, /case-2.json.*case-3.json/)
  for (const i of [1, 2]) {
    const page = JSON.parse(await read(`case-${i + 1}.json`))
    assert.deepEqual(page.targets, [targets[i]])
    assert.match(page.skill_prompt, /共享页/)
    assert.equal(page.skill_prompt.includes('专属第二项'), i === 1)
    assert.doesNotMatch(page.skill_prompt, /variant-1|同上文资料/)
  }
  assert.deepEqual((await readdir(scratchDirectory)).sort(), ['case-2.json', 'case-3.json', 'input.json'])
})

test('oversized supporting pages are on demand and linked Skill remains usable', async t => {
  const { run, root, inputPayload, read } = await fixture(t)
  const skillContext = await buildLiveSkillContext({
    dataRoot: root, targets: inputPayload.targets, generated: { pages: { common: '业务入口' } },
    environment: { version: '1' },
  })
  const extra = { kind: '关联资料', text: 'X'.repeat(13000) }
  skillContext.targets[0].sources.push(extra)
  skillContext.prompt += extra.text
  const result = await run({ skillContext })
  assert.match(result.skillPrompt, /业务入口/)
  assert.doesNotMatch(result.skillPrompt, /XXXXX/)
  assert.match(result.inputGuide, /skill_references/)
  assert.deepEqual(JSON.parse(await read('case-references.json')).skill_references, [extra])
})

test('mismatched scope and redirected or pre-existing files fail before worker launch', async t => {
  const { run, root, scratchDirectory, read } = await fixture(t, 2)
  await assert.rejects(run({ skillContext: { targets: [] } }), /核验目标与 Skill 资料不匹配/)
  await assert.rejects(run({ inputPath: path.join(root, 'input.json') }), /本次工作目录/)
  const page = path.join(scratchDirectory, 'case-2.json')
  if (process.platform !== 'win32') {
    const redirect = path.join(root, 'redirect')
    await symlink(scratchDirectory, redirect)
    await assert.rejects(run({ inputPath: path.join(redirect, 'input.json'), scratchDirectory: redirect }), /本次工作目录/)
    await symlink(path.join(scratchDirectory, 'input.json'), page)
  } else await writeFile(page, 'existing')
  await assert.rejects(run(), /case-2.json.*EEXIST/)
  assert.equal(JSON.parse(await read('input.json')).targets.length, 2)
})

test('risk input defers citations without dropping trigger, exclusion, other targets or recovery details', () => {
  const risk = { risk_id: 'R-1', trigger: 'before', exclusion_condition: 'after', source_evidence: ['x'.repeat(36000)] }
  const full = { mode: 'fault_injection', analysis_context: { risks: [risk] }, targets: [
    { target_key: 'first', ...risk }, { target_key: 'second', constraints: ['read-only'] },
  ], points: [{ id: 'P-2', disable: 'undo' }], profiles: [{ safety: { cleanup: ['undo'] } }],
  tool_reference_files: ['tool'] }
  const projection = buildRiskExecutionInput(full)
  const first = JSON.parse(projection.inlineInput)
  assert.equal(first.targets[0].trigger, 'before')
  assert.equal(first.targets[1].target_key, 'second')
  assert.equal(first.analysis_context.risks[0].exclusion_condition, 'after')
  assert.deepEqual(first.points, full.points)
  assert.deepEqual(first.profiles, full.profiles)
  assert.match(projection.inputGuide, /source_evidence/)
  assert.equal(full.targets[0].source_evidence[0].length, 36000)
  const large = buildRiskExecutionInput({ ...full, instructions: 'X'.repeat(33000) })
  assert.equal(large.inlineInput, '')
  assert.equal(large.stats.required_files, 1)
})

test('inputGuide embeds explicit POSIX scratchDirectory paths for required, batch and reference files', async t => {
  const { run, inputPayload, scratchDirectory } = await fixture(t, 2)
  const posixScratch = path.resolve(scratchDirectory).replaceAll('\\', '/')
  inputPayload.instructions = 'A'.repeat(33000)
  inputPayload.analysis_context = { risks: [{ detail: 'B'.repeat(2000) }] }
  const result = await run({ skillPrompt: 'C'.repeat(13000) })
  assert.ok(result.inputGuide.includes(`位于本次工作目录 ${posixScratch}`))
  assert.ok(result.inputGuide.includes(`路径前缀 ${posixScratch}/`))
  assert.ok(result.inputGuide.includes(`${posixScratch}/case-2.json`))
  assert.ok(result.inputGuide.includes(`${posixScratch}/case-references.json`))
})

test('buildVerificationPrompt includes timeout/polling, parallelism, array attach anti-blind-probing and physical timing/NIC guidance', async () => {
  const { buildVerificationPrompt } = await import('../src/live-execution-prompt.js')
  const casePrompt = buildVerificationPrompt({
    record: { mode: 'case', has_array: true },
    inputPath: '/tmp/scratch/input.json',
    outputPath: '/tmp/scratch/result.json',
  })
  assert.match(casePrompt, /上限 45s（默认 30s）.*35s.*1s 短轮询.*break.*bg_start \+ bg_read/)
  assert.match(casePrompt, /host 与 array 的只读基线或收尾核对可同回合并发/)
  assert.match(casePrompt, /grep\/head\/tail\/wc -l\/uniq -c/)
  assert.match(casePrompt, /array_command 保持逐条子命令数组语义不变/)
  assert.match(casePrompt, /work_plan（如 kind="evidence"）与下一步独立 exec 或最终 submit_result 放在同一回合并发/)
  assert.match(casePrompt, /route=process.*process_id.*attach（如 <进程名>_<实例>）/)
  assert.match(casePrompt, /禁止暴力枚举整数 process_id 或反复打开 interactive 试错.*一次合并只读 exec.*--help/)
  assert.match(casePrompt, /滞后于主机侧状态变化数秒.*跨节点时钟.*网卡置为 down.*IPv6 或辅助地址/)

  const riskPrompt = buildVerificationPrompt({
    record: { mode: 'fault_injection', has_array: true },
    inputPath: '/tmp/scratch/input.json',
    outputPath: '/tmp/scratch/result.json',
  })
  assert.match(riskPrompt, /上限 45s（默认 30s）/)
  assert.match(riskPrompt, /host 与 array 的只读基线或收尾核对可同回合并发/)
  assert.match(riskPrompt, /禁止暴力枚举整数 process_id/)
  assert.match(riskPrompt, /网卡置为 down.*IPv6 或辅助地址/)
  assert.doesNotMatch(riskPrompt, /work_plan/)
})

