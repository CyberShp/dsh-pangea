import { existsSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import {
  defaultKnowledgePackDir,
  inspectGitRepoStatus,
  loadPangeaVerify,
  readVerifySettings,
  resolveVerifyLayerConflict,
  saveVerifySettings,
  syncOfficialKnowledgePack,
} from '../../dsh-pangea-companion/src/pangea-verify-bridge.js'

const HEADER_KEY_MAP = new Map([
  ['id', 'id'],
  ['card_id', 'id'],
  ['编号', 'id'],
  ['手段id', 'id'],
  ['手段编号', 'id'],
  ['能力id', 'id'],
  ['title', 'title'],
  ['name', 'title'],
  ['名称', 'title'],
  ['标题', 'title'],
  ['手段名称', 'title'],
  ['测试手段', 'title'],
  ['domain', 'domain'],
  ['category', 'domain'],
  ['领域', 'domain'],
  ['分类', 'domain'],
  ['所属领域', 'domain'],
  ['intent', 'intent'],
  ['scenario', 'intent'],
  ['适用场景', 'intent'],
  ['触发场景', 'intent'],
  ['测试意图', 'intent'],
  ['用途', 'intent'],
  ['source_modules', 'source_modules'],
  ['modules', 'source_modules'],
  ['关联模块', 'source_modules'],
  ['源码模块', 'source_modules'],
  ['适用模块', 'source_modules'],
  ['required_roles', 'required_roles'],
  ['roles', 'required_roles'],
  ['角色', 'required_roles'],
  ['节点角色', 'required_roles'],
  ['执行节点', 'required_roles'],
  ['side_effect', 'side_effect'],
  ['type', 'side_effect'],
  ['副作用', 'side_effect'],
  ['变更类型', 'side_effect'],
  ['类型', 'side_effect'],
  ['parameters', 'parameters'],
  ['params', 'parameters'],
  ['参数', 'parameters'],
  ['参数插槽', 'parameters'],
  ['precheck', 'precheck'],
  ['前置检查', 'precheck'],
  ['前置探活', 'precheck'],
  ['前置条件', 'precheck'],
  ['execute', 'execute'],
  ['action', 'execute'],
  ['cli', 'execute'],
  ['cmd', 'execute'],
  ['command', 'execute'],
  ['执行动作', 'execute'],
  ['注入动作', 'execute'],
  ['操作步骤', 'execute'],
  ['执行命令', 'execute'],
  ['操作命令', 'execute'],
  ['命令字', 'execute'],
  ['命令', 'execute'],
  ['命令行', 'execute'],
  ['命令格式', 'execute'],
  ['语法', 'execute'],
  ['用法', 'execute'],
  ['verify_effect', 'verify_effect'],
  ['verify', 'verify_effect'],
  ['效果验证', 'verify_effect'],
  ['预期观测', 'verify_effect'],
  ['观测判据', 'verify_effect'],
  ['cleanup', 'cleanup'],
  ['恢复清理', 'cleanup'],
  ['清理恢复', 'cleanup'],
  ['清理动作', 'cleanup'],
  ['对偶恢复', 'cleanup'],
  ['notes', 'notes'],
  ['备注', 'notes'],
  ['说明', 'notes'],
  ['version_match', 'version_match'],
  ['适用版本', 'version_match'],
  ['topology_tags', 'topology_tags'],
  ['topology', 'topology_tags'],
  ['tags', 'topology_tags'],
  ['适用组网', 'topology_tags'],
  ['组网标签', 'topology_tags'],
  ['组网类型', 'topology_tags'],
  ['适用环境', 'topology_tags'],
  ['环境标签', 'topology_tags'],
  ['environment_scope', 'environment_scope'],
  ['scope', 'environment_scope'],
  ['环境前提', 'environment_scope'],
  ['适用前提', 'environment_scope'],
  ['组网说明', 'environment_scope'],
])

function normalizeKeyLabel(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s*`（）()【】[\]]+/g, '')
}

function splitListValue(raw, { splitSemicolon = false } = {}) {
  if (Array.isArray(raw)) return raw.map(v => (typeof v === 'string' ? v.trim() : v)).filter(Boolean)
  if (typeof raw !== 'string') return []
  const normalized = raw.replace(/<br\s*\/?>/gi, '\n').trim()
  if (!normalized || normalized === '-' || normalized === '—' || normalized === '无') return []
  const pattern = splitSemicolon ? /(?:\r?\n|；|;\s+)/ : /(?:\r?\n|,|，|、)/
  return normalized.split(pattern).map(item => item.trim()).filter(Boolean)
}

function normalizeSideEffect(raw, hasCleanup) {
  const text = String(raw ?? '').trim().toLowerCase()
  if (text === 'readonly' || text === 'read-only' || text === '只读' || text === '巡检' || text === '只读巡检') {
    return 'readonly'
  }
  if (text === 'mutating' || text === '破坏性' || text === '变更' || text === '故障注入' || text === '有副作用') {
    return 'mutating'
  }
  return hasCleanup ? 'mutating' : 'mutating'
}

function finalizeParsedCard(draft) {
  const precheck = Array.isArray(draft.precheck) ? draft.precheck : splitListValue(draft.precheck, { splitSemicolon: true })
  const execute = Array.isArray(draft.execute) ? draft.execute : splitListValue(draft.execute, { splitSemicolon: true })
  const verifyEffect = Array.isArray(draft.verify_effect) ? draft.verify_effect : splitListValue(draft.verify_effect, { splitSemicolon: true })
  const cleanup = Array.isArray(draft.cleanup) ? draft.cleanup : splitListValue(draft.cleanup, { splitSemicolon: true })
  const roles = Array.isArray(draft.required_roles)
    ? draft.required_roles
    : splitListValue(draft.required_roles)
  const modules = Array.isArray(draft.source_modules)
    ? draft.source_modules
    : splitListValue(draft.source_modules)
  const parameters = Array.isArray(draft.parameters)
    ? draft.parameters
    : splitListValue(draft.parameters)
  const topologyTags = Array.isArray(draft.topology_tags)
    ? draft.topology_tags
    : splitListValue(draft.topology_tags)
  return {
    ...draft,
    id: String(draft.id ?? '').trim(),
    title: String(draft.title ?? '').trim(),
    domain: String(draft.domain ?? 'general').trim() || 'general',
    intent: String(draft.intent ?? '').trim(),
    required_roles: roles.length ? roles : ['host'],
    source_modules: modules,
    parameters,
    ...(topologyTags.length ? { topology_tags: topologyTags } : {}),
    ...(draft.environment_scope ? { environment_scope: String(draft.environment_scope).trim() } : {}),
    side_effect: draft.side_effect === 'readonly' || draft.side_effect === 'mutating'
      ? draft.side_effect
      : normalizeSideEffect(draft.side_effect, cleanup.length > 0),
    precheck,
    execute,
    verify_effect: verifyEffect,
    cleanup,
    ...(draft.notes ? { notes: String(draft.notes).trim() } : {}),
    ...(draft.version_match ? { version_match: String(draft.version_match).trim() } : {}),
  }
}

function parseMarkdownTableCards(lines) {
  const tableLines = lines
    .map(line => line.trim())
    .filter(line => line.startsWith('|') && line.endsWith('|'))
  if (tableLines.length < 3) return []
  const splitCells = row => row.slice(1, -1).split('|').map(cell => cell.trim())
  const headerCells = splitCells(tableLines[0])
  const mappedColumns = headerCells.map(cell => HEADER_KEY_MAP.get(normalizeKeyLabel(cell)) || '')
  if (!mappedColumns.includes('id') || !mappedColumns.includes('title')) return []
  const cards = []
  for (let i = 1; i < tableLines.length; i += 1) {
    const cells = splitCells(tableLines[i])
    if (cells.every(cell => /^:?-{2,}:?$/.test(cell) || !cell)) continue
    const raw = {}
    mappedColumns.forEach((field, idx) => {
      if (!field || idx >= cells.length) return
      raw[field] = cells[idx]
    })
    if (!raw.id && !raw.title) continue
    cards.push(finalizeParsedCard(raw))
  }
  return cards
}

function parseHeadingLine(headingText) {
  const clean = headingText.trim()
  // Match: `net.port.flap · 标题` or `net.port.flap: 标题` or `标题 (net.port.flap)` or `标题（net.port.flap）`
  const paren = clean.match(/^(.+?)\s*[（(]([a-z0-9][a-z0-9._-]*)[)）]$/)
  if (paren) return { id: paren[2].trim(), title: paren[1].trim() }
  const prefix = clean.match(/^([a-z0-9][a-z0-9._-]*)\s*(?:[·:：—-]+|\s+)\s*(.+)$/)
  if (prefix) return { id: prefix[1].trim(), title: prefix[2].trim() }
  return null
}

function parseMarkdownSectionCards(lines) {
  const sections = []
  let current = null
  let activeSlot = ''
  for (const rawLine of lines) {
    const line = rawLine.trim()
    const heading = line.match(/^#{2,4}\s+(.+)$/)
    if (heading) {
      const parsedHead = parseHeadingLine(heading[1])
      if (parsedHead) {
        if (current) sections.push(finalizeParsedCard(current))
        current = { ...parsedHead }
        activeSlot = ''
        continue
      }
    }
    if (!current || !line) continue
    const kv = line.match(/^(?:[-*+]\s+)?([^:：]{1,24})[:：]\s*(.*)$/)
    if (kv) {
      const mapped = HEADER_KEY_MAP.get(normalizeKeyLabel(kv[1]))
      if (mapped) {
        const val = kv[2].trim()
        const isStepSlot = ['precheck', 'execute', 'verify_effect', 'cleanup'].includes(mapped)
        if (isStepSlot) {
          activeSlot = mapped
          current[mapped] = val ? splitListValue(val, { splitSemicolon: true }) : []
        } else {
          activeSlot = ''
          current[mapped] = val
        }
        continue
      }
    }
    const subItem = line.match(/^(?:[-*+]|\d+[.)、])\s+(.+)$/)
    if (subItem && activeSlot) {
      current[activeSlot] = [...(current[activeSlot] ?? []), subItem[1].trim()]
    }
  }
  if (current) sections.push(finalizeParsedCard(current))
  return sections
}

export function parseCapabilityManifest(rawText) {
  const text = typeof rawText === 'string' ? rawText.trim() : ''
  if (!text) throw new Error('请输入或粘贴至少一条测试/故障手段定义（支持 JSON 或 Markdown 清单）')

  // Strip optional outer ```json / ```markdown code fence
  const unfenced = text.replace(/^```(?:json|md|markdown)?\s*\r?\n([\s\S]*?)\r?\n```$/i, '$1').trim()
  if (unfenced.startsWith('{') || unfenced.startsWith('[')) {
    let parsed
    try {
      parsed = JSON.parse(unfenced)
    } catch (error) {
      throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`)
    }
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.cards)
        ? parsed.cards
        : Array.isArray(parsed?.items)
          ? parsed.items
          : [parsed]
    if (!rawList.length) throw new Error('JSON 清单中没有可导入的能力卡条目')
    return rawList.map(item => finalizeParsedCard(item))
  }

  const lines = unfenced.split(/\r?\n/)
  const tableCards = parseMarkdownTableCards(lines)
  if (tableCards.length) return tableCards

  const tsvCards = parseTsvTableCards(lines)
  if (tsvCards.length) return tsvCards

  const sectionCards = parseMarkdownSectionCards(lines)
  if (sectionCards.length) return sectionCards

  throw new Error(
    '未能从文本识别出能力卡。请使用 JSON 数组，或使用 Markdown 二级标题（如 `## net.port.link_flap: 业务网口闪断`）及键值列表，或包含 `ID | 手段名称 | ...` 表头的 Markdown/Excel 粘贴表格。',
  )
}

