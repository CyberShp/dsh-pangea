import { createHash } from 'node:crypto'
import { lstat, open, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { readText, saveText } from './live-skill-context.js'

// Sample only the listed files. The learner can search the frozen source
// tree for implementations without the host walking or loading that tree.
async function hasText(file) {
  const handle = await open(file, 'r')
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096))
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead), {
      stream: bytesRead === buffer.length,
    })
    return Boolean(text.trim()) && !/[\x00-\x08\x0e-\x1f]|^%PDF-|^version https:\/\/git-lfs\.github\.com\/spec\//.test(text)
  } finally {
    await handle.close()
  }
}

export function liveSkillMaterials(options) {
  return selectFrozenMaterials(options, file => hasText(file).catch(() => false))
}

async function selectFrozenMaterials({ dataRoot, runId, toolReferenceFiles = [] }, accept) {
  if (!dataRoot || typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId)) return null
  const root = await realpath(dataRoot).catch(() => null)
  if (!root) return null
  const inputs = path.resolve(dataRoot, 'runs', runId, 'inputs')
  const source = path.join(inputs, 'source')
  const assets = path.join(inputs, 'assets')

  // Compare against the resolved project root, including all intermediate
  // directories. A link into a different Run is not part of this snapshot.
  async function frozen(file, directory = false) {
    try {
      const expected = path.join(root, path.relative(dataRoot, file))
      if (path.relative(expected, await realpath(file))) return false
      const stat = await lstat(file)
      return directory ? stat.isDirectory() : stat.isFile()
    } catch { return false }
  }

  const sourceRoot = await frozen(source, true) ? source : ''
  const files = new Set()
  async function add(file) {
    if (files.has(file)) return true
    if (!await frozen(file) || !await accept(file)) return false
    files.add(file)
    return true
  }
  const fromRun = row => (!row?.source_run_id || row.source_run_id === runId) && (!row?.run_id || row.run_id === runId)
  for (const row of sourceRoot && Array.isArray(toolReferenceFiles) ? toolReferenceFiles : []) {
    if (!fromRun(row)) continue
    const repo = row?.repo_id
    const rel = row?.relative_path
    if (!repo || typeof repo !== 'string' || /[\\/:]|^\.{1,2}$/.test(repo)) continue
    if (!rel || typeof rel !== 'string' || /:|^[\\/]/.test(rel) || rel.split(/[\\/]/).includes('..')) continue
    const file = path.join(source, repo, rel.replaceAll('\\', '/'))
    if (row.frozen_path && (typeof row.frozen_path !== 'string' || path.relative(row.frozen_path, file))) continue
    await add(file)
  }

  // Structured facts in asset-items.json and paths to the mutable asset
  // catalog are not copies of a manual. Prefer its frozen text rendition.
  const index = path.join(assets, 'manifest.json')
  const manifest = await frozen(index) ? await readFile(index, 'utf8').then(JSON.parse).catch(() => null) : null
  for (const asset of fromRun(manifest) && Array.isArray(manifest?.assets) ? manifest.assets : []) {
    if (!fromRun(asset)) continue
    for (const raw of [asset?.frozen_normalized_text_path, asset?.frozen_source_path]) {
      if (!raw || typeof raw !== 'string' || raw.split(/[\\/]/).includes('..')) continue
      const file = path.resolve(assets, raw.replaceAll('\\', '/').replace(/^(?:inputs\/)?assets\//, ''))
      const rel = path.relative(assets, file)
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || file === index) continue
      if (await add(file)) break
    }
  }
  return files.size ? { sourceRoot, files: [...files] } : null
}

// Project libraries accept host-selected text, never a directory or a Run id.
// Material names are labels for citations. Only host-generated names reach fs.
const maxMaterialBytes = 1024 * 1024
const maxTotalBytes = 8 * maxMaterialBytes
const maxEntries = 128
const kinds = new Set(['manual', 'tool', 'team'])
const invalidText = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|[\ud800-\udfff]/u
const digest = value => createHash('sha256').update(value).digest('hex')
export const skillLibraryRoot = path.join('.pangea', 'live-skill-library')

function label(value, field, limit = 128) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || invalidText.test(value) || /[\r\n\t]/.test(value)) {
    throw new Error('无效的 Skill 资料' + field)
  }
  return value.trim().normalize('NFC')
}

