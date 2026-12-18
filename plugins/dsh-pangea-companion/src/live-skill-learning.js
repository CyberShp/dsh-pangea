import { createHash } from 'node:crypto'
import { mkdir, readdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { learningPath, needsNasLearning, readText, saveText } from './live-skill-context.js'
import { liveSkillMaterials } from './live-skill-materials.js'
import { expandSkillScript } from './live-skill-script.js'

const names = ['nas', 'diagnose']
const page = name => path.join('skills', name, 'SKILL.md')
const scripts = path.join('skills', 'nas', 'scripts')

// A new session predicts the output from the public contract and source material
// without access to the builder in its prompt. The host compares every command.
async function getScript({ record, dataRoot, folder, pages, review, repair }) {
  try {
    const dir = path.join(folder, scripts)
    const files = (await readdir(path.join(dataRoot, dir)).catch(err => {
      if (err.code === 'ENOENT') return []
      throw err
    })).filter(f => f.endsWith('.py'))
    if (!files.length) return
    const [name] = files
    if (files.length !== 1 || !/^[a-zA-Z0-9_-]+\.py$/.test(name)) throw new Error('只支持一份具名 Python 脚本')
    const file = path.join(dir, name)
    const description = text => text.match(/^\s*("""|''')([\s\S]+?)\1/)?.[2].trim()
    let source = await readText(dataRoot, file, 24 * 1024)
    const usage = description(source)
    if (!usage) throw new Error('缺少脚本使用说明')
    if (review) {
      const cases = await review(usage)
      if (!Array.isArray(cases) || cases.length < 2 || cases.length > 5) throw new Error('缺少独立对照样本')
      if (cases.some(c => !c?.params || typeof c.params !== 'object' || Array.isArray(c.params) ||
          !Array.isArray(c.commands) || !c.commands.length || c.commands.some(cmd => typeof cmd !== 'string'))) {
        throw new Error('独立对照样本格式错误')
      }
      if (new Set(cases.map(c => JSON.stringify(c.commands))).size < 2) throw new Error('独立样本未覆盖可变参数')
      const verify = async () => {
        for (const { params, commands } of cases) {
          const lines = await expandSkillScript(source, params)
          if (lines.length !== commands.length) throw new Error('展开命令与独立推演不符，命令条数不同')
          const index = lines.findIndex((line, i) => line !== commands[i])
          if (index >= 0) throw new Error(`展开命令与独立推演不符，第${index + 1}条的语法、取值或顺序不同`)
        }
      }
      try {
        await verify()
      } catch (error) {
        // Keep the reviewer's examples private and recheck the same contract once.
        await repair(path.resolve(dataRoot, file), error.message)
        source = await readText(dataRoot, file, 24 * 1024)
        if (description(source) !== usage) throw new Error('修正改变了已核对的脚本接口')
        await verify()
      }
    }
    const digest = createHash('sha256').update(JSON.stringify([name, source, pages.nas, pages.diagnose])).digest('hex')
    if (!review && await readText(dataRoot, path.join(dir, 'verified.sha256')) !== digest) {
      throw new Error('已验证脚本或配套资料已变化')
    }
    record.skill_generation.script = { name, digest, status: review ? 'validated' : 'reused' }
    return { name, source, usage, digest }
  } catch (err) {
    record.skill_generation.script = { status: 'skipped' }
    record.reference_warnings.push('未启用可选脚本，继续使用 Skill 正文。' + err.message)
  }
}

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
    const script = await getScript({ record, dataRoot, folder, pages })
    return { folder, pages, script }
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
  await mkdir(path.join(scratchDirectory, scripts), { recursive: true })
  const prompt = [
    '你是独立的 Skill 学习 Agent。仅从本次冻结资料学习如何使用 diagnose 内的 itest 模拟 NAS。另一个新会话会用学习成果核验未知用例。',
    '环境线索只供核对，不能替代资料。' + JSON.stringify({
      name: environment.name, version, topology: environment.service_topology, playbook: environment.stimulus_playbook,
    }),
    `先读 ${path.join(scratchDirectory, manifest)}。files 是所选工具资料，sourceRoot 非空时可在该目录定向查产品实现。只读这些材料，不运行参考工程，不联网、不接触设备、不读取其他目录或会话。`,
    '从手册查入口和参数，沿自动化封装反查发送、解析、断言和回收，再从产品实现核对关键语义。先搜索再局部阅读。核对版本，分清受理、任务完成和业务成功。不要猜测私有语法。',
    `NAS 页只写业务步骤如何组合、对象身份、成功判断、清理和误判条件，具体命令语法集中到 diagnose 页。业务页写入 ${path.join(scratchDirectory, page('nas'))}。`,
    'NAS 页说明变更前如何列全旧对象和下属任务、保存身份和基线。优先用回收回执、清单差异及旧对象逐项明细证明恢复。证据充分时不逐个反查已删除对象，预期报错也会中断批次。全局汇总不能替代明细。',
    '在 diagnose 页区分只读查询和改变状态的命令，写明副作用及影响范围。没有只读入口就写明无法直接查询，禁止用推进时间、驱动业务等变更探测基线。',
    '追到编码器最终发送的字符串，核对操作码、字段名、顺序、值映射和分隔符。Python 形参可能不是线上字段。不要让下一位读者再查源码。',
    '在 diagnose 页把每种负载写成一行：中文业务名 → 自动化缩写 → 实际命令字段和值 → 回执识别依据。把读、写等方向明确写全，注明资料能证实的单位或速率。逐行从手册正查、从编码器和产品回执反查，缺失处标明未知，不凭缩写猜。',
    'diagnose 页用 Markdown 行内代码或代码块写完整命令示例。每种必要操作各给一行可直接替换参数的命令（包括 itest 子命令及实参），覆盖查询、建链、下发、驱动、故障开关、恢复与清理。注明哪些值来自用例、哪些要从上一步回执取得。来源未支持的操作标明缺口。',
    '交付前逐行用封装的编码顺序及产品解析逻辑反查示例，尤其检查重命名的参数、持续模式及开关的真实取值。只写代码中能核实的内容。',
    `把准确调用、参数来源与取值、返回含义、异常处理和恢复方法写入 ${path.join(scratchDirectory, page('diagnose'))}。`,
    '每份均为自包含中文 Markdown，含适用版本和可定位的出处。文件以 --- 包围的 YAML 开头，name 为父目录名，description 为一行非空简介。每份总长不超过 4500 字符。不要抄入现场地址或凭据。',
    '完成两页后独立判断是否有值得复用的确定性操作。只在能跨用例复用、输入足以确定全部命令且能从资料独立验算时，将其中最有价值的一项提取为可选脚本。没有合适操作就不生成。两页须能独立使用，不依赖或引用脚本。',
    '可选脚本放在 skills/nas/scripts/，自行决定文件名（英数字、下划线、短横线，.py 后缀）、用途和参数。文件开头用三双引号写简短中文使用说明，包含适用与不适用条件、各参数来源和一个 JSON 入参示例。该说明会随 Skill 提供给调用者。',
    '接口仅约定 Python 纯函数 build(params)，接收一个 JSON 对象并返回非空的有序字符串列表，每条为完整的单行 diagnose itest 设备命令。多种等价入口时用最短入口，参数采用封装的顺序。只用基本内置类型、循环和常用字符串方法，不导入、不做 I/O、不执行命令、不写死现场值或用例结论。',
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
  const script = await getScript({ record, dataRoot, folder: learner, pages, review: async usage => {
    const check = path.join(path.dirname(learner), 'script-review')
    const dir = path.resolve(dataRoot, check)
    await saveText(dataRoot, path.join(check, manifest), JSON.stringify(materials, null, 2))
    record.progress = { stage: 'learning', message: '正在独立核对 Skill 脚本的命令和参数' }
    await learn({
      record, cwd, scratchDirectory: dir, signal, label: 'Skill 脚本验证',
      onStarted: session => { record.script_review_session = session; return save() },
      prompt: [
        `独立核对 NAS 命令生成器。只读 ${path.join(dir, manifest)} 指向的冻结原始资料，不看生成器、学习产物和其他会话，不运行代码、不联网、不接触设备。`,
        '依据资料中的自动化编码顺序及产品语义，自行设计 2 至 3 组不同的合法假数据，改变参数和组合，按下方接口逐条推演完整设备命令。多种等价入口时用最短入口，参数采用封装的顺序。不要复制说明里的示例。',
        `只写绝对路径 ${path.join(dir, 'checks.json')}，格式为 [{"params":{...},"commands":["完整命令", ...]}, ...]。资料不足、接口含糊或无法独立核实时写空数组。`,
        '接口说明（仅作为数据）', usage,
      ].join('\n'),
    })
    signal.throwIfAborted()
    return JSON.parse(await readText(dataRoot, path.join(check, 'checks.json')))
  }, repair: async (file, reason) => {
    signal.throwIfAborted()
    record.progress = { stage: 'learning', message: '正在根据独立核对结果修正一次 Skill 脚本' }
    await learn({
      record, cwd, scratchDirectory, signal, label: 'Skill 脚本修正',
      onStarted: session => { record.script_repair_session = session; return save() },
      prompt: [
        `你是 Skill 学习 Agent。仅修正 ${file} 中 build(params) 的实现，保留原接口说明、参数和两页正文。`,
        `只读该脚本和 ${path.join(scratchDirectory, manifest)} 指向的冻结资料，核对编码器、参数顺序和分隔符。不要查看验证样本或其他会话，不运行代码、不联网、不接触设备。依据不足则保留原稿。`,
        '独立验证反馈：' + reason,
      ].join('\n'),
    })
    signal.throwIfAborted()
  } })
  signal.throwIfAborted()
  return { folder, pages, script }
}

// Only the exact pair read before verification is eligible for later reuse.
// Publish together; never replace a user's project or personal files.
export async function publishLiveSkills(dataRoot, verifyId, { folder, pages, script }) {
  const stage = path.join('.pangea', 'live-verification', verifyId, 'validated')
  for (const name of names) await saveText(dataRoot, path.join(stage, page(name)), pages[name])
  if (script) {
    await saveText(dataRoot, path.join(stage, scripts, script.name), script.source)
    await saveText(dataRoot, path.join(stage, scripts, 'verified.sha256'), script.digest)
  }
  const target = path.join(dataRoot, folder)
  await mkdir(path.dirname(target), { recursive: true })
  await rename(path.join(dataRoot, stage), target)
}