function parseTsvTableCards(lines) {
  const nonEmpty = lines.filter(line => line.trim())
  if (nonEmpty.length < 2 || !nonEmpty[0].includes('\t')) return []
  const headerCells = nonEmpty[0].split('\t').map(cell => cell.trim())
  const mappedColumns = headerCells.map(cell => HEADER_KEY_MAP.get(normalizeKeyLabel(cell)) || '')
  if (!mappedColumns.includes('id') || !mappedColumns.includes('title')) return []
  const cards = []
  for (let i = 1; i < nonEmpty.length; i += 1) {
    const cells = nonEmpty[i].split('\t').map(cell => cell.trim())
    const raw = {}
    mappedColumns.forEach((field, idx) => {
      if (!field || idx >= cells.length) return
      raw[field] = cells[idx]
    })
    if (!raw.id && !raw.title) continue
    cards.push(finalizeParsedCard(raw))
  }
  return cards
}

const REFERENCE_HEADER_MAP = new Map([
  ['场景', 'scenario'],
  ['测试场景', 'scenario'],
  ['适用场景', 'scenario'],
  ['操作项', 'scenario'],
  ['操作名称', 'scenario'],
  ['操作', 'scenario'],
  ['名称', 'scenario'],
  ['标题', 'scenario'],
  ['功能', 'scenario'],
  ['功能说明', 'scenario'],
  ['所属模块', 'scenario'],
  ['模块', 'scenario'],
  ['子模块', 'scenario'],
  ['大类', 'scenario'],
  ['分类', 'scenario'],
  ['步骤说明', 'scenario'],
  ['scenario', 'scenario'],
  ['title', 'scenario'],
  ['name', 'scenario'],
  ['operation', 'scenario'],
  ['module', 'scenario'],
  ['category', 'scenario'],
  ['命令', 'command'],
  ['命令字', 'command'],
  ['主命令', 'command'],
  ['子命令', 'command'],
  ['操作命令', 'command'],
  ['执行命令', 'command'],
  ['诊断命令', 'command'],
  ['查询命令', 'command'],
  ['注入命令', 'command'],
  ['控制命令', 'command'],
  ['命令模板', 'command'],
  ['命令格式', 'command'],
  ['命令行', 'command'],
  ['语法', 'command'],
  ['用法', 'command'],
  ['cli', 'command'],
  ['command', 'command'],
  ['cmd', 'command'],
  ['syntax', 'command'],
  ['usage', 'command'],
  ['execute', 'command'],
  ['节点', 'target_hint'],
  ['执行节点', 'target_hint'],
  ['执行端', 'target_hint'],
  ['目标端', 'target_hint'],
  ['节点角色', 'target_hint'],
  ['位置', 'target_hint'],
  ['目标节点', 'target_hint'],
  ['target', 'target_hint'],
  ['role', 'target_hint'],
  ['node', 'target_hint'],
  ['前置条件', 'precondition'],
  ['前置检查', 'precondition'],
  ['适用前提', 'precondition'],
  ['前提', 'precondition'],
  ['precondition', 'precondition'],
  ['precheck', 'precondition'],
  ['预期', 'expected'],
  ['预期结果', 'expected'],
  ['预期输出', 'expected'],
  ['预期回显', 'expected'],
  ['回显', 'expected'],
  ['回显关键字', 'expected'],
  ['验证方式', 'expected'],
  ['expected', 'expected'],
  ['verify', 'expected'],
  ['清理', 'cleanup'],
  ['清理命令', 'cleanup'],
  ['恢复命令', 'cleanup'],
  ['恢复动作', 'cleanup'],
  ['回退命令', 'cleanup'],
  ['清理恢复', 'cleanup'],
  ['cleanup', 'cleanup'],
  ['适用组网', 'topology_tags'],
  ['组网', 'topology_tags'],
  ['组网标签', 'topology_tags'],
  ['适用环境', 'topology_tags'],
  ['环境类型', 'topology_tags'],
  ['topology', 'topology_tags'],
  ['topology_tags', 'topology_tags'],
  ['tags', 'topology_tags'],
  ['备注', 'notes'],
  ['说明', 'notes'],
  ['注意事项', 'notes'],
  ['notes', 'notes'],
  ['remark', 'notes'],
])

