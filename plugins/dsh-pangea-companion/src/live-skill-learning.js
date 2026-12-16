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
  const folder = learningPath(createHash('sha256').update(JSON.stringify(['nas', ...scope])).digest('hex'))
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
