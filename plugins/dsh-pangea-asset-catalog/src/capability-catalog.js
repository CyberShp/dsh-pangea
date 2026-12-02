import { existsSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import {
  defaultKnowledgePackDir,
  loadPangeaVerify,
  readVerifySettings,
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
  ['执行动作', 'execute'],
  ['注入动作', 'execute'],
  ['操作步骤', 'execute'],
  ['执行命令', 'execute'],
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
  return {
    ...draft,
    id: String(draft.id ?? '').trim(),
    title: String(draft.title ?? '').trim(),
    domain: String(draft.domain ?? 'general').trim() || 'general',
    intent: String(draft.intent ?? '').trim(),
    required_roles: roles.length ? roles : ['host'],
    source_modules: modules,
    parameters,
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

  const sectionCards = parseMarkdownSectionCards(lines)
  if (sectionCards.length) return sectionCards

  throw new Error(
    '未能从文本识别出能力卡。请使用 JSON 数组，或使用 Markdown 二级标题（如 `## net.port.link_flap: 业务网口闪断`）及键值列表，或包含 `ID | 手段名称 | ...` 表头的 Markdown 表格。',
  )
}

async function openPack(dataRoot, { moduleRoot = '' } = {}) {
  const settings = await readVerifySettings(dataRoot)
  const packDir = settings.knowledge_pack_dir || defaultKnowledgePackDir(dataRoot)
  const loaded = await loadPangeaVerify({ moduleRoot })
  if (!loaded?.mod?.KnowledgePack) {
    return { available: false, packDir, custom: Boolean(settings.custom), pack: null }
  }
  return {
    available: true,
    packDir,
    custom: Boolean(settings.custom),
    pack: new loaded.mod.KnowledgePack(packDir),
  }
}

export async function listTestCapabilities(dataRoot, { moduleRoot = '' } = {}) {
  const { available, packDir, custom, pack } = await openPack(dataRoot, { moduleRoot })
  const emptyCounts = { total: 0, formal: 0, verified: 0, attested: 0, draft: 0 }
  if (!available || !pack || !packDir || !existsSync(packDir)) {
    return {
      available,
      pack_dir: packDir,
      custom_pack: custom,
      items: [],
      counts: emptyCounts,
    }
  }
  const catalog = await pack.readCatalog({ includeDrafts: true })
  const items = Array.isArray(catalog?.cards) ? catalog.cards : []
  const verified = items.filter(c => c.status === 'verified').length
  const attested = items.filter(c => c.status === 'human_attested').length
  const draft = items.filter(c => c.status === 'draft').length
  return {
    available: true,
    pack_dir: packDir,
    custom_pack: custom,
    updated_at: catalog?.updated_at ?? null,
    items,
    counts: {
      total: items.length,
      formal: verified + attested,
      verified,
      attested,
      draft,
    },
  }
}

export async function getTestCapabilityDetail(dataRoot, capabilityId, { moduleRoot = '' } = {}) {
  const id = typeof capabilityId === 'string' ? capabilityId.trim() : ''
  if (!id) throw new Error('缺少 capability_id')
  const { available, packDir, pack } = await openPack(dataRoot, { moduleRoot })
  if (!available || !pack) throw new Error('当前环境未加载 pangea-verify 知识包引擎')
  const card = await pack.getCard(id, { allowDraft: true })
  if (!card) throw new Error(`未找到测试/故障能力卡：${id}`)
  const feedbackCount = await pack.countFeedback(id)
  return {
    pack_dir: packDir,
    capability: {
      ...card,
      mismatch_count: feedbackCount,
    },
  }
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
