import { lstat, open, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'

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

export async function liveSkillMaterials({ dataRoot, runId, toolReferenceFiles = [] }) {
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
    if (!await frozen(file) || !await hasText(file).catch(() => false)) return false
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