const CMD_DOC_EXT_RE = /\.(?:xlsx|xls|csv|tsv|md|markdown|txt|log|sh|bash)$/i

function slugifyRefId(input) {
  const base = String(input ?? '')
    .replace(CMD_DOC_EXT_RE, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  if (base && /^[a-z0-9]/.test(base)) return base
  return `ref-${Date.now().toString(36)}`
}

function mapSpreadsheetRowToReferenceEntry(row) {
  const mapped = {
    row_index: row.row_index,
    sheet: row.sheet || 'Sheet1',
    scenario: '',
    command: '',
    target_hint: '',
    precondition: '',
    expected: '',
    cleanup: '',
    topology_tags: [],
    notes: '',
    extra: {},
  }
  for (const [header, val] of Object.entries(row.values || {})) {
    const cleanVal = String(val ?? '').trim()
    if (!cleanVal) continue
    const key = REFERENCE_HEADER_MAP.get(normalizeKeyLabel(header))
    if (!key) {
      mapped.extra[header] = cleanVal
      continue
    }
    if (key === 'topology_tags') {
      mapped.topology_tags = [...new Set([...mapped.topology_tags, ...splitListValue(cleanVal)])]
    } else if (key === 'scenario' && mapped.scenario) {
      if (!mapped.scenario.includes(cleanVal)) mapped.scenario = `${mapped.scenario} · ${cleanVal}`
    } else if (key === 'command' && mapped.command) {
      const sep = !/\s/.test(mapped.command) ? ' ' : '\n'
      mapped.command = `${mapped.command}${sep}${cleanVal}`
    } else if (mapped[key]) {
      mapped[key] = `${mapped[key]}\n${cleanVal}`
    } else {
      mapped[key] = cleanVal
    }
  }
  return mapped
}

function mapSpreadsheetRowToCard(row, { defaultTopologyTags = [], defaultEnvironmentScope = '' } = {}) {
  const raw = {}
  for (const [header, val] of Object.entries(row.values || {})) {
    const cleanVal = String(val ?? '').trim()
    if (!cleanVal) continue
    const key = HEADER_KEY_MAP.get(normalizeKeyLabel(header))
    if (!key) continue
    raw[key] = raw[key] ? `${raw[key]}\n${cleanVal}` : cleanVal
  }
  const mergedTags = [...new Set([...defaultTopologyTags, ...splitListValue(raw.topology_tags)])]
  if (mergedTags.length) raw.topology_tags = mergedTags
  if (!raw.environment_scope && defaultEnvironmentScope) raw.environment_scope = defaultEnvironmentScope
  return finalizeParsedCard(raw)
}

async function openPack(dataRoot, { moduleRoot = '' } = {}) {
  const settings = await readVerifySettings(dataRoot)
  const packDir = settings.knowledge_pack_dir || defaultKnowledgePackDir(dataRoot)
  const officialPackDir = settings.official_knowledge_pack_dir || ''
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.KnowledgePack) {
    return { available: false, settings, packDir, officialPackDir, custom: Boolean(settings.custom), pack: null, mod: null }
  }
  return {
    available: true,
    settings,
    packDir,
    officialPackDir,
    custom: Boolean(settings.custom),
    pack: new loaded.mod.KnowledgePack(packDir),
    mod: loaded.mod,
  }
}

