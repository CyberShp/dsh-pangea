import { createHash } from 'node:crypto'
import { mkdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { learningPath, needsNasLearning, readText, saveText } from './live-skill-context.js'
import { liveSkillMaterials } from './live-skill-materials.js'

const names = ['nas', 'diagnose']
const page = name => path.join('skills', name, 'SKILL.md')

async function readPair(dataRoot, folder) {
  const pages = {}
  for (const name of names) {
    const text = await readText(dataRoot, path.join(folder, page(name)), 24 * 1024)
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
    const declared = match?.[1].match(/^name:\s*["']?([\w-]+)["']?\s*$/m)?.[1]
    if (declared !== name || !/^description:[ \t]*\S/m.test(match[1]) || !match[2].trim() || text.length > 4800) {
      throw new Error(`${name} 的 Skill 名称、说明、篇幅或正文不符合要求`)
    }
    // A wrapper signature or the bare console prefix cannot show argument encoding.
    if (name === 'diagnose' && !match[2].match(/`+[^`]+`+/g)?.some(code =>
      /\bitest[ \t]+[\w.-]+[ \t]+[^\s`|]/i.test(code))) {
      throw new Error('diagnose 缺少带参数的 itest 完整命令示例')
    }
    pages[name] = text
  }
  return pages
}

export async function prepareLiveSkills({ record, cwd, dataRoot, targets, environment, toolReferenceFiles, signal, learn, save }) {
  if (!await needsNasLearning(dataRoot, targets, environment, record.instructions)) return
  const version = environment.firmware_version || environment.product_version || environment.version || ''
  // Without a declared firmware version, only the same frozen Run can reuse the pair.
  const scope = [environment.id, environment.name, version, version ? null : record.run_id, environment.array?.ip,
    environment.service_topology, environment.stimulus_playbook]
  // Older auto-generated pages may only describe wrapper signatures. Leave them intact.
  const folder = learningPath(createHash('sha256').update(JSON.stringify(['nas-with-commands', ...scope])).digest('hex'))
  try {
    const pages = await readPair(dataRoot, folder)
    record.skill_generation = { status: 'reused', folder, version }
    return { folder, pages }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  const materials = await liveSkillMaterials({ dataRoot, runId: record.run_id, toolReferenceFiles })
  if (!materials) return
  const learner = path.join('.pangea', 'live-verification', record.id, 'learner')
  const scratchDirectory = path.resolve(dataRoot, learner)
  const manifest = 'materials.json'
  await saveText(dataRoot, path.join(learner, manifest), JSON.stringify(materials, null, 2))
  await Promise.all(names.map(name => mkdir(path.dirname(path.join(scratchDirectory, page(name))), { recursive: true })))
  const prompt = [
    '你是独立的 Skill 学习 Agent。仅从本次冻结资料学习如何使用 diagnose 内的 itest 模拟 NAS。另一个新会话会用学习成果核验未知用例。',
    '环境线索只供核对，不能替代资料。' + JSON.stringify({
      name: environment.name, version, topology: environment.service_topology, playbook: environment.stimulus_playbook,
    }),
    `先读 ${path.join(scratchDirectory, manifest)}。files 是所选工具资料，sourceRoot 非空时可在该目录定向查产品实现。只读这些材料，不运行参考工程，不联网、不接触设备、不读取其他目录或会话。`,
    '从手册查入口和参数，沿自动化封装反查发送、解析、断言和回收，再从产品实现核对关键语义。先搜索再局部阅读。核对版本，分清受理、任务完成和业务成功。不要猜测私有语法。',
    `NAS 页只写业务步骤如何组合、对象身份、成功判断、清理和误判条件，具体命令语法集中到 diagnose 页。业务页写入 ${path.join(scratchDirectory, page('nas'))}。`,
    'NAS 页说明如何在变更前列全旧对象及其下属任务、保存身份和基线，清理后逐项对比。全局汇总不能替代明细。',
    '追到编码器最终发送的字符串，核对操作码、字段名、顺序、值映射和分隔符。Python 形参可能不是线上字段。不要让下一位读者再查源码。',
    'diagnose 页用 Markdown 行内代码或代码块写完整命令示例。每种必要操作各给一行可直接替换参数的命令（包括 itest 子命令及实参），覆盖查询、建链、下发、驱动、故障开关、恢复与清理。注明哪些值来自用例、哪些要从上一步回执取得。来源未支持的操作标明缺口。',
    '交付前逐行用封装的编码顺序及产品解析逻辑反查示例，尤其检查重命名的参数、持续模式及开关的真实取值。只写代码中能核实的内容。',
    `把准确调用、参数来源与取值、返回含义、异常处理和恢复方法写入 ${path.join(scratchDirectory, page('diagnose'))}。`,
    '每份均为自包含中文 Markdown，含适用版本和可定位的出处。文件以 --- 包围的 YAML 开头，name 为父目录名，description 为一行非空简介。每份总长不超过 4500 字符。不要抄入现场地址或凭据。只写这两份文件。',
    '若材料不能证实本环境的模拟方式、命令或版本有冲突，不生成文件，简要说明缺口。直接完成，无需询问。',
  ].join('\n')

  signal.throwIfAborted()
  record.progress = { stage: 'learning', message: '正在从本次资料学习 NAS 业务和 diagnose 用法' }
  record.skill_generation = { status: 'learning' }
  await save()
  await learn({
    record, cwd, scratchDirectory, prompt, signal,
    onStarted: session => { record.learner_session = session; return save() },
  })
  signal.throwIfAborted()
  const pages = await readPair(dataRoot, learner)
  record.skill_generation = { status: 'candidate', folder, version }
  return { folder, pages }
}

// Only the exact pair read before verification is eligible for later reuse.
// Publish together; never replace a user's project or personal files.
export async function publishLiveSkills(dataRoot, verifyId, { folder, pages }) {
  const stage = path.join('.pangea', 'live-verification', verifyId, 'validated')
  for (const name of names) await saveText(dataRoot, path.join(stage, page(name)), pages[name])
  const target = path.join(dataRoot, folder)
  await mkdir(path.dirname(target), { recursive: true })
  await rename(path.join(dataRoot, stage), target)
}