function projectSnapshot({ domain, version, sourceId = '', materials }) {
  domain = label(domain, '业务域')
  version = label(version, '适用版本')
  if (sourceId !== '') sourceId = label(sourceId, '来源')
  if (!Array.isArray(materials) || !materials.length || materials.length > maxEntries) {
    throw new Error('需要 1 至 128 份项目文本资料')
  }
  let total = 0
  const seen = new Set()
  const files = Array.from(materials, item => {
    if (!kinds.has(item?.kind) || Object.keys(item).some(key => !['kind', 'name', 'text'].includes(key))) {
      throw new Error('项目资料仅接受手册、工具或团队参考文本及其名称')
    }
    const { kind, text } = item
    const name = label(item.name, '名称', 256).replaceAll('\\', '/')
    if (name.includes(':') || name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('资料名称只能使用逻辑名称或仓库相对路径')
    }
    const key = kind + '/' + name.toLowerCase()
    if (seen.has(key)) throw new Error('同类项目资料名称重复')
    seen.add(key)
    if (typeof text !== 'string' || !text.trim() || invalidText.test(text) ||
        /^\s*(?:%PDF-|version https:\/\/git-lfs\.github\.com\/spec\/)/.test(text)) {
      throw new Error('仅支持非空 UTF-8 纯文本，请先转换二进制文档或提供实际正文')
    }
    const bytes = Buffer.byteLength(text)
    total += bytes
    if (bytes > maxMaterialBytes || total > maxTotalBytes) throw new Error('项目资料过长，单份上限 1 MiB，合计上限 8 MiB')
    return { kind, name, text }
  })
  files.sort((a, b) => a.kind === b.kind ? (a.name < b.name ? -1 : 1) : (a.kind < b.kind ? -1 : 1))
  const fingerprint = digest(JSON.stringify(files.map(({ kind, name, text }) => [kind, name, digest(text)])))
  const id = digest(JSON.stringify(['project-text-v1', domain, version, sourceId, fingerprint]))
  return { descriptor: { id, domain, version, source_id: sourceId, fingerprint, count: files.length },
    snapshot: { domain, version, sourceId, materials: files } }
}

function libraryFile(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error('无效的项目资料 ID')
  return path.join(skillLibraryRoot, 'sources', id + '.json')
}

export function freezeSkillLibrary({ dataRoot, domain, version, sourceId, materials }) {
  return storeLibrary({ dataRoot, domain, version, sourceId, materials })
}

async function storeLibrary({ dataRoot, domain, version, sourceId, materials }) {
  const { descriptor, snapshot } = projectSnapshot({ domain, version, sourceId, materials })
  await saveText(dataRoot, libraryFile(descriptor.id), JSON.stringify(snapshot))
  return descriptor
}

export async function readProjectLibrary({ dataRoot, libraryId }) {
  // JSON may double backslashes and quotes. Allow room for labels and structure.
  const file = libraryFile(libraryId)
  const raw = await readText(dataRoot, file, maxTotalBytes * 2 + maxMaterialBytes)
  const value = projectSnapshot(JSON.parse(raw))
  if (value.descriptor.id !== libraryId) throw new Error('项目资料指纹不一致，拒绝读取')
  return value
}

export async function stageProjectMaterials(dataRoot, folder, { descriptor, snapshot }) {
  const manifest = { sourceRoot: '', files: [], entries: [], fingerprint: descriptor.fingerprint }
  for (const { kind, name, text } of snapshot.materials) {
    const relative = path.join(folder, 'references', String(manifest.files.length + 1) + '.txt')
    await saveText(dataRoot, relative, text)
    const file = path.resolve(dataRoot, relative)
    manifest.files.push(file)
    manifest.entries.push({ kind, name, file, sha256: digest(text) })
  }
  await saveText(dataRoot, path.join(folder, 'materials.json'), JSON.stringify(manifest, null, 2))
}

// Explicit host operation only. Convert the selected Run once, never follow a
// Run reference at learning or execution time. Do not walk the source tree.
export async function freezeRunSkillLibrary({ dataRoot, runId, domain, version }) {
  if (!dataRoot || typeof runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(runId) || runId.endsWith('.')) {
    throw new Error('无效的 Skill 资料 Run ID')
  }
  const inputs = path.join('runs', runId, 'inputs')
  const file = path.join(inputs, 'source-manifest.json')
  const json = await readText(dataRoot, file, 32 * 1024 * 1024).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  const manifest = json ? JSON.parse(json) : null
  const scope = manifest?.scope_expansion
  const fromRun = row => (!row?.source_run_id || row.source_run_id === runId) && (!row?.run_id || row.run_id === runId)
  const refs = fromRun(manifest) && fromRun(scope) && Array.isArray(scope?.context_files) ? scope.context_files : []
  const toolReferenceFiles = refs.filter(item => item?.reason === 'test_tool_reference')
    .map(item => ({ ...item, relative_path: item.path }))
  const materials = []
  let total = 0
  await selectFrozenMaterials({ dataRoot, runId, toolReferenceFiles }, async selected => {
    const info = await lstat(selected)
    if (!info.isFile() || info.nlink !== 1) return false
    if (info.size > maxMaterialBytes) throw new Error('所选 Run 中单份资料超过 1 MiB')
    // The legacy Run learner samples a prefix. A portable library must verify
    // the entire file including malformed bytes after the first 4 KiB.
    const bytes = await readFile(selected)
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return false }
    if (!text.trim() || invalidText.test(text) || /^\s*(?:%PDF-|version https:\/\/git-lfs\.github\.com\/spec\/)/.test(text)) return false
    total += bytes.length
    if (total > maxTotalBytes || materials.length >= maxEntries) throw new Error('所选 Run 的资料超过 8 MiB 或 128 份上限')
    const [tree, ...parts] = path.relative(path.join(dataRoot, inputs), selected).split(path.sep)
    if (tree !== 'assets' && tree !== 'source') throw new Error('冻结资料不属于选定的 Run')
    materials.push({ kind: tree === 'source' ? 'tool' : 'manual', name: parts.join('/'), text })
    return true
  })
  if (!materials.length) throw new Error('选定的 Run 中没有可用的冻结手册或工具参考文本')
  return storeLibrary({ dataRoot, domain, version, sourceId: 'run:' + runId, materials })
}