export async function listTestCapabilities(dataRoot, { moduleRoot = '' } = {}) {
  const { available, settings, packDir, officialPackDir, custom, pack, mod } = await openPack(dataRoot, { moduleRoot })
  const emptyCounts = { total: 0, formal: 0, verified: 0, attested: 0, draft: 0, official: 0, local: 0, references: 0 }
  const hasLocal = Boolean(packDir && existsSync(packDir))
  const hasOfficial = Boolean(officialPackDir && existsSync(officialPackDir))
  const officialGit = hasOfficial ? await inspectGitRepoStatus(officialPackDir) : null
  const officialMeta = {
    official_mounted: hasOfficial,
    official_git_url: settings.official_git_url || officialGit?.remote_url || '',
    official_git_branch: settings.official_git_branch || officialGit?.branch || '',
    official_git: officialGit,
  }
  if (!available || !pack || (!hasLocal && !hasOfficial)) {
    return {
      available,
      pack_dir: packDir,
      official_pack_dir: officialPackDir,
      ...officialMeta,
      custom_pack: custom,
      items: [],
      command_references: [],
      conflicts: [],
      counts: emptyCounts,
    }
  }

  let items = []
  let commandReferences = []
  let conflicts = []
  let updatedAt = null

  if (hasOfficial && typeof mod?.mergeKnowledgeLayers === 'function') {
    const merged = await mod.mergeKnowledgeLayers({
      officialDir: officialPackDir,
      localDir: hasLocal ? packDir : '',
      includeDrafts: true,
    })
    items = merged.cards || []
    conflicts = merged.conflicts || []
    commandReferences = (merged.references || []).map(ref => ({
      id: ref.id,
      title: ref.title || ref.id,
      status: 'reference',
      layer: ref.layer,
      source_filename: ref.source_filename || '',
      ...(Array.isArray(ref.topology_tags) && ref.topology_tags.length ? { topology_tags: ref.topology_tags } : {}),
      ...(ref.environment_scope ? { environment_scope: ref.environment_scope } : {}),
      sheets: Array.isArray(ref.sheets) ? ref.sheets : [],
      entry_count: Number.isInteger(ref.entry_count) ? ref.entry_count : (Array.isArray(ref.entries) ? ref.entries.length : 0),
      ...(ref.updated_at ? { updated_at: ref.updated_at } : {}),
    }))
  } else {
    const catalog = await pack.readCatalog({ includeDrafts: true })
    items = Array.isArray(catalog?.cards) ? catalog.cards : []
    commandReferences = Array.isArray(catalog?.references) ? catalog.references : []
    updatedAt = catalog?.updated_at ?? null
  }

  const verified = items.filter(c => c.status === 'verified').length
  const attested = items.filter(c => c.status === 'human_attested').length
  const draft = items.filter(c => c.status === 'draft').length
  const officialCount = items.filter(c => c.layer === 'official').length
  const localCount = items.filter(c => c.layer !== 'official').length
  return {
    available: true,
    pack_dir: packDir,
    official_pack_dir: officialPackDir,
    ...officialMeta,
    custom_pack: custom,
    updated_at: updatedAt,
    items,
    command_references: commandReferences,
    conflicts,
    counts: {
      total: items.length,
      formal: verified + attested,
      verified,
      attested,
      draft,
      official: officialCount,
      local: localCount,
      references: commandReferences.length,
    },
  }
}

