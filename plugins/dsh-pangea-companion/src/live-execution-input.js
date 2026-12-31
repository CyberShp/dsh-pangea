import { lstat, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { renderLiveSkillPrompt } from './live-skill-context.js'
import { MAX_INLINE_INPUT } from './live-execution-prompt.js'

const MAX_INLINE_SKILL = 12000
const MAX_INLINE_REFERENCE = 1200

// Keep the complete task in input.json for host validation. Only move known
// reference material out of the first turn. New obligations default to inline.
function initialCase(input, optional) {
  const { targets, skill_context, ...task } = input
  const first = { ...targets[0] }
  for (const key of ['analysis_context', 'tool_reference_files', 'manual_files', 'source_snapshot_root']) {
    if (task[key] != null && (!Array.isArray(task[key]) || task[key].length)) optional[key] = task[key]
    delete task[key]
  }
  if (JSON.stringify(first.source_evidence ?? null).length > MAX_INLINE_REFERENCE) {
    optional.source_evidence = first.source_evidence
    delete first.source_evidence
  }
  if (task.preflight?.ok) {
    // Preflight receipts are not business evidence. Keep protection, identity,
    // observed ports, baseline, and uncertain or unrecognised fields intact.
    const { checks, command_ids, snapshots, ...rest } = task.preflight
    task.preflight = rest
    if (snapshots) {
      rest.snapshots = Object.fromEntries(Object.entries(snapshots).map(([node, raw]) => {
        const snapshot = { ...raw }
        for (const key of ['port_map', 'link_states', 'dorado_links', 'dorado_nics', 'discovered_daemons']) {
          if (JSON.stringify(snapshot[key] ?? null).length <= MAX_INLINE_REFERENCE) continue
          optional.preflight ??= { snapshots: Object.create(null) }
          optional.preflight.snapshots[node] ??= {}
          optional.preflight.snapshots[node][key] = snapshot[key]
          delete snapshot[key]
        }
        return [node, snapshot]
      }))
    }
  }
  return { ...task, targets: [first] }
}

// Keep all risk targets and the entire instrumentation contract together.
// On large requests defer only source citations and frozen file indices.
export function buildRiskExecutionInput(input, skillPrompt = '') {
  const full = JSON.stringify(input)
  let inlineInput = full
  let inputGuide = ''
  if (full.length > MAX_INLINE_INPUT) {
    const { tool_reference_files, ...core } = input
    function withoutCitations(row) {
      if (!row || !Array.isArray(row.source_evidence)) return row
      const { source_evidence, ...fields } = row
      return fields
    }
    core.targets = input.targets.map(withoutCitations)
    if (Array.isArray(input.analysis_context?.risks)) {
      core.analysis_context = { ...input.analysis_context, risks: input.analysis_context.risks.map(withoutCitations) }
    }
    inlineInput = JSON.stringify(core)
    if (inlineInput.length > MAX_INLINE_INPUT) inlineInput = ''
    else inputGuide = '已内联全部目标、触发及排除条件和操作约束。仅在需要核对源码出处或工具参考时，定向读取 input.json 中对应目标的 source_evidence 或 tool_reference_files。'
  }
  return {
    inlineInput, inputGuide, skillPrompt,
    stats: { full_chars: full.length, inline_chars: inlineInput.length,
      targets: input.targets.length, inline_targets: inlineInput ? input.targets.length : 0,
      required_files: inlineInput ? 0 : 1, optional_files: inputGuide ? 1 : 0 },
  }
}

// The worker receives files only after this function completes. Names never
// incorporate target IDs, paths, or text from an imported case or Skill.
export async function buildExecutionInput({ inputPayload, skillContext, skillPrompt = skillContext?.prompt || '', inputPath, scratchDirectory }) {
  const { targets, mode } = inputPayload
  if (mode !== 'case' || !Array.isArray(targets) || !targets.length) throw new Error('需要至少一条普通核验用例')
  const root = path.resolve(scratchDirectory)
  if (path.resolve(inputPath) !== path.join(root, 'input.json') || !(await lstat(root)).isDirectory()) {
    throw new Error('核验输入必须位于本次工作目录')
  }
  const contexts = skillContext?.targets
  if (contexts && (contexts.length !== targets.length || targets.some((t, i) => contexts[i].target_key !== t.target_key))) {
    throw new Error('核验目标与 Skill 资料不匹配')
  }
  const scratch = await realpath(root)
  const scratchDir = root.replaceAll('\\', '/')
  const save = async (name, content) => {
    try {
      await writeFile(path.join(scratch, name), content, { flag: 'wx', mode: 0o400 })
    } catch (error) {
      throw new Error(`无法写入本次核验文件 ${name}（${error.code || '写入失败'}）`, { cause: error })
    }
  }

  const optional = {}
  const first = initialCase(inputPayload, optional)
  const guide = []
  const required = []
  let inlineInput = JSON.stringify(first)
  if (inlineInput.length > MAX_INLINE_INPUT) {
    // An oversized instruction, test or safety list must never be truncated.
    await save('case-1.json', JSON.stringify(first, null, 2))
    required.push('case-1.json')
    inlineInput = JSON.stringify({ mode, required_input: 'case-1.json' })
  }

  let skill = contexts && targets.length > 1 ? renderLiveSkillPrompt([contexts[0]]) : skillPrompt
  if (skill.length > MAX_INLINE_SKILL && contexts) {
    const current = contexts[0]
    const pages = current.sources.filter(page => page.kind === 'Skill')
    if (pages.length && pages.length !== current.sources.length) {
      optional.skill_references = current.sources.filter(page => page.kind !== 'Skill')
      skill = renderLiveSkillPrompt([{ ...current, sources: pages }])
    }
  }
  if (skill.length > MAX_INLINE_SKILL) {
    await save('case-1-skill.md', skill)
    required.push('case-1-skill.md')
    skill = ''
  }
  if (required.length) guide.push(`首次操作前必须先完整读取 ${required.join('、')}（路径前缀 ${scratchDir}/），缺失或读不全禁止操作。`)

  if (targets.length > 1) {
    for (let i = 1; i < targets.length; i++) {
      await save(`case-${i + 1}.json`, JSON.stringify({
        targets: [targets[i]],
        ...(contexts ? { skill_prompt: renderLiveSkillPrompt([contexts[i]]) } : {}),
      }, null, 2))
    }
    guide.push(`共 ${targets.length} 个目标，先执行第 1 个。每个目标收尾后，按序完整读取下一份 ${scratchDir}/case-N.json（从 ${scratchDir}/case-2.json 到 ${scratchDir}/case-${targets.length}.json），沿用公共环境、限制和 instructions。各目标资料、对象和回执分开，最后一次提交全部目标，每个目标独立一项。`)
  }
  const names = Object.keys(optional)
  if (names.length) {
    await save('case-references.json', JSON.stringify(optional, null, 2))
    const fields = names.map(name => ['source_evidence', 'skill_references'].includes(name) ? name + '（仅第 1 项）' : name)
    guide.push(`缺依据时按字段查 ${scratchDir}/case-references.json 中的 ${fields.join('、')}。`)
  }
  if (guide.length) guide.unshift(`下列文件均只读，位于本次工作目录 ${scratchDir}（请直接按完整路径读取，勿在仓库根目录查找）：`)
  const inputGuide = guide.join('\n')
  return {
    inlineInput, skillPrompt: skill, inputGuide,
    stats: {
      full_chars: JSON.stringify(inputPayload).length, inline_chars: inlineInput.length,
      full_skill_chars: skillPrompt.length, inline_skill_chars: skill.length, guide_chars: inputGuide.length,
      targets: targets.length, inline_targets: required.includes('case-1.json') ? 0 : 1,
      required_files: required.length + targets.length - 1, optional_files: names.length ? 1 : 0,
    },
  }
}