export async function getTestCapabilityDetail(dataRoot, capabilityId, { moduleRoot = '' } = {}) {
  const id = typeof capabilityId === 'string' ? capabilityId.trim() : ''
  if (!id) throw new Error('缺少 capability_id')
  const { available, packDir, officialPackDir, pack, mod } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  let card = null
  let layer = 'local'
  if (officialPackDir && existsSync(officialPackDir) && typeof mod?.mergeKnowledgeLayers === 'function') {
    const merged = await mod.mergeKnowledgeLayers({
      officialDir: officialPackDir,
      localDir: packDir && existsSync(packDir) ? packDir : '',
      includeDrafts: true,
    })
    const matched = (merged.cards || []).find(item => item.id === id)
    if (matched) {
      card = matched
      layer = matched.layer || 'local'
    }
  } else {
    card = await pack.getCard(id, { allowDraft: true })
  }
  if (!card) throw new Error(`未找到测试/故障能力卡：${id}`)
  const feedbackCount = await pack.countFeedback(id).catch(() => 0)
  return {
    pack_dir: packDir,
    capability: {
      ...card,
      layer,
      mismatch_count: feedbackCount,
    },
  }
}

export async function getCommandReferenceDetail(dataRoot, refId, { moduleRoot = '' } = {}) {
  const id = typeof refId === 'string' ? refId.trim() : ''
  if (!id) throw new Error('缺少 reference_id')
  const { available, packDir, officialPackDir, pack, mod } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  let reference = await pack.getCommandReference(id)
  let layer = 'local'
  if (!reference && officialPackDir && existsSync(officialPackDir) && mod?.KnowledgePack) {
    const offPack = new mod.KnowledgePack(officialPackDir)
    reference = await offPack.getCommandReference(id)
    if (reference) layer = 'official'
  }
  if (!reference) throw new Error(`未找到操作命令参考表：${id}`)
  return { pack_dir: packDir, reference: { ...reference, layer } }
}

export async function deleteCommandReference(dataRoot, { referenceId } = {}, { moduleRoot = '' } = {}) {
  const id = typeof referenceId === 'string' ? referenceId.trim() : ''
  if (!id) throw new Error('缺少 reference_id')
  const { available, officialPackDir, pack, mod } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  const res = await pack.deleteCommandReference(id)
  if (!res.deleted) {
    if (officialPackDir && existsSync(officialPackDir) && mod?.KnowledgePack) {
      const offRef = await new mod.KnowledgePack(officialPackDir).getCommandReference(id)
      if (offRef) {
        throw new Error('官方只读层的操作命令参考表不可在本地删除，请在官方 Git 仓库维护')
      }
    }
    throw new Error(`未找到操作命令参考表：${id}`)
  }
  return { deleted_reference_id: id }
}

export async function configureOfficialKnowledgePack(
  dataRoot,
  { officialGitUrl, officialGitBranch, officialPackDir, localPackDir, sync = false } = {},
) {
  const patch = {}
  if (officialGitUrl !== undefined) patch.official_git_url = officialGitUrl
  if (officialGitBranch !== undefined) patch.official_git_branch = officialGitBranch
  if (officialPackDir !== undefined) patch.official_knowledge_pack_dir = officialPackDir
  if (localPackDir !== undefined) patch.knowledge_pack_dir = localPackDir

  const saved = await saveVerifySettings(dataRoot, patch)
  if (sync !== true) {
    return {
      ok: true,
      action: 'saved',
      dir: saved.official_knowledge_pack_dir,
      message: '已保存官方知识包配置',
    }
  }

  return syncOfficialKnowledgePack(dataRoot, {
    gitUrl: officialGitUrl,
    branch: officialGitBranch,
    officialDir: officialPackDir,
  })
}

export async function resolveCapabilityConflict(
  dataRoot,
  { capabilityId, choice } = {},
  { moduleRoot = '' } = {},
) {
  return resolveVerifyLayerConflict({
    dataRoot,
    cardId: capabilityId,
    choice,
    moduleRoot,
  })
}

export async function importCommandReferenceSpreadsheet(
  dataRoot,
  {
    fileName = '',
    fileBase64 = '',
    rawText = '',
    title = '',
    id = '',
    topologyTags = [],
    environmentScope = '',
    notes = '',
    sanitizeIps = false,
  } = {},
  { moduleRoot = '' } = {},
) {
  const { available, pack, mod } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack || !mod?.parseSpreadsheetInput) {
    throw new Error('当前环境未加载支持表格解析的 pangea-verify 知识包引擎')
  }
  const buffer = fileBase64 ? Buffer.from(String(fileBase64), 'base64') : null
  const parsed = mod.parseSpreadsheetInput({ buffer, filename: fileName, text: rawText })
  const entries = parsed.sheets.flatMap(sheet => sheet.rows.map(mapSpreadsheetRowToReferenceEntry))
  const resolvedTitle = String(title || '').trim()
    || String(fileName || '').replace(CMD_DOC_EXT_RE, '').trim()
    || '操作命令参考表'
  const resolvedId = String(id || '').trim() || slugifyRefId(fileName || resolvedTitle)
  const normalizedTags = Array.isArray(topologyTags) ? topologyTags : splitListValue(topologyTags)
  const saved = await pack.saveCommandReference({
    id: resolvedId,
    title: resolvedTitle,
    source_filename: String(fileName || '').trim(),
    topology_tags: normalizedTags,
    environment_scope: String(environmentScope || '').trim(),
    sheets: parsed.sheets.map(s => s.name),
    entries,
    notes: String(notes || '').trim(),
  }, { sanitizeIps: sanitizeIps === true })
  return {
    format: parsed.format,
    reference: saved,
  }
}

export async function importCapabilitiesFromSpreadsheet(
  dataRoot,
  {
    fileName = '',
    fileBase64 = '',
    rawText = '',
    topologyTags = [],
    environmentScope = '',
    attest = false,
    attestedBy = '',
    reason = '',
    firmwareHint = '',
  } = {},
  { moduleRoot = '' } = {},
) {
  const { available, pack, mod } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack || !mod?.parseSpreadsheetInput) {
    throw new Error('当前环境未加载支持表格解析的 pangea-verify 知识包引擎')
  }
  const buffer = fileBase64 ? Buffer.from(String(fileBase64), 'base64') : null
  const parsed = mod.parseSpreadsheetInput({ buffer, filename: fileName, text: rawText })
  const defaultTags = Array.isArray(topologyTags) ? topologyTags : splitListValue(topologyTags)
  const defaultScope = String(environmentScope || '').trim()
  const cards = parsed.sheets.flatMap(sheet =>
    sheet.rows.map(row => mapSpreadsheetRowToCard(row, {
      defaultTopologyTags: defaultTags,
      defaultEnvironmentScope: defaultScope,
    })),
  ).filter(card => card.id || card.title || card.execute.length > 0)
  if (!cards.length) {
    throw new Error('未能从表格识别出结构化能力卡行（请确认表头包含 ID、名称、执行动作等列，或改用「操作命令参考表」模式导入自由格式 Excel）')
  }
  return importTestCapabilitiesBatch(
    dataRoot,
    { cards, attest, attestedBy, reason, firmwareHint },
    { moduleRoot },
  )
}

export async function saveTestCapability(
  dataRoot,
  { card, attest = false, attestedBy = '', reason = '', firmwareHint = '' } = {},
  { moduleRoot = '' } = {},
) {
  const { available, pack } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  const normalized = finalizeParsedCard(card ?? {})
  const draft = await pack.saveDraft(normalized)
  if (!attest) return draft
  return pack.attestCard({
    cardId: draft.id,
    attestedBy,
    reason,
    firmwareHint,
    expectedRevision: draft.revision,
    expectedContentSha256: draft.content_sha256,
  })
}

export async function importTestCapabilitiesBatch(
  dataRoot,
  { manifestText = '', cards = null, attest = false, attestedBy = '', reason = '', firmwareHint = '' } = {},
  { moduleRoot = '' } = {},
) {
  const { available, pack } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  const parsedList = Array.isArray(cards) && cards.length
    ? cards.map(item => finalizeParsedCard(item))
    : parseCapabilityManifest(manifestText)
  if (parsedList.length > 100) {
    throw new Error('单次批量导入最多支持 100 条能力卡')
  }
  if (attest && (!String(attestedBy ?? '').trim() || !String(reason ?? '').trim())) {
    throw new Error('勾选直接人工签字背书入库时，必须填写背书人（attested_by）与背书依据（reason）')
  }

  const saved = []
  const errors = []
  for (let idx = 0; idx < parsedList.length; idx += 1) {
    const item = parsedList[idx]
    const label = item.id || item.title || `第 ${idx + 1} 条`
    try {
      const draft = await pack.saveDraft(item)
      const finalCard = attest
        ? await pack.attestCard({
            cardId: draft.id,
            attestedBy,
            reason,
            firmwareHint,
            expectedRevision: draft.revision,
            expectedContentSha256: draft.content_sha256,
          })
        : draft
      saved.push({ id: finalCard.id, title: finalCard.title, status: finalCard.status, revision: finalCard.revision })
    } catch (error) {
      errors.push({ label, error: error instanceof Error ? error.message : String(error) })
    }
  }

  if (saved.length === 0 && errors.length > 0) {
    throw new Error(errors.map(e => `${e.label}：${e.error}`).join('；'))
  }
  return {
    saved_count: saved.length,
    failed_count: errors.length,
    saved,
    errors,
  }
}

export async function attestTestCapability(
  dataRoot,
  { capabilityId, attestedBy, reason, firmwareHint = '' } = {},
  { moduleRoot = '' } = {},
) {
  const { available, pack } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  return pack.attestCard({
    cardId: capabilityId,
    attestedBy,
    reason,
    firmwareHint,
  })
}

export async function deleteTestCapabilityDraft(
  dataRoot,
  { capabilityId } = {},
  { moduleRoot = '' } = {},
) {
  const id = typeof capabilityId === 'string' ? capabilityId.trim() : ''
  if (!id) throw new Error('缺少 capability_id')
  const { available, pack } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  const draftPath = pack.cardPath('drafts', id)
  try {
    await unlink(draftPath)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`未找到待删除草稿：${id}`)
    throw error
  }
  await pack.rebuildCatalog()
  return { deleted_id: id }
}
